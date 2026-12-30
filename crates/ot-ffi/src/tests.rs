use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use ot_core::{Client, ClientConfig, Content, Identity, MemoryKeyring};
use ot_server::store::Store;
use ot_server::{Config, Relay};
use tokio::net::TcpListener;

use super::*;
use crate::local::{ALL_NAMES, Local, join_any_network};

#[derive(Default)]
struct TestStore(Mutex<HashMap<String, Vec<u8>>>);

impl SecretStore for TestStore {
    fn get(&self, name: String) -> Result<Option<Vec<u8>>, StoreError> {
        Ok(self.0.lock().unwrap().get(&name).cloned())
    }
    fn put(&self, name: String, value: Vec<u8>) -> Result<(), StoreError> {
        self.0.lock().unwrap().insert(name, value);
        Ok(())
    }
    fn delete(&self, name: String) -> Result<(), StoreError> {
        self.0.lock().unwrap().remove(&name);
        Ok(())
    }
}

impl TestStore {
    fn names(&self) -> Vec<String> {
        let mut n: Vec<_> = self.0.lock().unwrap().keys().cloned().collect();
        n.sort();
        n
    }
}

const STEP: Duration = Duration::from_secs(5);

async fn within<T>(fut: impl Future<Output = T>) -> T {
    tokio::time::timeout(STEP, fut).await.expect("délai dépassé")
}

async fn relay() -> (String, Store) {
    let store = Store::in_memory().await.unwrap();
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("ws://{}", listener.local_addr().unwrap());
    let blobs = std::env::temp_dir().join(format!("ot-ffi-test-{}", ot_core::Ulid::generate()));
    let relay = Relay::new(store.clone(), Config { blob_dir: blobs, ..Config::default() });
    tokio::spawn(ot_server::serve(relay, listener, std::future::pending()));
    (url, store)
}

async fn phone(url: &str, relay: &Store) -> Arc<TestStore> {
    let store = Arc::new(TestStore::default());
    let local = Local::new(store.clone());
    let identity = Identity::generate();
    let id = relay.add_device("android", &identity.public_key(), 0).await.unwrap().id;
    local.save_identity(&identity).unwrap();
    local
        .save_device(&DeviceState {
            device_id: id.to_string(),
            name: "android".into(),
            server_url: url.into(),
            kind: None,
        })
        .unwrap();
    ot_core::init_group(&local.keyring(), &id, "android", &identity, false).unwrap();
    store
}

async fn next(client: &OtClient, pred: impl Fn(&Event) -> bool) -> Event {
    within(async {
        loop {
            let ev = client.next_event().await.expect("client arrêté");
            if pred(&ev) {
                return ev;
            }
        }
    })
    .await
}

fn connected(e: &Event) -> bool {
    matches!(e, Event::Connected { .. })
}

#[tokio::test]
async fn phone_joins_by_code_then_exchanges() {
    let (url, relay_store) = relay().await;
    let a_store = phone(&url, &relay_store).await;
    let a = OtClient::start(a_store.clone(), Vec::new()).unwrap();
    next(&a, connected).await;
    let invitation = a.pair_new().await.unwrap();
    assert!(invitation.uri.starts_with("oldtown://pair?s=ws://"));

    let QrKind::Join { server_url, code } = classify_qr(invitation.uri.clone()) else {
        panic!("QR « rejoindre » attendu");
    };
    let b_store = Arc::new(TestStore::default());
    assert_eq!(device_state(b_store.clone()).unwrap(), None);
    let tablet = Some("tablet".to_owned());
    let device = join(b_store.clone(), server_url.clone(), code.clone(), "pixel".into(), tablet)
        .await
        .unwrap();
    assert_eq!((device.name.as_str(), device.kind.as_deref()), ("pixel", Some("tablet")));
    assert_eq!(device_state(b_store.clone()).unwrap(), Some(device.clone()), "catégorie rangée");
    assert!(matches!(
        join(b_store.clone(), server_url, code, "pixel".into(), None).await,
        Err(OtError::Internal { .. })
    ));

    let b = OtClient::start(b_store.clone(), Vec::new()).unwrap();
    next(&b, |e| matches!(e, Event::GroupChanged { .. })).await;
    next(&a, |e| matches!(e, Event::PairingCompleted { name, .. } if name == "pixel")).await;
    assert!(!b_store.names().contains(&"pending_join.json".to_owned()), "appairage terminé");
    let group = b.group().await.unwrap().unwrap();
    assert_eq!(group.members.len(), 2);
    assert!(group.members.iter().any(|m| m.is_self && m.name == "pixel"));
    assert_eq!(group_snapshot(b_store.clone()).unwrap(), Some(group));

    let msg_id = b.send_text(" https://example.org/a ".into(), vec![]).await.unwrap();
    let Event::Message { received } = next(&a, |e| matches!(e, Event::Message { .. })).await else {
        unreachable!()
    };
    assert_eq!((received.msg_id.as_str(), received.from_name.as_str()), (msg_id.as_str(), "pixel"));
    assert_eq!(
        (received.kind, received.body.as_str()),
        (ContentKind::Link, "https://example.org/a")
    );
    assert!(received.to.is_empty() && !received.outgoing, "envoi à tous : {received:?}");
    assert_eq!(history(a_store.clone()).unwrap(), vec![received.clone()]);
    let Event::Sent { item } = next(&b, |e| matches!(e, Event::Sent { .. })).await else {
        unreachable!()
    };
    assert!(item.outgoing && item.pending && item.msg_id == msg_id, "{item:?}");
    let Event::Sent { item } = next(&b, |e| matches!(e, Event::Sent { .. })).await else {
        unreachable!()
    };
    assert!(item.outgoing && !item.pending, "{item:?}");
    assert_eq!((item.from_name.as_str(), item.to.len()), ("pixel", 0));
    assert_eq!(history(b_store.clone()).unwrap(), vec![item]);
    clear_history(a_store.clone()).unwrap();
    assert!(history(a_store.clone()).unwrap().is_empty());

    assert!(matches!(
        b.send_text("x".into(), vec![ot_core::DeviceId::generate().to_string()]).await,
        Err(OtError::Internal { .. })
    ));
    assert!(matches!(b.send_text("  ".into(), vec![]).await, Err(OtError::Internal { .. })));
    assert_eq!(history(b_store.clone()).unwrap().len(), 1);

    let devices = a.devices().await.unwrap();
    assert!(devices.iter().all(|d| d.member), "{devices:?}");
    a.shutdown().await;
    assert_eq!(within(a.next_event()).await, None, "flux fermé après l'arrêt");
}

