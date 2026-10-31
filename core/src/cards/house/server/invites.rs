//! A house's invite codes on the server (`spaces-api.ts`, card 6 part 2d-2b,
//! 4009r; 1137, 366u, 2957ac, 3359): what a code seals for its holder, the
//! redeemer learning the inviter's key, the code registered with the one
//! signature its collision loop shares, the code looked up with this run's
//! session token (2945t), the signed string of a new code, the code
//! withdrawn, the heartbeat that keeps the own codes alive, and the house's
//! current join requirement set on every open code (4007ag: the founder's
//! later choice holds for codes made before it).
//!
//! The code's seal itself (`enc:sc1:`, the key derived from the code) stays
//! on the web, as does learning a key (`learnKey`, asked one at a time).

use serde_json::Value;

use super::{got, ret, route, string_of, Run};
use crate::cards::house::js::{self, R};
use crate::cards::people::js::{self as pjs};
use crate::jsv::jv::{u16s, Jv};
use crate::jsv::wire::Members;
use crate::transport::api::{self, Call};

pub const OPS: [&str; 8] = [
    "inviteSealedContent",
    "learnFounderKeyFromInvite",
    "postInviteCode",
    "fetchInviteByCode",
    "inviteCreateCanonical",
    "revokeInviteCode",
    "sendInviteHeartbeat",
    "setInviteJoinIdentity",
];

pub fn run(r: &mut Run, op: &str, m: &mut Members) -> R<Value> {
    match op {
        "inviteSealedContent" => {
            let (name, founder, key) = (js::arg(m, "spaceName")?, js::arg(m, "founderName")?, js::arg(m, "founderKey")?);
            // `JSON.stringify({spaceName, founderName, ...(founderKey ? {founderKey} : {})})`.
            let mut o = Jv::obj();
            if let Some(v) = name {
                o.set("spaceName", v);
            }
            if let Some(v) = founder {
                o.set("founderName", v);
            }
            if let Some(k) = key.filter(Jv::truthy) {
                o.set("founderKey", k);
            }
            ret(Some(Jv::Str(u16s(&Jv::Obj(o).text()))))
        }
        "learnFounderKeyFromInvite" => {
            let (id, key) = (js::arg(m, "founderId")?, js::arg(m, "founderKey")?);
            // 2957ac: only a key for the founder id the request will go to, and only an object.
            let id_ok = matches!(&id, Some(Jv::Str(s)) if !s.is_empty());
            let key_ok = matches!(&key, Some(Jv::Obj(_)));
            if !id_ok || !key_ok {
                return ret(Some(Jv::Bool(false)));
            }
            let Some(learned) = r.web("learnKey", vec![js::answer(id), js::answer(key)]) else { return Ok(Value::Null) };
            ret(Some(Jv::Bool(matches!(learned, Value::Bool(true)))))
        }
        "postInviteCode" => post(r, m),
        "fetchInviteByCode" => {
            let code = js::arg(m, "code")?;
            let Ok(p) = api::prepare(&Call::new(route("invite-lookup"), "").path(&string_of(code.as_ref())), r.at as i64) else { return lookup_answer(0.0, Jv::Null) };
            let req = p.finish(None, r.token.as_deref());
            let rp = got!(r.fetch(&req), return lookup_answer(0.0, Jv::Null));
            // `res.json().catch(() => null)`.
            lookup_answer(rp.status, rp.json().unwrap_or(Jv::Null))
        }
        "inviteCreateCanonical" => {
            let (space, founder, at) = (js::arg(m, "spaceId")?, js::arg(m, "founderId")?, js::arg(m, "timestamp")?);
            let mut t = u16s("invite-create|");
            for (i, v) in [space, founder, at].iter().enumerate() {
                if i > 0 {
                    t.push(u16::from(b'|'));
                }
                t.extend(js::string_of(v.as_ref()));
            }
            ret(Some(Jv::Str(t)))
        }
        "revokeInviteCode" => {
            let (code, founder, key) = (js::arg(m, "code")?, js::arg(m, "founderId")?, js::arg(m, "key")?);
            // The code as the caller gave it, word for word (the route's own string upper-cases it).
            let canon = [u16s("invite-delete|"), js::string_of(code.as_ref()), u16s("|"), js::string_of(founder.as_ref()), u16s("|"), js::string_of(Some(&Jv::Num(r.at)))].concat();
            let call = Call::new(route("invite-delete"), &string_of(founder.as_ref())).path(&string_of(code.as_ref()));
            let call = match &founder {
                Some(f) => call.field("founderId", super::wire(f)),
                None => call,
            };
            let rp = got!(r.signed_as(&super::directory::keyed(call, key.as_ref()), &canon), return ret(Some(Jv::Bool(false))));
            ret(Some(Jv::Bool(rp.ok())))
        }
        "sendInviteHeartbeat" => {
            let (founder, key) = (js::arg(m, "founderId")?, js::arg(m, "key")?);
            let call = Call::new(route("invite-heartbeat"), &string_of(founder.as_ref()));
            let call = match &founder {
                Some(f) => call.field("founderId", super::wire(f)),
                None => call,
            };
            let failed = || ret(Some(js::s("failed")));
            let rp = got!(r.signed(&super::directory::keyed(call, key.as_ref()), None), return failed());
            if rp.ok() {
                return ret(Some(js::s("ok")));
            }
            // 3359: below the level that makes codes is an answer, not a failure.
            if rp.status == 403.0 && js::opt(rp.json().as_ref(), "error").is_some_and(|e| e.is_str("fsk_zu_niedrig")) {
                return ret(Some(js::s("below-level")));
            }
            failed()
        }
        "setInviteJoinIdentity" => {
            let (space, join, founder, key) = (js::arg(m, "spaceId")?, js::arg(m, "joinIdentity")?, js::arg(m, "founderId")?, js::arg(m, "key")?);
            // Only the three forms the server keeps; anything else is not sent.
            if !matches!(&join, Some(Jv::Str(_)) if ["none", "displayName", "fullName"].iter().any(|k| join.as_ref().is_some_and(|j| j.is_str(k)))) {
                return ret(Some(Jv::Bool(false)));
            }
            let mut call = Call::new(route("invite-join-identity"), &string_of(founder.as_ref()));
            for (name, v) in [("spaceId", &space), ("joinIdentity", &join), ("founderId", &founder)] {
                if let Some(v) = v {
                    call = call.field(name, super::wire(v));
                }
            }
            let rp = got!(r.signed(&super::directory::keyed(call, key.as_ref()), None), return ret(Some(Jv::Bool(false))));
            ret(Some(Jv::Bool(rp.ok())))
        }
        _ => Err(super::super::unknown("server", op)),
    }
}

