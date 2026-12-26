begin;
-- Only a transition to paid after installation can enter the queue. No backfill.
create schema artisan_fee_private;
revoke all on schema artisan_fee_private from public, anon, authenticated, service_role;
create table artisan_fee_private.queue (
  payment_id uuid primary key references public.payments(id) on delete cascade,
  live boolean not null,
  retry_at timestamptz not null default clock_timestamp(),
  proof jsonb,
  fee integer check (fee >= 0),
  charge_id text,
  transaction_id text,
  verified_at timestamptz,
  unique(live, charge_id), unique(live, transaction_id)
);
alter table artisan_fee_private.queue enable row level security;
revoke all on artisan_fee_private.queue from public, anon, authenticated, service_role;
create index artisan_fee_retry on artisan_fee_private.queue(retry_at, payment_id) where proof is null;

create function artisan_fee_private.enqueue() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if tg_op='UPDATE' and old.status='paid' then return new; end if;
  insert into artisan_fee_private.queue(payment_id, live)
    select new.id,live_mode from saved_payment_private.checkout_control where live_mode is not null
    on conflict(payment_id) do nothing;
  return new;
end $$;
revoke all on function artisan_fee_private.enqueue() from public,anon,authenticated,service_role;
create trigger queue_card_fee after insert or update of status on public.payments
  for each row when (new.method='stripe' and new.status='paid' and new.paid_at is not null)
  execute function artisan_fee_private.enqueue();

-- Rebuild the same immutable snapshot at claim, proof storage and collection time.
create view artisan_fee_private.sources as
with ledgers as (
 select c.id,c.quote_id,c.intervention_id,c.artisan_id,c.session_id,c.amount_cents,c.fee_cents,c.account_id,null::jsonb as hold
 from public.platform_checkouts c
 where c.status='paid' and c.paid_at is not null and c.currency='eur' and c.fee_bps=1500
 union all
 select g.id,g.quote_id,g.intervention_id,g.artisan_id,g.session_id,g.amount_cents,g.fee_cents,g.account_id,
    jsonb_build_object('actor_id',g.actor_id,'request_id',g.request_id,'authorized_max',g.authorized_max,
                       'intent_id',g.intent_id,'charge_id',g.charge_id,'transfer_id',g.transfer_id)
 from public.guest_settlements g
 where g.status='paid' and g.paid_at is not null and g.retired_at is null and g.fee_bps=1500
   and g.transfer_cents=g.amount_cents-g.fee_cents and g.charge_id is not null and g.transfer_id is not null
)
select p.id as payment_id,l.artisan_id,l.intervention_id,p.total_cents,q.live,
  jsonb_build_object('payment_id',p.id,'ledger_id',l.id,'quote_id',l.quote_id,'intervention_id',l.intervention_id,
    'artisan_id',l.artisan_id,'session_id',l.session_id,'amount_cents',l.amount_cents,
    'commission_cents',l.fee_cents,'account_id',l.account_id,'live',q.live,'hold',l.hold) as source
from artisan_fee_private.queue q
join saved_payment_private.checkout_control m on m.live_mode=q.live
join public.payments p on p.id=q.payment_id
join ledgers l on l.session_id=p.session_id and l.quote_id=p.quote_id and l.amount_cents=p.total_cents
join public.quotes v on v.id=p.quote_id and v.intervention_id=l.intervention_id and v.artisan_id=l.artisan_id and v.status='accepted'
join public.interventions i on i.id=l.intervention_id and i.artisan_id=l.artisan_id and i.status='paid'
join public.profiles a on a.id=l.artisan_id and a.role='artisan' and a.stripe_account_id=l.account_id
where p.status='paid' and p.paid_at is not null and p.method='stripe' and p.currency='eur'
  and l.fee_cents=round(p.total_cents::numeric*1500/10000)
  and not exists(select 1 from public.platform_refund_requests r where r.payment_id=p.id and r.status in ('requested','approved','settled'))
  and not exists(select 1 from public.platform_disputes d where d.payment_id=p.id and d.status in ('open','under_review'))
  and not exists(select 1 from public.platform_ledger_entries e where e.payment_id=p.id and e.entry_kind='refund_settled');
revoke all on artisan_fee_private.sources from public,anon,authenticated,service_role;

create function artisan_fee_private.flagged(p_charge text,p_live boolean) returns boolean
language sql stable set search_path='' as $$
  select exists (select 1 from public.stripe_financial_observations o
    where o.event->'object'->>'source_charge'=p_charge and o.event->>'livemode'=p_live::text
      and o.event->>'source_account' is null and (o.event->>'family'='dispute'
        or (o.event->>'family'='transfer' and o.event->'object'->>'amount_reversed' <> '0')));
$$;
revoke all on function artisan_fee_private.flagged(text,boolean) from public,anon,authenticated,service_role;

