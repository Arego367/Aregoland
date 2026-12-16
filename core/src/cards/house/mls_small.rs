//! The small group-key rules (5986h, card 0 §0.134.8): what
//! `mls/commit-broadcast.ts`, `mls/group-manager.ts` and `mls/mode.ts` still
//! decided themselves, asked through `mls/small-rules.ts` and `mls/mode.ts`.
//!
//! * **The broadcast's answer** (`mlsPublishAnswerMs`, `mlsPublishAnswer`, 2298):
//!   a sent frame waits [`PUBLISH_ANSWER_MS`] for the server; on that line a
//!   refused join for a full room ends it (`full`), the server's answer to
//!   exactly this frame takes it (`accepted`) or refuses it (`refused`),
//!   anything else is no answer (`none`).
//! * **A remove commit's ids** (`mlsRemoveIds`): each once, none empty, in
//!   their order.
//! * **The wire forms** (`mlsWireWanted`): a key package for the founding, a
//!   join's own package and an add; a Welcome for a join; a private or public
//!   message for a commit; a GroupInfo for a resync; a private message for an
//!   application message.
//! * **What a processed message leads to** (`mlsCommitNext` 596c,
//!   `mlsApplicationNext`, `mlsResyncNext` 596d).
//! * **A switch due** (`encryptionSwitchPending`): what the house wants is
//!   not what it runs.

use super::js;
use super::roles::S;
use crate::cards::people::js as pjs;
use crate::jsv::jv::{type_error, Jv};
use crate::jsv::wire::Members;

pub const OPS: [&str; 8] = [
    "mlsPublishAnswerMs",
    "mlsPublishAnswer",
    "mlsRemoveIds",
    "mlsWireWanted",
    "mlsCommitNext",
    "mlsApplicationNext",
    "mlsResyncNext",
    "encryptionSwitchPending",
];

/// How long a sent broadcast waits for the server's answer (2298, S10).
pub const PUBLISH_ANSWER_MS: f64 = 10_000.0;

fn member<'a>(v: &'a Option<Jv>, k: &str) -> Option<&'a Jv> {
    v.as_ref().and_then(|v| v.get(k))
}

/// `mlsPublishAnswer(data, ack)`.
pub fn publish_answer(data: &Option<Jv>, ack: &Option<Jv>) -> &'static str {
    let ty = member(data, "type");
    if pjs::is_text(ty, "join_rejected") && pjs::is_text(member(data, "reason"), "full") {
        return "full";
    }
    let ours = pjs::same(member(data, "ack"), ack.as_ref());
    if ours && pjs::is_text(ty, "relay_accepted") {
        return "accepted";
    }
    if ours && pjs::is_text(ty, "relay_refused") {
        return "refused";
    }
    "none"
}

/// `mlsRemoveIds(ids)`: `[...new Set(ids.filter(Boolean))]`.
pub fn remove_ids(ids: &Option<Jv>) -> S<Jv> {
    let list = match ids {
        Some(Jv::Arr(a)) => a,
        _ => return Err(type_error("ids.filter is not a function").into()),
    };
    let mut out: Vec<Jv> = Vec::new();
    for id in list.iter().filter(|v| v.truthy()) {
        if !out.iter().any(|o| o.strict_eq(id)) {
            out.push(id.clone());
        }
    }
    Ok(Jv::Arr(out))
}

/// `mlsWireWanted(at, kind)`.
pub fn wire_wanted(at: &Option<Jv>, kind: &Option<Jv>) -> bool {
    let at = at.as_ref();
    let is = |s: &str| pjs::is_text(kind.as_ref(), s);
    if pjs::is_text(at, "found") || pjs::is_text(at, "joinOwn") || pjs::is_text(at, "add") {
        is("keyPackage")
    } else if pjs::is_text(at, "joinWelcome") {
        is("welcome")
    } else if pjs::is_text(at, "commit") {
        is("private") || is("public")
    } else if pjs::is_text(at, "groupInfo") {
        is("groupInfo")
    } else if pjs::is_text(at, "application") {
        is("private")
    } else {
        false
    }
}

/// `mlsCommitNext(res)`.
pub fn commit_next(res: &Option<Jv>) -> &'static str {
    let kind = member(res, "kind");
    if pjs::is_text(kind, "application") {
        return "none";
    }
    if pjs::is_text(kind, "commit") && !pjs::truthy(member(res, "stillMember")) {
        return "selfRemoved";
    }
    if !pjs::truthy(member(res, "after")) {
        return "none";
    }
    "keep"
}

/// `mlsApplicationNext(res)`.
pub fn application_next(res: &Option<Jv>) -> &'static str {
    if !pjs::truthy(member(res, "after")) {
        return "none";
    }
    if !pjs::is_text(member(res, "kind"), "application") {
        return "persist";
    }
    "give"
}

/// `mlsResyncNext(kind)`.
pub fn resync_next(kind: &Option<Jv>) -> &'static str {
    if pjs::is_text(kind.as_ref(), "selfRemoved") {
        "selfRemoved"
    } else if pjs::is_text(kind.as_ref(), "notAhead") {
        "none"
    } else {
        "keep"
    }
}

pub(super) fn run(op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    Ok(match op {
        "mlsPublishAnswerMs" => Some(Jv::Num(PUBLISH_ANSWER_MS)),
        "mlsPublishAnswer" => {
            let (data, ack) = (a("data")?, a("ack")?);
            Some(Jv::s(publish_answer(&data, &ack)))
        }
        "mlsRemoveIds" => Some(remove_ids(&a("ids")?)?),
        "mlsWireWanted" => {
            let (at, kind) = (a("at")?, a("kind")?);
            Some(Jv::Bool(wire_wanted(&at, &kind)))
        }
        "mlsCommitNext" => Some(Jv::s(commit_next(&a("res")?))),
        "mlsApplicationNext" => Some(Jv::s(application_next(&a("res")?))),
        "mlsResyncNext" => Some(Jv::s(resync_next(&a("kind")?))),
        "encryptionSwitchPending" => {
            let (space, t) = (a("space")?, a("threshold")?);
            let desired = super::mls_group::desired(space.as_ref(), t.as_ref())?;
            Some(Jv::Bool(desired != super::mls_group::active(space.as_ref())?))
        }
        _ => return Err(super::unknown("roles", op).into()),
    })
}
