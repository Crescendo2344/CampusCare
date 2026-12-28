// profileDetails: what a person gave at registration, shown back on their profile, and the health and
// emergency details a patient fills in afterwards (registration does not ask for them).
import {mobileValidationError} from '../../supabase/functions/_shared/contact-validation.js';
import {schoolIdValidationError,usernameValidationError} from '../../supabase/functions/_shared/registration-validation.js';
import {clinicForSpecialization} from '../../supabase/functions/_shared/clinic-services.js';
import {state as appState} from '../app/state.js';
import {escapeHtml} from './issueReports.js';
import {fmtDate} from './inputValidation.js';
import {userDetailField} from './userManagement.js';
import {patientAction,syncCurrentPatientFromSupabase} from './patientService.js';
import {toast} from './theme.js';
import {persistDB} from './persistence.js';
import {profileAction} from './workflowRequests.js';
import {bindAction} from '../dependencies.js';
import {ageFromBirthDate} from '../domain/patient-records.js';

// The ID follows who the person is: students carry a Student ID, everyone else an Employee ID.
const idLabel=type=>type==='Student'?'Student ID No.':'Employee ID No.';
const numeric=v=>String(v||'').replace(/[^\d.]/g,'');
const unitLabel=type=>type==='Non-Teaching Personnel'?'Department':'College';

// A patient's registration answers are read-only (the clinic verified them); work accounts can edit theirs.
export function registrationDetailsCard(u,pt){
  if(u.role==='Patient'){
    const type=u.personType||pt?.personType||'';
    const age=ageFromBirthDate(pt?.birthDate);
    return `<div class="card" id="acc-registration">
      <div class="card-header"><div><h3>Registration Details</h3><div class="tech-note">From your verified registration. Ask the clinic to correct anything that is wrong.</div></div></div>
      <div class="user-detail-fields">
        ${userDetailField('Username',u.username||'')}
        ${userDetailField('Patient type',type)}
        ${userDetailField(unitLabel(type),u.college||pt?.college)}
        ${userDetailField(idLabel(type),u.idNo||pt?.idNo)}
        ${userDetailField('Date of birth',pt?.birthDate?`${fmtDate(pt.birthDate)}${age!==''?` (${age} years old)`:''}`:'')}
        ${userDetailField('Sex',pt?.gender)}
      </div>
    </div>`;
  }
  const fields=[userDetailField('Username',u.username||''),userDetailField(u.role==='Patient'&&u.personType==='Student'?'Student ID No.':'Employee ID No.',u.idNo)];
  if(u.role==='Staff')fields.push(userDetailField('Clinic',u.clinic||'Not set'));
  if(u.role==='Doctor'){
    fields.push(userDetailField('Clinic',clinicForSpecialization(u.specialty)));
    fields.push(userDetailField('Services rendered',(u.servicesRendered||[]).join(', '),true));
  }
  return `<div class="card" id="acc-registration">
    <div class="card-header"><h3>Work Details</h3><button class="btn btn-sm" id="wd-open-button" ${bindAction('click',()=>setWorkEditing(true))}><i class="bi bi-pencil" aria-hidden="true"></i> Edit</button></div>
    <div id="wd-msg"></div>
    <div id="wd-view">
      <div class="user-detail-fields work-details">${fields.join('')}</div>
    </div>
    <div id="wd-edit" hidden>
      <div class="form-row">
        <div class="form-group"><label for="wd-username">Username</label><input id="wd-username" maxlength="20" autocomplete="username" value="${escapeHtml(u.username||'')}"></div>
        <div class="form-group"><label for="wd-empno">Employee ID No.</label><input id="wd-empno" inputmode="numeric" maxlength="5" autocomplete="off" placeholder="5 digits" value="${escapeHtml(u.idNo||'')}"></div>
      </div>
      <button class="btn btn-primary btn-sm" id="wd-save" ${bindAction('click',()=>saveWorkDetails())}>Save Changes</button>
      <button class="btn btn-sm" ${bindAction('click',()=>setWorkEditing(false))}>Cancel</button>
    </div>
  </div>`;
}

