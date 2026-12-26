#!/usr/bin/env bash
# Crée au besoin trois comptes d'essai puis déroule une demande jusqu'au devis accepté.
# Les mots de passe sont tirés au sort et restent dans comptes-essai.env, sur le serveur.
#   ./essai-parcours.sh --nettoyer   ferme les comptes et les dossiers d'essai, puis passe le serveur en production
. "$(dirname "$0")/commun.sh"
F="$ETAT/comptes-essai.env"
# Un artisan fictif disponible recevrait les demandes de vrais clients.
masquer_artisan() { sql -c "update public.artisan_profiles set available=false where available and user_id in (select id from auth.users where email='artisan@essai.domdepannage.invalid')"; }

if [ "${1:-}" = --nettoyer ]; then
  sql_maitre -f - < "$ICI/essai-nettoyer.sql"
  echo "✓ Artisan d'essai retiré, dossiers d'essai annulés"
  RESTE="$(sql -At -c "select string_agg(id::text,' ') from public.interventions where status not in ('paid','cancelled') and artisan_id in (select id from auth.users where email='artisan@essai.domdepannage.invalid')")"
  [ -z "$RESTE" ] || echo "! À réattribuer dans l'administration, ces dossiers étaient confiés à l'artisan d'essai : $RESTE" >&2
  [ "$(sql -At -c "select exists(select 1 from public.profiles p join auth.users u on u.id=p.id where p.role='admin' and u.email is distinct from 'admin@essai.domdepannage.invalid')")" = t ] ||
    erreur "L'administrateur d'essai est encore le seul. Créez le vôtre avec serveur/administrateur.sh, puis relancez cette commande."
  sql_maitre -f - < "$ICI/essai-fermer-comptes.sql"
  rm -f "$F"; ecrire_env APP_ENVIRONMENT production
  dc up -d --no-build --no-deps --wait site
  echo "✓ Comptes d'essai fermés. Le serveur est en production : l'essai de parcours n'y est plus possible."
  exit 0
fi

[ "$(lire_env APP_ENVIRONMENT)" = recette ] || erreur "Réservé à la recette : ce serveur est ouvert au public."
[ -f "$F" ] || ( umask 077; for r in client artisan admin; do R="$(echo $r | tr a-z A-Z)"
  printf '%s_EMAIL=%s@essai.domdepannage.invalid\n%s_MOT_DE_PASSE=Essai-%s\n' "$R" "$r" "$R" "$(openssl rand -hex 12)"; done > "$F" )
trap 'masquer_artisan || echo "✗ L'"'"'artisan d'"'"'essai est peut-être encore disponible : lancez essai-parcours.sh --nettoyer." >&2' EXIT
docker exec -i --env-file "$F" -e SITE="https://$(lire_env HOTE_SITE)" -e API="https://$(lire_env HOTE_API)" -e CLE="$(lire_env CLE_PUBLIQUE)" \
  domdepannage-site-1 node --input-type=module < "$ICI/essai-parcours.mjs"
