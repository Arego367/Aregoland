//! Settings → Alltag (5.71) `aregoland_day_layout`, moved from
//! `src/app/lib/day-layout.ts` (3897a): what the Alltag view shows and how —
//! the cards (order; off, closed or open when the view comes up), the week
//! plan offer, the birthdays (shown at all, the reminders for every
//! birthday, 1–99 days/weeks/months, at most five), the shopping list under
//! „Listen" (unset = once it has something on it), Kochen as an option
//! (0.1.106) and the cards of „Neue Aufgabe" (3694; creating follows them,
//! editing shows every card).
//!
//! One value of the person: it travels between their own devices through the
//! value pot `setting_day_layout`. A stored or received value is made whole
//! on every read and write ([`normalize`]): unknown parts dropped, missing
//! ones filled — a card a newer version added lands at its default place's
//! end. The default takes the old „Sachen standardmäßig zugeklappt" once, as
//! every card's starting state (`aregoland_day_collapse_default`, 3300e).
//!
//! What stays on the web: the change callback of `updateDayLayout` (the
//! caller's function runs there; its result is normalised and written here),
//! the event `aregoland-day-layout-changed`, the sync registration, the types.

use crate::doors::keys;
use crate::js::JsObject;
use crate::jsv::jv::{lossy, Jv};
use crate::viewmodel::{Context, CoreError};

use super::events;
use super::js::{self, def, get, or_undef, to_num, to_str, truthy};
use super::store;

type R<T> = Result<T, CoreError>;

pub const DAY_CARD_KEYS: [&str; 6] = ["events", "meals", "fromSpaces", "children", "tasks", "lists"];
pub const TASK_FORM_CARD_KEYS: [&str; 10] =
    ["dueDate", "priority", "timeBlock", "list", "description", "color", "reminder", "recurrence", "waitsOn", "invite"];
const BIRTHDAY_REMINDER_UNITS: [&str; 3] = ["days", "weeks", "months"];
/// More reminders than this make no sense for one day a year.
pub const BIRTHDAY_REMINDER_MAX: usize = 5;

fn obj(members: Vec<(&str, Jv)>) -> Jv {
    let mut o = JsObject::new();
    for (k, v) in members {
        o.set(k, v);
    }
    Jv::Obj(o)
}

fn strs(keys: &[&str]) -> Jv {
    Jv::Arr(keys.iter().map(|k| Jv::s(k)).collect())
}

/// `!v || typeof v !== "object"` — arrays are objects.
fn is_object(v: Option<&Jv>) -> bool {
    matches!(def(v), Some(Jv::Obj(_)) | Some(Jv::Arr(_)))
}

fn as_bool(v: Option<&Jv>) -> Option<bool> {
    match def(v) {
        Some(Jv::Bool(b)) => Some(*b),
        _ => None,
    }
}

/// `v[k]` of an object or array (a member of an array by its name).
fn member<'a>(v: &'a Jv, k: &str) -> Option<&'a Jv> {
    def(v.get(k))
}

fn default_task_form() -> Jv {
    obj(vec![("order", strs(&TASK_FORM_CARD_KEYS)), ("shown", obj(TASK_FORM_CARD_KEYS.iter().map(|k| (*k, Jv::Bool(true))).collect()))])
}

/// `defaultLayout()`.
pub fn default_layout(cx: &Context) -> Jv {
    let closed = store::read(cx, &keys::AREGOLAND_DAY_COLLAPSE_DEFAULT).as_deref() == Some("collapsed");
    let base = Jv::s(if closed { "closed" } else { "open" });
    let rule = |count: f64, unit: &str| obj(vec![("count", Jv::Num(count)), ("unit", Jv::s(unit))]);
    obj(vec![
        ("order", strs(&DAY_CARD_KEYS)),
        (
            "cards",
            obj(vec![
                ("events", base.clone()),
                ("meals", base.clone()),
                ("fromSpaces", base.clone()),
                ("children", base.clone()),
                ("tasks", base),
                ("lists", Jv::s("closed")),
            ]),
        ),
        ("weekPlan", Jv::Bool(true)),
        ("birthdays", obj(vec![("show", Jv::Bool(true)), ("reminders", Jv::Arr(vec![rule(1.0, "weeks"), rule(1.0, "days")]))])),
        ("cooking", obj(vec![("use", Jv::Bool(true)), ("suggest", Jv::Bool(true)), ("shop", Jv::Bool(true))])),
        ("taskForm", default_task_form()),
    ])
}

/// The known keys of `v` (a list) in their order, each once, then the rest.
fn clean_order(v: Option<&Jv>, known: &[&str]) -> Vec<Jv> {
    let mut order: Vec<&str> = Vec::new();
    if let Some(Jv::Arr(items)) = def(v) {
        for k in items {
            if let Some(name) = known.iter().find(|n| k.is_str(n)) {
                if !order.contains(name) {
                    order.push(name);
                }
            }
        }
    }
    for k in known {
        if !order.contains(k) {
            order.push(k);
        }
    }
    order.into_iter().map(Jv::s).collect()
}

