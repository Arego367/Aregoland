//! The travelling delivery queue — the ORDER that waits, not the envelope
//! (Deckblatt 1817, card 0.79/0.80). TS counterpart: `src/app/lib/delivery-queue.ts`.
//!
//! One list under `aregoland_delivery_queue` (pot `delivery_order`), one
//! entry per target device and receipt:
//!
//! ```text
//! { id: "<target>|<receipt>", family: "text"|"task"|"calendar", kind: <row>|null,
//!   target, receipt, order: {…}, queuedAt: ISO, updatedAt: ISO, createdBy,
//!   triesUntil?: ms, attemptsBy: {<device>: n}, round?: n }
//! ```
//!
//! Members keep the web's order exactly (object spreads, `undefined` holes —
//! see [`super::json::Obj`]), so the stored text is byte-equal to the web's
//! (`vectors/delivery-store.json`).
//!
//! The three rules of who sends, all local: the receipt id travels and is
//! never re-minted; the brake ([`OrderQueue::take_brake_turn`], 90 s on MY
//! clock after a foreign attempt count rose); recognition before delivery
//! ([`OrderQueue::may_i_deliver`]). The attempt counter is a per-device map
//! merged with `max` — the account-wide cap can never lose an increment.
//!
//! The web's write-behind of the attempt counter (3672, 2 s) is kept: an
//! attempt changes the list in memory, [`OrderQueue::tick`] writes it when due
//! (the driver calls it with the time, as it calls every machine).

use std::collections::BTreeSet;

use super::json::{self, get, get_num, get_str, has, is_str_field, iso, later, map_get, map_of, map_set, n, s, set, stringify_list, Json, Map, Obj};
use super::rule::{known_kind, missing_tries_until, travelling_kind, tries_until_for};
use super::{read_text, write_text, SyncOut};
use crate::doors::{keys, DeliveryKind};
use crate::store::Store;
use crate::transport::Millis;

pub const POT_DELIVERY_ORDER: &str = "delivery_order";
pub const POT_DELIVERY_INTRO: &str = "delivery_intro";

/// `BRAKE_MS`: how long a sister device keeps its hands off after it SAW a
/// foreign attempt — 30 s heal tick + 30 s file ack + 30 s headroom.
pub const BRAKE_MS: Millis = 90_000;
/// `ATTEMPT_SAVE_DELAY_MS` (3672).
pub const ATTEMPT_SAVE_DELAY_MS: Millis = 2000;
/// 3301 (H4c): `<peer>@<own further identity>`.
pub const IDENTITY_TARGET_MARK: char = '@';

/// `KINDS_NOT_TRAVELLING_YET`: rows that would allow travelling but whose
/// sister-device delivery is unmeasured — only their creator delivers them.
pub const KINDS_NOT_TRAVELLING_YET: &[DeliveryKind] = &[
    DeliveryKind::GroupMessage,
    DeliveryKind::TaskStatus,
    DeliveryKind::TaskListItemStatus,
    DeliveryKind::TaskDecline,
    DeliveryKind::TaskApprovalReport,
    DeliveryKind::TaskApprovalDecision,
    DeliveryKind::FamilyReward,
    DeliveryKind::CalendarProposal,
    DeliveryKind::CalendarProposalResponse,
    DeliveryKind::CalendarCounter,
];

/// The further own identities of this person (3301, `haus-identity.ts`) —
/// the profile store's, which the queue only asks.
pub trait OwnIdentities {
    /// `ownIdentityForRoom(room)?.deviceId`.
    fn device_for_room(&self, room: &str) -> Option<String>;
    /// `!!ownIdentityForDevice(id)`.
    fn has_device(&self, device_id: &str) -> bool;
}

/// No further identities (the page only).
pub struct PageOnly;

impl OwnIdentities for PageOnly {
    fn device_for_room(&self, _: &str) -> Option<String> {
        None
    }
    fn has_device(&self, _: &str) -> bool {
        false
    }
}

/// `orderId`.
pub fn order_id(target: &str, receipt: &str) -> String {
    format!("{target}|{receipt}")
}

/// `targetDevice`: the device a target names.
pub fn target_device(target: &str) -> &str {
    match target.find(IDENTITY_TARGET_MARK) {
        Some(at) => &target[..at],
        None => target,
    }
}

/// `targetSender`: the own further identity an order is sent from, or `None` (the page).
pub fn target_sender(target: &str) -> Option<&str> {
    let at = target.find(IDENTITY_TARGET_MARK)?;
    let rest = &target[at + 1..];
    (!rest.is_empty()).then_some(rest)
}

