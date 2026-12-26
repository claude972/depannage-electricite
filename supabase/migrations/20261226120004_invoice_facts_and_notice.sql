-- Invoices, VAT exemption note and warranty availability (audit of 26 December 2026: p6.7, p6.9,
-- p6.10, donnees.13).
--
--  - p6.7: the readiness check names whose billing details are missing and proposes the address of
--    the dossier; a client records its own billing name and address; the requesters are told when
--    their invoice is issued (the artisan for a commission invoice).
--  - p6.10: the date of the work, the date and the method of the settlement are frozen beside the
--    invoice when it is issued. They live in their own table: the register row, its fingerprint and
--    the version of the documents already issued do not change.
--  - donnees.13: an artisan records its VAT exemption note; it is frozen in the issuer of its quote
--    documents and beside its invoices at 0 %. Missing, it is a warning, never a refusal.
--  - p6.9: one command says where the warranty of a dossier stands (not finished, awaiting the
--    settlement, open until a date, over), with the rule request_warranty already applies.
begin;

-- donnees.13 --------------------------------------------------------------------------------------
alter table public.artisan_profiles add column vat_exemption_note text
 check (vat_exemption_note is null or (char_length(vat_exemption_note) between 3 and 200 and vat_exemption_note !~ '[[:cntrl:]]'));

create function public.set_artisan_vat_exemption_note(p_note text) returns public.artisan_profiles
language plpgsql security definer set search_path='' as $$
declare note text=nullif(regexp_replace(coalesce(p_note,''),'^[[:space:]]+|[[:space:]]+$','','g'),''); result public.artisan_profiles;
begin
 perform public.guard_artisan_self_edit();
 if note is not null and (char_length(note) not between 3 and 200 or note ~ '[[:cntrl:]]') then raise invalid_parameter_value; end if;
 update public.artisan_profiles set vat_exemption_note=note,updated_at=now() where user_id=auth.uid() returning * into result;
 if not found then raise no_data_found; end if;
 return result;
end; $$;
revoke all on function public.set_artisan_vat_exemption_note(text) from public,anon,authenticated,service_role;
grant execute on function public.set_artisan_vat_exemption_note(text) to authenticated;

do $$
declare definition text; marker text;
begin
 definition=pg_get_functiondef('public.quote_document_issuer(uuid)'::regprocedure);
 marker='''missing'',to_jsonb(missing),''missing_optional'',to_jsonb(optional));';
 if length(definition)-length(replace(definition,marker,''))<>length(marker) then
  raise exception 'quote_document_issuer changed: review this migration';
 end if;
 -- The key exists only when the artisan recorded a note: the other documents keep their content.
 execute replace(definition,marker,'''missing'',to_jsonb(missing),''missing_optional'',to_jsonb(optional))
  ||case when a.vat_exemption_note is null then ''{}''::jsonb else jsonb_build_object(''vat_exemption_note'',a.vat_exemption_note) end;');
end $$;

-- p6.10 -------------------------------------------------------------------------------------------
create table public.platform_invoice_facts(
 invoice_id uuid primary key references public.platform_invoices(id),
 service_completed_at timestamptz,
 payment_settled_at timestamptz,
 payment_method text check (payment_method is null or payment_method in ('stripe','on_site_declared')),
 vat_exemption_note text check (vat_exemption_note is null or char_length(vat_exemption_note) between 3 and 200),
 created_at timestamptz not null default now()
);
alter table public.platform_invoice_facts enable row level security;
revoke all on public.platform_invoice_facts from public,anon,authenticated;
create trigger platform_invoice_facts_frozen before update or delete on public.platform_invoice_facts
 for each row execute function public.platform_deny_mutation();

