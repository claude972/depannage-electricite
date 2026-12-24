#!/usr/bin/env bash
# Relie les deux adresses au Caddy partagé du serveur. Rejouable ; revient en arrière si l'essai échoue.
. "$(dirname "$0")/commun.sh"
D=/opt/stack/infra/caddy; F=$D/Caddyfile; LIGNE='import /etc/caddy/domdepannage.caddy'
! grep -qxF "$LIGNE" "$F" || { echo "déjà relié"; exit 0; }
COPIE="$F.avant-domdepannage-$(date +%Y%m%d-%H%M%S)"; cp -p "$F" "$COPIE"; echo "copie : $COPIE"
C=(docker exec stack-caddy-1 caddy)
retour() { cat "$COPIE" > "$F"; rm -f "$D/domdepannage.caddy"; "${C[@]}" reload --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1 || true; erreur "remis comme avant"; }
printf '%s, %s {\n\treverse_proxy domdepannage-porte:80\n}\n' "$(lire_env HOTE_SITE)" "$(lire_env HOTE_API)" > "$D/domdepannage.caddy"
chown ops:ops "$D/domdepannage.caddy"
printf '\n%s\n' "$LIGNE" >> "$F"
"${C[@]}" validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1 || retour
"${C[@]}" reload --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1 || retour
echo "✓ relié"
