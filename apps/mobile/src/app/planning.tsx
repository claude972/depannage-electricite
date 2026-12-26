import { useState } from 'react';
import { useRouter } from 'expo-router';
import { Action, Card, Copy, ReadState, Screen } from '@/components/ui';
import { PublicLink, usePublicPortal } from '@/components/mobile-public-content';
import { useResource } from '@/lib/api';
import { entryKinds, planning, planningWeek } from '@/lib/artisan-space';
import { categories, timestamp } from '@/lib/contracts';
import { useSession } from '@/lib/session';

const day = (value: string | number) => new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'America/Martinique' }).format(new Date(value));
const hour = (value: string) => new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Martinique' }).format(new Date(value));
/** Un même jour s’écrit une seule fois ; sinon les deux dates sont données. */
const period = (from: string, to: string) => day(from) === day(to) ? `${day(from)}, ${hour(from)} – ${hour(to)}` : `${timestamp(from)} – ${timestamp(to)}`;

export default function Planning() {
  const { session } = useSession(), router = useRouter(), { openPortal, portalError } = usePublicPortal();
  const [shift, setShift] = useState(0);
  const week = planningWeek(new Date(), shift);
  const view = useResource(session ? '/api/planning?' + new URLSearchParams(week) : null, planning, session?.access_token, session?.user.id);
  const data = view.data;
  return <Screen refreshing={view.loading && Boolean(data)} onRefresh={view.reload}>
    <Copy kind="title">Planning</Copy>
    <Copy kind="subtitle">Du {day(week.from)} au {day(Date.parse(week.to) - 1)}</Copy>
    <Action secondary label="Semaine précédente" onPress={() => setShift(shift - 1)} />
    <Action secondary label="Semaine suivante" onPress={() => setShift(shift + 1)} />
    {shift !== 0 && <Action secondary label="Revenir à cette semaine" onPress={() => setShift(0)} />}
    <ReadState loading={view.loading} error={view.error} onRetry={view.reload} />
    {data && <>
      <Copy kind="subtitle">Rendez-vous</Copy>
      {!data.appointments.length && <Copy kind="muted">Aucun rendez-vous cette semaine.</Copy>}
      {data.appointments.map(item => <Card key={item.intervention_id}>
        <Copy kind="subtitle">{item.category ? categories[item.category] : 'Intervention'} · {item.city}</Copy>
        <Copy>{period(item.starts_at, item.ends_at)}</Copy>
        <Copy kind="muted">{item.reference}</Copy>
        {item.outside_availability && <Copy kind="muted">En dehors de vos disponibilités habituelles.</Copy>}
        <Action secondary label="Voir le dossier" onPress={() => router.push({ pathname: '/dossier/[id]', params: { id: item.intervention_id } })} />
      </Card>)}
      <Copy kind="subtitle">Créneaux ajoutés</Copy>
      {!data.entries.length && <Copy kind="muted">Aucun créneau ajouté cette semaine.</Copy>}
      {data.entries.map(item => <Card key={item.id}>
        <Copy>{entryKinds[item.kind]}{item.title.trim() ? ' · ' + item.title.trim() : ''}</Copy>
        <Copy kind="muted">{period(item.starts_at, item.ends_at)}</Copy>
      </Card>)}
      <Copy kind="subtitle">Temps libre</Copy>
      {!data.free.length && <Copy kind="muted">Aucun temps libre cette semaine selon vos disponibilités enregistrées.</Copy>}
      {data.free.map(item => <Copy key={item.starts_at}>{period(item.starts_at, item.ends_at)}</Copy>)}
      {(data.limits.appointments_limited || data.limits.entries_limited) && <Copy kind="muted">La liste est partielle. Le planning complet est sur le site.</Copy>}
    </>}
    <Copy kind="muted">Vos disponibilités et vos créneaux se modifient sur le site.</Copy>
    <PublicLink label="Ouvrir mon espace sur le site" onPress={() => openPortal('/')} />
    {portalError && <Copy kind="error">{portalError}</Copy>}
  </Screen>;
}
