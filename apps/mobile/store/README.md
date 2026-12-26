# Dossier pour les stores

| Fichier | Contenu |
|---|---|
| `a-faire-proprietaire.md` | **À lire en premier** : les étapes réservées au propriétaire |
| `fiche-app-store.md` | Textes Apple et notes pour la revue |
| `fiche-google-play.md` | Textes Google, déclarations et accès des examinateurs |
| `confidentialite-apple.md` | Réponses « Confidentialité de l’app » |
| `securite-donnees-google.md` | Réponses « Sécurité des données » |
| `classification-age.md` | Réponses sur l’âge |
| `comptes-de-demonstration.md` | Comptes à préparer pour la revue |
| `captures.md` | Tailles et liste des captures |
| `icone-google-play.png`, `banniere-google-play.jpg` | Images prêtes pour Google Play |

`<domaine définitif>` est à remplacer partout. Rien n’a été envoyé aux stores.

## À régler avant l’envoi

1. **Messages entre client et artisan** : Google demande de pouvoir signaler un contenu et bloquer un utilisateur depuis l’application, et la règle 1.2 d’Apple demande la même chose pour les contenus d’utilisateurs. Aujourd’hui l’application permet seulement d’écrire à l’assistance depuis le dossier.
2. **Page de confidentialité** : elle doit citer les notifications du téléphone et les services Expo, Apple et Google avant leur activation.
3. **Contact** : aucun e-mail ni téléphone n’est encore publié, alors qu’Apple et Google l’exigent.

Vérification : `npx tsx --test tests/store-listing.test.ts` à la racine du dépôt.
