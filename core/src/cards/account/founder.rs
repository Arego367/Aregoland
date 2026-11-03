//! The founder key rules (card 2 „Konto-Schlüssel" for a house's founder,
//! card 6 6.119; 1617, 3510z/ab/aw/cd), moved into the core from
//! `src/app/lib/founder-acting.ts`, `founder-signing.ts`,
//! `founder-record-currency.ts` and `founder-transfer-approval.ts` (3642o,
//! card 2 rest part 5d, 3995b):
//!
//! * which devices are the founder's: the founder device first, then the
//!   siblings of its member entry (`founderDeviceIds`); whether a sender is
//!   one of them (`isFounderSender`); whether this device is
//!   (`isFounderDevice`: the founder device, an account sibling of it, or in
//!   the founder's member entry); which one acts right now (`actingDeviceOf`:
//!   the first of the election order that is this device or present);
//! * the sibling persona: a device the founder's account-signed device proof
//!   lists signs AS the founder device, with the proof's key and certificate,
//!   only while the proof names the account key this device holds now;
//! * which founder records were signed with a retired account key (the
//!   lineage part answers „retired");
//! * our approval of a founder hand-over: its canonical form (word for word
//!   `signaling-server/transfer-approval.js`) and its check against the keys
//!   the app ships, for exactly the hand-over it names.
//!
//! **Start module** (card 0.134.5): the receivers ask `isFounderSender` and
//! the house screen asks which device acts from the first screen; the lineage
//! part the retired filter asks is there too.
//!
//! What stays on the web: where the inputs come from (the identity, the
//! house store, the own device order and presence, the house identity), the
//! re-signing itself (`founder-record-resign.ts`, card 6 code), and the event
//! list that tells the page the acting device may have changed.
//!
//! The member-device reading here is card 6's `memberDeviceIds` /
//! `memberHasDevice` (spaces-domain.ts) as the founder rules read it; it
//! moves with card 6's house store and is kept equal by the vectors.
//!
//! **JavaScript's rules kept.** Values cross as JSON text; truthiness and
//! `===` are JavaScript's (two objects are never equal); a member read on
//! `null` and a list method on something that is no list throw where the
//! web threw; `join` writes numbers as JavaScript does.

use serde_json::{json, Value};

use crate::cards::account::account_key::matches;
use crate::cards::account::lineage::{verify_key, Lineage};
use crate::cards::account::roster::truthy;
use crate::js::{atob, JsObject};
use crate::jsv::jv::{lossy, type_error, Jv};
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

/// The keys our approvals are checked against — the app's shipped list
/// (`FOUNDER_TRANSFER_APPROVAL_KEYS`, 2983f: the key made 01.10.2026 on the
/// app server). A list, so a change can run over both for one release.
pub const FOUNDER_TRANSFER_APPROVAL_KEYS: &[(&str, &str)] = &[("92AchYQqLyIXaSFIpgqPc6p3SJf5V8mjD3b5w9MQh6w", "r5VZi1G3135ZDKKdfTApaRGHuL1woBnkz-ATfHyY-dw")];

#[derive(Debug, Clone)]
pub enum Query {
    /// TS `founderDeviceIds(space)`.
    DeviceIds { space: Option<Jv> },
    /// TS `isFounderSender(space, senderId)`.
    IsSender { space: Option<Jv>, sender: Option<Jv> },
    /// TS `isFounderDevice(space, identity, siblings)` with the identity's id.
    IsDevice { space: Option<Jv>, me: Option<Jv>, siblings: Jv },
    /// TS `actingDeviceOf(order, me, present)`.
    Acting { order: Jv, me: Jv, present: Jv },
    /// The proof's half of TS `founderSiblingPersona`: `{identityPublicKeyJwk,
    /// accountKeyCert}` as JSON text, or `null`.
    Persona { me: Jv, account: Jv, proof: Option<Jv> },
    /// TS `signedWithRetiredKey(record)`.
    RetiredRecord { record: Option<Jv> },
    /// TS `retiredKeyRecords(records)`: the positions, order kept.
    RetiredRecords { records: Jv },
    /// TS `approvalCanonical(a)`.
    Canonical { a: Jv },
    /// TS `verifyFounderTransferApproval(approval, urkunde, keys)`; without
    /// `keys` the shipped ones.
    Approval { approval: Option<Jv>, urkunde: Jv, keys: Option<Jv> },
    /// The shipped keys as `{kty, crv, x, y}` (JSON text) — kept equal to the web's list.
    ApprovalKeys,
}

fn opt_text(m: &mut Members, k: &str) -> Result<Option<Jv>, String> {
    match m.opt_string(k)? {
        Some(t) => Jv::parse(&t).map(Some).ok_or_else(|| format!("founder: `{k}` is no JSON text")),
        None => Ok(None),
    }
}

