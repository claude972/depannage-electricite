"use client";
import { RefundNotice } from "../features/payment-refunds/refund-notice";
import { ArtisanPayoutsPanel } from "../features/artisan-payouts/payouts-panel";
import { ReviewContestationPanel } from "../features/review-contestation/review-contestation-panel";
import { DemoBanner } from "../app/demo-banner";
import { PayoutAccountStatus, PayoutWarning } from "../app/payout-account-status";
// Artisan space (role "artisan"). Presentational: every mutation goes through `session`.
// Master references: M35 (shell + dashboard), M67 (offer), M34 (quote), M14 (documents),
// M65 (application), M36 (profile). Structure is reproduced, example figures are not.
import { feeNotice } from "../../shared/artisan-dues-ui";
import { ArtisanDues } from "./artisan-dues";
import { OnsiteSettlement } from "./onsite-settlement";
import { PaymentLinkPanel } from "./payment-link";
import {
  Fragment,
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import type { Session } from "../app/session-types";
import type {
  Appointment,
  ArtisanDisputeState,
  ArtisanApplicationStatus,
  ArtisanCommand,
  ArtisanCredential,
  ArtisanDossier,
  ArtisanProfile,
  Category,
  CredentialKind,
  Intervention,
  InterventionReport,
  OperationBody,
  Operations,
  Payment,
  Quote,
  ReportCheck,
  Role,
  Status,
  StoredDocument,
  TravelStage,
  View,
} from "../app/types";
import { Icon } from "../app/icons";
import { taxRateLabel } from "../app/tax-rate";
import { InstallPanel } from "../app/install-panel";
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
  PageTitle,
  Segments,
  Tag,
  Unavailable,
} from "../app/ui";
import { DocumentManager, MessageCenter, ProfileForm } from "../app/forms";
import { AccountDataPanel } from "../features/account-data/account-data-panel";
import { AccountSessionsPanel } from "../features/account-sessions/account-sessions-panel";
import { SubscriptionsPanel } from "../features/subscriptions/subscriptions-panel";
import {
  ARTISAN_STATUS,
  CATEGORIES,
  ROLE_NAMES,
  TRAVEL_STAGE,
  category,
  date,
  dateTime,
  fromMartiniqueInput,
  initials,
  martiniqueInput,
  money,
  quoteRef,
  shortId,
  time,
} from "../app/format";
import {
  canAccess,
  artisanMissions,
  monthPeriods,
  artisanPerformance,
  pickQuote,
  quoteVersions,
  type Performance,
} from "../app/session";
import styles from "./artisan.module.css";
import theme from "./artisan-theme.module.css";
import { ThemeSurface } from "../app/theme-provider";
import { QuoteDraftEditor } from "./artisan-quote-draft";
import { isDeclaredOnSite } from "../app/booking-status";
import { DossierHelpLink, SupportCenter } from "./support-tickets";
import { HeaderBell, NotificationsPage } from "./notifications-anchor";
import { QuoteDocumentsAnchor } from "./quote-documents-anchor";
import { TrackingAnchor } from "./tracking-anchor";
import { BookingLocationRows } from "./booking-location-rows";
import { useDetailPresence } from "./use-detail-presence";
import { PointReadState } from "./detail-read-view";
import { ArtisanPlanning } from "../features/planning/artisan-planning";
import { CONTRACT_MESSAGES, uploadDocument } from "../app/api";
import { demoPlanning } from "../../lib/features/planning/demo";
import { PLANNING_TIME_ZONE } from "../../lib/features/planning/types";
import { anchorEntryVisible, leafScope, platformEntries } from "./anchors";
import { PlatformPage } from "./platform-anchor";
import { FeatureUnavailable } from "./feature-unavailable";
import { CustomerInvoicesPanel } from "../features/customer-invoices/customer-invoices-panel";
import { artisanSettlementView, type ArtisanSettlementView } from "../app/artisan-settlement";
import { AvailableMissionsPanel } from "../features/available-missions/available-missions-panel";
import { CoverageNotice } from "../features/coverage/coverage-notice";
import { artisanNotCoveredNotice, codesToCheck } from "../features/coverage/model";
import { MISSIONS_COPY, type MissionsOrder } from "../features/available-missions/available-missions-model";
import { SIRET_INVALID_MESSAGE, isValidSiret } from "../../shared/siret";
import { applicationBlockerLabel, applicationBlockers } from "../../shared/artisan-application";
import { MissionRadiusPanel } from "../features/mission-radius/mission-radius-panel";
import { MissionHistoryPanel, historyLabel, type HistoryCounts, type HistoryItem } from "../features/mission-history/mission-history-panel";
import type { MissionOffer } from "../features/available-missions/available-missions-model";
import { OfferPhotoGallery } from "../features/offer-photos/offer-photo-gallery";
import {
  applicationSteps,
  appointmentSlotState,
  credentialDateLabel,
  credentialState,
  type CredentialState,
  credentialSummary,
  demoPlanningRange,
  fmtRating,
  missionSegmentOptions,
  perfTiles,
  planningAuthority,
  stepsSummary,
  type AppointmentEntry,
  type MissionSegment,
} from "./artisan-lists";
import { CredentialReviewPanel } from "../features/credential-reviews/credential-review-panel";
import { ApplicationDecisionsNotice } from "../features/credential-reviews/application-decisions-notice";
import { CredentialValidityOverview } from "../features/credential-reviews/credential-validity-overview";
import { RetentionNotice } from "../features/site-documents/retention-notice";
import { DECISION_LABEL, type Decision } from "../features/credential-reviews/credential-reviews-model";
import { ArtisanQuotes } from "../features/artisan-quotes/artisan-quotes";
import { useArtisanPerformance, LivePerformanceSummary, LivePerformanceGrid, LiveRatingLine, livePerformanceSubtitle, PeriodPerformancePanel, PunctualityTile } from "../features/artisan-performance";
import { CredentialReminderPanel } from "../features/operational-reminders/operational-reminder-panel";
import { useDossierPoll } from "../app/dossier-poll";
import { AppointmentReminderPanel } from "../features/appointment-reminders/appointment-reminder-panel";
import { ProviderTeamsPanel } from "../features/provider-teams/provider-teams-panel";
import { ArtisanWarrantyPanel, RELEASED_NOTICE, ReleaseMission, ReportFollowUp, ReviewOutcomePanel, canRelease, useAmendmentWaiting } from "./artisan-dossier-extras";
import { useTeamWork, type TeamJob, type TeamWork } from "../features/provider-teams/team-work";
import { ASSIGNMENT_LABEL } from "../features/provider-teams/model";
import { ContractSourceLine } from "../features/quote-grid/quote-grid";
import { PhotoReviewPanel } from "../features/photo-review/photo-review-panel";
import { reviewImage } from "../features/photo-review/model";
import { ReportEvidenceSummary, ReportPhotoUpload, closureMissing, dossierPhotos, evidenceRequired, type EvidencePhoto, type ReportPhotoUploadProps } from "../app/report-evidence";

// ---- Static definitions ---------------------------------------------------------------
type Tone = "neutral" | "blue" | "green" | "amber" | "red" | "violet";
/** `short` : libellé de l’onglet bas (une ligne à 360 px, M36 « Accueil ») ; le menu garde `label`. */
type NavItem = { view: View; label: string; icon: string; short?: string };

const PRIMARY_NAV: NavItem[] = [
  { view: "overview", label: "Tableau de bord", icon: "grid", short: "Accueil" },
  { view: "missions", label: "Missions", icon: "briefcase" },
  { view: "quotes", label: "Devis", icon: "receipt" },
  { view: "messages", label: "Messages", icon: "message" },
  { view: "profile", label: "Profil", icon: "person" },
];
const SECONDARY_NAV: NavItem[] = [
  { view: "planning", label: "Planning", icon: "calendar" },
  { view: "documents", label: "Documents", icon: "document" },
  { view: "application", label: "Dossier de candidature", icon: "badge" },
  { view: "performance", label: "Performance", icon: "chart" },
  { view: "help", label: "Aide", icon: "help" },
  { view: "support", label: "Assistance", icon: "shield" },
];
/**
 * Entrées secondaires réellement proposées : le planning dépend de la capacité serveur (jamais un
 * menu sans action) ; les sections du back-office n’apparaissent que si la plateforme a ouvert un
 * droit d’opérateur à ce compte (`platformEntries`, fail-closed), sans promotion de rôle.
 */
function secondaryNav(session: Session): NavItem[] {
  const base = SECONDARY_NAV.filter((item) =>
    item.view === "planning" ? anchorEntryVisible(canAccess("planning", session.role, session.mode), session.capabilities.planning) : true,
  );
  const platform = platformEntries(session.platformAccess, (v) => canAccess(v, session.role, session.mode));
  return [...base, ...platform];
}
const DRAWER_ID = "artisan-drawer";

const APPLICATION_STATUS: Record<
  ArtisanApplicationStatus,
  { label: string; tone: Tone; text: string }
> = {
  draft: {
    label: "Brouillon",
    tone: "neutral",
    text: "Votre dossier n’est pas soumis. Complétez les sections puis soumettez votre candidature ; l’examen est réalisé par l’opérateur.",
  },
  submitted: {
    label: "Candidature soumise",
    tone: "blue",
    text: "Votre candidature attend l’examen de l’opérateur. Aucun délai de réponse n’est garanti. Toute modification enregistrée la repasse en brouillon.",
  },
  changes_requested: {
    label: "Modifications demandées",
    tone: "amber",
    text: "L’opérateur demande des compléments. Corrigez votre dossier et vos justificatifs, puis soumettez à nouveau.",
  },
  approved: {
    label: "Approuvée",
    tone: "green",
    text: "Votre candidature est approuvée par l’opérateur. Enregistrer une modification repasse le dossier en brouillon et nécessite un nouvel examen.",
  },
  suspended: {
    label: "Suspendue",
    tone: "red",
    text: "Votre accès aux nouvelles missions est suspendu par l’opérateur. Vos dossiers en cours restent accessibles. Pour contester cette décision, écrivez-nous depuis « Assistance ».",
  },
};
const CREDENTIAL_KINDS: { kind: CredentialKind; title: string; description: string }[] = [
  {
    kind: "registration",
    title: "Extrait Kbis ou inscription au registre",
    description: "Preuve d’immatriculation de votre entreprise.",
  },
  {
    kind: "liability",
    title: "Assurance responsabilité civile professionnelle",
    description: "Attestation en cours de validité.",
  },
  {
    kind: "qualification",
    title: "Diplôme ou qualification en électricité",
    description: "Titre, habilitation ou certificat justifiant vos compétences.",
  },
];
const DECISION_TONE: Record<Decision, Tone> = { accepted: "green", changes_requested: "amber", rejected: "red" };
const CREDENTIAL_KIND_LABEL: Record<CredentialKind, string> = {
  registration: "Kbis / inscription",
  liability: "Assurance RC Pro",
  qualification: "Diplôme / qualification",
  other: "Autre justificatif",
};
const LEGAL_STATUSES = [
  "Entreprise individuelle",
  "Micro-entreprise",
  "EURL",
  "SARL",
  "SAS ou SASU",
  "Autre",
];
const CHECK_RESULTS: Record<ReportCheck["result"], string> = {
  pass: "Conforme",
  issue: "Anomalie constatée",
  not_applicable: "Sans objet",
};
const QUOTE_STATUS: Record<string, { label: string; tone: Tone }> = {
  sent: { label: "Envoyé, en attente du client", tone: "blue" },
  accepted: { label: "Accepté", tone: "green" },
  rejected: { label: "Refusé par le client", tone: "red" },
};

// ---- Pure helpers ---------------------------------------------------------------------
const maskPostal = (code: string) =>
  code.length >= 2 ? `${code.slice(0, 2)}•••` : "•••••";
const firstName = (name: string) => name.trim().split(/\s+/)[0] || name;
const activeNav = (view: View): View =>
  view === "mission" || view === "detail" || view === "quote" ? "missions" : view;
const localDate = (d: Date) => martiniqueInput(d).slice(0, 10);
const isTel = (value: string) => /^[+\d][\d\s.-]{5,}$/.test(value.trim());
function quoteStatus(status: string) {
  return QUOTE_STATUS[status] || { label: status, tone: "neutral" as Tone };
}
function seniority(createdAt: string | undefined, now: Date): string | null {
  if (!createdAt) return null;
  const start = new Date(createdAt);
  if (Number.isNaN(start.getTime()) || start > now) return null;
  const [year, month] = localDate(now).split("-").map(Number);
  const [sinceYear, sinceMonth] = localDate(start).split("-").map(Number);
  const months = (year - sinceYear) * 12 + month - sinceMonth;
  if (months < 1) return "Moins d’un mois";
  if (months < 12) return `${months} mois`;
  const years = Math.floor(months / 12);
  const rest = months % 12;
  return `${years} an${years > 1 ? "s" : ""}${rest ? ` et ${rest} mois` : ""}`;
}
function paymentFor(quotes: Quote[], payments: Payment[], interventionId: string) {
  const accepted = quotes.find(
    (q) => q.intervention_id === interventionId && q.status === "accepted",
  );
  const payment = accepted
    ? [...payments]
        .filter((p) => p.quote_id === accepted.id)
        .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0]
    : undefined;
  return { accepted, payment };
}
/** `refused`: definitive refusal in force (artisan_profiles.refused_at), which the status alone does not say. */
export function approvalWording(status: ArtisanApplicationStatus | undefined, refused = false): string {
  if (refused && status !== "approved" && status !== "suspended")
    return "Votre candidature a été refusée par l’opérateur. Le motif figure dans votre dossier.";
  switch (status) {
    case "draft":
      return "Votre candidature est en brouillon : elle n’a pas été envoyée. Complétez-la puis envoyez-la : les missions s’afficheront après validation par l’opérateur.";
    case "submitted":
      return "Votre candidature est soumise et attend l’examen de l’opérateur. Vous pourrez accepter des missions après approbation.";
    case "changes_requested":
      return "L’opérateur demande des modifications sur votre candidature. Corrigez votre dossier puis soumettez-le à nouveau.";
    case "approved":
      return "Votre candidature apparaît approuvée mais votre compte n’est pas encore activé pour les missions. L’activation dépend de l’opérateur ; l’état se met à jour à chaque actualisation de vos données.";
    case "suspended":
      return "Votre accès aux nouvelles missions est suspendu par l’opérateur. Vos dossiers en cours restent accessibles.";
    default:
      return "Votre compte artisan n’est pas encore approuvé. Complétez et soumettez votre dossier de candidature pour pouvoir accepter des missions.";
  }
}
const isRefused = (dossier: ArtisanDossier | null) => Boolean(dossier?.artisan_profile?.refused_at);
/** p3.7: the real reason why this account receives no offer, with the action that solves it.
 *  undefined = not known here (the panel keeps its general sentence). */
function offersBlockedReason(session: Session, dossier: ArtisanDossier | null, onCommand: (body: ArtisanCommand) => Promise<boolean>): ReactNode {
  const profile = dossier?.artisan_profile;
  if (session.mode !== "live" || !session.profile || !dossier) return undefined;
  if (session.profile.artisan_approved !== true || !profile || profile.application_status === "suspended")
    return (
      <>
        <p>{approvalWording(profile?.application_status, isRefused(dossier))}</p>
        <button type="button" className="button outline" onClick={() => session.go("application")}>
          {isRefused(dossier) ? "Voir le motif" : "Voir ma candidature"}
        </button>
      </>
    );
  if (profile.available === false)
    return (
      <>
        <p>Votre compte est approuvé. Activez votre disponibilité pour recevoir des offres.</p>
        <button
          type="button"
          className="button primary"
          disabled={session.busy}
          onClick={() => void onCommand({ action: "set_availability", available: true })}
        >
          Activer ma disponibilité
        </button>
      </>
    );
  return undefined;
}
type AppValues = {
  company_name: string;
  siret: string;
  legal_status: string;
  employee_count: string;
  address: string;
  postal_codes: string[];
  categories: Category[];
};
function appValuesFrom(profile: ArtisanProfile | null): AppValues {
  return {
    company_name: profile?.company_name ?? "",
    siret: profile?.siret ?? "",
    legal_status: profile?.legal_status ?? "",
    employee_count: profile ? String(profile.employee_count || 1) : "1",
    address: profile?.address ?? "",
    postal_codes: profile?.postal_codes ?? [],
    categories: profile?.categories ?? [],
  };
}
/** E05: same upper bound as the server (app/api/artisan save_profile.employee_count ≤ 100 000). */
const EMPLOYEE_MAX = 100000;
const employeeError = (raw: string): string | undefined => {
  const n = Number(raw);
  if (!raw.trim() || !Number.isInteger(n) || n < 1) return "Indiquez un effectif entier d’au moins 1 (vous compris).";
  if (n > EMPLOYEE_MAX) return "L’effectif ne peut pas dépasser 100 000.";
  return undefined;
};
function missingItems(v: AppValues): string[] {
  const out: string[] = [];
  if (v.company_name.trim().length < 2) out.push("Nom de la société");
  if (!/^\d{14}$/.test(v.siret)) out.push("SIRET à 14 chiffres");
  else if (!isValidSiret(v.siret)) out.push("SIRET valide (vérifiez les 14 chiffres)");
  if (!v.legal_status) out.push("Statut juridique");
  if (!Number.isInteger(Number(v.employee_count)) || Number(v.employee_count) < 1)
    out.push("Effectif (au moins 1, vous compris)");
  else if (Number(v.employee_count) > EMPLOYEE_MAX) out.push("Effectif (100 000 au plus)");
  if (v.address.trim().length < 5) out.push("Adresse du siège");
  if (!v.postal_codes.length) out.push("Au moins un code postal d’intervention");
  if (!v.categories.length) out.push("Au moins une compétence");
  return out;
}
/** p3.o1: compulsory documents still needed before submitting: the server's own list when it was read,
 *  otherwise what the loaded credentials show. */
export function missingCredentials(blockers: readonly string[] | null, states: readonly { title: string; state: Pick<CredentialState, "key"> }[]): string[] {
  const labels = blockers
    ? applicationBlockers(blockers).filter((code) => code !== "siret_key").map(applicationBlockerLabel).filter((label): label is string => label !== null)
    : states.filter((s) => s.state.key !== "pending").map((s) => `${s.state.key === "expired" ? "pièce expirée" : "pièce manquante"} : ${s.title}`);
  return labels.map((label) => label.charAt(0).toUpperCase() + label.slice(1));
}
const appKey = (v: AppValues) =>
  [
    v.company_name.trim(),
    v.siret,
    v.legal_status,
    Number(v.employee_count),
    v.address.trim(),
    [...v.postal_codes].sort().join(","),
    [...v.categories].sort().join(","),
  ].join("|");

// ---- Data hooks (cancellation flags, session functions read through refs) -------------
function useDossier(session: Session, version: number) {
  const [state, setState] = useState<{ dossier: ArtisanDossier | null; pending: boolean }>({
    dossier: null,
    pending: true,
  });
  const load = useRef(session.loadArtisanDossier);
  useEffect(() => {
    load.current = session.loadArtisanDossier;
  });
  const { mode, profileId } = session;
  // The operator may approve, refuse or suspend while the page is open: light silent re-read.
  const tick = useDossierPoll(mode === "live");
  const shown = useRef("");
  useEffect(() => {
    let active = true;
    const key = `${version}|${mode}|${profileId}`;
    const background = shown.current === key;
    shown.current = key;
    if (!background) setState((s) => ({ ...s, pending: true }));
    void load.current().then((dossier) => {
      if (active && (dossier || !background)) setState({ dossier, pending: false });
    });
    return () => {
      active = false;
    };
  }, [version, mode, profileId, tick]);
  return state;
}
function useOperations(session: Session, id: string, version: number) {
  const [state, setState] = useState<{ ops: Operations | null; pending: boolean }>({
    ops: null,
    pending: true,
  });
  const load = useRef(session.loadOperations);
  useEffect(() => {
    load.current = session.loadOperations;
  });
  const { mode, profileId } = session;
  // SYS-05 / CLI-04: a workspace refresh (realtime event, « Actualiser ») and a light polling tick
  // re-read the slot / report of the open dossier silently — their tables are not pushed live.
  const refreshed = session.refreshedAt;
  const tick = useDossierPoll(mode === "live" && Boolean(id));
  const shown = useRef("");
  useEffect(() => {
    let active = true;
    const key = `${id}|${version}|${mode}|${profileId}`;
    const background = shown.current === key;
    shown.current = key;
    if (!background) setState((s) => ({ ...s, pending: true }));
    void load.current(id).then((ops) => {
      // A background re-read that fails keeps what is shown (no loader, no false « indisponible »).
      if (active && (ops || !background)) setState({ ops, pending: false });
    });
    return () => {
      active = false;
    };
  }, [id, version, mode, profileId, refreshed, tick]);
  return state;
}
function useAppointments(session: Session, ids: string[]) {
  const key = ids.join("|");
  const [map, setMap] = useState<Record<string, AppointmentEntry>>({});
  const load = useRef(session.loadOperations);
  useEffect(() => {
    load.current = session.loadOperations;
  });
  const { mode, profileId } = session;
  useEffect(() => {
    let active = true;
    setMap({});
    const list = key ? key.split("|") : [];
    void Promise.all(
      list.map(async (id) => {
        const ops = await load.current(id);
        return [id, ops ? { appointment: ops.appointment } : null] as const;
      }),
    ).then((entries) => {
      if (active) setMap(Object.fromEntries(entries));
    });
    return () => {
      active = false;
    };
  }, [key, mode, profileId]);
  return map;
}

