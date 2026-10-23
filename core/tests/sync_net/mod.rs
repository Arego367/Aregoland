//! An in-memory line for the own-device sync engine (3642l): two or three
//! engines, one shared "server" that keeps pair-room membership and relays
//! room frames to the other member, and a stand-in for the WebRTC driver
//! (a direct channel opens at once when the net allows it, else fails).
//!
//! Every frame that crosses the line is recorded in [`Net::wire`], so attack
//! tests can take a real frame and replay, move or bend it.
#![allow(dead_code)]

use std::collections::{BTreeMap, HashSet, VecDeque};
use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::transport::sync::{LinkEvent, Output, RegistryAnswer, SyncEngine};
use aregoland_core::transport::Millis;
use serde_json::Value;

pub const EUDI: &str = "eudi-hash-3642l-sync";
pub const SECRET: &str = "S0NUT19TRUNSRVQtMzY0MmwtYWNjb3VudC1zZWNyZXQ";
pub const OLD_SECRET: &str = "T0xELVNFQ1JFVC0zNjQybC1wcmV2LXNlY3JldA";
pub const T0: Millis = 1_792_584_000_000; // 2026-10-21T12:00:00Z

/// One frame on the line: who sent it, to whom, how.
#[derive(Debug, Clone)]
pub struct Wire {
    pub from: String,
    pub to: String,
    /// `Some(room)` = relayed through the pair room (the text is `{_dsrelay, room}`).
    pub room: Option<String>,
    pub text: String,
}

impl Wire {
    /// The sync frame inside (the relay wrapper taken off).
    pub fn frame(&self) -> String {
        if self.room.is_some() {
            let v: Value = serde_json::from_str(&self.text).unwrap();
            v["_dsrelay"].as_str().unwrap().to_string()
        } else {
            self.text.clone()
        }
    }
}

pub struct Dev {
    pub id: String,
    pub store: Arc<MemoryStore>,
    pub engine: SyncEngine,
    /// The rooms this device's line holds (the mux re-joins them on reconnect).
    pub rooms: Vec<String>,
    pub line_up: bool,
    /// Opened events: (from, event).
    pub events: Vec<(String, Value)>,
    /// Every other output, in order.
    pub log: Vec<Output>,
}

impl Dev {
    pub fn store(&self) -> &dyn Store {
        self.store.as_ref()
    }

    pub fn stored(&self, key: &aregoland_core::doors::LocalKey) -> Option<String> {
        self.store.get(key).unwrap().map(|b| String::from_utf8(b).unwrap())
    }

    pub fn events_of(&self, kind: &str) -> Vec<&Value> {
        self.events.iter().map(|(_, e)| e).filter(|e| e["type"] == kind).collect()
    }

    pub fn refusals(&self) -> Vec<&Output> {
        self.log.iter().filter(|o| matches!(o, Output::Refused { .. })).collect()
    }

    pub fn has(&self, f: impl Fn(&Output) -> bool) -> bool {
        self.log.iter().any(f)
    }

    pub fn clear_log(&mut self) {
        self.log.clear();
        self.events.clear();
    }
}

pub struct Net {
    pub devs: Vec<Dev>,
    pub now: Millis,
    /// Whether a direct channel can open (false = NAT: only the relay).
    pub direct_ok: bool,
    members: BTreeMap<String, Vec<String>>,
    open: HashSet<(String, String)>,
    queue: VecDeque<(String, LinkEvent)>,
    pub wire: Vec<Wire>,
    /// Frames from → to that the line swallows (a lost frame), counted down.
    pub swallow: Vec<(String, String, usize)>,
}

fn pair(a: &str, b: &str) -> (String, String) {
    if a < b {
        (a.to_string(), b.to_string())
    } else {
        (b.to_string(), a.to_string())
    }
}

/// A store laid out for `id` among `all`: the registry's siblings known.
pub fn store_for(id: &str, all: &[&str]) -> Arc<MemoryStore> {
    let store = Arc::new(MemoryStore::new());
    let sibs: Vec<String> = all.iter().filter(|d| **d != id).map(|d| format!("\"{d}\"")).collect();
    store.put(&keys::AREGOLAND_DEVICE_SYNC_KNOWN_DEVICES, format!("[{}]", sibs.join(",")).as_bytes()).unwrap();
    store
}

impl Net {
    pub fn empty(direct_ok: bool) -> Net {
        Net { devs: Vec::new(), now: T0, direct_ok, members: BTreeMap::new(), open: HashSet::new(), queue: VecDeque::new(), wire: Vec::new(), swallow: Vec::new() }
    }