fn clean_task_form(v: Option<&Jv>) -> Jv {
    let base = default_task_form();
    let Some(f) = def(v).filter(|_| is_object(v)) else { return base };
    let mut shown = base.get("shown").unwrap().spread();
    if let Some(s) = member(f, "shown").filter(|s| is_object(Some(s))) {
        for k in TASK_FORM_CARD_KEYS {
            if let Some(on) = as_bool(member(s, k)) {
                shown.set(k, Jv::Bool(on));
            }
        }
    }
    obj(vec![("order", Jv::Arr(clean_order(member(f, "order"), &TASK_FORM_CARD_KEYS))), ("shown", Jv::Obj(shown))])
}

fn clean_rule(v: &Jv) -> Option<Jv> {
    if !is_object(Some(v)) {
        return None;
    }
    let count = match member(v, "count") {
        Some(Jv::Num(n)) if n.is_finite() => js::round(*n),
        _ => f64::NAN,
    };
    if !(count >= 1.0 && count <= 99.0) {
        return None;
    }
    let unit = member(v, "unit")?;
    if !BIRTHDAY_REMINDER_UNITS.iter().any(|u| unit.is_str(u)) {
        return None;
    }
    Some(obj(vec![("count", Jv::Num(count)), ("unit", unit.clone())]))
}

fn clean_cooking(v: Option<&Jv>, base: &Jv) -> Jv {
    let Some(c) = def(v).filter(|_| is_object(v)) else { return base.clone() };
    let pick = |k: &str| Jv::Bool(as_bool(member(c, k)).unwrap_or_else(|| matches!(base.get(k), Some(Jv::Bool(true)))));
    obj(vec![("use", pick("use")), ("suggest", pick("suggest")), ("shop", pick("shop"))])
}

/// `normalizeDayLayout(raw)`.
pub fn normalize(cx: &Context, raw: Option<&Jv>) -> Jv {
    let base = default_layout(cx);
    let Some(v) = def(raw).filter(|_| is_object(raw)) else { return base };
    let order = clean_order(member(v, "order"), &DAY_CARD_KEYS);
    let mut cards = base.get("cards").unwrap().spread();
    if let Some(c) = member(v, "cards").filter(|c| is_object(Some(c))) {
        for k in DAY_CARD_KEYS {
            if let Some(s) = member(c, k) {
                if s.is_str("off") || s.is_str("closed") || s.is_str("open") {
                    cards.set(k, s.clone());
                }
            }
        }
    }
    let base_bd = base.get("birthdays").unwrap();
    let bd = member(v, "birthdays").filter(|b| is_object(Some(b)) && b.truthy());
    let reminders = match bd.and_then(|b| member(b, "reminders")) {
        Some(Jv::Arr(rs)) => Jv::Arr(rs.iter().filter_map(clean_rule).take(BIRTHDAY_REMINDER_MAX).collect()),
        _ => base_bd.get("reminders").unwrap().clone(),
    };
    let show = bd.and_then(|b| as_bool(member(b, "show"))).unwrap_or(true);
    let mut members = vec![
        ("order", Jv::Arr(order)),
        ("cards", Jv::Obj(cards)),
        ("weekPlan", Jv::Bool(as_bool(member(v, "weekPlan")).unwrap_or(true))),
        ("birthdays", obj(vec![("show", Jv::Bool(show)), ("reminders", reminders)])),
    ];
    if let Some(b) = as_bool(member(v, "shoppingList")) {
        members.push(("shoppingList", Jv::Bool(b)));
    }
    members.push(("cooking", clean_cooking(member(v, "cooking"), base.get("cooking").unwrap())));
    members.push(("taskForm", clean_task_form(member(v, "taskForm"))));
    obj(members)
}

/// `loadDayLayout()`.
pub fn load(cx: &Context) -> Jv {
    let text = store::read(cx, &keys::AREGOLAND_DAY_LAYOUT).unwrap_or_else(|| "null".into());
    match events::parse_stored(&text) {
        Some(v) => normalize(cx, Some(&v)),
        None => default_layout(cx),
    }
}

/// `writeLayout(normalizeDayLayout(value))`: the layout and whether the
/// store took it.
pub fn save(cx: &Context, value: Option<&Jv>) -> Jv {
    let next = normalize(cx, value);
    let ok = store::write(cx, &keys::AREGOLAND_DAY_LAYOUT, &store::stringify(&next).unwrap_or_default());
    obj(vec![("layout", next), ("ok", Jv::Bool(ok))])
}

fn write_next(cx: &Context, next: Jv) -> Jv {
    match save(cx, Some(&next)) {
        Jv::Obj(mut o) => o.remove("layout").unwrap(),
        _ => unreachable!("save answers an object"),
    }
}

/// A computed key `[key]` (`String(key)`).
fn key_of(key: Option<&Jv>) -> String {
    lossy(&to_str(key))
}

