# Guide de Lumen

Lecteur IPTV web pour les comptes Xtream Codes : direct avec guide des programmes (EPG), films et séries, tendances, matchs à revoir, reprise de lecture, favoris et profils multiples.

## Sources et langues

Dans **Ajouter un compte**, choisissez le type de source.

- **Xtream Codes** permet d’utiliser le direct, le guide, les films et les séries du fournisseur. Un lien Xtream contenant les identifiants peut toujours remplir le formulaire.
- **M3U / M3U8** accepte un fichier local (32 Mo maximum) ou une URL HTTP(S). Les liens des chaînes d’un fichier local doivent être absolus. Pour un flux HLS unique, utilisez son URL. Une liste distante est actualisée après six heures à la prochaine ouverture ou avec **Actualiser les listes**. En cas de panne, la dernière liste valide reste disponible. Les fichiers restent sur l’appareil où ils ont été importés.
- **Stalker / Ministra** utilise l’adresse du portail et l’adresse MAC enregistrée par votre fournisseur. Les portails compatibles doivent autoriser ce type de connexion et renvoyer des liens HTTP(S). Si le portail demande d’autres identifiants, utilisez la source fournie par votre opérateur.

Les profils M3U et Stalker ouvrent directement la liste des chaînes, avec leurs groupes, la recherche et les favoris. Les commandes vocales restent disponibles en français et en anglais. L’interface suit la langue de chaque appareil au démarrage et prend en charge le français, l’anglais, l’espagnol, le portugais, l’allemand, l’italien, le chinois simplifié, l’hindi et l’arabe.

## Démarrer

```powershell
npm install
npm run build
npm start
```

Ouvrez ensuite http://127.0.0.1:5174. Pour développer avec rechargement à chaud : `npm run dev` (http://127.0.0.1:5173).

À la connexion, vous pouvez saisir le serveur, l'utilisateur et le mot de passe, ou coller directement un lien M3U (`http://hote:port/get.php?username=…&password=…`) : les champs se remplissent seuls.

Vous ne vous connectez qu'une fois : le compte est enregistré dans `data/accounts.json` sur cet ordinateur (ignoré par git). L'app se reconnecte toute seule au démarrage, quel que soit le navigateur ou l'adresse utilisée. Réglages → « Se déconnecter » supprime le compte de ce fichier.

## Application Windows

```powershell
npm run exe
```

L’installateur est créé dans `release/desktop/Lumen-Setup.exe`. Il s’installe sans droits administrateur, avec un raccourci sur le bureau et dans le menu Démarrer. Pour essayer sans installer : `npm run desktop`.

