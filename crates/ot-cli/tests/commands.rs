mod common;

use common::*;
use ot_peer::Peer;

#[tokio::test]
async fn first_device_opens_the_group_to_a_phone() {
    let root = tempfile::tempdir().unwrap();
    let (store, url) = relay(root.path()).await;
    let home = root.path().join("ot");
    let err = ot_fails(&home, &["pair", "new"]).await;
    assert!(err.contains("ot init"), "{err}");

    let out = ot(&home, &["init", "--server", &url, "--name", "relais"]).await;
    let key = out.lines().find_map(|l| l.strip_prefix("Clé publique  : ")).unwrap();
    let id = register(&store, "relais", key).await;
    ot(&home, &["init", "--device-id", id.as_str()]).await;
    let err = ot_fails(&home, &["pair", "new"]).await;
    assert!(err.contains("ot group init"), "{err}");
    ot(&home, &["group", "init"]).await;

    let (child, mut lines) = spawn(&home, &["pair", "new", "--qr"]);
    let code = line_with(&mut lines, "ot1-").await;
    line_with(&mut lines, "QR code").await;
    let phone = Peer::at(root.path().join("phone"));
    within(phone.join(code.trim(), &url, "phone")).await.unwrap();
    line_with(&mut lines, "« phone » a rejoint le groupe").await;
    finished(child).await;
}

#[tokio::test]
async fn service_writes_to_a_person() {
    let net = Net::start().await;
    let bob = net.invite("Bob").await;
    let notifier = net.service("Notifier", &["Bob"]).await;

    ot(&notifier, &["send", "--to-user", "Bob", "disque", "plein"]).await;
    let got = next(&bob).await;
    assert_eq!((&got["kind"], &got["body"]), (&"text".into(), &"disque plein".into()));
    assert_eq!((&got["from_user_name"], &got["from_service"]), (&"Notifier".into(), &true.into()));

    ot_reading(&notifier, &["send", "--to-user", "Bob"], "deux\nlignes\n").await;
    assert_eq!(next(&bob).await["body"], "deux\nlignes");

    let err = ot_fails(&notifier, &["send", "--to-user", "Carol", "perdu"]).await;
    assert!(err.contains("personne introuvable : Carol"), "{err}");
    let err = ot_fails(&notifier, &["send", "--to-user", "Bob"]).await;
    assert!(err.contains("texte vide"), "{err}");
}
