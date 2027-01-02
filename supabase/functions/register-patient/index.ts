import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2.117.3";

import {emailValidationError,mobileValidationError,normalizePhilippineMobile} from '../_shared/contact-validation.js';
import {createMailDomainValidator} from '../_shared/mail-domain.js';
import {authRedirect} from '../_shared/app-url.js';
import {queueConfirmationEmail} from '../_shared/confirm-email.js';
import {registrationDetailErrors,registrationHealthErrors} from '../_shared/registration-validation.js';
import {existingRegistrationFor} from '../_shared/registration-duplicates.js';
const checkMailDomain=createMailDomainValidator();

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Expose-Headers": "Retry-After",
};
const json=(body:unknown,status=200,extra:Record<string,string>={})=>new Response(JSON.stringify(body),{status,headers:{...corsHeaders,"Content-Type":"application/json","Cache-Control":"no-store",...extra}});
// Signup confirmations return to the deployed login flow.
// Every public registration must prove ownership of its email before signing in.
const REQUIRE_EMAIL_CONFIRMATION=true;
const APP_CONFIRM_URL=authRedirect("confirmed",(name:string)=>Deno.env.get(name)||"");

// Only the public site key is returned to browsers. A half-configured widget fails closed.
function captchaConfiguration(){
  const siteKey=(Deno.env.get("TURNSTILE_SITE_KEY")||"").trim();
  const secret=(Deno.env.get("TURNSTILE_SECRET_KEY")||"").trim();
  const enabled=Boolean(siteKey||secret);
  const configured=!enabled||Boolean(siteKey&&secret&&!/^[123]x0/.test(siteKey)&&!/^[123]x0/.test(secret));
  return {siteKey,secret,enabled,configured};
}

// Hosted Supabase supplies CF-Connecting-IP at ingress. Never trust client-supplied X-Forwarded-For.
// Missing ingress metadata uses one shared anonymous bucket rather than disabling the limiter.
function registrationIp(req:Request){
  const ip=(req.headers.get("cf-connecting-ip")||"").trim().toLowerCase();
  return ip.length<=64&&/^[0-9a-f:.]+$/.test(ip)?ip:"unknown";
}
async function rateHash(value:string,secret:string){
  const encoder=new TextEncoder();
  const key=await crypto.subtle.importKey("raw",encoder.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  const digest=new Uint8Array(await crypto.subtle.sign("HMAC",key,encoder.encode(value)));
  return Array.from(digest,byte=>byte.toString(16).padStart(2,"0")).join("");
}
async function registrationLimit(client:any,scope:string,value:string,secret:string){
  try{
    const {data,error}=await client.rpc("consume_registration_limit",{p_scope:scope,p_subject_hash:await rateHash(scope+":"+value,secret)});
    // Backend failure must not silently bypass the abuse controls.
    if(error||typeof data?.allowed!=="boolean")throw new Error("Rate store unavailable");
    if(!data.allowed){const retry=Math.max(1,Math.ceil(Number(data.retry_after)||60));return json({error:`Too many registration attempts. Please wait ${Math.ceil(retry/60)} minute(s) before trying again.`,retry_after:retry},429,{"Retry-After":String(retry)});}
    return null;
  }catch{return json({error:"Registration security is temporarily unavailable. Please try again shortly."},503);}
}
// Enforce the byte ceiling for streamed bodies too; Content-Length alone is caller-controlled.
async function registrationForm(req:Request){
  const reader=req.body?.getReader();
  if(!reader)return json({error:"Registration form is missing."},400);
  const parts:Uint8Array[]=[];let total=0;
  try{
    while(true){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;
      if(total>26*1024*1024){await reader.cancel().catch(()=>{});return json({error:"Registration files are too large. Please use smaller photos."},413);}
      parts.push(value);
    }
    return await new Response(new Blob(parts),{headers:{"Content-Type":req.headers.get("content-type")||""}}).formData();
  }catch{return json({error:"The registration form could not be read. Please try again."},400);}
  finally{reader.releaseLock();}
}

async function validateCaptcha(config:ReturnType<typeof captchaConfiguration>,token:FormDataEntryValue|null){
  if(!config.configured)return json({error:"Registration security is temporarily unavailable. Please try again shortly."},503);
  if(!config.enabled)return null;
  if(typeof token!=="string"||!token.trim()||token.length>2048)return json({error:"Complete the security check before submitting your registration."},403);
  try{
    // Cloudflare enforces a five-minute lifetime and one-time use; hostname and action bind the token to this form.
    const response=await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify",{
      method:"POST",body:new URLSearchParams({secret:config.secret,response:token}),signal:AbortSignal.timeout(10000)
    });
    if(!response.ok)throw new Error("Captcha provider unavailable");
    const result=await response.json();
    const hosts=(Deno.env.get("TURNSTILE_HOSTNAMES")||"campuscare-brown-two.vercel.app").split(",").map(x=>x.trim()).filter(x=>x&&x!=="localhost"&&x!=="127.0.0.1");
    if(result["error-codes"]?.some((code:string)=>["missing-input-secret","invalid-input-secret","internal-error"].includes(code)))throw new Error("Captcha configuration unavailable");
    if(result.success!==true||result.action!=="campuscare_register"||!hosts.includes(result.hostname))return json({error:"The security check expired or was unsuccessful. Please complete it again."},403);
    return null;
  }catch{return json({error:"The security check could not be verified. Please try again shortly."},503);}
}

