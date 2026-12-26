import { useRef, useState } from 'react';
import { View } from 'react-native';
import { randomUUID } from 'expo-crypto';
import { Action, Copy, Field } from '@/components/ui';
import { api } from '@/lib/api';
import { success, timestamp, type Operations } from '@/lib/contracts';

const LOCK_TEXT = {
  signed: 'Le client a signé ce compte rendu : il ne peut plus être modifié. Vous pouvez ajouter un complément daté.',
  paid: 'Le dossier est réglé : le compte rendu ne peut plus être modifié. Vous pouvez ajouter un complément daté.',
  dispute: 'Un litige est en cours d’examen sur ce dossier : le compte rendu et ses compléments ne peuvent plus être modifiés jusqu’à sa clôture.',
};
const CHECKS: Record<string, string> = { pass: 'conforme', issue: 'à surveiller' };

/** Compléments datés, versions déjà signées et, sur un compte rendu figé, le moyen d’y ajouter quelque chose. */
export function ReportFollowUp({ id, token, ops, artisan, onSaved }: { id: string; token: string; ops: Operations; artisan: boolean; onSaved: () => void }) {
  const [open, setOpen] = useState(false), [body, setBody] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  // Le même identifiant repart après une réponse perdue : le serveur renvoie alors le même complément.
  const intent = useRef<{ id: string; body: string } | null>(null), lock = useRef(false);
  const frozen = ops.report_lock ?? null;
  const earlier = (ops.signed_reports ?? []).filter(item => item.report_revision !== ops.report?.report_revision);
  async function save() {
    const text = body.trim();
    if (lock.current || text.length < 10) return;
    if (intent.current?.body !== text) intent.current = { id: randomUUID(), body: text };
    lock.current = true; setBusy(true); setError(null);
    try {
      await api(`/api/interventions/${id}/operations`, success, { token, method: 'POST', body: { action: 'add_report_addendum', command_id: intent.current.id, body: text } });
      intent.current = null; setBody(''); setOpen(false);
    } catch (issue) { setError(issue instanceof Error ? issue.message : 'Le complément n’a pas pu être enregistré.'); }
    finally { lock.current = false; setBusy(false); onSaved(); }
  }
  return <>
    {ops.report_addenda?.map(item => <View key={item.id} style={{ gap: 4 }}>
      <Copy kind="label">Complément ajouté le {timestamp(item.created_at)}</Copy>
      <Copy selectable>{item.body}</Copy>
    </View>)}
    {earlier.map(item => <View key={`${item.report_revision}|${item.signed_at}`} style={{ gap: 4 }}>
      <Copy kind="label">Version précédente, signée par {item.signature_name} le {timestamp(item.signed_at)}</Copy>
      {item.summary ? <Copy selectable>{item.summary}</Copy> : null}
      {item.checks.map((check, index) => <Copy key={index} kind="muted">{check.label} : {CHECKS[check.result] ?? 'sans objet'}</Copy>)}
    </View>)}
    {artisan && frozen && <Copy kind="muted">{LOCK_TEXT[frozen]}</Copy>}
    {artisan && frozen && frozen !== 'dispute' && (open ? <>
      <Field label="Complément au compte rendu" value={body} onChangeText={setBody} maxLength={4000} multiline editable={!busy} />
      <Copy kind="muted">Dix caractères au moins. Il est ajouté à la suite, avec sa date. Le client est prévenu ; il ne peut plus être modifié ensuite.</Copy>
      <Action label={busy ? 'Enregistrement…' : 'Ajouter ce complément'} disabled={busy || body.trim().length < 10} onPress={() => void save()} />
      <Action secondary label="Revenir" disabled={busy} onPress={() => setOpen(false)} />
    </> : <Action secondary label="Ajouter un complément daté" onPress={() => setOpen(true)} />)}
    {error && <Copy kind="error">{error}</Copy>}
  </>;
}
