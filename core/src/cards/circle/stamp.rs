//! The LWW stamps of the group areas (2950c, `area-stamp.ts`) — one reading
//! for all of them.
//!
//! Until 2950 the areas compared their `updatedAt` as strings. A member who
//! sent `"z"` or `"9999-…"` won every later change with it and froze the
//! state for the whole group. Since then:
//!  * an INCOMING stamp must be a valid date and may lie at most
//!    [`FUTURE_TOLERANCE_MS`] ahead of this device's clock — the same
//!    tolerance as the founder proof; otherwise the piece is not taken;
//!  * a stamp that already LIES here and is invalid or too far ahead (from
//!    before 2950) counts as the oldest — the next real change frees the
//!    frozen state again.
//!
//! Compared in milliseconds, never as text. `Date.parse` is [`Ask::date_parse`].
//!
//! Both modules read it (the area switches in the start module, 4005).
//! Kochen's shared meals read it too (`cards::cooking::suggestions`, 4928d);
//! the web's `area-stamp.ts` went with its last reader.

use super::ask::Ask;
use crate::jsv::jv::Jv;

/// `FUTURE_TOLERANCE_MS` of `group-founder-binding.ts`: five minutes.
pub const FUTURE_TOLERANCE_MS: f64 = 5.0 * 60.0 * 1000.0;

/// `areaStampMs(iso, now)`: invalid or too far ahead → 0 (the oldest).
pub fn ms(ask: &mut Ask, v: Option<&Jv>, now: f64) -> f64 {
    match v {
        Some(Jv::Str(s)) if !s.is_empty() => match ask.date_parse(s) {
            Some(ms) if ms.is_finite() && ms <= now + FUTURE_TOLERANCE_MS => ms,
            _ => 0.0,
        },
        _ => 0.0,
    }
}

/// `isAcceptableAreaStamp(iso, now)`: a valid date, not too far ahead.
pub fn acceptable(ask: &mut Ask, v: Option<&Jv>, now: f64) -> bool {
    match v {
        Some(Jv::Str(s)) if !s.is_empty() => ask.date_parse(s).is_some_and(|ms| ms.is_finite() && ms <= now + FUTURE_TOLERANCE_MS),
        _ => false,
    }
}

/// `isAreaStampNewer(a, b)`: `a` acceptable and strictly later than `b`.
pub fn newer(ask: &mut Ask, a: Option<&Jv>, b: Option<&Jv>, now: f64) -> bool {
    if !acceptable(ask, a, now) {
        return false;
    }
    ms(ask, a, now) > ms(ask, b, now)
}

#[cfg(test)]
mod tests {
    #[test]
    fn kochen_reads_the_same_tolerance() {
        assert_eq!(super::FUTURE_TOLERANCE_MS, crate::cards::cooking::suggestions::STAMP_FUTURE_TOLERANCE_MS);
    }
}
