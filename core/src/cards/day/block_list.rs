//! The stored list of time blocks and how a whole new list is stored (card 5
//! 5.10; 1079, 2944b #15, 3300e, 3412), moved from
//! `src/app/lib/time-blocks-store.ts` (4460e).
//!
//! * **Reading** `aregoland_calendar_time_blocks` (`storedList`): each block
//!   in its current form — an old one (a single `dayOfWeek` and a `type`)
//!   gets its days, a name by its type („Arbeit", „Unterbrechbar", „Puffer",
//!   else „Verfügbar"), interruptible by its type, priority 0 and its
//!   buffers; an old do-not-disturb's `allowedMessagers` and `allowedCallers`
//!   become one `allowedContacts` without doubles. A priority 0 after the
//!   first block takes its place as priority; the list is sorted by priority
//!   (stable). A text that is no list, or a block that cannot be read, is no
//!   list at all (`[]`), as the web's `try` made it.
//! * **Storing a whole list** (`persistPlan`): the order is counted anew
//!   (priority = place); a block whose members — in their order, the change
//!   stamp aside, as `JSON.stringify` writes them — equal the stored one of
//!   its id stays that stored block (`keep`: its place in `prev`), any other
//!   is stamped and sent, `add` when its id was not stored, else `update`;
//!   ids no longer in the list are `removed`; `ask` when a stamped block
//!   carries a reminder (the moment to ask for the notification permission).
//! * **One block changed** (`put`, `remove`, `move`, 4477abb), for an app that holds no
//!   list of its own: over the stored list and stored in the same step. `put`
//!   lays the named `fields` onto the block `id` — a member handed in
//!   `undefined` goes, one not named stays — or adds the block at the end. A
//!   block needs a name and an end after its start, a new one a weekday too
//!   (one that is only a substitute has none); else `{ok: false}` and nothing
//!   is written. What says nothing goes (4477abf): a buffer without a number,
//!   its empty name, an empty list of reminders, a do-not-disturb that is off
//!   and lets nobody through — off with contacts keeps them — and an empty list
//!   of holidays (4477abg). A holiday needs both days, the last not before the
//!   first, or nothing is written. `created` are blocks made for a holiday
//!   (`buildSubstituteBlock`): each one a holiday of this block names is added
//!   behind the list in the same step, without weekdays and in this block's
//!   hours; one no holiday names any more is left out. `remove` takes
//!   the block out, and it stands nowhere as a substitute any more (5.10.3).
//!   `move` (4477abh) takes the block `id` to the place `to` of the list, the
//!   rest closing up (the web's `moveItem`); an unknown block or no place is
//!   refused. The answer names what to tell the own devices: `changed`,
//!   `removed`, and `ask` as above.
//!
//! What stays on the web: the store key's read and write, the change event,
//! the stamp itself, the sending to the own devices, the reminders' cancel
//! and plan, the permission ask.

use crate::doors::keys;
use crate::js::JsObject;
use crate::jsv::jv::Jv;
use crate::jsv::text::trim;
use crate::viewmodel::Context;

use super::{arg, blocks, store};
use super::js::{def, get, gt, is_undef, iterate_or_empty, same_value_zero, to_num, truthy, undef, unique, R};

fn obj(members: Vec<(&str, Jv)>) -> Jv {
    let mut o = JsObject::new();
    for (k, v) in members {
        o.set(k, v);
    }
    Jv::Obj(o)
}

fn or_undef(v: Option<&Jv>) -> Jv {
    v.cloned().unwrap_or_else(undef)
}

/// `{...o}` of a value (an object's own members; anything else none here —
/// the stored blocks are objects or are no blocks).
fn spread(v: &Jv) -> JsObject<Jv> {
    match v {
        Jv::Obj(_) | Jv::Str(_) | Jv::Arr(_) => v.spread(),
        _ => JsObject::new(),
    }
}

