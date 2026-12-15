//! The gossip gates of a house channel (4929d), moved into the core from
//! `src/app/lib/gossip.ts` — the state of each gate lives here, one instance
//! per gate the page made (`gateNew` → its number, `gateDrop` when the
//! page's object is collected):
//!
//! * **seen** — the ids a channel has seen, the newest
//!   [`SEEN_LIMIT`] in the order they first came; one forgotten again when
//!   its storing failed;
//! * **trigger** — whether to ask a room once more: only on the step from
//!   „nobody else here" to „someone is", only when an ask already went out
//!   and none is pending, after [`DIGEST_FOLLOWUP_MS`] since that ask (the
//!   answerers' cooldown plus a second); the room's own baseline never
//!   triggers; a pending ask is dropped when the room is empty again;
//! * **throttle** — one backfill build per requester per
//!   [`BACKFILL_COOLDOWN_MS`], at most [`BACKFILL_MAX_IN_FLIGHT`] at once, the
//!   memory of requesters capped at [`BACKFILL_PEER_LIMIT`] (the oldest goes);
//! * **forward** — whether an incoming chat frame is passed on: only a whole
//!   hop count in 0..[`MAX_HOP_COUNT`], never a frame already passed on (by
//!   its signature, else its id — a fresh id on a replayed message does not
//!   count), and only while the connection's bucket holds a token
//!   ([`GOSSIP_FORWARD_BURST`], refilled at [`GOSSIP_FORWARD_REFILL_PER_SEC`];
//!   a clock that runs back neither refills nor freezes it); the memory capped
//!   at [`GOSSIP_FORWARD_MEMORY`];
//! * **receive** — the counts of the backfill receive queue: a batch is taken
//!   while the queue is empty (progress), else only below
//!   [`BACKFILL_RECV_MAX_QUEUE`] messages and [`BACKFILL_RECV_MAX_QUEUE_BYTES`]
//!   bytes, whole or not at all; each processed message gives its share back.
//!   The serial processing itself (one promise chain) stays the page's.
//!
//! * **askBack** (5724, 5985i) — one ask back per asker and line within
//!   [`ASK_BACK_GAP_MS`]; an asker asked again moves to the newest place, the
//!   memory capped at [`ASK_BACK_REMEMBERED`] (the oldest goes).
//!
//! And the numbers the page reads (`limits`, 5985i: the batch size, the
//! answerers' cooldown, the follow-up's gap), whether a line asks once more
//! after a catch-up (`followUpMay`: fewer than [`DIGEST_MAX_ROUNDS`] rounds).
//!
//! And two readings of a frame: the forward memory's key (`forwardKey`) and
//! the origin a forward passes on (`origin`: a text of 1–64 units).
//!
//! Values from the wire compare as JavaScript's `Set`/`Map` keys do: a
//! primitive by its value, an object never equal to another.

use std::collections::{BTreeMap, HashMap};

use serde_json::{json, Value};

use super::gossip::{bad, to_num, to_str};
use crate::jsv::jv::{lossy, num_value as n, Jv};
use crate::viewmodel::CoreError;

pub const SEEN_LIMIT: usize = 500;
pub const MAX_HOP_COUNT: f64 = 3.0;
pub const BACKFILL_COOLDOWN_MS: f64 = 5000.0;
pub const DIGEST_FOLLOWUP_MS: f64 = BACKFILL_COOLDOWN_MS + 1000.0;
pub const BACKFILL_MAX_IN_FLIGHT: f64 = 8.0;
pub const BACKFILL_PEER_LIMIT: usize = 512;
pub const BACKFILL_RECV_MAX_QUEUE: f64 = 1024.0;
pub const BACKFILL_RECV_MAX_QUEUE_BYTES: f64 = 16.0 * 1024.0 * 1024.0;
pub const GOSSIP_FORWARD_BURST: f64 = 60.0;
pub const GOSSIP_FORWARD_REFILL_PER_SEC: f64 = 6.0;
pub const GOSSIP_FORWARD_MEMORY: usize = 512;
/// The longest origin passed on (a device id's length).
pub const ORIGIN_MAX: usize = 64;
/// 5724: one ask back per asker and line within this gap.
pub const ASK_BACK_GAP_MS: f64 = 60_000.0;
/// 5724: askers a line remembers for the gap.
pub const ASK_BACK_REMEMBERED: usize = 256;
/// 1646be: how often a line asks again after a catch-up. Times the batch size
/// it lies above the local history cap.
pub const DIGEST_MAX_ROUNDS: f64 = 12.0;

