-- Warranty and reviews (audit of 26 December 2026: donnees.8, p6.3, p6.4, p6.5, p6.o1).
--
--  - donnees.8: on a site dossier, whoever manages the site for the organisation may ask for the
--    warranty or leave the review (still one review per intervention), not the creating account
--    alone. A personal dossier is unchanged.
--  - p6.4: the administration is told of a new warranty request and of a contested review, and its
--    dashboard counts what waits.
--  - p6.o1, p6.5: the artisan is told of a warranty request on their intervention and of each
--    answer, of a new review, of the decision on their contestation and of a review published again.
--    One event, one notification: hiding a review after a contestation is announced by the decision.
--  - p6.3: the administration reads, for each warranty request, the dossier and its two parties.
--  - p6.5: the artisan reads the contestations of a dossier even when the review is hidden.
begin;

-- Latest version: 20261107144136. Only the ownership test changes.
create or replace function public.request_warranty(p_intervention_id uuid,p_description text)returns public.warranty_cases language plpgsql security definer set search_path=''as $$
declare result public.warranty_cases;
begin
 -- Serialize the admission decision with publication/withdrawal/activation.
 perform pg_advisory_xact_lock(hashtextextended('platform:warranty_policy',0));
 if not public.warranty_requests_enabled()then raise exception 'Commercial warranty terms not enabled'using errcode='P0001';end if;
 -- Existing eligibility is deliberately unchanged; this delta defines no new commercial duration.
 if not public.can_access_intervention(p_intervention_id)or not public.owns_intervention(p_intervention_id)or not exists(select 1 from public.interventions where id=p_intervention_id and status='paid'and completed_at is not null and completed_at+interval '1 year'>=now())then raise insufficient_privilege;end if;
 perform public.consume_action('warranty',5);
 insert into public.warranty_cases(intervention_id,client_id,description,terms_version)values(p_intervention_id,auth.uid(),trim(p_description),(public.read_public_warranty_terms()->>'version')::integer)returning *into result;
 insert into public.audit_log(actor_id,intervention_id,action)values(auth.uid(),p_intervention_id,'warranty_requested');
 return result;
end;$$;
revoke execute on function public.request_warranty(uuid,text) from public,anon;
grant execute on function public.request_warranty(uuid,text) to authenticated;

-- Latest version: 202610310003. Only the ownership test changes; reviews.intervention_id stays unique.
create or replace function public.submit_review(p_intervention_id uuid,p_rating integer,p_body text) returns public.reviews language plpgsql security definer set search_path='' as $$
declare result public.reviews;
begin
 if not public.can_access_intervention(p_intervention_id) or not public.owns_intervention(p_intervention_id) or not exists(select 1 from public.interventions where id=p_intervention_id and status='paid') then raise insufficient_privilege; end if;
 insert into public.reviews(intervention_id,author_id,rating,body) values(p_intervention_id,auth.uid(),p_rating,trim(p_body)) returning * into result;
 return result;
end; $$;
revoke execute on function public.submit_review(uuid,integer,text) from public,anon;
grant execute on function public.submit_review(uuid,integer,text) to authenticated;

-- Accounts of the administration, and operators holding a scope, for an internal alert.
create function public.platform_alert_recipients(p_scope text default null) returns setof uuid
language sql stable security definer set search_path='' as $$
 select p.id from public.profiles p where p.role='admin'
 union
 select g.user_id from public.platform_operator_grants g where p_scope is not null and g.scope=p_scope and g.status='active';
$$;
revoke all on function public.platform_alert_recipients(text) from public,anon,authenticated,service_role;

create function public.notify_warranty_requested() returns trigger language plpgsql security definer set search_path='' as $$
declare ref text=public.intervention_reference(new.intervention_id); target uuid; artisan uuid; payload jsonb;
begin
 payload=jsonb_build_object('subject','warranty_requested','reference',ref,'case_id',new.id);
 for target in select r from public.platform_alert_recipients() r order by r loop
  perform public.notify(target,'warranty_updated','Nouvelle demande de garantie','Une demande de garantie a été déposée pour le dossier '||ref||'. Elle attend une réponse.',
   'warranty:'||new.id||':requested',new.intervention_id,null,null,auth.uid(),payload);
 end loop;
 select i.artisan_id into artisan from public.interventions i where i.id=new.intervention_id;
 perform public.notify(artisan,'warranty_updated','Demande de garantie sur votre intervention','Une demande de garantie a été déposée pour le dossier '||ref||'. La plateforme l’examine ; vous serez prévenu de sa réponse.',
  'warranty:'||new.id||':requested',new.intervention_id,null,null,auth.uid(),payload);
 return new;
