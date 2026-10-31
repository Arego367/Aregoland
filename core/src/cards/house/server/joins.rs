//! The house's join requests on the server (`spaces-api.ts`, card 6 part
//! 2d-2, 4009b): what a request seals for the founder (366u/415, the AL-ID
//! since 1101a), the request with its refusals said by name (P14, the ban
//! since 3299), the founder's list with the names opened and the keys learned
//! (185e, 2952c), the founder's answer (names only sealed, 2912w), this
//! device's own requests with the answers waiting at the house (1220), and
//! the acknowledgement that drops a waiting answer.
//!
//! What only the web holds is asked of it (see [`super`]): the AL-ID it
//! stores (`ownAlId`), a seal for a device whose key it learned
//! (`sealFor(id, text)` — `""` when the key is unknown or sealing threw), its
//! own pre-key bundle offer and seal certificate (`ownBundle`,
//! `ownSealCert`), the house's node copies (`nodeSealed`, 3510eo), a key and
//! a seal certificate it learns from a list (`learnKey`, `learnSealCert`),
//! and what the founder's opening key makes of a row's blob (`open`).

use serde_json::Value;

use super::{got, ret, route, string_of, text, wire, Got, Reply, Run};
use crate::cards::house::js::{self, R};
use crate::cards::people::js::{self as pjs};
use crate::jsv::jv::{u16s, Jv};
use crate::jsv::wire::Members;
use crate::transport::api::{self, Call};

pub const OPS: [&str; 8] = [
    "joinRequestRole",
    "joinSealedContent",
    "buildJoinSealed",
    "sendJoinRequest",
    "fetchJoinRequests",
    "respondJoinRequest",
    "fetchOwnJoinRequests",
    "ackJoinResponse",
];

pub fn run(r: &mut Run, op: &str, m: &mut Members) -> R<Value> {
    match op {
        "joinRequestRole" => {
            let row = js::arg(m, "row")?;
            // 3382af: admin only when the invite said so.
            let admin = pjs::index(row.as_ref(), "invite_role")?.is_some_and(|v| v.is_str("admin"));
            ret(Some(js::s(if admin { "admin" } else { "guest" })))
        }
        "joinSealedContent" => {
            let data = js::arg(m, "data")?;
            let Some(content) = sealed_content(r, data.as_ref())? else { return Ok(Value::Null) };
            ret(Some(content.unwrap_or(Jv::Null)))
        }
        "buildJoinSealed" => {
            let data = js::arg(m, "data")?;
            let Some(sealed) = build_sealed(r, data.as_ref())? else { return Ok(Value::Null) };
            ret(Some(Jv::Str(u16s(&sealed))))
        }
        "sendJoinRequest" => send(r, m),
        "fetchJoinRequests" => list(r, m),
        "respondJoinRequest" => respond(r, m),
        "fetchOwnJoinRequests" => {
            let (user, key) = (js::arg(m, "userId")?, js::arg(m, "key")?);
            let Some(own) = own_requests(r, user.as_ref(), key.as_ref())? else { return Ok(Value::Null) };
            ret(Some(own.map(|(open, responses)| own_answer(open, responses)).unwrap_or(Jv::Null)))
        }
        "ackJoinResponse" => {
            let (user, space, key) = (js::arg(m, "userId")?, js::arg(m, "spaceId")?, js::arg(m, "key")?);
            let call = Call::new(route("join-request-ack"), &string_of(user.as_ref()));
            let call = put(put(call, "user_id", user.as_ref()), "space_id", space.as_ref());
            let rp = got!(r.signed(&keyed(call, key.as_ref()), None), return ret(Some(Jv::Bool(false))));
            ret(Some(Jv::Bool(rp.ok())))
        }
        _ => Err(super::super::unknown("server", op)),
    }
}

/// `call.field(k, v)` unless `v` is `undefined` (JSON.stringify leaves it out).
fn put(call: Call, k: &str, v: Option<&Jv>) -> Call {
    match v {
        Some(v) => call.field(k, wire(v)),
        None => call,
    }
}

