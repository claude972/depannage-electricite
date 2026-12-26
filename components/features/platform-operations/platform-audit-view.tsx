"use client";
// ADM-09 (E32) — read-only platform audit journal for an operator holding the `audit` capability
// (/me). Paginated server read (GET /api/platform-operations/audit); nothing is written here.
// Rights come from /me only; a refused read purges the rows (shared useLoad rule).
import { useEffect, useState } from "react";
import type { AuditEntry, ContractState, PlatformAccess, PlatformClient, PlatformViewScope } from "../../../lib/features/platform-operations/types";
import type { PlatformDemo } from "../../../lib/features/platform-operations/demo";
import { auditActionLabel, auditTargetLabel } from "../../../lib/features/platform-operations/audit-labels";
import { orderReference } from "../../../shared/order-reference";
import { PlatformMfaStepUp } from "./platform-mfa-panel";
import { EmptyState, ErrorBox, Gate, Loading, Pager, Panel, dateTime, scopeKey, shortId, useLoad } from "./shared";
import styles from "./platform-operations.module.css";

export type PlatformAuditViewProps = { state: ContractState; unavailableMessage: string; scope: PlatformViewScope; client: PlatformClient; demo?: PlatformDemo; onNavigate?: (view: string, param?: string) => void };

export function PlatformAuditView(props: PlatformAuditViewProps) {
  return <Gate state={props.state} unavailableMessage={props.unavailableMessage} title="Journal d’audit"><Inner key={scopeKey(props.scope)} {...props} /></Gate>;
}
// One journal for both sources (platform journal + dossier and account journal), paginated without
// the 100-row cap of the settings screen. Each action has a French label; the stored code follows.
const JOURNALS = [
  { key: "sensitive", label: "Actions sensibles (droits, finances, modération, décisions d’administration)" },
  { key: "all", label: "Toutes les actions enregistrées" },
  { key: "platform", label: "Plateforme uniquement (droits, finances, modération, assistance)" },
  { key: "dossiers", label: "Dossiers et comptes uniquement" },
] as const;
type JournalKey = (typeof JOURNALS)[number]["key"];
const ACTOR_ROLES: Record<string, string> = { admin: "administration", operator: "opérateur de la plateforme",artisan: "artisan", client: "client", manager: "gestionnaire" };
function actorText(e: AuditEntry, selfId: string) {
  if (!e.actor_id) return "Traitement automatique";
  const role = e.actor_role ? ACTOR_ROLES[e.actor_role] ?? e.actor_role : null;
  if (e.actor_id === selfId) return role ? `Vous (${role})` : "Vous";
  if (e.actor_name) return role ? `${e.actor_name} (${role})` : e.actor_name;
  return `Compte ${shortId(e.actor_id)}`;
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Settings are journalled under their technical key: named here, never cut. */
const SETTINGS: Record<string, string> = { commission_bps: "taux de commission", invoice_issuer: "émetteur des factures de la plateforme" };
function Target({ entry: e, onNavigate }: { entry: AuditEntry; onNavigate?: (view: string, param?: string) => void }) {
  if (!e.target_id) return <>{e.source === "dossier" ? "Compte ou réglage" : auditTargetLabel(e.target_kind)}</>;
  if (e.target_kind === "intervention") {
    const label = `Dossier ${orderReference(e.target_id)}`;
    return onNavigate && UUID.test(e.target_id) ? <button type="button" className="text-button" onClick={() => onNavigate("intervention", e.target_id)} data-audit-open-dossier={e.target_id}>{label}</button> : <>{label}</>;
  }
  if (e.target_kind === "artisan" && e.target_name)
    return onNavigate ? <button type="button" className="text-button" onClick={() => onNavigate("artisan", e.target_id)} data-audit-open-artisan={e.target_id}>Artisan {e.target_name}</button> : <>Artisan {e.target_name}</>;
  if (e.target_kind === "setting") return <>Réglage : {SETTINGS[e.target_id] ?? e.target_id}</>;
  return <>{auditTargetLabel(e.target_kind)}{e.target_name ? ` ${e.target_name}` : ""} <span className={styles.mono}>{UUID.test(e.target_id) ? shortId(e.target_id) : e.target_id}</span></>;
}
function Inner({ client, demo, scope, onNavigate }: PlatformAuditViewProps) {
  const [journal, setJournal] = useState<JournalKey>("sensitive");
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const cursor = cursors[cursors.length - 1] ?? null;
  const me = useLoad<PlatformAccess>(() => (demo ? Promise.resolve(demo.access) : client.load.me()), [demo]);
  const list = useLoad(
    () => (demo ? Promise.resolve({ entries: [], page: { limit: 25, total: 0, has_more: false, next_cursor: null } }) : client.load.audit({ cursor, limit: 25, journal })),
    [demo, cursor, journal],
  );
  // Counter-review: a refused page (data already purged) re-reads the rights (/me) before any new
  // audit read; the next audit GET only happens on an explicit retry once /me granted it again.
  useEffect(() => {
    if (list.refused) me.reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list.refused]);
  if (me.loading && !me.data) return <Loading label="Chargement des droits…" />;
  if (me.error && !me.data) return <ErrorBox message={me.error} onRetry={me.reload} />;
  if (me.data?.mfa?.step_up_required) return <PlatformMfaStepUp userId={scope.userId} onVerified={() => { me.reload(); list.reload(); }} />;
  if (!me.data?.super_admin && !me.data?.capabilities.audit)
    return <div className="forbidden"><strong>Le journal d’audit nécessite l’habilitation de lecture du journal.</strong></div>;
  return (
    <div className={styles.view} data-module="platform-operations" data-platform-view="audit">
      <Panel title="Journal d’audit" intro="Actions enregistrées par la plateforme, de la plus récente à la plus ancienne : journal de la plateforme et journal des dossiers réunis. Lecture seule, sans limite d’ancienneté : parcourez les pages.">
        <div className={styles.toolbar}>
          <label>
            Afficher
            <select
              value={journal}
              data-audit-journal=""
              onChange={(event) => {
                setJournal(event.target.value as JournalKey);
                setCursors([null]);
              }}
            >
              {JOURNALS.map((option) => <option key={option.key} value={option.key}>{option.label}</option>)}
            </select>
          </label>
        </div>
        {list.error && list.data && (
          // A failed page over rows already shown (503): visible, retryable, previous page reachable.
          <ErrorBox message={list.error} onRetry={list.reload} />
        )}
        {list.loading && !list.data ? (
          <Loading />
        ) : list.error && !list.data ? (
          <ErrorBox message={list.error} onRetry={list.refused && me.loading ? undefined : list.reload} />
        ) : !list.data?.entries.length ? (
          <EmptyState title="Aucune entrée de journal" />
        ) : (
          <div className={styles.tableWrap}>
            <table className={`${styles.table} ${styles.cards}`}>
              <caption className={styles.srOnly}>Entrées du journal d’audit</caption>
              <thead><tr><th>Date</th><th>Action</th><th>Objet</th><th>Auteur</th></tr></thead>
              <tbody>
                {list.data.entries.map((e) => {
                  const action = auditActionLabel(e.action, e.decision, e.details);
                  return (
                    <tr key={`${e.source ?? "platform"}-${e.id}`} data-audit-entry={e.id} data-audit-source={e.source ?? "platform"} data-audit-code={action.code}>
                      <td>{dateTime(e.created_at)}</td>
                      <td>
                        <strong>{action.label}</strong>
                        {/* The code is only useful when no French label exists for it. */}
                        {!action.known && <div className={styles.mono}>{action.code}</div>}
                      </td>
                      <td data-label="Objet"><Target entry={e} onNavigate={onNavigate} /></td>
                      <td data-label="Auteur">{actorText(e, scope.userId)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {list.data && (
          // Pagination neutralised while a page loads; « Suivant » off after a failed page.
          <Pager
            page={{ ...list.data.page, has_more: list.data.page.has_more && !list.loading && !list.error }}
            canPrev={cursors.length > 1 && !list.loading}
            onPrev={() => setCursors((c) => c.slice(0, -1))}
            onNext={() => list.data?.page.next_cursor && setCursors((c) => [...c, list.data!.page.next_cursor])}
          />
        )}
      </Panel>
    </div>
  );
}