/// `migrateDnd(dnd)`.
fn migrate_dnd(dnd: Option<&Jv>) -> R<Jv> {
    if !truthy(dnd) {
        return Ok(undef());
    }
    let contacts = get(dnd, "allowedContacts")?;
    let messagers = get(dnd, "allowedMessagers")?;
    let callers = get(dnd, "allowedCallers")?;
    if contacts.is_some() && !truthy(messagers) && !truthy(callers) {
        return Ok(dnd.cloned().unwrap_or_else(undef));
    }
    let mut all = iterate_or_empty(messagers)?;
    all.extend(iterate_or_empty(callers)?);
    Ok(obj(vec![
        ("enabled", or_undef(get(dnd, "enabled")?)),
        ("allowedContacts", Jv::Arr(unique(all))),
        ("notificationMode", or_undef(get(dnd, "notificationMode")?)),
    ]))
}

/// `migrateTimeBlock(b)`.
fn migrate(b: &Jv) -> R<Jv> {
    let g = |k: &str| get(Some(b), k);
    let current = truthy(g("daysOfWeek")?) && g("name")?.is_some() && g("priority")?.is_some();
    let base = if current {
        b.clone()
    } else {
        let ty = g("type")?;
        let is = |t: &str| ty.is_some_and(|x| x.is_str(t));
        let name = match g("name")? {
            Some(n) if !matches!(n, Jv::Null) => n.clone(),
            _ => Jv::s(if is("work") { "Arbeit" } else if is("interruptible") { "Unterbrechbar" } else if is("buffer") { "Puffer" } else { "Verfügbar" }),
        };
        let days = match g("daysOfWeek")? {
            Some(d) if !matches!(d, Jv::Null) => d.clone(),
            _ => match g("dayOfWeek")? {
                Some(d) => Jv::Arr(vec![d.clone()]),
                None => Jv::Arr(vec![Jv::Num(0.0)]),
            },
        };
        let interruptible = match g("isInterruptible")? {
            Some(x) if !matches!(x, Jv::Null) => x.clone(),
            _ => Jv::Bool(is("interruptible")),
        };
        let priority = match g("priority")? {
            Some(x) if !matches!(x, Jv::Null) => x.clone(),
            _ => Jv::Num(0.0),
        };
        obj(vec![
            ("id", or_undef(g("id")?)),
            ("name", name),
            ("daysOfWeek", days),
            ("startTime", or_undef(g("startTime")?)),
            ("endTime", or_undef(g("endTime")?)),
            ("isInterruptible", interruptible),
            ("priority", priority),
            ("bufferBefore", or_undef(g("bufferBefore")?)),
            ("bufferAfter", or_undef(g("bufferAfter")?)),
        ])
    };
    let dnd = migrate_dnd(get(Some(&base), "doNotDisturb")?)?;
    let mut out = spread(&base);
    out.set("doNotDisturb", dnd);
    Ok(Jv::Obj(out))
}

fn read(raw: Option<&Jv>) -> R<Vec<Jv>> {
    let text = match def(raw) {
        Some(Jv::Str(s)) => String::from_utf16_lossy(s),
        _ => "[]".into(),
    };
    let Some(Jv::Arr(items)) = Jv::parse(&text) else { return Ok(Vec::new()) };
    let mut out = items.iter().map(migrate).collect::<R<Vec<Jv>>>()?;
    for (i, b) in out.iter_mut().enumerate() {
        if i > 0 && matches!(b.get("priority"), Some(Jv::Num(p)) if *p == 0.0) {
            if let Jv::Obj(o) = b {
                o.set("priority", Jv::Num(i as f64));
            }
        }
    }
    // `(a, b) => a.priority - b.priority`, NaN as equal, stable.
    out.sort_by(|a, b| {
        let d = to_num(a.get("priority")) - to_num(b.get("priority"));
        d.partial_cmp(&0.0).unwrap_or(std::cmp::Ordering::Equal)
    });
    Ok(out)
}

