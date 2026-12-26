-- Card hold: only the customer could trigger the capture, with no reminder and no fallback.
--  * the customer is told when the intervention is finished, and once more a day later;
--  * Finance sees the finished dossiers whose hold is still not settled;
--  * Finance may capture a hold (finance_write + second factor), when the server setting allows it.
-- The capture itself still runs through the existing settlement ledger, as the dossier's customer:
-- same amount rules, same single capture, same transfer. Nothing here captures on a schedule.
begin;

-- Finished card-hold dossiers that are not settled yet (no paid payment, no paid settlement).
create function public.pending_hold_settlements() returns table(intervention_id uuid,client_id uuid,completed_at timestamptz,authorized_at timestamptz,settlement_status text)
language sql stable security definer set search_path='' as $$
 select i.id,i.client_id,i.completed_at,b.authorization_checked_at,s.status
 from public.interventions i
 join public.phone_booking_requests b on b.intervention_id=i.id and b.actor_id=i.client_id and b.method='card_hold'
 left join public.guest_settlements s on s.intervention_id=i.id
 where i.status='completed' and i.completed_at is not null and coalesce(s.status,'')<>'paid'
  and not exists(select 1 from public.payments p join public.quotes q on q.id=p.quote_id where q.intervention_id=i.id and p.status='paid')
$$;
revoke all on function public.pending_hold_settlements() from public,anon,authenticated,service_role;

-- In-app notices only (existing kind): one when the intervention is finished, one a day later.
create function public.emit_hold_settlement_reminders(p_limit integer default 100) returns integer
language plpgsql security definer set search_path='' as $$
declare r record; before_ bigint; n integer=0;
begin
 if p_limit is null or p_limit<1 or p_limit>500 then raise invalid_parameter_value; end if;
 for r in select * from public.pending_hold_settlements() h
  where not exists(select 1 from public.notifications x where x.recipient_id=h.client_id and x.dedupe_key=
   case when h.completed_at<clock_timestamp()-interval '1 day' then 'hold_settlement_reminder:' else 'hold_settlement_due:' end||h.intervention_id::text)
  order by h.completed_at limit p_limit
 loop
  select count(*) into before_ from public.notifications where recipient_id=r.client_id;
  if r.completed_at<clock_timestamp()-interval '1 day' then
   perform public.notify(r.client_id,'payment_reminder','Rappel : votre règlement reste à valider',
    'Votre dépannage est terminé depuis hier. Ouvrez votre dossier sur le site pour valider le règlement par carte.',
    'hold_settlement_reminder:'||r.intervention_id::text,r.intervention_id,null,null,null,jsonb_build_object('reason','hold_settlement_reminder'));
  else
   perform public.notify(r.client_id,'payment_reminder','Votre dépannage est terminé : validez le règlement',
    'Ouvrez votre dossier sur le site pour valider le règlement par carte. Tant que vous ne l’avez pas validé, rien n’est débité.',
    'hold_settlement_due:'||r.intervention_id::text,r.intervention_id,null,null,null,jsonb_build_object('reason','hold_settlement_due'));
  end if;
  if (select count(*) from public.notifications where recipient_id=r.client_id)>before_ then n=n+1; end if;
 end loop;
 return n;
end; $$;
revoke all on function public.emit_hold_settlement_reminders(integer) from public,anon,authenticated,service_role;
grant execute on function public.emit_hold_settlement_reminders(integer) to service_role;

-- The first notice leaves as soon as the intervention is finished, without waiting for the scheduler.
create function public.hold_settlement_due_notice() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if exists(select 1 from public.phone_booking_requests b where b.intervention_id=new.id and b.actor_id=new.client_id and b.method='card_hold') then
  perform public.notify(new.client_id,'payment_reminder','Votre dépannage est terminé : validez le règlement',
   'Ouvrez votre dossier sur le site pour valider le règlement par carte. Tant que vous ne l’avez pas validé, rien n’est débité.',
   'hold_settlement_due:'||new.id::text,new.id,null,null,null,jsonb_build_object('reason','hold_settlement_due'));
 end if;
 return null;
