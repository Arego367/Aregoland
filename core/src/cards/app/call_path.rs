//! The call path rules (5462), moved into the core from
//! `src/app/lib/call-path.ts` (5285, 5287). They serve the 1:1 call
//! (`call-manager.ts`), each line of a house call (`space-call-manager.ts`)
//! and test mode. Asked as card App part `callpath`:
//!
//! * **the relay** (`hasRelay`): a list of ICE servers carries a relay when
//!   one of them has a username and a credential (TURN);
//! * **the start** (`start`): the candidate policy a call's connection
//!   starts with and why (for the call trail) — the relay start switched off
//!   on this device → all types; no relay credentials → all types (a
//!   relay-only line without a relay would have no candidate); the chat line
//!   already direct → all types; else over the relay, the direct way follows
//!   in the running call;
//! * **the switch** (`relayStartOn`): the stored relay-start switch of this
//!   device — never set means on, only `off` is off;
//! * **the chosen pair** (`route`): from a statistics report (its records in
//!   the report's order) the pair the transport names
//!   (`selectedCandidatePairId`, Chrome and Safari), else the succeeded pair
//!   marked `selected` (Firefox), else the first succeeded nominated one;
//!   its candidate types and protocol (never an address) and its round trip;
//! * **relayed** (`relayed`): the media runs through the relay when either
//!   end of the chosen pair is a relay candidate.
//!
//! The connection, its statistics and the device store stay on the web.

use serde_json::{json, Value};

use crate::js::js_num;
use crate::jsv::jv::{lossy, Jv};
use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;

fn bad(why: String) -> CoreError {
    CoreError::Format(format!("callpath: {why}"))
}

fn truthy(v: Option<&Jv>) -> bool {
    v.is_some_and(Jv::truthy)
}

fn args(m: &mut Members) -> Result<Jv, CoreError> {
    let a = m.string("a").map_err(bad)?;
    match Jv::parse(&a) {
        Some(v @ Jv::Obj(_)) => Ok(v),
        _ => Err(bad("the arguments are no object".into())),
    }
}

/// `String(v)` of a parsed value (`undefined` for a missing one).
fn js_string(v: Option<&Jv>) -> String {
    match v {
        None => "undefined".into(),
        Some(Jv::Null) => "null".into(),
        Some(Jv::Bool(b)) => b.to_string(),
        Some(Jv::Num(n)) => js_num(*n),
        Some(Jv::Str(s)) => lossy(s),
        Some(Jv::Obj(_)) => "[object Object]".into(),
        Some(Jv::Arr(a)) => a
            .iter()
            .map(|x| if matches!(x, Jv::Null) { String::new() } else { js_string(Some(x)) })
            .collect::<Vec<_>>()
            .join(","),
    }
}

/// `String(v ?? '?')`.
fn or_unknown(v: Option<&Jv>) -> String {
    match v {
        None | Some(Jv::Null) => "?".into(),
        x => js_string(x),
    }
}

/// `servers.some((s) => !!s.username && !!s.credential)`.
fn has_relay(servers: Option<&Jv>) -> Result<bool, CoreError> {
    let Some(Jv::Arr(list)) = servers else { return Err(bad("servers is no list".into())) };
    Ok(list.iter().any(|s| truthy(s.get("username")) && truthy(s.get("credential"))))
}

fn start(a: &Jv) -> Result<Value, CoreError> {
    // `relayStart = true`: only a missing switch takes the default.
    let relay_start = a.get("relayStart").is_none_or(Jv::truthy);
    let (policy, why) = if !relay_start {
        ("all", "direkt (Relay-Start in den Einstellungen aus)")
    } else if !has_relay(a.get("servers"))? {
        ("all", "ohne Relay (keine TURN-Zugangsdaten)")
    } else if truthy(a.get("chatLineDirect")) {
        ("all", "direkt (Chat-Leitung läuft direkt)")
    } else {
        ("relay", "über den Relay, Direktweg folgt im Gespräch")
    };
    Ok(json!({ "policy": policy, "why": why }))
}