/// The request with the members the web added after signing, signed as before:
/// the canonical names the same fields and the same moment.
fn finished(r: &Run, base: &Call, extra: Vec<(&str, Value)>, key: Option<&Jv>, sig: &str) -> Option<crate::transport::HttpRequest> {
    let mut call = base.clone();
    for (k, v) in extra {
        call = call.field(k, v);
    }
    api::prepare(&keyed(call, key), r.at as i64).ok().map(|p| p.finish(Some(sig), None))
}

fn keyed(call: Call, key: Option<&Jv>) -> Call {
    super::directory::keyed(call, key)
}

/// A web answer as a value (`null` while asked is the caller's to see).
fn asked(r: &mut Run, f: &str, args: Vec<Value>) -> Option<Jv> {
    r.web(f, args).map(|v| Jv::from_value(&v))
}

/// `joinSealedContent(data)`: `Some(None)` = nothing to seal, `None` = asked.
pub fn sealed_content(r: &mut Run, data: Option<&Jv>) -> R<Option<Option<Jv>>> {
    let kind = js::or(pjs::index(data, "name_kind")?.as_ref(), js::s("displayName"));
    let verification = js::or(pjs::index(data, "name_verification")?.as_ref(), js::s("self"));
    // 3510hb: the identity that asks seals its own AL-ID, never the page's.
    let user = pjs::index(data, "user_id")?;
    let who = if pjs::truthy(user.as_ref()) { js::answer(user.clone()) } else { Value::Null };
    let Some(al_id) = asked(r, "ownAlId", vec![who]) else { return Ok(None) };
    let name = pjs::index(data, "user_name")?;
    let seal_name = !kind.is_str("none") && pjs::truthy(name.as_ref());
    if !seal_name && !al_id.truthy() {
        return Ok(Some(None));
    }
    let mut o = Jv::obj();
    if seal_name {
        o.set("displayName", name.unwrap_or(Jv::Null));
        o.set("name_kind", kind);
        o.set("name_verification", verification);
    }
    if al_id.truthy() {
        o.set("al_id", al_id);
    }
    Ok(Some(Some(Jv::Obj(o))))
}

/// `buildJoinSealed(data)`: the blob for the founder, `""` = nameless.
fn build_sealed(r: &mut Run, data: Option<&Jv>) -> R<Option<String>> {
    let Some(content) = sealed_content(r, data)? else { return Ok(None) };
    let Some(content) = content else { return Ok(Some(String::new())) };
    let founder = pjs::index(data, "gruender_id")?;
    Ok(seal_for(r, founder.as_ref(), &content.text()))
}

/// `sealFor(id, text)`: the blob, `""` when the key is unknown or sealing threw.
fn seal_for(r: &mut Run, id: Option<&Jv>, plain: &str) -> Option<String> {
    let v = asked(r, "sealFor", vec![js::answer(id.cloned()), text(plain)])?;
    Some(match v {
        Jv::Str(s) => crate::jsv::jv::lossy(&s),
        _ => String::new(),
    })
}

/// `{ok:false, reason}` (and its extra members).
fn failed(reason: &str) -> Jv {
    let mut o = Jv::obj();
    o.set("ok", Jv::Bool(false));
    o.set("reason", js::s(reason));
    Jv::Obj(o)
}

fn send(r: &mut Run, m: &mut Members) -> R<Value> {
    let (data, key) = (js::arg(m, "data")?, js::arg(m, "key")?);
    send_with(r, data, key)
}

