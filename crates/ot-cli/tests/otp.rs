mod common;

use std::os::unix::fs::PermissionsExt;
use std::path::Path;
use std::process::Stdio;

use common::*;
use time::format_description::well_known::Rfc3339;
use time::{Duration, OffsetDateTime};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::UnixListener;
use tokio::process::{Child, Command};

fn otp_line(id: &str, code: &str, left: Duration) -> String {
    let expires_at = (OffsetDateTime::now_utc() + left).format(&Rfc3339).unwrap();
    format!(
        r#"{{"type":"otp","id":"{id}","code":"{code}","display":"G-{code}","confidence":1.0,"sender":{{"name":"Google","address":"noreply@google.com","domain":"google.com"}},"sender_verified":true,"auth":{{"dmarc":"pass"}},"to":"moi@example.org","subject":"code","received_at":"2026-11-02T14:03:11.000Z","detected_at":"2026-11-02T14:03:11.042Z","expires_at":"{expires_at}","source":{{"mailbox":"INBOX","uid":1}}}}"#
    )
}

fn otp_relay(socket: &Path, codes: Vec<String>) {
    let listener = UnixListener::bind(socket).unwrap();
    tokio::spawn(async move {
        let (mut stream, _) = listener.accept().await.unwrap();
        let hello = r#"{"type":"hello","protocol":1,"daemon":"otp-relay/test"}"#.to_owned();
        let status = r#"{"type":"status","state":"connected","detail":"","since":"x"}"#.to_owned();
        for line in [hello, status].into_iter().chain(codes) {
            stream.write_all(format!("{line}\n").as_bytes()).await.unwrap();
        }
        std::future::pending::<()>().await;
    });
}

fn bridge(home: &Path, socket: &Path, people: &str) -> Child {
    Command::new(env!("CARGO_BIN_EXE_ot"))
        .arg("--home")
        .arg(home)
        .args(["otp-bridge", "--socket"])
        .arg(socket)
        .env("OT_OTP_TO_USER", people)
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .unwrap()
}

#[tokio::test]
async fn bridge_relays_codes_to_people_and_skips_who_muted_it() {
    let net = Net::start().await;
    let bob = net.invite("Bob").await;
    let carol = net.invite("Carol").await;
    let notifier = net.service("Notifier", &["Alice", "Bob", "Carol"]).await;
    within(carol.mute("Notifier")).await.unwrap();

    let err = ot_fails(&notifier, &["otp-bridge"]).await;
    assert!(err.contains("aucun destinataire"), "{err}");
    let err = ot_fails(&notifier, &["otp-bridge", "--to-user", "Dave", "--socket", "x"]).await;
    assert!(err.contains("personne introuvable : Dave"), "{err}");

    let socket = net.root.path().join("otp-relay.sock");
    let codes = vec![
        otp_line("old", "111111", Duration::minutes(-1)),
        otp_line("new", "482913", Duration::minutes(10)),
    ];
    otp_relay(&socket, codes);
    let mut bridge = bridge(&notifier, &socket, "Alice,Bob,Carol");
    for peer in [&net.alice, &bob] {
        let got = next(peer).await;
        assert_eq!((&got["kind"], &got["code"]), (&"otp".into(), &"482913".into()), "{got}");
        assert_eq!(
            (&got["display"], &got["sender_domain"]),
            (&"G-482913".into(), &"google.com".into())
        );
        assert_eq!(got["sender_verified"], true);
        assert_eq!(got["from_user_name"], "Notifier");
        assert_eq!((&got["from_service"], &got["auto_fill"]), (&true.into(), &true.into()));
    }

    let mut err = BufReader::new(bridge.stderr.take().unwrap()).lines();
    let mut log = String::new();
    within(async {
        while !log.contains("envoyé") {
            log += &err.next_line().await.unwrap().expect("pont arrêté");
            log.push('\n');
        }
    })
    .await;
    assert!(log.contains("code de google.com ignoré : expiré"), "{log}");
    assert!(log.contains("a coupé ce service : sautée"), "{log}");
    assert!(log.contains("usr_") && !log.contains("482913"), "{log}");

    let sent = notifier.join("otp-sent.json");
    let text = std::fs::read_to_string(&sent).unwrap();
    assert!(text.contains("\"new\"") && !text.contains("\"old\""), "{text}");
    assert_eq!(std::fs::metadata(&sent).unwrap().permissions().mode() & 0o777, 0o600);
}
