import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { distanceBand, matchingCommunes, missionRadius, offersPath, offersReadPath, payouts, payoutStatus, planning, planningWeek, wholeRadius } from '../apps/mobile/src/lib/artisan-space';
import { offers } from '../apps/mobile/src/lib/mission-offers';
import { PAYOUT_STATUS_LABEL } from '../lib/features/artisan-payouts/model';
import { demoPlanning } from '../lib/features/planning/demo';
import { bandLabel } from '../components/features/available-missions/available-missions-model';

const radius = (radius_km: number | null) => missionRadius.parse({ preference: { version: 1, reference_code: radius_km ? '97209' : null, radius_km }, options: [{ code: '97209', name: 'Fort-de-France' }, { code: '97222', name: 'Le Robert' }], source: {}, basis: 'commune_centres' });

test('offres : le classement par distance n’est demandé qu’avec un rayon enregistré, page suivante comprise', () => {
  assert.equal(offersPath(null), '/api/artisan/missions');
  assert.equal(offersPath(radius(null), 'a+b'), '/api/artisan/missions?cursor=a%2Bb');
  assert.equal(offersPath(radius(20)), '/api/artisan/missions?order=nearest');
  assert.equal(offersPath(radius(20), 'suite'), '/api/artisan/missions?order=nearest&cursor=suite');
});

test('offres : le rayon ne les retarde qu’à sa première lecture, jamais lors d’une relecture lente ou en échec', () => {
  assert.equal(offersReadPath({ loading: true, data: null }, false), null);
  assert.equal(offersReadPath({ loading: false, data: null }, false), '/api/artisan/missions', 'rayon illisible : ordre d’arrivée');
  assert.equal(offersReadPath({ loading: true, data: null }, true), '/api/artisan/missions', 'relecture après un échec : la liste reste');
  assert.equal(offersReadPath({ loading: false, data: radius(20) }, true), '/api/artisan/missions?order=nearest');
  const source = readFileSync(new URL('../apps/mobile/src/components/artisan-offers.tsx', import.meta.url), 'utf8');
  assert.match(source, /useResource\(offersReadPath\(radius, settled\), offers,/);
});

test('offres : les deux réponses du serveur sont admises et la tranche se lit comme sur le site', () => {
  const item = { id: '10000000-0000-4000-8000-000000000001', category: 'outage', city: 'Le Robert', postal_code: '972**', urgency: 'urgent', status: 'requested', estimate_min_cents: 100, estimate_max_cents: 200, created_at: '2026-12-01T10:00:00Z' };
  const page = (extra: object) => offers.safeParse({ items: [{ ...item, ...extra }], eligible: true, projection: 'anonymized', page: { next_cursor: null } }).success;
  assert.equal(page({}) && page({ distance_band_km: 10 }) && page({ distance_band_km: null }), true);
  assert.equal(page({ distance_band_km: 7 }) || page({ address: '1 rue' }), false);
  for (const band of [null, 5, 10, 200]) assert.equal(distanceBand(band).toLowerCase(), bandLabel(band).toLowerCase());
});

test('rayon : commune trouvée sans accent ni tiret, distance entière de 1 à 200', () => {
  assert.deepEqual(matchingCommunes(radius(5).options, 'fort de').map(option => option.code), ['97209']);
  assert.deepEqual(['1', '200', ' 20 ', '0', '201', '2,5', ''].map(wholeRadius), [1, 200, 20, null, null, null, null]);
});

test('planning : semaine du lundi en heure de Martinique, y compris le dimanche soir', () => {
  // Lundi 28 décembre 02:00 UTC = dimanche 27 décembre 22:00 en Martinique.
  const sunday = new Date('2026-12-28T02:00:00Z');
  assert.deepEqual(planningWeek(sunday, 0), { from: '2026-12-21T00:00:00-04:00', to: '2026-12-28T00:00:00-04:00' });
  assert.deepEqual(planningWeek(sunday, 1), { from: '2026-12-28T00:00:00-04:00', to: '2027-01-04T00:00:00-04:00' });
  const demo = demoPlanning(planningWeek(sunday, 0)), id = '10000000-0000-4000-8000-000000000001';
  const view = { ...demo, appointments: demo.appointments.map(item => ({ ...item, intervention_id: id })), entries: demo.entries.map(item => ({ ...item, id })) };
  assert.equal(planning.safeParse(view).success, true, 'forme renvoyée par le serveur');
});

test('versements : mêmes états que le site, montants négatifs admis', () => {
  assert.deepEqual(payoutStatus, PAYOUT_STATUS_LABEL);
  assert.equal(payouts.safeParse({ state: 'available', livemode: true, payouts: [{ id: 'po_1', amount_cents: -500, currency: 'eur', status: 'failed', created_at: '2026-12-01T10:00:00.000Z', arrival_date: null, automatic: true }], has_more: false, read_at: '' }).success, true);
});
