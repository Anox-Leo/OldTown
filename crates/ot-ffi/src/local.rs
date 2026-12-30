use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use ot_core::{
    DeviceId, Identity, InviteCode, KeyringError, PairUri, StoreKeyring, TlsRoots, Ulid,
    valid_device_name,
};
use ot_proto::b64;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use zeroize::Zeroizing;

use crate::types::millis;
use crate::{
    DeviceState, Group, InviteWait, OtError, ProfilePhotos, Received, SecretStore, UpdateState,
    on_runtime,
};

pub(crate) const DEVICE: &str = "device.json";
pub(crate) const DEVICE_KEY: &str = "device.key";
pub(crate) const PENDING_JOIN: &str = "pending_join.json";
pub(crate) const SEEN: &str = "seen.json";
pub(crate) const HISTORY: &str = "history.json";
pub(crate) const OPENED: &str = "opened.json";

pub const HISTORY_LEN: usize = 100;

static HISTORY_LOCK: Mutex<()> = Mutex::new(());

pub(crate) struct Bridge(pub Arc<dyn SecretStore>);

impl ot_core::SecretStore for Bridge {
    fn get(&self, name: &str) -> Result<Option<Zeroizing<Vec<u8>>>, KeyringError> {
        self.0.get(name.to_owned()).map(|v| v.map(Zeroizing::new)).map_err(store_error)
    }
    fn put(&self, name: &str, value: &[u8]) -> Result<(), KeyringError> {
        self.0.put(name.to_owned(), value.to_vec()).map_err(store_error)
    }
    fn delete(&self, name: &str) -> Result<(), KeyringError> {
        self.0.delete(name.to_owned()).map_err(store_error)
    }
}

fn store_error(e: crate::StoreError) -> KeyringError {
    KeyringError(e.to_string())
}

#[derive(Clone)]
pub(crate) struct Local {
    store: Arc<Bridge>,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct PendingJoin {
    pub code: String,
    pub sponsor: DeviceId,
    pub name: String,
}

fn same_sender(a: &Received, b: &Received) -> bool {
    let sender = |i: &Received| (i.outgoing, i.from_service);
    sender(a) == sender(b) && a.from_id == b.from_id && a.from_user == b.from_user
}

impl Local {
    pub fn new(store: Arc<dyn SecretStore>) -> Self {
        Self { store: Arc::new(Bridge(store)) }
    }

    pub fn keyring(&self) -> StoreKeyring {
        StoreKeyring::new(self.store.clone())
    }

    fn get(&self, name: &str) -> Result<Option<Zeroizing<Vec<u8>>>, OtError> {
        Ok(ot_core::SecretStore::get(&*self.store, name)?)
    }

    fn put(&self, name: &str, value: &[u8]) -> Result<(), OtError> {
        Ok(ot_core::SecretStore::put(&*self.store, name, value)?)
    }

    fn delete(&self, name: &str) -> Result<(), OtError> {
        Ok(ot_core::SecretStore::delete(&*self.store, name)?)
    }

    fn read_json<T: DeserializeOwned>(&self, name: &str) -> Result<Option<T>, OtError> {
        let Some(bytes) = self.get(name)? else { return Ok(None) };
        serde_json::from_slice(&bytes)
            .map(Some)
            .map_err(|e| OtError::Storage { message: format!("{name} est corrompu : {e}") })
    }

    fn read_history(&self) -> Result<Vec<Received>, OtError> {
        let Some(mut items) = self.read_json::<Vec<serde_json::Value>>(HISTORY)? else {
            return Ok(Vec::new());
        };
        for item in &mut items {
            if let Some(fields) = item.as_object_mut() {
                fields.remove("sensitive");
            }
        }
        serde_json::from_value(serde_json::Value::Array(items))
            .map_err(|e| OtError::Storage { message: format!("{HISTORY} est corrompu : {e}") })
    }

