# ot-crypto

Chiffrement de bout en bout : clés, `seal`/`open` des schémas `0x01` à
`0x05`, corps des messages, codes d'appairage et d'invitation, objets signés
de l'annuaire, fichiers par morceaux.

- **Le format est figé par `tests/vectors/`.** Un vecteur qui casse signale
  un changement du format chiffré. S'il est voulu : régénérer
  (`OT_REGENERATE_VECTORS=1 cargo test -p ot-crypto --test vectors`), écrire
  une note de décision, et prévenir que tous les clients se mettent à jour
  ensemble.
- **Chaque clé n'admet que ses corps** (`KeyKind::admits`), au scellement
  comme à l'ouverture. Un corps nouveau y déclare ses schémas et vérifie ses
  bornes dans `Body::from_json`.
- `0x05` : le `msg_id` entre dans l'`info` HKDF de chaque clé enveloppée, et
  l'engagement se vérifie après l'AEAD, pour que tous les destinataires
  lisent le même clair. Ne retirer ni l'un ni l'autre.
- Pas de table JSON dans un objet signé : une clé en double y serait lue en
  silence.
- Fichiers : STREAM en accès direct (`index`, `last`), jamais l'`Encryptor`
  séquentiel, car la reprise et le parallélisme en dépendent. Le nom d'un
  fichier reçu se nettoie avant toute écriture (`sanitize_file_name`).
- Primitives RustCrypto uniquement ; aucune construction maison sans note de
  décision.
- Toute clé secrète vit dans un type qui s'efface et dont le `Debug`
  n'affiche rien. `CryptoError` ne porte jamais de clé ni de contenu.
- Aucune E/S, aucun réseau, aucun async : le crate se compile pour Android
  et en WebAssembly. `ot-server` n'en dépend jamais (vérifié en CI).
