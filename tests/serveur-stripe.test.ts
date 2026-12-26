// paiement.7 / paiement.9 / paiement.o1 — the guided Stripe setup. The real script runs here against a
// fake `docker` (no container, no network): what it asks, what it refuses and what it writes.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
// @ts-expect-error plain server-side module, no type declarations
import { EVENEMENTS_CONNECT, EVENEMENTS_FINANCIERS, EVENEMENTS_PLATEFORME, adresses, destinations, messageStripe, verifier } from "../serveur/stripe-reglage.mjs";
import { eventTypes } from "../lib/features/stripe-reconciliation/contract";
import { financialEventType } from "../lib/features/stripe-reconciliation/webhook";

const script = fileURLToPath(new URL("../serveur/stripe.sh", import.meta.url));
const TEST_KEY = "sk_test_FAKELOCALONLY0001", LIVE_KEY = "sk_live_FAKELOCALONLY0001";

function run(answers: string[], o: { state?: string; bps?: string; secrets?: string; verif?: string; dest?: string; verifFails?: boolean; env?: string; args?: string[] } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "stripe-sh-"));
  const log = join(dir, "docker.log"), secrets = join(dir, "secrets-site.env"), env = join(dir, ".env"), backup = join(dir, "sauvegarder.sh");
  writeFileSync(env, "HOTE_SITE=site.example.test\n" + (o.env ?? ""));
  if (o.secrets !== undefined) writeFileSync(secrets, o.secrets);
  writeFileSync(backup, `#!/usr/bin/env bash\necho sauvegarde >> "${log}"\n`); chmodSync(backup, 0o755);
  // Fake docker: answers the queries of the script, records every call and what arrived on stdin.
  writeFileSync(join(dir, "docker"), `#!/usr/bin/env bash
all="$*"
case "$all" in
  *"exec -T base psql"*)
    case "$all" in
      *set_stripe_mode*) echo "SQL $(sed -n 's/.*\\(set_stripe_mode([a-z,]*)\\).*/\\1/p' <<<"$all")" >> "${log}"; echo false ;;
      *stripe_operations_state*) echo "${o.state ?? "aucun 0 0"}" ;;
      *platform_settings*) echo "${o.bps ?? ""}" ;;
    esac ;;
  *"site node"*)
    action="$(sed -n 's/.*STRIPE_REGLAGE_ACTION=\\([a-z]*\\).*/\\1/p' <<<"$all")"
    echo "NODE $action stdin=$(cat | tr '\\n' '|')" >> "${log}"
    case "$all" in *FAKELOCALONLY*|*whsec_OLD*|*whsec_MANUAL*) echo "SECRET-IN-ARGV" >> "${log}" ;; esac
    if [ "$action" = verifier ]; then ${o.verifFails ? 'echo "Stripe refuse cette clé." >&2; exit 1' : `printf '%b\\n' ${JSON.stringify(o.verif ?? "PAYS=FR\nCONNECT=oui")}`}
    else printf '%b\\n' ${JSON.stringify(o.dest ?? "PLATEFORME=whsec_FAKEPLATFORM01\nCONNECT=whsec_FAKECONNECT001")}; fi ;;
  *" up -d "*|*" restart "*) echo "DC $(sed 's/.*compose.yaml //' <<<"$all")" >> "${log}" ;;
esac
`); chmodSync(join(dir, "docker"), 0o755);
  const r = spawnSync("bash", [script, ...(o.args ?? [])], {
    input: answers.join("\n") + "\n", encoding: "utf8",
    env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, ENV_FICHIER: env, SECRETS_SITE: secrets, SAUVEGARDE: backup },
  });
  return { status: r.status, out: r.stdout + r.stderr, log: existsSync(log) ? readFileSync(log, "utf8") : "", secrets: existsSync(secrets) ? readFileSync(secrets, "utf8") : null, secretsPath: secrets, env: readFileSync(env, "utf8") };
}
const value = (file: string | null, name: string) => file?.split("\n").find(l => l.startsWith(name + "="))?.slice(name.length + 1);

