-- Artisan application decisions (audit of 26 December 2026: p3.6, p3.7, p3.9, p3.o3, p5.4, p5.o1).
--
--  - Every decision taken through record_artisan_application_decision is written to the decision
--    log, with or without a reason. The log entry IS the notification: the trigger on
--    profiles.artisan_approved stays silent for these decisions, so one decision gives one message.
--  - A refusal is a fact of the dossier (artisan_profiles.refused_at), no longer a reading of the
--    notification log. It is set by a definitive decision and lifted by reopen_artisan_application.
--  - The artisan's availability is no longer switched off by an edit of the dossier or a request
--    for changes (an unapproved dossier receives no offer anyway). A suspension switches it off and
--    remembers it; the reinstatement restores it.
--  - The approval and reinstatement messages say whether the availability is on.
begin;

alter table public.artisan_profiles
  add column refused_at timestamptz,
  add column available_before_suspension boolean;

-- Existing refusals: latest application decision marked « definitive » on a dossier sent back.
-- The revision trigger is paused: this backfill is not an edit of the dossier.
alter table public.artisan_profiles disable trigger artisan_application_version;
update public.artisan_profiles a set refused_at=x.created_at
from (select distinct on (n.recipient_id) n.recipient_id,n.created_at,n.payload from public.notifications n
      where n.kind in ('account_approved','account_suspended') and n.payload->>'application_decision' is not null
      order by n.recipient_id,n.created_at desc,n.id desc) x
where x.recipient_id=a.user_id and x.payload->>'definitive'='true' and a.application_status='changes_requested';
alter table public.artisan_profiles enable trigger artisan_application_version;

create or replace function public.artisan_application_refused(p_user_id uuid) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.artisan_profiles a where a.user_id=p_user_id and a.refused_at is not null);
$$;
revoke execute on function public.artisan_application_refused(uuid) from public,anon,authenticated;

-- Latest version: 202610310003. Only « available=false » is removed.
create or replace function public.save_artisan_profile_before_suspension_guard(p_company_name text,p_siret text,p_legal_status text,p_employee_count integer,p_address text,p_postal_codes text[],p_categories text[])
returns public.artisan_profiles language plpgsql security definer set search_path='' as $$
declare result public.artisan_profiles;
begin
 if not exists(select 1 from public.profiles where id=auth.uid() and role='artisan') then raise insufficient_privilege; end if;
 if p_postal_codes is null or exists(select 1 from unnest(p_postal_codes) c where c is null or c !~ '^[0-9]{5}$') then raise invalid_parameter_value; end if;
 perform public.consume_action('artisan_profile',20);
 insert into public.artisan_profiles(user_id,company_name,siret,legal_status,employee_count,address,postal_codes,categories)
 values(auth.uid(),trim(p_company_name),p_siret,trim(p_legal_status),p_employee_count,trim(p_address),p_postal_codes,p_categories)
 on conflict(user_id) do update set company_name=excluded.company_name,siret=excluded.siret,legal_status=excluded.legal_status,
 employee_count=excluded.employee_count,address=excluded.address,postal_codes=excluded.postal_codes,categories=excluded.categories,
 -- Changing the dossier invalidates its approval, not the user's historical evidence. The
 -- availability is kept: without approval no offer is proposed, and it is found again afterwards.
 application_status='draft',submitted_at=null,updated_at=now() returning * into result;
 update public.profiles set artisan_approved=false where id=auth.uid();
 insert into public.audit_log(actor_id,action) values(auth.uid(),'artisan_profile_saved');
 return result;
end; $$;
revoke execute on function public.save_artisan_profile_before_suspension_guard(text,text,text,integer,text,text[],text[]) from public,anon,authenticated;

