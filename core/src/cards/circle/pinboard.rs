//! Pinnwand (11.18), moved from `src/app/lib/pinboard.ts`: pinned notes and
//! links of a group, an area of its OWN — expressly NOT in the chat (Aras).
//! Entries travel only P2P to the group's members (like moments and the
//! area switches), lie locally, never on the server — no index either. An
//! entry belongs to exactly ONE group (`groupId`); LWW over `updatedAt` per
//! entry. Removing is a `deleted` mark (LWW), so a late outbox packet cannot
//! bring a removed entry back.
//!
//! What lives here: the record `aregoland_pinboard` (read through the shelf,
//! written whole with the cap of 2950c), the cleaning of an entry from the
//! wire, the readers, the own writers, the merge with the member rule, and
//! the questions the receipt asks (refused / covered).
//!
//! What stays on the web (`pinboard.ts`): the events, the ids
//! (`crypto.getRandomValues`), whether a link is `http:`/`https:` (WHATWG
//! `new URL` — the adapter hands over its answer for the link it reads), the
//! distributor's pot (upsert / removal notes, the `applyingSynced` guard),
//! the outgoing wire form (own-name gate) and its send event, the group's
//! member list (the group store is not in the core yet — an input), and the
//! pending queues per line (the receipt queue layer).

use serde_json::{json, Value};

use super::area::{self, AreaStore};
use super::ask::{Ask, Run};
use super::stamp;
use crate::cards::cooking::jsx::{self, Lit};
use crate::doors::keys;
use crate::jsv::jv::{u16s, Jv};
use crate::jsv::text;
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

/// The cap of the local store (2950c). Trimmed are removal marks first, and
/// an OWN new entry above the cap is refused instead of silently pushing
/// another one out ([`add`]).
const CAP: usize = 300;
/// Wire limits of an entry (2950c) — the same as the compose sheet's.
const TEXT_MAX: usize = 2000;

fn store() -> AreaStore {
    AreaStore { key: keys::AREGOLAND_PINBOARD, cap: CAP, mark_stamp: "updatedAt" }
}

#[derive(Debug, Clone)]
pub enum PinboardQuery {
    /// `readAll()` (JSON text) — the distributor's state and backfill.
    List,
    /// `loadPinboardEntries(groupId)` (JSON text).
    Load { group_id: String },
    /// `pinboardCount(groupId)`.
    Count { group_id: String },
    /// `isPinboardEntryRefused(incoming)`.
    Refused { incoming: Option<String>, answers: Option<Value> },
    /// `isPinboardEntryCovered(incoming)`.
    Covered { incoming: Option<String>, answers: Option<Value> },
}

#[derive(Debug, Clone)]
pub enum PinboardAction {
    /// `addOwnPinboardEntry` after the adapter's link check, with its id.
    /// `input` / `me`: the members the code reads, each JSON text or `null`;
    /// `audience` the members ticked in „… zuweisen" (4115t, JSON text,
    /// absent = the whole group).
    Add { group_id: String, id: String, text: Option<String>, link: Option<String>, photo_id: Option<String>, photo_mime: Option<String>, device_id: Option<String>, name: Option<String>, audience: Option<String>, answers: Option<Value> },
    /// `removeOwnPinboardEntry(id)`.
    Remove { id: String, answers: Option<Value> },
    /// `applyReceivedPinboardEntry(incoming, peer)` (`peer` set; `members`:
    /// the group's member device ids as JSON text or `null`) and
    /// `applySyncedPinboardEntry(incoming)` (no peer). `link`: the web's
    /// `safePinboardLink(incoming.link)`.
    Merge { incoming: Option<String>, link: Option<String>, peer: Option<String>, members: Vec<Option<String>>, answers: Option<Value> },
    /// The record half of `removeGroupPinboardLocal(groupId)`.
    RemoveGroup { group_id: String, answers: Option<Value> },
    /// The record half of `moveGroupPinboardLocal(from, to)`.
    Move { from: String, to: String, answers: Option<Value> },
    /// `dropEntryLocal(id)` — a removal note from my own device.
    Drop { id: Option<String>, answers: Option<Value> },
}

