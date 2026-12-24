# Fonctions partagées. Ne se lance pas seul.
set -euo pipefail
ICI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RACINE="$(cd "$ICI/.." && pwd)"
ENV_FICHIER="${ENV_FICHIER:-$ICI/.env}"
erreur() { echo "✗ $*" >&2; exit 1; }
lire_env() { grep -E "^$1=" "$ENV_FICHIER" | tail -1 | cut -d= -f2-; }
dc() { docker compose --project-directory "$ICI" --env-file "$ENV_FICHIER" -f "$ICI/compose.yaml" ${COMPOSE_LOCAL:+-f "$COMPOSE_LOCAL"} "$@"; }
sql() { dc exec -T base psql -X -q -v ON_ERROR_STOP=1 -U postgres -h 127.0.0.1 -d postgres "$@"; }
b64url() { openssl enc -base64 -A | tr '+/' '-_' | tr -d '='; }
jeton() { # rôle, secret : jeton de service signé, dix ans
  local corps signature maintenant; maintenant=$(date +%s)
  corps="$(printf '{"alg":"HS256","typ":"JWT"}' | b64url).$(printf '{"role":"%s","iss":"domdepannage","iat":%s,"exp":%s}' "$1" "$maintenant" $((maintenant + 315360000)) | b64url)"
  signature="$(printf %s "$corps" | openssl dgst -binary -sha256 -hmac "$2" | b64url)"
  printf '%s.%s' "$corps" "$signature"
}
