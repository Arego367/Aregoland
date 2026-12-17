//! The live line's beat, card 0's part `line` (4454b, start module; card 0
//! 0.134.8). The rules every line of the app follows when it falls and is
//! built again — the same for the web and the native apps, which hang their
//! own timers and sockets on them:
//!
//! * **the reconnect wait** (TS `reconnect-plan.ts`, 1535/1671): the pause
//!   doubles from 3 s with every failed attempt up to a cap of 5 min and never
//!   gives up; a line that stood for 10 s starts over (a refusal at the join
//!   gate dies in milliseconds — the lifetime is the one thing that tells the
//!   two apart, never the close code); the pause is spread downwards only
//!   (`wait × [0.75, 1]`), so a cap is a cap;
//! * **the connect stagger** (TS `connect-stagger.ts`, 1826): the first room
//!   at once, every further one 150 ms later, the last within 2.5 s, a room
//!   named twice counts once; the preferred rooms go first;
//! * **the renegotiate ladder** (TS `renegotiate-ladder.ts`, 896/3491/3630c/
//!   4120/4185): 1/3/8/20/30 s, then a slow loop from 60 s doubling up to
//!   15 min, never a stop; the notes the diagnose line carries;
//! * **the renegotiate gates** (TS `p2p-manager.ts`, 680/740/1831/4185,
//!   moved 5984aw): whether a try may be armed at all (not torn down, not
//!   twice, never against a refusal, not into a room certainly empty, only in
//!   a pair room naming this device), the glare role (the first id of the
//!   pair room offers, the other asks for an offer) and whether an own build
//!   is still fresh enough not to be trampled;
//! * **the pair line's transitions** (TS `line-transitions.ts`, 740/1852/
//!   2076/2912w/2943, moved 5984ax): the room's count after joined /
//!   peer_joined / peer_left, the other side's presence as the delivery probe
//!   reads it, the gates back to 'waiting', and what a WebRTC state or a
//!   closed data channel means for the line;
//! * **the inbox line's watch list** (TS `presence-watch-list.ts`, 1377f/
//!   2802i/2943): family and outbox targets and house members first, then the
//!   contacts — and the contacts rotate past the server's 200, so over a few
//!   rounds every contact is watched.
//!
//! **What stays on each platform:** the timers, the sockets and their close
//! events, the random draw (handed in as `random`), and where the lists come
//! from (the stores of cards 2, 4 and 6 answer and the platform hands their
//! answers in). The rotation's offset is the platform's to keep between two
//! calls: the core answers the next one.
//!
//! Every answer is JSON TEXT, written as JavaScript's `JSON.stringify` writes
//! it — member order and numbers included (`core/tests/vectors_line_beat.rs`
//! against `line-beat.json`, written by the web before the move).
//!
//! **One deliberate difference:** `random` is clamped to `[0, 1]` (a value
//! that is no number counts as 1). JavaScript's `Math.random` never leaves
//! that range, so nothing the web did changes — but a draw from a native
//! platform's own source can no longer push a wait past the cap
//! (`attack_line_beat.rs`).

use serde::Deserialize;
use serde_json::Value;

use crate::js::{js_num, js_str, JsObject};
use crate::viewmodel::{Context, CoreError};

/// `WIEDERVERBINDEN_BASIS_MS`: the first pause after a drop.
pub const RECONNECT_BASE_MS: f64 = 3_000.0;
/// `WIEDERVERBINDEN_DECKEL_MS`: the cap — twelve tries an hour for whom the gate refuses for good.
pub const RECONNECT_CAP_MS: f64 = 300_000.0;
/// `WIEDERVERBINDEN_STABIL_MS`: from this lifetime a line "really worked" and the count starts over.
pub const RECONNECT_STABLE_MS: f64 = 10_000.0;
/// From this many failures the doubling is not computed any more (2^2000 is no number).
const RECONNECT_CAP_FROM: f64 = 40.0;

/// `CONNECT_STAGGER_STEP_MS` / `CONNECT_STAGGER_WINDOW_MS`.
pub const STAGGER_STEP_MS: f64 = 150.0;
pub const STAGGER_WINDOW_MS: f64 = 2_500.0;

