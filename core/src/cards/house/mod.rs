//! Card 6, the houses (`Doku/6 Spaces Module.md`), in the core (N2, 3642s;
//! cover 3901). Part 1 — MLS — is the core's `mls` with its own WebAssembly
//! module (3901a/3901s); this card holds the rest, moved part by part.
//!
//! **It lives in the START module (card 0.134.5).** The house store is read
//! synchronously by fifty-odd files of the app from the first second on — the
//! inbox listener's house sync, the P2P receivers, the Menschen list's house
//! rows, the node and cloud pieces — and its two load-time migrations run when
//! `spaces-domain.ts` loads, before any screen. In the cards module each of
//! them would throw `CoreNotReady` until the module stands.
//!
//! The parts moved so far (3901b, the house store and its list):
//!
//! * `store` — the houses `aregoland_spaces`: the loader with every lift of an
//!   older record (posts, channels, rooms, reports, member roles, custom role
//!   rights, features, the join requirement, the pay state, the succession
//!   fields gone), the save, the two migrations at load, the „seen" reports
//!   `aregoland_space_report_seen` and the own order `aregoland_spaces_order`.
//! * `look` — a house's appearance `aregoland_space_appearance` (icon, banner,
//!   text color, look) with the reader of an incoming one, and this device's
//!   „own look instead" `aregoland_space_look_off`.
//! * `lists` — the list records on a house: the ids this device deleted
//!   (`listDeletedIds`, 2957cx; to members since 4012ax) and the ids each
//!   sender has shown (`listKnownBy`, 3004/3004b, strictly local).
//! * `ids` — the house id that binds its founder (1267/1273/1535) and the ids
//!   of things inside a house (1275); the randomness comes from the web.
//! * `emojis` — a house's own emojis `aregoland_space_custom_emojis` with the
//!   reader of an incoming list (239c).
//! * `helper` — whether this device helps a house's network
//!   (`aregoland_network_helper`).
//!
//! Across the border an action or question names its part and its op:
//! `{"store": {"op": "save", …}}`, `{"look": {"q": "appearance", …}}`.
//! Records cross as JSON text, so a stored record keeps its member order and
//! its exact strings. Where the web code threw a `TypeError` on a stored value
//! of the wrong shape, the core refuses with
//! [`TYPE_ERROR`](crate::cards::people::js::TYPE_ERROR) and the adapter
//! throws the `TypeError` (`src/app/lib/core/house-core.ts`).

use serde::de::Error as _;
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::{Map, Value};

use crate::jsv::wire::Members;
use crate::viewmodel::{Card, Context, CoreError, ViewModel};

pub mod call_ring;
pub mod call_signals;
pub mod call_questions;
pub mod chat_files;
pub mod chat_post;
pub mod chat_unread;
pub mod emojis;
pub mod founder_binding;
pub mod founder_end;
pub mod group_actor;
pub mod group_admission;
pub mod group_end;
pub mod group_fanout;
pub mod group_ownership;
pub mod invitations;
pub mod join_approve;
pub mod join_guardian;
pub mod join_request;
pub mod invitation_apply;
pub mod group_move;
pub mod move_books;
pub mod rollback_notices;
pub mod room_attachments;
pub mod room_pending;
pub mod room_points;
pub mod room_rewards;
pub mod room_tasks;
pub mod room_templates;
pub mod gate;
mod js;
pub mod helper;
pub mod house_images;
pub mod house_list;
pub mod ids;
pub mod intake;
pub mod line;
pub mod lists;
pub mod member_continue;
pub mod continue_flow;
pub mod member_devices;
pub mod member_records;
pub mod owner_handover;
pub mod death;
pub mod download_chunks;
pub mod download_open;
pub mod download_vault;
pub mod download_grants;
pub mod download_records;
pub mod download_seals;
pub mod death_sync;
pub mod purge;
pub mod leave;
pub mod leave_sync;
pub mod removal;
pub mod rights;
pub mod roles;
pub mod room_cloud;
pub mod room_rights;
pub mod server;
pub mod look;
pub mod mls_group;
pub mod mls_switch;
pub mod mls_welcome_travel;
pub mod mls_welcome_hold;
pub mod mls_small;
pub mod node_grants;
pub mod node_line;
pub mod node_health;
pub mod node_list;
pub mod node_state;
pub mod store;
pub mod site;
pub mod space_fsk;
pub mod space_chats;
pub mod sync;
pub mod wishes;
pub mod wishes_messages;
pub mod wishes_views;
pub mod wishes_writes;
pub mod wishes_proof;
pub mod wishes_rules;
pub mod wishes_flow;
pub mod syncs_small;
pub mod room_flow;
pub mod few_rules;
pub mod node_mls;
pub mod node_duty;
pub mod rigged_rules;