#[tokio::test]
async fn the_admin_phone_publishes_the_directory_only_on_request() {
    let (url, relay_store) = relay().await;
    let a = OtClient::start(phone(&url, &relay_store).await, Vec::new()).unwrap();
    next(&a, connected).await;

    let AdminRoot::Missing { name } = a.admin_root(false).await.unwrap() else {
        panic!("rien n'est publié");
    };
    assert!(!name.is_empty());
    assert!(a.people().await.unwrap().is_empty());
    let AdminRoot::Ready { user_id } = a.admin_root(true).await.unwrap() else {
        panic!("racine publiée attendue");
    };
    assert_eq!(a.admin_root(false).await.unwrap(), AdminRoot::Ready { user_id: user_id.clone() });
    assert!(matches!(a.admin_init().await, Err(OtError::Internal { .. })), "déjà publiée");

    let me = within(async {
        loop {
            let people = a.people().await.unwrap();
            if let Some(p) = people.into_iter().find(|p| p.user_id == user_id)
                && p.devices.iter().any(|d| d.kind.as_deref() == Some("phone"))
            {
                return p;
            }
            next(&a, |e| matches!(e, Event::DirectoryChanged)).await;
        }
    })
    .await;
    assert!(me.is_admin && !me.is_service && !me.muted);
    assert_eq!(me.devices.len(), 1);
}

#[tokio::test]
async fn an_invited_phone_remembers_its_host_until_it_is_welcomed() {
    let (url, relay_store) = relay().await;
    let a_store = phone(&url, &relay_store).await;
    let owner = relay_store.admin().await.unwrap().id;
    relay_store.rename_user(&owner, "Alice").await.unwrap();
    let a = OtClient::start(a_store, Vec::new()).unwrap();
    next(&a, connected).await;
    let AdminRoot::Ready { user_id: alice } = a.admin_root(true).await.unwrap() else {
        panic!("annuaire publié attendu");
    };
    let invitation = a.invite("Bob".into(), vec![alice.clone()]).await.unwrap();
    a.shutdown().await;
    let QrKind::Invite { server_url, code, host, guest } = classify_any_network(&invitation.link)
    else {
        panic!("invitation attendue");
    };
    assert_eq!((host.as_deref(), guest.as_deref()), (Some("Alice"), Some("Bob")));

    let store = Arc::new(TestStore::default());
    assert_eq!(pending_invite(store.clone()).unwrap(), None);
    assert!(!is_pending_invite(store.clone(), code.clone()).unwrap());
    let refused =
        join_invite(store.clone(), server_url.clone(), code.clone(), "pixel".into(), None, None);
    assert!(matches!(refused.await, Err(OtError::BadCode { .. })), "autre réseau");
    assert_eq!(pending_invite(store.clone()).unwrap(), None);
    join_any_network(store.clone(), server_url, code.clone(), "pixel".into(), None, host)
        .await
        .unwrap();
    let wait = pending_invite(store.clone()).unwrap().unwrap();
    assert_eq!(wait.host.as_deref(), Some("Alice"));
    assert!(wait.redeemed_at_ms.is_some_and(|at| at > 0));
    assert!(is_pending_invite(store.clone(), code.clone()).unwrap());
    let other = ot_core::InviteCode {
        token: [1; 10],
        secret: ot_core::crypto::PairingSecret::generate(),
        anchor: [2; 16],
    };
    assert!(!is_pending_invite(store.clone(), other.encode().to_string()).unwrap());
    assert!(!is_pending_invite(store.clone(), "ot2-court".into()).unwrap());

    let unknown = other.encode().to_string();
    let again =
        join_any_network(store.clone(), url, unknown.clone(), "pixel".into(), None, None).await;
    assert!(matches!(again, Err(OtError::CodeExpired { .. })), "{again:?}");
    assert!(is_pending_invite(store.clone(), code).unwrap(), "la première invitation reste");
    let nowhere = "ws://127.0.0.1:1".to_owned();
    let cut = join_any_network(store.clone(), nowhere, unknown, "pixel".into(), None, None).await;
    assert!(cut.is_err());
    assert_eq!(pending_invite(store).unwrap().unwrap().host.as_deref(), Some("Alice"));
}

