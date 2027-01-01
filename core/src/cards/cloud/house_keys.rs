//! The house cloud's folder keys and delegation grants on one device (N2,
//! 3835cr, card 10 10.54) — part `houseKeys`, from the web app's
//! `space-cloud-folder-key-cache.ts`, `space-cloud-folder-key-sync.ts`,
//! `space-cloud-delegation-cache.ts`, `space-cloud-delegation-policy.ts` and
//! `space-cloud-delegation-sync.ts`.
//!
//! The keys themselves never come here: the web keeps them in IndexedDB and
//! hands over what the rules decide on — a row's stamp and trust, whether two
//! rows hold the same bytes. Whether a device is the founder, an admin or a
//! member is card 6's roster (the web asks it); the wrap and unwrap are the
//! cross-owner key part (`crossOwner`); a grant's signature is part
//! `houseProofs`.
//!
//! ```text
//! a generation's trust   authority (founder or admin sent it; a row without trust)  |  member
//! the latest generation  an authority row before any member row, then the newest `setAt` (text order)
//! an arriving row        none here → insert; same bytes, member row, authority now → upgrade; else keep
//! an arriving key        stamp at most 5 minutes ahead (else now); setter = the named one only from an authority
//! the founder's choice   aregoland_space_delegation:<house> = {roles, issuedDeviceIds, lastIssuedAt, expiresAt}
//! ```

use crate::cards::dashboard::{committed, write_local};
use crate::cards::world::rec::js_string;
use crate::doors::families;
use crate::jsv::jv::{lossy, u16s, Jv, U16};
use crate::transport::sync::json::{iso, parse_iso};
use crate::viewmodel::{Context, CoreError};

/// How far ahead of the receive time a generation's stamp may lie.
const MAX_SET_AT_SKEW_MS: f64 = 5.0 * 60.0 * 1000.0;
pub const CAP_MANAGE: &str = "manage";

fn str_of(v: Option<&Jv>) -> Option<&[u16]> {
    v.and_then(Jv::as_str)
}

fn nonempty(v: Option<&Jv>) -> Option<&[u16]> {
    str_of(v).filter(|s| !s.is_empty())
}

/// `trustOf`: only `member` is a member row.
fn is_authority(trust: Option<&Jv>) -> bool {
    !trust.is_some_and(|t| t.is_str("member"))
}

// ── the folder key cache ────────────────────────────────────────────────────

/// What an arriving generation does to the row of its key id.
pub fn cache_decision(existing: Option<&Jv>, trust: &str) -> &'static str {
    let Some(e) = existing.filter(|e| e.is_obj()) else { return "insert" };
    let same = matches!(e.get("sameBytes"), Some(Jv::Bool(true)));
    if same && !is_authority(e.get("trust")) && trust == "authority" {
        "upgrade"
    } else {
        "keep"
    }
}

/// `pickLatest`: the index of the latest generation (an authority row before
/// any member row, then the newest stamp in text order; equal keeps the first).
pub fn pick_latest(rows: &[Jv]) -> Option<usize> {
    let mut best: Option<usize> = None;
    for (i, r) in rows.iter().enumerate() {
        let Some(b) = best else {
            best = Some(i);
            continue;
        };
        let (rt, bt) = (is_authority(r.get("trust")), is_authority(rows[b].get("trust")));
        if rt != bt {
            if rt {
                best = Some(i);
            }
            continue;
        }
        if js_lt(rows[b].get("setAt"), r.get("setAt")) {
            best = Some(i);
        }
    }
    best
}

/// `a < b` for the stamps as JavaScript compares them (two strings by UTF-16
/// units; anything else as numbers).
fn js_lt(a: Option<&Jv>, b: Option<&Jv>) -> bool {
    match (a, b) {
        (Some(Jv::Str(x)), Some(Jv::Str(y))) => x < y,
        _ => num(a) < num(b),
    }
}

/// `Number(v)`.
fn num(v: Option<&Jv>) -> f64 {
    crate::cards::world::rec::number(v)
}

