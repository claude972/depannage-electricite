// Calendar day of the business rules (2026-12-26): the Martinique day, not the UTC day. The server
// clock is never changed: the rules are checked against the local day computed by the database, and
// the patched bodies are read back to prove that no UTC day comparison is left.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { asUser, freshDatabase } from "./phase2-lot-a-http-harness.mjs";

const db = await freshDatabase();
const one = async (query, args = []) => (await db.query(query, args)).rows[0];
const body = async name => (await db.query("select pg_get_functiondef(p.oid) v from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname=$1", [name])).rows.map(r => r.v).join("\n");
try {
  const day = await one("select public.martinique_today()::text today,(now() at time zone 'America/Martinique')::date::text local,(public.martinique_today()-1)::text yesterday,(public.martinique_today()+1)::text tomorrow");
  assert.equal(day.today, day.local);
  // Same offset as the site (lib/features/quote-documents/validity.ts): UTC−4, no daylight saving.
  assert.equal(day.today, new Date(Date.now() - 4 * 3600000).toISOString().slice(0, 10));
  for (const role of ["authenticated", "service_role"]) assert.equal((await one("select has_function_privilege($1,'public.martinique_today()','execute') v", [role])).v, true);
  assert.equal((await one("select has_function_privilege('anon','public.martinique_today()','execute') v")).v, false);

  assert.deepEqual((await one("select public.quote_validity_state($1::date) a,public.quote_validity_state($2::date) b,public.quote_validity_state($3::date) c,public.quote_validity_state(null) d", [day.today, day.yesterday, day.tomorrow])), { a: "valid", b: "expired", c: "valid", d: "unspecified" });
  for (const name of ["quote_validity_state", "set_quote_terms", "guard_quote_validity", "propose_quote_amendment", "decide_quote_amendment"]) {
    const text = await body(name);
    assert.match(text, /public\.martinique_today\(\)/, name);
    assert.doesNotMatch(text, /at time zone 'UTC'/i, name);
  }
  for (const name of ["applicable_contract_quote_grids", "save_availability_rule"]) {
    const text = await body(name);
    assert.match(text, /public\.martinique_today\(\)/, name);
    assert.doesNotMatch(text, /current_date/i, name);
  }
  const snapshot = await body("site_operations_snapshot");
  assert.match(snapshot, /i\.status<>'cancelled' and q\.accepted_at is not null and \(q\.accepted_at at time zone 'America\/Martinique'\)::date between/);
  assert.match(await body("enterprise_professional_overview"), /where q\.status='accepted' and i\.status<>'cancelled'/);
  console.log("PASS: validity, contract grids, availability rules and budget consumption use the Martinique day; cancelled dossiers commit nothing");

  // The same rule, executed: a quote accepted on 31 December at 21:00 local time (1 January, 01:00 UTC)
  // is spent on the year that ends that evening, and no longer counts once its dossier is cancelled.
  const [owner, artisan] = [{ id: randomUUID() }, { id: randomUUID() }];
  for (const [user, role] of [[owner, "manager"], [artisan, "artisan"]])
    await db.query("insert into auth.users(id,email,raw_user_meta_data,email_confirmed_at) values($1,$2,$3,now())", [user.id, `${user.id}@example.test`, JSON.stringify({ full_name: "Essai", role })]);
  await db.exec("set session_replication_role = replica");
  const org = (await one("insert into public.organizations(name,owner_id) values('Essai',$1) returning id", [owner.id])).id;
  await db.query("insert into public.organization_members(organization_id,user_id,role) values($1,$2,'owner')", [org, owner.id]);
  const site = (await one("insert into public.sites(organization_id,name,type,address,budget_cents) values($1,'Bureaux','office','1 rue Essai',100000) returning id", [org])).id;
  const years = {};
  for (const y of [2026, 2027]) years[y] = (await one("insert into public.organization_fiscal_years(organization_id,label,starts_on,ends_on,status,created_by) values($1,$2,$3,$4,'open',$5) returning id", [org, `Exercice ${y}`, `${y}-01-01`, `${y}-12-31`, owner.id])).id;
  const job = (await one("insert into public.interventions(client_id,artisan_id,site_id,category,description,address,postal_code,city,urgency,estimate_min_cents,estimate_max_cents,status,report_evidence_required) values($1,$2,$3,'panel','Le tableau saute souvent.','1 rue Essai','97200','Fort-de-France','scheduled',1000,2000,'accepted',false) returning id", [owner.id, artisan.id, site])).id;
  await db.query("insert into public.quotes(intervention_id,artisan_id,lines,subtotal_cents,tax_cents,total_cents,tax_rate,status,accepted_at) values($1,$2,'[]',1000,85,1085,8.5,'accepted','2027-01-01T01:00:00Z')", [job, artisan.id]);
  const spent = async () => {
    const rows = (await asUser(db, owner, "select public.site_operations_snapshot($1) v", [site])).budget_consumption;
    const committed = (await asUser(db, owner, "select public.enterprise_professional_overview($1) v", [org])).amounts.accepted_commitment_cents;
    return [2026, 2027].map(y => rows.find(r => r.fiscal_year_id === years[y]).accepted_cents).concat(committed);
  };
  assert.deepEqual(await spent(), [1085, 0, 1085]);
  await db.query("update public.interventions set status='cancelled' where id=$1", [job]);
  assert.deepEqual(await spent(), [0, 0, 0]);
  await db.exec("set session_replication_role = origin");
  console.log("PASS: an evening acceptance of 31 December stays in its year; a cancelled dossier commits nothing");

  // Invoice numbers carry the local year, and the counter keeps counting.
  const year = (await one("select extract(year from now() at time zone 'America/Martinique')::int y")).y;
  assert.equal((await one("select public.platform_next_invoice_number('essai','invoice') v")).v, `F${year}-000001`);
  assert.equal((await one("select public.platform_next_invoice_number('essai','invoice') v")).v, `F${year}-000002`);
  assert.equal((await one("select public.platform_next_invoice_number('essai','credit_note') v")).v, `A${year}-000001`);
  assert.match(await body("platform_next_invoice_number"), /extract\(year from now\(\) at time zone 'America\/Martinique'\)/);
  for (const role of ["anon", "authenticated"]) assert.equal((await one("select has_function_privilege($1,'public.platform_next_invoice_number(text,text)','execute') v", [role])).v, false, "grants unchanged by the patch");
  console.log("PASS: invoice and credit-note numbers carry the Martinique year; grants are unchanged");
} finally { await db.close(); }
