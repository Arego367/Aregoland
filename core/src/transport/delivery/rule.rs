//! The decisions of the delivery door, as pure functions of a kind's row
//! (`kind.rule()`, generated from `DELIVERY_RULES`, card 0.57).
//!
//! TS counterpart: the exported functions of `src/app/lib/delivery-pipeline.ts`
//! (`clearedByFor`, `receiptIdToward`, `waitsForReceipt`, `travellingKind`,
//! `triesUntilFor`, `heldTriesUntil`, `tryingEndedFor`, `quietAfterFor`,
//! `tryingEnded`, `longestDeadlineMs`, `missingTriesUntil`, `knownKind`,
//! `deliveryTargetsFor`, `deliveryWakeFor`, `deliveryWakeChannels`) and the
//! `haveKeyFor` of `delivery-ask.ts`. `vectors/delivery-rules.json` records
//! what the web answers for every row; `tests/transport_delivery_rules.rs`
//! holds the core to every one of those answers.
//!
//! The row's texts become enums here ([`Row::of`]); `core/build.rs` refuses a
//! value this file does not know, so the `match`es below are complete.

use crate::doors::DeliveryKind;
use crate::transport::Millis;

/// Column 1 — how the caller's anchors become target devices.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TargetHow {
    AnchorFanout,
    AnchorOnly,
    PersonDevices,
    ServerRelay,
}

/// What clears one target's queue entry (`ClearRule`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ClearRule {
    /// The other side's receipt — the only real proof.
    Ack,
    /// The own send success („sent = gone"): no proof at all.
    OwnSendOk,
}

impl ClearRule {
    pub fn as_str(self) -> &'static str {
        match self {
            ClearRule::Ack => "ack",
            ClearRule::OwnSendOk => "own-send-ok",
        }
    }
}

/// The durability column's `clearedBy`, before the per-target half is resolved.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ClearedBy {
    Fixed(ClearRule),
    /// `ack` towards a target that acknowledges this kind, `own-send-ok` otherwise (1758h).
    AckIfAcknowledged,
}

/// When the sending is booked in the pair room's send history.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SendHistory {
    None,
    OnSend,
    Upfront,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Resend {
    Flush,
    FlushDelta,
    None,
}

/// Column 3 — durability at the sender.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Durability {
    /// Parked for EVERY target before the first one gets anything.
    BeforeSend { cleared_by: ClearedBy, send_history: SendHistory, resend: Resend },
    /// Nothing waits.
    None,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Audience {
    Unreached,
    All,
}

/// Column 2 — what wakes a target.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Wake {
    Wakeup { kind: &'static str, on_revoke: Option<&'static str>, audience: Audience, cap_per_send: Option<u32>, once_per_order_ms: Option<i64> },
    CallPush { audience: Audience },
    CallPushWakeup { kind: &'static str, audience: Audience },
    None,
}

/// How one target is woken — `WakeInstruction`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WakeInstruction {
    Wakeup(&'static str),
    CallPush,
    CallPushWakeup(&'static str),
}

/// The two channels that really exist (`deliveryWakeChannels`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct WakeChannels {
    pub call_push: bool,
    pub wakeup: Option<&'static str>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AbsenceHold {
    WhileAbsent,
    Never,
}

/// Column 7 — when the trying ends.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Expiry {
    Deadline { after_ms: Millis, quiet_after: Option<u32>, absence: AbsenceHold },
    NothingWaits,
    Event { by: &'static str },
}

/// Column 6 — does the queue ask before it resends, and under which receipt.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Ask {
    BeforeResend(HaveKey),
    Never,
}

/// The receipt an ask stands for: `msg` (the msgId of `msg_ack`) or `pkt` (the door's `_ob`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HaveKey {
    Msg,
    Pkt,
}

impl HaveKey {
    pub fn as_str(self) -> &'static str {
        match self {
            HaveKey::Msg => "msg",
            HaveKey::Pkt => "pkt",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MirrorTiming {
    Live,
    NextExchange,
    FullStateOnly,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MirrorPayload {
    Full,
    LiveBytesOnly,
}

/// Column 4 — what my own devices get.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Mirror {
    Pot { pots: &'static [&'static str], timing: MirrorTiming, payload: MirrorPayload },
    None,
}

/// Column 5 — when nobody is there.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Offline {
    QueueAndWake,
    WakeOnly,
    Drop,
    RelayDrops,
}

