import { MobileDues } from '@/components/artisan-dues';
import { Card, Copy, ReadState, Screen } from '@/components/ui';
import { useResource } from '@/lib/api';
import { payouts, payoutStatus } from '@/lib/artisan-space';
import { euros, timestamp } from '@/lib/contracts';
import { useSession } from '@/lib/session';

/** Lecture seule : états donnés par Stripe au moment de la lecture, sans rapprochement avec un dossier. */
export default function Payouts() {
  const { session } = useSession();
  const view = useResource(session ? '/api/artisan/payouts' : null, payouts, session?.access_token, session?.user.id);
  const data = view.data;
  return <Screen refreshing={view.loading && Boolean(data)} onRefresh={view.reload}>
    <Copy kind="title">Versements</Copy>
    {session && <MobileDues key={session.user.id} actor={session.user.id} token={session.access_token}/>}
    <Copy kind="muted">Virements de Stripe vers votre banque. Un virement peut regrouper plusieurs interventions.</Copy>
    <ReadState loading={view.loading} error={view.error} onRetry={view.reload} />
    {data?.state === 'no_account' && <Copy>Aucun compte de versement n’est relié. Vous pouvez le créer depuis votre profil.</Copy>}
    {data?.state === 'provider_unavailable' && <Copy>Stripe ne répond pas pour le moment : vos versements ne peuvent pas être lus. Réessayez plus tard.</Copy>}
    {data?.state === 'available' && !data.payouts.length && <Copy>Aucun versement pour le moment.</Copy>}
    {data?.payouts.map(item => <Card key={item.id}>
      <Copy kind="subtitle" selectable>{euros(item.amount_cents)}</Copy>
      <Copy>{payoutStatus[item.status]}</Copy>
      <Copy kind="muted">Créé le {timestamp(item.created_at)}</Copy>
      {item.arrival_date && ['paid', 'pending', 'in_transit'].includes(item.status) && <Copy kind="muted">Arrivée {item.status === 'paid' ? 'indiquée' : 'prévue'} par Stripe : {new Date(item.arrival_date).toLocaleDateString('fr-FR', { dateStyle: 'medium', timeZone: 'UTC' })}</Copy>}
    </Card>)}
    {data?.has_more && <Copy kind="muted">Les 20 versements les plus récents sont affichés.</Copy>}
  </Screen>;
}
