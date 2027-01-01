//! The house cloud relay's flow rules (N2, 5201d, card 10 10.56) — questions
//! of part `houseRelay`, from the web app's `space-cloud-relay.ts` (and the
//! bridge slot check of `space-cloud-api.ts`).
//!
//! [`super::house_relay`] holds the relay's limits, checks and shapes. Here:
//! which slot of a folder's chain this device may serve (the top folder's
//! chain, a slot of that provider, its full config, the "own PC" binding —
//! one rule for the relay's bridge and the house cloud's direct adapter);
//! what a bridge's answer to an offer means (the first accept wins, a denial
//! ends it, anything else waits); a failed upload moves to the next slot only
//! when the storage said it is full; where an arriving relay frame goes (the
//! sender trimmed, never this device, the house of the envelope, a running
//! own transfer answered only by its winner); whether a bridge serves the
//! sender at all and under the limits; whether a chunk or go belongs to the
//! transfer it names; when all pieces are there; which folders an upload
//! must be allowed in; who may cancel; how a stream keeps to its receiver
//! (5530mp: [`flow`], [`progress`]). The streams, timers, adapters, the
//! room gates (card 6) and the bytes stay on the web.

use super::house_index::HouseIndex;
use super::house_relay::{admit, full};
use super::house_secrets::{slot_id, Secrets};
use super::storage::slot_for;
use super::Obj;
use crate::jsv::jv::{lossy, Jv};
use crate::viewmodel::{Context, CoreError};
use serde_json::{json, Value};

/// `buildSpaceDirectAdapter` / the relay's `bridgeAdapter`: the full config of
/// the slot this device serves at `position` of the folder's chain, or none.
pub fn bridge_slot(cx: &Context, space: &str, folder: &str, position: &Jv, provider: &str, me: &str) -> Result<Option<Jv>, CoreError> {
    let chain = HouseIndex::new(cx).chain_folder(space, folder)?;
    let id = slot_id(&Jv::s(space), &Jv::s(&chain), position);
    let st = Secrets::new(cx);
    let held = st.all().iter().any(|r| r.get("id").is_some_and(|x| x.is_str(&id)) && r.get("provider").is_some_and(|x| x.is_str(provider)));
    if !held {
        return Ok(None);
    }
    let Some(config) = st.full_config(&id) else { return Ok(None) };
    if provider == "aregoland-desktop" && !slot_for(Some(&config), me) {
        return Ok(None);
    }
    Ok(Some(config))
}

/// The member's bridge pick: `win` (the first accept), `denied` (the right is
/// missing — it ends the pick), `wait` (this bridge cannot; another may).
pub fn offer_answer(op: &str, reason: Option<&Jv>) -> &'static str {
    match op {
        "accept" => "win",
        "reject" if reason.is_some_and(|r| r.is_str("denied")) => "denied",
        _ => "wait",
    }
}

/// A failed upload on the bridge: the next slot only when the storage is full.
pub fn upload_failed(adapter_error: bool, status: f64) -> &'static str {
    if adapter_error && full(status) { "next" } else { "stop" }
}

/// JavaScript's `String.prototype.trim`.
fn js_trim(s: &str) -> &str {
    s.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
}

/// Where an arriving relay frame goes, with the sender as it counts (trimmed).
pub fn route(sender: &str, me: &str, msg_space: Option<&Jv>, envelope_space: &str, op: &str, own: Option<&Jv>, ok: bool) -> (&'static str, String) {
    let who = js_trim(sender).to_string();
    let to = |r: &'static str| (r, who.clone());
    if who.is_empty() || who == me {
        return to("ignore");
    }
    if envelope_space.is_empty() || !msg_space.is_some_and(|s| s.is_str(envelope_space)) {
        return to("ignore");
    }
    let Some(own) = own.filter(|o| o.is_obj()) else { return to("bridge") };
    let offering = own.get("offering").is_some_and(Jv::truthy);
    if (op == "accept" || op == "reject") && offering {
        return to("offer");
    }
    if let Some(w) = own.get("winner").and_then(Jv::as_str).filter(|w| !w.is_empty()) {
        if lossy(w) != who {
            return to("ignore");
        }
    }
    let kind = own.get("type").and_then(Jv::as_str).map(lossy).unwrap_or_default();
    match (kind.as_str(), op) {
        ("upload", "upload-result") => to("uploadResult"),
        ("download", "download-chunk") => to("downloadChunk"),
        ("download", "download-result") if !ok => to("downloadResult"),
        (_, "cancel") => to("cancel"),
        ("upload", "progress") => to("progress"),
        (_, "busy") => to("busy"),
        _ => to("ignore"),
    }
}

