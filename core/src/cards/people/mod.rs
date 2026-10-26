//! Card 4, Menschen (`Doku/4 People Module.md`), in the core (N2, 3642p;
//! part 1 of 4: 3882a). One view model with one part per store:
//!
//! * [`contacts`] — the contact store `aregoland_contacts` and the nonce
//!   ledger `aregoland_used_nonces`;
//! * [`blocked`] — the block list `aregoland_blocked` and its labels (4.12, 4.60);
//! * [`categories`] — the circle assignment `aregoland_contact_categories`
//!   and its stamps (4.3);
//! * [`notes`] — the own notes on contacts `aregoland_contact_notes` (4.22);
//! * [`shares`] — incoming recommendations `aregoland_contact_shares` (4.29);
//! * [`bans`] — the server mirror's queue of blocks (4.60);
//! * [`sweep`] — the tombstone sweep's marks and decisions.
//!
//! The card lives in the START module (card 0.134.5): the contacts are read
//! at start (the Menschen list, the chat list, the call gate).
//!
//! Across the border an action, a question and an answer name their part:
//! `{"contacts": {"op": "save", …}}`, `{"blocked": {"q": "has", "id": "…"}}`.
//! Records and a person's texts cross as JSON TEXT (member order and lone
//! surrogates are part of what is stored); device ids cross as strings.
//! What other cards know comes in with the call (my device id `me`, my
//! account's devices `own`, the distributor's tombstone `tomb`). Where
//! today's JavaScript threw a `TypeError`, the core refuses with
//! [`js::TYPE_ERROR`] and the adapter throws it.
//!
//! Not in the core yet (card 4's rest, 3882b–d): contact requests and pairing
//! offers, the 1:1 chat store and receipts, the relations and the purge, the
//! Menschen lists.

use serde::de::Error as _;
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::Value;

use crate::jsv::wire::Members;
use crate::viewmodel::{Card, Context, CoreError, ViewModel};

pub mod bans;
pub mod blocked;
pub mod categories;
pub mod contacts;
pub mod js;
pub mod notes;
pub mod shares;
pub mod sweep;

/// Card 4 holds nothing in memory: every call reads the store anew (the
/// own-devices distributor writes the same keys).
#[derive(Debug, Default)]
pub struct People;

/// Nothing to show on its own: the screens ask by part.
#[derive(Debug, Clone, Serialize)]
pub struct PeopleRead {}

#[derive(Debug, Clone)]
pub enum PeopleAction {
    Contacts(contacts::ContactsAction),
    Blocked(blocked::BlockedAction),
    Categories(categories::CategoriesAction),
    Notes(notes::NotesAction),
    Shares(shares::SharesAction),
    Bans(bans::BansAction),
    Sweep(sweep::SweepAction),
}

#[derive(Debug, Clone)]
pub enum PeopleQuery {
    Contacts(contacts::ContactsQuery),
    Blocked(blocked::BlockedQuery),
    Categories(categories::CategoriesQuery),
    Notes(notes::NotesQuery),
    Shares(shares::SharesQuery),
    Bans(bans::BansQuery),
    Sweep(sweep::SweepQuery),
}

impl ViewModel for People {
    const CARD: Card = Card::People;
    type Read = PeopleRead;
    type Action = PeopleAction;
    type Query = PeopleQuery;
    type Done = Value;

    fn read(&self, _cx: &Context) -> Result<PeopleRead, CoreError> {
        Ok(PeopleRead {})
    }

    fn query(&self, cx: &Context, q: PeopleQuery) -> Result<Value, CoreError> {
        match q {
            PeopleQuery::Contacts(q) => contacts::query(cx, q),
            PeopleQuery::Blocked(q) => blocked::query(cx, q),
            PeopleQuery::Categories(q) => categories::query(cx, q),
            PeopleQuery::Notes(q) => notes::query(cx, q),
            PeopleQuery::Shares(q) => shares::query(cx, q),
            PeopleQuery::Bans(q) => bans::query(cx, q),
            PeopleQuery::Sweep(q) => sweep::query(q),
        }
    }

    fn act(&mut self, cx: &Context, action: PeopleAction) -> Result<Value, CoreError> {
        let done = match action {
            PeopleAction::Contacts(a) => contacts::act(cx, a)?,
            PeopleAction::Blocked(a) => blocked::act(cx, a)?,
            PeopleAction::Categories(a) => categories::act(cx, a)?,
            PeopleAction::Notes(a) => notes::act(cx, a)?,
            PeopleAction::Shares(a) => shares::act(cx, a)?,
            PeopleAction::Bans(a) => bans::act(cx, a)?,
            PeopleAction::Sweep(a) => sweep::act(cx, a)?,
        };
        cx.changes.changed(Card::People);
        Ok(done)
    }
}