// ── the folder key sync ─────────────────────────────────────────────────────

/// Who receives a distribution: each id once, none empty, never the distributor.
pub fn key_recipients(ids: &[String], distributor: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for id in ids {
        if !id.is_empty() && id != distributor && !out.contains(id) {
            out.push(id.clone());
        }
    }
    out
}

/// A new member does not get a restricted folder's key, nor — without a
/// marker here — one another founder or admin device set.
pub fn skip_for_new_member(restricted: bool, has_marker: bool, set_by: &str, founder: &str, setter_is_authority: bool) -> bool {
    restricted || (!has_marker && set_by != founder && setter_is_authority)
}

/// Whom a catch-up request asks: the founder, then the admins, each once;
/// never this device or the server.
pub fn request_targets(founder: Option<&str>, admins: &[String], me: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for id in founder.filter(|f| !f.is_empty()).into_iter().chain(admins.iter().map(String::as_str)) {
        if !out.iter().any(|o| o == id) {
            out.push(id.to_string());
        }
    }
    out.retain(|id| id != me && id != "aregoland");
    out
}

/// The facts the web gives about an arriving message's sender (card 6's roster).
pub struct Sender<'a> {
    pub envelope_space: &'a str,
    pub id: &'a str,
    pub is_member: bool,
    pub is_authority: bool,
}

/// What an arriving folder-key message is.
pub enum KeyVerdict {
    Drop,
    Request,
    Take { folder: U16, set_at: String, set_by: U16, authority: bool },
}

/// `keyMessageVerdict`: the house is the envelope's, the sender a current
/// member and not this device; a key must be for this device, with a folder,
/// a blob and a readable stamp — at most 5 minutes ahead, else now. Only an
/// authority (founder or admin) may name another setter.
pub fn key_verdict(message: Option<&Jv>, s: &Sender, me: &str, now: f64) -> KeyVerdict {
    let Some(m) = message.filter(|m| m.truthy()) else { return KeyVerdict::Drop };
    if !m.get("space_id").is_some_and(Jv::truthy) {
        return KeyVerdict::Drop;
    }
    if s.envelope_space.is_empty() || !m.get("space_id").is_some_and(|x| x.is_str(s.envelope_space)) {
        return KeyVerdict::Drop;
    }
    if s.id.is_empty() || s.id == me || !s.is_member {
        return KeyVerdict::Drop;
    }
    if let Some(op) = m.get("op") {
        return if op.is_str("request") { KeyVerdict::Request } else { KeyVerdict::Drop };
    }
    if !m.get("recipient_device_id").is_some_and(|r| r.is_str(me)) {
        return KeyVerdict::Drop;
    }
    let (Some(folder), Some(_)) = (nonempty(m.get("folder_id")), nonempty(m.get("wrapped_blob"))) else { return KeyVerdict::Drop };
    let Some(at) = str_of(m.get("set_at")).and_then(|t| parse_iso(&lossy(t))) else { return KeyVerdict::Drop };
    let at = at as f64;
    let set_at = iso(if at > now + MAX_SET_AT_SKEW_MS { now } else { at } as i64);
    let set_by = match nonempty(m.get("set_by")) {
        Some(named) if s.is_authority => named.to_vec(),
        _ => u16s(s.id),
    };
    KeyVerdict::Take { folder: folder.to_vec(), set_at, set_by, authority: s.is_authority }
}

// ── delegation ──────────────────────────────────────────────────────────────

/// A grant worth keeping names its house and grantee (v1).
pub fn grant_cacheable(g: Option<&Jv>) -> bool {
    g.is_some_and(|g| matches!(g.get("v"), Some(Jv::Num(n)) if *n == 1.0) && g.get("space_id").is_some_and(Jv::truthy) && g.get("grantee_device_id").is_some_and(Jv::truthy))
}

