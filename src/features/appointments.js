// appointments: imported feature APIs; state belongs to explicit application namespaces.
import {staffClinicOf,userClinic} from '../domain/clinic-scope.js';
import {state as appState} from '../app/state.js';
import {captureCampusPageToken,isCampusPageCurrent} from './navigationRaceProtection.js';
import {showDatabaseSkeleton} from './loadingSkeletons.js';
import {appointmentAction,appointmentDisplayId,appointmentRecords,syncAppointmentContext,syncRealAppointments} from './appointmentService.js';
import {escapeHtml} from './issueReports.js';
import {openApptRangePicker} from './datePicker.js';
import {openBookApptModal,openRescheduleModal} from './bookingForm.js';
import {getPatientById,getUserById} from './documentScanner.js';
import {viewAppt} from './appointmentDetails.js';
import {patientAvatarHtml,unitFilterOptionsHtml} from './patientManagement.js';
import {patientDisplayId} from './patientService.js';
import {clinicToday} from './scheduleAndDrafts.js';
import * as listData from '../domain/appointment-list.js';
import {viewPatient} from './patientForm.js';
import {fmtDate,fmtTime,priorityBadge,statusBadge} from './inputValidation.js';
import {openAddTreatmentModal} from './treatmentForm.js';
import {showConfirmDialog,toast,toastWithUndo} from './theme.js';
import {persistDB} from './persistence.js';
import {renderMyAppointments} from './patientAppointments.js';
import {closeAllModals,openModal} from './modals.js';
import {addNotif} from './notifications.js';
import {bindAction} from '../dependencies.js';
import {refreshTaskBadges} from './topbarAndNavigation.js';
import {canManageSlots,openSlotManager} from './slotManager.js';
import {canDeclareEmergency,openEmergencyModal,openReappointModal,queueNumber} from './reappointment.js';
import {csvDate,csvFileName,csvTime} from '../shared/csv.js';
import {downloadTable} from './downloadFormats.js';
import {openTriageVitalsModal,triageVitalsChipHtml} from './triageVitals.js';
import {hasTriageVitals} from '../../supabase/functions/_shared/triage-vitals.js';
// ================================================================
// APPOINTMENTS PAGE (Staff/Admin/Doctor)
// ================================================================
export async function renderAppointments(){
  const c=document.getElementById('app-content');
  const pageToken=captureCampusPageToken();
  if(appState.auth.currentUser?._realSupabase){
    showDatabaseSkeleton('table');
    try{await syncAppointmentContext();}
    catch(e){
      if(!isCampusPageCurrent('appointments',pageToken))return;
      console.error('Appointments sync:',e);
      c.innerHTML=`<div class="alert alert-danger show">${escapeHtml(e?.message||'Unable to load appointments.')}</div><button class="btn btn-sm" ${bindAction('click',(event,element)=>{renderAppointments()})}>Retry</button>`;
      return;
    }
    if(!isCampusPageCurrent('appointments',pageToken))return;
  }
  const role=appState.auth.currentUser.role;
  const ui=appState.appointments??={};
  ui.view=ui.view||'upcoming';ui.page=1;
  const ownClinic=staffClinicOf(appState.auth.currentUser);
  const doctors=role==='Doctor'?[]:(appState.data.DB.users||[]).filter(u=>u.role==='Doctor'&&(!appState.auth.currentUser._realSupabase||u._realSupabase)&&(!ownClinic||userClinic(u)===ownClinic));
  const headActions=`<div class="appt-head-actions">${canManageSlots()?`<button class="btn btn-sm" id="appt-manage-slots" ${bindAction('click',()=>openSlotManager())}><i class="bi bi-sliders" aria-hidden="true"></i> Manage time slots</button>`:''}
      ${role==='Staff'&&canDeclareEmergency()?`<button class="btn btn-sm btn-danger" id="appt-emergency" title="A doctor cannot see patients: return a day's remaining appointments for reappointment" ${bindAction('click',()=>openEmergencyModal())}><i class="bi bi-exclamation-octagon" aria-hidden="true"></i> Doctor emergency</button>`:''}
      ${role!=='Doctor'?`<button class="btn btn-primary btn-sm" ${bindAction('click',()=>{openBookApptModal()})}>+ Book Appointment</button>`:''}</div>`;
  c.innerHTML=`
    <div class="appt-head${role==='Doctor'?' appt-head-doctor':''}"><div class="appt-views" role="tablist" aria-label="Appointment lists" id="appt-views"></div>
      ${headActions}</div>
    <div class="toolbar appt-toolbar">
      <input type="search" placeholder="Search patient, ID, appointment #${appState.auth.currentUser.role==='Doctor'?'':', doctor'} or service" aria-label="Search appointments" id="appt-search" ${bindAction('input',()=>{ui.page=1;renderApptTable()})}>
      <select id="appt-status" aria-label="Status" ${bindAction('change',()=>{ui.page=1;renderApptTable()})}>
        <option value="">All statuses</option>
        <option>Scheduled</option><option>Completed</option><option>Cancelled</option><option>No-show</option>
      </select>
      <select id="appt-college" aria-label="College or department" ${bindAction('change',()=>{ui.page=1;renderApptTable()})}>${unitFilterOptionsHtml('')}</select>
      <select id="appt-session" aria-label="Class session" ${bindAction('change',()=>{ui.page=1;renderApptTable()})}><option value="">All class sessions</option><option value="Morning">Morning class</option><option value="Evening">Evening class</option></select>
      ${appState.auth.currentUser.role==='Doctor'||ownClinic?'':`      <select id="appt-clinic" aria-label="Clinic" ${bindAction('change',()=>{ui.page=1;renderApptTable()})}>
        <option value="">All clinics</option>
        <option>Medical Clinic</option><option>Dental Clinic</option>
      </select>`}
      ${doctors.length?`<select id="appt-doctor" aria-label="Doctor" ${bindAction('change',()=>{ui.page=1;renderApptTable()})}><option value="">All doctors</option>${doctors.map(d=>`<option value="${d.id}">Dr. ${escapeHtml(d.fname+' '+d.lname)}</option>`).join('')}</select>`:''}
      <div class="appt-range-filter"><input type="hidden" id="appt-date-from"><input type="hidden" id="appt-date-to"><button type="button" class="modern-date-btn" aria-label="Filter by date range" ${bindAction('click',()=>{openApptRangePicker()})}><i class="bi bi-calendar3" aria-hidden="true"></i><span id="appt-range-label">All dates</span></button></div>
      <button class="btn btn-sm" ${bindAction('click',()=>exportAppointmentsCsv())}><i class="bi bi-download" aria-hidden="true"></i> Download</button>
    </div>
    <p class="patient-filter-summary" id="appt-summary" role="status" aria-live="polite"></p>
    <div class="card"><div id="appt-table"></div></div>`;
  renderApptTable();
}

