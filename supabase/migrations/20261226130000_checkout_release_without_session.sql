-- A Checkout ledger that never received a provider session (recipient account not ready, provider
-- outage at the click) stayed "preparing", then "needs_review", for ever: the unique index kept the
-- quote unpayable and the freeze triggers kept the dossier, its amendments and the artisan account
-- locked. The Checkout address is only returned to the payer after the session is bound, and a
-- session created at the provider expires 24 hours after the ledger: past 24 h 30 without a bound
-- session, nothing can be paid on it any more, so the trusted server may release it as expired.
begin;

create or replace function public.reconcile_platform_checkout(p_id uuid,p_actor uuid,p_session text,p_state text) returns void
language plpgsql security definer set search_path='' as $$
declare l public.platform_checkouts; job uuid;
begin
 select intervention_id into job from public.platform_checkouts where id=p_id and actor_id=p_actor;
 if not found then raise no_data_found; end if;
 perform public.lock_intervention_organization(job);perform 1 from public.interventions where id=job for update;
 select * into l from public.platform_checkouts where id=p_id and actor_id=p_actor for update;
 if l.status='paid' then return; end if;
 if p_state='needs_review' then
  if p_session is distinct from l.session_id then raise insufficient_privilege; end if;
  update public.platform_checkouts set status='needs_review' where id=l.id;
 elsif p_state in ('expired','awaiting_bank') and p_session is not null and p_session=l.session_id and l.status in ('open','awaiting_bank') then
  if p_state='expired' then
   update public.payments set status='failed',failure_code='expired' where quote_id=l.quote_id and session_id=p_session and status<>'paid';
  end if;
  update public.platform_checkouts set status=p_state where id=l.id;
 elsif p_state='expired' and p_session is null and l.session_id is null and l.status in ('preparing','needs_review')
  and l.created_at<clock_timestamp()-interval '24 hours 30 minutes' then
  -- No session was ever bound: no payments row belongs to this ledger.
  update public.platform_checkouts set status='expired' where id=l.id;
 else raise insufficient_privilege; end if;
end; $$;
revoke all on function public.reconcile_platform_checkout(uuid,uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.reconcile_platform_checkout(uuid,uuid,text,text) to service_role;

-- The payer was refused because the artisan cannot receive transfers yet: tell the artisan once per
-- dossier. Called by the trusted server only, after the same refusal was computed for the payer.
-- Reuses an existing notification kind: the title and body carry the meaning.
create function public.notify_recipient_account_required(p_quote uuid) returns boolean
language plpgsql security definer set search_path='' as $$
declare q public.quotes; j public.interventions; known integer;
begin
 select * into q from public.quotes where id=p_quote;
 if not found then raise no_data_found; end if;
 select * into j from public.interventions where id=q.intervention_id;
 if not found or q.status<>'accepted' or j.status<>'completed' or j.artisan_id is null or q.artisan_id is distinct from j.artisan_id then return false; end if;
 select count(*) into known from public.notifications where recipient_id=j.artisan_id and dedupe_key='payout_account_required:'||j.id::text;
 if known>0 then return false; end if;
 perform public.notify(j.artisan_id,'payment_reminder','Un client attend de pouvoir vous régler',
  'Votre intervention est terminée, mais votre compte de versement n’est pas encore actif : le client ne peut pas payer. Ouvrez votre profil, puis « Configurer mes règlements », pour le terminer.',
  'payout_account_required:'||j.id::text,j.id,null,null,null,jsonb_build_object('reason','payout_account_required'));
 return exists(select 1 from public.notifications where recipient_id=j.artisan_id and dedupe_key='payout_account_required:'||j.id::text);
end; $$;
revoke all on function public.notify_recipient_account_required(uuid) from public,anon,authenticated,service_role;
grant execute on function public.notify_recipient_account_required(uuid) to service_role;

commit;
