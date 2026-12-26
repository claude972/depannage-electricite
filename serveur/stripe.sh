#!/usr/bin/env bash
# Branche les paiements par carte (Stripe). À lancer par le propriétaire : la clé se tape ici, elle
# n'est ni affichée ni transmise ailleurs qu'à Stripe. Rien n'est enregistré si l'essai échoue.
#   ./stripe.sh        brancher Stripe, ou changer de clé (test puis réel)
#   ./stripe.sh etat   voir ce qui est branché, sans rien changer
. "$(dirname "$0")/commun.sh"
SECRETS="${SECRETS_SITE:-$FICHIER_SECRETS_SITE}"
secret() { [ ! -f "$SECRETS" ] || { grep -E "^$1=" "$SECRETS" || true; } | tail -1 | cut -d= -f2-; }
# La commission se lit dans .env : compose.yaml la donne au site et elle l'emporte sur secrets-site.env.
commission() { local b; b="$(lire_env PLATFORM_FEE_BPS)"; echo "${b:-1500}"; }
mode_de() { case "$1" in sk_test_*|rk_test_*) echo test ;; sk_live_*|rk_live_*) echo reel ;; *) echo aucun ;; esac; }
nom_mode() { case "$1" in test|false) echo "test (aucun argent réel)" ;; reel|true) echo "réel" ;; *) echo "aucun" ;; esac; }
# La clé passe par l'entrée standard ; le programme, lui, n'a rien de secret.
stripe_node() { dc exec -T -e STRIPE_REGLAGE_ACTION="$1" site node --input-type=module -e "$(cat "$ICI/stripe-reglage.mjs")"; }
# Mode noté dans la base, nombre de comptes de versement et de paiements commencés.
lire_etat_base() {
  local ligne
  ligne="$(sql -At -F ' ' -c "select coalesce(s->>'live_mode','aucun'), s->>'payout_accounts', s->>'unpaid_checkouts' from public.stripe_operations_state() s")" ||
    erreur "La base ne répond pas, ou elle n'est pas à jour (relancez la mise à jour du site). Rien n'a été modifié."
  read -r ENREGISTRE COMPTES OUVERTS <<<"$ligne"
  [[ "$ENREGISTRE" =~ ^(aucun|true|false)$ && "$COMPTES" =~ ^[0-9]+$ && "$OUVERTS" =~ ^[0-9]+$ ]] || erreur "L'état des paiements dans la base est illisible. Rien n'a été modifié."
}
oui_non() { [ -n "$1" ] && echo oui || echo non; }
# 1000 -> 10 ; 1250 -> 12,50
pour_cent() { [[ "$1" =~ ^[0-9]{1,5}$ ]] || return 0; printf %s "$((10#$1 / 100))"; [ $((10#$1 % 100)) -eq 0 ] || printf ',%02d' $((10#$1 % 100)); }

etat() {
  local cle; cle="$(secret STRIPE_SECRET_KEY)"
  lire_etat_base
  echo "Clé Stripe sur ce serveur        : $(nom_mode "$(mode_de "$cle")")"
  echo "Mode enregistré dans la base     : $(nom_mode "$ENREGISTRE")"
  echo "Paiements réels autorisés        : $([ "$(secret STRIPE_LIVE_PAYMENTS_ENABLED)" = true ] && echo oui || echo non)"
  echo "Secret des confirmations         : $(oui_non "$(secret STRIPE_WEBHOOK_SECRET)")"
  echo "Secret des comptes artisans      : $(oui_non "$(secret STRIPE_CONNECT_WEBHOOK_SECRET)")"
  echo "Commission de la plateforme (%)  : $(pour_cent "$(commission)")"
  echo "Pays des comptes artisans        : $(secret STRIPE_CONNECT_COUNTRY)"
  echo "Remboursements depuis le site    : $(oui_non "$(secret PLATFORM_REFUND_POLICY_VERSION)")"
  echo "Comptes de versement d'artisans  : $COMPTES"
  echo "Paiements commencés non terminés : $OUVERTS"
  if [ "$(mode_de "$cle")" != aucun ]; then
    printf '%s\n' "$cle" | stripe_node verifier >/dev/null && echo "✓ Stripe accepte la clé enregistrée." || echo "✗ Stripe n'accepte plus la clé enregistrée : relancez ./stripe.sh"
  fi
}
if [ "${1:-}" = etat ]; then etat; exit 0; fi
[ -z "${1:-}" ] || erreur "Commande inconnue. Utilisez ./stripe.sh ou ./stripe.sh etat"

echo "Paiements par carte de DomDépannage (Stripe)"
read -r -s -p "Clé secrète Stripe (rien ne s'affiche) : " CLE; echo; CLE="${CLE// /}"
[[ "$CLE" =~ ^(sk|rk)_(test|live)_[A-Za-z0-9_]{8,255}$ ]] ||
  erreur "Ce n'est pas une clé secrète Stripe : elle commence par sk_test_ ou sk_live_. Rien n'a été modifié."
MODE="$(mode_de "$CLE")"; VIF=false
if [ "$MODE" = reel ]; then
  VIF=true
  echo "Cette clé est une clé RÉELLE : les cartes des clients seront vraiment débitées."
  read -r -p "Tapez REEL pour autoriser les paiements réels : " ACCORD
  [ "$ACCORD" = REEL ] || erreur "Rien n'a été modifié."
else
  echo "Cette clé est une clé de test : aucun argent réel ne circule."
fi
SITE="https://$(lire_env HOTE_SITE)"
echo "Vérification de la clé auprès de Stripe…"
VERIF="$(printf '%s\n' "$CLE" | stripe_node verifier)" || erreur "Rien n'a été modifié."
echo "✓ Stripe accepte la clé."
case "$(sed -n 's/^CONNECT=//p' <<<"$VERIF")" in
  non) echo "⚠ Les comptes de versement (Stripe Connect) ne sont pas encore ouverts sur ce compte Stripe : activez Connect dans Stripe, sinon les artisans ne pourront pas être payés." ;;
  inconnu) echo "⚠ Cette clé restreinte ne permet pas de vérifier les comptes de versement (Stripe Connect)." ;;
esac

# Changer de mode : ce qui a été créé avec l'ancienne clé n'existe pas pour la nouvelle.
lire_etat_base
REMISE=false; A_NOTER=""; ANCIEN_MODE="$(mode_de "$(secret STRIPE_SECRET_KEY)")"
# Clé posée à la main avant ce script : la base n'a pas noté le mode, l'ancienne clé le dit.
if [ "$ENREGISTRE" = aucun ] && [ "$ANCIEN_MODE" != aucun ]; then
  [ "$ANCIEN_MODE" = reel ] && ENREGISTRE=true || ENREGISTRE=false
  A_NOTER="$ENREGISTRE"
fi
if [ "$ENREGISTRE" != aucun ] && [ "$ENREGISTRE" != "$VIF" ] && [ $((COMPTES + OUVERTS)) -gt 0 ]; then
  echo "Vous passez du mode $(nom_mode "$ENREGISTRE") au mode $(nom_mode "$VIF")."
  echo "Stripe sépare complètement les deux modes. Seront donc effacés de l'application :"
  echo " - $COMPTES compte(s) de versement d'artisan : chaque artisan refera « Configurer mes règlements » ;"
  echo " - $OUVERTS paiement(s) commencé(s) et non terminé(s) : le client pourra recommencer."
  echo "Les paiements déjà réglés restent dans l'historique. Une sauvegarde est faite avant."
  [ "$VIF" = true ] || echo "ATTENTION : vous revenez d'une clé réelle à une clé de test. Les comptes de versement réels seront oubliés par l'application."
  read -r -p "Tapez OUI pour continuer : " ACCORD
  [ "$ACCORD" = OUI ] || erreur "Rien n'a été modifié."
  "${SAUVEGARDE:-$ICI/sauvegarder.sh}" || erreur "La sauvegarde a échoué. Rien n'a été modifié."
  REMISE=true
fi

DEFAUT="$(secret STRIPE_CONNECT_COUNTRY)"; DEFAUT="${DEFAUT:-$(sed -n 's/^PAYS=//p' <<<"$VERIF")}"
read -r -p "Pays légal des comptes de versement des artisans, en deux lettres${DEFAUT:+ [$DEFAUT]} : " PAYS
PAYS="$(printf %s "${PAYS:-$DEFAUT}" | tr a-z A-Z)"
[[ "$PAYS" =~ ^[A-Z]{2}$ ]] || erreur "Ce pays n'est pas valable (deux lettres, par exemple celles de votre compte Stripe). Rien n'a été modifié."

BPS_REGLAGE="$(sql -At -c "select value->>'bps' from public.platform_settings where key='commission_bps'" 2>/dev/null || true)"
BPS_DEFAUT=1500
POUR_CENT_DEFAUT="$(pour_cent "$BPS_DEFAUT")"
read -r -p "Commission de la plateforme sur chaque paiement, en % [$POUR_CENT_DEFAUT] : " POUR_CENT
POUR_CENT="${POUR_CENT:-$POUR_CENT_DEFAUT}"; POUR_CENT="${POUR_CENT/,/.}"
[[ "$POUR_CENT" =~ ^([0-9]{1,2})(\.([0-9]{1,2}))?$ ]] || erreur "Cette commission n'est pas valable (exemples : 10 ou 12,5). Rien n'a été modifié."
ENTIER="${BASH_REMATCH[1]}"; DECIMALES="${BASH_REMATCH[3]:-}"; [ ${#DECIMALES} -ne 1 ] || DECIMALES="${DECIMALES}0"
BPS=$((10#$ENTIER * 100 + 10#${DECIMALES:-0}))
[ "$BPS" -eq 1500 ] || erreur "Le mandat et les conditions prévoient 15 %. Rien n’a été modifié."
[ -z "$BPS_REGLAGE" ] || [ "$BPS_REGLAGE" = "$BPS" ] ||
  echo "⚠ Le réglage de commission de l'application (Administration > Finance) indique $(pour_cent "$BPS_REGLAGE") % : mettez les deux d'accord, sinon Finance signalera un écart."

echo "Remboursements depuis l'application (facultatif, peut se décider plus tard)."
read -r -p "Quand vous remboursez un client, reprendre aussi le versement fait à l'artisan ? (o/n, Entrée = plus tard) : " REPONSE
REMB=""
case "$REPONSE" in
  "") echo "Les remboursements depuis l'application restent comme ils étaient." ;;
  o|O) REMB=true; read -r -p "Rendre aussi au client la commission de la plateforme ? (o/n) : " REPONSE
       case "$REPONSE" in o|O) REMB_FRAIS=true ;; n|N) REMB_FRAIS=false ;; *) erreur "Répondez o ou n. Rien n'a été modifié." ;; esac ;;
  n|N) REMB=false; REMB_FRAIS=false ;;
  *) erreur "Répondez o, n ou Entrée. Rien n'a été modifié." ;;
