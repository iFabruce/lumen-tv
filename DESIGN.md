# Verre et lumière violette

- **Couleur** : noir violacé (`--bg` #07060d), gris teintés de violet, lueur violette (#6246ff) qui monte du bas de l’écran. Les affiches ajoutent leur couleur derrière. Focus et sélection : blanc. Violet clair (`--beam` #9b87ff) seulement pour le direct et la progression.
- **Verre** : panneaux translucides dont l’opacité se dégrade d’un bord à l’autre (`--glass`, `--pane`), liseré clair en haut (`--edge`). La lumière derrière vient de l’image regardée (`Ambient.tsx`). Flou réel sur téléphone et navigateur ; sur TV, pas de flou en direct, panneaux plus denses. Écrans natifs : `Glass.kt`.
- **Lisibilité** : un texte long repose toujours sur `--pane` ou sur un fond assombri.
- **Police** : Onest, embarquée (OFL).
- **Logo** : un L et un triangle de lecture, blancs, qui virent au violet vers le bas. Tout est dessiné par `npm run logo` (`scripts/logo.mjs`) : ne pas retoucher les images à la main. La télécommande porte le même avec un petit boîtier blanc.
- **Chargement** : toujours le logo, dont le triangle sort du L (`Mark loading`, `LogoLoader.kt`). Aucun autre indicateur tournant.
- **Texte** : pas de mode d’emploi à l’écran. Chaîne, titre, temps restant, programme suivant.
- **Mouvement** : `transform` et `opacity` uniquement, 150 à 700 ms. Réglage « Réduire les animations » et préférence système respectés.
- **TV** : dessiner pour 960×540 px CSS. Un seul élément en focus, la rangée active garde son titre visible.
- **Sons** : très courts, synthétisés (`src/lib/sound.ts`), actifs par défaut sur TV.
- **À éviter** : halos autour des éléments (la lueur vient seulement du bas), badges décoratifs, texte sous 11 px.

Les valeurs font foi dans `src/styles.css`.