/// `{status, json}` of a lookup.
fn lookup_answer(status: f64, json: Jv) -> R<Value> {
    let mut o = Jv::obj();
    o.set("status", Jv::Num(status));
    o.set("json", json);
    ret(Some(Jv::Obj(o)))
}

/// `{ok: false, status}` (and the server's reason when it is text).
fn refused(status: f64, error: Option<Jv>) -> Jv {
    let mut o = Jv::obj();
    o.set("ok", Jv::Bool(false));
    o.set("status", Jv::Num(status));
    if let Some(e @ Jv::Str(_)) = error {
        o.set("error", e);
    }
    Jv::Obj(o)
}

/// `postInviteCode(data, auth, signed)`: the signature is the loop's, made once
/// before it (1137) — the code is not in the signed string.
fn post(r: &mut Run, m: &mut Members) -> R<Value> {
    let (data, key, signed) = (js::arg(m, "data")?, js::arg(m, "key")?, js::arg(m, "signed")?);
    post_with(r, data, key, signed)
}

/// `postInviteCode(data, auth, signed)` on values — also each try of `issueHouseInvite`'s loop (4009v).
pub fn post_with(r: &mut Run, data: Option<Jv>, key: Option<Jv>, signed: Option<Jv>) -> R<Value> {
    let offline = || ret(Some(refused(0.0, None)));
    let Ok(sig) = pjs::index(signed.as_ref(), "signature") else { return offline() };
    let Ok(stamp) = pjs::index(signed.as_ref(), "timestamp") else { return offline() };
    let founder = js::opt(data.as_ref(), "founderId");
    let mut call = Call::new(route("invite-create"), &string_of(founder.as_ref()));
    // `{...data, spaceName: '', founderName: '', signature, timestamp, founder_public_key_jwk}` —
    // 366u: the clear names travel empty, the server sees only `sealed`.
    for (k, v) in data.as_ref().map(Jv::spread).unwrap_or_else(Jv::obj).iter() {
        if k != "spaceName" && k != "founderName" {
            call = call.field(k, super::wire(v));
        }
    }
    call = call.field("spaceName", Value::String(String::new())).field("founderName", Value::String(String::new()));
    let at = match &stamp {
        Some(Jv::Num(n)) => *n as i64,
        _ => return offline(),
    };
    let Ok(p) = api::prepare(&super::directory::keyed(call, key.as_ref()), at) else { return offline() };
    let req = p.finish(Some(&string_of(sig.as_ref())), None);
    let rp = got!(r.fetch(&req), return offline());
    if !rp.ok() {
        // 1133i: the reason must reach the caller — `qr_only` is an instruction, not a failure.
        let error = rp.json().and_then(|b| js::opt(Some(&b), "error"));
        return ret(Some(refused(rp.status, error)));
    }
    // An ok answer that is no JSON throws in the web, caught: no answer.
    let Some(json) = rp.json() else { return offline() };
    let mut o = Jv::obj();
    o.set("ok", Jv::Bool(true));
    o.set("status", Jv::Num(rp.status));
    if let Some(c @ Jv::Str(_)) = js::opt(Some(&json), "code") {
        o.set("code", c);
    }
    ret(Some(Jv::Obj(o)))
}
