import test from 'node:test';
import assert from 'node:assert/strict';
import {followUpState,treatmentFormErrors,vitalSignErrors} from '../src/domain/clinical-validation.js';

test('vital signs catch typing slips and accept normal readings',()=>{
  assert.deepEqual(vitalSignErrors({bp:'120/80',temp:'36.8',pulse:'72',spo2:'98%',weight:'60',height:'165'}),{});
  assert.deepEqual(Object.keys(vitalSignErrors({bp:'120-80',temp:'368',pulse:'7',spo2:'101',weight:'0',height:'1650'})),['bp','temp','pulse','spo2','weight','height']);
  assert(vitalSignErrors({bp:'80/120'}).bp);
  assert.deepEqual(vitalSignErrors({}),{});
});

test('visit notes need the essentials and a consistent reminder',()=>{
  const ok={patientId:1,findings:'Headache',diagnosis:'Tension headache',date:'2026-10-23',vitals:{}};
  assert.deepEqual(treatmentFormErrors(ok,'2026-10-23'),{});
  assert.deepEqual(Object.keys(treatmentFormErrors({vitals:{}},'2026-10-23')),['patient','findings','diagnosis','date']);
  assert(treatmentFormErrors({...ok,date:'2026-10-24'},'2026-10-23').date);
  assert(treatmentFormErrors({...ok,followup:'2026-10-23'},'2026-10-23').followup);
  assert.deepEqual(Object.keys(treatmentFormErrors({...ok,medName:'Paracetamol'},'2026-10-23')),['dosage','frequency','endDate']);
});

test('follow-up states',()=>{
  assert.equal(followUpState('2026-10-20','2026-10-23'),'overdue');
  assert.equal(followUpState('2026-10-23','2026-10-23'),'today');
  assert.equal(followUpState('2026-10-30','2026-10-23'),'upcoming');
  assert.equal(followUpState('','2026-10-23'),'');
});

test('BMI and out-of-range vital signs are flagged for the doctor',async()=>{
  const {bodyMassIndex,vitalFlags}=await import('../src/domain/clinical-validation.js');
  assert.deepEqual(bodyMassIndex('70','175'),{value:22.9,category:'Normal'});
  assert.equal(bodyMassIndex('','175'),null);
  assert.equal(bodyMassIndex('95','170').category,'Obese');
  assert.deepEqual(vitalFlags({bp:'150/95',temp:'38.2',pulse:'72',spo2:'93'}),{bp:{level:'high',label:'Stage 2 hypertension'},temp:{level:'elevated',label:'Fever'},spo2:{level:'stage1',label:'Decreased'}});
  assert.deepEqual(['34.9','35','36.2','36.3','37.4','37.5','38.9','39','39.9','40'].map(temp=>vitalFlags({temp}).temp?.label||'Normal'),['Undercooling','Below normal','Below normal','Normal','Normal','Fever','Fever','High fever','High fever','Very high fever']);
  assert.deepEqual(['100','98','97','95','94','92','91','88','87'].map(spo2=>vitalFlags({spo2}).spo2?.label||'Normal'),['Normal','Normal','Insufficient','Insufficient','Decreased','Decreased','Low','Low','Critical']);
  assert.deepEqual(vitalFlags({bp:'118/76',temp:'36.6',pulse:'',spo2:''}),{});
});

test('blood pressure follows the five chart categories',async()=>{
  const {vitalFlags}=await import('../src/domain/clinical-validation.js');
  const label=bp=>vitalFlags({bp}).bp?.label||'Normal';
  assert.deepEqual(['119/79','120/79','129/79','130/70','118/80','139/89','140/70','120/90','180/90','150/120','85/55'].map(label),
    ['Normal','Elevated','Elevated','Stage 1 hypertension','Stage 1 hypertension','Stage 1 hypertension','Stage 2 hypertension','Stage 2 hypertension','Hypertensive crisis','Hypertensive crisis','Low']);
});
