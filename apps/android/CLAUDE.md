# apps/android

Appli Android (étape 3) : Kotlin, Jetpack Compose, `minSdk` 33, `targetSdk`
et `compileSdk` 37. Tout le protocole et la crypto restent en Rust
(`crates/ot-ffi`, UniFFI) ; Kotlin ne fait qu'afficher, stocker et relayer.

- **Validation** : `./gradlew lintDebug testDebugUnitTest`, sans NDK.
  **Build** : `./gradlew assembleDebug` (et `connectedDebugAndroidTest`
  avec un téléphone ou un émulateur). Gradle appelle `cargo ndk` (tâche `cargoNdk`, profil `android`) puis
  `uniffi-bindgen` (tâche `uniffiBindings`, liaisons dans
  `app/build/generated/uniffi`, **jamais versionnées**). Prérequis : JDK 21,
  SDK API 37, NDK r29 (`ndkVersion`), cibles Rust Android, `cargo-ndk`.
  `local.properties` (non versionné) : `sdk.dir`, `cargo.dir`,
  `oldtown.abis`, `oldtown.signing.*`.
- **Variante de debug** : `dev.oldtown.android.dev`, « OldTown dev »
  (`src/debug/res`), installable à côté de la release sans la remplacer.
  Ne jamais désinstaller `dev.oldtown.android` d'un téléphone : ses clés
  sont dans le Keystore et partiraient avec elle.
- **Une seule connexion** (note 0009) : `relay/RelayService` est le seul à
  créer un `OtClient`. Les écrans, la feuille de partage et les
  notifications passent par `relay/RelayHub` (état observable, `client()`,
  `send()`), jamais par un client à eux.
- **Secrets** : `secrets/KeystoreSecretStore` (AES-256-GCM, clé non
  exportable du Keystore, fichiers dans `noBackupFilesDir`, nom en donnée
  associée). Rien n'est sauvegardé par Android (`allowBackup=false`, règles
  d'extraction). Jamais de contenu, de clé ni de code d'appairage dans
  `Log`.
- **Service** `specialUse` (note 0016, 0022), sans type sous Android 13 ;
  démarré à l'ouverture et au boot ; `NetworkWatcher` appelle
  `reconnectNow()` quand le réseau par défaut change.
- **Notifications** : canal « Connexion » (permanente, discrète) et
  « Messages » ; actions choisies par `notify/actionsFor` (testée sans
  Android). « Copier » relit l'élément par son `msg_id` : le texte ne passe
  pas par l'`Intent`. « Ouvrir » seulement pour `http(s)://`. Un envoi
  groupé dit son texte, sinon ce qu'il porte (« Photo », « 2 photos »,
  « 3 fichiers », `postSummary`), sans « Copier » s'il n'a pas de texte.
  Seul mon appareil principal (`default` de mon profil, `isPrimary`)
  notifie et télécharge d'office ce qui vient d'une autre personne ou d'un
  service (`alertsOnArrival`, note 0079) ; les autres le comptent en
  non-lu. Ce qu'un de mes appareils envoie à celui-ci notifie toujours ;
  mes envois et leurs copies jamais. Ouvrir une conversation efface les
  notifications de ses éléments (`notificationsToClear`, `msg_id` rangé
  dans les extras) et, pour une personne, envoie « lu » à mes autres
  appareils (`markRead` jusqu'au dernier reçu, `readUntil`, capacité
  `read-v1`) ; un « lu » reçu (`Event.Read`) efface de même les
  notifications jusqu'à son instant. Ouvrir l'appli n'efface pas toutes
  les notifications.
- **Partage** : `share/ShareActivity` (feuille du bas : texte, ou fichiers
  `SEND`/`SEND_MULTIPLE`, URI `content://` seulement, envoyés en un seul
  `post` par lots de 32 avec un « Message » facultatif prérempli par le
  texte partagé, `postBatches`) et un raccourci Direct
  Share par destinataire (`share/Shortcuts`, identifiant `to:<canal>`).
  Destinataires : mes appareils (sans ceux en ligne
  de commande), puis les autres personnes (sans les services), chacun du
  plus utilisé au moins utilisé (`shareTargets`, note 0033), raccourcis
  rangés de même.
