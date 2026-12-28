//! The rules around the 1:1 Olm sessions (4930c), moved into the core from
//! `src/app/lib/olm/sessions.ts` — the sessions themselves (vodozemac, the
//! pickles, the store) stay where they run, on the web; the decisions are
//! asked here:
//!
//! * **trust** (2943's rule for Olm identity keys): the key in a first,
//!   pre-key message must be the one the peer's account-signed bundle carries;
//!   without a bundle only a key bound before counts; without either only a
//!   live first-use grant;
//! * **the first-use grants** (2943 C4, 5306): the live P2P path may admit ONE
//!   peer whose bundle is unknown for a first, unbound identity key — per own
//!   identity, the peer's bare name, for [`FIRST_USE_TTL_MS`]; a grant admits
//!   only that name or its device-1 address (the only device id this app
//!   uses), only before it runs out, and the session it allowed spends it;
//! * **anchor**: a bundle key equal to the bound one changes nothing; a first
//!   key is bound; another key re-anchors — the old sessions go first;
//! * **which session encrypts**: the newest standing one, else a new one from
//!   the bundle's keys, else none (`OlmNoSessionError`);
//! * **which message kind**: 1 = normal (tried on every session), 0 = pre-key
//!   (its own session, else a new one under the trust rule), anything else
//!   is refused;
//! * **a stale fallback key**: vodozemac's „unknown one-time key" on a new
//!   inbound session means the key was rotated away (`OlmStaleKeyError`, the
//!   sender gets a fresh bundle);
//! * **restarted** (4703s): a new session opened beside standing ones — the
//!   peer started over;
//! * **kept**: [`SESSIONS_KEPT`] sessions per peer, the newest first;
//! * **the cap cut** (5986g, [`cut`]): before a save, how many of a peer's
//!   sessions stay and the `lastUsed` stamp each kept one is stored with
//!   (`now`, `now - 1`, … newest first);
//! * **the front move** (5986g, [`front`]): after a session read a message,
//!   that one goes first, the rest keep their order;
//! * **the repair gate** (5034c): a session the peer opened on us is safe
//!   from our fresh start for [`PEER_NEW_SESSION_KEEP_MS`] — per own identity
//!   and peer, a clock gone back never holds it;
//! * **the text envelope** of the relay paths: `{t:'olm', type: 0|1, body}`
//!   with a text body.
//!
//! Values cross as one JSON text (`a`) and compare as JavaScript's `===`.

use std::collections::HashMap;

use serde_json::{json, Value};

use super::gossip::{bad, to_num, to_str};
use crate::cards::people::js as pjs;
use crate::formats::olm_bundle as bundle;
use crate::jsv::jv::{lossy, Jv};
use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;

/// `olmSessionsKept()`: sessions kept per peer; the oldest goes when a new one opens.
pub const SESSIONS_KEPT: f64 = 5.0;
/// `olmPeerNewSessionKeepMs()`: how long a session the peer opened is safe from our fresh start.
pub const PEER_NEW_SESSION_KEEP_MS: f64 = 60_000.0;
/// `FIRST_USE_TTL_MS` (2943 C4): how long a first-use grant for a live pair-room peer stands.
pub const FIRST_USE_TTL_MS: f64 = 30_000.0;
/// vodozemac's own message types.
pub const PRE_KEY: f64 = 0.0;
pub const NORMAL: f64 = 1.0;

/// The repair gate's memory: own identity + peer → when the peer last opened
/// a session on us; and the first-use grants: own identity → peer name → until.
#[derive(Debug, Default)]
pub struct OlmRules {
    peer_new_at: HashMap<Vec<u16>, f64>,
    first_use: HashMap<Vec<u16>, HashMap<Vec<u16>, f64>>,
}

/// `identityId ?? ''` — the scope a grant is kept under.
fn scope_of(id: Option<&Jv>) -> Vec<u16> {
    match id {
        None | Some(Jv::Null) => Vec::new(),
        Some(v) => to_str(Some(v)),
    }
}