// Answers "is this taken?" for one username, email or ID while the form is filled in.
// Only well-formed values are looked up, and each network has a small lookup allowance.
async function availability(query:URLSearchParams,req:Request){
  const field=query.get("field")||"",value=String(query.get("value")||"").trim();
  const columns:Record<string,string>={username:"username",email:"email",id_number:"id_number"};
  if(!columns[field]||!value||value.length>150)return json({error:"Invalid availability check."},400);
  if(field==="username"&&!/^[A-Za-z0-9_.-]{4,20}$/.test(value))return json({available:null});
  if(field==="email"&&emailValidationError(value.toLowerCase()))return json({available:null});
  if(field==="id_number"&&!/^\d{5}(?:\d{2})?$/.test(value))return json({available:null});
  try{
    const serviceKey=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const admin=createClient(Deno.env.get("SUPABASE_URL")!,serviceKey,{auth:{persistSession:false,autoRefreshToken:false}});
    const limited=await registrationLimit(admin,"lookup",registrationIp(req),serviceKey);if(limited)return limited;
    const literal=value.replace(/[\\%_]/g,"\\$&");
    const lookup=admin.from("users").select("user_id");
    const {data,error}=await (field==="id_number"?lookup.eq("id_number",value):lookup.ilike(columns[field],field==="email"?literal.toLowerCase():literal)).limit(1);
    if(error)throw error;
    return json({available:!data?.length});
  }catch{return json({available:null});}
}

