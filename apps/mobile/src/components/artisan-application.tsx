import { useEffect, useRef, useState } from 'react';
import { Alert } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { File } from 'expo-file-system';
import { z } from 'zod';
import { Action, Card, Copy, Field, ReadState } from '@/components/ui';
import { api, useResource } from '@/lib/api';
import { addedDay, applicationDossier, applicationForm, applicationHistory, credentialExpiry, credentialKinds, missingForSubmission, siretProblem, type ApplicationProfile } from '@/lib/artisan-application';
import { categories, fileSaved } from '@/lib/contracts';
import { prepareJpeg, selectLibraryPhoto } from '@/lib/photo-preparation';
import { createJpegUpload } from '@/lib/photo-upload';
import { applicationBlockerLabel } from '../../../../shared/artisan-application';

type Category = ApplicationProfile['categories'][number];
type Kind = keyof typeof credentialKinds;
const accepted = z.object({ artisan_profile: z.unknown() }), linked = z.object({ credential: z.unknown() });
const statuses = {
  draft: 'Brouillon : à envoyer pour examen.', submitted: 'Candidature envoyée : elle est en cours d’examen.',
  changes_requested: 'Des compléments sont demandés. Corrigez votre dossier puis renvoyez-le.',
  approved: 'Candidature approuvée.', suspended: 'Compte suspendu : contactez l’assistance.',
};
const day = (value: string) => value.slice(0, 10).split('-').reverse().join('/');

