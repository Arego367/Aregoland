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
//!
//! What stays on the web: the store key's read and write, the change event,
//! the stamp itself, the sending to the own devices, the reminders' cancel
//! and plan, the permission ask.

use crate::js::JsObject;
use crate::jsv::jv::Jv;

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