/// `loadTimeBlocks()` over the stored text (absent: no key): any failure of
/// the web's `try` is no list.
pub fn stored_list(raw: Option<&Jv>) -> Jv {
    Jv::Arr(read(raw).unwrap_or_default())
}

/// `JSON.stringify({...o, updatedAt: undefined})`.
fn without_stamp(o: &Jv) -> String {
    let mut s = spread(o);
    s.set("updatedAt", undef());
    json_text(&Jv::Obj(s)).unwrap_or_default()
}

/// `JSON.stringify(v)` of a value in the border's form: `undefined` members
/// left out, in a list `null`; a number JSON has no word for `null`.
fn json_text(v: &Jv) -> Option<String> {
    fn clean(v: &Jv) -> Option<Jv> {
        if is_undef(v) {
            return None;
        }
        Some(match v {
            Jv::Num(n) if !n.is_finite() => Jv::Null,
            Jv::Arr(a) => Jv::Arr(a.iter().map(|x| clean(x).unwrap_or(Jv::Null)).collect()),
            Jv::Obj(o) => {
                let mut out = JsObject::new();
                for (k, x) in o.iter() {
                    if let Some(y) = clean(x) {
                        out.set(k, y);
                    }
                }
                Jv::Obj(out)
            }
            x => x.clone(),
        })
    }
    clean(v).map(|x| x.text())
}

/// `(b.reminders?.length ?? 0) > 0`.
fn has_reminders(b: &Jv) -> R<bool> {
    let r = def(b.get("reminders"));
    let len = match r {
        None | Some(Jv::Null) => None,
        Some(Jv::Str(s)) => Some(Jv::Num(s.len() as f64)),
        Some(Jv::Arr(a)) => Some(Jv::Num(a.len() as f64)),
        Some(x @ Jv::Obj(_)) => get(Some(x), "length")?.cloned(),
        Some(_) => None,
    };
    let len = match len {
        None | Some(Jv::Null) => Jv::Num(0.0),
        Some(x) if is_undef(&x) => Jv::Num(0.0),
        Some(x) => x,
    };
    Ok(gt(Some(&len), Some(&Jv::Num(0.0))))
}

/// `persistTimeBlockList`'s decisions over the stored list `prev` (as
/// [`stored_list`] read it) and the caller's `next`.
pub fn persist_plan(prev: Option<&Jv>, next: Option<&Jv>) -> R<Jv> {
    let prev: Vec<Jv> = match def(prev) {
        Some(Jv::Arr(a)) => a.clone(),
        _ => Vec::new(),
    };
    let next: Vec<Jv> = match def(next) {
        Some(Jv::Arr(a)) => a.clone(),
        _ => return Err(crate::jsv::jv::type_error("next.map is not a function")),
    };
    let id_of = |b: &Jv| -> R<Jv> { Ok(or_undef(get(Some(b), "id")?)) };
    // `new Map(prev.map(b => [b.id, b]))`: the last of an id holds.
    let before_of = |id: &Jv| -> R<Option<usize>> {
        let mut found = None;
        for (i, b) in prev.iter().enumerate() {
            if same_value_zero(&id_of(b)?, id) {
                found = Some(i);
            }
        }
        Ok(found)
    };
    let next_ids = next.iter().map(id_of).collect::<R<Vec<Jv>>>()?;
    let mut removed = Vec::new();
    for b in &prev {
        let id = id_of(b)?;
        if !next_ids.iter().any(|x| same_value_zero(x, &id)) {
            removed.push(id);
        }
    }
    let mut items = Vec::new();
    let mut ask = false;
    for (i, b) in next.iter().enumerate() {
        let mut x = spread(b);
        x.set("priority", Jv::Num(i as f64));
        let x = Jv::Obj(x);
        let id = id_of(&x)?;
        let before = before_of(&id)?;
        if let Some(p) = before {
            if without_stamp(&prev[p]) == without_stamp(&x) {
                items.push(obj(vec![("keep", Jv::Num(p as f64))]));
                continue;
            }
        }
        if has_reminders(&x)? {
            ask = true;
        }
        items.push(obj(vec![("block", x), ("op", Jv::s(if before.is_some() { "update" } else { "add" }))]));
    }
    Ok(obj(vec![("items", Jv::Arr(items)), ("removed", Jv::Arr(removed)), ("ask", Jv::Bool(ask))]))
}

