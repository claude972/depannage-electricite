-- Corrections found while reviewing the payment lot. Every function below is redefined from its
-- latest version; signatures and grants do not change.
begin;

-- The notice speaks of the payout account only: an artisan who is not approved (or suspended) is
-- refused for another reason and must not read that the payout account is the cause.
create or replace function public.notify_recipient_account_required(p_quote uuid) returns boolean
language plpgsql security definer set search_path='' as $$
declare q public.quotes; j public.interventions; known integer;
begin
 select * into q from public.quotes where id=p_quote;
 if not found then raise no_data_found; end if;
 select * into j from public.interventions where id=q.intervention_id;
 if not found or q.status<>'accepted' or j.status<>'completed' or j.artisan_id is null or q.artisan_id is distinct from j.artisan_id then return false; end if;
 if not exists(select 1 from public.profiles where id=j.artisan_id and role='artisan' and artisan_approved)
  or exists(select 1 from public.artisan_profiles where user_id=j.artisan_id and application_status<>'approved') then return false; end if;
 select count(*) into known from public.notifications where recipient_id=j.artisan_id and dedupe_key='payout_account_required:'||j.id::text;
 if known>0 then return false; end if;
 perform public.notify(j.artisan_id,'payment_reminder','Un client attend de pouvoir vous régler',
  'Votre intervention est terminée, mais votre compte de versement n’est pas encore actif : le client ne peut pas payer. Ouvrez votre profil, puis votre compte de versement, pour le terminer.',
  'payout_account_required:'||j.id::text,j.id,null,null,null,jsonb_build_object('reason','payout_account_required'));
 return exists(select 1 from public.notifications where recipient_id=j.artisan_id and dedupe_key='payout_account_required:'||j.id::text);
end; $$;

-- A hold freed by the platform left the booking "cancelling" for ever: the customer was not told, and
-- could not start another booking before cancelling this one by hand.
create or replace function public.begin_phone_booking_release(p_actor uuid,p_request_id uuid) returns text
language plpgsql security definer set search_path='' as $$
declare b public.phone_booking_requests;
begin
 if p_actor is null or p_request_id is null then raise invalid_parameter_value; end if;
 perform pg_advisory_xact_lock(hashtextextended('phone-booking:'||p_actor::text||':'||p_request_id::text,0));
 select * into b from public.phone_booking_requests where actor_id=p_actor and request_id=p_request_id for update;
 if not found then raise no_data_found; end if;
 if b.method<>'card_hold' then raise insufficient_privilege; end if;
 if b.intervention_id is not null then return 'confirmed'; end if;
 if b.status='cancelled' then return 'cancelled'; end if;
 if b.status<>'cancelling' then
  update public.phone_booking_requests set status='cancelling',updated_at=now() where actor_id=p_actor and request_id=p_request_id;
  perform public.notify(p_actor,'mission_cancelled','Votre demande n’a pas pu être créée',
   'L’empreinte sur votre carte est en cours d’annulation : rien ne sera débité. Vous pouvez refaire une demande.',
   'booking_not_created:'||p_request_id::text,null,null,null,null,jsonb_build_object('reason','booking_not_created'));
 end if;
 return 'cancelling';
end; $$;

-- Closes a released booking after the server has read, at the provider, that the authorization is
-- cancelled. Service twin of cancel_phone_booking, with the same proof.
create function public.complete_phone_booking_release(p_actor uuid,p_request_id uuid) returns text
language plpgsql security definer set search_path='' as $$
declare b public.phone_booking_requests;
begin
 if p_actor is null or p_request_id is null then raise invalid_parameter_value; end if;
 perform pg_advisory_xact_lock(hashtextextended('phone-booking:'||p_actor::text||':'||p_request_id::text,0));
 select * into b from public.phone_booking_requests where actor_id=p_actor and request_id=p_request_id for update;
 if not found then raise no_data_found; end if;
 if b.status='cancelled' then return 'cancelled'; end if;
 if b.method<>'card_hold' or b.intervention_id is not null or b.status<>'cancelling' or b.release_checked_at is null
  or b.release_checked_at<clock_timestamp()-interval '30 seconds' or b.release_checked_at>clock_timestamp()
  or coalesce(b.provider_state,'') not in('canceled','expired') then raise insufficient_privilege; end if;
 update public.phone_booking_requests set status='cancelled',updated_at=now() where actor_id=p_actor and request_id=p_request_id;
 return 'cancelled';
