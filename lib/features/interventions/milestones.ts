// Dates of the steps that only the shared journal of the dossier records: assignment, start and
// cancellation. Derived from what is already written there; an unknown date stays null.
export type DossierMilestones = { assigned_at: string | null; started_at: string | null; cancelled_at: string | null };
export const MILESTONE_ACTIONS = ["accept_mission", "admin_reassigned", "mission_released", "start", "cancel", "admin_closed"] as const;

type Row = { action?: unknown; created_at?: unknown; detail?: unknown };
/** `rows`: journal rows of ONE dossier, latest first. */
export function dossierMilestones(rows: readonly Row[], status: string, artisanId: string | null): DossierMilestones {
  const at = (...actions: string[]) => {
    const row = rows.find((r) => actions.includes(String(r.action)));
    return typeof row?.created_at === "string" ? row.created_at : null;
  };
  // The latest change of artisan counts; when it left the dossier without one, nobody is assigned.
  const last = rows.find((r) => ["accept_mission", "admin_reassigned", "mission_released"].includes(String(r.action)));
  const left = last?.action === "mission_released" || (last?.detail as { change?: unknown } | null | undefined)?.change === "unassigned";
  return {
    assigned_at: last && artisanId && !left && typeof last.created_at === "string" ? last.created_at : null,
    started_at: ["in_progress", "completed", "paid"].includes(status) ? at("start") : null,
    cancelled_at: status === "cancelled" ? at("cancel", "admin_closed") : null,
  };
}
