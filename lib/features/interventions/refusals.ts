// Refusals raised by the financial guards of a dossier (SQL triggers), in the user's words. They
// apply to every command that changes a dossier, its quote or its amendments once a payment,
// a declared receipt or a card-hold replacement exists.
const FROZEN = "Un règlement est en cours ou enregistré pour ce dossier : il ne peut plus être modifié d’ici. Contactez l’assistance.";
export const FINANCIAL_FREEZE_REFUSALS: Record<string, string> = {
  "Financial intent freezes intervention": FROZEN,
  "Financial intent freezes quote versions": FROZEN,
  "Checkout freezes intervention": FROZEN,
  "Checkout freezes quote versions": FROZEN,
  "Declared receipt freezes intervention": FROZEN,
  "Declared receipt freezes quote versions": FROZEN,
  "Replacement freezes financial context": FROZEN,
};
