//! The sending ledger — the one place that knows a sending of mine ARRIVED
//! (card 0.89, Deckblatt 1834; `ended` since 3644t). TS counterpart:
//! `src/app/lib/sending-ledger.ts`.
//!
//! `aregoland_sending_ledger` (pot `sending_ledger`) holds a list of records:
//!
//! ```text
//! { id: "chat:<msgId>" | "invite:<event>" | …, parked: {<target>: receipt},
//!   reached: {<target>: receipt}, ended?: {<target>: receipt}, done?: true, updatedAt: ISO }
//! ```
//!
//! A target counts as reached only while both receipts are the same — a
//! re-park with a new receipt makes the old „reached" stale by itself. No
//! reason, no time of reading, nothing about the other person (**P9**).

use super::json::{self, iso, later, map_get, map_of, map_remove, map_set, s, Json, Map};
use super::{read_text, write_text, SyncOut};
use crate::doors::keys;
use crate::store::Store;
use crate::transport::Millis;

pub const POT_SENDING_LEDGER: &str = "sending_ledger";
/// `LEDGER_SAVE_DELAY_MS` (5987i: was the web's copy): a changed list is written
/// this long after the change, every read sees it at once.
pub const LEDGER_SAVE_DELAY_MS: Millis = 2000;

/// `chatSending`.
pub fn chat_sending(msg_id: &str) -> String {
    format!("chat:{msg_id}")
}
/// `invitationSending`.
pub fn invitation_sending(event_id: &str) -> String {
    format!("invite:{event_id}")
}
/// `answerSending`.
pub fn answer_sending(event_id: &str) -> String {
    format!("answer:{event_id}")
}
/// `firstInvitationSending`.
pub fn first_invitation_sending(event_id: &str) -> String {
    format!("invite-first:{event_id}")
}
/// `withdrawalSending` — `object` is `event`, `task` or `task-list`.
pub fn withdrawal_sending(object: &str, id: &str) -> String {
    format!("withdraw:{object}:{id}")
}
/// `taskInvitationSending` — `task` or `task-list`.
pub fn task_invitation_sending(object: &str, id: &str) -> String {
    if object == "task" { format!("task-invite:{id}") } else { format!("list-invite:{id}") }
}
/// `firstTaskInvitationSending`.
pub fn first_task_invitation_sending(object: &str, id: &str) -> String {
    if object == "task" { format!("task-invite-first:{id}") } else { format!("list-invite-first:{id}") }
}
/// `taskStatusSending`.
pub fn task_status_sending(task_id: &str) -> String {
    format!("task-status:{task_id}")
}
/// `listItemStatusPrefix`.
pub fn list_item_status_prefix(list_id: &str) -> String {
    format!("list-item-status:{list_id}:")
}
/// `listItemStatusSending`.
pub fn list_item_status_sending(list_id: &str, task_id: &str) -> String {
    format!("{}{task_id}", list_item_status_prefix(list_id))
}
/// `circleSending` — `moment`, `pinboard`, `bring`, `food`, `poll`, `timetable`, `cost`, `budget`.
pub fn circle_sending(object: &str, id: &str) -> String {
    format!("circle:{object}:{id}")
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

/// `isRecord`.
fn is_record(r: &Json) -> bool {
    matches!(r.field("id"), Some(Json::Str(_)))
        && matches!(r.field("parked"), Some(Json::Obj(_) | Json::Arr(_)))
        && matches!(r.field("reached"), Some(Json::Obj(_) | Json::Arr(_)))
}

/// One record, read.
#[derive(Debug, Clone, PartialEq)]
pub struct Record(pub Json);

impl Record {
    pub fn id(&self) -> &str {
        self.0.field("id").and_then(Json::str).unwrap_or("")
    }
    pub fn parked(&self) -> Map {
        map_of(self.0.field("parked"))
    }
    pub fn reached(&self) -> Map {
        map_of(self.0.field("reached"))
    }
    pub fn ended(&self) -> Map {
        map_of(self.0.field("ended"))
    }
    pub fn done(&self) -> bool {
        truthy(self.0.field("done"))
    }
    pub fn updated_at(&self) -> Option<&str> {
        self.0.field("updatedAt").and_then(Json::str)
    }
    /// A map member as JS reads it: `undefined` when absent.
    fn at<'a>(m: &'a Map, target: &str) -> Option<&'a Json> {
        map_get(m, target)
    }
}

