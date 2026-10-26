//! The contact store `aregoland_contacts` and the nonce ledger
//! `aregoland_used_nonces` (card 4), moved into the core from
//! `src/app/auth/contacts.ts` (3882a). The web file is the adapter since;
//! its comments keep the history of each rule, this file keeps the rules.
//!
//! **One door for every way in.** A contact comes from a QR code, a short
//! code, a share link, a contact request, sym pairing, two contact_reverse
//! branches, a device list, the own-devices distributor and a cloud restore
//! (which writes the raw key and passes only the reading half). So the two
//! cleanings stand at the store and not at the ways:
//!
//! * the display name is never a device id (1187) and never the AL-ID (3336)
//!   — such a name is stored empty, the name cascade falls back on its own;
//!   stored names of that kind are healed once when the list is read;
//! * an account key without its certificate is none (1559): read and save
//!   drop the key, the entry stays.
//!
//! **What a save decides** (`saveContact` / the distributor's upsert): never
//! the own device (428), never a device of the own account (539a), never what
//! a tombstone covers (370: the adapter then removes a stale copy), and
//! last-write-wins on `addedAt`. A bound account key is kept against a newer
//! entry (635, trust on first use) — unless it is retired and the new one is
//! not (1843): the key and its certificate travel as a pair.
//!
//! What stays on the web: the distributor (`syncUpsert`/`syncRemove`, the
//! tombstones it keeps), the removal's companions (call grants, delivery
//! orders, person queues, Olm sessions, rosters, guardian targets, the notes
//! are this card's — the adapter calls them), the change event, the guardian
//! diagnose probe. Their answers come in with each call: my device id (card
//! 2), my account's devices, the tombstone time, and — asked for only when a
//! rule reaches it (`{need}`) — which account keys are retired (the lineage
//! memo is the session's, WebCrypto fingerprints).

use serde_json::{json, Value};

use super::js::{self, prop, truthy};
use crate::doors::keys;
use crate::formats::account::is_device_id;
use crate::js::JsObject;
use crate::jsv::jv::{lossy, Jv, U16};
use crate::viewmodel::{Context, CoreError};

/// Most nonces kept (oldest dropped first).
pub const NONCES_MAX: usize = 200;

#[derive(Debug, Clone)]
pub enum ContactsAction {
    /// `saveContact(contact)` and the distributor's upsert: the contact as
    /// JSON text with `Object.keys(contact)` (a member set to `undefined`
    /// keeps its place for the name the store writes). `retired`: the
    /// account keys (JSON text each) the adapter found retired, `None` until
    /// the core asked (`{need}`).
    Save { contact: String, keys: Option<Vec<String>>, me: Option<String>, own: Vec<String>, tomb: f64, retired: Option<Vec<String>> },
    /// The store part of `internalRemoveContact`.
    Remove { id: Option<String>, me: Option<String> },
    /// `updateContactDisplayName(id, name)` — the name as JSON text (a
    /// person's text may hold half a surrogate pair; absent = `undefined`).
    UpdateName { id: Option<String>, name: Option<String>, me: Option<String> },
    /// `clearContactDisplayName(id)`.
    ClearName { id: Option<String>, me: Option<String> },
    /// `updateContactAlId(id, alId)`.
    UpdateAlId { id: Option<String>, al_id: Option<String>, me: Option<String> },
    /// `bindContactAccountKey(id, jwk, cert)` — the key as JSON text.
    BindKey { id: Option<String>, jwk: Option<String>, cert: Option<String>, me: Option<String> },
    /// The one write of the loader's heal (asked for by `list`).
    Heal {},
    /// `markNonceUsed(nonce)`.
    MarkNonce { nonce: String },
}

#[derive(Debug, Clone)]
pub enum ContactsQuery {
    /// `loadContacts()`: `{list, heal}` — `heal` = a stored name needs its
    /// one write (the adapter then acts `heal`; a question writes nothing).
    List { me: Option<String> },
    /// `isNonceUsed(nonce)`.
    NonceUsed { nonce: String },
}

/// The name a contact may show (1187, 3336): trimmed; empty when it is a
/// device id (its own or any) or its AL-ID.
fn displayable(device_id: Option<&Jv>, display_name: Option<&Jv>, al_id: Option<&Jv>) -> Result<U16, CoreError> {
    // `displayName?.trim() ?? ''`: a non-string throws.
    let name = match display_name {
        None | Some(Jv::Null) => Vec::new(),
        Some(Jv::Str(s)) => js::trim(s),
        Some(_) => return Err(js::type_err()),
    };
    if name.is_empty() || js::as_str(device_id) == Some(name.as_slice()) || is_device_id(&lossy(&name)) {
        return Ok(Vec::new());
    }
    if truthy(al_id) {
        let al = js::as_str(al_id).ok_or_else(js::type_err)?;
        if name == js::trim(al) {
            return Ok(Vec::new());
        }
    }
    Ok(name)
}

