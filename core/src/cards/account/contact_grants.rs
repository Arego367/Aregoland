//! A guardian's contact releases for a child (card 2.5.8; 454, 1707, 2943
//! D9/D11; cover 4456, piece 4456f), moved into the core from
//! `src/app/lib/contact-grants.ts`: the releases this guardian gave
//! `aregoland_call_grants` (one per child and contact; a reported one taken
//! only when newer, never over a deletion note; the pot's upsert and removal),
//! the revokes held until the child acknowledges them
//! `aregoland_pending_contact_revokes` (one per child and contact), what an
//! acknowledgement must carry and which held revoke it clears (a stamped one
//! names it by its `delivery_at`; an unstamped one only when it is not older),
//! the signed strings of a revoke and of its acknowledgement, which pairs a
//! revoke goes to, and how long a rate-limited approval waits.
//!
//! **Start module** (card 0.134.5), beside the other guardian parts: the
//! inbox listener and the sync pot ask from the start on.
//!
//! What stays on the web: signing and verifying, whether a key certifies a
//! child's id (card 4), whether a pair has a deletion note and which children
//! are mine (asked and handed in), the relay, the requests, the times, the
//! events.

use serde_json::{json, Value};

use crate::cards::circle::ask::{Ask, Run};
use crate::doors::keys;
use crate::formats::account::{key_self_certifies, public_from_jwk, verify_any_identity_signature};
use crate::jsv::jv::Jv;
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

#[derive(Debug, Clone)]
pub enum Query {
    /// TS `loadCallGrants()`, as JSON text.
    Grants,
    /// TS `grantId(childId, contactId)`.
    GrantId { child: String, contact: String },
    /// The pending revokes (`forChild`: only that child's), as JSON text.
    Pending { child: Option<String> },
    /// TS `revokeDeliveryAt(raw)`.
    DeliveryAt { raw: Value },
    /// TS `contactRevokeAckSignedData` (`kind: "ack"`) or the revoke's own (`"revoke"`).
    /// 4616c: `outcome` (`self` / `failed`) is signed into an ack that reports one.
    Signed { kind: String, child: String, contact: String, ts: String, delivery_at: String, outcome: String },
    /// TS `notifyContactRevoked`'s pairs: the positions, each child and contact once, both set.
    RevokePairs { grants: Value },
    /// TS `handleContactRevokedAck` up to the key checks: what to verify, or null.
    Ack { msg: Value },
    /// TS `ApprovalRateLimited`: the seconds from the answer, and the minutes.
    RateLimit { body: Value, header: Option<String> },
    /// The child side of a guardian's revoke (TS `handleChildContactRevoked`,
    /// use-child-actions.ts; native 4478k) up to the store: the fields, this
    /// child, one of my guardians (`myGuardian`, the caller's
    /// `isMyGuardianDevice`), the key (`known`: the contact's or the learned
    /// one; else the frame's own when it certifies itself to the guardian's
    /// id, named back as `learn`) and the signature. `{drop: why}` or
    /// `{ok, contact, parent, timestamp, deliveryAt, learn}`.
    ChildRevoke { msg: Value, me: String, my_guardian: bool, known: Option<Value> },
    /// Its counterpart, a guardian's release (TS `applyApprovedContact`; native
    /// 7283v), up to the replay ledger: the same steps, and an unconfirmed
    /// guardian (`confirmed`, 1346) releases nothing. A drop as `not_guardian`
    /// carries `signedData`, what the caller's signed refusal proves with; the
    /// sealed name is covered by the signature, so no other can be hung on.
    ChildGrant { msg: Value, me: String, my_guardian: bool, confirmed: bool, known: Option<Value> },
}

