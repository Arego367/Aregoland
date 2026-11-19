//! A house's small rules beside the sync (4459d; card 6 6.50/6.96/1301d/
//! 3505s), moved into the core from `space-list-show.ts`, `space-truth.ts`,
//! `space-library.ts` and `space-anchor-recheck.ts`:
//!
//! * the list showing (4012ad/4012an, 6:P27): whether a sender lacks a chat
//!   or room it may see (`listOwedTo`), the ladder of showings to a sender
//!   (`listShowRung`) and to every member after a gain (`gainedPeers`,
//!   `listGainedRung`), the ids gained (`gainedIdsOf`, `gainedClean`) and
//!   the ladder itself (`listShowRetry`);
//! * a house's standing from the server (1301d): when to ask
//!   (`standingAsk`) and what an answer says (`standingOf`) — only the
//!   server's own `not_found` is `gone`, anything unsure is `unknown`;
//! * the library (6.96): when an entitlement has run out (`libraryExpired`),
//!   the shelf built and sorted (`libraryItems`), the sweep's throttle
//!   (`librarySweepDue`);
//! * the founder's other devices (3505s): which house a failure note names
//!   (`anchorRecheckPlan`) and what the recheck hands the anchor
//!   (`anchorRecheckArgs`).
//!
//! What stays on the web: the timers and the runs going (one per house and
//! sender), the sending, the fetch of the standing and its session token,
//! the stores the library reads, the founder-device and acting checks and
//! the anchor call itself. `Date.parse` beyond ISO and `localeCompare`
//! beyond printable ASCII are asked through [`super::ask`].

use serde_json::Value;

use super::ask::{Ask, Run};
use super::audience;
use super::members::{dot, opt, same, truthy};
use super::{arg, text};
use crate::cards::cooking::jsx;
use crate::cards::house::lists;
use crate::cards::people::js as pjs;
use crate::jsv::jv::{Jv, U16};
use crate::jsv::wire::Members;

/// The pauses between the showings of a list (the first one goes at once).
pub const LIST_SHOW_RETRY_MS: [f64; 4] = [15_000.0, 45_000.0, 120_000.0, 300_000.0];
/// The library sweep at most this often (the house list opens often).
pub const SWEEP_THROTTLE_MS: f64 = 5.0 * 60_000.0;

/// The ops of this file.
pub const OPS: [&str; 14] = [
    "listOwedTo", "listShowRung", "listGainedRung", "gainedIdsOf", "gainedClean", "gainedPeers", "listShowRetry",
    "standingAsk", "standingOf", "libraryExpired", "libraryItems", "librarySweepDue", "anchorRecheckPlan", "anchorRecheckArgs",
];

/// `v ?? fallback`.
fn or(v: Option<Jv>, fallback: Jv) -> Jv {
    match v {
        None | Some(Jv::Null) => fallback,
        Some(x) => x,
    }
}

/// The ids `peer` may see of a house's chats and rooms (`listIdsOf` of the
/// recipient filters).
fn visible(space: &Jv, peer: Option<&Jv>) -> Run<Vec<U16>> {
    let members = or(dot(Some(space), "members")?, Jv::Arr(Vec::new()));
    let channels = or(dot(Some(space), "channels")?, Jv::Arr(Vec::new()));
    let rooms = match dot(Some(space), "rooms")? {
        None | Some(Jv::Null) => or(dot(Some(space), "subrooms")?, Jv::Arr(Vec::new())),
        Some(r) => r,
    };
    let founder = dot(Some(space), "founderId")?;
    let c = audience::channels(Some(&channels), peer, Some(&members))?;
    let r = audience::rooms(Some(&rooms), peer, Some(&members), founder.as_ref())?;
    Ok(lists::ids_of(Some(&c), Some(&r)))
}

/// `listOwedTo(space, peer)`: the peer may see an entry it never showed this
/// device (`listKnownBy[peer]`).
fn owed(space: Option<&Jv>, peer: Option<&Jv>) -> Run<bool> {
    let Some(space) = space.filter(|s| truthy(Some(s))) else { return Ok(false) };
    if !truthy(peer) {
        return Ok(false);
    }
    let seen = visible(space, peer)?;
    let known = opt(dot(Some(space), "listKnownBy")?.as_ref(), &pjs::key_of(peer))?;
    let shown: Vec<U16> = match known {
        Some(Jv::Arr(a)) => a.iter().filter_map(|x| x.as_str().map(<[u16]>::to_vec)).collect(),
        _ => Vec::new(),
    };
    Ok(seen.iter().any(|id| !shown.contains(id)))
}