/// Column 8 — does the sender stop once ONE device filed it?
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Spread {
    AtFirstFiled,
    Never,
}

/// A kind's full row, typed.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Row {
    pub targets: TargetHow,
    pub durability: Durability,
    pub wake: Wake,
    pub ask: Ask,
    pub expiry: Expiry,
    pub mirror: Mirror,
    pub offline: Offline,
    pub spread: Spread,
}

fn audience(v: Option<&str>) -> Audience {
    match v {
        Some("all") => Audience::All,
        _ => Audience::Unreached,
    }
}

fn count(v: Option<i64>) -> Option<u32> {
    v.and_then(|n| u32::try_from(n).ok())
}

impl Row {
    /// The typed row of a kind. `core/build.rs` admits only the values matched here.
    pub fn of(kind: DeliveryKind) -> Row {
        let r = kind.rule();
        let targets = match r.targets {
            "anchor-fanout" => TargetHow::AnchorFanout,
            "anchor-only" => TargetHow::AnchorOnly,
            "person-devices" => TargetHow::PersonDevices,
            _ => TargetHow::ServerRelay,
        };
        let durability = match r.park_at {
            Some("before-send") => Durability::BeforeSend {
                cleared_by: match r.cleared_by {
                    Some("ack-if-acknowledged") => ClearedBy::AckIfAcknowledged,
                    Some("own-send-ok") => ClearedBy::Fixed(ClearRule::OwnSendOk),
                    _ => ClearedBy::Fixed(ClearRule::Ack),
                },
                send_history: match r.send_history {
                    Some("on-send") => SendHistory::OnSend,
                    Some("upfront") => SendHistory::Upfront,
                    _ => SendHistory::None,
                },
                resend: match r.resend {
                    Some("flush+delta") => Resend::FlushDelta,
                    Some("none") => Resend::None,
                    _ => Resend::Flush,
                },
            },
            _ => Durability::None,
        };
        let wake = match r.wake_via {
            Some("wakeup") => Wake::Wakeup {
                kind: r.wake_kind.unwrap_or(""),
                on_revoke: r.wake_on_revoke,
                audience: audience(r.wake_audience),
                cap_per_send: count(r.wake_cap_per_send),
                once_per_order_ms: r.wake_once_per_order_ms,
            },
            Some("call-push") => Wake::CallPush { audience: audience(r.wake_audience) },
            Some("call-push+wakeup") => Wake::CallPushWakeup { kind: r.wake_kind.unwrap_or(""), audience: audience(r.wake_audience) },
            _ => Wake::None,
        };
        let ask = match (r.asks, r.ask_by) {
            ("before-resend", Some("message-ack")) => Ask::BeforeResend(HaveKey::Msg),
            ("before-resend", _) => Ask::BeforeResend(HaveKey::Pkt),
            _ => Ask::Never,
        };
        let expiry = match r.expiry_ends {
            "deadline" => Expiry::Deadline {
                after_ms: r.expiry_after_ms.unwrap_or(0),
                quiet_after: count(r.quiet_after),
                absence: if r.absence_holds == Some("while-absent") { AbsenceHold::WhileAbsent } else { AbsenceHold::Never },
            },
            "event" => Expiry::Event { by: r.expiry_by.unwrap_or("") },
            _ => Expiry::NothingWaits,
        };
        let mirror = match r.mirror_via {
            "pot" => Mirror::Pot {
                pots: r.mirror_pots,
                timing: match r.mirror_timing {
                    Some("next-exchange") => MirrorTiming::NextExchange,
                    Some("full-state-only") => MirrorTiming::FullStateOnly,
                    _ => MirrorTiming::Live,
                },
                payload: if r.mirror_payload == Some("live-bytes-only") { MirrorPayload::LiveBytesOnly } else { MirrorPayload::Full },
            },
            _ => Mirror::None,
        };
        let offline = match r.offline {
            "queue-and-wake" => Offline::QueueAndWake,
            "wake-only" => Offline::WakeOnly,
            "drop" => Offline::Drop,
            _ => Offline::RelayDrops,
        };
        let spread = if r.spread_stops == Some("at-first-filed") { Spread::AtFirstFiled } else { Spread::Never };
        Row { targets, durability, wake, ask, expiry, mirror, offline, spread }
    }
}

