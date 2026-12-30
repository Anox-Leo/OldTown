# ot-core

Cœur client réutilisé par la CLI et l'appli Android (via `ot-ffi`, étape 3),
et, sans sa partie réseau, par l'extension Chrome (via `ot-wasm`, étape 4,
note 0023) : identité, connexion au relais, authentification, reconnexion
avec backoff, file d'envoi, dédoublonnage, chiffrement, roster et appairage
(en s'appuyant sur `ot-crypto`).

- **Fonction `net`** (par défaut) : `Client`, `redeem_pairing`, TLS, les
  transferts de fichiers (`transfer.rs`, `http.rs`, client `hyper`), et les
  dépendances tokio, tokio-tungstenite, rustls, hyper. Sans elle, le crate se
  compile en WebAssembly : rien de ce qui reste ne doit dépendre du réseau,
  d'un runtime ou de l'OS. Les types communs vivent dans `types.rs`.
  `Secure` (et `Effect`) est public pour `ot-wasm`, qui refait en TypeScript
  la boucle de `client.rs` (même règles : acquitter après avoir rangé l'état).
- API publique pensée pour UniFFI : un handle `Client` clonable, un flux
  d'`Event`, des types simples. Pas de génériques ni de traits complexes dans
  ce qui est exposé.
- Aucune dépendance à un OS ou à un stockage précis : chaque appli fournit
  un `SecretStore` (octets nommés : fichiers `0600` pour la CLI, Keystore
  pour Android) ; `StoreKeyring` en tire le `Keyring` (`keyring.rs`), au
  format des fichiers de l'étape 2.
- Connexion en `ws://` ou `wss://` (`tls.rs`, rustls avec `ring`, autorités
  de Mozilla, `TlsRoots::with_extra` pour les tests). Tout message reçu, ping
  compris, entretient la session (`idle_timeout`). Le client Rust n'envoie
  pas de trame `ping` (les pings WebSocket du relais suffisent) ; il ignore
  `pong`.
- Appairage : code (`redeem_pairing`, `pair_join`), et QR inversé (note
  0022) : `pair_offer` côté nouvel appareil, `sponsor` côté parrain (trame
  `pair_register`, réponse en schéma `0x04`). Formats texte des QR et
  classement texte/lien dans `uri.rs`.
- Lien d'invitation (note 0092, `uri.rs`) : `InviteUri::link` (`https`, la
  page `INVITE_PAGE`) et `encode` (`oldtown://invite`), même requête ;
  `find` le cherche dans un message entier. Les prénoms ne sont pas signés
  (`is_shown_name` : affichage seulement) ; `Event::Joined.inviter` vient
  de l'annuaire vérifié. Cas partagés avec la page :
  `apps/shared/invite-links.json`.
- Réseaux connus (`uri.rs`) : `KNOWN_NETWORKS`, ancres acceptées par
  l'appli, l'extension et la page (`apps/shared/known-networks.json`) ;
  vide, toutes. Le cœur et la CLI ne filtrent pas : c'est aux ponts
  (`ot-ffi`, `ot-wasm`) de le faire avec `is_known_network`.
- Livraison au moins une fois : un message n'est acquitté qu'après avoir été
  remis à l'appli (ou rejeté définitivement, ou mis en quarantaine dans le
  `Keyring`), et `Dedup` écarte les doublons.
- Chiffrement dans `secure.rs` (sceller, ouvrir, roster, quarantaine,
  appairage, rotation), règles du roster dans `roster.rs`, stockage par le
  trait `Keyring` (`keyring.rs`, `MemoryKeyring` pour les tests). Le format
  vient de `ot-crypto` ; aucune primitive crypto n'est appelée directement ici.
