// Amendments and site approvals (2026-12-26): over the threshold, an amendment is accepted by an
// approver of the organisation — never refused for ever (simple rule), never accepted without
// control (advanced circuit). Real migrations on an isolated PGlite.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { asUser, freshDatabase } from "./phase2-lot-a-http-harness.mjs";

const db = await freshDatabase();
const [owner, manager, artisan, viewer] = [1, 2, 3, 4].map(() => ({ id: randomUUID() }));
const one = async (query, args = []) => (await db.query(query, args)).rows[0];
const lines = '[{"label":"Essai","quantity":1,"unit_price_cents":1000}]';
const refused = (promise, pattern) => assert.rejects(promise, error => { assert.match(`${error.code} ${error.message}`, pattern); return true; });
try {
  for (const [user, role] of [[owner, "manager"], [manager, "manager"], [artisan, "artisan"], [viewer, "manager"]])
    await db.query("insert into auth.users(id,email,raw_user_meta_data,email_confirmed_at) values($1,$2,$3,now())", [user.id, `${user.id}@example.test`, JSON.stringify({ full_name: "Essai", role })]);
  const org = (await one("insert into public.organizations(name,owner_id) values('Essai',$1) returning id", [owner.id])).id;
  await db.query("insert into public.organization_members(organization_id,user_id,role) values($1,$2,'owner'),($1,$3,'manager'),($1,$4,'viewer')", [org, owner.id, manager.id, viewer.id]);
  const site = (await one("insert into public.sites(organization_id,name,type,address,budget_cents) values($1,'Bureaux','office','1 rue Essai',100000) returning id", [org])).id;
  // Accepted quote of `quote` cents and one proposed amendment of `extra` cents, written without triggers.
  async function proposed(quote, extra) {
    await db.exec("set session_replication_role = replica");
    const job = (await one("insert into public.interventions(client_id,artisan_id,site_id,category,description,address,postal_code,city,urgency,estimate_min_cents,estimate_max_cents,status,report_evidence_required) values($1,$2,$3,'panel','Le tableau saute souvent.','1 rue Essai','97200','Fort-de-France','scheduled',1000,2000,'accepted',false) returning id", [manager.id, artisan.id, site])).id;
    const q = (await one(`insert into public.quotes(intervention_id,artisan_id,lines,subtotal_cents,tax_cents,total_cents,tax_rate,status,accepted_at) values($1,$2,'${lines}',$3,0,$3,0,'accepted',now()) returning id`, [job, artisan.id, quote])).id;
    const id = (await one(`insert into public.quote_amendments(intervention_id,base_quote_id,artisan_id,version,reason,lines,subtotal_cents,tax_rate,tax_cents,total_cents) values($1,$2,$3,1,'Essai','${lines}',$4,0,0,$4) returning id`, [job, q, artisan.id, extra])).id;
    await db.exec("set session_replication_role = origin");
    return id;
  }
  const decide = (user, id, decision = "accepted") => asUser(db, user, "select public.decide_quote_amendment($1,$2,'') v", [id, decision]);
  const approvals = async id => (await one("select count(*)::int n from public.professional_audit where subject_id=$1 and action='amendment_approved_over_threshold'", [id])).n;

  // No rule: the requester decides alone, nothing is recorded as an approval.
  let id = await proposed(80000, 5000);
  assert.equal((await decide(manager, id)).status, "accepted");
  assert.equal(await approvals(id), 0);

  // Simple rule at 500 €, owner required: the base quote is already over the threshold.
  await db.query("insert into public.approval_rules(site_id,threshold_cents,required_role,enabled) values($1,50000,'owner',true)", [site]);
  id = await proposed(80000, 5000);
  await refused(decide(manager, id), /Amendment approval required/);
  assert.equal((await one("select status from public.quote_amendments where id=$1", [id])).status, "proposed");
  assert.equal((await decide(manager, await proposed(80000, 5000), "rejected")).status, "rejected", "rejecting never needs an approver");
  assert.equal((await decide(owner, id)).status, "accepted", "the approver's acceptance is the approval: no dead end");
  assert.equal(await approvals(id), 1);
  // Under the threshold nothing changes; the cumulative amount is what counts.
  assert.equal((await decide(manager, await proposed(30000, 5000))).status, "accepted");
  await refused(decide(manager, await proposed(48000, 5000)), /Amendment approval required/);
  // « manager » required: a manager of the organisation approves.
  await db.query("update public.approval_rules set required_role='manager' where site_id=$1", [site]);
  id = await proposed(80000, 5000);
  assert.equal((await decide(manager, id)).status, "accepted");
  assert.equal(await approvals(id), 1);
  console.log("PASS: simple rule — over the threshold only an approver accepts, and their acceptance is recorded");

  // Advanced circuit (replaces the simple rule): the last step decides the amendment.
  await db.query("insert into public.advanced_approval_policies(site_id,version,enabled,threshold_cents,steps,updated_by) values($1,1,true,100000,$2,$3)", [site, JSON.stringify([{ role: "manager" }, { role: "owner" }]), owner.id]);
  assert.equal((await decide(manager, await proposed(40000, 5000))).status, "accepted", "under the advanced threshold");
  id = await proposed(40000, 500000);
  await refused(decide(manager, id), /Amendment approval required/);
  assert.equal((await decide(owner, id)).status, "accepted");
  assert.equal(await approvals(id), 1);
  await db.query("update public.advanced_approval_policies set steps=$2 where site_id=$1", [site, JSON.stringify([{ user_id: manager.id }])]);
  assert.equal((await decide(manager, await proposed(40000, 500000))).status, "accepted", "a named final approver");
  // The final approver may be a read-only member, exactly as for a quote: no dead end, and the
  // overview of the dossier announces the same rights as the command.
  await db.query("update public.advanced_approval_policies set steps=$2 where site_id=$1", [site, JSON.stringify([{ role: "manager" }, { user_id: viewer.id }])]);
  const rights = async (user, id) => {
    const view = await asUser(db, user, "select public.quote_documents_overview((select intervention_id from public.quote_amendments where id=$1)) v", [id]);
    const { can_decide, can_accept } = view.quotes[0].amendments[0].permissions;
    return [can_decide, can_accept];
  };
  id = await proposed(40000, 500000);
  assert.deepEqual([await rights(manager, id), await rights(viewer, id), await rights(artisan, id)], [[true, false], [true, true], [false, false]]);
  await refused(decide(manager, id), /Amendment approval required/);
  await refused(decide(artisan, id), /42501/);
  assert.equal((await decide(viewer, id)).status, "accepted", "a read-only final approver");
  assert.equal(await approvals(id), 1);
  assert.deepEqual(await rights(viewer, id), [false, false], "already decided");
  id = await proposed(40000, 5000);
  assert.deepEqual([await rights(manager, id), await rights(viewer, id)], [[true, true], [false, false]]);
  await refused(decide(viewer, id), /42501/);
  assert.equal((await decide(manager, id)).status, "accepted");
  assert.equal((await one("select has_function_privilege('authenticated','public.amendment_approval_state(uuid,uuid)','execute') v")).v, false);
  // A disabled circuit falls back to the simple rule.
  await db.query("update public.advanced_approval_policies set enabled=false where site_id=$1", [site]);
  await db.query("update public.approval_rules set required_role='owner' where site_id=$1", [site]);
  await refused(decide(manager, await proposed(80000, 5000)), /Amendment approval required/);
  console.log("PASS: advanced circuit — an amendment over the threshold needs the final approver; no silent acceptance");
} finally { await db.close(); }
