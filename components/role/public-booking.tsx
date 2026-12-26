"use client";
// Service booking wizard (FASTSPLIT-SERVICE-BOOKING-FLOW-001), opened in place on a service page.
// Five steps: urgency (or a wished slot: a wish, never a booked appointment), private contact
// details, intervention address, payment choice (on site, or a card authorisation that is NOT a
// charge), summary. Nothing is sent here: the last step stores the canonical public request draft +
// the booking extras (components/app/booking-draft.ts, payment included) in this tab, then opens the
// account entry (/#auth): an e-mail + password account, confirmed by the link sent by e-mail. The
// request is sent only after sign-in and an explicit confirmation. Contact details never enter the
// request description. The category comes from the service: never re-asked.
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { type AddressValue } from "../app/address-field";
import { BookingLocationField } from "../app/booking-location";
import type { BookingLocation } from "../../shared/booking-location";
import { BOOKING_DRAFT_KEY, BOOKING_TTL_MS, CIVILITIES, PAYMENT_LABEL, SLOTS, SLOT_LABEL, bookingDescription, contactErrors, newRequestId, parseBooking, readBooking, saveBooking, type BookingContact, type BookingDraft, type Civility, type PaymentChoice, type Slot } from "../app/booking-draft";
import { useBookingOptions, type OptionsApi, type OptionsState } from "./booking-options";
import { getDraftStorage } from "../app/request-draft-boot";
import { PUBLIC_DRAFT_KEY, parsePublicDraftValues, readPublicDraft, savePublicDraft } from "../../lib/shared/request-draft";
import { Field } from "../app/ui";
import { PHOTO_TYPES, validateUpload } from "../app/api";
import { PhotoPicker, PhotoThumb } from "../app/photo-picker";
import { CoverageNotice } from "../features/coverage/coverage-notice";
import { stagePublicBookingPhoto } from "../app/public-booking-photo";
import { REQUEST_DESCRIPTION_LABEL, REQUEST_PHOTO_LABEL } from "../../shared/request-details";
import type { ServiceEntry } from "./public-service-catalog";
import styles from "./public-booking.module.css";
import { EnterpriseBookingLink } from "./enterprise-booking-link";
import { useIndicativeText } from "../features/indicative-prices/indicative-range";
import { URGENCY_NOTICE } from "../../shared/commercial-facts";

// ---- State and pure rules ------------------------------------------------------------------------
export type BookingStep = 1 | 2 | 3 | 4 | 5;
export const LAST_STEP: BookingStep = 5;
export type BookingState = {
  step: BookingStep;
  urgent: boolean | null;
  slot: Slot | null;
  notes: string;
  contact: BookingContact;
  address: AddressValue;
  location?: BookingLocation;
  payment: PaymentChoice | null;
};
export const EMPTY_BOOKING: BookingState = {
  step: 1,
  urgent: null,
  slot: null,
  notes: "",
  contact: { civility: "", first_name: "", last_name: "", email: "", phone: "", company: false },
  address: { address: "", postal_code: "", city: "" },
  payment: null,
};
export const STEP_TITLES: Record<BookingStep, string> = { 1: "Urgence", 2: "Vos coordonnées", 3: "Adresse d’intervention", 4: "Paiement", 5: "Récapitulatif" };
export const STEP_ACTIONS: Record<BookingStep, string> = { 1: "Continuer", 2: "Continuer", 3: "Continuer", 4: "Continuer", 5: "Créer mon compte" };
/** Payment copy: honest, no « payé », no guarantee. */
export const STEP_ACTION = STEP_ACTIONS;
export const PAYMENT_COPY: Record<PaymentChoice, { title: string; text: string }> = {
  on_site: { title: "Après intervention, sur la plateforme", text: "Réglez après les travaux sur notre plateforme, par carte via votre suivi, un lien sécurisé ou un QR code. Aucun paiement direct à l’artisan." },
  card_hold: { title: "Empreinte bancaire", text: "Une autorisation sur votre carte, sans débit à la réservation. Seul le montant du devis accepté pourra être prélevé ensuite." },
};
export const CARD_UNAVAILABLE = "Bientôt disponible. En attendant, choisissez le paiement après intervention sur la plateforme.";
export const METHOD_UNAVAILABLE = "Ce mode de règlement n’est pas disponible pour le moment.";
export const OPTIONS_FAILED = "Options de paiement momentanément indisponibles, réessayez.";
/** Second action of the last step: sign in to an existing account; the saved request is kept. */
export const ACCOUNT_ACTION = "J’ai déjà un compte";
/** What happens after the last step, said before the visitor leaves the summary. */
export const ACCOUNT_NEXT =
  "Rien n’est encore envoyé. Votre demande est conservée dans cet onglet pendant 30 minutes. Créez votre compte avec votre adresse e-mail et un mot de passe, ouvrez le lien de confirmation reçu par e-mail, puis connectez-vous dans cet onglet : vous relirez la demande avant de confirmer son envoi.";
