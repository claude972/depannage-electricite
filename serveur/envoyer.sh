#!/usr/bin/env bash
# Depuis le Mac : envoie le dernier commit au serveur, puis met à jour. ./envoyer.sh root@serveur
set -euo pipefail
cd "$(dirname "$0")/.."; HOTE="${1:?utilisateur@serveur}"; D=/opt/domdepannage
git diff --quiet HEAD || { echo "✗ Des changements ne sont pas enregistrés."; exit 1; }
V="$(git rev-parse --short HEAD)"
git archive HEAD app components lib public shared scripts supabase types serveur package.json package-lock.json next.config.ts tsconfig.json next-env.d.ts |
  ssh "$HOTE" "set -e; rm -rf $D/nouveau; mkdir -p $D/nouveau; tar -x -C $D/nouveau
    # Les réglages et sauvegardes propres au serveur survivent à la mise à jour.
    for f in .env secrets-site.env comptes-essai.env sauvegardes; do [ ! -e $D/code/serveur/\$f ] || mv $D/code/serveur/\$f $D/nouveau/serveur/; done
    rm -rf $D/precedent; mv $D/code $D/precedent; mv $D/nouveau $D/code; echo $V > $D/version"
ssh -n "$HOTE" "cd $D/code/serveur && ./installer.sh > $D/installation.log 2>&1 || { tail -n 30 $D/installation.log; exit 1; }; grep -E '✓ [0-9]+ migration' $D/installation.log; tail -n 8 $D/installation.log"
