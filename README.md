<p align="center"><img src="docs/social.png" alt="Lumen" width="720" /></p>

<p align="center">
  Un lecteur IPTV rapide et soigné pour les comptes Xtream Codes.<br />
  Windows, Android TV, téléphone et navigateur.
</p>

<p align="center">
  <a href="https://github.com/iFabruce/lumen-tv/releases/latest"><img alt="Dernière version" src="https://img.shields.io/github/v/release/iFabruce/lumen-tv?color=6a4dff" /></a>
  <a href="https://github.com/iFabruce/lumen-tv/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/iFabruce/lumen-tv/actions/workflows/ci.yml/badge.svg" /></a>
  <a href="LICENSE"><img alt="Licence MIT" src="https://img.shields.io/badge/licence-MIT-6a4dff" /></a>
</p>

> **English:** Lumen is an open source IPTV player for Xtream Codes accounts: live TV with a guide, movies, series, voice remote. It runs on Windows, Android TV, phones and in the browser. Lumen follows your device language at startup. French locales use French, and all other locales use English.

![Accueil](docs/home.jpg)

| Direct | Guide TV | Films |
| --- | --- | --- |
| ![Direct](docs/live.jpg) | ![Guide TV](docs/guide.jpg) | ![Films](docs/movies.jpg) |

<sub>Captures faites avec le serveur de démonstration : chaînes et titres sont inventés.</sub>

## Lumen ne fournit aucun contenu

Lumen est un lecteur, comme VLC. Il ne contient, ne vend et ne recommande aucune chaîne, liste ou abonnement. Vous l’utilisez avec votre propre compte, pour des contenus auxquels vous avez légalement accès.

## Installer

Tout est dans la [dernière version](https://github.com/iFabruce/lumen-tv/releases/latest) :

| Appareil | Fichier |
| --- | --- |
| Windows 10 et 11 | `Lumen-Setup.exe` |
| Android TV, Google TV, tablette, téléphone | `Lumen-TV.apk` |
| Télécommande sur téléphone Android | `Lumen-Telecommande.apk` |

L’installateur Windows n’est pas signé : si Windows affiche un avertissement, choisissez « Informations complémentaires », puis « Exécuter quand même ».

## Ce que fait Lumen

- **Direct** : changement de chaîne rapide, reconnexion automatique, guide des programmes et rappels.
- **Langue et sous-titres** : au choix en direct et dans les films, quand le fournisseur les envoie.
- **Films et séries** : reprise au bon endroit, épisode suivant automatique, favoris, sorties récentes.
- **Matchs** : retrouve les rediffusions dans les archives des chaînes de sport, si votre fournisseur les garde.
- **Téléphone** : télécommande et commandes vocales pour la TV.
- **Android** : lecture native, volume équilibré entre les voix et l’action.
- **Vie privée** : pas de compte Lumen, pas de publicité, pas de statistiques. Vos identifiants restent sur votre appareil.

Le [guide complet](docs/GUIDE.md) détaille chaque fonction, les raccourcis et les limites connues.

## Développer

Il faut [Node.js](https://nodejs.org) 22.12 ou plus.

```bash
git clone https://github.com/iFabruce/lumen-tv.git
cd lumen-tv
npm install
npm run demo   # dans un premier terminal : faux serveur, aucun abonnement nécessaire
npm run dev    # dans un second terminal : http://127.0.0.1:5173
```

Connectez-vous avec le serveur `http://127.0.0.1:8099`, utilisateur `demo`, mot de passe `demo`.

| Commande | Résultat |
| --- | --- |
| `npm run desktop` | Application Windows, sans l’installer |
| `npm run exe` | Installateur Windows |
| `npm run apk:debug` | APK de test, sans clé de signature |
| `npm run logo` | Redessine toutes les versions du logo |

## Contribuer

Bugs, idées, traductions, code : tout est bienvenu. Commencez par [CONTRIBUTING.md](CONTRIBUTING.md). Pour une faille de sécurité, suivez [SECURITY.md](SECURITY.md).

## Licence

[MIT](LICENSE). La police [Onest](https://github.com/simpals/onest) est sous [licence OFL](public/fonts/OFL.txt). Les autres bibliothèques gardent leur propre licence.
