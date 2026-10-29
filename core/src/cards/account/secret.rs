//! The account secret on this device (card 2 2.7 „Konto-Geheimnis", 662,
//! 685, 1531), moved into the core from `src/app/auth/account-secret.ts`
//! (3642o, card 2 rest part 6, 3996a):
//!
//! * the stored secret `aregoland_account_secret` (read past the shelf: a
//!   refused write does not count, as `localStorage.getItem` read it) and
//!   its write;
//! * the read grace after a rotation: the previous secret
//!   `aregoland_account_secret_prev` with its start on this device's clock
//!   `aregoland_account_secret_prev_at` — a missing, broken or future stamp
//!   becomes now, after 14 days both go (`PREV_GRACE_MS`, 1531c);
//! * taking a rotated secret: the current one becomes the grace, the
//!   rotation's guard `aregoland_account_secret_rotated_at` is written after
//!   the secret itself.
//!
//! **Start module** (card 0.134.5): the device sync and the cloud keys read
//! the secret and its grace synchronously when they start.
//!
//! What stays on the web: making a fresh secret (randomness), the session's
//! stand-in when the store refuses (`memoryFallbackSecret`), and what the
//! cloud backup forgets on a new secret (card 10's records, written there).

use serde_json::{json, Value};

use crate::doors::{keys, LocalKey};
use crate::js::js_number;
use crate::jsv::text::trim;
use crate::jsv::jv::u16s;
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

/// How long the read grace stands at most (1531c): the same 14 days the
/// removal note of `removed-devices.ts` carries.
pub const PREV_GRACE_MS: i64 = 14 * 24 * 60 * 60_000;

#[derive(Debug, Clone)]
pub enum Query {
    /// TS `getAccountSecret`'s stored half.
    Current,
    /// TS `getAccountSecretRotatedAt`.
    RotatedAt,
}

#[derive(Debug, Clone)]
pub enum Action {
    /// TS `getPrevAccountSecret` (it writes: a stamp, or the end of the grace).
    Prev,
    /// TS `clearPrevAccountSecret`.
    ClearPrev,
    /// The secret's write of `setAccountSecret` / `ensureAccountSecret`.
    Put { secret: String },
    /// The first half of `applyRotatedAccountSecret`: the trimmed secret (or
    /// `null`, nothing written), the current one laid down as the grace.
    Rotate { secret: String, rotated_at: String, current: Option<String> },
    /// The last write of `applyRotatedAccountSecret`: the rotation's guard.
    Guard { rotated_at: String },
}

