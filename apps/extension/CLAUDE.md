# apps/extension

Extension Chrome (étape 4, notes 0017 et 0023) : Manifest V3, autonome
(aucune appli à côté). Le service worker tient la connexion au relais ; la
crypto, le roster et l'appairage restent en Rust (`crates/ot-wasm`, compilé
en WebAssembly) ; le TypeScript ne fait que le transport, le stockage et
l'interface.

- **Arborescence** : `src/background/` (service worker : `main.ts` branche
  les API Chrome, `engine.ts` le cœur sans API Chrome, `client.ts` le
  protocole, `people.ts` les personnes (annuaire, journal, invitation,
  administration ; étape 10), `secrets.ts` le stockage chiffré, `frames.ts` les trames,
  `transfer.ts` les fichiers, `arrival.ts` ce qu'on regarde à l'arrivée d'un
  message, `alerts.ts` texte et action des notifications, sans API Chrome,
  `forwarding.ts` les transferts, `deletions.ts` les suppressions pour tous),
  `src/offscreen/` (lecture
  du presse-papiers, `blob:` d'un fichier reçu à enregistrer), `src/pages/` (`send.html` : permissions sur un
  clic, et choix de fichiers en repli ; TypeScript simple, esbuild),
  `src/app/` (popup, réglages et administration, Angular ; page d'accueil
  dans `src/app/welcome/`), `src/shared/` (`api.ts` messages
  interface ↔ service worker, `files.ts` adresses des fichiers reçus,
  `opfs.ts` fichiers, `origins.ts` permissions d'hôte), `src/platform/` (ce
  qui dépend du navigateur, voir plus bas), `src/wasm/` (liaisons générées par
  `npm run wasm`, **jamais versionnées**), `test/` (tests du service worker sous Node),
  `manifest.json`, `manifest.firefox.json`, `scripts/` (build).
- **Deux familles de navigateurs** : tout ce qui diffère entre Chromium et
  Firefox est dans `src/platform/`, choisi à la construction par la
  constante `GECKO` (`define` d'esbuild, d'`angular.json` et de Vitest) ; le
  code de l'autre famille est retiré du paquet. `index.ts` sert les pages et
  l'arrière-plan (`fileTab`, `fileSource`, `downloadLink`, `filePanel`, `openMessages`, `openShortcuts`, `browserName`, `mayRead`,
  `askToRead`) ; `background.ts` l'arrière-plan seul (`start` pose les
  écouteurs propres au navigateur, `stayAwake`, `readClipboard`, `notify`,
  `saveFiles`, `download`), pour que la popup n'embarque pas ce code. Ailleurs, aucun test du navigateur : ESLint
  (`no-restricted-syntax`) y refuse `GECKO`, `chrome.offscreen`,
  `notifications.create`, `navigator.userAgent` et les adresses `chrome://`. `notify` prend une `Alert` : sur
  Firefox jamais de `buttons` ni de `contextMessage`, qui feraient refuser
  ou perdre le texte ; l'avertissement passe en tête du message, et le
  clic fait l'action (`Alert.action`, rangée dans `storage.session` pour
  survivre à l'arrêt de l'arrière-plan), annoncée en fin de message.
  Firefox arrête l'arrière-plan après 30 s sans appel d'API, et une
  WebSocket ne compte pas : `client.ts` appelle `stayAwake` à chaque `ping`
  et à chaque tentative de connexion. Accord de Mozilla
  (`data_collection`) : `askToRead` est le premier appel du clic, dans le
  menu ou dans une page ; un raccourci clavier ne peut pas afficher la
  demande, il ouvre `send.html?page=…`. `permissions.request()` ne suit
  jamais un `await`. Firefox refuse aussi d'enregistrer un nom qu'il corrigerait (`downloadName`).
  Il abandonne aussi, sans erreur, le téléchargement d'un gros `blob:` lancé par un
  lien : passer par `geckoDownload`.
  `manifest.firefox.json` est une rustine de `manifest.json` (RFC 7396 :
  `null` retire, une liste remplace), appliquée par `scripts/manifest.mts` ;
  `test/manifest.test.ts` compare les permissions. Le paquet
  Firefox sort signé par Mozilla avec chaque release (note 0096,
  `scripts/sign-firefox.mts`, étape de `release.yml` avant la publication) ;
  si Mozilla ne signe pas, la release sort quand même, avec le XPI de la
  précédente. Un numéro ne se signe qu'une fois : refaire un tag sur un autre
  commit après la signature demande un nouveau numéro.
