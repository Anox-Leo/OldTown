use ot_crypto::{Body, MAX_PROFILE_PHOTO_BYTES, SealKey, is_webp};
use ot_proto::{DeviceId, DeviceKind, Envelope, FEATURE_PROFILE_V1, MAX_RECIPIENTS, Role};
use time::OffsetDateTime;

use super::{Effect, Handled, Reject, Secure, crypto, keyring_err};
use crate::profiles::Profiles;
use crate::types::{ClientError, Event, Origin};

struct Targets {
    mine: Vec<DeviceId>,
    people: Vec<Vec<DeviceId>>,
}

impl Targets {
    fn all(&self) -> impl Iterator<Item = &DeviceId> {
        self.mine.iter().chain(self.people.iter().flatten())
    }

    fn without(self, sent: &[DeviceId]) -> Self {
        let keep = |list: Vec<DeviceId>| -> Vec<DeviceId> {
            list.into_iter().filter(|d| !sent.contains(d)).collect()
        };
        Self {
            mine: keep(self.mine),
            people: self.people.into_iter().map(keep).filter(|l| !l.is_empty()).collect(),
        }
    }
}

fn millis(t: OffsetDateTime) -> u64 {
    u64::try_from(t.unix_timestamp_nanos() / 1_000_000).unwrap_or(0)
}

impl Secure {
    pub fn profiles(&self) -> Result<Profiles, ClientError> {
        self.keyring.load_profiles().map_err(keyring_err)
    }

    fn profile_targets(&self) -> Targets {
        let roster = self.roster.as_ref();
        let mine = self
            .my_person()
            .map(|me| {
                me.devices
                    .iter()
                    .filter(|d| d.id != self.me && d.kind != Some(DeviceKind::Cli))
                    .filter(|d| {
                        d.has(FEATURE_PROFILE_V1) && roster.is_some_and(|r| r.contains(&d.id))
                    })
                    .map(|d| d.id.clone())
                    .collect()
            })
            .unwrap_or_default();
        let people = self
            .others()
            .filter(|p| p.role != Role::Service)
            .map(|p| {
                p.devices
                    .iter()
                    .filter(|d| d.up_to_date && d.has(FEATURE_PROFILE_V1))
                    .map(|d| d.id.clone())
                    .collect::<Vec<_>>()
            })
            .filter(|l| !l.is_empty())
            .collect();
        Targets { mine, people }
    }

    fn seal_profile_to(
        &self,
        targets: &Targets,
        body: &Body,
    ) -> Result<Vec<Envelope>, ClientError> {
        let mut envs = Vec::new();
        if !targets.mine.is_empty() {
            let (keys, _) = self.group()?;
            let key = keys.current_key().ok_or(ClientError::NoGroup)?;
            let key = SealKey::Group { epoch: keys.current, key };
            envs.push(self.seal_env(targets.mine.clone(), key, body).map_err(crypto)?);
        }
        for person in &targets.people {
            for to in person.chunks(MAX_RECIPIENTS) {
                envs.push(self.seal_multi(to.to_vec(), body)?);
            }
        }
        Ok(envs)
    }

    pub fn seal_profile(
        &self,
        photo: Option<Vec<u8>>,
        now: OffsetDateTime,
    ) -> Result<Vec<Envelope>, ClientError> {
        self.group()?;
        if let Some(photo) = &photo {
            if photo.len() > MAX_PROFILE_PHOTO_BYTES {
                return Err(ClientError::TooLarge("photo trop lourde : 32 Kio au plus".into()));
            }
            if !is_webp(photo) {
                return Err(ClientError::Invalid("photo WebP attendue".into()));
            }
        }
        let mut profiles = self.profiles()?;
        let updated_at = millis(now).max(profiles.mine_updated_at().saturating_add(1));
        let body = Body::Profile { photo: photo.clone(), updated_at };
        let targets = self.profile_targets();
        let envs = self.seal_profile_to(&targets, &body)?;
        let sent = targets.all().cloned().collect();
        profiles.receive_mine(photo, updated_at, sent);
        self.keyring.save_profiles(&profiles).map_err(keyring_err)?;
        Ok(envs)
    }

    pub(super) fn on_profile(
        &mut self,
        env: &Envelope,
        photo: Option<Vec<u8>>,
        updated_at: u64,
        origin: &Origin,
        fx: &mut Vec<Effect>,
    ) -> Result<Handled, Reject> {
        if origin.from_service {
            return Err(Reject::Ignored("photo d'un service"));
        }
        let mut profiles = self.keyring.load_profiles().map_err(|e| Reject::Reason(e.0))?;
        let user = origin.from_user.clone();
        let newer = match &user {
            None => {
                let mut sent = env.to.clone();
                if !sent.contains(&env.from) {
                    sent.push(env.from.clone());
                }
                profiles.receive_mine(photo.clone(), updated_at, sent)
            }
            Some(user) => profiles.receive_person(user, photo.clone(), updated_at),
        };
        if !newer {
            return Err(Reject::Ignored("photo déjà connue"));
        }
        self.keyring.save_profiles(&profiles).map_err(|e| Reject::Reason(e.0))?;
        fx.push(Effect::Emit(Event::Profile { user, photo }));
        Ok(Handled::Done)
    }

    pub(super) fn resend_profile(&mut self, fx: &mut Vec<Effect>) {
        let mut profiles = match self.keyring.load_profiles() {
            Ok(p) => p,
            Err(e) => {
                fx.push(Effect::Emit(Event::KeyringError { message: e.0 }));
                return;
            }
        };
        let present = |u: &ot_proto::UserId| self.others().any(|p| &p.id == u);
        let listed = |d: &DeviceId| self.people.iter().flat_map(|p| &p.devices).any(|x| &x.id == d);
        let mut changed = profiles.keep_people(present);
        changed |= profiles.keep_sent(listed);
        let principal = self.my_profile().is_some_and(|d| d.default && d.has(FEATURE_PROFILE_V1));
        if let Some(mine) = profiles.mine.as_mut().filter(|m| m.photo.is_some() && principal) {
            let due = self.profile_targets().without(&mine.sent);
            let body = Body::Profile { photo: mine.photo.clone(), updated_at: mine.updated_at };
            match self.seal_profile_to(&due, &body) {
                Ok(envs) => {
                    mine.sent.extend(due.all().cloned());
                    changed |= !envs.is_empty();
                    fx.extend(envs.into_iter().map(Effect::Send));
                }
                Err(e) => tracing::warn!(error = %e, "photo non renvoyée"),
            }
        }
        if changed && let Err(e) = self.keyring.save_profiles(&profiles) {
            fx.push(Effect::Emit(Event::KeyringError { message: e.0 }));
        }
    }
}
