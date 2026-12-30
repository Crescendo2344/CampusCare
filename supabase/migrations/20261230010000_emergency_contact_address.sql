-- Where to reach the person to notify, as printed on the back of the school ID.
alter table public.patients add column if not exists emergency_contact_address text
  check (char_length(emergency_contact_address)<=300);
