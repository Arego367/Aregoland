//! Finding the OWN linked Nest in the home network (6775; card 10 10.66,
//! 10.91, 10.92; TS `src/app/lib/nest/nest-home-way.ts`). A linked Nest keeps
//! announcing itself as `al-nest[-n].local`; an app that has no working
//! address for it looks there. The shell's search and every request stay with
//! the caller; the rules both apps share are here, asked through part
//! `nestAuthFlow`:
//!
//! * `homeLimits`: the waits;
//! * `homeCandidates`: where to ask — the LINKED Nests a search found, at the
//!   private address they answered from, or, where the app cannot search, the
//!   three names a Nest gives itself. Always at the byte port: the service
//!   record's port is the page's;
//! * `homeCheck`: whose Nest an open `/nest/health` names. Only a key that
//!   certifies its device id counts, and only the very id looked for is „own":
//!   in a friend's home al-nest.local is the friend's Nest, and with two Nests
//!   the other one is no answer either;
//! * `homeDue`: when to look again — a minute after a miss, doubling to half an
//!   hour; a person who opened the page waits at most ten seconds.

use std::net::Ipv4Addr;

use serde_json::{json, Value};

use super::Obj;
use crate::formats::account;
use crate::jsv::jv::Jv;
use crate::viewmodel::CoreError;

/// How long one candidate's open health may take.
pub const HOME_ASK_MS: f64 = 5_000.0;
/// The wait after the first miss; it doubles with every further one.
pub const HOME_BASE_MS: f64 = 60_000.0;
/// The longest wait between two looks.
pub const HOME_MAX_MS: f64 = 30.0 * 60_000.0;
/// The shortest wait between two looks a person asked for.
pub const HOME_FORCE_MS: f64 = 10_000.0;
/// The names a Nest takes in turn (`daemon/nest/nest-mdns.js`).
const NAMES: [&str; 3] = ["al-nest.local", "al-nest-2.local", "al-nest-3.local"];

fn bad(e: String) -> CoreError {
    CoreError::Format(e)
}

fn parsed(m: &mut Obj, k: &str) -> Result<Value, CoreError> {
    let t = m.string(k).map_err(bad)?;
    serde_json::from_str(&t).map_err(|_| bad(format!("cloud nestAuthFlow: `{k}` is no JSON")))
}

fn num(m: &mut Obj, k: &str) -> Result<f64, CoreError> {
    match m.value(k) {
        Some(Jv::Num(n)) => Ok(n),
        _ => Err(bad(format!("cloud nestAuthFlow: `{k}` is no number"))),
    }
}

/// The name a Nest is reached under, `al-nest.local`, `al-nest-2.local`, …,
/// from its service instance `al-nest-2._aregoland-nest._tcp.local`. Not from
/// the record's `host`: a real Nest writes its machine's name there (6775j).
/// Nothing else is shown as a Nest's name.
fn nest_name(instance: &str) -> Option<String> {
    let i = instance.trim_end_matches('.').to_ascii_lowercase();
    let label = i.strip_suffix("._aregoland-nest._tcp.local")?;
    let rest = label.strip_prefix("al-nest")?;
    let ok = rest.is_empty() || rest.strip_prefix('-').is_some_and(|n| !n.is_empty() && n.len() <= 3 && n.bytes().all(|b| b.is_ascii_digit()));
    ok.then(|| format!("{label}.local"))
}

/// Where to ask: `[{ base, shown }]`, each base once.
fn candidates(found: &Value, port: u16) -> Vec<Value> {
    let Some(list) = found.as_array() else {
        return NAMES.iter().map(|n| json!({ "base": format!("http://{n}:{port}"), "shown": format!("http://{n}:{port}") })).collect();
    };
    let mut out: Vec<Value> = Vec::new();
    for n in list {
        if n["state"] != "linked" {
            continue;
        }
        let Some(ip) = n["address"].as_str().and_then(|a| a.parse::<Ipv4Addr>().ok()) else { continue };
        if !(ip.is_private() || ip.is_link_local()) {
            continue;
        }
        let base = format!("http://{ip}:{port}");
        if out.iter().any(|c| c["base"] == base.as_str()) {
            continue;
        }
        let shown = n["instance"].as_str().and_then(nest_name).map_or_else(|| base.clone(), |h| format!("http://{h}:{port}"));
        out.push(json!({ "base": base, "shown": shown }));
    }
    out
}

/// `{ is: "own" | "foreign" | "none", key }` of one open health answer.
fn check(want: &str, health: &Value) -> Value {
    let none = json!({ "is": "none", "key": null });
    let s = &health["seal2"];
    let (Some(id), Some(x), Some(y)) = (s["deviceId"].as_str(), s["x"].as_str(), s["y"].as_str()) else { return none };
    let Some(key) = account::public_from_jwk(&json!({ "kty": "EC", "crv": "P-256", "x": x, "y": y })) else { return none };
    if !account::key_self_certifies(id, &key) {
        return none;
    }
    if account::normalized_id(id) != account::normalized_id(want) {
        return json!({ "is": "foreign", "key": null });
    }
    let mut k = json!({ "deviceId": id, "x": x, "y": y });
    if s["plain"].as_f64() == Some(1.0) {
        k["plain"] = json!(1);
    }
    json!({ "is": "own", "key": k })
}

/// Is it time to look (again)? `asked` = the last look, `misses` = how many in
/// a row found nothing.
fn due(asked: Option<f64>, misses: f64, now: f64, force: bool) -> bool {
    let Some(at) = asked else { return true };
    let wait = if force {
        HOME_FORCE_MS
    } else {
        (HOME_BASE_MS * 2f64.powi((misses.clamp(1.0, 16.0) as i32) - 1)).min(HOME_MAX_MS)
    };
    now - at >= wait
}

pub(super) fn query(q: &str, m: &mut Obj) -> Result<Value, CoreError> {
    Ok(match q {
        "homeLimits" => Value::String(json!({ "askMs": HOME_ASK_MS }).to_string()),
        "homeCandidates" => {
            let found = parsed(m, "found")?;
            let port = num(m, "port")?;
            let port = if port.fract() == 0.0 && (1.0..=65535.0).contains(&port) { port as u16 } else { 8765 };
            Value::String(Value::Array(candidates(&found, port)).to_string())
        }
        "homeCheck" => {
            let want = m.string("want").map_err(bad)?;
            // Whoever answers there wrote this text: unreadable is no answer.
            let health = serde_json::from_str(&m.string("health").map_err(bad)?).unwrap_or(Value::Null);
            Value::String(check(&want, &health).to_string())
        }
        "homeDue" => {
            let asked = parsed(m, "askedAt")?.as_f64();
            let (misses, now) = (num(m, "misses")?, num(m, "now")?);
            Value::Bool(due(asked, misses, now, m.bool("force").map_err(bad)?))
        }
        other => return Err(bad(format!("cloud nestAuthFlow question: unknown variant `{other}`"))),
    })
}
