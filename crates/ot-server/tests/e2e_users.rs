mod common;

use std::sync::Arc;

use common::*;
use ed25519_dalek::SigningKey;
use ot_core::crypto::directory::{
    CertRef, GENESIS_PREV, Genesis, RosterEntry, UserCert, anchor, cert_hash, entry_hash,
};
use ot_core::directory::DirectoryState;
use ot_core::{
    AdminRoot, Client, ClientConfig, ClientError, Content, DeviceKind, Event, Events, Keyring,
    Origin, OutgoingFile, Person, Target, ensure_exchange_key,
};
use ot_proto::{Role, UserId};
use ot_server::store::Store;
use ot_server::users::DeviceChanges;
use ot_server::{Config, token_hash};
use tempfile::TempDir;

const HOUR: i64 = 3600 * 1000;

fn key(dev: &TestDevice) -> SigningKey {
    SigningKey::from_bytes(&dev.identity.to_bytes())
}

struct Net {
    server: TestServer,
    _dir: TempDir,
    alice: UserId,
    bob: UserId,
    carol: UserId,
    a: Vec<TestDevice>,
    b: Vec<TestDevice>,
    c: Vec<TestDevice>,
}

async fn invite(
    store: &Store,
    by: &TestDevice,
    name: &str,
    links: &[UserId],
    names: &[&str],
    seed: u8,
) -> (UserId, Vec<TestDevice>, ot_proto::SignedBlob) {
    let identity = ot_core::Identity::generate();
    let hash = token_hash(&[seed; 10]);
    let user = store.invite_user(&by.id, name, links, &hash, 5, 0, 48 * HOUR).await.unwrap();
    let r = store.redeem_invitation(&hash, names[0], &identity.public_key(), 1).await.unwrap();
    let first = TestDevice {
        id: r.device.id,
        name: names[0].into(),
        identity,
        keyring: Arc::new(ot_core::MemoryKeyring::new()),
    };
    let mut devs = vec![first];
    for n in &names[1..] {
        devs.push(add_device_for(store, &user, n).await);
    }
    make_group(&devs.iter().collect::<Vec<_>>());
    let genesis = Genesis {
        device_id: devs[0].id.clone(),
        name: devs[0].name.clone(),
        sign_key: devs[0].identity.public_key(),
        exchange_key: ensure_exchange_key(&*devs[0].keyring).unwrap().public_key(),
    };
    let cert = UserCert::new(user.clone(), name, Role::Member, genesis, 1, by.id.clone())
        .sign(&key(by))
        .unwrap();
    store.certify_user(&user, &cert).await.unwrap();
    (user, devs, cert)
}

async fn net() -> Net {
    let dir = TempDir::new().unwrap();
    let store = Store::in_memory().await.unwrap();
    let a1 = add_device(&store, "alice-phone").await;
    let a2 = add_device(&store, "alice-laptop").await;
    make_group(&[&a1, &a2]);
    let config = Config { blob_dir: dir.path().join("blobs"), ..test_config() };
    let server = TestServer::start(store, config).await;
    let (c1, mut e1) = a1.client(&server.url());
    wait_connected(&mut e1).await;
    let alice = within(c1.admin_init()).await.unwrap();
    within(c1.shutdown()).await;

    let store = server.relay.store();
    let page = store.directory(&alice, &Default::default(), None).await.unwrap();
    let root = page.users[0].cert.clone().unwrap();
    let entry1 = page.users[0].log[0].entry.clone();

    let links = [alice.clone()];
    let names = ["bob-phone", "bob-laptop", "bob-tablet"];
    let (bob, b, bob_cert) = invite(store, &a1, "Bob", &links, &names, 1).await;
    let (carol, c, carol_cert) = invite(store, &a1, "Carol", &links, &["carol-phone"], 2).await;
    for (dev, default) in [(&b[2], true), (&b[0], false)] {
        let changes = DeviceChanges { default: Some(default), ..DeviceChanges::default() };
        store.update_device(&b[0].id, &dev.id, &changes).await.unwrap();
    }

    let mut certs = vec![
        CertRef { user: bob.clone(), cert: cert_hash(&bob_cert) },
        CertRef { user: carol.clone(), cert: cert_hash(&carol_cert) },
    ];
    certs.sort_by(|x, y| x.user.cmp(&y.user));
    let mut roster = a1.keyring.load_roster().unwrap().unwrap();
    roster.version += 1;
    let entry2 = RosterEntry::new(alice.clone(), 2, entry_hash(&entry1), a1.id.clone(), roster)
        .with_certs(certs)
        .sign(&key(&a1))
        .unwrap();
    store.publish_entry(&a1.id, &alice, 2, &entry2, u64::MAX).await.unwrap();
    for (user, devs) in [(&bob, &b), (&carol, &c)] {
        let first = &devs[0];
        let roster = first.keyring.load_roster().unwrap().unwrap();
        let entry = RosterEntry::new(user.clone(), 1, GENESIS_PREV, first.id.clone(), roster)
            .sign(&key(first))
            .unwrap();
        store.publish_entry(&first.id, user, 1, &entry, u64::MAX).await.unwrap();
    }

    let a = vec![a1, a2];
    for d in a.iter().chain(&b).chain(&c) {
        d.keyring.save_directory(&DirectoryState::with_anchor(anchor(&root))).unwrap();
    }
    Net { server, _dir: dir, alice, bob, carol, a, b, c }
}