/// The bridge's door: only a member of the house is served; a new transfer
/// only under both limits.
pub fn bridge_entry(op: &str, member: bool, open_of_sender: f64, open_total: f64) -> &'static str {
    let opens = op == "upload-offer" || op == "download-request";
    if !member {
        return if opens { "rejectDenied" } else { "ignore" };
    }
    if opens && !admit(open_of_sender, open_total) {
        return "rejectError";
    }
    "go"
}

/// A chunk or go belongs to the transfer it names: opened by this sender in this house.
pub fn held_by(held: Option<&Jv>, sender: &str, msg_space: Option<&Jv>) -> bool {
    let Some(h) = held.filter(|h| h.is_obj()) else { return false };
    h.get("requester").is_some_and(|r| r.is_str(sender)) && matches!((h.get("spaceId"), msg_space), (Some(Jv::Str(a)), Some(Jv::Str(b))) if a == b)
}

/// All pieces `0..=lastSeq` are there.
pub fn complete(count: f64, last_seq: Option<f64>) -> bool {
    last_seq.is_some_and(|l| count == l + 1.0)
}

/// The folders an upload must be allowed in: the claimed one, then the real
/// folders of the key, each once.
pub fn upload_gate(claimed: &Jv, real: &[Jv]) -> Vec<Jv> {
    let mut out = vec![claimed.clone()];
    for r in real {
        if !out.contains(r) {
            out.push(r.clone());
        }
    }
    out
}

/// Only the device that opened a transfer may cancel it.
pub fn may_cancel(requester: Option<&Jv>, sender: &str) -> bool {
    requester.is_some_and(|r| r.is_str(sender))
}

// ── 5530mp: a stream keeps to its receiver ──────────────────────────────────
//
// The house's node skips a recipient that has more than 16 MiB unread and
// tells nobody, and a line that is rebuilt loses what was on it. A stream that
// only pushed lost pieces that way and ended in the 30 s silence. So the
// receiver names the first piece it misses, the sender stays at most a window
// ahead of it and goes back there when asked.

/// Pieces on their way at once (each about 470 KB sealed: four such streams stay under the node's 16 MiB).
pub const WINDOW: f64 = 8.0;
/// The receiver answers every second piece.
pub const PROGRESS_EVERY: f64 = 2.0;
/// Without a piece this long the receiver asks again from the first one missing.
pub const STALL_MS: f64 = 12_000.0;
/// The bridge says this often that it is still at the storage.
pub const BUSY_EVERY_MS: f64 = 10_000.0;
/// … and this often at most (one hour): a storage that never ends is given up.
pub const BUSY_MAX: f64 = 360.0;
/// So many pieces a minute go at full speed; above it each waits `PACE_MS`, so a
/// device stays under the 580 frames a minute its house line takes.
pub const PACE_FREE: f64 = 240.0;
pub const PACE_MS: f64 = 200.0;

/// The numbers of a stream, in the order above.
pub fn flow() -> Value {
    json!({ "window": WINDOW, "every": PROGRESS_EVERY, "stallMs": STALL_MS, "busyEveryMs": BUSY_EVERY_MS, "busyMax": BUSY_MAX, "paceFree": PACE_FREE, "paceMs": PACE_MS })
}

/// A receiver's `next`: a whole number from what was known to the end of the stream; anything else changes nothing.
pub fn progress(known: f64, next: Option<&Jv>, pieces: f64) -> f64 {
    match next {
        Some(Jv::Num(n)) if n.fract() == 0.0 && *n > known && *n <= pieces => *n,
        _ => known,
    }
}

