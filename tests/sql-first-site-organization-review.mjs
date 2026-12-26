import { isolatedMigrationSql } from './sql-isolated-migrations.mjs';
process.on('uncaughtException',error=>{console.error(error.message,error.query||'',error.detail||'');process.exit(1)});
// ENT-01 (first site names its organisation) — isolated PostgreSQL execution of all versioned migrations, with explicit Auth/Storage/cron stubs.
// Install pinned @electric-sql/pglite@0.5.13 outside the app; PGLITE_MODULE selects its dist/index.js.
// Every fixture below is synthetic QA data: no real site, rate, delay, calendar or regulation.
import { readFile, readdir } from 'node:fs/promises';
import assert from 'node:assert/strict';
const { PGlite } = await import(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const db = new PGlite();
await db.exec(`
create role anon; create role authenticated; create role service_role bypassrls;
create schema auth;
create table auth.users(id uuid primary key,raw_user_meta_data jsonb default '{}',email text,email_confirmed_at timestamptz,phone text,phone_confirmed_at timestamptz);
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
grant usage on schema auth to authenticated,anon,service_role;
grant execute on function auth.uid() to authenticated,anon,service_role;
create schema storage;
create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text,name text);
alter table storage.objects enable row level security;
`);
const dir = new URL('../supabase/migrations/', import.meta.url);
for (const file of (await readdir(dir)).filter((name) => name.endsWith('.sql')).sort()) {
  const sql = (await isolatedMigrationSql(db, file, await readFile(new URL(file,dir),'utf8'))).replace('create extension if not exists pgcrypto;','-- pgcrypto omitted in isolated stub harness only');
  await db.exec(sql);
}

let checks=0;
const ids={manager:'10000000-0000-4000-8000-000000000001',second:'10000000-0000-4000-8000-000000000002',client:'10000000-0000-4000-8000-000000000003'};
for(const[name,id]of Object.entries(ids))await db.query('insert into auth.users(id,raw_user_meta_data,email,email_confirmed_at)values($1,$2,$3,now())',[id,JSON.stringify({role:name==='client'?'client':'manager',full_name:'QA '+name}),name+'@example.invalid']);
await db.query("update public.profiles set role='manager' where id in ($1,$2)",[ids.manager,ids.second]);
async function as(actor,sql,args=[]){await db.exec('set role authenticated');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[ids[actor]||'']);try{return await db.query(sql,args);}finally{await db.exec('reset role');}}
const first=async(actor,org,name='Site QA')=>(await as(actor,'select * from public.create_first_site($1,$2,$3,$4,$5)',[name,'syndic','12 rue de test QA',0,org])).rows[0];
function ok(v,m){assert.ok(v,m);checks++;}async function denied(fn,code){await assert.rejects(fn,e=>e.code===code);checks++;}
const orgs=async(actor)=>(await db.query('select id,name from public.organizations where owner_id=$1',[ids[actor]])).rows;
for(const bad of ['   ','a'.repeat(161),'QA'+String.fromCharCode(7),null])await denied(()=>first('manager',bad),'22023');
ok((await orgs('manager')).length===0,'a refused name creates nothing');
await denied(()=>first('client','Client QA'),'42501');await denied(()=>first('nobody','Personne'),'42501');
const site=await first('manager','  Syndic QA  ');
let mine=await orgs('manager');ok(mine.length===1&&mine[0].name==='Syndic QA'&&site.organization_id===mine[0].id,'organisation named with its first site');
await first('manager','Autre nom','Deuxième site');mine=await orgs('manager');ok(mine.length===1&&mine[0].name==='Syndic QA','an existing organisation is never renamed');
ok((await orgs('second')).length===0,'no effect on another account');
await as('second',"select * from public.create_site('Site mobile','office','12 rue de test QA',0,null)");
ok((await orgs('second'))[0].name==='Mon organisation','the existing command is unchanged');
await db.exec('set role anon');await denied(()=>db.query("select public.create_first_site('S','syndic','12 rue QA',0,'O')"),'42501');await db.exec('reset role');
console.log(JSON.stringify({sql:'PASS',checks}));await db.close();