#[tokio::test]
async fn phone_sponsors_by_reverse_qr() {
    let (url, relay_store) = relay().await;
    let a_store = phone(&url, &relay_store).await;
    let a = OtClient::start(a_store.clone(), Vec::new()).unwrap();
    next(&a, connected).await;

    let pc = ClientConfig::new(
        url.clone(),
        ot_core::DeviceId::generate(),
        Identity::generate(),
        Arc::new(MemoryKeyring::new()),
    );
    let mut pc = pc;
    pc.backoff =
        ot_core::Backoff { initial: Duration::from_millis(50), max: Duration::from_millis(200) };
    let (pc, mut pc_events) = Client::start(pc);
    let qr = within(pc.pair_offer("windows")).await.unwrap();

    match classify_qr(qr.clone()) {
        QrKind::Sponsor { name, .. } => assert_eq!(name, "windows"),
        other => panic!("QR inversé attendu, reçu {other:?}"),
    }
    let added = a.sponsor(qr).await.unwrap();
    assert_eq!(added.name, "windows");
    within(async {
        while !matches!(pc_events.next().await, Some(ot_core::Event::GroupChanged { .. })) {}
    })
    .await;
    within(pc.send(&Content::text("merci"), vec![])).await.unwrap();
    let Event::Message { received } = next(&a, |e| matches!(e, Event::Message { .. })).await else {
        unreachable!()
    };
    assert_eq!((received.from_name.as_str(), received.body.as_str()), ("windows", "merci"));
    assert!(received.to.is_empty());

    let me: ot_core::DeviceId = a.device().device_id.parse().unwrap();
    within(pc.send(&Content::text("pour toi"), vec![me.clone()])).await.unwrap();
    let Event::Message { received } = next(&a, |e| matches!(e, Event::Message { .. })).await else {
        unreachable!()
    };
    assert_eq!((received.body.as_str(), received.to.clone()), ("pour toi", vec![me.to_string()]));

    let pc_id = pc.device_id().to_string();
    a.send_text("reçu".into(), vec![pc_id.clone()]).await.unwrap();
    let sent = history(a_store.clone()).unwrap();
    assert!(sent[0].outgoing && !sent[0].pending, "{:?}", sent[0]);
    assert_eq!((sent[0].body.as_str(), sent[0].to.clone()), ("reçu", vec![pc_id]));
}

struct MemSource(Vec<u8>);

impl FileSource for MemSource {
    fn size(&self) -> u64 {
        self.0.len() as u64
    }
    fn read_at(&self, offset: u64, len: u32) -> Result<Vec<u8>, StoreError> {
        let start = (offset as usize).min(self.0.len());
        Ok(self.0[start..(start + len as usize).min(self.0.len())].to_vec())
    }
}

#[derive(Default)]
struct MemSink(Mutex<Vec<u8>>);

impl FileSink for MemSink {
    fn write_at(&self, offset: u64, data: Vec<u8>) -> Result<(), StoreError> {
        let mut buf = self.0.lock().unwrap();
        let end = buf.len().max(offset as usize + data.len());
        buf.resize(end, 0);
        buf[offset as usize..offset as usize + data.len()].copy_from_slice(&data);
        Ok(())
    }
    fn finish(&self) -> Result<String, StoreError> {
        Ok("content://media/downloads/7".into())
    }
    fn abort(&self) {
        self.0.lock().unwrap().clear();
    }
}

struct Quiet;

impl TransferListener for Quiet {
    fn on_progress(&self, _done: u64, _total: u64) {}
}

