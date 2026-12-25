import { useRef, useState } from 'react';
import { View } from 'react-native';
import { z } from 'zod';
import { Action, Card, Copy, Field, ReadState } from '@/components/ui';
import { ApiFailure, api, useResource } from '@/lib/api';

const saved = z.object({ review: z.unknown() });
const own = z.object({ review: z.object({ rating: z.number(), body: z.string() }).nullable() });

export function ReviewForm({ id, token, actor }: { id: string; token: string; actor: string }) {
  const read = useResource(`/api/reviews?intervention_id=${id}`, own, token, actor);
  const [rating, setRating] = useState(0), [body, setBody] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const lock = useRef(false);
  async function send() {
    if (lock.current || !rating) return;
    lock.current = true; setBusy(true); setError(null);
    try {
      await api('/api/reviews', saved, { token, method: 'POST', body: { intervention_id: id, rating, body: body.trim() } });
      setDone('Merci, votre avis est enregistré.');
    } catch (issue) {
      if (issue instanceof ApiFailure && issue.status === 409) setDone(issue.message);
      else setError(issue instanceof Error ? issue.message : 'Votre avis n’a pas pu être enregistré.');
    } finally { lock.current = false; setBusy(false); }
  }
  if (done) return <Card><Copy kind="subtitle">Votre avis</Copy><Copy>{done}</Copy></Card>;
  if (!read.data) return <Card><Copy kind="subtitle">Votre avis</Copy><ReadState loading={read.loading} error={read.error} onRetry={read.reload} /></Card>;
  if (read.data.review) return <Card><Copy kind="subtitle">Votre avis</Copy><Copy>{read.data.review.rating} sur 5</Copy>{read.data.review.body ? <Copy>{read.data.review.body}</Copy> : null}</Card>;
  return <Card>
    <Copy kind="subtitle">Donner votre avis</Copy>
    <Copy kind="muted">{rating ? `Note choisie : ${rating} sur 5` : 'Choisissez une note de 1 à 5.'}</Copy>
    <View style={{ gap: 8 }}>
      {[5, 4, 3, 2, 1].map(value => <Action key={value} secondary={rating !== value} label={`${value} sur 5`} disabled={busy} onPress={() => setRating(value)} />)}
    </View>
    <Field label="Commentaire (facultatif)" value={body} onChangeText={setBody} maxLength={2000} multiline />
    {error && <Copy kind="error">{error}</Copy>}
    <Action label={busy ? 'Envoi…' : 'Envoyer mon avis'} disabled={busy || !rating} onPress={() => void send()} />
  </Card>;
}
