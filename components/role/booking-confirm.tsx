"use client";
// Final explicit confirmation of the service booking flow, AFTER identification (FASTSPLIT-SERVICE-
// BOOKING-FLOW-001 + guest checkout contract). Nothing is created on login: the user reviews and
// clicks « Envoyer ma demande » ⇒ ONE idempotent POST /api/bookings (contact in the booking body,
// never in the description; never the legacy /api/interventions). A double click is refused; any
// failure keeps the draft and the booking; the component is remounted on identity change.
import { URGENCY_NOTICE } from "../../shared/commercial-facts";
import { useEffect, useRef, useState } from "react";
import { PAYMENT_LABEL, SLOT_LABEL, contactErrors, type BookingDraft, type PaymentChoice } from "../app/booking-draft";
import { category, money } from "../app/format";
import { ONLINE_PAYMENT_NOT_READY } from "../app/booking-status";
import { useOnlinePaymentReady } from "../app/platform-pay";
import type { RequestValues } from "../app/types";
import { EnterpriseBookingLink } from "./enterprise-booking-link";
import { serviceBySlug } from "./public-service-catalog";
import { RequestProgress } from "../app/request-progress";
import { Field } from "../app/ui";
import { CoverageNotice } from "../features/coverage/coverage-notice";
import { ReservedEstimate, ReviewEstimate } from "../features/indicative-prices/indicative-range";
import { REVIEW_COPY, REVIEW_SCOPES } from "../features/indicative-prices/model";
import { PHOTO_TYPES, validateUpload } from "../app/api";
import { PhotoPicker, PhotoThumb } from "../app/photo-picker";
import { signedSlug } from "../app/signed-booking";

const CONTACT_KEYS = ["first_name", "last_name", "email", "phone"] as const;
const CONTACT_FIELD: Record<(typeof CONTACT_KEYS)[number], { label: string; type: "text" | "email" | "tel"; max: number; autoComplete: string; inputMode?: "email" | "tel" }> = {
  first_name: { label: "Prénom", type: "text", max: 60, autoComplete: "given-name" },
  last_name: { label: "Nom", type: "text", max: 60, autoComplete: "family-name" },
  email: { label: "Adresse e-mail", type: "email", max: 254, autoComplete: "email", inputMode: "email" },
  phone: { label: "Téléphone", type: "tel", max: 30, autoComplete: "tel", inputMode: "tel" },
};

/** Keeps the focused title clear of the sticky header when scrolled into view. */
const TITLE_STYLE = { scrollMarginTop: 88 } as const;

