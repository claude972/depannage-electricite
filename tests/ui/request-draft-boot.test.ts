// Boot read of the public request draft (OFFLINE-DRAFT-001): canonical helper, strict category,
// 30 min TTL, malformed entries ignored but never deleted, storage refusal never crashes.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DRAFT_MEMORY_ONLY_NOTICE, DRAFT_SAVED_NOTICE, HANDOFF_KEY, accountDraftKey, clearAccountDraft, clearHandoff, draftNotice, dropStaleHandoff, getDraftStorage, readAccountDraft, readBootDraft, saveAccountDraft, saveHandoff, takeHandoff } from "../../components/app/request-draft-boot";
import { purgePrivateStorage } from "../../components/app/private-storage";
import type { BookingDraft } from "../../components/app/booking-draft";
import type { RequestValues } from "../../components/app/types";
import { PUBLIC_DRAFT_KEY, savePublicDraft } from "../../lib/shared/request-draft";

function memory(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
    map,
  };
}
const NOW = 1_800_000_000_000;
const values = { category: "panel", description: "Le disjoncteur saute souvent.", address: "2 rue Test", postal_code: "97200", city: "Fort-de-France", urgency: "scheduled" };

test("boot: a draft saved by the offline page (or the online form) is restored", () => {
  const s = memory();
  assert.equal(savePublicDraft(s, values, NOW - 60_000).ok, true);
  assert.deepEqual(readBootDraft(s, NOW), values);
});

test("boot: partial draft allowed (empty strings), site_id kept only when present", () => {
  const s = memory({ [PUBLIC_DRAFT_KEY]: JSON.stringify({ savedAt: NOW, values: { category: "outage" } }) });
  assert.deepEqual(readBootDraft(s, NOW), { category: "outage", description: "", address: "", postal_code: "", city: "", urgency: "scheduled" });
  const id = "123e4567-e89b-42d3-a456-426614174000";
  const t = memory({ [PUBLIC_DRAFT_KEY]: JSON.stringify({ savedAt: NOW, values: { ...values, site_id: id } }) });
  assert.equal(readBootDraft(t, NOW)?.site_id, id);
});

test("boot: expired, future, unknown category, extra key, garbage ⇒ null and the entry is NOT deleted", () => {
  const cases = [
    JSON.stringify({ savedAt: NOW - 30 * 60_000, values }),
    JSON.stringify({ savedAt: NOW + 60_000, values }),
    JSON.stringify({ savedAt: NOW, values: { ...values, category: "plumbing" } }),
    JSON.stringify({ savedAt: NOW, values, extra: 1 }),
    JSON.stringify({ savedAt: NOW, values: { ...values, photos: [] } }),
    "{not json",
    "null",
  ];
  for (const raw of cases) {
    const s = memory({ [PUBLIC_DRAFT_KEY]: raw });
    assert.equal(readBootDraft(s, NOW), null, raw);
    assert.equal(s.map.get(PUBLIC_DRAFT_KEY), raw, "never auto-deleted before validation");
  }
});

test("boot: no storage or storage throwing ⇒ null, no crash", () => {
  assert.equal(readBootDraft(null, NOW), null);
  assert.equal(readBootDraft({ getItem() { throw new Error("SecurityError"); } }, NOW), null);
});

