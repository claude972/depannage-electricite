// The server scripts (serveur/*.sh) played for real against fake docker/ssh/systemctl commands, in a throwaway folder.
// They prove order, refusals and what is never deleted; they do not prove Docker or PostgreSQL themselves.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

const ROOT = path.resolve(import.meta.dirname, "..");
const DOCKER = String.raw`#!/usr/bin/env bash
ligne="$(printf '%s ' "$@" | tr '\n' ' ')"; echo "$ligne[VERSION_SITE=$VERSION_SITE]" >> "$FAUX/journal"
if [ -n "$PANNE" ] && [[ "$ligne" =~ $PANNE ]]; then echo "panne simulée" >&2; exit 1; fi
case "$ligne" in
  "info "*) echo "$FAUX" ;;
  "network inspect "*) echo 172.18.0.1 ;;
  "image inspect "*) grep -qxF "${"$"}{3#*:}" "$FAUX/images" || exit 1 ;;
  "image ls "*) cat "$FAUX/images" ;;
  "image rm "*) grep -vxF "${"$"}{3#*:}" "$FAUX/images" > "$FAUX/i"; mv "$FAUX/i" "$FAUX/images" ;;
  *" build site "*) grep -qxF "$VERSION_SITE" "$FAUX/images" || echo "$VERSION_SITE" >> "$FAUX/images" ;;
  *" ps -a --format "*) cat "$FAUX/etats" ;;
  *" ps -aq "*) echo abc ;;
  *" -czf - "*) tar -cf - -C "$FAUX/donnees" . | gzip ;;
  *pg_basebackup*|*"tar -C "*) tar -cf - -C "$FAUX/donnees" . ;;
  *pg_dump*) echo dump ;;
  *query_to_xml*domdepannage-essai*|*domdepannage-essai*query_to_xml*) cat "$FAUX/relus" ;;
  *query_to_xml*) printf 'public.b 2\npublic.a 1\n' ;;
  *to_regclass*) cat "$FAUX/installee" ;;
  *"select version from"*) echo 202601010001 ;;
  *"from public.profiles p join"*) cat "$FAUX/autre-admin" ;;
  *"vault.decrypted_secrets"*) echo "${"$"}{VAULT:-t}" ;;
  *"storage.objects"*) echo 1 ;;
  *"find /restauration-fichiers"*) echo 1 ;;
  *" run --rm "*|*" -f - "*|*" exec -T site node "*) [ -t 0 ] || cat >> "$FAUX/entrees" ;;
esac
exit 0`;