const APPT_VIEWS=[
  ['upcoming','Upcoming','Scheduled for today or later'],
  ['outcome','Needs outcome','Past appointments still marked Scheduled'],
  ['history','History','Completed, cancelled and no-show'],
  ['all','All','Every appointment']
];
const APPT_PAGE_SIZE=25;
export const clinicNow=()=>new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Manila',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date());

// Every filter except the tab, so tab counts show what each list would contain.
function filteredAppointments(){
  const value=id=>document.getElementById(id)?.value||'';
  const q=value('appt-search').trim().toLowerCase(),stat=value('appt-status'),unit=value('appt-college'),clinic=value('appt-clinic'),session=value('appt-session');
  const doctor=Number(value('appt-doctor'))||0,dateFrom=value('appt-date-from'),dateTo=value('appt-date-to');
  const account=appState.auth.currentUser;
  return appointmentRecords().filter(a=>{
    if(account.role==='Doctor'&&a.doctorId!==account.id)return false;
    const pt=getPatientById(a.patientId),doc=getUserById(a.doctorId);
    const haystack=[pt?`${pt.fname} ${pt.lname} ${pt.lname}, ${pt.fname} P-${patientDisplayId(pt)} ${pt.idNo||''}`:'',`#${appointmentDisplayId(a)} ${a.dbAppointmentId||a.id}`,doc?`Dr. ${doc.fname} ${doc.lname}`:'',a.clinic,a.service,a.reason].join(' ').toLowerCase();
    return (!q||haystack.includes(q))&&(!stat||a.status===stat)&&(!unit||(a.college||pt?.college||'')===unit)
      &&(!clinic||a.clinic===clinic)&&(!session||(pt?.personType==='Student'&&pt?.classSession===session))&&(!doctor||a.doctorId===doctor)&&(!dateFrom||a.date>=dateFrom)&&(!dateTo||a.date<=dateTo);
  });
}

