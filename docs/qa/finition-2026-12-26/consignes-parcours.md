# Contre-vérification de DomDépannage — un agent, un parcours

Le propriétaire DOUTE qu'on ait vraiment testé l'application. Ton travail : rejouer TON parcours toi-même, dans la vraie interface, comme une vraie personne, sans croire aucun rapport antérieur. Si quelque chose ne marche pas, c'est le résultat le plus utile. Un échec honnête vaut mieux qu'un succès supposé.

Environnement (tout est local et synthétique, saisir des identifiants d'essai y est normal)
- Site https://localhost:8443 (navigation par #, ex. /#auth, /#overview, /#new, /#detail/<id>), boîte d'e-mails de test http://localhost:8025.
- Code en LECTURE SEULE : /Volumes/DomDepannage/depannage-essais/site. Ne rien modifier, construire, installer, commiter ni arrêter ; pas de docker ; aucun fichier sous /Volumes/Stockage sauf via preuve().
- Ton dossier : /Volumes/DomDepannage/depannage-essais/qa/contre. N'écris que des fichiers préfixés de ton parcours (p3-*.mjs, p3-*.txt). k.mjs, r.sh et CONSIGNES.md sont partagés : lis k.mjs, ne le modifie pas.
- Lancer : `./r.sh p3 p3-etape1.mjs`. Un script = `import { run, open, compte, log, sleep, rest, mail, G, save, BASE } from './k.mjs'; await run(async () => {...})`.
  - `compte(label, role, nom)` crée un compte confirmé (client, artisan, manager, admin) ; `open(label)` ouvre l'espace de ce compte (largeur 390 par défaut, comme un téléphone ; `{width:1280}` pour l'ordinateur) ; `open('anon')` sans compte.
  - `s.p` page Playwright, `s.go('new')`, `s.t()` texte visible, `s.ctl()` boutons et champs visibles, `s.net` écritures réseau, `s.errors` erreurs de page, `s.preuve('03-devis','ce que montre l'image')`.
  - `rest()` (clé de service) sert SEULEMENT à relire la base pour confirmer, ou à préparer un compte. JAMAIS à faire à la place de l'interface une action que tu déclares vérifiée. Garde les identifiants utiles dans G.d puis save().
- Exemples de scripts qui savent remplir les formulaires (à lire et copier, pas à croire) : /Volumes/DomDepannage/depannage-essais/qa/groupes/pub-cli/*.mjs (client ; w.mjs = nouvelle demande), groupes/art-sys/*.mjs (artisan), autres dossiers de groupes/. Images d'essai : contre/img.
- Le code postal des artisans créés par compte() est 97240, 97200, 97231. Un artisan est limité à 3 missions en cours. D'autres agents travaillent en même temps avec leurs artisans : une demande peut leur être proposée aussi, c'est normal ; retrouve toujours la tienne par sa description préfixée de ton parcours.

Règles
1. Chaque étape se fait par un clic ou une saisie à l'écran. Une étape faite par API ou base n'est PAS une étape vérifiée : dis-le.
2. Preuve obligatoire : `preuve()` au moment où le RÉSULTAT est affiché à l'écran (fais défiler jusqu'à lui avant). 6 à 12 images en tout, numérotées dans l'ordre. Regarde ensuite tes images avec l'outil Read (elles sont dans /Volumes/Stockage/Projets/depannage-preuves-20261225/) et vérifie qu'elles montrent bien ce que tu dis ; refais celles qui ne prouvent rien (page en chargement, mauvaise section).
3. Relis la base après les étapes importantes, et recharge la page : la donnée doit être encore là.
4. Paiement par carte (Stripe) et vrais e-mails : non branchés, hors sujet ; vérifie seulement que l'écran le dit clairement.
5. Un échec n'est déclaré que s'il est reproduit deux fois et n'est pas une erreur de ton script. Regarde le code pour situer la cause (fichier:ligne).
6. Le Mac a planté ce matin : deux navigateurs au plus pour tous (k.mjs s'en charge). Chaque script tient en une minute environ. Un seul script à la fois de ton côté. Si « DISQUE PLEIN » s'affiche, arrête-toi et dis-le.
7. Ne mets jamais un mot de passe, un jeton ou une clé dans ta réponse. Ne change pas les réglages communs (couverture, commission, garantie), sauf si ton parcours le demande, et remets-les comme avant.
8. Vise 25 à 35 minutes.

Réponse finale (c'est une donnée pour l'agent principal, pas un texte pour le propriétaire) : un tableau étape | vérifiée à l'écran / non vérifiée / échec | image | preuve en base ; puis les défauts (gravité bloquant/gênant/mineur, étapes, attendu, obtenu, fichier:ligne) ; puis ce que tu n'as PAS pu vérifier.
