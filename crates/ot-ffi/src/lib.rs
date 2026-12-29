use std::future::Future;
use std::sync::LazyLock;

use tokio::runtime::Runtime;

mod client;
mod files;
mod local;
mod types;

pub use client::OtClient;
pub use files::{FileItem, FileSink, FileSource, PostAttachment, TransferListener};
pub use local::{
    clear_history, device_state, forget_device, group_snapshot, history, is_pending_invite, join,
    join_invite, mark_opened, opened, pending_invite, profile_photos, set_file_uri, set_server_url,
    update_state,
};
pub use types::*;

uniffi::setup_scaffolding!();

static RUNTIME: LazyLock<Runtime> = LazyLock::new(|| {
    tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .thread_name("ot-core")
        .enable_all()
        .build()
        .expect("runtime tokio du cœur")
});

async fn on_runtime<T, F>(fut: F) -> Result<T, OtError>
where
    T: Send + 'static,
    F: Future<Output = Result<T, OtError>> + Send + 'static,
{
    RUNTIME
        .spawn(fut)
        .await
        .map_err(|e| OtError::Internal { message: format!("tâche interrompue : {e}") })?
}

#[uniffi::export(with_foreign)]
pub trait SecretStore: Send + Sync {
    fn get(&self, name: String) -> Result<Option<Vec<u8>>, StoreError>;
    fn put(&self, name: String, value: Vec<u8>) -> Result<(), StoreError>;
    fn delete(&self, name: String) -> Result<(), StoreError>;
}

#[uniffi::export]
pub fn core_version() -> String {
    env!("CARGO_PKG_VERSION").to_owned()
}

#[uniffi::export]
pub fn classify_qr(text: String) -> QrKind {
    match classify_any_network(&text) {
        QrKind::Invite { code, .. } if !in_known_network(&code) => {
            QrKind::Invalid { reason: "invitation d'un autre réseau".into() }
        }
        kind => kind,
    }
}

pub(crate) fn in_known_network(code: &str) -> bool {
    ot_core::crypto::InviteCode::parse(code).is_ok_and(|code| ot_core::is_known_network(&code))
}

fn classify_any_network(text: &str) -> QrKind {
    if let Ok(uri) = ot_core::PairUri::parse(text) {
        return QrKind::Join { server_url: uri.server_url, code: uri.code };
    }
    match ot_core::InviteUri::find(text) {
        Ok(Some(uri)) => {
            return QrKind::Invite {
                server_url: uri.server_url,
                code: uri.code,
                host: uri.host,
                guest: uri.guest,
            };
        }
        Ok(None) => {}
        Err(e) => return QrKind::Invalid { reason: e.to_string() },
    }
    match ot_core::PairingOffer::parse(text) {
        Ok(offer) => QrKind::Sponsor { name: offer.name, device_id: offer.device_id.to_string() },
        Err(e) if text.trim().starts_with(ot_core::OFFER_PREFIX) => {
            QrKind::Invalid { reason: e.to_string() }
        }
        Err(_) if text.trim().starts_with(ot_core::PAIR_URI_PREFIX) => {
            QrKind::Invalid { reason: "QR « rejoindre » invalide".into() }
        }
        Err(_) => QrKind::Unknown,
    }
}

#[uniffi::export]
pub fn invite_page_host() -> String {
    let page = ot_core::INVITE_PAGE;
    page.split('/').nth(2).unwrap_or_default().to_owned()
}

#[uniffi::export]
pub fn qr_code(text: String) -> Result<QrCode, OtError> {
    let code = qrcode::QrCode::new(text.as_bytes())
        .map_err(|e| OtError::Internal { message: format!("QR impossible : {e}") })?;
    let size = code.width() as u32;
    let modules = code.to_colors().into_iter().map(|c| c == qrcode::Color::Dark).collect();
    Ok(QrCode { size, modules })
}

#[cfg(test)]
mod tests;
