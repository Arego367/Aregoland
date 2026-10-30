//! The house's age levels on the server (`spaces-api.ts`): the founder's
//! heartbeat that keeps a hand approval alive (`sendFskHeartbeat`,
//! `maybeFskHeartbeat`: every seven days, a refused house rests an hour,
//! 2955ea), the approval's state with the floor we raised (`fetchFskStatus`,
//! 1134a/1266/3400 — founder-signed, the proof in headers since 3642at), the
//! levels the founder sets on their own (`setSpaceFskLevels`, 1714: the
//! normalised set is in the signed string), and the e-mail form check
//! (`isEmailShaped`, 1103p — the server checks the same form).

use serde_json::Value;

use super::directory::keyed;
use super::{got, ret, route, stored_map, string_of, time_of, wire, Got, Run};
use crate::cards::app::fsk::normalize_fsk_levels;
use crate::cards::house::js::{self, assign, R};
use crate::cards::people::js::{self as pjs};
use crate::doors::keys;
use crate::jsv::jv::{Jv, U16};
use crate::jsv::text::{js_space, trim};
use crate::jsv::wire::Members;
use crate::transport::api::Call;

pub const OPS: [&str; 5] = ["sendFskHeartbeat", "maybeFskHeartbeat", "fetchFskStatus", "isEmailShaped", "setSpaceFskLevels"];

/// `FSK_HEARTBEAT_INTERVAL_MS`: checked every seven days (the server's
/// approval runs out after thirty).
pub const FSK_HEARTBEAT_INTERVAL_MS: f64 = 7.0 * 24.0 * 60.0 * 60.0 * 1000.0;
/// `FSK_HEARTBEAT_REFUSED_RETRY_MS`: a house the server refused rests an hour.
pub const FSK_HEARTBEAT_REFUSED_RETRY_MS: f64 = 60.0 * 60.0 * 1000.0;

pub fn run(r: &mut Run, op: &str, m: &mut Members) -> R<Value> {
    match op {
        "sendFskHeartbeat" => {
            let (space, founder, key) = (js::arg(m, "spaceId")?, js::arg(m, "gruenderId")?, js::arg(m, "key")?);
            let out = got!(post(r, space.as_ref(), founder.as_ref(), key.as_ref()), "failed");
            ret(Some(Jv::Bool(out == "ok")))
        }
        "maybeFskHeartbeat" => {
            let (space, founder, key) = (js::arg(m, "spaceId")?, js::arg(m, "gruenderId")?, js::arg(m, "key")?);
            let (refused_at, in_flight) = (js::arg(m, "refusedAt")?, js::arg(m, "inFlight")?);
            let id = pjs::key_of(space.as_ref());
            let map = stored_map(r.cx, &keys::AREGOLAND_FSK_HEARTBEATS);
            let last = pjs::index(Some(&map), &id)?;
            if pjs::truthy(last.as_ref()) {
                let then = time_of(r.ask, last.as_ref());
                if r.ask.needs() {
                    return Ok(Value::Null);
                }
                if then.is_some_and(|t| r.now() - t < FSK_HEARTBEAT_INTERVAL_MS) {
                    return ret(None);
                }
            }
            if let Some(Jv::Num(at)) = refused_at {
                if at != 0.0 && r.now() - at < FSK_HEARTBEAT_REFUSED_RETRY_MS {
                    return ret(None);
                }
            }
            if pjs::truthy(in_flight.as_ref()) {
                return ret(None);
            }
            let out = got!(post(r, space.as_ref(), founder.as_ref(), key.as_ref()), "failed");
            if out == "ok" {
                let mut fresh = stored_map(r.cx, &keys::AREGOLAND_FSK_HEARTBEATS);
                assign(&mut fresh, &id, js::s(&crate::transport::sync::json::iso(r.now() as i64)))?;
                if r.write {
                    pjs::write(r.cx, &keys::AREGOLAND_FSK_HEARTBEATS, &fresh.text());
                }
            }
            // The web keeps the hour of a refusal (`refused`) in its memory.
            ret(Some(js::s(out)))
        }
        "fetchFskStatus" => {
            let (space, founder, key) = (js::arg(m, "spaceId")?, js::arg(m, "gruenderId")?, js::arg(m, "key")?);
            status(r, space.as_ref(), founder.as_ref(), key.as_ref())
        }
        "isEmailShaped" => {
            let v = js::arg(m, "value")?;
            let Some(Jv::Str(s)) = v else { return Err(pjs::type_err()) };
            ret(Some(Jv::Bool(email_shaped(trim(&s)))))
        }
        "setSpaceFskLevels" => {
            let (space, founder, levels, key) = (js::arg(m, "spaceId")?, js::arg(m, "gruenderId")?, js::arg(m, "levels")?, js::arg(m, "key")?);
            set_levels(r, space.as_ref(), founder.as_ref(), levels.as_ref(), key.as_ref())
        }
        _ => Err(crate::cards::house::unknown("server", op)),
    }
}

