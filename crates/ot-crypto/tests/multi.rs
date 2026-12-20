use ot_crypto::{
    Body, CryptoError, ExchangeKeyPair, Header, OpenKey, SealKey, SigningKey, open, seal,
};
use ot_proto::{DeviceId, Encoding, Envelope, Payload, Ulid};

struct Dest {
    id: DeviceId,
    key: ExchangeKeyPair,
}

fn dests(n: usize) -> Vec<Dest> {
    (0..n).map(|_| Dest { id: DeviceId::generate(), key: ExchangeKeyPair::generate() }).collect()
}

fn envelope(to: &[Dest]) -> Envelope {
    Envelope {
        msg_id: Ulid::generate(),
        from: DeviceId::generate(),
        to: to.iter().map(|d| d.id.clone()).collect(),
        created_at: time::OffsetDateTime::now_utc().replace_nanosecond(0).unwrap(),
        payload: Payload { enc: Encoding::Xchacha20poly1305, data: Vec::new() },
    }
}

fn table(to: &[Dest]) -> Vec<(DeviceId, [u8; 32])> {
    to.iter().map(|d| (d.id.clone(), d.key.public_key())).collect()
}

fn signer() -> SigningKey {
    SigningKey::from_bytes(&[42; 32])
}

fn body() -> Body {
    Body::Text { body: "bonjour".into() }
}

fn sealed(to: &[Dest]) -> Envelope {
    let mut env = envelope(to);
    env.payload =
        seal(&env, SealKey::Multi { recipients: &table(to) }, &signer(), &body()).unwrap();
    env
}

fn open_as(env: &Envelope, d: &Dest) -> Result<Body, CryptoError> {
    let opened = open(env, OpenKey::Multi { me: &d.id, key: &d.key })?;
    opened.verify(&signer().verifying_key().to_bytes())?;
    opened.body()
}

#[test]
fn every_recipient_opens_the_same_message() {
    let to = dests(3);
    let env = sealed(&to);
    for d in &to {
        assert_eq!(open_as(&env, d).unwrap(), body());
    }
    let Header::Multi { recipients, .. } = Header::parse(&env.payload).unwrap() else {
        panic!("en-tête 0x05 attendu")
    };
    assert_eq!(recipients.len(), 3);
    assert_eq!(Header::parse(&env.payload).unwrap().recipients(), env.to);
    let one = sealed(&dests(1));
    assert_eq!(env.payload.data.len() - one.payload.data.len(), 2 * 64);
}

#[test]
fn an_absent_recipient_cannot_open() {
    let to = dests(2);
    let env = sealed(&to);
    let stranger = &dests(1)[0];
    assert_eq!(open_as(&env, stranger), Err(CryptoError::Decrypt));
    let thief = Dest { id: to[0].id.clone(), key: ExchangeKeyPair::generate() };
    assert_eq!(open_as(&env, &thief), Err(CryptoError::Decrypt));
    let opened = open(&env, OpenKey::Multi { me: &to[0].id, key: &to[0].key }).unwrap();
    let other = SigningKey::from_bytes(&[7; 32]).verifying_key().to_bytes();
    assert_eq!(opened.verify(&other), Err(CryptoError::BadSignature));
}

#[test]
fn an_altered_table_or_recipient_list_is_refused() {
    let to = dests(3);
    let env = sealed(&to);

    let mut bad = env.clone();
    bad.payload.data[34 + 16] ^= 1;
    for d in &to {
        assert!(open_as(&bad, d).is_err());
    }

    let mut reordered = env.clone();
    reordered.to.swap(0, 1);
    for d in &to {
        assert!(matches!(open_as(&reordered, d), Err(CryptoError::Malformed(_))));
    }
    let mut shorter = env.clone();
    shorter.to.pop();
    assert!(matches!(open_as(&shorter, &to[0]), Err(CryptoError::Malformed(_))));

    let mut stripped = env.clone();
    let mut data = stripped.payload.data[..33].to_vec();
    data.push(2);
    data.extend_from_slice(&env.payload.data[34..34 + 2 * 64]);
    data.extend_from_slice(&env.payload.data[34 + 3 * 64..]);
    stripped.payload.data = data;
    stripped.to.pop();
    for d in &to[..2] {
        assert_eq!(open_as(&stripped, d), Err(CryptoError::Decrypt));
    }

    let mut dup = env.clone();
    let mut data = dup.payload.data[..33].to_vec();
    data.push(4);
    data.extend_from_slice(&env.payload.data[34..34 + 3 * 64]);
    data.extend_from_slice(&env.payload.data[34..34 + 64]);
    data.extend_from_slice(&env.payload.data[34 + 3 * 64..]);
    dup.payload.data = data;
    dup.to.push(to[0].id.clone());
    assert!(matches!(Header::parse(&dup.payload), Err(CryptoError::Malformed(_))));
}