// ---- Root ------------------------------------------------------------------------------
export function ArtisanSpace({ session }: { session: Session }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [dossierVersion, setDossierVersion] = useState(0);
  const [declinedIds, setDeclinedIds] = useState<string[]>([]);
  const menuButton = useRef<HTMLButtonElement>(null);
  // Where focus lands once the drawer is closed and the page body is no longer inert.
  const afterClose = useRef<"menu" | "main" | null>(null);
  const { dossier, pending: dossierPending } = useDossier(session, dossierVersion);

  const closeMenu = useCallback(() => {
    afterClose.current = "menu";
    setMenuOpen(false);
  }, []);
  useEffect(() => {
    if (menuOpen || !afterClose.current) return;
    const target = afterClose.current;
    afterClose.current = null;
    if (target === "main") document.getElementById("main")?.focus();
    else menuButton.current?.focus();
  }, [menuOpen]);
  const command = useCallback(
    async (body: ArtisanCommand) => {
      const ok = await session.artisanCommand(body);
      if (ok) setDossierVersion((v) => v + 1);
      return ok;
    },
    [session],
  );
  const onDeclined = useCallback(
    (id: string) => setDeclinedIds((ids) => (ids.includes(id) ? ids : [...ids, id])),
    [],
  );
  const navigate = (view: View, param?: string) => {
    if (menuOpen) afterClose.current = "main";
    setMenuOpen(false);
    session.go(view, param);
  };

  // p4.3: invitations and missions given by a team, on the home page and at the top of « Missions ».
  const teamWork = useTeamWork({
    enabled: session.mode === "live" && !session.loading && ["overview", "missions"].includes(session.view),
    userId: session.mutationContext.userId(),
    generation: session.mutationContext.generation(),
    refresh: `${session.view}|${session.refreshedAt}`,
  });
  const [teamTarget, setTeamTarget] = useState<{ teamId: string; jobId: string } | null>(null);
  useEffect(() => {
    if (session.view !== "missions") setTeamTarget(null);
  }, [session.view]);
  const openTeam = (job: TeamJob | null) => {
    setTeamTarget(job ? { teamId: job.teamId, jobId: job.job.id } : null);
    navigate("missions");
  };

  const availability = <AvailabilityPanel session={session} dossier={dossier} pending={dossierPending} onCommand={command} />;

  let content: ReactNode;
  if (session.loading) content = <Loader label="Chargement de votre espace…" />;
  else
    switch (session.view) {
      case "overview":
        content = (
          <Overview
            session={session}
            dossier={dossier}
            declinedIds={declinedIds}
            availability={availability}
            teamWork={teamWork}
            onOpenTeam={openTeam}
          />
        );
        break;
      case "missions":
        content = (
            <Missions session={session} declinedIds={declinedIds} onDeclined={onDeclined} availability={availability} available={dossier?.artisan_profile?.available ?? null} ineligible={offersBlockedReason(session, dossier, command)}
              teamsFirst={Boolean(teamTarget) || Boolean(teamWork && (teamWork.invitations || teamWork.missions.length))}
              // ART-12: provider team (invitations, members, internal assignment, technician follow-up).
              teams={
                <ProviderTeamsPanel
                  key={`teams|${session.mutationContext.userId() ?? "-"}|${session.mutationContext.generation()}`}
                  context={session.mutationContext}
                  demo={session.mode === "demo"}
                  target={teamTarget}
                />
              }
            />
        );
        break;
      case "mission":
      case "detail":
      case "quote":
        content = (
          <MissionView
            session={session}
            dossier={dossier}
            id={session.param}
            onDeclined={onDeclined}
          />
        );
        break;
      case "quotes":
        content = <Quotes session={session} />;
        break;
      case "messages":
        content = <Messages session={session} />;
        break;
      case "notifications":
        content = <NotificationsPage session={session} />;
        break;
      case "planning":
        content = <PlanningView session={session} dossier={dossier} />;
        break;
      case "platform-operators":
      case "platform-finance":
      case "platform-moderation":
      case "platform-audit":
      case "support-queue":
        content = <PlatformPage session={session} view={session.view} />;
        break;
      case "documents":
        content = (
          <Documents
            session={session}
            dossier={dossier}
            pending={dossierPending}
            onCommand={command}
          />
        );
        break;
      case "application":
        content = (
          <Application
            session={session}
            dossier={dossier}
            pending={dossierPending}
            onCommand={command}
          />
        );
        break;
      case "profile":
        content = (
          <Profile
            session={session}
            dossier={dossier}
            pending={dossierPending}
            onCommand={command}
            onReload={() => setDossierVersion((v) => v + 1)}
            availability={availability}
          />
        );
        break;
      case "performance":
        content = <PerformanceView session={session} />;
        break;
      case "help":
        content = <HelpView session={session} />;
        break;
      case "support":
        content = (
          <div data-theme-island="support">
            <SupportCenter
              session={session}
              interventions={session.data.interventions.filter((x) => x.artisan_id === session.profileId)}
              backView="overview"
            />
          </div>
        );
        break;
      default:
        content = <Forbidden onHome={() => session.go("overview")} />;
    }

  const current = activeNav(session.view);
  return (
    <ThemeSurface className={theme.artisanSkin}>
      <div className={styles.space}>
        <Sidebar session={session} current={current} onNavigate={navigate} />
        <div className={styles.body} inert={menuOpen}>
          {session.mode === "demo" && <DemoBar session={session} />}
          <header className={styles.topbar}>
            <button
              ref={menuButton}
              type="button"
              className={`${styles.iconButton} ${styles.menuButton}`}
              aria-label="Ouvrir le menu"
              aria-expanded={menuOpen}
              aria-controls={DRAWER_ID}
              onClick={() => setMenuOpen(true)}
            >
              <Icon name="menu" />
            </button>
            <div className={styles.greeting}>
              {session.firstName ? (
                <>
                  <span>Bonjour,</span>
                  <strong>{session.firstName}</strong>
                </>
              ) : (
                <strong>Bonjour</strong>
              )}
            </div>

            <HeaderBell session={session} />
          </header>
          <main id="main" className={styles.main} tabIndex={-1}>
            <Alerts
              error={session.error}
              notice={session.notice}
              onClearError={() => session.setError("")}
              onClearNotice={() => session.setNotice("")}
              action={session.feedbackAction}
            />
            {content}
          </main>
          <nav className={styles.bottomNav} aria-label="Onglets de l’espace artisan">
            {PRIMARY_NAV.map((item) => (
              <button
                key={item.view}
                type="button"
                className={styles.bottomItem}
                aria-current={current === item.view ? "page" : undefined}
                onClick={() => navigate(item.view)}
              >
                <Icon name={item.icon} size={22} />
                {item.short ?? item.label}
              </button>
            ))}
          </nav>
        </div>
        <Drawer
          open={menuOpen}
          session={session}
          current={current}
          onClose={closeMenu}
          onNavigate={navigate}
        />
      </div>
    </ThemeSurface>
  );
}

// ---- Chrome -----------------------------------------------------------------------------
function NavButtons({
  items,
  current,
  onNavigate,
  counts,
}: {
  items: NavItem[];
  current: View;
  onNavigate: (view: View) => void;
  counts?: Partial<Record<View, number>>;
}) {
  return (
    <>
      {items.map((item) => (
        <button
          key={item.view}
          type="button"
          className={styles.sideItem}
          aria-current={current === item.view ? "page" : undefined}
          onClick={() => onNavigate(item.view)}
        >
          <Icon name={item.icon} size={18} />
          {item.label}
          {counts?.[item.view] ? (
            <small>
              <span aria-hidden="true">{counts[item.view]}</span>
              <span className="sr-only">
                {item.view === "quotes"
                  ? `${counts[item.view]} devis à rédiger`
                  : `${counts[item.view]} missions en cours`}
              </span>
            </small>
          ) : null}
        </button>
      ))}
    </>
  );
}
function Sidebar({
  session,
  current,
  onNavigate,
}: {
  session: Session;
  current: View;
  onNavigate: (view: View) => void;
}) {
  const missions = artisanMissions(session.data.interventions, session.profileId);
  return (
    <aside className={styles.sidebar}>
      <div className={styles.sidebarBrand}>
        <Brand />
      </div>
      <span className={styles.sideCaption}>Espace artisan</span>
      <nav className={styles.sideNav} aria-label="Navigation principale">
        <NavButtons
          items={PRIMARY_NAV}
          current={current}
          onNavigate={onNavigate}
          counts={{ missions: missions.active.length, quotes: missions.quotesToWrite.length }}
        />
      </nav>
      <span className={styles.sideCaption}>Dossier et aide</span>
      <nav className={styles.sideNav} aria-label="Navigation secondaire">
        <NavButtons items={secondaryNav(session)} current={current} onNavigate={onNavigate} />
      </nav>
      <div className={styles.sideFoot}>
        <div className={styles.sideUser}>
          <span className={styles.avatarSmall} aria-hidden="true">
            {initials(session.displayName)}
          </span>
          <div>
            <strong>{session.displayName}</strong>
            <span>
              {ROLE_NAMES.artisan}
              {session.mode === "demo" ? " — démonstration" : ""}
            </span>
          </div>
        </div>
        <button
          type="button"
          className={styles.sideItem}
          disabled={session.busy}
          onClick={() => void session.logout()}
        >
          <Icon name="logout" size={18} />
          Se déconnecter
        </button>
      </div>
    </aside>
  );
}
function Drawer({
  open,
  session,
  current,
  onClose,
  onNavigate,
}: {
  open: boolean;
  session: Session;
  current: View;
  onClose: () => void;
  onNavigate: (view: View) => void;
}) {
  const closeButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    closeButton.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  if (!open) return <div id={DRAWER_ID} hidden />;
  return (
    <div className={styles.drawerOverlay} onClick={onClose}>
      <div
        id={DRAWER_ID}
        className={styles.drawer}
        role="dialog"
        aria-modal="true"
        aria-label="Menu de l’espace artisan"
        onClick={(e) => e.stopPropagation()}
      >
        <div className={styles.drawerHead}>
          <strong>Espace artisan</strong>
          <button
            ref={closeButton}
            type="button"
            className={styles.iconButton}
            aria-label="Fermer le menu"
            onClick={onClose}
          >
            <Icon name="close" />
          </button>
        </div>
        <nav className={styles.sideNav} aria-label="Menu principal">
          <NavButtons items={PRIMARY_NAV} current={current} onNavigate={onNavigate} />
        </nav>
        <span className={styles.sideCaption}>Dossier et aide</span>
        <nav className={styles.sideNav} aria-label="Menu secondaire">
          <NavButtons items={secondaryNav(session)} current={current} onNavigate={onNavigate} />
        </nav>
        <div className={styles.sideFoot}>
          <button
            type="button"
            className={styles.sideItem}
            disabled={session.busy}
            onClick={() => void session.logout()}
          >
            <Icon name="logout" size={18} />
            Se déconnecter
          </button>
        </div>
      </div>
    </div>
  );
}
function DemoBar({ session }: { session: Session }) { return <DemoBanner session={session} />; }

// ---- Overview (M35) ---------------------------------------------------------------------
function PanelArt() {
  return (
    <svg
      className={styles.bannerArt}
      viewBox="0 0 110 110"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <rect x="18" y="10" width="74" height="90" rx="6" />
      <path d="M26 24h58M26 44h58M26 64h58M26 84h58" />
      <path d="M34 30v8m12-8v8m12-8v8m12-8v8m12-8v8M34 50v8m12-8v8m12-8v8m12-8v8m12-8v8M34 70v8m12-8v8m12-8v8" />
      <circle cx="80" cy="74" r="3" />
    </svg>
  );
}
function appointmentSlot(entry: AppointmentEntry | undefined, now: Date): ReactNode {
  const slot = appointmentSlotState(entry, now);
  if (slot.kind === "loading")
    return (
      <span role="status" className={styles.rowHint}>
        Horaire en cours de lecture…
      </span>
    );
  if (slot.kind === "unavailable") return <span className={styles.rowHint}>Horaire indisponible</span>;
  if (slot.kind === "unscheduled") return <span className={styles.rowHint}>Horaire à fixer</span>;
  return (
    <>
      <strong>{slot.today ? "Aujourd’hui" : date(slot.startsAt)}</strong>
      <span>
        {time(slot.startsAt)} – {time(slot.endsAt)}
      </span>
    </>
  );
}
function MissionRow({
  intervention: i,
  right,
  onOpen,
}: {
  /** Only the fields the row reads (a cached Intervention or a live history item). */
  intervention: Pick<Intervention, "category" | "address" | "city" | "status">;
  right: ReactNode;
  onOpen: () => void;
}) {
  const c = category(i.category);
  return (
    <button type="button" className={styles.row} onClick={onOpen}>
      <span className={`${styles.rowIcon} ${styles[`tone_${c.id}`]}`}>
        <Icon name={c.icon} size={24} />
      </span>
      <span className={styles.rowBody}>
        <strong className={styles.rowTitle}>{c.label}</strong>
        <span className={styles.rowLine}>
          <span className={styles.rowMeta}>
            <Icon name="location" size={14} />
            <span className={styles.rowPlace}>
              {i.address}, {i.city}
            </span>
          </span>
          <Badge status={i.status} wording="artisan" />
        </span>
      </span>
      <span className={styles.rowRight}>{right}</span>
      <Icon name="arrow" size={16} />
    </button>
  );
}
function OfferRow({ intervention: i, onOpen }: { intervention: Intervention; onOpen: () => void }) {
  const c = category(i.category);
  return (
    <button type="button" className={styles.row} onClick={onOpen}>
      <span className={`${styles.rowIcon} ${styles[`tone_${c.id}`]}`}>
        <Icon name={c.icon} size={24} />
      </span>
      <span className={styles.rowBody}>
        <strong className={styles.rowTitle}>{c.label}</strong>
        <span className={styles.rowLine}>
          <span className={styles.rowMeta}>
            <Icon name="location" size={14} />
            <span className={styles.rowPlace}>
              {i.city} · {maskPostal(i.postal_code)}
            </span>
          </span>
          <Tag tone={i.urgency === "urgent" ? "amber" : "neutral"}>
            {i.urgency === "urgent" ? "Urgente" : "À planifier"}
          </Tag>
          <Tag tone="blue">{ARTISAN_STATUS.requested}</Tag>
        </span>
      </span>
      <span className={styles.rowRight}>
        <strong>
          {money(i.estimate_min_cents)} – {money(i.estimate_max_cents)}
        </strong>
        <span>Fourchette TTC estimée</span>
      </span>
      <Icon name="arrow" size={16} />
    </button>
  );
}
function PerformanceSummary({ perf, onDetail }: { perf: Performance; onDetail: () => void }) {
  return (
    <section className={`panel ${styles.perfPanel}`} aria-labelledby="perf-title">
      <div className={styles.perfHead}>
        <Icon name="trend" />
        <h2 id="perf-title">Performance</h2>
        <button type="button" className="text-button" onClick={onDetail}>
          Détail
        </button>
      </div>
      <div className={styles.perfPair}>
        <div className={styles.perfFigure}>
          <span className={`${styles.perfIcon} ${styles.amberIcon}`}>
            <Icon name="star" />
          </span>
          <div>
            <span className={styles.perfLabel}>Note moyenne</span>
            <strong className={styles.perfValue}>
              {perf.rating ? (
                <>
                  {fmtRating(perf.rating.average)}
                  <small>/5</small>
                </>
              ) : (
                "—"
              )}
            </strong>
            <span className={styles.perfNote}>
              {perf.rating
                ? `Basée sur ${perf.rating.count} avis`
                : "Aucun avis encore"}
            </span>
          </div>
        </div>
        <div className={styles.perfFigure}>
          <span className={`${styles.perfIcon} ${styles.greenIcon}`}>
            <Icon name="euro" />
          </span>
          <div>
            <span className={styles.perfLabel}>CA du mois</span>
            <strong className={styles.perfValue}>{money(perf.monthRevenueCents)}</strong>
            <span className={styles.perfNote}>Mois en cours</span>
          </div>
        </div>
      </div>
      <details className={styles.basis}>
        <summary>Base de calcul</summary>
        <div className={styles.basisBody}>
          <p>Période : {perf.period}.</p>
          <p>{perf.basis}</p>
          <p>
            Aucune évolution par rapport au mois précédent n’est affichée : cet historique n’est
            pas chargé dans votre espace.
          </p>
        </div>
      </details>
    </section>
  );
}
function Overview({
  session,
  dossier,
  declinedIds,
  availability,
  teamWork,
  onOpenTeam,
}: {
  session: Session;
  dossier: ArtisanDossier | null;
  declinedIds: string[];
  availability: ReactNode;
  teamWork: TeamWork | null;
  onOpenTeam: (job: TeamJob | null) => void;
}) {
  const { data, profileId } = session;
  const now = new Date();
  const missions = artisanMissions(data.interventions, profileId);
  const perf = artisanPerformance(
    data.interventions,
    data.quotes,
    data.payments,
    data.reviews,
    profileId,
    now,
  );
  const livePerf = useArtisanPerformance(session);
  const today = missions.active.slice(0, 6);
  const appointments = useAppointments(
    session,
    today.map((i) => i.id),
  );
  const offers = missions.offers.filter((o) => !declinedIds.includes(o.id));
  const live = session.mode === "live";
  const unapproved = live && session.profile?.artisan_approved === false;
  return (
    <>
      {unapproved && (
        <div className="alert warning" role="status">
          <Icon name="shield" />
          <span>{approvalWording(dossier?.artisan_profile?.application_status, isRefused(dossier))}</span>
          <button
            type="button"
            className="text-button"
            onClick={() => session.go("application")}
          >
            {isRefused(dossier) ? "Voir le motif" : "Voir ma candidature"}
          </button>
        </div>
      )}
      <section className={styles.banner} aria-labelledby="overview-title">
        <div>
          <span className={styles.bannerKicker}>Tableau de bord</span>
          <h1 id="overview-title">Vue d’ensemble</h1>
          <p>Voici votre activité et vos performances.</p>
        </div>
        <PanelArt />
      </section>
      {availability}
      {Boolean(teamWork?.invitations) && (
        <div className="alert warning" role="status" data-team-invitations="">
          <Icon name="info" />
          <span>
            {teamWork!.invitations === 1 ? "Vous avez reçu une invitation à rejoindre une équipe." : `Vous avez reçu ${teamWork!.invitations} invitations à rejoindre une équipe.`}
          </span>
          <button type="button" className="text-button" onClick={() => onOpenTeam(null)}>
            Répondre
          </button>
        </div>
      )}
      {teamWork && teamWork.missions.length > 0 && (
        <section aria-labelledby="overview-team" data-team-missions="">
          <div className={styles.sectionHead}>
            <h2 id="overview-team">Missions confiées par votre équipe</h2>
          </div>
          <div className={styles.rows}>
            {teamWork.missions.map((m) => {
              const c = category(m.job.category);
              return (
                <button key={m.job.id} type="button" className={styles.row} onClick={() => onOpenTeam(m)}>
                  <span className={`${styles.rowIcon} ${styles[`tone_${c.id}`]}`}>
                    <Icon name={c.icon} size={24} />
                  </span>
                  <span className={styles.rowBody}>
                    <strong className={styles.rowTitle}>{c.label}</strong>
                    <span className={styles.rowLine}>
                      <span className={styles.rowMeta}>
                        <Icon name="location" size={14} />
                        <span className={styles.rowPlace}>{m.job.city}</span>
                      </span>
                      <Badge status={m.job.status} wording="artisan" />
                    </span>
                  </span>
                  <span className={styles.rowRight}>
                    <strong>{m.teamName}</strong>
                    <span>{m.job.assignment ? ASSIGNMENT_LABEL[m.job.assignment.state] : ""}</span>
                  </span>
                  <Icon name="arrow" size={16} />
                </button>
              );
            })}
          </div>
        </section>
      )}
      <div className={styles.sectionHead}>
        <h2>Missions en cours</h2>
        <button type="button" className="text-button" onClick={() => session.go("missions")}>
          Voir tout
        </button>
      </div>
      {today.length ? (
        <>
          <div className={styles.rows}>
            {today.map((i) => (
              <MissionRow
                key={i.id}
                intervention={i}
                right={appointmentSlot(appointments[i.id], now)}
                onOpen={() => session.go("mission", i.id)}
              />
            ))}
          </div>
          <details className={`${styles.basis} ${styles.basisFlat}`}>
            <summary>Comment ces missions sont choisies</summary>
            <div className={styles.basisBody}>
              <p>
                Dossiers actifs qui vous sont affectés, sur les dossiers chargés. L’horaire affiché
                est le rendez-vous enregistré ; sans rendez-vous, il reste à fixer.
              </p>
            </div>
          </details>
        </>
      ) : teamWork?.missions.length ? (
        <p className={styles.sectionNote}>Aucune mission à votre nom : vos missions d’équipe sont listées ci-dessus.</p>
      ) : (
        <section className="panel">
          <Empty
            icon="briefcase"
            title="Aucune mission active"
            action={
              <button
                type="button"
                className="button outline"
                onClick={() => session.go("missions")}
              >
                Voir les missions disponibles
              </button>
            }
          >
            Les missions acceptées apparaîtront ici avec leur statut et leur horaire.
          </Empty>
        </section>
      )}
      {livePerf.phase === "demo" ? (
        <PerformanceSummary perf={perf} onDetail={() => session.go("performance")} />
      ) : (
        <LivePerformanceSummary perf={livePerf} onDetail={() => session.go("performance")} />
      )}
      <button
        type="button"
        className={`button primary ${styles.block} ${styles.cta}`}
        onClick={() => session.go("missions")}
      >
        Voir missions disponibles
        {offers.length ? <span className={styles.ctaCount}>{offers.length}</span> : null}
        <Icon name="arrow" size={18} />
      </button>
      {session.mode === "demo" && (
        <DemoNote>
          Les missions, avis et montants affichés sont des exemples de démonstration.
        </DemoNote>
      )}
    </>
  );
}

