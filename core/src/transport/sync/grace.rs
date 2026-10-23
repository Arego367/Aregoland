//! The read-only grace window of the previous account secret after a rotation
//! (685, 1531; TS `getPrevAccountSecret` in `src/app/auth/account-secret.ts`).
//!
//! The previous secret lies under [`keys::AREGOLAND_ACCOUNT_SECRET_PREV`], the
//! time it became previous under [`keys::AREGOLAND_ACCOUNT_SECRET_PREV_AT`]
//! (`String(Date.now())`). The window is 14 days. It is decided where the key
//! is USED (1531), not at start: a running engine asks this at every envelope
//! the current key does not open, and drops its derived old key once the
//! answer is `None`.
//!
//! * no stamp, or a stamp that is not a positive number → stamped now, still open;
//! * a stamp in the future (a clock that jumped) → pulled back to now, open;
//! * older than the window → both keys removed, closed.

use crate::doors::keys;
use crate::store::Store;
use crate::transport::Millis;

pub const PREV_GRACE_MS: Millis = 14 * 24 * 60 * 60_000;

fn text(store: &dyn Store, key: &crate::doors::LocalKey) -> Option<String> {
    store.get(key).ok().flatten().map(|b| String::from_utf8_lossy(&b).into_owned())
}

/// JavaScript's `Number(s)` for the stamp as the web app writes it (digits);
/// anything else is not finite here.
fn stamp(s: Option<String>) -> f64 {
    match s {
        None => 0.0, // Number("") = 0
        Some(s) => {
            let t = s.trim();
            if t.is_empty() {
                0.0
            } else {
                t.parse::<f64>().unwrap_or(f64::NAN)
            }
        }
    }
}

/// `getPrevAccountSecret`: the previous secret while its window is open.
pub fn prev_account_secret(store: &dyn Store, now: Millis) -> Option<String> {
    let v = text(store, &keys::AREGOLAND_ACCOUNT_SECRET_PREV)?;
    if v.trim().is_empty() {
        return None;
    }
    let at = stamp(text(store, &keys::AREGOLAND_ACCOUNT_SECRET_PREV_AT));
    if !at.is_finite() || at <= 0.0 || at > now as f64 {
        // A failed write keeps the window open for this call, as in the web app.
        let _ = store.put(&keys::AREGOLAND_ACCOUNT_SECRET_PREV_AT, now.to_string().as_bytes());
        return Some(v);
    }
    if now as f64 - at > PREV_GRACE_MS as f64 {
        clear_prev_account_secret(store);
        return None;
    }
    Some(v)
}

/// `clearPrevAccountSecret`.
pub fn clear_prev_account_secret(store: &dyn Store) {
    let _ = store.remove(&keys::AREGOLAND_ACCOUNT_SECRET_PREV);
    let _ = store.remove(&keys::AREGOLAND_ACCOUNT_SECRET_PREV_AT);
}