/// `targetOfRoom`: the target device of a pair room, `None` when it is none of mine.
pub fn target_of_room(me: &str, room: &str, ids: &dyn OwnIdentities) -> Option<String> {
    if me.is_empty() || !room.contains(':') {
        return None;
    }
    let parts: Vec<&str> = room.split(':').collect();
    if parts.len() != 2 {
        return None;
    }
    let mine = ids.device_for_room(room).unwrap_or_else(|| me.to_string());
    if !parts.contains(&mine.as_str()) {
        return None;
    }
    let peer = parts.iter().find(|p| **p != mine)?;
    Some(if mine != me { format!("{peer}{IDENTITY_TARGET_MARK}{mine}") } else { peer.to_string() })
}

/// `roomOfTarget`: the pair room of a target, on THIS device.
pub fn room_of_target(me: &str, target: &str) -> Option<String> {
    let sender = if target.is_empty() { None } else { target_sender(target) };
    let mine = sender.unwrap_or(me);
    let peer = if target.is_empty() { "" } else { target_device(target) };
    (!mine.is_empty() && !peer.is_empty()).then(|| super::rule::pair_room(mine, peer))
}

fn truthy(v: Option<&Json>) -> bool {
    match v {
        None | Some(Json::Null) => false,
        Some(Json::Bool(b)) => *b,
        Some(Json::Num(x)) => *x != 0.0 && !x.is_nan(),
        Some(Json::Str(s)) => !s.is_empty(),
        Some(_) => true,
    }
}

/// `attemptsOf`: the attempts over all my devices — what the cap reads.
pub fn attempts_of(order: &Obj) -> u64 {
    // `a + (b || 0)`: 0 and NaN count nothing; a negative count is added as JS adds it.
    let sum: f64 = map_of(get(order, "attemptsBy")).iter().map(|(_, v)| v.num().filter(|x| !x.is_nan()).unwrap_or(0.0)).sum();
    if sum > 0.0 { sum as u64 } else { 0 }
}

/// `orderTravels`: not one of a further own identity.
fn order_travels(order: &Obj) -> bool {
    get_str(order, "target").is_none_or(|t| target_sender(t).is_none())
}

/// `isCircleOrder`: the order names its circle (`order.groupId`).
pub fn is_circle_order(order: &Obj) -> bool {
    matches!(get(order, "order").and_then(|o| o.field("groupId")), Some(Json::Str(g)) if !g.is_empty())
}

/// `mergeCounters`: per-device counters merged with `max`.
fn merge_counters(mine: Option<&Json>, theirs: Option<&Json>) -> Map {
    let mut out = map_of(mine);
    for (dev, v) in map_of(theirs) {
        let bigger = match map_get(&out, &dev) {
            None => true,
            Some(have) => matches!((v.num(), have.num()), (Some(a), Some(b)) if a > b),
        };
        if bigger {
            map_set(&mut out, &dev, v);
        }
    }
    out
}

fn round_of(o: &Obj) -> Json {
    match get(o, "round") {
        None | Some(Json::Null) => n(0.0),
        Some(v) => v.clone(),
    }
}

/// `mergeRound`: deadline and counter of two copies of one order (1834ac).
fn merge_round(mine: &Obj, theirs: &Obj) -> Obj {
    let (a, b) = (round_of(mine), round_of(theirs));
    if a != b {
        let mine_wins = matches!((a.num(), b.num()), (Some(x), Some(y)) if x > y);
        let w = if mine_wins { mine } else { theirs };
        let mut out: Obj = vec![
            ("triesUntil".into(), get(w, "triesUntil").cloned()),
            ("attemptsBy".into(), Some(match get(w, "attemptsBy") {
                None | Some(Json::Null) => Json::Obj(vec![]),
                Some(v) => v.clone(),
            })),
        ];
        if truthy(get(w, "round")) {
            out.push(("round".into(), get(w, "round").cloned()));
        }
        return out;
    }
    let deadlines: Vec<f64> =
        [get_num(mine, "triesUntil"), get_num(theirs, "triesUntil")].into_iter().flatten().filter(|t| t.is_finite()).collect();
    let mut out: Obj = vec![
        ("triesUntil".into(), deadlines.iter().copied().reduce(f64::min).map(n)),
        ("attemptsBy".into(), Some(Json::Obj(merge_counters(get(mine, "attemptsBy"), get(theirs, "attemptsBy"))))),
    ];
    if truthy(Some(&a)) {
        out.push(("round".into(), Some(a)));
    }
    out
}

/// `ohneAltfelder`: `triedBy` (the brake's old per-device time) is dropped.
fn without_old_fields(mut o: Obj) -> Obj {
    if get(&o, "triedBy").is_some() {
        json::remove(&mut o, "triedBy");
    }
    o
}

