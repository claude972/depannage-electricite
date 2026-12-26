import type { Job, Operations } from './contracts';

// Le statut enregistré reste pending même si le devis ne peut plus être décidé.
export function mobileApprovalState(item: {
  status: 'pending' | 'approved' | 'rejected';
  quote: { status: string };
  intervention: { status: Job['status'] };
}) {
  return item.status === 'pending' && (item.quote.status !== 'sent' || item.intervention.status !== 'quoted')
    ? 'closed' : item.status;
}

export function appointmentMode(status: Job['status'], stage: Operations['travel_stage']) {
  if (status === 'cancelled') return 'hidden';
  if (status === 'assigned' || status === 'quoted' || (status === 'accepted' && stage === 'planned')) return 'edit';
  return 'read';
}
