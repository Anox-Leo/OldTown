use std::path::PathBuf;

use anyhow::Result;
use clap::{Parser, Subcommand};
use ot_peer::{Peer, To};

#[derive(Parser)]
struct Args {
    #[arg(long)]
    home: PathBuf,
    #[command(subcommand)]
    action: Action,
}

#[derive(Subcommand)]
enum Action {
    Init {
        server: String,
        name: String,
    },
    Register {
        device: String,
    },
    Pair,
    Join {
        code: String,
        server: String,
        name: String,
    },
    Sponsor {
        offer: String,
    },
    Send {
        #[arg(long)]
        to: Option<String>,
        #[arg(long)]
        to_user: Option<String>,
        #[arg(long)]
        file: Vec<PathBuf>,
        text: Option<String>,
    },
    SendCode {
        to: String,
        otp: String,
    },
    Listen {
        #[arg(long)]
        download_dir: Option<PathBuf>,
    },
    Download {
        blob: String,
        dir: PathBuf,
    },
    Revoke {
        device: String,
    },
    AdminInit,
    Invite {
        name: String,
        link: String,
    },
    JoinInvite {
        link: String,
        name: String,
    },
    People,
}

#[tokio::main]
async fn main() -> Result<()> {
    let args = Args::parse();
    let peer = Peer::at(args.home);
    match args.action {
        Action::Init { server, name } => println!("{}", peer.init(&server, &name)?),
        Action::Register { device } => peer.register(device.parse()?)?,
        Action::Pair => peer.pair(|code| println!("{code}")).await?,
        Action::Join { code, server, name } => peer.join(&code, &server, &name).await?,
        Action::Sponsor { offer } => peer.sponsor(&offer).await?,
        Action::Send { to, to_user, file, text } => {
            let to = match (&to, &to_user) {
                (Some(device), _) => To::Device(device),
                (None, Some(person)) => To::Person(person),
                (None, None) => anyhow::bail!("--to ou --to-user"),
            };
            peer.send(to, text.as_deref(), &file).await?;
        }
        Action::SendCode { to, otp } => peer.send_code(&to, &serde_json::from_str(&otp)?).await?,
        Action::Listen { download_dir } => {
            let heard = |line| {
                println!("{line}");
                true
            };
            peer.listen(download_dir, heard).await?;
        }
        Action::Download { blob, dir } => peer.download(&blob.parse()?, dir).await?,
        Action::Revoke { device } => peer.revoke(&device).await?,
        Action::AdminInit => peer.admin_init().await?,
        Action::Invite { name, link } => peer.invite(&name, &link, |l| println!("{l}")).await?,
        Action::JoinInvite { link, name } => peer.join_invite(&link, &name).await?,
        Action::People => {
            for person in peer.people().await? {
                println!("{person}");
            }
        }
    }
    Ok(())
}
