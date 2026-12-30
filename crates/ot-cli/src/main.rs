mod bridge;
mod files;
mod otp;
mod pair;
mod people;

use std::io::{IsTerminal, Read};
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use anyhow::{Context, Result, anyhow, bail};
use clap::{Parser, Subcommand};
use ot_core::proto::Feature;
use ot_core::{Client, ClientConfig, DeviceId, Event, Events, Identity, Target};
use time::UtcOffset;

use crate::files::{Config, Home};

const COMMAND_TIMEOUT: Duration = Duration::from_secs(15);

#[derive(Parser)]
#[command(about = "OldTown sur un serveur : créer le premier appareil, tenir un service")]
#[command(name = "ot", version)]
struct Cli {
    #[arg(help = "Dossier de cet appareil (par défaut celui de l'OS)")]
    #[arg(long, global = true, env = "OT_HOME")]
    home: Option<PathBuf>,
    #[command(subcommand)]
    command: Command,
}

#[derive(Subcommand)]
enum Command {
    #[command(about = "Crée la clé de l'appareil et la configuration, ou les met à jour")]
    Init {
        #[arg(help = "URL du relais, ex. ws://relais:7878")]
        #[arg(long)]
        server: Option<String>,
        #[arg(help = "Nom de cet appareil")]
        #[arg(long)]
        name: Option<String>,
        #[arg(help = "Identifiant renvoyé par `ot-server device add`")]
        #[arg(long)]
        device_id: Option<String>,
        #[arg(help = "Remplace la clé existante : l'appareil sera à réenregistrer")]
        #[arg(long)]
        force: bool,
    },
    #[command(about = "Groupe d'appareils")]
    #[command(subcommand)]
    Group(GroupCommand),
    #[command(about = "Appairage")]
    #[command(subcommand)]
    Pair(PairCommand),
    #[command(about = "Envoie un texte à une personne (lu sur l'entrée standard si absent)")]
    Send {
        #[arg(help = "Personne destinataire (nom ou identifiant)")]
        #[arg(long)]
        to_user: String,
        text: Vec<String>,
    },
    #[command(about = "Relaie à des personnes les codes lus par otp-relay, jusqu'à l'arrêt")]
    OtpBridge {
        #[arg(
            help = "Personne destinataire (nom ou identifiant), répétable ; dans `OT_OTP_TO_USER`, séparées par des virgules"
        )]
        #[arg(long, env = "OT_OTP_TO_USER", value_delimiter = ',')]
        to_user: Vec<String>,
        #[arg(
            help = "Socket d'otp-relay (par défaut `$XDG_RUNTIME_DIR/otp-relay/otp-relay.sock`)"
        )]
        #[arg(long)]
        socket: Option<PathBuf>,
        #[arg(help = "Confiance minimale d'un code (0 à 1)")]
        #[arg(long, default_value_t = 0.6)]
        min_confidence: f64,
    },
}

#[derive(Subcommand)]
enum GroupCommand {
    #[command(about = "Crée le groupe sur le premier appareil")]
    Init {
        #[arg(help = "Remplace un groupe existant : les autres appareils seront à réappairer")]
        #[arg(long)]
        force: bool,
    },
}

#[derive(Subcommand)]
enum PairCommand {
    #[command(about = "Ajoute un appareil au groupe : affiche un code, attend sa demande")]
    New {
        #[arg(help = "Affiche aussi le QR code, à scanner avec le téléphone")]
        #[arg(long)]
        qr: bool,
    },
    #[command(about = "Ajoute cette machine à un service : affiche un QR code, attend l'admin")]
    Join {
        #[arg(help = "URL du relais, ex. wss://relais:7878")]
        #[arg(long)]
        server: String,
        #[arg(help = "Nom de cet appareil")]
        #[arg(long)]
        name: String,
        #[arg(help = "Obligatoire : l'admin scanne le QR code affiché")]
        #[arg(long, required = true)]
        qr: bool,
        #[arg(help = "Obligatoire : l'appareil rejoint un service, pas un groupe")]
        #[arg(long, required = true)]
        service: bool,
        #[arg(help = "Repart de zéro si cet appareil est déjà enregistré")]
        #[arg(long)]
        force: bool,
    },
}

fn main() -> Result<()> {
    let offset = UtcOffset::current_local_offset().unwrap_or(UtcOffset::UTC);
    let cli = Cli::parse();
    let home = Home::locate(cli.home)?;
    tokio::runtime::Builder::new_multi_thread().enable_all().build()?.block_on(async move {
        match cli.command {
            Command::Init { server, name, device_id, force } => {
                init(&home, server, name, device_id, force)
            }
            Command::Group(GroupCommand::Init { force }) => group_init(&home, force),
            Command::Pair(PairCommand::New { qr }) => pair::new(&home, qr, offset).await,
            Command::Pair(PairCommand::Join { server, name, force, .. }) => {
                pair::join_service(&home, server, &name, force).await
            }
            Command::Send { to_user, text } => send(&home, &to_user, text).await,
            Command::OtpBridge { to_user, socket, min_confidence } => {
                bridge::run(&home, to_user, socket, min_confidence).await
            }
        }
    })
}

