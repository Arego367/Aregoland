//! What a child device holds for its guardians and how it seals it (card
//! 2.5.8; 3642o guardian side part 2b, 3900r), moved into the core from
//! `src/app/lib/guardian-relay-outbox.ts` (the held packages
//! `aregoland_pending_guardian_relays` — read with every entry given a relay
//! id, one per key with a newer state replacing the older, sealed for every
//! known guardian device or held as a stub, a package too big or a stranger's
//! beyond the reserve refused, all dropped when the guardianship ends; the
//! key of each kind; the questions the child's screens ask) and
//! `src/app/lib/guardian-relay-crypto.ts` (what fits, the padding, opening
//! on `formats::guardian`).
//!
//! **Start module** (card 0.134.5), beside the other guardian parts: the
//! child's requests are held from the first screen.
//!
//! Part 2b-2 (3900v) adds the guardian's signed receipt: the two strings it
//! signs (the receipt and its own account-size section), the child's check
//! of a receipt on the core's verifier with the account size booked first,
//! the re-delivery mark, and whether an entry is done or held — the account
//! sizes `aregoland_guardian_account_sizes` with this run's memory, the
//! complete rosters, the devices an entry is measured against.
//!
//! What stays on the web: drawing a fresh relay id (in the old order of the
//! random draws), sealing (card 10's, with the certified seal key), signing
//! the receipt and the own account size, reading the guardian list, its devices
//! and keys (the choice among them is the core's, 4456ap), the shelf's limit, the facts of other stores the gone rule reads,
//! the diagnosis words. Part 2b-3 (3900z) adds the driver's memory and decisions —
//! the guardians online, the receipts awaited, the sign-ons served and their
//! gap, the flush's plan per entry, whom to wake and for what, the end of a
//! guardianship, the pull frames; the web keeps the timers, the line, the
//! sealing and the wake push. 4456ao adds the rules the web still kept: what
//! travels to the own devices and the pot's id and stamp, whether an entry's
//! object is gone (per kind, over facts the web reads), whether a set of
//! envelopes goes out, the wake tier and a wake's answer, the receipt's
//! strings and frame, the live profile edit's FSK 12 gate. 4456ap: the one
//! answer to which devices are this child's guardian devices (q `devices`),
//! for the state, the reports, the house scope and the pulls; 4456bc: the
//! proof rule per purpose is the core's too, and the reports take only proven
//! devices (CEO 4456bb).

use std::collections::{HashMap, HashSet};

use serde_json::{json, Value};

use crate::crypto::{self, P256Secret};
use crate::doors::keys;
use crate::formats::account::{public_from_jwk, verify_any_identity_signature};
use crate::formats::guardian;
use crate::js::js_string;
use crate::jsv::jv::{lossy, num_value, Jv};
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

/// The plaintext of every envelope (`PADDED_LEN`).
pub const PADDED_LEN: usize = guardian::PADDED_LEN;
/// What the outbox adds to a payload before it is sealed (`OUTBOX_FIELDS_RESERVE`).
const OUTBOX_FIELDS_RESERVE: usize = ",\"child_id\":\"\",\"relay_id\":\"\"".len() + 64 + 24;
/// Kept free on the shelf for the child's own packages (`RESERVE_CHARS`).
const RESERVE_CHARS: f64 = 32.0 * 1024.0;

/// The receipt's type and the separator of its signed strings (`GUARDIAN_RELAY_ACK_TYPE`).
pub const ACK_TYPE: &str = "guardian_relay_ack";

/// This run's account sizes (TS `announcedSizes`): they carry while the key store is full.
#[derive(Debug, Default)]
pub struct Relay {
    sizes: HashMap<String, f64>,
    /// 3900z, the driver's memory — all of it gone with the run, as before.
    /// TS `onlineNow`: the guardian devices the last presence answer named (a snapshot).
    online: Vec<String>,
    /// TS `awaitingAck`: per state, the devices it was sent to and when.
    awaiting: Vec<(String, Vec<(String, f64)>)>,
    /// TS `seenPullIds`: the sign-ons already served (the newest `PULL_ID_MEMORY`).
    seen_pulls: Vec<String>,
    /// TS `lastGuardianBackRun` and whether a trailing run is armed.
    last_back: f64,
    back_pending: bool,
    /// The test seams' values (`setGuardianBackGapForTests`, `setGuardianRelayAckWaitForTests`).
    back_gap: Option<f64>,
    ack_wait: Option<f64>,
}

/// `ACK_WAIT_MS`: how long a sent state waits for its receipt before the device is woken.
pub const ACK_WAIT_MS: f64 = 12_000.0;
/// `PULL_ID_MEMORY`.
const PULL_ID_MEMORY: usize = 20;
/// `GUARDIAN_BACK_MIN_GAP_MS`: one run per gap however many sign-ons arrive.
const GUARDIAN_BACK_MIN_GAP_MS: f64 = 2_000.0;

impl Relay {
    fn waiting_for(&self, relay: &str) -> Option<&Vec<(String, f64)>> {
        self.awaiting.iter().find(|(r, _)| r == relay).map(|(_, m)| m)
    }
    fn drop_waiting(&mut self, relay: &str) {
        self.awaiting.retain(|(r, _)| r != relay);
    }
}

/// One guardian with the devices this child knows of him (`getContactDevices`).
#[derive(Debug, Clone)]
pub struct Roster {
    pub id: String,
    pub devices: Vec<String>,
}

#[derive(Debug, Clone)]
pub enum Query {
    /// The receipt wait before any test shortened it, and the most JSON bytes
    /// one envelope carries (4456bs: the web's copies are gone).
    Defaults,
    Missing,
    Items,
    Key { payload: Value },
    Fits { json: Option<String> },
    Pad { json: String },
    /// 4477cr — the native apps' `sealForRecipients`: [`Query::Pad`] once, then
    /// the PWCv1 seal (`formats::cross_owner::seal`, a fresh ephemeral key and IV
    /// each) per recipient `{deviceId, jwk}` (the jwk the certified seal key
    /// card 2 `sealKeys` `sealing` chose, or null). `{sealed: [base64], failed:
    /// [deviceId]}` in recipient order — a recipient without a usable key is
    /// named, never skipped (3642af). The web keeps its WebCrypto seal.
    Seal { json: String, recipients: Value },
    Current { payload: Value },
    Waiting { relay_id: String },
    /// TS `guardianRelayAckSignedData`.
    AckData { guardian: String, child: String, relay_id: String },
    /// TS `guardianRelayAccountSizeSignedData`.
    SizeData { guardian: String, child: String, relay_id: String, size: f64 },
    /// TS `recipientsOf` of a held entry: `{deviceIds, complete}`.
    Recipients { relay_id: String, live: Vec<String>, current: Vec<String>, guardians: Vec<Roster> },
    /// 3900z — the flush's plan for one held entry, as the loop read it (JSON text): its
    /// devices, the missing and the reachable ones, against the run memory as it is now.
    Plan { item: String, any_back: bool, live: Vec<String>, current: Vec<String>, guardians: Vec<Roster> },
    /// TS `unwokenRelayIds`.
    Unwoken { device: String },
    /// The two pull frames a child sends to each guardian device.
    PullFrames { child: String },
    /// TS `pullFromProvenGuardianDevices`' targets.
    ProvenTargets { child: String, is_child: bool, guardians: Vec<String>, detail: Value },
    /// The payload `sendChildProfileEditLive` seals (JSON text) and whether it fits;
    /// 4456ao: `null` from FSK 12 — the child decides alone, nothing goes.
    ProfileEdit { child: String, nickname: String, fsk: Option<f64> },
    /// The receipt wait in ms.
    AckWait,
    /// 4456ao — the rules the web kept. The travelling copies of what waits (TS
    /// `travellingItems`, text): never whom it could not be sealed for.
    Travelling,
    /// The pot's id of an entry (its relay id, `""` for none).
    PotId { item: Value },
    /// The pot's stamp of an entry (its build time as ISO, `""` for none, `null` past the ISO range).
    PotStamp { item: Value },
    /// TS `relayObjectGone`: `{gone}`, or `{ask, id}` — the facts of other stores it needs first.
    Gone { payload: Value, facts: Option<Value> },
    /// Whether a set of envelopes goes out (all or nothing) — `{frame, failed}`.
    Set { sealed: Vec<String>, live: f64, entry_sealed: bool, failed: f64 },
    /// Whether a flush has anything it could send: a live device, or a sealed entry.
    Flushes { live: f64 },
    /// 873s: only the wake tier wakes.
    Wakes { tier: String },
    /// What a wake's answer means: `woken`, `again` (the one catch-up), `none`.
    WakeOutcome { result: String, catch_up: bool },
    /// The receipt's strings to sign (`null` = no receipt): `{data, sizeData}`.
    AckPlan { device: String, child: String, relay_id: String, size: f64 },
    /// 4456ap — THE one answer to „which devices are this child's guardian
    /// devices" (the four copies before differed). `guardians` as the web read
    /// them: each anchored guardian with his direct key, every listed device and
    /// the attested ones, with their keys. `attested`: only devices whose list is
    /// proven in this session count (the state, the house scope) — else every
    /// listed device (the reports, the pulls, the end of a guardianship). `keys`:
    /// the devices with a key that certifies itself for their id, `{deviceId, jwk}`
    /// — else the ids, key or not; `purpose` (4456bc) names these three for the
    /// web: `state`, `reports`, `scope`, `pulls`. `holdBack` (the reports, 3642af): a device
    /// whose key does not certify itself stays in, with `jwk: null` — nothing is
    /// sealed for it, so the entry holds back and names it instead of skipping it.
    Devices { guardians: String, attested: bool, keys: bool, hold_back: bool },
    /// The receipt as it travels (text).
    AckFrame { device: String, child: String, relay_id: String, size: f64, signature: String, size_signature: Option<String> },
}

