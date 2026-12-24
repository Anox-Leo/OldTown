use ot_crypto::directory::LogHead;
use ot_crypto::{InviteCode, PairingSecret};
use ot_proto::{DeviceId, SignedBlob, UserId, b64};
use serde::{Deserialize, Serialize};
use time::{Duration, OffsetDateTime};

use crate::directory::DirectoryState;
use crate::keyring::{Keyring, KeyringError};
use crate::uri::is_shown_name;

pub const INVITE_EXCHANGE: Duration = Duration::hours(48);

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Guest {
    pub device_id: DeviceId,
    pub name: String,
    #[serde(with = "b64::array")]
    pub sign_key: [u8; 32],
    #[serde(with = "b64::array")]
    pub exchange_key: [u8; 32],
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct InviteRecord {
    pub user: UserId,
    pub name: String,
    #[serde(with = "b64::array")]
    pub token_id: [u8; 8],
    #[serde(with = "b64::array")]
    pub secret: [u8; 16],
    #[serde(with = "time::serde::rfc3339")]
    pub expires_at: OffsetDateTime,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub guest: Option<Guest>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cert: Option<SignedBlob>,
    #[serde(default)]
    pub certified: bool,
}

impl InviteRecord {
    pub fn secret(&self) -> PairingSecret {
        PairingSecret::from_bytes(self.secret)
    }

    pub fn alive(&self, now: OffsetDateTime) -> bool {
        now < self.expires_at + INVITE_EXCHANGE
    }
}

impl Drop for InviteRecord {
    fn drop(&mut self) {
        zeroize::Zeroize::zeroize(&mut self.secret);
    }
}

impl Drop for PendingInvite {
    fn drop(&mut self) {
        zeroize::Zeroize::zeroize(&mut self.secret);
    }
}

impl std::fmt::Debug for InviteRecord {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("InviteRecord")
            .field("user", &self.user)
            .field("guest", &self.guest.as_ref().map(|g| &g.device_id))
            .field("certified", &self.certified)
            .finish_non_exhaustive()
    }
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PendingInvite {
    pub user: UserId,
    pub inviter: DeviceId,
    pub name: String,
    #[serde(with = "b64::array")]
    pub token_id: [u8; 8],
    #[serde(with = "b64::array")]
    pub secret: [u8; 16],
    #[serde(with = "b64::array")]
    pub anchor: [u8; 16],
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub welcome: Option<Welcome>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub host: Option<String>,
    #[serde(
        default,
        with = "time::serde::rfc3339::option",
        skip_serializing_if = "Option::is_none"
    )]
    pub redeemed_at: Option<OffsetDateTime>,
}

impl PendingInvite {
    pub fn is_for(&self, code: &InviteCode) -> bool {
        self.token_id == code.token_id()
            && self.secret() == code.secret
            && self.anchor == code.anchor
    }

    pub fn secret(&self) -> PairingSecret {
        PairingSecret::from_bytes(self.secret)
    }
}

impl std::fmt::Debug for PendingInvite {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("PendingInvite")
            .field("user", &self.user)
            .field("inviter", &self.inviter)
            .field("welcome", &self.welcome.is_some())
            .finish_non_exhaustive()
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Welcome {
    pub cert: SignedBlob,
    pub admin_head: LogHead,
}

#[derive(Clone, PartialEq, Eq)]
pub struct PersonInvitation {
    pub user: UserId,
    pub code: String,
    pub uri: String,
    pub link: String,
    pub expires_at: OffsetDateTime,
}

impl std::fmt::Debug for PersonInvitation {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("PersonInvitation")
            .field("user", &self.user)
            .field("expires_at", &self.expires_at)
            .finish_non_exhaustive()
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct InviteRedeemed {
    pub user: UserId,
    pub device_id: DeviceId,
    pub inviter: DeviceId,
}

pub fn save_pending_invite(
    keyring: &dyn Keyring,
    code: &InviteCode,
    redeemed: &InviteRedeemed,
    name: &str,
    host: Option<&str>,
) -> Result<(), KeyringError> {
    let pending = PendingInvite {
        user: redeemed.user.clone(),
        inviter: redeemed.inviter.clone(),
        name: name.to_owned(),
        token_id: code.token_id(),
        secret: *code.secret.as_bytes(),
        anchor: code.anchor,
        welcome: None,
        host: host.filter(|h| is_shown_name(h)).map(ToOwned::to_owned),
        redeemed_at: Some(OffsetDateTime::now_utc()),
    };
    keyring.save_directory(&DirectoryState::with_anchor(code.anchor))?;
    keyring.save_pending_invite(Some(&pending))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::keyring::MemoryKeyring;

    fn code() -> InviteCode {
        InviteCode { token: [1; 10], secret: PairingSecret::from_bytes([2; 16]), anchor: [3; 16] }
    }

    fn saved(host: Option<&str>) -> PendingInvite {
        let keyring = MemoryKeyring::new();
        let redeemed = InviteRedeemed {
            user: UserId::generate(),
            device_id: DeviceId::generate(),
            inviter: DeviceId::generate(),
        };
        save_pending_invite(&keyring, &code(), &redeemed, "bob-phone", host).unwrap();
        keyring.load_pending_invite().unwrap().unwrap()
    }

    #[test]
    fn a_pending_invite_of_an_earlier_version_is_still_read() {
        let before = r#"{
            "user": "usr_01J9Z4A1B2C3D4E5F6G7H8J9K0",
            "inviter": "dev_01J9Z3K8V7Q2W4E6R8T0Y1V3H5",
            "name": "bob-phone",
            "token_id": "AQEBAQEBAQE=",
            "secret": "AgICAgICAgICAgICAgICAg==",
            "anchor": "AwMDAwMDAwMDAwMDAwMDAw=="
        }"#;
        let pending: PendingInvite = serde_json::from_str(before).unwrap();
        assert_eq!((&pending.host, pending.redeemed_at), (&None, None));
        assert_eq!(*pending.secret().as_bytes(), [2; 16]);
        let again = serde_json::to_string(&pending).unwrap();
        assert!(!again.contains("host") && !again.contains("redeemed_at"), "{again}");
    }

    #[test]
    fn a_pending_invite_keeps_its_host_and_its_date() {
        let before = OffsetDateTime::now_utc();
        let pending = saved(Some("Alice"));
        assert_eq!(pending.host.as_deref(), Some("Alice"));
        let at = pending.redeemed_at.unwrap();
        assert!(before <= at && at <= OffsetDateTime::now_utc());
        let json = serde_json::to_string(&pending).unwrap();
        assert_eq!(serde_json::from_str::<PendingInvite>(&json).unwrap(), pending);
        assert_eq!(saved(Some("Ali\u{202E}ce")).host, None);
    }

    #[test]
    fn a_pending_invite_knows_its_own_code() {
        let pending = saved(None);
        assert!(pending.is_for(&code()));
        assert!(!pending.is_for(&InviteCode { token: [9; 10], ..code() }));
        assert!(!pending.is_for(&InviteCode { anchor: [9; 16], ..code() }));
        let secret = PairingSecret::from_bytes([9; 16]);
        assert!(!pending.is_for(&InviteCode { secret, ..code() }));
    }
}