end; $$;
revoke all on function public.complete_phone_booking_release(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.complete_phone_booking_release(uuid,uuid) to service_role;

-- A renewed hold keeps its retired ledger: only the active one describes the dossier, otherwise the
-- same dossier was listed (and reminded) twice.
create or replace function public.pending_hold_settlements() returns table(intervention_id uuid,client_id uuid,completed_at timestamptz,authorized_at timestamptz,settlement_status text)
language sql stable security definer set search_path='' as $$
 select i.id,i.client_id,i.completed_at,b.authorization_checked_at,s.status
 from public.interventions i
 join public.phone_booking_requests b on b.intervention_id=i.id and b.actor_id=i.client_id and b.method='card_hold'
 left join public.guest_settlements s on s.intervention_id=i.id and s.retired_at is null
 where i.status='completed' and i.completed_at is not null and coalesce(s.status,'')<>'paid'
  and not exists(select 1 from public.payments p join public.quotes q on q.id=p.quote_id where q.intervention_id=i.id and p.status='paid')
$$;

-- Wording: "since yesterday" is false for an older dossier, and "nothing is debited until you
-- validate" would be false once Finance may capture. Each text now states a fact of the moment.
create or replace function public.emit_hold_settlement_reminders(p_limit integer default 100) returns integer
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
    'Votre dépannage est terminé. Ouvrez votre dossier sur le site pour valider le règlement par carte.',
    'hold_settlement_reminder:'||r.intervention_id::text,r.intervention_id,null,null,null,jsonb_build_object('reason','hold_settlement_reminder'));
  else
   perform public.notify(r.client_id,'payment_reminder','Votre dépannage est terminé : validez le règlement',
    'Ouvrez votre dossier sur le site pour valider le règlement par carte. Votre carte n’est pas encore débitée.',
    'hold_settlement_due:'||r.intervention_id::text,r.intervention_id,null,null,null,jsonb_build_object('reason','hold_settlement_due'));
  end if;
  if (select count(*) from public.notifications where recipient_id=r.client_id)>before_ then n=n+1; end if;
 end loop;
 return n;
end; $$;

create or replace function public.hold_settlement_due_notice() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if exists(select 1 from public.phone_booking_requests b where b.intervention_id=new.id and b.actor_id=new.client_id and b.method='card_hold') then
  perform public.notify(new.client_id,'payment_reminder','Votre dépannage est terminé : validez le règlement',
   'Ouvrez votre dossier sur le site pour valider le règlement par carte. Votre carte n’est pas encore débitée.',
   'hold_settlement_due:'||new.id::text,new.id,null,null,null,jsonb_build_object('reason','hold_settlement_due'));
 end if;
 return null;
end; $$;

-- From test to real, an unfinished test hold can never be read again with the real key: the customer
-- could neither finish nor cancel it, and no other booking was accepted. It is closed here (no real
-- money was ever blocked). A real hold is never closed this way.
create or replace function public.set_stripe_mode(p_live boolean,p_reset boolean default false) returns jsonb
language plpgsql security definer set search_path='' as $$
declare previous boolean; accounts integer=0; checkouts integer=0; holds integer=0; sessions text[];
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
  if not previous then
   update public.phone_booking_requests set status='cancelled',updated_at=now()
    where method='card_hold' and intervention_id is null and status<>'cancelled';
   get diagnostics holds=row_count;
  end if;
 end if;
 update saved_payment_private.checkout_control set live_mode=p_live;
 insert into public.platform_audit(actor_id,action,target_kind,target_id,details)
  values(null,'stripe_mode_changed','setting','stripe_mode',jsonb_build_object('previous_live',previous,'live',p_live,
   'payout_accounts_cleared',accounts,'checkouts_released',checkouts,'test_holds_closed',holds));
 return jsonb_build_object('changed',true,'needs_reset',false,'live_mode',p_live,'payout_accounts_cleared',accounts,'checkouts_released',checkouts);
end; $$;

commit;
