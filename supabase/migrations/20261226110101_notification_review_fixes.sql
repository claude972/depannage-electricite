-- Second reading of the notification migrations 20261226110001 to 110005.
--
--  1. A refused application edited since its refusal is a « draft »: the backfill of refused_at only
--     read « changes_requested » and would have lifted those refusals.
--  2. One event, one notification: a refused quote, an administrator's attribution and a closure also
--     write their reason in the thread, and the same person was told twice (« Nouveau message » and
--     the event itself). The event wins and says where the reason is.
--  3. The administration may put a dossier back to the open offers: its requesters were told nothing.
--  4. An attribution to the artisan already in charge, or a return to the offers of a dossier already
--     waiting, is refused: it announced a refused quote and wrote a false journal entry.
--  5. The owner of a site who receives « Approbation requise » no longer receives « Devis reçu » for
--     the same quote.
--  6. A dismissed contestation does not say « l’avis reste publié » when the review is hidden.
--  7. A technician keeps the access details (gate code, floor) only while in charge of the mission.
--  8. A warranty request of a site dossier may come from another manager than the creating account
--     (20261226110004): the corrective dossier is matched on the site, not on that account.
begin;

-- 1.
alter table public.artisan_profiles disable trigger artisan_application_version;
update public.artisan_profiles a set refused_at=x.created_at
from (select distinct on (n.recipient_id) n.recipient_id,n.created_at,n.payload from public.notifications n
      where n.kind in ('account_approved','account_suspended') and n.payload->>'application_decision' is not null
      order by n.recipient_id,n.created_at desc,n.id desc) x
where x.recipient_id=a.user_id and x.payload->>'definitive'='true' and a.application_status='draft' and a.refused_at is null;
alter table public.artisan_profiles enable trigger artisan_application_version;

-- 2 and 3. Latest version: 20261226110002. Notifications carry the instant of their transaction: a
-- person already told of this dossier in the transaction that writes the message is not told again.
create or replace function public.notify_message_received() returns trigger language plpgsql security definer set search_path='' as $$
declare job public.interventions; ref text; target uuid;
begin
 select * into job from public.interventions where id=new.intervention_id;
 ref=public.intervention_reference(job.id);
 for target in select r from public.intervention_requester_recipients(job.id) r union select job.artisan_id where job.artisan_id is not null order by 1 loop
  if exists(select 1 from public.notifications n where n.recipient_id=target and n.intervention_id=job.id and n.kind<>'message_received' and n.created_at=now()) then continue; end if;
  perform public.notify(target,'message_received','Nouveau message','Un nouveau message concerne le dossier '||ref||'.','message:'||new.id||':'||target,job.id,null,null,new.author_id,jsonb_build_object('reference',ref,'message_id',new.id));
 end loop;
 return new;
end; $$;
revoke execute on function public.notify_message_received() from public,anon,authenticated;

