#!/usr/bin/env bash
# Contrôle le service et le dit dans le journal (journalctl -u domdepannage-surveillance). Relance un conteneur du projet resté bloqué.
. "$(dirname "$0")/commun.sh"
# Pendant une mise à jour ou une restauration, un service arrêté est normal.
if command -v flock >/dev/null; then ( exec 9>"$ETAT/.installation.verrou"; flock -n 9 ) || { echo "Mise à jour en cours : contrôle reporté."; exit 0; }; fi
PROBLEMES=; probleme() { PROBLEMES="$PROBLEMES$*"$'\n'; }
age_ok() { [ -n "$1" ] && [ -n "$(find "$1" -mmin "-$2" 2>/dev/null)" ]; } # fichier, minutes
essayer() { for _ in 1 2 3; do ! "$@" >/dev/null 2>&1 || return 0; sleep "${PAUSE:-10}"; done; return 1; }

ETATS="$(dc ps -a --format '{{.Service}} {{.State}} {{.Health}}' || true)"
for s in porte site base comptes api fichiers direct courriels; do
  case "$(grep "^$s " <<<"$ETATS" || true)" in
    "$s running unhealthy") probleme "Le service $s ne répond plus."
      # La base n'est jamais relancée d'office.
      [ "$s" = base ] || { dc restart "$s" >/dev/null 2>&1 && probleme "Le service $s a été relancé."; } ;;
    "$s running"*) ;;
    *) probleme "Le service $s est arrêté." ;;
  esac
done
# Ces services n'ont pas de contrôle propre : on vérifie au moins qu'ils acceptent une connexion.
for cible in api:3000 realtime-dev.temps-reel:4000 courriels:1025; do
  essayer dc exec -T site node -e 'const [host,port]=process.argv[1].split(":");require("node:net").connect({host,port,timeout:4000}).on("connect",()=>process.exit(0)).on("timeout",()=>process.exit(1)).on("error",()=>process.exit(1))' "$cible" ||
    probleme "Le service $cible n'accepte pas de connexion."
done
SITE="$(lire_env HOTE_SITE)"; API="$(lire_env HOTE_API)"
essayer curl -fsS -m 10 -o /dev/null "https://$SITE/api/health" || probleme "Le site ou la base ne répond pas : https://$SITE/api/health"
essayer curl -fsS -m 10 -o /dev/null "https://$API/auth/v1/health" || probleme "Le service de comptes ne répond pas : https://$API"
for h in "$SITE" "$API"; do
  { openssl s_client -connect "$h:443" -servername "$h" </dev/null 2>/dev/null | openssl x509 -noout -checkend 1209600; } >/dev/null 2>&1 || probleme "Le certificat de $h est absent ou expire dans moins de 14 jours."
done
OCCUPE="$(df -P "$ETAT" | awk 'NR==2 {sub("%","",$5); print $5}')"
[ "${OCCUPE:-100}" -lt "${SEUIL_DISQUE:-85}" ] || probleme "Le disque est rempli à ${OCCUPE:-?} %."
age_ok "$(derniere_sauvegarde)" 1560 || probleme "Aucune sauvegarde depuis plus de 26 heures."
age_ok "$ETAT/essais-restauration" 14400 || probleme "Aucun essai de restauration réussi depuis plus de 10 jours."

# Un e-mail part seulement quand la situation change, si ALERTE_EMAIL et l'envoi d'e-mails sont réglés dans .env.
AVANT="$(cat "$ETAT/surveillance" 2>/dev/null || true)"; printf '%s' "$PROBLEMES" > "$ETAT/surveillance"
ALERTE="$(lire_env ALERTE_EMAIL)"
if [ -n "$ALERTE" ] && [ -n "$(lire_env SMTP_HOST)" ] && [ "$AVANT" != "${PROBLEMES%$'\n'}" ]; then
  printf '%s\n%s' "$ALERTE" "${PROBLEMES:-Tout fonctionne de nouveau.}" | dc exec -T site node -e '
const texte=require("node:fs").readFileSync(0,"utf8"),fin=texte.indexOf("\n"),e=process.env;
require("nodemailer").createTransport({host:e.SMTP_HOST,port:Number(e.SMTP_PORT)||587,requireTLS:true,auth:{user:e.SMTP_USER,pass:e.SMTP_PASS},connectionTimeout:8000,greetingTimeout:8000,socketTimeout:15000})
 .sendMail({from:{name:"DomDépannage",address:e.SMTP_EXPEDITEUR},to:texte.slice(0,fin),subject:"DomDépannage : surveillance du serveur",text:texte.slice(fin+1)})
 .then(()=>process.exit(0),()=>process.exit(1))' || echo "✗ L'alerte n'a pas pu partir par e-mail." >&2
fi
[ -z "$PROBLEMES" ] || { printf '✗ %s' "$PROBLEMES" >&2; exit 1; }
echo "✓ Tout fonctionne."
