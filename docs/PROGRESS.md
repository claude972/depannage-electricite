# Progression

État du 30 octobre 2026. La présence de code ne signifie pas validation en production ; la revue détaillée et les limites sont consignées dans `docs/QA.md`.

## Réalisé et contrôlé
- Phase 0 : spécification finale et maquettes analysées ; blueprint à huit phases rédigé et contrôlé sans constat par le linter du skill.
- E00 : socle Next.js/React/TypeScript strict, configuration de secrets, CI GitHub et projet Vercel relié au dépôt. Premier lot serveur/infrastructure déjà versionné dans `1033b8d`.
- E01–E03 : interface responsive client/artisan/professionnel, formulaire de demande, estimation indicative, suivi, mission et devis ; démonstration locale explicitement séparée des comptes réels. API et règles SQL d'attribution/transition présentes.
- E04 : Stripe Checkout, onboarding Connect et webhook signé/idempotent implémentés ; aucun paiement bancaire présenté comme vérifié sans clés de test et intégration distante.
- E05 : comptes/profils, approbation artisan, photos/documents privés et notation implémentés ; droits contrôlés dans le code et le harnais PostgreSQL isolé.
- E06 : espaces par type d'activité, sites, budgets, messages et abonnement aux changements Supabase présents ; notifications multicanaux externes non implémentées. Gestion des demandes de garantie présente, activation commerciale désactivée par défaut.
- E07 : approbations configurables, contrats, registre de suivi et reporting consolidé présents ; conformité certifiée, diagnostic photo IA et plusieurs fonctions avancées restent hors validation/livraison, voir QA.

## Preuves avant le lot de livraison
- `npm run check` : TypeScript strict, 11 tests métier et build de production réussis, confirmé par l'agent principal avant autorisation de commit.
- Harnais PostgreSQL isolé : 13 groupes de contrôles réussis sur les deux migrations ; aucune connexion à un projet Supabase existant.
- Revue indépendante : contrats interface/API et contrôles SQL corrigés ; `git diff --check` réussi et scan de secrets sans constat avant commit.
- Déploiement Vercel : application accessible sur https://depannage-electricite-seven.vercel.app . `999b355`, `706d380` et `1db2a0d` contrôlés `READY` ; ce dernier contient les formulaires remplaçant les dialogues natifs. Les essais échoués ou bloqués précédents ne constituent pas une preview validée.
- Navigateur CUA : cycle complet client/artisan/devis (150 € HT, 180 € TTC)/règlement simulé/avis réussi sur `999b355`. Mobile 360 × 800 sans débordement horizontal, menu fonctionnel ; création de contrat desktop 1440 px réussie. Sur `1db2a0d`, approbation via note intégrée, budget de 5 000 € à 5 500 € et réclamation de garantie fictive résolue par l’administrateur de démonstration ont réussi. La demande et le contrat persistent après rechargement puis retour en démonstration ; les références des dossiers sont distinctes.
- CI GitHub : contrôles réussis sur `e5d4577`, `999b355`, `706d380` et `1db2a0d` ; dernier run `41151552077` terminé avec succès (installation propre, types, 11 tests et build).
- Blocage initial de déploiement résolu par attribution des nouveaux commits à l’identité GitHub vérifiée ; aucune réécriture d’historique ni modification des protections Vercel.

## Dépendances bloquantes et limites
- Base Supabase dédiée : création refusée par le fournisseur pour factures en retard dans les organisations du compte. Aucun projet existant modifié. Aucune vraie persistance, confirmation email, Storage ou RLS distante déclarée vérifiée.
- Stripe : clés test/live, secret webhook et comptes Connect indisponibles dans ce projet ; scénario bancaire non exécuté.
- Restent notamment : matching géolocalisé/intelligent, notifications email/SMS/push, archivage automatique, abonnements commerciaux, diagnostic IA, suivi énergétique, rapports d'AG et conformité réglementaire. Ces capacités ne sont pas déclarées terminées.
- Conditions commerciales, garantie, fiscalité, zone de service, coordonnées et marque finale à renseigner avant ouverture à de vrais clients.

## Suite
1. Après résolution de la facturation Supabase, créer la base dédiée et appliquer uniquement à celle-ci les deux migrations versionnées.
2. Configurer les accès Stripe par les canaux de secrets, vérifier les comptes et permissions distants, puis exécuter le paiement de test complet et les reprises webhook.
3. Compléter les conditions commerciales et les fonctions encore non livrées avant toute ouverture à de vrais clients. Les preuves de démonstration ne valent pas une mise en exploitation commerciale.


