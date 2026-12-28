// bookingForm: imported feature APIs; state belongs to explicit application namespaces.
import {RESCHEDULE_CUTOFF_HOURS,patientRescheduleState} from '../domain/reschedule-requests.js';
import {CLINICS,staffClinicOf} from '../domain/clinic-scope.js';
import {queueLabel} from './reappointment.js';
import {CLINIC_SERVICES,doctorRendersService} from '../../supabase/functions/_shared/clinic-services.js';
import {state as appState} from '../app/state.js';
import {clinicToday,discardCampusDraft,validateCampusBooking} from './scheduleAndDrafts.js';
import {dayOfWeek,fmtDate,fmtTime,getSemester} from './inputValidation.js';
import {appointmentAction,appointmentRecords,appointmentService,syncRealAppointments} from './appointmentService.js';
import {checkDentalQuota,dentalQuotaState,getDentalDoctors,getMedDoctors,getPatientById,getUserById} from './documentScanner.js';
import {escapeHtml} from './issueReports.js';
import {docName} from './displayNames.js';
import {closeAllModals,openModal} from './modals.js';
import {filterBookPatients} from './datePicker.js';
import {initModernCalendar,renderModernCalendar} from './calendar.js';
import {clearToasts,hideAlert,showAlert,toast} from './theme.js';
import {persistDB} from './persistence.js';
import {refreshTaskBadges} from './topbarAndNavigation.js';
import {renderMyAppointments} from './patientAppointments.js';
import {refreshAppointmentViews} from './appointments.js';
import {addBookingDays,buildDoctorAvailability} from '../domain/booking-availability.js';
import {healthHistoryNextStepHtml} from './dentalHealthHistory.js';
import {bindAction,scheduleRules} from '../dependencies.js';
// ── Book Appointment ──



// Day-by-day openings for one doctor. `editing` leaves that appointment's own time selectable.
export async function fetchDoctorAvailability(doctor,from,to,editing=null,service=document.getElementById('b-service')?.value||''){
  if(appState.auth.currentUser?._realSupabase){
    const result=await appointmentService().availability({doctor_id:doctor.dbUserId,from,to,service,...(editing?{appointment_id:editing.dbAppointmentId}:{})});
    if(!Array.isArray(result.days))throw new Error('Availability could not be loaded. Please retry.');
    return result.days;
  }
  // Local demonstration records use the same slot rules without pretending to query live reservations.
  const now=new Date(),nowMinutes=(now.getUTCHours()*60+now.getUTCMinutes()+480)%1440;
  return buildDoctorAvailability({doctor,from,to,today:from,nowMinutes,service,appointments:appointmentRecords().filter(a=>a.doctorId===doctor.id&&a.id!==editing?.id),leaves:(appState.data.DB.doctorLeaves||[]).filter(l=>l.doctorId===doctor.id),overrides:(appState.data.DB.settings.slotOverrides||[]).filter(o=>o.doctorId===doctor.id).flatMap(o=>[...(o.blockedTimes||[]).map(time=>({date:o.date,time,available:false})),...(o.availableTimes||[]).map(time=>({date:o.date,time,available:true}))]),settings:{lunchStart:appState.data.DB.settings.lunchBreakStart,lunchEnd:appState.data.DB.settings.lunchBreakEnd}});
}

// Every booking is made at least the clinic's lead time ahead (24 hours by default), whoever books it;
// nearer slots are kept for the reappointments the clinic places.
export function applyBookingLead(days,now=Date.now()){
  const lead=Number(appState.data.DB.settings?.bookingLeadHours??24);
  if(!(lead>0))return days;
  const cutoff=now+lead*3600*1000;
  return days.map(day=>{
    let changed=false;
    const slots=day.slots.map(slot=>{
      if(!slot.available||new Date(`${day.date}T${slot.time}:00+08:00`).getTime()>=cutoff)return slot;
      changed=true;return {...slot,available:false,kind:'reserved',label:'Reappointments only'};
    });
    return changed?{...day,slots,openSlots:Math.min(day.openSlots,slots.filter(x=>x.available).length)}:day;
  });
}

