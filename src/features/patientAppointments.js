// patientAppointments: imported feature APIs; state belongs to explicit application namespaces.
import {queueNumber,reappointmentNoticeHtml} from './reappointment.js';
import {state as appState} from '../app/state.js';
import {captureCampusPageToken,isCampusPageCurrent} from './navigationRaceProtection.js';
import {showDatabaseSkeleton} from './loadingSkeletons.js';
import {appointmentDisplayId,appointmentRecords,syncAppointmentContext} from './appointmentService.js';
import {syncRealWorkflowRequests} from './workflowRequests.js';
import {escapeHtml} from './issueReports.js';
import {currentSemester,fmtDate,fmtTime,statusBadge} from './inputValidation.js';
import {dentalQuotaState,getUserById} from './documentScanner.js';
import {openBookApptModal,openRescheduleModal} from './bookingForm.js';
import {viewAppt} from './appointmentDetails.js';
import {cancelAppt} from './appointments.js';
import {appointmentHasStarted} from '../domain/appointment-list.js';
import {clinicToday} from './scheduleAndDrafts.js';
import {viewTreatmentForAppt} from './treatmentForm.js';
import {bindAction} from '../dependencies.js';
import {RESCHEDULE_CUTOFF_HOURS,patientRescheduleState} from '../domain/reschedule-requests.js';
import {appointmentAction} from './appointmentService.js';
import {showConfirmDialog,toast} from './theme.js';
import {fillHealthHistorySlots,healthHistorySlotHtml} from './dentalHealthHistory.js';
import {paginate,pagerHtml} from '../ui/pager.js';
// ================================================================
// PATIENT – MY APPOINTMENTS
// ================================================================
export async function renderMyAppointments(){
  const c=document.getElementById('app-content');
  const pageToken=captureCampusPageToken();
  if(appState.auth.currentUser?._realSupabase){
    showDatabaseSkeleton('table');
    try{
      await syncAppointmentContext();
      await syncRealWorkflowRequests();
    }
    catch(e){
      if(!isCampusPageCurrent('my-appointments',pageToken))return;
      console.error('My appointments sync:',e);
      c.innerHTML=`<div class="alert alert-danger show">${escapeHtml(e?.message||'Unable to load appointments.')}</div><button class="btn btn-sm" ${bindAction('click',(event,element)=>{renderMyAppointments()})}>Retry</button>`;
      return;
    }
    if(!isCampusPageCurrent('my-appointments',pageToken))return;
  }
  const pt=appState.auth.currentPatient;
  if(!pt){c.innerHTML='<div class="alert alert-warning show">No patient record linked. Contact admin.</div>';return;}
  const appts=appointmentRecords().filter(a=>a.patientId===pt.id);
  const sem=currentSemester();
  const quota=dentalQuotaState(pt.id);
  const dentalUsed=quota.limitReached;
  const proposals=appts.filter(a=>a.patientResponse==='Awaiting'&&a.status==='Scheduled');

  c.innerHTML=`
    ${proposals.map(a=>reappointmentNoticeHtml(a,{onPickAnother:openRescheduleModal})).join('')}
    <div class="card" style="${dentalUsed?'border-left:3px solid var(--warning)':''}">
      <div class="card-header"><h3>Dental Clinic Quota</h3></div>
      <div style="display:flex;align-items:center;gap:1rem;flex-wrap:wrap">
        <div><span class="badge ${dentalUsed?'badge-danger':quota.open?'badge-info':'badge-success'}">${dentalUsed?'Limit Reached':quota.open?'Visit booked':'Available'}</span></div>
        <div class="text-muted">You may avail the Dental Clinic <strong>${appState.data.DB.settings.dentalLimitPerSemester}x</strong> per semester (${quota.completed} completed so far). Only completed visits count. Medical services are unlimited.</div>
      </div>
    </div>
    <div class="card">
      <div class="card-header">
        <h3>My Appointments</h3>
        <button class="btn btn-primary btn-sm" ${bindAction('click',(event,element)=>{openBookApptModal()})}>+ Book Appointment</button>
      </div>
      <div class="tabs">
        <button class="tab active" ${bindAction('click',(event,element)=>{filterMyAppts('all',element)})}>All</button>
        <button class="tab" ${bindAction('click',(event,element)=>{filterMyAppts('Scheduled',element)})}>Scheduled</button>
        <button class="tab" ${bindAction('click',(event,element)=>{filterMyAppts('Completed',element)})}>Completed</button>
        <button class="tab" ${bindAction('click',(event,element)=>{filterMyAppts('Cancelled',element)})}>Cancelled</button>
      </div>
      <div id="my-appts-list"></div>
    </div>`;
  renderMyApptsList(appts,'all');
}