export function ArtisanApplication({ token, actor }: { token: string; actor: string }) {
  const dossier = useResource('/api/artisan', applicationDossier, token, actor);
  const current = dossier.data?.artisan_profile;
  const refused = Boolean(current?.refused_at);
  const explained = refused || current?.application_status === 'changes_requested' || current?.application_status === 'suspended';
  const reason = useResource(explained ? '/api/artisan/application-decisions' : null, applicationHistory, token, actor).data?.decisions[0]?.reason;
  const [form, setForm] = useState({ company_name: '', siret: '', legal_status: '', employee_count: '', address: '', postal_codes: '' });
  const [chosen, setChosen] = useState<Category[]>([]);
  const [kind, setKind] = useState<Kind>('registration'), [expiry, setExpiry] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), [notice, setNotice] = useState<string | null>(null);
  const lock = useRef(false), filled = useRef(false);
  useEffect(() => {
    if (!current || filled.current) return;
    filled.current = true;
    setForm({ company_name: current.company_name, siret: current.siret, legal_status: current.legal_status,
      employee_count: String(current.employee_count), address: current.address, postal_codes: current.postal_codes.join(', ') });
    setChosen(current.categories);
  }, [current]);
  const editable = Boolean(dossier.data) && !refused && (!current || current.application_status === 'draft' || current.application_status === 'changes_requested');
  const set = (key: keyof typeof form) => (value: string) => setForm(previous => ({ ...previous, [key]: value }));

  async function run(work: () => Promise<string | null>) {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError(null); setNotice(null);
    try { setNotice(await work()); }
    catch (issue) { setError(issue instanceof Error ? issue.message : 'Action indisponible. Réessayez.'); }
    finally { lock.current = false; setBusy(false); dossier.reload(); }
  }
  const siretIssue = siretProblem(form.siret, current?.siret);
  const missing = dossier.data ? missingForSubmission(dossier.data, form.siret) : [];
  function complete() {
    const input = applicationForm.safeParse({ ...form, categories: chosen });
    const issue = input.success ? siretIssue : input.error.issues[0].message;
    if (issue || !input.success) { setError(issue); return null; }
    return input.data;
  }
  function save() {
    const profile = complete();
    if (profile) void run(async () => {
      await api('/api/artisan', accepted, { token, method: 'POST', body: { action: 'save_profile', ...profile } });
      return 'Vos informations sont enregistrées. Votre candidature n’est pas encore envoyée.';
    });
  }
  function send() {
    const profile = complete();
    if (!profile) return;
    Alert.alert('Envoyer votre candidature ?', 'Votre dossier ne sera plus modifiable pendant son examen.', [
      { text: 'Revenir', style: 'cancel' },
      { text: 'Envoyer', onPress: () => void run(async () => {
        await api('/api/artisan', accepted, { token, method: 'POST', body: { action: 'save_profile', ...profile } });
        await api('/api/artisan', accepted, { token, method: 'POST', body: { action: 'submit_application' } });
        return 'Votre candidature est envoyée.';
      }) },
    ]);
  }
  function addCredential(source: 'camera' | 'library') {
    const expires = credentialExpiry(expiry);
    if (expires === undefined) { setError('Indiquez l’échéance au format JJ/MM/AAAA, ou laissez le champ vide.'); return; }
    void run(async () => {
      if (source === 'camera' && !(await ImagePicker.requestCameraPermissionsAsync()).granted) throw Error('Accès à l’appareil photo refusé.');
      const picked = source === 'camera' ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 1 }) : await selectLibraryPhoto();
      if (picked.canceled || !picked.assets[0]) return null;
      const asset = picked.assets[0];
      const photo = await prepareJpeg(asset.uri, Math.max(asset.width, asset.height) > 2000 ? [{ resize: asset.width >= asset.height ? { width: 2000 } : { height: 2000 } }] : []);
      const file = new File(photo.uri);
      try {
        const saved = await api('/api/documents', fileSaved, { token, method: 'POST', body: await createJpegUpload(null, file, `justificatif-${kind}.jpg`) });
        await api('/api/artisan', linked, { token, method: 'POST', body: { action: 'link_credential', document_id: saved.document.id, kind, expires_on: expires } });
      } finally { try { file.delete(); } catch { /* fichier temporaire déjà supprimé */ } }
      setExpiry('');
      return 'Justificatif ajouté.';
    });
  }
  if (!dossier.data) return <ReadState loading={dossier.loading} error={dossier.error} onRetry={dossier.reload} />;
  return <>
    {current && <Card>
      <Copy kind="label">{refused ? 'Votre candidature a été refusée par l’opérateur.' : statuses[current.application_status]}</Copy>
      {explained && reason && <Copy selectable>Motif : {reason}</Copy>}
      {refused && <Copy>Vous ne pouvez pas la renvoyer. Si vous pensez qu’il s’agit d’une erreur, écrivez à l’assistance.</Copy>}
    </Card>}
    {error && <Copy kind="error">{error}</Copy>}
    {notice && <Copy>{notice}</Copy>}
    <Card>
      <Copy kind="subtitle">Justificatifs</Copy>
      <Copy>Extrait Kbis ou inscription au registre, assurance responsabilité civile professionnelle, diplôme ou qualification en électricité : ces trois pièces, en cours de validité, sont nécessaires pour envoyer votre candidature.</Copy>
      {!dossier.data.credentials.length && <Copy kind="muted">Aucun justificatif ajouté.</Copy>}
      {dossier.data.credentials.map(item => <Copy key={item.id}>{credentialKinds[item.kind]} · ajouté le {addedDay(item.created_at)}{item.expires_on ? ` · échéance ${day(item.expires_on)}` : ''}</Copy>)}
      {(Object.keys(credentialKinds) as Kind[]).map(value => <Action key={value} secondary selected={kind === value} disabled={busy} label={credentialKinds[value]} onPress={() => setKind(value)} />)}
      <Field label="Échéance (JJ/MM/AAAA, facultatif)" value={expiry} onChangeText={setExpiry} maxLength={10} editable={!busy} />
      <Action secondary label="Photographier la pièce" disabled={busy} onPress={() => addCredential('camera')} />
      <Action secondary label="Choisir une photo de la pièce" disabled={busy} onPress={() => addCredential('library')} />
    </Card>
    <Card>
      <Copy kind="subtitle">Votre entreprise</Copy>
      <Field label="Nom de l’entreprise" value={form.company_name} onChangeText={set('company_name')} maxLength={160} editable={editable && !busy} />
      <Field label="SIRET" value={form.siret} onChangeText={set('siret')} keyboardType="number-pad" maxLength={18} editable={editable && !busy} />
      {editable && siretIssue && form.siret.replace(/\s/g, '').length >= 14 && <Copy kind="error">{siretIssue}</Copy>}
      <Field label="Forme juridique (facultatif)" value={form.legal_status} onChangeText={set('legal_status')} maxLength={80} editable={editable && !busy} />
      <Field label="Nombre de salariés" value={form.employee_count} onChangeText={set('employee_count')} keyboardType="number-pad" maxLength={6} editable={editable && !busy} />
      <Field label="Adresse" value={form.address} onChangeText={set('address')} maxLength={500} editable={editable && !busy} />
      <Field label="Codes postaux d’intervention, séparés par des virgules" value={form.postal_codes} onChangeText={set('postal_codes')} editable={editable && !busy} />
      <Copy>Types d’intervention</Copy>
      {(Object.keys(categories) as Category[]).map(value => <Action key={value} secondary selected={chosen.includes(value)} disabled={busy || !editable} label={categories[value]}
        onPress={() => setChosen(previous => previous.includes(value) ? previous.filter(item => item !== value) : [...previous, value])} />)}
      {editable && missing.length > 0 && <>
        <Copy kind="label">Avant l’envoi, il reste à corriger :</Copy>
        {missing.map(code => <Copy key={code}>• {applicationBlockerLabel(code)}</Copy>)}
        <Action label={busy ? 'Enregistrement…' : 'Enregistrer mes informations'} disabled={busy} onPress={save} />
      </>}
      {editable && !missing.length && <Action label={busy ? 'Envoi…' : 'Envoyer ma candidature'} disabled={busy} onPress={send} />}
    </Card>
  </>;
}