/// A field of a block as `put` stores it (the web editor's `saveEdit`).
fn tidied(k: &str, v: &Jv) -> Jv {
    match k {
        "bufferBefore" | "bufferAfter" => {
            let Some(Jv::Num(_)) = v.get("minutes") else { return undef() };
            let mut o = spread(v);
            let name = match v.get("name") {
                Some(Jv::Str(s)) => trim(s).to_vec(),
                _ => Vec::new(),
            };
            o.set("name", if name.is_empty() { undef() } else { Jv::Str(name) });
            Jv::Obj(o)
        }
        "reminders" | "exceptions" if matches!(v, Jv::Arr(a) if a.is_empty()) => undef(),
        "doNotDisturb" if !truthy(v.get("enabled")) && !matches!(v.get("allowedContacts"), Some(Jv::Arr(a)) if !a.is_empty()) => undef(),
        _ => v.clone(),
    }
}

/// `exceptionsValid`: every holiday has both days, the last not before the first.
fn pauses_valid(b: &Jv) -> bool {
    let Some(Jv::Arr(list)) = def(b.get("exceptions")) else { return true };
    list.iter().all(|e| match (e.get("startDate"), e.get("endDate")) {
        (Some(Jv::Str(from)), Some(Jv::Str(to))) => !from.is_empty() && to >= from,
        _ => false,
    })
}

/// The blocks made for the holidays of `b` (`buildSubstituteBlock`), those a holiday names.
fn substitutes(a: &Jv, b: &Jv) -> Vec<Jv> {
    let (Some(Jv::Arr(made)), Some(Jv::Arr(pauses))) = (def(arg(a, "created")), def(b.get("exceptions"))) else { return Vec::new() };
    made.iter()
        .filter(|m| matches!(def(m.get("id")), Some(id @ Jv::Str(_)) if pauses.iter().any(|e| def(e.get("substituteBlockId")) == Some(id))))
        .filter_map(|m| {
            let name = match def(m.get("name")) {
                Some(Jv::Str(s)) => trim(s).to_vec(),
                _ => Vec::new(),
            };
            if name.is_empty() {
                return None;
            }
            let mut o = spread(m);
            o.set("name", Jv::Str(name));
            o.set("daysOfWeek", Jv::Arr(Vec::new()));
            o.set("startTime", or_undef(b.get("startTime")));
            o.set("endTime", or_undef(b.get("endTime")));
            Some(Jv::Obj(o))
        })
        .collect()
}

/// The stored list with the block `id` changed or added (`put`).
fn with_put(prev: &[Jv], a: &Jv) -> R<Option<Vec<Jv>>> {
    let Some(id @ Jv::Str(_)) = def(arg(a, "id")) else { return Ok(None) };
    let at = prev.iter().position(|b| def(b.get("id")) == Some(id));
    let mut o = match at {
        Some(i) => spread(&prev[i]),
        None => JsObject::new(),
    };
    o.set("id", id.clone());
    if let Some(fields @ Jv::Obj(_)) = def(arg(a, "fields")) {
        for (k, v) in fields.spread().iter() {
            if k != "id" && k != "priority" {
                o.set(k, tidied(k, v));
            }
        }
    }
    let b = Jv::Obj(o);
    let name = match def(b.get("name")) {
        Some(Jv::Str(s)) => trim(s).to_vec(),
        _ => Vec::new(),
    };
    let mut days = match def(b.get("daysOfWeek")) {
        Some(Jv::Arr(d)) => d.clone(),
        _ => Vec::new(),
    };
    if name.is_empty() || (at.is_none() && days.is_empty()) || !blocks::window_valid(b.get("startTime"), b.get("endTime"))? || !pauses_valid(&b) {
        return Ok(None);
    }
    days.sort_by(|x, y| to_num(Some(x)).partial_cmp(&to_num(Some(y))).unwrap_or(std::cmp::Ordering::Equal));
    let mut o = spread(&b);
    o.set("name", Jv::Str(name));
    o.set("daysOfWeek", Jv::Arr(days));
    let mut next = prev.to_vec();
    match at {
        Some(i) => next[i] = Jv::Obj(o),
        None => next.push(Jv::Obj(o)),
    }
    next.extend(substitutes(a, &b));
    Ok(Some(next))
}

