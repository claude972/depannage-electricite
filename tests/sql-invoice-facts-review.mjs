import { isolatedMigrationSql } from './sql-isolated-migrations.mjs';
import { completeApplications } from "./artisan-application-fixture.mjs";
process.on('uncaughtException',error=>{console.error(error.message,error.query||'',error.detail||'');process.exit(1)});
// Invoice facts, notice, VAT note, warranty availability (migration 20261226120004) — isolated PostgreSQL execution of all versioned migrations, with explicit Auth/Storage/cron stubs.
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
create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb,'{"aal":"aal2"}'::jsonb)$$;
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

await completeApplications(db);
let checks=0;
const ids={client:'10000000-0000-4000-8000-000000000001',outside:'10000000-0000-4000-8000-000000000002',artisan:'10000000-0000-4000-8000-000000000003',nextArtisan:'10000000-0000-4000-8000-000000000004',owner:'10000000-0000-4000-8000-000000000005',reader:'10000000-0000-4000-8000-000000000006',admin:'10000000-0000-4000-8000-000000000007'};
for(const[name,id]of Object.entries(ids))await db.query('insert into auth.users(id,raw_user_meta_data,email,email_confirmed_at)values($1,$2,$3,now())',[id,JSON.stringify({role:name.includes('rtisan')?'artisan':name==='owner'||name==='reader'?'manager':'client',full_name:'QA '+name}),name.toLowerCase()+'@example.invalid']);
await db.query("update public.profiles set role='admin'where id=$1",[ids.admin]);
async function as(actor,sql,args=[]){await db.exec('set role authenticated');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[ids[actor]||'']);try{return await db.query(sql,args);}finally{await db.exec('reset role');}}
async function service(sql,args=[]){await db.exec('set role service_role');await db.query("select set_config('request.jwt.claim.sub','',false)");try{return await db.query(sql,args);}finally{await db.exec('reset role');}}
const scalar=async(actor,sql,args=[])=>(await as(actor,sql,args)).rows[0].v;
function ok(v,m){assert.ok(v,m);checks++;}async function denied(fn,code){await assert.rejects(fn,e=>e.code===code);checks++;}
for(const actor of ['artisan','nextArtisan']){await as(actor,"select public.save_artisan_profile('Electricité QA','12345678901234','EI',0,'12 rue de test QA',array['97200'],array['panel'])");await as(actor,'select public.submit_artisan_application()');await as('admin','select public.decide_artisan_application($1,\'approve\',coalesce((select application_version from public.artisan_profiles where user_id=$1),0),gen_random_uuid())',[ids[actor]]);}
const org=(await db.query("insert into public.organizations(name,owner_id)values('Organisation QA',$1)returning id",[ids.owner])).rows[0].id;
for(const[name,role]of [['owner','owner'],['reader','viewer']])await db.query('insert into public.organization_members values($1,$2,$3)',[org,ids[name],role]);
const site=(await db.query("insert into public.sites(organization_id,name,type,address)values($1,'Site QA','office','Adresse synthétique QA')returning id",[org])).rows[0].id;
const hiddenSite=(await db.query("insert into public.sites(organization_id,name,type,address)values($1,'Site non affecté QA','office','Adresse synthétique QA')returning id",[org])).rows[0].id;
await db.query("insert into public.organization_member_site_scopes values($1,$2,'selected')",[org,ids.reader]);await db.query('insert into public.organization_member_site_grants values($1,$2,$3,false)',[org,ids.reader,site]);
async function fixture(actor,siteId=null){
 const j=(await db.query("insert into public.interventions(client_id,artisan_id,site_id,category,description,address,postal_code,city,urgency,status,estimate_min_cents,estimate_max_cents)values($1,$2,$3,'panel','Panne synthétique QA sans client réel','12 rue de test QA','97200','Commune QA','scheduled','completed',10000,20000)returning *",[ids[actor],ids.artisan,siteId])).rows[0];
 const q=(await db.query("insert into public.quotes(intervention_id,artisan_id,lines,subtotal_cents,tax_rate,tax_cents,total_cents,status)values($1,$2,'[{\"label\":\"Prestation synthétique QA\",\"quantity\":1,\"unit_price_cents\":10000}]',10000,20,2000,12000,'accepted')returning *",[j.id,ids.artisan])).rows[0];
 const session='cs_test_QA'+crypto.randomUUID().replaceAll('-','');await service("insert into public.payments(quote_id,session_id,total_cents,currency,status)values($1,$2,12000,'eur','pending')",[q.id,session]);await service('select public.confirm_stripe_payment($1,$2,$3,$4,12000,$5)',['evt_QA'+crypto.randomUUID().replaceAll('-',''),'checkout.session.completed',session,q.id,'eur']);
 const payment=(await db.query('select *from public.payments where quote_id=$1',[q.id])).rows[0];return{job:j,quote:q,payment,session};
}
async function fixtureZero(actor,siteId=null){
 const j=(await db.query("insert into public.interventions(client_id,artisan_id,site_id,category,description,address,postal_code,city,urgency,status,estimate_min_cents,estimate_max_cents)values($1,$2,$3,'panel','Panne synthétique QA sans client réel','12 rue de test QA','97200','Commune QA','scheduled','completed',10000,20000)returning *",[ids[actor],ids.artisan,siteId])).rows[0];
 const q=(await db.query("insert into public.quotes(intervention_id,artisan_id,lines,subtotal_cents,tax_rate,tax_cents,total_cents,status)values($1,$2,'[{\"label\":\"Prestation synthétique QA\",\"quantity\":1,\"unit_price_cents\":10000}]',10000,0,0,10000,'accepted')returning *",[j.id,ids.artisan])).rows[0];
 const session='cs_test_QA'+crypto.randomUUID().replaceAll('-','');await service("insert into public.payments(quote_id,session_id,total_cents,currency,status)values($1,$2,10000,'eur','pending')",[q.id,session]);await service('select public.confirm_stripe_payment($1,$2,$3,$4,10000,$5)',['evt_QA'+crypto.randomUUID().replaceAll('-',''),'checkout.session.completed',session,q.id,'eur']);
 const payment=(await db.query('select *from public.payments where quote_id=$1',[q.id])).rows[0];return{job:j,quote:q,payment,session};
}
const a=await fixture('client'),b=await fixture('owner',site);
const ready=async(basis,payment)=>scalar('admin','select public.platform_invoice_readiness($1,$2)v',[basis,payment]);
const issue=async(basis,payment)=>(await scalar('admin','select public.platform_issue_invoice($1,$2,$3)v',[crypto.randomUUID(),basis,payment])).invoice;

