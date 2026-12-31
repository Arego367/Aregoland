//! How a received house state is taken in (`spaces-domain.ts`, 213b/237g/
//! 238b/2961at/524bx/2949r/2957/2957bk/2957bu), moved into the core (4007a):
//! the posts (`mergeSpacePosts`), the reports (`mergeIncomingReports`), the
//! channels (`mergeSpaceChannels`, `laterChannelActivity`) and, for a sender
//! who may not change them, only their activity (`mergeChannelActivityOnly`,
//! `mergeRoomChannelActivityOnly`), the rooms (`mergeSpaceRooms` with the
//! room's cloud folder), and which channels and rooms a received sync may
//! delete here (`listDeletionGate`, `channelsRemovedBySync`,
//! `syncLeavesDeletionsOpen`).
//!
//! The rules in words:
//!
//! * Posts, channels and rooms merge as unions by `id` — a partial or old
//!   payload never removes anything. A post shared by both sides takes the
//!   incoming content but unites the upvotes (a set), the comments (by `id`,
//!   the local one wins, ordered by `createdAt`) and the RSVPs (the incoming
//!   answer wins per person); the list is newest first.
//! * Reports only ever add: union by `id`, the local one wins, and only those
//!   whose target role I carry stay (all of them while my own member is
//!   unknown). `added` is what is new here and kept.
//! * A channel shared by both sides takes the incoming structure but keeps
//!   its local preview and unread count; the preview never comes from the
//!   line, and neither does the time of a post this device has
//!   (`lastMessageTime`). What a member says of a newer post stands beside it
//!   (`heardAt`, `heardBy`, 7197k) and only moves forward: a stamp longer than
//!   40 units or unparsable is ignored, one more than five minutes ahead is
//!   clamped to now + 5 min. Without the right to change channels only the stamps of
//!   channels held here move.
//! * A room shared by both sides takes the fields of the newer `createdAt`,
//!   unites `memberIds` and its channels (as above); the cloud folder is its
//!   own last-writer-wins field (`cloudFolderSetAt`, clamped to now + 5 min;
//!   a tie goes to the larger folder id).
//! * A deletion is read only from a sync authoritative for the list (the
//!   caller's `listDeletionGate`: the sender may change it and its version is
//!   strictly newer than the last one an authorised sender showed), from a
//!   member payload for me, for an entry the sender's own recipient filter
//!   would have sent me, created before the sender's change (capped at now).
//!   A deleted room takes its channels along.
//!
//! The lines drawn: `undefined` members inside a merged record keep their
//! place while the merge runs (a later duplicate of the same `id` sets them
//! again at that place, as in JavaScript) and are left out of the answer. An
//! empty incoming list answers `null` ("unchanged": the adapter hands back the
//! caller's own `local ?? []`). `nowMs` crosses as a number's JSON or the
//! text `"NaN"`/`"Infinity"`/`"-Infinity"` (absent = the core's clock); any
//! other text or object is refused with a plain error (no caller passes
//! one). A clamped stamp beyond the date range (JavaScript's `RangeError`)
//! is refused with a plain error. An object or list used as an `id` is never
//! the same as another one (`members.rs`) — also where the web code met the
//! same object again (a room or channel found in the sender's filtered copy,
//! `channelsRemovedBySync`): that copy already comes from the core's own
//! filter since 4007a, so the web's answer it keeps is "not found".

use serde_json::Value;

use super::super::js::R;
use super::ask::{Ask, Halt, Run};
use super::audience;
use super::members::{self as mb, dot, iterate, opt, same, truthy};
use super::{arg, text};
use crate::cards::cooking::jsx;
use crate::cards::people::js::type_err;
use crate::js::JsObject;
use crate::jsv::jv::{Jv, U16};
use crate::jsv::wire::Members;
use crate::viewmodel::Context;

/// `MAX_CHANNEL_ACTIVITY_SKEW_MS` (and the cloud folder's five minutes).
const SKEW_MS: f64 = 5.0 * 60.0 * 1000.0;

/// The ops of this part (`None` = not one of them).
pub fn run(cx: &Context, ask: &mut Ask, op: &str, m: &mut Members) -> Option<Run<Value>> {
    match dispatch(cx, ask, op, m) {
        Ok(None) => None,
        Ok(Some(v)) => Some(Ok(v)),
        Err(e) => Some(Err(e)),
    }
}

