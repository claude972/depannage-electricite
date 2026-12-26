-- Administration and second factor (audit of 26 December 2026: securite.3, p6.o3, p6.2).
--
--  - securite.3: once an administrator or an operator has a verified second factor, a session opened
--    with the password alone (aal1) holds no administration right: is_admin() and
--    has_platform_scope() answer false, so every reading and every command of the administration is
--    closed until the code is given. An account without any verified factor keeps working as before:
--    nobody is locked out by this migration.
--  - p6.o3: invoices, credit notes, billing contacts, disputes, review contestations, platform
--    settings, the published service area and the warranty terms require the code (aal2), as refunds
--    already do.
--  - p6.2: the commission cannot be set above 5 000 basis points; the reason given for a change of
--    setting is kept in the journal.
begin;

-- A verified second factor exists for the caller. Supabase Auth keeps the factors in
-- auth.mfa_factors; an installation without that table has none.
create function public.platform_mfa_enrolled() returns boolean
language plpgsql stable security definer set search_path='' as $$
begin
 if auth.uid() is null or to_regclass('auth.mfa_factors') is null then return false; end if;
 return exists(select 1 from auth.mfa_factors f where f.user_id=auth.uid() and f.status::text='verified');
end; $$;
revoke all on function public.platform_mfa_enrolled() from public,anon,authenticated,service_role;

-- True when the account has no factor to pass, or when the session passed it (aal2).
create function public.platform_session_trusted() returns boolean
language plpgsql stable security definer set search_path='' as $$
begin
 if not public.platform_mfa_enrolled() then return true; end if;
 return coalesce((select auth.jwt()->>'aal')='aal2',false);
end; $$;
revoke all on function public.platform_session_trusted() from public,anon,authenticated,service_role;

create or replace function public.is_admin() returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.profiles where id=auth.uid() and role='admin') and public.platform_session_trusted();
$$;

create or replace function public.has_platform_scope(p_scope text) returns boolean language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and (public.is_admin() or (public.platform_session_trusted() and exists(select 1 from public.platform_operator_grants g where g.user_id=auth.uid() and g.scope=p_scope and g.status='active')));
$$;

-- For the commands that test the administrator role by themselves: an administrator or operator
-- whose session must still pass the second factor is told so (PT403), like require_platform_mfa().
create function public.require_platform_step_up() returns void
language plpgsql stable security definer set search_path='' as $$
begin
 if public.platform_session_trusted() then return; end if;
 if exists(select 1 from public.profiles where id=auth.uid() and role='admin')
  or exists(select 1 from public.platform_operator_grants g where g.user_id=auth.uid() and g.status='active') then
  raise sqlstate 'PT403' using message='platform_mfa_required';
 end if;
end; $$;
revoke all on function public.require_platform_step_up() from public,anon,authenticated,service_role;

-- The caller's own rights. `mfa.enrolled`: a verified factor exists. `mfa.step_up_required`: the
-- account is an administrator or an operator, and its rights are closed until the code is given.
create or replace function public.platform_access() returns jsonb language plpgsql stable security definer set search_path='' as $$
#variable_conflict use_variable
declare enrolled boolean=public.platform_mfa_enrolled(); trusted boolean=public.platform_session_trusted(); privileged boolean;
begin
 if auth.uid() is null then raise insufficient_privilege; end if;
 privileged=exists(select 1 from public.profiles where id=auth.uid() and role='admin')
  or exists(select 1 from public.platform_operator_grants where user_id=auth.uid() and status='active');
 return jsonb_build_object('super_admin',public.is_admin(),
  'scopes',case when trusted then (select coalesce(jsonb_agg(scope order by scope),'[]'::jsonb) from public.platform_operator_grants where user_id=auth.uid() and status='active') else '[]'::jsonb end,
  'super_admin_count',case when public.is_admin() then (select count(*) from public.profiles where role='admin') else null end,
  'mfa',jsonb_build_object(
   'enrolled',enrolled,
   'verified',enrolled and trusted,
   'step_up_required',privileged and not trusted));
end; $$;

