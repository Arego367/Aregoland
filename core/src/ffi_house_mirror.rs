//! A house between the person's own devices, for the native apps: the pot
//! `own_house` (4478dc; card 6 6.140). On the web `own-house-mirror.ts` carries
//! it; the rules are `cards/house/sync/mirror.rs` for both.
//!
//! One entry per house: its state as a sibling gets it, the signed leave of a
//! house this person left, or the founder's signed closing.
//!
//! * [`AppCore::house_own_scan`] — after a change of the houses: the entries
//!   that changed since the last one sent or taken, and the closings not told
//!   yet in this run.
//! * [`AppCore::house_own_offered`] — everything this device offers a sibling.
//! * [`AppCore::house_own_take`] — an entry of a sibling. A leave and a closing
//!   count here at once, after their signature. A state only passes: the app
//!   applies it as one that came from that sibling over the house's line, so
//!   who may write what is decided in the one place that always decides it.
//!
//! What leaves goes to the person's own devices alone, over the line between
//! them. The marks (what was sent or taken last) stay here.

use std::collections::{HashMap, HashSet};
use std::sync::{Mutex, MutexGuard};

use serde_json::{json, Value};

use crate::cards::house::sync::mirror::cyrb53;
use crate::ffi::{AppCore, CoreFault};
use crate::ffi_house::Host;
use crate::ffi_house_line::{host, part, text, HouseSide};
use crate::ffi_house_shut::id_of;
use crate::js::JsObject;
use crate::jsv::jv::Jv;
use crate::viewmodel::Card;

/// When a house's state was taken from a sibling, how often this device's own
/// scan answered it, and which closings this run told already.
#[derive(Default)]
struct Run {
    received: HashMap<String, f64>,
    echoes: Option<JsObject<Jv>>,
    told: HashSet<String>,
}

static RUN: Mutex<Option<Run>> = Mutex::new(None);

fn run() -> MutexGuard<'static, Option<Run>> {
    RUN.lock().unwrap_or_else(|p| p.into_inner())
}

/// One house as a sibling would get it from this device.
struct State {
    id: String,
    row: Jv,
    hash: String,
    payload: Jv,
}

fn list(v: Jv) -> Vec<Jv> {
    match v {
        Jv::Arr(a) => a,
        _ => Vec::new(),
    }
}

fn texts(ids: impl IntoIterator<Item = String>) -> Value {
    json!(Jv::Arr(ids.into_iter().map(|i| Jv::s(&i)).collect()).text())
}