#[derive(Debug, Clone)]
pub enum Action {
    Migrate { ids: Vec<String> },
    Queue { payload: Jv, relay_id: String, sealed: Option<Vec<String>>, sealed_for: Option<Vec<String>>, unsealed_for: Option<Vec<String>>, shelf_max: f64 },
    Drop,
    Open { jwk: Jv, device_id: String, sealed: Value },
    /// TS `handleGuardianRelayAck` up to the re-delivery mark.
    Ack { message: Value, child: String, recipients: Vec<(String, Value)>, guardians: Vec<Roster> },
    /// What follows a booked receipt: done, held, or still waiting.
    Settle { relay_id: String, live: Vec<String>, current: Vec<String>, guardians: Vec<Roster> },
    /// TS `noteGuardianPresence`.
    Presence { online: Vec<String>, reconnected: bool },
    /// TS `noteGuardianReturned`: `{run}` now, `{timer}` ms for the trailing run, or nothing.
    Returned { message: Value, child: String },
    /// The trailing run's timer fired.
    BackFire,
    /// TS `pruneGoneRelays`: the entries at these places lost their object (the web asks).
    PruneGone { at: Vec<usize>, count: usize },
    /// TS `pruneEndedGuardianship`.
    PruneEnded { current: Vec<String>, guardians_any: bool },
    /// TS `awaitAck`: the state went to these devices now.
    Sent { relay_id: String, devices: Vec<String> },
    /// The flush's wake set of one entry: missing, not awaited, not online.
    ItemWake { relay_id: String, missing: Vec<String> },
    /// TS `awaitAck`'s timer: the devices whose wait ran out, to be woken.
    AckExpired { relay_id: String, devices: Vec<String>, sent_at: f64 },
    /// TS `markWoken`.
    MarkWoken { relay_ids: Vec<String>, device: String },
    /// TS `noteUnsealed`.
    Unsealed { relay_id: String, failed: Vec<String> },
    /// A receipt was booked and placed: its device waits no more.
    AckDone { relay_id: String, device: String },
    /// 4351a: an entry a sister device of the child holds (pot `guardian_relay_pending`).
    /// The same state (relay id) merges its receipts and wakes; another state of the same
    /// thing (key) is taken only when it is newer. Answers `{taken, stored?, text?}`.
    Adopt { entry: Jv, shelf_max: f64 },
    /// 4351a: a sister device ended this state (done, withdrawn, guardianship over).
    Forget { relay_id: String },
    /// TS `resetGuardianRelayOnlineState`.
    Reset,
    /// The test seams.
    SetBackGap { ms: f64 },
    SetAckWait { ms: f64 },
}

/// TS `padPlaintext`: u32be length, the bytes, zeros to 2048.
fn padded(json: &str) -> Result<Vec<u8>, CoreError> {
    let body = json.as_bytes();
    if body.len() > guardian::PAYLOAD_LIMIT {
        return Err(CoreError::Format("Error: guardian_relay_payload_too_large".into()));
    }
    let mut out = vec![0u8; PADDED_LEN];
    out[..4].copy_from_slice(&(body.len() as u32).to_be_bytes());
    out[4..4 + body.len()].copy_from_slice(body);
    Ok(out)
}

fn rosters(m: &mut Members) -> Result<Vec<Roster>, String> {
    m.list("guardians")?
        .into_iter()
        .map(|g| {
            let mut r = Members::object(g, "guardian relay roster")?;
            let out = Roster { id: r.string("id")?, devices: r.strings("devices")? };
            r.done()?;
            Ok(out)
        })
        .collect()
}