/// `RENEGOTIATE_DELAYS_MS`: the fast ladder right after the break.
pub const RENEGOTIATE_DELAYS_MS: [f64; 5] = [1_000.0, 3_000.0, 8_000.0, 20_000.0, 30_000.0];
/// `RENEGOTIATE_IDLE_RETRY_MS` / `_MAX_MS`: the slow loop, doubling to its ceiling (3491).
pub const RENEGOTIATE_IDLE_RETRY_MS: f64 = 60_000.0;
pub const RENEGOTIATE_IDLE_RETRY_MAX_MS: f64 = 15.0 * 60_000.0;
/// `RENEGOTIATE_CLEANUP_MS`: how long a started try gets before its hung build is cleared.
pub const RENEGOTIATE_CLEANUP_MS: f64 = 25_000.0;
/// `RENEGOTIATE_LATE_MS`: a timer this much late slept with the app (3630c).
pub const RENEGOTIATE_LATE_MS: f64 = 10_000.0;
/// `RENEGOTIATE_BUILD_FRESH_MS` / `_HANG_MS` (4185).
pub const RENEGOTIATE_BUILD_FRESH_MS: f64 = 20_000.0;
pub const RENEGOTIATE_BUILD_HANG_MS: f64 = RENEGOTIATE_BUILD_FRESH_MS + 1_000.0;
/// 6491r: how long a `disconnected` line is held before it counts as dropped.
/// `disconnected` is ICE's passing state (its checks came late for a few
/// seconds) and mostly returns to `connected` by itself; until 6491r every one
/// tore the line down and built a new one. On kind's busy emulator each
/// teardown's `pc.close` held the page ~1 s (×11 in 300 s, 8 of them from this
/// state change) and each rebuild loaded the same WebRTC threads again.
pub const DISCONNECT_GRACE_MS: f64 = 6_000.0;

/// What the signaling server takes of a watch list (2943).
pub const WATCH_MAX: usize = 200;

/// A JavaScript number across the border: JSON has no `Infinity` or `NaN`,
/// so those travel as their names (`String(n)`); anything else is refused.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct JsNum(pub f64);

/// `String(n)` — how a template literal writes a number.
fn num_text(n: f64) -> String {
    if n.is_nan() {
        "NaN".to_string()
    } else if n.is_infinite() {
        if n > 0.0 { "Infinity" } else { "-Infinity" }.to_string()
    } else {
        js_num(n)
    }
}

/// The part's questions, `{"q": …, members}`. Read by hand from the JSON
/// value (see [`LineQuery::from_value`]) rather than by serde's derive: the
/// derived visitors of fourteen shapes cost the start module ~80 KB (measured
/// 07.11.2026), the hand reader a fraction. The rules are serde's: a member of
/// the wrong type, a missing one or one the shape does not know is refused.
#[derive(Debug, Clone)]
pub enum LineQuery {
    /// The names the platforms keep for their timers.
    Names {},
    /// `nachAbbruch`: a line fell after `lifetimeMs`.
    Reconnect { failures: f64, lifetime_ms: JsNum, random: f64, base_ms: Option<f64>, cap_ms: Option<f64>, stable_ms: Option<f64> },
    /// `connectStaggerDelayMs`.
    StaggerDelay { index: f64, total: f64 },
    /// `staggerConnects`' plan: each room once, with its delay.
    StaggerPlan { rooms: Vec<String> },
    /// `preferRooms`.
    PreferRooms { rooms: Vec<String>, preferred: Vec<String> },
    /// `renegotiateReset`.
    RenegotiateReset {},
    /// `renegotiateDelayMs`.
    RenegotiateDelay { attempts: f64, slow: bool },
    /// `renegotiateNextStep`.
    RenegotiateNext { attempts: f64, slow: bool },
    /// `renegotiateAfterCleanup`.
    RenegotiateAfterCleanup { attempts: f64, slow: bool },
    /// `renegotiateLateNote`.
    LateNote { late_ms: JsNum },
    /// `renegotiatePauseNote`.
    PauseNote { line_open: bool, peers_in_room: Option<f64> },
    /// `renegotiateRoomPauseNote`.
    RoomPauseNote { room_joined: bool, rejection: Option<String> },
    /// `renegotiateMayArm` (5984aw): may the ladder arm a try?
    RenegotiateGate { destroyed: bool, pending: bool, refused: bool, peers_in_room: Option<f64>, room_id: String, me: Option<String> },
    /// `isPairInitiator` (5984aw): the glare role.
    PairInitiator { room_id: String, me: Option<String> },
    /// `renegotiateBuildFresh` (5984aw): is an own build still running?
    BuildFresh { age_ms: Option<JsNum>, channel_state: Option<String>, status: String, pc_state: Option<String> },
    /// `roomCountAfter` (5984ax).
    RoomCount { event: String, peers: Option<f64>, gegenseite: Option<bool>, before: Option<f64> },
    /// `peerPresenceOf` (5984ax).
    Presence { known: bool, peers_in_room: Option<f64>, other_side_on_line: Option<bool> },
    /// `toWaiting` (5984ax).
    ToWaiting { event: String, channel_open: bool, status: String },
    /// `pcChange` (5984ax).
    PcChange { state: String, channel_open: bool },
    /// `channelClose` (5984ax).
    ChannelClose { current: bool, destroyed: bool, status: String },
    /// `buildHangNote`.
    BuildHangNote { channel_state: Option<String>, pc_state: Option<String>, step: Option<String> },
    /// `presenceWatchList`: the sources' answers in, the list and the next rotation out.
    /// The shared signaling line's policy (4454c, `line_mux.rs`).
    Mux(super::line_mux::MuxQuery),
    WatchList {
        children: Vec<Value>,
        guardians: Vec<Value>,
        guardian_devices: Vec<Value>,
        outbox_targets: Vec<Value>,
        house_members: Vec<(String, Value)>,
        contacts: Vec<Value>,
        outbox_spaces: Vec<(String, Value)>,
        rotation: u64,
    },
}

