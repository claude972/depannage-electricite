-- Proof that a person accepted the terms of use and the message rules when creating the account.
--
-- The signup route refuses an account without the acceptance and passes the accepted version (a
-- date, shared/terms.ts) in the user metadata; the proof is written here, in the transaction that
-- creates the account, with the server's own clock. The version of the published legal notice
-- (platform_public_profile_versions) in force at that moment is kept with it.
-- Nothing is refused at this level: accounts created before, by an older mobile build or by phone
-- simply have no row.
begin;

create table public.terms_acceptances (
 user_id uuid not null references public.profiles(id) on delete cascade,
 version text not null check(version ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
 legal_notice_version integer,
 accepted_at timestamptz not null default now(),
 primary key(user_id,version)
);
alter table public.terms_acceptances enable row level security;
revoke all on public.terms_acceptances from public,anon,authenticated,service_role;
grant select on public.terms_acceptances to authenticated,service_role;
create policy terms_acceptances_read on public.terms_acceptances for select to authenticated using(user_id=auth.uid() or public.is_admin());

-- Latest version: 20261111120100. Only the insertion after the profile is new.
create or replace function public.create_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  given_name text;
  family_name text;
  complete_name text;
  contact_phone text := '';
begin
  if jsonb_typeof(new.raw_user_meta_data->'first_name') = 'string'
    and jsonb_typeof(new.raw_user_meta_data->'last_name') = 'string' then
    given_name := btrim(new.raw_user_meta_data->>'first_name');
    family_name := btrim(new.raw_user_meta_data->>'last_name');
  end if;

  if char_length(given_name) between 1 and 60
    and char_length(family_name) between 1 and 60
    and char_length(given_name || ' ' || family_name) <= 120 then
    complete_name := given_name || ' ' || family_name;
  else
    given_name := null;
    family_name := null;
    complete_name := left(coalesce(nullif(trim(new.raw_user_meta_data->>'full_name'), ''), 'Mon compte'), 120);
  end if;

  if jsonb_typeof(new.raw_user_meta_data->'phone') = 'string'
    and new.raw_user_meta_data->>'phone' ~ '^\+(596|590|33)[1-9][0-9]{8}$' then
    contact_phone := new.raw_user_meta_data->>'phone';
  end if;

  insert into public.profiles (id, role, full_name, first_name, last_name, phone)
  values (new.id,
    case when new.raw_user_meta_data->>'role' in ('artisan','manager') then new.raw_user_meta_data->>'role' else 'client' end,
    complete_name, given_name, family_name, contact_phone);

  if jsonb_typeof(new.raw_user_meta_data->'terms_version') = 'string'
    and new.raw_user_meta_data->>'terms_version' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    insert into public.terms_acceptances (user_id, version, legal_notice_version)
    values (new.id, new.raw_user_meta_data->>'terms_version', (public.read_public_operator_profile()->>'version')::integer);
  end if;
  return new;
end;
$$;

commit;