end; $$;
revoke all on function public.notify_warranty_requested() from public,anon,authenticated,service_role;
create trigger warranty_requested after insert on public.warranty_cases
 for each row execute function public.notify_warranty_requested();

-- Latest version: 20261224200200. The answer goes to every requester of the dossier and to the artisan.
create or replace function public.notify_warranty_updated() returns trigger
language plpgsql security definer set search_path = '' as $$
declare ref text=public.intervention_reference(new.intervention_id); state text; artisan uuid;
begin
  state=case new.status when 'reviewing' then 'en cours d’examen' when 'resolved' then 'traitée' else 'refusée' end;
  perform public.notify_requesters(new.intervention_id, 'warranty_updated', 'Réponse à votre demande de garantie',
    'Votre demande de garantie pour le dossier ' || ref || ' est ' || state || '. La réponse est affichée dans le dossier.',
    'warranty:' || new.id || ':' || new.updated_at, new.intervention_id, null, null, auth.uid(),
    jsonb_build_object('status', new.status));
  select i.artisan_id into artisan from public.interventions i where i.id=new.intervention_id;
  perform public.notify(artisan, 'warranty_updated', 'Réponse à une demande de garantie',
    'La demande de garantie du dossier ' || ref || ' est ' || state || '.',
    'warranty:' || new.id || ':' || new.updated_at, new.intervention_id, null, null, auth.uid(),
    jsonb_build_object('subject','warranty_answered','status', new.status,'reference',ref,'case_id',new.id));
  return new;
end; $$;
revoke all on function public.notify_warranty_updated() from public, anon, authenticated, service_role;

create function public.notify_review_received() returns trigger language plpgsql security definer set search_path='' as $$
declare ref text=public.intervention_reference(new.intervention_id); artisan uuid;
begin
 select i.artisan_id into artisan from public.interventions i where i.id=new.intervention_id;
 perform public.notify(artisan,'review_updated','Nouvel avis client','Un avis ('||new.rating||' sur 5) a été déposé pour le dossier '||ref||'.',
  'review:'||new.id||':received',new.intervention_id,null,null,new.author_id,jsonb_build_object('subject','review_received','reference',ref,'review_id',new.id,'rating',new.rating));
 return new;
end; $$;
revoke all on function public.notify_review_received() from public,anon,authenticated,service_role;
create trigger review_received after insert on public.reviews
 for each row execute function public.notify_review_received();

-- A contestation is opened (alert to the moderators) or decided (answer to the artisan).
create function public.notify_review_contestation() returns trigger language plpgsql security definer set search_path='' as $$
declare job uuid; ref text; target uuid;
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
  perform public.notify(new.contested_by,'review_updated',case when new.status='upheld' then 'Contestation retenue' else 'Contestation rejetée' end,
   left('Votre contestation de l’avis du dossier '||ref||case when new.status='upheld' then ' est retenue : l’avis est masqué.' else ' est rejetée : l’avis reste publié.' end
    ||case when new.decision_note<>'' then ' Décision de la plateforme : '||new.decision_note else '' end,600),
   'contestation:'||new.id||':'||new.status,job,null,null,new.decided_by,jsonb_build_object('subject','contestation_decided','decision',new.status,'reference',ref,'review_id',new.review_id,'contestation_id',new.id));
 end if;
 return new;
end; $$;
revoke all on function public.notify_review_contestation() from public,anon,authenticated,service_role;
create trigger review_contestation_notification after insert or update on public.platform_review_contestations
 for each row execute function public.notify_review_contestation();

-- A hidden review is published again: the artisan who read « masqué » is told.
create function public.notify_review_restored() returns trigger language plpgsql security definer set search_path='' as $$
declare job uuid; artisan uuid; ref text;
begin
 select r.intervention_id,i.artisan_id into job,artisan from public.reviews r join public.interventions i on i.id=r.intervention_id where r.id=new.review_id;
 ref=public.intervention_reference(job);
 perform public.notify(artisan,'review_updated','Avis de nouveau publié','L’avis du dossier '||ref||', qui avait été masqué, est de nouveau publié par la plateforme.',
  'review:'||new.review_id||':restored:'||new.version,job,null,null,new.updated_by,jsonb_build_object('subject','review_restored','reference',ref,'review_id',new.review_id));
 return new;
end; $$;
revoke all on function public.notify_review_restored() from public,anon,authenticated,service_role;
create trigger review_restored_notification after update of state on public.platform_review_moderation
 for each row when (old.state='hidden' and new.state='visible') execute function public.notify_review_restored();