type Obj = serde_json::Map<String, Value>;

fn bad(why: &str) -> CoreError {
    CoreError::Format(format!("line: {why}"))
}

fn num(o: &Obj, k: &str) -> Result<f64, CoreError> {
    o.get(k).and_then(Value::as_f64).ok_or_else(|| bad(k))
}

fn opt_num(o: &Obj, k: &str) -> Result<Option<f64>, CoreError> {
    match o.get(k) {
        None | Some(Value::Null) => Ok(None),
        Some(v) => v.as_f64().map(Some).ok_or_else(|| bad(k)),
    }
}

fn js_num_of(o: &Obj, k: &str) -> Result<JsNum, CoreError> {
    match o.get(k) {
        Some(Value::Number(n)) => n.as_f64().map(JsNum).ok_or_else(|| bad(k)),
        Some(Value::String(t)) if t == "Infinity" => Ok(JsNum(f64::INFINITY)),
        Some(Value::String(t)) if t == "-Infinity" => Ok(JsNum(f64::NEG_INFINITY)),
        Some(Value::String(t)) if t == "NaN" => Ok(JsNum(f64::NAN)),
        _ => Err(bad(k)),
    }
}

fn flag(o: &Obj, k: &str) -> Result<bool, CoreError> {
    o.get(k).and_then(Value::as_bool).ok_or_else(|| bad(k))
}

fn opt_text_of(o: &Obj, k: &str) -> Result<Option<String>, CoreError> {
    match o.get(k) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(t)) => Ok(Some(t.clone())),
        _ => Err(bad(k)),
    }
}

fn text_of(o: &Obj, k: &str) -> Result<String, CoreError> {
    o.get(k).and_then(Value::as_str).map(str::to_string).ok_or_else(|| bad(k))
}

fn opt_js_num_of(o: &Obj, k: &str) -> Result<Option<JsNum>, CoreError> {
    match o.get(k) {
        None | Some(Value::Null) => Ok(None),
        Some(_) => js_num_of(o, k).map(Some),
    }
}

fn opt_flag(o: &Obj, k: &str) -> Result<Option<bool>, CoreError> {
    match o.get(k) {
        None | Some(Value::Null) => Ok(None),
        Some(v) => v.as_bool().map(Some).ok_or_else(|| bad(k)),
    }
}

fn values(o: &Obj, k: &str) -> Result<Vec<Value>, CoreError> {
    o.get(k).and_then(Value::as_array).cloned().ok_or_else(|| bad(k))
}

fn texts(o: &Obj, k: &str) -> Result<Vec<String>, CoreError> {
    values(o, k)?.into_iter().map(|v| v.as_str().map(str::to_string).ok_or_else(|| bad(k))).collect()
}

fn pairs(o: &Obj, k: &str) -> Result<Vec<(String, Value)>, CoreError> {
    values(o, k)?
        .into_iter()
        .map(|p| match p {
            Value::Array(mut kv) if kv.len() == 2 => {
                let v = kv.pop().unwrap_or(Value::Null);
                match kv.pop() {
                    Some(Value::String(name)) => Ok((name, v)),
                    _ => Err(bad(k)),
                }
            }
            _ => Err(bad(k)),
        })
        .collect()
}