#[derive(Debug, Clone)]
pub enum Action {
    /// TS `recordCallGrant(grant)` (`grant` as JSON text, `now` for no time): `{stored, grant}`.
    Record { grant: String, now: f64 },
    /// TS `dropCallGrant` / `removeCallGrant`: `{stored}`.
    Drop { child: String, contact: String },
    /// TS `adoptReportedGrant` (`resurrected` = the deletion note, the web's): `{did, grant?, removedAt?}`.
    Adopt { report: String, resurrected: bool },
    /// The pot's `applyUpsert`: `{applied}`.
    PotUpsert { grant: String },
    /// The pot's `applyRemove`: `{applied}`.
    PotRemove { id: String },
    /// TS `removeCallGrantsForContact`: the removed grants as JSON text, `{removed, stored}`.
    RemoveForContact { contact: String },
    /// TS `dropCallGrantsForChildren` with the children the web's match named:
    /// `{count}` (the grants). 4616b: the held revokes of these children go too.
    DropForChildren { children: Vec<String> },
    /// TS `enqueuePendingContactRevoke`: `{stored}`.
    Enqueue { child: String, contact: String, now: f64 },
    /// TS `removePendingContactRevoke`.
    Dequeue { child: String, contact: String },
    /// TS `handleContactRevokedAck` after the key checks: `{cleared}`.
    /// 4616c: `outcome` as the ack reported it (`""` = removed).
    AckClear { child: String, contact: String, delivery_at: String, timestamp: String, outcome: String, answers: Option<Value> },
}

