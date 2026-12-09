//! The house call's questions and their up-votes, slice g (card 6 6.141
//! part 7g, 4014g) — the rules of `call-questions.ts` (556, 6.25).
//!
//! * **An asked text** is trimmed and cut to 500 UTF-16 units; the sealed
//!   plaintext is `{"t": text}`, and an opened one yields its `t` (cut again)
//!   or nothing. The additional data binds a sealed question to its call
//!   (`call-question|<house>`) and a key share to its call and its receiver
//!   (`call-question-key|<house>|<device>`).
//! * **From the server** only frames of this call take a path, and only whole
//!   ones: a question needs its id, its sealed text, its status and its vote
//!   count; a key share its sender, its fingerprint and its sealed key. A
//!   snapshot keeps the whole questions, one per id, in first-seen order.
//! * **The question key.** A meta frame says which key is in use; what it
//!   changes, in order: a reset drops the questions and the key, another
//!   fingerprint drops the key, my own claim wins when it is the server's, a
//!   lost claim goes, the key is asked for while questions or my own wait, a
//!   new one is claimed when none is in use and I have something to ask. A
//!   share is opened only while the key is missing and only for the key in
//!   use; at most 8 wait for their sender key; an opened key is taken only
//!   with 32 bytes and the server's fingerprint (SHA-256, lower hex) — a
//!   holder cannot slip in another key. At most 5 key requests.
//! * **The sheet:** the view, its sections (waiting by age; open with the
//!   pinned one first, then by votes, then by age; answered and hidden by
//!   age) and the badge (open ones, a moderator's waiting ones too), and
//!   every frame the device sends.
//!
//! AES-GCM sealing, the timers and the line stay on the web; the server
//! keeps the order and who moderates.

use std::collections::HashMap;

use sha2::{Digest, Sha256};

use super::js;
use super::roles::{Run, S};
use super::sync::members::{dot, elements, truthy};
use crate::cards::cooking::jsx::{v8_sort, Lit};
use crate::cards::people::js::{number, type_err};
use crate::jsv::jv::{lossy, u16s, Jv};
use crate::jsv::text::trim;
use crate::jsv::wire::Members;

pub const OPS: [&str; 22] = [
    "callQaAskText", "callQaAad", "callQaKeyAad", "callQaBody", "callQaOpened", "callQaIsWire", "callQaFrame", "callQaSnapshot", "callQaMeta", "callQaShareGate",
    "callQaSharePark", "callQaKeyId", "callQaKeyTake", "callQaRequestTick", "callQaOpenPlan", "callQaView", "sortCallQuestions", "callQuestionsBadgeCount", "callQaOut",
    "callQaNumbers", "callQaAskPlan", "callQaGate",
];

/// Longest question (`CALL_QUESTION_MAX_CHARS`, UTF-16 units).
pub const CALL_QUESTION_MAX_CHARS: usize = 500;
/// How far apart a device without the key asks again (ms, 5984i).
pub const KEY_REQUEST_SPACING_MS: f64 = 4000.0;
/// Key requests a device sends at most.
pub const KEY_REQUEST_TRIES: f64 = 5.0;
/// Key shares that may wait for their sender key.
pub const PENDING_SHARES_MAX: f64 = 8.0;

fn s(t: &str) -> Jv {
    Jv::Str(u16s(t))
}

fn is(v: Option<&Jv>, t: &str) -> bool {
    matches!(v, Some(Jv::Str(x)) if *x == u16s(t))
}

fn same(a: Option<&Jv>, b: Option<&Jv>) -> bool {
    match (a, b) {
        (None, None) => true,
        (Some(x), Some(y)) => x.strict_eq(y),
        _ => false,
    }
}

/// `typeof v === "object"` for a truthy value.
fn object(v: Option<&Jv>) -> bool {
    matches!(v, Some(Jv::Obj(_) | Jv::Arr(_)))
}

fn cut(t: &[u16]) -> Jv {
    Jv::Str(t[..t.len().min(CALL_QUESTION_MAX_CHARS)].to_vec())
}

