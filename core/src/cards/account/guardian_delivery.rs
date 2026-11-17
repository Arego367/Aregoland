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
//! 4456aq adds what the web still decided: the mark for one device, what of a
//! sister's mark is taken, what a mark stands for and what a run does with it
//! (drop, keep, serve, the marks it leaves), under which id the held profile
//! lies, the unions the family tab shows (devices, categories, the profile on
//! their way; built and unbuilt categories), whether a re-delivery goes past
//! the server, and what one sending comes to (the result, the marks, the audit).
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
    /// 4456aq — the rules the web kept. 1601: the mark for ONE device (`dev:<device>`).
    DeviceMark { id: String },
    /// 4351c: what of a sister's mark is taken — `{entry, at}` (`at` `null` = none) or `null`.
    Adoptable { item: Value },
    /// What one mark stands for: the child person and its devices to serve.
    Plan { entry: String },
    /// `drop` (nobody linked), `keep` (no key yet) or `go`, and the devices without a key.
    Verdict { devices: Vec<String>, keyed: Vec<String> },
    /// 1979d: the marks a served entry leaves.
    Keep { entry: String, missed: Vec<String>, incomplete: bool },
    /// 1601: under which id the held profile lies, or `null`.
    ProfileSource { group: String, devices: Vec<String> },
    /// 4306c: a re-delivery older than the server's window goes past it (`stamp` = the web's `Date.parse`, `null` = none).
    PastServer { redelivery: bool, stamp: Option<f64>, now: f64 },
    /// 1979c: what one sending comes to.
    Outcome { o: Value },
    /// 1979c: the devices a setting is still on its way to — a held package past its grace, or a mark.
    DevicesWaiting { devices: Vec<String>, now: f64 },
    /// 1979e: the categories still on their way — `{categories}`, or `{ask: "held"}` for the held categories.
    CategoriesWaiting { devices: Vec<String>, now: f64, held: Option<Vec<String>> },
    /// 1979e: whether the profile is still on its way.
    ProfileWaiting { group: String, devices: Vec<String>, now: f64 },
    /// 1979e: the categories a marked device still has to receive — built or not.
    HeldCategories { group: String, aliases: Vec<String>, mirror_keys: Vec<String>, rewards: Option<String> },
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
                // 4456bp: the mirror's categories are the core's own (no longer handed in).
                mirror_keys: super::guardian_mirror::MIRROR_SETTING_KEYS.iter().map(|k| (*k).to_string()).collect(),
                rewards: m.opt_string("rewards")?,
            },
            "deviceMark" => Query::DeviceMark { id: m.string("id")? },
            "adoptable" => Query::Adoptable { item: m.opt_value("item")?.unwrap_or(Value::Null) },
            "plan" => Query::Plan { entry: m.string("entry")? },
            "verdict" => Query::Verdict { devices: m.strings("devices")?, keyed: m.strings("keyed")? },
            "keep" => Query::Keep { entry: m.string("entry")?, missed: m.strings("missed")?, incomplete: m.bool("incomplete")? },
            "profileSource" => Query::ProfileSource { group: m.string("group")?, devices: m.strings("devices")? },
            "pastServer" => Query::PastServer { redelivery: m.bool("redelivery")?, stamp: m.opt_number("stamp")?, now: m.number("now")? },
            "outcome" => Query::Outcome { o: m.required("o")? },
            "devicesWaiting" => Query::DevicesWaiting { devices: m.strings("devices")?, now: m.number("now")? },
            "categoriesWaiting" => Query::CategoriesWaiting { devices: m.strings("devices")?, now: m.number("now")?, held: m.opt_strings("held")? },
            "profileWaiting" => Query::ProfileWaiting { group: m.string("group")?, devices: m.strings("devices")?, now: m.number("now")? },
            "heldCategories" => Query::HeldCategories {
                group: m.string("group")?,
                aliases: m.strings("aliases")?,
                // 4456bp: the mirror's categories are the core's own (no longer handed in).
                mirror_keys: super::guardian_mirror::MIRROR_SETTING_KEYS.iter().map(|k| (*k).to_string()).collect(),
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
        Query::DeviceMark { id } => json!(format!("{DEVICE_PREFIX}{id}")),
        Query::Adoptable { item } => {
            let entry = item.get("entry").and_then(Value::as_str).unwrap_or_default();
            if entry.is_empty() || marks(cx).iter().any(|m| m == entry) {
                Value::Null
            } else {
                let at = item.get("at").and_then(Value::as_str).filter(|a| !a.is_empty());
                json!({ "entry": entry, "at": at })
            }
        }
        Query::Plan { entry } => {
            let (group, devices) = match entry.strip_prefix(DEVICE_PREFIX).filter(|d| !d.is_empty()) {
                // 1601: one device — served while it is linked (`dev:` alone names none: a child mark).
                Some(device) => (group_of(cx, device), if children(cx).iter().any(|c| c.get("childId").is_some_and(|x| x.is_str(device))) { vec![device.to_string()] } else { Vec::new() }),
                None => (entry.clone(), devices_of(cx, &entry)),
            };
            json!({ "group": group, "devices": devices })
        }
        Query::Verdict { devices, keyed } => {
            let missed: Vec<&String> = devices.iter().filter(|d| !keyed.contains(d)).collect();
            let verdict = if devices.is_empty() {
                "drop"
            } else if !devices.iter().any(|d| keyed.contains(d)) {
                "keep"
            } else {
                "go"
            };
            json!({ "verdict": verdict, "missed": missed })
        }
        Query::Keep { entry, missed, incomplete } => {
            if incomplete {
                json!([entry])
            } else {
                let mut out: Vec<String> = Vec::new();
                for id in missed {
                    let e = format!("{DEVICE_PREFIX}{id}");
                    if !out.contains(&e) {
                        out.push(e);
                    }
                }
                json!(out)
            }
        }
        Query::ProfileSource { group, devices } => profile_source(cx, &group, &devices).map_or(Value::Null, |s| json!(s)),
        // 4306c: the server refuses a stamp older than five minutes; the window keeps one minute's margin.
        Query::PastServer { redelivery, stamp, now } => json!(redelivery && stamp.is_some_and(|t| (now - t).is_finite() && now - t > SERVER_STAMP_WINDOW_MS)),
        Query::Outcome { o } => outcome(&o)?,
        Query::DevicesWaiting { devices, now } => {
            let mut out = waiting_devices(cx, &devices, now)?;
            for id in awaiting(cx, &devices) {
                if !out.contains(&id) {
                    out.push(id);
                }
            }
            json!(out)
        }
        Query::CategoriesWaiting { devices, now, held } => {
            let mut out: Vec<String> = waiting_keys(cx, &devices, "setting:", now)?.into_iter().map(|k| k["setting:".len()..].to_string()).collect();
            if !awaiting(cx, &devices).is_empty() {
                // 1979e: a marked device got NOTHING yet — every held category is on its way to it.
                let Some(held) = held else { return Ok(json!({ "ask": "held" })) };
                for k in held {
                    if !out.contains(&k) {
                        out.push(k);
                    }
                }
            }
            json!({ "categories": out })
        }
        Query::ProfileWaiting { group, devices, now } => {
            let held = waiting_keys(cx, &devices, "childprofile:", now)?;
            if devices.iter().any(|id| held.contains(&format!("childprofile:{id}"))) {
                json!(true)
            } else if awaiting(cx, &devices).is_empty() {
                json!(false)
            } else {
                // 1979e: a marked device, while a profile is held here — for it none was ever queued.
                let profiles = crate::cards::people::family::profiles(cx);
                json!(profile_source(cx, &group, &devices).is_some_and(|s| profiles.get(&s).is_some_and(Jv::truthy)))
            }
        }
        Query::HeldCategories { group, aliases, mirror_keys, rewards } => {
            let built = payloads(cx, &group, &aliases, &mirror_keys, rewards);
            let mut out: Vec<String> = Vec::new();
            let names = built["payloads"].as_array().into_iter().flatten().filter_map(|p| p["kategorie"].as_str()).chain(built["unbuilt"].as_array().into_iter().flatten().filter_map(Value::as_str));
            for k in names {
                if !out.iter().any(|x| x == k) {
                    out.push(k.to_string());
                }
            }
            json!(out)
        }
    })
}

