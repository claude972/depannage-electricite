begin;

-- Keep the existing authorization, locking and revision rules. An invalid date or a
-- failure while recording the terms rolls the entire publication back, including the draft.
create function public.publish_quote_draft(p_id uuid, p_expected_version integer, p_assignment_token text, p_valid_until date)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare published jsonb;
begin
  if p_valid_until is null then raise invalid_parameter_value; end if;
  published := public.manage_quote_draft(p_id, 'send', p_expected_version, p_assignment_token);
  perform public.set_quote_terms((published->>'quote_id')::uuid, p_valid_until);
  return published;
end;
$$;
revoke all on function public.publish_quote_draft(uuid,integer,text,date) from public,anon,authenticated,service_role;
grant execute on function public.publish_quote_draft(uuid,integer,text,date) to authenticated;

-- The direct editor remains available while the draft service is unavailable.
create function public.publish_direct_quote(p_id uuid, p_lines jsonb, p_tax_rate numeric, p_valid_until date)
returns public.interventions language plpgsql security definer set search_path = '' as $$
declare job public.interventions; published uuid;
begin
  if p_valid_until is null then raise invalid_parameter_value; end if;
  job := public.intervention_action(p_id, 'send_quote', p_lines, p_tax_rate, null);
  select id into strict published from public.quotes
    where intervention_id = p_id and artisan_id = auth.uid() and status = 'sent';
  perform public.set_quote_terms(published, p_valid_until);
  return job;
end;
$$;
revoke all on function public.publish_direct_quote(uuid,jsonb,numeric,date) from public,anon,authenticated,service_role;
grant execute on function public.publish_direct_quote(uuid,jsonb,numeric,date) to authenticated;

commit;
