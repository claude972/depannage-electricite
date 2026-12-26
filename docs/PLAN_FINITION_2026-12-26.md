# Plan de finition — 26 décembre 2026

Issu de l'audit du 26 décembre : 8 parcours joués à l'écran, 7 audits du code, chacun contre-vérifié par un second relecteur. 247 constats bruts (4 bloquants, 109 gênants, 134 mineurs, doublons compris). Les identifiants renvoient à ces constats.

## Bloquants, traités en premier
1. `donnees.1` Un dossier dont le devis est accepté ne peut plus être annulé, réattribué ni clos.
2. `paiement.1` Un paiement interrompu bloque le dossier (sans effet tant que Stripe est fermé).
3. `serveur.1` Sauvegarde non planifiée, aucune restauration prévue.
4. `serveur.7` Artisan et dossier fictifs présents sur le serveur public, à rendre indisponibles.

## Étape 1 — fondations
| Lot | Contenu |
|---|---|
| Base 1 | cycle de vie d'un dossier, retrait d'une mission, fuseau Martinique, avenants et approbations, tâches planifiées, effacement de compte |
| Base 2 | notifications manquantes ou contradictoires (client, artisan, technicien, organisation, administrateur) |
| Base 3 | double authentification de l'administration, recherches, SIRET, pièces, factures, garantie |
| Serveur | sauvegarde planifiée et restauration, retour arrière, santé, journaux, nettoyage, administrateur réel |
| Paiement | tout ce qui doit être prêt avant de saisir les clés Stripe |
| Demande et compte | liens d'e-mail, brouillon conservé, zone annoncée tôt, photo |
| Pages publiques | accueil rendu par le serveur, référencement, en-têtes, textes légaux exacts |
| E-mails | notifications de dossier par le même réglage que les e-mails de compte |
| Applications | avenants, hors ligne, français, icônes, confidentialité, fiches des stores |

## Étape 2 — écrans
Client, artisan, backoffice, entreprise, puis messages et vocabulaire communs.

## Étape 3 — preuve
Suite automatique, revues SQL, parcours corrigés rejoués à l'écran, sauvegarde, mise en ligne, contrôle du site public.

## Choix faits par défaut, tous modifiables
- Le client peut annuler jusqu'au départ de l'artisan ; l'artisan peut rendre une mission tant que le devis n'est pas accepté ; l'administrateur peut clore tout dossier non réglé, avec motif.
- Les trois pièces dites obligatoires le deviennent réellement pour soumettre une candidature.
- La commission est plafonnée à 50 %.
- L'application n'est pas proposée sur iPad pour la première version.
- Le site reste fermé aux moteurs de recherche jusqu'à l'ouverture commerciale ; un seul réglage l'ouvre.

## Mis de côté : ce qui dépend du propriétaire
1. Adresse d'envoi des e-mails et son mot de passe (`serveur/courriels.sh`).
2. Compte et clés Stripe ; accord écrit si l'empreinte doit être débitée sans action du client.
3. Comptes Apple Developer et Google Play, puis Firebase pour les notifications Android.
4. Numéro de téléphone et WhatsApp publics.
5. Identité légale : raison sociale, SIRET, adresse, TVA, assurance, médiateur.
6. Compte administrateur réel (son adresse et son mot de passe).
7. Durées de conservation des documents et des données.
8. Destination d'une sauvegarde hors du serveur.
9. Nom de domaine, puis ouverture aux moteurs de recherche.
10. Publication des conditions de garantie sur le serveur, relecture juridique des textes.
11. Essai sur de vrais téléphones.
