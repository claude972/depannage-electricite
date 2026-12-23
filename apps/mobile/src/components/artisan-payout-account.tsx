import { useRef, useState } from 'react';
import { openBrowserAsync } from 'expo-web-browser';
import { Action, Card, Copy } from '@/components/ui';
import { api } from '@/lib/api';
import { link } from '@/lib/contracts';

/** Compte de versement : Stripe recueille l'identité et l'IBAN dans le navigateur ; l'application n'en voit rien. */
export function ArtisanPayoutAccount({ token }: { token: string }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const lock = useRef(false);
  async function open() {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError(null);
    try {
      const target = new URL((await api('/api/payments/connect', link, { token, method: 'POST', body: {} })).url);
      if (target.protocol !== 'https:' || !target.hostname.endsWith('.stripe.com') || target.username || target.password)
        throw Error('Le lien Stripe reçu n’est pas valide.');
      await openBrowserAsync(target.toString());
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : 'Le compte de versement est momentanément indisponible.');
    } finally { lock.current = false; setBusy(false); }
  }
  return <Card>
    <Copy kind="subtitle">Compte de versement</Copy>
    <Copy kind="muted">Renseignez ou mettez à jour vos informations chez Stripe pour recevoir le règlement de vos interventions.</Copy>
    {error && <Copy kind="error">{error}</Copy>}
    <Action secondary label={busy ? 'Ouverture de Stripe…' : 'Gérer mon compte de versement'} disabled={busy} onPress={() => void open()} />
  </Card>;
}
