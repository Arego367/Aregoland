//! The group area „Essen" (0.1.107), moved from `src/app/lib/food-offers.ts`:
//! meals offered in a Kreis group — with or without a recipe, a day if given,
//! who cooks and who eats along — and recipes sent from Kochen („Rezept
//! schicken", `kind: "recipe"`), which the others read and take over.
//! Modelled on „Wer bringt was" (`bring`) and transported the same way: one
//! package carries the whole offer, only P2P to the group's member devices
//! and through the distributor to my own devices, never via the server.
//!
//! Merge per field and per person (LWW on each stamp):
//!  * title, day, recipe and removal — only the author (`createdBy`, by
//!    account), stamped `contentUpdatedAt` / `deletedAt`;
//!  * „Wer kocht?" — anyone may take an open offer for THEMSELVES; releasing
//!    it („doch nicht") only the cook or the author; stamped `cookUpdatedAt`;
//!  * „Ich ess mit" — one mark per device, each only their own (`eaters`).
//! A member's package that tries anything else is dropped field by field.
//!
//! What lives here: the record `aregoland_food_offers` (read through the
//! shelf, written whole with the cap of 2950c), the readers, the own writers
//! (create, change, cook, eat along, remove), the cleaning of an offer from
//! the wire, the merge with the author rule, and the receipt's questions
//! (refused / waits for the author).
//!
//! What stays on the web (`food-offers.ts`): the events, the ids
//! (`crypto.getRandomValues`), `eatersOf` and `foodRecipeOf` (views over a
//! record the screen already holds, and Kochen's recipe → the offer's form),
//! the distributor's pot with its stamp (`foodStamp`), the outgoing wire form
//! (own-name gate) and its send event, who is a member of the group
//! (`isFoodSenderMember`), the pending queues per line.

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

/// The cap; trimmed first are removed offers (2950c).
const CAP: usize = 200;
/// Wire limits.
const TITLE_MAX: usize = 200;
const LINE_MAX: usize = 500;
const LIST_MAX: usize = 100;
const EATERS_MAX: usize = 200;

fn store() -> AreaStore {
    AreaStore { key: keys::AREGOLAND_FOOD_OFFERS, cap: CAP, mark_stamp: "deletedAt" }
}

#[derive(Debug, Clone)]
pub enum FoodQuery {
    /// `readAll()` (JSON text) — the distributor's state and backfill.
    List,
    /// `loadFoodOffers(groupId)` (JSON text).
    Load { group_id: String },
    /// `foodOfferCount(groupId)`.
    Count { group_id: String },
    /// `isFoodOfferRefused(incoming, sender)`.
    Refused { incoming: Option<String> },
    /// `foodOfferWaitsForAuthor(incoming, sender)`.
    Waits { incoming: Option<String>, sender: String, answers: Option<Value> },
}

/// `FoodOfferInput` and `me` as the adapter hands them over: every member the
/// code reads as JSON text (`None` = `undefined`).
#[derive(Debug, Clone)]
pub struct Input {
    pub title: String,
    pub day: Option<String>,
    pub recipe: Option<String>,
    pub i_cook: bool,
    pub kind: Option<String>,
    pub device_id: Option<String>,
    pub name: Option<String>,
}