#[tokio::test]
async fn files_both_ways() {
    let (url, relay_store) = relay().await;
    let a_store = phone(&url, &relay_store).await;
    let a = OtClient::start(a_store.clone(), Vec::new()).unwrap();
    next(&a, connected).await;
    let pc_id = Identity::generate();
    let pc_device = ot_core::DeviceId::generate();
    let mut pc =
        ClientConfig::new(url.clone(), pc_device.clone(), pc_id, Arc::new(MemoryKeyring::new()));
    pc.backoff =
        ot_core::Backoff { initial: Duration::from_millis(50), max: Duration::from_millis(200) };
    let (pc, mut pc_events) = Client::start(pc);
    a.sponsor(within(pc.pair_offer("windows")).await.unwrap()).await.unwrap();
    within(async {
        while !matches!(pc_events.next().await, Some(ot_core::Event::GroupChanged { .. })) {}
    })
    .await;

    let photo: Vec<u8> = (0..1_500_000u32).map(|i| (i % 251) as u8).collect();
    let source = Arc::new(MemSource(photo.clone()));
    let msg = a
        .send_file(
            source,
            "content://media/images/1".into(),
            "IMG_0001.jpg".into(),
            "image/jpeg".into(),
            vec![],
            Arc::new(Quiet),
        )
        .await
        .unwrap();
    let file = within(async {
        loop {
            if let Some(ot_core::Event::File(f)) = pc_events.next().await {
                return f.file;
            }
        }
    })
    .await;
    assert_eq!((file.msg_id.to_string(), file.name.as_str()), (msg.clone(), "IMG_0001.jpg"));
    let Event::Sent { item } = next(&a, |e| matches!(e, Event::Sent { .. })).await else {
        unreachable!()
    };
    assert!(item.outgoing && !item.pending && item.msg_id == msg, "{item:?}");
    assert_eq!((item.kind, item.body.as_str()), (ContentKind::File, "IMG_0001.jpg"));
    let sent = item.file.clone().unwrap();
    assert_eq!((sent.mime.as_str(), sent.size), ("image/jpeg", photo.len() as u64));
    assert_eq!(history(a_store.clone()).unwrap()[0], item);

    let source = Arc::new(MemSource(photo.clone()));
    let pc_file = ot_core::OutgoingFile {
        source_id: "/home/x/scan.pdf".into(),
        name: "scan.pdf".into(),
        mime: "application/pdf".into(),
        to: vec![],
        to_user: None,
    };
    let none = Arc::new(|_: u64, _: u64| {});
    within(pc.send_file(pc_file, Arc::new(crate::files::Source(source)), none)).await.unwrap();
    let Event::Message { received } = next(&a, |e| matches!(e, Event::Message { .. })).await else {
        unreachable!()
    };
    assert_eq!((received.kind, received.body.as_str()), (ContentKind::File, "scan.pdf"));
    let item = received.file.clone().unwrap();
    assert_eq!(
        (item.mime.as_str(), item.size, item.saved_uri.clone()),
        ("application/pdf", photo.len() as u64, None)
    );
    let sink = Arc::new(MemSink::default());
    let saved = a.download(received.msg_id.clone(), sink.clone(), Arc::new(Quiet)).await.unwrap();
    assert!(*sink.0.lock().unwrap() == photo);
    assert_eq!(saved.saved_uri.as_deref(), Some("content://media/downloads/7"));
    let history = history(a_store.clone()).unwrap();
    assert_eq!(history[0].file.as_ref().unwrap().saved_uri, saved.saved_uri);
    let raw = String::from_utf8(a_store.0.lock().unwrap()["history.json"].clone()).unwrap();
    assert!(!raw.contains("\"key\"") && !raw.contains("nonce"), "{raw}");

    let unknown = a.download_blob(
        received.msg_id.clone(),
        "blob_x".into(),
        Arc::new(MemSink::default()),
        Arc::new(Quiet),
    );
    assert!(matches!(unknown.await, Err(OtError::Internal { .. })));

    let thumb = b"RIFF\0\0\0\0WEBPVP8 vignette".to_vec();
    let attachments = vec![
        crate::PostAttachment {
            source_id: "content://media/images/2".into(),
            name: "IMG_0002.jpg".into(),
            mime: "image/jpeg".into(),
            thumb: Some(thumb.clone()),
            duration_ms: None,
        },
        crate::PostAttachment {
            source_id: "content://media/files/3".into(),
            name: "notes.txt".into(),
            mime: "text/plain".into(),
            thumb: None,
            duration_ms: None,
        },
    ];
    let sources: Vec<Arc<dyn FileSource>> =
        vec![Arc::new(MemSource(photo.clone())), Arc::new(MemSource(b"notes".to_vec()))];
    let to = vec![pc_device.to_string()];
    let msg = a
        .send_post(
            Some("deux pièces".into()),
            sources,
            attachments,
            to,
            None,
            Arc::new(Quiet),
            None,
        )
        .await
        .unwrap();
    let mut seen = Vec::new();
    within(async {
        while seen.len() < 3 {
            match pc_events.next().await {
                Some(ot_core::Event::Message(m)) => seen.push(m.content.body),
                Some(ot_core::Event::File(f)) => seen.push(f.file.name),
                _ => {}
            }
        }
    })
    .await;
    assert_eq!(seen, ["deux pièces", "IMG_0002.jpg", "notes.txt"], "repli sans post-v1");
    let item =
        crate::history(a_store.clone()).unwrap().into_iter().find(|i| i.msg_id == msg).unwrap();
    assert_eq!((item.body.as_str(), item.files.len()), ("deux pièces", 2), "un seul élément");
    assert_eq!(item.files[0].thumb.as_deref(), Some(&thumb[..]));
    let originals: Vec<_> = item.files.iter().map(|f| f.saved_uri.as_deref()).collect();
    assert_eq!(originals, [Some("content://media/images/2"), Some("content://media/files/3")]);
}

