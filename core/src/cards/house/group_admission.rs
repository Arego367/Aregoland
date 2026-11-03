//! A child's admission to a circle group by its guardian
//! (`group-guardian-admission.ts`, 1730/1950/2950; 4010x, card 6 6.141 part
//! 3m, for card 11): who decides a group join, the guardian's yes per group,
//! the invitations held for that yes, the groups a child wants to found, the
//! roster digests a yes is signed over and the sentences the screen shows.
//!
//! WHO DECIDES: a child under the lock — its guardian, and only when the
//! server confirmed him (a missing confirmation is no confirmation, S10); an
//! unverified account — nobody; everyone else — the person.
//!
//! THE YES (`aregoland_group_guardian_admitted`) is a list of `{id,
//! updatedAt}` — the old form (a bare id) and junk read as what they are; it
//! travels to the account's other devices (the sync engine is the web's: a
//! stored yes is handed back to it). A yes is never a second time stored.
//!
//! THE HELD INVITATIONS (`aregoland_group_invitations_held`, 50, the oldest
//! go first), the DISMISSED ones and the HELD CREATIONS keep their records;
//! only an entry with an id and a member list is one. The done marks, the
//! refused moves, the events and the sync stay on the web.

use super::js;
use super::roles::{tpl, Run, S};
use super::sync::members::{same, truthy};
use crate::cards::people::js as pjs;
use crate::doors::LocalKey;
use crate::jsv::jv::Jv;
use crate::jsv::wire::Members;

pub const OPS: [&str; 22] = [
    "readAdmitted", "admissionFrom", "isGroupAdmittedByGuardian", "markGroupAdmittedByGuardian", "storeAdmitted", "admissionUpsert", "dropAdmitted",
    "mayJoinFrom", "loadHeldGroupInvitations", "heldGroupInvitation", "holdGroupInvitation", "dropHeld", "isGroupInvitationDismissed",
    "dismissGroupInvitation", "undismissGroupInvitation", "doneLineFrom", "heldInvitationLine", "loadHeldGroupCreations",
    "heldGroupCreation", "holdGroupCreation", "dropHeldGroupCreation", "groupCreationDigest",
];
/// The digests by their own names (pure).
pub const OPS_DIGEST: [&str; 2] = ["groupJoinRosterDigest", "heldInvitationRosterDigest"];
/// The ops that write: their last round is an action.
pub const WRITERS: [&str; 10] = [
    "markGroupAdmittedByGuardian", "storeAdmitted", "admissionUpsert", "dropAdmitted", "holdGroupInvitation", "dropHeld",
    "dismissGroupInvitation", "undismissGroupInvitation", "holdGroupCreation", "dropHeldGroupCreation",
];

/// `MAX_HELD_GROUP_INVITATIONS`.
const MAX_HELD: usize = 50;

fn admitted_key() -> LocalKey {
    crate::doors::keys::AREGOLAND_GROUP_GUARDIAN_ADMITTED
}
fn held_key() -> LocalKey {
    crate::doors::keys::AREGOLAND_GROUP_INVITATIONS_HELD
}
fn dismissed_key() -> LocalKey {
    crate::doors::keys::AREGOLAND_GROUP_INVITATIONS_DISMISSED
}
fn creations_key() -> LocalKey {
    crate::doors::keys::AREGOLAND_GROUP_CREATIONS_HELD
}

/// `readLocalList(key)`: the list, `[]` for none, broken JSON or no list.
fn read_list(r: &Run, key: &LocalKey) -> Vec<Jv> {
    match pjs::read(r.cx, key).filter(|t| !t.is_empty()).as_deref().map(Jv::parse) {
        Some(Some(Jv::Arr(a))) => a,
        _ => Vec::new(),
    }
}

/// `writeLocalList(key, items)`: an empty list drops the key.
fn write_list(r: &mut Run, key: &LocalKey, items: Vec<Jv>) -> bool {
    if !r.write || r.ask.needs() {
        return true;
    }
    if items.is_empty() {
        pjs::drop(r.cx, key);
        return true;
    }
    pjs::write(r.cx, key, &Jv::Arr(items).text())
}

fn nonempty_str(v: Option<&Jv>) -> bool {
    matches!(v, Some(Jv::Str(s)) if !s.is_empty())
}

fn record(id: Jv, at: Jv) -> Jv {
    let mut o = Jv::obj();
    o.set("id", id);
    o.set("updatedAt", at);
    Jv::Obj(o)
}

/// `String(v ?? "")`.
fn stamp_text(v: Option<&Jv>) -> Jv {
    match v {
        None | Some(Jv::Null) => Jv::s(""),
        other => Jv::Str(tpl(other)),
    }
}

