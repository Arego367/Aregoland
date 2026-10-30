//! The house ban on the server (`space-bans.ts`, 1208; since 3299 a ban on
//! the PERSON — the server keeps the account anchor behind the one profile
//! the house names, cards 6.63/6.65/6.71): the signed string of a ban
//! (`spaceBanSetCanonical`, v3 word for word as `server.js` POST
//! /space-ban), setting it (`setSpaceBan`), the house's live bans for the
//! founder (`listSpaceBansForSpace`) and the own ones (`listSpaceBansForUser`,
//! card 2.4.32), lifting one (`revokeSpaceBan`) and the notice a banned person
//! reads out of an invite, a join request or a directory row
//! (`spaceBanNoticeFrom`). No reason, ever; the words of the notice and the
//! day in the app language stay on the web (`spaceBanNoticeText`).
//!
//! Every call proves its caller (246b): the ban calls are signed with the
//! caller's identity key, the server checks the signature and that the caller
//! is the founder (1286 — else 403 `not_space_founder`). A list that could not
//! be read is `null`, never `[]` (2945).

use serde_json::Value;

use super::directory::keyed;
use super::{got, ret, route, string_of, wire, Got, Reply, Run};
use crate::cards::house::js::{self, R};
use crate::cards::people::js::{self as pjs};
use crate::jsv::jv::{u16s, Jv, U16};
use crate::jsv::text::trim;
use crate::jsv::wire::Members;
use crate::transport::api::Call;

pub const OPS: [&str; 6] = ["spaceBanSetCanonical", "setSpaceBan", "listSpaceBansForSpace", "listSpaceBansForUser", "revokeSpaceBan", "spaceBanNoticeFrom"];

pub fn run(r: &mut Run, op: &str, m: &mut Members) -> R<Value> {
    let (caller, key) = (js::arg(m, "callerId")?, js::arg(m, "key")?);
    match op {
        "spaceBanSetCanonical" => {
            let (input, at) = (js::arg(m, "input")?, js::arg(m, "timestamp")?);
            // `null` = encodeURIComponent threw (a lone surrogate): the adapter throws URIError.
            ret(Some(canonical(caller.as_ref(), input.as_ref(), at.as_ref())?.map_or(Jv::Null, Jv::Str)))
        }
        "setSpaceBan" => {
            let input = js::arg(m, "input")?;
            set(r, caller.as_ref(), input.as_ref(), key.as_ref())
        }
        "listSpaceBansForSpace" | "listSpaceBansForUser" => {
            let (name, q, id) = if op == "listSpaceBansForSpace" { ("space-bans-list", "space_id", "spaceId") } else { ("space-bans-for-user", "device_id", "deviceId") };
            let id = js::arg(m, id)?;
            let mut call = Call::new(route(name), &string_of(caller.as_ref())).query(q, &string_of(id.as_ref()));
            if op == "listSpaceBansForSpace" {
                // `opts = {}`; `null.includeRevoked` throws before anything is sent.
                let opts = js::arg(m, "opts")?;
                if opts.is_some() && pjs::truthy(pjs::index(opts.as_ref(), "includeRevoked")?.as_ref()) {
                    call = call.query("include_revoked", "1");
                }
            }
            let rp = got!(r.signed(&keyed(call, key.as_ref()), None), return ret(Some(Jv::Null)));
            ret(Some(listed(&rp)))
        }
        "revokeSpaceBan" => {
            let (id, by) = (js::arg(m, "id")?, js::arg(m, "revokedBy")?);
            let mut call = Call::new(route("space-ban-revoke"), &string_of(caller.as_ref())).path(&string_of(id.as_ref()));
            if let Some(b) = by.as_ref() {
                call = call.field("revoked_by", wire(b));
            }
            let mut o = Jv::obj();
            match got!(r.signed(&keyed(call, key.as_ref()), None), {
                o.set("ok", Jv::Bool(false));
                o.set("error", js::s("failed"));
                return ret(Some(Jv::Obj(o)));
            }) {
                rp if rp.ok() => o.set("ok", Jv::Bool(true)),
                rp => {
                    o.set("ok", Jv::Bool(false));
                    o.set("error", js::s(failure(&rp)));
                }
            }
            ret(Some(Jv::Obj(o)))
        }
        "spaceBanNoticeFrom" => {
            let data = js::arg(m, "data")?;
            notice(r, data.as_ref())
        }
        _ => Err(crate::cards::house::unknown("server", op)),
    }
}

/// `encodeURIComponent(v)`: `None` where it throws (a lone surrogate).
pub fn encode_uri_component(s: &[u16]) -> Option<U16> {
    let mut out = String::with_capacity(s.len());
    for c in char::decode_utf16(s.iter().copied()) {
        let c = c.ok()?;
        if c.is_ascii_alphanumeric() || "-_.!~*'()".contains(c) {
            out.push(c);
        } else {
            let mut buf = [0u8; 4];
            for b in c.encode_utf8(&mut buf).bytes() {
                out.push_str(&format!("%{b:02X}"));
            }
        }
    }
    Some(u16s(&out))
}

