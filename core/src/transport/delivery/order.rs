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

// 4347: `KINDS_NOT_TRAVELLING_YET` is gone — the sister-device delivery of
// its ten kinds is measured (`tests/delivery-queue.smoke.mjs`, part 18), so
// whether an order travels is its row's answer alone (`travelling_kind`).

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
    // 4348/4350: every order of the circle and the house families is a circle's.
    if matches!(get_str(order, "family"), Some("circle" | "house")) {
        return true;
    }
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

/// JavaScript's `t < v` for a number against a stored member.
fn js_lt(t: f64, v: &Json) -> bool {
    let x = match v {
        Json::Num(x) => *x,
        Json::Null => 0.0,
        Json::Bool(b) => f64::from(u8::from(*b)),
        Json::Str(s) => {
            let s = s.trim();
            if s.is_empty() { 0.0 } else { s.parse().unwrap_or(f64::NAN) }
        }
        _ => f64::NAN,
    };
    t < x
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
#[derive(Debug, Default)]
pub struct OrderQueue {
    me: String,
    parsed: Option<(String, Vec<Obj>)>,
    waiting: Option<Vec<Obj>>,
    /// The stored text the waiting list was read from (`None`: no key then).
    waiting_base: Option<String>,
    /// The device the waiting list was written for (4454q: an empty store under
    /// another device is not this list's store).
    waiting_me: String,
    to_travel: BTreeSet<String>,
    save_at: Option<Millis>,
    /// 5522: the store's stamp of the queue's text when [`Self::read_view`]
    /// last saw it match this state (`parsed`, or `waiting_base` while a list
    /// waits). An equal stamp skips the copy of the stored text; dropping the
    /// waiting list clears it (a refused write leaves the stamp as it was).
    fresh_at: Option<u64>,
    out: Vec<SyncOut>,
    /// `holdDeliveryWrites` (4301): bursts of counters and clearings wait with the attempts.
    holding: bool,
    /// 4348: queue times never repeat on this device.
    last_queued_ms: Millis,
    /// 4332d: packets sealed before their order was parked, `<target>|<id>` → (packet, when).
    carries: Vec<(String, Json, Millis)>,
    /// How many writes (or held writes) happened — the web fired its change event once each.
    changes: u32,
    schedule: bool,
}

/// Where a written list ended up (`placeLocal`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Placement {
    /// In the store.
    Stored,
    /// The store refused, its shelf holds it: in reach this session, tried further.
    Shelved,
    /// Nowhere.
    Nowhere,
}

/// One entry of a queue's whole list (`QueueSlot`, 4348).
#[derive(Debug, Clone)]
pub struct QueueSlot {
    pub receipt: String,
    /// A new entry, minted just now — one read from the pot that is gone meanwhile is not brought back.
    pub fresh: bool,
    pub kind: Option<DeliveryKind>,
    pub order: Json,
    pub tries_until: Option<f64>,
    /// The account-wide runs without a receipt, as the queue counted them.
    pub attempts: f64,
}

/// One queue's whole list towards one target, for [`OrderQueue::place_many`] (5309).
#[derive(Debug, Clone)]
pub struct QueuePlace {
    pub target: String,
    pub family: String,
    pub queue: String,
    pub slots: Vec<QueueSlot>,
    pub shelf_holds: bool,
}

/// What a queue's whole list changes on its line.
struct LineDiff {
    changed: Vec<(String, Obj)>,
    added: Vec<Obj>,
    removed: Vec<Obj>,
    urgent: bool,
}

/// What one placement makes of the pot, before it is laid.
struct PlacePlan {
    list: Vec<Obj>,
    travel: Vec<Obj>,
    removed: Vec<Obj>,
    urgent: bool,
}

/// 4332d: how long a packet sealed before its order was parked waits for it.
pub const CARRY_WAIT_MS: Millis = 60_000;

impl OrderQueue {
    /// `me` is `loadIdentity()?.deviceId` ("" without an identity).
    pub fn new(me: &str) -> OrderQueue {
        OrderQueue { me: me.to_string(), ..OrderQueue::default() }
    }

    pub fn me(&self) -> &str {
        &self.me
    }

    /// The device this queue writes for (the web reads `myDeviceId()` at every call).
    pub fn set_me(&mut self, me: &str) {
        self.me = me.to_string();
    }

    /// A write (or a held write) happened since the last call: announce the change.
    pub fn take_changed(&mut self) -> bool {
        self.take_changes() > 0
    }

    /// How many change events the writes since the last call fired on the web.
    pub fn take_changes(&mut self) -> u32 {
        std::mem::take(&mut self.changes)
    }

    /// A held write was arranged since the last call: the platform arranges a flush.
    pub fn take_schedule(&mut self) -> bool {
        std::mem::take(&mut self.schedule)
    }