fn ask_text(text: Option<&Jv>) -> S<Jv> {
    match text {
        Some(Jv::Str(t)) => Ok(cut(trim(t))),
        _ => Err(type_err().into()),
    }
}

fn joined(parts: &[Option<&Jv>], head: &str) -> Jv {
    let mut t = u16s(head);
    for (i, p) in parts.iter().enumerate() {
        if i > 0 {
            t.push(b'|' as u16);
        }
        t.extend(js::string_of(*p));
    }
    Jv::Str(t)
}

fn opened(plain: Option<&Jv>) -> Jv {
    let Some(Jv::Str(p)) = plain else { return Jv::Null };
    match Jv::parse(&lossy(p)) {
        Some(body @ Jv::Obj(_)) => match body.get("t") {
            Some(Jv::Str(t)) => cut(t),
            _ => Jv::Null,
        },
        _ => Jv::Null,
    }
}

fn is_wire(q: Option<&Jv>) -> S<bool> {
    if !matches!(q, Some(Jv::Obj(_))) {
        // An array has none of the four members; anything else is no object.
        return Ok(false);
    }
    let sealed = dot(q, "sealed")?;
    Ok(matches!(dot(q, "id")?, Some(Jv::Str(_)))
        && truthy(sealed.as_ref())
        && object(sealed.as_ref())
        && matches!(dot(q, "status")?, Some(Jv::Str(_)))
        && matches!(dot(q, "votes")?, Some(Jv::Num(_))))
}

fn frame(msg: Option<&Jv>, space: Option<&Jv>, destroyed: Option<&Jv>) -> S<Jv> {
    if truthy(destroyed) || !same(dot(msg, "spaceId")?.as_ref(), space) {
        return Ok(Jv::Null);
    }
    let ty = dot(msg, "type")?;
    let str_of = |k: &str| -> S<bool> { Ok(matches!(dot(msg, k)?, Some(Jv::Str(_)))) };
    let route = if is(ty.as_ref(), "space_call_qa_meta") {
        Some("meta")
    } else if is(ty.as_ref(), "space_call_qa_snapshot") {
        Some("snapshot")
    } else if is(ty.as_ref(), "space_call_qa_question") {
        is_wire(dot(msg, "question")?.as_ref())?.then_some("question")
    } else if is(ty.as_ref(), "space_call_qa_gone") {
        str_of("id")?.then_some("gone")
    } else if is(ty.as_ref(), "space_call_qa_refused") {
        is(dot(msg, "reason")?.as_ref(), "too_many").then_some("tooMany")
    } else if is(ty.as_ref(), "space_call_qa_key_request") {
        str_of("fromId")?.then_some("keyRequest")
    } else if is(ty.as_ref(), "space_call_qa_key_share") {
        let sealed = dot(msg, "sealed")?;
        (str_of("fromId")? && str_of("keyId")? && truthy(sealed.as_ref()) && object(sealed.as_ref())).then_some("keyShare")
    } else {
        None
    };
    Ok(route.map(s).unwrap_or(Jv::Null))
}

fn snapshot(questions: Option<&Jv>) -> S<Jv> {
    let list = match questions {
        Some(Jv::Arr(a)) => a.clone(),
        _ => Vec::new(),
    };
    // `new Map` keyed by the id (a string, the door says): first place, last value.
    let mut kept: Vec<Jv> = Vec::new();
    let mut place: HashMap<Vec<u16>, usize> = HashMap::new();
    for q in &list {
        if !is_wire(Some(q))? {
            continue;
        }
        let Some(Jv::Str(id)) = dot(Some(q), "id")? else { continue };
        match place.get(&id) {
            Some(&i) => kept[i] = q.clone(),
            None => {
                place.insert(id, kept.len());
                kept.push(q.clone());
            }
        }
    }
    Ok(Jv::Arr(kept))
}

