// Annulation d’une demande : ce que la base accepte et ce que l’écran en dit.
/** Après l’accord sur le devis, l’annulation n’est possible que tant que l’artisan n’est pas parti. */
export const cancellationBlocked = (status: string, travelStage: string | undefined) => status === 'accepted' && travelStage !== 'planned';
export const cancellationMessage = (reason: string) => 'Je souhaite annuler cette demande. Motif : ' + reason.trim();
export const cancellationWarning = (status: string, assigned: boolean, cardHold: boolean) => 'Cette action est définitive.'
  + (status === 'accepted' ? ' Le devis accepté et le rendez-vous sont annulés aussi.' : '')
  + (assigned ? ' L’artisan est prévenu.' : '')
  + (cardHold ? ' La libération de votre empreinte de carte est demandée au prestataire de paiement.' : '');
export function cancellationOutcome(hold?: string) {
  if (hold === 'released') return 'Demande annulée. Votre empreinte de carte est libérée : rien n’est débité. Le délai de disparition sur votre relevé dépend de votre banque.';
  if (hold) return 'Demande annulée. La libération de votre empreinte de carte n’a pas pu être confirmée : rien ne sera débité et l’autorisation expirera d’elle-même. Si elle reste visible plusieurs jours, écrivez à l’assistance.';
  return 'Votre demande est annulée.';
}
