-- Provider teams (audit of 26 December 2026: p4.3, p4.o1) and two notification kinds used by this
-- migration and the next one.
--
--  - p4.3: an invited person who already has an account, and a technician to whom a mission is
--    assigned or from whom it is withdrawn, are told in the application. These notifications carry
--    no dossier link (a technician cannot open the dossier itself): team and mission are in the
--    payload, and never a price.
--  - p4.o1: the assigned technician reads the access details given with the request and the phone
--    of the mission holder. The client's phone is given to the assigned technician only, and only
--    while the mission is under way; never to another member through this reading.
begin;

alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in ('mission_assigned','mission_received','mission_reassigned','quote_received','quote_rejected','quote_accepted','work_started','work_completed','payment_confirmed','mission_cancelled','appointment_saved','message_received','account_approved','account_suspended','approval_requested','approval_decided','support_replied','support_status_changed','member_joined','membership_removed','appointment_reminder','credential_reminder','compliance_reminder','payment_reminder','mission_offered','warranty_updated','team_updated','review_updated'));

-- The preferences command lists the kinds a user may mute: the two new kinds join the list.
do $$
declare f oid; definition text; patched text;
begin
 select p.oid into strict f from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='save_notification_preferences';
 definition=pg_get_functiondef(f);
 patched=replace(definition,'''mission_offered'',''warranty_updated'')','''mission_offered'',''warranty_updated'',''team_updated'',''review_updated'')');
 if patched=definition then raise exception 'Notification kinds list not found in save_notification_preferences' using errcode='P0001'; end if;
 execute patched;
end $$;

create function public.notify_team_invitation() returns trigger language plpgsql security definer set search_path='' as $$
declare target uuid; team_name text;
begin
 select u.id into target from auth.users u where u.email_confirmed_at is not null and lower(btrim(u.email))=new.email order by u.id limit 1;
 if target is null then return new; end if;
 select name into team_name from public.provider_teams where id=new.team_id;
 perform public.notify(target,'team_updated','Invitation à rejoindre une équipe',
  'L’équipe « '||team_name||' » vous invite comme '||case new.role when 'coordinator' then 'coordinateur' else 'technicien' end||'. Vous pouvez accepter ou refuser depuis votre espace.',
  'team-invitation:'||new.id,null,null,null,auth.uid(),jsonb_build_object('subject','team_invitation','team_id',new.team_id,'invitation_id',new.id));
 return new;
end; $$;
revoke all on function public.notify_team_invitation() from public,anon,authenticated,service_role;
create trigger provider_team_invitation_notification after insert on public.provider_team_invitations
 for each row when (new.status='pending') execute function public.notify_team_invitation();

create function public.notify_team_assignment() returns trigger language plpgsql security definer set search_path='' as $$
declare j public.interventions; ref text; payload jsonb; previous uuid;
begin
 if tg_op='UPDATE' then previous=old.technician_id; end if;
 if new.technician_id is not distinct from previous then return new; end if;
 select * into j from public.interventions where id=new.intervention_id;
 ref=public.intervention_reference(new.intervention_id);
 payload=jsonb_build_object('team_id',new.team_id,'intervention_id',new.intervention_id,'reference',ref);
 if previous is not null then
  perform public.notify(previous,'team_updated','Mission retirée','La mission '||ref||' ne vous est plus affectée.',
   'team-assignment:'||new.intervention_id||':'||new.version||':removed',null,null,null,auth.uid(),payload||jsonb_build_object('subject','team_unassigned'));
 end if;
 if new.technician_id is not null then
  perform public.notify(new.technician_id,'team_updated','Mission affectée',
   case j.category when 'outage' then 'Coupure de courant' when 'panel' then 'Tableau électrique'
    when 'socket' then 'Prise ou interrupteur' when 'lighting' then 'Éclairage' else 'Recherche de panne' end
   ||' à '||j.city||' : la mission '||ref||' vous est affectée. Ouvrez-la depuis votre équipe pour en accuser réception.',
   'team-assignment:'||new.intervention_id||':'||new.version||':assigned',null,null,null,auth.uid(),payload||jsonb_build_object('subject','team_assigned'));
 end if;
 return new;
end; $$;
revoke all on function public.notify_team_assignment() from public,anon,authenticated,service_role;
create trigger provider_team_assignment_notification after insert or update on public.provider_team_assignments
 for each row execute function public.notify_team_assignment();

-- Latest version: 20261107172635. Added: access_details, holder (name and phone of the mission
-- holder) and, for the assigned technician while the mission is under way, client_phone.
create or replace function public.provider_team_mission(p_team_id uuid,p_intervention_id uuid)returns jsonb language plpgsql stable security definer set search_path=''as $$
declare t public.provider_teams;j public.interventions;a public.provider_team_assignments;member_role text;mine boolean;
begin
 if auth.uid()is null then raise insufficient_privilege;end if;
 member_role=public.provider_team_role(p_team_id);if member_role is null then raise no_data_found;end if;
 select *into t from public.provider_teams where id=p_team_id;
 if not public.provider_team_active(t.owner_id)then raise insufficient_privilege;end if;
 select *into j from public.interventions where id=p_intervention_id and artisan_id=t.owner_id and status not in('requested','cancelled');if not found then raise no_data_found;end if;
 select *into a from public.provider_team_assignments where intervention_id=j.id and team_id=t.id;
 if member_role='technician'and(a.technician_id is distinct from auth.uid()or a.state='unassigned')then raise no_data_found;end if;
 -- The technician currently in charge: assignment not finished, dossier not finished.
 mine=coalesce(member_role='technician'and a.technician_id=auth.uid()and a.state in('assigned','acknowledged')and j.status in('assigned','quoted','accepted','in_progress'),false);
 return jsonb_build_object('team_id',t.id,'intervention',jsonb_build_object('id',j.id,'category',j.category,'status',j.status,'description',j.description,'address',j.address,'postal_code',j.postal_code,'city',j.city,
  'access_details',(select l.access_details from public.phone_booking_requests b join public.booking_locations l on l.actor_id=b.actor_id and l.request_id=b.request_id
   where b.intervention_id=j.id and b.actor_id=j.client_id and b.status='confirmed')),
 'holder',(select jsonb_build_object('full_name',p.full_name,'phone',p.phone)from public.profiles p where p.id=t.owner_id),
 'client_phone',case when mine then(select p.phone from public.profiles p where p.id=j.client_id)else null end,
 'appointment',(select jsonb_build_object('starts_at',starts_at,'ends_at',ends_at)from public.intervention_appointments where intervention_id=j.id),
 'assignment',case when a.intervention_id is not null then jsonb_build_object('version',a.version,'technician_id',a.technician_id,'state',a.state,'note',a.note,'updated_at',a.updated_at)else null end,
 'permissions',jsonb_build_object('can_assign',member_role in('owner','coordinator')and j.status in('assigned','quoted','accepted','in_progress'),'can_acknowledge',member_role='technician'and a.technician_id=auth.uid()and a.state='assigned','can_complete',member_role='technician'and a.technician_id=auth.uid()and a.state='acknowledged'and j.status in('in_progress','completed')));
end;$$;
revoke all on function public.provider_team_mission(uuid,uuid)from public,anon,authenticated,service_role;
grant execute on function public.provider_team_mission(uuid,uuid)to authenticated;

commit;
