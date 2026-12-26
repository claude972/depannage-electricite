import assert from 'node:assert/strict';
import test from 'node:test';
import { frenchDate, quoteDraft, withUrgencyLine } from '../apps/mobile/src/lib/intervention-drafts';
import { neutralCategory, neutralSlug } from '../shared/neutral-service';
import { URGENCY_LINE_LABEL, urgencySurchargeCents } from '../shared/urgency-surcharge';

test('majoration d’urgence : 25 % du HT des autres lignes, arrondi au centime', () => {
  assert.equal(URGENCY_LINE_LABEL, 'Majoration d’urgence (+25 %)');
  assert.equal(urgencySurchargeCents([{ label: 'Pose', quantity: 2, unit_price_cents: 4999 }, { label: 'Disjoncteur', quantity: 1, unit_price_cents: 3 }]), 2500);
  assert.equal(urgencySurchargeCents([{ label: 'Pose', quantity: 1, unit_price_cents: 10000 }, { label: URGENCY_LINE_LABEL, quantity: 1, unit_price_cents: 9999 }]), 2500);
  assert.equal(urgencySurchargeCents([]), null);
});

test('devis mobile : la ligne est ajoutée une fois puis recalculée, et reste une ligne ordinaire', () => {
  const line = { label: 'Pose', quantity: '1', price: '100,00' };
  const once = withUrgencyLine([line])!;
  assert.deepEqual(once, [line, { label: URGENCY_LINE_LABEL, quantity: '1', price: '25,00' }]);
  assert.deepEqual(withUrgencyLine([{ ...line, price: '200' }, once[1]])!.map(item => item.price), ['200', '50,00']);
  for (const lines of [[], [{ ...line, price: '' }], [{ ...line, quantity: '0' }], Array.from({ length: 30 }, () => line)]) assert.equal(withUrgencyLine(lines), null);
});

test('avenant mobile : la date de validité est une vraie date ou reste vide', () => {
  assert.deepEqual([undefined, '  ', '31/12/2026', '31/02/2026', '2026-12-31', '1/2/2026'].map(frenchDate), [null, null, '2026-12-31', undefined, undefined, undefined]);
  // Les brouillons de devis déjà enregistrés sur un téléphone restent lisibles.
  assert.equal(quoteDraft.safeParse({ lines: [{ label: '', quantity: '1', price: '' }], rate: null }).success, true);
});

test('installation : seul le code neutre d’une catégorie connue est reconnu', () => {
  assert.equal(neutralCategory(neutralSlug('socket')), 'socket');
  for (const slug of ['demande-autre', 'panne-electrique', '', undefined]) assert.equal(neutralCategory(slug), null);
});