- **Build** : `npm run build` = WebAssembly (`cargo build --profile wasm`
  puis `wasm-bindgen --target web`), `ng build` (popup `index.html`,
  réglages `options.html`, administration `admin.html`, accueil
  `welcome.html`, copies d'`index.html`), puis esbuild pour `background.js`,
  `offscreen.js` et `send.js`. Résultat non empaqueté : `dist/extension`.
  `npm run build:firefox` : `dist/firefox`, sans `offscreen`. Les deux
  échouent si un paquet contient du code de l'autre famille
  (`build-extension.mjs`).
  **Reproductible** : Mozilla refait le paquet Firefox sur ARM64 et ne doit
  trouver aucune différence (`BUILD-FIREFOX.md`, travail « reconstruit » de
  la CI). Rust et Node sont donc fixés (`rust-toolchain.toml` à la racine,
  `.node-version`), les chemins de la machine retirés du WebAssembly
  (`build-wasm.mjs`), et `rustc-reproducible.sh` remplace l'empreinte que
  Cargo donne à chaque crate, qui dépend de l'architecture hôte et change
  l'ordre du code. Cargo ne voit pas une modification de ce script : effacer
  `target/wasm32-unknown-unknown` après l'avoir touché.
  `npm run deploy -- <dossier>` (`scripts/deploy.sh`) construit et copie
  dans le dossier chargé par le navigateur (jamais de chemin personnel dans
  le dépôt : dossier en argument ou `OT_EXT_DIR`). Prérequis :
  cible `wasm32-unknown-unknown`, `wasm-bindgen-cli` de la version du
  `Cargo.lock`, Node 24 (celui de `.node-version` pour une release).
- **Mises à jour** (note 0091, `updater.ts`, sans API du navigateur) : version
  prête du Web Store (`runtime.onUpdateAvailable`), ou, non empaquetée
  (`management.getSelf`), `manifest.json` du dossier différent de celui
  chargé (`version` et `version_name`, relu toutes les 30 s par l'alarme,
  puis 5 s plus tard). `runtime.reload()` seulement au repos (`atRest` de
  `main.ts`) : aucune page de l'extension ouverte, aucun transfert,
  téléchargement ni traitement en cours (`during`). `deploy.sh` écrit le
  manifeste en dernier, avec l'empreinte de la construction dans
  `version_name` (`stamp-build.mjs`). Web Store : `store-package.sh`
  retire `key`, `publish-store.mts` envoie (dernier travail de `release.yml`).
  Une permission obligatoire de plus désactiverait l'extension jusqu'à
  l'accord de la personne : toute nouvelle permission est optionnelle.
- **Accueil** (`welcome.html`, `src/app/welcome/`) : ouvert par
  `onInstalled` à l'installation seulement, sans appareil configuré
  (`opensWelcome`) ; la popup non configurée n'a que « Commencer »
  (`start.ts`), qui ouvre ou retrouve cet onglet (`openWelcome`,
  `runtime.getContexts`, sans permission). Trois chemins : téléphone
  (`phone.ts`, caméra), sans caméra (`computer.ts`, QR code à viser, ou
  code tapé), invitation (`invitation.ts`) ; puis l'attente
  (`pairing.ts`) et la fin (`done.ts`). Règles pures dans
  `shared/onboarding.ts` (adresse, noms, échéance de 48 h).
  La page charge elle-même `ot-wasm`, à la demande (`reader.ts`), pour les
  seules fonctions pures `decodeQr` et `parseInvite` : clés, coffre et
  connexion restent au service worker. Caméra (`scanner.ts`) : dix images
  par seconde au plus, une fois l'image entière réduite à 640 px, une fois
  son centre sans réduction ; flux coupé dès la lecture, au départ de
  l'écran et onglet masqué. Chrome demande l'accès dans l'onglet : aucune
  permission dans le manifeste (`test/onboarding.test.ts`). Un nom
  d'appareil déjà pris est réessayé avec « 2 » à « 4 » (`nameAttempts`),
  puis demandé.
  Mots de l'interface : « QR code », « cryptés », « cliquer » ou
  « choisir » (pas « toucher ») ; jamais relais, clé,
  jeton, URL, parrain, certificat ni groupe.
- **Un seul propriétaire de la connexion** (note 0009) : le service worker.
  La popup et les réglages passent par `chrome.runtime.sendMessage` et un
  port (`POPUP_PORT`, état poussé à toutes les pages). Tout message est refusé s'il ne vient pas d'une page
  `chrome-extension://<id>/` de l'extension. Pas de script de contenu
  déclaré, pas d'`externally_connectable` ; seule `fillOtp` est injectée
  (codes, note 0045).
- **Service worker** : écouteurs Chrome enregistrés au premier niveau de
  `main.ts` ; pas d'`await` au premier niveau (interdit dans un service
  worker). `ping` toutes les 20 s, alarme de 30 s pour le réveiller
  (`minimum_chrome_version` 120). Ne rien garder d'important en mémoire
  seulement : tout état est relu au réveil.
