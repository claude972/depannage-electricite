begin;
-- The customer's cash payment belongs to the artisan. Only the separate bank debit
-- settles the commission. Neither of them is a card charge in the platform ledger.
alter table public.platform_invoice_facts
 drop constraint platform_invoice_facts_payment_method_check,
 add constraint platform_invoice_facts_payment_method_check
 check (payment_method in ('stripe','on_site_declared','sepa_debit')),
 add column debit_attempt_id uuid unique references public.artisan_debit_attempts(id),
 add constraint invoice_debit_evidence check (
   (payment_method is not distinct from 'sepa_debit') = (debit_attempt_id is not null)
   and (debit_attempt_id is null or payment_settled_at is not null)
 );

-- Preserve existing card and service checks, VAT extraction, MFA, issuance,
-- idempotency, numbering, notifications and grants. Fail if the patch sites drift.
do $migration$
declare definition text; patch record;
begin
 definition=pg_get_functiondef('public.platform_invoice_readiness(text,uuid)'::regprocedure);
 for patch in select * from (values
   ('fee public.platform_ledger_entries;', 'fee public.platform_ledger_entries; debit_paid_at timestamptz; confirmed_amount integer;'),
   ($old$  -- Only a provider-confirmed withheld commission can be invoiced; the estimate never is.
  select * into fee from public.platform_ledger_entries where payment_id=p_payment_id and entry_kind='commission_withheld';
  if fee.id is null then missing=array_append(missing,'commission_not_confirmed'); end if;$old$,
    $new$  if pay.method='on_site_declared' then
   -- record_artisan_debit sets both paid states atomically after provider verification.
   -- Never invoice the SEPA cost, a pending debit, an unrelated mandate or a cash declaration alone.
   select d.paid_at,d.amount_cents into debit_paid_at,confirmed_amount
   from public.artisan_dues d
   join public.artisan_debit_attempts a on a.due_id=d.id and a.live=d.live
   join public.artisan_mandates m on m.id=a.authorization_id and m.artisan_id=d.artisan_id and m.live=d.live
     and m.customer_id=a.customer_id and m.method_id=a.method_id and m.mandate_id=a.mandate_id
   join public.on_site_receipts r on r.intervention_id=d.intervention_id and r.actor_id=d.artisan_id
   where d.payment_id=pay.id and d.kind='cash_commission' and d.artisan_id=q.artisan_id
     and d.intervention_id=job.id and job.artisan_id=d.artisan_id and job.status='paid'
     and pay.currency='eur' and pay.paid_at is not null and pay.session_id='onsite:'||job.id::text
     and r.quote_id=q.id and r.amount_cents=pay.total_cents
     and d.status='paid' and a.status='paid' and d.paid_at is not null and m.accepted_at is not null
     and a.checked_at is not null and a.finished_at=d.paid_at and a.intent_id ~ '^pi_[A-Za-z0-9]+$'
     and a.amount_cents-a.sepa_fee_cents=d.amount_cents
     and d.amount_cents=round(pay.total_cents::numeric*15/100)
     and d.live=(select live_mode from saved_payment_private.checkout_control);
  else
   select * into fee from public.platform_ledger_entries where payment_id=p_payment_id and entry_kind='commission_withheld';
   confirmed_amount=fee.amount_cents;
  end if;
  if confirmed_amount is null then missing=array_append(missing,'commission_not_confirmed'); end if;$new$),
   ('total=fee.amount_cents;', 'total=confirmed_amount;'),
   ($old$'payment_settled_at',pay.paid_at,'payment_method',pay.method,$old$,
    $new$'payment_settled_at',case when p_basis='platform_commission' and pay.method='on_site_declared' then debit_paid_at else pay.paid_at end,
  'payment_method',case when p_basis='platform_commission' and pay.method='on_site_declared' then 'sepa_debit' else pay.method end,$new$)
 ) changes(marker,replacement) loop
  if length(definition)-length(replace(definition,patch.marker,''))<>length(patch.marker) then
   raise exception 'Unexpected invoice readiness definition near %',patch.marker;
  end if;
  definition=replace(definition,patch.marker,patch.replacement);
 end loop;
 execute definition;

 -- Serialize with record_artisan_debit before checking readiness. The internal link
 -- stays in frozen facts only. It never enters the public invoice or PDF.
 definition=pg_get_functiondef('public.platform_issue_invoice(uuid,text,uuid)'::regprocedure);
 for patch in select * from (values
   ('declare readiness jsonb;', 'declare debit_id uuid; readiness jsonb;'),
   ('readiness=public.platform_invoice_readiness(p_basis,p_payment_id);',
    $new$if p_basis='platform_commission' then
  perform 1 from public.artisan_dues where payment_id=p_payment_id and kind='cash_commission' for update;
  select a.id into debit_id from public.artisan_debit_attempts a
   join public.artisan_dues d on d.id=a.due_id
   where d.payment_id=p_payment_id and d.kind='cash_commission' and a.status='paid' for update of a;
 end if;
 readiness=public.platform_invoice_readiness(p_basis,p_payment_id);$new$),
   ('insert into public.platform_invoice_facts(invoice_id,','insert into public.platform_invoice_facts(debit_attempt_id,invoice_id,'),
   ($old$values(row.id,(preview->>'service_completed_at')$old$,$new$values(debit_id,row.id,(preview->>'service_completed_at')$new$)
 ) changes(marker,replacement) loop
  if length(definition)-length(replace(definition,patch.marker,''))<>length(patch.marker) then
   raise exception 'Unexpected invoice issuance definition near %',patch.marker;
  end if;
  definition=replace(definition,patch.marker,patch.replacement);
 end loop;
 execute definition;
end $migration$;
commit;