fn text(m: &mut Members, k: &str) -> Result<Jv, String> {
    opt_text(m, k)?.ok_or_else(|| format!("founder: `{k}` is missing"))
}

impl Query {
    pub fn from_value(v: Value) -> Result<Query, String> {
        let (q, mut m) = Members::tagged(v, "q", "founder question")?;
        let out = match q.as_str() {
            "deviceIds" => Query::DeviceIds { space: opt_text(&mut m, "space")? },
            "isSender" => Query::IsSender { space: opt_text(&mut m, "space")?, sender: opt_text(&mut m, "sender")? },
            "isDevice" => Query::IsDevice { space: opt_text(&mut m, "space")?, me: opt_text(&mut m, "me")?, siblings: text(&mut m, "siblings")? },
            "acting" => Query::Acting { order: text(&mut m, "order")?, me: text(&mut m, "me")?, present: text(&mut m, "present")? },
            "persona" => Query::Persona { me: text(&mut m, "me")?, account: text(&mut m, "account")?, proof: opt_text(&mut m, "proof")? },
            "retiredRecord" => Query::RetiredRecord { record: opt_text(&mut m, "record")? },
            "retiredRecords" => Query::RetiredRecords { records: text(&mut m, "records")? },
            "canonical" => Query::Canonical { a: text(&mut m, "a")? },
            "approval" => Query::Approval { approval: opt_text(&mut m, "approval")?, urkunde: text(&mut m, "urkunde")?, keys: opt_text(&mut m, "keys")? },
            "approvalKeys" => Query::ApprovalKeys,
            other => return Err(format!("founder question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

// ── values as JavaScript reads them ─────────────────────────────────────────

/// `v?.k`: a member of an object; nothing on anything else (`null?.k`,
/// `(5).k`, `"s".k` and `[].k` read nothing here).
fn opt_member<'a>(v: Option<&'a Jv>, k: &str) -> Option<&'a Jv> {
    match v {
        Some(Jv::Obj(_)) => v.and_then(|o| o.get(k)),
        _ => None,
    }
}

/// `v.k` where the web did not guard: `null`/`undefined` throw.
fn member<'a>(v: Option<&'a Jv>, k: &str) -> Result<Option<&'a Jv>, CoreError> {
    match v {
        None | Some(Jv::Null) => Err(type_error(&format!("founder: cannot read `{k}` of null"))),
        other => Ok(opt_member(other, k)),
    }
}

/// `a === b`: two objects (or lists) are never the same; `undefined` is.
fn same(a: Option<&Jv>, b: Option<&Jv>) -> bool {
    match (a, b) {
        (None, None) => true,
        (Some(Jv::Obj(_) | Jv::Arr(_)), _) | (_, Some(Jv::Obj(_) | Jv::Arr(_))) => false,
        (Some(x), Some(y)) => x == y,
        _ => false,
    }
}

/// `xs?.method(…)` on a value that may be absent: `None` for nullish, the
/// list for a list, a throw for anything else (no such method).
fn list_of<'a>(v: Option<&'a Jv>, what: &str) -> Result<Option<&'a [Jv]>, CoreError> {
    match v {
        None | Some(Jv::Null) => Ok(None),
        Some(Jv::Arr(a)) => Ok(Some(a)),
        Some(_) => Err(type_error(&format!("founder: `{what}` is not a function"))),
    }
}

// ── which devices are the founder's ─────────────────────────────────────────

/// TS `founderEntry`: the member entry under the founder device's id.
fn founder_entry(space: Option<&Jv>) -> Result<Option<&Jv>, CoreError> {
    let founder = opt_member(space, "founderId");
    if !truthy(founder) {
        return Ok(None);
    }
    let Some(members) = list_of(opt_member(space, "members"), "members.find")? else { return Ok(None) };
    for m in members {
        if same(member(Some(m), "deviceId")?, founder) {
            return Ok(Some(m));
        }
    }
    Ok(None)
}

/// TS `memberDeviceIds(member)` (spaces-domain.ts, 1221).
fn member_device_ids(entry: &Jv) -> Result<Vec<Jv>, CoreError> {
    let own = entry.get("deviceId").cloned();
    let extra = opt_member(opt_member(Some(entry), "memberDevices"), "devices");
    let own_or_undefined = || own.clone().unwrap_or(Jv::Null);
    // `extra ?? []`, then `!extra.length`: a list's length; a text's length,
    // and `map` on a text throws; anything else has no length.
    let list = match extra {
        None | Some(Jv::Null) => return Ok(vec![own_or_undefined()]),
        Some(Jv::Arr(a)) if a.is_empty() => return Ok(vec![own_or_undefined()]),
        Some(Jv::Arr(a)) => a,
        Some(Jv::Str(s)) if !s.is_empty() => return Err(type_error("founder: `extra.map` is not a function")),
        Some(_) => return Ok(vec![own_or_undefined()]),
    };
    let mut out = vec![own_or_undefined()];
    for d in list {
        if let Some(id) = opt_member(Some(d), "deviceId") {
            if id.truthy() && !same(Some(id), own.as_ref()) {
                out.push(id.clone());
            }
        }
    }
    Ok(out)
}

