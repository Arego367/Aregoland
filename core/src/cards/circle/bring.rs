//! „Wer bringt was" (11.19), moved from `src/app/lib/bring-list.ts`: a shared
//! list of claimable items per group (barbecue: salad, drinks, charcoal).
//! Each item can be claimed by ONE member („Ich bring's"). Travels only P2P
//! to the group's members, lies locally, never on the server — no index.
//!
//! Merge: ONE packet carries the whole list; the receiver merges PER FIELD
//! and PER ITEM by LWW (every item has its own `updatedAt`). So two claims at
//! the same time on DIFFERENT items both survive; on the same item the newer
//! claim wins. Title and removal carry stamps of their own
//! (`titleUpdatedAt` / `deletedAt`). Items are never deleted hard but marked
//! `removed` (LWW), so a late packet brings nothing back.
//!
//! What stays on the web (`bring-list.ts`): the events, the ids, the
//! distributor's pot with its stamp (`bringStamp`), the outgoing wire form
//! and its send event, who is a member of the group
//! (`isBringSenderMember`, group store + account proof), the pending queues
//! per line.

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

/// The cap; trimmed first are removed lists (2950c).
const CAP: usize = 200;
/// Wire limits (2950c).
const TITLE_MAX: usize = 200;
const LABEL_MAX: usize = 200;
const ITEMS_MAX: usize = 200;

fn store() -> AreaStore {
    AreaStore { key: keys::AREGOLAND_BRING_LISTS, cap: CAP, mark_stamp: "deletedAt" }
}

#[derive(Debug, Clone)]
pub enum BringQuery {
    /// `readAll()` (JSON text) — the distributor's state and backfill.
    List,
    /// `loadBringLists(groupId)` (JSON text).
    Load { group_id: String },
    /// `bringListCount(groupId)`.
    Count { group_id: String },
    /// Does a list of this id lie here (`findIndex`, as the writers look it
    /// up) — the adapter draws an item id only for a list that exists.
    Has { id: String },
    /// `isBringListRefused(incoming, sender)`.
    Refused { incoming: Option<String> },
    /// `bringListWaitsForCreator(incoming, sender)`.
    Waits { incoming: Option<String>, sender: String, answers: Option<Value> },
}

#[derive(Debug, Clone)]
pub enum BringAction {
    /// `createBringList` with the adapter's ids: the list's, then one per
    /// label that is not empty once trimmed; `audience` the members ticked
    /// in „… zuweisen" (4115t, JSON text, absent = the whole group).
    Create { group_id: String, title: String, labels: Vec<String>, id: String, item_ids: Vec<String>, device_id: Option<String>, audience: Option<String>, answers: Option<Value> },
    /// `addBringItem(listId, label)` with the item's id.
    AddItem { list_id: String, label: String, id: String, answers: Option<Value> },
    /// `setBringClaim(listId, itemId, claimer)`: `claimer` = its
    /// `deviceId` / `name` as JSON text, absent for `null`.
    Claim { list_id: String, item_id: String, claimer: Option<(Option<String>, Option<String>)>, answers: Option<Value> },
    /// `removeBringItem(listId, itemId)`.
    RemoveItem { list_id: String, item_id: String, answers: Option<Value> },
    /// `removeBringList(listId)`.
    RemoveList { list_id: String, answers: Option<Value> },
    /// `applyReceivedBringList(incoming, sender)` (`sender` set) and
    /// `applySyncedBringList(incoming)` (absent).
    Merge { incoming: Option<String>, sender: Option<String>, answers: Option<Value> },
    /// The record half of `removeGroupBringListsLocal(groupId)`.
    RemoveGroup { group_id: String, answers: Option<Value> },
    /// The record half of `moveGroupBringListsLocal(from, to)`.
    Move { from: String, to: String, answers: Option<Value> },
    /// `dropBringListLocal(id)` — a removal note from my own device.
    Drop { id: Option<String>, answers: Option<Value> },
}

