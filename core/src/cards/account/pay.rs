//! Card 2, the pay state machine (cover 4455 piece d, N2 3642o): the web
//! app's `pay-status.ts` before it ran on the core — one machine for the
//! account and a house's subscription (1168 c; the server mirrors it in
//! `computePayStatusFromExpiry`).
//!
//! * **Switched off** (`PAY_ENFORCEMENT_ENABLED = false`): Aregoland is free,
//!   every entity is `active`; the mechanism stays complete for the day it is
//!   switched on (card 6.59 names what must be decided then).
//! * **Switched on**: no expiry → the stored status or `trial`; an expiry in
//!   the future → `trial` stays `trial`, else `active`; past it, 7 days of
//!   `grace`, then `suspended`, from day 37 `deleted_pending`.
//! * The day counts (grace left, deletion left, days until) round up and
//!   never go below 0; a trial runs 7 days, a top-up adds 30 from the later of
//!   now and the running expiry.
//!
//! The web keeps the date as a German display (`formatDateDE`, the device's
//! zone) and the constants as declarations (the vectors hold them equal).
//! `new Date(iso)` is read in the forms the server and the app write (ISO);
//! a text that is no such time reads as no time (`NaN`), as before.

use serde_json::{json, Value};

use crate::jsv::jv::num_value;
use crate::jsv::wire::Members;
use crate::transport::sync::json::{iso, parse_iso};
use crate::viewmodel::{Context, CoreError};

/// The switch (TS `PAY_ENFORCEMENT_ENABLED`).
pub const PAY_ENFORCEMENT_ENABLED: bool = false;
pub const PAY_GRACE_DAYS: f64 = 7.0;
pub const PAY_SUSPEND_DAYS: f64 = 30.0;
pub const PAY_DELETE_DAY: f64 = PAY_GRACE_DAYS + PAY_SUSPEND_DAYS;
pub const PAY_TRIAL_DAYS: f64 = 7.0;
pub const PAY_TOP_UP_DAYS: f64 = 30.0;
pub const PAY_TOP_UP_PRICE: f64 = 1.0;
const DAY_MS: f64 = 24.0 * 60.0 * 60.0 * 1000.0;

#[derive(Debug, Clone)]
pub enum Query {
    /// The constants (`enabled`, the day counts, the price).
    Constants,
    /// TS `computePayStatusFromExpiry` (`current`/`expiry` absent = null).
    Status { current: Option<String>, expiry: Option<String>, now: f64 },
    /// TS `graceDaysRemaining`.
    GraceDays { expiry: Option<String>, now: f64 },
    /// TS `deleteDaysRemaining`.
    DeleteDays { expiry: Option<String>, now: f64 },
    /// TS `daysUntilIso`.
    DaysUntil { iso: Option<String>, now: f64 },
    /// TS `isPayUnrestricted` / `isPayInGrace` / `isPayRestricted`.
    Is { status: String, what: String },
    /// TS `makeTrialPaidUntil`.
    Trial { now: f64 },
    /// TS `extendPaidUntil`.
    Extend { current: Option<String>, now: f64 },
}

