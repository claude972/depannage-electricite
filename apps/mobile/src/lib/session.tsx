import 'react-native-url-polyfill/auto';
import { createClient, processLock, type Session } from '@supabase/supabase-js';
import { AppState } from 'react-native';
import { createContext, useContext, useEffect, useRef, useState, type PropsWithChildren } from 'react';
import { apiOrigin, configured, publishableKey, supabaseOrigin } from './config';
import { secureStorage } from './secure-storage';
import { restoreSession } from './session-restore';
import type { AccountContact } from './email-account';
import { verifiedPhone, verifyNativePhoneCode, type PhonePurpose } from './phone-client';
import { clientInterventionSnapshot } from '../../../../shared/client-interventions';
import { orderReference, parseOrderReference } from '../../../../shared/order-reference';

const supabase = configured ? createClient(supabaseOrigin!, publishableKey!, {
  auth: { storage: secureStorage, autoRefreshToken: true, persistSession: true, detectSessionInUrl: false, lock: processLock },
}) : null;
const auth = supabase?.auth;

type LoginDestination = 'profile' | 'interventions' | 'booking';

type SessionContext = {
  session: Session | null;
  ready: boolean;
  /** Démarrage sans réseau : la session enregistrée n’a pas encore pu être vérifiée. */
  offline: boolean;
  retrySession(): void;
  error: string | null;
  signIn(email: string, password: string, destination?: LoginDestination): Promise<void>;
  bookingContact: AccountContact | null;
  setBookingContact(value: AccountContact | null): void;
  signOut(): Promise<void>;
  /** Ferme la session des autres appareils ; celle de ce téléphone reste ouverte. */
  signOutOthers(): Promise<void>;
  resetPassword(email: string): Promise<void>;
  loginResume: LoginDestination | null;
  consumeLoginResume(): void;
  verifyPhone(phone: string, code: string, purpose: PhonePurpose): Promise<void>;
  addEmailAccount(email: string, password: string): Promise<void>;
  phoneResume: PhonePurpose | null;
  consumePhoneResume(): void;
};

const Context = createContext<SessionContext | null>(null);

async function signIn(email: string, password: string) {
  if (!auth) throw new Error('L’environnement mobile n’est pas configuré.');
  const { error } = await auth.signInWithPassword({ email: email.trim(), password });
  if (error) throw new Error(error.code === 'email_not_confirmed'
    ? 'Confirmez votre adresse e-mail avant de vous connecter.'
    : error.status === 400 ? 'Identifiants incorrects.' : 'Connexion indisponible. Réessayez.');
}

async function resetPassword(email: string) {
  if (!auth || !apiOrigin) throw new Error('L’environnement mobile n’est pas configuré.');
  const { error } = await auth.resetPasswordForEmail(email.trim(), { redirectTo: apiOrigin + '/auth/reset-password' });
  if (error?.status === 429) throw new Error('Patientez avant de demander un nouveau lien.');
  if (error) throw new Error('La demande de récupération n’a pas pu être envoyée. Réessayez.');
}

async function signOut() {
  if (!auth) return;
  const { error } = await auth.signOut({ scope: 'local' });
  if (error) throw new Error('La déconnexion n’a pas pu être confirmée. Réessayez.');
}

async function signOutOthers() {
  if (!auth) return;
  const { error } = await auth.signOut({ scope: 'others' });
  if (error) throw new Error('Les autres sessions n’ont pas pu être fermées. Réessayez.');
}

export type SecondFactor = { id: string; name: string };
/** Applications d’authentification dont le code est encore à saisir pour CETTE session ; liste vide = rien à demander. */
export async function pendingSecondFactors(): Promise<SecondFactor[]> {
  if (!auth) return [];
  const level = await auth.mfa.getAuthenticatorAssuranceLevel();
  if (level.data?.currentLevel === 'aal2') return [];
  const { data, error } = level.error ? level : await auth.mfa.listFactors();
  if (error || !data || !('totp' in data)) throw new Error('La vérification en deux étapes n’a pas pu être lue. Vérifiez votre connexion puis réessayez.');
  return data.totp.map(factor => ({ id: factor.id, name: factor.friendly_name?.trim() ?? '' }));
}
/** Le code confirmé renouvelle la session : les écrans se relisent d’eux-mêmes avec ses droits. */
export async function confirmSecondFactor(factorId: string, code: string) {
  if (!auth) throw new Error('L’environnement mobile n’est pas configuré.');
  const { error } = await auth.mfa.challengeAndVerify({ factorId, code });
  if (!error) return;
  if (error.status === 429) throw new Error('Trop d’essais. Patientez un peu avant de recommencer.');
  if (!error.status || error.status >= 500) throw new Error('Vérification indisponible. Vérifiez votre connexion puis réessayez.');
  throw new Error('Code non reconnu ou expiré. Saisissez le code affiché en ce moment par votre application, puis réessayez.');
}