// p6.7 — the refusal says whose details are missing and proposes the address of the dossier.
let r=await ready('service',a.payment.id);
ok(r.ready===false&&r.missing.includes('billing_contact'),'billing contact still required');
ok(r.preview.billing_subject.subject_kind==='profile'&&r.preview.billing_subject.subject_id===ids.client&&r.preview.billing_subject.name==='QA client'&&r.preview.billing_subject.recorded===false,'missing contact names the client');
ok(r.preview.billing_subject.suggested_address==='12 rue de test QA, 97200 Commune QA','address of the dossier proposed');
r=await ready('service',b.payment.id);
ok(r.preview.billing_subject.subject_kind==='organization'&&r.preview.billing_subject.subject_id===org&&r.preview.billing_subject.name==='Organisation QA','missing contact names the organisation of the site');
ok(Array.isArray(r.warnings)&&r.warnings.length===0,'no VAT warning at 20 %');

// p6.7 — the client records its own billing name and address; nobody else's, no company number.
let own=await scalar('client','select public.read_own_billing_contact()v');
ok(own.contact===null&&own.suggested.legal_name==='QA client'&&own.suggested.address==='12 rue de test QA, 97200 Commune QA','own contact empty, suggestion from the last dossier');
await denied(()=>as('client',"select public.set_own_billing_contact('',' 4 rue de test QA ')"),'22023');
await denied(()=>as('client',"select public.set_own_billing_contact('Client QA','x')"),'22023');
await denied(()=>as('artisan',"select public.set_own_billing_contact('Artisan QA','4 rue de test QA')"),'42501');
await denied(()=>as('',"select public.set_own_billing_contact('Anonyme','4 rue de test QA')"),'42501');
own=await scalar('client',"select public.set_own_billing_contact('  Client synthétique QA ','4 rue de test QA')v");
ok(own.contact.legal_name==='Client synthétique QA'&&own.contact.version===1,'own contact recorded, trimmed');
await denied(()=>as('client',"select public.set_own_billing_contact('Autre','4 rue de test QA')"),'P0001');
own=await scalar('client',"select public.set_own_billing_contact('Client synthétique QA','6 rue de test QA',1)v");
ok(own.contact.version===2&&own.contact.address==='6 rue de test QA','own contact revised with its version');
ok((await db.query("select count(*)::int n from public.platform_billing_contacts where subject_id<>$1",[ids.client])).rows[0].n===0,'only its own row');
const journal=(await db.query("select details from public.platform_audit where action='billing_contact_updated' order by id desc limit 1")).rows[0].details;
ok(JSON.stringify(Object.keys(journal).sort())==='["by_subject","version"]'&&journal.by_subject===true&&journal.version===2,'journal says the client did it, without copying its name or address');
r=await ready('service',a.payment.id);
ok(r.ready===true&&r.preview.recipient.name==='Client synthétique QA'&&r.preview.billing_subject.recorded===true,'the client contact makes the invoice ready');
// The finance operator still revises it, with the current version.
await as('admin',"select public.platform_set_billing_contact('profile',$1,'Client synthétique QA','4 rue de test QA',null,null,2)",[ids.client]);
await as('admin',"select public.platform_set_billing_contact('organization',$1,'Organisation synthétique QA','8 rue de test QA',null,null,null)",[org]);