impl Host<'_> {
    /// `buildState` of every house: the living ones in which this device is somebody.
    fn own_states(&mut self) -> Result<Vec<State>, CoreFault> {
        let mut out = Vec::new();
        for house in self.all_houses()? {
            let Some(id) = id_of(&house) else { continue };
            if self.dead(&text(&json!(id)))? {
                continue;
            }
            let Some(row) = self.row_of_mine(house.get("members"))? else { continue };
            let Some(to) = row.get("deviceId").map(Jv::to_value).and_then(|v| v.as_str().map(String::from)) else { continue };
            let Some(payload) = self.state(&id, &to)? else { continue };
            let hash = cyrb53(&payload.encode_utf16().collect::<Vec<_>>());
            let Some(payload) = Jv::parse(&payload) else { continue };
            out.push(State { id, row, hash, payload });
        }
        Ok(out)
    }

    /// The states as the rules ask for them: id, author, hash and my row.
    fn told_states(&mut self, states: &[State]) -> Result<Value, CoreFault> {
        let me = Jv::from_value(&self.me()?);
        let one = |s: &State| {
            let mut o = Jv::obj();
            o.set("id", Jv::s(&s.id));
            o.set("from", me.clone());
            o.set("hash", Jv::s(&s.hash));
            o.set("row", s.row.clone());
            Jv::Obj(o)
        };
        Ok(json!(Jv::Arr(states.iter().map(one).collect()).text()))
    }

    fn known_deaths(&mut self) -> Result<Vec<Value>, CoreFault> {
        Ok(self.roles("listSpaceDeaths", &[])?.as_array().cloned().unwrap_or_default())
    }

    /// `scanOwnHouses`, and the closings of the last thirty days once per run.
    fn own_scan(&mut self) -> Result<Vec<Jv>, CoreFault> {
        let states = self.own_states()?;
        let houses = self.told_states(&states)?;
        let (meta, deaths, now) = (self.mirror()?, self.known_deaths()?, json!(self.now().to_string()));
        let dead = deaths.iter().filter_map(|d| d["space_id"].as_str()).map(String::from);
        let (received, echoes) = {
            let held = run();
            let r = held.as_ref();
            (json!(r.map(|r| r.received.clone()).unwrap_or_default()), r.and_then(|r| r.echoes.clone()).unwrap_or_else(Jv::obj))
        };
        let plan = self.mirror_rule("ownScan", &[
            ("meta", json!(Jv::Obj(meta).text())), ("now", now.clone()), ("houses", houses), ("dead", texts(dead)), ("deleted", texts(self.cleared_ids()?)),
            ("received", text(&received)), ("echoes", json!(Jv::Obj(echoes).text())),
        ])?;
        if let Some(Jv::Obj(e)) = plan.get("echoes") {
            run().get_or_insert_with(Run::default).echoes = Some(e.clone());
        }
        if plan.get("changed").is_some_and(Jv::truthy) {
            self.write_mirror(plan.get("meta").unwrap_or(&Jv::Null))?;
        }
        let mut out = filled(list(plan.get("sends").cloned().unwrap_or(Jv::Null)), &states);
        for death in list(self.mirror_rule("ownRecent", &[("deaths", text(&json!(deaths))), ("now", now)])?) {
            let Some(id) = death.get("space_id").map(Jv::to_value).and_then(|v| v.as_str().map(String::from)) else { continue };
            if run().get_or_insert_with(Run::default).told.insert(id) {
                out.push(self.mirror_rule("ownEnded", &[("death", part(Some(&death)))])?);
            }
        }
        Ok(out)
    }

    /// `readState`.
    fn own_offered(&mut self) -> Result<Vec<Jv>, CoreFault> {
        let states = self.own_states()?;
        let (houses, meta, deaths) = (self.told_states(&states)?, self.mirror()?, self.known_deaths()?);
        let now = json!(self.now().to_string());
        let items = self.mirror_rule("ownOffered", &[("meta", json!(Jv::Obj(meta).text())), ("houses", houses), ("deaths", text(&json!(deaths))), ("now", now)])?;
        Ok(filled(list(items), &states))
    }

    /// `applyOwnHouseItem`.
    fn own_take(&mut self, item: &Jv) -> Result<Value, CoreFault> {
        let refused = json!({ "how": "refused" });
        let Some(id) = id_of(item) else { return Ok(refused) };
        if self.go("sync", "ownIsItem", &[("item", part(Some(item)))], false)? != json!(true) {
            return Ok(refused);
        }
        let taken = |yes: bool, how: &str| if yes { json!({ "how": how }) } else { json!({ "how": "refused" }) };
        if let Some(death) = item.get("ended").filter(|d| d.truthy()) {
            return Ok(taken(self.own_ended(&id, item, death)?, "closed"));
        }
        if item.get("left").is_some_and(Jv::truthy) {
            return Ok(taken(self.left_take(item)?, "left"));
        }
        self.own_state(&id, item)
    }

    /// `applyEnded`: checked against the founder this device knows.
    fn own_ended(&mut self, id: &str, item: &Jv, death: &Jv) -> Result<bool, CoreFault> {
        let space = json!(id);
        let house = self.house(&space)?;
        let dead = self.dead(&text(&space))?;
        let held = json!(house.is_some().to_string());
        let go = self.go("sync", "ownEndedPlan", &[("item", part(Some(item))), ("dead", json!(dead.to_string())), ("held", held)], false)?;
        let (true, Some(house)) = (go == json!(true), house) else { return Ok(false) };
        let mut expected = Jv::obj();
        expected.set("spaceId", Jv::s(id));
        expected.set("founderId", house.get("founderId").cloned().unwrap_or(Jv::Null));
        if self.roles("verifySpaceDeath", &[("death", part(Some(death))), ("expected", json!(Jv::Obj(expected).text()))])? != json!(true) {
            return Ok(false);
        }
        Ok(self.roles_act("recordSpaceDeath", &[("death", part(Some(death)))])?["ret"] == json!(true))
    }

    /// `applyState`: whether the state is for this device and new to it; the
    /// app applies what is answered here.
    fn own_state(&mut self, id: &str, item: &Jv) -> Result<Value, CoreFault> {
        let refused = |why: &str| Ok(json!({ "how": "refused", "why": why }));
        let Some(Jv::Obj(payload)) = item.get("payload") else { return refused("no state") };
        let mut told = Jv::obj();
        for k in ["id", "updatedAt", "from", "hash"] {
            told.set(k, item.get(k).cloned().unwrap_or(Jv::Null));
        }
        let row = self.row_of_mine(payload.get("members"))?;
        let meta = self.mirror()?;
        let cleared = self.cleared_ids()?.iter().any(|d| d == id);
        let or_null = |v: Option<&Jv>| v.map_or(json!("null"), |v| json!(v.text()));
        let plan = self.mirror_rule("ownStatePlan", &[
            ("item", json!(Jv::Obj(told).text())), ("known", or_null(meta.get(id))), ("row", or_null(row.as_ref())), ("deleted", json!(cleared.to_string())),
        ])?;
        let word = plan.get("do").map(Jv::to_value).unwrap_or(Value::Null);
        if word == json!("again") {
            self.roles_act("allowSpaceAgain", &[("spaceId", text(&json!(id)))])?;
        } else if word != json!("apply") {
            return refused("known or cleared here");
        }
        // A house not held yet is for this device only when the state names it.
        if row.is_none() && self.house(&json!(id))?.is_none() {
            return refused("does not name this device");
        }
        let mut meta = meta;
        meta.set(id, plan.get("meta").cloned().unwrap_or(Jv::Null));
        self.write_mirror(&Jv::Obj(meta))?;
        let now = self.now() as f64;
        run().get_or_insert_with(Run::default).received.insert(id.into(), now);
        let mut state = payload.clone();
        state.set("space_id", Jv::s(id));
        Ok(json!({ "how": "state", "from": item.get("from").map(Jv::to_value), "state": Jv::Obj(state).text() }))
    }
}

