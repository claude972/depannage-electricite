# shellcheck shell=sh
# Joué sur le serveur par envoyer.sh, qui l'envoie avec la version. $1 : dossier du projet, $2 : version.
set -eu
D=$1; V=$2; E=$D/etat
mkdir -p "$E"; chmod 700 "$E"
exec 9>"$E/.installation.verrou"
flock -n 9 || { echo "✗ Une autre opération est en cours sur le serveur."; exit 1; }
# Secrets et sauvegardes rangés autrefois dans le code, ou laissés par un envoi coupé : ils passent dans etat, rien n'est effacé.
for d in code nouveau precedent; do for f in .env secrets-site.env comptes-essai.env sauvegardes; do
  s=$D/$d/serveur/$f
  if [ -L "$s" ] || [ ! -e "$s" ]; then continue; fi
  if [ ! -e "$E/$f" ]; then mv "$s" "$E/$f"; continue; fi
  a=$E/a-verifier/$(date +%Y%m%d-%H%M%S)-$d; mkdir -p "$a"; mv "$s" "$a/$f"
  echo "! $f existait en double : l'exemplaire de $d est gardé dans $a"
done; done
rm -rf "$D/nouveau"; mkdir -p "$D/nouveau"; tar -xz -C "$D/nouveau"
[ -x "$D/nouveau/serveur/installer.sh" ]
echo "$V" > "$D/nouveau/VERSION"
# « precedent » est toujours la version qui a servi en dernier, jamais un envoi dont l'installation a échoué.
active=$(grep '^VERSION_SITE=' "$E/.env" 2>/dev/null | tail -n 1 | cut -d= -f2-)
if [ -d "$D/code" ]; then
  # Renvoyer la version déjà en service ne doit pas faire perdre celle d'avant.
  if [ "$(cat "$D/code/VERSION" 2>/dev/null || echo local)" = "${active:-local}" ] && [ "$V" != "${active:-local}" ]; then rm -rf "$D/precedent"; mv "$D/code" "$D/precedent"; else rm -rf "$D/code"; fi
fi
mv "$D/nouveau" "$D/code"; echo "$V" > "$D/version"