function describeAppointment(a){
  const pt=getPatientById(a.patientId),doc=getUserById(a.doctorId);
  return {no:appointmentDisplayId(a),date:csvDate(a.date),time:csvTime(a.time),status:a.status,priority:a.priority||pt?.personType||'',
    patientNo:pt?`P-${patientDisplayId(pt)}`:'',lastName:pt?.lname||'Unknown',firstName:pt?.fname||'',college:a.college||pt?.college||'',
    clinic:a.clinic,service:a.service||'',reason:a.reason||'',doctor:doc?`Dr. ${doc.fname} ${doc.lname}`:''};
}
export function exportAppointmentsCsv(){
  const view=appState.appointments?.view||'upcoming',today=clinicToday();
  const rows=listData.sortAppointments(filteredAppointments().filter(a=>view==='all'||listData.appointmentView(a,today)===view),view);
  downloadTable(csvFileName(`appointments ${view}`,today),listData.appointmentsCsv(rows,describeAppointment));
}

export function apptActionButtons(a,allowed,{compact=true}={}){
  const size=compact?'btn-xs':'btn-sm';
  const primary=allowed.document
    ?`<button class="btn ${size} btn-primary" ${bindAction('click',()=>{closeAllModals();openAddTreatmentModal(a.id)})}><i class="bi bi-journal-medical" aria-hidden="true"></i> Add notes &amp; complete</button>`
    :allowed.vitals
      ?`<button class="btn ${size} ${hasTriageVitals(a.triageVitals)?'':'btn-primary'}" ${bindAction('click',()=>openTriageVitalsModal(a.id))}><i class="bi bi-heart-pulse" aria-hidden="true"></i> ${hasTriageVitals(a.triageVitals)?'Edit vitals':'Take vitals'}</button>`
      :`<button class="btn ${size}" ${bindAction('click',()=>viewAppt(a.id))}>View</button>`;
  // The manual reminder is shown on the row, not tucked in the menu.
  const remind=allowed.remind?`<button class="btn ${size} appt-remind" title="Send the patient a reminder in CampusCare and by email" ${bindAction('click',()=>sendApptNotif(a.id))}><i class="bi bi-bell" aria-hidden="true"></i> Remind</button>`:'';
  const more=[
    allowed.reschedule&&`<button type="button" role="menuitem" ${bindAction('click',()=>{closeAllModals();openRescheduleModal(a.id)})}><i class="bi bi-calendar2-week" aria-hidden="true"></i> Reschedule</button>`,
    allowed.noShow&&`<button type="button" role="menuitem" ${bindAction('click',()=>noShowAppt(a.id))}><i class="bi bi-person-x" aria-hidden="true"></i> Mark no-show</button>`,
    allowed.reappoint&&`<button type="button" role="menuitem" ${bindAction('click',()=>{closeAllModals();openReappointModal(a.id)})}><i class="bi bi-calendar2-x" aria-hidden="true"></i> ${listData.appointmentHasStarted(a,{today:clinicToday(),now:clinicNow()})?'Return for reappointment':'Can’t push through · reschedule'}</button>`
  ].filter(Boolean);
  return {primary:primary+remind,more};
}
export function apptMenuHtml(more,label){
  if(!more.length)return '';
  return `<details class="row-menu" ${bindAction('toggle',(event,element)=>{placeRowMenu(element);if(element.open)for(const other of document.querySelectorAll('.row-menu[open]'))if(other!==element)other.open=false;})}>
    <summary class="btn btn-xs" aria-label="More actions for ${escapeHtml(label)}"><i class="bi bi-three-dots" aria-hidden="true"></i></summary>
    <div class="row-menu-list" popover="manual" role="menu"${bindAction('click',(event,element)=>{if(event.target.closest('button'))element.closest('details').open=false;})}>${more.join('')}</div>
  </details>`;
}
// The menu opens in the top layer so the table's scroll box cannot cut it off.
function placeRowMenu(details){
  const list=details.querySelector('.row-menu-list');
  if(!details.open){list.hidePopover();return;}
  list.showPopover();
  const button=details.querySelector('summary').getBoundingClientRect();
  const below=button.bottom+4,fits=below+list.offsetHeight<=window.innerHeight-8;
  list.style.top=`${fits?below:Math.max(8,button.top-list.offsetHeight-4)}px`;
  list.style.left=`${Math.max(8,button.right-list.offsetWidth)}px`;
  list.style.right='auto';
}
export function appointmentAllowedActions(a){
  return listData.appointmentActions(a,{role:appState.auth.currentUser.role,userId:appState.auth.currentUser.id,today:clinicToday(),now:clinicNow()});
}