/// JS `Math.min(x, until)` for a stored member (numbers only; anything else is NaN).
fn js_min(stored: Option<&Json>, until: f64) -> f64 {
    let x = match stored {
        None | Some(Json::Null) => f64::INFINITY,
        Some(Json::Num(v)) => *v,
        Some(Json::Bool(b)) => f64::from(u8::from(*b)),
        Some(Json::Str(t)) => {
            let t = t.trim();
            if t.is_empty() { 0.0 } else { t.parse().unwrap_or(f64::NAN) }
        }
        Some(_) => f64::NAN,
    };
    if x.is_nan() || until.is_nan() { f64::NAN } else { x.min(until) }
}

/// JS `a === b` between a stored member and a number.
fn same_number(stored: Option<&Json>, v: f64) -> bool {
    matches!(stored, Some(Json::Num(x)) if *x == v)
}

/// JS `<` between two stored strings (UTF-16 order); anything else compares as in JS only for strings.
fn str_lt(a: Option<&str>, b: Option<&str>) -> bool {
    match (a, b) {
        (Some(a), Some(b)) => a.encode_utf16().lt(b.encode_utf16()),
        _ => false,
    }
}

/// The introduction note (rule 3): this target holds our ATTESTED device list.
#[derive(Debug, Clone, PartialEq)]
pub struct Intro {
    pub id: String,
    pub attested: bool,
}

/// The queue of one device. Owns the web's in-memory state (the parsed
/// cache with its `undefined` holes, the waiting attempts); the stored text
/// lives in the [`Store`] handed to every call.
#[derive(Default)]
pub struct OrderQueue {
    me: String,
    parsed: Option<(String, Vec<Obj>)>,
    waiting: Option<Vec<Obj>>,
    waiting_base: String,
    to_travel: BTreeSet<String>,
    save_at: Option<Millis>,
    out: Vec<SyncOut>,
}

impl OrderQueue {
    /// `me` is `loadIdentity()?.deviceId` ("" without an identity).
    pub fn new(me: &str) -> OrderQueue {
        OrderQueue { me: me.to_string(), ..OrderQueue::default() }
    }

    pub fn me(&self) -> &str {
        &self.me
    }

    /// What this queue wants sent over the device sync since the last call.
    pub fn take_sync(&mut self) -> Vec<SyncOut> {
        std::mem::take(&mut self.out)
    }

    /// When the waiting attempts are due to be written (`None`: nothing waits).
    pub fn save_due_at(&self) -> Option<Millis> {
        self.save_at
    }

    /// The driver's clock: writes the waiting attempts once their 2 s are up.
    pub fn tick(&mut self, store: &dyn Store, now: Millis) {
        if self.save_at.is_some_and(|t| now >= t) {
            self.flush_attempts(store);
        }
    }

    fn drop_waiting(&mut self) {
        self.save_at = None;
        self.waiting = None;
        self.to_travel.clear();
    }

    /// `flushDeliveryAttempts`: write the waiting counters now (page going away).
    pub fn flush_attempts(&mut self, store: &dyn Store) {
        let Some(list) = self.waiting.clone() else { return };
        // The key gone (account wiped), or the stored text changed under the
        // waiting list (3642at, the rule `read` keeps since 3644): the store
        // wins, the waiting list is not written over it.
        match read_text(store, &keys::AREGOLAND_DELIVERY_QUEUE) {
            Some(raw) if raw == self.waiting_base => {}
            _ => {
                self.drop_waiting();
                return;
            }
        }
        self.write(store, list);
    }

    fn read(&mut self, store: &dyn Store) -> Vec<Obj> {
        let raw = read_text(store, &keys::AREGOLAND_DELIVERY_QUEUE).unwrap_or_default();
        if self.waiting.is_some() && raw != self.waiting_base {
            self.drop_waiting();
        }
        if let Some(w) = &self.waiting {
            return w.clone();
        }
        if let Some((r, list)) = &self.parsed {
            if *r == raw {
                return list.clone();
            }
        }
        let list = json::parse_list(&raw, &|o| is_str_field(o, "id") && is_str_field(o, "target"));
        self.parsed = Some((raw, list.clone()));
        list
    }

    fn write(&mut self, store: &dyn Store, list: Vec<Obj>) -> bool {
        let travel = std::mem::take(&mut self.to_travel);
        self.drop_waiting();
        let raw = stringify_list(&list);
        let written = write_text(store, &keys::AREGOLAND_DELIVERY_QUEUE, &raw);
        if written {
            for o in &list {
                if get_str(o, "id").is_some_and(|id| travel.contains(id)) {
                    self.travel(o);
                }
            }
            self.parsed = Some((raw, list));
        }
        written
    }

    fn travel(&mut self, o: &Obj) {
        if order_travels(o) {
            self.out.push(SyncOut::Upsert { pot: POT_DELIVERY_ORDER, value: json::to_json(o) });
        }
    }

