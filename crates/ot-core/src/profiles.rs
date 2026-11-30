use ot_proto::{DeviceId, UserId, b64};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Profiles {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mine: Option<MyProfile>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub people: Vec<PersonProfile>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MyProfile {
    #[serde(default, skip_serializing_if = "Option::is_none", with = "b64::opt_bytes")]
    pub photo: Option<Vec<u8>>,
    pub updated_at: u64,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub sent: Vec<DeviceId>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PersonProfile {
    pub user: UserId,
    #[serde(default, skip_serializing_if = "Option::is_none", with = "b64::opt_bytes")]
    pub photo: Option<Vec<u8>>,
    pub updated_at: u64,
}

impl Profiles {
    pub fn mine_updated_at(&self) -> u64 {
        self.mine.as_ref().map_or(0, |m| m.updated_at)
    }

    pub fn person(&self, user: &UserId) -> Option<&PersonProfile> {
        self.people.iter().find(|p| &p.user == user)
    }

    pub fn photo(&self, user: &UserId) -> Option<&[u8]> {
        self.person(user)?.photo.as_deref()
    }

    pub fn receive_mine(
        &mut self,
        photo: Option<Vec<u8>>,
        updated_at: u64,
        sent: Vec<DeviceId>,
    ) -> bool {
        if updated_at <= self.mine_updated_at() {
            return false;
        }
        self.mine = Some(MyProfile { photo, updated_at, sent });
        true
    }

    pub fn receive_person(
        &mut self,
        user: &UserId,
        photo: Option<Vec<u8>>,
        updated_at: u64,
    ) -> bool {
        match self.people.iter_mut().find(|p| &p.user == user) {
            Some(known) if updated_at <= known.updated_at => false,
            Some(known) => {
                known.photo = photo;
                known.updated_at = updated_at;
                true
            }
            None => {
                self.people.push(PersonProfile { user: user.clone(), photo, updated_at });
                true
            }
        }
    }

    pub fn keep_people(&mut self, present: impl Fn(&UserId) -> bool) -> bool {
        let before = self.people.len();
        self.people.retain(|p| present(&p.user));
        self.people.len() != before
    }

    pub fn keep_sent(&mut self, listed: impl Fn(&DeviceId) -> bool) -> bool {
        let Some(mine) = self.mine.as_mut() else { return false };
        let before = mine.sent.len();
        mine.sent.retain(|d| listed(d));
        mine.sent.len() != before
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn user(n: u8) -> UserId {
        format!("usr_01J9Z4B1C2D3E4F5G6H7J8K9M{n}").parse().unwrap()
    }

    #[test]
    fn only_a_newer_photo_replaces_the_known_one() {
        let mut p = Profiles::default();
        assert!(p.receive_person(&user(0), Some(vec![1]), 10));
        assert!(!p.receive_person(&user(0), Some(vec![2]), 10), "égal");
        assert!(!p.receive_person(&user(0), Some(vec![3]), 9), "plus ancien");
        assert_eq!(p.photo(&user(0)), Some(&[1][..]));
        assert!(p.receive_person(&user(0), None, 11), "retrait");
        assert_eq!(p.photo(&user(0)), None);
        assert!(!p.receive_person(&user(0), Some(vec![1]), 10), "le retrait garde son instant");
        assert!(p.receive_mine(Some(vec![4]), 5, Vec::new()));
        assert!(!p.receive_mine(Some(vec![5]), 5, Vec::new()));
        assert_eq!(p.mine_updated_at(), 5);
    }

    #[test]
    fn people_and_sent_shrink_to_what_is_listed() {
        let mut p = Profiles::default();
        p.receive_person(&user(0), Some(vec![1]), 1);
        p.receive_person(&user(1), Some(vec![1]), 1);
        let (a, b) = (DeviceId::generate(), DeviceId::generate());
        p.receive_mine(Some(vec![1]), 1, vec![a.clone(), b.clone()]);
        assert!(p.keep_people(|u| u == &user(1)));
        assert!(!p.keep_people(|u| u == &user(1)));
        assert!(p.keep_sent(|d| d == &b));
        assert_eq!(p.mine.as_ref().unwrap().sent, [b]);
        assert_eq!(p.people.len(), 1);
    }

    #[test]
    fn stored_format() {
        let mut p = Profiles::default();
        p.receive_person(&user(0), None, 7);
        let json = serde_json::to_string(&p).unwrap();
        assert_eq!(
            json,
            r#"{"people":[{"user":"usr_01J9Z4B1C2D3E4F5G6H7J8K9M0","updated_at":7}]}"#
        );
        assert_eq!(serde_json::from_str::<Profiles>(&json).unwrap(), p);
        assert_eq!(serde_json::from_str::<Profiles>("{}").unwrap(), Profiles::default());
    }
}
