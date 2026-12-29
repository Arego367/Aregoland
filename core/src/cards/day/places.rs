//! „Aufgaben auf einmal" (4698, card 0 0.1.119; into the core with 4477ahg):
//! how many tasks the Alltag card „Aufgaben" shows at once, the member
//! `alltagAtOnce` of `aregoland_task_places` (value pot `setting_task_places`).
//! Where a group's and a house's tasks stand is the rest of that value; the
//! web keeps its rules (`task-places.ts`), this piece leaves it as it is.

use crate::doors::keys;
use crate::js::JsObject;
use crate::jsv::jv::Jv;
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
    let mut o = stored(cx).unwrap_or_default();
    for k in ["groups", "houses", "eventGroups"] {
        if !matches!(o.get(k), Some(Jv::Obj(_))) {
            o.set(k, Jv::Obj(JsObject::new()));
        }
    }
    o.set("alltagAtOnce", Jv::Num(choice(n).unwrap_or(DEFAULT)));
    let next = Jv::Obj(o);
    let text = store::stringify(&next).unwrap_or_default();
    if store::write(cx, &keys::AREGOLAND_TASK_PLACES, &text) { next } else { Jv::Null }
}
