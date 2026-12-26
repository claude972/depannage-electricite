-- ENT-01: the first site creates the organisation; its real name is now given with it, in the same
-- transaction. An account that already owns an organisation never has it renamed here.
begin;
create function public.create_first_site(p_name text,p_type text,p_address text,p_budget_cents integer,p_organization_name text)
returns public.sites language plpgsql security definer set search_path='' as $$
declare actor uuid=auth.uid();new_name text=btrim(p_organization_name);owned boolean;result public.sites;
begin
 if actor is null then raise insufficient_privilege;end if;
 if new_name is null or char_length(new_name)not between 1 and 160 or new_name~'[[:cntrl:]]'then raise invalid_parameter_value;end if;
 -- Two simultaneous first sites of one account must not create two organisations.
 perform 1 from public.profiles where id=actor for update;if not found then raise insufficient_privilege;end if;
 owned=exists(select 1 from public.organization_members where user_id=actor and role='owner');
 result=public.create_site(p_name,p_type,p_address,p_budget_cents,null);
 if not owned then update public.organizations set name=new_name where id=result.organization_id and owner_id=actor;end if;
 return result;
end;$$;
revoke all on function public.create_first_site(text,text,text,integer,text)from public,anon,authenticated,service_role;
grant execute on function public.create_first_site(text,text,text,integer,text)to authenticated;
commit;