export async function onBookingDoctorChange(){
  const select=document.getElementById('b-doc'),note=document.getElementById('b-doctor-note'),dateInput=document.getElementById('b-date');
  if(!select||!dateInput)return;
  const doctor=getUserById(Number(select.value)),owner=appState.auth.currentUser,requestId=(appState.bookingForm.availabilityRequest||0)+1;
  appState.bookingForm.availabilityRequest=requestId;
  appState.bookingForm.availabilityDays=[];appState.bookingForm.availabilityDoctorId=doctor?.id||null;
  dateInput.value='';document.getElementById('b-time').value='';document.getElementById('b-date-label').textContent='Choose an available date';
  const from=clinicToday(),to=addBookingDays(from,365);
  const renderCalendar=(days,selected='')=>{
    const available=days.filter(day=>day.openSlots>0).map(day=>day.date);
    initModernCalendar('booking-modern-calendar',selected,from,'chooseBookingDate',{allowEmptySelection:!selected,maxDate:to,availableDates:available,viewMonth:(selected||available[0]||from).slice(0,7),showAppointmentHints:false,showTodayButton:false});
  };
  renderCalendar([]);loadTimeSlots();
  if(!doctor){note.textContent='Choose your doctor first to see available dates.';return;}
  note.textContent='Checking this doctor’s available dates…';
  try{
    const editing=appointmentRecords().find(a=>a.id===appState.bookingForm.activeBookingEditId);
    const days=await fetchDoctorAvailability(doctor,from,to,editing);
    // A late request must never overwrite a different doctor, closed form, or signed-out account.
    if(requestId!==appState.bookingForm.availabilityRequest||select!==document.getElementById('b-doc')||appState.auth.currentUser!==owner)return;
    appState.bookingForm.availabilityDays=applyBookingLead(days);
    const nearest=appState.bookingForm.availabilityDays.find(day=>day.openSlots>0);
    note.textContent=nearest?`Next opening: ${fmtDate(nearest.date)} · ${nearest.openSlots} available time${nearest.openSlots===1?'':'s'}. Select a highlighted date below.`:'No openings in the next 12 months. Please choose another doctor.';
    renderCalendar(days);loadTimeSlots();
  }catch(error){
    if(select!==document.getElementById('b-doc')||requestId!==appState.bookingForm.availabilityRequest)return;
    note.textContent=error?.message||'Availability could not be loaded.';
    document.getElementById('slot-grid').innerHTML=`<button type="button" class="btn btn-sm" ${bindAction('click',()=>onBookingDoctorChange())}>Retry availability</button>`;
  }
}

