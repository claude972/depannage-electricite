begin;

-- Native push: one device per account, on the existing outbox (gate, opt-in, scope and « one attempt »
-- rules unchanged). The chosen device replaces the chosen browser and conversely, so that a
-- notification has a single recipient. Signing out deletes the session, hence the device.
create table notification_delivery_private.native_push_enrollments (
  recipient_id uuid primary key references public.profiles(id) on delete cascade,
  session_id uuid not null references auth.sessions(id) on delete cascade,
  token text not null unique check (token ~ '^ExponentPushToken\[[A-Za-z0-9_-]{10,100}\]$'),
  platform text not null check (platform in ('ios', 'android')),
  enrolled_at timestamptz not null default clock_timestamp()
);
create index native_push_enrollments_session on notification_delivery_private.native_push_enrollments(session_id);
alter table notification_delivery_private.native_push_enrollments enable row level security;
revoke all on notification_delivery_private.native_push_enrollments from public, anon, authenticated, service_role;

create function notification_delivery_private.revoke_native_push_preference()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.push_enabled and not new.push_enabled then
    delete from notification_delivery_private.native_push_enrollments where recipient_id = new.user_id;
  end if;
  return new;
end;
$$;
revoke all on function notification_delivery_private.revoke_native_push_preference() from public, anon, authenticated, service_role;
create trigger revoke_native_push_preference after update of push_enabled on public.notification_preferences
for each row execute function notification_delivery_private.revoke_native_push_preference();

create function notification_delivery_private.browser_replaces_device()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.session_id is not null then
    delete from notification_delivery_private.native_push_enrollments where recipient_id = new.recipient_id;
  end if;
  return new;
end;
$$;
revoke all on function notification_delivery_private.browser_replaces_device() from public, anon, authenticated, service_role;
create trigger browser_replaces_device after insert or update of session_id on notification_delivery_private.push_enrollments
for each row execute function notification_delivery_private.browser_replaces_device();

