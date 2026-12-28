// doctorSchedule: imported feature APIs; state belongs to explicit application namespaces.
import {state as appState} from '../app/state.js';
import {captureCampusPageToken,isCampusPageCurrent} from './navigationRaceProtection.js';
import {showDatabaseSkeleton} from './loadingSkeletons.js';
import {appointmentRecords,syncAppointmentContext,syncRealAppointments} from './appointmentService.js';
import {escapeHtml} from './issueReports.js';
import {collegeBadge,dayOfWeek,fmtDate,fmtTime,priorityBadge,statusBadge} from './inputValidation.js';
import {getPatientById,getUserById} from './documentScanner.js';
import {viewAppt} from './appointmentDetails.js';
import {openEmergencyModal} from './reappointment.js';
import {openAddTreatmentModal} from './treatmentForm.js';
import {campusDateFieldHtml} from './datePicker.js';
import {hideAlert,showAlert,showConfirmDialog,toast,toastWithUndo} from './theme.js';
import {clinicToday} from './scheduleAndDrafts.js';
import {offerDecisionUndo,openScheduleChangeRequest,syncRealWorkflowRequests,workflowAction} from './workflowRequests.js';
import {addNotif} from './notifications.js';
import {docName} from './displayNames.js';
import {persistDB} from './persistence.js';
import {openWorkflowRequestReview,renderUsers} from './userManagement.js';
import {bindAction} from '../dependencies.js';
import {closeAllModals,openModal} from './modals.js';
import {appointmentAction} from './appointmentService.js';
import {refreshTaskBadges} from './topbarAndNavigation.js';
import {paginate,pagerHtml} from '../ui/pager.js';
import {patientAvatarHtml} from './patientManagement.js';
import {triageVitalsChipHtml} from './triageVitals.js';
import {requestAttachmentBadge,requestAttachmentFieldHtml,requestAttachmentLocal,requestAttachmentPayload} from './requestAttachments.js';
// ================================================================
// DOCTOR – SCHEDULE
// ================================================================
// Upcoming appointments are paged like the clinic appointment list.
function renderUpcomingAppointments(){
  const el=document.getElementById('ds-upcoming');if(!el)return;
  const upcoming=appState.doctorSchedule.upcoming||[];
  if(!upcoming.length){el.innerHTML='<div class="empty-state"><p>No upcoming appointments.</p></div>';return;}
  const page=paginate('doctor-upcoming',upcoming);
  el.innerHTML=`<div class="table-wrap"><table><thead><tr><th>Date</th><th>Time</th><th>Patient</th><th>College</th><th>Type</th><th>Service</th><th>Status</th><th><span class="sr-only">Actions</span></th></tr></thead><tbody>${
    page.rows.map(a=>{const pt=getPatientById(a.patientId);return`<tr style="cursor:pointer" ${bindAction('click',()=>viewAppt(a.id))} title="Open appointment">
      <td>${fmtDate(a.date)}</td><td>${fmtTime(a.time)}</td>
      <td>${pt?`<div class="pt-identity">${patientAvatarHtml(pt,28)}<strong>${escapeHtml(pt.fname+' '+pt.lname)}</strong></div>`:'Unknown'}</td>
      <td>${collegeBadge(a.college)}</td><td>${priorityBadge(a.priority)}</td>
      <td>${escapeHtml(a.service||'')}</td><td>${statusBadge(a.status)}${triageVitalsChipHtml(a)}</td>
      <td><div class="td-actions" ${bindAction('click',event=>event.stopPropagation())}>
        ${a.status==='Scheduled'&&a.date<=appState.clinicInformation.TODAY?`<button class="btn btn-xs btn-primary" ${bindAction('click',()=>openAddTreatmentModal(a.id))}><i class="bi bi-pencil-square" aria-hidden="true"></i> Add Notes &amp; Complete</button>`:''}
      </div></td>
    </tr>`;}).join('')
  }</tbody></table></div>${pagerHtml(page,renderUpcomingAppointments)}`;
}

