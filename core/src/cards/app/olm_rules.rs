//! The rules around the 1:1 Olm sessions (4930c), moved into the core from
//! `src/app/lib/olm/sessions.ts` — the sessions themselves (vodozemac, the
//! pickles, the store) stay where they run, on the web; the decisions are
//! asked here:
//!
//! * **trust** (2943's rule for Olm identity keys): the key in a first,
//!   pre-key message must be the one the peer's account-signed bundle carries;
//!   without a bundle only a key bound before counts; without either only a
//!   live first-use grant (the grant's own rule is `signal/first-use.ts`);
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
use crate::jsv::jv::Jv;
use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;

/// `OLM_SESSIONS_KEPT`: sessions kept per peer; the oldest goes when a new one opens.
pub const SESSIONS_KEPT: f64 = 5.0;
/// `OLM_PEER_NEW_SESSION_KEEP_MS`: how long a session the peer opened is safe from our fresh start.
pub const PEER_NEW_SESSION_KEEP_MS: f64 = 60_000.0;
/// vodozemac's own message types.
pub const PRE_KEY: f64 = 0.0;
pub const NORMAL: f64 = 1.0;

/// The repair gate's memory: own identity + peer → when the peer last opened a session on us.
#[derive(Debug, Default)]
pub struct OlmRules {
    peer_new_at: HashMap<Vec<u16>, f64>,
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
    matches!(q, "trust" | "isText" | "repair" | "anchor" | "encPlan" | "kind" | "inboundError" | "restarted" | "usable" | "kept" | "keepMs")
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

    pub fn query(&self, v: &Value) -> Result<Value, CoreError> {
        let (q, mut m) = Members::tagged(v.clone(), "q", "olm question").map_err(bad)?;
        let a = args(&mut m)?;
        m.done().map_err(bad)?;
        let out = match q.as_str() {
            "trust" => {
                trust(a.get("key"), a.get("bundleKey"), a.get("bound"), a.get("firstUse")).to_value()
            }
            "isText" => json!(is_text(a.get("m"))),
            "repair" => json!(self.repair(a.get("id"), a.get("peer"), to_num(a.get("now")))),
            "anchor" => json!(anchor(a.get("before"), a.get("key"))),
            "encPlan" => json!(enc_plan(a.get("bundle").is_some_and(Jv::truthy), to_num(a.get("sessions")))),
            "kind" => json!(kind(a.get("type"))),
            "inboundError" => json!(inbound_error(&to_str(a.get("text")))),
            "restarted" => json!(a.get("info").is_some_and(Jv::truthy) && to_num(a.get("before")) > 0.0),
            // `olmUsableFor`: a bundle with Olm keys is enough, else a standing session decides.
            "usable" => json!(if a.get("bundle").is_some_and(Jv::truthy) { "yes" } else { "sessions" }),
            "kept" => json!(SESSIONS_KEPT as u64),
            "keepMs" => json!(PEER_NEW_SESSION_KEEP_MS as u64),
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
            other => return Err(bad(format!("olm: no action `{other}`"))),
        }
        Ok(Value::Null)
    }
}