async fn add_device_for(store: &Store, user: &UserId, name: &str) -> TestDevice {
    let identity = ot_core::Identity::generate();
    let d = store.add_device_for(user, name, &identity.public_key(), 2).await.unwrap();
    TestDevice {
        id: d.id,
        name: name.into(),
        identity,
        keyring: Arc::new(ot_core::MemoryKeyring::new()),
    }
}

fn config(dev: &TestDevice, url: &str) -> ClientConfig {
    let mut c = dev.config(url);
    c.transfer.chunk_size = 64 * 1024;
    c
}

async fn online(dev: &TestDevice, url: &str) -> (Client, Events) {
    let (client, mut events) = Client::start(config(dev, url));
    wait_connected(&mut events).await;
    (client, events)
}

async fn people_until(
    client: &Client,
    events: &mut Events,
    pred: impl Fn(&[Person]) -> bool,
) -> Vec<Person> {
    within(async {
        loop {
            let people = client.directory().await.unwrap();
            if pred(&people) {
                return people;
            }
            wait_for(events, |e| matches!(e, Event::DirectoryChanged)).await;
        }
    })
    .await
}

fn up_to_date(people: &[Person], user: &UserId, n: usize) -> bool {
    people
        .iter()
        .find(|p| &p.id == user)
        .is_some_and(|p| p.devices.iter().filter(|d| d.up_to_date).count() == n)
}