export async function renderDoctorSchedule(){
  const c=document.getElementById('app-content');
  const pageToken=captureCampusPageToken();
  if(appState.auth.currentUser?._realSupabase){
    showDatabaseSkeleton('table');
    try{await syncAppointmentContext();}
    catch(e){
      if(!isCampusPageCurrent('schedule',pageToken))return;
      console.error('Doctor schedule sync:',e);
      c.innerHTML=`<div class="alert alert-danger show">${escapeHtml(e?.message||'Unable to load your schedule.')}</div>
        <button class="btn btn-sm" ${bindAction('click',(event,element)=>{renderDoctorSchedule()})}>Retry</button>`;
      return;
    }
    if(!isCampusPageCurrent('schedule',pageToken))return;
  }
  const myAppts=appointmentRecords().filter(a=>a.doctorId===appState.auth.currentUser.id&&a.status!=='Cancelled');
  const upcoming=myAppts.filter(a=>a.date>=appState.clinicInformation.TODAY).sort((a,b)=>a.date.localeCompare(b.date)||a.time.localeCompare(b.time));
  const today=myAppts.filter(a=>a.date===appState.clinicInformation.TODAY);
  appState.doctorSchedule.upcoming=upcoming;
  const requests=myAppts.filter(a=>a.rescheduleRequest&&['Scheduled','Confirmed'].includes(a.status))
    .sort((a,b)=>String(a.rescheduleRequest.requestedAt).localeCompare(String(b.rescheduleRequest.requestedAt)));
  c.innerHTML=`
    ${rescheduleRequestsHtml(requests)}
    <div class="grid-2">
      <div class="card">
        <div class="card-header"><h3>Today – ${fmtDate(appState.clinicInformation.TODAY)}</h3><button class="btn btn-sm btn-danger" title="Return a day's remaining appointments for reappointment" ${bindAction('click',()=>openEmergencyModal())}><i class="bi bi-exclamation-octagon" aria-hidden="true"></i> Emergency</button></div>
        ${today.length?`<div class="timeline">${today.sort((a,b)=>a.time.localeCompare(b.time)).map(a=>{const pt=getPatientById(a.patientId);return`<div class="tl-item" style="cursor:pointer" ${bindAction('click',(event,element)=>{viewAppt((a.id))})} title="Open appointment"><div class="tl-dot" style="background:${a.status==='Completed'?'#639922':'var(--primary)'}"></div><div class="tl-content"><div class="fw-500">${fmtTime(a.time)} – ${escapeHtml(pt?pt.fname+' '+pt.lname:'Unknown')}</div><div class="text-muted">${escapeHtml(a.service)} ${collegeBadge(a.college)}</div></div></div>`;}).join('')}</div>`:
        '<div class="empty-state"><p>No patients today.</p></div>'}
      </div>
      <div class="card">
        <div class="card-header"><h3>My Work Schedule</h3><button class="btn btn-sm btn-info" ${bindAction('click',()=>openScheduleChangeRequest())}>Request schedule change</button></div>
        <div class="info-row"><span class="info-label">Clinic</span><span class="info-val">${appState.auth.currentUser.specialty==='Dental'?'Dental Clinic':'Medical Clinic'} · ${escapeHtml(appState.auth.currentUser.specialty||'General Medicine')}</span></div>
        <div class="info-row"><span class="info-label">Work days</span><span class="info-val">${escapeHtml((appState.auth.currentUser.workDays||[]).join(', ')||'—')}</span></div>
        <div class="info-row"><span class="info-label">Hours</span><span class="info-val">${fmtTime(appState.auth.currentUser.startTime||'08:00')} – ${fmtTime(appState.auth.currentUser.endTime||'17:00')}</span></div>
        <div class="info-row"><span class="info-label">Appointment length</span><span class="info-val">${appState.auth.currentUser.slotDuration||60} minutes</span></div>
        <div class="info-row"><span class="info-label">Patients per day</span><span class="info-val">Up to ${appState.auth.currentUser.maxPatients||20}</span></div>
      </div>
    </div>
    <div class="card">
      <div class="card-header"><h3>Upcoming Appointments</h3></div>
      <div id="ds-upcoming"></div>
    </div>
    <div class="card">
      <div class="card-header"><h3>Time Off / Days on Leave</h3></div>
      <p class="form-note" style="margin:-.2rem 0 .8rem">Days off need administrator approval before they block bookings. Submit a request below. For an emergency or urgent meeting on a day with bookings, use <strong>Emergency</strong> above instead: it needs no approval.</p>
      <div id="leave-msg"></div>
      <div class="form-row" style="align-items:flex-end">
        <div class="form-group"><label>Date</label>${campusDateFieldHtml('leave-date','','Select Day Off',appState.clinicInformation.TODAY)}</div>
        <div class="form-group"><label>Reason (optional)</label><input type="text" id="leave-reason" placeholder="e.g. Conference, sick leave"></div>
      </div>
      ${requestAttachmentFieldHtml('leave-attach','e.g. medical certificate or conference invite')}
      <button class="btn btn-primary btn-sm" ${bindAction('click',(event,element)=>{requestDoctorLeave()})}>Request Day Off</button>
      <div class="divider"></div>
      ${getDoctorLeaveRequests(appState.auth.currentUser.id).length?`<div class="section-label">Pending Requests</div><div class="table-wrap" style="margin-bottom:.8rem"><table><thead><tr><th>Date</th><th>Reason</th><th>Status</th></tr></thead><tbody>${
        getDoctorLeaveRequests(appState.auth.currentUser.id).map(l=>`<tr class="req-row" tabindex="0" title="View request" ${bindAction('click',()=>openWorkflowRequestReview('Day Off',l.id))} ${bindAction('keydown',event=>{if(event.key==='Enter'){event.preventDefault();openWorkflowRequestReview('Day Off',l.id);}})}><td>${fmtDate(l.date)} ${requestAttachmentBadge(l)}</td><td>${l.reason?escapeHtml(l.reason):'<span class="text-muted">—</span>'}</td><td><span class="badge badge-warning">Pending</span></td></tr>`).join('')
      }</tbody></table></div>`:''}
      <div class="section-label">Approved Days Off</div>
      ${getDoctorLeaves(appState.auth.currentUser.id).length?`<div class="table-wrap"><table><thead><tr><th>Date</th><th>Reason</th></tr></thead><tbody>${
        getDoctorLeaves(appState.auth.currentUser.id).map(l=>`<tr><td>${fmtDate(l.date)}</td><td>${l.reason?escapeHtml(l.reason):'<span class="text-muted">—</span>'}</td></tr>`).join('')
      }</tbody></table></div>`:'<p class="text-muted">No upcoming days off on file. Patients can book any of your regular work days.</p>'}
    </div>`;
  renderUpcomingAppointments();
}

