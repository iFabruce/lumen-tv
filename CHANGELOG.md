# Changements

Ce fichier suit [Keep a Changelog](https://keepachangelog.com/fr/1.1.0/) et le [versionnage sémantique](https://semver.org/lang/fr/).

## [Non publié]

### Ajouté
- Mise à jour automatique sur Windows et Linux (AppImage) : Lumen télécharge la nouvelle version, puis l’installe en un clic ou en quittant l’app. Sur macOS, Lumen prévient et ouvre la page de téléchargement.

## [1.9.0] - 2026-12-28

### Ajouté
- Import de chaînes en direct depuis un fichier ou une URL M3U/M3U8, avec groupes, logos et favoris.
- Accès au direct des portails Stalker / Ministra compatibles avec les appareils enregistrés par le fournisseur.
- Interface en espagnol, portugais, allemand, italien, chinois simplifié, hindi et arabe. Le texte arabe se lit de droite à gauche.
- Versions de bureau expérimentales pour Linux (AppImage) et macOS (DMG).

### Corrigé
- Lecture des liens HLS sans extension et renouvellement des liens de lecture lors du changement de chaîne sur Android.

## [1.8.0] - 2026-12-28

### Ajouté
- Lumen et la télécommande suivent la langue de chaque appareil au démarrage. L’interface s’affiche en français si l’appareil est en français et en anglais dans les autres cas.
- La télécommande comprend aussi les commandes vocales en anglais.

## [1.7.0] - 2026-12-25

### Ajouté
- Langue et sous-titres au choix, en direct et dans les films et séries. Le choix est gardé pour la suite.

### Corrigé
- Direct : l’image ne reste plus figée quand le fournisseur coupe la connexion. Lumen se reconnecte pendant que la réserve joue.
- Direct : la réserve d’image n’est plus jetée, et elle s’agrandit quand le réseau est instable.
- Films : une connexion coupée reprend au même endroit.

## [1.6.0] - 2026-12-24

### Ajouté
- Application Windows avec installateur.
- Code source ouvert, sous licence MIT.
- Serveur de démonstration pour développer sans abonnement (`npm run demo`).
- TV : « Téléphone » dans le menu et sur l’écran de connexion, pour associer un téléphone en un geste.
- APK de test sans clé de signature (`npm run apk:debug`).

### Modifié
- Nouveau logo et thème noir et violet.

### Sécurité
- Le relais local refuse les demandes venant d’autres sites.

## [1.5.1] - 2026-12-22

Dernière version avant l’ouverture du code.

[1.7.0]: https://github.com/iFabruce/lumen-tv/releases/tag/v1.7.0
[1.6.0]: https://github.com/iFabruce/lumen-tv/releases/tag/v1.6.0
[1.5.1]: https://github.com/iFabruce/lumen-tv/releases/tag/v1.5.1
