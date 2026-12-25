use ot_crypto::{InviteCode, PairingCode};
use ot_proto::{Content, valid_user_name};

use crate::ClientError;

pub const PAIR_URI_PREFIX: &str = "oldtown://pair?";

#[derive(Clone, PartialEq, Eq)]
pub struct PairUri {
    pub server_url: String,
    pub code: String,
}

impl std::fmt::Debug for PairUri {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("PairUri").field("server_url", &self.server_url).finish_non_exhaustive()
    }
}

impl PairUri {
    pub fn encode(&self) -> String {
        format!("{PAIR_URI_PREFIX}s={}&c={}", escape(&self.server_url), escape(&self.code))
    }

    pub fn parse(text: &str) -> Result<Self, ClientError> {
        let what = "QR « rejoindre »";
        let query =
            text.trim().strip_prefix(PAIR_URI_PREFIX).ok_or_else(|| invalid(what, "préfixe"))?;
        let (server_url, code) = server_and_code(query, what)?;
        PairingCode::parse(&code).map_err(|e| ClientError::Pairing(e.to_string()))?;
        Ok(Self { server_url, code })
    }
}

pub const INVITE_URI_PREFIX: &str = "oldtown://invite?";

pub const INVITE_PAGE: &str = "https://oldtown-app.netlify.app/i/";

pub const KNOWN_NETWORKS: &[[u8; 16]] =
    &[0xfb03_9dd2_076f_d77f_aadb_2370_12e4_56b4_u128.to_be_bytes()];

pub fn is_known_network(code: &InviteCode) -> bool {
    is_listed(KNOWN_NETWORKS, &code.anchor)
}

fn is_listed(networks: &[[u8; 16]], anchor: &[u8; 16]) -> bool {
    networks.is_empty() || networks.contains(anchor)
}

const HTTPS: &str = "https://";

const MAX_MESSAGE: usize = 8 * 1024;

const MAX_SHOWN_NAME: usize = 32;

const MAX_STACKED_MARKS: usize = 2;

const AROUND_LINK: &[char] =
    &['<', '>', '"', '\'', '«', '»', '(', ')', '[', ']', '.', ',', ';', ':', '!', '?'];

#[derive(Clone, PartialEq, Eq)]
pub struct InviteUri {
    pub server_url: String,
    pub code: String,
    pub host: Option<String>,
    pub guest: Option<String>,
}

impl std::fmt::Debug for InviteUri {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("InviteUri").field("server_url", &self.server_url).finish_non_exhaustive()
    }
}

impl InviteUri {
    pub fn encode(&self) -> String {
        format!("{INVITE_URI_PREFIX}{}", self.query())
    }

    pub fn link(&self) -> String {
        format!("{INVITE_PAGE}#{}", self.query())
    }

    fn query(&self) -> String {
        let mut query = format!("s={}&c={}", escape(&self.server_url), escape(&self.code));
        for (key, name) in [("h", &self.host), ("g", &self.guest)] {
            if let Some(name) = name {
                query.push_str(&format!("&{key}={}", escape(name)));
            }
        }
        query
    }

    pub fn parse(text: &str) -> Result<Self, ClientError> {
        let text = text.trim();
        let query = text
            .strip_prefix(INVITE_URI_PREFIX)
            .or_else(|| page_fragment(text))
            .ok_or_else(|| invalid("invitation", "préfixe"))?;
        let (server_url, code) = server_and_code(query, "invitation")?;
        InviteCode::parse(&code).map_err(|e| ClientError::Pairing(e.to_string()))?;
        let name = |key| last_value(query, key).and_then(unescape).filter(|n| is_shown_name(n));
        Ok(Self { server_url, code, host: name("h"), guest: name("g") })
    }

    pub fn find(text: &str) -> Result<Option<Self>, ClientError> {
        let end = (0..=MAX_MESSAGE).rev().find(|&i| text.is_char_boundary(i)).unwrap_or(0);
        let mut malformed = None;
        for word in text[..end].split_whitespace() {
            let word = word.trim_matches(AROUND_LINK);
            match Self::parse(word) {
                Ok(uri) => return Ok(Some(uri)),
                Err(e) if looks_like_invite(word) => malformed = malformed.or(Some(e)),
                Err(_) => {}
            }
        }
        malformed.map_or(Ok(None), Err)
    }
}