## Audit complet après les écarts signalés par le propriétaire

- Revue documentaire des cinq PDF disponibles : 71 pages, 66 occurrences de maquettes, 59 images distinctes. Sept images du volume 5 sont des doublons exacts, trois écrans sont nouveaux (fiche bureaux, dashboard bureaux, approbation syndic).
- Audit de tous les écrans et routes, du composant, du CSS, du backend, des migrations, RLS et fichiers de tests. Matrice consolidée de 74 points de couverture ; annexes par rôle et par capacité serveur.
- La référence Super Admin M43 et les vrais back-offices artisan/entreprise sont explicites dans les sources ; l’interface commune actuelle ne les couvre pas complètement.
- 38 domaines de spécification à préciser, 16 contradictions/variantes et dix précisions supplémentaires du volume 5 consignés. L’absence initiale de maquettes bureaux est résolue par le nouveau volume ; les numéros 19–32 restent non identifiés.
- Nouveaux risques/écarts statiques à traiter avant activation : cache professionnel à la déconnexion et garde des vues, retours Auth/Stripe ignorés, accès aux contacts après attribution, règles de payeur/départ de membre d’organisation, historiques bornés et finance incomplète. Ce sont des constats de code, pas des incidents distants démontrés.
- Contrôles fournisseur en lecture seule : aucune variable applicative Vercel et aucun projet Supabase dédié identifié. Le refus de création pour facturation reste le constat historique, sans nouvelle tentative pendant cet audit.
- Aucun nouveau test d’intégration ou paiement n’est prétendu. Les 11 tests et 13 groupes SQL décrits plus haut sont des preuves antérieures, pas une preuve que les manques inventoriés sont résolus.
- Documents de référence : `AUDIT_COMPLET_SPECIFICATIONS.md`, `SPECIFICATIONS_A_COMPLETER.md`, `PLAN_REPRISE.md` et les annexes `audit/`. Aucun code applicatif, service, secret ou déploiement modifié pendant cette revue.


## Intégration documentaire des volumes 6 à 9

- Quatre PDF copiés sans altération et intégralement inspectés : corpus désormais de 9 PDF, 102 pages, 93 occurrences et 63 images distinctes.
- Les 6 occurrences V6, 8 occurrences V7 et 5 occurrences V9 sont des doublons exacts ; V8 a quatre doublons et quatre images nouvelles : À propos, confidentialité, devis client et détail d’intervention.
- Deux nouvelles lignes de couverture publique sont ajoutées ; la matrice passe de 74 à 76 points. Les nouveaux détails client renforcent des manques déjà recensés : refus, PDF, contact, galerie, historique et modification de rendez-vous.
- Neuf précisions V8-Q01–Q09 sont ajoutées au registre, sans transformer les histoires/équipes/garanties/annulation/cookies d’exemple en décisions validées. Le titre FINAL du volume 9 n’a pas modifié la hiérarchie des sources.
- Références et doublons conservés par volume ; les numéros initiaux 19–32 restent non identifiés. Aucun nouveau back-office artisan ou Super Admin n’est apporté par ces volumes, mais les références précédentes restent à réaliser.
- Aucun code applicatif, service distant, secret ou déploiement modifié ; aucune nouvelle exécution de paiement ou de test d’intégration prétendue. Source et couverture sont documentées dans les annexes et le manifeste mis à jour.

## Audit des quatre archives de code

- Lecture statique intégrale : 44 membres, 16 fichiers distincts, dont 12 composants JSX ; aucun conflit de version par nom. Les archives 1/2/4 sont des sous-ensembles exacts de la troisième.
- Originaux conservés dans references/code-archives ; SHA-256 et membres dans docs/audit/INVENTAIRE_ARCHIVES_CODE.json.
- Interfaces de base, sans backend, Stripe ou Super Admin ; aucune capacité intégrée déclarée terminée par ces apports. Corpus PDF et matrice de 76 points inchangés.
- Audit et plan enrichis ; aucun code joint exécuté, aucun code applicatif, secret, service ou déploiement modifié.

## Archive CSS et animations