export type PaymentAvailability = Partial<Record<PaymentChoice, { available: boolean; reason?: string }>>;
/** Availability from the server options only: unknown / failed ⇒ nothing available. */
export function paymentAvailability(o: OptionsState): PaymentAvailability {
  if (o.status !== "ready") return {};
  const out: PaymentAvailability = {};
  for (const m of o.options.payment_methods) out[m.id] = { available: m.available, ...(m.reason ? { reason: m.reason } : {}) };
  return out;
}
const CIVILITY_LABEL: Record<Civility, string> = { mme: "Madame", m: "Monsieur", "": "Non précisé" };
export const SAVE_FAILED_MESSAGE =
  "Votre demande n’a pas pu être conservée dans ce navigateur (stockage local refusé ou plein). Rien n’a été envoyé. Vos réponses restent affichées : autorisez le stockage pour ce site ou réessayez.";

export const ROLLBACK_FAILED_MESSAGE =
  "Votre demande n’a pas pu être conservée dans ce navigateur et l’état précédent n’a pas pu être vérifié. Rien n’a été envoyé ; votre saisie reste sur cette page.";

type Errors = Partial<Record<string, string>>;
/** A corrected field loses its message at once; the others keep theirs until the next « Continuer ». */
export function errorsAfterEdit<T extends object>(errors: Errors, before: T, after: T): Errors {
  const next = { ...errors };
  for (const key of Object.keys(after) as (keyof T & string)[]) if (before[key] !== after[key]) delete next[key];
  return next;
}
export function urgencyErrors(s: Pick<BookingState, "urgent" | "slot">): Errors {
  if (s.urgent === null) return { urgent: "Indiquez si l’intervention est urgente." };
  if (s.urgent === false && !s.slot) return { slot: "Choisissez un créneau souhaité." };
  return {};
}
/** Same constraints as the request API (address 5+, postal code 5 digits, city 2+). */
export function addressErrors(a: AddressValue): Errors {
  const errors: Errors = {};
  if (a.address.trim().length < 5) errors.address = "Indiquez l’adresse (5 caractères minimum).";
  if (!/^\d{5}$/.test(a.postal_code.trim())) errors.postal_code = "Indiquez un code postal à 5 chiffres.";
  if (a.city.trim().length < 2) errors.city = "Indiquez la commune.";
  return errors;
}
export function paymentErrors(s: Pick<BookingState, "payment">, availability: PaymentAvailability = {}): Errors {
  if (!s.payment) return { payment: "Choisissez un mode de règlement." };
  const method = availability[s.payment];
  if (!method?.available) return { payment: method?.reason ?? (s.payment === "card_hold" ? CARD_UNAVAILABLE : METHOD_UNAVAILABLE) };
  return {};
}
export function stepErrors(s: BookingState, availability: PaymentAvailability = {}): Errors {
  if (s.step === 1) return urgencyErrors(s);
  if (s.step === 2) return contactErrors(s.contact);
  if (s.step === 3) return addressErrors(s.address);
  if (s.step === 4) return paymentErrors(s, availability);
  return {};
}
export function urgencyLabel(s: Pick<BookingState, "urgent" | "slot">): string {
  if (s.urgent === true) return "Urgent";
  if (s.urgent === false && s.slot) return `${SLOT_LABEL[s.slot]} (créneau souhaité)`;
  return "À préciser";
}
/** One « Continuer » press: validate the active step; advance (1→5) or report the finish. Pure. */
export function advanceBooking(s: BookingState, availability: PaymentAvailability = {}): { state: BookingState; errors: Errors; finish: boolean } {
  const errors = stepErrors(s, availability);
  if (Object.keys(errors).length) return { state: s, errors, finish: false };
  if (s.step < LAST_STEP) return { state: { ...s, step: (s.step + 1) as BookingStep }, errors: {}, finish: false };
  return { state: s, errors: {}, finish: true };
}
export function toBooking(service: Pick<ServiceEntry, "slug">, s: BookingState): BookingDraft {
  const urgent = s.urgent === true;
  return { ...(s.location ? { location: s.location } : {}), slug: service.slug, urgent, slot: urgent ? null : s.slot, notes: s.notes, contact: { ...s.contact, first_name: s.contact.first_name.trim(), last_name: s.contact.last_name.trim(), email: s.contact.email.trim(), phone: s.contact.phone.trim() }, ...(s.payment ? { payment: s.payment } : {}) };
}

