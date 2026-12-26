-- Cash is an artisan's declaration, never evidence of a Stripe settlement.
-- No backfill: previous receipts are immutable and predate the new commission.
begin;

create table public.artisan_dues (
 id uuid primary key default gen_random_uuid(),
 artisan_id uuid not null references public.profiles(id),
 intervention_id uuid not null references public.interventions(id),
 payment_id uuid not null references public.payments(id),
 kind text not null check (kind in ('cash_commission','stripe_fee')),
 amount_cents integer not null check (amount_cents > 0),
 status text not null check (status in ('pending_confirmation','due','processing','paid','failed','disputed','cancelled')),
 created_at timestamptz not null default now(), paid_at timestamptz,
 -- A disputed bank debit is not a disputed declaration. Only the latter is resolved here.
 cash_disputed_by_client boolean not null default false,
 check (not cash_disputed_by_client or (kind='cash_commission' and status='disputed')),
 unique(payment_id,kind),
 check ((status='paid')=(paid_at is not null))
);
create unique index artisan_one_cash_due on public.artisan_dues(intervention_id) where kind='cash_commission';
create index artisan_dues_by_account on public.artisan_dues(artisan_id,status,created_at,id);
create index artisan_dues_pending on public.artisan_dues(status,created_at,id) where status not in ('paid','cancelled');
alter table public.artisan_dues enable row level security;
revoke all on public.artisan_dues from public,anon,authenticated,service_role;
grant select,insert,update on public.artisan_dues to service_role;

-- Read-only quote snapshot, shared by the UI preflight, receipt and payment trigger.
-- The intervention lock held by declare_onsite_receipt also guards amendment writers and Checkout.
create function public.cash_quote_snapshot(p_job uuid) returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object('quote_id',q.id,'artisan_id',q.artisan_id,
  'amount_cents',case when q.total_cents::bigint+coalesce(sum(a.total_cents),0) between 1 and 2147483647
   and not coalesce(bool_or(a.intervention_id<>j.id or a.artisan_id is distinct from j.artisan_id) filter(where a.id is not null),false)
   then q.total_cents::bigint+coalesce(sum(a.total_cents),0) end,
  'amendments',coalesce(jsonb_agg(jsonb_build_object('id',a.id,'version',a.version,'total_cents',a.total_cents)
     order by a.id) filter(where a.id is not null),'[]'::jsonb))
 from public.interventions j join public.quotes q on q.intervention_id=j.id and q.artisan_id=j.artisan_id
 left join public.quote_amendments a on a.base_quote_id=q.id and a.status='accepted'
 where j.id=p_job and q.status='accepted' group by j.id,q.id;
$$;
revoke all on function public.cash_quote_snapshot(uuid) from public,anon,authenticated,service_role;

