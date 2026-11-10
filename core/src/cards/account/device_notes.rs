//! Card 2, the device notes (cover 4455 piece b, N2 3642o): what an account's
//! devices note about each other — the web app's `removed-devices.ts`,
//! `suspended-devices.ts`, `device-unlisted.ts`, `device-directory.ts` and
//! `device-cert-hint.ts` before they ran on the core.
//!
//! * **Removed and suspended devices** (`aregoland_removed_devices`,
//!   `aregoland_suspended_devices`, card 2 „Geräte entfernen", 1029/1159): one
//!   note per device, newest first, kept 14 days and swept on reading (only
//!   here: every device counts the same days itself, a synced removal would
//!   only send a note everywhere that is due anyway). Made again, it moves up;
//!   dismissed, it goes. A write the store refuses answers `stored: false` —
//!   then the web spreads nothing (1409f). A `null` in the list throws on
//!   noting and dismissing as `n.id` did; reading drops it.
//! * **This device unlisted** (`aregoland_device_unlisted`, 1131b/1131m): the
//!   evidence that this device is missing from the account's list — at least
//!   three answers an hour apart over a day of span, each gap counted at most
//!   half a day, and the evidence dropped when the clock runs back. Never a
//!   lock: the answer is unsigned, it only shows a hint.
//! * **The device directory** (`getDeviceProfile`, 941/2943): a device's
//!   profile from the own roster, else from the contacts' rosters (only what a
//!   list proves — the contact's own device or one its attestation names; the
//!   fresher of two wins), and a name given here when it is newer.
//! * **The cert hint** (1562/1606j/1657): a touch-signing account with a
//!   second device and no valid cert says which loss it risks — `guardian`
//!   (linked children, not for a child account), `contacts`, `groups` (any
//!   own device in a shared group), else `none`.
//!
//! The web keeps the change events, the sync pots and their spreading, the
//! labels for a list (`buildDeviceCards`: the locale's words) and the other
//! cards' answers the cert hint needs (named inputs, card 0.134.3): whether
//! this is a child account, how many children are linked, how many contacts
//! there are, which of the own devices are in a group; and the proven
//! attestations of the contacts' lists (this run's memory,
//! `contact-device-rosters.ts`). `Date.parse` reads the forms the app writes
//! (`toISOString`); a stamp that is not a text reads as no time.

use serde_json::{json, Value};

use crate::cards::cooking::jsx::v8_sort;
use crate::doors::{keys, LocalKey};
use crate::jsv::jv::{lossy, Jv, U16};
use crate::jsv::wire::Members;
use crate::transport::sync::json::{iso, parse_iso, JsObject};
use crate::viewmodel::{Context, CoreError};

/// How long a note stays (two weeks; a list of old removals would be the log
/// that is kept nowhere, R6).
const KEEP_MS: i64 = 14 * 24 * 60 * 60_000;
/// The unlisted evidence's debounce (1131b/1131m).
const MIN_CONFIRMATIONS: f64 = 3.0;
const MIN_GAP_MS: f64 = 60.0 * 60_000.0;
const MIN_SPAN_MS: f64 = 24.0 * 60.0 * 60_000.0;
const MAX_STEP_MS: f64 = 12.0 * 60.0 * 60_000.0;

/// Which of the two note lists.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum List {
    Removed,
    Suspended,
}

impl List {
    fn of(v: &str) -> Result<List, String> {
        match v {
            "removed" => Ok(List::Removed),
            "suspended" => Ok(List::Suspended),
            other => Err(format!("device notes: unknown list `{other}`")),
        }
    }
    fn key(self) -> LocalKey {
        match self {
            List::Removed => keys::AREGOLAND_REMOVED_DEVICES,
            List::Suspended => keys::AREGOLAND_SUSPENDED_DEVICES,
        }
    }
}

#[derive(Debug, Clone)]
pub enum Query {
    /// TS `isDeviceUnlisted`.
    Unlisted,
    /// TS `getDeviceProfile`: the profile as JSON text, or null.
    Profile { device: String, attested: Vec<(String, Vec<String>)> },
    /// TS `deviceCertHintCase`, with the other cards' answers.
    CertHint { device: Option<String>, key_type: Option<String>, child: bool, children: f64, contacts: f64, in_group: Vec<String> },
}

