# apps/extension

Extension Manifest V3 pour Chromium et Firefox, autonome. Le service worker
tient la connexion au relais ; crypto, roster et appairage restent en Rust
(`crates/ot-wasm`) ; TypeScript fait le transport, le stockage et
l'interface.

| Dossier | Contenu |
| --- | --- |
| `src/background/` | service worker ; `main.ts` branche les API du navigateur, `engine.ts` et les autres n'en dépendent pas |
| `src/platform/` | tout ce qui diffère entre Chromium et Firefox |
| `src/app/` | popup, volet, réglages, administration, accueil (Angular) |
| `src/pages/`, `src/offscreen/` | pages simples (`send`, `view`) et document hors écran |
| `src/shared/` | messages interface ↔ service worker et règles pures |
| `src/wasm/` | liaisons générées par `npm run wasm`, jamais versionnées |
| `test/`, `e2e/` | service worker sous Node ; parcours dans un vrai navigateur |

## Valider

```sh
npm run lint                  # ESLint, Prettier et tsc : avant chaque push
npx vitest run --config vitest.worker.config.mts test/<fichier>
npm test                      # WebAssembly, service worker, puis interface
npm run build && npm run e2e  # Chromium ; E2E_BROWSER=firefox après build:firefox
npm run lint:firefox          # validation de Mozilla
npm run capture -- <scénario> # images de l'interface dans captures/
```

`test/` et `e2e/` lancent un vrai `ot-server`, et `ot-peer` comme téléphone
(`target/debug`, ou `OT_BIN_DIR`). `npm run e2e` prend `dist/` tel quel :
construire d'abord. `E2E_FULL=1` ajoute la tenue de la connexion sans
activité. La copie essayée a l'accès au relais d'avance : le parcours ne
prouve pas `activeTab`.

## Règles

- **Le service worker est seul à tenir la connexion.** Les pages passent par
  `chrome.runtime.sendMessage` et un port ; tout message qui ne vient pas
  d'une page de l'extension est refusé. Pas de script de contenu déclaré ;
  seule `fillOtp` est injectée.
- **Il peut être arrêté à tout moment** : écouteurs au premier niveau de
  `main.ts`, sans `await` ; rien d'important en mémoire seulement. L'état du
  coffre est rangé (`persistVault`) avant d'acquitter le message qui l'a
  changé.
- **Secrets** dans le `Vault` du WebAssembly, et au repos chiffrés sous
  `secret:<nom>`. L'historique, les noms de fichiers et tout ce qui parle
  d'un message se rangent de la même façon. En clair : `device`,
  `recipient`, `outbox`, `seen`, et `theme` dans le `localStorage`.
- Jamais de contenu, de clé, de code d'appairage ni de texte de QR dans
  `console`. Le service worker n'écrit jamais dans le presse-papiers.
- **Un navigateur, une famille** : ESLint refuse `GECKO` et les API propres
  à un navigateur hors de `src/platform/`. Toute fonction qui diffère ajoute
  son cas au parcours et à `test/platform.test.ts`.
- **Permissions** : toute nouvelle permission est optionnelle (une
  obligatoire désactiverait l'extension jusqu'à l'accord de la personne) et
  se justifie dans une note. Elle se demande sur un clic, depuis une page
  qui ne se ferme pas, pas depuis la popup. `manifest.firefox.json` est une
  rustine de `manifest.json`.
- **Contenu reçu non fiable** : jamais en HTML, un extrait cité compris. Ni
  SVG ni HTML affichés ; le type annoncé décide, jamais le contenu. Rien
  n'arrive sur le disque sans geste. L'autorité pour supprimer vient de
  l'expéditeur vérifié (`mayDelete`), jamais du corps.
- **Codes à usage unique** : remplis d'office seulement si le code vient
  d'un de mes appareils ou d'un service, si son expéditeur est authentifié
  et si l'onglet actif est en HTTPS sur le même domaine enregistrable. Jamais
  copiés.
- **Règles pures** dans `src/shared/` : celles qu'Android a aussi portent
  les mêmes noms et les mêmes cas (`apps/shared/`) ; une règle qui change
  change des deux côtés.
- **Erreurs** : toujours par `userError`, à partir de `kindOf(e)`. L'erreur
  va sur son objet, sinon en message bref, jamais en bannière globale. Un
  non-admin ne voit jamais `e.message`.
- **Couleurs, tailles, polices** : seulement celles de `tokens.css` et
  `tokens.ts`, générés par `design/gen.mjs` ; aucune couleur en dur hors
  `qr.ts`.
- Textes en français : « QR code », « cryptés », « cliquer » ou « choisir »
  (pas « toucher ») ; jamais relais, clé, jeton, URL, parrain, certificat ni
  groupe, sauf pour l'admin.
- Aucun commentaire (`local/no-comments`) ; `eslint-suppressions.json` reste
  vide.

## Pièges de Firefox

- L'arrière-plan s'arrête après 30 s sans appel d'API, et une WebSocket ne
  compte pas : `stayAwake` à chaque `ping`.
- `permissions.request()` ne suit jamais un `await` ; `askToRead` et
  `sidebarAction.open()` sont le premier appel du clic. Un raccourci clavier
  ne peut pas afficher de demande.
- Une notification avec `buttons` ou `contextMessage` est refusée ou perd
  son texte.
- Le sélecteur de fichiers ferme la popup : il s'ouvre depuis le volet, sur
  un geste fait dans le volet même. `open()` recharge un volet dont
  l'adresse a changé.
- Un gros `blob:` lancé par un lien s'interrompt sans erreur : passer par
  `geckoDownload`. Un nom que Firefox corrigerait est refusé
  (`downloadName`).
- Pas d'événement `fetch` : un fichier reçu s'ouvre dans `view.html`.
- Échap ferme la popup sans transmettre la touche.

## Autres pièges

- Au réveil, le cœur ne connaît personne tant que l'annuaire n'est pas lu
  (`People.known`) : un envoi vers une personne attend jusque-là.
- Le relais ne prévient pas la session qui fait un changement : relire
  l'annuaire soi-même.
- `runtime.reload()` seulement au repos (`atRest`).
- « Enregistrer sous » sur un fichier reçu ne passe pas par le service
  worker : `downloads.onCreated` l'annule et le refait en `blob:`.
- Un message en retard ne doit pas revenir après sa suppression
  (`erased.json`), ni remplacer l'élément d'un autre expéditeur (`keep`).
- `OT_EXT_DIR=<dossier> npm run deploy` construit et copie dans le dossier
  que charge le navigateur ; jamais de chemin personnel dans le dépôt.

## Construction reproductible

Mozilla refait le paquet Firefox et ne doit trouver aucune différence
(`BUILD-FIREFOX.md`) : Rust et Node sont fixés (`rust-toolchain.toml`,
`.node-version`), et `rustc-reproducible.sh` remplace les empreintes de
Cargo. Effacer `target/wasm32-unknown-unknown` après avoir touché ce script :
Cargo ne le voit pas. Un numéro de version ne se signe qu'une fois.
