#!/usr/bin/env bash
# Installe ou met à jour. Rejouable : les secrets existants ne sont jamais réécrits.
#   HOTE_SITE=… HOTE_API=… ./installer.sh
. "$(dirname "$0")/commun.sh"
if [ ! -f "$ENV_FICHIER" ]; then
  : "${HOTE_SITE:?adresse du site}" "${HOTE_API:?adresse de l’API}"
  SECRET="$(openssl rand -hex 32)"
  ( umask 077; cat > "$ENV_FICHIER" <<FIN
HOTE_SITE=$HOTE_SITE
HOTE_API=$HOTE_API
PORT_LOCAL=${PORT_LOCAL:-8470}
APP_ENVIRONMENT=${APP_ENVIRONMENT:-recette}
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
  echo "✓ Secrets créés dans serveur/.env"
fi
# Adresse de la machine sur le réseau du Caddy partagé : on passe par elle au lieu de rejoindre ce réseau.
if ! grep -q '^PASSERELLE_PARTAGEE=' "$ENV_FICHIER"; then
  P="$(docker network inspect "${RESEAU_PARTAGE:-edge}" --format '{{(index .IPAM.Config 0).Gateway}}')"
  [ -n "$P" ] || erreur "passerelle du réseau partagé introuvable"
  echo "PASSERELLE_PARTAGEE=$P" >> "$ENV_FICHIER"
fi
dc up -d --wait base comptes fichiers
"$ICI/schema.sh"
dc build site
dc up -d --wait
# Une porte déjà allumée ne relit son fichier qu'en redémarrant.
dc restart porte
dc ps --format '{{.Service}}\t{{.Status}}'
