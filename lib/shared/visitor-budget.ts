/**
 * Budget d’appels par adresse de visiteur, en mémoire bornée : 3 par seconde et 60 par minute par défaut.
 * L’adresse n’est lue que derrière notre porte, qui l’écrase (serveur/Caddyfile) ; sinon seul le
 * plafond commun de l’appelant s’applique. Rien n’est écrit ni journalisé.
 */
export function visitorBudget({ perSecond = 3, perMinute = 60, maxVisitors = 5000, now = Date.now } = {}) {
  const visitors = new Map<string, { minute: number; calls: number; second: number; burst: number }>();
  return (request: Request): boolean => {
    const address = process.env.TRUSTED_PROXY === "1" ? request.headers.get("x-real-ip") : null;
    if (!address) return true;
    const second = Math.floor(now() / 1000), minute = Math.floor(second / 60);
    const seen = visitors.get(address);
    const entry = seen?.minute === minute ? seen : { minute, calls: 0, second, burst: 0 };
    if (entry.second !== second) { entry.second = second; entry.burst = 0; }
    if (entry.calls >= perMinute || entry.burst >= perSecond) return false;
    entry.calls++; entry.burst++;
    // Reinserted last: the first key is always the visitor unseen for the longest time.
    visitors.delete(address); visitors.set(address, entry);
    if (visitors.size > maxVisitors) visitors.delete(visitors.keys().next().value!);
    return true;
  };
}