impl BringQuery {
    pub fn parse(v: Value) -> Result<BringQuery, String> {
        let (q, mut m) = Members::tagged(v, "q", "bring question")?;
        let q = match q.as_str() {
            "list" => BringQuery::List,
            "load" => BringQuery::Load { group_id: m.string("groupId")? },
            "count" => BringQuery::Count { group_id: m.string("groupId")? },
            "has" => BringQuery::Has { id: m.string("id")? },
            "refused" => BringQuery::Refused { incoming: m.opt_string("incoming")? },
            "waits" => BringQuery::Waits { incoming: m.opt_string("incoming")?, sender: m.string("sender")?, answers: m.value("answers") },
            other => return Err(format!("bring question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(q)
    }
}

impl BringAction {
    pub fn parse(v: Value) -> Result<BringAction, String> {
        let (op, mut m) = Members::tagged(v, "op", "bring action")?;
        let a = match op.as_str() {
            "create" => BringAction::Create {
                group_id: m.string("groupId")?,
                title: m.string("title")?,
                labels: m.strings("labels")?,
                id: m.string("id")?,
                item_ids: m.strings("itemIds")?,
                device_id: m.opt_string("deviceId")?,
                audience: m.opt_string("audience")?,
                answers: m.value("answers"),
            },
            "addItem" => BringAction::AddItem { list_id: m.string("listId")?, label: m.string("label")?, id: m.string("id")?, answers: m.value("answers") },
            "claim" => {
                let claimer = match m.value("claimer") {
                    None | Some(Value::Null) => None,
                    Some(c) => {
                        let mut c = Members::object(c, "bring claimer")?;
                        let who = (c.opt_string("deviceId")?, c.opt_string("name")?);
                        c.done()?;
                        Some(who)
                    }
                };
                BringAction::Claim { list_id: m.string("listId")?, item_id: m.string("itemId")?, claimer, answers: m.value("answers") }
            }
            "removeItem" => BringAction::RemoveItem { list_id: m.string("listId")?, item_id: m.string("itemId")?, answers: m.value("answers") },
            "removeList" => BringAction::RemoveList { list_id: m.string("listId")?, answers: m.value("answers") },
            "merge" => BringAction::Merge { incoming: m.opt_string("incoming")?, sender: m.opt_string("sender")?, answers: m.value("answers") },
            "removeGroup" => BringAction::RemoveGroup { group_id: m.string("groupId")?, answers: m.value("answers") },
            "move" => BringAction::Move { from: m.string("from")?, to: m.string("to")?, answers: m.value("answers") },
            "drop" => BringAction::Drop { id: m.opt_string("id")?, answers: m.value("answers") },
            other => return Err(format!("bring action: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(a)
    }
}

fn now_of(cx: &Context) -> f64 {
    cx.clock.now() as f64
}

fn iso_now(now: f64) -> Jv {
    Jv::s(&crate::js::iso(now as i64))
}

/// `l.items.<method>` of a list: an array, else the `TypeError` of calling
/// `filter` / `map` on what is there.
fn items_of(l: &Jv) -> Result<&[Jv], CoreError> {
    match jsx::get(Some(l), "items") {
        Some(Jv::Arr(a)) => Ok(a),
        _ => Err(jsx::type_err()),
    }
}

/// `loadBringLists(groupId)`: visible lists of a group (not removed), newest
/// first; their items without the removed ones.
fn load(list: &[Jv], group_id: &str) -> Result<Vec<Jv>, CoreError> {
    let g = Jv::s(group_id);
    let mut out = Vec::new();
    for l in list {
        if area::in_group(l, &g)? && !jsx::truthy(jsx::get(Some(l), "deleted")) {
            out.push(l.clone());
        }
    }
    // `(a, b) => (a.createdAt < b.createdAt ? 1 : -1)`
    jsx::v8_sort(&mut out, &mut |a, b| !jsx::lt(jsx::get(Some(a), "createdAt"), jsx::get(Some(b), "createdAt")));
    let mut shown = Vec::with_capacity(out.len());
    for l in &out {
        let mut items = Vec::new();
        for i in items_of(l)? {
            if !jsx::truthy(jsx::prop(Some(i), "removed")?) {
                items.push(i.clone());
            }
        }
        let mut o = Lit::new();
        o.spread(Some(l));
        o.set("items", Some(Jv::Arr(items)));
        shown.push(o.done());
    }
    Ok(shown)
}

fn count(list: &[Jv], group_id: &str) -> Result<usize, CoreError> {
    let g = Jv::s(group_id);
    let mut n = 0;
    for l in list {
        if area::in_group(l, &g)? && !jsx::truthy(jsx::get(Some(l), "deleted")) {
            n += 1;
        }
    }
    Ok(n)
}

pub fn query(cx: &Context, q: BringQuery) -> Result<Value, CoreError> {
    let s = store();
    match q {
        BringQuery::List => Ok(Value::String(Jv::Arr(s.read(cx)).text())),
        BringQuery::Load { group_id } => Ok(Value::String(Jv::Arr(load(&s.read(cx), &group_id)?).text())),
        BringQuery::Count { group_id } => Ok(json!(count(&s.read(cx), &group_id)?)),
        BringQuery::Has { id } => Ok(Value::Bool(area::find_index(&s.read(cx), Some(&Jv::s(&id)))?.is_some())),
        BringQuery::Refused { incoming } => {
            // `isBringListRefused` (2950c): a known id from another group.
            // Sending it again changes nothing; the receipt says so.
            let incoming = area::value(incoming)?;
            let list = s.read(cx);
            let Some(i) = area::find_index(&list, jsx::get(incoming.as_ref(), "id"))? else { return Ok(Value::Bool(false)) };
            let local = &list[i];
            if !local.truthy() {
                return Ok(Value::Bool(false));
            }
            let theirs = jsx::prop(incoming.as_ref(), "groupId")?;
            Ok(Value::Bool(!jsx::same(jsx::get(Some(local), "groupId"), theirs)))
        }
        BringQuery::Waits { incoming, sender, answers } => {
            // `bringListWaitsForCreator` (2950x): a list not here yet, sent by
            // someone who is not its creator — a claim that overtook the
            // list, or the list still waits for „Annehmen". Not taken now,
            // but NOT refused: it places once the creator's list is stored.
            let incoming = area::value(incoming)?;
            let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
            let r = (|| -> Run<Value> {
                let list = s.read(cx);
                if area::find_index(&list, jsx::get(incoming.as_ref(), "id"))?.is_some() {
                    return Ok(Value::Bool(false));
                }
                let by = match jsx::get(incoming.as_ref(), "createdBy") {
                    Some(c @ Jv::Str(_)) => c.clone(),
                    _ => Jv::s(""),
                };
                Ok(Value::Bool(!ask.same_account(Some(&by), Some(&Jv::s(&sender)))))
            })();
            ask.finish(r)
        }
    }
}

pub fn act(cx: &Context, a: BringAction) -> Result<Value, CoreError> {
    let now = now_of(cx);
    let answers = match &a {
        BringAction::Create { answers, .. }
        | BringAction::AddItem { answers, .. }
        | BringAction::Claim { answers, .. }
        | BringAction::RemoveItem { answers, .. }
        | BringAction::RemoveList { answers, .. }
        | BringAction::Merge { answers, .. }
        | BringAction::RemoveGroup { answers, .. }
        | BringAction::Move { answers, .. }
        | BringAction::Drop { answers, .. } => answers.clone(),
    };
    let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
    let ask = &mut ask;
    let r = (|| -> Run<Value> {
        match a {
            BringAction::Create { group_id, title, labels, id, item_ids, device_id, audience, .. } => {
                let (device_id, audience) = (area::value(device_id)?, area::value(audience)?);
                create(cx, ask, &group_id, &title, &labels, id, item_ids, device_id, audience.as_ref(), now)
            }
            BringAction::AddItem { list_id, label, id, .. } => {
                let trimmed = text::trim(&u16s(&label)).to_vec();
                if trimmed.is_empty() {
                    return Ok(Value::Null);
                }
                mutate(cx, ask, &list_id, now, |l| {
                    let mut items = jsx::prop(Some(l), "items")?.ok_or_else(jsx::type_err)?.iterate().map_err(|_| jsx::type_err())?;
                    let mut i = Lit::new();
                    i.set("id", Some(Jv::s(&id)));
                    i.set("label", Some(Jv::Str(trimmed.clone())));
                    i.set("updatedAt", Some(iso_now(now)));
                    items.push(i.done());
                    let mut o = Lit::new();
                    o.spread(Some(l));
                    o.set("items", Some(Jv::Arr(items)));
                    Ok(o)
                })
            }
            BringAction::Claim { list_id, item_id, claimer, .. } => {
                let (who, name) = match claimer {
                    Some((d, n)) => (area::value(d)?, area::value(n)?),
                    None => (None, None),
                };
                map_items(cx, ask, &list_id, &item_id, now, |o| {
                    o.set("claimedByDeviceId", who.clone());
                    o.set("claimedByName", name.clone());
                    o.set("updatedAt", Some(iso_now(now)));
                })
            }
            BringAction::RemoveItem { list_id, item_id, .. } => map_items(cx, ask, &list_id, &item_id, now, |o| {
                o.set("removed", Some(Jv::Bool(true)));
                o.set("updatedAt", Some(iso_now(now)));
            }),
            BringAction::RemoveList { list_id, .. } => mutate(cx, ask, &list_id, now, |l| {
                let mut o = Lit::new();
                o.spread(Some(l));
                o.set("deleted", Some(Jv::Bool(true)));
                o.set("deletedAt", Some(iso_now(now)));
                Ok(o)
            }),
            BringAction::Merge { incoming, sender, .. } => {
                let incoming = area::value(incoming)?;
                match sender {
                    Some(sender) => {
                        if sender.is_empty() {
                            return Ok(json!({ "ok": false, "placed": Value::Null }));
                        }
                        if !merge(cx, ask, incoming.as_ref(), Some(&Jv::s(&sender)), now)? {
                            return Ok(json!({ "ok": false, "placed": Value::Null }));
                        }
                        // A FOREIGN list goes on to my other devices too — the
                        // merged state, not the packet: else the second device
                        // would lose my own claim.
                        let list = store().read(cx);
                        let placed = area::find_index(&list, jsx::get(incoming.as_ref(), "id"))?.map(|i| list[i].text());
                        Ok(json!({ "ok": true, "placed": placed }))
                    }
                    None => Ok(json!({ "ok": merge(cx, ask, incoming.as_ref(), None, now)?, "placed": Value::Null })),
                }
            }
            BringAction::RemoveGroup { group_id, .. } => remove_group(cx, ask, &group_id, now),
            BringAction::Move { from, to, .. } => move_group(cx, ask, &from, &to, now),
            BringAction::Drop { id, .. } => {
                let id = area::value(id)?;
                let s = store();
                let all = s.read(cx);
                let mut rest = Vec::new();
                for l in &all {
                    if !jsx::same(jsx::prop(Some(l), "id")?, id.as_ref()) {
                        rest.push(l.clone());
                    }
                }
                if rest.len() == all.len() {
                    return Ok(Value::Bool(false));
                }
                Ok(Value::Bool(s.write(cx, ask, rest, now)?))
            }
        }
    })();
    std::mem::take(ask).finish(r)
}

/// `createBringList` — the wire form for the fan-out, `null` when not stored
/// (an audience that is no list of member ids stores nothing, 4115t).
#[allow(clippy::too_many_arguments)]
fn create(cx: &Context, ask: &mut Ask, group_id: &str, title: &str, labels: &[String], id: String, item_ids: Vec<String>, device_id: Option<Jv>, audience: Option<&Jv>, now: f64) -> Run<Value> {
    let Ok(audience) = area::audience(audience) else { return Ok(Value::Null) };
    let s = store();
    let at = iso_now(now);
    let title = text::trim(&u16s(title)).to_vec();
    let mut ids = item_ids.into_iter();
    let mut items = Vec::new();
    for label in labels {
        let label = text::trim(&u16s(label)).to_vec();
        if label.is_empty() {
            continue;
        }
        let mut i = Lit::new();
        i.set("id", Some(Jv::s(&ids.next().ok_or_else(|| CoreError::Format("bring: an item id is missing".into()))?)));
        i.set("label", Some(Jv::Str(label)));
        i.set("updatedAt", Some(at.clone()));
        items.push(i.done());
    }
    let mut l = Lit::new();
    l.set("id", Some(Jv::s(&id)));
    l.set("groupId", Some(Jv::s(group_id)));
    l.set("title", Some(if title.is_empty() { Jv::s("—") } else { Jv::Str(title) }));
    l.set("titleUpdatedAt", Some(at.clone()));
    l.set("items", Some(Jv::Arr(items)));
    l.set("createdBy", device_id);
    l.set("createdAt", Some(at));
    l.set("audience", audience);
    let list = l.done();
    let mut all = s.read(cx);
    // Above the cap nothing is pushed out silently (2950c).
    if all.iter().filter(|l| !area::marked(l)).count() >= CAP {
        return Ok(Value::Null);
    }
    all.push(list.clone());
    if !s.write(cx, ask, all, now)? {
        return Ok(Value::Null);
    }
    Ok(Value::String(list.text()))
}

/// `mutateList(listId, fn)`: write, then the new list (stored first, then
/// announced, 1409g); `null` when there is no such list or it was not stored.
fn mutate(cx: &Context, ask: &mut Ask, list_id: &str, now: f64, f: impl FnOnce(&Jv) -> Result<Lit, CoreError>) -> Run<Value> {
    let s = store();
    let mut all = s.read(cx);
    let Some(i) = area::find_index(&all, Some(&Jv::s(list_id)))? else { return Ok(Value::Null) };
    let next = f(&all[i])?.done();
    all[i] = next.clone();
    if !s.write(cx, ask, all, now)? {
        return Ok(Value::Null);
    }
    Ok(Value::String(next.text()))
}

/// `l.items.map((i) => (i.id === itemId ? { ...i, …change } : i))`.
fn map_items(cx: &Context, ask: &mut Ask, list_id: &str, item_id: &str, now: f64, change: impl Fn(&mut Lit)) -> Run<Value> {
    let id = Jv::s(item_id);
    mutate(cx, ask, list_id, now, |l| {
        let mut items = Vec::new();
        for i in items_of(l)? {
            if jsx::same(jsx::prop(Some(i), "id")?, Some(&id)) {
                let mut o = Lit::new();
                o.spread(Some(i));
                change(&mut o);
                items.push(o.done());
            } else {
                items.push(i.clone());
            }
        }
        let mut o = Lit::new();
        o.spread(Some(l));
        o.set("items", Some(Jv::Arr(items)));
        Ok(o)
    })
}

/// `sanitizeItems(items)`: only known, valid items (structure guard).
fn sanitize_items(ask: &mut Ask, items: Option<&Jv>, now: f64) -> Vec<Jv> {
    let Some(Jv::Arr(items)) = items else { return Vec::new() };
    let mut out = Vec::new();
    let mut seen: Vec<Vec<u16>> = Vec::new();
    for i in items {
        if !i.truthy() {
            continue;
        }
        let f = |k: &str| jsx::get(Some(i), k);
        let Some(Jv::Str(id)) = f("id") else { continue };
        if id.is_empty() || id.len() > area::ID_MAX || seen.contains(id) {
            continue;
        }
        let Some(Jv::Str(label)) = f("label") else { continue };
        if !stamp::acceptable(ask, f("updatedAt"), now) {
            continue;
        }
        seen.push(id.clone());
        let claimer = match f("claimedByDeviceId") {
            Some(c @ Jv::Str(s)) if !s.is_empty() => Some(c.clone()),
            _ => None,
        };
        let name = match (&claimer, f("claimedByName")) {
            (Some(_), Some(Jv::Str(n))) => Some(area::cut(n, area::NAME_MAX)),
            _ => None,
        };
        let mut o = Lit::new();
        o.set("id", Some(Jv::Str(id.clone())));
        o.set("label", Some(area::cut(label, LABEL_MAX)));
        o.set("claimedByDeviceId", claimer);
        o.set("claimedByName", name);
        o.set("updatedAt", f("updatedAt").cloned());
        o.set("removed", matches!(f("removed"), Some(Jv::Bool(true))).then_some(Jv::Bool(true)));
        out.push(o.done());
        if out.len() >= ITEMS_MAX {
            break;
        }
    }
    out
}

/// `memberMayChangeItem(cur, next, sender, senderIsCreator)` (2950c): may the
/// MEMBER `sender` bring an item from `cur` to `next`?
///  * ADDING an item is every member's right — claimed at most for itself;
///  * everyone claims only for themselves (an item already claimed too: two
///    claims at the same time are decided by the LWW, which must end the
///    same everywhere);
///  * releasing only by who holds the item — or the list's creator;
///  * renaming and removing (bringing back too) only by the creator.
/// A third person's item state that travelled along fails; the third person
/// brings it themselves.
fn member_may_change(ask: &mut Ask, cur: Option<&Jv>, next: &Jv, sender: &Jv, creator: bool) -> bool {
    let n = |k: &str| jsx::get(Some(next), k);
    let Some(cur) = cur.filter(|c| c.truthy()) else {
        if jsx::truthy(n("removed")) && !creator {
            return false;
        }
        return !jsx::truthy(n("claimedByDeviceId")) || ask.same_account(n("claimedByDeviceId"), Some(sender));
    };
    let c = |k: &str| jsx::get(Some(cur), k);
    if !jsx::same(n("label"), c("label")) && !creator {
        return false;
    }
    if jsx::truthy(n("removed")) != jsx::truthy(c("removed")) && !creator {
        return false;
    }
    let (was, now) = (c("claimedByDeviceId"), n("claimedByDeviceId"));
    if jsx::same(now, was) {
        return true;
    }
    if jsx::truthy(now) {
        return ask.same_account(now, Some(sender));
    }
    creator || ask.same_account(was, Some(sender))
}

/// A `Map` keyed by SameValueZero, in insertion order (`byId`).
struct ById(Vec<(Option<Jv>, Jv)>);

impl ById {
    fn pos(&self, k: Option<&Jv>) -> Option<usize> {
        self.0.iter().position(|(x, _)| match (x.as_ref(), k) {
            (None, None) => true,
            (Some(a), Some(b)) => a.strict_eq(b),
            _ => false,
        })
    }
    fn get(&self, k: Option<&Jv>) -> Option<&Jv> {
        self.pos(k).map(|i| &self.0[i].1)
    }
    fn set(&mut self, k: Option<&Jv>, v: Jv) {
        match self.pos(k) {
            Some(i) => self.0[i].1 = v,
            None => self.0.push((k.cloned(), v)),
        }
    }
}

/// The pure MERGE — title by LWW, removal by LWW, ITEMS by union of ids (LWW
/// per item). One for both ways in (1655): a „newest stamp wins" over the
/// whole list would throw away a claim when two devices merge.
///
/// `sender` (2950c) is the proven sender when the state comes from a MEMBER
/// (`None` = from my own device through the distributor). Then: a NEW list
/// only from its creator (account), title and removal only from the creator,
/// items by [`member_may_change`], and no list changes its group by its id.
/// For every way: stamps valid and not too far ahead, texts bounded.
fn merge(cx: &Context, ask: &mut Ask, raw: Option<&Jv>, sender: Option<&Jv>, now: f64) -> Run<bool> {
    let s = store();
    let inc = match raw {
        Some(x) if x.truthy() => x,
        _ => return Ok(false),
    };
    let f = |k: &str| jsx::get(Some(inc), k);
    let (Some(Jv::Str(id)), Some(Jv::Str(group))) = (f("id"), f("groupId")) else { return Ok(false) };
    if id.is_empty() || id.len() > area::ID_MAX || group.is_empty() {
        return Ok(false);
    }
    let Ok(audience) = area::audience(f("audience")) else { return Ok(false) };
    let deleted_ok = matches!(f("deleted"), Some(Jv::Bool(true))) && stamp::acceptable(ask, f("deletedAt"), now);
    let mut clean = Lit::new();
    clean.set("id", Some(Jv::Str(id.clone())));
    clean.set("groupId", Some(Jv::Str(group.clone())));
    clean.set("title", Some(match f("title") {
        Some(Jv::Str(t)) => area::cut(t, TITLE_MAX),
        _ => Jv::s("—"),
    }));
    let title_at = if stamp::acceptable(ask, f("titleUpdatedAt"), now) { f("titleUpdatedAt").cloned().unwrap() } else { Jv::s("") };
    clean.set("titleUpdatedAt", Some(title_at));
    clean.set("items", Some(Jv::Arr(sanitize_items(ask, f("items"), now))));
    clean.set("createdBy", Some(match f("createdBy") {
        Some(c @ Jv::Str(_)) => c.clone(),
        _ => Jv::s(""),
    }));
    clean.set("createdAt", Some(if stamp::acceptable(ask, f("createdAt"), now) { f("createdAt").cloned().unwrap() } else { iso_now(now) }));
    clean.set("deleted", deleted_ok.then_some(Jv::Bool(true)));
    let deleted_at = if matches!(f("deleted"), Some(Jv::Bool(true))) && stamp::acceptable(ask, f("deletedAt"), now) { f("deletedAt").cloned() } else { None };
    clean.set("deletedAt", deleted_at);
    clean.set("audience", audience);
    let cl = clean.done();
    let cf = |k: &str| jsx::get(Some(&cl), k);
    let clean_items: Vec<Jv> = match cf("items") {
        Some(Jv::Arr(a)) => a.clone(),
        _ => Vec::new(),
    };
    let from_member = sender.is_some();
    let mut all = s.read(cx);
    let Some(idx) = area::find_index(&all, cf("id"))? else {
        if let Some(sender) = sender {
            if !ask.same_account(cf("createdBy"), Some(sender)) {
                return Ok(false);
            }
        }
        let items: Vec<Jv> = match sender {
            Some(sender) => clean_items.into_iter().filter(|i| member_may_change(ask, None, i, sender, true)).collect(),
            None => clean_items,
        };
        let mut o = clean.clone();
        o.set("items", Some(Jv::Arr(items)));
        all.push(o.done());
        return s.write(cx, ask, all, now); // not stored ⇒ not taken
    };
    let local = all[idx].clone();
    let lf = |k: &str| jsx::get(Some(&local), k);
    if from_member && !jsx::same(lf("groupId"), cf("groupId")) {
        return Ok(false);
    }
    // Creator authority (2950c): title and removal only from the creator's account.
    let by_creator = match sender {
        None => true,
        Some(sender) => ask.same_account(lf("createdBy"), Some(sender)) && ask.same_account(lf("createdBy"), cf("createdBy")),
    };
    let title_newer = by_creator && stamp::newer(ask, cf("titleUpdatedAt"), lf("titleUpdatedAt"), now);
    let (title, title_at) = if title_newer { (cf("title"), cf("titleUpdatedAt")) } else { (lf("title"), lf("titleUpdatedAt")) };
    let del_newer = by_creator && stamp::newer(ask, cf("deletedAt"), lf("deletedAt"), now);
    let (deleted, deleted_at) = if del_newer { (cf("deleted"), cf("deletedAt")) } else { (lf("deleted"), lf("deletedAt")) };
    // Items: union by id, LWW per item over `updatedAt`.
    let mut by_id = ById(Vec::new());
    let local_items = jsx::prop(Some(&local), "items")?.ok_or_else(jsx::type_err)?.iterate().map_err(|_| jsx::type_err())?;
    for i in &local_items {
        by_id.set(jsx::prop(Some(i), "id")?, i.clone());
    }
    for i in &clean_items {
        let key = jsx::get(Some(i), "id");
        let cur = by_id.get(key).cloned();
        if cur.as_ref().is_some_and(Jv::truthy) && !stamp::newer(ask, jsx::get(Some(i), "updatedAt"), jsx::get(cur.as_ref(), "updatedAt"), now) {
            continue;
        }
        if let Some(sender) = sender {
            if !member_may_change(ask, cur.as_ref(), i, sender, by_creator) {
                continue;
            }
        }
        by_id.set(key, i.clone());
    }
    // The audience stays the one stored first (4115t): it comes with `local`.
    let mut o = Lit::new();
    o.spread(Some(&local));
    o.set("title", title.cloned());
    o.set("titleUpdatedAt", title_at.cloned());
    o.set("deleted", deleted.cloned());
    o.set("deletedAt", deleted_at.cloned());
    o.set("items", Some(Jv::Arr(by_id.0.into_iter().map(|(_, v)| v).collect())));
    all[idx] = o.done();
    s.write(cx, ask, all, now)
}

/// The record half of `removeGroupBringListsLocal(groupId)` — hard, without
/// a fan-out and without a `deleted` mark: the clean-up at my own leaving
/// (11.26). `gone`: the lists that went (`[]` when nothing was stored).
fn remove_group(cx: &Context, ask: &mut Ask, group_id: &str, now: f64) -> Run<Value> {
    let s = store();
    let all = s.read(cx);
    let g = Jv::s(group_id);
    let mut gone = Vec::new();
    for l in &all {
        if area::in_group(l, &g)? {
            gone.push(l.clone());
        }
    }
    let mut rest = Vec::new();
    for l in &all {
        if !area::in_group(l, &g)? {
            rest.push(l.clone());
        }
    }
    if rest.len() == all.len() || !s.write(cx, ask, rest, now)? {
        gone.clear();
    }
    Ok(json!({ "gone": Jv::Arr(gone).text() }))
}

/// The record half of `moveGroupBringListsLocal(from, to)` (1414).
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
        .map(|l| {
            if jsx::same(jsx::get(Some(&l), "groupId"), Some(&f)) {
                n += 1;
                let mut o = Lit::new();
                o.spread(Some(&l));
                o.set("groupId", Some(t.clone()));
                o.done()
            } else {
                l
            }
        })
        .collect();
    if n == 0 {
        return zero();
    }
    let moved: Vec<Jv> = next.iter().filter(|l| jsx::same(jsx::get(Some(l), "groupId"), Some(&t))).cloned().collect();
    if !s.write(cx, ask, next, now)? {
        return zero(); // not stored ⇒ not moved (2950c)
    }
    Ok(json!({ "n": n, "moved": Jv::Arr(moved).text() }))
}
