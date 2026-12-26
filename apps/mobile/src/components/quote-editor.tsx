import { useState } from 'react';
import { Action, Card, Copy, Field, ReadState } from './ui';
import { euros } from '@/lib/contracts';
import { amountsValid, frenchDate, priceLine, quoteDraft, quoteRates, quoteTotals, withUrgencyLine, type DraftLine, type PricedLine } from '@/lib/intervention-drafts';
import { useDeviceDraft } from '@/lib/use-device-draft';
import { isUrgencyLine, URGENCY_REMINDER } from '../../../../shared/urgency-surcharge';
import { URGENCY_SURCHARGE_PERCENT } from '../../../../shared/commercial-facts';

const newLine = (): DraftLine => ({ label: '', quantity: '1', price: '' });

/** Même éditeur pour le devis et l’avenant : l’avenant ajoute un motif obligatoire et une date de validité facultative. */
export function QuoteEditor({ draftKey, busy, urgent = false, amendment = false, onSend, onCancel }: {
  draftKey: string;
  busy: boolean;
  urgent?: boolean;
  amendment?: boolean;
  onSend: (lines: PricedLine[], rate: number, onSaved: () => Promise<void>, details: { reason: string; validUntil: string | null }) => void;
  onCancel?: () => void;
}) {
  const draft = useDeviceDraft(draftKey, quoteDraft, { lines: [newLine()], rate: null }, true);
  const [error, setError] = useState<string | null>(null);
  const [preparing, setPreparing] = useState(false);
  const disabled = busy || preparing;
  const update = (index: number, key: keyof DraftLine, value: string) =>
    draft.edit(current => ({ ...current, lines: current.lines.map((line, i) => i === index ? { ...line, [key]: value } : line) }));

  async function send() {
    if (!draft.value || disabled) return;
    setError(null);
    const { lines, rate, reason = '', validUntil } = draft.value;
    const priced = lines.map(priceLine);
    const until = frenchDate(validUntil);
    if (rate === null || priced.some(line => !line.label || !amountsValid(line))) {
      setError('Renseignez les libellés, quantités, prix et le taux de TVA applicable.');
      return;
    }
    if (amendment && !reason.trim()) { setError('Indiquez le motif de l’avenant.'); return; }
    if (until === undefined) { setError('Saisissez la date de validité au format JJ/MM/AAAA, ou laissez-la vide.'); return; }
    setPreparing(true);
    try {
      await draft.flush();
      onSend(priced, rate, draft.clear, { reason: reason.trim(), validUntil: until });
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : `${amendment ? 'L’avenant' : 'Le devis'} n’a pas pu être préparé.`);
    } finally {
      setPreparing(false);
    }
  }

  if (!draft.value) return <Card>
    <ReadState loading={!draft.error} error={draft.error} onRetry={draft.retry} />
    {draft.canRecover && <Action secondary disabled={draft.pending} label="Préparer un nouveau brouillon" onPress={() => void draft.recover()} />}
  </Card>;
  const { lines, rate, reason = '', validUntil = '' } = draft.value;
  const priced = lines.map(priceLine);
  const surcharged = lines.some(line => isUrgencyLine(line.label));
  function addSurcharge() {
    const next = withUrgencyLine(lines);
    if (!next) { setError('Renseignez d’abord les quantités et les prix des autres lignes.'); return; }
    setError(null);
    draft.edit(current => ({ ...current, lines: next }));
  }
  const totals = priced.every(amountsValid) ? quoteTotals(priced, rate) : null;
  return <Card>
    <Copy kind="subtitle">{amendment ? 'Proposer un avenant' : 'Préparer le devis'}</Copy>
    {amendment && <>
      <Copy kind="muted">Indiquez seulement les prestations en plus du devis accepté. Rien ne s’ajoute au montant à régler sans l’accord du client, et l’intervention ne peut pas être clôturée tant qu’il n’a pas répondu.</Copy>
      <Field label="Motif de l’avenant (obligatoire)" value={reason} onChangeText={value => draft.edit(current => ({ ...current, reason: value }))} maxLength={2000} multiline editable={!disabled} />
    </>}
    {urgent && <Copy>{URGENCY_REMINDER}</Copy>}
    {lines.map((line, index) => <Card key={index}>
      <Copy kind="label">LIGNE {index + 1}</Copy>
      <Field label="Prestation ou pièce" value={line.label} onChangeText={value => update(index, 'label', value)} maxLength={160} editable={!disabled} />
      <Field label="Quantité" value={line.quantity} onChangeText={value => update(index, 'quantity', value)} maxLength={4} keyboardType="numeric" editable={!disabled} />
      <Field label="Prix unitaire HT en euros" value={line.price} onChangeText={value => update(index, 'price', value)} maxLength={9} keyboardType="decimal-pad" editable={!disabled} />
      {lines.length > 1 && <Action label="Retirer cette ligne" secondary disabled={disabled} onPress={() => draft.edit(current => ({ ...current, lines: current.lines.filter((_, i) => i !== index) }))} />}
    </Card>)}
    {lines.length < 30 && <Action label="Ajouter une ligne" secondary disabled={disabled} onPress={() => draft.edit(current => ({ ...current, lines: [...current.lines, newLine()] }))} />}
    {urgent && <>
      <Action label={surcharged ? `Recalculer la majoration d’urgence (+${URGENCY_SURCHARGE_PERCENT} %)` : `Ajouter la majoration d’urgence (+${URGENCY_SURCHARGE_PERCENT} %)`} secondary disabled={disabled} onPress={addSurcharge} />
      {surcharged && <Copy kind="muted">Recalculez-la si vous modifiez une autre ligne. Vous pouvez aussi la modifier ou la retirer.</Copy>}
    </>}
    <Copy>Taux de TVA applicable</Copy>
    {quoteRates.map(value => <Action key={value} label={`${value.toLocaleString('fr-FR')} %`} selected={rate === value} secondary={rate !== value} disabled={disabled} onPress={() => draft.edit(current => ({ ...current, rate: value }))} />)}
    {amendment && <Field label="Valable jusqu’au (facultatif)" placeholder="JJ/MM/AAAA" value={validUntil} onChangeText={value => draft.edit(current => ({ ...current, validUntil: value }))} maxLength={10} keyboardType="numbers-and-punctuation" editable={!disabled} />}
    <Copy kind="label">{amendment ? 'MONTANT DE L’AVENANT' : 'MONTANT DU DEVIS'}</Copy>
    {totals ? <>
      <Copy selectable>Total HT · {euros(totals.subtotal)}</Copy>
      <Copy selectable>{totals.tax === null ? 'TVA · choisissez un taux' : `TVA ${rate!.toLocaleString('fr-FR')} % · ${euros(totals.tax)}`}</Copy>
      <Copy selectable>{totals.total === null ? 'Total TTC · calculé après le choix du taux' : `Total TTC · ${euros(totals.total)}`}</Copy>
    </> : <Copy kind="muted">Renseignez les quantités et les prix pour calculer le total.</Copy>}
    {draft.pending && <Copy kind="muted">Enregistrement du brouillon…</Copy>}
    {draft.error && <ReadState loading={false} error={draft.error} onRetry={draft.retry} />}
    {error && <Copy kind="error">{error}</Copy>}
    <Action label={amendment ? 'Envoyer l’avenant' : 'Envoyer le devis'} disabled={disabled} onPress={() => void send()} />
    {onCancel && <Action secondary label="Fermer" disabled={disabled} onPress={onCancel} />}
  </Card>;
}
