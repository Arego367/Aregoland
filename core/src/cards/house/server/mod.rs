//! The house's own calls to the signaling server (card 6 part 2d-1, 4009a;
//! `Doku/6 Spaces Module.md` 6.141): what `spaces-api.ts` decided around its
//! requests, moved onto the core's signed server API (`transport::api`, card
//! 0.134.2).
//!
//! * `directory` — the house in the search: its entry and the three-day
//!   heartbeat with the listing digest, the purge, the search with its tags,
//!   the founder-gone choice mirrored to the server.
//! * `subscription` — the house's server row: the founder's anchor with the
//!   reason a failed one is shown with, the members' read, pay, auto-renew.
//! * `fsk` — the age levels: the founder's heartbeat for a hand approval, the
//!   approval's state with our raised floor (3400), the founder's own
//!   level set (1714), the e-mail form check of the hand-over request.
//! * `transfer` — the founder hand-over: the request's state, the request,
//!   the continuation as another own identity, withdraw and accept.
//! * `joins` — the join requests (part 2d-2, 4009b): what a request seals,
//!   the request, the founder's list and answer, the own requests with the
//!   answers waiting at the house, the acknowledgement.
//! * `pending` — this device's own join marks with their reconcile, and a
//!   child's held answers.
//! * `invites` — the invite codes (part 2d-2b, 4009r): what a code seals, the
//!   inviter's key learned, the code registered, looked up and withdrawn, the
//!   heartbeat of the own codes.
//! * `invite_actions` — around a code (part 2d-2c, 4009v): the code and the
//!   on-site QR token, whether a house needs it, a code issued and redeemed,
//!   the own mark around a join request, the in-person invite payload.
//! * `traffic` — the house's own sends (part 2d-3, 4009c): `/space-sync`
//!   with the dead house's bar, the fan-out and the soft block's answer, the
//!   ask for the founder's state and its open-house gate, the reader lists of
//!   the restricted channels, and the three answers to „Wer sieht den
//!   Termin?".
//! * `founding` — a house founded and closed (part 2d-4, 4009z): the new
//!   house with its founder as the only member, and the founder's close for
//!   everyone in its order (sign, death book, store check, closing row,
//!   broadcast, held purge with the directory fallback, local purge).
//!
//! Every op is called by the web function's name, its arguments JSON text
//! (absent = `undefined`), its answer JSON text. The core builds each request
//! (`api::prepare` / `finish`: the signed string, the body, the proof) and
//! reads each answer; the web keeps the keys and the network. What the core
//! needs of the web is asked in the batched way of
//! [`crate::cards::house::sync::ask`], one thing at a time and never ahead of
//! an open question:
//!
//! * `sign(canonical[, "old"])` — the signature (`signData`) with the
//!   caller's key (`"old"`: the leaving identity of a continuation); `null`
//!   when signing threw.
//! * `fetch(request)` — the request sent, as `{status, text}`; `null` when
//!   `fetch` threw (no network).
//! * `dead(spaceId)` — whether the death book holds the house (1097).
//! * the notices other files keep: `alIdForced` (`noteForcedSpaceAlIdNotice`),
//!   `anchorFailed` / `anchorOk` (`space-anchor-failure.ts`), `diag`
//!   (`logDiag`) — each answered once it ran.
//!
//! The moment of a call (`at`) is pinned by the web, so a call asked again
//! signs the same string. Questions write nothing; the ops that keep a record
//! (`maybeMirrorFounderGoneAction`, `maybeHeartbeat`, `maybeFskHeartbeat`,
//! and the writers of `pending`) are also actions, which write it once
//! nothing is missing.

pub mod admission;
pub mod bans;
pub mod directory;
pub mod founding;
pub mod fsk;
pub mod invite_actions;
pub mod invites;
pub mod joins;
pub mod pending;
pub mod subscription;
pub mod traffic;
pub mod transfer;

use serde_json::{json, Value};

use super::js::{self, R};
use super::sync::ask::{Ask, Halt};
use crate::cards::people::js::{self as pjs};
use crate::jsv::jv::{lossy, Jv};
use crate::jsv::wire::Members;
use crate::transport::api::{self, Call, Route};
use crate::transport::HttpRequest;
use crate::viewmodel::{Context, CoreError};

/// What a step to the web gave: not yet (asked), it threw, or its answer.
pub enum Got<T> {
    Wait,
    Threw,
    Ok(T),
}

