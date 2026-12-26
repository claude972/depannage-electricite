import { useEffect, useRef, useState, type PropsWithChildren } from 'react';
import { useWorkspace } from '@/lib/use-workspace';
import { confirmSecondFactor, pendingSecondFactors, useSession, type SecondFactor } from '@/lib/session';
import { Action, Copy, Field, ReadState, Screen } from './ui';

/**
 * Compte d’administration protégé par une application d’authentification : sans le code, la base ne lui rend aucun
 * droit et chaque écran paraîtrait vide. Le code est donc demandé avant ces écrans ; les autres comptes ne voient rien.
 */
export function AdminSecondFactor({ children }: PropsWithChildren) {
  const role = useWorkspace(true).data?.profile.role, session = useSession().session;
  return role === 'admin' && session ? <Gate key={session.user.id} token={session.access_token}>{children}</Gate> : <>{children}</>;
}
// Jetons déjà vérifiés : le passage d’un écran à l’autre ne redemande rien au réseau.
const cleared = new Set<string>();
function Gate({ token, children }: PropsWithChildren<{ token: string }>) {
  const [factors, setFactors] = useState<SecondFactor[] | null>(cleared.has(token) ? [] : null);
  const [problem, setProblem] = useState<string | null>(null), [attempt, setAttempt] = useState(0);
  const [selected, setSelected] = useState<string | null>(null), [code, setCode] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const lock = useRef(false);
  useEffect(() => {
    if (cleared.has(token)) { setFactors([]); return; }
    let live = true;
    setProblem(null);
    pendingSecondFactors().then(found => {
      if (!found.length) cleared.add(token);
      if (live) setFactors(found);
    }, issue => { if (live) setProblem(issue instanceof Error ? issue.message : 'Vérification indisponible.'); });
    return () => { live = false; };
  }, [token, attempt]);
  // Jeton renouvelé pendant l’usage : l’écran ouvert reste affiché, seule une demande de code le remplace.
  if (factors && !factors.length) return <>{children}</>;
  if (!factors) return <Screen top><ReadState loading={!problem} error={problem} onRetry={() => setAttempt(value => value + 1)} /></Screen>;
  const factor = selected ?? (factors.length === 1 ? factors[0].id : null);
  async function confirm() {
    if (lock.current || !factor || !/^\d{6}$/.test(code)) return;
    lock.current = true; setBusy(true); setError(null);
    try { await confirmSecondFactor(factor, code); setCode(''); setAttempt(value => value + 1); }
    catch (issue) { setError(issue instanceof Error ? issue.message : 'Vérification indisponible.'); }
    finally { lock.current = false; setBusy(false); }
  }
  return <Screen top>
    <Copy kind="title">Vérification en deux étapes</Copy>
    <Copy>L’administration demande le code à 6 chiffres affiché par votre application d’authentification.</Copy>
    {factors.length > 1 && <>
      <Copy>Choisissez l’application à utiliser :</Copy>
      {factors.map((item, index) => <Action key={item.id} secondary selected={factor === item.id} disabled={busy} label={item.name || `Application ${index + 1}`} onPress={() => setSelected(item.id)} />)}
    </>}
    <Field label="Code à 6 chiffres" value={code} onChangeText={value => setCode(value.replace(/\D/g, ''))} keyboardType="number-pad" autoComplete="one-time-code" textContentType="oneTimeCode" maxLength={6} editable={!busy} onSubmitEditing={() => void confirm()} />
    {error && <Copy kind="error">{error}</Copy>}
    <Action label={busy ? 'Vérification…' : 'Vérifier le code'} disabled={busy || !factor || code.length !== 6} onPress={() => void confirm()} />
    <Copy kind="muted">Pour ajouter ou changer d’application d’authentification, utilisez l’espace d’administration du site.</Copy>
  </Screen>;
}
