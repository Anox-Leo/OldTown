# ot-wasm

`ot-core` sans réseau et `ot-proto`, compilés en WebAssembly pour
l'extension : `Vault` (coffre en mémoire), `Core` (`ot_core::Secure`) et des
fonctions pures (trames, liens, QR codes, SHA-256).

- **Aucune clé ne sort d'ici**, sauf par `Vault::take_changes`, pour être
  chiffrée et rangée aussitôt par le service worker.
- Le service worker peut être arrêté à tout moment : ce qui attend une
  réponse se range dans le coffre et reprend à l'ouverture, ou se refait à
  la lecture suivante.
- Entrées et sorties complexes en JSON. Erreurs en `Error` JavaScript, au
  message sans secret, avec une propriété `kind` (`ot_core::ErrorKind`).
- Seul crate qui active `getrandom/wasm_js` et `time/wasm-bindgen`.
- `cargo test -p ot-wasm` tourne en natif ; le WebAssembly lui-même se
  construit par `npm run wasm` et se teste dans `apps/extension/test/`.