/// `withProvenAnchor` (1559): an account key without its certificate goes.
fn with_proven_anchor(c: Jv) -> Jv {
    match c {
        Jv::Obj(mut o) if truthy(o.get("accountKeyJwk")) && !truthy(o.get("accountKeyCert")) => {
            o.remove("accountKeyJwk");
            Jv::Obj(o)
        }
        other => other,
    }
}

/// The stored list after `JSON.parse`, healed: `(list, heal needed)`;
/// `None` where `loadContacts` caught a throw (it answers `[]`).
fn healed(cx: &Context) -> Option<(Vec<Jv>, bool)> {
    let raw = js::read(cx, &keys::AREGOLAND_CONTACTS).unwrap_or_else(|| "[]".into());
    let items = match js::parse_stored(&raw)? {
        Jv::Arr(items) => items,
        _ => Vec::new(),
    };
    let mut changed = false;
    let mut out = Vec::with_capacity(items.len());
    for c in &items {
        let name = displayable(prop(Some(c), "deviceId").ok()?, prop(Some(c), "displayName").ok()?, prop(Some(c), "alId").ok()?).ok()?;
        if js::as_str(prop(Some(c), "displayName").ok()?) == Some(name.as_slice()) {
            out.push(c.clone());
        } else {
            changed = true;
            out.push(js::with_member(c, "displayName", Jv::Str(name)));
        }
    }
    Some((out, changed))
}

/// The loaded list from a healed one: anchors proven, the own entry out (428).
fn loaded(list: Vec<Jv>, me: Option<&str>) -> Vec<Jv> {
    list.into_iter()
        .map(with_proven_anchor)
        .filter(|c| match me {
            Some(me) => !js::is_text(c.get("deviceId"), me),
            None => true,
        })
        .collect()
}

/// `loadContacts()` inside an action: the heal writes here.
fn load(cx: &Context, me: Option<&str>) -> Vec<Jv> {
    let Some((list, changed)) = healed(cx) else { return Vec::new() };
    if changed {
        js::write(cx, &keys::AREGOLAND_CONTACTS, &Jv::Arr(list.clone()).text());
    }
    loaded(list, me)
}

/// `loadContacts()` for a question: nothing written.
pub fn list(cx: &Context, me: Option<&str>) -> (Vec<Jv>, bool) {
    match healed(cx) {
        Some((list, changed)) => (loaded(list, me), changed),
        None => (Vec::new(), false),
    }
}

fn persist(cx: &Context, list: Vec<Jv>) {
    // The answer does not hang on it (the web's `persistContacts` neither).
    js::write(cx, &keys::AREGOLAND_CONTACTS, &Jv::Arr(list).text());
}

fn find(list: &[Jv], id: Option<&Jv>) -> Option<usize> {
    list.iter().position(|c| js::same(c.get("deviceId"), id))
}

fn me_of(me: &Option<String>) -> Option<&str> {
    me.as_deref().filter(|m| !m.is_empty())
}

/// A caller's contact while it is saved: its members in the caller's order,
/// `None` = a member set to `undefined` (it holds its place for a later
/// write of the same member; `JSON.stringify` leaves it out).
type Rec = JsObject<Option<Jv>>;

fn rec_get<'a>(r: &'a Rec, k: &str) -> Option<&'a Jv> {
    r.get(k).and_then(Option::as_ref)
}

fn rec_jv(r: &Rec) -> Jv {
    let mut o = JsObject::new();
    for (k, v) in r.iter() {
        if let Some(v) = v {
            o.set(k, v.clone());
        }
    }
    Jv::Obj(o)
}

/// The caller's value as the adapter hands it: its JSON text and, for an
/// object, `Object.keys` (members whose value is `undefined` are in the keys
/// only). Anything but an object is spread (`{...v}`) by the first write.
fn rec_of(text: &str, keys: Option<&[String]>) -> Result<Rec, CoreError> {
    let v = js::parse(text)?;
    let mut r = Rec::new();
    match (&v, keys) {
        (Jv::Null, _) => return Err(js::type_err()),
        (Jv::Obj(o), Some(keys)) => {
            for k in keys {
                r.set(k, o.get(k).cloned());
            }
            for (k, x) in o.iter() {
                if !r.contains(k) {
                    r.set(k, Some(x.clone()));
                }
            }
        }
        _ => {
            for (k, x) in v.spread().iter() {
                r.set(k, Some(x.clone()));
            }
        }
    }
    Ok(r)
}

