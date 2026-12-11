//! What a contact shares about itself (card 4, task 63a; 6147ch): the store
//! `aregoland_shared_contact_profiles` (device id → the contact's last shared
//! profile and its stamp) and the list `aregoland_deleted_account_contacts`
//! (contacts whose ACCOUNT is gone, 74), moved into the core from
//! `src/app/lib/shared-contact-profiles.ts` so the web and the native app keep
//! one store rule.
//!
//! * **Save** (LWW over `updatedAt`): an older or equal stamp never replaces
//!   the stored one (`Date.parse`; a stamp that does not read compares
//!   false, as there). The profile is a snapshot: what it lacks, the stored
//!   entry loses (the withdraw flow). The birthday and the absences come raw
//!   from the other device and go through their own rules
//!   ([`birthday::sanitize`], [`absence::sanitize`]); nothing usable left =
//!   the field goes. Phone, e-mail and address (6053): text only, trimmed,
//!   at most [`SHARED_TEXT_MAX`] UTF-16 units; anything else goes. The core
//!   data are written first WITHOUT the picture, the picture in a second
//!   write — a picture too big for the store must not take name and status
//!   with it.
//! * **Picture** sent in pieces (69b): taken unless the stored stamp is newer;
//!   the stored stamp stays.
//! * **Remove** (69a): the contact deleted its profile.
//! * **Account deleted** (74): marked once, never taken back.
//!
//! Both stores are read past the web's shelf (`localStorage.getItem`, as the
//! web did). What stays on the web: the change event.

use serde_json::{json, Value};

use super::js::{self, index};
use super::{absence, birthday};
use crate::doors::keys;
use crate::jsv::jv::{lossy, Jv};
use crate::jsv::wire::Members;
use crate::transport::delivery::json::parse_iso;
use crate::viewmodel::{Context, CoreError};

/// Longest phone, e-mail or address line taken from a contact.
pub const SHARED_TEXT_MAX: usize = 200;
/// The plain text fields of a shared profile.
const SHARED_TEXT_FIELDS: [&str; 3] = ["phone", "email", "address"];

#[derive(Debug, Clone)]
pub enum Action {
    /// `saveSharedContactProfile(id, profile, updatedAt)` — profile as JSON text.
    Save { id: String, profile: String, at: String },
    /// `saveSharedContactAvatar(id, avatar, updatedAt)`.
    Avatar { id: String, avatar: String, at: String },
    /// `removeSharedContactProfile(id)`.
    Remove { id: String },
    /// `markContactAccountDeleted(id)`.
    AccountDeleted { id: String },
}

#[derive(Debug, Clone)]
pub enum Query {
    /// `loadSharedContactProfiles()` (JSON text).
    Map {},
    /// `getSharedContactProfile(id)` (JSON text or `null`).
    Get { id: String },
    /// `loadDeletedAccountContacts()` (JSON text).
    Deleted {},
    /// `isDeletedAccountContact(id)`.
    IsDeleted { id: String },
}

pub fn action_of(op: &str, m: &mut Members) -> Result<Action, String> {
    Ok(match op {
        "save" => Action::Save { id: m.string("id")?, profile: m.string("profile")?, at: m.string("updatedAt")? },
        "avatar" => Action::Avatar { id: m.string("id")?, avatar: m.string("avatar")?, at: m.string("updatedAt")? },
        "remove" => Action::Remove { id: m.string("id")? },
        "accountDeleted" => Action::AccountDeleted { id: m.string("id")? },
        other => return Err(format!("people action: unknown variant `sharedProfiles.{other}`")),
    })
}

pub fn query_of(q: &str, m: &mut Members) -> Result<Query, String> {
    Ok(match q {
        "map" => Query::Map {},
        "get" => Query::Get { id: m.opt_string("id")?.unwrap_or_default() },
        "deleted" => Query::Deleted {},
        "isDeleted" => Query::IsDeleted { id: m.opt_string("id")?.unwrap_or_default() },
        other => return Err(format!("people query: unknown variant `sharedProfiles.{other}`")),
    })
}

/// `JSON.parse(localStorage.getItem(key) ?? '{}')`, `{}` where it throws.
fn load(cx: &Context) -> Jv {
    let raw = js::committed(cx, &keys::AREGOLAND_SHARED_CONTACT_PROFILES).unwrap_or_else(|| "{}".into());
    js::parse_stored(&raw).unwrap_or_else(|| Jv::Obj(Jv::obj()))
}

/// `JSON.parse(localStorage.getItem(key) ?? '[]')`, `[]` where it throws.
fn load_deleted(cx: &Context) -> Jv {
    let raw = js::committed(cx, &keys::AREGOLAND_DELETED_ACCOUNT_CONTACTS).unwrap_or_else(|| "[]".into());
    js::parse_stored(&raw).unwrap_or(Jv::Arr(Vec::new()))
}

/// `Date.parse(v)` of a stored or given stamp (`None` = NaN).
fn stamp(v: Option<&Jv>) -> Option<f64> {
    match v {
        Some(Jv::Str(s)) => parse_iso(&lossy(s)),
        _ => None,
    }
}

/// The stored entry's `updatedAt` read: `existing.updatedAt` (`null` throws).
fn stored_at(existing: &Option<Jv>) -> Result<Option<f64>, CoreError> {
    match existing {
        Some(e) if e.truthy() => Ok(stamp(js::prop(Some(e), "updatedAt")?)),
        _ => Ok(None),
    }
}