fn record(id: &str, parked: Map, reached: Map, ended: Map, done: bool, updated_at: Option<Json>) -> Json {
    let mut o: Map = vec![("id".into(), s(id)), ("parked".into(), Json::Obj(parked)), ("reached".into(), Json::Obj(reached))];
    if !ended.is_empty() {
        o.push(("ended".into(), Json::Obj(ended)));
    }
    if done {
        o.push(("done".into(), Json::Bool(true)));
    }
    if let Some(u) = updated_at {
        o.push(("updatedAt".into(), u));
    }
    Json::Obj(o)
}

/// `recordTravels`: a sending of a further own identity stays on this device.
fn record_travels(r: &Json) -> bool {
    let has_identity = |m: Map| m.iter().any(|(t, _)| t.contains('@'));
    !has_identity(map_of(r.field("parked"))) && !has_identity(map_of(r.field("reached")))
}

/// The ledger of one device. Every read parses the stored text (the web's
/// cache is keyed by that text and dropped at every write, so it never
/// answers differently).
///
/// **Write-behind (3858, 4454p).** The web writes the ledger a moment after
/// a burst of changes rather than at each one: the first write onto a stored
/// ledger keeps the new list WAITING, together with the text it was read
/// from (the base); every read answers the waiting list as long as the store
/// still holds that base; [`Ledger::flush`] stores it — unless the stored
/// text changed meanwhile (another tab, a restore), which drops it. A ledger
/// not yet stored is written at once. [`Ledger::with_write_behind`] turns it
/// on (the web's face); [`Ledger::new`] writes at once, for the callers that
/// own their store.
#[derive(Debug, Default)]
pub struct Ledger {
    out: Vec<SyncOut>,
    write_behind: bool,
    waiting: Option<(String, Vec<(String, Json)>)>,
    changed: bool,
    schedule: bool,
    dropped: bool,
    /// The web's parse cache (3858): the list as read, keyed by the stored text it came from.
    cache: std::cell::RefCell<Option<(String, Vec<(String, Json)>)>>,
}

/// What the writes since the last look need from the platform.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct LedgerNotes {
    /// A write happened: announce the change (`SENDING_LEDGER_CHANGED`).
    pub changed: bool,
    /// A list is waiting: arrange a [`Ledger::flush`] (`LEDGER_SAVE_DELAY_MS`).
    pub schedule: bool,
    /// A waiting list was dropped (its base moved on): the arranged flush is void.
    pub dropped: bool,
}

fn parse_all(raw: Option<&str>) -> Vec<(String, Json)> {
    let mut map: Vec<(String, Json)> = Vec::new();
    let raw = raw.unwrap_or("");
    if raw.is_empty() {
        return map;
    }
    if let Some(Json::Arr(a)) = json::js::parse(raw) {
        for r in a {
            if is_record(&r) {
                let id = r.field("id").and_then(Json::str).unwrap_or("").to_string();
                json::js::set(&mut map, &id, r);
            }
        }
    }
    map
}

fn store_now(store: &dyn Store, map: &[(String, Json)]) -> (bool, String) {
    let list = Json::Arr(map.iter().map(|(_, r)| r.clone()).collect());
    let raw = json::js::stringify(&list);
    (write_text(store, &keys::AREGOLAND_SENDING_LEDGER, &raw), raw)
}

impl Ledger {
    pub fn new() -> Ledger {
        Ledger::default()
    }

    /// A ledger that writes behind (the web's, 3858).
    pub fn with_write_behind() -> Ledger {
        Ledger { write_behind: true, ..Ledger::default() }
    }

    pub fn take_sync(&mut self) -> Vec<SyncOut> {
        std::mem::take(&mut self.out)
    }

    /// What the writes since the last call need (and forget it).
    pub fn take_notes(&mut self) -> LedgerNotes {
        let n = LedgerNotes { changed: self.changed, schedule: self.schedule, dropped: self.dropped };
        self.changed = false;
        self.schedule = false;
        self.dropped = false;
        n
    }

    /// `readAll`: id → record, in Map order (a repeated id keeps its first place, takes the last value).
    pub fn read_all(store: &dyn Store) -> Vec<(String, Json)> {
        parse_all(read_text(store, &keys::AREGOLAND_SENDING_LEDGER).as_deref())
    }