impl Query {
    pub fn from_value(v: Value) -> Result<Query, String> {
        let (q, mut m) = Members::tagged(v, "q", "guardian relay question")?;
        let out = match q.as_str() {
            "missing" => Query::Missing,
            "items" => Query::Items,
            "key" => Query::Key { payload: m.required("payload")? },
            "fits" => Query::Fits { json: m.opt_string("json")? },
            "pad" => Query::Pad { json: m.string("json")? },
            "seal" => Query::Seal { json: m.string("json")?, recipients: m.required("recipients")? },
            "current" => Query::Current { payload: m.required("payload")? },
            "waiting" => Query::Waiting { relay_id: m.string("relayId")? },
            "ackData" => Query::AckData { guardian: m.string("guardian")?, child: m.string("child")?, relay_id: m.string("relayId")? },
            "plan" => Query::Plan { item: m.string("item")?, any_back: m.bool("anyBack")?, live: m.strings("live")?, current: m.strings("current")?, guardians: rosters(&mut m)? },
            "unwoken" => Query::Unwoken { device: m.string("device")? },
            "pullFrames" => Query::PullFrames { child: m.string("child")? },
            "provenTargets" => Query::ProvenTargets { child: m.string("child")?, is_child: m.bool("isChild")?, guardians: m.strings("guardians")?, detail: m.opt_value("detail")?.unwrap_or(Value::Null) },
            "profileEdit" => Query::ProfileEdit { child: m.string("child")?, nickname: m.string("nickname")?, fsk: m.opt_number("fsk")? },
            "travelling" => Query::Travelling,
            "potId" => Query::PotId { item: m.opt_value("item")?.unwrap_or(Value::Null) },
            "potStamp" => Query::PotStamp { item: m.opt_value("item")?.unwrap_or(Value::Null) },
            "gone" => Query::Gone { payload: m.required("payload")?, facts: m.opt_value("facts")? },
            "set" => Query::Set { sealed: m.strings("sealed")?, live: m.number("live")?, entry_sealed: m.bool("entrySealed")?, failed: m.opt_number("failed")?.unwrap_or(0.0) },
            "flushes" => Query::Flushes { live: m.number("live")? },
            "wakes" => Query::Wakes { tier: m.string("tier")? },
            "wakeOutcome" => Query::WakeOutcome { result: m.string("result")?, catch_up: m.bool("catchUp")? },
            "devices" => match m.opt_string("purpose")? {
                // 4456bc: the rule per purpose is the core's. The reports go only to
                // PROVEN devices since the CEO's decision (4456bb (a)): a device a
                // server slipped into the unproven list gets no envelope.
                Some(p) => {
                    let (attested, keys, hold_back) = match p.as_str() {
                        "state" => (true, true, false),
                        "reports" => (true, true, true),
                        "scope" => (true, false, false),
                        "pulls" => (false, false, false),
                        other => return Err(format!("guardian devices: no purpose `{other}`")),
                    };
                    Query::Devices { guardians: m.string("guardians")?, attested, keys, hold_back }
                }
                None => Query::Devices { guardians: m.string("guardians")?, attested: m.bool("attested")?, keys: m.bool("keys")?, hold_back: m.opt_value("holdBack")?.and_then(|v| v.as_bool()).unwrap_or(false) },
            },
            "ackPlan" => Query::AckPlan { device: m.string("device")?, child: m.string("child")?, relay_id: m.string("relayId")?, size: m.number("size")? },
            "ackFrame" => Query::AckFrame {
                device: m.string("device")?,
                child: m.string("child")?,
                relay_id: m.string("relayId")?,
                size: m.number("size")?,
                signature: m.string("signature")?,
                size_signature: m.opt_string("sizeSignature")?,
            },
            "ackWait" => Query::AckWait,
            "defaults" => Query::Defaults,
            "recipients" => Query::Recipients { relay_id: m.string("relayId")?, live: m.strings("live")?, current: m.strings("current")?, guardians: rosters(&mut m)? },
            "sizeData" => Query::SizeData { guardian: m.string("guardian")?, child: m.string("child")?, relay_id: m.string("relayId")?, size: m.number("size")? },
            other => return Err(format!("guardian relay question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

impl Action {
    pub fn from_value(v: Value) -> Result<Action, String> {
        let (op, mut m) = Members::tagged(v, "op", "guardian relay action")?;
        let out = match op.as_str() {
            "migrate" => Action::Migrate { ids: m.strings("ids")? },
            "queue" => {
                let payload = Jv::parse(&m.string("payload")?).ok_or("guardian relay: `payload` is no JSON text")?;
                let opt = |m: &mut Members, k: &str| -> Result<Option<Vec<String>>, String> {
                    match m.opt_list(k)? {
                        None => Ok(None),
                        Some(l) => l.into_iter().map(|x| x.as_str().map(str::to_string).ok_or_else(|| format!("guardian relay: `{k}` holds a non-text"))).collect::<Result<Vec<_>, _>>().map(Some),
                    }
                };
                Action::Queue {
                    payload,
                    relay_id: m.string("relayId")?,
                    sealed: opt(&mut m, "sealed")?,
                    sealed_for: opt(&mut m, "sealedFor")?,
                    unsealed_for: opt(&mut m, "unsealedFor")?,
                    shelf_max: m.number("shelfMax")?,
                }
            }
            "drop" => Action::Drop,
            "open" => Action::Open {
                jwk: Jv::parse(&m.string("jwk")?).ok_or("guardian relay: `jwk` is no JSON text")?,
                device_id: m.string("deviceId")?,
                sealed: m.required("sealed")?,
            },
            "ack" => Action::Ack {
                message: m.required("message")?,
                child: m.string("child")?,
                recipients: m
                    .list("recipients")?
                    .into_iter()
                    .map(|r| {
                        let mut r = Members::object(r, "guardian relay recipient")?;
                        let out = (r.string("deviceId")?, r.required("jwk")?);
                        r.done()?;
                        Ok(out)
                    })
                    .collect::<Result<_, String>>()?,
                guardians: rosters(&mut m)?,
            },
            "presence" => Action::Presence { online: m.strings("online")?, reconnected: m.bool("reconnected")? },
            "returned" => Action::Returned { message: m.opt_value("message")?.unwrap_or(Value::Null), child: m.string("child")? },
            "backFire" => Action::BackFire,
            "pruneGone" => Action::PruneGone {
                at: m.list("at")?.iter().map(|n| n.as_u64().map(|n| n as usize).ok_or("guardian relay: a place is no index")).collect::<Result<_, _>>()?,
                count: m.number("count")? as usize,
            },
            "pruneEnded" => Action::PruneEnded { current: m.strings("current")?, guardians_any: m.bool("guardiansAny")? },
            "sent" => Action::Sent { relay_id: m.string("relayId")?, devices: m.strings("devices")? },
            "itemWake" => Action::ItemWake { relay_id: m.string("relayId")?, missing: m.strings("missing")? },
            "ackExpired" => Action::AckExpired { relay_id: m.string("relayId")?, devices: m.strings("devices")?, sent_at: m.number("sentAt")? },
            "markWoken" => Action::MarkWoken { relay_ids: m.strings("relayIds")?, device: m.string("device")? },
            "unsealed" => Action::Unsealed { relay_id: m.string("relayId")?, failed: m.strings("failed")? },
            "ackDone" => Action::AckDone { relay_id: m.string("relayId")?, device: m.string("device")? },
            "adopt" => Action::Adopt {
                entry: Jv::parse(&m.string("entry")?).ok_or("guardian relay: `entry` is no JSON text")?,
                shelf_max: m.number("shelfMax")?,
            },
            "forget" => Action::Forget { relay_id: m.string("relayId")? },
            "reset" => Action::Reset,
            "setBackGap" => Action::SetBackGap { ms: m.number("ms")? },
            "setAckWait" => Action::SetAckWait { ms: m.number("ms")? },
            "settle" => Action::Settle { relay_id: m.string("relayId")?, live: m.strings("live")?, current: m.strings("current")?, guardians: rosters(&mut m)? },
            other => return Err(format!("guardian relay action: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

fn type_error(what: &str) -> CoreError {
    crate::jsv::jv::type_error(what)
}

/// `readLocalList(STORE_KEY)`: the stored array as it is.
fn raw_list(cx: &Context) -> Vec<Jv> {
    let Some(raw) = cx.store.get(&keys::AREGOLAND_PENDING_GUARDIAN_RELAYS).ok().flatten().and_then(|b| String::from_utf8(b).ok()).filter(|r| !r.is_empty()) else { return Vec::new() };
    match Jv::parse(&raw) {
        Some(Jv::Arr(a)) => a,
        _ => Vec::new(),
    }
}

/// Entries that need a relay id; a primitive entry throws, as `item.relayId = …` did.
fn missing(list: &[Jv]) -> Result<usize, CoreError> {
    let mut n = 0;
    for item in list {
        match item {
            Jv::Obj(_) | Jv::Arr(_) => {
                if !matches!(item.get("relayId"), Some(Jv::Str(s)) if !s.is_empty()) {
                    n += 1;
                }
            }
            Jv::Null => return Err(type_error("Cannot read properties of null (reading 'relayId')")),
            _ => return Err(type_error("Cannot create property 'relayId' on a primitive")),
        }
    }
    Ok(n)
}

/// TS `loadItems` once the web handed in the fresh ids: `None` = ids missing.
fn load(cx: &Context) -> Result<Vec<Jv>, CoreError> {
    let list = raw_list(cx);
    if missing(&list)? > 0 {
        return Err(CoreError::Format("guardian relay: relay ids missing — migrate first".into()));
    }
    Ok(list)
}

/// TS `saveItems` (`placeLocalList`): `{stored, text}` for the web's shelf question.
fn save(cx: &Context, items: &[Jv]) -> Value {
    if items.is_empty() {
        let _ = cx.store.remove(&keys::AREGOLAND_PENDING_GUARDIAN_RELAYS);
        return json!({ "stored": true, "text": Value::Null });
    }
    let t = Jv::Arr(items.to_vec()).text();
    json!({ "stored": cx.store.put(&keys::AREGOLAND_PENDING_GUARDIAN_RELAYS, t.as_bytes()).is_ok(), "text": t })
}

/// `String(v ?? "")`.
fn text_of(v: Option<&Jv>) -> String {
    match v {
        None | Some(Jv::Null) => String::new(),
        Some(x) => js_string(&x.to_value()),
    }
}

/// TS `relayKey`.
pub fn relay_key(payload: &Jv) -> String {
    let t = text_of(payload.get("t"));
    let with = |k: &str| format!("{t}:{}", text_of(payload.get(k)));
    match t.as_str() {
        "stranger_request" | "contact_scan_request" => with("from_device_id"),
        "space_join_request" => with("space_id"),
        "child_cloud_service_added" => with("provider"),
        "group_join_request" => with("group_id"),
        "group_create_request" | "group_create_withdrawn" => with("request_id"),
        // 4175: one appointment invitation for a child under 12 = one entry, and its withdrawal.
        "calendar_invite_request" | "calendar_invite_withdrawn" => with("event_id"),
        _ => t,
    }
}

/// TS `guardianRelayPayloadFits` over `JSON.stringify(payload)` (`undefined` = empty).
pub(crate) fn fits(json: Option<&str>) -> bool {
    json.map_or(0, str::len) + OUTBOX_FIELDS_RESERVE <= guardian::PAYLOAD_LIMIT
}

/// `x.length` as JavaScript reads it of a stored member.
fn length(v: Option<&Jv>, what: &str) -> Result<usize, CoreError> {
    match v {
        Some(Jv::Arr(a)) => Ok(a.len()),
        Some(Jv::Str(s)) => Ok(s.len()),
        None | Some(Jv::Null) => Err(type_error(&format!("Cannot read properties of undefined (reading 'length') — {what}"))),
        _ => Ok(0),
    }
}

/// `x.includes(id)` as JavaScript reads it of a stored member: a list's members, a text's substrings.
fn includes(v: Option<&Jv>, id: &str, what: &str) -> Result<bool, CoreError> {
    match v {
        Some(Jv::Arr(a)) => Ok(a.iter().any(|d| d.is_str(id))),
        Some(Jv::Str(s)) => Ok(lossy(s).contains(id)),
        _ => Err(type_error(&format!("{what}.includes is not a function"))),
    }
}

/// `(x ?? []).includes(id)`.
fn includes_or_empty(v: Option<&Jv>, id: &str, what: &str) -> Result<bool, CoreError> {
    match v {
        None | Some(Jv::Null) => Ok(false),
        other => includes(other, id, what),
    }
}

fn texts(v: &[String]) -> Jv {
    Jv::Arr(v.iter().map(|s| Jv::s(s)).collect())
}

pub fn query(mem: &Relay, cx: &Context, q: Query) -> Result<Value, CoreError> {
    Ok(match q {
        Query::Missing => json!(missing(&raw_list(cx))?),
        Query::Items => json!(Jv::Arr(load(cx)?).text()),
        Query::Key { payload } => json!(relay_key(&Jv::from_value(&payload))),
        Query::Fits { json } => json!(fits(json.as_deref())),
        Query::Pad { json } => json!(crypto::b64(&padded(&json)?)),
        Query::Seal { json, recipients } => {
            let block = padded(&json)?;
            let Value::Array(list) = recipients else { return Err(CoreError::Format("guardian relay seal: the recipients are no list".into())) };
            let mut sealed: Vec<String> = Vec::new();
            let mut failed: Vec<String> = Vec::new();
            for r in &list {
                let device = r.get("deviceId").and_then(Value::as_str).unwrap_or_default().to_string();
                let part = |k: &str| r.get("jwk").and_then(|j| j.get(k)).and_then(Value::as_str);
                let blob = match (part("x"), part("y")) {
                    (Some(x), Some(y)) if !device.is_empty() => crypto::P256Public::from_jwk(x, y)
                        .ok()
                        .and_then(|key| crate::formats::cross_owner::seal(&device, &key, &block).ok()),
                    _ => None,
                };
                match blob {
                    Some(b) => sealed.push(crypto::b64(&b)),
                    None => failed.push(device),
                }
            }
            json!({ "sealed": sealed, "failed": failed })
        }
        Query::Current { payload } => {
            let key = relay_key(&Jv::from_value(&payload));
            if key.is_empty() {
                return Ok(Value::Null);
            }
            match load(cx)?.iter().find(|i| i.get("key").is_some_and(|k| k.is_str(&key))) {
                Some(i) => json!({ "relayId": i.get("relayId").map_or(Value::Null, Jv::to_value), "reached": length(i.get("deliveredTo"), "deliveredTo")? > 0 }),
                None => Value::Null,
            }
        }
        Query::Plan { item, any_back, live, current, guardians } => {
            let item = Jv::parse(&item).ok_or_else(|| CoreError::Format("guardian relay: `item` is no JSON text".into()))?;
            {
                let (ids, _) = recipients_of(mem, cx, &item, &live, &current, &guardians)?;
                let relay = text_of(item.get("relayId"));
                let in_flight = mem.waiting_for(&relay);
                let mut missing = Vec::new();
                for id in ids.iter() {
                    if !includes(item.get("deliveredTo"), id, "deliveredTo")? {
                        missing.push(id.clone());
                    }
                }
                let reachable: Vec<&String> = missing
                    .iter()
                    .filter(|id| any_back || (!in_flight.is_some_and(|m| m.iter().any(|(d, _)| d == *id)) && mem.online.contains(id)))
                    .collect();
                json!({ "deviceIds": ids, "missing": missing, "reachable": reachable })
            }
        }
        Query::Unwoken { device } => {
            let mut out = Vec::new();
            for i in load(cx)? {
                if includes(i.get("deliveredTo"), &device, "deliveredTo")? {
                    continue;
                }
                if i.get("sealed").is_some_and(Jv::truthy) && !includes_or_empty(i.get("sealedFor"), &device, "sealedFor")? {
                    continue;
                }
                if includes_or_empty(i.get("wokenFor"), &device, "wokenFor")? {
                    continue;
                }
                out.push(text_of(i.get("relayId")));
            }
            json!(out)
        }
        Query::PullFrames { child } => json!([
            { "type": "child_pull_contact_revokes", "child_id": child },
            { "type": "child_pull_guardian_settings", "child_id": child },
        ]),
        Query::ProvenTargets { child, is_child, guardians, detail } => {
            if child.is_empty() || !is_child {
                return Ok(json!([]));
            }
            let owner = detail.get("contactDeviceId").and_then(Value::as_str).unwrap_or_default();
            if owner.is_empty() || !guardians.iter().any(|g| g == owner) {
                return Ok(json!([]));
            }
            let added: Vec<&str> = detail.get("added").and_then(Value::as_array).map_or(Vec::new(), |a| a.iter().filter_map(Value::as_str).filter(|x| !x.is_empty() && *x != child).collect());
            json!(added)
        }
        Query::ProfileEdit { fsk: Some(level), .. } if level >= crate::cards::people::family::SELF_DETERMINATION_FSK => Value::Null,
        Query::ProfileEdit { child, nickname, .. } => {
            // `nickname.slice(0, 64)`: 64 UTF-16 units.
            let units: Vec<u16> = nickname.encode_utf16().take(64).collect();
            let mut o = Jv::obj();
            o.set("t", Jv::s("child_profile_self_edit"));
            o.set("child_id", Jv::s(&child));
            o.set("nickname", Jv::Str(units));
            let text = Jv::Obj(o).text();
            json!({ "payload": text, "fits": fits(Some(&text)) })
        }
        Query::AckWait => crate::jsv::jv::num_value(mem.ack_wait.unwrap_or(ACK_WAIT_MS)),
        Query::Defaults => json!({ "ackWait": crate::jsv::jv::num_value(ACK_WAIT_MS), "payloadLimit": crate::formats::guardian::PAYLOAD_LIMIT }),
        Query::Recipients { relay_id, live, current, guardians } => match load(cx)?.iter().find(|i| i.get("relayId").is_some_and(|r| r.is_str(&relay_id))) {
            Some(item) => {
                let (ids, complete) = recipients_of(mem, cx, item, &live, &current, &guardians)?;
                json!({ "deviceIds": ids, "complete": complete })
            }
            None => Value::Null,
        },
        Query::AckData { guardian, child, relay_id } => json!(ack_data(&guardian, &child, &relay_id)),
        Query::SizeData { guardian, child, relay_id, size } => json!(size_data(&guardian, &child, &relay_id, size)),
        Query::Waiting { relay_id } => waiting(cx, &relay_id)?,
        Query::Travelling => json!(Jv::Arr(travelling(cx)).text()),
        Query::PotId { item } => json!(match Jv::from_value(&item).get("relayId") {
            Some(Jv::Str(s)) => lossy(s),
            _ => String::new(),
        }),
        Query::PotStamp { item } => match Jv::from_value(&item).get("createdAt") {
            Some(Jv::Num(n)) if n.is_finite() => {
                // `new Date(n).toISOString()`: a time past ±8.64e15 ms has no
                // ISO form — `null`, and the web throws its RangeError as before.
                if n.abs() > 8.64e15 {
                    Value::Null
                } else {
                    json!(crate::transport::sync::json::iso(n.trunc() as i64))
                }
            }
            _ => json!(""),
        },
        Query::Gone { payload, facts } => gone(&Jv::from_value(&payload), facts.as_ref()),
        Query::Set { sealed, live, entry_sealed, failed } => {
            let built = sealed.len() as f64;
            let expected = if entry_sealed { built } else { live };
            let frame = (built == expected && built > 0.0 && failed == 0.0).then(|| {
                let mut o = Jv::obj();
                o.set("type", Jv::s("guardian_relay"));
                o.set("sealed", texts(&sealed));
                Jv::Obj(o).text()
            });
            let gap = (built != expected).then(|| format!("{}/{}", js_string(&num_value(built)), js_string(&num_value(expected))));
            json!({ "frame": frame, "failed": gap })
        }
        Query::Flushes { live } => json!(live > 0.0 || load(cx)?.iter().any(|i| i.get("sealed").is_some_and(Jv::truthy))),
        Query::Wakes { tier } => json!(tier == "wake"),
        Query::WakeOutcome { result, catch_up } => {
            let b = result.as_bytes();
            let taken = (b.len() == 3 && b[0] == b'2' && b[1].is_ascii_digit() && b[2].is_ascii_digit()) || result == "pausiert";
            json!(if taken {
                "woken"
            } else if result == "gedrosselt" && catch_up {
                "again"
            } else {
                "none"
            })
        }
        Query::AckPlan { device, child, relay_id, size } => {
            if device.is_empty() || child.is_empty() || relay_id.is_empty() {
                Value::Null
            } else {
                // 1989f: the own section only with a number — without one the child keeps the entry.
                json!({ "data": ack_data(&device, &child, &relay_id), "sizeData": (size > 0.0).then(|| size_data(&device, &child, &relay_id, size)) })
            }
        }
        Query::Devices { guardians, attested, keys, hold_back } => guardian_devices(&guardians, attested, keys, hold_back)?,
        Query::AckFrame { device, child, relay_id, size, signature, size_signature } => {
            let mut o = Jv::obj();
            o.set("type", Jv::s(ACK_TYPE));
            o.set("child_id", Jv::s(&child));
            o.set("device_id", Jv::s(&device));
            o.set("relay_id", Jv::s(&relay_id));
            if let Some(sig) = size_signature.filter(|s| !s.is_empty()) {
                o.set("devices", Jv::Num(size));
                o.set("devices_signature", Jv::s(&sig));
            }
            o.set("signature", Jv::s(&signature));
            json!(Jv::Obj(o).text())
        }
    })
}

/// TS `travellingItems`: nothing while an entry lacks its relay id (or the list
/// cannot be read); else every entry with its id, without `unsealedFor` — whom
/// this device could not seal for is its own business.
fn travelling(cx: &Context) -> Vec<Jv> {
    let list = raw_list(cx);
    if !matches!(missing(&list), Ok(0)) {
        return Vec::new();
    }
    list.into_iter()
        .filter(|i| matches!(i.get("relayId"), Some(Jv::Str(s)) if !s.is_empty()))
        .map(|i| match i {
            Jv::Obj(mut o) => {
                o.remove("unsealedFor");
                Jv::Obj(o)
            }
            other => other,
        })
        .collect()
}

/// TS `relayObjectGone` (1874 G): an entry goes when what it asks for is gone,
/// and only where that is READABLE on this device. Kept by default, from one
/// direction: an entry too many costs an envelope, one too few means the
/// guardian never learns what his child asked — and nobody notices (P16). The
/// facts other stores hold are asked of the web (`{ask, id}`) and read here.
/// Every kind with its reason (`tests/guardian-relay-gegenstand.smoke.mjs`
/// derives the kinds and finds each here):
///  - `space_join_request`: gone only when the house wish (`wish`) stands and
///    is withdrawn. A missing wish is kept — that is also „the store did not
///    take the wish" and an entry from before the wish store.
///  - `fsk_request` (2990: the guardian sets only 0/6, 12+ the child itself),
///    `child_request_decision` and `child_calendar_subscription` (3023: from
///    12 nothing goes to a guardian), `calendar_subscription_request` (3791:
///    no in-app calendar subscriptions): they ask for nothing any more.
///  - `group_join_request` (1730): gone once the guardian admitted the group
///    here (`admitted`) or the child decides itself (`admission` "self"). A
///    missing held invitation does not count — the yes is what lets the next
///    invitation through.
///  - `group_create_request` (1730o): held BEFORE it is sent, so no held wish
///    (`creation` null) is no storage failure — taken back, or already a group.
///  - `contact_scan_request` (2758): its record (`withdrawn`, id
///    `contact:<device>`) stands and is withdrawn; a missing record is kept.
///  - `calendar_invite_request` (4175): held BEFORE it is asked, so no held
///    invitation (`invite` null) asks for nothing.
///  - `group_create_withdrawn` (3382ao), `calendar_invite_withdrawn` (4175):
///    a withdrawal IS what the child wants delivered; its object is gone by
///    design, so it ends with the receipts.
///  - `child_cloud_service_added`: a report of something that happened (under
///    12, 3023); what happened stays happened (R2).
///  - `stranger_request` (1885): its object falls away with the guardian's
///    decision, which is made on HIS device and comes back at most as an
///    approval, never a refusal (S10) — reading half of it would drop a
///    child-protection report (R1). Kept, for that reason.
///  - any other kind: kept.
fn gone(p: &Jv, facts: Option<&Value>) -> Value {
    let id = |k: &str| text_of(p.get(k));
    let fact = |name: &str| facts.and_then(|f| f.get(name));
    let ask = |names: &[&str], id: String| -> Option<Value> {
        names.iter().any(|n| fact(n).is_none()).then(|| json!({ "ask": names, "id": id }))
    };
    let verdict = |g: bool| json!({ "gone": g });
    match text_of(p.get("t")).as_str() {
        "space_join_request" => {
            let sid = id("space_id");
            if sid.is_empty() {
                return verdict(false);
            }
            ask(&["wish"], sid).unwrap_or_else(|| verdict(fact("wish").and_then(|w| w.get("withdrawn")) == Some(&json!(true))))
        }
        "fsk_request" | "child_request_decision" | "child_calendar_subscription" | "calendar_subscription_request" => verdict(true),
        "group_join_request" => {
            let gid = id("group_id");
            if gid.is_empty() {
                return verdict(false);
            }
            ask(&["admitted", "admission"], gid).unwrap_or_else(|| verdict(fact("admitted") == Some(&json!(true)) || fact("admission") == Some(&json!("self"))))
        }
        "group_create_request" => {
            let rid = id("request_id");
            if rid.is_empty() {
                return verdict(false);
            }
            ask(&["creation"], rid).unwrap_or_else(|| verdict(fact("creation").is_some_and(Value::is_null)))
        }
        "contact_scan_request" => {
            let did = id("from_device_id");
            if did.is_empty() {
                return verdict(false);
            }
            ask(&["withdrawn"], format!("contact:{did}")).unwrap_or_else(|| verdict(fact("withdrawn") == Some(&json!(true))))
        }
        "calendar_invite_request" => {
            let eid = id("event_id");
            if eid.is_empty() {
                return verdict(false);
            }
            ask(&["invite"], eid).unwrap_or_else(|| verdict(fact("invite").is_some_and(Value::is_null)))
        }
        _ => verdict(false),
    }
}

/// TS `guardianRelayWaiting`: is this exact state still held — `{reached, unsealed}` or null.
/// Also asked by the child's own requests (`guardianNotes`, 3900t).
pub fn waiting(cx: &Context, relay_id: &str) -> Result<Value, CoreError> {
    Ok(match load(cx)?.iter().find(|i| i.get("relayId").is_some_and(|r| r.is_str(relay_id))) {
        Some(i) => {
            let unsealed = match i.get("unsealedFor") {
                None | Some(Jv::Null) => 0,
                other => length(other, "unsealedFor")?,
            };
            json!({ "reached": length(i.get("deliveredTo"), "deliveredTo")? > 0, "unsealed": unsealed })
        }
        None => Value::Null,
    })
}

pub fn act(mem: &mut Relay, cx: &Context, a: Action) -> Result<(Value, bool), CoreError> {
    let answer = match a {
        Action::Migrate { ids } => {
            let mut list = raw_list(cx);
            if missing(&list)? != ids.len() {
                return Err(CoreError::Format("guardian relay: wrong number of fresh relay ids".into()));
            }
            let mut fresh = ids.into_iter();
            for item in list.iter_mut() {
                if matches!(item.get("relayId"), Some(Jv::Str(s)) if !s.is_empty()) {
                    continue;
                }
                let Jv::Obj(o) = item else {
                    // An array takes the members, and JSON.stringify leaves them out.
                    let _ = fresh.next();
                    continue;
                };
                o.set("relayId", Jv::s(&fresh.next().unwrap_or_default()));
                o.set("deliveredTo", Jv::Arr(Vec::new()));
            }
            save(cx, &list)
        }
        Action::Queue { payload, relay_id, sealed, sealed_for, unsealed_for, shelf_max } => {
            let key = relay_key(&payload);
            if key.is_empty() {
                return Ok((json!({ "refused": "no_key" }), false));
            }
            let mut items: Vec<Jv> = load(cx)?.into_iter().filter(|i| !i.get("key").is_some_and(|k| k.is_str(&key))).collect();
            let mut e = Jv::obj();
            e.set("key", Jv::s(&key));
            e.set("payload", payload.clone());
            e.set("createdAt", Jv::Num(cx.clock.now() as f64));
            e.set("relayId", Jv::s(&relay_id));
            e.set("deliveredTo", Jv::Arr(Vec::new()));
            if let Some(s) = sealed.filter(|s| !s.is_empty()) {
                e.set("sealed", texts(&s));
                e.set("sealedFor", texts(&sealed_for.unwrap_or_default()));
            }
            if let Some(u) = unsealed_for.filter(|u| !u.is_empty()) {
                e.set("unsealedFor", texts(&u));
            }
            items.push(Jv::Obj(e));
            // A stranger's request never takes the room of the child's own packages.
            let from_outside = text_of(payload.get("t")) == "stranger_request";
            let size = "aregoland_pending_guardian_relays".encode_utf16().count() + Jv::Arr(items.clone()).text().encode_utf16().count();
            if from_outside && size as f64 > shelf_max - RESERVE_CHARS {
                json!({ "refused": "reserve" })
            } else {
                save(cx, &items)
            }
        }
        Action::Drop => {
            let items = load(cx)?;
            if items.is_empty() {
                Value::Null
            } else {
                let kinds: Vec<String> = items.iter().map(|i| i.get("payload").map(Jv::text).unwrap_or_default()).collect();
                // 3900z: nothing waits for a receipt any more.
                mem.awaiting.clear();
                let mut out = save(cx, &[]);
                out["gone"] = json!(kinds);
                out
            }
        }
        // TS `openGuardianRelay`: the first envelope that opens for this device.
        Action::Open { jwk, device_id, sealed } => {
            let Value::Array(list) = sealed else { return Ok((Value::Null, false)) };
            let Some(Jv::Str(d)) = jwk.get("d") else { return Ok((Value::Null, false)) };
            let Ok(key) = P256Secret::from_jwk_d(&lossy(d)) else { return Ok((Value::Null, false)) };
            let texts: Vec<&str> = list.iter().filter_map(Value::as_str).filter(|s| !s.is_empty()).collect();
            match guardian::open_relay(&key, &device_id, &texts) {
                Some(json) => match Jv::parse(&json) {
                    Some(o @ (Jv::Obj(_) | Jv::Arr(_))) => json!(o.text()),
                    _ => Value::Null,
                },
                None => Value::Null,
            }
        }
        Action::Ack { message, child, recipients, guardians } => ack(mem, cx, &message, &child, &recipients, &guardians)?,
        Action::Settle { relay_id, live, current, guardians } => settle(mem, cx, &relay_id, &live, &current, &guardians)?,
        Action::Presence { online, reconnected } => {
            // A snapshot: it REPLACES the set (a guardian online this morning is not reachable tonight).
            mem.online = online.into_iter().filter(|d| !d.is_empty()).collect();
            if reconnected {
                mem.awaiting.clear();
            }
            Value::Null
        }
        Action::Returned { message, child } => {
            if child.is_empty() || message.get("child_id").and_then(Value::as_str) != Some(child.as_str()) {
                return Ok((Value::Null, false));
            }
            let pull = message.get("pull_id").and_then(Value::as_str).unwrap_or_default();
            if !pull.is_empty() {
                if mem.seen_pulls.iter().any(|p| p == pull) {
                    return Ok((Value::Null, false));
                }
                mem.seen_pulls.push(pull.to_string());
                while mem.seen_pulls.len() > PULL_ID_MEMORY {
                    mem.seen_pulls.remove(0);
                }
            }
            let now = cx.clock.now() as f64;
            let wait = mem.last_back + mem.back_gap.unwrap_or(GUARDIAN_BACK_MIN_GAP_MS) - now;
            if wait <= 0.0 {
                mem.last_back = now;
                json!({ "run": true })
            } else if mem.back_pending {
                Value::Null
            } else {
                mem.back_pending = true;
                json!({ "timer": crate::jsv::jv::num_value(wait) })
            }
        }
        Action::BackFire => {
            mem.back_pending = false;
            mem.last_back = cx.clock.now() as f64;
            Value::Null
        }
        Action::PruneGone { at, count } => {
            let items = load(cx)?;
            if items.len() != count {
                return Err(CoreError::Format("guardian relay: the list changed under the prune".into()));
            }
            if at.is_empty() {
                return Ok((Value::Null, false));
            }
            let mut gone = Vec::new();
            let mut rest = Vec::new();
            for (n, i) in items.into_iter().enumerate() {
                if at.contains(&n) { gone.push(text_of(i.get("relayId"))) } else { rest.push(i) }
            }
            let mut out = save(cx, &rest);
            out["gone"] = json!(gone);
            out
        }
        Action::PruneEnded { current, guardians_any } => {
            let items = load(cx)?;
            if items.is_empty() || !guardians_any {
                return Ok((Value::Null, false));
            }
            let mut gone = Vec::new();
            let mut rest = Vec::new();
            for i in items {
                let keep = !i.get("sealed").is_some_and(Jv::truthy) || match i.get("sealedFor") {
                    Some(Jv::Arr(a)) => a.is_empty() || a.iter().any(|d| d.as_str().is_some_and(|d| current.contains(&lossy(d)))),
                    None | Some(Jv::Null) => true,
                    Some(_) => true,
                };
                if keep { rest.push(i) } else { gone.push(text_of(i.get("relayId"))) }
            }
            if gone.is_empty() {
                return Ok((Value::Null, false));
            }
            for g in &gone {
                mem.drop_waiting(g);
            }
            let mut out = save(cx, &rest);
            out["gone"] = json!(gone);
            out
        }
        Action::Sent { relay_id, devices } => {
            let at = cx.clock.now() as f64;
            if mem.waiting_for(&relay_id).is_none() {
                mem.awaiting.push((relay_id.clone(), Vec::new()));
            }
            let map = &mut mem.awaiting.iter_mut().find(|(r, _)| *r == relay_id).unwrap().1;
            for d in devices {
                match map.iter_mut().find(|(x, _)| *x == d) {
                    Some(slot) => slot.1 = at,
                    None => map.push((d, at)),
                }
            }
            crate::jsv::jv::num_value(at)
        }
        Action::ItemWake { relay_id, missing } => {
            let waiting = mem.waiting_for(&relay_id);
            json!(missing.into_iter().filter(|id| !waiting.is_some_and(|m| m.iter().any(|(d, _)| d == id)) && !mem.online.contains(id)).collect::<Vec<_>>())
        }
        Action::AckExpired { relay_id, devices, sent_at } => {
            let Some(map) = mem.awaiting.iter_mut().find(|(r, _)| *r == relay_id).map(|(_, m)| m) else { return Ok((json!([]), false)) };
            let expired: Vec<String> = devices.into_iter().filter(|d| map.iter().any(|(x, t)| x == d && *t == sent_at)).collect();
            map.retain(|(x, _)| !expired.contains(x));
            if map.is_empty() {
                mem.drop_waiting(&relay_id);
            }
            match load(cx)?.iter().find(|i| i.get("relayId").is_some_and(|r| r.is_str(&relay_id))) {
                None => json!([]),
                Some(item) => {
                    let mut wake = Vec::new();
                    for d in expired {
                        if !includes(item.get("deliveredTo"), &d, "deliveredTo")? {
                            wake.push(d);
                        }
                    }
                    json!(wake)
                }
            }
        }
        Action::MarkWoken { relay_ids, device } => {
            let mut items = load(cx)?;
            let mut changed = false;
            for item in items.iter_mut() {
                if !relay_ids.contains(&text_of(item.get("relayId"))) {
                    continue;
                }
                let woken = match item.get("wokenFor") {
                    None | Some(Jv::Null) => Vec::new(),
                    Some(w) => w.iterate()?,
                };
                if woken.iter().any(|w| w.is_str(&device)) {
                    continue;
                }
                let mut next = woken;
                next.push(Jv::s(&device));
                if let Jv::Obj(o) = item {
                    o.set("wokenFor", Jv::Arr(next));
                }
                changed = true;
            }
            if changed { save(cx, &items) } else { Value::Null }
        }
        Action::Unsealed { relay_id, failed } => {
            let mut items = load(cx)?;
            let Some(item) = items.iter_mut().find(|i| i.get("relayId").is_some_and(|r| r.is_str(&relay_id))) else { return Ok((Value::Null, false)) };
            let before = match item.get("unsealedFor") {
                None | Some(Jv::Null) => Vec::new(),
                Some(Jv::Arr(a)) => a.clone(),
                Some(Jv::Str(s)) => s.iter().map(|c| Jv::Str(vec![*c])).collect(),
                Some(_) => Vec::new(),
            };
            if before.len() == failed.len() && before.iter().zip(&failed).all(|(b, f)| b.is_str(f)) {
                return Ok((Value::Null, false));
            }
            if let Jv::Obj(o) = item {
                if failed.is_empty() {
                    o.remove("unsealedFor");
                } else {
                    o.set("unsealedFor", texts(&failed));
                }
            }
            save(cx, &items)
        }
        Action::AckDone { relay_id, device } => {
            if let Some(map) = mem.awaiting.iter_mut().find(|(r, _)| *r == relay_id).map(|(_, m)| m) {
                map.retain(|(d, _)| *d != device);
            }
            Value::Null
        }
        Action::Adopt { entry, shelf_max } => adopt(cx, &entry, shelf_max)?,
        Action::Forget { relay_id } => {
            let items = load(cx)?;
            let rest: Vec<Jv> = items.iter().filter(|i| !i.get("relayId").is_some_and(|r| r.is_str(&relay_id))).cloned().collect();
            if rest.len() == items.len() {
                json!({ "taken": false })
            } else {
                mem.drop_waiting(&relay_id);
                let mut out = save(cx, &rest);
                out["taken"] = json!(true);
                out
            }
        }
        Action::Reset => {
            mem.online.clear();
            mem.awaiting.clear();
            mem.last_back = 0.0;
            mem.back_pending = false;
            Value::Null
        }
        Action::SetBackGap { ms } => {
            mem.back_gap = Some(ms);
            Value::Null
        }
        Action::SetAckWait { ms } => {
            mem.ack_wait = Some(ms);
            Value::Null
        }
    };
    Ok((answer, false))
}

// ── The sister devices' copy (4351a) ────────────────────────────────────────

/// The members of an entry that travel. `unsealedFor` stays: it names what THIS device's
/// last sealing could not reach, and a sister seals with its own keys.
const TRAVELLING: [&str; 8] = ["key", "payload", "createdAt", "relayId", "deliveredTo", "sealed", "sealedFor", "wokenFor"];

/// The texts of a list member (`deliveredTo`, `wokenFor`); anything else counts as none.
fn text_list(v: Option<&Jv>) -> Vec<Jv> {
    match v {
        Some(Jv::Arr(a)) => a.iter().filter(|x| x.as_str().is_some_and(|s| !s.is_empty())).cloned().collect(),
        _ => Vec::new(),
    }
}

fn created_at(v: &Jv) -> f64 {
    match v.get("createdAt") {
        Some(Jv::Num(n)) if n.is_finite() => *n,
        _ => 0.0,
    }
}

/// Union of two text lists, the first one's order kept.
fn union(a: Vec<Jv>, b: Vec<Jv>) -> (Vec<Jv>, bool) {
    let mut out = a;
    let mut grew = false;
    for x in b {
        if !out.iter().any(|y| y.strict_eq(&x)) {
            out.push(x);
            grew = true;
        }
    }
    (out, grew)
}

/// 4351a: take a sister device's entry. The key is recomputed from the payload — an entry
/// whose key does not match its payload is refused, so a sister cannot replace another thing.
fn adopt(cx: &Context, entry: &Jv, shelf_max: f64) -> Result<Value, CoreError> {
    let not_taken = || Ok(json!({ "taken": false }));
    let Some(payload) = entry.get("payload").filter(|p| p.is_obj()) else { return not_taken() };
    let key = relay_key(payload);
    let relay_id = text_of(entry.get("relayId"));
    if key.is_empty() || relay_id.is_empty() || !entry.get("key").is_some_and(|k| k.is_str(&key)) {
        return not_taken();
    }
    let sealed = text_list(entry.get("sealed"));
    let sealed_for = text_list(entry.get("sealedFor"));
    if sealed.len() != sealed_for.len() {
        return not_taken();
    }
    let mut items = load(cx)?;
    match items.iter().position(|i| i.get("key").is_some_and(|k| k.is_str(&key))) {
        Some(n) if items[n].get("relayId").is_some_and(|r| r.is_str(&relay_id)) => {
            // The same state: what the sister learned is added, nothing is taken away.
            let (delivered, d) = union(text_list(items[n].get("deliveredTo")), text_list(entry.get("deliveredTo")));
            let (woken, w) = union(text_list(items[n].get("wokenFor")), text_list(entry.get("wokenFor")));
            let take_sealed = !sealed.is_empty() && !items[n].get("sealed").is_some_and(Jv::truthy);
            if !d && !w && !take_sealed {
                return not_taken();
            }
            if let Jv::Obj(o) = &mut items[n] {
                o.set("deliveredTo", Jv::Arr(delivered));
                if !woken.is_empty() {
                    o.set("wokenFor", Jv::Arr(woken));
                }
                if take_sealed {
                    o.set("sealed", Jv::Arr(sealed));
                    o.set("sealedFor", Jv::Arr(sealed_for));
                }
            }
        }
        Some(n) => {
            // Another state of the same thing: the newer one stands, as `queue` replaces.
            if created_at(entry) <= created_at(&items[n]) {
                return not_taken();
            }
            items[n] = travelling_copy(entry);
        }
        None => items.push(travelling_copy(entry)),
    }
    // The reserve holds for a stranger's request from a sister as for one queued here.
    let from_outside = text_of(payload.get("t")) == "stranger_request";
    let size = "aregoland_pending_guardian_relays".encode_utf16().count() + Jv::Arr(items.clone()).text().encode_utf16().count();
    if from_outside && size as f64 > shelf_max - RESERVE_CHARS {
        return Ok(json!({ "taken": false, "refused": "reserve" }));
    }
    let mut out = save(cx, &items);
    out["taken"] = json!(true);
    Ok(out)
}

/// The entry as it lies here: only the travelling members, the lists as texts.
fn travelling_copy(entry: &Jv) -> Jv {
    let mut e = Jv::obj();
    for k in TRAVELLING {
        let Some(v) = entry.get(k) else { continue };
        match k {
            "deliveredTo" | "wokenFor" | "sealed" | "sealedFor" => {
                let l = text_list(Some(v));
                if k == "deliveredTo" || !l.is_empty() {
                    e.set(k, Jv::Arr(l));
                }
            }
            _ => e.set(k, v.clone()),
        }
    }
    if e.get("deliveredTo").is_none() {
        e.set("deliveredTo", Jv::Arr(Vec::new()));
    }
    Jv::Obj(e)
}

// ── The receipt (1824, 1989) ────────────────────────────────────────────────

/// What the receipt signs: the acknowledging device, the child, the state. Byte for byte as it was.
fn ack_data(guardian: &str, child: &str, relay_id: &str) -> String {
    format!("{guardian}{ACK_TYPE}{child}{relay_id}")
}

/// The receipt's own section: the account size of the acknowledging device.
fn size_data(guardian: &str, child: &str, relay_id: &str, size: f64) -> String {
    format!("{guardian}{ACK_TYPE}:devices{child}{relay_id}:{}", js_string(&num_value(size)))
}

/// TS `loadStoredSizes`: the stored object, or empty.
fn stored_sizes(cx: &Context) -> crate::transport::sync::json::JsObject<Jv> {
    let raw = cx.store.get(&keys::AREGOLAND_GUARDIAN_ACCOUNT_SIZES).ok().flatten().and_then(|b| String::from_utf8(b).ok()).unwrap_or_else(|| "{}".into());
    match Jv::parse(&raw) {
        Some(Jv::Obj(o)) => o,
        _ => Jv::obj(),
    }
}

/// TS `announcedSize`: this run's number first, then the stored one.
fn announced(mem: &Relay, cx: &Context, device: &str) -> f64 {
    if let Some(n) = mem.sizes.get(device) {
        return *n;
    }
    match stored_sizes(cx).get(device) {
        Some(Jv::Num(n)) if *n > 0.0 => *n,
        _ => 0.0,
    }
}

/// TS `noteAccountSize`: REPLACES the previous number; the stored list keeps today's guardian devices.
fn note_size(mem: &mut Relay, cx: &Context, device: &str, size: f64, guardians: &[Roster]) {
    if device.is_empty() || size.fract() != 0.0 || size <= 0.0 {
        return;
    }
    mem.sizes.insert(device.to_string(), size);
    let stored = stored_sizes(cx);
    if matches!(stored.get(device), Some(Jv::Num(n)) if *n == size) {
        return;
    }
    let mut today: HashSet<&str> = HashSet::new();
    for g in guardians.iter().filter(|g| !g.id.is_empty()) {
        today.insert(&g.id);
        for d in g.devices.iter().filter(|d| !d.is_empty()) {
            today.insert(d);
        }
    }
    today.insert(device);
    let mut next = Jv::obj();
    next.set(device, Jv::Num(size));
    for (id, n) in stored.iter() {
        if today.contains(id) && id != device {
            next.set(id, n.clone());
        }
    }
    let _ = cx.store.put(&keys::AREGOLAND_GUARDIAN_ACCOUNT_SIZES, Jv::Obj(next).text().as_bytes());
}

/// TS `rostersComplete`: every guardian's devices known, at least as many as one of them signed.
fn rosters_complete(mem: &Relay, cx: &Context, guardians: &[Roster]) -> bool {
    if guardians.is_empty() {
        return false;
    }
    guardians.iter().all(|g| {
        if g.devices.is_empty() {
            return false;
        }
        let mut ids: Vec<&str> = Vec::new();
        for id in std::iter::once(&g.id).chain(&g.devices).filter(|s| !s.is_empty()) {
            if !ids.contains(&id.as_str()) {
                ids.push(id);
            }
        }
        let claimed = ids.iter().map(|id| announced(mem, cx, id)).fold(0.0, f64::max);
        // 1989f: no number is no clearing.
        claimed > 0.0 && ids.len() as f64 >= claimed
    })
}

fn str_member(m: &Value, k: &str) -> String {
    m.get(k).and_then(Value::as_str).unwrap_or_default().to_string()
}

fn verifies(jwk: &Value, signature: &str, data: &str) -> bool {
    public_from_jwk(jwk).is_some_and(|k| verify_any_identity_signature(&k, signature, data))
}

/// `item.deliveredTo` as the list it is.
fn delivered(item: &Jv) -> Result<Vec<Jv>, CoreError> {
    match item.get("deliveredTo") {
        Some(Jv::Arr(a)) => Ok(a.clone()),
        _ => Err(type_error("item.deliveredTo.includes is not a function")),
    }
}

fn has(list: &[Jv], id: &str) -> bool {
    list.iter().any(|d| d.is_str(id))
}

/// TS `handleGuardianRelayAck` up to `markDelivered`. `{verdict}`: `ids` (entries without
/// their relay id: migrate, then ask again), `refused` (silently,
/// S10), `noSize` (a device that spoke the size before and now leaves it out) or
/// `marked` with the shelf question and the new count when this device is new.
fn ack(mem: &mut Relay, cx: &Context, msg: &Value, child: &str, recipients: &[(String, Value)], guardians: &[Roster]) -> Result<Value, CoreError> {
    let refused = json!({ "verdict": "refused" });
    let child_id = str_member(msg, "child_id");
    let device = str_member(msg, "device_id");
    let relay_id = str_member(msg, "relay_id");
    let signature = str_member(msg, "signature");
    let claimed = match msg.get("devices") {
        Some(Value::Number(n)) => n.as_f64().filter(|n| n.fract() == 0.0 && *n > 0.0).unwrap_or(0.0),
        _ => 0.0,
    };
    let claim_signature = str_member(msg, "devices_signature");
    let claim_present = msg.get("devices").is_some() || !claim_signature.is_empty();
    if child.is_empty() || child_id != child || device.is_empty() || relay_id.is_empty() || signature.is_empty() {
        return Ok(refused);
    }
    // THE key the message was sealed for, not one out of the frame (S17).
    let Some((_, jwk)) = recipients.iter().find(|(d, _)| *d == device) else { return Ok(refused) };
    // Here the old code read the list, and an entry without its id got one: the web draws them.
    let n = missing(&raw_list(cx))?;
    if n > 0 {
        return Ok(json!({ "verdict": "ids", "missing": n }));
    }
    if !load(cx)?.iter().any(|i| i.get("relayId").is_some_and(|r| r.is_str(&relay_id))) {
        return Ok(refused);
    }
    if !verifies(jwk, &signature, &ack_data(&device, &child_id, &relay_id)) {
        return Ok(refused);
    }
    if claim_present {
        // Half a section is an intervention, not an old state.
        if claimed == 0.0 || claim_signature.is_empty() || !verifies(jwk, &claim_signature, &size_data(&device, &child_id, &relay_id, claimed)) {
            return Ok(refused);
        }
    } else if announced(mem, cx, &device) > 0.0 {
        // 1989f: who spoke the size once does not fall silent by himself.
        return Ok(json!({ "verdict": "noSize" }));
    }
    // Booked FIRST: this very receipt is the moment the entry would otherwise go.
    if claimed > 0.0 {
        note_size(mem, cx, &device, claimed, guardians);
    }
    let mut items = load(cx)?;
    let Some(item) = items.iter_mut().find(|i| i.get("relayId").is_some_and(|r| r.is_str(&relay_id))) else { return Ok(refused) };
    let mut list = delivered(item)?;
    let mut count = Value::Null;
    if !has(&list, &device) {
        list.push(Jv::s(&device));
        count = json!(list.len());
        if let Jv::Obj(o) = item {
            o.set("deliveredTo", Jv::Arr(list));
        }
    }
    let mut out = save(cx, &items);
    out["verdict"] = json!("marked");
    out["acked"] = count;
    Ok(out)
}

/// TS `recipientsOf`: a sealed entry's frozen devices that are still guardian
/// devices; an open one's live set, final only once every roster is complete.
fn recipients_of(mem: &Relay, cx: &Context, item: &Jv, live: &[String], current: &[String], guardians: &[Roster]) -> Result<(Vec<String>, bool), CoreError> {
    if item.get("sealed").is_some_and(Jv::truthy) {
        let frozen = match item.get("sealedFor") {
            None | Some(Jv::Null) => Vec::new(),
            Some(Jv::Arr(a)) => a.clone(),
            Some(_) => return Err(type_error("(item.sealedFor ?? []).filter is not a function")),
        };
        let ids = frozen.iter().filter_map(|d| d.as_str().map(lossy)).filter(|d| current.contains(d)).collect();
        return Ok((ids, true));
    }
    Ok((live.to_vec(), rosters_complete(mem, cx, guardians)))
}

/// After a booked receipt (TS `removeIfComplete` / `logHeldEntry`): `{done, stored, text}`
/// when every device it is measured against has it, `{held}` with the reason when
/// all have it and it still waits, `null` while a device is missing.
fn settle(mem: &mut Relay, cx: &Context, relay_id: &str, live: &[String], current: &[String], guardians: &[Roster]) -> Result<Value, CoreError> {
    let items = load(cx)?;
    let Some(item) = items.iter().find(|i| i.get("relayId").is_some_and(|r| r.is_str(relay_id))) else { return Ok(Value::Null) };
    let (ids, complete) = recipients_of(mem, cx, item, live, current, guardians)?;
    // 2912x: an entry measured against NO device is never done.
    if ids.is_empty() {
        return Ok(Value::Null);
    }
    let list = delivered(item)?;
    if !ids.iter().all(|d| has(&list, d)) {
        return Ok(Value::Null);
    }
    if complete {
        let rest: Vec<Jv> = items.iter().filter(|i| !i.get("relayId").is_some_and(|r| r.is_str(relay_id))).cloned().collect();
        let mut out = save(cx, &rest);
        out["done"] = json!(ids.len());
        mem.drop_waiting(relay_id);
        return Ok(out);
    }
    let mut claimed = 0.0f64;
    for g in guardians.iter().filter(|g| !g.id.is_empty()) {
        claimed = claimed.max(announced(mem, cx, &g.id));
        for d in &g.devices {
            claimed = claimed.max(announced(mem, cx, d));
        }
    }
    Ok(json!({ "held": if claimed > 0.0 { "held_devices_missing" } else { "held_no_account_size" }, "known": ids.len() }))
}

/// TS `childGuardianStateRecipients`, `guardianRecipients`, `guardianDeviceIds`
/// and `currentGuardianDeviceIds` in one (4456ap). The anchored guardians first,
/// each followed by his devices; an id once only, the first key it came with.
/// A key counts only when it certifies itself for its id (S17 — before 4456ap
/// the reports' copy took a contact key unchecked, so a key that was not the
/// guardian's own got his envelope); for the reports such a device is held back
/// and named (3642af), never sealed for and never skipped silently.
fn guardian_devices(guardians: &str, attested: bool, keys: bool, hold_back: bool) -> Result<Value, CoreError> {
    let Some(Jv::Arr(list)) = Jv::parse(guardians) else { return Err(CoreError::Format("guardian devices: the guardians are no list".into())) };
    let text = |v: Option<&Jv>| v.and_then(Jv::as_str).map(lossy).unwrap_or_default();
    let mut ids: Vec<String> = Vec::new();
    let mut keyed: Vec<(String, Jv)> = Vec::new();
    for g in &list {
        let id = text(g.get("id"));
        if id.is_empty() {
            continue;
        }
        let devices: Vec<Jv> = match g.get(if attested { "attested" } else { "devices" }) {
            Some(Jv::Arr(a)) => a.clone(),
            _ => Vec::new(),
        };
        if keys {
            let mut take = |device: String, key: Option<&Jv>| {
                let Some(k) = key.filter(|k| k.truthy()) else { return };
                if device.is_empty() {
                    return;
                }
                let own = super::cert::self_certifying(&Jv::s(&device), k);
                match keyed.iter_mut().find(|(d, _)| *d == device) {
                    // A usable key replaces the held-back placeholder of the same device.
                    Some((_, held)) => {
                        if own && matches!(held, Jv::Null) {
                            *held = k.clone();
                        }
                    }
                    None if own => keyed.push((device, k.clone())),
                    None if hold_back => keyed.push((device, Jv::Null)),
                    None => {}
                }
            };
            take(id.clone(), g.get("key"));
            for d in &devices {
                take(text(d.get("deviceId")), d.get("key"));
            }
        } else {
            for device in std::iter::once(id.clone()).chain(devices.iter().map(|d| text(d.get("deviceId")))) {
                if !device.is_empty() && !ids.contains(&device) {
                    ids.push(device);
                }
            }
        }
    }
    Ok(if keys {
        // As text: each key keeps its members in the order the web gave them.
        let out = keyed.into_iter().map(|(d, k)| {
            let mut o = Jv::obj();
            o.set("deviceId", Jv::s(&d));
            o.set("jwk", k);
            Jv::Obj(o)
        });
        json!(Jv::Arr(out.collect()).text())
    } else {
        json!(ids)
    })
}