export function getDoctorLeaves(docId){
  return appState.data.DB.doctorLeaves.filter(l=>l.doctorId===docId&&l.date>=appState.clinicInformation.TODAY).sort((a,b)=>a.date.localeCompare(b.date));
}

export function getDoctorLeaveRequests(docId){
  return (appState.data.DB.leaveRequests||[]).filter(l=>l.doctorId===docId&&l.status==='Pending').sort((a,b)=>a.date.localeCompare(b.date));
}

export async function requestDoctorLeave(){
  const date=document.getElementById('leave-date').value;
  const reason=document.getElementById('leave-reason').value.trim();
  const msg=document.getElementById('leave-msg');

  hideAlert(msg);
  if(appState.auth.currentUser?.role!=='Doctor'){showAlert(msg,'Doctor access required.');return;}
  if(!date||date<clinicToday()){showAlert(msg,'Choose today or a future date.');return;}
  if(!appState.auth.currentUser.workDays?.includes(dayOfWeek(date))){showAlert(msg,'This date is already outside your regular work days.');return;}
  if(appointmentRecords().some(a=>a.doctorId===appState.auth.currentUser.id&&a.date===date&&['Scheduled','Pending','Confirmed'].includes(a.status))){showAlert(msg,'There are booked patients on this date. Arrange rescheduling before requesting a day off.');return;}
  if(appState.data.DB.doctorLeaves.some(l=>l.doctorId===appState.auth.currentUser.id&&l.date===date)){
    showAlert(msg,'That date is already approved as a day off.');
    return;
  }
  if((appState.data.DB.leaveRequests||[]).some(l=>l.doctorId===appState.auth.currentUser.id&&l.date===date&&l.status==='Pending')){
    showAlert(msg,'You already have a pending request for that date.');
    return;
  }

  try{
    if(appState.auth.currentUser?._realSupabase){
      await workflowAction({
        action:'create',
        request_type:'Day Off',
        leave_date:date,
        reason,
        ...requestAttachmentPayload('leave-attach')
      });
      await syncRealWorkflowRequests();
    }else{
      appState.data.DB.leaveRequests=appState.data.DB.leaveRequests||[];
      appState.data.DB.nextLeaveReqId=appState.data.DB.nextLeaveReqId||1;
      appState.data.DB.leaveRequests.push({
        id:appState.data.DB.nextLeaveReqId++,doctorId:appState.auth.currentUser.id,
        date,reason,status:'Pending',createdAt:appState.clinicInformation.TODAY,
        ...requestAttachmentLocal('leave-attach')
      });
      appState.data.DB.users.filter(a=>a.role==='Administrator').forEach(a=>
        addNotif(a.id,'Day Off Request',`${docName(appState.auth.currentUser)} requested ${fmtDate(date)} off.`,'info')
      );
      persistDB();
    }

    toast('Day off request submitted for admin approval.','success');
    document.getElementById('leave-date').value='';
    document.getElementById('leave-reason').value='';
    await renderDoctorSchedule();
  }catch(e){
    showAlert(msg,e?.message||'Unable to submit the day off request.');
  }
}