fn page_fragment(text: &str) -> Option<&str> {
    let (page, fragment) = text.strip_prefix(HTTPS)?.split_once('#')?;
    let address = page.split_once('?').map_or(page, |(address, _)| address);
    let (authority, path) = address.split_once('/')?;
    let is_page = path == "i" || path == "i/" || path.ends_with("/i") || path.ends_with("/i/");
    (!authority.is_empty() && is_page).then_some(fragment)
}

fn looks_like_invite(word: &str) -> bool {
    word.starts_with(INVITE_URI_PREFIX)
        || word
            .strip_prefix(HTTPS)
            .and_then(|rest| rest.split_once('#'))
            .is_some_and(|(_, fragment)| fragment.contains("c=ot2-"))
}

pub(crate) fn is_shown_name(name: &str) -> bool {
    valid_user_name(name)
        && name.chars().count() <= MAX_SHOWN_NAME
        && !name.chars().any(is_invisible_or_directional)
        && !looks_like_address(name)
        && !has_stacked_marks(name)
}

fn looks_like_address(name: &str) -> bool {
    let dotted = name
        .split('.')
        .skip(1)
        .any(|after| after.chars().take_while(|c| c.is_alphanumeric()).count() >= 2);
    dotted || name.contains(['/', ':', '@'])
}

fn has_stacked_marks(name: &str) -> bool {
    let mut stacked = 0;
    name.chars().any(|c| {
        stacked = if is_combining_mark(c) { stacked + 1 } else { 0 };
        stacked > MAX_STACKED_MARKS
    })
}

fn is_combining_mark(c: char) -> bool {
    matches!(
        c,
        '\u{0300}'..='\u{036F}'
            | '\u{1AB0}'..='\u{1AFF}'
            | '\u{1DC0}'..='\u{1DFF}'
            | '\u{20D0}'..='\u{20FF}'
            | '\u{FE20}'..='\u{FE2F}'
    )
}

fn is_invisible_or_directional(c: char) -> bool {
    matches!(
        c,
        '\u{00AD}'
            | '\u{061C}'
            | '\u{115F}'..='\u{1160}'
            | '\u{200B}'..='\u{200F}'
            | '\u{202A}'..='\u{202E}'
            | '\u{2060}'..='\u{2069}'
            | '\u{2800}'
            | '\u{3164}'
            | '\u{FEFF}'
            | '\u{FFA0}'
    )
}

fn invalid(what: &str, why: &str) -> ClientError {
    ClientError::Pairing(format!("{what} invalide : {why}"))
}

fn last_value<'a>(query: &'a str, key: &str) -> Option<&'a str> {
    query.split('&').filter_map(|pair| pair.split_once('=')).rfind(|(k, _)| *k == key).map(|p| p.1)
}

fn server_and_code(query: &str, what: &str) -> Result<(String, String), ClientError> {
    let value = |key, missing| {
        let raw = last_value(query, key).ok_or_else(|| invalid(what, missing))?;
        unescape(raw).ok_or_else(|| invalid(what, "encodage"))
    };
    let server_url = value("s", "relais")?;
    if server_url.is_empty() {
        return Err(invalid(what, "relais"));
    }
    Ok((server_url, value("c", "code")?))
}