// p6.10, p6.7 — issuing freezes the dates beside the invoice and tells the requesters.
const before=(await db.query("select count(*)::int n from public.notifications where payload->>'subject'='invoice_issued'")).rows[0].n;
const personal=await issue('service',a.payment.id),company=await issue('service',b.payment.id);
let facts=await scalar('client','select public.invoice_facts($1)v',[personal.id]);
ok(facts.payment_method==='stripe'&&facts.payment_settled_at&&new Date(facts.payment_settled_at).getTime()===new Date(a.payment.paid_at).getTime(),'settlement date and method frozen');
ok(facts.service_completed_at===null&&facts.vat_exemption_note===null,'no completion date is invented when the dossier has none');
ok(JSON.stringify(await scalar('admin','select public.invoice_facts($1)v',[personal.id]))===JSON.stringify(facts)&&JSON.stringify(await scalar('artisan','select public.invoice_facts($1)v',[personal.id]))===JSON.stringify(facts),'same facts for finance and the issuer');
await denied(()=>as('outside','select public.invoice_facts($1)',[personal.id]),'P0002');
await denied(()=>as('client','select public.invoice_facts($1)',[company.id]),'P0002');
for(const actor of ['client','artisan','admin'])await denied(()=>as(actor,'select * from public.platform_invoice_facts'),'42501');
await assert.rejects(db.query("update public.platform_invoice_facts set payment_method=null where invoice_id=$1",[personal.id]));checks++;
await assert.rejects(db.query("delete from public.platform_invoice_facts where invoice_id=$1",[personal.id]));checks++;
const d=await scalar('client','select public.customer_invoice_document($1)v',[personal.id]);
ok(!('service_completed_at' in d.invoice)&&!('facts' in d)&&Object.keys(d.invoice.issuer).sort().join()==='address,legal_name,legal_status,profile_id,siret,vat_number','register row and customer document unchanged');
let notices=(await db.query("select recipient_id,kind,title,body,intervention_id,payload from public.notifications where payload->>'subject'='invoice_issued' order by created_at,id")).rows;
ok(notices.length===before+2,'one notice per invoice');
const mine=notices.find(n=>n.payload.invoice_id===personal.id);
ok(mine.recipient_id===ids.client&&mine.kind==='payment_confirmed'&&mine.title==='Facture disponible'&&mine.body===`La facture ${personal.number} de votre intervention est disponible dans votre dossier.`&&mine.intervention_id===a.job.id,'the client is told its invoice is available');
ok(notices.find(n=>n.payload.invoice_id===company.id).recipient_id===ids.owner,'the organisation requester is told');
// A replay issues nothing and tells nobody twice.
const replayKey=crypto.randomUUID(),c=await fixture('client');
const once=await scalar('admin','select public.platform_issue_invoice($1,$2,$3)v',[replayKey,'service',c.payment.id]),twice=await scalar('admin','select public.platform_issue_invoice($1,$2,$3)v',[replayKey,'service',c.payment.id]);
ok(once.replayed===false&&twice.replayed===true&&twice.invoice.id===once.invoice.id,'replay answers the same invoice');
ok((await db.query("select count(*)::int n from public.notifications where payload->>'invoice_id'=$1",[once.invoice.id])).rows[0].n===1&&(await db.query("select count(*)::int n from public.platform_invoice_facts where invoice_id=$1",[once.invoice.id])).rows[0].n===1,'replay adds neither notice nor facts');
// Commission invoice: its artisan is told.
await as('admin','select public.platform_set_setting($1,$2,null)',['invoice_issuer',JSON.stringify({legal_name:'Plateforme synthétique QA',siret:'98765432109876',address:'16 rue de test QA',vat_number:null,commission_vat_rate:20})]);
await service('select public.platform_record_commission_withheld($1,$2,$3,$4,$5,$6,1200,$7)',[a.payment.id,'evt_fee_QA','application_fee.created',a.session,'fee_QA','succeeded','eur']);
r=await ready('platform_commission',a.payment.id);ok(r.ready===true&&r.preview.billing_subject===null&&r.warnings.length===0,'commission readiness has no billing subject');
const commission=await issue('platform_commission',a.payment.id);
const told=(await db.query("select recipient_id,title from public.notifications where payload->>'invoice_id'=$1",[commission.id])).rows;
ok(told.length===1&&told[0].recipient_id===ids.artisan&&told[0].title==='Facture de commission disponible','the artisan is told about its commission invoice');

