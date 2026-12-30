# ot-peer

Le correspondant des tests : un appareil OldTown sans interface, qui tient
le rôle du téléphone face à l'extension et à `ot`. Jamais publié ni livré.

- `lib.rs` : `Peer`, utilisé par les tests d'`ot-cli`. `main.rs` : les mêmes
  actions en commandes, lancées par les tests de l'extension
  (`apps/extension/test/processes.ts`).
- Les réponses sont une valeur ou du JSON par ligne : ni aide, ni mise en
  forme, ni message soigné. Une action s'ajoute quand un test en a besoin,
  et part avec lui.
- Clés rangées en clair dans le dossier donné : jamais avec un vrai relais.