#[tokio::test]
async fn text_and_file_between_two_people_both_ways() {
    let net = net().await;
    let url = net.server.url();
    let (alice, bob) = (net.alice.clone(), net.bob.clone());
    let (ca1, mut ea1) = online(&net.a[0], &url).await;
    let (_ca2, mut ea2) = online(&net.a[1], &url).await;
    let (cb1, mut eb1) = online(&net.b[0], &url).await;
    let (cb2, mut eb2) = online(&net.b[1], &url).await;

    people_until(&ca1, &mut ea1, |p| up_to_date(p, &bob, 2) && up_to_date(p, &alice, 2)).await;
    people_until(&cb2, &mut eb2, |p| up_to_date(p, &alice, 2) && up_to_date(p, &bob, 2)).await;

    let target = Target::Person { user: bob.clone() };
    let env = within(ca1.seal_to(target.clone(), &Content::text("bonjour Bob"))).await.unwrap();
    let mut to = env.to.clone();
    to.sort();
    let mut expected = vec![net.b[0].id.clone(), net.b[1].id.clone(), net.a[1].id.clone()];
    expected.sort();
    assert_eq!(
        to, expected,
        "tous ses appareils à jour ; b3, principal mais pas à jour, est sauté"
    );
    within(ca1.send_envelope(env)).await.unwrap();
    for events in [&mut eb1, &mut eb2] {
        let m = next_message(events).await;
        assert_eq!(m.content.body, "bonjour Bob");
        assert_eq!(m.origin.from_user, Some(alice.clone()));
    }
    let copy = next_message(&mut ea2).await;
    assert_eq!(
        (copy.content.body.as_str(), &copy.origin),
        ("bonjour Bob", &Origin { to_user: Some(bob.clone()), ..Origin::default() })
    );

    let target = Target::Person { user: alice.clone() };
    within(cb2.send_to(target, &Content::text("merci"))).await.unwrap();
    for events in [&mut ea1, &mut ea2] {
        let m = next_message(events).await;
        assert_eq!((m.content.body.as_str(), m.origin.from_user.as_ref()), ("merci", Some(&bob)));
    }
    assert_eq!(next_message(&mut eb1).await.origin.to_user, Some(alice.clone()), "copie");

    let (cc1, mut ec1) = online(&net.c[0], &url).await;
    people_until(&ca1, &mut ea1, |p| up_to_date(p, &net.carol, 1)).await;
    let target = Target::Person { user: net.carol.clone() };
    within(ca1.send_to(target, &Content::text("bonjour Carol"))).await.unwrap();
    let m = next_message(&mut ec1).await;
    assert_eq!(
        (m.content.body.as_str(), m.origin.from_user.as_ref()),
        ("bonjour Carol", Some(&alice))
    );
    let copy = next_message(&mut ea2).await;
    assert_eq!(copy.origin.to_user.as_ref(), Some(&net.carol));
    let seen_by_bob = within(cb1.directory()).await.unwrap();
    assert!(seen_by_bob.iter().all(|p| p.id != net.carol), "Carol hors du réseau de Bob");
    let target = Target::Person { user: net.carol.clone() };
    let err = within(cb1.send_to(target, &Content::text("x"))).await.unwrap_err();
    assert_eq!(err.kind(), ot_core::ErrorKind::UnknownPerson, "{err}");
    within(cc1.shutdown()).await;

    for (from, to_user, events) in [(&ca1, &bob, &mut eb1), (&cb1, &alice, &mut ea1)] {
        let data = sample(200_000);
        let file = OutgoingFile {
            source_id: "photo".into(),
            name: "photo.jpg".into(),
            mime: "image/jpeg".into(),
            to: vec![],
            to_user: Some(to_user.clone()),
        };
        let progress = Arc::new(|_: u64, _: u64| {});
        let (_, info) =
            within(from.send_file_info(file, MemSource::new(data.clone()), progress.clone()))
                .await
                .unwrap();
        assert_eq!(info.origin.to_user.as_ref(), Some(to_user));
        let got = match wait_for(events, |e| matches!(e, Event::File(_))).await {
            Event::File(f) => f.file,
            _ => unreachable!(),
        };
        assert!(got.origin.from_user.is_some());
        let receiver = if to_user == &bob { &cb1 } else { &ca1 };
        let sink = Arc::new(MemSink::default());
        within(receiver.download(&got.blob_id, sink.clone(), progress)).await.unwrap();
        assert_eq!(*sink.data.lock().unwrap(), data);
    }
    net.server.stop().await;
}

fn kind_of(people: &[Person], device: &ot_proto::DeviceId) -> Option<Option<DeviceKind>> {
    people.iter().flat_map(|p| &p.devices).find(|d| &d.id == device).map(|d| d.kind)
}

#[tokio::test]
async fn a_client_declares_its_configured_kind() {
    let net = net().await;
    let url = net.server.url();
    let (a0, a1) = (net.a[0].id.clone(), net.a[1].id.clone());
    let mut phone = config(&net.a[0], &url);
    phone.kind = Some(DeviceKind::Tablet);
    let (_c0, mut e0) = Client::start(phone);
    wait_connected(&mut e0).await;
    let (c1, mut e1) = online(&net.a[1], &url).await;

    people_until(&c1, &mut e1, |p| kind_of(p, &a0) == Some(Some(DeviceKind::Tablet))).await;
    let people = people_until(&c1, &mut e1, |p| up_to_date(p, &net.alice, 2)).await;
    assert_eq!(kind_of(&people, &a1), Some(None), "sans catégorie configurée, rien n'est déclaré");
}

#[tokio::test]
async fn read_somewhere_is_read_on_my_other_devices() {
    let net = net().await;
    let url = net.server.url();
    let (a0, a1) = (net.a[0].id.clone(), net.a[1].id.clone());
    let reads = |dev: &TestDevice| {
        let mut c = config(dev, &url);
        c.features = vec![ot_proto::Feature::read_v1()];
        c
    };
    let (c0, mut e0) = Client::start(reads(&net.a[0]));
    wait_connected(&mut e0).await;
    let (_c1, mut e1) = Client::start(reads(&net.a[1]));
    wait_connected(&mut e1).await;
    let applies = |p: &[Person], id: &ot_proto::DeviceId| {
        p.iter().flat_map(|p| &p.devices).any(|d| &d.id == id && d.has("read-v1"))
    };
    people_until(&c0, &mut e0, |p| applies(p, &a0) && applies(p, &a1)).await;

    let sent = within(c0.send_read(&net.bob, 1_795_819_680_123)).await.unwrap();
    assert!(sent.is_some(), "a1 applique read-v1");
    let got = wait_for(&mut e1, |e| matches!(e, Event::Read { .. })).await;
    let Event::Read { user, until } = got else { unreachable!() };
    assert_eq!((user, until), (net.bob.clone(), 1_795_819_680_123));
}

