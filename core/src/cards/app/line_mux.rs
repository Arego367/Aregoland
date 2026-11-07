//! The shared signaling line's policy, card 0's part `line`, questions
//! `mux*` (4454c, start module; card 0 0.134.8). What the web's
//! `SignalingMux` (`src/app/lib/signaling-mux.ts`) decides — the class keeps
//! its sockets, Web Locks, page events, timers and its fields, and asks here:
//!
//! * **the reconnect wait** after a drop: 1/2/5/15/30 s by the count, each
//!   step half fixed, half random (`base/2 + r·base/2`, against the storm of
//!   lines that fell together, 740); the count goes up by one, only a `joined`
//!   resets it (3630g, the class);
//! * **the wait for a `join` without an answer** (1847): 10/20/40/60 s by the
//!   count, jittered the same way;
//! * **the follow-up after `full`** (1902): 10/20/40/60/90 s, then no more —
//!   the window covers a dead line that holds the other seat up to 60 s;
//! * **a `join_rejected`**: the reason (`rejected` when none came), ONE fresh
//!   signature after `proof_required` per room (1378), the reason kept for a
//!   registered room, a follow-up only for a reason that passes by itself
//!   (`full`; never a spoken lasting no);
//! * **an occasion** (unlock, app in front, network back): whether a refused
//!   room's join goes again (`retryRejected`), which rooms join again because
//!   their proof was refused or their join hangs — a signature still running
//!   counts as stuck from 30 s (`retryUnproven`, 3536e/3536t) — and the one
//!   `mux Anlass` line that says what the occasion found (3536t);
//! * **the room's state** as the test mode reads it (`joinState`, 3489) and
//!   **which room a frame belongs to** (the one-room fallback for a frame
//!   without its `room`).
//!
//! The constants are those of the core's own line machine
//! (`crate::transport::line`); `RECONNECT_DELAYS_MS`, `JOIN_RETRY_DELAYS_MS`
//! and `FULL_RETRY_DELAYS_MS` are one table each for both.

use serde_json::Value;

use crate::js::{js_num, js_str};
use crate::transport::line::{CONNECT_TIMEOUT_MS, FULL_RETRY_DELAYS_MS, HEARTBEAT_INTERVAL_MS, JOIN_RETRY_DELAYS_MS, PONG_TIMEOUT_MS, RECONNECT_DELAYS_MS};
use crate::viewmodel::CoreError;

/// `LINE_IDLE_RELEASE_MS`: the Web Lock stays held this long after the last room left (2943).
pub const LINE_IDLE_RELEASE_MS: f64 = 5_000.0;
/// `SIGNING_STUCK_MS`: a join whose proof is still being signed this long counts as stuck (3536t).
pub const SIGNING_STUCK_MS: f64 = 30_000.0;
/// `TRANSIENT_REJECTIONS`: the refusals that pass by themselves and are followed up (1902).
pub const TRANSIENT_REJECTIONS: [&str; 1] = ["full"];

/// One room as an occasion sees it.
#[derive(Debug, Clone)]
pub struct OccasionRoom {
    pub room: String,
    pub joined: bool,
    pub pending: bool,
    pub signing_at: Option<f64>,
    pub reason: Option<String>,
    pub may_join: bool,
}

#[derive(Debug, Clone)]
pub enum MuxQuery {
    Names,
    Reconnect { attempts: f64, random: f64 },
    JoinWait { attempts: f64, random: f64 },
    FullRetry { attempts: f64, delays: Vec<f64>, random: f64 },
    Rejected { reason: Option<String>, room: bool, registered: bool, reproved: bool },
    RetryRejected { destroyed: bool, registered: bool, joined: bool, reason: Option<String>, pending: bool, retrying: bool, line_open: bool },
    Unproven { destroyed: bool, line_open: bool, now: f64, occasion: String, rooms: Vec<OccasionRoom> },
    OccasionNote { occasion: String, suspended: bool, ready_state: Option<f64>, reconnect_planned: bool, rooms: Vec<(bool, Option<String>)>, pending: f64, signing: f64, lock: Option<(String, bool)>, listening: bool },
    JoinState { joined: bool, reason: Option<String>, pending: bool, registered: bool },
    Route { room: Value, count: f64 },
}

fn bad(why: &str) -> CoreError {
    CoreError::Format(format!("line: {why}"))
}

type Obj = serde_json::Map<String, Value>;

