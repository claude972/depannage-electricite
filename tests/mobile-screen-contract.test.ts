import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { ERASURE_DELAY_TEXT } from '../shared/erasure-notice';

const read = (path: string) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const screen = (path: string) => read('apps/mobile/src/' + path);

test('suppression de compte : un mois au plus, avec le même texte sur le site et dans l’application', () => {
  assert.match(ERASURE_DELAY_TEXT, /un mois au plus/);
  for (const source of [screen('app/mes-donnees.tsx'), read('components/role/account-deletion-page.tsx')]) assert.match(source, /\{ERASURE_DELAY_TEXT\}/);
});

test('contact : aucun bouton tant que le numéro n’est pas publié', () => {
  const source = screen('components/mobile-contact-actions.tsx');
  assert.match(source, /if \(!phoneHref\) return null;/);
  assert.match(source, /if \(!whatsappHref\) return null;/);
});

test('confidentialité : information et lien près de la création de compte et des coordonnées de la demande', () => {
  for (const path of ['app/inscription.tsx', 'app/demande-client.tsx']) {
    const source = screen(path);
    assert.match(source, /Vos données servent à/);
    assert.match(source, /label="Consulter la confidentialité" onPress=\{\(\) => openPortal\('\/confidentialite'\)\}/);
  }
});

test('installation : la demande reste dans l’application', () => {
  const source = screen('components/mobile-client-home.tsx');
  assert.doesNotMatch(source, /openPortal|#new\//);
  assert.match(source, /pathname: '\/demande-client', params: \{ service: neutralSlug\(item\.request\)/);
});

test('empreinte de carte : le règlement mobile est remplacé par le site', () => {
  const source = screen('app/dossier/[id].tsx');
  assert.match(source, /payment\.method==='card_hold' \? <>[\s\S]{0,200}Finalisez ce règlement sur le site[\s\S]{0,220}booking\.loading \?/);
});

test('avenants : les quatre commandes du serveur sont proposées selon ses droits', () => {
  const source = screen('components/dossier-documents.tsx');
  for (const action of ['propose', 'accept', 'reject', 'withdraw']) assert.ok(source.includes(`action: '${action}'`), action);
  for (const right of ['can_propose', 'can_decide', 'can_withdraw']) assert.ok(source.includes(`permissions.${right}`), right);
});

test('avenants : actualiser le dossier relit aussi les devis et les avenants', () => {
  const source = screen('app/dossier/[id].tsx');
  assert.match(source, /const reload=\(\)=>\{data\.reload\(\);ops\.reload\(\);setReadEpoch\(value=>value\+1\);\};/);
  assert.match(source, /onRefresh=\{reload\}/);
  assert.match(source, /<DossierDocuments [^\n]*onAmended=\{reload\} version=\{\[readEpoch, job\.status,/);
  // Le composant relit ses trois listes dès que cette version change.
  assert.match(screen('components/dossier-documents.tsx'), /seen\.current = version;\s+rereadQuotes\(\); rereadBills\(\); rereadFiles\(\);/);
});

test('rayon de mission : le texte ne parle que de ce réglage, l’application utilisant la position ailleurs', () => {
  const source = screen('app/rayon.tsx');
  assert.match(source, /Votre position n’est jamais utilisée ici\./);
  assert.doesNotMatch(source, /ne lit pas votre position/);
});

test('écrans artisan : protégés par la session', () => {
  const guarded = screen('app/_layout.tsx').split('<Stack.Protected guard={Boolean(session)}>')[1];
  for (const name of ['planning', 'versements', 'rayon']) assert.ok(guarded.includes(`<Stack.Screen name="${name}"`), name);
});
