//! What a place says whose bytes are missing here, and which own device it
//! fetches them from (4933e), moved into the core from
//! `src/app/lib/media-retrieval.ts` (1830, P14/P16). Asked as card App part
//! `retrieval`:
//!
//! * **the missing-media state** (`state`): in the browser only the app can
//!   fetch (`app-only`, with the devices that report the bytes — none named
//!   means only the app can look; `none` when the account has no other
//!   device); in the app a reporting device that the byte transport reaches
//!   now gives „Original laden" (`reachable`, the first one the transport
//!   names), reporting devices none of which is reachable `unreachable`; no
//!   one reporting is a hint, not a no (1830f) — an own device reachable now
//!   gives a round of asking (`ask`), else `others-offline` while the account
//!   has other devices and `none` when this is its only one.
//! * **the holders' beat** (`numbers`, 5988f): a batch of new media goes to
//!   the own devices as one change after 1.5 s; the reports are compared with
//!   the media stores 20 s after the start, outside its rush.
//!
//! The byte transport's answers (is it running, whom of the holders it
//! reaches, whether any own device is reachable) are asked lazily as the web
//! asked them: the core answers `{ "need": … }` with the next fact it lacks,
//! or `{ "state": … }`. A device carries its roster name trimmed as
//! JavaScript's `trim`, `null` when it has none. Fetching the bytes and
//! storing them under the same id stay on the web.

use serde_json::{json, Value};

use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;

/// How long changed holder buckets are gathered before they are sent.
pub const HOLDER_FLUSH_MS: u32 = 1_500;
/// How long after the start the holder reports are compared with the stores.
pub const HOLDER_RECONCILE_MS: u32 = 20_000;

fn bad(why: String) -> CoreError {
    CoreError::Format(format!("retrieval: {why}"))
}

/// One roster entry: its device id (`None` when it has none) and its name.
#[derive(Debug, Clone)]
pub struct RosterDevice {
    pub device_id: Option<String>,
    pub name: Option<String>,
}

/// What the state is decided from; the transport's facts `None` until asked.
#[derive(Debug, Clone, Default)]
pub struct Facts {
    pub app: bool,
    pub holders: Vec<String>,
    pub roster: Vec<RosterDevice>,
    pub me: Option<String>,
    pub running: Option<bool>,
    pub reachable: Option<Vec<String>>,
    pub own_reachable: Option<bool>,
}

/// The answer: the next transport fact the core lacks, or the state.
#[derive(Debug, Clone, PartialEq)]
pub enum Answer {
    Need(&'static str),
    State(Value),
}

/// `String.prototype.trim`.
fn js_trim(s: &str) -> String {
    let u: Vec<u16> = s.encode_utf16().collect();
    String::from_utf16_lossy(crate::jsv::text::trim(&u))
}

/// `deviceOf`: the first roster entry with this id, its name trimmed, `null` when empty.
fn device_of(roster: &[RosterDevice], device_id: &str) -> Value {
    let name = roster
        .iter()
        .find(|d| d.device_id.as_deref() == Some(device_id))
        .and_then(|d| d.name.as_deref())
        .map(js_trim)
        .filter(|n| !n.is_empty());
    json!({ "deviceId": device_id, "name": name })
}

/// `hasOtherAccountDevices`.
fn has_other_devices(f: &Facts) -> bool {
    f.roster.iter().any(|d| d.device_id != f.me)
}

/// `missingMediaState`, one fact at a time.
pub fn state(f: &Facts) -> Answer {
    let devices = |ids: &[String]| Value::Array(ids.iter().map(|id| device_of(&f.roster, id)).collect());
    let end = |kind: &str| Answer::State(json!({ "kind": kind }));
    if !f.app {
        if !f.holders.is_empty() {
            return Answer::State(json!({ "kind": "app-only", "holders": devices(&f.holders) }));
        }
        return if has_other_devices(f) { Answer::State(json!({ "kind": "app-only", "holders": [] })) } else { end("none") };
    }
    let Some(running) = f.running else { return Answer::Need("running") };
    if !f.holders.is_empty() {
        let reachable: &[String] = if running {
            match &f.reachable {
                Some(r) => r,
                None => return Answer::Need("reachable"),
            }
        } else {
            &[]
        };
        if let Some(first) = reachable.first() {
            return Answer::State(json!({ "kind": "reachable", "holder": device_of(&f.roster, first) }));
        }
        return Answer::State(json!({ "kind": "unreachable", "holders": devices(&f.holders) }));
    }
    if running {
        match f.own_reachable {
            None => return Answer::Need("ownReachable"),
            Some(true) => return end("ask"),
            Some(false) => {}
        }
    }
    if has_other_devices(f) { end("others-offline") } else { end("none") }
}

fn texts(v: &Value, k: &str) -> Result<Vec<String>, CoreError> {
    let Value::Array(items) = v else { return Err(bad(format!("`{k}` is no list"))) };
    items.iter().map(|i| i.as_str().map(str::to_string).ok_or_else(|| bad(format!("`{k}` holds no text")))).collect()
}

/// One optional text member of a roster entry.
fn opt_text(d: &serde_json::Map<String, Value>, k: &str) -> Result<Option<String>, CoreError> {
    match d.get(k) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) => Ok(Some(s.clone())),
        Some(_) => Err(bad(format!("a roster `{k}` is no text"))),
    }
}

pub fn query(v: &Value) -> Result<Value, CoreError> {
    let (q, mut m) = Members::tagged(v.clone(), "q", "retrieval question").map_err(bad)?;
    let a = m.string("a").map_err(bad)?;
    m.done().map_err(bad)?;
    let a: Value = serde_json::from_str(&a).map_err(|e| bad(format!("the arguments: {e}")))?;
    let Value::Object(a) = a else { return Err(bad("the arguments are no object".into())) };
    match q.as_str() {
        "numbers" => Ok(json!({ "flushMs": HOLDER_FLUSH_MS, "reconcileMs": HOLDER_RECONCILE_MS })),
        "state" => {
            let flag = |k: &str| -> Result<Option<bool>, CoreError> {
                match a.get(k) {
                    None | Some(Value::Null) => Ok(None),
                    Some(Value::Bool(b)) => Ok(Some(*b)),
                    Some(_) => Err(bad(format!("`{k}` is no flag"))),
                }
            };
            let app = flag("app")?.ok_or_else(|| bad("`app` is missing".into()))?;
            let holders = texts(a.get("holders").unwrap_or(&Value::Null), "holders")?;
            let Some(Value::Array(rows)) = a.get("roster") else { return Err(bad("`roster` is no list".into())) };
            let mut roster = Vec::with_capacity(rows.len());
            for r in rows {
                let Value::Object(d) = r else { return Err(bad("a roster entry is no object".into())) };
                roster.push(RosterDevice { device_id: opt_text(d, "deviceId")?, name: opt_text(d, "name")? });
            }
            let me = opt_text(&a, "me")?;
            let reachable = match a.get("reachable") {
                None | Some(Value::Null) => None,
                Some(r) => Some(texts(r, "reachable")?),
            };
            let f = Facts { app, holders, roster, me, running: flag("running")?, reachable, own_reachable: flag("ownReachable")? };
            Ok(match state(&f) {
                Answer::Need(n) => json!({ "need": n }),
                Answer::State(s) => json!({ "state": s }),
            })
        }
        other => Err(bad(format!("no question `{other}`"))),
    }
}
