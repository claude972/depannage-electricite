// Annuler une demande, rendre une mission, compte rendu figé, avis masqué dans l'application.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { cancellationBlocked, cancellationMessage, cancellationOutcome, cancellationWarning } from '../apps/mobile/src/lib/dossier-exit';
import { operations } from '../apps/mobile/src/lib/contracts';
import { acceptRefusal } from '../apps/mobile/src/lib/mission-offers';

const screen = (path: string) => readFileSync(new URL('../apps/mobile/src/' + path, import.meta.url), 'utf8');

test('annulation : après le devis accepté, seulement avant le départ de l’artisan', () => {
  for (const status of ['requested', 'assigned', 'quoted']) assert.equal(cancellationBlocked(status, undefined), false, status);
  assert.equal(cancellationBlocked('accepted', 'planned'), false);
  for (const stage of ['en_route', 'on_site', undefined]) assert.equal(cancellationBlocked('accepted', stage), true);
});

test('annulation : la conséquence et le résultat sont dits, sans promettre ce qui n’est pas confirmé', () => {
  assert.equal(cancellationWarning('requested', false, false), 'Cette action est définitive.');
  assert.match(cancellationWarning('accepted', true, true), /devis accepté et le rendez-vous.*L’artisan est prévenu.*empreinte/);
  assert.equal(cancellationOutcome(), 'Votre demande est annulée.');
  assert.match(cancellationOutcome('released'), /est libérée/);
  assert.match(cancellationOutcome('release_failed'), /n’a pas pu être confirmée/);
  assert.equal(cancellationMessage('  Panne réparée. '), 'Je souhaite annuler cette demande. Motif : Panne réparée.');
});

test('annulation : le motif part avant la commande, qui ne part pas si le motif échoue', () => {
  const source = screen('components/dossier-exit.tsx');
  assert.ok(source.indexOf("api('/api/messages'") > 0 && source.indexOf("api('/api/messages'") < source.indexOf("{ action: 'cancel' }"));
  assert.match(source, /catch \(issue\) \{ throw Error\(`Votre motif n’a pas pu être envoyé, la demande n’est pas annulée\./);
});

test('mission : accepter et rendre demandent une confirmation', () => {
  assert.match(screen('app/offre/[id].tsx'), /Alert\.alert\('Accepter cette mission \?'/);
  assert.doesNotMatch(screen('app/offre/[id].tsx'), /onPress=\{\(\) => void submit\(false\)\}/);
  assert.match(screen('components/dossier-exit.tsx'), /Alert\.alert\('Rendre cette mission \?'/);
  assert.match(screen('app/dossier/[id].tsx'), /artisan&&token&&\['assigned','quoted'\]\.includes\(job\.status\)&&<ReleaseMission/);
});

test('compte rendu figé : lu avec ses compléments ; une ancienne réponse reste lisible', () => {
  const base = { participants: null, travel_stage: 'planned', appointment: null, report_evidence_required: false, report: null, report_receipt: null };
  assert.equal(operations.parse(base).report_lock, undefined);
  const parsed = operations.parse({ ...base, report_lock: 'signed',
    report_addenda: [{ id: '30000000-0000-4000-8000-000000000001', body: 'Fusible remplacé.', created_at: '2026-12-26T10:00:00+00:00' }],
    signed_reports: [{ report_revision: null, signed_at: '2026-12-26T10:00:00+00:00', signature_name: 'Alice', summary: 'Fait', checks: null, declarant: null }] });
  assert.equal(parsed.report_lock, 'signed');
  assert.equal(parsed.report_addenda?.length, 1);
  assert.deepEqual(parsed.signed_reports?.[0].checks, []);
  assert.match(screen('app/dossier/[id].tsx'), /!ops\.data\.report_lock&&<ReportEditor/);
});

test('avis : l’artisan lit la décision par la même route que le site', () => {
  const source = screen('components/review-outcome.tsx');
  assert.match(source, /\/review-follow-up`, reviewFollowUpSchema/);
  assert.match(source, /Avis masqué, contestation retenue/);
});

test('compte rendu : une version signée sans résumé ne fait pas disparaître les autres', () => {
  const base = { participants: null, travel_stage: 'planned', appointment: null, report_evidence_required: false, report: null, report_receipt: null };
  const row = { report_revision: null, signed_at: '2026-12-26T10:00:00+00:00', signature_name: 'Alice', checks: [], declarant: null };
  const parsed = operations.parse({ ...base, signed_reports: [{ ...row, summary: null }, { ...row, summary: 'Tableau remplacé.' }] });
  assert.deepEqual(parsed.signed_reports?.map(item => item.summary), [null, 'Tableau remplacé.']);
  assert.match(screen('components/report-follow-up.tsx'), /item\.summary \? <Copy selectable>/);
});

test('mission : le refus du serveur est montré tel quel, une offre retirée est expliquée', () => {
  assert.equal(acceptRefusal(409, 'Vous avez déjà 3 missions en cours. Terminez-en une avant d’en accepter une nouvelle.'), 'Vous avez déjà 3 missions en cours. Terminez-en une avant d’en accepter une nouvelle.');
  assert.match(acceptRefusal(404, 'Ce dossier est introuvable.'), /n’est plus disponible.*Aucune attribution/);
  assert.match(screen('app/offre/[id].tsx'), /decline \? issue\.message : acceptRefusal\(/);
});

test('garantie lue par l’artisan : aucune consigne inventée', () => {
  assert.doesNotMatch(screen('components/warranty-card.tsx'), /rien à faire/);
});
