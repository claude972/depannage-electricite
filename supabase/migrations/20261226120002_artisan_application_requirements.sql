-- Artisan application (audit of 26 December 2026: p3.2, p3.o1).
--
--  - p3.2: a SIRET is 14 digits whose control key is right (Luhn; the establishments of La Poste,
--    SIREN 356000000, follow their own rule). The key is checked when an application is submitted:
--    dossiers already submitted or approved are left as they are.
--  - p3.o1: the three required documents (registration, liability insurance, qualification) must be
--    present and not expired to submit an application, and again when the administration approves
--    it. The current document of a kind is the last one linked; a document without an end date is
--    not expired.
begin;

create function public.siret_key_valid(p_siret text) returns boolean
language plpgsql immutable set search_path='' as $$
declare total integer=0; plain integer=0; d integer;
begin
 if p_siret is null or p_siret !~ '^[0-9]{14}$' or p_siret='00000000000000' then return false; end if;
 for i in 1..14 loop
  d=substr(p_siret,i,1)::integer;
  plain=plain+d;
  -- Luhn on an even length: every digit in odd position (from the left) is doubled.
  total=total+case when i%2=0 then d when d>4 then d*2-9 else d*2 end;
 end loop;
 return total%10=0 or (left(p_siret,9)='356000000' and plain%5=0);
end; $$;
revoke all on function public.siret_key_valid(text) from public,anon,authenticated,service_role;
grant execute on function public.siret_key_valid(text) to authenticated,service_role;

-- What still prevents an application from being submitted (or, without the SIRET, approved).
-- Codes: siret_key, credential_missing:<kind>, credential_expired:<kind>.
create function public.artisan_application_blockers(p_user_id uuid,p_with_siret boolean default true) returns text[]
language plpgsql stable security definer set search_path='' as $$
declare missing text[]='{}'; required text; current public.artisan_credentials;
begin
 if p_with_siret and not coalesce(public.siret_key_valid((select siret from public.artisan_profiles where user_id=p_user_id)),false) then
  missing=array_append(missing,'siret_key');
 end if;
 foreach required in array array['registration','liability','qualification'] loop
  select * into current from public.artisan_credentials where user_id=p_user_id and kind=required order by created_at desc,id desc limit 1;
  if not found then missing=array_append(missing,'credential_missing:'||required);
  elsif current.expires_on is not null and current.expires_on<public.martinique_today() then missing=array_append(missing,'credential_expired:'||required);
  end if;
 end loop;
 return missing;
end; $$;
revoke all on function public.artisan_application_blockers(uuid,boolean) from public,anon,authenticated,service_role;

-- The artisan reads their own list before submitting; the administration reads the list of a
-- dossier before approving (the SIRET is then judged by the administrator, not by its key).
create function public.read_artisan_application_blockers(p_user_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare target uuid=coalesce(p_user_id,auth.uid());
begin
 if auth.uid() is null then raise insufficient_privilege; end if;
 if target<>auth.uid() and not public.is_admin() then raise insufficient_privilege; end if;
 return jsonb_build_object(
  'submission',to_jsonb(public.artisan_application_blockers(target,true)),
  'approval',to_jsonb(public.artisan_application_blockers(target,false)));
end; $$;
revoke all on function public.read_artisan_application_blockers(uuid) from public,anon,authenticated,service_role;
grant execute on function public.read_artisan_application_blockers(uuid) to authenticated;

create or replace function public.submit_artisan_application() returns public.artisan_profiles language plpgsql security definer set search_path='' as $$
declare missing text[];
begin
 if auth.uid() is null then raise insufficient_privilege; end if;
 if public.artisan_application_refused(auth.uid()) then raise exception 'Application refused by the operator' using errcode='P0001'; end if;
 -- Only a dossier that can be submitted is judged here; the other refusals keep their own answer.
 if exists(select 1 from public.artisan_profiles where user_id=auth.uid() and application_status in ('draft','changes_requested')) then
  missing=public.artisan_application_blockers(auth.uid(),true);
  if cardinality(missing)>0 then
   raise exception 'Artisan application requirements not met' using errcode='P0001',detail=array_to_string(missing,',');
  end if;
 end if;
 return public.submit_artisan_application_before_refusal_guard();
end; $$;

do $$
declare definition text; marker text='  perform public.approve_artisan(p_user_id, p_action in (''approve'', ''reinstate''));'; patched text;
begin
 definition=pg_get_functiondef('public.decide_artisan_application(uuid,text,integer)'::regprocedure);
 if length(definition)-length(replace(definition,marker,''))<>length(marker) then
  raise exception 'Approval patch of decide_artisan_application does not match exactly once' using errcode='P0001';
 end if;
 patched=replace(definition,marker,'  if p_action = ''approve'' and cardinality(public.artisan_application_blockers(p_user_id, false)) > 0 then
    raise exception ''Required credentials missing or expired'' using errcode = ''P0001'',
      detail = array_to_string(public.artisan_application_blockers(p_user_id, false), '','');
  end if;
'||marker);
 execute patched;
end $$;

commit;
