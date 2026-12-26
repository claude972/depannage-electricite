# Fiche Google Play

Chaque bloc gris se recopie tel quel dans la Play Console. `tests/store-listing.test.ts` vérifie les longueurs. Langue par défaut : français (France).

## Nom de l’application (30 caractères)

À confirmer par le propriétaire.

```text
DomDépannage : électricien
```

## Description courte (80 caractères)

```text
Panne électrique en Martinique : estimation, devis à accepter, suivi des travaux
```

## Description complète (4000 caractères)

Texte identique à la description de l’App Store ; le test refuse un écart.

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

## Autres champs

| Champ | Valeur |
|---|---|
| Type | Application |
| Catégorie | Maison et intérieur |
| Prix | Gratuite : le code ne contient aucun achat intégré ni abonnement. À confirmer par le propriétaire |
| E-mail de contact (obligatoire, public) | À fournir par le propriétaire |
| Téléphone (public ; exigé pour un compte d’organisation) | À fournir par le propriétaire |
| Site | `https://<domaine définitif>` |
| Règles de confidentialité | `https://<domaine définitif>/confidentialite` |
| Suppression de compte | `https://<domaine définitif>/suppression-compte` |
| Icône | `icone-google-play.png` (512 × 512, prête) |
| Image de présentation | `banniere-google-play.jpg` (1024 × 500, prête : le logo sur fond blanc, remplaçable) |

## Contenu de l’application (déclarations de la Play Console)

| Question | Réponse | Pourquoi |
|---|---|---|
| Annonces | Non | Aucun outil publicitaire dans le code |
| Accès à l’application | Une partie est réservée aux personnes connectées | Voir le bloc ci-dessous |
| Public cible | 18 ans et plus | Proposition : l’application sert à commander des travaux. Elle ne s’adresse pas aux enfants. À confirmer par le propriétaire |
| Application d’actualités | Non | |
| Application gouvernementale | Non | |
| Fonctions financières | Aucune, a priori | Le paiement par Stripe règle seulement l’intervention. Relire la liste affichée par Google avant de valider |
| Santé | Aucune | |
| Position en arrière-plan | Non utilisée | Seules les autorisations « pendant l’utilisation » sont demandées |
| Identifiant publicitaire | Non | Aucun outil ne l’utilise dans le code. Vérifier l’autorisation `AD_ID` dans le fichier final avant de répondre |

## Accès pour les examinateurs

Google demande des instructions en anglais et des identifiants qui n’expirent pas. Créer une ligne pour le compte client et une pour le compte artisan ; saisir identifiants et mots de passe dans la Play Console seulement, jamais ici. Préparation des comptes : `comptes-de-demonstration.md`.

```text
The interface is in French. Services, price estimates and advice are open without an account.

Customer account: tap the "Compte" tab, then "Se connecter", and sign in. The "Demandes" tab lists the files; open the one marked "Devis à valider" to accept or refuse the quote. To send a new request, tap "Nouvelle demande" and use the test address 1 rue de l'Essai, 97133 Saint-Barthélemy, so that no real electrician is contacted. Type it in the fields "Adresse d'intervention", "Code postal" and "Commune".

Electrician account: same sign-in. Open the "Missions" tab and scroll down to the offers. Tap "Voir l'offre", accept it, then prepare a quote.

No code by SMS and no two-step verification for these two accounts. When online payment is open, it charges real cards: please do not complete a payment.
```
