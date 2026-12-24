#!/usr/bin/env bash
# Copie complète et chiffrée : base, pièces jointes, clé de Vault et réglages.
. "$(dirname "$0")/commun.sh"
umask 077; DOSSIER="${DOSSIER_SAUVEGARDES:-$ICI/sauvegardes}"; mkdir -p "$DOSSIER"
TMP="$(mktemp -d "$DOSSIER/.en-cours.XXXXXX")"; trap 'rm -rf "$TMP"' EXIT
export CLE_SAUVEGARDE; CLE_SAUVEGARDE="$(lire_env CLE_SAUVEGARDE)"
mkdir "$TMP/contenu"
dc exec -T base pg_basebackup -U supabase_admin -D - -Ft -X fetch --checkpoint=fast | gzip -1 > "$TMP/contenu/base.tar.gz"
dc exec -T base pg_dump -U supabase_admin -h localhost -d postgres --format=custom > "$TMP/contenu/base.dump"
dc exec -T base tar -C /etc/postgresql-custom -cf - . > "$TMP/contenu/reglages-base.tar"
dc exec -T fichiers tar -C /var/lib/storage -czf - . > "$TMP/contenu/fichiers.tar.gz"
cp "$ENV_FICHIER" "$TMP/contenu/env"; [ ! -f "$ICI/secrets-site.env" ] || cp "$ICI/secrets-site.env" "$TMP/contenu/"
NOM="domdepannage-$(date +%Y%m%d-%H%M%S).tar.chiffre"
tar -C "$TMP/contenu" -cf - . | openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass env:CLE_SAUVEGARDE > "$TMP/$NOM"
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:CLE_SAUVEGARDE -in "$TMP/$NOM" | tar -tf - > "$TMP/liste" || erreur "La sauvegarde ne se relit pas."
grep -q base.dump "$TMP/liste" || erreur "La sauvegarde est incomplète."
mv "$TMP/$NOM" "$DOSSIER/$NOM"
find "$DOSSIER" -maxdepth 1 -name 'domdepannage-*.tar.chiffre' -mtime +14 -delete
echo "✓ $(date '+%F %T') $NOM ($(du -h "$DOSSIER/$NOM" | cut -f1))"
