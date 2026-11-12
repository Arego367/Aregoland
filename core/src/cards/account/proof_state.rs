//! Card 2, the identity proof state of the running line (cover 4455 piece d,
//! N2 3642o): the web app's `identity-proof-state.ts` before it ran on the
//! core (1247/2998/3577/3644).
//!
//! The state belongs to the running connection, not to the account — this run's
//! memory, never stored: whether the inbox line logged in without a proof (read
//! from the server's `auth_ok.proven`), why (`touch` — the device did not sign
//! and needs a tap; `other` — it signed and was refused, or needs no tap), and
//! the reproof the notice's button starts: running until the next `auth_ok`,
//! at most 75 s, and a refusal shown for at least 1.5 s.
//!
//! The web keeps the one timer and the two events: every answer says how many
//! change events to fire (`notify`, 0–2 — a refusal that finishes at once
//! notifies twice, as before) and what becomes of the timer (`timer`:
//! `keep`, `clear`, or `{set, then}` — `then` = `finish` or `fail`, the action
//! the web hands back when it fires).

use serde_json::{json, Value};

use crate::jsv::jv::num_value;
use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;

/// TS `REPROOF_MAX_MS`.
const REPROOF_MAX_MS: f64 = 75_000.0;
/// TS `REPROOF_MIN_VISIBLE_MS`.
const REPROOF_MIN_VISIBLE_MS: f64 = 1_500.0;
/// TS `UNPROVEN_RELOGIN_DELAYS_MS`.
pub const UNPROVEN_RELOGIN_DELAYS_MS: [f64; 4] = [5_000.0, 15_000.0, 60_000.0, 300_000.0];

#[derive(Debug, Default)]
pub struct ProofState {
    missing: bool,
    /// `true` = `other`; the default `touch`.
    other: bool,
    running: bool,
    started_at: f64,
    failed: bool,
    /// Whether a timer is set on the web (its kind does not matter here:
    /// every end clears it).
    timer: bool,
}

#[derive(Debug, Clone)]
pub enum Query {
    /// `{missing, cause, running, failed}`.
    State,
    /// TS `proofRetryDueOnForeground`.
    RetryDue,
    /// TS `unprovenReloginDelay`.
    ReloginDelay { proven: bool, sent_proof: bool, needs_touch: bool, attempt: f64 },
    /// TS `UNPROVEN_RELOGIN_DELAYS_MS`.
    Delays,
}

#[derive(Debug, Clone)]
pub enum Action {
    /// TS `noteAuthProven(proven, cause)`.
    Note { proven: bool, other: bool, now: f64 },
    /// TS `requestIdentityReproof`: `{started}` beside the timer.
    Request { now: f64 },
    /// TS `resetIdentityProofState`.
    Reset,
    /// The timer fired: `fail` (75 s without an answer) or `finish` (the minimum shown).
    Timer { then: String, now: f64 },
}

