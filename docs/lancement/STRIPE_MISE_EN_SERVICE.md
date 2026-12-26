# Mettre Stripe en service

Ce document est pour le propriétaire. Il dit quoi faire, dans l'ordre, pour que les clients puissent payer par carte et que les artisans soient réglés.

Tout se fait avec **un seul script** sur le serveur. Vous tapez vos clés vous-même : elles ne s'affichent pas à l'écran, ne sont écrites dans aucun journal et ne sont jamais dans le code.

Faites d'abord tout le parcours avec une **clé de test**. Passez à la clé réelle seulement quand le parcours de test est bon.

## 1. Avant de commencer

Il vous faut :

- un compte Stripe à votre nom ou au nom de votre société ;
- **Stripe Connect activé** sur ce compte (c'est ce qui permet de verser leur part aux artisans). Sans Connect, les artisans ne peuvent pas être payés, donc les clients ne peuvent pas régler en ligne : le script vous prévient ;
- votre **clé secrète** Stripe. Elle se trouve dans le tableau de bord Stripe, dans la partie réservée aux développeurs (« Clés API »). Elle commence par `sk_test_` (test) ou `sk_live_` (réel) ;
- le **pays légal** des comptes de versement des artisans, en deux lettres (le script propose celui de votre compte Stripe) ;
- la **commission de 15 %**. Appuyez sur Entrée pour confirmer ce taux et vérifiez sa concordance dans Administration > Finance.
- le prélèvement SEPA activé sur le compte de la plateforme. En réel, saisissez en centimes le tarif fixe par prélèvement réussi de votre contrat Stripe. En test, le script prévoit zéro. Si le prix est variable, ne passez pas en réel avant adaptation. Vérifiez les [notifications de mandat et de débit](https://docs.stripe.com/payments/sepa-debit) et la réception des courriels.


Ne donnez jamais votre clé secrète à quelqu'un, ni par e-mail, ni dans une discussion.

## 2. Lancer le script

Connectez-vous au serveur, puis :

```
cd /opt/domdepannage/code/serveur
./stripe.sh
```

Le script pose les questions une par une :

1. **Clé secrète Stripe.** Collez-la, puis Entrée. Rien ne s'affiche : c'est normal.
2. Si c'est une clé réelle, il demande de taper `REEL`. Avec une clé de test, aucun argent réel ne circule.
3. Il **vérifie la clé auprès de Stripe**. Si Stripe la refuse, rien n'est enregistré.
4. Si vous **changez de mode** (de test à réel, ou l'inverse), il explique ce qui sera effacé et demande de taper `OUI`. Voir le point 5.
5. **Pays** des comptes de versement.
6. **Commission** en pourcentage.
7. **Remboursements depuis l'application** : facultatif. Appuyez sur Entrée pour décider plus tard ; dans ce cas, les remboursements se font dans Stripe.
8. Il **crée lui-même chez Stripe les deux adresses de confirmation** (voir le point 6), enregistre les réglages et redémarre le site.

À la fin, il affiche « Stripe est branché en mode … ».

## 3. Vérifier

Sur le serveur :

```
./stripe.sh etat
```

Cette commande n'écrit rien. Elle montre le mode (test ou réel), ce qui est réglé et ce qui manque, et si Stripe accepte toujours la clé.

Dans l'application : **Administration > État des opérations**. Les lignes sur le paiement doivent être vertes :

- Prestataire de paiement (Stripe répond) ;
- Confirmation des paiements par Stripe ;
- Événements des comptes d'artisans ;
- Commission de la plateforme ;
- Pays des comptes de versement ;
- Mode de paiement enregistré.

« Remboursements depuis l'application » et « Empreinte de carte » peuvent rester « non réglé » : c'est voulu.

## 4. Essayer en mode test

1. Un artisan ouvre son profil, puis « Configurer mes règlements », et suit les étapes de Stripe. De retour dans l'application, il lit l'état de son compte : actif, ou ce qu'il reste à faire.
2. Un client fait une demande, accepte le devis ; l'artisan termine l'intervention.
3. Le client paie avec une **carte de test** fournie par Stripe (voir la documentation de Stripe ; jamais une vraie carte en mode test).
4. Le dossier passe à « réglé ». Dans Stripe (mode test), vous voyez le paiement, la commission et le versement à l'artisan.

Si l'artisan n'a pas terminé son compte de versement, le client ne peut pas payer : l'application le lui dit, et l'artisan reçoit une notification.

## 5. Passer de la clé de test à la clé réelle

Relancez `./stripe.sh` avec la clé réelle (`sk_live_…`) et tapez `REEL`.

Stripe sépare complètement le test et le réel. Le script efface donc de l'application, après une sauvegarde :

- les comptes de versement des artisans créés en test : **chaque artisan doit refaire « Configurer mes règlements »** ;
- les paiements commencés et non terminés : le client pourra recommencer ;
- les demandes par empreinte de carte restées inachevées en test : le client pourra refaire sa demande.

Les paiements déjà réglés restent dans l'historique.

Si le script répond que la base a refusé le changement, rien n'a été modifié. Cela arrive si un encaissement est en cours : attendez qu'il soit terminé, puis relancez.

## 6. Les deux adresses de confirmation (webhooks)

Stripe prévient l'application quand un paiement est réglé. Pour cela, il lui faut deux adresses. **Le script les crée tout seul.** Vous n'avez rien à faire, sauf si vous utilisez une clé restreinte qui n'a pas ce droit : le script vous demande alors de les créer dans Stripe et de coller leurs secrets (ils commencent par `whsec_` et ne s'affichent pas).

Remplacez `VOTRE-SITE` par l'adresse de votre site.

**Adresse 1 — événements de votre compte**

`https://VOTRE-SITE/api/payments/webhook`

Événements à cocher :

```
checkout.session.completed
checkout.session.async_payment_succeeded
checkout.session.async_payment_failed
checkout.session.expired
mandate.updated
payment_intent.succeeded
payment_intent.payment_failed
payment_intent.canceled
charge.refunded
refund.created
refund.updated
refund.failed
transfer.created
transfer.updated
transfer.reversed
payout.created
payout.updated
payout.paid
payout.failed
payout.canceled
payout.reconciliation_completed
application_fee.created
application_fee.refunded
application_fee.refund.updated
charge.dispute.created
charge.dispute.updated
charge.dispute.closed
charge.dispute.funds_withdrawn
charge.dispute.funds_reinstated
```

**Adresse 2 — événements des comptes connectés (les artisans)**

`https://VOTRE-SITE/api/payments/webhook?source=connect`

À créer en choisissant « comptes connectés ». Événements à cocher : la même liste, sans les lignes `checkout.session.…` et `refund.…`.

Les deux secrets doivent être différents.

## 7. Si quelque chose ne va pas

- **Un client a payé, mais le dossier n'est pas « réglé ».** Dans Administration > État des opérations, regardez « Dernière confirmation reçue de Stripe » et « Paiements commencés sans confirmation depuis plus de 30 minutes ». Prévenez le développeur : l'application sait **relire ce paiement chez Stripe** (action réservée à la Finance, avec double authentification). S'il est payé, le dossier est réglé ; s'il a expiré, le client peut recommencer. Rien n'est débité deux fois.
- **Une ligne est rouge dans l'État des opérations.** Lisez son texte : il dit ce qui manque. Relancez `./stripe.sh`.
- **Vous avez changé votre clé dans Stripe.** Relancez `./stripe.sh` avec la nouvelle clé.
- **Un remboursement.** Tant que la règle des remboursements n'est pas choisie, faites-le dans Stripe.

Relancer le script ne casse rien : il remplace proprement les anciens réglages et les anciennes adresses.

## 8. Ce qui reste fermé

- **L'empreinte de carte** (réserver en bloquant une somme sur la carte) reste fermée. Le script n'y touche pas.
- **L'encaissement d'une empreinte par l'administration**, quand le client ne valide pas lui-même, est fermé par un réglage séparé. L'ouvrir est votre décision, et vos conditions de vente doivent le prévoir.

Ces deux points se décident avec le développeur, pas pendant cette mise en service.

## Contrôler la commission avant ouverture

En environnement Stripe de test, faites signer un mandat depuis le profil artisan. Contrôlez un paiement par carte et un dossier particulier réglé entièrement en espèces sans empreinte bancaire. Sur 200 € de devis et avenants acceptés, vérifiez une commission unique de 30 €. Contrôlez aussi un refus bancaire, une révocation, une contestation client et une nouvelle tentative manuelle. Rapprochez les montants de Finance avec les opérations Stripe puis les virements reçus à la banque.

La plateforme avance les frais de carte. L’application consulte le justificatif Stripe et réclame ces frais à l’artisan par SEPA. Le tarif fixe du prélèvement est présenté séparément à la signature. Vérifiez les contrats, la fiscalité et les éventuels frais de rejet ou de litige séparément. Ces derniers ne sont pas automatiquement refacturés.

En espèces, l’artisan déclare l’encaissement. Le client confirme ou conteste. Un administrateur habilité peut trancher avec motif et double authentification. Sans déclaration, aucune récupération automatique. Une contestation suspend le prélèvement. Un échec bloque les nouvelles missions jusqu’au règlement. La commission ne peut être facturée comme encaissée qu’après preuve du paiement.

Le minuteur domdepannage-commissions appelle toutes les cinq minutes le service interne de contrôle. Sans clé Stripe il reste inactif. Vérifiez son état et les opérations en attente dans Finance. Aucun retour navigateur ne suffit à confirmer un débit.