type Bench = ReturnType<typeof bench>;
function bench() {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "dd-serveur-")));
  const fake = path.join(dir, "faux"), D = path.join(dir, "domdepannage"), bin = path.join(fake, "bin");
  for (const d of [bin, path.join(fake, "donnees"), path.join(fake, "systemd"), path.join(D, "etat")]) mkdirSync(d, { recursive: true });
  const file = (p: string, text: string, mode = 0o644) => { mkdirSync(path.dirname(p), { recursive: true }); writeFileSync(p, text); chmodSync(p, mode); };
  const command = (name: string, body: string) => file(path.join(bin, name), body, 0o755);
  command("docker", DOCKER);
  command("flock", `#!/bin/sh\necho "$*" >> "$FAUX/verrous"\nexit \${FLOCK_CODE:-0}\n`);
  for (const name of ["systemctl", "scp", "curl"]) command(name, `#!/bin/sh\necho "${name} $*" >> "$FAUX/journal"\nexit \${${name.toUpperCase()}_CODE:-0}\n`);
  file(path.join(fake, "images"), "ancienne\nlocal\nperimee\n"); file(path.join(fake, "installee"), "t\n"); file(path.join(fake, "autre-admin"), "f\n");
  file(path.join(fake, "relus"), "public.a 1\npublic.b 2\n"); file(path.join(fake, "donnees/fichier"), "contenu\n"); file(path.join(fake, "journal"), "");
  file(path.join(fake, "etats"), ["porte running ", "site running healthy", "base running healthy", "comptes running healthy", "api running ", "fichiers running healthy", "direct running ", "courriels running "].join("\n") + "\n");
  const code = (name: string, version: string | null) => {
    cpSync(path.join(ROOT, "serveur"), path.join(D, name, "serveur"), { recursive: true, filter: source => !/\.env$|sauvegardes|local-autorite/.test(source) });
    file(path.join(D, name, "supabase/migrations/202601010001_ancienne.sql"), "select 1;");
    file(path.join(D, name, "supabase/migrations/202601010002_simple.sql"), "select 'simple';");
    file(path.join(D, name, "supabase/migrations/202601010003_bloc.sql"), "begin;\nselect 'bloc';\ncommit;");
    if (version) file(path.join(D, name, "VERSION"), version + "\n");
  };
  const env = { HOTE_SITE: "site.test", HOTE_API: "api.test", PORT_LOCAL: "8470", APP_ENVIRONMENT: "recette", POSTGRES_PASSWORD: "motcommun", NOTIFICATION_DELIVERY_SECRET: "s", PASSERELLE_PARTAGEE: "172.18.0.1", CLE_SAUVEGARDE: "cle-essai", VERSION_SITE: "ancienne" };
  const envFile = path.join(D, "etat/.env");
  const writeEnv = (values: Record<string, string>) => file(envFile, Object.entries(values).map(([k, v]) => `${k}=${v}\n`).join(""), 0o600);
  writeEnv(env); code("code", "nouvelle"); code("precedent", "ancienne");
  const run = (script: string, options: { args?: string[]; env?: Record<string, string>; input?: string } = {}) => {
    const r = spawnSync(path.join(D, "code/serveur", script), options.args ?? [], { encoding: "utf8", input: options.input ?? "",
      env: { PATH: `${bin}:${process.env.PATH}`, TMPDIR: dir, HOME: dir, FAUX: fake, PANNE: "", VERSION_SITE: "", RESERVE_MO: "1", PLACE_CONSTRUCTION_MO: "1", SYSTEMD_DOSSIER: path.join(fake, "systemd"), PAUSE: "0", ...options.env } as unknown as NodeJS.ProcessEnv });
    return { code: r.status, out: r.stdout + r.stderr };
  };
  return { dir, D, fake, bin, env, envFile, writeEnv, file, code, run,
    journal: () => readFileSync(path.join(fake, "journal"), "utf8"), inputs: () => existsSync(path.join(fake, "entrees")) ? readFileSync(path.join(fake, "entrees"), "utf8") : "",
    images: () => readFileSync(path.join(fake, "images"), "utf8").trim().split("\n"), setting: (name: string) => new RegExp(`^${name}=(.*)$`, "m").exec(readFileSync(envFile, "utf8"))?.[1],
    backups: () => existsSync(path.join(D, "etat/sauvegardes")) ? readdirSync(path.join(D, "etat/sauvegardes")).filter(n => n.endsWith(".chiffre")).sort() : [] };
}
const scenario = (name: string, work: (b: Bench) => void) => test(name, () => { const b = bench(); try { work(b); } finally { rmSync(b.dir, { recursive: true, force: true }); } });
const order = (text: string, ...parts: string[]) => { let at = -1; for (const part of parts) { const next = text.indexOf(part, at + 1); assert.ok(next > at, `« ${part} » attendu ensuite dans :\n${text}`); at = next; } };