/// TS `memberHasDevice(member, deviceId)`.
fn member_has_device(entry: &Jv, device: Option<&Jv>) -> Result<bool, CoreError> {
    if !truthy(device) {
        return Ok(false);
    }
    if same(entry.get("deviceId"), device) {
        return Ok(true);
    }
    let Some(devices) = list_of(opt_member(opt_member(Some(entry), "memberDevices"), "devices"), "devices.some")? else { return Ok(false) };
    Ok(devices.iter().any(|d| same(opt_member(Some(d), "deviceId"), device)))
}

/// TS `founderDeviceIds(space)`.
fn device_ids(space: Option<&Jv>) -> Result<Vec<Jv>, CoreError> {
    let founder = opt_member(space, "founderId");
    if !truthy(founder) {
        return Ok(Vec::new());
    }
    match founder_entry(space)? {
        Some(entry) => member_device_ids(entry),
        None => Ok(vec![founder.cloned().unwrap_or(Jv::Null)]),
    }
}

/// TS `isFounderSender(space, senderId)`.
pub(crate) fn is_sender(space: Option<&Jv>, sender: Option<&Jv>) -> Result<bool, CoreError> {
    let founder = opt_member(space, "founderId");
    if !truthy(founder) || !truthy(sender) {
        return Ok(false);
    }
    if same(sender, founder) {
        return Ok(true);
    }
    match founder_entry(space)? {
        Some(entry) => member_has_device(entry, sender),
        None => Ok(false),
    }
}

/// `list.includes(x)` (SameValueZero; for these values `===`).
fn includes(list: &Jv, x: Option<&Jv>) -> Result<bool, CoreError> {
    match list {
        Jv::Arr(a) => Ok(a.iter().any(|v| same(Some(v), x))),
        _ => Err(type_error("founder: `includes` is not a function")),
    }
}

/// TS `isFounderDevice(space, identity, siblings)`.
pub(crate) fn is_device(space: Option<&Jv>, me: Option<&Jv>, siblings: &Jv) -> Result<bool, CoreError> {
    let founder = opt_member(space, "founderId");
    if !truthy(founder) || !truthy(me) {
        return Ok(false);
    }
    Ok(same(founder, me) || includes(siblings, founder)? || is_sender(space, me)?)
}

/// TS `actingDeviceOf(order, me, present)`.
fn acting(order: &Jv, me: &Jv, present: &Jv) -> Result<Jv, CoreError> {
    if !includes(order, Some(me))? {
        return Ok(Jv::Null);
    }
    let Jv::Arr(ids) = order else { return Ok(Jv::Null) };
    for id in ids {
        if same(Some(id), Some(me)) || includes(present, Some(id))? {
            return Ok(id.clone());
        }
    }
    Ok(me.clone())
}

/// The proof's half of TS `founderSiblingPersona`.
fn persona(me: &Jv, account: &Jv, proof: Option<&Jv>) -> Result<Jv, CoreError> {
    let Some(devices) = list_of(opt_member(proof, "devices"), "devices.some")? else { return Ok(Jv::Null) };
    if !devices.iter().any(|d| same(opt_member(Some(d), "deviceId"), Some(me))) {
        return Ok(Jv::Null);
    }
    if !matches(opt_member(proof, "accountKeyJwk"), Some(account)) {
        return Ok(Jv::Null);
    }
    let (key, cert) = (opt_member(proof, "identityPublicKeyJwk"), opt_member(proof, "accountKeyCert"));
    if !truthy(key) || !truthy(cert) {
        return Ok(Jv::Null);
    }
    let mut o = JsObject::new();
    o.set("identityPublicKeyJwk", key.cloned().unwrap_or(Jv::Null));
    o.set("accountKeyCert", cert.cloned().unwrap_or(Jv::Null));
    Ok(Jv::Obj(o))
}

// ── founder records under a retired key ─────────────────────────────────────

/// TS `signedWithRetiredKey(record)`.
fn retired_record(lineage: &Lineage, cx: &Context, record: Option<&Jv>) -> bool {
    let jwk = opt_member(record, "founder_account_key_jwk");
    truthy(jwk) && lineage.retired(cx, jwk, None)
}

// ── our approval of a founder hand-over ─────────────────────────────────────

