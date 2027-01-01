//! A shared profile and the profiles' cards (card 4, cover 4455 piece 5455),
//! moved into the core from `src/app/lib/profile-share-guard.ts`,
//! `src/app/lib/own-profile-sync.ts`, `src/app/lib/identities/identity-card.ts`
//! and `src/app/lib/identities/identity-card-share.ts`:
//!
//! * **Who may send a `profile_share`** (1187f, S17): the claimed sender is
//!   exactly the peer of the pair room it came over — both trimmed, neither
//!   empty.
//! * **Which AL-ID is taken** (1187f): one of the right form (the web checks
//!   the form, `normalizeAlId`); with none known in any age, with one known
//!   only from a fresher profile, the same one is nothing to do.
//! * **My own profile from another own device** (483, 2943, 2941d): `null`
//!   is „Profildaten löschen"; the core data are written first with the
//!   PREVIOUS picture (a removed picture goes at once), the new picture only
//!   in a second write; the identity's name follows when it is set, and an
//!   emptied one only when the profile carries no first or last name either.
//!   The local deletion marks the withdrawal once and tells the page only
//!   when something changed. What goes to the own devices is [`own`]; the
//!   native app has no store door of its own, so [`Action::OwnTake`] writes
//!   the plan here (4476ea).
//! * **A profile's own card** (3301 U1c): the nickname trimmed, not empty, at
//!   most [`MAX_IDENTITY_NICKNAME`] UTF-16 units; the picture emptied is none;
//!   an unchanged card is no change; the Häuser bound to the profile hear the
//!   new name; the card the contacts get and its stamp.
//! * **A contact's card that came over one of my profile's rooms** (3347h):
//!   the name is never a bare device id; a card withheld as `personal`
//!   empties name and picture; a fresher card (none kept, or a newer stamp)
//!   sets the identity contact's name and stamp and the conversation's name
//!   and picture; the AL-ID by the rule above.
//!
//! Only facts cross. What stays on the web: every store (the identity list,
//! the identity contacts, the chat list, the profile, the identity's name),
//! `normalizeAlId` (NFC and the Latin script need Unicode tables the core does
//! not carry), `Date.parse` of a card's stamp, the events. Records cross as
//! JSON TEXT and go back as JSON text (member order and lone surrogates are
//! part of what is stored). Where today's JavaScript threw a `TypeError`, the
//! core refuses with [`js::TYPE_ERROR`].

use serde_json::{json, Value};

use super::{absence, birthday, js};
use crate::doors::keys;
use crate::jsv::jv::{Jv, U16};
use crate::jsv::text::trim;
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

/// Longest nickname a profile can carry (a display, not an essay).
pub const MAX_IDENTITY_NICKNAME: usize = 60;
/// `HAUS_KIND` of `identities/haus-identity.ts`: the binding kind of a Haus.
pub const HAUS_KIND: &str = "haus";
/// `new Date(0).toISOString()`.
const EPOCH_ISO: &str = "1970-01-01T00:00:00.000Z";

#[derive(Debug, Clone)]
pub enum Query {
    /// `isProfileShareSenderAuthorized({transportPeer, claimedSender})`.
    Sender { peer: Option<String>, claimed: Option<String> },
    /// `acceptSharedAlId` — `incoming` already through `normalizeAlId`.
    AlId { incoming: Option<String>, known: Option<String>, fresher: bool },
    /// `loadOwnProfile()`: the stored profile as the own devices get it (JSON
    /// text, `null` for none); `name` = the identity's stored name.
    Own { stored: Option<String>, name: String },
    /// `applyProfile(value)` — `value` and the stored profile as JSON text.
    OwnApply { value: Option<String>, previous: Option<String> },
    /// `clearOwnProfileLocally`: what follows the removal.
    OwnClear { withdrawn: bool, name_cleared: bool },
    /// `setIdentityCard`: the record's card and the asked change (JSON text).
    CardEdit { record: String, card: String },
    /// The Häuser bound to an identity (`listBindings()` as JSON text).
    CardHouses { identity: String, bindings: String },
    /// `identityCardShare(record)` (JSON text, `null` for none).
    CardShare { record: String },
    /// `identityCardAt(record)`.
    CardAt { record: String },
    /// `cardName(profile)` (JSON text, absent = `undefined`).
    CardName { profile: Option<String> },
    /// `applyCardToIdentity`: the kept identity contact, the card, the
    /// card's AL-ID through `normalizeAlId`, both stamps through
    /// `Date.parse`, the conversation's row.
    CardApply { known: Option<String>, share: String, al_id: Option<String>, share_at: f64, known_at: f64, row: Option<String> },
}

