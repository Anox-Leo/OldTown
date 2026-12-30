# OldTown — consignes pour les agents

Système maison d'échange de textes, liens, fichiers et codes à usage unique
entre mes appareils (Android, navigateur) et avec les personnes que
j'invite, via un relais auto-hébergé. Le contenu est chiffré de bout en
bout : le relais ne voit jamais le clair.

Réponses et documentation interne en français ; `README.md`, `SECURITY.md`,
identifiants, messages de commit et noms de branches en anglais.

## Où regarder

| Dossier | Contenu |
| --- | --- |
| `crates/` | relais (`ot-server`), protocole (`ot-proto`), crypto (`ot-crypto`), cœur client (`ot-core`) et ses ponts (`ot-ffi`, `ot-wasm`), commande `ot` (`ot-cli`), téléphone des tests (`ot-peer`) |
| `apps/` | `android`, `extension`, `site` (page d'invitation), `shared` (cas de test communs) |
| `design/` | jetons de design et tracés du signe |
| `deploy/`, `tools/` | déploiement du relais ; `check.sh`, `otp-relay` |

Chaque composant a son `CLAUDE.md` : le lire avant d'y toucher. Il ne porte
que des règles, des pièges et des commandes ; ce que fait le code se lit
dans le code.

`docs/` est **local, ignoré par git, jamais publié**. S'il est là :

| Fichier | Quand le lire |
| --- | --- |
| `docs/systeme/` | avant toute tâche : l'état actuel, un fichier par sujet |
| `docs/decisions/` | avant de coder : les notes du sujet touché |
| `docs/decisions-a-prendre.md` | si la tâche touche une question ouverte |
| `docs/chantiers/` | si la tâche fait partie d'un chantier |
| `docs/feuille-de-route.md` | pour situer une tâche |
| `docs/archive/` | pour l'histoire seulement, jamais pour l'état actuel |

`SECURITY.md` (modèle de menace) se lit avant de toucher à l'auth, à la
crypto, au stockage ou au réseau. En cas de contradiction, le code et
`docs/decisions/` font foi, puis `docs/systeme/`. Si une information manque,
la demander plutôt que la deviner.

## Prendre une tâche

1. Lire ce qui précède pour le sujet touché, et vérifier contre le code ce
   qu'on s'apprête à changer.
2. Rester dans le périmètre. Un problème découvert ailleurs se signale dans
   le compte rendu.
3. Écrire les tests avec le code, pas après.
4. Valider. Si le comportement change, mettre à jour `docs/systeme/` ; pour
   un chantier, cocher la tâche et réécrire son paragraphe « État ».
5. Rendre compte : changements et raisons, validation et résultat, décisions
   appliquées par défaut, risques et suivi.

## Règles

- **Dépôt public** : jamais de nom de machine, IP, nom de tailnet, nom de
  domaine personnel, adresse e-mail, chemin personnel ou secret dans les
  fichiers versionnés ni dans les commits. Hôte d'exemple : `relais`. Les
  réglages personnels vont dans `private/` (ignoré par git).
- Jamais de contenu de message, de clé ni de jeton dans les logs.
- `ot-server` ne lit jamais `payload` et ne dépend jamais d'`ot-crypto`.
- Les formats sont figés, par `crates/ot-proto/tests/golden/` et par les
  vecteurs d'`ot-crypto` : un changement est délibéré et accompagné d'une
  note de décision.
- Un seul processus tient la connexion au relais sur chaque appareil.
- Crypto : primitives de RustCrypto uniquement, secrets effacés de la
  mémoire (`zeroize`).
- Pas d'erreur capturée sans être traitée ou remontée ; pas de `unwrap()`
  hors tests : un invariant se dit dans le message d'un `expect`.
- **Pas de commentaires** dans le code : le pourquoi va dans une note de
  décision, le quoi dans les noms et les tests, un raccourci dans une issue.
  Des tests échouent sur tout commentaire. Restent permis : les directives
  (`# shellcheck`, `@ts-expect-error`…), les workflows, les migrations SQL
  (jamais retouchées) et `tools/otp-relay/contrib/config.example.toml`.
- Nouvelle dépendance : justifiée, licence compatible avec `deny.toml`.
- La commande `ot` ne reçoit plus de fonctions : elles vont dans l'appli et
  l'extension.
- Toute action que je dois faire moi-même sur mes machines va dans
  `docs/actions-manuelles.md`, dans l'ordre, avec les commandes exactes ; le
  compte rendu y renvoie.

## Décisions

- Une décision qui engage la suite donne une note
  `docs/decisions/NNNN-titre-court.md` (contexte, décision, conséquences) et
  une ligne dans `docs/decisions/README.md`. Les écarts trouvés en codant et
  les relectures de PR vont dans le chantier.
- **Ne jamais trancher seul une question de `docs/decisions-a-prendre.md`** :
  appliquer la recommandation (★) et le dire dans le compte rendu. Quand je
  tranche, la question devient une note et quitte ce fichier.

## Valider avant de rendre la main

```sh
tools/check.sh          # ce que concernent les fichiers changés depuis origin/main
tools/check.sh rust     # un groupe précis ; --list : ce qui serait lancé
```

C'est ce que lance la CI ; seuls les échecs s'affichent. Pendant le travail,
viser plus court : `cargo test -p <crate>`, ou les commandes du `CLAUDE.md`
du composant. Une commande qui ne passe pas se signale avec sa sortie ;
jamais de test désactivé pour passer.

Chaque PR ne lance que les workflows des dossiers touchés. La suite complète
(`complet.yml`) tourne chaque nuit et avant toute release ; elle ajoute
Firefox ESR, la tenue de la connexion, le paquet Firefox reconstruit, l'APK,
l'image Docker et `cargo deny`. La lancer à la main
(`gh workflow run complet.yml --ref <branche>`) quand la PR touche à la
connexion de l'arrière-plan, au WebAssembly, au NDK ou au `Dockerfile`.

## Git

Commits au format Conventional Commits, en anglais, seulement sur demande.
Jamais de lien vers une conversation Claude dans un commit, une PR ou un
commentaire.