export function openBookApptModal(apptId=null){
  appState.bookingForm.activeBookingEditId=apptId?Number(apptId):null;
  const editing=apptId?appointmentRecords().find(a=>a.id===Number(apptId)):null;
  const isPt=appState.auth.currentUser.role==='Patient';
  const staffClinic=staffClinicOf(appState.auth.currentUser);
  const pt=isPt?appState.auth.currentPatient:null;
  const selectedDate=editing?editing.date:'';

  openModal(`<div class="modal">
    <div class="modal-header"><h3>${editing?'Reschedule':'Book'} Appointment</h3><button class="close-btn" ${bindAction('click',(event,element)=>{closeAllModals()})}>✕</button></div>
    <div class="modal-body">
      <div id="book-msg"></div>
      <div id="dental-warn" class="alert alert-warning"></div>
      <p class="booking-steps">Choose a doctor → Pick an available date → Select a time</p>

      <div class="form-row">
        <div class="form-group full">
          <label>Patient <span class="required">*</span></label>
          ${isPt
            ?`<input type="hidden" id="b-pt" value="${pt?pt.id:''}">
              <div class="booking-readonly-patient">
                <span class="booking-patient-icon"><i class="bi bi-person-check"></i></span>
                <div><strong>${pt?escapeHtml(pt.fname+' '+pt.lname):'No patient record linked'}</strong></div>
              </div>`
            :`<input type="hidden" id="b-pt" value="${editing?editing.patientId:''}">
              <div class="patient-combobox">
                <input type="search" id="b-pt-search" autocomplete="off" placeholder="Search patient by name, ID, or college…" value="${editing?(()=>{const p=getPatientById(editing.patientId);return p?escapeHtml(p.fname+' '+p.lname):''})():''}" ${bindAction('input',(event,element)=>{filterBookPatients(element.value)})}>
                <div class="patient-combobox-list" id="b-pt-results"></div>
              </div>`}
        </div>
      </div>

      <div class="form-row">
        <div class="form-group"><label>Clinic <span class="required">*</span></label>
          <select id="b-clinic" ${staffClinic?'disabled title="You book for your own clinic only"':''} ${bindAction('change',(event,element)=>{onClinicChange()})}>
            ${CLINICS.filter(c=>!staffClinic||c===staffClinic).map(c=>`<option value="${c}" ${(editing?editing.clinic===c:staffClinic===c)?'selected':''}>${c}</option>`).join('')}
          </select>
        </div>
        <div class="form-group"><label>Service <span class="required">*</span></label>
          <select id="b-service"></select>
        </div>
      </div>

      ${editing?'':`<p class="alert alert-info show" id="b-first-visit"><i class="bi bi-info-circle" aria-hidden="true"></i> ${isPt?'First time at the clinic? Please book a check-up first.':'First-time patients must be booked for a check-up first.'}</p>`}

      <div class="form-group full"><label for="b-reason">Chief complaint <span class="required">*</span></label>
        <textarea id="b-reason" rows="2" maxlength="1000" placeholder="What brings you to the clinic? e.g. fever since yesterday, toothache on the lower left" aria-describedby="b-reason-help">${editing?escapeHtml(editing.reason||''):''}</textarea>
        <p class="form-note" id="b-reason-help">The doctor reads this before your visit.</p>
      </div>

      <div class="form-group full">
        <label>Available Doctor <span class="required">*</span></label>
        <select id="b-doc" ${bindAction('change',(event,element)=>{onBookingDoctorChange()})}>
          <option value="">Choose a doctor</option>
        </select>
        <div class="booking-doctor-note" id="b-doctor-note">Choose your doctor first to see available dates.</div>
      </div>

      <div class="form-group full">
        <label>Selected Date <span class="required">*</span></label>
        <input type="hidden" id="b-date" value="${selectedDate}">
        <div class="modern-date-btn" style="cursor:default;justify-content:flex-start">
          <i class="bi bi-calendar3"></i>
          <span id="b-date-label">${selectedDate?fmtDate(selectedDate):'Select appointment date'}</span>
        </div>
      </div>

      <div class="form-group full">
        <label>Choose Appointment Date</label>
        <div class="booking-calendar-wrap"><div id="booking-modern-calendar"></div></div>
      </div>


      <div class="form-group">
        <label>Available Time Slots</label>
        <div id="slot-grid" class="slot-grid" style="min-height:40px"><span class="text-muted" style="font-size:.78rem">Select an appointment date to see available doctors and time slots.</span></div>
        <input type="hidden" id="b-time" value="${editing?editing.time:''}">
      </div>

    </div>
    <div class="modal-footer">
      <button class="btn" ${bindAction('click',(event,element)=>{closeAllModals()})}>Cancel</button>
      <button class="btn btn-primary" id="b-confirm" ${bindAction('click',(event,element)=>{saveAppt(apptId)})}>Confirm Booking</button>
    </div>
  </div>`);

  // Populate the clinician selector before fetching the calendar for an existing reschedule.
  const requestOnly=isPt&&editing&&editing.patientResponse!=='Awaiting';
  void Promise.resolve(onClinicChange(editing?.doctorId||null,editing)).then(()=>{if(requestOnly)lockRescheduleRequest();});
  if(requestOnly){
    const confirm=document.getElementById('b-confirm');if(confirm)confirm.textContent='Request reschedule';
    document.querySelector('.booking-steps').textContent='Pick a new date and time. Your doctor approves the change; until then your current appointment stays.';
  }
}

// A request keeps the doctor and service; only the date and time change.
function lockRescheduleRequest(){
  for(const id of ['b-clinic','b-service','b-doc','b-reason']){const el=document.getElementById(id);if(el){el.disabled=true;el.title='A reschedule request keeps the same doctor, service and chief complaint';}}
}