-- p6.2: ceiling on the commission, and the reason of a change kept in the journal. The former
-- three-argument command is replaced (a default keeps existing callers working).
drop function public.platform_set_setting(text,jsonb,integer);
create function public.platform_set_setting(p_key text,p_value jsonb,p_expected_version integer default null,p_reason text default null) returns jsonb language plpgsql security definer set search_path='' as $$
#variable_conflict use_variable
declare current public.platform_settings; row public.platform_settings; reason text=nullif(btrim(coalesce(p_reason,'')),'');
begin
 if not public.is_admin() then raise insufficient_privilege; end if;
 perform public.require_platform_mfa();
 if reason is not null and char_length(reason)>500 then raise invalid_parameter_value; end if;
 if p_key='invoice_issuer' then perform public.platform_validate_issuer(p_value);
 elsif p_key='commission_bps' then
  perform public.platform_validate_commission(p_value);
  if (p_value->>'bps')::integer>5000 then raise exception 'Commission above the ceiling' using errcode='P0001'; end if;
 else raise invalid_parameter_value; end if;
 perform public.consume_action('platform_admin',10);
 select * into current from public.platform_settings where key=p_key for update;
 if found then
  if p_expected_version is null or p_expected_version<>current.version or current.version=2147483647 then raise exception 'Setting revision changed' using errcode='P0001'; end if;
  update public.platform_settings set value=p_value,version=version+1,updated_by=auth.uid(),updated_at=now() where key=p_key returning * into row;
 else
  if p_expected_version is not null then raise exception 'Setting revision changed' using errcode='P0001'; end if;
  insert into public.platform_settings(key,value,updated_by) values(p_key,p_value,auth.uid()) returning * into row;
 end if;
 perform public.platform_audit_write('setting_updated','setting',p_key,jsonb_build_object('previous',case when current.key is null then null else current.value end,'next',p_value,'version',row.version)
  ||case when reason is not null then jsonb_build_object('reason',reason) else '{}'::jsonb end);
 return jsonb_build_object('setting',to_jsonb(row));
end; $$;
revoke execute on function public.platform_set_setting(text,jsonb,integer,text) from public,anon,authenticated;
grant execute on function public.platform_set_setting(text,jsonb,integer,text) to authenticated;

-- The other commands are patched in place, from their current definition: one line after the
-- existing right check, nothing else changes.
do $$
declare patch record; definition text; patched text;
begin
 for patch in select * from (values
  -- p6.o3: the code is required (aal2).
  ('public.platform_issue_invoice(uuid,text,uuid)',' if not public.has_platform_scope(''finance_write'') then raise insufficient_privilege; end if;','public.require_platform_mfa()'),
  ('public.platform_issue_credit_note(uuid,uuid,integer,text)',' if not public.has_platform_scope(''finance_write'') then raise insufficient_privilege; end if;','public.require_platform_mfa()'),
  ('public.platform_set_billing_contact(text,uuid,text,text,text,text,integer)',' if not public.has_platform_scope(''finance_write'') then raise insufficient_privilege; end if;','public.require_platform_mfa()'),
  ('public.platform_decide_dispute(uuid,text,integer,text,text,uuid)',' if not public.has_platform_scope(''finance_write'') then raise insufficient_privilege; end if;','public.require_platform_mfa()'),
  ('public.platform_decide_contestation(uuid,text,text,integer)',' if not public.has_platform_scope(''reviews_moderate'') then raise insufficient_privilege; end if;','public.require_platform_mfa()'),
  ('public.write_coverage(uuid,integer,text,text[])','  if not found then raise insufficient_privilege; end if;','public.require_platform_mfa()'),
  ('public.write_warranty_policy(uuid,integer,text,text,text,integer)',' if not found then raise insufficient_privilege;end if;','public.require_platform_mfa()'),
  -- securite.3: these test the administrator role by themselves; the code is required once enrolled.
  ('public.link_warranty_corrective_intervention(uuid,uuid)','  if not found then raise insufficient_privilege; end if;','public.require_platform_step_up()'),
  ('public.publish_indicative_prices(uuid,integer,integer,text)','if not found then raise insufficient_privilege;end if;','public.require_platform_step_up()'),
  ('public.stage_indicative_prices(uuid,integer,jsonb,text)','if not found then raise insufficient_privilege;end if;','public.require_platform_step_up()'),
  ('public.review_artisan_credential(uuid,uuid,integer,text,text)','  if not found then raise insufficient_privilege; end if;','public.require_platform_step_up()'),
  ('public.write_operator_profile(uuid,integer,text,jsonb)','  if not found then raise insufficient_privilege; end if;','public.require_platform_step_up()'),
  ('public.read_artisan_credential_reviews(uuid,integer)','  if actor is null then raise insufficient_privilege; end if;','public.require_platform_step_up()')
 ) v(signature,marker,guard) loop
  definition=pg_get_functiondef(patch.signature::regprocedure);
  if length(definition)-length(replace(definition,patch.marker,''))<>length(patch.marker) then
   raise exception 'Step-up patch of % does not match exactly once',patch.signature using errcode='P0001';
  end if;
  patched=replace(definition,patch.marker,patch.marker||E'\n perform '||patch.guard||';');
  execute patched;
 end loop;
end $$;

commit;
