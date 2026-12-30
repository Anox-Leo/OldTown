# ot-ffi

Pont UniFFI (mode macros, sans UDL) entre `ot-core` et l'appli Android
(note 0022). Expose : `OtClient` (connexion, envoi, groupe, appairage,
`reconnect_now`), des fonctions sans connexion (`join`, `device_state`,
`group_snapshot`, `history`, `set_server_url`, `forget_device`,
`classify_qr`, `qr_code`, `set_file_uri`) et les traits étrangers
`SecretStore`, `FileSource`, `FileSink` et `TransferListener`, implémentés en
Kotlin. Fichiers (étape 5) : `OtClient::send_file`, `download`,
`cancel_upload` ; un fichier reçu est un élément d'historique de type `File`
(`Received::file`, son URI une fois enregistré). Envois (note 0033) :
`send_text` et `send_file` rangent l'élément (`outgoing`, `pending` jusqu'à
l'accusé) et le signalent par `Event::Sent` (`Event::Unsent` s'il échoue) ;
chaque élément porte ses destinataires (`to`, vide : tous). Un code à usage
unique (note 0045) devient un élément `Text` dont le corps est le code seul.

Étape 10 : `people` (annuaire vérifié : catégorie déclarée `kind` des
appareils, `muted` des services), `refresh_directory`, envois à une
personne (`send_text_to_user`, `send_file_to_user`, l'élément porte
`to_user` et `to_device`), `admin_root(create)` (D51 : adopte une racine
publiée, ne la crée que si `create`), administration, invitation
(`join_invite`, `pending_invite`, `is_pending_invite`, `invite_page_host` ;
une invitation en attente n'est remplacée qu'une fois la suivante acceptée ;
`classify_qr` et `join_invite` refusent un réseau hors de `KNOWN_NETWORKS`), non-lus (`opened`, `mark_opened`).
Lu partout (note 0079) : `OtClient::start` reçoit les capacités que
l'appli sait afficher (`read-v1`…) ; `mark_read` range l'ouverture et, si
elle avance, prévient mes autres appareils ; un « lu » reçu met à jour
`opened.json` puis donne `Event::Read`. Renommer : `rename_device` (note 0083). Catégorie choisie à l'appairage
(note 0084) : `join` et `join_invite` la rangent dans `device.json`
(`phone`, `tablet`, `laptop`, `desktop`), le client la déclare ensuite ;
sans elle, `phone`. Envoi groupé (note 0081) : `send_post` (sources et
`PostAttachment` dans le même ordre) ; un `post` reçu ou envoyé est un
seul élément d'historique, ses fichiers dans `files` (vignette, durée),
téléchargés un par un par `download_blob` ; pour un envoi, `saved_uri`
de chaque fichier est son `source_id` (l'original sur l'appareil). Photo de profil (note 0082) :
`OtClient::set_profile_photo`, `profile_photos(store)` sans client
(photos retirées absentes), `Event::Profile` (`user_id` nul : la mienne).
Répondre et supprimer (notes 0099, 0100) : `send_reply`, `send_post(reply)`
et `Received.reply` ; `delete_messages` sans personne efface ici puis
prévient mes appareils sans attendre le relais (échec journalisé), avec une personne n'efface
qu'une fois l'envoi accepté. `Local::delete_history` applique la règle
d'autorité et vide l'extrait des réponses qui citaient un message retiré ;
une autre personne ne vide que les citations de ses propres messages.
`Local::push_history` ignore, sans événement, un élément qui reprend le
`msg_id` d'un autre expéditeur : le relais oublie un identifiant une fois le
message livré, et l'autre pourrait sinon effacer mon envoi.
`Event::Deleted` ne porte que des messages qui ne sont plus dans
l'historique.
Mises à jour Android (note 0090) : `OtClient::offer_update`,
`update_state(store)` sans client (`received`, `proposed`),
`Event::UpdateOffered` ; `AdminDeviceItem` porte `app_build` et
`updatable`.

- Erreurs (`OtError`) : plates, une variante par sorte d'`ot_core::ErrorKind`
  (`OtException.NameTaken`…), dont le message est le texte technique ; la
  sorte se lit par la variante (`kind()` en Rust). L'`ErrorKind` exposé
  sert aux événements qui en portent une (`AuthFailed`, `JoinFailed`).
- Types exposés simples (`types.rs`) : chaînes, entiers, enregistrements.
  Jamais de clé (pas même celle d'un fichier) ; seuls `Invitation` et
  `QrKind::Join` portent un code d'appairage, que l'appli affiche.
- État local rangé dans le `SecretStore` (`local.rs`) : `device.json`,
  `device.key` (même format que la CLI), `pending_join.json`, `seen.json`,
  `history.json` (100 derniers, reçus et envoyés, note 0033),
  `opened.json` (dernière ouverture de chaque personne), plus les noms du
  `StoreKeyring`.
- Runtime tokio interne (`RUNTIME`) : toute fonction `async` exportée passe
  par `on_runtime`. Pas de `block_on` dans du code appelé par Kotlin.
- Pas de `[lints] workspace = true` : le code généré par UniFFI contient de
  l'`unsafe`. Le code écrit ici n'en contient pas.
- Les liaisons Kotlin sont générées au build Android par le binaire
  `uniffi-bindgen` (option `bindgen`), depuis la bibliothèque de l'hôte
  (`cargo build -p ot-ffi`) : la bibliothèque Android dépouillée n'a plus
  les métadonnées. Jamais versionnées.
- Tests (`src/tests.rs`) : l'API exportée contre un relais en processus.