impl Query {
    pub fn from_value(v: Value) -> Result<Query, String> {
        let (q, mut m) = Members::tagged(v, "q", "contact grants question")?;
        let out = match q.as_str() {
            "grants" => Query::Grants,
            "grantId" => Query::GrantId { child: m.string("child")?, contact: m.string("contact")? },
            "pending" => Query::Pending { child: m.opt_string("child")? },
            "deliveryAt" => Query::DeliveryAt { raw: m.opt_value("raw")?.unwrap_or(Value::Null) },
            "signed" => Query::Signed { kind: m.string("kind")?, child: m.string("child")?, contact: m.string("contact")?, ts: m.string("ts")?, delivery_at: m.string("deliveryAt")?, outcome: outcome(m.opt_string("outcome")?) },
            "revokePairs" => Query::RevokePairs { grants: m.required("grants")? },
            "ack" => Query::Ack { msg: m.opt_value("msg")?.unwrap_or(Value::Null) },
            "rateLimit" => Query::RateLimit { body: m.opt_value("body")?.unwrap_or(Value::Null), header: m.opt_string("header")? },
            "childRevoke" => Query::ChildRevoke {
                msg: m.opt_value("msg")?.unwrap_or(Value::Null),
                me: m.string("me")?,
                my_guardian: m.bool("myGuardian")?,
                known: m.opt_value("known")?.filter(|k| !k.is_null()),
            },
            "childGrant" => Query::ChildGrant {
                msg: m.opt_value("msg")?.unwrap_or(Value::Null),
                me: m.string("me")?,
                my_guardian: m.bool("myGuardian")?,
                confirmed: m.bool("confirmed")?,
                known: m.opt_value("known")?.filter(|k| !k.is_null()),
            },
            other => return Err(format!("contact grants question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

impl Action {
    pub fn from_value(v: Value) -> Result<Action, String> {
        let (op, mut m) = Members::tagged(v, "op", "contact grants action")?;
        let out = match op.as_str() {
            "record" => Action::Record { grant: m.string("grant")?, now: m.number("now")? },
            "drop" => Action::Drop { child: m.string("child")?, contact: m.string("contact")? },
            "adopt" => Action::Adopt { report: m.string("report")?, resurrected: m.bool("resurrected")? },
            "potUpsert" => Action::PotUpsert { grant: m.string("grant")? },
            "potRemove" => Action::PotRemove { id: m.string("id")? },
            "removeForContact" => Action::RemoveForContact { contact: m.string("contact")? },
            "dropForChildren" => Action::DropForChildren { children: m.strings("children")? },
            "enqueue" => Action::Enqueue { child: m.string("child")?, contact: m.string("contact")?, now: m.number("now")? },
            "dequeue" => Action::Dequeue { child: m.string("child")?, contact: m.string("contact")? },
            "ackClear" => Action::AckClear {
                child: m.string("child")?,
                contact: m.string("contact")?,
                delivery_at: m.string("deliveryAt")?,
                timestamp: m.string("timestamp")?,
                outcome: outcome(m.opt_string("outcome")?),
                answers: m.opt_value("answers")?,
            },
            other => return Err(format!("contact grants action: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

fn parse(t: &str) -> Result<Jv, CoreError> {
    Jv::parse(t).ok_or_else(|| CoreError::Format("contact grants: not JSON".into()))
}

/// `readLocalList` (with the shelf).
fn list(cx: &Context, key: &crate::doors::LocalKey) -> Vec<Jv> {
    let raw = cx.store.get(key).ok().flatten().and_then(|b| String::from_utf8(b).ok()).unwrap_or_default();
    if raw.is_empty() {
        return Vec::new();
    }
    match Jv::parse(&raw) {
        Some(Jv::Arr(a)) => a,
        _ => Vec::new(),
    }
}

/// `writeLocalList`: an empty list is dropped; `true` when stored.
fn save(cx: &Context, key: &crate::doors::LocalKey, items: &[Jv]) -> bool {
    if items.is_empty() {
        let _ = cx.store.remove(key);
        return true;
    }
    cx.store.put(key, Jv::Arr(items.to_vec()).text().as_bytes()).is_ok()
}

fn grants(cx: &Context) -> Vec<Jv> {
    list(cx, &keys::AREGOLAND_CALL_GRANTS)
}

fn pending(cx: &Context) -> Vec<Jv> {
    list(cx, &keys::AREGOLAND_PENDING_CONTACT_REVOKES)
}

fn same(a: Option<&Jv>, b: Option<&Jv>) -> bool {
    match (a, b) {
        (None, None) => true,
        (Some(x), Some(y)) => x.strict_eq(y),
        _ => false,
    }
}

/// `g.childId === child && g.contactId === contact` on a stored entry (`null` throws, as it did).
fn is_pair(g: &Jv, child: Option<&Jv>, contact: Option<&Jv>) -> Result<bool, CoreError> {
    Ok(same(g.prop("childId")?, child) && same(g.prop("contactId")?, contact))
}

/// TS `putCallGrant`: the pair replaced, the grant last.
fn put(cx: &Context, grant: &Jv) -> Result<bool, CoreError> {
    let (c, k) = (grant.get("childId"), grant.get("contactId"));
    let mut next = Vec::new();
    for g in grants(cx) {
        if !is_pair(&g, c, k)? {
            next.push(g);
        }
    }
    next.push(grant.clone());
    Ok(save(cx, &keys::AREGOLAND_CALL_GRANTS, &next))
}

fn drop_pair(cx: &Context, child: &Jv, contact: &Jv) -> Result<bool, CoreError> {
    let mut next = Vec::new();
    for g in grants(cx) {
        if !is_pair(&g, Some(child), Some(contact))? {
            next.push(g);
        }
    }
    Ok(save(cx, &keys::AREGOLAND_CALL_GRANTS, &next))
}

fn find(cx: &Context, child: Option<&Jv>, contact: Option<&Jv>) -> Result<Option<Jv>, CoreError> {
    for g in grants(cx) {
        if is_pair(&g, child, contact)? {
            return Ok(Some(g));
        }
    }
    Ok(None)
}

/// `a >= b` / `a > b` for the issue stamps (numbers as stored; anything else
/// compares as JavaScript would — NaN never holds).
fn num(v: Option<&Jv>) -> f64 {
    match v {
        None => f64::NAN,
        Some(v) => crate::js::js_number(&v.to_value()),
    }
}

fn grant_id(child: &str, contact: &str) -> String {
    if child.is_empty() || contact.is_empty() { String::new() } else { format!("{child}|{contact}") }
}

/// The stored grant, members in the web's order; `undefined` ones are left out.
/// `answer` (6682): what the released person answered to the child's request;
/// `asked` (6682x): when the child asked, kept beside a `waiting`.
fn grant_record(child: &Jv, contact: &Jv, name: Option<Jv>, jwk: Option<Jv>, issued: Jv, answer: Option<&'static str>, asked: Option<f64>) -> Jv {
    let mut o = Jv::obj();
    o.set("childId", child.clone());
    o.set("contactId", contact.clone());
    if let Some(n) = name {
        o.set("contactDisplayName", n);
    }
    if let Some(j) = jwk {
        o.set("contactPublicKeyJwk", j);
    }
    o.set("issuedAt", issued);
    if let Some(a) = answer {
        o.set("answer", Jv::s(a));
    }
    if let Some(t) = asked.filter(|_| answer == Some("waiting")) {
        o.set("askedAt", Jv::Num(t));
    }
    Jv::Obj(o)
}

/// 6682: the answer of a released person to the child's contact request, as it
/// stands with the child and in the guardian's grant: `waiting` (asked, no
/// answer known), `off` (their switch for requests by recommendation or link
/// refused it), `accepted` (they hold the child). Any other text is none.
pub(crate) fn answer_word(v: Option<&Jv>) -> Option<&'static str> {
    ["waiting", "off", "accepted"].into_iter().find(|w| v.is_some_and(|v| v.is_str(w)))
}

/// 6682x: when the child asked the released person (`askedAt`, unix ms).
pub(crate) fn asked_at(v: Option<&Jv>) -> Option<f64> {
    match v.and_then(|v| v.get("askedAt")) {
        Some(Jv::Num(n)) if n.is_finite() && *n > 0.0 => Some(*n),
        _ => None,
    }
}

/// TS `adoptReportedGrant`.
fn adopt(cx: &Context, r: &Jv, resurrected: bool) -> Result<Value, CoreError> {
    let no = json!({ "did": false });
    let (child, contact) = (r.get("childId").cloned().unwrap_or(Jv::Null), r.get("contactId").cloned().unwrap_or(Jv::Null));
    // `Number.isFinite(atMs)` takes only a number.
    let at = match r.get("atMs") {
        Some(Jv::Num(n)) => *n,
        _ => f64::NAN,
    };
    // `grantId`: both truthy, joined as texts.
    let id = if child.truthy() && contact.truthy() {
        format!("{}|{}", crate::js::js_string(&child.to_value()), crate::js::js_string(&contact.to_value()))
    } else {
        String::new()
    };
    if id.is_empty() || !at.is_finite() || at <= 0.0 {
        return Ok(no);
    }
    let existing = find(cx, Some(&child), Some(&contact))?;
    if r.get("granted").is_some_and(Jv::truthy) {
        let answer = answer_word(r.get("answer"));
        let asked = asked_at(Some(r));
        // 6682: the same grant, answered meanwhile — only the answer (and when it was asked) moves.
        if let (Some(Jv::Obj(e)), Some(a), false) = (&existing, answer, resurrected) {
            if num(e.get("issuedAt")) == at && (answer_word(e.get("answer")) != Some(a) || (a == "waiting" && asked.is_some() && asked != asked_at(existing.as_ref()))) {
                let mut next = e.clone();
                next.set("answer", Jv::s(a));
                if let Some(t) = asked {
                    next.set("askedAt", Jv::Num(t));
                }
                return Ok(json!({ "did": put(cx, &Jv::Obj(next))? }));
            }
        }
        if existing.as_ref().is_some_and(|e| num(e.get("issuedAt")) >= at) || resurrected {
            return Ok(no);
        }
        // `report.contactDisplayName || existing?.contactDisplayName`,
        // `report.contactPublicKeyJwk ?? existing?.contactPublicKeyJwk`.
        let name = match r.get("contactDisplayName") {
            Some(n) if n.truthy() => Some(n.clone()),
            _ => existing.as_ref().and_then(|e| e.get("contactDisplayName").cloned()),
        };
        let jwk = match r.get("contactPublicKeyJwk") {
            Some(j) if !matches!(j, Jv::Null) => Some(j.clone()),
            _ => existing.as_ref().and_then(|e| e.get("contactPublicKeyJwk").cloned()),
        };
        let stored = grant_record(&child, &contact, name, jwk, Jv::Num(at), answer, asked);
        if !put(cx, &stored)? {
            return Ok(no);
        }
        return Ok(json!({ "did": true, "grant": stored.text() }));
    }
    if existing.is_none() || existing.as_ref().is_some_and(|e| num(e.get("issuedAt")) > at) {
        return Ok(no);
    }
    if !drop_pair(cx, &child, &contact)? {
        return Ok(no);
    }
    Ok(json!({ "did": true, "removedId": id, "removedAt": crate::jsv::jv::num_value(at) }))
}

/// 4616c: what a child reports back on a revoke it could not carry out the
/// usual way — `self` (from 12 the child decides its contacts itself, 987:
/// nothing was removed) or `failed` (the removal did not land; the guardian
/// keeps the revoke and delivers it again). Anything else is the plain ack:
/// the contact is gone.
fn outcome(raw: Option<String>) -> String {
    match raw.as_deref() {
        Some(o @ ("self" | "failed")) => o.to_string(),
        _ => String::new(),
    }
}

/// TS `REVOKE_DELIVERY_AT_RE`: 1 to 16 digits.
fn delivery_at(v: &Value) -> String {
    match v.as_str() {
        Some(s) if (1..=16).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_digit()) => s.to_string(),
        _ => String::new(),
    }
}

/// TS `handleContactRevokedAck` before the key checks: the fields, the held revoke.
fn ack(cx: &Context, msg: &Value) -> Result<Value, CoreError> {
    let s = |k: &str| msg.get(k).and_then(Value::as_str).filter(|x| !x.is_empty()).map(String::from);
    let (Some(child), Some(contact)) = (s("child_id"), s("contact_device_id")) else { return Ok(Value::Null) };
    let jwk = msg.get("child_public_key_jwk").filter(|j| j.is_object() || j.is_array()).cloned();
    let (Some(jwk), Some(signature), Some(timestamp)) = (jwk, s("signature"), s("timestamp")) else {
        return Ok(json!({ "unsigned": true }));
    };
    let held = {
        let mut found = None;
        for p in pending(cx) {
            if is_pair(&p, Some(&Jv::s(&child)), Some(&Jv::s(&contact)))? {
                found = Some(p);
                break;
            }
        }
        found
    };
    if held.is_none() {
        return Ok(Value::Null);
    }
    let at = delivery_at(msg.get("delivery_at").unwrap_or(&Value::Null));
    let out = outcome(msg.get("outcome").and_then(Value::as_str).map(String::from));
    let data = signed("ack", &child, &contact, &timestamp, &at, &out)?;
    Ok(json!({ "child": child, "contact": contact, "jwk": jwk, "signature": signature, "timestamp": timestamp, "deliveryAt": at, "outcome": out, "data": data }))
}

/// TS `handleChildContactRevoked` and `applyApprovedContact` before the
/// store: every check that drops a guardian's word on a contact. The order is the web's: the contact, this child,
/// the signature fields, one of my guardians, the key, the signature.
fn guardian_word(
    msg: &Value,
    me: &str,
    my_guardian: bool,
    confirmed: bool,
    known: Option<&Value>,
    data: impl Fn(&str, &str) -> Result<String, CoreError>,
) -> Result<Value, CoreError> {
    let s = |k: &str| msg.get(k).and_then(Value::as_str).filter(|x| !x.is_empty()).map(String::from);
    let drop = |why: &str| Ok(json!({ "drop": why }));
    let Some(contact) = s("contact_device_id") else { return drop("fields") };
    if me.is_empty() || contact == me {
        return drop("self");
    }
    if let Some(child) = msg.get("child_id").and_then(Value::as_str) {
        if child != me {
            return drop("other_child");
        }
    }
    let (Some(parent), Some(signature), Some(timestamp)) = (s("parent_id"), s("signature"), s("timestamp")) else {
        return drop("unsigned");
    };
    if !my_guardian {
        return Ok(json!({ "drop": "not_guardian", "signedData": data(&contact, &timestamp)? }));
    }
    if !confirmed {
        return drop("guardian_not_confirmed");
    }
    // `resolveGuardianPublicKey`: the known key first; the frame's own only
    // when it certifies itself to the guardian's id.
    let (key, learn) = match known.and_then(public_from_jwk) {
        Some(k) => (k, Value::Null),
        None => {
            let fallback = msg.get("parent_public_key_jwk").filter(|j| j.is_object()).cloned();
            match fallback.as_ref().and_then(public_from_jwk) {
                Some(k) if key_self_certifies(&parent, &k) => (k, fallback.unwrap_or(Value::Null)),
                _ => return drop("no_key"),
            }
        }
    };
    if !verify_any_identity_signature(&key, &signature, &data(&contact, &timestamp)?) {
        return drop("bad_signature");
    }
    let at = delivery_at(msg.get("delivery_at").unwrap_or(&Value::Null));
    Ok(json!({ "ok": true, "contact": contact, "parent": parent, "timestamp": timestamp, "deliveryAt": at, "learn": learn }))
}

/// The signed strings. An ack that reports an outcome (4616c) signs it in, so
/// the relay cannot turn „removed" into „not removed" or back; the plain ack
/// keeps its old string, so an older guardian still clears it.
fn signed(kind: &str, child: &str, contact: &str, ts: &str, at: &str, outcome: &str) -> Result<String, CoreError> {
    Ok(match kind {
        "ack" if !outcome.is_empty() => format!("{child}revoke_contact_child_ack{contact}{ts}|{at}|{outcome}"),
        "ack" if at.is_empty() => format!("{child}revoke_contact_child_ack{contact}{ts}"),
        "ack" => format!("{child}revoke_contact_child_ack{contact}{ts}|{at}"),
        "revoke" => format!("{child}revoke_contact_child{contact}{ts}"),
        other => return Err(CoreError::Format(format!("contact grants: no signed string `{other}`"))),
    })
}

/// After the key checks: a stamped ack names the held revoke by its
/// `createdAt`; an unstamped one clears unless its stamp is older (2943 D11).
///
/// 4616c: the outcome decides what happens to the held revoke. Removed (the
/// plain ack) and `self` end it — the child has answered, there is nothing
/// left to deliver; `failed` keeps it, marked `failed: true`, so the
/// guardian sees it did not land, and the next delivery tries again. The
/// answer names the outcome for the web's record.
fn ack_clear(cx: &Context, ask: &mut Ask, child: &str, contact: &str, at: &str, ts: &str, outcome: &str) -> Run<Value> {
    let (c, k) = (Jv::s(child), Jv::s(contact));
    let all = pending(cx);
    let mut held = None;
    for p in &all {
        if is_pair(p, Some(&c), Some(&k))? {
            held = Some(p.clone());
            break;
        }
    }
    let Some(held) = held else { return Ok(json!({ "cleared": false, "why": "none" })) };
    let created = held.get("createdAt");
    if !at.is_empty() {
        if crate::js::js_string(&created.map_or(Value::Null, Jv::to_value)) != at || created.is_none() {
            return Ok(json!({ "cleared": false, "why": "other" }));
        }
    } else {
        let t = ask.date_parse(&ts.encode_utf16().collect::<Vec<u16>>()).unwrap_or(f64::NAN);
        ask.check()?;
        if t.is_finite() && t < num(created) {
            return Ok(json!({ "cleared": false, "why": "older" }));
        }
    }
    if outcome == "failed" {
        if matches!(held.get("failed"), Some(Jv::Bool(true))) {
            return Ok(json!({ "cleared": false, "failed": true, "changed": false }));
        }
        let mut next = Vec::new();
        for p in all {
            if is_pair(&p, Some(&c), Some(&k))? {
                let mut o = p.spread();
                o.set("failed", Jv::Bool(true));
                next.push(Jv::Obj(o));
            } else {
                next.push(p);
            }
        }
        save(cx, &keys::AREGOLAND_PENDING_CONTACT_REVOKES, &next);
        return Ok(json!({ "cleared": false, "failed": true, "changed": true }));
    }
    let mut rest = Vec::new();
    for p in all {
        if !is_pair(&p, Some(&c), Some(&k))? {
            rest.push(p);
        }
    }
    save(cx, &keys::AREGOLAND_PENDING_CONTACT_REVOKES, &rest);
    Ok(json!({ "cleared": true, "outcome": if outcome.is_empty() { "removed" } else { outcome } }))
}

pub fn query(cx: &Context, q: Query) -> Result<Value, CoreError> {
    Ok(match q {
        Query::Grants => json!(Jv::Arr(grants(cx)).text()),
        Query::GrantId { child, contact } => json!(grant_id(&child, &contact)),
        Query::Pending { child } => {
            let mut out = Vec::new();
            for p in pending(cx) {
                // `!forChildId || p.childId === forChildId` (a `null` entry throws).
                let keep = match child.as_deref().filter(|c| !c.is_empty()) {
                    None => true,
                    Some(c) => p.prop("childId")?.is_some_and(|x| x.is_str(c)),
                };
                if keep {
                    out.push(p);
                }
            }
            json!(Jv::Arr(out).text())
        }
        Query::DeliveryAt { raw } => json!(delivery_at(&raw)),
        Query::Signed { kind, child, contact, ts, delivery_at, outcome } => json!(signed(&kind, &child, &contact, &ts, &delivery_at, &outcome)?),
        Query::RevokePairs { grants } => {
            // The positions of the pairs to revoke: both truthy, each pair once.
            let mut seen = std::collections::HashSet::new();
            let mut out = Vec::new();
            for (i, g) in grants.as_array().map(|a| a.as_slice()).unwrap_or(&[]).iter().enumerate() {
                let (c, k) = (Jv::from_value(&g["childId"]), Jv::from_value(&g["contactId"]));
                if !c.truthy() || !k.truthy() {
                    continue;
                }
                if seen.insert(format!("{}|{}", crate::js::js_string(&c.to_value()), crate::js::js_string(&k.to_value()))) {
                    out.push(json!(i));
                }
            }
            Value::Array(out)
        }
        Query::Ack { msg } => ack(cx, &msg)?,
        Query::ChildRevoke { msg, me, my_guardian, known } => {
            guardian_word(&msg, &me, my_guardian, true, known.as_ref(), |contact, ts| signed("revoke", &me, contact, ts, "", ""))?
        }
        Query::ChildGrant { msg, me, my_guardian, confirmed, known } => {
            // TS `contactApprovalSignedData`; the server's route signs the same (`child-approve-contact`).
            let name = msg.get("display_name_encrypted").and_then(Value::as_str).unwrap_or("");
            guardian_word(&msg, &me, my_guardian, confirmed, known.as_ref(), |contact, ts| Ok(format!("{me}approve_contact{contact}{ts}{name}")))?
        }
        Query::RateLimit { body, header } => {
            // `Number(body?.retry_after ?? resp.headers.get("Retry-After"))`.
            let v = match body.get("retry_after") {
                Some(x) if !x.is_null() => x.clone(),
                _ => header.map_or(Value::Null, Value::String),
            };
            let sec = crate::js::js_number(&v);
            if sec.is_finite() && sec > 0.0 {
                json!({ "sec": crate::jsv::jv::num_value(sec), "minutes": crate::jsv::jv::num_value((sec / 60.0).ceil().max(1.0)) })
            } else {
                json!({ "sec": null, "minutes": null })
            }
        }
    })
}

pub fn act(cx: &Context, a: Action) -> Result<(Value, bool), CoreError> {
    let answer = match a {
        Action::Record { grant, now } => {
            let g = parse(&grant)?;
            let (child, contact) = (g.get("childId").cloned().unwrap_or(Jv::Null), g.get("contactId").cloned().unwrap_or(Jv::Null));
            if !child.truthy() || !contact.truthy() {
                return Ok((json!({ "stored": false }), false));
            }
            let issued = match g.get("issuedAt") {
                None | Some(Jv::Null) => Jv::Num(now),
                Some(v) => v.clone(),
            };
            // `contactDisplayName: grant.contactDisplayName` — an `undefined` member is left out when written.
            // 6682: released again while the child already has the person's yes — it stands.
            let was = find(cx, Some(&child), Some(&contact))?.and_then(|e| answer_word(e.get("answer")));
            let answer = if was == Some("accepted") { was } else { answer_word(g.get("answer")) };
            let stored = grant_record(&child, &contact, g.get("contactDisplayName").cloned(), g.get("contactPublicKeyJwk").cloned(), issued, answer, asked_at(Some(&g)));
            if !put(cx, &stored)? {
                return Ok((json!({ "stored": false }), false));
            }
            json!({ "stored": true, "grant": stored.text() })
        }
        Action::Drop { child, contact } => json!({ "stored": drop_pair(cx, &Jv::s(&child), &Jv::s(&contact))? }),
        Action::Adopt { report, resurrected } => adopt(cx, &parse(&report)?, resurrected)?,
        Action::PotUpsert { grant } => {
            let g = parse(&grant)?;
            let existing = find(cx, g.get("childId"), g.get("contactId"))?;
            if existing.is_some_and(|e| num(e.get("issuedAt")) >= num(g.get("issuedAt"))) {
                json!({ "applied": false })
            } else {
                json!({ "applied": put(cx, &g)? })
            }
        }
        Action::PotRemove { id } => {
            // `id.split("|")`: the first two parts (a missing one is `undefined`).
            let mut parts = id.split('|');
            let (c, k) = (parts.next().map(Jv::s), parts.next().map(Jv::s));
            let mut had = false;
            for g in grants(cx) {
                if is_pair(&g, c.as_ref(), k.as_ref())? {
                    had = true;
                    break;
                }
            }
            let applied = had && {
                let mut next = Vec::new();
                for g in grants(cx) {
                    if !is_pair(&g, c.as_ref(), k.as_ref())? {
                        next.push(g);
                    }
                }
                save(cx, &keys::AREGOLAND_CALL_GRANTS, &next)
            };
            json!({ "applied": applied })
        }
        Action::RemoveForContact { contact } => {
            if contact.is_empty() {
                return Ok((json!({ "removed": "[]", "stored": false }), false));
            }
            let all = grants(cx);
            let mut removed = Vec::new();
            let mut rest = Vec::new();
            for g in all {
                if g.prop("contactId")?.is_some_and(|x| x.is_str(&contact)) { removed.push(g) } else { rest.push(g) }
            }
            let stored = !removed.is_empty() && save(cx, &keys::AREGOLAND_CALL_GRANTS, &rest);
            json!({ "removed": Jv::Arr(removed).text(), "stored": stored })
        }
        Action::DropForChildren { children } => {
            let all = grants(cx);
            let mut rest = Vec::new();
            for g in &all {
                let c = g.prop("childId")?;
                if !c.is_some_and(|c| children.iter().any(|x| c.is_str(x))) {
                    rest.push(g.clone());
                }
            }
            let count = if rest.len() == all.len() {
                0
            } else if save(cx, &keys::AREGOLAND_CALL_GRANTS, &rest) {
                all.len() - rest.len()
            } else {
                0
            };
            // 4616b: a revoke held for a child that left this guardian has no
            // one to reach any more — it goes with the child.
            let held = pending(cx);
            let mut kept = Vec::new();
            for p in &held {
                let c = p.prop("childId")?;
                if !c.is_some_and(|c| children.iter().any(|x| c.is_str(x))) {
                    kept.push(p.clone());
                }
            }
            if kept.len() != held.len() {
                save(cx, &keys::AREGOLAND_PENDING_CONTACT_REVOKES, &kept);
            }
            json!({ "count": count, "revokes": held.len() - kept.len() })
        }
        Action::Enqueue { child, contact, now } => {
            if child.is_empty() || contact.is_empty() {
                return Ok((json!({ "stored": false }), false));
            }
            let mut all = pending(cx);
            for p in &all {
                if is_pair(p, Some(&Jv::s(&child)), Some(&Jv::s(&contact)))? {
                    return Ok((json!({ "stored": true }), false));
                }
            }
            let mut o = Jv::obj();
            o.set("childId", Jv::s(&child));
            o.set("contactId", Jv::s(&contact));
            o.set("createdAt", Jv::Num(now));
            all.push(Jv::Obj(o));
            json!({ "stored": save(cx, &keys::AREGOLAND_PENDING_CONTACT_REVOKES, &all) })
        }
        Action::Dequeue { child, contact } => {
            if !child.is_empty() && !contact.is_empty() {
                let all = pending(cx);
                let mut rest = Vec::new();
                for p in &all {
                    if !is_pair(p, Some(&Jv::s(&child)), Some(&Jv::s(&contact)))? {
                        rest.push(p.clone());
                    }
                }
                if rest.len() != all.len() {
                    save(cx, &keys::AREGOLAND_PENDING_CONTACT_REVOKES, &rest);
                }
            }
            Value::Null
        }
        Action::AckClear { child, contact, delivery_at, timestamp, outcome, answers } => {
            let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
            let run = ack_clear(cx, &mut ask, &child, &contact, &delivery_at, &timestamp, &outcome);
            ask.finish(run)?
        }
    };
    Ok((answer, false))
}
