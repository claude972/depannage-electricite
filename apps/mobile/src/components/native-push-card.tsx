import { useRef, useState } from 'react';
import { Action, Card, Copy, ReadState } from '@/components/ui';
import { api, useResource } from '@/lib/api';
import { devicePushToken, NATIVE_PUSH_PATH, nativePushState } from '@/lib/native-push';

export function NativePushCard({ token, disabled, enablePreference, onChanged }: {
  token: string; disabled: boolean; enablePreference: () => Promise<void>; onChanged: () => void;
}) {
  const state = useResource(NATIVE_PUSH_PATH, nativePushState, token);
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const lock = useRef(false);
  async function change(enable: boolean) {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError(null);
    try {
      if (enable) {
        const device = await devicePushToken();
        await enablePreference();
        await api(NATIVE_PUSH_PATH, nativePushState, { token, method: 'POST', body: { action: 'register', ...device } });
        onChanged();
      } else await api(NATIVE_PUSH_PATH, nativePushState, { token, method: 'POST', body: { action: 'remove' } });
    } catch (issue) { setError(issue instanceof Error ? issue.message : 'Réglage indisponible. Réessayez.'); }
    finally { lock.current = false; setBusy(false); state.reload(); }
  }
  const active = state.data?.device === 'current';
  return <Card>
    <Copy kind="subtitle">Notifications sur ce téléphone</Copy>
    <ReadState loading={state.loading && !state.data} error={state.error} onRetry={state.reload} />
    {error && <Copy kind="error">{error}</Copy>}
    {state.data && !state.data.available && <Copy kind="muted">Les notifications du téléphone sont momentanément indisponibles.</Copy>}
    {state.data?.available && <>
      <Copy kind="muted">{active ? 'Ce téléphone reçoit vos notifications.' : state.data.device === 'other' ? 'Un autre téléphone reçoit vos notifications. L’activer ici le remplacera.' : 'Soyez prévenu dès qu’une notification arrive dans votre espace. Ce téléphone remplacera le navigateur éventuellement choisi.'}</Copy>
      <Action secondary={active} disabled={busy || disabled} label={busy ? 'Mise à jour…' : active ? 'Désactiver sur ce téléphone' : 'Activer sur ce téléphone'} onPress={() => void change(!active)} />
    </>}
  </Card>;
}
