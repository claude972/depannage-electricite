-- Two events nobody was told about: a new request an artisan can take, and the answer to a warranty
-- request. Same recipients rules as the rest of public.notify (preferences, dedupe, no self-notice).
begin;

alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in ('mission_assigned','mission_received','mission_reassigned','quote_received','quote_rejected','quote_accepted','work_started','work_completed','payment_confirmed','mission_cancelled','appointment_saved','message_received','account_approved','account_suspended','approval_requested','approval_decided','support_replied','support_status_changed','member_joined','membership_removed','appointment_reminder','credential_reminder','compliance_reminder','payment_reminder','mission_offered','warranty_updated'));

CREATE OR REPLACE FUNCTION public.save_notification_preferences(p_muted_kinds text[], p_email boolean, p_sms boolean, p_push boolean, p_expected_version integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare prefs public.notification_preferences; current_version integer; kinds text[];
begin
 if auth.uid() is null then raise insufficient_privilege; end if;
 if p_muted_kinds is null or p_email is null or p_sms is null or p_push is null or p_expected_version is null or p_expected_version<0 or cardinality(p_muted_kinds)>30 then raise invalid_parameter_value; end if;
 select coalesce(array_agg(distinct k order by k),'{}') into kinds from unnest(p_muted_kinds) k;
 if exists(select 1 from unnest(kinds) k where k is null or k not in ('mission_assigned','mission_received','mission_reassigned','quote_received','quote_rejected','quote_accepted','work_started','work_completed','payment_confirmed','mission_cancelled','appointment_saved','message_received','account_approved','account_suspended','approval_requested','approval_decided','support_replied','support_status_changed','member_joined','membership_removed','appointment_reminder','credential_reminder','compliance_reminder','payment_reminder','mission_offered','warranty_updated')) then raise invalid_parameter_value; end if;
 -- Serialize the caller's saves BEFORE the read: a first save has no row to lock, so two concurrent
 -- "expected_version 0" writers would otherwise both see "absent". This lock is the only lock of
 -- this function (no table row lock precedes it), so it cannot take part in a cycle.
 perform pg_advisory_xact_lock(hashtext('notification_preferences'),hashtext(auth.uid()::text));
 select * into prefs from public.notification_preferences where user_id=auth.uid() for update;
 current_version=coalesce(prefs.version,0);
 if current_version<>p_expected_version or current_version=2147483647 then raise exception 'Preferences revision changed' using errcode='P0001'; end if;
 perform public.consume_action('notifications',60);
 -- Compare-and-set on the version as a second barrier: the update applies only to the revision read.
 insert into public.notification_preferences(user_id,muted_kinds,email_enabled,sms_enabled,push_enabled,version)
 values(auth.uid(),kinds,p_email,p_sms,p_push,current_version+1)
 on conflict(user_id) do update set muted_kinds=excluded.muted_kinds,email_enabled=excluded.email_enabled,sms_enabled=excluded.sms_enabled,push_enabled=excluded.push_enabled,version=excluded.version,updated_at=now()
 where public.notification_preferences.version=p_expected_version
 returning * into prefs;
 if prefs.user_id is null then raise exception 'Preferences revision changed' using errcode='P0001'; end if;
 return jsonb_build_object('preferences',to_jsonb(prefs));
end; $function$;

-- The offer is anonymized for the artisan: only its category, city and urgency are named, and the
-- dossier id stays in the payload (the dossier itself is not readable before acceptance).
create function public.notify_mission_offered() returns trigger
language plpgsql security definer set search_path = '' as $$
declare target uuid;
begin
  for target in
    select a.user_id from public.artisan_profiles a
    where a.available and a.application_status = 'approved'
      and new.postal_code = any(a.postal_codes) and new.category = any(a.categories)
      and public.mission_eligible(new.id, a.user_id)
    order by a.user_id
  loop
    perform public.notify(target, 'mission_offered', 'Nouvelle demande disponible',
      case new.category when 'outage' then 'Coupure de courant' when 'panel' then 'Tableau électrique'
        when 'socket' then 'Prise ou interrupteur' when 'lighting' then 'Éclairage' else 'Recherche de panne' end
      || ' à ' || new.city || case when new.urgency = 'urgent' then ' (urgent)' else '' end
      || '. La mission revient au premier artisan qui l’accepte.',
      'offer:' || new.id, null, null, null, null, jsonb_build_object('offer_id', new.id));
  end loop;
  return new;
exception when others then
  -- The request itself must always be recorded, even if nobody could be told.
  raise warning 'Mission offer notification failed: %', sqlstate;
  return new;
end; $$;
revoke all on function public.notify_mission_offered() from public, anon, authenticated, service_role;
create trigger mission_offer_created after insert on public.interventions
  for each row when (new.status = 'requested' and new.artisan_id is null)
  execute function public.notify_mission_offered();
create trigger mission_offer_reopened after update of status, artisan_id on public.interventions
  for each row when (new.status = 'requested' and new.artisan_id is null and old.artisan_id is not null)
  execute function public.notify_mission_offered();

create function public.notify_warranty_updated() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.notify(new.client_id, 'warranty_updated', 'Réponse à votre demande de garantie',
    'Votre demande de garantie pour le dossier ' || public.intervention_reference(new.intervention_id) || ' est '
    || case new.status when 'reviewing' then 'en cours d’examen' when 'resolved' then 'traitée' else 'refusée' end
    || '. La réponse est affichée dans le dossier.',
    'warranty:' || new.id || ':' || new.updated_at, new.intervention_id, null, null, auth.uid(),
    jsonb_build_object('status', new.status));
  return new;
end; $$;
revoke all on function public.notify_warranty_updated() from public, anon, authenticated, service_role;
create trigger warranty_updated after update of status, resolution on public.warranty_cases
  for each row when (new.status <> 'submitted' and (new.status, new.resolution) is distinct from (old.status, old.resolution))
  execute function public.notify_warranty_updated();

commit;