#[derive(Debug, Clone)]
pub enum Action {
    /// `applyProfile(value)` with its writes, for a caller without a store
    /// door (4476ea): `{stored}` — `false` = the store refused, it comes again
    /// — with `clear` (the identity's name goes too) or `takeName` and `name`
    /// (JSON text) for the identity's record.
    OwnTake { value: String },
}

pub fn action_of(op: &str, m: &mut Members) -> Result<Action, String> {
    Ok(match op {
        "ownTake" => Action::OwnTake { value: m.string("value")? },
        other => return Err(format!("people action: unknown variant `profileShare.{other}`")),
    })
}

pub fn query_of(q: &str, m: &mut Members) -> Result<Query, String> {
    Ok(match q {
        "own" => Query::Own { stored: m.opt_string("stored")?, name: m.string("name")? },
        "sender" => Query::Sender { peer: m.opt_string("peer")?, claimed: m.opt_string("claimed")? },
        "alId" => Query::AlId { incoming: m.opt_string("incoming")?, known: m.opt_string("known")?, fresher: m.bool("fresher")? },
        "ownApply" => Query::OwnApply { value: m.opt_string("value")?, previous: m.opt_string("previous")? },
        "ownClear" => Query::OwnClear { withdrawn: m.bool("withdrawn")?, name_cleared: m.bool("nameCleared")? },
        "cardEdit" => Query::CardEdit { record: m.string("record")?, card: m.string("card")? },
        "cardHouses" => Query::CardHouses { identity: m.string("identity")?, bindings: m.string("bindings")? },
        "cardShare" => Query::CardShare { record: m.string("record")? },
        "cardAt" => Query::CardAt { record: m.string("record")? },
        "cardName" => Query::CardName { profile: m.opt_string("profile")? },
        "cardApply" => Query::CardApply {
            known: m.opt_string("known")?,
            share: m.string("share")?,
            al_id: m.opt_string("alId")?,
            share_at: m.number("shareAt")?,
            known_at: m.number("knownAt")?,
            row: m.opt_string("row")?,
        },
        other => return Err(format!("people query: unknown variant `profileShare.{other}`")),
    })
}

fn parse(text: &str) -> Result<Jv, CoreError> {
    Jv::parse(text).ok_or_else(|| CoreError::Format("profile share: a record is no JSON".into()))
}

fn u16s(s: &str) -> U16 {
    s.encode_utf16().collect()
}

/// `args.x?.trim()` of a string, `""` for none.
fn trimmed(s: Option<&str>) -> U16 {
    s.map(|s| trim(&u16s(s)).to_vec()).unwrap_or_default()
}

/// `normalizeAlId`'s answer against the known one: the AL-ID to take, if any.
pub fn accept_al_id(incoming: Option<&str>, known: &[u16], fresher: bool) -> Option<String> {
    let incoming = incoming?;
    if known.is_empty() {
        return Some(incoming.to_string());
    }
    if known.iter().copied().eq(incoming.encode_utf16()) {
        return None;
    }
    fresher.then(|| incoming.to_string())
}

/// `isDeviceId(v)` of a value that is there: a non-string has no `trim`.
fn device_id(v: &Jv) -> Result<bool, CoreError> {
    match v {
        Jv::Str(s) => Ok(crate::cards::account::identity::is_device_id(s)),
        _ => Err(js::type_err()),
    }
}

