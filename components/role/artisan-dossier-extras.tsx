"use client";
// Blocks of the artisan's dossier that depend on what happened around it: giving the mission back
// (p4.4), the frozen report and its dated additions (p6.1, p6.o2), a warranty request (p6.o1), the
// outcome of a contested review (p6.5) and an amendment still waiting for its answer (p4.8).
import { useEffect, useRef, useState, type FormEvent } from "react";
import { z } from "zod";
import type { Session } from "../app/session-types";
import type { Operations, SignedReport } from "../app/types";
import { api } from "../app/api";
import { dateTime } from "../app/format";
import { Icon } from "../app/icons";
import { Field, Tag } from "../app/ui";
import { reviewFollowUpSchema, type ReviewFollowUp } from "../../shared/review-follow-up";
import styles from "./artisan.module.css";

type Context = { generation(): number; userId(): string | null };

/** p4.4: possible until the quote is accepted (same rule as the server). */
export const canRelease = (status: string) => status === "assigned" || status === "quoted";
export const RELEASE_REASON_MAX = 1000;
export const RELEASED_NOTICE = "Mission rendue : elle ne vous est plus attribuée et sera proposée à d’autres artisans.";

export function ReleaseMission({ busy, quoted, onRelease }: { busy: boolean; quoted: boolean; onRelease: (reason: string) => Promise<boolean> }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const opener = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (open) field.current?.focus();
    else if (wasOpen.current) opener.current?.focus();
    wasOpen.current = open;
  }, [open]);
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!reason.trim()) {
      setError("Indiquez pourquoi vous ne pouvez plus assurer cette mission.");
      field.current?.focus();
      return;
    }
    setError("");
    void onRelease(reason.trim());
  }
  return (
    <section className="panel" aria-labelledby="dossier-release" data-release-mission={open ? "confirm" : "closed"}>
      <h2 id="dossier-release">Un empêchement ?</h2>
      {!open ? (
        <button ref={opener} type="button" className={`button outline ${styles.block}`} disabled={busy} onClick={() => setOpen(true)}>
          Je ne peux plus assurer cette mission
        </button>
      ) : (
        <form onSubmit={submit} noValidate>
          <p>
            La mission sera proposée à d’autres artisans et ne vous sera plus proposée.
            {quoted ? " Votre devis envoyé et le rendez-vous éventuel seront annulés." : " Le rendez-vous éventuel sera annulé."} Le client est prévenu
            que vous n’êtes plus disponible.
          </p>
          <Field label="Motif" hint="Lu par l’administration seulement ; le client ne le voit pas." error={error || undefined}>
            <textarea ref={field} rows={3} maxLength={RELEASE_REASON_MAX} value={reason} disabled={busy} onChange={(e) => setReason(e.target.value)} />
          </Field>
          <div className={styles.formActions}>
            <button type="submit" className="button destructive-button" disabled={busy}>
              {busy ? "Enregistrement…" : "Rendre la mission"}
            </button>
            <button type="button" className="button outline" disabled={busy} onClick={() => setOpen(false)}>
              Garder la mission
            </button>
          </div>
        </form>
      )}
    </section>
  );
}

/** Why the report can no longer be rewritten (same reasons as the server). */
export const REPORT_LOCK_TEXT: Record<"signed" | "paid" | "dispute", string> = {
  signed: "Le client a signé ce compte rendu : il ne peut plus être modifié. Vous pouvez ajouter un complément daté.",
  paid: "Le dossier est réglé : le compte rendu ne peut plus être modifié. Vous pouvez ajouter un complément daté.",
  dispute: "Un litige est en cours d’examen sur ce dossier : le compte rendu et ses compléments ne peuvent plus être modifiés jusqu’à sa clôture.",
};
export const ADDENDUM_MIN = 10;
export const ADDENDUM_MAX = 4000;

