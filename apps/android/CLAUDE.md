# apps/android

Appli Android : Kotlin, Jetpack Compose. Le protocole et la crypto restent
en Rust (`crates/ot-ffi`, UniFFI) ; Kotlin affiche, stocke et relaie.

## Valider

```sh
./gradlew lintDebug testDebugUnitTest      # sans NDK
./gradlew testDebugUnitTest --tests '*Nom*'
./gradlew assembleDebug                    # NDK, cargo-ndk, cibles Rust Android
./gradlew recordRoborazziDebug --tests '*ScreensCaptureTest*'
```

La dernière range une image de chaque écran, dans les deux thèmes, sous
`app/build/outputs/roborazzi` : à regarder après tout changement d'écran.
`local.properties` (non versionné) : `sdk.dir`, `cargo.dir`,
`oldtown.abis`, `oldtown.signing.*`.

## Règles

- **Ne jamais désinstaller `dev.oldtown.android` d'un téléphone** : ses clés
  sont dans le Keystore et partiraient avec elle. La variante de debug
  (`dev.oldtown.android.dev`) s'installe à côté.
- **Une seule connexion** : seul `relay/RelayService` crée un `OtClient`.
  Écrans, partage et notifications passent par `relay/RelayHub`.
- Secrets dans `secrets/KeystoreSecretStore` seulement ; rien n'est
  sauvegardé par Android. Jamais de contenu, de clé, de code d'appairage, de
  chemin ni d'URL dans `Log`.
- Le texte d'un message ne passe pas par un `Intent` : son `msg_id`, relu
  dans l'historique. « Ouvrir » seulement pour `http(s)://`, partage
  seulement par `content://`.
- `ManifestTest` refuse les permissions que Play Protect bloque : SMS,
  écoute des notifications, accessibilité.
- **Règles pures à part**, sans Android, testées sous JVM (`FileRules`,
  `PostRules`, `Selection`, `Reply`, `UpdateRules`…). Celles que l'extension
  a aussi portent les mêmes noms et les mêmes cas : une règle qui change
  change des deux côtés. Cas communs : `apps/shared/`.
- Un nouvel écran s'ajoute à `screenToStrings` et `screenFromStrings`
  (`MainActivity`), sinon il se perd à la rotation. Il ne lance pas d'appel
  réseau dans sa composition : présence par `LocalPresence`, lecture par
  `onOpened`.
- **Erreurs** : toujours par `userError` (`ui/UserError.kt`), à partir de
  `e.kind`. L'erreur va sur son objet, sinon en message bref ; elle peut
  toujours se fermer. Un non-admin ne voit jamais `e.message`.
- **Couleurs** : seulement celles de `Tokens.kt` et `tokens.xml`, générés
  par `design/gen.mjs`. Aucune en dur, sauf un QR code. Icônes au trait
  maison (`ui/components`), pas de Material Icons.
- Textes en français. Dépendance : version dans
  `gradle/libs.versions.toml`, licence compatible ; polices et icônes
  tierces dans `third_party/`.
- Aucun commentaire (`NoCommentsTest` : Kotlin, `.kts`, XML, TOML,
  `.properties`, `.pro`).

## Pièges

- **Un lien d'invitation n'entre jamais seul** : il mène à l'écran où l'on
  touche [Entrer]. Le presse-papiers se lit sur un geste, jamais au
  démarrage. `openFrom` ignore un intent relancé depuis les applis récentes.
- Remplacer une invitation en attente : revérifier qu'elle attend encore
  avant d'oublier l'appareil, sinon on efface un membre
  (`RelayHub.replaceWait`).
- « Supprimer pour tous » attend l'accord du relais, donc le réseau : ne
  jamais bloquer l'interface dessus, ne rien retirer avant `Event.Deleted`.
- La progression d'un transfert passe par `RelayHub.progress`, jamais par
  `setTransfer`, qui ferait revenir un téléchargement supprimé.
- `ot-core` range les dépôts par URI : un verrou par source dans `sendPost`,
  un seul transfert à la fois par fichier (`TransferClaims`).
- L'accès aux URI partagées se garde tant que l'envoi est en cours ou dans
  l'historique (`accessToRelease`).
- Mise à jour : Android arrête le processus à la validation de la session.
  `STATUS_SUCCESS` arrive au **nouveau** processus ; ce qui doit survivre se
  range avant. `versionCode` = `M*10000 + m*100 + p`.
- Retour haptique par `ui/Haptics`, pas par `LocalHapticFeedback`, que coupe
  un réglage du téléphone.
- Les tests instrumentés tournent avec les vraies données de l'appli : un
  test qui oublie ou remplace l'appareil commence par `assumeNoRealDevice`,
  et son `@After` n'efface rien s'il a été sauté.
- Liaisons UniFFI et bibliothèques natives sont générées, jamais
  versionnées. Ce qui touche au protocole se teste en Rust.
