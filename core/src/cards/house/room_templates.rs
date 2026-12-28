//! A house's task templates and the room-task aggregator (4013f, card 6
//! 6.141 part 6f; `room-task-templates.ts`, card 6 6.34f, and
//! `room-tasks-aggregator.ts`, card 6 6.34c).
//!
//! THE TEMPLATES (`aregoland_room_task_templates_<house>`, a list; they travel
//! in the house sync) are read through `readLocal` and written through
//! `writeLocal`. Every field is cleaned on the way in: a template's ids,
//! name, times and creator become text (`String(x)`), a description stays
//! only as text, the items only as a list; an item keeps its title as text, a
//! description and a role only when they hold more than white space, whole
//! relative days only when finite, reward points only when finite and above
//! 0 (both rounded down). A house sync's list replaces the own whole.
//! Applying a template makes one room task per item (part 6b's records): the
//! due date is the anchor plus the item's days in the local calendar (the
//! web's, asked as `dueDate`), the assignees an override for the item or
//! every member holding the item's role (the founder counts as `founder`
//! even without an entry), each once; reward points only where rewards are
//! on (part 6c). The ids are drawn by the web (`uuid`), the change event is
//! the web's.
//!
//! THE AGGREGATOR lists my open room tasks over every house I am a member of
//! — my device in a house is the web's (`myIdIn`, a profile's house knows the
//! profile) — and my linked children's in the houses that both of us are in,
//! sorted by due date (none last) and then creation, by `localeCompare` (the
//! web's collation when a text is not printable ASCII). "Open" is every
//! status but `done`; a sibling device of a member is a member.

use std::cell::Cell;

use serde_json::Value;

use super::js;
use super::look;
use super::roles::{Run, Stop, S};
use super::room_rewards::active;
use super::room_tasks::{build, key_of, list, place, read, tasks_key, Patch};
use super::sync::ask::{arg_text, iso_of, Ask};
use super::sync::members::{dot, same, same_person, truthy};
use crate::cards::cooking::jsx::{self, Lit};
use crate::cards::people::js::{self as pjs, type_err};
use crate::doors::{families, keys, LocalKey};
use crate::jsv::jv::{u16s, Jv, U16};
use crate::jsv::wire::Members;

pub const OPS: [&str; 10] = [
    "loadTemplatesForSpace", "getTemplate", "saveTemplates", "createTemplate", "updateTemplate", "deleteTemplate", "replaceTemplates",
    "instantiateTemplate", "loadMyAssignedRoomTasks", "loadChildrenAssignedRoomTasks",
];
pub const WRITERS: [&str; 6] = ["saveTemplates", "createTemplate", "updateTemplate", "deleteTemplate", "replaceTemplates", "instantiateTemplate"];

fn s(t: &str) -> Jv {
    Jv::Str(u16s(t))
}

fn tpl_key(space: Option<&Jv>) -> LocalKey {
    families::AREGOLAND_ROOM_TASK_TEMPLATES_.key(&key_of(space))
}

fn now(r: &Run) -> Jv {
    iso_of(r.at)
}

/// `String(v)`.
fn string(v: Option<&Jv>) -> Jv {
    match v {
        Some(Jv::Str(t)) => Jv::Str(t.clone()),
        other => s(&key_of(other)),
    }
}

/// A text with more than white space (`typeof v === 'string' && v.trim()`).
fn filled(v: Option<&Jv>) -> bool {
    matches!(v, Some(Jv::Str(t)) if !crate::jsv::text::trim(t).is_empty())
}

// ── the templates ───────────────────────────────────────────────────────────

/// `loadTemplatesForSpace(spaceId)`: the list, `[]` for anything else.
fn load(r: &Run, space: Option<&Jv>) -> Vec<Jv> {
    match read(r, &tpl_key(space), "[]") {
        Some(Jv::Arr(a)) => a,
        _ => Vec::new(),
    }
}

/// `saveTemplates(spaceId, templates)` — on the round that writes.
fn save(r: &Run, space: Option<&Jv>, text: &str) {
    if r.write && !r.ask.needs() {
        jsx::write(r.cx, &tpl_key(space), text);
    }
}

