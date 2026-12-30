use std::sync::Arc;

use ot_crypto::directory::{
    CertRef, GENESIS_PREV, Genesis, LogHead, RosterEntry, UserCert, anchor, cert_hash, entry_hash,
    verify_root,
};
use ot_crypto::{
    Body, CryptoError, EpochKey, ExchangeKeyPair, GroupKey, Header, InviteCode, Member, OpenKey,
    Opened, Otp, PairingCode, PairingOffer, PairingSecret, Quote, Roster, SealKey, fingerprint,
    open, seal,
};
use ot_proto::{
    BlobId, Content, ContentKind, DeviceId, DeviceInfo, DeviceKind, DirectoryUser, Encoding,
    Envelope, Feature, Frame, Known, LogEntry, MAX_RECIPIENTS, Payload, Role, SignedBlob, Ulid,
    UserId,
};
use time::OffsetDateTime;

use crate::Identity;
use crate::directory::{Chain, DeviceProfile, DirectoryEvent, DirectoryState, Person};
use crate::files::{
    Attachment, FileInfo, FileMeta, PendingUpload, PostItem, ReceivedFile, ReceivedPost,
    StoredFile, add_offer, prune_offers, stored_from_body,
};
use crate::invite::{Guest, InviteRecord, PendingInvite, Welcome};
use crate::keyring::{
    GroupKeys, Keyring, KeyringError, MAX_QUARANTINE, Quarantined, RETIRED_KEY_LIFETIME,
};
use crate::roster::{self, RosterError};
use crate::types::{ClientError, Event, Origin, Received, ReceivedOtp};

mod profile;
mod service;
mod update;

