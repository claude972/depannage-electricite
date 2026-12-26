// Account erasure, server side, for every role but the administrator (2026-12-26). Real migrations
// on an isolated PGlite; the commands are run as the application server (service_role).
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { asUser, freshDatabase } from "./phase2-lot-a-http-harness.mjs";

const db = await freshDatabase();
const [client, artisan, manager, owner, technician] = [1, 2, 3, 4, 5].map(() => ({ id: randomUUID() }));
const one = async (query, args = []) => (await db.query(query, args)).rows[0];
const service = (query, args = []) => db.transaction(async tx => { await tx.exec("set local role service_role"); return (await tx.query(query, args)).rows[0]?.v; });
const refused = (promise, pattern) => assert.rejects(promise, error => { assert.match(`${error.code} ${error.message}`, pattern); return true; });
try {
  for (const [user, role] of [[client, "client"], [artisan, "artisan"], [manager, "manager"], [owner, "manager"], [technician, "artisan"]])
    await db.query("insert into auth.users(id,email,raw_user_meta_data,email_confirmed_at) values($1,$2,$3,now())", [user.id, `${user.id}@example.test`, JSON.stringify({ full_name: "Essai", role })]);
  const fns = ["erase_client_addresses(uuid)", "account_erasure_scope(uuid)", "erase_artisan_account(uuid,boolean)", "remove_account_memberships(uuid)"];
  for (const fn of fns) for (const [role, allowed] of [["anon", false], ["authenticated", false], ["service_role", true]])
    assert.equal((await one(`select has_function_privilege($1,'public.${fn}','execute') v`, [role])).v, allowed, `${fn} ${role}`);
  await refused(asUser(db, client, "select public.erase_client_addresses($1) v", [client.id]), /42501/);

  // Addresses: the active one and the one the user had already deleted (archived) are both erased.
  const [active, archived] = [randomUUID(), randomUUID()];
  await db.query("insert into public.client_addresses(id,user_id,label,first_name,last_name,address,postal_code,city,country_code,latitude,longitude,geo_source,is_preferred,archived_at) values($1,$3,'Maison','Claire','Essai','12 rue des Flamboyants','97200','Fort-de-France','FR',14.6,-61.06,'manual_pin',true,null),($2,$3,'Bureau','Claire','Essai','3 avenue Condorcet','97232','Le Lamentin','FR',null,null,null,false,now()-interval '10 days')", [active, archived, client.id]);
  assert.equal(await service("select public.erase_client_addresses($1) v", [client.id]), 2);
  const left = (await db.query("select label,first_name,last_name,address,postal_code,city,latitude,longitude,geo_source,is_preferred,archived_at is not null archived from public.client_addresses where user_id=$1", [client.id])).rows;
  for (const row of left) assert.deepEqual(row, { label: "Adresse effacée", first_name: "Effacé", last_name: "Effacé", address: "Adresse effacée", postal_code: "00000", city: "Effacé", latitude: null, longitude: null, geo_source: null, is_preferred: false, archived: true });
  assert.equal(left.length, 2);
  console.log("PASS: every saved address of the account is erased, including those already archived");

  // Artisan: refused while a mission is open, then approval, availability, planning and company go.
  await db.query("update public.profiles set artisan_approved=true where id=$1", [artisan.id]);
  await db.query("insert into public.artisan_profiles(user_id) values($1) on conflict do nothing", [artisan.id]);
  await db.exec("set session_replication_role = replica");
  await db.query("update public.artisan_profiles set company_name='Élec Essai',siret='12345678901234',legal_status='EI',employee_count=2,address='1 rue Essai',postal_codes='{97200}',categories='{panel}',available=true,application_status='approved' where user_id=$1", [artisan.id]);
  const job = (await one("insert into public.interventions(client_id,artisan_id,category,description,address,postal_code,city,urgency,estimate_min_cents,estimate_max_cents,status,report_evidence_required) values($1,$2,'panel','Le tableau saute souvent.','1 rue Victor Hugo','97215','Rivière-Salée','scheduled',1000,2000,'completed',false) returning id", [client.id, artisan.id])).id;
  await db.query("insert into public.mission_declines(intervention_id,artisan_id,reason) values($1,$2,'Trop loin de chez moi')", [job, artisan.id]);
  const doc = (await one("insert into public.documents(id,owner_id,name,path,mime_type) values($1,$2,'Assurance','" + artisan.id + "/assurance.pdf','application/pdf') returning id", [randomUUID(), artisan.id])).id;
  await db.query("insert into public.artisan_credentials(user_id,document_id,kind) values($1,$2,'liability')", [artisan.id, doc]);
  await db.query("insert into public.artisan_planning_entries(artisan_id,kind,starts_at,ends_at,client_request_id) values($1,'unavailable',now(),now()+interval '1 day',$2)", [artisan.id, randomUUID()]);
  await db.exec("set session_replication_role = origin");
  assert.equal((await service("select public.account_erasure_scope($1) v", [artisan.id])).artisan_open_missions, 1);
  await refused(service("select public.erase_artisan_account($1,false) v", [artisan.id]), /Artisan has open missions/);
  await refused(service("select public.erase_artisan_account($1,false) v", [client.id]), /Not an artisan account/);
  await db.exec("set session_replication_role = replica");
  await db.query("update public.interventions set status='paid',paid_at=now() where id=$1", [job]);
  await db.exec("set session_replication_role = origin");
  const scope = await service("select public.account_erasure_scope($1) v", [artisan.id]);
  assert.deepEqual([scope.artisan_open_missions, scope.artisan_financial_records, scope.team_members, scope.owned_organizations], [0, false, 0, []]);
  const erased = await service("select public.erase_artisan_account($1,false) v", [artisan.id]);
  assert.deepEqual(erased, { company_kept: false, planning: 1, decline_reasons: 1, credential_files: [`${artisan.id}/assurance.pdf`] });
  assert.deepEqual(await one("select company_name,siret,legal_status,employee_count,address,postal_codes,categories,available,application_status from public.artisan_profiles where user_id=$1", [artisan.id]),
    { company_name: "", siret: "", legal_status: "", employee_count: 0, address: "", postal_codes: [], categories: [], available: false, application_status: "suspended" });
  assert.equal((await one("select artisan_approved v from public.profiles where id=$1", [artisan.id])).v, false);
  assert.equal((await one("select reason from public.mission_declines where artisan_id=$1", [artisan.id])).reason, "");
  assert.equal((await one("select count(*)::int n from public.artisan_planning_entries where artisan_id=$1", [artisan.id])).n, 0);
  // With accepted quotes, the company details printed on those documents are kept.
  await db.query("update public.profiles set artisan_approved=true where id=$1", [technician.id]);
  await db.query("insert into public.artisan_profiles(user_id) values($1) on conflict do nothing", [technician.id]);
  await db.exec("set session_replication_role = replica");
  await db.query("update public.artisan_profiles set company_name='Tech Essai',siret='12345678901234',available=true,application_status='approved' where user_id=$1", [technician.id]);
  await db.exec("set session_replication_role = origin");
  // A quote accepted then rejected by the closure of its dossier still names the company.
  assert.equal((await service("select public.account_erasure_scope($1) v", [technician.id])).artisan_financial_records, false);
  await db.exec("set session_replication_role = replica");
  await db.query("insert into public.quotes(intervention_id,artisan_id,lines,subtotal_cents,tax_cents,total_cents,tax_rate,status,accepted_at) values($1,$2,'[]',1000,85,1085,8.5,'rejected',now())", [job, technician.id]);
  await db.exec("set session_replication_role = origin");
  assert.equal((await service("select public.account_erasure_scope($1) v", [technician.id])).artisan_financial_records, true);
  const kept = await service("select public.erase_artisan_account($1,true) v", [technician.id]);
  assert.equal(kept.company_kept, true);
  assert.deepEqual(await one("select company_name,siret,available,application_status from public.artisan_profiles where user_id=$1", [technician.id]), { company_name: "Tech Essai", siret: "12345678901234", available: false, application_status: "suspended" });
  console.log("PASS: an artisan account is erased only once its missions are closed; company details stay when accepted quotes need them");

  // Manager: a member leaves the organisation; its owner must transfer ownership first.
  const org = (await one("insert into public.organizations(name,owner_id) values('Syndic Essai',$1) returning id", [owner.id])).id;
  await db.query("insert into public.organization_members(organization_id,user_id,role) values($1,$2,'owner'),($1,$3,'manager')", [org, owner.id, manager.id]);
  assert.deepEqual((await service("select public.account_erasure_scope($1) v", [owner.id])).owned_organizations, ["Syndic Essai"]);
  assert.equal((await service("select public.account_erasure_scope($1) v", [manager.id])).memberships, 1);
  await refused(service("select public.remove_account_memberships($1) v", [owner.id]), /Account owns an organization/);
  assert.equal(await service("select public.remove_account_memberships($1) v", [manager.id]), 1);
  assert.deepEqual((await db.query("select user_id from public.organization_members where organization_id=$1", [org])).rows, [{ user_id: owner.id }]);
  console.log("PASS: a manager leaves the organisations they do not own; an owner is refused until ownership is transferred");
} finally { await db.close(); }
