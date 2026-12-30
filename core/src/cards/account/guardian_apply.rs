//! A guardian's setting taken over on the child device (card 2.5.8, 3642o
//! guardian side part 1b, 3900f), moved into the core from
//! `src/app/lib/guardian-settings.ts` (`applyGuardianSetting`: which payload
//! each category understands, what it writes, whether the effective value
//! changed, the 12 bar, the FSK order with its stale guard and the last
//! delivered level, the quiet windows' bounds, the strict end of a category),
//! `src/app/lib/guardian-settings-crypto.ts` (opening the sealed payload,
//! on `formats::guardian`; sealing stays with card 10's `cross_owner`, which
//! picks the certified seal key) and the age rule of `src/app/lib/child-safe-defaults.ts`.
//!
//! **Start module** (card 0.134.5), beside `guardianLock`: the inbox listener
//! applies a guardian's package from its start.
//!
//! What stays on the web: what other cards hold is written there with the
//! value decided here — the language load (`setLanguage`), the notification
//! switches merged into card 0's record, the guardian's quiet hours (card 0),
//! the age level (card 0's `applyGuardianFsk`), the weekly reward (card 5) —
//! and the notices, sent in the order given here. The store's refusal counter
//! (1445) and the lock memo after a real take-over stay with the web's call,
//! because the web's own writes count — since 4456at the web only reports
//! whether a write was refused meanwhile, and what that comes to (not applied,
//! no lock) is decided here (`settle`), as are the lists the guardian side
//! offers (`lists`: the start screens, the default switches, the categories),
//! the facts each category needs (`factNames`) and the four switches over the
//! device's own record (`mergeNotif`); since 4456bp also what „safest settings" means for a
//! child (`safeChild`: every notification switch off, no caller name, no chat
//! preview, every push trigger card 5 names off) and the reset's order
//! (`resetOrder`, strangers' requests blocked only from 12).

use serde_json::{json, Value};

use super::guardian_lock::{category_self_determined, Io};
use crate::cards::app::fsk::{is_guardian_fsk_locked, is_stale_guardian_fsk};
use crate::crypto::P256Secret;
use crate::doors::keys;
use crate::formats::guardian::{self as fg, Setting};
use crate::js::{js_number, js_string};
use crate::jsv::jv::{lossy, num_value, Jv, U16};
use crate::jsv::text::trim;
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

/// The start screens a guardian may choose (`START_SCREENS`).
pub const START_SCREENS: [&str; 7] = ["dashboard", "menschen", "calendar", "spaces", "discover", "world", "cloud"];

/// The levels a guardian may set (`GUARDIAN_FSK_LEVELS`, 2990).
const GUARDIAN_FSK_LEVELS: [f64; 2] = [0.0, 6.0];

/// The strict end of each category that has one (`GUARDIAN_SAFE_STATE`, 1979f).
pub const SAFE_STATE: [(&str, &str); 8] = [
    ("allow_links", "false"),
    ("room_likes", "false"),
    ("call_votes", "false"),
    ("space_search", "false"),
    ("strangers", "false"),
    ("world", "off"),
    ("visible_spaces", "[]"),
    ("fsk", "0"),
];

/// From this level the child decides its own contacts (`SELF_DETERMINATION_FSK`).
const SELF_DETERMINATION_FSK: f64 = 12.0;

/// `SAFE_CHILD_NOTIF`'s members, in its order: every switch off.
const SAFE_CHILD_NOTIF_FIELDS: [&str; 18] = [
    "push", "messages", "calls", "sounds", "reminderTitle", "widgetTitles", "contact", "calendar", "task", "list", "files", "moments",
    "family", "spaces", "reminders", "nest", "taskNudges", "requestActions",
];

const QUIET_WINDOWS_MAX: usize = 20;

/// What the web read for one apply; only the category's own fact is asked.
#[derive(Debug, Clone, Default)]
pub struct Facts {
    /// `isChildSelfDetermined()`.
    pub self_determined: bool,
    /// `LANGUAGE_CODES` (language).
    pub languages: Vec<String>,
    /// `START_SCREENS.filter(isScreenFskBlocked)` (start_screen).
    pub blocked_screens: Vec<String>,
    /// `JSON.stringify(loadGuardianQuietHours())` (quiet_hours).
    pub quiet: Option<String>,
    /// `loadFsk()` (fsk).
    pub fsk: Option<Value>,
}