#[derive(Debug, Clone)]
pub enum Action {
    /// TS `getRemovedDeviceNotes` / `getSuspendedDeviceNotes`: `{notes, swept}`.
    Read { list: List },
    /// TS `noteDeviceRemoved` / `noteDeviceSuspended`: `{note, stored}`.
    Note { list: List, device: String, name: Option<Value>, lock: Option<Value>, rotated: bool },
    /// TS `dismissRemovedDeviceNote` / `dismissSuspendedDeviceNote`: `{stored}`.
    Dismiss { list: List, device: String },
    /// TS `noteOwnRegistryEntry`: `{changed}` — whether the hint appeared or went.
    Registry { state: String },
}

impl Query {
    pub fn from_value(v: Value) -> Result<Query, String> {
        let (q, mut m) = Members::tagged(v, "q", "device notes question")?;
        let out = match q.as_str() {
            "unlisted" => Query::Unlisted,
            "profile" => {
                let device = m.string("device")?;
                let mut attested = Vec::new();
                match m.opt_value("attested")? {
                    None | Some(Value::Null) => {}
                    Some(Value::Object(o)) => {
                        for (k, v) in o {
                            let Value::Array(ids) = v else { return Err("device notes question: `attested` holds no list".into()) };
                            let ids = ids.into_iter().map(|id| match id {
                                Value::String(s) => Ok(s),
                                _ => Err("device notes question: an attested id is no text".to_string()),
                            }).collect::<Result<Vec<_>, _>>()?;
                            attested.push((k, ids));
                        }
                    }
                    Some(_) => return Err("device notes question: `attested` is no object".into()),
                }
                Query::Profile { device, attested }
            }
            "certHint" => Query::CertHint {
                device: m.opt_string("device")?,
                key_type: m.opt_string("keyType")?,
                child: m.bool("child")?,
                children: m.number("children")?,
                contacts: m.number("contacts")?,
                in_group: m.strings("inGroup")?,
            },
            other => return Err(format!("device notes question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

impl Action {
    pub fn from_value(v: Value) -> Result<Action, String> {
        let (op, mut m) = Members::tagged(v, "op", "device notes action")?;
        let out = match op.as_str() {
            "read" => Action::Read { list: List::of(&m.string("list")?)? },
            "note" => Action::Note {
                list: List::of(&m.string("list")?)?,
                device: m.string("device")?,
                name: m.opt_value("name")?,
                lock: m.opt_value("lock")?,
                rotated: m.opt_value("rotated")?.is_some_and(|v| crate::js::truthy(Some(&v))),
            },
            "dismiss" => Action::Dismiss { list: List::of(&m.string("list")?)?, device: m.string("device")? },
            "registry" => Action::Registry { state: m.string("state")? },
            other => return Err(format!("device notes action: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

// ── the note lists ──────────────────────────────────────────────────────────

/// TS `readLocalList`: a parsed array, else empty.
fn read_list(cx: &Context, key: &LocalKey) -> Vec<Jv> {
    let raw = cx.store.get(key).ok().flatten().and_then(|b| String::from_utf8(b).ok()).unwrap_or_default();
    if raw.is_empty() {
        return Vec::new();
    }
    match Jv::parse(&raw) {
        Some(Jv::Arr(a)) => a,
        _ => Vec::new(),
    }
}

/// TS `writeAll`: `writeLocal(key, JSON.stringify(list))` — `false` when the
/// store refused it.
fn write_list(cx: &Context, key: &LocalKey, list: &[Jv]) -> bool {
    cx.store.put(key, Jv::Arr(list.to_vec()).text().as_bytes()).is_ok()
}

/// `Date.parse(n?.updatedAt ?? "")` is a finite number at or after `cutoff`.
fn fresh(n: &Jv, cutoff: i64) -> bool {
    match n.get("updatedAt") {
        Some(Jv::Str(s)) => parse_iso(&lossy(s)).is_some_and(|at| at >= cutoff),
        _ => false,
    }
}

/// `a.updatedAt < b.updatedAt` for the stamps a fresh note carries (texts).
fn stamp(n: &Jv) -> U16 {
    match n.get("updatedAt") {
        Some(Jv::Str(s)) => s.clone(),
        _ => U16::new(),
    }
}

/// `list.filter((n) => n.id !== device)` — `null.id` throws.
fn without(list: Vec<Jv>, device: &str) -> Result<Vec<Jv>, CoreError> {
    let id = Jv::s(device);
    let mut out = Vec::with_capacity(list.len());
    for n in list {
        let keep = !n.prop("id")?.is_some_and(|v| v.strict_eq(&id));
        if keep {
            out.push(n);
        }
    }
    Ok(out)
}

fn read_notes(cx: &Context, list: List) -> Value {
    let key = list.key();
    let cutoff = cx.clock.now() - KEEP_MS;
    let all = read_list(cx, &key);
    let total = all.len();
    let mut kept: Vec<Jv> = all.into_iter().filter(|n| fresh(n, cutoff)).collect();
    let swept = kept.len() != total;
    if swept {
        // Only here, never through the sync: every device counts the days itself.
        let _ = write_list(cx, &key, &kept);
    }
    v8_sort(&mut kept, &mut |a, b| !(stamp(a) < stamp(b)));
    json!({ "notes": Jv::Arr(kept).text(), "swept": swept })
}

fn note(cx: &Context, list: List, device: &str, name: Option<&Value>, lock: Option<&Value>, rotated: bool) -> Result<Value, CoreError> {
    if device.is_empty() {
        return Ok(json!({ "note": null, "stored": false }));
    }
    let mut o = JsObject::new();
    o.set("id", Jv::s(device));
    // `name || ""`.
    let name = match name {
        Some(v) if crate::js::truthy(Some(v)) => Jv::from_value(v),
        _ => Jv::s(""),
    };
    o.set("name", name);
    o.set("updatedAt", Jv::s(&iso(cx.clock.now())));
    if list == List::Removed {
        // `lockSignalSent` as handed in (`undefined` leaves the member out).
        if let Some(l) = lock {
            o.set("lockSignalSent", Jv::from_value(l));
        }
        if rotated {
            o.set("keyRotated", Jv::Bool(true));
        }
    }
    let note = Jv::Obj(o);
    let key = list.key();
    let mut next = vec![note.clone()];
    next.extend(without(read_list(cx, &key), device)?);
    let stored = write_list(cx, &key, &next);
    Ok(json!({ "note": note.text(), "stored": stored }))
}

fn dismiss(cx: &Context, list: List, device: &str) -> Result<Value, CoreError> {
    let key = list.key();
    let next = without(read_list(cx, &key), device)?;
    Ok(json!({ "stored": write_list(cx, &key, &next) }))
}

// ── this device unlisted ────────────────────────────────────────────────────

#[derive(Debug, Clone, Copy)]
struct Evidence {
    last_at: f64,
    count: f64,
    span_ms: f64,
}

/// TS `read`: the full form with three finite numbers, else none (the older
/// form with `firstAt` too — starting over only makes the hint later).
fn evidence(cx: &Context) -> Option<Evidence> {
    let raw = cx.store.get(&keys::AREGOLAND_DEVICE_UNLISTED).ok().flatten().and_then(|b| String::from_utf8(b).ok())?;
    if raw.is_empty() {
        return None;
    }
    let parsed = Jv::parse(&raw)?;
    let num = |k: &str| match parsed.get(k) {
        Some(Jv::Num(n)) if n.is_finite() => Some(*n),
        _ => None,
    };
    Some(Evidence { last_at: num("lastAt")?, count: num("count")?, span_ms: num("spanMs")? })
}

fn write_evidence(cx: &Context, ev: Option<Evidence>) {
    match ev {
        Some(e) => {
            let mut o = JsObject::new();
            o.set("lastAt", Jv::Num(e.last_at));
            o.set("count", Jv::Num(e.count));
            o.set("spanMs", Jv::Num(e.span_ms));
            let _ = cx.store.put(&keys::AREGOLAND_DEVICE_UNLISTED, Jv::Obj(o).text().as_bytes());
        }
        None => {
            let _ = cx.store.remove(&keys::AREGOLAND_DEVICE_UNLISTED);
        }
    }
}

fn derive(ev: Option<Evidence>) -> bool {
    ev.is_some_and(|e| e.count >= MIN_CONFIRMATIONS && e.span_ms >= MIN_SPAN_MS)
}

fn registry(cx: &Context, state: &str) -> Result<Value, CoreError> {
    match state {
        "listed" | "missing" | "unanswered" => {}
        other => return Err(CoreError::Format(format!("device notes: unknown registry state `{other}`"))),
    }
    if state == "unanswered" {
        return Ok(json!({ "changed": false }));
    }
    let before = evidence(cx);
    let was_visible = derive(before);
    if state == "listed" {
        if before.is_some() {
            write_evidence(cx, None);
        }
        return Ok(json!({ "changed": was_visible }));
    }
    let now = cx.clock.now() as f64;
    if let Some(b) = before {
        if now < b.last_at {
            // The clock ran back: a reference from the future makes every span worthless.
            write_evidence(cx, None);
            return Ok(json!({ "changed": was_visible }));
        }
    }
    let next = match before {
        None => Evidence { last_at: now, count: 1.0, span_ms: 0.0 },
        Some(b) if now - b.last_at < MIN_GAP_MS => return Ok(json!({ "changed": false })),
        Some(b) => Evidence { last_at: now, count: b.count + 1.0, span_ms: b.span_ms + (now - b.last_at).min(MAX_STEP_MS) },
    };
    write_evidence(cx, Some(next));
    Ok(json!({ "changed": derive(Some(next)) != was_visible }))
}

// ── the device directory ────────────────────────────────────────────────────

fn parsed_text(v: Value) -> Jv {
    v.as_str().and_then(Jv::parse).unwrap_or(Jv::Null)
}

/// TS `hasDeviceProfile`.
fn has_profile(p: &Jv) -> bool {
    p.truthy() && [p.get("name"), p.get("kind"), p.get("appVersion")].iter().any(|v| v.is_some_and(Jv::truthy))
}

/// TS `pickProfile`: the five members (an absent one stays absent in the text).
fn pick(d: &Jv) -> JsObject<Jv> {
    let mut o = JsObject::new();
    for k in ["name", "kind", "shell", "appVersion", "profileAt"] {
        if let Some(v) = d.get(k) {
            o.set(k, v.clone());
        }
    }
    o
}

/// TS `stampOf`: `Date.parse(iso ?? "")`, broken or missing = 0.
fn stamp_of(v: Option<&Jv>) -> i64 {
    match v {
        Some(Jv::Str(s)) => parse_iso(&lossy(s)).unwrap_or(0),
        _ => 0,
    }
}

fn is_text(v: Option<&Jv>, s: &str) -> bool {
    v.is_some_and(|v| v.is_str(s))
}

fn profile(cx: &Context, device: &str, attested: &[(String, Vec<String>)]) -> Result<Value, CoreError> {
    if device.is_empty() {
        return Ok(Value::Null);
    }
    let mut best: Option<JsObject<Jv>> = None;
    let own = parsed_text(super::roster::query(cx, super::roster::Query::List)?);
    if let Jv::Arr(devices) = &own {
        if let Some(d) = devices.iter().find(|d| is_text(d.get("deviceId"), device)) {
            if has_profile(d) {
                best = Some(pick(d));
            }
        }
    }
    if best.is_none() {
        let all = parsed_text(super::rosters::query(cx, super::rosters::Query::All)?);
        if let Jv::Arr(rows) = &all {
            for row in rows {
                let known = row.get("knownDeviceId").and_then(Jv::as_str).map(lossy).unwrap_or_default();
                let proven: &[String] = attested.iter().find(|(k, _)| *k == known).map_or(&[], |(_, ids)| ids.as_slice());
                let Some(Jv::Arr(devices)) = row.get("devices") else { continue };
                for d in devices {
                    if !is_text(d.get("deviceId"), device) || !has_profile(d) {
                        continue;
                    }
                    // 2943: only what the list proves (or the contact for itself).
                    if known != device && !proven.iter().any(|id| id == device) {
                        continue;
                    }
                    let fresher = match &best {
                        None => true,
                        Some(b) => stamp_of(d.get("profileAt")) > stamp_of(b.get("profileAt")),
                    };
                    if fresher {
                        best = Some(pick(d));
                    }
                }
            }
        }
    }
    // 941 C: a name given here wins when it is newer; the rest stays the device's own.
    let mine = super::rosters::query(cx, super::rosters::Query::PeerName { device_id: device.to_string() })?;
    if !mine.is_null() {
        let mine = parsed_text(mine);
        if stamp_of(mine.get("profileAt")) > stamp_of(best.as_ref().and_then(|b| b.get("profileAt"))) {
            // `{...best, name, profileAt}`: the picked members keep their places
            // (an absent one was a member holding `undefined` there).
            let best = best.unwrap_or_default();
            let mut o = JsObject::new();
            for k in ["name", "kind", "shell", "appVersion", "profileAt"] {
                let v = match k {
                    "name" | "profileAt" => mine.get(k).cloned(),
                    _ => best.get(k).cloned(),
                };
                if let Some(v) = v {
                    o.set(k, v);
                }
            }
            return Ok(json!(Jv::Obj(o).text()));
        }
    }
    Ok(best.map_or(Value::Null, |b| json!(Jv::Obj(b).text())))
}

// ── the cert hint ───────────────────────────────────────────────────────────

#[allow(clippy::too_many_arguments)]
fn cert_hint(cx: &Context, cert_sig: Value, device: Option<&str>, key_type: Option<&str>, child: bool, children: f64, contacts: f64, in_group: &[String]) -> Result<Value, CoreError> {
    let Some(me) = device else { return Ok(json!("none")) };
    if key_type != Some("webauthn") {
        return Ok(json!("none"));
    }
    let own = parsed_text(super::roster::query(cx, super::roster::Query::List)?);
    let devices: Vec<Jv> = match own {
        Jv::Arr(a) => a,
        _ => Vec::new(),
    };
    if !devices.iter().any(|d| !is_text(d.get("deviceId"), me)) {
        return Ok(json!("none"));
    }
    if crate::js::truthy(Some(&cert_sig)) {
        return Ok(json!("none"));
    }
    // 1657: the child account belongs to this line only.
    if !child && children > 0.0 {
        return Ok(json!("guardian"));
    }
    if contacts > 0.0 {
        return Ok(json!("contacts"));
    }
    // 1606j: asked for the ACCOUNT — any own device in a shared group.
    let grouped = devices.iter().any(|d| match d.get("deviceId") {
        Some(Jv::Str(s)) => {
            let id = lossy(s);
            in_group.iter().any(|g| *g == id)
        }
        _ => false,
    });
    Ok(json!(if grouped { "groups" } else { "none" }))
}

// ── the doors ───────────────────────────────────────────────────────────────

/// A question; `cert_sig` is the cert part's `sig` answer (the hint needs it).
pub fn query(cx: &Context, cert_sig: impl FnOnce() -> Result<Value, CoreError>, q: Query) -> Result<Value, CoreError> {
    match q {
        Query::Unlisted => Ok(json!(derive(evidence(cx)))),
        Query::Profile { device, attested } => profile(cx, &device, &attested),
        Query::CertHint { device, key_type, child, children, contacts, in_group } => {
            let sig = cert_sig()?;
            cert_hint(cx, sig, device.as_deref(), key_type.as_deref(), child, children, contacts, &in_group)
        }
    }
}

/// An action: `(answer, changed)`.
pub fn act(cx: &Context, a: Action) -> Result<(Value, bool), CoreError> {
    Ok(match a {
        // The card's notice only when something stands differently.
        Action::Read { list } => {
            let out = read_notes(cx, list);
            let swept = out["swept"] == json!(true);
            (out, swept)
        }
        Action::Note { list, device, name, lock, rotated } => {
            let out = note(cx, list, &device, name.as_ref(), lock.as_ref(), rotated)?;
            let stored = out["stored"] == json!(true);
            (out, stored)
        }
        Action::Dismiss { list, device } => {
            let out = dismiss(cx, list, &device)?;
            let stored = out["stored"] == json!(true);
            (out, stored)
        }
        Action::Registry { state } => {
            let out = registry(cx, &state)?;
            let changed = out["changed"] == json!(true);
            (out, changed)
        }
    })
}