fn dispatch(cx: &Context, ask: &mut Ask, op: &str, m: &mut Members) -> Run<Option<Value>> {
    let clock = cx.clock.now() as f64;
    let unchanged = |v: Option<Jv>| v.map_or(Value::Null, |v| text(strip(v)));
    Ok(Some(match op {
        "mergeSpacePosts" => {
            let (l, r) = (arg(m, "local")?, arg(m, "remote")?);
            unchanged(posts(ask, l.as_ref(), r.as_ref())?)
        }
        "postsGainedFromStaleSync" => {
            let (l, inc, del) = (arg(m, "local")?, arg(m, "incoming")?, arg(m, "deleted")?);
            text(stale_gain(ask, l, inc.as_ref(), del.as_ref())?)
        }
        "ownPostsMissingIn" => {
            let (l, inc, me, del) = (arg(m, "local")?, arg(m, "incoming")?, arg(m, "me")?, arg(m, "deleted")?);
            text(own_missing(l, inc.as_ref(), me.as_ref(), del.as_ref())?)
        }
        "mergeIncomingReports" => {
            let (l, r, me, members) = (arg(m, "local")?, arg(m, "remote")?, arg(m, "myDeviceId")?, arg(m, "members")?);
            text(reports(l.as_ref(), r.as_ref(), me.as_ref(), members.as_ref())?)
        }
        "mergeSpaceChannels" => {
            let (l, r, now) = (arg(m, "local")?, arg(m, "remote")?, arg(m, "nowMs")?);
            let now = now_ms(now, clock)?;
            unchanged(channels(ask, l.as_ref(), r.as_ref(), now)?)
        }
        "laterChannelActivity" => {
            let (l, inc, now) = (arg(m, "local")?, arg(m, "incoming")?, arg(m, "nowMs")?);
            let now = now_ms(now, clock)?;
            match later(ask, l.clone(), inc, now)? {
                Later::Local => l.map_or(Value::Null, text),
                Later::New(v) => text(v),
            }
        }
        "mergeChannelActivityOnly" => {
            let (l, r, now) = (arg(m, "local")?, arg(m, "remote")?, arg(m, "nowMs")?);
            let now = now_ms(now, clock)?;
            unchanged(activity(ask, l.as_ref(), r.as_ref(), now)?)
        }
        "mergeRoomChannelActivityOnly" => {
            let (l, r, now) = (arg(m, "local")?, arg(m, "remote")?, arg(m, "nowMs")?);
            let now = now_ms(now, clock)?;
            unchanged(room_activity(ask, l.as_ref(), r.as_ref(), now)?)
        }
        "mergeSpaceRooms" => {
            let (l, r) = (arg(m, "local")?, arg(m, "remote")?);
            unchanged(rooms(ask, clock, l.as_ref(), r.as_ref())?)
        }
        "listDeletionGate" => text(gate(arg(m, "args")?.as_ref())?),
        "channelsRemovedBySync" => {
            let (args, now) = (arg(m, "args")?, arg(m, "nowMs")?);
            let now = now_ms(now, clock)?;
            let (ch, rooms) = removed(ask, args.as_ref(), now)?;
            let mut o = JsObject::new();
            o.set("channelIds", Jv::Arr(ch));
            o.set("roomIds", Jv::Arr(rooms));
            text(Jv::Obj(o))
        }
        "syncLeavesDeletionsOpen" => {
            let (args, now) = (arg(m, "args")?, arg(m, "nowMs")?);
            let now = now_ms(now, clock)?;
            Value::Bool(leaves_open(ask, args.as_ref(), now)?)
        }
        _ => return Ok(None),
    }))
}

// ── JavaScript on parsed values ────────────────────────────────────────────

/// The place of a member set to `undefined` while a merge runs (JSON carries
/// no NaN, so it is never a value).
fn undef() -> Jv {
    Jv::Num(f64::NAN)
}

fn is_undef(v: &Jv) -> bool {
    matches!(v, Jv::Num(n) if n.is_nan())
}

fn or_undef(v: Option<Jv>) -> Jv {
    v.unwrap_or_else(undef)
}

/// `v.k` on a record the merge may have built (`undefined` places read as
/// `undefined`).
fn field(v: Option<&Jv>, k: &str) -> R<Option<Jv>> {
    Ok(dot(v, k)?.filter(|x| !is_undef(x)))
}

/// The answer: `undefined` members left out.
fn strip(v: Jv) -> Jv {
    match v {
        Jv::Obj(o) => {
            let mut out = JsObject::new();
            for (k, x) in o.iter() {
                if !is_undef(x) {
                    out.set(k, strip(x.clone()));
                }
            }
            Jv::Obj(out)
        }
        Jv::Arr(a) => Jv::Arr(a.into_iter().map(strip).collect()),
        other => other,
    }
}

/// `v ?? []`.
fn or_list(v: Option<Jv>) -> Jv {
    match v {
        None | Some(Jv::Null) => Jv::Arr(Vec::new()),
        Some(v) => v,
    }
}

fn nullish(v: Option<&Jv>) -> bool {
    matches!(v, None | Some(Jv::Null))
}

/// `!list || list.length === 0`.
fn empty(list: Option<&Jv>) -> R<bool> {
    Ok(!truthy(list) || mb::length_is_zero(list)?)
}

/// `String(v)`: an object with its own `toString` member (never callable
/// on parsed JSON) throws, a list joins its elements the same way.
fn js_string(v: Option<&Jv>) -> R<U16> {
    match v {
        Some(Jv::Obj(o)) if o.contains("toString") => Err(type_err()),
        Some(Jv::Arr(a)) => {
            let mut out = Vec::new();
            for (i, x) in a.iter().enumerate() {
                if i > 0 {
                    out.push(b',' as u16);
                }
                if !matches!(x, Jv::Null) {
                    out.extend(js_string(Some(x))?);
                }
            }
            Ok(out)
        }
        other => Ok(jsx::to_js_string(other)),
    }
}

/// `a > b` (ToPrimitive may throw as `String` does).
fn gt(a: Option<&Jv>, b: Option<&Jv>) -> R<bool> {
    for v in [a, b] {
        if matches!(v, Some(Jv::Obj(_)) | Some(Jv::Arr(_))) {
            js_string(v)?;
        }
    }
    Ok(jsx::gt(a, b))
}

/// `Date.parse(v)` (`None` = NaN).
fn parse(ask: &mut Ask, v: Option<&Jv>) -> R<Option<f64>> {
    match v {
        Some(Jv::Str(s)) => Ok(ask.date_parse(s)),
        other => {
            let s = js_string(other)?;
            Ok(ask.date_parse(&s))
        }
    }
}

/// `Math.min(a, b)` (NaN wins).
fn min(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() { f64::NAN } else { a.min(b) }
}

/// The `nowMs` argument as the adapter hands it (absent = `Date.now()`):
/// a number, the non-finite ones as text; `null`/a boolean as the number
/// JavaScript's `+` makes of them.
fn now_ms(v: Option<Jv>, clock: f64) -> Run<f64> {
    Ok(match v {
        None => clock,
        Some(Jv::Num(n)) => n,
        Some(Jv::Null) => 0.0,
        Some(Jv::Bool(b)) => b as u8 as f64,
        Some(Jv::Str(s)) if s == crate::jsv::jv::u16s("NaN") => f64::NAN,
        Some(Jv::Str(s)) if s == crate::jsv::jv::u16s("Infinity") => f64::INFINITY,
        Some(Jv::Str(s)) if s == crate::jsv::jv::u16s("-Infinity") => f64::NEG_INFINITY,
        Some(_) => return Err(crate::cards::house::bad("house sync: `nowMs` is no number".into()).into()),
    })
}