/// A newer grant replaces the kept one (`!(kept.issued_at >= grant.issued_at)`).
pub fn grant_replaces(existing: Option<&Jv>, grant: &Jv) -> bool {
    let Some(e) = existing.filter(|e| e.truthy()) else { return true };
    let (a, b) = (e.get("issued_at"), grant.get("issued_at"));
    // `a >= b` is `!(a < b)` unless either side is NaN (then false).
    let ge = match (a, b) {
        (Some(Jv::Str(x)), Some(Jv::Str(y))) => x >= y,
        _ => {
            let (x, y) = (num(a), num(b));
            !x.is_nan() && !y.is_nan() && x >= y
        }
    };
    !ge
}

/// The capabilities a grant carries: the given ones, else `manage`.
pub fn capabilities(caps: &[String]) -> Vec<String> {
    if caps.is_empty() {
        vec![CAP_MANAGE.to_string()]
    } else {
        caps.to_vec()
    }
}

/// A requester whose roles the founder's choice names gets a grant.
pub fn policy_allows(roles: &[String], requester_roles: &[String]) -> bool {
    !roles.is_empty() && roles.iter().any(|r| requester_roles.contains(r))
}

/// An unwrapped grant counts only for the house and grantee its message names.
pub fn grant_fits(grant: &Jv, message: &Jv, me: &str) -> bool {
    let same = |a: Option<&Jv>, b: Option<&Jv>| match (a, b) {
        (Some(x), Some(y)) => x.strict_eq(y),
        (None, None) => true,
        _ => false,
    };
    same(grant.get("space_id"), message.get("space_id")) && grant.get("grantee_device_id").is_some_and(|g| g.is_str(me))
}

/// What an arriving delegation message is.
pub enum DelegationVerdict {
    Drop,
    /// Answered to the authenticated sender (with an envelope) or the named requester.
    Request(U16),
    Take,
}

/// `delegationMessageVerdict`; `envelope` = (house, sender) when the
/// dispatcher passed one; `is_member` = the sender is a current member.
pub fn delegation_verdict(message: Option<&Jv>, envelope: Option<(&str, &str)>, me: &str, is_member: bool) -> DelegationVerdict {
    let Some(m) = message.filter(|m| m.truthy()) else { return DelegationVerdict::Drop };
    if !m.get("space_id").is_some_and(Jv::truthy) {
        return DelegationVerdict::Drop;
    }
    if let Some((space, sender)) = envelope {
        let sender = crate::jsv::text::trim(&u16s(sender)).to_vec();
        if space.is_empty() || !m.get("space_id").is_some_and(|x| x.is_str(space)) {
            return DelegationVerdict::Drop;
        }
        if sender.is_empty() || lossy(&sender) == me || !is_member {
            return DelegationVerdict::Drop;
        }
    }
    if let Some(op) = m.get("op") {
        if !op.is_str("request") {
            return DelegationVerdict::Drop;
        }
        return DelegationVerdict::Request(match envelope {
            Some((_, sender)) => crate::jsv::text::trim(&u16s(sender)).to_vec(),
            None => crate::cards::world::rec::js_string(m.get("requester_id")),
        });
    }
    if !m.get("grantee_device_id").is_some_and(|g| g.is_str(me)) || !m.get("wrapped_blob").is_some_and(Jv::truthy) {
        return DelegationVerdict::Drop;
    }
    DelegationVerdict::Take
}

// ── the founder's delegation choice (its store family) ──────────────────────

fn policy_key(space: &str) -> crate::doors::LocalKey {
    families::AREGOLAND_SPACE_DELEGATION_.key(space)
}

fn strings(v: Option<&Jv>) -> Jv {
    match v {
        Some(Jv::Arr(a)) => Jv::Arr(a.iter().filter(|x| matches!(x, Jv::Str(_))).cloned().collect()),
        _ => Jv::Arr(Vec::new()),
    }
}

/// `loadDelegationPolicy` (what the store holds — no shelf, as `getItem`).
pub fn load_policy(cx: &Context, space: &str) -> Option<Jv> {
    policy_of(committed(cx, &policy_key(space)))
}

