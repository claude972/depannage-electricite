import { z } from 'zod';

const category = z.enum(['outage', 'panel', 'socket', 'lighting', 'diagnostic']);
export const credentialKinds = {
  registration: 'Immatriculation', liability: 'Assurance responsabilité', qualification: 'Qualification', other: 'Autre pièce',
} as const;
export const applicationDossier = z.object({
  artisan_profile: z.object({
    company_name: z.string(), siret: z.string(), legal_status: z.string(), employee_count: z.number().int().nonnegative(),
    address: z.string(), postal_codes: z.array(z.string()), categories: z.array(category),
    application_status: z.enum(['draft', 'submitted', 'changes_requested', 'approved', 'suspended']),
  }).nullable(),
  credentials: z.array(z.object({
    id: z.uuid(), kind: z.enum(['registration', 'liability', 'qualification', 'other']), expires_on: z.string().nullable(), created_at: z.string(),
  })),
});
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
