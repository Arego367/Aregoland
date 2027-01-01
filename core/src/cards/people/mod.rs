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
//! * [`sweep`] — the tombstone sweep's marks and decisions;
//! * [`requests`] — incoming contact requests and the declined marks (4.28,
//!   part 2: 3882b);
//! * [`policy`] — the switches for contact requests (4.30);
//! * [`resend`] — the timed resend's schedule (4.36);
//! * [`outbox`] — the contact sender outbox and the pairing's record rules
//!   (4.36);
//! * [`offers`] — the pairing evidence (4.17, 1859).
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
//! Part 3 (3882c): [`chats`] (the chat list, the contact status, the
//! delete-for-both marks), [`history`] (the histories and the mirror's record
//! side), [`marks`] (marked messages, muted chats), [`time`] (a received
//! message's time and place) and [`read`] (the read marks).
//!
//! What was deleted or corrected (3998h): [`chat_signals`] (`signals`: what a
//! contact's correction, deletion or cleared chat does here, and its receipt)
//! and [`chat_removals`] (`removals`: the deletion notes and what they reach).
//!
//! Cover 4457 piece 2: [`history_restore`] (`historyRestore`) — a device
//! without history asks the contact for it (4.85): the own ask, the question,
//! the yes's seven days, the packets and taking them in.
//!
//! Part 4 (3882d): [`persons`] (the person index over all devices of one
//! person, and what a person purge takes).
//!
//! Part 5 (3882x): [`menschen`] (tabs, per-group and per-house list
//! settings, the stranger rule and the gates over unknown senders) and
//! [`menschen_list`] (the Menschen list).
//!
//! Part 6 (3882z): [`family`] (the guardian anchors, the grant ledger, the
//! notify tier, the guardian's children cache and child profiles). The circle
//! groups' store is card 11's (CEO 3882aj).
//!
//! Crisis, visibility, link (4458i): [`crisis`] (the crisis words of a
//! search, [`crisis_terms`]), [`visibility`] (the profile visibility per
//! field), [`link`] (a linked contact's chat and pair room).
//!
//! The contact-added notice (4458h): [`added`] — own peers, the claim, one
//! announcement per person and session (kept in this view model).
//!
//! Contact absence (4458g): [`absence`] — days, own entries, audience,
//! what a contact gets and sees, the hold, the hidden line.
//!
//! The own-name gate (4458f): [`own_name`] — my name on what I send.
//!
//! Share consent (4458e): [`consent`] — the receive gate, the decline notes,
//! the guardian doors.
//!
//! The Menschen search (4458d): [`search`] — names, chat and house
//! messages, the call log.
//!
//! The profile birthday (4458c): [`birthday`] — the shared parts, the age
//! units, the shared form, the receive check, which dates exist, the age.
//!
//! Small rules (4458b): [`audience`] (whom a Kreis item travels to, card
//! 11's rule kept here as a recipient rule), [`wire`] (the QR type stamp, an image address from
//! the wire), [`reject`] (the own decline templates) and the person picker
//! in [`persons`].
//!
//! A shared profile and the profiles' cards (5455): [`profile_share`] — who
//! may send a `profile_share` and which AL-ID is taken, my own profile from
//! another own device and its deletion, a profile's card and the Häuser it
//! tells, a contact's card applied to a profile's contact.
//!
//! What a contact shares about itself (6147ch): [`shared_profiles`] — the
//! store of shared profiles (LWW, the snapshot, the raw fields' rules, the
//! picture in pieces) and the deleted-account list.

use serde::de::Error as _;
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::Value;

use crate::jsv::wire::Members;
use crate::viewmodel::{Card, Context, CoreError, ViewModel};

pub mod absence;
pub mod added;
pub mod audience;
pub mod bans;
pub mod birthday;
pub mod blocked;
pub mod categories;
pub mod chat_removals;
pub mod chat_signals;
pub mod chats;
pub mod consent;
pub mod crisis;
pub mod crisis_terms;
pub mod contacts;
pub mod family;
pub mod fold;
pub mod history;
pub mod link;
pub mod list_order;
pub mod history_restore;
pub mod house_rows;
pub mod js;
pub mod marks;
pub mod menschen;
pub mod menschen_list;
pub mod notes;
pub mod offers;
pub mod outbox;
pub mod own_name;
pub mod pairing;
pub mod persons;
pub mod policy;
pub mod profile_share;
pub mod purge;
pub mod read;
pub mod reject;
pub mod requests;
pub mod resend;
pub mod search;
pub mod shared_profiles;
pub mod shares;
pub mod small;
pub mod sweep;
pub mod time;
pub mod visibility;
pub mod wire;

