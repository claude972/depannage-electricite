#!/usr/bin/env bash
# Remet en service la version précédente du site : son image et son code. Relancé, il refait le chemin inverse.
# La base ne revient pas en arrière : les migrations restent appliquées (restaurer.sh sert à revenir à une sauvegarde).
. "$(dirname "$0")/commun.sh"
verrou installation 0
D="$(cd "$RACINE/.." && pwd)"; ICI="$D/code/serveur"
[ -f "$D/precedent/serveur/compose.yaml" ] || erreur "Aucune version précédente dans $D/precedent."
CIBLE="$(version_de "$D/precedent")"
docker image inspect "domdepannage-site:$CIBLE" >/dev/null 2>&1 || erreur "L'image de la version $CIBLE n'existe plus. Rien n'a été modifié."
rm -rf "$D/echange"; [ ! -d "$D/code" ] || mv "$D/code" "$D/echange"
mv "$D/precedent" "$D/code"; [ ! -d "$D/echange" ] || mv "$D/echange" "$D/precedent"
# Les versions d'avant le dossier « etat » cherchent leurs réglages dans serveur/.
grep -q ETAT "$ICI/commun.sh" || for f in .env secrets-site.env comptes-essai.env sauvegardes; do [ ! -e "$ETAT/$f" ] || ln -sfn "$ETAT/$f" "$ICI/$f"; done
export VERSION_SITE="$CIBLE"
mots_de_passe_base
dc up -d --no-build --wait || erreur "La version $CIBLE ne démarre pas. Pour remettre l'autre : $D/precedent/serveur/revenir.sh"
dc restart porte
ecrire_env VERSION_SITE "$CIBLE"
echo "✓ Version $CIBLE en service. La base n'a pas changé. Chemin inverse : $D/precedent/serveur/revenir.sh"