#[derive(Debug, Default)]
pub struct House;

#[derive(Debug, Clone, Serialize)]
pub struct HouseRead {}

/// One action or question: its part, its op and the members it carries.
#[derive(Debug, Clone)]
pub struct HouseCall {
    pub part: String,
    pub op: String,
    pub args: Map<String, Value>,
}

impl HouseCall {
    fn read(v: Value, tag: &str, what: &'static str) -> Result<HouseCall, String> {
        let Value::Object(m) = v else { return Err(format!("{what}: expected an object")) };
        let mut it = m.into_iter();
        let (part, body) = match (it.next(), it.next()) {
            (Some(one), None) => one,
            _ => return Err(format!("{what}: expected exactly one part")),
        };
        let Value::Object(mut args) = body else { return Err(format!("{what}: `{part}` is no object")) };
        let op = match args.remove(tag) {
            Some(Value::String(s)) => s,
            _ => return Err(format!("{what}: `{part}` has no `{tag}`")),
        };
        Ok(HouseCall { part, op, args })
    }

    /// The members, read once each.
    pub fn members(self) -> Members {
        Members::object(Value::Object(self.args), "house").expect("an object")
    }
}

#[derive(Debug, Clone)]
pub struct HouseAction(pub HouseCall);

#[derive(Debug, Clone)]
pub struct HouseQuery(pub HouseCall);

impl<'de> Deserialize<'de> for HouseAction {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        HouseCall::read(Value::deserialize(d)?, "op", "house action").map(HouseAction).map_err(D::Error::custom)
    }
}

impl<'de> Deserialize<'de> for HouseQuery {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        HouseCall::read(Value::deserialize(d)?, "q", "house query").map(HouseQuery).map_err(D::Error::custom)
    }
}

/// An argument the adapter got wrong: the adapter's fault, never the person's.
pub(crate) fn bad(e: String) -> CoreError {
    CoreError::Format(e)
}

pub(crate) fn unknown(part: &str, op: &str) -> CoreError {
    CoreError::Format(format!("house: no `{op}` in part `{part}`"))
}

impl ViewModel for House {
    const CARD: Card = Card::House;
    type Read = HouseRead;
    type Action = HouseAction;
    type Query = HouseQuery;
    type Done = Value;

    fn read(&self, _cx: &Context) -> Result<HouseRead, CoreError> {
        Ok(HouseRead {})
    }

    fn query(&self, cx: &Context, HouseQuery(c): HouseQuery) -> Result<Value, CoreError> {
        let (part, op) = (c.part.clone(), c.op.clone());
        let mut m = c.members();
        let out = match part.as_str() {
            "store" => store::query(cx, &op, &mut m)?,
            "look" => look::query(cx, &op, &mut m)?,
            "lists" => lists::query(&op, &mut m)?,
            "ids" => ids::query(&op, &mut m)?,
            "emojis" => emojis::query(cx, &op, &mut m)?,
            "helper" => helper::query(cx, &op, &mut m)?,
            "sync" => sync::query(cx, &op, &mut m)?,
            "line" => line::query(cx, &op, &mut m)?,
            "server" => server::query(cx, &op, &mut m)?,
            "rights" => rights::query(cx, &op, &mut m)?,
            "roles" => roles::query(cx, &op, &mut m)?,
            "gate" => gate::query(cx, &op, &mut m)?,
            "intake" => intake::query(&op, &mut m)?,
            _ => return Err(unknown(&part, &op)),
        };
        m.done().map_err(bad)?;
        Ok(out)
    }

    fn act(&mut self, cx: &Context, HouseAction(c): HouseAction) -> Result<Value, CoreError> {
        let (part, op) = (c.part.clone(), c.op.clone());
        let mut m = c.members();
        let out = match part.as_str() {
            "store" => store::act(cx, &op, &mut m)?,
            "look" => look::act(cx, &op, &mut m)?,
            "emojis" => emojis::act(cx, &op, &mut m)?,
            "helper" => helper::act(cx, &op, &mut m)?,
            "line" => line::act(cx, &op, &mut m)?,
            #[cfg(not(target_arch = "wasm32"))]
            "sync" => sync::act(cx, &op, &mut m)?,
            "server" => server::act(cx, &op, &mut m)?,
            "roles" => roles::act(cx, &op, &mut m)?,
            "wishes" => wishes::act(cx, &op, &mut m)?,
            _ => return Err(unknown(&part, &op)),
        };
        m.done().map_err(bad)?;
        cx.changes.changed(Card::House);
        Ok(out)
    }
}