export function filterMyAppts(f,el){
  document.querySelectorAll('#app-content .tab').forEach(t=>t.classList.remove('active'));
  el.classList.add('active');
  const pt=appState.auth.currentPatient;
  const appts=appointmentRecords().filter(a=>a.patientId===pt.id);
  renderMyApptsList(appts,f);
}

export function renderMyApptsList(appts,filter){
  const el=document.getElementById('my-appts-list');
  if(!el)return;
  let list=appts;
  if(filter!=='all')list=appts.filter(a=>a.status===filter);
  list=list.slice().sort((a,b)=>b.date.localeCompare(a.date));
  if(!list.length){el.innerHTML='<div class="empty-state"><p>No appointments found.</p></div>';return;}
  const page=paginate('my-appointments',list,{signature:filter});
  el.innerHTML=`<div class="table-wrap"><table><thead><tr><th>#</th><th>Clinic</th><th>Service</th><th>Date</th><th>Time</th><th>Doctor</th><th>Status</th><th>Actions</th></tr></thead><tbody>${
    page.rows.map(a=>{
      const doc=getUserById(a.doctorId);
      const canCancel=a.status==='Scheduled'&&!appointmentHasStarted(a,{today:clinicToday(),now:new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Manila',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date())});
      // A past booking the clinic has not closed must not look upcoming.
      const overdue=a.status==='Scheduled'&&a.patientResponse!=='Awaiting'&&a.date<clinicToday();
      const reschedule=a.status==='Scheduled'&&!overdue?patientRescheduleState(a):'none';
      const request=a.rescheduleRequest;
      return`<tr style="cursor:pointer" ${bindAction('click',(event,element)=>{viewAppt((a.id))})} title="Click to open appointment">
        <td>#${appointmentDisplayId(a)}</td><td>${escapeHtml(a.clinic||'')}</td><td>${escapeHtml(a.service||'')}</td>
        <td>${fmtDate(a.date)}</td><td>${fmtTime(a.time)}${a.status==='Scheduled'&&!overdue?`<div class="text-muted queue-no">Queue No. ${queueNumber(a)}</div>`:''}</td>
        <td>${doc?'Dr. '+escapeHtml(doc.lname):'—'}</td>
        <td>${overdue?'<span class="badge badge-warning">Awaiting clinic update</span>':a.patientResponse==='Awaiting'&&a.status==='Scheduled'?'<span class="badge badge-warning">New time proposed</span>':reschedule==='pending'?`<span class="badge badge-warning">Reschedule requested</span><div class="text-muted resched-note">To ${escapeHtml(fmtDate(request.date))} · ${escapeHtml(fmtTime(request.time))}, waiting for ${doc?'Dr. '+escapeHtml(doc.lname):'your doctor'}</div>`:statusBadge(a.status)}</td>
        <td><div class="td-actions" ${bindAction('click',(event,element)=>{event.stopPropagation()})}>
          ${reschedule==='open'?`<button class="btn btn-xs btn-info" ${bindAction('click',(event,element)=>{openRescheduleModal((a.id))})}>Reschedule</button>`:''}
          ${reschedule==='pending'?`<button class="btn btn-xs" ${bindAction('click',()=>withdrawReschedule(a.id))}>Withdraw request</button>`:''}
          ${reschedule==='closed'?`<span class="text-muted resched-note" title="Reschedule requests close ${RESCHEDULE_CUTOFF_HOURS} hours before the appointment">Reschedule closed · contact the clinic</span>`:''}
          ${canCancel?`<button class="btn btn-xs btn-danger" ${bindAction('click',(event,element)=>{cancelAppt((a.id),true)})}>Cancel</button>`:''}
          ${a.status==='Completed'?`<button class="btn btn-xs" ${bindAction('click',(event,element)=>{viewTreatmentForAppt((a.id))})}>View Notes</button>`:''}
          ${['Pending','Scheduled','Confirmed'].includes(a.status)?healthHistorySlotHtml(a):''}
        </div></td>
      </tr>`;
    }).join('')
  }</tbody></table></div>${pagerHtml(page,()=>renderMyApptsList(appts,filter))}`;
  void fillHealthHistorySlots(el);
}

export function withdrawReschedule(id){
  const appt=appointmentRecords().find(a=>a.id===Number(id));
  if(!appt?.rescheduleRequest)return;
  showConfirmDialog({
    title:'Withdraw reschedule request?',
    message:`Your appointment stays on ${fmtDate(appt.date)} at ${fmtTime(appt.time)}.`,
    confirmLabel:'Withdraw request',
    onConfirm:async()=>{
      try{
        await appointmentAction({action:'withdraw_reschedule',appointment_id:appt.dbAppointmentId});
        await renderMyAppointments();
        toast('Reschedule request withdrawn. Your appointment time is unchanged.','success');
      }catch(e){toast(e?.message||'The request could not be withdrawn.','error');}
    }
  });
}

// Run side effects only after every feature's function exports are available.
export function initializeFeature(){

}
