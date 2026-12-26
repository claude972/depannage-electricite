import { z } from 'zod';
import { isValidSiret, SIRET_INVALID_MESSAGE } from '../../../../shared/siret';
import { applicationBlockers } from '../../../../shared/artisan-application';

const category = z.enum(['outage', 'panel', 'socket', 'lighting', 'diagnostic']);
export const credentialKinds = {
  registration: 'Immatriculation', liability: 'Assurance responsabilité', qualification: 'Qualification', other: 'Autre pièce',
} as const;
export const applicationDossier = z.object({
  artisan_profile: z.object({
    company_name: z.string(), siret: z.string(), legal_status: z.string(), employee_count: z.number().int().nonnegative(),
    address: z.string(), postal_codes: z.array(z.string()), categories: z.array(category),
    application_status: z.enum(['draft', 'submitted', 'changes_requested', 'approved', 'suspended']),
    refused_at: z.string().nullish(),
  }).nullable(),
  credentials: z.array(z.object({
    id: z.uuid(), kind: z.enum(['registration', 'liability', 'qualification', 'other']), expires_on: z.string().nullable(), created_at: z.string(),
  })),
  // Ce qui empêche encore l’envoi, dit par la base ; illisible → la base refuse d’elle-même un dossier incomplet.
  application_blockers: z.object({ submission: z.unknown().transform(applicationBlockers) }).nullish().catch(null),
});
/** Décisions déjà prises sur la candidature, avec leur motif (la plus récente d’abord). */
export const applicationHistory = z.object({ decisions: z.array(z.object({ kind: z.string(), reason: z.string().nullable() })) });
export type ApplicationProfile = NonNullable<z.infer<typeof applicationDossier>['artisan_profile']>;

/** Mêmes bornes que submit_artisan_application() : l'écran signale un manque avant l'envoi. */
export const applicationForm = z.object({
  company_name: z.string().trim().min(1, 'Indiquez le nom de votre entreprise.').max(160),
  siret: z.string().transform(value => value.replace(/\s/g, '')).pipe(z.string().regex(/^\d{14}$/, 'Le SIRET compte 14 chiffres.')),
  legal_status: z.string().trim().max(80),
  employee_count: z.string().trim().regex(/^\d{0,6}$/, 'Indiquez un nombre de salariés.').transform(value => Number(value || 0)).pipe(z.number().max(100000)),
  address: z.string().trim().min(5, 'Indiquez l’adresse de votre entreprise.').max(500),
  postal_codes: z.string().transform(value => [...new Set(value.split(/[\s,;]+/).filter(Boolean))])
    .pipe(z.array(z.string().regex(/^\d{5}$/, 'Chaque code postal compte 5 chiffres.')).min(1, 'Indiquez au moins un code postal d’intervention.').max(100)),
  categories: z.array(category).min(1, 'Choisissez au moins un type d’intervention.'),
});

/** Date saisie JJ/MM/AAAA ; vide = sans échéance ; undefined = date impossible. */
export function credentialExpiry(value: string): string | null | undefined {
  if (!value.trim()) return null;
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value.trim());
  if (!match) return undefined;
  const iso = `${match[3]}-${match[2]}-${match[1]}`, date = new Date(iso + 'T12:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === iso ? iso : undefined;
}

/**
 * Contrôle du SIRET pendant la saisie, comme dans la base : un numéro déjà enregistré et inchangé reste accepté.
 * Rend le message à afficher, ou null.
 */
export function siretProblem(value: string, recorded?: string): string | null {
  const siret = value.replace(/\s/g, '');
  if (!siret || siret === recorded || isValidSiret(siret)) return null;
  return SIRET_INVALID_MESSAGE;
}
const required = ['registration', 'liability', 'qualification'] as const;
/** Ce qui manque avant l’envoi. Sans dossier enregistré, la base ne répond pas encore : les pièces absentes sont lues ici. */
export function missingForSubmission(dossier: z.infer<typeof applicationDossier>, siret: string): string[] {
  const typed = siret.replace(/\s/g, '');
  const known = dossier.application_blockers?.submission
    ?? (dossier.artisan_profile ? [] : required.filter(kind => !dossier.credentials.some(item => item.kind === kind)).map(kind => 'credential_missing:' + kind));
  // Le SIRET corrigé dans le formulaire n’est plus un obstacle : il est enregistré juste avant l’envoi.
  return known.filter(code => code !== 'siret_key' || !isValidSiret(typed));
}

/** Jour d’ajout d’une pièce, en heure de Martinique (une pièce déposée le soir ne passe pas au lendemain). */
export const addedDay = (instant: string) => new Date(instant).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'America/Martinique' });
