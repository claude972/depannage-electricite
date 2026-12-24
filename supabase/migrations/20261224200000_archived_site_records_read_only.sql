-- An archived site is read-only (ENT-03). Documents, equipment, budget and settings already refuse
-- writes; areas, contacts, energy periods and co-ownership records did not when a page opened before
-- the archiving was still in use. Their commands lock the site row first, so this read is current.
create function public.refuse_archived_site_record() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 -- Server maintenance (no signed-in user) keeps working, for example the erasure of an account.
 if auth.uid() is not null and exists(select 1 from public.sites where id=new.site_id and archived_at is not null) then
  raise exception 'Site archived' using errcode='P0001';
 end if;
 return new;
end;$$;
revoke all on function public.refuse_archived_site_record() from public,anon,authenticated,service_role;
create trigger site_areas_archived_site before insert or update on public.site_areas for each row execute function public.refuse_archived_site_record();
create trigger site_contacts_archived_site before insert or update on public.site_contacts for each row execute function public.refuse_archived_site_record();
create trigger site_energy_periods_archived_site before insert or update on public.site_energy_periods for each row execute function public.refuse_archived_site_record();
create trigger site_coownership_records_archived_site before insert or update on public.site_coownership_records for each row execute function public.refuse_archived_site_record();