/// `new Date(ms).toISOString()` over the whole date range (years beyond
/// 0000–9999 as `±YYYYYY`); outside it JavaScript's `RangeError`, here a
/// plain error.
fn iso(ms: f64) -> R<Jv> {
    if !(ms.abs() <= 8.64e15) {
        return Err(crate::cards::house::bad("house sync: RangeError: Invalid time value".into()));
    }
    let ms = ms.trunc() as i64;
    let (days, rest) = (ms.div_euclid(86_400_000), ms.rem_euclid(86_400_000));
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    let year = if (0..=9999).contains(&y) {
        format!("{y:04}")
    } else if y < 0 {
        format!("-{:06}", -y)
    } else {
        format!("+{y:06}")
    };
    Ok(Jv::s(&format!(
        "{year}-{m:02}-{d:02}T{:02}:{:02}:{:02}.{:03}Z",
        rest / 3_600_000,
        rest / 60_000 % 60,
        rest / 1000 % 60,
        rest % 1000
    )))
}

// ── Map/Set keys ───────────────────────────────────────────────────────────

/// A `Map` key: a primitive by value (SameValueZero), an object by the one
/// read it came from.
#[derive(Clone)]
enum Key {
    Prim(Option<Jv>),
    Own(usize),
}

impl Key {
    fn eq(&self, o: &Key) -> bool {
        match (self, o) {
            (Key::Prim(a), Key::Prim(b)) => same(a.as_ref(), b.as_ref()),
            (Key::Own(a), Key::Own(b)) => a == b,
            _ => false,
        }
    }
}

/// A `Map` in insertion order.
#[derive(Default)]
struct OMap {
    entries: Vec<(Key, Jv)>,
    serial: usize,
}

impl OMap {
    /// The key of an `id` read once.
    fn key(&mut self, id: Option<Jv>) -> Key {
        match id {
            Some(Jv::Obj(_)) | Some(Jv::Arr(_)) => {
                self.serial += 1;
                Key::Own(self.serial)
            }
            other => Key::Prim(other),
        }
    }

    fn get(&self, k: &Key) -> Option<&Jv> {
        self.entries.iter().find(|(x, _)| x.eq(k)).map(|(_, v)| v)
    }

    fn set(&mut self, k: Key, v: Jv) {
        match self.entries.iter_mut().find(|(x, _)| x.eq(&k)) {
            Some(slot) => slot.1 = v,
            None => self.entries.push((k, v)),
        }
    }

    fn values(self) -> Vec<Jv> {
        self.entries.into_iter().map(|(_, v)| v).collect()
    }
}

/// `Array.from(new Set(items))`.
fn uniq(items: Vec<Jv>) -> Vec<Jv> {
    let mut out: Vec<Jv> = Vec::new();
    for x in items {
        if !out.iter().any(|y| y.strict_eq(&x)) {
            out.push(x);
        }
    }
    out
}

/// `list.sort((a, b) => (a.createdAt ?? "").localeCompare(b.createdAt ?? ""))`,
/// with `newest_first` the comparison the other way round. The receiver
/// must be a text (anything else has no `localeCompare`: TypeError); the
/// argument is made a text first.
fn by_created(ask: &mut Ask, list: Vec<Jv>, newest_first: bool) -> Run<Vec<Jv>> {
    if list.len() < 2 {
        return Ok(list);
    }
    let mut this: Vec<Option<U16>> = Vec::new();
    let mut that: Vec<R<U16>> = Vec::new();
    for v in &list {
        let c = match dot(Some(v), "createdAt")? {
            None | Some(Jv::Null) => Jv::Str(Vec::new()),
            Some(c) => c,
        };
        this.push(c.as_str().map(<[u16]>::to_vec));
        that.push(js_string(Some(&c)));
    }
    let texts: Vec<U16> = this.iter().flatten().cloned().chain(that.iter().filter_map(|t| t.as_ref().ok().cloned())).collect();
    let ranks = ask.collation(&texts);
    let mut idx: Vec<Jv> = (0..list.len()).map(|i| Jv::Num(i as f64)).collect();
    let mut failed = false;
    let at = |v: &Jv| match v {
        Jv::Num(n) => *n as usize,
        _ => unreachable!("indices only"),
    };
    jsx::v8_sort(&mut idx, &mut |a, b| {
        if failed {
            return false;
        }
        let (i, j) = if newest_first { (at(b), at(a)) } else { (at(a), at(b)) };
        match (&this[i], &that[j]) {
            (Some(x), Ok(y)) => Ask::compare(ranks.as_ref(), x, y) < 0,
            _ => {
                failed = true;
                false
            }
        }
    });
    if failed {
        return Err(Halt::Err(type_err()));
    }
    Ok(idx.iter().map(|i| list[at(i)].clone()).collect())
}

// ── posts ──────────────────────────────────────────────────────────────────

