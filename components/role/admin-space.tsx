"use client";
import { ReportedMessage } from "../features/message-safety/reported-message";
import { PLATFORM_COMMISSION_PERCENT, URGENCY_SURCHARGE_PERCENT } from "../../shared/commercial-facts";
import { invoiceFunctionLabel, refundFunctionLabel } from "../../lib/features/platform-operations/config";
import { auditActionLabel } from "../../lib/features/platform-operations/audit-labels";
import { formatSiret } from "../../shared/siret";
import { searchFold } from "../../shared/search-fold";
import { supportReference } from "../../shared/order-reference";
import { applicationBlockersText } from "../../shared/artisan-application";
import { OperationsStatusPanel } from "../features/platform-operations/operations-status-panel";
import { CredentialValidityOverview } from "../features/credential-reviews/credential-validity-overview";
import { RetentionNotice } from "../features/site-documents/retention-notice";
import { DemoBanner } from "../app/demo-banner";
import floatingNav from "./floating-navigation.module.css";
// Platform Super Admin space (reference M43). The operator of the platform, not the owner of a
// client organisation. Every figure comes from session.loadAdminOverview() (global counts,
// lists bounded to capabilities.list_limit), from the server-paginated dossier list
// (session.loadAdminInterventions / loadAdminIntervention, contract WEB-PWA-ADMIN-LISTS-001),
// from the server-paginated directories (session.loadAdminDirectory / loadAdminDirectoryItem,
// contract WEB-PWA-ADMIN-DIRECTORIES-001) or from session.data; every mutation goes through session.* or the shared forms that already
// carry their own confirmation.
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import type { Session } from "../app/session-types";
import { reportDeclarant } from "../app/report-declarant";
import { ReportEvidenceSummary } from "../app/report-evidence";
import type {
  AdminInterventionDetail,
  AdminInterventionRow,
  AdminInterventionsPage,
  AdminOverview,
  ArtisanApplicationStatus,
  ArtisanDossier,
  Category,
  CredentialKind,
  DirectoryArtisan,
  DirectoryClient,
  DirectoryOrganization,
  DirectoryFilters,
  DirectoryItem,
  DirectoryKind,
  DirectoryPage,
  Intervention,
  Message,
  Operations,
  Participant,
  Quote,
  Role,
  Status,
  SupportCommand,
  SupportDetail,
  SupportEvent,
  SupportListPage,
  SupportMessage,
  SupportStatus,
  Urgency,
  View,
} from "../app/types";
import { api } from "../app/api";
import { siteAddressParts } from "../app/site-address";
import { Icon } from "../app/icons";
import { InstallPanel } from "../app/install-panel";
import { AccountDataPanel } from "../features/account-data/account-data-panel";
import { AccountSessionsPanel } from "../features/account-sessions/account-sessions-panel";
import { AdminReplyComposer } from "../features/admin-messages/admin-reply";
import { WarrantyPolicyEditor } from "../features/warranty-policy/warranty-policy-editor";
import { mergeThread } from "../features/admin-messages/admin-reply-model";
import { ArtisanPicker } from "../features/admin-reassign/artisan-picker";
import { useAdminThread } from "../features/admin-thread/use-admin-thread";
import {
  Alerts,
  Badge,
  Brand,
  ConfirmAction,
  DemoNote,
  Empty,
  Field,
  Forbidden,
  Loader,
  Segments,
  Tag,
  Unavailable,
} from "../app/ui";
import {
  ArtisanAdministration,
  DocumentManager,
  ProfileForm,
  WarrantyPanel,
} from "../app/forms";
import { canAccess, quoteVersions } from "../app/session";
import {
  CATEGORIES,
  ROLE_NAMES,
  SITE_TYPES,
  STATUS,
  TRAVEL_STAGE,
  category,
  date,
  dateTime,
  initials,
  money,
  quoteRef,
  shortId,
} from "../app/format";
import styles from "./admin.module.css";
import theme from "./admin-theme.module.css";
import { ThemeSurface } from "../app/theme-provider";
import { HeaderBell, NotificationsPage } from "./notifications-anchor";
import { PLATFORM_TITLES, PlatformPage } from "./platform-anchor";
import { PlatformMfaInvite, PlatformMfaStepUp } from "../features/platform-operations/platform-mfa-panel";
import { platformViewAllowed } from "../app/features";
import { useAdminDashboard, shownSnapshot, DASH_COPY, dashStyles } from "../features/admin-dashboard/admin-dashboard";
import { adminKpis, dashboardRows, loadedNote } from "./admin-lists";
import { platformEntries } from "./anchors";
import { OperatorProfileEditor } from "../features/public-operator-profile/operator-profile-editor";
import { CoverageEditor } from "../features/coverage/coverage-editor";
import { IndicativePricesAdmin } from "../features/indicative-prices/indicative-prices-admin";
import { CredentialReviewPanel } from "../features/credential-reviews/credential-review-panel";
import { WarrantyCorrectivePanel } from "../features/warranty-corrective/warranty-corrective-panel";

type Tone = "neutral" | "blue" | "green" | "amber" | "red" | "violet";
type OverviewArtisan = AdminOverview["artisans"][number];

const NAV: { view: View; label: string; icon: string }[] = [
  { view: "admin", label: "Tableau de bord", icon: "home" },
  { view: "admin-artisans", label: "Artisans", icon: "users" },
  { view: "admin-interventions", label: "Interventions", icon: "list" },
  { view: "admin-quotes", label: "Devis & Factures", icon: "receipt" },
  { view: "admin-clients", label: "Clients", icon: "person" },
  { view: "admin-reviews", label: "Avis & Notes", icon: "star" },
  { view: "admin-messages", label: "Messages", icon: "message" },
  { view: "admin-warranty", label: "Garantie", icon: "shield" },
  { view: "admin-settings", label: "Paramètres", icon: "settings" },
];
// Which sidebar entry is highlighted for secondary views.
const NAV_PARENT: Partial<Record<View, View>> = {
  overview: "admin",
  "admin-artisan": "admin-artisans",
  detail: "admin-interventions",
  quote: "admin-interventions",
  messages: "admin-messages",
};
const APPLICATION: Record<ArtisanApplicationStatus, { label: string; tone: Tone }> = {
  draft: { label: "Brouillon", tone: "neutral" },
  submitted: { label: "Soumis, à examiner", tone: "amber" },
  changes_requested: { label: "Compléments demandés", tone: "amber" },
  approved: { label: "Approuvé", tone: "green" },
  suspended: { label: "Suspendu", tone: "red" },
};
const STEP_ORDER: Status[] = [
  "requested",
  "assigned",
  "quoted",
  "accepted",
  "in_progress",
  "completed",
  "paid",
];
const REASSIGNABLE: Status[] = ["requested", "assigned", "quoted", "accepted"];
const QUOTE_STATUS: Record<string, { label: string; tone: Tone }> = {
  sent: { label: "Envoyé", tone: "blue" },
  accepted: { label: "Accepté", tone: "green" },
  rejected: { label: "Refusé", tone: "red" },
};
const PAYMENT_STATUS: Record<string, { label: string; tone: Tone }> = {
  pending: { label: "En attente", tone: "amber" },
  paid: { label: "Payé", tone: "green" },
  failed: { label: "Échoué", tone: "red" },
};
const CREDENTIAL_LABEL: Record<CredentialKind, string> = {
  registration: "Extrait Kbis ou inscription au registre",
  liability: "Assurance responsabilité civile professionnelle",
  qualification: "Diplôme ou qualification en électricité",
  other: "Autre justificatif",
};
const CHECK_RESULT = {
  pass: "Conforme",
  issue: "Point à traiter",
  not_applicable: "Sans objet",
} as const;

const byNewest = <T extends { created_at: string }>(a: T, b: T) =>
  Date.parse(b.created_at) - Date.parse(a.created_at);
const isApprovedArtisan = (a: OverviewArtisan) =>
  Boolean(a.artisan_approved) && a.application_status === "approved";
const clientKind = (role: Role) =>
  role === "client" ? "Particulier" : role === "manager" ? "Entreprise cliente" : ROLE_NAMES[role];
const shortUser = (id: string | null | undefined) =>
  id ? (id.startsWith("demo-") ? id : `${id.replaceAll("-", "").slice(0, 8)}…`) : "—";
/** Full SIRET: the operator has to compare it with the public register before approving. */
function SiretValue({ siret }: { siret: string }) {
  const [copied, setCopied] = useState<"" | "ok" | "error">("");
  const digits = siret.replace(/\D/g, "");
  if (!digits) return <>Non renseigné</>;
  return (
    <span className={styles.siret} data-artisan-siret="">
      <span className={styles.mono}>{formatSiret(digits)}</span>
      <button
        type="button"
        className={styles.link}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(digits);
            setCopied("ok");
          } catch {
            setCopied("error");
          }
        }}
      >
        Copier
      </button>
      <a className={styles.link} href="https://annuaire-entreprises.data.gouv.fr/" target="_blank" rel="noopener noreferrer">
        Ouvrir l’Annuaire des entreprises<span className="sr-only"> (nouvel onglet)</span>
      </a>
      <span role="status" className={styles.muted}>
        {copied === "ok" ? "SIRET copié : collez-le dans l’annuaire." : copied === "error" ? "Copie impossible : sélectionnez le numéro." : ""}
      </span>
    </span>
  );
}
const yesNo = (value: boolean) => (value ? "Oui" : "Non");
const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

function applicationTag(status: ArtisanApplicationStatus | null | undefined, refused = false) {
  if (!status) return <Tag tone="neutral">Aucun dossier</Tag>;
  if (refused && status === "changes_requested") return <Tag tone="red">Refusé</Tag>;
  const a = APPLICATION[status];
  return <Tag tone={a.tone}>{a.label}</Tag>;
}
/** Author of a dossier message. Uses the server's participant roles when known (another admin is
 *  then « Exploitant »); without a role source it stays « Participant », never a guessed role. */
export function authorLabel(message: Pick<Message, "author_id">, intervention: Pick<Intervention, "artisan_id" | "client_id"> | undefined, adminId: string, participants: Pick<Participant, "id" | "role">[] = []) {
  if (message.author_id === adminId || message.author_id === "demo-admin") return "Exploitant";
  if (intervention?.artisan_id && message.author_id === intervention.artisan_id) return "Artisan";
  if (intervention?.client_id && message.author_id === intervention.client_id) return "Client";
  const role = participants.find((p) => p.id === message.author_id)?.role;
  if (role === "admin") return "Exploitant";
  if (role === "artisan") return "Artisan";
  if (role === "client" || role === "manager") return "Client";
  return "Participant";
}
/** Actor of an audit / history event: a name and role from data already loaded, else the short id
 *  (never an invented name). */
export function actorLabel(
  actorId: string | null | undefined,
  ctx: { selfId: string; participants?: Pick<Participant, "id" | "full_name" | "role">[]; overview?: Pick<AdminOverview, "artisans" | "clients"> | null },
): string {
  if (!actorId) return "Acteur non renseigné";
  if (actorId === ctx.selfId) return "Vous (administrateur)";
  const p = ctx.participants?.find((x) => x.id === actorId);
  if (p) return `${p.full_name} (${ROLE_NAMES[p.role as Role] || p.role})`;
  const a = ctx.overview?.artisans.find((x) => x.id === actorId);
  if (a) return `${a.full_name} (${ROLE_NAMES.artisan})`;
  const c = ctx.overview?.clients.find((x) => x.id === actorId);
  if (c) return `${c.full_name} (${ROLE_NAMES[c.role as Role] || ROLE_NAMES.client})`;
  return shortUser(actorId);
}

/** `artisanName` resolves an artisan's identifier to a name for the three attribution acts. */
export function dossierAuditLabel(
  action: string,
  detail?: { change: string; from_artisan_id: string | null; to_artisan_id: string | null } | null,
  artisanName: (id: string | null) => string | null = () => null,
): string {
  if (action === "admin_reassigned" && detail) {
    const from = artisanName(detail.from_artisan_id), to = artisanName(detail.to_artisan_id);
    if (detail.change === "assigned") return to ? `Attribué à ${to}` : "Artisan attribué";
    if (detail.change === "unassigned") return from ? `Remis en attente (retiré à ${from})` : "Remis en attente";
    if (detail.change === "reassigned") return from && to ? `Réaffecté de ${from} à ${to}` : to ? `Réaffecté à ${to}` : "Artisan réaffecté";
  }
  const labels: Record<string, string> = {
    create: "Demande créée", created: "Demande créée", appointment_saved: "Rendez-vous enregistré", accept_mission: "Mission acceptée", admin_reassigned: "Artisan réaffecté",
    send_quote: "Devis envoyé", accept_quote: "Devis accepté", start: "Intervention démarrée",
    complete: "Intervention clôturée", cancel: "Demande annulée", payment_confirmed: "Paiement confirmé",
  };
  // Every other dossier event has its label in the journal's own list.
  const known = auditActionLabel(action);
  return labels[action] ?? (known.known ? known.label : "Événement du dossier");
}

