-- p7.6 — the artisan of a dossier reads whether the client's organisation approved his current quote.
--
-- An internal refusal leaves the quote « sent » and the dossier « quoted » (20261122150000): only a
-- notification said so, and an artisan who missed it waited for ever. This read-only function gives the
-- state of the quote waiting for an answer, and nothing else: no note, no name, no step.
begin;

create function public.artisan_quote_approval_state(p_intervention_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare q public.quotes; current_state text;
begin
 -- Anyone but the assigned artisan simply reads nothing (the shared reading of a dossier calls it).
 select qt.* into q from public.quotes qt join public.interventions i on i.id=qt.intervention_id
  where i.id=p_intervention_id and i.artisan_id=auth.uid() and qt.artisan_id=auth.uid() and i.status='quoted' and qt.status='sent'
  order by qt.created_at desc,qt.id desc limit 1;
 if not found then return null; end if;
 -- The advanced circuit, when it was opened for this quote, replaces the simple approval.
 select w.state into current_state from public.advanced_approval_workflows w where w.quote_id=q.id;
 if not found then select a.status into current_state from public.approvals a where a.quote_id=q.id; end if;
 -- A request for information is internal to the organisation: the artisan reads « pending ».
 return case when current_state='rejected' then jsonb_build_object('quote_id',q.id,'state','rejected')
  when current_state in('pending','changes_requested') then jsonb_build_object('quote_id',q.id,'state','pending') end;
end; $$;
revoke all on function public.artisan_quote_approval_state(uuid) from public,anon,authenticated,service_role;
grant execute on function public.artisan_quote_approval_state(uuid) to authenticated;

commit;