test("paiement.7 : clé de test acceptée ⇒ fichier 600 complet, mode noté dans la base, site relancé, aucun secret affiché", () => {
  // key, country (default), commission (default), refunds later
  const r = run([TEST_KEY, "", "", ""], { secrets: "AUTRE_REGLAGE=conserve\nSTRIPE_SECRET_KEY=ancienne\n" });
  assert.equal(r.status, 0, r.out);
  assert.equal(value(r.secrets, "STRIPE_SECRET_KEY"), TEST_KEY);
  assert.equal(value(r.secrets, "STRIPE_WEBHOOK_SECRET"), "whsec_FAKEPLATFORM01");
  assert.equal(value(r.secrets, "STRIPE_CONNECT_WEBHOOK_SECRET"), "whsec_FAKECONNECT001");
  assert.equal(value(r.secrets, "STRIPE_LIVE_PAYMENTS_ENABLED"), "false");
  assert.equal(value(r.env, "PLATFORM_FEE_BPS"), "1500");
  assert.equal(value(r.secrets, "STRIPE_CONNECT_COUNTRY"), "FR");
  assert.equal(value(r.secrets, "AUTRE_REGLAGE"), "conserve");
  assert.equal(r.secrets!.split("STRIPE_SECRET_KEY=").length - 1, 1);
  assert.equal(value(r.secrets, "PLATFORM_REFUND_POLICY_VERSION"), undefined, "remboursements : décidé plus tard, rien d’inventé");
  assert.doesNotMatch(r.secrets!, /GUEST_SETTLEMENT/, "l’empreinte reste fermée");
  assert.equal(statSync(r.secretsPath).mode & 0o777, 0o600);
  assert.match(r.log, /SQL set_stripe_mode\(false,false\)/);
  assert.match(r.log, /DC up -d --no-build --wait site/); assert.match(r.log, /DC restart porte/);
  assert.match(r.log, new RegExp(`NODE verifier stdin=${TEST_KEY}\\|`));
  assert.match(r.log, new RegExp(`NODE destinations stdin=${TEST_KEY}\\|https://site.example.test\\|non\\|non\\|`));
  assert.doesNotMatch(r.log, /SECRET-IN-ARGV/);
  assert.doesNotMatch(r.out, /sk_test_|whsec_/);
  assert.match(r.out, /Stripe est branché en mode test/);
});

