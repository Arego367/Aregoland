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
//! * `pinboard`, `bring` — the first two area stores whose records travel
//!   from member to member: the Pinnwand (11.18) and „Wer bringt was"
//!   (11.19), with the area stamps they merge with (`stamp`, 2950c) and the
//!   web's answers they need while they run (`ask`: account proof,
//!   `Date.parse` of a stamp in another form).
//! * `poll` — the polls (11.21, 3956c): the record `aregoland_polls`, the
//!   own writers, whether a poll is closed, the per-voter merge with the
//!   creator and voter rules of 2950c, on the same area store, stamps and
//!   answers as the two before.
//! * `food` — the group area „Essen" (0.1.107, 3956d): the record
//!   `aregoland_food_offers`, the own writers, the per-field and per-eater
//!   merge with the author rule, on the same area store.
//!
//! * `groupTimetable` — the timetables per group (11.31, 4003a): the record
//!   `aregoland_group_timetable`, the own writers (grid, lessons, picture,
//!   weekdays, the copy from a house), the per-field / per-row / per-lesson
//!   merge with the creator's removal right of 2950c, and this device's
//!   packed ticks and chosen weeks, on the same area store, stamps and
//!   answers as the polls (and the web's ids through the ask loop's `rid`).
//!   Its question `fromText` (5186) reads the entries of „Ferien und
//!   Termine" out of a school PDF's text (`timetable_text`, pure).
//!
//! * `groups` — the circle's groups (3893a): the member lists
//!   `aregoland_group_members`, the meta `aregoland_group_meta` with the
//!   founder binding, the device sync's two ways in and the readers the
//!   receivers ask. This part lives in the START module (card 0.134.5): the
//!   receivers, the call gate and the sync pot read the groups synchronously
//!   from the start on, so the start module registers card 11 with this part
//!   only and the cards module carries the rest — the same split as card 0's
//!   reports, the other way round. Native builds carry all parts in one card.
//!
//! * `rewards` and `familyMove` — the family points ledger and the old family
//!   group's move (3893b), beside the groups in the START module: the ledger's
//!   pot registers and its receiver applies from the start on, the move runs
//!   at start.
//!
//! * `momentView`, `momentLabels`, `momentKeep` — the moments' records of
//!   this device (4000a): „Ausgeblendet", „An diesem Tag", the six switches,
//!   „Nur bei dir" (people, tags, albums), „Momente aufbewahren" with its
//!   announced round, and the record rules of the moments database (cold
//!   archive stamp and restore, media kind and upload).
//!
//! * `momentFeed` — the moments' feed store (4000b): the feed with its
//!   recipient table, cap and fair warm choice for the cold archive, the
//!   tombstones, the queue of every line, the readers, the moderation rules
//!   and the own writers.
//!
//! * `costSplit` — „Kosten teilen" (4004a): the expenses and settlements of
//!   a group (`aregoland_cost_expenses`, `aregoland_cost_settlements`), the
//!   readers, the own writers, the split and the debt overview, the receipt's
//!   questions and the merge with the creator, debtor and creditor rules.
//! * `groupBudget` — the budget mode (11.23, 4004a): the config map
//!   `aregoland_budget_config` with each member's history and carried
//!   credits, the ledger `aregoland_budget_ledger` with its computed
//!   credits, the own writers, the owner and stored-row rules of a received
//!   item, a group's clean-up and move — on the credit schedule (`credit`),
//!   written so that pocket money can use it later.
//! * `points` — the points (Vision#124, 6791): one set of rules for my own
//!   system, one per group and one per house, never mixed — the systems with
//!   their manager, settings and rewards, the entries everybody holds, the
//!   redemptions only the person and the manager know, the balance with its
//!   expiry, the ranking and who may write what.
//! * `attachments` — the group attachments' records (4006): the queue of
//!   every line and the orphan run's record; the bytes stay in IndexedDB on
//!   the web. Their head on the line and its sender binding,
//!   `attachmentHead`, live in the START module beside the groups: the line
//!   reads every head before it lays a buffer, from the first connection on.
//!
//! * `school` — a house's school day (Spaces 6.40, 4459c): the children's
//!   care configs and the holidays with their writers and the house sync's
//!   replacement, which care blocks count, a child's day plan. In the START
//!   module beside `timetable`: the house's full sync reads them.
//!
//! * `timetable` — the house timetable (Spaces 6.40, 4003): the record
//!   `aregoland_timetable_entries`, its writers, the house sync's full
//!   replacement of one house's lessons with its bounds and the readers. In
//!   the START module beside the groups: the house's full sync and its
//!   feature check (`spaces-domain.ts`) read a house's lessons synchronously
//!   from the start on.
//!
//! * `receipts` — the receipt queues' rules (4001): the marks `_receipt`
//!   of the eleven circle queues (stamp, the sent form), the receipt and the
//!   resend loop's writes, the scan of the state row and the start sweep
//!   (3460, 3911). In the START module beside the groups: the receipt
//!   handler, the start sweep and every flush ask synchronously from the
//!   start on. The lists stay with their stores; a question answers the
//!   changed list and the adapter writes it.
//! * `round` — the round rules of a group window (11.2, 4456b): who is in a
//!   round, the rows an area shows, when a group task is done. In the START
//!   module: the group window and the test device's scenario ask
//!   synchronously.
//!
//! Across the border an action, a question and an answer name their part:
//! `{"news": {"op": "note", …}}`, `{"queues": {"q": "live", …}}`. The
//! actions and questions are read by hand (`crate::jsv::wire`) — serde's
//! derived tagged-enum readers cost ~100 KB of WebAssembly per part.

