# Refonte de toutes les pages — « La photo », vert profond

Demande du propriétaire, 27 décembre 2026 : **« Ajoute à chat qu'il modifie toute les pages ».** ChatGPT applique ce style à tout le site et à toute l'application mobile.

## Ce que le propriétaire a choisi
- L'accueil « La photo » : une grande photo d'électricien, un titre court, le contenu sur un panneau blanc.
- La couleur **vert profond**, sur les treize pages dessinées.
- Refusés : la maison illustrée (« J'aime pas du tout ») et le bleu nuit (« j'aime pas trop la couleur »). Ne revenir ni au dessin animé, ni au bleu.

Ce choix remplace la palette B (cobalt `#2246E5`, orange `#FF6B35`), les cartes bleues et les bannières jaunes `#F4D649` décrites dans `DESIGN.md`.

## Les images
Dans `docs/maquettes-vert-profond/` :

| Image | Pages |
| --- | --- |
| `1-demander.jpg` | Accueil, Services, Décrire la panne |
| `2-suivre.jpg` | Adresse et rendez-vous, Demande envoyée, Le devis |
| `3-terminer.jpg` | Artisan en route, Messages, C'est réparé |
| `4-compte-et-artisan.jpg` | Compte ; côté artisan : Missions, Faire un devis, Finir l'intervention |

`source.mjs` contient les mesures exactes (HTML et CSS), à lire pour les tailles et les espacements. Ce n'est pas du code à copier dans le produit.

Ce sont des images de téléphone, en thème clair. **L'entreprise, l'administration, les grands écrans et le thème sombre ne sont pas dessinés** : les décliner avec les mêmes règles.

## Couleurs
| Usage | Valeur | Contraste mesuré |
| --- | --- | --- |
| Hauts de page, boutons, choix sélectionné | `#0E4434`, texte blanc | 11,1 |
| Bouton principal de l'accueil, étape en cours, étiquette importante | `#FFC145`, texte `#0C2620` | 9,9 |
| Texte | `#0C2620` sur blanc | 16,0 |
| Texte secondaire | `#485F57` sur blanc / sur `#E8F1EC` | 6,9 / 6,0 |
| Boutons secondaires, encadrés, bulles reçues | `#E8F1EC`, texte `#0E4434` ou `#0C2620` | 9,6 au moins |
| Bordures | `#C3D2CA` à `#DCE6E0` | |

- Jamais de texte blanc sur `#FFC145` (1,6), ni de texte `#FFC145` sur blanc.
- L'orangé reste rare : une seule action ou information par écran.
- Erreur, attention et succès gardent leurs propres couleurs et un libellé. Le vert de marque ne veut pas dire « vérifié » ou « payé ».

## Règles de composition
- Pages d'arrivée et de suivi : photo en haut, fondue dans le vert, titre blanc, puis panneau blanc aux coins arrondis.
- Formulaires, devis et compte : haut de page vert uni, titre court, puis panneau blanc.
- Une action principale par écran, en bas, large. Les autres en vert très pâle.
- Suivi en quatre étapes avec leur nom : Demande, Devis, En route, Réparé.
- Plus Jakarta Sans. Phrases courtes, mots de tous les jours.
- Photo réelle et utile, jamais sous un texte illisible, visage dégagé. Les cinq photos de `public/home/` sont répétées dans les maquettes : en chercher d'autres, libres de droits, et tenir à jour `public/home/CREDITS.md`. Ne pas présenter une personne de ces photos comme un vrai artisan de la plateforme.
- Grands écrans : ne pas étirer le téléphone. Photo large sur les pages publiques ; navigation latérale verte et contenu clair pour les espaces de travail. Tableaux lisibles, sans photo décorative, pour l'administration et l'entreprise.

## Ce qui ne change pas
- Les fonctions, les droits, les règles de paiement et les textes légaux. Si une image contredit une règle métier, **la règle métier gagne**.
- Toutes les fonctions présentes aujourd'hui restent accessibles, même si la maquette ne les montre pas.
- Le menu flottant, « Appelez-nous » et WhatsApp sur l'accueil, WhatsApp dans les parcours client.
- Pas de logo en haut des espaces connectés sur téléphone. Pas de bouton clair/sombre.
- Zones tactiles de 44 px au moins, focus visible, 320 px sans débordement.
- Noms, adresse, téléphone, montants et horaires des images sont des exemples : ne pas les mettre dans le produit.
- **Le logo reste noir et bleu** : le propriétaire n'a pas décidé de le changer. Lui montrer une version verte, sans remplacer l'actuel avant son accord.

