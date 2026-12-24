#!/usr/bin/env bash
# Crée au besoin trois comptes d'essai puis déroule une demande jusqu'au devis accepté.
# Les mots de passe sont tirés au sort et restent dans comptes-essai.env, sur le serveur.
. "$(dirname "$0")/commun.sh"
[ "$(lire_env APP_ENVIRONMENT)" = recette ] || erreur "réservé à la recette"
F="$ICI/comptes-essai.env"
[ -f "$F" ] || ( umask 077; for r in client artisan admin; do R="$(echo $r | tr a-z A-Z)"
  printf '%s_EMAIL=%s@essai.domdepannage.invalid\n%s_MOT_DE_PASSE=Essai-%s\n' "$R" "$r" "$R" "$(openssl rand -hex 12)"; done > "$F" )
docker exec -i --env-file "$F" -e SITE="https://$(lire_env HOTE_SITE)" -e API="https://$(lire_env HOTE_API)" -e CLE="$(lire_env CLE_PUBLIQUE)" \
  domdepannage-site-1 node --input-type=module < "$ICI/essai-parcours.mjs"
