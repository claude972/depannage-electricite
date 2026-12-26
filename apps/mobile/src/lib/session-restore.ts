type Restored<S> = { data: { session: S | null }; error: { name: string } | null };

/** Au-delà, l’écran « Pas de connexion » remplace le chargement ; la lecture continue en arrière-plan. */
export const RESTORE_WAIT_MS = 4000;

/**
 * Lecture de la session enregistrée au démarrage. Sans réseau, un jeton expiré ne peut pas être renouvelé :
 * la bibliothèque insiste une trentaine de secondes puis rend « aucune session », alors que la session reste
 * enregistrée. On le signale comme « hors connexion », jamais comme une déconnexion.
 */
export function restoreSession<S>(read: () => Promise<Restored<S>>, on: {
  offline: () => void;
  restored: (session: S | null, invalid: boolean) => void;
  unreadable: () => void;
}, wait = RESTORE_WAIT_MS) {
  let live = true;
  const timer = setTimeout(() => { if (live) on.offline(); }, wait);
  void read().then(({ data, error }) => {
    if (!live) return;
    if (error?.name === 'AuthRetryableFetchError') on.offline();
    else on.restored(error ? null : data.session, Boolean(error));
  }, () => { if (live) on.unreadable(); }).finally(() => clearTimeout(timer));
  return () => { live = false; clearTimeout(timer); };
}