/// `readAdmitted()`.
fn read_admitted(r: &Run) -> Vec<Jv> {
    let mut out = Vec::new();
    for e in read_list(r, &admitted_key()) {
        let rec = match &e {
            Jv::Str(_) => Some(record(e.clone(), Jv::s(""))),
            Jv::Obj(_) | Jv::Arr(_) if matches!(e.get("id"), Some(Jv::Str(_))) => Some(record(e.get("id").cloned().unwrap(), stamp_text(e.get("updatedAt")))),
            _ => None,
        };
        if let Some(rec) = rec.filter(|x| truthy(x.get("id"))) {
            out.push(rec);
        }
    }
    out
}

fn is_admitted(r: &Run, group: Option<&Jv>) -> bool {
    truthy(group) && read_admitted(r).iter().any(|x| same(x.get("id"), group))
}

/// `storeAdmitted(record)`.
fn store_admitted(r: &mut Run, rec: Jv) -> bool {
    let mut list = read_admitted(r);
    if list.iter().any(|x| same(x.get("id"), rec.get("id"))) {
        return true;
    }
    list.push(rec);
    write_list(r, &admitted_key(), list)
}

/// `dropAdmitted(groupId)`.
fn drop_admitted(r: &mut Run, group: Option<&Jv>) -> bool {
    let list = read_admitted(r);
    let n = list.len();
    let rest: Vec<Jv> = list.into_iter().filter(|x| !same(x.get("id"), group)).collect();
    if rest.len() == n {
        return false;
    }
    write_list(r, &admitted_key(), rest)
}

/// An entry of the held list: an id and a member list.
fn is_held(i: &Jv) -> bool {
    i.truthy() && nonempty_str(i.get("groupId")) && matches!(i.get("members"), Some(Jv::Arr(_)))
}

fn load_held(r: &Run) -> Vec<Jv> {
    read_list(r, &held_key()).into_iter().filter(is_held).collect()
}

/// `heldAt ?? 0` as the sort's number.
fn held_at(i: &Jv) -> f64 {
    match i.get("heldAt") {
        None | Some(Jv::Null) => 0.0,
        v => pjs::number(v),
    }
}

/// `holdGroupInvitation(inv)`.
fn hold(r: &mut Run, inv: Jv) -> bool {
    let mut rest: Vec<Jv> = load_held(r).into_iter().filter(|i| !same(i.get("groupId"), inv.get("groupId"))).collect();
    // `(a.heldAt ?? 0) - (b.heldAt ?? 0)`: a stable sort, NaN as equal.
    rest.sort_by(|a, b| (held_at(a) - held_at(b)).partial_cmp(&0.0).unwrap_or(std::cmp::Ordering::Equal));
    let keep = MAX_HELD - 1;
    let skip = rest.len().saturating_sub(keep);
    let mut list: Vec<Jv> = rest.split_off(skip);
    list.push(inv);
    write_list(r, &held_key(), list)
}

/// `dropHeld(groupId)`: `true` when the list changed and was stored (the web announces it).
fn drop_held(r: &mut Run, group: Option<&Jv>) -> bool {
    let list = load_held(r);
    let n = list.len();
    let rest: Vec<Jv> = list.into_iter().filter(|i| !same(i.get("groupId"), group)).collect();
    if rest.len() == n {
        return false;
    }
    write_list(r, &held_key(), rest)
}

fn is_creation(c: &Jv) -> bool {
    c.truthy() && nonempty_str(c.get("requestId")) && matches!(c.get("name"), Some(Jv::Str(_))) && matches!(c.get("members"), Some(Jv::Arr(_)))
}

fn load_creations(r: &Run) -> Vec<Jv> {
    read_list(r, &creations_key()).into_iter().filter(is_creation).collect()
}

/// `JSON.stringify(list)` after `[...ids].sort()` (by UTF-16 units of their text).
fn sorted(ids: Vec<Jv>) -> Vec<Jv> {
    let mut ids = ids;
    ids.sort_by_key(|a| tpl(Some(a)));
    ids
}

fn hex_of(text: &str) -> String {
    crate::formats::nest::sha256_hex(text.as_bytes())
}

fn list_of(v: Option<&Jv>) -> S<Vec<Jv>> {
    match v {
        Some(Jv::Arr(a)) => Ok(a.clone()),
        Some(v) => Ok(v.iterate()?),
        None => Err(crate::jsv::jv::type_error("memberIds is not iterable").into()),
    }
}

