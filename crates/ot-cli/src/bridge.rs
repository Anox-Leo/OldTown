use std::path::{Path, PathBuf};
use std::time::Duration;

use anyhow::{Context, Result, bail};
use ot_core::{Client, Event, Events, Otp};
use time::OffsetDateTime;
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::net::UnixStream;

use crate::files::Home;
use crate::{COMMAND_TIMEOUT, otp, people, start};

const MAX_BACKOFF: Duration = Duration::from_secs(60);

pub async fn run(
    home: &Home,
    to_user: Vec<String>,
    socket: Option<PathBuf>,
    min_confidence: f64,
) -> Result<()> {
    if !(0.0..=1.0).contains(&min_confidence) {
        bail!("--min-confidence doit être compris entre 0 et 1");
    }
    let names: Vec<String> =
        to_user.iter().map(|n| n.trim().to_owned()).filter(|n| !n.is_empty()).collect();
    if names.is_empty() {
        bail!("aucun destinataire : --to-user (ou OT_OTP_TO_USER)");
    }
    let socket = match socket {
        Some(path) => path,
        None => otp::default_socket()?,
    };

    let (client, events) = start(home)?;
    if let Err(e) = check_names(&client, &names).await {
        client.shutdown().await;
        return Err(e);
    }
    tokio::spawn(log(events));

    let mut sent = home.load_otp_sent();
    let mut backoff = Duration::from_secs(1);
    loop {
        let session =
            session(home, &client, &socket, &names, min_confidence, &mut sent, &mut backoff);
        let result = tokio::select! {
            r = session => r,
            _ = tokio::signal::ctrl_c() => break,
        };
        match result {
            Ok(()) => eprintln!("otp-relay : connexion fermée"),
            Err(e) => eprintln!("otp-relay : {e:#}"),
        }
        eprintln!("otp-relay : nouvel essai dans {} s", backoff.as_secs());
        tokio::select! {
            () = tokio::time::sleep(backoff) => {}
            _ = tokio::signal::ctrl_c() => break,
        }
        backoff = (backoff * 2).min(MAX_BACKOFF);
    }
    client.shutdown().await;
    Ok(())
}

async fn check_names(client: &Client, names: &[String]) -> Result<()> {
    match tokio::time::timeout(COMMAND_TIMEOUT, client.fresh_directory()).await {
        Ok(Ok(people)) => {
            for name in names {
                people::find(&people, name)?;
            }
        }
        Ok(Err(e)) => eprintln!("⚠ annuaire illisible : {e}"),
        Err(_) => eprintln!("⚠ relais injoignable : les noms seront vérifiés au premier code"),
    }
    Ok(())
}

async fn log(mut events: Events) {
    while let Some(event) = events.next().await {
        match event {
            Event::Connected { .. } => eprintln!("relais : connecté"),
            Event::Disconnected { reason } => {
                eprintln!("relais : déconnecté ({reason}) ; nouvel essai…")
            }
            Event::AuthFailed { message, .. } => {
                eprintln!("relais : authentification refusée : {message}")
            }
            Event::KeyringError { message } => eprintln!("⚠ {message}"),
            _ => {}
        }
    }
}

async fn session(
    home: &Home,
    client: &Client,
    socket: &Path,
    names: &[String],
    min_confidence: f64,
    sent: &mut otp::Sent,
    backoff: &mut Duration,
) -> Result<()> {
    let stream = UnixStream::connect(socket)
        .await
        .with_context(|| format!("socket {} injoignable", socket.display()))?;
    *backoff = Duration::from_secs(1);
    let mut lines = BufReader::new(stream).lines();
    while let Some(line) = lines.next_line().await? {
        let ev = match otp::Line::parse(&line) {
            Err(e) => {
                eprintln!("otp-relay : ligne illisible (colonne {})", e.column());
                continue;
            }
            Ok(otp::Line::Hello { protocol }) => {
                if protocol != otp::PROTOCOL {
                    eprintln!(
                        "⚠ otp-relay parle le protocole {protocol}, ce pont attend le {}",
                        otp::PROTOCOL
                    );
                }
                continue;
            }
            Ok(otp::Line::Status { state }) => {
                eprintln!("otp-relay : IMAP {state}");
                continue;
            }
            Ok(otp::Line::Other) => continue,
            Ok(otp::Line::Otp(ev)) => ev,
        };
        let now = OffsetDateTime::now_utc();
        sent.prune(now);
        let code = match otp::judge(&ev, now, min_confidence, sent) {
            otp::Verdict::Send(code) => code,
            otp::Verdict::AlreadySent => continue,
            otp::Verdict::Skip(why) => {
                eprintln!("code de {} ignoré : {why}", ev.domain());
                continue;
            }
        };
        sent.insert(ev.id.clone(), code.expires_at);
        if let Err(e) = home.save_otp_sent(sent) {
            eprintln!("⚠ codes envoyés non sauvegardés : {e:#}");
        }
        tokio::spawn(send(client.clone(), names.to_vec(), code));
    }
    Ok(())
}

async fn send(client: Client, names: Vec<String>, code: Otp) {
    let domain = code.sender_domain.clone();
    let left = code.expires_at - OffsetDateTime::now_utc().unix_timestamp();
    let send = async {
        let people = client.fresh_directory().await?;
        let users = people::otp_recipients(&people, &names);
        if users.is_empty() {
            bail!("aucune des personnes de --to-user n'est joignable");
        }
        client.send_otp_to(&users, &code).await?;
        anyhow::Ok(())
    };
    let wait = Duration::from_secs(u64::try_from(left).unwrap_or(0).max(1));
    match tokio::time::timeout(wait, send).await {
        Ok(Ok(())) => eprintln!("code de {domain} envoyé"),
        Ok(Err(e)) => eprintln!("⚠ code de {domain} non envoyé : {e:#}"),
        Err(_) => eprintln!("⚠ code de {domain} expiré avant d'atteindre le relais"),
    }
}
