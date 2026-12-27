# Relais pour ChatGPT / Codex — DomDépannage

> Mise à jour après reprise du 26 décembre. Les deux lots sont intégrés. Voir [le journal de vérification](PROGRESS.md#reprise-après-claude--26-décembre-2026) et [ce qui reste à livrer](RESTE_A_LIVRER_ACTUEL.md) avant de reprendre les étapes ci-dessous. Le texte de Claude est conservé pour mémoire.

> **Nouvelle demande du propriétaire, 27 décembre : modifier toutes les pages** dans le style « La photo », vert profond. C'est la prochaine étape. Images, couleurs et liste des pages : [REFONTE_VERT_PROFOND.md](REFONTE_VERT_PROFOND.md).

Document à lire en premier. Rédigé le 26 décembre 2026 par Claude, à la demande du propriétaire.
État : Claude s'est arrêté à la demande du propriétaire. **ChatGPT finit.** Aucun agent de Claude ne travaille plus sur ce code.

**Commencer par le § 6 (ce qu'il reste à faire), dans l'ordre.**

## 1. Le propriétaire et sa demande
- Il veut l'application **finie et livrée sur l'App Store et Google Play**.
- Il parle français, écrit surtout depuis son téléphone, et n'est pas développeur. Répondre court, en français simple, sans jargon.
- Il a déjà douté que les essais étaient vraiment faits : montrer des captures, dire ce qui n'est pas vérifié, ne jamais annoncer une mise en ligne qui n'a pas eu lieu.
- « Tout ce qui me concerne, tu mets de côté et tu fais le reste. Ne m'attends pas pour avancer. »
- Hébergement : **son VPS seulement**, isolé de ses autres projets. Ni Vercel, ni Supabase cloud.
- E-mails et Stripe : plus tard, c'est lui qui saisit ses mots de passe et ses clés.

## 2. Règles à ne pas franchir
- Lire `AGENTS.md`, `DESIGN.md`, `docs/BLUEPRINT.md`, `docs/DECISIONS.md`, `docs/PROGRESS.md`.
- Aucun secret dans Git, dans une conversation ou dans une capture. Le propriétaire ne doit jamais envoyer un mot de passe par message : il le tape dans `serveur/administrateur.sh`, `serveur/courriels.sh` ou `serveur/stripe.sh`.
- Sur le VPS, ne toucher qu'au projet Docker `domdepannage` et à `/opt/domdepannage`. Demander avant de modifier le Caddy partagé. Aucun `docker prune` global.
- Ne pas toucher à Happy Îles ni à studio-stories (autres projets, autres machines colima).
- N'inventer ni coordonnée, ni SIRET, ni avis, ni délai, ni obligation légale.
- Ne pas supprimer ce qu'on n'a pas créé sans regarder dedans puis demander.

## 3. Où est le travail
| Quoi | Où |
| --- | --- |
| Code (GitHub) | `claude972/depannage-electricite`, branche `claude/livraison-stores-20261223` |
| Copie de travail | `/Volumes/DomDepannage/depannage-essais/site` (disque externe) |
| Image disque à monter | `hdiutil attach /Volumes/Stockage/Projets/depannage-essais-disque.sparsebundle -nobrowse` |
| Lots inachevés | branches `finition/moderation` et `finition/finitions`, dossiers `/Volumes/DomDepannage/lots/f-*` |
| Pièces copiées dans le dépôt | `docs/qa/finition-2026-12-26/` : constats, contrats, consignes des parcours, scripts de répétition |
| Constats de l'audit | `/Volumes/DomDepannage/depannage-essais/qa/finition/defauts.json` (247 lignes, avec doublons) |
| Ce que la base et les routes offrent | `/Volumes/DomDepannage/depannage-essais/qa/finition/contrats.md` |
| Plan de finition | `docs/PLAN_FINITION_2026-12-26.md` |
| Captures de l'audit | `/Volumes/Stockage/Projets/depannage-preuves-20261225/` |
| Site public | `https://domdepannage.srv2081633.hstgr.cloud` |
| API publique | `https://domdepannage-api.srv2081633.hstgr.cloud` |

Le dossier `/Volumes/Stockage/Projets/App application dépannae ` (avec une espace finale) est l'ancienne racine du projet, sur la branche `main`. Le travail récent n'y est pas.

Ne pas retirer le dossier `/Volumes/DomDepannage/lots/mobile` : ses `node_modules` servent aux autres copies de l'application mobile.

## 4. Technique
Next.js 16, Supabase auto-hébergé (Postgres 17, Auth, PostgREST, Storage, Realtime), application Expo SDK 58 dans `apps/mobile`, Docker Compose dans `serveur/`, tests avec `tsx --test`, revues SQL sur PGlite.

Allumer la copie locale, depuis `/Volumes/DomDepannage/depannage-essais` :

```bash
. ./docker.sh; colima_dd start; cd site; bash -c 'export ENV_FICHIER=$PWD/serveur/local.env COMPOSE_LOCAL=$PWD/serveur/local/compose.yaml; . serveur/commun.sh; dc up -d --no-build --wait base comptes fichiers courriels api direct porte'
```

Puis `serveur/local/site.sh --construire` et `serveur/local/site.sh`. Site `https://localhost:8443`, API `:8444`, boîte de test `http://localhost:8025`.

Pièges connus :
- Écrire les fichiers temporaires sur le disque externe : `export TMPDIR=/Volumes/DomDepannage/tmp`. Le disque du Mac s'est déjà rempli et tout s'est arrêté.
- Éteindre les machines colima inutilisées : leur mémoire déborde sur le disque du Mac.
- `next-env.d.ts` change à chaque construction : `git checkout next-env.d.ts` avant d'enregistrer.
- Les revues `tests/sql-phase2-lot-a-*` se lancent une par une ; elles échouent en parallèle.
- Les tests ont besoin de `PGLITE_MODULE=/Volumes/DomDepannage/depannage-essais/outils/node_modules/@electric-sql/pglite/dist/index.js`.
- Les tests avec navigateur ont aussi besoin de `QA_PLAYWRIGHT_PATH=/Volumes/DomDepannage/depannage-essais/outils/node_modules/playwright` et `QA_CHROMIUM_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"`.

## 5. Mise en ligne
Répétée en entier le 26 décembre sur une machine d'essai (`/Volumes/DomDepannage/tmp/repetition.sh`) : mise à jour depuis la version en ligne, sauvegarde relue, retour en arrière et chemin inverse, parcours fictif, nettoyage, remise en place d'une sauvegarde.

Ordre sur le vrai serveur (`root@100.119.173.125`, par Tailscale ; la connexion demande une validation du propriétaire) :
1. Regarder l'état sans rien changer, vérifier 5 Go libres.
2. `serveur/envoyer.sh root@100.119.173.125` (refuse un commit non poussé ; fait la sauvegarde avant de migrer).
3. `serveur/essai-parcours.sh --nettoyer` : retire l'**artisan fictif** visible au 97200, puis s'arrête tant qu'il n'y a pas de vrai administrateur.
4. Le propriétaire lance `serveur/administrateur.sh`, puis on relance `--nettoyer`.
5. `serveur/restaurer.sh` une fois, puis contrôler les pages publiques et les autres sites du serveur.

En cas de problème : `serveur/revenir.sh` (code), `serveur/restaurer.sh --en-place` (base).

## 6. Ce qu'il reste à faire, dans l'ordre

Le propriétaire ne doit rien décider pour les étapes A à D.

### A. Terminer les deux lots inachevés
Ils ont été coupés en plein travail. Le dernier commit de chaque branche est marqué `wip` : **non testé**.

**1. `finition/moderation` — retrait des messages signalés** (Apple 1.2 et Google Play le demandent quand des utilisateurs s'écrivent)
- Écrit : migrations `20261226201001` (retirer et rétablir un message, original gardé pour l'administration seule) et `20261226201002` (preuve d'acceptation des conditions à l'inscription), revue `tests/sql-reported-message-moderation-review.mjs`, début de la route `app/api/support/[id]/message`.
- À faire : boutons Retirer / Rétablir dans la demande d'assistance née d'un signalement ; l'administration est prévenue d'un signalement ; une personne bloquée pendant qu'elle écrit garde son texte ; case d'acceptation non cochée à l'inscription, avec liens vers les conditions et les règles des messages ; envoi de cette acceptation par l'application mobile **sans casser l'inscription mobile**.

**2. `finition/finitions` — derniers détails**
- Écrit : mots techniques remplacés côté client, artisan et administration ; début de la fiche d'organisation ; migration `20261226202001` (pas de nouveau créneau quand l'artisan est en route).
- À faire ou à vérifier : dossier annulé sans blocs « Rendez-vous » ; membres et sites dans la fiche d'organisation ; technicien d'équipe sans compte artisan qui retrouve son équipe ; heures encore à l'heure de l'appareil (invitation d'équipe, statistiques artisan, messages) ; pas d'avertissement « compte de versement » à l'artisan tant que Stripe n'est pas ouvert ; validité du devis envoyée avec le devis ; code interne d'un paiement remplacé par la référence du dossier.
- Conflit attendu à la réunion : `components/courant-app.tsx`.

Faire relire chaque lot par un second regard, puis réunir dans `claude/livraison-stores-20261223`.

### B. Relire deux lots déjà réunis mais pas relus par un second agent
- **Entreprise** (`finition/ecran-entreprise`) : l'auteur a été coupé avant son compte rendu.
- **Application mobile** (dernière partie de `finition/ecran-commun`) : jamais regardée sur un simulateur ni sur un téléphone.
  - Limites connues : le motif d'annulation part comme message, il n'est pas enregistré avec l'annulation ; pas de pastille de non-lus pour artisans et entreprises ; la contestation d'un avis et la clôture par l'administration restent sur le site ; le second facteur s'active seulement sur le site.

### C. Prouver que tout marche, à l'écran
Presque tout a été testé avec de **fausses réponses**. Il faut rejouer avec la vraie base locale, captures à l'appui (`docs/qa/finition-2026-12-26/consignes-parcours.md`, outils dans `/Volumes/DomDepannage/depannage-essais/qa/contre/`).
1. Construire et ouvrir la copie locale (§ 4). **Elle contient encore une ancienne construction.** Appliquer les nouvelles migrations avec `serveur/schema.sh`.
2. Rejouer les huit parcours : demande du client ; devis et annulation ; artisan (candidature avec les trois pièces obligatoires, mission, rendre une mission) ; déplacement et compte rendu ; administration ; litige et garantie ; entreprise ; visiteur et compte.
3. Regarder en particulier : le second facteur de l'administrateur avec un vrai code ; la clôture d'un dossier par l'administration ; les photos du dossier et la carte avec les nouvelles règles de sécurité ; signaler et bloquer ; mot de passe oublié (`GOTRUE_SECURITY_UPDATE_PASSWORD_REQUIRE_CURRENT_PASSWORD` : retirer cette ligne si elle bloque) ; le téléchargement « Mes données » ; 390 px et 1280 px, thème clair et sombre.
4. Application mobile sur simulateur iPhone et émulateur Android.
5. Points de l'audit dont la preuve était contestée : champ `raison` dans `docs/qa/finition-2026-12-26/defauts.json`.

### D. Tests automatiques avant la mise en ligne
<!-- tests:debut -->
Résultats du 26 décembre au soir, sur la version réunie (tout, sauf les deux lots du A) :
- Types du site et du mobile : aucune erreur.
- Tests sans navigateur : 2 040 réussis, 0 échec, 2 sautés.
- Tests avec navigateur : 394 réussis, 4 échecs. Les quatre sont corrigés et rejoués un par un avec succès : trois textes de test dépassés, et un vrai défaut (en-tête public trop haut à 320 px).
- Revues SQL : 125 lancées, 7 échecs, tous rejoués seuls avec succès : cinq délais dépassés parce que le Mac était chargé, deux faux serveurs de test à aligner sur le code.
- La suite entière n'a pas été relancée d'un bloc après ces dernières corrections.
<!-- tests:fin -->
- **Pas encore rejoué depuis la réunion des écrans :** les parcours réels, et les huit fichiers de test qui veulent leur propre copie du site : `tests/ui/message-history.test.ts`, `tests/ui/finance-proofs.test.ts`, `tests/ui/recipient-quotes.test.ts`, `tests/ui/site-records.test.ts`, `tests/ui/enterprise-approvals.test.ts`, `tests/ui/missions-nearest-mounted.test.ts`, `tests/ui/document-history.test.ts`, `tests/ui/notification-center-pages.test.ts`.
- Relancer après la réunion des deux lots. Revues SQL : trois à la fois au plus, et celles nommées `lot-a` une par une.
- Sans `QA_CHROMIUM_PATH` et `QA_PLAYWRIGHT_PATH`, les tests avec navigateur sont **sautés** : une suite verte ne prouve alors rien sur les écrans.

### E. Mettre en ligne (§ 5)
- Refaire une fois la répétition avec la version finale : la répétition réussie portait sur `196f984`, **avant** la réunion des écrans.
- Le propriétaire doit valider un lien Tailscale pour ouvrir la connexion au serveur.
- La version en ligne est toujours `5551f02`, du 25 décembre.
- **Urgent : un artisan fictif, créé par mes essais, apparaît disponible au 97200 sur le site public.** `serveur/essai-parcours.sh --nettoyer` le retire.
- L'administrateur doit activer un second facteur, sinon les réglages et la finance restent fermés.

### Refonte de toutes les pages, avant les magasins
- Demandée le 27 décembre. Tout est dans [REFONTE_VERT_PROFOND.md](REFONTE_VERT_PROFOND.md) : site, client, artisan, entreprise, administration et application mobile.
- Rien n'est commencé dans le code : seules treize images existent.
- Les captures des magasins se prennent après.

### F. Magasins d'applications
- Textes prêts dans `apps/mobile/store/`. Captures à prendre sur la version finale (`captures.md`).
- Construire les versions définitives iPhone et Android, puis les envoyer depuis les comptes du propriétaire.
- iPad exclu de la première version.

### G. Terminer
- Mettre à jour `docs/PROGRESS.md`, `docs/DECISIONS.md` et `docs/RESTE_A_LIVRER_ACTUEL.md` (son contenu date de novembre).
- Quatre demandes de fusion GitHub sont ouvertes : 8, 9, 13 et 14. Rien n'est fusionné dans `main`.
- Envoyer au propriétaire des captures et un bilan court, avec ce qui n'est pas vérifié.

## 7. Ce qui dépend du propriétaire
À lui demander simplement, une chose à la fois. Rien de cela ne bloque A à D.
1. Valider le lien de connexion au serveur, le jour de la mise en ligne.
2. Créer son compte administrateur (`serveur/administrateur.sh`), puis activer le second facteur.
3. Adresse d'envoi des e-mails (`serveur/courriels.sh`). Aucun vrai e-mail n'est encore parti.
4. Compte Stripe (`serveur/stripe.sh`). Aucun paiement réel n'a été essayé.
5. Comptes Apple Developer et Google Play, numéro D-U-N-S (`apps/mobile/store/a-faire-proprietaire.md`), Firebase pour les notifications Android.
6. Téléphone public et identité légale : raison sociale, SIRET, adresse, TVA, assurance, médiateur.
7. Nom de domaine, puis ouverture aux moteurs de recherche.
8. Durées de conservation, sauvegarde hors du serveur, conditions de garantie, relecture juridique.
9. Choix commerciaux : intervention corrective gratuite (qui paie), débit d'une empreinte sans action du client, majoration d'urgence d'office, téléphone du client montré au technicien.
10. Essai sur de vrais téléphones.

## 8. Ménage restant sur le Mac
- Double à supprimer, avec l'accord déjà donné par le propriétaire le 26 décembre : `/Volumes/DomDepannage/ancienne-copie-mac` (7 Go). La sécurité de Claude a refusé de le faire. Une archive vérifiée existe : `/Volumes/Stockage/Projets/depannage-archives/ancienne-copie-mac-2026-12-26.tar.gz`.
- Machine d'essai du serveur : profil colima `repetition`, éteint, à garder pour refaire la répétition.
