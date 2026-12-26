"use client";
import { useEffect, useRef, useState } from "react";
import { api } from "../../app/api";
import { dateTime } from "../../app/format";
import type { Session } from "../../app/session-types";
import type { SupportTicket } from "../../app/types";
import { ConfirmAction, Field } from "../../app/ui";
import styles from "./message-safety.module.css";

type Report = {
  can_moderate: boolean;
  message: {
    id: string;
    author_name: string;
    created_at: string;
    body: string;
    photo: boolean;
    reports: number;
    removal: { removed_at: string; removed_by: string | null; reason: string } | null;
  } | null;
};

type Props = { session: Session; ticket: SupportTicket; onChanged(): void };

// Both operator views use this panel. The subject only avoids unnecessary reads on ordinary
// tickets. The database verifies the report link and the operator's permissions independently.
export function ReportedMessage({ session, ticket, onChanged }: Props) {
  if (session.mode !== "live" || !ticket.subject.startsWith("Message signalé, dossier ")) return null;
  const context = session.mutationContext;
  return <ReportPanel key={`${context.userId()}|${context.generation()}|${ticket.id}`} id={ticket.id} onChanged={onChanged} />;
}

function ReportPanel({ id, onChanged }: { id: string; onChanged(): void }) {
  const path = `/api/support/${encodeURIComponent(id)}/message`;
  const [report, setReport] = useState<Report>();
  const [error, setError] = useState("");
  const [reason, setReason] = useState("");
  const [photo, setPhoto] = useState("");
  const [pending, setPending] = useState(false);
  const alive = useRef(false);
  useEffect(() => {
    let current = true;
    alive.current = true;
    void api<Report>(path).then(
      result => { if (current) setReport(result); },
      issue => { if (current) setError(issue.message); },
    );
    return () => { current = false; alive.current = false; };
  }, [path]);

  if (report?.message === null) return null;
  const message = report?.message;
  const removed = message?.removal;
  const run = async (action: "photo" | "remove" | "restore") => {
    if (pending || !message) return;
    setError("");
    setPending(true);
    try {
      if (action === "photo") {
        const { url } = await api<{ url: string }>(path + "?photo=1");
        if (!url?.startsWith("https://")) throw new Error("Cette photo est indisponible.");
        if (alive.current) setPhoto(url);
      } else {
        const result = await api<Report>(path, { action, reason: reason.trim() });
        if (result.message?.id !== message.id || Boolean(result.message.removal) !== (action === "remove"))
          throw new Error("Relisez la demande pour vérifier l’état du message.");
        // Reload the first entry too: the quotation follows the moderation decision.
        if (alive.current) onChanged();
      }
    } catch (issue) {
      if (alive.current) setError((issue as Error).message);
    } finally {
      if (alive.current) setPending(false);
    }
  };

  return (
    <section className={`panel ${styles.report}`} aria-label="Message signalé">
      <h2>Message signalé</h2>
      {!report && !error && <p role="status">Chargement du message…</p>}
      {message && <>
        <p>{message.author_name} · {dateTime(message.created_at)} · {message.reports} signalement{message.reports > 1 ? "s" : ""}</p>
        <p role="status">{removed
          ? `Retiré le ${dateTime(removed.removed_at)}${removed.removed_by ? " par " + removed.removed_by : ""}. Motif du retrait : ${removed.reason}`
          : "Visible dans la conversation."}</p>
        {message.body && <blockquote>{message.body}</blockquote>}
        {message.photo && (photo
          ? <><img src={photo} alt="Photo du message signalé" referrerPolicy="no-referrer" onError={() => { setPhoto(""); setError("La photo n’a pas pu être affichée. Réessayez."); }} />
              <button type="button" className="button outline" onClick={() => setPhoto("")}>Masquer la photo</button></>
          : <button type="button" className="button outline" disabled={pending} onClick={() => void run("photo")}>Afficher la photo</button>)}
        {report.can_moderate === true ? <>
          {!removed && <Field label="Motif du retrait" hint="De 3 à 500 caractères. Ce motif reste réservé à l’administration.">
            <textarea rows={3} minLength={3} maxLength={500} required disabled={pending} value={reason} onChange={event => setReason(event.target.value)} />
          </Field>}
          <ConfirmAction
            label={removed ? "Rétablir le message" : "Retirer le message"}
            confirmLabel={removed ? "Confirmer le rétablissement" : "Confirmer le retrait"}
            message={removed
              ? "Le message et sa photo éventuelle seront à nouveau visibles dans la conversation."
              : "Le message et sa photo éventuelle seront masqués pour les participants. L’administration conservera l’original."}
            danger={!removed}
            busy={pending || (!removed && reason.trim().length < 3)}
            onConfirm={() => run(removed ? "restore" : "remove")}
          />
        </> : <p>Vous pouvez consulter ce signalement en lecture seule.</p>}
      </>}
      {error && <div role="alert"><p>{error}</p><button type="button" className="button outline" onClick={onChanged}>Relire la demande</button></div>}
    </section>
  );
}
