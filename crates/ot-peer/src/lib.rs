mod files;

use std::fs;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use anyhow::{Context, Result, bail};
use ot_core::proto::{Feature, b64};
use ot_core::{
    BlobId, Client, ClientConfig, Dedup, DeviceId, Event, Events, FileInfo, Identity, InviteCode,
    InviteUri, Origin, Otp, OutgoingAttachment, OutgoingPost, Person, StoreKeyring, Target,
    TlsRoots, UserId,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tokio::time::timeout;

const CONNECT: Duration = Duration::from_secs(20);
const ACTION: Duration = Duration::from_secs(5 * 60);

#[derive(Serialize, Deserialize)]
struct Device {
    server: String,
    name: String,
    key: String,
    id: Option<DeviceId>,
}

#[derive(Clone, Copy)]
pub enum To<'a> {
    Device(&'a str),
    Person(&'a str),
}

pub struct Peer {
    home: PathBuf,
}

impl Peer {
    pub fn at(home: PathBuf) -> Self {
        Self { home }
    }

    pub fn init(&self, server: &str, name: &str) -> Result<String> {
        let identity = Identity::generate();
        self.save(server, name, &identity, None)?;
        ot_core::ensure_exchange_key(&self.keyring())?;
        Ok(identity.public_key_b64())
    }

    pub fn register(&self, id: DeviceId) -> Result<()> {
        let (device, identity) = self.load()?;
        ot_core::init_group(&self.keyring(), &id, &device.name, &identity, false)?;
        self.save(&device.server, &device.name, &identity, Some(id))
    }

    pub async fn pair(&self, show: impl FnOnce(&str)) -> Result<()> {
        self.online(async |client, events| {
            show(&client.pair_create().await?.code);
            until(events, |e| matches!(e, Event::PairingCompleted { .. })).await?;
            Ok(())
        })
        .await
    }

    pub async fn join(&self, code: &str, server: &str, name: &str) -> Result<()> {
        let identity = Identity::generate();
        let redeemed =
            ot_core::redeem_pairing(server, &TlsRoots::default(), &identity, name, code).await?;
        self.save(server, name, &identity, Some(redeemed.device_id))?;
        self.online(async |client, events| {
            client.pair_join(code, redeemed.sponsor, name).await?;
            until(events, |e| matches!(e, Event::GroupChanged { .. })).await?;
            Ok(())
        })
        .await
    }

    pub async fn sponsor(&self, offer: &str) -> Result<()> {
        self.online(async |client, _| Ok(client.sponsor(offer).await.map(drop)?)).await
    }

    pub async fn send(&self, to: To<'_>, text: Option<&str>, files: &[PathBuf]) -> Result<()> {
        self.online(async |client, _| {
            let (devices, person) = match to {
                To::Device(name) => (vec![member(client, name).await?], None),
                To::Person(name) => (Vec::new(), Some(person(client, name).await?)),
            };
            if files.is_empty() {
                let content = ot_core::classify(text.context("texte absent")?);
                match person {
                    Some(user) => client.send_to(Target::Person { user }, &content).await?,
                    None => client.send(&content, devices).await?,
                };
                return Ok(());
            }
            let (mut attachments, mut sources) = (Vec::new(), Vec::new());
            for path in files {
                let name = path.file_name().and_then(|n| n.to_str()).context("nom illisible")?;
                attachments.push(OutgoingAttachment {
                    source_id: path.display().to_string(),
                    name: name.to_owned(),
                    mime: files::mime(path).to_owned(),
                    thumb: None,
                    duration_ms: None,
                });
                let source: Arc<dyn ot_core::ChunkSource> = Arc::new(files::Source::read(path)?);
                let progress: Arc<dyn ot_core::Progress> = Arc::new(|_, _| {});
                sources.push((source, progress));
            }
            let post = OutgoingPost {
                text: text.map(str::to_owned),
                files: attachments,
                to: devices,
                to_user: person,
                reply: None,
            };
            client.send_post(post, sources).await?;
            Ok(())
        })
        .await
    }

    pub async fn send_code(&self, to: &str, otp: &Otp) -> Result<()> {
        self.online(async |client, _| {
            client.send_otp(otp, vec![member(client, to).await?]).await?;
            Ok(())
        })
        .await
    }

    pub async fn listen(
        &self,
        downloads: Option<PathBuf>,
        mut heard: impl FnMut(Value) -> bool,
    ) -> Result<()> {
        let (client, mut events) = self.start()?;
        let mut seen = Dedup::with_seen(Dedup::DEFAULT_CAPACITY, self.seen());
        while let Some(event) = events.next().await {
            if let Event::Connected { pending } = &event {
                eprintln!("connecté, {pending} en attente");
            }
            let Some((id, files, line)) = describe(&client, &event).await? else { continue };
            seen.insert(id);
            let ids: Vec<String> = seen.iter().map(ToString::to_string).collect();
            files::write(&self.home.join("seen.json"), &serde_json::to_vec(&ids)?)?;
            let more = heard(line);
            for file in files.into_iter().filter(|_| downloads.is_some()) {
                let (client, dir) = (client.clone(), downloads.clone().unwrap_or_default());
                tokio::spawn(async move {
                    if let Err(e) = save(&client, &file, dir).await {
                        eprintln!("{} : {e:#}", file.name);
                    }
                });
            }
            if !more {
                break;
            }
        }
        client.shutdown().await;
        Ok(())
    }

    pub async fn download(&self, blob: &BlobId, dir: PathBuf) -> Result<()> {
        self.online(async |client, _| {
            let files = client.files().await?;
            let file = files.iter().find(|f| &f.blob_id == blob).context("fichier inconnu")?;
            save(client, file, dir).await
        })
        .await
    }

    pub async fn revoke(&self, device: &str) -> Result<()> {
        self.online(async |client, _| {
            Ok(client.remove_device(&member(client, device).await?).await.map(drop)?)
        })
        .await
    }

    pub async fn admin_init(&self) -> Result<()> {
        self.online(async |client, _| Ok(client.admin_init().await.map(drop)?)).await
    }

    pub async fn invite(&self, name: &str, link: &str, show: impl FnOnce(&str)) -> Result<()> {
        self.online(async |client, events| {
            let friend = person(client, link).await?;
            let invitation = client.invite(name, vec![friend]).await?;
            show(&invitation.link);
            let joined =
                |e: &Event| matches!(e, Event::PersonJoined { user, .. } if *user == invitation.user);
            until(events, joined).await?;
            Ok(())
        })
        .await
    }

    pub async fn join_invite(&self, link: &str, name: &str) -> Result<()> {
        let uri = InviteUri::find(link)?.context("lien d'invitation illisible")?;
        let code = InviteCode::parse(&uri.code)?;
        let identity = Identity::generate();
        let server = &uri.server_url;
        let redeemed =
            ot_core::redeem_invite(server, &TlsRoots::default(), &identity, name, &code).await?;
        self.save(server, name, &identity, Some(redeemed.device_id.clone()))?;
        let keyring = self.keyring();
        ot_core::ensure_exchange_key(&keyring)?;
        ot_core::save_pending_invite(&keyring, &code, &redeemed, name, uri.host.as_deref())?;
        self.online(async |client, events| {
            until(events, |e| matches!(e, Event::Joined { .. })).await?;
            while !client.directory().await?.iter().any(|p| p.roster.contains(client.device_id())) {
                until(events, |e| matches!(e, Event::DirectoryChanged)).await?;
            }
            Ok(())
        })
        .await
    }

    pub async fn add_service(&self, service: &str, offer: &str) -> Result<()> {
        self.online(async |client, _| {
            Ok(client.add_service_device(service, offer).await.map(drop)?)
        })
        .await
    }

    pub async fn link(&self, from: &str, to: &str) -> Result<()> {
        self.online(async |client, _| {
            let users = client.users().await?;
            let id = |name: &str| {
                users.iter().find(|u| u.name == name).map(|u| &u.id).context("personne inconnue")
            };
            Ok(client.link_set(id(from)?, id(to)?, true).await.map(drop)?)
        })
        .await
    }

    pub async fn mute(&self, service: &str) -> Result<()> {
        self.online(async |client, _| {
            Ok(client.mute_service(&person(client, service).await?, true).await.map(drop)?)
        })
        .await
    }

    pub async fn people(&self) -> Result<Vec<Value>> {
        self.online(async |client, _| {
            let people = client.fresh_directory().await?;
            Ok(people
                .iter()
                .map(|p| {
                    let devices: Vec<&str> = p.devices.iter().map(|d| d.name.as_str()).collect();
                    json!({ "name": p.name, "role": p.role, "devices": devices })
                })
                .collect())
        })
        .await
    }

    fn keyring(&self) -> StoreKeyring {
        StoreKeyring::new(Arc::new(files::Dir(self.home.clone())))
    }

    fn save(
        &self,
        server: &str,
        name: &str,
        identity: &Identity,
        id: Option<DeviceId>,
    ) -> Result<()> {
        let device = Device {
            server: server.to_owned(),
            name: name.to_owned(),
            key: b64::encode(&identity.to_bytes()),
            id,
        };
        Ok(files::write(&self.home.join("device.json"), &serde_json::to_vec(&device)?)?)
    }

    fn load(&self) -> Result<(Device, Identity)> {
        let device: Device = serde_json::from_slice(&fs::read(self.home.join("device.json"))?)?;
        let seed = b64::decode_array::<32>(&device.key).context("clé illisible")?;
        Ok((device, Identity::from_bytes(&seed)))
    }

    fn seen(&self) -> Vec<ot_core::Ulid> {
        let text = fs::read(self.home.join("seen.json")).unwrap_or_default();
        let ids: Vec<String> = serde_json::from_slice(&text).unwrap_or_default();
        ids.iter().filter_map(|id| id.parse().ok()).collect()
    }

    fn start(&self) -> Result<(Client, Events)> {
        let (device, identity) = self.load()?;
        let id = device.id.context("appareil non enregistré")?;
        let mut config = ClientConfig::new(device.server, id, identity, Arc::new(self.keyring()));
        config.seen = self.seen();
        config.features = vec![Feature::post_v1(), Feature::reply_v1()];
        Ok(Client::start(config))
    }

    async fn online<T>(
        &self,
        act: impl AsyncFnOnce(&Client, &mut Events) -> Result<T>,
    ) -> Result<T> {
        let (client, mut events) = self.start()?;
        let done = async {
            timeout(CONNECT, until(&mut events, |e| matches!(e, Event::Connected { .. })))
                .await
                .context("relais injoignable")??;
            timeout(ACTION, act(&client, &mut events)).await.context("délai dépassé")?
        }
        .await;
        client.shutdown().await;
        done
    }
}

async fn until(events: &mut Events, wanted: impl Fn(&Event) -> bool) -> Result<Event> {
    loop {
        match events.next().await {
            Some(event) if wanted(&event) => return Ok(event),
            Some(Event::AuthFailed { message, .. }) => bail!("authentification : {message}"),
            Some(Event::InviteFailed { reason }) => bail!("invitation : {reason}"),
            Some(_) => {}
            None => bail!("client arrêté"),
        }
    }
}

async fn member(client: &Client, name: &str) -> Result<DeviceId> {
    let group = client.group().await?.context("pas de groupe")?;
    let found = group.members.iter().find(|m| m.name == name);
    found.map(|m| m.device_id.clone()).with_context(|| format!("{name} : hors du groupe"))
}

async fn person(client: &Client, name: &str) -> Result<UserId> {
    let people = client.fresh_directory().await?;
    let found = people.iter().find(|p| p.name == name);
    found.map(|p| p.id.clone()).with_context(|| format!("{name} : hors de l'annuaire"))
}

async fn save(client: &Client, file: &FileInfo, dir: PathBuf) -> Result<()> {
    let sink = Arc::new(files::Sink::new(dir.join(&file.name)));
    client.download(&file.blob_id, sink, Arc::new(|_, _| {})).await?;
    Ok(())
}

async fn describe(
    client: &Client,
    event: &Event,
) -> Result<Option<(ot_core::Ulid, Vec<FileInfo>, Value)>> {
    let file = |f: &FileInfo| json!({ "blob_id": f.blob_id, "name": f.name, "mime": f.mime, "size": f.size });
    let (id, from, origin, files, mut line) = match event {
        Event::Message(m) => {
            let line = json!({ "kind": m.content.kind, "body": m.content.body });
            (m.msg_id, &m.from, &m.origin, Vec::new(), line)
        }
        Event::File(f) => {
            let f = &f.file;
            let mut line = file(f);
            line["kind"] = "file".into();
            (f.msg_id, &f.from, &f.origin, vec![f.clone()], line)
        }
        Event::Post(p) => {
            let files: Vec<FileInfo> = p.files.iter().map(|f| f.file.clone()).collect();
            let mut parts: Vec<Value> = files.iter().map(file).collect();
            for (part, item) in parts.iter_mut().zip(&p.files) {
                part["thumb"] = item.thumb.is_some().into();
            }
            let line = json!({ "kind": "post", "text": p.text, "files": parts });
            (p.msg_id, &p.from, &p.origin, files, line)
        }
        Event::Otp(o) => {
            let mut line = serde_json::to_value(&o.otp)?;
            line["kind"] = "otp".into();
            line["auto_fill"] = o.auto_fill().into();
            (o.msg_id, &o.from, &o.origin, Vec::new(), line)
        }
        _ => return Ok(None),
    };
    name_origin(client, from, origin, &mut line).await?;
    Ok(Some((id, files, line)))
}

async fn name_origin(
    client: &Client,
    from: &DeviceId,
    origin: &Origin,
    line: &mut Value,
) -> Result<()> {
    let people: Vec<Person> = client.directory().await?;
    let name = |id: &UserId| people.iter().find(|p| &p.id == id).map(|p| p.name.clone());
    line["from_name"] = match client.group().await? {
        Some(group) => group.member(from).map(|m| m.name.clone()).into(),
        None => Value::Null,
    };
    if let Some(user) = &origin.from_user {
        line["from_user_name"] = name(user).into();
    }
    if origin.from_service {
        line["from_service"] = true.into();
    }
    if let Some(user) = &origin.to_user {
        line["to_user"] = user.to_string().into();
    }
    Ok(())
}