- **Secrets** : uniquement dans le `Vault` du WebAssembly, et au repos dans
  `chrome.storage.local` sous `secret:<nom>`, chiffrés en AES-256-GCM par une
  clé WebCrypto non exportable (IndexedDB), nom en donnée associée. L'état
  du coffre est rangé (`persistVault`) avant l'acquittement du message qui
  l'a changé. L'historique (contenu en clair), les envois de fichiers en
  cours (`outgoing.json`, des noms) et la dernière ouverture des
  conversations des personnes (`opened.json`, non-lus), le compte des
  éléments reçus perdus (`lost.json`), les transferts (`forwards.json`),
  les suppressions pour tous en attente (`deletions.json`), celles à dire à
  mes appareils (`untold.json`) et les identifiants supprimés
  (`erased.json`) sont rangés de la même façon.
  En clair dans `chrome.storage.local` : seulement `device` (id, nom, URL),
  `recipient`, `outbox` (enveloppes chiffrées) et `seen` (`msg_id`).
  Dans le `localStorage` des pages : seulement `theme` (choix d'affichage,
  `src/shared/theme.ts`, lu avant le premier rendu).
- **Popup = conversations** (notes 0030, 0031 et 0079, H1) : accueil
  (`home.ts`) avec les règles d'E1 d'Android, mêmes cas (`devices.ts`) :
  logotype, « Mes appareils » et « Réglages » ; une bande de mes appareils
  hors CLI et des services, par activité (`band`, quatre entrées et
  demie, `--seen` : 3,5 à 6,5 selon la largeur du volet, la dernière toujours
  coupée en deux pour montrer que la liste continue), avec compteur de non-lus (`countLabel`, « 99+ ») ou
  présence, que la molette fait défiler (`side-scroll.ts`, comme les pièces
  jointes : `deltaY` lu sans `deltaMode`, donc en pixels dans Firefox aussi) ;
  puis « Messages », une ligne par personne (`personRows` :
  dernier message en une ligne par `lastLine`, date par `listDate`,
  non-lus, pastille « en ligne » de la bande si `personOnline`). Non-lus par canal (`unread`, `opened` rangé sous `openedKey` :
  l'appareil ou la personne). Pas de « Tous mes appareils », note 0078 : un envoi à tous
  de l'historique n'entre dans aucune conversation, et `send` refuse un destinataire vide. Badge de l'icône
  (`badge`, `totalUnread`) : « ! » pour un refus du relais ou après
  2 minutes sans connexion, sinon le ✓ d'un envoi 2 s, sinon le nombre de
  non-lus des personnes et de mes appareils (pas des services). Avatar (type déclaré au relais, note 0068 : l'extension
  déclare `laptop` à l'entrée, corrigeable dans « Renommer », note 0093 ; sans type, pictogramme neutre ; couleur tirée de l'id :
  `devices.ts`) et dernier message ; un clic ouvre la conversation
  (`chat.ts`, canal ouvert = `recipient`) : flèche de retour, présence
  (`channelOnline` : `devices` et `refresh-directory` toutes les 15 s),
  un fichier expiré sans aperçu (`isGone`), bulles envoyées à droite et reçues à
  gauche, zone d'envoi en bas. Rangement des éléments : `channelOf`.
  Popup ouverte pour un élément reçu (d'office ou par sa notification) :
  sa conversation directement (push `open`, note 0032). Ouvrir une
  conversation (`mark-read`) efface les notifications de ses éléments
  (`notificationsToClear`) et, pour une personne, envoie un « lu »
  (`sealRead`, date du dernier élément reçu, `lastSeen`) à mes autres
  appareils qui annoncent `read-v1` ; un « lu » reçu avance `opened` et
  efface les notifications jusqu'à son instant (note 0079). L'extension
  annonce `read-v1` (`FEATURES` de `people.ts`).
  Photo de profil (note 0082) : l'extension annonce `profile-v1` ; Réglages
  → « Ma photo » (fichier, recadrage carré `photo-crop.ts` et règle pure
  `crop.ts`, WebP 256 px de 32 Kio au plus), `set-photo` scelle par
  `sealProfile` et envoie ; les photos (`photos`, poussées à chaque
  changement, jamais dans l'état) remplacent la lettre de l'avatar d'une
  personne (accueil, conversation).
  L'historique (100 éléments) garde aussi les envois, « en cours » jusqu'à
  `accepted` ; les destinataires d'un reçu viennent de l'enveloppe.
- **Personnes** (étape 10, `people.ts`, déroulés de `client.rs` refaits
  au-dessus de `ot-wasm`) : annuaire relu à chaque connexion, à chaque
  `directory_changed` (2 s au plus) et après tout changement fait d'ici
  (le relais ne prévient pas la session qui change) ; relu avant un envoi
  s'il date de plus de 60 s. Demandes au relais par `RelayClient.call`,
  refus rangés par référence ou, sans référence, à la plus ancienne
  demande qui n'en a pas (comme `client.rs`). Racine de l'annuaire
  adoptée d'office si un autre appareil du groupe l'a publiée, publiée
  seulement sur un clic (« Publier l'annuaire », réglages). Canaux
  `user:<id>` et `user:<id>/<appareil>` (`channelOf`, `inChannel` dans
  `shared/api.ts`), destinataires des envois, menus et raccourcis compris.
  Appareils `cli` hors des conversations (« Ligne de commande » dans les
  réglages de l'admin). **Réglages** (`options.html`, H2) : « Mes
  appareils », une seule liste (`my-devices.ts`, règle `myDevices`) avec
  le principal (radio, confirmation), renommer (`rename-device` :
  `device_update {name}`, `renameMember`, journal) et corriger la catégorie
  (`update-device {kind}`), en n'envoyant que ce qui change (`deviceEdit`,
  `saveEdit`), et retirer, puis
  « Oublier cet appareil » ; services, apparence, raccourcis, historique.
  L'admin a en plus `admin-settings.ts` : cet appareil et l'URL du relais,
  annuaire, appareils inconnus, ligne de commande, administration,
  version. Pas de section des codes ni de « Nouvelle clé de groupe ».
  Page `admin.html` (admin seulement) : inviter (message entier à copier,
  lien, QR code, code replié), personnes, grille du réseau (une case par paire, les deux sens), services.
- **Réseaux connus** : l'invitation d'un autre réseau est refusée à la
  lecture (`reader.ts`) et à l'entrée (`setupInvite`, `bad_code`) ;
  `anyNetwork` n'est que pour les tests, dont le relais a sa propre ancre.
- **Élément reçu perdu** (note 0067) : il est acquitté quoi qu'il arrive,
  comme dans `ot-core`. Un échec de son traitement (stockage) est réessayé
  trois fois, puis compté (`lostItems`) et signalé dans la popup jusqu'à
  « OK ».
- **Élément reçu** (note 0024, `deliver`) : d'une autre personne ou d'un
  service, seul mon appareil principal notifie, ouvre et copie un fichier
  d'office (`alertsOnArrival`, `isPrimary`, note 0079) ; un code est rempli
  partout. Seule compte la page OldTown regardée (note 0098, `watchedPage`,
  `onArrival`) : popup, ou onglet actif de la fenêtre au premier plan. Sur
  les messages → rien ne bouge, liste seulement ; sur l'accueil, les
  réglages ou l'administration → notification ; un onglet en arrière-plan
  ne compte pas. Le volet de Firefox n'est pas la popup (`watchedPanel`) :
  sur la conversation de l'élément, il l'affiche et rien d'autre ne bouge ;
  sur une autre, notification ; un élément qui s'ouvre dans un onglet
  s'ouvre dans les deux cas. Une page qui se reconnecte ignore `open` : une conversation
  affichée n'est jamais remplacée sans un clic. Sinon, navigateur au premier plan et élément récent → lien ouvert dans un onglet,
  texte → popup (`action.openPopup`) ; sinon notification. Un fichier reçu
  que le navigateur affiche s'ouvre dans un onglet pour l'admin seulement ;
  pour un non-admin, la popup s'ouvre sur sa conversation. Raccourcis
  `send-page` (`Alt+Shift+S`), `send-clipboard` (`Alt+Shift+V`, lecture
  par le document offscreen), vers la dernière conversation ouverte, sinon
  mon appareil principal, ou mon autre appareil le plus récemment actif si
  c'est celui-ci (`shortcutChannel`) et `fill-otp` (`Alt+Shift+O`). Navigateur cible : Brave (Chromium).
- **Codes à usage unique** (note 0045, `src/shared/otp.ts`) : élément
  `kind: 'otp'` (`body` = le code, `otp` = affichage, expéditeur, DMARC,
  expiration). Code valable reçu (`deliverOtp`), d'un de mes appareils ou
  d'un service seulement (règle O2, `autoFillAllowed`) : rempli d'office
  (`chrome.scripting`, cadre principal) seulement si expéditeur authentifié,
  onglet actif en HTTPS sur son site (`sameSite` : même domaine
  enregistrable, `tldts`) et accès aux pages HTTPS accordé (`OTP_ORIGINS`) ;
  puis notification. Jamais copié : le service worker n'écrit pas dans le
  presse-papiers (note 0097, pas de `clipboardWrite`). Sinon raccourci `fill-otp` (`Alt+Shift+O`,
  `activeTab`). Accès : bouton de la notification (`send.html?grant=otp`). Code expiré : historique seulement.
- **Volet de Firefox** (`panel.html`, copie d'`index.html`, notes 0096 et
  0103) : l'icône l'ouvre et le ferme (`action.onClicked`, pas de
  `default_popup`), et son trombone ouvre le sélecteur en un clic. La popup
  ne sert plus qu'à ce qui s'ouvre sans geste, un message reçu ou une
  notification, car Firefox refuse alors d'ouvrir le volet : `openPopup` de
  `gecko-background.ts` attache la popup à l'icône le temps de l'ouvrir. Elle
  se ferme quand le sélecteur de fichiers s'ouvre, et perd
  le fichier. Son trombone ouvre donc le volet (`sidebarAction.open()`,
  premier appel du clic), lui remet le brouillon, texte et pièces compris
  (`HandedDraft`, message `target: 'panel'`), et ne se ferme qu'à sa
  réponse. `open()` recharge un volet dont l'adresse a changé : si un volet
  est déjà ouvert dans la fenêtre (`getViews`), la remise suffit. Dans le
  volet, le trombone ouvre le sélecteur. Venu de la popup, un second geste
  reste obligatoire : Firefox n'ouvre un sélecteur que sur un geste fait dans
  la même page. La zone « Choisir un fichier » est donc un seul grand bouton ;
  après le choix, le focus passe au champ du message. Le volet ne peut pas
  prendre le clavier de lui-même : Firefox le rend à la page quand la popup se
  ferme et ignore `window.focus()` sans geste. Le volet garde son canal dans son
  adresse (`panel.html#<canal>`) : l'arrière-plan l'y lit par `getContexts`,
  même après un redémarrage. `mark-read` seulement si sa fenêtre est au
  premier plan (`PanelService.seen`).
- **Brouillons** (`draft.ts`) : texte, pièces, envoi en cours et erreur
  appartiennent à une conversation, pas à l'écran, car le volet peut en
  changer sans geste. Le volet les garde jusqu'à sa fermeture ; dans la
  popup, revenir à la liste les efface.
- **Coller** (Ctrl+V, `paste.ts`, tous les navigateurs) : un fichier ou une
  image collés rejoignent les pièces ; dès que le presse-papiers porte un
  vrai texte, c'est lui qui est collé.
- **Fichiers envoyés** (étape 5, notes 0026, 0027, 0029) : le trombone de
  la popup ouvre le sélecteur de l'OS ; la popup copie le fichier dans
  l'OPFS (`outgoing/<id>`), puis le service worker l'envoie. Un envoi
  groupé (`send-post`, note 0081) dépose chaque fichier, puis scelle un
  seul seul `post` (`sealPost` réduites par `postThumbsThatFit`,
  `keepThumbs`) ; la popup prépare les pièces (trombone à choix multiple,
  glisser-déposer, carrés au-dessus du champ, 32 au plus) et la vignette
  WebP des quatre premières photos ou vidéos (`thumb.ts`,
  `OffscreenCanvas`, 6 Kio au plus). L'extension annonce `post-v1` ; un
  `post` reçu s'affiche en mosaïque (`mosaic` de `shared/post.ts`), avec
  « Tout télécharger » (`download-all` : chaque fichier en `blob:` par le
  document offscreen, puis `downloads.download`, note 0086). Vers un
  appareil sans `post-v1`, le cœur fait le repli
  en messages séparés. Un seul élément d'historique (`kind: 'post'`,
  `files`). Reprise et annulation par envoi entier (`Outgoing.post`).
  Une photo envoyée que le navigateur affiche (`isDisplayable`, 20 Mo au
  plus) garde une copie chiffrée dans `cache/<blob_id>`, comme un fichier
  reçu (`keepSent`, faite avant l'envoi du message, protégée de
  `pruneCache` par `keeping`) ; un autre envoi ne s'ouvre pas (`openable`).
- **Actions sur les messages** (notes 0099 et 0100) :
  - *Sélection* (`selection.ts`) : appui long de 500 ms sur une bulle, ou
    case au bord libre de la ligne, au survol et au focus. La barre remplace
    l'en-tête sans rien déplacer ; en mode sélection, le contenu des lignes
    est `inert` et tout clic coche ou décoche. Échap ferme le modal, puis
    quitte le mode (`preventDefault`, sinon la popup se ferme) ; la popup de
    Firefox se ferme sur Échap sans transmettre la touche, son volet non.
    Règles pures aux mêmes noms et mêmes cas qu'Android (`selectable`,
    `toggle`, `canReply`, `canDeleteForEveryone`, `deleteTitle`,
    `canForward`, `forwardTargets`, `forwardOrder`, `excerptOf`,
    `quoteAuthor`, `quoteText`).
  - *Transférer* (`forward.ts`, `background/forwarding.ts`) : la requête
    `forward` range un plan chiffré (`forwards.json`), puis répond ; le
    service worker sert une étape à la fois, un destinataire après l'autre,
    popup fermée. Le plan se suffit (texte, noms, tailles, vignettes) et
    protège ses fichiers source de `pruneCache`, même sortis de
    l'historique. Chaque fichier est copié en clair, morceau par morceau,
    vers `outgoing/forward/<uuid>`, une source par destinataire (`uploads`
    est rangé par source), et effacé dans tous les cas ; le dossier est
    balayé au démarrage, sans toucher aux copies de la popup
    (`outgoing/<uuid>`). Une étape quitte le plan à l'accusé du relais ;
    interrompue, elle repart avec la même enveloppe si elle était scellée.
    Hors connexion, les fichiers attendent sans bloquer les mises à jour. Au
    réveil, le cœur ne connaît personne tant que l'annuaire n'est pas lu
    (`People.known`) : jusque-là, tout texte vers une personne attend dans le
    plan, comme une réponse à un de mes appareils, qui partirait sans sa
    citation. `send` y range aussi le sien (`hold`). Un
    échec n'arrête pas les autres et se voit dans la conversation de
    destination (`TransferView.channel`). Un non-admin transfère 60 messages
    par minute au plus (`Pace`), la moitié de la limite du relais ; un refus
    pour débit (`tooFast`, reconnu au texte de l'erreur) fait une pause.
  - *Répondre* (`quote.ts`, `Draft.reply`) : la réponse suit le brouillon,
    jusqu'au volet de Firefox, et tombe si son original n'est plus là
    (`liveQuote`). `sealReply` rend une enveloppe pour les
    appareils à jour et une sans citation pour les autres (aucune citation si
    une des deux n'allait qu'à mes appareils) ; la première est
    celle de l'historique. L'extrait reçu est un texte non fiable, borné à
    200 caractères et jamais du HTML. Les règles reçoivent les éléments de la
    conversation, pas tout l'historique.
  - *Supprimer* (`shared/deletion.ts`, `background/deletions.ts`) : la portée
    vient de l'expéditeur vérifié (`mayDelete`), jamais du corps. « Pour
    moi » efface ici, puis prévient mes appareils une fois l'annuaire lu,
    même après un redémarrage (`untold.json`) ; « Pour tous » est rangé
    (`deletions.json`), envoyé, et n'efface ici qu'à l'accusé, même après un
    redémarrage (« suppression en attente » d'ici là) ; hors connexion, il
    échoue tout de suite. `Engine.erase` retire l'élément et les
    extraits, puis la clé et la copie. Un message déjà sorti d'ici, supprimé
    par son auteur : `Engine.unquote` vide les citations qui nomment un de ses
    appareils (`their_devices`), celles-là seulement. Un transfert déjà demandé continue : ses
    fichiers gardent clé et copie jusqu'à la fin du plan. Si la suppression
    est reçue, le cœur a déjà retiré la clé : ses étapes de fichier échouent,
    visiblement ; un message supprimé pendant
    sa livraison n'est pas annoncé (`unlessErased`). Les 1 000 derniers
    identifiants supprimés (`erased.json`) empêchent un message en retard de
    revenir, et `keep` ignore un élément reçu qui reprend l'identifiant d'un
    autre expéditeur : sinon une personne effacerait mes envois.
  - Un envoi en plusieurs enveloppes (repli pour un appareil ancien) reste
    « en attente » jusqu'à la dernière acceptée (`Item.awaited`). La
    conversation trie par date, puis par `msgId` (`forwardOrder`) : la date
    est arrondie à la seconde.
- **Photos dans une bulle** (`chat.ts`) : l'original par son adresse
  `f/…` dès qu'il est copié ici (`originalOf`), la vignette dessous en
  attendant, ou seule s'il ne l'est pas ou ne se charge pas. Une photo
  reçue pas encore copiée porte un bouton de téléchargement en son centre
  (`fetchable`, `fetchPhoto`) : l'original remplace la vignette sur place,
  un clic de plus l'ouvre. Une photo
  seule garde ses proportions, de 0,75 à 1,6 comme Android
  (`singleRatio`, lues dans l'en-tête WebP de la vignette avant tout
  chargement : la liste ne bouge pas), les autres cases sont carrées. Un
  survol ne change que `background-color`, jamais le raccourci
  `background`, qui effacerait la taille d'une image de fond.
- **Fichiers reçus** (note 0029) : le service worker répond lui-même aux
  adresses `chrome-extension://<id>/f/<blob_id>/<nom>` (événement `fetch`,
  `fileResponse` du moteur), en flux, depuis une copie **chiffrée** dans
  l'OPFS (`cache/<blob_id>/<n>`) ou le relais ; `inline` pour un type que le
  navigateur affiche (`isViewable` : ni SVG ni HTML), `attachment` sinon ou
  avec `?dl=1` ; `Range` ; `Content-Security-Policy: sandbox` (sauf PDF) et
  `nosniff`. Petits fichiers copiés d'office, SHA-256 vérifié, puis `done`.
  La clé du fichier reste dans le coffre tant que la copie existe
  (`pruneCache`). Rien n'arrive sur le disque sans geste. « Enregistrer
  sous » (Ctrl+S, clic droit) sur l'onglet d'un fichier reçu : le
  gestionnaire de téléchargements redemande l'adresse sans passer par le
  service worker et échoue ; `downloads.onCreated` annule et efface ce
  téléchargement, le document offscreen relit le fichier par le service
  worker et en fait un `blob:`, relancé avec `saveAs` puis révoqué à la
  fin (note 0087). **Firefox** n'a pas d'événement `fetch` : un fichier reçu
  s'ouvre dans `view.html#<blob_id>` (`src/pages/view.ts`), qui demande un
  `Blob` par message (`file`, même `fileResponse`, même contrôle) et le
  montre dans une balise choisie d'après le type annoncé (`familyOf`),
  jamais d'après le contenu : texte par `textContent` (2 Mo au plus), rien
  pour le HTML ni le SVG. Télécharger ne passe pas par un lien
  (`platform.linkDownloads`) mais par `save-file`. Dans la conversation,
  `appFileSrc` (`file-src.ts`) demande l'original quand la photo devient
  visible et libère son `blob:` à la fermeture. Les requêtes HTTP
  vers le relais demandent la permission de son origine
  (`optional_host_permissions`) ; une image qu'un site ne laisse pas lire,
  celle de son seul domaine. Une demande de permission se fait toujours
  depuis une page sur un clic (`send.html`), jamais depuis la popup, qui
  peut se fermer.
- **Erreurs** (lot J) : règle pure `userError(sorte, contexte)` dans
  `src/shared/user-error.ts` (classe, composant, texte, actions, détail de
  l'admin), copiée à l'identique dans `ui/UserError.kt` d'Android ; leurs
  cas communs sont dans `apps/shared/user-error-cases.json`, lus par
  `user-error.spec.ts` et `UserErrorTest`. La sorte d'une erreur du
  WebAssembly se lit par `kindOf(e)`. Composants dans `src/app/errors.ts` :
  bannière, état d'un objet, message bref de 4 s (`BriefMessages`, un seul
  `app-brief` à la racine), « Détails » de l'admin ; bannière de connexion
  dans `connection.ts`. La sorte traverse le service worker : `OtFailure`
  (`shared/failure.ts`), `RelayError.kind`, `httpErrorKind` pour les refus
  HTTP ; `Reply.kind`, puis `RequestError.kind` dans la popup
  (`BackgroundService.explain`, `tell`). Fichiers et transferts gardent
  leur sorte (`errorKind`, `storedKind` pour un historique plus ancien) ;
  l'état porte `connectionKind` et `offlineSince` (longue coupure après
  2 minutes). Pas de bannière globale : l'erreur va sur son objet, sinon
  en message bref. Un non-admin ne voit jamais `e.message`.
- **Jamais de contenu, de clé, de code d'appairage ni de texte de QR dans
  `console`** : `log()` de `main.ts` n'écrit que des messages d'erreur.
- **Format** : les trames reçues sont validées par `ot-proto` (WebAssembly,
  `decodeFrame`) ; les trames écrites en TypeScript sont comparées aux golden
  (`test/frames.test.ts`) ; les vecteurs de `ot-crypto` sont rejoués
  (`test/vectors.test.ts`).
- **Permissions** (`manifest.json`) : `activeTab`, `alarms`,
  `clipboardRead` (raccourci « presse-papiers » et « Coller mon
  invitation », sur un geste),
  `contextMenus`, `downloads` (« Enregistrer sous » d'un fichier reçu,
  note 0087), `notifications`, `offscreen`, `scripting` (remplissage
  des codes, note 0045), `storage` ;
  `optional_host_permissions` `<all_urls>`, demandée origine par origine,
  ou `https://*/*` pour les codes (note 0045).
  CSP : `script-src 'self' 'wasm-unsafe-eval'`. Toute permission nouvelle se justifie dans une note.
- **Identifiant fixe** : `key` du manifeste (clé publique) ; la clé privée,
  qui ne sert qu'à empaqueter, est dans `private/extension-key.pem`.
- **Tests** : `npm test` = WebAssembly, puis Vitest sous Node
  (`vitest.worker.config.mts` : golden, vecteurs, stockage, et
  `test/otp.test.ts` sous jsdom, `test/relay.test.ts` et
  `test/design.test.ts` (couleurs, signe, icônes),
  `test/platform.test.ts` (les deux familles, faux `chrome`),
  `test/files.test.ts` et `test/people.test.ts` (étape 10 : admin,
  invitée) contre un vrai `ot-server`
  avec la CLI `ot` comme parrain : binaires de `target/debug`, ou
  `OT_BIN_DIR`), puis `ng test`
  (interface). `npm run lint` = ESLint, Prettier et `tsc` du service worker
  et des tests.
- **Parcours** (`e2e/`, note 0096) : `npm run e2e` lance l'extension
  construite (`dist/` tel quel : construire d'abord) dans un vrai navigateur, avec un vrai relais et la CLI comme
  téléphone. `E2E_BROWSER=chromium` (par défaut, Playwright,
  `npx playwright install chromium`) ou `firefox` (geckodriver,
  `FIREFOX_BIN` et `GECKODRIVER_BIN`). `journey.test.ts` est commun aux
  deux familles ; `hold.test.ts` vérifie que la connexion tient sans
  activité, alarme retirée (45 s, `E2E_IDLE_SECONDS` pour un essai long,
  `E2E_WITH_ALARM=1` pour garder l'alarme) ; `viewer.test.ts` la
  visionneuse de Firefox ; `actions.test.ts` la sélection, le transfert, la réponse et la
  suppression, avec de vrais gestes dans la popup ; `chromium.ts` et `firefox.ts` portent ce qui se pilote
  autrement : notifications affichées et cliquées, raccourcis, arrêt de
  l'arrière-plan. Dans Firefox, un faux service d'alertes de l'OS reçoit les
  notifications : une notification refusée par Firefox n'y arrive pas ; un
  vrai clic dans la popup ou le volet passe par `tap`. Sans écran, Firefox ne
  met pas d'image dans le presse-papiers : son collage y est simulé. La
  copie essayée a `http://127.0.0.1/*` d'avance, pour le relais : le
  parcours ne prouve donc pas `activeTab`. La CI le
  passe sur Chromium et Firefox, sans `hold.test.ts`, que `E2E_FULL=1`
  ajoute ; la suite complète (`complet.yml`) prend aussi Firefox ESR.
  `npm run lint:firefox` : validation de Mozilla, sans erreur ni
  avertissement. Toute
  fonction qui diffère d'un navigateur à l'autre y ajoute son cas.
- **Captures** (Playwright, dépendance de développement) : `npm run capture`
  construit la popup (`ng build` en développement, dans `dist/captures`),
  la sert en local et la rend dans Chromium sans service worker : un faux
  `chrome` (`scripts/capture/fake-chrome.mjs`) pousse l'état et répond aux
  requêtes d'après les scénarios de `scripts/capture/scenarios.mjs`
  (`welcome(…)` pour l'accueil, avec presse-papiers et caméra simulés)
  (données fictives : Alice, Bob), en nuit et en parchemin. PNG dans
  `captures/`, jamais versionnés. `npm run capture -- accueil` pour un seul
  scénario, `--no-build` pour réutiliser la construction. Navigateur une
  fois : `npx playwright install --only-shell chromium`.
- **Pas de commentaires** (note 0066) : le pourquoi va dans une note de
  `docs/decisions/`, le quoi dans les noms et les tests, un raccourci dans
  une issue. La règle `local/no-comments` (`eslint-rules/no-comments.js`)
  ne laisse passer que les directives (`@ts-check`, `eslint-disable`,
  `@vitest-environment`…). `eslint-suppressions.json` est vide et le
  reste : tout commentaire fait échouer `npm run lint`.
- UI en français. **Identité visuelle** (note 0059) : couleurs, arrondis,
  tailles et polices viennent de `src/tokens.css` et `src/shared/tokens.ts`
  (avatars, badge), **générés** depuis `design/tokens.json` par
  `tools/design-tokens/gen.mjs` : jamais modifiés à la main, et aucune
  couleur en dur ailleurs dans `src/` hors `qr.ts` (QR noir sur blanc ;
  `test/design.test.ts` le vérifie). Signe et logotype : `src/app/brand.ts`
  (`app-mark`, `app-logo`), tracés repris de `branding/`. Thème du système, ou
  « nuit » ou « parchemin » choisi dans les réglages (`data-theme` sur
  `<html>`, lu par `tokens.css`). Icônes
  `public/icons/` exportées depuis `branding/` (16 et 32 en taille
  optique). DM Sans, OFL, licence dans `third_party/`.