Lecture intégrale et comparaison SHA-256 de la cinquième archive : 17 membres, 14 identiques, deux variantes et un fichier nouveau. Originaux et manifeste conservés ; cumul de 61 occurrences et 19 contenus distincts. Audit et plan enrichis sur les animations permanentes, réduction du mouvement, délais de fade et collisions CSS. Aucun code fourni exécuté ni code applicatif, service ou déploiement modifié.

## Réaudit demandé et plan réécrit

- Trois collectes indépendantes backend/frontend/sources, consolidées dans docs/audit/REAUDIT_CONSOLIDE.md ; intégrité des 9 PDF et 5 archives recontrôlée.
- Corrections documentaires : références bureaux effectivement fournies, tri des offres plus anciennes d’abord, contrôles fournisseur qualifiés historiques, méthode hash image explicitée. Nouvelles précisions suspension artisan et rejet d’approbation B2B.
- Plan réécrit en phases 0–11 ; sécurité avant parcours réels, poste opérateur tôt, matching minimal dans le socle, trois back-offices suivis séparément. Tableau CSV : les 76 capacités ont une affectation et une cible de vérification.
- Vérifications fraîches : npm run typecheck réussi ; npm test 11 réussis. Aucun build, test cloud, SQL distant, navigateur ou paiement exécuté dans cette révision.
- Aucun code applicatif modifié, aucune infrastructure/secret/donnée distante modifié ; pas de push ni déploiement pendant cette préparation.

## Qualification des 76 capacités — 21 et 22 novembre 2026

- Données commerciales validées par le propriétaire publiées (zone 972xx, garantie plateforme, commission 10 %, règles de prix, identité TTBM SARL) ; voir `docs/DECISIONS.md`.
- Recette web (Playwright), Android (émulateur Pixel 6 API 34, Expo Go) et iOS (simulateur iOS 27.2, Expo Go) ; sept paiements Stripe TEST à 10 % dont un sur Android et un sur iOS.
- Douze commits de correction (`f36ce54e` à `bda85303`) ; suite unitaire 2 178 réussis, 0 échec.
- Matrice : 118 PASS sur 228 cellules (web 56/76, Android 32, iOS 30 ; 53 cellules sans objet en natif). Objectif de 90 % non atteint ; reliquats et décisions attendues dans `docs/qa/RAPPORT_QUALIFICATION_2026-11-22.md`.

## Préparation des stores — 23 et 24 décembre 2026

- Branche `claude/livraison-stores-20261223` (base `ca70b6c9`), non fusionnée, non déployée : profil EAS `production`, paiement selon l’environnement, avis client, candidature artisan et compte de versement natifs, page publique `/suppression-compte`, notifications push natives, CSP et HSTS, tâche CI mobile.
- Permissions iOS inutilisées retirées (Face ID, position permanente, mouvement, précision temporaire).
- Contrôles locaux : 2 535 tests, 2 237 réussis, 298 ignorés, 0 échec ; 103 revues SQL vertes (14 à serveur HTTP rejouées une par une après un échec dû au lancement parallèle) ; builds Turbopack et webpack ; export mobile iOS et Android.
- Migrations `20261123090000` à `20261127090000` et `20261223090000` non appliquées à la recette. Aucune notification push réelle envoyée, aucun paiement réel, aucun téléphone physique.

## VPS ouvert et isolé — 24 décembre 2026

- Adresses publiques en HTTPS : `domdepannage.srv2081633.hstgr.cloud` et `domdepannage-api.srv2081633.hstgr.cloud`. Les 14 autres adresses du serveur répondent comme avant.
- Isolement contrôlé : la porte ne joint plus Odoo, Mailpit, Happy Îles ni Evolution, par nom ou par adresse ; le Caddy partagé ne joint pas la base ; le port 8470 est fermé à internet.
- `serveur/essai-parcours.sh` vert par les adresses publiques : candidature et approbation d'un artisan fictif, demande, offre anonymisée, mission, devis de 86,80 €, acceptation, refus sans connexion. Aucun paiement, e-mail ni notification push réels.
- Builds de recette de l'application reliés au VPS.
- Android compilé en local (arm64) et ouvert dans l'émulateur Pixel 6 API 34 : accueil, services et compte affichés, connexion au VPS constatée. Permission `SYSTEM_ALERT_WINDOW` retirée. Parcours connecté non testé dans les applications.
- Compilation Android locale : le cache Gradle déplacé sur le disque « Stockage » (sensible à la casse) est incohérent (`React` et `react` confondus) ; utiliser un `GRADLE_USER_HOME` neuf.

