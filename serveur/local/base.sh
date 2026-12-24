#!/usr/bin/env bash
# Démarre la base, les comptes, l'API, les fichiers et le temps réel sur ce Mac. Rejouable.
L="$(cd "$(dirname "$0")" && pwd)"; export ENV_FICHIER="$L/../local.env" COMPOSE_LOCAL="$L/compose.yaml"
. "$L/../commun.sh"
if [ ! -f "$ENV_FICHIER" ]; then
  SECRET="$(openssl rand -hex 32)"
  ( umask 077; cat > "$ENV_FICHIER" <<FIN
HOTE_SITE=localhost:8443
HOTE_API=localhost:8444
PASSERELLE_PARTAGEE=127.0.0.1
APP_ENVIRONMENT=recette
LIMITE_EMAILS_HEURE=1000
POSTGRES_PASSWORD=$(openssl rand -hex 24)
JWT_SECRET=$SECRET
ANON_KEY=$(jeton anon "$SECRET")
SERVICE_ROLE_KEY=$(jeton service_role "$SECRET")
CLE_PUBLIQUE=sb_publishable_$(openssl rand -hex 16)
NOTIFICATION_DELIVERY_SECRET=$(openssl rand -hex 32)
REALTIME_ENC_KEY=$(openssl rand -hex 8)
SECRET_KEY_BASE=$(openssl rand -hex 32)
RELEASE_COOKIE=$(openssl rand -hex 20)
FIN
  )
fi
dc up -d --wait base comptes fichiers
"$ICI/schema.sh"
dc up -d
for _ in 1 2 3 4 5 6 7 8 9 10; do dc exec -T porte cat /data/caddy/pki/authorities/local/root.crt > "$L/../local-autorite.crt" 2>/dev/null && break; sleep 1; done
dc ps --format '{{.Service}} {{.Status}}'
