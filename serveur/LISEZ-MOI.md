# Serveur DomDépannage

Le site et les briques libres de Supabase (base, comptes, API, fichiers, temps réel) sur le VPS du propriétaire, sans service Supabase ni Vercel.

- Emplacement : `/opt/domdepannage` ; projet Docker `domdepannage` ; porte sur `127.0.0.1:8470`.
  - `code` : version en service, remplacée à chaque envoi ; `precedent` : version d'avant, pour `revenir.sh`.
  - `etat` : `.env`, `secrets-site.env`, sauvegardes, résultats des contrôles. **Aucun script de mise à jour n'y supprime quoi que ce soit** ; un fichier trouvé en double est gardé dans `etat/a-verifier`.
- Adresses : `domdepannage.srv2081633.hstgr.cloud` (site) et `domdepannage-api.srv2081633.hstgr.cloud` (API).
- Isolement : réseau, volumes, secrets et limites de ressources propres ; aucun réseau commun avec les autres projets. Le Caddy partagé (80/443) est le seul point de passage : il joint la porte par l'adresse interne de la machine (`PASSERELLE_PARTAGEE`), fermée à internet.
- Le serveur porte d'autres projets en service : ne jamais agir hors du projet Docker `domdepannage` (et de sa pile d'essai `domdepannage-essai`). Jamais de `docker … prune` global : le cache de construction est commun à tous les projets.

| Besoin | Commande |
| --- | --- |
| Mettre à jour depuis le Mac | `serveur/envoyer.sh root@<serveur>` : envoie le dernier commit poussé, puis contrôle le fichier de la porte, construit, sauvegarde, migre, bascule et vérifie `/api/health` par la porte |
| Revenir à la version précédente | `serveur/revenir.sh` sur le serveur : image et code, pas la base |
| Ouvrir au public | `serveur/ouvrir.sh` (Caddy partagé, retour arrière automatique) |
| Créer le compte administrateur du propriétaire | `ssh -t root@<serveur> /opt/domdepannage/code/serveur/administrateur.sh` |
| Envoyer de vrais e-mails | `ssh -t root@<serveur> /opt/domdepannage/code/serveur/courriels.sh` |
| Sauvegarder maintenant | `serveur/sauvegarder.sh` (automatique chaque nuit et avant chaque mise à jour) |
| Prouver qu'une sauvegarde se restaure | `serveur/restaurer.sh [archive]` (automatique chaque dimanche, dans une pile à part) |
| Remettre une sauvegarde en service | `serveur/restaurer.sh --en-place <archive>`, avec confirmation à taper |
| Contrôler maintenant | `serveur/surveiller.sh` (automatique toutes les 5 minutes) |
| Lire les tâches automatiques | `systemctl list-timers 'domdepannage-*'` ; `journalctl -u domdepannage-sauvegarde` (ou `-essai-restauration`, `-surveillance`) |
| Fermer les comptes d'essai | `serveur/essai-parcours.sh --nettoyer`, après avoir créé le vrai administrateur |

Une mise à jour refuse de commencer s'il reste moins de 5000 Mo libres (`PLACE_CONSTRUCTION_MO` pour changer ce seuil). Renvoyer la version déjà en service garde la version précédente. Avant une mise à jour, la copie hors du serveur est tentée ; si elle échoue, c'est dit et la mise à jour continue avec la copie faite sur place. Toujours passer par ces scripts plutôt que par `docker compose` à la main : eux seuls savent où sont les réglages (`etat`).

Première installation : `envoyer.sh` dépose le code puis s'arrête faute de réglages ; lancer alors, dans `/opt/domdepannage/code/serveur`, `HOTE_SITE=… HOTE_API=… ./installer.sh`. En cas d'incident : `docs/EXPLOITATION_REPRISE.md`.

## Réglages (`etat/.env`, jamais versionné)

- Créés à l'installation, jamais réécrits : mots de passe de la base (un par service), clés, `CLE_SAUVEGARDE`. **Recopier `CLE_SAUVEGARDE` hors du serveur** : sans elle, aucune sauvegarde ne s'ouvre.
- `APP_ENVIRONMENT` : `production` sur le serveur public. `recette` seulement pour permettre `essai-parcours.sh`.
- `PLATFORM_FEE_BPS` (1500 par défaut, soit 15 %) et `WARRANTY_REQUESTS_ENABLED` (`true` par défaut) suivent les décisions du propriétaire et l'emportent sur `secrets-site.env`. La garantie reste fermée tant que ses conditions ne sont pas publiées dans l'administration.
- `PUBLIC_CALLBACK_INTAKE_ENABLED` reste fermé (dans `secrets-site.env`) tant que personne n'est désigné pour rappeler.
- Facultatifs, inactifs si vides : `DESTINATION_EXTERNE=compte@machine:/dossier` (copie des sauvegardes hors du serveur) et `ALERTE_EMAIL` (alertes de surveillance ; demande `courriels.sh`).
- `etat/secrets-site.env` : Stripe et autres variables de `.env.example`, à créer.

Sans `SMTP_*`, les e-mails restent dans la boîte de test interne `courriels` et n'atteignent personne. `courriels.sh` demande l'adresse et le mot de passe d'application, envoie un essai, puis n'enregistre que si l'essai passe.

- Notifications par e-mail (devis, rendez-vous, messages…) : même compte d'envoi, une vérification par minute en base, seulement pour les personnes qui les ont activées dans leurs préférences. `serveur/notifications.sh` les ouvre après un essai réel, `serveur/notifications.sh fermer` les arrête. Au plus 40 par heure et 300 par jour ; pour changer, écrire `NOTIFICATIONS_EMAIL_MAX_HEURE` et `NOTIFICATIONS_EMAIL_MAX_JOUR` dans `.env`, puis relancer `serveur/installer.sh`. Un envoi douteux n'est jamais refait, pour éviter les doublons.

- Moteurs de recherche : fermés par défaut. Pour ouvrir, mettre `SITE_INDEXABLE=true` dans `etat/.env`, puis reconstruire l'image du site (lu à la construction).

## Comptes d'essai

`essai-parcours.sh` crée un client, un artisan et un administrateur fictifs ; l'artisan est masqué à la fin de chaque essai. `--nettoyer` retire l'artisan des recherches, annule les dossiers d'essai, puis, s'il existe un autre administrateur, ferme les trois comptes et passe le serveur en production. Les comptes sont bloqués, pas supprimés : des dossiers s'y rattachent.

## Limites

- Les sauvegardes sont sur le même disque que les données tant que `DESTINATION_EXTERNE` est vide.
- La surveillance tourne sur le serveur : elle ne peut pas signaler l'arrêt du serveur lui-même.
- Le temps réel se connecte à la base avec le compte principal, comme le montage standard de Supabase ; les autres services ont chacun le leur.
- Seules les images du site en service et de la version précédente sont gardées. Le cache de construction, commun aux autres projets, n'est pas nettoyé.
