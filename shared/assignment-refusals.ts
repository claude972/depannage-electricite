// Why an artisan cannot receive a dossier, as the database names it (public.admin_assignment_refusal,
// migration 20261226120003), in plain words for the administration.
export const ASSIGNMENT_REFUSALS: Record<string, string> = {
  artisan_not_approved: "Cet artisan n’est pas approuvé : il ne peut pas recevoir de mission.",
  artisan_is_requester: "Cet artisan est le demandeur de ce dossier : il ne peut pas se l’attribuer.",
  artisan_unavailable: "Cet artisan s’est déclaré indisponible. Choisissez un autre artisan ou demandez-lui d’activer sa disponibilité.",
  artisan_out_of_zone: "Cet artisan n’intervient pas dans le code postal du dossier.",
  artisan_missing_skill: "Cet artisan ne propose pas ce type d’intervention.",
  artisan_declined: "Cet artisan a déjà refusé cette mission.",
  artisan_mission_capacity_reached: "Cet artisan a atteint son maximum de missions actives.",
};
