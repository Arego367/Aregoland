//! Card 5's Wochenplan helper against the web app's vectors
//! (`week-plan.json`, 4460v; writer `scripts/native-shared/vectors/week-plan.ts`,
//! written before `week-plan.ts` ran on the core). Every step replays as the
//! adapter drives part `weekPlan`: the week questions, the marker read through
//! the store's list (the shelf of a refused write first, as `readLocal`
//! reads), marking (what is written), the impulse, and copying last week's
//! meals one `copyStep` at a time with card 14's `mealPlan` `add` in between
//! (the ids the writer drew, the step's clock, a store that may refuse).

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use aregoland_core::doors::{KeyFamily, LocalKey};
use aregoland_core::js::JsObject;
use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::{MemoryStore, Store, StoreError};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

pub const HANDLED: &str = "aregoland_week_plan_handled";
pub const PLAN: &str = "aregoland_meal_plan";
const SHELF_MAX: usize = 512 * 1024;
const SHELF_TOTAL: usize = 2 * 1024 * 1024;

/// The browser's store with the web's shelf of refused writes.
#[derive(Default)]
pub struct Browser {
    inner: MemoryStore,
    shelf: Mutex<Vec<(String, String)>>,
    pub full: AtomicBool,
}

fn units(s: &str) -> usize {
    s.encode_utf16().count()
}

impl Store for Browser {
    fn get(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        if let Some((_, v)) = self.shelf.lock().unwrap().iter().find(|(k, _)| k == key.name()) {
            return Ok(Some(v.clone().into_bytes()));
        }
        self.inner.get(key)
    }
    fn get_committed(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        self.inner.get(key)
    }
    fn put(&self, key: &LocalKey, value: &[u8]) -> Result<(), StoreError> {
        let text = String::from_utf8(value.to_vec()).unwrap();
        let mut shelf = self.shelf.lock().unwrap();
        if self.full.load(Ordering::SeqCst) {
            shelf.retain(|(k, _)| k != key.name());
            let total: usize = shelf.iter().map(|(k, v)| units(k) + units(v)).sum();
            let cost = units(key.name()) + units(&text);
            if cost <= SHELF_MAX && total + cost <= SHELF_TOTAL {
                shelf.push((key.name().to_string(), text));
            }
            return Err(StoreError::Backend("QuotaExceededError".into()));
        }
        self.inner.put(key, value)?;
        shelf.retain(|(k, _)| k != key.name());
        for (k, v) in shelf.drain(..) {
            self.inner.put(&LocalKey::known(&k).unwrap(), v.as_bytes())?;
        }
        Ok(())
    }
    fn remove(&self, key: &LocalKey) -> Result<(), StoreError> {
        self.inner.remove(key)
    }
    fn members(&self, family: &KeyFamily) -> Result<Vec<LocalKey>, StoreError> {
        self.inner.members(family)
    }
}

impl Browser {
    /// The store as a step left it: committed text and shelf.
    fn set(&self, key: &str, committed: Option<&str>, shelved: Option<&str>) {
        let k = LocalKey::known(key).unwrap();
        match committed {
            Some(t) => self.inner.put(&k, t.as_bytes()).unwrap(),
            None => self.inner.remove(&k).unwrap(),
        }
        let mut shelf = self.shelf.lock().unwrap();
        shelf.retain(|(n, _)| n != key);
        if let Some(t) = shelved {
            shelf.push((key.to_string(), t.to_string()));
        }
    }
}

pub fn model(store: Arc<Browser>, now: i64) -> AppModel {
    AppModel::new(Context { store, world: World::Test, changes: Changes::new(), clock: Clock::fixed(now) })
}

pub fn obj(members: Vec<(&str, Jv)>) -> Jv {
    let mut o = JsObject::new();
    for (k, v) in members {
        o.set(k, v);
    }
    Jv::Obj(o)
}

/// One question of part `weekPlan`: the value, or the error's text.
pub fn ask(m: &AppModel, q: &str, args: &Jv) -> Result<Jv, String> {
    match m.query(Card::Day, json!({ "weekPlan": { "q": q, "args": args.text() } })) {
        Ok(Value::String(t)) => Ok(Jv::parse(&t).unwrap().get("v").cloned().unwrap()),
        Ok(v) => panic!("an answer that is no text: {v}"),
        Err(e) => Err(e.to_string()),
    }
}

/// `readLocalList(key)` over a stored text.
pub fn local_list(raw: Option<&str>) -> Jv {
    match raw.filter(|t| !t.is_empty()).and_then(Jv::parse) {
        Some(Jv::Arr(a)) => Jv::Arr(a),
        _ => Jv::Arr(Vec::new()),
    }
}

/// What a step records as its answer.
fn ret(r: Result<Option<Jv>, String>) -> Value {
    match r {
        Ok(None) => Value::Null,
        Ok(Some(v)) => Value::String(v.text()),
        Err(e) => {
            assert!(e.contains("TypeError"), "an error that is no TypeError: {e}");
            json!({ "throws": "TypeError" })
        }
    }
}

/// `toDateStr(new Date(ms))` (the writer's clock lies in the middle of a day).
fn date_of(ms: i64) -> String {
    let z = ms.div_euclid(86_400_000) + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let mo = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(mo <= 2);
    format!("{y:04}-{mo:02}-{d:02}")
}

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/week-plan.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// An argument of the step (its JSON text; absent = none).
fn a(st: &Value, k: &str) -> Option<Jv> {
    st[k].as_str().map(|t| Jv::parse(t).unwrap())
}