#[derive(Debug, Clone)]
pub enum FoodAction {
    /// `createFoodOffer` with the adapter's id; `audience` the members ticked
    /// in „… zuweisen" (4115t, JSON text, absent = the whole group). A change
    /// (`Update`) keeps the audience the offer was made with.
    Create { group_id: String, id: String, input: Input, audience: Option<String>, answers: Option<Value> },
    /// `updateFoodOffer(id, input, me)`.
    Update { id: String, input: Input, answers: Option<Value> },
    /// `setFoodCook(id, cook)`: `cook` = its `deviceId` / `name` as JSON text, absent for `null`.
    Cook { id: String, cook: Option<(Option<String>, Option<String>)>, answers: Option<Value> },
    /// `setFoodEating(id, me, on)`.
    Eat { id: String, device_id: Option<String>, name: Option<String>, on: bool, answers: Option<Value> },
    /// `removeFoodOffer(id)`.
    Remove { id: String, answers: Option<Value> },
    /// `applyReceivedFoodOffer(incoming, sender)` (`sender` set) and
    /// `applySyncedFoodOffer(incoming)` (absent).
    Merge { incoming: Option<String>, sender: Option<String>, answers: Option<Value> },
    /// The record half of `removeGroupFoodOffersLocal(groupId)`.
    RemoveGroup { group_id: String, answers: Option<Value> },
    /// The record half of `moveGroupFoodOffersLocal(from, to)`.
    Move { from: String, to: String, answers: Option<Value> },
    /// `dropFoodOfferLocal(id)` — a removal note from my own device.
    Drop { id: Option<String>, answers: Option<Value> },
}

