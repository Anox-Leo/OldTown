# ot-core

Cœur client commun à la CLI, à Android (`ot-ffi`) et, sans sa partie réseau,
à l'extension (`ot-wasm`) : identité, connexion, reconnexion, file d'envoi,
chiffrement, roster, appairage, annuaire, fichiers.

## Règles

- **Fonction `net`** (par défaut) : tout ce qui touche au réseau, à tokio ou
  à l'OS. Sans elle, le crate se compile en WebAssembly. `ot-wasm` refait en
  TypeScript la boucle de `client.rs` : une règle qui change là change aussi
  dans l'extension.
- API simple pour UniFFI : un `Client` clonable, un flux d'`Event`, des
  types simples ; ni génériques ni traits complexes. Aucune dépendance à un
  stockage précis : l'appli fournit un `SecretStore`.
- Aucune primitive crypto appelée ici : tout passe par `ot-crypto`. **Aucun
  envoi en clair** : sans groupe, l'envoi est refusé.
- **Acquitter après avoir rangé** : un message n'est acquitté qu'une fois
  remis à l'appli, rejeté définitivement ou mis en quarantaine, son état
  rangé. La livraison est au moins une fois ; `Dedup` écarte les doublons.
- L'état des fichiers ne s'écrit que par la tâche du client
  (`Command::WithSecure`), jamais en parallèle. Un téléchargement n'est
  finalisé qu'après la vérification du SHA-256.
- **Ne jamais croire le relais** : `directory.rs` vérifie tout jusqu'à
  l'ancre. Destinataires, clés et noms viennent des rosters vérifiés, jamais
  des profils. Les prénoms d'un lien d'invitation ne sont pas signés :
  affichage seulement.
- **Un corps nouveau ne part qu'aux appareils qui annoncent sa capacité**
  (`ClientConfig::features`) : un client ancien le refuserait. Prévoir le
  repli.
- L'autorité vient de l'expéditeur vérifié, jamais du corps
  (`Origin::may_delete`). Une autre personne ne remplace jamais l'offre d'un
  fichier qui ne vient pas d'elle.
- `KNOWN_NETWORKS` : le cœur et la CLI ne filtrent pas, c'est aux ponts
  (`ot-ffi`, `ot-wasm`) de le faire avec `is_known_network`.
- Erreurs : un cas nouveau prend une variante de `ClientError` et une sorte
  (`ErrorKind`), jamais un texte à analyser.
- Jamais de contenu, de clé ni de jeton dans les logs `tracing`.

## Pièges

- Le relais répond dans l'ordre : un refus sans référence va à la plus
  ancienne demande en attente (`Pending`).
- Il ne prévient pas la session qui fait un changement : relire l'annuaire
  soi-même. Le relire aussi avant un envoi, sinon mes appareils sont
  inconnus au démarrage.
- Une seule voie publie mon journal : `Secure::next_entry`, sous un verrou,
  en relisant sur `conflict`.
- Une demande d'administration coupée par une perte de connexion n'est
  jamais rejouée ; les étapes d'une invitation ou d'un service doivent
  pouvoir reprendre.

Tests unitaires ici ; scénarios avec un vrai relais dans
`crates/ot-server/tests/` (`e2e_*.rs`). Cas partagés avec les applis et la
page : `apps/shared/`.