function setWorkEditing(editing){
  const card=document.getElementById('acc-registration');
  if(!card)return;
  if(!editing){card.outerHTML=registrationDetailsCard(appState.auth.currentUser);return;}
  document.getElementById('wd-open-button').hidden=true;
  document.getElementById('wd-view').hidden=true;
  document.getElementById('wd-edit').hidden=false;
  document.getElementById('wd-username')?.focus();
}

async function saveWorkDetails(){
  const u=appState.auth.currentUser;
  const username=document.getElementById('wd-username').value.trim(),idNo=document.getElementById('wd-empno').value.trim();
  const msg=document.getElementById('wd-msg'),btn=document.getElementById('wd-save');
  const fail=text=>{msg.innerHTML=`<div class="alert alert-danger show">${escapeHtml(text)}</div>`;};
  const usernameChanged=username!==String(u.username||''),idChanged=idNo!==String(u.idNo||'');
  const invalid=(usernameChanged&&usernameValidationError(username))||(idChanged&&schoolIdValidationError(idNo,'Employee'));
  if(invalid){fail(invalid);return;}
  if(!usernameChanged&&!idChanged){setWorkEditing(false);return;}
  msg.innerHTML='';
  btn.disabled=true;btn.textContent='Saving…';
  try{
    if(u._realSupabase)await profileAction({action:'update_work_details',username,id_number:idNo});
    for(const record of [u,...appState.data.DB.users.filter(x=>x.id===u.id)])Object.assign(record,{username,idNo});
    if(!u._realSupabase)persistDB();
    toast('Your details were saved.','success');
    setWorkEditing(false);
  }catch(error){
    fail(error?.message||'Your details could not be saved.');
    btn.disabled=false;btn.textContent='Save Changes';
  }
}

export function healthDetailsCard(pt){
  if(!pt)return '';
  const val=v=>escapeHtml(v||'');
  const missing=!pt.address;
  return `<div class="card" id="acc-health">
    <div class="card-header"><div><h3>Emergency Details</h3><div class="tech-note">Who the clinic should contact in an emergency. Keep them up to date.</div></div><button class="btn btn-sm" id="hd-open-button" ${bindAction('click',()=>setHealthEditing(true))}><i class="bi bi-pencil" aria-hidden="true"></i> Edit</button></div>
    ${missing?'<div class="alert alert-warning show" style="display:block">Please add your home address. The emergency contact is optional.</div>':''}
    <div id="acc-health-msg"></div>
    <div id="hd-view-fields">
      <div class="user-detail-fields">
        ${userDetailField('Home address',pt.address,true)}
        ${userDetailField('Emergency contact name',pt.emergencyName)}
        ${userDetailField('Emergency contact no.',pt.emergencyContact)}
      </div>
    </div>
    <div id="hd-edit-fields" hidden>
      <div class="form-row">
        <div class="form-group full"><label for="hd-address">Home address</label><input id="hd-address" maxlength="300" autocomplete="street-address" value="${val(pt.address)}" placeholder="House no., street, barangay, city"></div>
        <div class="form-group"><label for="hd-ename">Emergency contact name <span class="text-muted">(optional)</span></label><input id="hd-ename" maxlength="100" value="${val(pt.emergencyName)}" placeholder="e.g. parent or guardian"></div>
        <div class="form-group"><label for="hd-econtact">Emergency contact no. <span class="text-muted">(optional)</span></label><input id="hd-econtact" type="tel" inputmode="tel" maxlength="13" value="${val(pt.emergencyContact)}" placeholder="09XXXXXXXXX"></div>
      </div>
      <button class="btn btn-primary btn-sm" id="hd-save" ${bindAction('click',()=>saveHealthDetails())}>Save Changes</button>
      <button class="btn btn-sm" ${bindAction('click',()=>setHealthEditing(false))}>Cancel</button>
    </div>
  </div>`;
}

function setHealthEditing(editing){
  const pt=appState.auth.currentPatient;
  const card=document.getElementById('acc-health');
  if(!pt||!card)return;
  if(!editing){card.outerHTML=healthDetailsCard(pt);return;}
  document.getElementById('hd-open-button').hidden=true;
  document.getElementById('hd-view-fields').hidden=true;
  document.getElementById('hd-edit-fields').hidden=false;
  document.getElementById('hd-address')?.focus();
}