/// `readLocal(key)` after a step: the shelf first.
fn read_after(st: &Value, key: &str) -> Option<String> {
    st["after"]["shelf"][key].as_str().or_else(|| st["after"]["store"][key].as_str()).map(str::to_string)
}

fn ids_of(text: Option<&str>) -> Vec<String> {
    match text.and_then(Jv::parse) {
        Some(Jv::Arr(a)) => a.iter().map(|r| match r.get("id") {
            Some(Jv::Str(s)) => String::from_utf16_lossy(s),
            _ => String::new(),
        }).collect(),
        _ => Vec::new(),
    }
}

/// `copyPreviousWeekMeals(day)` as the adapter runs it; the count or the error.
fn copy(m: &mut AppModel, day: Option<Jv>, ids: &mut std::vec::IntoIter<String>) -> Result<Option<Jv>, String> {
    let list = match m.query(Card::Cooking, json!({ "mealPlan": { "q": "list" } })).unwrap() {
        Value::String(t) => Jv::parse(&t).unwrap(),
        v => panic!("{v}"),
    };
    let Jv::Arr(mut known) = list else { panic!("no list") };
    let mut at: Option<Jv> = None;
    let mut added = 0.0;
    loop {
        let mut args = vec![("meals", Jv::Arr(known.clone()))];
        if let Some(d) = &day {
            args.push(("day", d.clone()));
        }
        if let Some(p) = &at {
            args.push(("at", p.clone()));
        }
        let next = ask(m, "copyStep", &obj(args))?;
        if matches!(next, Jv::Null) {
            return Ok(Some(Jv::Num(added)));
        }
        at = next.get("at").cloned();
        let Some(Jv::Obj(input)) = next.get("add") else { panic!("no add") };
        let entries: Vec<Value> = input.iter().map(|(k, v)| {
            let undef = matches!(v, Jv::Obj(o) if o.len() == 1 && o.contains("\u{0}u"));
            json!([k, if undef { Value::Null } else { Value::String(v.text()) }])
        }).collect();
        let id = ids.next().unwrap_or_else(|| "refused".into());
        let done = m.act(Card::Cooking, json!({ "mealPlan": { "op": "add", "entries": entries, "id": id } })).unwrap();
        if done["ok"] != json!(true) {
            continue;
        }
        known.push(Jv::parse(done["record"].as_str().unwrap()).unwrap());
        added += 1.0;
    }
}

pub fn replay() -> usize {
    let d = doc();
    let mut n = 0;
    for sc in d["scenarios"].as_array().unwrap() {
        let store = Arc::new(Browser::default());
        // The texts `readLocal` gives before the step: (committed, shelf).
        let mut before: Option<&Value> = None;
        for st in sc["steps"].as_array().unwrap() {
            let op = st["op"].as_str().unwrap();
            let at = format!("{} · {op}: {}", sc["name"], st);
            let want = &st["ret"];
            let now = st["now"].as_i64().unwrap();
            // The marker never reaches the core (the adapter hands its list).
            let (c, s) = before.map_or((None, None), |b| (b["after"]["store"][PLAN].as_str(), b["after"]["shelf"][PLAN].as_str()));
            store.set(PLAN, c, s);
            let mut m = model(store.clone(), now);
            let handled_raw = before.and_then(|b| read_after(b, HANDLED));
            let list = local_list(handled_raw.as_deref());
            let q = |m: &AppModel, name: &str, extra: Vec<(&str, Jv)>| -> Result<Option<Jv>, String> {
                let mut args: Vec<(&str, Jv)> = extra;
                if let Some(dv) = a(st, "day") {
                    args.push(("day", dv));
                }
                if let Some(t) = a(st, "today") {
                    args.push(("today", t));
                }
                ask(m, name, &obj(args)).map(Some)
            };
            let got = match op {
                "put" | "full" => {
                    if op == "full" {
                        store.full.store(st["on"] == json!(true), Ordering::SeqCst);
                    }
                    Value::Null
                }
                "weekStart" | "weekDays" | "previousWeekDays" => ret(q(&m, op, vec![])),
                "handled" => ret(q(&m, "handled", vec![("list", list.clone())])),
                "isHandled" => ret(q(&m, "isHandled", vec![("list", list.clone())])),
                "due" => ret(q(&m, "impulseDue", vec![("list", list.clone())])),
                "mark" => {
                    let mut args = vec![("list", list.clone())];
                    if a(st, "today").is_none() {
                        args.push(("today", Jv::s(&date_of(now))));
                    }
                    match q(&m, "mark", args) {
                        Ok(Some(kept)) => {
                            assert_eq!(read_after(st, HANDLED).as_deref(), Some(kept.text().as_str()), "{at}: written");
                            Value::Null
                        }
                        r => ret(r.map(|_| None)),
                    }
                }
                "copy" => {
                    let fresh = ids_of(read_after(st, PLAN).as_deref());
                    let old = before.map_or(0, |b| ids_of(read_after(b, PLAN).as_deref()).len());
                    let mut ids = fresh.into_iter().skip(old).collect::<Vec<_>>().into_iter();
                    let r = copy(&mut m, a(st, "day"), &mut ids);
                    let plan = store.get(&LocalKey::known(PLAN).unwrap()).unwrap().map(|b| String::from_utf8(b).unwrap());
                    assert_eq!(plan, read_after(st, PLAN), "{at}: the plan after");
                    ret(r)
                }
                other => panic!("no op {other}"),
            };
            assert_eq!(got, *want, "{at}");
            before = Some(st);
            n += 1;
        }
    }
    n
}

#[test]
fn week_plan_vectors() {
    assert!(replay() >= 150);
}
