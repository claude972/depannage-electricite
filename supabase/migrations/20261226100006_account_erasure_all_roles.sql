-- Execution of an approved erasure request, server side. Until now it only covered « particulier »
-- accounts and could not touch the addresses the user had archived (no role may write that table).
-- These commands are reserved to the application server (service_role); each one states what it did.
-- Financial records (accepted quotes, payments, invoices and their dossiers) are never touched here.
begin;

-- Every saved address of the account, archived or not: neutral values, coordinates removed, archived.
create function public.erase_client_addresses(p_account uuid) returns integer
language plpgsql security definer set search_path='' as $$
declare n integer;
begin
 if p_account is null then raise invalid_parameter_value; end if;
 update public.client_addresses set label='Adresse effacée',first_name='Effacé',last_name='Effacé',address='Adresse effacée',
  postal_code='00000',city='Effacé',latitude=null,longitude=null,geo_source=null,is_preferred=false,
  archived_at=coalesce(archived_at,now()),version=version+1,updated_at=now()
 where user_id=p_account;
 get diagnostics n=row_count;
 return n;
end; $$;

-- Facts the application server cannot read through the API (private schemas, cross-table counts).
create function public.account_erasure_scope(p_account uuid) returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object(
  'payment_customer',exists(select 1 from saved_payment_private.customers c where c.user_id=p_account and c.customer_id is not null),
  'connected_account',exists(select 1 from public.profiles p where p.id=p_account and p.stripe_account_id is not null),
  'owned_organizations',(select coalesce(jsonb_agg(o.name order by o.name),'[]'::jsonb) from public.organizations o where o.owner_id=p_account),
  'memberships',(select count(*) from public.organization_members m join public.organizations o on o.id=m.organization_id where m.user_id=p_account and o.owner_id<>p_account),
  'artisan_open_missions',(select count(*) from public.interventions i where i.artisan_id=p_account and i.status not in ('paid','cancelled')),
  'artisan_financial_records',exists(select 1 from public.quotes q where q.artisan_id=p_account and q.status='accepted'),
  'team_members',(select count(*) from public.provider_teams t join public.provider_team_members m on m.team_id=t.id where t.owner_id=p_account and m.user_id<>p_account and m.active));
$$;

-- An artisan account: approval and availability withdrawn, planning removed, and — unless accepted
-- quotes exist, whose documents name the company — the company details blanked. Refused while a
-- mission is not closed or while the artisan's team still has members. Returns the storage paths of
-- the credential files, which the server then deletes (their review history keeps its rows).
create function public.erase_artisan_account(p_account uuid,p_keep_company boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare rules integer; entries integer; declined integer;
begin
 if p_account is null or p_keep_company is null then raise invalid_parameter_value; end if;
 perform 1 from public.profiles where id=p_account and role='artisan' for update;
 if not found then raise exception 'Not an artisan account' using errcode='P0001'; end if;
 perform 1 from public.artisan_profiles where user_id=p_account for update;
 if exists(select 1 from public.interventions where artisan_id=p_account and status not in ('paid','cancelled')) then
  raise exception 'Artisan has open missions' using errcode='P0001'; end if;
 if exists(select 1 from public.provider_teams t join public.provider_team_members m on m.team_id=t.id where t.owner_id=p_account and m.user_id<>p_account and m.active) then
  raise exception 'Artisan team has members' using errcode='P0001'; end if;
 update public.provider_team_members m set active=false,removed_at=now(),version=m.version+1
  where m.user_id=p_account and m.active and not exists(select 1 from public.provider_teams t where t.id=m.team_id and t.owner_id=p_account);
 update public.profiles set artisan_approved=false where id=p_account;
 update public.artisan_profiles set available=false,application_status='suspended',
  company_name=case when p_keep_company then company_name else '' end,
  siret=case when p_keep_company then siret else '' end,
  legal_status=case when p_keep_company then legal_status else '' end,
  employee_count=case when p_keep_company then employee_count else 0 end,
  address=case when p_keep_company then address else '' end,
  postal_codes='{}',categories='{}',updated_at=now()
 where user_id=p_account;
 delete from mission_radius_private.preferences where artisan_id=p_account;
 delete from public.artisan_availability_rules where artisan_id=p_account;
 get diagnostics rules=row_count;
 delete from public.artisan_planning_entries where artisan_id=p_account;
 get diagnostics entries=row_count;
 -- Free text written by the artisan when declining or giving back a mission.
 update public.mission_declines set reason='' where artisan_id=p_account and reason<>'';
 get diagnostics declined=row_count;
 return jsonb_build_object('company_kept',p_keep_company,'planning',rules+entries,'decline_reasons',declined,
  'credential_files',(select coalesce(jsonb_agg(d.path order by d.path),'[]'::jsonb) from public.artisan_credentials c join public.documents d on d.id=c.document_id where c.user_id=p_account));
end; $$;

-- A member leaves the organisations they do not own. An owner must transfer ownership first.
create function public.remove_account_memberships(p_account uuid) returns integer
language plpgsql security definer set search_path='' as $$
declare n integer;
begin
 if p_account is null then raise invalid_parameter_value; end if;
 if exists(select 1 from public.organizations where owner_id=p_account) then
  raise exception 'Account owns an organization' using errcode='P0001'; end if;
 delete from public.organization_members where user_id=p_account;
 get diagnostics n=row_count;
 return n;
end; $$;

revoke all on function public.erase_client_addresses(uuid),public.account_erasure_scope(uuid),public.erase_artisan_account(uuid,boolean),public.remove_account_memberships(uuid) from public,anon,authenticated,service_role;
grant execute on function public.erase_client_addresses(uuid),public.account_erasure_scope(uuid),public.erase_artisan_account(uuid,boolean),public.remove_account_memberships(uuid) to service_role;

commit;