fn meta(msg: Option<&Jv>, st: Option<&Jv>) -> S<Jv> {
    let approval = matches!(dot(msg, "approval")?, Some(Jv::Bool(true)));
    let key_id = match dot(msg, "keyId")? {
        Some(v @ Jv::Str(_)) => Some(v),
        _ => None,
    };
    let reset = matches!(dot(msg, "reset")?, Some(Jv::Bool(true)));
    let current = dot(st, "keyId")?.filter(|v| !matches!(v, Jv::Null));
    let claimed = dot(st, "claimedKeyId")?.filter(|v| !matches!(v, Jv::Null));
    let mut have = truthy(dot(st, "haveKey")?.as_ref());
    let mut wire = number(dot(st, "wire")?.as_ref());
    let outbox = number(dot(st, "outbox")?.as_ref());
    let mut key = "keep";
    if reset {
        wire = 0.0;
        have = false;
        key = "drop";
    }
    if !same(key_id.as_ref(), current.as_ref()) {
        have = false;
        key = "drop";
    }
    let some_key = truthy(key_id.as_ref());
    if some_key && claimed.is_some() && same(claimed.as_ref(), key_id.as_ref()) {
        have = true;
        key = "claimed";
    }
    let drop_claimed = some_key && claimed.is_some() && !same(claimed.as_ref(), key_id.as_ref());
    let request = some_key && !have && (outbox > 0.0 || wire > 0.0);
    let claim_new = !some_key && outbox > 0.0;
    let mut o = Lit::new();
    o.set("approval", Some(Jv::Bool(approval)))
        .set("reset", Some(Jv::Bool(reset)))
        .set("keyId", Some(key_id.unwrap_or(Jv::Null)))
        .set("key", Some(s(key)))
        .set("dropClaimed", Some(Jv::Bool(drop_claimed)))
        .set("requestKey", Some(Jv::Bool(request)))
        .set("claimNew", Some(Jv::Bool(claim_new)))
        .set("arrived", Some(Jv::Bool(have)));
    Ok(o.done())
}

/// `new Uint8Array(list)`: each element ToNumber, then ToUint8.
fn bytes(key: Option<&Jv>) -> S<Vec<u8>> {
    Ok(elements(key)?
        .iter()
        .map(|b| {
            let n = number(Some(b));
            if !n.is_finite() {
                0
            } else {
                (n.trunc().rem_euclid(256.0)) as u8
            }
        })
        .collect())
}

fn key_id(key: &[u8]) -> Jv {
    let digest = Sha256::digest(key);
    s(&digest.iter().map(|b| format!("{b:02x}")).collect::<String>())
}

fn open_plan(has_text: bool, have_key: bool, q_key: Option<&Jv>, key: Option<&Jv>) -> &'static str {
    if has_text {
        return "skip";
    }
    if !have_key || !same(q_key, key) {
        return if truthy(key) && !have_key { "request" } else { "wait" };
    }
    "open"
}

fn view(questions: Option<&Jv>, texts: Option<&Jv>, approval: Option<Jv>, refused: Option<Jv>) -> S<Jv> {
    // `new Map(texts)`: the last text per id wins; ids that are no string never match a question's.
    let mut map: HashMap<Vec<u16>, Option<Jv>> = HashMap::new();
    for e in elements(texts)? {
        if !object(Some(e)) {
            return Err(type_err().into());
        }
        let (k, v) = match e {
            Jv::Arr(p) => (p.first().cloned(), p.get(1).cloned()),
            _ => (dot(Some(e), "0")?, dot(Some(e), "1")?),
        };
        if let Some(Jv::Str(k)) = k {
            map.insert(k, v);
        }
    }
    let mut out = Vec::new();
    for q in elements(questions)? {
        let id = dot(Some(q), "id")?;
        let text = match &id {
            Some(Jv::Str(k)) => map.get(k).cloned().flatten(),
            _ => None,
        }
        .filter(|v| !matches!(v, Jv::Null));
        let mut o = Lit::new();
        o.set("id", id).set("text", Some(text.unwrap_or(Jv::Null)));
        for k in ["by", "anon", "mine", "status", "now", "votes", "voted", "at"] {
            o.set(k, dot(Some(q), k)?);
        }
        out.push(o.done());
    }
    let mut v = Lit::new();
    v.set("approval", approval).set("questions", Some(Jv::Arr(out))).set("refused", refused);
    Ok(v.done())
}

