//! Card 11, the Kreis (`Doku/11 Circle Module.md`), in the core (N2, 3642x).
//! It lives in the cards module (card 0.134.5): the web loads it after the
//! first paint, so every web caller either awaits `whenCards()` (the Kreis
//! screen's chunk, the receivers) or answers „not known yet" while it loads
//! (the tile's count is `null`, the resend wake sees no circle entry).
//!
//! The parts moved so far:
//! * `news` — „What is new" (11.51): the record `aregoland_kreis_news`, the
//!   place being looked at, the area set.
//! * `tile` — the Kreis tile's unread count (11.1) over the group rows of
//!   `aregoland_chats`.
//! * `queues` — whether a pair room holds a circle queue entry that is still
//!   being tried, for the resend wake (CEO 3642au item 5).
//!
//! The groups themselves, the moments, the area stores and the receipt
//! queues' writers are still the web's (the rest of card 11, listed on the
//! cover sheet).
//!
//! Across the border an action, a question and an answer name their part:
//! `{"news": {"op": "note", …}}`, `{"queues": {"q": "live", …}}`. The
//! actions and questions are read by hand (`crate::jsv::wire`) — serde's
//! derived tagged-enum readers cost ~100 KB of WebAssembly per part.

use serde::de::Error as _;
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::Value;

use crate::viewmodel::{Card, Context, CoreError, ViewModel};

pub mod news;
pub mod queues;
pub mod tile;

#[derive(Debug, Default)]
pub struct Circle {
    pub news: news::News,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CircleRead {
    pub news: news::NewsRead,
}

#[derive(Debug, Clone)]
pub enum CircleAction {
    News(news::NewsAction),
}

#[derive(Debug, Clone)]
pub enum CircleQuery {
    News(news::NewsQuery),
    Tile(tile::TileQuery),
    Queues(queues::QueuesQuery),
}

/// The one member of `{"<part>": {…}}`.
fn part(v: Value, what: &'static str) -> Result<(String, Value), String> {
    let Value::Object(m) = v else { return Err(format!("{what}: expected an object")) };
    let mut it = m.into_iter();
    match (it.next(), it.next()) {
        (Some((k, v)), None) => Ok((k, v)),
        _ => Err(format!("{what}: expected exactly one part")),
    }
}

impl<'de> Deserialize<'de> for CircleAction {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let (name, body) = part(Value::deserialize(d)?, "circle action").map_err(D::Error::custom)?;
        match name.as_str() {
            "news" => news::NewsAction::parse(body).map(CircleAction::News),
            other => Err(format!("circle action: unknown part `{other}`")),
        }
        .map_err(D::Error::custom)
    }
}

impl<'de> Deserialize<'de> for CircleQuery {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let (name, body) = part(Value::deserialize(d)?, "circle query").map_err(D::Error::custom)?;
        match name.as_str() {
            "news" => news::NewsQuery::parse(body).map(CircleQuery::News),
            "tile" => tile::TileQuery::parse(body).map(CircleQuery::Tile),
            "queues" => queues::QueuesQuery::parse(body).map(CircleQuery::Queues),
            other => Err(format!("circle query: unknown part `{other}`")),
        }
        .map_err(D::Error::custom)
    }
}

impl ViewModel for Circle {
    const CARD: Card = Card::Circle;
    type Read = CircleRead;
    type Action = CircleAction;
    type Query = CircleQuery;
    type Done = Value;

    fn read(&self, cx: &Context) -> Result<CircleRead, CoreError> {
        Ok(CircleRead { news: self.news.read(cx)? })
    }

    fn query(&self, cx: &Context, q: CircleQuery) -> Result<Value, CoreError> {
        match q {
            CircleQuery::News(q) => self.news.query(cx, q),
            CircleQuery::Tile(q) => tile::query(cx, q),
            CircleQuery::Queues(q) => queues::query(cx, q),
        }
    }

    fn act(&mut self, cx: &Context, action: CircleAction) -> Result<Value, CoreError> {
        let done = match action {
            CircleAction::News(a) => self.news.act(cx, a)?,
        };
        cx.changes.changed(Card::Circle);
        Ok(done)
    }
}
