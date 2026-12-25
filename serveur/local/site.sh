#!/usr/bin/env bash
# Lance le site construit, relié à la copie locale. « --construire » le construit seulement.
L="$(cd "$(dirname "$0")" && pwd)"; export ENV_FICHIER="$L/../local.env"; . "$L/../commun.sh"; cd "$RACINE"
export NEXT_PUBLIC_SUPABASE_URL="https://$(lire_env HOTE_API)" NEXT_PUBLIC_APP_URL="https://$(lire_env HOTE_SITE)" \
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY="$(lire_env CLE_PUBLIQUE)" SUPABASE_SERVICE_ROLE_KEY="$(lire_env SERVICE_ROLE_KEY)" \
  NOTIFICATION_DELIVERY_SECRET="$(lire_env NOTIFICATION_DELIVERY_SECRET)" NODE_EXTRA_CA_CERTS="$L/../local-autorite.crt" \
  TRUSTED_PROXY=1 APP_ENVIRONMENT=recette PLATFORM_FEE_BPS=1000 WARRANTY_REQUESTS_ENABLED=true \
  PUBLIC_CALLBACK_INTAKE_ENABLED=true NEXT_TELEMETRY_DISABLED=1 SMTP_HOST=127.0.0.1 SMTP_PORT=1025 SMTP_EXPEDITEUR=essai@domdepannage.test \
  PORT_ECOUTE=3190 ADRESSE_ECOUTE=127.0.0.1
if [ "${1:-}" = --construire ]; then exec npm run build; fi
export NODE_ENV=production
exec node serveur/site.mjs
