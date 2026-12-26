#!/bin/bash
# Répétition complète sur la machine d'essai. Ne parle qu'à « vps-essai ».
H=$1; cd /Volumes/DomDepannage/depannage-essais/site; export PATH=/Volumes/DomDepannage/tmp/bin:$PATH
S() { ssh vps-essai "cd /opt/domdepannage/code/serveur && $1" < /dev/null 2>&1; }
etat() { S 'grep VERSION_SITE= ../../etat/.env; for u in https://site.essai.test/ https://site.essai.test/api/health https://api.essai.test/auth/v1/health; do printf "%s " $u; curl -sk -o /dev/null -w "%{http_code}\n" --resolve site.essai.test:443:127.0.0.1 --resolve api.essai.test:443:127.0.0.1 $u; done'; }
echo "## envoi $(date +%T)"; ./serveur/envoyer.sh vps-essai 2>&1 | tail -14 | cut -c1-200; echo "## état"; etat
echo "## minuteurs"; S 'systemctl list-timers --no-pager "domdepannage*" | head -5'
echo "## surveiller"; S './surveiller.sh; echo code $?' | tail -6
echo "## restaurer (à part) $(date +%T)"; S './restaurer.sh; echo code $?' | tail -5
echo "## revenir $(date +%T)"; S './revenir.sh; echo code $?' | tail -4; etat
echo "## revenir dans l'autre sens $(date +%T)"; S '/opt/domdepannage/precedent/serveur/revenir.sh; echo code $?' | tail -4; etat
echo "## parcours"; S './essai-parcours.sh; echo code $?' | tail -14 | cut -c1-250
echo "## nettoyer"; S './essai-parcours.sh --nettoyer; echo code $?' | tail -6 | cut -c1-250
echo "FIN $(date +%T)"
