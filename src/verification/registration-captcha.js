// The registration form owns one Turnstile widget. Secrets never enter browser configuration.
let settings,loading,scriptLoading,widgetId=null,widgetSize,resizeObserver,token='',verifiedAt=0;
const section=()=>document.getElementById('registration-captcha-section');
// Turnstile's flexible layout needs 300px; its compact variant fits narrow registration cards.
const preferredSize=()=>document.getElementById('registration-captcha-frame')?.clientWidth>=300?'flexible':'normal';
// The full provider widget scales as one unit; no provider content or security state is hidden.
function fitWidget(){
  const frame=document.getElementById('registration-captcha-frame'),widget=document.getElementById('registration-captcha-widget');
  if(!frame||!widget)return;
  const narrow=preferredSize()==='normal',scale=narrow?Math.min(1,(frame.clientWidth||300)/300):1;
  widget.style.width=narrow?'300px':'100%';widget.style.transform=scale<1?'scale('+scale+')':'none';
  frame.style.height=narrow?Math.ceil(65*scale)+'px':'';
}
// Keep provider errors recoverable without presenting a technical exception as form copy.
const status=(message,state='waiting')=>{
  const node=document.getElementById('registration-captcha-status');if(node)node.textContent=message;
  const panel=section();if(panel){panel.dataset.state=state;panel.setAttribute('aria-busy',String(state==='loading'));}
  const retry=document.getElementById('registration-security-retry');
  if(retry){retry.hidden=!['error','expired'].includes(state);retry.disabled=state==='loading';}
};
function loadTurnstile(){
  if(window.turnstile)return Promise.resolve(window.turnstile);
  if(scriptLoading)return scriptLoading;
  scriptLoading=new Promise((resolve,reject)=>{
    const script=document.createElement('script');script.src='https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';script.async=true;
    const timer=setTimeout(()=>{script.remove();reject(new Error('Security check could not load. Check your connection and retry.'));},12000);
    script.onload=()=>{clearTimeout(timer);if(window.turnstile)resolve(window.turnstile);else reject(new Error('Security check is unavailable. Please retry.'));};
    script.onerror=()=>{clearTimeout(timer);script.remove();reject(new Error('Security check could not load. Check your connection and retry.'));};
    document.head.appendChild(script);
  }).catch(error=>{scriptLoading=null;throw error;});
  return scriptLoading;
}
export async function prepareRegistrationCaptcha(url,key,{refresh=false}={}){
  if(loading)return loading;
  if(settings&&!refresh)return settings;
  loading=(async()=>{
    try{
      const response=await fetch(url+'/functions/v1/register-patient',{headers:{apikey:key},cache:'no-store',signal:AbortSignal.timeout(10000)});
      const config=await response.json();
      if(!response.ok||typeof config.captcha_required!=='boolean')throw new Error('Registration security is unavailable. Please retry shortly.');
      const previous=settings?.site_key;settings=config;
      if(!config.captcha_required){section().hidden=true;return config;}
      section().hidden=false;if(widgetId===null)status('Loading security check…','loading');
      const turnstile=await loadTurnstile();
      fitWidget();const size=preferredSize();
      if(widgetId!==null&&(previous!==config.site_key||widgetSize!==size)){turnstile.remove(widgetId);widgetId=null;token='';verifiedAt=0;}
      if(widgetId===null){
        // loadTurnstile already waits for script.onload; ready() rejects async/defer script tags.
        status('Complete the security check below.');
        widgetSize=size;
        widgetId=turnstile.render('#registration-captcha-widget',{
          sitekey:config.site_key,action:'campuscare_register',size,
          // Match CampusCare's theme, which can differ from the device's.
          theme:document.documentElement.dataset.theme==='dark'?'dark':'light',
          callback:value=>{token=value;verifiedAt=Date.now();status('Security check complete.','complete');},
          'expired-callback':()=>{token='';verifiedAt=0;status('Your security check expired. Try again to continue.','expired');},
          'timeout-callback':()=>{token='';verifiedAt=0;status('The security check timed out. Try again to continue.','expired');},
          'error-callback':()=>{token='';verifiedAt=0;status('Unable to complete the security check. Check your connection and try again.','error');return true;}
        });
      }else if(token)status('Security check complete.','complete');
      else if(!['error','expired'].includes(section()?.dataset.state))status('Complete the security check below.');
      // Recreate only across the size boundary, invalidating the old token when the widget changes.
      if(!resizeObserver&&window.ResizeObserver){
        resizeObserver=new window.ResizeObserver(()=>{
          fitWidget();
          if(widgetId!==null&&widgetSize!==preferredSize())prepareRegistrationCaptcha(url,key,{refresh:true}).catch(()=>{});
        });
        resizeObserver.observe(document.getElementById('registration-captcha-frame'));
      }
      return config;
    }catch(error){settings=null;if(section()){section().hidden=false;status('Security check is unavailable. Check your connection and try again.','error');}throw error;}
  })().finally(()=>{loading=null;});
  return loading;
}
export async function registrationCaptchaToken(url,key){
  // Refresh configuration at submission so adding server keys activates protection on an already-open form.
  const config=await prepareRegistrationCaptcha(url,key,{refresh:true});
  if(!config.captcha_required)return '';
  if(!token||Date.now()-verifiedAt>240000){if(token)resetRegistrationCaptcha();throw new Error('Complete the security check below before registering.');}
  return token;
}
export function resetRegistrationCaptcha(){
  token='';verifiedAt=0;
  if(widgetId!==null&&window.turnstile){window.turnstile.reset(widgetId);status('Complete a new security check before retrying.');}
}
