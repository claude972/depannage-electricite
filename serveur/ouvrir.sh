#!/usr/bin/env bash
# Relie les deux adresses au Caddy partagé du serveur. Rejouable ; revient en arrière si l'essai échoue.
. "$(dirname "$0")/commun.sh"
D=/opt/stack/infra/caddy; F=$D/Caddyfile; M=$D/domdepannage.caddy; LIGNE='import /etc/caddy/domdepannage.caddy'
C=(docker exec stack-caddy-1 caddy)
for nom in PASSERELLE_PARTAGEE PORT_LOCAL HOTE_SITE HOTE_API; do [ -n "$(lire_env $nom)" ] || erreur "$nom manque dans $ENV_FICHIER ; rien n'a été modifié"; done
CIBLE="$(lire_env PASSERELLE_PARTAGEE):$(lire_env PORT_LOCAL)"
VOULU="$(printf '%s, %s {\n\treverse_proxy %s\n}' "$(lire_env HOTE_SITE)" "$(lire_env HOTE_API)" "$CIBLE")"
if grep -qxF "$LIGNE" "$F" && [ "$(cat "$M" 2>/dev/null)" = "$VOULU" ]; then echo "déjà relié"; exit 0; fi
docker exec stack-caddy-1 wget -q -T 5 -O /dev/null --header "Host: $(lire_env HOTE_SITE)" "http://$CIBLE/" ||
  erreur "le Caddy partagé ne joint pas $CIBLE ; rien n'a été modifié"
COPIE="$F.avant-domdepannage-$(date +%Y%m%d-%H%M%S)"; cp -p "$F" "$COPIE"; echo "copie : $COPIE"
ANCIEN="$(cat "$M" 2>/dev/null || true)"
retour() {
  cat "$COPIE" > "$F"
  if [ -n "$ANCIEN" ]; then printf '%s\n' "$ANCIEN" > "$M"; else rm -f "$M"; fi
  "${C[@]}" reload --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1 || true
  erreur "remis comme avant"
}
printf '%s\n' "$VOULU" > "$M"
chown ops:ops "$M"
grep -qxF "$LIGNE" "$F" || printf '\n%s\n' "$LIGNE" >> "$F"
"${C[@]}" validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1 || retour
"${C[@]}" reload --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1 || retour
echo "✓ relié"