impl Query {
    pub fn from_value(v: Value) -> Result<Query, String> {
        let (q, mut m) = Members::tagged(v, "q", "proof state question")?;
        let out = match q.as_str() {
            "state" => Query::State,
            "retryDue" => Query::RetryDue,
            "reloginDelay" => Query::ReloginDelay { proven: m.bool("proven")?, sent_proof: m.bool("sentProof")?, needs_touch: m.bool("needsTouch")?, attempt: m.opt_number("attempt")?.unwrap_or(f64::NAN) },
            "delays" => Query::Delays,
            other => return Err(format!("proof state question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

fn cause_other(c: &str) -> Result<bool, String> {
    match c {
        "touch" => Ok(false),
        "other" => Ok(true),
        other => Err(format!("proof state: unknown cause `{other}`")),
    }
}

impl Action {
    pub fn from_value(v: Value) -> Result<Action, String> {
        let (op, mut m) = Members::tagged(v, "op", "proof state action")?;
        let out = match op.as_str() {
            "note" => Action::Note { proven: m.bool("proven")?, other: cause_other(&m.opt_string("cause")?.unwrap_or_else(|| "touch".into()))?, now: m.number("now")? },
            "request" => Action::Request { now: m.number("now")? },
            "reset" => Action::Reset,
            "timer" => {
                let then = m.string("then")?;
                if then != "finish" && then != "fail" {
                    return Err(format!("proof state: unknown timer `{then}`"));
                }
                Action::Timer { then, now: m.number("now")? }
            }
            other => return Err(format!("proof state action: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

/// What the web does with its timer after an answer.
enum Timer {
    Keep,
    Clear,
    Set(f64, &'static str),
}

impl Timer {
    fn value(self) -> Value {
        match self {
            Timer::Keep => json!("keep"),
            Timer::Clear => json!("clear"),
            Timer::Set(ms, then) => json!({ "set": num_value(ms), "then": then }),
        }
    }
}

impl ProofState {
    /// TS `endReproof`: the timer cleared; `true` when a run ended.
    fn end(&mut self, timer: &mut Timer) -> bool {
        if self.timer {
            self.timer = false;
            *timer = Timer::Clear;
        }
        if !self.running {
            return false;
        }
        self.running = false;
        true
    }

    /// TS `failReproofVisibly`: `true` when it notified now.
    fn fail_visibly(&mut self, now: f64, timer: &mut Timer) -> bool {
        if self.timer {
            self.timer = false;
            *timer = Timer::Clear;
        }
        let wait = self.started_at + REPROOF_MIN_VISIBLE_MS - now;
        if wait > 0.0 {
            self.timer = true;
            *timer = Timer::Set(wait, "finish");
            false
        } else {
            self.finish(timer)
        }
    }

    /// The `finish` of `failReproofVisibly`.
    fn finish(&mut self, timer: &mut Timer) -> bool {
        if !self.end(timer) {
            return false;
        }
        self.failed = self.missing;
        true
    }

    fn state(&self) -> Value {
        json!({ "missing": self.missing, "cause": if self.other { "other" } else { "touch" }, "running": self.running, "failed": self.failed })
    }
}

pub fn query(s: &ProofState, q: Query) -> Result<Value, CoreError> {
    Ok(match q {
        Query::State => s.state(),
        Query::RetryDue => json!(s.missing && !s.running),
        Query::ReloginDelay { proven, sent_proof, needs_touch, attempt } => {
            if proven || sent_proof || needs_touch {
                Value::Null
            } else {
                // `Math.min(Math.max(0, attempt), last)` — NaN indexes nothing (`undefined`).
                if attempt.is_nan() {
                    Value::Null
                } else {
                    let i = attempt.max(0.0).min((UNPROVEN_RELOGIN_DELAYS_MS.len() - 1) as f64);
                    if i.fract() != 0.0 { Value::Null } else { num_value(UNPROVEN_RELOGIN_DELAYS_MS[i as usize]) }
                }
            }
        }
        Query::Delays => json!(UNPROVEN_RELOGIN_DELAYS_MS.iter().map(|d| num_value(*d)).collect::<Vec<_>>()),
    })
}

pub fn act(s: &mut ProofState, a: Action) -> Result<(Value, bool), CoreError> {
    let mut timer = Timer::Keep;
    let mut extra = json!({});
    let notify = match a {
        Action::Note { proven, other, now } => {
            let next = !proven;
            if next && s.running {
                // Still refused: state now, the running label stays its minimum time.
                s.missing = true;
                s.other = other;
                1 + u8::from(s.fail_visibly(now, &mut timer))
            } else {
                let ended = s.end(&mut timer);
                if !next {
                    s.failed = false;
                }
                if next == s.missing && (!next || other == s.other) && !ended {
                    0
                } else {
                    s.missing = next;
                    s.other = other;
                    1
                }
            }
        }
        Action::Request { now } => {
            if s.running {
                extra = json!({ "started": false });
                0
            } else {
                s.running = true;
                s.failed = false;
                s.started_at = now;
                s.timer = true;
                timer = Timer::Set(REPROOF_MAX_MS, "fail");
                extra = json!({ "started": true });
                1
            }
        }
        Action::Reset => {
            let ended = s.end(&mut timer);
            let failed = s.failed;
            s.failed = false;
            if !s.missing && !ended && !failed {
                0
            } else {
                s.missing = false;
                s.other = false;
                1
            }
        }
        Action::Timer { then, now } => {
            // The web's timer fired: it is gone.
            s.timer = false;
            u8::from(if then == "fail" { s.fail_visibly(now, &mut timer) } else { s.finish(&mut timer) })
        }
    };
    let mut out = json!({ "notify": notify, "timer": timer.value() });
    if let Value::Object(e) = extra {
        for (k, v) in e {
            out[k] = v;
        }
    }
    out["state"] = s.state();
    Ok((out, notify > 0))
}
