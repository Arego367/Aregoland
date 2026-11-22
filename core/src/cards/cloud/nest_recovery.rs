//! The Nest recovery's flow (5200h; card 10 „Nest — account recovery", 867,
//! 876, 3301), moved into the core from `nest-recovery.ts` beside part
//! `nestPieces` (the vault, the memo, the health from the Nests' answers):
//!
//! * a deposit (`depositEmpty`: nothing to deposit or no Nest; `depositSort`:
//!   taken, another proof there, not reachable; the memo only when one took
//!   it) and a drop (`dropDone`: the memo goes only when every Nest dropped);
//! * the health's order (`healthPre`: no memo, a memo that no longer fits, no
//!   Nest — then the Nests' answers) and whether the deposit is current
//!   (`current`: the vault's and the proof's fingerprints, no proof is not);
//! * a renewed proof kept only when it went out (`renewKeep`); the silent
//!   refresh (`refreshDue`: a memo, a proof, and not current);
//! * an account recovered from a Nest (`recoverBase`: an `http(s)` address;
//!   `recoverAnswer`: 404 no vault, 401 denied, another refusal unreachable;
//!   `recoverPayload`: a sealed vault text; `recoverOpened`: a vault that does
//!   not open is denied; the time stored as text);
//! * the wait (`limits`).

use serde_json::Value;

use super::Obj;
use crate::jsv::jv::Jv;
use crate::viewmodel::CoreError;

/// The recovery request's wait.
pub const RECOVER_MS: f64 = 15_000.0;

fn bad(e: String) -> CoreError {
    CoreError::Format(e)
}

fn arg(m: &mut Obj, k: &str) -> Result<Jv, CoreError> {
    let t = m.string(k).map_err(bad)?;
    Jv::parse(&t).ok_or_else(|| bad(format!("cloud nestRecovery: `{k}` is no JSON")))
}

fn num(m: &mut Obj, k: &str) -> Result<f64, CoreError> {
    match m.value(k) {
        Some(Jv::Num(n)) => Ok(n),
        _ => Err(bad(format!("cloud nestRecovery: `{k}` is no number"))),
    }
}

fn opt_bool(m: &mut Obj, k: &str) -> Result<Option<bool>, CoreError> {
    match m.value(k) {
        None => Ok(None),
        Some(Jv::Bool(b)) => Ok(Some(b)),
        Some(_) => Err(bad(format!("cloud nestRecovery: `{k}` is no boolean"))),
    }
}

fn answer(v: Jv) -> Value {
    Value::String(v.text())
}

fn status(s: &str) -> Value {
    let mut o = Jv::obj();
    o.set("status", Jv::s(s));
    answer(Jv::Obj(o))
}

pub(super) fn query(q: &str, m: &mut Obj) -> Result<Value, CoreError> {
    let flag = |m: &mut Obj, k: &str| m.bool(k).map_err(bad);
    Ok(match q {
        "limits" => {
            let mut o = Jv::obj();
            o.set("recoverMs", Jv::Num(RECOVER_MS));
            answer(Jv::Obj(o))
        }
        "depositEmpty" => {
            let vault = flag(m, "vault")?;
            let urls = num(m, "urls")?;
            Value::Bool(!vault || urls == 0.0)
        }
        "depositSort" => {
            let answers = arg(m, "answers")?;
            let (mut stored, mut failed, mut conflicts) = (Vec::new(), Vec::new(), Vec::new());
            if let Jv::Arr(a) = &answers {
                for pair in a {
                    let Jv::Arr(two) = pair else { continue };
                    let (Some(url), res) = (two.first(), two.get(1)) else { continue };
                    match res {
                        Some(r) if r.is_str("ok") => stored.push(url.clone()),
                        Some(r) if r.is_str("other_proof") => conflicts.push(url.clone()),
                        _ => failed.push(url.clone()),
                    }
                }
            }
            let took = !stored.is_empty();
            let mut o = Jv::obj();
            o.set("ok", Jv::Bool(took));
            o.set("stored", Jv::Arr(stored));
            o.set("failed", Jv::Arr(failed));
            o.set("conflicts", Jv::Arr(conflicts));
            o.set("save", Jv::Bool(took));
            answer(Jv::Obj(o))
        }
        "dropDone" => {
            let failed = num(m, "failed")?;
            Value::Bool(failed == 0.0)
        }
        "healthPre" => {
            let state = flag(m, "state")?;
            let current = opt_bool(m, "current")?;
            let urls = match m.value("urls") {
                Some(Jv::Num(n)) => Some(n),
                _ => None,
            };
            Value::String(match (state, current, urls) {
                (false, _, _) => "none",
                (true, None, _) => "askCurrent",
                (true, Some(false), _) => "stale",
                (true, Some(true), None) => "askUrls",
                (true, Some(true), Some(n)) if n == 0.0 => "missing",
                _ => "ask",
            }.into())
        }
        "current" => {
            let vault = flag(m, "vault")?;
            let (vault_fp, state_fp, proof_fp, state_proof_fp) = (arg(m, "vaultFp")?, arg(m, "stateFp")?, arg(m, "proofFp")?, arg(m, "stateProofFp")?);
            let proof = flag(m, "proof")?;
            Value::Bool(vault && vault_fp.strict_eq(&state_fp) && proof && state_proof_fp.truthy() && proof_fp.strict_eq(&state_proof_fp))
        }
        "renewKeep" => Value::Bool(flag(m, "ok")?),
        "refreshDue" => {
            let (state, proof) = (flag(m, "state")?, flag(m, "proof")?);
            let current = opt_bool(m, "current")?;
            Value::String(match (state, proof, current) {
                (false, _, _) | (true, false, _) => "no",
                (true, true, None) => "askCurrent",
                (true, true, Some(true)) => "no",
                (true, true, Some(false)) => "deposit",
            }.into())
        }
        "recoverBase" => {
            let url = m.string("url").map_err(bad)?;
            let base = url.trim().trim_end_matches('/').to_string();
            let lower = base.to_ascii_lowercase();
            if lower.starts_with("http://") || lower.starts_with("https://") { Value::String(base) } else { Value::Null }
        }
        "recoverAnswer" => {
            let (st, ok) = (num(m, "status")?, flag(m, "ok")?);
            Value::String(if st == 404.0 { "no_vault" } else if st == 401.0 { "denied" } else if !ok { "unreachable" } else { "read" }.into())
        }
        "recoverPayload" => {
            let p = arg(m, "payload")?;
            match p.get("sealed").and_then(Jv::as_str) {
                Some(s) if !s.is_empty() => {
                    let mut o = Jv::obj();
                    o.set("sealed", Jv::Str(s.to_vec()));
                    answer(Jv::Obj(o))
                }
                _ => status("no_vault"),
            }
        }
        "recoverOpened" => {
            let opened = flag(m, "opened")?;
            let stored = arg(m, "storedAt")?;
            if !opened {
                status("denied")
            } else {
                let mut o = Jv::obj();
                o.set("status", Jv::s("ok"));
                o.set("storedAt", if stored.as_str().is_some() { stored } else { Jv::s("") });
                answer(Jv::Obj(o))
            }
        }
        other => return Err(bad(format!("cloud nestRecovery question: unknown variant `{other}`"))),
    })
}
