"use client";
// p4.3: what a team expects from this account (invitations to answer, missions assigned to it as a
// technician), read from the same routes as the team panel. Shown on the home page; a failed read
// shows nothing there (the team panel itself gives the honest error).
import { useEffect, useRef, useState } from "react";
import { canAssignStatus, createPtApi, parseMyInvitations, parseTeamPage, parseTeams, type PtApi, type TeamMission } from "./model";

export type TeamJob = { teamId: string; teamName: string; job: TeamMission };
export type TeamWork = { invitations: number; missions: TeamJob[] };
const MAX_TEAMS = 5;

export async function readTeamWork(api: PtApi, userId: string): Promise<TeamWork | null> {
  const [received, list] = await Promise.all([api.invitations(null), api.teams(null)]);
  const invitations = received.status === 200 ? parseMyInvitations(received.body, null) : null;
  const teams = list.status === 200 ? parseTeams(list.body, null) : null;
  if (!invitations || !teams) return null;
  const mine = teams.records.filter((t) => t.active && t.role === "technician").slice(0, MAX_TEAMS);
  const pages = await Promise.all(mine.map(async (t) => ({ team: t, reply: await api.team(t.id, "missions", null) })));
  const missions = pages.flatMap(({ team, reply }) =>
    (reply.status === 200 ? parseTeamPage(reply.body, team.id, "missions", null)?.records ?? [] : [])
      .filter((job) => {
        const a = job.assignment;
        return a?.technician_id?.toLowerCase() === userId.toLowerCase() && (a.state === "assigned" || a.state === "acknowledged") && canAssignStatus(job.status);
      })
      .map((job) => ({ teamId: team.id, teamName: team.name, job })),
  );
  return { invitations: invitations.records.filter((i) => i.team_active).length, missions };
}

/** null while unknown (not read, refused, signed out). `refresh` re-reads silently. */
export function useTeamWork({ enabled, userId, generation, refresh, api }: { enabled: boolean; userId: string | null; generation: number; refresh: string; api?: PtApi }): TeamWork | null {
  const [state, setState] = useState<{ key: string; work: TeamWork } | null>(null);
  const client = useRef<PtApi | null>(null);
  const key = enabled && userId ? `${userId}|${generation}` : "";
  useEffect(() => {
    if (!key || !userId) return;
    let active = true;
    void readTeamWork((client.current ??= api ?? createPtApi()), userId)
      .then((work) => {
        if (active && work) setState({ key, work });
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, refresh]);
  return state && state.key === key ? state.work : null;
}
