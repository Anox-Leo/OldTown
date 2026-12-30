#![allow(dead_code)]

use std::path::{Path, PathBuf};
use std::process::{Output, Stdio};
use std::time::Duration;

use ot_peer::Peer;
use ot_server::store::Store;
use ot_server::{Config, Relay};
use serde_json::Value;
use tempfile::TempDir;
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncReadExt, AsyncWriteExt, BufReader, Lines};
use tokio::process::{Child, ChildStdout, Command};

const PATIENCE: Duration = Duration::from_secs(30);

pub struct Net {
    pub root: TempDir,
    pub store: Store,
    pub url: String,
    pub alice: Peer,
}

impl Net {
    pub async fn start() -> Self {
        let root = TempDir::new().unwrap();
        let (store, url) = relay(root.path()).await;
        let alice = Peer::at(root.path().join("alice"));
        let key = alice.init(&url, "alice-phone").unwrap();
        alice.register(register(&store, "alice-phone", &key).await).unwrap();
        let owner = store.admin().await.unwrap().id;
        store.rename_user(&owner, "Alice").await.unwrap();
        alice.admin_init().await.unwrap();
        Self { root, store, url, alice }
    }

    pub async fn invite(&self, name: &str) -> Peer {
        let peer = Peer::at(self.root.path().join(name));
        let (tx, rx) = tokio::sync::oneshot::channel();
        let (invited, joined) = within(async {
            tokio::join!(
                self.alice.invite(name, "Alice", |link| tx.send(link.to_owned()).unwrap()),
                async { peer.join_invite(&rx.await.unwrap(), &format!("{name}-phone")).await }
            )
        })
        .await;
        invited.unwrap();
        joined.unwrap();
        peer
    }

    pub async fn service(&self, name: &str, people: &[&str]) -> PathBuf {
        let home = self.root.path().join(name);
        let (child, mut lines) = spawn(
            &home,
            &["pair", "join", "--qr", "--service", "--server", &self.url, "--name", "machine"],
        );
        let offer = line_with(&mut lines, ot_core::OFFER_PREFIX).await;
        within(self.alice.add_service(name, offer.trim())).await.unwrap();
        finished(child).await;
        for person in people {
            within(self.alice.link(name, person)).await.unwrap();
        }
        home
    }
}

pub async fn within<T>(fut: impl Future<Output = T>) -> T {
    tokio::time::timeout(PATIENCE, fut).await.expect("délai dépassé")
}

pub async fn relay(root: &Path) -> (Store, String) {
    let store = Store::open(&root.join("ot.db")).await.unwrap();
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("ws://{}", listener.local_addr().unwrap());
    let config = Config { blob_dir: root.join("blobs"), ..Config::default() };
    let relay = Relay::new(store.clone(), config);
    tokio::spawn(ot_server::serve(relay, listener, std::future::pending()));
    (store, url)
}

pub async fn register(store: &Store, name: &str, key: &str) -> ot_core::DeviceId {
    let key = ot_core::proto::b64::decode_array::<32>(key).unwrap();
    store.add_device(name, &key, 0).await.unwrap().id
}

pub async fn next(peer: &Peer) -> Value {
    let mut got = Value::Null;
    let heard = |line| {
        got = line;
        false
    };
    within(peer.listen(None, heard)).await.unwrap();
    got
}

fn command(home: &Path, args: &[&str]) -> Command {
    let mut command = Command::new(env!("CARGO_BIN_EXE_ot"));
    command.arg("--home").arg(home).args(args).env_remove("OT_OTP_TO_USER").kill_on_drop(true);
    command.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    command
}

pub async fn ot(home: &Path, args: &[&str]) -> String {
    let out = within(command(home, args).output()).await.unwrap();
    checked(args, out)
}

pub async fn ot_reading(home: &Path, args: &[&str], input: &str) -> String {
    let mut child = command(home, args).stdin(Stdio::piped()).spawn().unwrap();
    let mut stdin = child.stdin.take().unwrap();
    stdin.write_all(input.as_bytes()).await.unwrap();
    drop(stdin);
    checked(args, within(child.wait_with_output()).await.unwrap())
}

fn checked(args: &[&str], out: Output) -> String {
    let err = String::from_utf8_lossy(&out.stderr);
    assert!(out.status.success(), "ot {args:?} : {err}");
    String::from_utf8(out.stdout).unwrap()
}

pub async fn ot_fails(home: &Path, args: &[&str]) -> String {
    let out = within(command(home, args).output()).await.unwrap();
    assert!(!out.status.success(), "ot {args:?} aurait dû échouer");
    String::from_utf8(out.stderr).unwrap()
}

pub fn spawn(home: &Path, args: &[&str]) -> (Child, Lines<BufReader<ChildStdout>>) {
    let mut child = command(home, args).spawn().unwrap();
    let lines = BufReader::new(child.stdout.take().unwrap()).lines();
    (child, lines)
}

pub async fn line_with<R: AsyncRead + Unpin>(
    lines: &mut Lines<BufReader<R>>,
    text: &str,
) -> String {
    within(async {
        loop {
            let line = lines.next_line().await.unwrap().expect("sortie fermée trop tôt");
            if line.contains(text) {
                return line;
            }
        }
    })
    .await
}

pub async fn finished(mut child: Child) {
    let status = within(child.wait()).await.unwrap();
    let mut err = String::new();
    if let Some(mut e) = child.stderr.take() {
        let _ = e.read_to_string(&mut err).await;
    }
    assert!(status.success(), "ot en tâche de fond : {status} {err}");
}