export const BOOKING_PROGRESS_KEY = "courant-booking-progress";
type BookingProgress = { version: 1; savedAt: number; slug: string; state: BookingState };
/** Separate editable progress; never a submission, idempotency key or uploaded photo. */
export function readBookingProgress(raw: unknown, slug: string, now = Date.now()): BookingProgress | null {
  if (typeof raw !== "string" || raw.length > 16000) return null;
  try {
    const saved = JSON.parse(raw);
    const state = saved?.state;
    if (saved?.version !== 1 || saved.slug !== slug || !Number.isSafeInteger(saved.savedAt) || saved.savedAt > now + 30000 || now - saved.savedAt >= BOOKING_TTL_MS || !state || ![1, 2, 3, 4, 5].includes(state.step) || ![true, false, null].includes(state.urgent)) return null;
    if (state.payment !== null && state.payment !== "on_site" && state.payment !== "card_hold") return null;
    const address = state.address;
    if (!address || !["address", "postal_code", "city"].every(key => typeof address[key] === "string" && address[key].length <= 2000)) return null;
    // The canonical parser accepts unfinished text while enforcing types, bounds and location shape.
    const parsed = parseBooking({ slug, urgent: state.urgent === true, slot: state.slot, notes: state.notes, contact: state.contact, ...(state.location ? { location: state.location } : {}), ...(state.payment ? { payment: state.payment } : {}) });
    if (!parsed) return null;
    return { version: 1, savedAt: saved.savedAt, slug, state: { step: state.step, urgent: state.urgent, slot: parsed.slot, notes: parsed.notes, contact: parsed.contact, address: { address: address.address, postal_code: address.postal_code, city: address.city }, payment: parsed.payment ?? null, ...(parsed.location ? { location: parsed.location } : {}) } };
  } catch { return null; }
}
export function saveBookingProgress(storage: Pick<Storage, "setItem"> | null, slug: string, state: BookingState, now = Date.now()): boolean {
  if (!storage) return false;
  const raw = JSON.stringify({ version: 1, savedAt: now, slug, state });
  const checked = readBookingProgress(raw, slug, now);
  if (!checked) return false;
  try { storage.setItem(BOOKING_PROGRESS_KEY, JSON.stringify(checked)); return true; } catch { return false; }
}

