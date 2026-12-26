// Artisan application (audit of 26 December 2026: p3.2, p3.3, p3.o1): SIRET key, French refusals,
// required documents. The real routes run against a fake database client.
import assert from "node:assert/strict";
import test from "node:test";
import { z } from "zod";
import { loadModule, fakeServerHelpers } from "./documents/harness";
import { formatSiret, isValidSiret, SIRET_INVALID_MESSAGE } from "../shared/siret";
import { applicationBlockers, applicationBlockersText } from "../shared/artisan-application";

type Call = { rpc: string; args: Record<string, unknown> };
function harness(options: { stored?: string; rpc?: (name: string) => { data?: unknown; error?: { code: string; message: string; details?: string } | null } } = {}) {
  const calls: Call[] = [];
  const table = (name: string) => {
    const rows = name === "profiles" ? { role: "artisan" } : name === "artisan_profiles" ? { siret: options.stored ?? "", refused_at: null } : [];
    const chain: Record<string, unknown> = {};
    for (const method of ["select", "eq", "order", "limit"]) chain[method] = () => chain;
    chain.single = async () => ({ data: rows, error: null });
    chain.maybeSingle = async () => ({ data: rows, error: null });
    chain.then = (resolve: (value: unknown) => unknown) => resolve({ data: rows, error: null });
    return chain;
  };
  const db = { from: table, rpc: async (rpc: string, args: Record<string, unknown> = {}) => { calls.push({ rpc, args }); return { data: null, error: null, ...(options.rpc?.(rpc) ?? {}) }; } };
  const server = { ...fakeServerHelpers({ db }), adminClient: () => db };
  const route = loadModule("app/api/artisan/route.ts", { "@/lib/supabase/server": server }) as { GET(request: Request): Promise<Response>; POST(request: Request): Promise<Response> };
  const post = (body: unknown) => route.POST(new Request("https://app.example.test/api/artisan", { method: "POST", body: JSON.stringify(body) }));
  return { calls, post, get: () => route.GET(new Request("https://app.example.test/api/artisan")) };
}
const profile = (siret: string) => ({ action: "save_profile", company_name: "Élec Essai", siret, legal_status: "EURL", employee_count: 1, address: "1 rue Victor Hugo", postal_codes: ["97200"], categories: ["panel"] });

test("p3.2: the SIRET key is Luhn, with the rule of La Poste; the number is shown 3-3-3-5", () => {
  for (const good of ["73282932000074", "92950776200011", "35600000000048", "35600000049837"]) assert.equal(isValidSiret(good), true, good);
  for (const bad of ["12345678901234", "11111111111111", "00000000000000", "73282932000075", "35600000049838", "7328293200007", "732829320000741", "7328293200007A", " 73282932000074", ""]) assert.equal(isValidSiret(bad), false, bad);
  assert.equal(formatSiret("73282932000074"), "732 829 320 00074");
  assert.equal(formatSiret("123"), "123");
});

test("p3.2, p3.3: a made-up or incomplete SIRET is refused in French and nothing is saved; a draft may leave it empty", async () => {
  for (const siret of ["12345678901234", "11111111111111", "123", "7328293200007A"]) {
    const h = harness(), response = await h.post(profile(siret));
    assert.equal(response.status, 422, siret);
    assert.equal((await response.json()).error, SIRET_INVALID_MESSAGE);
    assert.equal(h.calls.some(call => call.rpc === "save_artisan_profile"), false);
  }
  for (const siret of ["73282932000074", ""]) {
    const h = harness(), response = await h.post(profile(siret));
    assert.equal(response.status, 200, siret);
    assert.equal(h.calls.find(call => call.rpc === "save_artisan_profile")?.args.p_siret, siret);
  }
  // A dossier recorded before the key was checked keeps its number while the artisan edits the rest.
  const legacy = harness({ stored: "12345678901234" });
  assert.equal((await legacy.post(profile("12345678901234"))).status, 200);
  assert.equal((await harness({ stored: "12345678901234" }).post(profile("11111111111111"))).status, 422);
});

