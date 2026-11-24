//! The Nest upload's outcome machine (5200f; card 10 „Nest — pieces",
//! 2916b/c/d, 2949f, 3835z, 4307h, 4465c), moved into the core from
//! `nest-piece-client.ts`:
//!
//! * before anything goes: only a Nest that keeps content sealed at rest
//!   (`rest` yes; no = „bitte aktualisieren", unknown = later), and only with
//!   this Nest's rest key (`restGate`); kept on its own unless a folder file
//!   (`pin`);
//! * a resumed upload counts only while it is open and of this content
//!   (`resumeKeep`); the open's answer (`openAnswer`: a Nest from before or
//!   one that wants another form, full, refused, already there, a state);
//! * already there: its sealed hash is trusted only from a meta an account
//!   device sealed for exactly this content (`doneTrust`), and this device's
//!   meta goes in again when the content is kept on its own but the Nest's
//!   meta says otherwise (`reannounce`);
//! * the pieces: one the Nest holds stays out (`pieceHeld`), a piece's answer
//!   (`pieceAnswer`), a pause (`paused`), the sealing's end (`sealEnd`);
//! * the finish and its verify poll (`finishAnswer`, `verifyAnswer`), a
//!   request that threw (`threw`);
//! * the held proof's way — v2 over the sealed bytes with a sealed hash and
//!   rest keys, else the plain one from before (`heldWay`, `heldV2`) — and an
//!   object meta's form (`metaOk`);
//! * the waits (`limits`);
//! * (5200q) the readers: a sealed range's answer (`rangeAnswer`: 404
//!   missing; `sizeHeader`: the size a non-negative number), the walk over
//!   the sealed pieces (`windowAsk`, `windowGot`, `pieceFits`: a piece that
//!   does not open or has the wrong length ends it), a whole content
//!   (`downloadStart`: no rest key or not sealed there → the plain object from
//!   before; `pieceCount`; `wholeOk`: the fingerprint over the whole), a range
//!   (`rangeOk`: a safe, non-negative offset and length; `rangeWalk`: empty
//!   when there is nothing to read; `rangeCopy`), and the plain reads from
//!   before (`legacyRangeStep`, `legacyRangeMore`: 416 ends; `legacyStep`,
//!   `legacyPiece`, `legacyMore`: a Nest from before 2916b gets the whole
//!   route, an empty piece before the end breaks); their waits (`readLimits`).
//!
//! What stays on the web: the requests, the seals, the HMACs and the hooks.

use serde_json::Value;

use super::Obj;
use crate::jsv::jv::Jv;
use crate::viewmodel::CoreError;

/// A request about an upload's state or meta.
pub const META_MS: f64 = 30_000.0;
/// One piece's request.
pub const PIECE_MS: f64 = 180_000.0;
/// Between two asks while the Nest checks the fingerprint.
pub const VERIFY_POLL_MS: f64 = 2_000.0;

/// One plain piece at rest (`nest_rest.rs` REST_PIECE).
pub const REST_PIECE: f64 = 1024.0 * 1024.0;

/// `Number(header)` for a header text or none.
fn header_num(v: &Jv) -> f64 {
    match v {
        Jv::Null => 0.0,
        Jv::Str(s) => {
            let t = String::from_utf16_lossy(s);
            let t = t.trim();
            if t.is_empty() { 0.0 } else { t.parse::<f64>().ok().filter(|_| !t.eq_ignore_ascii_case("inf") && !t.eq_ignore_ascii_case("infinity") && !t.eq_ignore_ascii_case("nan")).unwrap_or(f64::NAN) }
        }
        Jv::Num(n) => *n,
        _ => f64::NAN,
    }
}

/// `Number.isSafeInteger(v) && v >= 0`.
fn safe_count(v: &Jv) -> Option<f64> {
    match v {
        Jv::Num(n) if n.is_finite() && n.fract() == 0.0 && n.abs() <= 9_007_199_254_740_991.0 && *n >= 0.0 => Some(*n),
        _ => None,
    }
}

fn bad(e: String) -> CoreError {
    CoreError::Format(e)
}

fn arg(m: &mut Obj, k: &str) -> Result<Jv, CoreError> {
    let t = m.string(k).map_err(bad)?;
    Jv::parse(&t).ok_or_else(|| bad(format!("cloud nestUpload: `{k}` is no JSON")))
}

fn num(m: &mut Obj, k: &str) -> Result<f64, CoreError> {
    match m.value(k) {
        Some(Jv::Num(n)) => Ok(n),
        _ => Err(bad(format!("cloud nestUpload: `{k}` is no number"))),
    }
}