/** Restore only a matching, unexpired canonical pair; never combine unrelated tab drafts. */
export function resumeBooking(storage: Pick<Storage, "getItem"> | null, service: Pick<ServiceEntry, "slug" | "category">, now = Date.now()): BookingState | null {
  if (!storage) return null;
  try {
    const progress = readBookingProgress(storage.getItem(BOOKING_PROGRESS_KEY), service.slug, now);
    const saved = readBooking(storage.getItem(BOOKING_DRAFT_KEY), now);
    if (progress && (!saved || saved.booking.slug !== service.slug || progress.savedAt > saved.savedAt)) return progress.state;
    const draft = readPublicDraft(storage.getItem(PUBLIC_DRAFT_KEY), now);
    if (!saved || !draft || saved.savedAt !== draft.savedAt || saved.booking.slug !== service.slug || draft.values.category !== service.category || draft.values.urgency !== (saved.booking.urgent ? "urgent" : "scheduled")) return null;
    const b = saved.booking;
    const state: BookingState = { step: 5, urgent: b.urgent, slot: b.slot, notes: b.notes, contact: b.contact, address: { address: draft.values.address, postal_code: draft.values.postal_code, city: draft.values.city }, ...(b.location ? { location: b.location } : {}), payment: b.payment ?? null };
    if (Object.keys(urgencyErrors(state)).length) state.step = 1;
    else if (Object.keys(contactErrors(state.contact)).length) state.step = 2;
    else if (Object.keys(addressErrors(state.address)).length) state.step = 3;
    else if (!state.payment) state.step = 4;
    return state;
  } catch { return null; }
}

/** Last step (BEFORE the account entry), all-or-nothing on the PAIR (public draft + booking extras): the two previous raw
 *  entries are read first; both new entries are written then proven by readback; on any failure
 *  the two previous raw values are restored (or removed when absent) and proven again. Navigation
 *  only when both new entries are proven; never a mixed pair announced as saved. */
export function finishBooking({ storage, service, state, photo, onSaved = () => {}, now = Date.now() }: {
  storage: Storage | null;
  service: Pick<ServiceEntry, "slug" | "title" | "category">;
  state: BookingState;
  photo?: File | null;
  /** Called once both entries are proven (the wizard then opens the account entry). */
  onSaved?: () => void;
  now?: number;
}): { ok: true } | { ok: false; message: string } {
  if (!storage) return { ok: false, message: SAVE_FAILED_MESSAGE };
  // Idempotency key: generated ONCE per tab draft; going back and finishing again keeps the key
  // already stored for this service (never a new key for the same request).
  let keptId: string | undefined;
  let unsent = true;
  try {
    const stored = readBooking(storage.getItem(BOOKING_DRAFT_KEY), now)?.booking;
    if (stored?.slug === service.slug && stored.request_id) {
      keptId = stored.request_id;
      unsent = stored.unsent === true;
    }
  } catch {
    keptId = undefined;
  }
  const booking = { ...toBooking(service, state), request_id: keptId ?? newRequestId(), ...(unsent ? { unsent: true as const } : {}), ...(photo ? { photo_selected: true as const } : {}) };
  const values = {
    category: service.category,
    description: bookingDescription(service.title, booking),
    address: state.address.address.trim(),
    postal_code: state.address.postal_code.trim(),
    city: state.address.city.trim(),
    urgency: booking.urgent ? ("urgent" as const) : ("scheduled" as const),
  };
  const expectedValues = parsePublicDraftValues(values);
  const expectedBooking = parseBooking(booking);
  if (!expectedValues || !expectedBooking) return { ok: false, message: SAVE_FAILED_MESSAGE };
  const keys = [PUBLIC_DRAFT_KEY, BOOKING_DRAFT_KEY] as const;
  let previous: (string | null)[];
  try {
    previous = keys.map((k) => storage.getItem(k));
  } catch {
    return { ok: false, message: SAVE_FAILED_MESSAGE }; // nothing written
  }
  const proven = () => {
    try {
      const draft = readPublicDraft(storage.getItem(PUBLIC_DRAFT_KEY), now);
      const stored = readBooking(storage.getItem(BOOKING_DRAFT_KEY), now);
      return !!draft && !!stored && JSON.stringify(draft.values) === JSON.stringify(expectedValues) && JSON.stringify(stored.booking) === JSON.stringify(expectedBooking);
    } catch {
      return false;
    }
  };
  let written = false;
  try {
    written = savePublicDraft(storage, values, now).ok && saveBooking(storage, booking, now) && proven();
  } catch {
    written = false;
  }
  if (written) {
    // Canonical pair has been proven; only now discard the editable progress.
    try { storage.removeItem(BOOKING_PROGRESS_KEY); } catch { /* expiry still bounds leftover progress */ }
    if (photo !== undefined) stagePublicBookingPhoto(booking.request_id, photo);
    onSaved();
    return { ok: true };
  }
  // Rollback to the exact previous pair, then prove it.
  let restored = true;
  keys.forEach((key, i) => {
    try {
      let current: string | null | undefined;
      try {
        current = storage.getItem(key);
      } catch {
        current = undefined; // unknown: restore anyway
      }
      if (current === previous[i]) return; // untouched entry: nothing to restore
      if (previous[i] === null) storage.removeItem(key);
      else storage.setItem(key, previous[i] as string);
    } catch {
      restored = false;
    }
  });
  try {
    restored = restored && keys.every((key, i) => storage.getItem(key) === previous[i]);
  } catch {
    restored = false;
  }
  return { ok: false, message: restored ? SAVE_FAILED_MESSAGE : ROLLBACK_FAILED_MESSAGE };
}

