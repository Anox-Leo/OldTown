# design

Source unique des couleurs, tailles et polices : `tokens.json` (format
DTCG). `gen.mjs` en tire les fichiers de l'extension, du site, d'Android et
le nuancier `specimen.html` : **jamais modifiés à la main**. Les tracés du
signe et du logotype sont dans `brand/`.

- Un jeton changé : modifier `tokens.json`, lancer `gen.mjs`, versionner
  source et sorties ensemble.
- **Contrastes** : chaque paire de `$extensions["dev.oldtown.contrast"]` est
  mesurée dans les deux thèmes (texte 4,5:1, graphique 3:1). Un rôle posé
  sur un nouveau fond ajoute sa paire.
- Les deux thèmes ont les mêmes rôles, dans le même ordre. L'ordre des
  avatars ne change jamais : la couleur d'un appareil en dépend.
- Une couleur lue par une ressource XML d'Android s'ajoute à
  `ANDROID_RES_ROLES`.
- Node 24, aucune dépendance.

```sh
node design/gen.mjs            # écrit ; --check : vérifie seulement
node --test 'design/*.test.mjs'
```
