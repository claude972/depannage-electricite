-- The payment mode (test or real) is now recorded once, by the guided setup script, as postgres.
--  * saved cards: checkout_control.live_mode stayed NULL for ever, so a saved card was never offered;
--  * test -> real: artisan payout accounts and unpaid Checkouts created with the test key are unknown
--    to the real key. They kept the artisan (and the payer) blocked; the switch now releases them.
-- No role of the application can change the mode: only the script, on the server.
begin;

-- Read by the script (before asking for a confirmation) and by the operations status screen.
create function public.stripe_operations_state() returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object(
  'live_mode',(select live_mode from saved_payment_private.checkout_control),
  'payout_accounts',(select count(*)::integer from public.profiles where stripe_account_id is not null),
  'unpaid_checkouts',(select count(*)::integer from public.platform_checkouts where status not in('expired','paid')),
  -- A payer went to the provider page more than 30 minutes ago and no confirmation was received.
  'waiting_checkouts',(select count(*)::integer from public.platform_checkouts
    where status in('open','awaiting_bank') and created_at<clock_timestamp()-interval '30 minutes'),
  'last_event_at',(select greatest((select max(created_at) from public.stripe_events),
    (select max(received_at) from public.stripe_financial_observations))));
$$;
revoke all on function public.stripe_operations_state() from public,anon,authenticated,service_role;
grant execute on function public.stripe_operations_state() to service_role;

-- p_reset must be true to change an already recorded mode while references of the other mode exist.
create function public.set_stripe_mode(p_live boolean,p_reset boolean default false) returns jsonb
language plpgsql security definer set search_path='' as $$
declare previous boolean; accounts integer=0; checkouts integer=0; sessions text[];
begin
 if p_live is null then raise invalid_parameter_value; end if;
 select live_mode into previous from saved_payment_private.checkout_control for update;
 if not found then raise exception 'Checkout control row missing' using errcode='P0001'; end if;
 if previous is not distinct from p_live then
  return jsonb_build_object('changed',false,'needs_reset',false,'live_mode',p_live,'payout_accounts_cleared',0,'checkouts_released',0);
 end if;
 if previous is not null then
  -- Same lock order as the payment writers: Checkout ledgers before profiles.
  lock table public.platform_checkouts in share row exclusive mode;
  select count(*) into checkouts from public.platform_checkouts where status not in('expired','paid');
  select count(*) into accounts from public.profiles where stripe_account_id is not null;
  if (checkouts>0 or accounts>0) and not coalesce(p_reset,false) then
   return jsonb_build_object('changed',false,'needs_reset',true,'live_mode',previous,'payout_accounts_cleared',accounts,'checkouts_released',checkouts);
  end if;
  select coalesce(array_agg(session_id) filter(where session_id is not null),'{}') into sessions
   from public.platform_checkouts where status not in('expired','paid');
  update public.payments set status='failed',failure_code='expired' where status<>'paid' and session_id=any(sessions);
  update public.platform_checkouts set status='expired' where status not in('expired','paid');
  update public.profiles set stripe_account_id=null where stripe_account_id is not null;
 end if;
 update saved_payment_private.checkout_control set live_mode=p_live;
 insert into public.platform_audit(actor_id,action,target_kind,target_id,details)
  values(null,'stripe_mode_changed','setting','stripe_mode',jsonb_build_object('previous_live',previous,'live',p_live,
   'payout_accounts_cleared',accounts,'checkouts_released',checkouts));
 return jsonb_build_object('changed',true,'needs_reset',false,'live_mode',p_live,'payout_accounts_cleared',accounts,'checkouts_released',checkouts);
end; $$;
revoke all on function public.set_stripe_mode(boolean,boolean) from public,anon,authenticated,service_role;

commit;