impl Query {
    pub fn from_value(v: Value) -> Result<Query, String> {
        let (q, m) = Members::tagged(v, "q", "secret question")?;
        let out = match q.as_str() {
            "current" => Query::Current,
            "rotatedAt" => Query::RotatedAt,
            other => return Err(format!("secret question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

impl Action {
    pub fn from_value(v: Value) -> Result<Action, String> {
        let (op, mut m) = Members::tagged(v, "op", "secret action")?;
        let out = match op.as_str() {
            "prev" => Action::Prev,
            "clearPrev" => Action::ClearPrev,
            "put" => Action::Put { secret: m.string("secret")? },
            "rotate" => Action::Rotate { secret: m.string("secret")?, rotated_at: m.string("rotatedAt")?, current: m.opt_string("current")? },
            "guard" => Action::Guard { rotated_at: m.string("rotatedAt")? },
            other => return Err(format!("secret action: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

// ── the store ───────────────────────────────────────────────────────────────

/// `localStorage.getItem(key)`: only what the store took.
pub(super) fn committed(cx: &Context, key: &LocalKey) -> Option<String> {
    cx.store.get_committed(key).ok().flatten().and_then(|b| String::from_utf8(b).ok())
}

/// `writeLocal(key, value)`: `false` when the store refused.
pub(super) fn put(cx: &Context, key: &LocalKey, value: &str) -> bool {
    cx.store.put(key, value.as_bytes()).is_ok()
}

pub(super) fn remove(cx: &Context, key: &LocalKey) {
    let _ = cx.store.remove(key);
}

/// `v && v.trim()`: a text with more than JavaScript's white space.
pub(super) fn filled(v: &str) -> bool {
    !trim(&u16s(v)).is_empty()
}

fn js_trim(v: &str) -> String {
    String::from_utf16_lossy(trim(&u16s(v)))
}

/// A stored text with more than white space, or nothing.
fn stored_filled(cx: &Context, key: &LocalKey) -> Option<String> {
    committed(cx, key).filter(|v| filled(v))
}

/// TS `String(Date.now())`.
fn stamp(ms: i64) -> String {
    ms.to_string()
}

/// TS `getAccountSecretRotatedAt`: the guard of the rotation taken here.
pub(super) fn rotated_at(cx: &Context) -> Option<String> {
    stored_filled(cx, &keys::AREGOLAND_ACCOUNT_SECRET_ROTATED_AT)
}

fn clear_prev(cx: &Context) {
    remove(cx, &keys::AREGOLAND_ACCOUNT_SECRET_PREV);
    remove(cx, &keys::AREGOLAND_ACCOUNT_SECRET_PREV_AT);
}

/// TS `getPrevAccountSecret`: the grace, its stamp kept honest.
pub(super) fn prev(cx: &Context) -> Option<String> {
    let v = stored_filled(cx, &keys::AREGOLAND_ACCOUNT_SECRET_PREV)?;
    // `Number(localStorage.getItem(..) ?? "")`: a missing stamp reads 0.
    let at_text = committed(cx, &keys::AREGOLAND_ACCOUNT_SECRET_PREV_AT).unwrap_or_default();
    let at = js_number(&Value::String(at_text));
    let now = cx.clock.now();
    if !at.is_finite() || at <= 0.0 {
        put(cx, &keys::AREGOLAND_ACCOUNT_SECRET_PREV_AT, &stamp(now));
        return Some(v);
    }
    // A clock that was set back must not lengthen the grace.
    if at > now as f64 {
        put(cx, &keys::AREGOLAND_ACCOUNT_SECRET_PREV_AT, &stamp(now));
        return Some(v);
    }
    if now as f64 - at > PREV_GRACE_MS as f64 {
        clear_prev(cx);
        return None;
    }
    Some(v)
}

pub fn query(cx: &Context, q: Query) -> Result<Value, CoreError> {
    Ok(match q {
        Query::Current => json!(stored_filled(cx, &keys::AREGOLAND_ACCOUNT_SECRET)),
        Query::RotatedAt => json!(rotated_at(cx)),
    })
}

/// The answer and whether anything was written (the notice goes out only then).
pub fn act(cx: &Context, a: Action) -> Result<(Value, bool), CoreError> {
    Ok(match a {
        Action::Prev => {
            // Whether it writes is the store's business; the grace is no screen's state.
            (json!(prev(cx)), false)
        }
        Action::ClearPrev => {
            clear_prev(cx);
            (Value::Null, false)
        }
        Action::Put { secret } => (json!(put(cx, &keys::AREGOLAND_ACCOUNT_SECRET, &secret)), false),
        Action::Rotate { secret, rotated_at, current } => {
            let normalized = js_trim(&secret);
            if normalized.is_empty() || rotated_at.is_empty() {
                return Ok((Value::Null, false));
            }
            if let Some(current) = current.filter(|c| !c.is_empty() && *c != normalized) {
                put(cx, &keys::AREGOLAND_ACCOUNT_SECRET_PREV, &current);
                // The grace counts from HERE, on this device's clock: the
                // issuer's `rotatedAt` comes from another device.
                put(cx, &keys::AREGOLAND_ACCOUNT_SECRET_PREV_AT, &stamp(cx.clock.now()));
            }
            (json!(normalized), false)
        }
        Action::Guard { rotated_at } => (json!(put(cx, &keys::AREGOLAND_ACCOUNT_SECRET_ROTATED_AT, &rotated_at)), false),
    })
}