/// Card 4 holds nothing in memory but the session's contact-added marks
/// (`added`): every other call reads the store anew (the own-devices
/// distributor writes the same keys).
#[derive(Debug, Default)]
pub struct People {
    /// The contact-added announcements of this session (4458h, `added`) —
    /// the one thing card 4 keeps in memory; nothing of it is stored.
    announced: Vec<String>,
}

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
    Requests(requests::RequestsAction),
    Policy(policy::PolicyAction),
    Outbox(outbox::OutboxAction),
    Offers(offers::OffersAction),
    Chats(chats::ChatsAction),
    History(history::HistoryAction),
    HistoryRestore(history_restore::Action),
    Marks(marks::MarksAction),
    Read(read::ReadAction),
    Persons(persons::PersonsAction),
    Menschen(menschen::MenschenAction),
    Family(family::FamilyAction),
    Reject(reject::RejectAction),
    Consent(consent::Action),
    Absence(absence::Action),
    SharedProfiles(shared_profiles::Action),
    Added(added::Action),
    Visibility(visibility::Action),
    ProfileShare(profile_share::Action),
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
    Requests(requests::RequestsQuery),
    Policy(policy::PolicyQuery),
    Resend(resend::ResendQuery),
    Outbox(outbox::OutboxQuery),
    Offers(offers::OffersQuery),
    Chats(chats::ChatsQuery),
    History(history::HistoryQuery),
    Signals(chat_signals::Query, chat_signals::Facts),
    Removals(chat_removals::Query, chat_signals::Facts),
    HistoryRestore(history_restore::Query),
    Marks(marks::MarksQuery),
    Time(time::TimeQuery),
    Read(read::ReadQuery),
    Persons(persons::PersonsQuery),
    Menschen(menschen::MenschenQuery),
    List { input: menschen_list::Gathered, answers: menschen_list::Answers },
    Family(family::FamilyQuery),
    Reject(reject::RejectQuery),
    Wire(wire::WireQuery),
    Audience(audience::AudienceQuery),
    Birthday(birthday::Query),
    Search(search::SearchIn),
    Consent(consent::Query),
    OwnName(own_name::Query),
    Absence(absence::Query),
    SharedProfiles(shared_profiles::Query),
    Added(added::Query),
    Crisis(crisis::Query),
    Visibility(visibility::Query),
    Link(link::Query),
    Pairing(pairing::Query),
    HouseRows(house_rows::Query),
    ListOrder(list_order::Query),
    Purge(purge::Query),
    Fold(fold::Query),
    Small(small::Query),
    ProfileShare(profile_share::Query),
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
            PeopleQuery::Requests(q) => requests::query(cx, q),
            PeopleQuery::Policy(q) => policy::query(cx, q),
            PeopleQuery::Resend(q) => resend::query(q),
            PeopleQuery::Outbox(q) => outbox::query(cx, q),
            PeopleQuery::Offers(q) => offers::query(cx, q),
            PeopleQuery::Chats(q) => chats::query(cx, q),
            PeopleQuery::History(q) => history::query(cx, q),
            PeopleQuery::Signals(q, f) => chat_signals::query(cx, q, &f),
            PeopleQuery::Removals(q, f) => chat_removals::query(cx, q, &f),
            PeopleQuery::HistoryRestore(q) => history_restore::query(cx, q),
            PeopleQuery::Marks(q) => marks::query(cx, q),
            PeopleQuery::Time(q) => time::query(q),
            PeopleQuery::Read(q) => read::query(cx, q),
            PeopleQuery::Persons(q) => persons::query(cx, q),
            PeopleQuery::Menschen(q) => menschen::query(cx, q),
            PeopleQuery::Family(q) => family::query(cx, q),
            PeopleQuery::List { input, answers } => menschen_list::query(cx, input, answers),
            PeopleQuery::Reject(q) => reject::query(cx, q),
            PeopleQuery::Wire(q) => wire::query(q),
            PeopleQuery::Audience(q) => audience::query(q),
            PeopleQuery::Birthday(q) => birthday::query(q),
            PeopleQuery::Search(i) => search::run(cx, &i),
            PeopleQuery::Consent(q) => consent::query(cx, q),
            PeopleQuery::OwnName(q) => own_name::query(q),
            PeopleQuery::Absence(q) => absence::query(cx, q),
            PeopleQuery::SharedProfiles(q) => shared_profiles::query(cx, q),
            PeopleQuery::Added(q) => added::query(q),
            PeopleQuery::Crisis(q) => crisis::query(q),
            PeopleQuery::Visibility(q) => visibility::query(cx, q),
            PeopleQuery::Link(q) => link::query(cx, q),
            PeopleQuery::Pairing(q) => pairing::query(q),
            PeopleQuery::HouseRows(q) => house_rows::query(cx, q),
            PeopleQuery::ListOrder(q) => list_order::query(q),
            PeopleQuery::Purge(q) => purge::query(q),
            PeopleQuery::Fold(q) => fold::query(q),
            PeopleQuery::Small(q) => small::query(q),
            PeopleQuery::ProfileShare(q) => profile_share::query(q),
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
            PeopleAction::Requests(a) => requests::act(cx, a)?,
            PeopleAction::Policy(a) => policy::act(cx, a)?,
            PeopleAction::Outbox(a) => outbox::act(cx, a)?,
            PeopleAction::Offers(a) => offers::act(cx, a)?,
            PeopleAction::Chats(a) => chats::act(cx, a)?,
            PeopleAction::History(a) => history::act(cx, a)?,
            PeopleAction::HistoryRestore(a) => history_restore::act(cx, a)?,
            PeopleAction::Marks(a) => marks::act(cx, a)?,
            PeopleAction::Read(a) => read::act(cx, a)?,
            PeopleAction::Persons(a) => persons::act(cx, a)?,
            PeopleAction::Menschen(a) => menschen::act(cx, a)?,
            PeopleAction::Family(a) => family::act(cx, a)?,
            PeopleAction::Reject(a) => reject::act(cx, a)?,
            PeopleAction::Consent(a) => consent::act(cx, a)?,
            PeopleAction::Absence(a) => absence::act(cx, a)?,
            PeopleAction::SharedProfiles(a) => shared_profiles::act(cx, a)?,
            PeopleAction::Added(a) => added::act(&mut self.announced, a)?,
            PeopleAction::Visibility(a) => visibility::act(cx, a)?,
            PeopleAction::ProfileShare(a) => profile_share::act(cx, a)?,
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

fn nums(m: &mut Members, k: &str) -> Result<Vec<f64>, String> {
    m.list(k)?.into_iter().map(|x| x.as_f64().ok_or_else(|| format!("`{k}` holds a non-number"))).collect()
}

/// A number the web hands over that may be NaN/±Infinity (crossing as text).
fn any_num(v: Option<Value>, k: &str) -> Result<f64, String> {
    match v {
        Some(Value::Number(n)) => n.as_f64().ok_or_else(|| format!("`{k}` is no number")),
        Some(Value::String(s)) => Ok(match s.as_str() { "Infinity" => f64::INFINITY, "-Infinity" => f64::NEG_INFINITY, _ => f64::NAN }),
        _ => Err(format!("`{k}` is no number")),
    }
}

fn opt_strings(m: &mut Members, k: &str) -> Result<Option<Vec<String>>, String> {
    match m.opt_list(k)? {
        None => Ok(None),
        Some(l) => Ok(Some(l.into_iter().map(|x| x.as_str().map(str::to_string).ok_or_else(|| format!("`{k}` holds a non-string"))).collect::<Result<_, _>>()?)),
    }
}

/// Which request switch a `policy` call means: `which: "link"`, else the houses'.
fn which(m: &mut Members) -> Result<policy::Which, String> {
    Ok(match m.opt_string("which")?.as_deref() {
        None | Some("house") => policy::Which::House,
        Some("link") => policy::Which::Link,
        Some(x) => return Err(format!("no request switch `{x}`")),
    })
}

/// The switch a `policy` `state` question asks for as if it were set: `which` and `p`; without `p` none.
fn policy_change(m: &mut Members) -> Result<Option<(policy::Which, String)>, String> {
    let which = which(m)?;
    Ok(m.opt_string("p")?.map(|p| (which, p)))
}

fn bools(l: Vec<Value>, k: &str) -> Result<Vec<bool>, String> {
    l.into_iter().map(|x| x.as_bool().ok_or_else(|| format!("`{k}` holds a non-boolean"))).collect()
}

