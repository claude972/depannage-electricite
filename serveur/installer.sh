#!/usr/bin/env bash
# Installe ou met à jour. Rejouable : les secrets existants ne sont jamais réécrits.
#   HOTE_SITE=… HOTE_API=… ./installer.sh
# Ordre : construire, sauvegarder, migrer, basculer. Une construction ou une sauvegarde ratée ne change rien au site en service.
. "$(dirname "$0")/commun.sh"
verrou installation 0
if [ ! -f "$ENV_FICHIER" ]; then
  : "${HOTE_SITE:?adresse du site}" "${HOTE_API:?adresse de l’API}"
  SECRET="$(openssl rand -hex 32)"
  ( umask 077; cat > "$ENV_FICHIER" <<FIN
HOTE_SITE=$HOTE_SITE
HOTE_API=$HOTE_API
PORT_LOCAL=${PORT_LOCAL:-8470}
APP_ENVIRONMENT=${APP_ENVIRONMENT:-production}
POSTGRES_PASSWORD=$(openssl rand -hex 24)
JWT_SECRET=$SECRET
ANON_KEY=$(jeton anon "$SECRET")
SERVICE_ROLE_KEY=$(jeton service_role "$SECRET")
CLE_PUBLIQUE=sb_publishable_$(openssl rand -hex 16)
NOTIFICATION_DELIVERY_SECRET=$(openssl rand -hex 32)
REALTIME_ENC_KEY=$(openssl rand -hex 8)
SECRET_KEY_BASE=$(openssl rand -hex 32)
RELEASE_COOKIE=$(openssl rand -hex 20)
CLE_SAUVEGARDE=$(openssl rand -hex 32)
FIN
  )
  echo "✓ Secrets créés dans $ENV_FICHIER"
fi
ecrire_env PLATFORM_FEE_BPS 1500
[ -n "$(lire_env ARTISAN_COLLECTION_SECRET)" ] || ecrire_env ARTISAN_COLLECTION_SECRET "$(openssl rand -hex 32)"
passerelle_partagee
ANCIENNE="$(lire_env VERSION_SITE)"; ANCIENNE="${ANCIENNE:-local}"
NOUVELLE="$(version_de "$RACINE")"
export VERSION_SITE="$NOUVELLE"

# Une porte qui refuse son fichier couperait le site et l'API à son redémarrage : on le sait avant de toucher à quoi que ce soit.
REFUS="$(dc run --rm --no-deps -T porte caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile </dev/null 2>&1)" ||
  { printf '%s\n' "$REFUS" | tail -n 5 >&2; erreur "Le fichier de la porte (serveur/Caddyfile) est refusé. Rien n'a été modifié."; }
DOCKER_DOSSIER="$(docker info --format '{{.DockerRootDir}}' 2>/dev/null || true)"
[ -d "$DOCKER_DOSSIER" ] || DOCKER_DOSSIER="$ETAT"
exiger_place "$DOCKER_DOSSIER" "${PLACE_CONSTRUCTION_MO:-5000}"
dc build site || erreur "Le site ne se construit pas. Rien n'a été modifié : l'ancienne version reste en service."

dc up -d --wait --no-recreate base
if [ "$(sql -At -c "select to_regclass('supabase_migrations.schema_migrations') is not null")" = t ]; then
  dc up -d --wait --no-recreate fichiers
  COPIE_EXTERNE_FACULTATIVE=1 "$ICI/sauvegarder.sh" || erreur "La sauvegarde a échoué. La base et le site n'ont pas été modifiés."
fi
for nom in MDP_COMPTES MDP_API MDP_FICHIERS; do [ -n "$(lire_env $nom)" ] || ecrire_env $nom "$(openssl rand -hex 24)"; done
mots_de_passe_base
dc up -d --wait base comptes fichiers api
"$ICI/schema.sh" || erreur "La base n'a pas pu être mise à jour ; l'ancienne version du site reste en service. Sauvegarde : $(derniere_sauvegarde)"

abandonner() { # motif : le site précédent repart ; la base, elle, ne revient pas en arrière
  if [ "$ANCIENNE" != "$NOUVELLE" ] && docker image inspect "domdepannage-site:$ANCIENNE" >/dev/null 2>&1; then
    VERSION_SITE="$ANCIENNE" dc up -d --no-build --no-deps --wait site && echo "L'ancienne version du site est de nouveau en service. Pour remettre aussi son code : serveur/revenir.sh"
  fi
  erreur "La mise à jour a échoué : $1."
}
dc up -d --wait || abandonner "un service ne démarre pas"
# Une porte déjà allumée ne relit son fichier qu'en redémarrant.
dc restart porte
# Le chemin entier, comme un visiteur : la porte, le site, puis la base.
sante() { for _ in 1 2 3 4 5 6 7 8 9 10; do
  ! dc exec -T porte wget -q -T 5 -O /dev/null --header "Host: $(lire_env HOTE_SITE)" http://127.0.0.1/api/health </dev/null || return 0; sleep "${PAUSE:-3}"; done; return 1; }
sante || abandonner "le site ne répond pas par la porte, ou ne joint pas la base"
ecrire_env VERSION_SITE "$NOUVELLE"

# Ménage : la version en service et la précédente restent. Seules des images de ce projet sont retirées ; le cache commun du serveur n'est pas touché.
GARDEE="$(version_de "$RACINE/../precedent")"
docker image ls domdepannage-site --format '{{.Tag}}' | while IFS= read -r t; do
  case "$t" in "$NOUVELLE"|"$ANCIENNE"|"$GARDEE"|'<none>') ;; *) docker image rm "domdepannage-site:$t" >/dev/null || true ;; esac
done
docker image prune -f --filter label=com.docker.compose.project=domdepannage >/dev/null || true
"$ICI/minuteurs.sh" || echo "✗ Les tâches automatiques (sauvegarde, essai, surveillance) n'ont pas pu être posées." >&2
dc ps --format '{{.Service}}\t{{.Status}}'
echo "✓ Version $NOUVELLE en service"
