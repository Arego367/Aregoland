//! Card 2, the identity registry (cover 4455 piece 5457, N2 3642o): the web
//! app's `identities/registry.ts`, `haus-identity.ts`, `join-profile.ts`,
//! `identity-account-key.ts` and `identity-recovery.ts` before they ran on
//! the core.
//!
//! * **The identity list** (3301 F1/F3/F7/U1c/U2/U5): a record has a
//!   non-empty text id, a device id list and a text nickname; it is read back
//!   cleaned (device ids that are non-empty texts, an AL-ID only when it is
//!   more than blank, the left Haus's name cut to 200 UTF-16 units, the own
//!   fields trimmed and bounded). A record put in replaces the one with its id
//!   and goes last, stamped now unless a take-over keeps its stamp; a change
//!   of a known record is a put; forgetting drops the record and every
//!   binding to it.
//! * **The bindings** (3301 F1/F3/F7): a binding has three non-empty texts.
//!   A place has one identity: binding it replaces the place's earlier
//!   binding, only a known identity binds, and the identity that held it
//!   before is stamped; another device's bindings of one identity take only
//!   the places nobody else holds; leaving a place drops its binding and an
//!   identity left without any place notes the day and the Haus's name.
//! * **Me in a Haus** (3301 H1/H2/H3/H5g): a Haus bound to an identity whose
//!   keys lie here speaks as it, every other Haus (and one bound to the
//!   active identity) as the page; the Signal store of an own device id, the
//!   own identity on this side of a pair room, an own identity's device.
//! * **The join profile** (3301 U3, 2957do, CEO 3301r): the ready profiles
//!   (in no Haus, not hidden), the pick that counts, and what a join does —
//!   the main profile, the profile a first request was made with, a new one
//!   (a nickname, a page, an EUDI proof needed) or a ready one.
//! * **The identity account key** (3301 H2b/H4d): its canonical public form,
//!   the device's cert and device binding of the CURRENT key, the siblings'
//!   certs, who speaks on the device sync, a hello (kept, gave, waits — the
//!   older key wins, on a tie the smaller public form), a sealed key gift
//!   taken only when it is a key and older, a fresh key, a stamped cert.
//! * **Recovery** (3301 F4): a recovery key's public half, the identities
//!   that go into the Nest vault (secret and recovery key here, sorted by id
//!   as `localeCompare` does), the text the recovery key signs to link a new
//!   device into a profile.
//!
//! The web keeps the stores (reads, writes, events), the crypto (key
//! generation, signing, sealing, the server calls), the calendar
//! (`Date.parse`) and the identities it builds from a key. The stored lists
//! cross as their JSON text and come back as the JSON text to write, so the
//! bytes are the web's; answers about `here` (identity places' facts) are
//! POSITIONS in its lists.

use serde_json::{json, Value};

use super::identity_places::{speaker, Here, TYPE_ERROR};
use crate::jsv::jv::{u16s, Jv, U16};
use crate::jsv::text::{collate, trim};
use crate::jsv::wire::Members;
use crate::transport::sync::json::JsObject;
use crate::viewmodel::CoreError;

/// `HAUS_KIND` of `identities/haus-identity.ts`.
const HAUS_KIND: &str = "haus";
/// The left Haus's name is cut to this many UTF-16 units.
const PLACE_MAX: usize = 200;
/// The own fields and their bounds (`FIELD_MAX`).
const FIELDS: [(&str, usize); 3] = [("firstName", 100), ("lastName", 100), ("status", 500)];
/// What the recovery key signs before the new device, the EUDI hash, the root and the time.
const LINK_RECOVER: &str = "identity_link_profile_recover";

