# Dépannage électrique — application de recette

Application Expo SDK 58 pour iOS et Android. Cette version se connecte à un environnement de recette, avec une URL d’API HTTPS, l’URL Supabase correspondante et sa clé publique uniquement.

```sh
npm ci
cp .env.example .env.local
npm run typecheck
npx expo start
```

Le profil EAS `preview` produit un APK Android et un build simulateur iOS. Les trois profils internes utilisent la même URL Web/API de recette, définie dans `preview.env.EXPO_PUBLIC_API_URL` et héritée par `simulator` et `device`. [Web/API de recette, sur le VPS](https://domdepannage.srv2081633.hstgr.cloud) Voir [le plan de livraison](../../docs/MOBILE_DELIVERY.md).

## Profils simulateur et appareil

```sh
npm run build:simulator
npm run build:iphone
npm run build:android
```

- `simulator` reprend `preview` sous un nom explicite ; `device` vise les appareils physiques. `production` est réservé aux stores (voir « Build pour les stores »).
- iOS `device` n’utilise que des identifiants déjà enregistrés sur le compte Expo `claude972` pour `com.claude972.depannageelectrique.preview` : certificat de distribution, profil ad hoc et iPhone de test déjà inscrit. Le script combine `--non-interactive` et `--freeze-credentials` pour empêcher la création et le renouvellement automatiques.
- Android n’utilise que le keystore local existant : `credentials.json` et le fichier `.jks` qu’il désigne, à la racine de `apps/mobile`, tous deux ignorés par git. Rien n’est généré s’ils manquent.
- La version et les compteurs de build sont locaux (`appVersionSource: local`) : `version`, `ios.buildNumber` et `android.versionCode` de `app.json` suivent `shared/release.ts`. Augmenter les deux compteurs avant chaque build remis à un testeur ; `npm test` à la racine refuse un écart.
- Avant le build, vérifier l’accès au candidat HTTPS depuis un téléphone et la correspondance de `EXPO_PUBLIC_SUPABASE_URL` et `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` dans l’environnement EAS `preview` avec le projet Supabase de recette. Utiliser le domaine du candidat directement dans l’application.
- `requireCommit` impose un dépôt propre ; le dossier `shared/` du dépôt doit faire partie du commit envoyé, Metro le lit (`metro.config.js`).

## Build pour les stores

```sh
npm run build:store
```

- `app.config.js` refuse le build si l’environnement EAS `production` ne fournit pas `APP_STORE_IDENTIFIER` (identifiant définitif, sans `.preview`), `EXPO_PUBLIC_API_URL`, `EXPO_PUBLIC_SUPABASE_URL` (HTTPS, hors recette) et `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY`.
- Le paiement suit le profil : sessions Stripe réelles en `production`, sessions de test partout ailleurs. Le serveur doit aussi autoriser le paiement réel (`STRIPE_LIVE_PAYMENTS_ENABLED`).
- Notifications du téléphone : migration `20261223090000`, `NOTIFICATIONS_NATIVE_PUSH_PROVIDER=expo` et `NOTIFICATION_DELIVERY_SECRET` côté serveur, porte `notification_delivery_private.control` ouverte, tâche planifiée active, clés APNs et FCM enregistrées dans EAS. Tout est désactivé par défaut.
- Rien n’a encore été envoyé à l’App Store ni à Google Play.
- iPhone et Android seulement : `supportsTablet` vaut `false` (l’iPad ouvre l’application en format iPhone). L’iPad peut être ajouté plus tard, jamais retiré après publication.

### Notifications Android (Firebase)

1. Créer le projet Firebase, y ajouter une application Android par identifiant utilisé, télécharger `google-services.json`. Ne pas le déposer dans le dépôt.
2. L’enregistrer dans EAS comme variable de type fichier, pour `preview` et `production` : `npx eas-cli env:create --name GOOGLE_SERVICES_JSON --type file --value ./google-services.json --visibility secret --environment preview`.
3. Enregistrer aussi la clé de compte de service FCM V1 dans EAS (`npx eas-cli credentials`). `app.config.js` ajoute `android.googleServicesFile` dès que la variable existe ; sans elle, rien ne change et le téléphone ne peut pas s’inscrire aux notifications.

### Liens universels (préparés, inactifs)

Un lien `https://<domaine>/dossier/<id>` ouvre le dossier dans l’application si elle est installée, sinon sur le site. Les liens de confirmation d’e-mail, de mot de passe et d’invitation restent sur le site. Pour activer, une fois le domaine définitif et les comptes développeur obtenus :

1. Sur le serveur : `APPLE_TEAM_ID`, `APP_STORE_IDENTIFIER` et `ANDROID_CERT_SHA256` (empreinte SHA-256 de la clé de signature Google Play). Vérifier que `/.well-known/apple-app-site-association` et `/.well-known/assetlinks.json` ne répondent plus 404.
2. Dans l’environnement EAS `production` : `APP_LINKS_ENABLED=true`, puis refaire un build.

### Étiquettes de confidentialité (App Store Connect)

Reprendre la liste de `app.json` (`NSPrivacyCollectedDataTypes`) : nom, adresse e-mail, téléphone, adresse postale, position précise, photos, messages, assistance client, autre contenu utilisateur, identifiant utilisateur, identifiant d’appareil. Toutes liées au compte, sans suivi, pour le fonctionnement de l’application.
