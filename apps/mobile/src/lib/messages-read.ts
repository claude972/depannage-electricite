// Lecture des messages : règles pures et annonce à la pastille « Messages ». Même route que le site.
import { z } from 'zod';

export const READ_STATE_PATH = '/api/messages/read-state';
export const readRows = z.object({ rows: z.array(z.object({ message_id: z.string(), read: z.boolean() })) });
export type ReadMessage = { id: string; author_id: string };
type Known = Record<string, boolean>;

/** Messages dont la fin est réellement dans la partie visible de l’écran. */
export const endsInView = (ends: ReadonlyMap<string, number>, top: number, height: number) =>
  [...ends].filter(([, end]) => end > top && end <= top + height).map(([id]) => id);
/** Une lecture prouvée n’est jamais défaite par une réponse plus ancienne. */
export function mergeRead(known: Known, rows: z.infer<typeof readRows>['rows']): Known {
  const next = { ...known };
  for (const row of rows) next[row.message_id] = row.read || next[row.message_id] === true;
  return next;
}
export const unreadIds = (messages: readonly ReadMessage[], actor: string, known: Known) =>
  messages.filter(item => item.author_id !== actor && known[item.id] === false).map(item => item.id);
/** Sous ses propres messages seulement ; rien tant que le serveur n’a pas répondu. */
export const sentLabel = (message: ReadMessage, actor: string, known: Known) =>
  message.author_id !== actor || known[message.id] === undefined ? '' : known[message.id] ? ' · Lu' : ' · Envoyé';

/** Ligne « dernier message » d’un dossier. La liste reçue est limitée : pleine, elle ne prouve pas qu’un dossier est sans message. */
export const WORKSPACE_MESSAGE_WINDOW = 500;
export const lastMessageLine = (last: string | undefined, received: number, format: (value: string) => string) =>
  last ? 'Dernier message · ' + format(last) : received >= WORKSPACE_MESSAGE_WINDOW ? null : 'Aucun message pour le moment.';

const listeners = new Set<() => void>();
export const announceMessagesRead = () => listeners.forEach(listener => listener());
export function onMessagesRead(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
