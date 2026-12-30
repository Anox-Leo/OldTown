use std::net::{IpAddr, SocketAddr};
use std::path::{Path, PathBuf};
use std::time::Duration;

use anyhow::{Context, Result, bail};
use clap::{Args, Parser, Subcommand, ValueEnum};
use ot_proto::b64;
use ot_server::limits::LimitsConfig;
use ot_server::store::Store;
use ot_server::tls::Tls;
use ot_server::{Config, Relay, UserLimits, now_ms};
use time::OffsetDateTime;
use time::format_description::well_known::Rfc3339;
use tracing_subscriber::EnvFilter;

#[derive(Parser)]
#[command(about = "Serveur relais OldTown")]
#[command(version)]
struct Cli {
    #[arg(help = "Fichier de la base SQLite")]
    #[arg(long, env = "OT_DB", default_value = "ot.db", global = true)]
    db: PathBuf,
    #[command(subcommand)]
    command: Command,
}

#[derive(Subcommand)]
enum Command {
    #[command(about = "Lance le relais")]
    Serve(Box<ServeArgs>),
    #[command(about = "Gère les appareils autorisés")]
    #[command(subcommand)]
    Device(DeviceCommand),
    #[command(about = "Gère les messages stockés")]
    #[command(subcommand)]
    Messages(MessagesCommand),
    #[command(about = "Gère les personnes (recours par SSH, étape 10)")]
    #[command(subcommand)]
    User(UserCommand),
    #[command(about = "Gère le réseau des liens entre personnes")]
    #[command(subcommand)]
    Link(LinkCommand),
    #[command(about = "Recours de l'admin")]
    #[command(subcommand)]
    Admin(AdminCommand),
}

#[derive(Subcommand)]
enum UserCommand {
    #[command(about = "Liste les personnes, révoquées comprises, et leurs appareils actifs")]
    List,
    #[command(about = "Renomme une personne (nom ou identifiant)")]
    Rename { user: String, name: String },
    #[command(about = "Révoque une personne : ses appareils, ses liens, ses fichiers")]
    Revoke { user: String },
}

#[derive(Subcommand)]
enum LinkCommand {
    #[command(about = "Liste les liens (« A → B » : A peut écrire à B)")]
    List,
    #[command(
        about = "Retire le lien entre deux personnes (les deux sens ; depuis un service, son seul sens)"
    )]
    Remove { from: String, to: String },
}

#[derive(Subcommand)]
enum AdminCommand {
    #[command(
        about = "Oublie le certificat de l'admin après la perte de tous ses appareils : toutes les autres personnes sont à réinviter. Arrêter le relais avant"
    )]
    Reset {
        #[arg(help = "Confirme sans question (scripts)")]
        #[arg(long)]
        yes: bool,
    },
}