impl LineQuery {
    /// Reads one question; refuses what serde's derive would refuse.
    pub fn from_value(v: Value) -> Result<LineQuery, CoreError> {
        let Value::Object(o) = v else { return Err(bad("not an object")) };
        let q = o.get("q").and_then(Value::as_str).ok_or_else(|| bad("q"))?.to_string();
        if let Some(members) = super::line_mux::MuxQuery::members(&q) {
            if let Some(extra) = o.keys().find(|k| *k != "q" && !members.contains(&k.as_str())) {
                return Err(bad(&format!("unknown member {extra}")));
            }
            return Ok(LineQuery::Mux(super::line_mux::MuxQuery::read(&q, &o)?));
        }
        let known: &[&str] = match q.as_str() {
            "names" | "renegotiateReset" => &[],
            "reconnect" => &["failures", "lifetimeMs", "random", "baseMs", "capMs", "stableMs"],
            "staggerDelay" => &["index", "total"],
            "staggerPlan" => &["rooms"],
            "preferRooms" => &["rooms", "preferred"],
            "renegotiateDelay" | "renegotiateNext" | "renegotiateAfterCleanup" => &["attempts", "slow"],
            "lateNote" => &["lateMs"],
            "pauseNote" => &["lineOpen", "peersInRoom"],
            "roomPauseNote" => &["roomJoined", "rejection"],
            "buildHangNote" => &["channelState", "pcState", "step"],
            "renegotiateGate" => &["destroyed", "pending", "refused", "peersInRoom", "roomId", "me"],
            "pairInitiator" => &["roomId", "me"],
            "buildFresh" => &["ageMs", "channelState", "status", "pcState"],
            "roomCount" => &["event", "peers", "gegenseite", "before"],
            "presence" => &["known", "peersInRoom", "otherSideOnLine"],
            "toWaiting" => &["event", "channelOpen", "status"],
            "pcChange" => &["state", "channelOpen"],
            "channelClose" => &["current", "destroyed", "status"],
            "watchList" => &["children", "guardians", "guardianDevices", "outboxTargets", "houseMembers", "contacts", "outboxSpaces", "rotation"],
            _ => return Err(bad("unknown question")),
        };
        if let Some(extra) = o.keys().find(|k| *k != "q" && !known.contains(&k.as_str())) {
            return Err(bad(&format!("unknown member {extra}")));
        }
        Ok(match q.as_str() {
            "names" => LineQuery::Names {},
            "renegotiateReset" => LineQuery::RenegotiateReset {},
            "reconnect" => LineQuery::Reconnect {
                failures: num(&o, "failures")?,
                lifetime_ms: js_num_of(&o, "lifetimeMs")?,
                random: num(&o, "random")?,
                base_ms: opt_num(&o, "baseMs")?,
                cap_ms: opt_num(&o, "capMs")?,
                stable_ms: opt_num(&o, "stableMs")?,
            },
            "staggerDelay" => LineQuery::StaggerDelay { index: num(&o, "index")?, total: num(&o, "total")? },
            "staggerPlan" => LineQuery::StaggerPlan { rooms: texts(&o, "rooms")? },
            "preferRooms" => LineQuery::PreferRooms { rooms: texts(&o, "rooms")?, preferred: texts(&o, "preferred")? },
            "renegotiateDelay" => LineQuery::RenegotiateDelay { attempts: num(&o, "attempts")?, slow: flag(&o, "slow")? },
            "renegotiateNext" => LineQuery::RenegotiateNext { attempts: num(&o, "attempts")?, slow: flag(&o, "slow")? },
            "renegotiateAfterCleanup" => LineQuery::RenegotiateAfterCleanup { attempts: num(&o, "attempts")?, slow: flag(&o, "slow")? },
            "lateNote" => LineQuery::LateNote { late_ms: js_num_of(&o, "lateMs")? },
            "pauseNote" => LineQuery::PauseNote { line_open: flag(&o, "lineOpen")?, peers_in_room: opt_num(&o, "peersInRoom")? },
            "roomPauseNote" => LineQuery::RoomPauseNote { room_joined: flag(&o, "roomJoined")?, rejection: opt_text_of(&o, "rejection")? },
            "buildHangNote" => LineQuery::BuildHangNote {
                channel_state: opt_text_of(&o, "channelState")?,
                pc_state: opt_text_of(&o, "pcState")?,
                step: opt_text_of(&o, "step")?,
            },
            "renegotiateGate" => LineQuery::RenegotiateGate {
                destroyed: flag(&o, "destroyed")?,
                pending: flag(&o, "pending")?,
                refused: flag(&o, "refused")?,
                peers_in_room: opt_num(&o, "peersInRoom")?,
                room_id: text_of(&o, "roomId")?,
                me: opt_text_of(&o, "me")?,
            },
            "pairInitiator" => LineQuery::PairInitiator { room_id: text_of(&o, "roomId")?, me: opt_text_of(&o, "me")? },
            "buildFresh" => LineQuery::BuildFresh {
                age_ms: opt_js_num_of(&o, "ageMs")?,
                channel_state: opt_text_of(&o, "channelState")?,
                status: text_of(&o, "status")?,
                pc_state: opt_text_of(&o, "pcState")?,
            },
            "roomCount" => LineQuery::RoomCount {
                event: text_of(&o, "event")?,
                peers: opt_num(&o, "peers")?,
                gegenseite: opt_flag(&o, "gegenseite")?,
                before: opt_num(&o, "before")?,
            },
            "presence" => LineQuery::Presence {
                known: flag(&o, "known")?,
                peers_in_room: opt_num(&o, "peersInRoom")?,
                other_side_on_line: opt_flag(&o, "otherSideOnLine")?,
            },
            "toWaiting" => LineQuery::ToWaiting { event: text_of(&o, "event")?, channel_open: flag(&o, "channelOpen")?, status: text_of(&o, "status")? },
            "pcChange" => LineQuery::PcChange { state: text_of(&o, "state")?, channel_open: flag(&o, "channelOpen")? },
            "channelClose" => LineQuery::ChannelClose { current: flag(&o, "current")?, destroyed: flag(&o, "destroyed")?, status: text_of(&o, "status")? },
            _ => LineQuery::WatchList {
                children: values(&o, "children")?,
                guardians: values(&o, "guardians")?,
                guardian_devices: values(&o, "guardianDevices")?,
                outbox_targets: values(&o, "outboxTargets")?,
                house_members: pairs(&o, "houseMembers")?,
                contacts: values(&o, "contacts")?,
                outbox_spaces: pairs(&o, "outboxSpaces")?,
                rotation: o.get("rotation").and_then(Value::as_u64).ok_or_else(|| bad("rotation"))?,
            },
        })
    }
}