/// `x || y` of two numbers (0 and NaN are falsy).
fn or(x: f64, y: impl FnOnce() -> f64) -> f64 {
    if x == 0.0 || x.is_nan() { y() } else { x }
}

fn sorted(list: Option<&Jv>) -> S<Jv> {
    let all = elements(list)?.clone();
    let f = |q: &Jv, k: &str| number(q.get(k));
    let of = |status: &str| -> Vec<Jv> { all.iter().filter(|q| is(q.get("status"), status)).cloned().collect() };
    let by_age = |mut l: Vec<Jv>| {
        v8_sort(&mut l, &mut |a, b| f(a, "at") - f(b, "at") < 0.0);
        Jv::Arr(l)
    };
    let mut open = of("open");
    v8_sort(&mut open, &mut |a, b| or(f(b, "now") - f(a, "now"), || or(f(b, "votes") - f(a, "votes"), || f(a, "at") - f(b, "at"))) < 0.0);
    let mut o = Lit::new();
    o.set("pending", Some(by_age(of("pending"))))
        .set("open", Some(Jv::Arr(open)))
        .set("answered", Some(by_age(of("answered"))))
        .set("hidden", Some(by_age(of("hidden"))));
    Ok(o.done())
}

fn badge(list: Option<&Jv>, moderator: bool) -> S<Jv> {
    let n = elements(list)?.iter().filter(|q| is(q.get("status"), "open") || (moderator && is(q.get("status"), "pending"))).count();
    Ok(Jv::Num(n as f64))
}

fn out(kind: Option<&Jv>, space: Option<Jv>, f: Option<&Jv>) -> S<Jv> {
    let (ty, keys): (&str, &[&str]) = match kind {
        Some(Jv::Str(k)) => match lossy(k).as_str() {
            "sync" => ("space_call_qa_sync", &[]),
            "vote" => ("space_call_qa_vote", &["id", "on"]),
            "moderate" => ("space_call_qa_moderate", &["id", "action"]),
            "settings" => ("space_call_qa_settings", &["approval"]),
            "key" => ("space_call_qa_key", &["keyId"]),
            "keyRequest" => ("space_call_qa_key_request", &[]),
            "keyShare" => ("space_call_qa_key_share", &["targetId", "sealed"]),
            "keyHave" => ("space_call_qa_key_have", &["keyId"]),
            "ask" => ("space_call_qa_ask", &["keyId", "sealed", "anon"]),
            _ => return Err(super::bad("callQaOut: no such frame".into()).into()),
        },
        _ => return Err(super::bad("callQaOut: no such frame".into()).into()),
    };
    let mut o = Lit::new();
    o.set("type", Some(s(ty))).set("spaceId", space);
    for k in keys {
        o.set(k, dot(f, k)?);
    }
    Ok(o.done())
}