#[derive(Args)]
#[command(about = "Options de `ot-server serve`")]
struct ServeArgs {
    #[arg(
        help = "Adresse d'écoute : l'IP Tailscale du serveur, ou `127.0.0.1` derrière un frontal TLS (Caddy)"
    )]
    #[arg(long, env = "OT_LISTEN", default_value = "127.0.0.1:7878")]
    listen: SocketAddr,
    #[arg(
        help = "Adresse des routes d'administration (`/metrics`), à garder locale (ex. 127.0.0.1:7879). Sans elle, pas de métriques"
    )]
    #[arg(long, env = "OT_ADMIN_LISTEN")]
    admin_listen: Option<SocketAddr>,
    #[arg(
        help = "IP des frontaux (séparées par des virgules) dont on croit l'en-tête `X-Forwarded-For` pour connaître l'IP des clients"
    )]
    #[arg(long, env = "OT_TRUSTED_PROXY", value_delimiter = ',')]
    trusted_proxy: Vec<IpAddr>,
    #[arg(help = "Durée de vie d'un message non acquitté (ex. 7d, 24h)")]
    #[arg(long, env = "OT_TTL", default_value = "7d", value_parser = parse_duration)]
    ttl: Duration,
    #[arg(help = "Intervalle de purge")]
    #[arg(long, env = "OT_PURGE_INTERVAL", default_value = "10m", value_parser = parse_duration)]
    purge_interval: Duration,
    #[arg(help = "Format des logs")]
    #[arg(long, env = "OT_LOG_FORMAT", default_value = "text")]
    log_format: LogFormat,
    #[arg(
        help = "Certificat TLS (chaîne PEM) : le relais sert alors en `wss://`. Relu automatiquement quand il change (renouvellement)"
    )]
    #[arg(long, env = "OT_TLS_CERT", requires = "tls_key")]
    tls_cert: Option<PathBuf>,
    #[arg(help = "Clé privée TLS (PEM) du certificat")]
    #[arg(long, env = "OT_TLS_KEY", requires = "tls_cert")]
    tls_key: Option<PathBuf>,
    #[arg(
        help = "Dossier des fichiers en transit (morceaux chiffrés). Par défaut, `blobs/` à côté de la base"
    )]
    #[arg(long, env = "OT_BLOB_DIR")]
    blob_dir: Option<PathBuf>,
    #[arg(help = "Taille maximale d'un fichier (ex. 2G, 500M)")]
    #[arg(long, env = "OT_MAX_FILE_SIZE", default_value = "2G", value_parser = parse_size)]
    max_file_size: u64,
    #[arg(help = "Espace disque total des fichiers en transit")]
    #[arg(long, env = "OT_BLOB_QUOTA", default_value = "20G", value_parser = parse_size)]
    blob_quota: u64,
    #[arg(help = "Durée de vie d'un fichier déposé")]
    #[arg(long, env = "OT_BLOB_TTL", default_value = "48h", value_parser = parse_duration)]
    blob_ttl: Duration,
    #[arg(
        help = "Durée pendant laquelle un fichier retiré par tous ses destinataires reste téléchargeable"
    )]
    #[arg(long, env = "OT_BLOB_KEEP", default_value = "24h", value_parser = parse_duration)]
    blob_keep: Duration,
    #[arg(
        help = "Appareils actifs par membre (étape 10 ; l'admin et les services n'ont pas de limite propre)"
    )]
    #[arg(long, env = "OT_USER_MAX_DEVICES", default_value = "8")]
    user_max_devices: usize,
    #[arg(help = "Espace des fichiers en transit d'un membre ou d'un service")]
    #[arg(long, env = "OT_USER_BLOB_QUOTA", default_value = "2G", value_parser = parse_size)]
    user_blob_quota: u64,
    #[arg(help = "Envois (et publications de journal) par minute d'un membre ou d'un service")]
    #[arg(long, env = "OT_USER_SEND_RATE", default_value = "120")]
    user_send_rate: u32,
    #[arg(help = "Messages d'un membre ou d'un service en attente de livraison")]
    #[arg(long, env = "OT_USER_PENDING_QUOTA", default_value = "256M", value_parser = parse_size)]
    user_pending_quota: u64,
    #[arg(help = "Taille du journal de roster d'un membre ou d'un service")]
    #[arg(long, env = "OT_USER_LOG_QUOTA", default_value = "4M", value_parser = parse_size)]
    user_log_quota: u64,
}

#[derive(Subcommand)]
enum MessagesCommand {
    #[command(about = "Supprime les messages acquittés ou expirés (comme la purge périodique)")]
    Purge {
        #[arg(
            help = "Supprime tous les messages, livrés ou non, puis compacte la base (bascule vers le chiffrement). Arrêter le relais avant"
        )]
        #[arg(long)]
        all: bool,
    },
}

#[derive(Subcommand)]
enum DeviceCommand {
    #[command(about = "Enregistre un appareil à partir de la clé publique affichée par `ot init`")]
    Add { name: String, public_key: String },
    #[command(about = "Liste les appareils, révoqués compris")]
    List,
    #[command(about = "Révoque un appareil (nom ou identifiant)")]
    Revoke { device: String },
}

#[derive(Clone, Copy, ValueEnum)]
enum LogFormat {
    Text,
    Json,
}

