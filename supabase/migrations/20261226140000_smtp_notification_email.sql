begin;

-- Notification e-mails through the server's own SMTP account (provider « smtp »). SMTP offers no
-- deduplication key: once a message may have left, it is never sent again. Resend is unchanged.
create index external_outbox_smtp_recent on notification_delivery_private.outbox(updated_at) where provider = 'smtp';

-- Too old, already read, or an unread message of the same dossier was already announced by e-mail.
create function notification_delivery_private.smtp_unneeded(p_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select item.created_at <= clock_timestamp() - interval '12 hours'
    or n.read_at is not null
    or (n.kind in ('message_received', 'support_replied') and exists (
      select 1 from notification_delivery_private.outbox sent
      join public.notifications m on m.id = sent.notification_id
      where m.recipient_id = n.recipient_id and m.kind = n.kind and m.read_at is null
        and m.intervention_id is not distinct from n.intervention_id
        and m.support_ticket_id is not distinct from n.support_ticket_id
        and sent.id <> item.id and sent.provider = 'smtp' and sent.status in ('sending', 'accepted', 'uncertain')
        and sent.created_at > clock_timestamp() - interval '24 hours'))
  from notification_delivery_private.outbox item
  join public.notifications n on n.id = item.notification_id
  where item.id = p_id;
$$;
revoke all on function notification_delivery_private.smtp_unneeded(uuid) from public, anon, authenticated, service_role;

create or replace function public.claim_external_notification(p_channel text, p_provider text, p_idempotent boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r notification_delivery_private.outbox;
begin
  if p_channel is null or p_channel not in ('email', 'push') or p_provider is null or p_provider !~ '^[a-zA-Z0-9_.-]{1,80}$'
    or p_idempotent is null or (not p_idempotent and (p_provider <> 'smtp' or p_channel <> 'email')) then raise invalid_parameter_value; end if;
  if not exists (select 1 from notification_delivery_private.control where enabled) then return null; end if;
  -- One bounded candidate; expired sending is never silently classified as not sent.
  select * into r from notification_delivery_private.outbox where not retry_stopped and channel = p_channel and (provider is null or provider = p_provider)
    and ((status in ('pending', 'uncertain') and attempts < 3 and next_attempt_at <= clock_timestamp()) or (status in ('leased', 'sending') and lease_until <= clock_timestamp()))
    order by next_attempt_at, created_at, id for update skip locked limit 1;
  if not found then return null; end if;
  if r.status = 'sending' and (r.attempts >= 3 or p_provider = 'smtp') then
    update notification_delivery_private.outbox set status = 'uncertain', may_have_been_accepted = true, retry_stopped = true, lease_token = null, lease_until = null, updated_at = clock_timestamp() where id = r.id;
    return jsonb_build_object('skipped', true);
  end if;
  if not exists (select 1 from notification_delivery_private.control where enabled and generation = r.activation_generation)
    or not notification_delivery_private.eligible(r.notification_id, r.channel)
    or (p_provider = 'smtp' and notification_delivery_private.smtp_unneeded(r.id)) then
    update notification_delivery_private.outbox set status = case when r.status in ('sending', 'uncertain') or r.may_have_been_accepted then 'uncertain' else 'cancelled' end, may_have_been_accepted = r.status in ('sending', 'uncertain') or r.may_have_been_accepted, retry_stopped = true, lease_token = null, lease_until = null, updated_at = clock_timestamp() where id = r.id;
    return jsonb_build_object('skipped', true);
  end if;
  update notification_delivery_private.outbox set status = 'leased', may_have_been_accepted = r.status in ('sending', 'uncertain') or r.may_have_been_accepted, provider = p_provider, lease_token = gen_random_uuid(), lease_until = clock_timestamp() + interval '60 seconds', updated_at = clock_timestamp() where id = r.id returning * into r;
  return jsonb_build_object('id', r.id, 'lease_token', r.lease_token);
end;
$$;

create or replace function public.finish_external_notification(p_id uuid, p_lease uuid, p_outcome text, p_reference text default null)
returns boolean language plpgsql security definer set search_path = '' as $$
declare r notification_delivery_private.outbox;
begin
  if p_outcome is null or p_outcome not in ('accepted', 'retryable', 'failed', 'uncertain') or (p_outcome = 'accepted' and (p_reference is null or char_length(p_reference) not between 1 and 200)) or (p_outcome <> 'accepted' and p_reference is not null) then raise invalid_parameter_value; end if;
  select * into r from notification_delivery_private.outbox where id = p_id for update;
  if not found or r.status <> 'sending' or r.lease_token is distinct from p_lease or r.lease_until <= clock_timestamp() then return false; end if;
  update notification_delivery_private.outbox set status = case when p_outcome = 'retryable' then case when attempts < 3 then 'pending' else case when may_have_been_accepted then 'uncertain' else 'failed' end end when p_outcome = 'failed' and may_have_been_accepted then 'uncertain' else p_outcome end,
    retry_stopped = p_outcome = 'failed' or attempts >= 3 or (p_outcome = 'uncertain' and provider = 'smtp'),
    may_have_been_accepted = may_have_been_accepted or p_outcome in ('accepted', 'uncertain'), provider_reference = p_reference, lease_token = null, lease_until = null,
    -- A mail server that asks to wait is given time: 15 then 30 minutes.
    next_attempt_at = clock_timestamp() + case when provider = 'smtp' then attempts * interval '15 minutes' else interval '60 seconds' end,
    updated_at = clock_timestamp() where id = p_id;
  return true;
end;
$$;

-- Last check before the SMTP send: verified address of the recipient, event kind and dossier id only.
-- Never a title, a text, an amount, a name or a postal address.
create function public.authorize_smtp_notification(p_id uuid, p_lease uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  item notification_delivery_private.outbox;
  result jsonb;
begin
  select * into item from notification_delivery_private.outbox where id = p_id for update;
  if not found or item.channel <> 'email' or item.provider is distinct from 'smtp'
    or item.status <> 'sending' or item.lease_token is distinct from p_lease
    or item.lease_until <= clock_timestamp()
    or not exists (select 1 from notification_delivery_private.control
                   where enabled and generation = item.activation_generation)
    or not notification_delivery_private.eligible(item.notification_id, 'email') then
    return null;
  end if;
  select jsonb_build_object('address', u.email, 'kind', n.kind, 'intervention_id', n.intervention_id,
    'support_ticket_id', n.support_ticket_id, 'subject', n.payload->>'subject', 'event', n.payload->>'event') into result
  from public.notifications n join auth.users u on u.id = n.recipient_id
  where n.id = item.notification_id and n.read_at is null and u.email_confirmed_at is not null
    and char_length(u.email) <= 254 and u.email !~ '[[:space:][:cntrl:]]';
  return result;
end;
$$;
revoke all on function public.authorize_smtp_notification(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.authorize_smtp_notification(uuid, uuid) to service_role;

-- Sends still allowed now under the caller's hourly and daily limits (sliding windows, every attempt counts).
create function public.smtp_notification_allowance(p_hour integer, p_day integer)
returns integer language plpgsql stable security definer set search_path = '' as $$
declare sent_hour integer; sent_day integer;
begin
  if p_hour is null or p_day is null or p_hour not between 1 and 100000 or p_day not between 1 and 100000 then raise invalid_parameter_value; end if;
  select count(*) filter (where updated_at > clock_timestamp() - interval '1 hour'), count(*) into sent_hour, sent_day
  from notification_delivery_private.outbox
  where provider = 'smtp' and attempts > 0 and updated_at > clock_timestamp() - interval '24 hours';
  return greatest(0, least(p_hour - sent_hour, p_day - sent_day));
end;
$$;
revoke all on function public.smtp_notification_allowance(integer, integer) from public, anon, authenticated, service_role;
grant execute on function public.smtp_notification_allowance(integer, integer) to service_role;

-- Same dispatcher, with the smtp provider, the site's address inside the server's private network, and
-- no more calls for rows too old to be sent (a channel left without any provider).
create or replace function notification_delivery_private.dispatch_due()
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  dispatch_origin text;
  dispatch_secret text;
  candidate_channel text;
  queued_count integer := 0;
  checked_role text;
  checked_relation regclass;
  checked_at timestamptz := clock_timestamp();
begin
  if current_user <> 'postgres' then
    raise insufficient_privilege;
  end if;

  if not exists (select 1 from notification_delivery_private.control where enabled)
    or not pg_try_advisory_xact_lock(hashtextextended('scheduler:external-notification-dispatch', 0)) then
    return 0;
  end if;

  if to_regclass('vault.decrypted_secrets') is null
    or to_regclass('net.http_request_queue') is null
    or to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') is null then
    raise exception 'Notification dispatch requires Vault and pg_net';
  end if;

  -- The authorization header remains in the pg_net request queue until dispatch.
  foreach checked_relation in array array['vault.decrypted_secrets'::regclass, 'net.http_request_queue'::regclass]
  loop
    foreach checked_role in array array['anon', 'authenticated', 'authenticator', 'service_role']
    loop
      if has_table_privilege(checked_role, checked_relation, 'SELECT,INSERT,UPDATE,DELETE')
        or has_any_column_privilege(checked_role, checked_relation, 'SELECT,INSERT,UPDATE') then
        raise exception 'Notification dispatch requires private Vault and pg_net request storage';
      end if;
    end loop;
  end loop;

  select decrypted_secret into strict dispatch_origin
  from vault.decrypted_secrets where name = 'depannage_notification_dispatch_origin';
  select decrypted_secret into strict dispatch_secret
  from vault.decrypted_secrets where name = 'depannage_notification_dispatch_secret';

  if dispatch_origin is null
    or char_length(dispatch_origin) > 261
    or (dispatch_origin !~ '^https://([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$'
      and dispatch_origin !~ '^http://(site|host\.docker\.internal):[0-9]{2,5}$')
    or dispatch_secret is null
    or char_length(dispatch_secret) not between 32 and 256
    or dispatch_secret !~ '^[A-Za-z0-9_-]+$' then
    raise exception 'Invalid notification dispatch configuration';
  end if;

  for candidate_channel in
    select distinct item.channel
    from notification_delivery_private.outbox as item
    where not item.retry_stopped
      and (
        (item.channel = 'email' and (item.provider is null or item.provider in ('resend', 'smtp'))
          and item.created_at > checked_at - interval '24 hours'
          and ((item.status in ('pending', 'uncertain') and item.attempts < 3 and item.next_attempt_at <= checked_at)
            or (item.status in ('leased', 'sending') and item.lease_until <= checked_at)))
        or (item.channel = 'push'
          and ((item.provider is null and item.status = 'pending' and item.attempts = 0
              and item.created_at > checked_at - interval '5 minutes')
            or (item.provider = 'webpush' and item.status = 'sending' and item.lease_until <= checked_at)))
      )
  loop
    perform net.http_post(
      url := dispatch_origin || '/api/internal/notifications/' || candidate_channel,
      headers := jsonb_build_object('Authorization', 'Bearer ' || dispatch_secret, 'Content-Type', 'application/json'),
      timeout_milliseconds := 60000
    );
    queued_count := queued_count + 1;
  end loop;

  return queued_count;
end;
$$;

commit;