/// `String(v)` as `Array.prototype.join` writes a member (`null` and
/// `undefined` as nothing).
fn join_member(v: Option<&Jv>) -> String {
    match v {
        None | Some(Jv::Null) => String::new(),
        Some(Jv::Str(s)) => lossy(s),
        Some(Jv::Bool(b)) => b.to_string(),
        Some(Jv::Num(_)) => v.map(Jv::text).unwrap_or_default(),
        Some(Jv::Arr(a)) => a.iter().map(|x| join_member(Some(x))).collect::<Vec<_>>().join(","),
        Some(Jv::Obj(_)) => "[object Object]".to_string(),
    }
}

/// TS `approvalCanonical(a)` — word for word `signaling-server/transfer-approval.js`.
fn canonical(a: &Jv) -> Result<String, CoreError> {
    let mut parts = vec!["space-founder-transfer-approval".to_string()];
    for k in ["request_id", "space_id", "old_founder_id", "new_founder_id", "approved_at"] {
        parts.push(join_member(member(Some(a), k)?));
    }
    Ok(parts.join("|"))
}

fn shipped_keys() -> Jv {
    Jv::Arr(
        FOUNDER_TRANSFER_APPROVAL_KEYS
            .iter()
            .map(|(x, y)| {
                let mut o = JsObject::new();
                o.set("kty", Jv::s("EC"));
                o.set("crv", Jv::s("P-256"));
                o.set("x", Jv::s(x));
                o.set("y", Jv::s(y));
                Jv::Obj(o)
            })
            .collect(),
    )
}

fn nonempty_str(v: Option<&Jv>) -> bool {
    matches!(v, Some(Jv::Str(s)) if !s.is_empty())
}

/// TS `verifyFounderTransferApproval(approval, urkunde, keys)`.
fn approval_holds(approval: Option<&Jv>, urkunde: &Jv, keys: &Jv) -> Result<bool, CoreError> {
    let Some(a) = approval.filter(|a| matches!(a, Jv::Obj(_) | Jv::Arr(_))) else { return Ok(false) };
    if !nonempty_str(a.get("signature")) || !nonempty_str(a.get("approved_at")) {
        return Ok(false);
    }
    if !matches!(a.get("request_id"), Some(Jv::Num(_) | Jv::Str(_))) {
        return Ok(false);
    }
    // The approval must name exactly this hand-over.
    for k in ["space_id", "old_founder_id", "new_founder_id"] {
        if !same(a.get(k), member(Some(urkunde), k)?) {
            return Ok(false);
        }
    }
    let data = canonical(a)?;
    let Some(Jv::Str(sig)) = a.get("signature") else { return Ok(false) };
    let Some(sig) = atob(&lossy(sig)) else { return Ok(false) };
    let list = match keys {
        Jv::Arr(list) => list.as_slice(),
        // `for (const jwk of "…")` walks the characters; none imports.
        Jv::Str(_) => return Ok(false),
        _ => return Err(type_error("founder: `keys` is not iterable")),
    };
    for jwk in list {
        // `{ ...jwk, ext: true, key_ops: ['verify'] }`
        let mut o = match jwk {
            Jv::Obj(_) => jwk.spread(),
            _ => JsObject::new(),
        };
        o.set("ext", Jv::Bool(true));
        o.set("key_ops", Jv::Arr(vec![Jv::s("verify")]));
        if verify_key(&Jv::Obj(o)).is_some_and(|key| key.verify(data.as_bytes(), &sig)) {
            return Ok(true);
        }
    }
    Ok(false)
}

// ── the part ────────────────────────────────────────────────────────────────

pub fn query(lineage: &Lineage, cx: &Context, q: Query) -> Result<Value, CoreError> {
    Ok(match q {
        Query::DeviceIds { space } => json!(Jv::Arr(device_ids(space.as_ref())?).text()),
        Query::IsSender { space, sender } => json!(is_sender(space.as_ref(), sender.as_ref())?),
        Query::IsDevice { space, me, siblings } => json!(is_device(space.as_ref(), me.as_ref(), &siblings)?),
        Query::Acting { order, me, present } => json!(acting(&order, &me, &present)?.text()),
        Query::Persona { me, account, proof } => json!(persona(&me, &account, proof.as_ref())?.text()),
        Query::RetiredRecord { record } => json!(retired_record(lineage, cx, record.as_ref())),
        Query::RetiredRecords { records } => {
            let Jv::Arr(list) = records else { return Err(type_error("founder: records are not iterable")) };
            json!(list.iter().enumerate().filter(|(_, r)| retired_record(lineage, cx, Some(r))).map(|(i, _)| i).collect::<Vec<_>>())
        }
        Query::Canonical { a } => json!(canonical(&a)?),
        Query::Approval { approval, urkunde, keys } => json!(approval_holds(approval.as_ref(), &urkunde, &keys.unwrap_or_else(shipped_keys))?),
        Query::ApprovalKeys => json!(shipped_keys().text()),
    })
}
