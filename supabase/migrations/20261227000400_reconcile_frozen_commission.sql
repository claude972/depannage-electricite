begin;
-- Preserve the existing scopes, grants, batch bounds, conflict handling and immutable ledger.
-- Only new estimates change. Confirmed commission and existing entries are never rewritten.
CREATE OR REPLACE FUNCTION public.platform_reconcile(p_limit integer DEFAULT 200)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_variable
declare settled_added integer=0; conflicts integer=0; conflict_constraint text; commission_added integer=0; skipped_withheld integer=0; pay record; remaining integer; rate public.platform_settings; bps integer;
begin
 if not public.has_platform_scope('finance_write') then raise insufficient_privilege; end if;
 if p_limit is null or p_limit not between 1 and 500 then raise invalid_parameter_value; end if;
 perform public.consume_action('platform_reconcile',10);
 -- Preserve the current setting in the report and audit only. It never prices past payments.
 rate=public.platform_commission_setting();
 bps=case when rate.key is null then null else (rate.value->>'bps')::integer end;
 for pay in select p.* from public.payments p where p.status='paid' and p.method='stripe' and not exists(select 1 from public.platform_ledger_entries l where l.payment_id=p.id and l.entry_kind='payment_settled') order by
   -- Keep known session conflicts eligible, but behind catch-up work that can succeed.
   -- Otherwise p_limit old conflicts would occupy every future batch permanently.
   exists(select 1 from public.platform_ledger_entries occupied
     where occupied.entry_kind='payment_settled' and occupied.external_event_id=p.session_id),
   p.paid_at,p.id limit p_limit for update of p loop
  -- One payment whose session is already bound to another settlement must not abort the catch-up
  -- of every other payment: it stays unsettled (remaining_unsettled, missing_settlement) and is audited.
  begin
   insert into public.platform_ledger_entries(request_id,entry_kind,direction,amount_cents,currency,payment_id,external_event_id,basis,recorded_by)
   values(gen_random_uuid(),'payment_settled','credit',pay.total_cents,pay.currency,pay.id,pay.session_id,jsonb_build_object('source','payments','paid_at',pay.paid_at,'quote_id',pay.quote_id),auth.uid())
   on conflict (payment_id) where entry_kind='payment_settled' do nothing;
   if found then settled_added=settled_added+1; end if;
  exception when unique_violation then
   get stacked diagnostics conflict_constraint = constraint_name;
   conflicts=conflicts+1;
   perform public.platform_audit_write('settlement_entry_conflict','ledger',pay.id::text,jsonb_build_object('session_id',pay.session_id,'constraint',conflict_constraint));
  end;
 end loop;
 -- Require exactly one paid snapshot. Neither a missing checkout nor an ambiguous
 -- session can justify a new estimate. The current live/test switch is not historical evidence.
 for pay in
  select p.*,f.rate_source,f.fee_bps,f.fee_cents
  from public.payments p
  join public.quotes q on q.id=p.quote_id
  join lateral (
    select min(x.rate_source) as rate_source,min(x.fee_bps) as fee_bps,min(x.fee_cents) as fee_cents
    from (
      select 'checkout_snapshot'::text as rate_source,c.fee_bps,c.fee_cents
      from public.platform_checkouts c
      where c.quote_id=p.quote_id and c.session_id=p.session_id and c.amount_cents=p.total_cents
        and c.artisan_id=q.artisan_id and c.intervention_id=q.intervention_id
        and c.currency=p.currency and c.status='paid' and c.paid_at is not null
      union all
      select 'hold_snapshot',g.fee_bps,g.fee_cents
      from public.guest_settlements g
      where g.quote_id=p.quote_id and g.session_id=p.session_id and g.amount_cents=p.total_cents
        and g.artisan_id=q.artisan_id and g.intervention_id=q.intervention_id
        and g.status='paid' and g.paid_at is not null and g.retired_at is null
        and g.transfer_cents=g.amount_cents-g.fee_cents
    ) x having count(*)=1
  ) f on true
  where p.status='paid' and p.method='stripe' and p.currency='eur' and p.paid_at is not null
    and f.fee_bps between 1 and 9999 and f.fee_cents>0
    and f.fee_cents=round(p.total_cents::numeric*f.fee_bps/10000)
    and exists(select 1 from public.platform_ledger_entries l where l.payment_id=p.id and l.entry_kind='payment_settled')
    and not exists(select 1 from public.platform_ledger_entries l where l.payment_id=p.id and l.entry_kind in ('commission_estimated','commission_withheld'))
  order by p.paid_at,p.id limit p_limit for update of p loop
   insert into public.platform_ledger_entries(request_id,entry_kind,direction,amount_cents,currency,payment_id,basis,recorded_by)
   values(gen_random_uuid(),'commission_estimated','debit',pay.fee_cents,pay.currency,pay.id,
          jsonb_build_object('rate_source',pay.rate_source,'bps',pay.fee_bps,'gross_cents',pay.total_cents),auth.uid())
   on conflict (payment_id) where entry_kind='commission_estimated' do nothing;
   if found then commission_added=commission_added+1; end if;
 end loop;
 select count(*) into remaining from public.payments p where p.status='paid' and p.method='stripe' and not exists(select 1 from public.platform_ledger_entries l where l.payment_id=p.id and l.entry_kind='payment_settled');
 select count(*) into skipped_withheld from public.payments p where p.status='paid' and p.method='stripe'
  and exists(select 1 from public.platform_ledger_entries l where l.payment_id=p.id and l.entry_kind='commission_withheld')
  and not exists(select 1 from public.platform_ledger_entries l where l.payment_id=p.id and l.entry_kind='commission_estimated');
 perform public.platform_audit_write('reconciliation_run','reconciliation','',jsonb_build_object('settled_added',settled_added,'commission_added',commission_added,'commission_skipped_withheld',skipped_withheld,'commission_bps',bps,'setting_version',rate.version,'remaining_unsettled',remaining,'settlement_conflicts',conflicts,'limit',p_limit));
 return jsonb_build_object('settled_added',settled_added,'commission_added',commission_added,'commission_bps',bps,'setting_version',rate.version,'remaining_unsettled',remaining,'settlement_conflicts',conflicts);
end; $function$;
commit;