/// The report as the web's `Map` by id: `[[id, record], …]` in its order (a
/// `Map` keeps insertion order for every key, an index-like one too; a
/// repeated id keeps its first place and takes the last record).
struct Report(Vec<(String, Jv)>);

impl Report {
    fn get(&self, k: &str) -> Option<&Jv> {
        self.0.iter().find(|(n, _)| n == k).map(|(_, v)| v)
    }
    fn iter(&self) -> impl Iterator<Item = &Jv> {
        self.0.iter().map(|(_, v)| v)
    }
}

fn report(stats: Option<&Jv>) -> Result<Report, CoreError> {
    let Some(Jv::Arr(rows)) = stats else { return Err(bad("stats is no list".into())) };
    let mut map: Vec<(String, Jv)> = Vec::new();
    for row in rows {
        let Jv::Arr(kv) = row else { return Err(bad("a stats row is no pair".into())) };
        let (Some(Jv::Str(k)), Some(r)) = (kv.first(), kv.get(1)) else { return Err(bad("a stats row is no pair".into())) };
        let k = lossy(k);
        match map.iter_mut().find(|(n, _)| *n == k) {
            Some(slot) => slot.1 = r.clone(),
            None => map.push((k, r.clone())),
        }
    }
    Ok(Report(map))
}

fn route(a: &Jv) -> Result<Value, CoreError> {
    let stats = report(a.get("stats"))?;
    let mut pair: Option<&Jv> = None;
    for r in stats.iter() {
        if let (true, Some(Jv::Str(id))) = (r.get("type").is_some_and(|t| t.is_str("transport")), r.get("selectedCandidatePairId")) {
            pair = stats.get(&lossy(id));
            if pair.is_some() {
                break;
            }
        }
    }
    if pair.is_none() {
        for r in stats.iter() {
            if !r.get("type").is_some_and(|t| t.is_str("candidate-pair")) || !r.get("state").is_some_and(|s| s.is_str("succeeded")) {
                continue;
            }
            if matches!(r.get("selected"), Some(Jv::Bool(true))) {
                pair = Some(r);
                break;
            }
            if matches!(r.get("nominated"), Some(Jv::Bool(true))) && pair.is_none() {
                pair = Some(r);
            }
        }
    }
    let Some(pair) = pair else { return Ok(Value::Null) };
    let local = stats.get(&js_string(pair.get("localCandidateId")));
    let remote = stats.get(&js_string(pair.get("remoteCandidateId")));
    let (Some(local), Some(remote)) = (local, remote) else { return Ok(Value::Null) };
    let rtt = match pair.get("currentRoundTripTime") {
        Some(Jv::Num(n)) => Jv::Num(*n).to_value(),
        _ => Value::Null,
    };
    Ok(json!({
        "local": or_unknown(local.get("candidateType")),
        "remote": or_unknown(remote.get("candidateType")),
        "protocol": or_unknown(local.get("protocol")),
        "rtt": rtt,
    }))
}

/// `{"callpath": {"q": "…", "a": "<arguments as JSON text>"}}`.
pub fn query(v: &Value) -> Result<Value, CoreError> {
    let (q, mut m) = Members::tagged(v.clone(), "q", "callpath question").map_err(bad)?;
    let a = args(&mut m)?;
    m.done().map_err(bad)?;
    Ok(match q.as_str() {
        "hasRelay" => json!(has_relay(a.get("servers"))?),
        "start" => start(&a)?,
        "relayStartOn" => json!(!a.get("raw").is_some_and(|r| r.is_str("off"))),
        "route" => route(&a)?,
        "relayed" => {
            let r = a.get("route");
            json!(r.and_then(|r| r.get("local")).is_some_and(|x| x.is_str("relay")) || r.and_then(|r| r.get("remote")).is_some_and(|x| x.is_str("relay")))
        }
        other => return Err(bad(format!("no question `{other}`"))),
    })
}