fn indices(l: Vec<Value>, k: &str) -> Result<Vec<usize>, String> {
    l.into_iter().map(|x| x.as_u64().map(|n| n as usize).ok_or_else(|| format!("`{k}` holds a non-index"))).collect()
}

fn bool_rows(l: Vec<Value>) -> Result<Vec<Vec<bool>>, String> {
    l.into_iter()
        .map(|r| match r {
            Value::Array(a) => bools(a, "same"),
            _ => Err("`same` holds a non-list".to_string()),
        })
        .collect()
}

/// What the person index is folded from — all as JSON text: `rosters`,
/// `verbund` (lists of ids), `pairs` (`[a, b]`), `heads` (`[key text, head]`,
/// once asked).
fn fold_in(m: &mut Members) -> Result<persons::FoldIn, String> {
    Ok(persons::FoldIn { rosters: m.string("rosters")?, verbund: m.string("verbund")?, pairs: m.string("pairs")?, heads: m.opt_string("heads")? })
}

/// Whose requests are one person's (7091): `keys` a JSON text of `[id, key]` pairs.
fn kin_in(m: &mut Members) -> Result<requests::KinIn, String> {
    let keys: Vec<(String, String)> = serde_json::from_str(&m.string("keys")?).map_err(|_| "keys: a list of [id, key] pairs was expected".to_string())?;
    Ok(requests::KinIn { keys, held: m.string("held")?, persons: fold_in(m)? })
}

/// A clock label the adapter computed: `labelAt` (the moment) and `label`.
fn label(m: &mut Members) -> Result<Option<(f64, String)>, String> {
    let at = match m.value("labelAt") {
        None | Some(Value::Null) => return { m.value("label"); Ok(None) },
        v => any_num(v, "labelAt")?,
    };
    Ok(Some((at, m.string("label")?)))
}

