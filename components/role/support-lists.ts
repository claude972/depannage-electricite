// Pure helpers of the assistance leaf (A5 operator queue). No React; tested by tests/ui/support-lists.test.ts.
import type { SupportCommand, SupportCommandResult, SupportEvent, SupportMessage, SupportStatus, SupportTicket } from "../app/types";

export type SupportQueue = "mine" | "all";

/**
 * Author label of a message. Own messages read "Vous". In the requester's queue ("mine") every
 * platform-side author (admin or scoped operator) is "Assistance": the requester need not tell them
 * apart. In the operator queue ("all") the requester is "Demandeur", a scoped operator "Opérateur"
 * and an administrator "Assistance".
 */
export function authorLabel(message: SupportMessage | null, ctx: { viewerId: string; queue: SupportQueue }): string {
  if (!message) return "Assistance";
  if (message.author_id === ctx.viewerId) return "Vous";
  if (ctx.queue === "mine") return message.author_kind === "user" ? "Vous" : "Assistance";
  switch (message.author_kind) {
    case "user":
      return "Demandeur";
    case "operator":
      return "Opérateur";
    default:
      return "Assistance";
  }
}

const CREATOR_ROLE: Record<string, string> = { client: "client", manager: "entreprise cliente", artisan: "artisan", admin: "administrateur" };
/** Who asks, for the operators: name and role sent by the server, else the start of the account id
 *  (never the « INT- » form reserved to dossiers). */
export function creatorLabel(ticket: Pick<SupportTicket, "creator_id" | "creator_name" | "creator_role">): string {
  const role = ticket.creator_role ? CREATOR_ROLE[ticket.creator_role] : undefined;
  const name = ticket.creator_name?.trim() || `compte ${ticket.creator_id.slice(0, 6).toUpperCase()}`;
  return role ? `${name} (${role})` : name;
}
/** Administration record of the requester (null: this kind of account has none). */
export function creatorView(ticket: Pick<SupportTicket, "creator_role">): "admin-clients" | "admin-artisan" | null {
  return ticket.creator_role === "artisan" ? "admin-artisan" : ticket.creator_role === "client" || ticket.creator_role === "manager" ? "admin-clients" : null;
}

/** View that lists the tickets of a queue (the operator queue has its own hash view). */
export function supportListView(queue: SupportQueue): "support" | "support-queue" {
  return queue === "all" ? "support-queue" : "support";
}

export const QUEUE_READ_ONLY =
  "Lecture seule : vos droits d’assistance ne permettent pas de répondre ni de changer le statut.";

/** Status changes the server accepts from each state (same table as the admin centre, contract 011). */
export const SUPPORT_TRANSITIONS: Record<SupportStatus, readonly SupportStatus[]> = {
  open: ["in_progress", "awaiting_user", "resolved"],
  in_progress: ["awaiting_user", "resolved"],
  awaiting_user: ["in_progress", "resolved"],
  resolved: ["in_progress"],
};

/** Targets offered to the viewer: none unless the server granted can_set_status for this ticket. */
export function statusTargets(current: SupportStatus, canSetStatus: boolean): readonly SupportStatus[] {
  return canSetStatus ? SUPPORT_TRANSITIONS[current] : [];
}

export type StatusOutcome =
  | { kind: "ok"; ticket: SupportTicket; event: SupportEvent }
  | { kind: "conflict"; message: string }
  | { kind: "refused"; message: string }
  | { kind: "skipped"; message: string };

/**
 * One status command with the exact expected version (CAS). Refuses locally, without any request,
 * a target the server did not offer for this ticket; otherwise the server decides (409 = conflict,
 * any other refusal shown as written).
 */
export async function runStatusCommand(
  send: (command: SupportCommand) => Promise<SupportCommandResult>,
  ticket: Pick<SupportTicket, "status" | "version">,
  canSetStatus: boolean,
  next: SupportStatus,
): Promise<StatusOutcome> {
  if (!statusTargets(ticket.status, canSetStatus).includes(next))
    return { kind: "skipped", message: "Ce changement d’état n’est pas proposé pour cette demande." };
  const result = await send({ action: "set_status", expected_version: ticket.version, status: next });
  if (result.ok) return { kind: "ok", ticket: result.ticket, event: result.event };
  return result.conflict ? { kind: "conflict", message: result.message } : { kind: "refused", message: result.message };
}

/**
 * Mount key of a ticket view: the ticket id AND the viewer's current assistance authority as last
 * reported by /me. Any change (revocation of support_reply, grant of support_status, loss of
 * support_read, no reply at all) remounts the view: local state, forms and in-flight callbacks are
 * dropped and the per-ticket permissions are re-read from the server — never kept from before.
 */
export function ticketAuthorityKey(
  ticketId: string,
  queue: SupportQueue,
  caps: { support?: boolean; support_reply?: boolean; support_status?: boolean } | null | undefined,
): string {
  if (queue === "mine") return `${ticketId}|mine`;
  if (!caps) return `${ticketId}|all|unverified`;
  return `${ticketId}|all|${caps.support ? 1 : 0}${caps.support_reply ? 1 : 0}${caps.support_status ? 1 : 0}`;
}

/**
 * Same rule as the server (lib/features/support/permissions.ts, migration 018): with the reply-all
 * right, no reply on a resolved ticket; otherwise only the creator replies (011). Used by the
 * isolated demonstration so it never shows a reply form the server would refuse.
 */
export function demoTicketPermissions(
  rights: { can_reply_all: boolean; can_set_status_all: boolean },
  userId: string,
  ticket: { creator_id: string; status: string },
): { can_reply: boolean; can_set_status: boolean } {
  return {
    can_reply: rights.can_reply_all ? ticket.status !== "resolved" : ticket.creator_id === userId,
    can_set_status: rights.can_set_status_all,
  };
}
