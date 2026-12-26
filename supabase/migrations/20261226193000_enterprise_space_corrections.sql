-- Enterprise space: approvals of closed quotes and restoration of an archived site.
-- Signatures and grants of existing functions do not change.
begin;

-- An approval stays stored as « pending » when its quote is refused, replaced, withdrawn or when the
-- dossier is cancelled. Nobody can decide it any more: it is no longer counted as waiting.
do $$
declare f record; definition text; patched text; changed integer=0;
begin
 for f in select p.oid from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='enterprise_professional_overview' loop
  definition=pg_get_functiondef(f.oid);
  patched=replace(definition,'join visible_sites s on s.id=a.site_id where a.status=''pending''',
   'join visible_sites s on s.id=a.site_id join public.quotes q on q.id=a.quote_id and q.status=''sent'' join public.interventions i on i.id=q.intervention_id and i.status=''quoted'' where a.status=''pending''');
  if patched<>definition then execute patched; changed=changed+1; end if;
 end loop;
 if changed<>1 then raise exception 'Pending approvals patch changed % function(s), expected 1',changed using errcode='P0001'; end if;
end $$;

-- Restoration: same versioned, replayable and audited command as the other site settings.
alter table public.site_settings_commands drop constraint site_settings_commands_action_check;
alter table public.site_settings_commands add constraint site_settings_commands_action_check check (action in ('save','archive','restore'));
create or replace function public.write_site_settings(
  p_site_id uuid, p_command_id uuid, p_expected_version integer, p_action text, p_values jsonb
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  site public.sites;
  previous public.site_settings_commands;
  snapshot jsonb;
begin
  if actor is null then raise insufficient_privilege; end if;
  if p_site_id is null or p_command_id is null or p_expected_version is null
    or p_expected_version not between 1 and 2147483646 or p_action is null or p_action not in ('save','archive','restore') then
    raise invalid_parameter_value;
  end if;
  if not public.can_access_site(p_site_id) then raise no_data_found; end if;
  perform public.lock_site_access(p_site_id);
  select * into site from public.sites where id = p_site_id for update;
  if not found or not public.can_access_site(p_site_id) then raise no_data_found; end if;
  if not public.can_manage_site(p_site_id) then raise insufficient_privilege; end if;

  select * into previous from public.site_settings_commands where id = p_command_id;
  if found then
    if previous.actor_id <> actor or previous.site_id <> p_site_id or previous.expected_version <> p_expected_version
      or previous.action <> p_action or previous.inputs is distinct from p_values then
      raise exception 'Site settings command conflict' using errcode = 'P0001';
    end if;
    return previous.result;
  end if;
  -- A mistaken archive can be undone by the owner of the organisation, nobody else.
  if p_action = 'restore' and not exists (
    select 1 from public.organizations where id = site.organization_id and owner_id = actor
  ) then raise insufficient_privilege; end if;
  if site.settings_version <> p_expected_version or (site.archived_at is null) = (p_action = 'restore') then
    raise exception 'Site settings version conflict or archived site' using errcode = 'P0001';
  end if;

  if p_action = 'archive' then
    if p_values is not null then raise invalid_parameter_value; end if;
    if exists (
      select 1 from public.interventions where site_id = p_site_id and status not in ('completed','paid','cancelled')
    ) then
      raise exception 'Site still has open interventions' using errcode = 'P0001';
    end if;
    update public.sites set archived_at = clock_timestamp(), settings_version = settings_version + 1
      where id = p_site_id returning * into site;
  elsif p_action = 'restore' then
    if p_values is not null then raise invalid_parameter_value; end if;
    update public.sites set archived_at = null, settings_version = settings_version + 1
      where id = p_site_id returning * into site;
  else
    if jsonb_typeof(p_values) is distinct from 'object' then raise invalid_parameter_value; end if;
    if (p_values - array['name','address','access_notes','opening_hours']) <> '{}'::jsonb
      or jsonb_typeof(p_values->'name') is distinct from 'string'
      or jsonb_typeof(p_values->'address') is distinct from 'string'
      or jsonb_typeof(p_values->'access_notes') is distinct from 'string'
      or char_length(btrim(p_values->>'name')) not between 1 and 160
      or char_length(btrim(p_values->>'address')) not between 5 and 500
      or char_length(btrim(p_values->>'access_notes')) > 2000
      or not public.valid_site_hours(p_values->'opening_hours') then raise invalid_parameter_value; end if;

    update public.sites set name = btrim(p_values->>'name'), address = btrim(p_values->>'address'),
      access_notes = btrim(p_values->>'access_notes'), opening_hours = p_values->'opening_hours',
      settings_version = settings_version + 1
      where id = p_site_id returning * into site;
  end if;

  perform public.consume_action('site_settings', 20);
  snapshot = to_jsonb(site);
  insert into public.site_settings_commands (id, site_id, actor_id, expected_version, action, inputs, result)
    values (p_command_id, p_site_id, actor, p_expected_version, p_action, p_values, snapshot);
  insert into public.audit_log(actor_id, action)
    values (actor, 'site_settings:' || p_action || ':' || p_site_id::text || ':' || site.settings_version::text);
  return snapshot;
end;
$$;

commit;
