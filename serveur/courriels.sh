#!/usr/bin/env bash
# Branche l'envoi des vrais e-mails. À lancer par le propriétaire : le mot de passe se tape ici, il n'est ni affiché ni transmis ailleurs.
. "$(dirname "$0")/commun.sh"
echo "Envoi des e-mails de DomDépannage"
read -r -p "Adresse qui envoie les e-mails : " EXPEDITEUR
[[ "$EXPEDITEUR" =~ ^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$ ]] || erreur "Cette adresse n'est pas valable."
case "$EXPEDITEUR" in *@gmail.com) DEFAUT=smtp.gmail.com ;; *) DEFAUT= ;; esac
read -r -p "Serveur d'envoi${DEFAUT:+ [$DEFAUT]} : " HOTE; HOTE="${HOTE:-$DEFAUT}"
[[ "$HOTE" =~ ^[A-Za-z0-9.-]+$ ]] || erreur "Ce serveur d'envoi n'est pas valable."
read -r -p "Identifiant [$EXPEDITEUR] : " COMPTE; COMPTE="${COMPTE:-$EXPEDITEUR}"
[[ "$COMPTE" =~ ^[A-Za-z0-9._%+@-]+$ ]] || erreur "Cet identifiant n'est pas valable."
read -r -s -p "Mot de passe d'application (rien ne s'affiche) : " PASSE; echo; PASSE="${PASSE// /}"
[[ "$PASSE" =~ ^[A-Za-z0-9._%+@=/-]{8,200}$ ]] || erreur "Ce mot de passe contient un caractère non prévu."
echo "Envoi d'un e-mail d'essai à $EXPEDITEUR…"
# Les valeurs passent par l'entrée standard, jamais par la ligne de commande.
printf '%s\n' "$HOTE" "$COMPTE" "$PASSE" "$EXPEDITEUR" | dc exec -T site node -e '
const [host,user,pass,from]=require("node:fs").readFileSync(0,"utf8").split("\n");
require("nodemailer").createTransport({host,port:587,requireTLS:true,auth:{user,pass},connectionTimeout:8000,greetingTimeout:8000,socketTimeout:15000})
 .sendMail({from:{name:"DomDépannage",address:from},to:from,subject:"DomDépannage : les e-mails fonctionnent",text:"Cet e-mail d’essai vient de votre serveur DomDépannage."})
 .then(()=>process.exit(0),e=>{console.error(e.code==="EAUTH"?"Le mot de passe est refusé.":"L’envoi ne passe pas ("+(e.code||"inconnu")+").");process.exit(1)})' ||
  erreur "Rien n'a été modifié."
umask 077; N="$(mktemp "$ENV_FICHIER.XXXXXX")"; trap 'rm -f "$N"' EXIT
grep -vE '^SMTP_(HOST|PORT|USER|PASS|EXPEDITEUR)=' "$ENV_FICHIER" > "$N"
printf 'SMTP_HOST=%s\nSMTP_PORT=587\nSMTP_USER=%s\nSMTP_PASS=%s\nSMTP_EXPEDITEUR=%s\n' "$HOTE" "$COMPTE" "$PASSE" "$EXPEDITEUR" >> "$N"
mv "$N" "$ENV_FICHIER"
dc up -d --no-build --wait comptes site
dc restart porte >/dev/null
echo "✓ C'est branché. Regardez la boîte $EXPEDITEUR : l'e-mail d'essai doit y être."
"$ICI/notifications.sh" || echo "Les e-mails de compte et d'invitation partent, mais pas les notifications. Relancez serveur/notifications.sh après correction."
