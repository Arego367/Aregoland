//! What the shared transfer gate decides (4933g), moved into the core from
//! `src/app/lib/transfer-gate.ts` (894). Asked as card App part
//! `transfergate`:
//!
//! * **priority** (`priority`, `priorities`): a kind's class is the user's
//!   choice when the stored overrides hold a valid one for it, else its
//!   default — chat and house chat `sofort`, circle attachments `normal`,
//!   cloud, backup and Nest `hintergrund`. The stored overrides are read field
//!   by field: an unknown kind or class, broken JSON, a list or a plain value
//!   count as nothing chosen.
//! * **choosing** (`setPriority`): a class equal to the default, or none,
//!   takes the kind's choice out; no choice left drops the stored overrides,
//!   else they are written back in their order.
//! * **rate** (`rate`, `setRate`): the speed cap per direction in bytes per
//!   second, `null` when none; only a finite number above 0 counts, rounded
//!   down. Setting one that is no such number drops it.
//! * **order** (`enter`, `rank`, `higher`, `leave`): a transfer is booked at
//!   its class's rank once on entry (0 is the most important); before every
//!   piece it steps back while a more important class has something to do;
//!   when the last transfer of a rank is done, those stepping back are woken.
//! * **the kinds** (`kinds`, 5988e): the kinds in the settings page's order;
//! * **no starving** (`deadline`, `nap`): a piece steps back at most
//!   10 seconds in one go, sleeping in naps of at most 250 ms between looks.
//!
//! The waiting itself (promises, timers, the wake list), the token buckets of
//! `transfer-throttle.ts`, local storage and the settings event stay on the
//! web; the core only decides.

use serde_json::{json, Value};

use crate::js::{js_num, js_number, JsObject};
use crate::jsv::jv::{num_value, Jv};
use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;

/// The kinds of transfer, in the order the settings page shows them.
pub const TRANSFER_KINDS: [&str; 6] = ["menschen", "community", "kreis", "cloud", "sicherung", "nest"];
/// The classes, most important first; the index is the rank.
pub const TRANSFER_PRIORITIES: [&str; 3] = ["sofort", "normal", "hintergrund"];
/// The longest a piece steps back in one go.
pub const STARVATION_MS: f64 = 10_000.0;
/// The longest nap between two looks while stepping back.
pub const NAP_MS: f64 = 250.0;

fn bad(why: String) -> CoreError {
    CoreError::Format(format!("transfergate: {why}"))
}

/// The default class of a kind; `None` for no kind.
pub fn default_priority(kind: &str) -> Option<&'static str> {
    Some(match kind {
        "menschen" | "community" => "sofort",
        "kreis" => "normal",
        "cloud" | "sicherung" | "nest" => "hintergrund",
        _ => return None,
    })
}

/// The rank of a class (0 the most important); `None` for no class.
pub fn rank(priority: &str) -> Option<usize> {
    TRANSFER_PRIORITIES.iter().position(|p| *p == priority)
}

fn is_kind(k: &str) -> bool {
    TRANSFER_KINDS.contains(&k)
}

/// `readOverrides`: the user's valid choices out of the stored text, in their order.
pub fn overrides(raw: Option<&str>) -> JsObject<Jv> {
    let mut out = JsObject::new();
    let Some(raw) = raw.filter(|r| !r.is_empty()) else { return out };
    let Some(Jv::Obj(parsed)) = Jv::parse(raw) else { return out };
    for (key, value) in parsed.iter() {
        if let Jv::Str(s) = value {
            let s = String::from_utf16_lossy(s);
            if is_kind(key) && rank(&s).is_some() {
                out.set(key, Jv::s(&s));
            }
        }
    }
    out
}

/// A kind's class: the user's choice, else the default.
pub fn priority(raw: Option<&str>, kind: &str) -> Option<String> {
    match overrides(raw).get(kind) {
        Some(Jv::Str(s)) => Some(String::from_utf16_lossy(s)),
        _ => default_priority(kind).map(str::to_string),
    }
}

/// The stored text after choosing `priority` for `kind`; `None` drops it.
pub fn set_priority(raw: Option<&str>, kind: &str, priority: Option<&str>) -> Option<String> {
    let mut o = overrides(raw);
    match priority {
        Some(p) if default_priority(kind) != Some(p) => o.set(kind, Jv::s(p)),
        _ => {
            o.remove(kind);
        }
    }
    (!o.is_empty()).then(|| Jv::Obj(o).text())
}

/// `getTransferRateLimit`: the stored cap, `None` when there is none that counts.
pub fn rate(raw: Option<&str>) -> Option<f64> {
    let raw = raw.filter(|r| !r.is_empty())?;
    let n = js_number(&Value::String(raw.to_string()));
    (n.is_finite() && n > 0.0).then(|| n.floor())
}

/// `setTransferRateLimit`: the text to store, `None` drops it.
pub fn set_rate(bytes_per_sec: Option<f64>) -> Option<String> {
    let n = bytes_per_sec.filter(|n| *n != 0.0 && n.is_finite() && *n > 0.0)?;
    Some(js_num(n.floor()))
}