impl Query {
    pub fn from_value(v: Value) -> Result<Query, String> {
        let (q, mut m) = Members::tagged(v, "q", "pay question")?;
        let out = match q.as_str() {
            "constants" => Query::Constants,
            "status" => Query::Status { current: m.opt_string("current")?, expiry: m.opt_string("expiry")?, now: m.number("now")? },
            "graceDays" => Query::GraceDays { expiry: m.opt_string("expiry")?, now: m.number("now")? },
            "deleteDays" => Query::DeleteDays { expiry: m.opt_string("expiry")?, now: m.number("now")? },
            "daysUntil" => Query::DaysUntil { iso: m.opt_string("iso")?, now: m.number("now")? },
            "is" => Query::Is { status: m.string("status")?, what: m.string("what")? },
            "trial" => Query::Trial { now: m.number("now")? },
            "extend" => Query::Extend { current: m.opt_string("current")?, now: m.number("now")? },
            other => return Err(format!("pay question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

/// `new Date(text).getTime()` for a truthy text: NaN where it is no time.
fn time_of(text: &str) -> f64 {
    parse_iso(text).map_or(f64::NAN, |ms| ms as f64)
}

/// `!expiry` — null, undefined and the empty text.
fn given(t: &Option<String>) -> Option<&str> {
    t.as_deref().filter(|s| !s.is_empty())
}

/// TS `computePayStatusFromExpiry` with the switch handed in (the tests drive
/// both sides; the app asks with [`PAY_ENFORCEMENT_ENABLED`]).
pub fn status(enabled: bool, current: Option<&str>, expiry: Option<&str>, now: f64) -> String {
    if !enabled {
        return "active".into();
    }
    let or_trial = || current.unwrap_or("trial").to_string();
    let Some(expiry) = expiry.filter(|e| !e.is_empty()) else { return or_trial() };
    let valid_until = time_of(expiry);
    if valid_until.is_nan() {
        return or_trial();
    }
    if valid_until > now {
        return if current == Some("trial") { "trial".into() } else { "active".into() };
    }
    let delta_days = (now - valid_until) / DAY_MS;
    if delta_days >= PAY_DELETE_DAY {
        "deleted_pending".into()
    } else if delta_days >= PAY_GRACE_DAYS {
        "suspended".into()
    } else {
        "grace".into()
    }
}

/// `Math.max(0, Math.ceil(x))` — NaN stays NaN.
fn ceil_days(x: f64) -> f64 {
    if x.is_nan() {
        return f64::NAN;
    }
    let c = x.ceil();
    if c > 0.0 { c } else { 0.0 }
}

fn days(expiry: Option<&str>, offset_days: f64, now: f64) -> f64 {
    let Some(e) = expiry else { return 0.0 };
    ceil_days((time_of(e) + offset_days * DAY_MS - now) / DAY_MS)
}

/// `new Date(ms).toISOString()` — a time past the representable range throws.
fn iso_of(ms: f64) -> Result<String, CoreError> {
    if !ms.is_finite() || ms.abs() > 8.64e15 {
        return Err(CoreError::Format("RangeError: Invalid time value".into()));
    }
    Ok(iso(ms as i64))
}

pub fn query(_cx: &Context, q: Query) -> Result<Value, CoreError> {
    Ok(match q {
        Query::Constants => json!({
            "enabled": PAY_ENFORCEMENT_ENABLED, "graceDays": num_value(PAY_GRACE_DAYS), "suspendDays": num_value(PAY_SUSPEND_DAYS),
            "deleteDay": num_value(PAY_DELETE_DAY), "trialDays": num_value(PAY_TRIAL_DAYS), "topUpDays": num_value(PAY_TOP_UP_DAYS), "topUpPrice": num_value(PAY_TOP_UP_PRICE),
        }),
        Query::Status { current, expiry, now } => json!(status(PAY_ENFORCEMENT_ENABLED, current.as_deref(), given(&expiry), now)),
        Query::GraceDays { expiry, now } => num_value(days(given(&expiry), PAY_GRACE_DAYS, now)),
        Query::DeleteDays { expiry, now } => num_value(days(given(&expiry), PAY_DELETE_DAY, now)),
        Query::DaysUntil { iso, now } => num_value(days(given(&iso), 0.0, now)),
        Query::Is { status, what } => json!(match what.as_str() {
            "unrestricted" => status == "trial" || status == "active",
            "grace" => status == "grace",
            "restricted" => status == "suspended" || status == "deleted_pending",
            other => return Err(CoreError::Format(format!("pay: unknown question `{other}`"))),
        }),
        Query::Trial { now } => json!(iso_of(now + PAY_TRIAL_DAYS * DAY_MS)?),
        Query::Extend { current, now } => {
            let running = given(&current).map(time_of).filter(|t| *t > now);
            json!(iso_of(running.unwrap_or(now) + PAY_TOP_UP_DAYS * DAY_MS)?)
        }
    })
}
