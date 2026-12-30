import test from 'node:test';
import assert from 'node:assert/strict';
import {cleanIdFields} from '../supabase/functions/_shared/id-fields.js';

test('AI readings are kept only when they pass the registration rules',()=>{
  const options={personType:'Student',today:'2026-12-30'};
  assert.deepEqual(cleanIdFields({first_name:'JUAN CARLO',last_name:'DELA CRUZ',id_number:'235-0154',college:'ccict',birth_date:'2004-05-06',sex:'Female',blood_type:'O+',emergency_contact_name:'Maria Dela Cruz',emergency_contact_number:'0917 582 3461',emergency_contact_address:'Block 4,  Lapu-Lapu City'},options),
    {first_name:'Juan Carlo',last_name:'Dela Cruz',id_number:'2350154',college:'CCICT',birth_date:'2004-05-06',sex:'Female',blood_type:'O+',emergency_contact_name:'Maria Dela Cruz',emergency_contact_number:'09175823461',emergency_contact_address:'Block 4, Lapu-Lapu City'});
  assert.deepEqual(cleanIdFields({first_name:'<b>x</b>',id_number:'12',college:'XYZ',birth_date:'2025-01-01',sex:'?',blood_type:'Unknown',emergency_contact_number:'123'},options),{});
  assert.deepEqual(cleanIdFields(null,options),{});
});