/// The entries with their house's state in them; a leave and a closing carry their own.
fn filled(items: Vec<Jv>, states: &[State]) -> Vec<Jv> {
    let mut out = Vec::new();
    for item in items {
        let Jv::Obj(mut o) = item else { continue };
        if o.get("left").is_none() && o.get("ended").is_none() {
            let Some(s) = states.iter().find(|s| o.get("id").is_some_and(|i| i.is_str(&s.id))) else { continue };
            o.set("payload", s.payload.clone());
        }
        out.push(Jv::Obj(o));
    }
    out
}

#[uniffi::export]
impl AppCore {
    /// The entries of the pot `own_house` that changed here, a JSON list to
    /// send to the person's own devices. Call after a change of the houses.
    pub fn house_own_scan(&self, side: Box<dyn HouseSide>) -> Result<String, CoreFault> {
        Ok(Jv::Arr(host(self, None, side.as_ref()).own_scan()?).text())
    }

    /// Every entry of the pot `own_house` this device offers, a JSON list: its
    /// houses, my leaves and the closings of the last thirty days.
    pub fn house_own_offered(&self, side: Box<dyn HouseSide>) -> Result<String, CoreFault> {
        Ok(Jv::Arr(host(self, None, side.as_ref()).own_offered()?).text())
    }

    /// An entry of another own device: `{how}` — `left`, `closed` (it counts
    /// here now), `refused`, or `state` with `from` and `state`: to be applied
    /// as a state of the house that `from` sent.
    pub fn house_own_take(&self, item: String, side: Box<dyn HouseSide>) -> Result<String, CoreFault> {
        let Some(item) = Jv::parse(&item) else { return Ok(json!({ "how": "refused" }).to_string()) };
        let out = host(self, None, side.as_ref()).own_take(&item)?;
        if out["how"] == json!("closed") {
            self.changed(Card::House);
        }
        Ok(out.to_string())
    }
}