## Toutes les pages à passer
Cocher ici, avec la capture, une page seulement quand elle a été **regardée** à 390 et 1280 px.

**Site public** (`components/role/public-*`, `app/`)
- [ ] Accueil, services (`/prestations`), chaque fiche de service, tarifs, conseils
- [ ] Demande complète : panne, photo, adresse et carte, rendez-vous, paiement, récapitulatif, confirmation
- [ ] Suivi d'une demande (`/suivi`), rejoindre le réseau, inscrire une organisation
- [ ] Aide, à propos, confidentialité, mentions légales, suppression de compte
- [ ] Connexion, inscription, mot de passe oublié et réinitialisation
- [ ] Chargement, erreur, page introuvable, accès refusé, hors connexion

**Client** (`client-space.tsx`)
- [ ] Profil et adresses, mes demandes, nouvelle demande, dossier, devis, messages
- [ ] Notifications, documents, aide, assistance, paiement, avis, garantie, litige

**Artisan** (`artisan-space.tsx`)
- [ ] Tableau de bord, missions, mission, devis et éditeur, messages, profil
- [ ] Planning, documents, candidature, performance, équipe, versements et commissions, aide, assistance, notifications
- [ ] Déplacement, avant et après, compte rendu

**Entreprise** (`enterprise-space.tsx`)
- [ ] Tableau de bord, demandes, nouvelle demande, dossier, devis, approbations
- [ ] Sites et fiche de site, contrats, rapports, factures, membres, documents
- [ ] Messages, notifications, profil, aide, assistance

**Administration** (`admin-space.tsx`)
- [ ] Vue d'ensemble, artisans et fiche, interventions et dossier, devis, clients, avis, messages
- [ ] Finance, opérateurs, modération, journal, file d'assistance, garantie, réglages, documents, profil

**Application mobile** (`apps/mobile/src/app/`)
- [ ] Bienvenue, connexion, inscription, mot de passe oublié, retrouver une demande
- [ ] Les onglets `(espace)` : accueil, services, interventions, devis, messages, annuaire, organisations, aide, profil
- [ ] Demande, dossier, messages, assistance, offre, planning, rayon, candidature, versements
- [ ] Organisation, site, contrat, approbation, rapports, délais
- [ ] Notifications et préférences, adresses, mes données, catalogue, prestation, conseils, à propos, page introuvable

**À accorder ensuite**
- [ ] E-mails (`supabase/templates/`), devis et factures PDF, cartes, couleur du navigateur (`app/layout.tsx`, `app/manifest.ts`), écran de lancement et captures des magasins

## Où sont les couleurs aujourd'hui
- Site : variables `--ui-*` et anciennes variables `--blue`, `--navy` dans `app/globals.css` ; thèmes par rôle dans `components/role/*-theme.module.css` ; styles de `public-*.module.css` et `floating-navigation.module.css`.
- Mobile : palettes et `editorial` dans `apps/mobile/src/components/ui.tsx`.
- Couleurs écrites en dur, à repérer : `git grep -niE '2246E5|FF6B35|1457d9|102a43|16277A|244FB1|F4D649'`.

Changer seulement ces valeurs ne suffit pas : la composition des pages change aussi.

## Ordre conseillé
1. Couleurs et éléments communs (boutons, champs, cartes, menus, hauts de page), site puis mobile.
2. Les treize pages dessinées, en version réelle. Envoyer les captures au propriétaire, en phrases simples, sans s'arrêter pour attendre.
3. Le reste du site public et du client, puis l'artisan, l'entreprise et l'administration.
4. L'application mobile, regardée sur simulateur iPhone et émulateur Android.
5. Tests, contrastes, puis recherche des anciennes couleurs restantes. Un test qui vérifie une ancienne couleur se met à jour ; un test qui vérifie une fonction ne se supprime pas.
6. Mise en ligne sur le VPS avec sauvegarde (relais, § 5). **Captures des magasins seulement après.**

Fini quand toutes les cases sont cochées, qu'il ne reste plus d'ancien bleu en dehors du logo, et que les parcours des quatre rôles marchent comme avant.