/// The choice a save builds on, with a refused write waiting on the shelf
/// (6916): built on the stored one, a renewal brought back a role whose
/// removal the full store had refused.
fn policy_to_save(cx: &Context, space: &str) -> Option<Jv> {
    policy_of(cx.store.get(&policy_key(space)).ok().flatten().and_then(|b| String::from_utf8(b).ok()))
}

/// The stored choice. „Gast" in it does not count (7106e): a guest only reads,
/// and nobody gets a grant or the storage access for that role.
fn policy_of(text: Option<String>) -> Option<Jv> {
    let text = text.filter(|t| !t.is_empty())?;
    let p = Jv::parse(&text)?;
    if !matches!(p.get("roles"), Some(Jv::Arr(_))) {
        return None;
    }
    let mut o = Jv::obj();
    let roles = match strings(p.get("roles")) {
        Jv::Arr(a) => a.into_iter().filter(|r| !r.is_str("guest")).collect(),
        _ => Vec::new(),
    };
    o.set("roles", Jv::Arr(roles));
    o.set("issuedDeviceIds", strings(p.get("issuedDeviceIds")));
    o.set("lastIssuedAt", match p.get("lastIssuedAt") {
        Some(s @ Jv::Str(_)) => s.clone(),
        _ => Jv::s(""),
    });
    o.set("expiresAt", match p.get("expiresAt") {
        Some(n @ Jv::Num(_)) => n.clone(),
        _ => Jv::Num(0.0),
    });
    Some(Jv::Obj(o))
}

pub fn save_policy(cx: &Context, space: &str, text: &str) {
    super::house_secrets::note_issued(cx, space);
    let _ = write_local(cx, &policy_key(space), text);
}

pub fn clear_policy(cx: &Context, space: &str) {
    super::house_secrets::note_issued(cx, space);
    let _ = cx.store.remove(&policy_key(space));
}

// ── the part's questions and actions (`{ houseKeys: … }`) ───────────────────

use super::Obj;
use serde_json::{json, Value};

fn bad(e: String) -> CoreError {
    CoreError::Format(e)
}

fn jv(m: &mut Obj, k: &str) -> Result<Option<Jv>, CoreError> {
    match m.opt_string(k).map_err(bad)? {
        None => Ok(None),
        Some(t) => Jv::parse(&t).map(Some).ok_or_else(|| bad(format!("cloud houseKeys: `{k}` is no JSON"))),
    }
}

fn text(m: &mut Obj, k: &str) -> Result<String, CoreError> {
    m.string(k).map_err(bad)
}

fn flag(m: &mut Obj, k: &str) -> bool {
    matches!(m.value(k), Some(Jv::Bool(true)))
}

fn number(m: &mut Obj, k: &str) -> f64 {
    match m.value(k) {
        Some(Jv::Num(n)) => n,
        _ => f64::NAN,
    }
}

fn list(m: &mut Obj, k: &str) -> Result<Vec<String>, CoreError> {
    m.strings(k).map_err(bad)
}