// ---- Local building blocks -----------------------------------------------------------------
function Kpi({
  icon,
  tone,
  label,
  value,
  note,
}: {
  icon: string;
  tone: "blue" | "amber" | "green" | "navy";
  label: string;
  value: ReactNode;
  note?: ReactNode;
}) {
  return (
    <div className={styles.kpi}>
      <span className={`${styles.kpiIcon} ${styles[tone]}`}>
        <Icon name={icon} size={22} />
      </span>
      <div>
        <span className={styles.kpiLabel}>{label}</span>
        <strong className={styles.kpiValue}>{value}</strong>
        {note && <small className={styles.kpiNote}>{note}</small>}
      </div>
    </div>
  );
}
function Panel({
  title,
  count,
  action,
  intro,
  children,
  className,
}: {
  title: ReactNode;
  count?: number;
  action?: ReactNode;
  intro?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`${styles.panel} ${className || ""}`}>
      <div className={styles.panelHead}>
        <h2>
          {title}
          {count !== undefined && <span className={styles.count}>{count}</span>}
        </h2>
        {action}
        {intro && <p>{intro}</p>}
      </div>
      {children}
    </section>
  );
}
type Column<T> = { key: string; label: string; render: (row: T) => ReactNode; wide?: boolean; className?: string };
function DataTable<T>({
  columns,
  rows,
  keyOf,
  caption,
  empty,
}: {
  columns: Column<T>[];
  rows: T[];
  keyOf: (row: T) => string;
  caption: string;
  empty: ReactNode;
}) {
  if (!rows.length) return <>{empty}</>;
  return (
    <div className={styles.tableWrap}>
      <table className={styles.table}>
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            {columns.map((c) => (
              <th scope="col" key={c.key} className={c.className}>
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={keyOf(row)}>
              {columns.map((c) => (
                <td key={c.key} data-label={c.label} className={[c.wide ? "wide" : "", c.className || ""].filter(Boolean).join(" ") || undefined}>
                  {c.render(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
function Basis({ children }: { children: ReactNode }) {
  return <p className={styles.basis}>{children}</p>;
}
function Person({ name, sub }: { name: string; sub?: ReactNode }) {
  return (
    <span className={styles.person}>
      <span className="avatar">{initials(name) || "?"}</span>
      <span>
        <strong>{name}</strong>
        {sub && <small>{sub}</small>}
      </span>
    </span>
  );
}
function InterventionRow({
  intervention,
  onOpen,
  artisanName,
}: {
  intervention: Pick<Intervention, "id" | "category" | "city" | "artisan_id" | "status" | "created_at">;
  onOpen: () => void;
  artisanName?: string;
}) {
  const c = category(intervention.category);
  return (
    <button type="button" className={styles.row} onClick={onOpen}>
      <span className={`service-icon ${intervention.category}`}>
        <Icon name={c.icon} size={22} />
      </span>
      <span className={styles.rowBody}>
        <strong>{c.label}</strong>
        <span>
          {shortId(intervention.id)} · {intervention.city}
        </span>
        <span>Artisan : {intervention.artisan_id ? artisanName || "Artisan attribué" : "Non attribué"}</span>
      </span>
      <span className={styles.rowMeta}>
        <Badge status={intervention.status} />
        <span>Créée le {date(intervention.created_at)}</span>
      </span>
    </button>
  );
}

// ---- Space ---------------------------------------------------------------------------------
export function AdminSpace({ session }: { session: Session }) {
  const demo = session.mode === "demo";
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  // Overview: loaded on mount and again whenever the workspace changes (mutation or realtime).
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [overviewFailed, setOverviewFailed] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [loadedAt, setLoadedAt] = useState<Date | null>(null);
  /** Bumped by a warranty decision: the « Dossier correctif » block re-reads its cases. */
  const [warrantyEpoch, setWarrantyEpoch] = useState(0);
  const [staleNote, setStaleNote] = useState("");
  // Name of the artisan opened from the directory when the bounded overview does not hold it.
  const [detailName, setDetailName] = useState("");
  // ADM-01: bounded snapshot (live), bound to role + identity at render.
  const dashIdent = `${session.role}|${session.mutationContext.userId() ?? "-"}|${session.mutationContext.generation()}`;
  const dash = useAdminDashboard({ live: !demo, ident: dashIdent });
  const load = useCallback(async () => {
    setReloading(true);
    const result = await sessionRef.current.loadAdminOverview();
    if (!alive.current) return;
    setReloading(false);
    if (result) {
      setOverview(result);
      setOverviewFailed(false);
      setStaleNote("");
      setLoadedAt(new Date());
    } else {
      setOverviewFailed(true);
      setStaleNote(
        "La dernière actualisation a échoué. Les données affichées datent de la lecture précédente.",
      );
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load, session.data, session.mode]);

  // Off-canvas navigation (mobile).
  const [menuOpen, setMenuOpen] = useState(false);
  const [isNarrow, setIsNarrow] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const firstNav = useRef<HTMLButtonElement>(null);
  const restoreMenuFocus = useRef(false);
  const closeMenu = useCallback(() => {
    restoreMenuFocus.current = true;
    setMenuOpen(false);
  }, []);
  useEffect(() => {
    const media = window.matchMedia("(max-width: 900px)");
    const update = () => setIsNarrow(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  useEffect(() => {
    // Focus goes back to the toggle once the main column is no longer inert.
    if (menuOpen || !restoreMenuFocus.current) return;
    restoreMenuFocus.current = false;
    menuButton.current?.focus();
  }, [menuOpen]);
  useEffect(() => {
    if (!menuOpen) return;
    firstNav.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeMenu();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menuOpen, closeMenu]);
  const go = (view: View, param?: string) => {
    setMenuOpen(false);
    session.go(view, param);
  };
  const openDossier = (id: string) => {
    setMenuOpen(false);
    session.openIntervention(id);
  };

  const view = session.view;
  const activeNav = NAV_PARENT[view] || view;
  // Second factor, as told by the server (/me). `step_up_required`: the account is protected and this
  // session has not given its code yet, every administration read is refused until then.
  const mfa = demo ? undefined : session.platformAccess?.mfa;
  const afterMfa = () => {
    session.reprobeFeature("platformOperations");
    void load();
    void dash.reload();
    void session.refresh();
  };
  const mfaInvite = mfa?.enrolled === false ? <PlatformMfaInvite userId={session.profileId} onVerified={afterMfa} /> : null;
  // What waits for the administration, from the same snapshot as the dashboard (never guessed).
  const waiting = demo ? null : shownSnapshot(dash.view, dashIdent)?.counts ?? null;
  const caps = overview?.capabilities;
  const limitNote = caps
    ? `Liste limitée aux ${caps.list_limit} derniers enregistrements ; les totaux portent sur toute la plateforme.`
    : "Liste limitée aux 100 derniers enregistrements ; les totaux portent sur toute la plateforme.";
  const artisanName = (id: string | null | undefined) =>
    overview?.artisans.find((a) => a.id === id)?.full_name;

  // Renders a view that needs the overview, with the honest loading / unavailable states.
  const withOverview = (render: (o: AdminOverview) => ReactNode) => {
    if (overview) return render(overview);
    if (!overviewFailed) return <Loader label="Chargement de la vue d’ensemble…" />;
    const state = session.capabilities.adminOverview;
    return (
      <Unavailable
        title="Vue d’ensemble indisponible"
        state={state}
        reason={
          state === "available"
            ? "La vue d’ensemble n’a pas pu être chargée. Réessayez dans un instant."
            : undefined
        }
      >
        <div className={styles.actions} style={{ marginTop: 12 }}>
          <button type="button" className="button outline" onClick={() => void load()} disabled={reloading}>
            <Icon name="refresh" size={16} />
            {reloading ? "Actualisation…" : "Réessayer"}
          </button>
        </div>
      </Unavailable>
    );
  };

  // ---- Heading per view ------------------------------------------------------------------
  const heading = ((): { title: string; subtitle: string } => {
    switch (view) {
      case "admin":
      case "overview":
        return {
          title: "Tableau de bord administrateur",
          subtitle: "Vue d’ensemble de l’activité et des validations en attente",
        };
      case "admin-artisans":
        return { title: "Artisans", subtitle: "Candidatures, approbations et suspensions" };
      case "admin-artisan":
        return {
          title: artisanName(session.param) || detailName || "Dossier artisan",
          subtitle: "Examen d’une candidature artisan",
        };
      case "admin-interventions":
        return { title: "Interventions", subtitle: "Recherche et pagination sur l’ensemble des dossiers" };
      case "detail":
      case "quote":
        return { title: `Dossier ${shortId(session.param || "")}`, subtitle: "Lecture administrateur d’une intervention" };
      case "admin-quotes":
        return { title: "Devis & Factures", subtitle: "Devis émis, règlements et pièces financières" };
      case "admin-clients":
        return { title: "Clients", subtitle: "Particuliers, entreprises clientes et organisations" };
      case "admin-reviews":
        return { title: "Avis & Notes", subtitle: "Avis déposés par les clients après règlement" };
      case "admin-messages":
      case "messages":
        return { title: "Messages", subtitle: "Assistance et messages des dossiers" };
      case "notifications":
        return { title: "Notifications", subtitle: "Événements enregistrés par la plateforme pour votre compte" };
      case "platform-operators":
      case "platform-finance":
      case "platform-moderation":
      case "platform-audit":
      case "support-queue":
        return PLATFORM_TITLES[view];
      case "admin-settings":
        return { title: "Paramètres", subtitle: "Réglages de la plateforme, fonctions activées et journal d’audit" };
      case "admin-warranty":
        return { title: "Garantie", subtitle: "Suivi après intervention et décisions de garantie" };
      case "documents":
        return { title: "Documents", subtitle: "Pièces de l’espace administrateur" };
      case "profile":
        return { title: "Mon compte", subtitle: "Identité de l’opérateur et déconnexion" };
      default:
        return { title: "Espace Super Admin", subtitle: "Administration de la plateforme" };
    }
  })();

  // ---- Views -------------------------------------------------------------------------------
  const renderDashboard = (o: AdminOverview) => {
    // ADM-01 live: lists + their three counts come from the bounded snapshot of the CURRENT role +
    // identity; « Non vérifié » until read (never « aucune … » from an unread or bounded list).
    const snap = demo ? null : shownSnapshot(dash.view, dashIdent);
    const unread = !demo && !snap;
    const { pending, active } = dashboardRows(o);
    const todo: { view: View; label: string }[] = [
      { view: "admin-warranty" as View, n: snap?.counts.open_warranties ?? 0, one: "1 demande de garantie à traiter", many: "demandes de garantie à traiter" },
      { view: "platform-moderation" as View, n: snap?.counts.open_contestations ?? 0, one: "1 avis contesté à examiner", many: "avis contestés à examiner" },
    ].filter((t) => t.n > 0).map((t) => ({ view: t.view, label: t.n === 1 ? t.one : `${t.n} ${t.many}` }));
    const SNAP_KPIS = ["interventions", "active", "pending"];
    const kpis = adminKpis(snap ? { ...o, counts: { ...o.counts, ...snap.counts } } : o).map((k) =>
      unread && SNAP_KPIS.includes(k.id) ? { ...k, value: DASH_COPY.unverified, note: dash.view.phase === "loading" ? DASH_COPY.loading : dash.view.error || DASH_COPY.unverified } : k,
    );
    const unverified = (
      <div className={dashStyles.unverified} role="status" data-admin-dashboard-unverified={dash.view.phase}>
        <strong>{DASH_COPY.unverified}</strong>
        <span>{dash.view.phase === "loading" ? DASH_COPY.loading : dash.view.error}</span>
      </div>
    );
    return (
      <>
        {!demo && (
          <div className={dashStyles.bar} data-admin-dashboard={snap ? "ready" : dash.view.phase}>
            <span>{snap ? DASH_COPY.readAt(snap.captured_at) : dash.view.phase === "loading" ? DASH_COPY.loading : DASH_COPY.unverified}</span>
            <button type="button" className={dashStyles.refresh} onClick={() => void dash.reload()} data-admin-dashboard-refresh="">{DASH_COPY.refresh}</button>
          </div>
        )}
        {mfaInvite}
        {todo.length > 0 && (
          <ul className={dashStyles.todo} aria-label="À traiter" data-admin-todo="">
            {todo.map((t) => (
              <li key={t.view}>
                <button type="button" onClick={() => go(t.view)}>
                  <Icon name="arrow" size={16} />
                  {t.label}
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className={styles.kpis}>
          {kpis.map((k) => (
            <Kpi key={k.id} icon={k.icon} tone={k.tone} label={k.label} value={k.value} note={k.note} />
          ))}
        </div>
        <details className={styles.kpiBasis}>
          <summary>Base de calcul des indicateurs</summary>
          <ul>
            {kpis.map((k) => (
              <li key={k.id}>{k.basis}</li>
            ))}
          </ul>
        </details>
        <div className={styles.columns}>
          <Panel
            title="Validations artisans en attente"
            count={demo ? o.counts.pending_applications : snap?.counts.pending_applications}
            action={
              <button type="button" className={styles.link} onClick={() => go("admin-artisans")}>
                Voir toutes les candidatures
              </button>
            }
          >
            {demo ? (
              <>
                <DataTable
                  caption="Candidatures artisans en attente"
                  rows={pending}
                  keyOf={(a) => a.id}
                  columns={[
                    {
                      key: "name",
                      label: "Artisan",
                      wide: true,
                      render: (a) => <Person name={a.full_name} sub={a.company_name || "Société non renseignée"} />,
                    },
                    { key: "status", label: "Dossier", render: (a) => applicationTag(a.application_status) },
                    {
                      key: "actions",
                      label: "Actions",
                      className: styles.actions,
                      render: (a) => (
                        <button
                          type="button"
                          className={styles.rowAction}
                          aria-label={`Examiner la candidature de ${a.full_name}`}
                          onClick={() => go("admin-artisan", a.id)}
                        >
                          <Icon name="eye" size={15} />
                          <span className={styles.rowActionLabel}>Examiner</span>
                        </button>
                      ),
                    },
                  ]}
                  empty={
                    <Empty icon="shield" title="Aucune candidature soumise">
                      Les dossiers artisans soumis à examen apparaîtront ici.
                    </Empty>
                  }
                />
                <Basis>
                  Dossiers au statut « soumis » {loadedNote(o.capabilities.list_limit).replace("chargés", "artisans chargés")}; le total porte sur toute la plateforme. La date de soumission figure dans le dossier.
                </Basis>
              </>
            ) : !snap ? (
              unverified
            ) : snap.pending.length === 0 && snap.counts.pending_applications === 0 ? (
              <Empty icon="shield" title="Aucune candidature soumise">
                Les dossiers artisans soumis à examen apparaîtront ici.
              </Empty>
            ) : (
              <>
                {snap.pending.length > 0 && (
                  <DataTable
                    caption="Candidatures artisans en attente"
                    rows={snap.pending}
                    keyOf={(a) => a.id}
                    columns={[
                      { key: "name", label: "Artisan", wide: true, render: (a) => <Person name={a.full_name} sub={a.company_name || "Société non renseignée"} /> },
                      { key: "status", label: "Dossier", render: (a) => applicationTag(a.application_status) },
                      { key: "account", label: DASH_COPY.accountDate, render: (a) => date(a.account_created_at) },
                      {
                        key: "actions",
                        label: "Actions",
                        className: styles.actions,
                        render: (a) => (
                          <button type="button" className={styles.rowAction} aria-label={`Examiner la candidature de ${a.full_name}`} onClick={() => go("admin-artisan", a.id)}>
                            <Icon name="eye" size={15} />
                            <span className={styles.rowActionLabel}>Examiner</span>
                          </button>
                        ),
                      },
                    ]}
                    empty={null}
                  />
                )}
                {snap.counts.pending_applications > snap.pending.length && <p className={dashStyles.more} data-admin-dashboard-more-pending="">{DASH_COPY.morePending(snap.counts.pending_applications, snap.pending.length)}</p>}
                <Basis>Six candidatures soumises les plus récentes par date de création du compte (ce n’est pas la date de soumission) ; le total porte sur toute la plateforme.</Basis>
              </>
            )}
          </Panel>
          <Panel
            title="Interventions en cours"
            count={demo ? o.counts.active_interventions : snap?.counts.active_interventions}
            action={
              <button type="button" className={styles.link} onClick={() => go("admin-interventions")}>
                Voir toutes les interventions
              </button>
            }
          >
            {demo ? (
              <>
                {active.length ? (
                  <div className={styles.rowList}>
                    {active.map((i) => (
                      <InterventionRow key={i.id} intervention={i} artisanName={artisanName(i.artisan_id)} onOpen={() => openDossier(i.id)} />
                    ))}
                  </div>
                ) : (
                  <Empty icon="list" title="Aucune intervention en cours">
                    Les dossiers actifs apparaîtront ici dès qu’une demande sera enregistrée.
                  </Empty>
                )}
                <Basis>Six dossiers non clos les plus récents {loadedNote(o.capabilities.list_limit)}. Les noms des clients ne sont pas transmis dans cette vue.</Basis>
              </>
            ) : !snap ? (
              unverified
            ) : snap.active.length === 0 && snap.counts.active_interventions === 0 ? (
              <Empty icon="list" title="Aucune intervention en cours">
                Les dossiers actifs apparaîtront ici dès qu’une demande sera enregistrée.
              </Empty>
            ) : (
              <>
                <div className={styles.rowList}>
                  {snap.active.map((i) => (
                    <InterventionRow key={i.id} intervention={i} artisanName={artisanName(i.artisan_id)} onOpen={() => openDossier(i.id)} />
                  ))}
                </div>
                {snap.counts.active_interventions > snap.active.length && <p className={dashStyles.more}>{DASH_COPY.moreActive(snap.counts.active_interventions, snap.active.length)}</p>}
                <Basis>Six dossiers non clos les plus récents sur toute la plateforme. Les noms des clients se lisent dans chaque dossier.</Basis>
              </>
            )}
          </Panel>
        </div>
      </>
    );
  };

  // Server-paginated directory (contract WEB-PWA-ADMIN-DIRECTORIES-001): does not depend on the
  // overview, which only feeds the labelled fallback list.
  const renderArtisans = () => (
    <ArtisansView
      session={session}
      overview={overview}
      overviewFailed={overviewFailed}
      demo={demo}
      limitNote={limitNote}
      onOpen={(id) => go("admin-artisan", id)}
      onReloadOverview={() => { void load(); void dash.reload(); }}
      reloadingOverview={reloading}
    />
  );

  const renderArtisan = () => (
    <ArtisanDetailView
      key={session.param}
      id={session.param}
      session={session}
      overview={overview}
      overviewFailed={overviewFailed}
      demo={demo}
      onBack={() => go("admin-artisans")}
      onOpenDossier={openDossier}
      onResolvedName={setDetailName}
      onReloadOverview={() => { void load(); void dash.reload(); }}
      reloadingOverview={reloading}
    />
  );

  // Server-paginated list: does not depend on the overview (only artisan names come from it).
  const renderInterventions = () => (
    <InterventionsView
      session={session}
      overview={overview}
      overviewFailed={overviewFailed}
      limitNote={limitNote}
      artisanName={artisanName}
      onOpen={openDossier}
      onReloadOverview={() => { void load(); void dash.reload(); }}
      reloadingOverview={reloading}
    />
  );

  const renderDossier = (interventionId: string) => (
    <DossierView
      key={interventionId}
      id={interventionId}
      session={session}
      overview={overview}
      overviewFailed={overviewFailed}
      onBack={() => go("admin-interventions")}
      artisanName={artisanName}
      onOpenClient={(clientId) => go("admin-clients", clientId)}
      onOpenArtisan={(artisanId) => go("admin-artisan", artisanId)}
    />
  );

  const renderQuotes = () => {
    const quotes = [...session.data.quotes].sort(byNewest);
    const payments = [...session.data.payments].sort(byNewest);
    const interventionOf = (id: string) =>
      session.data.interventions.find((i) => i.id === id) || overview?.interventions.find((i) => i.id === id);
    return (
      <>
        <Panel title="Devis" count={quotes.length} intro="Devis chargés dans l’espace de travail administrateur. Ce sont des devis, pas des factures.">
          <DataTable
            caption="Devis"
            rows={quotes}
            keyOf={(q) => q.id}
            columns={[
              { key: "ref", label: "Référence", render: (q) => <span className={styles.mono}>{quoteRef(q.id)}</span> },
              {
                key: "intervention",
                label: "Intervention",
                wide: true,
                render: (q) => {
                  const i = interventionOf(q.intervention_id);
                  return (
                    <span className={styles.cellStack}>
                      <button type="button" className={styles.link} onClick={() => openDossier(q.intervention_id)}>
                        {shortId(q.intervention_id)}
                      </button>
                      <small>{i ? category(i.category).label : "Dossier non chargé"}</small>
                    </span>
                  );
                },
              },
              { key: "total", label: "Total TTC", render: (q) => <span className={styles.mono}>{money(q.total_cents)}</span> },
              {
                key: "status",
                label: "Statut",
                render: (q) => {
                  const s = QUOTE_STATUS[q.status];
                  return <Tag tone={s?.tone || "neutral"}>{s?.label || q.status}</Tag>;
                },
              },
              { key: "date", label: "Date", render: (q) => date(q.created_at) },
            ]}
            empty={
              <Empty icon="receipt" title="Aucun devis chargé">
                Les devis apparaissent ici lorsqu’ils sont transmis dans l’espace de travail (selon vos droits de lecture).
              </Empty>
            }
          />
        </Panel>
        <Panel title="Règlements" count={payments.length} intro="Règlements Stripe confirmés ou en attente, tels qu’enregistrés sur la plateforme.">
          <DataTable
            caption="Règlements"
            rows={payments}
            keyOf={(p) => p.id}
            columns={[
              {
                key: "quote",
                label: "Devis",
                render: (p) => {
                  const q = session.data.quotes.find((x) => x.id === p.quote_id);
                  return q ? (
                    <button type="button" className={styles.link} onClick={() => openDossier(q.intervention_id)} data-payment-open={q.intervention_id}>
                      {quoteRef(p.quote_id)}
                    </button>
                  ) : (
                    <span className={styles.mono} title="Dossier de ce devis non chargé dans cette vue">{quoteRef(p.quote_id)}</span>
                  );
                },
              },
              { key: "amount", label: "Montant", render: (p) => <span className={styles.mono}>{money(p.total_cents)}</span> },
              {
                key: "status",
                label: "Statut",
                render: (p) => {
                  const s = PAYMENT_STATUS[p.status];
                  return <Tag tone={s?.tone || "neutral"}>{s?.label || p.status}</Tag>;
                },
              },
              { key: "created", label: "Créé", render: (p) => dateTime(p.created_at) },
              { key: "paid", label: "Payé le", render: (p) => (p.paid_at ? dateTime(p.paid_at) : "—") },
            ]}
            empty={
              <Empty icon="euro" title="Aucun règlement chargé">
                Les règlements apparaissent ici une fois confirmés par Stripe.
              </Empty>
            }
          />
        </Panel>
        {/* Invoices, credit notes and the register live in the platform finance space. */}
        <p className="inline-note" data-admin-finance-link="">
          <a className={styles.inlineLink} href="#platform-finance">Factures, avoirs et registre : espace Finance plateforme</a>
        </p>
        {/* Refunds, disputes and commissions are handled in the platform finance space, never here. */}
        <p className="inline-note" data-admin-finance-moved="">
          Remboursements, litiges et commissions : ces actions se traitent dans l’espace « Finance plateforme », selon vos habilitations ; cette vue ne permet aucune action financière.
        </p>
        {platformViewAllowed(session.platformAccess, "platform-finance") ? (
          <p className="inline-note" data-admin-finance-links="">
            <a className={styles.inlineLink} href="#platform-finance">Remboursements et litiges : espace Finance plateforme</a>
            {" · "}
            <a className={styles.inlineLink} href="#platform-finance">Commissions : espace Finance plateforme</a>
          </p>
        ) : (
          <p className="inline-note" data-admin-finance-neutral="">L’accès à l’espace Finance plateforme dépend des habilitations accordées à votre compte.</p>
        )}
      </>
    );
  };

  const renderClients = () => (
    <ClientsView
      session={session}
      overview={overview}
      overviewFailed={overviewFailed}
      limitNote={limitNote}
      onReloadOverview={() => { void load(); void dash.reload(); }}
      reloadingOverview={reloading}
      artisanName={artisanName}
      onOpenDossier={openDossier}
    />
  );

  const renderReviews = () => {
    const reviews = [...session.data.reviews].sort((a, b) => Date.parse(b.created_at || "") - Date.parse(a.created_at || ""));
    const interventionOf = (id: string) =>
      session.data.interventions.find((i) => i.id === id) || overview?.interventions.find((i) => i.id === id);
    const average = reviews.length ? Math.round((reviews.reduce((n, r) => n + r.rating, 0) / reviews.length) * 10) / 10 : null;
    return (
      <>
        <Panel
          title="Avis déposés"
          count={reviews.length}
          intro={average !== null ? `Moyenne ${String(average).replace(".", ",")}/5 sur les ${reviews.length} avis chargés.` : "Aucune moyenne : aucun avis chargé."}
        >
          <DataTable
            caption="Avis"
            rows={reviews}
            keyOf={(r) => r.id}
            columns={[
              {
                key: "intervention",
                label: "Intervention",
                wide: true,
                render: (r) => {
                  const i = interventionOf(r.intervention_id);
                  return (
                    <span className={styles.cellStack}>
                      <button type="button" className={styles.link} onClick={() => openDossier(r.intervention_id)}>
                        {shortId(r.intervention_id)}
                      </button>
                      <small>{i ? `${category(i.category).label} · ${i.city}` : "Dossier non chargé"}</small>
                    </span>
                  );
                },
              },
              {
                key: "rating",
                label: "Note",
                render: (r) => (
                  <span className={styles.mono}>
                    {r.rating}/5 <span className={styles.stars} aria-hidden="true">{"★".repeat(r.rating)}{"☆".repeat(Math.max(0, 5 - r.rating))}</span>
                  </span>
                ),
              },
              { key: "body", label: "Commentaire", wide: true, render: (r) => r.body || <span className={styles.muted}>Sans commentaire</span> },
              { key: "date", label: "Date", render: (r) => (r.created_at ? date(r.created_at) : "—") },
            ]}
            empty={
              <Empty icon="star" title="Aucun avis chargé">
                Les avis sont déposés par les clients après le règlement d’une intervention.
              </Empty>
            }
          />
          <Basis>Avis présents dans l’espace de travail administrateur ; aucun avis n’est inventé ni pondéré.</Basis>
        </Panel>
        <ReviewsModeration session={session} onOpenModeration={() => go("platform-moderation")} />
      </>
    );
  };

  const renderMessages = () => {
    const messages = [...session.data.messages].sort(byNewest).slice(0, 20);
    const interventionOf = (id: string) =>
      session.data.interventions.find((i) => i.id === id) || overview?.interventions.find((i) => i.id === id);
    return (
      <>
        <AssistanceCentre
          session={session}
          ticketId={view === "admin-messages" ? session.param : ""}
          onOpenTicket={(id) => go("admin-messages", id)}
          onBack={() => go("admin-messages")}
          onOpenDossier={openDossier}
          onNavigate={go}
        />
        <Panel title="Messages des dossiers (lecture)" count={messages.length} intro="Vingt derniers messages échangés dans les dossiers chargés, en lecture seule.">
          {messages.length ? (
            <div className={styles.messages}>
              {messages.map((m) => {
                const i = interventionOf(m.intervention_id);
                return (
                  <article className={styles.message} key={m.id}>
                    <header>
                      <strong>{authorLabel(m, i, session.profileId)}</strong>
                      <span>
                        {shortId(m.intervention_id)}
                        {i ? ` · ${category(i.category).label}` : ""} · {dateTime(m.created_at)}
                      </span>
                    </header>
                    <p>{m.body}</p>
                    <button type="button" className={styles.link} onClick={() => openDossier(m.intervention_id)}>
                      Ouvrir le dossier
                    </button>
                  </article>
                );
              })}
            </div>
          ) : (
            <Empty icon="message" title="Aucun message chargé">
              Les échanges entre clients et artisans apparaîtront ici en lecture.
            </Empty>
          )}
        </Panel>
      </>
    );
  };

  const renderSettings = (o: AdminOverview) => {
    const audit = [...o.audit].sort(byNewest);
    return (
      <>
        {/* SYS-09: operational state checked by the server; what the application cannot observe is stated as such. */}
        {mfaInvite}
        <OperationsStatusPanel key={`operations|${session.mutationContext.userId() ?? "-"}|${session.mutationContext.generation()}`} demo={demo} />
        <OperatorProfileEditor key={`${session.mutationContext.userId() ?? "-"}|${session.mutationContext.generation()}`} demo={demo} superAdmin={session.platformAccess?.super_admin === true} context={session.mutationContext} />
        <CoverageEditor key={`coverage|${session.mutationContext.userId() ?? "-"}|${session.mutationContext.generation()}`} demo={demo} context={session.mutationContext} />
        <IndicativePricesAdmin key={`prices|${session.mutationContext.userId() ?? "-"}|${session.mutationContext.generation()}`} demo={demo} context={session.mutationContext} />
        <Panel title="Paramètres de la plateforme" intro="Lecture seule ici : la commission et l’émetteur des factures se règlent dans Finance (paramètres versionnés).">
          <dl className={styles.definitions} style={{ padding: "12px 0 0" }}>
            <FragmentPair term="Taux de commission" value={demo ? `${PLATFORM_COMMISSION_PERCENT} %` : <CommissionRate />} />
            <FragmentPair term="Majoration d’urgence" value={`+${URGENCY_SURCHARGE_PERCENT} %`} />
            <FragmentPair term="TVA par défaut" value="À définir par l’exploitant" />
          </dl>
        </Panel>
        <Panel title="Fonctions activées sur le service" intro="Lecture seule : l’activation de ces fonctions ne se règle pas depuis cette interface.">
          <div className={`${styles.tableWrap} ${styles.capTable}`}>
            <table className={styles.table}>
              <caption className="sr-only">Fonctions activées</caption>
              <thead>
                <tr>
                  <th scope="col">Fonction</th>
                  <th scope="col">Valeur</th>
                </tr>
              </thead>
              <tbody>
                {(
                  [
                    ["Réattribution d’un dossier avant le début des travaux", yesNo(o.capabilities.dispatch_before_quote_acceptance)],
                    ["Remboursements", demo ? yesNo(o.capabilities.refunds) : refundFunctionLabel(session.platformAccess, o.capabilities.refunds)],
                    ["Factures", demo ? yesNo(o.capabilities.invoices) : invoiceFunctionLabel(session.platformAccess, o.capabilities.invoices)],
                    [
                      "Demandes d’assistance",
                      o.capabilities.support_tickets
                        ? "Oui"
                        : session.capabilities.support === "available"
                          ? "Activé par le service d’assistance"
                          : "Non",
                    ],
                  ] as const
                ).map(([label, value]) => (
                  <tr key={label}>
                    <td data-label="Fonction">{label}</td>
                    <td data-label="Valeur">{value}</td>
                  </tr>
                ))}
                <tr>
                  <td data-label="Fonction">Taille des listes</td>
                  <td data-label="Valeur">{o.capabilities.list_limit} derniers enregistrements</td>
                </tr>
              </tbody>
            </table>
          </div>
        </Panel>
        <Panel title="Journal d’audit" count={audit.length} intro={`Aperçu : ${o.capabilities.list_limit} derniers événements des dossiers et des comptes au plus.`}>
          {platformViewAllowed(session.platformAccess, "platform-audit") && (
            <p className={styles.panelBody} data-audit-full-link="">
              <a className={styles.inlineLink} href="#platform-audit">Ouvrir le journal complet (droits, finances, modération et dossiers réunis, toutes les pages)</a>
            </p>
          )}
          <DataTable
            caption="Journal d’audit"
            rows={audit}
            keyOf={(e) => String(e.id)}
            columns={[
              {
                key: "action",
                label: "Action",
                wide: true,
                render: (e) => {
                  const action = auditActionLabel(e.action);
                  return (
                    <span data-audit-code={action.code}>
                      {action.label}
                      {!action.known && <span className={styles.muted}> · code {action.code}</span>}
                    </span>
                  );
                },
              },
              { key: "actor", label: "Acteur", render: (e) => actorLabel(e.actor_id, { selfId: session.profileId, overview: o }) },
              {
                key: "intervention",
                label: "Intervention",
                render: (e) =>
                  e.intervention_id ? (
                    <button type="button" className={styles.link} onClick={() => openDossier(e.intervention_id!)} data-audit-open={e.intervention_id}>
                      {shortId(e.intervention_id)}
                    </button>
                  ) : (
                    "—"
                  ),
              },
              { key: "date", label: "Date", render: (e) => dateTime(e.created_at) },
            ]}
            empty={
              <Empty icon="document" title="Aucun événement d’audit">
                {demo ? "La démonstration n’enregistre pas de journal d’audit." : "Les actions administratives et opérationnelles seront journalisées ici."}
              </Empty>
            }
          />
        </Panel>
      </>
    );
  };

  const renderProfile = () => (
    <div className={styles.detailGrid}>
      <div>
        {mfaInvite}
        <ProfileForm
          name={session.displayName}
          phone={session.profile?.phone || ""}
          role="admin"
          demo={demo}
          busy={session.busy}
          onSubmit={async (values) => {
            await session.updateProfile(values);
          }}
        />
        <InstallPanel />
        <AccountSessionsPanel key={`sessions:${session.mode}:${session.mutationContext.userId() ?? "anon"}:${session.mutationContext.generation()}`} demo={demo} context={session.mutationContext} />
        {/* SYS-09 / PUB-10: the Super Admin's OWN personal data only (same panel and endpoint as every
            account); administered dossiers are never part of it. */}
        <AccountDataPanel
          key={`${session.mode}:${session.mutationContext.userId() ?? "anon"}:${session.mutationContext.generation()}`}
          demo={demo}
          context={session.mutationContext}
          onOpenTicket={(id) => go("support-queue", id)}
          erasureRequests
        />
      </div>
      <aside>
        <Panel title="Rôle Super Admin">
          <div className={styles.panelBody}>
            <p>
              Ce compte administre la plateforme : examen des artisans, lecture de tous les dossiers, réattribution avant le début des travaux, clôture d’un dossier et décisions de garantie. Il n’est ni client, ni artisan, ni propriétaire d’une organisation cliente.
            </p>
            <p className={styles.formNote}>Le rôle est attribué par l’exploitant et ne se modifie pas depuis ce formulaire.</p>
            <div className={styles.actions} style={{ marginTop: 16 }}>
              <button type="button" className="button outline" onClick={() => void session.logout()} disabled={session.busy}>
                <Icon name="logout" size={16} />
                Déconnexion
              </button>
            </div>
          </div>
        </Panel>
      </aside>
    </div>
  );

  let content: ReactNode;
  if (session.loading) content = <Loader />;
  else if (mfa?.step_up_required && view !== "profile")
    content = <PlatformMfaStepUp userId={session.profileId} onVerified={afterMfa} />;
  else
    switch (view) {
      case "admin":
      case "overview":
        content = withOverview(renderDashboard);
        break;
      case "admin-artisans":
        content = renderArtisans();
        break;
      case "admin-artisan":
        content = renderArtisan();
        break;
      case "admin-interventions":
        content = renderInterventions();
        break;
      case "detail":
        content = renderDossier(session.param);
        break;
      case "quote": {
        // A quote id is never opened as a dossier id: unknown here ⇒ honest state, not a wrong page.
        const q = session.data.quotes.find((x) => x.id === session.param);
        content = q ? (
          renderDossier(q.intervention_id)
        ) : (
          <div data-admin-quote-unresolved={session.param}>
            <Empty icon="document" title="Devis non chargé" action={<button type="button" className="button outline" onClick={() => go("admin-quotes")}>Voir les devis chargés</button>}>
              Ce devis ne fait pas partie des données chargées : son dossier ne peut pas être ouvert depuis ce lien. Ouvrez le dossier depuis la liste des interventions.
            </Empty>
          </div>
        );
        break;
      }
      case "admin-quotes":
        content = renderQuotes();
        break;
      case "admin-clients":
        content = renderClients();
        break;
      case "admin-reviews":
        content = renderReviews();
        break;
      case "admin-messages":
      case "messages":
        content = renderMessages();
        break;
      case "notifications":
        content = <NotificationsPage session={session} withTitle={false} />;
        break;
      case "platform-operators":
      case "platform-finance":
      case "platform-moderation":
      case "platform-audit":
      case "support-queue":
        content = <PlatformPage session={session} view={view} withTitle={false} />;
        break;
      case "admin-settings":
        content = withOverview(renderSettings);
        break;
      case "admin-warranty":
        content = (
          <>
            {mfaInvite}
            <WarrantyPolicyEditor key={`${session.mutationContext.userId() ?? "-"}|${session.mutationContext.generation()}`} context={session.mutationContext} demo={demo} />
            <WarrantyPanel demo={demo} role="admin" context={session.mutationContext} onOpenDossier={(id) => go("detail", id)} onChanged={() => { setWarrantyEpoch((n) => n + 1); void dash.reload(); }} />
            {/* ADM-10: corrective dossier of each case (existing dossier only; opens #detail/<id>).
                Re-read after each decision above and after « Actualiser » (the case status decides
                which dossiers may be linked): a pending link command survives in the tab store. */}
            <WarrantyCorrectivePanel
              key={`corrective|${session.mutationContext.userId() ?? "-"}|${session.mutationContext.generation()}|${warrantyEpoch}|${loadedAt?.getTime() ?? 0}`}
              context={session.mutationContext}
              superAdmin={session.platformAccess?.super_admin === true}
              onOpenDossier={(id) => go("detail", id)}
              demo={demo}
            />
          </>
        );
        break;
      case "documents":
        content = (
          <DocumentManager live={session.mode === "live"} profileId={session.profileId} documents={session.data.documents} interventions={session.data.interventions} demo={demo} onRefresh={session.refresh} />
        );
        break;
      case "profile":
        content = renderProfile();
        break;
      default:
        content = <Forbidden onHome={() => go("admin")} />;
    }

  // Same source for the badge and the page it opens; nothing is shown while the count is unknown.
  const navCounts: Partial<Record<View, { n: number; one: string; many: string }>> = {
    "admin-artisans": { n: waiting?.pending_applications ?? overview?.counts.pending_applications ?? 0, one: "candidature à examiner", many: "candidatures à examiner" },
    "admin-warranty": { n: waiting?.open_warranties ?? 0, one: "demande de garantie à traiter", many: "demandes de garantie à traiter" },
    "platform-moderation": { n: waiting?.open_contestations ?? 0, one: "avis contesté à examiner", many: "avis contestés à examiner" },
  };
  return (
    <ThemeSurface className={theme.adminSkin}>
    <div className={styles.space}>
      <aside
        id="admin-sidebar"
        className={`${styles.sidebar} ${menuOpen ? styles.open : ""}`}
        aria-label="Navigation Super Admin"
        inert={isNarrow && !menuOpen}
      >
        <div className={styles.sidebarTop}>
          {isNarrow ? <strong>Administration</strong> : <Brand compact />}
          <button type="button" className={styles.closeButton} onClick={closeMenu} aria-label="Fermer le menu">
            <Icon name="close" size={18} />
          </button>
        </div>
        <nav className={styles.nav} aria-label="Sections de l’administration">
          {[...NAV, ...platformEntries(session.platformAccess, (v) => canAccess(v, session.role, session.mode))].map((item, index) => (
            <button
              type="button"
              key={item.view}
              ref={index === 0 ? firstNav : undefined}
              className={styles.navItem}
              aria-current={activeNav === item.view ? "page" : undefined}
              onClick={() => go(item.view)}
            >
              <Icon name={item.icon} size={18} />
              {item.label}
              {(() => {
                const c = navCounts[item.view];
                return c && c.n > 0 ? (
                  <span className={styles.navCount} data-nav-count={item.view}>
                    <span aria-hidden="true">{c.n}</span>
                    <span className="sr-only">{`${c.n} ${c.n > 1 ? c.many : c.one}`}</span>
                  </span>
                ) : null;
              })()}
            </button>
          ))}
        </nav>
        {demo && (
          <div className={styles.roleSwitch}>
            <label htmlFor="admin-demo-role">Explorer un autre rôle (démonstration)</label>
            <select id="admin-demo-role" value={session.role} onChange={(e) => session.setDemoRole(e.target.value as Role)}>
              {(Object.keys(ROLE_NAMES) as Role[]).map((r) => (
                <option key={r} value={r}>
                  {ROLE_NAMES[r]}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className={styles.account}>
          <button type="button" className={styles.accountButton} aria-current={view === "profile" ? "page" : undefined} onClick={() => go("profile")}>
            <span className="avatar">{initials(session.displayName) || "SA"}</span>
            <span>
              <strong>{session.displayName}</strong>
              <small>Super Admin</small>
            </span>
          </button>
          <button type="button" className="button outline" onClick={() => void session.logout()} disabled={session.busy}>
            <Icon name="logout" size={16} />
            Déconnexion
          </button>
        </div>
      </aside>
      {menuOpen && <div className={styles.overlay} onClick={closeMenu} aria-hidden="true" />}
      <div className={styles.main} inert={isNarrow && menuOpen}>
        {demo && <DemoBanner session={session} />}
        <header className={styles.header}>
          <button
            type="button"
            ref={menuButton}
            className={styles.menuButton}
            aria-expanded={menuOpen}
            aria-controls="admin-sidebar"
            aria-label="Ouvrir le menu"
            onClick={() => setMenuOpen(true)}
          >
            <Icon name="menu" size={20} />
          </button>
          <div className={styles.heading}>
            <h1>{heading.title}</h1>
            <p>{heading.subtitle}</p>
          </div>
          <div className={styles.tools}>

            <HeaderBell session={session} />
            <span className={styles.chip} role="status">
              <Icon name="clock" size={16} />
              {loadedAt ? `Données au ${dateTime(loadedAt.toISOString())}` : reloading ? "Lecture des données…" : "Données non chargées"}
            </span>
            <button type="button" className="button outline" aria-label={reloading ? "Actualisation…" : "Actualiser"} onClick={() => { void load(); void dash.reload(); }} disabled={reloading}>
              <Icon name="refresh" size={16} />
              <span className={styles.refreshLabel}>{reloading ? "Actualisation…" : "Actualiser"}</span>
            </button>
          </div>
        </header>
        <main id="main" className={`${styles.content} ${floatingNav.reserve}`}>
          <Alerts error={session.error} notice={session.notice} onClearError={() => session.setError("")} onClearNotice={() => session.setNotice("")} action={session.feedbackAction} />
          {staleNote && overview && (
            <p className={styles.stale} role="status">
              {staleNote}
            </p>
          )}
          {content}
        </main>
      </div>
    </div>
      <nav className={floatingNav.nav} aria-label="Navigation rapide administration" inert={isNarrow && menuOpen}>
        <button type="button" onClick={() => go("admin-interventions")} aria-current={view === "admin-interventions" ? "page" : undefined}><Icon name="list" size={20} />Dossiers</button>
        <button type="button" onClick={() => go("admin-artisans")} aria-current={view === "admin-artisans" ? "page" : undefined}><Icon name="users" size={20} />Artisans</button>
        <button type="button" onClick={() => go("platform-finance")} aria-current={view === "platform-finance" ? "page" : undefined}><Icon name="euro" size={20} />Finance</button>
        <button type="button" onClick={() => setMenuOpen(true)} aria-label="Ouvrir le menu complet"><Icon name="menu" size={20} />Menu</button>
      </nav>
    </ThemeSurface>
  );
}

/** ADM-02: opens one supporting document through the existing private link (GET /api/documents?id=),
 *  with the operator's own rights (the server decides); nothing is cached or exposed in the page. */
function CredentialDocumentOpen({ documentId, context }: { documentId: string; context: { generation(): number; userId(): string | null } }) {
  const [state, setState] = useState<"idle" | "opening" | "error">("idle");
  const [message, setMessage] = useState("");
  const inFlight = useRef(false);
  async function open() {
    if (inFlight.current) return;
    const user = context.userId();
    const generation = context.generation();
    if (!user) return;
    inFlight.current = true;
    setState("opening");
    const current = () => user === context.userId() && generation === context.generation();
    try {
      const result = await api<{ url: string }>(`/api/documents?id=${encodeURIComponent(documentId)}`, undefined, "GET");
      if (!current()) return;
      if (typeof result?.url !== "string" || !result.url.startsWith("https://")) throw new Error("Le lien de téléchargement est indisponible.");
      window.open(result.url, "_blank", "noopener,noreferrer");
      setState("idle");
    } catch (e) {
      if (!current()) return;
      setMessage((e as Error).message || "Le justificatif n’a pas pu être ouvert.");
      setState("error");
    } finally {
      inFlight.current = false;
    }
  }
  return (
    <span>
      <button type="button" className="text-button" data-credential-document-open={documentId} disabled={state === "opening"} onClick={() => void open()} style={{ minHeight: 44 }}>
        {state === "opening" ? "Ouverture…" : state === "error" ? "Réessayer l’ouverture" : "Ouvrir le justificatif"}
      </button>
      {state === "error" && (
        <span role="alert" className="form-error">
          {" "}
          {message}
        </span>
      )}
    </span>
  );
}

type DossierRead = { id: string; available: boolean; approvalBlockers?: string[] };
// Read-only artisan dossier for the operator: company, zone, skills and credentials.
function ArtisanDossierPanel({
  session,
  userId,
  summary,
  revision,
  onDossierRead,
}: {
  onDossierRead: (state: DossierRead) => void;
  /** Changes after a decision: the dossier is read again. */
  revision: number;
  session: Session;
  userId: string;
  summary: Pick<ArtisanRow, "company_name" | "application_status" | "refused">;
}) {
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const [dossier, setDossier] = useState<ArtisanDossier | null | undefined>(undefined);
  const [reloadKey, setReloadKey] = useState(0);
  useEffect(() => {
    let active = true;
    setDossier(undefined);
    onDossierRead({ id: userId, available: false });
    void sessionRef.current.loadArtisanDossier(userId).then((result) => {
      if (active) { setDossier(result); onDossierRead({ id: userId, available: Boolean(result?.artisan_profile), approvalBlockers: result?.application_blockers?.approval ?? [] }); }
    });
    return () => {
      active = false;
    };
  }, [userId, reloadKey, revision, session.data, onDossierRead]);

  const profile = dossier?.artisan_profile ?? null;
  const today = todayIso();
  const documentName = (documentId: string) =>
    session.data.documents.find((d) => d.id === documentId)?.name || `Pièce ${shortUser(documentId)}`;

  let body: ReactNode;
  if (dossier === undefined) {
    body = (
      <div className={styles.panelBody}>
        <Loader label="Lecture du dossier…" />
      </div>
    );
  } else if (dossier === null) {
    body = (
      <div className={styles.panelBody}>
        <Unavailable title="Dossier de l’artisan" state={session.capabilities.artisan}>
          <div className={styles.actions} style={{ marginTop: 12 }}>
            <button type="button" className="button outline" onClick={() => setReloadKey((k) => k + 1)}>
              <Icon name="refresh" size={16} />
              Réessayer la lecture
            </button>
          </div>
        </Unavailable>
      </div>
    );
  } else if (!profile) {
    body = (
      <>
        <dl className={styles.definitions}>
          <dt>Société</dt>
          <dd>{summary.company_name || "Non renseignée"}</dd>
          <dt>État du dossier</dt>
          <dd>{applicationTag(summary.application_status, summary.refused)}</dd>
        </dl>
        <Empty icon="document" title={session.mode === "demo" ? "Dossier non présenté en démonstration" : "Dossier non constitué"}>
          {session.mode === "demo" ? "Les informations et justificatifs de cet artisan ne sont pas fournis dans cette démonstration. Son approbation reste indisponible depuis cette fiche." : "L’artisan n’a pas encore enregistré son dossier (société, SIRET, adresse, zone, compétences). Rien n’est à examiner pour l’instant."}
        </Empty>
      </>
    );
  } else {
    const skills = profile.categories.map((c) => CATEGORIES.find((k) => k.id === c)?.label || c);
    body = (
      <>
        <dl className={styles.definitions}>
          <dt>Société</dt>
          <dd>{profile.company_name || "Non renseignée"}</dd>
          <dt>SIRET</dt>
          <dd><SiretValue siret={profile.siret} /></dd>
          <dt>Statut juridique</dt>
          <dd>{profile.legal_status || "Non renseigné"}</dd>
          <dt>Effectif</dt>
          <dd>{profile.employee_count > 0 ? `${profile.employee_count} personne${profile.employee_count > 1 ? "s" : ""}` : "Non renseigné"}</dd>
          <dt>Adresse</dt>
          <dd>{profile.address || "Non renseignée"}</dd>
          <dt>Zone d’intervention</dt>
          <dd>{profile.postal_codes.length ? profile.postal_codes.join(", ") : "Aucun code postal déclaré"}</dd>
          <dt>Compétences</dt>
          <dd>
            {skills.length ? (
              <span className={styles.tagList}>
                {skills.map((label) => (
                  <Tag key={label} tone="blue">
                    {label}
                  </Tag>
                ))}
              </span>
            ) : (
              "Aucune compétence déclarée"
            )}
          </dd>
          <dt>Disponibilité</dt>
          <dd>{profile.available ? <Tag tone="green">Disponible</Tag> : <Tag tone="neutral">Indisponible</Tag>}</dd>
          <dt>État du dossier</dt>
          <dd>{applicationTag(profile.application_status, summary.refused)}</dd>
          <dt>Soumis le</dt>
          <dd>{profile.submitted_at ? dateTime(profile.submitted_at) : "Pas encore soumis"}</dd>
        </dl>
        <div className={styles.panelBody}>
          <h3 className={styles.subheading}>Justificatifs reliés</h3>
          {/* SYS-06: validity (expired / expiring soon) and versions (current / replaced) per kind. */}
          <CredentialValidityOverview credentials={dossier.credentials} today={today} audience="admin" documentName={(id) => (id ? documentName(id) : null)} />
          <RetentionNotice audience="admin" demo={session.mode === "demo"} />
          {dossier.credentials.length ? (
            <ul className={styles.credList}>
              {dossier.credentials.map((c) => {
                const expired = Boolean(c.expires_on && c.expires_on < today);
                const replaced = dossier.credentials.some((other) => other.kind === c.kind && other.id !== c.id && Date.parse(other.created_at) > Date.parse(c.created_at));
                return (
                  <li key={c.id} className={styles.credRow}>
                    <Icon name="document" size={18} />
                    <div>
                      <strong>{CREDENTIAL_LABEL[c.kind] || CREDENTIAL_LABEL.other}</strong>
                      <span>{documentName(c.document_id)}</span>
                      {session.mode !== "demo" && <CredentialDocumentOpen documentId={c.document_id} context={session.mutationContext} />}
                      <span>
                        {c.expires_on
                          ? `${expired ? "Expiré le" : "Expire le"} ${date(c.expires_on)}`
                          : "Sans date d’expiration"}
                        {" · relié le "}
                        {date(c.created_at)}
                      </span>
                      {/* ART-03 / ADM-02: decision form only when the server says can_review. */}
                      <CredentialReviewPanel credentialId={c.id} mode="admin" context={session.mutationContext} demo={session.mode === "demo"} />
                    </div>
                    {replaced ? <Tag tone="neutral">Version remplacée</Tag> : expired ? <Tag tone="amber">Expiré</Tag> : <Tag tone="neutral">Version en vigueur</Tag>}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className={styles.formNote}>Aucun justificatif relié. L’artisan les ajoute depuis son espace « Mes documents ».</p>
          )}
          <p className={styles.formNote}>
            Un justificatif transmis n’est pas validé automatiquement : chaque pièce reçoit votre décision, qui n’approuve pas à elle seule la candidature.
          </p>
        </div>
      </>
    );
  }
  return <Panel title="Entreprise et dossier">{body}</Panel>;
}
/** Show the checkout rate first, with the versioned setting as a fallback. */
function CommissionRate() {
  const [text, setText] = useState("Lecture du taux…");
  useEffect(() => {
    let active = true;
    api<{ config: { commission: { setting_bps: number | null; checkout_bps: number | null } } }>("/api/platform-operations/finance", undefined, "GET").then(
      ({ config }) => {
        const rate = config.commission.checkout_bps ?? config.commission.setting_bps;
        if (active) setText(rate == null ? "Non configuré" : `${(rate / 100).toLocaleString("fr-FR")} %`);
      },
      () => active && setText("Consultable dans Finance, selon vos habilitations"),
    );
    return () => { active = false; };
  }, []);
  return <>{text}</>;
}
function FragmentPair({ term, value }: { term: string; value: ReactNode }) {
  return (
    <>
      <dt>{term}</dt>
      <dd>{value}</dd>
    </>
  );
}

// ---- Artisans ------------------------------------------------------------------------------
// Row shape shared by the directory projection and the bounded overview list.
type ArtisanRow = {
  id: string;
  full_name: string;
  phone?: string | null;
  artisan_approved?: boolean;
  created_at?: string | null;
  company_name?: string | null;
  application_status?: ArtisanApplicationStatus | null;
  /** The latest recorded decision is a refusal (the dossier itself has no refused status). */
  refused?: boolean;
};
type ApprovedFilter = "" | "true" | "false";

function ArtisanTable<T extends ArtisanRow>({ rows, caption, onOpen }: { rows: T[]; caption: string; onOpen: (id: string) => void }) {
  return (
    <DataTable
      caption={caption}
      rows={rows}
      keyOf={(a) => a.id}
      columns={[
        { key: "name", label: "Artisan", wide: true, render: (a) => <Person name={a.full_name} sub={a.created_at ? `Inscrit le ${date(a.created_at)}` : undefined} /> },
        { key: "company", label: "Société", render: (a) => a.company_name || "—" },
        { key: "status", label: "Dossier", render: (a) => applicationTag(a.application_status, a.refused) },
        {
          key: "approved",
          label: "Approuvé",
          render: (a) => (
            <span className={styles.badges}>
              {a.artisan_approved ? "Oui" : "Non"}
              {a.artisan_approved ? <Tag tone="green">Missions ouvertes</Tag> : <Tag tone="neutral">Missions fermées</Tag>}
            </span>
          ),
        },
        {
          key: "actions",
          label: "Actions",
          render: (a) => (
            <button type="button" className={styles.rowAction} onClick={() => onOpen(a.id)}>
              <Icon name="eye" size={15} />
              Examiner
            </button>
          ),
        },
      ]}
      empty={null}
    />
  );
}

// Server-paginated artisan directory. The bounded overview list only appears, labelled as such,
// when the directory is unavailable; the decisions block below is the existing administration.
function ArtisansView({
  session,
  overview,
  overviewFailed,
  demo,
  limitNote,
  onOpen,
  onReloadOverview,
  reloadingOverview,
}: {
  session: Session;
  overview: AdminOverview | null;
  overviewFailed: boolean;
  demo: boolean;
  limitNote: string;
  onOpen: (id: string) => void;
  onReloadOverview: () => void;
  reloadingOverview: boolean;
}) {
  const directory = useDirectory(session, "artisans");
  const [showBounded, setShowBounded] = useState(false);
  const approved: ApprovedFilter =
    directory.filters.approved === undefined ? "" : directory.filters.approved ? "true" : "false";
  const filtering = Boolean(directory.filters.q || directory.filters.approved !== undefined);
  const boundedLabel = `${overview?.capabilities.list_limit ?? 100} derniers artisans chargés`;

  let body: ReactNode;
  if (directory.page === undefined) {
    body = <Loader label="Chargement des artisans…" />;
  } else if (directory.page === null) {
    body = (
      <DirectoryUnavailable
        title="Annuaire des artisans indisponible"
        state={session.capabilities.adminDirectory}
        onRetry={directory.retry}
        fallbackLabel={`Afficher les ${boundedLabel}`}
        fallbackShown={showBounded}
        onFallback={() => setShowBounded(true)}
      />
    );
  } else if (!directory.rows.length) {
    body = (
      <DirectoryEmpty
        directory={directory}
        filtering={filtering}
        icon="users"
        texts={{
          gone: "Cette page ne contient plus d’artisan",
          noMatch: "Aucun artisan ne correspond",
          none: "Aucun artisan inscrit",
          noneText: "Les inscriptions artisans apparaîtront ici.",
        }}
      />
    );
  } else {
    body = <ArtisanTable rows={directory.rows} caption="Annuaire des artisans" onOpen={onOpen} />;
  }

  return (
    <>
      <Panel title="Artisans inscrits" count={directory.page?.page.total}>
        <form className={styles.filters} onSubmit={directory.submitSearch} noValidate>
          <DirectorySearch id="admin-artisan-search" label="Recherche par nom" placeholder="Nom de l’artisan" directory={directory} />
          <Segments
            label="Approbation"
            value={approved}
            options={[
              ["", "Tous"],
              ["true", "Approuvés"],
              ["false", "Non approuvés"],
            ]}
            onChange={(v) => directory.restart({ approved: v === "" ? undefined : v === "true" })}
          />
          <PageSizeSelect label="Artisans par page" directory={directory} />
          <button type="button" className={styles.link} onClick={directory.reset}>
            <Icon name="refresh" size={15} />
            Réinitialiser
          </button>
          <DirectorySearchHelp id="admin-artisan-search" directory={directory} />
        </form>
        {body}
        <DirectoryPager directory={directory} noun={{ one: "artisan", many: "artisans" }} />
        <Basis>
          Nombre total compté sur l’ensemble des artisans inscrits selon les filtres, pas seulement sur la page affichée. La recherche porte sur le nom, pas sur la société. Les inscriptions ou modifications survenues pendant la consultation n’apparaissent qu’après une actualisation.
        </Basis>
      </Panel>
      {showBounded && (
        <BoundedArtisansView
          overview={overview}
          overviewFailed={overviewFailed}
          overviewState={session.capabilities.adminOverview}
          limitNote={limitNote}
          label={boundedLabel}
          onOpen={onOpen}
          onHide={() => setShowBounded(false)}
          onReload={onReloadOverview}
          reloading={reloadingOverview}
        />
      )}
      <Panel
        title="Décisions d’approbation et suspension"
        intro="Approuver ouvre l’accès aux missions après vérification du dossier ; suspendre ferme les nouvelles missions et la saisie sur les chantiers. L’annuaire ci-dessus est relu après chaque décision."
        action={
          <button
            type="button"
            className={styles.link}
            onClick={() => {
              directory.retry();
              onReloadOverview();
            }}
            disabled={reloadingOverview}
          >
            <Icon name="refresh" size={15} />
            {reloadingOverview ? "Actualisation…" : "Actualiser les données"}
          </button>
        }
      >
        <div className={styles.embedded}>
          <ArtisanAdministration
            demo={demo}
            onDecided={() => {
              directory.retry();
              onReloadOverview();
            }}
          />
        </div>
      </Panel>
    </>
  );
}

// Fallback when the directory is unavailable: the bounded overview list, filtered in the browser
// and labelled as such. Never presented as the complete directory, never with a total.
function BoundedArtisansView({
  overview,
  overviewFailed,
  overviewState,
  limitNote,
  label,
  onOpen,
  onHide,
  onReload,
  reloading,
}: {
  overview: AdminOverview | null;
  overviewFailed: boolean;
  overviewState: Session["capabilities"]["adminOverview"];
  limitNote: string;
  label: string;
  onOpen: (id: string) => void;
  onHide: () => void;
  onReload: () => void;
  reloading: boolean;
}) {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<"all" | "none" | ArtisanApplicationStatus>("all");
  const artisans = overview?.artisans;
  const rows = useMemo(() => {
    const q = searchFold(search.trim());
    return (artisans || [])
      .filter((a) => {
        if (status === "none" && a.application_status) return false;
        if (status !== "all" && status !== "none" && a.application_status !== status) return false;
        if (!q) return true;
        return searchFold(a.full_name).includes(q) || searchFold(a.company_name || "").includes(q);
      })
      .sort((a, b) => Date.parse(b.created_at || "") - Date.parse(a.created_at || ""));
  }, [artisans, search, status]);
  return (
    <BoundedPanel
      label={label}
      overview={overview}
      overviewFailed={overviewFailed}
      overviewState={overviewState}
      onHide={onHide}
      onReload={onReload}
      reloading={reloading}
      count={(o) => o.artisans.length}
      intro={(o) => `Liste de secours : les ${o.capabilities.list_limit} derniers artisans chargés au plus, filtrés dans le navigateur. Elle n’est pas exhaustive et n’affiche aucun total.`}
    >
      {(o) => (
        <>
          <div className={styles.filters}>
            <label className={styles.filter}>
              Recherche (nom ou société)
              <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Nom de l’artisan ou de la société" maxLength={100} />
            </label>
            <label className={styles.filter}>
              État du dossier
              <select value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
                <option value="all">Tous les états</option>
                {(Object.keys(APPLICATION) as ArtisanApplicationStatus[]).map((s) => (
                  <option key={s} value={s}>
                    {APPLICATION[s].label}
                  </option>
                ))}
                <option value="none">Aucun dossier</option>
              </select>
            </label>
          </div>
          {rows.length ? (
            <ArtisanTable rows={rows} caption={label} onOpen={onOpen} />
          ) : o.artisans.length ? (
            <Empty icon="search" title="Aucun artisan chargé ne correspond">
              Modifiez la recherche ou l’état du dossier ; seuls les derniers artisans chargés sont parcourus.
            </Empty>
          ) : (
            <Empty icon="users" title="Aucun artisan chargé">
              La vue d’ensemble n’a transmis aucun artisan.
            </Empty>
          )}
          <Basis>{limitNote}</Basis>
        </>
      )}
    </BoundedPanel>
  );
}

// Shared chrome of the fallback lists: hide link, loading and unavailable states of the overview.
function BoundedPanel({
  label,
  overview,
  overviewFailed,
  overviewState,
  onHide,
  onReload,
  reloading,
  count,
  intro,
  children,
}: {
  label: string;
  overview: AdminOverview | null;
  overviewFailed: boolean;
  overviewState: Session["capabilities"]["adminOverview"];
  onHide: () => void;
  onReload: () => void;
  reloading: boolean;
  count: (o: AdminOverview) => number;
  intro: (o: AdminOverview) => string;
  children: (o: AdminOverview) => ReactNode;
}) {
  const hide = (
    <button type="button" className={styles.link} onClick={onHide}>
      Masquer cette liste
    </button>
  );
  if (!overview) {
    return (
      <Panel title={label} action={hide}>
        {overviewFailed ? (
          <div className={styles.panelBody}>
            <Unavailable title="Derniers enregistrements chargés indisponibles" state={overviewState}>
              <div className={styles.actions} style={{ marginTop: 12 }}>
                <button type="button" className="button outline" onClick={onReload} disabled={reloading}>
                  <Icon name="refresh" size={16} />
                  {reloading ? "Actualisation…" : "Réessayer"}
                </button>
              </div>
            </Unavailable>
          </div>
        ) : (
          <Loader label="Chargement des derniers enregistrements…" />
        )}
      </Panel>
    );
  }
  return (
    <Panel title={label} count={count(overview)} action={hide} intro={intro(overview)}>
      {children(overview)}
    </Panel>
  );
}

// Admin reading of one artisan. The header comes from the bounded overview when it holds the
// artisan, otherwise from the directory detail; the full dossier stays ArtisanDossierPanel.
function ArtisanDetailView({
  id,
  session,
  overview,
  overviewFailed,
  demo,
  onBack,
  onOpenDossier,
  onResolvedName,
  onReloadOverview,
  reloadingOverview,
}: {
  id: string;
  session: Session;
  overview: AdminOverview | null;
  overviewFailed: boolean;
  demo: boolean;
  onBack: () => void;
  onOpenDossier: (id: string) => void;
  onResolvedName: (name: string) => void;
  onReloadOverview: () => void;
  reloadingOverview: boolean;
}) {
  const [dossierRead, setDossierRead] = useState<DossierRead | null>(null);
  const [revision, setRevision] = useState(0);
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const fromOverview = overview?.artisans.find((a) => a.id === id);
  // The overview row carries no registration date: the directory item (same source as the list's
  // « Inscrit le ») is read for it too, so the detail never says « Date non transmise » for a known date.
  const needsItem = !fromOverview || !fromOverview.created_at;
  // undefined = loading, null = absent (404) or directory unavailable.
  const [item, setItem] = useState<DirectoryArtisan | null | undefined>(undefined);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!needsItem) return;
    let active = true;
    // The record already shown stays in place while it is read again (after a decision for example).
    setItem((shown) => (shown?.id === id ? shown : undefined));
    void sessionRef.current.loadAdminDirectoryItem("artisans", id).then((result) => {
      if (active) setItem(result);
    });
    return () => {
      active = false;
    };
  }, [id, needsItem, attempt, session.data]);
  const nameRef = useRef(onResolvedName);
  nameRef.current = onResolvedName;
  const resolvedName = fromOverview ? "" : item?.full_name ?? "";
  useEffect(() => {
    nameRef.current(resolvedName);
    return () => nameRef.current("");
  }, [resolvedName]);

  const artisan: ArtisanRow | undefined = fromOverview ? (fromOverview.created_at || !item ? fromOverview : { ...fromOverview, created_at: item.created_at }) : item ?? undefined;
  const back = (
    <button type="button" className={styles.backLink} onClick={onBack}>
      <Icon name="back" size={16} />
      Retour aux artisans
    </button>
  );
  if (!artisan && item === undefined)
    return (
      <>
        {back}
        <Loader label="Recherche de l’artisan…" />
      </>
    );
  if (!artisan) {
    const state = session.capabilities.adminDirectory;
    return (
      <>
        {back}
        <Empty
          icon="person"
          title="Artisan introuvable"
          action={
            <button type="button" className="button outline" onClick={() => setAttempt((n) => n + 1)}>
              <Icon name="refresh" size={16} />
              Réessayer
            </button>
          }
        >
          Cette fiche artisan est introuvable, ou l’annuaire n’a pas répondu. Revenez à la liste pour choisir un artisan.
        </Empty>
        {state !== "available" && <Unavailable title="Annuaire des artisans" state={state} />}
      </>
    );
  }
  const missions = overview ? overview.interventions.filter((i) => i.artisan_id === artisan.id).sort(byNewest) : [];
  // The database refuses an approval while a document is missing, expired or refused: said before the click.
  const missing = artisan.application_status === "submitted" ? applicationBlockersText(dossierRead?.approvalBlockers ?? []) : "";
  const approvalBlockedReason =
    dossierRead?.id !== id || !dossierRead.available
      ? "Approbation et réactivation indisponibles tant que le dossier de cet artisan n’est pas constitué et lisible."
      : missing
        ? `Cette candidature ne peut pas encore être approuvée : ${missing}. Demandez des corrections à l’artisan.`
        : undefined;
  return (
    <>
      {back}
      <div className={styles.detailGrid}>
        <div>
          <Panel title="Identité">
            <dl className={styles.definitions}>
              <dt>Nom</dt>
              <dd>{artisan.full_name}</dd>
              {artisan.phone && (
                <>
                  <dt>Téléphone</dt>
                  <dd>{artisan.phone}</dd>
                </>
              )}
              <dt>Approbation</dt>
              <dd>{artisan.artisan_approved ? <Tag tone="green">Approuvé</Tag> : <Tag tone="amber">Non approuvé</Tag>}</dd>
              <dt>Société</dt>
              <dd>{artisan.company_name || "Non renseignée"}</dd>
              <dt>État du dossier</dt>
              <dd>{applicationTag(artisan.application_status, artisan.refused)}</dd>
              <dt>Inscription</dt>
              <dd>{artisan.created_at ? date(artisan.created_at) : "Date non transmise"}</dd>
              <dt>Code du compte</dt>
              <dd className={styles.mono}>{shortUser(artisan.id)}</dd>
            </dl>
            {!fromOverview && <Basis>Fiche lue dans l’annuaire : cet artisan ne figure pas parmi les derniers enregistrements de la vue d’ensemble.</Basis>}
          </Panel>
          <ArtisanDossierPanel session={session} userId={artisan.id} summary={artisan} revision={revision} onDossierRead={setDossierRead} />
          <Panel title="Règles d’approbation">
            <ul className={styles.rules}>
              <li>L’approbation exige un dossier soumis par l’artisan (société, SIRET, adresse, zone et compétences) et ses trois pièces : inscription au registre, assurance professionnelle, qualification en électricité.</li>
              <li>Toute modification du dossier par l’artisan remet son approbation à zéro : le dossier repasse en brouillon.</li>
              <li>La suspension bloque l’accès aux nouvelles missions et les écritures terrain (étape de déplacement, compte rendu).</li>
            </ul>
          </Panel>
          <Panel title={`Interventions de ${artisan.full_name}`} count={overview ? missions.length : undefined}>
            {!overview ? (
              overviewFailed ? (
                <div className={styles.panelBody}>
                  <Unavailable title="Interventions de l’artisan indisponibles" state={session.capabilities.adminOverview}>
                    <div className={styles.actions} style={{ marginTop: 12 }}>
                      <button type="button" className="button outline" onClick={onReloadOverview} disabled={reloadingOverview}>
                        <Icon name="refresh" size={16} />
                        {reloadingOverview ? "Actualisation…" : "Réessayer"}
                      </button>
                    </div>
                  </Unavailable>
                </div>
              ) : (
                <Loader label="Chargement des derniers dossiers…" />
              )
            ) : missions.length ? (
              <div className={styles.rowList}>
                {missions.map((i) => (
                  <InterventionRow key={i.id} intervention={i} artisanName={artisan.full_name} onOpen={() => onOpenDossier(i.id)} />
                ))}
              </div>
            ) : (
              <Empty icon="list" title="Aucune intervention attribuée">
                Aucun dossier parmi les {overview.capabilities.list_limit} derniers chargés n’est attribué à cet artisan.
              </Empty>
            )}
            {overview && <Basis>Dossiers attribués à cet artisan parmi les {overview.capabilities.list_limit} derniers chargés ; la liste complète de ses interventions n’est pas transmise.</Basis>}
          </Panel>
        </div>
        <aside>
          <Panel title="Décision">
            <div className={styles.highlight}>
              <Icon name="info" size={16} />
              <span>
                Les décisions ci-dessous concernent uniquement {artisan.full_name}. Vérifiez son dossier avant de confirmer.
              </span>
            </div>
            <div className={styles.embedded}>
              <ArtisanAdministration key={artisan.id} demo={demo} artisanId={artisan.id} approvalBlockedReason={approvalBlockedReason} viewerId={session.profileId} onDecided={() => { setRevision((n) => n + 1); setAttempt((n) => n + 1); onReloadOverview(); }} />
            </div>
          </Panel>
        </aside>
      </div>
    </>
  );
}

// ---- Interventions -------------------------------------------------------------------------
const PAGE_SIZES = [25, 50, 100] as const;
type PageSize = (typeof PAGE_SIZES)[number];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Contract rule for the search text: Unicode letters (accents included), digits, spaces, hyphens
// and apostrophes, 2 to 80 characters once whitespace is collapsed. Built from a string so the
// compiler target does not matter; every current browser supports Unicode property escapes.
const SEARCH_RE = new RegExp("^[\\p{L}\\p{M}\\p{N} '’-]+$", "u");
type SearchCheck = { ok: true; value: string } | { ok: false; error: string };
function checkSearch(raw: string): SearchCheck {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, value: "" };
  // A full dossier identifier is sent untouched: it is read as an exact reference.
  if (UUID_RE.test(trimmed)) return { ok: true, value: trimmed };
  // « #C5829D » is the reference as people write it.
  const value = trimmed.replace(/^#\s*/, "").replace(/\s+/g, " ");
  if (value.length < 2) return { ok: false, error: "Saisissez au moins 2 caractères." };
  if (value.length > 80) return { ok: false, error: "La recherche est limitée à 80 caractères." };
  if (!SEARCH_RE.test(value))
    return {
      ok: false,
      error: "Seuls les lettres, chiffres, espaces, tirets et apostrophes sont acceptés.",
    };
  return { ok: true, value };
}
type ListFilters = { status: "" | Status; category: "" | Category; urgency: "" | Urgency; q: string };
const NO_FILTERS: ListFilters = { status: "", category: "", urgency: "", q: "" };
// A visited page: the cursor that produced it and how many rows preceded it.
type PagePosition = { cursor: string | null; offset: number };
const FIRST_PAGE: PagePosition = { cursor: null, offset: 0 };
const SEARCH_HELP =
  "Numéro du dossier (INT-C5829D ou C5829D), ville, code postal ou mot de la description. Les accents et les majuscules ne comptent pas.";

// Row shape shared by the server list and the bounded overview list.
type RowLike = Pick<AdminInterventionRow, "id" | "category" | "urgency" | "city" | "postal_code" | "status" | "created_at"> & {
  artisan_id?: string | null;
};
function DossierTable<T extends RowLike>({
  rows,
  caption,
  artisanName,
  onOpen,
}: {
  rows: T[];
  caption: string;
  artisanName: (id: string | null | undefined) => string | undefined;
  onOpen: (id: string) => void;
}) {
  return (
    <DataTable
      caption={caption}
      rows={rows}
      keyOf={(i) => i.id}
      columns={[
        { key: "ref", label: "Référence", render: (i) => <span className={styles.mono}>{shortId(i.id)}</span> },
        {
          key: "type",
          label: "Type",
          wide: true,
          render: (i) => (
            <span className={styles.cellStack}>
              {category(i.category).label}
              <small>{i.urgency === "urgent" ? "Demande urgente" : "Demande non urgente"}</small>
            </span>
          ),
        },
        { key: "place", label: "Lieu", render: (i) => `${i.city} (${i.postal_code})` },
        { key: "status", label: "Statut", render: (i) => <Badge status={i.status} /> },
        {
          key: "artisan",
          label: "Artisan",
          render: (i) => (i.artisan_id ? artisanName(i.artisan_id) || "Attribué" : <span className={styles.muted}>Non attribué</span>),
        },
        { key: "created", label: "Créée", render: (i) => date(i.created_at) },
        {
          key: "actions",
          label: "Actions",
          render: (i) => (
            <button type="button" className={styles.rowAction} onClick={() => onOpen(i.id)}>
              <Icon name="eye" size={15} />
              Ouvrir
            </button>
          ),
        },
      ]}
      empty={null}
    />
  );
}

// Server-paginated dossier list (contract WEB-PWA-ADMIN-LISTS-001). Filters restart from the
// first page; "Précédent" replays the cursors kept client-side; the total is the server count.
function InterventionsView({
  session,
  overview,
  overviewFailed,
  limitNote,
  artisanName,
  onOpen,
  onReloadOverview,
  reloadingOverview,
}: {
  session: Session;
  overview: AdminOverview | null;
  overviewFailed: boolean;
  limitNote: string;
  artisanName: (id: string | null | undefined) => string | undefined;
  onOpen: (id: string) => void;
  onReloadOverview: () => void;
  reloadingOverview: boolean;
}) {
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const [filters, setFilters] = useState<ListFilters>(NO_FILTERS);
  const [limit, setLimit] = useState<PageSize>(25);
  const [position, setPosition] = useState<PagePosition>(FIRST_PAGE);
  const [previous, setPrevious] = useState<PagePosition[]>([]);
  const [search, setSearch] = useState("");
  const [searchError, setSearchError] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);
  // undefined = loading, null = unavailable (capabilities.adminLists tells why).
  const [page, setPage] = useState<AdminInterventionsPage | null | undefined>(undefined);
  const [attempt, setAttempt] = useState(0);
  const [showBounded, setShowBounded] = useState(false);
  const requestId = useRef(0);

  useEffect(() => {
    const my = ++requestId.current;
    setPage(undefined);
    void sessionRef.current
      .loadAdminInterventions({
        status: filters.status || undefined,
        category: filters.category || undefined,
        urgency: filters.urgency || undefined,
        q: filters.q || undefined,
        limit,
        cursor: position.cursor,
      })
      .then((result) => {
        if (my === requestId.current) setPage(result);
      });
  }, [filters, limit, position, attempt, session.data]);

  // Any filter change invalidates the cursor (its fingerprint covers the filters): restart.
  const restart = (next: Partial<ListFilters>) => {
    setFilters((f) => ({ ...f, ...next }));
    setPosition(FIRST_PAGE);
    setPrevious([]);
  };
  // The page size does not change the filters, but the loaded range is only exact from page 1.
  const changeLimit = (next: PageSize) => {
    setLimit(next);
    setPosition(FIRST_PAGE);
    setPrevious([]);
  };
  const reset = () => {
    setSearch("");
    setSearchError("");
    setLimit(25);
    restart(NO_FILTERS);
  };
  const submitSearch = (event: FormEvent) => {
    event.preventDefault();
    const check = checkSearch(search);
    if (!check.ok) {
      setSearchError(check.error);
      return;
    }
    setSearchError("");
    setSearch(check.value);
    if (check.value !== filters.q) restart({ q: check.value });
  };
  const goNext = () => {
    if (!page?.page.next_cursor) return;
    setPrevious((stack) => [...stack, position]);
    setPosition({ cursor: page.page.next_cursor, offset: position.offset + page.interventions.length });
  };
  const goPrevious = () => {
    const last = previous[previous.length - 1];
    if (!last) return;
    setPrevious((stack) => stack.slice(0, -1));
    setPosition(last);
  };

  const advancedFilterCount = [filters.status, filters.category, filters.urgency].filter(Boolean).length;
  const filtering = Boolean(advancedFilterCount || filters.q);
  const boundedLabel = `${overview?.capabilities.list_limit ?? 100} derniers dossiers chargés`;
  const rows = page?.interventions ?? [];
  const total = page?.page.total;
  const from = position.offset + 1;
  const to = position.offset + rows.length;

  let body: ReactNode;
  if (page === undefined) {
    body = <Loader label="Chargement des dossiers…" />;
  } else if (page === null) {
    const state = session.capabilities.adminLists;
    body = (
      <div className={styles.panelBody}>
        <Unavailable
          title="Liste des dossiers indisponible"
          state={state}
          reason={
            state === "available"
              ? "La liste n’a pas pu être chargée. Vérifiez les filtres ou réessayez dans un instant."
              : undefined
          }
        >
          <div className={styles.actions} style={{ marginTop: 12 }}>
            <button type="button" className="button outline" onClick={() => setAttempt((n) => n + 1)}>
              <Icon name="refresh" size={16} />
              Réessayer
            </button>
            <button type="button" className="button outline" onClick={() => setShowBounded(true)} aria-pressed={showBounded}>
              <Icon name="list" size={16} />
              Afficher les {boundedLabel}
            </button>
          </div>
        </Unavailable>
      </div>
    );
  } else if (!rows.length) {
    body =
      position.offset > 0 ? (
        <Empty
          icon="list"
          title="Cette page ne contient plus de dossier"
          action={
            <button type="button" className="button outline" onClick={reset}>
              Revenir au début de la liste
            </button>
          }
        >
          Des dossiers ont changé depuis le chargement de la page précédente.
        </Empty>
      ) : filtering ? (
        <Empty
          icon="search"
          title="Aucun dossier ne correspond"
          action={
            <button type="button" className="button outline" onClick={reset}>
              Réinitialiser les filtres
            </button>
          }
        >
          Modifiez les filtres ou la recherche.
        </Empty>
      ) : (
        <Empty icon="list" title="Aucun dossier enregistré">
          Les demandes des clients apparaîtront ici.
        </Empty>
      );
  } else {
    body = <DossierTable rows={rows} caption="Dossiers de la plateforme" artisanName={artisanName} onOpen={onOpen} />;
  }

  return (
    <>
      <Panel title="Dossiers" count={total}>
        <form className={`${styles.filters} ${styles.dossierFilters}`} onSubmit={submitSearch} noValidate>
          <label className={styles.filter} htmlFor="admin-dossier-search">
            Rechercher un dossier
            <input
              id="admin-dossier-search"
              type="search"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                if (searchError) setSearchError("");
              }}
              placeholder="N° INT-…, ville ou mot"
              maxLength={120}
              aria-invalid={searchError ? true : undefined}
              aria-describedby="admin-dossier-search-help"
            />
          </label>
          <button type="submit" className="button outline">
            <Icon name="search" size={16} />
            Rechercher
          </button>
          <button
            type="button"
            className={`button outline ${styles.filterDisclosure}`}
            aria-expanded={filtersOpen}
            aria-controls="admin-dossier-filters"
            onClick={() => setFiltersOpen((open) => !open)}
          >
            {filtersOpen ? "Masquer les filtres" : "Filtres"}
            {advancedFilterCount > 0 && <span className={styles.count}>{advancedFilterCount}<span className="sr-only"> actifs</span></span>}
          </button>
          <div id="admin-dossier-filters" className={styles.advancedFilters} data-open={filtersOpen}>
            <label className={styles.filter}>
              Statut
              <select value={filters.status} onChange={(e) => restart({ status: e.target.value as ListFilters["status"] })}>
                <option value="">Tous les statuts</option>
                {(Object.keys(STATUS) as Status[]).map((s) => (
                  <option key={s} value={s}>
                    {STATUS[s]}
                  </option>
                ))}
              </select>
            </label>
            <label className={styles.filter}>
              Catégorie
              <select value={filters.category} onChange={(e) => restart({ category: e.target.value as ListFilters["category"] })}>
                <option value="">Toutes les catégories</option>
                {CATEGORIES.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
            </label>
            <Segments
              label="Urgence"
              value={filters.urgency}
              options={[
                ["", "Toutes"],
                ["urgent", "Urgentes"],
                ["scheduled", "Planifiées"],
              ]}
              onChange={(urgency) => restart({ urgency })}
            />
            <label className={styles.filter}>
              Dossiers par page
              <select value={limit} onChange={(e) => changeLimit(Number(e.target.value) as PageSize)}>
                {PAGE_SIZES.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
            <button type="button" className={styles.link} onClick={reset}>
              <Icon name="refresh" size={15} />
              Réinitialiser
            </button>
          </div>
          <p id="admin-dossier-search-help" className={styles.searchHelp} data-error={searchError ? "true" : undefined} role={searchError ? "alert" : undefined}>
            {searchError || SEARCH_HELP}
          </p>
        </form>
        <div className={styles.dossierResults}>{body}</div>
        {page && (
          <div className={styles.pager}>
            <p className={styles.pagerInfo} role="status">
              <strong>
                {total} {total === 1 ? "dossier correspondant" : "dossiers correspondants"}
              </strong>
              {rows.length ? ` · dossiers ${from} à ${to} affichés` : ""}
              {` · ${page.page.has_more ? "d’autres dossiers suivent" : "fin de la liste"}`}
            </p>
            <div className={styles.pagerButtons}>
              <button type="button" className="button outline" onClick={goPrevious} disabled={!previous.length}>
                <Icon name="back" size={16} />
                Précédent
              </button>
              <button type="button" className="button outline" onClick={goNext} disabled={!page.page.has_more || !page.page.next_cursor}>
                Suivant
              </button>
            </div>
          </div>
        )}
        <Basis>
          Nombre total compté sur l’ensemble des dossiers accessibles selon les filtres, pas seulement sur la page affichée. Les dossiers créés ou modifiés pendant la consultation n’apparaissent qu’après une actualisation.
        </Basis>
      </Panel>
      {showBounded && (
        <BoundedInterventionsView
          overview={overview}
          overviewFailed={overviewFailed}
          overviewState={session.capabilities.adminOverview}
          limitNote={limitNote}
          label={boundedLabel}
          artisanName={artisanName}
          onOpen={onOpen}
          onHide={() => setShowBounded(false)}
          onReload={onReloadOverview}
          reloading={reloadingOverview}
        />
      )}
    </>
  );
}

// Fallback when the paginated list is unavailable: the bounded overview list, filtered in the
// browser and labelled as such. Never presented as the complete list.
function BoundedInterventionsView({
  overview,
  overviewFailed,
  overviewState,
  limitNote,
  label,
  artisanName,
  onOpen,
  onHide,
  onReload,
  reloading,
}: {
  overview: AdminOverview | null;
  overviewFailed: boolean;
  overviewState: Session["capabilities"]["adminOverview"];
  limitNote: string;
  label: string;
  artisanName: (id: string | null | undefined) => string | undefined;
  onOpen: (id: string) => void;
  onHide: () => void;
  onReload: () => void;
  reloading: boolean;
}) {
  const [status, setStatus] = useState<"all" | Status>("all");
  const [urgency, setUrgency] = useState<"all" | Urgency>("all");
  const [search, setSearch] = useState("");
  const interventions = overview?.interventions;
  const rows = useMemo(() => {
    const q = searchFold(search.trim().replace(/^#\s*/, ""));
    return (interventions || [])
      .filter((i) => (status === "all" || i.status === status) && (urgency === "all" || i.urgency === urgency))
      .filter((i) => !q || searchFold(shortId(i.id)).includes(q) || searchFold(i.city).includes(q) || i.postal_code.includes(q))
      .sort(byNewest);
  }, [interventions, status, urgency, search]);
  const hide = (
    <button type="button" className={styles.link} onClick={onHide}>
      Masquer cette liste
    </button>
  );
  if (!overview) {
    return (
      <Panel title={label} action={hide}>
        {overviewFailed ? (
          <div className={styles.panelBody}>
            <Unavailable title="Derniers dossiers chargés indisponibles" state={overviewState}>
              <div className={styles.actions} style={{ marginTop: 12 }}>
                <button type="button" className="button outline" onClick={onReload} disabled={reloading}>
                  <Icon name="refresh" size={16} />
                  {reloading ? "Actualisation…" : "Réessayer"}
                </button>
              </div>
            </Unavailable>
          </div>
        ) : (
          <Loader label="Chargement des derniers dossiers…" />
        )}
      </Panel>
    );
  }
  return (
    <Panel
      title={label}
      count={overview.interventions.length}
      action={hide}
      intro={`Liste de secours : les ${overview.capabilities.list_limit} derniers dossiers chargés au plus, filtrés dans le navigateur. Elle n’est pas exhaustive et n’affiche aucun total.`}
    >
      <div className={styles.filters}>
        <label className={styles.filter}>
          Recherche (référence, ville ou code postal)
          <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="INT-… ou ville" maxLength={60} />
        </label>
        <label className={styles.filter}>
          Statut
          <select value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
            <option value="all">Tous les statuts</option>
            {(Object.keys(STATUS) as Status[]).map((s) => (
              <option key={s} value={s}>
                {STATUS[s]}
              </option>
            ))}
          </select>
        </label>
        <Segments
          label="Urgence"
          value={urgency}
          options={[
            ["all", "Toutes"],
            ["urgent", "Urgentes"],
            ["scheduled", "Planifiées"],
          ]}
          onChange={setUrgency}
        />
      </div>
      {rows.length ? (
        <DossierTable rows={rows} caption={label} artisanName={artisanName} onOpen={onOpen} />
      ) : overview.interventions.length ? (
        <Empty icon="search" title="Aucun dossier chargé ne correspond">
          Modifiez les filtres ou la recherche ; seuls les derniers dossiers chargés sont parcourus.
        </Empty>
      ) : (
        <Empty icon="list" title="Aucun dossier chargé">
          La vue d’ensemble n’a transmis aucun dossier.
        </Empty>
      )}
      <Basis>{limitNote}</Basis>
    </Panel>
  );
}

// ---- Directories (contract WEB-PWA-ADMIN-DIRECTORIES-001) ----------------------------------
const DIRECTORY_SEARCH_HELP =
  "2 à 80 caractères. Les accents et les majuscules ne comptent pas.";
type Directory<K extends DirectoryKind> = {
  page: DirectoryPage<K> | null | undefined;
  rows: DirectoryItem<K>[];
  filters: DirectoryFilters;
  limit: PageSize;
  position: PagePosition;
  hasPrevious: boolean;
  search: string;
  searchError: string;
  setSearch: (value: string) => void;
  submitSearch: (event: FormEvent) => void;
  restart: (next: DirectoryFilters) => void;
  changeLimit: (next: PageSize) => void;
  reset: () => void;
  retry: () => void;
  goNext: () => void;
  goPrevious: () => void;
};
// One server-paginated directory: a filter change restarts from the first page (the cursor is
// bound to the filters), "Précédent" replays the cursors kept client-side, the total is the
// server count. undefined = loading, null = unavailable (capabilities.adminDirectory tells why).
function useDirectory<K extends DirectoryKind>(session: Session, kind: K): Directory<K> {
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const [filters, setFilters] = useState<DirectoryFilters>({});
  const [limit, setLimit] = useState<PageSize>(25);
  const [position, setPosition] = useState<PagePosition>(FIRST_PAGE);
  const [previous, setPrevious] = useState<PagePosition[]>([]);
  const [search, setSearchText] = useState("");
  const [searchError, setSearchError] = useState("");
  const [page, setPage] = useState<DirectoryPage<K> | null | undefined>(undefined);
  const [attempt, setAttempt] = useState(0);
  const requestId = useRef(0);

  useEffect(() => {
    const my = ++requestId.current;
    setPage(undefined);
    void sessionRef.current
      .loadAdminDirectory(kind, {
        q: filters.q || undefined,
        approved: filters.approved,
        role: filters.role,
        owner_id: filters.owner_id,
        limit,
        cursor: position.cursor,
      })
      .then((result) => {
        if (my === requestId.current) setPage(result);
      });
  }, [kind, filters, limit, position, attempt, session.data]);

  const restart = useCallback((next: DirectoryFilters) => {
    setFilters((f) => ({ ...f, ...next }));
    setPosition(FIRST_PAGE);
    setPrevious([]);
  }, []);
  const changeLimit = (next: PageSize) => {
    setLimit(next);
    setPosition(FIRST_PAGE);
    setPrevious([]);
  };
  const reset = () => {
    setSearchText("");
    setSearchError("");
    setLimit(25);
    setFilters({});
    setPosition(FIRST_PAGE);
    setPrevious([]);
  };
  const setSearch = (value: string) => {
    setSearchText(value);
    if (searchError) setSearchError("");
  };
  const submitSearch = (event: FormEvent) => {
    event.preventDefault();
    const check = checkSearch(search);
    if (!check.ok) {
      setSearchError(check.error);
      return;
    }
    setSearchError("");
    setSearchText(check.value);
    if (check.value !== (filters.q || "")) restart({ q: check.value || undefined });
  };
  const goNext = () => {
    if (!page?.page.next_cursor) return;
    setPrevious((stack) => [...stack, position]);
    setPosition({ cursor: page.page.next_cursor, offset: position.offset + page.items.length });
  };
  const goPrevious = () => {
    const last = previous[previous.length - 1];
    if (!last) return;
    setPrevious((stack) => stack.slice(0, -1));
    setPosition(last);
  };
  return {
    page,
    rows: page?.items ?? [],
    filters,
    limit,
    position,
    hasPrevious: previous.length > 0,
    search,
    searchError,
    setSearch,
    submitSearch,
    restart,
    changeLimit,
    reset,
    retry: () => setAttempt((n) => n + 1),
    goNext,
    goPrevious,
  };
}
type AnyDirectory = Directory<DirectoryKind>;

function DirectorySearch({
  id,
  label,
  placeholder,
  directory,
}: {
  id: string;
  label: string;
  placeholder: string;
  directory: Pick<AnyDirectory, "search" | "searchError" | "setSearch">;
}) {
  return (
    <>
      <label className={styles.filter} htmlFor={id}>
        {label}
        <input
          id={id}
          type="search"
          value={directory.search}
          onChange={(e) => directory.setSearch(e.target.value)}
          placeholder={placeholder}
          maxLength={120}
          aria-invalid={directory.searchError ? true : undefined}
          aria-describedby={`${id}-help`}
        />
      </label>
      <button type="submit" className="button outline">
        <Icon name="search" size={16} />
        Rechercher
      </button>
    </>
  );
}
function DirectorySearchHelp({ id, directory }: { id: string; directory: Pick<AnyDirectory, "searchError"> }) {
  return (
    <p id={`${id}-help`} className={styles.searchHelp} data-error={directory.searchError ? "true" : undefined} role={directory.searchError ? "alert" : undefined}>
      {directory.searchError || DIRECTORY_SEARCH_HELP}
    </p>
  );
}
function PageSizeSelect({ label, directory }: { label: string; directory: Pick<AnyDirectory, "limit" | "changeLimit"> }) {
  return (
    <label className={styles.filter}>
      {label}
      <select value={directory.limit} onChange={(e) => directory.changeLimit(Number(e.target.value) as PageSize)}>
        {PAGE_SIZES.map((n) => (
          <option key={n} value={n}>
            {n}
          </option>
        ))}
      </select>
    </label>
  );
}
// Any server-paginated source: the directories and the assistance list share this pager.
type PagerSource = {
  page: { page: { total: number; has_more: boolean; next_cursor: string | null } } | null | undefined;
  rows: unknown[];
  position: PagePosition;
  hasPrevious: boolean;
  goNext: () => void;
  goPrevious: () => void;
};
function DirectoryPager({ directory, noun }: { directory: PagerSource; noun: { one: string; many: string } }) {
  const { page, rows, position } = directory;
  if (!page) return null;
  const total = page.page.total;
  const from = position.offset + 1;
  const to = position.offset + rows.length;
  return (
    <div className={styles.pager}>
      <p className={styles.pagerInfo} role="status">
        <strong>
          {total} {total === 1 ? noun.one : noun.many}
        </strong>
        {rows.length ? (from === to ? ` · ligne ${from} affichée` : ` · lignes ${from} à ${to} affichées`) : ""}
        {` · ${page.page.has_more ? `d’autres ${noun.many} suivent` : "fin de la liste"}`}
      </p>
      <div className={styles.pagerButtons}>
        <button type="button" className="button outline" onClick={directory.goPrevious} disabled={!directory.hasPrevious}>
          <Icon name="back" size={16} />
          Précédent
        </button>
        <button type="button" className="button outline" onClick={directory.goNext} disabled={!page.page.has_more || !page.page.next_cursor}>
          Suivant
        </button>
      </div>
    </div>
  );
}
function DirectoryUnavailable({
  title,
  state,
  onRetry,
  fallbackLabel,
  fallbackShown,
  onFallback,
}: {
  title: string;
  state: Session["capabilities"]["adminDirectory"];
  onRetry: () => void;
  fallbackLabel: string;
  fallbackShown: boolean;
  onFallback: () => void;
}) {
  return (
    <div className={styles.panelBody}>
      <Unavailable
        title={title}
        state={state}
        reason={state === "available" ? "L’annuaire n’a pas pu être chargé. Vérifiez les filtres ou réessayez dans un instant." : undefined}
      >
        <div className={styles.actions} style={{ marginTop: 12 }}>
          <button type="button" className="button outline" onClick={onRetry}>
            <Icon name="refresh" size={16} />
            Réessayer
          </button>
          <button type="button" className="button outline" onClick={onFallback} aria-pressed={fallbackShown}>
            <Icon name="list" size={16} />
            {fallbackLabel}
          </button>
        </div>
      </Unavailable>
    </div>
  );
}
function DirectoryEmpty({
  directory,
  filtering,
  icon,
  texts,
}: {
  directory: Pick<AnyDirectory, "position" | "reset">;
  filtering: boolean;
  icon: string;
  texts: { gone: string; noMatch: string; none: string; noneText: string };
}) {
  if (directory.position.offset > 0)
    return (
      <Empty
        icon={icon}
        title={texts.gone}
        action={
          <button type="button" className="button outline" onClick={directory.reset}>
            Revenir au début de la liste
          </button>
        }
      >
        Des fiches ont changé depuis le chargement de la page précédente.
      </Empty>
    );
  if (filtering)
    return (
      <Empty
        icon="search"
        title={texts.noMatch}
        action={
          <button type="button" className="button outline" onClick={directory.reset}>
            Réinitialiser les filtres
          </button>
        }
      >
        Modifiez les filtres ou la recherche.
      </Empty>
    );
  return (
    <Empty icon={icon} title={texts.none}>
      {texts.noneText}
    </Empty>
  );
}

// ---- Clients -------------------------------------------------------------------------------
type RoleFilter = "" | "client" | "manager";
const DIRECTORY_TOTAL_NOTE =
  "Nombre total compté sur l’ensemble des fiches selon les filtres, pas seulement sur la page affichée. Les fiches créées ou modifiées pendant la consultation n’apparaissent qu’après une actualisation.";

// ---- Client record (ADM-04) ----------------------------------------------------------------
// Profile = GET /api/admin/directory?kind=clients&id=… (id, full_name, phone, role, created_at:
// nothing else is transmitted). Dossiers = GET /api/admin/interventions?client_id=…, paginated
// with a server cursor bound to that client. Every request carries a sequence number; a reply
// whose sequence is no longer the current one (other client, other page, retry) is ignored.
// undefined = loading, null = unavailable.
export const CLIENT_DOSSIERS_LIMIT = 25;
export type ClientRecordState = {
  clientId: string | null;
  seq: number;
  profile: { seq: number; item: DirectoryClient | null | undefined };
  dossiers: { seq: number; position: PagePosition; previous: PagePosition[]; page: AdminInterventionsPage | null | undefined };
};
export const CLIENT_RECORD_CLOSED: ClientRecordState = {
  clientId: null,
  seq: 0,
  profile: { seq: 0, item: undefined },
  dossiers: { seq: 0, position: FIRST_PAGE, previous: [], page: undefined },
};
// Opening (or switching to) a client restarts both requests and drops the previous cursor.
export function clientRecordOpen(state: ClientRecordState, clientId: string): ClientRecordState {
  return {
    clientId,
    seq: state.seq + 2,
    profile: { seq: state.seq + 1, item: undefined },
    dossiers: { seq: state.seq + 2, position: FIRST_PAGE, previous: [], page: undefined },
  };
}
export function clientRecordClose(state: ClientRecordState): ClientRecordState {
  return { ...CLIENT_RECORD_CLOSED, seq: state.seq };
}
export function clientRecordRetryProfile(state: ClientRecordState): ClientRecordState {
  if (!state.clientId) return state;
  return { ...state, seq: state.seq + 1, profile: { seq: state.seq + 1, item: undefined } };
}
function clientRecordDossiersAt(state: ClientRecordState, position: PagePosition, previous: PagePosition[]): ClientRecordState {
  if (!state.clientId) return state;
  return { ...state, seq: state.seq + 1, dossiers: { seq: state.seq + 1, position, previous, page: undefined } };
}
export function clientRecordRetryDossiers(state: ClientRecordState): ClientRecordState {
  return clientRecordDossiersAt(state, state.dossiers.position, state.dossiers.previous);
}
export function clientRecordFirstPage(state: ClientRecordState): ClientRecordState {
  return clientRecordDossiersAt(state, FIRST_PAGE, []);
}
export function clientRecordNext(state: ClientRecordState): ClientRecordState {
  const { page, position, previous } = state.dossiers;
  if (!page?.page.has_more || !page.page.next_cursor) return state;
  return clientRecordDossiersAt(state, { cursor: page.page.next_cursor, offset: position.offset + page.interventions.length }, [...previous, position]);
}
export function clientRecordPrevious(state: ClientRecordState): ClientRecordState {
  const { previous } = state.dossiers;
  const last = previous[previous.length - 1];
  if (!last) return state;
  return clientRecordDossiersAt(state, last, previous.slice(0, -1));
}
export function clientRecordProfileReply(state: ClientRecordState, seq: number, item: DirectoryClient | null): ClientRecordState {
  if (seq !== state.profile.seq || state.clientId === null) return state;
  // A reply for another identity is not this client's record.
  return { ...state, profile: { seq, item: item && item.id === state.clientId ? item : null } };
}
export function clientRecordDossiersReply(state: ClientRecordState, seq: number, page: AdminInterventionsPage | null): ClientRecordState {
  if (seq !== state.dossiers.seq || state.clientId === null) return state;
  const own = page && page.interventions.every((row) => row.client_id === state.clientId) ? page : null;
  return { ...state, dossiers: { ...state.dossiers, page: own } };
}
// Parameters of the current dossiers request (the cursor belongs to this client's filter).
export function clientDossiersQuery(state: ClientRecordState) {
  return { client_id: state.clientId ?? undefined, limit: CLIENT_DOSSIERS_LIMIT, cursor: state.dossiers.position.cursor };
}

function useClientRecord(session: Session) {
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const [state, setState] = useState<ClientRecordState>(CLIENT_RECORD_CLOSED);
  const stateRef = useRef(state);
  stateRef.current = state;
  const { clientId } = state;
  const profileSeq = state.profile.seq;
  const dossiersSeq = state.dossiers.seq;
  useEffect(() => {
    if (!clientId || !profileSeq) return;
    void sessionRef.current
      .loadAdminDirectoryItem("clients", clientId)
      .then((item) => setState((s) => clientRecordProfileReply(s, profileSeq, item)));
  }, [clientId, profileSeq]);
  useEffect(() => {
    if (!clientId || !dossiersSeq) return;
    void sessionRef.current
      .loadAdminInterventions(clientDossiersQuery(stateRef.current))
      .then((page) => setState((s) => clientRecordDossiersReply(s, dossiersSeq, page)));
  }, [clientId, dossiersSeq]);
  return {
    state,
    open: (id: string) => setState((s) => clientRecordOpen(s, id)),
    close: () => setState(clientRecordClose),
    retryProfile: () => setState(clientRecordRetryProfile),
    retryDossiers: () => setState(clientRecordRetryDossiers),
    firstPage: () => setState(clientRecordFirstPage),
    goNext: () => setState(clientRecordNext),
    goPrevious: () => setState(clientRecordPrevious),
  };
}

export function ClientRecord({
  state,
  directoryState,
  listsState,
  artisanName,
  onOpenDossier,
  onClose,
  onRetryProfile,
  onRetryDossiers,
  onFirstPage,
  onNext,
  onPrevious,
}: {
  state: ClientRecordState;
  directoryState: Session["capabilities"]["adminDirectory"];
  listsState: Session["capabilities"]["adminLists"];
  artisanName: (id: string | null | undefined) => string | undefined;
  onOpenDossier: (id: string) => void;
  onClose: () => void;
  onRetryProfile: () => void;
  onRetryDossiers: () => void;
  onFirstPage: () => void;
  onNext: () => void;
  onPrevious: () => void;
}) {
  if (!state.clientId) return null;
  const { item } = state.profile;
  const { page, position, previous } = state.dossiers;
  const rows = page?.interventions ?? [];
  const name = item?.full_name || "ce client";

  let profileBody: ReactNode;
  if (item === undefined) profileBody = <Loader label="Chargement de la fiche client…" />;
  else if (item === null)
    profileBody = (
      <div className={styles.panelBody}>
        <Unavailable
          title="Fiche client indisponible"
          state={directoryState}
          reason={directoryState === "available" ? "Ce client est introuvable dans l’annuaire ou l’annuaire n’a pas répondu." : undefined}
          onRetry={onRetryProfile}
        />
      </div>
    );
  else
    profileBody = (
      <>
        <dl className={styles.definitions}>
          <dt>Nom</dt>
          <dd>{item.full_name}</dd>
          <dt>Téléphone</dt>
          <dd>{item.phone || <span className={styles.muted}>Non renseigné</span>}</dd>
          <dt>Type</dt>
          <dd>{clientKind(item.role)}</dd>
          <dt>Inscription</dt>
          <dd>{date(item.created_at)}</dd>
          <dt>Code du compte</dt>
          <dd className={styles.mono}>{item.id}</dd>
        </dl>
        <Basis>Seuls le nom, le téléphone, le type et la date d’inscription sont transmis à l’administration ; l’adresse, l’e-mail et les sites du client ne le sont pas.</Basis>
      </>
    );

  let dossiersBody: ReactNode;
  if (page === undefined) dossiersBody = <Loader label="Chargement des dossiers du client…" />;
  else if (page === null)
    dossiersBody = (
      <div className={styles.panelBody}>
        <Unavailable
          title="Dossiers du client indisponibles"
          state={listsState}
          reason={listsState === "available" ? "La liste des dossiers de ce client n’a pas pu être chargée. Réessayez dans un instant." : undefined}
          onRetry={onRetryDossiers}
        />
      </div>
    );
  else if (!rows.length)
    dossiersBody =
      position.offset > 0 ? (
        <Empty
          icon="list"
          title="Cette page ne contient plus de dossier"
          action={
            <button type="button" className="button outline" onClick={onFirstPage}>
              Revenir au début de la liste
            </button>
          }
        >
          Des dossiers ont changé depuis le chargement de la page précédente.
        </Empty>
      ) : (
        <Empty icon="list" title="Aucun dossier pour ce client">
          Les demandes d’intervention de ce client apparaîtront ici.
        </Empty>
      );
  else dossiersBody = <DossierTable rows={rows} caption={`Dossiers de ${name}`} artisanName={artisanName} onOpen={onOpenDossier} />;

  return (
    <div data-client-record={state.clientId}>
      <Panel
        title="Fiche client"
        action={
          <button type="button" className={styles.link} onClick={onClose}>
            <Icon name="close" size={15} />
            Fermer la fiche
          </button>
        }
      >
        {profileBody}
      </Panel>
      <Panel title={`Dossiers de ${name}`} count={page?.page.total}>
        {dossiersBody}
        <DirectoryPager
          directory={{ page, rows, position, hasPrevious: previous.length > 0, goNext: onNext, goPrevious: onPrevious }}
          noun={{ one: "dossier", many: "dossiers" }}
        />
        {page && <Basis>Tous les dossiers de ce client, du plus récent au plus ancien.</Basis>}
      </Panel>
    </div>
  );
}

/** p5.8 — read-only record of an organisation: owner and the dossiers of its sites. */
function OrganizationRecord({
  session,
  organization: o,
  ownerName,
  artisanName,
  onOpenOwner,
  onOpenDossier,
  onClose,
}: {
  session: Session;
  organization: DirectoryOrganization;
  ownerName: string | undefined;
  artisanName: (id: string | null | undefined) => string | undefined;
  onOpenOwner: (id: string) => void;
  onOpenDossier: (id: string) => void;
  onClose: () => void;
}) {
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const [owner, setOwner] = useState<DirectoryClient | null>(null);
  const [position, setPosition] = useState<PagePosition>(FIRST_PAGE);
  const [previous, setPrevious] = useState<PagePosition[]>([]);
  // undefined = loading, null = unavailable.
  const [page, setPage] = useState<AdminInterventionsPage | null | undefined>(undefined);
  const [attempt, setAttempt] = useState(0);
  const requestId = useRef(0);
  useEffect(() => {
    let active = true;
    void sessionRef.current.loadAdminDirectoryItem("clients", o.owner_id).then((item) => {
      if (active) setOwner(item);
    });
    return () => {
      active = false;
    };
  }, [o.owner_id]);
  useEffect(() => {
    const my = ++requestId.current;
    setPage(undefined);
    void sessionRef.current.loadAdminInterventions({ organization_id: o.id, limit: CLIENT_DOSSIERS_LIMIT, cursor: position.cursor }).then((result) => {
      if (my === requestId.current) setPage(result);
    });
  }, [o.id, position, attempt]);
  const rows = page?.interventions ?? [];
  return (
    <div data-organization-record={o.id}>
      <Panel
        title={o.name}
        action={
          <button type="button" className={styles.link} onClick={onClose}>
            <Icon name="close" size={15} />
            Fermer la fiche
          </button>
        }
      >
        <dl className={styles.definitions}>
          <dt>Propriétaire</dt>
          <dd>
            <button type="button" className={`${styles.link} ${styles.inlineLink}`} onClick={() => onOpenOwner(o.owner_id)}>
              {owner?.full_name || ownerName || "Fiche du propriétaire"}
            </button>
          </dd>
          <dt>Téléphone</dt>
          <dd>{owner?.phone ? <a className={styles.link} href={`tel:${owner.phone.replace(/[^\d+]/g, "")}`}>{owner.phone}</a> : "Non renseigné"}</dd>
          <dt>Création</dt>
          <dd>{date(o.created_at)}</dd>
        </dl>
      </Panel>
      <OrganizationList
        session={session}
        organization={o}
        part="members"
        title="Membres"
        noun={{ one: "membre", many: "membres" }}
        keyOf={(m) => m.user_id}
        columns={[
          { key: "name", label: "Nom", wide: true, render: (m) => <strong>{m.full_name || "Nom non renseigné"}</strong> },
          { key: "role", label: "Rôle", render: (m) => ORGANIZATION_ROLE[m.role] ?? "Membre" },
        ]}
        empty="Aucun membre"
      />
      <OrganizationList
        session={session}
        organization={o}
        part="sites"
        title="Sites"
        noun={{ one: "site", many: "sites" }}
        keyOf={(site) => site.id}
        columns={[
          { key: "name", label: "Site", wide: true, render: (site) => <><strong>{site.name}</strong>{site.archived_at && <> <Tag tone="neutral">Archivé</Tag></>}</> },
          { key: "city", label: "Commune", render: (site) => siteAddressParts(site.address)?.city || site.address },
          { key: "type", label: "Type", render: (site) => SITE_TYPES[site.type] ?? "Autre" },
        ]}
        empty="Aucun site"
      />
      <Panel title={`Dossiers de ${o.name}`} count={page?.page.total} intro="Demandes faites pour les sites de cette organisation, de la plus récente à la plus ancienne.">
        {page === undefined ? (
          <Loader label="Chargement des dossiers de l’organisation…" />
        ) : page === null ? (
          <div className={styles.panelBody}>
            <Unavailable title="Dossiers indisponibles" state={session.capabilities.adminLists} reason={session.capabilities.adminLists === "available" ? "La liste n’a pas pu être chargée. Réessayez dans un instant." : undefined} onRetry={() => setAttempt((n) => n + 1)} />
          </div>
        ) : rows.length ? (
          <DossierTable rows={rows} caption={`Dossiers de ${o.name}`} artisanName={artisanName} onOpen={onOpenDossier} />
        ) : (
          <Empty icon="list" title="Aucun dossier pour cette organisation">
            Les demandes d’intervention de ses sites apparaîtront ici.
          </Empty>
        )}
        <DirectoryPager
          directory={{
            page,
            rows,
            position,
            hasPrevious: previous.length > 0,
            goNext: () => {
              if (!page?.page.next_cursor) return;
              setPrevious((stack) => [...stack, position]);
              setPosition({ cursor: page.page.next_cursor, offset: position.offset + rows.length });
            },
            goPrevious: () => {
              const last = previous[previous.length - 1];
              if (!last) return;
              setPrevious((stack) => stack.slice(0, -1));
              setPosition(last);
            },
          }}
          noun={{ one: "dossier", many: "dossiers" }}
        />
      </Panel>
    </div>
  );
}

const ORGANIZATION_ROLE: Record<string, string> = { owner: "Propriétaire", manager: "Gestionnaire", viewer: "Lecture seule" };
type OrganizationPart = {
  members: { user_id: string; full_name: string | null; role: string };
  sites: { id: string; name: string; type: string; address: string; archived_at: string | null };
};
/** Members or sites of one organisation, read page by page under the administrator's own rights. */
function OrganizationList<P extends keyof OrganizationPart>({ session, organization: o, part, title, noun, keyOf, columns, empty }: {
  session: Session;
  organization: DirectoryOrganization;
  part: P;
  title: string;
  noun: { one: string; many: string };
  keyOf: (row: OrganizationPart[P]) => string;
  columns: Column<OrganizationPart[P]>[];
  empty: string;
}) {
  const demo = session.mode === "demo";
  const [position, setPosition] = useState<PagePosition>(FIRST_PAGE);
  const [previous, setPrevious] = useState<PagePosition[]>([]);
  // undefined = loading, null = unavailable.
  const [page, setPage] = useState<{ items: OrganizationPart[P][]; page: AdminInterventionsPage["page"] } | null | undefined>(undefined);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (demo) return;
    let active = true;
    setPage(undefined);
    api<{ items: OrganizationPart[P][]; page: AdminInterventionsPage["page"] }>(`/api/admin/organizations/${encodeURIComponent(o.id)}?part=${part}&offset=${position.offset}`)
      .then((result) => active && setPage(result), () => active && setPage(null));
    return () => {
      active = false;
    };
  }, [demo, o.id, part, position, attempt]);
  const rows = page?.items ?? [];
  return (
    <div data-organization-part={part}>
      <Panel title={title} count={page?.page.total}>
        {demo ? (
          <div className={styles.panelBody}><DemoNote>Cette liste n’est pas disponible en démonstration.</DemoNote></div>
        ) : page === undefined ? (
          <Loader label="Chargement…" />
        ) : page === null ? (
          <div className={styles.panelBody}>
            <Unavailable title="Liste indisponible" reason="La liste n’a pas pu être chargée. Réessayez dans un instant." onRetry={() => setAttempt((n) => n + 1)} />
          </div>
        ) : (
          <DataTable caption={`${title} — ${o.name}`} rows={rows} keyOf={keyOf} columns={columns} empty={<Empty icon="building" title={empty} />} />
        )}
        {!demo && (
          <DirectoryPager
            directory={{
              page,
              rows,
              position,
              hasPrevious: previous.length > 0,
              goNext: () => {
                if (!page?.page.next_cursor) return;
                setPrevious((stack) => [...stack, position]);
                setPosition({ cursor: page.page.next_cursor, offset: position.offset + rows.length });
              },
              goPrevious: () => {
                const last = previous[previous.length - 1];
                if (!last) return;
                setPrevious((stack) => stack.slice(0, -1));
                setPosition(last);
              },
            }}
            noun={noun}
          />
        )}
      </Panel>
    </div>
  );
}

// Two server-paginated directories: clients (particuliers and entreprises clientes) and
// organisations, each with its own pager and total. A client row can restrict the organisations
// to those it owns (owner_id); the owner of an organisation is named from the loaded clients.
function ClientsView({
  session,
  overview,
  overviewFailed,
  limitNote,
  onReloadOverview,
  reloadingOverview,
  artisanName,
  onOpenDossier,
}: {
  session: Session;
  overview: AdminOverview | null;
  overviewFailed: boolean;
  limitNote: string;
  onReloadOverview: () => void;
  reloadingOverview: boolean;
  artisanName: (id: string | null | undefined) => string | undefined;
  onOpenDossier: (id: string) => void;
}) {
  const clients = useDirectory(session, "clients");
  const record = useClientRecord(session);
  const recordPanel = useRef<HTMLDivElement>(null);
  // #admin-clients/<client id> (e.g. from a dossier) opens that exact client record.
  const routeClient = session.view === "admin-clients" ? session.param : "";
  useEffect(() => {
    if (/^[0-9a-f-]{8,}$|^demo-[\w-]+$/i.test(routeClient)) record.open(routeClient);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeClient]);
  const openRecord = (c: DirectoryClient) => {
    record.open(c.id);
    recordPanel.current?.scrollIntoView({ block: "start" });
  };
  const organizations = useDirectory(session, "organizations");
  const [organization, setOrganization] = useState<DirectoryOrganization | null>(null);
  const openOwner = (id: string) => {
    record.open(id);
    recordPanel.current?.scrollIntoView({ block: "start" });
  };
  const openOrganization = (o: DirectoryOrganization) => {
    setOrganization(o);
    organizationPanel.current?.scrollIntoView({ block: "start" });
  };
  const organizationPanel = useRef<HTMLDivElement>(null);
  const [owner, setOwner] = useState<{ id: string; name: string } | null>(null);
  const [showBounded, setShowBounded] = useState(false);
  const organizationsPanel = useRef<HTMLDivElement>(null);
  const role: RoleFilter = clients.filters.role ?? "";
  const ownerId = organizations.filters.owner_id;
  const boundedLabel = `${overview?.capabilities.list_limit ?? 100} derniers clients et organisations chargés`;
  const ownerName = (id: string) =>
    clients.rows.find((c) => c.id === id)?.full_name ||
    overview?.clients.find((c) => c.id === id)?.full_name ||
    (owner?.id === id ? owner.name : undefined);
  const filterByOwner = (c: DirectoryClient) => {
    setOwner({ id: c.id, name: c.full_name });
    organizations.restart({ owner_id: c.id });
    organizationsPanel.current?.scrollIntoView({ block: "start" });
  };
  const clearOwner = () => {
    setOwner(null);
    organizations.restart({ owner_id: undefined });
  };
  const resetOrganizations = () => {
    setOwner(null);
    organizations.reset();
  };

  let clientsBody: ReactNode;
  if (clients.page === undefined) {
    clientsBody = <Loader label="Chargement des clients…" />;
  } else if (clients.page === null) {
    clientsBody = (
      <DirectoryUnavailable
        title="Annuaire des clients indisponible"
        state={session.capabilities.adminDirectory}
        onRetry={clients.retry}
        fallbackLabel={`Afficher les ${boundedLabel}`}
        fallbackShown={showBounded}
        onFallback={() => setShowBounded(true)}
      />
    );
  } else if (!clients.rows.length) {
    clientsBody = (
      <DirectoryEmpty
        directory={clients}
        filtering={Boolean(clients.filters.q || clients.filters.role)}
        icon="person"
        texts={{
          gone: "Cette page ne contient plus de client",
          noMatch: "Aucun client ne correspond",
          none: "Aucun client inscrit",
          noneText: "Les comptes clients apparaîtront ici.",
        }}
      />
    );
  } else {
    clientsBody = (
      <DataTable
        caption="Annuaire des clients"
        rows={clients.rows}
        keyOf={(c) => c.id}
        columns={[
          { key: "name", label: "Client", wide: true, render: (c) => <Person name={c.full_name} sub={c.phone || undefined} /> },
          { key: "kind", label: "Type", render: (c) => clientKind(c.role) },
          { key: "created", label: "Inscription", render: (c) => date(c.created_at) },
          {
            key: "actions",
            label: "Actions",
            render: (c) => (
              <div className={styles.actions}>
                <button type="button" className={styles.rowAction} aria-pressed={record.state.clientId === c.id} onClick={() => openRecord(c)}>
                  <Icon name="eye" size={15} />
                  Fiche client
                </button>
                <button type="button" className={styles.rowAction} aria-pressed={ownerId === c.id} onClick={() => filterByOwner(c)}>
                  <Icon name="building" size={15} />
                  Organisations dont il est propriétaire
                </button>
              </div>
            ),
          },
        ]}
        empty={null}
      />
    );
  }

  let organizationsBody: ReactNode;
  if (organizations.page === undefined) {
    organizationsBody = <Loader label="Chargement des organisations…" />;
  } else if (organizations.page === null) {
    organizationsBody = (
      <DirectoryUnavailable
        title="Annuaire des organisations indisponible"
        state={session.capabilities.adminDirectory}
        onRetry={organizations.retry}
        fallbackLabel={`Afficher les ${boundedLabel}`}
        fallbackShown={showBounded}
        onFallback={() => setShowBounded(true)}
      />
    );
  } else if (!organizations.rows.length) {
    organizationsBody = (
      <DirectoryEmpty
        directory={{ position: organizations.position, reset: resetOrganizations }}
        filtering={Boolean(organizations.filters.q || ownerId)}
        icon="building"
        texts={{
          gone: "Cette page ne contient plus d’organisation",
          noMatch: ownerId ? "Aucune organisation pour ce propriétaire" : "Aucune organisation ne correspond",
          none: "Aucune organisation",
          noneText: "Les organisations clientes (syndics, restauration, bureaux, ERP) apparaîtront ici.",
        }}
      />
    );
  } else {
    organizationsBody = (
      <DataTable
        caption="Annuaire des organisations"
        rows={organizations.rows}
        keyOf={(o) => o.id}
        columns={[
          { key: "name", label: "Organisation", wide: true, render: (o) => <strong>{o.name}</strong> },
          {
            key: "owner",
            label: "Propriétaire",
            render: (o) => {
              const name = ownerName(o.owner_id);
              return (
                <button type="button" className={`${styles.link} ${styles.inlineLink}`} onClick={() => openOwner(o.owner_id)} data-organization-owner={o.owner_id}>
                  {name || "Fiche du propriétaire"}
                </button>
              );
            },
          },
          { key: "created", label: "Création", render: (o) => date(o.created_at) },
          {
            key: "actions",
            label: "Actions",
            render: (o) => (
              <button type="button" className={styles.rowAction} aria-pressed={organization?.id === o.id} aria-label={`Fiche de ${o.name}`} onClick={() => openOrganization(o)} data-organization-open={o.id}>
                <Icon name="eye" size={15} />
                Fiche et dossiers
              </button>
            ),
          },
        ]}
        empty={null}
      />
    );
  }

  return (
    <>
      <div ref={recordPanel} tabIndex={-1}>
        <ClientRecord
          state={record.state}
          directoryState={session.capabilities.adminDirectory}
          listsState={session.capabilities.adminLists}
          artisanName={artisanName}
          onOpenDossier={onOpenDossier}
          onClose={record.close}
          onRetryProfile={record.retryProfile}
          onRetryDossiers={record.retryDossiers}
          onFirstPage={record.firstPage}
          onNext={record.goNext}
          onPrevious={record.goPrevious}
        />
      </div>
      <Panel title="Clients" count={clients.page?.page.total}>
        <form className={styles.filters} onSubmit={clients.submitSearch} noValidate>
          <DirectorySearch id="admin-client-search" label="Recherche par nom" placeholder="Nom du client" directory={clients} />
          <Segments
            label="Type de client"
            value={role}
            options={[
              ["", "Tous"],
              ["client", "Particuliers"],
              ["manager", "Entreprises clientes"],
            ]}
            onChange={(v) => clients.restart({ role: v || undefined })}
          />
          <PageSizeSelect label="Clients par page" directory={clients} />
          <button type="button" className={styles.link} onClick={clients.reset}>
            <Icon name="refresh" size={15} />
            Réinitialiser
          </button>
          <DirectorySearchHelp id="admin-client-search" directory={clients} />
        </form>
        {clientsBody}
        <DirectoryPager directory={clients} noun={{ one: "client", many: "clients" }} />
        <Basis>{DIRECTORY_TOTAL_NOTE} « Fiche client » ouvre le profil transmis par l’annuaire et tous les dossiers de ce client.</Basis>
      </Panel>
      <div ref={organizationPanel} tabIndex={-1}>
        {organization && (
          <OrganizationRecord
            key={organization.id}
            session={session}
            organization={organization}
            ownerName={ownerName(organization.owner_id)}
            artisanName={artisanName}
            onOpenOwner={openOwner}
            onOpenDossier={onOpenDossier}
            onClose={() => setOrganization(null)}
          />
        )}
      </div>
      <div ref={organizationsPanel} tabIndex={-1}>
        <Panel title="Organisations" count={organizations.page?.page.total}>
          <form className={styles.filters} onSubmit={organizations.submitSearch} noValidate>
            <DirectorySearch id="admin-organization-search" label="Recherche par nom" placeholder="Nom de l’organisation" directory={organizations} />
            <PageSizeSelect label="Organisations par page" directory={organizations} />
            <button type="button" className={styles.link} onClick={resetOrganizations}>
              <Icon name="refresh" size={15} />
              Réinitialiser
            </button>
            {ownerId && (
              <div className={styles.activeFilter} role="status">
                <span className={styles.chip}>
                  <Icon name="person" size={16} />
                  Propriétaire : {owner?.name || ownerName(ownerId) || shortUser(ownerId)}
                </span>
                <button type="button" className={styles.link} onClick={clearOwner}>
                  <Icon name="close" size={15} />
                  Retirer ce filtre
                </button>
              </div>
            )}
            <DirectorySearchHelp id="admin-organization-search" directory={organizations} />
          </form>
          {organizationsBody}
          <DirectoryPager directory={organizations} noun={{ one: "organisation", many: "organisations" }} />
          <Basis>
            {DIRECTORY_TOTAL_NOTE} Le propriétaire est nommé lorsqu’il figure dans la page de clients chargée ; sinon ouvrez sa fiche. « Fiche et dossiers » montre les membres, les sites et les dossiers de l’organisation.
          </Basis>
        </Panel>
      </div>
      {showBounded && (
        <BoundedClientsView
          overview={overview}
          overviewFailed={overviewFailed}
          overviewState={session.capabilities.adminOverview}
          limitNote={limitNote}
          label={boundedLabel}
          onHide={() => setShowBounded(false)}
          onReload={onReloadOverview}
          reloading={reloadingOverview}
        />
      )}
    </>
  );
}

// Fallback when the directories are unavailable: the bounded overview lists, filtered in the
// browser and labelled as such. Never presented as the complete directory, never with a total.
function BoundedClientsView({
  overview,
  overviewFailed,
  overviewState,
  limitNote,
  label,
  onHide,
  onReload,
  reloading,
}: {
  overview: AdminOverview | null;
  overviewFailed: boolean;
  overviewState: Session["capabilities"]["adminOverview"];
  limitNote: string;
  label: string;
  onHide: () => void;
  onReload: () => void;
  reloading: boolean;
}) {
  const [search, setSearch] = useState("");
  const q = search.trim().toLowerCase();
  return (
    <BoundedPanel
      label={label}
      overview={overview}
      overviewFailed={overviewFailed}
      overviewState={overviewState}
      onHide={onHide}
      onReload={onReload}
      reloading={reloading}
      count={(o) => o.clients.length + o.organizations.length}
      intro={(o) => `Liste de secours : les ${o.capabilities.list_limit} derniers clients et organisations chargés au plus, filtrés dans le navigateur. Elle n’est pas exhaustive et n’affiche aucun total.`}
    >
      {(o) => {
        const clients = o.clients
          .filter((c) => !q || searchFold(c.full_name).includes(q))
          .sort((a, b) => Date.parse(b.created_at || "") - Date.parse(a.created_at || ""));
        const organizations = o.organizations.filter((x) => !q || searchFold(x.name).includes(q));
        return (
          <>
            <div className={styles.filters}>
              <label className={styles.filter}>
                Recherche (nom du client ou de l’organisation)
                <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Nom" maxLength={100} />
              </label>
            </div>
            <div className={styles.panelBody}>
              <h3 className={styles.subheading}>Clients chargés ({clients.length})</h3>
            </div>
            <DataTable
              caption={`${label} : clients`}
              rows={clients}
              keyOf={(c) => c.id}
              columns={[
                { key: "name", label: "Client", wide: true, render: (c) => <Person name={c.full_name} /> },
                { key: "kind", label: "Type", render: (c) => clientKind(c.role) },
                { key: "created", label: "Inscription", render: (c) => (c.created_at ? date(c.created_at) : "—") },
              ]}
              empty={
                <Empty icon="search" title="Aucun client chargé ne correspond">
                  Seuls les derniers clients chargés sont parcourus.
                </Empty>
              }
            />
            <div className={styles.panelBody}>
              <h3 className={styles.subheading}>Organisations chargées ({organizations.length})</h3>
            </div>
            <DataTable
              caption={`${label} : organisations`}
              rows={organizations}
              keyOf={(x) => x.id}
              columns={[
                { key: "name", label: "Organisation", wide: true, render: (x) => <strong>{x.name}</strong> },
                { key: "type", label: "Type", render: (x) => (x.type ? SITE_TYPES[x.type] || x.type : "—") },
                { key: "owner", label: "Propriétaire", render: (x) => <span className={styles.mono}>{shortUser(x.owner_id)}</span> },
              ]}
              empty={
                <Empty icon="building" title="Aucune organisation chargée ne correspond">
                  Seules les dernières organisations chargées sont parcourues.
                </Empty>
              }
            />
            <Basis>{limitNote} La date de création des organisations n’est pas transmise par la vue d’ensemble.</Basis>
          </>
        );
      }}
    </BoundedPanel>
  );
}

// ---- Dossier (admin reading of an intervention) --------------------------------------------
function DossierView({
  id,
  session,
  overview,
  overviewFailed,
  onBack,
  artisanName,
  onOpenClient,
  onOpenArtisan,
}: {
  id: string;
  session: Session;
  overview: AdminOverview | null;
  overviewFailed: boolean;
  onBack: () => void;
  artisanName: (id: string | null | undefined) => string | undefined;
  onOpenClient: (clientId: string) => void;
  onOpenArtisan: (artisanId: string) => void;
}) {
  const demo = session.mode === "demo";
  const sessionRef = useRef(session);
  sessionRef.current = session;
  // Server detail first (any dossier, not only the bounded lists); overview/workspace otherwise.
  // undefined = loading, null = unavailable. A failed re-read keeps the previous detail, flagged.
  const [detail, setDetail] = useState<AdminInterventionDetail | null | undefined>(undefined);
  const [detailStale, setDetailStale] = useState(false);
  const [detailAttempt, setDetailAttempt] = useState(0);
  // ADM-07: replies confirmed by the server, shown at once while the workspace re-reads.
  const [sentReplies, setSentReplies] = useState<Message[]>([]);
  // ADM-07 live: the thread comes from the paginated GET /api/messages (identity + dossier fence).
  // The refreshed workspace is only a signal: a new message of this dossier re-reads page 1.
  const thread = useAdminThread(session.mutationContext, id, sentReplies, !demo, session.data.messages);
  const lastDetail = useRef<AdminInterventionDetail | null>(null);
  useEffect(() => {
    let active = true;
    void sessionRef.current.loadAdminIntervention(id).then((result) => {
      if (!active) return;
      if (result) {
        lastDetail.current = result;
        setDetail(result);
        setDetailStale(false);
      } else if (lastDetail.current) {
        setDetailStale(true);
      } else {
        setDetail(null);
      }
    });
    return () => {
      active = false;
    };
  }, [id, detailAttempt, session.data]);
  const intervention =
    detail?.intervention ||
    overview?.interventions.find((i) => i.id === id) ||
    session.data.interventions.find((i) => i.id === id);
  const [operations, setOperations] = useState<Operations | null>(null);
  const [operationsLoading, setOperationsLoading] = useState(true);
  useEffect(() => {
    let active = true;
    setOperationsLoading(true);
    void sessionRef.current.loadOperations(id).then((result) => {
      if (!active) return;
      setOperations(result);
      setOperationsLoading(false);
    });
    return () => {
      active = false;
    };
  }, [id, session.data]);

  const back = (
    <button type="button" className={styles.backLink} onClick={onBack}>
      <Icon name="back" size={16} />
      Retour aux interventions
    </button>
  );
  if (!intervention) {
    if (detail === undefined)
      return (
        <>
          {back}
          <Loader label="Chargement du dossier…" />
        </>
      );
    const state = session.capabilities.adminLists;
    return (
      <>
        {back}
        <Unavailable
          title="Dossier indisponible"
          state={state}
          reason={
            state === "available"
              ? "Ce dossier n’a pas pu être lu : il est introuvable ou n’est plus accessible avec vos droits."
              : undefined
          }
        >
          <div className={styles.actions} style={{ marginTop: 12 }}>
            <button type="button" className="button outline" onClick={() => setDetailAttempt((n) => n + 1)}>
              <Icon name="refresh" size={16} />
              Réessayer
            </button>
          </div>
        </Unavailable>
      </>
    );
  }
  const c = category(intervention.category);
  // Server quotes when the detail is available (bounded to quotes_limit), workspace otherwise.
  const quotes = [...(detail ? detail.quotes : quoteVersions(session.data.quotes, id))].sort(byNewest);
  const messages = demo
    ? mergeThread(session.data.messages, sentReplies, id)
    : thread.view.phase === "ready"
      ? thread.view.messages
      : [];
  const tv = thread.view;
  const reached = STEP_ORDER.indexOf(intervention.status);
  const caps = overview?.capabilities;
  const approvedArtisans = (overview?.artisans || []).filter(isApprovedArtisan);
  return (
    <>
      {back}
      <div className={styles.detailGrid}>
        <div>
          <section className={styles.panel}>
            <div className={styles.summaryTop}>
              <span className={`service-icon ${intervention.category}`}>
                <Icon name={c.icon} size={24} />
              </span>
              <div>
                <h2>{c.label}</h2>
                <span>
                  {shortId(intervention.id)} · {intervention.urgency === "urgent" ? "Demande urgente" : "Demande non urgente"}
                </span>
              </div>
              <span className={styles.badges}>
                <Badge status={intervention.status} />
                {intervention.travel_stage && ["accepted", "in_progress"].includes(intervention.status) && (
                  <Tag tone="blue">{TRAVEL_STAGE[intervention.travel_stage]}</Tag>
                )}
              </span>
            </div>
            <p className={styles.description}>{intervention.description}</p>
            <div className={styles.facts}>
              <div>
                <small>Adresse</small>
                <strong>
                  {intervention.address}, {intervention.postal_code} {intervention.city}
                </strong>
              </div>
              <div>
                <small>Estimation indicative</small>
                <strong>
                  {money(intervention.estimate_min_cents)} – {money(intervention.estimate_max_cents)}
                </strong>
              </div>
              <div>
                <small>Artisan</small>
                <strong>
                  {intervention.artisan_id ? (
                    <button type="button" className={styles.link} onClick={() => onOpenArtisan(intervention.artisan_id!)} data-dossier-open-artisan={intervention.artisan_id}>
                      {artisanName(intervention.artisan_id) || "Dossier artisan"}
                    </button>
                  ) : (
                    "Non attribué"
                  )}
                </strong>
              </div>
              <div>
                <small>Client</small>
                <strong>
                  {intervention.client_id ? (
                    <button type="button" className={styles.link} onClick={() => onOpenClient(intervention.client_id!)} data-dossier-open-client={intervention.client_id}>
                      {actorLabel(intervention.client_id, { selfId: session.profileId, participants: operations?.participants, overview })}
                    </button>
                  ) : (
                    "—"
                  )}
                </strong>
              </div>
              <div>
                <small>Créée</small>
                <strong>{dateTime(intervention.created_at)}</strong>
              </div>
              {intervention.updated_at && (
                <div>
                  <small>Dernière mise à jour</small>
                  <strong>{dateTime(intervention.updated_at)}</strong>
                </div>
              )}
              {intervention.completed_at && (
                <div>
                  <small>Terminée</small>
                  <strong>{dateTime(intervention.completed_at)}</strong>
                </div>
              )}
              {intervention.paid_at && (
                <div>
                  <small>Réglée</small>
                  <strong>{dateTime(intervention.paid_at)}</strong>
                </div>
              )}
              {intervention.site_id && (
                <div>
                  <small>Site professionnel</small>
                  <strong className={styles.mono}>{session.data.sites.find((s) => s.id === intervention.site_id)?.name || shortUser(intervention.site_id)}</strong>
                </div>
              )}
            </div>
          </section>

          <Panel title="Parcours du dossier">
            {intervention.status === "cancelled" ? (
              <div className={styles.panelBody}>
                <p>
                  <Tag tone="red">Annulée</Tag> Ce dossier a été annulé ou clôturé. Le journal ci-dessous indique par qui et quand.
                </p>
              </div>
            ) : (
              <ol className={styles.steps}>
                {STEP_ORDER.map((s, index) => (
                  <li key={s} className={`${index <= reached ? styles.reached : ""} ${index === reached ? styles.current : ""}`}>
                    <span aria-hidden="true">{index <= reached ? <Icon name="check" size={12} /> : index + 1}</span>
                    {STATUS[s]}
                    {index === reached && <span className="sr-only">(étape actuelle)</span>}
                  </li>
                ))}
              </ol>
            )}
          </Panel>

          <Panel
            title="Devis"
            count={detail === undefined ? undefined : quotes.length}
            intro="Versions successives transmises par l’artisan, de la plus récente à la plus ancienne. L’acceptation reste une action du client."
          >
            {detail === undefined ? (
              <Loader label="Lecture des devis du dossier…" />
            ) : (
              <>
                <QuoteList quotes={quotes} />
                <Basis>
                  {detail
                    ? detail.quotes_limited
                      ? `${detail.quotes_limit} derniers devis affichés ; les versions plus anciennes ne sont pas transmises.`
                      : `Devis lus directement sur le dossier : ${quotes.length} au total.`
                    : "Devis présents dans l’espace de travail chargé ; la lecture complète du dossier est indisponible."}
                  {detailStale ? " La dernière lecture a échoué : devis issus de la lecture précédente." : ""}
                </Basis>
              </>
            )}
          </Panel>

          <Panel title="Opérations">
            {operationsLoading ? (
              <Loader label="Lecture des opérations…" />
            ) : !operations ? (
              <div className={styles.panelBody}>
                <Unavailable title="Opérations indisponibles" state={session.capabilities.operations} />
              </div>
            ) : (
              <>
                <dl className={styles.definitions}>
                  <dt>Participants</dt>
                  <dd>
                    {operations.participants.length
                      ? operations.participants.map((p) => (
                          <div key={p.id}>
                            {p.full_name} — {ROLE_NAMES[p.role as Role] || p.role}
                            {p.phone ? ` — ${p.phone}` : ""}
                          </div>
                        ))
                      : "Aucun participant identifié (artisan non attribué)."}
                  </dd>
                  {intervention.status !== "cancelled" && <>
                  <dt>Rendez-vous</dt>
                  <dd>
                    {operations.appointment
                      ? `${dateTime(operations.appointment.starts_at)} – ${dateTime(operations.appointment.ends_at)}${operations.appointment.note ? ` · ${operations.appointment.note}` : ""}`
                      : "Aucun rendez-vous enregistré."}
                  </dd>
                  </>}
                  <dt>Déplacement</dt>
                  <dd>{TRAVEL_STAGE[operations.travel_stage]}</dd>
                  <dt>Compte rendu</dt>
                  <dd>
                    {operations.report ? (
                      <>
                        {operations.report.summary}
                        {operations.report.checks.length > 0 && (
                          <ul className={styles.checks}>
                            {operations.report.checks.map((check, index) => (
                              <li key={`${check.label}-${index}`}>
                                <span>{check.label}</span>
                                <span>{CHECK_RESULT[check.result]}</span>
                              </li>
                            ))}
                          </ul>
                        )}
                        <small className={styles.muted}>
                          {reportDeclarant(operations.report.signature_name, operations.report.updated_at ? dateTime(operations.report.updated_at) : undefined)}
                        </small>
                        <ReportEvidenceSummary ops={operations} report={operations.report} noteClass={styles.muted} declarant={false} receiptVisible={false} openContext={session.mode === "demo" ? undefined : session.mutationContext} />
                      </>
                    ) : (
                      "Aucun compte rendu enregistré."
                    )}
                  </dd>
                  <dt>Historique</dt>
                  <dd>
                    {operations.history.length ? (
                      <ul className={styles.checks}>
                        {operations.history.map((event) => (
                          <li key={String(event.id)}>
                            <span>
                              {event.kind === "appointment" ? "Rendez-vous" : "Compte rendu"} · {actorLabel(event.actor_id, { selfId: session.profileId, participants: operations.participants, overview })}
                            </span>
                            <span>{dateTime(event.created_at)}</span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      "Aucun événement enregistré."
                    )}
                    <small className={styles.muted}>Les {operations.history_limit} derniers événements au plus sont transmis.</small>
                  </dd>
                </dl>
              </>
            )}
          </Panel>

          <Panel title="Journal du dossier" intro="Actions enregistrées, de la plus récente à la plus ancienne.">
            <div className={styles.panelBody}>
            {detailStale && <p role="status">La dernière lecture a échoué : ce journal provient de la lecture précédente.</p>}
            {detail?.audit?.status === "ok" ? <>
              {detail.audit.items.length ? <ul className={styles.checks}>
                {detail.audit.items.map(event => <li key={event.id}>
                  <span>{dossierAuditLabel(event.action, event.detail, (id) => (id ? overview?.artisans.find((a) => a.id === id)?.full_name ?? operations?.participants?.find((p) => p.id === id)?.full_name ?? null : null))} · {actorLabel(event.actor_id, { selfId: session.profileId, participants: operations?.participants, overview })}</span>
                  <span>{dateTime(event.created_at)}</span>
                </li>)}
              </ul> : <p>Aucune action enregistrée dans le journal de ce dossier.</p>}
              <p className={styles.muted}>{detail.audit.limited ? `Affichage limité aux ${detail.audit.limit} dernières actions.` : "Toutes les actions du journal sont affichées."}</p>
            </> : <>
              <p role="status">{demo ? "Le journal du dossier n’est pas simulé dans cette démonstration." : detail === undefined ? "Chargement du journal du dossier…" : "Le journal du dossier est momentanément indisponible."}</p>
              {!demo && <button type="button" className="button outline" onClick={() => setDetailAttempt(value => value + 1)}>Recharger le journal</button>}
            </>}
            </div>
          </Panel>

          <Panel title="Messages du dossier" count={messages.length} intro="Échanges entre le client, l’artisan et l’exploitant.">
            {!demo && tv.phase === "ready" && tv.older && (
              <div className={styles.panelBody}>
                <button type="button" className="button outline" data-admin-thread-older="" disabled={tv.loadingOlder} onClick={thread.loadOlder}>
                  {tv.loadingOlder ? "Chargement…" : tv.olderError ? "Réessayer" : "Charger les messages plus anciens"}
                </button>
                {tv.olderError && (
                  <p className={styles.muted} role="alert" data-admin-thread-older-error="">
                    Les messages plus anciens n’ont pas pu être chargés. Les messages affichés restent valables ;
                    « Réessayer » reprend à la même page.
                  </p>
                )}
              </div>
            )}
            {!demo && tv.phase === "ready" && tv.headError && (
              <div className={styles.panelBody} role="alert" data-admin-thread-head-error="">
                <p className={styles.muted}>
                  Un nouveau message n’a pas pu être vérifié. Les messages affichés restent valables.
                </p>
                <button type="button" className="button outline" onClick={thread.retryHead}>
                  Réessayer
                </button>
              </div>
            )}
            {!demo && tv.phase === "loading" ? (
              <div className={styles.panelBody} data-admin-thread="loading">
                <Loader label="Chargement des messages…" />
              </div>
            ) : !demo && tv.phase === "error" ? (
              <div className={styles.panelBody} data-admin-thread="error">
                <Unavailable title="Messages indisponibles" reason="Le fil de ce dossier n’a pas pu être lu. Aucun message n’est affiché à la place." onRetry={thread.retry} />
              </div>
            ) : !demo && tv.phase === "refused" ? (
              <div className={styles.panelBody} data-admin-thread="refused">
                <Unavailable
                  title="Messages inaccessibles"
                  reason={
                    tv.reason === "signed_out"
                      ? "Votre session a expiré. Reconnectez-vous pour lire ce fil."
                      : tv.reason === "forbidden"
                        ? "Vos droits ne permettent plus de lire ce fil."
                        : "Ce fil n’est pas accessible : le dossier est introuvable ou hors de vos droits."
                  }
                />
              </div>
            ) : messages.length ? (
              <div className={styles.messages}>
                {messages.map((m) => (
                  <article className={styles.message} key={m.id} data-message-id={m.id}>
                    <header>
                      <strong>{authorLabel(m, intervention, session.profileId, operations?.participants ?? [])}</strong>
                      <span>{dateTime(m.created_at)}</span>
                    </header>
                    <p>{m.body}</p>
                  </article>
                ))}
              </div>
            ) : (
              <div className={styles.panelBody}>
                <p className={styles.muted} data-admin-thread-empty="">
                  {demo ? "Aucun message chargé pour ce dossier." : "Aucun message dans ce dossier."}
                </p>
              </div>
            )}
            {/* Admin only: a refusal (401/403/404, any page) clears the rows and hides the composer
                until an authorized read succeeds under a new key (dossier or identity). */}
            {(demo || tv.phase !== "refused") && (
            <div className={styles.panelBody}>
              <AdminReplyComposer
                key={`${id}:${session.mutationContext.userId() ?? "anon"}:${session.mutationContext.generation()}`}
                intervention={intervention}
                demo={demo}
                context={session.mutationContext}
                onSent={(message) => {
                  setSentReplies((list) => [...list, message]);
                  void sessionRef.current.ensureFresh();
                }}
                onRefresh={() => {
                  setDetailAttempt((n) => n + 1);
                  if (!demo) thread.retry();
                  void sessionRef.current.ensureFresh();
                }}
              />
            </div>
            )}
          </Panel>

          <WarrantyPanel interventionId={id} demo={demo} role="admin" context={session.mutationContext} />
        </div>
        <aside>
          <ReassignPanel
            key={`reassign|${id}|${session.mutationContext.userId() ?? "-"}|${session.mutationContext.generation()}`}
            session={session}
            intervention={intervention}
            artisans={approvedArtisans}
            capability={caps ? caps.dispatch_before_quote_acceptance : null}
            overviewFailed={overviewFailed}
            artisanName={artisanName}
          />
          <CloseDossierPanel key={`close|${id}|${session.mutationContext.userId() ?? "-"}|${session.mutationContext.generation()}`} session={session} intervention={intervention} />
        </aside>
      </div>
    </>
  );
}

// Quotes of a dossier, each expandable to its lines. Reference = quoteRef, full id in the detail.
function QuoteList({ quotes }: { quotes: Quote[] }) {
  if (!quotes.length)
    return (
      <div className={styles.panelBody}>
        <p className={styles.muted}>Aucun devis transmis pour ce dossier.</p>
      </div>
    );
  return (
    <ul className={styles.quoteList}>
      {quotes.map((q) => {
        const s = QUOTE_STATUS[q.status];
        return (
          <li key={q.id}>
            <details className={styles.quote}>
              <summary>
                <span className={styles.mono}>{quoteRef(q.id)}</span>
                <span>{dateTime(q.created_at)}</span>
                <Tag tone={s?.tone || "neutral"}>{s?.label || q.status}</Tag>
                <strong className={styles.mono}>{money(q.total_cents)} TTC</strong>
                <span className={styles.quoteToggle} aria-hidden="true" />
              </summary>
              <div className={styles.quoteBody}>
                {q.lines.length ? (
                  <div className={styles.quoteLinesWrap}>
                    <table className={styles.quoteLines}>
                      <caption className="sr-only">Lignes du devis {quoteRef(q.id)}</caption>
                      <thead>
                        <tr>
                          <th scope="col">Désignation</th>
                          <th scope="col">Quantité</th>
                          <th scope="col">Prix unitaire HT</th>
                          <th scope="col">Total ligne HT</th>
                        </tr>
                      </thead>
                      <tbody>
                        {q.lines.map((line, index) => (
                          <tr key={`${line.label}-${index}`}>
                            <td>{line.label}</td>
                            <td className={styles.mono}>{line.quantity}</td>
                            <td className={styles.mono}>{money(line.unit_price_cents)}</td>
                            <td className={styles.mono}>{money(line.quantity * line.unit_price_cents)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className={styles.muted}>Aucune ligne transmise pour ce devis.</p>
                )}
                <dl className={styles.quoteTotals}>
                  <dt>Total HT</dt>
                  <dd className={styles.mono}>{money(q.subtotal_cents)}</dd>
                  <dt>TVA ({String(q.tax_rate).replace(".", ",")} %)</dt>
                  <dd className={styles.mono}>{money(q.tax_cents)}</dd>
                  <dt>Total TTC</dt>
                  <dd className={styles.mono}>
                    <strong>{money(q.total_cents)}</strong>
                  </dd>
                  {q.accepted_at && (
                    <>
                      <dt>Accepté le</dt>
                      <dd>{dateTime(q.accepted_at)}</dd>
                    </>
                  )}
                </dl>
                <p className={styles.quoteId}>
                  Code du devis : <span className={styles.mono}>{q.id}</span>
                </p>
              </div>
            </details>
          </li>
        );
      })}
    </ul>
  );
}

function ReassignPanel({
  session,
  intervention,
  artisans,
  capability,
  overviewFailed,
  artisanName,
}: {
  session: Session;
  intervention: Intervention;
  artisans: OverviewArtisan[];
  capability: boolean | null;
  overviewFailed: boolean;
  artisanName: (id: string | null | undefined) => string | undefined;
}) {
  const [target, setTarget] = useState("");
  // ADM-03 live: label of the artisan chosen in the server directory (beyond the 100 overview rows).
  const [pickedName, setPickedName] = useState<string | null>(null);
  const live = session.mode !== "demo";
  const [reason, setReason] = useState("");
  const [touched, setTouched] = useState(false);
  const eligible = REASSIGNABLE.includes(intervention.status);
  const reasonError = reason.trim().length < 10 ? "Indiquez un motif d’au moins 10 caractères ; il sera partagé avec les participants." : "";
  const sameArtisan = target && target === intervention.artisan_id ? "Cet artisan est déjà attribué au dossier." : "";
  const noChange = !target && !intervention.artisan_id ? "Le dossier est déjà en attente d’attribution." : "";
  const error = reasonError || sameArtisan || noChange;
  const targetName = target ? (live ? pickedName : artisans.find((a) => a.id === target)?.full_name) || "l’artisan choisi" : null;
  const title = intervention.artisan_id ? "Réaffectation" : "Attribution";
  const quoteAccepted = intervention.status === "accepted";
  const consequence = quoteAccepted
    ? "Le devis accepté par le client sera annulé et le rendez-vous supprimé."
    : "Les devis envoyés seront refusés et le rendez-vous supprimé.";

  let body: ReactNode;
  if (capability === null) {
    body = overviewFailed ? (
      <Unavailable title={title} state={session.capabilities.adminOverview} reason="La vue d’ensemble n’a pas pu être chargée ; actualisez les données pour savoir si l’artisan peut être choisi ou changé." />
    ) : (
      <Loader label="Chargement…" />
    );
  } else if (!capability) {
    body = <Unavailable title={title} reason="Le choix de l’artisan par l’administration n’est pas activé sur ce service." />;
  } else if (!eligible) {
    body = (
      <Unavailable
        title="L’artisan ne peut plus être changé"
        reason={`Possible uniquement avant le début des travaux. Statut actuel : ${STATUS[intervention.status]}.`}
      />
    );
  } else {
    body = (
      <>
        <p>
          Artisan actuel : <strong>{intervention.artisan_id ? artisanName(intervention.artisan_id) || "attribué" : "aucun"}</strong>
        </p>
        {live ? (
          <ArtisanPicker
            context={session.mutationContext}
            dossierId={intervention.id}
            load={session.loadAdminDirectory}
            value={target}
            currentId={intervention.artisan_id ?? null}
            onChange={(id, artisan) => {
              setTarget(id);
              setPickedName(artisan?.full_name ?? null);
            }}
          />
        ) : (
        <Field label="Nouvel artisan" hint="Seuls les artisans approuvés sont proposés.">
          <select value={target} onChange={(e) => setTarget(e.target.value)}>
            <option value="">Remettre en attente d’attribution</option>
            {artisans.map((a) => (
              <option key={a.id} value={a.id}>
                {a.full_name}
                {a.company_name ? ` — ${a.company_name}` : ""}
              </option>
            ))}
          </select>
        </Field>
        )}
        {!live && !artisans.length && <p className={styles.formNote}>Aucun artisan approuvé parmi les artisans chargés : seule la remise en attente est possible.</p>}
        <Field label="Motif (obligatoire)" error={touched ? error : undefined}>
          <textarea rows={3} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Motif, partagé avec le client et les artisans concernés (l’artisan retiré le reçoit dans sa notification)" />
        </Field>
        <ul className={styles.effects}>
          <li>
            {quoteAccepted
              ? "Le devis accepté par le client est annulé : le nouvel artisan devra en envoyer un autre."
              : "Les devis envoyés et non acceptés sont refusés."}
          </li>
          <li>Le rendez-vous éventuel est supprimé.</li>
          <li>Le motif est partagé avec les participants du dossier.</li>
          <li>{target ? "Le dossier passe au statut « Artisan affecté »." : "Le dossier repasse en recherche d’un artisan."}</li>
        </ul>
        {!error ? (
          <ConfirmAction
            label={target ? (intervention.artisan_id ? "Réaffecter" : "Attribuer") : "Remettre en attente"}
            className="button primary"
            message={
              target
                ? `${intervention.artisan_id ? "Réaffecter" : "Attribuer"} ce dossier à ${targetName} ? ${consequence}`
                : `Remettre ce dossier en attente d’attribution ? ${consequence}`
            }
            confirmLabel={target && !intervention.artisan_id ? "Confirmer l’attribution" : "Confirmer la réaffectation"}
            busy={session.busy}
            onConfirm={async () => {
              const saved = await session.operate(intervention.id, { action: "reassign", artisan_id: target || null, reason: reason.trim() });
              if (saved) {
                setReason("");
                setTouched(false);
              }
            }}
          />
        ) : (
          <button type="button" className="button primary" disabled={session.busy} onClick={() => setTouched(true)}>
            {target ? (intervention.artisan_id ? "Réaffecter" : "Attribuer") : "Remettre en attente"}
          </button>
        )}
      </>
    );
  }
  return (
    <Panel title={title}>
      <div className={styles.panelBody}>{body}</div>
    </Panel>
  );
}

/** A dossier that cannot be finished: closed by the administration, with a reason the client and the
 *  artisan can read. The server refuses it once the dossier is settled or a payment exists. */
function CloseDossierPanel({ session, intervention }: { session: Session; intervention: Intervention }) {
  const [reason, setReason] = useState("");
  const [touched, setTouched] = useState(false);
  if (intervention.status === "paid" || intervention.status === "cancelled") return null;
  const error = reason.trim().length < 10 ? "Expliquez pourquoi en 10 caractères au moins." : "";
  return (
    <Panel title="Clôturer le dossier" intro="Pour un dossier qui ne pourra pas aller à son terme. Cette décision est définitive.">
      <div className={styles.panelBody} data-admin-close="">
        <Field label="Motif de la clôture (obligatoire)" hint="Le client et l’artisan le liront dans les messages du dossier." error={touched ? error : undefined}>
          <textarea rows={3} maxLength={2000} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <ul className={styles.effects}>
          <li>Le dossier passe au statut « {STATUS.cancelled} » et ne peut plus être rouvert.</li>
          <li>Le devis en cours et le rendez-vous sont annulés.</li>
          <li>Si le client a donné une empreinte de carte, sa libération est demandée : rien n’est débité.</li>
          <li>Impossible si un paiement existe déjà : il se traite d’abord dans Finance.</li>
        </ul>
        {error ? (
          <button type="button" className="button outline" disabled={session.busy} onClick={() => setTouched(true)}>
            Clôturer ce dossier
          </button>
        ) : (
          <ConfirmAction
            danger
            className="button outline"
            label="Clôturer ce dossier"
            message={`Clôturer définitivement le dossier ${shortId(intervention.id)} ? Le client et l’artisan seront prévenus et liront votre motif. Ce choix ne peut pas être annulé.`}
            confirmLabel="Confirmer la clôture"
            busy={session.busy}
            onConfirm={async () => {
              if (await session.operate(intervention.id, { action: "admin_close", reason: reason.trim() })) setReason("");
            }}
          />
        )}
      </div>
    </Panel>
  );
}

// ---- Assistance (contract WEB-PWA-SUPPORT-001) ---------------------------------------------
// Private persistent tickets handled by the platform administration. The server names the creator
// to the operators; without a name, the user is shown as "Utilisateur" plus a shortened identifier.
/** Who asks: name, role and a link to the record of a client or an artisan. */
function TicketCreator({ ticket: t, onNavigate }: { ticket: SupportDetail["ticket"]; onNavigate: (view: View, param: string) => void }) {
  const role = t.creator_role as Role | null | undefined;
  const record: View | null = role === "artisan" ? "admin-artisan" : role === "client" || role === "manager" ? "admin-clients" : null;
  const name = t.creator_name || "Utilisateur";
  return (
    <span className={styles.cellStack} data-ticket-creator={t.creator_id}>
      {record ? (
        <button type="button" className={`${styles.link} ${styles.inlineLink}`} onClick={() => onNavigate(record, t.creator_id)} data-ticket-open-creator={record}>
          {name}
        </button>
      ) : (
        <span>{name}</span>
      )}
      <small>{role && ROLE_NAMES[role] ? ROLE_NAMES[role] : <span className={styles.mono}>{shortUser(t.creator_id)}</span>}</small>
    </span>
  );
}
const SUPPORT_STATUS: Record<SupportStatus, { label: string; tone: Tone }> = {
  open: { label: "Ouverte", tone: "blue" },
  in_progress: { label: "En cours", tone: "amber" },
  awaiting_user: { label: "Réponse attendue de l’utilisateur", tone: "violet" },
  resolved: { label: "Résolue", tone: "green" },
};
// Transitions the contract allows from each state; the server refuses anything else.
const SUPPORT_TRANSITIONS: Record<SupportStatus, readonly SupportStatus[]> = {
  open: ["in_progress", "awaiting_user", "resolved"],
  in_progress: ["awaiting_user", "resolved"],
  awaiting_user: ["in_progress", "resolved"],
  resolved: ["in_progress"],
};
const SUPPORT_SEARCH_HELP =
  "Recherche littérale sur le sujet : 2 à 80 caractères, lettres, chiffres, espaces, tirets et apostrophes.";
const SUPPORT_BODY_MAX = 4000;
const SUPPORT_HISTORY_LIMIT = 50;
type SupportFilters = { status: "" | SupportStatus; q: string };
const NO_SUPPORT_FILTERS: SupportFilters = { status: "", q: "" };

const mergeById = <T extends { id: string }>(current: T[], added: T[]) => {
  const seen = new Set(current.map((x) => x.id));
  return [...current, ...added.filter((x) => !seen.has(x.id))];
};
function SupportStatusTag({ status }: { status: SupportStatus }) {
  const s = SUPPORT_STATUS[status];
  return <Tag tone={s.tone}>{s.label}</Tag>;
}

// Server-paginated list of every ticket of the platform (scope all), on the directory model:
// a filter change restarts from the first page (the cursor is bound to the filters), "Précédent"
// replays the cursors kept client-side, the total is the server count.
// undefined = loading, null = unavailable (capabilities.support tells why).
function useSupportList(session: Session, ticketId: string) {
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const [filters, setFilters] = useState<SupportFilters>(NO_SUPPORT_FILTERS);
  const [limit, setLimit] = useState<PageSize>(25);
  const [position, setPosition] = useState<PagePosition>(FIRST_PAGE);
  const [previous, setPrevious] = useState<PagePosition[]>([]);
  const [search, setSearchText] = useState("");
  const [searchError, setSearchError] = useState("");
  const [page, setPage] = useState<SupportListPage | null | undefined>(undefined);
  const [attempt, setAttempt] = useState(0);
  const requestId = useRef(0);
  const wasOnTicket = useRef(false);

  useEffect(() => {
    const my = ++requestId.current;
    setPage(undefined);
    void sessionRef.current
      .loadSupportTickets({
        scope: "all",
        status: filters.status || undefined,
        q: filters.q || undefined,
        limit,
        cursor: position.cursor,
      })
      .then((result) => {
        if (my === requestId.current) setPage(result);
      });
  }, [filters, limit, position, attempt, session.refreshedAt, session.mode]);
  // Coming back from a ticket: its replies and state changes must appear in the list.
  useEffect(() => {
    if (ticketId) {
      wasOnTicket.current = true;
    } else if (wasOnTicket.current) {
      wasOnTicket.current = false;
      setAttempt((n) => n + 1);
    }
  }, [ticketId]);

  const restart = (next: Partial<SupportFilters>) => {
    setFilters((f) => ({ ...f, ...next }));
    setPosition(FIRST_PAGE);
    setPrevious([]);
  };
  const changeLimit = (next: PageSize) => {
    setLimit(next);
    setPosition(FIRST_PAGE);
    setPrevious([]);
  };
  const reset = () => {
    setSearchText("");
    setSearchError("");
    setLimit(25);
    restart(NO_SUPPORT_FILTERS);
  };
  const setSearch = (value: string) => {
    setSearchText(value);
    if (searchError) setSearchError("");
  };
  const submitSearch = (event: FormEvent) => {
    event.preventDefault();
    const check = checkSearch(search);
    if (!check.ok) {
      setSearchError(check.error);
      return;
    }
    setSearchError("");
    setSearchText(check.value);
    if (check.value !== filters.q) restart({ q: check.value });
  };
  const goNext = () => {
    if (!page?.page.next_cursor) return;
    setPrevious((stack) => [...stack, position]);
    setPosition({ cursor: page.page.next_cursor, offset: position.offset + page.tickets.length });
  };
  const goPrevious = () => {
    const last = previous[previous.length - 1];
    if (!last) return;
    setPrevious((stack) => stack.slice(0, -1));
    setPosition(last);
  };
  return {
    page,
    rows: page?.tickets ?? [],
    filters,
    limit,
    position,
    hasPrevious: previous.length > 0,
    search,
    searchError,
    setSearch,
    submitSearch,
    restart,
    changeLimit,
    reset,
    retry: () => setAttempt((n) => n + 1),
    goNext,
    goPrevious,
  };
}

function AssistanceCentre({
  session,
  ticketId,
  onOpenTicket,
  onBack,
  onOpenDossier,
  onNavigate,
}: {
  session: Session;
  onNavigate: (view: View, param: string) => void;
  ticketId: string;
  onOpenTicket: (id: string) => void;
  onBack: () => void;
  onOpenDossier: (id: string) => void;
}) {
  const list = useSupportList(session, ticketId);
  if (ticketId) return <SupportTicketView key={ticketId} session={session} id={ticketId} onBack={onBack} onOpenDossier={onOpenDossier} onNavigate={onNavigate} />;

  const { page, rows, filters } = list;
  const filtering = Boolean(filters.status || filters.q);
  let body: ReactNode;
  if (page === undefined) {
    body = <Loader label="Chargement des demandes d’assistance…" />;
  } else if (page === null) {
    const state = session.capabilities.support;
    body = (
      <div className={styles.panelBody}>
        <Unavailable
          title="Centre d’assistance indisponible"
          state={state}
          reason={
            state === "available"
              ? "La liste des demandes n’a pas pu être chargée. Vérifiez les filtres ou réessayez dans un instant."
              : "L’assistance n’est pas encore activée sur ce service. Les messages des dossiers restent lisibles ci-dessous."
          }
        >
          <div className={styles.actions} style={{ marginTop: 12 }}>
            <button type="button" className="button outline" onClick={list.retry}>
              <Icon name="refresh" size={16} />
              Réessayer
            </button>
          </div>
        </Unavailable>
      </div>
    );
  } else if (!rows.length) {
    body = (
      <DirectoryEmpty
        directory={list}
        filtering={filtering}
        icon="message"
        texts={{
          gone: "Cette page ne contient plus de demande",
          noMatch: "Aucune demande ne correspond",
          none: "Aucune demande d’assistance",
          noneText: "Les demandes envoyées par les utilisateurs depuis leur espace apparaîtront ici.",
        }}
      />
    );
  } else {
    body = (
      <DataTable
        caption="Demandes d’assistance"
        rows={rows}
        keyOf={(t) => t.id}
        columns={[
          {
            key: "subject",
            label: "Sujet",
            wide: true,
            render: (t) => (
              <span className={styles.cellStack}>
                <button type="button" className={`${styles.link} ${styles.subjectLink}`} onClick={() => onOpenTicket(t.id)}>
                  {t.subject}
                </button>
                <small className={styles.mono}>{supportReference(t.id)}</small>
              </span>
            ),
          },
          { key: "status", label: "État", render: (t) => <SupportStatusTag status={t.status} /> },
          {
            key: "creator",
            label: "Demandeur",
            render: (t) => <TicketCreator ticket={t} onNavigate={onNavigate} />,
          },
          {
            key: "dossier",
            label: "Dossier lié",
            render: (t) =>
              t.intervention_id ? (
                <button type="button" className={`${styles.link} ${styles.mono}`} onClick={() => onOpenDossier(t.intervention_id as string)}>
                  {shortId(t.intervention_id)}
                </button>
              ) : (
                <span className={styles.muted}>Aucun</span>
              ),
          },
          { key: "activity", label: "Dernière activité", render: (t) => dateTime(t.updated_at) },
        ]}
        empty={null}
      />
    );
  }

  return (
    <Panel
      title="Demandes d’assistance"
      count={page?.page.total}
      intro="Demandes privées envoyées par les utilisateurs depuis leur espace, traitées par l’administration. Pour chaque réponse ou changement d’état, l’utilisateur est prévenu dans son espace ; cet écran n’envoie ni appel ni SMS."
    >
      <form className={styles.filters} onSubmit={list.submitSearch} noValidate>
        <DirectorySearch id="admin-support-search" label="Recherche sur le sujet" placeholder="Mot du sujet" directory={list} />
        <Segments
          label="État"
          value={filters.status}
          options={[
            ["", "Toutes"],
            ["open", "Ouvertes"],
            ["in_progress", "En cours"],
            ["awaiting_user", "Réponse attendue de l’utilisateur"],
            ["resolved", "Résolues"],
          ]}
          onChange={(status) => list.restart({ status })}
        />
        <PageSizeSelect label="Demandes par page" directory={list} />
        <button type="button" className={styles.link} onClick={list.reset}>
          <Icon name="refresh" size={15} />
          Réinitialiser
        </button>
        <p
          id="admin-support-search-help"
          className={styles.searchHelp}
          data-error={list.searchError ? "true" : undefined}
          role={list.searchError ? "alert" : undefined}
        >
          {list.searchError || SUPPORT_SEARCH_HELP}
        </p>
      </form>
      {body}
      <DirectoryPager directory={list} noun={{ one: "demande", many: "demandes" }} />
      {page && <Basis>{DIRECTORY_TOTAL_NOTE}</Basis>}
    </Panel>
  );
}

// One ticket: header, immutable timeline (events ascending, one per version), reply and state
// change with the exact expected version. A 409 keeps the typed text and asks for a re-read.
type SupportThread = { detail: SupportDetail; events: SupportEvent[]; messages: SupportMessage[] };
function SupportTicketView({
  session,
  id,
  onBack,
  onOpenDossier,
  onNavigate,
}: {
  session: Session;
  id: string;
  onBack: () => void;
  onOpenDossier: (id: string) => void;
  onNavigate: (view: View, param: string) => void;
}) {
  const sessionRef = useRef(session);
  sessionRef.current = session;
  // undefined = loading, null = unknown / unreadable / unavailable.
  const [thread, setThread] = useState<SupportThread | null | undefined>(undefined);
  const [attempt, setAttempt] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [body, setBody] = useState("");
  const [bodyError, setBodyError] = useState("");
  const [sending, setSending] = useState(false);
  const [conflict, setConflict] = useState("");
  const [failure, setFailure] = useState("");
  const [target, setTarget] = useState<"" | SupportStatus>("");
  const requestId = useRef(0);

  useEffect(() => {
    const my = ++requestId.current;
    setThread(undefined);
    setConflict("");
    setFailure("");
    void sessionRef.current.loadSupportTicket(id, { limit: SUPPORT_HISTORY_LIMIT }).then((result) => {
      if (my !== requestId.current) return;
      setThread(result ? { detail: result, events: result.events, messages: result.messages } : null);
    });
  }, [id, attempt]);
  // The typed text survives a re-read after a conflict, not a change of ticket.
  useEffect(() => {
    setBody("");
    setBodyError("");
    setTarget("");
  }, [id]);

  const reread = () => setAttempt((n) => n + 1);

  const loadMore = async () => {
    if (!thread || thread.detail.page.next_after_version === null) return;
    setLoadingMore(true);
    const more = await sessionRef.current.loadSupportTicket(id, {
      limit: SUPPORT_HISTORY_LIMIT,
      after_version: thread.detail.page.next_after_version,
    });
    setLoadingMore(false);
    if (!more) {
      setFailure("La suite de l’historique n’a pas pu être chargée. Réessayez dans un instant.");
      return;
    }
    setFailure("");
    setThread((t) =>
      t ? { detail: more, events: mergeById(t.events, more.events), messages: mergeById(t.messages, more.messages) } : t,
    );
  };

  // Applies a server result: new version and appended message/event, or the conflict to show.
  const runCommand = async (command: SupportCommand) => {
    const result = await sessionRef.current.supportCommand(id, command);
    if (result.ok) {
      setConflict("");
      setFailure("");
      setThread((t) =>
        t
          ? {
              detail: {
                ...t.detail,
                ticket: result.ticket,
                page: {
                  ...t.detail.page,
                  total_events: t.detail.page.total_events + 1,
                  total_messages: t.detail.page.total_messages + (result.message ? 1 : 0),
                },
              },
              events: mergeById(t.events, [result.event]),
              messages: result.message ? mergeById(t.messages, [result.message]) : t.messages,
            }
          : t,
      );
      return true;
    }
    if (result.conflict) setConflict(result.message);
    else setFailure(result.message);
    return false;
  };

  const submitReply = async (event: FormEvent) => {
    event.preventDefault();
    if (!thread) return;
    const text = body.trim();
    if (!text) {
      setBodyError("Saisissez votre réponse avant d’envoyer.");
      return;
    }
    if (text.length > SUPPORT_BODY_MAX) {
      setBodyError(`La réponse est limitée à ${SUPPORT_BODY_MAX} caractères.`);
      return;
    }
    setBodyError("");
    setSending(true);
    const ok = await runCommand({ action: "reply", expected_version: thread.detail.ticket.version, body: text });
    setSending(false);
    if (ok) setBody("");
  };

  const back = (
    <button type="button" className={styles.backLink} onClick={onBack}>
      <Icon name="back" size={16} />
      Retour aux demandes
    </button>
  );
  if (thread === undefined)
    return (
      <>
        {back}
        <Loader label="Chargement de la demande…" />
      </>
    );
  if (thread === null) {
    const state = session.capabilities.support;
    return (
      <>
        {back}
        <Panel title="Demande d’assistance">
          <div className={styles.panelBody}>
            <Unavailable
              title="Demande indisponible"
              state={state}
              reason={
                state === "available"
                  ? "Cette demande est introuvable ou n’a pas pu être chargée."
                  : "L’assistance n’est pas encore activée sur ce service."
              }
            >
              <div className={styles.actions} style={{ marginTop: 12 }}>
                <button type="button" className="button outline" onClick={reread}>
                  <Icon name="refresh" size={16} />
                  Réessayer
                </button>
              </div>
            </Unavailable>
          </div>
        </Panel>
      </>
    );
  }

  const { ticket, permissions, page } = thread.detail;
  const events = [...thread.events].sort((a, b) => a.version - b.version);
  const messageById = new Map(thread.messages.map((m) => [m.id, m]));
  const me = session.profileId;
  const authorOf = (m: SupportMessage) =>
    m.author_kind === "admin" ? (m.author_id === me ? "Assistance (vous)" : "Assistance") : ticket.creator_name || "Utilisateur";
  const actorOf = (actorId: string) => (actorId === me ? "par vous" : "par l’assistance");
  const targets = SUPPORT_TRANSITIONS[ticket.status];
  const chosen = target && targets.includes(target) ? target : "";
  const resolved = ticket.status === "resolved";
  const busy = session.busy || sending;
  const remaining = SUPPORT_BODY_MAX - body.trim().length;

  const statusControl = permissions.can_set_status && (
    <div className={styles.statusControl}>
      <Field
        label="Nouvel état"
        hint={`État actuel : ${SUPPORT_STATUS[ticket.status].label}. Seuls les passages autorisés depuis cet état sont proposés.`}
      >
        <select value={chosen} onChange={(e) => setTarget(e.target.value as "" | SupportStatus)} disabled={busy}>
          <option value="">Choisir un état</option>
          {targets.map((s) => (
            <option key={s} value={s}>
              {SUPPORT_STATUS[s].label}
            </option>
          ))}
        </select>
      </Field>
      <ConfirmAction
        label="Changer l’état"
        message={
          chosen
            ? `Passer la demande de « ${SUPPORT_STATUS[ticket.status].label} » à « ${SUPPORT_STATUS[chosen].label} ». Le changement est inscrit dans l’historique visible par l’utilisateur.`
            : ""
        }
        confirmLabel="Confirmer"
        busy={busy || !chosen}
        onConfirm={async () => {
          if (!chosen) return;
          const ok = await runCommand({ action: "set_status", expected_version: ticket.version, status: chosen });
          if (ok) setTarget("");
        }}
      />
    </div>
  );

  return (
    <>
      {back}
      <section className={styles.panel}>
        <div className={styles.ticketHead}>
          <div>
            <h2>{ticket.subject}</h2>
            <p>
              Créée le {dateTime(ticket.created_at)} · dernière activité le {dateTime(ticket.updated_at)}
            </p>
          </div>
          <SupportStatusTag status={ticket.status} />
        </div>
        <dl className={styles.definitions}>
          <dt>Demandeur</dt>
          <dd><TicketCreator ticket={ticket} onNavigate={onNavigate} /></dd>
          <dt>Dossier lié</dt>
          <dd>
            {ticket.intervention_id ? (
              <button type="button" className={`${styles.link} ${styles.inlineLink}`} onClick={() => onOpenDossier(ticket.intervention_id as string)}>
                Ouvrir le dossier <span className={styles.mono}>{shortId(ticket.intervention_id)}</span>
              </button>
            ) : (
              "Aucun dossier lié"
            )}
          </dd>
          <dt>Référence</dt>
          <dd className={styles.mono}>{supportReference(ticket.id)}</dd>
          <dt>Historique</dt>
          <dd>
            {page.total_events} {page.total_events === 1 ? "événement" : "événements"} · {page.total_messages}{" "}
            {page.total_messages === 1 ? "message" : "messages"} · version {ticket.version}
          </dd>
        </dl>
      </section>

      <ReportedMessage key={attempt} session={session} ticket={ticket} onChanged={reread} />
      <Panel title="Historique" count={events.length} intro="Les réponses et les changements d’état sont présentés du plus ancien au plus récent.">
        <ol className={styles.timeline}>
          {events.map((ev) => {
            const msg = ev.message_id ? messageById.get(ev.message_id) : undefined;
            if (ev.kind === "status_changed")
              return (
                <li key={ev.id} className={styles.timelineEvent}>
                  <span>
                    État passé de « {ev.from_status ? SUPPORT_STATUS[ev.from_status].label : "—"} » à « {SUPPORT_STATUS[ev.to_status].label} »
                  </span>
                  <small>
                    {actorOf(ev.actor_id)} · {dateTime(ev.created_at)}
                  </small>
                </li>
              );
            const fromAdmin = msg ? msg.author_kind === "admin" : false;
            return (
              <li key={ev.id} className={`${styles.message} ${fromAdmin ? styles.fromAdmin : ""}`}>
                <header>
                  <strong>{msg ? authorOf(msg) : ev.kind === "ticket_created" ? "Utilisateur" : "Réponse"}</strong>
                  <span>
                    {ev.kind === "ticket_created" ? "Demande créée · " : ""}
                    {dateTime(ev.created_at)}
                  </span>
                </header>
                {msg ? <p>{msg.body}</p> : <p className={styles.muted}>Message non chargé dans cette page de l’historique.</p>}
              </li>
            );
          })}
        </ol>
        {page.has_more && page.next_after_version !== null && (
          <div className={styles.timelineMore}>
            <button type="button" className="button outline" onClick={() => void loadMore()} disabled={loadingMore}>
              {loadingMore ? "Chargement…" : "Charger la suite"}
            </button>
            <span className={styles.muted}>
              {events.length} sur {page.total_events} {page.total_events === 1 ? "événement" : "événements"} affichés
            </span>
          </div>
        )}
      </Panel>

      <Panel title="Traitement">
        <div className={styles.panelBody}>
          {conflict && (
            <div className={styles.conflict} role="alert">
              <Icon name="warning" size={16} />
              <div>
                <strong>La demande a changé depuis votre lecture.</strong>
                <p>{conflict} Votre texte est conservé : relisez la demande, puis renvoyez-le si nécessaire.</p>
                <button type="button" className="button outline" onClick={reread}>
                  <Icon name="refresh" size={16} />
                  Relire la demande
                </button>
              </div>
            </div>
          )}
          {failure && (
            <p className={styles.inlineError} role="alert">
              {failure}
            </p>
          )}
          {permissions.can_reply ? (
            <form onSubmit={(e) => void submitReply(e)} noValidate>
              <Field
                label="Votre réponse"
                hint={`Visible par l’utilisateur dans son espace. ${remaining >= 0 ? `${remaining} caractères restants.` : ""}`}
                error={bodyError}
              >
                <textarea
                  value={body}
                  onChange={(e) => {
                    setBody(e.target.value);
                    if (bodyError) setBodyError("");
                  }}
                  rows={5}
                  maxLength={SUPPORT_BODY_MAX + 200}
                  disabled={busy}
                  placeholder="Réponse de l’assistance"
                />
              </Field>
              {resolved ? (
                <p className={styles.formNote}>
                  Cette demande est résolue : rouvrez-la (état « {SUPPORT_STATUS.in_progress.label} ») avant d’envoyer une réponse. Votre texte est conservé.
                </p>
              ) : (
                <div className={styles.actions}>
                  <button type="submit" className="button primary" disabled={busy || Boolean(conflict)}>
                    <Icon name="send" size={16} />
                    {sending ? "Envoi…" : "Envoyer la réponse"}
                  </button>
                </div>
              )}
              {conflict && !resolved && <p className={styles.formNote}>Relisez la demande avant de renvoyer votre réponse.</p>}
            </form>
          ) : (
            <p className={styles.formNote}>Vous ne pouvez pas répondre à cette demande.</p>
          )}
          {statusControl}
          {!permissions.can_reply && !permissions.can_set_status && (
            <p className={styles.formNote}>Aucune action n’est possible sur cette demande avec vos droits actuels.</p>
          )}
        </div>
      </Panel>
    </>
  );
}

// ---- ADM-06 : modération des avis dans « Avis & Notes » ----------------------------------------
// The moderation leaf (PlatformModerationView via PlatformPage, contract platform-operations/reviews)
// is embedded ONLY when the server reply to /me grants `reviews_moderation` (or super admin) —
// the same fail-closed gate as the « Modération » entry. PlatformPage keeps its own loading, error,
// empty, 503 and read-only states; nothing is loaded or simulated without that right.
export const REVIEWS_MODERATION_NOT_ALLOWED =
  "Vos droits d’opérateur, tels que vérifiés par la plateforme, ne couvrent pas la modération des avis. Les avis ci-dessus restent affichés tels que publiés.";
export const REVIEWS_MODERATION_UNVERIFIED =
  "Vos droits d’opérateur n’ont pas encore été vérifiés par la plateforme : la modération n’est pas chargée. Les avis ci-dessus restent affichés tels que publiés.";
export function reviewsModerationMode(access: Session["platformAccess"]): "embedded" | "not_allowed" | "unverified" {
  if (platformViewAllowed(access, "platform-moderation")) return "embedded";
  return access ? "not_allowed" : "unverified";
}
export function ReviewsModeration({ session, onOpenModeration }: { session: Session; onOpenModeration(): void }) {
  const mode = reviewsModerationMode(session.platformAccess);
  if (mode === "embedded")
    return (
      <section className={styles.moderation} aria-labelledby="admin-reviews-moderation" data-reviews-moderation="embedded">
        <h2 id="admin-reviews-moderation">Modération des avis</h2>
        <PlatformPage session={session} view="platform-moderation" withTitle={false} />
      </section>
    );
  return (
    <Unavailable
      title="Modération des avis"
      reason={mode === "not_allowed" ? REVIEWS_MODERATION_NOT_ALLOWED : REVIEWS_MODERATION_UNVERIFIED}
      blocker={`ADM-06:${mode}`}
    >
      <button type="button" className="button outline" onClick={onOpenModeration} data-reviews-moderation-link="">
        Ouvrir la vue « Modération »
      </button>
    </Unavailable>
  );
}