    /// `readAll` of this ledger: the waiting list while the store holds its base.
    pub fn view(&self, store: &dyn Store) -> Vec<(String, Json)> {
        let raw = read_text(store, &keys::AREGOLAND_SENDING_LEDGER);
        if let Some((base, map)) = &self.waiting {
            if raw.as_deref() == Some(base.as_str()) {
                return map.clone();
            }
        }
        let raw = raw.unwrap_or_default();
        if let Some((text, map)) = self.cache.borrow().as_ref() {
            if *text == raw {
                return map.clone();
            }
        }
        let map = parse_all(Some(&raw));
        *self.cache.borrow_mut() = Some((raw, map.clone()));
        map
    }

    /// The web's `readAll` drops a waiting list whose base is no longer stored
    /// — every read does, so a read on the web's face goes through here first.
    pub fn settle(&mut self, store: &dyn Store) {
        if let Some((base, _)) = &self.waiting {
            if read_text(store, &keys::AREGOLAND_SENDING_LEDGER).as_deref() != Some(base.as_str()) {
                self.waiting = None;
                self.dropped = true;
            }
        }
    }

    /// `writeAll`.
    fn write(&mut self, store: &dyn Store, map: Vec<(String, Json)>) -> bool {
        if !self.write_behind {
            self.changed = true;
            return self.store_cached(store, map);
        }
        match &mut self.waiting {
            Some((_, waiting)) => *waiting = map,
            None => match read_text(store, &keys::AREGOLAND_SENDING_LEDGER) {
                None => {
                    let written = self.store_cached(store, map);
                    self.changed = true;
                    return written;
                }
                Some(base) => self.waiting = Some((base, map)),
            },
        }
        self.schedule = true;
        self.changed = true;
        true
    }

    /// `flushSendingLedger`: store the waiting list — unless the stored text moved on.
    pub fn flush(&mut self, store: &dyn Store) {
        let Some((base, map)) = self.waiting.take() else { return };
        if read_text(store, &keys::AREGOLAND_SENDING_LEDGER).as_deref() != Some(base.as_str()) {
            return;
        }
        self.store_cached(store, map);
    }

    /// `storeNow`: write, and keep the parse cache when the store holds exactly what was written.
    fn store_cached(&mut self, store: &dyn Store, map: Vec<(String, Json)>) -> bool {
        let (written, raw) = store_now(store, &map);
        let held = read_text(store, &keys::AREGOLAND_SENDING_LEDGER).as_deref() == Some(raw.as_str());
        *self.cache.borrow_mut() = if held { Some((raw, map)) } else { None };
        written
    }

    fn upsert_travel(&mut self, r: &Json) {
        if record_travels(r) {
            self.out.push(SyncOut::Upsert { pot: POT_SENDING_LEDGER, value: r.clone() });
        }
    }

    /// `readSending`.
    pub fn read(store: &dyn Store, id: &str) -> Option<Record> {
        Ledger::new().get(store, id)
    }

    /// `readSending` of this ledger.
    pub fn get(&self, store: &dyn Store, id: &str) -> Option<Record> {
        self.view(store).into_iter().find(|(k, _)| k == id).map(|(_, r)| Record(r))
    }

    /// `readSendingsWithPrefix`.
    pub fn read_with_prefix(store: &dyn Store, prefix: &str) -> Vec<Record> {
        Ledger::new().with_prefix(store, prefix)
    }

    /// `readSendingsWithPrefix` of this ledger.
    pub fn with_prefix(&self, store: &dyn Store, prefix: &str) -> Vec<Record> {
        if prefix.is_empty() {
            return vec![];
        }
        self.view(store).into_iter().filter(|(k, _)| k.starts_with(prefix)).map(|(_, r)| Record(r)).collect()
    }

