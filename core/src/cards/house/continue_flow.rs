//! The rules `space-member-continue.ts` kept around the core's statement
//! (card 6 6.141 part 3; 3301, 3301cs, 3347, 3510bh; moved by 5202d).
//! [`super::member_continue`] holds the statement, its check, the re-key, the
//! pending list, the founder's apply and the seat's decisions; these are the
//! rules around them:
//!
//! * **An own soft block** (`continueOwnBlocked`): a block of this house that
//!   is active and runs out after now stops the member's continuation (the
//!   swap would leave the block behind).
//! * **One copy at a time, only from the old id** (`continueGuardKey`,
//!   `continuedGuardKey`): a statement counts only from its old id, its guard
//!   key is the applied mark; the founder's answer's key names the same four.
//! * **The server's same-person question** (`continueVerifyBody`,
//!   `continueVerifyAnswer`): the signed string
//!   `space-member-continue-verify|<me>|<house>|<old>|<new>|<at>|<timestamp>`,
//!   the statement without its Signal bundle; `ok` only on a 2xx with
//!   `ok: true`, `refused` only on the server's own no (`not_same_person`,
//!   `not_allowed`, `invalid_statement`, `statement_expired`), anything else
//!   unconfirmed — the member sends it again.
//! * **The answer to the member** (`continueReply`).
//! * **After a continuation** (`continueRightsToMove`): the room rights of the
//!   old id move to the new one.
//! * **The founder's own continuation and the seat move**
//!   (`founderServerAnswer`, `founderRosterTo`, `seatMovesOutcome`,
//!   `founderResignPlan`): the server's answer read — an unknown house is
//!   anchored first and asked once more (only the founder's own continuation
//!   may), no network is `unreachable`, any other no `refused`; the members
//!   told afterwards (everyone but the new founder); which houses' moves
//!   failed before a device leaves the account, and which only for want of a
//!   network; what the new founder signs anew (every member's role grant
//!   beyond guest and founder, the role matrix, the house's AL-ID grant when
//!   it has an AL-ID, the FSK grant, the room rights).
//!
//! The web keeps the identities, the soft-block list, the server calls, the
//! signatures, the hand-over, MLS, the bindings and the sends.

use super::js;
use super::member_continue::{is_kind, mark_of, resign_targets};
use super::roles::{tpl, Run, S};
use super::sync::members::{self, dot, opt, same, truthy};
use crate::cards::people::js as pjs;
use crate::jsv::jv::{u16s, Jv};
use crate::jsv::wire::Members;

pub const OPS: [&str; 11] = [
    "continueOwnBlocked", "continueGuardKey", "continuedGuardKey", "continueVerifyBody", "continueVerifyAnswer", "continueReply",
    "continueRightsToMove", "founderServerAnswer", "founderRosterTo", "seatMovesOutcome", "founderResignPlan",
];

/// The server's own no to the same-person question (3005x).
pub const VERIFY_REFUSALS: [&str; 4] = ["not_same_person", "not_allowed", "invalid_statement", "statement_expired"];

/// JavaScript's `a > b` on two JSON values: two strings by their units,
/// anything else as numbers (an object or a list by its string form).
fn greater(a: Option<&Jv>, b: Option<&Jv>) -> bool {
    let prim = |v: Option<&Jv>| -> Option<Jv> {
        match v {
            Some(Jv::Obj(_)) | Some(Jv::Arr(_)) => Some(Jv::Str(u16s(&pjs::key_of(v)))),
            other => other.cloned(),
        }
    };
    let (a, b) = (prim(a), prim(b));
    match (&a, &b) {
        (Some(Jv::Str(x)), Some(Jv::Str(y))) => x > y,
        _ => pjs::number(a.as_ref()) > pjs::number(b.as_ref()),
    }
}

/// `own.blocks.some((b) => b.scope_target === spaceId && b.status === 'active' && b.expires_at > now)`.
fn own_blocked(blocks: Option<&Jv>, space: Option<&Jv>, now: Option<&Jv>) -> S<bool> {
    for b in members::elements(blocks)? {
        if same(dot(Some(b), "scope_target")?.as_ref(), space)
            && dot(Some(b), "status")?.is_some_and(|s| s.is_str("active"))
            && greater(dot(Some(b), "expires_at")?.as_ref(), now)
        {
            return Ok(true);
        }
    }
    Ok(false)
}

/// The founder's guard: `null` when the statement is ignored as it came (no
/// statement, no sender, not from its old id), else `continue|<mark>`.
fn guard_key(msg: Option<&Jv>, sender: Option<&Jv>) -> S<Jv> {
    if !is_kind(msg, "space-member-continue") || !truthy(sender) || !same(opt(opt(msg, "old")?.as_ref(), "device_id")?.as_ref(), sender) {
        return Ok(Jv::Null);
    }
    let mut k = u16s("continue|");
    k.extend(mark_of(msg)?);
    Ok(Jv::Str(k))
}