#[tokio::main]
async fn main() -> Result<()> {
    let cli = Cli::parse();
    match cli.command {
        Command::Serve(args) => {
            let ServeArgs {
                listen,
                admin_listen,
                trusted_proxy,
                ttl,
                purge_interval,
                log_format,
                tls_cert,
                tls_key,
                blob_dir,
                max_file_size,
                blob_quota,
                blob_ttl,
                blob_keep,
                user_max_devices,
                user_blob_quota,
                user_send_rate,
                user_pending_quota,
                user_log_quota,
            } = *args;
            init_logs(log_format);
            let tls = tls_cert.zip(tls_key);
            let blob_dir = blob_dir.unwrap_or_else(|| default_blob_dir(&cli.db));
            let config = Config {
                ttl,
                purge_interval,
                blob_dir,
                max_file_size,
                blob_quota,
                blob_ttl,
                blob_keep,
                limits: LimitsConfig { trusted_proxies: trusted_proxy, ..LimitsConfig::default() },
                users: UserLimits {
                    max_devices: user_max_devices,
                    blob_quota: user_blob_quota,
                    send_rate: user_send_rate,
                    pending_quota: user_pending_quota,
                    log_quota: user_log_quota,
                    ..UserLimits::default()
                },
                ..Config::default()
            };
            serve(cli.db, listen, admin_listen, tls, config).await
        }
        Command::Device(cmd) => device(&cli.db, cmd).await,
        Command::Messages(cmd) => messages(&cli.db, cmd).await,
        Command::User(cmd) => user(&cli.db, cmd).await,
        Command::Link(cmd) => link(&cli.db, cmd).await,
        Command::Admin(cmd) => admin(&cli.db, cmd).await,
    }
}

fn init_logs(format: LogFormat) {
    let filter = EnvFilter::try_from_env("OT_LOG").unwrap_or_else(|_| EnvFilter::new("info"));
    let builder = tracing_subscriber::fmt().with_env_filter(filter);
    match format {
        LogFormat::Text => builder.init(),
        LogFormat::Json => builder.json().init(),
    }
}

async fn serve(
    db: PathBuf,
    listen: SocketAddr,
    admin_listen: Option<SocketAddr>,
    tls: Option<(PathBuf, PathBuf)>,
    config: Config,
) -> Result<()> {
    let tls = tls
        .map(|(cert, key)| {
            Tls::load(&cert, &key).with_context(|| format!("certificat TLS {}", cert.display()))
        })
        .transpose()?;
    let store = Store::open(&db).await.with_context(|| format!("ouverture de {}", db.display()))?;
    let listener = tokio::net::TcpListener::bind(listen)
        .await
        .with_context(|| format!("écoute sur {listen}"))?;
    let admin = match admin_listen {
        Some(addr) => Some(
            tokio::net::TcpListener::bind(addr)
                .await
                .with_context(|| format!("écoute d'administration sur {addr}"))?,
        ),
        None => None,
    };
    let scheme = if tls.is_some() { "wss" } else { "ws" };
    tracing::info!(
        %listen,
        scheme,
        db = %db.display(),
        ttl = ?config.ttl,
        blob_dir = %config.blob_dir.display(),
        admin = ?admin_listen,
        trusted_proxies = config.limits.trusted_proxies.len(),
        "relais démarré"
    );
    let relay = Relay::new(store.clone(), config);
    let admin = admin.map(|listener| {
        let relay = relay.clone();
        tokio::spawn(async move {
            if let Err(e) = ot_server::serve_admin(relay, listener, std::future::pending()).await {
                tracing::error!(error = %e, "routes d'administration arrêtées");
            }
        })
    });
    match tls {
        Some(tls) => ot_server::serve_tls(relay, listener, tls, shutdown_signal()).await?,
        None => ot_server::serve(relay, listener, shutdown_signal()).await?,
    }
    if let Some(admin) = admin {
        admin.abort();
    }
    store.close().await;
    tracing::info!("relais arrêté");
    Ok(())
}

async fn shutdown_signal() {
    let ctrl_c = tokio::signal::ctrl_c();
    #[cfg(unix)]
    {
        use tokio::signal::unix::{SignalKind, signal};
        let mut term = signal(SignalKind::terminate()).expect("gestionnaire SIGTERM");
        tokio::select! {
            _ = ctrl_c => {}
            _ = term.recv() => {}
        }
    }
    #[cfg(not(unix))]
    let _ = ctrl_c.await;
}