/// `cardName(profile)`: the display name, else the nickname — never a bare
/// device id; `""` for none.
fn card_name(profile: Option<&Jv>) -> Result<Jv, CoreError> {
    let Some(p) = profile.filter(|p| p.truthy()) else { return Ok(Jv::s("")) };
    for k in ["displayName", "nickname"] {
        if let Some(v) = p.get(k).filter(|v| v.truthy()) {
            if !device_id(v)? {
                return Ok(v.clone());
            }
        }
    }
    Ok(Jv::s(""))
}

/// `String(v ?? "")`.
fn js_string(v: Option<&Jv>) -> U16 {
    fn of(v: &Jv) -> U16 {
        match v {
            Jv::Null => Vec::new(),
            Jv::Bool(b) => u16s(if *b { "true" } else { "false" }),
            Jv::Num(n) => u16s(&crate::js::js_num(*n)),
            Jv::Str(s) => s.clone(),
            Jv::Arr(a) => {
                let mut out = Vec::new();
                for (i, x) in a.iter().enumerate() {
                    if i > 0 {
                        out.push(b',' as u16);
                    }
                    out.extend(of(x));
                }
                out
            }
            Jv::Obj(_) => u16s("[object Object]"),
        }
    }
    v.map(of).unwrap_or_default()
}

/// `loadOwnProfile()`: every member the own devices know, a missing one empty.
/// `birthdayPrecision` goes along for a device that knows only the old levels.
pub fn own(stored: Option<&str>, name: &str) -> Result<Jv, CoreError> {
    let Some(p) = stored.and_then(Jv::parse).filter(|p| matches!(p, Jv::Obj(_) | Jv::Arr(_))) else { return Ok(Jv::Null) };
    let text = |k: &str, none: &str| match p.get(k) {
        Some(s @ Jv::Str(_)) => s.clone(),
        _ => Jv::s(none),
    };
    let list = |k: &str| match p.get(k) {
        Some(a @ Jv::Arr(_)) => a.clone(),
        _ => Jv::Arr(Vec::new()),
    };
    let any = |k: &str| p.get(k).cloned().unwrap_or(Jv::Null);
    let parts = Jv::from_value(&birthday::parts(&any("birthdayParts"), &any("birthdayPrecision")));
    let precision = birthday::legacy(&parts)?;
    let units = birthday::units(&any("birthdayAgeUnits"))?.into_iter().map(Jv::s).collect();
    let mut o = Jv::obj();
    for k in ["firstName", "lastName", "nickname", "status", "birthday"] {
        o.set(k, text(k, ""));
    }
    o.set("birthdayVisibility", text("birthdayVisibility", "none"));
    o.set("birthdayParts", parts);
    o.set("birthdayAgeUnits", Jv::Arr(units));
    o.set("birthdayPrecision", Jv::s(precision));
    for k in ["socialLinks", "addresses", "contactEntries"] {
        o.set(k, list(k));
    }
    o.set("avatarBase64", p.get("avatarBase64").filter(|a| matches!(a, Jv::Str(_))).cloned().unwrap_or(Jv::Null));
    o.set("displayName", Jv::s(name));
    o.set("absences", Jv::Arr(absence::read_own(&any("absences"))));
    Ok(Jv::Obj(o))
}

