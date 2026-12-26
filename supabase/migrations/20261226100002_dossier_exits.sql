-- Every stage of a dossier now has a way out.
--   * the client may cancel after accepting the quote, until the artisan has left (travel stage);
--   * the artisan may give a mission back, with a reason, until the quote is accepted;
--   * the administrator may reassign an accepted dossier, and may close any dossier that is neither
--     paid nor already cancelled, with a reason shared with the participants.
-- The financial guards (checkout, settlement, card-hold replacement, declared receipt) are triggers
-- on the same tables: they keep refusing these writes whenever a financial record exists.
begin;

-- Private: what a dossier had committed is undone. A proposed amendment is withdrawn, the active
-- quote (sent or accepted) is rejected, so it leaves the budgets and frees quotes_active_one.
create function public.close_intervention_commitments(p_id uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
 update public.quote_amendments set status='withdrawn',decided_by=auth.uid(),decided_at=now()
  where intervention_id=p_id and status='proposed';
 update public.quotes set status='rejected' where intervention_id=p_id and status in ('sent','accepted');
end; $$;
revoke all on function public.close_intervention_commitments(uuid) from public,anon,authenticated,service_role;

-- Client cancellation and administrator reassignment: the two existing bodies are patched in place.
do $$
declare patch record; f record; definition text; patched text; changed integer;
begin
 for patch in select * from (values
  ('intervention_action_base',
   'if job.status not in (''requested'',''assigned'',''quoted'') then raise exception ''Invalid transition'' using errcode=''P0001''; end if;',
   'if job.status=''accepted'' and job.travel_stage<>''planned'' then raise exception ''Artisan already on the way'' using errcode=''P0001''; end if;
   if job.status not in (''requested'',''assigned'',''quoted'',''accepted'') then raise exception ''Invalid transition'' using errcode=''P0001''; end if;
   if job.status=''accepted'' then
    perform public.close_intervention_commitments(p_id);
    delete from public.intervention_appointments where intervention_id=p_id;
   end if;'),
  ('reassign_intervention_before_active_work_guard',
   'if job.status not in (''requested'',''assigned'',''quoted'') or p_reason is null',
   'if job.status not in (''requested'',''assigned'',''quoted'',''accepted'') or p_reason is null'),
  ('reassign_intervention_before_active_work_guard',
   'update public.quotes set status=''rejected'' where intervention_id=p_id and status=''sent'';',
   'perform public.close_intervention_commitments(p_id);')
 ) v(name,old_text,new_text) loop
  changed=0;
  for f in select p.oid from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname=patch.name loop
   definition=pg_get_functiondef(f.oid);
   patched=replace(definition,patch.old_text,patch.new_text);
   if patched<>definition then execute patched; changed=changed+1; end if;
  end loop;
  if changed<>1 then raise exception 'Dossier exit patch of % changed % function(s), expected 1',patch.name,changed using errcode='P0001'; end if;
 end loop;
end $$;

-- The artisan gives the mission back while nothing is committed (no accepted quote). The request
-- returns to the open offers, this artisan no longer sees it, and the client is told.
create function public.release_mission(p_id uuid,p_reason text) returns void
language plpgsql security definer set search_path='' as $$
declare job public.interventions; ref text;
begin
 if auth.uid() is null then raise insufficient_privilege; end if;
 if p_reason is null or char_length(trim(p_reason)) not between 1 and 1000 then raise invalid_parameter_value; end if;
 perform public.lock_intervention_organization(p_id);
 select * into job from public.interventions where id=p_id for update;
 if not found or job.artisan_id is distinct from auth.uid() then raise insufficient_privilege; end if;
 if job.status not in ('assigned','quoted') then raise exception 'Mission can no longer be released' using errcode='P0001'; end if;
 perform public.consume_action('operations',30);
 perform public.close_intervention_commitments(p_id);
 -- Recorded before the dossier reopens: the reopened offer is not proposed to this artisan again.
 insert into public.mission_declines(intervention_id,artisan_id,reason) values(p_id,auth.uid(),trim(p_reason))
  on conflict(intervention_id,artisan_id) do update set reason=excluded.reason,created_at=now();
 delete from public.intervention_appointments where intervention_id=p_id;
 update public.interventions set artisan_id=null,status='requested',travel_stage='planned',updated_at=now() where id=p_id;
 -- The reason stays private (as for a declined offer): only the fact is written to the timeline.
 insert into public.audit_log(actor_id,intervention_id,action) values(auth.uid(),p_id,'mission_released');
 ref=public.intervention_reference(p_id);
 perform public.notify(job.client_id,'mission_reassigned','Électricien indisponible',
  'L’électricien attribué à votre demande '||ref||' ne peut plus l’assurer. Elle est de nouveau proposée aux électriciens disponibles.',
  'intervention:'||p_id||':released:'||auth.uid()||':'||clock_timestamp(),p_id,null,null,auth.uid(),jsonb_build_object('reference',ref,'status','requested'));
end; $$;
revoke all on function public.release_mission(uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.release_mission(uuid,text) to authenticated;

-- The administrator closes a dossier that cannot be finished. Refused once the dossier is paid or
-- already cancelled, and whenever a payment exists for it: money is never undone from here.
create function public.admin_close_intervention(p_id uuid,p_reason text) returns public.interventions
language plpgsql security definer set search_path='' as $$
declare job public.interventions; ref text;
begin
 if not public.is_admin() then raise insufficient_privilege; end if;
 if p_reason is null or char_length(trim(p_reason)) not between 1 and 2000 then raise invalid_parameter_value; end if;
 perform public.lock_intervention_organization(p_id);
 select * into job from public.interventions where id=p_id for update;
 if not found then raise no_data_found; end if;
 if job.status in ('paid','cancelled') then raise exception 'Dossier already closed' using errcode='P0001'; end if;
 if exists(select 1 from public.payments p join public.quotes q on q.id=p.quote_id where q.intervention_id=p_id and p.status in ('pending','paid')) then
  raise exception 'Payment exists for dossier' using errcode='P0001';
 end if;
 perform public.close_intervention_commitments(p_id);
 delete from public.intervention_appointments where intervention_id=p_id;
 update public.interventions set status='cancelled',updated_at=now() where id=p_id returning * into job;
 insert into public.audit_log(actor_id,intervention_id,action) values(auth.uid(),p_id,'admin_closed');
 -- Operator reason is shared with participants and immutable in the message history.
 insert into public.messages(intervention_id,author_id,body) values(p_id,auth.uid(),'Clôture par l’administration : '||trim(p_reason));
 -- The transition trigger tells the artisan; the requester did not ask for this and is told here.
 ref=public.intervention_reference(p_id);
 perform public.notify(job.client_id,'mission_cancelled','Demande clôturée',
  'Votre demande '||ref||' a été clôturée par l’administration. Le motif est indiqué dans les messages du dossier.',
  'intervention:'||p_id||':admin_closed',p_id,null,null,auth.uid(),jsonb_build_object('reference',ref,'status','cancelled'));
 return job;
end; $$;
revoke all on function public.admin_close_intervention(uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.admin_close_intervention(uuid,text) to authenticated;

-- An offer refused for « no access » has two very different causes. The artisan can ask which one
-- applies to them: the answer only describes their own missions.
create function public.artisan_capacity_reached() returns integer
language sql stable security definer set search_path='' as $$
 select case when artisan_capacity_private.has_slot(a.user_id,a.capacity_limit) then null
  when a.capacity_limit=4 then 4 else 3 end
 from public.artisan_profiles a where a.user_id=auth.uid();
$$;
revoke all on function public.artisan_capacity_reached() from public,anon,authenticated,service_role;
grant execute on function public.artisan_capacity_reached() to authenticated;

commit;