- **Accueil et conversations** (notes 0033, 0078, 0079) : l'accueil
  (`ui/HomeScreen`) a un en-tête (logotype, « Mes appareils »,
  « Réglages »), les alertes en tête, une bande horizontale (`LazyRow`,
  ronds de 68 dp, le bord du premier aligné sur le titre « Messages »,
  trois entrées et 60 % d'une quatrième : `bandPitch`, `bandShift`) de mes
  appareils hors CLI et des services (pictogramme commun, note 0085), puis
  « Messages » : une ligne par personne, jamais par appareil, toujours sur
  deux lignes (la seconde vide sans message). Compteur de non-lus en
  pastille (« 99+ »), voyant « en ligne » d'`Avatar` sur mes appareils et
  les personnes (`personOnline`). Présence relue toutes les 15 s au premier
  plan (`rememberPresence` : `devices()` et `refreshDirectory()`, l'annuaire
  portant la présence des personnes). Pas de « Tous mes appareils » ni de
  barre latérale.
  `ui/ConversationScreen` montre les bulles du canal (envois à droite,
  heure dans la bulle, un libellé par jour, `dayBreaks`) et envoie dans ce
  canal ; l'en-tête a l'avatar, le nom et « en ligne » ou « hors ligne »
  (`channelOnline`, rien pour un service ni avant que la présence soit
  connue), jamais d'appareil. Une notification ouvre la conversation de son canal
  (`EXTRA_CHANNEL`, ramené à `user:<id>` par `conversationOf`).
  Zone d'envoi (`ui/Composer`, note 0080) : un grand champ arrondi, le
  trombone dedans à gauche, le bouton d'envoi seulement
  quand il y a quelque chose à envoyer. Les pièces choisies attendent
  au-dessus du champ (carrés avec ×, `PendingStrip`, 32 au plus, gardées à
  la rotation) ; texte et pièces partent en un seul `post` (note 0081,
  action `SEND_POST` du service, `FileTransfers.sendPost`). Règles pures
  dans `ui/Attachments.kt`. Le trombone ferme le clavier et ouvre la
  galerie maison (`ui/GallerySheet`, note 0080 ; un second appui la
  ferme) : feuille à la hauteur du dernier clavier (35 % à défaut,
  `SystemState.keyboardHeight`), agrandie à 85 % au défilement (crans
  par `AnchoredDraggable`, retour haptique), « Récents » en trois colonnes
  (MediaStore par pages de 60, `files/MediaLibrary`, remplaçable par
  `LocalMediaLibrary`), case « appareil photo » (photo rangée dans
  `Pictures/OldTown`), barre « Photos » (sélecteur du système) et
  « Documents », ✓ qui rouvre le clavier. Une case cochée est une pièce en
  attente : la galerie et la bande partagent le même état. Accès partiel
  d'Android 14 : une case « + » pour en choisir d'autres ; refusé : un
  bouton qui redemande, puis ouvre les réglages. Règles pures dans
  `ui/Gallery.kt`. Retour haptique par le vibreur (`ui/Haptics`,
  `VibrationEffect.createPredefined`, permission `VIBRATE`), pas par
  `LocalHapticFeedback`, que coupe le réglage « Vibration au toucher » :
  un clic à l'ouverture et à la fermeture de la galerie (trombone, ✓,
  glisser vers le bas) et sur une case, un tic à chaque cran. Vignettes à l'envoi (`files/Thumbs`) pour les
  quatre premiers fichiers visuels (photo par `ImageDecoder`, image d'une
  vidéo par `MediaMetadataRetriever`, première page d'un PDF par
  `PdfRenderer`) : WebP de 256 px au plus sur le grand côté, qualité puis
  taille réduites jusqu'à tenir dans les 6 Kio que vérifie le cœur, sinon
  pas de vignette ; durée de chaque vidéo. Règles pures dans
  `files/ThumbRules.kt`. Bulles d'un envoi (`ui/PostBubble`, `post-v1`
  annoncé) : photos et vidéos en mosaïque de 1 à 4 puis « +N » (vignette
  reçue, sinon celle du fichier enregistré), vidéo avec « lecture » et
  durée, aperçu de la première page d'un PDF, documents avec pictogramme,
  nom et taille ; appui sur une photo : visionneuse plein écran
  (`ui/PhotoViewer`, plus bas), sur une vidéo ou un document enregistré : l'appli du
  système, sinon le téléchargement. Chaque fichier d'un `post` se
  télécharge à part (`download_blob`, transfert `msgId/blobId`) ; « Tout
  télécharger » dès deux fichiers à télécharger. Un fichier n'a qu'un
  transfert à la fois (`files/TransferClaims`, réclamé avant le départ ;
  les suivants d'un « Tout télécharger » attendent, déjà montrés en cours) :
  bouton, vignette et « Tout télécharger » sont inactifs pendant ce temps
  (`canDownload`, `downloadAllEnabled`). Mes propres photos montrent
  l'original (`saved_uri` d'un envoi = l'URI choisie, rangée par `ot-ffi`)
  tant qu'il est lisible, la vignette reçue sinon ; la mosaïque charge
  768 px. Règles pures dans
  `ui/PostRules.kt`. Vignettes d'aperçu par
  `ContentResolver.loadThumbnail`, remplaçables dans les captures
  (`LocalThumbnails`). Règles pures dans `ui/Conversations.kt`
  (`channelOf`, `conversationOf`, `inChannel`, `deviceKind`, `avatarColor`, `initial`,
  `shareTargets`, et pour l'accueil `band`, `personRows`, `unread` par
  canal avec `openedKey`, `countLabel`, `lastLine`, `listDate`), testées
  sous JVM avec les mêmes cas que `people.spec.ts` : une règle qui change
  change des deux côtés. La catégorie d'un appareil est celle qu'il
  déclare dans l'annuaire (note 0068), jamais devinée au nom.
- **Sélection** (notes 0099, 0100, `ui/Selection.kt`) : un appui long sur une
  bulle (`onLongPress`, posé une fois, vaut pour ses tuiles, documents,
  citation et boutons) coche le message ; ensuite `SelectableLine` couvre la
  ligne et tout appui coche ou décoche, sans rien ouvrir. Un message en
  attente ne se coche pas ; une bulle d'envoi en cours garde ses boutons.
  `SelectionBar` remplace l'en-tête ; Retour, croix et geste latéral quittent
  le mode avant l'écran. Transférer est grisé si un fichier n'est ni lisible
  ni téléchargeable (lisibilité lue hors composition). Règles pures :
  `SelectionTest`, mêmes cas que l'extension ; gestes : `SelectionFlowTest`.
- **Répondre** (`ui/Reply.kt`) : l'état vit dans `ConversationScreen`
  (`QuoteSaver`), `Composer` montre `ReplyBar` et envoie la citation par
  `RelayHub.send` ou `sendPost` (`EXTRA_REPLY`, `Transfer.reply` pour la
  reprise). Elle quitte le champ à l'envoi, y revient avec le texte si
  l'envoi est refusé, et tombe si l'original est supprimé (`liveQuote`).
  `QuoteBlock` en tête de bulle lit l'original dans la conversation, sinon
  l'extrait, sinon « Message supprimé » ; un appui y défile (`lineOf` :
  envois en cours et libellés de jour comptent comme des lignes) et teinte la
  ligne un instant. Règles pures : `ReplyTest`, mêmes cas que l'extension.