pub(super) fn query(cx: &Context, q: &str, m: &mut Obj) -> Result<Value, CoreError> {
    Ok(match q {
        "cacheDecision" => {
            let existing = jv(m, "existing")?;
            Value::String(cache_decision(existing.as_ref(), &text(m, "trust")?).into())
        }
        "pickLatest" => {
            let rows = match jv(m, "rows")? {
                Some(Jv::Arr(a)) => a,
                _ => Vec::new(),
            };
            json!(pick_latest(&rows))
        }
        "keyRecipients" => {
            let ids = list(m, "ids")?;
            json!(key_recipients(&ids, &text(m, "distributor")?))
        }
        "skipForNewMember" => {
            let (restricted, marker) = (flag(m, "restricted"), flag(m, "hasMarker"));
            let (set_by, founder) = (text(m, "setBy")?, text(m, "founderDeviceId")?);
            Value::Bool(skip_for_new_member(restricted, marker, &set_by, &founder, flag(m, "setterIsAuthority")))
        }
        "requestTargets" => {
            let founder = m.opt_string("founderId").map_err(bad)?;
            let admins = list(m, "admins")?;
            json!(request_targets(founder.as_deref(), &admins, &text(m, "me")?))
        }
        "keyVerdict" => {
            let message = jv(m, "message")?;
            let (space, id, me) = (text(m, "envelopeSpaceId")?, text(m, "sender")?, text(m, "me")?);
            let s = Sender { envelope_space: &space, id: &id, is_member: flag(m, "senderIsMember"), is_authority: flag(m, "senderIsAuthority") };
            match key_verdict(message.as_ref(), &s, &me, number(m, "now")) {
                KeyVerdict::Drop => json!({ "action": "drop" }),
                KeyVerdict::Request => json!({ "action": "request" }),
                KeyVerdict::Take { folder, set_at, set_by, authority } => json!({
                    "action": "take", "folderId": lossy(&folder), "setAt": set_at, "setBy": lossy(&set_by),
                    "trust": if authority { "authority" } else { "member" },
                }),
            }
        }
        "grantCacheable" => Value::Bool(grant_cacheable(jv(m, "grant")?.as_ref())),
        "grantReplaces" => {
            let existing = jv(m, "existing")?;
            Value::Bool(grant_replaces(existing.as_ref(), &jv(m, "grant")?.unwrap_or(Jv::Null)))
        }
        "capabilities" => json!(capabilities(&m.keys("caps").map_err(bad)?.unwrap_or_default())),
        "policyAllows" => {
            let roles = list(m, "roles")?;
            Value::Bool(policy_allows(&roles, &list(m, "requesterRoles")?))
        }
        "grantFits" => {
            let (grant, message) = (jv(m, "grant")?.unwrap_or(Jv::Null), jv(m, "message")?.unwrap_or(Jv::Null));
            Value::Bool(grant_fits(&grant, &message, &text(m, "me")?))
        }
        "delegationVerdict" => {
            let message = jv(m, "message")?;
            let envelope = jv(m, "envelope")?;
            let me = text(m, "me")?;
            let env = envelope.as_ref().filter(|e| e.truthy()).map(|e| (lossy(&js_string(e.get("spaceId"))), lossy(&js_string(e.get("senderDeviceId")))));
            let env_ref = env.as_ref().map(|(a, b)| (a.as_str(), b.as_str()));
            match delegation_verdict(message.as_ref(), env_ref, &me, flag(m, "senderIsMember")) {
                DelegationVerdict::Drop => json!({ "action": "drop" }),
                DelegationVerdict::Request(r) => json!({ "action": "request", "requester": lossy(&r) }),
                DelegationVerdict::Take => json!({ "action": "take" }),
            }
        }
        "policy" => load_policy(cx, &text(m, "spaceId")?).map(|p| Value::String(p.text())).unwrap_or(Value::Null),
        "policyToSave" => policy_to_save(cx, &text(m, "spaceId")?).map(|p| Value::String(p.text())).unwrap_or(Value::Null),
        // 5201f: the key and rights rules around the parts.
        other => match super::house_rights::query(cx, other, m)? {
            Some(v) => v,
            None => return Err(bad(format!("cloud houseKeys question: unknown variant `{other}`"))),
        },
    })
}

pub(super) fn act(cx: &Context, op: &str, m: &mut Obj) -> Result<Value, CoreError> {
    Ok(match op {
        "savePolicy" => {
            let (space, policy) = (text(m, "spaceId")?, text(m, "policy")?);
            save_policy(cx, &space, &policy);
            Value::Null
        }
        "clearPolicy" => {
            clear_policy(cx, &text(m, "spaceId")?);
            Value::Null
        }
        other => return Err(bad(format!("cloud houseKeys action: unknown variant `{other}`"))),
    })
}