/// `postFskHeartbeat`: `ok`, `refused` (the server answered for good: no
/// hand approval, revoked, not the founder) or `failed`.
fn post(r: &mut Run, space: Option<&Jv>, founder: Option<&Jv>, key: Option<&Jv>) -> Got<&'static str> {
    let call = Call::new(route("fsk-heartbeat"), &string_of(founder))
        .field("space_id", space.map(wire).unwrap_or(Value::Null))
        .field("gruender_id", founder.map(wire).unwrap_or(Value::Null));
    match r.signed(&keyed(call, key), None) {
        Got::Wait => Got::Wait,
        Got::Threw => Got::Ok("failed"),
        Got::Ok(rp) if rp.ok() => Got::Ok("ok"),
        Got::Ok(rp) => Got::Ok(if [403.0, 404.0, 410.0].contains(&rp.status) { "refused" } else { "failed" }),
    }
}

fn first_level(v: Option<&Jv>) -> Option<Jv> {
    normalize_fsk_levels(&v.map(Jv::to_value).unwrap_or(Value::Null)).and_then(|l| l.first().map(|x| Jv::Num(*x as f64)))
}

fn levels_jv(v: &Value) -> Option<Jv> {
    normalize_fsk_levels(v).map(|l| Jv::Arr(l.into_iter().map(|x| Jv::Num(x as f64)).collect()))
}

/// `readFskFloor(raw)` (3400, DSA Art. 17): our statement of reasons — never
/// who reported.
fn floor(raw: Option<&Jv>) -> Jv {
    if !raw.is_some_and(|v| v.truthy() && js::is_object(Some(v))) {
        return Jv::Null;
    }
    let f = |k: &str| js::opt(raw, k);
    let (Some(level), Some(from), Some(set_at @ Jv::Str(_))) = (first_level(f("level").as_ref()), first_level(f("from").as_ref()), f("set_at")) else {
        return Jv::Null;
    };
    let mut o = Jv::obj();
    o.set("level", level);
    o.set("from", from);
    o.set("setAt", set_at);
    o.set("category", f("category").filter(|c| c.as_str().is_some()).unwrap_or_else(|| js::s("other")));
    o.set("reason", match f("reason") {
        Some(Jv::Str(s)) => Jv::Str(s.iter().copied().take(2000).collect::<U16>()),
        _ => js::s(""),
    });
    o.set("byReport", Jv::Bool(matches!(f("by_report"), Some(Jv::Bool(true)))));
    Jv::Obj(o)
}

