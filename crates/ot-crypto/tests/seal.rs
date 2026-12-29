use ot_crypto::{
    Body, CryptoError, ExchangeKeyPair, GroupKey, Header, OpenKey, PairingSecret, SealKey,
    SigningKey, open, seal,
};
use ot_proto::{Content, DeviceId, Encoding, Envelope, Payload, Ulid};
use time::Duration;

fn envelope() -> Envelope {
    let mut env = Envelope::new_plain(
        DeviceId::generate(),
        vec![DeviceId::generate(), DeviceId::generate()],
        &Content::text("x"),
    );
    env.payload = Payload { enc: Encoding::Xchacha20poly1305, data: Vec::new() };
    env
}

fn body() -> Body {
    Body::Text { body: "bonjour".into() }
}

fn invite() -> Body {
    Body::InviteWelcome {
        cert: ot_proto::SignedBlob { data: b"{}".to_vec(), sig: [1; 64] },
        admin_head: ot_crypto::directory::LogHead { seq: 2, hash: [3; 32] },
    }
}

type SealFn = Box<dyn Fn(&Envelope, &SigningKey) -> Payload>;
type OpenFn = Box<dyn Fn(&Envelope) -> Result<ot_crypto::Opened, CryptoError>>;
type Tamper = Box<dyn Fn(&mut Envelope)>;

struct Case {
    seal: SealFn,
    open: OpenFn,
    open_wrong: OpenFn,
}

fn cases() -> Vec<(&'static str, Case)> {
    let group = GroupKey::generate();
    let other_group = GroupKey::generate();
    let secret = PairingSecret::generate();
    let other_secret = PairingSecret::generate();
    let recipient = ExchangeKeyPair::generate();
    let other_recipient = ExchangeKeyPair::generate();
    let recipient_pub = recipient.public_key();
    let qr_recipient = ExchangeKeyPair::generate();
    let qr_pub = qr_recipient.public_key();
    let qr_secret = PairingSecret::generate();
    let invite_secret = PairingSecret::generate();
    vec![
        (
            "groupe",
            Case {
                seal: Box::new({
                    let k = group.clone();
                    move |env, sk| {
                        seal(env, SealKey::Group { epoch: 3, key: &k }, sk, &body()).unwrap()
                    }
                }),
                open: Box::new({
                    let k = group.clone();
                    move |env| open(env, OpenKey::Group(&k))
                }),
                open_wrong: Box::new(move |env| open(env, OpenKey::Group(&other_group))),
            },
        ),
        (
            "appairage",
            Case {
                seal: Box::new({
                    let s = secret.clone();
                    move |env, sk| {
                        seal(env, SealKey::Pairing { token_id: [9; 8], secret: &s }, sk, &body())
                            .unwrap()
                    }
                }),
                open: Box::new({
                    let s = secret.clone();
                    move |env| open(env, OpenKey::Pairing(&s))
                }),
                open_wrong: Box::new(move |env| open(env, OpenKey::Pairing(&other_secret))),
            },
        ),
        (
            "appareil",
            Case {
                seal: Box::new(move |env, sk| {
                    seal(env, SealKey::Device { recipient: recipient_pub }, sk, &body()).unwrap()
                }),
                open: Box::new(move |env| open(env, OpenKey::Device(&recipient))),
                open_wrong: Box::new(move |env| open(env, OpenKey::Device(&other_recipient))),
            },
        ),
        (
            "qr inversé",
            Case {
                seal: Box::new({
                    let s = qr_secret.clone();
                    move |env, sk| {
                        let key = SealKey::PairQr { recipient: qr_pub, secret: &s };
                        seal(env, key, sk, &body()).unwrap()
                    }
                }),
                open: Box::new({
                    let (k, s) = (qr_recipient.clone(), qr_secret.clone());
                    move |env| open(env, OpenKey::PairQr(&k, &s))
                }),
                open_wrong: Box::new(move |env| {
                    open(env, OpenKey::PairQr(&qr_recipient, &PairingSecret::generate()))
                }),
            },
        ),
        (
            "invitation",
            Case {
                seal: Box::new({
                    let s = invite_secret.clone();
                    move |env, sk| {
                        seal(env, SealKey::Invite { token_id: [9; 8], secret: &s }, sk, &invite())
                            .unwrap()
                    }
                }),
                open: Box::new({
                    let s = invite_secret.clone();
                    move |env| open(env, OpenKey::Invite(&s))
                }),
                open_wrong: Box::new(move |env| {
                    open(env, OpenKey::Invite(&PairingSecret::generate()))
                }),
            },
        ),
    ]
}