pub(super) fn run(_r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    Ok(Some(match op {
        "callQaAskText" => ask_text(a("text")?.as_ref())?,
        "callQaAad" => joined(&[a("spaceId")?.as_ref()], "call-question|"),
        "callQaKeyAad" => {
            let (sp, t) = (a("spaceId")?, a("targetId")?);
            joined(&[sp.as_ref(), t.as_ref()], "call-question-key|")
        }
        "callQaBody" => {
            let mut o = Lit::new();
            o.set("t", a("text")?);
            Jv::Str(u16s(&o.done().text()))
        }
        "callQaOpened" => opened(a("plain")?.as_ref()),
        "callQaIsWire" => Jv::Bool(is_wire(a("question")?.as_ref())?),
        "callQaFrame" => {
            let (msg, sp, d) = (a("msg")?, a("spaceId")?, a("destroyed")?);
            frame(msg.as_ref(), sp.as_ref(), d.as_ref())?
        }
        "callQaSnapshot" => snapshot(a("questions")?.as_ref())?,
        "callQaMeta" => {
            let (msg, st) = (a("msg")?, a("st")?);
            meta(msg.as_ref(), st.as_ref())?
        }
        "callQaShareGate" => {
            let (h, k, c) = (a("haveKey")?, a("keyId")?, a("current")?);
            Jv::Bool(!truthy(h.as_ref()) && same(k.as_ref(), c.as_ref()))
        }
        "callQaSharePark" => Jv::Bool(number(a("pending")?.as_ref()) < PENDING_SHARES_MAX),
        "callQaKeyId" => key_id(&bytes(a("key")?.as_ref())?),
        "callQaKeyTake" => {
            let (k, c, h) = (a("key")?, a("current")?, a("haveKey")?);
            let key = bytes(k.as_ref())?;
            Jv::Bool(key.len() == 32 && same(Some(&key_id(&key)), c.as_ref()) && !truthy(h.as_ref()))
        }
        "callQaRequestTick" => {
            let (t, h, k, d) = (a("tries")?, a("haveKey")?, a("keyId")?, a("destroyed")?);
            Jv::Bool(!(truthy(d.as_ref()) || truthy(h.as_ref()) || !truthy(k.as_ref())) && number(t.as_ref()) < KEY_REQUEST_TRIES)
        }
        "callQaOpenPlan" => {
            let (t, h, q, k) = (a("hasText")?, a("haveKey")?, a("qKeyId")?, a("keyId")?);
            s(open_plan(truthy(t.as_ref()), truthy(h.as_ref()), q.as_ref(), k.as_ref()))
        }
        "callQaView" => {
            let (q, t, ap, rf) = (a("questions")?, a("texts")?, a("approval")?, a("refused")?);
            view(q.as_ref(), t.as_ref(), ap, rf)?
        }
        "sortCallQuestions" => sorted(a("list")?.as_ref())?,
        "callQuestionsBadgeCount" => {
            let (l, md) = (a("list")?, a("isModerator")?);
            badge(l.as_ref(), truthy(md.as_ref()))?
        }
        "callQaOut" => {
            let (k, sp, f) = (a("kind")?, a("spaceId")?, a("f")?);
            out(k.as_ref(), sp, f.as_ref())?
        }
        // 5984i: the class's own gates and numbers.
        "callQaNumbers" => {
            let mut o = Lit::new();
            o.set("maxChars", Some(Jv::Num(CALL_QUESTION_MAX_CHARS as f64)))
                .set("keyRequestSpacingMs", Some(Jv::Num(KEY_REQUEST_SPACING_MS)));
            o.done()
        }
        "callQaAskPlan" => {
            let st = a("s")?;
            let f = |k: &str| -> S<bool> { Ok(truthy(dot(st.as_ref(), k)?.as_ref())) };
            s(if !f("text")? {
                "none"
            } else if f("key")? {
                "send"
            } else if !f("line")? {
                "noLine"
            } else if f("keyId")? {
                "request"
            } else {
                "claim"
            })
        }
        "callQaGate" => {
            let st = a("s")?;
            let f = |k: &str| -> S<bool> { Ok(truthy(dot(st.as_ref(), k)?.as_ref())) };
            let what = dot(st.as_ref(), "what")?;
            Jv::Bool(if is(what.as_ref(), "request") {
                !f("timer")? && !f("key")?
            } else if is(what.as_ref(), "claim") {
                !f("claimed")?
            } else if is(what.as_ref(), "share") || is(what.as_ref(), "send") {
                f("key")? && f("keyId")?
            } else if is(what.as_ref(), "shares") {
                match dot(st.as_ref(), "pending")? {
                    None | Some(Jv::Null) => false,
                    p => number(p.as_ref()) > 0.0,
                }
            } else {
                false
            })
        }
        _ => return Err(super::unknown("roles", op).into()),
    }))
}