/// [`Action::OwnTake`]. The stamps are those the web keeps for sharing with
/// the contacts: a change raises `aregoland_profile_updated_at` and lifts an
/// earlier withdrawal, a deletion marks the withdrawal once.
pub fn act(cx: &Context, a: Action) -> Result<Value, CoreError> {
    let Action::OwnTake { value } = a;
    let previous = js::read(cx, &keys::AREGOLAND_PROFILE);
    let plan = own_apply(Some(&value), previous.as_deref())?;
    let now = crate::js::iso(cx.clock.now());
    if plan.get("clear").is_some() {
        let withdrawn = previous.is_none_or(|p| p.is_empty()) && js::read(cx, &keys::AREGOLAND_PROFILE_DELETED_AT).is_some();
        if !withdrawn {
            // The mark first: a profile gone without it would never be withdrawn.
            if !js::write(cx, &keys::AREGOLAND_PROFILE_DELETED_AT, &now) {
                return Ok(json!({ "stored": false }));
            }
            js::write(cx, &keys::AREGOLAND_PROFILE_UPDATED_AT, &now);
        }
        js::drop(cx, &keys::AREGOLAND_PROFILE);
        return Ok(json!({ "stored": true, "clear": true }));
    }
    let Some(writes) = plan.get("writes").and_then(Value::as_array) else { return Ok(json!({ "stored": true })) };
    for w in writes.iter().filter_map(Value::as_str) {
        if !js::write(cx, &keys::AREGOLAND_PROFILE, w) {
            return Ok(json!({ "stored": false }));
        }
    }
    js::write(cx, &keys::AREGOLAND_PROFILE_UPDATED_AT, &now);
    js::drop(cx, &keys::AREGOLAND_PROFILE_DELETED_AT);
    Ok(json!({ "stored": true, "takeName": plan["takeName"], "name": plan["name"] }))
}

/// `applyProfile(value)`'s plan.
fn own_apply(value: Option<&str>, previous: Option<&str>) -> Result<Value, CoreError> {
    let Some(value) = value else { return Ok(json!({ "skip": true })) };
    let value = parse(value)?;
    let profile = match &value {
        Jv::Null => return Ok(json!({ "clear": true })),
        Jv::Obj(_) | Jv::Arr(_) => value,
        _ => return Ok(json!({ "skip": true })),
    };
    // `const { avatarBase64, displayName, ...core } = profile`.
    let avatar = profile.get("avatarBase64").cloned();
    let display = profile.get("displayName").cloned();
    let mut core = profile.spread();
    core.remove("avatarBase64");
    core.remove("displayName");
    // The previous picture: only a stored string counts (a broken store reads as none).
    let previous_avatar = previous
        .or(Some("{}"))
        .and_then(Jv::parse)
        .and_then(|p| match p.get("avatarBase64") {
            Some(Jv::Str(s)) => Some(Jv::Str(s.clone())),
            _ => None,
        });
    let avatar_truthy = avatar.as_ref().is_some_and(Jv::truthy);
    let mut first = core.clone();
    first.set("avatarBase64", if avatar_truthy { previous_avatar.clone().unwrap_or(Jv::Null) } else { Jv::Null });
    let mut writes = vec![Jv::Obj(first).text()];
    if avatar_truthy && !js::same(avatar.as_ref(), previous_avatar.as_ref()) {
        let mut second = core.clone();
        second.set("avatarBase64", avatar.clone().unwrap_or(Jv::Null));
        writes.push(Jv::Obj(second).text());
    }
    let names_cleared = display.as_ref().is_some_and(|d| d.is_str(""))
        && trim(&js_string(core.get("firstName"))).is_empty()
        && trim(&js_string(core.get("lastName"))).is_empty();
    let take = display.as_ref().is_some_and(Jv::truthy) || names_cleared;
    Ok(json!({
        "writes": writes,
        "takeName": take,
        "name": if take { Value::String(display.map(|d| d.text()).unwrap_or_default()) } else { Value::Null },
    }))
}

/// `setIdentityCard`'s decision: `{take: false}`, `{same: true}` or the new
/// `{nickname, avatar}` (as JSON text: the nickname is kept as typed).
fn card_edit(record: &Jv, card: &Jv) -> Result<Value, CoreError> {
    if !record.is_obj() {
        return Ok(json!({ "take": false }));
    }
    let nickname = match card.get("nickname") {
        None => record.get("nickname").cloned().unwrap_or(Jv::Null),
        Some(Jv::Str(s)) => Jv::Str(trim(s).to_vec()),
        Some(_) => return Err(js::type_err()),
    };
    let too_long = match &nickname {
        Jv::Str(s) => s.len() > MAX_IDENTITY_NICKNAME,
        Jv::Arr(a) => a.len() > MAX_IDENTITY_NICKNAME,
        _ => false,
    };
    if !nickname.truthy() || too_long {
        return Ok(json!({ "take": false }));
    }
    let avatar = match card.get("avatar") {
        None => record.get("avatar").cloned(),
        Some(a) => Some(if a.truthy() { a.clone() } else { Jv::Null }),
    };
    if js::same(Some(&nickname), record.get("nickname")) && js::same(avatar.as_ref(), record.get("avatar")) {
        return Ok(json!({ "same": true }));
    }
    let mut out = Jv::obj();
    out.set("nickname", nickname);
    if let Some(a) = avatar {
        out.set("avatar", a);
    }
    Ok(json!({ "card": Jv::Obj(out).text() }))
}

