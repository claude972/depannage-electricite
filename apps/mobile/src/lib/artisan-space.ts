import { z } from 'zod';
import { category } from './contracts';

// Écrans de l’espace artisan : mêmes routes et mêmes libellés que le site.
const instant = z.iso.datetime({ offset: true });
const code = z.string().regex(/^972\d{2}$/);

export const missionRadius = z.object({
  preference: z.object({ version: z.number().int().min(0), reference_code: code.nullable(), radius_km: z.number().int().min(1).max(200).nullable() }),
  options: z.array(z.object({ code, name: z.string().min(1).max(160) })).min(1).max(100),
});
export type MissionRadius = z.infer<typeof missionRadius>;
/** Le classement par distance n’est accepté par le serveur que si un rayon est enregistré. */
export const offersPath = (radius: MissionRadius | null, cursor?: string) => {
  const query = new URLSearchParams({ ...(radius?.preference.radius_km ? { order: 'nearest' } : {}), ...(cursor ? { cursor } : {}) }).toString();
  return '/api/artisan/missions' + (query ? '?' + query : '');
};
/** Le rayon ne retarde les offres qu’à sa première lecture : ensuite, une relecture lente ou en échec ne vide plus la liste. */
export const offersReadPath = (radius: { loading: boolean; data: MissionRadius | null }, settled: boolean) =>
  radius.loading && !settled ? null : offersPath(radius.data);
/** Tranche de 5 km entre centres de communes, jamais une distance exacte. */
export const distanceBand = (band: number | null) => band === null ? 'Distance inconnue' : band <= 5 ? 'Jusqu’à 5 km' : `${band - 5}–${band} km`;
export const wholeRadius = (value: string) => /^\d{1,3}$/.test(value.trim()) && Number(value) >= 1 && Number(value) <= 200 ? Number(value) : null;
const plain = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z]+/g, ' ').trim().toLowerCase();
export const matchingCommunes = (options: MissionRadius['options'], search: string) => options.filter(option => plain(option.name).includes(plain(search)));

const slot = z.object({ starts_at: instant, ends_at: instant });
export const planning = z.object({
  appointments: z.array(slot.extend({ intervention_id: z.uuid(), reference: z.string(), category: category.nullable().catch(null), city: z.string(), outside_availability: z.boolean() })),
  entries: z.array(slot.extend({ id: z.uuid(), kind: z.enum(['busy', 'unavailable', 'available']), title: z.string() })),
  free: z.array(slot),
  limits: z.object({ entries_limited: z.boolean(), appointments_limited: z.boolean() }),
});
export const entryKinds = { busy: 'Occupé', unavailable: 'Indisponible', available: 'Disponible' };
/** Semaine du lundi au dimanche en Martinique (UTC−4 toute l’année) ; `shift` avance ou recule d’autant de semaines. */
export function planningWeek(now: Date, shift: number) {
  const local = new Date(now.getTime() - 4 * 3600000);
  const monday = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() - (local.getUTCDay() + 6) % 7 + shift * 7);
  const day = (value: number) => new Date(value).toISOString().slice(0, 10) + 'T00:00:00-04:00';
  return { from: day(monday), to: day(monday + 7 * 86400000) };
}

export const payouts = z.object({
  state: z.enum(['available', 'no_account', 'provider_unavailable']),
  payouts: z.array(z.object({
    id: z.string(), amount_cents: z.number().int(), status: z.enum(['paid', 'pending', 'in_transit', 'canceled', 'failed']),
    created_at: instant, arrival_date: instant.nullable(),
  })).max(20),
  has_more: z.boolean(),
});
export const payoutStatus = {
  paid: 'Versé selon Stripe', pending: 'En préparation', in_transit: 'En cours d’acheminement vers votre banque',
  canceled: 'Annulé', failed: 'Échoué — vérifiez vos coordonnées bancaires dans Stripe',
} as const;