use serde::de::Error as _;
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::Value;

use crate::viewmodel::{Card, Context, CoreError, ViewModel};

#[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
pub mod attachment_head;
#[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
pub mod attachments;
#[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
pub mod family;
#[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
pub mod groups;
#[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
pub mod receipts;
#[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
pub mod round;
#[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
pub mod timetable;
#[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
pub mod school;
#[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
pub mod moment_feed;
#[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
pub mod moment_keep;
#[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
pub mod moment_labels;
#[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
pub mod moment_view;
#[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
pub mod group_timetable;
#[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
pub mod timetable_text;
#[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
pub mod holidays;
#[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
pub mod news;
#[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
pub mod queues;
#[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
mod area;
pub mod ask;
#[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
pub mod bring;
#[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
pub mod cost_split;
#[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
pub mod credit;
#[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
pub mod credit_face;
#[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
pub mod pocket_money;
#[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
pub mod group_budget;
#[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
pub mod pinboard;
#[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
pub mod points;
#[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
pub mod poll;
#[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
pub mod food;
pub mod stamp;
#[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
pub mod switches;
#[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
pub mod tile;

#[derive(Debug, Default)]
pub struct Circle {
    #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
    pub news: news::News,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CircleRead {
    #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
    pub news: news::NewsRead,
}

#[derive(Debug, Clone)]
pub enum CircleAction {
    #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
    News(news::NewsAction),
    #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
    Groups(groups::GroupsAction),
    #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
    Rewards(family::RewardsAction),
    #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
    FamilyMove(family::MoveAction),
    #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
    Timetable(timetable::TimetableAction),
    #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
    School(school::SchoolAction),
    #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
    AreaSwitches(switches::SwitchesAction),
    #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
    Pinboard(pinboard::PinboardAction),
    #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
    Bring(bring::BringAction),
    #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
    Poll(poll::PollAction),
    #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
    Food(food::FoodAction),
    #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
    GroupTimetable(group_timetable::TimetableAction),
    #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
    MomentView(moment_view::ViewAction),
    #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
    MomentLabels(moment_labels::LabelsAction),
    #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
    MomentKeep(moment_keep::KeepAction),
    #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
    MomentFeed(moment_feed::FeedAction),
    #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
    CostSplit(cost_split::CostAction),
    #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
    GroupBudget(group_budget::BudgetAction),
    #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
    Points(points::PointsAction),
    #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
    PocketMoney(pocket_money::PocketAction),
    #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
    Attachments(attachments::AttachmentsAction),
}

#[derive(Debug, Clone)]
pub enum CircleQuery {
    #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
    News(news::NewsQuery),
    #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
    Tile(tile::TileQuery),
    #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
    Queues(queues::QueuesQuery),
    #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
    Groups(groups::GroupsQuery),
    #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
    Rewards(family::RewardsQuery),
    #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
    FamilyMove(family::MoveQuery),
    #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
    Timetable(timetable::TimetableQuery),
    #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
    School(school::SchoolQuery),
    #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
    AreaSwitches(switches::SwitchesQuery),
    #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
    Receipts(receipts::ReceiptsQuery),
    #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
    Pinboard(pinboard::PinboardQuery),
    #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
    Bring(bring::BringQuery),
    #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
    Poll(poll::PollQuery),
    #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
    Food(food::FoodQuery),
    #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
    GroupTimetable(group_timetable::TimetableQuery),
    #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
    MomentView(moment_view::ViewQuery),
    #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
    MomentLabels(moment_labels::LabelsQuery),
    #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
    MomentKeep(moment_keep::KeepQuery),
    #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
    MomentFeed(moment_feed::FeedQuery),
    #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
    CostSplit(cost_split::CostQuery),
    #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
    GroupBudget(group_budget::BudgetQuery),
    #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
    Points(points::PointsQuery),
    #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
    Credit(credit_face::CreditQuery),
    #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
    PocketMoney(pocket_money::PocketQuery),
    #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
    Attachments(attachments::AttachmentsQuery),
    #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
    AttachmentHead(attachment_head::HeadQuery),
    #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
    Round(round::RoundQuery),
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
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            "news" => news::NewsAction::parse(body).map(CircleAction::News),
            #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
            "groups" => groups::GroupsAction::parse(body).map(CircleAction::Groups),
            #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
            "rewards" => family::RewardsAction::parse(body).map(CircleAction::Rewards),
            #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
            "familyMove" => family::MoveAction::parse(body).map(CircleAction::FamilyMove),
            #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
            "timetable" => timetable::TimetableAction::parse(body).map(CircleAction::Timetable),
            #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
            "school" => school::SchoolAction::parse(body).map(CircleAction::School),
            #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
            "areaSwitches" => switches::SwitchesAction::parse(body).map(CircleAction::AreaSwitches),
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            "pinboard" => pinboard::PinboardAction::parse(body).map(CircleAction::Pinboard),
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            "bring" => bring::BringAction::parse(body).map(CircleAction::Bring),
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            "poll" => poll::PollAction::parse(body).map(CircleAction::Poll),
    #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            "food" => food::FoodAction::parse(body).map(CircleAction::Food),
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            "groupTimetable" => group_timetable::TimetableAction::parse(body).map(CircleAction::GroupTimetable),
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            "momentView" => moment_view::ViewAction::parse(body).map(CircleAction::MomentView),
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            "momentLabels" => moment_labels::LabelsAction::parse(body).map(CircleAction::MomentLabels),
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            "momentKeep" => moment_keep::KeepAction::parse(body).map(CircleAction::MomentKeep),
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            "momentFeed" => moment_feed::FeedAction::parse(body).map(CircleAction::MomentFeed),
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            "costSplit" => cost_split::CostAction::parse(body).map(CircleAction::CostSplit),
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            "groupBudget" => group_budget::BudgetAction::parse(body).map(CircleAction::GroupBudget),
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            "points" => points::PointsAction::parse(body).map(CircleAction::Points),
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            "pocketMoney" => pocket_money::PocketAction::parse(body).map(CircleAction::PocketMoney),
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            "attachments" => attachments::AttachmentsAction::parse(body).map(CircleAction::Attachments),
            other => Err(format!("circle action: unknown part `{other}`")),
        }
        .map_err(D::Error::custom)
    }
}

