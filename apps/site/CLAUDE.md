# apps/site

Page d'invitation, servie par Netlify, jamais par le relais. HTML, CSS et
modules JavaScript livrés tels quels : aucune construction, aucune
dépendance d'exécution. Mise en ligne par `publish.mjs`, après approbation :
à chaque release, ou entre deux sur un tag `page-*`, jamais au merge.

- Aucune requête hors de la page avant un geste, aucun script ni style en
  ligne, jamais d'`innerHTML` : les prénoms viennent d'un lien non signé. La
  CSP est dans `_headers` et en `<meta>` dans chaque page : changer les deux.
- Les boutons naissent du script, qui refuse de lire le lien dans un cadre.
- Adresses relatives : une copie du projet peut vivre sous `/depot/i/`.
- `i/invite.js` lit le lien comme `ot-core` : cas communs dans
  `apps/shared/invite-links.json`, réseaux acceptés dans
  `known-networks.json`. Sa `VERSION` est celle de `Cargo.toml`.
- `i/labels.js` porte tous les mots d'Android que montre la page : un
  libellé qui change sur les téléphones se corrige ici, dessins compris.
- `tokens.css` est généré par `design/gen.mjs`. `i/qrcode.js` vient d'un
  projet tiers : ne pas le modifier.
- « QR code », « cryptés », « appareil » ; jamais relais, clé, jeton ni APK
  dans un texte affiché. On « clique » sur un bouton, on « choisit » une
  option : pas « toucher ».

Valider (Playwright vient d'`apps/extension` : `npm ci` d'abord) :

```sh
node --test 'apps/site/tests/*.test.mjs'
node --test apps/site/tests/browser.mjs    # SITE_CAPTURES=<dossier absolu> : images
node apps/site/tests/serve.mjs 8080        # voir la page, avec un lien d'essai
```