esac

FRAIS_SEPA=0
if [ "$VIF" = true ]; then
  echo "Vérifiez votre contrat Stripe. Saisissez exclusivement le tarif fixe par prélèvement SEPA réussi."
  echo "Si le tarif est variable ou inconnu, interrompez la configuration. Aucune estimation."
  read -r -p "Frais en centimes, zéro si sans frais : " FRAIS_SEPA
  [[ "$FRAIS_SEPA" =~ ^[0-9]{1,4}$ ]] || erreur "Tarif SEPA manquant ou invalide."
  FRAIS_SEPA=$((10#$FRAIS_SEPA))
fi

# Les deux adresses où Stripe confirme les paiements. Le script les crée lui-même : pas de secret à recopier.
GARDER_P=non; GARDER_C=non
if [ "$ANCIEN_MODE" = "$MODE" ]; then
  [[ ! "$(secret STRIPE_WEBHOOK_SECRET)" =~ ^whsec_ ]] || GARDER_P=oui
  [[ ! "$(secret STRIPE_CONNECT_WEBHOOK_SECRET)" =~ ^whsec_ ]] || GARDER_C=oui
fi
echo "Création chez Stripe des deux adresses de confirmation…"
DEST="$(printf '%s\n%s\n%s\n%s\n' "$CLE" "$SITE" "$GARDER_P" "$GARDER_C" | stripe_node destinations)" ||
  erreur "Les adresses de confirmation n'ont pas pu être créées. Rien n'a été enregistré sur ce serveur ; relancez le script."
if grep -q '^MANUEL=oui$' <<<"$DEST"; then
  echo "Cette clé restreinte ne peut pas créer les adresses de confirmation. Créez-les dans Stripe (voir docs/lancement/STRIPE_MISE_EN_SERVICE.md), puis collez ici leurs secrets."
  echo " 1. $SITE/api/payments/webhook"
  read -r -s -p "    Secret de signature (commence par whsec_, rien ne s'affiche) : " WH_P; echo
  echo " 2. $SITE/api/payments/webhook?source=connect   (événements des comptes connectés)"
  read -r -s -p "    Secret de signature (commence par whsec_, rien ne s'affiche) : " WH_C; echo
else
  WH_P="$(sed -n 's/^PLATEFORME=//p' <<<"$DEST")"; WH_C="$(sed -n 's/^CONNECT=//p' <<<"$DEST")"
  [ "$WH_P" != garde ] || WH_P="$(secret STRIPE_WEBHOOK_SECRET)"
  [ "$WH_C" != garde ] || WH_C="$(secret STRIPE_CONNECT_WEBHOOK_SECRET)"
fi
[[ "$WH_P" =~ ^whsec_[A-Za-z0-9_]{8,255}$ && "$WH_C" =~ ^whsec_[A-Za-z0-9_]{8,255}$ ]] || erreur "Un secret de signature n'est pas valable. Rien n'a été enregistré sur ce serveur."
[ "$WH_P" != "$WH_C" ] || erreur "Les deux secrets de signature doivent être différents. Rien n'a été enregistré sur ce serveur."
echo "✓ Adresses de confirmation prêtes."

GERES='ARTISAN_SEPA_FEE_CENTS|STRIPE_SECRET_KEY|STRIPE_WEBHOOK_SECRET|STRIPE_CONNECT_WEBHOOK_SECRET|STRIPE_LIVE_PAYMENTS_ENABLED|PLATFORM_FEE_BPS|STRIPE_CONNECT_COUNTRY'
[ -z "$REMB" ] || GERES="$GERES|PLATFORM_REFUND_POLICY_VERSION|PLATFORM_REFUND_REVERSE_TRANSFER|PLATFORM_REFUND_APPLICATION_FEE"
umask 077; N="$(mktemp "$SECRETS.XXXXXX")"; trap 'rm -f "$N"' EXIT
[ ! -f "$SECRETS" ] || { grep -vE "^($GERES)=" "$SECRETS" || true; } > "$N"
printf 'STRIPE_SECRET_KEY=%s\nSTRIPE_WEBHOOK_SECRET=%s\nSTRIPE_CONNECT_WEBHOOK_SECRET=%s\nSTRIPE_LIVE_PAYMENTS_ENABLED=%s\nSTRIPE_CONNECT_COUNTRY=%s\n' \
  "$CLE" "$WH_P" "$WH_C" "$VIF" "$PAYS" >> "$N"
printf 'ARTISAN_SEPA_FEE_CENTS=%s\n' "$FRAIS_SEPA" >> "$N"
[ -z "$REMB" ] || printf 'PLATFORM_REFUND_POLICY_VERSION=%s\nPLATFORM_REFUND_REVERSE_TRANSFER=%s\nPLATFORM_REFUND_APPLICATION_FEE=%s\n' "$(date +%F)" "$REMB" "$REMB_FRAIS" >> "$N"
# Le mode est noté dans la base : cartes enregistrées proposées au paiement, et ménage au changement de mode.
[ -z "$A_NOTER" ] || sql -At -c "select public.set_stripe_mode($A_NOTER,false)" >/dev/null || erreur "La base n'a pas pu noter l'ancien mode. Rien n'a été enregistré sur ce serveur."
RESTE="$(sql -At -c "select (public.set_stripe_mode($VIF,$REMISE))->>'needs_reset'")" || erreur "La base a refusé le changement de mode (le plus souvent : l'encaissement d'une empreinte de carte est en cours). Rien n'a été enregistré sur ce serveur ; réessayez quand il est terminé."
[ "$RESTE" = false ] || erreur "La base a changé pendant le réglage. Rien n'a été enregistré sur ce serveur ; relancez le script."
mv "$N" "$SECRETS"; chmod 600 "$SECRETS"
ecrire_env PLATFORM_FEE_BPS "$BPS"
{ dc up -d --no-build --wait site && dc restart porte >/dev/null; } ||
  erreur "Les réglages sont enregistrés, mais le site n'a pas redémarré correctement. Relancez ./stripe.sh ou prévenez le développeur."
echo "✓ Stripe est branché en mode $(nom_mode "$VIF")."
echo "  Contrôle : Administration > État des opérations, lignes « Prestataire de paiement »."
echo "  L'empreinte de carte reste fermée. Les artisans ouvrent leur compte de versement depuis leur profil."
