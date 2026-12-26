"use client";
// One private photo of a dossier shown in the page: thumbnail, then the whole picture in a dialog.
// The image comes from the same temporary link as « Télécharger » on the Documents page
// (GET /api/documents?id=, access checked by the server). The link is asked for once the photo is
// near the screen and is never kept; the enlarged view reuses the picture already received.
import { useEffect, useRef, useState } from "react";
import { api } from "./api";
import { Icon } from "./icons";
import styles from "./dossier-photo.module.css";

export type PhotoContext = { userId: () => string | null; generation: () => number };

export function DossierPhoto({ id, label, caption, context }: {
  id: string;
  /** What the picture is, for people who cannot see it (« Photo de votre demande, ajoutée le … »). */
  label: string;
  caption?: string;
  /** Absent in the demonstration: nothing is asked, the photo is named only. */
  context?: PhotoContext;
}) {
  const [state, setState] = useState<{ phase: "waiting" | "loading" | "shown" | "error"; url: string }>({ phase: "waiting", url: "" });
  const [attempt, setAttempt] = useState(0);
  const root = useRef<HTMLElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const live = useRef(context);
  live.current = context;
  const enabled = Boolean(context);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    const read = () => {
      const user = live.current?.userId(), generation = live.current?.generation();
      if (!user) return;
      setState({ phase: "loading", url: "" });
      void api<{ url?: unknown }>(`/api/documents?id=${encodeURIComponent(id)}`, undefined, "GET")
        .then((body) => (typeof body?.url === "string" && body.url.startsWith("https://") ? body.url : ""))
        .catch(() => "")
        .then((url) => {
          if (!active || live.current?.userId() !== user || live.current?.generation() !== generation) return;
          setState({ phase: url ? "shown" : "error", url });
        });
    };
    if (typeof IntersectionObserver !== "function" || !root.current) {
      read();
      return () => { active = false; };
    }
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      read();
    }, { rootMargin: "200px" });
    observer.observe(root.current);
    return () => {
      active = false;
      observer.disconnect();
    };
  }, [id, enabled, attempt]);
  return (
    <figure ref={root} className={styles.photo} data-dossier-photo={state.phase}>
      {state.phase === "shown" ? (
        <button type="button" className={styles.thumb} aria-label={`Agrandir : ${label}`} onClick={() => dialog.current?.showModal()}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={state.url} alt={label} onError={() => setState({ phase: "error", url: "" })} />
        </button>
      ) : (
        <div className={styles.thumb}>
          <Icon name="camera" size={22} />
          {state.phase === "loading" && <span role="status">Chargement…</span>}
          {state.phase === "error" && (
            <>
              <span role="alert">Aperçu indisponible</span>
              <button type="button" className="text-button" aria-label={`Réessayer : ${label}`} onClick={() => setAttempt((n) => n + 1)}>Réessayer</button>
            </>
          )}
        </div>
      )}
      {caption && <figcaption>{caption}</figcaption>}
      {state.phase === "shown" && (
        <dialog ref={dialog} className={styles.full} aria-label={label} onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={state.url} alt={label} />
          <p>{caption ?? label}</p>
          <button type="button" className="button outline" autoFocus onClick={() => dialog.current?.close()}>Fermer</button>
        </dialog>
      )}
    </figure>
  );
}
