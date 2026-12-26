import { View } from 'react-native';
import { Card, Copy } from '@/components/ui';
import { useResource } from '@/lib/api';
import { timestamp } from '@/lib/contracts';
import { reviewFollowUpSchema } from '../../../../shared/review-follow-up';

const decision = { open: 'en cours d’examen', upheld: 'retenue', dismissed: 'rejetée' };

/** Pour l’artisan : l’avis du client, ou pourquoi il n’est plus affiché. Rien à montrer tant que la lecture n’aboutit pas. */
export function ReviewOutcome({ id, token, actor }: { id: string; token: string; actor: string }) {
  const read = useResource(`/api/interventions/${id}/review-follow-up`, reviewFollowUpSchema, token, actor).data;
  const review = read?.review;
  if (!read || !review) return null;
  const upheld = read.contestations.some(item => item.status === 'upheld');
  return <Card>
    <Copy kind="subtitle">{review.hidden ? upheld ? 'Avis masqué, contestation retenue' : 'Avis masqué par la plateforme' : review.restored_at ? 'Avis de nouveau publié' : 'Avis du client'}</Copy>
    {review.hidden ? <Copy>L’avis du client n’est plus affiché et ne compte plus dans votre note.</Copy> : <>
      {review.restored_at && <Copy>La plateforme a republié l’avis du client le {timestamp(review.restored_at)}.</Copy>}
      {review.rating !== null && <Copy>{review.rating} sur 5</Copy>}
      {review.body ? <Copy selectable>{review.body}</Copy> : null}
    </>}
    {read.contestations.map(item => <View key={item.id} style={{ gap: 4 }}>
      <Copy kind="label">Contestation {decision[item.status]}{item.decided_at ? ` le ${timestamp(item.decided_at)}` : ''}</Copy>
      <Copy>Votre motif : {item.reason}</Copy>
      {item.decision_note ? <Copy>Décision : {item.decision_note}</Copy> : null}
    </View>)}
  </Card>;
}