    /// All devices on the same account secret, started and settled.
    pub fn new(ids: &[&str], direct_ok: bool) -> Net {
        let mut net = Net::empty(direct_ok);
        for id in ids {
            net.add(id, store_for(id, ids), SECRET);
        }
        net.run();
        net
    }

    pub fn add(&mut self, id: &str, store: Arc<MemoryStore>, secret: &str) {
        let dyn_store: Arc<dyn Store> = store.clone();
        let engine = SyncEngine::start(dyn_store, id, EUDI, secret, self.now).unwrap();
        self.devs.push(Dev { id: id.to_string(), store, engine, rooms: Vec::new(), line_up: true, events: Vec::new(), log: Vec::new() });
    }

    pub fn i(&self, id: &str) -> usize {
        self.devs.iter().position(|d| d.id == id).unwrap_or_else(|| panic!("no device {id}"))
    }

    pub fn dev(&self, id: &str) -> &Dev {
        &self.devs[self.i(id)]
    }

    pub fn dev_mut(&mut self, id: &str) -> &mut Dev {
        let i = self.i(id);
        &mut self.devs[i]
    }

    pub fn engine(&mut self, id: &str) -> &mut SyncEngine {
        &mut self.dev_mut(id).engine
    }

    /// Hand a report to one device's engine and settle the line.
    pub fn inject(&mut self, id: &str, ev: LinkEvent) {
        self.queue.push_back((id.to_string(), ev));
        self.run();
    }

    /// The room `a` laid for `b`.
    pub fn room(&self, a: &str, b: &str) -> String {
        self.dev(a).engine.mesh().room_of(b).unwrap().to_string()
    }

    fn join(&mut self, id: &str, room: &str) {
        let m = self.members.entry(room.to_string()).or_default();
        if m.iter().any(|x| x == id) {
            return;
        }
        m.push(id.to_string());
        let others: Vec<String> = m.iter().filter(|x| *x != id).cloned().collect();
        let peers = m.len() as u32;
        self.queue.push_back((id.to_string(), LinkEvent::Joined { room: room.to_string(), peers }));
        for o in others {
            self.queue.push_back((o, LinkEvent::PeerJoined { room: room.to_string() }));
        }
    }

    fn leave(&mut self, id: &str, room: &str) {
        let Some(m) = self.members.get_mut(room) else { return };
        let before = m.len();
        m.retain(|x| x != id);
        if m.len() == before {
            return;
        }
        let others = m.clone();
        for o in others {
            self.queue.push_back((o, LinkEvent::PeerLeft { room: room.to_string() }));
        }
    }

    fn swallowed(&mut self, from: &str, to: &str) -> bool {
        for s in self.swallow.iter_mut() {
            if s.0 == from && s.1 == to && s.2 > 0 {
                s.2 -= 1;
                return true;
            }
        }
        false
    }

    fn handle(&mut self, id: &str, o: Output) {
        match o {
            Output::JoinRoom { room, .. } => {
                let i = self.i(id);
                self.devs[i].rooms.push(room.clone());
                if self.devs[i].line_up {
                    self.join(id, &room);
                }
            }
            Output::LeaveRoom { room } => {
                let i = self.i(id);
                self.devs[i].rooms.retain(|r| *r != room);
                self.leave(id, &room);
            }
            Output::Room { room, text, .. } => {
                let members = self.members.get(&room).cloned().unwrap_or_default();
                if !members.iter().any(|m| m == id) {
                    return;
                }
                for to in members.into_iter().filter(|m| m != id) {
                    self.wire.push(Wire { from: id.to_string(), to: to.clone(), room: Some(room.clone()), text: text.clone() });
                    if !self.swallowed(id, &to) {
                        self.queue.push_back((to, LinkEvent::Signal { room: room.clone(), text: text.clone() }));
                    }
                }
            }
            Output::StartDirect { peer, initiator, .. } => {
                if !initiator {
                    return;
                }
                let up = self.devs.iter().any(|d| d.id == peer && d.line_up);
                if self.direct_ok && up {
                    self.open.insert(pair(id, &peer));
                    self.queue.push_back((id.to_string(), LinkEvent::DirectOpen { peer: peer.clone() }));
                    self.queue.push_back((peer, LinkEvent::DirectOpen { peer: id.to_string() }));
                } else {
                    self.queue.push_back((id.to_string(), LinkEvent::DirectFailed { peer }));
                }
            }
            Output::CloseDirect { peer } => {
                if self.open.remove(&pair(id, &peer)) {
                    self.queue.push_back((peer, LinkEvent::DirectClosed { peer: id.to_string() }));
                }
            }
            Output::Direct { peer, frame } => {
                if !self.open.contains(&pair(id, &peer)) {
                    return;
                }
                self.wire.push(Wire { from: id.to_string(), to: peer.clone(), room: None, text: frame.clone() });
                if !self.swallowed(id, &peer) {
                    self.queue.push_back((peer, LinkEvent::DirectFrame { peer: id.to_string(), text: frame }));
                }
            }
            Output::Event { from, event } => {
                let i = self.i(id);
                self.devs[i].events.push((from, event));
            }
            other => {
                let i = self.i(id);
                self.devs[i].log.push(other);
            }
        }
    }