Deno.serve(async(req:Request)=>{
  if(req.method==="OPTIONS") return new Response("ok",{headers:corsHeaders});
  const captcha=captchaConfiguration();
  if(req.method==="GET"){
    const query=new URL(req.url).searchParams;
    if(query.get("check")==="availability")return availability(query,req);
    return captcha.configured?json({captcha_required:captcha.enabled,site_key:captcha.enabled?captcha.siteKey:null}):json({error:"Registration security is temporarily unavailable. Please try again shortly."},503);
  }
  if(req.method!=="POST") return json({error:"Method not allowed"},405);

  let cleanupId:string|null=null;
  let adminClient:any;
  let uploadedPaths:string[]=[];
  try{
    const url=Deno.env.get("SUPABASE_URL")!;
    const anonKey=Deno.env.get("SUPABASE_ANON_KEY")!;
    const serviceKey=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    adminClient=createClient(url,serviceKey,{auth:{persistSession:false,autoRefreshToken:false}});
    const limited=await registrationLimit(adminClient,"ip",registrationIp(req),serviceKey);if(limited)return limited;
    // Bound request size before parsing large photos. Individual file limits are checked below too.
    const size=Number(req.headers.get("content-length")||0);
    if(size>26*1024*1024)return json({error:"Registration files are too large. Please use smaller photos."},413);
    if(!req.headers.get("content-type")?.includes("multipart/form-data"))return json({error:"Submit registration using the registration form."},400);
    const form=await registrationForm(req);if(form instanceof Response)return form;
    const email=String(form.get("email")||"").trim().toLowerCase();
    const password=String(form.get("password")||"");
    const metadataRaw=String(form.get("metadata")||"{}");
    const selfie=form.get("selfie");
    const verification=form.get("verification");
    const verificationBack=form.get("verification_back");

    if(!email||!password||!(selfie instanceof File)||!(verification instanceof File)||!(verificationBack instanceof File))
      return json({error:"Email, password, selfie, and front and back ID photos are required."},400);
    if(form.get("selfie_capture_source")!=="camera")return json({error:"Take a live camera verification selfie while holding your ID."},400);
    if(!selfie.size||!verification.size||!verificationBack.size)return json({error:"Selfie and verification document must not be empty."},400);
    if(password.length<8) return json({error:"Password must contain at least 8 characters."},400);
    if(selfie.size>5*1024*1024) return json({error:"Verification selfie must be 5 MB or smaller."},400);
    if(verification.size>10*1024*1024||verificationBack.size>10*1024*1024) return json({error:"Verification document must be 10 MB or smaller."},400);
    if(!["image/jpeg","image/png","image/webp"].includes(selfie.type))
      return json({error:"Verification selfie must be JPG, PNG, or WebP."},400);
    if(!["image/jpeg","image/png","image/webp"].includes(verification.type)||!["image/jpeg","image/png","image/webp"].includes(verificationBack.type))
      return json({error:"Front and back ID photos must be JPG, PNG, or WebP. COR and PDF files are not accepted."},400);

    if(metadataRaw.length>16384)return json({error:"Registration details are too large."},400);
    let metadata:Record<string,unknown>={};
    try{metadata=JSON.parse(metadataRaw)}catch{return json({error:"Invalid registration metadata."},400)}
    if(!metadata||typeof metadata!=="object"||Array.isArray(metadata))return json({error:"Invalid registration metadata."},400);

    // Public registration always creates a Pending Patient; client metadata cannot select a role or workflow.
    metadata.registration_context="public";
    metadata.role="Patient";
    if(metadata.privacy_consent!==true)return json({error:"Privacy consent is required."},400);
    if(metadata.verification_document_type&&!["Student ID","Employee ID"].includes(String(metadata.verification_document_type)))return json({error:"Use a Student or Employee ID. COR is not accepted."},400);
    metadata.verification_document_type=metadata.person_type==="Student"?"Student ID":"Employee ID";
    // The two sides must be distinct evidence, not the exact same uploaded image twice.
    const frontDigest=new Uint8Array(await crypto.subtle.digest("SHA-256",await verification.arrayBuffer()));
    const backDigest=new Uint8Array(await crypto.subtle.digest("SHA-256",await verificationBack.arrayBuffer()));
    if(frontDigest.every((byte,index)=>byte===backDigest[index]))return json({error:"Use different photos for the front and back of your ID."},400);
    if(!metadata.birth_date && metadata.date_of_birth) metadata.birth_date=metadata.date_of_birth;
    if(!metadata.contact_number && metadata.contact_no) metadata.contact_number=metadata.contact_no;

    // Apply independent email and ID limits even when callers rotate networks.
    const schoolId=String(metadata.id_number||"").trim();
    if(!/^\d{5}(?:\d{2})?$/.test(schoolId))return json({error:"Enter a valid email and Student or Employee ID number."},400);
    const emailError=emailValidationError(email);if(emailError)return json({error:emailError,field_errors:{email:emailError}},400);
    const contactRaw=String(metadata.contact_number||'').trim();
    const contactError=contactRaw?mobileValidationError(contactRaw):'';
    if(contactError)return json({error:contactError,field_errors:{contact_number:contactError}},400);
    // The same field rules as the browser form; never trust client-side checks alone.
    for(const key of ["first_name","last_name","username","college","sex"])metadata[key]=String(metadata[key]??"").trim();
    const manilaToday=new Date().toLocaleDateString("en-CA",{timeZone:"Asia/Manila"});
    const fieldErrors=registrationDetailErrors({...metadata,email,password,contact_number:contactRaw,id_number:schoolId,birth_date:String(metadata.birth_date||"")},manilaToday);
    for(const key of ["blood_type","allergies","emergency_contact_name","emergency_contact_number"])metadata[key]=String(metadata[key]??"").trim();
    const healthErrors=registrationHealthErrors({...metadata,contact_number:contactRaw});
    Object.assign(fieldErrors,healthErrors);
    metadata.emergency_contact_address=String(metadata.emergency_contact_address??"").trim().slice(0,300);
    metadata.emergency_contact_relationship=String(metadata.emergency_contact_relationship??"").trim().slice(0,50);
    // Students must give their year level (1st to 4th year).
    const yearRaw=String(metadata.year_level??"").trim(),yearLevel=Number(yearRaw);
    if((yearRaw||metadata.person_type==="Student")&&!(Number.isInteger(yearLevel)&&yearLevel>=1&&yearLevel<=4))fieldErrors.year_level="Choose 1st to 4th year.";
    delete metadata.year_level;
    const isStudent=metadata.person_type==="Student";
    const classSession=String(metadata.class_session??"").trim(),course=String(metadata.course??"").trim();
    if(isStudent&&!["Morning","Evening"].includes(classSession))fieldErrors.class_session="Select your program.";
    if(isStudent&&(!course||course.length>120))fieldErrors.course="Enter your course (up to 120 characters).";
    delete metadata.class_session;delete metadata.course;
    if(!contactRaw)fieldErrors.contact_number="Enter your contact number.";
    if(Object.keys(fieldErrors).length)return json({error:Object.values(fieldErrors)[0],field_errors:fieldErrors},400);
    if(contactRaw){metadata.contact_number=normalizePhilippineMobile(contactRaw);metadata.contact_no=metadata.contact_number;}
    // Stored in the patient record below; the sign-up trigger also reads the emergency contact and allergies.
    // Health details are optional at registration; blank ones are left for Finish verification.
    const filled=(key:string)=>String(metadata[key]??"").trim()!=="";
    const health:Record<string,unknown>={
      ...(filled("blood_type")?{blood_type:String(metadata.blood_type)}:{}),
      ...(filled("height_cm")?{height_cm:Math.round(Number(metadata.height_cm)*100)/100}:{}),
      ...(filled("weight_kg")?{weight_kg:Math.round(Number(metadata.weight_kg)*100)/100}:{}),
      ...(filled("allergies")?{allergies:String(metadata.allergies)}:{}),
      // The emergency contact is optional too; when given, both halves were checked above.
      ...(filled("emergency_contact_name")?{emergency_contact_name:String(metadata.emergency_contact_name)}:{}),
      ...(filled("emergency_contact_number")?{emergency_contact_number:normalizePhilippineMobile(String(metadata.emergency_contact_number))}:{}),
      ...(filled("emergency_contact_address")?{emergency_contact_address:String(metadata.emergency_contact_address)}:{}),
      ...(filled("emergency_contact_relationship")?{emergency_contact_relationship:String(metadata.emergency_contact_relationship)}:{}),
      ...(yearRaw&&isStudent?{year_level:yearLevel}:{}),
      ...(isStudent?{class_session:classSession,course}:{})
    };
    for(const key of ["blood_type","height_cm","weight_kg","allergies","emergency_contact_name","emergency_contact_number","emergency_contact_address","emergency_contact_relationship"])if(!filled(key))delete metadata[key];
    Object.assign(metadata,health);
    const captchaError=await validateCaptcha(captcha,form.get("captcha_token"));if(captchaError)return captchaError;
    for(const [scope,value] of [["email",email],["id",schoolId]]){const denied=await registrationLimit(adminClient,scope,value,serviceKey);if(denied)return denied;}
    // Validate arbitrary school and company domains without requiring a provider allowlist.
    const domainError=await checkMailDomain(email.split('@')[1],fetch);if(domainError)return json({error:domainError.error},domainError.status);
    const publicClient=createClient(url,anonKey,{auth:{persistSession:false}});

    const username=String(metadata.username||"").trim();
    // The same person (name and date of birth) must not sign up again while a registration waits
    // for approval, or after their account exists, even with another email or ID number.
    const {data:sameBirthday,error:sameBirthdayError}=await adminClient.from("patients")
      .select("users(first_name,last_name,role,status)").eq("birth_date",String(metadata.birth_date)).limit(500);
    if(sameBirthdayError)throw sameBirthdayError;
    const existing=existingRegistrationFor((sameBirthday||[]).map((row:any)=>row.users).filter(Boolean),{first_name:metadata.first_name,last_name:metadata.last_name});
    if(existing)return json({error:existing.error,code:existing.code},409);
    const {data:existingEmail}=await adminClient.from("users").select("user_id").ilike("email",email.replace(/[\\%_]/g,"\\$&")).limit(1);
    if(existingEmail?.length) return json({error:"This email address is already registered.",field_errors:{email:"This email address is already registered. Log in or use Forgot password."}},409);
    const {data:existingId}=await adminClient.from("users").select("user_id").eq("id_number",schoolId).limit(1);
    if(existingId?.length) return json({error:"This ID number is already registered.",field_errors:{id_number:"This ID number is already registered. Contact the clinic if this is a mistake."}},409);
    if(username){
      const {data:existingUsername}=await adminClient.from("users").select("user_id").ilike("username",username.replace(/[\\%_]/g,"\\$&")).limit(1);
      if(existingUsername?.length) return json({error:"This username is already taken.",field_errors:{username:"This username is already taken. Try another one."}},409);
    }

    // Direct Auth signups stay disabled: only this CAPTCHA-checked endpoint can register.
    // Creating an unconfirmed identity does not grant login access.
    const {data:signup,error:signupError}=await adminClient.auth.admin.createUser({email,password,email_confirm:false,user_metadata:metadata});
    if(signupError)return json({error:signupError.message},400);
    const uid=signup.user?.id;
    if(!uid)return json({error:"Registration account could not be created."},500);
    cleanupId=uid;

    const ext=(file:File)=>{
      const map:Record<string,string>={"image/jpeg":"jpg","image/png":"png","image/webp":"webp","application/pdf":"pdf"};
      return map[file.type]||"bin";
    };
    const selfiePath=`${uid}/selfie-verification.${ext(selfie)}`;
    const verificationPath=`${uid}/id-front.${ext(verification)}`;
    const verificationBackPath=`${uid}/id-back.${ext(verificationBack)}`;

    const {error:selfieError}=await adminClient.storage.from("campuscare-verification").upload(selfiePath,selfie,{contentType:selfie.type,upsert:true});
    if(selfieError)throw new Error("Verification selfie could not be saved. Please try again.");
    uploadedPaths.push(selfiePath);

    const {error:verificationError}=await adminClient.storage.from("campuscare-verification").upload(verificationPath,verification,{contentType:verification.type,upsert:true});
    if(verificationError)throw new Error("Verification document could not be saved. Please try again.");
    uploadedPaths.push(verificationPath);
    const {error:backError}=await adminClient.storage.from("campuscare-verification").upload(verificationBackPath,verificationBack,{contentType:verificationBack.type,upsert:true});
    if(backError)throw new Error("Back ID photo could not be saved. Please try again.");
    uploadedPaths.push(verificationBackPath);

    const {data:profileRow,error:profileError}=await adminClient.from("users")
      .update({verification_selfie_url:selfiePath,id_file_url:verificationPath,id_back_file_url:verificationBackPath,profile_image_url:null,role:"Patient",status:"Pending",verified:false})
      .eq("auth_user_id",uid)
      .select("user_id")
      .maybeSingle();
    if(profileError||!profileRow)throw new Error("Registration files could not be linked. Please try again.");
    const {error:healthError}=await adminClient.from("patients").update(health).eq("user_id",profileRow.user_id);
    if(healthError)throw new Error("Your health details could not be saved. Please try again.");

    // Record the privacy acknowledgement separately from Auth metadata so
    // CampusCare has an auditable consent history for each privacy version.
    if(profileRow?.user_id && metadata.privacy_consent===true){
      const version=String(metadata.privacy_policy_version||"1.0").slice(0,40);
      const ip=registrationIp(req)==="unknown"?null:registrationIp(req);

      const {error:consentError}=await adminClient.from("privacy_consents").insert({
        user_id:profileRow.user_id,
        privacy_version:version,
        consented:true,
        event_type:"Registration Acknowledgement",
        notes:null,
        ip_address:ip,
        user_agent:req.headers.get("user-agent")
      });
      if(consentError)throw new Error("Privacy consent could not be saved. Please try again.");
    }

    // CampusCare's own mailer sends the confirmation (Supabase's built-in mailer allows only a few
    // emails an hour). The link carries a single-use, expiring token.
    const confirmationQueued=await queueConfirmationEmail(adminClient,{email,userId:profileRow.user_id,firstName:String(metadata.first_name||""),env:(name:string)=>Deno.env.get(name)||""});
    if(!confirmationQueued)throw new Error("Verification email could not be sent. Please try registering again shortly.");
    cleanupId=null;
    return json({ok:true,user_id:uid,email_confirmation_required:REQUIRE_EMAIL_CONFIRMATION});
  }catch(e){
    // Do not leave an unusable account or private uploads after a partial registration failure.
    if(cleanupId&&adminClient){
      if(uploadedPaths.length)await adminClient.storage.from("campuscare-verification").remove(uploadedPaths);
      const {data:failedProfile}=await adminClient.from("users").select("user_id").eq("auth_user_id",cleanupId).maybeSingle();
      if(failedProfile?.user_id){
        for(const table of ["notifications","privacy_consents","email_outbox","patients"])await adminClient.from(table).delete().eq("user_id",failedProfile.user_id);
        await adminClient.from("users").delete().eq("auth_user_id",cleanupId);
      }
      await adminClient.auth.admin.deleteUser(cleanupId);
    }
    return json({error:e instanceof Error?e.message:"Registration failed."},500);
  }
});