// donnees.13 — the artisan's VAT exemption note: recorded by itself, frozen at 0 %, a warning when missing.
await denied(()=>as('client',"select public.set_artisan_vat_exemption_note('TVA non applicable')"),'42501');
await denied(()=>as('artisan',"select public.set_artisan_vat_exemption_note('ab')"),'22023');
await denied(()=>as('artisan',"select public.set_artisan_vat_exemption_note($1)",['x'.repeat(201)]),'22023');
ok(!('vat_exemption_note' in (await db.query('select public.quote_document_issuer($1)v',[ids.artisan])).rows[0].v),'issuer of quote documents unchanged without a note');
const saved=(await as('artisan',"select (public.set_artisan_vat_exemption_note('  TVA non applicable — mention de test QA  ')).vat_exemption_note v")).rows[0].v;
ok(saved==='TVA non applicable — mention de test QA','note recorded, trimmed');
ok((await db.query('select public.quote_document_issuer($1)v',[ids.artisan])).rows[0].v.vat_exemption_note===saved,'note enters the issuer frozen in quote documents');
r=await ready('service',c.payment.id);ok(r.preview.vat_exemption_note===null,'note not carried on an invoice with VAT');
ok((await as('artisan',"select (public.set_artisan_vat_exemption_note('')).vat_exemption_note v")).rows[0].v===null,'note removed');
const z=await fixtureZero('client');
await db.query("update public.interventions set completed_at=now()-interval '2 days' where id=$1",[z.job.id]);
r=await ready('service',z.payment.id);
ok(r.ready===true&&r.warnings.length===1&&r.warnings[0]==='vat_exemption_note_missing'&&r.preview.vat_exemption_note===null,'0 % without a note: a warning, the invoice stays possible');
await as('artisan',"select public.set_artisan_vat_exemption_note('TVA non applicable — mention de test QA')");
r=await ready('service',z.payment.id);ok(r.warnings.length===0&&r.preview.vat_exemption_note==='TVA non applicable — mention de test QA','0 % with the note: no warning');
const exempt=await issue('service',z.payment.id);
await as('artisan',"select public.set_artisan_vat_exemption_note('Autre mention de test QA')");
facts=await scalar('client','select public.invoice_facts($1)v',[exempt.id]);
ok(facts.vat_exemption_note==='TVA non applicable — mention de test QA'&&facts.service_completed_at!==null,'note and date of the work frozen at issuance, later edits do not reach the invoice');

