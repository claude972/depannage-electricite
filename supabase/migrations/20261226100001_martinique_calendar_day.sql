-- The calendar day of a business rule is the day in Martinique, as printed on the documents
-- (« valable jusqu'au … inclus », « émis le … »). Until now several rules compared with the UTC day,
-- which ends at 20:00 local time: a quote valid « until today » was refused in the evening, an invoice
-- of 31 December evening took a number of the next year, a quote accepted that evening fell into the
-- next fiscal year. Existing function bodies are patched in place (pg_get_functiondef), so every other
-- rule, owner and grant stays exactly as deployed. Each patch is counted: a body that no longer
-- contains the expected text stops the migration instead of being skipped.
begin;

create function public.martinique_today() returns date language sql stable set search_path='' as $$
 select (now() at time zone 'America/Martinique')::date;
$$;
revoke all on function public.martinique_today() from public,anon,authenticated,service_role;
grant execute on function public.martinique_today() to authenticated,service_role;

do $$
declare
 patch record; f record; definition text; patched text; changed integer;
begin
 for patch in select * from (values
  -- Quote and amendment validity: valid through the last local day.
  (array['quote_validity_state','set_quote_terms','guard_quote_validity','propose_quote_amendment','decide_quote_amendment'],
   '(now() at time zone ''UTC'')::date','public.martinique_today()',5),
  -- Contract grids: start and end days are local days.
  (array['applicable_contract_quote_grids'],'current_date','public.martinique_today()',1),
  -- A new availability rule starts on the local day.
  (array['save_availability_rule'],'coalesce(p_valid_from,current_date)','coalesce(p_valid_from,public.martinique_today())',1),
  -- Budget consumption: fiscal year of the local acceptance day; a cancelled dossier commits nothing.
  (array['site_operations_snapshot'],
   'on i.site_id=p_site_id and q.accepted_at is not null and (q.accepted_at at time zone ''UTC'')::date between',
   'on i.site_id=p_site_id and i.status<>''cancelled'' and q.accepted_at is not null and (q.accepted_at at time zone ''America/Martinique'')::date between',1),
  (array['enterprise_professional_overview'],
   'join visible_sites s on s.id=i.site_id where q.status=''accepted''',
   'join visible_sites s on s.id=i.site_id where q.status=''accepted'' and i.status<>''cancelled''',1),
  -- Invoice and credit-note numbers carry the year of the printed (local) issue date.
  (array['platform_next_invoice_number'],'extract(year from now())::integer','extract(year from now() at time zone ''America/Martinique'')::integer',1)
 ) v(names,old_text,new_text,expected) loop
  changed=0;
  for f in select p.oid from pg_proc p join pg_namespace n on n.oid=p.pronamespace
   where n.nspname='public' and p.proname=any(patch.names) order by p.proname,p.oid loop
   definition=pg_get_functiondef(f.oid);
   patched=replace(definition,patch.old_text,patch.new_text);
   if patched<>definition then execute patched; changed=changed+1; end if;
  end loop;
  if changed<>patch.expected then
   raise exception 'Calendar day patch of % changed % function(s), expected %',patch.names,changed,patch.expected using errcode='P0001';
  end if;
 end loop;
end $$;

commit;
