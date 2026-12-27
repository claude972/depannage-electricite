# Décisions

30 octobre 2026 : voir DR-01 à DR-07 dans BLUEPRINT.md.
Base dédiée et Stripe confirmés explicitement par le propriétaire. Aucune base existante ne sera modifiée.

30 octobre 2026 — création de la base dédiée refusée par Supabase : factures en retard dans les organisations du compte, création de projet bloquée jusqu'à régularisation. Aucun projet existant modifié ; aucun mot de passe de base inutilisé conservé. Les variables Supabase resteront absentes et les API doivent répondre explicitement indisponibles tant que l'infrastructure n'est pas provisionnée.

Versions installées et vérifiées par npm : @supabase/ssr 0.12.7, @supabase/supabase-js 2.118.0, lucide-react 1.65.0, next 16.4.3, react 19.3.1, react-dom 19.3.1, stripe 23.1.0, zod 4.6.7, @types/node 26.6.6, @types/react 19.3.0, @types/react-dom 19.3.0, tsx 4.23.15, typescript 7.0.2. npm install : zéro vulnérabilité signalée au moment de l’installation.
Vercel : projet brafas-projects/depannage-electricite créé et relié au dépôt GitHub claude972/depannage-electricite. Aucun déploiement lancé à cette étape.

## Données commerciales validées par le propriétaire — 21 novembre 2026

- Commission de la plateforme : **10 %** (`PLATFORM_FEE_BPS=1000`, paramètre `commission_bps` = 1000 enregistré en administration). Cette décision explicite remplace l’orientation 15–25 % des documents sources et le taux synthétique de 17 % des recettes TEST.
- Zone : **Martinique entière**, codes postaux 972xx (97200 à 97299 publiés dans la couverture, version 1).
- Garantie : **portée par la plateforme** (satisfaction, ré-intervention, remboursement) ; conditions publiées (version 2) et demandes activées en administration.
- Prix : **barème horaire affiché + devis précis avant travaux ; majoration d’urgence +25 % ; grille dans le site** (la grille par type de panne déjà active, version 1, est la grille publiée).
- Exploitant : **TTBM SARL**, SIREN 929 507 762, SIRET 929 507 762 00011, RCS Fort-de-France, Cité Eucalyptus 97240 Le François, gérant Brafa Claude Thierry.

Mise en œuvre : `shared/commercial-facts.ts` porte ces valeurs pour les pages publiques web et l’aide mobile ; une valeur publiée depuis l’administration prévaut. Le profil opérateur est enregistré en **brouillon** : sa publication exige encore deux adresses e-mail (contact, données personnelles), l’hébergeur et le titulaire des droits, non fournis — aucune valeur n’a été inventée. Restent aussi à fournir : téléphone, numéro de TVA et taux de TVA sur commission, montant du barème horaire, frais de déplacement, délai de versement aux artisans, durée de garantie à afficher (le logiciel accepte une demande jusqu’à un an après la fin de l’intervention). La majoration d’urgence est affichée (page Tarifs, récapitulatif de demande) ; elle n’est pas appliquée automatiquement à la fourchette enregistrée, faute d’accès d’administration à la base pour modifier la fonction SQL.

## Hébergement sur le VPS du propriétaire — 24 décembre 2026

Décision du propriétaire : uniquement le VPS, ni Supabase hébergé ni Vercel. L'ancien projet Supabase de recette ne répond plus (nom de domaine absent). Installation privée faite sur `srv2081633` ; mode d'emploi dans `serveur/LISEZ-MOI.md`.

## Isolement sur le VPS — 24 décembre 2026

Le propriétaire demande que DomDépannage soit sur le VPS mais isolé. La porte quitte le réseau Docker partagé `edge`, d'où elle pouvait joindre les autres projets ; le Caddy partagé l'atteint par l'adresse interne de la machine. Chaque conteneur reçoit des limites de processeur, de mémoire et de nombre de processus, et ne peut pas gagner de privilèges. Restent communs : la machine elle-même et le Caddy qui tient les ports 80 et 443.

## Reprise du 26 décembre 2026 après le relais de Claude

- La branche de livraison reste `claude/livraison-stores-20261223`. Les travaux de modération et de finitions y sont intégrés. Le VPS isolé demeure la seule cible publique.
- Les inscriptions par e-mail sur le site et dans la nouvelle application transmettent la version affichée des conditions et des règles des messages après accord explicite. Une version absente ou différente est refusée par ces deux routes. Pas de preuve rétroactive pour les anciens comptes. Le texte fonctionnel et sa version restent à faire relire avant publication.
- Le numéro d’un brouillon public peut exister avant la tentative d’envoi. Le marqueur `unsent` permet de vérifier le tarif dès le premier clic et de réserver l’avertissement d’envoi incertain aux tentatives réelles. Un ancien brouillon numéroté sans marqueur reste traité avec prudence.
- La publication du devis et de sa validité se fait dans la même transaction si la date est fournie. Les deux éditeurs web exigent une date, le mobile permet de la préciser. Les anciens appels sans date restent compatibles.

## 26 décembre 2026 — commission et frais

La décision du propriétaire remplace le taux du 21 novembre pour les nouveaux paiements. DomDépannage prend 15 % du montant réglé, espèces comprises. Les frais de traitement Stripe sont à la charge de l’artisan. Conserver les anciens montants. Voir [le circuit de recouvrement](PLAN_COMMISSION_15.md).

## 27 décembre 2026 — refonte de toutes les pages

Le propriétaire a choisi le style « La photo » en vert profond et demande que ChatGPT modifie toutes les pages. Cette direction remplace la palette B. Voir [la consigne](REFONTE_VERT_PROFOND.md). Le logo n'est pas concerné tant qu'il ne l'a pas décidé.
