-- A payment captured from a card hold has no Checkout ledger: the application cannot refund it.
-- It was reported as an "old payment without binding", which is misleading. It now has its own
-- reason, read before any click, so the operator knows the refund is made at the provider.
begin;

create or replace function public.read_refund_execution(p_request uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  r public.platform_refund_requests;
  e public.platform_refund_executions;
  p public.payments;
  reason text;
begin
  if not public.has_platform_scope('finance_read') then raise insufficient_privilege; end if;
  select * into r from public.platform_refund_requests where id = p_request;
  if not found then raise no_data_found; end if;
  select * into e from public.platform_refund_executions where request_id = p_request;
  select * into p from public.payments where id = r.payment_id;
  reason := case
    when not public.has_platform_scope('finance_write') then 'read_only'
    when r.status <> 'approved' then 'approval_required'
    when e.actor_id is not null and e.actor_id <> auth.uid() and not public.refund_preparation_abandoned(e) then 'operator_mismatch'
    when e.request_version is not null and e.request_version <> r.version then 'revision_changed'
    when e.state = 'needs_review' then 'reconciliation_required'
    when e.state in ('failed', 'canceled', 'succeeded') then 'terminal_execution'
    when p.status <> 'paid' or p.method <> 'stripe' or p.paid_at is null then 'payment_unconfirmed'
    when exists(select 1 from public.guest_settlements g where g.quote_id = p.quote_id) then 'card_hold_settlement'
    when not exists(select 1 from public.platform_checkouts l where l.session_id = p.session_id and l.quote_id = p.quote_id
      and l.status = 'paid' and l.amount_cents = p.total_cents and l.account_id ~ '^acct_[A-Za-z0-9]{1,200}$' and l.fee_cents is not null)
      then 'legacy_binding_missing'
    else 'provider_verification_required'
  end;
  return jsonb_build_object('request_status', r.status, 'execution_status', e.state,
    'execution_id', e.id, 'eligible', reason = 'provider_verification_required', 'reason', reason);
end;
$$;
revoke all on function public.read_refund_execution(uuid) from public, anon, authenticated, service_role;
grant execute on function public.read_refund_execution(uuid) to authenticated;

commit;