/** Dated additions, earlier signed versions and, on a frozen report, the way to add to it. */
export function ReportFollowUp({ ops, busy, canAdd, onAdd }: { ops: Operations; busy: boolean; canAdd: boolean; onAdd: (command_id: string, body: string) => Promise<boolean> }) {
  const [open, setOpen] = useState(false);
  const [body, setBody] = useState("");
  const [error, setError] = useState("");
  // The same identifier is sent again after an uncertain reply: the server then answers the same row.
  const sent = useRef<{ id: string; body: string } | null>(null);
  const addenda = ops.report_addenda ?? [];
  const earlier = (ops.signed_reports ?? []).filter((s) => s.report_revision !== ops.report?.report_revision);
  const lock = ops.report_lock ?? null;
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const text = body.trim();
    if (text.length < ADDENDUM_MIN) {
      setError(`Écrivez au moins ${ADDENDUM_MIN} caractères.`);
      return;
    }
    setError("");
    if (sent.current?.body !== text) sent.current = { id: crypto.randomUUID(), body: text };
    if (await onAdd(sent.current.id, text)) {
      sent.current = null;
      setBody("");
      setOpen(false);
    }
  }
  return (
    <>
      {addenda.length > 0 && (
        <div data-report-addenda="">
          <h3>Compléments</h3>
          <ul className={styles.addenda}>
            {addenda.map((a) => (
              <li key={a.id}>
                <small>Ajouté le {dateTime(a.created_at)}</small>
                <p className={styles.description}>{a.body}</p>
              </li>
            ))}
          </ul>
        </div>
      )}
      {earlier.map((s) => (
        <SignedVersion key={`${s.report_revision}|${s.signed_at}`} signed={s} />
      ))}
      {lock && (
        <p className={styles.sectionNote} role="note" data-report-lock={lock}>
          {REPORT_LOCK_TEXT[lock]}
        </p>
      )}
      {(lock === "signed" || lock === "paid") && canAdd && (open ? (
        <form onSubmit={(e) => void submit(e)} noValidate>
          <Field label="Complément au compte rendu" hint="Il est ajouté à la suite, avec sa date. Le client est prévenu ; il ne peut plus être modifié ensuite." error={error || undefined}>
            <textarea rows={4} maxLength={ADDENDUM_MAX} value={body} disabled={busy} autoFocus onChange={(e) => setBody(e.target.value)} />
          </Field>
          <div className={styles.formActions}>
            <button type="submit" className="button primary" disabled={busy}>
              {busy ? "Enregistrement…" : "Ajouter ce complément"}
            </button>
            <button type="button" className="button outline" disabled={busy} onClick={() => setOpen(false)}>
              Annuler
            </button>
          </div>
        </form>
      ) : (
        <div className={styles.formActions}>
          <button type="button" className="button outline" disabled={busy} onClick={() => setOpen(true)} data-report-addendum-open="">
            <Icon name="plus" size={17} />
            Ajouter un complément daté
          </button>
        </div>
      ))}
    </>
  );
}
function SignedVersion({ signed: s }: { signed: SignedReport }) {
  return (
    <details className={styles.signedVersion} data-report-signed-version="">
      <summary>
        Version signée par {s.signature_name} le {dateTime(s.signed_at)}
      </summary>
      <p className={styles.description}>{s.summary}</p>
      {s.checks.length > 0 && (
        <ul>
          {s.checks.map((c, index) => (
            <li key={index}>
              {c.label} : {c.result === "pass" ? "conforme" : c.result === "issue" ? "à surveiller" : "sans objet"}
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}

const WARRANTY_STATUS = {
  submitted: { label: "Demande enregistrée", tone: "blue" },
  reviewing: { label: "En cours d’examen", tone: "amber" },
  resolved: { label: "Résolue", tone: "green" },
  declined: { label: "Refusée", tone: "neutral" },
} as const;

const warrantySchema = z.object({
  cases: z.array(z.object({
    id: z.string(),
    status: z.enum(["submitted", "reviewing", "resolved", "declined"]),
    description: z.string(),
    resolution: z.string(),
    created_at: z.string(),
  })),
});

/** Silent read bound to the current identity: re-read on `refresh`, a failed read keeps what is shown
 *  and shows nothing at first (these blocks only add information). */
function useDossierRead<T>(url: string, context: Context, refresh: string, schema: { safeParse(raw: unknown): { success: true; data: T } | { success: false } }): T | null {
  const [value, setValue] = useState<T | null>(null);
  const latest = useRef({ context, schema });
  latest.current = { context, schema };
  useEffect(() => {
    let active = true;
    const user = latest.current.context.userId();
    const generation = latest.current.context.generation();
    if (!user) return;
    void api<unknown>(url)
      .then((raw) => {
        const parsed = latest.current.schema.safeParse(raw);
        if (active && parsed.success && latest.current.context.userId() === user && latest.current.context.generation() === generation) setValue(parsed.data);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [url, refresh]);
  return value;
}

/** p6.o1: read only; nothing is shown without a request (the notification then leads here). */
export function ArtisanWarrantyPanel({ interventionId, context, refresh }: { interventionId: string; context: Context; refresh: string }) {
  const read = useDossierRead(`/api/warranty?intervention_id=${encodeURIComponent(interventionId)}`, context, refresh, warrantySchema);
  if (!read || read.cases.length === 0) return null;
  return (
    <section className="panel" aria-labelledby="dossier-warranty" data-artisan-warranty="">
      <h2 id="dossier-warranty">Demande de garantie</h2>
      <p className={styles.sectionNote}>La plateforme examine la demande et répond au client. Vous n’avez rien à faire ici.</p>
      <ul className={styles.addenda}>
        {read.cases.map((c) => (
          <li key={c.id}>
            <Tag tone={WARRANTY_STATUS[c.status].tone}>{WARRANTY_STATUS[c.status].label}</Tag> <small>Déposée le {dateTime(c.created_at)}</small>
            <p className={styles.description}>{c.description}</p>
            {c.resolution && (
              <p className={styles.description}>
                <strong>Réponse de la plateforme : </strong>
                {c.resolution}
              </p>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** p6.5: a review hidden after a contestation (the review itself is no longer readable), or published
 *  again later. A review that is simply visible is handled by ReviewContestationPanel. */
export function ReviewOutcomePanel({ interventionId, context, refresh }: { interventionId: string; context: Context; refresh: string }) {
  const follow = useDossierRead<ReviewFollowUp>(`/api/interventions/${encodeURIComponent(interventionId)}/review-follow-up`, context, refresh, reviewFollowUpSchema);
  const review = follow?.review;
  if (!follow || !review || (!review.hidden && !review.restored_at)) return null;
  const upheld = follow.contestations.find((c) => c.status === "upheld");
  return (
    <section className="panel" aria-labelledby="dossier-review-outcome" data-review-outcome={review.hidden ? "hidden" : "restored"}>
      <h2 id="dossier-review-outcome">
        {review.hidden ? (upheld ? "Avis masqué, contestation retenue" : "Avis masqué par la plateforme") : "Avis de nouveau publié"}
      </h2>
      <p>
        {review.hidden
          ? "L’avis du client n’est plus affiché et ne compte plus dans votre note."
          : `La plateforme a republié l’avis du client le ${dateTime(review.restored_at!)}.`}
      </p>
      {review.hidden && follow.contestations.length > 0 && (
        <ul className={styles.addenda}>
          {follow.contestations.map((c) => (
            <li key={c.id}>
              <strong>Contestation {{ open: "en cours d’examen", upheld: "retenue", dismissed: "rejetée" }[c.status]}</strong>
              {c.decided_at && <small> le {dateTime(c.decided_at)}</small>}
              <p className={styles.description}>Votre motif : {c.reason}</p>
              {c.decision_note && <p className={styles.description}>Décision : {c.decision_note}</p>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** p4.8: true while the client has not answered an amendment of this dossier. false when it is not
 *  known (demo, failed read): the server remains the authority on closing the intervention. */
export function useAmendmentWaiting(session: Session, interventionId: string, enabled: boolean, tick: number): boolean {
  const key = enabled ? `${session.profileId}|${session.mutationContext.generation()}|${interventionId}` : "";
  const [state, setState] = useState<{ key: string; waiting: boolean }>({ key: "", waiting: false });
  const client = useRef(session.features.quoteDocuments);
  client.current = session.features.quoteDocuments;
  const refreshed = session.refreshedAt;
  useEffect(() => {
    if (!key) return;
    let active = true;
    void Promise.resolve()
      .then(() => client.current.load({ interventionId }))
      .then((overview) => {
        if (active && overview) setState({ key, waiting: overview.quotes.some((q) => q.status === "accepted" && q.amendments.some((a) => a.status === "proposed")) });
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [key, interventionId, refreshed, tick]);
  return Boolean(key) && state.key === key && state.waiting;
}