// ---- Missions list -------------------------------------------------------------------------
/** Demo only: the anonymized offer shape of the paged feed (never address, contact or full postcode). */
function toDemoOffer(i: Intervention): MissionOffer {
  return {
    id: i.id,
    category: i.category,
    city: i.city,
    postal_code: `${i.postal_code.slice(0, 3)}**`,
    urgency: i.urgency,
    status: "requested",
    estimate_min_cents: i.estimate_min_cents,
    estimate_max_cents: i.estimate_max_cents,
    created_at: i.created_at,
  };
}
function Missions({ session, declinedIds, onDeclined, availability, available = null, ineligible, teams, teamsFirst = false }: { session: Session; declinedIds: string[]; onDeclined(id: string): void; availability: ReactNode; /** ART-04: availability as last confirmed by the server; a change re-reads the offers. */ available?: boolean | null; /** p3.7: real reason why no offer is proposed. */ ineligible?: ReactNode; teams: ReactNode; /** p4.3: an invitation or an assigned mission is waiting. */ teamsFirst?: boolean }) {
  const [segment, setSegment] = useState<MissionSegment>("available");
  const demo = session.mode === "demo";
  // Once above the offers, the team stays there while this page is open (no jump under the finger).
  const [teamsOnTop, setTeamsOnTop] = useState(teamsFirst);
  useEffect(() => {
    if (teamsFirst) setTeamsOnTop(true);
  }, [teamsFirst]);
  // Radius as CONFIRMED by the server for this identity; rev bumps when its version changes.
  const [radius, setRadius] = useState<{ ident: string; version: number; active: boolean; km?: number | null; commune?: string | null; rev: number } | null>(null);
  const ident = `${session.mutationContext.userId() ?? "-"}|${session.mutationContext.generation()}`;
  // The « nearest » choice belongs to the uid + generation that made it: another identity ⇒ chronological.
  const [choice, setChoice] = useState<{ ident: string; order: MissionsOrder }>({ ident, order: "oldest_first" });
  const order: MissionsOrder = choice.ident === ident ? choice.order : "oldest_first";
  const setOrder = (o: MissionsOrder) => setChoice({ ident, order: o });
  const [radiusCheck, setRadiusCheck] = useState(0);
  const [radiusClear, setRadiusClear] = useState(0);
  const radiusDetails = useRef<HTMLDetailsElement>(null);
  const revealRadiusError = useCallback(() => {
    if (radiusDetails.current) radiusDetails.current.open = true;
  }, []);
  const confirmed = radius?.ident === ident ? radius : null;
  const shownOrder: MissionsOrder = !demo && confirmed?.active ? order : "oldest_first";
  const m = artisanMissions(session.data.interventions, session.profileId);
  const offers = m.offers.filter((o) => !declinedIds.includes(o.id));
  const hidden = m.offers.length - offers.length;
  const done = [...m.awaitingPayment, ...m.done].sort(
    (a, b) => Date.parse(b.created_at) - Date.parse(a.created_at),
  );
  // Live « En cours » / « Terminées »: paged server history; counts only from the server's `counts`
  // (same identity), never from the 100-row cache — no number until read.
  const [historyCounts, setHistoryCounts] = useState<{ ident: string; counts: HistoryCounts } | null>(null);
  const liveCounts = historyCounts?.ident === ident ? historyCounts.counts : null;
  // Live: offers come from the paged server feed (beyond 100), so no exhaustive count is shown.
  const baseOptions = missionSegmentOptions({ offers: demo ? offers.length : null, active: m.active.length, done: done.length });
  const options = demo ? baseOptions : baseOptions.map(([k, label]) => [k, k === "available" ? label : historyLabel(k, liveCounts)] as const);
  const open = (id: string) => session.go("mission", id);
  const activeRight = (i: { id: string; urgency: string }) => (
    <>
      <strong>{shortId(i.id)}</strong>
      <span>{i.urgency === "urgent" ? "Urgente" : "À planifier"}</span>
    </>
  );
  const doneRight = (i: { id: string; paid_at?: string | null; completed_at?: string | null }) => (
    <>
      <strong>{shortId(i.id)}</strong>
      <span>
        {i.paid_at
          ? `Réglée le ${date(i.paid_at)}`
          : i.completed_at
            ? `Terminée le ${date(i.completed_at)}`
            : "Terminée"}
      </span>
    </>
  );
  const activeEmpty = (
    <section className="panel">
      <Empty
        icon="briefcase"
        title="Aucune mission en cours"
        action={
          <button
            type="button"
            className="button outline"
            onClick={() => setSegment("available")}
          >
            Voir les missions disponibles
          </button>
        }
      >
        Acceptez une mission disponible pour commencer un dossier.
      </Empty>
    </section>
  );
  const doneEmpty = (
    <section className="panel">
      <Empty icon="check" title="Aucune intervention terminée">
        Les interventions terminées et réglées seront listées ici.
      </Empty>
    </section>
  );
  const historyRow = (i: HistoryItem, right: ReactNode) => (
    <MissionRow intervention={i} right={right} onOpen={() => session.openIntervention(i.id)} />
  );
  return (
    <>
      <PageTitle
        title="Missions"
        subtitle={demo ? "Offres, dossiers en cours et terminés, sur les dossiers chargés." : "Offres disponibles, dossiers en cours et terminés."}
      />
      {availability}
      {session.mode === "live" && session.profile?.artisan_approved === true && <PayoutWarning onOpen={() => session.go("profile")} />}
      {teamsOnTop && teams}
      <div className={styles.segmentsWrap}>
        <Segments label="Filtrer les missions" value={segment} options={options} onChange={setSegment} />
      </div>
      {segment === "available" && (
        <details ref={radiusDetails} className={styles.radiusSettings}>
        <summary>Zone de recherche{confirmed?.active ? " · filtre actif" : ""}</summary>
        <MissionRadiusPanel
          demo={demo}
          context={session.mutationContext}
          recheck={radiusCheck}
          clearRequest={radiusClear}
          onAttention={revealRadiusError}
          onConfirmed={(p) => {
            setRadius((prev) => ({ ident, ...p, rev: prev && prev.ident === ident && prev.version !== p.version ? prev.rev + 1 : prev?.rev ?? 0 }));
            if (!p.active) setOrder("oldest_first"); // no active radius: nearest is not offered any more
          }}
        />
        </details>
      )}
      {segment === "available" && (
        <ArtisanDues role="artisan" context={session.mutationContext} demo={demo}>{allowed =>
        <AvailableMissionsPanel
          key={`${session.mutationContext.userId() ?? "-"}|${session.mutationContext.generation()}|${demo ? "demo" : "live"}|${confirmed?.rev ?? 0}|${shownOrder}|${demo ? "-" : String(available)}`}
          acceptanceBlocked={!allowed}
          order={shownOrder}
          nearestAvailable={!demo && confirmed?.active === true}
          radiusVersion={confirmed?.version ?? null}
          onOrderChange={setOrder}
          onRadiusStale={() => setRadiusCheck((n) => n + 1)}
          activeRadius={confirmed?.active && confirmed.km && confirmed.commune ? { km: confirmed.km, commune: confirmed.commune } : null}
          onClearRadius={() => setRadiusClear((n) => n + 1)}
          ineligible={ineligible}
          refusalInBanner
          context={session.mutationContext}
          demo={demo}
          demoItems={demo ? offers.map(toDemoOffer) : undefined}
          onAccept={(id) => session.action(id, "accept_mission")}
          onOpenAccepted={(id) => session.openIntervention(id)}
          onDecline={(id, reason) => session.operate(id, { action: "decline_offer", reason })}
          onDeclined={onDeclined}
          offerExtra={demo ? undefined : (id) => <OfferPhotoGallery interventionId={id} context={session.mutationContext} />}
        />}</ArtisanDues>
      )}
      {segment === "available" && demo && hidden > 0 && (
        <p className={styles.sectionNote}>
          {hidden} offre{hidden > 1 ? "s" : ""} refusée{hidden > 1 ? "s" : ""} pendant cette
          session, masquée{hidden > 1 ? "s" : ""}.
        </p>
      )}
      {segment === "active" && !demo && (
        <MissionHistoryPanel
          key={`${ident}|active`}
          filter="active"
          context={session.mutationContext}
          onCounts={(counts) => setHistoryCounts({ ident, counts })}
          onForbidden={() => setHistoryCounts(null)}
          empty={activeEmpty}
          renderRow={(i) => historyRow(i, activeRight(i))}
        />
      )}
      {segment === "done" && !demo && (
        <MissionHistoryPanel
          key={`${ident}|done`}
          filter="done"
          context={session.mutationContext}
          onCounts={(counts) => setHistoryCounts({ ident, counts })}
          onForbidden={() => setHistoryCounts(null)}
          empty={doneEmpty}
          renderRow={(i) => historyRow(i, doneRight(i))}
        />
      )}
      {segment === "active" && demo &&
        (m.active.length ? (
          <div className={styles.rows}>
            {m.active.map((i) => (
              <MissionRow key={i.id} intervention={i} right={activeRight(i)} onOpen={() => open(i.id)} />
            ))}
          </div>
        ) : (
          activeEmpty
        ))}
      {segment === "done" && demo &&
        (done.length ? (
          <div className={styles.rows}>
            {done.map((i) => (
              <MissionRow key={i.id} intervention={i} right={doneRight(i)} onOpen={() => open(i.id)} />
            ))}
          </div>
        ) : (
          doneEmpty
        ))}
      {session.mode === "demo" && (
        <DemoNote>Offres et dossiers de démonstration : aucun client réel n’est concerné.</DemoNote>
      )}
      {!teamsOnTop && teams}
    </>
  );
}