    /// `holdDeliveryWrites` (4301): from now on bursts of counters and clearings wait.
    pub fn hold_writes(&mut self) {
        self.holding = true;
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
        self.fresh_at = None;
        self.save_at = None;
        self.waiting = None;
        self.to_travel.clear();
    }

    /// `flushDeliveryAttempts`: write the waiting counters now (page going away).
    pub fn flush_attempts(&mut self, store: &dyn Store) {
        let Some(list) = self.waiting.clone() else { return };
        // The stored text changed under the waiting list (3642at, the rule
        // `read` keeps since 3644), or the store is empty and this is another
        // device now (an account change): the store wins.
        let stored = read_text(store, &keys::AREGOLAND_DELIVERY_QUEUE);
        if stored != self.waiting_base || (stored.is_none() && self.me != self.waiting_me) {
            self.drop_waiting();
            return;
        }
        self.write(store, list);
    }

    fn read(&mut self, store: &dyn Store) -> Vec<Obj> {
        self.read_view(store).to_vec()
    }

    /// [`Self::read`] without the copy (5309): the read-only queries look at
    /// the list where it lies instead of cloning every order on every call.
    ///
    /// 5522: an unchanged stamp skips the read (as the deletion notes, 4226).
    /// Each read copied the whole stored text out of the store: on the kind2
    /// PC 1,214 times (587 M characters of a ~480 k queue) in one minute, and
    /// the page stood still for 7.5 s.
    fn read_view(&mut self, store: &dyn Store) -> &[Obj] {
        let stamp = store.stamp(&keys::AREGOLAND_DELIVERY_QUEUE);
        if stamp.is_some() && stamp == self.fresh_at {
            return match &self.waiting {
                Some(list) => list.as_slice(),
                None => self.parsed.as_ref().map_or(&[], |(_, list)| list.as_slice()),
            };
        }
        let stored = read_text(store, &keys::AREGOLAND_DELIVERY_QUEUE);
        if self.waiting.is_some() && stored != self.waiting_base {
            self.drop_waiting();
        }
        if self.waiting.is_some() {
            self.fresh_at = stamp;
            return self.waiting.as_deref().unwrap_or(&[]);
        }
        let raw = stored.unwrap_or_default();
        if !matches!(&self.parsed, Some((r, _)) if *r == raw) {
            let list = json::parse_list(&raw, &|o| is_str_field(o, "id") && is_str_field(o, "target"));
            self.parsed = Some((raw, list));
        }
        self.fresh_at = stamp;
        self.parsed.as_ref().map_or(&[], |(_, list)| list.as_slice())
    }

    /// `writeOrders`: `true` only when the store holds it.
    fn write(&mut self, store: &dyn Store, list: Vec<Obj>) -> bool {
        self.place(store, list) == Placement::Stored
    }

    /// `placeOrders`: write now; the waiting counters go with it.
    fn place(&mut self, store: &dyn Store, list: Vec<Obj>) -> Placement {
        let travel = std::mem::take(&mut self.to_travel);
        self.drop_waiting();
        let raw = stringify_list(&list);
        let placement = if write_text(store, &keys::AREGOLAND_DELIVERY_QUEUE, &raw) {
            Placement::Stored
        } else if read_text(store, &keys::AREGOLAND_DELIVERY_QUEUE).as_deref() == Some(raw.as_str()) {
            // Refused, but the store door's shelf holds it (readLocal answers it).
            Placement::Shelved
        } else {
            Placement::Nowhere
        };
        self.changes += 1;
        if placement == Placement::Stored {
            for o in &list {
                if get_str(o, "id").is_some_and(|id| travel.contains(id)) {
                    self.travel(o);
                }
            }
            self.parsed = Some((raw, list));
        }
        placement
    }

    /// `writeOrdersLater` (3672): the list waits; every read answers it.
    fn write_later(&mut self, store: &dyn Store, list: Vec<Obj>, travel: impl IntoIterator<Item = String>, now: Option<Millis>) -> bool {
        if self.waiting.is_none() {
            self.waiting_base = read_text(store, &keys::AREGOLAND_DELIVERY_QUEUE);
            self.waiting_me = self.me.clone();
        }
        self.waiting = Some(list);
        self.held_written(travel, now)
    }

    /// 5700: the waiting list itself, to change in place while writes are
    /// held — what [`Self::write_later`] would hold after a copy, without the
    /// copy. The device sync's catch-up after a reload applies the pot one
    /// order at a time; with ~1,300 orders on the kind2 PC each of them copied
    /// the whole list (and the page stood still for 9 s). Only the first held
    /// change copies the list; [`Self::held_written`] must follow the change.
    fn held_list(&mut self, store: &dyn Store) -> &mut Vec<Obj> {
        self.read_view(store); // a waiting list whose base changed under it goes
        if self.waiting.is_none() {
            let list = self.parsed.as_ref().map_or_else(Vec::new, |(_, list)| list.clone());
            self.waiting_base = read_text(store, &keys::AREGOLAND_DELIVERY_QUEUE);
            self.waiting_me = self.me.clone();
            self.waiting = Some(list);
        }
        self.waiting.get_or_insert_with(Vec::new)
    }

