# Fiche App Store (Apple)

Chaque bloc gris se recopie tel quel dans App Store Connect. `tests/store-listing.test.ts` vérifie les longueurs. Langue de la fiche : français.

## Nom (30 caractères)

Nom affiché aujourd’hui par l’application. À confirmer par le propriétaire.

```text
DomDépannage
```

## Sous-titre (30 caractères)

```text
Électricien en Martinique
```

## Texte promotionnel (170 caractères)

```text
Décrivez votre panne électrique, voyez une estimation indicative, recevez un devis à accepter avant les travaux, puis suivez votre intervention.
```

## Description (4000 caractères)

```text
DomDépannage met en relation les personnes qui ont un problème électrique en Martinique et des artisans électriciens.

VOTRE DEMANDE
- Choisissez votre situation : coupure, prise, tableau, éclairage ou panne dont vous ne connaissez pas l’origine.
- Indiquez l’adresse par la recherche, sur la carte ou avec votre position, si vous l’autorisez.
- Ajoutez une photo si elle aide à comprendre.
- Consultez une fourchette de prix indicative avant d’envoyer votre demande.

LE DEVIS AVANT LES TRAVAUX
- Un artisan accepte la mission et prépare un devis détaillé.
- Vous l’acceptez ou le refusez dans l’application. Les travaux ne commencent pas sans votre accord.
- L’estimation reste indicative : c’est le devis qui fixe le prix.
- Une majoration s’applique aux demandes urgentes. Elle est annoncée dans le formulaire, avant l’envoi.

LE SUIVI
- Retrouvez au même endroit le rendez-vous, les messages, le devis, le compte rendu et les documents.
- Si l’artisan choisit de partager son trajet, voyez sa position sur une carte. Il peut arrêter à tout moment.
- Le règlement se fait après l’intervention, sur la base du devis accepté. Quand le paiement en ligne est ouvert, la carte se saisit sur la page de Stripe, jamais dans l’application.

POUR LES ARTISANS ÉLECTRICIENS
- Envoyez votre candidature et vos justificatifs. Chaque dossier est examiné avant l’accès aux missions.
- Recevez les offres de vos zones, préparez vos devis, consultez votre planning et rédigez vos comptes rendus avec photos.

POUR LES ENTREPRISES
- Suivez vos sites et leurs interventions, déposez une demande et consultez vos contrats, approbations et rapports. Le compte professionnel se crée sur le site.

VOS DONNÉES
- Aucune publicité et aucun suivi publicitaire.
- Consultez une copie de vos données et demandez la suppression de votre compte depuis l’application.

BON À SAVOIR
- Les services et les conseils se consultent sans compte. Pour envoyer une demande, il faut un compte ou, quand ce service est ouvert, un code reçu par SMS.
- La disponibilité d’un artisan et le délai d’intervention ne sont pas garantis.
- L’application n’est pas un service d’urgence. En cas de danger immédiat, appelez les secours.
```

## Mots-clés (100 octets)

Apple compte en octets : une lettre accentuée en vaut deux. Les mots du sous-titre ne sont pas répétés.

```text
panne,courant,prise,tableau,disjoncteur,lumière,éclairage,devis,artisan,dépannage,coupure
```

## Nouveautés de la version

Champ absent pour une toute première version. À remplir aux suivantes.

## Autres champs

| Champ | Valeur |
|---|---|
| Catégorie principale | Style de vie (Apple y range l’amélioration de l’habitat) |
| Catégorie secondaire | Utilitaires |
| Prix | Gratuit : le code ne contient aucun achat intégré ni abonnement. À confirmer par le propriétaire |
| Pays | France. Vérifier dans la liste d’Apple si la Martinique y est rattachée |
| Adresse d’assistance | `https://<domaine définitif>/#help` |
| Politique de confidentialité | `https://<domaine définitif>/confidentialite` |
| Choix de confidentialité (facultatif) | `https://<domaine définitif>/suppression-compte` |
| Copyright | À confirmer : année et titulaire des droits (exploitant enregistré dans le projet : TTBM SARL) |
| Droits sur les contenus | L’application affiche des fonds de carte OpenStreetMap avec leur mention. Droits sur les photos et le logo : à confirmer par le propriétaire |
| Appareils | iPhone seulement (`supportsTablet: false`) |
| Chiffrement | Déjà répondu dans l’application (`ITSAppUsesNonExemptEncryption: false`) |
| Statut de commerçant (règlement européen DSA) | À déclarer par le propriétaire. Apple affiche alors adresse, téléphone et e-mail |