// Course and major live in the Profile Information card and save together with email and contact.
const isStudentRecord=pt=>pt?.personType==='Student';

// "1st Year" … "4th Year" for a student's year level (1–4), or '' when not given.
export const YEAR_LEVELS=[[1,'1st Year'],[2,'2nd Year'],[3,'3rd Year'],[4,'4th Year']];
export function yearLevelLabel(level){return (YEAR_LEVELS.find(([n])=>n===Number(level))||[])[1]||'';}
export function programViewTiles(pt){
  return isStudentRecord(pt)?`${userDetailField('Year level',yearLevelLabel(pt.yearLevel))}${userDetailField('Course',pt.course)}${userDetailField('Major',pt.major)}`:'';
}

export function programEditFields(pt){
  if(!isStudentRecord(pt))return '';
  const val=v=>escapeHtml(v||'');
  return `<div class="form-group"><label for="hd-year">Year level</label><select id="hd-year"><option value="">Select year</option>${YEAR_LEVELS.map(([n,label])=>`<option value="${n}" ${Number(pt.yearLevel)===n?'selected':''}>${label}</option>`).join('')}</select></div>
    <div class="form-group"><label for="hd-course">Course</label><input id="hd-course" maxlength="120" value="${val(pt.course)}" placeholder="e.g. BS Information Technology"></div>
    <div class="form-group"><label for="hd-major">Major</label><input id="hd-major" maxlength="120" value="${val(pt.major)}" placeholder="If any"></div>`;
}

// The course and major typed into the profile form, or null when the form has none (not a student).
export function readProgramFields(){
  const course=document.getElementById('hd-course'),major=document.getElementById('hd-major'),year=document.getElementById('hd-year');
  return course&&major?{course:course.value.trim(),major:major.value.trim(),yearLevel:year?.value?Number(year.value):''}:null;
}

export function programChanged(program){
  const pt=appState.auth.currentPatient||{};
  return !!program&&(program.course!==String(pt.course||'')||program.major!==String(pt.major||'')||String(program.yearLevel||'')!==String(pt.yearLevel||''));
}

export async function savePatientProgram({course,major,yearLevel=''}){
  const pt=appState.auth.currentPatient||{};
  // self_update overwrites every field, so resend the health details unchanged.
  await patientAction({action:'self_update',address:pt.address||'',emergency_contact_name:pt.emergencyName||'',emergency_contact_number:pt.emergencyContact||'',
    blood_type:pt.blood||'Unknown',height_cm:numeric(pt.height),weight_kg:numeric(pt.weight),allergies:pt.allergies||'',
    medical_history:pt.medHistory||'',course,major,year_level:yearLevel||''});
  await syncCurrentPatientFromSupabase();
}

export async function saveHealthDetails(){
  const v=id=>document.getElementById(id)?.value?.trim()??'';
  const btn=document.getElementById('hd-save');
  const msg=document.getElementById('acc-health-msg');
  const pt=appState.auth.currentPatient||{};
  const phone=v('hd-econtact').replace(/[\s()-]/g,'');
  const phoneError=phone?mobileValidationError(phone):'';
  if(phoneError){
    msg.innerHTML=`<div class="alert alert-danger show">Emergency contact number: ${phoneError}</div>`;
    document.getElementById('hd-econtact')?.focus();return;
  }
  msg.innerHTML='';
  if(btn){btn.disabled=true;btn.textContent='Saving…';}
  try{
    await patientAction({action:'self_update',address:v('hd-address'),emergency_contact_name:v('hd-ename'),emergency_contact_number:phone,
      blood_type:pt.blood||'Unknown',height_cm:numeric(pt.height),weight_kg:numeric(pt.weight),allergies:pt.allergies||'',
      medical_history:pt.medHistory||'',course:pt.course||'',major:pt.major||''});
    await syncCurrentPatientFromSupabase();
    toast('Your details were saved.','success');
    setHealthEditing(false);
  }catch(error){
    msg.innerHTML=`<div class="alert alert-danger show">${escapeHtml(error?.message||'Your details could not be saved.')}</div>`;
  }finally{
    if(btn){btn.disabled=false;btn.textContent='Save Changes';}
  }
}
