# Security

OldTown encrypts content end to end: the relay only stores and forwards
ciphertext. It is a personal project published as is: the cryptography was
reviewed by its author and by an AI model, not yet by an independent
cryptographer. Use it at your own risk, and keep that in mind before
exposing a relay to the Internet or sending highly sensitive data.

## Reporting a vulnerability

Please use GitHub's private reporting (*Security* tab → *Report a
vulnerability*), not a public issue.

## Threat model

| Who | What they can do |
| --- | --- |
| The network between a device and the relay | Nothing useful: TLS (`wss`, HTTPS), and the content is end-to-end encrypted anyway. A TLS-intercepting proxy sees frames and metadata, never content. |
| The relay, or whoever reads its database | See metadata: device names and public keys, who writes to whom, when, sizes (files to the nearest 1 MiB chunk). Not read, alter, replay under another id, redirect or forge a message (associated data, member signatures). For files: neither name, type nor content; an altered, moved, removed or added chunk is rejected. |
| A malicious relay during pairing | Refuse the pairing, not hijack it: without the one-time secret of the code or QR (128 bits) it can neither read the request nor forge the answer. |
| A relay adding a device of its own | Make it appear in `ot devices` (flagged "outside the group"); it receives nothing readable and its messages are rejected. |
| Anyone who can reach the relay | Open at most 16 unauthenticated connections per IP (256 in total), 10 s each; fail authentication, try pairing tokens (80 bits, 10 minutes, single use) or sign file requests badly 30 times in a row, then once every 10 s, before being refused. |
| A device of my group | Read and write like my other devices, add a device, rotate the group key: a group serves one person. |
| Another person on the same relay | Read and write in their own group; write to the people they are linked to and see their names, profile photos, reachable devices and presence. Not read my group, invite, link or see anyone else: the relay refuses (`forbidden`, `not_allowed`). |
| A service | Write one way to the people it is linked to; anyone can mute it. It has no group key and reads nothing. |
| The admin, who also hosts the relay | See everyone's metadata (who writes to whom, when, sizes), certify people, set links, revoke. Not read what other people write, unless they send it to the admin. Whoever runs a code bridge for someone reads that person's mailbox. |
| A relay showing a false directory | Hide a directory update (a removed device keeps receiving while the relay delivers to it), or deliver a message from a certified person who is not linked. Not invent a person or a device, replace a certificate, shorten or fork a roster log: clients check every certificate and log entry against the admin's anchor, and report a fork of their own roster. |
| Whoever intercepts an invitation | Take the invited person's place if they use it first, within 48 h; the admin sees the name of the device that joined, chosen by that device, and can revoke it. The secret in the link (128 bits) never reaches the relay; the token is single use. |
| Whoever controls the invitation page (the Netlify account, or this repository) | Read the invitations opened in a browser and take the invited person's place, or offer another APK or extension to a new device. Hold back the updates of the extension in Firefox, which looks for them on this site. Not read a message, nor reach an installed app: Android refuses an update signed by another key, Firefox one that Mozilla did not sign, and the genuine app refuses an invitation to another network. As served, the page loads nothing from elsewhere and sends the invitation nowhere: it stays after the `#`, which browsers do not send. |
| Whoever forges an invitation link | Not lead to another network: the page, the Android app and the extension only accept invitations carrying the anchor of a network they were built for, and a link that copies this anchor but names another relay cannot complete, since the welcome must come from the directory of that anchor. Choose the first names it shows: they are not signed. A name that is too long or looks like an address is ignored, nothing is joined before a tap on *Entrer*, and the first message goes to the person of the verified directory. |
| Whoever holds the release signing key (CI secrets) | Sign an APK that Android accepts over the installed app, but not have it installed by OldTown: a phone installs only the SHA-256 its admin approved. Conversely, the admin's approval does not protect against a malicious release the admin chooses to approve. |
| The Chrome Web Store, or whoever holds the publisher account or its service account key (CI secrets) | Have a modified extension installed by the browser on every computer that got it from the store, with no approval on the device. Google reviews each version. An extension loaded unpacked is not concerned: it only reloads what is written in its own folder. |
| Mozilla, or whoever holds the developer account or its API keys (CI secrets) | Sign an extension that Firefox accepts as OldTown, or block a version. Not have it installed by the browsers that already have OldTown without also controlling the site of the invitation page: Firefox looks for updates there, and checks the SHA-256 and the signature. Mozilla reads no message. |
| A stolen device | Everything its person can do, until it is removed (group key rotated without it, then revoked on the relay). A stolen admin device can also invite people and change links until it is removed; the certificates it signed are then re-signed by another admin device or lapse. Android keys are encrypted by an Android Keystore key and excluded from backups, but usable while the phone is locked. Extension keys are encrypted by a non-extractable WebCrypto key of the same browser profile: whoever opens the computer session can use them. |