    /// `noteSendingParked`: the park grips of the queues, nothing else. A new
    /// park of a target takes its ended mark away (3644).
    pub fn note_parked(&mut self, store: &dyn Store, id: &str, target: &str, receipt: &str, now: Millis) {
        if id.is_empty() || target.is_empty() || receipt.is_empty() {
            return;
        }
        self.settle(store);
        let mut all = self.view(store);
        let before = all.iter().find(|(k, _)| k == id).map(|(_, r)| Record(r.clone()));
        if before.as_ref().is_some_and(Record::done) {
            return;
        }
        let ended_before = before.as_ref().map(Record::ended).unwrap_or_default();
        let ended_here = Record::at(&ended_before, target).is_some();
        let parked_before = before.as_ref().map(Record::parked).unwrap_or_default();
        if Record::at(&parked_before, target) == Some(&s(receipt)) && !ended_here {
            return;
        }
        let mut reached = before.as_ref().map(Record::reached).unwrap_or_default();
        if Record::at(&reached, target).is_some_and(|r| *r != s(receipt)) {
            map_remove(&mut reached, target);
        }
        let mut ended = ended_before;
        map_remove(&mut ended, target);
        let mut parked = parked_before;
        map_set(&mut parked, target, s(receipt));
        let next = record(id, parked, reached, ended, false, Some(s(&iso(now))));
        json::js::set(&mut all, id, next.clone());
        if !self.write(store, all) {
            return;
        }
        self.upsert_travel(&next);
    }

    /// `noteSendingReached`: ONLY the two receipt handlers, for orders the receipt really removed.
    pub fn note_reached(&mut self, store: &dyn Store, id: &str, target: &str, receipt: &str, now: Millis) {
        if id.is_empty() || target.is_empty() || receipt.is_empty() {
            return;
        }
        self.settle(store);
        let mut all = self.view(store);
        let before = all.iter().find(|(k, _)| k == id).map(|(_, r)| Record(r.clone()));
        if before.as_ref().is_some_and(Record::done) {
            return;
        }
        let reached_before = before.as_ref().map(Record::reached).unwrap_or_default();
        if Record::at(&reached_before, target) == Some(&s(receipt)) {
            return;
        }
        let mut ended = before.as_ref().map(Record::ended).unwrap_or_default();
        map_remove(&mut ended, target);
        let mut reached = reached_before;
        map_set(&mut reached, target, s(receipt));
        let next = record(id, before.as_ref().map(Record::parked).unwrap_or_default(), reached, ended, false, Some(s(&iso(now))));
        json::js::set(&mut all, id, next.clone());
        if !self.write(store, all) {
            return;
        }
        self.upsert_travel(&next);
    }

    /// `noteSendingEnded` (3644): the ended order of `target`/`receipt` leaves
    /// the queue — every record that parked exactly that receipt and was not
    /// reached keeps „nicht zugestellt". Returns the sendings marked.
    pub fn note_ended(&mut self, store: &dyn Store, target: &str, receipt: &str, now: Millis) -> Vec<String> {
        if target.is_empty() || receipt.is_empty() {
            return vec![];
        }
        self.settle(store);
        let mut all = self.view(store);
        let r = s(receipt);
        let mut marked: Vec<(String, Json)> = Vec::new();
        for (id, rec) in &all {
            let rec = Record(rec.clone());
            if rec.done() || Record::at(&rec.parked(), target) != Some(&r) || Record::at(&rec.reached(), target) == Some(&r) {
                continue;
            }
            if Record::at(&rec.ended(), target) == Some(&r) {
                continue;
            }
            let Json::Obj(mut o) = rec.0 else { continue };
            let mut ended = map_of(o.iter().find(|(k, _)| k == "ended").map(|(_, v)| v));
            map_set(&mut ended, target, r.clone());
            json::js::set(&mut o, "ended", Json::Obj(ended));
            json::js::set(&mut o, "updatedAt", s(&iso(now)));
            marked.push((id.clone(), Json::Obj(o)));
        }
        if marked.is_empty() {
            return vec![];
        }
        for (id, r) in &marked {
            json::js::set(&mut all, id, r.clone());
        }
        if !self.write(store, all) {
            return vec![];
        }
        for (_, r) in &marked {
            self.upsert_travel(r);
        }
        marked.into_iter().map(|(id, _)| id).collect()
    }

    /// `sweepSendingLedger`: records no longer shown go (locally, no deletion
    /// note); a chat record that reached everyone folds to `done`.
    pub fn sweep(store: &dyn Store, shown: &dyn Fn(&str) -> bool, all_reached: &dyn Fn(&Record) -> bool) -> (usize, usize) {
        Ledger::new().sweep_with(store, shown, all_reached)
    }

