# Relais pour ChatGPT / Codex — DomDépannage

Document à lire en premier. Rédigé le 26 décembre 2026 par Claude, à la demande du propriétaire.
État : **PROVISOIRE, travail en cours** (voir « Où on en est »).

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
| Écrans en cours | branches `finition/ecran-*`, dossiers `/Volumes/DomDepannage/lots/e-*` |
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

## 5. Mise en ligne
Répétée en entier le 26 décembre sur une machine d'essai (`/Volumes/DomDepannage/tmp/repetition.sh`) : mise à jour depuis la version en ligne, sauvegarde relue, retour en arrière et chemin inverse, parcours fictif, nettoyage, remise en place d'une sauvegarde.

Ordre sur le vrai serveur (`root@100.119.173.125`, par Tailscale ; la connexion demande une validation du propriétaire) :
1. Regarder l'état sans rien changer, vérifier 5 Go libres.
2. `serveur/envoyer.sh root@100.119.173.125` (refuse un commit non poussé ; fait la sauvegarde avant de migrer).
3. `serveur/essai-parcours.sh --nettoyer` : retire l'**artisan fictif** visible au 97200, puis s'arrête tant qu'il n'y a pas de vrai administrateur.
4. Le propriétaire lance `serveur/administrateur.sh`, puis on relance `--nettoyer`.
5. `serveur/restaurer.sh` une fois, puis contrôler les pages publiques et les autres sites du serveur.

En cas de problème : `serveur/revenir.sh` (code), `serveur/restaurer.sh --en-place` (base).

## 6. Où on en est
À compléter en fin de travail.

## 7. Ce qui dépend du propriétaire
Voir la liste du `docs/PLAN_FINITION_2026-12-26.md` : adresse d'envoi des e-mails, Stripe, comptes Apple et Google, téléphone, mentions légales, compte administrateur, durées de conservation, sauvegarde hors du serveur, nom de domaine, conditions de garantie, essai sur de vrais téléphones.