/** Where each end of the wizard leads: account creation, or sign-in to an existing account. */
export const ACCOUNT_HREF = { signup: "/#auth/signup", login: "/#auth" } as const;
/** End of the wizard: both drafts saved FIRST (atomic pair); then the account entry, which keeps
 *  the booking (creation by default, sign-in for an existing account). Nothing is navigated when
 *  the save fails. */
export function completeBooking({ storage, service, state, mode, go, now, photo }: { storage: Storage | null; service: Pick<ServiceEntry, "slug" | "title" | "category">; state: BookingState; mode: "signup" | "login"; go: (href: string) => void; now?: number; photo?: File | null }) {
  return finishBooking({ storage, service, state, now, photo, onSaved: () => go(ACCOUNT_HREF[mode]) });
}

// ---- Bottom bar (closed page: « Confirmer » ; wizard: the active step's real submit) -----------
export function BookingBar({ title, range, compact = false, children }: { title: string; range: string; compact?: boolean; children: ReactNode }) {
  // Always fixed and stable (never moved by focus/blur): a tap that blurs a field lands on it.
  // `compact` (closed service page): range + caption + button on one line, no title.
  return (
    <div className={compact ? `${styles.bar} ${styles.barCompact}` : styles.bar} data-booking-bar={compact ? "compact" : ""}>
      <div className={styles.barInner}>
        {compact ? (
          <div className={styles.barText}>
            <strong>{range}</strong>
            <span>Estimation indicative</span>
          </div>
        ) : (
          <div className={styles.barText}>
            <strong>{title}</strong>
            <span>Estimation indicative : {range}</span>
          </div>
        )}
        {children}
      </div>
    </div>
  );
}

// ---- Wizard ----------------------------------------------------------------------------------