/// `knownKind`: a stored kind text becomes a kind only when this build has its row.
pub fn known_kind(name: Option<&str>) -> Option<DeliveryKind> {
    name.and_then(DeliveryKind::from_wire)
}

/// `clearedByFor`: what clears this kind's entry for ONE target; `None` when the kind does not wait.
pub fn cleared_by_for(kind: DeliveryKind, acknowledges: bool) -> Option<ClearRule> {
    match Row::of(kind).durability {
        Durability::None => None,
        Durability::BeforeSend { cleared_by: ClearedBy::AckIfAcknowledged, .. } => {
            Some(if acknowledges { ClearRule::Ack } else { ClearRule::OwnSendOk })
        }
        Durability::BeforeSend { cleared_by: ClearedBy::Fixed(r), .. } => Some(r),
    }
}

/// `receiptIdToward`: the receipt id a parked entry may go out with towards
/// this peer — `None` means „clear it when the channel took the bytes".
pub fn receipt_id_toward(kind: DeliveryKind, ack_id: Option<&str>, acknowledges: bool) -> Option<String> {
    let id = ack_id.filter(|s| !s.is_empty())?;
    (cleared_by_for(kind, acknowledges) == Some(ClearRule::Ack)).then(|| id.to_string())
}

/// `waitsForReceipt`: can a receipt clear this kind's entry for ANY target?
pub fn waits_for_receipt(kind: DeliveryKind) -> bool {
    cleared_by_for(kind, true) == Some(ClearRule::Ack)
}

/// `travellingKind`: the row of a stored kind when its entry may travel to a
/// sister device (it waits for a receipt from this target), else `None`.
pub fn travelling_kind(name: Option<&str>, acknowledges: bool) -> Option<DeliveryKind> {
    let k = known_kind(name)?;
    (cleared_by_for(k, acknowledges) == Some(ClearRule::Ack)).then_some(k)
}

/// `triesUntilFor`: until when an entry parked NOW is tried; `None` when the kind does not wait.
pub fn tries_until_for(kind: DeliveryKind, from: Millis) -> Option<Millis> {
    match Row::of(kind).expiry {
        Expiry::Deadline { after_ms, .. } => Some(from + after_ms),
        _ => None,
    }
}

/// `quietAfterFor`: after how many acknowledged-less runs the trying ends.
pub fn quiet_after_for(kind: DeliveryKind) -> Option<u32> {
    match Row::of(kind).expiry {
        Expiry::Deadline { quiet_after, .. } => quiet_after,
        _ => None,
    }
}

/// A stored deadline: a JSON number, which may be anything JSON can carry.
fn finite(t: Option<f64>) -> Option<f64> {
    t.filter(|t| t.is_finite())
}

/// `tryingEnded`: no deadline yet (stock entry) is NOT ended.
pub fn trying_ended(tries_until: Option<f64>, now: Millis) -> bool {
    matches!(finite(tries_until), Some(t) if now as f64 >= t)
}

/// `heldTriesUntil`: the deadline an entry really has — its stamp, held by the
/// recipient's absence where its row says so. `absence_hold(target, until)` is
/// `absenceHoldUntil(absencesOfPerson(target), until)`: the absences are the
/// contact store's, not this module's.
pub fn held_tries_until(
    kind: Option<DeliveryKind>,
    target: &str,
    tries_until: Option<f64>,
    attempts: u64,
    absence_hold: &dyn Fn(&str, f64) -> Option<f64>,
) -> Option<f64> {
    let (Some(kind), Some(t)) = (kind, finite(tries_until)) else { return tries_until };
    if target.is_empty() {
        return tries_until;
    }
    let Expiry::Deadline { quiet_after, absence, .. } = Row::of(kind).expiry else { return tries_until };
    if absence != AbsenceHold::WhileAbsent {
        return tries_until;
    }
    if matches!(quiet_after, Some(cap) if attempts >= cap as u64) {
        return tries_until;
    }
    Some(absence_hold(target, t).unwrap_or(t))
}

