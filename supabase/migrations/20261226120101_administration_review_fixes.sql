-- Corrections found while reviewing migrations 20261226120001 to 20261226120004.
--
--  - securite.3: the second factor is read from auth.mfa_factors by the owner of these functions. If
--    that role cannot read it, every administrator would be refused, or the factor would never be
--    seen: the migration stops and says so. Two internal functions put themselves in the place of an
--    account to read its rights, without any session: the e-mails and pushes of an administrator, and
--    the subscription offers it saves, were refused as soon as it had a second factor.
--  - p3.o1: a required document the administration refused or sent back (its last review) is not a
--    document in force; the artisan links a new one, or the administration accepts it.
--  - p6.7: « Facture disponible » goes to the requesters of an organisation only when the
--    organisation is billed; an invoice made out to one person is announced to that person, the only
--    client allowed to open it. The journal, which is never erased, no longer copies the name and
--    address a client records about itself, and the erasure of an account blanks them.
begin;

do $$
declare reader pg_catalog.pg_roles; factors pg_catalog.pg_class;
begin
 if to_regclass('auth.mfa_factors') is null then return; end if;
 select r.* into strict reader from pg_catalog.pg_roles r join pg_catalog.pg_proc p on p.proowner=r.oid where p.oid='public.platform_mfa_enrolled()'::regprocedure;
 select c.* into strict factors from pg_catalog.pg_class c where c.oid=to_regclass('auth.mfa_factors');
 if not has_table_privilege(reader.oid,factors.oid,'select')
  or (factors.relrowsecurity and not (reader.rolsuper or reader.rolbypassrls or (factors.relowner=reader.oid and not factors.relforcerowsecurity))) then
  raise exception 'The role % cannot read auth.mfa_factors: grant it before opening the administration',reader.rolname using errcode='P0001';
 end if;
end $$;

-- Neither function answers a session: eligible() decides whether the recipient of a notification may
-- see its dossier; operator() follows subscription_guard(true), which checked the caller's session.
do $$
declare definition text; target regprocedure; before text; after text;
begin
 for target,before,after in values
  ('notification_delivery_private.eligible(uuid,text)'::regprocedure,'jsonb_build_object(''sub'',n.recipient_id,''role'',''authenticated'')','jsonb_build_object(''sub'',n.recipient_id,''role'',''authenticated'',''aal'',''aal2'')'),
  ('subscription_private.operator(uuid)'::regprocedure,'jsonb_build_object(''sub'',p_actor)','jsonb_build_object(''sub'',p_actor,''aal'',''aal2'')') loop
  definition=pg_get_functiondef(target);
  if length(definition)-length(replace(definition,before,''))<>length(before) then
   raise exception '% changed: review this migration',target using errcode='P0001';
  end if;
  execute replace(definition,before,after);
 end loop;
end $$;

-- Codes: siret_key, credential_missing:<kind>, credential_expired:<kind>, credential_refused:<kind>.
create or replace function public.artisan_application_blockers(p_user_id uuid,p_with_siret boolean default true) returns text[]
language plpgsql stable security definer set search_path='' as $$
declare missing text[]='{}'; required text; current public.artisan_credentials; verdict text;
begin
 if p_with_siret and not coalesce(public.siret_key_valid((select siret from public.artisan_profiles where user_id=p_user_id)),false) then
  missing=array_append(missing,'siret_key');
 end if;
 foreach required in array array['registration','liability','qualification'] loop
  select * into current from public.artisan_credentials where user_id=p_user_id and kind=required order by created_at desc,id desc limit 1;
  if not found then missing=array_append(missing,'credential_missing:'||required); continue; end if;
  select r.decision into verdict from public.artisan_credential_reviews r where r.credential_id=current.id order by r.version desc limit 1;
  if verdict in ('rejected','changes_requested') then missing=array_append(missing,'credential_refused:'||required);
  elsif current.expires_on is not null and current.expires_on<public.martinique_today() then missing=array_append(missing,'credential_expired:'||required);
  end if;
 end loop;
 return missing;
end; $$;
revoke all on function public.artisan_application_blockers(uuid,boolean) from public,anon,authenticated,service_role;

create or replace function public.notify_invoice_issued(p_invoice_id uuid) returns void
language plpgsql security definer set search_path='' as $$
declare i public.platform_invoices; job public.interventions; org uuid; facts jsonb; body text;
begin
 select * into i from public.platform_invoices where id=p_invoice_id and kind='invoice';
 if not found then return; end if;
 select * into job from public.interventions where id=i.intervention_id;
 facts=jsonb_build_object('subject','invoice_issued','invoice_id',i.id,'number',i.number);
 if i.basis='service' then
  body='La facture '||i.number||' de votre intervention est disponible dans votre dossier.';
  if i.recipient->>'subject_kind'='profile' then
   perform public.notify((i.recipient->>'subject_id')::uuid,'payment_confirmed','Facture disponible',body,'invoice_issued:'||i.id::text,job.id,null,null,auth.uid(),facts);
  else
   select s.organization_id into org from public.sites s where s.id=job.site_id;
   perform public.notify_requesters(job.id,'payment_confirmed','Facture disponible',body,'invoice_issued:'||i.id::text,job.id,org,job.site_id,auth.uid(),facts);
  end if;
 elsif i.recipient->>'profile_id' is not null then
  perform public.notify((i.recipient->>'profile_id')::uuid,'payment_confirmed','Facture de commission disponible',
   'La facture de commission '||i.number||' est disponible dans vos documents.','invoice_issued:'||i.id::text,job.id,null,null,auth.uid(),facts);
 end if;
end; $$;
revoke all on function public.notify_invoice_issued(uuid) from public,anon,authenticated,service_role;

do $$
declare definition text; marker text=',''by_subject'',true,
  ''previous'',case when current.subject_id is null then null else jsonb_build_object(''legal_name'',current.legal_name,''address'',current.address) end));';
begin
 definition=pg_get_functiondef('public.set_own_billing_contact(text,text,integer)'::regprocedure);
 if length(definition)-length(replace(definition,marker,''))<>length(marker) then
  raise exception 'set_own_billing_contact changed: review this migration' using errcode='P0001';
 end if;
 execute replace(definition,marker,',''by_subject'',true));');
end $$;

-- Erasure of an account: its billing name and address are blanked, unless a settled dossier still
-- waits for its invoice (they are then needed to issue it). Invoices already issued keep theirs.
create function public.erase_billing_contact(p_account uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare n integer;
begin
 if p_account is null then raise invalid_parameter_value; end if;
 perform 1 from public.platform_billing_contacts where subject_kind='profile' and subject_id=p_account for update;
 if not found then return jsonb_build_object('erased',0,'kept',false); end if;
 if exists(select 1 from public.interventions j join public.quotes q on q.intervention_id=j.id join public.payments p on p.quote_id=q.id and p.status='paid'
  where j.client_id=p_account and not exists(select 1 from public.platform_invoices i where i.payment_id=p.id and i.kind='invoice' and i.basis='service')) then
  return jsonb_build_object('erased',0,'kept',true);
 end if;
 update public.platform_billing_contacts set legal_name='Compte effacé',address='Adresse effacée',siret=null,vat_number=null,version=version+1,updated_at=now()
 where subject_kind='profile' and subject_id=p_account;
 get diagnostics n=row_count;
 return jsonb_build_object('erased',n,'kept',false);
end; $$;
revoke all on function public.erase_billing_contact(uuid) from public,anon,authenticated,service_role;
grant execute on function public.erase_billing_contact(uuid) to service_role;

commit;