export function chooseBookingDate(date,preferredDoctorId=null){
  const day=(appState.bookingForm.availabilityDays||[]).find(day=>day.date===date);
  if(!day?.openSlots)return false;
  const input=document.getElementById('b-date'),label=document.getElementById('b-date-label');
  if(!input||!label)return false;
  input.value=date;label.textContent=fmtDate(date);document.getElementById('b-time').value='';
  const calendar=appState.calendar.modernCalendarState['booking-modern-calendar'];
  if(calendar){calendar.selected=date;calendar.viewMonth=date.slice(0,7);renderModernCalendar('booking-modern-calendar');}
  loadTimeSlots();return true;
}

export async function onClinicChange(preferredDoctorId=null,editing=null){
  const clinic=document.getElementById('b-clinic');
  const svc=document.getElementById('b-service');
  const doc=document.getElementById('b-doc');
  if(!clinic||!svc||!doc)return;

  const isDental=clinic.value==='Dental Clinic';
  const svcs=CLINIC_SERVICES[isDental?'Dental Clinic':'Medical Clinic'];
  const previousService=editing?.service||svc.value;

  svc.innerHTML=svcs.map(s=>`<option>${s}</option>`).join('');
  if(svcs.includes(previousService))svc.value=previousService;
  // The times depend on the service (an extraction or filling needs 1 hr 30 min), so reload them.
  svc.onchange=()=>{fillBookingDoctors(isDental,doc.value);void onBookingDoctorChange();};

  if(checkDentalWarn())return;
  fillBookingDoctors(isDental,preferredDoctorId);
  await onBookingDoctorChange();
  if(editing){
    if([...svc.options].some(o=>o.value===editing.service))svc.value=editing.service;
    if(chooseBookingDate(editing.date))selectSlot(editing.time);
  }
}

// Doctors are listed with the services they render, and only those who render the chosen service.
function fillBookingDoctors(isDental,preferredDoctorId=null){
  const svc=document.getElementById('b-service'),doc=document.getElementById('b-doc');
  if(!svc||!doc)return;
  const doctors=(isDental?getDentalDoctors():getMedDoctors()).filter(d=>doctorRendersService(d,svc.value));
  const services=d=>(d.servicesRendered?.length?d.servicesRendered:CLINIC_SERVICES[isDental?'Dental Clinic':'Medical Clinic']).join(', ');
  const keep=preferredDoctorId??doc.value;
  doc.innerHTML=`<option value="">${doctors.length?'Choose a doctor':'No doctor offers this service'}</option>`+doctors.map(d=>`<option value="${d.id}">${escapeHtml(docName(d))} — ${escapeHtml(services(d))}</option>`).join('');
  doc.disabled=!doctors.length;
  if(keep&&doctors.some(d=>d.id===Number(keep)))doc.value=String(keep);
  if(String(keep||'')!==doc.value)void onBookingDoctorChange();
}

// A patient who has used the semester's Dental Clinic visit cannot pick a dental doctor, service,
// date or time; everything after the clinic choice is locked until Medical Clinic is chosen.
export function checkDentalWarn(){
  const clinicEl=document.getElementById('b-clinic');
  const ptEl=document.getElementById('b-pt');
  const warnEl=document.getElementById('dental-warn');
  if(!clinicEl||!ptEl||!warnEl)return false;
  const ptId=parseInt(ptEl.value);
  const quota=ptId?dentalQuotaState(ptId,appState.bookingForm.activeBookingEditId):null;
  const locked=clinicEl.value==='Dental Clinic'&&Boolean(quota?.blocked);
  const self=appState.auth.currentUser.role==='Patient';
  warnEl.classList.toggle('show',locked);
  const why=quota?.limitReached
    ?(self?'You have completed your Dental Clinic visit for this semester.':'This patient has completed their Dental Clinic visit for this semester.')
    :(self?`You already have a Dental Clinic appointment on ${quota?.open?fmtDate(quota.open.date):'an upcoming date'}.`:`This patient already has a Dental Clinic appointment on ${quota?.open?fmtDate(quota.open.date):'an upcoming date'}.`);
  warnEl.innerHTML=locked?`<i class="bi bi-exclamation-triangle" aria-hidden="true"></i> ${why} Choose Medical Clinic to continue.`:'';
  const modal=clinicEl.closest('.modal');
  modal?.classList.toggle('booking-dental-locked',locked);
  for(const id of ['b-service','b-doc','b-reason','b-confirm']){const el=document.getElementById(id);if(el)el.disabled=locked;}
  if(locked){
    appState.bookingForm.availabilityRequest=(appState.bookingForm.availabilityRequest||0)+1;
    appState.bookingForm.availabilityDays=[];
    const doc=document.getElementById('b-doc');if(doc)doc.innerHTML='<option value="">Not available</option>';
    const note=document.getElementById('b-doctor-note');if(note)note.textContent=quota?.limitReached?'Dental Clinic booking is closed for this patient until next semester.':'Finish or cancel the upcoming dental appointment first.';
    document.getElementById('b-date').value='';document.getElementById('b-time').value='';
    document.getElementById('b-date-label').textContent='Not available';
    const today=clinicToday();
    initModernCalendar('booking-modern-calendar','',today,'chooseBookingDate',{allowEmptySelection:true,maxDate:today,availableDates:[],viewMonth:today.slice(0,7),showAppointmentHints:false,showTodayButton:false});
    document.getElementById('slot-grid').innerHTML='<span class="text-muted" style="font-size:.78rem">No time slots while the Dental Clinic limit is reached.</span>';
  }
  return locked;
}

