//! The future-timestamp clamp (TS `src/app/lib/device-sync-clock.ts`, 710e):
//! a sibling with a clock far ahead would win every last-write-wins compare
//! for good. On receipt, every `ts`/`updatedAt` more than five minutes ahead
//! of the receive time becomes the receive time. Robustness, not security —
//! all siblings are the same person.

use serde_json::Value;

use super::json::{iso, parse_iso};

pub const MAX_FUTURE_SKEW_MS: i64 = 5 * 60 * 1000;

/// `clampFutureMs`.
pub fn clamp_future_ms(ms: f64, now: i64) -> f64 {
    if ms > (now + MAX_FUTURE_SKEW_MS) as f64 {
        now as f64
    } else {
        ms
    }
}

/// `clampFutureTimestamps`: walks the event (nested records, snapshot lists),
/// depth-bounded at 6 as in the web app, and clamps in place.
pub fn clamp_future_timestamps(value: &mut Value, now: i64) {
    clamp_at(value, 0, now);
}

fn clamp_at(value: &mut Value, depth: usize, now: i64) {
    if depth > 6 {
        return;
    }
    match value {
        Value::Array(items) => items.iter_mut().for_each(|v| clamp_at(v, depth + 1, now)),
        Value::Object(o) => {
            let max = now + MAX_FUTURE_SKEW_MS;
            for (k, v) in o.iter_mut() {
                match v {
                    Value::String(s) if k == "ts" || k == "updatedAt" => {
                        if parse_iso(s).is_some_and(|t| t > max) {
                            *v = Value::String(iso(now));
                        }
                    }
                    Value::Object(_) | Value::Array(_) => clamp_at(v, depth + 1, now),
                    _ => {}
                }
            }
        }
        _ => {}
    }
}
