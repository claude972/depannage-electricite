#!/usr/bin/env bash
# Depuis le Mac : envoie le dernier commit au serveur, puis met à jour. ./envoyer.sh root@serveur
set -euo pipefail
cd "$(dirname "$0")/.."; HOTE="${1:?utilisateur@serveur}"; D=/opt/domdepannage
git diff --quiet HEAD || { echo "✗ Des changements ne sont pas enregistrés."; exit 1; }
[ -n "$(git branch -r --contains HEAD)" ] || { echo "✗ Ce commit n'est pas encore poussé sur GitHub."; exit 1; }
V="$(git rev-parse --short HEAD)"
# Compressé : un envoi coupé est refusé à l'arrivée au lieu d'être pris pour complet.
# shellcheck disable=SC2046
git archive --format=tar.gz HEAD $(cat serveur/fichiers-envoyes) | ssh "$HOTE" "set -- $D $V
$(cat serveur/recevoir.sh)"
ssh -n "$HOTE" "cd $D/code/serveur && ./installer.sh > $D/installation.log 2>&1 || { tail -n 30 $D/installation.log; exit 1; }; grep -E '✓ [0-9]+ migration' $D/installation.log; tail -n 12 $D/installation.log"