async fn device(db: &Path, cmd: DeviceCommand) -> Result<()> {
    let store = Store::open(db).await.with_context(|| format!("ouverture de {}", db.display()))?;
    match cmd {
        DeviceCommand::Add { name, public_key } => {
            let Some(key) = b64::decode_array::<32>(public_key.trim()) else {
                bail!("clé publique invalide : 32 octets en base64 attendus");
            };
            ed25519_dalek::VerifyingKey::from_bytes(&key)
                .context("ce n'est pas une clé publique Ed25519 valide")?;
            let d = store.add_device(name.trim(), &key, now_ms()).await?;
            println!("{}", d.id);
            eprintln!("Appareil « {} » ajouté. Sur l'appareil, lancer :", d.name);
            eprintln!("  ot init --device-id {}", d.id);
        }
        DeviceCommand::List => {
            let names: std::collections::HashMap<_, _> =
                store.users().await?.into_iter().map(|u| (u.id, u.name)).collect();
            for d in store.devices().await? {
                let owner = names.get(&d.user_id).map_or("?", String::as_str);
                println!(
                    "{}  {:<16} {:<12} {}  {}",
                    d.id,
                    d.name,
                    owner,
                    b64::encode(&d.public_key),
                    device_state(&d)
                );
            }
        }
        DeviceCommand::Revoke { device } => {
            let d = store.revoke_device(&device, now_ms()).await?;
            println!("{} révoqué", d.id);
            eprintln!("Une session déjà ouverte reste active jusqu'à sa prochaine reconnexion.");
        }
    }
    store.close().await;
    Ok(())
}

async fn messages(db: &Path, cmd: MessagesCommand) -> Result<()> {
    let store = Store::open(db).await.with_context(|| format!("ouverture de {}", db.display()))?;
    match cmd {
        MessagesCommand::Purge { all: true } => {
            let n = store.purge_all_messages().await?;
            println!("{n} message(s) supprimé(s), base compactée");
        }
        MessagesCommand::Purge { all: false } => {
            let stats = store.purge(now_ms()).await?;
            println!(
                "{} acquitté(s), {} expiré(s), {} jeton(s) d'appairage et {} invitation(s) supprimé(s)",
                stats.acked, stats.expired, stats.pairings, stats.invitations
            );
        }
    }
    store.close().await;
    Ok(())
}

fn device_state(d: &ot_server::store::Device) -> String {
    match d.revoked_at {
        Some(t) => format!("révoqué le {}", fmt_ms(t)),
        None => match d.last_seen_at {
            Some(t) => format!("vu le {}", fmt_ms(t)),
            None => "jamais connecté".into(),
        },
    }
}

async fn user(db: &Path, cmd: UserCommand) -> Result<()> {
    let store = Store::open(db).await.with_context(|| format!("ouverture de {}", db.display()))?;
    match cmd {
        UserCommand::List => {
            if let Some(network) = store.network().await? {
                println!("Réseau {network}");
            }
            for u in store.users().await? {
                let cert = if u.cert.is_some() { "certifiée" } else { "sans certificat" };
                println!(
                    "{}  {:<16} {:<7} {:<7} {}",
                    u.id,
                    u.name,
                    u.role.as_str(),
                    u.state.as_str(),
                    cert
                );
                for d in store.user_devices(&u.id).await? {
                    println!("    {}  {:<16} {}", d.id, d.name, device_state(&d));
                }
            }
        }
        UserCommand::Rename { user, name } => {
            let name = name.trim();
            if !ot_proto::valid_user_name(name) {
                bail!("nom invalide : 1 à {} caractères imprimables", ot_proto::MAX_NAME_CHARS);
            }
            let u = store.find_user(&user).await?;
            store.rename_user(&u.id, name).await?;
            println!("{} renommée « {name} »", u.id);
            eprintln!("Les clients verront le nouveau nom à leur prochaine connexion.");
        }
        UserCommand::Revoke { user } => {
            let u = store.find_user(&user).await?;
            let revoked = store.revoke_user(&u.id, now_ms()).await?;
            println!("{} révoquée ({} appareil(s))", u.id, revoked.devices.len());
            eprintln!(
                "Une session déjà ouverte reste active jusqu'à sa prochaine reconnexion ; \
                 les fichiers en transit sont effacés au prochain démarrage du relais."
            );
        }
    }
    store.close().await;
    Ok(())
}

async fn link(db: &Path, cmd: LinkCommand) -> Result<()> {
    let store = Store::open(db).await.with_context(|| format!("ouverture de {}", db.display()))?;
    match cmd {
        LinkCommand::List => {
            let names: std::collections::HashMap<_, _> =
                store.users().await?.into_iter().map(|u| (u.id, u.name)).collect();
            for l in store.links().await? {
                let name = |id| names.get(id).map_or("?", String::as_str);
                println!("{} → {}   ({} → {})", name(&l.from), name(&l.to), l.from, l.to);
            }
        }
        LinkCommand::Remove { from, to } => {
            let (a, b) = (store.find_user(&from).await?, store.find_user(&to).await?);
            store.set_link(&a.id, &b.id, false, now_ms()).await?;
            println!("lien {} → {} retiré", a.name, b.name);
        }
    }
    store.close().await;
    Ok(())
}

