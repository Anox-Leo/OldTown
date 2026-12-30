# ot-ffi

Pont UniFFI (mode macros, sans UDL) entre `ot-core` et l'appli Android.
`OtClient` pour ce qui demande une connexion, des fonctions libres pour le
reste ; `SecretStore`, `FileSource`, `FileSink` et `TransferListener` sont
implémentés en Kotlin.

- Types exposés simples (`types.rs`) : chaînes, entiers, enregistrements.
  **Jamais de clé**, pas même celle d'un fichier ; seuls `Invitation` et
  `QrKind::Join` portent un code d'appairage, que l'appli affiche.
- Toute fonction `async` exportée passe par `on_runtime`. Pas de `block_on`
  dans du code appelé par Kotlin.
- Erreurs (`OtError`) : une variante par sorte d'`ot_core::ErrorKind`, dont
  le message est le texte technique.
- État local dans le `SecretStore` (`local.rs`), chaque élément sous son
  nom ; `device.key` a le même format que celui de la CLI.
- `Local::push_history` ignore un élément qui reprend le `msg_id` d'un autre
  expéditeur : sinon une autre personne effacerait mes envois.
  `Local::delete_history` applique la même règle d'autorité que le cœur.
- `classify_qr` et `join_invite` refusent un réseau hors de
  `KNOWN_NETWORKS`. Une invitation en attente n'est remplacée qu'une fois la
  suivante acceptée.
- Pas de `[lints] workspace = true` : le code généré par UniFFI contient de
  l'`unsafe`. Le code écrit ici n'en contient pas.
- Les liaisons Kotlin se génèrent depuis la bibliothèque de l'hôte
  (`cargo build -p ot-ffi`, binaire `uniffi-bindgen`), car celle d'Android,
  dépouillée, n'a plus les métadonnées. Jamais versionnées.
- Tests (`src/tests.rs`) : l'API exportée contre un relais en processus.