impl<'de> Deserialize<'de> for LineQuery {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<LineQuery, D::Error> {
        LineQuery::from_value(Value::deserialize(d)?).map_err(|e| serde::de::Error::custom(format!("{e:?}")))
    }
}

/// The part's face: no state, no store — rules over what is handed in.
#[derive(Debug, Default)]
pub struct Line;

impl Line {
    pub fn query(&self, _cx: &Context, q: LineQuery) -> Result<Value, CoreError> {
        Ok(Value::String(answer(q)))
    }
}

/// `Math.round`.
fn js_round(x: f64) -> f64 {
    let f = x.floor();
    if x - f >= 0.5 { f + 1.0 } else { f }
}

/// The random draw, kept inside `[0, 1]` (see the module head).
fn draw(r: f64) -> f64 {
    if r.is_nan() { 1.0 } else { r.clamp(0.0, 1.0) }
}

/// One reconnect step: the failures after it and the wait before the next try.
pub fn reconnect(failures: f64, lifetime_ms: f64, random: f64, base: f64, cap: f64, stable: f64) -> (f64, f64) {
    let mut n = failures;
    if lifetime_ms.is_finite() && lifetime_ms >= stable {
        n = 0.0;
    }
    n += 1.0;
    // The cap compared BEFORE the spread: 2^2000 is Infinity, Infinity × 0.8 is no wait.
    let raw = if n >= RECONNECT_CAP_FROM { cap } else { (base * 2f64.powf(n - 1.0)).min(cap) };
    (n, js_round(raw * (0.75 + draw(random) * 0.25)))
}

/// `connectStaggerDelayMs`.
pub fn stagger_delay(index: f64, total: f64) -> f64 {
    if index <= 0.0 || total <= 1.0 {
        return 0.0;
    }
    let step = STAGGER_STEP_MS.min(STAGGER_WINDOW_MS / (total - 1.0));
    js_round(index * step)
}

fn unique(rooms: &[String]) -> Vec<&String> {
    let mut seen = std::collections::HashSet::new();
    rooms.iter().filter(|r| seen.insert(r.as_str())).collect()
}

/// `renegotiateDelayMs`; `None` where JavaScript read no step (an index that is no whole number).
pub fn renegotiate_delay(attempts: f64, slow: bool) -> Option<f64> {
    if slow {
        let round = (attempts - RENEGOTIATE_DELAYS_MS.len() as f64).max(0.0);
        return Some((RENEGOTIATE_IDLE_RETRY_MS * 2f64.powf(round)).min(RENEGOTIATE_IDLE_RETRY_MAX_MS));
    }
    let i = attempts.max(0.0).min((RENEGOTIATE_DELAYS_MS.len() - 1) as f64);
    if i.fract() != 0.0 || i.is_nan() {
        return None;
    }
    Some(RENEGOTIATE_DELAYS_MS[i as usize])
}

/// `renegotiateNextStep`: there is deliberately no stop.
pub fn renegotiate_next(attempts: f64, slow: bool) -> &'static str {
    if !slow && attempts < RENEGOTIATE_DELAYS_MS.len() as f64 { "ladder" } else { "cleanup" }
}

fn ladder_text(attempts: f64, slow: bool) -> String {
    format!("{{\"attempts\":{},\"slow\":{}}}", js_num(attempts), slow)
}

fn opt_text(s: Option<String>) -> String {
    s.map_or_else(|| "null".to_string(), |t| js_str(&t))
}

/// A JSON value as `JSON.stringify` writes it (ids are strings; a number in JavaScript's form).
fn value_text(v: &Value) -> String {
    match v {
        Value::Number(n) => js_num(n.as_f64().unwrap_or(f64::NAN)),
        other => serde_json::to_string(other).unwrap_or_else(|_| "null".to_string()),
    }
}