/// `mayShowList(space, me)`: may this device show chats or rooms (by role,
/// as the others judge it)?
fn may_show(space: &Jv, me: Option<&Jv>) -> Run<bool> {
    let mut input = jsx::Lit::new();
    input.set("members", dot(Some(space), "members")?);
    input.set("customRoles", dot(Some(space), "customRoles")?);
    input.set("founderId", dot(Some(space), "founderId")?);
    input.set("senderDeviceId", me.cloned());
    let auth = audience::sender_authority(&input.done())?;
    Ok(audience::sender_may(&auth, "channels") || audience::sender_may(&auth, "rooms"))
}

/// The answer of one rung: send now, and the pause before the next one
/// (`null` = the ladder ends here).
fn rung_answer(send: bool, i: f64) -> Value {
    let next = if !send || i >= LIST_SHOW_RETRY_MS.len() as f64 || i < 0.0 || i.fract() != 0.0 { None } else { Some(LIST_SHOW_RETRY_MS[i as usize]) };
    serde_json::json!({ "send": send, "next": next.map(crate::jsv::jv::num_value) })
}

/// `space?.members` holds a member with `deviceId === peer`.
fn member_here(space: &Jv, peer: Option<&Jv>) -> Run<bool> {
    let Some(Jv::Arr(ms)) = dot(Some(space), "members")? else { return Ok(false) };
    for m in &ms {
        if same(opt(Some(m), "deviceId")?.as_ref(), peer) {
            return Ok(true);
        }
    }
    Ok(false)
}

/// The entries of a `for (… of v ?? [])`: an array's elements, a string's
/// characters, nothing for `null`/`undefined`; anything else throws.
fn each_of(v: Option<Jv>) -> Run<Vec<Jv>> {
    match v {
        None | Some(Jv::Null) => Ok(Vec::new()),
        Some(v) => Ok(super::members::iterate(&v)?),
    }
}

// ── the standing ───────────────────────────────────────────────────────────

fn unknown() -> Jv {
    let mut o = jsx::Lit::new();
    o.set("status", Some(Jv::s("unknown")));
    o.done()
}

/// `askSpaceStanding`'s reading of the server's answer: a 404 is `gone`
/// only with the server's own `{error:"not_found"}`; any other status that
/// is not ok, a body that is no JSON or no object, is `unknown`; else
/// `alive` with the founder-gone and grace stamps (non-empty texts, else
/// `null`).
fn standing(status: f64, ok: bool, body: Option<Jv>, readable: bool) -> Run<Jv> {
    if status == 404.0 {
        let err = match &body {
            Some(b @ Jv::Obj(_)) if readable => opt(Some(b), "error")?,
            Some(b @ Jv::Arr(_)) if readable => opt(Some(b), "error")?,
            _ => None,
        };
        let mut o = jsx::Lit::new();
        o.set("status", Some(Jv::s(if pjs::is_text(err.as_ref(), "not_found") { "gone" } else { "unknown" })));
        return Ok(o.done());
    }
    if !ok || !readable {
        return Ok(unknown());
    }
    let Some(data @ (Jv::Obj(_) | Jv::Arr(_))) = body else { return Ok(unknown()) };
    let stamp = |k: &str| -> Run<Jv> {
        Ok(match opt(Some(&data), k)? {
            Some(Jv::Str(s)) if !s.is_empty() => Jv::Str(s),
            _ => Jv::Null,
        })
    };
    let mut o = jsx::Lit::new();
    o.set("status", Some(Jv::s("alive")));
    o.set("founderGoneAt", Some(stamp("founder_gone_at")?));
    o.set("graceEndsAt", Some(stamp("grace_ends_at")?));
    Ok(o.done())
}

// ── the library ────────────────────────────────────────────────────────────

/// `isExpired(expiresAt, now)`: no end is the rule; an end that parses and
/// lies before now has run out.
fn expired(ask: &mut Ask, expires: Option<&Jv>, now: f64) -> bool {
    if !truthy(expires) {
        return false;
    }
    match ask.parse_of(expires) {
        Some(until) => until.is_finite() && until < now,
        None => false,
    }
}