export function approveLeaveRequest(reqId,note=''){
  const req=(appState.data.DB.leaveRequests||[]).find(r=>r.id===Number(reqId));
  if(!req)return;
  const doc=getUserById(req.doctorId);

  if(appState.auth.currentUser?.role!=='Administrator'||req.status!=='Pending'){toast('Only administrators can review pending requests.','warning');return;}
  if(appointmentRecords().some(a=>a.doctorId===req.doctorId&&a.date===req.date&&['Scheduled','Pending','Confirmed'].includes(a.status))){toast('Reschedule booked patients before approving this day off.','warning');return;}
  showConfirmDialog({
    title:'Approve Day Off',
    message:`Approve ${doc?'<strong>'+escapeHtml(docName(doc))+'</strong>':'this doctor'}'s day off on ${fmtDate(req.date)}?`,
    confirmLabel:'Approve',
    onConfirm:async()=>{
      try{
        if(req._realSupabase){
          await workflowAction({action:'decision',request_id:req.dbRequestId,decision:'Approve',admin_note:note});
          await Promise.all([syncRealWorkflowRequests(),syncRealAppointments()]);
        }else{
          appState.data.DB.doctorLeaves=appState.data.DB.doctorLeaves||[];
          appState.data.DB.nextLeaveId=appState.data.DB.nextLeaveId||1;
          appState.data.DB.doctorLeaves.push({id:appState.data.DB.nextLeaveId++,doctorId:req.doctorId,date:req.date,reason:req.reason});
          req.status='Approved';
          if(doc)addNotif(doc.id,'Day Off Approved',`Your day off on ${fmtDate(req.date)} has been approved.`,'success');
          persistDB();
        }

        offerDecisionUndo(req,'Day off approved.',()=>{
          appState.data.DB.doctorLeaves=appState.data.DB.doctorLeaves.filter(l=>!(l.doctorId===req.doctorId&&l.date===req.date));
        });
        if(appState.navigationRaceProtection.campusActivePageId==='users')await renderUsers();
      }catch(e){
        toast(e?.message||'Unable to approve the day off.','error',6500);
      }
    }
  });
}

export function rejectLeaveRequest(reqId,note=''){
  const req=(appState.data.DB.leaveRequests||[]).find(r=>r.id===Number(reqId));
  if(!req)return;
  const doc=getUserById(req.doctorId);

  if(appState.auth.currentUser?.role!=='Administrator'||req.status!=='Pending'){toast('Only administrators can review pending requests.','warning');return;}
  showConfirmDialog({
    title:'Reject Day Off Request',
    message:`Reject this day off request${doc?' for <strong>'+escapeHtml(docName(doc))+'</strong>':''}?`,
    confirmLabel:'Reject',
    danger:true,
    onConfirm:async()=>{
      try{
        if(req._realSupabase){
          await workflowAction({action:'decision',request_id:req.dbRequestId,decision:'Reject',admin_note:note});
          await syncRealWorkflowRequests();
        }else{
          req.status='Rejected';req.adminNote=note;
          if(doc)addNotif(doc.id,'Day Off Request Declined',`Your day off request for ${fmtDate(req.date)} was declined.`,'warning');
          persistDB();
        }

        offerDecisionUndo(req,'Request rejected.',()=>{});
        if(appState.navigationRaceProtection.campusActivePageId==='users')await renderUsers();
      }catch(e){
        toast(e?.message||'Unable to reject the request.','error');
      }
    }
  });
}

export function removeDoctorLeave(id){
  const l=appState.data.DB.doctorLeaves.find(x=>x.id===Number(id));
  if(!l)return;
  const doc=getUserById(l.doctorId);

  showConfirmDialog({
    title:'Cancel Approved Day Off',
    message:`Cancel this approved day off${doc?' for <strong>'+escapeHtml(docName(doc))+'</strong>':''} on ${fmtDate(l.date)}? Booking availability for that date will reopen.`,
    confirmLabel:'Cancel Day Off',
    danger:true,
    onConfirm:async()=>{
      try{
        if(l._realSupabase){
          await workflowAction({action:'cancel_leave',leave_id:l.dbLeaveId});
          await syncRealWorkflowRequests();
        }else{
          appState.data.DB.doctorLeaves=appState.data.DB.doctorLeaves.filter(x=>x.id!==id);
          if(doc)addNotif(doc.id,'Day Off Cancelled',`Your approved day off on ${fmtDate(l.date)} was cancelled by an administrator.`,'warning');
          persistDB();
        }

        if(appState.navigationRaceProtection.campusActivePageId==='users')await renderUsers();
        toastWithUndo('Day off cancelled.',async()=>{
          if(l._realSupabase){
            await workflowAction({action:'restore_leave',leave_id:l.dbLeaveId});
            await syncRealWorkflowRequests();
          }else{
            appState.data.DB.doctorLeaves.push(l);
            persistDB();
          }
          if(appState.navigationRaceProtection.campusActivePageId==='users')await renderUsers();
        },{undoneMessage:'Day off restored.'});
      }catch(e){
        toast(e?.message||'Unable to cancel the approved day off.','error');
      }
    }
  });
}

