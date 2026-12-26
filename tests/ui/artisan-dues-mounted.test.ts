import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

const pw=process.env.QA_PLAYWRIGHT_PATH, chromium=process.env.QA_CHROMIUM_PATH;
const skip=!pw || !chromium || !existsSync(chromium) || !existsSync(path.join(pw,"index.mjs")) ? "Playwright ou Chrome indisponible" : false;
const actor="10000000-0000-4000-8000-000000000001", job="20000000-0000-4000-8000-000000000002";
const entry=`
import {createRoot} from "react-dom/client";
import {ArtisanDues} from "./components/role/artisan-dues";
import {OnsiteSettlement} from "./components/role/onsite-settlement";
import {IssueForm} from "./components/features/platform-operations/platform-finance-view";
const root=createRoot(document.getElementById("root"));
const context={userId:()=>"${actor}",generation:()=>1};
const job="${job}";
window.commands=[];
window.invoice=()=>{
  window.invoiceCalls=[];
  window.fetch=async url=>{
    window.invoiceCalls.push(url);
    return Response.json({payments:[{payment_id:job,intervention_id:job,amount_cents:1500,paid_at:"2026-12-27T14:00:00Z"}]});
  };
  const ctx={scopeKey:"admin",canWrite:true,busy:false,act:async work=>work(),client:{
    load:{ledger:async()=>({entries:[],page:{total:0,limit:25,has_more:false,next_cursor:null}})},
    command:{invoiceReadiness:async body=>{
      window.invoiceCalls.push(body);
      return {ready:true,missing:[],preview:{subtotal_cents:1500,tax_cents:0,total_cents:1500}};
    }},
  }};
  root.render(<IssueForm ctx={ctx} onIssued={()=>{}} onBilling={()=>{}}/>);
};
window.mount=(role,status,mode="")=>{
  window.fetch=async (url,init)=>{
    let response={role,sepa_fee_cents:mode==="waiting"?null:81,mandate_active:!["no-mandate","waiting"].includes(mode),dues:[{sepa_fee_cents:37,id:job,artisan_id:"${actor}",intervention_id:job,amount_cents:1500,kind:"cash_commission",status,created_at:"2026-12-26T14:00:00Z",paid_at:null,cash_disputed_by_client:status==="disputed"}]};
    if (init.method==="POST") {
      const body=JSON.parse(init.body);
      window.commands.push(body);
      if(mode==="mfa")return Response.json({code:"platform_mfa_required",error:"Code nécessaire"},{status:403});
      response=body.action==="setup"?{url:"https://invalid.example/"}:{ok:true};
      status=body.action==="dispute"?"disputed":"processing";
    }
    if(mode==="cash"){
      const declared=init.method==="POST";
      response={method:declared?"on_site_declared":"on_site",status:declared?"declared_received":"due_on_site",currency:"eur",amount_cents:10000,can_declare:!declared,available:!declared};
    }
    return Response.json(response);
  };
  root.render(mode==="cash"?<OnsiteSettlement viewer="artisan" context={context} interventionId={job}/>:
    <ArtisanDues key={role+status+mode} role={role} context={context} interventionId={role==="client"?job:undefined}
      cashAmount={role==="client"?10000:undefined} onMfa={()=>window.required=true} demo={mode==="demo"}>
      {mode==="no-mandate"?allowed=><button disabled={!allowed}>Accepter</button>:undefined}
    </ArtisanDues>);
};
`;
test("espèces, mandat, relance et arbitrage avec contrôle du second facteur, sur écran de 390 px", {skip}, async()=>{
  const bundle=await build({stdin:{contents:entry,resolveDir:process.cwd(),loader:"tsx"},bundle:true,write:false,outdir:"out",platform:"browser",jsx:"automatic",loader:{".css":"local-css",".png":"dataurl",".svg":"dataurl"},define:{"process.env.NEXT_PUBLIC_SUPABASE_URL":"undefined","process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY":"undefined"}});
  const browser=await (await import(pathToFileURL(path.join(pw!,"index.mjs")).href)).chromium.launch({executablePath:chromium,headless:true});
  try {
    const page=await browser.newPage({viewport:{width:390,height:844}});
    const errors:string[]=[];
    page.on("pageerror",(e:Error)=>errors.push(e.message));
    page.setDefaultTimeout(10000);
    await page.setContent('<style>'+bundle.outputFiles.find(f=>f.path.endsWith(".css"))!.text+'</style><div id="root"></div>');
    await page.addScriptTag({content:bundle.outputFiles.find(f=>f.path.endsWith(".js"))!.text});
    const button=(name:string)=>page.getByRole("button",{name,exact:true});
    const mount=(role:string,status:string,mode="")=>page.evaluate("window.mount("+[role,status,mode].map(v=>JSON.stringify(v)).join(",")+")");
    await mount("artisan","due","waiting");
    await page.getByText(/configuration des prélèvements/).waitFor();
    assert.equal(await button("Autoriser les prélèvements sur Stripe").count(),0);
    await mount("artisan","due","no-mandate");
    assert.equal(await button("Autoriser les prélèvements sur Stripe").isDisabled(),true);
    await page.getByRole("checkbox",{name:/0,81/}).check();
    await button("Autoriser les prélèvements sur Stripe").click();
    await page.getByRole("alert").waitFor();
    assert.equal(await button("Accepter").isDisabled(),true);
    assert.equal(page.url(),"about:blank");
    await mount("artisan","failed");
    await button("Prélever par SEPA").click();
    assert.match(await page.getByRole("group",{name:"Confirmation"}).innerText(),/15,37/);
    assert.match(await page.locator("article").innerText(),/0,37/);
    await button("Confirmer").click();
    await page.getByText("Prélèvement en cours",{exact:true}).waitFor();
    await mount("client","pending_confirmation");
    await button("Contester ce règlement").waitFor();
    assert.doesNotMatch(await page.locator("body").innerText(),/15,00|SEPA/);
    await button("Contester ce règlement").click();
    await button("Confirmer").click();
    await page.getByText(/Vous avez contesté/).waitFor();
    await mount("client","pending_confirmation","another");
    await button("Confirmer mon paiement en espèces").click();
    await button("Confirmer").click();
    await page.getByText(/Le règlement en espèces a été validé/).waitFor();
    await mount("admin","disputed","mfa");
    await button("Valider la déclaration").click();
    assert.equal(await button("Confirmer").isDisabled(),true);
    await page.getByRole("textbox").fill("Reçu vérifié");
    await button("Confirmer").click();
    await page.waitForFunction("window.required===true");
    await mount("artisan","due","cash");
    await button("Déclarer les espèces reçues").click();
    await page.getByRole("button",{name:/Je confirme avoir reçu/}).click();
    await page.getByText(/Déclaration de l’artisan/).waitFor();
    assert.deepEqual(await page.evaluate("window.commands"),[
      {action:"setup",sepa_fee_cents:81},{action:"collect",id:job},{action:"dispute",intervention_id:job},{action:"confirm",intervention_id:job},
      {action:"approve",id:job,reason:"Reçu vérifié"},{intervention_id:job},
    ]);
    await page.evaluate("window.invoice()");
    await page.locator("[data-payment-picker]").waitFor();
    assert.deepEqual(await page.evaluate("window.invoiceCalls"),[]);
    await page.getByRole("combobox",{name:"Base"}).selectOption("platform_commission");
    await page.getByRole("combobox",{name:"Origine de la commission"}).selectOption("cash");
    await page.locator("[data-cash-invoice-picker]").selectOption(job);
    await button("Vérifier les conditions").click();
    await button("Émettre").click();
    assert.match(await page.getByRole("alertdialog").innerText(),/15,00.*hors frais SEPA/);
    await page.getByRole("combobox",{name:"Base"}).selectOption("service");
    await page.locator("[data-payment-picker]").waitFor();
    assert.equal(await page.getByRole("alertdialog").count(),0);
    assert.equal(await page.locator("[data-payment-picker]").inputValue(),"");
    assert.deepEqual(await page.evaluate("window.invoiceCalls"),["/api/artisan-dues?invoice=1",{basis:"platform_commission",payment_id:job}]);
    assert.deepEqual(errors,[]);
  } finally {await browser.close();}
});