/// `listLibraryItems`'s shelf from the rows the web gathered (`{spaceId,
/// name, ent, record, onDevice}` per held entitlement, in the web's order):
/// a record that is not `bound` counts as not here yet; the newest grant
/// first (`(b.grantedAt ?? "").localeCompare(a.grantedAt ?? "")`, V8's sort).
fn library_items(ask: &mut Ask, rows: Option<&Jv>, now: f64) -> Run<Jv> {
    let mut items = Vec::new();
    for row in each_of(rows.cloned())? {
        let ent = dot(Some(&row), "ent")?;
        let record = match dot(Some(&row), "record")? {
            None | Some(Jv::Null) => None,
            r => r,
        };
        let entry = match &record {
            Some(r) if truthy(Some(r)) && pjs::is_text(dot(Some(r), "access")?.as_ref(), "bound") => r.clone(),
            _ => Jv::Null,
        };
        let expires = dot(ent.as_ref(), "expires_at")?;
        let mut o = jsx::Lit::new();
        o.set("spaceId", dot(Some(&row), "spaceId")?);
        o.set("spaceName", Some(or(dot(Some(&row), "name")?, Jv::s(""))));
        o.set("entryId", dot(ent.as_ref(), "entry_id")?);
        o.set("entry", Some(entry));
        o.set("onDevice", dot(Some(&row), "onDevice")?);
        o.set("grantedAt", dot(ent.as_ref(), "granted_at")?);
        o.set("expiresAt", expires.clone());
        o.set("expired", Some(Jv::Bool(expired(ask, expires.as_ref(), now))));
        items.push(o.done());
    }
    let key = |x: &Jv| -> Option<U16> {
        match or(opt(Some(x), "grantedAt").ok().flatten(), Jv::s("")) {
            Jv::Str(s) => Some(s),
            _ => None,
        }
    };
    let texts: Vec<U16> = items.iter().map(|x| key(x).unwrap_or_else(|| jsx::to_js_string(opt(Some(x), "grantedAt").ok().flatten().as_ref()))).collect();
    let ranks = ask.collation(&texts);
    let mut failed = false;
    // `cmp(a, b) = (b.grantedAt ?? "").localeCompare(a.grantedAt ?? "")`:
    // `b`'s value must be a text (it calls `localeCompare`), `a`'s counts as
    // `String(…)`.
    jsx::v8_sort(&mut items, &mut |a, b| {
        if failed {
            return false;
        }
        let Some(kb) = key(b) else {
            failed = true;
            return false;
        };
        let ka = key(a).unwrap_or_else(|| jsx::to_js_string(opt(Some(a), "grantedAt").ok().flatten().as_ref()));
        Ask::compare(ranks.as_ref(), &kb, &ka) < 0
    });
    if failed {
        return Err(pjs::type_err().into());
    }
    Ok(Jv::Arr(items))
}

// ── the anchor recheck ─────────────────────────────────────────────────────

/// For every failure note, the place of the house it names among the held
/// houses (`spaces.find((s) => s.id === note.spaceId)`), `-1` for none.
fn recheck_plan(notes: Option<&Jv>, spaces: Option<&Jv>) -> Run<Jv> {
    let spaces = match spaces {
        Some(Jv::Arr(a)) => a.clone(),
        _ => return Err(pjs::type_err().into()),
    };
    let mut out = Vec::new();
    for note in each_of(notes.cloned())? {
        let want = dot(Some(&note), "spaceId")?;
        let mut at = -1.0;
        for (i, s) in spaces.iter().enumerate() {
            if same(dot(Some(s), "id")?.as_ref(), want.as_ref()) {
                at = i as f64;
                break;
            }
        }
        out.push(Jv::Num(at));
    }
    Ok(Jv::Arr(out))
}

/// What the recheck hands the anchor: whether the house was anchored before
/// (`!!space.alId`), and the founder it asks for when this device is not
/// the founder's own id (`founderOf`, absent otherwise).
fn recheck_args(space: Option<&Jv>, me: Option<&Jv>) -> Run<Jv> {
    let founder = dot(space, "founderId")?;
    let mut o = jsx::Lit::new();
    o.set("anchoredBefore", Some(Jv::Bool(truthy(dot(space, "alId")?.as_ref()))));
    if !same(founder.as_ref(), dot(me, "deviceId")?.as_ref()) {
        o.set("founderOf", founder);
    }
    Ok(o.done())
}

// ── the face ───────────────────────────────────────────────────────────────

fn num(m: &mut Members, k: &str) -> Run<f64> {
    Ok(pjs::number(arg(m, k)?.as_ref()))
}

pub fn run(ask: &mut Ask, op: &str, m: &mut Members) -> Option<Run<Value>> {
    if !OPS.contains(&op) {
        return None;
    }
    Some(op_of(ask, op, m))
}

