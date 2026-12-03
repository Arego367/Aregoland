//! Two answers of card 5 that were still decided on the web (cover 4460,
//! piece 4460j; card 5 5.27, 1080b, 1083, 1190, 2944c #5/#6):
//!
//! * `declineWay` — „Absagen" in the conflict dialog
//!   (`calendar-conflict-actions.ts`): an appointment another device
//!   organises is answered `declined` under its bare id (the display's
//!   `invite-` prefix taken off once); my own appointment with invitees sends
//!   the decline to every invitee but me — none when I have no device id; any
//!   other appointment has no way. The adapter answers or sends.
//! * `proposalAnswer` — a guardian's answer to a child's proposal
//!   (`calendar-events-store.ts`' `applyReceivedProposalResponse`): the
//!   outbox entry of that proposal, else never filed; the answer only from
//!   the asked guardian proven on the line (`{need}` names the device for
//!   card 4's index; no line or no proof is „not yet"); a decline sets the
//!   status; a repeat of an approval brings nothing; the first approval of a
//!   proposal group files the guardian's appointment as his invitation
//!   (already accepted, once) — or, from a guardian before 2944 without an
//!   appointment id, an own copy with him as the accepted invitee; later
//!   approvals of the group file nothing but the status. The organiser is
//!   always the asked guardian from the own outbox, never the packet's id.
//!   The adapter writes: the status, the invitation and its RSVP, the copy
//!   (with its id and stamp).

use crate::js::JsObject;
use crate::jsv::jv::{Jv, U16};
use crate::viewmodel::Context;

use super::invitations;
use super::js::{def, get, gt, iterate, or_undef, same, string, truthy, R};

fn obj(members: Vec<(&str, Jv)>) -> Jv {
    let mut o = JsObject::new();
    for (k, v) in members {
        o.set(k, v);
    }
    Jv::Obj(o)
}

/// `s.replace(lit, "")`: the first place only.
fn replace_first(s: &[u16], lit: &str) -> U16 {
    let pat: Vec<u16> = lit.encode_utf16().collect();
    match s.windows(pat.len()).position(|w| w == pat.as_slice()) {
        Some(i) => [&s[..i], &s[i + pat.len()..]].concat(),
        None => s.to_vec(),
    }
}

/// `v.length` as the web read it on a truthy value.
fn length(v: &Jv) -> R<Option<Jv>> {
    Ok(match v {
        Jv::Arr(a) => Some(Jv::Num(a.len() as f64)),
        Jv::Str(s) => Some(Jv::Num(s.len() as f64)),
        _ => get(Some(v), "length")?.cloned(),
    })
}

/// `declineConflictEvent`'s decision: `{way: "answer", id}`,
/// `{way: "to-invitees", targets}` or `{way: "none"}`.
pub fn decline_way(ev: Option<&Jv>, me: Option<&Jv>) -> R<Jv> {
    let org = get(ev, "organizerDeviceId")?;
    if truthy(org) && !same(org, me) {
        let id = string(get(ev, "id")?, "replace")?;
        return Ok(obj(vec![("way", Jv::s("answer")), ("id", Jv::Str(replace_first(id, "invite-")))]));
    }
    if let Some(inv) = def(get(ev, "invitees")?).filter(|v| truthy(Some(v))) {
        if gt(length(inv)?.as_ref(), Some(&Jv::Num(0.0))) {
            let mut targets = Vec::new();
            for i in iterate(Some(inv))? {
                if truthy(me) {
                    let id = get(Some(&i), "deviceId")?;
                    if !same(id, me) {
                        targets.push(or_undef(id.cloned()));
                    }
                }
            }
            return Ok(obj(vec![("way", Jv::s("to-invitees")), ("targets", Jv::Arr(targets))]));
        }
    }
    Ok(obj(vec![("way", Jv::s("none"))]))
}

fn verdict(v: &str) -> Jv {
    obj(vec![("verdict", Jv::s(v))])
}

