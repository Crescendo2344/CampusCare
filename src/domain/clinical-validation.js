// Plausibility checks for visit notes, so typing slips (e.g. 368 instead of 36.8 °C) are caught
// before they enter the record. Ranges are wide on purpose: they catch typos, not clinical extremes.
const num=value=>{const n=Number(String(value??'').replace('%','').trim());return Number.isFinite(n)?n:NaN;};
const blank=value=>String(value??'').trim()==='';

export function vitalSignErrors(v={}){
  const errors={};
  if(!blank(v.bp)){
    const m=String(v.bp).trim().match(/^(\d{2,3})\s*\/\s*(\d{2,3})$/);
    if(!m)errors.bp='Use systolic/diastolic, e.g. 120/80.';
    else if(+m[1]<50||+m[1]>260||+m[2]<30||+m[2]>160||+m[2]>=+m[1])errors.bp='Check the reading. Systolic must be higher than diastolic.';
  }
  const range=(key,min,max,label)=>{if(blank(v[key]))return;const n=num(v[key]);if(Number.isNaN(n)||n<min||n>max)errors[key]=`${label} must be between ${min} and ${max}.`;};
  range('temp',30,45,'Temperature (°C)');
  range('pulse',20,250,'Pulse (bpm)');
  range('spo2',50,100,'SpO₂ (%)');
  range('weight',2,350,'Weight (kg)');
  range('height',40,250,'Height (cm)');
  return errors;
}

export function treatmentFormErrors(f,today){
  const errors={...vitalSignErrors(f.vitals)};
  if(!f.patientId)errors.patient='Choose the patient.';
  if(String(f.findings||'').trim().length<3)errors.findings='Describe the examination findings.';
  if(String(f.diagnosis||'').trim().length<3)errors.diagnosis='Enter the diagnosis or clinical impression.';
  if(!f.date)errors.date='Enter the visit date.';
  else if(f.date>today)errors.date='The visit date cannot be in the future.';
  if(f.followup&&f.date&&f.followup<=f.date)errors.followup='The follow-up must be after the visit date.';
  if(String(f.prescription||'').length>600)errors.prescription='Keep the prescription under 600 characters.';
  if(!blank(f.medName)){
    if(blank(f.dosage))errors.dosage='Enter the dosage for the reminder.';
    if(blank(f.frequency))errors.frequency='Enter how often to take it.';
    if(!f.endDate)errors.endDate='Enter when the reminder should stop.';
    else if(f.date&&f.endDate<f.date)errors.endDate='The reminder cannot end before the visit date.';
  }
  return errors;
}

// Follow-up status shown in lists: overdue, due today, or upcoming.
export function followUpState(followupDate,today){
  if(!followupDate)return '';
  if(followupDate<today)return 'overdue';
  if(followupDate===today)return 'today';
  return 'upcoming';
}

// Body mass index from weight (kg) and height (cm), with the WHO adult category.
export function bodyMassIndex(weight,height){
  const w=num(weight),h=num(height)/100;
  if(!(w>0)||!(h>0))return null;
  const value=Math.round(w/(h*h)*10)/10;
  const category=value<18.5?'Underweight':value<25?'Normal':value<30?'Overweight':'Obese';
  return {value,category};
}

// Readings outside the usual adult range, flagged for the doctor's attention (not errors).
export function vitalFlags(v={}){
  const flags={};
  const m=String(v.bp||'').trim().match(/^(\d{2,3})\s*\/\s*(\d{2,3})$/);
  // Blood pressure categories follow the Cleveland Clinic chart (mmHg); it has no "Low", which is kept for the doctor.
  if(m){
    const s=+m[1],d=+m[2];
    if(s>=180||d>=120)flags.bp={level:'crisis',label:'Hypertensive crisis'};
    else if(s>=140||d>=90)flags.bp={level:'high',label:'Stage 2 hypertension'};
    else if(s>=130||d>=80)flags.bp={level:'stage1',label:'Stage 1 hypertension'};
    else if(s>=120)flags.bp={level:'elevated',label:'Elevated'};
    else if(s<90||d<60)flags.bp={level:'low',label:'Low'};
  }
  const read=key=>blank(v[key])?NaN:num(v[key]);
  // Temperature bands follow the thermometer chart (°C); 36.3-37.4 is normal. It leaves 35.0-36.2 unnamed.
  const temp=read('temp');
  if(temp>=40)flags.temp={level:'high',label:'Very high fever'};
  else if(temp>=39)flags.temp={level:'stage1',label:'High fever'};
  else if(temp>=37.5)flags.temp={level:'elevated',label:'Fever'};
  else if(temp<35)flags.temp={level:'cold',label:'Undercooling'};
  else if(temp<36.3)flags.temp={level:'low',label:'Below normal'};
  const pulse=read('pulse');if(pulse>100)flags.pulse={level:'high',label:'High'};else if(pulse<60)flags.pulse={level:'low',label:'Low'};
  // SpO₂ bands follow the CMI Health blood oxygen chart; 98-100% is normal.
  const spo2=read('spo2');
  if(spo2<88)flags.spo2={level:'crisis',label:'Critical'};
  else if(spo2<92)flags.spo2={level:'high',label:'Low'};
  else if(spo2<95)flags.spo2={level:'stage1',label:'Decreased'};
  else if(spo2<98)flags.spo2={level:'elevated',label:'Insufficient'};
  return flags;
}

// High / Low / Normal (blood pressure: its category) for every reading that has been entered, for the vital-sign inputs.
export function vitalStatus(v={}){
  const flags=vitalFlags(v),status={};
  const entered={
    bp:/^\d{2,3}\s*\/\s*\d{2,3}$/.test(String(v.bp||'').trim()),
    temp:!blank(v.temp)&&!Number.isNaN(num(v.temp)),
    pulse:!blank(v.pulse)&&!Number.isNaN(num(v.pulse)),
    spo2:!blank(v.spo2)&&!Number.isNaN(num(v.spo2))
  };
  for(const key of Object.keys(entered)){
    if(flags[key])status[key]={level:flags[key].level,label:key!=='pulse'?flags[key].label:flags[key].level==='high'?'High':'Low'};
    else if(entered[key])status[key]={level:'normal',label:'Normal'};
  }
  // An impossible reading is never High, Low or Normal; a half-typed one gets no label yet.
  for(const key of Object.keys(vitalSignErrors(v))){
    const value=String(v[key]).trim();
    const finished=key==='bp'?/\/\s*\d{2,}$|\d{4}/.test(value):value.length>1;
    if(finished)status[key]={level:'high',label:'Invalid'};
    else delete status[key];
  }
  return status;
}