    fn write_json<T: Serialize + ?Sized>(&self, name: &str, value: &T) -> Result<(), OtError> {
        let bytes = Zeroizing::new(
            serde_json::to_vec(value)
                .map_err(|e| OtError::Storage { message: format!("{name} : {e}") })?,
        );
        self.put(name, &bytes)
    }

    pub fn device(&self) -> Result<Option<DeviceState>, OtError> {
        self.read_json(DEVICE)
    }

    pub fn save_device(&self, device: &DeviceState) -> Result<(), OtError> {
        self.write_json(DEVICE, device)
    }

    pub fn identity(&self) -> Result<Identity, OtError> {
        let bytes = self.get(DEVICE_KEY)?.ok_or_else(|| OtError::Storage {
            message: "clé de l'appareil absente : réappairer le téléphone".into(),
        })?;
        let text = Zeroizing::new(String::from_utf8_lossy(&bytes).into_owned());
        let seed =
            Zeroizing::new(b64::decode_array::<32>(text.trim()).ok_or_else(|| {
                OtError::Storage { message: format!("{DEVICE_KEY} est corrompu") }
            })?);
        Ok(Identity::from_bytes(&seed))
    }

    pub fn save_identity(&self, identity: &Identity) -> Result<(), OtError> {
        let seed = Zeroizing::new(identity.to_bytes());
        let text = Zeroizing::new(format!("{}\n", b64::encode(&*seed)));
        self.put(DEVICE_KEY, text.as_bytes())
    }

    pub fn pending_join(&self) -> Result<Option<PendingJoin>, OtError> {
        self.read_json(PENDING_JOIN)
    }

    pub fn save_pending_join(&self, pending: &PendingJoin) -> Result<(), OtError> {
        self.write_json(PENDING_JOIN, pending)
    }

    pub fn clear_pending_join(&self) -> Result<(), OtError> {
        self.delete(PENDING_JOIN)
    }

    pub fn seen(&self) -> Vec<Ulid> {
        let ids: Vec<String> = self.read_json(SEEN).ok().flatten().unwrap_or_default();
        ids.iter().filter_map(|s| Ulid::from_string(s).ok()).collect()
    }

    pub fn save_seen<'a>(&self, seen: impl Iterator<Item = &'a Ulid>) -> Result<(), OtError> {
        let ids: Vec<String> = seen.map(Ulid::to_string).collect();
        self.write_json(SEEN, &ids)
    }

    pub fn history(&self) -> Result<Vec<Received>, OtError> {
        let _guard = HISTORY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        self.read_history()
    }

    pub fn push_history(&self, item: Received) -> Result<bool, OtError> {
        let _guard = HISTORY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let mut items = self.read_history()?;
        if items.iter().any(|i| i.msg_id == item.msg_id && !same_sender(i, &item)) {
            return Ok(false);
        }
        items.retain(|i| i.msg_id != item.msg_id);
        items.insert(0, item);
        items.truncate(HISTORY_LEN);
        self.write_json(HISTORY, &items)?;
        Ok(true)
    }

    pub fn mark_sent(&self, msg_id: &str) -> Result<Option<Received>, OtError> {
        let _guard = HISTORY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let mut items = self.read_history()?;
        let Some(item) = items.iter_mut().find(|i| i.msg_id == msg_id) else { return Ok(None) };
        item.pending = false;
        let updated = item.clone();
        self.write_json(HISTORY, &items)?;
        Ok(Some(updated))
    }

    pub fn remove_history(&self, msg_id: &str) -> Result<(), OtError> {
        let _guard = HISTORY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let mut items = self.read_history()?;
        items.retain(|i| i.msg_id != msg_id);
        self.write_json(HISTORY, &items)
    }