// ---- Mission (offer or work dossier) -----------------------------------------------------
function MissionView({
  session,
  dossier,
  id,
  onDeclined,
}: {
  session: Session;
  dossier: ArtisanDossier | null;
  id: string;
  onDeclined: (id: string) => void;
}) {
  const i = session.data.interventions.find((x) => x.id === id);
  // Deep link to a mission absent from the cached workspace: one causal refresh before « introuvable ».
  const presence = useDetailPresence(session, "artisan-mission", id, Boolean(i));
  // p5.o4: the server decides at once (one point read), instead of a button that can only fail.
  const verify = presence.decision === "not_found" ? presence.openAnyway : undefined;
  useEffect(() => {
    verify?.();
  }, [verify]);
  if (id && !i) {
    if (presence.decision === "loading" || verify) return <Loader label="Recherche du dossier…" />;
    if (presence.decision === "detail" || presence.decision === "detail_loading" || presence.decision === "detail_error")
      return <PointReadState presence={presence} backLabel="Missions" onBack={() => session.go("missions")} bookingLocationContext={session.refreshContext} />;
    if (presence.decision === "error")
      return (
        <Unavailable
          title="Dossier momentanément indisponible"
          reason="Ce dossier n’a pas pu être vérifié. Vos données n’ont pas été modifiées : réessayez."
          blocker="deeplink:error"
          onRetry={presence.retry}
        />
      );
  }
  if (!id || !i) {
    const status = dossier?.artisan_profile?.application_status;
    const unapproved = session.mode === "live" && session.profile?.artisan_approved === false;
    return (
      <>
        <PageTitle
          back={{ label: "Missions", onClick: () => session.go("missions") }}
          title={unapproved ? "Mission non accessible" : "Dossier non accessible"}
        />
        <section className="panel">
          {unapproved ? (
            <Empty
              icon="shield"
              title="Les missions s’afficheront après validation de votre candidature"
              action={
                <button type="button" className="button outline" onClick={() => session.go("application")}>
                  {isRefused(dossier) ? "Voir le motif" : "Voir ma candidature"}
                </button>
              }
            >
              {status === "submitted" && !isRefused(dossier)
                ? "Votre candidature est en cours d’examen : les missions s’afficheront après validation."
                : approvalWording(status, isRefused(dossier))}
            </Empty>
          ) : (
            <Empty
              icon="search"
              title="Ce dossier ne vous est plus attribué"
              action={
                <button type="button" className="button outline" onClick={() => session.go("missions")}>
                  Retour aux missions
                </button>
              }
            >
              S’il s’agissait d’une offre, elle a pu être prise par un autre artisan ou retirée par le client.
            </Empty>
          )}
        </section>
      </>
    );
  }
  if (i.artisan_id === session.profileId) return <WorkDossier session={session} intervention={i} />;
  if (i.status === "requested" && !i.artisan_id)
    return <OfferView session={session} intervention={i} onDeclined={onDeclined} />;
  return <Forbidden onHome={() => session.go("overview")} />;
}
function OfferView({
  session,
  intervention: i,
  onDeclined,
}: {
  session: Session;
  intervention: Intervention;
  onDeclined: (id: string) => void;
}) {
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState("");
  const c = category(i.category);
  const blocked = session.mode === "live" && session.profile?.artisan_approved === false;
  async function decline(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (reason.trim().length < 5) {
      setReasonError("Indiquez un motif d’au moins 5 caractères.");
      return;
    }
    setReasonError("");
    const ok = await session.operate(i.id, { action: "decline_offer", reason: reason.trim() });
    if (ok) {
      onDeclined(i.id);
      session.go("missions");
    }
  }
  return (
    <>
      <PageTitle
        back={{ label: "Missions", onClick: () => session.go("missions") }}
        title="Nouvelle mission"
        subtitle={`${shortId(i.id)} — ${ARTISAN_STATUS.requested}`}
        action={
          <Tag tone={i.urgency === "urgent" ? "amber" : "neutral"}>
            {i.urgency === "urgent" ? "Urgente" : "À planifier"}
          </Tag>
        }
      />
      <section className={`panel ${styles.card}`}>
        <span className={`${styles.cardIcon} ${styles.greenIcon}`}>
          <Icon name="location" size={24} />
        </span>
        <div>
          <span className={styles.cardLabel}>Lieu d’intervention</span>
          <strong className={styles.cardValue}>
            {i.city} — {maskPostal(i.postal_code)}
          </strong>
          <p>Adresse complète visible après acceptation.</p>
        </div>
      </section>
      <section className={`panel ${styles.card}`}>
        <span className={`${styles.cardIcon} ${styles.blueIcon}`}>
          <Icon name={c.icon} size={24} />
        </span>
        <div>
          <span className={styles.cardLabel}>Type de problème</span>
          <strong className={styles.cardValue}>{c.label}</strong>
          {i.description ? (
            <p className={styles.description}>{i.description}</p>
          ) : (
            <p>Description détaillée transmise après acceptation.</p>
          )}
        </div>
      </section>
      <div className={styles.tiles}>
        <section className={`panel ${styles.tile}`}>
          <Unavailable
            title="Distance"
            reason="La distance n’est pas calculée ici. Repérez-vous avec la commune ; l’adresse complète s’affiche après acceptation. Si vous avez enregistré un rayon d’intervention, une distance approximative figure dans la liste des offres."
          />
        </section>
        <section className={`panel ${styles.tile}`}>
          <span className={`${styles.perfIcon} ${styles.greenIcon}`}>
            <Icon name="euro" />
          </span>
          <div>
            <span className={styles.tileLabel}>Fourchette</span>
            <strong className={styles.tileValue}>
              {money(i.estimate_min_cents)} – {money(i.estimate_max_cents)}
            </strong>
            <span className={styles.tileNote}>TTC estimé, indicatif — le devis fera foi</span>
          </div>
        </section>
      </div>
      {/* CLI-02: photos the client chose to share with the eligible artisans before assignment. */}
      {session.mode === "live" && (
        <section className="panel">
          <OfferPhotoGallery interventionId={i.id} context={session.mutationContext} />
        </section>
      )}
      <p className={styles.sectionNote}>{feeNotice()}</p>
      {blocked && (
        <div className="alert warning" role="status">
          <Icon name="shield" />
          <span>
            Vous pourrez accepter des missions quand l’opérateur aura validé votre candidature.
          </span>
          <button
            type="button"
            className="text-button"
            onClick={() => session.go("application")}
          >
            Voir ma candidature
          </button>
        </div>
      )}
      <div className={styles.offerActions}>
        <ArtisanDues role="artisan" context={session.mutationContext} demo={session.mode==="demo"}>{allowed =>
        <ConfirmAction
          label={session.busy ? "Acceptation…" : "Accepter la mission"}
          message={MISSIONS_COPY.acceptConfirm}
          confirmLabel="Oui, accepter la mission"
          className={`button primary large ${styles.block}`}
          busy={session.busy || blocked || !allowed}
          onConfirm={() => session.action(i.id, "accept_mission")}
        />}</ArtisanDues>
        {!declining ? (
          <button
            type="button"
            className={`button outline ${styles.block}`}
            disabled={session.busy}
            onClick={() => setDeclining(true)}
          >
            Refuser la mission
          </button>
        ) : (
          <form className={`panel ${styles.declineForm}`} onSubmit={decline}>
            <Field
              label="Motif du refus"
              hint="Enregistré avec votre refus ; la demande du client reste ouverte."
              error={reasonError}
            >
              <textarea
                required
                minLength={5}
                maxLength={500}
                rows={3}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </Field>
            <div className={styles.formActions}>
              <button type="submit" className="button outline" disabled={session.busy}>
                {session.busy ? "Enregistrement…" : "Confirmer le refus"}
              </button>
              <button type="button" className="text-button" onClick={() => setDeclining(false)}>
                Annuler
              </button>
            </div>
          </form>
        )}
      </div>
      <Unavailable
        title="Appeler le client"
        reason="Les coordonnées du client sont transmises après l’attribution de la mission."
      />
      {i.urgency === "urgent" && (
        <div className={`${styles.note} ${styles.noteAmber}`}>
          <Icon name="warning" />
          <div>
            <strong>Demande urgente</strong>
            <p>
              Le client souhaite une prise en charge prioritaire. Aucun délai n’est garanti par la
              plateforme ; précisez votre disponibilité après acceptation.
            </p>
          </div>
        </div>
      )}
      {session.mode === "demo" && (
        <DemoNote>Offre de démonstration : aucun client réel n’est contacté.</DemoNote>
      )}
    </>
  );
}
function WorkDossier({ session, intervention: i }: { session: Session; intervention: Intervention }) {
  const [opsVersion, setOpsVersion] = useState(0);
  const { ops, pending } = useOperations(session, i.id, opsVersion);
  const [viewQuoteId, setViewQuoteId] = useState(session.selectedQuoteId);
  const live = session.mode === "live";
  const scope = `${session.mutationContext.userId() ?? "-"}|${session.mutationContext.generation()}|${i.id}`;
  const amendmentTick = useDossierPoll(live && i.status === "in_progress");
  const amendmentWaiting = useAmendmentWaiting(session, i.id, live && i.status === "in_progress", amendmentTick);
  const operate = async (body: OperationBody) => {
    const ok = await session.operate(i.id, body);
    if (ok) setOpsVersion((v) => v + 1);
    return ok;
  };
  const c = category(i.category);
  const versions = quoteVersions(session.data.quotes, i.id);
  const current = pickQuote(
    session.data.quotes,
    i.id,
    versions.some((v) => v.id === viewQuoteId) ? viewQuoteId : undefined,
  );
  const stage: TravelStage = ops?.travel_stage ?? i.travel_stage ?? "planned";
  // The slot is settled before the trip: once on the way it no longer moves (the database refuses it too).
  const canAppoint = ["assigned", "quoted", "accepted"].includes(i.status) && !(i.status === "accepted" && stage !== "planned");
  const canTravel = ["accepted", "in_progress"].includes(i.status);
  const canReport = ["in_progress", "completed", "paid"].includes(i.status);
  const state = session.capabilities.operations;
  return (
    <>
      <PageTitle
        back={{ label: "Missions", onClick: () => session.go("missions") }}
        title={c.label}
        subtitle={`${shortId(i.id)} — créée le ${dateTime(i.created_at)}`}
        action={<Badge status={i.status} wording="artisan" />}
      />
      <div data-theme-leaf="support-help">
        <DossierHelpLink session={session} interventionId={i.id} />
      </div>
      <div className={styles.dossierGrid}>
        <div className={styles.dossierMain}>
          <section className="panel" aria-labelledby="dossier-intervention">
            <h2 id="dossier-intervention">Intervention</h2>
            <p className={styles.description}>{i.description || "Aucune description transmise."}</p>
            <dl className={styles.facts}>
              <div>
                <dt>Adresse</dt>
                <dd>
                  {i.address}
                  <br />
                  {i.postal_code} {i.city}
                </dd>
              </div>
              {session.mode === "live" && (
                <BookingLocationRows key={`${session.refreshContext}|${i.id}|${i.updated_at}|${i.artisan_id}`} interventionId={i.id} />
              )}
              <div>
                <dt>Besoin</dt>
                <dd>{i.urgency === "urgent" ? "Demande urgente" : "Intervention à planifier"}</dd>
              </div>
              <div>
                <dt>Estimation initiale</dt>
                <dd>
                  {money(i.estimate_min_cents)} – {money(i.estimate_max_cents)}
                  <small>Indicative, TTC. Le devis accepté fait foi.</small>
                </dd>
              </div>
              <div>
                <dt>Déplacement</dt>
                <dd>{TRAVEL_STAGE[stage]}</dd>
              </div>
            </dl>
          </section>
          <NextAction session={session} intervention={i} ops={ops} pending={pending} amendmentWaiting={amendmentWaiting} approval={versions.find((q) => q.id === ops?.quote_approval?.quote_id)?.status === "sent" ? ops!.quote_approval!.state : null} />
          <DocumentManager
            key={`documents|${i.id}|${session.profileId}|${session.mutationContext.generation()}`}
            documents={[]}
            interventions={[]}
            interventionId={i.id}
            profileId={session.profileId}
            live={session.mode === "live"}
            demo={session.mode === "demo"}
            onRefresh={session.refresh}
            photoReview={session.mutationContext}
          />
          {/* SYS-10: photo review of this dossier (validate / reject per server flags). */}
          {!i.site_id && i.status !== "cancelled" && <PhotoReviewPanel
            key={`photo-review|${i.id}|${session.mutationContext.userId() ?? "-"}|${session.mutationContext.generation()}`}
            interventionId={i.id}
            role="artisan"
            photos={session.data.documents.filter((d) => d.intervention_id === i.id && reviewImage(d.mime_type)).map((d) => ({ id: d.id, name: d.name }))}
            context={session.mutationContext}
            demo={session.mode === "demo"}
          />}
          {i.status !== "cancelled" && <AppointmentPanel
            appointment={ops?.appointment ?? null}
            loaded={ops !== null}
            pending={pending}
            state={state}
            editable={canAppoint}
            busy={session.busy}
            version={ops?.appointment ? ops.appointment.reminder_version ?? 0 : 0}
            onSave={async (starts_at, ends_at, note) => {
              const ok = await operate({ action: "save_appointment", expected_version: ops?.appointment ? ops.appointment.reminder_version ?? 0 : 0, starts_at, ends_at, note });
              // Refused (409 version, rights…): re-read the slot; the open form keeps its values (E15).
              if (!ok) setOpsVersion((v) => v + 1);
              return ok;
            }}
            reminder={
              <AppointmentReminderPanel
                key={`${i.id}|${session.mutationContext.userId() ?? "-"}|${session.mutationContext.generation()}`}
                interventionId={i.id}
                role="artisan"
                context={session.mutationContext}
                demo={session.mode === "demo"}
              />
            }
          />}
          {canTravel && (
            <TravelPanel
              stage={stage}
              busy={session.busy}
              onSet={(next) => operate({ action: "set_travel_stage", stage: next })}
            />
          )}
          {canTravel && <TrackingAnchor session={session} variant="artisan" interventionId={i.id} authority={{ canWrite: true }} arrived={stage === "on_site"} />}
          <QuotePanel
            session={session}
            intervention={i}
            versions={versions}
            current={current}
            onView={setViewQuoteId}
            onPublished={(quoteId) => setViewQuoteId(quoteId ?? "")}
          />
          {canReport && (
            <ReportPanel
              assigned={i.artisan_id === session.profileId}
              report={ops?.report ?? null}
              loaded={ops !== null}
              pending={pending}
              state={state}
              busy={session.busy}
              scope={scope}
              ops={ops}
              followUp={live && ops && (
                <ReportFollowUp
                  key={scope}
                  ops={ops}
                  busy={session.busy}
                  canAdd={Boolean(ops.report) && ["completed", "paid"].includes(i.status)}
                  onAdd={(command_id, body) => operate({ action: "add_report_addendum", command_id, body })}
                />
              )}
              photos={dossierPhotos(session.data.documents, i.id, i.artisan_id)}
              openContext={session.mode === "demo" ? undefined : session.mutationContext}
              upload={session.mode === "demo" ? undefined : { interventionId: i.id, context: session.mutationContext, refresh: session.refresh }}
              onSave={(values) => operate({ action: "save_report", ...values })}
            />
          )}
        </div>
        <aside className={styles.dossierSide}>
          <ParticipantsPanel ops={ops} pending={pending} state={state} />
          {live && i.status==="completed" && !i.site_id && <OnsiteSettlement key={scope} viewer="artisan" interventionId={i.id} context={session.mutationContext} onSettled={()=>void session.refresh()} />}
          {live && i.status==="paid" && <ArtisanDues role="artisan" context={session.mutationContext} interventionId={i.id} />}
          {["completed", "paid"].includes(i.status) && (
            <PaymentPanel session={session} intervention={i} />
          )}
          {/* Service invoice / credit notes of this paid dossier, issued in the artisan's name. */}
          {i.status === "paid" && (
            <CustomerInvoicesPanel title="Factures et avoirs de ce dossier" filters={{ intervention_id: i.id, basis: "service" }} context={session.mutationContext} demo={session.mode === "demo"} />
          )}
          {session.data.reviews.filter(review => review.intervention_id === i.id).map(review =>
            <ReviewContestationPanel key={review.id} reviewId={review.id} context={session.mutationContext} demo={session.mode === "demo"} />
          )}
          {live && ["completed", "paid"].includes(i.status) && (
            <>
              <ReviewOutcomePanel key={`review|${scope}`} interventionId={i.id} context={session.mutationContext} refresh={String(session.refreshedAt)} />
              <ArtisanWarrantyPanel key={`warranty|${scope}`} interventionId={i.id} context={session.mutationContext} refresh={String(session.refreshedAt)} />
            </>
          )}
          <section className="panel" aria-labelledby="dossier-messages">
            <h2 id="dossier-messages">Échanges</h2>
            <p>Conversation liée à ce dossier, visible du client.</p>
            <button
              type="button"
              className={`button outline ${styles.block}`}
              style={{ marginTop: 12 }}
              onClick={() => session.go("messages", i.id)}
            >
              <Icon name="message" />
              Ouvrir la conversation
            </button>
          </section>
          {live && canRelease(i.status) && (
            <ReleaseMission
              key={`release|${scope}`}
              busy={session.busy}
              quoted={i.status === "quoted"}
              onRelease={async (reason) => {
                const ok = await session.operate(i.id, { action: "release_mission", reason });
                if (ok) {
                  session.go("missions");
                  // Changing page clears the messages: the confirmation is said again on arrival.
                  session.setNotice(RELEASED_NOTICE);
                }
                return ok;
              }}
            />
          )}
          {session.mode === "demo" && (
            <DemoNote>Dossier de démonstration : participants et montants sont des exemples.</DemoNote>
          )}
        </aside>
      </div>
    </>
  );
}
/** p7.6: brings the « Réviser le devis » editor of this dossier into view, focus on its title. */
function revealQuoteEditor() {
  const title = document.getElementById("quote-draft-title");
  title?.scrollIntoView({ block: "start" });
  title?.focus({ preventScroll: true });
}
function NextAction({ session, intervention: i, ops, pending, amendmentWaiting, approval }: { session: Session; intervention: Intervention; ops: Operations | null; pending: boolean; /** p4.8 */ amendmentWaiting: boolean; /** p7.6: approval of the current sent quote by the client's organisation. */ approval: "pending" | "rejected" | null }) {
  const s: Status = i.status;
  // E59: a new intervention (server flag) completes only once the report holds both photos; the
  // button says what is missing. Legacy dossiers (no flag) keep the previous behaviour.
  const missing = [...(pending ? [] : closureMissing(ops)), ...(amendmentWaiting ? ["la réponse du client à l’avenant (ou son retrait, dans les documents du devis)"] : [])];
  const gated = evidenceRequired(ops) || amendmentWaiting;
  let body: ReactNode;
  if (s === "assigned")
    body = <p>Prochaine étape : établir le devis ci-dessous et l’envoyer au client.</p>;
  else if (s === "quoted" && approval === "rejected")
    body = (
      <div data-quote-approval="rejected">
        <p>
          <strong>Devis non approuvé par le client : envoyez-en un nouveau.</strong> L’organisation du client n’a pas validé ce devis. Vous
          pouvez lui demander pourquoi dans la conversation du dossier.
        </p>
        <div className={styles.formActions}>
          <button type="button" className="button primary" onClick={revealQuoteEditor}>
            Préparer un nouveau devis
          </button>
          <button type="button" className="button outline" onClick={() => session.go("messages", i.id)}>
            Écrire au client
          </button>
        </div>
      </div>
    );
  else if (s === "quoted" && approval === "pending")
    body = <p data-quote-approval="pending">Devis envoyé. L’organisation du client doit d’abord l’approuver ; vous serez prévenu de sa réponse.</p>;
  else if (s === "quoted")
    body = <p>Devis envoyé. L’intervention démarre après acceptation du devis par le client. Si le devis est refusé, ou n’est pas approuvé par l’organisation du client, une notification vous prévient et vous pouvez en envoyer un nouveau.</p>;
  else if (s === "accepted")
    body = (
      <>
        <p>Le client a accepté le devis. Fixez le créneau, puis démarrez l’intervention sur place.</p>
        <div className={styles.formActions}>
          <ConfirmAction
            label="Démarrer l’intervention"
            message="Confirmer le démarrage ? Le client verra l’intervention passer « en cours »."
            confirmLabel="Démarrer"
            className="button primary"
            busy={session.busy}
            onConfirm={() => session.action(i.id, "start")}
          />
        </div>
      </>
    );
  else if (s === "in_progress")
    body = (
      <>
        <p>
          {amendmentWaiting
            ? `${ops?.report ? "Compte rendu enregistré." : "Intervention en cours. Rédigez le compte rendu."} Le client n’a pas encore répondu à votre avenant : attendez sa réponse avant de terminer.`
            : ops?.report
              ? "Compte rendu enregistré. Quand les travaux sont finis, terminez l’intervention : le client sera invité à régler."
              : "Intervention en cours. Rédigez le compte rendu, puis terminez l’intervention : le client sera invité à régler le devis accepté."}
        </p>
        {gated && missing.length > 0 && (
          <div className={styles.sectionNote} role="status" data-closure-missing>
            <strong>Pour terminer, il manque :</strong>
            <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>
              {missing.map((m) => (
                <li key={m}>{m}</li>
              ))}
            </ul>
          </div>
        )}
        <div className={styles.formActions} data-closure={pending && !ops ? "checking" : gated ? (missing.length ? "blocked" : "ready") : "legacy"}>
          {gated && missing.length > 0 ? (
            <button type="button" className="button primary" disabled aria-describedby="dossier-next">
              Terminer l’intervention
            </button>
          ) : (
            <ConfirmAction
              label="Terminer l’intervention"
              message="Confirmer la fin de l’intervention ? Le règlement du devis accepté sera demandé au client."
              confirmLabel="Terminer"
              className="button primary"
              busy={session.busy || (pending && !ops)}
              onConfirm={() => session.action(i.id, "complete")}
            />
          )}
        </div>
      </>
    );
  else if (s === "completed")
    body = <p>Intervention terminée. Règlement attendu du client ; l’état se met à jour à l’actualisation.</p>;
  else if (s === "paid") body = <p>Dossier réglé. Aucune action attendue de votre part.</p>;
  else if (s === "cancelled") body = <p>Dossier annulé. Aucune action possible.</p>;
  else body = <p>Ce dossier est en attente d’attribution.</p>;
  return (
    <section className="panel" aria-labelledby="dossier-next">
      <h2 id="dossier-next">Prochaine action</h2>
      {body}
    </section>
  );
}
function AppointmentPanel({
  appointment,
  loaded,
  pending,
  state,
  editable,
  busy,
  version,
  onSave,
  reminder,
}: {
  /** Revision of the slot shown (0 without slot): a change after a refused save is a conflict. */
  version: number;
  appointment: Appointment | null;
  loaded: boolean;
  pending: boolean;
  state: Session["capabilities"]["operations"];
  editable: boolean;
  busy: boolean;
  onSave: (starts_at: string, ends_at: string, note: string) => Promise<boolean>;
  /** Personal appointment reminder (shared leaf), shown after the slot. */
  reminder?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [start, setStart] = useState("");
  const [duration, setDuration] = useState("2");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [refusedAt, setRefusedAt] = useState<number | null>(null);
  const conflict = open && refusedAt !== null && refusedAt !== version;
  function edit() {
    setRefusedAt(null);
    if (appointment) {
      setStart(martiniqueInput(appointment.starts_at));
      const hours = Math.round(
        (Date.parse(appointment.ends_at) - Date.parse(appointment.starts_at)) / 3600000,
      );
      setDuration(String(Math.min(4, Math.max(1, hours || 1))));
      setNote(appointment.note || "");
    }
    setError("");
    setOpen(true);
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const s = fromMartiniqueInput(start);
    if (!s) {
      setError("Choisissez une date et une heure de début.");
      return;
    }
    // O3 : un créneau passé est refusé par le serveur ; le dire sur le champ avant tout envoi.
    if (s.getTime() <= Date.now()) {
      setError("Ce créneau est déjà passé : choisissez une date et une heure à venir.");
      return;
    }
    setError("");
    const end = new Date(s.getTime() + Number(duration) * 3600000);
    const sentVersion = version;
    void onSave(s.toISOString(), end.toISOString(), note.trim()).then((ok) => {
      setRefusedAt(ok ? null : sentVersion);
      if (ok) setOpen(false);
    });
  }
  return (
    <section className="panel" aria-labelledby="dossier-appointment">
      <h2 id="dossier-appointment">Rendez-vous</h2>
      {pending ? (
        <Loader label="Lecture du rendez-vous…" />
      ) : !loaded ? (
        <Unavailable title="Rendez-vous" state={state} />
      ) : appointment ? (
        <div className={styles.appointmentLine}>
          <Icon name="calendar" />
          <div>
            {dateTime(appointment.starts_at)} – {time(appointment.ends_at)}
            {appointment.note && <small>{appointment.note}</small>}
            {appointment.updated_at && (
              <small>Enregistré le {dateTime(appointment.updated_at)}</small>
            )}
          </div>
        </div>
      ) : (
        <p>Aucun créneau proposé pour le moment.</p>
      )}
      {/* CLI-04: a new slot revision remounts the reminder ⇒ it is re-read (as on the client side). */}
      <Fragment key={version}>{reminder}</Fragment>
      {loaded && !pending && editable && !open && (
        <div className={styles.formActions}>
          <button type="button" className="button outline" disabled={busy} onClick={edit}>
            <Icon name="calendar" size={17} />
            {appointment ? "Modifier le créneau" : "Proposer un créneau"}
          </button>
        </div>
      )}
      {loaded && !pending && !editable && (
        <p className={styles.sectionNote} style={{ marginTop: 10 }}>
          Le créneau ne se modifie qu’avant votre départ.
        </p>
      )}
      {open && editable && (
        <form onSubmit={submit} style={{ marginTop: 14 }}>
          <Field label="Début du créneau (heure de Martinique)" error={error}>
            <input
              type="datetime-local"
              required
              value={start}
              onChange={(e) => setStart(e.target.value)}
            />
          </Field>
          <Field label="Durée prévue">
            <select value={duration} onChange={(e) => setDuration(e.target.value)}>
              <option value="1">1 heure</option>
              <option value="2">2 heures</option>
              <option value="3">3 heures</option>
              <option value="4">4 heures</option>
            </select>
          </Field>
          <Field label="Note pour le client (facultative)">
            <input
              maxLength={300}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Accès, interphone, matériel à prévoir…"
            />
          </Field>
          {conflict && (
            <p className={styles.sectionNote} role="alert" data-slot-conflict="">
              Le créneau a été modifié entre-temps : la version actuelle est affichée ci-dessus. Votre saisie est conservée ; enregistrez à nouveau pour la confirmer.
            </p>
          )}
          <div className={styles.formActions}>
            <button type="submit" className="button primary" disabled={busy}>
              {busy ? "Enregistrement…" : "Enregistrer le créneau"}
            </button>
            <button type="button" className="text-button" onClick={() => setOpen(false)}>
              Annuler
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
function TravelPanel({
  stage,
  busy,
  onSet,
}: {
  stage: TravelStage;
  busy: boolean;
  onSet: (stage: TravelStage) => Promise<boolean>;
}) {
  const stages: TravelStage[] = ["planned", "en_route", "on_site"];
  return (
    <section className="panel" aria-labelledby="dossier-travel">
      <h2 id="dossier-travel">Déplacement</h2>
      <p>Indiquez au client où vous en êtes. Ces étapes ne transmettent aucune position.</p>
      <div className={styles.stageButtons} style={{ marginTop: 12 }}>
        {stages.map((s) => (
          <button
            key={s}
            type="button"
            className={styles.stageButton}
            aria-pressed={stage === s}
            disabled={busy || stage === s}
            onClick={() => void onSet(s)}
          >
            <Icon name={s === "planned" ? "clock" : s === "en_route" ? "truck" : "location"} size={17} />
            {TRAVEL_STAGE[s]}
          </button>
        ))}
      </div>
    </section>
  );
}
function QuotePanel({
  session,
  intervention: i,
  versions,
  current,
  onView,
  onPublished,
}: {
  session: Session;
  intervention: Intervention;
  versions: Quote[];
  current: Quote | undefined;
  onView: (id: string) => void;
  /** Publication from the draft editor: exact quote id, or undefined (newest sent is shown). */
  onPublished: (quoteId: string | undefined) => void;
}) {
  // Contract QUOTE-DRAFT-001: the draft editor is available while the dossier is assigned
  // (first quote) or quoted (revision replacing the sent quote). The sent quote stays shown.
  const urgent = i.urgency === "urgent";
  const sentQuote = [...versions].reverse().find((q) => q.status === "sent");
  if (i.status === "assigned")
    return (
      <>
        <QuoteDraftEditor session={session} interventionId={i.id} urgent={urgent} onPublished={onPublished} />
        {versions.length > 0 && (
          <section className="panel" aria-labelledby="dossier-previous-quotes">
            <h2 id="dossier-previous-quotes">Versions précédentes</h2>
            {versions[versions.length - 1]?.status === "rejected" && (
              <div className="alert warning" role="status" data-quote-rejected-hint="">
                <Icon name="info" />
                <span>
                  Le client a refusé {quoteRef(versions[versions.length - 1].id)} ({money(versions[versions.length - 1].total_cents)}).
                  Son motif est dans la conversation du dossier ; préparez une nouvelle version ci-dessus.{" "}
                  <button type="button" className="text-button" onClick={() => session.go("messages", i.id)}>
                    Lire le motif
                  </button>
                </span>
              </div>
            )}
            {versions.map((q) => (
              <div key={q.id} className={styles.quoteLine}>
                <div>
                  {quoteRef(q.id)}
                  <span>
                    {dateTime(q.created_at)} — {quoteStatus(q.status).label}
                  </span>
                </div>
                <strong>{money(q.total_cents)}</strong>
              </div>
            ))}
          </section>
        )}
      </>
    );
  return (
    <>
      <section className="panel" aria-labelledby="dossier-quote">
        <h2 id="dossier-quote">Devis</h2>
        {!current ? (
          <p>Aucun devis pour ce dossier.</p>
        ) : (
          <>
            <div className={styles.quoteHead}>
              <strong>{quoteRef(current.id)}</strong>
              <Tag tone={quoteStatus(current.status).tone}>
                {quoteStatus(current.status).label}
                {current.status === "accepted" && current.accepted_at
                  ? ` le ${date(current.accepted_at)}`
                  : ""}
              </Tag>
            </div>
            {/* ENT-13: contract source only when the server states it. */}
            <ContractSourceLine key={current.id} quoteId={current.id} demo={session.mode === "demo"} />
            {versions.length > 1 && (
              <div className={styles.versionList} role="group" aria-label="Versions du devis">
                {versions.map((q, index) => (
                  <button
                    key={q.id}
                    type="button"
                    className={styles.versionButton}
                    aria-pressed={q.id === current.id}
                    onClick={() => onView(q.id)}
                  >
                    Version {index + 1} — {dateTime(q.created_at)}
                  </button>
                ))}
              </div>
            )}
            <div className={styles.quoteLines}>
              {current.lines.map((l, index) => (
                <div key={index} className={styles.quoteLine}>
                  <div>
                    {l.label}
                    <span>
                      {l.quantity} × {money(l.unit_price_cents)} HT
                    </span>
                  </div>
                  <strong>{money(Math.round(l.quantity * l.unit_price_cents))}</strong>
                </div>
              ))}
            </div>
            <div className={styles.quoteTotals}>
              <div>
                <span>Total HT</span>
                <span>{money(current.subtotal_cents)}</span>
              </div>
              <div>
                <span>TVA ({taxRateLabel(current.tax_rate)})</span>
                <span>{money(current.tax_cents)}</span>
              </div>
              <div className={styles.quoteTotal}>
                <span>Total TTC</span>
                <span>{money(current.total_cents)}</span>
              </div>
            </div>
            {/* CLI-07: agreed total with accepted amendments (server accepted_total_cents), as the client sees it. */}
            {current.status === "accepted" && typeof current.accepted_total_cents === "number" && current.accepted_total_cents !== current.total_cents && (
              <div className={styles.quoteTotals} data-artisan-quote-accepted-total="">
                <div className={styles.quoteTotal}>
                  <span>Total TTC, avenants acceptés compris</span>
                  <span>{money(current.accepted_total_cents)}</span>
                </div>
              </div>
            )}
          </>
        )}
      </section>
      {current && (
        <QuoteDocumentsAnchor
          key={current.id}
          session={session}
          variant="artisan"
          target={{ interventionId: i.id }}
          authority={{ canWrite: true }}
          poll
        />
      )}
      {i.status === "quoted" && (
        <QuoteDraftEditor
          session={session}
          interventionId={i.id}
          replaces={sentQuote}
          urgent={urgent}
          onPublished={onPublished}
        />
      )}
    </>
  );
}
function ReportPanel({
  assigned,
  report,
  loaded,
  pending,
  state,
  busy,
  scope,
  ops,
  photos,
  openContext,
  upload,
  followUp,
  onSave,
}: {
  report: InterventionReport | null;
  loaded: boolean;
  pending: boolean;
  state: Session["capabilities"]["operations"];
  busy: boolean;
  /** identity (uid|generation) + dossier: the editor never outlives it. */
  scope: string;
  ops: Operations | null;
  photos: EvidencePhoto[];
  openContext?: { generation(): number; userId(): string | null };
  /** Assigned artisan of the dossier: the only artisan allowed to see the acknowledgement state. */
  assigned: boolean;
  /** Live only: private photo upload into this dossier from the form. */
  upload?: Omit<ReportPhotoUploadProps, "onUploaded">;
  /** p6.1: dated additions, signed versions and the reason why the report is frozen. */
  followUp?: ReactNode;
  onSave: (values: ReportValues) => Promise<boolean>;
}) {
  const [editingRaw, setEditing] = useState(false);
  // p6.1 / p6.o2: signed, settled or disputed: the server refuses any rewriting, so it is not offered.
  const frozen = Boolean(ops?.report_lock);
  const editing = editingRaw && !frozen;
  const panelScope = useRef(scope);
  panelScope.current = scope;
  return (
    <section className="panel" aria-labelledby="dossier-report">
      <h2 id="dossier-report">Compte rendu d’intervention</h2>
      {pending ? (
        <Loader label="Lecture du compte rendu…" />
      ) : !loaded ? (
        <Unavailable title="Compte rendu" state={state} />
      ) : editing ? (
        <ReportForm
          key={`${scope}|${report?.report_revision || report?.updated_at || "new"}`}
          scope={scope}
          initial={report}
          evidence={evidenceRequired(ops)}
          photos={photos}
          upload={upload}
          busy={busy}
          onSave={async (values) => {
            const sent = panelScope.current;
            const ok = await onSave(values);
            // A late reply for another identity / dossier never closes the current editor.
            if (panelScope.current !== sent) return ok;
            // The confirmed save re-reads the report (new revision ⇒ new form key): close the editor
            // here, not only from the form, which may already be unmounted by that re-read.
            if (ok) setEditing(false);
            return ok;
          }}
          onDone={() => setEditing(false)}
        />
      ) : report ? (
        <>
          <p className={styles.description}>{report.summary}</p>
          {report.checks.length > 0 && (
            <ul className={styles.reportChecks}>
              {report.checks.map((c, index) => (
                <li key={index}>
                  <span>{c.label}</span>
                  <Tag tone={c.result === "pass" ? "green" : c.result === "issue" ? "amber" : "neutral"}>
                    {CHECK_RESULTS[c.result]}
                  </Tag>
                </li>
              ))}
            </ul>
          )}
          <p className={styles.sectionNote}>
            Nom déclaré : {report.signature_name}
            {report.updated_at ? ` — enregistré le ${dateTime(report.updated_at)}` : ""}. Il ne
            s’agit pas d’une signature électronique certifiée.
          </p>
          {ops && <ReportEvidenceSummary ops={ops} report={report} photos={photos} noteClass={styles.sectionNote} declarant={false} receiptVisible={assigned} openContext={openContext} />}
          {!frozen && (
            <div className={styles.formActions}>
              <button type="button" className="button outline" disabled={busy} onClick={() => setEditing(true)}>
                <Icon name="edit" size={17} />
                Modifier le compte rendu
              </button>
            </div>
          )}
          {followUp}
        </>
      ) : (
        <>
          <p>Aucun compte rendu enregistré. Il est visible du client dans son dossier.</p>
          <div className={styles.formActions}>
            <button type="button" className="button outline" disabled={busy} onClick={() => setEditing(true)}>
              <Icon name="edit" size={17} />
              Rédiger le compte rendu
            </button>
          </div>
        </>
      )}
    </section>
  );
}
type ReportValues = {
  summary: string;
  checks: ReportCheck[];
  signature_name: string;
  command_id: string;
  before_photo_id?: string | null;
  after_photo_id?: string | null;
};
function ReportForm({
  initial,
  busy,
  scope,
  evidence,
  photos,
  upload,
  onSave,
  onDone,
}: {
  initial: InterventionReport | null;
  busy: boolean;
  scope: string;
  /** E59: the dossier requires before/after photos (server flag). */
  evidence: boolean;
  photos: EvidencePhoto[];
  upload?: Omit<ReportPhotoUploadProps, "onUploaded">;
  onSave: (values: ReportValues) => Promise<boolean>;
  onDone: () => void;
}) {
  // Photos whose upload was confirmed (201 + id) in this form: selectable even if the refresh has
  // not (yet) brought them into the workspace documents.
  const [uploaded, setUploaded] = useState<EvidencePhoto[]>([]);
  const choices = [...photos, ...uploaded.filter((u) => !photos.some((p) => p.id === u.id))];
  const known = (id?: string | null) => (id && photos.some((p) => p.id === id) ? id : "");
  const [before, setBefore] = useState(known(initial?.before_photo_id));
  const [after, setAfter] = useState(known(initial?.after_photo_id));
  const [summary, setSummary] = useState(initial?.summary ?? "");
  // A safety check is never pre-filled: the artisan states each result (an empty one is refused).
  const [checks, setChecks] = useState<(Omit<ReportCheck, "result"> & { result: ReportCheck["result"] | "" })[]>(
    initial?.checks ?? [
      { label: "Remise sous tension vérifiée", result: "" },
      { label: "Zone de travail laissée propre", result: "" },
    ],
  );
  const [signature, setSignature] = useState(initial?.signature_name ?? "");
  const [errors, setErrors] = useState<{ summary?: string; checks?: string; signature?: string; photos?: string }>(
    {},
  );
  // Save in flight: every field and control is locked; a synchronous guard blocks a second POST.
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const doneRef = useRef(false);
  /** E18: one command id per intention (exact input), reused until the save is confirmed. */
  const intentRef = useRef<{ input: string; id: string } | null>(null);
  const mounted = useRef(true);
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (savingRef.current || doneRef.current) return;
    const next: typeof errors = {};
    if (summary.trim().length < 10) next.summary = "Décrivez l’intervention en au moins 10 caractères.";
    if (checks.some((c) => !c.label.trim())) next.checks = "Chaque point de contrôle doit avoir un intitulé.";
    else if (checks.some((c) => !c.result)) next.checks = "Indiquez le résultat de chaque point de contrôle.";
    if (signature.trim().length < 2) next.signature = "Indiquez le nom de la personne qui déclare ce compte rendu.";
    // E59: a new intervention's report is saved only with both photos (the server refuses otherwise).
    if (evidence && (!before || !after)) next.photos = "Choisissez la photo avant et la photo après l’intervention.";
    else if (evidence && before === after) next.photos = "Choisissez deux photos distinctes : une avant, une après.";
    setErrors(next);
    if (Object.keys(next).length) return;
    const values = {
      summary: summary.trim(),
      checks: checks.map((c) => ({ label: c.label.trim(), result: c.result as ReportCheck["result"] })),
      signature_name: signature.trim(),
      // Legacy dossier: the photo fields are not sent at all (previous request body unchanged).
      ...(evidence ? { before_photo_id: before, after_photo_id: after } : {}),
    };
    const input = JSON.stringify(values);
    if (!intentRef.current || intentRef.current.input !== input) {
      const id = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function" ? crypto.randomUUID() : "";
      if (!id) {
        setErrors({ summary: "Ce navigateur est trop ancien pour un envoi sûr : enregistrement impossible ici." });
        return;
      }
      intentRef.current = { input, id };
    }
    savingRef.current = true;
    setSaving(true);
    const sentScope = scope;
    void onSave({ ...values, command_id: intentRef.current.id })
      .catch(() => false)
      .then((ok) => {
        // A late reply for another identity / dossier, or after a remount, is ignored entirely.
        if (!mounted.current || scopeRef.current !== sentScope) return;
        savingRef.current = false;
        if (ok && !doneRef.current) {
          intentRef.current = null; // confirmed: a later report is a new intention
          doneRef.current = true; // close once, this editor only
          onDone();
          return;
        }
        setSaving(false); // failure: the text stays exactly as typed, unlocked for a retry
      });
  }
  return (
    <form onSubmit={submit} aria-busy={saving || undefined} data-report-form={saving ? "saving" : "idle"}>
      {/* Locks every field and control (add/remove, submit, cancel) while the POST is in flight. */}
      <fieldset disabled={saving} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
      <Field label="Résumé des travaux réalisés" hint="Au moins 10 caractères." error={errors.summary}>
        <textarea
          required
          minLength={10}
          maxLength={4000}
          rows={4}
          value={summary}
          onChange={(e) => setSummary(e.target.value)}
        />
      </Field>
      <fieldset style={{ border: 0, padding: 0, margin: "0 0 14px" }}>
        <legend className={styles.sectionNote} style={{ fontWeight: 600, color: "#102a43" }}>
          Points de contrôle
        </legend>
        <div className={styles.checksList}>
          {checks.map((c, index) => (
            <div key={index} className={styles.checkRow}>
              <Field label={`Contrôle ${index + 1}`}>
                <input
                  required
                  maxLength={160}
                  value={c.label}
                  onChange={(e) =>
                    setChecks(checks.map((x, j) => (j === index ? { ...x, label: e.target.value } : x)))
                  }
                />
              </Field>
              <Field label="Résultat">
                <select
                  value={c.result}
                  onChange={(e) =>
                    setChecks(
                      checks.map((x, j) =>
                        j === index ? { ...x, result: e.target.value as ReportCheck["result"] } : x,
                      ),
                    )
                  }
                >
                  {!c.result && <option value="">À renseigner</option>}
                  {(Object.keys(CHECK_RESULTS) as ReportCheck["result"][]).map((r) => (
                    <option key={r} value={r}>
                      {CHECK_RESULTS[r]}
                    </option>
                  ))}
                </select>
              </Field>
              <button
                type="button"
                className={styles.iconButton}
                aria-label={`Supprimer le contrôle ${index + 1}`}
                disabled={checks.length === 1}
                onClick={() => setChecks(checks.filter((_, j) => j !== index))}
              >
                <Icon name="close" size={17} />
              </button>
            </div>
          ))}
        </div>
        {errors.checks && (
          <p className="inline-validation" role="alert">
            {errors.checks}
          </p>
        )}
        <button
          type="button"
          className="text-button"
          onClick={() => setChecks([...checks, { label: "", result: "" }])}
        >
          <Icon name="plus" size={17} />
          Ajouter un point de contrôle
        </button>
      </fieldset>
      {evidence && (
        <fieldset style={{ border: 0, padding: 0, margin: "0 0 14px" }} data-report-photo-picker>
          <legend className={styles.sectionNote} style={{ fontWeight: 600 }}>
            Photos avant / après (obligatoires)
          </legend>
          {choices.length < 2 && (
            <p className={styles.sectionNote} data-report-photo-hint>
              {choices.length === 0 ? "Aucune photo JPEG, PNG ou WebP dans ce dossier." : "Une seule photo JPEG, PNG ou WebP dans ce dossier."}{" "}
              {upload ? "Ajoutez-les ci-dessous : chaque photo envoyée est sélectionnée." : "Ajoutez les photos depuis les documents du dossier, puis choisissez-les ici."}
            </p>
          )}
          {upload && (
            <ReportPhotoUpload
              {...upload}
              // The uploaded photo fills the first empty slot (before, then after); still changeable.
              onUploaded={(photo) => {
                setUploaded((list) => (list.some((p) => p.id === photo.id) ? list : [...list, photo]));
                if (!before) setBefore(photo.id);
                else if (!after && photo.id !== before) setAfter(photo.id);
              }}
            />
          )}
          <Field label="Photo avant l’intervention">
            <select value={before} onChange={(e) => setBefore(e.target.value)} data-report-photo-select="before">
              <option value="">— Aucune —</option>
              {choices.map((p) => (
                <option key={p.id} value={p.id} disabled={p.id === after}>
                  {p.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Photo après l’intervention" error={errors.photos}>
            <select value={after} onChange={(e) => setAfter(e.target.value)} data-report-photo-select="after">
              <option value="">— Aucune —</option>
              {choices.map((p) => (
                <option key={p.id} value={p.id} disabled={p.id === before}>
                  {p.name}
                </option>
              ))}
            </select>
          </Field>
        </fieldset>
      )}
      <Field
        label="Nom déclaré"
        hint="Nom de la personne qui déclare ce compte rendu. Il ne s’agit pas d’une signature électronique certifiée."
        error={errors.signature}
      >
        <input
          required
          minLength={2}
          maxLength={100}
          autoComplete="name"
          value={signature}
          onChange={(e) => setSignature(e.target.value)}
        />
      </Field>
      <div className={styles.formActions}>
        <button type="submit" className="button primary" disabled={busy || saving}>
          {busy || saving ? "Enregistrement…" : "Enregistrer le compte rendu"}
        </button>
        <button type="button" className="text-button" onClick={onDone}>
          Annuler
        </button>
      </div>
      </fieldset>
    </form>
  );
}
function ParticipantsPanel({
  ops,
  pending,
  state,
}: {
  ops: Operations | null;
  pending: boolean;
  state: Session["capabilities"]["operations"];
}) {
  return (
    <section className="panel" aria-labelledby="dossier-participants">
      <h2 id="dossier-participants">Participants</h2>
      {pending ? (
        <Loader label="Lecture des participants…" />
      ) : !ops ? (
        <Unavailable title="Participants" state={state} />
      ) : ops.participants.length ? (
        ops.participants.map((p) => (
          <div key={p.id} className={styles.participant}>
            <strong>{p.full_name}</strong>
            <span>{(ROLE_NAMES as Record<string, string>)[p.role] || p.role}</span>
            {p.phone ? (
              isTel(p.phone) ? (
                <a href={`tel:${p.phone.replace(/[\s.-]/g, "")}`}>{p.phone}</a>
              ) : (
                <span>{p.phone}</span>
              )
            ) : (
              <span>Téléphone non transmis</span>
            )}
          </div>
        ))
      ) : (
        <p>Aucun participant transmis pour ce dossier.</p>
      )}
    </section>
  );
}
const DISPUTE_LINE: Partial<Record<ArtisanDisputeState, { tone: Tone; label: string; text: string }>> = {
  // Neutral wording (review of A f58df31): the origin may be the client, the artisan or the
  // platform; nothing here asserts a bank chargeback or a future notification.
  open: { tone: "amber", label: "Litige enregistré", text: "Un litige est enregistré sur ce règlement." },
  under_review: { tone: "amber", label: "Litige examiné par la plateforme", text: "Un litige sur ce règlement est en cours d’examen par la plateforme." },
  resolved: { tone: "neutral", label: "Litige résolu", text: "Le litige enregistré sur ce règlement est résolu." },
  closed: { tone: "neutral", label: "Litige clos", text: "Le litige enregistré sur ce règlement est clos." },
};
/** E80 + ART-11: dispute state and settlement breakdown (commission, net share) of the accepted
 *  quote, from one GET /api/payments/status read (both fields optional). */
type ArtisanPaymentFacts = { dispute: ArtisanDisputeState | null; settlement: ArtisanSettlementView | null };
const NO_PAYMENT_FACTS: ArtisanPaymentFacts = { dispute: null, settlement: null };
function useArtisanPaymentFacts(session: Session, quoteId: string | null): ArtisanPaymentFacts {
  const [state, setState] = useState<{ key: string; value: ArtisanPaymentFacts } | null>(null);
  // Keyed by identity + session generation + quote: never survives a session change; every rights /
  // workspace refresh (refreshedAt) re-reads it for the same quote (no loop: the read changes neither).
  const key = quoteId && session.mode === "live" ? `${session.profileId}|${session.mutationContext.generation()}|${quoteId}` : "";
  const refreshed = session.refreshedAt;
  const load = useRef(session.loadPaymentStatus);
  load.current = session.loadPaymentStatus;
  useEffect(() => {
    setState(null); // a re-read never shows the previous answer meanwhile
    if (!key || !quoteId) return;
    let active = true;
    void load.current(quoteId).then((report) => {
      const value = report?.artisan_dispute;
      if (active)
        setState({
          key,
          value: {
            dispute: value && value in DISPUTE_LINE ? value : null,
            settlement: report?.payment?.status === "paid" ? artisanSettlementView(report.artisan_settlement) : null,
          },
        });
    }).catch(() => undefined);
    return () => {
      active = false;
    };
  }, [key, quoteId, refreshed]);
  return state && state.key === key ? state.value : NO_PAYMENT_FACTS;
}
function PaymentPanel({ session, intervention: i }: { session: Session; intervention: Intervention }) {
  const { accepted, payment } = paymentFor(session.data.quotes, session.data.payments, i.id);
  const { dispute, settlement: reported } = useArtisanPaymentFacts(session, accepted?.id ?? null);
  // Shown only against the same confirmed payment the workspace knows (same amount, card payment).
  const settlement =
    reported && payment?.status === "paid" && !isDeclaredOnSite(payment) && reported.amountCents === payment.total_cents
      ? reported
      : null;
  const disputeLine = dispute ? DISPUTE_LINE[dispute] : undefined;
  let tag: ReactNode;
  let text: string;
  let awaiting = false;
  if (i.status === "paid" || payment?.status === "paid") {
    tag = <Tag tone="green">Réglé{payment?.paid_at ? ` le ${date(payment.paid_at)}` : ""}</Tag>;
    text = isDeclaredOnSite(payment)
      ? "Règlement déclaré reçu sur place. Ce n’est pas une confirmation bancaire."
      : "Règlement confirmé par la plateforme.";
  } else if (payment?.status === "pending") {
    tag = <Tag tone="amber">Paiement en cours</Tag>;
    text = "Une session de paiement est ouverte côté client ; la confirmation arrive par Stripe.";
  } else if (payment?.status === "failed" && payment.failure_code === "expired") {
    tag = <Tag tone="neutral">Session de paiement expirée</Tag>;
    text = "La session de paiement ouverte par le client a expiré sans règlement : rien n’a été débité. Le règlement reste attendu ; le client peut relancer le paiement depuis son dossier.";
  } else if (payment?.status === "failed") {
    tag = <Tag tone="red">Paiement échoué</Tag>;
    text = "Le dernier paiement n’a pas abouti selon Stripe. Le règlement reste attendu ; aucune nouvelle tentative n’est lancée automatiquement.";
  } else {
    tag = <Tag tone="neutral">Règlement attendu du client</Tag>;
    awaiting = true;
    text = "Le montant à régler comprend les avenants acceptés. Envoyez le lien de suivi pour un règlement par carte. Les frais réels de traitement Stripe vous sont refacturés séparément par prélèvement SEPA. Si le client règle en espèces, déclarez les fonds reçus dans ce dossier lorsque cette option est disponible.";
  }
  return (
    <section className="panel" aria-labelledby="dossier-payment">
      <h2 id="dossier-payment">Règlement</h2>
      <div className={styles.quoteHead}>
        <strong>{accepted ? `Devis initial accepté : ${money(accepted.total_cents)}` : "Montant du devis accepté introuvable"}</strong>
        {tag}
      </div>
      {/* E81: the amount actually agreed (accepted amendments included) and, once confirmed, settled. */}
      {accepted && typeof accepted.accepted_total_cents === "number" && accepted.accepted_total_cents !== accepted.total_cents && (
        <p data-artisan-accepted-total="">Total accepté, avenants compris : {money(accepted.accepted_total_cents)}</p>
      )}
      {payment?.status === "paid" && !isDeclaredOnSite(payment) && !settlement && (
        <p data-artisan-paid-amount="">Montant réglé confirmé par la plateforme : {money(payment.total_cents)}</p>
      )}
      {/* ART-11: commission and net share frozen by the server on this settlement (never recomputed here). */}
      {settlement && (
        <dl className={styles.facts} data-artisan-settlement="">
          <div>
            <dt>Montant réglé</dt>
            <dd data-artisan-paid-amount="">{money(settlement.amountCents)}</dd>
          </div>
          <div>
            <dt>{settlement.commissionLabel}</dt>
            <dd data-artisan-commission="">− {money(settlement.feeCents)}</dd>
          </div>
          <div>
            <dt>Net à percevoir avant frais de carte</dt>
            <dd data-artisan-net="">{money(settlement.netCents)}</dd>
          </div>
        </dl>
      )}
      <p>{text}</p>
      {settlement && <p data-artisan-payout="">{settlement.payout}</p>}
      {accepted && session.mode === "live" && (
        <RefundNotice quoteId={accepted.id} viewer="artisan" identity={`${session.profileId}|${session.mutationContext.generation()}`} refreshedAt={session.refreshedAt} load={session.loadPaymentStatus} />
      )}
      {disputeLine && (
        <p data-artisan-dispute={dispute ?? undefined}>
          <Tag tone={disputeLine.tone}>{disputeLine.label}</Tag> {disputeLine.text}
        </p>
      )}
      {/* Follow-up link only (GET /api/payments/link): never a Checkout for the artisan, never a collect action. */}
      {awaiting && session.mode === "live" && (
        <PaymentLinkPanel key={`${session.profileId}|${i.id}`} interventionId={i.id} viewer="artisan" amountCents={null} />
      )}
      {session.mode === "demo" && (
        <DemoNote>En démonstration, le règlement est simulé par le rôle client.</DemoNote>
      )}
    </section>
  );
}

// ---- Quotes list ------------------------------------------------------------------------------
function Quotes({ session }: { session: Session }) {
  const { data, profileId } = session;
  const mine = data.interventions.filter((i) => i.artisan_id === profileId);
  const mineIds = new Set(mine.map((i) => i.id));
  const myQuotes = data.quotes
    .filter((q) => mineIds.has(q.intervention_id) || q.artisan_id === profileId)
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  const toWrite = artisanMissions(data.interventions, profileId).quotesToWrite;
  const groups: { key: string; label: string }[] = [
    { key: "sent", label: "Envoyés, en attente du client" },
    { key: "accepted", label: "Acceptés" },
    { key: "rejected", label: "Refusés" },
  ];
  const others = myQuotes.filter((q) => !groups.some((g) => g.key === q.status));
  const byIntervention = new Map(data.interventions.map((i) => [i.id, i]));
  // ART-07: in live the list comes only from GET /api/artisan/quotes (paged, beyond the cache).
  const live = session.mode !== "demo";
  if (!live && !myQuotes.length && !toWrite.length)
    return (
      <>
        <PageTitle title="Devis" subtitle="Vos devis, groupés par état, avec leur total TTC." />
        <section className="panel">
          <Empty
            icon="receipt"
            title="Aucun devis"
            action={
              <button type="button" className="button outline" onClick={() => session.go("missions")}>
                Voir les missions
              </button>
            }
          >
            Un devis se crée depuis une mission acceptée, au statut « Devis à établir ».
          </Empty>
        </section>
      </>
    );
  return (
    <>
      <PageTitle
        title="Devis"
        subtitle={
          live
            ? "Vos devis, du plus récent au plus ancien, avec leur total TTC."
            : "Vos devis, groupés par état, avec leur total TTC — sur les dossiers chargés."
        }
      />
      {toWrite.length > 0 && (
        <>
          <div className={styles.groupHead}>
            <h2>Devis à établir</h2>
            <span>
              {toWrite.length} mission{toWrite.length > 1 ? "s" : ""}
            </span>
          </div>
          <div className={styles.rows}>
            {toWrite.map((i) => (
              <MissionRow
                key={i.id}
                intervention={i}
                right={
                  <>
                    <strong>{shortId(i.id)}</strong>
                    <span>Établir le devis</span>
                  </>
                }
                onOpen={() => session.go("mission", i.id)}
              />
            ))}
          </div>
        </>
      )}
      {live && (
        <>
          <div className={styles.groupHead}>
            <h2>Mes devis</h2>
          </div>
          <ArtisanQuotes
            key={`quotes|${session.mutationContext.userId() ?? "-"}|${session.mutationContext.generation()}`}
            context={session.mutationContext}
            onOpenDossier={(id) => session.openIntervention(id)}
          />
        </>
      )}
      {!live && groups.map((g) => {
        const rows = myQuotes.filter((q) => q.status === g.key);
        const total = rows.reduce((n, q) => n + q.total_cents, 0);
        return (
          <div key={g.key}>
            <div className={styles.groupHead}>
              <h2>{g.label}</h2>
              <span>
                {rows.length} devis — total TTC <strong>{money(total)}</strong>
              </span>
            </div>
            {rows.length ? (
              <div className={styles.rows}>
                {rows.map((q) => (
                  <QuoteRow
                    key={q.id}
                    quote={q}
                    intervention={byIntervention.get(q.intervention_id)}
                    onOpen={() => session.openIntervention(q.intervention_id, q.id)}
                  />
                ))}
              </div>
            ) : (
              <p className={styles.sectionNote}>Aucun devis dans cet état.</p>
            )}
          </div>
        );
      })}
      {!live && others.length > 0 && (
        <>
          <div className={styles.groupHead}>
            <h2>Autres états</h2>
          </div>
          <div className={styles.rows}>
            {others.map((q) => (
              <QuoteRow
                key={q.id}
                quote={q}
                intervention={byIntervention.get(q.intervention_id)}
                onOpen={() => session.openIntervention(q.intervention_id, q.id)}
              />
            ))}
          </div>
        </>
      )}
    </>
  );
}
function QuoteRow({
  quote: q,
  intervention,
  onOpen,
}: {
  quote: Quote;
  intervention: Intervention | undefined;
  onOpen: () => void;
}) {
  const status = quoteStatus(q.status);
  return (
    <button type="button" className={styles.row} onClick={onOpen}>
      <span className={styles.rowIcon}>
        <Icon name="receipt" size={24} />
      </span>
      <span className={styles.rowBody}>
        <strong className={styles.rowTitle}>{quoteRef(q.id)}</strong>
        <span className={styles.rowMeta}>
          {intervention ? `${category(intervention.category).label} — ${shortId(intervention.id)}` : shortId(q.intervention_id)}
        </span>
        <span className={styles.rowTags}>
          <Tag tone={status.tone}>{status.label}</Tag>
        </span>
      </span>
      <span className={styles.rowRight}>
        <strong>{money(q.total_cents)}</strong>
        <span>{dateTime(q.created_at)}</span>
      </span>
      <Icon name="arrow" size={16} />
    </button>
  );
}

// ---- Messages ---------------------------------------------------------------------------------
function Messages({ session }: { session: Session }) {
  const mine = session.data.interventions
    .filter((i) => i.artisan_id === session.profileId)
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  const selected = session.param || session.selectedId;
  return (
    <>
      <PageTitle
        title="Messages"
        subtitle="Un fil par mission attribuée. Les offres non acceptées n’ouvrent pas de conversation."
      />
      {mine.length ? (
        <MessageCenter
          live={session.mode === "live"}
          key={selected}
          interventions={mine}
          messages={session.data.messages}
          role={session.role}
          profileId={session.profileId}
          selectedId={selected}
          busy={session.busy}
          onSubmit={(id, body, commandId) => session.sendMessage(id, body, commandId)}
          context={session.mutationContext}
          loadOperations={session.loadOperations}
        />
      ) : (
        <section className="panel">
          <Empty
            icon="message"
            title="Aucune conversation"
            action={
              <button type="button" className="button outline" onClick={() => session.go("missions")}>
                Voir les missions disponibles
              </button>
            }
          >
            Les échanges s’ouvrent une fois une mission acceptée.
          </Empty>
        </section>
      )}
    </>
  );
}

// ---- Documents (M14) --------------------------------------------------------------------------
function Documents({
  session,
  dossier,
  pending,
  onCommand,
}: {
  session: Session;
  dossier: ArtisanDossier | null;
  pending: boolean;
  onCommand: (body: ArtisanCommand) => Promise<boolean>;
}) {
  const [linking, setLinking] = useState<CredentialKind | null>(null);
  const mine = session.data.interventions.filter((i) => i.artisan_id === session.profileId);
  const personal = session.data.documents.filter((d) => !d.intervention_id);
  const today = localDate(new Date());
  const status = dossier?.artisan_profile?.application_status;
  // O1 : décision courante de chaque pièce, signalée par son panneau de revue (lecture serveur).
  const [decisions, setDecisions] = useState<Record<string, Decision | null>>({});
  const noteDecision = useCallback((credentialId: string, decision: Decision | null) => {
    setDecisions((prev) => (prev[credentialId] === decision ? prev : { ...prev, [credentialId]: decision }));
  }, []);
  const states = CREDENTIAL_KINDS.map((k) => ({
    ...k,
    state: credentialState(dossier?.credentials ?? [], k.kind, today),
  }));
  const summary = credentialSummary(states.map((s) => s.state));
  return (
    <>
      <PageTitle title="Mes documents" subtitle="Justificatifs obligatoires et pièces de vos dossiers." />
      <section aria-labelledby="documents-required">
        <div className={styles.credHead}>
          <div>
            <h2 id="documents-required">Documents obligatoires</h2>
            <p className={styles.sectionNote} style={{ margin: "4px 0 0" }}>
              Nécessaires pour exercer sur la plateforme. L’opérateur rend une décision sur chaque
              pièce (acceptée, modifications demandées ou refusée, avec son motif) ; une décision
              n’approuve pas à elle seule votre candidature.
            </p>
          </div>
          {!pending && dossier && (
            <div className={styles.credHeadStatus}>
              <span className={`${styles.credCount} ${summary.complete ? styles.credCountComplete : ""}`}>
                <Icon name="shield" size={20} />
                {summary.label}
              </span>
              {/* L’approbation porte sur le dossier ; une décision par pièce ne l’approuve pas à elle seule (ART-03). */}
              {status && (
                <Tag tone={APPLICATION_STATUS[status].tone}>
                  Candidature : {APPLICATION_STATUS[status].label.toLowerCase()}
                </Tag>
              )}
            </div>
          )}
        </div>
        {pending ? (
          <Loader label="Lecture de votre dossier…" />
        ) : !dossier ? (
          <Unavailable title="Justificatifs" state={session.capabilities.artisan} />
        ) : (
          <>
            {/* SYS-06: validity (expired / expiring soon) and versions (current / replaced) of the credentials. */}
            <CredentialValidityOverview credentials={dossier.credentials} today={today} audience="artisan" documentName={(id) => session.data.documents.find((d) => d.id === id)?.name ?? null} />
            <RetentionNotice audience="user" demo={session.mode === "demo"} />
            <div className={styles.credCards}>
              {states.map((s) => (
                <Fragment key={s.kind}>
                <CredentialCard
                  title={s.title}
                  description={s.description}
                  state={s.state}
                  document={session.data.documents.find((d) => d.id === s.state.credential?.document_id)}
                  busy={session.busy}
                  onLink={() => setLinking(s.kind)}
                  decision={s.state.credential && s.state.key === "pending" ? decisions[s.state.credential.id] ?? null : null}
                  review={
                    s.state.credential ? (
                      <>
                        <CredentialReviewPanel credentialId={s.state.credential.id} mode="artisan" context={session.mutationContext} demo={session.mode === "demo"} onCurrentDecision={noteDecision} />
                        <CredentialReminderPanel credentialId={s.state.credential.id} context={session.mutationContext} demo={session.mode === "demo"} />
                      </>
                    ) : undefined
                  }
                />
                {/* p3.5: the form opens right under the touched card. */}
                {linking === s.kind && (
                  <CredentialLinkForm
                    kind={linking}
                    title={s.title}
                    documents={personal}
                    demo={session.mode === "demo"}
                    busy={session.busy}
                    onCancel={() => setLinking(null)}
                    onSubmit={async (body) => {
                      const ok = await onCommand(body);
                      if (ok) setLinking(null);
                      return ok;
                    }}
                  />
                )}
                </Fragment>
              ))}
            </div>
          </>
        )}
      </section>
      <div className={styles.note}>
        <Icon name="shield" />
        <div>
          <strong>Pourquoi ces documents ?</strong>
          <p>
            Ils permettent à l’opérateur de vérifier votre immatriculation, votre assurance et vos
            compétences avant d’approuver votre candidature. Ils ne sont pas visibles des clients.
          </p>
        </div>
      </div>
      <DocumentManager
        live={session.mode === "live"}
        profileId={session.profileId}
        documents={session.data.documents}
        interventions={mine}
        demo={session.mode === "demo"}
        onRefresh={session.refresh}
      />
      {/* FIN-05: platform commission invoices addressed to this artisan (read-only, private PDFs). */}
      {/* Service invoices and credit notes issued in this artisan's name for his paid jobs (same
          read-only register and private PDFs as the client side: GET /api/invoices?basis=service). */}
      <CustomerInvoicesPanel filters={{ basis: "service" }} context={session.mutationContext} demo={session.mode === "demo"} title="Factures et avoirs de prestation émis en votre nom" />
      <CustomerInvoicesPanel filters={{ basis: "platform_commission" }} context={session.mutationContext} demo={session.mode === "demo"} title="Factures de commission de la plateforme" />
    </>
  );
}
function CredentialCard({
  title,
  description,
  state,
  document,
  busy,
  onLink,
  review,
  decision,
}: {
  title: string;
  description: string;
  state: CredentialState;
  document: StoredDocument | undefined;
  busy: boolean;
  onLink: () => void;
  /** ART-03: read-only decisions of this credential (history, current decision, reason). */
  review?: ReactNode;
  /** O1 : décision courante lue par le panneau de revue ; absente ⇒ pastille de transmission. */
  decision?: Decision | null;
}) {
  const iconClass = state.key === "pending" ? styles.credBlue : state.key === "expired" ? styles.credAmber : styles.credRed;
  const icon = state.key === "pending" ? "clock" : state.key === "expired" ? "refresh" : "warning";
  return (
    <section className={`panel ${styles.credCard}`} aria-label={title}>
      <span className={`${styles.credIcon} ${iconClass}`}>
        <Icon name={icon} size={26} />
      </span>
      <div className={styles.credBody}>
        <div className={styles.credTitle}>{title}</div>
        <p className={styles.credDesc}>{description}</p>
        {state.credential && (
          <p className={styles.credMeta}>
            {document ? document.name : "Document lié (nom indisponible dans vos données chargées)"}
            {" — transmis le "}
            {date(state.credential.created_at)}
          </p>
        )}
      </div>
      {/* M14 : colonne d’état à droite — pastille réelle et date d’expiration réelle, sinon dit sans date. */}
      <div className={styles.credStatus}>
        <Tag tone={decision ? DECISION_TONE[decision] : state.tone}>{decision ? DECISION_LABEL[decision] : state.label}</Tag>
        {credentialDateLabel(state) && <small>{credentialDateLabel(state)}</small>}
      </div>
      <div className={styles.credActions}>
        <button type="button" className="button outline" disabled={busy} onClick={onLink}>
          <Icon name="upload" size={17} />
          {state.credential ? "Remplacer le document" : "Ajouter le document"}
        </button>
      </div>
      {review && <div className={styles.credActions}>{review}</div>}
    </section>
  );
}
/** p3.5: the file and its expiry date first, sent then linked in one action; a document already in
 *  the private space stays possible as a second choice. */
export function CredentialLinkForm({
  kind: initialKind,
  title,
  documents,
  demo,
  busy,
  onCancel,
  onSubmit,
  upload = (file) => uploadDocument(file, null),
}: {
  kind: CredentialKind;
  title: string;
  documents: StoredDocument[];
  demo: boolean;
  busy: boolean;
  onCancel: () => void;
  onSubmit: (body: ArtisanCommand) => Promise<boolean>;
  /** Existing private upload (POST /api/documents, no dossier); replaced in tests. */
  upload?: (file: File) => Promise<{ id: string }>;
}) {
  const [source, setSource] = useState<"file" | "existing">("file");
  const [file, setFile] = useState<File | null>(null);
  /** File already stored whose link failed: a retry links it, never sends it twice. */
  const [stored, setStored] = useState<{ file: File; id: string } | null>(null);
  const [kind, setKind] = useState<CredentialKind>(initialKind);
  const [documentId, setDocumentId] = useState(documents[0]?.id ?? "");
  const [expires, setExpires] = useState("");
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.scrollIntoView({ block: "start" });
    heading.current?.focus({ preventScroll: true });
  }, []);
  const working = busy || sending;
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (working) return;
    setError("");
    if (source === "existing") {
      if (!documentId) return setError("Choisissez un document déjà déposé.");
      await onSubmit({ action: "link_credential", document_id: documentId, kind, expires_on: expires || null });
      return;
    }
    if (!file) return setError("Choisissez le fichier à envoyer.");
    setSending(true);
    try {
      const id = stored?.file === file ? stored.id : (await upload(file)).id;
      setStored({ file, id });
      const ok = await onSubmit({ action: "link_credential", document_id: id, kind: initialKind, expires_on: expires || null });
      if (!ok) setError("Le fichier est bien enregistré, mais il n’a pas encore été ajouté à votre dossier. Réessayez : il ne sera pas envoyé une seconde fois.");
    } catch (cause) {
      setError(cause instanceof Error && cause.message ? cause.message : "Le fichier n’a pas pu être envoyé. Réessayez.");
    } finally {
      setSending(false);
    }
  }
  return (
    <form className={`panel ${styles.linkForm}`} onSubmit={(e) => void submit(e)} aria-labelledby="link-credential" noValidate>
      <h2 id="link-credential" ref={heading} tabIndex={-1} style={{ marginBottom: 6 }}>
        {title}
      </h2>
      <p className={styles.sectionNote}>
        Le document reste privé : seul l’opérateur l’examine. Il remplace le précédent du même type.
      </p>
      {demo ? (
        <Unavailable title="Envoi de fichier désactivé" reason="Aucun fichier n’est envoyé dans la démonstration." />
      ) : (
        <>
          {source === "file" ? (
            <Field label="Fichier" hint="PDF ou photo (JPEG, PNG, WebP), 4 Mo au plus." error={error || undefined}>
              <input
                type="file"
                accept="application/pdf,image/jpeg,image/png,image/webp"
                disabled={working}
                onChange={(e) => {
                  setFile(e.target.files?.[0] ?? null);
                  setError("");
                }}
              />
            </Field>
          ) : (
            <>
              <Field label="Document déjà déposé" error={error || undefined}>
                <select value={documentId} onChange={(e) => setDocumentId(e.target.value)} disabled={working}>
                  {documents.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name} — {date(d.created_at)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Nature du document">
                <select value={kind} onChange={(e) => setKind(e.target.value as CredentialKind)} disabled={working}>
                  {(Object.keys(CREDENTIAL_KIND_LABEL) as CredentialKind[]).map((k) => (
                    <option key={k} value={k}>
                      {CREDENTIAL_KIND_LABEL[k]}
                    </option>
                  ))}
                </select>
              </Field>
            </>
          )}
          <Field label="Date d’expiration (facultative)" hint="Laissez vide si le document n’expire pas.">
            <input type="date" value={expires} onChange={(e) => setExpires(e.target.value)} disabled={working} />
          </Field>
        </>
      )}
      <div className={styles.formActions}>
        {!demo && (
          <button type="submit" className="button primary" disabled={working}>
            {working ? "Enregistrement…" : source === "file" ? "Envoyer le document" : "Utiliser ce document"}
          </button>
        )}
        {!demo && documents.length > 0 && (
          <button
            type="button"
            className="button outline"
            disabled={working}
            onClick={() => {
              setError("");
              setSource(source === "file" ? "existing" : "file");
            }}
          >
            {source === "file" ? "Choisir un document déjà déposé" : "Envoyer un nouveau fichier"}
          </button>
        )}
        <button type="button" className="text-button" disabled={working} onClick={onCancel}>
          {demo ? "Fermer" : "Annuler"}
        </button>
      </div>
    </form>
  );
}

// ---- Application (M65) -------------------------------------------------------------------------
function AvailabilityPanel({ session, dossier, pending, onCommand }: {
  session: Session;
  dossier: ArtisanDossier | null;
  pending: boolean;
  onCommand: (body: ArtisanCommand) => Promise<boolean>;
}) {
  const artisan = dossier?.artisan_profile;
  return (
    <section className={`panel ${styles.availabilityPanel}`} aria-labelledby="artisan-availability">
      <h2 id="artisan-availability" className={artisan && !pending ? "sr-only" : styles.availabilityTitle}>
        Disponibilité
      </h2>
      {pending ? (
        <Loader label="Lecture du dossier…" />
      ) : artisan ? (
        <AvailabilitySwitch
          compact
          available={artisan.available}
          busy={session.busy}
          onToggle={(next) => onCommand({ action: "set_availability", available: next })}
        />
      ) : (
        <Unavailable
          title="Disponibilité"
          reason={dossier ? "Enregistrez d’abord votre dossier de candidature." : undefined}
          state={dossier ? undefined : session.capabilities.artisan}
        />
      )}
    </section>
  );
}

function AvailabilitySwitch({
  available,
  busy,
  onToggle,
  compact = false,
}: {
  available: boolean;
  busy: boolean;
  onToggle: (next: boolean) => Promise<boolean>;
  compact?: boolean;
}) {
  return (
    <div className={styles.switchRow}>
      <span>
        {compact ? "Recevoir de nouvelles missions" : "Disponible pour de nouvelles missions"}
        {!compact && <small>Indique à l’opérateur et aux clients si vous acceptez de nouvelles demandes.</small>}
      </span>
      <button
        type="button"
        role="switch"
        aria-label="Disponible pour de nouvelles missions"
        aria-checked={available}
        className={styles.switchButton}
        disabled={busy}
        onClick={() => void onToggle(!available)}
      >
        <span className={styles.switchTrack} aria-hidden="true">
          <span className={styles.switchKnob} />
        </span>
        {available ? "Oui" : "Non"}
      </button>
    </div>
  );
}
function Application({
  session,
  dossier,
  pending,
  onCommand,
}: {
  session: Session;
  dossier: ArtisanDossier | null;
  pending: boolean;
  onCommand: (body: ArtisanCommand) => Promise<boolean>;
}) {
  const profile = dossier?.artisan_profile ?? null;
  const formKey = profile ? `${appKey(appValuesFrom(profile))}|${profile.application_status}` : "new";
  const today = localDate(new Date());
  const credentialStates = CREDENTIAL_KINDS.map((k) => ({
    ...k,
    state: credentialState(dossier?.credentials ?? [], k.kind, today),
  }));
  return (
    <>
      <PageTitle
        title="Dossier de candidature"
        subtitle="Les informations examinées par l’opérateur avant de vous confier des missions."
      />
      <p className={styles.sectionNote}>{feeNotice()} Un mandat SEPA est obligatoire avant d’accepter une mission.</p>
      {pending ? (
        <Loader label="Lecture de votre dossier…" />
      ) : !dossier ? (
        <Unavailable title="Dossier de candidature" state={session.capabilities.artisan} />
      ) : (
        <ApplicationForm
          key={formKey}
          session={session}
          profile={profile}
          credentialStates={credentialStates}
          blockers={dossier.application_blockers?.submission ?? null}
          onCommand={onCommand}
        />
      )}
    </>
  );
}
function ApplicationForm({
  session,
  profile,
  credentialStates,
  blockers,
  onCommand,
}: {
  session: Session;
  profile: ArtisanProfile | null;
  /** What the server would refuse at submission (GET /api/artisan application_blockers), if read. */
  blockers: string[] | null;
  credentialStates: { kind: CredentialKind; title: string; state: CredentialState }[];
  onCommand: (body: ArtisanCommand) => Promise<boolean>;
}) {
  const [values, setValues] = useState<AppValues>(() => appValuesFrom(profile));
  const [postal, setPostal] = useState("");
  const [postalError, setPostalError] = useState("");
  // ART-02: the codes of the zone are checked against the published coverage (informative only —
  // the code is kept and nothing is blocked): those added in this form, and the ones already
  // saved (bounded number of reads, recent answers reused).
  const [addedCodes, setAddedCodes] = useState<string[]>([]);
  const [touched, setTouched] = useState(false);
  const status: ArtisanApplicationStatus = profile?.application_status ?? "draft";
  const meta = APPLICATION_STATUS[status];
  const missing = [...missingItems(values), ...(session.mode === "live" ? missingCredentials(blockers, credentialStates) : [])];
  const dirty = appKey(values) !== appKey(appValuesFrom(profile));
  const busy = session.busy;
  // ADM-02: a definitive refusal keeps the status "changes_requested" but the server refuses any new
  // submission (409) until the operator reopens the application; the decisions notice reports it.
  const [refused, setRefused] = useState(false);
  const siretRefused = Boolean(values.siret) && !isValidSiret(values.siret) && values.siret !== (profile?.siret ?? "");
  const canSubmit = (status === "draft" || status === "changes_requested") && !refused;
  // Dossier edits are refused by the platform while work is active or completed but unpaid
  // (contract CL-BE-001): count them from the loaded dossiers to explain the rule up front.
  const mine = session.data.interventions.filter((i) => i.artisan_id === session.profileId);
  const activeJobs = mine.filter((i) =>
    ["assigned", "quoted", "accepted", "in_progress"].includes(i.status),
  ).length;
  const unpaidJobs = mine.filter((i) => i.status === "completed").length;
  const editBlocked = activeJobs + unpaidJobs > 0;
  const set = <K extends keyof AppValues>(key: K, value: AppValues[K]) =>
    setValues((v) => ({ ...v, [key]: value }));
  const saveBody = (): ArtisanCommand => ({
    action: "save_profile",
    company_name: values.company_name.trim(),
    siret: values.siret,
    legal_status: values.legal_status,
    employee_count: Number(values.employee_count),
    address: values.address.trim(),
    postal_codes: values.postal_codes,
    categories: values.categories,
  });
  function addPostal() {
    const code = postal.trim();
    if (!/^\d{5}$/.test(code)) {
      setPostalError("Saisissez un code postal à 5 chiffres.");
      return;
    }
    if (values.postal_codes.includes(code)) {
      setPostalError("Ce code postal est déjà dans vos zones.");
      return;
    }
    setPostalError("");
    set("postal_codes", [...values.postal_codes, code]);
    setAddedCodes((codes) => (codes.includes(code) ? codes : [...codes, code]));
    setPostal("");
  }
  async function saveDraft() {
    setTouched(true);
    if (employeeError(values.employee_count)) return false; // E05: refused here, in French, no POST
    if (siretRefused) return false; // p3.3: a wrong number is never recorded (one already recorded may stay)
    return onCommand(saveBody());
  }
  async function submitApplication() {
    setTouched(true);
    if (missing.length) return;
    let ok = true;
    if (dirty || !profile) ok = await onCommand(saveBody());
    if (ok) await onCommand({ action: "submit_application" });
  }
  const sections = applicationSteps({
    personalDone: Boolean(session.profile?.full_name) || session.mode === "demo",
    companyName: values.company_name,
    siret: values.siret,
    legalStatus: values.legal_status,
    address: values.address,
    postalCodes: values.postal_codes,
    categories: values.categories,
    credentialsComplete: credentialStates.every((c) => c.state.key !== "missing"),
    hasProfile: Boolean(profile),
  });
  return (
    <form
      // A draft may be incomplete: the missing items are listed, and only the submission needs them.
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void saveDraft();
      }}
      aria-describedby="application-status"
    >
      <div className={styles.appStatus} id="application-status">
        <Tag tone={refused ? "red" : meta.tone}>{refused ? "Refusée" : meta.label}</Tag>
        <p>
          {refused ? "Votre candidature a été refusée par l’opérateur. Le motif figure ci-dessous ; elle ne peut être soumise à nouveau que si l’opérateur la rouvre." : meta.text}
          {profile?.submitted_at && status !== "draft" ? ` Soumise le ${dateTime(profile.submitted_at)}.` : ""}
        </p>
      </div>
      {/* ADM-02: reasons of the administration's decisions on this application (own account only). */}
      <ApplicationDecisionsNotice demo={session.mode !== "live"} refreshKey={`${status}|${profile?.updated_at ?? ""}`} onRefusedChange={setRefused} />
      {editBlocked && (
        <div className="alert warning" role="note">
          <Icon name="info" />
          <span>
            Dossier professionnel verrouillé tant que des missions restent à terminer ou à régler
            ({activeJobs} en cours, {unpaidJobs} terminée{unpaidJobs > 1 ? "s" : ""} sans règlement).
            Terminez-les et attendez leur règlement, ou obtenez leur annulation ou réaffectation,
            avant de modifier société, zone ou compétences. Votre disponibilité immédiate et vos
            coordonnées restent modifiables à tout moment ; votre approbation n’est pas retirée.
          </span>
        </div>
      )}
      {/* M65 : barre d’étapes avec connecteurs ; sous 760 px les libellés passent en lecteur d’écran et le résumé reste visible. */}
      <ol className={styles.appSteps} aria-label="Sections du dossier">
        {sections.map((s) => (
          <li key={s.n} className={s.done ? styles.stepDone : undefined}>
            <span aria-hidden="true">{s.done ? <Icon name="check" size={14} /> : s.n}</span>
            <span className={styles.stepLabel}>
              {s.label}
              <small>{s.done ? "Renseignée" : "À compléter"}</small>
            </span>
          </li>
        ))}
      </ol>
      <p className={styles.stepsSummary} role="status">{stepsSummary(sections)}</p>

      <div className={styles.appColumns}>
      <div className={styles.appColumn}>
      <section className={`panel ${styles.sectionCard}`} aria-labelledby="app-s1">
        <div className={styles.sectionTitle}>
          <span className={styles.sectionNum} aria-hidden="true">1</span>
          <h2 id="app-s1">Informations personnelles</h2>
        </div>
        <div className={styles.readonlyRow}>
          <span>Nom complet</span>
          <strong>{session.displayName}</strong>
        </div>
        <div className={styles.readonlyRow}>
          <span>Téléphone</span>
          <strong>{session.profile?.phone || "Non renseigné"}</strong>
        </div>
        <button type="button" className={styles.inlineLink} onClick={() => session.go("profile")}>
          Modifier ces informations dans le profil
          <Icon name="arrow" size={15} />
        </button>
      </section>

      <section className={`panel ${styles.sectionCard}`} aria-labelledby="app-s2">
        <div className={styles.sectionTitle}>
          <span className={styles.sectionNum} aria-hidden="true">2</span>
          <h2 id="app-s2">Informations société</h2>
        </div>
        <div className="form-columns">
          <Field
            label="Nom de la société (obligatoire)"
            error={touched && values.company_name.trim().length < 2 ? "Indiquez le nom de votre société." : undefined}
          >
            <input
              required
              minLength={2}
              maxLength={120}
              autoComplete="organization"
              value={values.company_name}
              onChange={(e) => set("company_name", e.target.value)}
            />
          </Field>
          <Field
            label="SIRET (obligatoire)"
            hint="14 chiffres ; les espaces sont retirés automatiquement."
            error={
              touched && !/^\d{14}$/.test(values.siret)
                ? "Le SIRET doit comporter exactement 14 chiffres."
                : values.siret.length === 14 && !isValidSiret(values.siret)
                  ? SIRET_INVALID_MESSAGE
                  : undefined
            }
          >
            <input
              required
              inputMode="numeric"
              value={values.siret}
              onChange={(e) => set("siret", e.target.value.replace(/\D/g, "").slice(0, 14))}
            />
          </Field>
        </div>
        <div className="form-columns">
          <Field
            label="Statut juridique (obligatoire)"
            error={touched && !values.legal_status ? "Choisissez un statut juridique." : undefined}
          >
            <select required value={values.legal_status} onChange={(e) => set("legal_status", e.target.value)}>
              <option value="">Sélectionnez…</option>
              {LEGAL_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Effectif (vous compris)" error={touched ? employeeError(values.employee_count) : undefined}>
            <input
              required
              type="number"
              min="1"
              max={EMPLOYEE_MAX}
              step="1"
              value={values.employee_count}
              onChange={(e) => set("employee_count", e.target.value)}
            />
          </Field>
        </div>
        <Field
          label="Adresse du siège (obligatoire)"
          error={touched && values.address.trim().length < 5 ? "Indiquez l’adresse complète du siège." : undefined}
        >
          <input
            required
            minLength={5}
            maxLength={250}
            autoComplete="street-address"
            value={values.address}
            onChange={(e) => set("address", e.target.value)}
          />
        </Field>
      </section>

      <section className={`panel ${styles.sectionCard}`} aria-labelledby="app-s3">
        <div className={styles.sectionTitle}>
          <span className={styles.sectionNum} aria-hidden="true">3</span>
          <h2 id="app-s3">Pièces justificatives</h2>
        </div>
        {credentialStates.map((c) => (
          <div key={c.kind} className={styles.readonlyRow}>
            <span>{c.title}</span>
            <Tag tone={c.state.tone}>{c.state.label}</Tag>
          </div>
        ))}
        <p className={styles.sectionNote} style={{ marginTop: 10 }}>
          Ces trois pièces, en cours de validité, sont nécessaires pour envoyer votre candidature.
          Elles s’ajoutent depuis vos documents ; l’opérateur les examine.
        </p>
        <button type="button" className={styles.inlineLink} onClick={() => session.go("documents")}>
          Gérer mes documents
          <Icon name="arrow" size={15} />
        </button>
      </section>

      </div>
      <div className={styles.appColumn}>
      <section className={`panel ${styles.sectionCard}`} aria-labelledby="app-s4">
        <div className={styles.sectionTitle}>
          <span className={styles.sectionNum} aria-hidden="true">4</span>
          <h2 id="app-s4">Zones d’intervention et compétences</h2>
        </div>
        <div className={styles.chipInput}>
          <Field label="Ajouter un code postal" hint="5 chiffres, puis Ajouter." error={postalError}>
            <input
              inputMode="numeric"
              pattern="[0-9]{5}"
              maxLength={5}
              value={postal}
              onChange={(e) => setPostal(e.target.value.replace(/\D/g, "").slice(0, 5))}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addPostal();
                }
              }}
            />
          </Field>
          <button type="button" className="button outline" onClick={addPostal}>
            <Icon name="plus" size={17} />
            Ajouter
          </button>
        </div>
        {session.mode !== "demo" &&
          codesToCheck(values.postal_codes, addedCodes).map((code) => (
            <CoverageNotice key={code} postalCode={code} message={artisanNotCoveredNotice} cached />
          ))}
        {values.postal_codes.length ? (
          <ul className={styles.chips} aria-label="Codes postaux couverts" style={{ listStyle: "none", padding: 0 }}>
            {values.postal_codes.map((code) => (
              <li key={code} className={styles.chip}>
                {code}
                <button
                  type="button"
                  className={styles.chipRemove}
                  aria-label={`Retirer le code postal ${code}`}
                  onClick={() => set("postal_codes", values.postal_codes.filter((c) => c !== code))}
                >
                  <Icon name="close" size={15} />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className={styles.sectionNote}>
            {touched ? "Ajoutez au moins un code postal." : "Aucune zone renseignée pour le moment."}
          </p>
        )}
        <fieldset style={{ border: 0, padding: 0, margin: "8px 0 0" }}>
          <legend className={styles.sectionNote} style={{ fontWeight: 600, color: "#102a43" }}>
            Compétences proposées
          </legend>
          <div className={styles.checkGrid}>
            {CATEGORIES.map((c) => (
              <label key={c.id} className="checkbox-field">
                <input
                  type="checkbox"
                  checked={values.categories.includes(c.id)}
                  onChange={(e) =>
                    set(
                      "categories",
                      e.target.checked
                        ? [...values.categories, c.id]
                        : values.categories.filter((x) => x !== c.id),
                    )
                  }
                />
                {c.label}
              </label>
            ))}
          </div>
          {touched && !values.categories.length && (
            <p className="inline-validation" role="alert">
              Cochez au moins une compétence.
            </p>
          )}
        </fieldset>
      </section>

      <section className={`panel ${styles.sectionCard}`} aria-labelledby="app-s5">
        <div className={styles.sectionTitle}>
          <span className={styles.sectionNum} aria-hidden="true">5</span>
          <h2 id="app-s5">Disponibilité</h2>
        </div>
        {profile ? (
          <AvailabilitySwitch
            available={profile.available}
            busy={busy}
            onToggle={(next) => onCommand({ action: "set_availability", available: next })}
          />
        ) : (
          <p className={styles.sectionNote}>
            La disponibilité se règle une fois le brouillon enregistré.
          </p>
        )}
      </section>

      <section className={`panel ${styles.sectionCard}`} aria-label="Enregistrement et soumission">
        {status === "approved" && dirty && (
          <div className="alert warning" role="status">
            <Icon name="warning" />
            <span>
              Votre candidature est approuvée : enregistrer ces modifications la repasse en
              brouillon et nécessitera un nouvel examen par l’opérateur.
            </span>
          </div>
        )}
        <div className={styles.formActions}>
          {status === "approved" ? (
            <ConfirmAction
              label="Enregistrer le brouillon"
              message="Enregistrer ces modifications repasse votre dossier en brouillon : vous ne pourrez plus accepter de missions tant que l’opérateur ne l’a pas réexaminé. Continuer ?"
              confirmLabel="Enregistrer et repasser en brouillon"
              className="button outline"
              busy={busy}
              onConfirm={saveDraft}
            />
          ) : (
            <button type="submit" className="button outline" disabled={busy}>
              {busy ? "Enregistrement…" : "Enregistrer le brouillon"}
            </button>
          )}
          <button
            type="button"
            className="button primary"
            disabled={busy || missing.length > 0 || !canSubmit}
            onClick={() => void submitApplication()}
          >
            {busy ? "Envoi…" : "Soumettre ma candidature"}
          </button>
        </div>
        {!canSubmit ? (
          <p className={styles.sectionNote} style={{ marginTop: 10 }}>
            {status === "submitted"
              ? "Candidature déjà soumise : l’opérateur l’examine."
              : status === "approved"
                ? "Candidature déjà approuvée. Une modification enregistrée la repassera en brouillon."
                : refused
                  ? "Candidature refusée par l’exploitant : elle ne peut pas être soumise à nouveau tant qu’il ne l’a pas rouverte."
                  : "Dossier suspendu : la soumission n’est pas possible."}
          </p>
        ) : missing.length ? (
          <>
            <p className={styles.sectionNote} style={{ marginTop: 10 }}>
              Pour soumettre, complétez :
            </p>
            <ul className={styles.missing}>
              {missing.map((m) => (
                <li key={m}>{m}</li>
              ))}
            </ul>
          </>
        ) : (
          <p className={styles.sectionNote} style={{ marginTop: 10 }}>
            Dossier complet. {dirty ? "Vos modifications seront enregistrées puis soumises." : "Vous pouvez soumettre."}
          </p>
        )}
        {session.mode === "demo" && (
          <DemoNote>Dossier de démonstration : aucune vérification réelle n’est effectuée.</DemoNote>
        )}
      </section>
      </div>
      </div>
    </form>
  );
}

// ---- Profile (M36) and performance ------------------------------------------------------------
function PerfTile({
  icon,
  tone,
  label,
  value,
  note,
}: {
  icon: string;
  tone: string;
  label: string;
  value: ReactNode;
  note: string;
}) {
  return (
    <div className={styles.perfTile}>
      <div className={styles.perfTileTop}>
        <span className={`${styles.perfIcon} ${tone}`}>
          <Icon name={icon} />
        </span>
        <strong>{value}</strong>
      </div>
      <span>{label}</span>
      <small>{note}</small>
    </div>
  );
}
const PERF_TONE = { amber: "amberIcon", green: "greenIcon", blue: "blueIcon" } as const;
function PerfGrid({ perf, since }: { perf: Performance; since: string | null }) {
  // Six tuiles M36 ; les indicateurs sans source restent explicitement indisponibles.
  return (
    <>
      <div className={styles.perfGrid}>
        {perfTiles(perf, since).map((t) =>
          t.kind === "unavailable" ? (
            <div key={t.id} className={styles.perfTile}>
              <Unavailable title={t.label} reason={t.reason} blocker={t.blocker} />
            </div>
          ) : (
            <PerfTile
              key={t.id}
              icon={t.icon}
              tone={styles[PERF_TONE[t.tone]]}
              label={t.label}
              value={t.value}
              note={t.note}
            />
          ),
        )}
      </div>
      <details className={styles.basis}>
        <summary>Base de calcul</summary>
        <div className={styles.basisBody}>
          <p>Période : {perf.period}. Calculs réalisés sur vos dossiers chargés, sans extrapolation.</p>
          <p>{perf.basis}</p>
          <ul className={styles.formulaList}>
            <li>Note moyenne : moyenne des notes (1 à 5) des avis déposés sur vos interventions, arrondie au dixième.</li>
            <li>CA du mois : somme TTC des règlements au statut « payé » dont la date de paiement est dans le mois en cours.</li>
            <li>Interventions réalisées : dossiers au statut « réglée ».</li>
            <li>Ancienneté : écart entre la date de création de votre compte et aujourd’hui.</li>
            <li>Taux de satisfaction et ponctualité : aucune source de données ; non calculés.</li>
          </ul>
          <p>
            Aucune évolution par rapport au mois précédent n’est affichée : cet historique n’est pas
            chargé dans votre espace.
          </p>
        </div>
      </details>
    </>
  );
}
/** E75: number of simultaneous missions, a choice between 3 and 4 only, shown when the server
 *  exposes the contract (capacity_version). Backward-compatible display: null (former « unlimited »)
 *  or any other stored value reads as 3 until the artisan saves a choice. The POST always sends 3
 *  or 4 with expected_version; a refusal (409) re-reads the profile and keeps the choice. */
const CAPACITY_CHOICES = [3, 4] as const;
type CapacityChoice = (typeof CAPACITY_CHOICES)[number];
const capacityChoice = (stored: number | null | undefined): CapacityChoice => (stored === 4 ? 4 : 3);
function CapacityPreference({ artisan, onCommand, onReload, reloading }: { artisan: ArtisanProfile; onCommand: (body: ArtisanCommand) => Promise<boolean>; onReload: () => void; reloading: boolean }) {
  const [value, setValue] = useState<CapacityChoice>(() => capacityChoice(artisan.capacity_limit));
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false); // synchronous: two submissions in one loop send one command
  const stored = artisan.capacity_limit;
  const recorded = stored === 3 || stored === 4;
  const save = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (lock.current || reloading) return;
    if (value !== 3 && value !== 4) {
      setMessage({ tone: "error", text: "Choisissez 3 ou 4 missions simultanées." });
      return;
    }
    lock.current = true;
    setBusy(true);
    setMessage(null);
    try {
      const ok = await onCommand({ action: "set_capacity_limit", capacity_limit: value, expected_version: artisan.capacity_version ?? 0 });
      if (ok) setMessage({ tone: "ok", text: "Préférence enregistrée." });
      else {
        onReload(); // re-read requested; the choice stays for an explicit resend
        setMessage({ tone: "error", text: "La préférence n’a pas été enregistrée : relecture demandée, votre saisie est conservée." });
      }
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  return (
    <section className="panel" aria-labelledby="capacity-preference">
      <h2 id="capacity-preference">Missions simultanées (préférence)</h2>
      <p className="form-note">
        Préférence personnelle enregistrée sur votre profil. Elle ne filtre pas les offres à ce stade.
        Valeur actuelle : {capacityChoice(stored)} missions simultanées{recorded ? "" : " (valeur par défaut, aucun choix enregistré)"}.
      </p>
      <form onSubmit={(e) => void save(e)} noValidate>
        <fieldset disabled={busy || reloading} style={{ border: 0, padding: 0, margin: 0 }}>
          <legend>Nombre de missions simultanées</legend>
          {CAPACITY_CHOICES.map((n) => (
            <label key={n} style={{ display: "flex", alignItems: "center", gap: 8, minHeight: 44 }}>
              <input type="radio" name="capacity-choice" value={n} checked={value === n} onChange={() => setValue(n)} />
              {n} missions simultanées
            </label>
          ))}
        </fieldset>
        {message && <p className={message.tone === "ok" ? "form-note" : "field-error"} role={message.tone === "ok" ? "status" : "alert"}>{message.text}</p>}
        <button type="submit" className="button outline" disabled={busy || reloading}>{busy ? "Enregistrement…" : reloading ? "Relecture…" : "Enregistrer la préférence"}</button>
      </form>
    </section>
  );
}
function Profile({
  session,
  dossier,
  pending,
  onCommand,
  onReload,
  availability,
}: {
  session: Session;
  dossier: ArtisanDossier | null;
  pending: boolean;
  onCommand: (body: ArtisanCommand) => Promise<boolean>;
  onReload?: () => void;
  availability: ReactNode;
}) {
  const [editing, setEditing] = useState(false);
  const { data, profileId } = session;
  const now = new Date();
  const perf = artisanPerformance(data.interventions, data.quotes, data.payments, data.reviews, profileId, now);
  const livePerf = useArtisanPerformance(session);
  const artisan = dossier?.artisan_profile ?? null;
  const verified = session.profile?.artisan_approved === true;
  const today = localDate(now);
  const transmitted = CREDENTIAL_KINDS.filter(
    (k) => credentialState(dossier?.credentials ?? [], k.kind, today).key !== "missing",
  ).length;
  const since = seniority(session.profile?.created_at, now);
  return (
    <>
      <PageTitle title="Profil artisan" />
      {session.mode==="live" && <ArtisanDues role="artisan" context={session.mutationContext} onOpen={id=>session.openIntervention(id)} />}
      {artisan && typeof artisan.capacity_version === "number" && session.mode === "live" && onReload && (
        <CapacityPreference artisan={artisan} onCommand={onCommand} onReload={onReload} reloading={pending} />
      )}
      <div className={styles.profileHead}>
        <span className={styles.avatar} aria-hidden="true">
          {initials(session.displayName)}
        </span>
        <div>
          <h2 className={styles.profileName}>{artisan?.company_name || session.displayName}</h2>
          {artisan?.company_name && <p className={styles.profileSub}>{session.displayName}</p>}
          <div className={styles.profileLine}>
            {livePerf.phase !== "demo" ? (
              <LiveRatingLine perf={livePerf} />
            ) : perf.rating ? (
              <span>
                <Icon name="star" size={16} /> {fmtRating(perf.rating.average)} / 5 ({perf.rating.count} avis)
              </span>
            ) : (
              <span>Aucun avis pour le moment</span>
            )}
            {verified ? (
              <Tag tone="green">Artisan vérifié</Tag>
            ) : artisan ? (
              <Tag tone={APPLICATION_STATUS[artisan.application_status].tone}>
                Candidature : {APPLICATION_STATUS[artisan.application_status].label.toLowerCase()}
              </Tag>
            ) : null}
          </div>
        </div>
      </div>
      <section className={`panel ${styles.docCard}`} aria-labelledby="profile-docs">
        <span className={`${styles.perfIcon} ${styles.blueIcon}`}>
          <Icon name="shield" />
        </span>
        <div>
          <h2 id="profile-docs">Documents et assurances</h2>
          <p role="status">
            {pending
              ? "Lecture du dossier…"
              : dossier
                ? "Justificatifs transmis, examinés par l’opérateur."
                : "Dossier indisponible pour le moment."}
          </p>
          <button type="button" className={styles.inlineLink} onClick={() => session.go("documents")}>
            Voir les documents
            <Icon name="arrow" size={15} />
          </button>
        </div>
        {!pending && dossier && <span className={styles.docCount}>{transmitted}/3</span>}
      </section>
      <div className={styles.sectionHead} style={{ marginTop: 8 }}>
        <h2>Performance</h2>
      </div>
      {livePerf.phase === "demo" ? (
        <PerfGrid perf={perf} since={since} />
      ) : (
        <LivePerformanceGrid perf={livePerf} since={since} punctuality={<PunctualityTile source={session} />} />
      )}
      <div className={styles.profileActions}>
        <button
          type="button"
          className={`button primary ${styles.block}`}
          aria-expanded={editing}
          aria-controls="profile-form"
          onClick={() => setEditing((v) => !v)}
        >
          <Icon name="edit" size={18} />
          {editing ? "Fermer le formulaire" : "Modifier le profil"}
        </button>
        <button type="button" className={`button outline ${styles.block}`} onClick={() => session.go("performance")}>
          <Icon name="chart" size={18} />
          Voir les statistiques détaillées
        </button>
        {editing && (
          <div id="profile-form">
            <ProfileForm
              name={session.displayName}
              phone={session.profile?.phone || ""}
              role={session.role}
              demo={session.mode === "demo"}
              busy={session.busy}
              onSubmit={async (values) => {
                const ok = await session.updateProfile(values);
                if (ok) setEditing(false);
              }}
            />
          </div>
        )}
        <button
          type="button"
          className={`button outline ${styles.block}`}
          disabled={session.busy}
          onClick={() => void session.connectStripe()}
        >
          <Icon name="euro" size={18} />
          Configurer mes règlements Stripe
        </button>
        <PayoutAccountStatus demo={session.mode !== "live"} className={styles.sectionNote} />
      </div>
      {availability}
      <section className={`panel ${styles.accountLinks}`} aria-label="Mon compte">
        {secondaryNav(session).map((item) => (
          <button key={item.view} type="button" className={styles.accountLink} onClick={() => session.go(item.view)}>
            <Icon name={item.icon} size={18} />
            {item.label}
            <Icon name="arrow" size={16} />
          </button>
        ))}
      </section>
      <InstallPanel />
      <AccountSessionsPanel key={`sessions:${session.mode}:${session.mutationContext.userId() ?? "anon"}:${session.mutationContext.generation()}`} demo={session.mode === "demo"} context={session.mutationContext} />
      <AccountDataPanel
        key={`${session.mode}:${session.mutationContext.userId() ?? "anon"}:${session.mutationContext.generation()}`}
        demo={session.mode === "demo"}
        context={session.mutationContext}
        onOpenTicket={(id) => session.go("support", id)}
        erasureRequests
      />
      <SubscriptionsPanel
        key={`subscriptions:${session.mode}:${session.mutationContext.userId() ?? "anon"}:${session.mutationContext.generation()}`}
        role="artisan"
        demo={session.mode === "demo"}
        context={session.mutationContext}
      />
      <div className={styles.profileActions}>
        <button
          type="button"
          className={`button outline ${styles.block}`}
          disabled={session.busy}
          onClick={() => void session.logout()}
        >
          <Icon name="logout" size={18} />
          Se déconnecter
        </button>
      </div>
      {session.mode === "demo" && (
        <DemoNote>Profil de démonstration : notes, montants et dossier sont des exemples.</DemoNote>
      )}
    </>
  );
}
function PerformanceView({ session }: { session: Session }) {
  const { data, profileId } = session;
  const now = new Date();
  const perf = artisanPerformance(data.interventions, data.quotes, data.payments, data.reviews, profileId, now);
  const livePerf = useArtisanPerformance(session);
  const since = seniority(session.profile?.created_at, now);
  const mineIds = new Set(data.interventions.filter((i) => i.artisan_id === profileId).map((i) => i.id));
  const quoteById = new Map(data.quotes.map((q) => [q.id, q]));
  const monthStart = new Date(monthPeriods(now).current_start);
  const paidThisMonth = data.payments
    .filter((p) => {
      const q = quoteById.get(p.quote_id);
      if (p.status !== "paid" || !p.paid_at || !q || !mineIds.has(q.intervention_id)) return false;
      const paid = new Date(p.paid_at);
      return paid >= monthStart && paid <= now;
    })
    .sort((a, b) => Date.parse(b.paid_at || "") - Date.parse(a.paid_at || ""));
  const byIntervention = new Map(data.interventions.map((i) => [i.id, i]));
  return (
    <>
      <PageTitle
        back={{ label: "Profil", onClick: () => session.go("profile") }}
        title="Performance"
        subtitle={
          livePerf.phase === "demo"
            ? `Période : ${perf.period} — sur vos dossiers chargés.`
            : livePerformanceSubtitle(livePerf)
        }
      />
      {livePerf.phase !== "demo" ? (
        <LivePerformanceGrid perf={livePerf} since={since} punctuality={<PunctualityTile source={session} />} />
      ) : (
        <PerfGrid perf={perf} since={since} />
      )}
      {/* ART-10: revenue by period and source, completed interventions and punctuality (server). */}
      {livePerf.phase !== "demo" && <PeriodPerformancePanel source={session} />}
      {/* FIN-06: payouts of the artisan's own settlement account, as reported by the provider. */}
      {session.mode === "live" && <ArtisanPayoutsPanel identity={`${session.profileId}|${session.mutationContext.generation()}`} />}
      {/* Detailed list from the loaded dossiers only: a distinct panel, never the server totals. */}
      <section className="panel" aria-labelledby="perf-paid" data-perf-loaded-payments="">
        <h2 id="perf-paid" style={{ fontSize: 17, marginBottom: 8 }}>
          {livePerf.phase === "demo" ? "Règlements confirmés ce mois-ci" : "Règlements sur les dossiers chargés"}
        </h2>
        {livePerf.phase !== "demo" && (
          <p className={styles.sectionNote}>
            Détail des règlements de ce mois-ci présents dans vos dossiers chargés ; les totaux
            ci-dessus portent sur l’ensemble de vos dossiers.
          </p>
        )}
        {paidThisMonth.length ? (
          <div className={styles.paidList}>
            {paidThisMonth.map((p) => {
              const q = quoteById.get(p.quote_id);
              const i = q ? byIntervention.get(q.intervention_id) : undefined;
              return (
                <div key={p.id} className={styles.paidRow}>
                  <div>
                    {i ? category(i.category).label : "Intervention"}
                    <span>
                      {i ? shortId(i.id) : ""}
                      {q ? ` — ${quoteRef(q.id)}` : ""}
                      {p.paid_at ? ` — réglé le ${date(p.paid_at)}` : ""}
                    </span>
                  </div>
                  <strong>{money(p.total_cents)}</strong>
                </div>
              );
            })}
          </div>
        ) : (
          <p>
            {livePerf.phase === "demo"
              ? "Aucun règlement confirmé ce mois-ci sur vos dossiers chargés."
              : "Aucun règlement confirmé parmi les dossiers chargés ce mois-ci."}
          </p>
        )}
      </section>
      {session.mode === "demo" && (
        <DemoNote>Indicateurs calculés sur les données de démonstration.</DemoNote>
      )}
    </>
  );
}

// ---- Planning (ADV-PLANNING-NOTIFICATIONS-001) --------------------------------------------------
function PlanningView({ session, dossier }: { session: Session; dossier: ArtisanDossier | null }) {
  const state = session.capabilities.planning;
  const authority = planningAuthority(
    session.mode,
    session.profile?.artisan_approved,
    dossier?.artisan_profile?.application_status,
  );
  return (
    <>
      <PageTitle
        title="Planning"
        subtitle="Vos disponibilités hebdomadaires et vos rendez-vous, heure de Martinique."
      />
      {state === "unavailable" ? (
        <FeatureUnavailable session={session} featureKey="planning" title="Planning momentanément indisponible" />
      ) : (
      <ArtisanPlanning
        state={state}
        unavailableMessage={state === "available" ? "" : CONTRACT_MESSAGES[state]}
        scope={leafScope(session.profileId, session.role, authority)}
        client={session.features.planning}
        demo={session.mode === "demo" ? demoPlanning(demoPlanningRange(new Date(), PLANNING_TIME_ZONE)) : undefined}
        timeZone={PLANNING_TIME_ZONE}
        onNavigate={(view, param) => {
          if (view === "intervention" && param) session.go("mission", param);
        }}
      />
      )}
    </>
  );
}

// ---- Help --------------------------------------------------------------------------------------
function HelpView({ session }: { session: Session }) {
  return (
    <>
      <PageTitle title="Aide" subtitle="Fonctionnement de votre espace artisan." />
      <section className={`panel ${styles.helpList}`}>
        <details>
          <summary>Comment une mission m’est-elle confiée ?</summary>
          <p>
            Les demandes sans artisan apparaissent dans « Missions disponibles », anonymisées. En
            acceptant, le dossier vous est attribué : l’adresse complète et les participants deviennent
            visibles. Une mission déjà attribuée à un autre artisan ne peut plus être acceptée.
          </p>
        </details>
        <details>
          <summary>Quand établir le devis ?</summary>
          <p>
            Dès que la mission est au statut « Devis à établir ». Le client accepte ou refuse la version
            affichée ; l’intervention démarre après acceptation. Le règlement porte sur le devis accepté,
            pas sur l’estimation initiale.
          </p>
        </details>
        <details>
          <summary>Comment suis-je réglé ?</summary>
          <p>
            Le client règle le devis accepté via Stripe une fois l’intervention terminée. Cet espace relit
            l’état confirmé par la plateforme. Le versement vers votre compte nécessite la configuration
            Stripe Connect depuis votre profil.
          </p>
        </details>
        <details>
          <summary>À quoi servent les justificatifs ?</summary>
          <p>
            L’opérateur vérifie Kbis, assurance et qualification avant d’approuver votre candidature.
            Une pièce transmise n’est pas validée automatiquement.
          </p>
        </details>
      </section>
      <section className="panel">
        <h2 style={{ fontSize: 17, marginBottom: 8 }}>Contacter quelqu’un</h2>
        <p>Pour une intervention, utilisez la conversation du dossier : le client la voit.</p>
        <div className={styles.formActions}>
          <button type="button" className="button outline" onClick={() => session.go("messages")}>
            <Icon name="message" size={17} />
            Ouvrir mes messages
          </button>
        </div>
        <h3 style={{ fontSize: 15, margin: "18px 0 6px" }}>Contacter l’équipe de la plateforme</h3>
        <p>
          Pour une question sur votre dossier de candidature, un règlement ou le fonctionnement de
          l’espace, ouvrez une demande d’assistance : les réponses apparaissent ici et aucun délai n’est garanti.
        </p>
        <div className={styles.formActions}>
          <button type="button" className="button outline" onClick={() => session.go("support")}>
            <Icon name="shield" size={17} />
            Ouvrir l’assistance
          </button>
        </div>
      </section>
    </>
  );
}
