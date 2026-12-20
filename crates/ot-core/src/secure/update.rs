use ot_crypto::Body;
use ot_proto::{DeviceId, Envelope, FEATURE_UPDATE_V1, MAX_RECIPIENTS, Role, version_code};
use time::{Duration, OffsetDateTime};

use super::{Effect, Handled, Reject, Secure, keyring_err};
use crate::directory::DeviceProfile;
use crate::types::{ClientError, Event, Origin};
use crate::updates::{UpdateOffer, UpdateProposal, Updates};

pub const MAX_OFFER_AGE: Duration = Duration::days(30);

fn lagging(device: &DeviceProfile, code: u32) -> bool {
    device.features.iter().filter_map(|f| f.android_build_of()).max().is_none_or(|b| b < code)
}

impl Secure {
    pub fn updates(&self) -> Result<Updates, ClientError> {
        self.keyring.load_updates().map_err(keyring_err)
    }

    fn i_am_admin(&self) -> bool {
        self.me_user.is_some() && self.directory.admin_id() == self.me_user.as_ref()
    }

    fn update_targets(&self, code: u32, sent: &[DeviceId]) -> Vec<Vec<DeviceId>> {
        self.others()
            .filter(|p| p.role != Role::Service)
            .map(|p| {
                p.devices
                    .iter()
                    .filter(|d| d.up_to_date && d.reachable && d.has(FEATURE_UPDATE_V1))
                    .filter(|d| lagging(d, code) && !sent.contains(&d.id))
                    .map(|d| d.id.clone())
                    .collect::<Vec<_>>()
            })
            .filter(|l| !l.is_empty())
            .collect()
    }

    fn seal_update_to(
        &self,
        targets: &[Vec<DeviceId>],
        proposal: &UpdateProposal,
    ) -> Result<Vec<Envelope>, ClientError> {
        let body = Body::Update { version: proposal.version.clone(), sha256: proposal.sha256 };
        let mut envs = Vec::new();
        for person in targets {
            for to in person.chunks(MAX_RECIPIENTS) {
                envs.push(self.seal_multi(to.to_vec(), &body)?);
            }
        }
        Ok(envs)
    }

    pub fn seal_update(
        &self,
        version: &str,
        sha256: [u8; 32],
        again: bool,
    ) -> Result<Vec<Envelope>, ClientError> {
        let code = version_code(version)
            .ok_or_else(|| ClientError::Invalid(format!("version invalide : {version:?}")))?;
        if !self.i_am_admin() {
            return Err(ClientError::Invalid("seul l'admin propose une mise à jour".into()));
        }
        let mut updates = self.updates()?;
        let mut proposal = match updates.proposed.take() {
            Some(p) if p.version == version && p.sha256 != sha256 => {
                return Err(ClientError::Invalid(format!(
                    "{version} est déjà proposée avec une autre empreinte"
                )));
            }
            Some(p) if version_code(&p.version).is_some_and(|known| known > code) => {
                return Err(ClientError::Invalid(format!(
                    "{} est déjà proposée, plus récente que {version}",
                    p.version
                )));
            }
            Some(p) if p.version == version => p,
            _ => UpdateProposal { version: version.to_owned(), sha256, sent: Vec::new() },
        };
        let skip = if again { Vec::new() } else { proposal.sent.clone() };
        let targets = self.update_targets(code, &skip);
        let envs = self.seal_update_to(&targets, &proposal)?;
        for id in targets.into_iter().flatten() {
            if !proposal.sent.contains(&id) {
                proposal.sent.push(id);
            }
        }
        updates.proposed = Some(proposal);
        self.keyring.save_updates(&updates).map_err(keyring_err)?;
        Ok(envs)
    }

    pub fn unsend_update(&self, unsent: &[DeviceId]) -> Result<(), ClientError> {
        let mut updates = self.updates()?;
        let Some(proposal) = updates.proposed.as_mut() else { return Ok(()) };
        proposal.sent.retain(|id| !unsent.contains(id));
        self.keyring.save_updates(&updates).map_err(keyring_err)
    }

    pub(super) fn on_update(
        &mut self,
        env: &Envelope,
        version: String,
        sha256: [u8; 32],
        origin: &Origin,
        now: OffsetDateTime,
        fx: &mut Vec<Effect>,
    ) -> Result<Handled, Reject> {
        let admin = self.directory.admin_id();
        if origin.from_service || admin.is_none() || origin.from_user.as_ref() != admin {
            return Err(Reject::Reason("mise à jour qui ne vient pas de l'admin".into()));
        }
        if now - env.created_at > MAX_OFFER_AGE {
            return Err(Reject::Ignored("approbation de mise à jour trop ancienne"));
        }
        let mut updates = self.keyring.load_updates().map_err(|e| Reject::Reason(e.0))?;
        let offer = UpdateOffer {
            version: version.clone(),
            sha256,
            from: env.from.clone(),
            created_at: env.created_at,
        };
        if !updates.receive(offer) {
            return Err(Reject::Ignored("version de mise à jour déjà connue"));
        }
        self.keyring.save_updates(&updates).map_err(|e| Reject::Reason(e.0))?;
        fx.push(Effect::Emit(Event::UpdateOffered { version, sha256 }));
        Ok(Handled::Done)
    }

    pub(super) fn resend_update(&mut self, fx: &mut Vec<Effect>) {
        if !self.i_am_admin() {
            return;
        }
        let mut updates = match self.keyring.load_updates() {
            Ok(u) => u,
            Err(e) => {
                fx.push(Effect::Emit(Event::KeyringError { message: e.0 }));
                return;
            }
        };
        let Some(proposal) = updates.proposed.as_mut() else {
            return;
        };
        let Some(code) = version_code(&proposal.version) else {
            return;
        };
        let listed = |d: &DeviceId| self.people.iter().flat_map(|p| &p.devices).any(|x| &x.id == d);
        let before = proposal.sent.len();
        proposal.sent.retain(listed);
        let mut changed = proposal.sent.len() != before;
        let targets = self.update_targets(code, &proposal.sent);
        match self.seal_update_to(&targets, proposal) {
            Ok(envs) => {
                changed |= !envs.is_empty();
                proposal.sent.extend(targets.into_iter().flatten());
                fx.extend(envs.into_iter().map(Effect::Send));
            }
            Err(e) => tracing::warn!(error = %e, "mise à jour non renvoyée"),
        }
        if changed && let Err(e) = self.keyring.save_updates(&updates) {
            fx.push(Effect::Emit(Event::KeyringError { message: e.0 }));
        }
    }
}
