// Report a message, block a person (2026-12-26). Real migrations on an isolated PGlite.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { asUser, freshDatabase } from "./phase2-lot-a-http-harness.mjs";

const db = await freshDatabase();
const [client, artisan, stranger, admin, owner, colleague, viewer] = Array.from({ length: 7 }, () => ({ id: randomUUID() }));
const one = async (query, args = []) => (await db.query(query, args)).rows[0];
const refused = (promise, pattern) => assert.rejects(promise, error => { assert.match(`${error.code} ${error.message}`, pattern); return true; });
const send = (user, job, body = "Bonjour", id = randomUUID()) => asUser(db, user, "select to_jsonb(public.send_message($1,$2,$3)) v", [job, body, id]);
const report = (user, message, reason = "insult", details = "") => asUser(db, user, "select public.report_message($1,$2,$3) v", [message, reason, details]);
const block = (user, message) => asUser(db, user, "select public.block_message_author($1) v", [message]);
const unblock = (user, person) => asUser(db, user, "select public.unblock_user($1) v", [person]);
const safety = (user, job) => asUser(db, user, "select public.conversation_safety($1) v", [job]);
const resetLimits = () => db.exec("delete from public.action_limits");
async function dossier(requester, site = null) {
  await db.exec("set session_replication_role = replica");
  const { id } = await one("insert into public.interventions(client_id,artisan_id,site_id,category,description,address,postal_code,city,urgency,estimate_min_cents,estimate_max_cents,status) values($1,$2,$3,'panel','Le tableau saute souvent.','1 rue Victor Hugo','97215','Rivière-Salée','scheduled',1000,2000,'assigned') returning id", [requester.id, artisan.id, site]);
  await db.exec("set session_replication_role = origin");
  return id;
}
try {
  for (const [user, role, name] of [[client, "client", "Claire Exemple"], [artisan, "artisan", "Alain Exemple"], [stranger, "client", "Autre"], [admin, "client", "Admin"], [owner, "manager", "Odile Exemple"], [colleague, "manager", "Camille Exemple"], [viewer, "manager", "Victor Exemple"]])
    await db.query("insert into auth.users(id,email,raw_user_meta_data,email_confirmed_at) values($1,$2,$3,now())", [user.id, `${user.id}@example.test`, JSON.stringify({ full_name: name, role })]);
  await db.query("update public.profiles set role='admin' where id=$1", [admin.id]);
  await db.query("update public.profiles set artisan_approved=true where id=$1", [artisan.id]);
  const job = await dossier(client), other = await dossier(client);

  // 1. Report: reason, server-written quote, linked request, once per message.
  const insult = await send(artisan, job, "Message déplacé");
  const own = await send(client, job, "Bonjour à vous");
  await refused(report(stranger, insult.id), /P0002/);
  await refused(report(client, own.id), /Message cannot be reported/);
  await refused(report(client, insult.id, "unknown"), /22023/);
  await refused(report(client, insult.id, "other"), /22023/);
  await refused(report(admin, insult.id), /42501/);
  const first = await report(client, insult.id, "insult", " Il insiste. ");
  assert.equal(first.replayed, false);
  assert.deepEqual(await report(client, insult.id, "fraud"), { ticket_id: first.ticket_id, replayed: true });
  const seen = await asUser(db, admin, "select to_jsonb(t)||jsonb_build_object('body',(select body from public.support_messages where ticket_id=t.id)) v from public.support_tickets t where id=$1", [first.ticket_id]);
  assert.equal(seen.intervention_id, job); assert.equal(seen.creator_id, client.id); assert.equal(seen.status, "open");
  assert.match(seen.subject, /^Message signalé, dossier INT-/);
  assert.match(seen.body, /^Motif : Insultes ou menaces\nPrécisions : Il insiste\.\n\nMessage signalé, écrit par Alain Exemple \(artisan\) le \d\d\/\d\d\/\d{4} à \d\d:\d\d, dossier INT-\w+ :\n« Message déplacé »$/);
  // The longest message and details still fit an assistance message.
  const long = await send(artisan, job, "é".repeat(4000));
  await report(client, long.id, "other", "x".repeat(1000));
  const announcement = await asUser(db, admin, "select to_jsonb(public.admin_send_message($1,$2,'Message de la plateforme')) v", [randomUUID(), job]);
  await refused(report(client, announcement.id), /Message cannot be reported/);
  await refused(block(client, announcement.id), /Person cannot be blocked/);
  console.log("PASS: a received message is reported once, with its reason and the server's own quote, to the administration only");

  // 2. Block: the blocked person writes nowhere in the common dossiers; everything else goes on.
  await resetLimits();
  const kept = randomUUID();
  const recorded = await send(artisan, other, "Envoyé avant", kept);
  await refused(block(stranger, insult.id), /P0002/);
  await refused(block(client, own.id), /Person cannot be blocked/);
  assert.deepEqual(await block(client, insult.id), { user_id: artisan.id, blocked: true });
  assert.deepEqual(await block(client, insult.id), { user_id: artisan.id, blocked: true });
  const told = await one("select count(*)::int n, min(intervention_id::text) job from public.support_tickets where creator_id=$1 and subject like 'Personne bloquée%'", [client.id]);
  assert.deepEqual(told, { n: 1, job });
  for (const id of [job, other]) await refused(send(artisan, id), /P0001 Messages refused by recipient/);
  assert.equal((await send(artisan, other, "Envoyé avant", kept)).id, recorded.id); // lost reply of a message sent before
  await db.exec("set session_replication_role = replica");
  const photo = (await one("insert into public.documents(owner_id,intervention_id,name,path,mime_type) values($1,$2,'p.jpg',$3,'image/jpeg') returning id", [artisan.id, job, `${artisan.id}/${randomUUID()}`])).id;
  await db.exec("set session_replication_role = origin");
  await refused(asUser(db, artisan, "select to_jsonb(public.send_message_with_photo($1,$2,$3,'')) v", [randomUUID(), job, photo]), /Messages refused by recipient/);
  await send(client, job, "Je peux encore écrire");
  await asUser(db, artisan, "select public.create_support_ticket($1,'Question','Je ne peux plus écrire au client.',$2) v", [randomUUID(), job]);
  assert.equal((await one("select artisan_id from public.interventions where id=$1", [job])).artisan_id, artisan.id);
  assert.equal((await safety(artisan, job)).writing_blocked, true);
  const view = await safety(client, job);
  assert.equal(view.writing_blocked, false);
  assert.deepEqual(view.reported_messages, [insult.id, long.id].sort());
  assert.deepEqual(view.authors, [{ user_id: artisan.id, can_block: false }]);
  assert.deepEqual(view.blocked.map(({ user_id, name }) => ({ user_id, name })), [{ user_id: artisan.id, name: "Alain Exemple" }]);
  await refused(safety(stranger, job), /P0002/);
  // Neither the blocked person nor a stranger reads the block or the report; nobody writes directly.
  for (const table of ["user_blocks", "message_reports"]) {
    for (const [user, n] of [[artisan, 0], [stranger, 0], [client, table === "user_blocks" ? 1 : 2], [admin, table === "user_blocks" ? 1 : 2]])
      assert.equal(await asUser(db, user, `select count(*)::int v from public.${table}`), n, `${table}`);
    await refused(asUser(db, client, `delete from public.${table}`), /42501/);
  }
  await refused(asUser(db, artisan, "select public.message_author_blocked($1,$2) v", [job, artisan.id]), /42501/);
  console.log("PASS: a blocked person can no longer write in the common dossiers; dossier, assistance and exact replays go on");

  // 3. The other person cannot lift it; the blocker can, and both acts are in the platform journal.
  await unblock(artisan, client.id);
  await refused(send(artisan, job), /Messages refused by recipient/);
  assert.deepEqual(await unblock(client, artisan.id), { user_id: artisan.id, blocked: false });
  await unblock(client, artisan.id);
  await send(artisan, job, "De nouveau possible");
  assert.deepEqual((await db.query("select action from public.platform_audit where actor_id=$1 order by id", [client.id])).rows.map(r => r.action), ["message_reported", "message_reported", "user_blocked", "user_unblocked"]);
  console.log("PASS: only the blocker lifts the block, and the administration keeps the trace");

  // 4. Site dossier: the team manages the block, a read-only member does not, colleagues never.
  await resetLimits();
  await db.exec("set session_replication_role = replica");
  const org = (await one("insert into public.organizations(name,owner_id) values('Syndic Essai',$1) returning id", [owner.id])).id;
  for (const [user, role] of [[owner, "owner"], [colleague, "manager"], [viewer, "viewer"]]) await db.query("insert into public.organization_members(organization_id,user_id,role) values($1,$2,$3)", [org, user.id, role]);
  const site = (await one("insert into public.sites(organization_id,name,type,address,budget_cents) values($1,'Résidence Essai','syndic','1 rue Victor Hugo',100000) returning id", [org])).id;
  await db.exec("set session_replication_role = origin");
  const shared = await dossier(owner, site);
  const received = await send(artisan, shared), team = await send(colleague, shared, "Bonjour, de l’équipe");
  await refused(block(viewer, received.id), /42501/);
  await refused(block(owner, team.id), /Person cannot be blocked/);
  assert.equal((await safety(viewer, shared)).authors.find(a => a.user_id === artisan.id).can_block, false);
  await block(colleague, received.id);
  await refused(send(artisan, shared), /Messages refused by recipient/);
  await send(artisan, job, "Autre client : rien ne change");
  await unblock(colleague, artisan.id);
  await block(artisan, team.id);
  await refused(send(colleague, shared), /Messages refused by recipient/);
  await send(owner, shared, "Un autre membre peut écrire");
  assert.equal((await safety(artisan, shared)).blocked[0].name, "Un membre de l’équipe du client");
  console.log("PASS: on a site dossier the block concerns one person and one side only");
} finally { await db.close(); }