test("paiement.7 : clé mal formée ou refusée par Stripe ⇒ rien n’est écrit ni relancé", () => {
  for (const [answers, options] of [[["pk_test_publique"], {}], [[TEST_KEY], { verifFails: true }], [[LIVE_KEY, "non"], {}]] as const) {
    const r = run([...answers], options);
    assert.equal(r.status, 1); assert.match(r.out, /Rien n'a été modifié/);
    assert.equal(r.secrets, null); assert.doesNotMatch(r.log, /DC |SQL /);
  }
});

test("paiement.7 : la clé réelle demande le mot REEL ; commission et remboursements viennent des réponses", () => {
  const r = run([LIVE_KEY, "REEL", "fr", "15", "o", "n", "25"], { bps: "1000" });
  assert.equal(r.status, 0, r.out);
  assert.equal(value(r.secrets, "STRIPE_LIVE_PAYMENTS_ENABLED"), "true");
  assert.equal(value(r.secrets, "ARTISAN_SEPA_FEE_CENTS"), "25");
  assert.equal(value(r.env, "PLATFORM_FEE_BPS"), "1500");
  assert.equal(value(r.secrets, "STRIPE_CONNECT_COUNTRY"), "FR");
  assert.equal(value(r.secrets, "PLATFORM_REFUND_REVERSE_TRANSFER"), "true");
  assert.equal(value(r.secrets, "PLATFORM_REFUND_APPLICATION_FEE"), "false");
  assert.match(value(r.secrets, "PLATFORM_REFUND_POLICY_VERSION")!, /^\d{4}-\d{2}-\d{2}$/);
  assert.match(r.log, /SQL set_stripe_mode\(true,false\)/);
  assert.match(r.out, /Finance signalera un écart/);
  for (const bad of ["10", "12,5", "51", "abc", "100"]) { const refused = run([TEST_KEY, "", bad]); assert.equal(refused.status, 1); assert.equal(refused.secrets, null); }
});

test("paiement.o1 : du test au réel avec des comptes de test ⇒ explication, OUI, sauvegarde, puis remise à zéro", () => {
  const before = `STRIPE_SECRET_KEY=${TEST_KEY}\nSTRIPE_WEBHOOK_SECRET=whsec_OLDTESTPLATFORM\nSTRIPE_CONNECT_WEBHOOK_SECRET=whsec_OLDTESTCONNECT1\n`;
  const refused = run([LIVE_KEY, "REEL", "non"], { state: "false 3 1", secrets: before });
  assert.equal(refused.status, 1); assert.equal(refused.secrets, before); assert.doesNotMatch(refused.log, /SQL |sauvegarde|DC /);
  assert.match(refused.out, /3 compte\(s\) de versement/); assert.match(refused.out, /1 paiement\(s\)/);
  const r = run([LIVE_KEY, "REEL", "OUI", "", "", "", "0"], { state: "false 3 1", secrets: before });
  assert.equal(r.status, 0, r.out);
  assert.ok(r.log.indexOf("sauvegarde") >= 0 && r.log.indexOf("sauvegarde") < r.log.indexOf("SQL set_stripe_mode(true,true)"));
  // Nouveau mode : les anciens secrets de test ne sont jamais gardés.
  assert.match(r.log, /NODE destinations stdin=sk_live_FAKELOCALONLY0001\|https:\/\/site.example.test\|non\|non\|/);
  assert.equal(value(r.secrets, "STRIPE_WEBHOOK_SECRET"), "whsec_FAKEPLATFORM01");
  // Même mode, rien à effacer : aucune question de plus, les destinations existantes sont gardées.
  const same = run([TEST_KEY, "", "", ""], { state: "false 3 1", secrets: before, dest: "PLATEFORME=garde\nCONNECT=garde" });
  assert.equal(same.status, 0, same.out); assert.doesNotMatch(same.log, /sauvegarde/);
  assert.match(same.log, /\|oui\|oui\|/); assert.equal(value(same.secrets, "STRIPE_WEBHOOK_SECRET"), "whsec_OLDTESTPLATFORM");
  assert.match(same.log, /SQL set_stripe_mode\(false,false\)/);
});

test("paiement.7 : clé restreinte ⇒ les deux secrets sont demandés sans écho et doivent être distincts", () => {
  const ok = run([TEST_KEY, "", "", "", "whsec_MANUALPLATFORM1", "whsec_MANUALCONNECT01"], { dest: "MANUEL=oui" });
  assert.equal(ok.status, 0, ok.out); assert.equal(value(ok.secrets, "STRIPE_CONNECT_WEBHOOK_SECRET"), "whsec_MANUALCONNECT01"); assert.doesNotMatch(ok.out, /whsec_MANUAL/);
  const same = run([TEST_KEY, "", "", "", "whsec_MANUALPLATFORM1", "whsec_MANUALPLATFORM1"], { dest: "MANUEL=oui" });
  assert.equal(same.status, 1); assert.equal(same.secrets, null);
});

test("paiement.7 : « etat » ne change rien et n’affiche aucun secret", () => {
  const before = `STRIPE_SECRET_KEY=${TEST_KEY}\nSTRIPE_WEBHOOK_SECRET=whsec_OLDTESTPLATFORM\nPLATFORM_FEE_BPS=1000\n`;
  const r = run([], { args: ["etat"], state: "false 2 0", secrets: before });
  assert.equal(r.status, 0, r.out); assert.equal(r.secrets, before);
  assert.match(r.out, /Clé Stripe sur ce serveur\s+: test/); assert.match(r.out, /Secret des comptes artisans\s+: non/); assert.match(r.out, /Comptes de versement d'artisans\s+: 2/);
  assert.doesNotMatch(r.out, /sk_test_|whsec_/); assert.doesNotMatch(r.log, /SQL |DC /);
});

test("paiement.7 : les événements demandés à Stripe sont exactement ceux que le webhook traite", () => {
  assert.deepEqual([...EVENEMENTS_FINANCIERS].sort(), Object.values(eventTypes).flat().sort());
  assert.deepEqual(EVENEMENTS_CONNECT, EVENEMENTS_FINANCIERS);
  assert.ok(EVENEMENTS_CONNECT.every((e: string) => financialEventType(e)));
  const route = readFileSync(new URL("../app/api/payments/webhook/route.ts", import.meta.url), "utf8") + readFileSync(new URL("../lib/payment-events.ts", import.meta.url), "utf8");
  for (const e of EVENEMENTS_PLATEFORME.filter((e: string) => !financialEventType(e))) assert.ok(route.includes(`"${e}"`), e);
  assert.equal(EVENEMENTS_PLATEFORME.filter((e: string) => !financialEventType(e)).length, 12);
  assert.deepEqual(adresses("https://s.example"), { plateforme: "https://s.example/api/payments/webhook", connect: "https://s.example/api/payments/webhook?source=connect" });
});

function fakeStripe(existing: Record<string, unknown>[] = [], o: { sessions?: unknown; account?: unknown; v2?: unknown; createFailsAt?: number } = {}) {
  const calls: [string, unknown][] = []; let n = 0;
  return { calls, client: {
    checkout: { sessions: { list: async () => { if (o.sessions instanceof Error) throw o.sessions; return o.sessions ?? { data: [] }; } } },
    accounts: { retrieveCurrent: async () => { if (o.account instanceof Error) throw o.account; return o.account ?? { country: "FR" }; } },
    v2: { core: { accounts: { list: async () => { if (o.v2 instanceof Error) throw o.v2; return { data: [] }; } } } },
    webhookEndpoints: {
      list: () => ({ async *[Symbol.asyncIterator]() { yield* existing; } }),
      del: async (id: string) => { calls.push(["del", id]); },
      create: async (p: Record<string, unknown>) => { if (n + 1 === o.createFailsAt) throw Error("provider down"); calls.push(["create", p]); return { id: "we_new" + ++n, secret: `whsec_CREATED${n}0000` }; },
    },
  } };
}
const V = "2026-10-28.endive";
test("paiement.7 : lecture réelle ; pays et Connect lus si la clé le permet", async () => {
  assert.deepEqual(await verifier(fakeStripe().client), { pays: "FR", connect: "oui" });
  const restricted = Object.assign(Error("no"), { type: "StripePermissionError" });
  assert.deepEqual(await verifier(fakeStripe([], { account: restricted, v2: restricted }).client), { pays: "", connect: "inconnu" });
  assert.deepEqual(await verifier(fakeStripe([], { v2: Object.assign(Error("blocked"), { type: "StripeInvalidRequestError" }) }).client), { pays: "FR", connect: "non" });
  await assert.rejects(verifier(fakeStripe([], { sessions: Object.assign(Error("bad key"), { type: "StripeAuthenticationError" }) }).client));
  assert.match(messageStripe({ type: "StripeAuthenticationError" }), /refuse cette clé/);
  assert.doesNotMatch(messageStripe({ type: "StripeInvalidRequestError", code: "x", message: "sk_test_SECRET" }), /sk_test/);
});

test("paiement.7 : destinations créées avec la version d’API de la bibliothèque ; gardées seulement si identiques et secret connu", async () => {
  const fresh = fakeStripe();
  const made = await destinations(fresh.client, "https://s.example", { plateforme: false, connect: false }, V);
  assert.match(made.plateforme.secret, /^whsec_/); assert.notEqual(made.plateforme.secret, made.connect.secret);
  const [first, second] = fresh.calls.map(c => c[1] as Record<string, unknown>);
  assert.deepEqual([first.url, first.connect, first.api_version], ["https://s.example/api/payments/webhook", undefined, V]);
  assert.deepEqual([second.url, second.connect, second.enabled_events], ["https://s.example/api/payments/webhook?source=connect", true, EVENEMENTS_CONNECT]);
  const current = [
    { id: "we_p", url: "https://s.example/api/payments/webhook", status: "enabled", api_version: V, enabled_events: [...EVENEMENTS_PLATEFORME].reverse() },
    { id: "we_c", url: "https://s.example/api/payments/webhook?source=connect", status: "enabled", api_version: "2020-01-01", enabled_events: EVENEMENTS_CONNECT },
    { id: "we_other", url: "https://other.example/hook", status: "enabled", api_version: V, enabled_events: ["*"] },
  ];
  const kept = fakeStripe(current);
  const r = await destinations(kept.client, "https://s.example", { plateforme: true, connect: true }, V);
  assert.deepEqual(r.plateforme, { secret: null, creee: false });
  assert.equal(r.connect.creee, true, "version d’API différente : remplacée");
  assert.deepEqual(kept.calls.map(c => c[0] === "del" ? c[1] : "create"), ["create", "we_c"], "la nouvelle existe avant que l’ancienne disparaisse");
  // Secret inconnu ici : la destination de ce site est remplacée, jamais celle d’un autre site.
  const unknown = fakeStripe(current);
  await destinations(unknown.client, "https://s.example", { plateforme: false, connect: false }, V);
  assert.deepEqual(unknown.calls.filter(c => c[0] === "del").map(c => c[1]), ["we_p", "we_c"]);
  await assert.rejects(destinations(fakeStripe().client, "http://s.example/path", { plateforme: false, connect: false }, V));
});

test("paiement.7 : création interrompue ⇒ les anciennes destinations restent, la nouvelle à moitié faite est retirée", async () => {
  const f = fakeStripe([{ id: "we_p", url: "https://s.example/api/payments/webhook", status: "enabled", api_version: "2020-01-01", enabled_events: [] }], { createFailsAt: 2 });
  await assert.rejects(destinations(f.client, "https://s.example", { plateforme: true, connect: true }, V));
  assert.deepEqual(f.calls.filter(c => c[0] === "del").map(c => c[1]), ["we_new1"]);
});

test("paiement.o1 : clé de test posée à la main avant le script ⇒ le passage au réel est reconnu et nettoyé", () => {
  const before = `STRIPE_SECRET_KEY=${TEST_KEY}\n`;
  const r = run([LIVE_KEY, "REEL", "OUI", "", "", "", "0"], { state: "aucun 2 0", secrets: before, env: "PLATFORM_FEE_BPS=1250\n" });
  assert.equal(r.status, 0, r.out); assert.match(r.out, /2 compte\(s\) de versement/);
  assert.ok(r.log.indexOf("SQL set_stripe_mode(false,false)") >= 0 && r.log.indexOf("SQL set_stripe_mode(false,false)") < r.log.indexOf("SQL set_stripe_mode(true,true)"));
  assert.equal(value(r.env, "PLATFORM_FEE_BPS"), "1500", "le mandat impose 15 % même si un ancien taux est enregistré");
  // Sans clé auparavant : rien à reconnaître, rien n’est effacé.
  const fresh = run([LIVE_KEY, "REEL", "", "", "", "0"], { state: "aucun 2 0" });
  assert.equal(fresh.status, 0, fresh.out); assert.match(fresh.log, /SQL set_stripe_mode\(true,false\)/); assert.doesNotMatch(fresh.log, /\(false,false\)/);
  assert.match(run([], { env: "PLATFORM_FEE_BPS=1250\n", args: ["etat"], state: "false 2 0", secrets: before }).out, /Commission de la plateforme \(%\)\s+: 12,50/);
});
