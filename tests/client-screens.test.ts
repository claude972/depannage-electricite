// Client screens (finition 26/12): dated steps, origin of each photo, Martinique time on any device,
// payment and warranty wording, and the button that changes nothing in a confirmation.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { dossierMilestones } from "../lib/features/interventions/milestones";
import { fromMartiniqueInput, martiniqueInput } from "../shared/martinique-time";
import { date, dateTime, time } from "../components/app/format";
import { detailHistory, photoOrigin } from "../components/role/client-lists";
import { ONLINE_PAYMENT_NOT_READY, bookingPaymentText } from "../components/app/booking-status";
import { availabilityText } from "../components/features/warranty-corrective/warranty-history";
import { ConfirmAction } from "../components/app/ui";

test("p1.9, p2.o2, p6.15 — assignment, start and cancellation dates come from the journal of the dossier", () => {
  const row = (action: string, created_at: string, detail?: unknown) => ({ action, created_at, detail });
  const taken = row("accept_mission", "2026-12-26T16:15:00Z"), started = row("start", "2026-12-26T18:00:00Z");
  assert.deepEqual(dossierMilestones([started, taken], "completed", "a"), { assigned_at: taken.created_at, started_at: started.created_at, cancelled_at: null });
  // The latest artisan counts; nobody assigned ⇒ no date.
  const moved = row("admin_reassigned", "2026-12-26T17:00:00Z", { change: "reassigned" });
  assert.equal(dossierMilestones([moved, taken], "assigned", "b").assigned_at, moved.created_at);
  assert.equal(dossierMilestones([row("admin_reassigned", "2026-12-26T17:00:00Z", { change: "unassigned" }), taken], "requested", null).assigned_at, null);
  assert.equal(dossierMilestones([row("mission_released", "2026-12-26T17:00:00Z"), taken], "requested", null).assigned_at, null);
  for (const action of ["cancel", "admin_closed"])
    assert.equal(dossierMilestones([row(action, "2026-12-26T19:00:00Z"), taken], "cancelled", null).cancelled_at, "2026-12-26T19:00:00Z");
  assert.deepEqual(dossierMilestones([], "in_progress", "a"), { assigned_at: null, started_at: null, cancelled_at: null });

  const job = { status: "cancelled" as const, created_at: "c", completed_at: null, paid_at: null };
  assert.equal(detailHistory(job, { cancelledAt: "x" }, (v) => `le ${v}`)[1].when, "le x");
  const steps = detailHistory({ ...job, status: "in_progress" }, { assignedAt: "a", startedAt: "s", appointmentStartsAt: "r" }, (v) => v);
  assert.equal(steps.find((s) => s.label === "Artisan attribué")?.when, "a");
  assert.equal(steps.find((s) => s.label === "Intervention")?.when, "Commencée s");
});

test("p2.8 — each photo says where it was added and by whom, never more than the data proves", () => {
  const facts = { clientId: "c", viewerId: "c", artisanId: "a", beforeId: "p1", afterId: "p2", messagePhotoIds: new Set(["p3"]) };
  assert.equal(photoOrigin({ id: "p1", owner_id: "a" }, facts), "Compte rendu : avant l’intervention, par l’artisan");
  assert.equal(photoOrigin({ id: "p2", owner_id: "a" }, facts), "Compte rendu : après l’intervention, par l’artisan");
  assert.equal(photoOrigin({ id: "p3", owner_id: "c" }, facts), "Conversation : ajoutée par vous");
  assert.equal(photoOrigin({ id: "p4", owner_id: "c" }, facts), "Votre demande : ajoutée par vous");
  assert.equal(photoOrigin({ id: "p5", owner_id: "a" }, facts), "Dossier : ajoutée par l’artisan");
  assert.equal(photoOrigin({ id: "p6" }, facts), "Dossier : photo jointe");
});