/// `res.parentName === undefined ? NO_NAME : wireName(res.parentName)`.
fn wire_name(v: Option<&Jv>) -> Jv {
    match def(v) {
        Some(Jv::Str(s)) => Jv::Str(s.clone()),
        _ => Jv::s(""),
    }
}

/// `applyReceivedProposalResponse`'s decision over the outbox
/// (`loadOutbox()`), the answer `res`, the line's device `peer` and — on the
/// second call — whether card 4 proves the asked guardian's device for it.
pub fn proposal_answer(cx: &Context, outbox: Option<&Jv>, res: Option<&Jv>, peer: Option<&Jv>, proven: Option<&Jv>) -> R<Jv> {
    let list = iterate(outbox)?;
    let pid = get(res, "proposalId")?;
    let mut entry = None;
    for o in &list {
        if same(get(Some(o), "proposalId")?, pid) {
            entry = Some(o);
            break;
        }
    }
    let Some(entry) = entry else { return Ok(verdict("never")) };
    if !truthy(peer) {
        return Ok(verdict("notYet"));
    }
    let parent = or_undef(get(Some(entry), "parentDeviceId")?.cloned());
    match def(proven) {
        None => return Ok(obj(vec![("need", Jv::Arr(vec![parent]))])),
        Some(p) if !truthy(Some(p)) => return Ok(verdict("notYet")),
        Some(_) => {}
    }
    if !truthy(get(res, "approved")?) {
        return Ok(obj(vec![("verdict", Jv::s("filed")), ("status", Jv::s("declined"))]));
    }
    if same(get(Some(entry), "status")?, Some(&Jv::s("approved"))) {
        return Ok(verdict("filed"));
    }
    let group = get(Some(entry), "proposalGroupId")?;
    let mut sibling = false;
    if truthy(group) {
        let own = get(Some(entry), "proposalId")?;
        for o in &list {
            let o = Some(o);
            if same(get(o, "proposalGroupId")?, group) && !same(get(o, "proposalId")?, own) && same(get(o, "status")?, Some(&Jv::s("approved"))) {
                sibling = true;
                break;
            }
        }
    }
    let mut out = vec![("verdict", Jv::s("filed")), ("status", Jv::s("approved"))];
    if sibling {
        return Ok(obj(out));
    }
    let f = |k: &str| -> R<Jv> { Ok(or_undef(get(Some(entry), k)?.cloned())) };
    let name = wire_name(get(res, "parentName")?);
    let event_id = get(res, "eventId")?;
    if truthy(event_id) {
        let mut known = false;
        for i in invitations::load(cx) {
            if same(get(Some(&i), "eventId")?, event_id) {
                known = true;
                break;
            }
        }
        if !known {
            let mut inv = vec![
                ("eventId", or_undef(event_id.cloned())),
                ("title", f("title")?),
                ("date", f("date")?),
                ("startTime", f("startTime")?),
                ("duration", f("duration")?),
            ];
            let custom = get(Some(entry), "customDurationMinutes")?;
            if truthy(custom) {
                inv.push(("customDurationMinutes", or_undef(custom.cloned())));
            }
            inv.push(("organizerDeviceId", parent));
            inv.push(("organizerName", name));
            inv.push(("note", f("note")?));
            out.push(("invitation", obj(inv)));
        }
    } else {
        let copy = obj(vec![
            ("title", f("title")?),
            ("date", f("date")?),
            ("startTime", f("startTime")?),
            ("duration", f("duration")?),
            ("customDurationMinutes", f("customDurationMinutes")?),
            ("reminder", Jv::s("none")),
            ("reminders", Jv::Arr(Vec::new())),
            ("color", Jv::s("pink")),
            ("note", f("note")?),
            ("organizerDeviceId", parent.clone()),
            ("invitees", Jv::Arr(vec![obj(vec![("deviceId", parent), ("displayName", name), ("status", Jv::s("accepted"))])])),
        ]);
        out.push(("copy", copy));
    }
    Ok(obj(out))
}