// Run side effects only after every feature's function exports are available.
export function initializeFeature(){

}

// Patients' reschedule requests: the appointment keeps its time until the doctor approves.
function rescheduleRequestsHtml(requests){
  if(!requests.length)return '';
  return `<div class="card resched-requests" aria-labelledby="resched-title">
    <div class="card-header"><h3 id="resched-title">Reschedule requests <span class="badge badge-warning">${requests.length}</span></h3></div>
    <div class="resched-list">${requests.map(a=>{
      const pt=getPatientById(a.patientId),r=a.rescheduleRequest;
      return `<div class="resched-item">
        <div class="resched-who">${pt?patientAvatarHtml(pt,36):''}<div><strong>${pt?escapeHtml(pt.fname+' '+pt.lname):'Patient'}</strong><span class="text-muted">${escapeHtml(a.clinic)}${a.service?' · '+escapeHtml(a.service):''}</span></div></div>
        <div class="resched-move">
          <div><span class="resched-label">Current</span>${escapeHtml(dayOfWeek(a.date))}, ${escapeHtml(fmtDate(a.date))} · ${escapeHtml(fmtTime(a.time))}</div>
          <i class="bi bi-arrow-right" aria-hidden="true"></i>
          <div><span class="resched-label">Requested</span><strong>${escapeHtml(dayOfWeek(r.date))}, ${escapeHtml(fmtDate(r.date))} · ${escapeHtml(fmtTime(r.time))}</strong></div>
        </div>
        ${a.reason?`<p class="resched-reason">${escapeHtml(a.reason)}</p>`:''}
        <div class="resched-actions">
          <button class="btn btn-sm btn-success" ${bindAction('click',()=>decideReschedule(a.id,'approve'))}><i class="bi bi-check2" aria-hidden="true"></i> Approve</button>
          <button class="btn btn-sm" ${bindAction('click',()=>openDeclineReschedule(a.id))}>Decline</button>
        </div>
      </div>`;}).join('')}</div>
  </div>`;
}

function openDeclineReschedule(id){
  openModal(`<div class="modal modal-sm" role="dialog" aria-labelledby="resched-decline-title">
    <div class="modal-header"><h3 id="resched-decline-title">Decline reschedule request</h3><button class="close-btn" aria-label="Close" ${bindAction('click',()=>closeAllModals())}>✕</button></div>
    <div class="modal-body"><p>The patient is notified in CampusCare and by email that the request was declined and is encouraged to schedule again. Their current appointment stays until then.</p>
      <div class="form-group"><label for="resched-decline-note">Reason for the patient (optional)</label>
      <textarea id="resched-decline-note" rows="3" maxlength="300" placeholder="e.g. I'm fully booked that day. Please choose another time."></textarea></div></div>
    <div class="modal-footer"><button class="btn" ${bindAction('click',()=>closeAllModals())}>Cancel</button>
      <button class="btn btn-danger" ${bindAction('click',()=>decideReschedule(id,'decline',document.getElementById('resched-decline-note')?.value||''))}>Decline request</button></div>
  </div>`);
}

async function decideReschedule(id,decision,note=''){
  const appt=appointmentRecords().find(a=>a.id===Number(id));
  if(!appt)return;
  try{
    await appointmentAction({action:'reschedule_decision',appointment_id:appt.dbAppointmentId,decision,note});
    closeAllModals();
    await renderDoctorSchedule();
    void refreshTaskBadges(true);
    toast(decision==='approve'?`Approved. The appointment moved to ${fmtDate(appt.rescheduleRequest.date)} at ${fmtTime(appt.rescheduleRequest.time)}.`:'Declined. The patient was notified by email and asked to choose another time.','success');
  }catch(e){toast(e?.message||'The request could not be updated.','error',7000);}
}