/// JavaScript's truthiness of a list entry.
fn truthy(v: &Value) -> bool {
    crate::js::truthy(Some(v))
}

/// SameValueZero's key of a JSON value: a number by its value, anything else by its text.
fn same_key(v: &Value) -> String {
    match v {
        Value::Number(n) => format!("n{}", js_num(n.as_f64().unwrap_or(f64::NAN))),
        other => format!("v{}", serde_json::to_string(other).unwrap_or_default()),
    }
}

/// `[...new Set(xs)]` — SameValueZero over JSON values, linear as a Set is.
fn push_unique(out: &mut Vec<Value>, seen: &mut std::collections::HashSet<String>, xs: impl IntoIterator<Item = Value>) {
    for x in xs {
        if seen.insert(same_key(&x)) {
            out.push(x);
        }
    }
}

/// `presenceWatchList` over the sources' answers: the list text and the next rotation.
#[allow(clippy::too_many_arguments)]
pub fn watch_list(
    children: Vec<Value>,
    guardians: Vec<Value>,
    guardian_devices: Vec<Value>,
    outbox_targets: Vec<Value>,
    house_members: Vec<(String, Value)>,
    contacts: Vec<Value>,
    outbox_spaces: Vec<(String, Value)>,
    rotation: u64,
) -> (String, u64) {
    let mut house = JsObject::new();
    for (k, v) in house_members {
        house.set(&k, v);
    }
    let mut head = Vec::new();
    let mut seen = std::collections::HashSet::new();
    push_unique(&mut head, &mut seen, children);
    push_unique(&mut head, &mut seen, guardians);
    push_unique(&mut head, &mut seen, guardian_devices);
    push_unique(&mut head, &mut seen, outbox_targets);
    push_unique(&mut head, &mut seen, house.keys().map(|k| Value::String(k.to_string())).collect::<Vec<_>>());
    let head: Vec<Value> = head.into_iter().filter(truthy).collect();
    let in_head: std::collections::HashSet<String> = head.iter().map(same_key).collect();
    let mut uniq = Vec::new();
    push_unique(&mut uniq, &mut std::collections::HashSet::new(), contacts);
    let contacts: Vec<Value> = uniq.into_iter().filter(|id| truthy(id) && !in_head.contains(&same_key(id))).collect();

    // 2943: past the server's 200 the contact part rotates per call.
    let room = WATCH_MAX.saturating_sub(head.len());
    let mut next = rotation;
    let mut rotated: Vec<&Value> = contacts.iter().collect();
    if contacts.len() > room && !contacts.is_empty() {
        let len = contacts.len() as u64;
        let start = (rotation % len) as usize;
        // JavaScript's `(rotation + room) % len`, without the overflow a u64 has and a double has not.
        next = (rotation % len + room.max(1) as u64) % len;
        rotated = contacts[start..].iter().chain(contacts[..start].iter()).collect();
    }

    let mut spaces = house;
    for (k, v) in outbox_spaces {
        spaces.set(&k, v);
    }
    let ids: Vec<String> = head.iter().chain(rotated).map(value_text).collect();
    let members: Vec<String> = spaces.iter().map(|(k, v)| format!("{}:{}", js_str(k), value_text(v))).collect();
    (format!("{{\"watchIds\":[{}],\"watchSpaces\":{{{}}}}}", ids.join(","), members.join(",")), next)
}

/// The two ids of a real 1:1 pair room `id1:id2`, else none (JS `split(':')`, length 2).
fn pair_ids(room: &str) -> Option<(&str, &str)> {
    let mut it = room.split(':');
    let (a, b) = (it.next()?, it.next()?);
    if it.next().is_some() { None } else { Some((a, b)) }
}

/// `me` as JavaScript's truthiness reads it: absent and empty are no id.
fn own_id(me: &Option<String>) -> Option<&str> {
    me.as_deref().filter(|m| !m.is_empty())
}

/// `renegotiateMayArm` (5984aw).
pub fn renegotiate_may_arm(destroyed: bool, pending: bool, refused: bool, peers_in_room: Option<f64>, room_id: &str, me: &Option<String>) -> bool {
    if destroyed || pending || refused || peers_in_room == Some(0.0) {
        return false;
    }
    match (pair_ids(room_id), own_id(me)) {
        (Some((a, b)), Some(me)) => a == me || b == me,
        _ => false,
    }
}

/// `isPairInitiator` (5984aw): the first id of the pair room offers.
pub fn pair_initiator(room_id: &str, me: &Option<String>) -> bool {
    matches!((pair_ids(room_id), own_id(me)), (Some((a, _)), Some(me)) if a == me)
}