/// `list.findIndex((t) => t.id === id)` — a `null` before the hit throws.
fn find_at(items: &[Jv], id: Option<&Jv>) -> S<Option<usize>> {
    for (i, t) in items.iter().enumerate() {
        if same(dot(Some(t), "id")?.as_ref(), id) {
            return Ok(Some(i));
        }
    }
    Ok(None)
}

/// `sanitizeItem(input)`.
fn clean_item(input: Option<&Jv>) -> S<Jv> {
    let f = |k: &str| dot(input, k);
    let mut o = Jv::obj();
    o.set("title", string(Some(&js::or(f("title")?.as_ref(), s("")))));
    let d = f("description")?;
    if filled(d.as_ref()) {
        o.set("description", d.unwrap());
    }
    if let Some(Jv::Num(n)) = f("relativeDueDays")? {
        if n.is_finite() {
            o.set("relativeDueDays", Jv::Num(n.floor()));
        }
    }
    let role = f("defaultAssigneeRole")?;
    if filled(role.as_ref()) {
        o.set("defaultAssigneeRole", role.unwrap());
    }
    if let Some(Jv::Num(n)) = f("defaultRewardPoints")? {
        if n.is_finite() && n > 0.0 {
            o.set("defaultRewardPoints", Jv::Num(n.floor()));
        }
    }
    Ok(Jv::Obj(o))
}

/// `items.map(sanitizeItem)` — anything but an array has no `map`.
fn clean_items(items: Option<&Jv>) -> S<Jv> {
    match items {
        Some(Jv::Arr(a)) => Ok(Jv::Arr(a.iter().map(|i| clean_item(Some(i))).collect::<S<Vec<Jv>>>()?)),
        _ => Err(type_err().into()),
    }
}

/// `sanitizeTemplate(input)`.
fn clean_template(r: &Run, input: Option<&Jv>) -> S<Jv> {
    let f = |k: &str| dot(input, k);
    let created = f("createdAt")?;
    let mut o = Lit::new();
    o.set("id", Some(string(f("id")?.as_ref())))
        .set("spaceId", Some(string(f("spaceId")?.as_ref())))
        .set("name", Some(string(Some(&js::or(f("name")?.as_ref(), s(""))))))
        .set("description", f("description")?.filter(|d| matches!(d, Jv::Str(_))))
        .set("items", Some(match f("items")? {
            Some(a @ Jv::Arr(_)) => clean_items(Some(&a))?,
            _ => Jv::Arr(Vec::new()),
        }))
        .set("createdAt", Some(string(Some(&js::or(created.as_ref(), now(r))))))
        .set("updatedAt", Some(string(Some(&js::or(f("updatedAt")?.as_ref(), js::or(created.as_ref(), now(r)))))))
        .set("createdBy", Some(string(Some(&js::or(f("createdBy")?.as_ref(), s(""))))));
    Ok(o.done())
}

/// `createTemplate(spaceId, input)` with the id the web drew.
fn create(r: &Run, space: Option<&Jv>, input: Option<&Jv>, id: Jv) -> S<Jv> {
    let at = now(r);
    let f = |k: &str| dot(input, k);
    let mut t = Lit::new();
    t.set("id", Some(id))
        .set("spaceId", space.cloned())
        .set("name", f("name")?)
        .set("description", f("description")?)
        .set("items", Some(clean_items(f("items")?.as_ref())?))
        .set("createdAt", Some(at.clone()))
        .set("updatedAt", Some(at))
        .set("createdBy", f("createdBy")?);
    let template = t.done();
    let mut all = load(r, space);
    all.push(template.clone());
    save(r, space, &Jv::Arr(all).text());
    Ok(template)
}

/// `updateTemplate(spaceId, templateId, patch)`.
fn update(r: &Run, space: Option<&Jv>, id: Option<&Jv>, patch: &Patch) -> S<Option<Jv>> {
    let mut all = load(r, space);
    let Some(idx) = find_at(&all, id)? else { return Ok(None) };
    let prev = all[idx].clone();
    let items = match patch.get("items")? {
        Some(i) if i.truthy() => Some(clean_items(Some(&i))?),
        _ => dot(Some(&prev), "items")?,
    };
    let mut merged = Lit::new();
    merged.spread(Some(&prev));
    patch.spread_into(&mut merged);
    merged.set("items", items).set("updatedAt", Some(now(r)));
    let out = merged.done();
    all[idx] = out.clone();
    save(r, space, &Jv::Arr(all).text());
    Ok(Some(out))
}