    /// `sweepSendingLedger` of this ledger.
    pub fn sweep_with(&mut self, store: &dyn Store, shown: &dyn Fn(&str) -> bool, all_reached: &dyn Fn(&Record) -> bool) -> (usize, usize) {
        self.settle(store);
        let all = self.view(store);
        let mut next = Vec::new();
        let (mut removed, mut folded) = (0, 0);
        for (id, rec) in all {
            if !shown(&id) {
                removed += 1;
                continue;
            }
            let r = Record(rec.clone());
            if !r.done() && id.starts_with("chat:") && all_reached(&r) {
                next.push((id.clone(), record(&id, vec![], vec![], vec![], true, rec.field("updatedAt").cloned())));
                folded += 1;
                continue;
            }
            next.push((id, rec));
        }
        if removed > 0 || folded > 0 {
            self.write(store, next);
        }
        (removed, folded)
    }

    /// `dropSendingRecords` (3644v „Nicht mehr senden"): the records go; those
    /// that travel go on the other own devices too (one removal note each).
    pub fn drop_records(&mut self, store: &dyn Store, ids: &[String]) -> usize {
        if ids.is_empty() {
            return 0;
        }
        self.settle(store);
        let all = self.view(store);
        let gone: Vec<Json> = ids.iter().filter_map(|id| all.iter().find(|(k, _)| k == id).map(|(_, r)| r.clone())).collect();
        if gone.is_empty() {
            return 0;
        }
        let next: Vec<(String, Json)> = all.into_iter().filter(|(k, _)| !gone.iter().any(|g| g.field("id").and_then(Json::str) == Some(k.as_str()))).collect();
        if !self.write(store, next) {
            return 0;
        }
        for g in gone.iter().filter(|g| record_travels(g)) {
            let id = g.field("id").and_then(Json::str).unwrap_or("").to_string();
            self.out.push(SyncOut::Remove { pot: POT_SENDING_LEDGER, id });
        }
        gone.len()
    }

    /// `adoptIdentityLedger` (3301 H4c): a further identity's ledger moves in
    /// under this device — its targets tagged `<target>@<identity>` (so they
    /// never travel), merged with what lies here.
    pub fn adopt_identity(&mut self, store: &dyn Store, raw: &Json, identity: &str) -> bool {
        let Json::Arr(list) = raw else { return !identity.is_empty() };
        if identity.is_empty() {
            return false;
        }
        let tag = |m: Map| -> Map {
            m.into_iter().map(|(t, r)| (if t.contains('@') { t } else { format!("{t}@{identity}") }, r)).collect()
        };
        self.settle(store);
        let mut all = self.view(store);
        for r in list {
            if !is_record(r) {
                continue;
            }
            let id = r.field("id").and_then(Json::str).unwrap_or("").to_string();
            let Json::Obj(mut o) = r.clone() else { continue };
            json::js::set(&mut o, "parked", Json::Obj(tag(map_of(r.field("parked")))));
            json::js::set(&mut o, "reached", Json::Obj(tag(map_of(r.field("reached")))));
            if truthy(r.field("ended")) {
                json::js::set(&mut o, "ended", Json::Obj(tag(map_of(r.field("ended")))));
            }
            let next = Json::Obj(o);
            let merged = match all.iter().find(|(k, _)| *k == id) {
                Some((_, mine)) => merge_records(mine, &next),
                None => next,
            };
            json::js::set(&mut all, &id, merged);
        }
        self.write(store, all)
    }

    /// `sendingLedgerPot.readState`.
    pub fn pot_state(store: &dyn Store) -> Vec<Json> {
        Ledger::new().pot_state_of(store)
    }

    /// `sendingLedgerPot.readState` of this ledger.
    pub fn pot_state_of(&self, store: &dyn Store) -> Vec<Json> {
        self.view(store).into_iter().map(|(_, r)| r).filter(record_travels).collect()
    }

    /// `sendingLedgerPot.applyUpsert`: merge, never replace.
    pub fn apply_upsert(store: &dyn Store, incoming: &Json) -> bool {
        Ledger::new().upsert(store, incoming)
    }