-- Read by whoever may read the invoice: the finance operators and its parties.
create function public.invoice_facts(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare facts public.platform_invoice_facts;
begin
 if p_id is null or not (public.has_platform_scope('finance_read') or public.customer_invoice_authorized(p_id)) then raise no_data_found; end if;
 select * into facts from public.platform_invoice_facts where invoice_id=p_id;
 if not found then return null; end if;
 return jsonb_build_object('service_completed_at',facts.service_completed_at,'payment_settled_at',facts.payment_settled_at,
  'payment_method',facts.payment_method,'vat_exemption_note',facts.vat_exemption_note);
end; $$;
revoke all on function public.invoice_facts(uuid) from public,anon,authenticated,service_role;
grant execute on function public.invoice_facts(uuid) to authenticated;

-- p6.7: « Facture disponible ». Stored under payment_confirmed (the closed list of kinds), with
-- its own subject so the screens label it for what it is.
create function public.notify_invoice_issued(p_invoice_id uuid) returns void
language plpgsql security definer set search_path='' as $$
declare i public.platform_invoices; job public.interventions; org uuid;
begin
 select * into i from public.platform_invoices where id=p_invoice_id and kind='invoice';
 if not found then return; end if;
 select * into job from public.interventions where id=i.intervention_id;
 if job.site_id is not null then select s.organization_id into org from public.sites s where s.id=job.site_id; end if;
 if i.basis='service' then
  perform public.notify_requesters(job.id,'payment_confirmed','Facture disponible',
   'La facture '||i.number||' de votre intervention est disponible dans votre dossier.',
   'invoice_issued:'||i.id::text,job.id,org,job.site_id,auth.uid(),
   jsonb_build_object('subject','invoice_issued','invoice_id',i.id,'number',i.number));
 elsif i.recipient->>'profile_id' is not null then
  perform public.notify((i.recipient->>'profile_id')::uuid,'payment_confirmed','Facture de commission disponible',
   'La facture de commission '||i.number||' est disponible dans vos documents.',
   'invoice_issued:'||i.id::text,job.id,null,null,auth.uid(),
   jsonb_build_object('subject','invoice_issued','invoice_id',i.id,'number',i.number));
 end if;
end; $$;
revoke all on function public.notify_invoice_issued(uuid) from public,anon,authenticated,service_role;

do $$
declare definition text; marker text;
begin
 definition=pg_get_functiondef('public.platform_invoice_readiness(text,uuid)'::regprocedure);
 marker='''ledger_entry_id'',fee.id));';
 if length(definition)-length(replace(definition,marker,''))<>length(marker) then
  raise exception 'platform_invoice_readiness changed: review this migration';
 end if;
 execute replace(definition,marker,'''ledger_entry_id'',fee.id,
  ''billing_subject'',case when p_basis<>''service'' then null
   when org is not null and (billing.subject_id is null or billing.subject_kind=''organization'') then jsonb_build_object(''subject_kind'',''organization'',''subject_id'',org,
    ''name'',(select o.name from public.organizations o where o.id=org),''suggested_address'',service_address,''recorded'',billing.subject_id is not null)
   else jsonb_build_object(''subject_kind'',''profile'',''subject_id'',job.client_id,
    ''name'',(select p.full_name from public.profiles p where p.id=job.client_id),''suggested_address'',service_address,''recorded'',billing.subject_id is not null) end,
  ''service_completed_at'',job.completed_at,''payment_settled_at'',pay.paid_at,''payment_method'',pay.method,
  ''vat_exemption_note'',case when p_basis=''service'' and tax_rate=0 then artisan.vat_exemption_note end),
  ''warnings'',to_jsonb(case when p_basis=''service'' and tax_rate=0 and artisan.vat_exemption_note is null then array[''vat_exemption_note_missing''] else ''{}''::text[] end));');

 definition=pg_get_functiondef('public.platform_issue_invoice(uuid,text,uuid)'::regprocedure);
 marker=' perform public.platform_audit_write(''invoice_issued''';
 if length(definition)-length(replace(definition,marker,''))<>length(marker) then
  raise exception 'platform_issue_invoice changed: review this migration';
 end if;
 execute replace(definition,marker,' insert into public.platform_invoice_facts(invoice_id,service_completed_at,payment_settled_at,payment_method,vat_exemption_note)
  values(row.id,(preview->>''service_completed_at'')::timestamptz,(preview->>''payment_settled_at'')::timestamptz,preview->>''payment_method'',preview->>''vat_exemption_note'');
 perform public.notify_invoice_issued(row.id);
'||marker);
end $$;

-- p6.7: the client keeps its own billing name and address. Company numbers stay with the finance
-- operators; an invoice already issued keeps the details frozen in it.
create function public.read_own_billing_contact() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare me public.profiles; contact public.platform_billing_contacts; last_address text;
begin
 select * into me from public.profiles where id=auth.uid();
 if not found then raise insufficient_privilege; end if;
 select * into contact from public.platform_billing_contacts where subject_kind='profile' and subject_id=me.id;
 select j.address||', '||j.postal_code||' '||j.city into last_address from public.interventions j where j.client_id=me.id order by j.created_at desc,j.id desc limit 1;
 return jsonb_build_object(
  'contact',case when contact.subject_id is null then null else jsonb_build_object('legal_name',contact.legal_name,'address',contact.address,'version',contact.version,'updated_at',contact.updated_at) end,
  'suggested',jsonb_build_object('legal_name',nullif(trim(me.full_name),''),'address',last_address));
end; $$;
revoke all on function public.read_own_billing_contact() from public,anon,authenticated,service_role;
grant execute on function public.read_own_billing_contact() to authenticated;

create function public.set_own_billing_contact(p_legal_name text,p_address text,p_expected_version integer default null) returns jsonb
language plpgsql security definer set search_path='' as $$
#variable_conflict use_variable
declare me public.profiles; current public.platform_billing_contacts; row public.platform_billing_contacts; legal_name text; address text;
begin
 select * into me from public.profiles where id=auth.uid();
 if not found or me.role not in ('client','manager') then raise insufficient_privilege; end if;
 legal_name=regexp_replace(p_legal_name,'^[[:space:]]+|[[:space:]]+$','','g'); address=regexp_replace(p_address,'^[[:space:]]+|[[:space:]]+$','','g');
 if legal_name is null or address is null or char_length(legal_name) not between 1 and 160 or char_length(address) not between 5 and 500
  or (p_expected_version is not null and p_expected_version<1) then raise invalid_parameter_value; end if;
 perform public.consume_action('own_billing_contact',10);
 select * into current from public.platform_billing_contacts where subject_kind='profile' and subject_id=me.id for update;
 if found then
  if p_expected_version is null or p_expected_version<>current.version or current.version=2147483647 then raise exception 'Billing contact revision changed' using errcode='P0001'; end if;
  update public.platform_billing_contacts set legal_name=legal_name,address=address,version=version+1,updated_by=me.id,updated_at=now() where subject_kind='profile' and subject_id=me.id returning * into row;
 else
  if p_expected_version is not null then raise exception 'Billing contact revision changed' using errcode='P0001'; end if;
  insert into public.platform_billing_contacts(subject_kind,subject_id,legal_name,address,updated_by) values('profile',me.id,legal_name,address,me.id) returning * into row;
 end if;
 perform public.platform_audit_write('billing_contact_updated','invoice','profile:'||me.id::text,jsonb_build_object('version',row.version,'by_subject',true,
  'previous',case when current.subject_id is null then null else jsonb_build_object('legal_name',current.legal_name,'address',current.address) end));
 return jsonb_build_object('contact',jsonb_build_object('legal_name',row.legal_name,'address',row.address,'version',row.version,'updated_at',row.updated_at));
end; $$;
revoke all on function public.set_own_billing_contact(text,text,integer) from public,anon,authenticated,service_role;
grant execute on function public.set_own_billing_contact(text,text,integer) to authenticated;

-- p6.9 --------------------------------------------------------------------------------------------
-- Same rule as request_warranty: a settled dossier, for one year after the end of the work.
create function public.warranty_availability(p_intervention_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare job public.interventions; done boolean;
begin
 if p_intervention_id is null or not public.can_access_intervention(p_intervention_id) then raise no_data_found; end if;
 select * into job from public.interventions where id=p_intervention_id;
 done=job.completed_at is not null and job.status in ('completed','paid');
 return jsonb_build_object(
  'state',case when not done then 'not_completed' when job.status<>'paid' then 'awaiting_payment'
   when job.completed_at+interval '1 year'>=now() then 'open' else 'expired' end,
  'open_until',case when done then job.completed_at+interval '1 year' end,
  'requests_enabled',public.warranty_requests_enabled());
end; $$;
revoke all on function public.warranty_availability(uuid) from public,anon,authenticated,service_role;
grant execute on function public.warranty_availability(uuid) to authenticated;

commit;