export function renderApptTable(){
  const el=document.getElementById('appt-table');
  if(!el)return;
  const ui=appState.appointments??={view:'upcoming',page:1};
  const today=clinicToday(),doctorView=appState.auth.currentUser.role==='Doctor';
  const filtered=filteredAppointments();
  const counts=listData.appointmentViewCounts(filtered,today);
  const tabs=document.getElementById('appt-views');
  if(tabs)tabs.innerHTML=APPT_VIEWS.map(([id,label,hint])=>`<button type="button" role="tab" class="appt-view ${ui.view===id?'active':''} ${id==='outcome'&&counts.outcome?'attention':''} ${id==='upcoming'||id==='outcome'?'pink':''}" aria-selected="${ui.view===id}" title="${hint}" ${bindAction('click',()=>{ui.view=id;ui.page=1;renderApptTable();})}>${label}<span class="appt-view-count">${counts[id]}</span></button>`).join('');
  const all=listData.sortAppointments(filtered.filter(a=>ui.view==='all'||listData.appointmentView(a,today)===ui.view),ui.view);
  const pages=Math.max(1,Math.ceil(all.length/APPT_PAGE_SIZE));
  const page=Math.min(Math.max(1,ui.page||1),pages);ui.page=page;
  const rows=all.slice((page-1)*APPT_PAGE_SIZE,page*APPT_PAGE_SIZE);
  const summary=document.getElementById('appt-summary');
  if(summary)summary.textContent=`${all.length} appointment${all.length===1?'':'s'} · ${APPT_VIEWS.find(([id])=>id===ui.view)[1]}`;
  if(!all.length){
    const empty={upcoming:'No upcoming appointments match these filters.',outcome:'Nothing to close out. Every past appointment has an outcome.',history:'No completed, cancelled or no-show appointments match these filters.',all:'No appointments match these filters.'}[ui.view];
    el.innerHTML=`<div class="empty-state"><i class="bi bi-calendar2-check" aria-hidden="true" style="font-size:1.6rem"></i><p>${empty}</p></div>`;
    return;
  }
  let lastDay='';
  const body=rows.map(a=>{
    const pt=getPatientById(a.patientId),doc=getUserById(a.doctorId);
    const name=pt?`${pt.lname}, ${pt.fname}`:'Unknown patient';
    const {primary,more}=apptActionButtons(a,appointmentAllowedActions(a));
    const heading=a.date!==lastDay?`<tr class="appt-day-row"><th colspan="${doctorView?6:7}" scope="rowgroup">${escapeHtml(listData.appointmentDayHeading(a.date,today))}</th></tr>`:'';
    lastDay=a.date;
    const overdue=listData.appointmentView(a,today)==='outcome';
    // The row itself is not clickable, so every row needs a View button.
    const view=primary.includes('>View</button>')?'':`<button class="btn btn-xs" ${bindAction('click',()=>viewAppt(a.id))}>View</button>`;
    return `${heading}<tr class="appt-row">
      <td data-label="Time"><strong class="appt-time">${fmtTime(a.time)}</strong><div class="text-muted">#${appointmentDisplayId(a)}${a.status==='Scheduled'?` · No. ${queueNumber(a)}`:''}</div></td>
      <td data-label="Patient"><div class="pt-identity">${pt?patientAvatarHtml(pt,32):''}<div>${pt?`<button type="button" class="link-btn" ${bindAction('click',(event)=>{event.stopPropagation();viewPatient(pt.id)})}><strong>${escapeHtml(name)}</strong></button>`:`<strong>${escapeHtml(name)}</strong>`}<div class="text-muted">${pt?`P-${patientDisplayId(pt)} · `:''}${escapeHtml(a.college||pt?.college||'—')}</div></div></div></td>
      <td data-label="Service"><strong>${escapeHtml(a.service||a.clinic||'—')}</strong><div class="text-muted">${escapeHtml(a.clinic||'')}</div></td>
      ${doctorView?'':`<td data-label="Doctor">${doc?`Dr. ${escapeHtml(doc.fname+' '+doc.lname)}`:'<span class="text-muted">Unassigned</span>'}</td>`}
      <td data-label="Priority">${priorityBadge(a.priority||pt?.personType||'')}</td>
      <td data-label="Status">${statusBadge(a.status)}${a.patientResponse==='Awaiting'&&a.status==='Scheduled'?'<div class="appt-overdue">Waiting for patient’s answer</div>':''}${overdue?'<div class="appt-overdue">Outcome needed</div>':''}${triageVitalsChipHtml(a)}</td>
      <td data-label="Actions"><div class="td-actions" ${bindAction('click',(event)=>{event.stopPropagation()})}>${primary}${view}${apptMenuHtml(more,`appointment #${appointmentDisplayId(a)}`)}</div></td>
    </tr>`;
  }).join('');
  const pager=pages>1?`<div class="pt-pager"><span>Showing ${(page-1)*APPT_PAGE_SIZE+1}–${(page-1)*APPT_PAGE_SIZE+rows.length} of ${all.length}</span>
    <div><button class="btn btn-xs" ${page===1?'disabled':''} ${bindAction('click',()=>{ui.page=page-1;renderApptTable();})}>‹ Previous</button>
    <button class="btn btn-xs" ${page===pages?'disabled':''} ${bindAction('click',()=>{ui.page=page+1;renderApptTable();})}>Next ›</button></div></div>`:'';
  el.innerHTML=`<div class="table-wrap"><table class="appt-table"><thead><tr><th scope="col">Time</th><th scope="col">Patient</th><th scope="col">Service</th>${doctorView?'':'<th scope="col">Doctor</th>'}<th scope="col">Priority</th><th scope="col">Status</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead><tbody>${body}</tbody></table></div>${pager}`;
}


// After an appointment changes, show the Appointments page again in the view the person was using
// (the calendar keeps its selected day).
export async function refreshAppointmentViews(){
  if(document.querySelector('.dashboard-a #cq-queue'))return (await import('./dashboard.js')).renderDashboard();
  return renderAppointments();
}

export function noShowAppt(id){
  const a=appointmentRecords().find(x=>x.id===Number(id));if(!a)return;
  showConfirmDialog({
    title:'Mark as No-show',
    message:`Mark appointment #${a.dbAppointmentId||id} as a no-show?`,
    confirmLabel:'Mark No-show',danger:true,
    onConfirm:recordOutcome(a,'No-show','Marked as no-show.','Unable to update appointment.')
  });
}

