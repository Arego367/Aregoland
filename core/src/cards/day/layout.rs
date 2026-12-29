//! Settings → Alltag (5.71) `aregoland_day_layout`, moved from
//! `src/app/lib/day-layout.ts` (3897a): what the Alltag view shows and how —
//! the cards (order; off, closed or open when the view comes up), the week
//! plan offer, the birthdays (shown at all, the reminders for every
//! birthday, 1–99 days/weeks/months, at most five), the shopping list under
//! „Listen" (unset = once it has something on it) and Kochen as an option
//! (0.1.106). The cards of „Neue Aufgabe" (3694) went with 4390: a stored
//! value's old member `taskForm` is dropped like any unknown part.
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

/// A reminder for every birthday: so many days, weeks or months before.
fn rule(count: f64, unit: &str) -> Jv {
    obj(vec![("count", Jv::Num(count)), ("unit", Jv::s(unit))])
}

/// `defaultLayout()`.
pub fn default_layout(cx: &Context) -> Jv {
    let closed = store::read(cx, &keys::AREGOLAND_DAY_COLLAPSE_DEFAULT).as_deref() == Some("collapsed");
    let base = Jv::s(if closed { "closed" } else { "open" });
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

/// What the settings of the birthdays show: `{ show, reminders, more }`;
/// `more` = one more reminder still fits (4477ahe).
pub fn birthdays(cx: &Context) -> Jv {
    let l = load(cx);
    let b = l.get("birthdays");
    let rules = list_of(b.and_then(|b| b.get("reminders")));
    let show = as_bool(b.and_then(|b| b.get("show"))).unwrap_or(true);
    let more = rules.len() < BIRTHDAY_REMINDER_MAX;
    obj(vec![("show", Jv::Bool(show)), ("reminders", Jv::Arr(rules)), ("more", Jv::Bool(more))])
}

/// One change of the birthdays' settings (4477ahe), answers the layout. `set`
/// names only what changed: `show`; `add: true` = one more reminder, a day
/// before, while fewer than five stand; `at` = which reminder, with `count`
/// and/or `unit`, or with `remove: true`. A number or unit that is none
/// leaves the reminder as it was.
pub fn birthdays_set(cx: &Context, set: &Jv) -> Jv {
    let l = load(cx);
    let now = l.get("birthdays");
    let mut rules = list_of(now.and_then(|b| b.get("reminders")));
    let on = |k: &str| as_bool(member(set, k)) == Some(true);
    let at = to_num(member(set, "at"));
    if at >= 0.0 && at.fract() == 0.0 && at < rules.len() as f64 {
        let at = at as usize;
        if on("remove") {
            rules.remove(at);
        } else {
            let mut next = rules[at].spread();
            for k in ["count", "unit"] {
                if let Some(v) = member(set, k) {
                    next.set(k, v.clone());
                }
            }
            if let Some(kept) = clean_rule(&Jv::Obj(next)) {
                rules[at] = kept;
            }
        }
    }
    if on("add") && rules.len() < BIRTHDAY_REMINDER_MAX {
        rules.push(rule(1.0, "days"));
    }
    let mut next = with_member(&l, "birthdays", "reminders", Jv::Arr(rules));
    if let Some(show) = as_bool(member(set, "show")) {
        next = with_member(&next, "birthdays", "show", Jv::Bool(show));
    }
    write_next(cx, next)
}

fn list_of(v: Option<&Jv>) -> Vec<Jv> {
    match v {
        Some(Jv::Arr(a)) => a.clone(),
        _ => Vec::new(),
    }
}

/// The cards that are rows of the settings, in the stored order: „Aus
/// Häusern" is no card any more (4698), the children's only with a linked
/// child. Both keep their place in the stored order all the same.
fn rows(layout: &Jv, children: bool) -> Vec<Jv> {
    let mut order = list_of(layout.get("order"));
    order.retain(|k| !k.is_str("fromSpaces") && (children || !k.is_str("children")));
    order
}

/// What the settings of „Tag" show (4477ahh): `[{ key, state }]`.
pub fn cards(cx: &Context, children: bool) -> Jv {
    let l = load(cx);
    let states = l.get("cards");
    let row = |k: Jv| {
        let state = or_undef(states.and_then(|s| s.get(&key_of(Some(&k)))).cloned());
        obj(vec![("key", k), ("state", state)])
    };
    Jv::Arr(rows(&l, children).into_iter().map(row).collect())
}

/// Moves a card to the place `to` among the rows shown (4477ahh): in the
/// stored order it lands where the row stood that has this place now. A card
/// or a place there is not changes nothing. Answers the layout.
pub fn place_card(cx: &Context, key: Option<&Jv>, to: Option<&Jv>, children: bool) -> Jv {
    let l = load(cx);
    let mut order = list_of(l.get("order"));
    let shown = rows(&l, children);
    let to = to_num(to);
    let goal = if to >= 0.0 && to.fract() == 0.0 { shown.get(to as usize) } else { None };
    let at = |k: &Jv| order.iter().position(|x| x.strict_eq(k));
    let next = match (key.and_then(at), goal.and_then(at)) {
        (Some(from), Some(place)) => {
            let card = order.remove(from);
            order.insert(place, card);
            let mut out = l.spread();
            out.set("order", Jv::Arr(order));
            Jv::Obj(out)
        }
        _ => l,
    };
    write_next(cx, next)
}

/// One change of what Alltag takes from Kochen (5.61, 4477ahh), only what
/// changed: `use`, `suggest`, `shop`. Answers the layout.
pub fn cooking_set(cx: &Context, set: &Jv) -> Jv {
    let l = load(cx);
    let mut cooking = l.get("cooking").map(Jv::spread).unwrap_or_default();
    for k in ["use", "suggest", "shop"] {
        if let Some(on) = as_bool(member(set, k)) {
            cooking.set(k, Jv::Bool(on));
        }
    }
    let mut out = l.spread();
    out.set("cooking", Jv::Obj(cooking));
    write_next(cx, Jv::Obj(out))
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
