use anyhow::{Result, bail};
use ot_core::{Person, UserId};

pub fn find<'a>(people: &'a [Person], name: &str) -> Result<&'a Person> {
    if people.is_empty() {
        bail!(
            "annuaire vide : ajouter d'abord cette machine à un service \
             (`ot pair join --qr --service`)"
        );
    }
    pick(people, name, |p| p.id.as_str(), |p| &p.name)
}

pub fn otp_recipients(people: &[Person], names: &[String]) -> Vec<UserId> {
    let mut users = Vec::new();
    for name in names {
        match find(people, name) {
            Ok(p) if p.muted => eprintln!("{} a coupé ce service : sautée", p.id),
            Ok(p) if !p.devices.iter().any(|d| d.reachable && d.up_to_date) => {
                eprintln!("{} n'a aucun appareil joignable et à jour : sautée", p.id)
            }
            Ok(p) if !users.contains(&p.id) => users.push(p.id.clone()),
            Ok(_) => {}
            Err(e) => eprintln!("{e} : sautée"),
        }
    }
    users
}

fn pick<'a, T>(
    items: &'a [T],
    name: &str,
    id: impl Fn(&T) -> &str,
    label: impl Fn(&T) -> &str,
) -> Result<&'a T> {
    let name = name.trim();
    if let Some(item) = items.iter().find(|i| id(i) == name) {
        return Ok(item);
    }
    let found: Vec<&T> = items.iter().filter(|i| label(i) == name).collect();
    match found.as_slice() {
        [one] => Ok(one),
        [] => {
            let names: Vec<&str> = items.iter().map(&label).collect();
            bail!("personne introuvable : {name} (choix : {})", names.join(", "))
        }
        many => {
            let ids: Vec<&str> = many.iter().map(|i| id(i)).collect();
            bail!("nom ambigu, {name} ; préciser l'identifiant ({})", ids.join(", "))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_resolve_by_id_then_unique_name() {
        let items = [("usr_1", "Bob"), ("usr_2", "Carol"), ("usr_3", "Carol")];
        let find = |name| pick(&items, name, |i| i.0, |i| i.1);
        assert_eq!(find("Bob").unwrap().0, "usr_1");
        assert_eq!(find(" usr_3 ").unwrap().0, "usr_3");
        let err = find("Carol").unwrap_err().to_string();
        assert!(err.contains("nom ambigu") && err.contains("usr_2, usr_3"), "{err}");
        let err = find("Dave").unwrap_err().to_string();
        assert!(err.contains("introuvable") && err.contains("Bob, Carol, Carol"), "{err}");
    }
}