/// `tryingEndedFor`: [`trying_ended`] on the held deadline.
pub fn trying_ended_for(
    kind: Option<DeliveryKind>,
    target: &str,
    tries_until: Option<f64>,
    attempts: u64,
    now: Millis,
    absence_hold: &dyn Fn(&str, f64) -> Option<f64>,
) -> bool {
    trying_ended(held_tries_until(kind, target, tries_until, attempts, absence_hold), now)
}

/// No absence anywhere — for callers and tests that carry none.
pub fn no_absence(_: &str, _: f64) -> Option<f64> {
    None
}

/// `longestDeadlineMs`: the longest deadline of the rows over a pair line —
/// 4351a: a `server-relay` row never stands in a pair room's send history.
pub fn longest_deadline_ms() -> Millis {
    DeliveryKind::ALL
        .iter()
        .map(|k| Row::of(*k))
        .filter(|r| r.targets != TargetHow::ServerRelay)
        .filter_map(|r| match r.expiry {
            Expiry::Deadline { after_ms, .. } => Some(after_ms),
            _ => None,
        })
        .max()
        .unwrap_or(0)
}

/// `missingTriesUntil`: the deadline of a stock entry that carries none — `None`
/// when one is there or the kind does not wait.
pub fn missing_tries_until(kind: DeliveryKind, tries_until: Option<f64>, now: Millis) -> Option<Millis> {
    if finite(tries_until).is_some() {
        return None;
    }
    tries_until_for(kind, now)
}

/// `deliveryWakeFor`: how an unreached target of this kind is woken, or not at all.
pub fn wake_for(kind: DeliveryKind, revoke: bool) -> Option<WakeInstruction> {
    match Row::of(kind).wake {
        Wake::Wakeup { kind, on_revoke, .. } => {
            let which = if revoke { on_revoke } else { Some(kind) };
            which.map(WakeInstruction::Wakeup)
        }
        Wake::CallPush { .. } => Some(WakeInstruction::CallPush),
        Wake::CallPushWakeup { kind, .. } => Some(WakeInstruction::CallPushWakeup(kind)),
        Wake::None => None,
    }
}

/// `deliveryWakeChannels`.
pub fn wake_channels(kind: DeliveryKind, revoke: bool) -> WakeChannels {
    match wake_for(kind, revoke) {
        None => WakeChannels { call_push: false, wakeup: None },
        Some(WakeInstruction::Wakeup(k)) => WakeChannels { call_push: false, wakeup: Some(k) },
        Some(WakeInstruction::CallPush) => WakeChannels { call_push: true, wakeup: None },
        Some(WakeInstruction::CallPushWakeup(k)) => WakeChannels { call_push: true, wakeup: Some(k) },
    }
}

/// `haveKeyFor` (`delivery-ask.ts`): under which receipt a waiting entry of
/// this kind is asked about before a resend — `None`: it goes without asking.
pub fn have_key_for(kind: DeliveryKind) -> Option<HaveKey> {
    match Row::of(kind).ask {
        Ask::BeforeResend(k) => Some(k),
        Ask::Never => None,
    }
}

/// `ASK_MAX_ITEMS` (`contact-delivery.ts`): at most this many ids per ask.
pub const ASK_MAX_ITEMS: usize = 200;

/// One waiting entry as a queue reports it for the ask (`AskCandidate`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AskCandidate {
    /// The stored kind text; `None` or an unknown kind is never asked about.
    pub kind: Option<String>,
    pub id: String,
}

/// `collectAskItems` without its sources: every candidate whose row asks, not
/// asked about recently, each id once, at most [`ASK_MAX_ITEMS`].
pub fn collect_ask_items(candidates: &[AskCandidate], asked_recently: &dyn Fn(&str) -> bool) -> Vec<(HaveKey, String)> {
    let mut out = Vec::new();
    let mut seen = std::collections::BTreeSet::new();
    for c in candidates {
        let Some(kind) = known_kind(c.kind.as_deref()) else { continue };
        if c.id.is_empty() {
            continue;
        }
        let Some(k) = have_key_for(kind) else { continue };
        if seen.contains(&c.id) || asked_recently(&c.id) {
            continue;
        }
        seen.insert(c.id.clone());
        out.push((k, c.id.clone()));
        if out.len() >= ASK_MAX_ITEMS {
            break;
        }
    }
    out
}