impl Facts {
    fn from_value(v: Value) -> Result<Facts, String> {
        let mut m = Members::object(v, "guardian apply facts")?;
        let f = Facts {
            self_determined: m.bool("self")?,
            languages: m.opt_list("languages")?.map(strings).transpose()?.unwrap_or_default(),
            blocked_screens: m.opt_list("blockedScreens")?.map(strings).transpose()?.unwrap_or_default(),
            quiet: m.opt_string("quiet")?,
            fsk: m.opt_value("fsk")?.filter(|v| !v.is_null()),
        };
        m.done()?;
        Ok(f)
    }
}

fn strings(list: Vec<Value>) -> Result<Vec<String>, String> {
    list.into_iter().map(|v| v.as_str().map(str::to_string).ok_or_else(|| "guardian apply: a non-text in a list".to_string())).collect()
}

#[derive(Debug, Clone)]
pub enum Query {
    SafeState { kategorie: String },
    SafeDefaults { level: f64 },
    /// The start screens a guardian may choose, the guardian side's default
    /// switches, the categories a guardian may set (4456at).
    Lists,
    /// The facts one category's apply needs, by name, in order.
    FactNames { kategorie: String },
    /// What one apply comes to (`result` as JSON text; `rejected` = the store
    /// refused a write meanwhile, `last` its kind).
    Settle { result: String, rejected: bool, last: Option<String> },
    /// The four switches over the device's own settings (both JSON text).
    MergeNotif { current: String, switches: String },
    /// What „safest settings" means for a child (4456bp), JSON text; the push
    /// triggers are card 5's names, every one off.
    SafeChild { trigger_keys: Vec<String> },
    /// The reset's order at an age level.
    ResetOrder { level: f64 },
}

#[derive(Debug, Clone)]
pub enum Action {
    Apply { kategorie: String, payload: String, facts: Facts },
    Open { device_id: String, jwk: Jv, payload: String },
}

