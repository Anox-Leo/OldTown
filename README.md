# OldTown

Send texts, links and files between your own devices (Android phone, web
browser on any computer, a terminal) through a relay you host yourself.
Everything is end-to-end encrypted under a key that only your devices hold:
the relay stores and forwards ciphertext and never sees the content.
Optionally, the same relay serves people you invite: each keeps their own
key, and writes only to the people they are linked to.

Think of the messages you send yourself to get a link or a photo onto
another device, but through your own server, without an account and without
trusting that server.

> **Status.** A personal project, used daily, published as is under the MIT
> license, without warranty. The apps' interface is in French for now.

**Contents:** [Choose how devices reach the relay](#choose-how-devices-reach-the-relay) ·
[Install](#install) · [Everyday use](#everyday-use) ·
[How it works](#how-it-works) · [Repository](#repository) ·
[Contributing](#contributing)

## Choose how devices reach the relay

The same relay (`ot-server`) works in two ways; the relay URL is a setting
of every client, so you can switch later.

| Mode | What you need |
| --- | --- |
| **Public**, on a VPS or a home server | A domain name pointing to the machine, ports 80 and 443 reachable (VPS firewall, or port forwarding on your router; not behind a CGNAT). [Caddy](https://caddyserver.com) gets the TLS certificate.|
| **Private**, with [Tailscale](https://tailscale.com) | Tailscale on the relay and on every device, MagicDNS and HTTPS certificates enabled |

Setting up a tailnet, a domain or a router is out of scope here.

## Install

Order: the relay, then a first device (the command line), which creates the
group; every other device joins by scanning a QR code.

### 1. The relay

**Public mode (Docker).** On the machine the domain points to:

```sh
git clone https://github.com/Anox-Leo/OldTown && cd OldTown
echo "OT_DOMAIN=relay.example.org" > deploy/docker/.env
docker compose -f deploy/docker/compose.yaml up -d --build
alias ots='docker compose -f deploy/docker/compose.yaml exec relay ot-server'
curl https://relay.example.org/healthz      # ok
```

Clients will use `wss://relay.example.org`. Metrics are only served
locally: `curl http://127.0.0.1:7879/metrics`. To update: `git pull`, then
the same `up -d --build`.

<details>
<summary><b>Public mode without Docker (systemd + Caddy)</b></summary>

Install the relay as in the private mode below (step 1 only: it listens on
`127.0.0.1:7878` by default), install
[Caddy](https://caddyserver.com/docs/install), then:

```sh
sudo install -m 0644 deploy/Caddyfile /etc/caddy/Caddyfile
sudo systemctl edit caddy        # [Service] Environment=OT_DOMAIN=relay.example.org
sudo systemctl edit ot-server    # [Service] Environment=OT_TRUSTED_PROXY=127.0.0.1
sudo systemctl enable --now ot-server.service ot-backup.timer
sudo systemctl restart ot-server caddy
alias ots='sudo -u ot-relay OT_DB=/var/lib/ot-relay/ot.db /usr/local/bin/ot-server'
```

`OT_TRUSTED_PROXY` lets the relay see each client's real IP behind Caddy,
which its rate limits depend on.

</details>

<details>
<summary><b>Private mode (Tailscale, Ubuntu with systemd)</b></summary>

The relay comes from the latest release (`ot-server-linux-x86_64` or
`ot-server-linux-arm64`, Ubuntu 22.04 or later); the repository holds the
systemd units. To build it instead, with [Rust](https://rustup.rs) 1.88 or
later and `build-essential`: `cargo build --release --locked -p ot-server`,
then install `target/release/ot-server`.

```sh
# 1. Install, with a dedicated system user
git clone https://github.com/Anox-Leo/OldTown && cd OldTown
sudo apt install curl sqlite3 jq
sudo useradd --system --home /var/lib/ot-relay --shell /usr/sbin/nologin ot-relay
curl -fLO https://github.com/Anox-Leo/OldTown/releases/latest/download/ot-server-linux-x86_64
sudo install -m 0755 ot-server-linux-x86_64 /usr/local/bin/ot-server
sudo install -D -m 0755 deploy/ot-backup.sh /usr/local/lib/oldtown/ot-backup.sh
sudo install -m 0644 deploy/ot-server.service deploy/ot-backup.service \
  deploy/ot-backup.timer deploy/ot-tls-renew.service deploy/ot-tls-renew.timer /etc/systemd/system/
sudo systemctl daemon-reload

# 2. TLS certificate from Tailscale, renewed daily
sudo install -d /etc/oldtown
echo "OT_TLS_DOMAIN=$(tailscale status --json | jq -r '.Self.DNSName | rtrimstr(".")')" \
  | sudo tee /etc/oldtown/tls.env
sudo systemctl start ot-tls-renew.service
sudo systemctl enable --now ot-tls-renew.timer

# 3. Listen on the Tailscale IP, with the certificate
sudo systemctl edit ot-server
#   [Service]
#   Environment=OT_LISTEN=<tailscale ip>:7878
#   Environment=OT_TLS_CERT=/var/lib/ot-relay/tls/relais.crt
#   Environment=OT_TLS_KEY=/var/lib/ot-relay/tls/relais.key
sudo systemctl enable --now ot-server.service ot-backup.timer
alias ots='sudo -u ot-relay OT_DB=/var/lib/ot-relay/ot.db /usr/local/bin/ot-server'
```

Clients will use `wss://<machine>.<tailnet>.ts.net:7878`.

</details>

Relay settings (environment variables, all optional): `OT_TTL` (unread
messages kept `7d`), `OT_MAX_FILE_SIZE` (`2G`), `OT_BLOB_QUOTA` (disk space
for files in transit, `20G`), `OT_BLOB_TTL` (`48h`), `OT_BLOB_KEEP` (how
long a file stays downloadable once every recipient has it, `24h`, outside
the quotas); per member of a
multi-person relay, `OT_USER_MAX_DEVICES` (`8`), and per member or service
account, `OT_USER_BLOB_QUOTA` (`2G`), `OT_USER_SEND_RATE` (`120` sends or
roster updates per minute), `OT_USER_PENDING_QUOTA` (undelivered messages,
`256M`) and `OT_USER_LOG_QUOTA` (signed roster log, `4M`); see `ot-server
serve --help`. People and links can be inspected or fixed over SSH with
`ot-server user list|rename|revoke`, `ot-server link list|remove` and, after
losing every admin device, `ot-server admin reset`.

### 2. First device: the command line

```sh
cargo install --locked --git https://github.com/Anox-Leo/OldTown ot-cli   # installs `ot`
ot init --server wss://relay.example.org --name laptop                    # prints a public key
ots device add laptop <public key>                                         # on the relay
ot init --device-id <dev_… printed above>
ot group init                                                              # creates the group
```

Without Rust, take the `ot` binary for macOS (arm64), Windows or Linux from
the [latest release](https://github.com/Anox-Leo/OldTown/releases/latest).

### 3. Android phone

Android 13 or later. Open `oldtown.apk` from the
[latest release](https://github.com/Anox-Leo/OldTown/releases/latest) on the
phone. It works with any relay for your own devices; to invite other people,
see [Your own network](#your-own-network).

<details>
<summary><b>Build the app yourself</b></summary>

With JDK 21, the Android SDK with NDK `29.0.14206865`, and Rust:

```sh
rustup target add aarch64-linux-android x86_64-linux-android
cargo install --locked cargo-ndk
cd apps/android && ./gradlew assembleDebug
adb install app/build/outputs/apk/debug/app-debug.apk
```

This debug build installs next to the released app and never receives in-app
updates.

</details>

On a group member, run `ot pair new --qr` (or, from a phone already set up,
*Mes appareils* → *Ajouter un appareil* → *Montrer un QR code*); in the
app, *J'ai déjà OldTown sur un autre appareil*, then scan the QR code, or
paste the copied code (*Coller le code*). The app guesses the device's name
and whether it is a phone or a tablet; both can be changed later in *Mes
appareils*. Then tap *Me prévenir* to accept notifications and the battery
optimization exemption: the app keeps a connection to the relay to receive
messages. The app then offers to receive its new versions, which needs
Android's permission to install apps.

### 4. Browser extension

| Browser | Install |
| --- | --- |
| Chrome, Edge, Brave, Opera, Vivaldi | From the [Chrome Web Store](https://chromewebstore.google.com/detail/hfndliclmlfjgflbncekdpndcohninii). Google reviews each version, so the store can be a few days behind the latest release. |
| Firefox 153 or later, on a computer | Open [`oldtown.xpi`](https://github.com/Anox-Leo/OldTown/releases/latest/download/oldtown.xpi) in Firefox, then accept. It is signed by Mozilla and not listed in its catalogue. |

The browser then updates it by itself. Safari and Firefox for Android lack
what the extension needs.

On a Chromium browser without the store, unzip `oldtown-extension-v*.zip`
from the [latest
release](https://github.com/Anox-Leo/OldTown/releases/latest), open
`chrome://extensions` (or `brave://extensions`), enable *Developer mode*,
*Load unpacked*, and pick the folder.

<details>
<summary><b>Build the extension yourself</b></summary>

With Node 24.15 or later and Rust:

```sh
rustup target add wasm32-unknown-unknown
cargo install --locked wasm-bindgen-cli --version 0.2.130
cd apps/extension && npm ci
npm run build              # Chromium, output: dist/extension
npm run build:firefox      # Firefox, output: dist/firefox
```

Then *Load unpacked*, as above, with `dist/extension`. In Firefox, open
`about:debugging#/runtime/this-firefox`, *Load Temporary Add-on*, and pick
`dist/firefox/manifest.json`: it stays until Firefox closes. The Firefox
package is reproducible, see
[BUILD-FIREFOX.md](apps/extension/BUILD-FIREFOX.md).

</details>

Once installed, a welcome tab opens: *OldTown est sur mon téléphone*, then
show the camera the QR code of the phone (*Mes appareils* → *Ajouter un
appareil* → *Montrer un QR code*). Without a camera, *Pas de caméra*: copy
the address shown by the phone under *Scanner le nouvel appareil*, then scan
the computer's QR code with the phone.

### 5. More computers with the command line

```sh
ot pair join --qr --server wss://relay.example.org --name desktop
```

Scan the QR code shown in the terminal from the phone, as above.

### 6. Other people (optional)

One relay can serve several people, each with their own devices and group
key. The person who installed the relay is the **admin**: their signed
certificate anchors a directory that every client verifies, so the relay
cannot slip in a device or a person.

First set the admin's name on the relay, since it is signed once:
`ots user rename owner Alice`. Then publish the directory from one admin
device; the others adopt it by themselves:

- **Android or extension**: settings → *Publier l'annuaire* (publish the
  directory), which shows the name about to be signed;
- **command line**: `ot admin init`.

Invite someone from an admin device:

- **Android**: settings → *Administration* → *Inviter*: a message to send
  with its link, or a QR code to scan in person;
- **extension**: settings → *Administration* → *Personnes, invitations
  et réseau*;
- **command line**:

```sh
ot admin invite Bob --link Alice     # prints a web link (and --qr)
```

The invitation holds a secret: give it to Bob only. Bob follows
[Join someone's OldTown](#join-someones-oldtown); with the command line,
`ot invite join '<link>' --name bob-laptop`. The admin's `ot admin invite` stays running until Bob's
request arrives, then certifies him; interrupted, the invitation stays
valid (48 h) and the next `ot listen` on that device completes it. The
apps and the page accept invitations of the networks they were built for
only: [use your own](#your-own-network) before inviting anyone. People can
only write to people they are linked to. The apps show the admin each
person's links as switches (Android) or as a grid (extension); with the
command line:

```sh
ot admin users                       # everyone, their devices and links
ot admin link add Bob Carol          # both ways between two people
ot admin rename Bob Robert           # re-signs his certificate
ot admin reinvite Robert             # lost all his devices: new invitation
ot admin revoke Robert               # devices, links and certificate
```

#### Your own network

The invitation page, the Android app and the extension refuse an invitation
to a network they do not know, so that nobody can be led to someone else's
relay. The published ones only know their author's network. To invite people
to yours, build all three with its identifier, the 32 characters after
`Réseau` in `ot group show` once the directory is published:

1. put it in `apps/shared/known-networks.json`, in `KNOWN_NETWORKS` of
   `crates/ot-core/src/uri.rs` (as a number, `0x…_u128.to_be_bytes()`) and in
   `KNOWN_NETWORKS` of `apps/site/i/invite.js`: tests check that they agree;
2. host your page and sign your app (see `apps/site` in
   [Repository](#repository)).

An empty list in all three accepts every network. The command line never
checks it. `ot-server admin reset` changes the identifier.

### 7. Services (optional)

A **service** is a person without a group key, run by the admin, whose
devices send to people: one-time codes, alerts, reports. Links from a
service go one way (service → person), and anyone can mute a service
linked to them (`ot mute <service> on`). OldTown ships no ready-made
service: write your own on this framework. For example, to relay codes
from `otp-relay` to Bob:

```sh
ot pair join --qr --service --server wss://relay.example.org --name notifier-1
#   then, on an admin device:
ot admin service add Notifier --qr '<text of the QR>'
ot admin link add Notifier Bob
ot otp-bridge --to-user Bob          # on the service device (OT_OTP_TO_USER), to all his devices
```

The first device creates the service; more devices can join it the same
way. From the Android app: settings → *Administration* → *Service*, then
scan the QR code of `ot pair join --qr --service`. `deploy/ot-diag.sh` needs a
target: `OT_DIAG_TO` (my devices) or `OT_DIAG_TO_USER` (people).

### Join someone's OldTown

Someone who runs OldTown sent you an invitation: a link, or its QR code.
It is valid 48 hours, once, and holds a secret: do not share it.

1. **On an Android phone**, open the link: the page shows what to tap to
   install the app from this repository's latest release, then *Entrer
   dans OldTown*. **On a computer**, the page shows a QR code for your
   phone, or the way to the extension: *J'ai reçu une invitation*, then
   *Coller mon invitation*.
2. Tap *Entrer*: nothing is sent before.
3. Wait for the admin's device to welcome you (it must be online). On
   Android, you can already write a first message: it leaves by itself.
   The admin sees your device's name.

Your other devices then join your own group as usual (sections 3 to 5).
The admin sees who writes to you and when, never what.

## Everyday use

- **Home** (Android app and extension popup): a strip of my devices and
  services, then *Messages*, one line per person with the last message and
  an unread count. A conversation with a person reaches all their
  reachable devices; only their **main device** notifies and downloads
  files by itself, the others count unread messages, and what is read on
  one of my devices is read on all of them. Choose the main device in
  *Mes appareils* (my devices), where devices are also renamed and
  removed.
- **Android**: *Share* from any app to OldTown (texts, links, photos,
  files: several files go as one message, with an optional caption); or
  the paperclip of a conversation, which opens a photo grid in place of
  the keyboard (*Photos* and *Documents* for the system pickers). Photos
  and videos show as a mosaic; tap to view or download, *Tout
  télécharger* for all. Received items come as notifications with *Copier*
  (copy) and *Ouvrir* (open). Settings → *Ma photo* sets a profile photo,
  sent encrypted to the people you are linked to.
- **Android updates**: in *Administration* → *Mises à jour*, the admin
  checks the latest release (same signing key, same app) and offers it to
  the phones of the people linked to them; each phone shows *Mettre à jour*
  (and a notification when the app is closed) and installs it from the
  GitHub release, after checking it is the approved file. The first time,
  Android asks to allow OldTown to install apps (the app opens that
  setting) and then to confirm; later updates take a single tap. Android
  closes the app to update it; a notification reopens it. A phone
  gets this from version 1.3.0 on; earlier versions are updated by hand
  once, from the release's APK.
- **Extension updates**: installed from the Chrome Web Store, or in Firefox
  from a release, the browser updates it; loaded unpacked, it watches its
  own folder. Either way it reloads by itself within a minute, once its
  pages are closed and no transfer is running. `npm run deploy -- <folder>`
  builds and copies into that folder.
- **Extension**: right-click a page, link, selection or image → *Envoyer à
  OldTown*; `Alt+Shift+S` sends the current tab, `Alt+Shift+V` the
  clipboard, to the last conversation opened (otherwise to my main
  device); in the popup, the paperclip, a drop or a paste adds several
  files to one message. In Firefox, whose popup closes when it asks for a
  file, the paperclip opens the same conversation in the sidebar. The
  browser must be running to receive; the relay keeps messages for 7 days.
- **Errors** say what to do in plain words, on the message or line they
  concern, with *Réessayer* (retry) where it helps; every error can be
  closed. The admin also gets a *Détails* (details) with the technical
  text.
- **One-time codes** (optional): [otp-relay](tools/otp-relay/README.md)
  watches a mailbox over IMAP IDLE and publishes the codes it finds on a
  local Unix socket; `ot otp-bridge` reads them and sends each one,
  encrypted, to my devices or to a person (only the main device notifies).
  The extension fills the page's code field by itself only when the
  sender is authenticated (DMARC), the active tab is on the sender's site
  (same registrable domain) and access to HTTPS pages was granted, in the
  settings or from the code's notification. Otherwise `Alt+Shift+O` fills
  it.
  Unit: `deploy/ot-otp-bridge.service`.
- **Command line**:

  ```sh
  ot send --to phone "hello"             # to one of my devices (--to or --to-user is required)
  ot send --to phone https://example.org # a link
  ot send --file video.mp4 --to phone    # a file; run again to resume
  ot send --file a.jpg --file b.pdf --to-user Bob "from Sunday"  # one message, caption included
  ot listen --download-dir ~/Downloads   # receive, files included
  ot otp-bridge --to brave               # relay one-time codes (OT_OTP_TO)
  ot users                               # people I can reach, their devices
  ot send --to-user Bob "hello"          # to all of Bob's devices (copy to mine)
  ot send --to-user Bob --file photo.jpg
  ot devices                             # my person's devices on the relay
  ot device default phone                # my main device: the only one that notifies
  ot device rename laptop "Work laptop"  # rename one of my devices (the admin: a service's too)
  ot device revoke old-phone             # lost or retired: new group key without it, then revoked
  ot group show                          # members and key fingerprints
  ```

## How it works

Each device has its own Ed25519 identity (authentication and signatures) and
X25519 key (to receive the group key). All devices of a group share a
**group key**; messages are encrypted with XChaCha20-Poly1305 under it and
signed by the sender. A message to another person uses its own key, sealed
to each of their devices. The relay authenticates devices by a signed
challenge, queues envelopes for offline devices and stores encrypted file
chunks. It deletes messages once acknowledged, and files 48 h after their
upload (or 24 h after the last recipient downloaded them, if that is later).
It never holds a key: a compromised relay can drop or delay messages, not
read, alter or forge them.

![Deployment diagram](assets/diagrams/architecture.svg)

**Sending a message.** The sender encrypts and signs; the relay stores the
envelope, delivers it when the recipient is online, and purges it once
acknowledged. The recipient accepts it only with a valid signature, from a
member of its own group or from a person or service certified in the admin's
directory.

![Sequence diagram: sending a text](assets/diagrams/send-message.svg)

**Adding a device.** The new device shows a QR code with its public keys and
a one-time secret; a member scans it, has the relay register the device, and
sends it the group key, encrypted for that device and bound to the secret.
The secret never reaches the relay.

![Sequence diagram: reverse QR pairing](assets/diagrams/pairing.svg)

**Sending a file.** The file gets its own key and is uploaded in encrypted
1 MiB chunks over signed HTTP requests (resumable); the key travels only
inside the encrypted announcement.

![Sequence diagram: file transfer](assets/diagrams/file-transfer.svg)

| The relay sees | The relay never sees |
| --- | --- |
| Names of people and devices, public keys, who is linked to whom | Message content, links, file names and types |
| Who sends to whom, when, and sizes (files to the nearest 1 MiB chunk) | Group keys, file keys, private keys |
| IP addresses of connected devices (in memory, for rate limits) | Anything it could use to forge a message from a member |

Removing a lost device takes one step, from any of your other devices
(*Mes appareils* in the app or the extension, or `ot device revoke`): the
group key is rotated without it, then the relay refuses it. Threat model
and limits: [SECURITY.md](SECURITY.md).

## Repository

| Path | Contents |
| --- | --- |
| `crates/ot-proto` | Frames, envelope, HTTP API; wire format frozen by `tests/golden/` |
| `crates/ot-crypto` | Keys, encryption, signatures, pairing; frozen by `tests/vectors/` |
| `crates/ot-core` | Client core: connection, queue, roster, pairing, files |
| `crates/ot-server` | The relay (axum, SQLite); depends on `ot-proto` only, never on `ot-crypto` |
| `crates/ot-cli` | The `ot` command line |
| `crates/ot-ffi` | UniFFI bridge used by the Android app |
| `crates/ot-wasm` | The client core compiled to WebAssembly for the extension |
| `apps/android` | Android app (Kotlin, Jetpack Compose) |
| `apps/extension` | Browser extension, one code for Chromium and Firefox (Manifest V3, Angular, TypeScript protocol client) |
| `apps/site` | Invitation page (static, hosted on Netlify). It never sends the invitation anywhere: the link carries it after the `#`. A fork that signs its own app hosts its own page: change the address in `crates/ot-core/src/uri.rs`, `apps/site/i/invite.js` and `apps/android/app/build.gradle.kts`, and the certificate in `apps/site/.well-known/assetlinks.json` |
| `apps/shared` | Known networks and test cases shared by the app, the extension and the page |
| `tools/otp-relay` | Daemon that finds one-time codes in a mailbox (Python) |
| `deploy/` | systemd units, Caddyfile, Docker image and compose file |
| `design/`, `tools/design-tokens` | Colors, type and spacing, and the generator of each client's theme |
| `branding/` | Logo and icons |
| `assets/diagrams/` | PlantUML sources of the diagrams above |

The code is the detailed documentation and carries no comments; the
per-component `CLAUDE.md` files (contributor notes, in French) explain the
choices.

## Contributing

Issues and pull requests are welcome, in particular:

- an **iOS app** (UniFFI also generates Swift bindings for `crates/ot-ffi`);
- **desktop apps** (macOS, Windows, Linux) on top of `crates/ot-core`;
- an **English interface** for the Android app and the extension.

Before a pull request:

```sh
cargo fmt --all
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
cargo deny check
```

plus `./gradlew lint test assembleDebug` in `apps/android` and
`npm run lint && npm test` in `apps/extension` when you touch them. A change
of the wire or encrypted format must update the golden files or test
vectors on purpose. Diagrams are rendered with
`docker run --rm -v "$PWD:/data" -w /data plantuml/plantuml -tsvg *.puml`
in `assets/diagrams/`.

A tag `vX.Y.Z` builds a release (`.github/workflows/release.yml`) without
any secret. Its last job waits for an approval in the GitHub environment
`release`, which alone holds the secrets: it then signs the APK, has the
Firefox version signed by Mozilla, publishes the release, puts the
invitation page online and sends the extension to the Chrome Web Store.
Between two releases, a tag `page-*` publishes the page alone, with the same
approval. Privacy policy of the extension: [PRIVACY.md](PRIVACY.md).

Security issues: please report them privately, see [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)