fn signer() -> SigningKey {
    SigningKey::from_bytes(&[42; 32])
}

#[test]
fn roundtrip_and_signature() {
    let sk = signer();
    for (name, case) in cases() {
        let mut env = envelope();
        env.payload = (case.seal)(&env, &sk);
        let opened = (case.open)(&env).unwrap_or_else(|e| panic!("{name} : {e}"));
        let expected = if name == "invitation" { invite() } else { body() };
        assert_eq!(opened.body().unwrap(), expected, "{name}");
        opened.verify(&sk.verifying_key().to_bytes()).unwrap();
        let other = SigningKey::from_bytes(&[43; 32]).verifying_key().to_bytes();
        assert_eq!(opened.verify(&other), Err(CryptoError::BadSignature), "{name}");
        assert!(Header::parse(&env.payload).is_ok());
    }
}

#[test]
fn every_tampering_is_rejected() {
    let sk = signer();
    for (name, case) in cases() {
        let mut env = envelope();
        env.payload = (case.seal)(&env, &sk);
        let header_len = match Header::parse(&env.payload).unwrap() {
            Header::Group { .. } => 5,
            Header::Pairing { .. } => 9,
            Header::Device { .. } | Header::PairQr { .. } => 33,
            Header::Multi { recipients, .. } => 34 + recipients.len() * 64,
        };
        let tampered: Vec<(&str, Tamper)> = vec![
            ("en-tête", Box::new(|e: &mut Envelope| e.payload.data[1] ^= 1)),
            ("nonce", Box::new(move |e: &mut Envelope| e.payload.data[header_len] ^= 1)),
            ("chiffré", Box::new(|e: &mut Envelope| *e.payload.data.last_mut().unwrap() ^= 1)),
            ("msg_id", Box::new(|e: &mut Envelope| e.msg_id = Ulid::generate())),
            ("from", Box::new(|e: &mut Envelope| e.from = DeviceId::generate())),
            ("to", Box::new(|e: &mut Envelope| e.to.reverse())),
            ("to vide", Box::new(|e: &mut Envelope| e.to.clear())),
            ("created_at", Box::new(|e: &mut Envelope| e.created_at += Duration::SECOND)),
        ];
        for (what, tamper) in tampered {
            let mut bad = env.clone();
            tamper(&mut bad);
            assert!((case.open)(&bad).is_err(), "{name} : altération de {what} acceptée");
        }
        assert_eq!((case.open_wrong)(&env).err(), Some(CryptoError::Decrypt), "{name}");
    }
}

#[test]
fn plaintext_and_garbage_are_refused() {
    let key = GroupKey::generate();
    let mut env = envelope();
    env.payload = Payload::plain(&Content::text("en clair"));
    assert_eq!(open(&env, OpenKey::Group(&key)).err(), Some(CryptoError::Plaintext));
    assert_eq!(Header::parse(&env.payload), Err(CryptoError::Plaintext));

    for data in [vec![], vec![1, 0, 0, 0, 1], vec![7; 200], vec![1; 40]] {
        env.payload = Payload { enc: Encoding::Xchacha20poly1305, data };
        assert!(open(&env, OpenKey::Group(&key)).is_err());
    }
}

#[test]
fn key_of_another_scheme_is_refused() {
    let sk = signer();
    let key = GroupKey::generate();
    let mut env = envelope();
    env.payload = seal(&env, SealKey::Group { epoch: 1, key: &key }, &sk, &body()).unwrap();
    let secret = PairingSecret::generate();
    assert_eq!(open(&env, OpenKey::Pairing(&secret)).err(), Some(CryptoError::Decrypt));
}

#[test]
fn invitation_and_pairing_keys_are_separate() {
    let sk = signer();
    let s = PairingSecret::generate();
    let mut env = envelope();
    env.payload =
        seal(&env, SealKey::Invite { token_id: [1; 8], secret: &s }, &sk, &invite()).unwrap();
    assert_eq!(open(&env, OpenKey::Pairing(&s)).err(), Some(CryptoError::Decrypt));
    assert!(open(&env, OpenKey::Invite(&s)).is_ok());

    let pair_request =
        Body::PairRequest { name: "x".into(), sign_key: [1; 32], exchange_key: [2; 32] };
    let key = SealKey::Invite { token_id: [1; 8], secret: &s };
    assert!(matches!(seal(&env, key, &sk, &pair_request), Err(CryptoError::Malformed(_))));
    assert!(matches!(seal(&env, key, &sk, &body()), Err(CryptoError::Malformed(_))));
    let key = SealKey::Pairing { token_id: [1; 8], secret: &s };
    assert!(matches!(seal(&env, key, &sk, &invite()), Err(CryptoError::Malformed(_))));
    let key = SealKey::Group { epoch: 1, key: &GroupKey::generate() };
    assert!(matches!(seal(&env, key, &sk, &invite()), Err(CryptoError::Malformed(_))));
}