/// `spaceBanSetCanonical(callerId, input, timestamp)`: the end as sent (''
/// = open-ended), the contact URI-encoded; `null` input throws.
pub fn canonical(caller: Option<&Jv>, input: Option<&Jv>, at: Option<&Jv>) -> R<Option<U16>> {
    let f = |k: &str| pjs::index(input, k);
    let (space, device, until, contact) = (f("space_id")?, f("device_id")?, f("until")?, f("objection_contact")?);
    let until = match until {
        None | Some(Jv::Null) => Vec::new(),
        u => js::string_of(u.as_ref()),
    };
    let Some(contact) = encode_uri_component(&js::string_of(contact.as_ref())) else { return Ok(None) };
    let mut out = u16s("space-ban-set:v3|");
    for (i, part) in [js::string_of(caller), js::string_of(space.as_ref()), js::string_of(device.as_ref()), until, contact, js::string_of(at)].into_iter().enumerate() {
        if i > 0 {
            out.push(u16::from(b'|'));
        }
        out.extend(part);
    }
    Ok(Some(out))
}

/// `failureOf(res)`: only a 403 `not_space_founder` and a 409
/// `target_no_anchor` are named; everything else failed.
fn failure(rp: &Reply) -> &'static str {
    if rp.status != 403.0 && rp.status != 409.0 {
        return "failed";
    }
    let error = rp.json().and_then(|d| js::opt(Some(&d), "error"));
    match (rp.status as i64, error) {
        (403, Some(e)) if e.is_str("not_space_founder") => "not_space_founder",
        (409, Some(e)) if e.is_str("target_no_anchor") => "target_no_anchor",
        _ => "failed",
    }
}

/// `Array.isArray(data?.bans) ? data.bans : null` of an answer that was ok.
fn listed(rp: &Reply) -> Jv {
    if !rp.ok() {
        return Jv::Null;
    }
    match rp.json().and_then(|d| js::opt(Some(&d), "bans")) {
        Some(b @ Jv::Arr(_)) => b,
        _ => Jv::Null,
    }
}

/// `setSpaceBan(input, auth)`: `{ban}` or `{error}`; whatever throws on the
/// way (a broken input, the signature, the line, the answer) failed.
fn set(r: &mut Run, caller: Option<&Jv>, input: Option<&Jv>, key: Option<&Jv>) -> R<Value> {
    let failed = |e: &str| {
        let mut o = Jv::obj();
        o.set("error", js::s(e));
        ret(Some(Jv::Obj(o)))
    };
    let canon = match canonical(caller, input, Some(&Jv::Num(r.now()))) {
        Ok(Some(c)) => c,
        _ => return failed("failed"),
    };
    let f = |k: &str| pjs::index(input, k).ok().flatten();
    let mut call = Call::new(route("space-ban-set"), &string_of(caller));
    for k in ["space_id", "device_id"] {
        if let Some(v) = f(k) {
            call = call.field(k, wire(&v));
        }
    }
    let until = match f("until") {
        None | Some(Jv::Null) => js::s(""),
        Some(u) => u,
    };
    call = call.field("until", wire(&until));
    for k in ["objection_contact", "set_by"] {
        if let Some(v) = f(k) {
            call = call.field(k, wire(&v));
        }
    }
    let rp = got!(r.signed_as(&keyed(call, key), &canon), return failed("failed"));
    if !rp.ok() {
        return failed(failure(&rp));
    }
    // `data.ban ? {ban} : failed`; not JSON or `null` throws, caught: failed.
    match rp.json() {
        Some(d @ Jv::Obj(_)) => match d.get("ban") {
            Some(b) if b.truthy() => {
                let mut o = Jv::obj();
                o.set("ban", b.clone());
                ret(Some(Jv::Obj(o)))
            }
            _ => failed("failed"),
        },
        Some(Jv::Null) | None => failed("failed"),
        Some(_) => failed("failed"),
    }
}

/// `spaceBanNoticeFrom(data)`: the end only when `Date.parse` reads it, the
/// contact trimmed and only when something is left; `Some(None)` = no ban
/// notice, `None` = asked. The join request reads its refusal with it too
/// (`joins.rs`, 4009b).
pub fn notice_of(r: &mut Run, data: Option<&Jv>) -> Option<Option<Jv>> {
    let Some(d) = data.filter(|d| d.truthy() && matches!(d, Jv::Obj(_) | Jv::Arr(_))) else { return Some(None) };
    let g = |k: &str| d.get(k).cloned();
    if let Some(e) = g("error") {
        if !e.is_str("space_banned") {
            return Some(None);
        }
    }
    let until = match g("banned_until") {
        Some(Jv::Str(s)) => match r.ask.date_parse(&s) {
            Some(ms) if ms.is_finite() => Jv::Str(s),
            _ => Jv::Null,
        },
        _ => Jv::Null,
    };
    let contact = match g("objection_contact") {
        Some(Jv::Str(s)) if !trim(&s).is_empty() => Jv::Str(trim(&s).to_vec()),
        _ => Jv::Null,
    };
    if r.ask.needs() {
        return None;
    }
    let mut o = Jv::obj();
    o.set("bannedUntil", until);
    o.set("objectionContact", contact);
    Some(Some(Jv::Obj(o)))
}

fn notice(r: &mut Run, data: Option<&Jv>) -> R<Value> {
    match notice_of(r, data) {
        None => Ok(Value::Null),
        Some(n) => ret(Some(n.unwrap_or(Jv::Null))),
    }
}

impl Run<'_> {
    /// A signed call whose string the web code built itself (it must stay
    /// word for word as the server reads it): signed, then sent.
    pub fn signed_as(&mut self, call: &Call, canonical: &[u16]) -> Got<Reply> {
        let Ok(p) = crate::transport::api::prepare(call, self.at as i64) else { return Got::Threw };
        let sig = match self.sign_who(&crate::jsv::jv::lossy(canonical), None) {
            Got::Ok(s) => s,
            Got::Wait => return Got::Wait,
            Got::Threw => return Got::Threw,
        };
        let req = p.finish(Some(&sig), None);
        self.fetch(&req)
    }
}