const CANCEL_REASONS=['Doctor unavailable','Clinic closure or emergency','Patient asked to cancel','Booked by mistake or duplicate','Patient no longer needs the visit'];

export function cancelAppt(id,patient=false){
  const a=appointmentRecords().find(x=>x.id===Number(id));if(!a)return;
  // Patients cancel their own visit with one confirmation. Clinic staff cancel someone else's
  // visit, so they give a reason the patient will see and then confirm it deliberately.
  const clinicSide=!patient&&appState.auth.currentUser?.role!=='Patient';
  const pt=getPatientById(a.patientId),doc=getUserById(a.doctorId);
  const ptName=pt?`${pt.fname} ${pt.lname}`:'this patient';
  const summary=`<dl class="cancel-summary">
      <div><dt>Patient</dt><dd>${escapeHtml(ptName)}</dd></div>
      <div><dt>When</dt><dd>${escapeHtml(fmtDate(a.date))} · ${escapeHtml(fmtTime(a.time))}</dd></div>
      <div><dt>Where</dt><dd>${escapeHtml(a.clinic||'—')}${a.service?' · '+escapeHtml(a.service):''}</dd></div>
      ${doc?`<div><dt>Doctor</dt><dd>Dr. ${escapeHtml(doc.fname+' '+doc.lname)}</dd></div>`:''}
    </dl>`;
  if(!clinicSide){
    // The patient's own visit: one clear confirmation with what is being cancelled; Undo follows.
    openModal(`<div class="modal modal-sm cancel-flow">
      <div class="modal-header"><h3>Cancel appointment</h3><button class="close-btn" ${bindAction('click',()=>closeAllModals())}>✕</button></div>
      <div class="modal-body">
        ${summary}
        <div class="form-group"><label for="cancel-reason-choice">Reason</label>
          <select id="cancel-reason-choice"><option value="">Prefer not to say</option>${PATIENT_CANCEL_REASONS.map(r=>`<option>${r}</option>`).join('')}</select></div>
        <div class="form-group"><label for="cancel-appt-reason">Details <span class="text-muted">(optional)</span></label><textarea id="cancel-appt-reason" rows="2" maxlength="400"></textarea></div>
      </div>
      <div class="modal-footer">
        <button class="btn" ${bindAction('click',()=>closeAllModals())}>Keep appointment</button>
        <button class="btn btn-danger" ${bindAction('click',()=>confirmCancelAppt(id,patient,cancelReasonText()||(document.getElementById('cancel-appt-reason').value||'').trim()))}>Cancel appointment</button>
      </div>
    </div>`);
    return;
  }
  openModal(`<div class="modal modal-sm cancel-flow">
    <div class="modal-header"><div><h3>Cancel appointment</h3><p class="form-note" id="cancel-step-label">Step 1 of 2 · Reason</p></div><button class="close-btn" ${bindAction('click',()=>closeAllModals())}>✕</button></div>
    <div class="modal-body">
      ${summary}
      <section id="cancel-step-1">
        <div class="form-group"><label for="cancel-reason-choice">Reason <span class="required">*</span></label>
          <select id="cancel-reason-choice" ${bindAction('change',()=>updateCancelReason())}><option value="">Choose a reason</option>${CANCEL_REASONS.map(r=>`<option>${r}</option>`).join('')}<option value="other">Other</option></select></div>
        <div class="form-group"><label for="cancel-appt-reason">Details <span class="text-muted" id="cancel-details-optional">(optional)</span></label>
          <textarea id="cancel-appt-reason" rows="2" maxlength="400" placeholder="Anything the patient should know, e.g. how to rebook" ${bindAction('input',()=>updateCancelReason())}></textarea></div>
        <p class="form-note"><i class="bi bi-bell" aria-hidden="true"></i> ${escapeHtml(ptName)} is notified with this reason.</p>
      </section>
      <section id="cancel-step-2" hidden>
        <div class="cancel-warning"><i class="bi bi-exclamation-triangle" aria-hidden="true"></i><div><strong>${escapeHtml(ptName)} is notified right away.</strong><span>The time slot opens to other patients. You can undo this for a few seconds afterwards; after that, book a new appointment to see them again.</span></div></div>
        <p class="cancel-reason-preview" id="cancel-reason-preview"></p>
        <div class="form-group"><label for="cancel-confirm-text">Type <strong>CANCEL</strong> to confirm</label>
          <input id="cancel-confirm-text" autocomplete="off" autocapitalize="characters" spellcheck="false" ${bindAction('input',(event,element)=>{document.getElementById('cancel-final').disabled=element.value.trim().toUpperCase()!=='CANCEL';})}></div>
      </section>
    </div>
    <div class="modal-footer" id="cancel-actions">
      <button class="btn" ${bindAction('click',()=>closeAllModals())}>Keep appointment</button>
      <button class="btn btn-danger" id="cancel-next" disabled ${bindAction('click',()=>showCancelConfirmStep(id))}>Continue</button>
    </div>
  </div>`);
}

