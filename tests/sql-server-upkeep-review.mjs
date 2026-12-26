// serveur.7 / serveur.11 — the SQL files played by serveur/essai-parcours.sh --nettoyer and the purge of the
// cron history, against every migration in isolated PostgreSQL (Auth/Storage/cron stubs, synthetic accounts).
import { isolatedMigrationSql } from './sql-isolated-migrations.mjs';
import { readFile, readdir } from 'node:fs/promises';
import assert from 'node:assert/strict';
const { PGlite } = await import(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const db = new PGlite();
await db.exec(`
create role anon; create role authenticated; create role service_role bypassrls;
create schema auth;
create table auth.users(id uuid primary key,raw_user_meta_data jsonb default '{}',email text,email_confirmed_at timestamptz,phone text,phone_confirmed_at timestamptz,banned_until timestamptz);
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
grant usage on schema auth to authenticated,anon,service_role;
grant execute on function auth.uid() to authenticated,anon,service_role;
create schema storage;
create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text,name text);
alter table storage.objects enable row level security;
`);
const dir = new URL('../supabase/migrations/', import.meta.url);
for (const file of (await readdir(dir)).filter(name => name.endsWith('.sql')).sort())
  await db.exec((await isolatedMigrationSql(db, file, await readFile(new URL(file, dir), 'utf8'), { announce() {} })).replace('create extension if not exists pgcrypto;', ''));

const one = async (sql, args = []) => Object.values((await db.query(sql, args)).rows[0])[0];
const script = async name => db.exec(await readFile(new URL(`../serveur/${name}`, import.meta.url), 'utf8'));
const id = n => `10000000-0000-4000-8000-00000000000${n}`;
const trial = '@essai.domdepannage.invalid';
const people = { client: [id(1), 'client' + trial, 'client'], artisan: [id(2), 'artisan' + trial, 'artisan'], admin: [id(3), 'admin' + trial, 'client'],
  realClient: [id(4), 'client@example.test', 'client'], realArtisan: [id(5), 'artisan@example.test', 'artisan'], owner: [id(6), 'proprietaire@example.test', 'client'] };
for (const [uid, email, role] of Object.values(people))
  await db.query('insert into auth.users(id,raw_user_meta_data,email,email_confirmed_at) values($1,$2,$3,now())', [uid, JSON.stringify({ role, full_name: 'QA ' + email }), email]);
for (const [uid] of Object.values(people)) await db.query('insert into auth.sessions(id,user_id) values(gen_random_uuid(),$1)', [uid]);
await db.query("update public.profiles set role='admin' where id=$1", [people.admin[0]]);
for (const who of ['artisan', 'realArtisan']) {
  await db.query('update public.profiles set artisan_approved=true where id=$1', [people[who][0]]);
  await db.query(`insert into public.artisan_profiles(user_id,company_name,siret,legal_status,address,postal_codes,categories,application_status,available)
    values($1,'QA','00000000000000','QA','Adresse QA',array['97200'],array['socket'],'approved',true)`, [people[who][0]]);
}
const job = async (n, client, artisan, status) => db.query(`insert into public.interventions(id,client_id,artisan_id,category,description,address,postal_code,city,urgency,status,estimate_min_cents,estimate_max_cents)
  values($1,$2,$3,'socket','Essai QA de dossier','1 rue QA','97200','Fort-de-France','scheduled',$4,8000,12000)`, [`20000000-0000-4000-8000-00000000000${n}`, client, artisan, status]);
await job(1, people.client[0], people.artisan[0], 'accepted');
await job(2, people.client[0], null, 'requested');
await job(3, people.realClient[0], people.realArtisan[0], 'accepted');
const eligible = () => one("select count(*)::int from public.artisan_profiles a join public.profiles p on p.id=a.user_id where a.available and p.artisan_approved and a.application_status='approved'");
assert.equal(await eligible(), 2);

// Step 1 leaves the real people alone and can be replayed.
for (let i = 0; i < 2; i++) await script('essai-nettoyer.sql');
assert.equal(await eligible(), 1, 'only the real artisan can still be offered a mission');
assert.deepEqual((await db.query('select status from public.interventions order by id')).rows.map(r => r.status), ['cancelled', 'cancelled', 'accepted']);
assert.equal(await one('select count(*)::int from public.quotes'), 0);

// Step 2 is refused as a whole while the trial administrator is the only one.
await assert.rejects(script('essai-fermer-comptes.sql'), /last super admin/); await db.exec('rollback');
assert.equal(await one('select count(*)::int from auth.users where banned_until is not null'), 0);
await db.query("update public.profiles set role='admin' where id=$1", [people.owner[0]]);
await script('essai-fermer-comptes.sql');
assert.deepEqual((await db.query("select id from public.profiles where role='admin'")).rows.map(r => r.id), [people.owner[0]]);
assert.deepEqual((await db.query('select email from auth.users where banned_until>now() order by email')).rows.map(r => r.email), ['admin' + trial, 'artisan' + trial, 'client' + trial]);
assert.equal(await one('select count(*)::int from auth.sessions'), 3);

// Cron history: one daily job, whose command keeps seven days.
const jobs = (await db.query("select * from cron.job where jobname='depannage_cron_history_v1'")).rows;
assert.equal(jobs.length, 1); assert.equal(jobs[0].active, true); assert.equal(jobs[0].schedule, '17 7 * * *');
const migration = await readFile(new URL('20261226183000_cron_history_retention.sql', dir), 'utf8');
await db.exec(migration);
assert.equal(await one("select count(*)::int from cron.job where jobname='depannage_cron_history_v1'"), 1, 'replay keeps a single job');
await db.exec(`create table cron.job_run_details(runid int,start_time timestamptz,end_time timestamptz);
 insert into cron.job_run_details values(1,now()-interval '9 days',now()-interval '9 days'),(2,now()-interval '9 days',null),(3,now()-interval '1 day',now()-interval '1 day'),(4,null,null);`);
await db.exec(jobs[0].command);
assert.deepEqual((await db.query('select runid from cron.job_run_details order by runid')).rows.map(r => r.runid), [3, 4]);
console.log('PASS: server trial cleanup and cron history retention (isolated PostgreSQL, not the server)');
await db.close();
