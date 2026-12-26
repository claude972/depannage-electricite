// Execution of an approved erasure for every role but the administrator (2026-12-26). Real module,
// database faked: each table answers canned rows and every write is recorded.
import test from "node:test";
import assert from "node:assert/strict";
import { erasurePlan, executeErasure } from "../lib/features/data-requests/erasure-execution";

const ACCOUNT = "10000000-0000-4000-8000-000000000001", ADMIN = "10000000-0000-4000-8000-000000000009";
const FACTS = { payment_customer: false, connected_account: false, owned_organizations: [] as string[], memberships: 0, artisan_open_missions: 0, artisan_financial_records: false, team_members: 0 };
type Options = { role: string; facts?: Partial<typeof FACTS>; tables?: Record<string, Record<string, unknown>[]>; rpc?: Record<string, unknown> };
function fakeAdmin(o: Options) {
  const writes: string[] = [], rpcs: { name: string; args: unknown }[] = [], removed: string[][] = [], targets: Record<string, string[][]> = {};
  const tables: Record<string, Record<string, unknown>[]> = { profiles: [{ id: ACCOUNT, role: o.role }], platform_audit: [], ...o.tables };
  const from = (table: string) => {
    let op = "select";
    const q: Record<string, unknown> = {};
    const answer = () => ({ data: op === "select" || op === "update" || op === "delete" ? tables[table] ?? [] : [], error: null });
    for (const name of ["select", "eq", "neq", "order", "limit"]) q[name] = () => q;
    q.in = (_column: string, ids: string[]) => { if (op === "update" || op === "delete") (targets[table] ??= []).push([...ids]); return q; };
    q.update = (values: unknown) => { op = "update"; writes.push(`update:${table}:${JSON.stringify(values)}`); return q; };
    q.delete = () => { op = "delete"; writes.push(`delete:${table}`); return q; };
    q.insert = (values: unknown) => { op = "insert"; writes.push(`insert:${table}:${JSON.stringify((values as { action?: string }).action ?? "")}`); return q; };
    q.maybeSingle = async () => ({ data: (tables[table] ?? [])[0] ?? null, error: null });
    q.single = async () => ({ data: op === "insert" ? { created_at: "2026-12-26T12:00:00Z" } : (tables[table] ?? [])[0] ?? null, error: null });
    q.then = (resolve: (value: unknown) => unknown) => Promise.resolve(answer()).then(resolve);
    return q;
  };
  const admin = {
    from,
    rpc: async (name: string, args: unknown) => { rpcs.push({ name, args }); return name === "account_erasure_scope" ? { data: { ...FACTS, ...o.facts }, error: null } : { data: o.rpc?.[name] ?? null, error: null }; },
    storage: { from: () => ({ remove: async (paths: string[]) => { removed.push(paths); return { error: null }; } }) },
    auth: { admin: {
      getUserById: async () => ({ data: { user: { email: "essai@example.test", user_metadata: { full_name: "Claire Essai" } } }, error: null }),
      generateLink: async () => ({ data: null, error: { message: "indisponible" } }),
      updateUserById: async () => ({ data: { user: { user_metadata: { full_name: null } } }, error: null }),
    } },
  };
  return { admin: admin as never, writes, rpcs, removed, targets };
}
const run = (f: ReturnType<typeof fakeAdmin>) => executeErasure(f.admin, { requestId: "r1", ticketId: "t1", accountId: ACCOUNT, actorId: ADMIN });

