use std::collections::HashMap;

use ot_core::{ClientError, ErrorKind as CoreKind, GroupInfo, KeyringError};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, uniffi::Enum)]
pub enum ErrorKind {
    Offline,
    DeviceRevoked,
    UserRevoked,
    NotPaired,
    UnknownPerson,
    RecipientOutdated,
    NotLinked,
    Quota,
    TooLarge,
    CodeExpired,
    NameTaken,
    BadCode,
    AlreadyMember,
    Busy,
    FileExpired,
    Interrupted,
    FileCorrupt,
    FileUnreadable,
    SaveFailed,
    Storage,
    InviteFailed,
    PairingFailed,
    DirectoryAlert,
    UpdateRequired,
    BadUrl,
    Internal,
}

impl From<CoreKind> for ErrorKind {
    fn from(kind: CoreKind) -> Self {
        match kind {
            CoreKind::Offline => Self::Offline,
            CoreKind::DeviceRevoked => Self::DeviceRevoked,
            CoreKind::UserRevoked => Self::UserRevoked,
            CoreKind::NotPaired => Self::NotPaired,
            CoreKind::UnknownPerson => Self::UnknownPerson,
            CoreKind::RecipientOutdated => Self::RecipientOutdated,
            CoreKind::NotLinked => Self::NotLinked,
            CoreKind::Quota => Self::Quota,
            CoreKind::TooLarge => Self::TooLarge,
            CoreKind::CodeExpired => Self::CodeExpired,
            CoreKind::NameTaken => Self::NameTaken,
            CoreKind::BadCode => Self::BadCode,
            CoreKind::AlreadyMember => Self::AlreadyMember,
            CoreKind::Busy => Self::Busy,
            CoreKind::FileExpired => Self::FileExpired,
            CoreKind::Interrupted => Self::Interrupted,
            CoreKind::FileCorrupt => Self::FileCorrupt,
            CoreKind::FileUnreadable => Self::FileUnreadable,
            CoreKind::SaveFailed => Self::SaveFailed,
            CoreKind::Storage => Self::Storage,
            CoreKind::InviteFailed => Self::InviteFailed,
            CoreKind::PairingFailed => Self::PairingFailed,
            CoreKind::DirectoryAlert => Self::DirectoryAlert,
            CoreKind::UpdateRequired => Self::UpdateRequired,
            CoreKind::BadUrl => Self::BadUrl,
            CoreKind::Internal => Self::Internal,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error, uniffi::Error)]
#[uniffi(flat_error)]
pub enum OtError {
    #[error("{message}")]
    Offline { message: String },
    #[error("{message}")]
    DeviceRevoked { message: String },
    #[error("{message}")]
    UserRevoked { message: String },
    #[error("{message}")]
    NotPaired { message: String },
    #[error("{message}")]
    UnknownPerson { message: String },
    #[error("{message}")]
    RecipientOutdated { message: String },
    #[error("{message}")]
    NotLinked { message: String },
    #[error("{message}")]
    Quota { message: String },
    #[error("{message}")]
    TooLarge { message: String },
    #[error("{message}")]
    CodeExpired { message: String },
    #[error("{message}")]
    NameTaken { message: String },
    #[error("{message}")]
    BadCode { message: String },
    #[error("{message}")]
    AlreadyMember { message: String },
    #[error("{message}")]
    Busy { message: String },
    #[error("{message}")]
    FileExpired { message: String },
    #[error("{message}")]
    Interrupted { message: String },
    #[error("{message}")]
    FileCorrupt { message: String },
    #[error("{message}")]
    FileUnreadable { message: String },
    #[error("{message}")]
    SaveFailed { message: String },
    #[error("{message}")]
    Storage { message: String },
    #[error("{message}")]
    InviteFailed { message: String },
    #[error("{message}")]
    PairingFailed { message: String },
    #[error("{message}")]
    DirectoryAlert { message: String },
    #[error("{message}")]
    UpdateRequired { message: String },
    #[error("{message}")]
    BadUrl { message: String },
    #[error("{message}")]
    Internal { message: String },
}

impl OtError {
    pub fn new(kind: ErrorKind, message: impl Into<String>) -> Self {
        let message = message.into();
        match kind {
            ErrorKind::Offline => Self::Offline { message },
            ErrorKind::DeviceRevoked => Self::DeviceRevoked { message },
            ErrorKind::UserRevoked => Self::UserRevoked { message },
            ErrorKind::NotPaired => Self::NotPaired { message },
            ErrorKind::UnknownPerson => Self::UnknownPerson { message },
            ErrorKind::RecipientOutdated => Self::RecipientOutdated { message },
            ErrorKind::NotLinked => Self::NotLinked { message },
            ErrorKind::Quota => Self::Quota { message },
            ErrorKind::TooLarge => Self::TooLarge { message },
            ErrorKind::CodeExpired => Self::CodeExpired { message },
            ErrorKind::NameTaken => Self::NameTaken { message },
            ErrorKind::BadCode => Self::BadCode { message },
            ErrorKind::AlreadyMember => Self::AlreadyMember { message },
            ErrorKind::Busy => Self::Busy { message },
            ErrorKind::FileExpired => Self::FileExpired { message },
            ErrorKind::Interrupted => Self::Interrupted { message },
            ErrorKind::FileCorrupt => Self::FileCorrupt { message },
            ErrorKind::FileUnreadable => Self::FileUnreadable { message },
            ErrorKind::SaveFailed => Self::SaveFailed { message },
            ErrorKind::Storage => Self::Storage { message },
            ErrorKind::InviteFailed => Self::InviteFailed { message },
            ErrorKind::PairingFailed => Self::PairingFailed { message },
            ErrorKind::DirectoryAlert => Self::DirectoryAlert { message },
            ErrorKind::UpdateRequired => Self::UpdateRequired { message },
            ErrorKind::BadUrl => Self::BadUrl { message },
            ErrorKind::Internal => Self::Internal { message },
        }
    }

