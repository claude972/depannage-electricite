// Corrections of the organisation space (2026-12-26): approvals that no longer wait for anybody,
// amendments above the approval threshold, account without organisation, plain wording.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { fakeServerHelpers, loadModule } from "./documents/harness";
import { approvalClosed } from "../lib/features/enterprise-approvals/state";
import { validateContext } from "../components/app/session";
import { quoteDocumentsDemo } from "../lib/features/quote-documents/demo";

const space = readFileSync("components/role/enterprise-space.tsx", "utf8");

test("une approbation n’attend une décision que si le devis est envoyé et le dossier encore au stade du devis", () => {
  assert.equal(approvalClosed("pending", "sent", "quoted"), false);
  for (const [quote, dossier] of [["rejected", "quoted"], ["sent", "cancelled"], ["sent", "assigned"], ["accepted", "accepted"]])
    assert.equal(approvalClosed("pending", quote, dossier), true, `${quote} / ${dossier}`);
  assert.equal(approvalClosed("approved", "accepted", "paid"), false, "a decision stays a decision");
});

test("GET /api/professional : une approbation close est signalée, sans exposer le devis joint", async () => {
  const rows = [
    { id: "a", status: "pending", quote: { status: "sent", intervention: { status: "quoted" } } },
    { id: "b", status: "pending", quote: { status: "rejected", intervention: { status: "quoted" } } },
    { id: "c", status: "pending", quote: { status: "sent", intervention: { status: "cancelled" } } },
    { id: "d", status: "rejected", quote: { status: "sent", intervention: { status: "quoted" } } },
  ];
  const db = {
    from: (table: string) => {
      const chain: Record<string, unknown> = {};
      for (const name of ["select", "order"]) chain[name] = () => chain;
      chain.limit = async () => ({ error: null, data: table === "approvals" ? rows : [] });
      return chain;
    },
  };
  const { GET } = loadModule("app/api/professional/route.ts", { "@/lib/supabase/server": fakeServerHelpers({ authenticated: true, db }) }) as { GET: (r: Request) => Promise<Response> };
  const response = await GET(new Request("https://app.test/api/professional"));
  assert.equal(response.status, 200);
  const { approvals } = await response.json();
  assert.deepEqual(approvals.map((a: { id: string; closed: boolean }) => [a.id, a.closed]), [["a", false], ["b", true], ["c", true], ["d", false]]);
  assert.ok(approvals.every((a: object) => !("quote" in a)));
});

test("compte sans organisation : le formulaire du premier site est ouvert, avec le nom de l’organisation", () => {
  const { SiteForm } = loadModule("components/app/forms.tsx") as { SiteForm: (props: object) => unknown };
  const render = (firstSite: boolean) => renderToStaticMarkup(createElement(SiteForm as never, { busy: false, firstSite, onSubmit: async () => {} } as never));
  assert.match(render(true), /Nom de votre entreprise ou syndic/);
  assert.doesNotMatch(render(false), /<form/, "a further site keeps the closed form");
  assert.match(space, /const firstSiteTitle = noOrganization \? NEEDS_ORGANIZATION\[view\] : undefined;/);
  for (const view of ["requests", "new", "approvals", "contracts", "reports", "invoices"]) assert.match(space, new RegExp(`\\b${view}: "`), view);
});