    pub fn delete_history(
        &self,
        ids: &[Ulid],
        by: &ot_core::Origin,
        their_devices: &[String],
    ) -> Result<Vec<String>, OtError> {
        let _guard = HISTORY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let mut items = self.read_history()?;
        let mut ids: Vec<String> = ids.iter().map(Ulid::to_string).collect();
        let by = by.from_user.as_ref().map(ToString::to_string);
        let mut removed = Vec::new();
        items.retain(|i| {
            let gone = ids.contains(&i.msg_id) && (by.is_none() || by == i.from_user);
            if gone {
                removed.push(i.msg_id.clone());
            }
            !gone
        });
        ids.retain(|id| items.iter().all(|i| &i.msg_id != id));
        let mut quoted = Vec::new();
        for quote in items.iter_mut().filter_map(|i| i.reply.as_mut()) {
            let theirs = by.is_none()
                || removed.contains(&quote.msg_id)
                || their_devices.contains(&quote.from_id);
            if ids.contains(&quote.msg_id) && theirs {
                quote.excerpt.clear();
                quoted.push(quote.msg_id.clone());
            }
        }
        if by.is_some() {
            ids.retain(|id| removed.contains(id) || quoted.contains(id));
        }
        self.write_json(HISTORY, &items)?;
        Ok(ids)
    }

    pub fn set_file_uri(&self, msg_id: &str, uri: &str) -> Result<(), OtError> {
        let _guard = HISTORY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let mut items = self.read_history()?;
        for item in items.iter_mut().filter(|i| i.msg_id == msg_id) {
            if let Some(file) = item.file.as_mut() {
                file.saved_uri = Some(uri.to_owned());
            }
        }
        self.write_json(HISTORY, &items)
    }

    pub fn set_blob_uri(&self, msg_id: &str, blob_id: &str, uri: &str) -> Result<(), OtError> {
        let _guard = HISTORY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let mut items = self.read_history()?;
        for item in items.iter_mut().filter(|i| i.msg_id == msg_id) {
            let files = item.file.iter_mut().chain(item.files.iter_mut());
            for file in files.filter(|f| f.blob_id == blob_id) {
                file.saved_uri = Some(uri.to_owned());
            }
        }
        self.write_json(HISTORY, &items)
    }

    pub fn clear_history(&self) -> Result<(), OtError> {
        let _guard = HISTORY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        self.delete(HISTORY)?;
        self.delete(OPENED)
    }

    pub fn opened(&self) -> HashMap<String, i64> {
        self.read_json(OPENED).ok().flatten().unwrap_or_default()
    }

    pub fn mark_opened(&self, user: &str, at_ms: i64) -> Result<HashMap<String, i64>, OtError> {
        let _guard = HISTORY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let mut opened = self.opened();
        let at = opened.get(user).map_or(at_ms, |&prev| prev.max(at_ms));
        opened.insert(user.to_owned(), at);
        self.write_json(OPENED, &opened)?;
        Ok(opened)
    }

    pub fn forget(&self) -> Result<(), OtError> {
        self.keyring().forget_group()?;
        for name in [DEVICE, DEVICE_KEY, PENDING_JOIN, SEEN, HISTORY, OPENED] {
            self.delete(name)?;
        }
        Ok(())
    }
}

fn check_server_url(url: &str) -> Result<String, OtError> {
    let url = url.trim().trim_end_matches('/');
    let rest =
        url.strip_prefix("wss://").or_else(|| url.strip_prefix("ws://")).ok_or_else(|| {
            OtError::BadUrl {
                message: "l'URL du relais commence par wss:// (ex. wss://relais:7878)".into(),
            }
        })?;
    if rest.is_empty() || rest.contains(char::is_whitespace) {
        return Err(OtError::BadUrl { message: "URL du relais invalide".into() });
    }
    Ok(url.to_owned())
}

#[uniffi::export]
pub fn device_state(store: Arc<dyn SecretStore>) -> Result<Option<DeviceState>, OtError> {
    Local::new(store).device()
}

#[uniffi::export]
pub fn group_snapshot(store: Arc<dyn SecretStore>) -> Result<Option<Group>, OtError> {
    let local = Local::new(store);
    let Some(device) = local.device()? else { return Ok(None) };
    Ok(ot_core::group_info(&local.keyring())?.map(|g| Group::from_info(g, &device.device_id)))
}