- C’est la version navigateur dans sa propre fenêtre (Electron), avec son serveur local intégré sur le port 51740.
- Le compte est enregistré dans `%APPDATA%/Lumen/data/accounts.json`, non chiffré, comme dans la version navigateur. Il n’est jamais inclus dans l’installateur.
- L’installateur n’est pas signé : Windows peut afficher « Windows a protégé votre ordinateur ». Choisir « Informations complémentaires », puis « Exécuter quand même ».
- Les nouvelles versions s’installent seules : voir [Mises à jour automatiques](#mises-à-jour-automatiques).

Code : `desktop/main.mjs`, `desktop/updater.mjs`.

## Application Android TV (APK)

```powershell
npm run apk
```

Sans clé de signature, utilisez `npm run apk:debug`. Avec elle, deux fichiers signés sont générés :

- `release/Lumen-TV.apk` : le lecteur, pour Android TV et Google TV (et aussi sur téléphone).
- `release/Lumen-Telecommande.apk` : la télécommande seule, pour téléphone Android.

Les deux viennent du même module Gradle (variantes `player` et `remote`).

- **Lecture native ExoPlayer (Media3)** : décodage matériel, MPEG-TS, HLS, MP4 et MKV, son AC3/DTS décodé par Lumen si l'appareil le permet, sinon transmis au téléviseur ou à l'ampli. En direct, ▲ ▼ ou CH+/CH− changent de chaîne et OK affiche le nom de la chaîne. Un second appui sur OK ouvre « Langue » et « Sous-titres ». Pour les films et séries : contrôles standard, bouton de langue et de sous-titres en bas à droite, épisode suivant automatique.
- **Télécommande** : les flèches déplacent la sélection dans toute l'interface, OK valide, Retour ferme la fenêtre ouverte. Deux appuis sur Retour quittent l'app.
- **Sécurité** :
  - Le compte est chiffré en AES-256-GCM avec une clé du Keystore Android, impossible à extraire.
  - Aucune sauvegarde cloud ni transfert vers un autre appareil.
  - La WebView ne charge que les pages de l'app, avec une politique de sécurité (CSP) stricte et sans accès aux fichiers.
  - Seules les autorités de certification du système sont acceptées.
  - Le code est minifié (R8).
- **Installation sur la TV** : copiez l'APK sur une clé USB et ouvrez-le avec un gestionnaire de fichiers, ou envoyez-le avec l'app « Send Files to TV ». Autorisez ensuite l'installation d'applications inconnues pour ce gestionnaire.

La clé de signature `android/lumen-release.jks` et son mot de passe (`android/keystore.properties`) ne sont jamais versionnés. **Sauvegardez-les** : sans eux, une nouvelle version ne pourra pas s'installer par-dessus l'ancienne.

Prérequis pour compiler : Android SDK (chemin dans `android/local.properties`) et JDK 17.

## Téléphone comme télécommande (et commande vocale)

Sur la TV : menu de gauche → « Téléphone » (aussi sur l’écran de connexion et dans Réglages). Le téléphone doit être sur le même Wi-Fi, et Lumen ouvert sur la TV.

- **Android** : scannez le QR code, puis installez **Lumen Télécommande**, que la TV fournit directement. Ensuite, touchez le micro dans la page : l’app s’ouvre déjà connectée. On peut aussi ouvrir l’app, choisir la TV et entrer le code. L’autorisation du micro est demandée dès la connexion.
- **iPhone** : la télécommande s’ouvre dans le navigateur. Les navigateurs interdisent le micro aux pages locales en http : le bouton micro ouvre le champ de texte, à dicter avec le micro du clavier.

Exemples : « mets TF1 », « chaîne 12 », « chaîne suivante », « film Inception », « cherche Lupin », « pause », « avance de 5 minutes », « stop », « retour ».

- **Matchs** : « les redifs », « la redif du match PSG OM ».
- **Volume** : « monte un peu le son », « moins fort », « volume à 30 », « c’est trop fort ». Il monte progressivement et la voix ne dépasse jamais 60 % (réglable dans Réglages). Les touches volume du téléviseur ne sont pas limitées.
- **Volume équilibré** : « équilibre le son », « active le mode nuit », « son d’origine ».
- **Guide** : « guide TV », « programme de M6 ce soir ».
- **Rappels** : « rappelle-moi Koh-Lanta », « rappelle-moi TF1 à 21h10 », « mes rappels », « annule mes rappels ».

 Si plusieurs versions d'un film existent, la TV affiche les résultats au lieu d'en choisir une.

Sécurité : la TV n'écoute sur le réseau (port 8765) que si Lumen est à l'écran et qu'un téléphone est associé ou en cours d'association. Le code change à chaque fois et se bloque après 5 erreurs. Un téléphone associé peut seulement envoyer des touches et des phrases, jamais lire le compte Xtream. Les échanges restent sur le réseau local, mais ne sont pas chiffrés (http). « Oublier les téléphones » révoque tous les accès.

Code : `RemoteServer.kt` et `RemoteKeys.kt` (TV), `RemoteActivity.kt` (téléphone), `public/remote/` (page), `src/lib/voice.ts` (phrases).

## Reprise, tendances et matchs

- **Reprise** : la position est enregistrée toutes les 3 secondes, même si l’app est coupée. La rangée « Reprendre » relance au bon endroit.
- **Tendances et sorties** : classements publics (Apple France et Cinemeta) comparés au catalogue de l’abonnement. Seuls les films disponibles s’affichent. Rien sur le compte n’est envoyé.
- **Matchs** : lit les archives (catch-up) des chaînes de sport et les regroupe par jour. Nécessite que le fournisseur archive ces chaînes. Les catégories sport du catalogue de films y figurent aussi.

Code : `Progress.kt`, `ReplayPlayer.kt`, `src/lib/trends.ts`, `src/lib/replays.ts`, `src/views/SportView.tsx`.

Si l’abonnement est expiré ou refusé par le fournisseur, Lumen l’affiche au lancement : les listes gardées en mémoire restent visibles mais rien ne se lit.

## Volume équilibré

Remonte les voix trop basses et retient les scènes d’action, sans toucher au volume choisi sur la TV. Actif par défaut. Se change dans Réglages → Lecture, avec le bouton aux cinq barres pendant un film, avec ▶ pendant une chaîne, ou à la voix.

Limite : un son Dolby ou DTS que l’appareil ne sait pas décoder part tel quel vers la TV ou l’ampli, et ne peut pas être équilibré. Absent de la version navigateur.

Code : `Leveler.kt` (traitement, testé par `gradlew testPlayerDebugUnitTest`) et `LevelerAudio.kt` (branchement au lecteur).

## Guide TV et rappels

Le guide est dans le menu de gauche, sur le bouton « Guide » de la télécommande du téléphone, et avec ◀ pendant une chaîne en direct. OK sur un programme à venir ajoute un rappel ; OK sur un programme en cours lance la chaîne.

La TV prévient 5 minutes avant : panneau « Regarder / Ignorer » si Lumen est à l’écran, sinon notification Android (beaucoup de TV n’en affichent pas par-dessus une autre app). Le téléphone copie les rappels de la TV à chaque ouverture de la télécommande et sonne aussi, même hors de Lumen.

Code : `Reminders.kt`, `src/lib/reminders.ts`, `src/views/GuideView.tsx`.

## Mises à jour automatiques

Lumen cherche une nouvelle version toutes les 6 heures sur [iFabruce/lumen-tv](https://github.com/iFabruce/lumen-tv), dans la dernière version publiée. Quand une version est prête, Lumen propose « Mettre à jour » : un appui suffit, puis on rouvre l’app. Android 12 et plus : elle s’installe aussi en silence en quittant l’app. Android demande une seule fois d’autoriser Lumen à installer des applications.

Sur ordinateur, même principe : recherche au démarrage puis toutes les 6 heures.

- **Windows et Linux (AppImage)** : la version est téléchargée, puis « Mettre à jour » l’installe et relance Lumen. Sinon, elle s’installe en quittant l’app.
- **macOS** : l’app n’étant pas signée, macOS refuse de la remplacer automatiquement. Lumen prévient et ouvre la page de téléchargement.
- Une version sans cette fonction (1.9.0 et avant) doit être remplacée une dernière fois à la main.

Le réglage « Mise à jour automatique » coupe la recherche et l’installation en quittant ; « Rechercher » reste possible.

Publier une version :

1. Augmenter `versionCode` et `versionName` dans `android/app/build.gradle.kts`, et `version` dans `package.json`.
2. Compléter `CHANGELOG.md`, puis pousser sur `main`.
3. `npm run apk` et `npm run exe`
4. Télécharger `Lumen-linux` et `Lumen-mac` depuis le workflow GitHub `desktop.yml` du même commit, et mettre leur contenu dans `release/desktop`.
5. `npm run publish-apk -- "Ce qui change, en une phrase"`

Protections : HTTPS, adresse du dépôt imposée, empreinte SHA-256, même application et version supérieure. Android refuse en plus tout APK qui n’est pas signé avec la même clé. Sur ordinateur, l’empreinte SHA-512 des fichiers `latest*.yml` est vérifiée, mais l’app n’est pas signée : la sécurité repose sur le compte GitHub. Si l’installateur est signé après sa création, `latest.yml` doit être régénéré avec la nouvelle empreinte.

## Pourquoi un petit serveur Node ?

Les serveurs Xtream n'envoient pas d'en-têtes CORS : un navigateur ne peut pas lire leurs flux directement. `server/proxy.mjs` relaie l'API et les flux. Il suit les redirections, transmet les requêtes `Range` (pour avancer dans un film) et réécrit les playlists HLS. Il coupe aussi la connexion amont dès qu'on change de chaîne, pour respecter la limite de connexions de l'abonnement. Il écoute uniquement sur `127.0.0.1`.

## Ce qui rend la lecture fluide

- **Direct** : MPEG-TS via mpegts.js (démarrage rapide), avec bascule automatique sur HLS (hls.js) en cas d'échec, et l'inverse si HLS est choisi dans les réglages.
- **Reconnexion automatique** : si le fournisseur coupe ou se tait, Lumen se reconnecte pendant que la réserve joue, puis raccorde la suite. En cas de refus, il insiste jusqu’à 2 minutes en alternant MPEG-TS et HLS.
- **Réserve adaptative** : après une coupure, Lumen garde plus d’avance (de 2 à 12 secondes). Le direct a alors un peu plus de retard, mais se fige moins.
- **Films** : une connexion coupée en cours de lecture reprend au même octet.
- **Zapping** avec ↑/↓ : la chaîne change après une courte pause, pour ne pas inonder le serveur quand on maintient la touche.
- **Listes virtualisées** : seuls les éléments visibles sont affichés, même avec 100 000 films.
- **Cache local** (IndexedDB, 6 h) : le catalogue s'ouvre instantanément au démarrage suivant. Réglages → « Actualiser » le recharge.

## Langue et sous-titres

Le bouton de sous-titres du lecteur (touche L) liste les langues et les sous-titres envoyés par le fournisseur. Lumen retient le choix pour les chaînes et films suivants. Si rien n’apparaît, le flux n’en contient pas.

| | Navigateur et Windows | Android TV |
| --- | --- | --- |
| Direct | Sous-titres DVB (image) et HLS | Sous-titres DVB et HLS |
| Films | Texte : SRT, ASS, MP4 | Texte et image (PGS, VobSub) |

Les sous-titres télétexte (page 888) ne sont pas pris en charge.

## Raccourcis

| Touche | Action |
| --- | --- |
| Espace / K | Lecture / pause |
| F, double-clic | Plein écran |
| M | Muet |
| L | Langue et sous-titres |
| ↑ ↓ (direct) | Naviguer / zapper, Entrée pour lire |
| ← → (VOD) | −10 s / +10 s |
| N / P | Épisode ou chaîne suivant / précédent |
| / ou Ctrl+K | Rechercher |
| Échap | Fermer le lecteur |

## Limites connues

Le navigateur décode ce que Chrome/Edge savent décoder : H.264/H.265 + AAC/MP3. Les films en MKV avec audio AC3/DTS peuvent rester muets ou ne pas se lancer. Si le film a aussi une piste AAC, Lumen la choisit.