#[test]
fn old_history_without_files_still_reads() {
    let old = r#"[{"msg_id":"m","from_id":"d","from_name":"mac","created_at_ms":1,"kind":"text","body":"x","sensitive":false}]"#;
    let store = Arc::new(TestStore::default());
    store.0.lock().unwrap().insert("history.json".into(), old.as_bytes().to_vec());
    let items = history(store.clone()).unwrap();
    assert_eq!(items[0].file, None);
    assert!(items[0].to.is_empty() && !items[0].outgoing && !items[0].pending);
    Local::new(store.clone()).remove_history("absent").unwrap();
    let raw = String::from_utf8(store.0.lock().unwrap()["history.json"].clone()).unwrap();
    assert!(raw.contains("\"msg_id\":\"m\"") && !raw.contains("sensitive"), "{raw}");
}

#[tokio::test]
async fn bad_join_inputs_are_refused_before_contact() {
    let store = Arc::new(TestStore::default());
    let code = "ot1-court".to_owned();
    for (url, code, name, kind) in [
        ("wss://relais:7878", code.clone(), "pixel", None),
        ("relais:7878", code.clone(), "pixel", None),
        ("wss://relais:7878", code.clone(), " ", None),
        ("wss://relais:7878", code.clone(), "pixel", Some("cli")),
        ("wss://relais:7878", code, "pixel", Some("toaster")),
    ] {
        let kind = kind.map(str::to_owned);
        let res = join(store.clone(), url.into(), code, name.into(), kind).await;
        assert!(
            matches!(
                res,
                Err(OtError::BadCode { .. } | OtError::BadUrl { .. } | OtError::Internal { .. })
            ),
            "{res:?}"
        );
    }
    assert!(store.names().is_empty(), "rien d'écrit");
    assert!(matches!(OtClient::start(store, Vec::new()), Err(OtError::NotPaired { .. })));
}

#[test]
fn forget_erases_everything() {
    let store = Arc::new(TestStore::default());
    for name in ALL_NAMES {
        store.put((*name).into(), b"{}".to_vec()).unwrap();
    }
    forget_device(store.clone()).unwrap();
    assert!(store.names().is_empty(), "{:?}", store.names());
}

#[test]
fn profile_photos_are_read_without_a_client() {
    use ot_core::Keyring;
    let store = Arc::new(TestStore::default());
    assert_eq!(profile_photos(store.clone()).unwrap(), ProfilePhotos::default());
    let bob: ot_core::UserId = "usr_01J9Z4B1C2D3E4F5G6H7J8K9M0".parse().unwrap();
    let carol: ot_core::UserId = "usr_01J9Z4C1D2E3F4G5H6J7K8M9N0".parse().unwrap();
    let mut profiles = ot_core::Profiles::default();
    profiles.receive_mine(Some(b"RIFFmine".to_vec()), 1, Vec::new());
    profiles.receive_person(&bob, Some(b"RIFFbob".to_vec()), 1);
    profiles.receive_person(&carol, None, 1);
    Local::new(store.clone()).keyring().save_profiles(&profiles).unwrap();
    let photos = profile_photos(store).unwrap();
    assert_eq!(photos.mine.as_deref(), Some(&b"RIFFmine"[..]));
    assert_eq!(photos.people.len(), 1, "une photo retirée n'est pas listée");
    assert_eq!(photos.people[bob.as_str()], b"RIFFbob");
}

#[test]
fn update_state_is_read_without_a_client() {
    use ot_core::Keyring;
    let store = Arc::new(TestStore::default());
    assert_eq!(update_state(store.clone()).unwrap(), UpdateState::default());
    let mut updates = ot_core::Updates::default();
    updates.receive(ot_core::UpdateOffer {
        version: "1.3.0".into(),
        sha256: [7; 32],
        from: ot_core::DeviceId::generate(),
        created_at: time::OffsetDateTime::UNIX_EPOCH,
    });
    updates.proposed = Some(ot_core::UpdateProposal {
        version: "1.3.1".into(),
        sha256: [8; 32],
        sent: Vec::new(),
    });
    Local::new(store.clone()).keyring().save_updates(&updates).unwrap();
    let state = update_state(store).unwrap();
    let received = state.received.unwrap();
    assert_eq!((received.version.as_str(), received.version_code), ("1.3.0", 10300));
    assert_eq!(received.sha256, vec![7; 32]);
    assert_eq!(state.proposed.unwrap().version_code, 10301);
}

#[test]
fn an_update_offer_event_is_translated() {
    let Some(Event::UpdateOffered { offer }) =
        crate::client::update_offered("1.3.0".into(), [7; 32])
    else {
        panic!("offre attendue");
    };
    assert_eq!((offer.version.as_str(), offer.version_code), ("1.3.0", 10300));
    assert_eq!(offer.sha256, vec![7; 32]);
    assert_eq!(crate::client::update_offered("1.3".into(), [7; 32]), None);
}

#[tokio::test]
async fn an_update_offer_needs_a_whole_sha256() {
    let (url, relay_store) = relay().await;
    let client = OtClient::start(phone(&url, &relay_store).await, Vec::new()).unwrap();
    let refused = client.offer_update("1.3.0".into(), vec![7; 31], false).await;
    assert!(refused.unwrap_err().to_string().contains("32 octets"));
    client.shutdown().await;
}