test("donnees.9 — dates are shown and typed in Martinique time whatever the device is set to", () => {
  const before = process.env.TZ;
  try {
    for (const zone of ["Europe/Paris", "America/Martinique", "Pacific/Auckland"]) {
      process.env.TZ = zone;
      assert.equal(fromMartiniqueInput("2026-12-28T09:00")?.toISOString(), "2026-12-28T13:00:00.000Z", zone);
      assert.equal(martiniqueInput("2026-12-28T13:00:00Z"), "2026-12-28T09:00", zone);
      assert.match(time("2026-12-28T13:00:00Z"), /^09:00$/);
      assert.match(dateTime("2026-12-29T02:30:00Z"), /28 déc\..*22:30/);
      assert.match(date("2026-12-29T02:30:00Z"), /^28 déc\. 2026$/);
      assert.match(date("2026-12-29"), /^29 déc\. 2026$/, "a plain date keeps its day");
    }
  } finally {
    if (before === undefined) delete process.env.TZ;
    else process.env.TZ = before;
  }
  for (const wrong of ["", "2026-12-28", "2026-02-31T09:00", "2026-12-28T25:00"]) assert.equal(fromMartiniqueInput(wrong), null, wrong);
  assert.equal(martiniqueInput("x"), "");
  // The three appointment forms share the module and name the time zone.
  for (const file of ["client", "artisan", "enterprise"]) {
    const src = readFileSync(`components/role/${file}-space.tsx`, "utf8");
    assert.match(src, /fromMartiniqueInput\(start/);
    assert.match(src, /label="Début du créneau \(heure de Martinique\)"/);
  }
});

test("p2.6 — payment on the platform is announced with its reserve while it is not available", () => {
  const onSite = { method: "on_site" } as Parameters<typeof bookingPaymentText>[0];
  assert.ok(bookingPaymentText(onSite, String, false, false).endsWith(ONLINE_PAYMENT_NOT_READY));
  assert.doesNotMatch(bookingPaymentText(onSite, String, false, false), /par carte/);
  for (const ready of [true, null]) assert.match(bookingPaymentText(onSite, String, false, ready), /par carte sur la plateforme ou en espèces si cette option est proposée/);
  assert.equal(bookingPaymentText(onSite, String, true, false), "Demande annulée : aucun paiement n’est dû.");
});

test("p6.9 — the warranty says when it opens and until when, from the server's answer only", () => {
  const at = (state: "not_completed" | "awaiting_payment" | "open" | "expired", open_until: string | null = null) => availabilityText({ state, open_until, requests_enabled: true }, (v) => `J(${v})`);
  assert.equal(availabilityText(null, String), null);
  assert.equal(at("awaiting_payment"), "La garantie s’ouvrira une fois le règlement confirmé.");
  assert.equal(at("open", "z"), "Vous pouvez demander la garantie jusqu’au J(z).");
  assert.match(at("expired", "z")!, /terminée le J\(z\)/);
});

test("p1.8, p2.14, p4.10, donnees.1 — accepting a quote and cancelling both ask first; cancelling follows the server's rule", () => {
  const src = readFileSync("components/role/client-space.tsx", "utf8");
  assert.match(src, /<ConfirmAction\s+key=\{quote\.id\}[\s\S]{0,120}message=\{`Accepter ce devis de \$\{money\(quote\.total_cents\)\} TTC \?/);
  assert.equal(src.match(/"accept_quote"/g)?.length, 1, "no other way to accept");
  assert.match(src, /\["requested", "assigned", "quoted"\]\.includes\(i\.status\) \|\| \(i\.status === "accepted" && travelStage === "planned"\)/);
  assert.match(src, /cancelLabel="Garder ma demande"/);
  const closed = renderToString(createElement(ConfirmAction, { label: "Annuler la demande", message: "?", confirmLabel: "Confirmer", onConfirm: async () => undefined }));
  assert.match(closed, /Annuler la demande/);
  assert.doesNotMatch(closed, /Confirmer/, "nothing to confirm before the first press");
});

test("donnees.9 — no screen shows a clock time in the time zone of the device", () => {
  const files = (readdirSync("components", { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f)).map((f) => `components/${f}`);
  const wrong: string[] = [];
  for (const file of files) {
    readFileSync(file, "utf8").split("\n").forEach((line, n) => {
      // A formatter that prints hours (or a whole date and time) must name the island's time zone.
      const clock = /toLocaleTimeString\(|new Date\([^)]*\)\.toLocaleString\("fr-FR"\)|(toLocaleString|DateTimeFormat)\("fr-FR", \{[^}]*(timeStyle|hour:)/.test(line);
      if (clock && !/timeZone/.test(line)) wrong.push(`${file}:${n + 1}`);
    });
  }
  assert.deepEqual(wrong, []);
});
