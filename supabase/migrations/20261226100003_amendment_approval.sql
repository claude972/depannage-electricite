-- An amendment that carries the committed amount over the site's approval threshold was either
-- refused for ever (simple rule: no circuit existed behind the refusal) or accepted without any
-- control (advanced circuit: the amendment was never looked at). Rule now, for both:
-- the cumulative amount (accepted quote + accepted amendments + this one) is compared with the
-- threshold in force; over it, only a person entitled to approve for the site may accept, and
-- that acceptance is recorded as the organisation's approval. Rejecting stays open to the requester.
begin;

create or replace function public.decide_quote_amendment(p_id uuid,p_decision text,p_note text default '') returns jsonb language plpgsql security definer set search_path='' as $$
declare am public.quote_amendments; job public.interventions; cumulative bigint; org uuid; approved boolean=false;
 advanced public.advanced_approval_policies; simple public.approval_rules;
begin
 if auth.uid() is null then raise insufficient_privilege; end if;
 select * into am from public.quote_amendments where id=p_id;
 if not found then raise no_data_found; end if;
 perform public.lock_intervention_organization(am.intervention_id);
 select * into job from public.interventions where id=am.intervention_id for update;
 if not public.owns_intervention(job.id) or not public.can_access_intervention(job.id) then raise insufficient_privilege; end if;
 if p_decision is null or p_decision not in ('accepted','rejected') or p_note is null or char_length(p_note)>2000 then raise invalid_parameter_value; end if;
 select * into am from public.quote_amendments where id=p_id for update;
 if am.status<>'proposed' then raise exception 'Amendment already decided' using errcode='P0001'; end if;
 if job.status not in ('accepted','in_progress') then raise exception 'Work stage no longer accepts amendments' using errcode='P0001'; end if;
 if p_decision='accepted' then
  if am.valid_until is not null and am.valid_until<public.martinique_today() then raise exception 'Amendment validity expired' using errcode='P0001'; end if;
  if job.site_id is not null then
   select q.total_cents::bigint+coalesce((select sum(a.total_cents) from public.quote_amendments a where a.base_quote_id=q.id and a.status='accepted'),0)+am.total_cents
    into cumulative from public.quotes q where q.id=am.base_quote_id;
   select organization_id into org from public.sites where id=job.site_id;
   -- Same precedence as the quote guard: an enabled advanced circuit replaces the simple rule.
   select * into advanced from public.advanced_approval_policies where site_id=job.site_id and enabled;
   if found then
    if cumulative>advanced.threshold_cents then
     -- The amendment is decided by the last step of the circuit (its final approver).
     -- « is not true »: the reviewer test answers null for a step that names a role only.
     if public.advanced_approval_reviewer(job.site_id,advanced.steps->(jsonb_array_length(advanced.steps)-1),auth.uid()) is not true then
      raise exception 'Amendment approval required' using errcode='P0001';
     end if;
     approved=true;
    end if;
   else
    select * into simple from public.approval_rules where site_id=job.site_id and enabled;
    if found and cumulative>simple.threshold_cents then
     -- Same condition as decide_approval for a quote.
     if not exists(select 1 from public.organization_members m where m.organization_id=org and m.user_id=auth.uid()
      and (m.role='owner' or (m.role='manager' and simple.required_role='manager'))) then
      raise exception 'Amendment approval required' using errcode='P0001';
     end if;
     approved=true;
    end if;
   end if;
  end if;
 end if;
 perform public.consume_action('quote_amendment',20);
 update public.quote_amendments set status=p_decision,decision_note=p_note,decided_by=auth.uid(),decided_at=now() where id=p_id returning * into am;
 insert into public.quote_document_events(intervention_id,quote_id,amendment_id,actor_id,action,details) values(am.intervention_id,am.base_quote_id,am.id,auth.uid(),'amendment_'||p_decision,jsonb_build_object('total_cents',am.total_cents));
 insert into public.audit_log(actor_id,intervention_id,action) values(auth.uid(),am.intervention_id,'amendment_'||p_decision);
 if approved then
  insert into public.professional_audit(organization_id,actor_id,subject_id,action) values(org,auth.uid(),am.id,'amendment_approved_over_threshold');
 end if;
 return public.quote_amendment_json(am);
end; $$;

commit;
