"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { REPORT_REASONS, REPORT_REASON_LABELS, SAFETY_COPY as COPY, messageOffers, type ReportReason } from "../../../shared/message-safety";
import { ConfirmAction, Field } from "../../app/ui";
import type { SafetyControl } from "./use-message-safety";
import styles from "./message-safety.module.css";

/** Under ONE received message: « Signaler ou bloquer », then the report form and the block. */
export function MessageSafetyMenu({ control, message, label }: { control: SafetyControl; message: { id: string; author_id: string; body?: string | null }; label: string }) {
  const offers = messageOffers(control.safety, message);
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState("");
  const [error, setError] = useState("");
  const [reason, setReason] = useState<ReportReason | "">("");
  const [details, setDetails] = useState("");
  const panel = useRef<HTMLDivElement>(null);
  const outcome = useRef<HTMLParagraphElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (open) panel.current?.scrollIntoView?.({ block: "nearest" });
  }, [open]);
  // The panel leaves the page once confirmed: keyboard and screen readers land on the outcome.
  useEffect(() => {
    if (done) outcome.current?.focus({ preventScroll: true });
  }, [done]);
  const offered = offers.report || offers.block;
  // The button names only what the panel really holds (a read-only member reports, never blocks).
  const name = offers.report && offers.block ? COPY.open : offers.report ? COPY.report : COPY.block;
  if (!offered && !offers.reported && !done) return null;
  const apply = async (command: Parameters<SafetyControl["command"]>[0], confirmed: string) => {
    setError("");
    const problem = await control.command(command);
    if (problem) return setError(problem);
    setOpen(false);
    setDone(confirmed);
  };
  const send = (event: FormEvent) => {
    event.preventDefault();
    if (reason) void apply({ action: "report", message_id: message.id, reason, details: details.trim() }, COPY.reportDone);
  };
  const close = () => {
    setOpen(false);
    setError("");
    toggle.current?.focus();
  };
  return (
    <div className={styles.menu} data-message-safety={open ? "open" : offers.reported ? "reported" : "closed"}>
      {offers.reported && !done && <p className={styles.done} data-message-reported="">{COPY.reported}</p>}
      {done && <p ref={outcome} tabIndex={-1} role="status" className={styles.done}>{done}</p>}
      {offered && (
        <button ref={toggle} type="button" className="text-button" aria-expanded={open} aria-label={`${name} : ${label}`} onClick={() => { if (open) close(); else { setDone(""); setOpen(true); } }}>
          {name}
        </button>
      )}
      {open && offered && (
        <div ref={panel} className={styles.panel} onKeyDown={(event) => { if (event.key === "Escape") close(); }}>
          {offers.report && (
            <form onSubmit={send} aria-label={COPY.report}>
              <h3>{COPY.report}</h3>
              <Field label={COPY.reason}>
                <select required value={reason} onChange={(event) => setReason(event.target.value as ReportReason | "")}>
                  <option value="">{COPY.choose}</option>
                  {REPORT_REASONS.map((key) => <option key={key} value={key}>{REPORT_REASON_LABELS[key]}</option>)}
                </select>
              </Field>
              <Field label={reason === "other" ? COPY.detailsRequired : COPY.details}>
                <textarea rows={3} maxLength={1000} required={reason === "other"} minLength={reason === "other" ? 3 : undefined} value={details} onChange={(event) => setDetails(event.target.value)} />
              </Field>
              <p>{COPY.reportNote}</p>
              <div className={styles.actions}>
                <button type="submit" className="button primary" disabled={control.busy}>{control.busy ? COPY.sending : COPY.send}</button>
                <button type="button" className="button outline" disabled={control.busy} onClick={close}>{COPY.cancel}</button>
              </div>
            </form>
          )}
          {offers.block && (
            <ConfirmAction label={COPY.block} message={COPY.blockConfirm} confirmLabel={COPY.blockAccept} danger busy={control.busy} onConfirm={() => apply({ action: "block", message_id: message.id }, COPY.blockDone)} />
          )}
          {error && <p className="field-error" role="alert">{error}</p>}
        </div>
      )}
    </div>
  );
}

/** Everyone the viewer has blocked, in this dossier or another, with the way back. */
export function BlockedPeople({ control }: { control: SafetyControl }) {
  const [error, setError] = useState("");
  if (control.failed && !control.safety)
    return (
      <div className={styles.blocked} data-message-safety-unavailable="">
        <p role="status">
          {COPY.unavailable}{" "}
          <button type="button" className="text-button" onClick={control.reload}>{COPY.retry}</button>
        </p>
      </div>
    );
  if (!control.safety?.blocked.length) return null;
  return (
    <section className={styles.blocked} aria-label={COPY.blockedTitle} data-blocked-people="">
      <h3>{COPY.blockedTitle}</h3>
      <p>{COPY.blockedNote}</p>
      <ul>
        {control.safety.blocked.map((person) => (
          <li key={person.user_id}>
            <span>{person.name}</span>
            <button type="button" className="text-button" disabled={control.busy} aria-label={`${COPY.unblock} ${person.name}`} onClick={() => { setError(""); void control.command({ action: "unblock", user_id: person.user_id }).then((problem) => setError(problem ?? "")); }}>
              {COPY.unblock}
            </button>
          </li>
        ))}
      </ul>
      {error && <p className="field-error" role="alert">{error}</p>}
    </section>
  );
}

/** After a refusal the composer is gone. Keep its exact, account-scoped text available for copying. */
export function BlockedDraft({ body }: { body: string }) {
  const draft = useRef<HTMLTextAreaElement>(null);
  const [notice, setNotice] = useState("");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(body);
      setNotice(COPY.draftCopied);
    } catch {
      draft.current?.focus();
      draft.current?.select();
      setNotice(COPY.draftCopyFailed);
    }
  };
  return (
    <div className={styles.blocked}>
      <p>{COPY.draftKept}</p>
      <Field label={COPY.draftLabel}><textarea ref={draft} readOnly rows={3} value={body} /></Field>
      <button type="button" className="button outline" onClick={() => void copy()}>{COPY.draftCopy}</button>
      {notice && <p role="status">{notice}</p>}
    </div>
  );
}
