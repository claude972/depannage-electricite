-- Dossier notifications (audit of 26 December 2026: donnees.6, donnees.7, donnees.12, p5.10, p5.11).
--
--  - donnees.7: on a site dossier, the follow-up goes to everyone who manages the site for the
--    organisation (creator while still a member, owner, managers with write access), not to the
--    creating account alone. A personal dossier is unchanged.
--  - donnees.6: every quote sent is announced, including a new version sent while the dossier is
--    already « quoted » (the status does not change, so the status trigger said nothing).
--  - donnees.12: an offer that reopens and a mission attributed a second time are announced again
--    (their dedupe keys now carry the instant of the transition).
--  - p5.10: the artisan removed by the administration reads the reason in the single « Mission
--    retirée » notification.
--  - p5.11: the journal tells a first attribution, a reassignment and a return to the open offers
--    apart (audit_log.detail). The action code stays « admin_reassigned »: the quote-draft
--    assignment revision (202610310010) reads that exact code.
begin;

create function public.intervention_requester_recipients(p_id uuid) returns setof uuid
language sql stable security definer set search_path='' as $$
 select i.client_id from public.interventions i
 where i.id=p_id and (i.site_id is null or exists(select 1 from public.sites s join public.organization_members m on m.organization_id=s.organization_id where s.id=i.site_id and m.user_id=i.client_id))
 union
 -- Same rule as can_manage_site, for each member instead of the caller.
 select m.user_id from public.interventions i
 join public.sites s on s.id=i.site_id
 join public.organizations o on o.id=s.organization_id
 join public.organization_members m on m.organization_id=s.organization_id
 left join public.organization_member_site_scopes sc on sc.organization_id=m.organization_id and sc.user_id=m.user_id
 where i.id=p_id and m.role in ('owner','manager')
  and ((o.owner_id=m.user_id and m.role='owner') or coalesce(sc.scope,'all')='all'
   or exists(select 1 from public.organization_member_site_grants g where g.organization_id=m.organization_id and g.user_id=m.user_id and g.site_id=s.id and g.can_write));
$$;
revoke all on function public.intervention_requester_recipients(uuid) from public,anon,authenticated,service_role;