#[tokio::test]
async fn a_reply_then_its_deletion_for_everyone() {
    let net = net().await;
    let url = net.server.url();
    let acts = |dev: &TestDevice| {
        let mut c = config(dev, &url);
        c.features = vec![ot_proto::Feature::reply_v1(), ot_proto::Feature::delete_v1()];
        c
    };
    let has = |p: &[Person], id: &ot_proto::DeviceId| {
        p.iter().flat_map(|p| &p.devices).any(|d| &d.id == id && d.has("delete-v1"))
    };
    let (c0, mut e0) = Client::start(acts(&net.a[0]));
    wait_connected(&mut e0).await;
    let (_c1, mut e1) = Client::start(acts(&net.a[1]));
    wait_connected(&mut e1).await;
    let (cb, mut f0) = online(&net.b[0], &url).await;
    let (a1, b0) = (net.a[1].id.clone(), net.b[0].id.clone());
    people_until(&c0, &mut e0, |p| has(p, &a1) && up_to_date(p, &net.bob, 1)).await;

    let question = ot_core::Ulid::generate();
    let quote = ot_core::Quote { msg_id: question, from: b0.clone(), excerpt: "8 h ?".into() };
    let bob = Target::Person { user: net.bob.clone() };
    let envs = within(c0.seal_reply(bob.clone(), "Oui !", &quote)).await.unwrap();
    assert_eq!(envs.len(), 1, "Bob ne sait pas citer : le même texte pour tous");
    let id = envs[0].msg_id;
    let refused = within(c0.send_delete(&[id], Some(&net.bob))).await.unwrap_err();
    assert_eq!(refused.kind(), ot_core::ErrorKind::RecipientOutdated, "{refused}");
    within(c0.send_envelopes(envs)).await.unwrap();
    let copy = next_message(&mut e1).await;
    assert_eq!((copy.reply, copy.origin.to_user.as_ref()), (None, Some(&net.bob)));
    let plain = next_message(&mut f0).await;
    assert_eq!((copy.msg_id, plain.msg_id), (id, id));
    assert_eq!((plain.content.body.as_str(), plain.reply), ("Oui !", None));

    within(cb.shutdown()).await;
    let (_cb, mut f0) = Client::start(acts(&net.b[0]));
    wait_connected(&mut f0).await;
    people_until(&c0, &mut e0, |p| has(p, &b0)).await;
    let envs = within(c0.seal_reply(bob, "Oui !", &quote)).await.unwrap();
    assert_eq!(envs.len(), 1);
    let id = envs[0].msg_id;
    within(c0.send_envelopes(envs)).await.unwrap();
    assert_eq!(next_message(&mut f0).await.reply.as_ref(), Some(&quote));
    within(c0.send_delete(&[id], Some(&net.bob))).await.unwrap();
    for (events, from) in [(&mut f0, Some(&net.alice)), (&mut e1, None)] {
        let got = wait_for(events, |e| matches!(e, Event::Deleted { .. })).await;
        let Event::Deleted { messages, origin, .. } = got else { unreachable!() };
        assert_eq!((messages, origin.from_user.as_ref()), (vec![id], from));
    }
    net.server.stop().await;
}

#[tokio::test]
async fn deleting_for_me_before_the_first_directory_still_reaches_my_devices() {
    let net = net().await;
    let url = net.server.url();
    let mut other = config(&net.a[1], &url);
    other.features = vec![ot_proto::Feature::delete_v1()];
    let (_c1, mut e1) = Client::start(other);
    wait_connected(&mut e1).await;
    let id = &net.a[1].id;
    let (seen, mut events) = online(&net.b[0], &url).await;
    people_until(&seen, &mut events, |p| announces(p, id, "delete-v1")).await;

    let (c0, _e0) = Client::start(config(&net.a[0], &url));
    let gone = ot_core::Ulid::generate();
    within(c0.delete_on_my_devices(&[gone])).await;
    let got = wait_for(&mut e1, |e| matches!(e, Event::Deleted { .. })).await;
    let Event::Deleted { messages, .. } = got else { unreachable!() };
    assert_eq!(messages, [gone]);
    net.server.stop().await;
}

