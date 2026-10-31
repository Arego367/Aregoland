//! A guardian's setting sent to every device of the child, and its
//! re-delivery (card 2.5.20, 3642o guardian side part 1d, 3900l), moved into
//! the core from `src/app/lib/guardian-settings-send.ts` (the refusals that
//! end a delivery, the one time of a sending, the server request and the held
//! package each device gets) and `src/app/lib/child-settings-resend.ts` (the
//! marks `<child>` and `dev:<device>`, which devices still wait, the payloads
//! built from the guardian's mirror with their set times, the marks a run
//! keeps).
//!
//! **Start module** (card 0.134.5), beside `guardianAdmission`: the family
//! tab and the backoff driver ask from the first screen.
//!
//! What stays on the web: sealing (card 10's, with the certified seal key),
//! signing, the server request itself, the held-package outbox (part 2), the
//! audit note (part 4), the run's order and its one-at-a-time latch; and
//! what other parts answer — the child's aliases (part 3), the mirror's
//! categories (part 2), the weekly reward read strictly (card 5). The linked
//! children are card 4's, read here.

use serde_json::{json, Value};

use crate::doors::keys;
use crate::js::{iso, parse_iso};
use crate::jsv::jv::{lossy, Jv};
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

use super::guardian_admission::fsk_field;

/// The server refusals that cannot heal by trying again (1979c, 2943 D5).
pub const FINAL_REFUSALS: [&str; 7] = [
    "child_not_found",
    "not_guardian",
    "child_self_verified",
    "fsk_level_invalid",
    "invalid_signature",
    "guardian_not_confirmed",
    "device_not_verified",
];

/// A mark that means one device only (`DEVICE_PREFIX`).
const DEVICE_PREFIX: &str = "dev:";

#[derive(Debug, Clone)]
pub enum Query {
    FinalRefusal { code: String },
    Stamp { at: Option<String> },
    Forms { guardian_id: String, child_id: String, kategorie: String, aktion: String, payload: String, signature: String, timestamp: String, extra: Option<Value>, format: f64, head_signature: String, devices: Vec<String> },
    Marks,
    Awaiting { devices: Vec<String> },
    DevicesOf { group: String },
    GroupOf { device: String },
    HeldRewards { group: String },
    Payloads { group: String, aliases: Vec<String>, mirror_keys: Vec<String>, rewards: Option<String> },
}

#[derive(Debug, Clone)]
pub enum Action {
    Mark { entry: String },
    Settle { pending: Vec<String>, remaining: Vec<String> },
}

