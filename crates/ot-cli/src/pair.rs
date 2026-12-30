use std::time::Duration;

use anyhow::{Context, Result, anyhow, bail};
use ot_core::{Backoff, Client, DeviceId, Event, Events, Identity, PairUri, Role, UserId};
use time::macros::format_description;
use time::{OffsetDateTime, UtcOffset};

use crate::files::{Config, Home};
use crate::{client_config, connected, registered, start, within};

const TIMEOUT: Duration = Duration::from_secs(10 * 60);

pub async fn new(home: &Home, qr: bool, offset: UtcOffset) -> Result<()> {
    let (config, _) = registered(home)?;
    if ot_core::group_info(&home.keyring())?.is_none() {
        bail!(ot_core::ClientError::NoGroup);
    }
    let (client, mut events) = start(home)?;
    let paired = async {
        connected(&mut events).await?;
        let invitation = within(client.pair_create()).await?;
        let until = invitation
            .expires_at
            .to_offset(offset)
            .format(&format_description!("[hour]:[minute]"))?;
        println!("Code d'appairage, valable jusqu'à {until} et une seule fois. Il contient un");
        println!("secret : le transmettre par un canal de confiance.");
        println!();
        println!("  {}", invitation.code);
        if qr {
            println!();
            println!("Ou scanner ce QR code avec l'appli Android :");
            let uri = PairUri { server_url: config.server_url, code: invitation.code };
            print_qr(&uri.encode())?;
        }
        let left = Duration::try_from(invitation.expires_at - OffsetDateTime::now_utc())
            .unwrap_or(Duration::ZERO)
            .min(TIMEOUT);
        tokio::time::timeout(left, completed(&mut events))
            .await
            .context("code expiré sans demande d'appairage")?
    }
    .await;
    client.shutdown().await;
    println!("« {} » a rejoint le groupe.", paired?);
    Ok(())
}

pub async fn join_service(home: &Home, server: String, name: &str, force: bool) -> Result<()> {
    if let Some(Config { device_id: Some(id), .. }) = home.load_config()?
        && !force
    {
        bail!("cet appareil est déjà enregistré ({id}) ; --force pour repartir de zéro");
    }
    let name = name.trim();
    if !ot_core::valid_device_name(name) {
        bail!("nom invalide : 1 à 64 caractères imprimables");
    }
    home.reset_group()?;
    home.save_key(&Identity::generate())?;
    home.save_config(&Config {
        server_url: server,
        device_name: name.to_owned(),
        device_id: Some(DeviceId::generate()),
        role: Some(Role::Service),
    })?;

    let mut config = client_config(home)?;
    config.backoff = Backoff { initial: Duration::from_secs(1), max: Duration::from_secs(3) };
    let (client, mut events) = Client::start(config);
    let added = async {
        let offer = within(client.pair_offer(name)).await?;
        print_qr(&offer)?;
        println!("Sur le téléphone de l'admin : Administration, « Service », puis scanner :");
        println!("  {offer}");
        println!();
        println!("En attente de l'admin (10 minutes au plus)…");
        tokio::time::timeout(TIMEOUT, joined(&mut events)).await.map_err(|_| {
            anyhow!("aucun admin en 10 minutes : relancer `ot pair join --qr --service --force`")
        })?
    }
    .await;
    client.shutdown().await;
    println!("Appareil de service « {name} » ajouté (personne {}).", added?);
    Ok(())
}

async fn completed(events: &mut Events) -> Result<String> {
    loop {
        match events.next().await {
            Some(Event::PairingCompleted { name, .. }) => return Ok(name),
            Some(event) => warn(&event),
            None => bail!("client arrêté"),
        }
    }
}

async fn joined(events: &mut Events) -> Result<UserId> {
    loop {
        match events.next().await {
            Some(Event::Joined { user, .. }) => return Ok(user),
            Some(Event::InviteFailed { reason }) => {
                bail!("bienvenue de l'admin refusée : {reason}")
            }
            Some(event) => warn(&event),
            None => bail!("client arrêté"),
        }
    }
}

fn warn(event: &Event) {
    match event {
        Event::Rejected { reason, .. } => eprintln!("⚠ message rejeté : {reason}"),
        Event::DirectoryRejected { reason, .. } => eprintln!("⚠ annuaire : {reason}"),
        Event::KeyringError { message } => eprintln!("⚠ {message}"),
        _ => {}
    }
}

fn print_qr(text: &str) -> Result<()> {
    use qrcode::render::unicode::Dense1x2;
    let code = qrcode::QrCode::new(text.as_bytes())
        .map_err(|e| anyhow!("texte trop long pour un QR code : {e}"))?;
    let image = code
        .render::<Dense1x2>()
        .dark_color(Dense1x2::Light)
        .light_color(Dense1x2::Dark)
        .quiet_zone(true)
        .build();
    println!("{image}");
    Ok(())
}
