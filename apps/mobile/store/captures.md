# Captures d’écran à fournir

Tailles relevées dans la documentation officielle le 26 décembre 2026.

## Apple (iPhone, en hauteur)

| Jeu | Taille exacte en pixels | Nombre | Où la prendre |
|---|---|---|---|
| Grand écran à Dynamic Island | **1320 × 2868** (1290 × 2796 et 1260 × 2736 aussi acceptés) | 6 conseillées, 10 au plus | Simulateur iPhone Pro Max récent |
| Écran moyen à Dynamic Island | **1206 × 2622** (1179 × 2556 aussi accepté) | 1 au moins, les 6 de préférence | Simulateur iPhone Pro récent |

- Apple cite l’écran moyen comme obligatoire, et explique ailleurs que les grandes captures sont réduites pour les autres tailles. Fournir les deux jeux évite tout refus.
- JPEG ou PNG, **sans transparence**.
- iPad : aucune capture, l’application est réservée à l’iPhone.
- iPhone Duo : captures obligatoires à partir d’avril 2027 pour les applications construites avec le SDK iOS 27.1 ou plus récent (1398 × 2034 dehors, 2007 × 2853 dedans).

## Google Play (téléphone Android, en hauteur)

| Élément | Taille exacte en pixels | Nombre | État |
|---|---|---|---|
| Captures de téléphone | **1080 × 1920** (format 9:16) | 6 conseillées ; 2 au moins, 8 au plus ; 4 au moins pour pouvoir être mise en avant | À prendre |
| Icône | 512 × 512, PNG, 1 Mo au plus | 1 | Prête : `icone-google-play.png` |
| Image de présentation | 1024 × 500, JPEG ou PNG sans transparence | 1 | Prête : `banniere-google-play.jpg` |

Chaque capture pèse 8 Mo au plus. Un texte ajouté occupe 20 % de l’image au plus.

## Les six écrans, dans cet ordre

1. Accueil sans compte : choix de la situation.
2. Demande : adresse et carte.
3. Demande : récapitulatif avec l’estimation indicative.
4. Dossier client : devis à accepter.
5. Dossier client : rendez-vous et messages.
6. Espace artisan : onglet « Missions », liste des offres.

## Règles

- Utiliser le build envoyé au store, en français, thème clair, avec les comptes de démonstration. Les captures d’essai déjà prises ne conviennent pas : elles montrent d’anciens écrans.
- Noms, adresses et messages fictifs. Aucun vrai numéro ni vraie personne.
- Ne montrer ni avis, ni note, ni délai, ni promesse de garantie. Pas de « gratuit » ni de « télécharger ».
- Pas de logo Android ni Google sur les captures d’Apple, et inversement.
- Barre du haut propre : heure 9:41, batterie pleine, aucune notification.

## Commandes

```sh
# iPhone : le simulateur choisi est ouvert sur le bon écran
xcrun simctl status_bar booted override --time 9:41 --batteryState charged --batteryLevel 100 --wifiBars 3 --cellularBars 4
xcrun simctl io booted screenshot --type=jpeg accueil.jpg

# Android : émulateur réglé en 1080 × 1920, puis remis comme avant
adb shell wm size 1080x1920
adb exec-out screencap -p > accueil.png
adb shell wm size reset

# Contrôle de la taille et de la transparence
sips -g pixelWidth -g pixelHeight -g hasAlpha accueil.jpg
```

## Sources

- Apple : https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications/
- Google : https://support.google.com/googleplay/android-developer/answer/9866151