    /// `sendingLedgerPot.applyUpsert` on this ledger.
    pub fn upsert(&mut self, store: &dyn Store, incoming: &Json) -> bool {
        if !is_record(incoming) || !record_travels(incoming) {
            return false;
        }
        let id = incoming.field("id").and_then(Json::str).unwrap_or("").to_string();
        let ended = match incoming.field("ended") {
            Some(e @ (Json::Obj(_) | Json::Arr(_))) => Some(map_of(Some(e))),
            _ => None,
        };
        let mut o: Map = vec![
            ("id".into(), s(&id)),
            ("parked".into(), Json::Obj(map_of(incoming.field("parked")))),
            ("reached".into(), Json::Obj(map_of(incoming.field("reached")))),
        ];
        if let Some(e) = ended {
            o.push(("ended".into(), Json::Obj(e)));
        }
        if truthy(incoming.field("done")) {
            o.push(("done".into(), Json::Bool(true)));
        }
        o.push(("updatedAt".into(), match incoming.field("updatedAt") {
            None | Some(Json::Null) => s(""),
            Some(v) => v.clone(),
        }));
        let clean = Json::Obj(o);
        self.settle(store);
        let mut all = self.view(store);
        let mine = all.iter().find(|(k, _)| *k == id).map(|(_, r)| r.clone());
        let merged = match &mine {
            Some(m) => merge_records(m, &clean),
            None => clean,
        };
        if mine.as_ref().is_some_and(|m| json::js::stringify(m) == json::js::stringify(&merged)) {
            return false;
        }
        json::js::set(&mut all, &id, merged);
        self.write(store, all)
    }

    /// `sendingLedgerPot.applyRemove`.
    pub fn apply_remove(store: &dyn Store, id: &str) -> bool {
        Ledger::new().remove(store, id)
    }

    /// `sendingLedgerPot.applyRemove` on this ledger.
    pub fn remove(&mut self, store: &dyn Store, id: &str) -> bool {
        self.settle(store);
        let mut all = self.view(store);
        let before = all.len();
        all.retain(|(k, _)| k != id);
        before != all.len() && self.write(store, all)
    }
}

/// `endedTargetsOf`: the targets whose order ended and left the queue.
pub fn ended_targets_of(record: Option<&Record>) -> Vec<String> {
    let Some(r) = record else { return vec![] };
    let (parked, reached) = (r.parked(), r.reached());
    r.ended()
        .into_iter()
        .filter(|(t, rc)| map_get(&parked, t) == Some(rc) && map_get(&reached, t) != Some(rc))
        .map(|(t, _)| t)
        .collect()
}

/// `mergeSendingRecords`: parked is the union (the newer wins a conflict),
/// reached is kept only where it matches the merged parked, `done` wins.
pub fn merge_records(mine: &Json, theirs: &Json) -> Json {
    let (m, t) = (Record(mine.clone()), Record(theirs.clone()));
    let id = mine.field("id").cloned().unwrap_or(Json::Null);
    let theirs_newer = later(t.updated_at(), m.updated_at());
    if m.done() || t.done() {
        let newer = if theirs_newer { theirs } else { mine };
        let mut o: Map = vec![("id".into(), id), ("parked".into(), Json::Obj(vec![])), ("reached".into(), Json::Obj(vec![])), ("done".into(), Json::Bool(true))];
        if let Some(u) = newer.field("updatedAt") {
            o.push(("updatedAt".into(), u.clone()));
        }
        return Json::Obj(o);
    }
    let (newer, older) = if theirs_newer { (&t, &m) } else { (&m, &t) };
    let mut parked = older.parked();
    for (k, v) in newer.parked() {
        map_set(&mut parked, &k, v);
    }
    let mut reached: Map = Vec::new();
    for source in [older.reached(), newer.reached()] {
        for (target, receipt) in source {
            match map_get(&parked, &target) {
                None => map_set(&mut reached, &target, receipt),
                Some(p) if *p == receipt => map_set(&mut reached, &target, receipt),
                _ => {}
            }
        }
    }
    let mut ended: Map = Vec::new();
    for (target, receipt) in newer.ended() {
        if map_get(&parked, &target) == Some(&receipt) && map_get(&reached, &target) != Some(&receipt) {
            map_set(&mut ended, &target, receipt);
        }
    }
    let newer_parked = newer.parked();
    for (target, receipt) in older.ended() {
        if map_get(&ended, &target).is_some() || map_get(&newer_parked, &target).is_some() {
            continue;
        }
        if map_get(&parked, &target) == Some(&receipt) && map_get(&reached, &target) != Some(&receipt) {
            map_set(&mut ended, &target, receipt);
        }
    }
    let mut o: Map = vec![("id".into(), id), ("parked".into(), Json::Obj(parked)), ("reached".into(), Json::Obj(reached))];
    if !ended.is_empty() {
        o.push(("ended".into(), Json::Obj(ended)));
    }
    if let Some(u) = newer.0.field("updatedAt") {
        o.push(("updatedAt".into(), u.clone()));
    }
    Json::Obj(o)
}
