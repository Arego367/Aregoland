//! A circle group's end on this device (card 11; 6.141 part 4h, 4011h) — the
//! decisions of `group-membership-ended.ts` and `group-teardown.ts`.
//!
//! * Whose entry: mine exactly, or one of my own account's devices (asked as
//!   `proven` — the actor-proof rule, nothing a peer can set from outside).
//! * My membership has ended while the mark stands and none of the entries is
//!   mine; the mark settles (falls) once one is mine again.
//! * The teardown plans, as ordered steps the web carries out with the stores'
//!   own functions:
//!   - removing a group for me — the `left` announcement first and only while I
//!     am still a member (it takes its recipients from the list the next step
//!     clears, 1484; a member already taken out has nobody left to tell,
//!     0.1.78), then the master data, the guardian's yes (2950e), the content
//!     stores, the drafts, the pair-room queues (1875f);
//!   - the content alone (also after a circle's move);
//!   - a sibling device's deletion note (the master data are gone already):
//!     the yes without travelling, the content, the waiting circle events, the
//!     queues;
//!   - being taken out: the mark, my entry, the yes — as one step (2786e).
//!
//! The stores, the guard against the watch and the announcement itself stay
//! on the web.

use super::js;
use super::roles::{Run, S};
use super::sync::ask::arg_text;
use super::sync::members::{self, opt, truthy};
use crate::jsv::wire::Members;
use crate::jsv::jv::Jv;

pub const OPS: [&str; 4] = ["isMyGroupEntry", "groupMembershipEnded", "settleGroupMembershipEnded", "groupTeardownPlan"];

/// The content stores, in the order the web clears them (`purgeGroupContentLocal`).
const CONTENT: [&str; 19] = [
    "moments", "pinboard", "polls", "bringLists", "foodOffers", "timetable", "costs", "budget", "areaState", "settings", "attachments",
    "clearChat", "removeChat", "unmute", "callLog", "callsSeen", "inviteResult", "refusedMove", "refusedMoveByAnnounced",
];
/// The drafts of a group (`clearDraft`), by key prefix.
const DRAFTS: [&str; 5] = ["chat:", "chat-editing:", "kreis-pinboard:", "kreis-pinboard-link:", "kreis-moment:"];
/// The pair-room queues (`forgetGroupQueuesLocal`).
const QUEUES: [&str; 2] = ["pendingLocal", "momentPendingLocal"];

/// `isMyGroupEntry(entryDeviceId, myDeviceId)`.
fn mine(r: &mut Run, entry: Option<&Jv>, me: Option<&Jv>) -> bool {
    if !truthy(entry) || !truthy(me) {
        return false;
    }
    if entry.unwrap().strict_eq(me.unwrap()) {
        return true;
    }
    r.check("proven", vec![arg_text(entry), arg_text(me)])
}

/// Is one of the members mine?
fn listed(r: &mut Run, list: Option<&Jv>, me: Option<&Jv>) -> S<bool> {
    let mut any = false;
    for m in members::or_empty(list)? {
        if mine(r, opt(Some(&m), "deviceId")?.as_ref(), me) {
            any = true;
            break;
        }
    }
    Ok(any)
}

/// The mark stands and me is known: the common start of both questions.
fn marked(group: Option<&Jv>, me: Option<&Jv>, meta: Option<&Jv>) -> S<bool> {
    Ok(truthy(group) && truthy(me) && truthy(opt(meta, "membershipEndedAt")?.as_ref()))
}

/// `groupTeardownPlan({groupId, way, ended})`: the ordered steps.
fn plan(group: Option<&Jv>, way: Option<&Jv>, ended: bool) -> Jv {
    let way = way.and_then(Jv::as_str).map(crate::jsv::jv::lossy);
    // Being taken out names no id check (`endMyGroupMembership` has none).
    if way.as_deref() == Some("end") {
        return Jv::Arr(["noteEnded", "removeEntry", "clearAdmission"].iter().map(|s| js::s(s)).collect());
    }
    let Some(id) = group.filter(|g| g.truthy()) else { return Jv::Arr(Vec::new()) };
    let id = crate::cards::people::js::key_of(Some(id));
    let mut steps: Vec<String> = Vec::new();
    let content = |steps: &mut Vec<String>| {
        steps.extend(CONTENT.iter().map(|s| (*s).to_string()));
        steps.extend(DRAFTS.iter().map(|p| format!("draft:{p}{id}")));
    };
    match way.as_deref() {
        Some("remove") => {
            if !ended {
                steps.push("announce".into());
            }
            steps.push("leaveGroup".into());
            steps.push("clearAdmission".into());
            content(&mut steps);
            steps.extend(QUEUES.iter().map(|s| (*s).to_string()));
        }
        Some("content") => content(&mut steps),
        Some("sister") => {
            steps.push("clearAdmissionHere".into());
            content(&mut steps);
            steps.push("eventPending".into());
            steps.extend(QUEUES.iter().map(|s| (*s).to_string()));
        }
        _ => {}
    }
    Jv::Arr(steps.into_iter().map(|s| js::s(&s)).collect())
}

pub(super) fn run(r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    Ok(Some(match op {
        "isMyGroupEntry" => {
            let (e, me) = (a("entryDeviceId")?, a("myDeviceId")?);
            Jv::Bool(mine(r, e.as_ref(), me.as_ref()))
        }
        "groupMembershipEnded" => {
            let (g, me, meta, list) = (a("groupId")?, a("myDeviceId")?, a("meta")?, a("members")?);
            Jv::Bool(marked(g.as_ref(), me.as_ref(), meta.as_ref())? && !listed(r, list.as_ref(), me.as_ref())?)
        }
        "settleGroupMembershipEnded" => {
            let (g, me, meta, list) = (a("groupId")?, a("myDeviceId")?, a("meta")?, a("members")?);
            Jv::Bool(marked(g.as_ref(), me.as_ref(), meta.as_ref())? && listed(r, list.as_ref(), me.as_ref())?)
        }
        "groupTeardownPlan" => {
            let (g, way, ended) = (a("groupId")?, a("way")?, a("ended")?);
            plan(g.as_ref(), way.as_ref(), truthy(ended.as_ref()))
        }
        _ => return Err(super::unknown("roles", op).into()),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_member_announces_one_taken_out_does_not() {
        let g = Jv::Str(crate::jsv::jv::u16s("g"));
        let way = Jv::Str(crate::jsv::jv::u16s("remove"));
        let first = |ended| match plan(Some(&g), Some(&way), ended) {
            Jv::Arr(a) => a.first().and_then(|s| s.as_str().map(crate::jsv::jv::lossy)),
            _ => None,
        };
        assert_eq!(first(false).as_deref(), Some("announce"));
        assert_eq!(first(true).as_deref(), Some("leaveGroup"));
    }
}
