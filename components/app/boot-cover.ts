// Démarrage de l’accueil. Le serveur envoie l’accueil complet ; une personne connectée, ou qui arrive
// avec un lien précis (#… ou retour de paiement), verrait donc l’accueil avant son écran. Le script
// ci-dessous pose `data-boot-wait` sur <html> AVANT le premier affichage : l’indicateur de chargement
// remplace alors l’accueil jusqu’à la fin du démarrage (règles « boot-cover » de app/globals.css).
export const BOOT_WAIT_ATTRIBUTE = "data-boot-wait";
const RETURN_PARAMS = /[?&](?:payment|connect|booking_return|auth)=/;
const SESSION_COOKIE = /(?:^|;\s*)sb-[^=;]+-auth-token(?:\.\d+)?=/;

export const bootWaits = (hash: string, search: string, cookie: string): boolean =>
  hash.length > 1 || RETURN_PARAMS.test(search) || SESSION_COOKIE.test(cookie);

/** Même règle après une navigation interne, quand le script de la page n’a pas été rejoué. */
export function syncBootWait() {
  document.documentElement.toggleAttribute(BOOT_WAIT_ATTRIBUTE, bootWaits(window.location.hash, window.location.search, document.cookie));
}

/** Contenu constant ; reprend bootWaits (l’égalité est vérifiée par tests/ui/public-boot.test.ts). */
export const BOOT_WAIT_SCRIPT =
  `(function(){try{var l=window.location;if(l.hash.length>1||${RETURN_PARAMS}.test(l.search)||${SESSION_COOKIE}.test(document.cookie))` +
  `document.documentElement.setAttribute("${BOOT_WAIT_ATTRIBUTE}","")}catch(e){}})();`;