#[test]
fn admin_device_item_reads_app_build() {
    use ot_core::proto::{AdminDevice, AdminUser, Feature, Role, UserState};
    let device = |features: Vec<Feature>| AdminDevice {
        id: ot_core::DeviceId::generate(),
        name: "bob-phone".into(),
        kind: Some(ot_core::DeviceKind::Phone),
        reachable: true,
        default: true,
        features,
        online: false,
        last_seen_at: Some(1),
    };
    let user = AdminUser {
        id: "usr_01J9Z4B1C2D3E4F5G6H7J8K9M0".parse().unwrap(),
        name: "Bob".into(),
        role: Role::Member,
        state: UserState::Active,
        created_at: 1,
        devices: vec![
            device(vec![Feature::users_v1(), Feature::update_v1(), Feature::android_build(10300)]),
            device(vec![Feature::users_v1()]),
        ],
        links: Vec::new(),
        muted: Vec::new(),
    };
    let item = AdminUserItem::from(user);
    let (updated, old) = (&item.devices[0], &item.devices[1]);
    assert_eq!(
        (updated.app_build, updated.updatable, updated.up_to_date),
        (Some(10300), true, true)
    );
    assert_eq!((old.app_build, old.updatable), (None, false));
}

#[test]
fn opened_conversations_never_go_back() {
    let store = Arc::new(TestStore::default());
    assert!(opened(store.clone()).is_empty());
    mark_opened(store.clone(), "usr_bob".into(), 20).unwrap();
    let all = mark_opened(store.clone(), "usr_bob".into(), 10).unwrap();
    assert_eq!(all.get("usr_bob"), Some(&20), "une ouverture plus ancienne ne rouvre rien");
    mark_opened(store.clone(), "usr_carol".into(), 5).unwrap();
    assert_eq!(opened(store.clone()).len(), 2);
    store.put("opened.json".into(), b"pas du json".to_vec()).unwrap();
    assert!(opened(store.clone()).is_empty(), "illisible : tout compte comme non lu");
    clear_history(store.clone()).unwrap();
    assert!(!store.names().contains(&"opened.json".to_owned()));
}

#[test]
fn qr_helpers() {
    assert_eq!(classify_qr("https://example.org".into()), QrKind::Unknown);
    assert!(matches!(classify_qr("oldtown://sponsor?o=AAAA".into()), QrKind::Invalid { .. }));
    assert!(matches!(classify_qr("oldtown://pair?s=x&c=y".into()), QrKind::Invalid { .. }));
    assert!(matches!(classify_qr("oldtown://invite?s=x&c=y".into()), QrKind::Invalid { .. }));
    let code = ot_core::InviteCode {
        token: [1; 10],
        secret: ot_core::crypto::PairingSecret::generate(),
        anchor: ot_core::KNOWN_NETWORKS[0],
    };
    let uri = ot_core::InviteUri {
        server_url: "wss://relais:7878".into(),
        code: code.encode().to_string(),
        host: Some("Alice".into()),
        guest: None,
    };
    let invite = QrKind::Invite {
        server_url: "wss://relais:7878".into(),
        code: code.encode().to_string(),
        host: Some("Alice".into()),
        guest: None,
    };
    let message = format!("Touche ce lien :\n« {} ».", uri.link());
    for text in [uri.encode(), uri.link(), message] {
        assert_eq!(classify_qr(text), invite);
    }
    let elsewhere = ot_core::InviteCode { anchor: [2; 16], ..code };
    let elsewhere = ot_core::InviteUri { code: elsewhere.encode().to_string(), ..uri.clone() };
    for text in [elsewhere.encode(), elsewhere.link()] {
        assert!(matches!(classify_qr(text), QrKind::Invalid { .. }), "autre réseau");
    }
    assert!(uri.link().starts_with(&format!("https://{}/i/#", invite_page_host())));
    let page = ot_core::INVITE_PAGE;
    for cut in [format!("{page}#s=wss://r&c=ot2-court"), format!("lien : {page}#c=ot2-court !")] {
        assert!(matches!(classify_qr(cut), QrKind::Invalid { .. }));
    }
    assert_eq!(classify_qr(page.into()), QrKind::Unknown, "fragment perdu en route");
    let qr = qr_code("oldtown://pair?s=wss://relais&c=ot1-…".into()).unwrap();
    assert_eq!(qr.modules.len(), (qr.size * qr.size) as usize);
    assert!(qr.modules.iter().any(|&m| m) && qr.modules.iter().any(|&m| !m));
    assert!(!core_version().is_empty());
}

fn stored(msg_id: &str, from_user: Option<&str>, reply_to: Option<&str>) -> Received {
    Received {
        msg_id: msg_id.into(),
        from_id: "dev".into(),
        from_name: "mac".into(),
        created_at_ms: 1,
        kind: ContentKind::Text,
        body: "x".into(),
        file: None,
        to: vec![],
        outgoing: from_user.is_none(),
        pending: false,
        from_user: from_user.map(str::to_owned),
        from_service: false,
        to_user: None,
        to_device: None,
        auto_fill: false,
        files: Vec::new(),
        reply: reply_to.map(|id| Quote {
            msg_id: id.into(),
            from_id: "dev".into(),
            excerpt: "bonjour".into(),
        }),
    }
}