    /// The rest of a held write: what travels, the change event, the flush.
    fn held_written(&mut self, travel: impl IntoIterator<Item = String>, now: Option<Millis>) -> bool {
        self.to_travel.extend(travel);
        self.changes += 1;
        if self.save_at.is_none() {
            self.schedule = true;
            self.save_at = Some(now.unwrap_or(0) + ATTEMPT_SAVE_DELAY_MS);
        }
        true
    }

    /// `writeOrdersBurst` (4301): held → waits with the attempts; else now, and the touched travel.
    fn write_burst(&mut self, store: &dyn Store, list: Vec<Obj>, travel: &[Obj], now: Option<Millis>) -> bool {
        if self.holding {
            let ids: Vec<String> = travel.iter().filter_map(|o| get_str(o, "id").map(str::to_string)).collect();
            return self.write_later(store, list, ids, now);
        }
        if !self.write(store, list) {
            return false;
        }
        for o in travel {
            self.travel(o);
        }
        true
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
        Self::orders_of_target(self.read_view(store), target)
    }

    /// The orders of one target in `all`, oldest first (`loadOrders` on a list read once).
    fn orders_of_target(all: &[Obj], target: &str) -> Vec<Obj> {
        let mut list: Vec<Obj> = all.iter().filter(|o| get_str(o, "target") == Some(target)).cloned().collect();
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
        self.read_view(store).iter().filter(|o| get_str(o, "family") == Some(family)).cloned().collect()
    }