/// The server's answer as `fetch` gave it.
pub struct Reply {
    pub status: f64,
    pub text: String,
}

impl Reply {
    /// `res.ok`.
    pub fn ok(&self) -> bool {
        (200.0..300.0).contains(&self.status)
    }

    /// `await res.json()`: `None` = it threw (not JSON, empty).
    pub fn json(&self) -> Option<Jv> {
        Jv::parse(&self.text)
    }
}

/// One op's run: the core's view, its questions to the web, the moment.
pub struct Run<'a> {
    pub cx: &'a Context,
    pub ask: &'a mut Ask,
    pub at: f64,
    /// The session token the web read for this call (`getSessionToken()` or
    /// the house's own, `hausSessionToken`).
    pub token: Option<String>,
    /// Write the op's records (an action), or only answer (a question).
    pub write: bool,
}

/// A string as a need's argument: JSON text, as every argument the web reads.
pub(super) fn text(s: &str) -> Value {
    Value::String(Value::String(s.into()).to_string())
}

impl Run<'_> {
    /// The web's answer to `f(args)` — asked only when nothing else is open,
    /// so no request leaves on a stand-in.
    fn web(&mut self, f: &str, args: Vec<Value>) -> Option<Value> {
        if self.ask.needs() {
            return None;
        }
        self.ask.rule(f, args)
    }

    /// `isSpaceDead(id)`; `None` = asked.
    pub fn dead(&mut self, id: Option<&Jv>) -> Option<bool> {
        Some(matches!(self.web("dead", vec![js::answer(id.cloned())])?, Value::Bool(true)))
    }

    /// A notice another file keeps; `false` while it has not run.
    pub fn notice(&mut self, f: &str, args: Vec<Value>) -> bool {
        self.web(f, args).is_some()
    }

    /// `Date.now()` of the call.
    pub fn now(&self) -> f64 {
        self.at
    }

    pub(super) fn sign_who(&mut self, canonical: &str, who: Option<&str>) -> Got<String> {
        let mut args = vec![text(canonical)];
        if let Some(w) = who {
            args.push(text(w));
        }
        match self.web("sign", args) {
            None => Got::Wait,
            Some(Value::String(s)) => Got::Ok(s),
            Some(_) => Got::Threw,
        }
    }

    /// The request handed to `fetch`; its answer.
    pub fn fetch(&mut self, req: &HttpRequest) -> Got<Reply> {
        let body = (!req.body.is_empty()).then(|| String::from_utf8_lossy(&req.body).into_owned());
        let text = json!({
            "method": req.method.as_str(),
            "path": req.path,
            "headers": req.headers.iter().map(|(k, v)| json!([k, v])).collect::<Vec<_>>(),
            "body": body,
        })
        .to_string();
        match self.web("fetch", vec![self::text(&text)]) {
            None => Got::Wait,
            Some(Value::Object(m)) => {
                let status = m.get("status").and_then(Value::as_f64).unwrap_or(0.0);
                let text = m.get("text").and_then(Value::as_str).unwrap_or("").to_string();
                Got::Ok(Reply { status, text })
            }
            Some(_) => Got::Threw,
        }
    }

    /// A signed call: the string signed (as `who`), the request sent.
    pub fn signed(&mut self, call: &Call, who: Option<&str>) -> Got<Reply> {
        let Ok(p) = api::prepare(call, self.at as i64) else { return Got::Threw };
        let canonical = p.canonical.clone().unwrap_or_default();
        let sig = match self.sign_who(&canonical, who) {
            Got::Ok(s) => s,
            Got::Wait => return Got::Wait,
            Got::Threw => return Got::Threw,
        };
        let req = p.finish(Some(&sig), None);
        self.fetch(&req)
    }

    /// A call with the session token alone.
    pub fn with_token(&mut self, call: &Call) -> Got<Reply> {
        let Ok(p) = api::prepare(call, self.at as i64) else { return Got::Threw };
        let req = p.finish(None, self.token.as_deref());
        self.fetch(&req)
    }
}

/// `got!(step, on_throw)`: the step's answer; a step still asked ends the run
/// (its answer is the question), one that threw takes the caller's way.
macro_rules! got {
    ($e:expr, $threw:expr) => {
        match $e {
            $crate::cards::house::server::Got::Ok(v) => v,
            $crate::cards::house::server::Got::Wait => return Ok(::serde_json::Value::Null),
            $crate::cards::house::server::Got::Threw => $threw,
        }
    };
}
pub(crate) use got;