#[test]
fn history_deletes_only_what_the_sender_may_and_empties_quotes() {
    let store = Arc::new(TestStore::default());
    let local = Local::new(store.clone());
    let ids: Vec<ot_core::Ulid> = (1..=4).map(|i: u128| ot_core::Ulid::from(i)).collect();
    let text: Vec<String> = ids.iter().map(ToString::to_string).collect();
    let bob = ot_core::UserId::generate();
    let carol = ot_core::UserId::generate();
    local.push_history(stored(&text[0], None, None)).unwrap();
    local.push_history(stored(&text[1], Some(bob.as_str()), Some(&text[0]))).unwrap();
    local.push_history(stored(&text[2], None, Some(&text[1]))).unwrap();
    let raw = String::from_utf8(store.0.lock().unwrap()["history.json"].clone()).unwrap();
    assert_eq!(raw.matches("\"reply\"").count(), 2, "absent de l'historique sans citation");

    let by =
        |u: &ot_core::UserId| ot_core::Origin { from_user: Some(u.clone()), ..Default::default() };
    assert!(local.delete_history(&ids[..3], &by(&carol), &[]).unwrap().is_empty());
    assert_eq!(local.history().unwrap().len(), 3, "rien n'est à Carol");

    assert_eq!(local.delete_history(&ids, &by(&bob), &[]).unwrap(), text[1..2]);
    let left = local.history().unwrap();
    assert_eq!(left.len(), 2);
    assert_eq!(left[0].reply.as_ref().unwrap().excerpt, "", "extrait du message retiré");

    assert_eq!(
        local.delete_history(&ids[..1], &ot_core::Origin::default(), &[]).unwrap(),
        text[..1]
    );
    assert_eq!(local.history().unwrap().len(), 1);
}

#[test]
fn another_person_empties_only_the_quotes_of_their_own_messages() {
    let local = Local::new(Arc::new(TestStore::default()));
    let ids: Vec<ot_core::Ulid> = (1..=3).map(|i: u128| ot_core::Ulid::from(i)).collect();
    let text: Vec<String> = ids.iter().map(ToString::to_string).collect();
    let bob = ot_core::UserId::generate();
    local.push_history(stored(&text[2], Some(bob.as_str()), Some(&text[0]))).unwrap();
    let by = ot_core::Origin { from_user: Some(bob), ..Default::default() };
    let excerpt = || local.history().unwrap()[0].reply.clone().unwrap().excerpt;

    let gone = local.delete_history(&ids[..2], &by, &["autre".into()]).unwrap();
    assert!(gone.is_empty(), "l'original sorti de l'historique n'est pas de lui");
    assert_eq!(excerpt(), "bonjour");

    assert_eq!(local.delete_history(&ids[..2], &by, &["dev".into()]).unwrap(), text[..1]);
    assert_eq!(excerpt(), "");
}

#[test]
fn a_reused_id_never_replaces_the_message_of_someone_else() {
    let local = Local::new(Arc::new(TestStore::default()));
    let id = ot_core::Ulid::from(1u128);
    let text = id.to_string();
    let (bob, carol) = (ot_core::UserId::generate(), ot_core::UserId::generate());
    let by = |user: &ot_core::UserId| ot_core::Origin {
        from_user: Some(user.clone()),
        ..Default::default()
    };
    assert!(local.push_history(stored(&text, None, None)).unwrap());
    assert!(!local.push_history(stored(&text, Some(bob.as_str()), None)).unwrap());
    assert!(local.delete_history(&[id], &by(&bob), &[]).unwrap().is_empty());
    let items = local.history().unwrap();
    assert_eq!((items.len(), items[0].outgoing), (1, true), "mon envoi reste");

    local.remove_history(&text).unwrap();
    assert!(local.push_history(stored(&text, Some(bob.as_str()), None)).unwrap());
    assert!(!local.push_history(stored(&text, Some(carol.as_str()), None)).unwrap());
    let again = Received { body: "corrigé".into(), ..stored(&text, Some(bob.as_str()), None) };
    assert!(local.push_history(again).unwrap(), "le même expéditeur, rejoué");
    assert_eq!(local.history().unwrap()[0].body, "corrigé");
}

