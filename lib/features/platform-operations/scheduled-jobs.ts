// State of the database's scheduled jobs for the administration (operations status). The list comes
// from public.scheduled_jobs_status(), readable by the server only.
type JobsCheck = { key: string; label: string; state: "ok" | "error" | "unknown"; detail: string };
export type ScheduledJob = { name: string; schedule: string; active: boolean; last_status: string | null; last_end: string | null; last_message: string | null };
const REQUIRED_JOBS: Record<string, string> = {
  depannage_operational_reminders_v1: "rappels d’échéance",
  depannage_personal_payment_reminders_v1: "rappels de règlement",
  depannage_appointment_reminders_v1: "rappels de rendez-vous",
  depannage_tracking_retention_v1: "purge des positions",
  depannage_daily_purge_v1: "nettoyage quotidien",
};
export function scheduledJobsCheck(jobs: ScheduledJob[] | null): JobsCheck {
  const key = "scheduled_jobs", label = "Tâches planifiées (rappels, nettoyage)";
  if (!jobs) return { key, label, state: "unknown", detail: "L’état des tâches planifiées n’a pas pu être lu." };
  const byName = new Map(jobs.map(job => [job.name, job]));
  const stopped = Object.entries(REQUIRED_JOBS).filter(([name]) => byName.get(name)?.active !== true).map(([, words]) => words);
  const failed = Object.entries(REQUIRED_JOBS).filter(([name]) => byName.get(name)?.last_status === "failed").map(([, words]) => words);
  if (stopped.length) return { key, label, state: "error", detail: `${stopped.length === 1 ? "Tâche à l’arrêt" : "Tâches à l’arrêt"} : ${stopped.join(", ")}. ${stopped.length === 1 ? "Ce qu’elle fait" : "Ce qu’elles font"} n’est plus exécuté.` };
  if (failed.length) return { key, label, state: "error", detail: `Dernier passage en échec : ${failed.join(", ")}.` };
  return { key, label, state: "ok", detail: "Les tâches de rappel et de nettoyage sont actives." };
}
