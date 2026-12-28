// Clinic Calendar & Queue (Staff and Doctors), shown on the Dashboard.
// A month of the person's own clinic's bookings, and the selected day's queue in the order patients are
// seen. Medical Clinic people see only Medical bookings and Dental Clinic people only Dental ones; the
// database enforces the same rule (staff read their clinic's appointments, doctors their own).
import {state as appState} from '../app/state.js';
import {appointmentDisplayId,appointmentRecords} from './appointmentService.js';
import {clinicNow} from './appointments.js';
import {escapeHtml} from './issueReports.js';
import {getPatientById,getUserById} from './documentScanner.js';
import {patientAvatarHtml} from './patientManagement.js';
import {patientDisplayId} from './patientService.js';
import {viewPatient} from './patientForm.js';
import {clinicToday} from './scheduleAndDrafts.js';
import {fmtDate,fmtTime,priorityBadge} from './inputValidation.js';
import {calendarClinicFor,calendarScope,dayCounts,dayQueue,monthGrid,nowServing,shiftMonth} from '../domain/clinic-calendar.js';
import {bindAction} from '../dependencies.js';

const st=()=>appState.clinicCalendar;
const WEEKDAYS=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
// Status colours match the calendar legend.
const STATUS_COLOR={Scheduled:'warning',Completed:'success','No-show':'danger'};

function scopedRows(){return calendarScope(appointmentRecords(),appState.auth.currentUser);}
function paint(){renderMonth();renderQueue();}
// The month and the chosen day's queue on the Dashboard (its records are already loaded).
export function renderDashboardCalendar(){
  if(!calendarClinicFor(appState.auth.currentUser))return;
  const s=st(),today=clinicToday();
  s.date=s.date||today;s.month=s.month||s.date.slice(0,7);
  paint();
}

function renderMonth(){
  const el=document.getElementById('cq-month');if(!el)return;
  const s=st(),today=clinicToday(),counts=dayCounts(scopedRows());
  const label=new Date(s.month+'-01T12:00:00Z').toLocaleDateString('en-US',{month:'long',year:'numeric',timeZone:'UTC'});
  const monthTotal=Object.entries(counts).filter(([d])=>d.startsWith(s.month)).reduce((n,[,v])=>n+v.total,0);
  const cells=monthGrid(s.month).map(d=>{
    const n=counts[d.date],classes=['cq-cell'];
    if(!d.inMonth)classes.push('outside');if(d.weekend)classes.push('weekend');
    if(d.date===today)classes.push('today');if(d.date===s.date)classes.push('selected');
    if(n?.waiting&&d.date<today)classes.push('attention');
    const longDate=fmtDate(d.date);
    const aria=`${longDate}: ${n?`${n.total} booking${n.total===1?'':'s'}${n.waiting?`, ${n.waiting} waiting`:''}`:'no bookings'}`;
    return `<button type="button" class="${classes.join(' ')}" aria-label="${escapeHtml(aria)}" aria-pressed="${d.date===s.date}" ${bindAction('click',()=>{s.date=d.date;if(!d.inMonth)s.month=d.date.slice(0,7);paint();})}>
      <span class="cq-num">${d.day}</span>
      ${n?.total?`<span class="cq-count">${n.total}</span><span class="cq-bar" aria-hidden="true">${n.completed?`<i class="done" style="flex:${n.completed}"></i>`:''}${n.noShow?`<i class="noshow" style="flex:${n.noShow}"></i>`:''}${n.waiting?`<i class="waiting" style="flex:${n.waiting}"></i>`:''}</span>`:''}
    </button>`;
  }).join('');
  el.innerHTML=`<div class="cq-month-head">
      <button type="button" class="btn btn-xs" aria-label="Previous month" ${bindAction('click',()=>{s.month=shiftMonth(s.month,-1);renderMonth();})}><i class="bi bi-chevron-left" aria-hidden="true"></i></button>
      <h3 id="cq-month-title">${escapeHtml(label)}</h3>
      <button type="button" class="btn btn-xs" aria-label="Next month" ${bindAction('click',()=>{s.month=shiftMonth(s.month,1);renderMonth();})}><i class="bi bi-chevron-right" aria-hidden="true"></i></button>
    </div>
    <p class="text-muted cq-month-total">${monthTotal} booking${monthTotal===1?'':'s'} this month</p>
    <div class="cq-grid" role="group" aria-label="Days of ${escapeHtml(label)}">${WEEKDAYS.map(w=>`<span class="cq-weekday" aria-hidden="true">${w}</span>`).join('')}${cells}</div>
    <div class="cq-legend"><span><i class="waiting"></i> Waiting</span><span><i class="done"></i> Completed</span><span><i class="noshow"></i> No-show</span></div>`;
}