const DOT: u16 = b'.' as u16;

fn all_digits(s: &[u16]) -> bool {
    !s.is_empty() && s.iter().all(|&c| (0x30..=0x39).contains(&c))
}

/// `addressNameOf`: `deviceId.1` → `deviceId` (libsignal's encoded address);
/// a bare name stays. The device suffix is the digits after the last dot, the
/// dot not at the start.
pub fn address_name_of(a: &[u16]) -> &[u16] {
    match a.iter().rposition(|&c| c == DOT) {
        Some(dot) if dot > 0 && all_digits(&a[dot + 1..]) => &a[..dot],
        _ => a,
    }
}

/// Whether the address names a device other than 1 (`name.2`): never admitted.
fn other_device(a: &[u16]) -> bool {
    match a.iter().rposition(|&c| c == DOT) {
        Some(dot) if dot > 0 => {
            let suffix = &a[dot + 1..];
            all_digits(suffix) && suffix != [b'1' as u16]
        }
        _ => false,
    }
}

fn key_of(id: Option<&Jv>, peer: Option<&Jv>) -> Vec<u16> {
    // `${identityId ?? ''}\u0000${peer}`
    let mut k = match id {
        None | Some(Jv::Null) => Vec::new(),
        Some(v) => to_str(Some(v)),
    };
    k.push(0);
    k.extend(to_str(peer));
    k
}

/// `decideOlmTrust(key, bundleKey, bound, firstUseAllowed = false)`.
pub fn trust(key: Option<&Jv>, bundle_key: Option<&Jv>, bound: Option<&Jv>, first_use: Option<&Jv>) -> Jv {
    if bundle_key.is_some_and(Jv::truthy) {
        return Jv::Bool(pjs::same(key, bundle_key));
    }
    if bound.is_some_and(Jv::truthy) {
        return Jv::Bool(pjs::same(key, bound));
    }
    first_use.cloned().unwrap_or(Jv::Bool(false))
}

/// `isOlmMessage(m)`: `m?.t === 'olm' && (m.type === 0 || m.type === 1) && typeof m.body === 'string'`.
pub fn is_text(m: Option<&Jv>) -> bool {
    let Some(Jv::Obj(_)) = m else { return false };
    let m = m.unwrap();
    if !pjs::is_text(m.get("t"), "olm") {
        return false;
    }
    let kind_ok = matches!(m.get("type"), Some(Jv::Num(n)) if *n == PRE_KEY || *n == NORMAL);
    kind_ok && matches!(m.get("body"), Some(Jv::Str(_)))
}

/// Binding a key to the peer: `same` (nothing to do), `bind` (a first key) or
/// `rebind` (another key — the old sessions go before it is bound).
pub fn anchor(before: Option<&Jv>, key: Option<&Jv>) -> &'static str {
    let before = before.filter(|b| !matches!(b, Jv::Null));
    if pjs::same(before.or(Some(&Jv::Null)), key.or(Some(&Jv::Null))) {
        "same"
    } else if before.is_some_and(Jv::truthy) {
        "rebind"
    } else {
        "bind"
    }
}

/// Which session encrypts: `use` the newest, `open` a new one from the bundle, `none`.
pub fn enc_plan(bundle: bool, sessions: f64) -> &'static str {
    if sessions > 0.0 {
        "use"
    } else if bundle {
        "open"
    } else {
        "none"
    }
}

/// A message's kind: `normal`, `prekey` or `bad`.
pub fn kind(t: Option<&Jv>) -> &'static str {
    match t {
        Some(Jv::Num(n)) if *n == NORMAL => "normal",
        Some(Jv::Num(n)) if *n == PRE_KEY => "prekey",
        _ => "bad",
    }
}