fn texts(m: &mut Members, k: &str) -> Result<Vec<Option<String>>, String> {
    m.list(k)?
        .into_iter()
        .map(|v| match v {
            Value::Null => Ok(None),
            Value::String(s) => Ok(Some(s)),
            _ => Err(format!("pinboard: `{k}` holds no JSON text")),
        })
        .collect()
}

impl PinboardQuery {
    pub fn parse(v: Value) -> Result<PinboardQuery, String> {
        let (q, mut m) = Members::tagged(v, "q", "pinboard question")?;
        let q = match q.as_str() {
            "list" => PinboardQuery::List,
            "load" => PinboardQuery::Load { group_id: m.string("groupId")? },
            "count" => PinboardQuery::Count { group_id: m.string("groupId")? },
            "refused" => PinboardQuery::Refused { incoming: m.opt_string("incoming")?, answers: m.value("answers") },
            "covered" => PinboardQuery::Covered { incoming: m.opt_string("incoming")?, answers: m.value("answers") },
            other => return Err(format!("pinboard question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(q)
    }
}

impl PinboardAction {
    pub fn parse(v: Value) -> Result<PinboardAction, String> {
        let (op, mut m) = Members::tagged(v, "op", "pinboard action")?;
        let a = match op.as_str() {
            "add" => PinboardAction::Add {
                group_id: m.string("groupId")?,
                id: m.string("id")?,
                text: m.opt_string("text")?,
                link: m.opt_string("link")?,
                photo_id: m.opt_string("photoId")?,
                photo_mime: m.opt_string("photoMime")?,
                device_id: m.opt_string("deviceId")?,
                name: m.opt_string("name")?,
                audience: m.opt_string("audience")?,
                answers: m.value("answers"),
            },
            "remove" => PinboardAction::Remove { id: m.string("id")?, answers: m.value("answers") },
            "merge" => PinboardAction::Merge {
                incoming: m.opt_string("incoming")?,
                link: m.opt_string("link")?,
                peer: m.opt_string("peer")?,
                members: texts(&mut m, "members")?,
                answers: m.value("answers"),
            },
            "removeGroup" => PinboardAction::RemoveGroup { group_id: m.string("groupId")?, answers: m.value("answers") },
            "move" => PinboardAction::Move { from: m.string("from")?, to: m.string("to")?, answers: m.value("answers") },
            "drop" => PinboardAction::Drop { id: m.opt_string("id")?, answers: m.value("answers") },
            other => return Err(format!("pinboard action: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(a)
    }
}

fn now_of(cx: &Context) -> f64 {
    cx.clock.now() as f64
}

/// `orderOf(e)`: a finite sort number — a `NaN` from the wire would tear
/// `Math.max` along (2950c).
fn order_of(e: Option<&Jv>) -> f64 {
    match jsx::get(e, "order") {
        Some(Jv::Num(n)) if n.is_finite() => *n,
        _ => 0.0,
    }
}

/// `sanitizeEntry(raw)` (2950c): an entry from the wire (or from my own
/// device) in its stored form — only known members, text/name/link bounded,
/// the link only http/https (`link`: the web's answer), the sort number
/// finite, the stamp valid and not too far ahead, the audience (4115t) a
/// list of member ids or absent. `None` = unusable.
fn sanitize(ask: &mut Ask, raw: Option<&Jv>, link: Option<Jv>, now: f64) -> Option<Lit> {
    let e = match raw {
        Some(e @ (Jv::Obj(_) | Jv::Arr(_))) => e,
        _ => return None,
    };
    let f = |k: &str| jsx::get(Some(e), k);
    if !area::id_ok(f("id")) {
        return None;
    }
    if !matches!(f("groupId"), Some(Jv::Str(s)) if !s.is_empty()) || !matches!(f("authorDeviceId"), Some(Jv::Str(s)) if !s.is_empty()) {
        return None;
    }
    if !stamp::acceptable(ask, f("updatedAt"), now) {
        return None;
    }
    let audience = area::audience(f("audience")).ok()?;
    let text = match f("text") {
        Some(Jv::Str(s)) => Some(area::cut(s, TEXT_MAX)),
        _ => None,
    };
    let mut o = Lit::new();
    o.set("id", f("id").cloned());
    o.set("groupId", f("groupId").cloned());
    o.set("authorDeviceId", f("authorDeviceId").cloned());
    o.set("authorName", Some(match f("authorName") {
        Some(Jv::Str(s)) => area::cut(s, area::NAME_MAX),
        _ => Jv::s(""),
    }));
    o.set("text", text.filter(Jv::truthy));
    o.set("link", link);
    o.set("photoId", match f("photoId") {
        Some(p @ Jv::Str(s)) if s.len() <= area::ID_MAX => Some(p.clone()),
        _ => None,
    });
    o.set("photoMime", match f("photoMime") {
        Some(p @ Jv::Str(s)) if s.starts_with(&u16s("image/")) => Some(p.clone()),
        _ => None,
    });
    o.set("order", Some(Jv::Num(order_of(Some(e)))));
    let created = if stamp::acceptable(ask, f("createdAt"), now) { f("createdAt") } else { f("updatedAt") };
    o.set("createdAt", created.cloned());
    o.set("updatedAt", f("updatedAt").cloned());
    o.set("deleted", matches!(f("deleted"), Some(Jv::Bool(true))).then_some(Jv::Bool(true)));
    o.set("audience", audience);
    Some(o)
}

/// `loadPinboardEntries(groupId)`: visible entries of a group, top/newest
/// first.
fn load(list: &[Jv], group_id: &str) -> Result<Vec<Jv>, CoreError> {
    let g = Jv::s(group_id);
    let mut out = Vec::new();
    for e in list {
        if area::in_group(e, &g)? && !jsx::truthy(jsx::get(Some(e), "deleted")) {
            out.push(e.clone());
        }
    }
    // `(orderOf(b) - orderOf(a)) || (a.createdAt < b.createdAt ? 1 : -1)`
    jsx::v8_sort(&mut out, &mut |a, b| {
        let d = order_of(Some(b)) - order_of(Some(a));
        let c = if d != 0.0 && !d.is_nan() { d } else if jsx::lt(jsx::get(Some(a), "createdAt"), jsx::get(Some(b), "createdAt")) { 1.0 } else { -1.0 };
        c < 0.0
    });
    Ok(out)
}

fn count(list: &[Jv], group_id: &str) -> Result<usize, CoreError> {
    let g = Jv::s(group_id);
    let mut n = 0;
    for e in list {
        if area::in_group(e, &g)? && !jsx::truthy(jsx::get(Some(e), "deleted")) {
            n += 1;
        }
    }
    Ok(n)
}

pub fn query(cx: &Context, q: PinboardQuery) -> Result<Value, CoreError> {
    let s = store();
    let now = now_of(cx);
    match q {
        PinboardQuery::List => Ok(Value::String(Jv::Arr(s.read(cx)).text())),
        PinboardQuery::Load { group_id } => Ok(Value::String(Jv::Arr(load(&s.read(cx), &group_id)?).text())),
        PinboardQuery::Count { group_id } => Ok(json!(count(&s.read(cx), &group_id)?)),
        PinboardQuery::Refused { incoming, answers } => {
            let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
            let r = refused(cx, &mut ask, area::value(incoming)?);
            ask.finish(r)
        }
        PinboardQuery::Covered { incoming, answers } => {
            let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
            let r = covered(cx, &mut ask, area::value(incoming)?, now);
            ask.finish(r)
        }
    }
}

/// `isPinboardEntryRefused` (2950c): can a member NEVER place this entry? It
/// carries the id of an entry that belongs here to ANOTHER author (account)
/// or another group. Sending it again changes nothing; the receipt says so.
fn refused(cx: &Context, ask: &mut Ask, incoming: Option<Jv>) -> Run<Value> {
    let list = store().read(cx);
    let id = jsx::get(incoming.as_ref(), "id");
    let Some(i) = area::find_index(&list, id)? else { return Ok(Value::Bool(false)) };
    let local = &list[i];
    let author = jsx::get(incoming.as_ref(), "authorDeviceId");
    if !local.truthy() || !matches!(author, Some(Jv::Str(_))) {
        return Ok(Value::Bool(false));
    }
    let other_group = !jsx::same(jsx::get(Some(local), "groupId"), jsx::get(incoming.as_ref(), "groupId"));
    Ok(Value::Bool(other_group || !ask.same_account(jsx::get(Some(local), "authorDeviceId"), author)))
}

/// `isPinboardEntryCovered` (1758l): does this device hold the state the
/// packet carries, or a newer one? The receipt question for a packet the
/// merge did not change: a duplicate or an older state is filed.
fn covered(cx: &Context, ask: &mut Ask, incoming: Option<Jv>, now: f64) -> Run<Value> {
    let list = store().read(cx);
    let id = jsx::get(incoming.as_ref(), "id");
    for e in &list {
        if !jsx::same(jsx::prop(Some(e), "id")?, id) {
            continue;
        }
        // `incoming.updatedAt` of a `null` incoming throws.
        let theirs = jsx::prop(incoming.as_ref(), "updatedAt")?;
        if stamp::ms(ask, jsx::get(Some(e), "updatedAt"), now) >= stamp::ms(ask, theirs, now) {
            return Ok(Value::Bool(true));
        }
    }
    Ok(Value::Bool(false))
}

pub fn act(cx: &Context, a: PinboardAction) -> Result<Value, CoreError> {
    let now = now_of(cx);
    let answers = match &a {
        PinboardAction::Add { answers, .. }
        | PinboardAction::Remove { answers, .. }
        | PinboardAction::Merge { answers, .. }
        | PinboardAction::RemoveGroup { answers, .. }
        | PinboardAction::Move { answers, .. }
        | PinboardAction::Drop { answers, .. } => answers.clone(),
    };
    let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
    let r = match a {
        PinboardAction::Add { group_id, id, text, link, photo_id, photo_mime, device_id, name, audience, .. } => {
            let input = [text, link, photo_id, photo_mime, device_id, name, audience].map(|t| area::value(t));
            match input {
                [Ok(text), Ok(link), Ok(photo_id), Ok(photo_mime), Ok(device_id), Ok(name), Ok(audience)] => add(cx, &mut ask, &group_id, id, [text, link, photo_id, photo_mime, device_id, name], audience.as_ref(), now),
                _ => Err(CoreError::Format("pinboard: the web handed over text that is not JSON".into()).into()),
            }
        }
        PinboardAction::Remove { id, .. } => remove(cx, &mut ask, &id, now),
        PinboardAction::Merge { incoming, link, peer, members, .. } => (|| {
            let incoming = area::value(incoming)?;
            let link = area::value(link)?;
            match peer {
                Some(peer) => {
                    let peer = area::value(Some(peer))?;
                    let members = members.into_iter().map(area::value).collect::<Result<Vec<_>, _>>()?;
                    received(cx, &mut ask, incoming, link, peer, &members, now)
                }
                None => merge(cx, &mut ask, incoming.as_ref(), link, false, now).map(|ok| json!({ "ok": ok, "placed": Value::Null })),
            }
        })(),
        PinboardAction::RemoveGroup { group_id, .. } => remove_group(cx, &mut ask, &group_id, now),
        PinboardAction::Move { from, to, .. } => move_group(cx, &mut ask, &from, &to, now),
        PinboardAction::Drop { id, .. } => (|| {
            let id = area::value(id)?;
            drop_entry(cx, &mut ask, id.as_ref(), now)
        })(),
    };
    ask.finish(r)
}

/// `addOwnPinboardEntry` — the wire form for the fan-out, `null` when not
/// stored. `[text, link, photoId, photoMime, me.deviceId, me.name]`; an
/// audience that is no list of member ids stores nothing (4115t).
fn add(cx: &Context, ask: &mut Ask, group_id: &str, id: String, input: [Option<Jv>; 6], audience: Option<&Jv>, now: f64) -> Run<Value> {
    let Ok(audience) = area::audience(audience) else { return Ok(Value::Null) };
    let s = store();
    let [text, link, photo_id, photo_mime, device_id, name] = input;
    let at = Jv::s(&crate::js::iso(now as i64));
    let list = s.read(cx);
    let existing = load(&list, group_id)?;
    let top = existing.iter().map(|e| order_of(Some(e))).fold(None, |m: Option<f64>, x| Some(m.map_or(x, |m| m.max(x)))).unwrap_or(0.0);
    // `input.x?.trim() || undefined` — a non-string throws, as `.trim` does.
    let trimmed = |v: Option<Jv>| -> Result<Option<Jv>, CoreError> {
        match v {
            None | Some(Jv::Null) => Ok(None),
            Some(Jv::Str(s)) => Ok(Some(Jv::Str(text::trim(&s).to_vec())).filter(Jv::truthy)),
            Some(_) => Err(jsx::type_err()),
        }
    };
    // The link is checked by the adapter first (`safePinboardLink`).
    let link = trimmed(link)?;
    let mut e = Lit::new();
    e.set("id", Some(Jv::Str(u16s(&id))));
    e.set("groupId", Some(Jv::s(group_id)));
    e.set("authorDeviceId", device_id);
    e.set("authorName", name);
    e.set("text", trimmed(text)?);
    e.set("link", link);
    e.set("photoId", photo_id);
    e.set("photoMime", photo_mime);
    e.set("order", Some(Jv::Num(top + 1.0)));
    e.set("createdAt", Some(at.clone()));
    e.set("updatedAt", Some(at));
    e.set("audience", audience);
    let mut all = list;
    // Above the cap nothing is pushed out silently (2950c).
    if all.iter().filter(|e| !area::marked(e)).count() >= CAP {
        return Ok(Value::Null);
    }
    let entry = e.done();
    all.push(entry.clone());
    // Stored first, then announced (1409g): what does not lie here must not
    // arrive at the group.
    if !s.write(cx, ask, all, now)? {
        return Ok(Value::Null);
    }
    Ok(Value::String(entry.text()))
}

/// `removeOwnPinboardEntry(id)`: the LWW mark, the wire form back.
fn remove(cx: &Context, ask: &mut Ask, id: &str, now: f64) -> Run<Value> {
    let s = store();
    let mut all = s.read(cx);
    let Some(i) = area::find_index(&all, Some(&Jv::s(id)))? else { return Ok(Value::Null) };
    let mut o = Lit::new();
    o.spread(Some(&all[i]));
    o.set("deleted", Some(Jv::Bool(true)));
    o.set("updatedAt", Some(Jv::s(&crate::js::iso(now as i64))));
    let next = o.done();
    all[i] = next.clone();
    if !s.write(cx, ask, all, now)? {
        return Ok(Value::Null);
    }
    Ok(Value::String(next.text()))
}

/// The pure MERGE — LWW over `updatedAt`, one for both ways in (1655): from a
/// contact and from my own device. Two versions would drift apart, and the
/// Pinnwand would look different depending on the way.
///
/// `from_member` (2950c): a state from a MEMBER may change or remove only an
/// entry of the SAME author (account) in the SAME group — otherwise every
/// member could overwrite others' entries or pull them into another group by
/// their id. From my own device this does not hold (a group move, 1414,
/// rewrites the group there).
fn merge(cx: &Context, ask: &mut Ask, raw: Option<&Jv>, link: Option<Jv>, from_member: bool, now: f64) -> Run<bool> {
    let s = store();
    let Some(incoming) = sanitize(ask, raw, link, now) else { return Ok(false) };
    let inc = incoming.done();
    let mut all = s.read(cx);
    match area::find_index(&all, jsx::get(Some(&inc), "id"))? {
        Some(i) => {
            let local = &all[i];
            if from_member
                && (!jsx::same(jsx::get(Some(local), "groupId"), jsx::get(Some(&inc), "groupId"))
                    || !ask.same_account(jsx::get(Some(local), "authorDeviceId"), jsx::get(Some(&inc), "authorDeviceId")))
            {
                return Ok(false);
            }
            if !stamp::newer(ask, jsx::get(Some(&inc), "updatedAt"), jsx::get(Some(local), "updatedAt"), now) {
                return Ok(false); // LWW
            }
            // What once stood stays: author and creation time belong to the entry.
            let mut o = incoming.clone();
            o.set("authorDeviceId", jsx::get(Some(local), "authorDeviceId").cloned());
            let created = match jsx::get(Some(local), "createdAt") {
                None | Some(Jv::Null) => jsx::get(Some(&inc), "createdAt").cloned(),
                Some(c) => Some(c.clone()),
            };
            o.set("createdAt", created);
            // So does the audience it was first stored with (4115t).
            o.set("audience", area::kept_audience(local));
            all[i] = o.done();
        }
        None => all.push(inc),
    }
    // Not stored ⇒ not taken.
    s.write(cx, ask, all, now)
}

/// `applyReceivedPinboardEntry(incoming, peer)`: the author bound to the
/// line (account), a member of the group, then LWW. `placed`: the stored
/// entry the web mirrors to my other devices — a FOREIGN entry too (pattern
/// `applyReceivedMoment`): the sender knows my second devices only as far as
/// my device list reached them.
fn received(cx: &Context, ask: &mut Ask, incoming: Option<Jv>, link: Option<Jv>, peer: Option<Jv>, members: &[Option<Jv>], now: f64) -> Run<Value> {
    let no = || Ok(json!({ "ok": false, "placed": Value::Null }));
    let inc = incoming.as_ref();
    if !jsx::truthy(inc) || !matches!(jsx::get(inc, "id"), Some(Jv::Str(_))) || !matches!(jsx::get(inc, "groupId"), Some(Jv::Str(_))) {
        return no();
    }
    let author = jsx::get(inc, "authorDeviceId");
    if !ask.account_proven(author, peer.as_ref()) {
        return no();
    }
    let mut member = false;
    for m in members {
        if jsx::same(m.as_ref(), author) || ask.account_proven(m.as_ref(), author) {
            member = true;
            break;
        }
    }
    if !member {
        return no();
    }
    if !merge(cx, ask, inc, link, true, now)? {
        return no();
    }
    let list = store().read(cx);
    let placed = area::find_index(&list, jsx::get(inc, "id"))?.map(|i| list[i].text());
    Ok(json!({ "ok": true, "placed": placed }))
}

/// The record half of `removeGroupPinboardLocal(groupId)` — hard, without a
/// fan-out and without an LWW mark: the clean-up at my own leaving (11.26),
/// not „remove for everyone". `gone`: the entries that went (JSON text; `[]`
/// when the store did not take it — then they still stand).
fn remove_group(cx: &Context, ask: &mut Ask, group_id: &str, now: f64) -> Run<Value> {
    let s = store();
    let all = s.read(cx);
    let g = Jv::s(group_id);
    let mut gone = Vec::new();
    let mut rest = Vec::new();
    for e in &all {
        if area::in_group(e, &g)? {
            gone.push(e.clone());
        }
    }
    if !gone.is_empty() {
        for e in &all {
            if !area::in_group(e, &g)? {
                rest.push(e.clone());
            }
        }
        if !s.write(cx, ask, rest, now)? {
            gone.clear();
        }
    }
    Ok(json!({ "gone": Jv::Arr(gone).text() }))
}

/// The record half of `moveGroupPinboardLocal(from, to)` (1414): the same
/// entries under the new id. `moved`: every entry of `to` afterwards, for
/// the mirror to my other devices.
fn move_group(cx: &Context, ask: &mut Ask, from: &str, to: &str, now: f64) -> Run<Value> {
    let zero = || Ok(json!({ "n": 0, "moved": "[]" }));
    if from.is_empty() || to.is_empty() || from == to {
        return zero();
    }
    let s = store();
    let (f, t) = (Jv::s(from), Jv::s(to));
    let mut n = 0;
    let next: Vec<Jv> = s
        .read(cx)
        .into_iter()
        .map(|e| {
            if jsx::same(jsx::get(Some(&e), "groupId"), Some(&f)) {
                n += 1;
                let mut o = Lit::new();
                o.spread(Some(&e));
                o.set("groupId", Some(t.clone()));
                o.done()
            } else {
                e
            }
        })
        .collect();
    if n == 0 {
        return zero();
    }
    let moved: Vec<Jv> = next.iter().filter(|e| jsx::same(jsx::get(Some(e), "groupId"), Some(&t))).cloned().collect();
    if !s.write(cx, ask, next, now)? {
        return zero(); // not stored ⇒ not moved (2950c)
    }
    Ok(json!({ "n": n, "moved": Jv::Arr(moved).text() }))
}

/// `dropEntryLocal(id)`: an entry taken away LOCALLY — no removal note, no
/// fan-out.
fn drop_entry(cx: &Context, ask: &mut Ask, id: Option<&Jv>, now: f64) -> Run<Value> {
    let s = store();
    let all = s.read(cx);
    let mut rest = Vec::new();
    for e in &all {
        if !jsx::same(jsx::prop(Some(e), "id")?, id) {
            rest.push(e.clone());
        }
    }
    if rest.len() == all.len() {
        return Ok(Value::Bool(false));
    }
    Ok(Value::Bool(s.write(cx, ask, rest, now)?))
}
