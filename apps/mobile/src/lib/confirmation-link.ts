import { z } from 'zod';
import { api } from './api';
import { accountEmail } from './email-account';

const linkRequested = z.object({ status: z.literal('requested') }).strict();
/** Même réponse que l’adresse soit connue ou non : l’écran ne révèle jamais l’existence d’un compte. */
export async function requestConfirmationLink(email: string) {
  await api('/api/auth/resend-confirmation', linkRequested, { method: 'POST', body: { email: accountEmail.parse(email) } });
}