#[uniffi::export]
pub async fn join(
    store: Arc<dyn SecretStore>,
    server_url: String,
    code: String,
    name: String,
    kind: Option<String>,
) -> Result<DeviceState, OtError> {
    on_runtime(async move {
        let kind = chosen_kind(kind)?;
        let local = Local::new(store);
        if local.device()?.is_some() {
            return Err(OtError::Internal {
                message: "ce téléphone est déjà enregistré : l'oublier d'abord".into(),
            });
        }
        let name = name.trim().to_owned();
        if !valid_device_name(&name) {
            return Err(OtError::Internal {
                message: "nom invalide : 1 à 64 caractères imprimables".into(),
            });
        }
        let server_url = check_server_url(&server_url)?;
        let uri = PairUri::parse(&PairUri { server_url, code }.encode())?;
        let identity = Identity::generate();
        let redeemed = ot_core::redeem_pairing(
            &uri.server_url,
            &TlsRoots::default(),
            &identity,
            &name,
            &uri.code,
        )
        .await?;
        local.forget()?;
        local.save_identity(&identity)?;
        let device = DeviceState {
            device_id: redeemed.device_id.to_string(),
            name: name.clone(),
            server_url: uri.server_url,
            kind,
        };
        local.save_device(&device)?;
        local.save_pending_join(&PendingJoin {
            code: uri.code,
            sponsor: redeemed.sponsor,
            name,
        })?;
        Ok(device)
    })
    .await
}

#[uniffi::export]
pub async fn join_invite(
    store: Arc<dyn SecretStore>,
    server_url: String,
    code: String,
    name: String,
    kind: Option<String>,
    host: Option<String>,
) -> Result<DeviceState, OtError> {
    if !crate::in_known_network(&code) {
        return Err(OtError::BadCode { message: "invitation d'un autre réseau".into() });
    }
    join_any_network(store, server_url, code, name, kind, host).await
}

pub(crate) async fn join_any_network(
    store: Arc<dyn SecretStore>,
    server_url: String,
    code: String,
    name: String,
    kind: Option<String>,
    host: Option<String>,
) -> Result<DeviceState, OtError> {
    use ot_core::Keyring;
    on_runtime(async move {
        let kind = chosen_kind(kind)?;
        let local = Local::new(store);
        let waiting = local.keyring().load_pending_invite()?.is_some();
        if local.device()?.is_some() && !waiting {
            return Err(OtError::Internal {
                message: "ce téléphone est déjà enregistré : l'oublier d'abord".into(),
            });
        }
        let name = name.trim().to_owned();
        if !valid_device_name(&name) {
            return Err(OtError::Internal {
                message: "nom invalide : 1 à 64 caractères imprimables".into(),
            });
        }
        let server_url = check_server_url(&server_url)?;
        let code =
            InviteCode::parse(&code).map_err(|e| OtError::BadCode { message: e.to_string() })?;
        let identity = Identity::generate();
        let redeemed =
            ot_core::redeem_invite(&server_url, &TlsRoots::default(), &identity, &name, &code)
                .await?;
        local.forget()?;
        local.save_identity(&identity)?;
        ot_core::save_pending_invite(&local.keyring(), &code, &redeemed, &name, host.as_deref())?;
        let device =
            DeviceState { device_id: redeemed.device_id.to_string(), name, server_url, kind };
        local.save_device(&device)?;
        Ok(device)
    })
    .await
}

fn chosen_kind(kind: Option<String>) -> Result<Option<String>, OtError> {
    use ot_core::proto::DeviceKind;
    match kind.as_deref().map(str::parse::<DeviceKind>) {
        None => Ok(None),
        Some(Ok(
            k @ (DeviceKind::Phone | DeviceKind::Tablet | DeviceKind::Laptop | DeviceKind::Desktop),
        )) => Ok(Some(k.as_str().to_owned())),
        Some(_) => Err(OtError::Internal {
            message: "catégorie inconnue : phone, tablet, laptop ou desktop".into(),
        }),
    }
}

