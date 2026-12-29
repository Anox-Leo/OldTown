# apps/site

Page d'invitation, servie par Netlify, jamais par le relais. Mise en ligne
par `tools/publish-page/publish.mjs`, après approbation : à chaque release
(`release.yml`) ou, entre deux, sur un tag `page-*` (`page.yml`), jamais au
merge. HTML, CSS et modules JavaScript livrés tels quels : aucune
construction, aucune dépendance d'exécution.

- `i/invite.js` : fonctions pures (lecture du lien, aiguillage) et seule
  définition de l'adresse de la page (`PAGE_HOST`) et de la version dont
  elle propose l'APK et l'extension pour Firefox (`VERSION`, celle de
  `Cargo.toml`) ; `publish.mjs` refuse de la mettre en ligne sans l'APK, et
  passe `FIREFOX_READY` à `false` si la release n'a pas d'extension pour
  Firefox : la page n'en parle alors plus. Chromium va à la fiche du Web
  Store, Firefox 153 et suivants à `oldtown.xpi`, dans le même onglet :
  Firefox ouvre sa fenêtre d'installation. Même lecture que `ot-core` : cas
  communs dans `apps/shared/invite-links.json`. Seuls les réseaux de
  `KNOWN_NETWORKS` passent (`isKnownNetwork`, écran `unknown`) : la même
  liste que `ot-core`, dans `apps/shared/known-networks.json` ; vide, tous
  passent.
- `i/labels.js` : tous les mots d'Android montrés par la page. Un libellé qui
  change sur les téléphones se corrige ici, dessins compris.
- `i/drawings.js` : écrans du système dessinés en SVG, sans marque ni logo.
- `i/page.js` : les écrans. `i/qrcode.js` : copie d'un projet tiers,
  provenance dans `i/qrcode.LICENSE.txt` ; ne pas la modifier.
- `tokens.css` : généré (`tools/design-tokens`), jamais modifié à la main.
- `_headers` : CSP et en-têtes ; la même CSP est en `<meta>` dans chaque page.

Règles :

- Aucune requête hors de la page avant un geste, aucun script ni style en
  ligne, jamais d'`innerHTML` : les prénoms viennent d'un lien non signé.
- Le HTML livré n'a rien à toucher ; les boutons naissent du script, qui
  refuse de lire le lien dans un cadre.
- Adresses relatives : une copie du projet peut vivre sous `/depot/i/`.
- « QR code », « cryptés », « appareil » ; jamais relais, clé, jeton ni APK
  dans un texte affiché. On « clique » sur un bouton ou un lien, on
  « choisit » une option : pas « toucher ».
- Aucun commentaire, ici comme ailleurs.

Valider (Playwright vient d'`apps/extension` : `npm ci` d'abord) :

```sh
node --test 'apps/site/tests/*.test.mjs' 'tools/publish-page/*.test.mjs'
node --test apps/site/tests/browser.mjs
SITE_CAPTURES=/chemin/absolu node --test apps/site/tests/browser.mjs
node apps/site/tests/serve.mjs 8080
```

La troisième range aussi une capture de chaque écran ; la dernière sert la
page avec ses en-têtes et affiche un lien d'essai.