-- A missing balance transaction or a provider outage leaves this payment retryable;
-- move it behind other candidates so one incomplete proof never blocks the queue.
create function public.claim_artisan_stripe_fees(p_live boolean) returns setof jsonb
language sql security definer set search_path='' as $$
  with batch as (
    select q.payment_id,s.source from artisan_fee_private.queue q
    join artisan_fee_private.sources s using(payment_id)
    where q.live=p_live and q.proof is null and q.retry_at<=clock_timestamp()
    order by q.retry_at,q.payment_id limit 10 for update of q skip locked
  )
  update artisan_fee_private.queue q set retry_at=clock_timestamp()+interval '5 minutes'
  from batch b where q.payment_id=b.payment_id returning b.source;
$$;

create function public.record_artisan_stripe_fee(p_source jsonb,p_intent text,p_charge text,p_transaction text,p_fee integer)
returns boolean language plpgsql security definer set search_path='' as $$
declare s artisan_fee_private.sources; prior artisan_fee_private.queue;
begin
  select * into strict prior from artisan_fee_private.queue where payment_id=(p_source->>'payment_id')::uuid for update;
  select * into strict s from artisan_fee_private.sources where payment_id=prior.payment_id;
  if s.source is distinct from p_source or p_fee is null or p_fee<0 or p_fee>=s.total_cents
     or coalesce(p_intent,'')!~'^pi_[A-Za-z0-9_]{1,240}$' or coalesce(p_charge,'')!~'^ch_[A-Za-z0-9_]{1,240}$'
     or coalesce(p_transaction,'')!~'^txn_[A-Za-z0-9_]{1,240}$'
     or (p_source->'hold'->>'intent_id'<>p_intent or p_source->'hold'->>'charge_id'<>p_charge)
     or artisan_fee_private.flagged(p_charge,s.live) then raise invalid_parameter_value; end if;
  if prior.proof is not null then
    if prior.proof is distinct from (s.source||jsonb_build_object('intent_id',p_intent)) or prior.charge_id<>p_charge
       or prior.transaction_id<>p_transaction or prior.fee<>p_fee then raise invalid_parameter_value; end if;
    return false;
  end if;
  update artisan_fee_private.queue set proof=s.source||jsonb_build_object('intent_id',p_intent),
    charge_id=p_charge, transaction_id=p_transaction, fee=p_fee, verified_at=clock_timestamp()
    where payment_id=s.payment_id;
  if p_fee=0 then return false; end if;
  insert into public.artisan_dues(artisan_id,intervention_id,payment_id,kind,amount_cents,status)
    values(s.artisan_id,s.intervention_id,s.payment_id,'stripe_fee',p_fee,'due');
  return true;
end $$;

create function public.artisan_stripe_fee_collectible(p_payment uuid,p_live boolean) returns boolean
language sql stable security definer set search_path='' as $$
  select exists (
    select 1 from artisan_fee_private.queue q join artisan_fee_private.sources s using(payment_id)
    join public.artisan_dues d on d.payment_id=q.payment_id and d.kind='stripe_fee'
      and d.intervention_id=s.intervention_id and d.artisan_id=s.artisan_id and d.amount_cents=q.fee
    where q.payment_id=p_payment and q.live=p_live and q.proof-'intent_id'=s.source
      and not artisan_fee_private.flagged(q.charge_id,p_live)
  );
$$;

create function public.artisan_stripe_fee_proof(p_payment uuid,p_live boolean) returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object('source',proof-'intent_id','intent',proof->>'intent_id',
   'charge',charge_id,'transaction',transaction_id,'fee',fee)
 from artisan_fee_private.queue where payment_id=p_payment and public.artisan_stripe_fee_collectible(p_payment,p_live);
$$;

-- Freeze only fees that have not been debited. A debit already in flight must retain
-- its own provider reference and reach its actual outcome via the mandate webhook.
create function artisan_fee_private.freeze() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  update public.artisan_dues set status='disputed'
    where payment_id=new.payment_id and kind='stripe_fee' and status in ('due','failed');
  return new;
end $$;
revoke all on function artisan_fee_private.freeze() from public,anon,authenticated,service_role;
create trigger freeze_fee_on_refund after insert or update of status on public.platform_refund_requests
  for each row when (new.status in ('requested','approved','settled')) execute function artisan_fee_private.freeze();
create trigger freeze_fee_on_dispute after insert or update of status on public.platform_disputes
  for each row when (new.status in ('open','under_review')) execute function artisan_fee_private.freeze();

revoke all on function public.claim_artisan_stripe_fees(boolean),public.record_artisan_stripe_fee(jsonb,text,text,text,integer),
 public.artisan_stripe_fee_collectible(uuid,boolean),public.artisan_stripe_fee_proof(uuid,boolean) from public,anon,authenticated,service_role;
grant execute on function public.claim_artisan_stripe_fees(boolean),public.record_artisan_stripe_fee(jsonb,text,text,text,integer),
 public.artisan_stripe_fee_collectible(uuid,boolean),public.artisan_stripe_fee_proof(uuid,boolean) to service_role;
commit;
