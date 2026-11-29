use ot_proto::ErrorCode;
use ot_proto::http::HttpErrorCode;
use serde::{Deserialize, Serialize};

use crate::ClientError;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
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

impl ErrorKind {
    pub const ALL: [ErrorKind; 26] = [
        Self::Offline,
        Self::DeviceRevoked,
        Self::UserRevoked,
        Self::NotPaired,
        Self::UnknownPerson,
        Self::RecipientOutdated,
        Self::NotLinked,
        Self::Quota,
        Self::TooLarge,
        Self::CodeExpired,
        Self::NameTaken,
        Self::BadCode,
        Self::AlreadyMember,
        Self::Busy,
        Self::FileExpired,
        Self::Interrupted,
        Self::FileCorrupt,
        Self::FileUnreadable,
        Self::SaveFailed,
        Self::Storage,
        Self::InviteFailed,
        Self::PairingFailed,
        Self::DirectoryAlert,
        Self::UpdateRequired,
        Self::BadUrl,
        Self::Internal,
    ];

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Offline => "offline",
            Self::DeviceRevoked => "device_revoked",
            Self::UserRevoked => "user_revoked",
            Self::NotPaired => "not_paired",
            Self::UnknownPerson => "unknown_person",
            Self::RecipientOutdated => "recipient_outdated",
            Self::NotLinked => "not_linked",
            Self::Quota => "quota",
            Self::TooLarge => "too_large",
            Self::CodeExpired => "code_expired",
            Self::NameTaken => "name_taken",
            Self::BadCode => "bad_code",
            Self::AlreadyMember => "already_member",
            Self::Busy => "busy",
            Self::FileExpired => "file_expired",
            Self::Interrupted => "interrupted",
            Self::FileCorrupt => "file_corrupt",
            Self::FileUnreadable => "file_unreadable",
            Self::SaveFailed => "save_failed",
            Self::Storage => "storage",
            Self::InviteFailed => "invite_failed",
            Self::PairingFailed => "pairing_failed",
            Self::DirectoryAlert => "directory_alert",
            Self::UpdateRequired => "update_required",
            Self::BadUrl => "bad_url",
            Self::Internal => "internal",
        }
    }

    pub fn from_code(code: ErrorCode) -> Self {
        match code {
            ErrorCode::AuthFailed | ErrorCode::DeviceRevoked => Self::DeviceRevoked,
            ErrorCode::UserRevoked => Self::UserRevoked,
            ErrorCode::AuthTimeout => Self::Offline,
            ErrorCode::PairingInvalid | ErrorCode::PairingExpired => Self::CodeExpired,
            ErrorCode::NameTaken => Self::NameTaken,
            ErrorCode::NotAllowed => Self::NotLinked,
            ErrorCode::QuotaExceeded => Self::Quota,
            ErrorCode::EnvelopeTooLarge => Self::TooLarge,
            ErrorCode::UnknownRecipient => Self::UnknownPerson,
            ErrorCode::Conflict => Self::Busy,
            ErrorCode::UnsupportedVersion | ErrorCode::UnknownType => Self::UpdateRequired,
            ErrorCode::BadFrame
            | ErrorCode::UnexpectedFrame
            | ErrorCode::SenderMismatch
            | ErrorCode::MsgIdConflict
            | ErrorCode::Internal
            | ErrorCode::Forbidden
            | ErrorCode::Unknown => Self::Internal,
        }
    }
}

impl ErrorKind {
    pub fn from_http(code: HttpErrorCode) -> Self {
        match code {
            HttpErrorCode::Unauthorized => Self::DeviceRevoked,
            HttpErrorCode::NotAllowed => Self::NotLinked,
            HttpErrorCode::NotFound => Self::FileExpired,
            HttpErrorCode::TooLarge => Self::TooLarge,
            HttpErrorCode::QuotaExceeded => Self::Quota,
            HttpErrorCode::Busy => Self::Busy,
            HttpErrorCode::BadRequest
            | HttpErrorCode::Forbidden
            | HttpErrorCode::Incomplete
            | HttpErrorCode::Internal
            | HttpErrorCode::Unknown => Self::Internal,
        }
    }
}

impl std::fmt::Display for ErrorKind {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.as_str())
    }
}