/// `groupJoinRosterDigest(groupId, name, memberIds)`.
pub(super) fn join_digest(group: Option<&Jv>, name: Option<&Jv>, ids: Vec<Jv>) -> String {
    let mut unique: Vec<Jv> = Vec::new();
    for id in ids {
        if !unique.iter().any(|u| same(Some(u), Some(&id))) {
            unique.push(id);
        }
    }
    let canonical = Jv::Arr(vec![group.cloned().unwrap_or(Jv::Null), name.cloned().unwrap_or(Jv::Null), Jv::Arr(sorted(unique))]).text();
    hex_of(&canonical)
}

fn line(key: &str, name: Option<Jv>) -> Jv {
    let mut o = Jv::obj();
    o.set("key", Jv::s(key));
    if let Some(n) = name {
        let mut p = Jv::obj();
        p.set("name", n);
        o.set("params", Jv::Obj(p));
    }
    Jv::Obj(o)
}

pub(super) fn run(r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    let out = match op {
        "admissionFrom" => {
            let f = js::arg(m, "facts")?;
            let g = |k: &str| truthy(f.as_ref().and_then(|f| f.get(k)));
            Jv::s(if g("childLocked") {
                if g("guardianConfirmed") { "guardian" } else { "none" }
            } else if g("unverified") {
                "none"
            } else {
                "self"
            })
        }
        "readAdmitted" => Jv::Arr(read_admitted(r)),
        "isGroupAdmittedByGuardian" => {
            let g = js::arg(m, "groupId")?;
            Jv::Bool(is_admitted(r, g.as_ref()))
        }
        "markGroupAdmittedByGuardian" => {
            let g = js::arg(m, "groupId")?;
            // `{ok, record}`: the record is handed to the sync engine when it is new.
            let mut o = Jv::obj();
            if !truthy(g.as_ref()) {
                o.set("ok", Jv::Bool(false));
            } else if is_admitted(r, g.as_ref()) {
                o.set("ok", Jv::Bool(true));
            } else {
                let rec = record(g.unwrap(), Jv::s(&crate::js::iso(r.at as i64)));
                let ok = store_admitted(r, rec.clone());
                o.set("ok", Jv::Bool(ok));
                if ok {
                    o.set("record", rec);
                }
            }
            Jv::Obj(o)
        }
        "storeAdmitted" => {
            let rec = js::arg(m, "record")?.unwrap_or(Jv::Null);
            Jv::Bool(store_admitted(r, rec))
        }
        "admissionUpsert" => {
            let c = js::arg(m, "r")?;
            let ok = match c.as_ref().filter(|c| c.truthy()) {
                Some(c) if nonempty_str(c.get("id")) => {
                    let rec = record(c.get("id").cloned().unwrap(), stamp_text(c.get("updatedAt")));
                    store_admitted(r, rec)
                }
                _ => false,
            };
            Jv::Bool(ok)
        }
        "dropAdmitted" => {
            let g = js::arg(m, "groupId")?;
            Jv::Bool(drop_admitted(r, g.as_ref()))
        }
        "mayJoinFrom" => {
            let (a, g) = (js::arg(m, "admission")?, js::arg(m, "groupId")?);
            Jv::Bool(a.as_ref().is_some_and(|a| a.is_str("self")) || is_admitted(r, g.as_ref()))
        }
        "loadHeldGroupInvitations" => Jv::Arr(load_held(r)),
        "heldGroupInvitation" => {
            let g = js::arg(m, "groupId")?;
            load_held(r).into_iter().find(|i| same(i.get("groupId"), g.as_ref())).unwrap_or(Jv::Null)
        }
        "holdGroupInvitation" => {
            let inv = js::arg(m, "inv")?.unwrap_or(Jv::Null);
            Jv::Bool(hold(r, inv))
        }
        "dropHeld" => {
            let g = js::arg(m, "groupId")?;
            Jv::Bool(drop_held(r, g.as_ref()))
        }
        "isGroupInvitationDismissed" => {
            let g = js::arg(m, "groupId")?;
            Jv::Bool(truthy(g.as_ref()) && read_list(r, &dismissed_key()).iter().any(|x| same(Some(x), g.as_ref())))
        }
        "dismissGroupInvitation" => {
            let g = js::arg(m, "groupId")?;
            if !truthy(g.as_ref()) {
                Jv::Bool(false)
            } else {
                let list: Vec<Jv> = read_list(r, &dismissed_key()).into_iter().filter(|x| matches!(x, Jv::Str(_))).collect();
                if list.iter().any(|x| same(Some(x), g.as_ref())) {
                    Jv::Bool(true)
                } else {
                    let mut next = list;
                    next.push(g.unwrap());
                    Jv::Bool(write_list(r, &dismissed_key(), next))
                }
            }
        }
        "undismissGroupInvitation" => {
            let g = js::arg(m, "groupId")?;
            let list = read_list(r, &dismissed_key());
            if list.iter().any(|x| same(Some(x), g.as_ref())) {
                let rest = list.into_iter().filter(|x| !same(Some(x), g.as_ref())).collect();
                write_list(r, &dismissed_key(), rest);
            }
            Jv::Null
        }
        "doneLineFrom" => {
            let (g, removed) = (js::arg(m, "groupId")?, js::arg(m, "removed")?);
            let removed = truthy(removed.as_ref());
            Jv::s(match (is_admitted(r, g.as_ref()), removed) {
                (true, true) => "kreis.guardianYesNoGroupRemoved",
                (true, false) => "kreis.guardianYesNoGroupUnconfirmed",
                (false, true) => "kreis.inviteDoneNoGroupRemoved",
                (false, false) => "kreis.inviteDoneNoGroupUnconfirmed",
            })
        }
        "heldInvitationLine" => {
            let o = js::arg(m, "opts")?;
            let get = |k: &str| o.as_ref().and_then(|o| o.get(k)).cloned();
            let admission = get("admission");
            if admission.as_ref().is_some_and(|a| a.is_str("guardian")) {
                if matches!(get("guardianAsked"), Some(Jv::Bool(false))) {
                    line("kreis.inviteNotAsked", None)
                } else if truthy(get("guardianName").as_ref()) {
                    line("kreis.inviteWaitingGuardian", get("guardianName"))
                } else {
                    line("kreis.inviteWaitingGuardianNoName", None)
                }
            } else if admission.as_ref().is_some_and(|a| a.is_str("none")) {
                line(if truthy(get("isChild").as_ref()) { "kreis.inviteNeedsGuardian" } else { "kreis.inviteNeedsLevel" }, None)
            } else {
                line("kreis.inviteArriving", None)
            }
        }
        "loadHeldGroupCreations" => Jv::Arr(load_creations(r)),
        "heldGroupCreation" => {
            let id = js::arg(m, "requestId")?;
            load_creations(r).into_iter().find(|c| same(c.get("requestId"), id.as_ref())).unwrap_or(Jv::Null)
        }
        "holdGroupCreation" => {
            let c = js::arg(m, "creation")?.unwrap_or(Jv::Null);
            let mut rest: Vec<Jv> = load_creations(r).into_iter().filter(|x| !same(x.get("requestId"), c.get("requestId"))).collect();
            rest.push(c);
            Jv::Bool(write_list(r, &creations_key(), rest))
        }
        "dropHeldGroupCreation" => {
            // `{ret, changed}`: the web announces a stored change.
            let id = js::arg(m, "requestId")?;
            let list = load_creations(r);
            let n = list.len();
            let rest: Vec<Jv> = list.into_iter().filter(|x| !same(x.get("requestId"), id.as_ref())).collect();
            let mut o = Jv::obj();
            if rest.len() == n {
                o.set("ret", Jv::Bool(true));
                o.set("changed", Jv::Bool(false));
            } else {
                let stored = write_list(r, &creations_key(), rest);
                o.set("ret", Jv::Bool(stored));
                o.set("changed", Jv::Bool(stored));
            }
            Jv::Obj(o)
        }
        "groupCreationDigest" => {
            let (name, ids) = (js::arg(m, "name")?, js::arg(m, "memberIds")?);
            let ids = list_of(ids.as_ref())?;
            Jv::s(&hex_of(&Jv::Arr(vec![name.unwrap_or(Jv::Null), Jv::Arr(sorted(ids))]).text()))
        }
        "groupJoinRosterDigest" => {
            let (g, name, ids) = (js::arg(m, "groupId")?, js::arg(m, "name")?, js::arg(m, "memberIds")?);
            let ids = list_of(ids.as_ref())?;
            Jv::s(&join_digest(g.as_ref(), name.as_ref(), ids))
        }
        "heldInvitationRosterDigest" => {
            let (inv, me) = (js::arg(m, "inv")?, js::arg(m, "me")?);
            let members = list_of(inv.as_ref().and_then(|i| i.get("members")))?;
            let mut ids = Vec::new();
            for mm in &members {
                let id = super::sync::members::dot(Some(mm), "deviceId")?.unwrap_or(Jv::Null);
                if !same(Some(&id), me.as_ref()) {
                    ids.push(id);
                }
            }
            Jv::s(&join_digest(inv.as_ref().and_then(|i| i.get("groupId")), inv.as_ref().and_then(|i| i.get("name")), ids))
        }
        _ => return Err(super::unknown("roles", op).into()),
    };
    Ok(Some(out))
}
