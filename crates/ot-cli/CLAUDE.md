# ot-cli

Binaire `ot`, réduit à ce que les applis ne font pas : créer le premier
appareil (`init`, `group init`, `pair new`), et tenir un service sur une
machine sans écran (`pair join --qr --service`, `send --to-user`,
`otp-bridge`). **Pas de nouvelle commande** : une fonction pour les
personnes va dans l'appli et l'extension, un besoin de test dans `ot-peer`.

- Mince couche au-dessus d'`ot-core` : pas de logique de protocole ici.
- Les noms des commandes sont tenus : l'appli Android affiche
  `ot pair join --qr --service`, des unités systemd lancent `send` et
  `otp-bridge`.
- `files.rs` : dossier de l'appareil (`--home`, `OT_HOME`, sinon celui de
  l'OS). Tout secret est créé en `0600` et passe par des tampons
  `Zeroizing`.
- `otp-bridge` : `otp.rs` lit et filtre les lignes du socket d'otp-relay
  (contrat `tools/otp-relay/PROTOCOL.md`), `bridge.rs` les envoie. Jamais de
  code ni de ligne du socket dans la sortie. Une personne qui a coupé le
  service, ou sans appareil joignable et à jour, est sautée, et nommée par
  son identifiant.
- Les personnes se résolvent dans l'annuaire vérifié
  (`Client::fresh_directory`), jamais dans la liste du relais ; un nom
  ambigu est refusé.
- `ot` annonce `post-v1` et `reply-v1` : un seul appareil d'une personne qui
  ne les annonce pas en prive tous les autres.
- Une seule session par identité : deux commandes sur le même dossier se
  coupent.
- Tests : `tests/` lance le binaire contre un relais en processus, avec
  `ot-peer` pour les téléphones.
