import test from 'node:test';
import assert from 'node:assert/strict';
import { approvalClosed } from '../lib/features/enterprise-approvals/state';
import { mobileApprovalState, appointmentMode } from '../apps/mobile/src/lib/dossier-visibility';

test('la liste et la fiche mobiles suivent les décisions encore ouvertes sur le site', () => {
  for (const status of ['pending', 'approved', 'rejected'] as const) {
    for (const quote of ['sent', 'accepted', 'rejected'] as const) {
      for (const job of ['quoted', 'cancelled', 'accepted', 'assigned'] as const) {
        const state = mobileApprovalState({status, quote:{status:quote}, intervention:{status:job}});
        assert.equal(state, approvalClosed(status,quote,job) ? 'closed' : status);
      }
    }
  }
});

test('un créneau est masqué après annulation et consultable sans modification dès le départ', () => {
  for (const stage of ['planned','en_route','on_site'] as const) {
    assert.equal(appointmentMode('cancelled', stage), 'hidden');
    assert.equal(appointmentMode('accepted', stage), stage === 'planned' ? 'edit' : 'read');
    assert.equal(appointmentMode('completed', stage), 'read');
  }
  for (const status of ['assigned','quoted'] as const) assert.equal(appointmentMode(status,'planned'), 'edit');
});