/// `sendJoinRequest(data, auth)` on values — also the request inside `sendHouseJoin` (4009v).
pub fn send_with(r: &mut Run, data: Option<Jv>, key: Option<Jv>) -> R<Value> {
    let d = data.as_ref();
    // Everything the web did inside its try: a throw is „offline".
    let offline = || ret(Some(failed("offline")));
    let Ok(space) = pjs::index(d, "space_id") else { return offline() };
    // 1097: no one joins a closed house — an old code or QR included.
    match r.dead(space.as_ref()) {
        None => return Ok(Value::Null),
        Some(true) => return ret(Some(failed("space_closed"))),
        Some(false) => {}
    }
    let Ok(sealed) = build_sealed(r, d) else { return offline() };
    let Some(sealed) = sealed else { return Ok(Value::Null) };
    let (Ok(user), Ok(founder)) = (pjs::index(d, "user_id"), pjs::index(d, "gruender_id")) else { return offline() };
    let Ok(invite) = pjs::index(d, "inviteCode") else { return offline() };
    // 1157: the own id proven, all three fields signed.
    let call = put(Call::new(route("join-request"), &string_of(user.as_ref())), "user_id", user.as_ref());
    // 374: the name never travels in the server's clear text.
    let call = call.field("user_name", Value::String(String::new()));
    let mut call = put(put(call, "space_id", space.as_ref()), "gruender_id", founder.as_ref());
    if !sealed.is_empty() {
        call = call.field("sealed", Value::String(sealed));
    }
    let Ok(p) = api::prepare(&keyed(call.clone(), key.as_ref()), r.at as i64) else { return offline() };
    let canonical = p.canonical.clone().unwrap_or_default();
    let sig = got!(r.sign_who(&canonical, None), return offline());
    // 1291: the own bundle; 2952c: the seal certificate (3301: never under a profile's id).
    let Some(bundle) = asked(r, "ownBundle", vec![js::answer(user.clone())]) else { return Ok(Value::Null) };
    let Some(cert) = asked(r, "ownSealCert", vec![js::answer(user.clone())]) else { return Ok(Value::Null) };
    // 3510eo: the same content sealed for the house's nodes.
    let Ok(content) = sealed_content(r, d) else { return offline() };
    let Some(content) = content else { return Ok(Value::Null) };
    let nodes = match content {
        Some(c) => {
            let args = vec![js::answer(space.clone()), js::answer(founder.clone()), js::answer(user.clone()), text(&c.text())];
            let Some(n) = asked(r, "nodeSealed", args) else { return Ok(Value::Null) };
            n
        }
        None => Jv::Arr(vec![]),
    };
    let mut extra: Vec<(&str, Value)> = Vec::new();
    if cert.truthy() {
        extra.push(("user_seal_cert", wire(&cert)));
    }
    if bundle.truthy() {
        extra.push(("user_bundle", wire(&bundle)));
    }
    if pjs::truthy(invite.as_ref()) {
        extra.push(("invite_code", invite.as_ref().map(wire).unwrap_or(Value::Null)));
    }
    if matches!(&nodes, Jv::Arr(a) if !a.is_empty()) {
        extra.push(("node_sealed", wire(&nodes)));
    }
    let Some(mut req) = finished(r, &call, extra, key.as_ref(), &sig) else { return offline() };
    // 1057c: the house's own session token (3301 H1) goes beside the proof.
    if let Some(t) = r.token.clone() {
        req.headers.push(("x-session-token".into(), t));
    }
    let rp = got!(r.fetch(&req), return offline());
    if rp.ok() {
        let mut o = Jv::obj();
        o.set("ok", Jv::Bool(true));
        return ret(Some(Jv::Obj(o)));
    }
    refusal(r, &rp)
}

/// Why the server refused (P14): the reason by name, the ban said (3299).
fn refusal(r: &mut Run, rp: &Reply) -> R<Value> {
    // `await res.json().catch(() => ({}))`; a `null` body throws on `.error` — „offline".
    let body = rp.json().unwrap_or_else(|| Jv::Obj(Jv::obj()));
    let Ok(error) = pjs::index(Some(&body), "error") else { return ret(Some(failed("offline"))) };
    let is = |s: &str| error.as_ref().is_some_and(|e| e.is_str(s));
    if rp.status == 403.0 && is("space_banned") {
        let Some(notice) = ban_notice(r, &body) else { return Ok(Value::Null) };
        let mut o = match failed("banned") {
            Jv::Obj(o) => o,
            _ => unreachable!(),
        };
        o.set("notice", notice);
        return ret(Some(Jv::Obj(o)));
    }
    if is("join_needs_guardian") {
        return ret(Some(failed("needs_guardian")));
    }
    if is("join_no_guardian") {
        return ret(Some(failed("no_guardian")));
    }
    // R4: the level refusal is never named — it falls into the one „declined".
    if rp.status == 403.0 {
        return ret(Some(failed("declined")));
    }
    if rp.status == 401.0 {
        return ret(Some(failed("identity")));
    }
    let mut o = match failed("server") {
        Jv::Obj(o) => o,
        _ => unreachable!(),
    };
    o.set("code", Jv::Str(js::string_of(Some(&Jv::Num(rp.status)))));
    ret(Some(Jv::Obj(o)))
}

