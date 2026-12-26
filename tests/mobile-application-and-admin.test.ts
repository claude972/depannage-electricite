// Candidature (SIRET, pièces manquantes, refus) et administration (second facteur, décisions, journal) dans l'application.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { addedDay, applicationDossier, missingForSubmission, siretProblem } from '../apps/mobile/src/lib/artisan-application';
import { applicationActions, applicationCommand, applicationDecisionLabel, dossierAuditLabel } from '../apps/mobile/src/lib/management-contracts';

const screen = (path: string) => readFileSync(new URL('../apps/mobile/src/' + path, import.meta.url), 'utf8');
// Numéro fabriqué pour le test : seule sa clé de contrôle compte.
const VALID = '12345678200002', WRONG = '12345678200003';
const profile = { company_name: 'A', siret: WRONG, legal_status: '', employee_count: 0, address: 'Adresse', postal_codes: ['97200'], categories: ['outage'], application_status: 'draft' };
const piece = (kind: string) => ({ id: '30000000-0000-4000-8000-000000000001', kind, expires_on: null, created_at: '2026-12-26' });

test('SIRET : la clé est vérifiée ; un numéro déjà enregistré et inchangé reste accepté', () => {
  assert.equal(siretProblem('123 456 782 00002'), null);
  assert.match(siretProblem(WRONG)!, /pas valide/);
  assert.equal(siretProblem(WRONG, WRONG), null);
  assert.equal(siretProblem(''), null);
});

test('envoi : ce que la base déclare manquant est montré, le SIRET corrigé ne bloque plus', () => {
  const dossier = applicationDossier.parse({ artisan_profile: profile, credentials: [], application_blockers: { submission: ['siret_key', 'credential_expired:liability', 'inconnu'], approval: [] } });
  assert.deepEqual(missingForSubmission(dossier, WRONG), ['siret_key', 'credential_expired:liability']);
  assert.deepEqual(missingForSubmission(dossier, VALID), ['credential_expired:liability']);
  // Lecture en panne : rien n'est inventé, la base refusera elle-même un dossier incomplet.
  assert.deepEqual(missingForSubmission(applicationDossier.parse({ artisan_profile: profile, credentials: [] }), VALID), []);
  // Tout premier dossier : les pièces absentes sont connues de l'écran.
  assert.deepEqual(missingForSubmission(applicationDossier.parse({ artisan_profile: null, credentials: [piece('liability')], application_blockers: null }), VALID),
    ['credential_missing:registration', 'credential_missing:qualification']);
});

test('candidature refusée : plus d’envoi pour l’artisan, réouverture seule pour l’administration', () => {
  assert.match(screen('components/artisan-application.tsx'), /const editable = Boolean\(dossier\.data\) && !refused &&/);
  assert.deepEqual(applicationActions('changes_requested', true), ['reopen']);
  assert.deepEqual(applicationActions('changes_requested'), []);
  assert.deepEqual(applicationCommand('reject'), { action: 'request_changes', definitive: true });
  assert.deepEqual(applicationCommand('approve'), { action: 'approve' });
  assert.equal(applicationDecisionLabel({ action: 'request_changes', definitive: true }), 'Candidature refusée');
  assert.equal(applicationDecisionLabel({ action: 'request_changes', reopened: true }), 'Candidature rouverte');
});

test('journal : une première attribution n’est pas une réaffectation', () => {
  assert.equal(dossierAuditLabel({ action: 'admin_reassigned', detail: { change: 'assigned' } }), 'Artisan attribué par l’administration');
  assert.equal(dossierAuditLabel({ action: 'mission_released' }), 'Mission rendue par l’artisan');
  assert.equal(dossierAuditLabel({ action: 'inconnu' }), 'Événement du dossier');
});

test('second facteur : chaque écran d’administration demande le code avant de lire', () => {
  for (const path of ['components/management-access.tsx', 'app/(espace)/accueil.tsx', 'app/(espace)/interventions.tsx', 'app/(espace)/messages.tsx',
    'app/dossier/[id].tsx', 'app/dossier/messages.tsx', 'app/dossier/assistance-suivi.tsx']) assert.match(screen(path), /<AdminSecondFactor>/, path);
  assert.match(screen('lib/session.tsx'), /mfa\.challengeAndVerify\(\{ factorId, code \}\)/);
});

test('pièces : le jour d’ajout est celui de la Martinique', () => {
  // 01:30 UTC le 27 = 21:30 la veille en Martinique.
  assert.equal(addedDay('2026-12-27T01:30:00+00:00'), '26/12/2026');
  assert.match(readFileSync(new URL('../apps/mobile/src/components/artisan-application.tsx', import.meta.url), 'utf8'), /ajouté le \{addedDay\(item\.created_at\)\}/);
});