fn num(o: &Obj, k: &str) -> Result<f64, CoreError> {
    o.get(k).and_then(Value::as_f64).ok_or_else(|| bad(k))
}
fn flag(o: &Obj, k: &str) -> Result<bool, CoreError> {
    o.get(k).and_then(Value::as_bool).ok_or_else(|| bad(k))
}
fn text(o: &Obj, k: &str) -> Result<String, CoreError> {
    o.get(k).and_then(Value::as_str).map(str::to_string).ok_or_else(|| bad(k))
}
fn opt_text(o: &Obj, k: &str) -> Result<Option<String>, CoreError> {
    match o.get(k) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(t)) => Ok(Some(t.clone())),
        _ => Err(bad(k)),
    }
}
fn opt_num(o: &Obj, k: &str) -> Result<Option<f64>, CoreError> {
    match o.get(k) {
        None | Some(Value::Null) => Ok(None),
        Some(v) => v.as_f64().map(Some).ok_or_else(|| bad(k)),
    }
}
fn objects<'a>(o: &'a Obj, k: &str) -> Result<Vec<&'a Obj>, CoreError> {
    o.get(k).and_then(Value::as_array).ok_or_else(|| bad(k))?.iter().map(|v| v.as_object().ok_or_else(|| bad(k))).collect()
}
fn only(o: &Obj, members: &[&str], what: &str) -> Result<(), CoreError> {
    match o.keys().find(|k| !members.contains(&k.as_str())) {
        Some(extra) => Err(bad(&format!("unknown member {extra} of {what}"))),
        None => Ok(()),
    }
}

impl MuxQuery {
    /// The members each question takes (beside `q`); `None` = not a mux question.
    pub fn members(q: &str) -> Option<&'static [&'static str]> {
        Some(match q {
            "muxNames" => &[],
            "muxReconnect" | "muxJoinWait" => &["attempts", "random"],
            "muxFullRetry" => &["attempts", "delays", "random"],
            "muxRejected" => &["reason", "room", "registered", "reproved"],
            "muxRetryRejected" => &["destroyed", "registered", "joined", "reason", "pending", "retrying", "lineOpen"],
            "muxUnproven" => &["destroyed", "lineOpen", "now", "occasion", "rooms"],
            "muxOccasionNote" => &["occasion", "suspended", "readyState", "reconnectPlanned", "rooms", "pending", "signing", "lock", "listening"],
            "muxJoinState" => &["joined", "reason", "pending", "registered"],
            "muxRoute" => &["room", "count"],
            _ => return None,
        })
    }

    pub fn read(q: &str, o: &Obj) -> Result<MuxQuery, CoreError> {
        Ok(match q {
            "muxNames" => MuxQuery::Names,
            "muxReconnect" => MuxQuery::Reconnect { attempts: num(o, "attempts")?, random: num(o, "random")? },
            "muxJoinWait" => MuxQuery::JoinWait { attempts: num(o, "attempts")?, random: num(o, "random")? },
            "muxFullRetry" => MuxQuery::FullRetry {
                attempts: num(o, "attempts")?,
                delays: o.get("delays").and_then(Value::as_array).ok_or_else(|| bad("delays"))?.iter().map(|d| d.as_f64().ok_or_else(|| bad("delays"))).collect::<Result<_, _>>()?,
                random: num(o, "random")?,
            },
            "muxRejected" => MuxQuery::Rejected { reason: opt_text(o, "reason")?, room: flag(o, "room")?, registered: flag(o, "registered")?, reproved: flag(o, "reproved")? },
            "muxRetryRejected" => MuxQuery::RetryRejected {
                destroyed: flag(o, "destroyed")?,
                registered: flag(o, "registered")?,
                joined: flag(o, "joined")?,
                reason: opt_text(o, "reason")?,
                pending: flag(o, "pending")?,
                retrying: flag(o, "retrying")?,
                line_open: flag(o, "lineOpen")?,
            },
            "muxUnproven" => MuxQuery::Unproven {
                destroyed: flag(o, "destroyed")?,
                line_open: flag(o, "lineOpen")?,
                now: num(o, "now")?,
                occasion: text(o, "occasion")?,
                rooms: objects(o, "rooms")?
                    .into_iter()
                    .map(|r| {
                        only(r, &["room", "joined", "pending", "signingAt", "reason", "mayJoin"], "a room")?;
                        Ok(OccasionRoom {
                            room: text(r, "room")?,
                            joined: flag(r, "joined")?,
                            pending: flag(r, "pending")?,
                            signing_at: opt_num(r, "signingAt")?,
                            reason: opt_text(r, "reason")?,
                            may_join: flag(r, "mayJoin")?,
                        })
                    })
                    .collect::<Result<_, CoreError>>()?,
            },
            "muxOccasionNote" => MuxQuery::OccasionNote {
                occasion: text(o, "occasion")?,
                suspended: flag(o, "suspended")?,
                ready_state: opt_num(o, "readyState")?,
                reconnect_planned: flag(o, "reconnectPlanned")?,
                rooms: objects(o, "rooms")?
                    .into_iter()
                    .map(|r| {
                        only(r, &["joined", "reason"], "a room")?;
                        Ok((flag(r, "joined")?, opt_text(r, "reason")?))
                    })
                    .collect::<Result<_, CoreError>>()?,
                pending: num(o, "pending")?,
                signing: num(o, "signing")?,
                lock: match o.get("lock") {
                    None | Some(Value::Null) => None,
                    Some(Value::Object(l)) => {
                        only(l, &["state", "asked"], "the lock")?;
                        Some((text(l, "state")?, flag(l, "asked")?))
                    }
                    _ => return Err(bad("lock")),
                },
                listening: flag(o, "listening")?,
            },
            "muxJoinState" => MuxQuery::JoinState { joined: flag(o, "joined")?, reason: opt_text(o, "reason")?, pending: flag(o, "pending")?, registered: flag(o, "registered")? },
            _ => MuxQuery::Route { room: o.get("room").cloned().unwrap_or(Value::Null), count: num(o, "count")? },
        })
    }
}

