"use client";
// Report / block state of ONE conversation. Read when the thread opens, when it gains a message and
// after each command; guarded on account + thread, so a late reply of another one is dropped.
// Inactive (no call, nothing offered) without `threadId`: demonstration, unavailable thread.
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../app/api";
import { MESSAGE_SAFETY_PATH, parseMessageSafety, type MessageSafety, type ReportReason } from "../../../shared/message-safety";

type Context = { generation(): number; userId(): string | null };
type Command = { action: "report"; message_id: string; reason: ReportReason; details: string } | { action: "block"; message_id: string } | { action: "unblock"; user_id: string };
export type SafetyControl = {
  safety: MessageSafety | null;
  failed: boolean;
  busy: boolean;
  reload(): void;
  /** Null once confirmed by the server, otherwise the sentence to show. */
  command(command: Command): Promise<string | null>;
};

export function useMessageSafety({ context, threadId, lastMessageId, fetcher }: { context: Context; threadId: string | null; lastMessageId: string | null; fetcher: (url: string, init: RequestInit) => Promise<Response> }): SafetyControl {
  const scope = threadId && context.userId() ? `${context.userId()}|${context.generation()}|${threadId}` : null;
  const [state, setState] = useState<{ scope: string | null; safety: MessageSafety | null; failed: boolean }>({ scope: null, safety: null, failed: false });
  const [busy, setBusy] = useState(false);
  const latest = useRef({ scope, fetcher });
  latest.current = { scope, fetcher };
  const seq = useRef(0);
  const reload = useCallback(async () => {
    const at = latest.current.scope;
    if (!at) return;
    const my = ++seq.current;
    const raw = await api<unknown>(`${MESSAGE_SAFETY_PATH}?intervention_id=${encodeURIComponent(at.split("|")[2])}`, undefined, "GET", (url, init) => latest.current.fetcher(url, init)).catch(() => null);
    if (my !== seq.current || latest.current.scope !== at) return;
    const safety = parseMessageSafety(raw);
    // A failed re-read keeps what the server last said about this thread.
    setState((s) => ({ scope: at, safety: safety ?? (s.scope === at ? s.safety : null), failed: !safety }));
  }, []);
  useEffect(() => {
    void reload();
  }, [scope, lastMessageId, reload]);
  useEffect(() => () => { seq.current++; }, []);
  const current = state.scope === scope ? state : { safety: null, failed: false };
  return {
    safety: scope ? current.safety : null,
    failed: Boolean(scope) && current.failed,
    busy,
    reload: () => void reload(),
    async command(command) {
      const at = latest.current.scope;
      if (!at || busy) return "Une action est déjà en cours.";
      setBusy(true);
      try {
        await api(MESSAGE_SAFETY_PATH, command, "POST", (url, init) => latest.current.fetcher(url, init));
        if (latest.current.scope === at) await reload();
        return null;
      } catch (error) {
        return (error as Error).message;
      } finally {
        setBusy(false);
      }
    },
  };
}
