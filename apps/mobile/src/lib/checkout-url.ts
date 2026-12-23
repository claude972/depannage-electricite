/** Une version de test n'ouvre que des sessions Stripe de test, une version publiée que des sessions réelles. */
export function trustedCheckoutUrl(value: string, mode: 'live' | 'test'): string | null {
  try {
    const url = new URL(value);
    const session = mode === 'live' ? /(?:^|\/)cs_live_/ : /(?:^|\/)cs_test_/;
    return url.origin === 'https://checkout.stripe.com' && session.test(url.pathname) && !url.username && !url.password
      ? url.toString() : null;
  } catch { return null; }
}
