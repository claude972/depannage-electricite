-- ENT-03: the organisation overview counted the budget, approvals and deadlines of archived sites. An
-- archived site keeps its own figures when it is the one asked for.
create or replace function public.enterprise_professional_overview(p_organization uuid,p_site uuid default null)
returns jsonb language plpgsql stable security invoker set search_path=''as $$
declare actor uuid=auth.uid();today date=(statement_timestamp()at time zone'America/Martinique')::date;result jsonb;
begin
 if actor is null or not exists(select 1 from public.profiles where id=actor and role='manager')then raise insufficient_privilege;end if;
 if p_organization is null then raise invalid_parameter_value;end if;
 if not exists(select 1 from public.organization_members where organization_id=p_organization and user_id=actor)
 or(p_site is not null and not exists(select 1 from public.sites where id=p_site and organization_id=p_organization))then raise no_data_found;end if;
 with visible_sites as materialized(select s.id,s.budget_cents from public.sites s where s.organization_id=p_organization and(s.id=p_site or(p_site is null and s.archived_at is null))),
 accepted as materialized(
  select q.id,q.total_cents::numeric+coalesce((select sum(a.total_cents)::numeric from public.quote_amendments a
   where a.base_quote_id=q.id and a.intervention_id=q.intervention_id and a.artisan_id=q.artisan_id and a.status='accepted'),0)total
  from public.quotes q join public.interventions i on i.id=q.intervention_id join visible_sites s on s.id=i.site_id where q.status='accepted'
 )
 select jsonb_build_object('organization_id',p_organization,'site_id',p_site,
  'counts',jsonb_build_object(
   'approvals_pending',(select count(*)from public.approvals a join visible_sites s on s.id=a.site_id where a.status='pending'),
   'deadlines30',(select count(*)from public.compliance_records c join visible_sites s on s.id=c.site_id where c.status<>'completed'and c.due_on between today and today+30)),
  'amounts',jsonb_build_object('accepted_commitment_cents',(select coalesce(sum(total),0)from accepted),
    'reference_budget_cents',(select coalesce(sum(budget_cents::numeric),0)from visible_sites),'currency','eur'),
  'window',jsonb_build_object('from',today,'to',today+30,'time_zone','America/Martinique'),'captured_at',statement_timestamp())into result;
 if(result#>>'{amounts,accepted_commitment_cents}')::numeric not between 0 and 9007199254740991
 or(result#>>'{amounts,reference_budget_cents}')::numeric not between 0 and 9007199254740991 then raise exception 'Aggregate unavailable'using errcode='P0003';end if;
 return result;
end;$$;

-- ENT-01: an organisation is created with a generic name when its first site is saved. Its owner can
-- now give it its real name (shown to members, in invitations and in reports).
create function public.rename_organization(p_organization_id uuid,p_name text) returns void
language plpgsql security definer set search_path='' as $$
declare org public.organizations; new_name text=btrim(p_name);
begin
 if auth.uid() is null then raise insufficient_privilege; end if;
 if p_organization_id is null or new_name is null or char_length(new_name) not between 1 and 160 or new_name~'[[:cntrl:]]' then raise invalid_parameter_value; end if;
 select * into org from public.organizations where id=p_organization_id for update;
 if not found or org.owner_id is distinct from auth.uid() then raise insufficient_privilege; end if;
 if org.name=new_name then return; end if;
 perform public.consume_action('organization_rename',10);
 update public.organizations set name=new_name where id=p_organization_id;
 insert into public.organization_membership_events(organization_id,actor_id,action) values(p_organization_id,auth.uid(),'organization_renamed');
end;$$;
revoke all on function public.rename_organization(uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.rename_organization(uuid,text) to authenticated;
