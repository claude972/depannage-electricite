// Boot read of the public request draft (OFFLINE-DRAFT-001). One canonical format, shared with the
// static offline page: lib/shared/request-draft.ts. A malformed, foreign or expired (30 min) entry
// is ignored — never deleted here: only an explicit user action or a successful submission clears it.
import { PUBLIC_DRAFT_KEY, parsePublicDraftValues, readPublicDraft, type PublicDraftValues } from "../../lib/shared/request-draft";
import { readBooking, type BookingDraft } from "./booking-draft";
import type { RequestValues } from "./types";

/** window.sessionStorage itself may throw (SecurityError: blocked storage, sandboxed frame): the
 *  GETTER is read inside the try, never outside. null ⇒ no storage, in-memory only. */
export function getDraftStorage(win: { sessionStorage?: Storage } | undefined = typeof window === "undefined" ? undefined : window): Storage | null {
  try {
    return win?.sessionStorage ?? null;
  } catch {
    return null;
  }
}

export function readBootDraft(storage: Pick<Storage, "getItem"> | null | undefined, now = Date.now()): RequestValues | null {
  let raw: string | null;
  try {
    raw = storage ? storage.getItem(PUBLIC_DRAFT_KEY) : null;
  } catch {
    return null; // storage refused (private mode, policy): no draft, no crash
  }
  const draft = readPublicDraft(raw, now);
  return draft ? toRequestValues(draft.values) : null;
}
function toRequestValues({ site_id, ...rest }: PublicDraftValues): RequestValues {
  return site_id ? { ...rest, site_id } : rest;
}

// ---- Signed-in request being typed ----------------------------------------------------------------
// Same format and same 30 min as the public draft, in this tab, under a key bound to the account:
// another account never reads it. The « courant-private- » prefix makes the logout / identity-change
// purge (private-storage.ts) remove it.
export const accountDraftKey = (userId: string) => `courant-private-request-draft:${userId}`;
/** The strict draft format refuses a key that is present but undefined (a site not chosen yet in the
 *  enterprise form): such keys are left out, exactly as the stored JSON would drop them. */
const storable = (input: RequestValues) => parsePublicDraftValues(Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)));
export function saveAccountDraft(storage: Pick<Storage, "setItem"> | null | undefined, userId: string | null, input: RequestValues, now = Date.now()): boolean {
  const values = storable(input);
  if (!storage || !userId || !values) return false;
  try {
    storage.setItem(accountDraftKey(userId), JSON.stringify({ savedAt: now, values }));
    return true;
  } catch {
    return false; // quota, private mode: the form keeps its values on the page
  }
}
export function readAccountDraft(storage: Pick<Storage, "getItem"> | null | undefined, userId: string | null, now = Date.now()): RequestValues | null {
  if (!storage || !userId) return null;
  try {
    const draft = readPublicDraft(storage.getItem(accountDraftKey(userId)), now);
    return draft ? toRequestValues(draft.values) : null;
  } catch {
    return null;
  }
}
export function clearAccountDraft(storage: Pick<Storage, "removeItem"> | null | undefined, userId: string | null): void {
  try {
    if (userId) storage?.removeItem(accountDraftKey(userId));
  } catch {
    /* nothing to clear */
  }
}

// ---- Request waiting for the account confirmation, shared between the tabs of this browser ----------
// The confirmation e-mail opens in a NEW tab, which cannot read the first tab's storage. When the
// account is created, the request (never the photo) is copied here for 30 min with the account
// address; only a session of that same address takes it, once. Any logout / identity change drops it.
export const HANDOFF_KEY = "courant-private-request-handoff";
export function getSharedStorage(win: { localStorage?: Storage } | undefined = typeof window === "undefined" ? undefined : window): Storage | null {
  try {
    return win?.localStorage ?? null;
  } catch {
    return null;
  }
}
const sameEmail = (a: unknown, b: string) => typeof a === "string" && !!a.trim() && a.trim().toLowerCase() === b.trim().toLowerCase();
export function saveHandoff(storage: Pick<Storage, "setItem"> | null | undefined, email: string, input: RequestValues, booking: BookingDraft | null, now = Date.now()): boolean {
  const values = storable(input);
  if (!storage || !values || !email.trim()) return false;
  try {
    storage.setItem(HANDOFF_KEY, JSON.stringify({ email: email.trim(), savedAt: now, values, booking }));
    return true;
  } catch {
    return false;
  }
}
function parseHandoff(raw: string, now: number) {
  let saved: { email?: unknown; savedAt?: unknown; values?: unknown; booking?: unknown } | null = null;
  try {
    saved = JSON.parse(raw);
  } catch {}
  return { saved, draft: readPublicDraft(JSON.stringify({ savedAt: saved?.savedAt, values: saved?.values }), now) };
}
export function takeHandoff(storage: Pick<Storage, "getItem" | "removeItem"> | null | undefined, email: string | null | undefined, now = Date.now()): { draft: RequestValues; booking: BookingDraft | null } | null {
  try {
    const raw = storage?.getItem(HANDOFF_KEY);
    if (!raw) return null;
    const { saved, draft } = parseHandoff(raw, now);
    // Another account's request is left for its owner until it expires.
    if (draft && !sameEmail(saved?.email, email ?? "")) return null;
    storage?.removeItem(HANDOFF_KEY);
    if (!draft) return null;
    const booking = readBooking(JSON.stringify({ savedAt: saved?.savedAt, booking: saved?.booking }), now);
    return { draft: toRequestValues(draft.values), booking: booking?.booking ?? null };
  } catch {
    return null;
  }
}
/** Every page load: a copy that can no longer be taken (30 min passed, unreadable) is erased, so an
 *  address and a phone number never stay in this browser after an account that was not confirmed. */
export function dropStaleHandoff(storage: Pick<Storage, "getItem" | "removeItem"> | null | undefined, now = Date.now()): void {
  try {
    const raw = storage?.getItem(HANDOFF_KEY);
    if (raw && !parseHandoff(raw, now).draft) storage?.removeItem(HANDOFF_KEY);
  } catch {
    /* storage refused: nothing to erase */
  }
}
export function clearHandoff(storage: Pick<Storage, "removeItem"> | null | undefined): void {
  try {
    storage?.removeItem(HANDOFF_KEY);
  } catch {
    /* nothing to clear */
  }
}

/** Honest notice after « save draft »: never claims a browser save that did not happen. */
export const DRAFT_SAVED_NOTICE =
  "Votre brouillon est conservé dans ce navigateur. Connectez-vous ou créez votre compte pour enregistrer cette demande.";
export const DRAFT_MEMORY_ONLY_NOTICE =
  "Votre saisie est gardée sur cette page uniquement : le navigateur refuse l’enregistrement local. Ne fermez pas cet onglet, connectez-vous ou créez votre compte pour envoyer cette demande.";
export function draftNotice(result: { ok: boolean }): string {
  return result.ok ? DRAFT_SAVED_NOTICE : DRAFT_MEMORY_ONLY_NOTICE;
}