impl<'de> Deserialize<'de> for CircleQuery {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let (name, body) = part(Value::deserialize(d)?, "circle query").map_err(D::Error::custom)?;
        match name.as_str() {
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            "news" => news::NewsQuery::parse(body).map(CircleQuery::News),
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            "tile" => tile::TileQuery::parse(body).map(CircleQuery::Tile),
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            "queues" => queues::QueuesQuery::parse(body).map(CircleQuery::Queues),
            #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
            "groups" => groups::GroupsQuery::parse(body).map(CircleQuery::Groups),
            #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
            "rewards" => family::RewardsQuery::parse(body).map(CircleQuery::Rewards),
            #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
            "familyMove" => family::MoveQuery::parse(body).map(CircleQuery::FamilyMove),
            #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
            "timetable" => timetable::TimetableQuery::parse(body).map(CircleQuery::Timetable),
            #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
            "school" => school::SchoolQuery::parse(body).map(CircleQuery::School),
            #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
            "areaSwitches" => switches::SwitchesQuery::parse(body).map(CircleQuery::AreaSwitches),
            #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
            "receipts" => receipts::ReceiptsQuery::parse(body).map(CircleQuery::Receipts),
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            "pinboard" => pinboard::PinboardQuery::parse(body).map(CircleQuery::Pinboard),
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            "bring" => bring::BringQuery::parse(body).map(CircleQuery::Bring),
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            "poll" => poll::PollQuery::parse(body).map(CircleQuery::Poll),
    #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            "food" => food::FoodQuery::parse(body).map(CircleQuery::Food),
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            "groupTimetable" => group_timetable::TimetableQuery::parse(body).map(CircleQuery::GroupTimetable),
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            "momentView" => moment_view::ViewQuery::parse(body).map(CircleQuery::MomentView),
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            "momentLabels" => moment_labels::LabelsQuery::parse(body).map(CircleQuery::MomentLabels),
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            "momentKeep" => moment_keep::KeepQuery::parse(body).map(CircleQuery::MomentKeep),
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            "momentFeed" => moment_feed::FeedQuery::parse(body).map(CircleQuery::MomentFeed),
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            "costSplit" => cost_split::CostQuery::parse(body).map(CircleQuery::CostSplit),
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            "groupBudget" => group_budget::BudgetQuery::parse(body).map(CircleQuery::GroupBudget),
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            "points" => points::PointsQuery::parse(body).map(CircleQuery::Points),
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            "credit" => credit_face::CreditQuery::parse(body).map(CircleQuery::Credit),
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            "pocketMoney" => pocket_money::PocketQuery::parse(body).map(CircleQuery::PocketMoney),
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            "attachments" => attachments::AttachmentsQuery::parse(body).map(CircleQuery::Attachments),
            #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
            "attachmentHead" => attachment_head::HeadQuery::parse(body).map(CircleQuery::AttachmentHead),
            #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
            "round" => round::RoundQuery::parse(body).map(CircleQuery::Round),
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

    #[allow(unused_variables)]
    fn read(&self, cx: &Context) -> Result<CircleRead, CoreError> {
        Ok(CircleRead {
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            news: self.news.read(cx)?,
        })
    }

    fn query(&self, cx: &Context, q: CircleQuery) -> Result<Value, CoreError> {
        match q {
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            CircleQuery::News(q) => self.news.query(cx, q),
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            CircleQuery::Tile(q) => tile::query(cx, q),
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            CircleQuery::Queues(q) => queues::query(cx, q),
            #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
            CircleQuery::Groups(q) => groups::query(cx, q),
            #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
            CircleQuery::Rewards(q) => family::query_rewards(cx, q),
            #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
            CircleQuery::FamilyMove(q) => family::query_move(cx, q),
            #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
            CircleQuery::Timetable(q) => timetable::query(cx, q),
            #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
            CircleQuery::School(q) => school::query(cx, q),
            #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
            CircleQuery::AreaSwitches(q) => switches::query(cx, q),
            #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
            CircleQuery::Receipts(q) => receipts::query(cx, q),
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            CircleQuery::Pinboard(q) => pinboard::query(cx, q),
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            CircleQuery::Bring(q) => bring::query(cx, q),
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            CircleQuery::Poll(q) => poll::query(cx, q),
    #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            CircleQuery::Food(q) => food::query(cx, q),
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            CircleQuery::GroupTimetable(q) => group_timetable::query(cx, q),
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            CircleQuery::MomentView(q) => moment_view::query(cx, q),
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            CircleQuery::MomentLabels(q) => moment_labels::query(cx, q),
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            CircleQuery::MomentKeep(q) => moment_keep::query(cx, q),
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            CircleQuery::MomentFeed(q) => moment_feed::query(cx, q),
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            CircleQuery::CostSplit(q) => cost_split::query(cx, q),
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            CircleQuery::GroupBudget(q) => group_budget::query(cx, q),
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            CircleQuery::Points(q) => points::query(cx, q),
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            CircleQuery::Credit(q) => credit_face::query(cx, q),
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            CircleQuery::PocketMoney(q) => pocket_money::query(cx, q),
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            CircleQuery::Attachments(q) => attachments::query(cx, q),
            #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
            CircleQuery::AttachmentHead(q) => attachment_head::query(cx, q),
            #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
            CircleQuery::Round(q) => round::query(cx, q),
        }
    }

    fn act(&mut self, cx: &Context, action: CircleAction) -> Result<Value, CoreError> {
        let done = match action {
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            CircleAction::News(a) => self.news.act(cx, a)?,
            #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
            CircleAction::Groups(a) => groups::act(cx, a)?,
            #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
            CircleAction::Rewards(a) => family::act_rewards(cx, a)?,
            #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
            CircleAction::FamilyMove(a) => family::act_move(cx, a)?,
            #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
            CircleAction::Timetable(a) => timetable::act(cx, a)?,
            #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
            CircleAction::School(a) => school::act(cx, a)?,
            #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
            CircleAction::AreaSwitches(a) => switches::act(cx, a)?,
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            CircleAction::Pinboard(a) => pinboard::act(cx, a)?,
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            CircleAction::Bring(a) => bring::act(cx, a)?,
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            CircleAction::Poll(a) => poll::act(cx, a)?,
    #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            CircleAction::Food(a) => food::act(cx, a)?,
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            CircleAction::GroupTimetable(a) => group_timetable::act(cx, a)?,
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            CircleAction::MomentView(a) => moment_view::act(cx, a)?,
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            CircleAction::MomentLabels(a) => moment_labels::act(cx, a)?,
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            CircleAction::MomentKeep(a) => moment_keep::act(cx, a)?,
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            CircleAction::MomentFeed(a) => moment_feed::act(cx, a)?,
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            CircleAction::CostSplit(a) => cost_split::act(cx, a)?,
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            CircleAction::GroupBudget(a) => group_budget::act(cx, a)?,
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            CircleAction::Points(a) => points::act(cx, a)?,
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            CircleAction::PocketMoney(a) => pocket_money::act(cx, a)?,
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            CircleAction::Attachments(a) => attachments::act(cx, a)?,
        };
        cx.changes.changed(Card::Circle);
        Ok(done)
    }
}