/// What vodozemac's refusal of a new inbound session means: `stale` (the
/// fallback key was rotated away — `/one-time key/i`) or `other`.
pub fn inbound_error(text: &[u16]) -> &'static str {
    const NEEDLE: &[u8] = b"one-time key";
    let lower: Vec<u16> = text.iter().map(|&c| if (0x41..=0x5a).contains(&c) { c + 0x20 } else { c }).collect();
    let hit = lower.windows(NEEDLE.len()).any(|w| w.iter().zip(NEEDLE).all(|(&a, &b)| a == b as u16));
    if hit { "stale" } else { "other" }
}

/// Whether the decision may be asked by this module.
pub fn asks(q: &str) -> bool {
    matches!(
        q,
        "trust" | "isText" | "repair" | "firstUse" | "firstUseMs" | "anchor" | "encPlan" | "kind" | "inboundError" | "restarted" | "usable" | "kept" | "keepMs" | "cut" | "front"
    )
}

/// `olmSessionCut(count, now)`: of `count` sessions (newest first) the first
/// [`SESSIONS_KEPT`] stay; the kept ones are stamped `now - i`.
pub fn cut(count: f64, now: f64) -> Value {
    let keep = if count < SESSIONS_KEPT { count } else { SESSIONS_KEPT };
    let keep = if keep > 0.0 { keep as usize } else { 0 };
    let stamps: Vec<Value> = (0..keep).map(|i| json!(now - i as f64)).collect();
    json!({ "keep": keep, "lastUsed": stamps })
}

/// `olmSessionFront(count, at)`: the order after the session at `at` read a
/// message — that one first, the rest as they stood; `at` 0 (or none of the
/// sessions) leaves the order.
pub fn front(count: f64, at: f64) -> Value {
    let n = if count > 0.0 { count as usize } else { 0 };
    let mut order: Vec<usize> = (0..n).collect();
    if at > 0.0 && at.fract() == 0.0 && (at as usize) < n {
        let one = order.remove(at as usize);
        order.insert(0, one);
    }
    json!(order)
}

fn args(m: &mut Members) -> Result<Jv, CoreError> {
    let a = m.string("a").map_err(bad)?;
    match Jv::parse(&a) {
        Some(v @ Jv::Obj(_)) => Ok(v),
        _ => Err(bad("the arguments are no object".into())),
    }
}

