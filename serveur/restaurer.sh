#!/usr/bin/env bash
# Relit une sauvegarde pour de vrai.
#   ./restaurer.sh [archive]            essai dans une pile à part, détruite ensuite ; le site n'est pas touché (chaque semaine)
#   ./restaurer.sh --en-place archive   remet le serveur dans l'état de l'archive, après confirmation
. "$(dirname "$0")/commun.sh"
EN_PLACE=; [ "${1:-}" != --en-place ] || { EN_PLACE=1; shift; }
ARCHIVE="${1:-}"
if [ -z "$ARCHIVE" ]; then [ -z "$EN_PLACE" ] || erreur "Indiquez l'archive à remettre en place."; ARCHIVE="$(derniere_sauvegarde)"; fi
[ -f "$ARCHIVE" ] || erreur "Archive introuvable : ${ARCHIVE:-aucune sauvegarde dans $DOSSIER_SAUVEGARDES}."
export CLE_SAUVEGARDE; CLE_SAUVEGARDE="${CLE_SAUVEGARDE:-$(lire_env CLE_SAUVEGARDE)}"
if [ -z "$CLE_SAUVEGARDE" ] && [ -n "$EN_PLACE" ]; then read -r -s -p "Clé de sauvegarde (rien ne s'affiche) : " CLE_SAUVEGARDE; echo; fi
[ -n "$CLE_SAUVEGARDE" ] || erreur "CLE_SAUVEGARDE manque dans $ENV_FICHIER."
if [ -n "$EN_PLACE" ]; then
  echo "La base et les fichiers actuels seront remplacés par ceux de $(basename "$ARCHIVE"). Le site sera coupé quelques minutes."
  read -r -p "Tapez RESTAURER pour continuer : " REPONSE; [ "$REPONSE" = RESTAURER ] || erreur "Rien n'a été modifié."
fi
# La pile d'essai sert dans les deux cas : un essai du dimanche ne doit pas vider le dossier d'une remise en place en cours.
# L'ordre compte : installer.sh, lancé à la fin, reconnaît le dernier verrou pris.
verrou essai 0
[ -z "$EN_PLACE" ] || verrou installation 0
umask 077; mkdir -p "$DOSSIER_SAUVEGARDES"
exiger_place "$DOSSIER_SAUVEGARDES" $(($(du -m "$ARCHIVE" | cut -f1) * 6 + ${RESERVE_MO:-1024}))

# Tout ce qui suit et détruit quelque chose nomme ce projet-là, jamais « domdepannage ».
essai() { docker compose -p domdepannage-essai --project-directory "$ICI" --env-file /dev/null -f "$ICI/essai-restauration.yaml" "$@"; }
ESSAI_OUVERT=
find "$DOSSIER_SAUVEGARDES" -maxdepth 1 -name '.restauration.*' -exec rm -rf {} +
TMP="$(mktemp -d "$DOSSIER_SAUVEGARDES/.restauration.XXXXXX")"
menage() { [ -z "$ESSAI_OUVERT" ] || essai down -v --remove-orphans >/dev/null 2>&1 || echo "✗ La pile d'essai domdepannage-essai n'a pas pu être retirée." >&2; rm -rf "$TMP"; }
trap menage EXIT
DEBUT=$(date +%s)
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:CLE_SAUVEGARDE -in "$ARCHIVE" 2>/dev/null | tar -xf - -C "$TMP" 2>/dev/null || erreur "L'archive ne s'ouvre pas : clé différente ou fichier abîmé."
for f in base.tar.gz reglages-base.tar fichiers.tar.gz env; do [ -s "$TMP/$f" ] || erreur "L'archive est incomplète ($f)."; done
export IMAGE_BASE; IMAGE_BASE="$(cat "$TMP/image-base" 2>/dev/null || sed -n 's/^ *image: *\(supabase\/postgres:.*\)$/\1/p' "$ICI/compose.yaml")"
remplir() { # essai ou dc : la copie physique remet la base, ses comptes et la clé de Vault
  gzip -dc "$TMP/base.tar.gz" | "$1" run --rm -T --no-deps --user root --entrypoint sh base -c 'set -e; cd /var/lib/postgresql/data; find . -mindepth 1 -delete; tar -xf -; chown -R postgres:postgres .; chmod 700 .'
  "$1" run --rm -T --no-deps --user root --entrypoint sh base -c 'set -e; cd /etc/postgresql-custom; find . -mindepth 1 -delete; tar -xf -' < "$TMP/reglages-base.tar"
}
interroger() { essai exec -T base psql -X -q -At -v ON_ERROR_STOP=1 -U supabase_admin -h 127.0.0.1 -d postgres -c "$1"; }

