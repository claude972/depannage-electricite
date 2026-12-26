// Titre de l’onglet pour les écrans de l’application (adresses « /#… »). Jamais de numéro de dossier
// ni de donnée personnelle : le titre reste dans l’historique du navigateur.
import { BRAND_NAME, SITE_TITLE } from "../../lib/brand";
import type { Role, View } from "./types";

const TITLES: Record<View, string> = {
  home: "", help: "Aide", about: "À propos", privacy: "Confidentialité", legal: "Mentions légales", pricing: "Tarifs",
  join: "Rejoindre le réseau", "join-organization": "Invitation", demo: "Démonstration", auth: "Connexion", forbidden: "Accès refusé",
  overview: "Tableau de bord", requests: "Interventions", new: "Nouvelle demande", detail: "Intervention", quote: "Devis",
  missions: "Missions", mission: "Mission", quotes: "Devis", messages: "Messages", documents: "Documents", sites: "Sites", site: "Site",
  approvals: "Devis et approbations", approval: "Approbation", contracts: "Contrats", reports: "Rapports", members: "Membres",
  invoices: "Factures", profile: "Profil", support: "Assistance", application: "Dossier de candidature", performance: "Performance",
  admin: "Tableau de bord", "admin-artisans": "Artisans", "admin-artisan": "Artisan", "admin-interventions": "Interventions",
  "admin-quotes": "Devis et factures", "admin-clients": "Clients", "admin-reviews": "Avis", "admin-messages": "Messages",
  "admin-settings": "Paramètres", "admin-warranty": "Garantie", "quote-documents": "Documents du devis", planning: "Planning",
  notifications: "Notifications", "site-operations": "Exploitation du site", "platform-operators": "Opérateurs",
  "platform-finance": "Finance", "platform-moderation": "Modération", "platform-audit": "Journal d’audit", "support-queue": "File d’assistance",
};
const AUTH_TITLES = { login: "Connexion", signup: "Créer un compte", reset: "Mot de passe oublié", confirm: "Lien de confirmation" };

export function viewTitle(view: View, role: Role | null, authMode: keyof typeof AUTH_TITLES = "login"): string {
  const title = view === "auth" ? AUTH_TITLES[authMode] : view === "requests" && role === "client" ? "Mes demandes" : TITLES[view];
  return title ? `${title} — ${BRAND_NAME}` : SITE_TITLE;
}
