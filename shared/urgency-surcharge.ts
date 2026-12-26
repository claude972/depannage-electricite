// Majoration d'urgence proposée à l'artisan dans l'éditeur de devis (site et application). C'est une ligne
// ordinaire du devis, modifiable ou supprimable : elle n'est jamais ajoutée d'office.
import { URGENCY_SURCHARGE_PERCENT } from './commercial-facts';

export const URGENCY_LINE_LABEL = `Majoration d’urgence (+${URGENCY_SURCHARGE_PERCENT} %)`;
export const URGENCY_REMINDER = `Intervention demandée en urgence : le client a été prévenu d’une majoration de ${URGENCY_SURCHARGE_PERCENT} %, à indiquer sur le devis.`;
type Line = { label: string; quantity: number; unit_price_cents: number };
export const isUrgencyLine = (label: string) => label.trim() === URGENCY_LINE_LABEL;
/** 25 % du sous-total HT des autres lignes, arrondi au centime ; null s'il n'y a rien à majorer. */
export function urgencySurchargeCents(lines: readonly Line[]): number | null {
  const base = lines.filter(line => !isUrgencyLine(line.label)).reduce((sum, line) => sum + line.quantity * line.unit_price_cents, 0);
  const cents = Math.round((base * URGENCY_SURCHARGE_PERCENT) / 100);
  return cents > 0 ? cents : null;
}