/// The refs of the Häuser bound to the identity, in the bindings' order.
fn card_houses(identity: &str, bindings: &Jv) -> Vec<Value> {
    let Jv::Arr(list) = bindings else { return Vec::new() };
    list.iter()
        .filter(|b| b.get("identityId").is_some_and(|i| i.is_str(identity)) && b.get("kind").is_some_and(|k| k.is_str(HAUS_KIND)))
        .filter_map(|b| b.get("ref").map(Jv::to_value))
        .collect()
}

/// `identityCardShare(record)`: what the profile's contacts get.
fn card_share(record: &Jv) -> Jv {
    if !record.truthy() {
        return Jv::Null;
    }
    let mut out = Jv::obj();
    let nickname = record.get("nickname").cloned();
    if let Some(n) = &nickname {
        out.set("displayName", n.clone());
        out.set("nickname", n.clone());
    }
    if let Some(a) = record.get("avatar") {
        out.set("avatarBase64", a.clone());
    }
    if let Some(a) = record.get("alId").filter(|a| a.truthy()) {
        out.set("alId", a.clone());
    }
    let fields = record.get("fields").filter(|f| !matches!(f, Jv::Null));
    if let Some(f) = fields {
        for (k, v) in f.spread().iter() {
            out.set(k, v.clone());
        }
    }
    Jv::Obj(out)
}

/// `identityCardAt(record)`: the card's stamp, else the record's, else epoch.
fn card_at(record: &Jv) -> Value {
    for k in ["cardAt", "createdAt"] {
        if let Some(v) = record.get(k).filter(|v| v.truthy()) {
            return v.to_value();
        }
    }
    Value::String(EPOCH_ISO.into())
}

