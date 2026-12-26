"use client";
// SYS-04 / M62 — read state of ONE thread for the current account. Reads in batches of 100 on open,
// on window focus and on demand (never polling); guarded on account (uid + generation) + thread:
// a change aborts the in-flight reads and late replies are dropped. Never any call in demo.
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { MESSAGES_READ_EVENT, chunks, postReadState, statusFor, threadIds, type Context, type ReadMessage, type ReadStatus } from "./model";

export type MessageReadState = {
  statusOf: (messageId: string) => ReadStatus;
  canMarkRead: boolean;
  /** Received messages the server says are not read, in the order of the thread. */
  unread: string[];
  /** `only`: restricts the confirmation to these messages (those really on screen). */
  markRead: (only?: readonly string[]) => Promise<void>;
  refresh: () => void;
  error: string | null;
  loading: boolean;
  marking: boolean;
  /** 404 from the route: silent, no label, no control. */
  unavailable: boolean;
};

export function useMessageReadState({ context, interventionId, messages, demo, fetcher }: { context: Context; interventionId: string | null | undefined; messages: readonly ReadMessage[]; demo: boolean; fetcher?: typeof fetch }): MessageReadState {
  const uid = context.userId();
  const scope = !demo && uid && interventionId ? `${uid}|${context.generation()}|${interventionId.toLowerCase()}` : null;
  const ids = scope && interventionId ? threadIds(messages, interventionId) : [];
  const idsKey = ids.join(",");
  const [state, setState] = useState<{ scope: string | null; map: Map<string, boolean> }>({ scope: null, map: new Map() });
  const [status, setStatus] = useState<{ scope: string | null; loading: boolean; marking: boolean; error: string | null; unavailable?: boolean }>({ scope: null, loading: false, marking: false, error: null });
  const latest = useRef({ context, fetcher, scope, ids, messages, interventionId });
  latest.current = { context, fetcher, scope, ids, messages, interventionId };
  const seq = useRef(0);
  const flight = useRef<AbortController | null>(null);
  const marking = useRef(false);
  const currentScope = () => {
    const c = latest.current.context, u = c.userId();
    return !demo && u && latest.current.interventionId ? `${u}|${c.generation()}|${latest.current.interventionId.toLowerCase()}` : null;
  };
  const f = () => latest.current.fetcher ?? ((...a: Parameters<typeof fetch>) => fetch(...a));

  const refresh = useCallback(() => {
    const at = latest.current.scope, list = latest.current.ids, thread = latest.current.interventionId;
    if (!at || !thread || !list.length) return;
    flight.current?.abort();
    const ctl = typeof AbortController === "function" ? new AbortController() : null;
    flight.current = ctl;
    const my = ++seq.current;
    setStatus((s) => ({ scope: at, loading: true, marking: s.scope === at ? s.marking : false, error: null }));
    void (async () => {
      const found = new Map<string, boolean>();
      for (const batch of chunks(list)) {
        const rows = await postReadState(f(), "state", thread, batch, ctl?.signal);
        if (my !== seq.current || currentScope() !== at) return; // late / other scope: dropped
        if (rows === "unavailable") {
          setStatus({ scope: at, loading: false, marking: false, error: null, unavailable: true });
          return;
        }
        if (!rows) {
          setStatus((s) => ({ ...s, scope: at, loading: false, error: "failed" }));
          return; // an error confirms nothing new; earlier proofs stay
        }
        for (const r of rows) found.set(r.message_id, r.read);
      }
      setState((prev) => {
        const map = new Map(prev.scope === at ? prev.map : []);
        for (const [k, v] of found) map.set(k, v || map.get(k) === true); // a proven « read » is never undone
        return { scope: at, map };
      });
      setStatus((s) => ({ ...s, scope: at, loading: false, error: null }));
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [demo]);

  // On open, on a new thread / account, when the thread gains messages, and on window focus.
  useEffect(() => {
    if (!scope) return;
    refresh();
    const onFocus = () => refresh();
    window.addEventListener("focus", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
      flight.current?.abort();
      seq.current++;
    };
  }, [scope, idsKey, refresh]);

  const map = state.scope === scope ? state.map : new Map<string, boolean>();
  const st = status.scope === scope ? status : { scope, loading: false, marking: false, error: null, unavailable: false };
  const byId = new Map(messages.map((m) => [m.id.toLowerCase(), m]));
  const statusOf = (messageId: string) => (st.unavailable ? null : statusFor(byId.get(messageId.toLowerCase()), uid, map));
  const unread = ids.filter((id) => {
    const m = byId.get(id);
    return m && uid && m.author_id.toLowerCase() !== uid.toLowerCase() && map.get(id) === false;
  });

  const markRead = async (only?: readonly string[]) => {
    const at = scope, thread = interventionId;
    const chosen = only ? unread.filter((id) => only.includes(id)) : unread;
    if (!at || !thread || marking.current || !chosen.length) return;
    marking.current = true;
    setStatus((s) => ({ ...s, scope: at, marking: true, error: null }));
    try {
      for (const batch of chunks(chosen)) {
        const rows = await postReadState(f(), "mark_read", thread, batch);
        if (currentScope() !== at) return;
        if (rows === "unavailable") {
          setStatus((s) => ({ ...s, scope: at, unavailable: true, error: null }));
          return;
        }
        if (!rows) {
          setStatus((s) => ({ ...s, scope: at, error: "mark" }));
          return; // only server rows mark a message read
        }
        setState((prev) => {
          const map2 = new Map(prev.scope === at ? prev.map : []);
          for (const r of rows) if (r.read) map2.set(r.message_id, true);
          return { scope: at, map: map2 };
        });
        window.dispatchEvent(new CustomEvent<number>(MESSAGES_READ_EVENT, { detail: rows.filter((r) => r.read).length }));
      }
    } finally {
      marking.current = false;
      if (currentScope() === at) setStatus((s) => ({ ...s, scope: at, marking: false }));
    }
  };

  return {
    statusOf,
    canMarkRead: Boolean(scope) && !st.unavailable && unread.length > 0 && !st.marking,
    unread,
    markRead,
    refresh,
    error: st.error,
    loading: st.loading,
    marking: st.marking,
    unavailable: Boolean(st.unavailable),
  };
}

/** p2.1 — « Lu » is shown to the other person: a received message is confirmed only once its end
 *  ([data-message-end]) has really been on screen, in a visible tab, for a moment. A thread opened
 *  below the fold, an older message above the visible part or a background tab confirms nothing;
 *  « Marquer comme lus » stays available for those. A failure waits for an explicit retry. */
export function useReadWhenShown(list: RefObject<HTMLElement | null>, state: MessageReadState, dwellMs = 500) {
  const latest = useRef(state);
  latest.current = state;
  const waiting = state.unread.join(",");
  const paused = Boolean(state.error) || state.unavailable;
  useEffect(() => {
    if (!waiting || paused || !list.current || typeof IntersectionObserver !== "function") return;
    const unread = new Set(waiting.split(","));
    const shown = new Set<string>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const settle = () => {
      clearTimeout(timer);
      if (document.visibilityState !== "visible" || !shown.size) return;
      timer = setTimeout(() => {
        if (document.visibilityState === "visible" && shown.size) void latest.current.markRead([...shown]);
      }, dwellMs);
    };
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const id = (entry.target as HTMLElement).dataset.messageEnd ?? "";
        if (entry.isIntersecting) shown.add(id);
        else shown.delete(id);
      }
      settle();
      // The floating navigation of the phone covers the bottom of the screen.
    }, { rootMargin: "0px 0px -80px 0px" });
    for (const end of list.current.querySelectorAll<HTMLElement>("[data-message-end]"))
      if (unread.has(end.dataset.messageEnd ?? "")) observer.observe(end);
    document.addEventListener("visibilitychange", settle);
    return () => {
      clearTimeout(timer);
      observer.disconnect();
      document.removeEventListener("visibilitychange", settle);
    };
  }, [waiting, paused, list, dwellMs]);
}
