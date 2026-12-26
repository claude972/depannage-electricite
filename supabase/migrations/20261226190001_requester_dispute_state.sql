-- p6.12: the requester of a settled dossier follows a dispute recorded on its payment, and is told
-- when it is opened and when it is decided. The finance tables and their policies stay private:
-- only a state is disclosed, never the subject, the notes or a refund that is not confirmed.
begin;

create function public.requester_payment_dispute(p_quote_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  job uuid;
  found_dispute record;
begin
  if auth.uid() is null then raise insufficient_privilege; end if;
  select quote.intervention_id into job from public.quotes quote where quote.id = p_quote_id and quote.status = 'accepted';
  -- Null for anyone who does not manage the dossier (artisan, read-only member, stranger).
  if job is null or not public.owns_intervention(job) then return null; end if;
  select d.status, d.origin, d.outcome into found_dispute
  from public.payments payment
  join public.platform_disputes d on d.payment_id = payment.id and d.intervention_id = job
  where payment.quote_id = p_quote_id and payment.status = 'paid'
  order by (d.status in ('open', 'under_review')) desc, d.updated_at desc, d.id desc
  limit 1;
  if not found then return jsonb_build_object('state', 'none', 'by_requester', false, 'no_refund', false); end if;
  return jsonb_build_object(
    'state', found_dispute.status,
    'by_requester', found_dispute.origin = 'client',
    'no_refund', found_dispute.status = 'resolved' and found_dispute.outcome = 'no_refund'
  );
end;
$$;
revoke all on function public.requester_payment_dispute(uuid) from public, anon, authenticated, service_role;
grant execute on function public.requester_payment_dispute(uuid) to authenticated;

-- Stored under payment_confirmed, the closest kind of the list; payload.subject gives its label.
create function public.notify_requester_dispute() returns trigger language plpgsql security definer set search_path = '' as $$
declare
  ref text := public.intervention_reference(new.intervention_id);
  what text := case when new.origin = 'client' then 'Votre réclamation' else 'Une réclamation' end;
begin
  if tg_op = 'INSERT' then
    perform public.notify_requesters(new.intervention_id, 'payment_confirmed', 'Réclamation enregistrée',
      what || ' sur le règlement du dossier ' || ref || ' est enregistrée. La plateforme va l’examiner ; son suivi est dans le dossier.',
      'dispute:' || new.id || ':opened', new.intervention_id, null, null, new.opened_by,
      jsonb_build_object('reference', ref, 'subject', 'payment_dispute', 'state', new.status));
  elsif new.status is distinct from old.status and new.status in ('resolved', 'closed') then
    perform public.notify_requesters(new.intervention_id, 'payment_confirmed', 'Réclamation traitée',
      what || ' sur le règlement du dossier ' || ref || ' a été traitée. Consultez le dossier pour connaître la suite.',
      'dispute:' || new.id || ':' || new.status, new.intervention_id, null, null, new.resolved_by,
      jsonb_build_object('reference', ref, 'subject', 'payment_dispute', 'state', new.status));
  end if;
  return new;
end;
$$;
revoke all on function public.notify_requester_dispute() from public, anon, authenticated, service_role;
create trigger requester_dispute_notice after insert or update of status on public.platform_disputes
  for each row execute function public.notify_requester_dispute();

commit;
