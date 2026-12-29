use ot_proto::{BlobId, DeviceId, SignedBlob, Ulid, UserId, b64};
use serde::{Deserialize, Serialize};
use zeroize::Zeroizing;

use crate::directory::LogHead;
use crate::file::{FILE_NONCE_LEN, check_layout};
use crate::{CryptoError, FileKey, GroupKey, Result};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum Body {
    Text {
        body: String,
    },
    Link {
        body: String,
    },
    PairRequest {
        name: String,
        #[serde(with = "b64::array")]
        sign_key: [u8; 32],
        #[serde(with = "b64::array")]
        exchange_key: [u8; 32],
    },
    PairWelcome {
        keys: Vec<EpochKey>,
        roster: Roster,
        #[serde(default, skip_serializing_if = "Option::is_none", with = "b64::opt_array")]
        anchor: Option<[u8; 16]>,
    },
    Roster {
        roster: Roster,
    },
    GroupKey {
        epoch: u32,
        key: GroupKey,
        roster: Roster,
    },
    File {
        blob_id: BlobId,
        name: String,
        mime: String,
        size: u64,
        chunk_size: u32,
        chunks: u32,
        key: FileKey,
        #[serde(with = "b64::array")]
        nonce: [u8; FILE_NONCE_LEN],
        #[serde(with = "b64::array")]
        sha256: [u8; 32],
    },
    Otp(Otp),
    InviteRequest {
        user: UserId,
        device_id: DeviceId,
        name: String,
        #[serde(with = "b64::array")]
        sign_key: [u8; 32],
        #[serde(with = "b64::array")]
        exchange_key: [u8; 32],
    },
    InviteWelcome {
        cert: SignedBlob,
        admin_head: LogHead,
    },
    ServiceWelcome {
        user: UserId,
        cert: SignedBlob,
        #[serde(with = "b64::array")]
        anchor: [u8; 16],
        admin_head: LogHead,
    },
    Read {
        user: UserId,
        until: u64,
    },
    Post {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        text: Option<String>,
        files: Vec<PostFile>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        reply: Option<Quote>,
    },
    Delete {
        messages: Vec<Ulid>,
    },
    Profile {
        #[serde(default, skip_serializing_if = "Option::is_none", with = "b64::opt_bytes")]
        photo: Option<Vec<u8>>,
        updated_at: u64,
    },
    Update {
        version: String,
        #[serde(with = "b64::array")]
        sha256: [u8; 32],
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PostFile {
    pub blob_id: BlobId,
    pub name: String,
    pub mime: String,
    pub size: u64,
    pub chunk_size: u32,
    pub chunks: u32,
    pub key: FileKey,
    #[serde(with = "b64::array")]
    pub nonce: [u8; FILE_NONCE_LEN],
    #[serde(with = "b64::array")]
    pub sha256: [u8; 32],
    #[serde(default, skip_serializing_if = "Option::is_none", with = "b64::opt_bytes")]
    pub thumb: Option<Vec<u8>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub duration_ms: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Quote {
    pub msg_id: Ulid,
    pub from: DeviceId,
    pub excerpt: String,
}

pub const MAX_EXCERPT_CHARS: usize = 200;

pub const MAX_DELETED: usize = 100;

pub const MAX_POST_FILES: usize = 32;

pub const MAX_POST_THUMBS: usize = 4;

pub const MAX_THUMB_BYTES: usize = 6 * 1024;

pub const MAX_PROFILE_PHOTO_BYTES: usize = 32 * 1024;

pub fn is_webp(bytes: &[u8]) -> bool {
    bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP"
}

impl PostFile {
    pub fn file_body(&self) -> Body {
        Body::File {
            blob_id: self.blob_id.clone(),
            name: self.name.clone(),
            mime: self.mime.clone(),
            size: self.size,
            chunk_size: self.chunk_size,
            chunks: self.chunks,
            key: self.key.clone(),
            nonce: self.nonce,
            sha256: self.sha256,
        }
    }

    fn check(&self) -> Result<()> {
        check_layout(self.size, self.chunk_size, self.chunks)?;
        let bad = |why: &str| Err(CryptoError::Body(format!("post : {why}")));
        if let Some(thumb) = &self.thumb
            && (thumb.len() > MAX_THUMB_BYTES || !is_webp(thumb))
        {
            return bad("vignette WebP de 6 Kio au plus attendue");
        }
        if self.duration_ms.is_some() && !self.mime.starts_with("video/") {
            return bad("durée d'un fichier qui n'est pas une vidéo");
        }
        Ok(())
    }
}

fn check_post(text: Option<&str>, files: &[PostFile], reply: Option<&Quote>) -> Result<()> {
    let bad = |why: &str| Err(CryptoError::Body(format!("post : {why}")));
    if text.is_some_and(str::is_empty) {
        return bad("texte vide");
    }
    if reply.is_some_and(|q| q.excerpt.chars().count() > MAX_EXCERPT_CHARS) {
        return bad("extrait de 200 caractères au plus");
    }
    let written_reply = reply.is_some() && text.is_some();
    if (files.is_empty() && !written_reply) || files.len() > MAX_POST_FILES {
        return bad("1 à 32 fichiers");
    }
    if files.iter().filter(|f| f.thumb.is_some()).count() > MAX_POST_THUMBS {
        return bad("4 vignettes au plus");
    }
    for (i, f) in files.iter().enumerate() {
        if files[..i].iter().any(|o| o.blob_id == f.blob_id) {
            return bad("fichier en double");
        }
        f.check()?;
    }
    Ok(())
}

fn check_delete(messages: &[Ulid]) -> Result<()> {
    let bad = |why: &str| Err(CryptoError::Body(format!("delete : {why}")));
    if messages.is_empty() || messages.len() > MAX_DELETED {
        return bad("1 à 100 messages");
    }
    if messages.iter().enumerate().any(|(i, id)| messages[..i].contains(id)) {
        return bad("message en double");
    }
    Ok(())
}

fn check_profile(photo: Option<&[u8]>, updated_at: u64) -> Result<()> {
    let bad = |why: &str| Err(CryptoError::Body(format!("profile : {why}")));
    if updated_at == 0 {
        return bad("instant nul");
    }
    if let Some(photo) = photo
        && (photo.len() > MAX_PROFILE_PHOTO_BYTES || !is_webp(photo))
    {
        return bad("photo WebP de 32 Kio au plus attendue");
    }
    Ok(())
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Otp {
    pub code: String,
    pub display: String,
    pub sender_name: String,
    pub sender_domain: String,
    pub sender_verified: bool,
    pub expires_at: i64,
}

impl Otp {
    pub const MAX_TEXT_CHARS: usize = 128;

    fn check(&self) -> Result<()> {
        let bad = |why: &str| Err(CryptoError::Body(format!("otp : {why}")));
        if !(4..=16).contains(&self.code.len())
            || !self.code.bytes().all(|b| b.is_ascii_alphanumeric())
        {
            return bad("code invalide");
        }
        if self.display.chars().count() > Self::MAX_TEXT_CHARS
            || self.sender_name.chars().count() > Self::MAX_TEXT_CHARS
        {
            return bad("texte trop long");
        }
        let domain = &self.sender_domain;
        if domain.is_empty()
            || domain.len() > 253
            || !domain
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'.' || b == b'-')
        {
            return bad("domaine invalide");
        }
        Ok(())
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct EpochKey {
    pub epoch: u32,
    pub key: GroupKey,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Roster {
    pub epoch: u32,
    pub version: u64,
    pub members: Vec<Member>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Member {
    pub device_id: DeviceId,
    pub name: String,
    #[serde(with = "b64::array")]
    pub sign_key: [u8; 32],
    #[serde(with = "b64::array")]
    pub exchange_key: [u8; 32],
    pub added_epoch: u32,
}

impl Roster {
    pub fn member(&self, id: &DeviceId) -> Option<&Member> {
        self.members.iter().find(|m| &m.device_id == id)
    }

    pub fn contains(&self, id: &DeviceId) -> bool {
        self.member(id).is_some()
    }
}

impl Body {
    pub fn kind(&self) -> &'static str {
        match self {
            Self::Text { .. } => "text",
            Self::Link { .. } => "link",
            Self::PairRequest { .. } => "pair_request",
            Self::PairWelcome { .. } => "pair_welcome",
            Self::Roster { .. } => "roster",
            Self::GroupKey { .. } => "group_key",
            Self::File { .. } => "file",
            Self::Otp(_) => "otp",
            Self::InviteRequest { .. } => "invite_request",
            Self::InviteWelcome { .. } => "invite_welcome",
            Self::ServiceWelcome { .. } => "service_welcome",
            Self::Read { .. } => "read",
            Self::Post { .. } => "post",
            Self::Delete { .. } => "delete",
            Self::Profile { .. } => "profile",
            Self::Update { .. } => "update",
        }
    }

    pub fn to_json(&self) -> Zeroizing<Vec<u8>> {
        Zeroizing::new(serde_json::to_vec(self).expect("Body est toujours sérialisable"))
    }

    pub fn from_json(bytes: &[u8]) -> Result<Self> {
        let body = serde_json::from_slice(bytes).map_err(|e| CryptoError::Body(e.to_string()))?;
        match &body {
            Self::File { size, chunk_size, chunks, .. } => {
                check_layout(*size, *chunk_size, *chunks)?
            }
            Self::Otp(otp) => otp.check()?,
            Self::InviteRequest { name, .. } if !ot_proto::valid_device_name(name) => {
                return Err(CryptoError::Body("invite_request : nom invalide".into()));
            }
            Self::Post { text, files, reply } => {
                check_post(text.as_deref(), files, reply.as_ref())?
            }
            Self::Delete { messages } => check_delete(messages)?,
            Self::Read { until: 0, .. } => {
                return Err(CryptoError::Body("read : instant nul".into()));
            }
            Self::Profile { photo, updated_at } => check_profile(photo.as_deref(), *updated_at)?,
            Self::Update { version, .. } if ot_proto::version_code(version).is_none() => {
                return Err(CryptoError::Body("update : version invalide".into()));
            }
            _ => {}
        }
        Ok(body)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn text_keeps_stage_1_format() {
        let body = Body::Text { body: "bonjour".into() };
        assert_eq!(&**body.to_json(), br#"{"kind":"text","body":"bonjour"}"#);
        let content = ot_proto::Content::text("bonjour");
        assert_eq!(Body::from_json(&serde_json::to_vec(&content).unwrap()).unwrap(), body);
    }

    fn file(chunks: u32) -> Body {
        Body::File {
            blob_id: "blob_01J9Z3Q5RT8YB6ZK4C2D7E9F1G".parse().unwrap(),
            name: "photo.jpg".into(),
            mime: "image/jpeg".into(),
            size: 2_500_000,
            chunk_size: crate::FILE_CHUNK_SIZE,
            chunks,
            key: FileKey::from_bytes([1; 32]),
            nonce: [2; FILE_NONCE_LEN],
            sha256: [3; 32],
        }
    }

    #[test]
    fn file_roundtrip_and_layout_check() {
        let body = file(3);
        assert_eq!(Body::from_json(&body.to_json()).unwrap(), body);
        assert_eq!(body.kind(), "file");
        assert!(!format!("{body:?}").contains("[1, 1"));
        assert!(Body::from_json(&file(4).to_json()).is_err());
    }

    #[test]
    fn pair_welcome_anchor_is_optional() {
        let roster = Roster { epoch: 1, version: 1, members: Vec::new() };
        let keys = vec![EpochKey { epoch: 1, key: GroupKey::from_bytes([4; 32]) }];
        let old = Body::PairWelcome { keys: keys.clone(), roster: roster.clone(), anchor: None };
        assert!(!String::from_utf8_lossy(&old.to_json()).contains("anchor"));
        assert_eq!(Body::from_json(&old.to_json()).unwrap(), old);

        let new = Body::PairWelcome { keys, roster, anchor: Some([5; 16]) };
        assert!(
            String::from_utf8_lossy(&new.to_json())
                .contains(r#""anchor":"BQUFBQUFBQUFBQUFBQUFBQ==""#)
        );
        assert_eq!(Body::from_json(&new.to_json()).unwrap(), new);
    }

    fn otp() -> Otp {
        Otp {
            code: "482913".into(),
            display: "G-482913".into(),
            sender_name: "Google".into(),
            sender_domain: "google.com".into(),
            sender_verified: true,
            expires_at: 1_793_628_791,
        }
    }

    #[test]
    fn otp_format() {
        let body = Body::Otp(otp());
        assert_eq!(
            &**body.to_json(),
            br#"{"kind":"otp","code":"482913","display":"G-482913","sender_name":"Google","sender_domain":"google.com","sender_verified":true,"expires_at":1793628791}"#
        );
        assert_eq!(Body::from_json(&body.to_json()).unwrap(), body);
        assert_eq!(body.kind(), "otp");
    }

    #[test]
    fn otp_rejects_bad_fields() {
        let bad = |f: fn(&mut Otp)| {
            let mut o = otp();
            f(&mut o);
            Body::from_json(&Body::Otp(o).to_json()).is_err()
        };
        assert!(bad(|o| o.code = "123".into()));
        assert!(bad(|o| o.code = "12345678901234567".into()));
        assert!(bad(|o| o.code = "48 913".into()));
        assert!(bad(|o| o.code = "４８２９１３".into()));
        assert!(bad(|o| o.sender_domain = String::new()));
        assert!(bad(|o| o.sender_domain = "Google.com".into()));
        assert!(bad(|o| o.sender_domain = "evil.com/x".into()));
        assert!(bad(|o| o.display = "x".repeat(129)));
        assert!(!bad(|o| o.code = "AB12cd".into()));
        assert!(
            Body::from_json(br#"{"kind":"otp","code":"482913","display":"","sender_name":"","sender_domain":"a.fr","sender_verified":false,"expires_at":0,"extra":1}"#)
                .is_err()
        );
    }

    #[test]
    fn read_format() {
        let body = Body::Read {
            user: "usr_01J9Z4B1C2D3E4F5G6H7J8K9M0".parse().unwrap(),
            until: 1_795_819_680_123,
        };
        assert_eq!(
            &**body.to_json(),
            br#"{"kind":"read","user":"usr_01J9Z4B1C2D3E4F5G6H7J8K9M0","until":1795819680123}"#
        );
        assert_eq!(Body::from_json(&body.to_json()).unwrap(), body);
        assert_eq!(body.kind(), "read");
        let bad = |json: &[u8]| Body::from_json(json).is_err();
        assert!(bad(br#"{"kind":"read","user":"usr_01J9Z4B1C2D3E4F5G6H7J8K9M0","until":0}"#));
        assert!(bad(br#"{"kind":"read","user":"usr_01J9Z4B1C2D3E4F5G6H7J8K9M0","until":-1}"#));
        assert!(bad(br#"{"kind":"read","user":"dev_01J9Z3K8V7Q2W4E6R8T0Y1V3H5","until":1}"#));
        assert!(bad(br#"{"kind":"read","user":"usr_01J9Z4B1C2D3E4F5G6H7J8K9M0","until":1,"x":1}"#));
    }

    #[test]
    fn update_format() {
        let body = Body::Update { version: "1.3.0".into(), sha256: [7; 32] };
        assert_eq!(
            &**body.to_json(),
            br#"{"kind":"update","version":"1.3.0","sha256":"BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc="}"#
        );
        assert_eq!(Body::from_json(&body.to_json()).unwrap(), body);
        assert_eq!(body.kind(), "update");
    }

    #[test]
    fn update_rejects_bad_fields() {
        let sha = r#""sha256":"BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=""#;
        let bad = |version: &str| {
            let json = format!(r#"{{"kind":"update","version":"{version}",{sha}}}"#);
            Body::from_json(json.as_bytes()).is_err()
        };
        assert!(!bad("1.3.0"));
        assert!(bad("1.3"));
        assert!(bad("v1.3.0"));
        assert!(bad("1.300.0"));
        assert!(bad("1.3.0-dev"));
        assert!(
            Body::from_json(br#"{"kind":"update","version":"1.3.0","sha256":"BwcH"}"#).is_err()
        );
        assert!(Body::from_json(br#"{"kind":"update","version":"1.3.0"}"#).is_err());
        let extra = format!(r#"{{"kind":"update","version":"1.3.0",{sha},"url":"x"}}"#);
        assert!(Body::from_json(extra.as_bytes()).is_err());
    }

    fn webp(len: usize) -> Vec<u8> {
        let mut v = b"RIFF\0\0\0\0WEBPVP8 ".to_vec();
        v.resize(len, 7);
        v
    }

    fn post_file(seed: u8, mime: &str) -> PostFile {
        PostFile {
            blob_id: format!("blob_01J9Z3Q5RT8YB6ZK4C2D7E9F{seed:02}").parse().unwrap(),
            name: format!("IMG_{seed}.jpg"),
            mime: mime.into(),
            size: 2_500_000,
            chunk_size: crate::FILE_CHUNK_SIZE,
            chunks: 3,
            key: FileKey::from_bytes([seed; 32]),
            nonce: [seed; FILE_NONCE_LEN],
            sha256: [seed; 32],
            thumb: None,
            duration_ms: None,
        }
    }

    fn post(files: Vec<PostFile>) -> Body {
        Body::Post { text: Some("Les photos de dimanche".into()), files, reply: None }
    }

    #[test]
    fn post_format() {
        let mut photo = post_file(1, "image/jpeg");
        photo.thumb = Some(webp(40));
        let mut video = post_file(2, "video/mp4");
        video.duration_ms = Some(42_000);
        let body = post(vec![photo, video, post_file(3, "application/zip")]);
        let json = String::from_utf8(body.to_json().to_vec()).unwrap();
        assert!(
            json.starts_with(
                r#"{"kind":"post","text":"Les photos de dimanche","files":[{"blob_id":"#
            ),
            "{json}"
        );
        assert!(json.contains(r#""thumb":"UklGRgAAAABXRUJQVlA4"#), "{json}");
        assert!(json.contains(r#""duration_ms":42000"#), "{json}");
        assert_eq!(json.matches("thumb").count(), 1, "absent sans vignette");
        assert_eq!(Body::from_json(&body.to_json()).unwrap(), body);
        assert_eq!(body.kind(), "post");
        let alone = Body::Post { text: None, files: vec![post_file(4, "image/png")], reply: None };
        assert!(!String::from_utf8_lossy(&alone.to_json()).contains("text"));
        assert_eq!(Body::from_json(&alone.to_json()).unwrap(), alone);
    }

    #[test]
    fn post_rejects_bad_shapes() {
        let bad = |body: Body| Body::from_json(&body.to_json()).is_err();
        assert!(bad(post(vec![])));
        assert!(
            bad(post((0..33).map(|i| post_file(i % 20, "image/png")).collect())),
            "33 fichiers"
        );
        assert!(bad(post(vec![post_file(1, "image/png"), post_file(1, "image/png")])), "en double");
        assert!(bad(Body::Post {
            text: Some(String::new()),
            files: vec![post_file(1, "image/png")],
            reply: None,
        }));
        let thumbs = (0..5)
            .map(|i| PostFile { thumb: Some(webp(40)), ..post_file(i, "image/png") })
            .collect();
        assert!(bad(post(thumbs)), "cinq vignettes");
        let four: Vec<_> = (0..5)
            .map(|i| PostFile { thumb: (i < 4).then(|| webp(40)), ..post_file(i, "image/png") })
            .collect();
        assert!(!bad(post(four)), "quatre vignettes, sur n'importe quels fichiers");
        assert!(!bad(post(vec![PostFile {
            thumb: Some(webp(MAX_THUMB_BYTES)),
            ..post_file(1, "image/png")
        }])));
        assert!(bad(post(vec![PostFile {
            thumb: Some(webp(MAX_THUMB_BYTES + 1)),
            ..post_file(1, "image/png")
        }])));
        assert!(
            bad(post(vec![PostFile { thumb: Some(vec![0xFF; 40]), ..post_file(1, "image/png") }])),
            "pas du WebP"
        );
        assert!(bad(post(vec![PostFile { duration_ms: Some(1), ..post_file(1, "image/png") }])));
        assert!(bad(post(vec![PostFile { chunks: 9, ..post_file(1, "image/png") }])), "géométrie");
        let mut json =
            String::from_utf8(post(vec![post_file(1, "image/png")]).to_json().to_vec()).unwrap();
        json.insert_str(json.len() - 3, r#","x":1"#);
        assert!(Body::from_json(json.as_bytes()).is_err(), "{json}");
    }

    fn quote(excerpt: &str) -> Quote {
        Quote {
            msg_id: "01J9Z3Q5RT8YB6ZK4C2D7E9F1G".parse().unwrap(),
            from: "dev_01J9Z3K8V7Q2W4E6R8T0Y1V3H5".parse().unwrap(),
            excerpt: excerpt.into(),
        }
    }

    #[test]
    fn reply_format() {
        let body = Body::Post {
            text: Some("Oui !".into()),
            files: vec![],
            reply: Some(quote("On part à 8 h ?")),
        };
        assert_eq!(
            std::str::from_utf8(&body.to_json()).unwrap(),
            r#"{"kind":"post","text":"Oui !","files":[],"reply":{"msg_id":"01J9Z3Q5RT8YB6ZK4C2D7E9F1G","from":"dev_01J9Z3K8V7Q2W4E6R8T0Y1V3H5","excerpt":"On part à 8 h ?"}}"#
        );
        assert_eq!(Body::from_json(&body.to_json()).unwrap(), body);
        let without = post(vec![post_file(1, "image/png")]);
        assert!(!String::from_utf8_lossy(&without.to_json()).contains("reply"));
    }

    #[test]
    fn reply_rejects_bad_shapes() {
        let bad = |text: Option<&str>, files: Vec<PostFile>, reply: Option<Quote>| {
            let body = Body::Post { text: text.map(str::to_owned), files, reply };
            Body::from_json(&body.to_json()).is_err()
        };
        assert!(bad(Some("seul"), vec![], None), "texte sans fichier ni citation");
        assert!(bad(None, vec![], Some(quote("x"))), "ni texte ni fichier");
        assert!(!bad(None, vec![post_file(1, "image/png")], Some(quote(""))), "extrait vide");
        assert!(!bad(Some("ok"), vec![], Some(quote(&"é".repeat(200)))));
        assert!(bad(Some("ok"), vec![], Some(quote(&"é".repeat(201)))));
        let extra = r#"{"kind":"post","text":"x","files":[],"reply":{"msg_id":"01J9Z3Q5RT8YB6ZK4C2D7E9F1G","from":"dev_01J9Z3K8V7Q2W4E6R8T0Y1V3H5","excerpt":"","x":1}}"#;
        assert!(Body::from_json(extra.as_bytes()).is_err());
    }

    #[test]
    fn delete_format() {
        let body = Body::Delete { messages: vec!["01J9Z3Q5RT8YB6ZK4C2D7E9F1G".parse().unwrap()] };
        assert_eq!(
            &**body.to_json(),
            br#"{"kind":"delete","messages":["01J9Z3Q5RT8YB6ZK4C2D7E9F1G"]}"#
        );
        assert_eq!(Body::from_json(&body.to_json()).unwrap(), body);
        assert_eq!(body.kind(), "delete");
    }

    #[test]
    fn delete_rejects_bad_lists() {
        let bad = |ids: Vec<Ulid>| Body::from_json(&Body::Delete { messages: ids }.to_json());
        let id = |i: u128| Ulid::from(i + 1);
        assert!(bad(vec![]).is_err());
        assert!(bad(vec![id(1), id(1)]).is_err(), "en double");
        assert!(bad((0..100).map(id).collect()).is_ok());
        assert!(bad((0..101).map(id).collect()).is_err());
        assert!(Body::from_json(br#"{"kind":"delete","messages":["x"]}"#).is_err());
        assert!(
            Body::from_json(
                br#"{"kind":"delete","messages":["01J9Z3Q5RT8YB6ZK4C2D7E9F1G"],"everyone":true}"#
            )
            .is_err()
        );
    }

    #[test]
    fn a_post_file_falls_back_to_a_file_body() {
        let f = post_file(1, "image/jpeg");
        let Body::File { blob_id, name, size, .. } = f.file_body() else { panic!("file attendu") };
        assert_eq!((blob_id, name.as_str(), size), (f.blob_id.clone(), "IMG_1.jpg", 2_500_000));
    }

    #[test]
    fn profile_format() {
        let body = Body::Profile { photo: Some(webp(40)), updated_at: 1_795_819_680_123 };
        let json = String::from_utf8(body.to_json().to_vec()).unwrap();
        assert!(json.starts_with(r#"{"kind":"profile","photo":"UklGRgAAAABXRUJQVlA4"#), "{json}");
        assert!(json.ends_with(r#"","updated_at":1795819680123}"#), "{json}");
        assert_eq!(Body::from_json(&body.to_json()).unwrap(), body);
        assert_eq!(body.kind(), "profile");
        let removed = Body::Profile { photo: None, updated_at: 1_795_819_790_456 };
        assert_eq!(&**removed.to_json(), br#"{"kind":"profile","updated_at":1795819790456}"#);
        assert_eq!(Body::from_json(&removed.to_json()).unwrap(), removed);
    }

    #[test]
    fn profile_rejects_bad_photos() {
        let bad = |photo: Option<Vec<u8>>, updated_at| {
            Body::from_json(&Body::Profile { photo, updated_at }.to_json()).is_err()
        };
        assert!(!bad(Some(webp(MAX_PROFILE_PHOTO_BYTES)), 1));
        assert!(bad(Some(webp(MAX_PROFILE_PHOTO_BYTES + 1)), 1), "32 769 octets");
        assert!(bad(Some(vec![0xFF; 40]), 1), "pas du WebP");
        assert!(bad(Some(webp(40)), 0), "instant nul");
        assert!(bad(None, 0), "instant nul sans photo");
        assert!(Body::from_json(br#"{"kind":"profile","updated_at":1,"x":1}"#).is_err());
        assert!(Body::from_json(br#"{"kind":"profile","updated_at":-1}"#).is_err());
    }

    #[test]
    fn rejects_unknown_kinds_and_fields() {
        assert!(Body::from_json(br#"{"kind":"teleport"}"#).is_err());
        assert!(Body::from_json(br#"{"kind":"text","body":"x","extra":1}"#).is_err());
    }
}