// ── the questions (`{ houseRelay: … }`) ─────────────────────────────────────

fn bad(e: String) -> CoreError {
    CoreError::Format(e)
}

fn jv(m: &mut Obj, k: &str) -> Result<Option<Jv>, CoreError> {
    match m.opt_string(k).map_err(bad)? {
        None => Ok(None),
        Some(t) => Jv::parse(&t).map(Some).ok_or_else(|| bad(format!("cloud houseRelay: `{k}` is no JSON"))),
    }
}

fn s(m: &mut Obj, k: &str) -> Result<String, CoreError> {
    m.string(k).map_err(bad)
}

fn num(m: &mut Obj, k: &str) -> f64 {
    match m.value(k) {
        Some(Jv::Num(n)) => n,
        _ => f64::NAN,
    }
}

fn flag(m: &mut Obj, k: &str) -> bool {
    m.value(k).is_some_and(|v| v.truthy())
}

pub(super) fn query(cx: &Context, q: &str, m: &mut Obj) -> Result<Value, CoreError> {
    Ok(match q {
        "bridgeSlot" => {
            let (space, folder) = (s(m, "spaceId")?, s(m, "folderId")?);
            let position = m.value("position").unwrap_or(Jv::Null);
            let (provider, me) = (s(m, "provider")?, s(m, "me")?);
            bridge_slot(cx, &space, &folder, &position, &provider, &me)?.map(|c| Value::String(c.text())).unwrap_or(Value::Null)
        }
        "offerAnswer" => {
            let (op, reason) = (s(m, "op")?, jv(m, "reason")?);
            Value::String(offer_answer(&op, reason.as_ref()).into())
        }
        "uploadFailed" => {
            let (adapter_error, status) = (flag(m, "adapterError"), num(m, "status"));
            Value::String(upload_failed(adapter_error, status).into())
        }
        "route" => {
            let (sender, me, msg_space, envelope_space, op) = (s(m, "sender")?, s(m, "me")?, jv(m, "msgSpace")?, s(m, "envelopeSpace")?, s(m, "op")?);
            let (own, ok) = (jv(m, "own")?, flag(m, "ok"));
            let (to, who) = route(&sender, &me, msg_space.as_ref(), &envelope_space, &op, own.as_ref(), ok);
            json!({ "to": to, "sender": who })
        }
        "bridgeEntry" => {
            let (op, member) = (s(m, "op")?, flag(m, "member"));
            let (a, t) = (num(m, "openOfSender"), num(m, "openTotal"));
            Value::String(bridge_entry(&op, member, a, t).into())
        }
        "heldBy" => {
            let (held, sender, msg_space) = (jv(m, "held")?, s(m, "sender")?, jv(m, "msgSpace")?);
            Value::Bool(held_by(held.as_ref(), &sender, msg_space.as_ref()))
        }
        "complete" => {
            let count = num(m, "count");
            let last = match m.value("lastSeq") {
                Some(Jv::Num(n)) => Some(n),
                _ => None,
            };
            Value::Bool(complete(count, last))
        }
        "uploadGate" => {
            let claimed = jv(m, "claimed")?.unwrap_or(Jv::Null);
            let real = match jv(m, "real")? {
                Some(Jv::Arr(a)) => a,
                _ => Vec::new(),
            };
            Value::String(Jv::Arr(upload_gate(&claimed, &real)).text())
        }
        "flow" => flow(),
        "progress" => {
            let next = jv(m, "next")?;
            let (known, pieces) = (num(m, "known"), num(m, "pieces"));
            json!(progress(known, next.as_ref(), pieces))
        }
        "mayCancel" => {
            let (requester, sender) = (jv(m, "requester")?, s(m, "sender")?);
            Value::Bool(may_cancel(requester.as_ref(), &sender))
        }
        other => return Err(bad(format!("cloud houseRelay question: unknown variant `{other}`"))),
    })
}