#[derive(Debug, Clone)]
pub enum Query {
    /// `listIdentities()`: the cleaned records as JSON text.
    List { list: String },
    /// `cleanIdentityFields(raw)`: the fields as JSON text, or null.
    Fields { raw: Option<String> },
    /// `getIdentity(id)`: the record as JSON text, or null.
    Get { list: String, id: Value },
    /// `putIdentity(record, {keepStamp})`: the list to write.
    Put { list: String, record: String, order: Vec<String>, keep: bool, now: String },
    /// `updateIdentity(id, change)`: the list to write, or null without the record.
    Update { list: String, id: Value, change: String, order: Vec<String>, now: String },
    /// `forgetIdentity(id)`: `{bindings, records}`, each the list to write or null.
    Forget { identities: String, bindings: String, id: Value },
    /// `listBindings()`: the cleaned bindings as JSON text.
    Bindings { list: String },
    /// `bindingFor(kind, ref)`: the binding as JSON text, or null.
    BindingFor { list: String, kind: Value, place: Value },
    /// `bindIdentity(id, kind, ref)`: `{bindings, touch}`, or null when refused.
    Bind { identities: String, bindings: String, identity: Value, kind: Value, place: Value },
    /// `replaceBindingsOf(id, incoming)`: the list to write, or null when it stays.
    Replace { list: String, identity: Value, incoming: String },
    /// `unbindIdentity(kind, ref)`: `{bindings, touch}`, or null when nothing goes.
    Unbind { list: String, kind: Value, place: Value },
    /// `leaveBinding`'s note: the identity list to write, or null.
    Left { identities: String, bindings: String, id: Value, name: Value, now: String },
    /// `hausIdentity` / `hausSessionToken`: `"page"`, or a key's position.
    Haus { here: String, space: Value },
    /// `signalScopeOfDevice(deviceId)`: null (not mine), `"page"`, or a key's position.
    Scope { here: String, page: Option<String>, device: Value },
    /// `ownIdentityForDevice(deviceId)`: null, `"page"`, or a key's position.
    Device { here: String, page: Option<String>, device: Value },
    /// `ownIdentityForRoom(roomId)`: null (nobody), `"page"`, or a key's position.
    Room { here: String, page: Option<String>, room: Value },
    /// `isOwnIdentityDevice(deviceId)`.
    OwnDevice { here: String, device: Value },
    /// `readyProfiles()`: the records' positions.
    Ready { here: String },
    /// `effectiveJoinPick(choice, canCreate)`: `"neu"`, or a record's position.
    Pick { here: String, pick: Value, can_create: bool },
    /// `bindJoinProfile`'s first half: `{do: none|failed|make|use, …}`.
    Join { here: String, use_main: Value, pick: Value, nick: String, can_create: bool, space: Value, page: bool, eudi: bool },
    /// `identityAccountKeyCertSig` / `identityDeviceBindingSig`: null, or `{sig}` (JSON text; absent = undefined).
    Held { keys: String, slot: String },
    /// `identitySiblingCerts(id)`: the certs' positions.
    Siblings { keys: String },
    /// `speaks(id)`: may the identity talk on the device sync?
    Speaks { here: String, identity: Value },
    /// `takeIdentityAccountEvent`: `"hello"`, `"key"`, or null.
    Event { payload: String },
    /// `takeIdentityAccountHello` after the cert check: `{outcome, keys?, changed?}`.
    Hello { keys: String, local: String, hello: String, hello_at: f64, local_at: f64 },
    /// `takeIdentityAccountKeyGift` after the seal opened: `{keys}`, or null.
    Gift { keys: String, incoming: String, incoming_at: f64, local_at: f64 },
    /// `ensureIdentityAccountKey`'s write: `{keys}`, or null when a key lies there.
    Fresh { keys: String, key: String },
    /// `ensureIdentityAccountKeyCert` / `ensureIdentityDeviceBinding`'s write: `{keys}`, or null when the key moved.
    Stamp { keys: String, key: String, slot: String, sig: String },
    /// `recoveryPublicOf(jwk)`: the public half as JSON text.
    RecoveryPublic { jwk: String },
    /// `identitiesForVault()`: the vault's identities as JSON text.
    Vault { entries: Vec<Value> },
    /// The text `restoreIdentitiesFromVault` signs with the recovery key.
    LinkProof { device: Value, eudi: Value, root: Option<Value>, at: Value },
}