#[test]
fn read_is_only_sealed_under_the_group_key() {
    let sk = signer();
    let env = envelope();
    let read = Body::Read { user: "usr_01J9Z4B1C2D3E4F5G6H7J8K9M0".parse().unwrap(), until: 1 };
    let s = PairingSecret::generate();
    let x = ExchangeKeyPair::generate().public_key();
    for key in [
        SealKey::Pairing { token_id: [1; 8], secret: &s },
        SealKey::Invite { token_id: [1; 8], secret: &s },
        SealKey::Device { recipient: x },
        SealKey::PairQr { recipient: x, secret: &s },
    ] {
        assert!(matches!(seal(&env, key, &sk, &read), Err(CryptoError::Malformed(_))), "{key:?}");
    }
    let key = SealKey::Group { epoch: 1, key: &GroupKey::generate() };
    assert!(seal(&env, key, &sk, &read).is_ok());
}

#[test]
fn post_profile_and_delete_are_only_sealed_between_my_devices_or_people() {
    let sk = signer();
    let env = envelope();
    let post = Body::Post { text: Some("x".into()), files: Vec::new(), reply: None };
    let profile = Body::Profile { photo: None, updated_at: 1 };
    let delete = Body::Delete { messages: vec![env.msg_id] };
    let s = PairingSecret::generate();
    let x = ExchangeKeyPair::generate().public_key();
    for body in [&post, &profile, &delete] {
        for key in [
            SealKey::Pairing { token_id: [1; 8], secret: &s },
            SealKey::Invite { token_id: [1; 8], secret: &s },
            SealKey::Device { recipient: x },
            SealKey::PairQr { recipient: x, secret: &s },
        ] {
            let res = seal(&env, key, &sk, body);
            assert!(matches!(res, Err(CryptoError::Malformed(_))), "{} {key:?}", body.kind());
        }
        let key = SealKey::Group { epoch: 1, key: &GroupKey::generate() };
        assert!(seal(&env, key, &sk, body).is_ok());
    }
}

#[test]
fn update_is_never_sealed_between_my_devices_nor_while_pairing() {
    let sk = signer();
    let env = envelope();
    let update = Body::Update { version: "1.3.0".into(), sha256: [7; 32] };
    let s = PairingSecret::generate();
    let x = ExchangeKeyPair::generate().public_key();
    let group = GroupKey::generate();
    for key in [
        SealKey::Pairing { token_id: [1; 8], secret: &s },
        SealKey::Invite { token_id: [1; 8], secret: &s },
        SealKey::Device { recipient: x },
        SealKey::PairQr { recipient: x, secret: &s },
        SealKey::Group { epoch: 1, key: &group },
    ] {
        assert!(matches!(seal(&env, key, &sk, &update), Err(CryptoError::Malformed(_))), "{key:?}");
    }
}

#[test]
fn low_order_recipient_is_refused() {
    let env = envelope();
    let res = seal(&env, SealKey::Device { recipient: [0; 32] }, &signer(), &body());
    assert_eq!(res.err(), Some(CryptoError::WeakKey));
}

#[test]
fn nonces_are_fresh() {
    let sk = signer();
    let key = GroupKey::generate();
    let env = envelope();
    let a = seal(&env, SealKey::Group { epoch: 1, key: &key }, &sk, &body()).unwrap();
    let b = seal(&env, SealKey::Group { epoch: 1, key: &key }, &sk, &body()).unwrap();
    assert_ne!(a.data, b.data);
}

#[test]
fn pair_qr_needs_both_secret_and_exchange_key() {
    let (recipient, secret) = (ExchangeKeyPair::generate(), PairingSecret::generate());
    let mut env = envelope();
    let key = SealKey::PairQr { recipient: recipient.public_key(), secret: &secret };
    env.payload = seal(&env, key, &signer(), &body()).unwrap();
    assert!(matches!(Header::parse(&env.payload), Ok(Header::PairQr { .. })));
    assert!(open(&env, OpenKey::PairQr(&recipient, &secret)).is_ok());
    let thief = ExchangeKeyPair::generate();
    assert_eq!(open(&env, OpenKey::PairQr(&thief, &secret)).err(), Some(CryptoError::Decrypt));
    assert_eq!(open(&env, OpenKey::Device(&recipient)).err(), Some(CryptoError::Decrypt));
}