async fn admin(db: &Path, cmd: AdminCommand) -> Result<()> {
    let AdminCommand::Reset { yes } = cmd;
    let store = Store::open(db).await.with_context(|| format!("ouverture de {}", db.display()))?;
    if !yes {
        eprintln!(
            "L'admin perd son certificat : toutes les autres personnes passent en attente \
             et sont à réinviter, les services à recréer."
        );
        eprint!("Taper « reset » pour confirmer : ");
        let mut answer = String::new();
        std::io::stdin().read_line(&mut answer).context("lecture de la confirmation")?;
        if answer.trim() != "reset" {
            bail!("abandon : rien n'a changé");
        }
    }
    let n = store.admin_reset().await?;
    println!("certificat de l'admin oublié ; {n} personne(s) en attente");
    eprintln!(
        "Sur un appareil de l'admin : « Publier l'annuaire » dans les réglages, puis réinviter \
         chaque personne."
    );
    store.close().await;
    Ok(())
}

fn fmt_ms(ms: i64) -> String {
    OffsetDateTime::from_unix_timestamp_nanos(ms as i128 * 1_000_000)
        .ok()
        .and_then(|t| t.format(&Rfc3339).ok())
        .unwrap_or_else(|| ms.to_string())
}

fn default_blob_dir(db: &Path) -> PathBuf {
    db.parent().unwrap_or(Path::new("")).join("blobs")
}

fn parse_size(s: &str) -> Result<u64, String> {
    let split = s.find(|c: char| !c.is_ascii_digit()).unwrap_or(s.len());
    let (n, unit) = s.split_at(split);
    let n: u64 = n.parse().map_err(|_| format!("taille invalide : {s:?}"))?;
    let shift = match unit {
        "" => 0,
        "K" => 10,
        "M" => 20,
        "G" => 30,
        _ => return Err(format!("unité inconnue dans {s:?} (K, M, G)")),
    };
    n.checked_mul(1 << shift).ok_or_else(|| format!("taille trop grande : {s:?}"))
}

fn parse_duration(s: &str) -> Result<Duration, String> {
    let split = s.find(|c: char| !c.is_ascii_digit()).unwrap_or(s.len());
    let (n, unit) = s.split_at(split);
    let n: u64 = n.parse().map_err(|_| format!("durée invalide : {s:?}"))?;
    let ms = match unit {
        "ms" => 1,
        "s" | "" => 1_000,
        "m" => 60_000,
        "h" => 3_600_000,
        "d" => 86_400_000,
        _ => return Err(format!("unité inconnue dans {s:?} (ms, s, m, h, d)")),
    };
    Ok(Duration::from_millis(n * ms))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn durations() {
        assert_eq!(parse_duration("7d").unwrap(), Duration::from_secs(7 * 86_400));
        assert_eq!(parse_duration("10m").unwrap(), Duration::from_secs(600));
        assert_eq!(parse_duration("250ms").unwrap(), Duration::from_millis(250));
        assert_eq!(parse_duration("30").unwrap(), Duration::from_secs(30));
        assert!(parse_duration("3 jours").is_err());
        assert!(parse_duration("h").is_err());
    }

    #[test]
    fn sizes() {
        assert_eq!(parse_size("2G").unwrap(), 2 << 30);
        assert_eq!(parse_size("500M").unwrap(), 500 << 20);
        assert_eq!(parse_size("4096").unwrap(), 4096);
        assert!(parse_size("2 Go").is_err());
        assert!(parse_size("G").is_err());
        assert!(parse_size("99999999999999G").is_err());
    }

    #[test]
    fn blob_dir_next_to_the_database() {
        assert_eq!(
            default_blob_dir(Path::new("/var/lib/ot-relay/ot.db")),
            Path::new("/var/lib/ot-relay/blobs")
        );
        assert_eq!(default_blob_dir(Path::new("ot.db")), Path::new("blobs"));
    }
}