/// `spaceBanNoticeFrom(fehler) ?? {bannedUntil: null, objectionContact: null}` (3299); `None` = asked.
fn ban_notice(r: &mut Run, body: &Jv) -> Option<Jv> {
    let notice = super::bans::notice_of(r, Some(body))?;
    Some(notice.unwrap_or_else(|| {
        let mut o = Jv::obj();
        o.set("bannedUntil", Jv::Null);
        o.set("objectionContact", Jv::Null);
        Jv::Obj(o)
    }))
}

fn list(r: &mut Run, m: &mut Members) -> R<Value> {
    let (founder, key) = (js::arg(m, "gruenderId")?, js::arg(m, "key")?);
    let opening = matches!(js::arg(m, "opening")?, Some(Jv::Bool(true)));
    let none = || ret(Some(Jv::Null));
    // 185e / 2955cq: the founder's proof in the headers, never in the address.
    let call = Call::new(route("join-requests"), &string_of(founder.as_ref())).path(&string_of(founder.as_ref()));
    let rp = got!(r.signed(&keyed(call, key.as_ref()), None), return none());
    // null = "could not ask", never the same as "no requests" ([]).
    if !rp.ok() {
        return none();
    }
    let Some(data) = rp.json() else { return none() };
    let Ok(requests) = pjs::index(Some(&data), "requests") else { return none() };
    let mut requests = js::or(requests.as_ref(), Jv::Arr(vec![]));
    let Ok(rows) = js::iterate(&requests) else { return none() };
    // 2952c: learn each requester's key (it must be its `user_id`'s), then its seal certificate.
    for row in &rows {
        let Ok(user) = pjs::index(Some(row), "user_id") else { return none() };
        let jwk = js::opt(Some(row), "user_public_key_jwk");
        if !pjs::truthy(user.as_ref()) || !pjs::truthy(jwk.as_ref()) || !js::is_object(jwk.as_ref()) {
            continue;
        }
        let Some(learned) = asked(r, "learnKey", vec![js::answer(user.clone()), js::answer(jwk.clone())]) else { return Ok(Value::Null) };
        if !learned.truthy() {
            continue;
        }
        if let Some(cert) = js::opt(Some(row), "user_seal_cert").filter(Jv::truthy) {
            if asked(r, "learnSealCert", vec![js::answer(user.clone()), js::answer(jwk.clone()), js::answer(Some(cert))]).is_none() {
                return Ok(Value::Null);
            }
        }
    }
    // 366u/374: the names opened — the founder is the recipient.
    if opening {
        if let Jv::Arr(list) = &mut requests {
            for row in list.iter_mut() {
                let Some(Jv::Str(sealed)) = js::opt(Some(row), "sealed").filter(Jv::truthy) else { continue };
                let Some(opened) = asked(r, "open", vec![js::answer(Some(Jv::Str(sealed)))]) else { return Ok(Value::Null) };
                let Jv::Str(plain) = opened else { continue };
                let Some(parsed) = Jv::parse(&crate::jsv::jv::lossy(&plain)) else { continue };
                if matches!(parsed, Jv::Null) {
                    continue;
                }
                if let Some(Jv::Str(n)) = js::opt(Some(&parsed), "displayName").filter(Jv::truthy) {
                    js::assign(row, "user_name", Jv::Str(n))?;
                }
                if let Some(k) = js::opt(Some(&parsed), "name_kind").filter(|k| k.is_str("displayName") || k.is_str("fullName")) {
                    js::assign(row, "name_kind", k)?;
                }
                if let Some(v) = js::opt(Some(&parsed), "name_verification").filter(|v| v.is_str("self") || v.is_str("eudi")) {
                    js::assign(row, "name_verification", v)?;
                }
                // 1101a: the AL-ID, capped as in the roster.
                if let Some(Jv::Str(al)) = js::opt(Some(&parsed), "al_id") {
                    let t = pjs::trim(&al);
                    if !t.is_empty() && t.len() <= 64 {
                        js::assign(row, "al_id", Jv::Str(t))?;
                    }
                }
            }
        }
    }
    ret(Some(requests))
}