    /// Every order as the store holds it now (the web's `readOrders`).
    pub fn all(&mut self, store: &dyn Store) -> Vec<Obj> {
        self.read(store)
    }

    /// `loadOrders`: the orders of one target, oldest first.
    pub fn load_orders(&mut self, store: &dyn Store, target: &str) -> Vec<Obj> {
        if target.is_empty() {
            return vec![];
        }
        let mut list: Vec<Obj> = self.read(store).into_iter().filter(|o| get_str(o, "target") == Some(target)).collect();
        // Array.prototype.sort is stable; the comparator orders by queuedAt as JS strings.
        list.sort_by(|a, b| {
            let (x, y) = (get_str(a, "queuedAt"), get_str(b, "queuedAt"));
            if str_lt(x, y) {
                std::cmp::Ordering::Less
            } else if str_lt(y, x) {
                std::cmp::Ordering::Greater
            } else {
                std::cmp::Ordering::Equal
            }
        });
        list
    }

    /// `loadOrdersOf`.
    pub fn load_orders_of(&mut self, store: &dyn Store, target: &str, family: &str) -> Vec<Obj> {
        self.load_orders(store, target).into_iter().filter(|o| get_str(o, "family") == Some(family)).collect()
    }

    /// `loadOrdersOfFamily`.
    pub fn load_orders_of_family(&mut self, store: &dyn Store, family: &str) -> Vec<Obj> {
        self.read(store).into_iter().filter(|o| get_str(o, "family") == Some(family)).collect()
    }

    /// `targetsWithOrders`.
    pub fn targets_with_orders(&mut self, store: &dyn Store) -> Vec<String> {
        let mut seen = Vec::<String>::new();
        for o in self.read(store) {
            if let Some(t) = get_str(&o, "target") {
                if !t.is_empty() && !seen.iter().any(|x| x == t) {
                    seen.push(t.to_string());
                }
            }
        }
        seen
    }

    /// `roomsWithOrdersOf`.
    pub fn rooms_with_orders_of(&mut self, store: &dyn Store, family: &str) -> Vec<String> {
        let mut rooms = Vec::new();
        for target in self.targets_with_orders(store) {
            if self.load_orders_of(store, &target, family).is_empty() {
                continue;
            }
            if let Some(r) = room_of_target(&self.me, &target) {
                rooms.push(r);
            }
        }
        rooms
    }

    /// `enqueueOrder`: idempotent per id; the deadline is stamped HERE (1831).
    /// `false` means exactly „nothing was parked".
    pub fn enqueue(
        &mut self,
        store: &dyn Store,
        family: &str,
        kind: Option<DeliveryKind>,
        target: &str,
        receipt: &str,
        order: Json,
        tried_before: u64,
        now: Millis,
    ) -> bool {
        if target.is_empty() || receipt.is_empty() {
            return false;
        }
        let id = order_id(target, receipt);
        let mut all = self.read(store);
        if all.iter().any(|o| get_str(o, "id") == Some(&id)) {
            return true;
        }
        let at = iso(now);
        let mut attempts = Vec::new();
        if tried_before > 0 && !self.me.is_empty() {
            attempts.push((self.me.clone(), n(tried_before as f64)));
        }
        let entry: Obj = vec![
            ("id".into(), Some(s(&id))),
            ("family".into(), Some(s(family))),
            ("kind".into(), Some(kind.map_or(Json::Null, |k| s(k.as_str())))),
            ("target".into(), Some(s(target))),
            ("receipt".into(), Some(s(receipt))),
            ("order".into(), Some(order)),
            ("queuedAt".into(), Some(s(&at))),
            ("updatedAt".into(), Some(s(&at))),
            ("createdBy".into(), Some(s(&self.me))),
            ("triesUntil".into(), kind.and_then(|k| tries_until_for(k, now)).map(|t| n(t as f64))),
            ("attemptsBy".into(), Some(Json::Obj(attempts))),
        ];
        all.push(entry.clone());
        if !self.write(store, all) {
            return false;
        }
        self.travel(&entry);
        true
    }

    /// `updateOrder`: change the payload of a waiting order.
    pub fn update(&mut self, store: &dyn Store, target: &str, receipt: &str, patch: &dyn Fn(&Json) -> Json, now: Millis) {
        let id = order_id(target, receipt);
        let mut all = self.read(store);
        let Some(idx) = all.iter().position(|o| get_str(o, "id") == Some(&id)) else { return };
        let mut next = all[idx].clone();
        let payload = patch(get(&next, "order").unwrap_or(&Json::Null));
        set(&mut next, "order", Some(payload));
        set(&mut next, "updatedAt", Some(s(&iso(now))));
        all[idx] = next.clone();
        if !self.write(store, all) {
            return;
        }
        self.travel(&next);
    }

