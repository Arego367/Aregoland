//! The Nest door's flow rules (5200g; card 10 „Nest — signed and sealed
//! requests", 2916f, 2949f, 3361, 4307h, 4308, 5130), moved into the core from
//! `nest-auth.ts`:
//!
//! * whether a Nest keeps content sealed at rest: the origins remembered for
//!   good (`restOrigins`, `restRemember`: the newest 64), a readable „no"
//!   held five minutes (`restAsked`), the health's answer (`restAnswer`: `rest`
//!   exactly 1, a body that is no object unknown, a refusal read through the
//!   open health — `noSealSays`: a readable health without `seal: 1`);
//! * a request's single retry (`retry`: not when its caller cut it or the
//!   health reached nothing too) and the hand-over a 401 `unauthorized`
//!   starts (`handoverDue`);
//! * the sealed envelope's checks (`envelopeHead`: an object with `v: 1`;
//!   `sealedAnswer`: the answer to this request with a whole status 200–599,
//!   none for 204/304; `answerHeaders`: only text values);
//! * the waits and caps (`limits`);
//! * finding the own Nest in the home network (`home…`, 6775): `nest_home.rs`.
//!
//! What stays on the web: the requests, the seals, the store and the timers.

use serde_json::Value;

use super::Obj;
use crate::jsv::jv::Jv;
use crate::viewmodel::CoreError;

/// The open health's wait.
pub const HEALTH_MS: f64 = 10_000.0;
/// How long a readable „no rest" stands before the Nest is asked again.
pub const REST_NO_RECHECK_MS: f64 = 5.0 * 60_000.0;
/// The origins remembered as keeping content sealed at rest.
pub const REST_ORIGINS_CAP: usize = 64;

fn bad(e: String) -> CoreError {
    CoreError::Format(e)
}

fn arg(m: &mut Obj, k: &str) -> Result<Jv, CoreError> {
    let t = m.string(k).map_err(bad)?;
    Jv::parse(&t).ok_or_else(|| bad(format!("cloud nestAuthFlow: `{k}` is no JSON")))
}

fn num(m: &mut Obj, k: &str) -> Result<f64, CoreError> {
    match m.value(k) {
        Some(Jv::Num(n)) => Ok(n),
        _ => Err(bad(format!("cloud nestAuthFlow: `{k}` is no number"))),
    }
}

fn answer(v: Jv) -> Value {
    Value::String(v.text())
}

/// `typeof v === "object" && v !== null`.
fn is_object(v: &Jv) -> bool {
    matches!(v, Jv::Obj(_) | Jv::Arr(_))
}

/// The stored list's text → its origins (texts only); anything else → none.
fn origins(stored: &Jv) -> Vec<Jv> {
    let Some(t) = stored.as_str() else { return Vec::new() };
    match Jv::parse(&String::from_utf16_lossy(t)) {
        Some(Jv::Arr(a)) => a.into_iter().filter(|o| o.as_str().is_some()).collect(),
        _ => Vec::new(),
    }
}