fn respond(r: &mut Run, m: &mut Members) -> R<Value> {
    let (data, key) = (js::arg(m, "data")?, js::arg(m, "key")?);
    let d = data.as_ref();
    let no = || ret(Some(Jv::Bool(false)));
    let (Ok(user), Ok(space), Ok(founder), Ok(action)) =
        (pjs::index(d, "user_id"), pjs::index(d, "space_id"), pjs::index(d, "gruender_id"), pjs::index(d, "action"))
    else {
        return no();
    };
    // 185e: the founder proves the answer; 2912w: a whitelist, names only sealed.
    let call = Call::new(route("join-respond"), &string_of(founder.as_ref()));
    let call = put(put(put(put(call, "user_id", user.as_ref()), "space_id", space.as_ref()), "gruender_id", founder.as_ref()), "action", action.as_ref());
    let Ok(p) = api::prepare(&keyed(call.clone(), key.as_ref()), r.at as i64) else { return no() };
    let canonical = p.canonical.clone().unwrap_or_default();
    let sig = got!(r.sign_who(&canonical, None), return no());
    // 1291: the answer's direction carries the bundle too, a refusal included.
    let Some(bundle) = asked(r, "ownBundle", vec![js::answer(founder.clone())]) else { return Ok(Value::Null) };
    let mut extra: Vec<(&str, Value)> = Vec::new();
    if bundle.truthy() {
        extra.push(("gruender_bundle", wire(&bundle)));
    }
    if action.as_ref().is_some_and(|a| a.is_str("approve")) {
        for k in ["space_name", "space_description", "gruender_name"] {
            extra.push((k, Value::String(String::new())));
        }
        let mut names = Jv::obj();
        for k in ["space_name", "space_description", "gruender_name"] {
            let Ok(v) = pjs::index(d, k) else { return no() };
            names.set(k, js::or(v.as_ref(), js::s("")));
        }
        let Some(sealed) = seal_for(r, user.as_ref(), &Jv::Obj(names).text()) else { return Ok(Value::Null) };
        if !sealed.is_empty() {
            extra.push(("sealed", Value::String(sealed)));
        }
    }
    let Some(req) = finished(r, &call, extra, key.as_ref(), &sig) else { return no() };
    let rp = got!(r.fetch(&req), return no());
    ret(Some(Jv::Bool(rp.ok())))
}

/// `fetchOwnJoinRequests`: `Some(None)` = not learned (S10), `None` = asked.
pub fn own_requests(r: &mut Run, user: Option<&Jv>, key: Option<&Jv>) -> R<Option<Option<(Vec<Jv>, Vec<Jv>)>>> {
    let call = Call::new(route("join-requests-mine"), &string_of(user)).path(&string_of(user));
    let rp = match r.signed(&keyed(call, key), None) {
        Got::Wait => return Ok(None),
        Got::Threw => return Ok(Some(None)),
        Got::Ok(rp) => rp,
    };
    if !rp.ok() {
        return Ok(Some(None));
    }
    let Some(data) = rp.json() else { return Ok(Some(None)) };
    let Some(ids) = js::arr(js::opt(Some(&data), "space_ids").as_ref()).cloned() else { return Ok(Some(None)) };
    let open: Vec<Jv> = ids.into_iter().filter(|id| matches!(id, Jv::Str(_))).collect();
    // Each waiting answer checked on its own; `gruender_bundle` is left to `learnPeerBundleOffer` (A22).
    let responses: Vec<Jv> = match js::opt(Some(&data), "responses") {
        Some(Jv::Arr(list)) => list
            .into_iter()
            .filter(|o| {
                let get = |k: &str| js::opt(Some(o), k);
                o.truthy()
                    && matches!(get("space_id"), Some(Jv::Str(s)) if !s.is_empty())
                    && get("action").is_some_and(|a| a.is_str("approve") || a.is_str("reject"))
                    && matches!(get("gruender_id"), Some(Jv::Str(_)))
                    && matches!(get("sealed"), None | Some(Jv::Str(_)))
            })
            .collect(),
        _ => vec![],
    };
    Ok(Some(Some((open, responses))))
}

fn own_answer(open: Vec<Jv>, responses: Vec<Jv>) -> Jv {
    let mut o = Jv::obj();
    o.set("openIds", Jv::Arr(open));
    o.set("responses", Jv::Arr(responses));
    Jv::Obj(o)
}

