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
//! the receipt and the own account size, the guardian list, its devices and
//! keys, the shelf's limit, the flush with its wake-ups, the receipt wait and
//! which packages have lost their object (part 2b-3, 3900z), the diagnosis
//! words.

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
}

/// One guardian with the devices this child knows of him (`getContactDevices`).
#[derive(Debug, Clone)]
pub struct Roster {
    pub id: String,
    pub devices: Vec<String>,
}

#[derive(Debug, Clone)]
pub enum Query {
    Missing,
    Items,
    Key { payload: Value },
    Fits { json: Option<String> },
    Pad { json: String },
    Current { payload: Value },
    Waiting { relay_id: String },
    /// TS `guardianRelayAckSignedData`.
    AckData { guardian: String, child: String, relay_id: String },
    /// TS `guardianRelayAccountSizeSignedData`.
    SizeData { guardian: String, child: String, relay_id: String, size: f64 },
    /// TS `recipientsOf` of a held entry: `{deviceIds, complete}`.
    Recipients { relay_id: String, live: Vec<String>, current: Vec<String>, guardians: Vec<Roster> },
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
            "current" => Query::Current { payload: m.required("payload")? },
            "waiting" => Query::Waiting { relay_id: m.string("relayId")? },
            "ackData" => Query::AckData { guardian: m.string("guardian")?, child: m.string("child")?, relay_id: m.string("relayId")? },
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
fn fits(json: Option<&str>) -> bool {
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

fn texts(v: &[String]) -> Jv {
    Jv::Arr(v.iter().map(|s| Jv::s(s)).collect())
}

pub fn query(mem: &Relay, cx: &Context, q: Query) -> Result<Value, CoreError> {
    Ok(match q {
        Query::Missing => json!(missing(&raw_list(cx))?),
        Query::Items => json!(Jv::Arr(load(cx)?).text()),
        Query::Key { payload } => json!(relay_key(&Jv::from_value(&payload))),
        Query::Fits { json } => json!(fits(json.as_deref())),
        Query::Pad { json } => {
            // TS `padPlaintext`: u32be length, the bytes, zeros to 2048.
            let body = json.as_bytes();
            if body.len() > guardian::PAYLOAD_LIMIT {
                return Err(CoreError::Format("Error: guardian_relay_payload_too_large".into()));
            }
            let mut out = vec![0u8; PADDED_LEN];
            out[..4].copy_from_slice(&(body.len() as u32).to_be_bytes());
            out[4..4 + body.len()].copy_from_slice(body);
            json!(crypto::b64(&out))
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
    })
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
    };
    Ok((answer, false))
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
fn settle(mem: &Relay, cx: &Context, relay_id: &str, live: &[String], current: &[String], guardians: &[Roster]) -> Result<Value, CoreError> {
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