-- p6.5 — what the artisan may read about the review of one of their dossiers, hidden or not: the
-- state of the review (its text only while it is published) and their own contestations.
create function public.artisan_review_follow_up(p_intervention_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare review public.reviews; moderation public.platform_review_moderation; hidden boolean;
begin
 if auth.uid() is null or not exists(select 1 from public.interventions i where i.id=p_intervention_id and i.artisan_id=auth.uid()) then raise insufficient_privilege; end if;
 select * into review from public.reviews where intervention_id=p_intervention_id;
 if not found then return jsonb_build_object('review',null,'contestations','[]'::jsonb); end if;
 select * into moderation from public.platform_review_moderation where review_id=review.id;
 hidden=coalesce(moderation.state='hidden',false);
 return jsonb_build_object(
  'review',jsonb_build_object('id',review.id,'hidden',hidden,'created_at',review.created_at,
   'rating',case when hidden then null else review.rating end,'body',case when hidden then null else review.body end,
   -- Set when a review that had been hidden is published again.
   'restored_at',case when moderation.review_id is not null and not hidden then moderation.updated_at end),
  'contestations',(select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'status',c.status,'reason',c.reason,'created_at',c.created_at,'decided_at',c.decided_at,'decision_note',c.decision_note) order by c.created_at desc,c.id desc),'[]'::jsonb)
   from (select * from public.platform_review_contestations where review_id=review.id and contested_by=auth.uid() order by created_at desc,id desc limit 50) c));
end; $$;
revoke all on function public.artisan_review_follow_up(uuid) from public,anon,authenticated,service_role;
grant execute on function public.artisan_review_follow_up(uuid) to authenticated;

-- p6.3 — dossier and parties of warranty requests, for the administration's list. Anyone else
-- receives an empty list (the shared reading of warranty requests calls it for every reader).
create function public.admin_warranty_parties(p_case_ids uuid[]) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if p_case_ids is null or cardinality(p_case_ids)>200 then raise invalid_parameter_value; end if;
 if not public.is_admin() then return '[]'::jsonb; end if;
 return (select coalesce(jsonb_agg(jsonb_build_object('case_id',w.id,'intervention_id',i.id,'reference',public.intervention_reference(i.id),
   'client_id',i.client_id,'client_name',c.full_name,'requested_by_name',r.full_name,'artisan_id',i.artisan_id,'artisan_name',a.full_name) order by w.id),'[]'::jsonb)
  from public.warranty_cases w join public.interventions i on i.id=w.intervention_id
  left join public.profiles c on c.id=i.client_id left join public.profiles r on r.id=w.client_id left join public.profiles a on a.id=i.artisan_id
  where w.id=any(p_case_ids));
end; $$;
revoke all on function public.admin_warranty_parties(uuid[]) from public,anon,authenticated,service_role;
grant execute on function public.admin_warranty_parties(uuid[]) to authenticated;

-- p6.4 — the dashboard counts what waits for the administration. Latest version: 20261107222011.
create or replace function public.admin_dashboard_snapshot()returns jsonb language plpgsql stable security invoker set search_path=''as $$
begin
 if not public.is_admin()then raise insufficient_privilege;end if;
 return(with active as(
  select id,artisan_id,category,city,urgency,status,created_at from public.interventions
  where status not in('paid','cancelled') order by created_at desc,id limit 6
 ),pending as(
  select p.id,p.full_name,a.company_name,a.application_status,p.created_at as account_created_at
  from public.profiles p join public.artisan_profiles a on a.user_id=p.id
  where p.role='artisan'and a.application_status='submitted'order by p.created_at desc,p.id limit 6
 )select jsonb_build_object(
  'counts',jsonb_build_object('interventions',(select count(*)from public.interventions),
    'active_interventions',(select count(*)from public.interventions where status not in('paid','cancelled')),
    'pending_applications',(select count(*)from public.artisan_profiles where application_status='submitted'),
    'open_warranties',(select count(*)from public.warranty_cases where status='submitted'),
    'open_contestations',(select count(*)from public.platform_review_contestations where status='open')),
  'active',coalesce((select jsonb_agg(to_jsonb(a)order by a.created_at desc,a.id)from active a),'[]'::jsonb),
  'pending',coalesce((select jsonb_agg(to_jsonb(p)order by p.account_created_at desc,p.id)from pending p),'[]'::jsonb),
  'limit',6,'captured_at',statement_timestamp()));
end;$$;
revoke all on function public.admin_dashboard_snapshot()from public,anon,authenticated,service_role;
grant execute on function public.admin_dashboard_snapshot()to authenticated;

commit;