/// 4306c: the server refuses a stamp older than five minutes; past four the request is left out.
const SERVER_STAMP_WINDOW_MS: f64 = 4.0 * 60_000.0;

/// 1601: the held profile's id — the child person's when one stands there
/// (even an empty one), else the first device that holds one.
fn profile_source(cx: &Context, group: &str, devices: &[String]) -> Option<String> {
    let profiles = crate::cards::people::family::profiles(cx);
    if profiles.get(group).is_some_and(|p| !matches!(p, Jv::Null)) {
        return Some(group.to_string());
    }
    devices.iter().find(|id| profiles.get(id).is_some_and(Jv::truthy)).cloned()
}

/// The delivery queue's packages past their grace (card 2 part `guardianOutbox`).
fn waiting_devices(cx: &Context, devices: &[String], now: f64) -> Result<Vec<String>, CoreError> {
    let v = super::guardian_outbox::query(cx, super::guardian_outbox::Query::Waiting { devices: devices.to_vec(), prefix: "setting:".into(), keys_only: false, now: Some(now) })?;
    Ok(v["devices"].as_array().into_iter().flatten().filter_map(Value::as_str).map(String::from).collect())
}

fn waiting_keys(cx: &Context, devices: &[String], prefix: &str, now: f64) -> Result<Vec<String>, CoreError> {
    let v = super::guardian_outbox::query(cx, super::guardian_outbox::Query::Waiting { devices: devices.to_vec(), prefix: prefix.into(), keys_only: true, now: Some(now) })?;
    Ok(v.as_array().into_iter().flatten().filter_map(Value::as_str).map(String::from).collect())
}

/// 1979c: what one sending comes to — every device that can still get it marked
/// (unless held off), the audit note once anything went out.
fn outcome(o: &Value) -> Result<Value, CoreError> {
    let list = |k: &str| -> Vec<Value> { o.get(k).and_then(Value::as_array).cloned().unwrap_or_default() };
    let num = |k: &str| o.get(k).and_then(Value::as_f64).ok_or_else(|| CoreError::Format(format!("guardian delivery outcome: no `{k}`")));
    let flag = |k: &str| o.get(k).and_then(Value::as_bool).unwrap_or(false);
    let (keyless, failed) = (list("keyless"), list("failed"));
    let undelivered: Vec<Value> = keyless.iter().chain(failed.iter()).cloned().collect();
    let delivered = num("delivered")?;
    Ok(json!({
        "result": {
            "delivered": crate::jsv::jv::num_value(delivered),
            "targets": crate::jsv::jv::num_value(num("targets")?),
            "keylessDevices": keyless,
            "missingKey": flag("payload") && !flag("anyKey"),
            "undeliveredDevices": undelivered,
            "refusedDevices": list("refused"),
            "refusalCode": o.get("refusalCode").cloned().unwrap_or(Value::Null),
        },
        "mark": if flag("hold") { undelivered.clone() } else { Vec::new() },
        "audit": delivered > 0.0,
    }))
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