// ── applying a template ─────────────────────────────────────────────────────

/// `buildMembersByRole(space)`: each role with its members' devices, in order.
fn members_by_role(space: Option<&Jv>) -> S<Vec<(Jv, Vec<Jv>)>> {
    let mut map: Vec<(Jv, Vec<Jv>)> = Vec::new();
    let Some(space) = space else { return Ok(map) };
    let members = match dot(Some(space), "members")? {
        None | Some(Jv::Null) => Vec::new(),
        Some(v) => js::iterate(&v)?,
    };
    let put = |map: &mut Vec<(Jv, Vec<Jv>)>, role: Jv, device: Jv| match map.iter_mut().find(|(k, _)| zero_same(k, &role)) {
        Some((_, l)) => l.push(device),
        None => map.push((role, vec![device])),
    };
    for m in &members {
        let device = js::opt(Some(m), "deviceId");
        if !truthy(device.as_ref()) || !m.truthy() {
            continue;
        }
        let roles = match js::opt(Some(m), "roles") {
            Some(Jv::Arr(a)) if !a.is_empty() => a,
            _ => match js::opt(Some(m), "role") {
                Some(r) if r.truthy() => vec![r],
                _ => Vec::new(),
            },
        };
        let mut seen: Vec<Jv> = Vec::new();
        for role in roles {
            if seen.iter().any(|x| zero_same(x, &role)) {
                continue;
            }
            seen.push(role.clone());
            put(&mut map, role, device.clone().unwrap());
        }
    }
    let founder = dot(Some(space), "founderId")?;
    if truthy(founder.as_ref()) {
        let f = founder.unwrap();
        let has = map.iter().find(|(k, _)| k.is_str("founder")).is_some_and(|(_, l)| l.iter().any(|d| zero_same(d, &f)));
        if !has {
            put(&mut map, s("founder"), f);
        }
    }
    Ok(map)
}

/// SameValueZero for parsed values (two objects are never the same).
fn zero_same(a: &Jv, b: &Jv) -> bool {
    match (a, b) {
        (Jv::Num(x), Jv::Num(y)) if x.is_nan() && y.is_nan() => true,
        _ => a.strict_eq(b),
    }
}

/// `[...new Set(list)]`.
fn uniq(list: Vec<Jv>) -> Vec<Jv> {
    let mut out: Vec<Jv> = Vec::new();
    for v in list {
        if !out.iter().any(|x| zero_same(x, &v)) {
            out.push(v);
        }
    }
    out
}

/// `resolveAssignees(item, index, overrides, membersByRole)`.
fn assignees(item: Option<&Jv>, i: usize, overrides: Option<&Jv>, map: &[(Jv, Vec<Jv>)]) -> S<Vec<Jv>> {
    let over = if js::nullish(overrides) { None } else { pjs::index(overrides, &i.to_string())? };
    if truthy(over.as_ref()) {
        return Ok(uniq(js::iterate(over.as_ref().unwrap())?));
    }
    let role = dot(item, "defaultAssigneeRole")?;
    if truthy(role.as_ref()) {
        let role = role.unwrap();
        return Ok(uniq(map.iter().find(|(k, _)| zero_same(k, &role)).map(|(_, l)| l.clone()).unwrap_or_default()));
    }
    Ok(Vec::new())
}