fn escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'.' | b'_' | b'~' | b':' | b'/') {
            out.push(char::from(b));
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

fn unescape(s: &str) -> Option<String> {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = s.get(i + 1..i + 3)?;
            if !hex.bytes().all(|b| b.is_ascii_hexdigit()) {
                return None;
            }
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

pub fn classify(text: &str) -> Content {
    let trimmed = text.trim();
    let is_link = (trimmed.starts_with("https://") || trimmed.starts_with("http://"))
        && !trimmed.contains(char::is_whitespace);
    if is_link { Content::link(trimmed) } else { Content::text(text) }
}

#[cfg(test)]
mod tests {
    use super::*;
    use ot_crypto::PairingSecret;
    use ot_proto::ContentKind;

    fn code() -> String {
        PairingCode { token: [1; 10], secret: PairingSecret::from_bytes([2; 16]) }
            .encode()
            .to_string()
    }

    #[test]
    fn pair_uri_roundtrip() {
        let uri = PairUri { server_url: "wss://relais.exemple.ts.net:7878".into(), code: code() };
        let text = uri.encode();
        assert_eq!(text, format!("oldtown://pair?s=wss://relais.exemple.ts.net:7878&c={}", code()));
        assert_eq!(PairUri::parse(&text).unwrap(), uri);
        let odd = PairUri { server_url: "wss://r/a?b=c&d#e f".into(), code: code() };
        assert_eq!(PairUri::parse(&odd.encode()).unwrap(), odd);
        assert!(!format!("{uri:?}").contains("ot1-"));
    }

    #[test]
    fn pair_uri_rejects_garbage() {
        for bad in [
            "".to_owned(),
            "https://exemple.org".to_owned(),
            format!("oldtown://pair?c={}", code()),
            "oldtown://pair?s=wss://r&c=ot1-court".to_owned(),
            format!("oldtown://pair?s=%ZZ&c={}", code()),
            format!("oldtown://sponsor?s=wss://r&c={}", code()),
        ] {
            assert!(PairUri::parse(&bad).is_err(), "{bad}");
        }
        let extra = format!("oldtown://pair?s=wss://r&c={}&x=1", code());
        assert!(PairUri::parse(&extra).is_ok(), "paramètre futur toléré");
    }

    fn invite_code() -> String {
        InviteCode { token: [1; 10], secret: PairingSecret::from_bytes([2; 16]), anchor: [3; 16] }
            .encode()
            .to_string()
    }

    fn invitation() -> InviteUri {
        InviteUri {
            server_url: "wss://relais.exemple.net".into(),
            code: invite_code(),
            host: Some("Alice".into()),
            guest: Some("Bob".into()),
        }
    }

    #[test]
    fn invite_links_match_the_cases_shared_with_the_page() {
        #[derive(serde::Deserialize)]
        struct Cases {
            cases: Vec<Case>,
        }
        #[derive(serde::Deserialize)]
        struct Case {
            name: String,
            text: String,
            expect: Option<Expect>,
        }
        #[derive(Debug, PartialEq, serde::Deserialize)]
        struct Expect {
            server: String,
            code: String,
            host: Option<String>,
            guest: Option<String>,
        }
        let shared = include_str!("../../../apps/shared/invite-links.json");
        let shared: Cases = serde_json::from_str(shared).unwrap();
        assert!(shared.cases.len() > 20);
        for case in shared.cases {
            let found = InviteUri::find(&case.text).ok().flatten().map(|u| Expect {
                server: u.server_url,
                code: u.code,
                host: u.host,
                guest: u.guest,
            });
            assert_eq!(found, case.expect, "{}", case.name);
        }
    }

    #[test]
    fn known_networks_match_the_list_shared_with_the_page() {
        #[derive(serde::Deserialize)]
        struct Shared {
            anchors: Vec<String>,
        }
        let shared = include_str!("../../../apps/shared/known-networks.json");
        let shared: Shared = serde_json::from_str(shared).unwrap();
        let known: Vec<String> = KNOWN_NETWORKS
            .iter()
            .map(|anchor| anchor.iter().map(|b| format!("{b:02x}")).collect())
            .collect();
        assert_eq!(known, shared.anchors);
    }

    #[test]
    fn an_invitation_of_another_network_is_not_known() {
        let invite = |anchor| InviteCode {
            token: [1; 10],
            secret: PairingSecret::from_bytes([2; 16]),
            anchor,
        };
        for anchor in KNOWN_NETWORKS {
            assert!(is_known_network(&invite(*anchor)));
            let mut near = *anchor;
            near[15] ^= 1;
            assert!(!is_known_network(&invite(near)));
        }
        assert!(!is_listed(&[[1; 16]], &[3; 16]));
        assert!(is_listed(&[], &[3; 16]), "liste vide : tout réseau");
    }

    #[test]
    fn both_forms_of_an_invitation_roundtrip() {
        let uri = invitation();
        let query = format!("s=wss://relais.exemple.net&c={}&h=Alice&g=Bob", invite_code());
        assert_eq!(uri.encode(), format!("oldtown://invite?{query}"));
        assert_eq!(uri.link(), format!("{INVITE_PAGE}#{query}"));
        let named = |host: Option<&str>, guest: Option<&str>| InviteUri {
            server_url: "wss://r/a?b=c&d#e f".into(),
            host: host.map(Into::into),
            guest: guest.map(Into::into),
            ..invitation()
        };
        for uri in [
            uri,
            named(None, None),
            named(Some("Zoé d'Aït+Ben & fils"), None),
            named(None, Some("100 % <b>Bob #1 = 「ボブ」")),
        ] {
            assert_eq!(InviteUri::parse(&uri.encode()).unwrap(), uri);
            assert_eq!(InviteUri::parse(&uri.link()).unwrap(), uri);
            let message = format!("Touche ce lien : « {} ». À bientôt !", uri.link());
            assert_eq!(InviteUri::find(&message).unwrap(), Some(uri));
        }
        assert!(!format!("{:?}", invitation()).contains("ot2-"));
    }

    #[test]
    fn a_hostile_name_is_dropped_and_the_link_stays_valid() {
        let too_long = "a".repeat(65);
        let hidden = "\u{AD}\u{61C}\u{200B}\u{200F}\u{202A}\u{202E}\u{2060}\u{2069}\u{FEFF}";
        let mut names = vec![String::new(), " Alice".into(), "Ali\nce".into(), too_long];
        names.extend(hidden.chars().map(|c| format!("Ali{c}ce")));
        for name in names {
            let uri = InviteUri { host: Some(name.clone()), ..invitation() };
            let read = InviteUri::parse(&uri.link()).unwrap();
            assert_eq!((read.host, read.guest.as_deref()), (None, Some("Bob")), "{name:?}");
        }
        for raw in ["%", "%4", "%ZZ", "%+4", "%FF", "%é"] {
            let link = format!("{INVITE_PAGE}#s=wss://r&c={}&h={raw}", invite_code());
            assert_eq!(InviteUri::parse(&link).unwrap().host, None, "{raw}");
        }
    }

    #[test]
    fn a_malformed_invitation_is_told_from_a_text_without_one() {
        for none in ["", "bonjour", "https://exemple.org", INVITE_PAGE, "voir https://x.fr/i/#top"]
        {
            assert_eq!(InviteUri::find(none).unwrap(), None, "{none}");
        }
        for bad in ["c=ot2-court", "s=wss://r&c=ot2-court", &format!("c={}", invite_code())] {
            assert!(
                InviteUri::find(&format!("lien : {INVITE_PAGE}#{bad} merci")).is_err(),
                "{bad}"
            );
            assert!(InviteUri::find(&format!("lien : {INVITE_URI_PREFIX}{bad}")).is_err(), "{bad}");
        }
        let second = format!("{INVITE_PAGE}#c=ot2-court {}", invitation().link());
        assert_eq!(InviteUri::find(&second).unwrap(), Some(invitation()));
    }

    #[test]
    fn a_message_is_only_read_up_to_its_bound() {
        let near = format!("{} {}", "é".repeat(MAX_MESSAGE / 4), invitation().link());
        assert_eq!(InviteUri::find(&near).unwrap(), Some(invitation()));
        let far = format!("{} {}", "é".repeat(MAX_MESSAGE), invitation().link());
        assert_eq!(InviteUri::find(&far).unwrap(), None);
    }

    #[test]
    fn links_are_detected() {
        assert_eq!(classify("https://example.org/a?b").kind, ContentKind::Link);
        assert_eq!(classify(" http://x.fr "), Content::link("http://x.fr"));
        assert_eq!(classify("voir https://x.fr").kind, ContentKind::Text);
        assert_eq!(classify("bonjour").kind, ContentKind::Text);
        assert_eq!(classify("  garde les espaces  ").body, "  garde les espaces  ");
    }
}