test("p3.3: a refusal of the validator never carries the library's wording", async () => {
  for (const body of [{ action: "save_profile" }, { action: "unknown" }, { ...profile(""), employee_count: -1 }, { ...profile(""), postal_codes: ["9720"] }, { action: "link_credential", document_id: "x", kind: "other", expires_on: null }]) {
    const response = await harness().post(body), text = (await response.json()).error as string;
    assert.equal(response.status, 422);
    assert.equal(text, "Vérifiez les informations saisies.", JSON.stringify(body));
  }
  const validation = loadModule("lib/supabase/validation.ts", { "@/lib/supabase/server": fakeServerHelpers({ db: null }) }) as { validated<T>(request: Request, schema: z.ZodType<T>, message?: string): Promise<T> };
  const request = (body: unknown) => new Request("https://app.example.test/x", { method: "POST", body: JSON.stringify(body) });
  const schema = z.object({ code: z.string().regex(/^\d{5}$/), name: z.string().min(2, "Indiquez votre nom.") }).strict();
  await assert.rejects(validation.validated(request({ code: "x", name: "Ab" }), schema), /^Error: Vérifiez les informations saisies\.$/);
  await assert.rejects(validation.validated(request({ code: "97200", name: "A" }), schema), /^Error: Indiquez votre nom\.$/);
  await assert.rejects(validation.validated(request({ code: "97200", name: "Ab", more: 1 }), schema), /^Error: Vérifiez les informations saisies\.$/);
  await assert.rejects(validation.validated(request({ code: "x", name: "Ab" }), schema, "Adresse incomplète."), /^Error: Adresse incomplète\.$/);
});

test("p3.o1: a submission refused for its SIRET or documents says what is missing", async () => {
  const refusal = { code: "P0001", message: "Artisan application requirements not met", details: "siret_key,credential_missing:registration,credential_expired:liability" };
  const response = await harness({ rpc: name => name === "submit_artisan_application" ? { error: refusal } : {} }).post({ action: "submit_application" });
  assert.equal(response.status, 409);
  assert.equal((await response.json()).error, "Votre candidature ne peut pas encore être envoyée : le SIRET n’est pas valide (vérifiez les 14 chiffres) ; pièce manquante : extrait Kbis ou inscription au registre ; pièce expirée : assurance responsabilité civile professionnelle. Complétez votre dossier puis soumettez-la à nouveau.");
  assert.deepEqual(applicationBlockers("credential_missing:qualification,unknown,credential_missing:other"), ["credential_missing:qualification"]);
  assert.equal(applicationBlockersText(["credential_missing:qualification"]), "pièce manquante : diplôme ou qualification en électricité");
  assert.equal(applicationBlockersText(applicationBlockers("credential_refused:registration")), "pièce refusée ou à corriger : extrait Kbis ou inscription au registre");
});

test("p3.o1: the dossier says what still blocks the submission and the approval; unreadable, the dossier is still shown", async () => {
  const listed = await harness({ rpc: name => name === "read_artisan_application_blockers" ? { data: { submission: ["siret_key", "credential_missing:liability", "bogus"], approval: ["credential_missing:liability"] } } : {} }).get();
  assert.deepEqual((await listed.json()).application_blockers, { submission: ["siret_key", "credential_missing:liability"], approval: ["credential_missing:liability"] });
  const unreadable = await harness({ rpc: name => name === "read_artisan_application_blockers" ? { error: { code: "PGRST202", message: "missing" } } : {} }).get();
  assert.equal(unreadable.status, 200);
  assert.equal((await unreadable.json()).application_blockers, null);
});

test("donnees.13: the artisan records or removes its VAT exemption note", async () => {
  const h = harness();
  assert.equal((await h.post({ action: "set_vat_exemption_note", note: "  TVA non applicable, mention de test QA  " })).status, 200);
  assert.equal((await h.post({ action: "set_vat_exemption_note", note: null })).status, 200);
  assert.deepEqual(structuredClone(h.calls.filter(call => call.rpc === "set_artisan_vat_exemption_note").map(call => call.args)), [{ p_note: "TVA non applicable, mention de test QA" }, { p_note: null }]);
  for (const note of ["ab", "x".repeat(201), "ligne\u0007"]) {
    const refused = await harness().post({ action: "set_vat_exemption_note", note });
    assert.deepEqual([refused.status, (await refused.json()).error], [422, "La mention de TVA doit faire entre 3 et 200 caractères."]);
  }
});