    /// `noteAttempt`: one send run of THIS device; returns the account-wide total.
    /// Written a moment later ([`ATTEMPT_SAVE_DELAY_MS`]); every read sees it at once.
    pub fn note_attempt(&mut self, store: &dyn Store, target: &str, receipt: &str, now: Millis) -> u64 {
        if self.me.is_empty() {
            return 0;
        }
        let id = order_id(target, receipt);
        let mut all = self.read(store);
        let Some(idx) = all.iter().position(|o| get_str(o, "id") == Some(&id)) else { return 0 };
        let mut next = all[idx].clone();
        let mut counters = map_of(get(&next, "attemptsBy"));
        let mine = map_get(&counters, &self.me).and_then(Json::num).unwrap_or(0.0);
        map_set(&mut counters, &self.me.clone(), n(mine + 1.0));
        set(&mut next, "attemptsBy", Some(Json::Obj(counters)));
        set(&mut next, "updatedAt", Some(s(&iso(now))));
        all[idx] = next.clone();
        if self.waiting.is_none() {
            self.waiting_base = read_text(store, &keys::AREGOLAND_DELIVERY_QUEUE).unwrap_or_default();
        }
        self.waiting = Some(all);
        self.to_travel.insert(id);
        if self.save_at.is_none() {
            self.save_at = Some(now + ATTEMPT_SAVE_DELAY_MS);
        }
        attempts_of(&next)
    }

    /// `setOrderDeadlines`: without `until` only orders without a deadline get
    /// one from their row; with `until` every order of the target (or the one
    /// `receipt`) is pulled DOWN to it (`Math.min`) — a refusal, the cap.
    pub fn set_deadlines(&mut self, store: &dyn Store, target: &str, until: Option<f64>, receipt: Option<&str>, now: Millis) {
        if target.is_empty() {
            return;
        }
        let all = self.read(store);
        let mut touched = Vec::new();
        let next: Vec<Obj> = all
            .into_iter()
            .map(|o| {
                if get_str(&o, "target") != Some(target) {
                    return o;
                }
                if let Some(r) = receipt {
                    if get(&o, "receipt") != Some(&s(r)) {
                        return o;
                    }
                }
                let stored = get(&o, "triesUntil");
                let wanted = match until {
                    None => known_kind(get_str(&o, "kind"))
                        .and_then(|k| missing_tries_until(k, stored.and_then(Json::num), now))
                        .map(|t| t as f64),
                    Some(u) => Some(js_min(stored, u)),
                };
                let Some(w) = wanted else { return o };
                if same_number(stored, w) {
                    return o;
                }
                let mut changed = o;
                set(&mut changed, "triesUntil", Some(n(w)));
                set(&mut changed, "updatedAt", Some(s(&iso(now))));
                touched.push(changed.clone());
                changed
            })
            .collect();
        if touched.is_empty() || !self.write(store, next) {
            return;
        }
        for o in &touched {
            self.travel(o);
        }
    }

    /// `resendOrder`: „send again" for ONE ended order — a new deadline from
    /// its row, the counter to zero, the round up. `false`: nothing to resend.
    pub fn resend(&mut self, store: &dyn Store, target: &str, receipt: &str, now: Millis) -> bool {
        let id = order_id(target, receipt);
        let mut all = self.read(store);
        let Some(idx) = all.iter().position(|o| get_str(o, "id") == Some(&id)) else { return false };
        let before = all[idx].clone();
        let Some(kind) = known_kind(get_str(&before, "kind")) else { return false };
        let Some(t) = get_num(&before, "triesUntil") else { return false };
        if (now as f64) < t {
            return false;
        }
        let Some(until) = tries_until_for(kind, now) else { return false };
        let round = get_num(&before, "round").unwrap_or(0.0) + 1.0;
        let mut next = before;
        set(&mut next, "triesUntil", Some(n(until as f64)));
        set(&mut next, "attemptsBy", Some(Json::Obj(vec![])));
        set(&mut next, "round", Some(n(round)));
        set(&mut next, "updatedAt", Some(s(&iso(now))));
        all[idx] = next.clone();
        if !self.write(store, all) {
            return false;
        }
        self.travel(&next);
        true
    }

    /// `removeOrders`: what was REALLY removed; the removal travels as a deletion note.
    pub fn remove(&mut self, store: &dyn Store, target: &str, receipts: &[String]) -> Vec<Obj> {
        let ids: BTreeSet<String> = receipts.iter().map(|r| order_id(target, r)).collect();
        let all = self.read(store);
        let hit = |o: &Obj| get_str(o, "id").is_some_and(|id| ids.contains(id));
        let removed: Vec<Obj> = all.iter().filter(|o| hit(o)).cloned().collect();
        if removed.is_empty() {
            return vec![];
        }
        if !self.write(store, all.into_iter().filter(|o| !hit(o)).collect()) {
            return vec![];
        }
        for o in &removed {
            if order_travels(o) {
                self.out.push(SyncOut::Remove { pot: POT_DELIVERY_ORDER, id: get_str(o, "id").unwrap_or("").to_string() });
            }
        }
        removed
    }