- Aucun envoi en clair : `Client::send` chiffre toujours et refuse sans
  groupe ; `send_envelope` n'envoie que ce que `Client::seal` a chiffré
  (pour connaître le `msg_id` avant l'envoi, note 0033), ou les enveloppes
  construites par les tests.
- Fichiers (étape 5, note 0026) : `files.rs` (sans réseau) range les offres
  reçues (`files.json`) et les dépôts en cours (`uploads.json`) dans le
  `Keyring`, clés comprises, et signe les requêtes HTTP ; `Secure` traite le
  corps `file` (offre rangée **avant** l'acquittement, puis `Event::File`
  sans clé). Une offre téléchargée reste, marquée `retrieved` et absente de
  `files()`, pour un nouveau téléchargement tant que le relais garde le
  fichier (`OT_BLOB_KEEP`). Une autre personne ne remplace jamais l'offre d'un
  blob qui ne vient pas d'elle (`add_offer`) : tout son message est rejeté ;
  mon offre, elle, remplace toujours la sienne. Toute écriture de cet état passe par la tâche du client
  (`Command::WithSecure`) : jamais d'accès concurrent. `transfer.rs` fait les
  transferts en parallèle (4), réessaie tant que le transfert progresse, et
  lit et écrit par `ChunkSource` et `ChunkSink`, fournis par l'appli et
  appelés hors du runtime (`spawn_blocking`). Un retrait n'est finalisé
  (`ChunkSink::finish`) qu'après la vérification du SHA-256.
- Annuaire (étape 10) : `directory.rs` (sans réseau) vérifie tout jusqu'à
  l'ancre (certificat racine, journal de l'admin, empreintes `certs`,
  certificats, journaux des personnes, profils filtrés sur le roster
  vérifié) et ne croit jamais le relais ; l'état vérifié est rangé dans le
  `Keyring` (`directory.json`). Le client le lit à chaque connexion et à
  chaque `directory_changed` (`DirectoryRead` : pages par `next`, tours tant
  qu'un journal a `more`), seulement s'il a une ancre. Les refus sans
  référence du relais (`pair_create`, `directory_get`, `admin_init`) sont
  rendus à la plus ancienne demande en attente (`Pending`) : le relais
  répond dans l'ordre.
- Envois entre personnes (étape 10, `0x05`) : `Secure::recipients` résout
  une personne d'après l'annuaire vérifié seulement (tous ses appareils
  joignables et à jour, le principal en tête, note 0079, plus la copie à mes
  appareils hors CLI) ; les clés viennent des rosters vérifiés, jamais
  des profils. `Client::send_to`/`seal_to` relisent l'annuaire s'il date de
  plus de 60 s (`Command::Fresh`). Un `0x05` d'un expéditeur inconnu va en
  quarantaine, réessayée après chaque lecture. `Origin` dit qui écrit et à
  qui ; `ReceivedOtp::auto_fill` porte la règle O2. Le client déclare ses
  capacités (`device_update`) quand celles de son profil diffèrent de
  `users-v1` plus celles que l'appli dit savoir afficher
  (`ClientConfig::features`, note 0079 : `read-v1`). Un corps nouveau ne
  part qu'aux appareils qui annoncent sa capacité : un client ancien le
  refuserait. « Lu » (`Secure::seal_read`, `Client::send_read`) : entre mes
  appareils `read-v1` seulement, en `0x01` ; reçu, il donne `Event::Read`
  sans entrer dans l'historique.
- Envoi groupé (note 0081, `Client::send_post`) : un texte et 1 à 32
  fichiers. Avant tout dépôt, `Secure::post_thumbs_that_fit` scelle un
  `post` de même taille et retire les vignettes en partant de la dernière
  jusqu'à tenir dans l'enveloppe (sinon refus). Puis les N blobs (reprise
  par source, comme un fichier), puis `Secure::seal_post` : un `post` aux
  appareils `post-v1`, et pour les autres un `text` puis un `file` par
  fichier, mêmes blobs. Reçu : une offre par blob dans `files.json` avant
  l'acquittement, et un seul `Event::Post`.
- Répondre (note 0099) : `Quote` (`msg_id`, `from`, `excerpt`) voyage dans
  un `post`. `Client::seal_reply` puis `send_envelopes` pour un texte,
  `OutgoingPost::reply` pour un envoi groupé : la citation ne part qu'aux
  appareils `reply-v1`, les autres reçoivent le même message sans elle. Vers
  une personne, aucune enveloppe ne part à mes seuls appareils : ils n'y
  liraient pas à qui elle s'adresse. Si le tri en laissait une, tous
  reçoivent le message sans citation (`Secure::split_by`). La
  première enveloppe est celle des appareils à jour, son `msg_id` va dans
  l'historique. Reçu, un `post` sans fichier donne un `Event::Message`
  avec `reply`.
- Supprimer (note 0100, `Client::send_delete`) : `delete` ne part qu'aux
  appareils `delete-v1`. Sans personne, mes appareils (`0x01`, hors CLI) ;
  avec une personne, les siens et les miens (`0x05`), `Outdated` si aucun
  des siens ne l'annonce. L'autorité vient de l'expéditeur vérifié, jamais
  du corps (`Origin::may_delete`) : mes appareils suppriment tout, une
  autre personne ce qu'elle a envoyé. Le cœur retire les offres de
  `files.json` et les messages encore en quarantaine, puis émet
  `Event::Deleted` ; l'appli applique la même règle à son historique
  (`their_devices` : les appareils de cette autre personne). Un message en
  quarantaine d'un appareil encore inconnu garde qui l'a supprimé
  (`Quarantined::deleted_by`) et tombe à sa sortie si c'était son auteur.
  L'annuaire est
  relu avant l'envoi, sinon mes appareils sont inconnus au démarrage.
- Photo de profil (note 0082, `secure/profile.rs`, `profiles.rs`) : rangée
  dans `profiles.json` (`mine`, sans identifiant de personne, et `people`),
  la plus récente seulement (`updated_at`). `Client::set_profile` scelle
  vers mes appareils `profile-v1` (`0x01`) et un `0x05` par personne liée ;
  reçue, elle donne `Event::Profile` (`user: None` : ma personne), jamais
  d'un service. Après chaque lecture de l'annuaire (`apply_directory`), mon
  principal la renvoie aux appareils `profile-v1` absents de `sent`, et les
  personnes sorties de l'annuaire sont oubliées.
- Mises à jour Android (note 0090, `secure/update.rs`, `updates.rs`) :
  `Client::offer_update` (admin seulement) scelle `update {version,
  sha256}` en un `0x05` par personne liée, vers ses appareils qui
  annoncent `update-v1` et un `android-<code>` inférieur, jamais à mes
  appareils ni à un service ; la proposition est rangée dans `update.json`
  (`proposed`, `sent`) et renvoyée après chaque lecture de l'annuaire aux
  appareils nouvellement éligibles. Reçue : seulement d'un appareil de la
  personne de l'ancre, plus haute que la dernière connue et de moins de
  30 jours (`MAX_OFFER_AGE`), puis `Event::UpdateOffered`.
- Renommer un appareil (note 0083, `Client::rename_device`) : le relais
  d'abord (`device_update {name}` : forme, unicité, droits), puis, pour un
  appareil de mon groupe, une nouvelle version du roster (même époque,
  `Secure::rename_member`) diffusée au groupe et publiée au journal ; pour
  un appareil de service (admin), une entrée du journal du service
  (`next_service_entry` avec le membre renommé). Le nom affiché vient
  toujours du roster vérifié.
- Invitation et administration (étape 10) : l'état vit dans le `Keyring`
  (`invites.json` côté admin, `pending_invite.json` côté invité, avec le
  secret `S`) ; une demande d'invitation est vérifiée et rangée avant
  l'acquittement, la suite (certificat gardé, `user_certify`, entrée qui
  l'engage, bienvenue) est menée en tâche de fond par le client
  (`Flow`, `people.rs`) et reprend après une coupure. L'invité ne crée son
  groupe qu'une fois son certificat confirmé par l'annuaire (tête
  `admin_head` atteinte). Une seule voie publie mon journal :
  `Secure::next_entry(Publish)` (roster local plus récent, certificat engagé
  ou retiré), sous un verrou, en relisant sur `conflict` ; seul un membre du
  roster publié (ou le `genesis`, entrée 1) signe, et mon groupe adopte la
  version publiée. Le relais ne prévient pas la session qui change quelque
  chose : le client relit l'annuaire lui-même. Les trames d'administration
  passent par `Client::call` (réponse ou refus, `Pending::Call`), coupées par
  une perte de connexion, jamais rejouées.
- Services (étape 10, § 6.1 et 6.2) : `secure/service.rs` (sans réseau) et
  `services.rs`. L'admin ajoute un appareil de service par son QR inversé
  (`Client::add_service_device`) : `service_create` ou `service_device`,
  certificat engagé par son journal, entrée du journal du service signée par
  un appareil de l'admin, puis `service_welcome` en `0x04` sous le secret du
  QR ; chaque étape se reprend avec le même QR. L'appareil de service range
  la bienvenue en mémoire et ne se dit rangé (`Event::Joined`) qu'une fois
  l'annuaire lu jusqu'à `admin_head`, son certificat et son roster confirmés
  et la signature vérifiée par la clé de l'expéditeur dans le roster de
  l'admin. Après le retrait d'un appareil de l'admin, le client republie le
  journal de chaque service (`Flow::Republish`, D47).
- Erreurs : chaque `ClientError` a une sorte stable (`kind()`, `ErrorKind`
  en `snake_case`, `error_kind.rs`), que les clients passent à leur règle
  `userError` ; le texte (`Display`) reste le détail technique de l'admin.
  Les codes du relais (WebSocket et HTTP) ont leur sorte une seule fois ici
  (`ErrorKind::from_code`, `from_http`). Un cas nouveau prend une variante
  de `ClientError` (ou une sorte existante), jamais un texte à analyser.
- Jamais de contenu, de clé ni de jeton dans les logs `tracing`.
- Tests : unitaires dans le crate ; les scénarios avec un vrai relais vivent
  dans `crates/ot-server/tests/` (relais en processus).
