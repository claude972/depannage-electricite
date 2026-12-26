-- Second reading of the lifecycle migrations 20261226100002 to 100006: four rules completed.
begin;

-- 1. A settled dossier freezes its report; without any report there is nothing to freeze. Older
-- dossiers could be settled without one, and were left with no way to write it: the report was
-- refused as « settled », and its addendum because no report existed.
create or replace function intervention_report_private.lock_reason(p_id uuid) returns text
language sql stable security invoker set search_path = '' as $$
  select case
    when exists (select 1 from public.platform_disputes d where d.intervention_id = p_id and d.status in ('open', 'under_review')) then 'dispute'
    when exists (select 1 from public.interventions i join public.intervention_reports r on r.intervention_id = i.id where i.id = p_id and i.status = 'paid') then 'paid'
    when exists (
      select 1 from public.intervention_reports r
      join public.intervention_report_receipts s on s.intervention_id = r.intervention_id and s.report_revision = r.report_revision
      where r.intervention_id = p_id
    ) then 'signed'
  end
$$;
revoke all on function intervention_report_private.lock_reason(uuid) from public, anon, authenticated, service_role;

-- 2. The notice of an addendum said « the report you signed » to a client who had not signed it.
create or replace function public.add_intervention_report_addendum(p_id uuid, p_command_id uuid, p_body text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  job public.interventions;
  row_ public.intervention_report_addenda;
  ref text;
  signed boolean;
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
  signed = exists (select 1 from public.intervention_reports r join public.intervention_report_receipts s
    on s.intervention_id = r.intervention_id and s.report_revision = r.report_revision where r.intervention_id = p_id);
  perform public.notify(job.client_id, 'message_received', 'Complément au compte rendu',
    'L’artisan a ajouté un complément daté au compte rendu de l’intervention ' || ref || '. '
    || case when signed then 'Le compte rendu que vous avez signé reste inchangé.' else 'Le texte du compte rendu n’est pas modifié par ce complément.' end,
    'report_addendum:' || row_.id, p_id, null, null, auth.uid(), jsonb_build_object('reference', ref, 'status', job.status));
  return to_jsonb(row_);
end;
$$;
revoke all on function public.add_intervention_report_addendum(uuid, uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.add_intervention_report_addendum(uuid, uuid, text) to authenticated;

-- 3. The last step of an advanced circuit may name a member who does not manage the site (a
-- read-only member approves quotes that way). Nobody could then accept an amendment over the
-- threshold: a manager is not the approver, and the approver was refused as « not the requester ».
-- Over the threshold, the final approver decides, whoever else may manage the dossier.
-- One reading of the rule for the decision and for the screen: is the cumulative amount (accepted
-- quote + accepted amendments + this one) over the threshold in force, and may this person approve?
create function public.amendment_approval_state(p_id uuid,p_actor uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare am public.quote_amendments; site uuid; org uuid; cumulative bigint; advanced public.advanced_approval_policies; simple public.approval_rules; approver boolean;
begin
 select * into am from public.quote_amendments where id=p_id;
 select i.site_id,s.organization_id into site,org from public.interventions i join public.sites s on s.id=i.site_id where i.id=am.intervention_id;
 if site is null then return jsonb_build_object('required',false,'approver',false,'final_approver',false); end if;
 select q.total_cents::bigint+coalesce((select sum(a.total_cents) from public.quote_amendments a where a.base_quote_id=q.id and a.status='accepted' and a.id<>am.id),0)+am.total_cents
  into cumulative from public.quotes q where q.id=am.base_quote_id;
 -- Same precedence as the quote guard: an enabled advanced circuit replaces the simple rule.
 select * into advanced from public.advanced_approval_policies where site_id=site and enabled;
 if found then
  -- The amendment is decided by the last step of the circuit. « is true »: the reviewer test
  -- answers null for a step that names a role only.
  approver=public.advanced_approval_reviewer(site,advanced.steps->(jsonb_array_length(advanced.steps)-1),p_actor) is true;
  return jsonb_build_object('required',cumulative>advanced.threshold_cents,'approver',approver,'final_approver',approver);
 end if;
 select * into simple from public.approval_rules where site_id=site and enabled;
 if not found then return jsonb_build_object('required',false,'approver',false,'final_approver',false); end if;
 -- Same condition as decide_approval for a quote.
 approver=exists(select 1 from public.organization_members m where m.organization_id=org and m.user_id=p_actor
  and (m.role='owner' or (m.role='manager' and simple.required_role='manager')));
 return jsonb_build_object('required',cumulative>simple.threshold_cents,'approver',approver,'final_approver',false);
end; $$;
revoke all on function public.amendment_approval_state(uuid,uuid) from public,anon,authenticated,service_role;

create or replace function public.decide_quote_amendment(p_id uuid,p_decision text,p_note text default '') returns jsonb language plpgsql security definer set search_path='' as $$
declare am public.quote_amendments; job public.interventions; state jsonb; required boolean;
begin
 if auth.uid() is null then raise insufficient_privilege; end if;
 select * into am from public.quote_amendments where id=p_id;
 if not found then raise no_data_found; end if;
 perform public.lock_intervention_organization(am.intervention_id);
 select * into job from public.interventions where id=am.intervention_id for update;
 state=public.amendment_approval_state(p_id,auth.uid()); required=(state->>'required')::boolean;
 if not public.can_access_intervention(job.id) or not (public.owns_intervention(job.id) or (required and (state->>'final_approver')::boolean)) then raise insufficient_privilege; end if;
 if p_decision is null or p_decision not in ('accepted','rejected') or p_note is null or char_length(p_note)>2000 then raise invalid_parameter_value; end if;
 select * into am from public.quote_amendments where id=p_id for update;
 if am.status<>'proposed' then raise exception 'Amendment already decided' using errcode='P0001'; end if;
 if job.status not in ('accepted','in_progress') then raise exception 'Work stage no longer accepts amendments' using errcode='P0001'; end if;
 if p_decision='accepted' then
  if am.valid_until is not null and am.valid_until<public.martinique_today() then raise exception 'Amendment validity expired' using errcode='P0001'; end if;
  if required and not (state->>'approver')::boolean then raise exception 'Amendment approval required' using errcode='P0001'; end if;
 end if;
 perform public.consume_action('quote_amendment',20);
 update public.quote_amendments set status=p_decision,decision_note=p_note,decided_by=auth.uid(),decided_at=now() where id=p_id returning * into am;
 insert into public.quote_document_events(intervention_id,quote_id,amendment_id,actor_id,action,details) values(am.intervention_id,am.base_quote_id,am.id,auth.uid(),'amendment_'||p_decision,jsonb_build_object('total_cents',am.total_cents));
 insert into public.audit_log(actor_id,intervention_id,action) values(auth.uid(),am.intervention_id,'amendment_'||p_decision);
 if p_decision='accepted' and required then
  insert into public.professional_audit(organization_id,actor_id,subject_id,action)
   select s.organization_id,auth.uid(),am.id,'amendment_approved_over_threshold' from public.sites s where s.id=job.site_id;
 end if;
 return public.quote_amendment_json(am);
end; $$;

-- The dossier's quote overview says the same thing: who may decide, and who may accept.
do $$
declare definition text; patched text;
 old_text constant text='''can_decide'',can_manage and a.status=''proposed'' and job.status in (''accepted'',''in_progress''),';
begin
 definition=pg_get_functiondef('public.quote_documents_overview(uuid)'::regprocedure);
 patched=replace(definition,old_text,
  '''can_decide'',a.status=''proposed'' and job.status in (''accepted'',''in_progress'') and (can_manage or (select (x->>''required'')::boolean and (x->>''final_approver'')::boolean from public.amendment_approval_state(a.id,auth.uid()) x)),
       ''can_accept'',a.status=''proposed'' and job.status in (''accepted'',''in_progress'') and (select case when (x->>''required'')::boolean then (x->>''approver'')::boolean and (can_manage or (x->>''final_approver'')::boolean) else can_manage end from public.amendment_approval_state(a.id,auth.uid()) x),');
 if patched=definition then raise exception 'Quote overview not patched' using errcode='P0001'; end if;
 execute patched;
end $$;

-- 4. A quote accepted, then rejected by the closure of its dossier, stays a commercial record: the
-- company named on it is kept, as for a quote still accepted.
create or replace function public.account_erasure_scope(p_account uuid) returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object(
  'payment_customer',exists(select 1 from saved_payment_private.customers c where c.user_id=p_account and c.customer_id is not null),
  'connected_account',exists(select 1 from public.profiles p where p.id=p_account and p.stripe_account_id is not null),
  'owned_organizations',(select coalesce(jsonb_agg(o.name order by o.name),'[]'::jsonb) from public.organizations o where o.owner_id=p_account),
  'memberships',(select count(*) from public.organization_members m join public.organizations o on o.id=m.organization_id where m.user_id=p_account and o.owner_id<>p_account),
  'artisan_open_missions',(select count(*) from public.interventions i where i.artisan_id=p_account and i.status not in ('paid','cancelled')),
  'artisan_financial_records',exists(select 1 from public.quotes q where q.artisan_id=p_account and (q.status='accepted' or q.accepted_at is not null)),
  'team_members',(select count(*) from public.provider_teams t join public.provider_team_members m on m.team_id=t.id where t.owner_id=p_account and m.user_id<>p_account and m.active));
$$;

commit;
