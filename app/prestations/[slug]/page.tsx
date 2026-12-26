// Public service pages (FASTSPLIT-PUBLIC-SERVICE-PAGES-001): one static page per home card.
// Unknown slugs are 404 (dynamicParams off + explicit notFound()).
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { RoutedPublicServicePage } from "@/components/role/public-service-page";
import { SERVICES, serviceBySlug, serviceFaq, servicePath } from "@/components/role/public-service-catalog";
import { faqLd, ldScript, serviceLd } from "@/lib/site-seo";

type Props = { params: Promise<{ slug: string }> };

export const dynamicParams = false;

export function generateStaticParams() {
  return SERVICES.map((s) => ({ slug: s.slug }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const service = serviceBySlug((await params).slug);
  if (!service) return {};
  // PUB-02: the active price version is read at runtime; metadata never carries a static amount.
  return {
    title: service.title,
    description: `${service.intro} Estimation indicative affichée sur la page, confirmée par un devis.`,
    alternates: { canonical: servicePath(service.slug) },
  };
}

export default async function Page({ params }: Props) {
  const service = serviceBySlug((await params).slug);
  if (!service) notFound();
  return <>
    <script type="application/ld+json" dangerouslySetInnerHTML={ldScript(serviceLd(service))} />
    <script type="application/ld+json" dangerouslySetInnerHTML={ldScript(faqLd(serviceFaq(service)))} />
    <RoutedPublicServicePage service={service} />
  </>;
}
