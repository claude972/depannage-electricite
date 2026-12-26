// Ceiling of the platform commission, enforced by the database (migration 20261226120001) and
// repeated by the settings route and screen. Default of the finishing plan of 26 December 2026
// (50 %); the owner may change it with a new migration.
export const COMMISSION_CEILING_BPS = 5000;
export const COMMISSION_CEILING_MESSAGE = "La commission ne peut pas dépasser 50 %. Rien n’a été enregistré.";
