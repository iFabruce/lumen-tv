# Contribuer à Lumen

Merci de votre aide ! Issues et pull requests sont acceptées en français ou en anglais.

*English speakers: issues and pull requests in English are welcome.*

## Signaler un bug ou proposer une idée

Ouvrez une [issue](https://github.com/iFabruce/lumen-tv/issues/new/choose). **Ne publiez jamais votre adresse de serveur, votre identifiant, votre mot de passe ou un lien M3U** : effacez-les aussi des captures et des journaux.

## Proposer du code

1. Pour un changement important, ouvrez d’abord une issue pour en discuter.
2. Créez un fork, puis une branche : `git switch -c ma-modification`.
3. Travaillez avec le serveur de démonstration (`npm run demo`), sans abonnement.
4. Vérifiez : `npm run build`. Si vous touchez à Android : `cd android`, puis `./gradlew testPlayerDebugUnitTest`.
5. Ouvrez une pull request qui explique le problème et la solution, avec une capture si l’interface change.

Gardez une seule idée par pull request.

## Où se trouve quoi

| Dossier | Contenu |
| --- | --- |
| `src/` | Interface (React, TypeScript), commune à toutes les plateformes |
| `server/` | Petit serveur local : relais des flux et compte enregistré |
| `desktop/` | Fenêtre Windows (Electron) |
| `android/` | Applications TV et télécommande (Kotlin, Media3) |
| `public/remote/` | Télécommande ouverte dans le navigateur du téléphone |
| `scripts/` | Logo, APK, publication, serveur de démonstration |

## Conventions

- **Interface** : [DESIGN.md](DESIGN.md) pour le style, [PRODUCT.md](PRODUCT.md) pour l’intention. Textes en français, courts, sans jargon.
- **Télécommande** : tout doit rester utilisable avec les seules flèches, OK et Retour.
- **TV anciennes** : le code web doit fonctionner sur Chrome 87.
- **Dépendances** : le moins possible. Expliquez pourquoi quand vous en ajoutez une.
- **Commentaires de code** : en anglais, seulement quand la raison n’est pas évidente.
- **Commits** : une phrase claire à l’impératif, en français ou en anglais.

## Compiler les APK

Il faut le JDK 17 et l’Android SDK (variable `ANDROID_HOME`, ou `sdk.dir` dans `android/local.properties`). `npm run apk:debug` suffit pour tester : l’app s’installe à côté de la vraie. `npm run apk` et `npm run publish-apk` demandent la clé de signature, réservée au mainteneur.

## Licence

En contribuant, vous acceptez que votre travail soit publié sous la [licence MIT](LICENSE). Les échanges suivent le [code de conduite](CODE_OF_CONDUCT.md).