/// `renegotiateBuildFresh` (5984aw).
pub fn build_fresh(age_ms: Option<f64>, channel_state: Option<&str>, status: &str, pc_state: Option<&str>) -> bool {
    let fresh = matches!(age_ms, Some(a) if a < RENEGOTIATE_BUILD_FRESH_MS);
    if !fresh || matches!(channel_state, Some("closed") | Some("closing")) {
        return false;
    }
    status == "handshake" || matches!(pc_state, Some("new") | Some("connecting") | Some("connected"))
}

/// `roomCountAfter` (5984ax): the others in the room and whether the other identity is on the line.
/// `event` other than `joined`/`peerJoined` reads as `peerLeft`, as the web's last branch does.
pub fn room_count(event: &str, peers: Option<f64>, gegenseite: Option<bool>, before: Option<f64>) -> (Option<f64>, Option<bool>) {
    let less_one = |p: f64| (p - 1.0).max(0.0);
    match event {
        "joined" => {
            let n = peers.map(less_one);
            (n, if n == Some(0.0) { Some(false) } else { gegenseite })
        }
        "peerJoined" => (Some(peers.map_or_else(|| before.unwrap_or(0.0) + 1.0, less_one)), gegenseite),
        _ => {
            let n = peers.map_or_else(|| (before.unwrap_or(1.0) - 1.0).max(0.0), less_one);
            (Some(n), if n == 0.0 { Some(false) } else { None })
        }
    }
}

/// `peerPresenceOf` (5984ax).
pub fn presence(known: bool, peers_in_room: Option<f64>, other: Option<bool>) -> &'static str {
    match (known, peers_in_room, other) {
        (false, _, _) | (_, None, _) => "unknown",
        (_, Some(n), _) if n == 0.0 => "absent",
        (_, _, Some(true)) => "present",
        (_, _, Some(false)) => "own-only",
        _ => "unknown",
    }
}

/// `pcChange` (5984ax). 6491r: `disconnected` is held ([`DISCONNECT_GRACE_MS`]);
/// the platform drops the line only when it still stands disconnected (or
/// failed) once the grace is up. `failed` drops at once.
pub fn pc_change(state: &str, channel_open: bool) -> &'static str {
    match state {
        "connected" if channel_open => "connected",
        "connected" => "connectedQuiet",
        "disconnected" => "hold",
        "failed" => "drop",
        _ => "none",
    }
}

/// `channelClose` (5984ax).
pub fn channel_close(current: bool, destroyed: bool, status: &str) -> &'static str {
    if !current {
        "ignore"
    } else if !destroyed && status == "connected" {
        "rebuild"
    } else {
        "forget"
    }
}

fn list_text(xs: &[&String]) -> String {
    format!("[{}]", xs.iter().map(|r| js_str(r)).collect::<Vec<_>>().join(","))
}

