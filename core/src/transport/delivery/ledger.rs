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
#[derive(Default)]
pub struct Ledger {
    out: Vec<SyncOut>,
}

impl Ledger {
    pub fn new() -> Ledger {
        Ledger::default()
    }

    pub fn take_sync(&mut self) -> Vec<SyncOut> {
        std::mem::take(&mut self.out)
    }

    /// `readAll`: id → record, in Map order (a repeated id keeps its first place, takes the last value).
    pub fn read_all(store: &dyn Store) -> Vec<(String, Json)> {
        let raw = read_text(store, &keys::AREGOLAND_SENDING_LEDGER).unwrap_or_default();
        let mut map: Vec<(String, Json)> = Vec::new();
        if raw.is_empty() {
            return map;
        }
        if let Some(Json::Arr(a)) = json::js::parse(&raw) {
            for r in a {
                if is_record(&r) {
                    let id = r.field("id").and_then(Json::str).unwrap_or("").to_string();
                    json::js::set(&mut map, &id, r);
                }
            }
        }
        map
    }

    fn write_all(store: &dyn Store, map: &[(String, Json)]) -> bool {
        let list = Json::Arr(map.iter().map(|(_, r)| r.clone()).collect());
        write_text(store, &keys::AREGOLAND_SENDING_LEDGER, &json::js::stringify(&list))
    }

    fn upsert_travel(&mut self, r: &Json) {
        if record_travels(r) {
            self.out.push(SyncOut::Upsert { pot: POT_SENDING_LEDGER, value: r.clone() });
        }
    }

    /// `readSending`.
    pub fn read(store: &dyn Store, id: &str) -> Option<Record> {
        Self::read_all(store).into_iter().find(|(k, _)| k == id).map(|(_, r)| Record(r))
    }

    /// `readSendingsWithPrefix`.
    pub fn read_with_prefix(store: &dyn Store, prefix: &str) -> Vec<Record> {
        if prefix.is_empty() {
            return vec![];
        }
        Self::read_all(store).into_iter().filter(|(k, _)| k.starts_with(prefix)).map(|(_, r)| Record(r)).collect()
    }

    /// `noteSendingParked`: the park grips of the queues, nothing else. A new
    /// park of a target takes its ended mark away (3644).
    pub fn note_parked(&mut self, store: &dyn Store, id: &str, target: &str, receipt: &str, now: Millis) {
        if id.is_empty() || target.is_empty() || receipt.is_empty() {
            return;
        }
        let mut all = Self::read_all(store);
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
        if !Self::write_all(store, &all) {
            return;
        }
        self.upsert_travel(&next);
    }

    /// `noteSendingReached`: ONLY the two receipt handlers, for orders the receipt really removed.
    pub fn note_reached(&mut self, store: &dyn Store, id: &str, target: &str, receipt: &str, now: Millis) {
        if id.is_empty() || target.is_empty() || receipt.is_empty() {
            return;
        }
        let mut all = Self::read_all(store);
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
        if !Self::write_all(store, &all) {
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
        let mut all = Self::read_all(store);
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
        if !Self::write_all(store, &all) {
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
        let all = Self::read_all(store);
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
            Self::write_all(store, &next);
        }
        (removed, folded)
    }

    /// `sendingLedgerPot.readState`.
    pub fn pot_state(store: &dyn Store) -> Vec<Json> {
        Self::read_all(store).into_iter().map(|(_, r)| r).filter(record_travels).collect()
    }

    /// `sendingLedgerPot.applyUpsert`: merge, never replace.
    pub fn apply_upsert(store: &dyn Store, incoming: &Json) -> bool {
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
        let mut all = Self::read_all(store);
        let mine = all.iter().find(|(k, _)| *k == id).map(|(_, r)| r.clone());
        let merged = match &mine {
            Some(m) => merge_records(m, &clean),
            None => clean,
        };
        if mine.as_ref().is_some_and(|m| json::js::stringify(m) == json::js::stringify(&merged)) {
            return false;
        }
        json::js::set(&mut all, &id, merged);
        Self::write_all(store, &all)
    }

    /// `sendingLedgerPot.applyRemove`.
    pub fn apply_remove(store: &dyn Store, id: &str) -> bool {
        let mut all = Self::read_all(store);
        let before = all.len();
        all.retain(|(k, _)| k != id);
        before != all.len() && Self::write_all(store, &all)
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
