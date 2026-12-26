# Confidentialité de l’app (Apple)

Réponses à recopier dans App Store Connect, rubrique « Confidentialité de l’app ». Elles sont tirées du code et reprennent la liste de `app.json` (`NSPrivacyCollectedDataTypes`) ; `tests/store-listing.test.ts` refuse un écart entre les deux.

## Réponses générales

- Collectez-vous des données ? **Oui.**
- Pour chaque type ci-dessous : liée à l’utilisateur **oui** ; utilisée pour le suivi **non** ; finalité **fonctionnement de l’app** uniquement.
- Aucun outil de publicité, de mesure d’audience ou de rapport d’incident n’est installé dans l’application.

## Types de données à cocher

| À cocher chez Apple | Nom dans `app.json` | Ce que l’application envoie |
|---|---|---|
| Nom | `Name` | Prénom et nom : compte, demande, adresse enregistrée, signature d’un compte rendu |
| Adresse e-mail | `EmailAddress` | Compte et connexion |
| Numéro de téléphone | `PhoneNumber` | Compte et contact pour l’intervention |
| Adresse physique | `PhysicalAddress` | Lieu d’intervention, adresses enregistrées, sites, adresse de l’entreprise de l’artisan |
| Lieu précis | `PreciseLocation` | Repère d’intervention ; trajet de l’artisan s’il active le partage. Pendant l’utilisation seulement |
| Photos ou vidéos | `PhotosorVideos` | Photos de la panne, des justificatifs et des travaux. Aucune vidéo |
| E-mails ou SMS | `EmailsOrTextMessages` | Messages échangés dans un dossier entre client et artisan |
| Assistance client | `CustomerSupport` | Demandes écrites à l’assistance et réponses |
| Autre contenu utilisateur | `OtherUserContent` | Description de la panne, devis, comptes rendus, avis, candidature de l’artisan (entreprise, SIRET) |
| Historique d’achats | `PurchaseHistory` | Devis acceptés, montants et état des règlements liés au compte |
| Identifiant utilisateur | `UserID` | Identifiant du compte |
| Identifiant de l’appareil | `DeviceID` | Jeton de notification, seulement si la personne active les notifications sur ce téléphone |

## À ne pas cocher, et pourquoi

| Type | Raison vérifiée dans le code |
|---|---|
| Informations de paiement | La carte et l’IBAN se saisissent sur les pages de Stripe, hors de l’application. L’application n’y a jamais accès ; Apple dispense alors de les déclarer |
| Contacts | Le carnet d’adresses du téléphone n’est jamais lu |
| Historique de recherche | Les recherches servent à répondre sur le moment et ne sont pas enregistrées par le code |
| Historique de navigation, données d’utilisation, diagnostics | Aucun outil ne les relève |
| Données sensibles, santé, audio | Rien n’est demandé ; l’accès au micro est désactivé |

## Services qui reçoivent une partie des données

- Serveur de DomDépannage : comptes, base de données et fichiers.
- Stripe : règlement et compte de versement des artisans, sur ses propres pages.
- IGN Géoplateforme : texte d’adresse recherché, point à situer et calcul du trajet.
- OpenStreetMap : fond de carte. Il reçoit l’adresse IP et la zone affichée.
- Service d’adresses du téléphone (Apple ou Google) : point à situer, seulement si l’IGN ne trouve rien et si la position est autorisée.
- Expo, puis Apple ou Google : jeton de notification et message au texte toujours identique, sans nom, adresse ni montant. Seulement si les notifications sont ouvertes par l’exploitant et activées par la personne.
- Service d’envoi des e-mails choisi par l’exploitant : adresse e-mail et contenu de l’e-mail.

## À refaire si le code change

Reprendre ce fichier et `app.json` avant d’ajouter un outil de mesure, de publicité, de rapport d’incident ou un nouveau type de donnée.
