//! The Nest secret hand-over's verdict chain (5200w; card 10 10.27, 2949f,
//! 3004t/x, 3005q, 3041k, 5123), moved into the core from
//! `nest-secret-handover.ts` beside part `nestPieces` (the stamp, the signed
//! string, the refusal keys):
//!
//! * the Nest's GET answer (`handoverGet`: 404 a Nest from before —
//!   unsupported —, another refusal unreachable; `handoverInfo`: no device id
//!   or key → not its own, no `mat: 1` → unsupported; `handoverCurrentWhy`);
//! * the device list (`handoverCluster`: this device must be listed, the Nest
//!   on it as a storage device);
//! * the POST's answer (`handoverPost`: taken, current, refused, else
//!   unreachable; the Nest's error only in the form `[a-z_]{1,40}`) and a
//!   request without an answer (`handoverNet`);
//! * the quiet hand-over after a 401 (`silentDue`: at most every ten minutes
//!   per origin; `silentForget`: a cancelled prompt is forgotten;
//!   `silentLine`: the diagnosis line);
//! * the version and the waits (`limits`).
//!
//! What stays on the web: the requests, the keys, the self-certification of
//! the Nest's id, the sealing and the signature.

use serde_json::Value;

use super::Obj;
use crate::jsv::jv::Jv;
use crate::viewmodel::CoreError;

/// The hand-over's form (the sealed body's `v`).
pub const VERSION: f64 = 2.0;
/// A hand-over request's wait.
pub const TIMEOUT_MS: f64 = 15_000.0;
/// The quiet hand-over after a 401 at most this often per origin.
pub const SILENT_RETRY_MS: f64 = 10.0 * 60_000.0;

fn bad(e: String) -> CoreError {
    CoreError::Format(e)
}

fn arg(m: &mut Obj, k: &str) -> Result<Jv, CoreError> {
    let t = m.string(k).map_err(bad)?;
    Jv::parse(&t).ok_or_else(|| bad(format!("cloud nestHandover: `{k}` is no JSON")))
}

fn num(m: &mut Obj, k: &str) -> Result<f64, CoreError> {
    match m.value(k) {
        Some(Jv::Num(n)) => Ok(n),
        _ => Err(bad(format!("cloud nestHandover: `{k}` is no number"))),
    }
}

fn answer(v: Jv) -> Value {
    Value::String(v.text())
}

fn verdict(result: &str, why: Option<String>) -> Value {
    let mut o = Jv::obj();
    o.set("result", Jv::s(result));
    if let Some(w) = why {
        o.set("why", Jv::s(&w));
    }
    answer(Jv::Obj(o))
}

fn status_text(n: f64) -> String {
    Jv::Num(n).text()
}

/// The Nest's error, only in its plain form.
fn error_form(e: &Jv) -> Option<String> {
    let s = String::from_utf16_lossy(e.as_str()?);
    (!s.is_empty() && s.len() <= 40 && s.bytes().all(|b| b.is_ascii_lowercase() || b == b'_')).then_some(s)
}

pub(super) fn query(q: &str, m: &mut Obj) -> Result<Value, CoreError> {
    let flag = |m: &mut Obj, k: &str| m.bool(k).map_err(bad);
    Ok(match q {
        "limits" => {
            let mut o = Jv::obj();
            o.set("version", Jv::Num(VERSION));
            o.set("timeoutMs", Jv::Num(TIMEOUT_MS));
            o.set("silentMs", Jv::Num(SILENT_RETRY_MS));
            answer(Jv::Obj(o))
        }
        "handoverGet" => {
            let (st, ok) = (num(m, "status")?, flag(m, "ok")?);
            if st == 404.0 {
                verdict("unsupported", None)
            } else if !ok {
                verdict("unreachable", Some(format!("get={}", status_text(st))))
            } else {
                Value::Null
            }
        }
        "handoverNet" => {
            let stage = m.string("stage").map_err(bad)?;
            verdict("unreachable", Some(format!("{}=net", if stage == "post" { "post" } else { "get" })))
        }
        "handoverInfo" => {
            let info = arg(m, "info")?;
            let id = info.get("deviceId").filter(|d| d.as_str().is_some_and(|s| !s.is_empty()));
            let key = info.get("publicKeyJwk").filter(|k| k.truthy());
            match (id, key) {
                (Some(_), Some(_)) => {
                    if matches!(info.get("mat"), Some(Jv::Num(n)) if *n == 1.0) {
                        Value::Null
                    } else {
                        // 5123: a Nest that does not say `mat: 1` cannot take the material.
                        verdict("unsupported", Some("no_mat".into()))
                    }
                }
                _ => verdict("not_own", Some(if info.truthy() { "no_nest_key" } else { "no_nest_key unreadable" }.into())),
            }
        }
        "handoverCurrentWhy" => {
            let rotated = arg(m, "rotatedAt")?;
            let own = m.string("own").map_err(bad)?;
            let nest = rotated.as_str().map(String::from_utf16_lossy).unwrap_or_else(|| "none".into());
            Value::String(format!("nest={nest} own={own}"))
        }
        "handoverCluster" => {
            let self_state = m.string("self").map_err(bad)?;
            let (listed, storage) = (flag(m, "listed")?, flag(m, "storage")?);
            if self_state != "listed" {
                verdict("unreachable", Some(format!("device_list={self_state}")))
            } else if !storage {
                verdict("not_own", Some(if listed { "nest_not_storage_device" } else { "nest_not_in_device_list" }.into()))
            } else {
                Value::Null
            }
        }
        "handoverPost" => {
            let (ok, st) = (flag(m, "ok")?, num(m, "status")?);
            let err = arg(m, "error")?;
            let e = error_form(&err).map(|e| format!(" {e}")).unwrap_or_default();
            if ok {
                verdict("handed", None)
            } else if st == 409.0 {
                verdict("current", None)
            } else if st == 403.0 {
                verdict("refused", Some(format!("post=403{e}")))
            } else {
                verdict("unreachable", Some(format!("post={}{e}", status_text(st))))
            }
        }
        "silentDue" => {
            let tried = arg(m, "triedAt")?;
            let now = num(m, "now")?;
            Value::Bool(!matches!(tried, Jv::Num(t) if now - t < SILENT_RETRY_MS))
        }
        "silentForget" => Value::Bool(m.string("result").map_err(bad)? == "cancelled"),
        "silentLine" => {
            let result = m.string("result").map_err(bad)?;
            let why = arg(m, "why")?;
            Value::String(match result.as_str() {
                "skipped" => "result=skipped (quiet hand-over tried within 10 min)".into(),
                "needs_touch" => "result=needs_touch".into(),
                r => match why.as_str() {
                    Some(w) if !w.is_empty() => format!("result={r} {}", String::from_utf16_lossy(w)),
                    _ => format!("result={r}"),
                },
            })
        }
        "handed" => Value::Bool(m.string("result").map_err(bad)? == "handed"),
        other => return Err(bad(format!("cloud nestHandover question: unknown variant `{other}`"))),
    })
}
