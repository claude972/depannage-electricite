import { useRef, useState } from 'react';
import { View } from 'react-native';
import { z } from 'zod';
import { Action, Card, Copy, Field, ReadState } from '@/components/ui';
import { api, useResource } from '@/lib/api';
import { WARRANTY_SUMMARY } from '../../../../shared/commercial-facts';

const history = z.object({
  cases: z.array(z.object({
    id: z.uuid(), description: z.string(), status: z.enum(['submitted', 'reviewing', 'resolved', 'declined']),
    resolution: z.string().nullish(), created_at: z.string(),
  })),
  enabled: z.boolean(), has_active: z.boolean().nullable(),
});
const saved = z.object({ case: z.unknown() });
const states = { submitted: 'Demande enregistrée', reviewing: 'En cours d’examen', resolved: 'Résolue', declined: 'Refusée' };
const day = (value: string) => new Date(value).toLocaleDateString('fr-FR', { dateStyle: 'medium', timeZone: 'America/Martinique' });

/** Suivi après intervention : mêmes règles que le site, la demande n’est proposée que sur preuve du serveur.
 *  `readOnly` : l’artisan lit la demande du client et la réponse, sans rien pouvoir déposer. */
export function WarrantyCard({ id, token, actor, readOnly = false }: { id: string; token: string; actor: string; readOnly?: boolean }) {
  const read = useResource(`/api/warranty?intervention_id=${id}`, history, token, actor);
  const [description, setDescription] = useState(''), [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null), [notice, setNotice] = useState<string | null>(null);
  const lock = useRef(false);
  async function send() {
    if (lock.current || description.trim().length < 10) return;
    lock.current = true; setBusy(true); setError(null); setNotice(null);
    try {
      await api('/api/warranty', saved, { token, method: 'POST', body: { action: 'request', intervention_id: id, description: description.trim() } });
      setDescription(''); setNotice('Votre demande de suivi est enregistrée. Vous serez prévenu de la réponse.');
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : 'La demande n’a pas pu être enregistrée.');
    } finally { read.reload(); lock.current = false; setBusy(false); }
  }
  const data = read.data;
  if (readOnly && !data?.cases.length) return null;
  return <Card>
    <Copy kind="subtitle">Suivi après intervention</Copy>
    <Copy kind="muted">{readOnly ? 'La plateforme examine la demande et répond au client. Vous n’avez rien à faire ici.' : WARRANTY_SUMMARY}</Copy>
    <ReadState loading={read.loading && !data} error={read.error} onRetry={read.reload} />
    {data?.cases.map(item => <View key={item.id} style={{ gap: 4 }}>
      <Copy kind="label">{states[item.status]} · {day(item.created_at)}</Copy>
      <Copy>{item.description}</Copy>
      {item.resolution && <Copy>Réponse : {item.resolution}</Copy>}
    </View>)}
    {notice && <Copy>{notice}</Copy>}
    {error && <Copy kind="error">{error}</Copy>}
    {!readOnly && data && data.enabled && data.has_active === false && <>
      <Field label="Signaler un problème après intervention" value={description} onChangeText={setDescription} maxLength={4000} multiline editable={!busy} />
      <Copy kind="muted">Décrivez le problème en 10 caractères au moins, et son lien avec l’intervention.</Copy>
      <Action secondary label={busy ? 'Enregistrement…' : 'Déposer une demande de suivi'} disabled={busy || description.trim().length < 10} onPress={() => void send()} />
    </>}
    {!readOnly && data && !data.enabled && !data.cases.length && <Copy kind="muted">Le dépôt des demandes de suivi n’est pas encore ouvert. Vous pouvez écrire à l’assistance.</Copy>}
    {!readOnly && data?.has_active && <Copy kind="muted">Une demande est déjà en cours pour ce dossier.</Copy>}
  </Card>;
}