/// `fetchFskStatus`: `null` for anyone but the founder, as on no network.
fn status(r: &mut Run, space: Option<&Jv>, founder: Option<&Jv>, key: Option<&Jv>) -> R<Value> {
    if !pjs::truthy(space) || !pjs::truthy(founder) {
        return ret(Some(Jv::Null));
    }
    let call = Call::new(route("fsk-status"), &string_of(founder)).path(&string_of(space)).query("gruender_id", &string_of(founder));
    let rp = got!(r.signed(&keyed(call, key), None), return ret(Some(Jv::Null)));
    let data = match rp.json() {
        Some(d) if rp.ok() && d.truthy() && js::is_object(Some(&d)) => d,
        _ => return ret(Some(Jv::Null)),
    };
    let g = |k: &str| js::opt(Some(&data), k);
    let stufe = match g("fsk_stufe") {
        Some(n @ Jv::Num(_)) => n,
        _ => Jv::Num(18.0),
    };
    let stufen = g("fsk_stufen")
        .and_then(|v| levels_jv(&v.to_value()))
        .or_else(|| levels_jv(&stufe.to_value()))
        .unwrap_or_else(|| Jv::Arr(vec![Jv::Num(18.0)]));
    let mut o = Jv::obj();
    o.set("approved", Jv::Bool(pjs::truthy(g("approved").as_ref())));
    o.set("fsk_stufe", stufe);
    o.set("fsk_stufen", stufen);
    o.set("letzter_heartbeat", g("letzter_heartbeat").filter(|v| v.as_str().is_some()).unwrap_or(Jv::Null));
    o.set("revoked", Jv::Bool(pjs::truthy(g("revoked").as_ref())));
    o.set("floor", floor(g("aregoland_floor").as_ref()));
    ret(Some(Jv::Obj(o)))
}

/// `/^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/u` on the trimmed text: one `@`, no
/// white space, a dot with something after it right of the `@`.
pub fn email_shaped(s: &[u16]) -> bool {
    let at = u16::from(b'@');
    let dot = u16::from(b'.');
    if s.iter().any(|&u| js_space(u)) {
        return false;
    }
    let Some(i) = s.iter().position(|&u| u == at) else { return false };
    let (local, domain) = (&s[..i], &s[i + 1..]);
    if local.is_empty() || domain.contains(&at) {
        return false;
    }
    let parts: Vec<&[u16]> = domain.split(|&u| u == dot).collect();
    parts.len() >= 2 && parts.iter().all(|p| !p.is_empty())
}

/// `setSpaceFskLevels` (1714): the founder sets the levels on their own; only the
/// server decides whether he is the founder (S17).
fn set_levels(r: &mut Run, space: Option<&Jv>, founder: Option<&Jv>, levels: Option<&Jv>, key: Option<&Jv>) -> R<Value> {
    let failed = |e: Jv| {
        let mut o = Jv::obj();
        o.set("ok", Jv::Bool(false));
        o.set("error", e);
        ret(Some(Jv::Obj(o)))
    };
    let Some(set) = levels_jv(&levels.map(Jv::to_value).unwrap_or(Value::Null)) else { return failed(js::s("fsk_levels_invalid")) };
    let call = Call::new(route("space-fsk-set"), &string_of(founder))
        .field("space_id", space.map(wire).unwrap_or(Value::Null))
        .field("gruender_id", founder.map(wire).unwrap_or(Value::Null))
        .field("fsk_stufen", set.to_value());
    let rp = got!(r.signed(&keyed(call, key), None), return failed(js::s("offline")));
    // `await res.json().catch(() => ({}))`; `null.error` throws: offline.
    let json = rp.json().unwrap_or_else(|| Jv::Obj(Jv::obj()));
    if matches!(json, Jv::Null) {
        return failed(js::s("offline"));
    }
    if !rp.ok() {
        let e = js::opt(Some(&json), "error").filter(Jv::truthy).unwrap_or_else(|| js::s(&format!("http_{}", crate::js::js_num(rp.status))));
        return failed(e);
    }
    let back = js::opt(Some(&json), "fsk_stufen").and_then(|v| levels_jv(&v.to_value())).unwrap_or(set);
    let mut o = Jv::obj();
    o.set("ok", Jv::Bool(true));
    o.set("fsk_stufen", back);
    ret(Some(Jv::Obj(o)))
}