/// `withDisplayableName` on the caller's contact.
fn rec_displayable(r: &Rec) -> Result<Rec, CoreError> {
    let name = displayable(rec_get(r, "deviceId"), rec_get(r, "displayName"), rec_get(r, "alId"))?;
    let mut out = r.clone();
    if js::as_str(rec_get(r, "displayName")) != Some(name.as_slice()) {
        out.set("displayName", Some(Jv::Str(name)));
    }
    Ok(out)
}

/// `withProvenAnchor` on the caller's contact.
fn rec_proven(mut r: Rec) -> Rec {
    if truthy(rec_get(&r, "accountKeyJwk")) && !truthy(rec_get(&r, "accountKeyCert")) {
        r.remove("accountKeyJwk");
    }
    r
}

fn save(cx: &Context, contact: &str, keys: Option<&[String]>, me: Option<&str>, own: &[String], tomb: f64, retired: Option<&[String]>) -> Result<Value, CoreError> {
    // `saveContact`: cleaned stored AND cleaned mirrored (1187).
    let clean = rec_displayable(&rec_of(contact, keys)?)?;
    let answer = |stored: bool, why: Option<&str>| json!({ "stored": stored, "why": why, "clean": rec_jv(&clean).text() });
    let c = rec_proven(rec_displayable(&clean)?);
    let id = rec_get(&c, "deviceId");
    if me.is_some_and(|me| js::is_text(id, me)) {
        return Ok(answer(false, Some("self")));
    }
    if own.iter().any(|o| js::is_text(id, o)) {
        return Ok(answer(false, Some("own_account")));
    }
    let ts = js::date_ms(rec_get(&c, "addedAt")).unwrap_or(0.0);
    if tomb > 0.0 && tomb >= ts {
        // The adapter removes a stale local copy (`internalRemoveContact`).
        return Ok(answer(false, Some("tombstone")));
    }
    let mut all = load(cx, me);
    match find(&all, id) {
        Some(idx) => {
            // Last write wins on `addedAt`; NaN on either side compares false.
            if let (Some(old), Some(new)) = (js::date_ms(all[idx].get("addedAt")), js::date_ms(rec_get(&c, "addedAt"))) {
                if old >= new {
                    return Ok(answer(false, Some("older")));
                }
            }
            let old_key = all[idx].get("accountKeyJwk").filter(|k| k.truthy());
            let new_key = rec_get(&c, "accountKeyJwk").filter(|k| k.truthy());
            // Which keys the rule asks about — only those it reaches.
            let asked: Vec<String> = old_key.into_iter().chain(new_key).map(Jv::text).collect();
            if !asked.is_empty() && retired.is_none() {
                return Ok(json!({ "need": asked }));
            }
            let is_retired = |k: &Jv| retired.unwrap_or(&[]).iter().any(|t| *t == k.text());
            let old_retired = old_key.is_some_and(is_retired);
            let new_usable = new_key.is_some_and(|k| !is_retired(k));
            let (kept_key, kept_cert) = if old_key.is_some() && !(old_retired && new_usable) {
                (all[idx].get("accountKeyJwk").cloned(), all[idx].get("accountKeyCert").cloned())
            } else {
                (rec_get(&c, "accountKeyJwk").cloned(), rec_get(&c, "accountKeyCert").cloned())
            };
            let next = match kept_key.filter(|k| k.truthy()) {
                Some(key) => {
                    let mut o = c.clone();
                    o.set("accountKeyJwk", Some(key));
                    o.set("accountKeyCert", kept_cert);
                    rec_jv(&o)
                }
                None => rec_jv(&c),
            };
            all[idx] = next;
        }
        None => all.push(rec_jv(&c)),
    }
    // A legitimate (younger) re-add overtakes the old tombstone: the
    // adapter clears it on `stored`.
    persist(cx, all);
    Ok(answer(true, None))
}

/// `updateContactDisplayName` etc.: the record at `id` in the loaded list.
fn at(cx: &Context, id: &Option<String>, me: Option<&str>) -> (Vec<Jv>, Option<usize>) {
    let all = load(cx, me);
    let idx = find(&all, id.as_deref().map(Jv::s).as_ref());
    (all, idx)
}

