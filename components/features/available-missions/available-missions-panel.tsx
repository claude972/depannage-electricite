"use client";
import { feeNotice } from "../../../shared/artisan-dues-ui";
import { useOnlineReadRetry } from "../../app/use-online-read-retry";
import { useDossierPoll } from "../../app/dossier-poll";
// Available missions (artisan): anonymized eligible offers from GET /api/artisan/missions, oldest
// first, 50 per page with the opaque cursor sent unchanged (« Afficher plus »), deduplicated, no
// total count claimed. An offer opens its anonymized summary (?id=) — never the private dossier
// route; acceptance goes through the existing locked action (onAccept), then onOpenAccepted opens
// the private dossier. Logic in ./available-missions-model. Mount keyed by uid|generation|demo.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { category, date, dateTime, money } from "../../app/format";
import {
  DEFAULT_MISSIONS_CONTEXT,
  MISSIONS_COPY,
  MISSIONS_INITIAL,
  NEAREST_COPY,
  bandLabel,
  createMissionsApi,
  createMissionsController,
  shownCount,
  type MissionOffer,
  type MissionsApi,
  type MissionsContext,
  type MissionsOrder,
  type MissionsState,
} from "./available-missions-model";
import styles from "./available-missions.module.css";

export type AvailableMissionsProps = {
  api?: MissionsApi;
  context?: MissionsContext;
  /** Demo: the current demo offers, rendered locally; no route is ever called. */
  demo?: boolean;
  demoItems?: MissionOffer[];
  /** Existing locked accept action; resolves true only when the server accepted. */
  acceptanceBlocked?: boolean;
  onAccept(id: string): Promise<boolean>;
  /** Opens the PRIVATE dossier, only after a successful accept (and refresh). */
  onOpenAccepted(id: string): void;
  onDecline?(id: string, reason: string): Promise<boolean>;
  onDeclined?(id: string): void;
  /** Order of this mount (the host keys the panel by it: a change restarts at page 1). */
  order?: MissionsOrder;
  /** Only true after a CONFIRMED radius GET shows an active preference (never local edits). */
  nearestAvailable?: boolean;
  /** Confirmed radius version (nearest: pages of another version are never shown). */
  radiusVersion?: number | null;
  onOrderChange?(order: MissionsOrder): void;
  /** Nearest: a reply ranked with another radius version than the confirmed one (re-read it). */
  onRadiusStale?(): void;
  /** Extra content of an opened offer summary (e.g. the photos the client chose to share). */
  offerExtra?(id: string): ReactNode;
  /** Real reason why this account receives no offer (approval, availability, suspension), with its action. */
  ineligible?: ReactNode;
  /** Confirmed active radius: an empty list then says so and offers to clear it. */
  activeRadius?: { km: number; commune: string } | null;
  onClearRadius?(): void;
  /** The host already shows the server's exact refusal (page banner): never a second, vaguer message. */
  refusalInBanner?: boolean;
  /** Tests only. */
  initial?: MissionsState;
};