/// `instantiateTemplate(spaceId, templateId, options)`; `child` = `isChildAccount()`.
fn instantiate(r: &mut Run, space_id: Option<&Jv>, template_id: Option<&Jv>, options: Option<&Jv>, child: bool) -> S<Jv> {
    // `{ tasks, count }`.
    let result = |tasks: Vec<Jv>| {
        let mut o = Jv::obj();
        let n = tasks.len() as f64;
        o.set("tasks", Jv::Arr(tasks));
        o.set("count", Jv::Num(n));
        Jv::Obj(o)
    };
    let all = load(r, space_id);
    let Some(idx) = find_at(&all, template_id)? else { return Ok(result(Vec::new())) };
    let template = all[idx].clone();
    let space = super::room_tasks::space(r, space_id)?;
    let map = members_by_role(space.as_ref())?;
    let rewards = active(r, space_id, child)?;
    let items = dot(Some(&template), "items")?;
    let len = pjs::number(dot(items.as_ref(), "length")?.as_ref());
    // One task per item, each added to the house's list as `addRoomTask` did —
    // read once and written once (what was added before a throw included),
    // so a long template stays linear.
    let mut created = Vec::new();
    let mut stored = list(r, &tasks_key(space_id));
    let made = |r: &Run, stored: &[Jv], created: &[Jv]| {
        if !created.is_empty() {
            place(r, &tasks_key(space_id), &Jv::Arr(stored.to_vec()).text());
        }
    };
    let mut i = 0usize;
    while (i as f64) < len {
        let step = (|| -> S<Jv> {
        let item = pjs::index(items.as_ref(), &i.to_string())?;
        let item = item.as_ref();
        let who = assignees(item, i, dot(options, "assigneeOverrides")?.as_ref(), &map)?;
        let (anchor, days) = (dot(options, "anchorDate")?, dot(item, "relativeDueDays")?);
        let due = match r.ask.rule("dueDate", vec![arg_text(anchor.as_ref()), arg_text(days.as_ref())]) {
            Some(Value::String(t)) => Some(s(&t)),
            _ => None,
        };
        let points = dot(item, "defaultRewardPoints")?;
        let reward = (rewards && truthy(points.as_ref()) && jsx::gt(points.as_ref(), Some(&Jv::Num(0.0))))
            .then(|| Jv::Num(pjs::number(points.as_ref()).floor()));
        let mut input = Lit::new();
        input
            .set("title", dot(item, "title")?)
            .set("description", dot(item, "description")?)
            .set("assignedTo", Some(Jv::Arr(who)))
            .set("dueDate", due)
            .set("proofRequired", Some(Jv::Bool(false)))
            .set("proofVisibility", Some(s("requester_and_assignee")))
            .set("tags", Some(Jv::Arr(Vec::new())))
            .set("createdBy", dot(options, "createdBy")?)
            .set("rewardPoints", reward);
        let id = match r.ask.rule("uuid", vec![Value::String(i.to_string())]) {
            Some(Value::String(t)) => s(&t),
            _ => Jv::Null,
        };
        build(r, space_id, Some(&input.done()), id)
        })();
        match step {
            Ok(task) => {
                stored.push(task.clone());
                created.push(task);
            }
            Err(e) => {
                made(r, &stored, &created);
                return Err(e);
            }
        }
        i += 1;
    }
    if r.ask.needs() {
        return Err(Stop::Wait);
    }
    made(r, &stored, &created);
    Ok(result(created))
}

// ── the aggregator ──────────────────────────────────────────────────────────

/// `loadSpaceList()`: the stored houses, `[]` for anything else.
fn houses(r: &Run) -> Vec<Jv> {
    let text = jsx::read(r.cx, &keys::AREGOLAND_SPACES).unwrap_or_default();
    if text.is_empty() {
        return Vec::new();
    }
    match Jv::parse(&text) {
        Some(Jv::Arr(a)) => a,
        _ => Vec::new(),
    }
}

/// `isMemberOf(space, myId)`: the founder, a member, or a sibling device of one.
fn member_of(space: &Jv, me: Option<&Jv>) -> S<bool> {
    if same(dot(Some(space), "founderId")?.as_ref(), me) {
        return Ok(true);
    }
    let members = match dot(Some(space), "members")? {
        None | Some(Jv::Null) => Vec::new(),
        Some(v) => js::iterate(&v)?,
    };
    for m in &members {
        if !m.truthy() {
            continue;
        }
        if same(dot(Some(m), "deviceId")?.as_ref(), me) {
            return Ok(true);
        }
        let devices = js::opt(js::opt(Some(m), "memberDevices").as_ref(), "devices");
        match devices {
            None | Some(Jv::Null) => {}
            Some(Jv::Arr(ds)) => {
                if ds.iter().any(|d| same(js::opt(Some(d), "deviceId").as_ref(), me)) {
                    return Ok(true);
                }
            }
            Some(_) => return Err(type_err().into()),
        }
    }
    Ok(false)
}