## Essais complets hors Stripe (24 décembre 2026)

- Site, iPhone et Android essayés avec tous les rôles sur une copie locale ; détail, corrections et limites dans `docs/qa/RAPPORT_ESSAIS_2026-12-24.md`.
- 150 migrations au dépôt ; les trois du 24 décembre (offres et garantie notifiées, avenant avant clôture, recherche sans accents) accompagnent ce lot.
- 24 décembre 2026 au soir : version `3a1c8c8` mise en ligne sur le VPS après sauvegarde chiffrée relue ; 150 migrations, adresses publiques et écrans publics (site, iPhone, Android) contrôlés, autres conteneurs du serveur inchangés. Les parcours connectés ont été joués sur la copie locale, pas sur le site public.

## E-mails (25 décembre 2026)

- Invitations d'entreprise et d'équipe envoyées par e-mail (`lib/features/email/invitation.ts`), par les mêmes réglages `SMTP_*` que les e-mails de compte ; sans réglage ou en cas d'échec, le lien se transmet à la main comme avant. Au plus 20 envois par compte et par heure.
- Joué sur la copie locale avec la boîte de test : invitation d'entreprise, invitation d'équipe (une relance n'envoie rien de plus), mot de passe oublié.
- Version `5551f02` en ligne sur le VPS le 25 décembre, après sauvegarde. Aucun vrai e-mail n’est encore parti : il manque l'adresse d'envoi et son mot de passe, à saisir par le propriétaire avec `serveur/courriels.sh`.
- Notifications de dossier par e-mail : elles partent par le même compte d’envoi, sans Resend ni nom de domaine (26 décembre). Fermées tant que `serveur/courriels.sh` n’a pas été lancé ; `serveur/notifications.sh` les ouvre après un essai réel. Aucun vrai envoi encore constaté.

## Demande et compte (26 décembre 2026, branche `finition/compte`)

- Une demande en cours de saisie par un client ou une entreprise connectés survit au rechargement : brouillon propre au compte, 30 minutes, effacé à l'envoi, au retour et à la déconnexion. Le lien de confirmation ouvert dans un nouvel onglet du même navigateur reprend la demande (même adresse e-mail seulement).
- Lien de mot de passe périmé, photo perdue, zone sans artisan et champs d'adresse manquants sont annoncés au bon endroit, avant l'envoi. « Se déconnecter » ne ferme que l'appareil utilisé.
- Migrations `20261226113700` (changer d'adresse préférée en une commande) et `20261226113800` (nom de l'organisation demandé avec le premier site), à appliquer avant le code web. Essais navigateur et téléphone réel à rejouer ; la photo reste perdue au rechargement, mais c'est dit avant l'envoi.
- Relecture du lot : la copie de la demande partagée entre onglets est effacée du navigateur dès qu'elle n'est plus utilisable (30 minutes) ou dès le retour de confirmation ; une demande d'entreprise sans site encore choisi est bien conservée. Parcours à rejouer sur un vrai téléphone : commencer une demande avec photo, créer le compte, ouvrir le lien de l'e-mail depuis l'application de courrier (nouvel onglet, puis autre navigateur), vérifier la reprise de la demande et l'annonce de la photo à remettre.

## Reprise après Claude — 26 décembre 2026

Branche `claude/livraison-stores-20261223`, intégration `ac1919a`, dernière correction visuelle `4f658f4`. La vieille racine sur main n’a pas été modifiée. Les numéros ci-dessous renvoient au relais du 26 décembre.

- A. Lots modération et finitions réunis. Signalements et alertes, retrait et rétablissement, conservation du brouillon bloqué sur l’écran, inscription avec accord, fiche d’organisation, rendez-vous, accès équipe, dates martiniquaises, devis et références de paiement. Migrations locales 20261226201001, 20261226201002, 20261226202001 et 20261226202002 appliquées, 187 migrations au total.
- B. Seconde lecture entreprise et mobile. Les approbations obsolètes sont fermées côté mobile. Le créneau disparaît après annulation et passe en lecture seule dès le départ. La validité du devis est transmise sur le mobile.
- C. Sur la base locale, case vide bloquante, deux liens lisibles, deux inscriptions à 390 et 1280 px avec e-mail dans Mailpit et preuve datée en base. Demande publique avec photo, confirmation dans un autre navigateur, retour au brouillon, envoi et annulation confirmés par relecture SQL. Un premier essai a dépassé le délai SQL sous charge. L’avertissement erroné avant le premier envoi a été reproduit, corrigé et contrôlé. Lien de réinitialisation accepté puis refusé au deuxième usage. Six photos chargées sur un dossier existant.
- C. La session administrateur avec code temporaire ouvre la finance. Lecture de deux membres et de deux sites par l’administration, refus HTTP 403 pour le client et le responsable d’entreprise. Signalement depuis le dossier, retrait, affichage masqué côté client, rétablissement, blocage et déblocage rejoués dans Chrome. Aucun blocage résiduel. Les sept autres vues de contrôle ont été rechargées sans erreur JavaScript. Les tests de parcours restent partiels.
- Les captures locales sont dans `depannage-preuves-reprise-20261226` sur Stockage, avec une archive `DomDepannage-preuves-20261226.zip`. Les journaux et outils privés de recette restent hors Git dans le dossier `qa/reprise` de la copie de travail. Ne pas publier les fichiers de session ou les comptes de test.
- Contrôles supplémentaires. Sur le simulateur iPhone 17, la case est vide puis cochée après appui. L’émulateur Android ouvre un dossier depuis la liste. Appels directs de l’API native avec deux rôles, client et artisan, refus 422 sans accord et création 201 avec preuve SQL. La carte affiche quatre tuiles avant et après déplacement. Le téléchargement « Mes données » fournit un fichier JSON lisible. Clôture d’un dossier de test depuis l’administration, état annulé en base et chez le client. Les vues de garantie et de litiges sont accessibles. Les 40 captures du dossier de preuves incluent des versions intermédiaires identifiées dans le fichier de lecture.
- Répétition locale sur la machine isolée `colima-repetition`. Passage de `196f984` à `de24cc3`, huit migrations, 187 au total. Restauration séparée de 210 tables sans pièce jointe, retour à `196f984` puis à `de24cc3`, trois contrôles HTTP 200 après chaque bascule. Le contrôle automatique du certificat local a échoué. Les certificats publics du site et de l’API expirent le 24 mars 2027.
- Le premier parcours technique était fermé en mode production, puis les anciens identifiants fictifs n’étaient plus utilisables. Rejeu en mode recette uniquement sur la machine isolée avec trois nouveaux comptes temporaires. Script corrigé `ac888f0` testé sur le site `de24cc3` avec un domaine d’essai propre à chaque passage. Trois pièces factices, candidature approuvée, offre anonymisée, mission acceptée, devis de 86,80 € et validité relus, auto-acceptation artisan refusée, acceptation client et refus de lecture anonyme vérifiés. Comptes temporaires fermés, mode d’origine rétabli, aucun artisan disponible sur cette machine. Le nettoyage standard s’arrête en l’absence d’administrateur réel comme prévu.
- Le VPS public n’a pas été modifié. Sa page d’accueil et la santé du service d’authentification répondent 200. La route de santé du site public répond 404. La couverture 97200 répond `covered`, sans identifier la personne disponible. La lecture SSH nécessite une validation Tailscale du propriétaire.
- Réinitialisation complète du mot de passe, nouvelle connexion réussie et lien consommé refusé. Les trois justificatifs artisan ont été rattachés à l’écran puis relus en base après rechargement. Fichier existant pour l’immatriculation et envois directs pour la responsabilité civile et la qualification. Échéance de l’assurance au 31 décembre 2027 sur la fiche fictive.
- Mission fictive créée et attribuée par API. Restitution depuis l’écran de l’artisan, état libre vérifié en base. Réattribution et devis par API. Départ, arrivée, démarrage, rédaction, photos avant et après, clôture et accusé de réception client à l’écran. État final `completed` en base et accusé visible après rechargement. Aucun paiement lancé. Relecture d’un ancien dossier entreprise accepté, sans nouvelle décision.
- La comparaison des thèmes a révélé un avertissement de paiement comprimé à 11 % de la grille à 1 280 px. Après correction et reconstruction locale, mesure à 100 %. Captures à 390 et 1 280 px en clair et sombre, sans débordement horizontal. Les 40 images de l’archive ont été contrôlées et le ZIP vérifié.
- D. Compilation de production et contrôles TypeScript web et mobile réussis. 123 revues SQL avec code de sortie nul, puis vérifications complémentaires des migrations et des fonctions modifiées. La suite de 502 fichiers a tourné en trois groupes, dont les huit fichiers avec leur propre site. Sur 2 843 tests, 2 837 ont réussi au premier passage, deux nécessitent une archive HTML privée absente et quatre vérifications de libellés ou de code source ont été corrigées et rejouées séparément. Pas de nouveau passage intégral après la correction CSS.
- Dernier passage ciblé sur les quatre fichiers relatifs aux taxes, aux preuves financières, au rapprochement et à la présentation du paiement. Les 23 tests ont réussi, y compris le nouveau contrôle de largeur.

## Mise à jour du serveur du 26 décembre 2026 à 19 h 20

- Contrôles sur la base locale. Candidature avec trois pièces soumise et approuvée depuis l’administration, accès aux missions vérifié. Demande entreprise, mission acceptée, devis de 347,20 €, approbation interne puis acceptation depuis les écrans. États relus en base. Une simulation locale de règlement sur le dossier fictif du compte rendu a permis de déposer une demande de garantie et d’ouvrir un litige. Les deux sont passés en examen et la réponse est visible côté client. Aucun paiement réel.
- Machine de répétition isolée mise à jour de `de24cc3` à `107ce9f`, restauration de 214 tables et six pièces jointes, retour à la version précédente et réinstallation. Neuf contrôles HTTP réussis. L’alerte sur les certificats des domaines locaux persiste uniquement sur la répétition. Les deux machines d’essai sont arrêtées.
- Après validation Tailscale, sauvegarde du serveur et retrait immédiat de la disponibilité de l’artisan d’essai. Aucune autre demande confiée. Conservation de l’ancien historique avant l’envoi. Passage de `5551f02` à `107ce9f` sur le VPS du propriétaire, sans changement du Caddy partagé. 37 migrations ajoutées. Les huit services sont démarrés. Nettoyage partiel confirmé, artisan suspendu, zéro dossier à réattribuer. Arrêt prévu du nettoyage avant fermeture du seul administrateur. Le serveur reste en recette.
- Nouvelle sauvegarde chiffrée après nettoyage et restauration séparée de 214 tables, aucune pièce jointe sur cette base. Trois minuteurs actifs. Surveillance réussie. Neuf contrôles publics HTTP 200, dont la santé du site et de l’authentification. Conditions et règles présentes. Sur un profil Chrome dédié, le service worker est actif, le manifeste est lu et la page hors ligne est affichée. Aucune erreur d’installabilité détectée, installation physique à vérifier. Archive mise à jour à 50 captures, dont la page publique sur écran étroit.

## Commissions sur carte et espèces du 26 décembre 2026

Le propriétaire fixe 15 % et demande que l’artisan supporte les frais Stripe. La version `3159bc5` a été envoyée sur sa branche de livraison et installée sur le VPS en recette. Les six nouvelles migrations portent le total à 193. Sauvegardes et restaurations séparées avant et après intervention, surveillance et neuf contrôles publics réussis. L’API des commissions refuse la lecture anonyme (401) et le traitement périodique refuse les appels sans son secret (403). Le minuteur est actif. Aucun changement de Caddy partagé.

Le serveur indique 1 500 points de base, aucune clé Stripe, aucun mandat et aucune créance. Sans mandat actif, les nouvelles affectations sont bloquées. Les essais locaux utilisent des comptes fictifs, un mandat simulé et des opérations Stripe simulées. Les contrôles de types web et mobile et la construction du site passent. Sur la base locale, deux déclarations HTTP simultanées d’un même règlement de 200 € ont donné une seule créance de 30 € avec 0,35 € de frais simulés distincts. Aucune opération bancaire réelle. Vérifier la tarification contractuelle, les notifications SEPA, les frais et les virements dans Stripe avant ouverture. Voir [le guide](lancement/STRIPE_MISE_EN_SERVICE.md).

Après confirmation dans Chrome sur un écran de 390 pixels, l’artisan voit une créance à régler de 30,35 €. Une nouvelle déclaration conserve la même créance. Mandat local fictif désactivé après contrôle. Les 444 tests navigateur et 2 422 autres tests passent. Deux tests historiques ignorés faute de capture HTML privée 4c. Les 127 suites SQL isolées passent après reprise en série des trois suites HTTP qui avaient dépassé le délai ou perdu la connexion au serveur local partagé. Le test de retour arrière historique garde son schéma antérieur aux mandats. La banque et les notifications Stripe restent à vérifier en mode test. Le site en recette ne constitue pas une ouverture commerciale.