## In place

- End-to-end encryption (`crates/ot-crypto`, RustCrypto primitives only):
  XChaCha20-Poly1305 under a group key per epoch; key transport with X25519
  and HKDF-SHA256; Ed25519 signature of every message; associated data
  covering header, `msg_id`, sender, recipients and creation time. Format
  frozen by test vectors cross-checked against an independent
  implementation.
- Clients reject plaintext, senders outside the roster and bad signatures;
  trust comes from pairing, never from the relay's device list.
- Several people: one group key per person. Messages to another person use
  a multi-recipient scheme (`0x05`): a message key sealed to each recipient
  device with X25519 and HKDF-SHA256 (bound to the device and `msg_id`), a
  key commitment so every recipient reads the same plaintext, the same
  Ed25519 signature as within a group. Test vectors cross-checked against an
  independent implementation.
- Signed directory: the admin's self-signed certificate is the anchor,
  carried by every invitation; each person has a certificate signed by an
  admin device and an append-only roster log signed by their own devices;
  the admin's log commits to every current certificate, so a replaced or
  revoked one cannot be replayed. Clients verify the whole chain, ignore
  devices outside a verified roster, and refuse a shorter or diverging admin
  log than the one they were given when they joined.
- Relay rules per person: delivery only within a person or along a link;
  admin frames only from admin devices; per-person quotas (devices, storage,
  send rate, pending messages, roster log); invitation tokens stored as
  SHA-256, single use, 48 h.
- One-time codes from another person are never filled
  automatically, only from my own devices or a service.
- Profile photos are end-to-end encrypted like messages, sent only to my
  own devices and to the people I am linked to, and bounded in size. "Read"
  markers travel only between my own devices, under my group key: other
  people never learn when I read them. Renaming a device re-signs my
  roster without rotating the group key.
- Group key rotation that excludes a device; old keys kept 7 days, then
  forgotten. Secrets zeroized in memory, never logged.
- Relay: Ed25519 challenge authentication with a domain prefix and
  single-use nonce; pairing tokens stored as SHA-256 only; bounded frames
  and envelopes; no content in logs; limits on unauthenticated connections
  and failures per IP (IPv6 per /64), in memory only; `X-Forwarded-For` read
  only from a declared front proxy; metrics on a separate local address;
  hardened systemd unit and a shell-less container image.
- Files: chunks encrypted under a per-file key (RustCrypto STREAM), SHA-256
  checked before a file becomes visible, signed HTTP requests (time window,
  single-use nonce), size and total quota, deletion 48 h after upload (or
  24 h after the last recipient downloaded it, to allow a new download),
  received names sanitized. A message with several files gives each file
  its own key; its small thumbnails travel inside the encrypted message.
- Android: secrets encrypted with AES-256-GCM by a non-exportable Keystore
  key, backups disabled, cleartext HTTP blocked, only `http(s)` links opened.
- Android updates: only an admin device can make other people's phones
  update, and only to a release it approved. The admin's phone downloads the
  public APK of the latest GitHub release, checks it against `SHA256SUMS`,
  its package, its version code and its signing certificate (the same as
  the installed app), then sends `update {version, sha256}`, end-to-end
  encrypted and signed (`0x05`), to the Android devices of the people linked
  to the admin. A phone accepts it only from a device of the directory's
  anchor person, newer than the last approval it knows and less than 30
  days old; on a tap, it downloads the APK from a URL fixed by the app
  (`github.com/Anox-Leo/OldTown` releases), checks the approved SHA-256, the
  package, the approved and higher version code and a single signer equal to
  the installed one, hashes the file again while copying it into a
  `PackageInstaller` session (abandoned if it differs), then installs itself
  (`REQUEST_INSTALL_PACKAGES`, `UPDATE_PACKAGES_WITHOUT_USER_ACTION`);
  Android checks the signature again and refuses a downgrade. The first
  update needs the person to allow OldTown to install apps and to confirm
  in Android's own screen; later ones need only the tap. A compromised
  relay cannot forge, alter or redirect an approval; it can delay or drop
  it, replay an approval less than 30 days old for a newer version than
  the installed one, and misreport the versions shown to the admin
  (profiles are not signed). A compromised admin device can have any
  public release signed with the same key installed, nothing else.