/// `mergeSpacePosts(local, remote)` (213b); `None` = unchanged.
fn posts(ask: &mut Ask, local: Option<&Jv>, remote: Option<&Jv>) -> Run<Option<Jv>> {
    let local = or_list(local.cloned());
    if empty(remote)? {
        return Ok(None);
    }
    let mut by = OMap::default();
    for p in iterate(&local)? {
        let k = by.key(dot(Some(&p), "id")?);
        by.set(k, p);
    }
    for r in iterate(remote.unwrap())? {
        let k = by.key(dot(Some(&r), "id")?);
        let l = match by.get(&k) {
            Some(l) if l.truthy() => l.clone(),
            _ => {
                by.set(k, r);
                continue;
            }
        };
        let mut votes = iterate(&or_list(dot(Some(&l), "upvotes")?))?;
        votes.extend(iterate(&or_list(dot(Some(&r), "upvotes")?))?);
        let votes = uniq(votes);
        let mut comments = OMap::default();
        for c in iterate(&or_list(dot(Some(&l), "comments")?))? {
            let ck = comments.key(dot(Some(&c), "id")?);
            comments.set(ck, c);
        }
        for c in iterate(&or_list(dot(Some(&r), "comments")?))? {
            let ck = comments.key(dot(Some(&c), "id")?);
            if comments.get(&ck).is_none() {
                comments.set(ck, c);
            }
        }
        let comments = by_created(ask, comments.values(), false)?;
        let (lr, rr) = (dot(Some(&l), "rsvp")?, dot(Some(&r), "rsvp")?);
        let rsvp = if truthy(lr.as_ref()) || truthy(rr.as_ref()) {
            let mut o = JsObject::new();
            for side in [lr, rr] {
                if let Some(v) = side.filter(|v| !matches!(v, Jv::Null)) {
                    for (k, x) in v.spread().iter() {
                        o.set(k, x.clone());
                    }
                }
            }
            Some(o)
        } else {
            None
        };
        let mut o = r.spread();
        o.set("upvotes", Jv::Arr(votes));
        o.set("comments", Jv::Arr(comments));
        if let Some(rsvp) = rsvp {
            o.set("rsvp", Jv::Obj(rsvp));
        }
        by.set(k, Jv::Obj(o));
    }
    Ok(Some(Jv::Arr(by_created(ask, by.values(), true)?)))
}

// ── posts on a not-newer sync (4009bc) ─────────────────────────────────────

/// A post's text id, when it is an object with one (`p && typeof p.id === "string"`).
fn post_id(p: &Jv) -> Option<U16> {
    match p {
        Jv::Obj(o) => match o.get("id") {
            Some(Jv::Str(id)) => Some(id.clone()),
            _ => None,
        },
        _ => None,
    }
}

/// `Array.isArray(p?.[k]) ? p[k].length : 0`.
fn list_len(p: Option<&Jv>, k: &str) -> usize {
    match p.and_then(|p| p.get(k)) {
        Some(Jv::Arr(a)) => a.len(),
        _ => 0,
    }
}

/// `postsGainedFromStaleSync(local, incoming, deletedRecord)` (4009bc): what a
/// not-newer sync adds — posts never held and not deleted, the likes and
/// comments that join a held post; a held post keeps its own fields.
/// `{posts, added, grew}`.
fn stale_gain(ask: &mut Ask, local: Option<Jv>, incoming: Option<&Jv>, deleted: Option<&Jv>) -> Run<Jv> {
    let local = or_list(local);
    let held_rows = iterate(&local)?;
    let mut held: Vec<(U16, Jv)> = Vec::new();
    for p in &held_rows {
        if let Some(id) = post_id(p) {
            match held.iter_mut().find(|(k, _)| *k == id) {
                Some(slot) => slot.1 = p.clone(),
                None => held.push((id, p.clone())),
            }
        }
    }
    let deleted = crate::cards::house::lists::set_of(deleted);
    let mut added: Vec<U16> = Vec::new();
    let mut take: Vec<Jv> = Vec::new();
    if let Some(Jv::Arr(rows)) = incoming {
        for r in rows {
            let Some(id) = post_id(r) else { continue };
            if deleted.contains(&id) {
                continue;
            }
            match held.iter().find(|(k, _)| *k == id) {
                None => {
                    if !added.contains(&id) {
                        added.push(id);
                    }
                    take.push(r.clone());
                }
                Some((_, l)) => {
                    // Only the add-only lists join; every other field stays the held one.
                    let mut o = l.spread();
                    let list = |k: &str| match r.get(k) {
                        Some(v @ Jv::Arr(_)) => v.clone(),
                        _ => Jv::Arr(Vec::new()),
                    };
                    o.set("upvotes", list("upvotes"));
                    o.set("comments", list("comments"));
                    take.push(Jv::Obj(o));
                }
            }
        }
    }
    let mut out = JsObject::new();
    if take.is_empty() {
        out.set("posts", Jv::Arr(held_rows));
        out.set("added", Jv::Arr(added.into_iter().map(Jv::Str).collect()));
        out.set("grew", Jv::Bool(false));
        return Ok(Jv::Obj(out));
    }
    let merged = posts(ask, Some(&local), Some(&Jv::Arr(take)))?.map(strip).unwrap_or(local);
    let after = iterate(&merged)?;
    let find = |id: &U16| after.iter().find(|p| post_id(p).as_ref() == Some(id));
    let grew = added.iter().any(|id| find(id).is_some())
        || held.iter().any(|(id, h)| {
            let a = find(id);
            list_len(a, "upvotes") > list_len(Some(h), "upvotes") || list_len(a, "comments") > list_len(Some(h), "comments")
        });
    let added: Vec<Jv> = added.iter().filter(|id| find(id).is_some()).cloned().map(Jv::Str).collect();
    out.set("posts", merged);
    out.set("added", Jv::Arr(added));
    out.set("grew", Jv::Bool(grew));
    Ok(Jv::Obj(out))
}

/// `ownPostsMissingIn(local, incoming, me, deletedRecord)` (4009bc): the ids
/// of posts `me` wrote that a newer sync lacks and that were not deleted here
/// (a stub counts as held).
fn own_missing(local: Option<Jv>, incoming: Option<&Jv>, me: Option<&Jv>, deleted: Option<&Jv>) -> Run<Jv> {
    if !truthy(me) {
        return Ok(Jv::Arr(Vec::new()));
    }
    let me = me.unwrap();
    let there: Vec<U16> = match incoming {
        Some(Jv::Arr(rows)) => rows.iter().filter_map(post_id).collect(),
        _ => Vec::new(),
    };
    let deleted = crate::cards::house::lists::set_of(deleted);
    let mut out = Vec::new();
    for p in iterate(&or_list(local))? {
        let Some(id) = post_id(&p) else { continue };
        if p.get("authorId").is_some_and(|a| a.strict_eq(me)) && !there.contains(&id) && !deleted.contains(&id) {
            out.push(Jv::Str(id));
        }
    }
    Ok(Jv::Arr(out))
}