// p6.7 — an organisation without billing details, billed through its requester: only that person, who
// alone may open the invoice, is told; the other managers of the site are not.
const other=(await db.query("insert into public.organizations(name,owner_id)values('Organisation sans coordonnées QA',$1)returning id",[ids.owner])).rows[0].id;
for(const[name,role]of [['owner','owner'],['outside','manager']])await db.query('insert into public.organization_members values($1,$2,$3)',[other,ids[name],role]);
const bare=(await db.query("insert into public.sites(organization_id,name,type,address)values($1,'Site QA 2','office','Adresse synthétique QA')returning id",[other])).rows[0].id;
const e=await fixture('outside',bare);
await scalar('outside',"select public.set_own_billing_contact('Gestionnaire QA','10 rue de test QA')v");
const direct=await issue('service',e.payment.id);
const reached=(await db.query("select recipient_id,organization_id from public.notifications where payload->>'invoice_id'=$1",[direct.id])).rows;
ok(direct.recipient.subject_kind==='profile'&&reached.length===1&&reached[0].recipient_id===ids.outside&&reached[0].organization_id===null,'invoice made out to one person: only that person is told');
ok((await scalar('outside','select public.customer_invoice_document($1)v',[direct.id])).invoice.id===direct.id,'the person told can open it');
await denied(()=>as('owner','select public.customer_invoice_document($1)',[direct.id]),'P0002');

// Erasure of an account: its billing details are blanked once every settled dossier has its invoice.
const erase=async id=>(await service('select public.erase_billing_contact($1)v',[id])).rows[0].v;
for(const actor of ['client','admin'])await denied(()=>as(actor,'select public.erase_billing_contact($1)',[ids.client]),'42501');
ok(JSON.stringify(await erase(ids.artisan))==='{"kept":false,"erased":0}','nothing recorded, nothing to erase');
const waiting=await fixture('client');
ok(JSON.stringify(await erase(ids.client))==='{"kept":true,"erased":0}','a settled dossier without its invoice keeps the details');
await issue('service',waiting.payment.id);
ok(JSON.stringify(await erase(ids.client))==='{"kept":false,"erased":1}','every invoice issued: details erased');
const blank=(await db.query("select legal_name,address,siret,vat_number from public.platform_billing_contacts where subject_kind='profile' and subject_id=$1",[ids.client])).rows[0];
ok(blank.legal_name==='Compte effacé'&&blank.address==='Adresse effacée'&&blank.siret===null&&blank.vat_number===null,'neutral values');
ok((await scalar('admin','select public.customer_invoice_document($1)v',[personal.id]).catch(()=>null))===null&&(await db.query('select recipient from public.platform_invoices where id=$1',[personal.id])).rows[0].recipient.name==='Client synthétique QA','the invoice already issued keeps its own');

// p6.9 — where the warranty of a dossier stands, with the rule request_warranty applies.
const state=async(actor,id)=>scalar(actor,'select public.warranty_availability($1)v',[id]);
const unpaid=(await db.query("insert into public.interventions(client_id,artisan_id,category,description,address,postal_code,city,urgency,status,completed_at,estimate_min_cents,estimate_max_cents)values($1,$2,'panel','Panne synthétique QA sans client réel','12 rue de test QA','97200','Commune QA','scheduled','completed',now(),10000,20000)returning id",[ids.client,ids.artisan])).rows[0].id;
let w=await state('client',unpaid);
ok(w.state==='awaiting_payment'&&w.open_until!==null,'finished, not settled: awaiting the settlement');
await db.query("update public.interventions set status='paid',paid_at=now() where id=$1",[z.job.id]);
w=await state('client',z.job.id);
ok(w.state==='open'&&Math.abs(new Date(w.open_until).getTime()-(Date.now()+363*86400000))<3*86400000&&typeof w.requests_enabled==='boolean','settled: open until one year after the end of the work');
await db.query("update public.interventions set completed_at=now()-interval '1 year 1 day' where id=$1",[z.job.id]);
ok((await state('client',z.job.id)).state==='expired','over after one year');
const fresh=(await db.query("insert into public.interventions(client_id,category,description,address,postal_code,city,urgency,estimate_min_cents,estimate_max_cents)values($1,'panel','Panne synthétique QA sans client réel','12 rue de test QA','97200','Commune QA','scheduled',10000,20000)returning id",[ids.client])).rows[0].id;
ok((await state('client',fresh)).state==='not_completed'&&(await state('client',fresh)).open_until===null,'not finished: nothing announced');
await denied(()=>state('outside',z.job.id),'P0002');
console.log(`PASS invoice facts (${checks} checks)`);
