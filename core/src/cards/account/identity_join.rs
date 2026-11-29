//! Card 2, the identity join (cover 4455 piece 5458, N2 3642o): the web
//! app's `identities/identity-join.ts` and `identity-list-sync.ts` before
//! they ran on the core.
//!
//! * **The pending key pairs** (3301 F3/F7): an entry has a text identity id
//!   and device id and both halves of its key; while asking, only those of an
//!   identity still listed and not carried here stay.
//! * **Who is asked for** (3301 F3, 2.7.4): every listed identity that is not
//!   hidden and not carried here; one without an entry gets a key pair (made
//!   by the web), one asked less than ten minutes ago waits. Off the main
//!   identity nobody is asked for.
//! * **A request granted** (3301 F3/F4, 3505): only on the main identity, for
//!   a known identity that is not hidden and whose keys lie here, to a device
//!   that names itself and its key and is not this one; the text the
//!   identity's key signs (`<this device>identity_link_profile<asking
//!   device><EUDI hash><root><time>`), and the grant with the proof, the
//!   sealed secret and, when the keys hold one, the sealed recovery key.
//! * **The answer completed** (3301 F3/F4): only on the main identity, for a
//!   pending entry of the named identity and device, under this device's own
//!   anchor; the keys laid down (a recovery key only when it is a P-256
//!   private key with its point), the profile to lay down, the record's
//!   device list with this device last and the AL-ID the server gave.
//! * **The device-sync events**: a request, a grant, or neither.
//! * **The own identities' list** (3301 F3/F7/U1c/U2/U5, CEO 3301e): an entry
//!   made from a record (its bindings, the optional members only when set),
//!   the entries this device sends (never a hidden one; off the main identity
//!   none), an entry taken over (by shape, never onto a hidden identity, only
//!   when newer; its members cleaned, the record's devices kept), a removal
//!   (only for a known identity, on the main identity).
//!
//! The web keeps the stores, the key generation, the signing, sealing and
//! opening, the server's link and the device sync. Lists cross as JSON text
//! and come back as the JSON text to write (or a position in them).

use serde_json::{json, Value};

use super::identity_registry::clean_fields;
use crate::js::{js_number, js_string};
use crate::jsv::jv::{u16s, Jv, U16};
use crate::jsv::wire::Members;
use crate::transport::sync::json::JsObject;
use crate::viewmodel::CoreError;

/// `ASK_AGAIN_MS`: a pending request is asked again after ten minutes.
const ASK_AGAIN_MS: f64 = 10.0 * 60_000.0;
/// What the granting device's key signs between the two device ids.
const LINK_PROFILE: &str = "identity_link_profile";

#[derive(Debug, Clone)]
pub enum Query {
    /// `readPending()` (and its entries without one identity): the list as JSON text.
    Pending { list: String, drop: Option<Value> },
    /// `askForMissingIdentities`: null off the main identity, else `{pending, steps}`.
    Ask { main: bool, records: String, pending: String, carried: Vec<bool>, now: f64 },
    /// `grantJoin`'s checks: null when refused, else `{signs, recovery}`.
    Grant { main: bool, record: String, keys: String, request: String, at: String },
    /// `grantJoin`'s answer: the grant as JSON text.
    GrantOf { request: String, keys: String, at: String, signature: String, sealed: String, sealed_recovery: Option<String> },
    /// `completeJoin`'s checks: null when refused, else `{own, recovery}`.
    Complete { main: bool, pending: String, grant: String, eudi: Value },
    /// `completeJoin` after the link: `{keys, place, change}`.
    Joined { own: String, grant: String, secret: String, recovery: Option<String>, record: String, al_id: Value },
    /// The device-sync payload: `"request"`, `"grant"`, or null.
    Kind { payload: String },
    /// `toOwnIdentityItem(record)`: the entry as JSON text.
    Item { record: String, bindings: String },
    /// `readOwnIdentityItems()`: the entries as JSON text.
    Read { main: bool, records: String, bindings: String },
    /// `applyOwnIdentityItem(item)`: null when refused, else `{record}`.
    Apply { main: bool, item: String, before: String },
    /// `applyOwnIdentityRemoved(id)`: may the identity go here?
    Removed { main: bool, id: Value, record: String },
}