export async function findMyOrders(input: string, signal: AbortSignal) {
  const reference = parseOrderReference(input);
  if (!reference) throw new Error('Saisissez un numéro de dossier, par exemple INT-1A2B3C.');
  if (!supabase) throw new Error('L’environnement mobile n’est pas configuré.');
  // The same invoker RPC as the Web search limits results to auth.uid() and the client role.
  const { data, error } = await supabase.rpc('client_intervention_search', {
    p_filter: 'all', p_search: reference, p_after_at: null, p_after_id: null,
  }).abortSignal(signal);
  if (error) throw new Error('La recherche est indisponible. Réessayez.');
  const snapshot = clientInterventionSnapshot.safeParse(data);
  if (!snapshot.success) throw new Error('La réponse du service est incomplète. Réessayez.');
  return snapshot.data.items.filter(order => orderReference(order.id) === reference);
}

export function SessionProvider({ children }: PropsWithChildren) {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(!auth);
  const [offline, setOffline] = useState(false);
  const restore = useRef<() => void>(() => {});
  const [error, setError] = useState<string | null>(null);
  const [phoneResume, setPhoneResume] = useState<PhonePurpose | null>(null);
  const [loginResume, setLoginResume] = useState<LoginDestination | null>(null);
  const [bookingContact, setBookingContact] = useState<AccountContact | null>(null);

  async function connect(email: string, password: string, destination: LoginDestination = 'profile') {
    setLoginResume(destination);
    try { await signIn(email, password); }
    catch (issue) { setLoginResume(null); throw issue; }
  }

  async function verifyPhone(phone: string, code: string, purpose: PhonePurpose) {
    if (!auth) throw new Error('L’environnement mobile n’est pas configuré.');
    if ((await auth.getSession()).data.session) throw new Error('Déconnectez-vous avant de vérifier un autre numéro.');
    const verified = await verifyNativePhoneCode(phone, code);
    if ((await auth.getSession()).data.session) throw new Error('La session a changé. Reprenez depuis votre espace.');
    setPhoneResume(purpose);
    const { data, error: issue } = await auth.setSession(verified);
    if (issue || !data.session || verifiedPhone(data.user ?? undefined) !== phone) {
      setPhoneResume(null);
      if (data.session) await auth.signOut({ scope: 'local' });
      throw new Error('La session téléphone n’a pas pu être confirmée.');
    }
  }

  async function addEmailAccount(email: string, password: string) {
    if (!auth || !apiOrigin || !session || !verifiedPhone(session.user) || session.user.email)
      throw new Error('Identifiez-vous par téléphone pour créer un accès par e-mail.');
    const { data, error: issue } = await auth.updateUser(
      { email, password }, { emailRedirectTo: apiOrigin + '/auth/confirm' },
    );
    if (issue?.code === 'email_exists' || issue?.code === 'user_already_exists')
      throw new Error('Cette adresse e-mail est déjà utilisée.');
    if (issue || data.user?.id !== session.user.id || verifiedPhone(data.user) !== verifiedPhone(session.user))
      throw new Error('La création de l’accès par e-mail n’a pas pu être confirmée.');
    const requested = data.user.new_email || data.user.email;
    if (requested?.toLowerCase() !== email.toLowerCase())
      throw new Error('La demande de confirmation de l’adresse e-mail n’a pas pu être vérifiée.');
  }

  useEffect(() => {
    if (!auth) return;
    const client = auth;
    let live = true;
    let changed = false;
    const { data } = client.onAuthStateChange((event, value) => {
      if (!live || event === 'INITIAL_SESSION') return;
      changed = true;
      setSession(value);
      setBookingContact(null);
      if (!value) {
        setPhoneResume(null);
        setLoginResume(null);
      }
      setError(null);
      setOffline(false);
      setReady(true);
    });
    const transition = AppState.addEventListener('change', state => {
      if (state === 'active') void client.startAutoRefresh();
      else void client.stopAutoRefresh();
    });
    let cancel = () => {};
    restore.current = () => {
      cancel();
      setOffline(false);
      cancel = restoreSession(() => client.getSession(), {
        offline: () => { if (!changed) setOffline(true); },
        restored: (value, invalid) => {
          if (!live || changed) return;
          setSession(value);
          setError(invalid ? 'La session n’a pas pu être restaurée. Reconnectez-vous.' : null);
          setOffline(false);
          setReady(true);
        },
        unreadable: () => {
          if (!live || changed) return;
          setError('Le stockage sécurisé est indisponible.');
          setOffline(false);
          setReady(true);
        },
      });
    };
    restore.current();
    if (AppState.currentState === 'active') void client.startAutoRefresh();
    return () => {
      live = false;
      cancel();
      data.subscription.unsubscribe();
      transition.remove();
      void client.stopAutoRefresh();
    };
  }, []);
  return <Context.Provider value={{
    session, ready, offline, retrySession: () => restore.current(), error, signIn: connect, bookingContact, setBookingContact, signOut, signOutOthers, resetPassword, verifyPhone, addEmailAccount,
    loginResume, consumeLoginResume: () => setLoginResume(null),
    phoneResume, consumePhoneResume: () => setPhoneResume(null),
  }}>{children}</Context.Provider>;
}

export function useSession() {
  const value = useContext(Context);
  if (!value) throw new Error('SessionProvider requis.');
  return value;
}