impl Query {
    pub fn from_value(v: Value) -> Result<Query, String> {
        let (q, mut m) = Members::tagged(v, "q", "identity registry question")?;
        let out = match q.as_str() {
            "list" => Query::List { list: m.string("list")? },
            "fields" => Query::Fields { raw: m.opt_string("raw")? },
            "get" => Query::Get { list: m.string("list")?, id: val(&mut m, "id")? },
            "put" => Query::Put { list: m.string("list")?, record: m.string("record")?, order: m.strings("order")?, keep: m.bool("keep")?, now: m.string("now")? },
            "update" => Query::Update { list: m.string("list")?, id: val(&mut m, "id")?, change: m.string("change")?, order: m.strings("order")?, now: m.string("now")? },
            "forget" => Query::Forget { identities: m.string("identities")?, bindings: m.string("bindings")?, id: val(&mut m, "id")? },
            "bindings" => Query::Bindings { list: m.string("list")? },
            "bindingFor" => Query::BindingFor { list: m.string("list")?, kind: val(&mut m, "kind")?, place: val(&mut m, "ref")? },
            "bind" => Query::Bind {
                identities: m.string("identities")?,
                bindings: m.string("bindings")?,
                identity: val(&mut m, "identity")?,
                kind: val(&mut m, "kind")?,
                place: val(&mut m, "ref")?,
            },
            "replace" => Query::Replace { list: m.string("list")?, identity: val(&mut m, "identity")?, incoming: m.string("incoming")? },
            "unbind" => Query::Unbind { list: m.string("list")?, kind: val(&mut m, "kind")?, place: val(&mut m, "ref")? },
            "left" => Query::Left {
                identities: m.string("identities")?,
                bindings: m.string("bindings")?,
                id: val(&mut m, "id")?,
                name: val(&mut m, "name")?,
                now: m.string("now")?,
            },
            "haus" => Query::Haus { here: m.string("here")?, space: val(&mut m, "space")? },
            "scope" => Query::Scope { here: m.string("here")?, page: m.opt_string("page")?, device: val(&mut m, "device")? },
            "device" => Query::Device { here: m.string("here")?, page: m.opt_string("page")?, device: val(&mut m, "device")? },
            "room" => Query::Room { here: m.string("here")?, page: m.opt_string("page")?, room: val(&mut m, "room")? },
            "ownDevice" => Query::OwnDevice { here: m.string("here")?, device: val(&mut m, "device")? },
            "ready" => Query::Ready { here: m.string("here")? },
            "pick" => Query::Pick { here: m.string("here")?, pick: val(&mut m, "pick")?, can_create: m.bool("canCreate")? },
            "join" => Query::Join {
                here: m.string("here")?,
                use_main: val(&mut m, "useMain")?,
                pick: val(&mut m, "pick")?,
                nick: m.string("nick")?,
                can_create: m.bool("canCreate")?,
                space: val(&mut m, "space")?,
                page: m.bool("page")?,
                eudi: m.bool("eudi")?,
            },
            "held" => Query::Held { keys: m.string("keys")?, slot: m.string("slot")? },
            "siblings" => Query::Siblings { keys: m.string("keys")? },
            "speaks" => Query::Speaks { here: m.string("here")?, identity: val(&mut m, "identity")? },
            "event" => Query::Event { payload: m.string("payload")? },
            "hello" => Query::Hello {
                keys: m.string("keys")?,
                local: m.string("local")?,
                hello: m.string("hello")?,
                hello_at: number(m.value("helloAt").as_ref()),
                local_at: number(m.value("localAt").as_ref()),
            },
            "gift" => Query::Gift {
                keys: m.string("keys")?,
                incoming: m.string("incoming")?,
                incoming_at: number(m.value("incomingAt").as_ref()),
                local_at: number(m.value("localAt").as_ref()),
            },
            "fresh" => Query::Fresh { keys: m.string("keys")?, key: m.string("key")? },
            "stamp" => Query::Stamp { keys: m.string("keys")?, key: m.string("key")?, slot: m.string("slot")?, sig: m.string("sig")? },
            "recoveryPublic" => Query::RecoveryPublic { jwk: m.string("jwk")? },
            "vault" => Query::Vault { entries: m.list("entries")? },
            "linkProof" => Query::LinkProof { device: val(&mut m, "device")?, eudi: val(&mut m, "eudi")?, root: m.opt_value("root")?, at: val(&mut m, "at")? },
            other => return Err(format!("identity registry question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

// ── helpers ─────────────────────────────────────────────────────────────────

/// A member the web compared with `===`: any JSON value (absent = `undefined` = null).
fn val(m: &mut Members, k: &str) -> Result<Value, String> {
    Ok(m.opt_value(k)?.unwrap_or(Value::Null))
}

/// A number as it crossed: a JSON number, or the text of NaN / ±Infinity.
fn number(v: Option<&Value>) -> f64 {
    match v {
        Some(Value::Number(n)) => n.as_f64().unwrap_or(f64::NAN),
        Some(Value::String(s)) => match s.as_str() {
            "Infinity" => f64::INFINITY,
            "-Infinity" => f64::NEG_INFINITY,
            _ => f64::NAN,
        },
        _ => f64::NAN,
    }
}

fn format(what: &str) -> CoreError {
    CoreError::Format(format!("identity registry: {what}"))
}

fn parse(text: &str, what: &str) -> Result<Jv, CoreError> {
    Jv::parse(text).ok_or_else(|| format(&format!("{what} is no JSON")))
}

fn type_error() -> CoreError {
    CoreError::Refused(TYPE_ERROR)
}

/// A JSON array's elements (`readLocalList` already made it one).
fn elements(text: &str, what: &str) -> Result<Vec<Jv>, CoreError> {
    match parse(text, what)? {
        Jv::Arr(a) => Ok(a),
        _ => Ok(Vec::new()),
    }
}

/// A text member, if it is one.
fn str_at<'a>(v: &'a Jv, k: &str) -> Option<&'a [u16]> {
    v.get(k).and_then(Jv::as_str)
}

/// A text member that is not empty.
fn filled<'a>(v: &'a Jv, k: &str) -> Option<&'a [u16]> {
    str_at(v, k).filter(|s| !s.is_empty())
}

fn truthy(v: &Value) -> bool {
    crate::js::truthy(Some(v))
}

fn text_value(v: &Value) -> Option<U16> {
    v.as_str().map(u16s)
}

/// `a === b` for a JSON value against a stored value.
fn same(a: &Value, b: &Jv) -> bool {
    Jv::from_value(a).strict_eq(b)
}

fn text_json(s: &[u16]) -> String {
    Jv::Str(s.to_vec()).text()
}

fn list_text(list: Vec<Jv>) -> String {
    Jv::Arr(list).text()
}

/// The object with every member that is `Some` (`JSON.stringify` drops `undefined`).
fn defined(o: JsObject<Option<Jv>>) -> Jv {
    let mut out = Jv::obj();
    for (k, v) in o.iter() {
        if let Some(v) = v {
            out.set(k, v.clone());
        }
    }
    Jv::Obj(out)
}

/// `{...v}` as members that may be `undefined`; `order` is `Object.keys(v)`:
/// a member it names that the JSON text lacks was `undefined`.
fn spread_ordered(v: &Jv, order: &[String], into: &mut JsObject<Option<Jv>>) {
    for k in order {
        into.set(k, v.get(k).cloned());
    }
    for (k, x) in v.spread().iter() {
        if !into.contains(k) {
            into.set(k, Some(x.clone()));
        }
    }
}

// ── the identity list ───────────────────────────────────────────────────────

/// `cleanIdentityFields(raw)`: trimmed, bounded texts; None when none is left.
pub(crate) fn clean_fields(raw: Option<&Jv>) -> Option<Jv> {
    let raw = raw?;
    if !matches!(raw, Jv::Obj(_) | Jv::Arr(_)) {
        return None;
    }
    let mut out = Jv::obj();
    for (k, max) in FIELDS {
        if let Some(Jv::Str(s)) = raw.get(k) {
            let t = trim(s);
            if !t.is_empty() {
                out.set(k, Jv::Str(t[..t.len().min(max)].to_vec()));
            }
        }
    }
    if out.is_empty() { None } else { Some(Jv::Obj(out)) }
}

/// `isRecord` + the cleaning map of `listIdentities`.
fn clean_record(r: &Jv) -> Option<Jv> {
    if !r.is_obj() || filled(r, "id").is_none() || !matches!(r.get("deviceIds"), Some(Jv::Arr(_))) || str_at(r, "nickname").is_none() {
        return None;
    }
    let text_or = |k: &str, or: Jv| str_at(r, k).map_or(or, |s| Jv::Str(s.to_vec()));
    let filled_or_null = |k: &str| filled(r, k).map_or(Jv::Null, |s| Jv::Str(s.to_vec()));
    let mut o = Jv::obj();
    o.set("id", r.get("id").cloned().unwrap_or(Jv::Null));
    let devices = match r.get("deviceIds") {
        Some(Jv::Arr(a)) => a.iter().filter(|d| matches!(d, Jv::Str(s) if !s.is_empty())).cloned().collect(),
        _ => Vec::new(),
    };
    o.set("deviceIds", Jv::Arr(devices));
    o.set("alId", match str_at(r, "alId") {
        Some(s) if !trim(s).is_empty() => Jv::Str(s.to_vec()),
        _ => Jv::Null,
    });
    o.set("nickname", text_or("nickname", Jv::Null));
    o.set("avatar", filled_or_null("avatar"));
    o.set("createdAt", text_or("createdAt", Jv::s("")));
    o.set("hidden", Jv::Bool(matches!(r.get("hidden"), Some(Jv::Bool(true)))));
    o.set("updatedAt", text_or("updatedAt", Jv::s("")));
    o.set("leftAt", filled_or_null("leftAt"));
    if let Some(p) = filled(r, "leftPlace") {
        o.set("leftPlace", Jv::Str(p[..p.len().min(PLACE_MAX)].to_vec()));
    }
    for k in ["keptAt", "cardAt"] {
        if let Some(s) = filled(r, k) {
            o.set(k, Jv::Str(s.to_vec()));
        }
    }
    if let Some(f) = clean_fields(r.get("fields")) {
        o.set("fields", f);
    }
    Some(Jv::Obj(o))
}

fn records(list: &str) -> Result<Vec<Jv>, CoreError> {
    Ok(elements(list, "the identity list")?.iter().filter_map(clean_record).collect())
}

fn id_of(r: &Jv) -> &Jv {
    r.get("id").unwrap_or(&Jv::Null)
}

/// `putIdentity(record, {keepStamp})` over the cleaned list: the list to write.
fn put(all: Vec<Jv>, record: JsObject<Option<Jv>>, keep: bool, now: &str) -> String {
    let mut stamped = record;
    let kept = stamped.get("updatedAt").cloned().flatten().filter(|u| keep && u.truthy());
    stamped.set("updatedAt", Some(kept.unwrap_or_else(|| Jv::s(now))));
    let stamped = defined(stamped);
    let id = stamped.get("id").cloned();
    let mut next: Vec<Jv> = all.into_iter().filter(|r| !id.as_ref().is_some_and(|i| id_of(r).strict_eq(i))).collect();
    next.push(stamped);
    list_text(next)
}

// ── the bindings ────────────────────────────────────────────────────────────

/// `isBinding` + the map of `listBindings`.
fn clean_binding(b: &Jv) -> Option<Jv> {
    if !b.is_obj() {
        return None;
    }
    let (i, k, r) = (filled(b, "identityId")?, filled(b, "kind")?, filled(b, "ref")?);
    let mut o = Jv::obj();
    o.set("identityId", Jv::Str(i.to_vec()));
    o.set("kind", Jv::Str(k.to_vec()));
    o.set("ref", Jv::Str(r.to_vec()));
    Some(Jv::Obj(o))
}

fn bindings(list: &str) -> Result<Vec<Jv>, CoreError> {
    Ok(elements(list, "the binding list")?.iter().filter_map(clean_binding).collect())
}

/// `b.kind === kind && b.ref === ref`.
fn at_place(b: &Jv, kind: &Value, place: &Value) -> bool {
    b.get("kind").is_some_and(|k| same(kind, k)) && b.get("ref").is_some_and(|r| same(place, r))
}

fn identity_of(b: &Jv) -> &[u16] {
    str_at(b, "identityId").unwrap_or(&[])
}

/// `unbindIdentity(kind, ref)`: `{bindings, touch}`, or null when nothing goes.
fn unbind(all: Vec<Jv>, kind: &Value, place: &Value) -> Value {
    let before = all.iter().find(|b| at_place(b, kind, place)).map(|b| identity_of(b).to_vec());
    let n = all.len();
    let rest: Vec<Jv> = all.into_iter().filter(|b| !at_place(b, kind, place)).collect();
    if rest.len() == n {
        return Value::Null;
    }
    json!({ "bindings": list_text(rest), "touch": before.map(|t| text_json(&t)) })
}

// ── me in a Haus ────────────────────────────────────────────────────────────

/// `"page"`, a key's position, or null (nobody / not mine).
#[derive(Debug, Clone, Copy, PartialEq)]
enum Who {
    Page,
    Key(usize),
    Nobody,
}

impl Who {
    fn value(self) -> Value {
        match self {
            Who::Page => json!("page"),
            Who::Key(i) => json!(i),
            Who::Nobody => Value::Null,
        }
    }
}

/// The first key here whose device is `device` (`readIdentityKeys(id)?.deviceId === device`).
fn key_with_device(here: &Here, device: &[u16]) -> Option<usize> {
    here.keys.iter().position(|(_, d)| d.as_deref() == Some(device))
}

/// `furtherIdentityOfDevice(device)`: a key here, not the active identity's, under `device`.
fn further_of(here: &Here, device: &[u16]) -> Option<usize> {
    here.keys.iter().position(|(id, d)| !here.is_active(id) && d.as_deref() == Some(device))
}

/// `isOwnIdentityDevice(device)`.
fn own_device(here: &Here, device: &Value) -> bool {
    if !truthy(device) {
        return false;
    }
    let Some(d) = text_value(device) else { return false };
    here.records.iter().any(|r| r.device_ids.contains(&d)) || further_of(here, &d).is_some()
}

/// `ownIdentityForDevice(device)` (and `signalScopeOfDevice`, whose
/// `undefined` is nobody): the page's device, else the first key here under it.
fn device_who(here: &Here, page: Option<&[u16]>, device: &[u16]) -> Who {
    if device.is_empty() {
        return Who::Nobody;
    }
    if page == Some(device) {
        return Who::Page;
    }
    key_with_device(here, device).map_or(Who::Nobody, Who::Key)
}

/// A device id as it was handed in: a value that is no text is nobody's.
fn device_value(here: &Here, page: Option<&[u16]>, device: &Value) -> Who {
    if !truthy(device) {
        return Who::Nobody;
    }
    text_value(device).map_or(Who::Nobody, |d| device_who(here, page, &d))
}

/// `ownIdentityForRoom(roomId)`.
fn room_who(here: &Here, page: Option<&[u16]>, room: &Value) -> Result<Who, CoreError> {
    if !truthy(room) {
        return Ok(Who::Page);
    }
    // `roomId.includes(':')` throws on a value that is no text.
    let Some(room) = text_value(room) else { return Err(type_error()) };
    let colon = u16::from(b':');
    if !room.contains(&colon) {
        return Ok(Who::Page);
    }
    let sides: Vec<&[u16]> = room.split(|&u| u == colon).collect();
    if page.is_some_and(|p| sides.contains(&p)) {
        return Ok(Who::Page);
    }
    for side in &sides {
        let me = device_who(here, page, side);
        if me != Who::Nobody {
            return Ok(me);
        }
    }
    // 3301 (H5g): a room of an own identity whose keys are not here — nobody speaks.
    let own = |s: &[u16]| !s.is_empty() && (here.records.iter().any(|r| r.device_ids.iter().any(|d| d == s)) || further_of(here, s).is_some());
    Ok(if sides.iter().any(|s| own(s)) { Who::Nobody } else { Who::Page })
}

/// `hausIdentity(spaceId)`: the key of the Haus's identity when it is a further one here.
fn haus_who(here: &Here, space: &Value) -> Who {
    if !truthy(space) {
        return Who::Page;
    }
    let bound = text_value(space).and_then(|s| speaker(here, &u16s(HAUS_KIND), &s)).map(|b| here.bindings[b].identity.clone());
    // `identityFor` falls back to the active identity.
    let id = bound.or_else(|| here.active.clone());
    match id {
        Some(id) if !here.is_active(&id) && !id.is_empty() => here.key_of(&id).map_or(Who::Page, Who::Key),
        _ => Who::Page,
    }
}

// ── the join profile ────────────────────────────────────────────────────────

/// `readyProfiles()`: not hidden, in no Haus.
fn ready(here: &Here) -> Vec<usize> {
    let haus = u16s(HAUS_KIND);
    let bound: Vec<&U16> = here.bindings.iter().filter(|b| b.kind == haus).map(|b| &b.identity).collect();
    here.records.iter().enumerate().filter(|(_, r)| !r.hidden && !bound.contains(&&r.id)).map(|(i, _)| i).collect()
}

/// `effectiveJoinPick`: None = „neu", else the record's position.
fn pick(here: &Here, pick: &Value, can_create: bool) -> Option<usize> {
    let ready = ready(here);
    if pick.as_str() == Some("neu") && can_create {
        return None;
    }
    if let Some(p) = text_value(pick) {
        if let Some(&i) = ready.iter().find(|&&i| here.records[i].id == p) {
            return Some(i);
        }
    }
    if can_create { None } else { ready.first().copied() }
}

// ── the identity account key ────────────────────────────────────────────────

/// `canonicalPub(jwk)`: `{kty, crv, x, y}` as JSON text; empty without a key.
fn canon(jwk: Option<&Jv>) -> U16 {
    let Some(jwk) = jwk.filter(|j| j.truthy()) else { return Vec::new() };
    let mut o = Jv::obj();
    for k in ["kty", "crv", "x", "y"] {
        if let Some(v) = jwk.get(k) {
            o.set(k, v.clone());
        }
    }
    u16s(&Jv::Obj(o).text())
}

/// `keys?.accountKey?.publicKeyJwk`'s canonical form.
fn current_pub(keys: &Jv) -> U16 {
    canon(keys.get("accountKey").and_then(|a| a.get("publicKeyJwk")))
}

/// `incomingWins`: the older key; on a tie (or no time) the smaller public form.
fn incoming_wins(incoming_at: f64, incoming_pub: &[u16], local: Option<(f64, &[u16])>) -> bool {
    let Some((local_at, local_pub)) = local else { return true };
    if incoming_at.is_finite() && local_at.is_finite() && incoming_at != local_at {
        return incoming_at < local_at;
    }
    incoming_pub < local_pub
}

/// `keys.siblingCerts ?? []` — anything else that is no list throws at `.filter`.
fn siblings_of(keys: &Jv) -> Result<Vec<Jv>, CoreError> {
    match keys.get("siblingCerts") {
        None | Some(Jv::Null) => Ok(Vec::new()),
        Some(Jv::Arr(a)) => Ok(a.clone()),
        Some(_) => Err(type_error()),
    }
}

/// A member of a list element (`c.pub` throws on null).
fn member<'a>(c: &'a Jv, k: &str) -> Result<Option<&'a Jv>, CoreError> {
    match c {
        Jv::Null => Err(type_error()),
        _ => Ok(c.get(k)),
    }
}