end; $$;
revoke all on function public.hold_settlement_due_notice() from public,anon,authenticated,service_role;
create trigger hold_settlement_due_notice after update of status on public.interventions
 for each row when (new.status='completed' and old.status is distinct from 'completed') execute function public.hold_settlement_due_notice();

create function public.finance_pending_hold_settlements() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if not public.has_platform_scope('finance_read') then raise insufficient_privilege; end if;
 return coalesce((select jsonb_agg(jsonb_build_object('intervention_id',h.intervention_id,'completed_at',h.completed_at,
  'authorized_at',h.authorized_at,'settlement_status',h.settlement_status) order by h.authorized_at nulls last,h.completed_at)
  from (select * from public.pending_hold_settlements() order by authorized_at nulls last,completed_at limit 100) h),'[]'::jsonb);
end; $$;
revoke all on function public.finance_pending_hold_settlements() from public,anon,authenticated,service_role;
grant execute on function public.finance_pending_hold_settlements() to authenticated;

-- Authorizes one capture by Finance: scope, second factor, rate limit, audit. Returns the dossier's
-- customer, under whose identity the existing ledger runs. The server checks its own setting first.
create function public.authorize_finance_hold_capture(p_intervention_id uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare h record;
begin
 if not public.has_platform_scope('finance_write') then raise insufficient_privilege; end if;
 perform public.require_platform_mfa();
 if p_intervention_id is null then raise invalid_parameter_value; end if;
 select * into h from public.pending_hold_settlements() where intervention_id=p_intervention_id;
 if not found then raise exception 'Hold settlement is not pending' using errcode='P0001'; end if;
 perform public.consume_action('finance_hold_capture',10);
 insert into public.platform_audit(actor_id,action,target_kind,target_id,details)
  values(auth.uid(),'finance_hold_capture_requested','reconciliation',p_intervention_id::text,jsonb_build_object('completed_at',h.completed_at));
 return h.client_id;
end; $$;
revoke all on function public.authorize_finance_hold_capture(uuid) from public,anon,authenticated,service_role;
grant execute on function public.authorize_finance_hold_capture(uuid) to authenticated;

-- Service variant of begin_guest_settlement: the existing function runs exactly as the dossier's
-- customer (ownership, snapshot, readiness, quota); the caller's claims are restored whatever happens.
create function public.begin_guest_settlement_for(p_intervention_id uuid,p_actor uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare result uuid;
 old_sub text=current_setting('request.jwt.claim.sub',true); old_claims text=current_setting('request.jwt.claims',true);
begin
 if p_intervention_id is null or p_actor is null then raise invalid_parameter_value; end if;
 if not exists(select 1 from public.interventions where id=p_intervention_id and client_id=p_actor) then raise no_data_found; end if;
 perform set_config('request.jwt.claim.sub',p_actor::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',p_actor,'role','authenticated')::text,true);
 result=public.begin_guest_settlement(p_intervention_id);
 perform set_config('request.jwt.claim.sub',coalesce(old_sub,''),true);
 perform set_config('request.jwt.claims',coalesce(old_claims,''),true);
 return result;
exception when others then
 perform set_config('request.jwt.claim.sub',coalesce(old_sub,''),true);
 perform set_config('request.jwt.claims',coalesce(old_claims,''),true);
 raise;
end; $$;
revoke all on function public.begin_guest_settlement_for(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.begin_guest_settlement_for(uuid,uuid) to service_role;

-- The day-after reminder needs the application scheduler. Defined INACTIVE like the neighbouring
-- jobs: activation is a separate server step, not part of this migration.
do $$
declare name_ constant text='depannage_hold_settlement_reminders_v1';command_ constant text='select public.emit_hold_settlement_reminders(100);';
begin
 if to_regclass('cron.job') is null or to_regprocedure('cron.schedule_in_database(text,text,text,text,text,boolean)') is null then
  raise exception 'Hold settlement reminders require the application pg_cron scheduler' using errcode='P0001'; end if;
 if not exists(select 1 from cron.job where jobname=name_) then
  perform cron.schedule_in_database(name_,'*/15 * * * *',command_,current_database(),active:=false);
 end if;
end; $$;

commit;
