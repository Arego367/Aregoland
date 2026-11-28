//! Small call rules (4932b), moved into the core from
//! `src/app/lib/call-decline.ts` (3483/4881), the decline echo decision of
//! `src/app/lib/p2p-manager.ts` (`sendCallSignal`, 4881) and
//! `src/app/lib/callback-request.ts` (1827). Asked as card App part
//! `callsmall`:
//!
//! * **a decline** (`decline`, 3483): a `hangup` that says `reason:
//!   'rejected'`; `declineOfRinging`: such a hangup while this side still
//!   rings — the caller learns „declined" from the line itself;
//! * **the decline's echo** (`echoMs`, `sendEcho`, 4881): a decline goes
//!   again after 1.5, 4, 8, 15 and 25 s with the first one's nonce; an own
//!   offer on the room (a new call) ends the echo; a decline that already
//!   carries a nonce is a copy and starts none;
//! * **the open requests to call back** (`callbacks`, `unanswered`, 1827):
//!   read from the history's end, the latest own request stays open until an
//!   incoming or missed call line stands after it, the latest of theirs
//!   until an outgoing one; „Um Rückruf bitten" stands under the last call
//!   line when it is the latest call, outgoing and never answered (no
//!   duration); `isOpen`: a message id is one of the two open requests.
//!
//! The echo's timers, the sends and the history stay on the web: the web
//! hands in the fields the rules read (`type`, `sender`, `callbackRequest`,
//! `callDirection`, `callDurationSeconds` of each history row) and gets the
//! rows' places back.

use serde_json::{json, Value};

use crate::jsv::jv::Jv;
use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;

/// 4881: when the copies of a decline go, after the first one (ms).
pub const DECLINE_ECHO_MS: [u32; 5] = [1_500, 4_000, 8_000, 15_000, 25_000];

fn bad(why: String) -> CoreError {
    CoreError::Format(format!("callsmall: {why}"))
}

fn is(v: Option<&Jv>, s: &str) -> bool {
    v.is_some_and(|v| v.is_str(s))
}

/// `signal.action === 'hangup' && signal.reason === 'rejected'`.
pub fn is_decline(signal: &Jv) -> bool {
    is(signal.get("action"), "hangup") && is(signal.get("reason"), "rejected")
}

/// `isDeclineOfRinging(signal, state)`.
pub fn is_decline_of_ringing(signal: &Jv, state: Option<&Jv>) -> bool {
    is_decline(signal) && is(state, "ringing")
}

/// `sendCallSignal`'s echo: `stop` on an offer, `start` on a decline without
/// a nonce (the web gives it one first), else nothing.
pub fn send_echo(signal: &Jv) -> &'static str {
    if is(signal.get("action"), "offer") {
        "stop"
    } else if !signal.get("nonce").is_some_and(Jv::truthy) && is_decline(signal) {
        "start"
    } else {
        "none"
    }
}

fn is_call(m: &Jv) -> bool {
    is(m.get("type"), "call")
}

fn is_request(m: &Jv) -> bool {
    m.get("callbackRequest").is_some_and(Jv::truthy)
}

/// `openCallbacks(history)`: the places of the open requests, mine and theirs.
pub fn open_callbacks(rows: &[Jv]) -> (Option<usize>, Option<usize>) {
    let (mut mine, mut theirs) = (None, None);
    let (mut mine_closed, mut theirs_closed) = (false, false);
    for i in (0..rows.len()).rev() {
        if mine.is_some() && theirs.is_some() {
            break;
        }
        let m = &rows[i];
        if mine.is_none() && !mine_closed {
            if is_request(m) && is(m.get("sender"), "me") {
                mine = Some(i);
            } else if is_call(m) && (is(m.get("callDirection"), "incoming") || is(m.get("callDirection"), "missed")) {
                mine_closed = true;
            }
        }
        if theirs.is_none() && !theirs_closed {
            if is_request(m) && is(m.get("sender"), "them") {
                theirs = Some(i);
            } else if is_call(m) && is(m.get("callDirection"), "outgoing") {
                theirs_closed = true;
            }
        }
        if mine_closed && theirs_closed {
            break;
        }
    }
    (mine, theirs)
}

/// `unansweredLastCallId(history)`: the place of the last call line when it
/// is outgoing and has no duration (`== null`).
pub fn unanswered_last_call(rows: &[Jv]) -> Option<usize> {
    let i = rows.iter().rposition(is_call)?;
    let m = &rows[i];
    let no_duration = matches!(m.get("callDurationSeconds"), None | Some(Jv::Null));
    (is(m.get("callDirection"), "outgoing") && no_duration).then_some(i)
}

/// `open.mine?.id === msgId || open.theirs?.id === msgId` — an absent id
/// (`undefined`) matches a missing request or a row without one.
fn same_id(row: Option<&Jv>, id: Option<&Jv>) -> bool {
    match (row.and_then(|r| r.get("id")), id) {
        (None, None) => true,
        (Some(a), Some(b)) => a.strict_eq(b),
        _ => false,
    }
}

/// `isOpenCallback(history, msgId)`.
pub fn is_open(rows: &[Jv], id: Option<&Jv>) -> bool {
    let (mine, theirs) = open_callbacks(rows);
    same_id(mine.map(|i| &rows[i]), id) || same_id(theirs.map(|i| &rows[i]), id)
}

fn args(m: &mut Members) -> Result<Jv, CoreError> {
    let a = m.string("a").map_err(bad)?;
    match Jv::parse(&a) {
        Some(v @ Jv::Obj(_)) => Ok(v),
        _ => Err(bad("the arguments are no object".into())),
    }
}

fn object(a: &Jv, k: &str) -> Result<Jv, CoreError> {
    match a.get(k) {
        Some(v @ Jv::Obj(_)) => Ok(v.clone()),
        _ => Err(bad(format!("`{k}` is no object"))),
    }
}

fn rows(a: &Jv) -> Result<Vec<Jv>, CoreError> {
    match a.get("rows") {
        Some(Jv::Arr(l)) => Ok(l.clone()),
        _ => Err(bad("`rows` is no list".into())),
    }
}

fn place(i: Option<usize>) -> Value {
    i.map_or(Value::Null, |i| json!(i))
}

/// `{"callsmall": {"q": "…", "a": "<arguments as JSON text>"}}`.
pub fn query(v: &Value) -> Result<Value, CoreError> {
    let (q, mut m) = Members::tagged(v.clone(), "q", "callsmall question").map_err(bad)?;
    let a = args(&mut m)?;
    m.done().map_err(bad)?;
    Ok(match q.as_str() {
        "decline" => json!(is_decline(&object(&a, "signal")?)),
        "declineOfRinging" => json!(is_decline_of_ringing(&object(&a, "signal")?, a.get("state"))),
        "echoMs" => json!(DECLINE_ECHO_MS),
        "sendEcho" => json!(send_echo(&object(&a, "signal")?)),
        "callbacks" => {
            let (mine, theirs) = open_callbacks(&rows(&a)?);
            json!({ "mine": place(mine), "theirs": place(theirs) })
        }
        "isOpen" => json!(is_open(&rows(&a)?, a.get("id"))),
        "unanswered" => place(unanswered_last_call(&rows(&a)?)),
        other => return Err(bad(format!("no question `{other}`"))),
    })
}