- **Supprimer** : `RelayHub.deleteMessages` tourne dans `OldTownApp.scope`
  (quitter l'écran n'annule rien, l'appelant reçoit l'erreur). « Pour tous »
  attend l'accord du relais, donc le retour du réseau : ne jamais bloquer
  l'interface dessus. Rien n'est retiré avant `Event.Deleted`
  (`RelayHub.applyDeleted` : historique, extraits, notifications,
  téléchargements, accès aux originaux). Un téléchargement dont le `Transfer`
  a disparu s'arrête (`CancellableSink`) et ne revient pas : la progression
  passe par `RelayHub.progress`, jamais par `setTransfer`.
- **Transférer** (`ui/ForwardScreen`, `files/Forwarding`) : personnes puis
  appareils (`forwardTargets`), note facultative. L'action `FORWARD` de
  `RelayService` sert les destinataires l'un après l'autre, du plus ancien
  message au plus récent, puis la note (`forwardPlan`, `runForward`, testés
  avec un faux `ForwardPort`). Un fichier absent est téléchargé une seule
  fois (`fetchOnce`). Un échec, même d'un texte, est un `Transfer` de la
  conversation de destination ; sans `uris`, `retryTransfer` repasse par
  `FORWARD`. `sendPost` tient un verrou par source : `ot-core` range les
  dépôts par URI. L'accès aux originaux est gardé tant que l'envoi est dans
  l'historique ou en cours (`accessToRelease` : 500 au plus, 24 h de grâce
  pour un brouillon), puis rendu au démarrage du service ou à la suppression.