// ── A keyed set in insertion order (JavaScript's `Set`/`Map`) ───────────────

#[derive(Debug, Default)]
struct Ordered {
    next: u64,
    by_key: HashMap<String, (u64, Jv)>,
    order: BTreeMap<u64, String>,
}

impl Ordered {
    fn get(&self, k: &str) -> Option<&Jv> {
        self.by_key.get(k).map(|(_, v)| v)
    }
    fn has(&self, k: &str) -> bool {
        self.by_key.contains_key(k)
    }
    /// `set(k, v)` / `add(k)`: a known key keeps its place.
    fn put(&mut self, k: String, v: Jv) {
        if let Some(slot) = self.by_key.get_mut(&k) {
            slot.1 = v;
            return;
        }
        self.next += 1;
        self.order.insert(self.next, k.clone());
        self.by_key.insert(k, (self.next, v));
    }
    fn remove(&mut self, k: &str) {
        if let Some((seq, _)) = self.by_key.remove(k) {
            self.order.remove(&seq);
        }
    }
    fn len(&self) -> usize {
        self.by_key.len()
    }
    fn drop_oldest(&mut self) {
        if let Some((_, k)) = self.order.pop_first() {
            self.by_key.remove(&k);
        }
    }
}

// ── The gates ───────────────────────────────────────────────────────────────

#[derive(Debug)]
enum Gate {
    Seen(Ordered),
    Trigger { others: f64, last_ask: Jv, waiting: bool },
    Throttle { served: Ordered, in_flight: f64 },
    Forward { forwarded: Ordered, tokens: f64, last_refill: Jv },
    Receive { queued: f64, bytes: f64 },
    AskBack(Ordered),
}

#[derive(Debug, Default)]
pub struct Gates {
    next: u64,
    /// The number objects get as keys: never equal to any other key.
    objects: std::sync::atomic::AtomicU64,
    gates: HashMap<u64, Gate>,
}

/// The questions this part answers (the rest are the catch-up's).
pub fn asks(q: &str) -> bool {
    matches!(q, "seenHas" | "gateState" | "forwardKey" | "origin" | "limits" | "followUpMay")
}

fn num(a: &Jv, k: &str) -> Option<f64> {
    match a.get(k) {
        Some(Jv::Num(n)) => Some(*n),
        _ => None,
    }
}

/// `typeof v === "number" && Number.isFinite(v)` → how many OTHERS `peers` says.
fn others_from_peers(peers: Option<&Jv>) -> Option<f64> {
    match peers {
        Some(Jv::Num(n)) if n.is_finite() => Some((n.trunc() - 1.0).max(0.0)),
        _ => None,
    }
}

/// A whole hop in 0..MAX_HOP_COUNT, else none (fail-closed).
fn forwardable_hop(hop: Option<&Jv>) -> Option<f64> {
    match hop {
        Some(Jv::Num(h)) if h.is_finite() && h.fract() == 0.0 && *h >= 0.0 && *h < MAX_HOP_COUNT => Some(*h),
        _ => None,
    }
}

/// `gossipForwardKey(msg)`: the signature when there is one, else the id.
pub fn forward_key(msg: &Jv) -> String {
    match msg.get("sig").filter(|s| s.truthy()) {
        Some(sig) => format!("s:{}", lossy(&to_str(Some(sig)))),
        None => format!("i:{}", lossy(&to_str(msg.get("id")))),
    }
}

/// `Math.min(a, b)`.
fn js_min(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() { f64::NAN } else { a.min(b) }
}

impl Gates {
    fn gate(&mut self, a: &Jv) -> Result<&mut Gate, CoreError> {
        let id = num(a, "g").ok_or_else(|| bad("no gate number".into()))? as u64;
        self.gates.get_mut(&id).ok_or_else(|| bad(format!("no gate {id}")))
    }

    fn gate_ref(&self, a: &Jv) -> Result<&Gate, CoreError> {
        let id = num(a, "g").ok_or_else(|| bad("no gate number".into()))? as u64;
        self.gates.get(&id).ok_or_else(|| bad(format!("no gate {id}")))
    }

    /// A value as a key of a JavaScript `Set`/`Map`: a primitive by its
    /// text, undefined as itself, an object as a key of its own.
    fn key(&self, v: Option<&Jv>) -> String {
        match v {
            None => "u".into(),
            Some(Jv::Arr(_)) | Some(Jv::Obj(_)) => {
                let n = self.objects.fetch_add(1, std::sync::atomic::Ordering::Relaxed) + 1;
                format!("o{n}")
            }
            Some(p) => format!("v{}", p.text()),
        }
    }