#[tokio::test]
async fn a_photo_reaches_my_devices_and_linked_people_then_new_devices() {
    let net = net().await;
    let url = net.server.url();
    let shows = |dev: &TestDevice| {
        let mut c = config(dev, &url);
        c.features = vec![ot_proto::Feature::profile_v1()];
        c
    };
    let has = |p: &[Person], id: &ot_proto::DeviceId| {
        p.iter().flat_map(|p| &p.devices).any(|d| &d.id == id && d.has("profile-v1"))
    };
    let (c0, mut e0) = Client::start(shows(&net.a[0]));
    wait_connected(&mut e0).await;
    let (_c1, mut e1) = Client::start(shows(&net.a[1]));
    wait_connected(&mut e1).await;
    let (_b0, mut f0) = Client::start(shows(&net.b[0]));
    wait_connected(&mut f0).await;
    let (a0, a1, b0) = (net.a[0].id.clone(), net.a[1].id.clone(), net.b[0].id.clone());
    people_until(&c0, &mut e0, |p| has(p, &a0) && has(p, &a1) && has(p, &b0)).await;

    let mut photo = b"RIFF\0\0\0\0WEBPVP8 ".to_vec();
    photo.resize(20_000, 7);
    within(c0.set_profile(Some(photo.clone()))).await.unwrap();
    let mine = wait_for(&mut e1, |e| matches!(e, Event::Profile { .. })).await;
    let Event::Profile { user, photo: got } = mine else { unreachable!() };
    assert_eq!((user, got.as_ref()), (None, Some(&photo)), "ma photo, sur mon autre appareil");
    let bob_sees = wait_for(&mut f0, |e| matches!(e, Event::Profile { .. })).await;
    let Event::Profile { user, photo: got } = bob_sees else { unreachable!() };
    assert_eq!((user, got.as_ref()), (Some(net.alice.clone()), Some(&photo)));

    let (_b1, mut f1) = Client::start(shows(&net.b[1]));
    wait_connected(&mut f1).await;
    let later = wait_for(&mut f1, |e| matches!(e, Event::Profile { .. })).await;
    let Event::Profile { user, photo: got } = later else { unreachable!() };
    assert_eq!((user, got), (Some(net.alice.clone()), Some(photo)), "renvoyée par le principal");
}

#[tokio::test]
async fn the_admin_root_is_adopted_and_created_only_on_request() {
    let dir = TempDir::new().unwrap();
    let store = Store::in_memory().await.unwrap();
    let a1 = add_device(&store, "alice-phone").await;
    let a2 = add_device(&store, "alice-laptop").await;
    make_group(&[&a1, &a2]);
    let config = Config { blob_dir: dir.path().join("blobs"), ..test_config() };
    let server = TestServer::start(store, config).await;
    let url = server.url();
    let (c1, _e1) = online(&a1, &url).await;
    let (c2, _e2) = online(&a2, &url).await;

    let missing = within(c1.admin_root(false)).await.unwrap();
    let AdminRoot::Missing { name } = missing else { panic!("racine inattendue : {missing:?}") };
    let store = server.relay.store();
    let me = store.device(&a1.id).await.unwrap().unwrap().user_id;
    let page = store.directory(&me, &Default::default(), None).await.unwrap();
    assert_eq!(page.users[0].name, name, "le nom à signer est celui du relais");
    assert!(page.users[0].cert.is_none(), "rien n'est publié sans `create`");
    assert_eq!(within(c2.admin_root(false)).await.unwrap(), AdminRoot::Missing { name });
    assert!(within(c1.directory()).await.unwrap().is_empty());

    let alice = match within(c1.admin_root(true)).await.unwrap() {
        AdminRoot::Ready(user) => user,
        other => panic!("racine inattendue : {other:?}"),
    };
    assert_eq!(alice, me);
    assert_eq!(within(c1.admin_root(false)).await.unwrap(), AdminRoot::Ready(alice.clone()));
    let again = within(c1.admin_init()).await;
    assert!(matches!(again, Err(ClientError::Invalid(_))), "déjà publiée : {again:?}");

    assert_eq!(within(c2.admin_root(false)).await.unwrap(), AdminRoot::Ready(alice.clone()));
    let adopted = a2.keyring.load_directory().unwrap().anchor.expect("adoptée par le second");
    let network: String = adopted.iter().map(|b| format!("{b:02x}")).collect();
    assert_eq!(store.network().await.unwrap(), Some(network));
    assert_eq!(within(c2.admin_root(false)).await.unwrap(), AdminRoot::Ready(alice));
}

