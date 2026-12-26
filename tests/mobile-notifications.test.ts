import { test } from 'node:test';
import assert from 'node:assert/strict';
import { moderationPortalPath, mergeNotificationPage, notificationComplete, notificationDestination, notificationOpenLabel, notificationPageSchema, notificationSchema } from '../apps/mobile/src/lib/notification-contract';
import { KIND_LABELS, notificationLabel } from '../shared/notification-labels';
import { NOTIFICATION_KINDS } from '../lib/features/notifications/types';
import { notificationLabel as webLabel } from '../lib/features/notifications/kinds';

const id = '00000000-0000-4000-8000-000000000001';
const intervention = '00000000-0000-4000-8000-000000000002';
const item = notificationSchema.parse({ id, kind: 'message_received', title: 'Message', body: 'Un message vous attend.', intervention_id: intervention, organization_id: null, site_id: null, payload: {}, read_at: null, created_at: '2026-11-14T12:00:00Z' });
const page = { notifications: [item], page: { limit: 25, total: 1, has_more: false, next_cursor: null }, unread_count: 1, filters: { unread: false } };

test('native notifications only navigate to an explicit supported destination', () => {
  assert.deepEqual(notificationDestination(item), { pathname: '/dossier/messages', params: { id: intervention } });
  assert.deepEqual(notificationDestination({ ...item, kind: 'quote_received' }), { pathname: '/dossier/[id]', params: { id: intervention } });
  assert.equal(notificationDestination({ ...item, kind: 'unknown', payload: { url: 'https://example.org' } }), null);
  for (const kind of ['support_replied', 'support_status_changed'])
    assert.deepEqual(notificationDestination({ ...item, kind, support_ticket_id: id }), { pathname: '/dossier/assistance-suivi', params: { ticket_id: id } });
  assert.equal(notificationDestination({ ...item, kind: 'support_replied', payload: { ticket_id: id, url: 'https://example.org' } }), null);
  assert.equal(notificationDestination({ ...item, kind: 'support_triage_changed', support_ticket_id: id }), null);
  assert.equal(notificationDestination({ ...item, intervention_id: null }), null);
});
test('pagination rejects a response from the previous filter', () => {
  assert.throws(() => mergeNotificationPage([item], page, true), /filtre/);
});
test('pagination replaces repeated records without duplicate cards', () => {
  const updated = { ...item, read_at: '2026-11-14T13:00:00Z' };
  assert.deepEqual(mergeNotificationPage([item], { ...page, notifications: [updated] }, false), [updated]);
});
test('pagination requires a cursor when the server advertises another page', () => {
  assert.equal(notificationPageSchema.safeParse({ ...page, page: { ...page.page, has_more: true } }).success, false);
  assert.equal(notificationPageSchema.safeParse({ ...page, page: { ...page.page, has_more: true, next_cursor: 'next' } }).success, true);
});
test('malformed identifiers, dates and negative counts are rejected', () => {
  assert.equal(notificationSchema.safeParse({ ...item, intervention_id: '../../profile' }).success, false);
  assert.equal(notificationSchema.safeParse({ ...item, created_at: 'not-a-date' }).success, false);
  assert.equal(notificationPageSchema.safeParse({ ...page, unread_count: -1 }).success, false);
});

test('every stored kind has the same label on the website and in the app', () => {
  assert.equal(notificationLabel, webLabel);
  assert.deepEqual(Object.keys(KIND_LABELS).sort(), [...NOTIFICATION_KINDS].sort());
  assert.equal(notificationLabel({ kind: 'account_suspended', payload: { application_decision: 'request_changes', definitive: true } }), 'Candidature refusée');
  assert.equal(notificationLabel({ kind: 'from_a_newer_server' }), 'Notification');
});
test('the new kinds open what they are about, and nothing when the mission is gone', () => {
  const dossier = { pathname: '/dossier/[id]', params: { id: intervention } };
  for (const kind of ['review_updated', 'approval_requested', 'approval_decided', 'mission_reassigned']) assert.deepEqual(notificationDestination({ ...item, kind }), dossier);
  for (const kind of ['account_approved', 'account_suspended', 'credential_reminder'])
    assert.deepEqual(notificationDestination({ ...item, kind, intervention_id: null }), { pathname: '/candidature' });
  assert.deepEqual(notificationDestination({ ...item, kind: 'payment_reminder', payload: { reason: 'payout_account_required' } }), { pathname: '/profil' });
  assert.equal(notificationOpenLabel({ pathname: '/candidature' }), 'Voir ma candidature');
  // Artisan retiré, réservation non créée : aucun dossier à ouvrir, et aucun renvoi inutile vers le site.
  for (const kind of ['mission_reassigned', 'mission_cancelled']) {
    const gone = { ...item, kind, intervention_id: null };
    assert.equal(notificationDestination(gone), null);
    assert.equal(notificationComplete(gone), true);
  }
  // Équipe : les invitations et affectations se traitent sur le site.
  const team = { ...item, kind: 'team_updated', intervention_id: null };
  assert.equal(notificationDestination(team), null);
  assert.equal(notificationComplete(team), false);
});

test('les alertes de modération ouvrent la file des opérateurs, jamais les demandes personnelles', () => {
  for (const subject of ['message_reported', 'user_blocked']) {
    const alert = { ...item, kind: 'support_status_changed', support_ticket_id: id, intervention_id: null, payload: { subject } };
    assert.equal(notificationDestination(alert), null);
    assert.equal(moderationPortalPath(alert), '/#support-queue/' + id);
  }
  assert.equal(moderationPortalPath(item), null);
});