export function BookingConfirm({
  draft,
  booking,
  busy,
  profileId,
  confirmBooking,
  onEdit,
  onContactChange,
  onPaymentChange,
  cardAvailable = false,
  verifyCardHold,
  cancelCardHold,
  photos = [],
  lostPhotos = 0,
  onPhotosChange,
  demo = false,
  uncertain = false,
}: {
  draft: RequestValues;
  booking: BookingDraft;
  busy: boolean;
  profileId: string;
  /** POST /api/bookings (idempotent; contact travels in the booking body, never the description). */
  confirmBooking(): Promise<boolean>;
  /** « Modifier la demande »: regular form prefilled; its submit only replaces the kept draft. */
  onEdit(): void;
  /** Saves edited private contact details in the kept booking (nothing is sent). */
  onContactChange(contact: BookingDraft["contact"]): void;
  /** Guest checkout: switch the payment choice (e.g. card hold not available yet ⇒ on site). */
  onPaymentChange?(payment: PaymentChoice): void;
  /** Card authorisation flow available (server checkout API qualified). Default false: honest refusal. */
  cardAvailable?: boolean;
  /** Card hold already started with this key (reply lost / back from the bank): server finalize. */
  verifyCardHold?(requestId: string): Promise<boolean>;
  /** Cancels the card-hold attempt on the server; the mode/key only change after « cancelled ». */
  cancelCardHold?(): Promise<boolean>;
  /** Photos still in memory for this request, sent after the confirmation. */
  photos?: File[];
  /** Photos chosen earlier but lost by a reload: said BEFORE the send, never only after it. */
  lostPhotos?: number;
  onPhotosChange?(photos: File[]): void;
  /** Demo: local estimate only, zero price reads. */
  demo?: boolean;
  /** An earlier send got no usable answer: the request may already be recorded. */
  uncertain?: boolean;
}) {
  const [sending, setSending] = useState(false);
  const onlineReady = useOnlinePaymentReady(!demo && booking.payment === "on_site");
  const [problem, setProblem] = useState("");
  const [paymentProblem, setPaymentProblem] = useState("");
  const paymentOptions = useRef<HTMLDivElement>(null);
  const [editingContact, setEditingContact] = useState(false);
  const [contactDraft, setContactDraft] = useState(booking.contact);
  // The demonstration has no account and sends nothing: its contact needs no e-mail address.
  const contactRule = { emailRequired: !demo };
  const contactProblems = contactErrors(contactDraft, contactRule);
  const [chosenPhotos, setChosenPhotos] = useState(photos);
  const [photoProblem, setPhotoProblem] = useState("");
  const changePhotos = (next: File[]) => {
    setChosenPhotos(next);
    onPhotosChange?.(next);
  };
  const addPhotos = (files: File[]) => {
    const next = [...chosenPhotos];
    let refused = "";
    for (const file of files) {
      const invalid = validateUpload(file, PHOTO_TYPES);
      if (invalid) refused = `${file.name} : ${invalid}`;
      else if (next.length >= 6) refused = "Six photos au maximum.";
      else next.push(file);
    }
    setPhotoProblem(refused);
    if (next.length > chosenPhotos.length) changePhotos(next);
  };
  // This screen replaces the request form: keyboard and screen readers must land on its title.
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    title.current?.focus({ preventScroll: true });
    title.current?.scrollIntoView?.({ block: "start" });
  }, []);
  const inFlight = useRef(false);
  const alive = useRef(true);
  const identity = useRef(profileId);
  identity.current = profileId;
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const service = serviceBySlug(booking.slug);
  const c = category(draft.category);
  const wish = draft.urgency === "urgent" ? "Demande urgente" : booking.slot ? SLOT_LABEL[booking.slot] : "Intervention à planifier";
  const contact = booking.contact;

  async function send() {
    if (inFlight.current || busy) return; // one POST only
    if (booking.payment === "card_hold" && !cardAvailable) {
      // Never a fake card form or a request presented as covered by an authorisation.
      setProblem("L’empreinte bancaire n’est pas encore disponible. Choisissez le paiement après intervention sur la plateforme pour envoyer votre demande ; rien n’a été envoyé.");
      return;
    }
    inFlight.current = true;
    setSending(true);
    try {
      if (!booking.payment) {
        setPaymentProblem("Choisissez un mode de paiement avant d’envoyer ; rien n’a été envoyé.");
        paymentOptions.current?.querySelector("button")?.focus();
        return;
      }
      if (Object.keys(contactErrors(contact, contactRule)).length) {
        setProblem("Vos coordonnées sont incomplètes : nom, adresse e-mail et téléphone (+596, +590 ou +33) sont nécessaires. Complétez-les avant d’envoyer ; rien n’a été envoyé.");
        setContactDraft(contact);
        setEditingContact(true);
        return;
      }
      setProblem("");
      await confirmBooking(); // draft + booking consumed only on 201 « confirmed »
    } finally {
      inFlight.current = false;
      if (alive.current) setSending(false);
    }
  }

  if (booking.contact.company) {
    return (
      <section className="panel" aria-labelledby="booking-confirm-title">
        <h1 id="booking-confirm-title" ref={title} tabIndex={-1} style={TITLE_STYLE}>Votre demande pour une entreprise</h1>
        <p>Ce brouillon a été préparé depuis le parcours particulier. Créez le dossier depuis votre espace entreprise pour le rattacher au bon site.</p>
        <EnterpriseBookingLink />
      </section>
    );
  }

  return (
    <section className="panel" aria-labelledby="booking-confirm-title" data-booking-confirm="">
      {/* Same names as the form just completed; a service page has its own steps, then the account. */}
      <RequestProgress step={3} labels={[...(booking.slug === signedSlug(draft.category) ? ["Le problème", "Le lieu et le besoin"] : ["Votre demande", "Votre compte"]), "Règlement et confirmation"]} />
      <h1 id="booking-confirm-title" ref={title} tabIndex={-1} style={TITLE_STYLE}>Confirmez l’envoi de votre demande</h1>
      {uncertain && !sending && !busy ? (
        <p className="alert warning" role="status" data-booking-uncertain="">Votre demande a peut-être été enregistrée : vérifiez « Mes demandes » avant de la renvoyer. Si elle y figure déjà, ne la renvoyez pas.</p>
      ) : (
        <p>{sending ? "" : "Rien n’a encore été envoyé. "}Vérifiez votre demande : elle sera transmise aux artisans disponibles après votre confirmation.</p>
      )}
      {!demo && booking.estimate_review_required && (
        <p className="alert" role="alert" data-estimate-review-required="">{REVIEW_COPY.conflict}</p>
      )}
      <dl className="recap-list">
        <div>
          <dt>Prestation</dt>
          <dd>{service?.title ?? c.label}</dd>
        </div>
        <div>
          <dt>Estimation indicative</dt>
          <dd>
            {/* PUB-02: demo = local range (zero calls); live = the version RENDERED here (recorded for
                the submit), or the version already stored with this request — never the static amount. */}
            {demo ? (
              <>{money(c.min)} – {money(c.max)}</>
            ) : booking.request_id && booking.reviewed_estimate_version !== undefined && booking.reviewed_estimate_range && !booking.estimate_review_required ? (
              // Amounts confirmed with THIS request (its version), never a later tariff.
              <strong data-reserved-estimate={booking.reviewed_estimate_version}>
                {money(booking.reviewed_estimate_range.min_cents)} – {money(booking.reviewed_estimate_range.max_cents)}
              </strong>
            ) : booking.request_id && booking.reviewed_estimate_version !== undefined && !booking.estimate_review_required ? (
              <ReservedEstimate category={draft.category} version={booking.reviewed_estimate_version} />
            ) : (
              <ReviewEstimate category={draft.category} scope={REVIEW_SCOPES.bookingConfirm} />
            )}{" "}
            <small>(fourchette, pas un prix garanti)</small>
            {draft.urgency === "urgent" && <small data-urgency-surcharge=""> {URGENCY_NOTICE}</small>}
          </dd>
        </div>
        <div>
          <dt>Délai souhaité</dt>
          <dd>{wish} <small>(souhait, pas un rendez-vous réservé)</small></dd>
        </div>
        {!booking.payment && onPaymentChange && (
          <div>
            <dt>Paiement</dt>
            <dd data-booking-payment="">
              <div ref={paymentOptions} className="booking-payment-options" role="group" aria-label="Mode de règlement" aria-describedby={paymentProblem ? "booking-payment-error" : undefined}>
                <span>Choisissez votre mode de règlement :</span>
                <br />
                <button type="button" className="button outline booking-payment-option" aria-pressed={false} disabled={sending || busy} onClick={() => { onPaymentChange("on_site"); setProblem(""); setPaymentProblem(""); }} data-booking-choose="on_site">
                  {PAYMENT_LABEL.on_site}
                </button>
                <br />
                {cardAvailable ? (
                  <button type="button" className="button outline booking-payment-option" aria-pressed={false} disabled={sending || busy} onClick={() => { onPaymentChange("card_hold"); setProblem(""); setPaymentProblem(""); }} data-booking-choose="card_hold">
                    {PAYMENT_LABEL.card_hold}
                  </button>
                ) : (
                  <small data-booking-choose="card_hold_unavailable">{PAYMENT_LABEL.card_hold} : {demo ? "indisponible en démonstration ; aucune empreinte bancaire n’est créée." : "pas encore disponible sur ce service."}</small>
                )}
                {paymentProblem && <p id="booking-payment-error" className="field-error" role="alert">{paymentProblem}</p>}
              </div>
            </dd>
          </div>
        )}
        {booking.payment && (
          <div>
            <dt>Paiement</dt>
            <dd data-booking-payment={booking.payment}>
              {PAYMENT_LABEL[booking.payment]}
              <br />
              <small>
                {booking.payment === "on_site"
                  ? onlineReady === false
                    ? `Rien n’est payé à l’envoi de la demande. ${ONLINE_PAYMENT_NOT_READY}`
                    : "Rien n’est payé à l’envoi de la demande. Après les travaux, vous réglez le montant du devis accepté par carte sur la plateforme ou en espèces si cette option est proposée. Confirmez tout règlement en espèces dans votre dossier."
                  : "Une empreinte n’est pas un débit ; seul le montant du devis accepté peut être prélevé."}
              </small>
              {booking.payment === "card_hold" && booking.request_id && (verifyCardHold || cancelCardHold) && (
                <span className="booking-card-actions" data-booking-card-actions="">
                  <br />
                  {verifyCardHold && (
                    <button type="button" className="text-button" disabled={sending || busy} onClick={() => void verifyCardHold(booking.request_id as string)}>
                      Vérifier mon empreinte
                    </button>
                  )}{" "}
                  {cancelCardHold && (
                    <button type="button" className="text-button" disabled={sending || busy} onClick={() => void cancelCardHold()}>
                      Annuler la demande d’empreinte bancaire
                    </button>
                  )}
                </span>
              )}
              {!booking.request_id && onPaymentChange && cardAvailable && (
                <>
                  <br />
                  <button type="button" className="text-button" disabled={sending || busy} onClick={() => { onPaymentChange(booking.payment === "on_site" ? "card_hold" : "on_site"); setProblem(""); }} data-booking-switch="">
                    {booking.payment === "on_site" ? `Choisir plutôt : ${PAYMENT_LABEL.card_hold}` : `Choisir plutôt : ${PAYMENT_LABEL.on_site}`}
                  </button>
                </>
              )}
              {booking.payment === "card_hold" && !booking.request_id && !cardAvailable && onPaymentChange && (
                <>
                  <br />
                  <button type="button" className="text-button" disabled={sending || busy} onClick={() => { onPaymentChange("on_site"); setProblem(""); }}>
                    Choisir le paiement après intervention sur la plateforme
                  </button>
                </>
              )}
            </dd>
          </div>
        )}
        <div>
          <dt>Adresse d’intervention</dt>
          <dd>
            {draft.address}, {draft.postal_code} {draft.city}
            {!demo && <CoverageNotice beforeSend postalCode={draft.postal_code} />}
          </dd>
        </div>
        <div>
          <dt>Description transmise aux artisans</dt>
          <dd style={{ whiteSpace: "pre-line" }}>{draft.description.trim() || "Aucune description ajoutée."}</dd>
        </div>
        <div>
          <dt>Photo</dt>
          <dd data-booking-photo={chosenPhotos.length ? "kept" : lostPhotos > 0 ? "lost" : "none"}>
            {chosenPhotos.length > 0 ? (
              <ul className="photo-list" aria-label="Photos jointes">
                {chosenPhotos.map((file, index) => (
                  <li key={`${index}-${file.name}-${file.size}`}>
                    <PhotoThumb file={file} />
                    <span>{file.name}</span>
                    {onPhotosChange && (
                      <button type="button" className="text-button" disabled={sending || busy} aria-label={`Retirer ${file.name}`} onClick={() => { setPhotoProblem(""); changePhotos(chosenPhotos.filter((_, i) => i !== index)); }}>
                        Retirer
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            ) : lostPhotos > 0 ? (
              <p className="alert warning" role="status">
                {lostPhotos > 1
                  ? "Vos photos n’ont pas pu être conservées (page rechargée ou lien ouvert dans un autre onglet). Ajoutez-les à nouveau avant d’envoyer, ou envoyez votre demande sans photo."
                  : "Votre photo n’a pas pu être conservée (page rechargée ou lien ouvert dans un autre onglet). Ajoutez-la à nouveau avant d’envoyer, ou envoyez votre demande sans photo."}
              </p>
            ) : (
              <p>Aucune photo jointe.</p>
            )}
            {onPhotosChange && chosenPhotos.length < 6 && (
              <PhotoPicker
                label={chosenPhotos.length ? "Ajouter une autre photo" : "Ajouter une photo"}
                hint={demo ? "La démonstration n’envoie aucun fichier." : "JPEG, PNG ou WebP, 4 Mo maximum par photo. Envoyée dans votre dossier privé après la confirmation."}
                error={photoProblem || undefined}
                multiple
                disabled={sending || busy}
                onFiles={addPhotos}
              />
            )}
          </dd>
        </div>
        <div>
          <dt>Vos coordonnées (privées)</dt>
          <dd>
            {editingContact ? (
              <div className="booking-contact-edit" data-booking-contact-edit="">
                {/* CLI-05: Field keeps the label stable; the error is linked by aria-describedby. */}
                {(demo ? CONTACT_KEYS.filter((key) => key !== "email") : CONTACT_KEYS).map((key) => (
                  <Field
                    key={key}
                    label={CONTACT_FIELD[key].label}
                    error={contactProblems[key] || undefined}
                  >
                    <input
                      value={contactDraft[key]}
                      type={CONTACT_FIELD[key].type}
                      maxLength={CONTACT_FIELD[key].max}
                      autoComplete={CONTACT_FIELD[key].autoComplete}
                      inputMode={CONTACT_FIELD[key].inputMode}
                      onChange={(e) => setContactDraft({ ...contactDraft, [key]: e.target.value })}
                    />
                  </Field>
                ))}
                <button
                  type="button"
                  className="button outline"
                  disabled={Object.keys(contactProblems).length > 0}
                  onClick={() => {
                    onContactChange(contactDraft);
                    setEditingContact(false);
                    setProblem("");
                  }}
                >
                  Enregistrer mes coordonnées
                </button>
              </div>
            ) : (
              <>
                {[contact.first_name, contact.last_name].filter(Boolean).join(" ")}
                {contact.email ? <><br />{contact.email}</> : null}
                {contact.phone ? <><br />{contact.phone}</> : null}{" "}
                <button type="button" className="text-button booking-contact-edit" disabled={sending || busy} onClick={() => setEditingContact(true)}>
                  Modifier mes coordonnées
                </button>
              </>
            )}
            <br />
            <small>Transmises avec votre demande, jamais dans la description visible des artisans.</small>
          </dd>
        </div>
      </dl>
      {(problem || (!onPaymentChange && paymentProblem)) && (
        <p className="field-error" role="alert">
          {problem || paymentProblem}
        </p>
      )}
      <div className="form-actions">
        <button type="button" className="button outline" disabled={sending || busy} onClick={onEdit}>
          Modifier la demande
        </button>
        <button type="button" className="button primary" disabled={sending || busy || editingContact} onClick={() => void send()} data-booking-send="">
          {sending ? "Envoi…" : "Envoyer ma demande"}
        </button>
      </div>
    </section>
  );
}