    pub fn invalid(message: impl Into<String>) -> Self {
        Self::new(ErrorKind::Internal, message)
    }

    pub fn kind(&self) -> ErrorKind {
        match self {
            Self::Offline { .. } => ErrorKind::Offline,
            Self::DeviceRevoked { .. } => ErrorKind::DeviceRevoked,
            Self::UserRevoked { .. } => ErrorKind::UserRevoked,
            Self::NotPaired { .. } => ErrorKind::NotPaired,
            Self::UnknownPerson { .. } => ErrorKind::UnknownPerson,
            Self::RecipientOutdated { .. } => ErrorKind::RecipientOutdated,
            Self::NotLinked { .. } => ErrorKind::NotLinked,
            Self::Quota { .. } => ErrorKind::Quota,
            Self::TooLarge { .. } => ErrorKind::TooLarge,
            Self::CodeExpired { .. } => ErrorKind::CodeExpired,
            Self::NameTaken { .. } => ErrorKind::NameTaken,
            Self::BadCode { .. } => ErrorKind::BadCode,
            Self::AlreadyMember { .. } => ErrorKind::AlreadyMember,
            Self::Busy { .. } => ErrorKind::Busy,
            Self::FileExpired { .. } => ErrorKind::FileExpired,
            Self::Interrupted { .. } => ErrorKind::Interrupted,
            Self::FileCorrupt { .. } => ErrorKind::FileCorrupt,
            Self::FileUnreadable { .. } => ErrorKind::FileUnreadable,
            Self::SaveFailed { .. } => ErrorKind::SaveFailed,
            Self::Storage { .. } => ErrorKind::Storage,
            Self::InviteFailed { .. } => ErrorKind::InviteFailed,
            Self::PairingFailed { .. } => ErrorKind::PairingFailed,
            Self::DirectoryAlert { .. } => ErrorKind::DirectoryAlert,
            Self::UpdateRequired { .. } => ErrorKind::UpdateRequired,
            Self::BadUrl { .. } => ErrorKind::BadUrl,
            Self::Internal { .. } => ErrorKind::Internal,
        }
    }
}

impl From<ClientError> for OtError {
    fn from(e: ClientError) -> Self {
        Self::new(e.kind().into(), e.to_string())
    }
}

impl From<KeyringError> for OtError {
    fn from(e: KeyringError) -> Self {
        Self::new(ErrorKind::Storage, e.to_string())
    }
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error, uniffi::Error)]
#[uniffi(flat_error)]
pub enum StoreError {
    #[error("{message}")]
    Failed { message: String },
}

impl From<uniffi::UnexpectedUniFFICallbackError> for StoreError {
    fn from(e: uniffi::UnexpectedUniFFICallbackError) -> Self {
        Self::Failed { message: e.reason }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, uniffi::Record)]
#[serde(deny_unknown_fields)]
pub struct DeviceState {
    pub device_id: String,
    pub name: String,
    pub server_url: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[uniffi(default = None)]
    pub kind: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, uniffi::Enum)]
#[serde(rename_all = "snake_case")]
pub enum ContentKind {
    Text,
    Link,
    File,
}