/// `{...a, [k]: v}` of the member `name` of `l`.
fn with_member(l: &Jv, name: &str, k: &str, v: Jv) -> Jv {
    let mut inner = l.get(name).map(Jv::spread).unwrap_or_default();
    inner.set(k, v);
    let mut out = l.spread();
    out.set(name, Jv::Obj(inner));
    Jv::Obj(out)
}

/// `setDayCardState(key, state)`.
pub fn set_card(cx: &Context, key: Option<&Jv>, state: Option<&Jv>) -> Jv {
    let l = load(cx);
    write_next(cx, with_member(&l, "cards", &key_of(key), or_undef(state.cloned())))
}

/// `setTaskFormCardShown(key, shown)`.
pub fn set_task_form_shown(cx: &Context, key: Option<&Jv>, shown: Option<&Jv>) -> Jv {
    let l = load(cx);
    let tf = l.get("taskForm").cloned().unwrap_or(Jv::Obj(JsObject::new()));
    let tf = with_member(&tf, "shown", &key_of(key), or_undef(shown.cloned()));
    let mut out = l.spread();
    out.set("taskForm", tf);
    write_next(cx, Jv::Obj(out))
}

/// `Array.prototype.splice`'s start for `x` on a list of `len`.
fn splice_start(x: f64, len: usize) -> usize {
    let len = len as f64;
    let rel = if x.is_nan() { 0.0 } else { x.trunc() };
    let s = if rel == f64::NEG_INFINITY {
        0.0
    } else if rel < 0.0 {
        (len + rel).max(0.0)
    } else {
        rel.min(len)
    };
    s as usize
}

/// The move of one entry: `splice(from, 1)`, then in at
/// `Math.max(0, Math.min(order.length, to))`. `None` when nothing was taken
/// out (`if (!moved) return l`).
fn moved(order: &[Jv], from: Option<&Jv>, to: Option<&Jv>) -> Option<Vec<Jv>> {
    let mut order = order.to_vec();
    let start = splice_start(to_num(from), order.len());
    if start >= order.len() {
        return None;
    }
    let item = order.remove(start);
    if !truthy(Some(&item)) {
        return None;
    }
    let at = js::max(0.0, js::min(order.len() as f64, to_num(to)));
    let at = splice_start(at, order.len());
    order.insert(at, item);
    Some(order)
}

fn list_of(v: Option<&Jv>) -> Vec<Jv> {
    match v {
        Some(Jv::Arr(a)) => a.clone(),
        _ => Vec::new(),
    }
}

/// `moveDayCard(from, to)`.
pub fn move_card(cx: &Context, from: Option<&Jv>, to: Option<&Jv>) -> Jv {
    let l = load(cx);
    let next = match moved(&list_of(l.get("order")), from, to) {
        None => l,
        Some(order) => {
            let mut out = l.spread();
            out.set("order", Jv::Arr(order));
            Jv::Obj(out)
        }
    };
    write_next(cx, next)
}

/// `moveTaskFormCard(from, to)`.
pub fn move_task_form(cx: &Context, from: Option<&Jv>, to: Option<&Jv>) -> Jv {
    let l = load(cx);
    let tf = l.get("taskForm").cloned().unwrap_or(Jv::Obj(JsObject::new()));
    let next = match moved(&list_of(tf.get("order")), from, to) {
        None => l,
        Some(order) => {
            let mut t = tf.spread();
            t.set("order", Jv::Arr(order));
            let mut out = l.spread();
            out.set("taskForm", Jv::Obj(t));
            Jv::Obj(out)
        }
    };
    write_next(cx, next)
}

/// `taskFormCardOrder(layout, editing)`.
pub fn card_order(layout: Option<&Jv>, editing: Option<&Jv>) -> R<Jv> {
    if truthy(editing) {
        return Ok(strs(&TASK_FORM_CARD_KEYS));
    }
    let order = get(get(layout, "taskForm")?, "order")?;
    let items = match def(order) {
        Some(Jv::Arr(a)) => a.clone(),
        None => return Err(crate::jsv::jv::type_error("Cannot read properties of undefined (reading 'filter')")),
        Some(Jv::Null) => return Err(crate::jsv::jv::type_error("Cannot read properties of null (reading 'filter')")),
        Some(_) => return Err(crate::jsv::jv::type_error("order.filter is not a function")),
    };
    let mut out = Vec::new();
    for k in items {
        let shown = get(get(layout, "taskForm")?, "shown")?;
        let on = get(shown, &key_of(Some(&k)))?;
        if truthy(on) {
            out.push(k);
        }
    }
    Ok(Jv::Arr(out))
}

/// `cookingShopsIngredients(layout = loadDayLayout())`: the value of
/// `use && shop`.
pub fn cooking_shops(cx: &Context, layout: Option<&Jv>) -> R<Jv> {
    let loaded;
    let layout = match def(layout) {
        None => {
            loaded = load(cx);
            &loaded
        }
        Some(l) => l,
    };
    let cooking = get(Some(layout), "cooking")?;
    let use_ = get(cooking, "use")?;
    if !truthy(use_) {
        return Ok(or_undef(use_.cloned()));
    }
    Ok(or_undef(get(cooking, "shop")?.cloned()))
}
