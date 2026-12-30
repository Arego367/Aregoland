//! The Nachklang (card 0 0.1.68, 2076; 4458h), moved into the core from
//! `src/app/lib/withdrawal-echo.ts`: a cancelled appointment, a withdrawn
//! task or task list stays at its place until the withdrawal is over there.
//! The object itself is gone; a SNAPSHOT is kept (`aregoland_withdrawal_echo`)
//! — what the surface shows and the message that went out, never a reason,
//! never anything about the other person.
//!
//! * **Read raw:** a list of entries with a text id, a text title, a number
//!   `at` and the kind `event`, `task` or `task-list`; anything else is none.
//! * **A new snapshot** replaces the older one of the same object.
//! * **What is shown:** a snapshot whose withdrawal is in delivery or not
//!   delivered, with that state and its ended targets; one whose state is not
//!   known yet stays (no sign) for 60 s after the deletion — the withdrawal is
//!   parked a moment after the tap —, every other goes from storage in the
//!   same pass, and so does any snapshot 30 days after the deletion (6929).
//!   The next moment the answer changes by the clock alone.
//! * **Where a withdrawn free task stands** (`dayTaskItems`'s rule): a task
//!   without a list, or whose list is gone; today every one due or undated,
//!   another day only the one due on it; a series only today.
//!
//! What stays on the web: each snapshot's state (the sending ledger,
//! `readWithdrawalState`, handed in per snapshot) and the change event.

use serde_json::{json, Value};

use crate::cards::people::js;
use crate::doors::keys;
use crate::jsv::jv::Jv;
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

/// How long a snapshot waits for its withdrawal to be parked.
pub const GRACE_MS: f64 = 60_000.0;
/// How long a snapshot stays at most (6929, Aras Q2066): 30 days after the
/// deletion, whatever its state. Without it one that never arrived stayed for
/// good — the ledger keeps „ended" while the snapshot stands, and the snapshot
/// stood while the ledger said „ended".
pub const KEEP_MS: f64 = 30.0 * 24.0 * 60.0 * 60.0 * 1000.0;

fn is_echo(e: &Jv) -> bool {
    e.truthy()
        && matches!(e.get("id"), Some(Jv::Str(_)))
        && matches!(e.get("title"), Some(Jv::Str(_)))
        && matches!(e.get("at"), Some(Jv::Num(_)))
        && e.get("object").is_some_and(|o| o.is_str("event") || o.is_str("task") || o.is_str("task-list"))
}

pub fn load(cx: &Context) -> Vec<Jv> {
    match js::read(cx, &keys::AREGOLAND_WITHDRAWAL_ECHO).filter(|r| !r.is_empty()).as_deref().map(js::parse_stored) {
        Some(Some(Jv::Arr(a))) => a.into_iter().filter(is_echo).collect(),
        _ => Vec::new(),
    }
}

fn save(cx: &Context, list: Vec<Jv>) -> bool {
    js::write(cx, &keys::AREGOLAND_WITHDRAWAL_ECHO, &Jv::Arr(list).text())
}

fn same(a: Option<&Jv>, b: Option<&Jv>) -> bool {
    matches!((a, b), (Some(x), Some(y)) if x.strict_eq(y))
}

pub fn handle(cx: &Context, v: &Value, mutating: bool) -> Result<Value, CoreError> {
    let bad = |e: String| CoreError::Format(e);
    let (tag, mut m) = Members::tagged(v.clone(), if mutating { "op" } else { "q" }, "echo").map_err(bad)?;
    let out = match (mutating, tag.as_str()) {
        (false, "load") => json!(Jv::Arr(load(cx)).text()),
        (true, "note") => {
            let echo = js::parse(&m.string("echo").map_err(bad)?)?;
            let mut rest: Vec<Jv> = load(cx).into_iter().filter(|e| !(same(e.get("object"), echo.get("object")) && same(e.get("id"), echo.get("id")))).collect();
            rest.push(echo);
            json!({ "saved": save(cx, rest) })
        }
        (true, "shown") => {
            let now = m.number("now").map_err(bad)?;
            let states = js::parse(&m.string("states").map_err(bad)?)?;
            let Jv::Arr(states) = states else { return Err(bad("echo: the states are no list".into())) };
            let all = load(cx);
            if states.len() != all.len() {
                return Err(bad("echo: one state per snapshot".into()));
            }
            let mut shown = Vec::new();
            let mut keep = Vec::new();
            let mut next: Option<f64> = None;
            let mut sooner = |t: Option<f64>| {
                if let Some(t) = t {
                    next = Some(next.map_or(t, |n| n.min(t)));
                }
            };
            for (echo, read) in all.iter().zip(&states) {
                let at = js::number(echo.get("at"));
                if now - at >= KEEP_MS {
                    continue;
                }
                sooner(js::num_of(read.get("nextChangeAt")));
                let state = read.get("state");
                if state.is_some_and(|s| s.is_str("in-delivery") || s.is_str("not-delivered")) {
                    let mut o = echo.spread();
                    o.set("state", state.cloned().unwrap_or(Jv::Null));
                    o.set("endedTargets", read.get("endedTargets").cloned().unwrap_or(Jv::Null));
                    shown.push(Jv::Obj(o));
                    keep.push(echo.clone());
                    sooner(Some(at + KEEP_MS));
                } else if matches!(state, None | Some(Jv::Null)) {
                    if now - at < GRACE_MS {
                        keep.push(echo.clone());
                        sooner(Some(at + GRACE_MS));
                    }
                }
            }
            let saved = keep.len() != all.len() && save(cx, keep);
            let mut o = Jv::obj();
            o.set("echoes", Jv::Arr(shown));
            o.set("nextChangeAt", next.map_or(Jv::Null, Jv::Num));
            json!({ "shown": Jv::Obj(o).text(), "saved": saved })
        }
        (false, "stands") => {
            let echo = js::parse(&m.string("echo").map_err(bad)?)?;
            let day = m.string("day").map_err(bad)?;
            let today = m.string("today").map_err(bad)?;
            let live = m.opt_value("live").map_err(bad)?;
            let list = echo.get("listId");
            if js::truthy(list) {
                let alive = match &live {
                    None | Some(Value::Null) => true,
                    Some(Value::Array(a)) => a.iter().any(|x| list.is_some_and(|l| l.is_str(x.as_str().unwrap_or("\u{0}")))),
                    Some(_) => return Err(bad("echo: `live` is no list".into())),
                };
                if alive {
                    m.done().map_err(bad)?;
                    return Ok(json!(false));
                }
            }
            let is_today = day == today;
            let due = echo.get("dueDate");
            let r = if js::truthy(echo.get("recurring")) {
                is_today
            } else if is_today {
                !js::truthy(due) || js::as_str(due).is_some_and(|d| d <= crate::jsv::jv::u16s(&day).as_slice())
            } else {
                js::is_text(due, &day)
            };
            json!(r)
        }
        (_, other) => return Err(bad(format!("echo: unknown variant `{other}`"))),
    };
    m.done().map_err(bad)?;
    Ok(out)
}