-- Latest version: 202610310008. The availability follows the decision as described above.
create or replace function public.approve_artisan(p_user_id uuid,p_approved boolean) returns void language plpgsql security definer set search_path='' as $$
declare account public.profiles; dossier public.artisan_profiles; next_status text;
begin
 if not public.is_admin() then raise insufficient_privilege; end if;
 if p_approved is null then raise invalid_parameter_value; end if;
 select * into account from public.profiles where id=p_user_id for update;
 if not found or account.role<>'artisan' then raise no_data_found; end if;
 select * into dossier from public.artisan_profiles where user_id=p_user_id for update;
 if p_approved then
  -- Explicit operator reinstatement is permitted only for a configured, submitted/reviewed dossier.
  -- This checks required declared fields, not legal identity or qualification authenticity.
  if dossier.user_id is null or dossier.application_status not in ('submitted','approved','suspended')
   or char_length(trim(dossier.company_name))<1 or char_length(dossier.siret)<>14
   or char_length(trim(dossier.address))<5 or cardinality(dossier.postal_codes)<1 or cardinality(dossier.categories)<1 then
   raise exception 'A complete submitted application is required for approval or reinstatement' using errcode='P0001';
  end if;
  next_status='approved';
 else
  -- A repeated suspension must never become changes_requested. Preserve legacy approved
  -- accounts without a dossier as an explicit suspended shell, rather than enabling self-reset.
  next_status=case when account.artisan_approved or dossier.application_status in ('approved','suspended') then 'suspended' else 'changes_requested' end;
 end if;
 update public.profiles set artisan_approved=p_approved where id=p_user_id;
 insert into public.artisan_profiles(user_id,application_status,available)
 values(p_user_id,next_status,false)
 on conflict(user_id) do update set application_status=excluded.application_status,
 available=case when excluded.application_status='suspended' then false
  when excluded.application_status='approved' and public.artisan_profiles.application_status='suspended'
   then coalesce(public.artisan_profiles.available_before_suspension,public.artisan_profiles.available)
  else public.artisan_profiles.available end,
 available_before_suspension=case when excluded.application_status<>'suspended' then null
  when public.artisan_profiles.application_status='suspended' then public.artisan_profiles.available_before_suspension
  else public.artisan_profiles.available end,
 refused_at=null,updated_at=now();
 insert into public.audit_log(actor_id,action) values(auth.uid(),'artisan_approval:'||p_user_id::text||':'||p_approved::text);
end; $$;
revoke all on function public.approve_artisan(uuid,boolean) from public,anon,authenticated,service_role;

-- Latest version: 202610310016. Silent when the decision command writes its own log entry; the
-- approval text no longer promises missions whatever the availability.
create or replace function public.notify_artisan_approval() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if current_setting('app.artisan_decision_logged',true)='1' then return new; end if;
 if new.artisan_approved is distinct from old.artisan_approved and auth.uid() is distinct from new.id and public.is_admin() then
  if new.artisan_approved then
   perform public.notify(new.id,'account_approved','Compte approuvé','Votre dossier professionnel est approuvé. Pour recevoir des offres de mission, votre disponibilité doit être activée.','profile:'||new.id||':approved:'||now(),null,null,null,auth.uid(),'{}'::jsonb);
  else
   perform public.notify(new.id,'account_suspended','Compte suspendu','Votre compte professionnel est suspendu. Contactez l’assistance pour en connaître les conditions de reprise.','profile:'||new.id||':suspended:'||now(),null,null,null,auth.uid(),'{}'::jsonb);
  end if;
 end if;
 return new;
end; $$;
revoke execute on function public.notify_artisan_approval() from public,anon,authenticated;

-- Latest version: 20261123100000. Same signature, same replay rules. Changes: the entry is written
-- for every first run (reason optional for a positive decision), the trigger notification is
-- silenced, a definitive decision marks the dossier refused.
create or replace function public.record_artisan_application_decision(
 p_user_id uuid, p_action text, p_expected_version integer, p_command_id uuid, p_reason text default null, p_definitive boolean default false
) returns jsonb language plpgsql security definer set search_path='' as $$
#variable_conflict use_variable
declare reason text=nullif(btrim(coalesce(p_reason,'')),''); definitive boolean=coalesce(p_definitive,false);
 replay boolean; dedupe text='application-decision:'||p_command_id; prior public.notifications; dossier public.artisan_profiles; body text;