// ── reports ────────────────────────────────────────────────────────────────

/// `mergeIncomingReports(local, remote, myDeviceId, members)` (2961at):
/// `{reports, added}`.
pub(crate) fn reports(local: Option<&Jv>, remote: Option<&Jv>, me: Option<&Jv>, members: Option<&Jv>) -> Run<Jv> {
    let mut by: Vec<(U16, Jv)> = Vec::new();
    for r in iterate(&or_list(local.cloned()))? {
        if !r.truthy() {
            continue;
        }
        if let Some(Jv::Str(id)) = dot(Some(&r), "id")? {
            match by.iter_mut().find(|(k, _)| *k == id) {
                Some(slot) => slot.1 = r,
                None => by.push((id, r)),
            }
        }
    }
    let mut fresh = Vec::new();
    if let Some(Jv::Arr(list)) = remote {
        for r in list {
            if !r.truthy() {
                continue;
            }
            let Some(Jv::Str(id)) = dot(Some(r), "id")? else { continue };
            if by.iter().any(|(k, _)| *k == id) {
                continue;
            }
            by.push((id, r.clone()));
            fresh.push(r.clone());
        }
    }
    let me = if truthy(me) { mb::find(members, me)? } else { None };
    let mine = |r: &Jv| -> R<bool> {
        let Some(me) = &me else { return Ok(true) };
        let target = dot(Some(r), "targetRoleId")?;
        Ok(target.is_some() && mb::has_role(me, target.as_ref())?)
    };
    let mut kept = Vec::new();
    for (_, r) in &by {
        if mine(r)? {
            kept.push(r.clone());
        }
    }
    let mut added = Vec::new();
    for r in &fresh {
        if mine(r)? {
            added.push(r.clone());
        }
    }
    let mut o = JsObject::new();
    o.set("reports", Jv::Arr(kept));
    o.set("added", Jv::Arr(added));
    Ok(Jv::Obj(o))
}

// ── channels ───────────────────────────────────────────────────────────────

/// What `laterChannelActivity` gave: the local value itself, or a new text.
enum Later {
    Local,
    New(Jv),
}

/// `laterChannelActivity(local, incoming, nowMs)`.
fn later(ask: &mut Ask, local: Option<Jv>, incoming: Option<Jv>, now: f64) -> Run<Later> {
    let Some(Jv::Str(s)) = &incoming else { return Ok(Later::Local) };
    if s.len() > 40 {
        return Ok(Later::Local);
    }
    let Some(t) = ask.date_parse(s) else { return Ok(Later::Local) };
    let cap = now + SKEW_MS;
    let inc = if t > cap { iso(cap)? } else { Jv::Str(s.clone()) };
    let l = if truthy(local.as_ref()) { parse(ask, local.as_ref())? } else { None };
    if let Some(l) = l {
        if l >= min(t, cap) {
            return Ok(Later::Local);
        }
    }
    Ok(Later::New(inc))
}

/// `laterChannelActivity` as the value it returns.
fn later_value(ask: &mut Ask, local: Option<Jv>, incoming: Option<Jv>, now: f64) -> Run<Option<Jv>> {
    Ok(match later(ask, local.clone(), incoming, now)? {
        Later::Local => local,
        Later::New(v) => Some(v),
    })
}

/// An author's device id on the wire is no longer than this.
const HEARD_BY_MAX: usize = 128;

/// What a member says of the channel's newest post (7197k). It stands beside
/// `lastMessageTime`, which is the time of a post THIS device has: `heardAt`,
/// only forwards and only beyond that one, with its author in `heardBy` when
/// the wire names one.
fn hear(ask: &mut Ask, o: &mut JsObject<Jv>, r: &Jv, now: f64) -> Run<bool> {
    let wire = dot(Some(r), "lastMessageTime")?;
    let by = match dot(Some(r), "lastMessageBy")? {
        Some(Jv::Str(s)) if !s.is_empty() && s.len() <= HEARD_BY_MAX => Some(Jv::Str(s)),
        _ => None,
    };
    if matches!(later(ask, o.get("lastMessageTime").cloned(), wire.clone(), now)?, Later::Local) {
        return Ok(false);
    }
    let held = o.get("heardAt").cloned();
    match later(ask, held.clone(), wire.clone(), now)? {
        Later::New(t) => {
            // One form, so two stamps compare as text (`mb::newest_post`).
            let at = match parse(ask, Some(&t))? {
                Some(ms) => iso(ms)?,
                None => return Ok(false),
            };
            o.set("heardAt", at);
            match by {
                Some(b) => o.set("heardBy", b),
                None => {
                    o.remove("heardBy");
                }
            }
            Ok(true)
        }
        // The same post again, now from an app that names its author.
        Later::Local if by.is_some() && same(held.as_ref(), wire.as_ref()) && !truthy(o.get("heardBy")) => {
            o.set("heardBy", by.unwrap());
            Ok(true)
        }
        Later::Local => Ok(false),
    }
}

/// `mergeSpaceChannels(local, remote, nowMs)` (237g); `None` = unchanged.
fn channels(ask: &mut Ask, local: Option<&Jv>, remote: Option<&Jv>, now: f64) -> Run<Option<Jv>> {
    let local = or_list(local.cloned());
    if empty(remote)? {
        return Ok(None);
    }
    let mut by = OMap::default();
    for c in iterate(&local)? {
        let k = by.key(field(Some(&c), "id")?);
        by.set(k, c);
    }
    for r in iterate(remote.unwrap())? {
        let k = by.key(dot(Some(&r), "id")?);
        let l = by.get(&k).cloned();
        let mut rest = r.spread();
        // Of the posts this device has, the wire says nothing.
        for k in ["lastMessage", "lastMessageTime", "lastMessageBy", "heardAt", "heardBy"] {
            rest.remove(k);
        }
        let o = match l {
            Some(l) if l.truthy() => {
                let mut o = l.spread();
                for (k, v) in rest.iter() {
                    o.set(k, v.clone());
                }
                o.set("lastMessage", or_undef(field(Some(&l), "lastMessage")?));
                o.set("unreadCount", or_undef(field(Some(&l), "unreadCount")?));
                hear(ask, &mut o, &r, now)?;
                o
            }
            _ => {
                let unread = match dot(Some(&r), "unreadCount")? {
                    Some(Jv::Num(n)) => Jv::Num(n),
                    _ => Jv::Num(0.0),
                };
                rest.set("unreadCount", unread);
                hear(ask, &mut rest, &r, now)?;
                rest
            }
        };
        by.set(k, Jv::Obj(o));
    }
    Ok(Some(Jv::Arr(by.values())))
}

