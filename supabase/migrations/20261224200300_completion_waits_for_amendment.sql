-- Once the work is completed an amendment can no longer be decided: a pending one would be lost
-- silently. Completion waits for the client's answer or for the artisan to withdraw the amendment.
begin;
create function public.require_amendments_decided_before_completion() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.quote_amendments where intervention_id = new.id and status = 'proposed') then
    raise exception 'amendment_pending' using errcode = 'P0001';
  end if;
  return new;
end; $$;
revoke all on function public.require_amendments_decided_before_completion() from public, anon, authenticated, service_role;
create trigger require_amendments_decided_before_completion before update of status on public.interventions
  for each row when (new.status = 'completed' and old.status = 'in_progress')
  execute function public.require_amendments_decided_before_completion();
commit;