fn eq_text(v: Option<&Jv>, s: &[u16]) -> bool {
    v.and_then(Jv::as_str) == Some(s)
}

/// `isHello` / `isGift`.
fn event_kind(p: &Jv) -> Option<&'static str> {
    let s = |k: &str| matches!(p.get(k), Some(Jv::Str(_)));
    let t = |k: &str| p.get(k).is_some_and(Jv::truthy);
    if !p.is_obj() {
        return None;
    }
    if p.get("kind").is_some_and(|k| k.is_str("hello")) && s("identityId") && s("deviceId") && t("publicKeyJwk") && t("accountKeyJwk") && s("createdAt") && s("cert") {
        return Some("hello");
    }
    if p.get("kind").is_some_and(|k| k.is_str("key")) && s("identityId") && s("deviceId") && s("sealed") {
        return Some("key");
    }
    None
}

/// `isAccountKey`.
fn is_account_key(k: &Jv) -> bool {
    k.is_obj()
        && k.get("publicKeyJwk").is_some_and(Jv::truthy)
        && k.get("privateKeyJwk").is_some_and(Jv::truthy)
        && matches!(k.get("privateKeyJwk").and_then(|p| p.get("d")), Some(Jv::Str(_)))
        && matches!(k.get("createdAt"), Some(Jv::Str(_)))
}