/// `mergeChannelActivityOnly(local, remote, nowMs)`; `None` = unchanged.
fn activity(ask: &mut Ask, local: Option<&Jv>, remote: Option<&Jv>, now: f64) -> Run<Option<Jv>> {
    let local = or_list(local.cloned());
    if empty(remote)? {
        return Ok(None);
    }
    let mut inc: Vec<(U16, Jv)> = Vec::new();
    for r in iterate(remote.unwrap())? {
        if !r.truthy() {
            continue;
        }
        if let Some(Jv::Str(id)) = dot(Some(&r), "id")? {
            match inc.iter_mut().find(|(k, _)| *k == id) {
                Some(slot) => slot.1 = r,
                None => inc.push((id, r)),
            }
        }
    }
    let mut out = Vec::new();
    for c in mb::elements(Some(&local))? {
        let hit = match field(Some(c), "id")? {
            Some(Jv::Str(id)) => inc.iter().find(|(k, _)| *k == id).map(|(_, r)| r.clone()),
            _ => None,
        };
        let Some(r) = hit else {
            out.push(c.clone());
            continue;
        };
        let mut o = c.spread();
        out.push(if hear(ask, &mut o, &r, now)? { Jv::Obj(o) } else { c.clone() });
    }
    Ok(Some(Jv::Arr(out)))
}

/// `mergeRoomChannelActivityOnly(local, remote, nowMs)`; `None` = unchanged.
fn room_activity(ask: &mut Ask, local: Option<&Jv>, remote: Option<&Jv>, now: f64) -> Run<Option<Jv>> {
    let local = or_list(local.cloned());
    if empty(remote)? {
        return Ok(None);
    }
    let mut inc: Vec<(U16, Jv)> = Vec::new();
    for r in iterate(remote.unwrap())? {
        if !r.truthy() {
            continue;
        }
        let Some(Jv::Str(id)) = dot(Some(&r), "id")? else { continue };
        let chans = dot(Some(&r), "channels")?;
        if let Some(c @ Jv::Arr(_)) = chans {
            match inc.iter_mut().find(|(k, _)| *k == id) {
                Some(slot) => slot.1 = c,
                None => inc.push((id, c)),
            }
        }
    }
    let mut out = Vec::new();
    for room in mb::elements(Some(&local))? {
        let rc = match field(Some(room), "id")? {
            Some(Jv::Str(id)) => inc.iter().find(|(k, _)| *k == id).map(|(_, c)| c.clone()),
            _ => None,
        };
        let Some(rc) = rc else {
            out.push(room.clone());
            continue;
        };
        let own = field(Some(room), "channels")?;
        let merged = match activity(ask, own.as_ref(), Some(&rc), now)? {
            Some(m) => m,
            None => or_list(own),
        };
        let mut o = room.spread();
        o.set("channels", merged);
        out.push(Jv::Obj(o));
    }
    Ok(Some(Jv::Arr(out)))
}

// ── rooms ──────────────────────────────────────────────────────────────────

/// `mergeRoomCloudFolder(localSr, rSr)` (2949r): `cloudFolderId`,
/// `cloudFolderSetAt` (`None` = `undefined`).
fn cloud_folder(ask: &mut Ask, clock: f64, l: &Jv, r: &Jv) -> Run<(Option<Jv>, Option<Jv>)> {
    let mut at = |x: &Jv| -> Run<f64> {
        let v = field(Some(x), "cloudFolderSetAt")?;
        let t = if truthy(v.as_ref()) { parse(ask, v.as_ref())? } else { None };
        Ok(match t {
            Some(t) => t.min(clock + SKEW_MS),
            None => -1.0,
        })
    };
    let (lt, rt) = (at(l)?, at(r)?);
    let (lid, rid) = (field(Some(l), "cloudFolderId")?, field(Some(r), "cloudFolderId")?);
    if lt < 0.0 && rt < 0.0 {
        return Ok((if nullish(rid.as_ref()) { lid } else { rid }, None));
    }
    let blank = Jv::Str(Vec::new());
    let take_remote = rt > lt || (rt == lt && gt(Some(rid.as_ref().filter(|v| !matches!(v, Jv::Null)).unwrap_or(&blank)), Some(lid.as_ref().filter(|v| !matches!(v, Jv::Null)).unwrap_or(&blank)))?);
    let src = if take_remote { r } else { l };
    let id = field(Some(src), "cloudFolderId")?.filter(Jv::truthy);
    Ok((id, field(Some(src), "cloudFolderSetAt")?))
}

