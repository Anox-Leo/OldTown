# ot-server

Relais : authentifie les appareils, garde les enveloppes et les fichiers
chiffrés dans SQLite et sur disque, les livre et purge. Tient les personnes,
leurs liens, les invitations et le journal de roster de chacune. Commandes :
`ot-server --help`.

## Règles

- Ne dépend que d'`ot-proto`, jamais d'`ot-crypto`. **Ne lit jamais
  `payload`**, pas même `payload.enc`. Certificats et journaux sont des
  octets opaques : les clients vérifient.
- **Logs** : identifiants d'appareil, `seq`, tailles ; jamais de contenu, de
  clé, ni de jeton ou de son hash (`tests/logs.rs`). Aucune IP sur le disque.
- **Migrations jamais modifiées** une fois livrées, pas même un commentaire
  (sqlx vérifie leur somme de contrôle) : en ajouter une.
- SQLite : écritures en `BEGIN IMMEDIATE`, requêtes `sqlx::query` non
  vérifiées à la compilation.
- Le routage (`store::route`) vaut pour les envois comme pour les fichiers :
  un appareil n'atteint que sa personne et les personnes liées. `to: []`
  vise les autres appareils de sa personne.
- Toute décision relit la personne en base : son état change pendant sa
  session, et un appareil révoqué n'envoie plus rien.
- Une personne qui a un appareil joignable a toujours un principal, et un
  seul (`store::ensure_default`).
- Une seule session par appareil ; les transferts HTTP n'y entrent pas.
- Fichiers : un morceau s'écrit sous un nom temporaire, se synchronise, se
  renomme, et n'est noté en base qu'ensuite.
- Toute limite se compte en mémoire (`limits.rs`), IPv6 par /64.
  `X-Forwarded-For` n'est lu que d'un frontal de `OT_TRUSTED_PROXY`.
- Les métriques se servent sur `OT_ADMIN_LISTEN`, jamais sur le port public.
- Aide en attributs clap, jamais en `///`. Une nouvelle option se documente
  dans le README et dans `docs/systeme/`.

## Tests

`tests/` : un fichier par sujet, `e2e*.rs` avec de vrais clients `ot-core`,
helpers dans `tests/common/`. Chaque attente est bornée dans le temps.
`logs.rs` reste seul dans son binaire. Le relais derrière Caddy se vérifie
par `deploy/tests/compose-test.sh`.