fn with(keys: &Jv, k: &str, v: Jv) -> Jv {
    let mut o = keys.spread();
    o.set(k, v);
    Jv::Obj(o)
}

fn hello(keys: &Jv, local: &Jv, hello: &Jv, hello_at: f64, local_at: f64) -> Result<Value, CoreError> {
    let local_pub = canon(local.get("publicKeyJwk"));
    let hello_pub = canon(hello.get("accountKeyJwk"));
    if hello_pub == local_pub {
        let device = hello.get("deviceId").cloned().unwrap_or(Jv::Null);
        let mut entry = Jv::obj();
        entry.set("deviceId", device.clone());
        if let Some(p) = hello.get("publicKeyJwk") {
            entry.set("publicKeyJwk", p.clone());
        }
        entry.set("pub", Jv::Str(local_pub.clone()));
        if let Some(c) = hello.get("cert") {
            entry.set("cert", c.clone());
        }
        let all = siblings_of(keys)?;
        let mut before = None;
        for c in &all {
            if member(c, "deviceId")?.is_some_and(|d| d.strict_eq(&device)) {
                before = Some(c.clone());
                break;
            }
        }
        let mut next = Vec::new();
        for c in all {
            if !member(&c, "deviceId")?.is_some_and(|d| d.strict_eq(&device)) {
                next.push(c);
            }
        }
        let entry = Jv::Obj(entry);
        next.push(entry.clone());
        let differs = |k: &str| match (before.as_ref().and_then(|b| b.get(k)), entry.get(k)) {
            (Some(a), Some(b)) => !a.strict_eq(b),
            (None, None) => false,
            _ => true,
        };
        let changed = differs("cert") || differs("pub");
        return Ok(json!({ "outcome": "kept", "keys": with(keys, "siblingCerts", Jv::Arr(next)).text(), "changed": changed }));
    }
    if !incoming_wins(hello_at, &hello_pub, Some((local_at, &local_pub))) {
        return Ok(json!({ "outcome": "gave" }));
    }
    Ok(json!({ "outcome": "waits" }))
}