impl OlmRules {
    /// `olmRepairFor(identityId, peer, now)`: `keep` while the peer's own new
    /// session is younger than the window, else `fresh`.
    pub fn repair(&self, id: Option<&Jv>, peer: Option<&Jv>, now: f64) -> &'static str {
        match self.peer_new_at.get(&key_of(id, peer)) {
            Some(&at) if now - at >= 0.0 && now - at < PEER_NEW_SESSION_KEEP_MS => "keep",
            _ => "fresh",
        }
    }

    /// `notePeerOpenedSession(identityId, peer, now)`.
    pub fn note(&mut self, id: Option<&Jv>, peer: Option<&Jv>, now: f64) {
        self.peer_new_at.insert(key_of(id, peer), now);
    }

    /// `allowOlmFirstUseFor(peer, identityId)`: the grant for the peer's bare
    /// name, until `now + FIRST_USE_TTL_MS`; the identity's run-out grants go
    /// first; an empty name grants nothing.
    pub fn grant(&mut self, id: Option<&Jv>, peer: Option<&Jv>, now: f64) {
        let peer = to_str(peer);
        let name = address_name_of(&peer);
        if name.is_empty() {
            return;
        }
        let grants = self.first_use.entry(scope_of(id)).or_default();
        grants.retain(|_, until| *until > now);
        grants.insert(name.to_vec(), now + FIRST_USE_TTL_MS);
    }

    /// `firstUseAdmits`: a live grant for this address — the bare name or its
    /// device-1 address, before the grant ran out.
    pub fn admits(&self, id: Option<&Jv>, peer: Option<&Jv>, now: f64) -> bool {
        let peer = to_str(peer);
        if other_device(&peer) {
            return false;
        }
        let name = address_name_of(&peer);
        matches!(self.first_use.get(&scope_of(id)).and_then(|g| g.get(name)), Some(&until) if until > now)
    }

    /// The grant is spent by the session it allowed.
    pub fn spend(&mut self, id: Option<&Jv>, peer: Option<&Jv>) {
        let peer = to_str(peer);
        let scope = scope_of(id);
        if let Some(grants) = self.first_use.get_mut(&scope) {
            grants.remove(address_name_of(&peer));
            if grants.is_empty() {
                self.first_use.remove(&scope);
            }
        }
    }

    pub fn query(&self, v: &Value) -> Result<Value, CoreError> {
        let (q, mut m) = Members::tagged(v.clone(), "q", "olm question").map_err(bad)?;
        let a = args(&mut m)?;
        m.done().map_err(bad)?;
        let own = |k: &str| lossy(&to_str(a.get(k)));
        let out = match q.as_str() {
            "trust" => {
                trust(a.get("key"), a.get("bundleKey"), a.get("bound"), a.get("firstUse")).to_value()
            }
            "isText" => json!(is_text(a.get("m"))),
            "repair" => json!(self.repair(a.get("id"), a.get("peer"), to_num(a.get("now")))),
            "firstUse" => json!(self.admits(a.get("id"), a.get("peer"), to_num(a.get("now")))),
            "firstUseMs" => json!(FIRST_USE_TTL_MS as u64),
            "anchor" => json!(anchor(a.get("before"), a.get("key"))),
            "encPlan" => json!(enc_plan(a.get("bundle").is_some_and(Jv::truthy), to_num(a.get("sessions")))),
            "kind" => json!(kind(a.get("type"))),
            "inboundError" => json!(inbound_error(&to_str(a.get("text")))),
            "restarted" => json!(a.get("info").is_some_and(Jv::truthy) && to_num(a.get("before")) > 0.0),
            // `olmUsableFor`: a bundle with Olm keys is enough, else a standing session decides.
            "usable" => json!(if a.get("bundle").is_some_and(Jv::truthy) { "yes" } else { "sessions" }),
            // 3998g: the signed bundle (`formats::olm_bundle`).
            "fallbackDue" => json!(bundle::fallback_due(to_num(a.get("createdAt")), to_num(a.get("now")))),
            "bundleText" => json!(bundle::signed_text(&own("deviceId"), to_num(a.get("registrationId")), &own("identityKey"), &own("fallbackKey"))),
            "bundleHolds" => json!(a.get("stored").is_some_and(|b| {
                bundle::still_holds(b, &own("deviceId"), to_num(a.get("registrationId")), &own("identityKey"), &own("fallbackKey"))
            })),
            "bundleCheck" => json!(a.get("bundle").and_then(|b| bundle::received(&own("expected"), b)).map(|f| f.signed_text())),
            "kept" => json!(SESSIONS_KEPT as u64),
            "keepMs" => json!(PEER_NEW_SESSION_KEEP_MS as u64),
            "cut" => cut(to_num(a.get("count")), to_num(a.get("now"))),
            "front" => front(to_num(a.get("count")), to_num(a.get("at"))),
            other => return Err(bad(format!("olm: no question `{other}`"))),
        };
        Ok(out)
    }

    pub fn act(&mut self, v: &Value) -> Result<Value, CoreError> {
        let (op, mut m) = Members::tagged(v.clone(), "op", "olm action").map_err(bad)?;
        let a = args(&mut m)?;
        m.done().map_err(bad)?;
        match op.as_str() {
            "peerOpened" => self.note(a.get("id"), a.get("peer"), to_num(a.get("now"))),
            "repairReset" => self.peer_new_at.clear(),
            "grant" => self.grant(a.get("id"), a.get("peer"), to_num(a.get("now"))),
            "spend" => self.spend(a.get("id"), a.get("peer")),
            other => return Err(bad(format!("olm: no action `{other}`"))),
        }
        Ok(Value::Null)
    }
}
