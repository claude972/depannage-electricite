# shellcheck shell=bash
# Fonctions partagées. Ne se lance pas seul.
set -euo pipefail
ICI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RACINE="$(cd "$ICI/.." && pwd)"
# Secrets et sauvegardes vivent hors du code (/opt/domdepannage/etat) : une mise à jour ne peut pas les effacer.
if [ -z "${ETAT:-}" ]; then ETAT="$ICI"; [ ! -d "$RACINE/../etat" ] || ETAT="$(cd "$RACINE/../etat" && pwd)"; fi
ENV_FICHIER="${ENV_FICHIER:-$ETAT/.env}"
DOSSIER_SAUVEGARDES="${DOSSIER_SAUVEGARDES:-$ETAT/sauvegardes}"
export FICHIER_SECRETS_SITE="$ETAT/secrets-site.env"
erreur() { echo "✗ $*" >&2; exit 1; }
# Vide si le réglage manque : à l'appelant de dire ce qui manque.
lire_env() { { grep -E "^$1=" "$ENV_FICHIER" 2>/dev/null || true; } | tail -n 1 | cut -d= -f2-; }
ecrire_env() { # nom, valeur : remplace la ligne sans toucher aux autres, d'un seul coup
  local n; n="$(umask 077; mktemp "$ENV_FICHIER.XXXXXX")"
  { grep -vE "^$1=" "$ENV_FICHIER" || true; printf '%s=%s\n' "$1" "$2"; } > "$n" && mv "$n" "$ENV_FICHIER"
}
verrou() { # nom, attente en secondes ; un script lancé par un autre garde le verrou déjà pris
  [ "${VERROU_PRIS:-}" != "$1" ] || return 0
  command -v flock >/dev/null || return 0 # absent sur un Mac, présent sur le serveur
  case "$1" in installation) exec 9>"$ETAT/.$1.verrou"; flock -w "$2" 9 ;; sauvegarde) exec 8>"$ETAT/.$1.verrou"; flock -w "$2" 8 ;; *) exec 7>"$ETAT/.$1.verrou"; flock -w "$2" 7 ;; esac ||
    erreur "Une autre opération est en cours ($1). Réessayez quand elle sera finie."
  export VERROU_PRIS="$1"
}
exiger_place() { # dossier, Mo
  local libre; libre="$(df -Pm "$1" | awk 'NR==2 {print $4}')"
  [ "${libre:-0}" -ge "$2" ] || erreur "Il reste ${libre:-0} Mo libres sur le disque de $1 ; il en faut $2. Rien n'a été modifié."
}
# Adresse de la machine sur le réseau du Caddy partagé : on passe par elle au lieu de rejoindre ce réseau.
passerelle_partagee() {
  [ -z "$(lire_env PASSERELLE_PARTAGEE)" ] || return 0
  local p; p="$(docker network inspect "${RESEAU_PARTAGE:-edge}" --format '{{(index .IPAM.Config 0).Gateway}}')"
  [ -n "$p" ] || erreur "passerelle du réseau partagé introuvable"
  ecrire_env PASSERELLE_PARTAGEE "$p"
}
version_de() { cat "$1/VERSION" 2>/dev/null || echo local; }
derniere_sauvegarde() { { ls -1 "$DOSSIER_SAUVEGARDES"/domdepannage-*.tar.chiffre 2>/dev/null || true; } | sort | tail -n 1; }
dc() { docker compose --project-directory "$ICI" --env-file "$ENV_FICHIER" -f "$ICI/compose.yaml" ${COMPOSE_LOCAL:+-f "$COMPOSE_LOCAL"} "$@"; }
sql() { dc exec -T base psql -X -q -v ON_ERROR_STOP=1 -U postgres -h 127.0.0.1 -d postgres "$@"; }
sql_maitre() { dc exec -T base psql -X -q -v ON_ERROR_STOP=1 -U supabase_admin -h 127.0.0.1 -d postgres "$@"; }
# Un mot de passe par service. Rejouable : la base suit toujours les réglages. Rien ne passe par la ligne de commande ni par les journaux.
mots_de_passe_base() {
  local commun paire cle valeur; commun="$(lire_env POSTGRES_PASSWORD)"; [ -n "$commun" ] || erreur "POSTGRES_PASSWORD manque dans $ENV_FICHIER."
  { echo "set log_statement='none'; set log_min_duration_statement=-1; set log_min_error_statement='panic';"
    for paire in postgres:POSTGRES_PASSWORD supabase_admin:POSTGRES_PASSWORD supabase_auth_admin:MDP_COMPTES authenticator:MDP_API supabase_storage_admin:MDP_FICHIERS; do
      cle="${paire#*:}"; valeur=
      # Une version antérieure (revenir.sh) ne connaît que le mot de passe commun.
      ! grep -q "$cle" "$ICI/compose.yaml" || valeur="$(lire_env "$cle")"
      printf "alter user %s with password '%s';\n" "${paire%%:*}" "${valeur:-$commun}"
    done; } | sql_maitre -f - >/dev/null
}
# Nombre de lignes de chaque table : sert à prouver qu'une sauvegarde se restaure.
COMPTAGE_SQL="select format('%I.%I',n.nspname,c.relname)||' '||(xpath('/row/n/text()',query_to_xml(format('select count(*) n from %I.%I',n.nspname,c.relname),false,true,'')))[1]::text from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relkind='r' and c.relpersistence='p' and n.nspname !~ '^(pg_|information_schema|cron|net|_?realtime)'"
b64url() { openssl enc -base64 -A | tr '+/' '-_' | tr -d '='; }
jeton() { # rôle, secret : jeton de service signé, dix ans
  local corps signature maintenant; maintenant=$(date +%s)
  corps="$(printf '{"alg":"HS256","typ":"JWT"}' | b64url).$(printf '{"role":"%s","iss":"domdepannage","iat":%s,"exp":%s}' "$1" "$maintenant" $((maintenant + 315360000)) | b64url)"
  signature="$(printf %s "$corps" | openssl dgst -binary -sha256 -hmac "$2" | b64url)"
  printf '%s.%s' "$corps" "$signature"
}
