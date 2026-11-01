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
//! What stays on the web: drawing a fresh relay id (in the old order of the
//! random draws), sealing (card 10's, with the certified seal key), the
//! guardian list and keys, the shelf's limit, the flush with its receipts and
//! wake-ups and which packages have lost their object (part 2b-2, 3900v), the
//! diagnosis words.

use serde_json::{json, Value};

use crate::crypto::{self, P256Secret};
use crate::doors::keys;
use crate::formats::guardian;
use crate::js::js_string;
use crate::jsv::jv::{lossy, Jv};
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

/// The plaintext of every envelope (`PADDED_LEN`).
pub const PADDED_LEN: usize = guardian::PADDED_LEN;
/// What the outbox adds to a payload before it is sealed (`OUTBOX_FIELDS_RESERVE`).
const OUTBOX_FIELDS_RESERVE: usize = ",\"child_id\":\"\",\"relay_id\":\"\"".len() + 64 + 24;
/// Kept free on the shelf for the child's own packages (`RESERVE_CHARS`).
const RESERVE_CHARS: f64 = 32.0 * 1024.0;

#[derive(Debug, Clone)]
pub enum Query {
    Missing,
    Items,
    Key { payload: Value },
    Fits { json: Option<String> },
    Pad { json: String },
    Current { payload: Value },
    Waiting { relay_id: String },
}

#[derive(Debug, Clone)]
pub enum Action {
    Migrate { ids: Vec<String> },
    Queue { payload: Jv, relay_id: String, sealed: Option<Vec<String>>, sealed_for: Option<Vec<String>>, unsealed_for: Option<Vec<String>>, shelf_max: f64 },
    Drop,
    Open { jwk: Jv, device_id: String, sealed: Value },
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

pub fn query(cx: &Context, q: Query) -> Result<Value, CoreError> {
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
        Query::Waiting { relay_id } => match load(cx)?.iter().find(|i| i.get("relayId").is_some_and(|r| r.is_str(&relay_id))) {
            Some(i) => {
                let unsealed = match i.get("unsealedFor") {
                    None | Some(Jv::Null) => 0,
                    other => length(other, "unsealedFor")?,
                };
                json!({ "reached": length(i.get("deliveredTo"), "deliveredTo")? > 0, "unsealed": unsealed })
            }
            None => Value::Null,
        },
    })
}

pub fn act(cx: &Context, a: Action) -> Result<(Value, bool), CoreError> {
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
    };
    Ok((answer, false))
}
