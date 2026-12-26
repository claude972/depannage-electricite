// Demande sans fiche du catalogue (installation, besoin libre) : la base accepte le code neutre
// `demande-<catégorie>`. Aucun service ni prix n'est inventé.
export const NEUTRAL_CATEGORIES = ['outage', 'panel', 'socket', 'lighting', 'diagnostic'] as const;
export type NeutralCategory = typeof NEUTRAL_CATEGORIES[number];
export const neutralSlug = (category: NeutralCategory) => `demande-${category}` as const;
export const neutralCategory = (slug: string | null | undefined): NeutralCategory | null =>
  NEUTRAL_CATEGORIES.find(category => neutralSlug(category) === slug) ?? null;
