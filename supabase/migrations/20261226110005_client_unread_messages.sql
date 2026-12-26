-- p2.1 (audit of 26 December 2026): the client's « Messages » badge counted every message ever
-- received, so it never went away. The counters now also give the messages received and not yet
-- read by the account (read state of 20261108050525). « received_messages » is kept for readers
-- that still use it.
begin;

-- Own read state only: the confirmations table itself stays closed to members.
create function public.message_read_by_me(p_message_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.message_read_confirmations r where r.message_id = p_message_id and r.reader_id = auth.uid());
$$;
revoke all on function public.message_read_by_me(uuid) from public, anon, authenticated, service_role;
grant execute on function public.message_read_by_me(uuid) to authenticated;

-- Latest version: 20261107223700.
create or replace function public.client_workspace_counters()
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
begin
  if actor is null or not exists (select 1 from public.profiles where id = actor and role = 'client') then
    raise insufficient_privilege;
  end if;
  return (
    with owned as not materialized (select id, status from public.interventions where client_id = actor),
    received as (select m.id from owned i join public.messages m on m.intervention_id = i.id where m.author_id <> actor)
    select jsonb_build_object(
      'active_interventions', (select count(*) from owned where status not in ('paid', 'cancelled')),
      'received_messages', (select count(*) from received),
      'unread_messages', (select count(*) from received r where not public.message_read_by_me(r.id))
    )
  );
end;
$$;
revoke all on function public.client_workspace_counters() from public, anon, authenticated, service_role;
grant execute on function public.client_workspace_counters() to authenticated;

commit;