- **Visionneuse** (`ui/PhotoViewer`) : double appui (× 2,5 au point touché,
  puis retour), pincer de 1 à 5, déplacer sans dépasser les bords ; agrandie,
  glisser déplace, ajustée, glisser change de photo. Décodage à 2048 px, puis
  à 4096 px une fois agrandie si l'original est plus grand (recyclé au retour
  à l'ajusté ; `LocalPhotoDecoder` dans les tests). `actions` reçoit
  `MessageActions` : Répondre et Supprimer visent tout l'envoi, Transférer la
  seule photo affichée. Photo et page gardées à la rotation
  (`OpenPhotoSaver`). C'est une fenêtre à part : un message bref s'y montre
  par `overlay`. Règles pures : `ui/Zoom.kt`.
- **Personnes** (étape 10) : `RelayHub` tient l'annuaire vérifié
  (`people`, relu à chaque `DirectoryChanged`), les non-lus (`opened.json`,
  rangé par `ot-ffi`), les alertes de l'annuaire et la racine à publier
  (D51 : adoptée d'office, publiée sur « Publier l'annuaire »). Canal
  `user:<id>` (les anciens `user:<id>/<appareil>` s'y rangent) ; un service n'a
  que sa conversation, sans zone d'envoi. Notifications des autres
  personnes sur leur canal (« Autres personnes »), titre « Bob · bob-phone ».
  « Mes appareils » (`ui/MyDevicesScreen`, ouvert depuis l'en-tête de
  l'accueil) : mes appareils hors CLI (règle `myDevices` de
  `ui/MyDevices.kt`, mêmes cas que l'extension), un seul principal au
  bouton radio, renommer (`renameDevice`), retirer (`removeDevice` :
  nouvelle clé et révocation ; un appareil ne se retire pas lui-même,
  on le retire depuis un autre), ajouter ; pour l'admin, « Ligne de
  commande » et « Appareils inconnus ». Confirmations
  en une phrase, pronom selon la catégorie (`pronoun`). Pas de
  « Joignable » (note 0079) ; la catégorie se corrige dans « Renommer »
  (note 0093, `deviceEdit`, `saveEdit` : seulement ce qui change). Réglages (`ui/SettingsScreen`, sections par
  `settingsSections`) : pour tous, téléphone (notifications, batterie),
  services, apparence (« Système », « Nuit », « Parchemin »,
  `AppearanceStore`, préférence locale), historique ; l'admin a en plus
  connexion (URL du relais), cet appareil (avec « Oublier cet
  appareil », effacement sur place), annuaire (`DirectorySettings`),
  administration et version ; « Ma photo » en tête, pour tous.
  Photo de profil (note 0082, `profile-v1` annoncé) : sélecteur photo du
  système, décodée à 1024 px sur le petit côté (`files/ProfilePhoto`),
  recadrage carré par glisser et pincer (`ui/PhotoCrop`, règles pures
  `ui/Crop.kt`, mêmes cas que `crop.spec.ts`), WebP 256 px de 32 Kio au
  plus, envoyée par `setProfilePhoto` ; « Retirer » sans confirmation.
  Les photos (`profilePhotos`, `HubState.photos`, mises à jour par
  `Event.Profile` et à chaque lecture de l'annuaire) remplacent la lettre
  de l'avatar d'une personne (`photoOf`, `channelPhoto`) : accueil,
  en-tête de la conversation, feuille de partage. Administration dans
  `ui/admin` (personnes, inviter par lien `https` ou QR code, liens en interrupteurs,
  appareil de service). « Ajouter un appareil » (`ui/AddDeviceScreen`)
  montre un QR code et « Copier le code » (le lien complet), ou scanne
  celui du nouvel appareil, avec l'adresse à y recopier
  (`addressToCopy`). Luminosité au maximum tant qu'un QR code est affiché
  (`pairing/FullBrightness`). Rien n'est demandé à l'entrée : notifications
  puis batterie à l'appui sur « Me prévenir », puis l'installation des mises
  à jour sur une seconde carte (plus bas), photos et vidéos
  par la galerie, caméra au scan.
  L'historique (100 éléments) contient aussi les envois (`outgoing`,
  `pending`), signalés par `Event.Sent` / `Event.Unsent`.
- **Entrer** (`ui/onboarding`, notes 0084, 0092, 0093) : `Welcome.kt` tient
  les écrans (`Step`, une pile gardée à la rotation), `OnboardingRules.kt`
  les règles pures, `Entrance` ce qui touche au téléphone (presse-papiers,
  nom, `join`, `joinInvite`, partage), remplacé par `FakeEntrance` dans les
  tests. Une invitation arrive par le presse-papiers (lu à l'appui sur
  « J'ai reçu une invitation », jamais au démarrage), par un lien
  (`oldtown://invite`, ou `https` sur la page d'invitation) ou par un QR
  code ; celle d'un réseau inconnu du cœur est refusée (`QrKind.Invalid`).
  **Un lien n'entre jamais seul** : il mène à l'écran de
  l'invitation, où l'on touche [Entrer] ; après l'entrée, le presse-papiers
  est vidé s'il contient encore cette invitation. `inviteHost`
  (`build.gradle.kts`) vaut `invite_page_host()` du cœur (`ManifestTest`,
  qui refuse aussi les permissions que Play Protect bloque : SMS, écoute
  des notifications, accessibilité). `openFrom` ignore un intent relancé
  depuis les applis récentes. Pendant l'attente, le lien déjà utilisé ne
  fait rien et un nouveau montre l'invitation (`linkOutcome`) ; [Entrer]
  la prend alors avant d'oublier l'attente (`RelayHub.replaceWait`, qui
  arrête le service, puis revérifie qu'elle dure encore : on n'efface jamais
  un membre) : refusée ou hors ligne, la première invitation reste. Nom et
  catégorie sont devinés (`deviceName`, `deviceCategory`) ; un nom pris est
  réessayé avec « … 2 » à « … 4 » (`withFreeName`), puis demandé. Un code
  nu demande l'adresse, derrière « Coller le code » seulement. Boutons de
  ces écrans : `Parts.kt` (ils s'agrandissent avec le texte) ; dessins :
  `Illustrations.kt`, aux couleurs des tokens.
- **Attendre et écrire** (`ui/onboarding/Waiting.kt`) : tant que
  `HubState.invite` existe, `WaitingScreen` remplace tout l'écran. Le
  premier message est gardé chiffré (`relay/FirstMessage`,
  `FirstMessageBox`, nom `first_message` du `KeystoreSecretStore`, que
  `RelayHub.forget` efface lui-même) : rien ne part avant l'arrivée. À
  `Event.Joined`, `RelayService` relit l'annuaire, écrit la cible
  (`inviter`, jamais le prénom du lien), annonce l'arrivée
  (`Notice.Joined`, notification « … vous a accueilli » si l'appli n'est
  pas visible), puis envoie. Une erreur passagère garde le message, réessayé
  à la connexion et à chaque lecture de l'annuaire ; un refus ou l'absence
  d'`inviter` l'efface et le dit (`FirstMessageLoss`). Arrêt entre l'envoi
  et l'effacement : il part deux fois, accepté. La conversation s'ouvre avec
  ce qui était tapé (`draftAtArrival`) ; accueil en moins de 2 s : l'écran
  d'attente ne paraît pas. `inviteDead` (échange échoué, appareil refusé,
  48 h) montre « Cette invitation ne marche plus. » : l'appareil est oublié
  avant d'en demander une autre. `AddedScreen` suit un appairage. La carte
  « Me prévenir » de `SetupCards` (attente, première conversation après un envoi, appareil
  relié) passe par `LocalNotifyAsk`, fourni par `MainActivity` ; la première
  réponse pose `permissions_asked_v1` et `askedThisRun`, et elle ne revient
  plus. Suit alors, aux mêmes endroits, la carte des mises à jour
  (`LocalUpdatesAsk`, `updates_to_ask_v1`), en release seulement et si
  l'installation n'est pas déjà permise (`asksForUpdates`) : [Autoriser]
  ouvre le réglage d'Android, et elle reste jusqu'à l'accord ou « Plus
  tard ». Sans accord, la première mise à jour le demande.
- **Fichiers** (étape 5, notes 0027 et 0028) : envoi par le menu *Partager*
  ou le trombone d'une conversation (galerie maison, sélecteurs du
  système) ;
  les transferts tournent dans `RelayService` (actions `SEND_POST`,
  `DOWNLOAD`), qui garde l'accès aux URI
  partagées et survit aux écrans ; `files/` : `UriSource` (lecture à un
  décalage par un `ContentResolver`), `DownloadSink` (MediaStore,
  `Download/OldTown`, `IS_PENDING` jusqu'à la vérification), `FileTransfers`
  (progression, notification « Transferts »), règles pures `FileRules`
  (téléchargement d'office sous 20 Mo sur réseau non facturé, par le
  principal seulement ; « expiré » 48 h après l'envoi, sans
  « Télécharger », et sans aperçu dans la mosaïque : `showsPreview`,
  horloge et « Expiré »).
- **Mises à jour** (note 0090, dossier `update/`) : la release
  (`dev.oldtown.android`, jamais la debug) annonce `update-v1` et
  `android-<versionCode>` (`updateFeatures`). Une offre reçue
  (`Event.UpdateOffered`, `update_state`) plus récente que l'appli installée
  (`offerToShow`) donne une bannière sur l'accueil de chaque appareil
  (`ui/UpdateBanner`, textes `UpdateTexts`, hors `userError`, « Détails »
  pour l'admin seulement, × qui revient au lancement) et, si l'appli n'est
  pas au premier plan, une notification « Mises à jour » (canal sans
  pastille, une seule par `versionCode`, `shouldNotifyUpdate`, sur chaque
  appareil Android, pas seulement le principal) dont l'appui ouvre l'appli
  et lance la mise à jour (`EXTRA_START_UPDATE`). « Mettre à jour » passe
  par `MainActivity.startUpdate` : sans « Installer des applis
  inconnues », l'appli ouvre ce réglage et reprend au retour s'il est
  accordé (`updateStart`) ; sinon elle lance l'action `INSTALL_UPDATE` du
  service : `Updater` télécharge
  `apkUrl(version)` (release GitHub, URL fixée par l'appli) dans
  `noBackupFilesDir/update/` (200 Mo au plus, SHA-256 au fil de l'eau),
  `verdict` vérifie SHA-256 approuvé, paquet, `versionCode` approuvé et
  supérieur, un seul signataire égal à celui de l'appli installée, puis
  une session `PackageInstaller` (`USER_ACTION_NOT_REQUIRED`) où le
  fichier est copié avec un second SHA-256 (session abandonnée s'il
  diffère) ; `InstallReceiver` passe à `Updating.Confirm` (non `busy`,
  bannière « La mise à jour attend votre accord. » [Continuer]) et ouvre
  la confirmation d'Android si l'appli est visible (notification sinon).
  Juste avant de valider la session, `Updating.Closing` (« OldTown se ferme
  pour se mettre à jour. ») : Android arrête le processus et ne rouvre pas
  l'appli. `STATUS_SUCCESS` arrive donc au **nouveau** processus, qui
  revient à `Idle` (`RelayHub.updateInstalled`) et n'affiche rien.
  `BootReceiver` relance le service sur `MY_PACKAGE_REPLACED`, qui efface
  `update/`, retire les notifications de mise à jour et, si l'appli était
  à l'écran (`reopenAfterUpdate`, rangé avant l'arrêt), montre « OldTown
  est à jour. » pour la rouvrir d'un appui. Admin :
  Administration → « Mises à jour » (`ui/admin/UpdatesScreen`) lit
  `releases/latest/download/SHA256SUMS` (`latestFromSums`), « Vérifier et
  proposer » (même `verdict`, sans « plus récente »), `offerUpdate`, suivi
  des téléphones et tablettes (`trackedDevices`, `deviceStatus`) et
  « Proposer à nouveau ». Règles pures dans `update/UpdateRules.kt`
  (`UpdateRulesTest`) ; `versionCode` suit `M*10000 + m*100 + p`
  (`buildConfigFollowsTheScheme`). Jamais de chemin, d'URL ni d'empreinte
  dans `Log`.
- **Erreurs** (lot J) : règle pure `userError` dans `ui/UserError.kt`,
  copie de `src/shared/user-error.ts` de l'extension, testée sur les mêmes
  cas (`apps/shared/user-error-cases.json`, `UserErrorTest`). La sorte d'une
  `OtException` se lit par `e.kind`. Composants dans
  `ui/components/Errors.kt` : `ErrorBanner`, `ErrorState`, `BriefHost`
  (4 s), `ErrorDetails` pour l'admin. Toute erreur s'efface, admin
  compris : `ErrorState` et `ErrorBanner` exigent un `onDismiss` et
  montrent un « × » quand l'erreur n'a ni « Annuler » ni « OK »
  (`closesItself`) ; une brève d'erreur en a un aussi, pas une
  confirmation (`say`) ; une bannière fermée (connexion, notifications,
  batterie) revient à la prochaine panne ou au prochain lancement
  (`SystemState.dismissed`). Un non-admin ne voit jamais
  `e.message` : il ne va que dans le `detail` d'une `Failure` (sorte et
  texte), montré à l'admin sous « Détails ». Pas d'erreur globale :
  `RelayHub` porte la sorte sur la connexion (`AuthFailed`, `StartFailed`,
  `offlineSince`), les transferts (`Transfer.error`), l'appairage
  (`pairingFailure`), les messages perdus (`lostItems`, `Event.Rejected`)
  et les erreurs d'enregistrement (`storageError`, admin). Bannière de
  connexion (`ui/ConnectionBanner`, accueil et conversation) après
  2 minutes de coupure (`isLongOutage`), ou aussitôt pour un refus ;
  « Le réinstaller » demande une confirmation dans la bannière puis oublie
  l'appareil (`RelayHub.forget`). Un transfert en échec reste sur sa bulle
  (pas de carte dans l'accueil) : coupure réessayée seule trois fois
  (`afterFailure`), puis « Réessayer » et « Annuler »
  (`retryTransfer`, `cancelTransfer`), aussi en actions de la
  notification ; un téléchargement d'office raté ne notifie pas, la bulle
  garde « Télécharger ». Bannières notifications et batterie sur le
  principal seulement, sauf la session où l'on a répondu à la carte « Me prévenir ».
  Alertes de l'annuaire, messages perdus et erreurs d'enregistrement de
  l'admin : dans Réglages, avec une pastille sur « Réglages ». Appareil
  d'une personne qui rejoint : admin seulement.
- **UI** : thème « nuit » (sombre) et « parchemin » (clair) de la charte
  (`ui/theme`) : `Color.kt` et `Theme.kt` lisent `Tokens.kt`, les
  ressources XML lisent `res/values*/tokens.xml`, tous deux générés par
  `tools/design-tokens/gen.mjs` depuis `design/tokens.json` (jamais modifiés à
  la main, aucune couleur en dur dans un écran hors QR). Signe et logotype :
  `ui/components/Brand.kt` (`Mark`, `Logo`) et les icônes de `res/drawable`,
  tracés recopiés de `branding/` et vérifiés par `BrandTest`. Composants
  maison dans `ui/components` (pas de Material Icons : icônes au trait
  d'après Lucide), textes en français. Navigation par une pile d'écrans
  dans `MainActivity`, gardée à la rotation : un nouvel écran s'ajoute à
  `screenToStrings` et `screenFromStrings`.
- **Tests** : unitaires JVM dans `app/src/test` (logique pure : actions,
  partage, règles des fichiers, conversations) ; instrumentés dans `app/src/androidTest`
  (Keystore, service, feuille de partage, écriture MediaStore). Ce qui
  touche au protocole se teste en Rust. Les tests instrumentés tournent avec
  les vraies données de l'appli : un test qui oublie ou remplace l'appareil
  commence par `assumeNoRealDevice` (sauté sur un téléphone appairé), et son
  `@After` n'efface rien si le test a été sauté.
- **Captures** (Roborazzi sur Robolectric, sous JVM) : `screens/ScreensCaptureTest`
  rend les écrans avec les données fictives de `screens/Sample` (Alice, Bob),
  en nuit et en parchemin ; `OnboardingScreensCaptureTest` ceux de l'entrée et de l'attente,
  `InviteCaptureTest` ceux de l'invitation et des appareils. `./gradlew recordRoborazziDebug --tests
  '*ScreensCaptureTest*'` écrit les PNG dans `app/build/outputs/roborazzi`
  (non versionnés) ; `test` ne fait que les rendre. Un écran ne lance pas
  d'appel réseau dans sa composition : la présence passe par
  `LocalPresence`, la lecture par `onOpened`. Le cœur Rust de l'hôte
  (`target/debug`) est chargé par JNA pour les appels purs (`coreVersion`).
- Nouvelle dépendance : licence compatible, version dans
  `gradle/libs.versions.toml`, justifiée dans le compte rendu. Polices et
  icônes tierces : licence dans `third_party/`.
- CI : `.github/workflows/android.yml`, lint et tests JVM ; l'APK de debug
  vient de la suite complète (`complet.yml`).
- **Pas de commentaires** (note 0072, comme l'extension, note 0066) : le
  pourquoi va dans une note de `docs/decisions/`, le quoi dans les noms et
  les tests, un raccourci dans une issue. `NoCommentsTest` (JVM) échoue sur
  tout commentaire de Kotlin, de `.kts`, de XML, de TOML, de `.properties`
  ou de `.pro` sous `apps/android`, fichiers générés compris.