// ── column 1: who gets it ─────────────────────────────────────────────────────

/// One target device and the pair room there (`DeliveryTargetInfo`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TargetInfo {
    pub device_id: String,
    pub room_id: String,
    pub is_main: bool,
    pub is_anchor: bool,
}

/// What the caller says about ITS sending (`DeliveryRequest`, the parts the targets read).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DeliveryRequest {
    pub from_device_id: String,
    pub anchors: Vec<String>,
}

/// The pair room `sort([a, b]).join(":")` (`deriveRoomId`; JS sorts by UTF-16 units).
pub fn pair_room(a: &str, b: &str) -> String {
    let (x, y) = if a.encode_utf16().lt(b.encode_utf16()) { (a, b) } else { (b, a) };
    format!("{x}:{y}")
}

/// The proven-only recipient index (`DeliveryIndex` of `delivery-targets.ts`,
/// and `resolveCallTargets` of `call-targets.ts`) — the contact book's, which
/// the core asks and never builds here.
pub trait DeliveryIndex {
    /// Every device this person may be sent to; the given id is always among them.
    fn devices_of(&self, device_id: &str) -> Vec<String>;
    /// Do both ids provably belong to one account?
    fn same_account(&self, a: &str, b: &str) -> bool;
    fn is_main(&self, device_id: &str) -> bool;
    /// `resolveCallTargets(from, anchor)`: `(device, isMain, isKnown)` in its order.
    fn call_targets(&self, from: &str, anchor: &str) -> Vec<(String, bool, bool)>;
}

/// An index that knows nobody beyond the anchors (each anchor is its own person).
pub struct NoIndex;

impl DeliveryIndex for NoIndex {
    fn devices_of(&self, device_id: &str) -> Vec<String> {
        if device_id.is_empty() { vec![] } else { vec![device_id.to_string()] }
    }
    fn same_account(&self, a: &str, b: &str) -> bool {
        !a.is_empty() && a == b
    }
    fn is_main(&self, _: &str) -> bool {
        false
    }
    fn call_targets(&self, _: &str, anchor: &str) -> Vec<(String, bool, bool)> {
        vec![(anchor.to_string(), false, true)]
    }
}

/// `deliveryTargetsFor`: the target set of a kind, without sending.
pub fn targets_for(kind: DeliveryKind, req: &DeliveryRequest, index: &dyn DeliveryIndex) -> Vec<TargetInfo> {
    let mut out: Vec<TargetInfo> = Vec::new();
    let add = |device: &str, is_main: bool, is_anchor: bool, out: &mut Vec<TargetInfo>| {
        if device.is_empty() || device == req.from_device_id || out.iter().any(|t| t.device_id == device) {
            return;
        }
        out.push(TargetInfo { device_id: device.to_string(), room_id: pair_room(&req.from_device_id, device), is_main, is_anchor });
    };
    match Row::of(kind).targets {
        TargetHow::AnchorFanout => {
            for anchor in &req.anchors {
                for (d, main, known) in index.call_targets(&req.from_device_id, anchor) {
                    add(&d, main, known, &mut out);
                }
            }
        }
        TargetHow::AnchorOnly => {
            for anchor in &req.anchors {
                add(anchor, false, true, &mut out);
            }
        }
        TargetHow::PersonDevices => {
            for anchor in &req.anchors {
                for d in index.devices_of(anchor) {
                    let main = index.is_main(&d);
                    let is_anchor = &d == anchor;
                    add(&d, main, is_anchor, &mut out);
                }
            }
        }
        TargetHow::ServerRelay => {}
    }
    out
}

/// The targets of a kind whose answer needs no contact book (`anchor-only`,
/// `server-relay`) — `None` for the two forms that ask the index.
pub fn stateless_targets_for(kind: DeliveryKind, req: &DeliveryRequest) -> Option<Vec<TargetInfo>> {
    match Row::of(kind).targets {
        TargetHow::AnchorOnly | TargetHow::ServerRelay => Some(targets_for(kind, req, &NoIndex)),
        _ => None,
    }
}

// ── the rows in the web's shape (4454e) ─────────────────────────────────────

fn audience_name(a: Audience) -> &'static str {
    match a {
        Audience::All => "all",
        Audience::Unreached => "unreached",
    }
}