const PATIENT_CANCEL_REASONS=['Schedule conflict','Feeling better','Booked by mistake','Will book another date'];
function cancelReasonText(){
  const choice=document.getElementById('cancel-reason-choice')?.value||'',details=(document.getElementById('cancel-appt-reason')?.value||'').trim();
  if(choice==='other')return details;
  return choice?(details?`${choice}. ${details}`:choice):'';
}

function updateCancelReason(){
  const other=document.getElementById('cancel-reason-choice').value==='other';
  document.getElementById('cancel-details-optional').textContent=other?'(required)':'(optional)';
  document.getElementById('cancel-next').disabled=!cancelReasonText()||(other&&(document.getElementById('cancel-appt-reason').value.trim().length<5));
}

function showCancelConfirmStep(id){
  const reason=cancelReasonText();
  if(!reason)return;
  document.getElementById('cancel-step-1').hidden=true;document.getElementById('cancel-step-2').hidden=false;
  document.getElementById('cancel-step-label').textContent='Step 2 of 2 · Confirm';
  document.getElementById('cancel-reason-preview').textContent='Reason sent to the patient: '+reason;
  document.getElementById('cancel-actions').innerHTML=`<button class="btn" ${bindAction('click',()=>{
      document.getElementById('cancel-step-1').hidden=false;document.getElementById('cancel-step-2').hidden=true;
      document.getElementById('cancel-step-label').textContent='Step 1 of 2 · Reason';
      document.getElementById('cancel-actions').innerHTML=`<button class="btn" ${bindAction('click',()=>closeAllModals())}>Keep appointment</button><button class="btn btn-danger" id="cancel-next" ${bindAction('click',()=>showCancelConfirmStep(id))}>Continue</button>`;
    })}>Back</button><button class="btn btn-danger" id="cancel-final" disabled ${bindAction('click',()=>confirmCancelAppt(id,false,reason))}>Cancel appointment</button>`;
  document.getElementById('cancel-confirm-text').focus();
}

