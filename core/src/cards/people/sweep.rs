//! The tombstone sweep's marks and decisions (card 4, Support #79/#64, 999b,
//! 2943), moved into the core from `src/app/lib/contact-tombstone-prune.ts`
//! (3882a).
//!
//! A device that really was deleted (the server answers 410 on `/whoami`)
//! is dropped entirely instead of being folded forever as a dead branch. The
//! sweep runs at most every seven days (Aras, 999b: „z.B. alle 7 Tage") and
//! asks only about devices nothing was heard from for seven days — whoever
//! was just connected or called lives visibly. Its mark
//! `aregoland_tombstone_sweep_at` is written BEFORE the questions: a run that
//! breaks off does not ask again at the next start; a mark in the future
//! (clock set back) counts as run out, else the sweep would stay silent.
//!
//! The server keeps a tombstone only 30 days; after that a deleted account
//! answers 404 like one that never existed. A 404 counts — but only on TWO
//! sweeps at least a window apart (first 404 remembered in
//! `aregoland_tombstone_404_seen`, a 200 clears it): one 404 alone may be a
//! missed insert on the server, and a single bad answer must not purge.
//!
//! What stays on the web: the session latch and the online check, gathering
//! the candidates from the other cards' stores (contacts, rosters, chats,
//! call log, guardians) and what each says (a real device id, a deleted
//! account marker, the last incoming call, the last-seen mark), the network,
//! the guardian rule (a child is never left without a guardian, card 2), the
//! purge itself across the stores. The 404 memory is written as it changes
//! (the web wrote it once at the end; the same text lies there after a run).

use serde_json::{json, Value};

use super::js;
use crate::doors::keys;
use crate::js::JsObject;
use crate::jsv::jv::Jv;
use crate::viewmodel::{Context, CoreError};

/// 999b (Aras): at most every seven days.
pub const SWEEP_INTERVAL_MS: f64 = 7.0 * 24.0 * 60.0 * 60.0 * 1000.0;
/// 999b (Aras): and only when nothing was heard from it.
pub const HEARD_RECENTLY_MS: f64 = 7.0 * 24.0 * 60.0 * 60.0 * 1000.0;

#[derive(Debug, Clone)]
pub enum SweepAction {
    /// Is the window open at `now`? Then the mark is set and the sweep runs.
    Begin { now: f64 },
    /// First-404 notes of ids that are no candidates any more go.
    Forget { candidates: Vec<String> },
    /// The server's answer for one candidate (`None` = no answer): purge?
    Verdict { id: String, status: Option<f64>, now: f64 },
}

#[derive(Debug, Clone)]
pub enum SweepQuery {
    /// Did something come from this device lately (incoming call ms, 0 =
    /// none; the last-seen mark)? Then nobody asks the server.
    Heard { call: f64, seen: Option<String>, now: f64 },
    /// The two windows (ms).
    Tables {},
}

/// `Number(mark)` when finite and positive, else 0 (never ran).
fn last_sweep_at(cx: &Context) -> f64 {
    let raw = js::read(cx, &keys::AREGOLAND_TOMBSTONE_SWEEP_AT).unwrap_or_default();
    let n = crate::js::js_number(&Value::String(raw));
    if n.is_finite() && n > 0.0 { n } else { 0.0 }
}

fn seen_map(cx: &Context) -> JsObject<Jv> {
    let raw = js::read(cx, &keys::AREGOLAND_TOMBSTONE_404_SEEN).unwrap_or_else(|| "{}".into());
    match js::parse_stored(&raw) {
        Some(Jv::Obj(o)) => o,
        _ => JsObject::new(),
    }
}

fn save_seen(cx: &Context, map: JsObject<Jv>) {
    if map.is_empty() {
        js::drop(cx, &keys::AREGOLAND_TOMBSTONE_404_SEEN);
    } else {
        js::write(cx, &keys::AREGOLAND_TOMBSTONE_404_SEEN, &Jv::Obj(map).text());
    }
}

pub fn act(cx: &Context, a: SweepAction) -> Result<Value, CoreError> {
    Ok(match a {
        SweepAction::Begin { now } => {
            let last = last_sweep_at(cx);
            if last > 0.0 && last <= now && now - last < SWEEP_INTERVAL_MS {
                json!(false)
            } else {
                js::write(cx, &keys::AREGOLAND_TOMBSTONE_SWEEP_AT, &crate::js::js_num(now));
                json!(true)
            }
        }
        SweepAction::Forget { candidates } => {
            let mut map = seen_map(cx);
            let n = map.len();
            map.retain(|id, _| candidates.iter().any(|c| c == id));
            if map.len() != n {
                save_seen(cx, map);
            }
            Value::Null
        }
        SweepAction::Verdict { id, status, now } => {
            let mut map = seen_map(cx);
            if status == Some(404.0) {
                // A second 404 at least one window after the first: gone.
                let first = match map.get(&id) {
                    Some(Jv::Num(f)) => Some(*f),
                    _ => None,
                };
                if !first.is_some_and(|f| f <= now && now - f >= SWEEP_INTERVAL_MS) {
                    if first.is_none_or(|f| f > now) {
                        map.set(&id, Jv::Num(now));
                        save_seen(cx, map);
                    }
                    return Ok(json!(false));
                }
            } else {
                if status == Some(200.0) && map.contains(&id) {
                    map.remove(&id);
                    save_seen(cx, map);
                    return Ok(json!(false));
                }
                if status != Some(410.0) {
                    return Ok(json!(false));
                }
            }
            if map.contains(&id) {
                map.remove(&id);
                save_seen(cx, map);
            }
            json!(true)
        }
    })
}

pub fn query(q: SweepQuery) -> Result<Value, CoreError> {
    Ok(match q {
        SweepQuery::Heard { call, seen, now } => {
            let heard = (call > 0.0 && call <= now && now - call < HEARD_RECENTLY_MS)
                || seen
                    .and_then(|s| crate::js::parse_iso(&s))
                    .map(|t| t as f64)
                    .is_some_and(|t| t <= now && now - t < HEARD_RECENTLY_MS);
            json!(heard)
        }
        SweepQuery::Tables {} => json!({ "sweepIntervalMs": SWEEP_INTERVAL_MS, "heardRecentlyMs": HEARD_RECENTLY_MS }),
    })
}