/// Has a more important class than `rank` something to do?
pub fn higher_busy(rank: usize, active: &[f64; 3]) -> bool {
    active.iter().take(rank).any(|n| *n > 0.0)
}

/// How long to nap before the next look, `None` when the piece may go.
pub fn nap(until: f64, now: f64) -> Option<f64> {
    let rest = until - now;
    (rest > 0.0).then(|| rest.min(NAP_MS))
}

fn arguments(v: &Value) -> Result<(String, serde_json::Map<String, Value>), CoreError> {
    let (q, mut m) = Members::tagged(v.clone(), "q", "transfergate question").map_err(bad)?;
    let a = m.string("a").map_err(bad)?;
    m.done().map_err(bad)?;
    let a: Value = serde_json::from_str(&a).map_err(|e| bad(format!("the arguments: {e}")))?;
    let Value::Object(a) = a else { return Err(bad("the arguments are no object".into())) };
    Ok((q, a))
}

fn num(a: &serde_json::Map<String, Value>, k: &str) -> Result<f64, CoreError> {
    a.get(k).and_then(Value::as_f64).ok_or_else(|| bad(format!("`{k}` is no number")))
}

fn text<'a>(a: &'a serde_json::Map<String, Value>, k: &str) -> Result<&'a str, CoreError> {
    a.get(k).and_then(Value::as_str).ok_or_else(|| bad(format!("`{k}` is no text")))
}

/// Text or nothing (`null`, missing).
fn maybe_text<'a>(a: &'a serde_json::Map<String, Value>, k: &str) -> Result<Option<&'a str>, CoreError> {
    match a.get(k) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) => Ok(Some(s)),
        Some(_) => Err(bad(format!("`{k}` is no text"))),
    }
}

fn the_rank(a: &serde_json::Map<String, Value>) -> Result<usize, CoreError> {
    let r = num(a, "rank")?;
    if r.fract() != 0.0 || !(0.0..3.0).contains(&r) {
        return Err(bad(format!("no rank {r}")));
    }
    Ok(r as usize)
}

fn active(a: &serde_json::Map<String, Value>) -> Result<[f64; 3], CoreError> {
    let Some(Value::Array(list)) = a.get("active") else { return Err(bad("`active` is no list".into())) };
    let mut out = [0.0; 3];
    if list.len() != 3 {
        return Err(bad("`active` holds no three counts".into()));
    }
    for (slot, v) in out.iter_mut().zip(list) {
        *slot = v.as_f64().ok_or_else(|| bad("a count is no number".into()))?;
    }
    Ok(out)
}

fn counts(active: &[f64; 3]) -> Value {
    Value::Array(active.iter().map(|n| num_value(*n)).collect())
}

fn the_priority(a: &serde_json::Map<String, Value>) -> Result<usize, CoreError> {
    let p = text(a, "priority")?;
    rank(p).ok_or_else(|| bad(format!("no class `{p}`")))
}

pub fn query(v: &Value) -> Result<Value, CoreError> {
    let (q, a) = arguments(v)?;
    match q.as_str() {
        "kinds" => Ok(json!(TRANSFER_KINDS)),
        "priority" => Ok(priority(maybe_text(&a, "raw")?, text(&a, "kind")?).map_or(Value::Null, Value::String)),
        "priorities" => {
            let raw = maybe_text(&a, "raw")?;
            let o = overrides(raw);
            let mut out = serde_json::Map::new();
            for kind in TRANSFER_KINDS {
                let p = match o.get(kind) {
                    Some(Jv::Str(s)) => String::from_utf16_lossy(s),
                    _ => default_priority(kind).unwrap_or_default().to_string(),
                };
                out.insert(kind.to_string(), Value::String(p));
            }
            Ok(Value::Object(out))
        }
        "setPriority" => Ok(json!({ "write": set_priority(maybe_text(&a, "raw")?, text(&a, "kind")?, maybe_text(&a, "priority")?) })),
        "rate" => Ok(rate(maybe_text(&a, "raw")?).map_or(Value::Null, num_value)),
        "setRate" => {
            let n = match a.get("bytesPerSec") {
                None | Some(Value::Null) => None,
                Some(Value::Number(n)) => n.as_f64(),
                Some(_) => return Err(bad("`bytesPerSec` is no number".into())),
            };
            Ok(json!({ "write": set_rate(n) }))
        }
        "rank" => Ok(json!(the_priority(&a)?)),
        "enter" => {
            let r = the_priority(&a)?;
            let mut act = active(&a)?;
            act[r] += 1.0;
            Ok(json!({ "rank": r, "active": counts(&act) }))
        }
        "higher" => Ok(json!(higher_busy(the_rank(&a)?, &active(&a)?))),
        "deadline" => Ok(num_value(num(&a, "now")? + STARVATION_MS)),
        "nap" => Ok(nap(num(&a, "until")?, num(&a, "now")?).map_or(Value::Null, num_value)),
        "leave" => {
            let r = the_rank(&a)?;
            let mut act = active(&a)?;
            act[r] -= 1.0;
            Ok(json!({ "active": counts(&act), "wake": act[r] == 0.0 }))
        }
        other => Err(bad(format!("no question `{other}`"))),
    }
}