// ── Reading the wire by hand (`jsv/wire.rs`) ────────────────────────────────

/// `{"<part>": body}`: the one member's name and its body.
fn part_of(v: Value, what: &str) -> Result<(String, Value), String> {
    let Value::Object(m) = v else { return Err(format!("{what}: expected an object")) };
    let mut it = m.into_iter();
    match (it.next(), it.next()) {
        (Some(one), None) => Ok(one),
        _ => Err(format!("{what}: expected one part")),
    }
}

/// A number the web hands over; `NaN`/`Infinity` cross as their text.
fn num(m: &mut Members, k: &str) -> Result<f64, String> {
    match m.value(k) {
        Some(Value::Number(n)) => n.as_f64().ok_or_else(|| format!("`{k}` is no number")),
        Some(Value::String(s)) if s == "Infinity" => Ok(f64::INFINITY),
        Some(Value::String(s)) if s == "-Infinity" => Ok(f64::NEG_INFINITY),
        Some(Value::String(s)) if s == "NaN" => Ok(f64::NAN),
        _ => Err(format!("`{k}` is no number")),
    }
}

fn opt_num(m: &mut Members, k: &str) -> Result<Option<f64>, String> {
    match m.value(k) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::Number(n)) => Ok(n.as_f64()),
        _ => Err(format!("`{k}` is no number")),
    }
}

fn read_action(v: Value) -> Result<PeopleAction, String> {
    let (part, body) = part_of(v, "people action")?;
    let what = "people action";
    let (op, mut m) = Members::tagged(body, "op", what)?;
    let a = match (part.as_str(), op.as_str()) {
        ("contacts", "save") => PeopleAction::Contacts(contacts::ContactsAction::Save {
            contact: m.string("contact")?,
            keys: match m.opt_list("keys")? {
                None => None,
                Some(l) => Some(l.into_iter().map(|x| x.as_str().map(str::to_string).ok_or("`keys` holds a non-string")).collect::<Result<_, _>>()?),
            },
            me: m.opt_string("me")?,
            own: m.strings("own")?,
            tomb: num(&mut m, "tomb")?,
            retired: match m.opt_list("retired")? {
                None => None,
                Some(l) => Some(l.into_iter().map(|x| x.as_str().map(str::to_string).ok_or("`retired` holds a non-string")).collect::<Result<_, _>>()?),
            },
        }),
        ("contacts", "remove") => PeopleAction::Contacts(contacts::ContactsAction::Remove { id: m.opt_string("id")?, me: m.opt_string("me")? }),
        ("contacts", "updateName") => PeopleAction::Contacts(contacts::ContactsAction::UpdateName { id: m.opt_string("id")?, name: m.opt_string("name")?, me: m.opt_string("me")? }),
        ("contacts", "clearName") => PeopleAction::Contacts(contacts::ContactsAction::ClearName { id: m.opt_string("id")?, me: m.opt_string("me")? }),
        ("contacts", "updateAlId") => PeopleAction::Contacts(contacts::ContactsAction::UpdateAlId { id: m.opt_string("id")?, al_id: m.opt_string("alId")?, me: m.opt_string("me")? }),
        ("contacts", "bindKey") => PeopleAction::Contacts(contacts::ContactsAction::BindKey {
            id: m.opt_string("id")?,
            jwk: m.opt_string("jwk")?,
            cert: m.opt_string("cert")?,
            me: m.opt_string("me")?,
        }),
        ("contacts", "heal") => PeopleAction::Contacts(contacts::ContactsAction::Heal {}),
        ("contacts", "markNonce") => PeopleAction::Contacts(contacts::ContactsAction::MarkNonce { nonce: m.string("nonce")? }),
        ("blocked", "block") => PeopleAction::Blocked(blocked::BlockedAction::Block { id: m.string("id")?, label: m.opt_string("label")?, tomb: num(&mut m, "tomb")? }),
        ("blocked", "apply") => PeopleAction::Blocked(blocked::BlockedAction::Apply { item: m.string("item")?, tomb: num(&mut m, "tomb")? }),
        ("blocked", "unblock") => PeopleAction::Blocked(blocked::BlockedAction::Unblock { id: m.string("id")? }),
        ("categories", "removeLocal") => PeopleAction::Categories(categories::CategoriesAction::RemoveLocal { id: m.string("id")? }),
        ("categories", "apply") => PeopleAction::Categories(categories::CategoriesAction::Apply { entry: m.string("entry")? }),
        ("notes", "save") => PeopleAction::Notes(notes::NotesAction::Save { id: m.string("id")?, fields: m.string("fields")? }),
        ("notes", "delete") => PeopleAction::Notes(notes::NotesAction::Delete { id: m.string("id")? }),
        ("shares", "add") => PeopleAction::Shares(shares::SharesAction::Add { share: m.string("share")? }),
        ("shares", "remove") => PeopleAction::Shares(shares::SharesAction::Remove { id: m.string("id")? }),
        ("bans", "note") => PeopleAction::Bans(bans::BansAction::Note { target: m.string("target")?, kind: m.string("kind")? }),
        ("bans", "settle") => PeopleAction::Bans(bans::BansAction::Settle { entry: m.string("entry")? }),
        ("sweep", "begin") => PeopleAction::Sweep(sweep::SweepAction::Begin { now: num(&mut m, "now")? }),
        ("sweep", "forget") => PeopleAction::Sweep(sweep::SweepAction::Forget { candidates: m.strings("candidates")? }),
        ("sweep", "verdict") => PeopleAction::Sweep(sweep::SweepAction::Verdict { id: m.string("id")?, status: opt_num(&mut m, "status")?, now: num(&mut m, "now")? }),
        (p, o) => return Err(format!("people action: unknown variant `{p}.{o}`")),
    };
    m.done()?;
    Ok(a)
}