/// `mergeSpaceRooms(local, remote)` (237g/524bx); `None` = unchanged.
fn rooms(ask: &mut Ask, clock: f64, local: Option<&Jv>, remote: Option<&Jv>) -> Run<Option<Jv>> {
    let local = or_list(local.cloned());
    if empty(remote)? {
        return Ok(None);
    }
    let mut merged = iterate(&local)?;
    for r in iterate(remote.unwrap())? {
        let mut li = None;
        for (i, s) in merged.iter().enumerate() {
            let sid = field(Some(s), "id")?;
            let rid = dot(Some(&r), "id")?;
            if same(sid.as_ref(), rid.as_ref()) {
                li = Some(i);
                break;
            }
        }
        let Some(li) = li else {
            merged.push(r);
            continue;
        };
        let l = merged[li].clone();
        let l_created = field(Some(&l), "createdAt")?;
        let use_remote = !truthy(l_created.as_ref()) || gt(dot(Some(&r), "createdAt")?.as_ref(), l_created.as_ref())?;
        let mut ids = iterate(&or_list(field(Some(&l), "memberIds")?))?;
        ids.extend(iterate(&or_list(dot(Some(&r), "memberIds")?))?);
        let ids = uniq(ids);
        let own = field(Some(&l), "channels")?;
        let chans = match channels(ask, own.as_ref(), dot(Some(&r), "channels")?.as_ref(), clock)? {
            Some(c) => c,
            None => or_list(own),
        };
        let (cf_id, cf_at) = cloud_folder(ask, clock, &l, &r)?;
        let mut o = if use_remote { r.spread() } else { l.spread() };
        o.set("memberIds", Jv::Arr(ids));
        o.set("channels", chans);
        o.set("cloudFolderId", or_undef(cf_id));
        o.set("cloudFolderSetAt", or_undef(cf_at));
        merged[li] = Jv::Obj(o);
    }
    Ok(Some(Jv::Arr(merged)))
}

// ── deletions ──────────────────────────────────────────────────────────────

/// `typeof v === "number" && Number.isSafeInteger(v) && v >= 0`.
fn known(v: Option<&Jv>) -> Option<f64> {
    match v {
        Some(Jv::Num(n)) if n.is_finite() && n.fract() == 0.0 && n.abs() <= 9_007_199_254_740_991.0 && *n >= 0.0 => Some(*n),
        _ => None,
    }
}

/// `listDeletionGate(args)` (2957bk): `{channels, rooms, seen}`.
fn gate(args: Option<&Jv>) -> Run<Jv> {
    let inc = dot(args, "incomingVersion")?;
    let mut o = JsObject::new();
    let Some(inc) = known(inc.as_ref()) else {
        o.set("channels", Jv::Bool(false));
        o.set("rooms", Jv::Bool(false));
        if let Some(seen) = dot(args, "seen")? {
            o.set("seen", seen);
        }
        return Ok(Jv::Obj(o));
    };
    let seen = dot(args, "seen")?;
    let (prev_ch, prev_rooms) = (opt(seen.as_ref(), "channels")?, opt(seen.as_ref(), "rooms")?);
    let (may_ch, may_rooms) = (dot(args, "mayChannels")?, dot(args, "mayRooms")?);
    let bump = |may: &Option<Jv>, prev: &Option<Jv>| -> Option<f64> {
        let k = known(prev.as_ref());
        if truthy(may.as_ref()) { Some(k.unwrap_or(0.0).max(inc)) } else { k }
    };
    let (ch, rooms) = (bump(&may_ch, &prev_ch), bump(&may_rooms, &prev_rooms));
    let local = dot(args, "localVersion")?;
    let open = |may: &Option<Jv>, floor: &Option<Jv>| -> R<bool> {
        if !truthy(may.as_ref()) || matches!(local, Some(Jv::Null)) {
            return Ok(false);
        }
        let f = match known(floor.as_ref()) {
            Some(f) => Some(Jv::Num(f)),
            None => local.clone(),
        };
        gt(Some(&Jv::Num(inc)), f.as_ref())
    };
    o.set("channels", Jv::Bool(open(&may_ch, &prev_ch)?));
    o.set("rooms", Jv::Bool(open(&may_rooms, &prev_rooms)?));
    if ch.is_some() || rooms.is_some() {
        let mut s = JsObject::new();
        if let Some(c) = ch {
            s.set("channels", Jv::Num(c));
        }
        if let Some(r) = rooms {
            s.set("rooms", Jv::Num(r));
        }
        o.set("seen", Jv::Obj(s));
    }
    Ok(Jv::Obj(o))
}

/// The text ids of a list's entries (`x?.id`), or `None` for no list.
fn ids_of(list: Option<&Jv>) -> R<Option<Vec<U16>>> {
    let Some(Jv::Arr(a)) = list else { return Ok(None) };
    let mut out = Vec::new();
    for x in a {
        if let Some(Jv::Str(id)) = opt(Some(x), "id")? {
            out.push(id);
        }
    }
    Ok(Some(out))
}

/// A room or channel id as the web's `Set` held it: a primitive by value.
/// An object id is never found again: the sender's filtered copies come
/// back from the core's own filter (`filterRoomsForRecipient` is an adapter
/// since 4007a), whose objects are new.
fn held(id: Option<Jv>) -> Option<Option<Jv>> {
    if matches!(id, Some(Jv::Obj(_)) | Some(Jv::Arr(_))) { None } else { Some(id) }
}

fn has_held(set: &[Option<Jv>], id: &Option<Option<Jv>>) -> bool {
    match id {
        Some(k) => set.iter().any(|x| same(x.as_ref(), k.as_ref())),
        None => false,
    }
}