/// `{task, space}` of one open task.
fn entry(r: &Run, house: &Jv, task: Jv) -> S<Jv> {
    let id = dot(Some(house), "id")?;
    let text_color = look::text_color(js::opt(look::appearance(r.cx, &key_of(id.as_ref())).as_ref(), "textColor").as_ref());
    let mut sp = Lit::new();
    sp.set("id", id.clone())
        .set("name", Some(js::or(dot(Some(house), "name")?.as_ref(), id.unwrap_or(Jv::Null))))
        .set("color", dot(Some(house), "color")?)
        .set("textColor", text_color)
        .set("template", dot(Some(house), "template")?);
    let mut o = Jv::obj();
    o.set("task", task);
    o.set("space", sp.done());
    Ok(Jv::Obj(o))
}

/// The open tasks of a house assigned to `who` — to the person, whichever of
/// their devices the task names (7167) — in the store's order.
fn open_for(r: &Run, house: &Jv, who: Option<&Jv>, out: &mut Vec<Jv>) -> S<()> {
    let id = dot(Some(house), "id")?;
    let people = js::opt(Some(house), "members").filter(|m| matches!(m, Jv::Arr(_)));
    for t in list(r, &tasks_key(id.as_ref())) {
        if dot(Some(&t), "status")?.is_some_and(|v| v.is_str("done")) {
            continue;
        }
        match dot(Some(&t), "assignedTo")? {
            None | Some(Jv::Null) => continue,
            Some(a) => {
                let named = match &a {
                    Jv::Arr(ids) => {
                        let mut hit = false;
                        for x in ids {
                            if same_person(people.as_ref(), who, Some(x))? {
                                hit = true;
                                break;
                            }
                        }
                        hit
                    }
                    _ => pjs::includes(&a, who)?,
                };
                if !named {
                    continue;
                }
            }
        }
        out.push(entry(r, house, t)?);
    }
    Ok(())
}

/// `sortAggregated(list)`: by due date (none last), then creation, with `localeCompare`.
fn sort(ask: &mut Ask, list: &mut [Jv]) -> S<()> {
    let due = |e: &Jv| js::or(e.get("task").and_then(|t| t.get("dueDate")), s("\u{ffff}"));
    let made = |e: &Jv| js::or(e.get("task").and_then(|t| t.get("createdAt")), s(""));
    let mut texts: Vec<U16> = Vec::new();
    for e in list.iter() {
        for v in [due(e), made(e)] {
            texts.push(u16s(&key_of(Some(&v))));
        }
    }
    let ranks = ask.collation(&texts);
    let threw = Cell::new(false);
    // `a.localeCompare(b)`: `a` must be a text, `b` becomes one.
    let cmp = |a: &Jv, b: &Jv| -> i32 {
        match a {
            Jv::Str(x) => Ask::compare(ranks.as_ref(), x, &u16s(&key_of(Some(b)))),
            _ => {
                threw.set(true);
                0
            }
        }
    };
    jsx::v8_sort(list, &mut |a, b| {
        let (ad, bd) = (due(a), due(b));
        let c = if !same(Some(&ad), Some(&bd)) { cmp(&ad, &bd) } else { cmp(&made(a), &made(b)) };
        c < 0
    });
    if threw.get() {
        return Err(type_err().into());
    }
    Ok(())
}

/// `myIdIn(spaceId, pageId)` — the web's answer.
fn my_id_in(r: &mut Run, space: &Jv, page: &Jv) -> S<Jv> {
    match r.ask.rule("myIdIn", vec![arg_text(Some(space)), arg_text(Some(page))]) {
        None => Err(Stop::Wait),
        Some(Value::String(t)) => Ok(s(&t)),
        Some(_) => Ok(page.clone()),
    }
}

/// `loadMyAssignedRoomTasks(myId)`.
fn mine(r: &mut Run, my: Option<&Jv>) -> S<Jv> {
    if !truthy(my) {
        return Ok(Jv::Arr(Vec::new()));
    }
    let my = my.unwrap();
    let mut out = Vec::new();
    let mut waiting = false;
    for h in houses(r) {
        let id = js::opt(Some(&h), "id");
        if !truthy(id.as_ref()) {
            continue;
        }
        let me = match my_id_in(r, id.as_ref().unwrap(), my) {
            Ok(m) => m,
            Err(Stop::Wait) => {
                waiting = true;
                continue;
            }
            Err(e) => return Err(e),
        };
        if !member_of(&h, Some(&me))? {
            continue;
        }
        open_for(r, &h, Some(&me), &mut out)?;
    }
    if waiting {
        return Err(Stop::Wait);
    }
    sort(r.ask, &mut out)?;
    Ok(Jv::Arr(out))
}