create or replace function public.onsite_receipt_context(p_job uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid=auth.uid(); j public.interventions; receipt public.on_site_receipts;
 snapshot jsonb; reason text; amount integer; cash_status text;
begin
 if actor is null then raise insufficient_privilege; end if;
 select * into j from public.interventions where id=p_job and (client_id=actor or artisan_id=actor);
 if not found or (j.client_id=actor and not public.platform_checkout_actor_can_pay(j.id,actor)) then raise no_data_found; end if;
 select * into receipt from public.on_site_receipts where intervention_id=j.id;
 if found then
  select status into cash_status from public.artisan_dues where intervention_id=j.id and kind='cash_commission';
  return jsonb_build_object('method','on_site_declared','status','declared_received','amount_cents',receipt.amount_cents,
    'currency','eur','can_declare',false,'available',false,'cash_status',cash_status);
 end if;
 snapshot=public.cash_quote_snapshot(j.id);
 amount=(snapshot->>'amount_cents')::integer;
 reason=case
  when j.artisan_id is distinct from actor then 'artisan_only'
  when not exists(select 1 from public.profiles p join public.artisan_profiles a on a.user_id=p.id
    where p.id=actor and p.role='artisan' and p.artisan_approved and a.application_status='approved') then 'artisan_approval_required'
  when j.status<>'completed' then 'not_completed'
  when snapshot is null then 'quote_required'
  when amount is null or round(amount::numeric*15/100)<1 then 'amount_invalid'
  when j.site_id is not null or exists(select 1 from public.phone_booking_requests where intervention_id=j.id
    and (method<>'on_site' or status<>'confirmed' or actor_id<>j.client_id))
   or exists(select 1 from public.guest_settlements where intervention_id=j.id)
   or exists(select 1 from public.platform_checkouts where intervention_id=j.id and status<>'expired')
   or exists(select 1 from public.payments p join public.quotes q on q.id=p.quote_id where q.intervention_id=j.id)
   then 'payment_conflict'
 end;
 return jsonb_build_object('method','on_site','status','due_on_site','amount_cents',amount,'currency','eur',
   'can_declare',reason is null,'available',reason is null,'reason',reason);
end; $$;

-- Restore exactly one authenticated write path. The historical table has no direct INSERT
-- grant, including to service_role. Keep the existing quote, receipt and job freeze triggers.
drop trigger onsite_receipt_no_new_declarations on public.on_site_receipts;
create or replace function public.declare_onsite_receipt(p_intervention_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid=auth.uid(); j public.interventions; snapshot jsonb; context jsonb; amount integer; qid uuid;
begin
 if actor is null or not exists(select 1 from public.profiles where id=actor and role='artisan') then raise insufficient_privilege; end if;
 perform public.lock_intervention_organization(p_intervention_id);
 select * into j from public.interventions where id=p_intervention_id and artisan_id=actor for update;
 if not found then raise no_data_found; end if;
 context=public.onsite_receipt_context(j.id);
 if context->>'method'='on_site_declared' then return context; end if;
 if context->>'can_declare' is distinct from 'true' then raise exception 'On-site receipt not ready' using errcode='P0001'; end if;
 snapshot=public.cash_quote_snapshot(j.id);
 amount=(snapshot->>'amount_cents')::integer;
 qid=(snapshot->>'quote_id')::uuid;
 perform public.consume_action('declare_onsite_receipt',5);
 insert into public.on_site_receipts(intervention_id,quote_id,actor_id,amount_cents,amendments)
 values(j.id,qid,actor,amount,snapshot->'amendments');
 insert into public.payments(quote_id,session_id,total_cents,currency,status,paid_at,method)
 values(qid,'onsite:'||j.id::text,amount,'eur','paid',clock_timestamp(),'on_site_declared');
 update public.interventions set status='paid',paid_at=clock_timestamp(),updated_at=now() where id=j.id;
 insert into public.audit_log(actor_id,intervention_id,action) values(actor,j.id,'on_site_receipt_declared');
 return public.onsite_receipt_context(j.id);
end; $$;
revoke all on function public.declare_onsite_receipt(uuid) from public,anon,authenticated,service_role;
grant execute on function public.declare_onsite_receipt(uuid) to authenticated;

create or replace function public.guard_payment_receipt_method() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if tg_op='UPDATE' and new.method is distinct from old.method then raise exception 'Payment provenance is immutable' using errcode='P0001'; end if;
 if new.method='on_site_declared' then
  if tg_op='INSERT' then
   if new.status<>'paid' or new.paid_at is null or not exists(select 1 from public.on_site_receipts r
    where r.actor_id=auth.uid() and r.quote_id=new.quote_id and new.session_id='onsite:'||r.intervention_id::text
    and new.total_cents=r.amount_cents) then raise insufficient_privilege; end if;
  elsif to_jsonb(new) is distinct from to_jsonb(old) then raise exception 'Cash payment is immutable' using errcode='P0001'; end if;
 elsif new.session_id like 'onsite:%' then raise invalid_parameter_value; end if;
 return new;
end; $$;

-- record_payment_attempt writes before copy_payment_receipt_method. Set the method at INSERT,
-- only for the matching payment already present in this same transaction.
create or replace function public.guard_payment_attempt_receipt_method() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if tg_op='UPDATE' and (new.method is distinct from old.method or
   (old.method='on_site_declared' and to_jsonb(new) is distinct from to_jsonb(old))) then
  raise exception 'Payment attempt provenance is immutable' using errcode='P0001';
 end if;
 if tg_op='INSERT' and (new.method='on_site_declared' or new.session_id like 'onsite:%') then
  if not exists(select 1 from public.payments p where p.session_id=new.session_id and p.method='on_site_declared'
   and p.quote_id=new.quote_id and p.total_cents=new.total_cents and p.status=new.status and p.paid_at=new.paid_at)
   then raise insufficient_privilege; end if;
  new.method='on_site_declared';
 elsif new.method='stripe' and new.session_id like 'onsite:%' then raise invalid_parameter_value; end if;
 return new;
end; $$;

create function public.record_cash_commission() returns trigger language plpgsql security definer set search_path='' as $$
declare receipt public.on_site_receipts; snapshot jsonb; amount integer;
begin
 select * into strict receipt from public.on_site_receipts where quote_id=new.quote_id;
 snapshot=public.cash_quote_snapshot(receipt.intervention_id);
 if (snapshot->>'quote_id')::uuid is distinct from new.quote_id or (snapshot->>'artisan_id')::uuid is distinct from receipt.actor_id
   or (snapshot->>'amount_cents')::integer is distinct from new.total_cents or snapshot->'amendments' is distinct from receipt.amendments
   then raise exception 'Invalid agreed amount' using errcode='P0001'; end if;
 amount=round(new.total_cents::numeric*15/100)::integer;
 insert into public.artisan_dues(artisan_id,intervention_id,payment_id,kind,amount_cents,status)
 values(receipt.actor_id,receipt.intervention_id,new.id,'cash_commission',amount,'pending_confirmation');
 perform public.platform_audit_write('cash_commission_pending','ledger',new.id::text,
  jsonb_build_object('intervention_id',receipt.intervention_id,'amount_cents',amount,'gross_cents',new.total_cents,'bps',1500));
 return new;
end; $$;
revoke all on function public.record_cash_commission() from public,anon,authenticated,service_role;
create trigger cash_commission_due after insert on public.payments for each row
 when(new.method='on_site_declared' and new.status='paid') execute function public.record_cash_commission();

-- Both parties use the same lock order. Silence never changes a debt into an automatic debit.
create function public.respond_cash_commission(p_intervention_id uuid,p_confirm boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare d public.artisan_dues; next_status text=case when p_confirm then 'due' else 'disputed' end;
begin
 if auth.uid() is null then raise insufficient_privilege; end if;
 if p_confirm is null then raise invalid_parameter_value; end if;
 select a.* into d from public.artisan_dues a join public.interventions j on j.id=a.intervention_id
 where a.intervention_id=p_intervention_id and a.kind='cash_commission' and j.client_id=auth.uid()
  and j.site_id is null and j.artisan_id<>auth.uid() for update of a;
 if not found then raise no_data_found; end if;
 if d.status='pending_confirmation' then
  update public.artisan_dues set status=next_status,cash_disputed_by_client=not p_confirm where id=d.id;
  perform public.platform_audit_write(case when p_confirm then 'cash_commission_confirmed' else 'cash_commission_disputed' end,
   'ledger',d.payment_id::text,jsonb_build_object('intervention_id',p_intervention_id,'amount_cents',d.amount_cents));
 elsif d.status<>next_status or (not p_confirm and not d.cash_disputed_by_client) then raise exception 'Cash commission decision changed' using errcode='P0001'; end if;
 return jsonb_build_object('intervention_id',p_intervention_id,'status',next_status);
end; $$;

create function public.resolve_cash_commission(p_intervention_id uuid,p_confirm boolean,p_reason text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare d public.artisan_dues; next_status text=case when p_confirm then 'due' else 'cancelled' end;
 reason text=regexp_replace(coalesce(p_reason,''),'^[[:space:]]+|[[:space:]]+$','','g');
begin
 if not public.is_admin() then raise insufficient_privilege; end if;
 perform public.require_platform_mfa();
 if p_confirm is null or char_length(reason) not between 3 and 500 then raise invalid_parameter_value; end if;
 select * into d from public.artisan_dues where intervention_id=p_intervention_id and kind='cash_commission' for update;
 if not found then raise no_data_found; end if;
 if d.status<>'pending_confirmation' and not d.cash_disputed_by_client then raise exception 'Cash commission decision changed' using errcode='P0001'; end if;
 update public.artisan_dues set status=next_status,cash_disputed_by_client=false where id=d.id;
 perform public.platform_audit_write('cash_commission_resolved','ledger',d.payment_id::text,
  jsonb_build_object('intervention_id',p_intervention_id,'previous',d.status,'status',next_status,'reason',reason,'amount_cents',d.amount_cents));
 return jsonb_build_object('intervention_id',p_intervention_id,'status',next_status);
end; $$;
revoke all on function public.respond_cash_commission(uuid,boolean),public.resolve_cash_commission(uuid,boolean,text) from public,anon,authenticated,service_role;
grant execute on function public.respond_cash_commission(uuid,boolean),public.resolve_cash_commission(uuid,boolean,text) to authenticated;

-- The bank ledger cannot credit the platform with cash retained by an artisan or estimate
-- a second commission. Retain the provider reconciliation, conflict handling and grants.
-- Also reject stale provider events in platform_record_commission_withheld or other
-- settlement writers. Their enclosing transaction, including stripe_events, rolls back.
create function public.require_bank_ledger_payment() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if exists(select 1 from public.payments where id=new.payment_id and method='on_site_declared') then
  raise exception 'Cash receipt is not a provider settlement' using errcode='P0001';
 end if;
 return new;
end; $$;
revoke all on function public.require_bank_ledger_payment() from public,anon,authenticated,service_role;
create trigger require_bank_ledger_payment before insert on public.platform_ledger_entries
 for each row execute function public.require_bank_ledger_payment();
drop trigger payments_settlement_entry on public.payments;
create trigger payments_settlement_entry after insert or update of status on public.payments
 for each row when(new.method='stripe') execute function public.platform_settle_confirmed_payment();
do $$
declare patch record; definition text;
begin
 for patch in select * from (values
   ('public.platform_reconcile(integer)',4),
   ('public.platform_finance_report()',1)
 ) v(signature,occurrences) loop
  definition=pg_get_functiondef(patch.signature::regprocedure);
  if regexp_count(definition,'p[.]status=''paid''')<>patch.occurrences then
   raise exception 'Unexpected reconciliation definition: %',patch.signature;
  end if;
  execute replace(definition,'p.status=''paid''','p.status=''paid'' and p.method=''stripe''');
 end loop;
end $$;
commit;