#[tokio::test]
async fn a_member_is_not_the_admin() {
    let net = net().await;
    let (cb, _eb) = online(&net.b[0], &net.server.url()).await;
    assert_eq!(within(cb.admin_root(false)).await.unwrap(), AdminRoot::NotAdmin);
    let refused = within(cb.admin_init()).await;
    assert!(matches!(refused, Err(ClientError::Invalid(_))), "{refused:?}");
}

fn updater(dev: &TestDevice, url: &str, build: u32) -> ClientConfig {
    let mut c = config(dev, url);
    c.features = vec![ot_proto::Feature::update_v1(), ot_proto::Feature::android_build(build)];
    c
}

fn announces(people: &[Person], id: &ot_proto::DeviceId, feature: &str) -> bool {
    people.iter().flat_map(|p| &p.devices).any(|d| &d.id == id && d.has(feature))
}

#[tokio::test]
async fn an_update_offer_reaches_linked_android_devices_only_and_resists_the_relay() {
    let net = net().await;
    let url = net.server.url();
    let sha = [7u8; 32];
    let (b0, c0) = (net.b[0].id.clone(), net.c[0].id.clone());
    let (ca, mut ea) = online(&net.a[0], &url).await;
    let (cb, mut eb) = Client::start(updater(&net.b[0], &url, 10200));
    wait_connected(&mut eb).await;
    let (_cb1, mut eb1) = online(&net.b[1], &url).await;
    let (_cc, mut ec) = Client::start(updater(&net.c[0], &url, 10200));
    wait_connected(&mut ec).await;
    people_until(&ca, &mut ea, |p| {
        announces(p, &b0, "update-v1") && announces(p, &c0, "update-v1")
    })
    .await;

    let store = net.server.relay.store();
    store.set_link(&net.alice, &net.carol, false, 3).await.unwrap();
    ca.refresh_directory();
    people_until(&ca, &mut ea, |p| p.iter().all(|p| p.id != net.carol)).await;
    within(cb.shutdown()).await;

    let n = within(ca.offer_update("1.3.0", sha, false)).await.unwrap();
    assert_eq!(n, 1, "le téléphone de Bob ; ni son ordinateur, ni Carol, qui n'est plus liée");
    let waiting = store.pending(&b0, 0, 10, 0).await.unwrap();
    assert_eq!(waiting.len(), 1);
    assert!(!String::from_utf8_lossy(&waiting[0].envelope).contains("1.3.0"), "chiffrée");
    assert!(store.pending(&c0, 0, 10, 0).await.unwrap().is_empty());

    let evil = proxy(
        &net.server,
        Arc::new(|dir, frame| if dir == Dir::ToClient { flip_payload(frame) } else { frame }),
    )
    .await;
    let (cb, mut eb) = Client::start(updater(&net.b[0], &evil, 10200));
    wait_for(&mut eb, |e| matches!(e, Event::Rejected { .. })).await;
    within(cb.shutdown()).await;
    assert_eq!(net.b[0].keyring.load_updates().unwrap(), ot_core::Updates::default());

    let n = within(ca.offer_update("1.3.0", sha, true)).await.unwrap();
    assert_eq!(n, 1, "proposée à nouveau à l'appareil en retard");
    let (cb, mut eb) = Client::start(updater(&net.b[0], &url, 10200));
    let got = wait_for(&mut eb, |e| matches!(e, Event::UpdateOffered { .. })).await;
    let Event::UpdateOffered { version, sha256 } = got else { unreachable!() };
    assert_eq!((version.as_str(), sha256), ("1.3.0", sha));
    no_message(&mut eb1, std::time::Duration::from_millis(200)).await;
    no_message(&mut ec, std::time::Duration::from_millis(200)).await;

    within(cb.shutdown()).await;
    let (_cb, mut eb) = Client::start(updater(&net.b[0], &url, 10300));
    wait_connected(&mut eb).await;
    people_until(&ca, &mut ea, |p| announces(p, &b0, "android-10300")).await;
    let users = within(ca.users()).await.unwrap();
    let phone = users.iter().flat_map(|u| &u.devices).find(|d| d.id == b0).unwrap();
    let builds: Vec<_> = phone.features.iter().filter_map(|f| f.android_build_of()).collect();
    assert_eq!(builds, [10300], "l'admin voit la version installée");
    assert_eq!(within(ca.offer_update("1.3.0", sha, true)).await.unwrap(), 0, "à jour");
}
