//! Who of the own siblings is woken now, and when the rest (634a, 2943,
//! 3491, 5308; 5985b): the rules of the web's `wakeOwnDevices` and its kept
//! heal counts, one function for the web (account card part `sync`,
//! questions `wakePlan` / `healDrop`) and for [`super::SyncEngine`].
//!
//! * Each sibling is woken at most every [`WAKE_THROTTLE_MS`] (634a).
//! * The whole schedule stays inside [`WAKE_BUDGET_PER_WINDOW`] per
//!   [`WAKE_WINDOW_MS`] (2943, under the server's pots on
//!   `/push/sync-wakeup`); the sibling waiting longest goes first, the rest on
//!   one timer once the window frees up.
//! * On the heal tick a sibling not reached since waits a doubling pause
//!   (30 s, 1, 2 … up to [`HEAL_WAKE_MAX_GAP_MS`]) and is woken at most
//!   [`HEAL_WAKES_PER_ABSENCE`] times per absence (3491); the count, its first
//!   and its last heal wake-up are kept on the device (5308,
//!   `aregoland_device_sync_heal_wakes`) and forgotten
//!   [`HEAL_COUNT_KEEP_MS`] after the first; a meeting drops them.
//!
//! The kept counts travel as the stored TEXT, read as `JSON.parse` reads it
//! and written as `JSON.stringify` writes it (member order, number form).

use std::collections::HashMap;

use serde_json::{json, Value};

use super::json::{js_members, js_num, raw_elements, JsObject};

pub const WAKE_THROTTLE_MS: f64 = 30_000.0;
pub const WAKE_BUDGET_PER_WINDOW: usize = 30;
pub const WAKE_WINDOW_MS: f64 = 61_000.0;
pub const HEAL_WAKES_PER_ABSENCE: f64 = 10.0;
pub const HEAL_WAKE_MAX_GAP_MS: f64 = 30.0 * 60_000.0;
pub const HEAL_COUNT_KEEP_MS: f64 = 7.0 * 24.0 * 60.0 * 60_000.0;

/// One kept heal count.
#[derive(Debug, Clone, Copy, PartialEq)]
struct HealSpent {
    count: f64,
    since: f64,
    at: f64,
}

/// One entry as the web takes it: an object with three numbers.
fn spent(raw: &str) -> Option<HealSpent> {
    let Ok(Value::Object(o)) = serde_json::from_str::<Value>(raw) else { return None };
    let n = |k: &str| o.get(k).and_then(Value::as_f64);
    Some(HealSpent { count: n("count")?, since: n("since")?, at: n("at")? })
}

/// The kept text read (unreadable, not an object: nothing kept).
fn heal_read(text: &str) -> JsObject<HealSpent> {
    let mut m = JsObject::new();
    if text.is_empty() {
        return m;
    }
    if let Some(members) = js_members(text) {
        for (t, raw) in members.iter() {
            if let Some(v) = spent(raw) {
                m.set(t, v);
            }
        }
    } else if let Some(elements) = raw_elements(text) {
        for (i, raw) in elements.iter().enumerate() {
            if let Some(v) = spent(raw) {
                m.set(&i.to_string(), v);
            }
        }
    }
    m
}

/// Read, one past [`HEAL_COUNT_KEEP_MS`] forgotten; `true` when one was.
fn heal_kept(text: &str, now: f64) -> (JsObject<HealSpent>, bool) {
    let mut m = heal_read(text);
    let before = m.len();
    m.retain(|_, v| now - v.since <= HEAL_COUNT_KEEP_MS);
    let dropped = m.len() != before;
    (m, dropped)
}

fn heal_write(m: &JsObject<HealSpent>) -> String {
    m.to_json(|v| format!("{{\"count\":{},\"since\":{},\"at\":{}}}", js_num(v.count), js_num(v.since), js_num(v.at)))
}

/// One call of `wakeOwnDevices`.
#[derive(Debug, Clone)]
pub struct WakeAsk<'a> {
    /// The known own devices, in the manager's order.
    pub known: &'a [String],
    pub own: &'a str,
    pub now: f64,
    /// Send times of the wake-ups in the current window.
    pub sent_at: &'a [f64],
    /// The last wake-up per sibling.
    pub wake_at: &'a HashMap<String, f64>,
    /// The heal tick asks.
    pub heal: bool,
    /// The kept heal counts as text (`""` = none); read only when `heal`.
    pub heal_text: Option<&'a str>,
    /// The signing key is there (none: nothing is sent).
    pub key: bool,
    /// A timer for the rest is armed already.
    pub timer: bool,
}

#[derive(Debug, Clone, PartialEq)]
pub struct WakeAnswer {
    pub sent_at: Vec<f64>,
    pub wake_at: HashMap<String, f64>,
    /// Who is woken now, in this order.
    pub send: Vec<String>,
    /// The kept counts after this call (as handed in when not `heal`).
    pub heal_text: Option<String>,
    /// The kept text changed: write it.
    pub save: bool,
    /// Arm the timer for the rest in this many ms.
    pub timer_ms: Option<f64>,
}