    /// `adoptIdentityOrders` (3301 H5): a profile's put-away orders become that
    /// identity's, each target `<peer>@<identity>`. Kept here, never a pot.
    pub fn adopt_identity_orders(&mut self, store: &dyn Store, orders: &[Json], identity: &str) -> bool {
        if identity.is_empty() {
            return false;
        }
        let mut all = self.read(store);
        for o in orders {
            let (Some(Json::Str(t)), Some(Json::Str(r))) = (o.field("target"), o.field("receipt")) else { continue };
            let target = if target_sender(t).is_some() { t.clone() } else { format!("{t}{IDENTITY_TARGET_MARK}{identity}") };
            let id = order_id(&target, r);
            if all.iter().any(|x| get_str(x, "id") == Some(&id)) {
                continue;
            }
            let mut entry = json::obj_of(o).unwrap_or_default();
            set(&mut entry, "id", Some(s(&id)));
            set(&mut entry, "target", Some(s(&target)));
            all.push(entry);
        }
        self.write(store, all)
    }

    // ── rule 2: the brake ───────────────────────────────────────────────────

    fn brake_notes(store: &dyn Store) -> Map {
        match read_text(store, &keys::AREGOLAND_DELIVERY_BRAKE).as_deref().map(json::js::parse) {
            None => Vec::new(),
            Some(Some(Json::Obj(m))) => m,
            Some(_) => Vec::new(),
        }
    }

    /// `takeBrakeTurn`: may THIS device start on this order now? WRITES: the
    /// first sight of a foreign count notes it and sits this round out; after
    /// that the brake opens [`BRAKE_MS`] later by MY clock.
    pub fn take_brake_turn(&mut self, store: &dyn Store, order: &Obj, now: Millis) -> bool {
        let foreign: f64 = map_of(get(order, "attemptsBy"))
            .iter()
            .filter(|(dev, _)| *dev != self.me)
            .map(|(_, v)| v.num().filter(|x| *x != 0.0 && !x.is_nan()).unwrap_or(0.0))
            .sum();
        if foreign == 0.0 {
            return true;
        }
        let id = get_str(order, "id").unwrap_or("").to_string();
        let notes = Self::brake_notes(store);
        let seen = map_get(&notes, &id);
        let same = seen.and_then(|v| v.field("seen")).and_then(Json::num) == Some(foreign);
        if !same {
            self.write_brake_note(store, &id, foreign, now);
            return false;
        }
        match seen.and_then(|v| v.field("at")).and_then(Json::num) {
            Some(at) => now as f64 - at >= BRAKE_MS as f64,
            None => false,
        }
    }

    fn write_brake_note(&mut self, store: &dyn Store, id: &str, seen: f64, now: Millis) {
        let mut alive: BTreeSet<String> = self.read(store).iter().filter_map(|o| get_str(o, "id").map(str::to_string)).collect();
        alive.insert(id.to_string());
        let mut next: Map = Self::brake_notes(store).into_iter().filter(|(k, _)| alive.contains(k)).collect();
        map_set(&mut next, id, Json::Obj(vec![("seen".into(), n(seen)), ("at".into(), n(now as f64))]));
        write_text(store, &keys::AREGOLAND_DELIVERY_BRAKE, &json::js::stringify(&Json::Obj(next)));
    }

    // ── rule 3: recognition before delivery ─────────────────────────────────

    fn intros_raw(store: &dyn Store) -> Vec<Obj> {
        json::parse_list(&read_text(store, &keys::AREGOLAND_DELIVERY_INTRO).unwrap_or_default(), &|i| is_str_field(i, "id"))
    }

    /// The introduction notes as they stand.
    pub fn intros(store: &dyn Store) -> Vec<Intro> {
        Self::intros_raw(store)
            .iter()
            .map(|i| Intro { id: get_str(i, "id").unwrap_or("").to_string(), attested: get(i, "attested") == Some(&Json::Bool(true)) })
            .collect()
    }

    fn write_intros(store: &dyn Store, list: &[Obj]) -> bool {
        write_text(store, &keys::AREGOLAND_DELIVERY_INTRO, &stringify_list(list))
    }