test("pilotage : décisions en attente et rendues séparées ; décision réservée au propriétaire non proposée", () => {
  const { ProfessionalOperations } = loadModule("components/app/forms.tsx") as { ProfessionalOperations: (props: object) => unknown };
  const approval = (id: string, status: string) => ({ id, quote_id: `q-${id}`, site_id: "s1", status, note: "", created_at: "2026-12-01T10:00:00Z" });
  const render = (approvals: object[], canDecide = true) => renderToStaticMarkup(createElement(ProfessionalOperations as never, {
    data: { approvals, approval_rules: [], contracts: [], compliance_records: [], audit: [] }, sites: [{ id: "s1", name: "Siège" }], organizations: [], quotes: [],
    demo: true, busy: false, onRefresh: async () => {}, onSave: async () => true, canDecide: () => canDecide,
  } as never));
  const settled = render([approval("1", "approved"), approval("2", "closed")]);
  assert.match(settled, /Décisions en attente<\/h3>.*Aucun devis ne nécessite.*Décisions rendues<\/h3>.*Approuvé.*Sans suite/);
  assert.doesNotMatch(settled, />Approuver</);
  assert.match(render([approval("1", "pending")]), />Approuver</);
  const reserved = render([approval("1", "pending")], false);
  assert.match(reserved, /réservée au propriétaire/);
  assert.doesNotMatch(reserved, />Approuver</);
});

test("avenant au-dessus du seuil : l’approbateur l’accepte, les autres savent à qui il revient", () => {
  const { QuoteDocumentsPanel } = loadModule("components/features/quote-documents/quote-documents-panel.tsx") as { QuoteDocumentsPanel: (props: object) => unknown };
  const render = (permissions: { can_decide: boolean; can_accept?: boolean }, canWrite = true) => {
    const overview = structuredClone(quoteDocumentsDemo("manager"));
    let found = 0;
    for (const quote of overview.quotes) for (const amendment of quote.amendments) {
      Object.assign(amendment, { status: "proposed" });
      Object.assign(amendment.terms, { validity: "valid" });
      Object.assign(amendment.permissions, { can_accept: undefined, ...permissions });
      found += 1;
    }
    assert.ok(found > 0, "the demo holds an amendment");
    return renderToStaticMarkup(createElement(QuoteDocumentsPanel as never, {
      state: "available", variant: "enterprise", target: { interventionId: "i1" }, demo: { overview }, client: { documentHref: () => "" },
      scope: { userId: "u1", role: "manager", authority: { canWrite, reason: "Lecture seule" } },
    } as never));
  };
  const reserved = render({ can_decide: true, can_accept: false });
  assert.match(reserved, /seul un approbateur de votre organisation peut l’accepter/);
  assert.doesNotMatch(reserved, /Accepter l’avenant/);
  assert.match(reserved, />\s*Refuser\s*</);
  const approver = render({ can_decide: true, can_accept: true }, false);
  assert.match(approver, /Accepter l’avenant/, "an approver with a read-only access still decides");
  assert.match(render({ can_decide: true }), /Accepter l’avenant/, "without the field, the former rule");
  assert.match(space, /variant="enterprise"\s+target=\{\{ quoteId: acceptedQuote\.id \}\}/);
});

test("textes : pas de vocabulaire technique ni de rendez-vous annoncé à tort", () => {
  assert.doesNotMatch(space, /Planifiée|parmi les données chargées|calculé sur les dossiers chargés|fait foi|avec leur bloqueur|calcul serveur|selon Stripe/);
  assert.match(space, /L’artisan ne voit pas ce commentaire\./);
});

test("accès retiré : la seule organisation d’un compte est oubliée, qu’elle ait été choisie ou non", () => {
  const org = [{ id: "o1" }];
  assert.equal(validateContext([], [], "", "", ["o1"]).organizationDropped, true, "the only organisation, shown without a choice");
  assert.equal(validateContext([], [], "o1", "").organizationDropped, true);
  assert.equal(validateContext([], [], "", "").organizationDropped, false, "a new account never had one");
  assert.equal(validateContext(org, [], "", "", ["o1"]).organizationDropped, false);
  assert.equal(validateContext(org, [], "", "", ["o1", "o2"]).organizationDropped, false, "several: none was active");
  // The server answers 404 to a removed member: every list of the organisation re-reads the workspace.
  assert.ok((space.match(/useAccessLost\(/g) ?? []).length >= 6);
  assert.match(space, /onRefused=\{\(\) => void session\.refresh\(\)\}/);
});
