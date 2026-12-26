import { z } from 'zod';
import { MESSAGE_SAFETY_SUBJECTS } from '../../../../shared/message-safety';

export const notificationSchema = z.object({
  id: z.uuid(), kind: z.string(), title: z.string(), body: z.string(),
  intervention_id: z.uuid().nullable(), organization_id: z.uuid().nullable(), site_id: z.uuid().nullable(),
  support_ticket_id: z.uuid().nullable().optional(), payload: z.record(z.string(), z.unknown()),
  read_at: z.iso.datetime({ offset: true }).nullable(), created_at: z.iso.datetime({ offset: true }),
});
export const notificationPageSchema = z.object({
  notifications: z.array(notificationSchema),
  page: z.object({ limit: z.number().int().positive(), total: z.number().int().nonnegative(), has_more: z.boolean(), next_cursor: z.string().nullable() }),
  unread_count: z.number().int().nonnegative(), filters: z.object({ unread: z.boolean() }),
}).refine(v => !v.page.has_more || Boolean(v.page.next_cursor), 'Missing continuation cursor');
export const notificationMarkSchema = z.object({ updated: z.number().int().nonnegative(), unread_count: z.number().int().nonnegative() });
export type NativeNotification = z.infer<typeof notificationSchema>;
export type NativeNotificationPage = z.infer<typeof notificationPageSchema>;
const dossierKinds = new Set(['mission_assigned', 'mission_received', 'mission_reassigned', 'quote_received', 'quote_rejected', 'quote_accepted', 'work_started', 'work_completed', 'payment_confirmed', 'payment_reminder', 'mission_cancelled', 'appointment_saved', 'appointment_reminder', 'warranty_updated', 'review_updated', 'approval_requested', 'approval_decided']);
// Décisions sur la candidature et échéances de pièces : tout se lit et se complète dans « Ma candidature ».
const applicationKinds = new Set(['account_approved', 'account_suspended', 'credential_reminder']);

export function moderationPortalPath(item: NativeNotification) {
  return item.support_ticket_id && MESSAGE_SAFETY_SUBJECTS.includes(item.payload.subject)
    ? '/#support-queue/' + item.support_ticket_id : null;
}

/** Never interpret an arbitrary payload URL as a native route. */
export function notificationDestination(item: NativeNotification) {
  if (moderationPortalPath(item)) return null;
  if ((item.kind === 'support_replied' || item.kind === 'support_status_changed') && item.support_ticket_id)
    return { pathname: '/dossier/assistance-suivi' as const, params: { ticket_id: item.support_ticket_id } };
  if (item.support_ticket_id || item.kind.startsWith('support_')) return null;
  if (item.kind === 'mission_offered') {
    const offer = z.uuid().safeParse(item.payload.offer_id);
    return offer.success ? { pathname: '/offre/[id]' as const, params: { id: offer.data } } : null;
  }
  if (applicationKinds.has(item.kind)) return { pathname: '/candidature' as const };
  if (item.kind === 'payment_reminder' && item.payload.reason === 'payout_account_required') return { pathname: '/profil' as const };
  if (!item.intervention_id) return null;
  if (item.kind === 'message_received') return { pathname: '/dossier/messages' as const, params: { id: item.intervention_id } };
  if (!dossierKinds.has(item.kind)) return null;
  return { pathname: '/dossier/[id]' as const, params: { id: item.intervention_id } };
}
/** Rien à ouvrir, ni ici ni sur le site : la mission ou l’accès est retiré, ou la demande n’a pas été créée. Le texte dit tout. */
export const notificationComplete = (item: NativeNotification) => !item.intervention_id
  && ['mission_reassigned', 'mission_cancelled', 'membership_removed'].includes(item.kind);
const openLabels = {
  '/dossier/assistance-suivi': 'Voir la demande d’assistance', '/dossier/messages': 'Voir la conversation', '/offre/[id]': 'Voir l’offre',
  '/candidature': 'Voir ma candidature', '/profil': 'Voir mon compte de versement', '/dossier/[id]': 'Voir le dossier',
} as const;
export const notificationOpenLabel = (destination: NonNullable<ReturnType<typeof notificationDestination>>) => openLabels[destination.pathname];
export function mergeNotificationPage(previous: NativeNotification[], incoming: NativeNotificationPage, unread: boolean) {
  if (incoming.filters.unread !== unread) throw new Error('Le filtre reçu ne correspond pas à la liste. Actualisez les notifications.');
  const merged = new Map(previous.map(item => [item.id, item]));
  for (const item of incoming.notifications) merged.set(item.id, item);
  return [...merged.values()];
}