    /// `noteIntroduced`: only upwards — an attested note stays attested.
    pub fn note_introduced(&mut self, store: &dyn Store, target: &str, attested: bool, now: Millis) {
        if target.is_empty() {
            return;
        }
        let mut all = Self::intros_raw(store);
        let idx = all.iter().position(|i| get_str(i, "id") == Some(target));
        if let Some(i) = idx {
            if truthy(get(&all[i], "attested")) || !attested {
                return;
            }
        }
        let entry: Obj =
            vec![("id".into(), Some(s(target))), ("attested".into(), Some(Json::Bool(attested))), ("updatedAt".into(), Some(s(&iso(now))))];
        match idx {
            Some(i) => all[i] = entry.clone(),
            None => all.push(entry.clone()),
        }
        if !Self::write_intros(store, &all) {
            return;
        }
        self.out.push(SyncOut::Upsert { pot: POT_DELIVERY_INTRO, value: json::to_json(&entry) });
    }

    /// `forgetTarget`: the note goes, and the orders the caller does not keep.
    pub fn forget_target(&mut self, store: &dyn Store, target: &str, keep: &dyn Fn(&Obj) -> bool) {
        if target.is_empty() {
            return;
        }
        let all = Self::intros_raw(store);
        let rest: Vec<Obj> = all.iter().filter(|i| get_str(i, "id") != Some(target)).cloned().collect();
        if rest.len() != all.len() && Self::write_intros(store, &rest) {
            self.out.push(SyncOut::Remove { pot: POT_DELIVERY_INTRO, id: target.to_string() });
        }
        let gone: Vec<String> =
            self.load_orders(store, target).iter().filter(|o| !keep(o)).filter_map(|o| get_str(o, "receipt").map(str::to_string)).collect();
        self.remove(store, target, &gone);
    }

    /// `pruneIntros`: every note whose target is no longer connected (the notes only).
    pub fn prune_intros(&mut self, store: &dyn Store, still_connected: &dyn Fn(&str) -> bool) -> usize {
        let all = Self::intros_raw(store);
        let stays: Vec<Obj> = all.iter().filter(|i| still_connected(get_str(i, "id").unwrap_or(""))).cloned().collect();
        if stays.len() == all.len() {
            return 0;
        }
        let gone: Vec<String> =
            all.iter().filter_map(|i| get_str(i, "id")).filter(|id| !still_connected(id)).map(str::to_string).collect();
        if !Self::write_intros(store, &stays) {
            return 0;
        }
        for id in &gone {
            self.out.push(SyncOut::Remove { pot: POT_DELIVERY_INTRO, id: id.clone() });
        }
        gone.len()
    }

    /// `mayIDeliver`: may THIS device deliver this order — can the recipient
    /// place it? Its creator may; a sister only for a row that travels, not
    /// held back by [`KINDS_NOT_TRAVELLING_YET`], towards a target one of my
    /// devices introduced us to WITH proof. An identity's order only where that
    /// identity's key lies.
    pub fn may_i_deliver(&self, store: &dyn Store, order: &Obj, target_acknowledges: bool, ids: &dyn OwnIdentities) -> bool {
        let Some(target) = get_str(order, "target").filter(|t| !t.is_empty()) else { return false };
        if let Some(sender) = target_sender(target) {
            return ids.has_device(sender) && sender != self.me;
        }
        if truthy(get(order, "createdBy")) && get_str(order, "createdBy") == Some(self.me.as_str()) {
            return true;
        }
        let Some(kind) = travelling_kind(get_str(order, "kind"), target_acknowledges) else { return false };
        if KINDS_NOT_TRAVELLING_YET.contains(&kind) {
            return false;
        }
        Self::intros(store).iter().any(|i| i.id == target && i.attested)
    }

    // ── the pots, receiving side ────────────────────────────────────────────

    /// `deliveryOrderPot.readState`: the orders that travel.
    pub fn pot_state(&mut self, store: &dyn Store) -> Vec<Json> {
        self.read(store).iter().filter(|o| order_travels(o)).map(json::to_json).collect()
    }

    /// `deliveryOrderPot.applyUpsert`: a deletion note on an order is FINAL;
    /// counters merge with `max`, the deadline by round, the rest
    /// last-write-wins over `updatedAt`.
    pub fn apply_upsert(&mut self, store: &dyn Store, incoming: &Json, tombstoned: &dyn Fn(&str) -> bool) -> bool {
        let Some(inc) = json::obj_of(incoming) else { return false };
        if !truthy(get(&inc, "id")) || !truthy(get(&inc, "target")) || !truthy(get(&inc, "receipt")) || !truthy(get(&inc, "family")) {
            return false;
        }
        if get_str(&inc, "target").is_some_and(|t| target_sender(t).is_some()) {
            return false;
        }
        let id = match get(&inc, "id") {
            Some(Json::Str(s)) => s.clone(),
            Some(other) => json::js::stringify(other),
            None => return false,
        };
        if tombstoned(&id) {
            return false;
        }
        let mut all = self.read(store);
        let Some(idx) = all.iter().position(|o| get(o, "id") == get(&inc, "id")) else {
            let mut entry = inc.clone();
            if matches!(get(&entry, "attemptsBy"), None | Some(Json::Null)) {
                set(&mut entry, "attemptsBy", Some(Json::Obj(vec![])));
            }
            all.push(without_old_fields(entry));
            return self.write(store, all);
        };
        let mine = all[idx].clone();
        let newer = later(get_str(&inc, "updatedAt"), get_str(&mine, "updatedAt"));
        let mut merged = if newer { inc.clone() } else { mine.clone() };
        for (k, v) in merge_round(&mine, &inc) {
            set(&mut merged, &k, v);
        }
        all[idx] = without_old_fields(merged);
        self.write(store, all)
    }

