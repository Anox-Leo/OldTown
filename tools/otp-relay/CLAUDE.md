# otp-relay

Démon Python qui surveille une boîte IMAP et publie les codes à usage unique
sur un socket Unix. Seul `ot otp-bridge` (`crates/ot-cli/src/otp.rs`) en
dépend.

- Python ≥ 3.14, **bibliothèque standard seule**.
- `PROTOCOL.md` est le contrat avec le pont. Un changement incompatible
  augmente `PROTOCOL_VERSION` (`otp_relay/__init__.py`) et `PROTOCOL`
  (`otp.rs`), avec une note de décision.
- Jamais de code en clair dans le journal, sauf `log.show_codes = true`.
- `sender_verified` ne vient que de l'en-tête `Authentication-Results` de
  `mx.google.com` : ne faire confiance à aucun autre sans rendre son
  émetteur réglable.
- Aucun commentaire ni docstring, sauf dans `contrib/config.example.toml`,
  copié chez l'utilisateur.

Valider : `python3 -m unittest discover -s tests -t .`
