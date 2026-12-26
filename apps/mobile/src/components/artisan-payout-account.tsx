import { useCallback, useEffect, useRef, useState } from 'react';
import { z } from 'zod';
import { openBrowserAsync } from 'expo-web-browser';
import { Action, Card, Copy } from '@/components/ui';
import { api } from '@/lib/api';
import { link } from '@/lib/contracts';

const payoutState = z.object({ linked: z.boolean(), transfers: z.enum(['active', 'inactive', 'unknown']).nullable(), message: z.string().min(1) });

/** Compte de versement : Stripe recueille l'identité et l'IBAN dans le navigateur ; l'application n'en voit rien. */
export function ArtisanPayoutAccount({ token }: { token: string }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const lock = useRef(false);
  // État lu chez Stripe par le serveur ; relu au retour du navigateur.
  const [state, setState] = useState<string | null>(null);
  const read = useCallback(async () => {
    try { setState((await api('/api/payments/connect', payoutState, { token })).message); }
    catch { setState('L’état de votre compte de versement n’a pas pu être lu pour le moment. Réessayez plus tard.'); }
  }, [token]);
  useEffect(() => { void read(); }, [read]);
  async function open() {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError(null);
    try {
      const target = new URL((await api('/api/payments/connect', link, { token, method: 'POST', body: {} })).url);
      if (target.protocol !== 'https:' || !target.hostname.endsWith('.stripe.com') || target.username || target.password)
        throw Error('Le lien Stripe reçu n’est pas valide.');
      await openBrowserAsync(target.toString());
      await read();
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : 'Le compte de versement est momentanément indisponible.');
    } finally { lock.current = false; setBusy(false); }
  }
  return <Card>
    <Copy kind="subtitle">Compte de versement</Copy>
    <Copy kind="muted">Renseignez ou mettez à jour vos informations chez Stripe pour recevoir le règlement de vos interventions.</Copy>
    {state && <Copy kind="muted">{state}</Copy>}
    {error && <Copy kind="error">{error}</Copy>}
    <Action secondary label={busy ? 'Ouverture de Stripe…' : 'Gérer mon compte de versement'} disabled={busy} onPress={() => void open()} />
  </Card>;
}