impl Query {
    pub fn from_value(v: Value) -> Result<Query, String> {
        let (q, mut m) = Members::tagged(v, "q", "guardian delivery question")?;
        let out = match q.as_str() {
            "finalRefusal" => Query::FinalRefusal { code: m.string("code")? },
            "stamp" => Query::Stamp { at: m.opt_string("at")? },
            "forms" => Query::Forms {
                guardian_id: m.string("guardianId")?,
                child_id: m.string("childId")?,
                kategorie: m.string("kategorie")?,
                aktion: m.string("aktion")?,
                payload: m.string("payloadEncrypted")?,
                signature: m.string("signature")?,
                timestamp: m.string("timestamp")?,
                extra: m.opt_value("extra")?.filter(|e| !e.is_null()),
                format: m.number("format")?,
                head_signature: m.string("headSignature")?,
                devices: m.strings("devices")?,
            },
            "marks" => Query::Marks,
            "awaiting" => Query::Awaiting { devices: m.strings("devices")? },
            "devicesOf" => Query::DevicesOf { group: m.string("group")? },
            "groupOf" => Query::GroupOf { device: m.string("device")? },
            "heldRewards" => Query::HeldRewards { group: m.string("group")? },
            "payloads" => Query::Payloads {
                group: m.string("group")?,
                aliases: m.strings("aliases")?,
                mirror_keys: m.strings("mirrorKeys")?,
                rewards: m.opt_string("rewards")?,
            },
            other => return Err(format!("guardian delivery question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

impl Action {
    pub fn from_value(v: Value) -> Result<Action, String> {
        let (op, mut m) = Members::tagged(v, "op", "guardian delivery action")?;
        let out = match op.as_str() {
            "mark" => Action::Mark { entry: m.string("entry")? },
            "settle" => Action::Settle { pending: m.strings("pending")?, remaining: m.strings("remaining")? },
            other => return Err(format!("guardian delivery action: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

fn get(cx: &Context, key: &crate::doors::LocalKey) -> Option<String> {
    cx.store.get(key).ok().flatten().and_then(|b| String::from_utf8(b).ok())
}

// ── the marks ───────────────────────────────────────────────────────────────

/// TS `readList`: the texts of a stored list, empty ones left out.
fn marks(cx: &Context) -> Vec<String> {
    let Some(raw) = get(cx, &keys::AREGOLAND_CHILD_RESEND_PENDING).filter(|r| !r.is_empty()) else { return Vec::new() };
    match Jv::parse(&raw) {
        Some(Jv::Arr(a)) => a.iter().filter_map(|x| x.as_str().filter(|s| !s.is_empty()).map(lossy)).collect(),
        _ => Vec::new(),
    }
}

/// TS `writeList`: `writeLocalList` (an empty list drops the key); `true` = stored.
fn write_marks(cx: &Context, ids: &[String]) -> bool {
    if ids.is_empty() {
        let _ = cx.store.remove(&keys::AREGOLAND_CHILD_RESEND_PENDING);
        return true;
    }
    cx.store.put(&keys::AREGOLAND_CHILD_RESEND_PENDING, json!(ids).to_string().as_bytes()).is_ok()
}

// ── the linked children (card 4's) ──────────────────────────────────────────

fn children(cx: &Context) -> Vec<Jv> {
    crate::cards::people::family::children(cx)
}

fn text(v: Option<&Jv>) -> Option<String> {
    v.and_then(Jv::as_str).map(lossy)
}

/// TS `groupIdOfDevice`: `c?.groupId ?? id` — a stored `""` stays.
fn group_of(cx: &Context, device: &str) -> String {
    match children(cx).iter().find(|c| text(c.get("childId")).as_deref() == Some(device)) {
        Some(c) => match c.get("groupId") {
            None | Some(Jv::Null) => device.to_string(),
            Some(g) => g.as_str().map(lossy).unwrap_or_else(|| g.text()),
        },
        None => device.to_string(),
    }
}

/// TS `deviceIdsOf`: `(c.groupId ?? c.childId) === group`.
fn devices_of(cx: &Context, group: &str) -> Vec<String> {
    children(cx)
        .iter()
        .filter(|c| match c.get("groupId") {
            None | Some(Jv::Null) => c.get("childId").is_some_and(|x| x.is_str(group)),
            Some(g) => g.is_str(group),
        })
        .filter_map(|c| text(c.get("childId")))
        .collect()
}

fn awaiting(cx: &Context, devices: &[String]) -> Vec<String> {
    let pending = marks(cx);
    if pending.is_empty() {
        return Vec::new();
    }
    let mut out: Vec<String> = Vec::new();
    for id in devices {
        let marked = pending.contains(&format!("{DEVICE_PREFIX}{id}")) || pending.contains(&group_of(cx, id));
        if marked && !out.contains(id) {
            out.push(id.clone());
        }
    }
    out
}

// ── the payloads from the guardian's mirror ─────────────────────────────────

/// The mirror's entry for this child: under its group id, else under the
/// first of its devices that holds one (1601). Anything else is `{}`.
fn held(cx: &Context, group: &str) -> Jv {
    let Some(map) = Jv::parse(get(cx, &keys::AREGOLAND_CHILD_GUARDIAN_SETTINGS).as_deref().unwrap_or("{}")) else { return Jv::Obj(Jv::obj()) };
    if !matches!(map, Jv::Obj(_) | Jv::Arr(_)) {
        return Jv::Obj(Jv::obj());
    }
    let entry = match map.get(group).filter(|e| **e != Jv::Null) {
        Some(e) => Some(e.clone()),
        None => devices_of(cx, group).iter().filter_map(|id| map.get(id)).find(|e| e.truthy()).cloned(),
    };
    match entry {
        Some(e @ (Jv::Obj(_) | Jv::Arr(_))) => e,
        _ => Jv::Obj(Jv::obj()),
    }
}

struct Built {
    payloads: Vec<Value>,
    built: Vec<String>,
}

impl Built {
    fn push(&mut self, set_at: Option<&Jv>, kategorie: &str, payload: String, extra: Option<Value>) {
        let mut p = json!({ "kategorie": kategorie, "payload": payload });
        if let Some(e) = extra {
            p["extra"] = e;
        }
        // 2950e: the moment the guardian SET it, when it reads as a time.
        if let Some(Jv::Str(s)) = set_at.and_then(|a| a.get(kategorie)) {
            if parse_iso(&lossy(s)).is_some() {
                p["at"] = json!(lossy(s));
            }
        }
        self.payloads.push(p);
        if !self.built.iter().any(|b| b == kategorie) {
            self.built.push(kategorie.to_string());
        }
    }
}

/// TS `buildSettingPayloads` (1979d/e).
fn payloads(cx: &Context, group: &str, aliases: &[String], mirror_keys: &[String], rewards: Option<String>) -> Value {
    let held = held(cx, group);
    let set_at = held.get("_at").filter(|a| a.is_obj() || matches!(a, Jv::Arr(_)));
    let mut b = Built { payloads: Vec::new(), built: Vec::new() };
    let truthy_text = |k: &str| match held.get(k) {
        Some(Jv::Str(s)) if !s.is_empty() => Some(lossy(s)),
        _ => None,
    };
    let object_text = |k: &str| held.get(k).filter(|v| v.truthy() && matches!(v, Jv::Obj(_) | Jv::Arr(_))).map(Jv::text);
    let boolean = |k: &str| match held.get(k) {
        Some(Jv::Bool(v)) => Some(v.to_string()),
        _ => None,
    };
    if let Some(v) = truthy_text("language") { b.push(set_at, "language", v, None) }
    if let Some(v) = truthy_text("start_screen") { b.push(set_at, "start_screen", v, None) }
    if let Some(v) = object_text("notifications") { b.push(set_at, "notifications", v, None) }
    if let Some(v) = object_text("quiet_hours") { b.push(set_at, "quiet_hours", v, None) }
    if let Some(v) = boolean("room_likes") { b.push(set_at, "room_likes", v, None) }
    if let Some(v) = boolean("call_votes") { b.push(set_at, "call_votes", v, None) }
    if let Some(v) = truthy_text("world") { b.push(set_at, "world", v, None) }
    if let Some(v) = boolean("allow_links") { b.push(set_at, "allow_links", v, None) }
    if let Some(v) = boolean("space_search") { b.push(set_at, "space_search", v, None) }
    if let Some(v) = boolean("strangers") { b.push(set_at, "strangers", v, None) }
    // 2944q: read by card 5 as strictly as the child reads it — on the web.
    if let Some(p) = rewards {
        b.push(set_at, "rewards", p, None);
    }
    // 1601/2990: the level with its set time; an old 12 counts as done.
    if let Some(fsk @ (Jv::Obj(_) | Jv::Arr(_))) = held.get("fsk").filter(|f| f.truthy()) {
        let level = fsk.get("level");
        let ts = fsk.get("ts");
        let guardian_level = matches!(level, Some(Jv::Num(n)) if *n == 0.0 || *n == 6.0);
        match (guardian_level, ts) {
            (true, Some(Jv::Str(t))) if !t.is_empty() => {
                let Some(Jv::Num(n)) = level else { unreachable!() };
                let n = if *n == 0.0 { 0.0 } else { *n };
                let mut o = Jv::obj();
                o.set("level", Jv::Num(n));
                o.set("ts", Jv::Str(t.clone()));
                b.push(set_at, "fsk", Jv::Obj(o).text(), Some(json!({ "fsk_level": crate::jsv::jv::num_value(n) })));
            }
            _ if matches!(level, Some(Jv::Num(n)) if *n == 12.0) => b.built.push("fsk".to_string()),
            _ => {}
        }
    }
    let mut incomplete = false;
    let mut unbuilt: Vec<String> = Vec::new();
    for k in mirror_keys {
        if held.get(k).is_some_and(|v| *v != Jv::Null) && !b.built.contains(k) {
            incomplete = true;
            unbuilt.push(k.clone());
        }
    }
    // The house list lies apart (2.5.18); a stamp without a list is „no list".
    match Jv::parse(get(cx, &keys::AREGOLAND_CHILD_VISIBLE_SPACES).as_deref().unwrap_or("{}")) {
        None => incomplete = true,
        Some(map) => {
            let ids = if matches!(map, Jv::Obj(_) | Jv::Arr(_)) {
                aliases.iter().filter_map(|a| map.get(a)).find(|v| **v != Jv::Null).cloned()
            } else {
                None
            };
            match ids {
                Some(list @ Jv::Arr(_)) => b.push(set_at, "visible_spaces", list.text(), None),
                Some(_) => {
                    incomplete = true;
                    unbuilt.push("visible_spaces".to_string());
                }
                None => {
                    if let Some(Jv::Str(s)) = set_at.and_then(|a| a.get("visible_spaces")) {
                        if !s.is_empty() {
                            b.push(set_at, "visible_spaces", "null".to_string(), None);
                        }
                    }
                }
            }
        }
    }
    json!({ "payloads": b.payloads, "incomplete": incomplete, "unbuilt": unbuilt })
}

// ── the sending's forms ─────────────────────────────────────────────────────

#[allow(clippy::too_many_arguments)]
fn forms(guardian_id: &str, child_id: &str, kategorie: &str, aktion: &str, payload: &str, signature: &str, timestamp: &str, extra: Option<&Value>, format: f64, head_signature: &str, devices: &[String]) -> Value {
    let mut body = Jv::obj();
    body.set("guardian_id", Jv::s(guardian_id));
    body.set("child_id", Jv::s(child_id));
    body.set("kategorie", Jv::s(kategorie));
    body.set("aktion", Jv::s(aktion));
    body.set("payload_encrypted", Jv::s(payload));
    body.set("signature", Jv::s(signature));
    body.set("timestamp", Jv::s(timestamp));
    if let Some(Value::Object(e)) = extra {
        for (k, v) in e {
            body.set(k, Jv::from_value(v));
        }
    }
    let fsk_level = extra.and_then(|e| e.get("fsk_level"));
    let mut frame = Jv::obj();
    frame.set("type", Jv::s("child_settings_update"));
    frame.set("guardian_id", Jv::s(guardian_id));
    frame.set("child_id", Jv::s(child_id));
    frame.set("kategorie", Jv::s(kategorie));
    frame.set("aktion", Jv::s(aktion));
    frame.set("payload_encrypted", Jv::s(payload));
    frame.set("signature", Jv::s(signature));
    frame.set("timestamp", Jv::s(timestamp));
    if !fsk_field(fsk_level).is_empty() {
        frame.set("fsk_level", Jv::from_value(fsk_level.unwrap()));
    }
    frame.set("format", Jv::Num(format));
    frame.set("head_signature", Jv::s(head_signature));
    frame.set("head_devices", Jv::Arr(devices.iter().map(|d| Jv::s(d)).collect()));
    json!({ "body": Jv::Obj(body).text(), "frame": Jv::Obj(frame).text() })
}

pub fn query(cx: &Context, q: Query) -> Result<Value, CoreError> {
    Ok(match q {
        Query::FinalRefusal { code } => json!(FINAL_REFUSALS.contains(&code.as_str())),
        // 1375h: one time for the whole sending — the caller's when it reads as a time.
        Query::Stamp { at } => json!(at.filter(|a| parse_iso(a).is_some()).unwrap_or_else(|| iso(cx.clock.now()))),
        Query::Forms { guardian_id, child_id, kategorie, aktion, payload, signature, timestamp, extra, format, head_signature, devices } => {
            forms(&guardian_id, &child_id, &kategorie, &aktion, &payload, &signature, &timestamp, extra.as_ref(), format, &head_signature, &devices)
        }
        Query::Marks => json!(marks(cx)),
        Query::Awaiting { devices } => json!(awaiting(cx, &devices)),
        Query::DevicesOf { group } => json!(devices_of(cx, &group)),
        Query::GroupOf { device } => json!(group_of(cx, &device)),
        Query::HeldRewards { group } => held(cx, &group).get("rewards").map_or(Value::Null, Jv::to_value),
        Query::Payloads { group, aliases, mirror_keys, rewards } => payloads(cx, &group, &aliases, &mirror_keys, rewards),
    })
}

/// Every action answers `{answer, notices}` — the web sends its change notice that often.
pub fn act(cx: &Context, a: Action) -> Result<(Value, bool), CoreError> {
    let (answer, notices) = match a {
        Action::Mark { entry } => {
            if entry.is_empty() {
                (json!(false), 0)
            } else {
                let ids = marks(cx);
                if ids.contains(&entry) {
                    (json!(true), 0)
                } else {
                    let mut next = ids;
                    next.push(entry);
                    (json!(write_marks(cx, &next)), 1)
                }
            }
        }
        // 2943 D12: marks written while the run awaited are not the run's to drop.
        Action::Settle { pending, mut remaining } => {
            for added in marks(cx) {
                if !pending.contains(&added) && !remaining.contains(&added) {
                    remaining.push(added);
                }
            }
            (json!(write_marks(cx, &remaining)), 1)
        }
    };
    Ok((json!({ "answer": answer, "notices": notices }), notices > 0))
}
