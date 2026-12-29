mod common;

use std::time::Duration;

use tempfile::TempDir;

use common::{
    admin, finished, invite, line_starting, ot, ot_fails, ot_stdout, relay, service, spawn,
};

async fn received(home: &std::path::Path) -> serde_json::Value {
    let (_listen, mut lines) = spawn(home, &["listen", "--json"]);
    let line = tokio::time::timeout(Duration::from_secs(20), line_starting(&mut lines, "{"))
        .await
        .expect("message reçu");
    serde_json::from_str(&line).unwrap()
}

#[tokio::test(flavor = "multi_thread")]
async fn the_link_of_an_earlier_version_still_lets_in() {
    let root = TempDir::new().unwrap();
    let (store, url) = relay(root.path()).await;
    let alice = admin(&store, root.path(), &url).await;
    let (child, mut lines) = spawn(&alice, &["admin", "invite", "Bob", "--link", "Alice"]);
    let link = line_starting(&mut lines, ot_core::INVITE_PAGE).await;
    assert!(link.ends_with("&h=Alice&g=Bob"), "{link}");
    let bob = root.path().join("bob-cli");

    let cut = ot_fails(&bob, &["invite", "join", ot_core::INVITE_PAGE, "--name", "bob-cli"]).await;
    assert!(cut.contains("incomplet"), "{cut}");
    let (_, query) = link.split_once('#').unwrap();
    let (query, _) = query.split_once("&h=").unwrap();
    let uri = format!("{}{query}", ot_core::INVITE_URI_PREFIX);
    ot(&bob, &["invite", "join", &uri, "--name", "bob-cli"]).await;
    finished(child).await;
    let seen = ot_stdout(&bob, &["users"]).await;
    assert!(seen.contains("Alice (admin)") && seen.contains("bob-cli"), "{seen}");
}