/// `jitteredDelay`: half fixed, half random — the draw kept inside `[0, 1]`.
pub fn jitter(base: f64, random: f64) -> f64 {
    let r = if random.is_nan() { 1.0 } else { random.clamp(0.0, 1.0) };
    base / 2.0 + r * (base / 2.0)
}

/// The step of a table at `attempts`, clamped to its last.
fn step(table: &[i64], attempts: f64) -> f64 {
    let i = attempts.max(0.0).min((table.len() - 1) as f64) as usize;
    table[i] as f64
}

fn is_transient(reason: &str) -> bool {
    TRANSIENT_REJECTIONS.contains(&reason)
}

fn opt(s: Option<String>) -> String {
    s.map_or_else(|| "null".to_string(), |t| js_str(&t))
}

pub fn answer(q: MuxQuery) -> String {
    match q {
        MuxQuery::Names => {
            let list = |t: &[i64]| t.iter().map(|d| d.to_string()).collect::<Vec<_>>().join(",");
            format!(
                "{{\"reconnectDelaysMs\":[{}],\"heartbeatMs\":{},\"pongMs\":{},\"connectTimeoutMs\":{},\"idleReleaseMs\":{},\"joinRetryDelaysMs\":[{}],\"fullRetryDelaysMs\":[{}],\"signingStuckMs\":{},\"transient\":[{}]}}",
                list(&RECONNECT_DELAYS_MS), HEARTBEAT_INTERVAL_MS, PONG_TIMEOUT_MS, CONNECT_TIMEOUT_MS, js_num(LINE_IDLE_RELEASE_MS),
                list(&JOIN_RETRY_DELAYS_MS), list(&FULL_RETRY_DELAYS_MS), js_num(SIGNING_STUCK_MS),
                TRANSIENT_REJECTIONS.iter().map(|t| js_str(t)).collect::<Vec<_>>().join(","),
            )
        }
        MuxQuery::Reconnect { attempts, random } => {
            format!("{{\"attempts\":{},\"delayMs\":{}}}", js_num(attempts + 1.0), js_num(jitter(step(&RECONNECT_DELAYS_MS, attempts), random)))
        }
        MuxQuery::JoinWait { attempts, random } => js_num(jitter(step(&JOIN_RETRY_DELAYS_MS, attempts), random)),
        MuxQuery::FullRetry { attempts, delays, random } => {
            // The end: past the last step nothing more goes out by itself.
            if attempts >= delays.len() as f64 || attempts.is_nan() {
                return "null".to_string();
            }
            let base = delays[attempts.max(0.0) as usize];
            format!("{{\"attempts\":{},\"delayMs\":{}}}", js_num(attempts + 1.0), js_num(jitter(base, random)))
        }
        MuxQuery::Rejected { reason, room, registered, reproved } => {
            let reason = reason.unwrap_or_else(|| "rejected".to_string());
            let reprove = reason == "proof_required" && room && !reproved;
            let keep = !reprove && room && registered;
            let follow = keep && is_transient(&reason);
            format!("{{\"reason\":{},\"reprove\":{reprove},\"keep\":{keep},\"followUp\":{follow}}}", js_str(&reason))
        }
        MuxQuery::RetryRejected { destroyed, registered, joined, reason, pending, retrying, line_open } => {
            let go = !destroyed && registered && !joined && reason.as_deref().is_some_and(is_transient) && !pending && !retrying && line_open;
            go.to_string()
        }
        MuxQuery::Unproven { destroyed, line_open, now, occasion, rooms } => {
            if destroyed || !line_open {
                return "[]".to_string();
            }
            let mut out = Vec::new();
            for r in rooms {
                if r.joined || r.pending {
                    continue;
                }
                if r.signing_at.is_some_and(|at| now - at < SIGNING_STUCK_MS) {
                    continue;
                }
                if r.reason.as_deref() == Some("proof_required") {
                    out.push(format!(
                        "{{\"room\":{},\"reprove\":true,\"ev\":{},\"detail\":{}}}",
                        js_str(&r.room),
                        js_str("mux join ohne Nachweis — neu anmelden"),
                        js_str(&format!("room={} anlass={occasion}", r.room))
                    ));
                    continue;
                }
                // A spoken refusal stays (1902); a room nobody here may speak in is not joined (3301 H5g).
                if r.reason.is_some() || !r.may_join {
                    continue;
                }
                let signing = if r.signing_at.is_some() { " unterschrift hängt" } else { "" };
                out.push(format!(
                    "{{\"room\":{},\"reprove\":false,\"ev\":{},\"detail\":{}}}",
                    js_str(&r.room),
                    js_str("mux join hängt — neu anmelden"),
                    js_str(&format!("room={} anlass={occasion}{signing}", r.room))
                ));
            }
            format!("[{}]", out.join(","))
        }
        MuxQuery::OccasionNote { occasion, suspended, ready_state, reconnect_planned, rooms, pending, signing, lock, listening } => {
            if rooms.is_empty() {
                return "null".to_string();
            }
            // WebSocket's readyState: 0 connecting, 1 open; none or closed is „zu".
            let line = if suspended {
                "ausgesetzt"
            } else if ready_state == Some(1.0) {
                "offen"
            } else if ready_state == Some(0.0) {
                "verbindet"
            } else if reconnect_planned {
                "zu, Neuaufbau geplant"
            } else {
                "zu"
            };
            let joined = rooms.iter().filter(|(j, _)| *j).count();
            if line == "offen" && joined == rooms.len() {
                return "null".to_string();
            }
            // The refusals by reason, in the order they first appear.
            let mut reasons: Vec<(String, usize)> = Vec::new();
            for (j, reason) in &rooms {
                let Some(reason) = reason.as_deref().filter(|r| !r.is_empty() && !*j) else { continue };
                match reasons.iter_mut().find(|(k, _)| k == reason) {
                    Some((_, n)) => *n += 1,
                    None => reasons.push((reason.to_string(), 1)),
                }
            }
            let refused = if reasons.is_empty() { "0".to_string() } else { reasons.iter().map(|(k, n)| format!("{k}={n}")).collect::<Vec<_>>().join(",") };
            let lock = lock.map(|(state, asked)| format!(" sperre={state}{}", if asked { ",angefragt" } else { "" })).unwrap_or_default();
            let listen = if listening { "" } else { " zuhören=wartet" };
            js_str(&format!(
                "anlass={occasion} leitung={line} räume={} drin={joined} abgelehnt={refused} unterwegs={} unterschreibt={}{lock}{listen}",
                rooms.len(),
                js_num(pending),
                js_num(signing)
            ))
        }
        MuxQuery::JoinState { joined, reason, pending, registered } => js_str(&if joined {
            "drin".to_string()
        } else if let Some(r) = reason.filter(|r| !r.is_empty()) {
            format!("abgelehnt ({r})")
        } else if pending {
            "tritt bei".to_string()
        } else if registered {
            "angemeldet, nicht drin".to_string()
        } else {
            "nicht angemeldet".to_string()
        }),
        MuxQuery::Route { room, count } => {
            let by = match room {
                Value::String(s) if !s.is_empty() => "name",
                _ if count == 1.0 => "only",
                _ => "none",
            };
            opt(Some(by.to_string()))
        }
    }
}