fn gift(keys: &Jv, incoming: &Jv, incoming_at: f64, local_at: f64) -> Result<Value, CoreError> {
    if !is_account_key(incoming) {
        return Ok(Value::Null);
    }
    let pub_ = canon(incoming.get("publicKeyJwk"));
    let local = keys.get("accountKey").filter(|a| a.truthy());
    let local_pub = local.map(|l| canon(l.get("publicKeyJwk")));
    if !incoming_wins(incoming_at, &pub_, local_pub.as_deref().map(|p| (local_at, p))) {
        return Ok(Value::Null);
    }
    let mut key = Jv::obj();
    for k in ["publicKeyJwk", "privateKeyJwk", "createdAt"] {
        key.set(k, incoming.get(k).cloned().unwrap_or(Jv::Null));
    }
    let mut kept = Vec::new();
    for c in siblings_of(keys)? {
        if eq_text(member(&c, "pub")?, &pub_) {
            kept.push(c);
        }
    }
    let mut o = keys.spread();
    o.set("accountKey", Jv::Obj(key));
    o.set("accountKeyCert", Jv::Null);
    o.set("siblingCerts", Jv::Arr(kept));
    Ok(json!({ "keys": Jv::Obj(o).text() }))
}

// ── recovery ────────────────────────────────────────────────────────────────

/// `recoveryPublicOf(jwk)`: `{kty: 'EC', crv: 'P-256', x, y}`.
fn recovery_public(jwk: &Jv) -> Jv {
    let mut o = Jv::obj();
    o.set("kty", Jv::s("EC"));
    o.set("crv", Jv::s("P-256"));
    for k in ["x", "y"] {
        if let Some(v) = jwk.get(k) {
            o.set(k, v.clone());
        }
    }
    Jv::Obj(o)
}

/// `identitiesForVault()` from `[id, keys, record]` (both as JSON text).
fn vault(entries: &[Value]) -> Result<String, CoreError> {
    let mut out: Vec<(U16, Jv)> = Vec::new();
    for e in entries {
        let Value::Array(p) = e else { return Err(format("a vault entry is no list")) };
        let id = p.first().and_then(Value::as_str).map(u16s).unwrap_or_default();
        let keys = parse(p.get(1).and_then(Value::as_str).unwrap_or("null"), "the keys")?;
        let record = parse(p.get(2).and_then(Value::as_str).unwrap_or("null"), "the record")?;
        let (Some(secret), Some(recovery)) = (keys.get("accountSecret").filter(|s| s.truthy()), keys.get("recoveryPrivateJwk").filter(|s| s.truthy())) else { continue };
        let or_empty = |k: &str| match record.get(k) {
            None | Some(Jv::Null) => Jv::s(""),
            Some(v) => v.clone(),
        };
        let mut o = Jv::obj();
        o.set("id", Jv::Str(id.clone()));
        if let Some(root) = keys.get("profileRoot") {
            o.set("profile_root", root.clone());
        }
        o.set("account_secret", secret.clone());
        o.set("recovery_jwk", recovery.clone());
        o.set("nickname", or_empty("nickname"));
        o.set("created_at", or_empty("createdAt"));
        o.set("hidden", Jv::Bool(matches!(record.get("hidden"), Some(Jv::Bool(true)))));
        out.push((id, Jv::Obj(o)));
    }
    // `Array.prototype.sort` is stable.
    out.sort_by(|a, b| collate(&a.0, &b.0));
    Ok(list_text(out.into_iter().map(|(_, v)| v).collect()))
}

