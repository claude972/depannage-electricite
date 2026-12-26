// Artisan application (2026-12-26, migration 20261226120002): p3.2 SIRET key, p3.o1 required
// documents at submission and at approval. Real migrations on an isolated PGlite.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { asUser, freshDatabase } from "./phase2-lot-a-http-harness.mjs";

const db = await freshDatabase();
const names = ["admin", "artisan", "legacy", "other"];
const u = Object.fromEntries(names.map(n => [n, { id: randomUUID() }]));
const refused = (promise, pattern) => assert.rejects(promise, error => { assert.match(`${error.code} ${error.message} ${error.detail ?? ""}`, pattern); return true; });
const one = async (query, args = []) => (await db.query(query, args)).rows[0];
try {
  for (const n of names)
    await db.query("insert into auth.users(id,email,raw_user_meta_data,email_confirmed_at) values($1,$2,$3,now())",
      [u[n].id, `${n}@example.test`, JSON.stringify({ full_name: `Compte ${n}`, role: n === "admin" ? "client" : "artisan" })]);
  await db.query("update public.profiles set role='admin' where id=$1", [u.admin.id]);

  // 1. The key: Luhn, with the rule of La Poste.
  const key = async siret => (await one("select public.siret_key_valid($1) v", [siret])).v;
  for (const good of ["73282932000074", "35600000000048", "35600000049837", "92950776200011"]) assert.equal(await key(good), true, good);
  for (const bad of ["12345678901234", "11111111111111", "00000000000000", "7328293200007", "732829320000741", "7328293200007A", "", null, "73282932000075", "35600000049838"]) assert.equal(await key(bad), false, String(bad));
  console.log("PASS: the SIRET key follows Luhn and the rule of La Poste; made-up numbers are refused");

  // 2. Submission: a right SIRET and the three required documents, none expired.
  const save = (actor, siret) => asUser(db, actor, "select to_jsonb(public.save_artisan_profile('Élec Essai',$1,'EURL',1,'1 rue Victor Hugo, 97200 Fort-de-France',array['97200'],array['panel'])) v", [siret]);
  const submit = actor => asUser(db, actor, "select to_jsonb(public.submit_artisan_application()) v");
  const link = async (actor, kind, expires) => {
    const doc = (await one("insert into public.documents(owner_id,name,path,mime_type) values($1,'Pièce',$2,'application/pdf') returning id", [actor.id, `${actor.id}/${randomUUID()}.pdf`])).id;
    return asUser(db, actor, "select to_jsonb(public.link_artisan_credential($1,$2,$3::date)) v", [doc, kind, expires]);
  };
  await save(u.artisan, "12345678901234");
  await refused(submit(u.artisan), /P0001 Artisan application requirements not met siret_key,credential_missing:registration,credential_missing:liability,credential_missing:qualification/);
  await save(u.artisan, "73282932000074");
  await refused(submit(u.artisan), /requirements not met credential_missing:registration,credential_missing:liability,credential_missing:qualification$/);
  await link(u.artisan, "registration", null);
  await link(u.artisan, "liability", "2020-01-01");
  await link(u.artisan, "qualification", null);
  await link(u.artisan, "other", "2020-01-01");
  await refused(submit(u.artisan), /requirements not met credential_expired:liability$/);
  let view = await asUser(db, u.artisan, "select public.read_artisan_application_blockers() v");
  assert.deepEqual(view, { submission: ["credential_expired:liability"], approval: ["credential_expired:liability"] });
  await refused(asUser(db, u.other, "select public.read_artisan_application_blockers($1) v", [u.artisan.id]), /42501/);
  const today = (await one("select public.martinique_today()::text v")).v;
  await link(u.artisan, "liability", today);
  // A document the administration refused or sent back is not in force, until it is accepted or replaced.
  const review = async (kind, decision, version) => asUser(db, u.admin, "select public.review_artisan_credential($1,$2,$3,$4,'Motif de contrôle de la pièce.') v",
    [(await one("select id from public.artisan_credentials where user_id=$1 and kind=$2 order by created_at desc,id desc limit 1", [u.artisan.id, kind])).id, randomUUID(), version, decision]);
  await review("qualification", "rejected", 0);
  await refused(submit(u.artisan), /requirements not met credential_refused:qualification$/);
  await link(u.artisan, "qualification", null);
  await review("registration", "changes_requested", 0);
  await refused(submit(u.artisan), /requirements not met credential_refused:registration$/);
  await review("registration", "accepted", 1);
  assert.equal((await submit(u.artisan)).application_status, "submitted");
  console.log("PASS: an application is submitted only with a right SIRET and the three required documents, the last linked one of each kind not expired");

  // 3. Approval: the documents are checked again; a dossier submitted before the rule is not approved without them.
  await save(u.legacy, "12345678901234");
  await db.query("update public.artisan_profiles set application_status='submitted',submitted_at=now() where user_id=$1", [u.legacy.id]);
  const version = async id => (await one("select application_version v from public.artisan_profiles where user_id=$1", [id])).v;
  const decide = async (target, action, reason = null) => asUser(db, u.admin, "select public.record_artisan_application_decision($1,$2,$3,$4,$5) v", [target.id, action, await version(target.id), randomUUID(), reason]);
  await refused(decide(u.legacy, "approve"), /P0001 Required credentials missing or expired credential_missing:registration,credential_missing:liability,credential_missing:qualification/);
  view = await asUser(db, u.admin, "select public.read_artisan_application_blockers($1) v", [u.legacy.id]);
  assert.deepEqual([view.submission[0], view.approval.length], ["siret_key", 3]);
  assert.equal((await decide(u.legacy, "request_changes", "Merci de joindre vos trois pièces.")).success, true);
  // The liability insurance of the first applicant expires before the decision: no approval.
  await db.query("update public.artisan_credentials set expires_on='2020-01-01' where user_id=$1 and kind='liability' and expires_on=$2::date", [u.artisan.id, today]);
  await refused(decide(u.artisan, "approve"), /Required credentials missing or expired credential_expired:liability$/);
  await db.query("update public.artisan_credentials set expires_on=null where user_id=$1 and kind='liability' and expires_on='2020-01-01' and created_at=(select max(created_at) from public.artisan_credentials where user_id=$1 and kind='liability')", [u.artisan.id]);
  await review("liability", "rejected", 0);
  await refused(decide(u.artisan, "approve"), /Required credentials missing or expired credential_refused:liability$/);
  await review("liability", "accepted", 1);
  assert.equal((await decide(u.artisan, "approve")).success, true);
  // An approved account is not judged again: suspension and reinstatement keep working.
  await db.query("update public.artisan_credentials set expires_on='2020-01-01' where user_id=$1 and kind='qualification' and not exists(select 1 from public.artisan_credential_reviews r where r.credential_id=id)", [u.artisan.id]);
  assert.deepEqual((await asUser(db, u.admin, "select public.read_artisan_application_blockers($1) v", [u.artisan.id])).approval, ["credential_expired:qualification"]);
  assert.equal((await decide(u.artisan, "suspend", "Contrôle en cours sur votre dossier.")).success, true);
  assert.equal((await decide(u.artisan, "reinstate")).success, true);
  console.log("PASS: approval needs the three documents in force; older dossiers are sent back, approved accounts are left as they are");
} finally { await db.close(); }