pub fn plan(a: &WakeAsk) -> WakeAnswer {
    if a.known.is_empty() {
        return WakeAnswer {
            sent_at: a.sent_at.to_vec(),
            wake_at: a.wake_at.clone(),
            send: Vec::new(),
            heal_text: a.heal_text.map(str::to_string),
            save: false,
            timer_ms: None,
        };
    }
    let now = a.now;
    let mut sent_at: Vec<f64> = a.sent_at.iter().copied().filter(|t| now - t < WAKE_WINDOW_MS).collect();
    let mut wake_at = a.wake_at.clone();
    let (mut heal, mut save) = match a.heal {
        true => {
            let (m, dropped) = heal_kept(a.heal_text.unwrap_or(""), now);
            (Some(m), dropped)
        }
        false => (None, false),
    };
    let gap_for = |heal: &Option<JsObject<HealSpent>>, t: &str| -> f64 {
        let Some(h) = heal else { return WAKE_THROTTLE_MS };
        let n = h.get(t).map_or(0.0, |v| v.count);
        if n >= HEAL_WAKES_PER_ABSENCE {
            f64::INFINITY
        } else {
            (WAKE_THROTTLE_MS * 2f64.powf(n)).min(HEAL_WAKE_MAX_GAP_MS)
        }
    };
    let last_for = |heal: &Option<JsObject<HealSpent>>, wake_at: &HashMap<String, f64>, t: &str| -> f64 {
        let w = wake_at.get(t).copied().unwrap_or(0.0);
        let h = heal.as_ref().and_then(|h| h.get(t)).map_or(0.0, |v| v.at);
        w.max(h)
    };
    let mut due: Vec<String> = a
        .known
        .iter()
        .filter(|t| t.as_str() != a.own && now - last_for(&heal, &wake_at, t) >= gap_for(&heal, t))
        .cloned()
        .collect();
    // Stable: the sibling woken longest ago (or never) first.
    let at_of = |t: &str| wake_at.get(t).copied().unwrap_or(0.0);
    due.sort_by(|x, y| at_of(x).partial_cmp(&at_of(y)).unwrap_or(std::cmp::Ordering::Equal));
    let finish = |sent_at: Vec<f64>, wake_at: HashMap<String, f64>, heal: Option<JsObject<HealSpent>>, save: bool, send: Vec<String>, timer_ms: Option<f64>| WakeAnswer {
        sent_at,
        wake_at,
        send,
        heal_text: match &heal {
            Some(h) => Some(heal_write(h)),
            None => a.heal_text.map(str::to_string),
        },
        save,
        timer_ms,
    };
    if due.is_empty() {
        return finish(sent_at, wake_at, heal, save, Vec::new(), None);
    }
    let budget = WAKE_BUDGET_PER_WINDOW.saturating_sub(sent_at.len());
    let send_now: Vec<String> = due.iter().take(budget).cloned().collect();
    if !send_now.is_empty() {
        if !a.key {
            return finish(sent_at, wake_at, heal, save, Vec::new(), None);
        }
        for t in &send_now {
            wake_at.insert(t.clone(), now);
            sent_at.push(now);
            if let Some(h) = heal.as_mut() {
                let before = h.get(t).copied();
                h.set(t, HealSpent { count: before.map_or(0.0, |b| b.count) + 1.0, since: before.map_or(now, |b| b.since), at: now });
            }
        }
        if heal.is_some() {
            save = true;
        }
    }
    let timer_ms = if due.len() > send_now.len() && !a.timer {
        let oldest = sent_at.iter().copied().fold(None, |m: Option<f64>, t| Some(m.map_or(t, |m| m.min(t)))).unwrap_or(now);
        Some((oldest + WAKE_WINDOW_MS - now + 250.0).max(1_000.0))
    } else {
        None
    };
    finish(sent_at, wake_at, heal, save, send_now, timer_ms)
}

/// A meeting: the sibling's kept count dropped (`dropHealCount`) — the text
/// after, and whether to write it (one forgotten or this one dropped).
pub fn heal_drop(text: &str, peer: &str, now: f64) -> (String, bool) {
    let (mut m, dropped) = heal_kept(text, now);
    let had = m.remove(peer).is_some();
    (heal_write(&m), dropped || had)
}

fn num(n: f64) -> Value {
    crate::jsv::jv::num_value(n)
}

impl WakeAnswer {
    pub fn to_value(&self) -> Value {
        let wake_at: serde_json::Map<String, Value> = self.wake_at.iter().map(|(k, v)| (k.clone(), num(*v))).collect();
        json!({
            "sentAt": self.sent_at.iter().map(|t| num(*t)).collect::<Vec<_>>(),
            "wakeAt": wake_at,
            "send": self.send,
            "healText": self.heal_text,
            "save": self.save,
            "timerMs": self.timer_ms.map(num),
        })
    }
}