fn op_of(ask: &mut Ask, op: &str, m: &mut Members) -> Run<Value> {
    Ok(match op {
        "listOwedTo" => {
            let (space, peer) = (arg(m, "space")?, arg(m, "peer")?);
            Value::Bool(owed(space.as_ref(), peer.as_ref())?)
        }
        "listShowRung" => {
            let (space, peer, me, i) = (arg(m, "space")?, arg(m, "peer")?, arg(m, "me")?, num(m, "i")?);
            let send = match space.as_ref().filter(|s| truthy(Some(s))) {
                None => false,
                Some(s) => may_show(s, me.as_ref())? && owed(Some(s), peer.as_ref())?,
            };
            rung_answer(send, i)
        }
        "listGainedRung" => {
            let (space, peer, me, ids, i) = (arg(m, "space")?, arg(m, "peer")?, arg(m, "me")?, arg(m, "ids")?, num(m, "i")?);
            let send = match space.as_ref().filter(|s| truthy(Some(s))) {
                None => false,
                Some(s) => {
                    if !may_show(s, me.as_ref())? || !member_here(s, peer.as_ref())? {
                        false
                    } else {
                        let seen = visible(s, peer.as_ref())?;
                        each_of(ids)?.iter().any(|id| id.as_str().is_some_and(|x| seen.iter().any(|v| v.as_slice() == x)))
                    }
                }
            };
            rung_answer(send, i)
        }
        "gainedIdsOf" => {
            // `[...after].filter((id) => !before.has(id))`, the sets as lists.
            let (before, after) = (each_of(arg(m, "before")?)?, each_of(arg(m, "after")?)?);
            let out: Vec<Jv> = after.into_iter().filter(|a| !before.iter().any(|b| same(Some(a), Some(b)))).collect();
            text(Jv::Arr(out))
        }
        "gainedClean" => {
            // `[...gained].filter((x) => typeof x === "string" && x)`.
            let out: Vec<Jv> = each_of(arg(m, "gained")?)?.into_iter().filter(|x| matches!(x, Jv::Str(s) if !s.is_empty())).collect();
            text(Jv::Arr(out))
        }
        "gainedPeers" => {
            // `for (const m of start?.members ?? [])`: each string device id
            // that is not mine, in order.
            let (start, me) = (arg(m, "space")?, arg(m, "me")?);
            let members = opt(start.as_ref(), "members")?;
            let mut out = Vec::new();
            for mm in each_of(members)? {
                let peer = opt(Some(&mm), "deviceId")?;
                if let Some(Jv::Str(s)) = &peer {
                    if !s.is_empty() && !same(peer.as_ref(), me.as_ref()) {
                        out.push(Jv::Str(s.clone()));
                    }
                }
            }
            text(Jv::Arr(out))
        }
        "listShowRetry" => text(Jv::Arr(LIST_SHOW_RETRY_MS.iter().map(|&n| Jv::Num(n)).collect())),
        "standingAsk" => {
            // No house id, or no session to ask with: `unknown` without asking.
            let (space, token) = (arg(m, "spaceId")?, arg(m, "hasToken")?);
            Value::Bool(truthy(space.as_ref()) && truthy(token.as_ref()))
        }
        "standingOf" => {
            let (status, ok, readable) = (num(m, "status")?, truthy(arg(m, "ok")?.as_ref()), truthy(arg(m, "readable")?.as_ref()));
            let body = arg(m, "body")?;
            text(standing(status, ok, body, readable)?)
        }
        "libraryExpired" => {
            let (expires, now) = (arg(m, "expiresAt")?, num(m, "now")?);
            Value::Bool(expired(ask, expires.as_ref(), now))
        }
        "libraryItems" => {
            let (rows, now) = (arg(m, "rows")?, num(m, "now")?);
            text(library_items(ask, rows.as_ref(), now)?)
        }
        "librarySweepDue" => {
            let (now, last) = (num(m, "now")?, num(m, "last")?);
            Value::Bool(!(now - last < SWEEP_THROTTLE_MS))
        }
        "anchorRecheckPlan" => {
            let (notes, spaces) = (arg(m, "notes")?, arg(m, "spaces")?);
            text(recheck_plan(notes.as_ref(), spaces.as_ref())?)
        }
        "anchorRecheckArgs" => {
            let (space, me) = (arg(m, "space")?, arg(m, "me")?);
            text(recheck_args(space.as_ref(), me.as_ref())?)
        }
        _ => unreachable!("small: {op} is in OPS"),
    })
}