// ── the questions ───────────────────────────────────────────────────────────

pub fn query(q: Query) -> Result<Value, CoreError> {
    Ok(match q {
        Query::List { list } => json!(list_text(records(&list)?)),
        Query::Fields { raw } => {
            let raw = raw.map(|t| parse(&t, "the fields")).transpose()?;
            clean_fields(raw.as_ref()).map_or(Value::Null, |f| json!(f.text()))
        }
        Query::Get { list, id } => records(&list)?.into_iter().find(|r| same(&id, id_of(r))).map_or(Value::Null, |r| json!(r.text())),
        Query::Put { list, record, order, keep, now } => {
            let record = parse(&record, "the record")?;
            let mut o = JsObject::new();
            spread_ordered(&record, &order, &mut o);
            json!(put(records(&list)?, o, keep, &now))
        }
        Query::Update { list, id, change, order, now } => {
            let all = records(&list)?;
            let Some(own) = all.iter().find(|r| same(&id, id_of(r))).cloned() else { return Ok(Value::Null) };
            let mut o: JsObject<Option<Jv>> = JsObject::new();
            for (k, v) in own.spread().iter() {
                o.set(k, Some(v.clone()));
            }
            spread_ordered(&parse(&change, "the change")?, &order, &mut o);
            o.set("id", Some(Jv::from_value(&id)));
            json!(put(all, o, false, &now))
        }
        Query::Forget { identities, bindings: b, id } => {
            let all = records(&identities)?;
            let bound = bindings(&b)?;
            let n = bound.len();
            let kept: Vec<Jv> = bound.into_iter().filter(|x| !x.get("identityId").is_some_and(|i| same(&id, i))).collect();
            let bindings_next = (kept.len() != n).then(|| list_text(kept));
            let records_next = all.iter().any(|r| same(&id, id_of(r))).then(|| list_text(all.iter().filter(|r| !same(&id, id_of(r))).cloned().collect()));
            json!({ "bindings": bindings_next, "records": records_next })
        }
        Query::Bindings { list } => json!(list_text(bindings(&list)?)),
        Query::BindingFor { list, kind, place } => bindings(&list)?.into_iter().find(|b| at_place(b, &kind, &place)).map_or(Value::Null, |b| json!(b.text())),
        Query::Bind { identities, bindings: b, identity, kind, place } => {
            if !truthy(&kind) || !truthy(&place) || !records(&identities)?.iter().any(|r| same(&identity, id_of(r))) {
                return Ok(Value::Null);
            }
            let all = bindings(&b)?;
            let before = all.iter().find(|x| at_place(x, &kind, &place)).map(|x| identity_of(x).to_vec());
            let mut next: Vec<Jv> = all.into_iter().filter(|x| !at_place(x, &kind, &place)).collect();
            let mut nb = Jv::obj();
            nb.set("identityId", Jv::from_value(&identity));
            nb.set("kind", Jv::from_value(&kind));
            nb.set("ref", Jv::from_value(&place));
            next.push(Jv::Obj(nb));
            let id = text_value(&identity);
            let touch = before.filter(|t| id.as_ref() != Some(t)).map(|t| text_json(&t));
            json!({ "bindings": list_text(next), "touch": touch })
        }
        Query::Replace { list, identity, incoming } => {
            let all = bindings(&list)?;
            let before = list_text(all.clone());
            let kept: Vec<Jv> = all.into_iter().filter(|b| !b.get("identityId").is_some_and(|i| same(&identity, i))).collect();
            let Jv::Arr(incoming) = parse(&incoming, "the incoming bindings")? else { return Err(type_error()) };
            let mut next = kept.clone();
            for b in &incoming {
                if !b.truthy() {
                    continue;
                }
                let (Some(k), Some(r)) = (filled(b, "kind"), filled(b, "ref")) else { continue };
                if kept.iter().any(|x| eq_text(x.get("kind"), k) && eq_text(x.get("ref"), r)) {
                    continue;
                }
                let mut nb = Jv::obj();
                nb.set("identityId", Jv::from_value(&identity));
                nb.set("kind", Jv::Str(k.to_vec()));
                nb.set("ref", Jv::Str(r.to_vec()));
                next.push(Jv::Obj(nb));
            }
            let next = list_text(next);
            if next == before { Value::Null } else { json!(next) }
        }
        Query::Unbind { list, kind, place } => unbind(bindings(&list)?, &kind, &place),
        Query::Left { identities, bindings: b, id, name, now } => {
            let all = records(&identities)?;
            let Some(own) = all.iter().find(|r| same(&id, id_of(r))).cloned() else { return Ok(Value::Null) };
            let own_id = id_of(&own).clone();
            if bindings(&b)?.iter().any(|x| x.get("identityId").is_some_and(|i| i.strict_eq(&own_id))) {
                return Ok(Value::Null);
            }
            // `placeName?.trim()`: a value that is no text throws.
            let place = match &name {
                Value::Null => Jv::Null,
                Value::String(s) => {
                    let u = u16s(s);
                    let t = trim(&u);
                    if t.is_empty() { Jv::Null } else { Jv::Str(t[..t.len().min(PLACE_MAX)].to_vec()) }
                }
                _ => return Err(type_error()),
            };
            let mut o: JsObject<Option<Jv>> = JsObject::new();
            for (k, v) in own.spread().iter() {
                o.set(k, Some(v.clone()));
            }
            o.set("leftAt", Some(Jv::s(&now)));
            o.set("leftPlace", Some(place));
            json!(put(all, o, false, &now))
        }
        Query::Haus { here, space } => haus_who(&Here::parse(&here)?, &space).value(),
        Query::Scope { here, page, device } | Query::Device { here, page, device } => device_value(&Here::parse(&here)?, page.map(|p| u16s(&p)).as_deref(), &device).value(),
        Query::Room { here, page, room } => room_who(&Here::parse(&here)?, page.map(|p| u16s(&p)).as_deref(), &room)?.value(),
        Query::OwnDevice { here, device } => json!(own_device(&Here::parse(&here)?, &device)),
        Query::Ready { here } => json!(ready(&Here::parse(&here)?)),
        Query::Pick { here, pick: p, can_create } => pick(&Here::parse(&here)?, &p, can_create).map_or(json!("neu"), |i| json!(i)),
        Query::Join { here, use_main, pick: p, nick, can_create, space, page, eudi } => {
            if truthy(&use_main) {
                return Ok(json!({ "do": "none" }));
            }
            let here = Here::parse(&here)?;
            let mut chosen = pick(&here, &p, can_create);
            if chosen.is_none() {
                // 2957do: a second request for the same Haus goes under its first one's profile.
                let already = text_value(&space).and_then(|s| here.binding_for(&u16s(HAUS_KIND), &s));
                chosen = already.and_then(|b| here.record(&here.bindings[b].identity));
            }
            match chosen {
                Some(i) => json!({ "do": "use", "record": i }),
                None => {
                    let n = u16s(&nick);
                    let n = trim(&n);
                    if !can_create || n.is_empty() || !page || !eudi {
                        json!({ "do": "failed" })
                    } else {
                        json!({ "do": "make", "nick": text_json(n) })
                    }
                }
            }
        }
        Query::Held { keys, slot } => {
            let keys = parse(&keys, "the keys")?;
            let pub_ = current_pub(&keys);
            let held = keys.get(&slot).filter(|h| !matches!(h, Jv::Null));
            if pub_.is_empty() || !eq_text(held.and_then(|h| h.get("pub")), &pub_) {
                return Ok(Value::Null);
            }
            match held.and_then(|h| h.get("sig")) {
                Some(s) => json!({ "sig": s.text() }),
                None => json!({}),
            }
        }
        Query::Siblings { keys } => {
            let keys = parse(&keys, "the keys")?;
            let pub_ = current_pub(&keys);
            if pub_.is_empty() {
                return Ok(json!([]));
            }
            let device = keys.get("deviceId").cloned();
            let mut out = Vec::new();
            for (i, c) in siblings_of(&keys)?.iter().enumerate() {
                let other = match (member(c, "deviceId")?, &device) {
                    (Some(d), Some(k)) => !d.strict_eq(k),
                    (None, None) => false,
                    _ => true,
                };
                if eq_text(member(c, "pub")?, &pub_) && other {
                    out.push(i);
                }
            }
            json!(out)
        }
        Query::Speaks { here, identity } => {
            let here = Here::parse(&here)?;
            if here.active.is_some() || identity.is_null() {
                return Ok(json!(false));
            }
            let hidden = text_value(&identity).and_then(|id| here.records.iter().find(|r| r.id == id)).is_some_and(|r| r.hidden);
            json!(!hidden)
        }
        Query::Event { payload } => event_kind(&parse(&payload, "the payload")?).map_or(Value::Null, |k| json!(k)),
        Query::Hello { keys, local, hello: h, hello_at, local_at } => hello(&parse(&keys, "the keys")?, &parse(&local, "the account key")?, &parse(&h, "the hello")?, hello_at, local_at)?,
        Query::Gift { keys, incoming, incoming_at, local_at } => gift(&parse(&keys, "the keys")?, &parse(&incoming, "the gift")?, incoming_at, local_at)?,
        Query::Fresh { keys, key } => {
            let keys = parse(&keys, "the keys")?;
            if keys.get("accountKey").is_some_and(Jv::truthy) {
                return Ok(Value::Null);
            }
            let mut o = keys.spread();
            o.set("accountKey", parse(&key, "the account key")?);
            o.set("accountKeyCert", Jv::Null);
            o.set("siblingCerts", Jv::Arr(Vec::new()));
            json!({ "keys": Jv::Obj(o).text() })
        }
        Query::Stamp { keys, key, slot, sig } => {
            let keys = parse(&keys, "the keys")?;
            let key = parse(&key, "the account key")?;
            let pub_ = canon(Some(&key));
            if current_pub(&keys) != pub_ {
                return Ok(Value::Null);
            }
            let mut held = Jv::obj();
            held.set("pub", Jv::Str(pub_));
            held.set("sig", Jv::s(&sig));
            json!({ "keys": with(&keys, &slot, Jv::Obj(held)).text() })
        }
        Query::RecoveryPublic { jwk } => json!(recovery_public(&parse(&jwk, "the recovery key")?).text()),
        Query::Vault { entries } => json!(vault(&entries)?),
        Query::LinkProof { device, eudi, root, at } => {
            let s = crate::js::js_string;
            // `+` writes an absent profile root as „undefined".
            let root = root.as_ref().map_or_else(|| "undefined".to_string(), s);
            json!(format!("{LINK_RECOVER}{}{}{root}{}", s(&device), s(&eudi), s(&at)))
        }
    })
}
