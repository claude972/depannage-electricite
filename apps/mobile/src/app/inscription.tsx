import { useLocalSearchParams, useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { MESSAGE_RULES_PATH, TERMS_PATH, TERMS_VERSION } from '../../../../shared/terms';
import { Keyboard, Pressable } from 'react-native';
import { AccountEntry } from '@/components/account-entry';
import { PublicLink, usePublicPortal } from '@/components/mobile-public-content';
import { Action, Copy, Field } from '@/components/ui';
import { api } from '@/lib/api';
import { configured } from '@/lib/config';
import { accountSignup, nativeSignupResult } from '@/lib/email-account';
import { requestConfirmationLink } from '@/lib/confirmation-link';
import { useSession } from '@/lib/session';

export default function Signup() {
  const router = useRouter();
  const { retour, profil } = useLocalSearchParams<{ retour?: string; profil?: string }>();
  const artisan = profil === 'artisan';
  const { bookingContact } = useSession();
  const { openPortal, portalError } = usePublicPortal();
  const prepared = retour === 'demande' ? bookingContact : null;
  const [firstName, setFirstName] = useState(prepared?.first_name ?? '');
  const [lastName, setLastName] = useState(prepared?.last_name ?? '');
  const [email, setEmail] = useState(prepared?.email ?? '');
  const [phone, setPhone] = useState(prepared?.phone ?? '');
  const [password, setPassword] = useState('');
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<'confirmation_required' | 'sign_in_required' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [resent, setResent] = useState(false);
  const lock = useRef(false);
  const login = () => router.replace({ pathname: '/connexion', params: retour === 'interventions' || retour === 'demande' ? { retour } : {} });

  async function submit() {
    if (lock.current || !configured) return;
    const input = accountSignup.safeParse({ terms_version: accepted ? TERMS_VERSION : undefined, first_name: firstName, last_name: lastName, email, phone, password });
    if (!input.success) {
      setError(input.error.issues[0].message);
      return;
    }
    if (prepared && input.data.email !== prepared.email) {
      setError('Utilisez l’adresse e-mail renseignée dans votre demande.');
      return;
    }
    lock.current = true;
    setBusy(true);
    setError(null);
    Keyboard.dismiss();
    try {
      const response = await api('/api/auth/native-signup', nativeSignupResult, {
        method: 'POST', body: { ...input.data, role: artisan ? 'artisan' : 'client' },
      });
      setStatus(response.status);
      setPassword('');
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : 'Inscription indisponible.');
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function resend() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError(null);
    try {
      await requestConfirmationLink(email);
      setResent(true);
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : 'Envoi indisponible. Réessayez.');
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return <AccountEntry title={status === 'confirmation_required' ? 'Vérifiez votre boîte e-mail' : status ? 'Connectez-vous' : artisan ? 'Créer un compte artisan' : 'Créer un compte'}
    description={status === 'confirmation_required'
      ? 'Ouvrez le lien de confirmation dans votre navigateur, puis revenez vous connecter dans l’application. Aucun e-mail ? Vous avez peut-être déjà un compte avec cette adresse : connectez-vous ou utilisez « Mot de passe oublié ».'
      : status ? 'Votre accès est prêt. Connectez-vous dans l’application.'
      : artisan ? 'Après connexion, complétez votre candidature : elle est examinée avant toute mission.'
      : 'Inscrivez-vous avec votre adresse e-mail pour retrouver vos commandes.'}>
    {status ? <>
      <Action label="Me connecter" onPress={login} />
      {status === 'confirmation_required' && (resent
        ? <Copy kind="muted">Si un compte attend sa confirmation avec cette adresse, un nouveau lien vient d’être envoyé.</Copy>
        : <Action secondary label={busy ? 'Envoi…' : 'Renvoyer le lien'} disabled={busy} onPress={() => void resend()} />)}
      {error && <Copy kind="error">{error}</Copy>}
    </> : <>
      <Field label="Prénom" value={firstName} onChangeText={setFirstName} autoComplete="given-name" maxLength={60} editable={!busy} />
      <Field label="Nom" value={lastName} onChangeText={setLastName} autoComplete="family-name" maxLength={60} editable={!busy} />
      <Field label="Adresse e-mail" value={email} onChangeText={setEmail} autoComplete="email" keyboardType="email-address"
        autoCapitalize="none" autoCorrect={false} maxLength={254} editable={!busy && !prepared} />
      <Field label="Téléphone de contact (obligatoire)" value={phone} onChangeText={setPhone} autoComplete="tel"
        keyboardType="phone-pad" maxLength={40} editable={!busy} placeholder="+596 ou +590…" />
      <Field label="Mot de passe" value={password} onChangeText={setPassword} autoComplete="new-password"
        secureTextEntry autoCapitalize="none" maxLength={128} editable={!busy} returnKeyType="done" onSubmitEditing={() => void submit()} />
      <PublicLink label="Conditions d’utilisation" onPress={() => openPortal(TERMS_PATH)} />
      <PublicLink label="Règles des messages" onPress={() => openPortal(MESSAGE_RULES_PATH)} />
      <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: accepted, disabled: busy }}
        accessibilityLabel="J’accepte les conditions d’utilisation et les règles des messages"
        disabled={busy} onPress={() => setAccepted(value => !value)} style={{ minHeight: 48, justifyContent: 'center' }}>
        <Copy>{accepted ? '☑' : '☐'} J’accepte les conditions d’utilisation et les règles des messages.</Copy>
      </Pressable>
      {(error || !configured) && <Copy kind="error">{error ?? 'L’environnement mobile n’est pas configuré.'}</Copy>}
      <Action label={busy ? 'Inscription…' : 'Créer mon compte'} disabled={busy || !configured} onPress={() => void submit()} />
      <Copy kind="muted">Vos données servent à créer votre compte et à traiter vos {artisan ? 'missions' : 'demandes'}.</Copy>
      <PublicLink label="Consulter la confidentialité" onPress={() => openPortal('/confidentialite')} />
      {portalError && <Copy kind="error">{portalError}</Copy>}
      <PublicLink label="J’ai déjà un compte" onPress={login} />
    </>}
  </AccountEntry>;
}