test("every script parses and nothing reaches beyond the project", () => {
  const folder = path.join(ROOT, "serveur");
  const scripts = [...readdirSync(folder), ...readdirSync(path.join(folder, "local")).map(n => `local/${n}`)].filter(n => n.endsWith(".sh"));
  for (const name of scripts) {
    execFileSync("bash", ["-n", path.join(folder, name)]);
    const source = readFileSync(path.join(folder, name), "utf8").replace(/^\s*#.*$/gm, "");
    assert.doesNotMatch(source, /docker (system|builder|volume|container|network) prune|docker image prune(?! -f --filter label=com\.docker\.compose\.project=domdepannage)/, name);
  }
  // The list sent to the server is written by hand: a missing or forgotten entry stops here.
  const sent = readFileSync(path.join(folder, "fichiers-envoyes"), "utf8").trim().split("\n");
  for (const entry of sent) assert.ok(existsSync(path.join(ROOT, entry)), entry);
  const imported = readFileSync(path.join(folder, "Dockerfile"), "utf8");
  assert.match(imported, /COPY --from=construction \/app\/serveur\/site\.mjs/);
  const vercel = JSON.parse(readFileSync(path.join(ROOT, "vercel.json"), "utf8"));
  assert.equal(vercel.git.deploymentEnabled, false);
});

test("a new migration carries its own transaction", () => {
  const folder = path.join(ROOT, "supabase/migrations");
  for (const name of readdirSync(folder).filter(n => n.endsWith(".sql") && n > "20261226")) {
    const sql = readFileSync(path.join(folder, name), "utf8");
    assert.match(sql, /^\s*begin;/im, `${name} : « begin; » manque`);
    assert.match(sql, /^\s*commit;\s*$/im, `${name} : « commit; » manque`);
  }
});

scenario("installer: build, back up, migrate, then switch; two images kept", b => {
  const r = b.run("installer.sh"); assert.equal(r.code, 0, r.out);
  const log = b.journal();
  order(log, "run --rm --no-deps -T porte caddy validate", " build site ", "up -d --wait --no-recreate base", "pg_basebackup", "-U supabase_admin -h 127.0.0.1 -d postgres -f -", "up -d --wait base comptes fichiers api", "--single-transaction", " up -d --wait [", "restart porte", "exec -T porte wget -q -T 5 -O /dev/null --header Host: site.test http://127.0.0.1/api/health", "image rm domdepannage-site:perimee");
  assert.equal(b.backups().length, 1);
  assert.equal(b.setting("VERSION_SITE"), "nouvelle"); assert.equal(b.setting("CLE_SAUVEGARDE"), "cle-essai"); assert.equal(b.setting("POSTGRES_PASSWORD"), "motcommun");
  assert.deepEqual(b.images(), ["ancienne", "nouvelle"]);
  // Each service has its own password, and none of them appears on a command line.
  const passwords = ["MDP_COMPTES", "MDP_API", "MDP_FICHIERS"].map(n => b.setting(n)!);
  assert.equal(new Set([...passwords, "motcommun"]).size, 4);
  for (const p of passwords) { assert.match(p, /^[0-9a-f]{48}$/); assert.ok(b.inputs().includes(`with password '${p}'`)); assert.ok(!log.includes(p)); }
  assert.match(b.inputs(), /^set log_statement='none'/m); assert.match(b.inputs(), /alter user supabase_admin with password 'motcommun'/);
  // Migrations: the applied one is skipped; without its own transaction, the record joins it.
  assert.ok(!b.inputs().includes("ancienne")); assert.match(log, /--single-transaction -f - -c insert into supabase_migrations\.schema_migrations\(version,name\) values\('202601010002','simple'\)/);
  assert.match(log, /-d postgres -c insert into supabase_migrations\.schema_migrations\(version,name\) values\('202601010003','bloc'\)/);
  assert.match(log, /systemctl enable --now domdepannage-sauvegarde\.timer/);
  // Replayed, it changes neither the secrets nor the version kept for the way back.
  const before = readFileSync(b.envFile, "utf8"); assert.equal(b.run("installer.sh").code, 0);
  assert.deepEqual(readFileSync(b.envFile, "utf8").split("\n").sort(), before.split("\n").sort()); assert.deepEqual(b.images(), ["ancienne", "nouvelle"]);
});
scenario("installer: a failed build or backup touches neither the database nor the site", b => {
  const gate = b.run("installer.sh", { env: { PANNE: "caddy validate" } });
  assert.equal(gate.code, 1); assert.match(gate.out, /panne simulée[\s\S]*fichier de la porte/); assert.doesNotMatch(b.journal(), / build | up | exec /);
  const build = b.run("installer.sh", { env: { PANNE: " build site " } });
  assert.equal(build.code, 1); assert.match(build.out, /ne se construit pas/); assert.doesNotMatch(b.journal(), / up | exec /);
  const backup = b.run("installer.sh", { env: { PANNE: "pg_basebackup" } });
  assert.equal(backup.code, 1); assert.match(backup.out, /La sauvegarde a échoué/); assert.equal(b.inputs(), ""); assert.doesNotMatch(b.journal(), /up -d --wait base comptes/);
  assert.equal(b.setting("VERSION_SITE"), "ancienne"); assert.equal(b.setting("MDP_API"), undefined);
  assert.equal(b.run("installer.sh", { env: { FLOCK_CODE: "1" } }).code, 1);
  // The copy outside the server is the nightly job's duty: its failure is said, and does not hold an update back.
  b.writeEnv({ ...b.env, DESTINATION_EXTERNE: "copie@ailleurs.test:/sauvegardes" });
  const away = b.run("installer.sh", { env: { SCP_CODE: "1" } }); assert.equal(away.code, 0, away.out); assert.match(away.out, /copie hors du serveur a échoué/); assert.equal(b.setting("VERSION_SITE"), "nouvelle");
  assert.match(b.run("installer.sh", { env: { PLACE_CONSTRUCTION_MO: "999999999" } }).out, /Mo libres/);
});
scenario("installer: when the new site does not start, the previous one comes back", b => {
  const r = b.run("installer.sh", { env: { PANNE: "up -d --wait \\[|/api/health" } });
  assert.equal(r.code, 1); assert.match(b.journal(), /up -d --no-build --no-deps --wait site \[VERSION_SITE=ancienne\]/); assert.equal(b.setting("VERSION_SITE"), "ancienne");
});
scenario("installer: a first installation creates its secrets once and has nothing to back up", b => {
  rmSync(b.envFile); b.file(path.join(b.fake, "installee"), "f\n"); rmSync(path.join(b.D, "precedent"), { recursive: true });
  assert.notEqual(b.run("installer.sh").code, 0); assert.ok(!existsSync(b.envFile));
  const r = b.run("installer.sh", { env: { HOTE_SITE: "site.test", HOTE_API: "api.test" } }); assert.equal(r.code, 0, r.out);
  assert.equal(b.setting("APP_ENVIRONMENT"), "production"); assert.equal(b.setting("PASSERELLE_PARTAGEE"), "172.18.0.1"); assert.equal(b.backups().length, 0);
});

const receive = (b: Bench, archive: Buffer, version = "suivante") => spawnSync("sh", ["-c", `set -- ${b.D} ${version}\n${readFileSync(path.join(ROOT, "serveur/recevoir.sh"), "utf8")}`], { input: archive, encoding: "utf8", env: { PATH: `${b.bin}:${process.env.PATH}` } as unknown as NodeJS.ProcessEnv });
const parcel = (b: Bench) => execFileSync("tar", ["-czf", "-", "-C", path.join(b.D, "precedent"), "serveur", "supabase"], { maxBuffer: 1 << 26 });
scenario("receiving a version never deletes secrets or backups, even after an interruption", b => {
  const archive = parcel(b), state = path.join(b.D, "etat");
  // Old layout: everything lives in the code; the second folder is what a cut transfer left behind.
  const secret = readFileSync(b.envFile, "utf8"); rmSync(b.envFile);
  b.file(path.join(b.D, "code/serveur/.env"), secret); b.file(path.join(b.D, "code/VERSION"), "ancienne\n");
  b.file(path.join(b.D, "nouveau/serveur/sauvegardes/domdepannage-1.tar.chiffre"), "archive"); b.file(path.join(b.D, "nouveau/serveur/.env"), "AUTRE=1\n");
  const cut = receive(b, archive.subarray(0, archive.length >> 1)); assert.notEqual(cut.status, 0);
  assert.equal(readFileSync(path.join(b.D, "code/VERSION"), "utf8"), "ancienne\n");
  const r = receive(b, archive); assert.equal(r.status, 0, r.stderr);
  assert.equal(readFileSync(b.envFile, "utf8"), secret); assert.equal(readFileSync(path.join(state, "sauvegardes/domdepannage-1.tar.chiffre"), "utf8"), "archive");
  const [kept] = readdirSync(path.join(state, "a-verifier")); assert.equal(readFileSync(path.join(state, "a-verifier", kept, ".env"), "utf8"), "AUTRE=1\n");
  assert.equal(readFileSync(path.join(b.D, "code/VERSION"), "utf8"), "suivante\n"); assert.equal(readFileSync(path.join(b.D, "precedent/VERSION"), "utf8"), "ancienne\n");
  // « suivante » was never put in service: the version kept for the way back stays « ancienne ».
  assert.equal(receive(b, archive, "encore").status, 0);
  assert.equal(readFileSync(path.join(b.D, "code/VERSION"), "utf8"), "encore\n"); assert.equal(readFileSync(path.join(b.D, "precedent/VERSION"), "utf8"), "ancienne\n");
  // Sending again the version in service keeps the real previous one for the way back.
  b.writeEnv({ ...b.env, VERSION_SITE: "encore" }); assert.equal(receive(b, archive, "encore").status, 0);
  assert.equal(readFileSync(path.join(b.D, "code/VERSION"), "utf8"), "encore\n"); assert.equal(readFileSync(path.join(b.D, "precedent/VERSION"), "utf8"), "ancienne\n");
  assert.equal(receive(b, archive, "apres").status, 0); assert.equal(readFileSync(path.join(b.D, "precedent/VERSION"), "utf8"), "encore\n");
});
test("sending requires a committed and pushed version", () => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "dd-envoi-")));
  try {
    const repo = path.join(dir, "depot"), bin = path.join(dir, "bin"), git = (...args: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=QA", "-c", "user.email=qa@example.test", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8", stdio: "pipe" });
    mkdirSync(path.join(repo, "serveur"), { recursive: true }); mkdirSync(bin);
    for (const name of ["envoyer.sh", "recevoir.sh"]) cpSync(path.join(ROOT, "serveur", name), path.join(repo, "serveur", name));
    writeFileSync(path.join(repo, "serveur/fichiers-envoyes"), "serveur\n");
    writeFileSync(path.join(bin, "ssh"), `#!/bin/sh\necho "$*" >> ${dir}/ssh\n[ "$1" = -n ] || cat > ${dir}/recu\n`, { mode: 0o755 });
    execFileSync("git", ["init", "-q", repo]); execFileSync("git", ["init", "-q", "--bare", path.join(dir, "distant")]); git("add", "."); git("commit", "-qm", "un"); git("remote", "add", "origin", path.join(dir, "distant"));
    const send = () => spawnSync(path.join(repo, "serveur/envoyer.sh"), ["root@serveur.test"], { encoding: "utf8", env: { PATH: `${bin}:${process.env.PATH}`, HOME: dir } as unknown as NodeJS.ProcessEnv });
    assert.match(send().stdout, /pas encore poussé/); assert.ok(!existsSync(path.join(dir, "ssh")));
    git("push", "-q", "origin", "HEAD:refs/heads/travail"); git("fetch", "-q", "origin");
    const r = send(); assert.equal(r.status, 0, r.stderr);
    assert.match(execFileSync("tar", ["-tzf", path.join(dir, "recu")], { encoding: "utf8" }), /serveur\/recevoir\.sh/);
    assert.match(readFileSync(path.join(dir, "ssh"), "utf8"), new RegExp(`set -- /opt/domdepannage ${git("rev-parse", "--short", "HEAD").trim()}`));
    writeFileSync(path.join(repo, "serveur/fichiers-envoyes"), "app\n"); assert.match(send().stdout, /ne sont pas enregistrés/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

scenario("going back restores image and code, both ways, and leaves the state folder alone", b => {
  b.writeEnv({ ...b.env, VERSION_SITE: "nouvelle", MDP_API: "motapi" }); b.file(path.join(b.fake, "images"), "ancienne\nnouvelle\n");
  const r = b.run("revenir.sh"); assert.equal(r.code, 0, r.out);
  assert.match(b.journal(), /up -d --no-build --wait \[VERSION_SITE=ancienne\]/); assert.equal(b.setting("VERSION_SITE"), "ancienne");
  assert.equal(readFileSync(path.join(b.D, "code/VERSION"), "utf8"), "ancienne\n"); assert.equal(readFileSync(path.join(b.D, "precedent/VERSION"), "utf8"), "nouvelle\n");
  assert.match(b.inputs(), /alter user authenticator with password 'motapi'/);
  assert.equal(b.run("../../precedent/serveur/revenir.sh").code, 0); assert.equal(b.setting("VERSION_SITE"), "nouvelle"); assert.equal(readFileSync(path.join(b.D, "code/VERSION"), "utf8"), "nouvelle\n");
  b.file(path.join(b.fake, "images"), "nouvelle\n");
  const missing = b.run("revenir.sh"); assert.equal(missing.code, 1); assert.match(missing.out, /n'existe plus/); assert.equal(readFileSync(path.join(b.D, "code/VERSION"), "utf8"), "nouvelle\n");
});
scenario("going back to a version older than the state folder still finds its settings", b => {
  b.writeEnv({ ...b.env, VERSION_SITE: "nouvelle", MDP_API: "motapi" }); rmSync(path.join(b.D, "precedent/VERSION"));
  b.file(path.join(b.D, "precedent/serveur/commun.sh"), "# ancien\n"); b.file(path.join(b.D, "precedent/serveur/compose.yaml"), "services: {}\n");
  const r = b.run("revenir.sh"); assert.equal(r.code, 0, r.out);
  assert.equal(b.setting("VERSION_SITE"), "local"); assert.equal(readFileSync(path.join(b.D, "code/serveur/.env"), "utf8"), readFileSync(b.envFile, "utf8"));
  assert.match(b.inputs(), /alter user authenticator with password 'motcommun'/);
});

scenario("backup: encrypted, complete, pruned with care, refused with a clear message", b => {
  const folder = path.join(b.D, "etat/sauvegardes"), old = new Date(Date.now() - 40 * 86400e3);
  for (let i = 10; i < 20; i++) { b.file(path.join(folder, `domdepannage-202601${i}-000000.tar.chiffre`), "x"); utimesSync(path.join(folder, `domdepannage-202601${i}-000000.tar.chiffre`), old, old); }
  b.file(path.join(b.D, "etat/secrets-site.env"), "STRIPE=x\n");
  const r = b.run("sauvegarder.sh"); assert.equal(r.code, 0, r.out);
  const names = b.backups(); assert.equal(names.length, 7, "the seven latest stay whatever their age");
  const clear = execFileSync("sh", ["-c", `openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass pass:cle-essai -in "${path.join(folder, names.at(-1)!)}" | tar -tf - | sort`], { encoding: "utf8" });
  assert.deepEqual(clear.trim().split("\n"), ["./", "./base.dump", "./base.tar.gz", "./comptes", "./env", "./fichiers.tar.gz", "./image-base", "./reglages-base.tar", "./secrets-site.env"]);
  assert.doesNotMatch(b.journal(), /scp|cle-essai/);
  b.writeEnv({ ...b.env, DESTINATION_EXTERNE: "copie@ailleurs.test:/sauvegardes" });
  assert.equal(b.run("sauvegarder.sh").code, 0); assert.match(b.journal(), /scp .*copie@ailleurs\.test:\/sauvegardes\//);
  assert.match(b.run("sauvegarder.sh", { env: { SCP_CODE: "1" } }).out, /copie hors du serveur a échoué/);
  b.writeEnv({ ...b.env, CLE_SAUVEGARDE: "" }); const refused = b.run("sauvegarder.sh"); assert.equal(refused.code, 1); assert.match(refused.out, /CLE_SAUVEGARDE manque/);
  assert.deepEqual(readdirSync(folder).filter(n => n.startsWith(".")), [], "no clear-text leftovers");
});
scenario("restore trial: a separate project, always removed, and a real comparison", b => {
  assert.equal(b.run("sauvegarder.sh").code, 0); b.file(path.join(b.fake, "journal"), "");
  const r = b.run("restaurer.sh"); assert.equal(r.code, 0, r.out); assert.match(r.out, /2 tables, 1 pièces jointes/);
  const log = b.journal().trim().split("\n");
  assert.ok(log.length > 5 && log.every(line => line.startsWith("compose -p domdepannage-essai ")), log.join("\n")); assert.match(log.at(-1)!, /down -v/);
  assert.match(readFileSync(path.join(b.D, "etat/essais-restauration"), "utf8"), /domdepannage-.*2 tables/);
  b.file(path.join(b.fake, "relus"), "public.a 1\npublic.b 9\n"); b.file(path.join(b.fake, "journal"), "");
  const wrong = b.run("restaurer.sh"); assert.equal(wrong.code, 1); assert.match(wrong.out, /public\.b 2[\s\S]*nombre de lignes/); assert.match(b.journal().trim().split("\n").at(-1)!, /down -v/);
  assert.match(b.run("restaurer.sh", { env: { CLE_SAUVEGARDE: "fausse" } }).out, /ne s'ouvre pas/);
  b.file(path.join(b.fake, "relus"), "public.a 1\npublic.b 2\n"); const vault = b.run("restaurer.sh", { env: { VAULT: "f" } }); assert.equal(vault.code, 1); assert.match(vault.out, /clé de Vault/);
  assert.equal(readFileSync(path.join(b.D, "etat/essais-restauration"), "utf8").trim().split("\n").length, 1);
});
scenario("restore in place: only after a typed confirmation, a trial and a backup", b => {
  assert.equal(b.run("sauvegarder.sh").code, 0); const archive = path.join(b.D, "etat/sauvegardes", b.backups()[0]);
  b.file(path.join(b.fake, "journal"), ""); const no = b.run("restaurer.sh", { args: ["--en-place", archive], input: "oui\n" });
  assert.equal(no.code, 1); assert.equal(b.journal(), "");
  b.file(path.join(b.fake, "verrous"), "");
  const r = b.run("restaurer.sh", { args: ["--en-place", archive], input: "RESTAURER\n" }); assert.equal(r.code, 0, r.out);
  // It holds the trial lock too (the weekly trial would empty its working folder), then the installation lock, taken once.
  assert.deepEqual(readFileSync(path.join(b.fake, "verrous"), "utf8").trim().split("\n").filter(l => !l.endsWith(" 8")), ["-w 0 7", "-w 0 9"]);
  order(b.journal(), "-p domdepannage-essai", "down -v", "pg_basebackup", " stop ", " run --rm ", "up -d --wait base ", " build site ", "/api/health");
  assert.doesNotMatch(b.journal().split("\n").filter(l => !l.includes("-p domdepannage-essai")).join("\n"), /compose\.yaml down| volume /);
});

scenario("watch: reports, restarts a stuck service but never the database", b => {
  assert.equal(b.run("sauvegarder.sh").code, 0); b.file(path.join(b.D, "etat/essais-restauration"), "ok\n"); b.file(path.join(b.bin, "openssl"), "#!/bin/sh\nexit 0\n", 0o755);
  b.file(path.join(b.bin, "df"), "#!/bin/sh\necho x; echo 'd 1 1 1 40% /'\n", 0o755);
  const fine = b.run("surveiller.sh"); assert.equal(fine.code, 0, fine.out); assert.match(b.journal(), /https:\/\/site\.test\/api\/health/); assert.doesNotMatch(b.journal(), /restart/);
  b.file(path.join(b.fake, "etats"), "porte running \nsite running unhealthy\nbase running unhealthy\ncomptes running healthy\napi exited \nfichiers running healthy\ndirect running \ncourriels running \n");
  b.file(path.join(b.bin, "df"), "#!/bin/sh\necho x; echo 'd 1 1 1 91% /'\n", 0o755); for (const n of b.backups()) { const old = new Date(Date.now() - 30 * 3600e3); utimesSync(path.join(b.D, "etat/sauvegardes", n), old, old); }
  const bad = b.run("surveiller.sh", { env: { CURL_CODE: "22" } }); assert.equal(bad.code, 1);
  for (const text of [/site a été relancé/, /base ne répond plus/, /api est arrêté/, /91 %/, /26 heures/, /api\/health/]) assert.match(bad.out, text);
  assert.match(b.journal(), /restart site/); assert.doesNotMatch(b.journal(), /restart base/);
  // No address configured: nothing is sent. Configured: one message per change of situation.
  assert.ok(!b.inputs().includes("alerte@")); b.writeEnv({ ...b.env, ALERTE_EMAIL: "alerte@example.test", SMTP_HOST: "smtp.test" }); b.file(path.join(b.fake, "etats"), "");
  b.run("surveiller.sh"); b.run("surveiller.sh"); assert.equal(b.inputs().split("alerte@example.test").length, 2);
  const during = b.run("surveiller.sh", { env: { FLOCK_CODE: "1" } }); assert.equal(during.code, 0); assert.match(during.out, /reporté/);
});
scenario("timers belong to the project and point at its scripts", b => {
  assert.equal(b.run("minuteurs.sh").code, 0); const units = path.join(b.fake, "systemd");
  assert.deepEqual(readdirSync(units).sort(), ["commissions", "essai-restauration", "sauvegarde", "surveillance"].flatMap(n => [`domdepannage-${n}.service`, `domdepannage-${n}.timer`]));
  assert.ok(readFileSync(path.join(units, "domdepannage-sauvegarde.service"), "utf8").includes(`ExecStart=${b.D}/code/serveur/sauvegarder.sh\n`));
  assert.match(readFileSync(path.join(units, "domdepannage-sauvegarde.timer"), "utf8"), /OnCalendar=\*-\*-\* 03:20:00 America\/Martinique\nPersistent=true/);
});

scenario("trial accounts: refused in production, hidden after each trial, closed only once a real administrator exists", b => {
  const trial = b.run("essai-parcours.sh", { env: { PANNE: "domdepannage-site-1" } }); assert.notEqual(trial.code, 0);
  assert.match(b.journal().trim().split("\n").at(-1)!, /set available=false/);
  const alone = b.run("essai-parcours.sh", { args: ["--nettoyer"] }); assert.equal(alone.code, 1); assert.match(alone.out, /administrateur\.sh/);
  assert.match(b.inputs(), /application_status='suspended'/); assert.doesNotMatch(b.inputs(), /banned_until/); assert.ok(existsSync(path.join(b.D, "etat/comptes-essai.env")));
  b.file(path.join(b.fake, "autre-admin"), "t\n"); assert.equal(b.run("essai-parcours.sh", { args: ["--nettoyer"] }).code, 0);
  assert.match(b.inputs(), /banned_until/); assert.ok(!existsSync(path.join(b.D, "etat/comptes-essai.env"))); assert.equal(b.setting("APP_ENVIRONMENT"), "production");
  assert.match(b.run("essai-parcours.sh").out, /Réservé à la recette/);
});
scenario("administrator: typed twice, never on a command line", b => {
  const answer = (second: string) => ["Proprietaire@Example.test", "Prénom", "Nom", "phrase secrète 42", second].join("\n") + "\n";
  assert.match(b.run("administrateur.sh", { input: answer("autre phrase 42") }).out, /différents/); assert.equal(b.journal(), "");
  const r = b.run("administrateur.sh", { input: answer("phrase secrète 42") }); assert.equal(r.code, 0, r.out);
  assert.ok(b.inputs().startsWith("proprietaire@example.test\nphrase secrète 42\nPrénom\nNom\n")); assert.ok(!b.journal().includes("phrase secrète")); assert.ok(!r.out.includes("phrase secrète"));
});

test("l'image du site contient tous les fichiers que next.config.ts lit au démarrage", () => {
  const lire = (chemin: string) => readFileSync(new URL(`../${chemin}`, import.meta.url), "utf8");
  const importes = [...lire("next.config.ts").matchAll(/from "\.\/([^"]+)"/g)].map((m) => `${m[1]}.ts`);
  assert.ok(importes.length > 0);
  for (const fichier of importes) {
    assert.match(lire("serveur/Dockerfile"), new RegExp(`COPY --from=construction .*/app/${fichier.replaceAll(".", "\\.")} `), fichier);
    assert.doesNotMatch(lire(fichier), /from "(\.|@\/)/, `${fichier} : un import de plus serait à copier aussi`);
  }
});

test("la candidature de recette envoie les trois justificatifs avant sa soumission", async () => {
  const { isValidSiret } = await import("../shared/siret");
  const source = readFileSync(path.join(ROOT, "serveur/essai-parcours.mjs"), "utf8");
  assert.ok(isValidSiret(source.match(/siret: "(\d{14})"/)?.[1] ?? ""));
  assert.match(source, /action: "send_quote", valid_until: validUntil/);
  assert.match(source, /quote_terms\?quote_id=eq/);
  const before = source.split('action: "submit_application"')[0];
  assert.match(before, /\["registration", "liability", "qualification"\]/);
  assert.match(before, /\/api\/documents/);
  assert.match(before, /action: "link_credential"/);
});