/// The member's guard: `null` for no answer, else `continued|<house>|<old>|<new>|<at>`.
fn continued_key(msg: Option<&Jv>) -> S<Jv> {
    if !is_kind(msg, "space-member-continued") {
        return Ok(Jv::Null);
    }
    let mut k = u16s("continued");
    for f in ["space_id", "old_id", "new_id", "at"] {
        k.push(u16::from(b'|'));
        k.extend(tpl(dot(msg, f)?.as_ref()));
    }
    Ok(Jv::Str(k))
}

/// The same-person question: the string the founder signs and the statement it sends.
fn verify_body(me: Option<&Jv>, msg: Option<&Jv>, timestamp: Option<&Jv>) -> S<Jv> {
    let mut c = u16s("space-member-continue-verify");
    for part in [
        dot(me, "deviceId")?,
        dot(msg, "space_id")?,
        dot(dot(msg, "old")?.as_ref(), "device_id")?,
        dot(dot(msg, "next")?.as_ref(), "device_id")?,
        dot(msg, "at")?,
        timestamp.cloned(),
    ] {
        c.push(u16::from(b'|'));
        c.extend(tpl(part.as_ref()));
    }
    let statement = match msg {
        Some(m @ Jv::Obj(_)) => Jv::Obj(js::rest(m, &["next_bundle"])),
        _ => return Err(pjs::type_err().into()),
    };
    let mut o = Jv::obj();
    o.set("canonical", Jv::Str(c));
    o.set("statement", statement);
    Ok(Jv::Obj(o))
}

/// The server's answer read: `ok`, `refused` (its own no) or `unconfirmed`.
fn verify_answer(ok: bool, data: Option<&Jv>) -> S<Jv> {
    if ok && opt(data, "ok")?.is_some_and(|v| matches!(v, Jv::Bool(true))) {
        return Ok(js::s("ok"));
    }
    let refused = opt(data, "error")?.is_some_and(|e| VERIFY_REFUSALS.iter().any(|r| e.is_str(r)));
    Ok(js::s(if refused { "refused" } else { "unconfirmed" }))
}

/// The founder's answer to the member.
fn reply(msg: Option<&Jv>, status: Option<&Jv>, reason: Option<&Jv>) -> S<Jv> {
    let mut o = Jv::obj();
    o.set("kind", js::s("space-member-continued"));
    let mut put = |k: &str, v: Option<Jv>| {
        if let Some(v) = v {
            o.set(k, v);
        }
    };
    put("space_id", dot(msg, "space_id")?);
    put("old_id", dot(dot(msg, "old")?.as_ref(), "device_id")?);
    put("new_id", dot(dot(msg, "next")?.as_ref(), "device_id")?);
    put("at", dot(msg, "at")?);
    put("status", status.cloned());
    if truthy(reason) {
        put("reason", reason.cloned());
    }
    Ok(Jv::Obj(o))
}

/// The room rights of the old id (they move to the new one).
fn rights_to_move(rights: Option<&Jv>, old: Option<&Jv>) -> S<Jv> {
    let mut out = Vec::new();
    for r in members::elements(rights)? {
        if same(dot(Some(r), "memberDeviceId")?.as_ref(), old) {
            out.push(r.clone());
        }
    }
    Ok(Jv::Arr(out))
}

/// The server's answer to a founder change: `go`, `anchor` (an unknown house,
/// anchored first and asked once more — only where `canAnchor`),
/// `unreachable` (no network) or `refused`.
fn server_answer(answer: Option<&Jv>, can_anchor: bool) -> S<Jv> {
    if opt(answer, "ok")?.is_some_and(|v| v.truthy()) {
        return Ok(js::s("go"));
    }
    let error = opt(answer, "error")?;
    let is = |s: &str| error.as_ref().is_some_and(|e| e.is_str(s));
    Ok(js::s(if can_anchor && is("unknown_space") {
        "anchor"
    } else if is("network_error") {
        "unreachable"
    } else {
        "refused"
    }))
}

/// The members the new founder sends the house to: every one but himself.
fn roster_to(space: Option<&Jv>, me: Option<&Jv>) -> S<Jv> {
    let mut out = Vec::new();
    for m in members::iterate(&dot(space, "members")?.unwrap_or(Jv::Null))? {
        let id = dot(Some(&m), "deviceId")?;
        if !same(id.as_ref(), me) {
            out.push(id.unwrap_or(Jv::Null));
        }
    }
    Ok(Jv::Arr(out))
}

