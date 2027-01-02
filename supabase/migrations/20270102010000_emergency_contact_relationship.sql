-- How the emergency contact is related to the patient; readable by signed-in users (rows stay limited by RLS).
alter table public.patients add column if not exists emergency_contact_relationship text
  check (char_length(emergency_contact_relationship)<=50);
grant select (emergency_contact_relationship) on public.patients to authenticated;
