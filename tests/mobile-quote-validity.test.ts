import test from 'node:test';
import assert from 'node:assert/strict';
import { frenchDate, quoteSubmission } from '../apps/mobile/src/lib/intervention-drafts';

test('le devis mobile envoie sa validité avec les lignes, sans date inventée', () => {
  const lines = [{ label: 'Essai', quantity: 1, unit_price_cents: 1500 }];
  const base = { action: 'send_quote', lines, tax_rate: 8.5 };
  assert.deepEqual(quoteSubmission(lines, 8.5, null), base);
  assert.deepEqual(quoteSubmission(lines, 8.5, frenchDate('28/02/2027')!), { ...base, valid_until: '2027-02-28' });
  assert.equal(frenchDate('29/02/2027'), undefined);
});
