# Essais complets du 24 décembre 2026 (hors Stripe)

Copie complète du service sur le Mac (base, connexion, fichiers, e-mails, site), comptes synthétiques, application iPhone
et application Android reliées à cette copie. Le paiement a été simulé en base locale : aucun appel à Stripe.

## Joué à l’écran
| Surface | Rôles | Résultat |
|---|---|---|
| Site, 1280 et 390 px | visiteur, client, artisan, entreprise, lecture seule, administrateur | 73 parcours joués, 49 constats relevés ; restes connus ci-dessous |
| iPhone 17 (simulateur) | les cinq rôles connectés | demande avec photo et adresse enregistrée, devis refusé puis accepté, compte rendu, avis, garantie, demande d’entreprise |
| Android 14 (émulateur) | les cinq rôles connectés | inscription, demande, offre, devis, trajet, photos (appareil et galerie), clôture, messages, assistance, garantie, coupure réseau, police 150 %, mode sombre |

## Corrigé pendant ces essais
- Artisans prévenus et liste d’offres à jour sans recharger ; réponse de garantie notifiée au client.
- Demande commencée avant l’inscription conservée ; lien de confirmation renvoyé à la demande.
- Avenant en attente : l’intervention ne peut plus être terminée avant la réponse. Créneau occupé et mission prise expliqués.
- Recherche client sans tenir compte des accents ; heures de Martinique partout.
- Application : garantie et avis déjà donné visibles, adresses enregistrées proposées, documents à jour après un devis,
  clavier Android qui cachait le champ actif, page introuvable en français, menu rétabli après une coupure.

## Non couvert ou restant
- Stripe : règlement réel, commission, reversement, remboursement, litige, carte enregistrée.
- E-mails réels (aucun serveur d’envoi configuré), dont les invitations d’équipe ; notifications push réelles.
- Téléphones physiques, publication sur l’App Store et Google Play.
- Informations de l’exploitant à fournir : contact, hébergeur, TVA, équipe.
- Le brouillon d’une demande faite en étant connecté est perdu si la page est rechargée (mineur).
- La validité d’un devis se termine à minuit UTC, soit 20 h en Martinique le dernier jour (règle inscrite dans la base, mineur).