- Extension: keys generated and used in WebAssembly, stored encrypted;
  messages accepted only from the extension's own pages; strict CSP; host
  permissions requested origin by origin; received files decrypted on the
  fly and shown sandboxed, never written to disk unless downloaded; *Save
  as* on such a tab goes through the `downloads` permission, from a local
  `blob:` copy. In Firefox, which cannot serve a file from the extension, a
  page of the extension shows it: only images, PDF, text, audio and video,
  by the type fixed in the extension, never HTML nor SVG.
- One-time codes: otp-relay opens the mailbox read-only (`BODY.PEEK`, never
  marks mail read), keeps the app password in a `0600` file, masks codes in
  its logs and serves them on a `0600` Unix socket checked by peer UID; it
  trusts DMARC only from Gmail's own `Authentication-Results` header. The
  bridge forwards only the code, sender name and domain,
  DMARC result and expiry, never logs a code, and sends each code once. The
  extension fills a page by itself only for an authenticated sender, on a
  page of the same registrable domain (Public Suffix List, private suffixes
  included) over HTTPS; never a password field.
- Supply chain: `cargo deny` in CI (advisories, licenses, sources), CI
  actions pinned by commit. The signing key and the publishing tokens are
  only given to one job, after an approval; that job builds nothing. The
  Firefox package is reproducible: CI builds it on two architectures and
  compares them, and Mozilla receives the source code with each version. The
  invitation page goes online the same way, never on a merge, and links the
  APK of one version, whose published files can no longer change. An
  administrator of the repository can still change these rules.

## Known limits

- Metadata stays visible to the relay and its host.
- A single group key per group: no per-message forward secrecy.
- A saved file (Downloads) is plaintext, like any download.
- The extension briefly handles plaintext in JavaScript to pass it to
  WebCrypto.
- The host running otp-relay holds a mailbox app password, which grants
  full access to the mailbox, not just to codes.
- An `ot otp-bridge` sending to my devices (`--to`) holds my group key; as a
  service (`--to-user`) it holds none.
- The admin is trusted for names and links: a person's name is the one the
  admin signed, and the relay host sees who is linked to whom.
- An invitation sent by SMS or chat can be read by the operator until it is
  used. The browser that opens it keeps the full link in its history, which
  may be synchronized.
- Downloading the app from the invitation page copies the invitation to the
  clipboard, where a keyboard or a synchronization may keep it. The app
  reads the clipboard only on a tap, and clears it once inside.
- A pairing code (`ot1-…`, to add one of my own devices) names no network:
  whoever convinces a person to paste or scan one in the app can bring that
  device into a group of theirs. No link opens the app on such a code.
- A relay address in `ws://` is accepted, for a relay on a private network:
  the content stays end-to-end encrypted, the metadata travels in clear.
- If the app is not installed, another app that declares `oldtown://` links
  can receive the invitation when *Entrer dans OldTown* is tapped.
- A first installation rests on GitHub and on Play Protect. The permission
  to install unknown apps stays granted to the browser until it is turned
  off. The app asks for the same permission for itself, at its first use, to
  install the updates approved by the admin.
- A device's name is guessed from the phone's own, which may contain a
  person's name; the relay, the admin and linked people see it. It can be
  changed in *Mes appareils*.
- A first message written before the welcome is kept encrypted on the
  phone; an abrupt stop while it is sent can deliver it twice.
- Losing every admin device loses the anchor: `ot-server admin reset` on
  the relay, then every person must be invited again. Keep at least two
  admin devices.
- An Android update is downloaded from GitHub, which sees each updating
  phone's IP address. So is an update of the extension in Firefox,
  which looks for new versions on the site of the invitation page. A phone
  installed from another key (a debug build, a personal key) can never
  update this way without being reinstalled.
- Automatic code filling needs access to all HTTPS pages (optional, granted
  on a click): a flaw in the extension would then reach every such page.
