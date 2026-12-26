-- The work report was rewritable after the client's signature, after the settlement and during a
-- dispute: every rewrite rotated its revision, so the signed acknowledgement no longer matched and
-- looked « pending » again. The report is now frozen in those three situations. What the artisan
-- still has to say goes into a dated addendum, which never replaces the signed text.
begin;

-- Why the report can no longer be rewritten: 'dispute', 'paid', 'signed', or null when it can.
create function intervention_report_private.lock_reason(p_id uuid) returns text
language sql stable security invoker set search_path = '' as $$
  select case
    when exists (select 1 from public.platform_disputes d where d.intervention_id = p_id and d.status in ('open', 'under_review')) then 'dispute'
    when exists (select 1 from public.interventions i where i.id = p_id and i.status = 'paid') then 'paid'
    when exists (
      select 1 from public.intervention_reports r
      join public.intervention_report_receipts s on s.intervention_id = r.intervention_id and s.report_revision = r.report_revision
      where r.intervention_id = p_id
    ) then 'signed'
  end
$$;
revoke all on function intervention_report_private.lock_reason(uuid) from public, anon, authenticated, service_role;

-- The saving command keeps its body; the refusal is inserted after the replay of an identical
-- command (a retry of a save that succeeded still answers) and before any validation or write.
-- Report photos change only through this command, so they are frozen with it.
do $$
declare f record; definition text; patched text; changed integer = 0;
 anchor constant text = 'if prior is not null then return jsonb_populate_record(null::public.intervention_reports, prior); end if;';
begin
 for f in select p.oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'intervention_report_private' and p.proname = 'save_versioned' loop
  definition = pg_get_functiondef(f.oid);
  patched = replace(definition, anchor, anchor || '
  if intervention_report_private.lock_reason(p_id) is not null then
    raise exception using errcode = ''P0001'', message = ''report_locked_'' || intervention_report_private.lock_reason(p_id);
  end if;');
  if patched <> definition then execute patched; changed = changed + 1; end if;
 end loop;
 if changed <> 1 then raise exception 'Report freeze patch changed % function(s), expected 1', changed using errcode = 'P0001'; end if;
end $$;

-- Readable by the participants of the dossier (and the administration), for the screens.
create function public.intervention_report_lock(p_id uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not public.can_access_intervention(p_id) then raise insufficient_privilege; end if;
  return intervention_report_private.lock_reason(p_id);
end;
$$;
revoke all on function public.intervention_report_lock(uuid) from public, anon, authenticated, service_role;
grant execute on function public.intervention_report_lock(uuid) to authenticated;

-- The text the client signed is kept with each acknowledgement: both parties may read it again.
grant select (report_snapshot) on public.intervention_report_receipts to authenticated;

create table public.intervention_report_addenda (
  id uuid primary key,
  intervention_id uuid not null references public.interventions(id),
  artisan_id uuid not null references public.profiles(id),
  body text not null check (char_length(btrim(body)) between 10 and 4000),
  created_at timestamptz not null default clock_timestamp()
);
create index intervention_report_addenda_dossier on public.intervention_report_addenda(intervention_id, created_at);
alter table public.intervention_report_addenda enable row level security;
revoke all on public.intervention_report_addenda from public, anon, authenticated, service_role;
grant select on public.intervention_report_addenda to authenticated;
grant select, update on public.intervention_report_addenda to service_role;
create policy report_addenda_participants on public.intervention_report_addenda
  for select to authenticated using (public.can_access_intervention(intervention_id));

-- Append-only, dated by the server. The command id is the row id: a retry answers the same row.
create function public.add_intervention_report_addendum(p_id uuid, p_command_id uuid, p_body text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  job public.interventions;
  row_ public.intervention_report_addenda;
  ref text;
begin
  select * into job from public.interventions where id = p_id for update;
  if not found or auth.uid() is null or job.artisan_id is distinct from auth.uid()
    or not exists (select 1 from public.profiles where id = auth.uid() and role = 'artisan' and artisan_approved)
  then raise insufficient_privilege; end if;
  if p_command_id is null or p_body is null or char_length(btrim(p_body)) not between 10 and 4000 then raise invalid_parameter_value; end if;
  select * into row_ from public.intervention_report_addenda where id = p_command_id;
  if found then
    if row_.intervention_id <> p_id or row_.artisan_id <> auth.uid() or row_.body <> btrim(p_body) then
      raise exception 'Command conflict' using errcode = 'P0001';
    end if;
    return to_jsonb(row_);
  end if;
  if job.status not in ('completed', 'paid') or not exists (select 1 from public.intervention_reports where intervention_id = p_id)
  then raise exception 'report_addendum_unavailable' using errcode = 'P0001'; end if;
  -- Evidence is frozen while the platform examines a dispute.
  if intervention_report_private.lock_reason(p_id) = 'dispute' then raise exception 'report_locked_dispute' using errcode = 'P0001'; end if;
  perform public.consume_action('operations', 30);
  insert into public.intervention_report_addenda(id, intervention_id, artisan_id, body)
    values (p_command_id, p_id, auth.uid(), btrim(p_body)) returning * into row_;
  insert into public.audit_log(actor_id, intervention_id, action) values (auth.uid(), p_id, 'report_addendum_added');
  ref = public.intervention_reference(p_id);
  perform public.notify(job.client_id, 'message_received', 'Complément au compte rendu',
    'L’artisan a ajouté un complément daté au compte rendu de l’intervention ' || ref || '. Le compte rendu que vous avez signé reste inchangé.',
    'report_addendum:' || row_.id, p_id, null, null, auth.uid(), jsonb_build_object('reference', ref, 'status', job.status));
  return to_jsonb(row_);
end;
$$;
revoke all on function public.add_intervention_report_addendum(uuid, uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.add_intervention_report_addendum(uuid, uuid, text) to authenticated;

commit;