export function timeToMinutes(t){return scheduleRules.timeToMinutes(t);}
export function appointmentSlotBaseTimes(doc){return scheduleRules.appointmentSlotBaseTimes(doc);}
export function getSlotOverride(docId,date){
  appState.data.DB.settings.slotOverrides=Array.isArray(appState.data.DB.settings.slotOverrides)?appState.data.DB.settings.slotOverrides:[];
  return appState.data.DB.settings.slotOverrides.find(o=>o.doctorId===docId&&o.date===date)||null;
}
export function isDefaultLunchSlot(time,doc){
  return scheduleRules.isDefaultLunchSlot(time,doc,appState.data.DB.settings);
}
export function slotAvailabilityState(doc,date,time){
  const override=getSlotOverride(doc.id,date),blocked=(override&&override.blockedTimes)||[],available=(override&&override.availableTimes)||[];
  if(blocked.includes(time))return {blocked:true,label:'Unavailable',kind:'blocked'};
  if(isDefaultLunchSlot(time,doc)&&!available.includes(time))return {blocked:true,label:'Lunch break',kind:'lunch'};
  if(date===clinicToday()){const parts=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Manila',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date()),nowMin=timeToMinutes(parts);if(timeToMinutes(time)<=nowMin)return {blocked:true,label:'Past time',kind:'past'};}
  // Bookings are made at least the clinic's lead time ahead; nearer slots stay open for clinic reappointments.
  {
    const lead=Number(appState.data.DB.settings?.bookingLeadHours??24);
    if(lead>0&&new Date(`${date}T${time}:00+08:00`).getTime()<Date.now()+lead*3600*1000)return {blocked:true,label:'Reappointments only',kind:'reserved'};
  }
  return {blocked:false,label:'Available',kind:'available'};
}

export function loadTimeSlots(){
  const docId=parseInt((document.getElementById('b-doc')||{}).value);
  const date=(document.getElementById('b-date')||{}).value;
  const grid=document.getElementById('slot-grid');
  if(!grid)return;
  if(!date){grid.innerHTML='<span class="text-muted" style="font-size:.78rem">'+(docId?'Choose a highlighted date to see times.':'Choose your doctor first.')+'</span>';return;}
  if(!docId){grid.innerHTML='<span class="text-muted" style="font-size:.78rem">No doctor is available for the selected date and clinic.</span>';return;}
  const day=(appState.bookingForm.availabilityDays||[]).find(day=>day.date===date);
  if(!day?.openSlots){grid.innerHTML='<p class="text-muted">No openings remain on this date. Choose another highlighted date.</p>';return;}
  const selectedTime=document.getElementById('b-time')?.value;
  // Native buttons provide pointer, keyboard, focus and disabled behavior with one actual function call.
  grid.innerHTML=day.slots.map(slot=>`<button type="button" data-time="${slot.time}" class="slot ${slot.kind} ${slot.available&&selectedTime===slot.time?'selected':''}" ${slot.available?'':'disabled'} aria-pressed="${slot.available&&selectedTime===slot.time}" ${bindAction('click',()=>selectSlot(slot.time))} title="${escapeHtml(slot.label)}">${fmtTime(slot.time)}<span class="slot-state">${escapeHtml(slot.label)}</span></button>`).join('');
}

export function selectSlot(time){
  const date=document.getElementById('b-date')?.value,day=(appState.bookingForm.availabilityDays||[]).find(day=>day.date===date);
  const slot=day?.slots.find(slot=>slot.time===time);
  if(!slot?.available)return false;
  const doc=getUserById(Number(document.getElementById('b-doc')?.value));
  if(!doc||slotAvailabilityState({...doc,...day?.schedule},date,time).blocked)return false;
  document.getElementById('b-time').value=time;
  // Keep keyboard focus on the chosen button instead of replacing the slot grid.
  document.querySelectorAll('#slot-grid button.slot').forEach(button=>{const selected=!button.disabled&&button.dataset.time===time;button.classList.toggle('selected',selected);button.setAttribute('aria-pressed',String(selected));});
  return true;
}

export async function saveAppt(editId){
  const ptId=parseInt(document.getElementById('b-pt').value);
  const clinic=document.getElementById('b-clinic').value;
  const svc=document.getElementById('b-service').value;
  const docId=parseInt(document.getElementById('b-doc').value);
  const date=document.getElementById('b-date').value;
  const time=document.getElementById('b-time').value;
  const reason=document.getElementById('b-reason').value.trim();
  const msg=document.getElementById('book-msg');
  hideAlert(msg);

  if(!ptId||!clinic||!svc||!docId||!date){showAlert(msg,'All required fields must be filled.');return;}
  if(reason.length<3){showAlert(msg,'Describe your complaint or reason for the visit.');document.getElementById('b-reason')?.focus();return;}
  if(!time){showAlert(msg,'Please select a time slot.');return;}
  if(date<appState.clinicInformation.TODAY){showAlert(msg,'Cannot book in the past.');return;}

  const pt=getPatientById(ptId);
  const doc=getUserById(docId);
  if(appState.auth.currentUser?._realSupabase&&(!pt?._realSupabase||!doc?._realSupabase)){
    showAlert(msg,'Please select a real CampusCare patient and doctor.');return;
  }

  const selectedDay=(appState.bookingForm.availabilityDays||[]).find(day=>day.date===date);
  const bookingError=validateCampusBooking(doc,pt,date,time,editId,clinic,selectedDay?.schedule);
  if(bookingError){showAlert(msg,bookingError);return;}
  const slotState=doc?slotAvailabilityState({...doc,...selectedDay?.schedule},date,time):null;
  if(slotState&&slotState.blocked){showAlert(msg,`This slot is unavailable (${slotState.label}). Please choose another time.`);loadTimeSlots();return;}

  if(clinic==='Dental Clinic'&&checkDentalQuota(ptId,editId)){
    showAlert(msg,dentalQuotaState(ptId,editId).limitReached?'Dental Clinic booking denied: the semester limit of completed visits is reached.':'There is already an upcoming Dental Clinic appointment.');return;
  }

  const priority=patientPriority(pt)||'Student';
  const existing=editId?appointmentRecords().find(a=>a.id===Number(editId)):null;
  if(editId&&(!existing||existing.status!=='Scheduled'||(appState.auth.currentUser.role==='Patient'&&existing.patientId!==appState.auth.currentPatient?.id))){showAlert(msg,'Only an existing scheduled appointment you can access may be rescheduled.');return;}

  const requestOnly=Boolean(existing)&&appState.auth.currentUser.role==='Patient'&&existing.patientResponse!=='Awaiting';
  if(requestOnly&&patientRescheduleState(existing)==='closed'){showAlert(msg,`Reschedule requests close ${RESCHEDULE_CUTOFF_HOURS} hours before your appointment. Please contact the clinic.`);return;}
  const btn=document.querySelector('.modal-footer .btn-primary');
  const oldText=btn?.textContent;
  if(btn){btn.disabled=true;btn.textContent=requestOnly?'Sending request…':existing?'Rescheduling…':'Booking…';}

  try{
    if(appState.auth.currentUser?._realSupabase){
      await appointmentAction({
        action:existing?'reschedule':'create',
        appointment_id:existing?.dbAppointmentId,
        patient_id:pt.dbPatientId,
        doctor_id:doc.dbUserId,
        clinic,
        service:svc,
        appointment_date:date,
        appointment_time:time,
        reason,
        priority
      });
      await syncRealAppointments();
    }else{
      // Legacy demo fallback.
      if(existing){
        Object.assign(existing,{clinic,service:svc,doctorId:docId,date,time,reason});
      }else{
        const newId=appState.data.DB.nextApptId++;
        appState.data.DB.appointments.push({id:newId,patientId:ptId,doctorId:docId,clinic,service:svc,date,time,reason,status:'Scheduled',priority,college:pt?pt.college:'',createdBy:appState.auth.currentUser.id,notes:'',createdAt:appState.clinicInformation.TODAY});
        persistDB();
      }
    }

    persistDB();
    discardCampusDraft('booking',false);
    void refreshTaskBadges(true);
    closeAllModals();
    const forSelf=appState.auth.currentUser.role==='Patient';
    if(requestOnly){
      await renderMyAppointments();
      showRescheduleRequested({appt:existing,doctor:doc,date,time});
      return;
    }
    if(forSelf)await renderMyAppointments();
    else await refreshAppointmentViews();
    // Patients get a confirmation that spells out what to bring; staff get a reminder to pass on.
    const booked=appointmentRecords().find(x=>x.patientId===ptId&&x.date===date&&x.time===time&&['Scheduled','Pending','Confirmed'].includes(x.status));
    const queue=booked?queueLabel(booked):'';
    if(forSelf)showBookingConfirmation({rescheduled:Boolean(existing),clinic,service:svc,doctor:doc,date,time,patient:pt,queue,appointment:booked});
    else toast(existing?`Rescheduled for ${fmtDate(date)} at ${fmtTime(time)}. Remind the patient to bring a signed COR.`:`Booked for ${fmtDate(date)} at ${fmtTime(time)}. Remind the patient to bring a signed COR.`,'success',6000,{title:existing?'Appointment rescheduled':'Appointment booked'});
  }catch(e){
    showAlert(msg,e?.message||'Unable to save appointment.');
  }finally{
    if(btn){btn.disabled=false;btn.textContent=oldText||'Confirm Booking';}
  }
}

// Booking priority comes from who the patient is, never from a choice at booking time.
export function patientPriority(pt){
  if(!pt)return '';
  return pt.personType==='Teaching Personnel'?'Teaching':pt.personType==='Non-Teaching Personnel'?'Non-Teaching':'Student';
}

// Name the term the visit falls in so the patient brings the right Certificate of Registration.
function registrationTermLabel(date){
  const key=getSemester(date);
  if(!key)return 'the current semester';
  const year=Number(key.slice(0,4));
  return `${key.endsWith('S1')?'1st':'2nd'} Semester, SY ${year}–${year+1}`;
}

export function corChecklistHtml(date,personType='Student'){
  const student=personType!=='Teaching Personnel'&&personType!=='Non-Teaching Personnel';
  return `<section class="cor-reminder" aria-labelledby="cor-reminder-title">
    <div class="cor-reminder-head"><span class="cor-badge" aria-hidden="true"><svg viewBox="0 0 64 76" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="3" width="56" height="70" rx="5"/><circle cx="15" cy="13" r="5"/><path d="M25 11h24M25 16h16"/><path d="M11 27h42M11 34h42M11 41h42M11 48h30"/><path d="M11 63c3-5 6 1 9-3s5 2 8-1" class="cor-sign"/><path d="M38 64h15" class="cor-sign"/></svg></span>
      <div><h4 id="cor-reminder-title">Bring this when you arrive</h4><p>${student?`Your <strong>signed</strong> Certificate of Registration (COR) for ${escapeHtml(registrationTermLabel(date))}.`:'Your Employee ID so the clinic can confirm your record.'}</p></div></div>
    ${student?`<ul class="cor-checklist">
      <li><span aria-hidden="true">✓</span><div><strong>Signed on the Student Signature line</strong><small>Sign your COR before you come. An unsigned COR may not be accepted.</small></div></li>
      <li><span aria-hidden="true">✓</span><div><strong>Current semester, with the Registrar's signature</strong><small>Your ID number and name must match your CampusCare account.</small></div></li>
      <li><span aria-hidden="true">✓</span><div><strong>Printed copy or a clear photo on your phone</strong><small>Bring your Student ID too.</small></div></li>
    </ul>`:''}
  </section>`;
}

export function showBookingConfirmation({rescheduled,clinic,service,doctor,date,time,patient,queue='',appointment=null}){
  clearToasts();
  openModal(`<div class="modal booking-done" role="dialog" aria-labelledby="booking-done-title">
    <div class="modal-body">
      <div class="booking-done-head"><span class="booking-done-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M5 13l4 4L19 7"/></svg></span>
        <h3 id="booking-done-title">${rescheduled?'Appointment rescheduled':'Appointment booked'}</h3>
        <p>We'll remind you before your visit.</p></div>
      <dl class="booking-done-summary">
        <div><dt>When</dt><dd>${escapeHtml(dayOfWeek(date))}, ${escapeHtml(fmtDate(date))} · ${escapeHtml(fmtTime(time))}</dd></div>
        <div><dt>Where</dt><dd>${escapeHtml(clinic)}${service?' · '+escapeHtml(service):''}</dd></div>
        ${doctor?`<div><dt>With</dt><dd>${escapeHtml(docName(doctor))}</dd></div>`:''}
        ${queue?`<div><dt>Queue</dt><dd>${escapeHtml(queue)}</dd></div>`:''}
      </dl>
      ${healthHistoryNextStepHtml(appointment)}
      ${corChecklistHtml(date,patient?.personType)}
    </div>
    <div class="modal-footer booking-done-actions"><button type="button" class="btn btn-primary" ${bindAction('click',()=>closeAllModals())}>Got it</button></div>
  </div>`);
}

export function openRescheduleModal(id){
  const appt=appointmentRecords().find(a=>a.id===Number(id));
  if(appState.auth.currentUser.role==='Patient'&&appt){
    const state=patientRescheduleState(appt);
    if(state==='closed'){toast(`Reschedule requests close ${RESCHEDULE_CUTOFF_HOURS} hours before your appointment. Please contact the clinic if you can't make it.`,'warning',7000);return;}
    if(state==='pending'){toast('You already asked to reschedule this appointment. Withdraw that request first to ask for a different time.','info',6000);return;}
  }
  openBookApptModal(id);
}

export function showRescheduleRequested({appt,doctor,date,time}){
  clearToasts();
  openModal(`<div class="modal booking-done" role="dialog" aria-labelledby="booking-done-title">
    <div class="modal-body">
      <div class="booking-done-head"><span class="booking-done-icon pending" aria-hidden="true"><i class="bi bi-hourglass-split"></i></span>
        <h3 id="booking-done-title">Reschedule request sent</h3>
        <p>${doctor?escapeHtml(docName(doctor)):'Your doctor'} will review it. We'll notify you once it's approved or declined.</p></div>
      <dl class="booking-done-summary">
        <div><dt>Requested</dt><dd>${escapeHtml(dayOfWeek(date))}, ${escapeHtml(fmtDate(date))} · ${escapeHtml(fmtTime(time))}</dd></div>
        <div><dt>Current</dt><dd>${escapeHtml(dayOfWeek(appt.date))}, ${escapeHtml(fmtDate(appt.date))} · ${escapeHtml(fmtTime(appt.time))} <span class="text-muted">(stays until approved)</span></dd></div>
        <div><dt>Where</dt><dd>${escapeHtml(appt.clinic)}${appt.service?' · '+escapeHtml(appt.service):''}</dd></div>
      </dl>
    </div>
    <div class="modal-footer booking-done-actions"><button type="button" class="btn btn-primary" ${bindAction('click',()=>closeAllModals())}>Got it</button></div>
  </div>`);
}

// Run side effects only after every feature's function exports are available.
export function initializeFeature(){
  appState.bookingForm.activeBookingEditId=null;
}
