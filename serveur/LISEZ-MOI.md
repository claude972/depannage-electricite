# Serveur DomDépannage

Le site et les briques libres de Supabase (base, comptes, API, fichiers, temps réel) sur le VPS du propriétaire, sans service Supabase ni Vercel.

- Emplacement : `/opt/domdepannage/code` ; projet Docker `domdepannage` ; porte sur `127.0.0.1:8470`.
- Adresses : `domdepannage.srv2081633.hstgr.cloud` (site) et `domdepannage-api.srv2081633.hstgr.cloud` (API).
- Isolement : réseau, volumes, secrets et limites de ressources propres ; aucun réseau commun avec les autres projets. Le Caddy partagé (80/443) est le seul point de passage : il joint la porte par l'adresse interne de la machine (`PASSERELLE_PARTAGEE`), fermée à internet.
- Le serveur porte d'autres projets en service : ne jamais agir hors du projet Docker `domdepannage`.

| Besoin | Commande |
| --- | --- |
| Mettre à jour depuis le Mac | `serveur/envoyer.sh root@<serveur>` (envoie le dernier commit, applique les migrations manquantes) |
| Ouvrir au public | `serveur/ouvrir.sh` sur le serveur (Caddy partagé, retour arrière automatique) |
| Essayer une demande jusqu'au devis accepté | `serveur/essai-parcours.sh` sur le serveur (comptes fictifs, mots de passe dans `serveur/comptes-essai.env`) |
| Sauvegarde chiffrée | `serveur/sauvegarder.sh` ; recopier `CLE_SAUVEGARDE` hors du serveur |

- Secrets : `serveur/.env` (créé à l'installation) et `serveur/secrets-site.env` (Stripe et autres variables de `.env.example`, à créer), jamais versionnés.
- E-mails : sans `SMTP_*` dans `.env`, ils restent dans la boîte de test interne `courriels` et n'atteignent personne. Pour envoyer de vrais e-mails (compte, mot de passe, invitations) : `ssh -t root@serveur /opt/domdepannage/code/serveur/courriels.sh`, qui demande l'adresse et le mot de passe d'application, envoie un essai, puis n'enregistre que si l'essai passe. Il ouvre ensuite les notifications par e-mail.
- Notifications par e-mail (devis, rendez-vous, messages…) : même compte d'envoi, une vérification par minute en base, seulement pour les personnes qui les ont activées dans leurs préférences. `serveur/notifications.sh` les ouvre après un essai réel, `serveur/notifications.sh fermer` les arrête. Au plus 40 par heure et 300 par jour ; pour changer, écrire `NOTIFICATIONS_EMAIL_MAX_HEURE` et `NOTIFICATIONS_EMAIL_MAX_JOUR` dans `.env`, puis relancer `serveur/installer.sh`. Un envoi douteux n'est jamais refait, pour éviter les doublons.
- Non fait : sauvegarde planifiée, copie hors du serveur, essai de restauration, surveillance.