impl From<ot_core::ContentKind> for ContentKind {
    fn from(k: ot_core::ContentKind) -> Self {
        match k {
            ot_core::ContentKind::Text => Self::Text,
            ot_core::ContentKind::Link => Self::Link,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, uniffi::Record)]
#[serde(deny_unknown_fields)]
pub struct Quote {
    pub msg_id: String,
    pub from_id: String,
    pub excerpt: String,
}

impl From<ot_core::Quote> for Quote {
    fn from(q: ot_core::Quote) -> Self {
        Self { msg_id: q.msg_id.to_string(), from_id: q.from.to_string(), excerpt: q.excerpt }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, uniffi::Record)]
#[serde(deny_unknown_fields)]
pub struct Received {
    pub msg_id: String,
    pub from_id: String,
    pub from_name: String,
    pub created_at_ms: i64,
    pub kind: ContentKind,
    pub body: String,
    #[serde(default)]
    pub file: Option<crate::FileItem>,
    #[serde(default)]
    pub to: Vec<String>,
    #[serde(default)]
    pub outgoing: bool,
    #[serde(default)]
    pub pending: bool,
    #[serde(default)]
    #[uniffi(default = None)]
    pub from_user: Option<String>,
    #[serde(default)]
    #[uniffi(default = false)]
    pub from_service: bool,
    #[serde(default)]
    #[uniffi(default = None)]
    pub to_user: Option<String>,
    #[serde(default)]
    #[uniffi(default = None)]
    pub to_device: Option<String>,
    #[serde(default)]
    #[uniffi(default = false)]
    pub auto_fill: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[uniffi(default = [])]
    pub files: Vec<crate::FileItem>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[uniffi(default = None)]
    pub reply: Option<Quote>,
}

impl Received {
    pub(crate) fn with_origin(self, origin: &ot_core::Origin) -> Self {
        Self {
            from_user: origin.from_user.as_ref().map(ToString::to_string),
            from_service: origin.from_service,
            to_user: origin.to_user.as_ref().map(ToString::to_string),
            ..self
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq, uniffi::Record)]
pub struct ProfilePhotos {
    pub mine: Option<Vec<u8>>,
    pub people: HashMap<String, Vec<u8>>,
}

impl From<ot_core::Profiles> for ProfilePhotos {
    fn from(p: ot_core::Profiles) -> Self {
        Self {
            mine: p.mine.and_then(|m| m.photo),
            people: p
                .people
                .into_iter()
                .filter_map(|p| Some((p.user.to_string(), p.photo?)))
                .collect(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct PersonDevice {
    pub device_id: String,
    pub name: String,
    pub kind: Option<String>,
    pub reachable: bool,
    pub default: bool,
    pub up_to_date: bool,
    pub online: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct PersonItem {
    pub user_id: String,
    pub name: String,
    pub is_admin: bool,
    pub is_service: bool,
    pub muted: bool,
    pub devices: Vec<PersonDevice>,
}

impl From<ot_core::Person> for PersonItem {
    fn from(p: ot_core::Person) -> Self {
        Self {
            user_id: p.id.to_string(),
            name: p.name,
            is_admin: p.role == ot_core::proto::Role::Admin,
            is_service: p.role == ot_core::proto::Role::Service,
            muted: p.muted,
            devices: p
                .devices
                .into_iter()
                .map(|d| PersonDevice {
                    device_id: d.id.to_string(),
                    name: d.name,
                    kind: d.kind.map(|k| k.as_str().to_owned()),
                    reachable: d.reachable,
                    default: d.default,
                    up_to_date: d.up_to_date,
                    online: d.online,
                })
                .collect(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Enum)]
pub enum Event {
    Connected { pending: u64 },
    Disconnected { reason: String },
    AuthFailed { kind: ErrorKind, message: String },
    Message { received: Received },
    Sent { item: Received },
    Unsent { msg_id: String },
    Rejected { from_name: String, reason: String },
    GroupChanged { epoch: u32 },
    PairingCompleted { device_id: String, name: String },
    JoinFailed { kind: ErrorKind, message: String },
    StorageError { message: String },
    DirectoryChanged,
    DirectoryRejected { user_id: String, reason: String },
    DirectoryFork,
    KeysChanged { user_id: String },
    PersonJoined { user_id: String, name: String, device_name: String },
    Joined { user_id: String, inviter: Option<String> },
    InviteFailed { reason: String },
    Read { user_id: String, until_ms: i64 },
    Deleted { msg_ids: Vec<String> },
    Profile { user_id: Option<String>, photo: Option<Vec<u8>> },
    UpdateOffered { offer: UpdateOffer },
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct UpdateOffer {
    pub version: String,
    pub version_code: u32,
    pub sha256: Vec<u8>,
}

impl UpdateOffer {
    pub(crate) fn new(version: String, sha256: [u8; 32]) -> Option<Self> {
        let version_code = ot_core::proto::version_code(&version)?;
        Some(Self { version, version_code, sha256: sha256.to_vec() })
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq, uniffi::Record)]
pub struct UpdateState {
    pub received: Option<UpdateOffer>,
    pub proposed: Option<UpdateOffer>,
}

impl From<ot_core::Updates> for UpdateState {
    fn from(u: ot_core::Updates) -> Self {
        Self {
            received: u.received.and_then(|o| UpdateOffer::new(o.version, o.sha256)),
            proposed: u.proposed.and_then(|p| UpdateOffer::new(p.version, p.sha256)),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Enum)]
pub enum AdminRoot {
    Ready { user_id: String },
    Missing { name: String },
    NotAdmin,
}

impl From<ot_core::AdminRoot> for AdminRoot {
    fn from(r: ot_core::AdminRoot) -> Self {
        match r {
            ot_core::AdminRoot::Ready(user) => Self::Ready { user_id: user.to_string() },
            ot_core::AdminRoot::Missing { name } => Self::Missing { name },
            ot_core::AdminRoot::NotAdmin => Self::NotAdmin,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct PersonInvite {
    pub user_id: String,
    pub code: String,
    pub uri: String,
    pub link: String,
    pub expires_at_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct InviteWait {
    pub host: Option<String>,
    pub redeemed_at_ms: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ServiceAdded {
    pub user_id: String,
    pub device_id: String,
    pub device_name: String,
    pub created: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct AdminDeviceItem {
    pub device_id: String,
    pub name: String,
    pub kind: Option<String>,
    pub reachable: bool,
    pub default: bool,
    pub up_to_date: bool,
    pub online: bool,
    pub last_seen_at_ms: Option<i64>,
    pub app_build: Option<u32>,
    pub updatable: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct AdminUserItem {
    pub user_id: String,
    pub name: String,
    pub role: String,
    pub state: String,
    pub devices: Vec<AdminDeviceItem>,
    pub links: Vec<String>,
    pub muted: Vec<String>,
}

impl From<ot_core::proto::AdminUser> for AdminUserItem {
    fn from(u: ot_core::proto::AdminUser) -> Self {
        Self {
            user_id: u.id.to_string(),
            name: u.name,
            role: u.role.as_str().to_owned(),
            state: u.state.as_str().to_owned(),
            devices: u
                .devices
                .into_iter()
                .map(|d| AdminDeviceItem {
                    device_id: d.id.to_string(),
                    name: d.name,
                    kind: d.kind.map(|k| k.as_str().to_owned()),
                    reachable: d.reachable,
                    default: d.default,
                    up_to_date: d
                        .features
                        .iter()
                        .any(|f| f.as_str() == ot_core::proto::FEATURE_USERS_V1),
                    online: d.online,
                    last_seen_at_ms: d.last_seen_at,
                    app_build: d.features.iter().filter_map(|f| f.android_build_of()).max(),
                    updatable: d
                        .features
                        .iter()
                        .any(|f| f.as_str() == ot_core::proto::FEATURE_UPDATE_V1),
                })
                .collect(),
            links: u.links.iter().map(ToString::to_string).collect(),
            muted: u.muted.iter().map(ToString::to_string).collect(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct Member {
    pub device_id: String,
    pub name: String,
    pub sign_fingerprint: String,
    pub exchange_fingerprint: String,
    pub added_epoch: u32,
    pub is_self: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct Group {
    pub epoch: u32,
    pub key_fingerprint: String,
    pub roster_version: u64,
    pub members: Vec<Member>,
}

impl Group {
    pub(crate) fn from_info(info: GroupInfo, me: &str) -> Self {
        Self {
            epoch: info.epoch,
            key_fingerprint: info.key_fingerprint,
            roster_version: info.roster_version,
            members: info
                .members
                .into_iter()
                .map(|m| Member {
                    is_self: m.device_id.as_str() == me,
                    device_id: m.device_id.to_string(),
                    name: m.name,
                    sign_fingerprint: m.sign_fingerprint,
                    exchange_fingerprint: m.exchange_fingerprint,
                    added_epoch: m.added_epoch,
                })
                .collect(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct RelayDevice {
    pub device_id: String,
    pub name: String,
    pub online: bool,
    pub member: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct Invitation {
    pub code: String,
    pub uri: String,
    pub expires_at_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct Sponsored {
    pub device_id: String,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Enum)]
pub enum QrKind {
    Join { server_url: String, code: String },
    Sponsor { name: String, device_id: String },
    Invite { server_url: String, code: String, host: Option<String>, guest: Option<String> },
    Invalid { reason: String },
    Unknown,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct QrCode {
    pub size: u32,
    pub modules: Vec<bool>,
}

pub(crate) fn millis(t: time::OffsetDateTime) -> i64 {
    (t.unix_timestamp_nanos() / 1_000_000) as i64
}