#[tokio::test]
async fn reply_and_delete_between_my_phones() {
    let (url, relay_store) = relay().await;
    let a_store = phone(&url, &relay_store).await;
    let features = || vec!["reply-v1".to_owned(), "delete-v1".to_owned()];
    let a = OtClient::start(a_store.clone(), features()).unwrap();
    next(&a, connected).await;
    a.admin_root(true).await.unwrap();
    let invitation = a.pair_new().await.unwrap();
    let QrKind::Join { server_url, code } = classify_qr(invitation.uri) else {
        panic!("QR « rejoindre » attendu");
    };
    let b_store = Arc::new(TestStore::default());
    let device = join(b_store.clone(), server_url, code, "pixel".into(), None).await.unwrap();
    let b = OtClient::start(b_store.clone(), features()).unwrap();
    next(&b, |e| matches!(e, Event::GroupChanged { .. })).await;
    next(&a, |e| matches!(e, Event::PairingCompleted { .. })).await;

    let first = b.send_text("On part à 8 h ?".into(), vec![]).await.unwrap();
    next(&a, |e| matches!(e, Event::Message { .. })).await;
    let quote = Quote {
        msg_id: first.clone(),
        from_id: device.device_id.clone(),
        excerpt: "On part à 8 h ?".into(),
    };
    let to = vec![device.device_id.clone()];
    let (reply, received) = within(async {
        loop {
            let id = a.send_reply("Oui !".into(), to.clone(), None, quote.clone()).await.unwrap();
            let ev = next(&b, |e| matches!(e, Event::Message { .. })).await;
            let Event::Message { received } = ev else { unreachable!() };
            if received.reply.is_some() {
                return (id, received);
            }
            a.refresh_directory();
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    })
    .await;
    assert_eq!((received.msg_id.as_str(), received.body.as_str()), (reply.as_str(), "Oui !"));
    assert_eq!(received.reply.as_ref(), Some(&quote));
    let sent = &history(a_store.clone()).unwrap()[0];
    assert_eq!((sent.reply.as_ref(), sent.pending, &sent.to), (Some(&quote), false, &to));

    a.delete_messages(vec![first.clone()], None).await.unwrap();
    for (client, store) in [(&a, &a_store), (&b, &b_store)] {
        let ev = next(client, |e| matches!(e, Event::Deleted { .. })).await;
        assert_eq!(ev, Event::Deleted { msg_ids: vec![first.clone()] });
        let items = history(store.clone()).unwrap();
        assert!(items.iter().all(|i| i.msg_id != first));
        let kept = items.iter().find(|i| i.msg_id == reply).unwrap();
        assert_eq!(kept.reply.as_ref().unwrap().excerpt, "");
    }

    assert!(a.delete_messages(vec![], None).await.is_ok(), "rien à retirer");
    let (_, elsewhere) = relay().await;
    let lone_store = phone("ws://127.0.0.1:1", &elsewhere).await;
    let lone = OtClient::start(lone_store.clone(), features()).unwrap();
    let old = ot_core::Ulid::generate().to_string();
    Local::new(lone_store.clone()).push_history(stored(&old, None, None)).unwrap();
    within(lone.delete_messages(vec![old], None)).await.unwrap();
    assert!(history(lone_store).unwrap().is_empty(), "effacé ici sans attendre le relais");
    assert!(a.delete_messages(vec!["x".into()], None).await.is_err());
    let nobody = ot_core::UserId::generate().to_string();
    assert!(a.delete_messages(vec![reply.clone()], Some(nobody)).await.is_err());
    assert!(history(a_store.clone()).unwrap().iter().any(|i| i.msg_id == reply), "rien d'effacé");
    let blank = a.send_reply(" ".into(), to, None, quote).await;
    assert!(matches!(blank, Err(OtError::Internal { .. })));
}

#[test]
fn history_keeps_the_last_hundred() {
    let local = Local::new(Arc::new(TestStore::default()));
    for i in 0..110 {
        let item = Received {
            msg_id: format!("m{i}"),
            from_id: "dev".into(),
            from_name: "mac".into(),
            created_at_ms: i,
            kind: ContentKind::Text,
            body: format!("{i}"),
            file: None,
            to: vec![],
            outgoing: i % 2 == 0,
            pending: i == 108,
            from_user: None,
            from_service: false,
            to_user: None,
            to_device: None,
            auto_fill: false,
            files: Vec::new(),
            reply: None,
        };
        local.push_history(item).unwrap();
    }
    let items = local.history().unwrap();
    assert_eq!(items.len(), 100);
    assert_eq!(crate::local::HISTORY_LEN, 100);
    assert_eq!((items[0].body.as_str(), items[99].body.as_str()), ("109", "10"));
    assert!(!local.mark_sent("m108").unwrap().unwrap().pending);
    assert_eq!(local.mark_sent("absent").unwrap(), None);
    local.remove_history("m109").unwrap();
    let items = local.history().unwrap();
    assert_eq!((items.len(), items[0].body.as_str(), items[0].pending), (99, "108", false));
}

#[test]
fn every_core_kind_has_its_error_variant() {
    for core in ot_core::ErrorKind::ALL {
        let kind = ErrorKind::from(core);
        let err = OtError::new(kind, "détail");
        assert_eq!(err.kind(), kind);
        assert_eq!(err.to_string(), "détail");
        let variant = format!("{err:?}");
        assert!(variant.starts_with(&format!("{kind:?} ")), "{variant}");
    }
}

#[test]
fn a_core_error_keeps_its_text_and_its_kind() {
    let err = OtError::from(ot_core::ClientError::Outdated("aucun appareil de Bob".into()));
    assert_eq!(err.kind(), ErrorKind::RecipientOutdated);
    assert_eq!(err.to_string(), "aucun destinataire : aucun appareil de Bob");
}