#[uniffi::export]
pub fn forget_device(store: Arc<dyn SecretStore>) -> Result<(), OtError> {
    Local::new(store).forget()
}

#[uniffi::export]
pub fn set_server_url(store: Arc<dyn SecretStore>, url: String) -> Result<DeviceState, OtError> {
    let local = Local::new(store);
    let mut device = local
        .device()?
        .ok_or_else(|| OtError::NotPaired { message: "appareil pas encore appairé".into() })?;
    device.server_url = check_server_url(&url)?;
    local.save_device(&device)?;
    Ok(device)
}

#[uniffi::export]
pub fn history(store: Arc<dyn SecretStore>) -> Result<Vec<Received>, OtError> {
    Local::new(store).history()
}

#[uniffi::export]
pub fn clear_history(store: Arc<dyn SecretStore>) -> Result<(), OtError> {
    Local::new(store).clear_history()
}

#[uniffi::export]
pub fn pending_invite(store: Arc<dyn SecretStore>) -> Result<Option<InviteWait>, OtError> {
    use ot_core::Keyring;
    let pending = Local::new(store).keyring().load_pending_invite()?;
    Ok(pending
        .map(|p| InviteWait { host: p.host.clone(), redeemed_at_ms: p.redeemed_at.map(millis) }))
}

#[uniffi::export]
pub fn is_pending_invite(store: Arc<dyn SecretStore>, code: String) -> Result<bool, OtError> {
    use ot_core::Keyring;
    let Ok(code) = InviteCode::parse(&code) else { return Ok(false) };
    let pending = Local::new(store).keyring().load_pending_invite()?;
    Ok(pending.is_some_and(|p| p.is_for(&code)))
}

#[uniffi::export]
pub fn opened(store: Arc<dyn SecretStore>) -> HashMap<String, i64> {
    Local::new(store).opened()
}

#[uniffi::export]
pub fn profile_photos(store: Arc<dyn SecretStore>) -> Result<ProfilePhotos, OtError> {
    use ot_core::Keyring;
    Ok(Local::new(store).keyring().load_profiles()?.into())
}

#[uniffi::export]
pub fn update_state(store: Arc<dyn SecretStore>) -> Result<UpdateState, OtError> {
    use ot_core::Keyring;
    Ok(Local::new(store).keyring().load_updates()?.into())
}

#[uniffi::export]
pub fn mark_opened(
    store: Arc<dyn SecretStore>,
    user_id: String,
    at_ms: i64,
) -> Result<HashMap<String, i64>, OtError> {
    Local::new(store).mark_opened(&user_id, at_ms)
}

#[uniffi::export]
pub fn set_file_uri(
    store: Arc<dyn SecretStore>,
    msg_id: String,
    uri: String,
) -> Result<(), OtError> {
    Local::new(store).set_file_uri(&msg_id, &uri)
}

#[cfg(test)]
pub(crate) const ALL_NAMES: &[&str] = &[
    DEVICE,
    DEVICE_KEY,
    PENDING_JOIN,
    SEEN,
    HISTORY,
    OPENED,
    ot_core::names::EXCHANGE_KEY,
    ot_core::names::GROUP,
    ot_core::names::ROSTER,
    ot_core::names::QUARANTINE,
    ot_core::names::PROFILES,
    ot_core::names::UPDATES,
];

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn server_urls() {
        assert_eq!(check_server_url(" wss://relais:7878/ ").unwrap(), "wss://relais:7878");
        assert_eq!(check_server_url("ws://127.0.0.1:7878").unwrap(), "ws://127.0.0.1:7878");
        for bad in ["relais:7878", "https://relais", "wss://", "wss://a b"] {
            assert!(check_server_url(bad).is_err(), "{bad}");
        }
    }
}