/// `sanitizeSharedText(v)`: a string, trimmed, at most [`SHARED_TEXT_MAX`]
/// units; empty or no string = none.
fn clean_text(v: &Jv) -> Option<Jv> {
    let mut t = js::trim(v.as_str()?);
    t.truncate(SHARED_TEXT_MAX);
    (!t.is_empty()).then_some(Jv::Str(t))
}

/// `[...a].includes(id)` on the stored list (anything else has no `includes`).
fn includes(list: &Jv, id: &str) -> Result<bool, CoreError> {
    match list {
        Jv::Arr(a) => Ok(a.iter().any(|x| x.is_str(id))),
        _ => Err(js::type_err()),
    }
}

pub fn act(cx: &Context, a: Action) -> Result<Value, CoreError> {
    match a {
        Action::Save { id, profile, at } => {
            if id.is_empty() || at.is_empty() {
                return Ok(json!(false));
            }
            let profile = js::parse(&profile)?;
            if matches!(profile, Jv::Null) {
                // Destructuring `null` throws.
                return Err(js::type_err());
            }
            let mut all = load(cx);
            let existing = index(Some(&all), &id)?;
            if existing.as_ref().is_some_and(Jv::truthy) {
                if let (Some(old), Some(new)) = (stored_at(&existing)?, parse_iso(&at)) {
                    if old >= new {
                        return Ok(json!(false));
                    }
                }
            }
            let mut core = profile.spread();
            let avatar = core.remove("avatarBase64");
            if let Some(b) = core.get("birthday").cloned() {
                match birthday::sanitize(&b)? {
                    Jv::Null => {
                        core.remove("birthday");
                    }
                    clean => core.set("birthday", clean),
                }
            }
            if let Some(list) = core.get("absences").cloned() {
                match absence::sanitize(&list) {
                    Some(clean) => core.set("absences", Jv::Arr(clean)),
                    None => {
                        core.remove("absences");
                    }
                }
            }
            for k in SHARED_TEXT_FIELDS {
                let Some(v) = core.get(k).cloned() else { continue };
                match clean_text(&v) {
                    Some(clean) => core.set(k, clean),
                    None => {
                        core.remove(k);
                    }
                }
            }
            core.set("updatedAt", Jv::s(&at));
            js::set_member(&mut all, &id, Jv::Obj(core.clone()))?;
            if !js::write(cx, &keys::AREGOLAND_SHARED_CONTACT_PROFILES, &all.text()) {
                return Ok(json!(false));
            }
            if let Some(avatar) = avatar {
                core.set("avatarBase64", avatar);
                js::set_member(&mut all, &id, Jv::Obj(core))?;
                js::write(cx, &keys::AREGOLAND_SHARED_CONTACT_PROFILES, &all.text());
            }
            Ok(json!(true))
        }
        Action::Avatar { id, avatar, at } => {
            if id.is_empty() || at.is_empty() {
                return Ok(json!(false));
            }
            let mut all = load(cx);
            let existing = index(Some(&all), &id)?.filter(Jv::truthy);
            if let (Some(old), Some(new)) = (stored_at(&existing)?, parse_iso(&at)) {
                if old > new {
                    return Ok(json!(false));
                }
            }
            let mut next = existing.as_ref().map(Jv::spread).unwrap_or_default();
            next.set("avatarBase64", Jv::s(&avatar));
            let kept = existing.as_ref().and_then(|e| e.get("updatedAt")).filter(|v| !matches!(v, Jv::Null)).cloned();
            next.set("updatedAt", kept.unwrap_or_else(|| Jv::s(&at)));
            js::set_member(&mut all, &id, Jv::Obj(next))?;
            Ok(json!(js::write(cx, &keys::AREGOLAND_SHARED_CONTACT_PROFILES, &all.text())))
        }
        Action::Remove { id } => {
            if id.is_empty() {
                return Ok(json!(false));
            }
            let mut all = load(cx);
            if !js::has_in(&all, &id)? {
                return Ok(json!(false));
            }
            js::delete_member(&mut all, &id)?;
            Ok(json!(js::write(cx, &keys::AREGOLAND_SHARED_CONTACT_PROFILES, &all.text())))
        }
        Action::AccountDeleted { id } => {
            if id.is_empty() {
                return Ok(Value::Null);
            }
            let mut list = load_deleted(cx);
            if includes(&list, &id)? {
                return Ok(Value::Null);
            }
            if let Jv::Arr(a) = &mut list {
                a.push(Jv::s(&id));
            }
            js::write(cx, &keys::AREGOLAND_DELETED_ACCOUNT_CONTACTS, &list.text());
            Ok(Value::Null)
        }
    }
}

pub fn query(cx: &Context, q: Query) -> Result<Value, CoreError> {
    Ok(match q {
        Query::Map {} => json!(load(cx).text()),
        Query::Get { id } => match index(Some(&load(cx)), &id)? {
            None | Some(Jv::Null) => Value::Null,
            Some(p) => json!(p.text()),
        },
        Query::Deleted {} => json!(load_deleted(cx).text()),
        Query::IsDeleted { id } => {
            if id.is_empty() {
                return Ok(json!(false));
            }
            json!(includes(&load_deleted(cx), &id)?)
        }
    })
}