function renderQueue(){
  const el=document.getElementById('cq-queue');if(!el)return;
  const s=st(),today=clinicToday(),account=appState.auth.currentUser,doctorView=account.role==='Doctor';
  const {live,cancelled}=dayQueue(scopedRows(),s.date);
  const serving=nowServing(live,{date:s.date,today,now:clinicNow()});
  const waiting=live.filter(a=>a.status==='Scheduled').length,done=live.filter(a=>a.status==='Completed').length,noShow=live.filter(a=>a.status==='No-show').length;
  const rel=s.date===today?'Today · ':'';
  const row=a=>{
    const pt=getPatientById(a.patientId),doc=getUserById(a.doctorId);
    const name=pt?`${pt.lname}, ${pt.fname}`:'Unknown patient';
    const tag=priorityBadge(a.priority||pt?.personType||'');
    const cls=['cq-item',a.status==='Scheduled'?'waiting':a.status==='Completed'?'done':a.status==='No-show'?'noshow':'cancelled',serving?.id===a.id?'serving':''].filter(Boolean).join(' ');
    return `<li class="${cls}">
      <div class="cq-no" aria-label="${a.queueNo?`Queue number ${a.queueNo}`:'Cancelled'}">${a.queueNo?`No. ${a.queueNo}`:'—'}</div>
      <div class="cq-main">
        <div class="cq-time"><strong>${fmtTime(a.time)}</strong> <span class="text-muted">#${appointmentDisplayId(a)}</span>${serving?.id===a.id?' <span class="badge badge-warning">Now serving</span>':''}</div>
        <div class="pt-identity">${pt?patientAvatarHtml(pt,32):''}<div>${pt?`<button type="button" class="link-btn" ${bindAction('click',(event)=>{event.stopPropagation();viewPatient(pt.id)})}><strong>${escapeHtml(name)}</strong></button>`:`<strong>${escapeHtml(name)}</strong>`} <span class="badge badge-${STATUS_COLOR[a.status]||'gray'}">${escapeHtml(a.status)}</span>
          <div class="text-muted">${pt?`P-${patientDisplayId(pt)} · `:''}${escapeHtml(a.college||pt?.college||'—')} ${tag}</div>
          <div class="text-muted">${escapeHtml(a.service||'—')}${doctorView||!doc?'':` · Dr. ${escapeHtml(doc.lname)}`}</div></div></div>
      </div>
    </li>`;
  };
  el.innerHTML=`<div class="cq-day-head"><div><h3 id="cq-day-title">${rel}${escapeHtml(fmtDate(s.date))}</h3>
      <p class="text-muted">${live.length} in queue · ${waiting} waiting · ${done} completed · ${noShow} no-show${cancelled.length?` · ${cancelled.length} cancelled`:''}</p></div></div>
    ${live.length||cancelled.length?`<ol class="cq-list" aria-label="Queue for ${escapeHtml(fmtDate(s.date))}">${live.map(row).join('')}</ol>
      ${cancelled.length?`<details class="cq-cancelled"><summary>${cancelled.length} cancelled</summary><ol class="cq-list">${cancelled.map(row).join('')}</ol></details>`:''}`
      :`<div class="empty-state"><i class="bi bi-calendar2" aria-hidden="true" style="font-size:1.5rem"></i><p>No bookings on this day.</p></div>`}`;
}

export function initializeFeature(){appState.clinicCalendar??={};}