/// `channelsRemovedBySync(args)` (2957): the channel ids (once each) and room
/// ids the authoritative sync deleted here.
fn removed(ask: &mut Ask, args: Option<&Jv>, now: f64) -> Run<(Vec<Jv>, Vec<Jv>)> {
    let none = Ok((Vec::new(), Vec::new()));
    let me = dot(args, "myDeviceId")?;
    let incoming_members = dot(args, "incomingMembers")?;
    let Some(Jv::Arr(all)) = (if truthy(me.as_ref()) { incoming_members } else { None }) else { return none };
    let mut members = Vec::new();
    for m in all {
        if matches!(m, Jv::Obj(_)) && matches!(dot(Some(&m), "deviceId")?, Some(Jv::Str(_))) {
            members.push(m);
        }
    }
    let members = Jv::Arr(members);
    if mb::find(Some(&members), me.as_ref())?.is_none() {
        return none;
    }
    let at = dot(args, "senderChangedAt")?;
    let changed = if truthy(at.as_ref()) { parse(ask, at.as_ref())? } else { None };
    let Some(changed) = changed else { return none };
    let cut = min(changed, now);
    let before = |ask: &mut Ask, v: Option<Jv>| -> bool {
        match v {
            Some(Jv::Str(s)) => ask.date_parse(&s).is_some_and(|t| t <= cut),
            _ => false,
        }
    };
    let mut channel_ids: Vec<Jv> = Vec::new();
    let mut room_ids: Vec<Jv> = Vec::new();
    let inc_ch = if truthy(dot(args, "channelsAuthoritative")?.as_ref()) { ids_of(dot(args, "incomingChannels")?.as_ref())? } else { None };
    if let Some(inc_ch) = inc_ch {
        for ch in iterate(&or_list(dot(args, "localChannels")?))? {
            let id = opt(Some(&ch), "id")?;
            if !truthy(id.as_ref()) || matches!(&id, Some(Jv::Str(s)) if inc_ch.contains(s)) || !before(ask, dot(Some(&ch), "createdAt")?) {
                continue;
            }
            let sent = audience::channels(Some(&Jv::Arr(vec![ch.clone()])), me.as_ref(), Some(&members))?;
            if matches!(&sent, Jv::Arr(a) if a.is_empty()) {
                continue;
            }
            channel_ids.push(id.unwrap());
        }
    }
    let inc_rooms_list = dot(args, "incomingRooms")?;
    let inc_rooms = if truthy(dot(args, "roomsAuthoritative")?.as_ref()) { ids_of(inc_rooms_list.as_ref())? } else { None };
    let local_rooms = or_list(dot(args, "localRooms")?);
    if let Some(inc_rooms) = inc_rooms {
        if truthy(dot(Some(&local_rooms), "length")?.as_ref()) {
            let local = iterate(&local_rooms)?;
            let founder = dot(args, "founderId")?;
            let visible = audience::rooms(Some(&Jv::Arr(local.clone())), me.as_ref(), Some(&members), founder.as_ref())?;
            let visible = match visible {
                Jv::Arr(v) => v,
                _ => Vec::new(),
            };
            let mut would_send: Vec<Option<Jv>> = Vec::new();
            let mut sent_channels: Vec<(Option<Jv>, Vec<Option<Jv>>)> = Vec::new();
            for v in &visible {
                let Some(key) = held(dot(Some(v), "id")?) else { continue };
                would_send.push(key.clone());
                let mut chans = Vec::new();
                for c in iterate(&or_list(dot(Some(v), "channels")?))? {
                    if let Some(k) = held(dot(Some(&c), "id")?) {
                        chans.push(k);
                    }
                }
                match sent_channels.iter_mut().find(|(k, _)| same(k.as_ref(), key.as_ref())) {
                    Some(slot) => slot.1 = chans,
                    None => sent_channels.push((key, chans)),
                }
            }
            // Channel ids per incoming room (the last entry of an id wins).
            let mut inc_room_channels: Vec<(U16, Option<Vec<U16>>)> = Vec::new();
            if let Some(Jv::Arr(list)) = &inc_rooms_list {
                for r in list {
                    if let Some(Jv::Str(id)) = opt(Some(r), "id")? {
                        let ids = ids_of(dot(Some(r), "channels")?.as_ref())?;
                        match inc_room_channels.iter_mut().find(|(k, _)| *k == id) {
                            Some(slot) => slot.1 = ids,
                            None => inc_room_channels.push((id, ids)),
                        }
                    }
                }
            }
            for room in &local {
                let id = opt(Some(room), "id")?;
                if !truthy(id.as_ref()) {
                    continue;
                }
                if !has_held(&would_send, &held(id.clone())) {
                    continue;
                }
                if let Some(Jv::Str(s)) = &id {
                    if inc_rooms.contains(s) {
                        let inc_channels = inc_room_channels.iter().find(|(k, _)| k == s).and_then(|(_, c)| c.clone());
                        let Some(inc_channels) = inc_channels else { continue };
                        let sent = sent_channels.iter().find(|(k, _)| same(k.as_ref(), id.as_ref())).map(|(_, c)| c.clone());
                        for ch in iterate(&or_list(dot(Some(room), "channels")?))? {
                            let cid = opt(Some(&ch), "id")?;
                            if !truthy(cid.as_ref()) || matches!(&cid, Some(Jv::Str(c)) if inc_channels.contains(c)) {
                                continue;
                            }
                            if !sent.as_ref().is_some_and(|s| has_held(s, &held(cid.clone()))) || !before(ask, dot(Some(&ch), "createdAt")?) {
                                continue;
                            }
                            channel_ids.push(cid.unwrap());
                        }
                        continue;
                    }
                }
                if !before(ask, dot(Some(room), "createdAt")?) {
                    continue;
                }
                room_ids.push(id.unwrap());
                for ch in iterate(&or_list(dot(Some(room), "channels")?))? {
                    if let Some(cid) = opt(Some(&ch), "id")?.filter(Jv::truthy) {
                        channel_ids.push(cid);
                    }
                }
            }
        }
    }
    Ok((uniq(channel_ids), room_ids))
}

/// `syncLeavesDeletionsOpen(args)` (2957bu).
fn leaves_open(ask: &mut Ask, args: Option<&Jv>, now: f64) -> Run<bool> {
    let newer = dot(args, "strictlyNewer")?;
    let (may_ch, may_rooms) = (dot(args, "mayChannels")?, dot(args, "mayRooms")?);
    if !truthy(newer.as_ref()) || (truthy(may_ch.as_ref()) && truthy(may_rooms.as_ref())) {
        return Ok(false);
    }
    let mut o = args.map(Jv::spread).unwrap_or_default();
    o.set("channelsAuthoritative", Jv::Bool(!truthy(may_ch.as_ref())));
    o.set("roomsAuthoritative", Jv::Bool(!truthy(may_rooms.as_ref())));
    let (ch, rooms) = removed(ask, Some(&Jv::Obj(o)), now)?;
    Ok(ch.len() + rooms.len() > 0)
}