    /// Hand every output to the line and every report to its engine until quiet.
    pub fn run(&mut self) {
        for _ in 0..100_000 {
            let mut busy = false;
            for i in 0..self.devs.len() {
                let outs = self.devs[i].engine.drain();
                let id = self.devs[i].id.clone();
                for o in outs {
                    busy = true;
                    self.handle(&id, o);
                }
            }
            if let Some((id, ev)) = self.queue.pop_front() {
                busy = true;
                let now = self.now;
                let i = self.i(&id);
                self.devs[i].engine.link_event(ev, now);
            }
            if !busy {
                return;
            }
        }
        panic!("the line never settled");
    }

    /// Time passes; every engine ticks in turn (the first device first), the
    /// line settling after each.
    pub fn advance(&mut self, ms: Millis) {
        self.now += ms;
        for i in 0..self.devs.len() {
            let now = self.now;
            self.devs[i].engine.tick(now);
            self.run();
        }
    }

    /// The device's line goes down: out of every room, direct channels closed.
    pub fn line_down(&mut self, id: &str) {
        let i = self.i(id);
        self.devs[i].line_up = false;
        let rooms: Vec<String> = self.members.iter().filter(|(_, m)| m.iter().any(|x| x == id)).map(|(r, _)| r.clone()).collect();
        for r in rooms {
            self.leave(id, &r);
        }
        let open: Vec<(String, String)> = self.open.iter().filter(|(a, b)| a == id || b == id).cloned().collect();
        for p in open {
            self.open.remove(&p);
            let other = if p.0 == id { p.1.clone() } else { p.0.clone() };
            self.queue.push_back((other, LinkEvent::DirectClosed { peer: id.to_string() }));
        }
        self.queue.push_back((id.to_string(), LinkEvent::LineDown));
        self.run();
    }

    /// The line is back: the mux re-joins every room it holds.
    pub fn line_up(&mut self, id: &str) {
        let i = self.i(id);
        self.devs[i].line_up = true;
        let rooms = self.devs[i].rooms.clone();
        for r in rooms {
            self.join(id, &r);
        }
        self.run();
    }

    /// The registry lists all devices of the net.
    pub fn seed_all(&mut self) {
        let ids: Vec<String> = self.devs.iter().map(|d| d.id.clone()).collect();
        for i in 0..self.devs.len() {
            let now = self.now;
            self.devs[i].engine.seed_registry(RegistryAnswer::Listed(ids.clone()), now);
        }
        self.run();
    }

    /// The sync frames `from` sent to `to` (relay wrapper taken off).
    pub fn frames(&self, from: &str, to: &str) -> Vec<String> {
        self.wire.iter().filter(|w| w.from == from && w.to == to).map(Wire::frame).collect()
    }

    /// The envelopes `from` sent to `to` that carry an outbox id.
    pub fn envelopes_with_ob(&self, from: &str, to: &str) -> Vec<String> {
        self.frames(from, to)
            .into_iter()
            .filter(|f| serde_json::from_str::<Value>(f).map(|v| v.get("ob").is_some() && v.get("ciphertext").is_some()).unwrap_or(false))
            .collect()
    }

    /// The sealed receipts `from` sent to `to`.
    pub fn receipts(&self, from: &str, to: &str) -> Vec<String> {
        self.frames(from, to).into_iter().filter(|f| f.contains("\"_dsack2\":1")).collect()
    }
}

/// A lasting change of a contact, as the sync engine writes it.
pub fn change(id: &str, name: &str, ts: &str) -> String {
    format!(
        "{{\"type\":\"sync_change\",\"pot\":\"contact\",\"op\":\"upsert\",\"id\":\"{id}\",\"item\":{{\"id\":\"{id}\",\"name\":\"{name}\"}},\"updatedAt\":\"{ts}\",\"ts\":\"{ts}\"}}"
    )
}