/// The typed row in the web's shape, without the `why` sentences (4454e:
/// the rows the web's `DELIVERY_RULES` are made of — `delivery_rules.rs`).
pub fn row_json(kind: DeliveryKind) -> serde_json::Value {
    let r = Row::of(kind);
    let targets = serde_json::json!({ "how": match r.targets {
        TargetHow::AnchorFanout => "anchor-fanout",
        TargetHow::AnchorOnly => "anchor-only",
        TargetHow::PersonDevices => "person-devices",
        TargetHow::ServerRelay => "server-relay",
    }});
    let durability = match r.durability {
        Durability::None => serde_json::json!({ "parkAt": "none" }),
        Durability::BeforeSend { cleared_by, send_history, resend } => serde_json::json!({
            "parkAt": "before-send",
            "clearedBy": match cleared_by { ClearedBy::AckIfAcknowledged => "ack-if-acknowledged", ClearedBy::Fixed(c) => c.as_str() },
            "sendHistory": match send_history { SendHistory::None => serde_json::json!(false), SendHistory::OnSend => serde_json::json!("on-send"), SendHistory::Upfront => serde_json::json!("upfront") },
            "resend": match resend { Resend::Flush => "flush", Resend::FlushDelta => "flush+delta", Resend::None => "none" },
        }),
    };
    let wake = match r.wake {
        Wake::None => serde_json::json!({ "via": "none" }),
        Wake::Wakeup { kind, on_revoke, audience: a, cap_per_send, once_per_order_ms } => {
            let mut w = serde_json::json!({ "via": "wakeup", "kind": kind, "onRevoke": on_revoke, "audience": audience_name(a), "capPerSend": cap_per_send });
            // The web's row names the once-per-order wake only where it has one.
            if let Some(ms) = once_per_order_ms {
                w["oncePerOrderMs"] = serde_json::json!(ms);
            }
            w
        }
        Wake::CallPush { audience: a } => serde_json::json!({ "via": "call-push", "audience": audience_name(a) }),
        Wake::CallPushWakeup { kind, audience: a } => serde_json::json!({ "via": "call-push+wakeup", "kind": kind, "audience": audience_name(a) }),
    };
    let ask = match r.ask {
        Ask::Never => serde_json::json!({ "asks": "never" }),
        Ask::BeforeResend(HaveKey::Msg) => serde_json::json!({ "asks": "before-resend", "by": "message-ack" }),
        Ask::BeforeResend(HaveKey::Pkt) => serde_json::json!({ "asks": "before-resend", "by": "door-ack" }),
    };
    let expiry = match r.expiry {
        Expiry::Deadline { after_ms, quiet_after, absence } => serde_json::json!({
            "ends": "deadline", "afterMs": after_ms, "quietAfter": quiet_after,
            "absence": { "holds": if absence == AbsenceHold::WhileAbsent { "while-absent" } else { "never" } },
        }),
        Expiry::NothingWaits => serde_json::json!({ "ends": "nothing-waits" }),
        Expiry::Event { by } => serde_json::json!({ "ends": "event", "by": by }),
    };
    let mirror = match r.mirror {
        Mirror::None => serde_json::json!({ "via": "none" }),
        Mirror::Pot { pots, timing, payload } => serde_json::json!({
            "via": "pot", "pots": pots,
            "timing": match timing { MirrorTiming::Live => "live", MirrorTiming::NextExchange => "next-exchange", MirrorTiming::FullStateOnly => "full-state-only" },
            "payload": match payload { MirrorPayload::Full => "full", MirrorPayload::LiveBytesOnly => "live-bytes-only" },
        }),
    };
    let offline = serde_json::json!({ "then": match r.offline {
        Offline::QueueAndWake => "queue-and-wake",
        Offline::WakeOnly => "wake-only",
        Offline::Drop => "drop",
        Offline::RelayDrops => "relay-drops",
    }});
    let spread = serde_json::json!({ "stops": if r.spread == Spread::AtFirstFiled { "at-first-filed" } else { "never" } });
    serde_json::json!({ "targets": targets, "durability": durability, "wake": wake, "ask": ask, "expiry": expiry, "mirror": mirror, "offline": offline, "spread": spread })
}

