-- When a provider confirmation was missed (wrong signing secret, server stopped for days), a paid
-- Checkout stayed "open" or "awaiting_bank" here. Finance can now see the Checkouts left without a
-- confirmation for more than 30 minutes, and ask the server to read one again at the provider.
-- The read itself, and the replay of the provider event, are done by the trusted server.
begin;

create function public.finance_waiting_checkouts() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if not public.has_platform_scope('finance_read') then raise insufficient_privilege; end if;
 return coalesce((select jsonb_agg(to_jsonb(w) order by w.created_at) from (
  select l.id,l.intervention_id,l.status,l.amount_cents,l.currency,l.created_at,l.expires_at
  from public.platform_checkouts l
  where l.status in('open','awaiting_bank') and l.created_at<clock_timestamp()-interval '30 minutes'
  order by l.created_at limit 100) w),'[]'::jsonb);
end; $$;
revoke all on function public.finance_waiting_checkouts() from public,anon,authenticated,service_role;
grant execute on function public.finance_waiting_checkouts() to authenticated;

-- Authorizes one recheck (finance_write, second factor, rate limit, audit) and hands the private
-- references to the server. No provider reference is shown to the operator.
create function public.authorize_checkout_recheck(p_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare l public.platform_checkouts;
begin
 if not public.has_platform_scope('finance_write') then raise insufficient_privilege; end if;
 perform public.require_platform_mfa();
 if p_id is null then raise invalid_parameter_value; end if;
 select * into l from public.platform_checkouts where id=p_id;
 if not found then raise no_data_found; end if;
 if l.status not in('open','awaiting_bank') or l.session_id is null then
  raise exception 'Checkout is not waiting' using errcode='P0001'; end if;
 perform public.consume_action('checkout_recheck',20);
 insert into public.platform_audit(actor_id,action,target_kind,target_id,details)
  values(auth.uid(),'checkout_recheck_requested','reconciliation',l.id::text,jsonb_build_object('status',l.status,'intervention_id',l.intervention_id));
 return jsonb_build_object('id',l.id,'quote_id',l.quote_id,'actor_id',l.actor_id,'session_id',l.session_id,
  'amount_cents',l.amount_cents,'currency',l.currency,'status',l.status,'created_at',l.created_at);
end; $$;
revoke all on function public.authorize_checkout_recheck(uuid) from public,anon,authenticated,service_role;
grant execute on function public.authorize_checkout_recheck(uuid) to authenticated;

commit;
