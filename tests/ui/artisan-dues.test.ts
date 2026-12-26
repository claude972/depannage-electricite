import test from "node:test";
import assert from "node:assert/strict";
import { duesFor, duesHeading, feeNotice, dueActions, dueSummary, cashFee, canDeclareCash } from "../../shared/artisan-dues-ui";

const id = "10000000-0000-4000-8000-000000000001";
const other = "10000000-0000-4000-8000-000000000002";
const due = {id, intervention_id:id, artisan_id:other, kind:"cash_commission", status:"pending_confirmation", amount_cents:1500, created_at:"2026-12-26T14:00:00Z",paid_at:null} as const;
const reply = {role:"artisan", mandate_active:true, dues:[due]};
test("mandat et créances restent liés au rôle, au compte et au dossier", () => {
  const shape=duesFor("artisan",other,id);
  assert.ok(shape.safeParse(reply).success);
  for(const wrong of [{...reply,role:"client"},{...reply,mandate_active:"true"}, ...[{amount_cents:-1},{intervention_id:other},{artisan_id:id},{status:"other"}].map(change=>({...reply,dues:[{...due,...change}]}))]) assert.equal(shape.safeParse(wrong).success,false);
});
test("seuls les impayés confirmés ou en échec sont à prélever", () => {
  assert.deepEqual(dueActions("client", due, false),["confirm","dispute"]);
  assert.deepEqual(dueActions("client", {...due, status:"disputed"},false),[]);
  assert.deepEqual(dueActions("admin", {...due, status:"disputed",cash_disputed_by_client:true},false),["approve","cancel"]);
  assert.deepEqual(dueActions("admin", {...due, status:"disputed",cash_disputed_by_client:false},false),[]);
  assert.deepEqual(dueActions("artisan", {...due, status:"due"},false),[]);
  for (const status of ["due","failed"] as const) assert.deepEqual(dueActions("artisan",{...due,status},true),["collect"]);
  for (const status of ["paid","processing","cancelled"] as const) assert.deepEqual(dueActions("admin",{...due,status},true),[]);
  assert.equal(dueSummary([due,{...due,status:"due"},{...due,status:"failed"},{...due,status:"processing"},{...due,status:"paid"}]),3000);
});
test("espèces uniquement sur autorisation explicite, montant accepté arrondi au centime", () => {
  assert.equal(cashFee(10010),1502);
  const allowed={method:"on_site",status:"due_on_site",currency:"eur",amount_cents:10010,can_declare:true,available:true};
  assert.ok(canDeclareCash(allowed));
  for (const patch of [{can_declare:false},{available:false},{amount_cents:null},{currency:"usd"},{amount_cents:0},{method:"card_hold"}]) assert.equal(canDeclareCash({...allowed,...patch}),false);
});

test("le sous-total à la limite du serveur avertit que l’historique peut être tronqué",()=>{
  assert.doesNotMatch(duesHeading([due]),/incomplet/);
  const rows=Array.from({length:250},()=>({...due,status:"failed" as const}));
  assert.match(duesHeading(rows),/250.*incomplet/);
  assert.equal(dueSummary(rows),375000);
  assert.match(feeNotice(),/15 %.*avenants.*frais réels de Stripe.*SEPA/);
});

test("frais SEPA figés par ligne, sans double comptage ni frais appliqués aux anciennes lignes",()=>{
  const shape=duesFor("artisan",other,id);
  const old={...due,status:"due" as const};
  const rows=shape.parse({...reply,sepa_fee_cents:81,dues:[old,{...old,sepa_fee_cents:0},{...old,status:"failed",sepa_fee_cents:37},{...old,status:"processing",sepa_fee_cents:37}]});
  assert.equal(rows.sepa_fee_cents,81);
  assert.equal(dueSummary(rows.dues),4537);
  assert.equal(shape.parse({...reply,sepa_fee_cents:null}).sepa_fee_cents,null);
  for (const invalid of [-1,0.5,"37"]) {
    assert.equal(shape.safeParse({...reply,sepa_fee_cents:invalid}).success,false);
    assert.equal(shape.safeParse({...reply,dues:[{...old,sepa_fee_cents:invalid}]}).success,false);
  }
});
