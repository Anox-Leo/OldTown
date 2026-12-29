# ot-wasm

`ot-core` sans réseau (fonction `net` désactivée) et `ot-proto`, compilés en
WebAssembly pour l'extension Chrome (note 0023). Exposé par `wasm-bindgen` :
`Vault` (coffre en mémoire, `SecretStore` du cœur, avec relevé des
changements, signature des requêtes HTTP `signHttp`, `pendingInvite` :
hôte et date de l'invitation en attente), `Core`
(`ot_core::Secure` : sceller, ouvrir, roster, quarantaine, appairage,
rotation ; fichiers : `upload`, `startUpload`, `sealChunk`, `sealFile`,
`openChunk`, `checkFile`…, `startUpload` vers une personne avec `toUser` ;
étape 10 : annuaire, envoi `0x05`, journal, invitation, et pour l'admin
`adminInitStart`/`adminRoot`/`adoptAdminRoot`, `certifiedBy`/`recertify`,
`servicesToRepublish`/`nextServiceEntry`/`serviceEntryPublished` ; lu
partout, note 0079 : `sealRead`, événement `read`, capacités passées à
`declarationFrame` ; renommer, note 0083 : `renameMember`,
`serviceRenameEntry` ; envoi groupé, note 0081 : `postThumbsThatFit`,
`sealPost` depuis les dépôts en cours, événement `post` ; `keepSent` :
garde la clé d'un fichier envoyé, comme celle d'un fichier reçu ; photo de profil,
note 0082 : `sealProfile`, `profilePhotos`, événement `profile` ; répondre et supprimer, notes 0099 et 0100 :
`sealReply`, `reply` dans `sealPost` et `postThumbsThatFit`, `sealDelete`,
`forgetMessages` pour les fichiers de mes propres suppressions, événement
`deleted`, dont l'historique applique lui-même la règle d'autorité), `Hasher`
(SHA-256 en flux), `fileGeometry`, `decodeFrame`, `parseJoin`,
`parseInvite` (dans un message entier ; `known` : réseau connu), `inviteLink`, `qrCode`, `decodeQr` (`qr_decode.rs`, `rqrr` : une image en
niveaux de gris, `None` si aucun QR code n'est lisible).

- Les déroulés en plusieurs trames (publication, `admin_init`) gardent
  leur objet signé en mémoire jusqu'à la réponse du relais : perdu à
  l'arrêt du service worker, il se refait à la lecture suivante (un
  certificat racine déjà publié est adopté).

- Aucune clé ne sort d'ici, sauf par `Vault::take_changes` pour être
  chiffrée et rangée aussitôt par le service worker.
- Entrées et sorties complexes en JSON (enveloppes, événements, groupe) ;
  erreurs en `Error` JavaScript au message lisible, sans secret, avec une
  propriété `kind` (sorte d'`ot_core::ErrorKind`, `failure.rs`).
  `relayErrorKind(code)` donne la sorte d'un code du relais, `errorKinds()`
  la liste des sortes.
- Appairages en attente rangés dans le coffre (`pending_offer.json`,
  `pending_join.json`) et repris à l'ouverture : le service worker peut être
  arrêté à tout moment. Effacés dès que le groupe est adopté.
- Seule crate qui active `getrandom/wasm_js` et `time/wasm-bindgen`.
- Build : `cargo build -p ot-wasm --target wasm32-unknown-unknown --profile
  wasm`, puis `wasm-bindgen` (fait par `npm run wasm` dans
  `apps/extension`). Les tests Rust (`cargo test -p ot-wasm`) tournent en
  natif ; ceux du WebAssembly lui-même sont dans `apps/extension/test/`.