/// `loadChildrenAssignedRoomTasks(myId)` over the children the web holds —
/// each bundle names its child by its place in that list.
fn children(r: &mut Run, my: Option<&Jv>, kids: &[Jv]) -> S<Jv> {
    if !truthy(my) || kids.is_empty() {
        return Ok(Jv::Arr(Vec::new()));
    }
    let all = houses(r);
    let mut out = Vec::new();
    for (ci, child) in kids.iter().enumerate() {
        let cid = dot(Some(child), "childId")?;
        if !truthy(cid.as_ref()) || same(cid.as_ref(), my) {
            continue;
        }
        let mut items = Vec::new();
        for h in &all {
            if !truthy(js::opt(Some(h), "id").as_ref()) {
                continue;
            }
            if !member_of(h, my)? || !member_of(h, cid.as_ref())? {
                continue;
            }
            open_for(r, h, cid.as_ref(), &mut items)?;
        }
        if items.is_empty() {
            continue;
        }
        sort(r.ask, &mut items)?;
        let mut o = Jv::obj();
        o.set("child", Jv::Num(ci as f64));
        o.set("items", Jv::Arr(items));
        out.push(Jv::Obj(o));
    }
    Ok(Jv::Arr(out))
}

pub(super) fn run(r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    match op {
        "loadTemplatesForSpace" => Ok(Some(Jv::Arr(load(r, a("spaceId")?.as_ref())))),
        "getTemplate" => {
            let (sp, id) = (a("spaceId")?, a("templateId")?);
            let all = load(r, sp.as_ref());
            Ok(find_at(&all, id.as_ref())?.map(|i| all[i].clone()))
        }
        "saveTemplates" => {
            let (sp, t) = (a("spaceId")?, a("templates")?);
            save(r, sp.as_ref(), &t.map_or_else(|| "null".into(), |v| v.text()));
            Ok(None)
        }
        "createTemplate" => {
            let (sp, input, id) = (a("spaceId")?, a("input")?, a("id")?);
            Ok(Some(create(r, sp.as_ref(), input.as_ref(), id.unwrap_or(Jv::Null))?))
        }
        "updateTemplate" => {
            let (sp, id, patch) = (a("spaceId")?, a("templateId")?, a("patch")?);
            update(r, sp.as_ref(), id.as_ref(), &Patch::of(patch)?)
        }
        "deleteTemplate" => {
            let (sp, id) = (a("spaceId")?, a("templateId")?);
            let mut kept = Vec::new();
            for t in load(r, sp.as_ref()) {
                if !same(dot(Some(&t), "id")?.as_ref(), id.as_ref()) {
                    kept.push(t);
                }
            }
            save(r, sp.as_ref(), &Jv::Arr(kept).text());
            Ok(None)
        }
        "replaceTemplates" => {
            let (sp, t) = (a("spaceId")?, a("templates")?);
            let list = match t {
                Some(Jv::Arr(l)) => l,
                _ => return Err(type_err().into()),
            };
            let cleaned = list.iter().map(|t| clean_template(r, Some(t))).collect::<S<Vec<Jv>>>()?;
            save(r, sp.as_ref(), &Jv::Arr(cleaned).text());
            Ok(None)
        }
        "instantiateTemplate" => {
            let (sp, id, opts, child) = (a("spaceId")?, a("templateId")?, a("options")?, a("child")?);
            Ok(Some(instantiate(r, sp.as_ref(), id.as_ref(), opts.as_ref(), truthy(child.as_ref()))?))
        }
        "loadMyAssignedRoomTasks" => Ok(Some(mine(r, a("myId")?.as_ref())?)),
        "loadChildrenAssignedRoomTasks" => {
            let (my, kids) = (a("myId")?, a("children")?);
            let kids = match kids {
                Some(Jv::Arr(k)) => k,
                _ => Vec::new(),
            };
            Ok(Some(children(r, my.as_ref(), &kids)?))
        }
        _ => Err(super::unknown("roles", op).into()),
    }
}