export async function confirmCancelAppt(id,patient=false,givenReason=null){
  const a=appointmentRecords().find(x=>x.id===Number(id));if(!a)return;
  const reason=givenReason??(document.getElementById('cancel-appt-reason')?.value||'').trim();
  closeAllModals();
  try{
    if(a._realSupabase){
      await appointmentAction({action:'cancel',appointment_id:a.dbAppointmentId,reason});
      await syncRealAppointments();
    }else{
      a.status='Cancelled';a.cancellationReason=reason;persistDB();
    }
    const rerender=()=>patient||appState.auth.currentUser.role==='Patient'?renderMyAppointments():refreshAppointmentViews();
    refreshTaskBadges(true);
    await rerender();
    toastWithUndo('Appointment cancelled.',async()=>{
      if(a._realSupabase){
        await appointmentAction({action:'undo_cancel',appointment_id:a.dbAppointmentId});
        await syncRealAppointments();
      }else{
        a.status='Scheduled';a.cancellationReason='';persistDB();
      }
      refreshTaskBadges(true);
      await rerender();
    },{undoneMessage:'Appointment restored.'});
  }catch(e){toast(e?.message||'Unable to cancel appointment.','error');}
}

// Record an outcome (or put the visit back to Scheduled when undoing one).
async function setApptStatus(a,status){
  if(a._realSupabase){
    await appointmentAction({action:'status',appointment_id:a.dbAppointmentId,status});
    await syncRealAppointments();
  }else{a.status=status;persistDB();}
  refreshTaskBadges(true);
  if(appState.auth.currentUser.role==='Patient')await renderMyAppointments();else await refreshAppointmentViews();
}
function recordOutcome(a,status,done,failure){
  return async()=>{
    try{await setApptStatus(a,status);}
    catch(e){toast(e?.message||failure,'error');return;}
    closeAllModals();
    toastWithUndo(done,()=>setApptStatus(a,'Scheduled'),{undoneMessage:'Appointment is scheduled again.'});
  };
}

