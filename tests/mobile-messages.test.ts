// Messages de l'application : lecture, signalement, blocage. Les règles de droit restent dans la base
// (tests/sql-message-safety-review.mjs) ; ici, ce que l'écran en montre.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { endsInView, lastMessageLine, mergeRead, sentLabel, unreadIds } from '../apps/mobile/src/lib/messages-read';
import { fakeServerHelpers, loadModule } from './documents/harness';

const ME = '10000000-0000-4000-8000-000000000001', OTHER = '10000000-0000-4000-8000-000000000002';
const JOB = '20000000-0000-4000-8000-000000000001', A = '30000000-0000-4000-8000-000000000001', B = '30000000-0000-4000-8000-000000000002';
const screen = (path: string) => readFileSync(new URL('../apps/mobile/src/' + path, import.meta.url), 'utf8');

test('un message n’est lu que si sa fin est à l’écran', () => {
  const ends = new Map([[A, 100], [B, 900]]);
  assert.deepEqual(endsInView(ends, 0, 600), [A]);
  assert.deepEqual(endsInView(ends, 400, 600), [B]);
  assert.deepEqual(endsInView(ends, 0, 0), []);
});

test('seuls les messages reçus et connus comme non lus sont confirmés ; « Lu » ne revient pas en arrière', () => {
  const messages = [{ id: A, author_id: OTHER }, { id: B, author_id: ME }];
  assert.deepEqual(unreadIds(messages, ME, {}), []);
  assert.deepEqual(unreadIds(messages, ME, { [A]: false, [B]: false }), [A]);
  assert.deepEqual(mergeRead({ [A]: true }, [{ message_id: A, read: false }, { message_id: B, read: false }]), { [A]: true, [B]: false });
  assert.equal(sentLabel(messages[1], ME, {}), '');
  assert.equal(sentLabel(messages[1], ME, { [B]: false }), ' · Envoyé');
  assert.equal(sentLabel(messages[1], ME, { [B]: true }), ' · Lu');
  assert.equal(sentLabel(messages[0], ME, { [A]: true }), '');
});

test('la route de lecture reconnaît la session de l’application', async () => {
  const authenticationRequests: (Request | undefined)[] = [];
  const db = { rpc: async () => ({ data: { rows: [{ message_id: A, read: true }] }, error: null }) };
  const route = loadModule('app/api/messages/read-state/route.ts', { '@/lib/supabase/server': fakeServerHelpers({ db, authenticationRequests }) });
  const request = new Request('https://app.example/api/messages/read-state', { method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer a.b.c' },
    body: JSON.stringify({ action: 'mark_read', intervention_id: JOB, message_ids: [A] }) });
  assert.equal((await (route.POST as (r: Request) => Promise<Response>)(request)).status, 200);
  assert.equal(authenticationRequests[0], request);
});

test('conversation : signaler, bloquer après confirmation, débloquer ; aucun envoi que la base refuserait', () => {
  const safety = screen('components/message-safety.tsx'), conversation = screen('app/dossier/messages.tsx');
  assert.match(safety, /Alert\.alert\(COPY\.block/);
  for (const action of ['report', 'block', 'unblock']) assert.ok(safety.includes(`action: '${action}'`), action);
  assert.match(conversation, /SAFETY_COPY.draftKept/);
  assert.match(conversation, /<Copy selectable>\{body\}<\/Copy>/);
  assert.match(conversation, /writable=!closed&&!waiting&&!refused/);
  assert.match(conversation, /member&&item\.author_id!==profileId&&<MessageSafetyMenu/);
});

test('liste : « aucun message » n’est dit que si la liste reçue peut le prouver', () => {
  const format = (value: string) => '<' + value + '>';
  assert.equal(lastMessageLine('2026-12-26T10:00:00Z', 500, format), 'Dernier message · <2026-12-26T10:00:00Z>');
  assert.equal(lastMessageLine(undefined, 12, format), 'Aucun message pour le moment.');
  assert.equal(lastMessageLine(undefined, 500, format), null);
});

test('conversation : le brouillon survit au renouvellement de la session, un envoi refusé relit le blocage', () => {
  const conversation = screen('app/dossier/messages.tsx');
  assert.match(conversation, /key=\{`\$\{session\.user\.id\}:\$\{id\}`\}/);
  assert.match(conversation, /'Envoi indisponible\.'\);safety\.reload\(\);dossier\.reload\(\);/);
});
