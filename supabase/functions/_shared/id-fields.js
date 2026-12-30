// Cleans what the AI read from an ID: anything that fails the registration rules is dropped, never filled.
import {BLOOD_TYPES,SEX_OPTIONS,birthDateValidationError,nameValidationError,schoolIdValidationError} from './registration-validation.js';
import {mobileValidationError,normalizePhilippineMobile} from './contact-validation.js';

export const ID_UNITS=['CAS','CCICT','COE','COED','CME','COT'];

const text=value=>typeof value==='string'?value.replace(/\s+/g,' ').trim().slice(0,100):'';
const titleCase=value=>value===value.toUpperCase()?value.toLowerCase().replace(/(^|[\s'-])(\p{L})/gu,(m,sep,ch)=>sep+ch.toUpperCase()):value;
const name=value=>{const clean=titleCase(text(value));return clean&&!nameValidationError(clean)?clean:'';};

export function cleanIdFields(raw,{personType='Student',today}={}){
  const fields={};
  const put=(key,value)=>{if(value)fields[key]=value;};
  put('first_name',name(raw?.first_name));
  put('last_name',name(raw?.last_name));
  const idNumber=text(raw?.id_number).replace(/[\s-]/g,'');
  if(!schoolIdValidationError(idNumber,personType))put('id_number',idNumber);
  const college=text(raw?.college).toUpperCase();
  if(ID_UNITS.includes(college))put('college',college);
  const birthDate=text(raw?.birth_date);
  if(!birthDateValidationError(birthDate,today))put('birth_date',birthDate);
  if(SEX_OPTIONS.includes(raw?.sex))put('sex',raw.sex);
  if(raw?.blood_type!=='Unknown'&&BLOOD_TYPES.includes(raw?.blood_type))put('blood_type',raw.blood_type);
  put('emergency_contact_name',name(raw?.emergency_contact_name));
  const number=text(raw?.emergency_contact_number).replace(/[^\d+]/g,'');
  if(number&&!mobileValidationError(number))put('emergency_contact_number',normalizePhilippineMobile(number));
  const address=typeof raw?.emergency_contact_address==='string'?raw.emergency_contact_address.replace(/\s+/g,' ').trim().slice(0,300):'';
  put('emergency_contact_address',address);
  return fields;
}
