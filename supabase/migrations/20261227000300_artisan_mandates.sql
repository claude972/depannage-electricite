begin;
-- Only Stripe identifiers. No IBAN, client secret, card details or return URL.
create table public.artisan_mandates(
 id uuid primary key default gen_random_uuid(), artisan_id uuid not null references public.profiles(id),
 live boolean not null, created_at timestamptz not null default now(), sepa_fee_cents integer not null default 0 check(sepa_fee_cents between 0 and 9999), session_id text unique, checked_at timestamptz,
 customer_id text, method_id text, mandate_id text unique, accepted_at timestamptz, inactive_at timestamptz,
 check(accepted_at is null or (customer_id is not null and method_id is not null and mandate_id is not null and session_id is not null))
);
create unique index artisan_one_active_mandate on public.artisan_mandates(artisan_id,live) where accepted_at is not null and inactive_at is null;
create unique index artisan_one_setup on public.artisan_mandates(artisan_id,live) where accepted_at is null and inactive_at is null;
alter table public.artisan_dues add column live boolean, add column sepa_fee_cents integer not null default 0 check(sepa_fee_cents between 0 and 9999), add column next_check_at timestamptz not null default now();
-- Capture mode on creation, never migrate a test debt to live money.
create function public.artisan_due_mode() returns trigger language plpgsql security definer set search_path='' as $$
begin
 new.live := (select live_mode from saved_payment_private.checkout_control);
 new.sepa_fee_cents:=coalesce((select m.sepa_fee_cents from public.artisan_mandates m where m.artisan_id=new.artisan_id and m.live=new.live and m.accepted_at is not null and m.inactive_at is null),0);
 if new.kind='cash_commission' and not exists(select 1 from public.artisan_mandates where artisan_id=new.artisan_id
     and live=new.live and accepted_at is not null and inactive_at is null) then
   raise exception 'Active debit mandate required' using errcode='P0001';
 end if;
 return new;
end $$;
create trigger artisan_due_environment before insert on public.artisan_dues for each row execute function public.artisan_due_mode();

create table public.artisan_debit_attempts(
 id uuid primary key default gen_random_uuid(), due_id uuid not null references public.artisan_dues(id),
 authorization_id uuid not null references public.artisan_mandates(id), live boolean not null,
 customer_id text not null,method_id text not null,mandate_id text not null,
 sepa_fee_cents integer not null check(sepa_fee_cents between 0 and 9999), amount_cents integer not null check(amount_cents>sepa_fee_cents), intent_id text unique,
 status text not null default 'processing' check(status in ('processing','paid','failed','disputed')),
 created_at timestamptz not null default now(), checked_at timestamptz, finished_at timestamptz
);
create unique index artisan_open_attempt on public.artisan_debit_attempts(due_id) where status<>'failed';
alter table public.artisan_mandates enable row level security;
alter table public.artisan_debit_attempts enable row level security;
revoke all on public.artisan_mandates,public.artisan_debit_attempts from public,anon,authenticated,service_role;
grant select,insert,update on public.artisan_mandates,public.artisan_debit_attempts to service_role;

-- Gate new work, never prevent completion, messaging or remittance for an existing job.
create function public.enforce_artisan_mandate() returns trigger language plpgsql security definer set search_path='' as $$
declare mode boolean := (select live_mode from saved_payment_private.checkout_control);
begin
 if (tg_op='INSERT' and new.status<>'assigned') or new.artisan_id is null or (tg_op='UPDATE' and old.artisan_id is not distinct from new.artisan_id) then return new; end if;
 if not exists(select 1 from public.artisan_mandates where artisan_id=new.artisan_id and live=mode and accepted_at is not null and inactive_at is null)
 then raise exception 'Active debit mandate required' using errcode='P0001'; end if;
 if exists(select from public.artisan_dues where artisan_id=new.artisan_id and live=mode and status='failed')
 then raise exception 'Unpaid artisan debit' using errcode='P0001'; end if;
 return new;
end $$;
create trigger new_job_requires_mandate before insert or update of artisan_id on public.interventions
 for each row when (new.artisan_id is not null) execute function public.enforce_artisan_mandate();

-- Only the server can reserve an amount. The provider key is derived from the attempt UUID.
create function public.reserve_artisan_debit(p_due uuid,p_live boolean,p_retry boolean)
returns public.artisan_debit_attempts language plpgsql security definer set search_path='' as $$
declare d public.artisan_dues; m public.artisan_mandates; a public.artisan_debit_attempts;
begin
 select * into d from public.artisan_dues where id=p_due for update;
 if not found or p_live is null or d.live is distinct from p_live or p_live is distinct from (select live_mode from saved_payment_private.checkout_control)
 then raise exception 'Wrong debit context' using errcode='P0001'; end if;
 if d.status='processing' then
   select * into strict a from public.artisan_debit_attempts where due_id=d.id and status='processing'; return a;
 end if;
 if d.status<>'due' and not (d.status='failed' and p_retry is true) then raise exception 'Debt not payable' using errcode='P0001'; end if;
 if d.kind='stripe_fee' and public.artisan_stripe_fee_collectible(d.payment_id,p_live) is not true then
  raise exception 'Fee not collectible' using errcode='P0001'; end if;
 select * into m from public.artisan_mandates where artisan_id=d.artisan_id and live=p_live and accepted_at is not null and inactive_at is null for update;
 if not found then raise exception 'Active debit mandate required' using errcode='P0001'; end if;
 insert into public.artisan_debit_attempts(due_id,authorization_id,live,customer_id,method_id,mandate_id,amount_cents,sepa_fee_cents)
 values(d.id,m.id,m.live,m.customer_id,m.method_id,m.mandate_id,d.amount_cents+least(m.sepa_fee_cents,d.sepa_fee_cents),least(m.sepa_fee_cents,d.sepa_fee_cents)) returning * into a;
 update public.artisan_dues set status='processing',sepa_fee_cents=a.sepa_fee_cents where id=d.id;
 return a;
end $$;

create function public.record_artisan_debit(p_attempt uuid,p_intent text,p_state text)
returns void language plpgsql security definer set search_path='' as $$
declare a public.artisan_debit_attempts; d public.artisan_dues;
begin
 select * into strict d from public.artisan_dues where id=(select due_id from public.artisan_debit_attempts where id=p_attempt) for update;
 select * into strict a from public.artisan_debit_attempts where id=p_attempt for update;
 if p_intent is null or p_intent !~ '^pi_[A-Za-z0-9]+$' or a.intent_id is distinct from p_intent or
    p_state is null or p_state not in ('processing','paid','failed','disputed') then raise invalid_parameter_value; end if;
 if a.status<>'processing' and not (a.status='paid' and p_state='disputed') then return; end if;
 if a.status<>d.status then raise exception 'Unexpected debit state'; end if;
 update public.artisan_debit_attempts set status=p_state,checked_at=now(),finished_at=case when p_state<>'processing' then now() end where id=a.id;
 update public.artisan_dues set status=p_state,paid_at=case when p_state='paid' then now() end where id=d.id;
end $$;
revoke all on function public.reserve_artisan_debit(uuid,boolean,boolean),public.record_artisan_debit(uuid,text,text),
 public.artisan_due_mode(),public.enforce_artisan_mandate() from public,anon,authenticated,service_role;
grant execute on function public.reserve_artisan_debit(uuid,boolean,boolean),public.record_artisan_debit(uuid,text,text) to service_role;
commit;
