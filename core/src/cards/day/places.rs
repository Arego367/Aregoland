//! „Aufgaben auf einmal" (4698, card 0 0.1.119; into the core with 4477ahg):
//! how many tasks the Alltag card „Aufgaben" shows at once, the member
//! `alltagAtOnce` of `aregoland_task_places` (value pot `setting_task_places`).
//! Beside it, for the native apps, the stage of one house's tasks (`houses`,
//! 4478au). Where a group's tasks stand is the rest of that value; the web
//! keeps its rules (`task-places.ts`), this piece leaves it as it is.

use crate::doors::keys;
use crate::js::JsObject;
use crate::jsv::jv::{lossy, Jv};
use crate::viewmodel::Context;

use super::js::def;
use super::store;

const CHOICES: [f64; 4] = [2.0, 3.0, 4.0, 5.0];
const DEFAULT: f64 = 3.0;

fn choice(v: Option<&Jv>) -> Option<f64> {
    match def(v) {
        Some(Jv::Num(n)) if CHOICES.contains(n) => Some(*n),
        _ => None,
    }
}

fn stored(cx: &Context) -> Option<JsObject<Jv>> {
    match Jv::parse(&store::read(cx, &keys::AREGOLAND_TASK_PLACES)?) {
        Some(Jv::Obj(o)) => Some(o),
        _ => None,
    }
}

/// `{ value, choices }`.
pub fn at_once(cx: &Context) -> Jv {
    let value = stored(cx).and_then(|o| choice(o.get("alltagAtOnce"))).unwrap_or(DEFAULT);
    let mut o = JsObject::new();
    o.set("value", Jv::Num(value));
    o.set("choices", Jv::Arr(CHOICES.iter().map(|n| Jv::Num(*n)).collect()));
    Jv::Obj(o)
}

/// Stores the number (one that is no choice = the default) and answers the
/// whole value as stored, `null` where the store refused it.
pub fn set_at_once(cx: &Context, n: Option<&Jv>) -> Jv {
    let mut o = whole(cx);
    o.set("alltagAtOnce", Jv::Num(choice(n).unwrap_or(DEFAULT)));
    write(cx, o)
}

/// The value with every member it needs.
fn whole(cx: &Context) -> JsObject<Jv> {
    with_members(stored(cx).unwrap_or_default())
}

fn with_members(mut o: JsObject<Jv>) -> JsObject<Jv> {
    for k in ["groups", "houses", "eventGroups"] {
        if !matches!(o.get(k), Some(Jv::Obj(_))) {
            o.set(k, Jv::Obj(JsObject::new()));
        }
    }
    o
}

fn write(cx: &Context, o: JsObject<Jv>) -> Jv {
    let next = Jv::Obj(o);
    let text = store::stringify(&next).unwrap_or_default();
    if store::write(cx, &keys::AREGOLAND_TASK_PLACES, &text) { next } else { Jv::Null }
}

/// The value an own device sent, for the native apps (4476hv): it stands as
/// it came, with every member it needs; no record = nothing chosen. Each
/// reader takes only what it knows.
pub fn take(cx: &Context, value: Option<&Jv>) -> Jv {
    write(cx, with_members(match def(value) {
        Some(Jv::Obj(o)) => o.clone(),
        _ => JsObject::new(),
    }))
}

const STAGES: [&str; 3] = ["none", "mine", "all"];

/// Where a house's tasks stand in Alltag (`houseTaskStage`): `none` until the person chose.
pub fn house_stage(cx: &Context, id: Option<&Jv>) -> Jv {
    let all = stored(cx);
    let stage = match (all.as_ref().and_then(|o| o.get("houses")), def(id)) {
        (Some(Jv::Obj(houses)), Some(Jv::Str(id))) => houses.get(&lossy(id)).and_then(|h| h.get("stage")).cloned(),
        _ => None,
    };
    stage.filter(|s| STAGES.iter().any(|w| *s == Jv::s(w))).unwrap_or_else(|| Jv::s("none"))
}

/// `setHouseTaskStage`: the whole value as stored, `null` where nothing was written.
pub fn set_house_stage(cx: &Context, id: Option<&Jv>, stage: Option<&Jv>) -> Jv {
    let (Some(Jv::Str(id)), Some(stage)) = (def(id), def(stage).filter(|s| STAGES.iter().any(|w| **s == Jv::s(w)))) else { return Jv::Null };
    let mut o = whole(cx);
    let mut houses = match o.get("houses") {
        Some(Jv::Obj(h)) => h.clone(),
        _ => JsObject::new(),
    };
    let mut place = JsObject::new();
    place.set("stage", stage.clone());
    houses.set(&lossy(id), Jv::Obj(place));
    o.set("houses", Jv::Obj(houses));
    write(cx, o)
}
