// Référencement des pages publiques. Tout est lu à la CONSTRUCTION (pages préconstruites) : changer
// SITE_INDEXABLE ou NEXT_PUBLIC_APP_URL demande de reconstruire l’image (serveur/Dockerfile).
import type { Metadata } from "next";
import { SERVICES, servicePath, type ServiceEntry } from "../components/role/public-service-catalog";
import { VALIDATED_OPERATOR } from "../shared/commercial-facts";
import { BRAND_NAME } from "./brand";

export const SITE_DESCRIPTION = "Votre demande, votre devis et votre intervention électrique en Martinique, au même endroit.";
export const SHARE_IMAGE = { url: "/brand/partage.png", width: 1200, height: 630, alt: BRAND_NAME };

/** Fermé par défaut : seule la valeur exacte « true » ouvre le site aux moteurs de recherche. */
export const siteIndexable = () => process.env.SITE_INDEXABLE === "true";
export function siteUrl(path = "/"): string {
  let base = "http://localhost:3000";
  try { base = new URL(process.env.NEXT_PUBLIC_APP_URL ?? "").origin; } catch {}
  return new URL(path, base).href;
}
/** Pages utiles à une personne mais jamais aux moteurs, site ouvert ou non. */
export const NOINDEX: Metadata["robots"] = { index: false, follow: false };

export const PUBLIC_PATHS = [
  "/", "/prestations", ...SERVICES.map(({ slug }) => servicePath(slug)), "/tarifs", "/aide", "/conseils", "/rejoindre",
  "/a-propos", "/mentions-legales", "/confidentialite",
];

// ---- Données structurées : uniquement des textes déjà affichés et des faits validés par
// l’exploitant ; ni téléphone, ni horaires, ni avis, ni prix.
const organizationId = () => `${siteUrl()}#exploitant`;
export const organizationLd = () => ({
  "@context": "https://schema.org", "@type": "Organization", "@id": organizationId(),
  name: BRAND_NAME, legalName: `${VALIDATED_OPERATOR.legal_name} ${VALIDATED_OPERATOR.legal_form}`,
  url: siteUrl(), logo: siteUrl("/brand/domdepannage-logo.png"),
  identifier: { "@type": "PropertyValue", name: "SIREN", value: VALIDATED_OPERATOR.siren },
  areaServed: { "@type": "AdministrativeArea", name: "Martinique" },
});
export const serviceLd = (service: ServiceEntry) => ({
  "@context": "https://schema.org", "@type": "Service", name: service.title, description: service.intro,
  serviceType: "Dépannage électrique", url: siteUrl(servicePath(service.slug)), image: siteUrl(service.photo.src),
  areaServed: { "@type": "AdministrativeArea", name: "Martinique" },
  provider: { "@type": "Organization", "@id": organizationId(), name: BRAND_NAME, url: siteUrl() },
});
export const faqLd = (items: { question: string; answer: string }[]) => ({
  "@context": "https://schema.org", "@type": "FAQPage",
  mainEntity: items.map(({ question, answer }) => ({ "@type": "Question", name: question, acceptedAnswer: { "@type": "Answer", text: answer } })),
});
/** « < » échappé : le texte ne peut pas fermer la balise. */
export const ldScript = (data: object) => ({ __html: JSON.stringify(data).replace(/</g, "\\u003c") });