ESSAI_OUVERT=1; essai down -v --remove-orphans >/dev/null 2>&1 || true
remplir essai
gzip -dc "$TMP/fichiers.tar.gz" | essai run --rm -T --no-deps --user root --entrypoint sh base -c 'set -e; cd /restauration-fichiers; tar -xf -'
essai up -d --wait base || erreur "La base restaurée ne démarre pas."
interroger "$COMPTAGE_SQL" | LC_ALL=C sort > "$TMP/relus"
[ -s "$TMP/relus" ] || erreur "La base restaurée est vide."
if [ -f "$TMP/comptes" ]; then
  LC_ALL=C comm -23 "$TMP/comptes" "$TMP/relus" > "$TMP/ecarts"
  [ ! -s "$TMP/ecarts" ] || { cat "$TMP/ecarts" >&2; erreur "Ces tables n'ont pas le nombre de lignes attendu."; }
fi
[ "$(interroger "select count(*)=count(decrypted_secret) from vault.decrypted_secrets")" = t ] || erreur "La clé de Vault ne relit pas les secrets de la base."
OBJETS="$(interroger "select count(*) from storage.objects")"
FICHIERS="$(essai exec -T base sh -c 'find /restauration-fichiers -type f | wc -l' | tr -d ' ')"
[ "$FICHIERS" -ge "$OBJETS" ] || erreur "Il manque des pièces jointes : $OBJETS attendues, $FICHIERS fichiers retrouvés."
essai down -v --remove-orphans >/dev/null 2>&1; ESSAI_OUVERT=
RESULTAT="$(date '+%F %T') $(basename "$ARCHIVE") : $(wc -l < "$TMP/relus" | tr -d ' ') tables, $OBJETS pièces jointes, $(($(date +%s) - DEBUT)) s"
echo "$RESULTAT" >> "$ETAT/essais-restauration"
echo "✓ Sauvegarde relue et restaurée à part : $RESULTAT"
[ -n "$EN_PLACE" ] || exit 0

if [ ! -f "$ENV_FICHIER" ]; then
  # Serveur neuf : les réglages viennent de l'archive, sauf ce qui dépend de la machine.
  grep -vE '^(PASSERELLE_PARTAGEE|VERSION_SITE)=' "$TMP/env" > "$ENV_FICHIER"
  [ ! -f "$TMP/secrets-site.env" ] || [ -f "$FICHIER_SECRETS_SITE" ] || cp "$TMP/secrets-site.env" "$FICHIER_SECRETS_SITE"
elif [ -n "$(dc ps -aq base)" ] && ! COPIE_EXTERNE_FACULTATIVE=1 "$ICI/sauvegarder.sh"; then
  echo "✗ L'état actuel n'a pas pu être sauvegardé : il sera perdu." >&2
  read -r -p "Tapez SANS SAUVEGARDE pour continuer quand même : " REPONSE; [ "$REPONSE" = "SANS SAUVEGARDE" ] || erreur "Rien n'a été modifié."
fi
passerelle_partagee
trap 'menage; echo "✗ Restauration interrompue. Relancez la même commande ; les archives sont dans '"$DOSSIER_SAUVEGARDES"'." >&2' EXIT
dc stop
remplir dc
gzip -dc "$TMP/fichiers.tar.gz" | dc run --rm -T --no-deps --user root --entrypoint sh fichiers -c 'set -e; cd /var/lib/storage; find . -mindepth 1 -delete; tar -xf -'
dc up -d --wait base
mots_de_passe_base
trap menage EXIT
echo "✓ Base et fichiers remis en place. Remise en route du site…"
"$ICI/installer.sh"
echo "Reste à faire à la main : docs/EXPLOITATION_REPRISE.md, § 3 (paiements à rapprocher) et § 8 (effacements à rejouer)."
