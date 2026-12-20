use ot_proto::{DeviceId, b64};
use serde::{Deserialize, Serialize};
use time::OffsetDateTime;

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Updates {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub received: Option<UpdateOffer>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub proposed: Option<UpdateProposal>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct UpdateOffer {
    pub version: String,
    #[serde(with = "b64::array")]
    pub sha256: [u8; 32],
    pub from: DeviceId,
    #[serde(with = "time::serde::rfc3339")]
    pub created_at: OffsetDateTime,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct UpdateProposal {
    pub version: String,
    #[serde(with = "b64::array")]
    pub sha256: [u8; 32],
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub sent: Vec<DeviceId>,
}

impl Updates {
    pub fn received_code(&self) -> u32 {
        self.received.as_ref().and_then(|o| ot_proto::version_code(&o.version)).unwrap_or(0)
    }

    pub fn receive(&mut self, offer: UpdateOffer) -> bool {
        let Some(code) = ot_proto::version_code(&offer.version) else {
            return false;
        };
        if code <= self.received_code() {
            return false;
        }
        self.received = Some(offer);
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn offer(version: &str) -> UpdateOffer {
        UpdateOffer {
            version: version.into(),
            sha256: [1; 32],
            from: DeviceId::generate(),
            created_at: OffsetDateTime::UNIX_EPOCH,
        }
    }

    #[test]
    fn only_a_higher_version_replaces_the_offer() {
        let mut u = Updates::default();
        assert!(u.receive(offer("1.3.0")));
        assert!(!u.receive(offer("1.3.0")));
        assert!(!u.receive(offer("1.2.9")));
        assert!(!u.receive(offer("1.3")));
        assert!(u.receive(offer("1.3.1")));
        assert_eq!(u.received_code(), 10301);
    }

    #[test]
    fn state_round_trips() {
        let mut u = Updates::default();
        u.receive(offer("1.3.0"));
        u.proposed = Some(UpdateProposal {
            version: "1.3.0".into(),
            sha256: [2; 32],
            sent: vec![DeviceId::generate()],
        });
        let json = serde_json::to_vec(&u).unwrap();
        assert_eq!(serde_json::from_slice::<Updates>(&json).unwrap(), u);
        assert_eq!(serde_json::from_slice::<Updates>(b"{}").unwrap(), Updates::default());
    }
}
