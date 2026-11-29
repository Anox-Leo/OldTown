use ot_core::{ClientError, ErrorKind, GroupError, KeyringError};
use wasm_bindgen::JsValue;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Failure {
    pub kind: ErrorKind,
    pub detail: String,
}

impl Failure {
    pub fn new(kind: ErrorKind, detail: impl std::fmt::Display) -> Self {
        Self { kind, detail: detail.to_string() }
    }

    pub fn internal(detail: impl std::fmt::Display) -> Self {
        Self::new(ErrorKind::Internal, detail)
    }
}

impl std::fmt::Display for Failure {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.detail)
    }
}

impl From<ClientError> for Failure {
    fn from(e: ClientError) -> Self {
        Self::new(e.kind(), e)
    }
}

impl From<KeyringError> for Failure {
    fn from(e: KeyringError) -> Self {
        Self::new(ErrorKind::Storage, e)
    }
}

impl From<String> for Failure {
    fn from(detail: String) -> Self {
        Self { kind: ErrorKind::Internal, detail }
    }
}

impl From<&str> for Failure {
    fn from(detail: &str) -> Self {
        Self::internal(detail)
    }
}

macro_rules! internal_from {
    ($($t:ty),* $(,)?) => {
        $(impl From<$t> for Failure {
            fn from(e: $t) -> Self {
                Self::internal(e)
            }
        })*
    };
}

internal_from!(
    serde_json::Error,
    std::num::TryFromIntError,
    ot_core::crypto::CryptoError,
    ot_proto::DecodeError,
    ot_proto::InvalidBlobId,
    ot_proto::InvalidDeviceId,
    ot_proto::InvalidFeature,
    ot_proto::InvalidUserId,
    qrcode::types::QrError,
    time::error::Parse,
);

impl From<GroupError> for Failure {
    fn from(e: GroupError) -> Self {
        match e {
            GroupError::Keyring(k) => k.into(),
            e @ GroupError::Exists(_) => Self::internal(e),
        }
    }
}

impl From<Failure> for JsValue {
    fn from(f: Failure) -> Self {
        let error = js_sys::Error::new(&f.detail);
        js_sys::Reflect::set(&error, &"kind".into(), &f.kind.as_str().into())
            .expect("un objet Error accepte une propriété");
        error.into()
    }
}