    /// `deliveryOrderPot.applyRemove`.
    pub fn apply_remove(&mut self, store: &dyn Store, id: &str) -> bool {
        let all = self.read(store);
        let next: Vec<Obj> = all.iter().filter(|o| get_str(o, "id") != Some(id)).cloned().collect();
        if next.len() == all.len() {
            return false;
        }
        self.write(store, next)
    }

    /// `deliveryIntroPot.applyUpsert`: only upwards.
    pub fn apply_intro_upsert(&mut self, store: &dyn Store, incoming: &Json) -> bool {
        let Some(inc) = json::obj_of(incoming) else { return false };
        if !truthy(get(&inc, "id")) {
            return false;
        }
        let mut all = Self::intros_raw(store);
        if let Some(i) = all.iter().position(|x| get(x, "id") == get(&inc, "id")) {
            if truthy(get(&all[i], "attested")) || get(&inc, "attested") != Some(&Json::Bool(true)) {
                return false;
            }
            let mut up = inc;
            set(&mut up, "attested", Some(Json::Bool(true)));
            all[i] = up;
            return Self::write_intros(store, &all);
        }
        all.push(inc);
        Self::write_intros(store, &all)
    }

    /// `deliveryIntroPot.applyRemove`.
    pub fn apply_intro_remove(&mut self, store: &dyn Store, id: &str) -> bool {
        let all = Self::intros_raw(store);
        let next: Vec<Obj> = all.iter().filter(|i| get_str(i, "id") != Some(id)).cloned().collect();
        if next.len() == all.len() {
            return false;
        }
        Self::write_intros(store, &next)
    }
}

/// `has` re-exported for the callers that read holes.
pub fn has_member(o: &Obj, key: &str) -> bool {
    has(o, key)
}

// ── roster intro receipts (the three bolts, 1817u/w/aa) ───────────────────────

/// `ROSTER_ACK`.
pub const ROSTER_ACK: &str = "roster-intro|";

/// A minted, not yet opened introduction (`RosterIntro`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RosterIntro {
    pub target: String,
    pub claim: String,
    pub attested: String,
}

/// The open introductions — runtime only, never stored (`offeneVorstellungen`).
#[derive(Default)]
pub struct RosterIntros {
    open: Vec<(String, String, bool)>,
}

impl RosterIntros {
    /// `mintRosterIntro`: two ids from the system randomness.
    pub fn mint(target: &str) -> RosterIntro {
        let nonce = || crate::crypto::random::<16>().map(hex).unwrap_or_default();
        Self::mint_with(target, &nonce(), &nonce())
    }

    /// [`Self::mint`] with given nonces (tests); an empty nonce mints an id that never opens.
    pub fn mint_with(target: &str, claim_nonce: &str, attested_nonce: &str) -> RosterIntro {
        RosterIntro { target: target.to_string(), claim: format!("{ROSTER_ACK}{claim_nonce}"), attested: format!("{ROSTER_ACK}{attested_nonce}") }
    }

    /// `open()`: only after the send was seen to succeed.
    pub fn open(&mut self, intro: &RosterIntro) {
        if intro.target.is_empty() || intro.claim == ROSTER_ACK || intro.attested == ROSTER_ACK {
            return;
        }
        for (id, attested) in [(&intro.claim, false), (&intro.attested, true)] {
            self.open.retain(|(k, _, _)| k != id);
            self.open.push((id.clone(), intro.target.clone(), attested));
        }
    }

    /// `readRosterAckId`: bolt 1 minted and opened by us, bolt 2 about the peer
    /// of THIS line only, bolt 3 once (with its sister id).
    pub fn read_ack(&mut self, peer: &str, id: &str) -> Option<Intro> {
        if peer.is_empty() || !id.starts_with(ROSTER_ACK) {
            return None;
        }
        let (_, target, attested) = self.open.iter().find(|(k, _, _)| k == id)?.clone();
        if target != peer {
            return None;
        }
        self.open.retain(|(_, t, _)| *t != target);
        Some(Intro { id: target, attested })
    }
}

fn hex(b: [u8; 16]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}