    pub fn query(&self, q: &str, a: &Jv) -> Result<Value, CoreError> {
        Ok(match q {
            "forwardKey" => json!(forward_key(a.get("msg").unwrap_or(&Jv::Null))),
            "limits" => json!({
                "backfillMax": super::gossip_catchup::BACKFILL_MAX,
                "backfillCooldownMs": n(BACKFILL_COOLDOWN_MS),
                "digestFollowupMs": n(DIGEST_FOLLOWUP_MS),
            }),
            // A count that is no number (NaN went as null) is never below.
            "followUpMay" => json!(num(a, "rounds").is_some_and(|r| r < DIGEST_MAX_ROUNDS)),
            "origin" => {
                let v = a.get("raw").and_then(|r| r.get("s")).and_then(Jv::as_str).filter(|s| !s.is_empty() && s.len() <= ORIGIN_MAX);
                let mut o = crate::js::JsObject::new();
                if let Some(s) = v {
                    o.set("v", Jv::Str(s.to_vec()));
                }
                Value::String(Jv::Obj(o).text())
            }
            "seenHas" => match self.gate_ref(a)? {
                Gate::Seen(s) => json!(s.has(&self.key(a.get("id")))),
                _ => return Err(bad("not a seen set".into())),
            },
            "gateState" => match self.gate_ref(a)? {
                Gate::Seen(s) => json!({ "size": s.len() }),
                Gate::Trigger { others, waiting, .. } => json!({ "othersPresent": n(*others), "askPending": waiting }),
                Gate::Throttle { served, in_flight } => json!({ "pending": n(*in_flight), "trackedPeers": served.len() }),
                Gate::Forward { forwarded, tokens, .. } => json!({ "tokensLeft": n(*tokens), "remembered": forwarded.len() }),
                Gate::Receive { queued, bytes } => json!({ "pending": n(*queued), "pendingBytes": n(*bytes) }),
                Gate::AskBack(last) => json!({ "remembered": last.len() }),
            },
            other => return Err(bad(format!("unknown question `{other}`"))),
        })
    }

