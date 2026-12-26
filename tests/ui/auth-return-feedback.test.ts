import test from "node:test";
import assert from "node:assert/strict";
import {withApp,skip} from "./real-app-harness";

test("retour de confirmation : l’explication survit à la navigation et le paramètre URL ne prouve aucune confirmation", {skip}, async()=>{
 await withApp(async open=>{
  const {page,errors,api}=await open("client-home",390);
  const base=new URL(page.url()).origin;
  await page.goto(base+'/?auth=expired');
  await page.getByText("Ce lien de confirmation est expiré ou déjà utilisé. Si votre compte est confirmé, connectez-vous ; sinon, demandez un nouveau lien ci-dessous.",{exact:true}).waitFor({timeout:3000});
  assert.equal(new URL(page.url()).hash,"#auth");
  await page.goto(base+'/?auth=recovery_expired');
  await page.getByText("Ce lien de réinitialisation est expiré ou déjà utilisé. Demandez-en un nouveau.",{exact:true}).waitFor({timeout:3000});
  await page.getByRole("heading",{name:/mot de passe/i}).first().waitFor({timeout:3000});
  await page.goto(base+'/?auth=confirmed');
  await page.getByText("Connectez-vous pour vérifier votre compte et ouvrir votre espace.",{exact:true}).waitFor({timeout:3000});
  assert.doesNotMatch(await page.locator("body").innerText(),/Votre adresse est confirmée/);
  assert.equal(new URL(page.url()).hash,"#auth");
  await page.goto(base+'/?payment=pending&intervention=00000000-0000-4000-8000-000000000001');
  // On a phone the payment usually comes from the native application: a neutral page first, no status claimed.
  await page.getByText("Revenez dans l’application : l’état du règlement y est vérifié. Cette page ne confirme aucun paiement.",{exact:true}).waitFor({timeout:3000});
  await page.getByRole("button",{name:"J’ai payé depuis le site : me connecter"}).click();
  await page.getByText("Connectez-vous pour relire l’état de votre retour Stripe. Aucun statut n’est déduit du lien.",{exact:true}).waitFor({timeout:3000});
  assert.equal(new URL(page.url()).hash,"#auth");
  assert.deepEqual(api.filter((call: string) => !call.startsWith("GET ")),[],"aucune création de demande ni action serveur au retour");
  assert.deepEqual(errors,[]);
 });
});
