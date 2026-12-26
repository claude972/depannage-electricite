// Calendar day of the business rules (2026-12-26): the Martinique day, not the UTC day. The server
// clock is never changed: the rules are checked against the local day computed by the database, and
// the patched bodies are read back to prove that no UTC day comparison is left.
import assert from "node:assert/strict";
import { freshDatabase } from "./phase2-lot-a-http-harness.mjs";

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

  // Invoice numbers carry the local year, and the counter keeps counting.
  const year = (await one("select extract(year from now() at time zone 'America/Martinique')::int y")).y;
  assert.equal((await one("select public.platform_next_invoice_number('essai','invoice') v")).v, `F${year}-000001`);
  assert.equal((await one("select public.platform_next_invoice_number('essai','invoice') v")).v, `F${year}-000002`);
  assert.equal((await one("select public.platform_next_invoice_number('essai','credit_note') v")).v, `A${year}-000001`);
  assert.match(await body("platform_next_invoice_number"), /extract\(year from now\(\) at time zone 'America\/Martinique'\)/);
  for (const role of ["anon", "authenticated"]) assert.equal((await one("select has_function_privilege($1,'public.platform_next_invoice_number(text,text)','execute') v", [role])).v, false, "grants unchanged by the patch");
  console.log("PASS: invoice and credit-note numbers carry the Martinique year; grants are unchanged");
} finally { await db.close(); }
