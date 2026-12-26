import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { restoreSession } from '../apps/mobile/src/lib/session-restore';

type Read = Parameters<typeof restoreSession<string>>[0];
function run(read: Read, wait = 5) {
  const seen: unknown[][] = [];
  const cancel = restoreSession<string>(read, {
    offline: () => seen.push(['offline']),
    restored: (session, invalid) => seen.push(['restored', session, invalid]),
    unreadable: () => seen.push(['unreadable']),
  }, wait);
  return { seen, cancel };
}
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

test('sans réseau, la session est annoncée hors connexion et jamais comme une déconnexion', async () => {
  const { seen } = run(async () => ({ data: { session: null }, error: { name: 'AuthRetryableFetchError' } }), 1000);
  await pause(1);
  assert.deepEqual(seen, [['offline']]);
});

test('une lecture trop longue passe hors connexion puis reprend dès que la session revient', async () => {
  const { seen } = run(async () => { await pause(20); return { data: { session: 'compte' }, error: null }; });
  await pause(10);
  assert.deepEqual(seen, [['offline']]);
  await pause(20);
  assert.deepEqual(seen, [['offline'], ['restored', 'compte', false]]);
});

test('session valide, absente, refusée ou stockage illisible : l’issue est immédiate', async () => {
  for (const [read, expected] of [
    [async () => ({ data: { session: 'compte' }, error: null }), ['restored', 'compte', false]],
    [async () => ({ data: { session: null }, error: null }), ['restored', null, false]],
    [async () => ({ data: { session: null }, error: { name: 'AuthApiError' } }), ['restored', null, true]],
    [async () => { throw new Error('stockage'); }, ['unreadable']],
  ] as [Read, unknown[]][]) {
    const { seen } = run(read);
    await pause(10);
    assert.deepEqual(seen, [expected]);
  }
});

test('un nouvel essai ou un démontage ignore la réponse précédente', async () => {
  const { seen, cancel } = run(async () => { await pause(3); return { data: { session: 'ancien' }, error: null }; });
  cancel();
  await pause(10);
  assert.deepEqual(seen, []);
});

test('l’écran hors connexion remplace l’accueil invité et ne ferme jamais la session', () => {
  const layout = readFileSync(new URL('../apps/mobile/src/app/_layout.tsx', import.meta.url), 'utf8');
  assert.match(layout, /if \(!ready && offline\) return <Screen top>[\s\S]*Votre session est conservée[\s\S]*onPress=\{retrySession\}/);
  const session = readFileSync(new URL('../apps/mobile/src/lib/session.tsx', import.meta.url), 'utf8');
  assert.equal(session.match(/removeItem|signOut\(\{ scope: 'local' \}\)/g)?.length, 2, 'aucune fermeture ajoutée au démarrage');
});
