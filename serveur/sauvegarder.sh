#!/usr/bin/env bash
# Copie complète et chiffrée : base, pièces jointes, clé de Vault et réglages. Lancée chaque nuit (minuteurs.sh) et avant chaque mise à jour.
. "$(dirname "$0")/commun.sh"
export CLE_SAUVEGARDE; CLE_SAUVEGARDE="$(lire_env CLE_SAUVEGARDE)"
[ -n "$CLE_SAUVEGARDE" ] || erreur "CLE_SAUVEGARDE manque dans $ENV_FICHIER : aucune sauvegarde n'est faite."
umask 077; DOSSIER="$DOSSIER_SAUVEGARDES"; mkdir -p "$DOSSIER"
verrou sauvegarde 900
# Restes d'une sauvegarde coupée net (données en clair).
find "$DOSSIER" -maxdepth 1 -name '.en-cours.*' -exec rm -rf {} +
DERNIERE="$(derniere_sauvegarde)"; TAILLE=0; [ -z "$DERNIERE" ] || TAILLE="$(du -m "$DERNIERE" | cut -f1)"
exiger_place "$DOSSIER" $((TAILLE * 3 + ${RESERVE_MO:-1024}))
TMP="$(mktemp -d "$DOSSIER/.en-cours.XXXXXX")"; trap 'rm -rf "$TMP"' EXIT
C="$TMP/contenu"; mkdir "$C"
compter() { sql_maitre -At -c "$COMPTAGE_SQL" | LC_ALL=C sort; }
compter > "$TMP/avant"
dc exec -T base pg_basebackup -U supabase_admin -D - -Ft -X fetch --checkpoint=fast | gzip -1 > "$C/base.tar.gz"
dc exec -T base pg_dump -U supabase_admin -h localhost -d postgres --format=custom > "$C/base.dump"
dc exec -T base tar -C /etc/postgresql-custom -cf - . > "$C/reglages-base.tar"
dc exec -T fichiers tar -C /var/lib/storage -czf - . > "$C/fichiers.tar.gz"
compter > "$TMP/apres"
# Seules les tables immobiles pendant la copie servent de preuve : le site continue de travailler.
LC_ALL=C comm -12 "$TMP/avant" "$TMP/apres" > "$C/comptes"
sed -n 's/^ *image: *\(supabase\/postgres:.*\)$/\1/p' "$ICI/compose.yaml" > "$C/image-base"
cp "$ENV_FICHIER" "$C/env"; [ ! -f "$FICHIER_SECRETS_SITE" ] || cp "$FICHIER_SECRETS_SITE" "$C/secrets-site.env"
for f in base.tar.gz base.dump reglages-base.tar fichiers.tar.gz comptes image-base env; do [ -s "$C/$f" ] || erreur "La sauvegarde est incomplète ($f)."; done
NOM="domdepannage-$(date +%Y%m%d-%H%M%S).tar.chiffre"
tar -C "$C" -cf - . | openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass env:CLE_SAUVEGARDE > "$TMP/$NOM"
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:CLE_SAUVEGARDE -in "$TMP/$NOM" | tar -tf - > "$TMP/liste" || erreur "La sauvegarde ne se relit pas."
grep -q base.tar.gz "$TMP/liste" || erreur "La sauvegarde est incomplète."
mv "$TMP/$NOM" "$DOSSIER/$NOM"
echo "✓ $(date '+%F %T') $NOM ($(du -h "$DOSSIER/$NOM" | cut -f1))"
# Copies de plus de 14 jours, en gardant toujours les sept dernières.
ls -1 "$DOSSIER"/domdepannage-*.tar.chiffre | sort -r | tail -n +8 | while IFS= read -r f; do find "$f" -mtime +14 -delete; done
# Copie hors du serveur : « compte@machine:/dossier » dans .env. Inactive tant que le réglage est vide.
EXTERNE="$(lire_env DESTINATION_EXTERNE)"
if [ -n "$EXTERNE" ]; then
  if scp -q -p -B -o ConnectTimeout=20 "$DOSSIER/$NOM" "$EXTERNE/"; then echo "✓ copiée hors du serveur"
  # Avant une mise à jour, la copie faite ici suffit pour revenir en arrière : on continue, en le disant.
  elif [ -n "${COPIE_EXTERNE_FACULTATIVE:-}" ]; then echo "! La sauvegarde est faite ici, mais la copie hors du serveur a échoué." >&2
  else erreur "La sauvegarde est faite ici, mais la copie hors du serveur a échoué."; fi
fi