fn answer(v: Jv) -> Value {
    Value::String(v.text())
}

fn hex64(v: Option<&Jv>) -> bool {
    v.and_then(Jv::as_str).is_some_and(|s| s.len() == 64 && s.iter().all(|&c| matches!(c, 0x30..=0x39 | 0x61..=0x66)))
}

fn status_text(n: f64) -> String {
    crate::jsv::jv::Jv::Num(n).text()
}

/// An interrupted upload: the id to go on with (or none), why — or outdated.
fn interrupted(upload_id: Jv, why: Option<&str>, outdated: bool) -> Jv {
    let mut o = Jv::obj();
    o.set("kind", Jv::s("interrupted"));
    o.set("uploadId", upload_id);
    if outdated {
        o.set("outdated", Jv::Bool(true));
    }
    if let Some(w) = why {
        o.set("why", Jv::s(w));
    }
    Jv::Obj(o)
}

fn kind(k: &str) -> Jv {
    let mut o = Jv::obj();
    o.set("kind", Jv::s(k));
    Jv::Obj(o)
}

fn ok(upload_id: Jv, ct: Jv) -> Jv {
    let mut o = Jv::obj();
    o.set("kind", Jv::s("ok"));
    o.set("uploadId", upload_id);
    o.set("ctHash", ct);
    Jv::Obj(o)
}

/// `{do, outcome?}`: `full` leaves the info to the web (it reads the body).
fn step(what: &str, outcome: Option<Jv>) -> Value {
    let mut o = Jv::obj();
    o.set("do", Jv::s(what));
    if let Some(x) = outcome {
        o.set("outcome", x);
    }
    answer(Jv::Obj(o))
}

fn is(v: Option<&Jv>, s: &str) -> bool {
    v.is_some_and(|x| x.is_str(s))
}