    /// `targetsWithOrders`.
    pub fn targets_with_orders(&mut self, store: &dyn Store) -> Vec<String> {
        let mut seen = Vec::<String>::new();
        for o in self.read_view(store) {
            if let Some(t) = get_str(o, "target") {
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
        let mut entry = entry;
        if let Some(carry) = self.take_waiting_carry(target, receipt, get(&entry, "order"), now) {
            if truthy(Some(&carry)) {
                entry.push(("carry".into(), Some(carry)));
            }
        }
        all.push(entry.clone());
        if !self.write(store, all) {
            return false;
        }
        self.travel(&entry);
        true
    }

    // ── 4332d: the packet carried with an order ─────────────────────────────

    /// `orderAnswersTo`: its receipt, or the `ackId` of its order, is one of `ids`.
    fn answers_to(o: &Obj, ids: &[String]) -> bool {
        let ack = get(o, "order").and_then(|p| p.field("ackId")).and_then(Json::str);
        get_str(o, "receipt").is_some_and(|r| ids.iter().any(|i| i == r)) || ack.is_some_and(|a| ids.iter().any(|i| i == a))
    }

    /// `attachCarry`: the sealed packet rides with the parked order it answers to;
    /// an order that carries one keeps it; not parked yet → it waits [`CARRY_WAIT_MS`].
    /// `true` when it hangs on an order now.
    pub fn attach_carry(&mut self, store: &dyn Store, target: &str, ids: &[String], carry: Json, now: Millis) -> bool {
        if target.is_empty() || ids.is_empty() {
            return false;
        }
        let mut all = self.read(store);
        let Some(idx) = all.iter().position(|o| get_str(o, "target") == Some(target) && Self::answers_to(o, ids)) else {
            self.carries.retain(|(_, _, at)| now - at <= CARRY_WAIT_MS);
            for id in ids {
                let key = format!("{target}|{id}");
                match self.carries.iter_mut().find(|(k, _, _)| *k == key) {
                    Some(slot) => *slot = (key, carry.clone(), now),
                    None => self.carries.push((key, carry.clone(), now)),
                }
            }
            return false;
        };
        if truthy(get(&all[idx], "carry")) {
            return true;
        }
        let mut next = all[idx].clone();
        set(&mut next, "carry", Some(carry));
        set(&mut next, "updatedAt", Some(s(&iso(now))));
        all[idx] = next.clone();
        if !self.write(store, all) {
            return false;
        }
        self.travel(&next);
        true
    }

    /// `takeWaitingCarry`: the packet waiting for this receipt (or its order's `ackId`).
    fn take_waiting_carry(&mut self, target: &str, receipt: &str, order: Option<&Json>, now: Millis) -> Option<Json> {
        let ack = order.and_then(|p| p.field("ackId")).and_then(Json::str).map(str::to_string);
        let mut ids = vec![receipt.to_string()];
        ids.extend(ack);
        for id in ids {
            let key = format!("{target}|{id}");
            let Some(pos) = self.carries.iter().position(|(k, _, _)| *k == key) else { continue };
            let (_, carry, at) = self.carries.remove(pos);
            if now - at <= CARRY_WAIT_MS {
                return Some(carry);
            }
        }
        None
    }

    // ── 4348: a queue's whole list ──────────────────────────────────────────

    fn queue_of(o: &Obj) -> Option<&Json> {
        get(o, "order").and_then(|p| p.field("queue"))
    }

    /// `loadQueueOrders`: one queue's orders of a family towards one target, oldest first.
    pub fn load_queue_orders(&mut self, store: &dyn Store, target: &str, family: &str, queue: &str) -> Vec<Obj> {
        self.load_orders_of(store, target, family).into_iter().filter(|o| Self::queue_of(o).and_then(Json::str) == Some(queue)).collect()
    }

    /// 5309: [`Self::load_queue_orders`] for many targets, the pot read ONCE.
    pub fn load_queue_orders_many(&mut self, store: &dyn Store, targets: &[String], family: &str, queue: &str) -> Vec<Vec<Obj>> {
        let all = self.read_view(store);
        targets
            .iter()
            .map(|t| {
                if t.is_empty() {
                    return vec![];
                }
                Self::orders_of_target(all, t)
                    .into_iter()
                    .filter(|o| get_str(o, "family") == Some(family) && Self::queue_of(o).and_then(Json::str) == Some(queue))
                    .collect()
            })
            .collect()
    }

    /// `targetsWithQueue`: every target with an order of this queue.
    pub fn targets_with_queue(&mut self, store: &dyn Store, family: &str, queue: &str) -> Vec<String> {
        let mut seen: Vec<String> = Vec::new();
        for o in self.read_view(store) {
            if get_str(o, "family") != Some(family) || Self::queue_of(o).and_then(Json::str) != Some(queue) {
                continue;
            }
            let t = get_str(&o, "target").unwrap_or("").to_string();
            if !t.is_empty() && !seen.contains(&t) {
                seen.push(t);
            }
        }
        seen
    }

    /// `nextQueuedAt`: never the same queue time twice.
    fn next_queued_at(&mut self, now: Millis) -> String {
        self.last_queued_ms = now.max(self.last_queued_ms + 1);
        iso(self.last_queued_ms)
    }

    /// `placeQueueOrders` (4348): lay one queue's whole list towards one target
    /// into the pot — a slot not in it goes (its deletion note clears it
    /// everywhere), a fresh one is queued, a known one takes its changes: a
    /// lowered deadline stays (`min`), a raised or removed one is a new round
    /// with the counter at zero, a counter the queue raised goes into THIS
    /// device's slot, a changed order drops its carried packet. `shelf_holds`:
    /// a write the store refused but its shelf holds counts as held (else the
    /// old list goes back and nothing was placed). `false`: nothing stored.
    pub fn place_queue_orders(&mut self, store: &dyn Store, target: &str, family: &str, queue: &str, slots: &[QueueSlot], shelf_holds: bool, now: Millis) -> bool {
        if target.is_empty() {
            return false;
        }
        let all = self.read(store);
        let Some(plan) = self.plan_queue_orders(&all, target, family, queue, slots, now) else { return true };
        self.lay_plan(store, all, plan, shelf_holds, now)
    }

    /// What [`Self::place_queue_orders`] makes of `all` — `None`: nothing changes.
    fn plan_queue_orders(&mut self, all: &[Obj], target: &str, family: &str, queue: &str, slots: &[QueueSlot], now: Millis) -> Option<PlacePlan> {
        let mine: Vec<&Obj> = all.iter().filter(|o| Self::is_line(o, target, family, queue)).collect();
        let diff = self.diff_queue_orders(&mine, target, family, slots, now)?;
        Some(Self::assemble(all, vec![diff]))
    }

    /// Does this order lie on that queue's line?
    fn is_line(o: &Obj, target: &str, family: &str, queue: &str) -> bool {
        get_str(o, "target") == Some(target) && get_str(o, "family") == Some(family) && Self::queue_of(o).and_then(Json::str) == Some(queue)
    }

    /// What a queue's whole list changes on its line (`mine`: the line's orders in the pot's order) — `None`: nothing.
    fn diff_queue_orders(&mut self, mine: &[&Obj], target: &str, family: &str, slots: &[QueueSlot], now: Millis) -> Option<LineDiff> {
        let me = self.me.clone();
        // `new Map(… [receipt, o])`: the first place, the last value.
        let mut was: Vec<(Json, Obj)> = Vec::new();
        let mut by_receipt: std::collections::HashMap<String, usize> = std::collections::HashMap::new();
        for &o in mine {
            let r = get(o, "receipt").cloned().unwrap_or(Json::Null);
            let k = json::js::stringify(&r);
            match by_receipt.get(&k) {
                Some(&i) => was[i].1 = o.clone(),
                None => {
                    by_receipt.insert(k, was.len());
                    was.push((r, o.clone()));
                }
            }
        }
        let mut kept: BTreeSet<String> = BTreeSet::new();
        let mut changed: Vec<(String, Obj)> = Vec::new();
        let mut added: Vec<Obj> = Vec::new();
        let mut urgent = false;
        for slot in slots {
            if slot.receipt.is_empty() || kept.contains(&order_id(target, &slot.receipt)) {
                continue;
            }
            let before = by_receipt.get(&json::js::stringify(&s(&slot.receipt))).map(|&i| was[i].1.clone());
            let Some(before) = before else {
                if !slot.fresh {
                    continue;
                }
                let at = self.next_queued_at(now);
                let id = order_id(target, &slot.receipt);
                let mut entry: Obj = vec![
                    ("id".into(), Some(s(&id))),
                    ("family".into(), Some(s(family))),
                    ("kind".into(), Some(slot.kind.map_or(Json::Null, |k| s(k.as_str())))),
                    ("target".into(), Some(s(target))),
                    ("receipt".into(), Some(s(&slot.receipt))),
                    ("order".into(), Some(slot.order.clone())),
                    ("queuedAt".into(), Some(s(&at))),
                    ("updatedAt".into(), Some(s(&at))),
                    ("createdBy".into(), Some(s(&me))),
                ];
                if let Some(t) = slot.tries_until {
                    entry.push(("triesUntil".into(), Some(n(t))));
                }
                let counters = if slot.attempts > 0.0 && !me.is_empty() { vec![(me.clone(), n(slot.attempts))] } else { vec![] };
                entry.push(("attemptsBy".into(), Some(Json::Obj(counters))));
                kept.insert(id);
                added.push(entry);
                urgent = true;
                continue;
            };
            let bid = get_str(&before, "id").unwrap_or("").to_string();
            kept.insert(bid.clone());
            let mut next = before.clone();
            let mut moved = false;
            let stored_until = get(&before, "triesUntil");
            let same_until = match (slot.tries_until, stored_until) {
                (None, None) => true,
                (Some(t), Some(Json::Num(x))) => t == *x,
                _ => false,
            };
            if !same_until {
                let before_until = match stored_until {
                    None => None,
                    Some(v) => Some(v.clone()),
                };
                // `s.triesUntil < before.triesUntil` — JavaScript's `<` on what is stored.
                let lowered = slot.tries_until.is_some_and(|t| match &before_until {
                    None => true,
                    Some(v) => js_lt(t, v),
                });
                json::remove(&mut next, "triesUntil");
                if lowered {
                    next.push(("triesUntil".into(), Some(n(slot.tries_until.unwrap_or(f64::NAN)))));
                } else {
                    if let Some(t) = slot.tries_until {
                        next.push(("triesUntil".into(), Some(n(t))));
                    }
                    set(&mut next, "attemptsBy", Some(Json::Obj(vec![])));
                    let round = match get(&before, "round") {
                        None | Some(Json::Null) => 0.0,
                        Some(v) => v.num().unwrap_or(f64::NAN),
                    };
                    set(&mut next, "round", Some(n(round + 1.0)));
                }
                moved = true;
                urgent = true;
            }
            let have = attempts_of(&next) as f64;
            if slot.attempts > have && !me.is_empty() {
                let mut counters = map_of(get(&next, "attemptsBy"));
                let mine = map_get(&counters, &me).and_then(Json::num).unwrap_or(0.0);
                map_set(&mut counters, &me, n(mine + (slot.attempts - have)));
                set(&mut next, "attemptsBy", Some(Json::Obj(counters)));
                moved = true;
            }
            let before_order = get(&before, "order").map(json::js::stringify);
            if Some(json::js::stringify(&slot.order)) != before_order {
                json::remove(&mut next, "carry");
                set(&mut next, "order", Some(slot.order.clone()));
                moved = true;
                urgent = true;
            }
            if moved {
                set(&mut next, "updatedAt", Some(s(&iso(now))));
                changed.push((bid, next));
            }
        }
        let removed: Vec<Obj> = was.iter().map(|(_, o)| o.clone()).filter(|o| !get_str(o, "id").is_some_and(|id| kept.contains(id))).collect();
        if added.is_empty() && changed.is_empty() && removed.is_empty() {
            return None;
        }
        Some(LineDiff { changed, added, removed, urgent })
    }

    /// The pot after the lines' changes, as laid one after the other: a removed
    /// order goes, a changed one takes its place, the new ones go to the end in
    /// the lines' order. The lines are distinct, so none touches another's orders.
    fn assemble(all: &[Obj], diffs: Vec<LineDiff>) -> PlacePlan {
        let gone: BTreeSet<String> = diffs.iter().flat_map(|d| d.removed.iter().filter_map(|o| get_str(o, "id").map(str::to_string))).collect();
        let changed_by_id: std::collections::HashMap<&str, &Obj> = diffs.iter().flat_map(|d| d.changed.iter().map(|(k, c)| (k.as_str(), c))).collect();
        let mut list: Vec<Obj> = all
            .iter()
            .filter(|o| !get_str(o, "id").is_some_and(|id| gone.contains(id)))
            .map(|o| {
                let id = get_str(o, "id").unwrap_or("");
                changed_by_id.get(id).map_or_else(|| o.clone(), |c| (*c).clone())
            })
            .collect();
        let (mut travel, mut removed, mut urgent) = (Vec::new(), Vec::new(), false);
        for d in diffs {
            list.extend(d.added.iter().cloned());
            travel.extend(d.changed.into_iter().map(|(_, c)| c).chain(d.added));
            removed.extend(d.removed);
            urgent |= d.urgent;
        }
        PlacePlan { list, travel, removed, urgent }
    }

    /// Lay a planned list: held and not urgent → it waits with the attempts;
    /// else now. `false`: nothing stored (on a shelf that does not hold, the
    /// pot as it was goes back).
    fn lay_plan(&mut self, store: &dyn Store, all: Vec<Obj>, plan: PlacePlan, shelf_holds: bool, now: Millis) -> bool {
        let PlacePlan { list, travel, removed, urgent } = plan;
        if !urgent && self.holding {
            let ids: Vec<String> = travel.iter().filter_map(|o| get_str(o, "id").map(str::to_string)).collect();
            self.write_later(store, list, ids, Some(now));
        } else {
            match self.place(store, list) {
                Placement::Nowhere => return false,
                Placement::Shelved if !shelf_holds => {
                    // 4348c: „not held" means it lies nowhere — the pot as it was goes back.
                    self.place(store, all);
                    return false;
                }
                Placement::Stored => {
                    for o in &travel {
                        self.travel(o);
                    }
                }
                Placement::Shelved => {}
            }
        }
        self.note_removed(&removed);
        true
    }

    fn note_removed(&mut self, removed: &[Obj]) {
        for o in removed.iter().filter(|o| order_travels(o)) {
            self.out.push(SyncOut::Remove { pot: POT_DELIVERY_ORDER, id: get_str(o, "id").unwrap_or("").to_string() });
        }
    }

    /// 5309: [`Self::place_queue_orders`] for many queues at once — one post
    /// into a group lays its entry on every offline member's line, and the
    /// pot is ONE stored text: one call per line rewrote it whole each time
    /// (~70 ms per MiB lying there). Here every line is planned on the list
    /// in memory and the pot is written ONCE.
    ///
    /// The answer per line is the one the calls one by one would have given:
    /// when that one write is refused (the store is full), nothing of it
    /// stays and the lines are laid one by one as before — those that still
    /// fit are stored, the rest is refused (`false`), nothing waiting is
    /// pushed out. A line named twice, or a target missing, goes one by one
    /// from the start.
    pub fn place_many(&mut self, store: &dyn Store, places: &[QueuePlace], now: Millis) -> Vec<bool> {
        let one_by_one = |q: &mut Self| places.iter().map(|p| q.place_queue_orders(store, &p.target, &p.family, &p.queue, &p.slots, p.shelf_holds, now)).collect::<Vec<bool>>();
        let line_key = |t: &str, f: &str, q: &str| format!("{t}\u{0}{f}\u{0}{q}");
        let index: std::collections::HashMap<String, usize> = places.iter().enumerate().map(|(i, p)| (line_key(&p.target, &p.family, &p.queue), i)).collect();
        if places.len() < 2 || index.len() != places.len() || places.iter().any(|p| p.target.is_empty()) {
            return one_by_one(self);
        }
        let all = self.read(store);
        // The queue times a refused write used never landed: the lines one by one take them again.
        let clock = self.last_queued_ms;
        // Each line's orders, found in one pass over the pot.
        let mut mine: Vec<Vec<&Obj>> = vec![Vec::new(); places.len()];
        for o in &all {
            let (Some(t), Some(f), Some(q)) = (get_str(o, "target"), get_str(o, "family"), Self::queue_of(o).and_then(Json::str)) else { continue };
            if let Some(&i) = index.get(&line_key(t, f, q)) {
                mine[i].push(o);
            }
        }
        let mut diffs = Vec::new();
        for (p, line) in places.iter().zip(mine) {
            if let Some(d) = self.diff_queue_orders(&line, &p.target, &p.family, &p.slots, now) {
                diffs.push(d);
            }
        }
        if diffs.is_empty() {
            return vec![true; places.len()];
        }
        let plan = Self::assemble(&all, diffs);
        let urgent = plan.urgent;
        let shelf_holds = places.iter().all(|p| p.shelf_holds);
        // A refused write must leave the waiting attempts as they were, for the lines one by one.
        let kept = (self.waiting.clone(), self.waiting_base.clone(), self.waiting_me.clone(), self.to_travel.clone(), self.save_at);
        if !urgent && self.holding {
            self.lay_plan(store, all, plan, shelf_holds, now);
            return vec![true; places.len()];
        }
        let PlacePlan { list, travel, removed, .. } = plan;
        match self.place(store, list) {
            Placement::Stored => {
                for o in &travel {
                    self.travel(o);
                }
            }
            Placement::Shelved if shelf_holds => {}
            Placement::Shelved => {
                self.place(store, all);
                self.last_queued_ms = clock;
                return one_by_one(self);
            }
            Placement::Nowhere => {
                (self.waiting, self.waiting_base, self.waiting_me, self.to_travel, self.save_at) = kept;
                self.last_queued_ms = clock;
                return one_by_one(self);
            }
        }
        self.note_removed(&removed);
        vec![true; places.len()]
    }

    /// `updateOrder`: change the payload of a waiting order.
    pub fn update(&mut self, store: &dyn Store, target: &str, receipt: &str, patch: &dyn Fn(&Json) -> Json, now: Millis) {
        let id = order_id(target, receipt);
        let mut all = self.read(store);
        let Some(idx) = all.iter().position(|o| get_str(o, "id") == Some(&id)) else { return };
        let mut next = all[idx].clone();
        let payload = patch(get(&next, "order").unwrap_or(&Json::Null));
        // 4332d: a carried packet is the OLD content — an edit takes it off the order.
        json::remove(&mut next, "carry");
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
        // 6369: the count lands in the waiting list itself (as the held
        // catch-up does since 5700), not in a copy of the whole queue. A
        // resend run counts once per sent entry: safari-mac's 678 orders were
        // copied once per count, and the boot stood still for 8.3 s.
        let Some(idx) = self.read_view(store).iter().position(|o| get_str(o, "id") == Some(&id)) else { return 0 };
        let me = self.me.clone();
        let list = self.held_list(store);
        let Some(next) = list.get_mut(idx) else { return 0 };
        let mut counters = map_of(get(next, "attemptsBy"));
        let mine = map_get(&counters, &me).and_then(Json::num).unwrap_or(0.0);
        map_set(&mut counters, &me, n(mine + 1.0));
        set(next, "attemptsBy", Some(Json::Obj(counters)));
        set(next, "updatedAt", Some(s(&iso(now))));
        let total = attempts_of(next);
        self.held_written([id], Some(now));
        total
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
        if touched.is_empty() {
            return;
        }
        self.write_burst(store, next, &touched, Some(now));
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
        let hit = |o: &Obj| get_str(o, "id").is_some_and(|id| ids.contains(id));
        let removed: Vec<Obj> = self.read_view(store).iter().filter(|o| hit(o)).cloned().collect();
        if removed.is_empty() {
            return vec![];
        }
        if self.holding {
            // 5700: in place, as `apply_upsert`.
            self.held_list(store).retain(|o| !hit(o));
            self.held_written(None, None);
        } else {
            let kept: Vec<Obj> = self.read(store).into_iter().filter(|o| !hit(o)).collect();
            if !self.write_burst(store, kept, &[], None) {
                return vec![];
            }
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
    ///
    /// 6863: the brake holds an order at most [`BRAKE_MS`], then the turn is
    /// owed (`owed` in the note) — a count that rose meanwhile does not start
    /// it anew. My own Nest counts a blind try every 15 s to 5 min; with each
    /// rise starting the brake afresh, every new line to the recipient found a
    /// changed count, and two texts waited 30 min on standing lines. Only a
    /// rise after a turn was given brakes again.
    pub fn take_brake_turn(&mut self, store: &dyn Store, order: &Obj, now: Millis) -> bool {
        let foreign = self.foreign_attempts(order);
        if foreign == 0.0 {
            return true;
        }
        let id = get_str(order, "id").unwrap_or("").to_string();
        let notes = Self::brake_notes(store);
        let Some(note) = map_get(&notes, &id) else {
            self.write_brake_note(store, &id, foreign, now as f64, true);
            return false;
        };
        let at = note.field("at").and_then(Json::num).unwrap_or(now as f64);
        // A note from before 6863 has no `owed`: its brake may still owe a turn.
        let owed = note.field("owed") != Some(&Json::Bool(false));
        let same = note.field("seen").and_then(Json::num) == Some(foreign);
        if !owed {
            if same {
                return true;
            }
            self.write_brake_note(store, &id, foreign, now as f64, true);
            return false;
        }
        // A clock set back must not hold it longer than one brake.
        if at > now as f64 {
            self.write_brake_note(store, &id, foreign, now as f64, true);
            return false;
        }
        if now as f64 - at < BRAKE_MS as f64 {
            return false;
        }
        self.write_brake_note(store, &id, foreign, at, false);
        true
    }

    /// 6863: how long the brake still holds this order (0 = it does not) —
    /// when the platform looks at a held order again. Reads only.
    pub fn brake_due_in(&self, store: &dyn Store, order: &Obj, now: Millis) -> Millis {
        if self.foreign_attempts(order) == 0.0 {
            return 0;
        }
        let notes = Self::brake_notes(store);
        let Some(note) = map_get(&notes, get_str(order, "id").unwrap_or("")) else { return 0 };
        if note.field("owed") == Some(&Json::Bool(false)) {
            return 0;
        }
        let at = note.field("at").and_then(Json::num).unwrap_or(now as f64);
        (at + BRAKE_MS as f64 - now as f64).clamp(0.0, BRAKE_MS as f64) as Millis
    }

    /// The attempts my other devices (my Nest among them) counted on this order.
    fn foreign_attempts(&self, order: &Obj) -> f64 {
        map_of(get(order, "attemptsBy"))
            .iter()
            .filter(|(dev, _)| *dev != self.me)
            .map(|(_, v)| v.num().filter(|x| *x != 0.0 && !x.is_nan()).unwrap_or(0.0))
            .sum()
    }

    fn write_brake_note(&mut self, store: &dyn Store, id: &str, seen: f64, at: f64, owed: bool) {
        let mut alive: BTreeSet<String> = self.read_view(store).iter().filter_map(|o| get_str(o, "id").map(str::to_string)).collect();
        alive.insert(id.to_string());
        let mut next: Map = Self::brake_notes(store).into_iter().filter(|(k, _)| alive.contains(k)).collect();
        map_set(&mut next, id, Json::Obj(vec![("seen".into(), n(seen)), ("at".into(), n(at)), ("owed".into(), Json::Bool(owed))]));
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
    /// place it? Its creator may; a sister only for a row that travels,
    /// towards a target one of my devices introduced us to WITH proof. An identity's order only where that
    /// identity's key lies.
    pub fn may_i_deliver(&self, store: &dyn Store, order: &Obj, target_acknowledges: bool, ids: &dyn OwnIdentities) -> bool {
        let Some(target) = get_str(order, "target").filter(|t| !t.is_empty()) else { return false };
        if let Some(sender) = target_sender(target) {
            return ids.has_device(sender) && sender != self.me;
        }
        if truthy(get(order, "createdBy")) && get_str(order, "createdBy") == Some(self.me.as_str()) {
            return true;
        }
        if travelling_kind(get_str(order, "kind"), target_acknowledges).is_none() {
            return false;
        }
        Self::intros(store).iter().any(|i| i.id == target && i.attested)
    }

    // ── the pots, receiving side ────────────────────────────────────────────

    /// `deliveryOrderPot.readState`: the orders that travel.
    pub fn pot_state(&mut self, store: &dyn Store) -> Vec<Json> {
        self.read_view(store).iter().filter(|o| order_travels(o)).map(json::to_json).collect()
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
        // The entry as it lies after this upsert: new, or merged into mine.
        let next = |mine: Option<&Obj>| -> Obj {
            let Some(mine) = mine else {
                let mut entry = inc.clone();
                if matches!(get(&entry, "attemptsBy"), None | Some(Json::Null)) {
                    set(&mut entry, "attemptsBy", Some(Json::Obj(vec![])));
                }
                return without_old_fields(entry);
            };
            let newer = later(get_str(&inc, "updatedAt"), get_str(mine, "updatedAt"));
            let mut merged = if newer { inc.clone() } else { mine.clone() };
            for (k, v) in merge_round(mine, &inc) {
                set(&mut merged, &k, v);
            }
            without_old_fields(merged)
        };
        if self.holding {
            // 5700: in place — one copy per held burst, not one per order.
            let all = self.held_list(store);
            match all.iter().position(|o| get(o, "id") == get(&inc, "id")) {
                Some(idx) => all[idx] = next(Some(&all[idx])),
                None => all.push(next(None)),
            }
            return self.held_written(None, None);
        }
        let mut all = self.read(store);
        match all.iter().position(|o| get(o, "id") == get(&inc, "id")) {
            Some(idx) => all[idx] = next(Some(&all[idx])),
            None => all.push(next(None)),
        }
        self.write_burst(store, all, &[], None)
    }

    /// `deliveryOrderPot.applyRemove`.
    pub fn apply_remove(&mut self, store: &dyn Store, id: &str) -> bool {
        if self.holding {
            // 5700: in place, as `apply_upsert`.
            if !self.read_view(store).iter().any(|o| get_str(o, "id") == Some(id)) {
                return false;
            }
            self.held_list(store).retain(|o| get_str(o, "id") != Some(id));
            return self.held_written(None, None);
        }
        let all = self.read(store);
        let next: Vec<Obj> = all.iter().filter(|o| get_str(o, "id") != Some(id)).cloned().collect();
        if next.len() == all.len() {
            return false;
        }
        self.write_burst(store, next, &[], None)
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
#[derive(Debug, Default)]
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
