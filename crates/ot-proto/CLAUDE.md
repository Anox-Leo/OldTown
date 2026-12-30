# ot-proto

Types du protocole partagés par le relais et les clients : trames,
enveloppe, identifiants, codes d'erreur, messages à signer, limites
imposées par le relais.

- **Le format est figé par `tests/golden/`.** Un test golden qui casse
  signale un changement de format. S'il est voulu : mettre à jour le JSON,
  écrire une note de décision, et prévenir que relais et clients se
  déploient ensemble.
- Nouvelle trame : variante de `Frame`, entrée dans `KNOWN_TYPES` et
  `type_name`, fichier golden, test aller-retour.
- `deny_unknown_fields` partout : un champ inconnu est une erreur.
- Identifiants en forme canonique seulement (un texte par ULID).
- Aucune logique réseau, aucune E/S, aucune crypto de contenu. Les objets
  signés de l'annuaire (`SignedBlob`) n'y sont que des octets ; leur format,
  comme celui de `payload.data`, est dans `ot-crypto`.
- `tests/no_comments.rs` est le cliquet « aucun commentaire » de tous les
  crates, des TOML de la racine, de `deploy/` et d'`otp-relay` hors Python.