/// The stored list without the block `id` (`removeBlock`).
fn without(prev: &[Jv], id: Option<&Jv>) -> R<Vec<Jv>> {
    let left: Vec<Jv> = prev.iter().filter(|b| def(b.get("id")) != def(id)).cloned().collect();
    let stripped = blocks::strip(Some(&Jv::Arr(left.clone())), id)?;
    Ok(left.into_iter().zip(stripped).map(|(b, s)| if matches!(s, Jv::Null) { b } else { s }).collect())
}

/// The stored list with the block `id` at the place `to`, 0 = first (`move`).
fn moved(prev: &[Jv], a: &Jv) -> Option<Vec<Jv>> {
    let id @ Jv::Str(_) = def(arg(a, "id"))? else { return None };
    let Some(Jv::Num(to)) = def(arg(a, "to")) else { return None };
    let from = prev.iter().position(|b| def(b.get("id")) == Some(id))?;
    if !to.is_finite() {
        return None;
    }
    let mut next = prev.to_vec();
    let b = next.remove(from);
    next.insert((to.max(0.0) as usize).min(next.len()), b);
    Some(next)
}

/// `put`, `remove` and `move` over the stored list: planned as [`persist_plan`] plans
/// a whole list, the changed blocks stamped with `stamp`, and written.
pub fn change(cx: &Context, q: &str, a: &Jv) -> R<Jv> {
    let refused = || obj(vec![("ok", Jv::Bool(false))]);
    let raw = store::read(cx, &keys::AREGOLAND_CALENDAR_TIME_BLOCKS).map(|t| Jv::s(&t));
    let prev = read(raw.as_ref()).unwrap_or_default();
    let next = match q {
        "remove" => Some(without(&prev, arg(a, "id"))?),
        "move" => moved(&prev, a),
        _ => with_put(&prev, a)?,
    };
    let Some(next) = next else { return Ok(refused()) };
    let plan = persist_plan(Some(&Jv::Arr(prev.clone())), Some(&Jv::Arr(next)))?;
    let mut list = Vec::new();
    let mut changed = Vec::new();
    if let Some(Jv::Arr(items)) = plan.get("items") {
        for it in items {
            if let Some(Jv::Num(p)) = it.get("keep") {
                list.push(prev[*p as usize].clone());
            } else if let Some(b) = it.get("block") {
                let mut o = spread(b);
                o.set("updatedAt", or_undef(arg(a, "stamp")));
                let b = Jv::Obj(o);
                changed.push(or_undef(b.get("id")));
                list.push(b);
            }
        }
    }
    let Some(text) = store::stringify(&Jv::Arr(list)) else { return Ok(refused()) };
    if !store::write(cx, &keys::AREGOLAND_CALENDAR_TIME_BLOCKS, &text) {
        return Ok(refused());
    }
    Ok(obj(vec![
        ("ok", Jv::Bool(true)),
        ("changed", Jv::Arr(changed)),
        ("removed", or_undef(plan.get("removed"))),
        ("ask", or_undef(plan.get("ask"))),
    ]))
}