-- public.notify for each requester of a dossier. Same arguments as public.notify, the dossier in
-- place of the recipient. The dedupe key is shared: unicity is per recipient.
create function public.notify_requesters(p_job uuid,p_kind text,p_title text,p_body text,p_dedupe text,p_intervention uuid default null,p_organization uuid default null,p_site uuid default null,p_actor uuid default null,p_payload jsonb default '{}'::jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare target uuid;
begin
 for target in select r from public.intervention_requester_recipients(p_job) r order by r loop
  perform public.notify(target,p_kind,p_title,p_body,p_dedupe,p_intervention,p_organization,p_site,p_actor,p_payload);
 end loop;
end; $$;
revoke all on function public.notify_requesters(uuid,text,text,text,text,uuid,uuid,uuid,uuid,jsonb) from public,anon,authenticated,service_role;
-- The web server announces quote amendments with the service key (amendment-notifications.ts).
grant execute on function public.notify_requesters(uuid,text,text,text,text,uuid,uuid,uuid,uuid,jsonb) to service_role;

-- Latest version: 202610310016.
create or replace function public.notify_intervention_transition() returns trigger language plpgsql security definer set search_path='' as $$
declare ref text; actor uuid=auth.uid(); payload jsonb; reason text=nullif(current_setting('app.reassign_reason',true),'');
begin
 ref=public.intervention_reference(new.id); payload=jsonb_build_object('reference',ref,'status',new.status);
 if new.artisan_id is distinct from old.artisan_id then
  if old.artisan_id is not null then
   perform public.notify(old.artisan_id,'mission_reassigned','Mission retirée','La mission '||ref||' ne vous est plus attribuée.'||coalesce(' Motif communiqué par l’exploitant : '||reason,''),
    'intervention:'||new.id||':reassigned:'||old.artisan_id||':'||coalesce(new.artisan_id::text,'none')||':'||new.updated_at,null,null,null,actor,payload);
  end if;
  if new.artisan_id is not null then
   perform public.notify(new.artisan_id,'mission_received','Mission attribuée','La mission '||ref||' vous a été attribuée.',
    'intervention:'||new.id||':received:'||new.artisan_id||':'||new.updated_at,new.id,null,null,actor,payload);
   perform public.notify_requesters(new.id,'mission_assigned','Électricien attribué','Un électricien a été attribué à votre demande '||ref||'.',
    'intervention:'||new.id||':assigned:'||new.artisan_id||':'||new.updated_at,new.id,null,null,actor,payload);
  end if;
 end if;
 if new.status is distinct from old.status then
  -- « quoted » is announced by the trigger on public.quotes: one notification per quote sent.
  if new.status='assigned' and old.status='quoted' and new.artisan_id=old.artisan_id then
   perform public.notify(new.artisan_id,'quote_rejected','Devis refusé','Le devis du dossier '||ref||' a été refusé. Vous pouvez en proposer un nouveau.',
    'intervention:'||new.id||':quote_rejected:'||new.updated_at,new.id,null,null,actor,payload);
  elsif new.status='accepted' then
   perform public.notify(new.artisan_id,'quote_accepted','Devis accepté','Le devis du dossier '||ref||' a été accepté.','intervention:'||new.id||':accepted:'||new.updated_at,new.id,null,null,actor,payload);
  elsif new.status='in_progress' then
   perform public.notify_requesters(new.id,'work_started','Intervention commencée','L’intervention '||ref||' a commencé.','intervention:'||new.id||':started:'||new.updated_at,new.id,null,null,actor,payload);
  elsif new.status='completed' then
   perform public.notify_requesters(new.id,'work_completed','Intervention terminée','L’intervention '||ref||' est terminée. Le règlement peut être effectué.','intervention:'||new.id||':completed:'||new.updated_at,new.id,null,null,actor,payload);
  elsif new.status='paid' then
   perform public.notify(new.artisan_id,'payment_confirmed','Règlement confirmé','Le règlement de l’intervention '||ref||' est confirmé.','intervention:'||new.id||':paid:'||new.artisan_id,new.id,null,null,actor,payload);
   perform public.notify_requesters(new.id,'payment_confirmed','Règlement confirmé','Le règlement de l’intervention '||ref||' est confirmé.','intervention:'||new.id||':paid:requester',new.id,null,null,actor,payload);
  elsif new.status='cancelled' and new.artisan_id is not null then
   perform public.notify(new.artisan_id,'mission_cancelled','Mission annulée','La demande '||ref||' a été annulée.','intervention:'||new.id||':cancelled',new.id,null,null,actor,payload);
  end if;
 end if;
 return new;
end; $$;
revoke execute on function public.notify_intervention_transition() from public,anon,authenticated;

-- One notification per quote sent. The key is the one the status trigger used for a first quote,
-- so a quote already announced is not announced twice.
create function public.notify_quote_sent() returns trigger language plpgsql security definer set search_path='' as $$
declare ref text=public.intervention_reference(new.intervention_id); revised boolean;
begin
 revised=exists(select 1 from public.quotes q where q.intervention_id=new.intervention_id and q.artisan_id=new.artisan_id and q.id<>new.id);
 perform public.notify_requesters(new.intervention_id,'quote_received',
  case when revised then 'Nouvelle version du devis' else 'Devis reçu' end,
  case when revised then 'Une nouvelle version du devis est disponible pour votre demande '||ref||'. Elle remplace la précédente.'
   else 'Un devis est disponible pour votre demande '||ref||'.' end,
  'intervention:'||new.intervention_id||':quoted:'||new.id,new.intervention_id,null,null,auth.uid(),
  jsonb_build_object('reference',ref,'status','quoted','quote_id',new.id));
 return new;
end; $$;
revoke all on function public.notify_quote_sent() from public,anon,authenticated,service_role;
create trigger quote_sent_notification after insert on public.quotes
 for each row when (new.status='sent') execute function public.notify_quote_sent();

-- Latest version: 202610310016.
create or replace function public.notify_appointment_saved() returns trigger language plpgsql security definer set search_path='' as $$
declare job public.interventions; ref text; body text; payload jsonb;
begin
 select * into job from public.interventions where id=new.intervention_id;
 if job.artisan_id is null then return new; end if;
 ref=public.intervention_reference(job.id);
 body='Un créneau a été enregistré pour le dossier '||ref||' : le '||to_char(new.starts_at at time zone 'America/Martinique','DD/MM/YYYY')||' de '||to_char(new.starts_at at time zone 'America/Martinique','HH24:MI')||' à '||to_char(new.ends_at at time zone 'America/Martinique','HH24:MI')||' (heure de Martinique).';
 payload=jsonb_build_object('reference',ref,'starts_at',new.starts_at,'ends_at',new.ends_at);
 if new.updated_by=job.artisan_id then
  perform public.notify_requesters(job.id,'appointment_saved','Rendez-vous enregistré',body,'appointment:'||new.intervention_id||':'||new.updated_at,new.intervention_id,null,null,new.updated_by,payload);
 else
  perform public.notify(job.artisan_id,'appointment_saved','Rendez-vous enregistré',body,'appointment:'||new.intervention_id||':'||new.updated_at,new.intervention_id,null,null,new.updated_by,payload);
 end if;
 return new;
end; $$;
revoke execute on function public.notify_appointment_saved() from public,anon,authenticated;

-- Latest version: 202610310016.
create or replace function public.notify_message_received() returns trigger language plpgsql security definer set search_path='' as $$
declare job public.interventions; ref text;
begin
 select * into job from public.interventions where id=new.intervention_id;
 if job.artisan_id is null then return new; end if;
 ref=public.intervention_reference(job.id);
 perform public.notify_requesters(job.id,'message_received','Nouveau message','Un nouveau message concerne le dossier '||ref||'.','message:'||new.id||':requester',job.id,null,null,new.author_id,jsonb_build_object('reference',ref,'message_id',new.id));
 perform public.notify(job.artisan_id,'message_received','Nouveau message','Un nouveau message concerne le dossier '||ref||'.','message:'||new.id||':'||job.artisan_id,job.id,null,null,new.author_id,jsonb_build_object('reference',ref,'message_id',new.id));
 return new;
end; $$;
revoke execute on function public.notify_message_received() from public,anon,authenticated;

-- Latest version: 202610310016.
create or replace function public.notify_approval_decided() returns trigger language plpgsql security definer set search_path='' as $$
declare job public.interventions; ref text;
begin
 if new.status is distinct from old.status and new.status in ('approved','rejected') then
  select i.* into job from public.quotes q join public.interventions i on i.id=q.intervention_id where q.id=new.quote_id;
  ref=public.intervention_reference(job.id);
  perform public.notify_requesters(job.id,'approval_decided',case when new.status='approved' then 'Devis approuvé en interne' else 'Devis refusé en interne' end,
   'La demande d’approbation du devis du dossier '||ref||' a été '||case when new.status='approved' then 'approuvée' else 'refusée' end||'.',
   'approval:'||new.id||':'||new.status,job.id,null,new.site_id,new.decided_by,jsonb_build_object('reference',ref,'approval_id',new.id,'decision',new.status));
 end if;
 return new;
end; $$;
revoke execute on function public.notify_approval_decided() from public,anon,authenticated;

-- Latest version: 20261224200200. A reopened offer has its own key, and is not proposed to the
-- artisan who has just been removed from it.
create or replace function public.notify_mission_offered() returns trigger
language plpgsql security definer set search_path = '' as $$
declare target uuid; reopened boolean=tg_op='UPDATE'; removed uuid;
begin
  if reopened then removed=old.artisan_id; end if;
  for target in
    select a.user_id from public.artisan_profiles a
    where a.available and a.application_status = 'approved'
      and new.postal_code = any(a.postal_codes) and new.category = any(a.categories)
      and a.user_id is distinct from removed
      and public.mission_eligible(new.id, a.user_id)
    order by a.user_id
  loop
    perform public.notify(target, 'mission_offered', case when reopened then 'Demande de nouveau disponible' else 'Nouvelle demande disponible' end,
      case new.category when 'outage' then 'Coupure de courant' when 'panel' then 'Tableau électrique'
        when 'socket' then 'Prise ou interrupteur' when 'lighting' then 'Éclairage' else 'Recherche de panne' end
      || ' à ' || new.city || case when new.urgency = 'urgent' then ' (urgent)' else '' end
      || '. La mission revient au premier artisan qui l’accepte.',
      'offer:' || new.id || case when reopened then ':' || new.updated_at else '' end, null, null, null, null, jsonb_build_object('offer_id', new.id));
  end loop;
  return new;
exception when others then
  -- The request itself must always be recorded, even if nobody could be told.
  raise warning 'Mission offer notification failed: %', sqlstate;
  return new;
end; $$;
revoke all on function public.notify_mission_offered() from public, anon, authenticated, service_role;

-- The other commands that told the creating account alone (release by the artisan, closure by the
-- administration, addendum to the report): same text, every requester of the dossier.
do $$
declare f record; definition text; patched text; changed text[]='{}';
begin
 for f in select p.oid,p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.prokind='f' and p.proname in ('release_mission','admin_close_intervention','add_intervention_report_addendum') order by p.proname loop
  definition=pg_get_functiondef(f.oid);
  patched=replace(definition,'public.notify(job.client_id,','public.notify_requesters(job.id,');
  if patched<>definition then execute patched; changed=changed||f.proname::text; end if;
 end loop;
 if changed<>array['add_intervention_report_addendum','admin_close_intervention','release_mission'] then
  raise exception 'Requester notification patch changed %, expected three commands',changed using errcode='P0001';
 end if;
end $$;

-- p5.11 — what the administrator did, and between which artisans. Identifiers only: names are
-- resolved at display and disappear with the accounts.
alter table public.audit_log add column detail jsonb check(detail is null or jsonb_typeof(detail)='object');

-- Latest version: 202610310003 as patched by 20261226100002.
create or replace function public.reassign_intervention_before_active_work_guard(p_id uuid,p_artisan_id uuid,p_reason text)
returns public.interventions language plpgsql security definer set search_path='' as $$
declare job public.interventions; previous uuid; change text;
begin
 if not public.is_admin() then raise insufficient_privilege; end if;
 select * into job from public.interventions where id=p_id for update;
 if not found then raise no_data_found; end if;
 if job.status not in ('requested','assigned','quoted','accepted') or p_reason is null or char_length(trim(p_reason)) not between 1 and 2000 then raise invalid_parameter_value; end if;
 if p_artisan_id is not null and not exists(select 1 from public.profiles p join public.artisan_profiles a on a.user_id=p.id where p.id=p_artisan_id and p.id<>job.client_id and p.role='artisan' and p.artisan_approved and a.application_status='approved' and a.available and job.postal_code=any(a.postal_codes) and job.category=any(a.categories) and not exists(select 1 from public.mission_declines d where d.intervention_id=job.id and d.artisan_id=p_artisan_id)) then raise insufficient_privilege; end if;
 previous=job.artisan_id;
 change=case when p_artisan_id is null then 'unassigned' when previous is null then 'assigned' else 'reassigned' end;
 perform public.close_intervention_commitments(p_id);
 -- Read by the notification trigger of this update only: the removed artisan is told why.
 perform set_config('app.reassign_reason',left(trim(p_reason),400),true);
 update public.interventions set artisan_id=p_artisan_id,status=case when p_artisan_id is null then 'requested' else 'assigned' end,travel_stage='planned',updated_at=now() where id=p_id returning * into job;
 perform set_config('app.reassign_reason','',true);
 delete from public.intervention_appointments where intervention_id=p_id;
 insert into public.audit_log(actor_id,intervention_id,action,detail) values(auth.uid(),p_id,'admin_reassigned',
  jsonb_build_object('change',change,'from_artisan_id',previous,'to_artisan_id',p_artisan_id));
 -- Operator reason is shared with participants and immutable in the message history.
 insert into public.messages(intervention_id,author_id,body) values(p_id,auth.uid(),
  case change when 'assigned' then 'Attribution : ' when 'unassigned' then 'Remise en attente : ' else 'Réaffectation : ' end||trim(p_reason));
 return job;
end; $$;
revoke execute on function public.reassign_intervention_before_active_work_guard(uuid,uuid,text) from public,anon,authenticated;

commit;
