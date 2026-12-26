"use client";
// Point d’ancrage commun des notifications (ADV-PLANNING-NOTIFICATIONS-001) pour les quatre coques :
// cloche d’en-tête et vue « notifications ». Tout vient de la session (état de capacité, compteur
// serveur, client injecté, démo isolée) ; rien n’est recalculé ni simulé ici.
import { NotificationBell } from "../features/notifications/notification-bell";
import { teamLink } from "../app/session";
import { NotificationCenter } from "../features/notifications/notification-center";
import { CONTRACT_MESSAGES } from "../app/api";
import { FeatureUnavailable } from "./feature-unavailable";
import { PageTitle } from "../app/ui";
import type { Session } from "../app/session-types";
import { demoNotificationPage, demoPreferences } from "../../lib/features/notifications/demo";
import { leafScope } from "./anchors";

export function HeaderBell({ session }: { session: Session }) {
  return (
    <NotificationBell
      state={session.capabilities.notifications}
      unreadCount={session.unreadNotifications}
      onOpen={() => session.go("notifications")}
    />
  );
}

export function NotificationsPage({
  session,
  organizationId,
  siteId,
  withTitle = true,
}: {
  session: Session;
  organizationId?: string;
  siteId?: string;
  /** Les coques qui affichent déjà le titre de vue dans leur en-tête passent false. */
  withTitle?: boolean;
}) {
  const state = session.capabilities.notifications;
  const role = session.role;
  if (!role) return null;
  return (
    <>
      {withTitle && (
        <PageTitle
          title="Notifications"
          subtitle="Ce qui change dans vos dossiers."
        />
      )}
      {state === "unavailable" ? (
        <FeatureUnavailable session={session} featureKey="notifications" title="Notifications momentanément indisponibles" />
      ) : (
      <NotificationCenter
        state={state}
        unavailableMessage={state === "available" ? "" : CONTRACT_MESSAGES[state]}
        scope={leafScope(session.profileId, role, { canWrite: true }, { organizationId, siteId })}
        client={session.features.notifications}
        demo={
          session.mode === "demo"
            ? { page: demoNotificationPage({}), preferences: demoPreferences() }
            : undefined
        }
        context={session.mutationContext}
        initialPreferences={session.param === "preferences"}
        onMarked={() => void session.reprobeFeature("notifications")}
        onNavigate={(view, param) => {
          if (view === "intervention" && param) session.openIntervention(param);
          else if (view === "support-queue" && param) session.go("support-queue", param);
          else if (view === "missions") session.go("missions");
          else if (view === "team") {
            const target = teamLink(role);
            session.go(target.view, target.param);
          }
        }}
      />
      )}
    </>
  );
}
