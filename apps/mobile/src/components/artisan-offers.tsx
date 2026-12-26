import { MobileDues } from '@/components/artisan-dues';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useFocusEffect, useRouter } from 'expo-router';
import { Action, Card, Copy, ReadState } from './ui';
import { api, useResource } from '@/lib/api';
import { distanceBand, missionRadius, offersPath, offersReadPath } from '@/lib/artisan-space';
import { categories, euros } from '@/lib/contracts';
import { offers } from '@/lib/mission-offers';
import { useSession } from '@/lib/session';
import type { z } from 'zod';

export function ArtisanOffers() {
  const session = useSession().session;
  return session ? <Offers key={session.user.id} actor={session.user.id} token={session.access_token} /> : null;
}

function Offers({ actor, token }: { actor: string; token: string }) {
  const router = useRouter();
  const [extended, setExtended] = useState(false);
  // Une nouvelle demande apparaît et une offre déjà prise disparaît sans changer d’écran ;
  // la relecture s’arrête dès que d’autres pages sont ouvertes.
  const radius = useResource('/api/artisan/mission-radius', missionRadius, token, actor);
  const near = Boolean(radius.data?.preference.radius_km);
  // Le rayon d’abord : il décide de l’ordre. S’il est illisible, les offres restent dans l’ordre d’arrivée.
  const [settled, setSettled] = useState(false);
  useEffect(() => { if (!radius.loading) setSettled(true); }, [radius.loading]);
  const first = useResource(offersReadPath(radius, settled), offers, token, actor, extended ? 0 : 20_000);
  const refresh = first.reload, refreshRadius = radius.reload;
  useFocusEffect(useCallback(() => { refreshRadius(); refresh(); }, [refresh, refreshRadius]));
  const [page, setPage] = useState<{ base: z.infer<typeof offers>; items: z.infer<typeof offers>['items']; next: string | null }>();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), [token]);
  const next = page?.base === first.data ? page?.next : first.data?.page.next_cursor;
  const items = page?.base === first.data ? page.items : first.data?.items ?? [];

  async function loadMore() {
    const base = first.data;
    if (!next || !base || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true); setError(null);
    try {
      const result = await api(offersPath(radius.data, next), offers, { token, signal: controller.signal });
      if (!controller.signal.aborted) {
        setExtended(true);
        setPage({ base, items: [...new Map([...items, ...result.items].map(item => [item.id, item])).values()], next: result.page.next_cursor });
      }
    } catch (issue) {
      if (!controller.signal.aborted) {
        setPage(undefined);
        setExtended(false);
        setError(issue instanceof Error ? issue.message : 'Offres indisponibles.');
        radius.reload();
        first.reload();
      }
    } finally { request.current = null; setBusy(false); }
  }

  return <Card>
    <Copy kind="subtitle">Offres disponibles</Copy>
    <MobileDues actor={actor} token={token}>{()=>null}</MobileDues>
    <ReadState loading={(radius.loading && !settled) || first.loading} error={first.error ?? error} onRetry={() => { setError(null); radius.reload(); first.reload(); }} />
    {near && <Copy kind="muted">Plus proches d’abord. Distances approximatives entre centres de communes.</Copy>}
    {radius.data && <Action secondary label={near ? 'Modifier mon rayon de mission' : 'Choisir un rayon de mission'} onPress={() => router.push('/rayon')} />}
    {first.data && !items.length && <Copy kind="muted">{first.data.eligible ? 'Aucune offre pour le moment.' : 'Votre profil doit être approuvé et disponible. Utilisez la disponibilité en haut de cet écran, ou consultez votre profil.'}</Copy>}
    {items.map(item => <Card key={item.id}>
      <Copy kind="subtitle">{categories[item.category]}</Copy>
      <Copy>{item.city} · {item.urgency === 'urgent' ? 'Urgent' : 'Planifiée'}</Copy>
      {near && item.distance_band_km !== undefined && <Copy kind="muted">{distanceBand(item.distance_band_km)}</Copy>}
      <Copy kind="muted">Estimation client</Copy>
      <Copy selectable>{euros(item.estimate_min_cents)} à {euros(item.estimate_max_cents)}</Copy>
      <Action secondary label="Voir l’offre" onPress={() => router.push({ pathname: '/offre/[id]', params: { id: item.id } })} />
    </Card>)}
    {next && <Action secondary disabled={busy} label="Afficher plus" onPress={() => void loadMore()} />}
  </Card>;
}