pub(super) fn query(q: &str, m: &mut Obj) -> Result<Value, CoreError> {
    let flag = |m: &mut Obj, k: &str| m.bool(k).map_err(bad);
    Ok(match q {
        "limits" => {
            let mut o = Jv::obj();
            o.set("metaMs", Jv::Num(META_MS));
            o.set("pieceMs", Jv::Num(PIECE_MS));
            o.set("verifyPollMs", Jv::Num(VERIFY_POLL_MS));
            o.set("finishMs", Jv::Num(META_MS + 30_000.0));
            answer(Jv::Obj(o))
        }
        "restGate" => {
            let rest = m.string("rest").map_err(bad)?;
            let keys = flag(m, "keys")?;
            let id = arg(m, "uploadId")?;
            match rest.as_str() {
                "no" => answer(interrupted(Jv::Null, None, true)),
                "yes" if keys => Value::Null,
                "yes" => answer(interrupted(id, Some("no_rest_key"), false)),
                _ => answer(interrupted(id, Some("rest_unknown"), false)),
            }
        }
        "pin" => {
            let pin = arg(m, "pin")?;
            let area = m.string("area").map_err(bad)?;
            Value::Bool(match pin {
                Jv::Null => area != "folders",
                p => p.truthy(),
            })
        }
        "resumeKeep" => {
            let (st, body) = (arg(m, "st")?, arg(m, "body")?);
            let addr = m.string("addr").map_err(bad)?;
            Value::Bool(st.truthy() && is(st.get("state"), "open") && is(body.get("addr"), &addr))
        }
        "openAnswer" => {
            let (status, ok_) = (num(m, "status")?, flag(m, "ok")?);
            let body = arg(m, "body")?;
            if status == 404.0 || status == 426.0 {
                // A Nest from before 2916b, or one that wants the sealed form we send.
                step("end", Some(interrupted(Jv::Null, None, true)))
            } else if status == 507.0 {
                step("full", None)
            } else if !ok_ {
                step("end", Some(interrupted(Jv::Null, Some(&format!("open={}", status_text(status))), false)))
            } else if is(body.get("state"), "done") {
                step("done", None)
            } else {
                step("state", None)
            }
        }
        "unreadable" => answer(interrupted(Jv::Null, Some("open_unreadable"), false)),
        "doneTrust" => {
            let (mm, body_ct) = (arg(m, "m")?, arg(m, "bodyCt")?);
            let hash = m.string("hash").map_err(bad)?;
            Value::Bool(mm.truthy() && is(mm.get("hash"), &hash) && mm.get("ctHash").is_some_and(|c| c.strict_eq(&body_ct)))
        }
        "reannounce" => {
            let (ct, pin) = (flag(m, "ctHash")?, flag(m, "pin")?);
            let held = arg(m, "held")?;
            let (area, name) = (m.string("area").map_err(bad)?, m.string("name").map_err(bad)?);
            Value::Bool(ct && pin && (!held.truthy() || !is(held.get("area"), &area) || !is(held.get("name"), &name)))
        }
        "doneOutcome" => answer(ok(Jv::Null, arg(m, "ctHash")?)),
        "pieceHeld" => {
            let have = arg(m, "have")?;
            let idx = num(m, "idx")? as usize;
            let byte = match &have {
                Jv::Arr(a) => a.get(idx >> 3).and_then(|b| if let Jv::Num(n) = b { Some(*n as u32) } else { None }).unwrap_or(0),
                _ => 0,
            };
            Value::Bool(byte & (1 << (idx & 7)) != 0)
        }
        "paused" => answer(interrupted(arg(m, "uploadId")?, Some("paused"), false)),
        "pieceAnswer" => {
            let (status, ok_) = (num(m, "status")?, flag(m, "ok")?);
            let id = arg(m, "id")?;
            if status == 507.0 {
                step("full", None)
            } else if !ok_ {
                // Gone there (404) or no longer this upload (409): start anew.
                let keep = if status == 404.0 || status == 409.0 { Jv::Null } else { id };
                step("end", Some(interrupted(keep, Some(&format!("piece={}", status_text(status))), false)))
            } else {
                step("next", None)
            }
        }
        "sealEnd" => {
            let ct = flag(m, "ctHash")?;
            let (n, pieces) = (num(m, "n")?, arg(m, "pieces")?);
            if !ct || !matches!(pieces, Jv::Num(p) if p == n) {
                answer(interrupted(Jv::Null, Some(if ct { "piece_count" } else { "seal_stopped" }), false))
            } else {
                Value::Null
            }
        }
        "finishAnswer" => {
            let (status, ok_) = (num(m, "status")?, flag(m, "ok")?);
            let body = arg(m, "body")?;
            let (addr, ct) = (m.string("addr").map_err(bad)?, m.string("ctHash").map_err(bad)?);
            let id = arg(m, "uploadId")?;
            if status == 202.0 {
                step("poll", None)
            } else if ok_ && is(body.get("addr"), &addr) && is(body.get("ctHash"), &ct) {
                step("end", Some(ok(id, Jv::s(&ct))))
            } else if status == 409.0 && is(body.get("error"), "hash_mismatch") {
                step("end", Some(kind("rejected")))
            } else if status == 507.0 {
                step("full", None)
            } else {
                let keep = if status == 409.0 { id } else { Jv::Null };
                step("end", Some(interrupted(keep, Some(&format!("finish={}", status_text(status))), false)))
            }
        }
        "verifyAnswer" => {
            let (status, ok_) = (num(m, "status")?, flag(m, "ok")?);
            let body = arg(m, "body")?;
            let (id, ct) = (arg(m, "uploadId")?, arg(m, "ctHash")?);
            if !ok_ {
                step("end", Some(interrupted(Jv::Null, Some(&format!("verify={}", status_text(status))), false)))
            } else if is(body.get("state"), "verifying") {
                step("continue", None)
            } else if is(body.get("state"), "done") {
                step("end", Some(ok(id, ct)))
            } else if is(body.get("error"), "hash_mismatch") {
                step("end", Some(kind("rejected")))
            } else if is(body.get("error"), "quota_exceeded") || is(body.get("error"), "disk_full") {
                step("full", None)
            } else if is(body.get("state"), "open") {
                step("end", Some(interrupted(id, Some("verify_open"), false)))
            } else {
                step("end", Some(interrupted(Jv::Null, Some("verify_failed"), false)))
            }
        }
        "threw" => {
            let name = arg(m, "name")?;
            let id = arg(m, "uploadId")?;
            // 4465c: a Nest in its backoff, or a request that never came back.
            answer(interrupted(id, Some(if name.is_str("NestUnreachableError") { "nest_unreachable" } else { "net" }), false))
        }
        "heldWay" => {
            let (ct, rest) = (flag(m, "ctHash")?, flag(m, "rest")?);
            Value::String(if ct && rest { "v2" } else { "legacy" }.into())
        }
        "heldV2" => {
            let ok_ = flag(m, "ok")?;
            let body = arg(m, "body")?;
            Value::Bool(ok_ && matches!(body.get("held"), Some(Jv::Bool(true))) && matches!(body.get("proof"), Some(Jv::Str(_))))
        }
        "metaOk" => {
            let mm = arg(m, "m")?;
            Value::Bool(mm.is_obj() && hex64(mm.get("hash")) && hex64(mm.get("ctHash")))
        }
        "readLimits" => {
            let mut o = Jv::obj();
            o.set("pieceMs", Jv::Num(PIECE_MS));
            o.set("restPiece", Jv::Num(REST_PIECE));
            answer(Jv::Obj(o))
        }
        "sizeHeader" => {
            let n = header_num(&arg(m, "header")?);
            if n.is_finite() && n >= 0.0 { crate::jsv::jv::num_value(n) } else { Value::Null }
        }
        "rangeAnswer" => {
            let (st, ok_) = (num(m, "status")?, flag(m, "ok")?);
            Value::String(if st == 404.0 { "missing" } else if !ok_ { "fail" } else { "read" }.into())
        }
        "windowAsk" => {
            let (at, stop, piece) = (num(m, "fetchedTo")?, num(m, "stopAt")?, num(m, "pieceBytes")?);
            crate::jsv::jv::num_value(piece.min(stop - at))
        }
        "windowGot" => {
            let (got, missing) = (flag(m, "got")?, flag(m, "missing")?);
            let len = num(m, "len")?;
            Value::Bool(got && !missing && len != 0.0)
        }
        "pieceFits" => {
            let opened = flag(m, "opened")?;
            let (len, want) = (num(m, "len")?, num(m, "want")?);
            Value::Bool(opened && len == want)
        }
        "downloadStart" => {
            let rest = flag(m, "rest")?;
            let first = m.opt_string("first").map_err(bad)?;
            Value::String(match (rest, first.as_deref()) {
                (false, _) => "legacy",
                (true, None) => "ask",
                (true, Some("missing")) => "legacy",
                (true, Some("read")) => "walk",
                _ => "fail",
            }.into())
        }
        "pieceCount" => {
            let len = num(m, "plainLen")?;
            crate::jsv::jv::num_value((len / REST_PIECE).ceil().max(1.0))
        }
        "wholeOk" => {
            let (got, want) = (m.string("got").map_err(bad)?, m.string("want").map_err(bad)?);
            Value::Bool(got == want)
        }
        "rangeOk" => {
            let (o, l) = (arg(m, "offset")?, arg(m, "length")?);
            Value::Bool(safe_count(&o).is_some() && safe_count(&l).is_some())
        }
        "rangeWalk" => {
            let (offset, length, plain) = (num(m, "offset")?, num(m, "length")?, num(m, "plainLen")?);
            let mut o = Jv::obj();
            o.set("do", Jv::s(if length == 0.0 || offset >= plain { "empty" } else { "walk" }));
            o.set("end", Jv::Num(plain.min(offset + length)));
            answer(Jv::Obj(o))
        }
        "rangeCopy" => {
            let (i, len, offset, end) = (num(m, "i")?, num(m, "pieceLen")?, num(m, "offset")?, num(m, "end")?);
            let start = i * REST_PIECE;
            let (from, to) = (offset.max(start), end.min(start + len));
            if to > from {
                let mut o = Jv::obj();
                o.set("from", Jv::Num(from - start));
                o.set("to", Jv::Num(to - start));
                o.set("at", Jv::Num(from - offset));
                answer(Jv::Obj(o))
            } else {
                Value::Null
            }
        }
        "legacyRangeStep" => {
            let (st, ok_) = (num(m, "status")?, flag(m, "ok")?);
            Value::String(if st == 416.0 { "end" } else if !ok_ { "fail" } else { "read" }.into())
        }
        "legacyRangeMore" => {
            let (len, at, end) = (num(m, "pieceLen")?, num(m, "at")?, num(m, "end")?);
            let total = header_num(&arg(m, "total")?);
            Value::Bool(!(len == 0.0 || at >= end || at >= total))
        }
        "legacyStep" => {
            let (st, ok_, offset) = (num(m, "status")?, flag(m, "ok")?, num(m, "offset")?);
            Value::String(if st == 404.0 && offset == 0.0 { "whole" } else if !ok_ { "fail" } else { "read" }.into())
        }
        "legacyPiece" => {
            let (len, offset, size) = (num(m, "len")?, num(m, "offset")?, num(m, "size")?);
            Value::Bool(!(len == 0.0 && offset < size))
        }
        "legacyMore" => {
            let (offset, size) = (num(m, "offset")?, num(m, "size")?);
            Value::Bool(offset < size)
        }
        other => return Err(bad(format!("cloud nestUpload question: unknown variant `{other}`"))),
    })
}