/// `applyCardToIdentity`'s plan: `{skip}` without a profile; else whether the
/// card is fresher, the identity contact to save (`null` = unchanged) and
/// whether its name or AL-ID changed, the conversation's new name and picture
/// (`null` = unchanged or not fresher).
fn card_apply(known: Option<&Jv>, share: &Jv, al_id: Option<&str>, share_at: f64, known_at: f64, row: Option<&Jv>) -> Result<Value, CoreError> {
    let Some(profile) = share.prop("profile").map_err(|_| js::type_err())?.filter(|p| p.truthy()) else { return Ok(json!({ "skip": true })) };
    let known = known.filter(|k| !matches!(k, Jv::Null));
    let known_card_at = known.and_then(|k| k.get("cardAt"));
    let fresher = !known_card_at.is_some_and(Jv::truthy) || share_at > known_at;
    let withheld = matches!(profile.get("withheld"), Some(Jv::Arr(a)) if a.iter().any(|x| x.is_str("personal")));
    let name = if withheld { Jv::s("") } else { card_name(Some(profile))? };
    // `known?.trim()` is read only past a usable incoming one.
    let take_al_id = match al_id {
        None => None,
        Some(incoming) => {
            let known_al_id = match known.and_then(|k| k.get("alId")) {
                None | Some(Jv::Null) => Vec::new(),
                Some(Jv::Str(s)) => trim(s).to_vec(),
                Some(_) => return Err(js::type_err()),
            };
            accept_al_id(Some(incoming), &known_al_id, fresher)
        }
    };
    let mut contact = Value::Null;
    let mut named = false;
    if let Some(k) = known {
        let mut next = k.spread();
        // A member the spread copied is the same value (`===` holds even for
        // an object); only a member set here can differ.
        let mut set: Vec<&str> = Vec::new();
        if fresher {
            if withheld || name.truthy() {
                next.set("displayName", name.clone());
                set.push("displayName");
            }
            if let Some(at) = share.get("updatedAt").filter(|a| a.truthy()) {
                next.set("cardAt", at.clone());
                set.push("cardAt");
            }
        }
        if let Some(a) = &take_al_id {
            next.set("alId", Jv::s(a));
            set.push("alId");
        }
        let moved = |key: &str| set.contains(&key) && !js::same(next.get(key), k.get(key));
        if moved("displayName") || moved("cardAt") || moved("alId") {
            named = moved("displayName") || moved("alId");
            contact = Value::String(Jv::Obj(next).text());
        }
    }
    let mut chat = Value::Null;
    if fresher {
        if let Some(r) = row.filter(|r| !matches!(r, Jv::Null)) {
            let row_name = r.get("name");
            let row_avatar = r.get("avatarUrl");
            // `(name || row.name)`, `(avatar ?? row.avatarUrl)`: the row's own value is the same value.
            let (next_name, name_own) = if withheld { (Some(Jv::s("")), false) } else if name.truthy() { (Some(name.clone()), false) } else { (row_name.cloned(), true) };
            let (next_avatar, avatar_own) = if withheld {
                (Some(Jv::s("")), false)
            } else {
                match profile.get("avatarBase64") {
                    None | Some(Jv::Null) => (row_avatar.cloned(), true),
                    Some(a) => (Some(a.clone()), false),
                }
            };
            let name_moved = !name_own && !js::same(next_name.as_ref(), row_name);
            let avatar_moved = !avatar_own && !js::same(next_avatar.as_ref(), row_avatar);
            if name_moved || avatar_moved {
                let mut o = Jv::obj();
                if let Some(n) = next_name {
                    o.set("name", n);
                }
                if let Some(a) = next_avatar {
                    o.set("avatarUrl", a);
                }
                chat = Value::String(Jv::Obj(o).text());
            }
        }
    }
    Ok(json!({ "fresher": fresher, "contact": contact, "named": named, "chat": chat }))
}

pub fn query(q: Query) -> Result<Value, CoreError> {
    Ok(match q {
        Query::Sender { peer, claimed } => {
            let (p, c) = (trimmed(peer.as_deref()), trimmed(claimed.as_deref()));
            json!(!p.is_empty() && !c.is_empty() && p == c)
        }
        Query::AlId { incoming, known, fresher } => json!(accept_al_id(incoming.as_deref(), &trimmed(known.as_deref()), fresher)),
        Query::Own { stored, name } => json!(own(stored.as_deref(), &name)?.text()),
        Query::OwnApply { value, previous } => own_apply(value.as_deref(), previous.as_deref())?,
        Query::OwnClear { withdrawn, name_cleared } => {
            if withdrawn && !name_cleared {
                json!({ "mark": false, "dispatch": false })
            } else {
                json!({ "mark": !withdrawn, "dispatch": true })
            }
        }
        Query::CardEdit { record, card } => card_edit(&parse(&record)?, &parse(&card)?)?,
        Query::CardHouses { identity, bindings } => Value::Array(card_houses(&identity, &parse(&bindings)?)),
        Query::CardShare { record } => Value::String(card_share(&parse(&record)?).text()),
        Query::CardAt { record } => card_at(&parse(&record)?),
        Query::CardName { profile } => {
            let p = profile.as_deref().map(parse).transpose()?;
            Value::String(card_name(p.as_ref())?.text())
        }
        Query::CardApply { known, share, al_id, share_at, known_at, row } => {
            let known = known.as_deref().map(parse).transpose()?;
            let row = row.as_deref().map(parse).transpose()?;
            card_apply(known.as_ref(), &parse(&share)?, al_id.as_deref(), share_at, known_at, row.as_ref())?
        }
    })
}