/// A route of the API by its name (they are the core's own table).
pub fn route(name: &str) -> &'static Route {
    api::route(name).unwrap_or_else(|| panic!("house server: no route {name}"))
}

/// `String(v)` as the request carries it.
pub fn string_of(v: Option<&Jv>) -> String {
    lossy(&js::string_of(v))
}

/// A value as the request's JSON carries it.
pub fn wire(v: &Jv) -> Value {
    v.to_value()
}

/// `JSON.parse(readLocal(key) ?? '{}')`, `{}` when it throws.
pub fn stored_map(cx: &Context, key: &crate::doors::LocalKey) -> Jv {
    match pjs::read(cx, key) {
        None => Jv::Obj(Jv::obj()),
        Some(t) => Jv::parse(&t).unwrap_or_else(|| Jv::Obj(Jv::obj())),
    }
}

/// `new Date(v).getTime()` of a stored value (`None` = NaN).
pub fn time_of(ask: &mut Ask, v: Option<&Jv>) -> Option<f64> {
    let clip = |n: f64| (n.is_finite() && n.abs() <= 8.64e15).then(|| n.trunc() + 0.0);
    match v {
        None => None,
        Some(Jv::Null) => Some(0.0),
        Some(Jv::Bool(b)) => Some(if *b { 1.0 } else { 0.0 }),
        Some(Jv::Num(n)) => clip(*n),
        other => ask.parse_of(other).and_then(clip),
    }
}

/// The answer of an op: JSON text, `null` for `undefined`.
pub fn ret(v: Option<Jv>) -> R<Value> {
    Ok(js::answer(v))
}

pub fn query(cx: &Context, op: &str, m: &mut Members) -> R<Value> {
    run(cx, op, m, false)
}

pub fn act(cx: &Context, op: &str, m: &mut Members) -> R<Value> {
    match op {
        "maybeMirrorFounderGoneAction" | "maybeHeartbeat" | "maybeFskHeartbeat" => run(cx, op, m, true),
        _ if pending::WRITERS.contains(&op) => run(cx, op, m, true),
        _ if invite_actions::WRITERS.contains(&op) => run(cx, op, m, true),
        _ => Err(super::unknown("server", op)),
    }
}

fn run(cx: &Context, op: &str, m: &mut Members, write: bool) -> R<Value> {
    let answers = m.opt_value("answers").map_err(super::bad)?;
    let mut ask = Ask::new(answers).map_err(super::bad)?;
    let at = match js::arg(m, "at")? {
        Some(Jv::Num(n)) => n,
        _ => return Err(super::bad("house server: `at` is no number".into())),
    };
    let token = match js::arg(m, "token")? {
        Some(Jv::Str(s)) => Some(lossy(&s)),
        _ => None,
    };
    let out = {
        let mut r = Run { cx, ask: &mut ask, at, token, write };
        match op {
            _ if directory::OPS.contains(&op) => directory::run(&mut r, op, m),
            _ if subscription::OPS.contains(&op) => subscription::run(&mut r, op, m),
            _ if fsk::OPS.contains(&op) => fsk::run(&mut r, op, m),
            _ if transfer::OPS.contains(&op) => transfer::run(&mut r, op, m),
            _ if bans::OPS.contains(&op) => bans::run(&mut r, op, m),
            _ if admission::OPS.contains(&op) => admission::run(&mut r, op, m),
            _ if joins::OPS.contains(&op) => joins::run(&mut r, op, m),
            _ if invites::OPS.contains(&op) => invites::run(&mut r, op, m),
            _ if invite_actions::OPS.contains(&op) => invite_actions::run(&mut r, op, m),
            _ if pending::OPS.contains(&op) => pending::run(&mut r, op, m),
            _ if traffic::OPS.contains(&op) => traffic::run(&mut r, op, m),
            _ if founding::OPS.contains(&op) => founding::run(&mut r, op, m),
            _ => return Err(super::unknown("server", op)),
        }
    };
    // The caller's key and token come with every call; an op that sends nothing reads neither.
    let _ = (m.opt_value("key"), m.opt_value("token"));
    ask.finish(out.map_err(Halt::Err))
}

/// A `TypeError` the web code threw.
pub fn type_error() -> CoreError {
    pjs::type_err()
}
