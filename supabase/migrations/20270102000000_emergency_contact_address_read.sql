-- The profile shows the emergency contact's address, so signed-in users need to read it (rows stay limited by RLS).
grant select (emergency_contact_address) on public.patients to authenticated;
