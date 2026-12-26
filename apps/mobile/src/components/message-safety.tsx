import { useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';
import { z } from 'zod';
import { Action, Card, Copy, Field, ReadState } from './ui';
import { api, useResource } from '@/lib/api';
import { MESSAGE_SAFETY_PATH, messageOffers, parseMessageSafety, REPORT_REASONS, REPORT_REASON_LABELS, SAFETY_COPY as COPY, type MessageSafety, type ReportReason } from '../../../../shared/message-safety';

const safetyState = z.custom<MessageSafety>(value => parseMessageSafety(value) !== null), receipt = z.object({});
type Command = { action: 'report'; message_id: string; reason: ReportReason; details: string } | { action: 'block'; message_id: string } | { action: 'unblock'; user_id: string };

/** Signalement et blocage d’UNE conversation : la base décide de chaque droit, l’écran ne propose que ce qu’elle permet. */
export function useMessageSafety(id: string, token: string, actor: string, enabled: boolean) {
  const state = useResource(enabled ? `${MESSAGE_SAFETY_PATH}?intervention_id=${id}` : null, safetyState, token, actor);
  const [busy, setBusy] = useState(false);
  async function command(body: Command): Promise<string | null> {
    if (busy) return 'Une action est déjà en cours.';
    setBusy(true);
    try { await api(MESSAGE_SAFETY_PATH, receipt, { token, method: 'POST', body }); return null; }
    catch (issue) { return issue instanceof Error ? issue.message : COPY.unavailable; }
    finally { setBusy(false); state.reload(); }
  }
  return { safety: state.data, loading: state.loading, failed: enabled && Boolean(state.error), reload: state.reload, busy, command };
}
export type SafetyControl = ReturnType<typeof useMessageSafety>;

/** Sous un message reçu : « Signaler ou bloquer », puis le motif du signalement et le blocage. */
export function MessageSafetyMenu({ control, message }: { control: SafetyControl; message: { id: string; author_id: string } }) {
  const offers = messageOffers(control.safety, message);
  const [open, setOpen] = useState(false), [reason, setReason] = useState<ReportReason | null>(null), [details, setDetails] = useState('');
  const [error, setError] = useState<string | null>(null), [done, setDone] = useState<string | null>(null);
  const offered = offers.report || offers.block;
  if (!offered && !offers.reported && !done) return null;
  async function apply(command: Command, confirmed: string) {
    setError(null);
    const problem = await control.command(command);
    if (problem) { setError(problem); return; }
    setOpen(false); setReason(null); setDetails(''); setDone(confirmed);
  }
  const block = () => Alert.alert(COPY.block + ' ?', COPY.blockConfirm, [
    { text: COPY.cancel, style: 'cancel' },
    { text: COPY.blockAccept, style: 'destructive', onPress: () => void apply({ action: 'block', message_id: message.id }, COPY.blockDone) },
  ]);
  return <View style={styles.gap}>
    {offers.reported && !done && <Copy kind="muted">{COPY.reported}</Copy>}
    {done && <View accessibilityLiveRegion="polite"><Copy kind="muted">{done}</Copy></View>}
    {offered && !open && <Action secondary label={offers.report && offers.block ? COPY.open : offers.report ? COPY.report : COPY.block} disabled={control.busy}
      onPress={() => { setDone(null); setError(null); if (offers.report) setOpen(true); else block(); }} />}
    {error && <Copy kind="error">{error}</Copy>}
    {open && offered && <>
      {offers.report && <>
        <Copy kind="subtitle">{COPY.report}</Copy>
        <Copy>{COPY.choose}</Copy>
        <View style={styles.reasons}>
          {REPORT_REASONS.map(value => <Action key={value} secondary selected={reason === value} disabled={control.busy} label={REPORT_REASON_LABELS[value]} onPress={() => setReason(value)} />)}
        </View>
        <Field label={reason === 'other' ? COPY.detailsRequired : COPY.details} value={details} onChangeText={setDetails} maxLength={1000} multiline editable={!control.busy} />
        <Copy kind="muted">{COPY.reportNote}</Copy>
        <Action label={control.busy ? COPY.sending : COPY.send} disabled={control.busy || !reason || (reason === 'other' && details.trim().length < 3)}
          onPress={() => { if (reason) void apply({ action: 'report', message_id: message.id, reason, details: details.trim() }, COPY.reportDone); }} />
      </>}
      {offers.block && <Action secondary label={COPY.block} disabled={control.busy} onPress={block} />}
      <Action secondary label={COPY.cancel} disabled={control.busy} onPress={() => { setOpen(false); setError(null); }} />
    </>}
  </View>;
}

/** Toutes les personnes bloquées par ce compte, avec le moyen de revenir en arrière. */
export function BlockedPeople({ control }: { control: SafetyControl }) {
  const [error, setError] = useState<string | null>(null);
  if (control.failed) return <ReadState loading={false} error={COPY.unavailable} onRetry={control.reload} />;
  if (!control.safety?.blocked.length) return error ? <Copy kind="error">{error}</Copy> : null;
  return <Card>
    <Copy kind="subtitle">{COPY.blockedTitle}</Copy>
    <Copy kind="muted">{COPY.blockedNote}</Copy>
    {control.safety.blocked.map(person => <Action key={person.user_id} secondary disabled={control.busy} label={`${COPY.unblock} ${person.name}`}
      onPress={() => { setError(null); void control.command({ action: 'unblock', user_id: person.user_id }).then(setError); }} />)}
    {error && <Copy kind="error">{error}</Copy>}
  </Card>;
}

const styles = StyleSheet.create({ gap: { gap: 10 }, reasons: { gap: 8 } });