impl FoodQuery {
    pub fn parse(v: Value) -> Result<FoodQuery, String> {
        let (q, mut m) = Members::tagged(v, "q", "food question")?;
        let q = match q.as_str() {
            "list" => FoodQuery::List,
            "load" => FoodQuery::Load { group_id: m.string("groupId")? },
            "count" => FoodQuery::Count { group_id: m.string("groupId")? },
            "refused" => FoodQuery::Refused { incoming: m.opt_string("incoming")? },
            "waits" => FoodQuery::Waits { incoming: m.opt_string("incoming")?, sender: m.string("sender")?, answers: m.value("answers") },
            other => return Err(format!("food question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(q)
    }
}

fn input(m: &mut Members) -> Result<Input, String> {
    Ok(Input {
        title: m.string("title")?,
        day: m.opt_string("day")?,
        recipe: m.opt_string("recipe")?,
        i_cook: m.bool("iCook")?,
        kind: m.opt_string("kind")?,
        device_id: m.opt_string("deviceId")?,
        name: m.opt_string("name")?,
    })
}

impl FoodAction {
    pub fn parse(v: Value) -> Result<FoodAction, String> {
        let (op, mut m) = Members::tagged(v, "op", "food action")?;
        let a = match op.as_str() {
            "create" => FoodAction::Create { group_id: m.string("groupId")?, id: m.string("id")?, input: input(&mut m)?, audience: m.opt_string("audience")?, answers: m.value("answers") },
            "update" => FoodAction::Update { id: m.string("id")?, input: input(&mut m)?, answers: m.value("answers") },
            "cook" => {
                let cook = match m.value("cook") {
                    None | Some(Value::Null) => None,
                    Some(c) => {
                        let mut c = Members::object(c, "food cook")?;
                        let who = (c.opt_string("deviceId")?, c.opt_string("name")?);
                        c.done()?;
                        Some(who)
                    }
                };
                FoodAction::Cook { id: m.string("id")?, cook, answers: m.value("answers") }
            }
            "eat" => FoodAction::Eat { id: m.string("id")?, device_id: m.opt_string("deviceId")?, name: m.opt_string("name")?, on: m.bool("on")?, answers: m.value("answers") },
            "remove" => FoodAction::Remove { id: m.string("id")?, answers: m.value("answers") },
            "merge" => FoodAction::Merge { incoming: m.opt_string("incoming")?, sender: m.opt_string("sender")?, answers: m.value("answers") },
            "removeGroup" => FoodAction::RemoveGroup { group_id: m.string("groupId")?, answers: m.value("answers") },
            "move" => FoodAction::Move { from: m.string("from")?, to: m.string("to")?, answers: m.value("answers") },
            "drop" => FoodAction::Drop { id: m.opt_string("id")?, answers: m.value("answers") },
            other => return Err(format!("food action: unknown variant `{other}`")),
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

/// `o.day ?? "9999"`.
fn day_key(o: &Jv) -> Jv {
    match jsx::get(Some(o), "day") {
        None | Some(Jv::Null) => Jv::s("9999"),
        Some(d) => d.clone(),
    }
}

/// `loadFoodOffers(groupId)`: visible offers of a group (not removed), by day
/// („Ohne Tag" last), then newest first.
fn load(list: &[Jv], group_id: &str) -> Result<Vec<Jv>, CoreError> {
    let g = Jv::s(group_id);
    let mut out = Vec::new();
    for o in list {
        if area::in_group(o, &g)? && !jsx::truthy(jsx::get(Some(o), "deleted")) {
            out.push(o.clone());
        }
    }
    // `if (da !== db) return da < db ? -1 : 1; return a.createdAt < b.createdAt ? 1 : -1;`
    jsx::v8_sort(&mut out, &mut |a, b| {
        let (da, db) = (day_key(a), day_key(b));
        if !da.strict_eq(&db) {
            return jsx::lt(Some(&da), Some(&db));
        }
        !jsx::lt(jsx::get(Some(a), "createdAt"), jsx::get(Some(b), "createdAt"))
    });
    Ok(out)
}

fn count(list: &[Jv], group_id: &str) -> Result<usize, CoreError> {
    let g = Jv::s(group_id);
    let mut n = 0;
    for o in list {
        if area::in_group(o, &g)? && !jsx::truthy(jsx::get(Some(o), "deleted")) {
            n += 1;
        }
    }
    Ok(n)
}

pub fn query(cx: &Context, q: FoodQuery) -> Result<Value, CoreError> {
    let s = store();
    match q {
        FoodQuery::List => Ok(Value::String(Jv::Arr(s.read(cx)).text())),
        FoodQuery::Load { group_id } => Ok(Value::String(Jv::Arr(load(&s.read(cx), &group_id)?).text())),
        FoodQuery::Count { group_id } => Ok(json!(count(&s.read(cx), &group_id)?)),
        FoodQuery::Refused { incoming } => {
            // `isFoodOfferRefused`: a known id from another group — sending
            // it again changes nothing.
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
        FoodQuery::Waits { incoming, sender, answers } => {
            // `foodOfferWaitsForAuthor`: an offer this device does not hold
            // yet, from someone who is not its author — waits, not refused.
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

/// An input's members as values.
struct In {
    title: Vec<u16>,
    day: Option<Jv>,
    recipe: Option<Jv>,
    i_cook: bool,
    kind: Option<Jv>,
    device_id: Option<Jv>,
    name: Option<Jv>,
}

fn read_input(i: Input) -> Result<In, CoreError> {
    Ok(In {
        title: text::trim(&u16s(&i.title)).to_vec(),
        day: area::value(i.day)?,
        recipe: area::value(i.recipe)?,
        i_cook: i.i_cook,
        kind: area::value(i.kind)?,
        device_id: area::value(i.device_id)?,
        name: area::value(i.name)?,
    })
}

pub fn act(cx: &Context, a: FoodAction) -> Result<Value, CoreError> {
    let now = now_of(cx);
    let answers = match &a {
        FoodAction::Create { answers, .. }
        | FoodAction::Update { answers, .. }
        | FoodAction::Cook { answers, .. }
        | FoodAction::Eat { answers, .. }
        | FoodAction::Remove { answers, .. }
        | FoodAction::Merge { answers, .. }
        | FoodAction::RemoveGroup { answers, .. }
        | FoodAction::Move { answers, .. }
        | FoodAction::Drop { answers, .. } => answers.clone(),
    };
    let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
    let ask = &mut ask;
    let r = (|| -> Run<Value> {
        match a {
            FoodAction::Create { group_id, id, input, audience, .. } => create(cx, ask, &group_id, id, read_input(input)?, area::value(audience)?.as_ref(), now),
            FoodAction::Update { id, input, .. } => update(cx, ask, &id, read_input(input)?, now),
            FoodAction::Cook { id, cook, .. } => {
                let (who, name) = match cook {
                    Some((d, n)) => (area::value(d)?, area::value(n)?),
                    None => (None, None),
                };
                mutate(cx, ask, &id, now, |o| {
                    let mut x = Lit::new();
                    x.spread(Some(o));
                    x.set("cookDeviceId", who);
                    x.set("cookName", name);
                    x.set("cookUpdatedAt", Some(iso_now(now)));
                    Ok(x.done())
                })
            }
            FoodAction::Eat { id, device_id, name, on, .. } => {
                let (device_id, name) = (area::value(device_id)?, area::value(name)?);
                mutate(cx, ask, &id, now, |o| {
                    let mut eaters = Vec::new();
                    for e in eaters_of(o)? {
                        if !jsx::same(jsx::prop(Some(e), "deviceId")?, device_id.as_ref()) {
                            eaters.push(e.clone());
                        }
                    }
                    let mut e = Lit::new();
                    e.set("deviceId", device_id);
                    e.set("name", name);
                    e.set("on", Some(Jv::Bool(on)));
                    e.set("updatedAt", Some(iso_now(now)));
                    eaters.push(e.done());
                    let mut x = Lit::new();
                    x.spread(Some(o));
                    x.set("eaters", Some(Jv::Arr(eaters)));
                    Ok(x.done())
                })
            }
            FoodAction::Remove { id, .. } => mutate(cx, ask, &id, now, |o| {
                let mut x = Lit::new();
                x.spread(Some(o));
                x.set("deleted", Some(Jv::Bool(true)));
                x.set("deletedAt", Some(iso_now(now)));
                Ok(x.done())
            }),
            FoodAction::Merge { incoming, sender, .. } => {
                let incoming = area::value(incoming)?;
                match sender {
                    Some(sender) => {
                        if sender.is_empty() {
                            return Ok(json!({ "ok": false, "placed": Value::Null }));
                        }
                        if !merge(cx, ask, incoming.as_ref(), Some(&Jv::s(&sender)), now)? {
                            return Ok(json!({ "ok": false, "placed": Value::Null }));
                        }
                        // The merged state goes on to my other devices.
                        let list = store().read(cx);
                        let placed = area::find_index(&list, jsx::get(incoming.as_ref(), "id"))?.map(|i| list[i].text());
                        Ok(json!({ "ok": true, "placed": placed }))
                    }
                    None => Ok(json!({ "ok": merge(cx, ask, incoming.as_ref(), None, now)?, "placed": Value::Null })),
                }
            }
            FoodAction::RemoveGroup { group_id, .. } => remove_group(cx, ask, &group_id, now),
            FoodAction::Move { from, to, .. } => move_group(cx, ask, &from, &to, now),
            FoodAction::Drop { id, .. } => {
                let id = area::value(id)?;
                let s = store();
                let all = s.read(cx);
                let mut rest = Vec::new();
                for o in &all {
                    if !jsx::same(jsx::prop(Some(o), "id")?, id.as_ref()) {
                        rest.push(o.clone());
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

/// `o.eaters` as `filter` / `map` read it: an array, else the `TypeError`.
fn eaters_of(o: &Jv) -> Result<&[Jv], CoreError> {
    match jsx::prop(Some(o), "eaters")? {
        Some(Jv::Arr(a)) => Ok(a),
        _ => Err(jsx::type_err()),
    }
}

/// `createFoodOffer` — the wire form for the fan-out, `null` when not stored
/// (an audience that is no list of member ids stores nothing, 4115t).
fn create(cx: &Context, ask: &mut Ask, group_id: &str, id: String, i: In, audience: Option<&Jv>, now: f64) -> Run<Value> {
    let Ok(audience) = area::audience(audience) else { return Ok(Value::Null) };
    if i.title.is_empty() {
        return Ok(Value::Null);
    }
    let sent = matches!(&i.kind, Some(k) if k.is_str("recipe"));
    if sent && !jsx::truthy(i.recipe.as_ref()) {
        return Ok(Value::Null);
    }
    let at = iso_now(now);
    let mut o = Lit::new();
    o.set("id", Some(Jv::s(&id)));
    o.set("groupId", Some(Jv::s(group_id)));
    if sent {
        o.set("kind", Some(Jv::s("recipe")));
    }
    o.set("title", Some(area::cut(&i.title, TITLE_MAX)));
    if jsx::truthy(i.day.as_ref()) && !sent {
        o.set("day", i.day);
    }
    if jsx::truthy(i.recipe.as_ref()) {
        o.set("recipe", i.recipe);
    }
    o.set("contentUpdatedAt", Some(at.clone()));
    if i.i_cook && !sent {
        o.set("cookDeviceId", i.device_id.clone());
        o.set("cookName", i.name.clone());
    }
    o.set("cookUpdatedAt", Some(at.clone()));
    o.set("eaters", Some(Jv::Arr(Vec::new())));
    o.set("createdBy", i.device_id);
    o.set("createdByName", i.name);
    o.set("createdAt", Some(at));
    o.set("audience", audience);
    let offer = o.done();
    let s = store();
    let mut all = s.read(cx);
    // Above the cap nothing is pushed out silently (2950c).
    if all.iter().filter(|o| !area::marked(o)).count() >= CAP {
        return Ok(Value::Null);
    }
    all.push(offer.clone());
    if !s.write(cx, ask, all, now)? {
        return Ok(Value::Null);
    }
    Ok(Value::String(offer.text()))
}

/// `updateFoodOffer` — the author's fields; „Ich koche" sets or releases the
/// author as cook.
fn update(cx: &Context, ask: &mut Ask, id: &str, i: In, now: f64) -> Run<Value> {
    if i.title.is_empty() {
        return Ok(Value::Null);
    }
    mutate(cx, ask, id, now, |o| {
        let mine = jsx::same(jsx::get(Some(o), "cookDeviceId"), i.device_id.as_ref());
        let mut x = Lit::new();
        x.spread(Some(o));
        x.set("title", Some(area::cut(&i.title, TITLE_MAX)));
        x.set("contentUpdatedAt", Some(iso_now(now)));
        if i.i_cook && !mine {
            x.set("cookDeviceId", i.device_id.clone());
            x.set("cookName", i.name.clone());
            x.set("cookUpdatedAt", Some(iso_now(now)));
        } else if !i.i_cook && mine {
            x.set("cookDeviceId", None);
            x.set("cookName", None);
            x.set("cookUpdatedAt", Some(iso_now(now)));
        }
        if jsx::truthy(i.day.as_ref()) {
            x.set("day", i.day.clone());
        } else {
            x.0.remove("day");
        }
        if jsx::truthy(i.recipe.as_ref()) {
            x.set("recipe", i.recipe.clone());
        } else {
            x.0.remove("recipe");
        }
        Ok(x.done())
    })
}

/// `mutate(id, fn)`: write, then the new offer (stored first, then announced,
/// 1409g); `null` when there is no such offer or it was not stored.
fn mutate(cx: &Context, ask: &mut Ask, id: &str, now: f64, f: impl FnOnce(&Jv) -> Run<Jv>) -> Run<Value> {
    let s = store();
    let mut all = s.read(cx);
    let Some(i) = area::find_index(&all, Some(&Jv::s(id)))? else { return Ok(Value::Null) };
    let next = f(&all[i])?;
    all[i] = next.clone();
    if !s.write(cx, ask, all, now)? {
        return Ok(Value::Null);
    }
    Ok(Value::String(next.text()))
}

/// `cleanText(v, max)`: a string cut to `max`, else `""`.
fn clean_text(v: Option<&Jv>, max: usize) -> Jv {
    match v {
        Some(Jv::Str(s)) => area::cut(s, max),
        _ => Jv::s(""),
    }
}

/// `cleanRecipe(v)`: the ingredients with a name, the steps as text, the
/// servings 1–99 rounded; `None` when neither ingredients nor steps are left.
fn clean_recipe(v: Option<&Jv>) -> Option<Jv> {
    let r = match v {
        Some(r @ (Jv::Obj(_) | Jv::Arr(_))) => r,
        _ => return None,
    };
    let f = |k: &str| jsx::get(Some(r), k);
    let mut ingredients = Vec::new();
    if let Some(Jv::Arr(list)) = f("ingredients") {
        let named: Vec<&Jv> = list.iter().filter(|i| matches!(i, Jv::Obj(_) | Jv::Arr(_)) && matches!(jsx::get(Some(i), "name"), Some(Jv::Str(_)))).take(LIST_MAX).collect();
        for i in named {
            let name = clean_text(jsx::get(Some(i), "name"), LINE_MAX);
            if !name.truthy() {
                continue;
            }
            let mut x = Lit::new();
            x.set("name", Some(name));
            if let Some(Jv::Str(a)) = jsx::get(Some(i), "amount") {
                if !a.is_empty() {
                    x.set("amount", Some(area::cut(a, LINE_MAX)));
                }
            }
            ingredients.push(x.done());
        }
    }
    let steps: Vec<Jv> = match f("steps") {
        Some(Jv::Arr(list)) => list.iter().filter_map(|s| match s {
            Jv::Str(t) => Some(t),
            _ => None,
        }).take(LIST_MAX).map(|t| area::cut(t, LINE_MAX)).collect(),
        _ => Vec::new(),
    };
    // `typeof r.servings === "number" && r.servings >= 1 && r.servings <= 99 ? Math.round(r.servings) : undefined`
    let servings = match f("servings") {
        Some(Jv::Num(n)) if *n >= 1.0 && *n <= 99.0 => Some((n + 0.5).floor()),
        _ => None,
    };
    if ingredients.is_empty() && steps.is_empty() {
        return None;
    }
    let mut x = Lit::new();
    x.set("ingredients", Some(Jv::Arr(ingredients)));
    x.set("steps", Some(Jv::Arr(steps)));
    if let Some(n) = servings.filter(|n| *n != 0.0) {
        x.set("servings", Some(Jv::Num(n)));
    }
    Some(x.done())
}

/// `cleanEaters(v)`: one valid, bounded mark per device.
fn clean_eaters(ask: &mut Ask, v: Option<&Jv>, now: f64) -> Vec<Jv> {
    let Some(Jv::Arr(list)) = v else { return Vec::new() };
    let mut seen: Vec<Vec<u16>> = Vec::new();
    let mut out = Vec::new();
    for e in list {
        if !e.truthy() {
            continue;
        }
        let f = |k: &str| jsx::get(Some(e), k);
        let Some(Jv::Str(id)) = f("deviceId") else { continue };
        if id.is_empty() || id.len() > area::ID_MAX || seen.contains(id) {
            continue;
        }
        if !stamp::acceptable(ask, f("updatedAt"), now) {
            continue;
        }
        seen.push(id.clone());
        let mut x = Lit::new();
        x.set("deviceId", Some(Jv::Str(id.clone())));
        if let Some(Jv::Str(n)) = f("name") {
            x.set("name", Some(area::cut(n, area::NAME_MAX)));
        }
        x.set("on", Some(Jv::Bool(matches!(f("on"), Some(Jv::Bool(true))))));
        x.set("updatedAt", f("updatedAt").cloned());
        out.push(x.done());
        if out.len() >= EATERS_MAX {
            break;
        }
    }
    out
}

/// `/^\d{4}-\d{2}-\d{2}$/` (ASCII digits, no trailing newline).
fn is_day(s: &[u16]) -> bool {
    let digit = |c: u16| (b'0' as u16..=b'9' as u16).contains(&c);
    s.len() == 10 && s[4] == b'-' as u16 && s[7] == b'-' as u16 && s.iter().enumerate().all(|(i, &c)| i == 4 || i == 7 || digit(c))
}

/// A `Map` keyed by SameValueZero, in insertion order (`eaters`).
struct ByDevice(Vec<(Option<Jv>, Jv)>);

impl ByDevice {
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

/// The pure merge, shared by the way from a member and the way from my own
/// device (1655). `sender` (2950c) is the proven sender of a MEMBER's state.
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
    let cook_id = match f("cookDeviceId") {
        Some(c @ Jv::Str(t)) if !t.is_empty() => Some(c.clone()),
        _ => None,
    };
    let mut clean = Lit::new();
    clean.set("id", Some(Jv::Str(id.clone())));
    clean.set("groupId", Some(Jv::Str(group.clone())));
    if matches!(f("kind"), Some(k) if k.is_str("recipe")) {
        clean.set("kind", Some(Jv::s("recipe")));
    }
    let title = clean_text(f("title"), TITLE_MAX);
    clean.set("title", Some(if title.truthy() { title } else { Jv::s("—") }));
    if let Some(d @ Jv::Str(t)) = f("day") {
        if is_day(t) {
            clean.set("day", Some(d.clone()));
        }
    }
    if let Some(r) = clean_recipe(f("recipe")) {
        clean.set("recipe", Some(r));
    }
    clean.set("contentUpdatedAt", Some(if stamp::acceptable(ask, f("contentUpdatedAt"), now) { f("contentUpdatedAt").cloned().unwrap() } else { Jv::s("") }));
    if let Some(c) = &cook_id {
        clean.set("cookDeviceId", Some(c.clone()));
        if let Some(Jv::Str(n)) = f("cookName") {
            clean.set("cookName", Some(area::cut(n, area::NAME_MAX)));
        }
    }
    clean.set("cookUpdatedAt", Some(if stamp::acceptable(ask, f("cookUpdatedAt"), now) { f("cookUpdatedAt").cloned().unwrap() } else { Jv::s("") }));
    clean.set("eaters", Some(Jv::Arr(clean_eaters(ask, f("eaters"), now))));
    clean.set("createdBy", Some(match f("createdBy") {
        Some(c @ Jv::Str(_)) => c.clone(),
        _ => Jv::s(""),
    }));
    if let Some(Jv::Str(n)) = f("createdByName") {
        clean.set("createdByName", Some(area::cut(n, area::NAME_MAX)));
    }
    clean.set("createdAt", Some(if stamp::acceptable(ask, f("createdAt"), now) { f("createdAt").cloned().unwrap() } else { iso_now(now) }));
    if matches!(f("deleted"), Some(Jv::Bool(true))) && stamp::acceptable(ask, f("deletedAt"), now) {
        clean.set("deleted", Some(Jv::Bool(true)));
        clean.set("deletedAt", f("deletedAt").cloned());
    }
    clean.set("audience", audience);
    let cl = clean.done();
    let cf = |k: &str| jsx::get(Some(&cl), k);
    let clean_eaters: Vec<Jv> = match cf("eaters") {
        Some(Jv::Arr(a)) => a.clone(),
        _ => Vec::new(),
    };
    let mut all = s.read(cx);
    let Some(idx) = area::find_index(&all, cf("id"))? else {
        // A new offer only from its author; the author can only bring their
        // own eat mark (and cook) along.
        let mut o = clean.clone();
        if let Some(sender) = sender {
            if !ask.same_account(cf("createdBy"), Some(sender)) {
                return Ok(false);
            }
            let eaters: Vec<Jv> = clean_eaters.into_iter().filter(|e| ask.same_account(jsx::get(Some(e), "deviceId"), Some(sender))).collect();
            o.set("eaters", Some(Jv::Arr(eaters)));
            let cook_ok = !jsx::truthy(cf("cookDeviceId")) || ask.same_account(cf("cookDeviceId"), Some(sender));
            if !cook_ok {
                o.set("cookDeviceId", None);
                o.set("cookName", None);
            }
        }
        all.push(o.done());
        return s.write(cx, ask, all, now); // not stored ⇒ not taken
    };
    let local = all[idx].clone();
    let lf = |k: &str| jsx::get(Some(&local), k);
    if sender.is_some() && !jsx::same(lf("groupId"), cf("groupId")) {
        return Ok(false);
    }
    let by_author = match sender {
        None => true,
        Some(sender) => ask.same_account(lf("createdBy"), Some(sender)) && ask.same_account(lf("createdBy"), cf("createdBy")),
    };
    // The audience stays the one stored first (4115t): it comes with `local`.
    let mut next = Lit::new();
    next.spread(Some(&local));
    if by_author && stamp::newer(ask, cf("contentUpdatedAt"), lf("contentUpdatedAt"), now) {
        next.set("title", cf("title").cloned());
        next.set("contentUpdatedAt", cf("contentUpdatedAt").cloned());
        if jsx::truthy(cf("day")) {
            next.set("day", cf("day").cloned());
        } else {
            next.0.remove("day");
        }
        if jsx::truthy(cf("recipe")) {
            next.set("recipe", cf("recipe").cloned());
        } else {
            next.0.remove("recipe");
        }
    }
    if by_author && stamp::newer(ask, cf("deletedAt"), lf("deletedAt"), now) {
        next.set("deleted", cf("deleted").cloned());
        next.set("deletedAt", cf("deletedAt").cloned());
    }
    if stamp::newer(ask, cf("cookUpdatedAt"), lf("cookUpdatedAt"), now) {
        let (was, cook) = (lf("cookDeviceId"), cf("cookDeviceId"));
        // Take it only for yourself; release only your own cooking — or as the author.
        let allowed = match sender {
            None => true,
            Some(sender) => {
                jsx::same(cook, was)
                    || if jsx::truthy(cook) { ask.same_account(cook, Some(sender)) } else { by_author || ask.same_account(was, Some(sender)) }
            }
        };
        if allowed {
            next.set("cookDeviceId", cook.cloned());
            next.set("cookName", cf("cookName").cloned());
            next.set("cookUpdatedAt", cf("cookUpdatedAt").cloned());
        }
    }
    // `new Map(local.eaters.map((e) => [e.deviceId, e]))`
    let mut eaters = ByDevice(Vec::new());
    for e in eaters_of(&local)? {
        eaters.set(jsx::prop(Some(e), "deviceId")?, e.clone());
    }
    for e in &clean_eaters {
        let key = jsx::get(Some(e), "deviceId");
        let cur = eaters.get(key).cloned();
        if cur.as_ref().is_some_and(Jv::truthy) && !stamp::newer(ask, jsx::get(Some(e), "updatedAt"), jsx::get(cur.as_ref(), "updatedAt"), now) {
            continue;
        }
        if let Some(sender) = sender {
            if !ask.same_account(key, Some(sender)) {
                continue;
            }
        }
        eaters.set(key, e.clone());
    }
    next.set("eaters", Some(Jv::Arr(eaters.0.into_iter().map(|(_, v)| v).collect())));
    all[idx] = next.done();
    s.write(cx, ask, all, now)
}

/// The record half of `removeGroupFoodOffersLocal(groupId)` (11.26).
/// `gone`: the offers that went (`[]` when nothing was stored).
fn remove_group(cx: &Context, ask: &mut Ask, group_id: &str, now: f64) -> Run<Value> {
    let s = store();
    let all = s.read(cx);
    let g = Jv::s(group_id);
    let mut gone = Vec::new();
    for o in &all {
        if area::in_group(o, &g)? {
            gone.push(o.clone());
        }
    }
    let mut rest = Vec::new();
    for o in &all {
        if !area::in_group(o, &g)? {
            rest.push(o.clone());
        }
    }
    if rest.len() == all.len() || !s.write(cx, ask, rest, now)? {
        gone.clear();
    }
    Ok(json!({ "gone": Jv::Arr(gone).text() }))
}

/// The record half of `moveGroupFoodOffersLocal(from, to)` (1414).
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
        .map(|o| {
            if jsx::same(jsx::get(Some(&o), "groupId"), Some(&f)) {
                n += 1;
                let mut x = Lit::new();
                x.spread(Some(&o));
                x.set("groupId", Some(t.clone()));
                x.done()
            } else {
                o
            }
        })
        .collect();
    if n == 0 {
        return zero();
    }
    let moved: Vec<Jv> = next.iter().filter(|o| jsx::same(jsx::get(Some(o), "groupId"), Some(&t))).cloned().collect();
    if !s.write(cx, ask, next, now)? {
        return zero(); // not stored ⇒ not moved
    }
    Ok(json!({ "n": n, "moved": Jv::Arr(moved).text() }))
}