/// The seat moves before a device leaves: `results` `[{name, id, result}]`
/// in order; a house is named by its name, else its id.
fn moves_outcome(results: Option<&Jv>) -> S<Jv> {
    let (mut failed, mut unreachable) = (Vec::new(), Vec::new());
    for r in members::elements(results)? {
        let result = dot(Some(r), "result")?;
        if result.as_ref().is_some_and(|x| x.is_str("done")) {
            continue;
        }
        let name = dot(Some(r), "name")?;
        let label = if truthy(name.as_ref()) { name } else { dot(Some(r), "id")? }.unwrap_or(Jv::Null);
        failed.push(label.clone());
        if result.as_ref().is_some_and(|x| x.is_str("unreachable")) {
            unreachable.push(label);
        }
    }
    let mut o = Jv::obj();
    o.set("ok", Jv::Bool(failed.is_empty()));
    o.set("failed", Jv::Arr(failed));
    o.set("unreachable", Jv::Arr(unreachable));
    Ok(Jv::Obj(o))
}

/// What the new founder signs anew: the role grants, and the arguments of
/// the AL-ID grant (only with an AL-ID) and the FSK grant.
fn resign_plan(space: Option<&Jv>, me: Option<&Jv>) -> S<Jv> {
    let id = dot(space, "id")?;
    let grant = |extra: Option<(&str, Option<Jv>)>, prev: Option<Jv>| {
        let mut g = Jv::obj();
        if let Some(i) = id.clone() {
            g.set("spaceId", i);
        }
        if let Some((k, Some(v))) = extra {
            g.set(k, v);
        }
        if let Some(m) = me.cloned() {
            g.set("founderId", m);
        }
        if let Some(p) = prev {
            g.set("previousIssuedAt", p);
        }
        Jv::Obj(g)
    };
    let al = dot(space, "alId")?;
    let al_grant = if truthy(al.as_ref()) {
        let prev = opt(dot(space, "alIdGrant")?.as_ref(), "issued_at")?;
        grant(Some(("alId", al)), prev)
    } else {
        Jv::Null
    };
    let fsk_prev = opt(dot(space, "fskGrant")?.as_ref(), "issued_at")?;
    let fsk = grant(None, fsk_prev);
    let mut o = Jv::obj();
    o.set("targets", resign_targets(space, me)?);
    o.set("alIdGrant", al_grant);
    o.set("fskGrant", fsk);
    Ok(Jv::Obj(o))
}

pub(super) fn run(_r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    Ok(Some(match op {
        "continueOwnBlocked" => {
            let (b, s, now) = (a("blocks")?, a("spaceId")?, a("now")?);
            Jv::Bool(own_blocked(b.as_ref(), s.as_ref(), now.as_ref())?)
        }
        "continueGuardKey" => {
            let (msg, s) = (a("msg")?, a("senderDeviceId")?);
            guard_key(msg.as_ref(), s.as_ref())?
        }
        "continuedGuardKey" => continued_key(a("msg")?.as_ref())?,
        "continueVerifyBody" => {
            let (me, msg, t) = (a("me")?, a("msg")?, a("timestamp")?);
            verify_body(me.as_ref(), msg.as_ref(), t.as_ref())?
        }
        "continueVerifyAnswer" => {
            let (ok, data) = (a("ok")?, a("data")?);
            verify_answer(truthy(ok.as_ref()), data.as_ref())?
        }
        "continueReply" => {
            let (msg, st, why) = (a("msg")?, a("status")?, a("reason")?);
            reply(msg.as_ref(), st.as_ref(), why.as_ref())?
        }
        "continueRightsToMove" => {
            let (r, old) = (a("rights")?, a("oldId")?);
            rights_to_move(r.as_ref(), old.as_ref())?
        }
        "founderServerAnswer" => {
            let (ans, can) = (a("answer")?, a("canAnchor")?);
            server_answer(ans.as_ref(), truthy(can.as_ref()))?
        }
        "founderRosterTo" => {
            let (s, me) = (a("space")?, a("me")?);
            roster_to(s.as_ref(), me.as_ref())?
        }
        "seatMovesOutcome" => moves_outcome(a("results")?.as_ref())?,
        "founderResignPlan" => {
            let (s, me) = (a("space")?, a("me")?);
            resign_plan(s.as_ref(), me.as_ref())?
        }
        _ => return Err(super::unknown("roles", op).into()),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn greater_reads_as_javascript() {
        let s = |t: &str| Jv::Str(u16s(t));
        assert!(greater(Some(&s("2099-01-01")), Some(&s("2026-10-21"))));
        assert!(!greater(Some(&s("2026-10-21T12:00:00.000Z")), Some(&s("2026-10-21T12:00:00.000Z"))));
        assert!(!greater(Some(&Jv::Num(4.1e12)), Some(&s("2026-10-21T12:00:00.000Z"))));
        assert!(!greater(None, Some(&s("2026"))));
    }
}
