// Finition du 26 décembre 2026 — écrans de l’artisan et du technicien : règles pures, sans navigateur.
import test from "node:test";
import assert from "node:assert/strict";
import { loadModule } from "../documents/harness";
import { readTeamWork } from "../../components/features/provider-teams/team-work";
import { defaultExpiry, futureInstant } from "../../components/features/provider-teams/model";
import { payoutWarning, PAYOUT_WARNING } from "../../components/app/payout-account-status";
import { defaultValidUntil, validateValidUntil } from "../../lib/features/quote-documents/validity";
import { reviewFollowUpSchema } from "../../shared/review-follow-up";
import { URGENCY_LINE_LABEL } from "../../shared/urgency-surcharge";

const U = (n: number) => `a0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

test("p4.9 : validité proposée à 30 jours, comptée en jour de Martinique", () => {
  assert.equal(defaultValidUntil(new Date("2026-12-26T02:00:00Z")), "2027-01-24"); // still the 25th in Martinique
  assert.equal(validateValidUntil(defaultValidUntil()).ok, true);
});
test("p4.12 : invitation proposée à 7 jours, acceptée telle quelle", () => {
  const now = Date.parse("2026-12-26T12:00:00Z");
  assert.equal(defaultExpiry(now), "2027-01-02T08:00");
  assert.equal(futureInstant("2027-02-31T12:00", now), null);
  assert.match(defaultExpiry(now), /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
  assert.equal(Date.parse(futureInstant(defaultExpiry(now), now)!) - now, 7 * 86_400_000);
});
test("paiement.2 : avertissement seulement sur un état lu (absent ou incomplet)", () => {
  assert.equal(payoutWarning({ linked: false, transfers: null }), PAYOUT_WARNING.none);
  assert.equal(payoutWarning({ linked: true, transfers: "inactive" }), PAYOUT_WARNING.inactive);
  for (const quiet of [{ enabled: false, linked: false, transfers: null }, { linked: true, transfers: "active" }, { linked: true, transfers: "unknown" }, {}, null]) assert.equal(payoutWarning(quiet), null);
});
test("p4.3 : invitations d’équipe et missions affectées à CE technicien, encore ouvertes", async () => {
  const me = U(1), team = U(2), at = "2026-12-20T10:00:00.000Z";
  const row = { id: team, name: "Équipe Nord", owner_id: U(3), version: 4, role: "technician", active: true };
  const mission = (n: number, state: string, status = "accepted", technician_id = me) => ({
    id: U(n), category: "panel", status, city: "Le Lamentin",
    assignment: { version: 1, technician_id, state, updated_at: at },
  });
  const ok = (body: unknown) => ({ status: 200, body });
  const api = {
    invitations: async () => ok({ records: [{ id: U(7), team_id: U(8), team_name: "Équipe Sud", role: "technician", expires_at: at, team_active: true }], next_after: null }),
    teams: async () => ok({ records: [row], next_after: null }),
    team: async () => ok({ team: row, section: "missions", records: [mission(11, "assigned"), mission(12, "done"), mission(13, "assigned", "paid"), mission(14, "assigned", "accepted", U(4))], next_after: null }),
  };
  const work = await readTeamWork(api as never, me);
  assert.equal(work?.invitations, 1);
  assert.deepEqual(work?.missions.map((m) => [m.teamName, m.job.id]), [["Équipe Nord", U(11)]]);
  assert.equal(await readTeamWork({ ...api, teams: async () => ({ status: 503, body: null }) } as never, me), null, "une lecture refusée n’affiche rien");
});
test("p6.5 : suivi d’avis strict ; un avis masqué n’a ni note ni texte", () => {
  const ok = { review: { id: U(9), hidden: true, created_at: "2026-12-01T10:00:00Z", rating: null, body: null, restored_at: null }, contestations: [{ id: U(8), status: "upheld", reason: "Autre dossier", created_at: "2026-12-02T10:00:00Z", decided_at: "2026-12-03T10:00:00Z", decision_note: "Avis déposé par erreur." }] };
  assert.equal(reviewFollowUpSchema.safeParse(ok).success, true);
  assert.equal(reviewFollowUpSchema.safeParse({ review: null, contestations: [] }).success, true);
  assert.equal(reviewFollowUpSchema.safeParse({ ...ok, contestations: [{ ...ok.contestations[0], status: "autre" }] }).success, false);
});
test("cahier.4 : majoration calculée sur les autres lignes, jamais en double, recalculée", () => {
  const { withUrgencyLine } = loadModule("components/role/artisan-quote-draft.tsx") as { withUrgencyLine: (l: { label: string; quantity: string; price: string }[]) => { label: string; quantity: string; price: string }[] | null };
  const base = [{ label: "Déplacement", quantity: "1", price: "40" }, { label: "Main-d’œuvre", quantity: "2", price: "30,50" }];
  const once = withUrgencyLine(base)!;
  assert.deepEqual({ ...once.at(-1)! }, { label: URGENCY_LINE_LABEL, quantity: "1", price: "25.25" });
  const again = withUrgencyLine([{ ...base[0], price: "100" }, ...once.slice(1)])!;
  assert.equal(again.length, 3);
  assert.equal(again.at(-1)!.price, "40.25");
  assert.equal(withUrgencyLine([{ label: "Déplacement", quantity: "1", price: "0" }]), null);
  assert.equal(withUrgencyLine([{ label: "x", quantity: "", price: "10" }]), null);
});
test("p3.8, p3.o1 : refus définitif annoncé, pièces manquantes nommées", () => {
  const space = loadModule("components/role/artisan-space.tsx") as {
    approvalWording: (s: string | undefined, refused?: boolean) => string;
    missingCredentials: (b: string[] | null, s: { title: string; state: { key: string } }[]) => string[];
  };
  assert.match(space.approvalWording("changes_requested", true), /a été refusée/);
  assert.doesNotMatch(space.approvalWording("changes_requested", true), /soumettez/i);
  assert.match(space.approvalWording("changes_requested"), /modifications/);
  assert.equal([...space.missingCredentials(["siret_key", "credential_missing:liability", "credential_expired:registration"], [])].length, 2);
  assert.deepEqual([...space.missingCredentials(null, [{ title: "Kbis", state: { key: "missing" } }, { title: "Assurance", state: { key: "pending" } }])], ["Pièce manquante : Kbis"]);
});