pub fn act(cx: &Context, a: ContactsAction) -> Result<Value, CoreError> {
    match a {
        ContactsAction::Save { contact, keys, me, own, tomb, retired } => save(cx, &contact, keys.as_deref(), me_of(&me), &own, tomb, retired.as_deref()),
        ContactsAction::Remove { id, me } => {
            let all = load(cx, me_of(&me));
            let id = id.map(|i| Jv::s(&i));
            let before = all.len();
            let filtered: Vec<Jv> = all.into_iter().filter(|c| !js::same(c.get("deviceId"), id.as_ref())).collect();
            if filtered.len() == before {
                return Ok(json!(false));
            }
            persist(cx, filtered);
            Ok(json!(true))
        }
        ContactsAction::UpdateName { id, name, me } => {
            // A name that is no name is no update — it would delete the one there.
            if id.as_deref().unwrap_or("").is_empty() {
                return Ok(json!(false));
            }
            let (mut all, idx) = at(cx, &id, me_of(&me));
            let al = idx.and_then(|i| all[i].get("alId").cloned());
            let did = id.as_deref().map(Jv::s);
            let name = name.map(|t| js::parse(&t)).transpose()?;
            let name = displayable(did.as_ref(), name.as_ref(), al.as_ref())?;
            if name.is_empty() {
                return Ok(json!(false));
            }
            let Some(i) = idx else { return Ok(json!(false)) };
            if js::as_str(all[i].get("displayName")) == Some(name.as_slice()) {
                return Ok(json!(false));
            }
            all[i] = js::with_member(&all[i], "displayName", Jv::Str(name));
            persist(cx, all);
            Ok(json!(true))
        }
        ContactsAction::ClearName { id, me } => {
            if id.as_deref().unwrap_or("").is_empty() {
                return Ok(json!(false));
            }
            let (mut all, idx) = at(cx, &id, me_of(&me));
            let Some(i) = idx.filter(|i| truthy(all[*i].get("displayName"))) else { return Ok(json!(false)) };
            all[i] = js::with_member(&all[i], "displayName", Jv::s(""));
            persist(cx, all);
            Ok(json!(true))
        }
        ContactsAction::UpdateAlId { id, al_id, me } => {
            let al = al_id.unwrap_or_default();
            if id.as_deref().unwrap_or("").is_empty() || al.is_empty() {
                return Ok(json!(false));
            }
            let (mut all, idx) = at(cx, &id, me_of(&me));
            let Some(i) = idx.filter(|i| !js::is_text(all[*i].get("alId"), &al)) else { return Ok(json!(false)) };
            all[i] = js::with_member(&all[i], "alId", Jv::s(&al));
            persist(cx, all);
            Ok(json!(true))
        }
        ContactsAction::BindKey { id, jwk, cert, me } => {
            // 1559: without a certificate nothing is bound.
            let key = jwk.map(|t| js::parse(&t)).transpose()?;
            let cert = cert.unwrap_or_default();
            if id.as_deref().unwrap_or("").is_empty() || !truthy(key.as_ref()) || cert.is_empty() {
                return Ok(json!(false));
            }
            let (mut all, idx) = at(cx, &id, me_of(&me));
            // Unknown, or bound already (trust on first use).
            let Some(i) = idx.filter(|i| !truthy(all[*i].get("accountKeyJwk"))) else { return Ok(json!(false)) };
            let mut o = all[i].spread();
            o.set("accountKeyJwk", key.expect("checked truthy"));
            o.set("accountKeyCert", Jv::s(&cert));
            all[i] = Jv::Obj(o);
            persist(cx, all);
            Ok(json!(true))
        }
        ContactsAction::Heal {} => {
            if let Some((list, true)) = healed(cx) {
                js::write(cx, &keys::AREGOLAND_CONTACTS, &Jv::Arr(list).text());
            }
            Ok(Value::Null)
        }
        ContactsAction::MarkNonce { nonce } => {
            let mut used = used_nonces(cx);
            used.push(Jv::s(&nonce));
            if used.len() > NONCES_MAX {
                used.drain(..used.len() - NONCES_MAX);
            }
            js::write(cx, &keys::AREGOLAND_USED_NONCES, &Jv::Arr(used).text());
            Ok(Value::Null)
        }
    }
}

/// The spent nonces — a broken stand counts as empty (2943), only strings.
fn used_nonces(cx: &Context) -> Vec<Jv> {
    match js::read(cx, &keys::AREGOLAND_USED_NONCES).as_deref().map(js::parse_stored).unwrap_or(Some(Jv::Arr(Vec::new()))) {
        Some(Jv::Arr(items)) => items.into_iter().filter(|x| matches!(x, Jv::Str(_))).collect(),
        _ => Vec::new(),
    }
}

pub fn query(cx: &Context, q: ContactsQuery) -> Result<Value, CoreError> {
    Ok(match q {
        ContactsQuery::List { me } => {
            let (list, heal) = list(cx, me_of(&me));
            json!({ "list": Jv::Arr(list).text(), "heal": heal })
        }
        ContactsQuery::NonceUsed { nonce } => json!(used_nonces(cx).iter().any(|x| x.is_str(&nonce))),
    })
}
