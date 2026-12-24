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