test("plan: every role but the administrator can be erased; each blocker is named", async () => {
  for (const role of ["client", "artisan", "manager"]) assert.equal((await erasurePlan(fakeAdmin({ role }).admin, ACCOUNT, ADMIN))?.eligible, true, role);
  const admin = await erasurePlan(fakeAdmin({ role: "admin" }).admin, ACCOUNT, ADMIN);
  assert.equal(admin?.eligible, false);
  assert.match(admin!.blockers[0], /administrateur ne s’efface pas/);
  const busy = await erasurePlan(fakeAdmin({ role: "artisan", facts: { artisan_open_missions: 2, team_members: 1 } }).admin, ACCOUNT, ADMIN);
  assert.deepEqual(busy!.blockers.map(b => b.slice(0, 24)), ["2 missions attribuées à ", "Cet artisan dirige une é"]);
  const owner = await erasurePlan(fakeAdmin({ role: "manager", facts: { owned_organizations: ["Syndic Essai"] } }).admin, ACCOUNT, ADMIN);
  assert.match(owner!.blockers[0], /propriétaire de l’organisation « Syndic Essai »/);
  const open = await erasurePlan(fakeAdmin({ role: "client", tables: { interventions: [{ id: "j1", status: "accepted", site_id: null }] } }).admin, ACCOUNT, ADMIN);
  assert.match(open!.blockers[0], /1 dossier de ce compte est encore en cours.*administrateur peut clôturer/);
  assert.equal((await erasurePlan(fakeAdmin({ role: "client" }).admin, ACCOUNT, ACCOUNT))?.eligible, false, "never one's own account");
  const refused = await run(fakeAdmin({ role: "admin" }));
  assert.equal(refused.kind, "refused");
});
test("client: all addresses go through the server command; the provider record is reported as kept", async () => {
  const f = fakeAdmin({ role: "client", facts: { payment_customer: true }, tables: { client_addresses: [{ id: "a1" }, { id: "a2" }], interventions: [{ id: "perso", status: "cancelled", site_id: null }] }, rpc: { erase_client_addresses: 2, erase_billing_contact: { erased: 1, kept: false } } });
  const outcome = await run(f);
  assert.equal(outcome.kind, "executed");
  const steps = outcome.kind === "executed" ? outcome.execution.steps : [];
  assert.deepEqual(steps.find(s => s.key === "addresses"), { key: "addresses", label: "Adresses enregistrées (y compris celles déjà supprimées par le titulaire)", count: 2, status: "done" });
  assert.deepEqual(steps.find(s => s.key === "billing_contact"), { key: "billing_contact", label: "Coordonnées de facturation", count: 1, status: "done" });
  const waiting = await run(fakeAdmin({ role: "client", rpc: { erase_billing_contact: { erased: 0, kept: true } } }));
  const kept = waiting.kind === "executed" ? waiting.execution.steps.find(s => s.key === "billing_contact") : null;
  assert.equal(kept?.status, "kept"); assert.match(kept!.detail!, /attend encore sa facture/);
  assert.equal(steps.some(s => s.key === "addresses_archived"), false, "no address is left « non effectué »");
  assert.equal(steps.find(s => s.key === "payment_customer")?.status, "kept");
  assert.equal(steps.some(s => s.key === "artisan_profile" || s.key === "memberships"), false);
  assert.deepEqual(f.rpcs.map(r => r.name), ["account_erasure_scope", "erase_client_addresses", "erase_billing_contact"]);
  assert.equal(f.writes.at(-1), 'insert:platform_audit:"account_erasure_executed"');
});
test("artisan: professional file, planning and credential files; company kept when accepted quotes name it", async () => {
  const f = fakeAdmin({ role: "artisan", facts: { artisan_financial_records: true, connected_account: true },
    tables: { artisan_credentials: [{ document_id: "cred" }], documents: [{ id: "cred", path: "u/assurance.pdf", intervention_id: null }, { id: "free", path: "u/photo.jpg", intervention_id: null }] },
    rpc: { erase_artisan_account: { company_kept: true, credential_files: ["u/assurance.pdf"] } } });
  const outcome = await run(f);
  const steps = outcome.kind === "executed" ? outcome.execution.steps : [];
  assert.deepEqual(JSON.parse(JSON.stringify(f.rpcs.find(r => r.name === "erase_artisan_account"))), { name: "erase_artisan_account", args: { p_account: ACCOUNT, p_keep_company: true } });
  assert.match(steps.find(s => s.key === "artisan_profile")!.detail!, /conservés : ils figurent sur des devis acceptés/);
  assert.equal(steps.find(s => s.key === "artisan_credentials")?.count, 1);
  assert.deepEqual(f.removed[0], ["u/assurance.pdf"]);
  assert.deepEqual(f.removed[1], ["u/photo.jpg"], "the credential's row is kept for the review history; its file is already gone");
  assert.equal(steps.find(s => s.key === "connected_account")?.status, "kept");
});
test("manager: leaves the organisations; the text of site dossiers is not erased", async () => {
  const f = fakeAdmin({ role: "manager", facts: { memberships: 1 }, tables: { interventions: [{ id: "site-job", status: "cancelled", site_id: "s1" }] }, rpc: { remove_account_memberships: 1 } });
  const outcome = await run(f);
  const steps = outcome.kind === "executed" ? outcome.execution.steps : [];
  assert.equal(steps.find(s => s.key === "memberships")?.count, 1);
  assert.equal(steps.find(s => s.key === "interventions")?.count, 0);
  assert.equal(f.writes.some(w => w.startsWith("update:interventions")), false);
});
test("files and dossiers of others are never erased with an account; an accepted quote keeps its dossier even once closed", async () => {
  // Artisan: the photos he added to a client's dossier are that dossier's evidence.
  const artisan = fakeAdmin({ role: "artisan", tables: { interventions: [{ id: "own", status: "cancelled", site_id: null }],
    documents: [{ id: "own-photo", path: "u/own.jpg", intervention_id: "own" }, { id: "report-photo", path: "u/report.jpg", intervention_id: "someone-else" }, { id: "loose", path: "u/loose.jpg", intervention_id: null }] },
    rpc: { erase_artisan_account: { company_kept: false, credential_files: [] } } });
  await run(artisan);
  assert.deepEqual(artisan.targets.documents, [["own-photo", "loose"]]);
  // Client: the accepted quote was rejected by the closure; the dossier stays a commercial record.
  const client = fakeAdmin({ role: "client", tables: { interventions: [{ id: "closed", status: "cancelled", site_id: null }, { id: "free", status: "cancelled", site_id: null }, { id: "site-job", status: "cancelled", site_id: "s1" }],
    quotes: [{ id: "q1", intervention_id: "closed", status: "rejected", accepted_at: "2026-12-01T10:00:00Z" }, { id: "q2", intervention_id: "free", status: "rejected", accepted_at: null }] } });
  assert.deepEqual((await erasurePlan(client.admin, ACCOUNT, ADMIN))!.counts, { addresses: 0, interventions_open: 0, interventions_kept: 1, interventions_erasable: 1 });
  await run(client);
  assert.deepEqual(client.targets.interventions, [["free"]]);
});