impl Query {
    pub fn from_value(v: Value) -> Result<Query, String> {
        let (q, mut m) = Members::tagged(v, "q", "guardian apply question")?;
        let out = match q.as_str() {
            "safeState" => Query::SafeState { kategorie: m.string("kategorie")? },
            "safeDefaults" => Query::SafeDefaults { level: m.number("level")? },
            "lists" => Query::Lists,
            "factNames" => Query::FactNames { kategorie: m.string("kategorie")? },
            "settle" => Query::Settle { result: m.string("result")?, rejected: m.bool("rejected")?, last: m.opt_string("last")? },
            "safeChild" => Query::SafeChild { trigger_keys: m.strings("triggerKeys")? },
            "resetOrder" => Query::ResetOrder { level: m.number("level")? },
            "mergeNotif" => Query::MergeNotif { current: m.string("current")?, switches: m.string("switches")? },
            other => return Err(format!("guardian apply question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

impl Action {
    pub fn from_value(v: Value) -> Result<Action, String> {
        let (op, mut m) = Members::tagged(v, "op", "guardian apply action")?;
        let jwk = |m: &mut Members| -> Result<Jv, String> { Jv::parse(&m.string("jwk")?).ok_or_else(|| "guardian apply: `jwk` is no JSON text".to_string()) };
        let out = match op.as_str() {
            "apply" => Action::Apply { kategorie: m.string("kategorie")?, payload: m.string("payload")?, facts: Facts::from_value(m.required("facts")?)? },
            "open" => Action::Open { device_id: m.string("deviceId")?, jwk: jwk(&mut m)?, payload: m.string("payload")? },
            other => return Err(format!("guardian apply action: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

// ── the result ──────────────────────────────────────────────────────────────

/// `GuardianApplyResult` and what the web still has to do for it.
struct Outcome {
    result: Value,
    effect: Value,
    events: Vec<&'static str>,
}

fn not_understood() -> Outcome {
    Outcome { result: json!({ "applied": false, "changed": false, "unknown": true }), effect: Value::Null, events: Vec::new() }
}

fn acked_only() -> Outcome {
    Outcome { result: json!({ "applied": true, "changed": false, "ignored": true }), effect: Value::Null, events: Vec::new() }
}

fn applied(changed: bool) -> Outcome {
    Outcome { result: json!({ "applied": true, "changed": changed }), effect: Value::Null, events: Vec::new() }
}

impl Outcome {
    fn effect(mut self, effect: Value) -> Outcome {
        self.effect = effect;
        self
    }
    fn event(mut self, name: &'static str) -> Outcome {
        self.events.push(name);
        self
    }
}

// ── the reads ───────────────────────────────────────────────────────────────

fn u16(s: &str) -> U16 {
    s.encode_utf16().collect()
}

/// `(payload ?? "").trim()`.
fn trimmed(payload: &str) -> String {
    lossy(trim(&u16(payload)))
}

/// `localStorage.getItem(key) === value`.
fn stored_is(io: &Io, key: &crate::doors::LocalKey, value: &str) -> bool {
    io.get(key).is_some_and(|v| v == value)
}

/// TS `readNotifSettings`: the four switches as stored, else the child's default.
fn stored_notif(io: &Io) -> [bool; 4] {
    const DEFAULT: [bool; 4] = [false, true, true, true];
    let Some(raw) = io.get(&keys::AREGOLAND_NOTIFICATIONS).filter(|r| !r.is_empty()) else { return DEFAULT };
    match Jv::parse(&raw) {
        Some(v @ (Jv::Obj(_) | Jv::Arr(_))) => four(&v),
        _ => DEFAULT,
    }
}

const NOTIF_FIELDS: [&str; 4] = ["push", "messages", "calls", "sounds"];

/// `!!v.push` and the others: on an array `push` is its method — truthy.
fn four(v: &Jv) -> [bool; 4] {
    NOTIF_FIELDS.map(|k| if matches!(v, Jv::Arr(_)) { k == "push" } else { v.get(k).is_some_and(Jv::truthy) })
}

/// TS `validQuietWindows` (2943 D14): `None` = not a list of valid windows.
fn quiet_windows(raw: Option<&Jv>) -> Option<Vec<Jv>> {
    let list = match raw {
        None | Some(Jv::Null) => return Some(Vec::new()),
        Some(Jv::Arr(a)) if a.len() <= QUIET_WINDOWS_MAX => a,
        _ => return None,
    };
    let time = |v: Option<&Jv>| -> Option<U16> {
        let s = v.and_then(Jv::as_str)?;
        let b: Vec<u16> = s.to_vec();
        let d = |i: usize| b.get(i).is_some_and(|c| (b'0' as u16..=b'9' as u16).contains(c));
        let ok = b.len() == 5
            && ((b[0] == b'0' as u16 || b[0] == b'1' as u16) && d(1) || b[0] == b'2' as u16 && (b'0' as u16..=b'3' as u16).contains(&b[1]))
            && b[2] == b':' as u16
            && (b'0' as u16..=b'5' as u16).contains(&b[3])
            && d(4);
        ok.then_some(b)
    };
    let mut out = Vec::new();
    for w in list {
        if !matches!(w, Jv::Obj(_) | Jv::Arr(_)) {
            return None;
        }
        let start = time(w.get("start"))?;
        let end = time(w.get("end"))?;
        let Some(Jv::Arr(days)) = w.get("days") else { return None };
        if days.len() > 7 {
            return None;
        }
        let mut uniq: Vec<f64> = Vec::new();
        for d in days {
            let Jv::Num(n) = d else { return None };
            if n.fract() != 0.0 || !(0.0..=6.0).contains(n) {
                return None;
            }
            // `new Set`: -0 and 0 are one value.
            let n = if *n == 0.0 { 0.0 } else { *n };
            if !uniq.contains(&n) {
                uniq.push(n);
            }
        }
        let mut o = Jv::obj();
        let id = match w.get("id") {
            Some(Jv::Str(s)) if !s.is_empty() => Jv::Str(s[..s.len().min(64)].to_vec()),
            _ => Jv::s(&format!("qw-{}", out.len())),
        };
        o.set("id", id);
        o.set("label", match w.get("label") {
            Some(Jv::Str(s)) => Jv::Str(s[..s.len().min(60)].to_vec()),
            _ => Jv::s(""),
        });
        o.set("start", Jv::Str(start));
        o.set("end", Jv::Str(end));
        o.set("days", Jv::Arr(uniq.into_iter().map(Jv::Num).collect()));
        out.push(Jv::Obj(o));
    }
    Some(out)
}

/// TS `loadVisibleSpaceIds` (the 12 bar is passed before it is asked).
fn stored_visible(io: &Io) -> Option<Vec<U16>> {
    let settings = Jv::parse(io.get(&keys::AREGOLAND_CHILD_SETTINGS).as_deref().unwrap_or("{}"))?;
    match settings.prop("visibleSpaceIds") {
        Ok(Some(Jv::Arr(ids))) => Some(ids.iter().filter_map(|x| x.as_str().map(<[u16]>::to_vec)).collect()),
        _ => None,
    }
}

/// TS `saveVisibleSpaceIds`: read-modify-write; `null` takes the list away.
/// In strict mode a member set on a primitive throws, a delete does not.
fn save_visible(io: &Io, ids: Option<Vec<U16>>) -> bool {
    let Some(settings) = Jv::parse(io.get(&keys::AREGOLAND_CHILD_SETTINGS).as_deref().unwrap_or("{}")) else { return false };
    let next = match (settings, ids) {
        (Jv::Null, _) => return false,
        (Jv::Obj(mut o), None) => {
            o.remove("visibleSpaceIds");
            Jv::Obj(o)
        }
        (Jv::Obj(mut o), Some(ids)) => {
            o.set("visibleSpaceIds", Jv::Arr(ids.into_iter().map(Jv::Str).collect()));
            Jv::Obj(o)
        }
        // An array takes or loses the member; JSON.stringify leaves it out.
        (a @ Jv::Arr(_), _) => a,
        (p, None) => p,
        (_, Some(_)) => return false,
    };
    io.put(&keys::AREGOLAND_CHILD_SETTINGS, &next.text());
    true
}

/// TS `parseGuardianFskPayload` (694/2990): a bare level or `{level, ts}`.
fn fsk_order(payload: &str) -> Option<(f64, Value)> {
    let raw = trimmed(payload);
    let as_level = |v: &str| -> Option<f64> {
        let n = js_number(&json!(v));
        GUARDIAN_FSK_LEVELS.contains(&n).then_some(if n == 0.0 { 0.0 } else { n })
    };
    if let Some(l) = as_level(&raw) {
        return Some((l, Value::Null));
    }
    let parsed: Value = Jv::parse(&raw)?.to_value();
    if !parsed.is_object() && !parsed.is_array() {
        return None;
    }
    let level = match parsed.get("level") {
        None | Some(Value::Null) => String::new(),
        Some(v) => js_string(v),
    };
    let l = as_level(&lossy(trim(&u16(&level))))?;
    let ts = match parsed.get("ts") {
        Some(t @ Value::String(_)) => t.clone(),
        _ => Value::Null,
    };
    Some((l, ts))
}

/// TS `isLegacyGuardianTwelve` (2990).
fn legacy_twelve(payload: &str) -> bool {
    let raw = trimmed(payload);
    if raw == "12" {
        return true;
    }
    match Jv::parse(&raw).map(|v| v.to_value()) {
        Some(v @ (Value::Object(_) | Value::Array(_))) => js_number(v.get("level").unwrap_or(&Value::Null)) == 12.0 && v.get("level").is_some(),
        _ => false,
    }
}

/// A switch that takes only "true"/"false" and writes it.
fn switch(io: &Io, payload: &str, key: &crate::doors::LocalKey, before: impl Fn(&Io) -> bool, event: &'static str) -> Outcome {
    let raw = trimmed(payload);
    if raw != "true" && raw != "false" {
        return not_understood();
    }
    let enabled = raw == "true";
    let changed = before(io) != enabled;
    io.put(key, &raw);
    applied(changed).event(event)
}

/// TS `applyGuardianSettingValue`.
fn apply(io: &Io, kategorie: &str, payload: &str, f: &Facts) -> Outcome {
    // 987: from 12 no guardian setting takes effect — acknowledged, not applied.
    if category_self_determined(kategorie, f.self_determined) {
        return acked_only();
    }
    match kategorie {
        "language" => {
            let code = trimmed(payload);
            if !f.languages.contains(&code) {
                return not_understood();
            }
            let changed = io.get(&keys::AREGOLAND_LANGUAGE).as_deref() != Some(code.as_str());
            io.put(&keys::AREGOLAND_LANGUAGE, &code);
            applied(changed).effect(json!({ "language": code }))
        }
        "start_screen" => {
            let screen = trimmed(payload);
            if !START_SCREENS.contains(&screen.as_str()) {
                return not_understood();
            }
            // 2947b: a screen behind an age tile this account lacks.
            if f.blocked_screens.contains(&screen) {
                return acked_only();
            }
            let changed = io.get(&keys::AREGOLAND_START_SCREEN).as_deref() != Some(screen.as_str());
            io.put(&keys::AREGOLAND_START_SCREEN, &screen);
            applied(changed).event("aregoland-start-screen-changed")
        }
        "notifications" => {
            let Some(parsed @ (Jv::Obj(_) | Jv::Arr(_))) = Jv::parse(payload) else { return not_understood() };
            let next = four(&parsed);
            let changed = stored_notif(io) != next;
            let mut o = serde_json::Map::new();
            for (k, v) in NOTIF_FIELDS.iter().zip(next) {
                o.insert((*k).to_string(), Value::Bool(v));
            }
            applied(changed).effect(json!({ "notifications": o })).event("aregoland-notifications-changed")
        }
        "quiet_hours" => {
            let Some(parsed @ (Jv::Obj(_) | Jv::Arr(_))) = Jv::parse(payload) else { return not_understood() };
            let Some(windows) = quiet_windows(parsed.get("windows")) else { return not_understood() };
            let mut s = Jv::obj();
            s.set("enabled", Jv::Bool(parsed.get("enabled").is_some_and(Jv::truthy)));
            s.set("windows", Jv::Arr(windows));
            let settings = Jv::Obj(s);
            let changed = f.quiet.as_deref() != Some(settings.text().as_str());
            applied(changed).effect(json!({ "quietHours": settings.text() }))
        }
        "visible_spaces" => {
            let next = match Jv::parse(payload) {
                Some(Jv::Null) => None,
                Some(Jv::Arr(a)) => Some(a.iter().filter_map(|x| x.as_str().map(<[u16]>::to_vec)).collect::<Vec<U16>>()),
                _ => return not_understood(),
            };
            let prev = stored_visible(io);
            let changed = match (&prev, &next) {
                (Some(p), Some(n)) => {
                    let mut a = p.clone();
                    let mut b = n.clone();
                    a.sort();
                    b.sort();
                    p.len() != n.len() || a.join(&(b',' as u16)) != b.join(&(b',' as u16))
                }
                (None, None) => false,
                _ => true,
            };
            let out = applied(changed);
            if save_visible(io, next) { out.event("aregoland-child-settings-changed") } else { out }
        }
        "fsk" => {
            let Some((level, ts)) = fsk_order(payload) else {
                // 2990: an order to 12 from before — acknowledged so it ends.
                return if legacy_twelve(payload) { acked_only() } else { not_understood() };
            };
            let current = f.fsk.as_ref();
            if is_guardian_fsk_locked(current) {
                return acked_only();
            }
            if is_stale_guardian_fsk(current, &json!(level), &ts) {
                return acked_only();
            }
            // Forgejo #51: compared with the last delivered level, not the live one.
            let prev = match io.get(&keys::AREGOLAND_GUARDIAN_FSK_LAST).as_deref() {
                Some("0") => 0.0,
                Some("6") => 6.0,
                _ => match current.and_then(|c| c.get("level")) {
                    None | Some(Value::Null) => 0.0,
                    Some(l) => l.as_f64().unwrap_or(f64::NAN),
                },
            };
            io.put(&keys::AREGOLAND_GUARDIAN_FSK_LAST, &js_string(&json!(level)));
            applied(prev != level).effect(json!({ "fsk": num_value(level) }))
        }
        "room_likes" => switch(io, payload, &keys::AREGOLAND_CHILD_ROOM_LIKES, |io| stored_is(io, &keys::AREGOLAND_CHILD_ROOM_LIKES, "true"), "aregoland-room-likes-changed"),
        "call_votes" => switch(io, payload, &keys::AREGOLAND_CHILD_CALL_VOTES, |io| !stored_is(io, &keys::AREGOLAND_CHILD_CALL_VOTES, "false"), "aregoland-call-votes-changed"),
        "allow_links" => switch(io, payload, &keys::AREGOLAND_CHILD_ALLOW_LINKS, |io| stored_is(io, &keys::AREGOLAND_CHILD_ALLOW_LINKS, "true"), "aregoland-allow-links-changed"),
        "space_search" => switch(io, payload, &keys::AREGOLAND_CHILD_SPACE_SEARCH, |io| !stored_is(io, &keys::AREGOLAND_CHILD_SPACE_SEARCH, "false"), "aregoland-space-search-changed"),
        "world" => {
            let mode = trimmed(payload);
            if !matches!(mode.as_str(), "on" | "limited" | "off") {
                return not_understood();
            }
            let changed = io.get(&keys::AREGOLAND_CHILD_WORLD_MODE).as_deref().unwrap_or("on") != mode;
            io.put(&keys::AREGOLAND_CHILD_WORLD_MODE, &mode);
            applied(changed).event("aregoland-world-mode-changed")
        }
        // 4703: the guardian switch „Anrufe" is gone (Aras 4703d). A package an
        // older guardian app still sends is acknowledged and dropped — it changes
        // nothing, and it must not stand as an unreadable setting with a banner.
        "calls" => acked_only(),
        "strangers" => {
            // 3404i: no notice to the child — `changed` stays false.
            let raw = trimmed(payload);
            if raw != "true" && raw != "false" {
                return not_understood();
            }
            io.put(&keys::AREGOLAND_CHILD_STRANGERS, &raw);
            applied(false)
        }
        // Vision#124 (Regel 330): a child runs its own points, so what an older
        // guardian app still sends is acknowledged and dropped, like `calls`.
        "rewards" => acked_only(),
        _ => not_understood(),
    }
}

fn secret_key(jwk: &Jv) -> Result<P256Secret, CoreError> {
    let Some(Jv::Str(d)) = jwk.get("d") else { return Err(CoreError::Format("DataError: the key has no d".into())) };
    P256Secret::from_jwk_d(&lossy(d)).map_err(|e| CoreError::Format(format!("DataError: {e}")))
}

pub fn query(q: Query) -> Result<Value, CoreError> {
    Ok(match q {
        Query::SafeState { kategorie } => SAFE_STATE.iter().find(|(k, _)| *k == kategorie).map_or(Value::Null, |(_, v)| json!(v)),
        // 552k: below 12 a stranger's request goes to the guardian, so the
        // reset leaves the request switch alone there.
        Query::SafeDefaults { level } => json!({ "blockRequests": level >= SELF_DETERMINATION_FSK }),
        Query::Lists => json!({
            "startScreens": START_SCREENS,
            // `DEFAULT_CHILD_NOTIF`, in its order (JSON text).
            "childNotif": "{\"push\":false,\"messages\":true,\"calls\":true,\"sounds\":true}",
            "categories": super::guardian_lock::CATEGORIES,
        }),
        Query::FactNames { kategorie } => {
            let more = match kategorie.as_str() {
                "language" => Some("languages"),
                "start_screen" => Some("blockedScreens"),
                "quiet_hours" => Some("quiet"),
                "fsk" => Some("fsk"),
                _ => None,
            };
            json!(std::iter::once("self").chain(more).collect::<Vec<_>>())
        }
        Query::Settle { result, rejected, last } => {
            let r = Jv::parse(&result).ok_or_else(|| CoreError::Format("guardian apply: `result` is no JSON text".into()))?;
            let applied = r.get("applied").is_some_and(Jv::truthy);
            let ignored = r.get("ignored").is_some_and(Jv::truthy);
            if !applied || ignored {
                json!({ "result": r.text(), "record": false })
            } else if rejected {
                let refused = last.unwrap_or_else(|| "full".into());
                let mut o = Jv::obj();
                o.set("applied", Jv::Bool(false));
                o.set("changed", Jv::Bool(false));
                o.set("refused", Jv::s(&refused));
                json!({ "result": Jv::Obj(o).text(), "record": false })
            } else {
                json!({ "result": r.text(), "record": true })
            }
        }
        Query::SafeChild { trigger_keys } => {
            let mut notif = Jv::obj();
            for k in SAFE_CHILD_NOTIF_FIELDS {
                notif.set(k, Jv::Bool(false));
            }
            // 6176/6242: the OFF here is chosen, not a default — keep it.
            notif.set(crate::cards::app::notif::REMINDER_TITLE_CHOSEN, Jv::Bool(true));
            let mut content = Jv::obj();
            content.set("caller_name", Jv::Bool(false));
            content.set("chat_preview", Jv::s("none"));
            let mut triggers = Jv::obj();
            for k in &trigger_keys {
                triggers.set(k, Jv::Bool(false));
            }
            let mut o = Jv::obj();
            o.set("notif", Jv::Obj(notif));
            o.set("content", Jv::Obj(content));
            o.set("triggers", Jv::Obj(triggers));
            json!(Jv::Obj(o).text())
        }
        // 1) notifications off (and their notice), 2) content anonymous, 3)
        // every push trigger off, 4) strangers' messages and calls blocked, 5)
        // strangers' contact requests blocked — only from 12 (552k).
        Query::ResetOrder { level } => {
            let mut order = vec!["notif", "notifEvent", "content", "triggers", "unknown", "unknownCall"];
            if level >= SELF_DETERMINATION_FSK {
                order.push("requests");
            }
            json!(order)
        }
        Query::MergeNotif { current, switches } => {
            let bad = |w: &str| CoreError::Format(format!("guardian apply: `{w}` is no JSON text"));
            let mut merged = Jv::parse(&current).ok_or_else(|| bad("current"))?.spread();
            for (k, v) in Jv::parse(&switches).ok_or_else(|| bad("switches"))?.spread().iter() {
                merged.set(k, v.clone());
                // 6242: a reminder-name switch the guardian sets is a choice.
                if k == "reminderTitle" {
                    merged.set(crate::cards::app::notif::REMINDER_TITLE_CHOSEN, Jv::Bool(true));
                }
            }
            json!(Jv::Obj(merged).text())
        }
    })
}

pub fn act(cx: &Context, a: Action) -> Result<(Value, bool), CoreError> {
    match a {
        Action::Apply { kategorie, payload, facts } => {
            let io = Io::new(cx);
            let o = apply(&io, &kategorie, &payload, &facts);
            Ok((json!({ "result": o.result, "effect": o.effect, "events": o.events }), io.wrote()))
        }
        Action::Open { device_id, jwk, payload } => {
            // Not base64 of a sealed blob: the old plaintext, passed on as it
            // came — the key is not looked at for it, as before.
            let sealed = crate::crypto::b64_decode(&payload).is_ok_and(|b| crate::formats::cross_owner::is_pwcv1(&b));
            if !sealed {
                return Ok((json!(payload), false));
            }
            let opened = match fg::open_setting(&secret_key(&jwk)?, &device_id, &payload) {
                Ok(Setting::Sealed(text) | Setting::Plain(text)) => text,
                Err(e) => return Err(CoreError::Format(format!("OperationError: {e}"))),
            };
            Ok((json!(opened), false))
        }
    }
}