create function public.native_push_enrollment(p_actor uuid, p_session uuid, p_action text, p_token text default null, p_platform text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  d notification_delivery_private.native_push_enrollments;
  allowed boolean;
  enabled boolean;
begin
  if not exists (select 1 from auth.sessions s join auth.users u on u.id = s.user_id
    where s.id = p_session and s.user_id = p_actor and not coalesce(u.is_anonymous, false)
      and (s.not_after is null or s.not_after > clock_timestamp())) then raise insufficient_privilege; end if;
  if p_action is null or p_action not in ('read', 'register', 'remove') then raise invalid_parameter_value; end if;
  if p_action <> 'read' then
    perform 1 from public.profiles where id = p_actor for update;
    if not found then raise insufficient_privilege; end if;
    perform 1 from public.notification_preferences where user_id = p_actor for share;
  end if;
  select coalesce((select push_enabled from public.notification_preferences where user_id = p_actor), false) into allowed;
  select coalesce((select c.enabled from notification_delivery_private.control c), false) into enabled;
  if p_action = 'register' then
    if not enabled or not allowed then raise insufficient_privilege; end if;
    if p_token is null or p_platform is null then raise invalid_parameter_value; end if;
    -- A shared phone: the token follows the account that is signed in now.
    delete from notification_delivery_private.native_push_enrollments where token = p_token and recipient_id <> p_actor;
    update notification_delivery_private.push_enrollments set session_id = null where recipient_id = p_actor and session_id is not null;
    insert into notification_delivery_private.native_push_enrollments(recipient_id, session_id, token, platform)
    values (p_actor, p_session, p_token, p_platform)
    on conflict (recipient_id) do update set session_id = excluded.session_id, token = excluded.token,
      platform = excluded.platform, enrolled_at = clock_timestamp();
  elsif p_action = 'remove' then
    delete from notification_delivery_private.native_push_enrollments where recipient_id = p_actor and session_id = p_session;
  end if;
  select * into d from notification_delivery_private.native_push_enrollments where recipient_id = p_actor;
  return jsonb_build_object('opted_in', allowed, 'dispatch_enabled', enabled,
    'device', case when d.recipient_id is null then 'none' when d.session_id = p_session then 'current' else 'other' end);
end;
$$;
revoke all on function public.native_push_enrollment(uuid, uuid, text, text, text) from public, anon, authenticated, service_role;
grant execute on function public.native_push_enrollment(uuid, uuid, text, text, text) to service_role;

-- Same single attempt as the browser channel: the provider gives no durable deduplication.
create function public.claim_native_push()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  item notification_delivery_private.outbox;
  target notification_delivery_private.native_push_enrollments;
begin
  if not exists (select 1 from notification_delivery_private.control where enabled) then return null; end if;
  select * into item from notification_delivery_private.outbox
  where channel = 'push' and ((provider is null and status = 'pending' and attempts = 0 and exists (
      select 1 from public.notifications n join notification_delivery_private.native_push_enrollments d on d.recipient_id = n.recipient_id
      where n.id = outbox.notification_id))
    or (provider = 'expo' and status = 'sending' and lease_until <= clock_timestamp()))
  order by created_at, id limit 1 for update skip locked;
  if not found then return null; end if;
  if item.status = 'sending' then
    update notification_delivery_private.outbox set status = 'uncertain', may_have_been_accepted = true,
      lease_token = null, lease_until = null, updated_at = clock_timestamp() where id = item.id;
    return jsonb_build_object('skipped', true);
  end if;
  select d.* into target from public.notifications n
  join notification_delivery_private.native_push_enrollments d on d.recipient_id = n.recipient_id
  join auth.sessions s on s.id = d.session_id and s.user_id = d.recipient_id
  where n.id = item.notification_id and n.read_at is null
    and (s.not_after is null or s.not_after > clock_timestamp())
    and d.enrolled_at <= item.created_at and item.created_at > clock_timestamp() - interval '5 minutes';
  if not found or not exists (select 1 from notification_delivery_private.control where enabled and generation = item.activation_generation)
    or not notification_delivery_private.eligible(item.notification_id, 'push') then
    update notification_delivery_private.outbox set status = 'cancelled', retry_stopped = true,
      updated_at = clock_timestamp() where id = item.id;
    return jsonb_build_object('skipped', true);
  end if;
  update notification_delivery_private.outbox set status = 'sending', provider = 'expo', attempts = 1,
    retry_stopped = true, lease_token = gen_random_uuid(), lease_until = clock_timestamp() + interval '60 seconds',
    updated_at = clock_timestamp() where id = item.id returning * into item;
  return jsonb_build_object('id', item.id, 'lease_token', item.lease_token, 'token', target.token);
end;
$$;
revoke all on function public.claim_native_push() from public, anon, authenticated, service_role;
grant execute on function public.claim_native_push() to service_role;

create function public.finish_native_push(p_id uuid, p_lease uuid, p_outcome text, p_token text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if p_outcome is null or p_outcome not in ('accepted', 'failed', 'expired', 'uncertain') or p_token is null then raise invalid_parameter_value; end if;
  update notification_delivery_private.outbox set status = case when p_outcome = 'expired' then 'failed' else p_outcome end,
    may_have_been_accepted = p_outcome in ('accepted', 'uncertain'), lease_token = null, lease_until = null, updated_at = clock_timestamp()
  where id = p_id and provider = 'expo' and channel = 'push' and status = 'sending' and lease_token = p_lease and lease_until > clock_timestamp();
  if not found then return false; end if;
  if p_outcome = 'expired' then
    delete from notification_delivery_private.native_push_enrollments where token = p_token;
  end if;
  return true;
end;
$$;
revoke all on function public.finish_native_push(uuid, uuid, text, text) from public, anon, authenticated, service_role;
grant execute on function public.finish_native_push(uuid, uuid, text, text) to service_role;

commit;