begin
 if not public.is_admin() then raise insufficient_privilege; end if;
 if p_user_id is null or p_command_id is null or p_expected_version is null or p_action is null or p_action not in ('approve','request_changes','suspend','reinstate') then raise invalid_parameter_value; end if;
 if reason is not null and char_length(reason) not between 10 and 500 then raise invalid_parameter_value; end if;
 if p_action in ('request_changes','suspend') and reason is null then raise exception 'A reason is required for a negative decision' using errcode='22023'; end if;
 if definitive and p_action<>'request_changes' then raise exception 'Only a request for changes can be definitive' using errcode='22023'; end if;
 -- Same lock as the replay helper, taken first so the receipt read below cannot race a first run.
 perform pg_advisory_xact_lock(hashtextextended('command-replay:artisan_decision:'||p_command_id,0));
 replay=exists(select 1 from command_replay_private.receipts where scope='artisan_decision' and command_id=p_command_id);
 -- Runs the decision, or validates the replay identity (same admin, target, action and version).
 perform set_config('app.artisan_decision_logged','1',true);
 perform public.decide_artisan_application(p_user_id,p_action,p_expected_version,p_command_id);
 perform set_config('app.artisan_decision_logged','',true);
 select * into prior from public.notifications where recipient_id=p_user_id and dedupe_key=dedupe;
 if found then
  if prior.payload->>'application_decision' is distinct from p_action or (prior.payload->>'reason') is distinct from reason
     or coalesce((prior.payload->>'definitive')='true',false)<>definitive or coalesce((prior.payload->>'reopened')='true',false) then
   raise exception 'Command replayed with a different reason' using errcode='P0001';
  end if;
  return jsonb_build_object('success',true,'reason_recorded',reason is not null);
 end if;
 if replay then
  -- A decision replayed without its entry stays without it: no late, re-dated entry.
  if reason is not null then raise exception 'Command replayed with a different reason' using errcode='P0001'; end if;
  return jsonb_build_object('success',true,'reason_recorded',false);
 end if;
 if definitive then update public.artisan_profiles set refused_at=now() where user_id=p_user_id; end if;
 select * into dossier from public.artisan_profiles where user_id=p_user_id;
 body=case when p_action in ('approve','reinstate') then
   case when p_action='approve' then 'Votre dossier professionnel est approuvé.' else 'Votre compte professionnel est réactivé.' end
   ||case when coalesce(dossier.available,false) then ' Votre disponibilité est activée : vous pouvez recevoir des offres de mission.'
      else ' Activez votre disponibilité pour recevoir des offres de mission.' end
   ||coalesce(' Motif communiqué par l’exploitant : '||reason,'')
  else 'Motif communiqué par l’exploitant : '||reason end;
 insert into public.notifications(recipient_id,kind,title,body,actor_id,payload,dedupe_key)
 values(p_user_id,case when p_action in ('approve','reinstate') then 'account_approved' else 'account_suspended' end,
  case when definitive then 'Candidature refusée' when p_action='approve' then 'Candidature approuvée' when p_action='request_changes' then 'Compléments demandés sur votre candidature'
       when p_action='suspend' then 'Compte professionnel suspendu' else 'Compte professionnel réactivé' end,
  left(body,600),auth.uid(),
  jsonb_build_object('application_decision',p_action,'application_version',p_expected_version)
   ||case when reason is not null then jsonb_build_object('reason',reason) else '{}'::jsonb end
   ||case when definitive then jsonb_build_object('definitive',true) else '{}'::jsonb end,
  dedupe);
 return jsonb_build_object('success',true,'reason_recorded',reason is not null);
end; $$;
revoke all on function public.record_artisan_application_decision(uuid,text,integer,uuid,text,boolean) from public,anon,authenticated,service_role;
grant execute on function public.record_artisan_application_decision(uuid,text,integer,uuid,text,boolean) to authenticated;

-- Reopening a refused application: lifts the refusal and writes the log entry in one transaction
-- (the web route used to write the entry alone, with the service key).
create function public.reopen_artisan_application(p_user_id uuid,p_expected_version integer,p_command_id uuid,p_reason text) returns jsonb
language plpgsql security definer set search_path='' as $$
#variable_conflict use_variable
declare reason text=nullif(btrim(coalesce(p_reason,'')),''); dedupe text='application-decision:'||p_command_id; prior public.notifications; dossier public.artisan_profiles;
begin
 if not public.is_admin() then raise insufficient_privilege; end if;
 if p_user_id is null or p_command_id is null or p_expected_version is null or reason is null or char_length(reason) not between 10 and 500 then raise invalid_parameter_value; end if;
 perform 1 from public.profiles where id=p_user_id and role='artisan' for update;
 if not found then raise no_data_found; end if;
 select * into dossier from public.artisan_profiles where user_id=p_user_id for update;
 if not found then raise no_data_found; end if;
 select * into prior from public.notifications where recipient_id=p_user_id and dedupe_key=dedupe;
 if found then
  if coalesce((prior.payload->>'reopened')='true',false) and prior.payload->>'reason'=reason then return jsonb_build_object('success',true,'reason_recorded',true); end if;
  raise exception 'Command replayed with a different reason' using errcode='P0001';
 end if;
 if dossier.application_version<>p_expected_version then raise exception 'Artisan application revision conflict' using errcode='P0001'; end if;
 -- A refused artisan may have edited the dossier since (draft): the refusal alone is the condition.
 if dossier.refused_at is null then raise exception 'Application is not refused' using errcode='P0001'; end if;
 update public.artisan_profiles set refused_at=null,updated_at=now() where user_id=p_user_id;
 insert into public.notifications(recipient_id,kind,title,body,actor_id,payload,dedupe_key)
 values(p_user_id,'account_approved','Candidature rouverte',
  left('Vous pouvez corriger puis soumettre à nouveau votre candidature. Motif communiqué par l’exploitant : '||reason,600),auth.uid(),
  jsonb_build_object('application_decision','request_changes','reason',reason,'application_version',p_expected_version,'reopened',true),dedupe);
 insert into public.audit_log(actor_id,action) values(auth.uid(),'artisan_application_reopened:'||p_user_id::text);
 return jsonb_build_object('success',true,'reason_recorded',true);
end; $$;
revoke all on function public.reopen_artisan_application(uuid,integer,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.reopen_artisan_application(uuid,integer,uuid,text) to authenticated;

commit;