    pub fn act(&mut self, op: &str, a: &Jv) -> Result<Value, CoreError> {
        if op == "gateNew" {
            let kind = a.get("kind").and_then(Jv::as_str).map(lossy).unwrap_or_default();
            let g = match kind.as_str() {
                "seen" => Gate::Seen(Ordered::default()),
                "trigger" => Gate::Trigger { others: 0.0, last_ask: Jv::Null, waiting: false },
                "throttle" => Gate::Throttle { served: Ordered::default(), in_flight: 0.0 },
                "forward" => Gate::Forward { forwarded: Ordered::default(), tokens: GOSSIP_FORWARD_BURST, last_refill: Jv::Null },
                "receive" => Gate::Receive { queued: 0.0, bytes: 0.0 },
                "askBack" => Gate::AskBack(Ordered::default()),
                other => return Err(bad(format!("unknown gate `{other}`"))),
            };
            self.next += 1;
            self.gates.insert(self.next, g);
            return Ok(json!(self.next));
        }
        if op == "gateDrop" {
            if let Some(id) = num(a, "g") {
                self.gates.remove(&(id as u64));
            }
            return Ok(Value::Null);
        }
        // Keys first: making one may number an object.
        let id_key = self.key(a.get("id"));
        let ids_keys: Vec<String> = match a.get("ids") {
            Some(Jv::Arr(x)) => x.iter().map(|v| self.key(Some(v))).collect(),
            _ => vec![],
        };
        let now = a.get("now").cloned();
        let out = match (op, self.gate(a)?) {
            ("seenAdd", Gate::Seen(s)) => {
                s.put(id_key, Jv::Null);
                while s.len() > SEEN_LIMIT {
                    s.drop_oldest();
                }
                Value::Null
            }
            ("seenDelete", Gate::Seen(s)) => {
                s.remove(&id_key);
                Value::Null
            }
            ("seenHydrate", Gate::Seen(s)) => {
                for k in ids_keys {
                    s.put(k, Jv::Null);
                }
                while s.len() > SEEN_LIMIT {
                    s.drop_oldest();
                }
                Value::Null
            }
            ("trigBaseline", Gate::Trigger { others, .. }) => {
                if let Some(o) = others_from_peers(a.get("peers")) {
                    *others = o;
                }
                Value::Null
            }
            ("trigPeer", Gate::Trigger { others, last_ask, waiting }) => {
                let Some(o) = others_from_peers(a.get("peers")) else { return Ok(Value::Null) };
                let was_alone = *others == 0.0;
                *others = o;
                if !was_alone || o == 0.0 || matches!(last_ask, Jv::Null) || *waiting {
                    return Ok(Value::Null);
                }
                *waiting = true;
                let since = to_num(now.as_ref()) - to_num(Some(last_ask));
                let wait = DIGEST_FOLLOWUP_MS - since;
                // `Math.max(0, …)`; a time that is no number gives NaN, which JSON writes as null.
                if wait.is_nan() { Value::Null } else { n(wait.max(0.0)) }
            }
            ("trigMay", Gate::Trigger { others, waiting, .. }) => {
                *waiting = false;
                json!(*others > 0.0)
            }
            ("trigAsked", Gate::Trigger { last_ask, .. }) => {
                *last_ask = now.unwrap_or(Jv::Null);
                Value::Null
            }
            ("thrAcquire", Gate::Throttle { served, in_flight }) => {
                if let Some(at) = served.get(&id_key) {
                    let since = to_num(now.as_ref()) - to_num(Some(at));
                    if since < BACKFILL_COOLDOWN_MS {
                        return Ok(json!(false));
                    }
                }
                if *in_flight >= BACKFILL_MAX_IN_FLIGHT {
                    return Ok(json!(false));
                }
                if !served.has(&id_key) && served.len() >= BACKFILL_PEER_LIMIT {
                    served.drop_oldest();
                }
                served.put(id_key, now.unwrap_or(Jv::Null));
                *in_flight += 1.0;
                json!(true)
            }
            ("thrRelease", Gate::Throttle { in_flight, .. }) => {
                if *in_flight > 0.0 {
                    *in_flight -= 1.0;
                }
                Value::Null
            }
            ("fwdNext", Gate::Forward { forwarded, tokens, last_refill }) => {
                let Some(hop) = forwardable_hop(a.get("hop")) else { return Ok(Value::Null) };
                let k = forward_key(a.get("msg").unwrap_or(&Jv::Null));
                if forwarded.has(&k) {
                    return Ok(Value::Null);
                }
                // refill(now)
                if matches!(last_refill, Jv::Null) {
                    *last_refill = now.clone().unwrap_or(Jv::Null);
                } else {
                    let elapsed = to_num(now.as_ref()) - to_num(Some(last_refill));
                    *last_refill = now.clone().unwrap_or(Jv::Null);
                    if !(elapsed <= 0.0) {
                        *tokens = js_min(GOSSIP_FORWARD_BURST, *tokens + (elapsed * GOSSIP_FORWARD_REFILL_PER_SEC) / 1000.0);
                    }
                }
                if *tokens < 1.0 {
                    return Ok(Value::Null);
                }
                *tokens -= 1.0;
                forwarded.put(k, Jv::Null);
                if forwarded.len() > GOSSIP_FORWARD_MEMORY {
                    forwarded.drop_oldest();
                }
                n(hop + 1.0)
            }
            ("rxAdmit", Gate::Receive { queued, bytes }) => {
                let sizes: Vec<f64> = match a.get("sizes") {
                    Some(Jv::Arr(x)) => x.iter().map(|v| to_num(Some(v))).collect(),
                    _ => vec![],
                };
                if sizes.is_empty() {
                    return Ok(json!(true));
                }
                let mut batch = 0.0;
                for s in &sizes {
                    batch += s;
                }
                let n = sizes.len() as f64;
                if *queued > 0.0 && (*queued + n > BACKFILL_RECV_MAX_QUEUE || *bytes + batch > BACKFILL_RECV_MAX_QUEUE_BYTES) {
                    return Ok(json!(false));
                }
                *queued += n;
                *bytes += batch;
                json!(true)
            }
            ("rxDone", Gate::Receive { queued, bytes }) => {
                *queued -= 1.0;
                *bytes -= to_num(a.get("size"));
                Value::Null
            }
            ("askDue", Gate::AskBack(last)) => {
                if let Some(at) = last.get(&id_key) {
                    let since = to_num(now.as_ref()) - to_num(Some(at));
                    if since < ASK_BACK_GAP_MS {
                        return Ok(json!(false));
                    }
                }
                // `delete` then `set`: the asker moves to the newest place.
                last.remove(&id_key);
                last.put(id_key, now.unwrap_or(Jv::Null));
                if last.len() > ASK_BACK_REMEMBERED {
                    last.drop_oldest();
                }
                json!(true)
            }
            (other, _) => return Err(bad(format!("`{other}` does not fit this gate"))),
        };
        Ok(out)
    }
}