// Reminders are in-app notifications on the patient's account; the server allows one per appointment
// every 12 hours so a patient is not flooded.
export async function sendApptNotif(id){
  const a=appointmentRecords().find(x=>x.id===Number(id));
  if(!a)return;
  const pt=getPatientById(a.patientId);
  if(!pt)return;
  const name=`${pt.fname} ${pt.lname}`;
  try{
    let email='none';
    if(a._realSupabase){
      email=(await appointmentAction({action:'remind',appointment_id:a.dbAppointmentId}))?.email||'none';
    }else{
      const u=appState.data.DB.users.find(x=>x.id===pt.userId);
      if(!u){toast(`${name} has no CampusCare account to notify.`,'warning');return;}
      const personnel=['Teaching Personnel','Non-Teaching Personnel'].includes(pt.personType);
      addNotif(u.id,'Appointment Reminder',`${a.clinic} · ${fmtDate(a.date)} at ${fmtTime(a.time)}. ${personnel?'Bring your Employee ID.':'Bring your signed COR for this semester and your Student ID.'}`,'warning');
    }
    // Say exactly where the reminder went: CampusCare always, email when delivery is set up.
    const where={sent:'in CampusCare and by email',queued:'in CampusCare, and by email shortly',not_configured:'in CampusCare (email is not set up yet)'}[email]||'in CampusCare';
    const bring=['Teaching Personnel','Non-Teaching Personnel'].includes(pt.personType)?'their Employee ID':'their signed COR and Student ID';
    toast(`Reminder sent to ${name} ${where}. It asks them to bring ${bring}.`,'success');
  }catch(e){toast(e?.message||'Unable to send the reminder.','error');}
}

// Run side effects only after every feature's function exports are available.
export function initializeFeature(){
  // Row action menus close on an outside click or Escape, like other menus.
  document.addEventListener('click',event=>{
    for(const menu of document.querySelectorAll('.row-menu[open]'))if(!menu.contains(event.target))menu.open=false;
  });
  // A top-layer menu does not move with its row, so close it when the page or table scrolls.
  const closeMenus=()=>{for(const menu of document.querySelectorAll('.row-menu[open]'))menu.open=false;};
  window.addEventListener('scroll',closeMenus,true);
  window.addEventListener('resize',closeMenus);
  document.addEventListener('keydown',event=>{
    if(event.key!=='Escape')return;
    const menu=document.querySelector('.row-menu[open]');
    if(menu){menu.open=false;menu.querySelector('summary')?.focus();}
  });
}