test("courant-app boots and saves through the canonical helper only (no ad-hoc JSON parse)", () => {
  const src = readFileSync("components/courant-app.tsx", "utf8");
  assert.match(src, /readBootDraft\(/);
  assert.match(src, /savePublicDraft\(/);
  assert.doesNotMatch(src, /JSON\.parse\(sessionStorage\.getItem\(DRAFT_KEY\)/);
  assert.doesNotMatch(src, /sessionStorage\.setItem\(DRAFT_KEY/);
});

test("save: quota / refused storage ⇒ honest « page only » notice, never a false save; success ⇒ saved notice", () => {
  const quota = { setItem() { throw new DOMException("full", "QuotaExceededError"); } };
  const failed = savePublicDraft(quota, values, NOW);
  assert.deepEqual(failed, { ok: false, reason: "unavailable" });
  assert.equal(draftNotice(failed), DRAFT_MEMORY_ONLY_NOTICE);
  assert.doesNotMatch(DRAFT_MEMORY_ONLY_NOTICE, /conservé dans ce navigateur/);
  assert.equal(draftNotice(savePublicDraft(null, values, NOW)), DRAFT_MEMORY_ONLY_NOTICE, "no storage at all");
  assert.equal(draftNotice(savePublicDraft(memory(), values, NOW)), DRAFT_SAVED_NOTICE);
  const src = readFileSync("components/courant-app.tsx", "utf8");
  assert.match(src, /setPendingDraft\(values\);[\s\S]{0,400}setNotice\(draftNotice\(saved\)\)/, "in-memory draft kept, notice follows the real result");
});

test("storage getter itself throws (SecurityError) ⇒ boot returns null, save keeps memory with the honest notice", () => {
  const win = {} as { sessionStorage?: Storage };
  Object.defineProperty(win, "sessionStorage", { get() { throw new DOMException("blocked", "SecurityError"); } });
  assert.equal(getDraftStorage(win), null);
  assert.equal(readBootDraft(getDraftStorage(win), NOW), null);
  const saved = savePublicDraft(getDraftStorage(win), values, NOW);
  assert.equal(saved.ok, false);
  assert.equal(draftNotice(saved), DRAFT_MEMORY_ONLY_NOTICE);
  // Real global getter throwing: the default argument path never throws either.
  const g = globalThis as unknown as { window?: unknown };
  const had = Object.prototype.hasOwnProperty.call(g, "window");
  const previous = g.window;
  g.window = win;
  try {
    assert.equal(getDraftStorage(), null);
  } finally {
    if (had) g.window = previous;
    else delete g.window;
  }
  const src = readFileSync("components/courant-app.tsx", "utf8");
  assert.match(src, /readBootDraft\(getDraftStorage\(\)\)/);
  assert.match(src, /savePublicDraft\(getDraftStorage\(\), values\)/);
  assert.doesNotMatch(src, /typeof sessionStorage === "undefined" \? null : sessionStorage/, "no getter read outside a try");
});

const typed = values as RequestValues;
test("compte connecté : la saisie est relue par le même compte seulement, 30 minutes, et effacée à la déconnexion", () => {
  const s = memory();
  assert.equal(saveAccountDraft(s, "u1", typed, NOW), true);
  assert.deepEqual(readAccountDraft(s, "u1", NOW + 60_000), values);
  assert.equal(readAccountDraft(s, "u2", NOW), null, "another account never reads it");
  assert.equal(readAccountDraft(s, null, NOW), null);
  assert.equal(readBootDraft(s, NOW), null, "never taken for an anonymous draft");
  assert.equal(readAccountDraft(s, "u1", NOW + 30 * 60_000), null, "expired");
  assert.equal(saveAccountDraft(s, null, typed, NOW), false);
  // Enterprise form before a site is chosen: « site_id: undefined » must not stop the save.
  assert.equal(saveAccountDraft(s, "u1", { ...typed, description: "Sans site encore", site_id: undefined }, NOW), true);
  assert.deepEqual(readAccountDraft(s, "u1", NOW), { ...values, description: "Sans site encore" });
  assert.equal(saveAccountDraft(s, "u1", { ...typed, category: "inconnue" } as never, NOW), false, "an invalid request is still refused");
  saveAccountDraft(s, "u1", typed, NOW);
  const keys = [...s.map.keys(), "courant-ui-theme"];
  const removed = purgePrivateStorage({ length: keys.length, key: (i) => keys[i] ?? null, removeItem: s.removeItem });
  assert.deepEqual(removed, [accountDraftKey("u1")], "logout / identity change purge");
  saveAccountDraft(s, "u1", typed, NOW);
  clearAccountDraft(s, "u1");
  assert.equal(s.map.size, 0, "after the send or « Retour »");
  const refused = { getItem() { throw new Error("SecurityError"); }, setItem() { throw new Error("QuotaExceededError"); }, removeItem() { throw new Error("SecurityError"); } };
  assert.equal(saveAccountDraft(refused, "u1", typed, NOW), false);
  assert.equal(readAccountDraft(refused, "u1", NOW), null);
  clearAccountDraft(refused, "u1");
});

test("lien de confirmation ouvert dans un nouvel onglet : la demande est reprise une seule fois, par la même adresse e-mail", () => {
  const booking: BookingDraft = { slug: "prise", urgent: false, slot: "tomorrow", notes: "", contact: { civility: "", first_name: "Léa", last_name: "Martin", email: "lea@example.test", phone: "0696123456", company: false }, request_id: "11111111-1111-4111-8111-111111111111", photo_selected: true };
  const s = memory();
  assert.equal(saveHandoff(s, "Lea@example.test ", typed, booking, NOW), true);
  assert.equal(takeHandoff(s, "autre@example.test", NOW), null, "another account never takes it");
  assert.equal(takeHandoff(s, null, NOW), null);
  const taken = takeHandoff(s, "lea@example.test", NOW + 60_000);
  assert.deepEqual(taken?.draft, values);
  assert.equal(taken?.booking?.request_id, booking.request_id, "same idempotency key: the two tabs cannot create two dossiers");
  assert.equal(taken?.booking?.photo_selected, true, "the missing photo is announced before the send");
  assert.equal(takeHandoff(s, "lea@example.test", NOW), null, "once");
  saveHandoff(s, "lea@example.test", typed, null, NOW);
  assert.deepEqual(takeHandoff(s, "lea@example.test", NOW), { draft: values, booking: null });
  saveHandoff(s, "lea@example.test", typed, null, NOW);
  assert.equal(takeHandoff(s, "autre@example.test", NOW + 30 * 60_000), null);
  assert.equal(s.map.has(HANDOFF_KEY), false, "an expired copy is removed by anyone");
  s.setItem(HANDOFF_KEY, "{");
  assert.equal(takeHandoff(s, "lea@example.test", NOW), null);
  assert.equal(s.map.has(HANDOFF_KEY), false);
  saveHandoff(s, "lea@example.test", typed, null, NOW);
  clearHandoff(s);
  assert.equal(s.map.size, 0);
  // Account never confirmed: the address and the phone do not stay in the browser after 30 minutes.
  saveHandoff(s, "lea@example.test", typed, booking, NOW);
  dropStaleHandoff(s, NOW + 29 * 60_000);
  assert.equal(s.map.has(HANDOFF_KEY), true, "still usable: kept");
  dropStaleHandoff(s, NOW + 30 * 60_000);
  assert.equal(s.map.has(HANDOFF_KEY), false, "expired: erased at the next page load");
  s.setItem(HANDOFF_KEY, "{");
  dropStaleHandoff(s, NOW);
  assert.equal(s.map.size, 0, "unreadable: erased");
  dropStaleHandoff({ getItem() { throw new Error("SecurityError"); }, removeItem() {} }, NOW);
  dropStaleHandoff(null, NOW);
});

test("câblage : copie à la création du compte, reprise sur ?auth=confirmed, purge à la déconnexion, jamais d’envoi", () => {
  const app = readFileSync("components/courant-app.tsx", "utf8");
  assert.match(app, /if \(pendingDraft\) saveHandoff\(getSharedStorage\(\), values\.email, pendingDraft, booking\);/);
  // Taken (so erased from the browser) on every confirmed return; used only when this tab has no request.
  assert.match(app, /if \(initialUserId && back\?\.kind === "auth" && back\.state === "confirmed"\) \{[^\n]*\n[^\n]*\n?\s*const waiting = takeHandoff\(getSharedStorage\(\), auth\.user\?\.email\);\s*if \(waiting && !bootDraft\) \{/);
  assert.match(app, /const bootDraft = readBootDraft\(getDraftStorage\(\)\);\s*dropStaleHandoff\(getSharedStorage\(\)\);/);
  const clear = app.slice(app.indexOf("const clearSessionState"), app.indexOf("const navigate ="));
  assert.match(clear, /clearHandoff\(getSharedStorage\(\)\)/);
  assert.match(clear, /purgePrivateStorage\(sessionStorage\)/);
  assert.match(app, /auth\.signOut\(\{ scope: "local" \}\)/, "« Se déconnecter » closes this device only");
  const start = app.slice(app.indexOf("function startBooking"), app.indexOf("async function verifyCardHoldReturn"));
  assert.match(start, /clearAccountDraft\(storage, userId\.current\)/);
  const enterprise = readFileSync("components/role/enterprise-space.tsx", "utf8");
  assert.equal(enterprise.match(/onRecapDraft=\{(?:c\.)?session\.keepRequest\}/g)?.length, 2);
  assert.match(enterprise, /kept && \(!site \|\| kept\.site_id === site\.id\)/, "a request typed for one site never fills another");
});
