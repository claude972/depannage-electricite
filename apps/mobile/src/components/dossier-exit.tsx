import { useRef, useState } from 'react';
import { Alert } from 'react-native';
import { randomUUID } from 'expo-crypto';
import { useRouter } from 'expo-router';
import { Action, Card, Copy, Field } from '@/components/ui';
import { api } from '@/lib/api';
import { cancelled, sent, success, type Job } from '@/lib/contracts';
import { cancellationBlocked, cancellationMessage, cancellationOutcome, cancellationWarning } from '@/lib/dossier-exit';

/**
 * Annulation par le demandeur. La commande d’annulation ne porte pas de motif : un motif écrit part d’abord comme
 * message à l’artisan (la base refuse tout message après l’annulation). S’il ne part pas, rien n’est annulé.
 */
export function CancelRequest({ id, token, status, assigned, travelStage, cardHold, onChanged }: {
  id: string; token: string; status: Job['status']; assigned: boolean; travelStage: string | undefined; cardHold: boolean; onChanged: () => void;
}) {
  const [open, setOpen] = useState(false), [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), [outcome, setOutcome] = useState<string | null>(null);
  const lock = useRef(false), message = useRef<{ id: string; body: string; done: boolean } | null>(null);
  if (outcome) return <Card><Copy>{outcome}</Copy></Card>;
  if (!['requested', 'assigned', 'quoted', 'accepted'].includes(status)) return null;
  if (cancellationBlocked(status, travelStage)) return travelStage === undefined ? null
    : <Copy kind="muted">L’artisan a signalé son départ : la demande ne peut plus être annulée ici. Écrivez-lui ou contactez l’assistance.</Copy>;
  async function cancel() {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError(null);
    try {
      const body = assigned && reason.trim() ? cancellationMessage(reason) : null;
      if (body && !(message.current?.body === body && message.current.done)) {
        if (message.current?.body !== body) message.current = { id: randomUUID(), body, done: false };
        try { await api('/api/messages', sent, { token, method: 'POST', body: { intervention_id: id, body, command_id: message.current.id } }); }
        catch (issue) { throw Error(`Votre motif n’a pas pu être envoyé, la demande n’est pas annulée. ${issue instanceof Error ? issue.message : ''} Réessayez, ou effacez le motif pour annuler sans l’envoyer.`); }
        message.current.done = true;
      }
      const result = await api(`/api/interventions/${id}/actions`, cancelled, { token, method: 'POST', body: { action: 'cancel' } });
      setOutcome(cancellationOutcome(result.card_hold));
    } catch (issue) { setError(issue instanceof Error ? issue.message : 'La demande n’a pas pu être annulée.'); }
    finally { lock.current = false; setBusy(false); onChanged(); }
  }
  if (!open) return <Action secondary label="Annuler ma demande" onPress={() => setOpen(true)} />;
  return <Card>
    <Copy kind="subtitle">Annuler ma demande</Copy>
    <Copy>{cancellationWarning(status, assigned, cardHold)}</Copy>
    {assigned && <>
      <Field label="Motif (facultatif)" value={reason} onChangeText={setReason} maxLength={1000} multiline editable={!busy} />
      <Copy kind="muted">Votre motif est envoyé à l’artisan dans la conversation du dossier.</Copy>
    </>}
    {error && <Copy kind="error">{error}</Copy>}
    <Action label={busy ? 'Annulation…' : 'Annuler la demande'} disabled={busy} onPress={() => Alert.alert('Annuler la demande ?', 'Cette action est définitive.', [
      { text: 'Garder ma demande', style: 'cancel' }, { text: 'Annuler la demande', style: 'destructive', onPress: () => void cancel() },
    ])} />
    <Action secondary label="Garder ma demande" disabled={busy} onPress={() => { setOpen(false); setError(null); }} />
  </Card>;
}

/** L’artisan rend une mission avant l’accord sur le devis ; il n’a ensuite plus accès au dossier. */
export function ReleaseMission({ id, token, onRefused }: { id: string; token: string; onRefused: () => void }) {
  const router = useRouter();
  const [open, setOpen] = useState(false), [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const lock = useRef(false);
  async function release() {
    if (lock.current || !reason.trim()) return;
    lock.current = true; setBusy(true); setError(null);
    try {
      await api(`/api/interventions/${id}/operations`, success, { token, method: 'POST', body: { action: 'release_mission', reason: reason.trim() } });
      Alert.alert('Mission rendue', 'Elle ne figure plus dans vos missions. Le client est prévenu.');
      router.replace('/(espace)/interventions');
    } catch (issue) { setError(issue instanceof Error ? issue.message : 'La mission n’a pas pu être rendue.'); onRefused(); }
    finally { lock.current = false; setBusy(false); }
  }
  if (!open) return <Action secondary label="Je ne peux plus assurer cette mission" onPress={() => setOpen(true)} />;
  return <Card>
    <Copy kind="subtitle">Rendre cette mission</Copy>
    <Copy>La mission sera proposée à d’autres artisans et ne vous sera plus proposée. Votre devis envoyé et le rendez-vous éventuel seront annulés. Le client est prévenu que vous n’êtes plus disponible. Vous n’aurez plus accès au dossier.</Copy>
    <Field label="Motif (obligatoire)" value={reason} onChangeText={setReason} maxLength={1000} multiline editable={!busy} />
    <Copy kind="muted">Lu par l’administration seulement ; le client ne le voit pas.</Copy>
    {error && <Copy kind="error">{error}</Copy>}
    <Action label={busy ? 'Enregistrement…' : 'Rendre la mission'} disabled={busy || !reason.trim()} onPress={() => Alert.alert('Rendre cette mission ?', 'Vous n’aurez plus accès au dossier.', [
      { text: 'Garder la mission', style: 'cancel' }, { text: 'Rendre la mission', style: 'destructive', onPress: () => void release() },
    ])} />
    <Action secondary label="Garder la mission" disabled={busy} onPress={() => { setOpen(false); setError(null); }} />
  </Card>;
}
