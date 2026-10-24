//! Card 3, the start page (`Doku/3 Dashboard Module.md`), in the core (N2,
//! 3642q). One view model with one part per area:
//!
//! * [`tiles`] — the module tiles' order, visibility and personalisation per
//!   device, the column count (3.3 „Tile configuration");
//! * [`start`] — the start screen the app opens on (3.3, the routing table);
//! * [`weather`] — what the weather mini display shows and the stored data
//!   behind it: the places, the active one, the cached forecast, the header
//!   hours, the view configuration (3.4, 3.12, 3.15, 3.17);
//! * [`boot`] — the first start's rules: an unreadable identity is held, a
//!   failure names its reason (3.1).
//!
//! The tile GATE is card 0's (`cards/app/fsk.rs`, `tile_shown`): this card
//! takes its answers as inputs (`reachable`), it never decides them. The
//! device id is card 2's (`loadIdentity`): it comes in with each question.
//!
//! Across the border an action, a question and an answer name their part:
//! `{"tiles": {"op": "save", "device": "…", "prefs": "[…]"}}`,
//! `{"weather": {"q": "hours", "device": null}}`. The JSON is read by hand
//! ([`crate::jsv::wire`]): serde's derived readers of tagged enums cost ~100 kB of
//! WebAssembly per part (3642bi).

use serde::de::Error as _;
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::Value;

use crate::doors::LocalKey;
use crate::viewmodel::{Card, Context, CoreError, ViewModel};

pub mod boot;
pub(crate) mod jsval;
pub mod start;
pub mod tiles;
pub mod weather;

#[derive(Debug, Default)]
pub struct Dashboard {}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DashboardRead {
    pub start: start::StartRead,
    pub weather: weather::WeatherRead,
}

#[derive(Debug, Clone)]
pub enum DashboardAction {
    Tiles(tiles::TilesAction),
    Start(start::StartAction),
    Weather(weather::WeatherAction),
    Boot(boot::BootAction),
}

#[derive(Debug, Clone)]
pub enum DashboardQuery {
    Tiles(tiles::TilesQuery),
    Start(start::StartQuery),
    Weather(weather::WeatherQuery),
    Boot(boot::BootQuery),
}

/// `{"<part>": {…}}` — exactly one member.
fn part(v: Value, what: &'static str) -> Result<(String, Value), String> {
    let Value::Object(m) = v else { return Err(format!("{what}: expected an object")) };
    let mut it = m.into_iter();
    match (it.next(), it.next()) {
        (Some((k, inner)), None) => Ok((k, inner)),
        _ => Err(format!("{what}: expected one part")),
    }
}

impl<'de> Deserialize<'de> for DashboardAction {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let (k, v) = part(Value::deserialize(d)?, "dashboard action").map_err(D::Error::custom)?;
        match k.as_str() {
            "tiles" => tiles::TilesAction::read(v).map(DashboardAction::Tiles),
            "start" => start::StartAction::read(v).map(DashboardAction::Start),
            "weather" => weather::WeatherAction::read(v).map(DashboardAction::Weather),
            "boot" => boot::BootAction::read(v).map(DashboardAction::Boot),
            other => Err(format!("dashboard action: unknown part `{other}`")),
        }
        .map_err(D::Error::custom)
    }
}

impl<'de> Deserialize<'de> for DashboardQuery {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let (k, v) = part(Value::deserialize(d)?, "dashboard query").map_err(D::Error::custom)?;
        match k.as_str() {
            "tiles" => tiles::TilesQuery::read(v).map(DashboardQuery::Tiles),
            "start" => start::StartQuery::read(v).map(DashboardQuery::Start),
            "weather" => weather::WeatherQuery::read(v).map(DashboardQuery::Weather),
            "boot" => boot::BootQuery::read(v).map(DashboardQuery::Boot),
            other => Err(format!("dashboard query: unknown part `{other}`")),
        }
        .map_err(D::Error::custom)
    }
}

impl ViewModel for Dashboard {
    const CARD: Card = Card::Dashboard;
    type Read = DashboardRead;
    type Action = DashboardAction;
    type Query = DashboardQuery;
    type Done = Value;

    fn read(&self, cx: &Context) -> Result<DashboardRead, CoreError> {
        Ok(DashboardRead { start: start::read(cx), weather: weather::read(cx) })
    }

    fn query(&self, cx: &Context, q: DashboardQuery) -> Result<Value, CoreError> {
        match q {
            DashboardQuery::Tiles(q) => tiles::query(cx, q),
            DashboardQuery::Start(q) => start::query(cx, q),
            DashboardQuery::Weather(q) => weather::query(cx, q),
            DashboardQuery::Boot(q) => Ok(boot::query(q)),
        }
    }

    fn act(&mut self, cx: &Context, action: DashboardAction) -> Result<Value, CoreError> {
        let done = match action {
            DashboardAction::Tiles(a) => tiles::act(cx, a),
            DashboardAction::Start(a) => start::act(cx, a),
            DashboardAction::Weather(a) => weather::act(cx, a)?,
            DashboardAction::Boot(a) => boot::act(cx, a),
        };
        cx.changes.changed(Card::Dashboard);
        Ok(done)
    }
}

// ── the store door, as the web's `local-store.ts` names its ways ────────────

/// `readLocal(key)`: what the app meant to store — a refused write waiting on
/// the web's shelf counts. Unreadable is `null`.
pub(crate) fn read_local(cx: &Context, key: &LocalKey) -> Option<String> {
    cx.store.get(key).ok().flatten().and_then(|b| String::from_utf8(b).ok())
}

/// `localStorage.getItem(key)`: what the store really holds.
pub(crate) fn committed(cx: &Context, key: &LocalKey) -> Option<String> {
    cx.store.get_committed(key).ok().flatten().and_then(|b| String::from_utf8(b).ok())
}

/// Where a write landed (`placeLocal`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Placed {
    Stored,
    /// Refused, but the web's shelf holds it: `readLocal` sees it.
    Shelved,
    Nowhere,
}

/// `placeLocal(key, value)`. A refused write that reads back as written lies
/// on the shelf.
pub(crate) fn place_local(cx: &Context, key: &LocalKey, value: &str) -> Placed {
    if cx.store.put(key, value.as_bytes()).is_ok() {
        return Placed::Stored;
    }
    if read_local(cx, key).as_deref() == Some(value) {
        Placed::Shelved
    } else {
        Placed::Nowhere
    }
}

/// `writeLocal(key, value)`: did it land in the store itself?
pub(crate) fn write_local(cx: &Context, key: &LocalKey, value: &str) -> bool {
    cx.store.put(key, value.as_bytes()).is_ok()
}

/// `dropLocal(key)`: removing makes room and always goes.
pub(crate) fn drop_local(cx: &Context, key: &LocalKey) {
    let _ = cx.store.remove(key);
}

/// A number as the web gets it back: an integral value as an integer (`-0`
/// is `0`, as `JSON.stringify` writes it).
pub(crate) fn num_value(n: f64) -> Value {
    if n.fract() == 0.0 && n.abs() < 9.007_199_254_740_992e15 {
        Value::from(n as i64)
    } else {
        serde_json::Number::from_f64(n).map(Value::Number).unwrap_or(Value::Null)
    }
}

/// The device id as the adapter hands it in (`loadIdentity()?.deviceId`):
/// none, or empty, is no device.
pub(crate) fn device(d: Option<String>) -> Option<String> {
    d.filter(|d| !d.is_empty())
}