#[test]
fn limits_and_shape() {
    let sk = signer();
    let many = dests(33);
    let env = envelope(&many);
    let res = seal(&env, SealKey::Multi { recipients: &table(&many) }, &sk, &body());
    assert!(matches!(res, Err(CryptoError::Malformed(_))));
    let env = sealed(&dests(32));
    assert!(Header::parse(&env.payload).is_ok());
    for n in [0u8, 33] {
        let mut bad = env.clone();
        bad.payload.data[33] = n;
        assert!(matches!(Header::parse(&bad.payload), Err(CryptoError::Malformed(_))));
    }
    let to = dests(2);
    let twice = vec![table(&to)[0].clone(), table(&to)[0].clone()];
    let mut env = envelope(&to);
    env.to = vec![to[0].id.clone(), to[0].id.clone()];
    let res = seal(&env, SealKey::Multi { recipients: &twice }, &sk, &body());
    assert!(matches!(res, Err(CryptoError::Malformed(_))));
    let env = envelope(&to);
    let res = seal(&env, SealKey::Multi { recipients: &table(&to)[..1] }, &sk, &body());
    assert!(matches!(res, Err(CryptoError::Malformed(_))));
    let res = seal(&envelope(&[]), SealKey::Multi { recipients: &[] }, &sk, &body());
    assert!(matches!(res, Err(CryptoError::Malformed(_))));
    let weak = vec![(to[0].id.clone(), [0u8; 32])];
    let env = envelope(&to[..1]);
    assert_eq!(
        seal(&env, SealKey::Multi { recipients: &weak }, &sk, &body()).err(),
        Some(CryptoError::WeakKey)
    );
}

#[test]
fn only_person_to_person_bodies_are_admitted() {
    let to = dests(1);
    let env = envelope(&to);
    let roster =
        Body::Roster { roster: ot_crypto::Roster { epoch: 1, version: 1, members: vec![] } };
    let res = seal(&env, SealKey::Multi { recipients: &table(&to) }, &signer(), &roster);
    assert!(matches!(res, Err(CryptoError::Malformed(_))));
    let read = Body::Read { user: "usr_01J9Z4B1C2D3E4F5G6H7J8K9M0".parse().unwrap(), until: 1 };
    let res = seal(&env, SealKey::Multi { recipients: &table(&to) }, &signer(), &read);
    assert!(matches!(res, Err(CryptoError::Malformed(_))), "read entre mes appareils seulement");
    let link = Body::Link { body: "https://example.org/".into() };
    let mut env = envelope(&to);
    env.payload = seal(&env, SealKey::Multi { recipients: &table(&to) }, &signer(), &link).unwrap();
    assert_eq!(open_as(&env, &to[0]).unwrap(), link);
    let update = Body::Update { version: "1.3.0".into(), sha256: [7; 32] };
    let mut env = envelope(&to);
    env.payload =
        seal(&env, SealKey::Multi { recipients: &table(&to) }, &signer(), &update).unwrap();
    assert_eq!(open_as(&env, &to[0]).unwrap(), update);
}

#[test]
fn a_full_profile_photo_fits_with_32_recipients() {
    let to = dests(ot_proto::MAX_RECIPIENTS);
    let mut photo = b"RIFF\0\0\0\0WEBPVP8 ".to_vec();
    photo.resize(ot_crypto::MAX_PROFILE_PHOTO_BYTES, 0xA5);
    let profile = Body::Profile { photo: Some(photo), updated_at: u64::MAX };
    let mut env = envelope(&to);
    env.payload =
        seal(&env, SealKey::Multi { recipients: &table(&to) }, &signer(), &profile).unwrap();
    assert!(env.encoded_len() <= ot_proto::MAX_ENVELOPE_BYTES, "{} octets", env.encoded_len());
    assert_eq!(open_as(&env, &to[31]).unwrap(), profile);
}

#[test]
fn fresh_ephemeral_and_message_key_each_time() {
    let to = dests(2);
    let env = envelope(&to);
    let k = table(&to);
    let a = seal(&env, SealKey::Multi { recipients: &k }, &signer(), &body()).unwrap();
    let b = seal(&env, SealKey::Multi { recipients: &k }, &signer(), &body()).unwrap();
    assert_ne!(a.data[1..33], b.data[1..33], "clé éphémère neuve");
    assert_ne!(a.data[50..98], b.data[50..98], "clé scellée différente");
}

#[test]
fn a_replayed_ephemeral_does_not_reuse_wrapping_keys() {
    let to = dests(2);
    let rand = |k: u8| ot_crypto::Randomness {
        nonce: [k; 24],
        ephemeral: zeroize::Zeroizing::new([3; 32]),
        message_key: zeroize::Zeroizing::new([k; 32]),
    };
    let sealed_with = |k: u8| {
        let mut env = envelope(&to);
        env.payload = ot_crypto::seal_with(
            &env,
            SealKey::Multi { recipients: &table(&to) },
            &signer(),
            &body(),
            rand(k),
        )
        .unwrap();
        env
    };
    let (one, two) = (sealed_with(0x11), sealed_with(0x77));
    let wrap = |env: &Envelope| match Header::parse(&env.payload).unwrap() {
        Header::Multi { recipients, .. } => recipients[0].1,
        _ => panic!("0x05 attendu"),
    };
    let guess: Vec<u8> = (0..32).map(|i| 0x11 ^ wrap(&one)[i] ^ wrap(&two)[i]).collect();
    assert_ne!(guess, vec![0x77; 32]);
    assert_eq!(open_as(&two, &to[0]).unwrap(), body());
}

#[test]
fn the_message_key_commitment_is_bound_to_the_header() {
    let to = dests(2);
    let env = sealed(&to);
    let Header::Multi { commitment, .. } = Header::parse(&env.payload).unwrap() else {
        panic!("0x05 attendu")
    };
    let at = 34 + 2 * 64;
    assert_eq!(env.payload.data[at..at + 32], commitment);
    let mut bad = env.clone();
    bad.payload.data[at] ^= 1;
    for d in &to {
        assert_eq!(open_as(&bad, d), Err(CryptoError::Decrypt));
    }
    let mut short = env.clone();
    short.payload.data.truncate(at + 16);
    assert!(matches!(Header::parse(&short.payload), Err(CryptoError::Malformed(_))));
}