-- Latest version: 20261226110002. The reason of an attribution is known here only when
-- reassign_intervention runs: it is what tells the administration's return to the offers from the
-- artisan's own release, which announces itself.
create or replace function public.notify_intervention_transition() returns trigger language plpgsql security definer set search_path='' as $$
declare ref text; actor uuid=auth.uid(); payload jsonb; reason text=nullif(current_setting('app.reassign_reason',true),'');
 in_thread constant text=' Le motif est indiqué dans les messages du dossier.';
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
   perform public.notify_requesters(new.id,'mission_assigned',case when old.artisan_id is null then 'Électricien attribué' else 'Nouvel électricien attribué' end,
    case when old.artisan_id is null then 'Un électricien a été attribué à votre demande '||ref||'.' else 'Un nouvel électricien a été attribué à votre demande '||ref||'.' end
     ||case when reason is null then '' else in_thread end,
    'intervention:'||new.id||':assigned:'||new.artisan_id||':'||new.updated_at,new.id,null,null,actor,payload);
  elsif reason is not null then
   perform public.notify_requesters(new.id,'mission_reassigned','Électricien retiré de votre demande',
    'L’électricien attribué à votre demande '||ref||' a été retiré par l’administration. Votre demande est de nouveau proposée aux électriciens disponibles.'||in_thread,
    'intervention:'||new.id||':unassigned:'||new.updated_at,new.id,null,null,actor,payload);
  end if;
 end if;
 if new.status is distinct from old.status then
  -- « quoted » is announced by the trigger on public.quotes: one notification per quote sent.
  if new.status='assigned' and old.status='quoted' and new.artisan_id=old.artisan_id then
   perform public.notify(new.artisan_id,'quote_rejected','Devis refusé','Le devis du dossier '||ref||' a été refusé. Vous pouvez en proposer un nouveau.'||in_thread,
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
   perform public.notify(new.artisan_id,'mission_cancelled','Mission annulée','La demande '||ref||' a été annulée'||case when public.is_admin() then ' par l’administration.'||in_thread else '.' end,'intervention:'||new.id||':cancelled',new.id,null,null,actor,payload);
  end if;
 end if;
 return new;
end; $$;
revoke execute on function public.notify_intervention_transition() from public,anon,authenticated;

-- 5. Latest version: 20261226110002. The approval request is written first (trigger
-- quote_approval_queue): it is the message of the person who must approve this quote.
create or replace function public.notify_quote_sent() returns trigger language plpgsql security definer set search_path='' as $$
declare ref text=public.intervention_reference(new.intervention_id); revised boolean; target uuid;
begin
 revised=exists(select 1 from public.quotes q where q.intervention_id=new.intervention_id and q.artisan_id=new.artisan_id and q.id<>new.id);
 for target in select r from public.intervention_requester_recipients(new.intervention_id) r order by r loop
  if exists(select 1 from public.notifications n where n.recipient_id=target and n.kind='approval_requested' and n.payload->>'quote_id'=new.id::text) then continue; end if;
  perform public.notify(target,'quote_received',
   case when revised then 'Nouvelle version du devis' else 'Devis reçu' end,
   case when revised then 'Une nouvelle version du devis est disponible pour votre demande '||ref||'. Elle remplace la précédente.'
    else 'Un devis est disponible pour votre demande '||ref||'.' end,
   'intervention:'||new.intervention_id||':quoted:'||new.id,new.intervention_id,null,null,auth.uid(),
   jsonb_build_object('reference',ref,'status','quoted','quote_id',new.id));
 end loop;
 return new;
end; $$;
revoke all on function public.notify_quote_sent() from public,anon,authenticated,service_role;

-- 6. Latest version: 20261226110004.
create or replace function public.notify_review_contestation() returns trigger language plpgsql security definer set search_path='' as $$
declare job uuid; ref text; target uuid; hidden boolean;
begin
 select r.intervention_id into job from public.reviews r where r.id=new.review_id;
 ref=public.intervention_reference(job);
 if tg_op='INSERT' then
  -- No dossier link: an operator who moderates reviews does not necessarily read dossiers.
  for target in select r from public.platform_alert_recipients('reviews_moderate') r order by r loop
   perform public.notify(target,'review_updated','Avis contesté','Un artisan conteste l’avis du dossier '||ref||'. La contestation attend une décision.',
    'contestation:'||new.id||':opened',null,null,null,new.contested_by,jsonb_build_object('subject','review_contested','reference',ref,'review_id',new.review_id,'contestation_id',new.id));
  end loop;
 elsif new.status is distinct from old.status and new.status in ('upheld','dismissed') then
  -- The review may already be hidden by an earlier moderation: say only what is true.
  hidden=exists(select 1 from public.platform_review_moderation m where m.review_id=new.review_id and m.state='hidden');
  perform public.notify(new.contested_by,'review_updated',case when new.status='upheld' then 'Contestation retenue' else 'Contestation rejetée' end,
   left('Votre contestation de l’avis du dossier '||ref||case when new.status='upheld' then ' est retenue : l’avis est masqué.' when hidden then ' est rejetée.' else ' est rejetée : l’avis reste publié.' end
    ||case when new.decision_note<>'' then ' Décision de la plateforme : '||new.decision_note else '' end,600),
   'contestation:'||new.id||':'||new.status,job,null,null,new.decided_by,jsonb_build_object('subject','contestation_decided','decision',new.status,'reference',ref,'review_id',new.review_id,'contestation_id',new.id));
 end if;
 return new;
end; $$;
revoke all on function public.notify_review_contestation() from public,anon,authenticated,service_role;

-- 2, 4, 7 and 8. Local changes to longer functions, each applied exactly once to its current body.
do $$
declare patch record; definition text; patched text;
begin
 for patch in select * from (values
  -- The closure is announced to the requesters before its reason is written in the thread.
  ('public.admin_close_intervention(uuid,text)',
   ' -- Operator reason is shared with participants and immutable in the message history.
 insert into public.messages(intervention_id,author_id,body) values(p_id,auth.uid(),''Clôture par l’administration : ''||trim(p_reason));
','
'),
  ('public.admin_close_intervention(uuid,text)',
   ' return job;
',' -- Operator reason is shared with participants and immutable in the message history.
 insert into public.messages(intervention_id,author_id,body) values(p_id,auth.uid(),''Clôture par l’administration : ''||trim(p_reason));
 return job;
'),
  ('public.reassign_intervention_before_active_work_guard(uuid,uuid,text)',
   ' previous=job.artisan_id;
',' previous=job.artisan_id;
 if p_artisan_id is not distinct from previous then
  raise exception using message=case when previous is null then ''Dossier already waiting'' else ''Artisan already assigned'' end,errcode=''P0001'';
 end if;
'),
  ('public.provider_team_mission(uuid,uuid)',
   '''access_details'',(select l.access_details','''access_details'',(select case when member_role<>''technician'' or mine then l.access_details end'),
  ('public.read_warranty_corrective_intervention(uuid)',
   'where i.client_id = source.client_id','where (original.site_id is not null or i.client_id = source.client_id)'),
  ('public.link_warranty_corrective_intervention(uuid,uuid)',
   'if corrective.client_id <> source.client_id','if (original.site_id is null and corrective.client_id <> source.client_id)')
 ) v(signature,old_text,new_text) loop
  definition=pg_get_functiondef(patch.signature::regprocedure);
  patched=replace(definition,patch.old_text,patch.new_text);
  if length(definition)-length(replace(definition,patch.old_text,''))<>length(patch.old_text) then
   raise exception 'Notification review patch of % does not match exactly once',patch.signature using errcode='P0001';
  end if;
  execute patched;
 end loop;
end $$;

commit;