impl ClientError {
    pub fn kind(&self) -> ErrorKind {
        match self {
            Self::Rejected { code, .. } => ErrorKind::from_code(*code),
            Self::Closed | Self::Connection(_) => ErrorKind::Offline,
            Self::NoGroup => ErrorKind::NotPaired,
            Self::NoRecipient(_) => ErrorKind::UnknownPerson,
            Self::Outdated(_) => ErrorKind::RecipientOutdated,
            Self::TooLarge(_) => ErrorKind::TooLarge,
            Self::Pairing(_) => ErrorKind::BadCode,
            Self::AlreadyMember(_) => ErrorKind::AlreadyMember,
            Self::Busy(_) => ErrorKind::Busy,
            Self::Expired => ErrorKind::FileExpired,
            Self::Transfer(_) => ErrorKind::Interrupted,
            Self::Corrupt(_) => ErrorKind::FileCorrupt,
            Self::Unreadable(_) => ErrorKind::FileUnreadable,
            Self::NotSaved(_) => ErrorKind::SaveFailed,
            Self::HttpRefused { code, .. } => ErrorKind::from_http(*code),
            Self::NotMember(_) | Self::Crypto(_) | Self::Invalid(_) => ErrorKind::Internal,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_kind_has_its_serde_name() {
        for kind in ErrorKind::ALL {
            let json = serde_json::to_string(&kind).expect("une sorte se sérialise");
            assert_eq!(json, format!("\"{}\"", kind.as_str()));
            assert_eq!(serde_json::from_str::<ErrorKind>(&json).ok(), Some(kind));
        }
    }

    #[test]
    fn relay_codes_that_only_text_told_apart_now_have_their_kind() {
        assert_eq!(ErrorKind::from_code(ErrorCode::DeviceRevoked), ErrorKind::DeviceRevoked);
        assert_eq!(ErrorKind::from_code(ErrorCode::UserRevoked), ErrorKind::UserRevoked);
        assert_eq!(ErrorKind::from_code(ErrorCode::AuthTimeout), ErrorKind::Offline);
        assert_eq!(ErrorKind::from_code(ErrorCode::PairingExpired), ErrorKind::CodeExpired);
    }

    #[test]
    fn an_old_relay_still_gives_the_likely_kind() {
        assert_eq!(ErrorKind::from_code(ErrorCode::AuthFailed), ErrorKind::DeviceRevoked);
        assert_eq!(ErrorKind::from_code(ErrorCode::PairingInvalid), ErrorKind::CodeExpired);
        assert_eq!(ErrorKind::from_code(ErrorCode::Unknown), ErrorKind::Internal);
    }

    #[test]
    fn refusals_of_a_send_have_the_kind_shown_to_the_sender() {
        let rejected = |code| ClientError::Rejected { code, message: String::new() };
        assert_eq!(rejected(ErrorCode::NotAllowed).kind(), ErrorKind::NotLinked);
        assert_eq!(rejected(ErrorCode::QuotaExceeded).kind(), ErrorKind::Quota);
        assert_eq!(rejected(ErrorCode::EnvelopeTooLarge).kind(), ErrorKind::TooLarge);
        assert_eq!(rejected(ErrorCode::NameTaken).kind(), ErrorKind::NameTaken);
        assert_eq!(rejected(ErrorCode::Conflict).kind(), ErrorKind::Busy);
        assert_eq!(rejected(ErrorCode::UnsupportedVersion).kind(), ErrorKind::UpdateRequired);
    }

    #[test]
    fn client_errors_keep_their_text_and_gain_a_kind() {
        let cases = [
            (ClientError::Connection("délai dépassé".into()), ErrorKind::Offline),
            (ClientError::Closed, ErrorKind::Offline),
            (ClientError::NoGroup, ErrorKind::NotPaired),
            (ClientError::NoRecipient("x".into()), ErrorKind::UnknownPerson),
            (ClientError::Outdated("x".into()), ErrorKind::RecipientOutdated),
            (ClientError::TooLarge("x".into()), ErrorKind::TooLarge),
            (ClientError::Pairing("x".into()), ErrorKind::BadCode),
            (ClientError::AlreadyMember("x".into()), ErrorKind::AlreadyMember),
            (ClientError::Busy("x".into()), ErrorKind::Busy),
            (ClientError::Expired, ErrorKind::FileExpired),
            (ClientError::Transfer("x".into()), ErrorKind::Interrupted),
            (ClientError::Corrupt("x".into()), ErrorKind::FileCorrupt),
            (ClientError::Unreadable("x".into()), ErrorKind::FileUnreadable),
            (ClientError::NotSaved("x".into()), ErrorKind::SaveFailed),
            (ClientError::Crypto("x".into()), ErrorKind::Internal),
            (ClientError::Invalid("x".into()), ErrorKind::Internal),
        ];
        for (err, kind) in cases {
            assert_eq!(err.kind(), kind, "{err}");
        }
        let quota = ClientError::HttpRefused {
            code: HttpErrorCode::QuotaExceeded,
            message: "quota atteint".into(),
        };
        assert_eq!(quota.kind(), ErrorKind::Quota);
        assert_eq!(quota.to_string(), "transfert : refusé par le relais : quota atteint");
        assert_eq!(
            ClientError::Corrupt("morceau 3 altéré".into()).to_string(),
            "transfert : morceau 3 altéré"
        );
    }
}
