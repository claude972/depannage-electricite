import { useCallback, useEffect, useRef, useState } from 'react';
import type { LayoutChangeEvent, NativeScrollEvent, NativeSyntheticEvent } from 'react-native';
import { api } from './api';
import { announceMessagesRead, endsInView, mergeRead, READ_STATE_PATH, readRows, unreadIds, type ReadMessage } from './messages-read';

const DWELL_MS = 500;
/**
 * État « lu » d’une conversation. « Lu » est montré à l’autre personne : un message reçu n’est confirmé que lorsque
 * sa fin est restée un instant à l’écran, application au premier plan. Une panne ne confirme rien.
 */
export function useMessagesRead({ id, token, actor, messages, enabled }: { id: string; token: string; actor: string; messages: readonly ReadMessage[]; enabled: boolean }) {
  const [known, setKnown] = useState<Record<string, boolean>>({});
  const view = useRef({ ends: new Map<string, number>(), top: 0, height: 0 });
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined), sending = useRef(false), alive = useRef(true);
  const key = messages.slice(0, 100).map(item => item.id).join(',');
  const unread = unreadIds(messages, actor, known), waiting = unread.join(',');
  const latest = useRef({ unread, enabled });
  latest.current = { unread, enabled };
  useEffect(() => { alive.current = true; return () => { alive.current = false; clearTimeout(timer.current); }; }, []);
  useEffect(() => {
    if (!enabled || !key) return;
    const controller = new AbortController();
    void api(READ_STATE_PATH, readRows, { token, signal: controller.signal, method: 'POST', body: { action: 'state', intervention_id: id, message_ids: key.split(',') } })
      .then(result => { if (!controller.signal.aborted) setKnown(current => mergeRead(current, result.rows)); }, () => {});
    return () => controller.abort();
  }, [id, token, key, enabled]);
  const settle = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      if (!latest.current.enabled || sending.current) return;
      const { ends, top, height } = view.current, shown = endsInView(ends, top, height).filter(item => latest.current.unread.includes(item));
      if (!shown.length) return;
      sending.current = true;
      void api(READ_STATE_PATH, readRows, { token, method: 'POST', body: { action: 'mark_read', intervention_id: id, message_ids: shown } })
        .then(result => { if (alive.current) setKnown(current => mergeRead(current, result.rows)); announceMessagesRead(); }, () => {})
        .finally(() => { sending.current = false; });
    }, DWELL_MS);
  }, [id, token]);
  // Nouveau message non lu, ou lecture d’une première partie terminée : ce qui reste visible est examiné.
  useEffect(() => { if (enabled && waiting) settle(); }, [enabled, waiting, settle]);
  return {
    known,
    onEnd: (message: string) => ({ nativeEvent: { layout } }: LayoutChangeEvent) => { view.current.ends.set(message, layout.y + layout.height); settle(); },
    onViewport: ({ nativeEvent: { layout } }: LayoutChangeEvent) => { view.current.height = layout.height; settle(); },
    onScroll: ({ nativeEvent: { contentOffset, layoutMeasurement } }: NativeSyntheticEvent<NativeScrollEvent>) => {
      view.current.top = contentOffset.y; view.current.height = layoutMeasurement.height; settle();
    },
  };
}