fn init(
    home: &Home,
    server: Option<String>,
    name: Option<String>,
    device_id: Option<String>,
    force: bool,
) -> Result<()> {
    let existing = home.load_config()?;
    let server_url = server
        .or_else(|| existing.as_ref().map(|c| c.server_url.clone()))
        .context("--server est requis au premier lancement")?;
    let device_name = name
        .or_else(|| existing.as_ref().map(|c| c.device_name.clone()))
        .context("--name est requis au premier lancement")?;

    let new_key = force || !home.has_key();
    let identity = if new_key {
        home.reset_group()?;
        let id = Identity::generate();
        home.save_key(&id)?;
        id
    } else {
        home.load_key()?
    };
    ot_core::ensure_exchange_key(&home.keyring())?;
    let device_id = match device_id {
        Some(id) => Some(id.parse().map_err(|e| anyhow!("{e}"))?),
        None if new_key => None,
        None => existing.as_ref().and_then(|c| c.device_id.clone()),
    };
    let registered = device_id.is_some();
    let role = existing.as_ref().and_then(|c| c.role);
    home.save_config(&Config { server_url, device_name: device_name.clone(), device_id, role })?;

    println!("Configuration : {}", home.path().display());
    println!("Clé publique  : {}", identity.public_key_b64());
    if !registered {
        println!();
        println!("Enregistrer ce premier appareil sur le relais :");
        println!("  sudo -u ot-relay ot-server --db /var/lib/ot-relay/ot.db \\");
        println!("    device add {device_name} {}", identity.public_key_b64());
        println!("puis ici : ot init --device-id <identifiant affiché> && ot group init");
    }
    Ok(())
}

fn group_init(home: &Home, force: bool) -> Result<()> {
    let (config, device_id) = registered(home)?;
    let identity = home.load_key()?;
    ot_core::init_group(&home.keyring(), &device_id, &config.device_name, &identity, force)?;
    println!("Groupe créé, seul membre : {}", config.device_name);
    println!("Ajouter le téléphone : ot pair new --qr");
    Ok(())
}

async fn send(home: &Home, to_user: &str, text: Vec<String>) -> Result<()> {
    let body = if text.is_empty() {
        if std::io::stdin().is_terminal() {
            bail!("rien à envoyer : donner un texte ou passer par l'entrée standard");
        }
        let mut s = String::new();
        std::io::stdin().read_to_string(&mut s)?;
        s.trim_end_matches('\n').to_owned()
    } else {
        text.join(" ")
    };
    if body.is_empty() {
        bail!("texte vide");
    }
    let content = ot_core::classify(&body);
    let (client, mut events) = start(home)?;
    let sent = async {
        connected(&mut events).await?;
        let people = within(client.fresh_directory()).await?;
        let user = people::find(&people, to_user)?.id.clone();
        within(client.send_to(Target::Person { user }, &content)).await
    }
    .await;
    client.shutdown().await;
    eprintln!("envoyé ({})", sent?.msg_id);
    Ok(())
}

fn registered(home: &Home) -> Result<(Config, DeviceId)> {
    let config = home.load_config()?.context("appareil non configuré : lancer `ot init`")?;
    let device_id = config.device_id.clone().context("appareil non enregistré : voir `ot init`")?;
    Ok((config, device_id))
}

fn client_config(home: &Home) -> Result<ClientConfig> {
    let (config, device_id) = registered(home)?;
    let mut client =
        ClientConfig::new(config.server_url, device_id, home.load_key()?, Arc::new(home.keyring()));
    client.features = vec![Feature::post_v1(), Feature::reply_v1()];
    Ok(client)
}

fn start(home: &Home) -> Result<(Client, Events)> {
    Ok(Client::start(client_config(home)?))
}

async fn connected(events: &mut Events) -> Result<()> {
    let wait = async {
        loop {
            match events.next().await {
                Some(Event::Connected { .. }) => return Ok(()),
                Some(Event::AuthFailed { message, .. }) => {
                    bail!("authentification refusée : {message}")
                }
                Some(Event::Disconnected { reason }) => {
                    eprintln!("connexion impossible : {reason}")
                }
                Some(Event::KeyringError { message }) => eprintln!("{message}"),
                Some(_) => {}
                None => bail!("client arrêté"),
            }
        }
    };
    tokio::time::timeout(COMMAND_TIMEOUT, wait).await.context("relais injoignable")?
}

async fn within<T, E: std::error::Error + Send + Sync + 'static>(
    fut: impl Future<Output = Result<T, E>>,
) -> Result<T> {
    Ok(tokio::time::timeout(COMMAND_TIMEOUT, fut).await.context("pas de réponse du relais")??)
}