La page d’assistance doit montrer un vrai moyen de contact : l’e-mail et le téléphone publics ne sont pas encore publiés.

## Notes pour la revue (4000 octets)

À coller dans « Informations utiles à la vérification ». Les identifiants se saisissent uniquement dans les champs prévus d’App Store Connect, jamais dans ce fichier. Avant l’envoi, préparer les comptes décrits dans `comptes-de-demonstration.md`.

```text
DomDépannage connects people in Martinique (France) with independent electricians. The interface is in French. All accounts below contain fictional data.

WITHOUT AN ACCOUNT
Services, price estimates and advice can be browsed freely. To send a request, the user signs in or, when our SMS service is open, confirms a phone number with a code.

CUSTOMER ACCOUNT (credentials in the sign-in fields)
1. Tap the "Compte" tab, then "Se connecter", and sign in.
2. Open the "Demandes" tab. Open the file marked "Devis à valider" to read the itemised quote, then accept it ("Accepter ce devis") or refuse it.
3. In the same file: appointment, "Ouvrir la conversation" (messages with the electrician), report and documents.
4. To send a new request, tap "Nouvelle demande" in the "Demandes" tab. Please use the test address 1 rue de l'Essai, 97133 Saint-Barthélemy: it is outside our service area, so no real electrician is contacted. Type it in the fields "Adresse d'intervention", "Code postal" and "Commune".

ELECTRICIAN ACCOUNT (credentials provided in the attachment)
1. Sign out, then sign in with the electrician account.
2. Open the "Missions" tab and scroll down to the offers. Tap "Voir l'offre", accept it, then prepare a quote.
3. "Planning" and "Rayon de mission" are in the "Profil" tab.

PAYMENT
The service is performed by an electrician at the customer's address, outside the app, so in-app purchase is not used (guideline 3.1.3(e)). When online payment is open, the app opens a Stripe page after the work is done. It charges real cards: please do not complete a payment.

LOCATION
Used only while the app is open: to fill in the address, or, when an electrician taps "Partager ma position pendant le trajet", to show the trip to that customer. Sharing stops when the screen is left. No background location.

CAMERA AND PHOTOS
Used only when the user adds a picture of the problem, a supporting document or the finished work.

NOTIFICATIONS
Optional. The phone asks for permission only after the user taps "Activer sur ce téléphone" in the notification preferences. The app works without them.

ACCOUNT DELETION
"Profil" tab, then "Supprimer mon compte". The request is confirmed in the app, reviewed and answered within one month. Payments and invoices are kept.

OTHER ROLES
The app also has a space for business customers (sites, contracts, approvals) and one for the platform operator. Neither can be chosen at sign-up in the app: business accounts are created on our website, and the operator space is internal.
```

### Ce que disent ces notes, en français

L’application est en français ; tout ce qui concerne les services se consulte sans compte. Une demande s’envoie avec un compte ou, quand le service est ouvert, avec un code reçu par SMS. Le compte client de démonstration sert à lire et accepter un devis, ouvrir la conversation et déposer une demande. Le compte artisan sert à accepter une offre et préparer un devis. Le paiement passe par Stripe, hors achats intégrés, et ne doit pas être mené au bout car il est réel. La position, l’appareil photo et les notifications ne servent qu’après un geste de l’utilisateur. La suppression de compte se demande dans l’application.