/// The identity half of a mirrored row (`identity` absent = the page's).
fn row_in(m: &mut Members) -> Result<chats::RowIn, String> {
    Ok(match m.value("identity") {
        None => chats::RowIn::Page,
        Some(Value::Null) => chats::RowIn::Identity(None),
        Some(Value::String(t)) => chats::RowIn::Identity(Some(t)),
        Some(_) => return Err("`identity` is no text".into()),
    })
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
        ("categories", "toggleTab") => PeopleAction::Categories(categories::CategoriesAction::ToggleTab { id: m.string("id")?, tab: m.string("tab")?, at: m.string("at")? }),
        ("categories", "dropTab") => PeopleAction::Categories(categories::CategoriesAction::DropTab { tab: m.string("tab")?, at: m.string("at")? }),
        ("notes", "save") => PeopleAction::Notes(notes::NotesAction::Save { id: m.string("id")?, fields: m.string("fields")? }),
        ("notes", "delete") => PeopleAction::Notes(notes::NotesAction::Delete { id: m.string("id")? }),
        ("shares", "add") => PeopleAction::Shares(shares::SharesAction::Add { share: m.string("share")? }),
        ("shares", "remove") => PeopleAction::Shares(shares::SharesAction::Remove { id: m.string("id")? }),
        ("bans", "note") => PeopleAction::Bans(bans::BansAction::Note { target: m.string("target")?, kind: m.string("kind")? }),
        ("bans", "settle") => PeopleAction::Bans(bans::BansAction::Settle { entry: m.string("entry")? }),
        ("sweep", "begin") => PeopleAction::Sweep(sweep::SweepAction::Begin { now: num(&mut m, "now")? }),
        ("sweep", "forget") => PeopleAction::Sweep(sweep::SweepAction::Forget { candidates: m.strings("candidates")? }),
        ("sweep", "verdict") => PeopleAction::Sweep(sweep::SweepAction::Verdict { id: m.string("id")?, status: opt_num(&mut m, "status")?, now: num(&mut m, "now")? }),
        ("requests", "add") => PeopleAction::Requests(requests::RequestsAction::Add { req: m.string("req")? }),
        ("requests", "remove") => PeopleAction::Requests(requests::RequestsAction::Remove { id: m.string("id")?, identity: m.opt_string("identityId")? }),
        ("requests", "decline") => PeopleAction::Requests(requests::RequestsAction::Decline { id: m.string("id")?, now: num(&mut m, "now")?, key: m.opt_string("key")? }),
        ("requests", "settle") => PeopleAction::Requests(requests::RequestsAction::Settle { identity: m.opt_string("identityId")?, kin: kin_in(&mut m)? }),
        ("policy", "set") => PeopleAction::Policy(policy::PolicyAction::Set { which: which(&mut m)?, p: m.string("p")? }),
        ("policy", "pushed") => PeopleAction::Policy(policy::PolicyAction::Pushed { ok: m.bool("ok")?, mark: m.bool("mark")? }),
        ("policy", "apply") => PeopleAction::Policy(policy::PolicyAction::Apply { which: which(&mut m)?, value: m.string("value")? }),
        ("policy", "dropMirrored") => PeopleAction::Policy(policy::PolicyAction::DropMirrored {}),
        ("policy", "setHouse") => PeopleAction::Policy(policy::PolicyAction::SetHouse { space: m.string("space")?, p: m.string("p")?, self_: m.bool("self")?, at: m.string("at")? }),
        ("policy", "fetched") => PeopleAction::Policy(policy::PolicyAction::Fetched { data: m.string("data")? }),
        ("outbox", "add") => PeopleAction::Outbox(outbox::OutboxAction::Add { item: m.string("item")?, keys: opt_strings(&mut m, "keys")?, now: num(&mut m, "now")? }),
        ("outbox", "remove") => PeopleAction::Outbox(outbox::OutboxAction::Remove { kind: m.string("kind")?, target: m.string("target")?, from: m.opt_string("from")?, now: num(&mut m, "now")? }),
        ("outbox", "wake") => PeopleAction::Outbox(outbox::OutboxAction::Wake { kind: m.string("kind")?, target: m.string("target")?, from: m.opt_string("from")?, now: num(&mut m, "now")? }),
        ("outbox", "ended") => PeopleAction::Outbox(outbox::OutboxAction::Ended { now: num(&mut m, "now")? }),
        ("outbox", "deadlines") => PeopleAction::Outbox(outbox::OutboxAction::Deadlines { target: m.opt_string("target")?, until: match m.value("until") { None | Some(Value::Null) => None, v => Some(any_num(v, "until")?) }, now: num(&mut m, "now")? }),
        ("outbox", "restart") => PeopleAction::Outbox(outbox::OutboxAction::Restart { kind: m.string("kind")?, target: m.string("target")?, from: m.opt_string("from")?, now: num(&mut m, "now")? }),
        ("outbox", "reconcile") => PeopleAction::Outbox(outbox::OutboxAction::Reconcile {
            ok: m.bool("ok")?,
            status: num(&mut m, "status")?,
            delivered: match m.value("delivered") { Some(Value::Bool(b)) => Some(b), _ => None },
            item: m.string("item")?,
            keys: opt_strings(&mut m, "keys")?,
            now: num(&mut m, "now")?,
        }),
        ("offers", "mint") => PeopleAction::Offers(offers::OffersAction::Mint { secret: m.string("secret")?, now: num(&mut m, "now")? }),
        ("offers", "remember") => PeopleAction::Offers(offers::OffersAction::Remember { issuer: m.string("issuer")?, k: m.string("k")?, now: num(&mut m, "now")? }),
        ("offers", "refused") => PeopleAction::Offers(offers::OffersAction::Refused { target: m.string("target")?, by: m.opt_string("by")?, now: num(&mut m, "now")? }),
        ("offers", "asked") => PeopleAction::Offers(offers::OffersAction::Asked { target: m.string("target")?, by: m.opt_string("by")?, now: num(&mut m, "now")? }),
        ("offers", "askedMe") => PeopleAction::Offers(offers::OffersAction::AskedMe { from: m.string("from")?, now: num(&mut m, "now")? }),
        ("offers", "takeAskedMe") => PeopleAction::Offers(offers::OffersAction::TakeAskedMe { from: m.string("from")?, now: num(&mut m, "now")? }),
        ("offers", "adopt") => PeopleAction::Offers(offers::OffersAction::Adopt { raw: m.string("raw")?, by: m.string("by")?, now: num(&mut m, "now")? }),
        ("offers", "judge") => PeopleAction::Offers(offers::OffersAction::Judge { sender: m.string("sender")?, my: m.string("my")?, proof: m.string("proof")?, further: m.bool("further")?, removed: opt_num(&mut m, "removed")?.unwrap_or(0.0), now: num(&mut m, "now")? }),
        ("chats", "save") => PeopleAction::Chats(chats::ChatsAction::Save { chat: m.string("chat")?, keys: opt_strings(&mut m, "keys")?, moved: m.bool("moved")?, removed: m.bool("removed")?, tag: m.opt_string("tag")? }),
        ("chats", "update") => PeopleAction::Chats(chats::ChatsAction::Update {
            id: m.string("id")?,
            text: m.string("text")?,
            at: match m.value("at") { None | Some(Value::Null) => None, v => Some(any_num(v, "at")?) },
            me: m.opt_string("me")?,
            label: label(&mut m)?,
            now: num(&mut m, "now")?,
        }),
        ("chats", "backfilled") => PeopleAction::Chats(chats::ChatsAction::Backfilled { room: m.string("room")?, text: m.string("text")?, at: any_num(m.value("at"), "at")?, row: row_in(&mut m)?, me: m.opt_string("me")?, label: label(&mut m)? }),
        ("chats", "mirrored") => PeopleAction::Chats(chats::ChatsAction::Mirrored { room: m.string("room")?, text: m.string("text")?, row: row_in(&mut m)?, me: m.opt_string("me")?, label: label(&mut m)?, now: num(&mut m, "now")? }),
        ("chats", "unread") => PeopleAction::Chats(chats::ChatsAction::Unread { id: m.string("id")? }),
        ("chats", "clear") => PeopleAction::Chats(chats::ChatsAction::Clear { id: m.string("id")? }),
        ("chats", "lower") => PeopleAction::Chats(chats::ChatsAction::Lower { id: m.string("id")?, count: any_num(m.value("count"), "count")? }),
        ("chats", "remove") => PeopleAction::Chats(chats::ChatsAction::Remove { id: m.string("id")? }),
        ("chats", "forget") => PeopleAction::Chats(chats::ChatsAction::Forget { identity: m.string("identity")? }),
        ("chats", "setStatus") => PeopleAction::Chats(chats::ChatsAction::SetStatus { id: m.string("id")?, status: m.string("status")? }),
        ("chats", "deleteStatus") => PeopleAction::Chats(chats::ChatsAction::DeleteStatus { id: m.string("id")? }),
        ("chats", "markClear") => PeopleAction::Chats(chats::ChatsAction::MarkClear { room: m.string("room")? }),
        ("chats", "unmarkClear") => PeopleAction::Chats(chats::ChatsAction::UnmarkClear { room: m.string("room")? }),
        ("history", "save") => PeopleAction::History(history::HistoryAction::Save { room: m.string("room")?, messages: m.string("messages")?, mirror: m.bool("mirror")? }),
        ("history", "clear") => PeopleAction::History(history::HistoryAction::Clear { room: m.string("room")? }),
        ("history", "status") => PeopleAction::History(history::HistoryAction::Status { room: m.string("room")?, ids: m.string("ids")?, status: m.string("status")? }),
        ("history", "merge") => PeopleAction::History(history::HistoryAction::Merge { room: m.string("room")?, message: m.string("message")? }),
        ("history", "sweep") => PeopleAction::History(history::HistoryAction::Sweep {
            room: m.opt_string("room")?,
            ids: opt_strings(&mut m, "ids")?.unwrap_or_default(),
            marks: m
                .list("marks")?
                .into_iter()
                .map(|v| match v["room"].as_str() {
                    Some(room) => Ok(history::Mark { room: room.to_string(), up_to: v["upTo"].as_f64(), calls_up_to: v["callsUpTo"].as_f64(), id: v["id"].as_str().map(str::to_string) }),
                    None => Err("a mark names no room".to_string()),
                })
                .collect::<Result<_, _>>()?,
        }),
        ("history", "correct") => PeopleAction::History(history::HistoryAction::Correct { room: m.string("room")?, message: m.string("message")? }),
        ("marks", "mark") => PeopleAction::Marks(marks::MarksAction::Mark { room: m.string("room")?, id: m.string("id")?, on: m.bool("on")? }),
        ("marks", "mute") => PeopleAction::Marks(marks::MarksAction::Mute { id: m.string("id")?, on: m.bool("on")? }),
        ("read", "mark") => PeopleAction::Read(read::ReadAction::Mark { id: m.string("id")?, now: num(&mut m, "now")? }),
        ("read", "apply") => PeopleAction::Read(read::ReadAction::Apply { mark: m.string("mark")? }),
        ("read", "take") => PeopleAction::Read(read::ReadAction::Take { mark: m.string("mark")? }),
        ("read", "drop") => PeopleAction::Read(read::ReadAction::Drop { id: m.string("id")? }),
        ("read", "arrived") => PeopleAction::Read(read::ReadAction::Arrived { room: m.string("room")?, id: m.string("id")?, live: m.bool("live")? }),
        ("family", "addAnchor") => PeopleAction::Family(family::FamilyAction::AddAnchor { id: m.string("id")?, now: num(&mut m, "now")? }),
        ("family", "revokeAnchor") => PeopleAction::Family(family::FamilyAction::RevokeAnchor { id: m.string("id")?, guardian: m.bool("guardian")? }),
        ("family", "takeAnchor") => PeopleAction::Family(family::FamilyAction::TakeAnchor { entry: m.string("entry")? }),
        ("family", "admit") => PeopleAction::Family(family::FamilyAction::Admit { subject: m.string("subject")?, ts: m.string("ts")? }),
        ("family", "writeProfile") => PeopleAction::Family(family::FamilyAction::WriteProfile { id: m.string("id")?, patch: m.string("patch")?, keys: opt_strings(&mut m, "keys")?, now: num(&mut m, "now")? }),
        ("family", "mergeProfile") => PeopleAction::Family(family::FamilyAction::MergeProfile { id: m.string("id")?, entry: m.string("entry")? }),
        ("family", "removeProfile") => PeopleAction::Family(family::FamilyAction::RemoveProfile { id: m.string("id")? }),
        ("family", "reapplyProfiles") => PeopleAction::Family(family::FamilyAction::ReapplyProfiles { aliases: m.string("aliases")? }),
        ("family", "reapplyOwn") => PeopleAction::Family(family::FamilyAction::ReapplyOwn { aliases: m.string("aliases")?, shared: m.string("shared")?, me: m.opt_string("me")? }),
        ("family", "saveServer") => PeopleAction::Family(family::FamilyAction::SaveServer { raw: m.string("raw")?, aliases: m.string("aliases")?, shared: m.string("shared")?, me: m.opt_string("me")? }),
        ("family", "removeChild") => PeopleAction::Family(family::FamilyAction::RemoveChild { id: m.string("id")? }),
        ("menschen", "saveTabs") => PeopleAction::Menschen(menschen::MenschenAction::SaveTabs { tabs: m.string("tabs")? }),
        ("menschen", "saveActive") => PeopleAction::Menschen(menschen::MenschenAction::SaveActive { id: m.string("id")? }),
        ("menschen", "setGroup") => PeopleAction::Menschen(menschen::MenschenAction::SetGroup { id: m.string("id")?, patch: m.string("patch")? }),
        ("menschen", "removeGroup") => PeopleAction::Menschen(menschen::MenschenAction::RemoveGroup { id: m.string("id")? }),
        ("menschen", "moveGroup") => PeopleAction::Menschen(menschen::MenschenAction::MoveGroup { from: m.string("from")?, to: m.string("to")? }),
        ("menschen", "setRoom") => PeopleAction::Menschen(menschen::MenschenAction::SetRoom { id: m.string("id")?, patch: m.string("patch")? }),
        ("menschen", "setUnknown") => PeopleAction::Menschen(menschen::MenschenAction::SetUnknown { value: m.string("value")? }),
        ("menschen", "applyUnknown") => PeopleAction::Menschen(menschen::MenschenAction::ApplyUnknown { value: m.string("value")? }),
        ("menschen", "setUnknownCalls") => PeopleAction::Menschen(menschen::MenschenAction::SetUnknownCalls { value: m.string("value")? }),
        ("menschen", "applyUnknownCalls") => PeopleAction::Menschen(menschen::MenschenAction::ApplyUnknownCalls { value: m.string("value")? }),
        ("visibility", o) => PeopleAction::Visibility(visibility::action_of(o, &mut m)?),
        ("profileShare", o) => PeopleAction::ProfileShare(profile_share::action_of(o, &mut m)?),
        ("added", o) => PeopleAction::Added(added::action_of(o, &mut m)?),
        ("absence", o) => PeopleAction::Absence(absence::action_of(o, &mut m)?),
        ("sharedProfiles", o) => PeopleAction::SharedProfiles(shared_profiles::action_of(o, &mut m)?),
        ("consent", o) => PeopleAction::Consent(consent::action_of(o, &mut m)?),
        ("reject", "add") => PeopleAction::Reject(reject::RejectAction::Add { text: m.string("text")?, now: num(&mut m, "now")? }),
        ("reject", "remove") => PeopleAction::Reject(reject::RejectAction::Remove { id: m.string("id")? }),
        ("persons", "kids") => PeopleAction::Persons(persons::PersonsAction::Kids { ids: opt_strings(&mut m, "ids")?.unwrap_or_default() }),
        ("historyRestore", o) => PeopleAction::HistoryRestore(history_restore::action_of(o, &mut m)?),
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
        ("requests", "list") => PeopleQuery::Requests(requests::RequestsQuery::List {}),
        ("requests", "get") => PeopleQuery::Requests(requests::RequestsQuery::Get { id: m.string("id")? }),
        ("requests", "entryId") => PeopleQuery::Requests(requests::RequestsQuery::EntryId { req: m.string("req")? }),
        ("requests", "declined") => PeopleQuery::Requests(requests::RequestsQuery::Declined { id: m.string("id")?, now: num(&mut m, "now")?, key: m.opt_string("key")? }),
        ("requests", "kin") => PeopleQuery::Requests(requests::RequestsQuery::Kin { id: m.string("id")?, identity: m.opt_string("identityId")?, kin: kin_in(&mut m)? }),
        ("policy", "setting") => PeopleQuery::Policy(policy::PolicyQuery::Setting { which: which(&mut m)? }),
        ("policy", "load") => PeopleQuery::Policy(policy::PolicyQuery::Load { which: which(&mut m)?, self_: m.bool("self")?, adult: m.bool("adult")? }),
        ("policy", "default") => PeopleQuery::Policy(policy::PolicyQuery::Default { self_: m.bool("self")? }),
        ("policy", "house") => PeopleQuery::Policy(policy::PolicyQuery::House { space: m.string("space")?, self_: m.bool("self")? }),
        ("policy", "state") => PeopleQuery::Policy(policy::PolicyQuery::State { id: m.string("id")?, self_: m.bool("self")?, spaces: opt_strings(&mut m, "spaces")?, change: policy_change(&mut m)? }),
        ("policy", "pending") => PeopleQuery::Policy(policy::PolicyQuery::Pending {}),
        ("resend", "plan") => PeopleQuery::Resend(resend::ResendQuery::Plan {
            pending: m.strings("pending")?,
            track: m
                .list("track")?
                .into_iter()
                .map(|e| match e {
                    Value::Array(p) if p.len() == 3 => Ok((p[0].as_str().ok_or("a track id is no string")?.to_string(), any_num(Some(p[1].clone()), "attempt")?, any_num(Some(p[2].clone()), "nextAt")?)),
                    _ => Err("a track entry is no triple".to_string()),
                })
                .collect::<Result<_, _>>()?,
            now: num(&mut m, "now")?,
            recent: nums(&mut m, "recent")?,
            rands: m.list("rands")?.into_iter().map(|x| any_num(Some(x), "rands")).collect::<Result<_, _>>()?,
        }),
        ("resend", "delay") => PeopleQuery::Resend(resend::ResendQuery::Delay { attempt: any_num(m.value("attempt"), "attempt")?, rand: any_num(m.value("rand"), "rand")? }),
        ("resend", "budget") => PeopleQuery::Resend(resend::ResendQuery::Budget { recent: nums(&mut m, "recent")?, now: num(&mut m, "now")? }),
        ("resend", "tables") => PeopleQuery::Resend(resend::ResendQuery::Tables {}),
        ("outbox", "list") => PeopleQuery::Outbox(outbox::OutboxQuery::List {}),
        ("outbox", "forTarget") => PeopleQuery::Outbox(outbox::OutboxQuery::ForTarget { target: m.string("target")?, from: m.opt_string("from")? }),
        ("outbox", "running") => PeopleQuery::Outbox(outbox::OutboxQuery::Running { now: num(&mut m, "now")? }),
        ("outbox", "targets") => PeopleQuery::Outbox(outbox::OutboxQuery::Targets { now: num(&mut m, "now")? }),
        ("outbox", "jobKey") => PeopleQuery::Outbox(outbox::OutboxQuery::JobKey { item: m.string("item")? }),
        ("outbox", "drain") => PeopleQuery::Outbox(outbox::OutboxQuery::Drain { now: num(&mut m, "now")?, touch: m.bool("touch")? }),
        ("outbox", "online") => PeopleQuery::Outbox(outbox::OutboxQuery::Online { target: m.string("target")?, now: num(&mut m, "now")?, touch: m.bool("touch")? }),
        ("outbox", "final") => PeopleQuery::Outbox(outbox::OutboxQuery::Final { status: num(&mut m, "status")? }),
        ("outbox", "tables") => PeopleQuery::Outbox(outbox::OutboxQuery::Tables {}),
        ("outbox", "travels") => PeopleQuery::Outbox(outbox::OutboxQuery::Travels { item: m.string("item")? }),
        ("outbox", "travelling") => PeopleQuery::Outbox(outbox::OutboxQuery::Travelling {}),
        ("outbox", "syncOf") => PeopleQuery::Outbox(outbox::OutboxQuery::SyncOf { item: m.string("item")? }),
        ("outbox", "mirror") => PeopleQuery::Outbox(outbox::OutboxQuery::Mirror {
            mirrored: m.list("mirrored")?.iter().map(|e| match e.as_array().map(|a| (a.first().and_then(|x| x.as_str()), a.get(1).and_then(|x| x.as_str()))) {
                Some((Some(k), Some(t))) => Ok((k.to_string(), t.to_string())),
                _ => Err("`mirrored` holds no [id, text] pair".to_string()),
            }).collect::<Result<Vec<_>, _>>()?,
        }),
        ("outbox", "adopt") => PeopleQuery::Outbox(outbox::OutboxQuery::Adopt { item: m.string("item")? }),
        ("outbox", "forget") => PeopleQuery::Outbox(outbox::OutboxQuery::Forget { pot_id: m.string("potId")? }),
        ("offers", "redeemedFor") => PeopleQuery::Offers(offers::OffersQuery::RedeemedFor { issuer: m.string("issuer")?, now: num(&mut m, "now")? }),
        ("offers", "proof") => PeopleQuery::Offers(offers::OffersQuery::Proof { k: m.string("k")?, sender: m.string("sender")?, target: m.string("target")? }),
        ("offers", "asked") => PeopleQuery::Offers(offers::OffersQuery::Asked { target: m.string("target")?, by: m.opt_string("by")?, removed: opt_num(&mut m, "removed")?.unwrap_or(0.0), now: num(&mut m, "now")? }),
        ("chats", "list") => PeopleQuery::Chats(chats::ChatsQuery::List {}),
        ("chats", "total") => PeopleQuery::Chats(chats::ChatsQuery::Total { hidden: m.list("hidden")?.into_iter().map(|x| x.as_u64().map(|n| n as usize).ok_or("`hidden` holds a non-index")).collect::<Result<_, _>>()? }),
        ("chats", "statuses") => PeopleQuery::Chats(chats::ChatsQuery::Statuses {}),
        ("chats", "status") => PeopleQuery::Chats(chats::ChatsQuery::Status { id: m.string("id")? }),
        ("chats", "hasClear") => PeopleQuery::Chats(chats::ChatsQuery::HasClear { room: m.string("room")? }),
        ("chats", "foldPlan") => PeopleQuery::Chats(chats::ChatsQuery::FoldPlan { input: m.string("input")? }),
        ("history", "load") => PeopleQuery::History(history::HistoryQuery::Load { room: m.string("room")? }),
        ("history", "storable") => PeopleQuery::History(history::HistoryQuery::Storable { room: m.string("room")? }),
        ("history", "rooms") => PeopleQuery::History(history::HistoryQuery::Rooms {}),
        ("history", "has") => PeopleQuery::History(history::HistoryQuery::Has { room: m.string("room")?, id: m.string("id")? }),
        ("history", "isNew") => PeopleQuery::History(history::HistoryQuery::IsNew { room: m.string("room")?, id: m.string("id")? }),
        ("history", "ids") => PeopleQuery::History(history::HistoryQuery::Ids {}),
        ("history", "snapshot") => PeopleQuery::History(history::HistoryQuery::Snapshot {
            rooms: m
                .list("rooms")?
                .into_iter()
                .map(|e| match e {
                    Value::Array(p) if p.len() == 2 => Ok((p[0].as_str().ok_or("a room is no string")?.to_string(), p[1].as_str().map(str::to_string))),
                    _ => Err("a snapshot room is no pair".to_string()),
                })
                .collect::<Result<_, _>>()?,
        }),
        ("marks", "marked") => PeopleQuery::Marks(marks::MarksQuery::Marked { room: m.string("room")? }),
        ("marks", "isMarked") => PeopleQuery::Marks(marks::MarksQuery::IsMarked { room: m.string("room")?, id: m.string("id")? }),
        ("marks", "muted") => PeopleQuery::Marks(marks::MarksQuery::Muted {}),
        ("marks", "isMuted") => PeopleQuery::Marks(marks::MarksQuery::IsMuted { id: m.string("id")? }),
        ("time", "read") => PeopleQuery::Time(time::TimeQuery::Read { raw: m.opt_string("raw")? }),
        ("time", "clamp") => PeopleQuery::Time(time::TimeQuery::Clamp {
            sent_at: match m.value("sentAt") { None | Some(Value::Null) => None, v => Some(any_num(v, "sentAt")?) },
            now: any_num(m.value("now"), "now")?,
            floor: match m.value("floor") { None | Some(Value::Null) => None, v => Some(any_num(v, "floor")?) },
        }),
        ("time", "last") => PeopleQuery::Time(time::TimeQuery::Last { history: m.string("history")? }),
        ("time", "index") => PeopleQuery::Time(time::TimeQuery::Index { history: m.string("history")?, at: any_num(m.value("at"), "at")?, from: m.string("from")? }),
        ("time", "place") => PeopleQuery::Time(time::TimeQuery::Place {
            history: m.string("history")?,
            sent_at: match m.value("sentAt") { None | Some(Value::Null) => None, v => Some(any_num(v, "sentAt")?) },
            now: any_num(m.value("now"), "now")?,
            from: m.string("from")?,
        }),
        ("time", "tables") => PeopleQuery::Time(time::TimeQuery::Tables {}),
        ("read", "marks") => PeopleQuery::Read(read::ReadQuery::Marks {}),
        ("read", "markOf") => PeopleQuery::Read(read::ReadQuery::MarkOf { id: m.string("id")? }),
        ("read", "after") => PeopleQuery::Read(read::ReadQuery::After { history: m.string("history")?, mark: m.string("mark")? }),
        ("read", "noneUnread") => PeopleQuery::Read(read::ReadQuery::NoneUnread {}),
        ("read", "markDelay") => PeopleQuery::Read(read::ReadQuery::MarkDelay {}),
        ("read", "seenWait") => PeopleQuery::Read(read::ReadQuery::SeenWait { last: any_num(m.value("last"), "last")?, now: any_num(m.value("now"), "now")? }),
        ("family", "anchors") => PeopleQuery::Family(family::FamilyQuery::Anchors {}),
        ("family", "anchored") => PeopleQuery::Family(family::FamilyQuery::Anchored { id: m.string("id")? }),
        ("family", "subject") => PeopleQuery::Family(family::FamilyQuery::Subject { kind: m.string("kind")?, id: m.string("id")? }),
        ("family", "tier") => PeopleQuery::Family(family::FamilyQuery::Tier {
            local: match m.value("local") { None | Some(Value::Null) => None, v => Some(any_num(v, "local")?) },
            server: match m.value("server") { None | Some(Value::Null) => None, v => Some(any_num(v, "server")?) },
        }),
        ("family", "children") => PeopleQuery::Family(family::FamilyQuery::Children {}),
        ("family", "profiles") => PeopleQuery::Family(family::FamilyQuery::Profiles {}),
        ("family", "profile") => PeopleQuery::Family(family::FamilyQuery::Profile { id: m.string("id")?, aliases: m.string("aliases")? }),
        ("family", "persons") => PeopleQuery::Family(family::FamilyQuery::Persons {}),
        ("family", "isMine") => PeopleQuery::Family(family::FamilyQuery::IsMine { id: m.string("id")? }),
        ("family", "selfDetermined") => PeopleQuery::Family(family::FamilyQuery::SelfDetermined { id: m.string("id")? }),
        ("family", "givenName") => PeopleQuery::Family(family::FamilyQuery::GivenName { id: m.string("id")?, aliases: m.string("aliases")? }),
        ("family", "displayName") => PeopleQuery::Family(family::FamilyQuery::DisplayName { id: m.string("id")? }),
        ("family", "ownName") => PeopleQuery::Family(family::FamilyQuery::OwnName { id: m.string("id")?, aliases: m.string("aliases")?, shared: m.string("shared")?, al_id: m.opt_string("alId")?, me: m.opt_string("me")? }),
        ("menschen", "tabs") => PeopleQuery::Menschen(menschen::MenschenQuery::Tabs {}),
        ("menschen", "active") => PeopleQuery::Menschen(menschen::MenschenQuery::Active {}),
        ("menschen", "match") => PeopleQuery::Menschen(menschen::MenschenQuery::Match { entry: m.string("entry")?, filter: m.string("filter")?, live: m.opt_string("live")? }),
        ("menschen", "group") => PeopleQuery::Menschen(menschen::MenschenQuery::Group { id: m.string("id")? }),
        ("menschen", "room") => PeopleQuery::Menschen(menschen::MenschenQuery::Room { id: m.string("id")? }),
        ("menschen", "unknown") => PeopleQuery::Menschen(menschen::MenschenQuery::Unknown { self_: m.bool("self")? }),
        ("menschen", "unknownSetting") => PeopleQuery::Menschen(menschen::MenschenQuery::UnknownSetting {}),
        ("menschen", "unknownCalls") => PeopleQuery::Menschen(menschen::MenschenQuery::UnknownCalls { self_: m.bool("self")? }),
        ("menschen", "unknownCallsSetting") => PeopleQuery::Menschen(menschen::MenschenQuery::UnknownCallsSetting {}),
        ("menschen", "gate") => PeopleQuery::Menschen(menschen::MenschenQuery::Gate {
            kind: m.string("kind")?,
            id: m.string("id")?,
            me: m.opt_string("me")?,
            input: menschen::GateIn {
                further: match m.value("further") {
                    None | Some(Value::Null) => None,
                    Some(Value::Bool(b)) => Some(b),
                    _ => return Err("`further` is no boolean".into()),
                },
                can_self: match m.value("canSelf") {
                    None | Some(Value::Null) => None,
                    Some(Value::Bool(b)) => Some(b),
                    _ => return Err("`canSelf` is no boolean".into()),
                },
                self_: m.bool("self")?,
                persons: match m.opt_string("rosters")? {
                    None => None,
                    Some(rosters) => Some(persons::FoldIn { rosters, verbund: m.string("verbund")?, pairs: m.string("pairs")?, heads: None }),
                },
                house: m.opt_string("house")?,
                adult: m.value("adult").and_then(|v| v.as_bool()).unwrap_or(false),
            },
        }),
        ("list", "build") => {
            // `[[question, answer], …]` and `[id, …]` as JSON text, read over `Jv`.
            let texts = |v: &crate::jsv::jv::Jv| match v {
                crate::jsv::jv::Jv::Str(s) => Some(crate::jsv::jv::lossy(s)),
                _ => None,
            };
            let pairs = |m: &mut Members, k: &str| -> Result<Vec<(String, String)>, String> {
                let Some(t) = m.opt_string(k)? else { return Ok(Vec::new()) };
                let bad = || format!("`{k}` is no list of pairs");
                let Some(crate::jsv::jv::Jv::Arr(a)) = crate::jsv::jv::Jv::parse(&t) else { return Err(bad()) };
                a.iter()
                    .map(|p| match p {
                        crate::jsv::jv::Jv::Arr(x) if x.len() == 2 => Ok((texts(&x[0]).ok_or_else(bad)?, texts(&x[1]).ok_or_else(bad)?)),
                        _ => Err(bad()),
                    })
                    .collect()
            };
            let g = crate::jsv::jv::Jv::parse(&m.string("g")?).ok_or("`g` is no JSON text")?;
            let input = menschen_list::Gathered { g, me: m.opt_string("me")? };
            let answers = menschen_list::Answers {
                names: pairs(&mut m, "names")?,
                requests: pairs(&mut m, "requests")?,
                previews: pairs(&mut m, "previews")?,
                hidden: match m.opt_string("hidden")? {
                    None => None,
                    Some(t) => match crate::jsv::jv::Jv::parse(&t) {
                        Some(crate::jsv::jv::Jv::Arr(a)) => Some(a.iter().map(|x| texts(x).ok_or("`hidden` is no list of ids")).collect::<Result<_, _>>()?),
                        _ => return Err("`hidden` is no list of ids".into()),
                    },
                },
            };
            PeopleQuery::List { input, answers }
        }
        ("persons", "index") => PeopleQuery::Persons(persons::PersonsQuery::Index { proven: m.bool("proven")?, input: fold_in(&mut m)? }),
        ("persons", "targets") => PeopleQuery::Persons(persons::PersonsQuery::Targets { id: m.string("id")?, extra: opt_strings(&mut m, "extra")?.unwrap_or_default(), input: fold_in(&mut m)? }),
        ("persons", "picker") => PeopleQuery::Persons(persons::PersonsQuery::Picker { ids: m.string("ids")?, input: fold_in(&mut m)? }),
        ("persons", "onePer") => PeopleQuery::Persons(persons::PersonsQuery::OnePer { same: bool_rows(m.list("same")?)? }),
        ("persons", "toggle") => PeopleQuery::Persons(persons::PersonsQuery::Toggle {
            ids: m.strings("ids")?,
            row: m.string("row")?,
            hits: bools(m.list("hits")?, "hits")?,
        }),
        ("audience", "recipients") => PeopleQuery::Audience(audience::AudienceQuery::Recipients { ids: m.strings("ids")?, audience: opt_strings(&mut m, "audience")? }),
        ("audience", "of") => PeopleQuery::Audience(audience::AudienceQuery::Of {
            members: m.strings("members")?,
            chosen: m.strings("chosen")?,
            devices: m
                .list("devices")?
                .into_iter()
                .map(|r| match r {
                    Value::Array(a) => a.into_iter().map(|x| x.as_str().map(str::to_string).ok_or_else(|| "`devices` holds a non-string".to_string())).collect(),
                    _ => Err("`devices` holds a non-list".to_string()),
                })
                .collect::<Result<_, _>>()?,
            authors: m.strings("authors")?,
        }),
        ("reject", "user") => PeopleQuery::Reject(reject::RejectQuery::User {}),
        ("wire", "stamp") => PeopleQuery::Wire(wire::WireQuery::Stamp { kind: m.string("type")?, body: m.string("body")? }),
        ("wire", "parse") => PeopleQuery::Wire(wire::WireQuery::Parse { raw: m.string("raw")? }),
        ("wire", "imageSrc") => PeopleQuery::Wire(wire::WireQuery::ImageSrc { head: m.string("head")? }),
        ("persons", "traces") => PeopleQuery::Persons(persons::PersonsQuery::Traces { calls: m.string("calls")? }),
        ("crisis", o) => PeopleQuery::Crisis(crisis::query_of(o, &mut m)?),
        ("visibility", o) => PeopleQuery::Visibility(visibility::query_of(o, &mut m)?),
        ("link", o) => PeopleQuery::Link(link::query_of(o, &mut m)?),
        ("pairing", o) => PeopleQuery::Pairing(pairing::query_of(o, &mut m)?),
        ("houseRows", o) => PeopleQuery::HouseRows(house_rows::query_of(o, &mut m)?),
        ("listOrder", o) => PeopleQuery::ListOrder(list_order::query_of(o, &mut m)?),
        ("purge", o) => PeopleQuery::Purge(purge::query_of(o, &mut m)?),
        ("signals", o) => {
            let (q, f) = chat_signals::query_of(o, &mut m)?;
            PeopleQuery::Signals(q, f)
        }
        ("removals", o) => {
            let (q, f) = chat_removals::query_of(o, &mut m)?;
            PeopleQuery::Removals(q, f)
        }
        ("fold", o) => PeopleQuery::Fold(fold::query_of(o, &mut m)?),
        ("small", o) => PeopleQuery::Small(small::query_of(o, &mut m)?),
        ("profileShare", o) => PeopleQuery::ProfileShare(profile_share::query_of(o, &mut m)?),
        ("added", o) => PeopleQuery::Added(added::query_of(o, &mut m)?),
        ("absence", o) => PeopleQuery::Absence(absence::query_of(o, &mut m)?),
        ("sharedProfiles", o) => PeopleQuery::SharedProfiles(shared_profiles::query_of(o, &mut m)?),
        ("ownName", o) => PeopleQuery::OwnName(own_name::query_of(o, &mut m)?),
        ("consent", o) => PeopleQuery::Consent(consent::query_of(o, &mut m)?),
        ("search", "run") => PeopleQuery::Search(search::SearchIn {
            query: m.string("query")?,
            entries: m.string("entries")?,
            persons: fold_in(&mut m)?,
            hidden_chats: indices(m.list("hiddenChats")?, "hiddenChats")?,
            throw_chats: indices(m.list("throwChats")?, "throwChats")?,
            calls: m.string("calls")?,
            hidden_calls: bools(m.list("hiddenCalls")?, "hiddenCalls")?,
            when: m.strings("when")?,
        }),
        ("birthday", o) => PeopleQuery::Birthday(birthday::query_of(o, &mut m)?),
        ("historyRestore", o) => PeopleQuery::HistoryRestore(history_restore::query_of(o, &mut m)?),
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