impl Query {
    pub fn from_value(v: Value) -> Result<Query, String> {
        let (q, mut m) = Members::tagged(v, "q", "identity join question")?;
        let out = match q.as_str() {
            "pending" => Query::Pending { list: m.string("list")?, drop: m.opt_value("drop")? },
            "ask" => Query::Ask {
                main: m.bool("main")?,
                records: m.string("records")?,
                pending: m.string("pending")?,
                carried: m.list("carried")?.iter().map(|c| c.as_bool() == Some(true)).collect(),
                now: m.number("now")?,
            },
            "grant" => Query::Grant { main: m.bool("main")?, record: m.string("record")?, keys: m.string("keys")?, request: m.string("request")?, at: m.string("at")? },
            "grantOf" => Query::GrantOf {
                request: m.string("request")?,
                keys: m.string("keys")?,
                at: m.string("at")?,
                signature: m.string("signature")?,
                sealed: m.string("sealed")?,
                sealed_recovery: m.opt_string("sealedRecovery")?,
            },
            "complete" => Query::Complete { main: m.bool("main")?, pending: m.string("pending")?, grant: m.string("grant")?, eudi: m.opt_value("eudi")?.unwrap_or(Value::Null) },
            "joined" => Query::Joined {
                own: m.string("own")?,
                grant: m.string("grant")?,
                secret: m.string("secret")?,
                recovery: m.opt_string("recovery")?,
                record: m.string("record")?,
                al_id: m.opt_value("alId")?.unwrap_or(Value::Null),
            },
            "kind" => Query::Kind { payload: m.string("payload")? },
            "item" => Query::Item { record: m.string("record")?, bindings: m.string("bindings")? },
            "read" => Query::Read { main: m.bool("main")?, records: m.string("records")?, bindings: m.string("bindings")? },
            "apply" => Query::Apply { main: m.bool("main")?, item: m.string("item")?, before: m.string("before")? },
            "removed" => Query::Removed { main: m.bool("main")?, id: m.opt_value("id")?.unwrap_or(Value::Null), record: m.string("record")? },
            other => return Err(format!("identity join question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

// ── helpers ─────────────────────────────────────────────────────────────────

fn parse(text: &str, what: &str) -> Result<Jv, CoreError> {
    Jv::parse(text).ok_or_else(|| CoreError::Format(format!("identity join: {what} is no JSON")))
}

fn elements(text: &str, what: &str) -> Result<Vec<Jv>, CoreError> {
    match parse(text, what)? {
        Jv::Arr(a) => Ok(a),
        _ => Ok(Vec::new()),
    }
}

fn is_text(v: Option<&Jv>) -> bool {
    matches!(v, Some(Jv::Str(_)))
}

fn truthy(v: Option<&Jv>) -> bool {
    v.is_some_and(Jv::truthy)
}

/// `typeof v === 'string' && v`: a text that is not empty.
fn filled(v: Option<&Jv>) -> Option<&Jv> {
    v.filter(|x| matches!(x, Jv::Str(s) if !s.is_empty()))
}

/// `typeof v === 'object'` of a value that is there (`null` included).
fn is_object(v: Option<&Jv>) -> bool {
    matches!(v, Some(Jv::Null | Jv::Arr(_) | Jv::Obj(_)))
}

/// `a === b` of two members (absent = `undefined`).
fn same(a: Option<&Jv>, b: Option<&Jv>) -> bool {
    match (a, b) {
        (None, None) => true,
        (Some(a), Some(b)) => a.strict_eq(b),
        _ => false,
    }
}

/// `a ?? b` of a member.
fn nullish(a: Option<&Jv>, b: Jv) -> Jv {
    match a {
        None | Some(Jv::Null) => b,
        Some(v) => v.clone(),
    }
}

/// `String(v)` as UTF-16 units (`+` in a text), `undefined` written out.
fn units(v: Option<&Jv>) -> U16 {
    match v {
        Some(Jv::Str(s)) => s.clone(),
        Some(v) => u16s(&js_string(&v.to_value())),
        None => u16s("undefined"),
    }
}

/// `Number(v)` of a member (`undefined` is NaN).
fn number(v: Option<&Jv>) -> f64 {
    v.map_or(f64::NAN, |v| js_number(&v.to_value()))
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

fn member(v: &Jv, k: &str) -> Option<Jv> {
    v.get(k).cloned()
}

// ── the pending key pairs ───────────────────────────────────────────────────

/// `readPending()`'s shape test.
fn pending_shape(p: &Jv) -> bool {
    p.truthy() && is_text(p.get("identityId")) && is_text(p.get("deviceId")) && truthy(p.get("privateKeyJwk")) && truthy(p.get("publicKeyJwk"))
}

fn pending(list: &str) -> Result<Vec<Jv>, CoreError> {
    Ok(elements(list, "the pending list")?.into_iter().filter(pending_shape).collect())
}

/// `askForMissingIdentities`: what stays pending and, record by record, what the web does.
fn ask(records: &[Jv], list: &str, carried: &[bool], now: f64) -> Result<Value, CoreError> {
    let carried_of = |id: Option<&Jv>| records.iter().position(|r| same(r.get("id"), id)).and_then(|i| carried.get(i).copied());
    let kept: Vec<Jv> = pending(list)?.into_iter().filter(|p| matches!(carried_of(p.get("identityId")), Some(false))).collect();
    // The entries as the loop sees them: identity and when asked.
    let mut own: Vec<(Option<Jv>, f64)> = kept.iter().map(|p| (member(p, "identityId"), number(p.get("askedAt")))).collect();
    let mut steps = Vec::new();
    for (i, r) in records.iter().enumerate() {
        if truthy(r.get("hidden")) || carried.get(i).copied().unwrap_or(false) {
            continue;
        }
        let id = r.get("id");
        let (at, make) = match own.iter().position(|(p, _)| same(p.as_ref(), id)) {
            Some(at) => (at, false),
            None => {
                own.push((id.cloned(), 0.0));
                (own.len() - 1, true)
            }
        };
        let send = !(now - own[at].1 < ASK_AGAIN_MS);
        if send {
            own[at].1 = now;
        }
        if make || send {
            steps.push(json!({ "record": i, "make": make, "own": at, "send": send }));
        }
    }
    Ok(json!({ "pending": Jv::Arr(kept).text(), "steps": steps }))
}

// ── a request granted ───────────────────────────────────────────────────────

fn grant_checks(main: bool, record: &Jv, keys: &Jv, request: &Jv, at: &str) -> Value {
    if !main || !record.truthy() || truthy(record.get("hidden")) || !keys.truthy() {
        return Value::Null;
    }
    let device = request.get("deviceId");
    if !truthy(device) || !truthy(request.get("publicKeyJwk")) || same(device, keys.get("deviceId")) {
        return Value::Null;
    }
    let mut signs = units(keys.get("deviceId"));
    signs.extend(u16s(LINK_PROFILE));
    for part in [device, keys.get("eudiHash"), keys.get("profileRoot")] {
        signs.extend(units(part));
    }
    signs.extend(u16s(at));
    json!({ "signs": Jv::Str(signs).text(), "recovery": truthy(keys.get("recoveryPrivateJwk")) })
}

fn grant_of(request: &Jv, keys: &Jv, at: &str, signature: &str, sealed: &str, sealed_recovery: Option<&str>) -> String {
    let mut proof: JsObject<Option<Jv>> = JsObject::new();
    proof.set("device_id", member(keys, "deviceId"));
    proof.set("public_key_jwk", member(keys, "publicKeyJwk"));
    proof.set("signature", Some(Jv::s(signature)));
    let mut g: JsObject<Option<Jv>> = JsObject::new();
    g.set("kind", Some(Jv::s("grant")));
    g.set("identityId", member(request, "identityId"));
    g.set("deviceId", member(request, "deviceId"));
    g.set("eudiHash", member(keys, "eudiHash"));
    g.set("profileRoot", member(keys, "profileRoot"));
    g.set("timestamp", Some(Jv::s(at)));
    g.set("proof", Some(defined(proof)));
    g.set("sealed", Some(Jv::s(sealed)));
    if let Some(s) = sealed_recovery.filter(|s| !s.is_empty()) {
        g.set("sealedRecovery", Some(Jv::s(s)));
    }
    defined(g).text()
}

// ── the answer completed ────────────────────────────────────────────────────

fn complete_checks(main: bool, list: &str, grant: &Jv, eudi: &Value) -> Result<Value, CoreError> {
    if !main {
        return Ok(Value::Null);
    }
    let Some(own) = pending(list)?.into_iter().find(|p| same(p.get("identityId"), grant.get("identityId")) && same(p.get("deviceId"), grant.get("deviceId"))) else {
        return Ok(Value::Null);
    };
    // Only into the person's own anchor.
    let hash = grant.get("eudiHash");
    if !truthy(hash) || !same(hash, Some(&Jv::from_value(eudi))) {
        return Ok(Value::Null);
    }
    Ok(json!({ "own": own.text(), "recovery": truthy(grant.get("sealedRecovery")) }))
}

/// A recovery key as the grant sealed it: a P-256 private key with its point, else none.
fn recovery_key(opened: Option<&str>) -> Option<Jv> {
    let parsed = Jv::parse(opened?)?;
    let ok = parsed.truthy() && matches!(parsed, Jv::Arr(_) | Jv::Obj(_)) && truthy(parsed.get("d")) && truthy(parsed.get("x")) && truthy(parsed.get("y"));
    ok.then_some(parsed)
}

fn joined(own: &Jv, grant: &Jv, secret: &str, recovery: Option<&str>, record: &Jv, al_id: &Value) -> Value {
    let rp = recovery_key(recovery);
    let mut keys: JsObject<Option<Jv>> = JsObject::new();
    keys.set("identityId", member(grant, "identityId"));
    keys.set("deviceId", member(own, "deviceId"));
    keys.set("publicKeyJwk", member(own, "publicKeyJwk"));
    keys.set("privateKeyJwk", member(own, "privateKeyJwk"));
    keys.set("eudiHash", member(grant, "eudiHash"));
    keys.set("profileRoot", member(grant, "profileRoot"));
    keys.set("accountSecret", Some(Jv::s(secret)));
    keys.set("recoveryPrivateJwk", Some(rp.clone().unwrap_or(Jv::Null)));
    let public = rp.as_ref().map_or(Jv::Null, |k| {
        let mut p: JsObject<Option<Jv>> = JsObject::new();
        p.set("kty", Some(Jv::s("EC")));
        p.set("crv", Some(Jv::s("P-256")));
        p.set("x", member(k, "x"));
        p.set("y", member(k, "y"));
        defined(p)
    });
    keys.set("recoveryPublicJwk", Some(public));
    let has = record.truthy();
    let mut place: JsObject<Option<Jv>> = JsObject::new();
    place.set("identityId", member(grant, "identityId"));
    place.set("deviceId", member(own, "deviceId"));
    place.set("publicKeyJwk", member(own, "publicKeyJwk"));
    place.set("privateKeyJwk", member(own, "privateKeyJwk"));
    place.set("eudiHash", member(grant, "eudiHash"));
    place.set("accountSecret", Some(Jv::s(secret)));
    place.set("nickname", Some(if has { nullish(record.get("nickname"), Jv::s("")) } else { Jv::s("") }));
    place.set("createdAt", Some(if has { nullish(record.get("createdAt"), Jv::s("")) } else { Jv::s("") }));
    let change = if has {
        let device = own.get("deviceId");
        let mut ids: Vec<Jv> = match record.get("deviceIds") {
            Some(Jv::Arr(a)) => a.iter().filter(|d| !same(Some(d), device)).cloned().collect(),
            _ => Vec::new(),
        };
        ids.push(device.cloned().unwrap_or(Jv::Null));
        let mut c = Jv::obj();
        c.set("deviceIds", Jv::Arr(ids));
        c.set("alId", nullish(Some(&Jv::from_value(al_id)), record.get("alId").cloned().unwrap_or(Jv::Null)));
        json!(Jv::Obj(c).text())
    } else {
        Value::Null
    };
    json!({ "keys": defined(keys).text(), "place": defined(place).text(), "change": change })
}

/// `isRequest` / `isGrant`.
fn kind(p: &Jv) -> Option<&'static str> {
    if !p.truthy() {
        return None;
    }
    let kind = p.get("kind");
    let texts = |ks: &[&str]| ks.iter().all(|k| is_text(p.get(k)));
    if kind.is_some_and(|k| k.is_str("request")) && texts(&["identityId", "deviceId"]) && truthy(p.get("publicKeyJwk")) && is_object(p.get("publicKeyJwk")) {
        return Some("request");
    }
    let signed = p.get("proof").is_some_and(|x| x.truthy() && is_text(x.get("signature")));
    if kind.is_some_and(|k| k.is_str("grant")) && texts(&["identityId", "deviceId", "eudiHash", "profileRoot", "timestamp", "sealed"]) && signed {
        return Some("grant");
    }
    None
}

// ── the own identities' list ────────────────────────────────────────────────

/// `toOwnIdentityItem(record)` over the cleaned bindings.
fn item(record: &Jv, bindings: &[Jv]) -> Jv {
    let id = record.get("id");
    let mut o: JsObject<Option<Jv>> = JsObject::new();
    for k in ["id", "nickname", "alId", "avatar", "createdAt", "updatedAt"] {
        o.set(k, member(record, k));
    }
    let mine = bindings
        .iter()
        .filter(|b| same(b.get("identityId"), id))
        .map(|b| {
            let mut x: JsObject<Option<Jv>> = JsObject::new();
            x.set("kind", member(b, "kind"));
            x.set("ref", member(b, "ref"));
            defined(x)
        })
        .collect();
    o.set("bindings", Some(Jv::Arr(mine)));
    o.set("leftAt", Some(nullish(record.get("leftAt"), Jv::Null)));
    for k in ["cardAt", "fields", "leftPlace", "keptAt"] {
        if truthy(record.get(k)) {
            o.set(k, member(record, k));
        }
    }
    defined(o)
}

/// `isItem(v)`.
fn is_item(i: &Jv) -> bool {
    i.is_obj() && filled(i.get("id")).is_some() && is_text(i.get("nickname")) && is_text(i.get("updatedAt")) && matches!(i.get("bindings"), Some(Jv::Arr(_)))
}

/// `applyOwnIdentityItem(item)`'s record to put, or None when it is refused.
fn apply(main: bool, it: &Jv, before: &Jv) -> Option<Jv> {
    if !is_item(it) || !main {
        return None;
    }
    let before = before.truthy().then_some(before);
    if before.is_some_and(|b| truthy(b.get("hidden"))) {
        return None;
    }
    let stamp = it.get("updatedAt").and_then(Jv::as_str).unwrap_or(&[]);
    if let Some(Jv::Str(b)) = before.and_then(|b| b.get("updatedAt")) {
        if !b.is_empty() && b.as_slice() >= stamp {
            return None;
        }
    }
    let of = |k: &str| before.and_then(|b| b.get(k));
    let text_or = |k: &str, or: Jv| filled(it.get(k)).cloned().unwrap_or(or);
    let mut o = Jv::obj();
    o.set("id", it.get("id").cloned().unwrap_or(Jv::Null));
    o.set("deviceIds", nullish(of("deviceIds"), Jv::Arr(Vec::new())));
    o.set("alId", text_or("alId", nullish(of("alId"), Jv::Null)));
    o.set("nickname", it.get("nickname").cloned().unwrap_or(Jv::Null));
    o.set("avatar", text_or("avatar", Jv::Null));
    o.set("createdAt", text_or("createdAt", nullish(of("createdAt"), Jv::Str(stamp.to_vec()))));
    o.set("hidden", Jv::Bool(false));
    o.set("updatedAt", Jv::Str(stamp.to_vec()));
    o.set("leftAt", text_or("leftAt", Jv::Null));
    if let Some(c) = filled(it.get("cardAt")) {
        o.set("cardAt", c.clone());
    }
    if let Some(f) = clean_fields(it.get("fields")) {
        o.set("fields", f);
    }
    for k in ["leftPlace", "keptAt"] {
        if let Some(v) = filled(it.get(k)) {
            o.set(k, v.clone());
        }
    }
    Some(Jv::Obj(o))
}

pub fn query(q: Query) -> Result<Value, CoreError> {
    Ok(match q {
        Query::Pending { list, drop } => {
            let mut kept = pending(&list)?;
            if let Some(d) = drop {
                let d = Jv::from_value(&d);
                kept.retain(|p| !same(p.get("identityId"), Some(&d)));
            }
            json!(Jv::Arr(kept).text())
        }
        Query::Ask { main, records, pending: list, carried, now } => {
            if !main {
                return Ok(Value::Null);
            }
            ask(&elements(&records, "the identity list")?, &list, &carried, now)?
        }
        Query::Grant { main, record, keys, request, at } => grant_checks(main, &parse(&record, "the record")?, &parse(&keys, "the keys")?, &parse(&request, "the request")?, &at),
        Query::GrantOf { request, keys, at, signature, sealed, sealed_recovery } => {
            json!(grant_of(&parse(&request, "the request")?, &parse(&keys, "the keys")?, &at, &signature, &sealed, sealed_recovery.as_deref()))
        }
        Query::Complete { main, pending: list, grant, eudi } => complete_checks(main, &list, &parse(&grant, "the grant")?, &eudi)?,
        Query::Joined { own, grant, secret, recovery, record, al_id } => {
            joined(&parse(&own, "the pending entry")?, &parse(&grant, "the grant")?, &secret, recovery.as_deref(), &parse(&record, "the record")?, &al_id)
        }
        Query::Kind { payload } => kind(&parse(&payload, "the payload")?).map_or(Value::Null, |k| json!(k)),
        Query::Item { record, bindings } => json!(item(&parse(&record, "the record")?, &elements(&bindings, "the bindings")?).text()),
        Query::Read { main, records, bindings } => {
            if !main {
                return Ok(json!("[]"));
            }
            let b = elements(&bindings, "the bindings")?;
            let items: Vec<Jv> = elements(&records, "the identity list")?.iter().filter(|r| !truthy(r.get("hidden"))).map(|r| item(r, &b)).collect();
            json!(Jv::Arr(items).text())
        }
        Query::Apply { main, item: it, before } => match apply(main, &parse(&it, "the entry")?, &parse(&before, "the record")?) {
            Some(r) => json!({ "record": r.text() }),
            None => Value::Null,
        },
        Query::Removed { main, id, record } => json!(crate::js::truthy(Some(&id)) && main && parse(&record, "the record")?.truthy()),
    })
}
