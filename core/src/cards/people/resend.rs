//! The timed resend of pending contact requests and pairing legs (card 4
//! 4.36, 2955bw), the pure schedule, moved into the core from
//! `src/app/lib/contact-request-resend.ts` (3882b).
//!
//! A request the server gives no answer for (`delivered: null`) goes out
//! again on a backoff — every 30 s for the first 5 min, every minute up to 10,
//! after 5 min more, then every 15 min — each gap stretched or shortened by up
//! to a fifth so many senders do not knock in step, at most 4 posts per rolling
//! minute of this device (the server takes 10 and answers more with 429); a
//! request held back by the rate wakes the timer when the oldest post leaves
//! the minute.
//!
//! Why so close at first (6682ai): the wake-up tells the person at once, and
//! whoever taps the notice opens the app within minutes. A phone whose app had
//! ended gets the request only from the next post, and the sender is never told
//! that the other one is there (4.113). An hour holds about 20 posts for one
//! target; the server lets one sender repeat 30 (`takeContactRouteSlots`).
//!
//! What stays on the web: the timer, the posts, the outbox reads, and the
//! random draws (handed in, in the order the schedule takes them).

use serde_json::{json, Value};

use crate::viewmodel::CoreError;

pub const STEPS_MS: [f64; 17] = [
    30_000.0, 30_000.0, 30_000.0, 30_000.0, 30_000.0, 30_000.0, 30_000.0, 30_000.0, 30_000.0, 30_000.0,
    60_000.0, 60_000.0, 60_000.0, 60_000.0, 60_000.0,
    300_000.0, 900_000.0,
];
pub const JITTER: f64 = 0.2;
pub const MAX_PER_MIN: usize = 4;
const MINUTE_MS: f64 = 60_000.0;

#[derive(Debug, Clone)]
pub enum ResendQuery {
    /// `planContactRequestResends(pending, track, now, recentPosts, rand)`.
    Plan { pending: Vec<String>, track: Vec<(String, f64, f64)>, now: f64, recent: Vec<f64>, rands: Vec<f64> },
    /// `contactRequestResendDelay(attempt, rand)`.
    Delay { attempt: f64, rand: f64 },
    /// `postBudget` and `postSlotFreesAt`.
    Budget { recent: Vec<f64>, now: f64 },
    /// The constants.
    Tables {},
}

fn in_window(recent: &[f64], now: f64) -> Vec<f64> {
    let mut v: Vec<f64> = recent.iter().copied().filter(|t| *t > now - MINUTE_MS && *t <= now).collect();
    v.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    v
}

pub fn budget(recent: &[f64], now: f64) -> usize {
    MAX_PER_MIN.saturating_sub(in_window(recent, now).len())
}

pub fn frees_at(recent: &[f64], now: f64) -> f64 {
    let posts = in_window(recent, now);
    if posts.len() < MAX_PER_MIN {
        return now;
    }
    posts[posts.len() - MAX_PER_MIN] + MINUTE_MS
}

/// `Math.round` (half up).
fn js_round(x: f64) -> f64 {
    let f = x.floor();
    if x - f >= 0.5 { f + 1.0 } else { f }
}

/// The gap before resend number `attempt + 1`: the step at `attempt`
/// (clamped to the table; a step that is no whole index is none — NaN, as
/// JavaScript read it), jittered by `rand` (clamped to [0, 1], NaN = ½).
pub fn delay(attempt: f64, rand: f64) -> f64 {
    let i = attempt.max(0.0).min((STEPS_MS.len() - 1) as f64);
    let base = if attempt.is_nan() || i.fract() != 0.0 { f64::NAN } else { STEPS_MS[i as usize] };
    let r = if rand.is_finite() { rand.clamp(0.0, 1.0) } else { 0.5 };
    js_round(base * (1.0 + JITTER * (2.0 * r - 1.0)))
}

fn num(n: f64) -> Value {
    crate::jsv::jv::num_value(n)
}

pub fn query(q: ResendQuery) -> Result<Value, CoreError> {
    Ok(match q {
        ResendQuery::Plan { pending, track, now, recent, rands } => {
            // How many draws the tick takes: one per new entry, one per due one
            // (a new entry is never due — its first gap is at least 24 s).
            let mut ids: Vec<&String> = Vec::new();
            for id in &pending {
                if !ids.contains(&id) {
                    ids.push(id);
                }
            }
            let fresh = ids.iter().filter(|id| !track.iter().any(|(n, _, _)| n == **id)).count();
            let ready = ids.iter().filter(|id| track.iter().any(|(n, _, at)| n == **id && *at <= now)).count();
            let needed = fresh + ready.min(budget(&in_window(&recent, now), now));
            if rands.len() < needed {
                return Ok(json!({ "need": needed - rands.len() }));
            }
            let mut rands = rands.into_iter();
            let mut rand = move || rands.next().unwrap_or(0.5);
            // (id, attempt, nextAt) in the order of `new Set(pending)`.
            let mut next: Vec<(String, f64, f64)> = Vec::new();
            for id in pending {
                if next.iter().any(|(n, _, _)| *n == id) {
                    continue;
                }
                let t = match track.iter().find(|(n, _, _)| *n == id) {
                    Some((_, a, at)) => (id, *a, *at),
                    None => {
                        let d = delay(0.0, rand());
                        (id, 0.0, now + d)
                    }
                };
                next.push(t);
            }
            let window = in_window(&recent, now);
            let mut left = budget(&window, now);
            // Ready ones, the oldest due first (a stable sort: equal times keep their order).
            let mut ready: Vec<usize> = (0..next.len()).filter(|&i| next[i].2 <= now).collect();
            ready.sort_by(|&a, &b| next[a].2.partial_cmp(&next[b].2).unwrap_or(std::cmp::Ordering::Equal));
            let mut due = Vec::new();
            for &i in &ready {
                if left == 0 {
                    break;
                }
                left -= 1;
                due.push(next[i].0.clone());
                let attempt = next[i].1 + 1.0;
                next[i] = (next[i].0.clone(), attempt, now + delay(attempt, rand()));
            }
            let mut wake: Option<f64> = None;
            for (_, _, at) in &next {
                // `Math.min` with NaN is NaN.
                wake = Some(match wake {
                    None => *at,
                    Some(w) if w.is_nan() || at.is_nan() => f64::NAN,
                    Some(w) => w.min(*at),
                });
            }
            if wake.is_some() && due.len() < ready.len() {
                let mut posts = window.clone();
                posts.extend(due.iter().map(|_| now));
                wake = Some((now + 1000.0).max(frees_at(&posts, now)));
            }
            json!({
                "due": due,
                "track": next.iter().map(|(id, a, at)| json!([id, { "attempt": num(*a), "nextAt": num(*at) }])).collect::<Vec<_>>(),
                "wakeAt": wake.map(num),
            })
        }
        ResendQuery::Delay { attempt, rand } => num(delay(attempt, rand)),
        ResendQuery::Budget { recent, now } => json!({ "budget": budget(&recent, now), "freesAt": num(frees_at(&recent, now)) }),
        ResendQuery::Tables {} => json!({ "steps": STEPS_MS.iter().map(|s| num(*s)).collect::<Vec<_>>(), "jitter": JITTER, "maxPerMin": MAX_PER_MIN }),
    })
}