export function BookingWizard({
  service,
  range,
  onClose,
  initial = EMPTY_BOOKING,
  go = (href: string) => window.location.assign(href),
  storage = () => getDraftStorage(),
  optionsApi,
  initialOptions,
}: {
  service: ServiceEntry;
  range: string;
  onClose: () => void;
  initial?: BookingState;
  go?: (href: string) => void;
  storage?: () => Storage | null;
  /** GET /api/bookings/options (payment methods offered by the server), loaded once. */
  optionsApi?: OptionsApi;
  /** Tests only. */
  initialOptions?: OptionsState;
}) {
  // PUB-02: the wizard shows the active version's range (public GET), never the static amount; the
  // final explicit confirmation (BookingConfirm) records the version actually reviewed. `range` is
  // kept only for compatibility.
  void range;
  const liveRange = useIndicativeText(service.category);
  const { options, retry: retryOptions } = useBookingOptions(optionsApi, initialOptions);
  const availability = paymentAvailability(options);
  const [state, setState] = useState<BookingState>(initial);
  const [errors, setErrors] = useState<Errors>({});
  const [failure, setFailure] = useState("");
  const [progressStored, setProgressStored] = useState(true);
  const progressStorage = useRef(storage);
  progressStorage.current = storage;
  useEffect(() => {
    setProgressStored(saveBookingProgress(progressStorage.current(), service.slug, state));
  }, [service.slug, state]);
  const [photo, setPhoto] = useState<File | null>(null);
  const [photoError, setPhotoError] = useState("");
  const [geolocation, setGeolocation] = useState<Geolocation | null>(null);
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    setGeolocation(typeof navigator !== "undefined" && navigator.geolocation ? navigator.geolocation : null);
  }, []);
  useEffect(() => {
    // Focus the step title (also when the wizard opens): keyboard and screen readers land on it.
    title.current?.focus({ preventScroll: true });
    title.current?.scrollIntoView({ block: "start", behavior: "auto" });
  }, [state.step]);

  const set = (patch: Partial<BookingState>) => setState((s) => ({ ...s, ...patch }));
  const setContact = (patch: Partial<BookingContact>) => {
    setErrors((e) => errorsAfterEdit(e, state.contact, { ...state.contact, ...patch }));
    setState((s) => ({ ...s, contact: { ...s.contact, ...patch } }));
  };
  const formId = `booking-step-${state.step}`;
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setFailure("");
    const step = advanceBooking(state, availability);
    setErrors(step.errors);
    if (!step.finish) {
      if (step.state !== state) setState(step.state);
      return;
    }
    finish("signup");
  };
  const finish = (mode: "signup" | "login") => {
    setFailure("");
    // A resumed draft must re-check today's server options before leaving the recap.
    const paymentIssue = paymentErrors(state, availability);
    if (Object.keys(paymentIssue).length) {
      setErrors(paymentIssue);
      set({ step: 4 });
      return;
    }
    const result = completeBooking({ storage: storage(), service, state, mode, go, photo });
    if (!result.ok) setFailure(result.message);
  };
  const back = () => {
    setErrors({});
    setFailure("");
    if (state.step === 1) onClose();
    else set({ step: (state.step - 1) as BookingStep });
  };

  return (
    <div className={styles.wizard} data-booking-wizard="" data-step={state.step}>
      <div className={styles.layout}>
        <aside className={styles.summary} aria-label="Votre demande" data-booking-summary="">
          <strong>{service.title}</strong>
          <span>Estimation indicative : {liveRange}</span>
          <span>Urgence : {urgencyLabel(state)}</span>
          {state.urgent === true && <span data-urgency-surcharge="">{URGENCY_NOTICE}</span>}
          {state.payment && <span>Règlement : {PAYMENT_COPY[state.payment].title}</span>}
        </aside>

        <div className={styles.panel}>
          <button type="button" className={styles.back} onClick={back}>
            <span aria-hidden="true">←</span> Retour
          </button>
          {!progressStored && <p role="status">Votre saisie reste affichée, mais ce navigateur ne permet pas de la conserver après un rechargement.</p>}
          <ol className={styles.steps} aria-label="Étapes">
            {([1, 2, 3, 4, 5] as BookingStep[]).map((n) => (
              <li key={n} aria-current={n === state.step ? "step" : undefined} data-done={n < state.step ? "true" : undefined}>
                <span className={styles.stepNumber} aria-hidden="true">{n}</span>
                <span className={styles.stepLabel}>{STEP_TITLES[n]}</span>
              </li>
            ))}
          </ol>
          <h2 ref={title} tabIndex={-1} className={styles.stepTitle}>
            {STEP_TITLES[state.step]}
          </h2>

          <form id={formId} className={styles.form} onSubmit={submit} noValidate>
            {state.step === 1 && (
              <>
                <fieldset className={styles.choices}>
                  <legend>Est-ce urgent ?</legend>
                  {([["Oui", true], ["Non", false]] as const).map(([label, value]) => (
                    <label key={label} className={styles.choice}>
                      <input type="radio" name="urgent" checked={state.urgent === value} onChange={() => set({ urgent: value, slot: value ? null : state.slot })} />
                      {label}
                    </label>
                  ))}
                  {errors.urgent && <small className={styles.error} role="alert">{errors.urgent}</small>}
                </fieldset>
                {state.urgent === false && (
                  <fieldset className={styles.choices} data-booking-slots="">
                    <legend>Quand souhaitez-vous l’intervention ?</legend>
                    {SLOTS.map((slot) => (
                      <label key={slot} className={styles.choice}>
                        <input type="radio" name="slot" checked={state.slot === slot} onChange={() => set({ slot })} />
                        {SLOT_LABEL[slot]}
                      </label>
                    ))}
                    <small className={styles.hint}>C’est un souhait transmis à l’artisan, pas un rendez-vous réservé : le rendez-vous est fixé ensuite avec lui.</small>
                    {errors.slot && <small className={styles.error} role="alert">{errors.slot}</small>}
                  </fieldset>
                )}
                <Field label={REQUEST_DESCRIPTION_LABEL} hint="Ce que vous constatez. N’indiquez ici ni nom, ni téléphone, ni e-mail.">
                  <textarea value={state.notes} maxLength={1500} rows={4} onChange={(e) => set({ notes: e.target.value })} />
                </Field>
                <PhotoPicker
                  label={photo ? "Remplacer la photo" : REQUEST_PHOTO_LABEL}
                  hint="JPEG, PNG ou WebP, 4 Mo maximum. La photo est envoyée dans le dossier privé après confirmation."
                  error={photoError || undefined}
                  onFiles={([file]) => {
                    const error = validateUpload(file, PHOTO_TYPES);
                    setPhotoError(error ?? "");
                    if (!error) setPhoto(file);
                  }}
                />
                {photo && <ul className="photo-list" aria-label="Photo sélectionnée" style={{ margin: 0 }}><li>
                  <PhotoThumb file={photo} />
                  <span>{photo.name}</span>
                  <button className="button secondary" type="button" onClick={() => { setPhoto(null); setPhotoError(""); }}>Retirer la photo</button>
                </li></ul>}
              </>
            )}

            {state.step === 2 && (
              <>
                <p className={styles.private}>Ces coordonnées restent privées : elles ne figurent pas dans la demande proposée aux artisans.</p>
                <fieldset className={styles.choices}>
                  <legend>Civilité</legend>
                  {CIVILITIES.map((c) => (
                    <label key={c || "none"} className={styles.choice}>
                      <input type="radio" name="civility" checked={state.contact.civility === c} onChange={() => setContact({ civility: c })} />
                      {CIVILITY_LABEL[c]}
                    </label>
                  ))}
                </fieldset>
                <div className={styles.grid}>
                  <Field label="Prénom" error={errors.first_name}>
                    <input autoComplete="given-name" maxLength={60} value={state.contact.first_name} onChange={(e) => setContact({ first_name: e.target.value })} />
                  </Field>
                  <Field label="Nom" error={errors.last_name}>
                    <input autoComplete="family-name" maxLength={60} value={state.contact.last_name} onChange={(e) => setContact({ last_name: e.target.value })} />
                  </Field>
                  <Field label="Adresse e-mail" hint="Elle servira à créer votre compte et à suivre la demande." error={errors.email}>
                    <input required type="email" autoComplete="email" inputMode="email" maxLength={254} value={state.contact.email} onChange={(e) => setContact({ email: e.target.value })} />
                  </Field>
                  <Field label="Téléphone" hint="Indicatif +596, +590 ou +33. Ex. 0696 12 34 56." error={errors.phone}>
                    <input required type="tel" autoComplete="tel" inputMode="tel" maxLength={30} value={state.contact.phone} onChange={(e) => setContact({ phone: e.target.value })} />
                  </Field>
                </div>
              </>
            )}

            {state.step === 3 && (
              <>
                <BookingLocationField
                  value={state.address}
                  location={state.location}
                  onChange={(next, location) => { setErrors((e) => errorsAfterEdit(e, state.address, next)); set({ address: next, location }); }}
                  errors={{ address: errors.address, postal_code: errors.postal_code, city: errors.city }}
                  geolocation={geolocation}
                />
                <CoverageNotice beforeSend postalCode={state.address.postal_code} />
              </>
            )}

            {state.step === 4 && (
              <fieldset className={styles.payments} data-booking-payment="">
                <legend>Comment souhaitez-vous régler ?</legend>
                {options.status === "loading" && <small className={styles.hint} role="status">Chargement des options de paiement…</small>}
                {options.status === "error" && (
                  <div className={styles.failure} role="alert" data-booking-options-error="">
                    {OPTIONS_FAILED}{" "}
                    <button type="button" className={styles.retry} onClick={retryOptions}>Réessayer</button>
                  </div>
                )}
                {(["on_site", "card_hold"] as const).map((choice) => {
                  const method = availability[choice];
                  const disabled = !method?.available;
                  const reason = options.status === "ready" ? method?.reason ?? (choice === "card_hold" ? CARD_UNAVAILABLE : METHOD_UNAVAILABLE) : "";
                  return (
                    <label key={choice} className={styles.payment} data-disabled={disabled ? "true" : undefined}>
                      <input type="radio" name="payment" value={choice} checked={state.payment === choice} disabled={disabled} onChange={() => set({ payment: choice })} />
                      <span>
                        <strong>{PAYMENT_COPY[choice].title}</strong>
                        <span>{PAYMENT_COPY[choice].text}</span>
                        {disabled && reason && <em className={styles.soon}>{reason}</em>}
                      </span>
                    </label>
                  );
                })}
                {errors.payment && <small className={styles.error} role="alert">{errors.payment}</small>}
              </fieldset>
            )}

            {state.step === 5 && (
              <>
                <dl className={styles.recap} data-booking-recap="">
                  <div><dt>Prestation</dt><dd>{service.title}</dd></div>
                  <div><dt>Estimation indicative</dt><dd data-indicative-range={service.category}>{liveRange}</dd></div>
                  <div><dt>Urgence</dt><dd>{urgencyLabel(state)}{state.urgent === true && <><br /><small data-urgency-surcharge="">{URGENCY_NOTICE}</small></>}</dd></div>
                  <div><dt>Adresse d’intervention</dt><dd>{state.address.address}<br />{state.address.postal_code} {state.address.city}{state.location?.access_details && <><br />{state.location.access_details}</>}<CoverageNotice beforeSend postalCode={state.address.postal_code} /></dd></div>
                  <div><dt>Vos coordonnées (privées)</dt><dd>{[CIVILITY_LABEL[state.contact.civility] === "Non précisé" ? "" : CIVILITY_LABEL[state.contact.civility], state.contact.first_name, state.contact.last_name].filter(Boolean).join(" ")}<br />{state.contact.email} · {state.contact.phone}</dd></div>
                  <div><dt>Règlement</dt><dd>{state.payment ? PAYMENT_LABEL[state.payment] : "À préciser"}</dd></div>
                  {state.notes.trim() && <div><dt>Précisions</dt><dd>{state.notes}</dd></div>}
                  {photo && <div><dt>Photo</dt><dd>{photo.name}</dd></div>}
                </dl>
                <p className={styles.next} role="note" data-booking-next="">{ACCOUNT_NEXT}</p>
              </>
            )}
            {failure && <p className={styles.failure} role="alert">{failure}</p>}
            {/* One visible primary action: inline on desktop, fixed on mobile. Both submit the same form. */}
            <div className={styles.inlineActions}>
              <button type="submit" className={styles.inlineSubmit} data-booking-inline-submit={state.step}>
                {STEP_ACTION[state.step]}
              </button>
              {state.step === 5 && (
                <button type="button" className={styles.secondary} onClick={() => finish("login")} data-booking-account="">
                  {ACCOUNT_ACTION}
                </button>
              )}
            </div>
          </form>
          {state.step === 1 && <div className={styles.private}><EnterpriseBookingLink /></div>}
        </div>
      </div>

      <BookingBar title={service.title} range={liveRange}>
        <button type="submit" form={formId} className={styles.barButton} data-booking-submit={state.step}>
          {STEP_ACTION[state.step]}
        </button>
      </BookingBar>
    </div>
  );
}
