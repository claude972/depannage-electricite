import test from 'node:test';
import assert from 'node:assert/strict';
import { loadModule, ApiError } from './documents/harness';
const id = (n:number) => `10000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const actor=id(1), job=id(2);
const row=(n:number)=>({id:id(n),intervention_id:job,client_id:actor,description:'QA problème déclaré',status:'resolved',resolution:'',created_at:'2026-11-07T12:00:00.123456Z',updated_at:'2026-11-07T12:00:00.123456Z',terms_version:null});
type Options={rows?:unknown[];active?:unknown[];hidden?:boolean;revoke?:boolean;error?:boolean;gate?:unknown;parties?:unknown;anonymous?:boolean;availability?:unknown};
function setup(o:Options={}){
 let access=0;const calls:unknown[][]=[];
 const db={rpc:async(name?:string)=>({error:null,data:name==='admin_warranty_parties'?o.parties??[]:name==='warranty_availability'?o.availability??null:o.gate??false}),from(table:string){let fields='';const q:any={};
 for(const method of ['select','eq','in','or','order'])q[method]=(...args:unknown[])=>{calls.push([table,method,...args]);if(method==='select')fields=String(args[0]);return q;};
 q.limit=async(n:number)=>{calls.push([table,'limit',n]);if(table==='interventions'){access++;return{error:null,data:o.hidden||(o.revoke&&access>1)?[]:[{id:job}]};}return{error:o.error?{}:null,data:fields==='id,intervention_id,status'?o.active??[]:o.rows??[]};};return q;}};
 const route=loadModule('app/api/warranty/route.ts',{'@/lib/supabase/server':{ApiError,authenticatedClient:async()=>{if(o.anonymous)throw new ApiError(401,'Session');return{db,user:{id:actor}};},dbError:(e:unknown)=>{if(e)throw new ApiError(503,'Indisponible');}}}) as any;
 return {calls,get:(query='')=>route.GET(new Request('https://example.test/api/warranty'+query))};
}
test('100+1 stable page, cursor scope and microseconds, minimal projection',async()=>{
 const h=setup({rows:Array.from({length:101},(_,n)=>({...row(200-n),secret:'PRIVATE'}))});const r=await h.get();assert.equal(r.status,200);const b=await r.json();assert.equal(b.cases.length,100);assert.equal(b.has_active,null);assert.equal(b.enabled,false);assert.ok(!JSON.stringify(b).includes('PRIVATE'));
 const cursor=JSON.parse(Buffer.from(b.next_cursor,'base64url').toString());assert.equal(cursor.at,'2026-11-07T12:00:00.123456Z');
 const next=setup({rows:[row(100)]});assert.equal((await next.get('?cursor='+b.next_cursor)).status,200);assert.ok(next.calls.some(c=>c[1]==='or'&&String(c[2]).includes('.123456Z')));
 assert.equal((await setup().get('?intervention_id='+job+'&cursor='+b.next_cursor)).status,422);
 cursor.actor=id(7);assert.equal((await setup().get('?cursor='+Buffer.from(JSON.stringify(cursor)).toString('base64url'))).status,422);
});
test('filtered active proof independent of visible page; no active case is proven',async()=>{
 const h=setup({rows:[row(20)],active:[{id:id(3),intervention_id:job,status:'reviewing'}]});const r=await h.get('?intervention_id='+job);assert.equal(r.status,200);assert.equal((await r.json()).has_active,true);assert.ok(h.calls.some(c=>c[0]==='warranty_cases'&&c[1]==='in'&&c[2]==='status'));
 const empty=await setup().get('?intervention_id='+job);assert.deepEqual(await empty.json(),{cases:[],enabled:false,next_cursor:null,has_active:false});assert.equal(empty.headers.get('cache-control'),'private, no-store');
});
test('scope refusals, revoke, malformed data and errors fail closed',async()=>{
 for(const o of [{hidden:true},{revoke:true}])assert.equal((await setup(o).get('?intervention_id='+job)).status,404);
 assert.equal((await setup({anonymous:true}).get()).status,401);
 for(const q of ['?unknown=x','?intervention_id=bad','?cursor=bad','?cursor=a&cursor=b'])assert.equal((await setup().get(q)).status,422);
 for(const o of [{error:true},{gate:'true'},{rows:[{}]},{rows:[row(3),row(4)]},{rows:[{...row(3),intervention_id:id(5)}]},{active:[{id:id(3),intervention_id:id(5),status:'reviewing'}]}]){
 const r=await setup(o).get('?intervention_id='+job);assert.equal(r.status,503);assert.equal(r.headers.get('retry-after'),'2');assert.equal(r.headers.get('cache-control'),'private, no-store');}
});
test('the administration reads dossier and parties with each case; other readers receive the cases alone',async()=>{
 const party={case_id:id(20),intervention_id:job,reference:'INT-100000',client_id:actor,client_name:'Paula',requested_by_name:'Paula',artisan_id:id(9),artisan_name:'Alix'};
 const admin=await setup({rows:[row(20)],parties:[party]}).get();assert.equal(admin.status,200);
 const first=(await admin.json()).cases[0];
 assert.deepEqual([first.intervention_reference,first.client_name,first.artisan_name,first.artisan_id],['INT-100000','Paula','Alix',id(9)]);
 const other=await setup({rows:[row(20)]}).get();assert.equal('intervention_reference' in (await other.json()).cases[0],false);
 // A party that does not belong to the case's dossier is ignored.
 const wrong=await setup({rows:[row(20)],parties:[{...party,intervention_id:id(5)}]}).get();assert.equal('client_name' in (await wrong.json()).cases[0],false);
});

// p6.9 — the dossier says where its warranty stands (migration 20261226120004).
test('availability of the warranty is carried for one dossier, never invented',async()=>{
 const open={state:'open',open_until:'2027-12-25T15:30:00.000000+00:00',requests_enabled:true};
 assert.deepEqual((await (await setup({availability:open}).get('?intervention_id='+job)).json()).availability,open);
 assert.equal((await (await setup({availability:{state:'awaiting_payment',open_until:'2027-12-25T15:30:00+00:00',requests_enabled:false}}).get('?intervention_id='+job)).json()).availability.state,'awaiting_payment');
 for(const bad of [null,{state:'soon',open_until:null,requests_enabled:true},{state:'open',open_until:'demain',requests_enabled:true}])assert.ok(!('availability' in await (await setup({availability:bad}).get('?intervention_id='+job)).json()));
 assert.ok(!('availability' in await (await setup({availability:open}).get()).json()),'only for one dossier');
});