#[tokio::test]
async fn people_are_invited_talk_and_are_administered() {
    let root = TempDir::new().unwrap();
    let (store, url) = relay(root.path()).await;
    let alice = admin(&store, root.path(), &url).await;
    let again = ot_fails(&alice, &["admin", "init"]).await;
    assert!(again.contains("déjà publié"), "{again}");

    let bob = invite(&alice, root.path(), "Bob", &["Alice"], "bob-cli").await;

    let seen = ot_stdout(&bob, &["users"]).await;
    assert!(seen.contains("Alice (admin)") && seen.contains("Bob  "), "{seen}");
    assert!(seen.contains("(moi)") && seen.contains("bob-cli"), "{seen}");
    let seen = ot_stdout(&alice, &["users"]).await;
    assert!(seen.contains("Bob  ") && seen.contains("par défaut"), "{seen}");
    let mine = ot_stdout(&bob, &["devices"]).await;
    assert!(mine.contains("Personne : Bob (membre"), "{mine}");

    ot(&alice, &["send", "--to-user", "Bob", "bonjour", "Bob"]).await;
    let got = received(&bob).await;
    assert_eq!(got["body"], "bonjour Bob", "{got}");
    assert_eq!(got["from_user_name"], "Alice");
    assert_eq!(got["from_name"], "Alice/alice-laptop");
    ot(&bob, &["send", "--to-user", "Alice", "merci"]).await;
    let got = received(&alice).await;
    assert_eq!((&got["body"], &got["from_user_name"]), (&"merci".into(), &"Bob".into()), "{got}");

    let path = root.path().join("note.txt");
    std::fs::write(&path, b"contenu du fichier").unwrap();
    let second = root.path().join("photo.jpg");
    std::fs::write(&second, b"pas vraiment une photo").unwrap();
    let (first, other) = (path.to_str().unwrap(), second.to_str().unwrap());
    ot(&alice, &["send", "--file", first, "--file", other, "--to-user", "Bob", "deux", "pièces"])
        .await;
    let got = received(&bob).await;
    assert_eq!((&got["kind"], &got["text"]), (&"post".into(), &"deux pièces".into()), "{got}");
    assert_eq!(got["from_user_name"], "Alice");
    let files = got["files"].as_array().unwrap();
    assert_eq!(files.len(), 2, "un seul message pour les deux fichiers : {got}");
    assert_eq!((&files[0]["name"], &files[1]["name"]), (&"note.txt".into(), &"photo.jpg".into()));
    let dir = root.path().join("reçus");
    std::fs::create_dir(&dir).unwrap();
    for f in files {
        ot(&bob, &["download", f["blob_id"].as_str().unwrap(), "--to", dir.to_str().unwrap()])
            .await;
    }
    assert_eq!(std::fs::read(dir.join("note.txt")).unwrap(), b"contenu du fichier");
    assert_eq!(std::fs::read(dir.join("photo.jpg")).unwrap(), b"pas vraiment une photo");

    let err = ot_fails(&alice, &["send", "--to-user", "Carol", "x"]).await;
    assert!(err.contains("personne introuvable") && err.contains("Bob"), "{err}");
    let err = ot_fails(&alice, &["send", "--to-user", "Bob", "--device", "bob-cli", "x"]).await;
    assert!(err.contains("--device"), "plus de choix d'appareil : {err}");
    let err = ot_fails(&alice, &["send", "--to", "alice-laptop", "--to-user", "Bob", "x"]).await;
    assert!(err.contains("--to-user"), "{err}");
    let err = ot_fails(&alice, &["send", "à tous"]).await;
    assert!(err.contains("aucun destinataire") && err.contains("--to-user"), "{err}");
    let err = ot_fails(&alice, &["send", "--file", path.to_str().unwrap()]).await;
    assert!(err.contains("aucun destinataire"), "{err}");

    let all = ot_stdout(&alice, &["admin", "users"]).await;
    assert!(all.contains("Bob (membre)") && all.contains("→ Alice"), "{all}");
    ot(&alice, &["device", "default", "bob-cli"]).await;
    ot(&alice, &["device", "reachable", "bob-cli", "off"]).await;
    let err = ot_fails(&alice, &["device", "default", "bob-cli"]).await;
    assert!(err.contains("doit être joignable"), "{err}");
    let seen = ot_stdout(&bob, &["users"]).await;
    assert!(seen.lines().any(|l| l.contains("bob-cli") && l.contains("injoignable")), "{seen}");
    let seen = ot_stdout(&alice, &["users"]).await;
    assert!(!seen.contains("bob-cli"), "un appareil injoignable est caché aux autres : {seen}");
    ot(&alice, &["device", "reachable", "bob-cli", "on"]).await;
    ot(&bob, &["device", "kind", "bob-cli", "laptop"]).await;
    let seen = ot_stdout(&alice, &["users"]).await;
    let line = seen.lines().find(|l| l.contains("bob-cli")).unwrap();
    assert!(line.contains("portable") && line.contains("par défaut"), "{seen}");
    let err = ot_fails(&bob, &["device", "kind", "bob-cli", "toaster"]).await;
    assert!(err.contains("nature inconnue"), "{err}");
    ot(&bob, &["device", "rename", "bob-cli", "Ordi de Bob"]).await;
    let seen = ot_stdout(&alice, &["users"]).await;
    assert!(seen.contains("Ordi de Bob") && !seen.contains("bob-cli"), "{seen}");
    let mine = ot_stdout(&bob, &["group", "show"]).await;
    assert!(mine.contains("Ordi de Bob"), "roster local renommé : {mine}");
    assert!(mine.contains("Réseau "), "ancre à recopier : {mine}");
    let err = ot_fails(&bob, &["device", "rename", "Ordi de Bob", " espace"]).await;
    assert!(err.contains("nom invalide"), "{err}");
    let err = ot_fails(&alice, &["device", "rename", "Ordi de Bob", "x"]).await;
    assert!(err.contains("l'admin ne renomme que"), "{err}");
    ot(&alice, &["admin", "rename", "Bob", "Robert"]).await;
    let seen = ot_stdout(&bob, &["users"]).await;
    let starts = |p: &str| seen.lines().any(|l| l.starts_with(p));
    assert!(starts("Robert  ") && !starts("Bob  "), "{seen}");

    ot(&alice, &["admin", "link", "remove", "Robert", "Alice"]).await;
    let err = ot_fails(&bob, &["send", "--to-user", "Alice", "x"]).await;
    assert!(err.contains("hors réseau") || err.contains("aucun"), "{err}");
    ot(&alice, &["admin", "revoke", "Robert"]).await;
    let seen = ot_stdout(&alice, &["users"]).await;
    assert!(!seen.contains("Robert"), "{seen}");

    service(&alice, root.path(), &url, "Notifier", "notifier-1").await;
    ot(&alice, &["admin", "link", "add", "Notifier", "Alice"]).await;
    ot(&alice, &["device", "rename", "notifier-1", "relais-codes"]).await;
    let seen = ot_stdout(&alice, &["admin", "users"]).await;
    assert!(seen.contains("relais-codes") && !seen.contains("notifier-1"), "{seen}");
}