fn answer(q: LineQuery) -> String {
    match q {
        LineQuery::Mux(q) => super::line_mux::answer(q),
        LineQuery::Names {} => {
            let delays: Vec<String> = RENEGOTIATE_DELAYS_MS.iter().map(|d| js_num(*d)).collect();
            format!(
                "{{\"reconnect\":{{\"baseMs\":{},\"capMs\":{},\"stableMs\":{}}},\"stagger\":{{\"stepMs\":{},\"windowMs\":{}}},\"renegotiate\":{{\"delaysMs\":[{}],\"idleRetryMs\":{},\"idleRetryMaxMs\":{},\"cleanupMs\":{},\"lateMs\":{},\"buildFreshMs\":{},\"buildHangMs\":{},\"disconnectGraceMs\":{}}},\"watchMax\":{}}}",
                js_num(RECONNECT_BASE_MS), js_num(RECONNECT_CAP_MS), js_num(RECONNECT_STABLE_MS),
                js_num(STAGGER_STEP_MS), js_num(STAGGER_WINDOW_MS),
                delays.join(","), js_num(RENEGOTIATE_IDLE_RETRY_MS), js_num(RENEGOTIATE_IDLE_RETRY_MAX_MS),
                js_num(RENEGOTIATE_CLEANUP_MS), js_num(RENEGOTIATE_LATE_MS), js_num(RENEGOTIATE_BUILD_FRESH_MS), js_num(RENEGOTIATE_BUILD_HANG_MS), js_num(DISCONNECT_GRACE_MS),
                WATCH_MAX,
            )
        }
        LineQuery::Reconnect { failures, lifetime_ms, random, base_ms, cap_ms, stable_ms } => {
            let (n, wait) = reconnect(
                failures,
                lifetime_ms.0,
                random,
                base_ms.unwrap_or(RECONNECT_BASE_MS),
                cap_ms.unwrap_or(RECONNECT_CAP_MS),
                stable_ms.unwrap_or(RECONNECT_STABLE_MS),
            );
            format!("{{\"failures\":{},\"waitMs\":{}}}", js_num(n), js_num(wait))
        }
        LineQuery::StaggerDelay { index, total } => js_num(stagger_delay(index, total)),
        LineQuery::StaggerPlan { rooms } => {
            let u = unique(&rooms);
            let steps: Vec<String> = u
                .iter()
                .enumerate()
                .map(|(i, r)| format!("{{\"room\":{},\"delayMs\":{}}}", js_str(r), js_num(stagger_delay(i as f64, u.len() as f64))))
                .collect();
            format!("[{}]", steps.join(","))
        }
        LineQuery::PreferRooms { rooms, preferred } => {
            let u = unique(&rooms);
            let pick = |want: bool| u.iter().copied().filter(|r| preferred.contains(r) == want).collect::<Vec<_>>();
            let mut out = pick(true);
            out.extend(pick(false));
            list_text(&out)
        }
        LineQuery::RenegotiateReset {} => ladder_text(0.0, false),
        LineQuery::RenegotiateDelay { attempts, slow } => renegotiate_delay(attempts, slow).map_or_else(|| "null".to_string(), js_num),
        LineQuery::RenegotiateNext { attempts, slow } => js_str(renegotiate_next(attempts, slow)),
        LineQuery::RenegotiateAfterCleanup { attempts, .. } => ladder_text(attempts, true),
        LineQuery::LateNote { late_ms } => {
            // `!(lateMs > LATE)`: NaN is never late.
            let l = late_ms.0;
            let note = if l > RENEGOTIATE_LATE_MS { format!(" late={}s (app asleep)", num_text(js_round(l / 1000.0))) } else { String::new() };
            js_str(&note)
        }
        LineQuery::PauseNote { line_open, peers_in_room } => opt_text(if !line_open {
            Some("signaling line down — its rejoin takes over".to_string())
        } else if peers_in_room == Some(0.0) {
            Some("other side left the room — its next join takes over".to_string())
        } else {
            None
        }),
        LineQuery::RoomPauseNote { room_joined, rejection } => opt_text(if room_joined {
            None
        } else {
            Some(match rejection.filter(|r| !r.is_empty()) {
                Some(r) => format!("room join refused ({r}) — its next join takes over"),
                None => "room not joined yet — its join takes over".to_string(),
            })
        }),
        LineQuery::RenegotiateGate { destroyed, pending, refused, peers_in_room, room_id, me } => {
            renegotiate_may_arm(destroyed, pending, refused, peers_in_room, &room_id, &me).to_string()
        }
        LineQuery::PairInitiator { room_id, me } => pair_initiator(&room_id, &me).to_string(),
        LineQuery::BuildFresh { age_ms, channel_state, status, pc_state } => {
            build_fresh(age_ms.map(|a| a.0), channel_state.as_deref(), &status, pc_state.as_deref()).to_string()
        }
        LineQuery::RoomCount { event, peers, gegenseite, before } => {
            // `JSON.stringify` leaves an undefined member out.
            let (n, other) = room_count(&event, peers, gegenseite, before);
            let mut parts = Vec::new();
            if let Some(n) = n {
                parts.push(format!("\"peersInRoom\":{}", js_num(n)));
            }
            if let Some(o) = other {
                parts.push(format!("\"otherSideOnLine\":{o}"));
            }
            format!("{{{}}}", parts.join(","))
        }
        LineQuery::Presence { known, peers_in_room, other_side_on_line } => js_str(presence(known, peers_in_room, other_side_on_line)),
        LineQuery::ToWaiting { event, channel_open, status } => {
            let wait = if event == "lineOpen" { !channel_open } else { status == "connecting" || status == "disconnected" };
            wait.to_string()
        }
        LineQuery::PcChange { state, channel_open } => js_str(pc_change(&state, channel_open)),
        LineQuery::ChannelClose { current, destroyed, status } => js_str(channel_close(current, destroyed, &status)),
        LineQuery::BuildHangNote { channel_state, pc_state, step } => opt_text(if channel_state.as_deref() == Some("open") {
            None
        } else {
            let at = step.filter(|s| !s.is_empty()).map(|s| format!(", at „{s}“")).unwrap_or_default();
            Some(format!("pc {}, channel {}{}", pc_state.as_deref().unwrap_or("none"), channel_state.as_deref().unwrap_or("none"), at))
        }),
        LineQuery::WatchList { children, guardians, guardian_devices, outbox_targets, house_members, contacts, outbox_spaces, rotation } => {
            let (text, next) = watch_list(children, guardians, guardian_devices, outbox_targets, house_members, contacts, outbox_spaces, rotation);
            format!("{{\"ret\":{},\"rotation\":{}}}", js_str(&text), next)
        }
    }
}
