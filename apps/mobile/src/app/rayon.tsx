import { useRef, useState } from 'react';
import { Action, Card, Copy, Field, ReadState, Screen } from '@/components/ui';
import { api, ApiFailure, useResource } from '@/lib/api';
import { matchingCommunes, missionRadius, wholeRadius, type MissionRadius } from '@/lib/artisan-space';
import { useSession } from '@/lib/session';

export default function MissionRadiusScreen() {
  const { session } = useSession();
  const radius = useResource(session ? '/api/artisan/mission-radius' : null, missionRadius, session?.access_token, session?.user.id);
  return <Screen refreshing={radius.loading && Boolean(radius.data)} onRefresh={radius.reload}>
    <Copy kind="title">Rayon de mission</Copy>
    <Copy>Choisissez une commune de référence et un rayon : les offres les plus proches passent en premier.</Copy>
    <Copy kind="muted">Distances approximatives entre centres de communes, sans GPS ni durée de trajet. Votre position n’est jamais utilisée ici.</Copy>
    <ReadState loading={radius.loading} error={radius.error} onRetry={radius.reload} />
    {session && radius.data && <RadiusForm key={radius.data.preference.version} view={radius.data} token={session.access_token} reload={radius.reload} />}
  </Screen>;
}

function RadiusForm({ view, token, reload }: { view: MissionRadius; token: string; reload(): void }) {
  const { preference, options } = view;
  const [reference, setReference] = useState(preference.reference_code);
  const [search, setSearch] = useState(''), [distance, setDistance] = useState(preference.radius_km ? String(preference.radius_km) : '');
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const lock = useRef(false);
  const name = (code: string | null) => options.find(option => option.code === code)?.name;
  const matches = search.trim() ? matchingCommunes(options, search).slice(0, 8) : [];
  async function save(clear = false) {
    const radius_km = clear ? null : wholeRadius(distance), reference_code = clear ? null : reference;
    if (lock.current) return;
    if (!clear && (!reference_code || !radius_km)) { setError('Choisissez une commune et un rayon entier de 1 à 200 km.'); return; }
    lock.current = true; setBusy(true); setError(null);
    try {
      await api('/api/artisan/mission-radius', missionRadius, { token, method: 'POST', body: { expected_version: preference.version, reference_code, radius_km } });
      reload();
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : 'Le rayon n’a pas pu être enregistré.');
      // Réglage modifié ailleurs, ou réponse perdue : la version enregistrée est relue.
      if (issue instanceof ApiFailure && [0, 409].includes(issue.status)) reload();
    } finally { lock.current = false; setBusy(false); }
  }
  return <>
    <Copy kind="label">{preference.radius_km ? `RÉGLAGE ENREGISTRÉ · ${preference.radius_km} KM AUTOUR DE ${name(preference.reference_code)?.toLocaleUpperCase('fr') ?? 'VOTRE COMMUNE'}` : 'AUCUN RAYON ENREGISTRÉ'}</Copy>
    <Card>
      <Copy>Commune de référence · {name(reference) ?? 'à choisir'}</Copy>
      <Field label="Rechercher une commune" value={search} onChangeText={setSearch} maxLength={80} editable={!busy} autoCorrect={false} />
      {search.trim() && !matches.length && <Copy kind="muted">Aucune commune de Martinique ne correspond.</Copy>}
      {matches.map(option => <Action key={option.code} secondary selected={option.code === reference} label={option.name} disabled={busy}
        onPress={() => { setReference(option.code); setSearch(''); }} />)}
      <Field label="Rayon en kilomètres (1 à 200)" value={distance} onChangeText={setDistance} maxLength={3} keyboardType="number-pad" editable={!busy} />
      {error && <Copy kind="error">{error}</Copy>}
      <Action label={busy ? 'Enregistrement…' : 'Enregistrer le rayon'} disabled={busy} onPress={() => void save()} />
      {preference.radius_km !== null && <Action secondary label="Effacer le rayon" disabled={busy} onPress={() => void save(true)} />}
    </Card>
  </>;
}
