-- Back-office search, assignment and names (audit of 26 December 2026: p5.1, p5.2, p5.5, p5.o3).
--
--  - p5.1: the back-office searches ignore accents and case (« eloise » finds « Éloïse », « evier »
--    finds « évier »). The folding is the same on both sides of the comparison.
--  - p5.2: an assignment refused by a rule says which one (not approved, unavailable, outside the
--    served postal codes, skill not offered, mission already declined) instead of « no access »;
--    the administration reads the same answer for a list of artisans before choosing.
--  - p5.5, p5.o3: the administration and the support operators read the name and role of the
--    accounts they deal with (requester of a support ticket, author of a decision).
begin;

create function public.search_fold(p_text text) returns text language sql immutable set search_path='' as $$
 select lower(regexp_replace(normalize(replace(replace(replace(replace(coalesce(p_text,''),'œ','oe'),'Œ','oe'),'æ','ae'),'Æ','ae'),NFKD),'[\u0300-\u036F]','','g'));
$$;
revoke all on function public.search_fold(text) from public,anon,authenticated,service_role;
grant execute on function public.search_fold(text) to authenticated,service_role;

-- PostgREST computed fields used by the directory and dossier filters. The unnamed table-row
-- parameter keeps them out of the RPC surface and the source rows retain their RLS.
create or replace function public.directory_profile_name(public.profiles)
returns text language sql immutable set search_path = '' as $$
  select public.search_fold($1.full_name);
$$;
create function public.directory_organization_name(public.organizations)
returns text language sql immutable set search_path = '' as $$
  select public.search_fold($1.name);
$$;
revoke all on function public.directory_organization_name(public.organizations) from public, anon, authenticated, service_role;
grant execute on function public.directory_organization_name(public.organizations) to authenticated;
create function public.admin_search_text(public.interventions)
returns text language sql immutable set search_path = '' as $$
  select public.search_fold(concat_ws(' ', $1.description, $1.address, $1.city, $1.postal_code));
$$;
revoke all on function public.admin_search_text(public.interventions) from public, anon, authenticated, service_role;
grant execute on function public.admin_search_text(public.interventions) to authenticated;

-- p5.2: why this artisan cannot receive this dossier, or null. Same rules as before, one name each.
create function public.admin_assignment_refusal(p_id uuid,p_artisan_id uuid) returns text
language plpgsql stable security definer set search_path='' as $$
declare job public.interventions; account public.profiles; dossier public.artisan_profiles;
begin
 select * into job from public.interventions where id=p_id;
 select * into account from public.profiles where id=p_artisan_id;
 select * into dossier from public.artisan_profiles where user_id=p_artisan_id;
 if job.id is null or account.id is null or account.role<>'artisan' or not account.artisan_approved
  or dossier.user_id is null or dossier.application_status<>'approved' then return 'artisan_not_approved'; end if;
 if account.id=job.client_id then return 'artisan_is_requester'; end if;
 if not dossier.available then return 'artisan_unavailable'; end if;
 if not (job.postal_code=any(dossier.postal_codes)) then return 'artisan_out_of_zone'; end if;
 if not (job.category=any(dossier.categories)) then return 'artisan_missing_skill'; end if;
 if exists(select 1 from public.mission_declines d where d.intervention_id=job.id and d.artisan_id=p_artisan_id) then return 'artisan_declined'; end if;
 return null;
end; $$;
revoke all on function public.admin_assignment_refusal(uuid,uuid) from public,anon,authenticated,service_role;

do $$
declare definition text; patched text;
 marker text=' if p_artisan_id is not null and not exists(select 1 from public.profiles p join public.artisan_profiles a on a.user_id=p.id where p.id=p_artisan_id and p.id<>job.client_id and p.role=''artisan'' and p.artisan_approved and a.application_status=''approved'' and a.available and job.postal_code=any(a.postal_codes) and job.category=any(a.categories) and not exists(select 1 from public.mission_declines d where d.intervention_id=job.id and d.artisan_id=p_artisan_id)) then raise insufficient_privilege; end if;';
begin
 definition=pg_get_functiondef('public.reassign_intervention_before_active_work_guard(uuid,uuid,text)'::regprocedure);
 if length(definition)-length(replace(definition,marker,''))<>length(marker) then
  raise exception 'Assignment patch of reassign_intervention_before_active_work_guard does not match exactly once' using errcode='P0001';
 end if;
 patched=replace(definition,marker,' if p_artisan_id is not null and public.admin_assignment_refusal(p_id,p_artisan_id) is not null then
  raise exception using message=public.admin_assignment_refusal(p_id,p_artisan_id),errcode=''P0001'';
 end if;');
 execute patched;
 -- The outer command refused an account that is not an artisan as « no access »: same named answer.
 definition=pg_get_functiondef('public.reassign_intervention(uuid,uuid,text)'::regprocedure);
 marker='  if not found then raise insufficient_privilege; end if;';
 if length(definition)-length(replace(definition,marker,''))<>length(marker) then
  raise exception 'Assignment patch of reassign_intervention does not match exactly once' using errcode='P0001';
 end if;
 execute replace(definition,marker,'  if not found then raise exception ''artisan_not_approved'' using errcode=''P0001''; end if;');
end $$;

-- Read before choosing: for each artisan, what the dossier would answer, with what explains it.
create function public.admin_assignment_candidates(p_id uuid,p_artisan_ids uuid[]) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if not public.is_admin() then raise insufficient_privilege; end if;
 if p_id is null or p_artisan_ids is null or cardinality(p_artisan_ids)>100 then raise invalid_parameter_value; end if;
 if not exists(select 1 from public.interventions where id=p_id) then raise no_data_found; end if;
 return coalesce((select jsonb_agg(jsonb_build_object(
   'artisan_id',p.id,
   'refusal',public.admin_assignment_refusal(p_id,p.id),
   'available',coalesce(a.available,false),
   'postal_codes',coalesce(to_jsonb(a.postal_codes),'[]'::jsonb),
   'categories',coalesce(to_jsonb(a.categories),'[]'::jsonb),
   'capacity_reached',a.user_id is not null and not artisan_capacity_private.has_slot(a.user_id,a.capacity_limit)) order by p.id)
  from public.profiles p left join public.artisan_profiles a on a.user_id=p.id
  where p.id=any(p_artisan_ids) and p.role='artisan'),'[]'::jsonb);
end; $$;
revoke all on function public.admin_assignment_candidates(uuid,uuid[]) from public,anon,authenticated,service_role;
grant execute on function public.admin_assignment_candidates(uuid,uuid[]) to authenticated;

-- p5.5, p5.o3: names and roles of accounts, for the administration (any account) and for the
-- support operators (only accounts that wrote to the support, and the administration's own).
create function public.platform_account_labels(p_ids uuid[]) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare admin boolean=public.is_admin();
begin
 if not admin and not public.has_platform_scope('support_read') then raise insufficient_privilege; end if;
 if p_ids is null or cardinality(p_ids)>200 then raise invalid_parameter_value; end if;
 return coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'name',p.full_name,'role',p.role) order by p.id)
  from public.profiles p
  where p.id=any(p_ids) and (admin or p.role='admin' or exists(select 1 from public.support_tickets t where t.creator_id=p.id))),'[]'::jsonb);
end; $$;
revoke all on function public.platform_account_labels(uuid[]) from public,anon,authenticated,service_role;
grant execute on function public.platform_account_labels(uuid[]) to authenticated;

commit;
