# Sécurité des données (Google Play)

Réponses au formulaire « Sécurité des données » de la Play Console, tirées du code. Google appelle « collectée » toute donnée envoyée hors du téléphone, même brièvement.

## Questions générales

| Question | Réponse |
|---|---|
| L’application collecte ou partage-t-elle des données ? | Oui |
| Toutes les données sont-elles chiffrées pendant l’envoi ? | Oui : l’application refuse toute adresse qui n’est pas en HTTPS |
| Comment crée-t-on un compte ? | Deux façons, à cocher toutes les deux : adresse e-mail et mot de passe ; numéro de téléphone et code reçu par SMS (proposé pour envoyer une demande quand l’exploitant a ouvert ce service) |
| Adresse pour supprimer un compte | `https://<domaine définitif>/suppression-compte` |
| Peut-on demander la suppression de données sans supprimer le compte ? | Non : aucun parcours dédié n’existe |
| Validation indépendante de la sécurité | Non |

## Types de données

« Éphémère » : gardée en mémoire le temps de répondre, puis oubliée.

| Type Google | Collectée | Partagée | Éphémère | Obligatoire | Finalités | Ce que c’est |
|---|---|---|---|---|---|---|
| Nom | Oui | Non | Non | Oui | Fonctionnement, gestion du compte | Prénom et nom |
| Adresse e-mail | Oui | Non | Non | Oui | Fonctionnement, gestion du compte | Compte et connexion |
| Identifiants utilisateur | Oui | Non | Non | Oui | Fonctionnement, gestion du compte | Identifiant du compte |
| Numéro de téléphone | Oui | Non | Non | Oui | Fonctionnement, gestion du compte | Contact pour l’intervention |
| Adresse | Oui | Oui | Non | Oui | Fonctionnement | Lieu d’intervention, adresses enregistrées, sites |
| Autres informations personnelles | Oui | Non | Non | Non | Fonctionnement | Artisans : entreprise, SIRET, forme juridique, effectif |
| Historique des achats | Oui | Non | Non | Oui | Fonctionnement | Devis acceptés, montants et état des règlements |
| Position précise | Oui | Oui | Non | Non | Fonctionnement | Repère d’intervention ; trajet de l’artisan s’il l’active |
| Position approximative | Oui | Oui | Non | Non | Fonctionnement | Même usage, quand la personne n’autorise que la position approximative |
| Autres messages dans l’application | Oui | Non | Non | Non | Fonctionnement | Messages d’un dossier et échanges avec l’assistance |
| Photos | Oui | Non | Non | Non | Fonctionnement | Panne, justificatifs, travaux |
| Historique des recherches dans l’application | Oui | Non | Oui | Non | Fonctionnement | Recherche d’un dossier, d’un site ou d’une adresse |
| Autre contenu généré par l’utilisateur | Oui | Non | Non | Oui | Fonctionnement | Description de la panne, devis, comptes rendus, avis |
| Identifiants de l’appareil ou autres | Oui | Non | Non | Non | Fonctionnement | Jeton de notification, si la personne l’active |

Tous les autres types : **non** (paiement, vidéos, audio, fichiers, agenda, contacts du téléphone, santé, navigation, incidents, diagnostics, statistiques d’utilisation).

## Pourquoi ces réponses sur le partage

- **Adresse et position : oui, par prudence.** Le texte d’adresse et les points sont envoyés à l’IGN Géoplateforme pour trouver l’adresse et calculer le trajet ; la zone de la carte affichée est demandée à OpenStreetMap ; le service d’adresses du téléphone peut recevoir un point si l’IGN ne trouve rien. Aucun contrat de sous-traitance avec eux n’est enregistré dans le projet. Finalité du partage : fonctionnement de l’application.
- **Stripe, Expo, Google (notifications) et l’envoi des e-mails** agissent pour le compte du service. Google ne compte pas ces prestataires comme un partage.
- **Le client et l’artisan d’un même dossier** voient les coordonnées utiles à l’intervention. La personne le demande elle-même en déposant ou en acceptant une demande ; Google ne compte pas cela comme un partage.
- **Paiement : non collecté.** La carte et l’IBAN sont saisis sur les pages de Stripe, dans le navigateur.

## Suppression du compte

La demande se fait dans l’application (« Profil », puis « Supprimer mon compte ») ou sur le site. Une réponse est donnée dans un délai d’un mois au plus. Les paiements, factures, avoirs et devis acceptés sont conservés ; la page de suppression le dit.

## À refaire si le code change

Reprendre ce fichier, `confidentialite-apple.md` et `app.json` ensemble.