pub(super) fn query(q: &str, m: &mut Obj) -> Result<Value, CoreError> {
    let flag = |m: &mut Obj, k: &str| m.bool(k).map_err(bad);
    Ok(match q {
        "limits" => {
            let mut o = Jv::obj();
            o.set("healthMs", Jv::Num(HEALTH_MS));
            o.set("restNoRecheckMs", Jv::Num(REST_NO_RECHECK_MS));
            o.set("restOriginsCap", Jv::Num(REST_ORIGINS_CAP as f64));
            answer(Jv::Obj(o))
        }
        "restOrigins" => answer(Jv::Arr(origins(&arg(m, "stored")?))),
        "restRemember" => {
            let list = arg(m, "list")?;
            let origin = m.string("origin").map_err(bad)?;
            let mut l: Vec<Jv> = match list {
                Jv::Arr(a) => a,
                _ => Vec::new(),
            };
            if l.iter().any(|o| o.is_str(&origin)) {
                Value::Null
            } else {
                l.push(Jv::s(&origin));
                let skip = l.len().saturating_sub(REST_ORIGINS_CAP);
                answer(Jv::Arr(l.split_off(skip)))
            }
        }
        "restAsked" => {
            let at = arg(m, "askedAt")?;
            let now = num(m, "now")?;
            Value::Bool(matches!(at, Jv::Num(a) if now - a < REST_NO_RECHECK_MS))
        }
        "restAnswer" => {
            let ok = flag(m, "ok")?;
            let (body, no_seal) = (arg(m, "body")?, arg(m, "noSeal")?);
            let (what, note_no, clear_no) = if !ok {
                match no_seal {
                    Jv::Null => ("askOpen", false, false),
                    Jv::Bool(true) => ("no", true, false),
                    _ => ("unknown", false, false),
                }
            } else if !is_object(&body) {
                ("unknown", false, false)
            } else if matches!(body.get("rest"), Some(Jv::Num(n)) if *n == 1.0) {
                ("yes", false, true)
            } else {
                ("no", true, false)
            };
            let mut o = Jv::obj();
            o.set("answer", Jv::s(what));
            o.set("noteNo", Jv::Bool(note_no));
            o.set("clearNo", Jv::Bool(clear_no));
            answer(Jv::Obj(o))
        }
        "noSealSays" => {
            let ok = flag(m, "ok")?;
            let body = arg(m, "body")?;
            Value::Bool(ok && body.truthy() && is_object(&body) && !matches!(body.get("seal"), Some(Jv::Num(n)) if *n == 1.0))
        }
        "retry" => {
            let (aborted, down) = (flag(m, "aborted")?, flag(m, "healthDown")?);
            Value::Bool(!aborted && !down)
        }
        "handoverDue" => {
            let status = num(m, "status")?;
            let error = arg(m, "error")?;
            Value::Bool(status == 401.0 && error.is_str("unauthorized"))
        }
        "envelopeHead" => {
            let h = arg(m, "head")?;
            Value::Bool(matches!(h, Jv::Obj(_)) && matches!(h.get("v"), Some(Jv::Num(n)) if *n == 1.0))
        }
        "sealedAnswer" => {
            let (head_id, status) = (arg(m, "headId")?, arg(m, "status")?);
            let id = m.string("id").map_err(bad)?;
            // `Number(status)`: a numeric text counts as its number.
            let st = match &status {
                Jv::Num(n) => *n,
                Jv::Str(s) => {
                    let t = String::from_utf16_lossy(s);
                    let t = t.trim();
                    if t.is_empty() { 0.0 } else { t.parse::<f64>().unwrap_or(f64::NAN) }
                }
                Jv::Bool(b) => f64::from(u8::from(*b)),
                Jv::Null => 0.0,
                _ => f64::NAN,
            };
            let whole = st.is_finite() && st.fract() == 0.0 && (200.0..=599.0).contains(&st);
            let mut o = Jv::obj();
            o.set("ok", Jv::Bool(head_id.is_str(&id) && whole));
            o.set("status", Jv::Num(if whole { st } else { 0.0 }));
            o.set("noBody", Jv::Bool(st == 204.0 || st == 304.0));
            answer(Jv::Obj(o))
        }
        "answerHeaders" => {
            let h = arg(m, "h")?;
            let pairs: Vec<Jv> = match &h {
                Jv::Obj(o) => o.iter().filter(|(_, v)| v.as_str().is_some()).map(|(k, v)| Jv::Arr(vec![Jv::s(k), v.clone()])).collect(),
                Jv::Arr(a) => a.iter().enumerate().filter(|(_, v)| v.as_str().is_some()).map(|(i, v)| Jv::Arr(vec![Jv::s(&i.to_string()), v.clone()])).collect(),
                _ => Vec::new(),
            };
            answer(Jv::Arr(pairs))
        }
        // 6775: the own Nest in the home network (`nest_home.rs`), every other name too.
        other => super::nest_home::query(other, m)?,
    })
}