fn read_query(v: Value) -> Result<PeopleQuery, String> {
    let (part, body) = part_of(v, "people query")?;
    let (q, mut m) = Members::tagged(body, "q", "people query")?;
    let a = match (part.as_str(), q.as_str()) {
        ("contacts", "list") => PeopleQuery::Contacts(contacts::ContactsQuery::List { me: m.opt_string("me")? }),
        ("contacts", "nonceUsed") => PeopleQuery::Contacts(contacts::ContactsQuery::NonceUsed { nonce: m.string("nonce")? }),
        ("blocked", "list") => PeopleQuery::Blocked(blocked::BlockedQuery::List {}),
        ("blocked", "has") => PeopleQuery::Blocked(blocked::BlockedQuery::Has { id: m.string("id")? }),
        ("blocked", "label") => PeopleQuery::Blocked(blocked::BlockedQuery::Label { id: m.string("id")? }),
        ("blocked", "state") => PeopleQuery::Blocked(blocked::BlockedQuery::State {}),
        ("categories", "map") => PeopleQuery::Categories(categories::CategoriesQuery::Map {}),
        ("categories", "known") => PeopleQuery::Categories(categories::CategoriesQuery::Known { keep: m.opt_string("keep")? }),
        ("categories", "state") => PeopleQuery::Categories(categories::CategoriesQuery::State {}),
        ("notes", "map") => PeopleQuery::Notes(notes::NotesQuery::Map {}),
        // `getContactNote(undefined)` is `null` like an empty id.
        ("notes", "get") => PeopleQuery::Notes(notes::NotesQuery::Get { id: m.opt_string("id")?.unwrap_or_default() }),
        ("shares", "list") => PeopleQuery::Shares(shares::SharesQuery::List {}),
        ("shares", "get") => PeopleQuery::Shares(shares::SharesQuery::Get { id: m.string("id")? }),
        ("bans", "pending") => PeopleQuery::Bans(bans::BansQuery::Pending {}),
        ("bans", "retryable") => PeopleQuery::Bans(bans::BansQuery::Retryable { status: opt_num(&mut m, "status")? }),
        ("sweep", "heard") => PeopleQuery::Sweep(sweep::SweepQuery::Heard { call: num(&mut m, "call")?, seen: m.opt_string("seen")?, now: num(&mut m, "now")? }),
        ("sweep", "tables") => PeopleQuery::Sweep(sweep::SweepQuery::Tables {}),
        (p, o) => return Err(format!("people query: unknown variant `{p}.{o}`")),
    };
    m.done()?;
    Ok(a)
}

impl<'de> Deserialize<'de> for PeopleAction {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        read_action(Value::deserialize(d)?).map_err(D::Error::custom)
    }
}

impl<'de> Deserialize<'de> for PeopleQuery {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        read_query(Value::deserialize(d)?).map_err(D::Error::custom)
    }
}