export function AvailableMissionsPanel(props: AvailableMissionsProps) {
  const [state, setStateRaw] = useState<MissionsState>(() =>
    props.initial ?? (props.demo ? { ...MISSIONS_INITIAL, phase: "ready", eligible: true, items: props.demoItems ?? [], page: { limit: 50, has_more: false, next_cursor: null } } : MISSIONS_INITIAL),
  );
  const ref = useRef(state);
  const set = (next: MissionsState) => {
    ref.current = next;
    setStateRaw(next);
  };
  const latest = useRef(props);
  latest.current = props;
  const controller = useRef<ReturnType<typeof createMissionsController> | null>(null);
  if (!controller.current) {
    let client: MissionsApi | null = null;
    const demoApi: MissionsApi = {
      // Demo never reaches the network: a point read is answered from the local demo offers.
      list: async () => ({ status: 200, body: null, retryAfter: null }),
      point: async (id) => {
        const offer = (latest.current.demoItems ?? []).find((o) => o.id === id);
        return offer
          ? { status: 200, body: { items: [offer], eligible: true, captured_at: new Date().toISOString(), page: { limit: 50, has_more: false, next_cursor: null }, projection: "anonymized", order: "oldest_first", distance: "not_calculated" }, retryAfter: null }
          : { status: 404, body: null, retryAfter: null };
      },
    };
    controller.current = createMissionsController({
      api: () => (latest.current.demo ? demoApi : (client ??= latest.current.api ?? createMissionsApi())),
      context: {
        generation: () => (latest.current.context ?? DEFAULT_MISSIONS_CONTEXT).generation(),
        userId: () => (latest.current.context ?? DEFAULT_MISSIONS_CONTEXT).userId(),
      },
      get: () => ref.current,
      set,
      order: props.demo ? "oldest_first" : props.order ?? "oldest_first",
      radiusVersion: props.radiusVersion ?? null,
      onRadiusStale: () => latest.current.onRadiusStale?.(),
    });
  }
  const ctrl = controller.current;
  useOnlineReadRetry(!props.demo && state.phase === "error" && !state.nearestRefused && state.accepting === null, () => ctrl.load());
  useEffect(() => {
    ctrl.attach();
    if (!props.initial && !props.demo) void ctrl.load();
    return () => ctrl.detach();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctrl]);

  const tick = useDossierPoll(!props.demo && !props.initial);
  useEffect(() => {
    if (tick) void ctrl.refresh();
  }, [ctrl, tick]);

  const [decliningId, setDecliningId] = useState<string | null>(null);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const point = state.point;
  // p4.1: the summary opens under the touched row; bring it into view and move the focus to it.
  const summary = useRef<HTMLDivElement>(null);
  const lastPoint = useRef<string | null>(null);
  const pointKey = point ? `${point.id}|${point.phase === "gone" ? "gone" : "open"}` : null;
  useEffect(() => {
    const previous = lastPoint.current;
    lastPoint.current = pointKey;
    if (pointKey && pointKey !== previous && summary.current) {
      summary.current.scrollIntoView({ block: "start" });
      summary.current.focus({ preventScroll: true });
    }
  }, [pointKey]);
  const declining = point !== null && decliningId === point.id;
  const locked = state.accepting !== null;
  const decline = (id: string, reason: string) => {
    const send = latest.current.onDecline;
    if (send) void ctrl.decline(id, reason, send, (confirmedId) => {
      setDecliningId(null);
      latest.current.onDeclined?.(confirmedId);
    });
  };
  const order: MissionsOrder = props.demo ? "oldest_first" : props.order ?? "oldest_first";
  const nearest = order === "nearest_first";
  const bandOf = (id: string) => state.items.find((i) => i.id === id)?.distance_band_km;
  const confirming = point !== null && confirmingId === point.id;
  const closeSummary = (id: string) => {
    setDecliningId(null);
    setConfirmingId(null);
    ctrl.close();
    // Back to the row the summary came from.
    const rows = summary.current?.closest("section")?.querySelectorAll<HTMLElement>("[data-available-offer]") ?? [];
    Array.from(rows).find((row) => row.dataset.availableOffer === id)?.focus();
  };
  const accept = (id: string) => void ctrl.accept(id, (x) => latest.current.onAccept(x), (x) => latest.current.onOpenAccepted(x)).then(() => setConfirmingId(null));
  const pointListed = point !== null && state.phase === "ready" && state.eligible && state.items.some((o) => o.id === point.id);
  const band = point ? bandOf(point.id) : undefined;
  const pointSummary = point && (
    <div ref={summary} tabIndex={-1} className={styles.summary} data-available-point={point.phase} role="region" aria-label="Résumé de l’offre">
      {point.phase === "loading" && <p className={styles.hint} role="status">Vérification de l’offre…</p>}
      {point.phase === "gone" && <p className={styles.error} role="alert">{props.refusalInBanner && state.acceptError ? MISSIONS_COPY.goneAfterRefusal : MISSIONS_COPY.gone}</p>}
      {point.phase === "error" && (
        <p className={styles.error} role="alert">
          {MISSIONS_COPY.loadFailed}{" "}
          <button type="button" className={styles.secondary} onClick={() => (props.demo ? ctrl.openDemo(point.id, props.demoItems ?? []) : void ctrl.open(point.id))}>Réessayer</button>
        </p>
      )}
      {point.phase === "ready" && point.offer && (
        <>
          <h3>{category(point.offer.category).label}</h3>
          <dl className={styles.kv}>
            <div><dt>Ville</dt><dd>{point.offer.city}</dd></div>
            <div><dt>Code postal</dt><dd>{point.offer.postal_code}</dd></div>
            <div><dt>Besoin</dt><dd>{point.offer.urgency === "urgent" ? "Urgent" : "À planifier"}</dd></div>
            <div><dt>Estimation indicative</dt><dd>{money(point.offer.estimate_min_cents)} – {money(point.offer.estimate_max_cents)}</dd></div>
            {point.offer.net_estimate && (
              <div>
                <dt>Estimation après commission</dt>
                <dd>{money(point.offer.net_estimate.min_cents)} – {money(point.offer.net_estimate.max_cents)}</dd>
              </div>
            )}
            <div><dt>Demande créée</dt><dd>{dateTime(point.offer.created_at)}</dd></div>
            <div><dt>Distance</dt><dd>{nearest ? `${bandLabel(band)} (approximation entre centres de communes)` : MISSIONS_COPY.noBand}</dd></div>
          </dl>
          <p className={styles.hint}>{feeNotice()}</p>
          <p className={styles.hint}>L’adresse exacte, le contact et la description sont transmis après acceptation.</p>
          {props.offerExtra?.(point.id)}
          {state.acceptError && !(props.refusalInBanner && state.acceptError === MISSIONS_COPY.acceptFailed) && <p className={styles.error} role="alert" data-available-accept-error="">{state.acceptError}</p>}
        </>
      )}
      {point.phase === "ready" && point.offer && declining && props.onDecline && (
        <DeclineOfferForm key={point.id} busy={locked} onSubmit={(reason) => decline(point.id, reason)} onBack={() => setDecliningId(null)} />
      )}
      {/* p4.4: accepting commits the artisan: one explicit confirmation before anything is sent. */}
      {point.phase === "ready" && point.offer && !declining && confirming && (
        <div className={styles.declineForm} role="group" aria-label="Confirmer l’acceptation">
          <p className={styles.note} role="status">{MISSIONS_COPY.acceptConfirm}</p>
          <div className={styles.actions}>
            <button type="button" className={styles.primary} disabled={locked || props.acceptanceBlocked} onClick={() => accept(point.id)} data-available-accept-confirm="" autoFocus>
              {state.accepting === point.id ? "Acceptation…" : "Oui, accepter la mission"}
            </button>
            <button type="button" className={styles.secondary} disabled={locked} onClick={() => setConfirmingId(null)}>Annuler</button>
          </div>
        </div>
      )}
      <div className={styles.actions}>
        {point.phase === "ready" && point.offer && !declining && !confirming && (
          <button type="button" className={styles.primary} disabled={locked || props.acceptanceBlocked} onClick={() => setConfirmingId(point.id)} data-available-accept="">
            Accepter la mission
          </button>
        )}
        {point.phase === "ready" && point.offer && !declining && !confirming && props.onDecline && (
          <button type="button" className={styles.secondary} disabled={locked} onClick={() => setDecliningId(point.id)}>Refuser la mission</button>
        )}
        {!confirming && <button type="button" className={styles.secondary} disabled={locked} onClick={() => closeSummary(point.id)}>Fermer</button>}
      </div>
    </div>
  );

  return (
    <section className={styles.panel} aria-labelledby="available-missions-title" data-available-missions={state.phase} aria-busy={state.phase === "loading" || state.loadingMore || undefined}>
      <div className={styles.head}>
        <h2 id="available-missions-title">Offres disponibles</h2>
        {state.phase === "ready" && state.eligible && (
          <span className={styles.meta} data-available-count="">{shownCount(state.items.length, Boolean(state.page?.has_more))}</span>
        )}
      </div>
      {!props.demo && props.nearestAvailable && props.onOrderChange && (
        <div className={styles.sort} role="group" aria-label={NEAREST_COPY.label} data-available-sort={order}>
          {(["oldest_first", "nearest_first"] as const).map((o) => (
            <button key={o} type="button" className={styles.secondary} aria-pressed={order === o} disabled={locked || order === o} onClick={() => props.onOrderChange?.(o)}>
              {o === "oldest_first" ? NEAREST_COPY.oldest : NEAREST_COPY.nearest}
            </button>
          ))}
        </div>
      )}
      <p className={styles.hint}>{nearest || props.activeRadius ? MISSIONS_COPY.anonymizedNearest : MISSIONS_COPY.anonymized}</p>
      {nearest && <p className={styles.hint} data-available-basis="">{NEAREST_COPY.basis}</p>}

      {state.phase === "loading" && <p className={styles.hint} role="status">{MISSIONS_COPY.loading}</p>}
      {state.phase === "error" && (
        <div className={styles.note} role="alert" data-available-error="">
          <p className={styles.error}>{state.error}</p>
          {state.nearestRefused && props.onOrderChange ? (
            <button type="button" className={styles.secondary} onClick={() => props.onOrderChange?.("oldest_first")} data-available-back="">{NEAREST_COPY.back}</button>
          ) : (
            <button type="button" className={styles.secondary} onClick={() => void ctrl.load()}>Réessayer</button>
          )}
        </div>
      )}
      {state.phase === "ready" && !state.eligible && (
        <div className={styles.note} data-available-ineligible="">{props.ineligible ?? MISSIONS_COPY.ineligible}</div>
      )}
      {state.phase === "ready" && state.eligible && !state.items.length && !point && (
        state.capacity?.full
          ? <p className={styles.note} data-available-capacity-full="">{MISSIONS_COPY.capacityFull(state.capacity.active, state.capacity.limit)}</p>
          : props.activeRadius
            ? (
              <div className={styles.note} data-available-empty="radius">
                <p>{MISSIONS_COPY.emptyRadius(props.activeRadius.km, props.activeRadius.commune)}</p>
                {props.onClearRadius && <button type="button" className={styles.secondary} onClick={props.onClearRadius}>Effacer le rayon</button>}
              </div>
            )
            : <p className={styles.hint} data-available-empty="">{MISSIONS_COPY.empty}</p>
      )}

      {!pointListed && pointSummary}

      {state.phase === "ready" && state.eligible && state.items.length > 0 && (
        <ul className={styles.list}>
          {state.items.map((o) => (
            <li key={o.id}>
              <button type="button" className={styles.row} aria-current={point?.id === o.id ? "true" : undefined} disabled={locked} onClick={() => {
                setDecliningId(null);
                setConfirmingId(null);
                if (props.demo) ctrl.openDemo(o.id, props.demoItems ?? []);
                else void ctrl.open(o.id);
              }} data-available-offer={o.id}>
                <span className={styles.rowHead}>
                  <strong>{category(o.category).label}</strong>
                  <span className={o.urgency === "urgent" ? styles.urgent : styles.meta}>{o.urgency === "urgent" ? "Urgent" : "À planifier"}</span>
                </span>
                <span className={styles.meta}>
                  {o.city} ({o.postal_code}) · {money(o.estimate_min_cents)} – {money(o.estimate_max_cents)} · demandée le {date(o.created_at)}
                </span>
                {nearest && <span className={styles.meta} data-available-band={o.distance_band_km ?? "unknown"}>{bandLabel(o.distance_band_km)} · approximation entre centres de communes</span>}
              </button>
              {point?.id === o.id && pointSummary}
            </li>
          ))}
        </ul>
      )}
      {state.phase === "ready" && state.captured.length > 0 && (
        <p className={styles.meta} data-available-captured="">
          {state.captured.length === 1 ? `Offres lues le ${dateTime(state.captured[0])}.` : `Pages lues : ${state.captured.map((c) => dateTime(c)).join(", ")}.`}
        </p>
      )}
      {state.moreError && (
        <p className={styles.error} role="alert" data-available-more-error="">{state.moreError}</p>
      )}
      {state.phase === "ready" && state.eligible && state.page?.has_more && (
        <button type="button" className={styles.secondary} disabled={locked || state.loadingMore} onClick={() => void ctrl.more()} data-available-more="">
          {state.loadingMore ? "Chargement…" : "Afficher plus"}
        </button>
      )}
    </section>
  );
}

function DeclineOfferForm({ busy, onSubmit, onBack }: { busy: boolean; onSubmit(reason: string): void; onBack(): void }) {
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  return (
    <form className={styles.declineForm} onSubmit={(event) => {
      event.preventDefault();
      const motive = reason.trim();
      if (motive.length < 5) {
        setError("Indiquez un motif d’au moins 5 caractères.");
        return;
      }
      setError("");
      onSubmit(motive);
    }}>
      <label>
        Motif du refus
        <textarea rows={3} maxLength={1000} value={reason} onChange={(event) => setReason(event.target.value)} disabled={busy} aria-invalid={Boolean(error)} />
      </label>
      {error && <p className={styles.error} role="alert">{error}</p>}
      <div className={styles.actions}>
        <button type="submit" className={styles.primary} disabled={busy}>{busy ? "Enregistrement…" : "Confirmer le refus"}</button>
        <button type="button" className={styles.secondary} disabled={busy} onClick={onBack}>Annuler</button>
      </div>
    </form>
  );
}
