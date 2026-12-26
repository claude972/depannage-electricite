// The notification migrations (20261226110001 onwards) on a database already in use: real migrations up
// to the day before, data, then the rest. A base that is only ever migrated empty proves nothing here.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { asUser, freshDatabase, upgradeDatabase } from "./phase2-lot-a-http-harness.mjs";

const FIRST = "20261226110001_artisan_decisions.sql";
const db = await freshDatabase({ before: FIRST });
const names = ["client", "refused", "edited", "reopened", "approved", "suspended", "admin"];
const u = Object.fromEntries(names.map(n => [n, { id: randomUUID() }]));
const one = async (query, args = []) => (await db.query(query, args)).rows[0];
try {
  for (const n of names)
    await db.query("insert into auth.users(id,email,raw_user_meta_data,email_confirmed_at) values($1,$2,$3,now())",
      [u[n].id, `${n}@example.test`, JSON.stringify({ full_name: n, role: ["client", "admin"].includes(n) ? "client" : "artisan" })]);
  await db.query("update public.profiles set role='admin' where id=$1", [u.admin.id]);
  const statuses = { refused: "changes_requested", edited: "draft", reopened: "changes_requested", approved: "approved", suspended: "suspended" };
  for (const [n, status] of Object.entries(statuses)) {
    await db.query("insert into public.artisan_profiles(user_id) values($1) on conflict do nothing", [u[n].id]);
    await db.query("update public.artisan_profiles set company_name='Essai',siret='12345678901234',address='1 rue Essai 97215',postal_codes=array['97215'],categories=array['panel'],application_status=$2,available=$3 where user_id=$1", [u[n].id, status, n === "approved"]);
  }
  await db.query("update public.profiles set artisan_approved=true where id=$1", [u.approved.id]);
  const decision = (person, payload, minutes) => db.query("insert into public.notifications(recipient_id,kind,title,body,payload,dedupe_key,created_at) values($1,'account_suspended','Décision','Décision',$2,$3,now()-make_interval(mins=>$4))", [person.id, payload, randomUUID(), minutes]);
  for (const n of ["refused", "edited", "reopened"]) await decision(u[n], { application_decision: "request_changes", reason: "Dossier refusé", definitive: true }, 60);
  await decision(u.reopened, { application_decision: "request_changes", reason: "Dossier rouvert", reopened: true }, 30);
  const job = (await one("insert into public.interventions(client_id,category,description,address,postal_code,city,urgency,estimate_min_cents,estimate_max_cents,status,report_evidence_required) values($1,'panel','Le tableau saute souvent.','1 rue Victor Hugo','97215','Rivière-Salée','scheduled',1000,2000,'requested',false) returning id", [u.client.id])).id;
  await db.query("update public.interventions set artisan_id=$2,status='assigned',updated_at=now() where id=$1", [job, u.approved.id]);
  await db.query("insert into public.quotes(intervention_id,artisan_id,lines,subtotal_cents,tax_cents,total_cents,tax_rate) values($1,$2,'[{\"label\":\"Essai\",\"quantity\":1,\"unit_price_cents\":1000}]',1000,85,1085,8.5)", [job, u.approved.id]);
  await db.query("update public.interventions set status='quoted',updated_at=now() where id=$1", [job]);
  await db.query("insert into public.audit_log(actor_id,intervention_id,action) values($1,$2,'admin_reassigned')", [u.admin.id, job]);
  await db.query("insert into public.messages(intervention_id,author_id,body) values($1,$2,'Bonjour.')", [job, u.approved.id]);
  const versions = async () => Object.fromEntries((await db.query("select user_id,application_version v from public.artisan_profiles")).rows.map(r => [r.user_id, r.v]));
  const versionsBefore = await versions(), notesBefore = (await one("select count(*)::int n from public.notifications")).n;

  await upgradeDatabase(db, FIRST);

  const marked = (await db.query("select user_id from public.artisan_profiles where refused_at is not null")).rows.map(r => names.find(n => u[n].id === r.user_id)).sort();
  assert.deepEqual(marked, ["edited", "refused"], "a refusal survives, even when the artisan edited the dossier since");
  await assert.rejects(asUser(db, u.edited, "select to_jsonb(public.submit_artisan_application()) v"), { code: "P0001", message: "Application refused by the operator" });
  assert.deepEqual(await versions(), versionsBefore, "a screen open during the update keeps a valid revision");
  assert.equal((await one("select count(*)::int n from public.notifications")).n, notesBefore, "the update announces nothing");
  const enabled = (await one("select tgenabled from pg_trigger where tgname='artisan_application_version'")).tgenabled;
  assert.equal(enabled, "O");
  // An artisan suspended before the update comes back unavailable, and is told to switch it on.
  await asUser(db, u.admin, "select public.record_artisan_application_decision($1,'reinstate',$2,gen_random_uuid(),null,false) v", [u.suspended.id, versionsBefore[u.suspended.id]]);
  const back = await one("select a.available,n.body from public.artisan_profiles a join public.notifications n on n.recipient_id=a.user_id where a.user_id=$1", [u.suspended.id]);
  assert.equal(back.available, false); assert.match(back.body, /Activez votre disponibilité/);
  assert.equal((await asUser(db, u.client, "select public.client_workspace_counters() v")).unread_messages, 1);
  console.log("PASS: the notification migrations run on a filled database, keep every standing refusal and announce nothing by themselves");
} finally { await db.close(); }
