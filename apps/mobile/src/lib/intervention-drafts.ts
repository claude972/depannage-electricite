import { z } from 'zod';
import { isUrgencyLine, URGENCY_LINE_LABEL, urgencySurchargeCents } from '../../../../shared/urgency-surcharge';

export const quoteRates = [0, 2.1, 5.5, 8.5, 10, 20] as const;
const quoteLine = z.object({ label: z.string().max(160), quantity: z.string().max(4), price: z.string().max(9) });
export const quoteDraft = z.object({
  lines: z.array(quoteLine).min(1).max(30),
  rate: z.union(quoteRates.map(rate => z.literal(rate))).nullable(),
  // Motif pour un avenant, date de validité facultative pour les deux documents.
  reason: z.string().max(2000).optional(),
  validUntil: z.string().max(10).optional(),
});
export type DraftLine = z.infer<typeof quoteLine>;
export type PricedLine = { label: string; quantity: number; unit_price_cents: number };
export function quoteSubmission(lines: PricedLine[], tax_rate: number, validUntil: string | null) {
  return { action: 'send_quote' as const, lines, tax_rate, ...(validUntil ? { valid_until: validUntil } : {}) };
}
export const priceLine = (line: DraftLine): PricedLine => {
  const price = line.price.trim().replace(',', '.');
  const cents = /^\d{1,6}(?:\.\d{1,2})?$/.test(price) ? Math.round(Number(price) * 100) : -1;
  return { label: line.label.trim(), quantity: Number(line.quantity), unit_price_cents: cents };
};
export const amountsValid = (line: PricedLine) => Number.isSafeInteger(line.quantity) && line.quantity >= 1 && line.quantity <= 1000 && line.unit_price_cents >= 0 && line.unit_price_cents <= 10000000;
/** Ajoute ou recalcule la ligne de majoration (jamais deux) ; null si une autre ligne est incomplète, vide ou s’il n’y a plus de place. */
export function withUrgencyLine(lines: DraftLine[]): DraftLine[] | null {
  const others = lines.filter(line => !isUrgencyLine(line.label));
  const priced = others.map(priceLine);
  const cents = others.length < 30 && priced.every(amountsValid) ? urgencySurchargeCents(priced) : null;
  if (cents === null || cents > 10000000) return null;
  return [...others, { label: URGENCY_LINE_LABEL, quantity: '1', price: (cents / 100).toFixed(2).replace('.', ',') }];
}
/** « 31/12/2026 » → « 2026-12-31 » ; vide → null (validité non précisée) ; undefined si la date n’existe pas. */
export function frenchDate(value: string | undefined): string | null | undefined {
  if (!value?.trim()) return null;
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value.trim());
  if (!match) return undefined;
  const iso = `${match[3]}-${match[2]}-${match[1]}`, date = new Date(iso + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === iso ? iso : undefined;
}
/** Mêmes arrondis que le serveur (`calculateQuote`, lib/domain.ts) : sous-total entier en centimes, TVA arrondie une fois sur le sous-total. */
export function quoteTotals(lines: readonly { quantity: number; unit_price_cents: number }[], rate: number | null) {
  const subtotal = lines.reduce((sum, line) => sum + line.quantity * line.unit_price_cents, 0);
  const tax = rate === null ? null : Math.round((subtotal * rate) / 100);
  return { subtotal, tax, total: tax === null ? null : subtotal + tax };
}

export const pendingPhoto = z.object({ fileId: z.uuid(), key: z.string().regex(/^[A-Za-z0-9+/]{43}=$/) });
export type PendingPhoto = z.infer<typeof pendingPhoto>;
export const reportDraft = z.object({
  summary: z.string().max(8000),
  name: z.string().max(120),
  before: z.uuid().nullable(),
  after: z.uuid().nullable(),
  pendingBefore: pendingPhoto.nullable(),
  pendingAfter: pendingPhoto.nullable(),
  command: z.uuid().nullable(),
});