#[cfg(feature = "net")]
pub(crate) use service::service_member;
pub use update::MAX_OFFER_AGE;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GroupInfo {
    pub epoch: u32,
    pub key_fingerprint: String,
    pub roster_version: u64,
    pub members: Vec<MemberInfo>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MemberInfo {
    pub device_id: DeviceId,
    pub name: String,
    pub sign_fingerprint: String,
    pub exchange_fingerprint: String,
    pub added_epoch: u32,
}

impl GroupInfo {
    fn new(keys: &GroupKeys, roster: &Roster) -> Self {
        Self {
            epoch: keys.current,
            key_fingerprint: keys.current_key().map(GroupKey::fingerprint).unwrap_or_default(),
            roster_version: roster.version,
            members: roster
                .members
                .iter()
                .map(|m| MemberInfo {
                    device_id: m.device_id.clone(),
                    name: m.name.clone(),
                    sign_fingerprint: fingerprint(&m.sign_key),
                    exchange_fingerprint: fingerprint(&m.exchange_key),
                    added_epoch: m.added_epoch,
                })
                .collect(),
        }
    }

    pub fn member(&self, id: &DeviceId) -> Option<&MemberInfo> {
        self.members.iter().find(|m| &m.device_id == id)
    }

    pub fn strangers(&self, devices: &[DeviceInfo]) -> Vec<DeviceInfo> {
        devices.iter().filter(|d| self.member(&d.id).is_none()).cloned().collect()
    }
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum GroupError {
    #[error("un groupe existe déjà (époque {0}) ; --force pour le remplacer")]
    Exists(u32),
    #[error(transparent)]
    Keyring(#[from] KeyringError),
}

pub fn ensure_exchange_key(keyring: &dyn Keyring) -> Result<ExchangeKeyPair, KeyringError> {
    if let Some(key) = keyring.load_exchange_key()? {
        return Ok(key);
    }
    let key = ExchangeKeyPair::generate();
    keyring.save_exchange_key(&key)?;
    Ok(key)
}

pub fn init_group(
    keyring: &dyn Keyring,
    device_id: &DeviceId,
    name: &str,
    identity: &Identity,
    force: bool,
) -> Result<GroupInfo, GroupError> {
    if let Some(keys) = keyring.load_group_keys()?
        && !force
    {
        return Err(GroupError::Exists(keys.current));
    }
    let exchange = ensure_exchange_key(keyring)?;
    let roster = roster::genesis(Member {
        device_id: device_id.clone(),
        name: name.to_owned(),
        sign_key: identity.public_key(),
        exchange_key: exchange.public_key(),
        added_epoch: 1,
    });
    let keys = GroupKeys::new(1, GroupKey::generate());
    keyring.save_group_keys(&keys)?;
    keyring.save_roster(&roster)?;
    keyring.save_quarantine(&[])?;
    Ok(GroupInfo::new(&keys, &roster))
}

pub fn group_info(keyring: &dyn Keyring) -> Result<Option<GroupInfo>, KeyringError> {
    match (keyring.load_group_keys()?, keyring.load_roster()?) {
        (Some(keys), Some(roster)) => Ok(Some(GroupInfo::new(&keys, &roster))),
        _ => Ok(None),
    }
}

#[derive(Debug)]
pub enum Effect {
    Emit(Event),
    Send(Envelope),
}

const BLOB_TAKEN: &str = "fichier déjà annoncé par un autre expéditeur";

enum Reject {
    Ignored(&'static str),
    Reason(String),
}

impl From<CryptoError> for Reject {
    fn from(e: CryptoError) -> Self {
        Self::Reason(e.to_string())
    }
}

impl From<RosterError> for Reject {
    fn from(e: RosterError) -> Self {
        match e {
            RosterError::Stale => Self::Ignored("roster déjà connu"),
            e => Self::Reason(e.to_string()),
        }
    }
}

impl From<&str> for Reject {
    fn from(s: &str) -> Self {
        Self::Reason(s.to_owned())
    }
}

enum Handled {
    Done,
    KeysChanged,
    Quarantine,
}

struct Sponsoring {
    token_id: [u8; 8],
    secret: PairingSecret,
    expires_at: OffsetDateTime,
}

struct Joining {
    token_id: [u8; 8],
    secret: PairingSecret,
    sponsor: DeviceId,
}

pub struct Secure {
    me: DeviceId,
    identity: Identity,
    exchange: ExchangeKeyPair,
    keys: Option<GroupKeys>,
    roster: Option<Roster>,
    quarantine: Vec<Quarantined>,
    keyring: Arc<dyn Keyring>,
    sponsoring: Vec<Sponsoring>,
    joining: Option<Joining>,
    joining_qr: Option<PairingSecret>,
    directory: DirectoryState,
    people: Vec<Person>,
    fork: bool,
    me_user: Option<UserId>,
    people_at: Option<OffsetDateTime>,
    invites: Vec<InviteRecord>,
    pending_invite: Option<PendingInvite>,
    service_join: Option<service::ServiceJoin>,
    read_due: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Publish {
    IfBehind,
    Certify(UserId, SignedBlob),
    Revoke(UserId),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OwnEntry {
    pub user: UserId,
    pub entry: LogEntry,
    pub roster: Roster,
    pub certs: Vec<CertRef>,
}

impl OwnEntry {
    pub fn head(&self) -> LogHead {
        LogHead { seq: self.entry.seq, hash: entry_hash(&self.entry.entry) }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum NextEntry {
    Done(Option<LogHead>),
    Entry(Box<OwnEntry>),
}

pub const DIRECTORY_MAX_AGE: time::Duration = time::Duration::seconds(60);

fn body_of(content: &Content) -> Body {
    match content.kind {
        ContentKind::Text => Body::Text { body: content.body.clone() },
        ContentKind::Link => Body::Link { body: content.body.clone() },
    }
}

impl Secure {
    pub fn load(me: DeviceId, identity: Identity, keyring: Arc<dyn Keyring>) -> (Self, Vec<Event>) {
        let mut events = Vec::new();
        let mut report = |e: KeyringError| events.push(Event::KeyringError { message: e.0 });
        let exchange = ensure_exchange_key(&*keyring).unwrap_or_else(|e| {
            report(e);
            ExchangeKeyPair::generate()
        });
        let keys = keyring.load_group_keys().unwrap_or_else(|e| {
            report(e);
            None
        });
        let roster = keyring.load_roster().unwrap_or_else(|e| {
            report(e);
            None
        });
        let quarantine = keyring.load_quarantine().unwrap_or_else(|e| {
            report(e);
            Vec::new()
        });
        let directory = keyring.load_directory().unwrap_or_else(|e| {
            report(e);
            DirectoryState::default()
        });
        let mut secure = Self {
            me,
            identity,
            exchange,
            keys,
            roster,
            quarantine,
            keyring,
            sponsoring: Vec::new(),
            joining: None,
            joining_qr: None,
            directory,
            people: Vec::new(),
            fork: false,
            me_user: None,
            people_at: None,
            invites: Vec::new(),
            pending_invite: None,
            service_join: None,
            read_due: false,
        };
        secure.invites = secure.keyring.load_invites().unwrap_or_else(|e| {
            events.push(Event::KeyringError { message: e.0 });
            Vec::new()
        });
        secure.pending_invite = secure.keyring.load_pending_invite().unwrap_or_else(|e| {
            events.push(Event::KeyringError { message: e.0 });
            None
        });
        let now = OffsetDateTime::now_utc();
        if secure.keys.as_mut().is_some_and(|k| k.prune(now)) {
            let mut fx = Vec::new();
            secure.save_keys(&mut fx);
            events.extend(fx.into_iter().filter_map(|f| match f {
                Effect::Emit(e) => Some(e),
                Effect::Send(_) => None,
            }));
        }
        (secure, events)
    }

    pub fn info(&self) -> Option<GroupInfo> {
        Some(GroupInfo::new(self.keys.as_ref()?, self.roster.as_ref()?))
    }

    pub fn has_anchor(&self) -> bool {
        self.directory.anchor.is_some()
    }

    pub fn directory_known(&self) -> Known {
        self.directory.known()
    }

    pub fn people(&self) -> Vec<Person> {
        self.people.clone()
    }

    pub fn directory_state(&self) -> &DirectoryState {
        &self.directory
    }

    pub fn directory_fresh(&self, now: OffsetDateTime) -> bool {
        self.people_at.is_some_and(|t| now - t < DIRECTORY_MAX_AGE)
    }

    pub fn needs_features(&self) -> bool {
        self.my_profile().is_some_and(|d| !d.up_to_date)
    }

    pub fn declaration(&self, kind: Option<DeviceKind>, extra: &[Feature]) -> Option<Frame> {
        let profile = self.my_profile()?;
        let mut wanted: Vec<Feature> =
            std::iter::once(Feature::users_v1()).chain(extra.iter().cloned()).collect();
        wanted.sort();
        wanted.dedup();
        let mut have = profile.features.clone();
        have.sort();
        have.dedup();
        let features = (have != wanted).then_some(wanted);
        let kind = kind.filter(|_| profile.kind.is_none());
        if features.is_none() && kind.is_none() {
            return None;
        }
        Some(Frame::DeviceUpdate {
            device: self.me.clone(),
            name: None,
            kind,
            reachable: None,
            default: None,
            features,
        })
    }

    fn my_profile(&self) -> Option<&DeviceProfile> {
        self.my_person()?.devices.iter().find(|d| d.id == self.me)
    }

    fn my_person(&self) -> Option<&Person> {
        let me = self.me_user.as_ref()?;
        self.people.iter().find(|p| &p.id == me)
    }

    fn others(&self) -> impl Iterator<Item = &Person> {
        let me = self.me_user.clone();
        self.people.iter().filter(move |p| Some(&p.id) != me.as_ref())
    }

    pub fn recipients(&self, user: &UserId) -> Result<Vec<DeviceId>, ClientError> {
        if self.me_user.as_ref() == Some(user) {
            return Err(ClientError::Invalid("c'est ma personne : envoyer à mes appareils".into()));
        }
        let person = self
            .others()
            .find(|p| &p.id == user)
            .ok_or_else(|| ClientError::NoRecipient("personne absente de l'annuaire".into()))?;
        if person.role == Role::Service {
            return Err(ClientError::Invalid("un service ne reçoit pas de message".into()));
        }
        let usable = |d: &&crate::DeviceProfile| d.reachable && d.up_to_date;
        let (principal, others): (Vec<_>, Vec<_>) =
            person.devices.iter().filter(usable).partition(|d| d.default);
        let mut to: Vec<DeviceId> =
            principal.into_iter().chain(others).map(|d| d.id.clone()).collect();
        if to.is_empty() {
            return Err(ClientError::Outdated(format!(
                "aucun appareil de {} n'est joignable et à jour",
                person.name
            )));
        }
        to.truncate(MAX_RECIPIENTS);
        to.extend(self.copies().into_iter().take(MAX_RECIPIENTS - to.len()));
        Ok(to)
    }

    fn copies(&self) -> Vec<DeviceId> {
        let (Some(me), Some(roster)) = (self.my_person(), &self.roster) else {
            return Vec::new();
        };
        if me.role == Role::Service {
            return Vec::new();
        }
        me.devices
            .iter()
            .filter(|d| d.up_to_date && d.kind != Some(DeviceKind::Cli) && d.id != self.me)
            .filter(|d| roster.contains(&d.id))
            .map(|d| d.id.clone())
            .collect()
    }

    fn exchange_key(&self, id: &DeviceId) -> Option<[u8; 32]> {
        if let Some(m) = self.roster.as_ref().and_then(|r| r.member(id)) {
            return Some(m.exchange_key);
        }
        self.others().find_map(|p| p.roster.member(id)).map(|m| m.exchange_key)
    }

    fn sender(&self, id: &DeviceId) -> Option<([u8; 32], Origin)> {
        if let Some(m) = self.roster.as_ref().and_then(|r| r.member(id)) {
            return Some((m.sign_key, Origin::default()));
        }
        self.others().find_map(|p| {
            let m = p.roster.member(id)?;
            let origin = Origin {
                from_user: Some(p.id.clone()),
                from_service: p.role == Role::Service,
                to_user: None,
            };
            Some((m.sign_key, origin))
        })
    }

    fn devices_of(&self, user: Option<&UserId>) -> Vec<DeviceId> {
        self.others()
            .filter(|p| Some(&p.id) == user)
            .flat_map(|p| p.roster.members.iter().map(|m| m.device_id.clone()))
            .collect()
    }

    fn addressee(&self, to: &[DeviceId]) -> Option<UserId> {
        let outside: Vec<_> = to.iter().filter(|id| !self.is_mine(id)).collect();
        self.others().find(|p| outside.iter().any(|id| p.roster.contains(id))).map(|p| p.id.clone())
    }

    fn is_mine(&self, id: &DeviceId) -> bool {
        self.roster.as_ref().is_some_and(|r| r.contains(id))
    }

    fn copy_without_addressee(&self, env: &Envelope) -> bool {
        self.is_mine(&env.from)
            && env.to.iter().any(|id| !self.is_mine(id))
            && self.addressee(&env.to).is_none()
    }

    fn seal_multi(&self, to: Vec<DeviceId>, body: &Body) -> Result<Envelope, ClientError> {
        let recipients = to
            .iter()
            .map(|id| {
                let key = self.exchange_key(id).ok_or_else(|| {
                    ClientError::NoRecipient(format!("{id} absent de l'annuaire vérifié"))
                })?;
                Ok((id.clone(), key))
            })
            .collect::<Result<Vec<_>, ClientError>>()?;
        self.seal_env(to, SealKey::Multi { recipients: &recipients }, body).map_err(crypto)
    }

    pub fn seal_content_to(
        &self,
        content: &Content,
        user: &UserId,
    ) -> Result<Envelope, ClientError> {
        let to = self.recipients(user)?;
        self.seal_multi(to, &body_of(content))
    }

    pub fn seal_otp_to(&self, otp: &Otp, users: &[UserId]) -> Result<Envelope, ClientError> {
        let mut to: Vec<DeviceId> = Vec::new();
        for user in users {
            for id in self.recipients(user)? {
                if !to.contains(&id) {
                    to.push(id);
                }
            }
        }
        if to.len() > MAX_RECIPIENTS {
            return Err(ClientError::Invalid("plus de 32 appareils destinataires".into()));
        }
        self.seal_multi(to, &Body::Otp(otp.clone()))
    }

    pub fn seal_file_to(
        &self,
        meta: &FileMeta,
        to: Vec<DeviceId>,
    ) -> Result<Envelope, ClientError> {
        self.seal_multi(to, &meta.body())
    }

    pub fn create_invite(
        &mut self,
        user: UserId,
        name: &str,
        token: [u8; ot_crypto::TOKEN_LEN],
        expires_at: OffsetDateTime,
        now: OffsetDateTime,
    ) -> Result<InviteCode, ClientError> {
        self.group()?;
        let anchor = self
            .directory
            .anchor
            .ok_or_else(|| ClientError::Invalid("pas d'annuaire : `admin init` d'abord".into()))?;
        let code = InviteCode { token, secret: PairingSecret::generate(), anchor };
        let mut invites = self.invites.clone();
        invites.retain(|r| r.alive(now) && r.user != user);
        invites.push(InviteRecord {
            user,
            name: name.to_owned(),
            token_id: code.token_id(),
            secret: *code.secret.as_bytes(),
            expires_at,
            guest: None,
            cert: None,
            certified: false,
        });
        self.keyring.save_invites(&invites).map_err(keyring_err)?;
        self.invites = invites;
        Ok(code)
    }

    pub fn admin_name(&self) -> Option<String> {
        let (_, admin) = self.directory.admin.as_ref()?;
        UserCert::read_unverified(&admin.cert).ok().map(|c| c.name)
    }

    pub fn invites_to_certify(&self) -> Vec<UserId> {
        self.invites.iter().filter(|r| r.guest.is_some()).map(|r| r.user.clone()).collect()
    }

    fn invite_index(&self, user: &UserId) -> Result<usize, ClientError> {
        self.invites
            .iter()
            .position(|r| &r.user == user && r.guest.is_some())
            .ok_or_else(|| ClientError::Invalid("aucune demande d'invitation pour elle".into()))
    }

    fn save_invite_list(&self) -> Result<(), ClientError> {
        self.keyring.save_invites(&self.invites).map_err(keyring_err)
    }

    pub fn invite_cert(
        &mut self,
        user: &UserId,
        now: OffsetDateTime,
    ) -> Result<(SignedBlob, bool), ClientError> {
        let i = self.invite_index(user)?;
        if let Some(cert) = &self.invites[i].cert {
            return Ok((cert.clone(), self.invites[i].certified));
        }
        let r = &self.invites[i];
        let Some(g) = &r.guest else {
            return Err(ClientError::Invalid("demande d'invitation absente".into()));
        };
        let genesis = Genesis {
            device_id: g.device_id.clone(),
            name: g.name.clone(),
            sign_key: g.sign_key,
            exchange_key: g.exchange_key,
        };
        let cert = UserCert::new(
            user.clone(),
            r.name.clone(),
            Role::Member,
            genesis,
            now.unix_timestamp(),
            self.me.clone(),
        )
        .sign(self.identity.signing_key())
        .map_err(crypto)?;
        self.invites[i].cert = Some(cert.clone());
        self.save_invite_list()?;
        Ok((cert, false))
    }

    pub fn invite_certified(&mut self, user: &UserId) -> Result<(), ClientError> {
        let i = self.invite_index(user)?;
        self.invites[i].certified = true;
        self.save_invite_list()
    }

    pub fn invite_welcome(&self, user: &UserId, head: LogHead) -> Result<Envelope, ClientError> {
        let r = &self.invites[self.invite_index(user)?];
        let (Some(g), Some(cert)) = (&r.guest, &r.cert) else {
            return Err(ClientError::Invalid("certificat pas encore signé".into()));
        };
        let secret = r.secret();
        let body = Body::InviteWelcome { cert: cert.clone(), admin_head: head };
        let key = SealKey::Invite { token_id: r.token_id, secret: &secret };
        self.seal_env(vec![g.device_id.clone()], key, &body).map_err(crypto)
    }

    pub fn invite_done(&mut self, user: &UserId) -> Result<Vec<Effect>, ClientError> {
        let i = self.invite_index(user)?;
        let r = self.invites.remove(i);
        self.save_invite_list()?;
        let Some(g) = &r.guest else { return Ok(Vec::new()) };
        tracing::info!(user = %r.user, device = %g.device_id, "personne invitée certifiée");
        Ok(vec![Effect::Emit(Event::PersonJoined {
            user: r.user.clone(),
            name: r.name.clone(),
            device_name: g.name.clone(),
        })])
    }

    fn on_invite_request(
        &mut self,
        i: usize,
        env: &Envelope,
        fx: &mut Vec<Effect>,
    ) -> Result<Handled, Reject> {
        let opened = open(env, OpenKey::Invite(&self.invites[i].secret()))?;
        let Body::InviteRequest { user, device_id, name, sign_key, exchange_key } =
            opened.body()?
        else {
            return Err("invite_request attendu".into());
        };
        opened.verify(&sign_key)?;
        let r = &self.invites[i];
        if user != r.user || device_id != env.from {
            return Err("demande d'invitation pour une autre personne ou un autre appareil".into());
        }
        let guest = Guest { device_id, name, sign_key, exchange_key };
        match &r.guest {
            Some(g) if g == &guest => {
                return Err(Reject::Ignored("demande d'invitation déjà reçue"));
            }
            Some(_) => return Err("invitation déjà utilisée par un autre appareil".into()),
            None => {}
        }
        let mut invites = self.invites.clone();
        invites[i].guest = Some(guest);
        if let Err(e) = self.keyring.save_invites(&invites) {
            fx.push(Effect::Emit(Event::KeyringError { message: e.0.clone() }));
            return Err(Reject::Reason(e.0));
        }
        self.invites = invites;
        Ok(Handled::Done)
    }

    pub fn invite_request(&self) -> Option<Result<Envelope, ClientError>> {
        let p = self.pending_invite.as_ref().filter(|p| p.welcome.is_none())?;
        let body = Body::InviteRequest {
            user: p.user.clone(),
            device_id: self.me.clone(),
            name: p.name.clone(),
            sign_key: self.identity.public_key(),
            exchange_key: self.exchange.public_key(),
        };
        let secret = p.secret();
        let key = SealKey::Invite { token_id: p.token_id, secret: &secret };
        Some(self.seal_env(vec![p.inviter.clone()], key, &body).map_err(crypto))
    }

    pub fn is_invited(&self) -> bool {
        self.pending_invite.is_some()
    }

    pub fn awaits_directory(&self) -> bool {
        self.pending_invite.as_ref().is_some_and(|p| p.welcome.is_some())
            || self.awaits_service()
            || self.read_due
    }

    fn on_invite_welcome(
        &mut self,
        env: &Envelope,
        fx: &mut Vec<Effect>,
    ) -> Result<Handled, Reject> {
        let p = self.pending_invite.as_ref().ok_or("aucune invitation en cours")?;
        if env.from != p.inviter {
            return Err("bienvenue d'un autre appareil que celui qui a invité".into());
        }
        if p.welcome.is_some() {
            return Err(Reject::Ignored("bienvenue déjà reçue"));
        }
        let Some(inviter) = self.directory.admin_roster().and_then(|r| r.member(&env.from)) else {
            return Ok(Handled::Quarantine);
        };
        let opened = open(env, OpenKey::Invite(&p.secret()))?;
        opened.verify(&inviter.sign_key)?;
        let Body::InviteWelcome { cert, admin_head } = opened.body()? else {
            return Err("invite_welcome attendu".into());
        };
        let c = UserCert::read_unverified(&cert).map_err(|e| Reject::Reason(e.to_string()))?;
        let g = &c.genesis;
        if c.user != p.user
            || c.role != Role::Member
            || g.device_id != self.me
            || g.sign_key != self.identity.public_key()
            || g.exchange_key != self.exchange.public_key()
        {
            fx.push(Effect::Emit(Event::InviteFailed {
                reason: "certificat qui ne désigne pas cet appareil".into(),
            }));
            return Err("certificat qui ne désigne pas cet appareil".into());
        }
        let chain_seq = self.directory.admin.as_ref().and_then(|(_, k)| k.chain.as_ref());
        match chain_seq {
            Some(c) if c.seq == admin_head.seq && c.head != admin_head.hash => {
                fx.push(Effect::Emit(Event::InviteFailed {
                    reason: "journal de l'admin différent de celui de la bienvenue".into(),
                }));
                return Err("journal de l'admin différent de la bienvenue".into());
            }
            Some(c) if c.seq >= admin_head.seq => {}
            _ => self.directory.admin_head = Some(admin_head),
        }
        let mut pending = p.clone();
        pending.welcome = Some(Welcome { cert, admin_head });
        let saved = self
            .keyring
            .save_pending_invite(Some(&pending))
            .and_then(|()| self.keyring.save_directory(&self.directory));
        if let Err(e) = saved {
            return Err(Reject::Reason(e.0));
        }
        self.pending_invite = Some(pending);
        Ok(Handled::Done)
    }

    fn finish_invite(&mut self, fx: &mut Vec<Effect>) {
        let Some(p) = &self.pending_invite else { return };
        let Some(w) = &p.welcome else { return };
        if self.directory.admin_head.is_some() {
            return;
        }
        let confirmed = self.directory.known_person(&p.user).is_some_and(|k| k.cert == w.cert);
        if !confirmed {
            return;
        }
        let user = p.user.clone();
        let inviter = self.reachable_admin();
        if self.keys.is_none() {
            let member = Member {
                device_id: self.me.clone(),
                name: p.name.clone(),
                sign_key: self.identity.public_key(),
                exchange_key: self.exchange.public_key(),
                added_epoch: 1,
            };
            self.keys = Some(GroupKeys::new(1, GroupKey::generate()));
            self.save_keys(fx);
            self.set_roster(roster::genesis(member), fx);
            fx.push(Effect::Emit(Event::GroupChanged { epoch: 1 }));
        } else {
            tracing::warn!("invitation confirmée sur un appareil qui a déjà un groupe");
        }
        if let Err(e) = self.keyring.save_pending_invite(None) {
            fx.push(Effect::Emit(Event::KeyringError { message: e.0 }));
        }
        self.pending_invite = None;
        tracing::info!(user = %user, "invitation terminée : personne certifiée");
        fx.push(Effect::Emit(Event::Joined { user, inviter }));
    }

    fn reachable_admin(&self) -> Option<UserId> {
        let admin = self.directory.admin_id()?;
        let person = self.people.iter().find(|p| &p.id == admin)?;
        (!person.devices.is_empty()).then(|| admin.clone())
    }

    pub fn next_entry(&self, what: &Publish) -> Result<NextEntry, ClientError> {
        let quiet = matches!(what, Publish::IfBehind);
        let refuse = |why: &str| {
            if quiet { Ok(NextEntry::Done(None)) } else { Err(ClientError::Invalid(why.into())) }
        };
        let Some(me_user) = &self.me_user else {
            return refuse("annuaire pas encore lu");
        };
        if self.directory.admin_head.is_some() || self.people_at.is_none() {
            return refuse("annuaire pas encore lu jusqu'au bout");
        }
        let is_admin = self.directory.admin_id() == Some(me_user);
        if !quiet && !is_admin {
            return Err(ClientError::Invalid("réservé à l'admin".into()));
        }
        let Some(known) = self.directory.known_person(me_user) else {
            return refuse("ma personne n'est pas encore certifiée");
        };
        let Some(local) = &self.roster else { return refuse("cet appareil n'a pas de groupe") };
        let cert = UserCert::read_unverified(&known.cert).map_err(crypto)?;
        if cert.role == Role::Service {
            return refuse("le journal d'un service est tenu par l'admin");
        }
        let chain = known.chain.as_ref();
        let head = chain.map(Chain::head);
        let mut certs = chain.map(|c| c.certs.clone()).unwrap_or_default();
        match what {
            Publish::IfBehind => {}
            Publish::Certify(user, _) if user == me_user => {
                return Err(ClientError::Invalid(
                    "le certificat de l'admin n'est pas dans certs".into(),
                ));
            }
            Publish::Certify(user, blob) => {
                let hash = cert_hash(blob);
                if certs.iter().any(|c| &c.user == user && c.cert == hash) {
                    return Ok(NextEntry::Done(head));
                }
                certs.retain(|c| &c.user != user);
                certs.push(CertRef { user: user.clone(), cert: hash });
            }
            Publish::Revoke(user) => {
                if !certs.iter().any(|c| &c.user == user) {
                    return Ok(NextEntry::Done(head));
                }
                certs.retain(|c| &c.user != user);
            }
        }
        let mut roster = local.clone();
        let (seq, prev) = match chain {
            None => {
                if cert.genesis.device_id != self.me {
                    return refuse("seul le premier appareil ouvre le journal");
                }
                (1, GENESIS_PREV)
            }
            Some(c) => {
                let mine = c.roster.member(&self.me);
                if mine.is_none_or(|m| m.sign_key != self.identity.public_key()) {
                    return refuse("cet appareil n'est pas dans le roster publié");
                }
                let behind = (roster.epoch, roster.version) <= (c.roster.epoch, c.roster.version);
                if quiet && behind {
                    return Ok(NextEntry::Done(None));
                }
                if roster.epoch < c.roster.epoch {
                    return refuse("roster local plus ancien que le journal publié");
                }
                if behind {
                    roster.version = roster.version.max(c.roster.version) + 1;
                }
                roster::check_keys_unchanged(&c.roster, &roster)
                    .map_err(|e| ClientError::Invalid(e.to_string()))?;
                (c.seq + 1, c.head)
            }
        };
        let entry = RosterEntry::new(me_user.clone(), seq, prev, self.me.clone(), roster.clone())
            .with_certs(certs)
            .sign(self.identity.signing_key())
            .map_err(crypto)?;
        let certs = RosterEntry::read_unverified(&entry).map_err(crypto)?.certs;
        Ok(NextEntry::Entry(Box::new(OwnEntry {
            user: me_user.clone(),
            entry: LogEntry { seq, entry },
            roster,
            certs,
        })))
    }

    pub fn needs_publish(&self) -> bool {
        matches!(self.next_entry(&Publish::IfBehind), Ok(NextEntry::Entry(_)))
    }

    pub fn entry_published(&mut self, own: &OwnEntry) -> Vec<Effect> {
        let mut fx = Vec::new();
        let chain = Chain {
            seq: own.entry.seq,
            head: entry_hash(&own.entry.entry),
            signer: self.me.clone(),
            roster: own.roster.clone(),
            certs: own.certs.clone(),
        };
        self.directory.extend_own(&own.user, chain);
        if let Err(e) = self.keyring.save_directory(&self.directory) {
            fx.push(Effect::Emit(Event::KeyringError { message: e.0 }));
        }
        let adopt = self.roster.as_ref().is_some_and(|r| r != &own.roster);
        if let (true, Some(keys)) = (adopt, &self.keys)
            && let Some(key) = keys.current_key()
            && keys.current == own.roster.epoch
        {
            let group = SealKey::Group { epoch: keys.current, key };
            match self.seal_env(vec![], group, &Body::Roster { roster: own.roster.clone() }) {
                Ok(env) => fx.push(Effect::Send(env)),
                Err(e) => tracing::warn!(error = %e, "roster publié non diffusé"),
            }
            let epoch = keys.current;
            self.set_roster(own.roster.clone(), &mut fx);
            fx.push(Effect::Emit(Event::GroupChanged { epoch }));
        }
        fx
    }

    pub fn recertify(
        &self,
        user: &UserId,
        name: Option<&str>,
        now: OffsetDateTime,
    ) -> Result<SignedBlob, ClientError> {
        let known = self
            .directory
            .people
            .get(user)
            .ok_or_else(|| ClientError::NoRecipient("personne absente de l'annuaire".into()))?;
        let mut cert = UserCert::read_unverified(&known.cert).map_err(crypto)?;
        if cert.role == Role::Admin {
            return Err(ClientError::Invalid("le certificat de l'admin est l'ancre".into()));
        }
        if let Some(name) = name {
            cert.name = name.to_owned();
        }
        cert.issuer = self.me.clone();
        cert.issued_at = now.unix_timestamp().max(cert.issued_at);
        cert.sign(self.identity.signing_key()).map_err(crypto)
    }

    pub fn certified_by(&self, issuer: &DeviceId) -> Vec<UserId> {
        self.directory
            .people
            .iter()
            .filter(|(_, k)| UserCert::read_unverified(&k.cert).is_ok_and(|c| &c.issuer == issuer))
            .map(|(id, _)| id.clone())
            .collect()
    }

    pub fn apply_directory(
        &mut self,
        me: &UserId,
        admin: &UserId,
        users: &[DirectoryUser],
    ) -> (Vec<Effect>, bool) {
        let mut fx = Vec::new();
        let now = OffsetDateTime::now_utc();
        self.me_user = Some(me.clone());
        self.read_due = false;
        let before = self.directory.clone();
        let applied = self.directory.apply(admin, users);
        if self.directory != before
            && let Err(e) = self.keyring.save_directory(&self.directory)
        {
            fx.push(Effect::Emit(Event::KeyringError { message: e.0 }));
        }
        for event in applied.events {
            let event = match event {
                DirectoryEvent::Changed => Event::DirectoryChanged,
                DirectoryEvent::Rejected { user, reason } => {
                    tracing::warn!(user = %user, %reason, "objet de l'annuaire refusé");
                    Event::DirectoryRejected { user, reason: reason.to_string() }
                }
                DirectoryEvent::KeysChanged { user } => Event::KeysChanged { user },
                DirectoryEvent::Refetch { .. } => continue,
            };
            fx.push(Effect::Emit(event));
        }
        if let Some(people) = applied.people {
            if people != self.people
                && !fx.iter().any(|f| matches!(f, Effect::Emit(Event::DirectoryChanged)))
            {
                fx.push(Effect::Emit(Event::DirectoryChanged));
            }
            self.people = people;
            self.people_at = Some(now);
            self.retry_quarantine(now, &mut fx);
            self.finish_invite(&mut fx);
            self.finish_service(&mut fx);
            self.resend_profile(&mut fx);
            self.resend_update(&mut fx);
        }
        let fork = self.roster.as_ref().is_some_and(|r| self.directory.is_fork(me, r));
        if fork && !self.fork {
            tracing::warn!("le journal publié de ma personne diffère de mon roster");
            fx.push(Effect::Emit(Event::DirectoryFork));
        }
        self.fork = fork;
        (fx, applied.again)
    }

    pub fn admin_root(
        &self,
        admin: &UserId,
        name: &str,
        now: OffsetDateTime,
    ) -> Result<(SignedBlob, SignedBlob), ClientError> {
        let (_, roster) = self.group()?;
        if self.has_anchor() {
            return Err(ClientError::Invalid("l'annuaire a déjà une ancre".into()));
        }
        let me = roster.member(&self.me).ok_or_else(|| ClientError::NotMember(self.me.clone()))?;
        let genesis = Genesis {
            device_id: self.me.clone(),
            name: me.name.clone(),
            sign_key: self.identity.public_key(),
            exchange_key: self.exchange.public_key(),
        };
        let key = self.identity.signing_key();
        let cert = UserCert::new(
            admin.clone(),
            name,
            Role::Admin,
            genesis,
            now.unix_timestamp(),
            self.me.clone(),
        )
        .sign(key)
        .map_err(crypto)?;
        let entry =
            RosterEntry::new(admin.clone(), 1, GENESIS_PREV, self.me.clone(), roster.clone())
                .sign(key)
                .map_err(crypto)?;
        Ok((cert, entry))
    }

    pub fn adopt_existing_root(
        &mut self,
        admin: &UserId,
        cert: &SignedBlob,
    ) -> Result<Vec<Effect>, ClientError> {
        let (_, roster) = self.group()?;
        let root = verify_root(cert, &anchor(cert)).map_err(crypto)?;
        let g = &root.genesis;
        let mine = roster
            .member(&g.device_id)
            .is_some_and(|m| m.sign_key == g.sign_key && m.exchange_key == g.exchange_key);
        if &root.user != admin || !mine {
            return Err(ClientError::Invalid(
                "certificat de l'admin publié par un appareil hors de mon groupe".into(),
            ));
        }
        Ok(self.adopt_admin_root(cert))
    }

    pub fn adopt_admin_root(&mut self, cert: &SignedBlob) -> Vec<Effect> {
        let mut fx = Vec::new();
        self.directory = DirectoryState::with_anchor(anchor(cert));
        if let Err(e) = self.keyring.save_directory(&self.directory) {
            fx.push(Effect::Emit(Event::KeyringError { message: e.0 }));
        }
        fx
    }

    fn group(&self) -> Result<(&GroupKeys, &Roster), ClientError> {
        match (&self.keys, &self.roster) {
            (Some(k), Some(r)) => Ok((k, r)),
            _ => Err(ClientError::NoGroup),
        }
    }

    fn seal_env(
        &self,
        to: Vec<DeviceId>,
        key: SealKey<'_>,
        body: &Body,
    ) -> Result<Envelope, CryptoError> {
        let empty = Payload { enc: Encoding::Xchacha20poly1305, data: Vec::new() };
        let mut env = Envelope::new(self.me.clone(), to, empty);
        env.payload = seal(&env, key, self.identity.signing_key(), body)?;
        Ok(env)
    }

    pub fn seal_content(
        &self,
        content: &Content,
        to: Vec<DeviceId>,
    ) -> Result<Envelope, ClientError> {
        let (keys, roster) = self.group()?;
        if let Some(id) = to.iter().find(|id| !roster.contains(id)) {
            return Err(ClientError::NotMember(id.clone()));
        }
        let key = keys.current_key().ok_or(ClientError::NoGroup)?;
        let body = body_of(content);
        self.seal_env(to, SealKey::Group { epoch: keys.current, key }, &body).map_err(crypto)
    }

    pub fn seal_otp(&self, otp: &Otp, to: Vec<DeviceId>) -> Result<Envelope, ClientError> {
        let (keys, roster) = self.group()?;
        if let Some(id) = to.iter().find(|id| !roster.contains(id)) {
            return Err(ClientError::NotMember(id.clone()));
        }
        let key = keys.current_key().ok_or(ClientError::NoGroup)?;
        let body = Body::Otp(otp.clone());
        self.seal_env(to, SealKey::Group { epoch: keys.current, key }, &body).map_err(crypto)
    }

    pub fn seal_read(&self, user: &UserId, until: u64) -> Result<Option<Envelope>, ClientError> {
        let to = self.my_devices_with(ot_proto::FEATURE_READ_V1)?;
        if to.is_empty() || until == 0 {
            return Ok(None);
        }
        let body = Body::Read { user: user.clone(), until };
        self.seal_to_devices(to, false, &body).map(Some)
    }

    fn my_devices_with(&self, feature: &str) -> Result<Vec<DeviceId>, ClientError> {
        let (_, roster) = self.group()?;
        let Some(me) = self.my_person() else {
            return Ok(Vec::new());
        };
        Ok(me
            .devices
            .iter()
            .filter(|d| d.id != self.me && d.kind != Some(DeviceKind::Cli))
            .filter(|d| d.has(feature) && roster.contains(&d.id))
            .map(|d| d.id.clone())
            .collect())
    }

    fn seal_to_devices(
        &self,
        to: Vec<DeviceId>,
        to_user: bool,
        body: &Body,
    ) -> Result<Envelope, ClientError> {
        if to_user {
            return self.seal_multi(to, body);
        }
        let (keys, roster) = self.group()?;
        if let Some(id) = to.iter().find(|id| !roster.contains(id)) {
            return Err(ClientError::NotMember(id.clone()));
        }
        let key = keys.current_key().ok_or(ClientError::NoGroup)?;
        self.seal_env(to, SealKey::Group { epoch: keys.current, key }, body).map_err(crypto)
    }

    pub fn seal_reply(
        &self,
        text: &str,
        quote: &Quote,
        to: Vec<DeviceId>,
        to_user: bool,
    ) -> Result<Vec<Envelope>, ClientError> {
        let text = text.trim();
        if text.is_empty() {
            return Err(ClientError::Invalid("réponse vide".into()));
        }
        if to.is_empty() {
            return Err(ClientError::Invalid("réponse sans destinataire".into()));
        }
        let (able, older) = self.split_by(to, ot_proto::FEATURE_REPLY_V1, to_user);
        let quoted = post_body(Some(text), &[], Some(quote));
        [(able, quoted), (older, body_of(&crate::classify(text)))]
            .into_iter()
            .filter(|(to, _)| !to.is_empty())
            .map(|(to, body)| self.seal_to_devices(to, to_user, &body))
            .collect()
    }

    pub fn seal_delete(
        &self,
        messages: &[Ulid],
        everyone: Option<&UserId>,
    ) -> Result<Vec<Envelope>, ClientError> {
        let mut ids: Vec<Ulid> = Vec::with_capacity(messages.len());
        for id in messages {
            if !ids.contains(id) {
                ids.push(*id);
            }
        }
        if ids.is_empty() || ids.len() > ot_crypto::MAX_DELETED {
            return Err(ClientError::Invalid("1 à 100 messages à supprimer".into()));
        }
        let to = match everyone {
            Some(user) => self.deleting_devices(user)?,
            None => self.my_devices_with(ot_proto::FEATURE_DELETE_V1)?,
        };
        if to.is_empty() {
            return Ok(Vec::new());
        }
        let body = Body::Delete { messages: ids };
        Ok(vec![self.seal_to_devices(to, everyone.is_some(), &body)?])
    }

    fn deleting_devices(&self, user: &UserId) -> Result<Vec<DeviceId>, ClientError> {
        let mut to = self.recipients(user)?;
        to.retain(|id| self.device_has(id, ot_proto::FEATURE_DELETE_V1));
        let person = self.others().find(|p| &p.id == user);
        if !person.is_some_and(|p| p.devices.iter().any(|d| to.contains(&d.id))) {
            let name = person.map_or("cette personne", |p| p.name.as_str());
            return Err(ClientError::Outdated(format!(
                "aucun appareil de {name} ne sait supprimer un message"
            )));
        }
        Ok(to)
    }

    fn device_has(&self, id: &DeviceId, feature: &str) -> bool {
        self.people.iter().flat_map(|p| &p.devices).any(|d| &d.id == id && d.has(feature))
    }

    fn split_by(
        &self,
        to: Vec<DeviceId>,
        feature: &str,
        to_user: bool,
    ) -> (Vec<DeviceId>, Vec<DeviceId>) {
        let (able, older): (Vec<_>, Vec<_>) =
            to.iter().cloned().partition(|id| self.device_has(id, feature));
        let only_mine =
            |part: &[DeviceId]| !part.is_empty() && part.iter().all(|id| self.is_mine(id));
        if to_user && (only_mine(&able) || only_mine(&older)) {
            return (Vec::new(), to);
        }
        (able, older)
    }

    pub fn post_thumbs_that_fit(
        &self,
        text: Option<&str>,
        files: &[Attachment],
        reply: Option<&Quote>,
        to: &[DeviceId],
        to_user: bool,
    ) -> Result<usize, ClientError> {
        let mut files = files.to_vec();
        loop {
            let body = post_body(text, &files, reply);
            let env = self.seal_to_devices(to.to_vec(), to_user, &body)?;
            let kept = files.iter().filter(|f| f.thumb.is_some()).count();
            if env.encoded_len() <= ot_proto::MAX_ENVELOPE_BYTES {
                return Ok(kept);
            }
            match files.iter_mut().rev().find(|f| f.thumb.is_some()) {
                Some(last) => last.thumb = None,
                None => {
                    return Err(ClientError::TooLarge(
                        "message trop gros : raccourcir le texte ou envoyer moins de fichiers"
                            .into(),
                    ));
                }
            }
        }
    }

    pub fn seal_post(
        &self,
        text: Option<&str>,
        files: &[Attachment],
        reply: Option<&Quote>,
        to: Vec<DeviceId>,
        to_user: bool,
    ) -> Result<Vec<Envelope>, ClientError> {
        if to.is_empty() {
            return Err(ClientError::Invalid("envoi groupé sans destinataire".into()));
        }
        let (able, older) = self.split_by(to, ot_proto::FEATURE_POST_V1, to_user);
        let (quoting, plain) = match reply {
            Some(_) => self.split_by(able, ot_proto::FEATURE_REPLY_V1, to_user),
            None => (Vec::new(), able),
        };
        let mut envs = Vec::new();
        for (to, reply) in [(quoting, reply), (plain, None)] {
            if !to.is_empty() {
                envs.push(self.seal_to_devices(to, to_user, &post_body(text, files, reply))?);
            }
        }
        if !older.is_empty() {
            if let Some(text) = text {
                let body = body_of(&crate::classify(text));
                envs.push(self.seal_to_devices(older.clone(), to_user, &body)?);
            }
            for f in files {
                envs.push(self.seal_to_devices(older.clone(), to_user, &f.meta.body())?);
            }
        }
        Ok(envs)
    }

    pub fn seal_file(&self, meta: &FileMeta, to: Vec<DeviceId>) -> Result<Envelope, ClientError> {
        let (keys, roster) = self.group()?;
        if let Some(id) = to.iter().find(|id| !roster.contains(id)) {
            return Err(ClientError::NotMember(id.clone()));
        }
        let key = keys.current_key().ok_or(ClientError::NoGroup)?;
        self.seal_env(to, SealKey::Group { epoch: keys.current, key }, &meta.body()).map_err(crypto)
    }

    pub fn file(&self, blob_id: &BlobId) -> Result<Option<StoredFile>, ClientError> {
        let files = self.keyring.load_files().map_err(keyring_err)?;
        Ok(files.into_iter().find(|f| &f.blob_id == blob_id))
    }

    pub fn files(&self) -> Result<Vec<FileInfo>, ClientError> {
        let mut files = self.keyring.load_files().map_err(keyring_err)?;
        prune_offers(&mut files, OffsetDateTime::now_utc());
        Ok(files.iter().filter(|f| !f.retrieved).map(StoredFile::info).collect())
    }

    pub fn file_retrieved(&self, blob_id: &BlobId) -> Result<(), ClientError> {
        let mut files = self.keyring.load_files().map_err(keyring_err)?;
        let Some(file) = files.iter_mut().find(|f| &f.blob_id == blob_id && !f.retrieved) else {
            return Ok(());
        };
        file.retrieved = true;
        self.keyring.save_files(&files).map_err(keyring_err)
    }

    pub fn forget_file(&self, blob_id: &BlobId) -> Result<(), ClientError> {
        let mut files = self.keyring.load_files().map_err(keyring_err)?;
        let before = files.len();
        files.retain(|f| &f.blob_id != blob_id);
        if files.len() != before {
            self.keyring.save_files(&files).map_err(keyring_err)?;
        }
        Ok(())
    }

    pub fn forget_messages(&self, messages: &[Ulid]) -> Result<(), ClientError> {
        self.forget_offers(messages, &Origin::default()).map_err(keyring_err)
    }

    fn forget_offers(&self, messages: &[Ulid], by: &Origin) -> Result<(), KeyringError> {
        let mut files = self.keyring.load_files()?;
        let before = files.len();
        files.retain(|f| !(messages.contains(&f.msg_id) && by.may_delete(&f.origin)));
        if files.len() != before {
            self.keyring.save_files(&files)?;
        }
        Ok(())
    }

    pub fn upload(
        &self,
        source_id: &str,
        size: u64,
        now: OffsetDateTime,
    ) -> Result<Option<PendingUpload>, ClientError> {
        let uploads = self.keyring.load_uploads().map_err(keyring_err)?;
        Ok(uploads
            .into_iter()
            .find(|u| u.source_id == source_id && u.meta.size == size && u.expires_at > now))
    }

    pub fn uploads_of(&self, source_id: &str) -> Result<Vec<PendingUpload>, ClientError> {
        let uploads = self.keyring.load_uploads().map_err(keyring_err)?;
        Ok(uploads.into_iter().filter(|u| u.source_id == source_id).collect())
    }

    pub fn save_upload(
        &self,
        upload: PendingUpload,
        now: OffsetDateTime,
    ) -> Result<(), ClientError> {
        let mut uploads = self.keyring.load_uploads().map_err(keyring_err)?;
        uploads.retain(|u| u.source_id != upload.source_id && u.expires_at > now);
        uploads.push(upload);
        self.keyring.save_uploads(&uploads).map_err(keyring_err)
    }

    pub fn forget_upload(&self, source_id: &str) -> Result<(), ClientError> {
        let mut uploads = self.keyring.load_uploads().map_err(keyring_err)?;
        let before = uploads.len();
        uploads.retain(|u| u.source_id != source_id);
        if uploads.len() != before {
            self.keyring.save_uploads(&uploads).map_err(keyring_err)?;
        }
        Ok(())
    }

    pub fn keep_sent(&self, source_id: &str) -> Result<(), ClientError> {
        let upload = self.uploads_of(source_id)?.into_iter().next().ok_or_else(|| {
            ClientError::Invalid("aucun envoi en cours pour ce fichier".to_owned())
        })?;
        let now = OffsetDateTime::now_utc();
        let Some(stored) = stored_from_body(
            Ulid::generate(),
            self.me.clone(),
            now,
            now,
            upload.meta.body(),
            Origin::default(),
        ) else {
            return Ok(());
        };
        let mut files = self.keyring.load_files().map_err(keyring_err)?;
        if !add_offer(&mut files, stored, now) {
            return Err(ClientError::Invalid(BLOB_TAKEN.to_owned()));
        }
        self.keyring.save_files(&files).map_err(keyring_err)
    }

    pub fn sponsor(
        &mut self,
        token: [u8; ot_crypto::TOKEN_LEN],
        expires_at: OffsetDateTime,
    ) -> Result<PairingCode, ClientError> {
        self.group()?;
        let code = PairingCode { token, secret: PairingSecret::generate() };
        let now = OffsetDateTime::now_utc();
        self.sponsoring.retain(|s| s.expires_at > now);
        self.sponsoring.push(Sponsoring {
            token_id: code.token_id(),
            secret: code.secret.clone(),
            expires_at,
        });
        Ok(code)
    }

    pub fn start_join(
        &mut self,
        code: &PairingCode,
        sponsor: DeviceId,
        name: &str,
    ) -> Result<Envelope, ClientError> {
        let body = Body::PairRequest {
            name: name.to_owned(),
            sign_key: self.identity.public_key(),
            exchange_key: self.exchange.public_key(),
        };
        let key = SealKey::Pairing { token_id: code.token_id(), secret: &code.secret };
        let env = self.seal_env(vec![sponsor.clone()], key, &body).map_err(crypto)?;
        self.joining =
            Some(Joining { token_id: code.token_id(), secret: code.secret.clone(), sponsor });
        Ok(env)
    }

    pub fn offer(&mut self, name: &str) -> Result<PairingOffer, ClientError> {
        let secret = PairingSecret::generate();
        let offer = PairingOffer::new(
            self.me.clone(),
            name,
            self.identity.signing_key(),
            self.exchange.public_key(),
            secret.clone(),
        )
        .map_err(|e| ClientError::Invalid(e.to_string()))?;
        self.joining_qr = Some(secret);
        Ok(offer)
    }

    pub fn restore_offer(&mut self, secret: PairingSecret) {
        self.joining_qr = Some(secret);
    }

    pub fn restore_join(&mut self, code: &PairingCode, sponsor: DeviceId) {
        self.joining =
            Some(Joining { token_id: code.token_id(), secret: code.secret.clone(), sponsor });
    }

    pub fn is_joining(&self) -> bool {
        self.joining.is_some() || self.joining_qr.is_some()
    }

    pub fn check_offer(&self, offer: &PairingOffer) -> Result<(), ClientError> {
        let (_, roster) = self.group()?;
        offer.verify().map_err(|e| ClientError::Pairing(e.to_string()))?;
        let known = roster.members.iter().any(|m| {
            m.device_id == offer.device_id
                || m.sign_key == offer.sign_key
                || m.exchange_key == offer.exchange_key
        });
        if known {
            return Err(ClientError::AlreadyMember("appareil déjà membre du groupe".into()));
        }
        Ok(())
    }

    pub fn welcome_offer(
        &mut self,
        offer: &PairingOffer,
    ) -> Result<(Envelope, Vec<Effect>), ClientError> {
        let member = Member {
            device_id: offer.device_id.clone(),
            name: offer.name.clone(),
            sign_key: offer.sign_key,
            exchange_key: offer.exchange_key,
            added_epoch: 0,
        };
        let key = SealKey::PairQr { recipient: offer.exchange_key, secret: &offer.secret };
        let mut fx = Vec::new();
        let welcome = self.admit(member, key, &mut fx)?;
        Ok((welcome, fx))
    }

    fn admit(
        &mut self,
        mut member: Member,
        key: SealKey<'_>,
        fx: &mut Vec<Effect>,
    ) -> Result<Envelope, ClientError> {
        let (keys, roster) = self.group()?;
        let epoch = keys.current;
        member.added_epoch = epoch;
        let (device_id, name) = (member.device_id.clone(), member.name.clone());
        let next =
            roster::with_member(roster, member).map_err(|e| ClientError::Pairing(e.to_string()))?;
        let current = keys.current_key().ok_or(ClientError::NoGroup)?.clone();
        let body = Body::PairWelcome {
            keys: keys
                .epochs
                .iter()
                .map(|e| EpochKey { epoch: e.epoch, key: e.key.clone() })
                .collect(),
            roster: next.clone(),
            anchor: self.directory.anchor,
        };
        let welcome = self.seal_env(vec![device_id.clone()], key, &body).map_err(crypto)?;
        let group = SealKey::Group { epoch, key: &current };
        let broadcast =
            self.seal_env(vec![], group, &Body::Roster { roster: next.clone() }).map_err(crypto)?;
        self.set_roster(next, fx);
        fx.push(Effect::Send(broadcast));
        fx.push(Effect::Emit(Event::PairingCompleted { device_id, name }));
        fx.push(Effect::Emit(Event::GroupChanged { epoch }));
        Ok(welcome)
    }

    pub fn rename_member(&mut self, id: &DeviceId, name: &str) -> Result<Vec<Effect>, ClientError> {
        let (keys, roster) = self.group()?;
        if roster.member(id).is_some_and(|m| m.name == name) {
            return Ok(Vec::new());
        }
        let next =
            roster::renamed(roster, id, name).map_err(|e| ClientError::Invalid(e.to_string()))?;
        let epoch = keys.current;
        let key = keys.current_key().ok_or(ClientError::NoGroup)?;
        let broadcast = self
            .seal_env(vec![], SealKey::Group { epoch, key }, &Body::Roster { roster: next.clone() })
            .map_err(crypto)?;
        let mut fx = Vec::new();
        self.set_roster(next, &mut fx);
        fx.push(Effect::Send(broadcast));
        fx.push(Effect::Emit(Event::GroupChanged { epoch }));
        Ok(fx)
    }

    pub fn rotate(
        &mut self,
        exclude: &[DeviceId],
        now: OffsetDateTime,
    ) -> Result<(u32, Vec<Envelope>, Vec<Effect>), ClientError> {
        let (keys, roster) = self.group()?;
        if exclude.contains(&self.me) {
            return Err(ClientError::Invalid("impossible de s'exclure soi-même".into()));
        }
        if let Some(id) = exclude.iter().find(|id| !roster.contains(id)) {
            return Err(ClientError::NotMember(id.clone()));
        }
        let epoch = keys
            .current
            .checked_add(1)
            .ok_or(ClientError::Invalid("époque maximale atteinte".into()))?;
        let key = GroupKey::generate();
        let next = roster::rotated(roster, epoch, exclude);
        let body = Body::GroupKey { epoch, key: key.clone(), roster: next.clone() };
        let mut envs = Vec::new();
        for m in next.members.iter().filter(|m| m.device_id != self.me) {
            let sealed = SealKey::Device { recipient: m.exchange_key };
            envs.push(self.seal_env(vec![m.device_id.clone()], sealed, &body).map_err(crypto)?);
        }
        let mut fx = Vec::new();
        if let Some(keys) = self.keys.as_mut() {
            keys.advance(epoch, key, Some(self.me.clone()), now);
        }
        self.save_keys(&mut fx);
        self.set_roster(next, &mut fx);
        fx.push(Effect::Emit(Event::GroupChanged { epoch }));
        Ok((epoch, envs, fx))
    }

    pub fn process(&mut self, seq: i64, env: Envelope, now: OffsetDateTime) -> Vec<Effect> {
        let mut fx = Vec::new();
        if self.process_one(seq, env, now, &mut fx) {
            self.retry_quarantine(now, &mut fx);
        }
        fx
    }

    fn process_one(
        &mut self,
        seq: i64,
        env: Envelope,
        now: OffsetDateTime,
        fx: &mut Vec<Effect>,
    ) -> bool {
        match self.handle(seq, &env, now, fx) {
            Ok(Handled::Done) => false,
            Ok(Handled::KeysChanged) => true,
            Ok(Handled::Quarantine) => {
                self.put_aside(seq, env, now, fx);
                false
            }
            Err(Reject::Ignored(why)) => {
                tracing::debug!(seq, msg_id = %env.msg_id, why, "message ignoré");
                false
            }
            Err(Reject::Reason(reason)) => {
                tracing::warn!(seq, msg_id = %env.msg_id, from = %env.from, reason, "message rejeté");
                fx.push(Effect::Emit(Event::Rejected {
                    msg_id: env.msg_id,
                    from: env.from,
                    reason,
                }));
                false
            }
        }
    }

    fn handle(
        &mut self,
        seq: i64,
        env: &Envelope,
        now: OffsetDateTime,
        fx: &mut Vec<Effect>,
    ) -> Result<Handled, Reject> {
        match Header::parse(&env.payload)? {
            Header::Group { epoch } => {
                let Some(entry) = self.keys.as_ref().and_then(|k| k.get(epoch)) else {
                    return Ok(Handled::Quarantine);
                };
                let opened = open(env, OpenKey::Group(&entry.key))?;
                let roster = self.roster.as_ref().ok_or("aucun roster")?;
                let sender = roster.member(&env.from).ok_or("expéditeur hors roster")?;
                opened.verify(&sender.sign_key)?;
                match opened.body()? {
                    Body::Roster { roster } => self.on_roster(env, epoch, roster, fx),
                    body => {
                        self.deliver(seq, env, body, Origin::default(), now, fx)?.map_err(|kind| {
                            Reject::Reason(format!("{kind} inattendu sous la clé de groupe"))
                        })
                    }
                }
            }
            Header::Pairing { token_id } => {
                if let Some(i) = self
                    .sponsoring
                    .iter()
                    .position(|s| s.token_id == token_id && s.expires_at > now)
                {
                    self.on_pair_request(i, env, fx)
                } else if self.joining.as_ref().is_some_and(|j| j.token_id == token_id) {
                    self.on_pair_welcome(env, now, fx)
                } else if let Some(i) =
                    self.invites.iter().position(|r| r.token_id == token_id && r.alive(now))
                {
                    self.on_invite_request(i, env, fx)
                } else if self.pending_invite.as_ref().is_some_and(|p| p.token_id == token_id) {
                    self.on_invite_welcome(env, fx)
                } else {
                    Err("appairage inconnu ou expiré".into())
                }
            }
            Header::Device { .. } => self.on_group_key(env, now, fx),
            Header::PairQr { .. } => {
                let Some(secret) = &self.joining_qr else {
                    return Err("appairage par QR inconnu ou terminé".into());
                };
                let opened = open(env, OpenKey::PairQr(&self.exchange, secret))?;
                match opened.body()? {
                    body @ Body::ServiceWelcome { .. } => {
                        self.on_service_welcome(env, opened, body)
                    }
                    _ => self.adopt_welcome(env, opened, now, fx),
                }
            }
            Header::Multi { .. } => {
                let Some((sign_key, mut origin)) = self.sender(&env.from) else {
                    return Ok(Handled::Quarantine);
                };
                let opened = open(env, OpenKey::Multi { me: &self.me, key: &self.exchange })?;
                opened.verify(&sign_key)?;
                if origin.from_user.is_none() {
                    origin.to_user = self.addressee(&env.to);
                }
                let body = opened.body()?;
                if shown_to_people(&body) && self.copy_without_addressee(env) {
                    self.read_due = true;
                    return Ok(Handled::Quarantine);
                }
                self.deliver(seq, env, body, origin, now, fx)?
                    .map_err(|kind| Reject::Reason(format!("{kind} inattendu en 0x05")))
            }
        }
    }

    fn deliver(
        &mut self,
        seq: i64,
        env: &Envelope,
        body: Body,
        origin: Origin,
        now: OffsetDateTime,
        fx: &mut Vec<Effect>,
    ) -> Result<Result<Handled, &'static str>, Reject> {
        let content = match body {
            Body::Text { body } => Content::text(body),
            Body::Link { body } => Content::link(body),
            body @ Body::File { .. } => {
                return self.on_file(seq, env, body, origin, now, fx).map(Ok);
            }
            Body::Read { user, until } => {
                fx.push(Effect::Emit(Event::Read { user, until }));
                return Ok(Ok(Handled::Done));
            }
            Body::Post { text: Some(text), files, reply } if files.is_empty() => {
                fx.push(Effect::Emit(Event::Message(Received {
                    seq,
                    msg_id: env.msg_id,
                    from: env.from.clone(),
                    to: env.to.clone(),
                    created_at: env.created_at,
                    content: crate::classify(&text),
                    reply,
                    origin,
                })));
                return Ok(Ok(Handled::Done));
            }
            Body::Post { text, files, reply } => {
                return self.on_post(seq, env, text, files, reply, origin, now, fx).map(Ok);
            }
            Body::Delete { messages } => {
                self.forget_offers(&messages, &origin).map_err(|e| Reject::Reason(e.0))?;
                self.forget_quarantined(&messages, &origin, fx);
                let their_devices = self.devices_of(origin.from_user.as_ref());
                fx.push(Effect::Emit(Event::Deleted { messages, origin, their_devices }));
                return Ok(Ok(Handled::Done));
            }
            Body::Profile { photo, updated_at } => {
                return self.on_profile(env, photo, updated_at, &origin, fx).map(Ok);
            }
            Body::Update { version, sha256 } => {
                return self.on_update(env, version, sha256, &origin, now, fx).map(Ok);
            }
            Body::Otp(otp) => {
                fx.push(Effect::Emit(Event::Otp(ReceivedOtp {
                    seq,
                    msg_id: env.msg_id,
                    from: env.from.clone(),
                    to: env.to.clone(),
                    created_at: env.created_at,
                    otp,
                    origin,
                })));
                return Ok(Ok(Handled::Done));
            }
            other => return Ok(Err(other.kind())),
        };
        fx.push(Effect::Emit(Event::Message(Received {
            seq,
            msg_id: env.msg_id,
            from: env.from.clone(),
            to: env.to.clone(),
            created_at: env.created_at,
            content,
            reply: None,
            origin,
        })));
        Ok(Ok(Handled::Done))
    }

    fn on_roster(
        &mut self,
        env: &Envelope,
        epoch: u32,
        new: Roster,
        fx: &mut Vec<Effect>,
    ) -> Result<Handled, Reject> {
        if new.epoch != epoch {
            return Err("roster d'une autre époque que sa clé".into());
        }
        let current = self.roster.as_ref().ok_or("aucun roster")?;
        roster::check_replacement(current, &new, &env.from, &self.me)?;
        self.set_roster(new, fx);
        fx.push(Effect::Emit(Event::GroupChanged { epoch }));
        Ok(Handled::Done)
    }

    fn on_file(
        &mut self,
        seq: i64,
        env: &Envelope,
        body: Body,
        origin: Origin,
        now: OffsetDateTime,
        fx: &mut Vec<Effect>,
    ) -> Result<Handled, Reject> {
        let stored =
            stored_from_body(env.msg_id, env.from.clone(), env.created_at, now, body, origin)
                .ok_or("corps de fichier attendu")?;
        let file = stored.info();
        let mut files = self.keyring.load_files().map_err(|e| Reject::Reason(e.0))?;
        if !add_offer(&mut files, stored, now) {
            return Err(BLOB_TAKEN.into());
        }
        self.keyring.save_files(&files).map_err(|e| Reject::Reason(e.0))?;
        fx.push(Effect::Emit(Event::File(ReceivedFile { seq, file, to: env.to.clone() })));
        Ok(Handled::Done)
    }

    #[allow(clippy::too_many_arguments)]
    fn on_post(
        &mut self,
        seq: i64,
        env: &Envelope,
        text: Option<String>,
        files: Vec<ot_crypto::PostFile>,
        reply: Option<Quote>,
        origin: Origin,
        now: OffsetDateTime,
        fx: &mut Vec<Effect>,
    ) -> Result<Handled, Reject> {
        let mut offers = self.keyring.load_files().map_err(|e| Reject::Reason(e.0))?;
        let mut items = Vec::with_capacity(files.len());
        for f in files {
            let (thumb, duration_ms) = (f.thumb.clone(), f.duration_ms);
            let stored = stored_from_body(
                env.msg_id,
                env.from.clone(),
                env.created_at,
                now,
                f.file_body(),
                origin.clone(),
            )
            .ok_or("corps de fichier attendu")?;
            items.push(PostItem { file: stored.info(), thumb, duration_ms });
            if !add_offer(&mut offers, stored, now) {
                return Err(BLOB_TAKEN.into());
            }
        }
        self.keyring.save_files(&offers).map_err(|e| Reject::Reason(e.0))?;
        fx.push(Effect::Emit(Event::Post(ReceivedPost {
            seq,
            msg_id: env.msg_id,
            from: env.from.clone(),
            to: env.to.clone(),
            created_at: env.created_at,
            text,
            files: items,
            reply,
            origin,
        })));
        Ok(Handled::Done)
    }

    fn on_pair_request(
        &mut self,
        i: usize,
        env: &Envelope,
        fx: &mut Vec<Effect>,
    ) -> Result<Handled, Reject> {
        let opened = open(env, OpenKey::Pairing(&self.sponsoring[i].secret))?;
        let Body::PairRequest { name, sign_key, exchange_key } = opened.body()? else {
            return Err("pair_request attendu".into());
        };
        opened.verify(&sign_key)?;
        let member =
            Member { device_id: env.from.clone(), name, sign_key, exchange_key, added_epoch: 0 };
        let (token_id, secret) = (self.sponsoring[i].token_id, self.sponsoring[i].secret.clone());
        let pairing = SealKey::Pairing { token_id, secret: &secret };
        let mut admitted = Vec::new();
        let welcome = self
            .admit(member, pairing, &mut admitted)
            .map_err(|e| Reject::Reason(e.to_string()))?;
        self.sponsoring.remove(i);
        fx.push(Effect::Send(welcome));
        fx.extend(admitted);
        Ok(Handled::Done)
    }

    fn on_pair_welcome(
        &mut self,
        env: &Envelope,
        now: OffsetDateTime,
        fx: &mut Vec<Effect>,
    ) -> Result<Handled, Reject> {
        let joining = self.joining.as_ref().ok_or("aucun appairage en cours")?;
        if env.from != joining.sponsor {
            return Err("pair_welcome d'un autre appareil que le parrain".into());
        }
        let opened = open(env, OpenKey::Pairing(&joining.secret))?;
        self.adopt_welcome(env, opened, now, fx)
    }

    fn adopt_welcome(
        &mut self,
        env: &Envelope,
        opened: Opened,
        now: OffsetDateTime,
        fx: &mut Vec<Effect>,
    ) -> Result<Handled, Reject> {
        let Body::PairWelcome { keys, roster, anchor } = opened.body()? else {
            return Err("pair_welcome attendu".into());
        };
        let sponsor = roster.member(&env.from).ok_or("parrain absent du roster")?;
        opened.verify(&sponsor.sign_key)?;
        roster::check_shape(&roster, &self.me)?;
        let me = roster.member(&self.me).ok_or("appareil absent du roster")?;
        if me.sign_key != self.identity.public_key()
            || me.exchange_key != self.exchange.public_key()
        {
            return Err("le roster ne porte pas les clés de cet appareil".into());
        }
        let current = keys
            .iter()
            .find(|k| k.epoch == roster.epoch)
            .ok_or("clé de l'époque courante absente")?;
        let mut group = GroupKeys::new(roster.epoch, current.key.clone());
        for k in keys.iter().filter(|k| k.epoch != roster.epoch) {
            group.insert_retired(k.epoch, k.key.clone(), None, now);
        }
        let epoch = roster.epoch;
        self.keys = Some(group);
        self.joining = None;
        self.joining_qr = None;
        self.save_keys(fx);
        self.set_roster(roster, fx);
        if let Some(anchor) = anchor.filter(|_| !self.has_anchor()) {
            self.directory = DirectoryState::with_anchor(anchor);
            if let Err(e) = self.keyring.save_directory(&self.directory) {
                fx.push(Effect::Emit(Event::KeyringError { message: e.0 }));
            }
            self.read_due = true;
        }
        fx.push(Effect::Emit(Event::GroupChanged { epoch }));
        Ok(Handled::KeysChanged)
    }

    fn on_group_key(
        &mut self,
        env: &Envelope,
        now: OffsetDateTime,
        fx: &mut Vec<Effect>,
    ) -> Result<Handled, Reject> {
        let opened = open(env, OpenKey::Device(&self.exchange))?;
        let roster = self.roster.as_ref().ok_or("aucun groupe")?;
        let sender = roster.member(&env.from).ok_or("expéditeur hors roster")?;
        opened.verify(&sender.sign_key)?;
        let Body::GroupKey { epoch, key, roster: next } = opened.body()? else {
            return Err("group_key attendu".into());
        };
        if next.epoch != epoch {
            return Err("roster d'une autre époque que la clé".into());
        }
        roster::check_shape(&next, &self.me)?;
        roster::check_keys_unchanged(roster, &next)?;
        let keys = self.keys.as_mut().ok_or("aucun groupe")?;
        let from = Some(env.from.clone());
        let adopt_roster = if epoch > keys.current {
            keys.advance(epoch, key, from, now);
            true
        } else if epoch == keys.current {
            let Some(current) = keys.get(epoch) else {
                return Err("époque courante introuvable".into());
            };
            if current.key == key {
                return Err(Reject::Ignored("clé déjà connue"));
            }
            if !current.author.as_ref().is_some_and(|a| env.from < *a) {
                return Err(Reject::Ignored("rotation concurrente perdue"));
            }
            keys.advance(epoch, key, from, now);
            true
        } else {
            keys.insert_retired(epoch, key, from, now);
            false
        };
        self.save_keys(fx);
        if adopt_roster {
            self.set_roster(next, fx);
        }
        let current = self.keys.as_ref().map_or(epoch, |k| k.current);
        fx.push(Effect::Emit(Event::GroupChanged { epoch: current }));
        Ok(Handled::KeysChanged)
    }

    fn forget_quarantined(&mut self, messages: &[Ulid], by: &Origin, fx: &mut Vec<Effect>) {
        let mut changed = false;
        let mut kept = std::mem::take(&mut self.quarantine);
        kept.retain_mut(|q| {
            if !messages.contains(&q.env.msg_id) {
                return true;
            }
            let keep = match (&by.from_user, self.sender(&q.env.from)) {
                (None, _) => false,
                (Some(_), Some((_, sent))) => !by.may_delete(&sent),
                (Some(user), None) => {
                    if !q.deleted_by.contains(user) {
                        q.deleted_by.push(user.clone());
                        changed = true;
                    }
                    true
                }
            };
            changed |= !keep;
            keep
        });
        self.quarantine = kept;
        if changed {
            self.save_quarantine(fx);
        }
    }

    fn deleted_by_sender(&self, q: &Quarantined) -> bool {
        self.sender(&q.env.from)
            .and_then(|(_, sent)| sent.from_user)
            .is_some_and(|user| q.deleted_by.contains(&user))
    }

    fn put_aside(&mut self, seq: i64, env: Envelope, now: OffsetDateTime, fx: &mut Vec<Effect>) {
        tracing::debug!(seq, msg_id = %env.msg_id, "clé, expéditeur ou destinataire inconnu, message mis de côté");
        self.quarantine.retain(|q| now - q.received_at < RETIRED_KEY_LIFETIME);
        self.quarantine.push(Quarantined { seq, received_at: now, env, deleted_by: Vec::new() });
        let excess = self.quarantine.len().saturating_sub(MAX_QUARANTINE);
        for dropped in self.quarantine.drain(..excess) {
            tracing::warn!(msg_id = %dropped.env.msg_id, "quarantaine pleine, message abandonné");
            fx.push(Effect::Emit(Event::Rejected {
                msg_id: dropped.env.msg_id,
                from: dropped.env.from,
                reason: "quarantaine pleine".into(),
            }));
        }
        self.save_quarantine(fx);
    }

    fn retry_quarantine(&mut self, now: OffsetDateTime, fx: &mut Vec<Effect>) {
        loop {
            let all = std::mem::take(&mut self.quarantine);
            let known = |q: &Quarantined| match Header::parse(&q.env.payload) {
                Ok(Header::Group { epoch }) => {
                    self.keys.as_ref().is_some_and(|k| k.get(epoch).is_some())
                }
                Ok(Header::Multi { .. }) => {
                    self.sender(&q.env.from).is_some() && !self.copy_without_addressee(&q.env)
                }
                _ => true,
            };
            let (ready, waiting): (Vec<_>, Vec<_>) = all.into_iter().partition(known);
            self.quarantine = waiting;
            if ready.is_empty() {
                return;
            }
            self.save_quarantine(fx);
            let mut changed = false;
            for q in ready {
                if self.deleted_by_sender(&q) {
                    tracing::debug!(msg_id = %q.env.msg_id, "supprimé par son auteur avant d'être lu");
                    continue;
                }
                changed |= self.process_one(q.seq, q.env, now, fx);
            }
            if !changed {
                return;
            }
        }
    }

    fn set_roster(&mut self, roster: Roster, fx: &mut Vec<Effect>) {
        if let Err(e) = self.keyring.save_roster(&roster) {
            fx.push(Effect::Emit(Event::KeyringError { message: e.0 }));
        }
        self.roster = Some(roster);
    }

    fn save_keys(&mut self, fx: &mut Vec<Effect>) {
        if let Some(keys) = &self.keys
            && let Err(e) = self.keyring.save_group_keys(keys)
        {
            fx.push(Effect::Emit(Event::KeyringError { message: e.0 }));
        }
    }

    fn save_quarantine(&mut self, fx: &mut Vec<Effect>) {
        if let Err(e) = self.keyring.save_quarantine(&self.quarantine) {
            fx.push(Effect::Emit(Event::KeyringError { message: e.0 }));
        }
    }
}

fn shown_to_people(body: &Body) -> bool {
    matches!(
        body,
        Body::Text { .. }
            | Body::Link { .. }
            | Body::File { .. }
            | Body::Post { .. }
            | Body::Delete { .. }
            | Body::Otp(_)
    )
}

fn post_body(text: Option<&str>, files: &[Attachment], reply: Option<&Quote>) -> Body {
    Body::Post {
        text: text.map(str::to_owned),
        files: files.iter().map(Attachment::post_file).collect(),
        reply: reply.map(|q| Quote {
            excerpt: q.excerpt.chars().take(ot_crypto::MAX_EXCERPT_CHARS).collect(),
            ..q.clone()
        }),
    }
}

fn keyring_err(e: KeyringError) -> ClientError {
    ClientError::Invalid(e.to_string())
}

fn crypto(e: CryptoError) -> ClientError {
    ClientError::Crypto(e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{MemoryKeyring, Profiles};

    struct Dev {
        id: DeviceId,
        identity: Identity,
        keyring: Arc<MemoryKeyring>,
        secure: Secure,
    }

    impl Dev {
        fn new() -> Self {
            let id = DeviceId::generate();
            let identity = Identity::generate();
            let keyring = Arc::new(MemoryKeyring::new());
            let (secure, _) = Secure::load(id.clone(), identity.clone(), keyring.clone());
            Self { id, identity, keyring, secure }
        }

        fn member(&self, name: &str) -> Member {
            Member {
                device_id: self.id.clone(),
                name: name.into(),
                sign_key: self.identity.public_key(),
                exchange_key: self.secure.exchange.public_key(),
                added_epoch: 1,
            }
        }

        fn reload(&mut self) {
            let keyring: Arc<dyn Keyring> = self.keyring.clone();
            self.secure = Secure::load(self.id.clone(), self.identity.clone(), keyring).0;
        }

        fn send(&self, text: &str) -> Envelope {
            self.secure.seal_content(&Content::text(text), vec![]).unwrap()
        }

        fn receive(&mut self, env: Envelope) -> Vec<Effect> {
            self.secure.process(1, env, OffsetDateTime::now_utc())
        }
    }

    fn group(n: usize) -> Vec<Dev> {
        let mut devs: Vec<Dev> = (0..n).map(|_| Dev::new()).collect();
        let roster = Roster {
            epoch: 1,
            version: 1,
            members: devs.iter().enumerate().map(|(i, d)| d.member(&format!("d{i}"))).collect(),
        };
        let keys = GroupKeys::new(1, GroupKey::generate());
        for d in &mut devs {
            d.keyring.save_group_keys(&keys).unwrap();
            d.keyring.save_roster(&roster).unwrap();
            d.reload();
        }
        devs
    }

    fn texts(fx: &[Effect]) -> Vec<String> {
        fx.iter()
            .filter_map(|f| match f {
                Effect::Emit(Event::Message(m)) => Some(m.content.body.clone()),
                _ => None,
            })
            .collect()
    }

    fn rejected(fx: &[Effect]) -> Vec<String> {
        fx.iter()
            .filter_map(|f| match f {
                Effect::Emit(Event::Rejected { reason, .. }) => Some(reason.clone()),
                _ => None,
            })
            .collect()
    }

    fn sends(fx: &[Effect]) -> Vec<Envelope> {
        fx.iter()
            .filter_map(|f| match f {
                Effect::Send(env) => Some(env.clone()),
                _ => None,
            })
            .collect()
    }

    #[test]
    fn two_members_exchange() {
        let mut d = group(2);
        let env = d[0].send("bonjour");
        assert_eq!(env.payload.enc, Encoding::Xchacha20poly1305);
        assert!(!String::from_utf8_lossy(&env.payload.data).contains("bonjour"));
        let fx = d[1].receive(env);
        assert_eq!(texts(&fx), ["bonjour"]);
    }

    #[test]
    fn otp_reaches_its_recipient_only() {
        let mut d = group(3);
        let otp = Otp {
            code: "482913".into(),
            display: "G-482913".into(),
            sender_name: "Google".into(),
            sender_domain: "google.com".into(),
            sender_verified: true,
            expires_at: 1_793_628_791,
        };
        let env = d[0].secure.seal_otp(&otp, vec![d[1].id.clone()]).unwrap();
        assert!(!String::from_utf8_lossy(&env.payload.data).contains("482913"));
        assert_eq!(env.to, [d[1].id.clone()]);
        let fx = d[1].receive(env);
        let got: Vec<_> = fx
            .iter()
            .filter_map(|f| match f {
                Effect::Emit(Event::Otp(o)) => Some(o.otp.clone()),
                _ => None,
            })
            .collect();
        assert_eq!(got, std::slice::from_ref(&otp));
        let outsider = DeviceId::generate();
        assert!(matches!(
            d[0].secure.seal_otp(&otp, vec![outsider]),
            Err(ClientError::NotMember(_))
        ));
    }

    #[test]
    fn plaintext_is_rejected() {
        let mut d = group(2);
        let env = Envelope::new_plain(d[0].id.clone(), vec![], &Content::text("en clair"));
        let fx = d[1].receive(env);
        assert!(texts(&fx).is_empty());
        assert_eq!(rejected(&fx), ["message en clair refusé"]);
    }

    #[test]
    fn sender_outside_roster_is_rejected() {
        let mut d = group(2);
        let mut stranger = Dev::new();
        stranger
            .keyring
            .save_group_keys(&d[0].keyring.load_group_keys().unwrap().unwrap())
            .unwrap();
        let mut roster = d[0].keyring.load_roster().unwrap().unwrap();
        roster.members.push(stranger.member("intrus"));
        stranger.keyring.save_roster(&roster).unwrap();
        stranger.reload();
        let fx = d[1].receive(stranger.send("je suis des vôtres"));
        assert!(texts(&fx).is_empty());
        assert_eq!(rejected(&fx), ["expéditeur hors roster"]);
    }

    #[test]
    fn forged_signature_is_rejected() {
        let mut d = group(2);
        let keys = d[0].keyring.load_group_keys().unwrap().unwrap();
        let mut env = d[0].send("x");
        let forger = Identity::generate();
        let key = SealKey::Group { epoch: 1, key: keys.current_key().unwrap() };
        env.payload =
            seal(&env, key, forger.signing_key(), &Body::Text { body: "faux".into() }).unwrap();
        let fx = d[1].receive(env);
        assert!(texts(&fx).is_empty());
        assert_eq!(rejected(&fx), ["signature invalide"]);
    }

    #[test]
    fn no_group_no_send() {
        let d = Dev::new();
        let err = d.secure.seal_content(&Content::text("x"), vec![]).unwrap_err();
        assert_eq!(err, ClientError::NoGroup);
    }

    #[test]
    fn targeted_send_only_to_members() {
        let d = group(2);
        let outsider = DeviceId::generate();
        let err =
            d[0].secure.seal_content(&Content::text("x"), vec![outsider.clone()]).unwrap_err();
        assert_eq!(err, ClientError::NotMember(outsider));
        assert!(d[0].secure.seal_content(&Content::text("x"), vec![d[1].id.clone()]).is_ok());
    }

    #[test]
    fn quarantine_is_released_when_key_arrives() {
        let mut d = group(3);
        let (epoch, group_keys, _) = d[0].secure.rotate(&[], OffsetDateTime::now_utc()).unwrap();
        assert_eq!(epoch, 2);
        let late = d[0].send("après rotation");

        let fx = d[1].receive(late);
        assert!(texts(&fx).is_empty() && rejected(&fx).is_empty());
        assert_eq!(d[1].keyring.load_quarantine().unwrap().len(), 1);

        let for_b = group_keys.into_iter().find(|e| e.to == [d[1].id.clone()]).unwrap();
        let fx = d[1].receive(for_b);
        assert_eq!(texts(&fx), ["après rotation"]);
        assert!(d[1].keyring.load_quarantine().unwrap().is_empty());
        assert_eq!(d[1].secure.info().unwrap().epoch, 2);
    }

    #[test]
    fn quarantine_survives_restart() {
        let mut d = group(2);
        let (_, group_keys, _) = d[0].secure.rotate(&[], OffsetDateTime::now_utc()).unwrap();
        let later = d[0].send("plus tard");
        d[1].receive(later);
        d[1].reload();
        let fx = d[1].receive(group_keys.into_iter().next().unwrap());
        assert_eq!(texts(&fx), ["plus tard"]);
    }

    #[test]
    fn rotation_excludes_a_member() {
        let mut d = group(3);
        let c = d[2].id.clone();
        let old = d[0].send("avant");
        let (_, group_keys, _) =
            d[0].secure.rotate(std::slice::from_ref(&c), OffsetDateTime::now_utc()).unwrap();
        assert_eq!(group_keys.len(), 1, "seul B reçoit la nouvelle clé");
        let fx = d[1].receive(group_keys.into_iter().next().unwrap());
        assert!(matches!(fx.last(), Some(Effect::Emit(Event::GroupChanged { epoch: 2 }))));
        assert!(!d[1].secure.info().unwrap().members.iter().any(|m| m.device_id == c));

        let new = d[0].send("après");
        let fx = d[2].receive(new.clone());
        assert!(texts(&fx).is_empty());
        assert_eq!(texts(&d[1].receive(new)), ["après"]);
        assert_eq!(texts(&d[1].receive(old)), ["avant"]);
        let from_c = d[2].send("toujours là ?");
        assert_eq!(rejected(&d[1].receive(from_c)), ["expéditeur hors roster"]);
    }

    #[test]
    fn concurrent_rotations_converge_on_smallest_device_id() {
        let mut d = group(3);
        let now = OffsetDateTime::now_utc();
        let (_, from_0, _) = d[0].secure.rotate(&[], now).unwrap();
        let (_, from_1, _) = d[1].secure.rotate(&[], now).unwrap();
        let winner = if d[0].id < d[1].id { 0 } else { 1 };
        let for_dev = |envs: &[Envelope], i: usize| {
            envs.iter().find(|e| e.to == [d[i].id.clone()]).unwrap().clone()
        };
        let (a, b) = (for_dev(&from_1, 0), for_dev(&from_0, 1));
        let (c0, c1) = (for_dev(&from_0, 2), for_dev(&from_1, 2));
        d[0].receive(a);
        d[1].receive(b);
        d[2].receive(c0);
        d[2].receive(c1);
        let fp: Vec<String> = d.iter().map(|x| x.secure.info().unwrap().key_fingerprint).collect();
        assert!(fp.iter().all(|f| f == &fp[winner]), "{fp:?}");
        let ok = d[0].send("ok");
        assert_eq!(texts(&d[2].receive(ok)), ["ok"]);
    }

    #[test]
    fn pairing_adds_member_and_shares_key() {
        let mut d = group(2);
        let mut new = Dev::new();
        let expires = OffsetDateTime::now_utc() + time::Duration::minutes(10);
        let code = d[0].secure.sponsor([7; 10], expires).unwrap();

        let request = new.secure.start_join(&code, d[0].id.clone(), "nouveau").unwrap();
        let fx = d[0].receive(request);
        assert!(fx.iter().any(
            |f| matches!(f, Effect::Emit(Event::PairingCompleted { name, .. }) if name == "nouveau")
        ));
        let out = sends(&fx);
        assert_eq!(out.len(), 2, "pair_welcome au nouveau, roster à tous");

        let fx = new.receive(out[0].clone());
        assert!(matches!(fx.last(), Some(Effect::Emit(Event::GroupChanged { epoch: 1 }))));
        d[1].receive(out[1].clone());
        assert_eq!(texts(&d[1].receive(new.send("salut"))), ["salut"]);
        assert_eq!(texts(&new.receive(d[1].send("bienvenue"))), ["bienvenue"]);
        assert!(rejected(&new.receive(out[1].clone())).is_empty());
    }

    #[test]
    fn pairing_passes_the_directory_anchor() {
        let mut d = group(1);
        d[0].keyring.save_directory(&DirectoryState::with_anchor([9; 16])).unwrap();
        d[0].reload();
        let expires = OffsetDateTime::now_utc() + time::Duration::minutes(10);

        let mut by_code = Dev::new();
        let code = d[0].secure.sponsor([7; 10], expires).unwrap();
        let request = by_code.secure.start_join(&code, d[0].id.clone(), "code").unwrap();
        let welcome = sends(&d[0].receive(request)).remove(0);
        by_code.receive(welcome);

        let mut by_qr = Dev::new();
        let offer = PairingOffer::parse(&by_qr.secure.offer("qr").unwrap().encode()).unwrap();
        let (welcome, _) = d[0].secure.welcome_offer(&offer).unwrap();
        by_qr.receive(welcome);

        for new in [&mut by_code, &mut by_qr] {
            assert_eq!(new.secure.directory_state().anchor, Some([9; 16]));
            assert!(new.secure.awaits_directory(), "une lecture est due");
            new.reload();
            assert_eq!(new.secure.directory_state().anchor, Some([9; 16]), "ancre rangée");
        }
        let user = UserId::generate();
        by_code.secure.apply_directory(&user, &UserId::generate(), &[]);
        assert!(!by_code.secure.awaits_directory());
    }

    #[test]
    fn pairing_without_anchor_still_joins() {
        let mut d = group(1);
        let mut new = Dev::new();
        let expires = OffsetDateTime::now_utc() + time::Duration::minutes(10);
        let code = d[0].secure.sponsor([7; 10], expires).unwrap();
        let request = new.secure.start_join(&code, d[0].id.clone(), "nouveau").unwrap();
        let fx = new.receive(sends(&d[0].receive(request)).remove(0));
        assert!(matches!(fx.last(), Some(Effect::Emit(Event::GroupChanged { epoch: 1 }))));
        assert!(!new.secure.has_anchor());
        assert!(!new.secure.awaits_directory());
    }

    #[test]
    fn tampered_pairing_fails() {
        let mut d = group(1);
        let mut new = Dev::new();
        let expires = OffsetDateTime::now_utc() + time::Duration::minutes(10);
        let code = d[0].secure.sponsor([7; 10], expires).unwrap();
        let mut request = new.secure.start_join(&code, d[0].id.clone(), "nouveau").unwrap();
        *request.payload.data.last_mut().unwrap() ^= 1;
        let fx = d[0].receive(request);
        assert_eq!(rejected(&fx), ["déchiffrement impossible"]);
        assert_eq!(d[0].secure.info().unwrap().members.len(), 1);

        let request = new.secure.start_join(&code, d[0].id.clone(), "nouveau").unwrap();
        let mut welcome = sends(&d[0].receive(request)).remove(0);
        welcome.payload.data[20] ^= 1;
        assert_eq!(rejected(&new.receive(welcome)), ["déchiffrement impossible"]);
        assert!(new.secure.info().is_none());
    }

    #[test]
    fn expired_pairing_is_refused() {
        let mut d = group(1);
        let mut new = Dev::new();
        let expired = OffsetDateTime::now_utc() - time::Duration::SECOND;
        let code = d[0].secure.sponsor([7; 10], expired).unwrap();
        let request = new.secure.start_join(&code, d[0].id.clone(), "nouveau").unwrap();
        assert_eq!(rejected(&d[0].receive(request)), ["appairage inconnu ou expiré"]);
    }

    #[test]
    fn pairing_by_reverse_qr() {
        let mut d = group(2);
        let mut new = Dev::new();
        let offer = new.secure.offer("windows").unwrap();
        let scanned = PairingOffer::parse(&offer.encode()).unwrap();
        d[0].secure.check_offer(&scanned).unwrap();
        let (welcome, fx) = d[0].secure.welcome_offer(&scanned).unwrap();
        assert!(matches!(Header::parse(&welcome.payload), Ok(Header::PairQr { .. })));
        assert!(fx.iter().any(
            |f| matches!(f, Effect::Emit(Event::PairingCompleted { name, .. }) if name == "windows")
        ));
        let broadcast = sends(&fx).remove(0);

        let fx = new.receive(welcome);
        assert!(matches!(fx.last(), Some(Effect::Emit(Event::GroupChanged { epoch: 1 }))));
        d[1].receive(broadcast);
        assert_eq!(texts(&d[1].receive(new.send("salut"))), ["salut"]);
        assert_eq!(texts(&new.receive(d[1].send("bienvenue"))), ["bienvenue"]);
        assert!(d[0].secure.check_offer(&scanned).is_err());
    }

    #[test]
    fn reverse_qr_welcome_needs_the_secret() {
        let mut d = group(1);
        let mut new = Dev::new();
        let offer = new.secure.offer("windows").unwrap();
        let mut forged = offer.clone();
        forged.secret = PairingSecret::generate();
        let (welcome, _) = d[0].secure.welcome_offer(&forged).unwrap();
        assert_eq!(rejected(&new.receive(welcome)), ["déchiffrement impossible"]);
        assert!(new.secure.info().is_none());
    }

    #[test]
    fn unsolicited_reverse_qr_welcome_is_rejected() {
        let mut d = group(1);
        let mut new = Dev::new();
        let offer = new.secure.offer("windows").unwrap();
        let (welcome, _) = d[0].secure.welcome_offer(&offer).unwrap();
        new.reload();
        assert_eq!(rejected(&new.receive(welcome)), ["appairage par QR inconnu ou terminé"]);
    }

    #[test]
    fn restored_offer_accepts_the_welcome() {
        let mut d = group(1);
        let mut new = Dev::new();
        let offer = new.secure.offer("windows").unwrap();
        let (welcome, _) = d[0].secure.welcome_offer(&offer).unwrap();
        new.reload();
        assert!(!new.secure.is_joining());
        new.secure.restore_offer(offer.secret.clone());
        assert!(new.secure.is_joining());
        let fx = new.receive(welcome);
        assert!(matches!(fx.last(), Some(Effect::Emit(Event::GroupChanged { epoch: 1 }))));
        assert!(!new.secure.is_joining());
    }

    #[test]
    fn restored_join_accepts_the_welcome() {
        let mut d = group(1);
        let mut new = Dev::new();
        let expires = OffsetDateTime::now_utc() + time::Duration::minutes(10);
        let code = d[0].secure.sponsor([7; 10], expires).unwrap();
        let request = new.secure.start_join(&code, d[0].id.clone(), "nouveau").unwrap();
        let welcome = sends(&d[0].receive(request)).remove(0);
        new.reload();
        assert_eq!(rejected(&new.receive(welcome.clone())), ["appairage inconnu ou expiré"]);
        new.secure.restore_join(&code, d[0].id.clone());
        let fx = new.receive(welcome);
        assert!(matches!(fx.last(), Some(Effect::Emit(Event::GroupChanged { epoch: 1 }))));
    }

    #[test]
    fn init_group_refuses_to_overwrite() {
        let keyring = MemoryKeyring::new();
        let id = DeviceId::generate();
        let identity = Identity::generate();
        let info = init_group(&keyring, &id, "mac", &identity, false).unwrap();
        assert_eq!((info.epoch, info.members.len()), (1, 1));
        assert_eq!(init_group(&keyring, &id, "mac", &identity, false), Err(GroupError::Exists(1)));
        let again = init_group(&keyring, &id, "mac", &identity, true).unwrap();
        assert_ne!(again.key_fingerprint, info.key_fingerprint);
    }

    fn profile(d: &Dev) -> ot_proto::DirectoryDevice {
        ot_proto::DirectoryDevice {
            id: d.id.clone(),
            name: "relais".into(),
            kind: None,
            reachable: true,
            default: false,
            features: vec![ot_proto::Feature::users_v1()],
            online: false,
        }
    }

    fn admin_user(
        admin: &UserId,
        cert: &SignedBlob,
        log: Vec<ot_proto::LogEntry>,
        devs: &[&Dev],
    ) -> DirectoryUser {
        DirectoryUser {
            id: admin.clone(),
            name: "relais".into(),
            role: Role::Admin,
            state: ot_proto::UserState::Active,
            cert: Some(cert.clone()),
            log,
            more: false,
            muted: false,
            devices: devs.iter().map(|d| profile(d)).collect(),
        }
    }

    fn emitted(fx: &[Effect], pred: impl Fn(&Event) -> bool) -> usize {
        fx.iter().filter(|f| matches!(f, Effect::Emit(e) if pred(e))).count()
    }

    #[test]
    fn admin_root_is_kept_and_the_directory_survives_a_restart() {
        let mut devs = group(2);
        let admin = UserId::generate();
        assert!(Dev::new().secure.admin_root(&admin, "Alice", OffsetDateTime::now_utc()).is_err());
        let (cert, entry) =
            devs[0].secure.admin_root(&admin, "Alice", OffsetDateTime::now_utc()).unwrap();
        assert!(!devs[0].secure.has_anchor(), "rien avant la réponse du relais");
        devs[0].secure.adopt_admin_root(&cert);
        assert!(devs[0].secure.admin_root(&admin, "Alice", OffsetDateTime::now_utc()).is_err());

        let log = vec![ot_proto::LogEntry { seq: 1, entry }];
        let users = [admin_user(&admin, &cert, log, &[&devs[0], &devs[1]])];
        let (fx, again) = devs[0].secure.apply_directory(&admin, &admin, &users);
        assert!(!again);
        assert_eq!(emitted(&fx, |e| matches!(e, Event::DirectoryChanged)), 1, "{fx:?}");
        assert_eq!(emitted(&fx, |e| matches!(e, Event::DirectoryRejected { .. })), 0);
        let people = devs[0].secure.people();
        assert_eq!((people.len(), people[0].name.as_str()), (1, "Alice"));
        assert_eq!(people[0].devices.len(), 2);

        devs[0].reload();
        assert!(devs[0].secure.has_anchor());
        assert_eq!(devs[0].secure.directory_known().get(&admin), Some(&1));

        assert!(devs[1].secure.adopt_existing_root(&admin, &cert).is_ok());
        assert!(devs[1].secure.has_anchor());
        let mut stranger = group(1).remove(0);
        assert!(stranger.secure.adopt_existing_root(&admin, &cert).is_err());
        assert!(stranger.secure.adopt_existing_root(&UserId::generate(), &cert).is_err());
        stranger.reload();
        assert!(!stranger.secure.has_anchor());
    }

    #[test]
    fn a_fork_of_my_person_is_reported_once() {
        let mut devs = group(2);
        let admin = UserId::generate();
        let (cert, entry) =
            devs[0].secure.admin_root(&admin, "Alice", OffsetDateTime::now_utc()).unwrap();
        devs[0].secure.adopt_admin_root(&cert);
        let log = vec![ot_proto::LogEntry { seq: 1, entry }];
        let users = [admin_user(&admin, &cert, log, &[&devs[0]])];
        let (fx, _) = devs[0].secure.apply_directory(&admin, &admin, &users);
        assert_eq!(emitted(&fx, |e| matches!(e, Event::DirectoryFork)), 0);

        let other = Dev::new();
        let roster = Roster {
            epoch: 1,
            version: 1,
            members: vec![devs[0].member("d0"), other.member("autre")],
        };
        devs[0].keyring.save_roster(&roster).unwrap();
        devs[0].reload();
        let users = [admin_user(&admin, &cert, Vec::new(), &[&devs[0]])];
        let (fx, _) = devs[0].secure.apply_directory(&admin, &admin, &users);
        assert_eq!(emitted(&fx, |e| matches!(e, Event::DirectoryFork)), 1);
        let (fx, _) = devs[0].secure.apply_directory(&admin, &admin, &users);
        assert_eq!(emitted(&fx, |e| matches!(e, Event::DirectoryFork)), 0, "une seule alerte");
    }

    fn device_profile(
        d: &Dev,
        up_to_date: bool,
        default: bool,
        kind: Option<DeviceKind>,
    ) -> ot_proto::DirectoryDevice {
        ot_proto::DirectoryDevice {
            id: d.id.clone(),
            name: "x".into(),
            kind,
            reachable: true,
            default,
            features: if up_to_date { vec![ot_proto::Feature::users_v1()] } else { vec![] },
            online: true,
        }
    }

    struct People {
        alice: UserId,
        bob: UserId,
        a: Vec<Dev>,
        b: Vec<Dev>,
        users: Vec<DirectoryUser>,
    }

    impl People {
        fn new(na: usize, nb: usize) -> Self {
            Self::with_bob_as(na, nb, Role::Member)
        }

        fn with_bob_as(na: usize, nb: usize, bob_role: Role) -> Self {
            use ot_crypto::directory::{CertRef, cert_hash, entry_hash};
            let (a, b) = (group(na), group(nb));
            let now = OffsetDateTime::now_utc();
            let alice = UserId::generate();
            let bob = UserId::generate();
            let (root, entry1) = a[0].secure.admin_root(&alice, "Alice", now).unwrap();
            let b0 = &b[0];
            let genesis = Genesis {
                device_id: b0.id.clone(),
                name: "d0".into(),
                sign_key: b0.identity.public_key(),
                exchange_key: b0.secure.exchange.public_key(),
            };
            let a_key = a[0].identity.signing_key();
            let bob_cert = UserCert::new(
                bob.clone(),
                "Bob",
                bob_role,
                genesis,
                now.unix_timestamp(),
                a[0].id.clone(),
            )
            .sign(a_key)
            .unwrap();
            let mut roster = a[0].secure.roster.clone().unwrap();
            roster.version += 1;
            let entry2 =
                RosterEntry::new(alice.clone(), 2, entry_hash(&entry1), a[0].id.clone(), roster)
                    .with_certs(vec![CertRef { user: bob.clone(), cert: cert_hash(&bob_cert) }])
                    .sign(a_key)
                    .unwrap();
            let mut bob_roster = b0.secure.roster.clone().unwrap();
            if bob_role == Role::Service {
                bob_roster.epoch = 0;
            }
            let (bob_signer, bob_key) = if bob_role == Role::Service {
                (&a[0].id, a_key)
            } else {
                (&b0.id, b0.identity.signing_key())
            };
            let bob1 =
                RosterEntry::new(bob.clone(), 1, GENESIS_PREV, bob_signer.clone(), bob_roster)
                    .sign(bob_key)
                    .unwrap();
            let log = |entries: Vec<SignedBlob>| {
                entries
                    .into_iter()
                    .enumerate()
                    .map(|(i, entry)| ot_proto::LogEntry { seq: i as u64 + 1, entry })
                    .collect()
            };
            let mut admin = admin_user(&alice, &root, log(vec![entry1, entry2]), &[]);
            admin.devices = a.iter().map(|d| device_profile(d, true, false, None)).collect();
            let member = DirectoryUser {
                id: bob.clone(),
                name: "Bob".into(),
                role: bob_role,
                cert: Some(bob_cert),
                log: log(vec![bob1]),
                devices: b.iter().map(|d| device_profile(d, true, false, None)).collect(),
                ..admin.clone()
            };
            let mut people = Self { alice, bob, a, b, users: vec![admin, member] };
            for d in people.a.iter_mut().chain(people.b.iter_mut()) {
                d.secure.adopt_admin_root(&root);
            }
            people.read_all();
            people
        }

        fn read_all(&mut self) {
            self.read_all_effects();
        }

        fn read_all_effects(&mut self) -> Vec<Vec<Effect>> {
            let (alice, bob) = (&self.alice, &self.bob);
            let devs =
                self.a.iter_mut().map(|d| (alice, d)).chain(self.b.iter_mut().map(|d| (bob, d)));
            let mut all = Vec::new();
            for (me, d) in devs {
                let known = d.secure.directory_known();
                let mut users = self.users.clone();
                for u in &mut users {
                    let after = known.get(&u.id).copied().unwrap_or(0);
                    u.log.retain(|e| e.seq > after);
                }
                let (fx, again) = d.secure.apply_directory(me, alice, &users);
                assert!(!again, "{fx:?}");
                assert_eq!(emitted(&fx, |e| matches!(e, Event::DirectoryRejected { .. })), 0);
                all.push(fx);
            }
            all
        }

        fn set_profile(&mut self, user: usize, i: usize, p: ot_proto::DirectoryDevice) {
            self.users[user].devices[i] = p;
            self.read_all();
        }
    }

    fn messages(fx: &[Effect]) -> Vec<Received> {
        fx.iter()
            .filter_map(|f| match f {
                Effect::Emit(Event::Message(m)) => Some(m.clone()),
                _ => None,
            })
            .collect()
    }

    #[test]
    fn text_between_two_people_both_ways_with_a_copy() {
        let mut p = People::new(2, 2);
        let (alice, bob) = (p.alice.clone(), p.bob.clone());
        let env = p.a[0].secure.seal_content_to(&Content::text("salut Bob"), &bob).unwrap();
        assert!(matches!(Header::parse(&env.payload), Ok(Header::Multi { .. })));
        let expected: Vec<_> = vec![p.b[0].id.clone(), p.b[1].id.clone(), p.a[1].id.clone()];
        assert_eq!(env.to, expected, "appareils de Bob, puis la copie");

        for d in &mut p.b {
            let got = messages(&d.receive(env.clone()));
            assert_eq!(got.len(), 1);
            assert_eq!(got[0].content.body, "salut Bob");
            let origin = &got[0].origin;
            assert_eq!((&origin.from_user, origin.from_service), (&Some(alice.clone()), false));
            assert_eq!(origin.to_user, None);
        }
        let copy = messages(&p.a[1].receive(env));
        assert_eq!(copy[0].origin, Origin { to_user: Some(bob.clone()), ..Origin::default() });

        let reply = p.b[1].secure.seal_content_to(&Content::link("https://x.test"), &alice);
        let reply = reply.unwrap();
        assert_eq!(reply.to, [p.a[0].id.clone(), p.a[1].id.clone(), p.b[0].id.clone()]);
        let got = messages(&p.a[0].receive(reply));
        assert_eq!(
            (got[0].content.kind, got[0].origin.from_user.as_ref()),
            (ContentKind::Link, Some(&bob))
        );
    }

    #[test]
    fn declaration_adds_the_kind_only_when_the_profile_has_none() {
        let mut p = People::new(1, 1);
        let kind_of = |f: Option<Frame>| match f {
            Some(Frame::DeviceUpdate { kind, features, .. }) => Some((kind, features.is_some())),
            _ => None,
        };
        let me = |p: &People| p.a[0].secure.declaration(Some(DeviceKind::Browser), &[]);

        p.set_profile(0, 0, device_profile(&p.a[0], false, true, None));
        assert_eq!(kind_of(me(&p)), Some((Some(DeviceKind::Browser), true)));
        assert_eq!(kind_of(p.a[0].secure.declaration(None, &[])), Some((None, true)));

        p.set_profile(0, 0, device_profile(&p.a[0], true, true, None));
        assert_eq!(kind_of(me(&p)), Some((Some(DeviceKind::Browser), false)));
        assert!(p.a[0].secure.declaration(None, &[]).is_none());

        let chosen = device_profile(&p.a[0], true, true, Some(DeviceKind::Desktop));
        p.set_profile(0, 0, chosen);
        assert!(me(&p).is_none(), "une catégorie choisie n'est jamais remplacée");
    }

    fn with_features(d: &Dev, features: &[ot_proto::Feature]) -> ot_proto::DirectoryDevice {
        ot_proto::DirectoryDevice {
            features: features.to_vec(),
            ..device_profile(d, true, false, None)
        }
    }

    #[test]
    fn declaration_follows_the_features_the_app_shows() {
        let mut p = People::new(1, 1);
        let read = [ot_proto::Feature::read_v1()];
        let features = |f: Option<Frame>| match f {
            Some(Frame::DeviceUpdate { features, .. }) => features,
            _ => None,
        };
        p.set_profile(0, 0, device_profile(&p.a[0], true, true, None));
        assert_eq!(
            features(p.a[0].secure.declaration(None, &read)),
            Some(vec![ot_proto::Feature::read_v1(), ot_proto::Feature::users_v1()])
        );
        let both = [ot_proto::Feature::users_v1(), ot_proto::Feature::read_v1()];
        p.set_profile(0, 0, with_features(&p.a[0], &both));
        assert!(p.a[0].secure.declaration(None, &read).is_none());
        assert_eq!(
            features(p.a[0].secure.declaration(None, &[])),
            Some(vec![ot_proto::Feature::users_v1()]),
            "une capacité retirée est redéclarée"
        );
    }

    #[test]
    fn a_renamed_device_reaches_my_other_devices() {
        let mut p = People::new(2, 1);
        let tablet = p.a[1].id.clone();
        let fx = p.a[0].secure.rename_member(&tablet, "Tablette du salon").unwrap();
        let version = p.a[0].secure.info().unwrap().roster_version;
        let env = fx
            .iter()
            .find_map(|f| match f {
                Effect::Send(env) => Some(env.clone()),
                _ => None,
            })
            .expect("roster diffusé");
        let fx = p.a[1].receive(env);
        assert!(fx.iter().any(|f| matches!(f, Effect::Emit(Event::GroupChanged { .. }))), "{fx:?}");
        let info = p.a[1].secure.info().unwrap();
        assert_eq!(info.roster_version, version);
        assert_eq!(info.member(&tablet).unwrap().name, "Tablette du salon");
        assert!(p.a[0].secure.rename_member(&tablet, "Tablette du salon").unwrap().is_empty());
        let other = p.b[0].id.clone();
        assert!(matches!(p.a[0].secure.rename_member(&other, "x"), Err(ClientError::Invalid(_))));
    }

    fn webp(len: usize) -> Vec<u8> {
        let mut v = b"RIFF\0\0\0\0WEBPVP8 ".to_vec();
        v.resize(len, 9);
        v
    }

    fn attachment(name: &str, mime: &str, thumb: Option<usize>) -> Attachment {
        let meta = crate::files::new_file_meta(
            ot_proto::BlobId::generate(),
            name,
            mime,
            2_500_000,
            ot_crypto::FILE_CHUNK_SIZE,
            [5; 32],
        )
        .unwrap();
        Attachment { meta, thumb: thumb.map(webp), duration_ms: None }
    }

    fn posts(fx: &[Effect]) -> Vec<ReceivedPost> {
        fx.iter()
            .filter_map(|f| match f {
                Effect::Emit(Event::Post(p)) => Some(p.clone()),
                _ => None,
            })
            .collect()
    }

    #[test]
    fn a_post_falls_back_to_separate_messages_for_older_devices() {
        let mut p = People::new(3, 1);
        let post = [ot_proto::Feature::users_v1(), ot_proto::Feature::post_v1()];
        p.users[0].devices[1] = with_features(&p.a[1], &post);
        p.users[0].devices[2] = with_features(&p.a[2], &[ot_proto::Feature::users_v1()]);
        p.read_all();
        let files = [
            attachment("a.jpg", "image/jpeg", Some(200)),
            attachment("b.pdf", "application/pdf", None),
        ];
        let to = vec![p.a[1].id.clone(), p.a[2].id.clone()];
        let envs = p.a[0].secure.seal_post(Some("dimanche"), &files, None, to, false).unwrap();
        assert_eq!(envs.len(), 4, "un post, puis le texte et deux fichiers");
        assert_eq!(envs[0].to, [p.a[1].id.clone()]);
        assert!(envs[1..].iter().all(|e| e.to == [p.a[2].id.clone()]));

        let fx = p.a[1].receive(envs[0].clone());
        let got = posts(&fx);
        assert_eq!(got.len(), 1, "{fx:?}");
        assert_eq!(got[0].text.as_deref(), Some("dimanche"));
        assert_eq!(got[0].files.len(), 2);
        assert_eq!(got[0].files[0].thumb.as_ref().map(Vec::len), Some(200));
        assert!(got[0].files[1].thumb.is_none());
        let offers = p.a[1].keyring.load_files().unwrap();
        assert_eq!(offers.len(), 2, "une offre par fichier, rangée avant l'acquittement");
        assert!(offers.iter().all(|o| o.msg_id == envs[0].msg_id));

        assert_eq!(messages(&p.a[2].receive(envs[1].clone()))[0].content.body, "dimanche");
        let files_fx = p.a[2].receive(envs[2].clone());
        assert!(files_fx.iter().any(|f| matches!(f, Effect::Emit(Event::File(_)))), "{files_fx:?}");
    }

    #[test]
    fn a_post_reaches_another_person() {
        let mut p = People::new(1, 1);
        let alice = p.alice.clone();
        let post = [ot_proto::Feature::users_v1(), ot_proto::Feature::post_v1()];
        p.users[1].devices[0] =
            ot_proto::DirectoryDevice { default: true, ..with_features(&p.b[0], &post) };
        p.read_all();
        let bob = p.bob.clone();
        let to = p.a[0].secure.recipients(&bob).unwrap();
        let files = [attachment("a.jpg", "image/jpeg", Some(100))];
        let envs = p.a[0].secure.seal_post(None, &files, None, to, true).unwrap();
        assert_eq!(envs.len(), 1);
        let got = posts(&p.b[0].receive(envs[0].clone()));
        assert_eq!(got[0].origin.from_user.as_ref(), Some(&alice));
        assert!(got[0].text.is_none());
    }

    #[test]
    fn thumbnails_are_dropped_until_the_envelope_fits() {
        let p = People::new(2, 1);
        let to = vec![p.a[1].id.clone()];
        let few: Vec<_> =
            (0..4).map(|i| attachment(&format!("{i}.jpg"), "image/jpeg", Some(6144))).collect();
        assert_eq!(
            p.a[0].secure.post_thumbs_that_fit(Some("x"), &few, None, &to, false).unwrap(),
            4
        );

        let long = "n".repeat(250);
        let mime = format!("application/{}", "x".repeat(100));
        let mut many: Vec<_> =
            (0..32).map(|i| attachment(&format!("{long}{i:02}.bin"), &mime, None)).collect();
        for a in many.iter_mut().take(4) {
            a.thumb = Some(webp(6144));
        }
        let kept = p.a[0].secure.post_thumbs_that_fit(None, &many, None, &to, false).unwrap();
        assert!(kept < 4, "le pire cas ne tient pas avec quatre vignettes : {kept}");
        let mut fitted = many.clone();
        let mut seen = 0;
        for a in &mut fitted {
            if a.thumb.is_some() {
                seen += 1;
                if seen > kept {
                    a.thumb = None;
                }
            }
        }
        let body = post_body(None, &fitted, None);
        let env = p.a[0].secure.seal_to_devices(to.clone(), false, &body).unwrap();
        assert!(env.encoded_len() <= ot_proto::MAX_ENVELOPE_BYTES);

        let text = "t".repeat(25_000);
        assert!(
            p.a[0].secure.post_thumbs_that_fit(Some(&text), &many, None, &to, false).is_ok(),
            "25 Ko de texte tiennent sans vignette"
        );
        let text = "t".repeat(60_000);
        let err =
            p.a[0].secure.post_thumbs_that_fit(Some(&text), &many, None, &to, false).unwrap_err();
        assert_eq!(err.kind(), crate::ErrorKind::TooLarge, "{err}");
    }

    fn full(d: &Dev) -> ot_proto::DirectoryDevice {
        use ot_proto::Feature as F;
        let all = [F::users_v1(), F::post_v1(), F::read_v1(), F::reply_v1(), F::delete_v1()];
        with_features(d, &all)
    }

    fn quote(excerpt: &str) -> Quote {
        Quote { msg_id: Ulid::generate(), from: DeviceId::generate(), excerpt: excerpt.into() }
    }

    fn deleted(fx: &[Effect]) -> Vec<(Vec<Ulid>, Origin)> {
        fx.iter()
            .filter_map(|f| match f {
                Effect::Emit(Event::Deleted { messages, origin, .. }) => {
                    Some((messages.clone(), origin.clone()))
                }
                _ => None,
            })
            .collect()
    }

    #[test]
    fn a_reply_keeps_its_quote_only_where_it_is_understood() {
        let mut p = People::new(2, 2);
        p.users[0].devices[1] = full(&p.a[1]);
        p.users[1].devices[0] = full(&p.b[0]);
        p.read_all();
        let bob = p.bob.clone();
        let q = quote("On part à 8 h ?");
        let to = p.a[0].secure.recipients(&bob).unwrap();
        let envs = p.a[0].secure.seal_reply(" Oui ! ", &q, to, true).unwrap();
        assert_eq!(envs.len(), 2);
        assert_eq!(envs[0].to, [p.b[0].id.clone(), p.a[1].id.clone()], "à jour d'abord");
        assert_eq!(envs[1].to, [p.b[1].id.clone()]);

        let got = messages(&p.b[0].receive(envs[0].clone()));
        assert_eq!((got[0].content.body.as_str(), got[0].reply.as_ref()), ("Oui !", Some(&q)));
        let copy = messages(&p.a[1].receive(envs[0].clone()));
        assert_eq!(
            (copy[0].reply.as_ref(), copy[0].origin.to_user.as_ref()),
            (Some(&q), Some(&bob))
        );
        let old = messages(&p.b[1].receive(envs[1].clone()));
        assert_eq!((old[0].content.body.as_str(), old[0].reply.as_ref()), ("Oui !", None));
    }

    #[test]
    fn a_reply_never_leaves_my_copies_without_their_addressee() {
        for (mine, theirs) in [(true, false), (false, true)] {
            let mut p = People::new(2, 1);
            let post = [ot_proto::Feature::users_v1(), ot_proto::Feature::post_v1()];
            let profile = |d: &Dev, able| if able { full(d) } else { with_features(d, &post) };
            p.users[0].devices[1] = profile(&p.a[1], mine);
            p.users[1].devices[0] = profile(&p.b[0], theirs);
            p.read_all();
            let bob = p.bob.clone();
            let q = quote("On part à 8 h ?");
            let to = p.a[0].secure.recipients(&bob).unwrap();
            let files = [attachment("a.jpg", "image/jpeg", None)];
            let text = p.a[0].secure.seal_reply("Oui !", &q, to.clone(), true).unwrap();
            let photo = p.a[0].secure.seal_post(None, &files, Some(&q), to.clone(), true).unwrap();
            for envs in [&text, &photo] {
                assert_eq!(envs.len(), 1, "un seul msg_id pour tous");
                assert_eq!(envs[0].to, to);
            }
            let copy = messages(&p.a[1].receive(text[0].clone()));
            assert_eq!(
                (copy[0].reply.as_ref(), copy[0].origin.to_user.as_ref()),
                (None, Some(&bob))
            );
            let copy = posts(&p.a[1].receive(photo[0].clone()));
            assert_eq!(
                (copy[0].reply.as_ref(), copy[0].origin.to_user.as_ref()),
                (None, Some(&bob))
            );
        }
    }

    #[test]
    fn a_reply_between_my_devices_recognizes_a_link_and_cuts_its_excerpt() {
        let mut p = People::new(2, 1);
        p.users[0].devices[1] = full(&p.a[1]);
        p.read_all();
        let to = vec![p.a[1].id.clone()];
        let long = quote(&"é".repeat(500));
        let link = "https://example.org/";
        let envs = p.a[0].secure.seal_reply(link, &long, to.clone(), false).unwrap();
        assert!(matches!(Header::parse(&envs[0].payload), Ok(Header::Group { .. })));
        let got = messages(&p.a[1].receive(envs[0].clone()));
        assert_eq!(got[0].content.kind, ContentKind::Link);
        assert_eq!(got[0].reply.as_ref().unwrap().excerpt.chars().count(), 200);
        assert!(p.a[0].secure.seal_reply("  ", &long, to, false).is_err());
        assert!(p.a[0].secure.seal_reply("x", &long, vec![], false).is_err());
    }

    #[test]
    fn a_post_in_reply_falls_back_twice() {
        let mut p = People::new(4, 1);
        let post = [ot_proto::Feature::users_v1(), ot_proto::Feature::post_v1()];
        p.users[0].devices[1] = full(&p.a[1]);
        p.users[0].devices[2] = with_features(&p.a[2], &post);
        p.users[0].devices[3] = with_features(&p.a[3], &post[..1]);
        p.read_all();
        let to: Vec<_> = p.a[1..].iter().map(|d| d.id.clone()).collect();
        let files = [attachment("a.jpg", "image/jpeg", Some(100))];
        let q = quote("Photo");
        let envs = p.a[0].secure.seal_post(None, &files, Some(&q), to, false).unwrap();
        assert_eq!(envs.len(), 3);
        assert_eq!(posts(&p.a[1].receive(envs[0].clone()))[0].reply.as_ref(), Some(&q));
        assert_eq!(posts(&p.a[2].receive(envs[1].clone()))[0].reply, None);
        assert_eq!(envs[2].to, [p.a[3].id.clone()]);
    }

    #[test]
    fn deleting_for_me_reaches_my_devices_that_apply_it() {
        let mut p = People::new(4, 1);
        let bob = p.bob.clone();
        p.users[0].devices[1] = full(&p.a[1]);
        p.users[0].devices[2] = with_features(&p.a[2], &[ot_proto::Feature::users_v1()]);
        p.users[0].devices[3] =
            ot_proto::DirectoryDevice { kind: Some(DeviceKind::Cli), ..full(&p.a[3]) };
        p.users[1].devices[0] = full(&p.b[0]);
        p.read_all();
        let files = [attachment("a.jpg", "image/jpeg", None)];
        let alice = p.alice.clone();
        let to = p.b[0].secure.recipients(&alice).unwrap();
        let post = p.b[0].secure.seal_post(None, &files, None, to, true).unwrap();
        p.a[1].receive(post[0].clone());
        assert_eq!(p.a[1].keyring.load_files().unwrap().len(), 1);

        let id = post[0].msg_id;
        let envs = p.a[0].secure.seal_delete(&[id, id], None).unwrap();
        assert_eq!(envs.len(), 1);
        assert_eq!(envs[0].to, [p.a[1].id.clone()], "ni l'appareil ancien, ni la CLI");
        let fx = p.a[1].receive(envs[0].clone());
        assert_eq!(deleted(&fx), [(vec![id], Origin::default())]);
        assert!(p.a[1].keyring.load_files().unwrap().is_empty(), "un message reçu de Bob aussi");

        assert!(p.a[0].secure.seal_delete(&[], None).is_err());
        let many: Vec<_> = (0..101).map(|_| Ulid::generate()).collect();
        assert!(p.a[0].secure.seal_delete(&many, None).is_err());
        assert!(p.b[0].secure.seal_delete(&[id], None).unwrap().is_empty(), "seul appareil");
        assert!(p.a[0].secure.seal_delete(&[id], Some(&bob)).is_ok());
    }

    #[test]
    fn a_deletion_reaches_a_message_still_in_quarantine() {
        let mut p = People::new(2, 1);
        for i in 0..2 {
            p.users[0].devices[i] = full(&p.a[i]);
        }
        p.users[1].devices[0] = full(&p.b[0]);
        p.read_all();
        let alice = p.alice.clone();
        let to = p.b[0].secure.recipients(&alice).unwrap();
        let files = [attachment("a.jpg", "image/jpeg", None)];
        let gone = p.b[0].secure.seal_post(None, &files, None, to.clone(), true).unwrap().remove(0);
        let kept = p.b[0].secure.seal_post(None, &files, None, to, true).unwrap().remove(0);
        let delete = p.a[0].secure.seal_delete(&[gone.msg_id], None).unwrap().remove(0);

        p.a[1].secure.people.clear();
        p.a[1].receive(gone);
        p.a[1].receive(kept.clone());
        assert_eq!(p.a[1].keyring.load_quarantine().unwrap().len(), 2);
        p.a[1].receive(delete);
        let left = p.a[1].keyring.load_quarantine().unwrap();
        assert_eq!(left.iter().map(|q| q.env.msg_id).collect::<Vec<_>>(), [kept.msg_id]);

        let fx = p.read_all_effects().remove(1);
        assert_eq!(posts(&fx).iter().map(|m| m.msg_id).collect::<Vec<_>>(), [kept.msg_id]);
        assert_eq!(p.a[1].keyring.load_files().unwrap().len(), 1, "la clé du fichier non plus");
    }

    #[test]
    fn a_message_deleted_before_its_device_is_known_never_shows_up() {
        let mut p = People::new(1, 2);
        p.users[0].devices[0] = full(&p.a[0]);
        for i in 0..2 {
            p.users[1].devices[i] = full(&p.b[i]);
        }
        p.read_all();
        let (alice, bob) = (p.alice.clone(), p.bob.clone());
        let gone = p.b[1].secure.seal_content_to(&Content::text("regretté"), &alice).unwrap();
        let kept = p.b[1].secure.seal_content_to(&Content::text("gardé"), &alice).unwrap();
        let delete = p.b[0].secure.seal_delete(&[gone.msg_id], Some(&alice)).unwrap().remove(0);

        let new_device = p.b[1].id.clone();
        let him = p.a[0].secure.people.iter_mut().find(|x| x.id == bob).unwrap();
        let whole = him.roster.clone();
        him.roster.members.retain(|m| m.device_id != new_device);
        for env in [gone, kept.clone(), delete.clone(), delete] {
            assert!(messages(&p.a[0].receive(env)).is_empty());
        }
        let carol = Origin { from_user: Some(UserId::generate()), ..Origin::default() };
        p.a[0].secure.forget_quarantined(&[kept.msg_id], &carol, &mut Vec::new());
        let waiting = p.a[0].keyring.load_quarantine().unwrap();
        let claims: Vec<_> = waiting.iter().map(|q| q.deleted_by.clone()).collect();
        assert_eq!(claims, [vec![bob.clone()], vec![carol.from_user.unwrap()]]);

        let him = p.a[0].secure.people.iter_mut().find(|x| x.id == bob).unwrap();
        him.roster = whole;
        let shown = messages(&p.read_all_effects().remove(0));
        assert_eq!(shown.iter().map(|m| m.content.body.as_str()).collect::<Vec<_>>(), ["gardé"]);
        assert!(p.a[0].keyring.load_quarantine().unwrap().is_empty());
    }

    #[test]
    fn another_person_cannot_take_over_the_key_of_my_file() {
        let mut p = People::new(2, 1);
        for i in 0..2 {
            p.users[0].devices[i] = full(&p.a[i]);
        }
        p.users[1].devices[0] = full(&p.b[0]);
        p.read_all();
        let (alice, bob) = (p.alice.clone(), p.bob.clone());
        let mine = attachment("a.jpg", "image/jpeg", None);
        let to = p.a[1].secure.recipients(&bob).unwrap();
        let sent =
            p.a[1].secure.seal_post(None, std::slice::from_ref(&mine), None, to, true).unwrap();
        p.a[0].receive(sent[0].clone());
        let before = p.a[0].keyring.load_files().unwrap();

        let mut forged = attachment("faux.jpg", "image/jpeg", None);
        forged.meta.blob_id = mine.meta.blob_id;
        let files = [attachment("autre.jpg", "image/jpeg", None), forged.clone()];
        let to = p.b[0].secure.recipients(&alice).unwrap();
        let post = p.b[0].secure.seal_post(None, &files, None, to.clone(), true).unwrap().remove(0);
        let file = p.b[0].secure.seal_to_devices(to, true, &forged.meta.body()).unwrap();
        for env in [post, file] {
            let fx = p.a[0].receive(env.clone());
            assert_eq!(rejected(&fx).len(), 1, "{fx:?}");
            assert!(posts(&fx).is_empty());
            let delete = p.b[0].secure.seal_delete(&[env.msg_id], Some(&alice)).unwrap().remove(0);
            p.a[0].receive(delete);
            let left = p.a[0].keyring.load_files().unwrap();
            assert_eq!(left.len(), 1, "rien du message refusé n'est rangé");
            assert_eq!((&left[0].name, left[0].nonce), (&before[0].name, before[0].nonce));
        }
    }

    #[test]
    fn another_person_only_empties_their_own_quarantined_messages() {
        let mut p = People::new(2, 1);
        p.users[1].devices[0] = full(&p.b[0]);
        p.read_all();
        let bob = p.bob.clone();
        let mine = p.a[1].secure.seal_content_to(&Content::text("à moi"), &bob).unwrap();
        let now = OffsetDateTime::now_utc();
        let secure = &mut p.a[0].secure;
        secure.put_aside(1, mine.clone(), now, &mut Vec::new());
        let by = Origin { from_user: Some(bob), ..Origin::default() };
        secure.forget_quarantined(&[mine.msg_id], &by, &mut Vec::new());
        assert_eq!(secure.quarantine.len(), 1);
        secure.forget_quarantined(&[mine.msg_id], &Origin::default(), &mut Vec::new());
        assert!(secure.quarantine.is_empty());
    }

    #[test]
    fn another_person_only_deletes_what_they_sent() {
        let mut p = People::new(2, 1);
        for i in 0..2 {
            p.users[0].devices[i] = full(&p.a[i]);
        }
        p.users[1].devices[0] = full(&p.b[0]);
        p.read_all();
        let (alice, bob) = (p.alice.clone(), p.bob.clone());
        let files = [attachment("a.jpg", "image/jpeg", None)];
        let to = p.b[0].secure.recipients(&alice).unwrap();
        let theirs = p.b[0].secure.seal_post(None, &files, None, to, true).unwrap();
        let mine = [attachment("b.jpg", "image/jpeg", None)];
        let to = vec![p.a[0].id.clone()];
        let mine = p.a[1].secure.seal_post(None, &mine, None, to, false).unwrap();
        p.a[0].receive(theirs[0].clone());
        p.a[0].receive(mine[0].clone());
        assert_eq!(p.a[0].keyring.load_files().unwrap().len(), 2);

        let ids = [theirs[0].msg_id, mine[0].msg_id];
        let env = p.b[0].secure.seal_delete(&ids, Some(&alice)).unwrap().remove(0);
        let fx = p.a[0].receive(env);
        assert_eq!(deleted(&fx)[0].1.from_user.as_ref(), Some(&bob));
        let id = &p.b[0].id;
        let named = |e: &Event| matches!(e, Event::Deleted { their_devices, .. } if their_devices == std::slice::from_ref(id));
        assert_eq!(emitted(&fx, named), 1);
        let left = p.a[0].keyring.load_files().unwrap();
        assert_eq!(left.len(), 1, "l'offre de mon autre appareil reste");
        assert_eq!(left[0].msg_id, mine[0].msg_id);

        let carol = Origin { from_user: Some(UserId::generate()), ..Origin::default() };
        let from_bob = Origin { from_user: Some(bob.clone()), ..Origin::default() };
        assert!(from_bob.may_delete(&from_bob));
        assert!(!carol.may_delete(&from_bob));
        assert!(!from_bob.may_delete(&Origin::default()));
        assert!(!from_bob.may_delete(&Origin { to_user: Some(bob), ..Origin::default() }));
        assert!(Origin::default().may_delete(&from_bob));
    }

    #[test]
    fn deleting_for_everyone_needs_a_device_that_applies_it() {
        let mut p = People::new(2, 2);
        p.users[0].devices[1] = full(&p.a[1]);
        p.read_all();
        let bob = p.bob.clone();
        let id = Ulid::generate();
        let err = p.a[0].secure.seal_delete(&[id], Some(&bob)).unwrap_err();
        assert_eq!(err.kind(), crate::ErrorKind::RecipientOutdated, "{err}");
        let updated = full(&p.b[1]);
        p.set_profile(1, 1, updated);
        let envs = p.a[0].secure.seal_delete(&[id], Some(&bob)).unwrap();
        assert_eq!(envs[0].to, [p.b[1].id.clone(), p.a[1].id.clone()]);
        let copy = deleted(&p.a[1].receive(envs[0].clone()));
        assert_eq!(copy[0].1, Origin { to_user: Some(bob), ..Origin::default() });
    }

    #[test]
    fn read_goes_to_my_devices_that_apply_it() {
        let mut p = People::new(4, 1);
        let bob = p.bob.clone();
        let read = [ot_proto::Feature::users_v1(), ot_proto::Feature::read_v1()];
        p.users[0].devices[1] = with_features(&p.a[1], &read);
        p.users[0].devices[2] = with_features(&p.a[2], &[ot_proto::Feature::users_v1()]);
        p.users[0].devices[3] = ot_proto::DirectoryDevice {
            kind: Some(DeviceKind::Cli),
            ..with_features(&p.a[3], &read)
        };
        p.read_all();

        let env = p.a[0].secure.seal_read(&bob, 1_795_819_680_123).unwrap().unwrap();
        assert_eq!(env.to, [p.a[1].id.clone()], "ni l'appareil sans read-v1, ni la CLI");
        assert!(matches!(Header::parse(&env.payload).unwrap(), Header::Group { .. }));
        let fx = p.a[1].receive(env);
        let got: Vec<_> = fx
            .iter()
            .filter_map(|f| match f {
                Effect::Emit(Event::Read { user, until }) => Some((user.clone(), *until)),
                _ => None,
            })
            .collect();
        assert_eq!(got, [(bob.clone(), 1_795_819_680_123)]);
        assert!(messages(&fx).is_empty() && rejected(&fx).is_empty(), "hors de l'historique");

        assert!(p.a[0].secure.seal_read(&bob, 0).unwrap().is_none());
        p.users[0].devices[1] = with_features(&p.a[1], &[ot_proto::Feature::users_v1()]);
        p.read_all();
        assert!(p.a[0].secure.seal_read(&bob, 1).unwrap().is_none(), "personne à prévenir");
    }

    #[test]
    fn a_code_reaches_every_device_of_the_person() {
        let p = People::new(1, 3);
        let otp = Otp {
            code: "482913".into(),
            display: "G-482913".into(),
            sender_name: "Google".into(),
            sender_domain: "google.com".into(),
            sender_verified: true,
            expires_at: 1_793_628_791,
        };
        let env = p.a[0].secure.seal_otp_to(&otp, std::slice::from_ref(&p.bob)).unwrap();
        let mut to = env.to.clone();
        to.sort();
        let mut bob: Vec<_> = p.b.iter().map(|d| d.id.clone()).collect();
        bob.sort();
        assert_eq!(to, bob);
    }

    #[test]
    fn recipients_are_every_reachable_device_principal_first() {
        let mut p = People::new(3, 3);
        let bob = p.bob.clone();
        for i in 0..3 {
            let d = device_profile(&p.b[i], true, i == 1, None);
            p.users[1].devices[i] = d;
        }
        p.read_all();
        let to = p.a[0].secure.recipients(&bob).unwrap();
        assert_eq!(to[0], p.b[1].id, "le principal en tête");
        assert!(to.contains(&p.b[0].id) && to.contains(&p.b[2].id), "et tous les autres");

        let d1 = device_profile(&p.b[1], false, true, None);
        p.set_profile(1, 1, d1);
        let to = p.a[0].secure.recipients(&bob).unwrap();
        assert_eq!(&to[..2], [p.b[0].id.clone(), p.b[2].id.clone()]);
        assert!(!to.contains(&p.b[1].id), "pas à jour");

        let cli = device_profile(&p.a[1], true, false, Some(DeviceKind::Cli));
        p.set_profile(0, 1, cli);
        let old = device_profile(&p.a[2], false, false, None);
        p.set_profile(0, 2, old);
        let to = p.a[0].secure.recipients(&bob).unwrap();
        assert!(to.iter().all(|id| p.b.iter().any(|d| &d.id == id)), "aucune copie");

        for i in 0..3 {
            let d = device_profile(&p.b[i], false, false, None);
            p.users[1].devices[i] = d;
        }
        p.read_all();
        let err = p.a[0].secure.recipients(&bob).unwrap_err();
        assert_eq!(err.kind(), crate::ErrorKind::RecipientOutdated, "{err}");
        let alice = p.alice.clone();
        assert!(matches!(p.a[0].secure.recipients(&alice), Err(ClientError::Invalid(_))));
        let nobody = UserId::generate();
        assert!(matches!(p.a[0].secure.recipients(&nobody), Err(ClientError::NoRecipient(_))));
    }

    #[test]
    fn unknown_sender_waits_for_the_directory() {
        let mut p = People::new(1, 1);
        let alice = p.alice.clone();
        let env = p.b[0].secure.seal_content_to(&Content::text("tôt"), &alice).unwrap();
        p.a[0].reload();
        let fx = p.a[0].receive(env);
        assert!(messages(&fx).is_empty() && rejected(&fx).is_empty());
        assert_eq!(p.a[0].keyring.load_quarantine().unwrap().len(), 1);
        let (fx, _) = p.a[0].secure.apply_directory(&alice, &alice, &p.users);
        assert_eq!(messages(&fx)[0].content.body, "tôt", "{fx:?}");
        assert!(p.a[0].keyring.load_quarantine().unwrap().is_empty());
    }

    #[test]
    fn a_copy_waits_for_the_directory_to_know_its_addressee() {
        let mut p = People::new(2, 2);
        let (alice, bob) = (p.alice.clone(), p.bob.clone());
        let env = p.a[0].secure.seal_content_to(&Content::link("https://x.test"), &bob).unwrap();
        p.a[1].reload();
        let fx = p.a[1].receive(env);
        assert!(messages(&fx).is_empty() && rejected(&fx).is_empty(), "{fx:?}");
        assert!(p.a[1].secure.awaits_directory());

        let without_bob = &p.users[..1];
        let (fx, _) = p.a[1].secure.apply_directory(&alice, &alice, without_bob);
        assert!(messages(&fx).is_empty(), "destinataire toujours inconnu");

        let (fx, _) = p.a[1].secure.apply_directory(&alice, &alice, &p.users);
        let got = messages(&fx);
        assert_eq!(got.len(), 1, "{fx:?}");
        assert_eq!(got[0].origin, Origin { to_user: Some(bob), ..Origin::default() });
        assert!(p.a[1].keyring.load_quarantine().unwrap().is_empty());
    }

    #[test]
    fn a_copy_names_its_addressee_even_if_one_of_his_devices_is_gone() {
        let p = People::new(2, 2);
        let bob = p.bob.clone();
        let mut env = p.a[0].secure.seal_content_to(&Content::text("salut"), &bob).unwrap();
        env.to.insert(0, DeviceId::generate());
        assert_eq!(p.a[1].secure.addressee(&env.to), Some(bob));
    }

    #[test]
    fn tampered_multi_messages_are_rejected() {
        let mut p = People::new(1, 2);
        let bob = p.bob.clone();
        let env = p.a[0].secure.seal_content_to(&Content::text("x"), &bob).unwrap();
        let mut swapped = env.clone();
        swapped.to.reverse();
        assert!(messages(&p.b[0].receive(swapped)).is_empty());
        let mut cut = env.clone();
        cut.to.truncate(1);
        assert!(messages(&p.b[0].receive(cut)).is_empty());
        let forger = Identity::generate();
        let mut forged = p.b[0].secure.seal_content_to(&Content::text("y"), &p.alice).unwrap();
        let recipients: Vec<_> = forged
            .to
            .iter()
            .map(|id| (id.clone(), p.b[0].secure.exchange_key(id).unwrap()))
            .collect();
        forged.payload = seal(
            &forged,
            SealKey::Multi { recipients: &recipients },
            forger.signing_key(),
            &Body::Text { body: "faux".into() },
        )
        .unwrap();
        assert_eq!(rejected(&p.a[0].receive(forged)), ["signature invalide"]);
    }

    #[test]
    fn files_and_codes_between_people_carry_their_origin() {
        let mut p = People::new(1, 1);
        let (alice, bob) = (p.alice.clone(), p.bob.clone());
        let meta = FileMeta {
            blob_id: "blob_01J9Z3R7XK2M4N6P8Q0R2S4T6V".parse().unwrap(),
            name: "a.pdf".into(),
            mime: "application/pdf".into(),
            size: 3,
            chunk_size: 16,
            chunks: 1,
            key: ot_crypto::FileKey::from_bytes([1; 32]),
            nonce: [2; ot_crypto::FILE_NONCE_LEN],
            sha256: [3; 32],
        };
        let to = p.a[0].secure.recipients(&bob).unwrap();
        let env = p.a[0].secure.seal_file_to(&meta, to).unwrap();
        let fx = p.b[0].receive(env);
        assert!(rejected(&fx).is_empty(), "{:?}", rejected(&fx));
        let file = fx
            .iter()
            .find_map(|f| match f {
                Effect::Emit(Event::File(f)) => Some(f.file.clone()),
                _ => None,
            })
            .unwrap();
        assert_eq!(file.origin.from_user, Some(alice.clone()));
        p.b[0].reload();
        assert_eq!(p.b[0].secure.files().unwrap()[0].origin.from_user, Some(alice));
        p.read_all();

        let otp = Otp {
            code: "482913".into(),
            display: "G-482913".into(),
            sender_name: "Google".into(),
            sender_domain: "google.com".into(),
            sender_verified: true,
            expires_at: 1_793_628_791,
        };
        let env = p.a[0].secure.seal_otp_to(&otp, std::slice::from_ref(&bob)).unwrap();
        let fx = p.b[0].receive(env);
        assert!(rejected(&fx).is_empty(), "{:?}", rejected(&fx));
        let got = fx
            .iter()
            .find_map(|f| match f {
                Effect::Emit(Event::Otp(o)) => Some(o.clone()),
                _ => None,
            })
            .unwrap();
        assert!(!got.auto_fill());
        let mine = ReceivedOtp { origin: Origin::default(), ..got.clone() };
        assert!(mine.auto_fill());
        let service = ReceivedOtp { origin: Origin { from_service: true, ..got.origin }, ..got };
        assert!(service.auto_fill());
    }

    #[test]
    fn features_are_declared_once_my_profile_is_known() {
        let mut p = People::new(1, 1);
        assert!(!p.a[0].secure.needs_features());
        let old = device_profile(&p.a[0], false, false, None);
        p.set_profile(0, 0, old);
        assert!(p.a[0].secure.needs_features());
        assert!(p.a[0].secure.directory_fresh(OffsetDateTime::now_utc()));
        assert!(!p.a[0].secure.directory_fresh(OffsetDateTime::now_utc() + DIRECTORY_MAX_AGE));
    }

    #[test]
    fn admin_entries_are_idempotent_and_the_group_adopts_their_version() {
        let mut p = People::new(2, 1);
        let bob = p.bob.clone();
        let cert = p.users[1].cert.clone().unwrap();
        let head = p.a[0]
            .secure
            .directory_state()
            .admin
            .as_ref()
            .unwrap()
            .1
            .chain
            .as_ref()
            .unwrap()
            .head();
        assert_eq!(
            p.a[0].secure.next_entry(&Publish::Certify(bob.clone(), cert)).unwrap(),
            NextEntry::Done(Some(head))
        );
        assert!(!p.a[0].secure.needs_publish(), "roster local (v1) derrière le journal (v2)");

        let NextEntry::Entry(own) =
            p.a[0].secure.next_entry(&Publish::Revoke(bob.clone())).unwrap()
        else {
            panic!("entrée attendue")
        };
        assert_eq!((own.entry.seq, own.roster.version), (3, 3));
        assert!(own.certs.is_empty());
        let fx = p.a[0].secure.entry_published(&own);
        assert_eq!(p.a[0].secure.info().unwrap().roster_version, 3);
        let broadcast = sends(&fx).remove(0);
        p.a[1].receive(broadcast);
        assert_eq!(p.a[1].secure.info().unwrap().roster_version, 3);
        assert_eq!(
            p.a[0].secure.next_entry(&Publish::Revoke(bob)).unwrap(),
            NextEntry::Done(Some(own.head()))
        );
        let alice = p.alice.clone();
        let blob = p.users[0].cert.clone().unwrap();
        assert!(p.b[0].secure.next_entry(&Publish::Certify(alice, blob)).is_err());
    }

    #[test]
    fn admin_entries_need_a_read_directory_and_never_commit_the_root() {
        let mut p = People::new(2, 1);
        let alice = p.alice.clone();
        let root = p.users[0].cert.clone().unwrap();
        assert!(matches!(
            p.a[0].secure.next_entry(&Publish::Certify(alice, root)),
            Err(ClientError::Invalid(_))
        ));
        let bob = p.bob.clone();
        p.a[0].reload();
        assert!(matches!(
            p.a[0].secure.next_entry(&Publish::Revoke(bob.clone())),
            Err(ClientError::Invalid(_))
        ));
        p.read_all();
        assert!(matches!(p.a[0].secure.next_entry(&Publish::Revoke(bob)), Ok(NextEntry::Entry(_))));
    }

    #[test]
    fn a_new_member_publishes_only_from_the_published_roster() {
        let mut p = People::new(1, 2);
        let mut roster = p.b[0].secure.roster.clone().unwrap();
        let new = Dev::new();
        roster.members.push(new.member("nouveau"));
        roster.version = 2;
        p.b[0].keyring.save_roster(&roster).unwrap();
        p.b[0].reload();
        p.read_all();
        assert!(p.b[0].secure.needs_publish());
        let NextEntry::Entry(own) = p.b[0].secure.next_entry(&Publish::IfBehind).unwrap() else {
            panic!("entrée attendue")
        };
        assert_eq!((own.entry.seq, own.roster.version, own.roster.members.len()), (2, 2, 3));
        p.b[0].secure.entry_published(&own);
        assert!(!p.b[0].secure.needs_publish());
    }

    fn updatable(d: &Dev, build: Option<u32>) -> ot_proto::DirectoryDevice {
        let mut features = vec![ot_proto::Feature::users_v1(), ot_proto::Feature::update_v1()];
        features.extend(build.map(ot_proto::Feature::android_build));
        with_features(d, &features)
    }

    fn offers(fx: &[Effect]) -> Vec<(String, [u8; 32])> {
        fx.iter()
            .filter_map(|f| match f {
                Effect::Emit(Event::UpdateOffered { version, sha256 }) => {
                    Some((version.clone(), *sha256))
                }
                _ => None,
            })
            .collect()
    }

    fn update_people() -> People {
        let mut p = People::new(2, 4);
        p.users[0].devices[1] = updatable(&p.a[1], Some(10200));
        p.users[1].devices[0] = updatable(&p.b[0], Some(10200));
        p.users[1].devices[1] = device_profile(&p.b[1], true, false, Some(DeviceKind::Browser));
        p.users[1].devices[2] = updatable(&p.b[2], Some(10300));
        p.users[1].devices[3] = updatable(&p.b[3], None);
        p.read_all();
        p
    }

    const SHA: [u8; 32] = [7; 32];

    #[test]
    fn offer_reaches_updatable_devices_of_other_people_only() {
        let mut p = update_people();
        let envs = p.a[0].secure.seal_update("1.3.0", SHA, false).unwrap();
        assert_eq!(envs.len(), 1, "un 0x05 pour Bob, aucune copie à mes appareils");
        assert!(matches!(Header::parse(&envs[0].payload).unwrap(), Header::Multi { .. }));
        assert_eq!(
            envs[0].to,
            [p.b[0].id.clone(), p.b[3].id.clone()],
            "ni le navigateur, ni l'appareil déjà en 1.3.0, ni ceux d'Alice"
        );
        assert!(!String::from_utf8_lossy(&envs[0].payload.data).contains("1.3.0"));
        let proposed = p.a[0].secure.updates().unwrap().proposed.unwrap();
        assert_eq!((proposed.version.as_str(), proposed.sha256), ("1.3.0", SHA));
        assert_eq!(proposed.sent, envs[0].to);

        let fx = p.b[0].receive(envs[0].clone());
        assert_eq!(offers(&fx), [("1.3.0".to_owned(), SHA)]);
        assert!(messages(&fx).is_empty() && rejected(&fx).is_empty(), "hors de l'historique");
        p.b[0].reload();
        let received = p.b[0].secure.updates().unwrap().received.unwrap();
        assert_eq!((received.version.as_str(), received.from), ("1.3.0", p.a[0].id.clone()));
    }

    #[test]
    fn only_the_admin_offers_an_update_and_only_a_valid_one() {
        let p = update_people();
        assert!(p.b[0].secure.seal_update("1.3.0", SHA, false).is_err(), "Bob n'est pas l'admin");
        assert!(p.a[0].secure.seal_update("1.3", SHA, false).is_err());
        assert_eq!(p.b[0].secure.updates().unwrap(), crate::Updates::default());

        p.a[0].secure.seal_update("1.3.1", SHA, false).unwrap();
        let other = p.a[0].secure.seal_update("1.3.1", [8; 32], false);
        assert!(other.is_err(), "même version, autre empreinte");
        assert!(p.a[0].secure.seal_update("1.3.0", SHA, false).is_err(), "plus ancienne");
        let envs = p.a[0].secure.seal_update("1.3.2", [9; 32], false).unwrap();
        let to: Vec<_> = envs.iter().flat_map(|e| e.to.clone()).collect();
        assert_eq!(to, [p.b[0].id.clone(), p.b[2].id.clone(), p.b[3].id.clone()]);
        let proposed = p.a[0].secure.updates().unwrap().proposed.unwrap();
        assert_eq!((proposed.version.as_str(), proposed.sent), ("1.3.2", to));
    }

    #[test]
    fn nothing_is_sent_without_a_proposal_and_a_proposal_reaches_new_devices_once() {
        let mut p = update_people();
        let fx = p.read_all_effects();
        assert!(sent(&fx[0]).is_empty(), "aucune proposition, aucun envoi");

        let first = p.a[0].secure.seal_update("1.3.0", SHA, false).unwrap();
        assert!(sent(&p.read_all_effects()[0]).is_empty(), "déjà servis");

        p.users[1].devices[1] = updatable(&p.b[1], Some(10200));
        let fx = p.read_all_effects();
        let again = sent(&fx[0]);
        assert_eq!(again.len(), 1);
        assert_eq!(again[0].to, [p.b[1].id.clone()], "seulement le nouveau venu");
        assert_eq!(offers(&p.b[1].receive(again[0].clone())), [("1.3.0".to_owned(), SHA)]);
        assert!(sent(&p.read_all_effects()[0]).is_empty(), "une seule fois");
        assert!(sent(&fx[1]).is_empty(), "un autre appareil de l'admin ne renvoie rien");
        assert_eq!(first[0].to.len(), 2);
    }

    #[test]
    fn again_resends_to_lagging_devices_only() {
        let mut p = update_people();
        p.a[0].secure.seal_update("1.3.0", SHA, false).unwrap();
        p.users[1].devices[0] = updatable(&p.b[0], Some(10300));
        p.read_all();
        assert!(p.a[0].secure.seal_update("1.3.0", SHA, false).unwrap().is_empty());
        let envs = p.a[0].secure.seal_update("1.3.0", SHA, true).unwrap();
        assert_eq!(envs.len(), 1);
        assert_eq!(envs[0].to, [p.b[3].id.clone()], "Bob a déjà installé 1.3.0 sur d0");
    }

    #[test]
    fn update_from_anyone_but_the_admin_is_refused() {
        let mut p = update_people();
        let body = Body::Update { version: "1.3.0".into(), sha256: SHA };
        let from_bob = p.b[0].secure.seal_multi(vec![p.a[0].id.clone()], &body).unwrap();
        let fx = p.a[0].receive(from_bob);
        assert!(offers(&fx).is_empty());
        assert_eq!(rejected(&fx).len(), 1, "{fx:?}");

        let to_my_device = p.b[0].secure.seal_multi(vec![p.b[3].id.clone()], &body).unwrap();
        let fx = p.b[3].receive(to_my_device);
        assert!(offers(&fx).is_empty(), "un appareil de ma personne n'est pas l'admin");
        assert_eq!(rejected(&fx).len(), 1);
        assert_eq!(p.b[3].secure.updates().unwrap(), crate::Updates::default());
    }

    #[test]
    fn update_from_a_service_or_another_member_is_refused() {
        let mut p = update_people();
        let (alice, bob) = (p.alice.clone(), p.bob.clone());
        let env = p.a[0].secure.seal_update("1.3.0", SHA, false).unwrap().remove(0);
        let now = OffsetDateTime::now_utc();
        for origin in [
            Origin { from_user: Some(alice), from_service: true, to_user: None },
            Origin { from_user: Some(UserId::generate()), from_service: false, to_user: Some(bob) },
        ] {
            let mut fx = Vec::new();
            let res = p.b[0].secure.on_update(&env, "1.3.0".into(), SHA, &origin, now, &mut fx);
            assert!(matches!(res, Err(Reject::Reason(_))), "{origin:?}");
            assert!(fx.is_empty());
        }
        assert_eq!(p.b[0].secure.updates().unwrap(), crate::Updates::default());
    }

    #[test]
    fn an_update_is_never_offered_to_a_service() {
        let mut p = People::with_bob_as(1, 1, Role::Service);
        p.users[1].devices[0] = updatable(&p.b[0], Some(10200));
        p.read_all();
        let people = p.a[0].secure.people();
        let service = people.iter().find(|u| u.id == p.bob).unwrap();
        assert_eq!(service.role, Role::Service);
        assert!(service.devices[0].has(ot_proto::FEATURE_UPDATE_V1), "listé et en retard");
        assert!(p.a[0].secure.seal_update("1.3.0", SHA, false).unwrap().is_empty());
    }

    #[test]
    fn an_unsent_offer_is_served_again_at_the_next_directory_read() {
        let mut p = update_people();
        let envs = p.a[0].secure.seal_update("1.3.0", SHA, false).unwrap();
        p.a[0].secure.unsend_update(&envs[0].to).unwrap();
        assert!(p.a[0].secure.updates().unwrap().proposed.unwrap().sent.is_empty());
        let again = sent(&p.read_all_effects()[0]);
        assert_eq!(again.len(), 1);
        assert_eq!(again[0].to, envs[0].to, "le refusé est servi de nouveau");
        assert!(sent(&p.read_all_effects()[0]).is_empty(), "une seule fois");
    }

    #[test]
    fn forged_update_is_refused() {
        let mut p = update_people();
        let env = p.a[0].secure.seal_update("1.3.0", SHA, false).unwrap().remove(0);
        let mut altered = env.clone();
        let last = altered.payload.data.len() - 1;
        altered.payload.data[last] ^= 1;
        let fx = p.b[0].receive(altered);
        assert!(offers(&fx).is_empty());
        assert_eq!(rejected(&fx).len(), 1);

        let body = Body::Update { version: "9.9.9".into(), sha256: [6; 32] };
        let mut posing = p.b[1].secure.seal_multi(vec![p.b[0].id.clone()], &body).unwrap();
        posing.from = p.a[0].id.clone();
        let fx = p.b[0].receive(posing);
        assert!(offers(&fx).is_empty(), "se faire passer pour un appareil de l'admin");
        assert_eq!(rejected(&fx).len(), 1);
        assert_eq!(p.b[0].secure.updates().unwrap(), crate::Updates::default());
        assert_eq!(offers(&p.b[0].receive(env)), [("1.3.0".to_owned(), SHA)]);
    }

    #[test]
    fn older_or_same_offer_is_ignored() {
        let mut p = update_people();
        let old = p.a[0].secure.seal_update("1.3.0", SHA, false).unwrap().remove(0);
        let again = p.a[0].secure.seal_update("1.3.0", SHA, true).unwrap().remove(0);
        let new = p.a[0].secure.seal_update("1.3.1", [9; 32], false).unwrap().remove(0);

        assert_eq!(offers(&p.b[0].receive(new.clone())), [("1.3.1".to_owned(), [9; 32])]);
        for replay in [old, again, new] {
            let fx = p.b[0].receive(replay);
            assert!(offers(&fx).is_empty() && rejected(&fx).is_empty(), "ignorée sans bruit");
        }
        assert_eq!(p.b[0].secure.updates().unwrap().received.unwrap().version, "1.3.1");
    }

    #[test]
    fn stale_offer_is_ignored() {
        let mut p = update_people();
        let env = p.a[0].secure.seal_update("1.3.0", SHA, false).unwrap().remove(0);
        let later = |days| OffsetDateTime::now_utc() + time::Duration::days(days);
        let fx = p.b[0].secure.process(1, env.clone(), later(31));
        assert!(offers(&fx).is_empty() && rejected(&fx).is_empty());
        let fx = p.b[0].secure.process(2, env, later(29));
        assert_eq!(offers(&fx), [("1.3.0".to_owned(), SHA)]);
    }

    fn profile_features() -> [ot_proto::Feature; 2] {
        [ot_proto::Feature::users_v1(), ot_proto::Feature::profile_v1()]
    }

    fn sent(fx: &[Effect]) -> Vec<Envelope> {
        fx.iter()
            .filter_map(|f| match f {
                Effect::Send(env) => Some(env.clone()),
                _ => None,
            })
            .collect()
    }

    fn profile_events(fx: &[Effect]) -> Vec<(Option<UserId>, Option<Vec<u8>>)> {
        fx.iter()
            .filter_map(|f| match f {
                Effect::Emit(Event::Profile { user, photo }) => Some((user.clone(), photo.clone())),
                _ => None,
            })
            .collect()
    }

    #[test]
    fn a_photo_goes_to_the_devices_that_show_it() {
        let mut p = People::new(3, 2);
        let alice = p.alice.clone();
        let shows = profile_features();
        p.users[0].devices[1] = with_features(&p.a[1], &shows);
        p.users[0].devices[2] = with_features(&p.a[2], &[ot_proto::Feature::users_v1()]);
        p.users[1].devices[0] = with_features(&p.b[0], &shows);
        p.read_all();

        let photo = webp(2_000);
        let now = OffsetDateTime::now_utc();
        let envs = p.a[0].secure.seal_profile(Some(photo.clone()), now).unwrap();
        assert_eq!(envs.len(), 2, "un 0x01 pour mes appareils, un 0x05 pour Bob");
        assert!(matches!(Header::parse(&envs[0].payload).unwrap(), Header::Group { .. }));
        assert_eq!(envs[0].to, [p.a[1].id.clone()], "ni l'appareil sans profile-v1");
        assert!(matches!(Header::parse(&envs[1].payload).unwrap(), Header::Multi { .. }));
        assert_eq!(envs[1].to, [p.b[0].id.clone()]);
        let mine = p.a[0].secure.profiles().unwrap().mine.unwrap();
        assert_eq!(mine.photo.as_deref(), Some(&photo[..]));
        assert_eq!(mine.sent, [p.a[1].id.clone(), p.b[0].id.clone()]);

        let fx = p.b[0].receive(envs[1].clone());
        assert_eq!(profile_events(&fx), [(Some(alice.clone()), Some(photo.clone()))]);
        assert!(messages(&fx).is_empty() && rejected(&fx).is_empty(), "hors de l'historique");
        assert_eq!(p.b[0].secure.profiles().unwrap().photo(&alice), Some(&photo[..]));
        assert!(profile_events(&p.b[0].receive(envs[1].clone())).is_empty(), "déjà connue");

        let fx = p.a[1].receive(envs[0].clone());
        assert_eq!(profile_events(&fx), [(None, Some(photo.clone()))]);
        let mine = p.a[1].secure.profiles().unwrap().mine.unwrap();
        assert_eq!(mine.sent, [p.a[1].id.clone(), p.a[0].id.clone()], "to puis from");

        let removed = p.a[0].secure.seal_profile(None, now - time::Duration::hours(1)).unwrap();
        let fx = p.b[0].receive(removed[1].clone());
        assert_eq!(profile_events(&fx), [(Some(alice.clone()), None)], "horloge en retard");
        assert_eq!(p.b[0].secure.profiles().unwrap().photo(&alice), None);
        assert!(profile_events(&p.b[0].receive(envs[1].clone())).is_empty(), "plus ancienne");
    }

    #[test]
    fn a_bad_photo_is_refused_before_anything_is_sent() {
        let p = People::new(1, 1);
        let now = OffsetDateTime::now_utc();
        let err = p.a[0].secure.seal_profile(Some(webp(32_769)), now).unwrap_err();
        assert_eq!(err.kind(), crate::ErrorKind::TooLarge, "{err}");
        assert!(p.a[0].secure.seal_profile(Some(vec![0xFF; 40]), now).is_err(), "pas du WebP");
        assert_eq!(p.a[0].secure.profiles().unwrap(), Profiles::default());
        assert!(p.a[0].secure.seal_profile(Some(webp(32_768)), now).unwrap().is_empty());
        assert!(p.a[0].secure.profiles().unwrap().mine.is_some(), "rangée sans destinataire");
    }

    #[test]
    fn only_my_principal_resends_to_new_devices() {
        let mut p = People::new(2, 2);
        let alice = p.alice.clone();
        let shows = profile_features();
        p.users[0].devices[0] =
            ot_proto::DirectoryDevice { default: true, ..with_features(&p.a[0], &shows) };
        p.users[0].devices[1] = with_features(&p.a[1], &shows);
        p.users[1].devices[0] = with_features(&p.b[0], &shows);
        p.read_all();

        let photo = webp(500);
        let envs = p.a[1].secure.seal_profile(Some(photo.clone()), OffsetDateTime::now_utc());
        let envs = envs.unwrap();
        p.a[0].receive(envs[0].clone());
        let fx = p.read_all_effects();
        let twice = sent(&fx[0]);
        assert_eq!(twice.len(), 1, "le principal ne sait pas qui l'autre appareil a servi");
        assert_eq!(twice[0].to, [p.b[0].id.clone()]);
        assert!(profile_events(&p.b[0].receive(envs[1].clone())).len() == 1);
        assert!(profile_events(&p.b[0].receive(twice[0].clone())).is_empty(), "doublon sans effet");
        assert!(p.read_all_effects().iter().all(|fx| sent(fx).is_empty()), "tous servis");

        p.users[1].devices[1] = with_features(&p.b[1], &shows);
        let fx = p.read_all_effects();
        assert!(sent(&fx[1]).is_empty(), "pas le principal");
        let again = sent(&fx[0]);
        assert_eq!(again.len(), 1);
        assert_eq!(again[0].to, [p.b[1].id.clone()], "seulement le nouvel appareil");
        assert_eq!(profile_events(&p.b[1].receive(again[0].clone())), [(Some(alice), Some(photo))]);
        assert!(p.read_all_effects().iter().all(|fx| sent(fx).is_empty()), "une seule fois");

        let back = p.users[1].devices.remove(1);
        p.read_all();
        p.users[1].devices.push(back);
        let fx = p.read_all_effects();
        assert_eq!(sent(&fx[0]).len(), 1, "revenu dans l'annuaire");

        p.a[0].secure.seal_profile(None, OffsetDateTime::now_utc()).unwrap();
        p.users[0].devices.push(with_features(&Dev::new(), &shows));
        assert!(
            p.read_all_effects().iter().all(|fx| sent(fx).is_empty()),
            "pas de retrait renvoyé"
        );
    }

    #[test]
    fn photos_of_people_who_leave_are_forgotten_and_services_are_ignored() {
        let mut p = People::new(1, 1);
        let (alice, bob) = (p.alice.clone(), p.bob.clone());
        p.users[0].devices[0] = with_features(&p.a[0], &profile_features());
        p.users[1].devices[0] = with_features(&p.b[0], &profile_features());
        p.read_all();
        let env = p.b[0].secure.seal_profile(Some(webp(100)), OffsetDateTime::now_utc());
        let env = env.unwrap().remove(0);

        let service = Origin { from_user: Some(bob.clone()), from_service: true, to_user: None };
        let mut fx = Vec::new();
        let res = p.a[0].secure.on_profile(&env, Some(webp(100)), 1, &service, &mut fx);
        assert!(matches!(res, Err(Reject::Ignored(_))));
        assert_eq!(p.a[0].secure.profiles().unwrap(), Profiles::default());

        p.a[0].receive(env);
        assert!(p.a[0].secure.profiles().unwrap().photo(&bob).is_some());
        p.users[1].devices.clear();
        p.read_all();
        assert!(p.a[0].secure.profiles().unwrap().photo(&bob).is_some(), "encore listé");

        let mut users = vec![p.users[0].clone()];
        let known = p.a[0].secure.directory_known();
        users[0].log.retain(|e| e.seq > known.get(&alice).copied().unwrap_or(0));
        p.a[0].secure.apply_directory(&alice, &alice, &users);
        assert!(!p.a[0].secure.people().iter().any(|u| u.id == bob), "Bob a quitté l'annuaire");
        assert_eq!(p.a[0].secure.profiles().unwrap(), Profiles::default());
    }
}
