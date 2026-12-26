// Removal of a reported message, alerts to the administration, acceptance of the terms (2026-12-26).
// Real migrations on an isolated PGlite.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { asUser, freshDatabase } from "./phase2-lot-a-http-harness.mjs";

const REMOVED = "Message retiré par l’équipe DomDépannage";
const db = await freshDatabase();
const [client, artisan, admin, enrolled, reader, agent] = Array.from({ length: 6 }, () => ({ id: randomUUID() }));
const one = async (query, args = []) => (await db.query(query, args)).rows[0];
const refused = (promise, pattern) => assert.rejects(promise, error => { assert.match(`${error.code} ${error.message}`, pattern); return true; });
const read = (user, ticket) => asUser(db, user, "select public.read_reported_message($1) v", [ticket]);
const act = (user, ticket, action, reason = "Insultes répétées") => asUser(db, user, "select public.moderate_reported_message($1,$2,$3) v", [ticket, action, reason]);
const report = (user, message) => asUser(db, user, "select public.report_message($1,'insult','') v", [message]);
const bodyOf = (user, message) => asUser(db, user, "select to_jsonb(m) v from public.messages m where id=$1", [message]);
const quoteOf = async (ticket) => (await one("select body from public.support_messages where ticket_id=$1 and version=1", [ticket])).body;
const files = (user, path) => asUser(db, user, "select jsonb_build_object('documents',(select count(*) from public.documents where path=$1),'objects',(select count(*) from storage.objects where name=$1)) v", [path]);
try {
  await db.exec("grant usage on schema storage to authenticated; grant select on storage.objects to authenticated");
  for (const [user, role, name] of [[client, "client", "Claire Exemple"], [artisan, "artisan", "Alain Exemple"], [admin, "client", "Admin"], [enrolled, "client", "Admin deux"], [reader, "client", "Lecteur"], [agent, "client", "Agent"]])
    await db.query("insert into auth.users(id,email,raw_user_meta_data,email_confirmed_at) values($1,$2,$3,now())", [user.id, `${user.id}@example.test`, JSON.stringify({ full_name: name, role })]);
  await db.query("update public.profiles set role='admin' where id=any($1)", [[admin.id, enrolled.id]]);
  await db.query("update public.profiles set artisan_approved=true where id=$1", [artisan.id]);
  await db.exec("set session_replication_role = replica");
  for (const [user, scope] of [[reader, "support_read"], [agent, "support_read"], [agent, "support_status"]])
    await db.query("insert into public.platform_operator_grants(user_id,scope,status,granted_by) values($1,$2,'active',$3)", [user.id, scope, admin.id]);
  const job = (await one("insert into public.interventions(client_id,artisan_id,category,description,address,postal_code,city,urgency,estimate_min_cents,estimate_max_cents,status) values($1,$2,'panel','Le tableau saute souvent.','1 rue Victor Hugo','97215','Rivière-Salée','scheduled',1000,2000,'assigned') returning id", [client.id, artisan.id])).id;
  const path = `${artisan.id}/${randomUUID()}`;
  const photo = (await one("insert into public.documents(owner_id,intervention_id,name,path,mime_type) values($1,$2,'p.jpg',$3,'image/jpeg') returning id", [artisan.id, job, path])).id;
  await db.query("insert into storage.objects(bucket_id,name) values('intervention-documents',$1)", [path]);
  await db.exec("set session_replication_role = origin");

  // 1. The alert: administrators and assistance operators, once, without the text.
  const message = randomUUID();
  await asUser(db, artisan, "select to_jsonb(public.send_message_with_photo($1,$2,$3,'Texte déplacé')) v", [message, job, photo]);
  const { ticket_id: ticket } = await report(client, message);
  await report(client, message);
  const alerts = (await db.query("select recipient_id,title,body,payload,support_ticket_id from public.notifications where payload->>'subject'='message_reported'")).rows;
  assert.deepEqual(alerts.map(a => a.recipient_id).sort(), [admin.id, enrolled.id, reader.id, agent.id].sort());
  assert.ok(alerts.every(a => a.support_ticket_id === ticket && !JSON.stringify(a).includes("Texte déplacé")));
  for (const recipient of [admin, enrolled, reader, agent, client, artisan]) {
    const expected = recipient === client || recipient === artisan ? 0 : 1;
    assert.equal(await asUser(db, recipient, "select count(*)::int v from public.notifications where payload->>'subject'='message_reported'"), expected);
  }
  await asUser(db, client, "select public.block_message_author($1) v", [message]);
  assert.equal((await one("select count(*)::int n from public.notifications where payload->>'subject'='user_blocked'")).n, 4);
  console.log("PASS: a report and a block notify the administration once each, without the text of the message");

  // 2. Rights: the people of the dossier never, a reader sees and does not decide.
  for (const user of [client, artisan]) {
    await refused(read(user, ticket), /42501/);
    await refused(act(user, ticket, "remove"), /42501/);
    await refused(asUser(db, user, "select count(*) v from public.message_removals"), /42501/);
  }
  await refused(act(reader, ticket, "remove"), /42501/);
  assert.equal((await read(reader, ticket)).can_moderate, false);
  const seen = await read(agent, ticket);
  assert.equal(seen.can_moderate, true);
  assert.deepEqual([seen.message.id, seen.message.intervention_id, seen.message.author_name, seen.message.author_role, seen.message.body, seen.message.photo_path, seen.message.reports, seen.message.removal], [message, job, "Alain Exemple", "artisan", "Texte déplacé", path, 1, null]);
  const ordinary = (await asUser(db, client, "select public.create_support_ticket($1,'Question','Une question simple.',$2) v", [randomUUID(), job])).ticket.id;
  assert.equal((await read(admin, ordinary)).message, null);
  await refused(act(admin, ordinary, "remove"), /P0002/);
  await refused(act(admin, ticket, "remove", "  "), /22023/);
  await refused(act(admin, ticket, "hide"), /22023/);
  await refused(act(admin, ticket, "restore"), /Message not removed/);
  await db.exec("create table auth.mfa_factors(id uuid primary key default gen_random_uuid(), user_id uuid not null, status text not null)");
  await db.query("insert into auth.mfa_factors(user_id,status) values($1,'verified')", [enrolled.id]);
  await refused(act({ ...enrolled, aal: "aal1" }, ticket, "remove"), /PT403 platform_mfa_required/);
  console.log("PASS: only the administration reads the reported message; removing needs the state right and the second factor");

  // 3. Removal: the row itself is masked for everyone, the quote and the photo follow.
  const original = await quoteOf(ticket);
  assert.match(original, /« Texte déplacé »\nUne photo est jointe/);
  const after = await act(agent, ticket, "remove");
  assert.deepEqual([after.message.body, after.message.photo_path, after.message.removal.reason, after.message.removal.removed_by], ["Texte déplacé", path, "Insultes répétées", "Agent"]);
  for (const user of [client, artisan, admin]) {
    const row = await bodyOf(user, message);
    assert.deepEqual([row.body, row.attachment_id], [REMOVED, null]);
  }
  assert.ok((await quoteOf(ticket)).endsWith(`« ${REMOVED} »`));
  for (const table of ["messages", "support_messages", "support_tickets", "notifications", "platform_audit"])
    assert.equal((await one(`select count(*)::int n from public.${table} t where to_jsonb(t)::text like '%Texte déplacé%'`)).n, 0, table);
  for (const user of [client, artisan]) assert.deepEqual(await files(user, path), { documents: 0, objects: 0 });
  assert.deepEqual(await files(admin, path), { documents: 1, objects: 1 });
  await refused(act(admin, ticket, "remove"), /Message already removed/);
  await refused(asUser(db, client, "update public.messages set body='x' where id=$1", [message]), /42501/);
  console.log("PASS: a removed message leaves no text and no photo in what the two people can read");

  // 4. Back: text, photo and quote are exactly the original ones; both acts are in the journal.
  assert.equal((await act(admin, ticket, "restore", "")).message.removal, null);
  const back = await bodyOf(client, message);
  assert.deepEqual([back.body, back.attachment_id, await quoteOf(ticket)], ["Texte déplacé", photo, original]);
  assert.deepEqual(await files(client, path), { documents: 1, objects: 1 });
  assert.equal((await one("select count(*)::int n from public.message_removals")).n, 0);
  assert.deepEqual((await db.query("select actor_id,action,target_kind,target_id,details->>'reason' reason from public.platform_audit where action like 'message_re%ed' and action<>'message_reported' order by id")).rows,
    [{ actor_id: agent.id, action: "message_removed", target_kind: "support_ticket", target_id: ticket, reason: "Insultes répétées" }, { actor_id: admin.id, action: "message_restored", target_kind: "support_ticket", target_id: ticket, reason: "" }]);

  // A removed message cannot be reported again; a photo without text and a very long text come back whole.
  await asUser(db, client, "select public.unblock_user($1) v", [artisan.id]);
  await db.exec("delete from public.action_limits");
  const photoOnly = randomUUID();
  await asUser(db, artisan, "select to_jsonb(public.send_message_with_photo($1,$2,$3,'')) v", [photoOnly, job, photo]);
  const photoTicket = (await report(client, photoOnly)).ticket_id, photoQuote = await quoteOf(photoTicket);
  await act(admin, photoTicket, "remove");
  assert.deepEqual(await files(client, path), { documents: 0, objects: 0 });
  assert.equal((await bodyOf(client, photoOnly)).body, REMOVED);
  assert.ok((await quoteOf(photoTicket)).endsWith(`« ${REMOVED} »`));
  await act(admin, photoTicket, "restore");
  assert.deepEqual([(await bodyOf(client, photoOnly)).body, (await bodyOf(client, photoOnly)).attachment_id, await quoteOf(photoTicket)], ["", photo, photoQuote]);
  const long = "é".repeat(4000), second = (await asUser(db, artisan, "select to_jsonb(public.send_message($1,$2,$3)) v", [job, long, randomUUID()])).id;
  const longTicket = (await report(client, second)).ticket_id, longQuote = await quoteOf(longTicket);
  await act(admin, longTicket, "remove");
  await act(admin, longTicket, "restore", "Erreur");
  assert.deepEqual([(await bodyOf(client, second)).body, await quoteOf(longTicket)], [long, longQuote]);
  const third = (await asUser(db, client, "select to_jsonb(public.send_message($1,$2,$3)) v", [job, "Réponse vive", randomUUID()])).id;
  const thirdTicket = (await report(artisan, third)).ticket_id;
  await act(admin, thirdTicket, "remove");
  await db.query("delete from public.message_reports where message_id=$1", [third]);
  await refused(report(artisan, third), /Message already removed/);
  console.log("PASS: putting a message back restores it exactly, and the journal keeps both acts");

  // 5. Acceptance of the terms: server date and version, private, optional for older accounts.
  const signup = async (meta) => { const id = randomUUID(); await db.query("insert into auth.users(id,email,raw_user_meta_data) values($1,$2,$3)", [id, `${id}@example.test`, JSON.stringify({ full_name: "Nouvelle Personne", role: "client", ...meta })]); return { id }; };
  const person = await signup({ terms_version: "2026-12-26" }), older = await signup({}), odd = await signup({ terms_version: "n’importe quoi" });
  const proof = await asUser(db, person, "select to_jsonb(t) v from public.terms_acceptances t");
  assert.deepEqual([proof.user_id, proof.version, proof.legal_notice_version], [person.id, "2026-12-26", null]);
  assert.ok(Math.abs(Date.now() - Date.parse(proof.accepted_at)) < 60_000);
  for (const user of [older, odd]) assert.equal((await one("select count(*)::int n from public.terms_acceptances where user_id=$1", [user.id])).n, 0);
  assert.equal((await one("select count(*)::int n from public.profiles where id=any($1)", [[older.id, odd.id]])).n, 2);
  assert.equal(await asUser(db, client, "select count(*)::int v from public.terms_acceptances"), 0);
  assert.equal(await asUser(db, admin, "select count(*)::int v from public.terms_acceptances"), 1);
  await refused(asUser(db, person, "update public.terms_acceptances set version='2020-01-01'"), /42501/);
  await refused(asUser(db, person, "insert into public.terms_acceptances(user_id,version) values($1,'2020-01-01')", [person.id]), /42501/);
  console.log("PASS: the acceptance is recorded with the server's date, and an account without it is still created");
} finally { await db.close(); }
