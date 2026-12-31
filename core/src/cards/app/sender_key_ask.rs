//! Asking an author for a sender key this device is missing (4930f), moved
//! into the core from `src/app/lib/sender-key-ask.ts` (2114d/3510ee/4012ce):
//!
//! * **the ask's shape** (S13, `parse`): `{kind:'sender-key-ask', v:1,
//!   space_id, channel_id}` and nothing else, both ids texts of 1–200 units;
//!   the discriminator (`isAsk`) and what a packet marked as a report carries
//!   (`carries`: the report, a reader's ask or a leave — nothing else);
//! * **the asker's pacer** (state per instance, `pacerNew`): a pair asked now
//!   is due again after 15 s, the gap doubling to 2 min; 256 pairs are kept,
//!   the oldest gives way; a clock gone back waits;
//! * **whom one scan asks** (`scan`): only the devices of current members of
//!   the house, never this device or `aregoland`, each once, at most 16 per
//!   scan, as far as the pacer allows; the house's nodes on the same pacer
//!   (one ask per node and channel) whenever somebody was a target;
//! * **the author's answer** (`answer`): the ask's form, the envelope's house,
//!   a real asker that is a member, the channel as the asker may see it (the
//!   house's channels, then the channels of the rooms the org tree shows that
//!   device), the asker may read it, this device reads it, this device holds
//!   its own key (asked of the web), and the limiter (state per instance,
//!   `limiterNew`): one answer per asker and channel per 10 s, 30 a minute
//!   over all, 512 pairs remembered.
//!
//! What stays on the web: the sends (the sealed house sync, the node's Olm
//! line), the key store, the house store, and the key's distribution.

use std::collections::{BTreeMap, HashMap};

use serde_json::{json, Value};

use super::gossip::{bad, to_num, to_str};
use crate::cards::house::sync::members::{can_see_channel, has_device};
use crate::cards::people::js as pjs;
use crate::jsv::jv::{num_value, Jv};
use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;

pub const ASK_KIND: &str = "sender-key-ask";
/// Longest id the door reads.
pub const MAX_ID_CHARS: usize = 200;
pub const ASK_FIRST_GAP_MS: f64 = 15_000.0;
pub const ASK_MAX_GAP_MS: f64 = 120_000.0;
pub const PACER_MAX_ENTRIES: usize = 256;
pub const MAX_ASKS_PER_SCAN: usize = 16;
pub const ANSWER_MIN_GAP_MS: f64 = 10_000.0;
pub const ANSWER_MAX_PER_MINUTE: usize = 30;
pub const ANSWER_MEMORY_MAX: usize = 512;

/// A map in insertion order where a set moves the key to the end (JavaScript's
/// `delete` + `set`).
#[derive(Debug, Default)]
struct Ordered<V> {
    next: u64,
    by_key: HashMap<Vec<u16>, (u64, V)>,
    order: BTreeMap<u64, Vec<u16>>,
}

impl<V> Ordered<V> {
    fn get(&self, k: &[u16]) -> Option<&V> {
        self.by_key.get(k).map(|(_, v)| v)
    }
    fn remove(&mut self, k: &[u16]) {
        if let Some((n, _)) = self.by_key.remove(k) {
            self.order.remove(&n);
        }
    }
    fn set_last(&mut self, k: Vec<u16>, v: V) {
        self.remove(&k);
        self.next += 1;
        self.order.insert(self.next, k.clone());
        self.by_key.insert(k, (self.next, v));
    }
    fn len(&self) -> usize {
        self.by_key.len()
    }
    fn drop_oldest(&mut self) {
        if let Some((_, k)) = self.order.pop_first() {
            self.by_key.remove(&k);
        }
    }
}

#[derive(Debug, Default)]
struct Pacer {
    entries: Ordered<(f64, f64)>,
}

impl Pacer {
    /// `SenderKeyAskPacer.due(key, now)`.
    fn due(&mut self, key: Vec<u16>, now: f64) -> bool {
        let e = self.entries.get(&key).copied();
        if let Some((at, _)) = e {
            if now < at {
                return false;
            }
        }
        let gap = match e {
            Some((_, gap)) => (gap * 2.0).min(ASK_MAX_GAP_MS),
            None => ASK_FIRST_GAP_MS,
        };
        self.entries.set_last(key, (now + gap, gap));
        while self.entries.len() > PACER_MAX_ENTRIES {
            self.entries.drop_oldest();
        }
        true
    }

    /// `nextDue(keys)`.
    fn next_due(&self, keys: &[Vec<u16>]) -> Option<f64> {
        let mut min: Option<f64> = None;
        for k in keys {
            if let Some((at, _)) = self.entries.get(k) {
                if min.is_none_or(|m| *at < m) {
                    min = Some(*at);
                }
            }
        }
        min
    }
}

#[derive(Debug, Default)]
struct Limiter {
    last: Ordered<f64>,
    window: Vec<f64>,
}

impl Limiter {
    /// `SenderKeyAnswerLimiter.allow(asker, channel, now)`.
    fn allow(&mut self, asker: &[u16], channel: &[u16], now: f64) -> bool {
        self.window.retain(|t| now - t < 60_000.0);
        if self.window.len() >= ANSWER_MAX_PER_MINUTE {
            return false;
        }
        let mut key = asker.to_vec();
        key.push(0x0a);
        key.extend_from_slice(channel);
        if let Some(prev) = self.last.get(&key) {
            if now - prev < ANSWER_MIN_GAP_MS {
                return false;
            }
        }
        self.last.set_last(key, now);
        while self.last.len() > ANSWER_MEMORY_MAX {
            self.last.drop_oldest();
        }
        self.window.push(now);
        true
    }
}

#[derive(Debug)]
enum Gate {
    Pacer(Pacer),
    Limiter(Limiter),
}

/// The pacers and limiters the page made, by number.
#[derive(Debug, Default)]
pub struct AskGates {
    next: u64,
    gates: HashMap<u64, Gate>,
    /// The one pacer and the one limiter of a native app, once asked for.
    own: [Option<u64>; 2],
}

fn args(m: &mut Members) -> Result<Jv, CoreError> {
    let a = m.string("a").map_err(bad)?;
    match Jv::parse(&a) {
        Some(v @ Jv::Obj(_)) => Ok(v),
        _ => Err(bad("the arguments are no object".into())),
    }
}

fn u16s(s: &str) -> Vec<u16> {
    s.encode_utf16().collect()
}

/// `askPacerKey(channelId, authorDeviceId)`: `${channelId}\n${author}`.
fn pacer_key(channel: Option<&Jv>, author: Option<&Jv>) -> Vec<u16> {
    let mut k = to_str(channel);
    k.push(0x0a);
    k.extend(to_str(author));
    k
}

fn ok_id(v: Option<&Jv>) -> bool {
    matches!(v, Some(Jv::Str(u)) if !u.is_empty() && u.len() <= MAX_ID_CHARS)
}

/// `parseSenderKeyAsk(payload)`.
pub fn parse(p: Option<&Jv>) -> Jv {
    let Some(Jv::Obj(o)) = p else { return Jv::Null };
    if !pjs::is_text(o.get("kind"), ASK_KIND) || !matches!(o.get("v"), Some(Jv::Num(n)) if *n == 1.0) {
        return Jv::Null;
    }
    if o.keys().any(|k| !matches!(k, "kind" | "v" | "space_id" | "channel_id")) {
        return Jv::Null;
    }
    if !ok_id(o.get("space_id")) || !ok_id(o.get("channel_id")) {
        return Jv::Null;
    }
    let mut out = Jv::obj();
    out.set("kind", Jv::s(ASK_KIND));
    out.set("v", Jv::Num(1.0));
    out.set("space_id", o.get("space_id").cloned().unwrap_or(Jv::Null));
    out.set("channel_id", o.get("channel_id").cloned().unwrap_or(Jv::Null));
    Jv::Obj(out)
}

/// `isSenderKeyAskMessage(payload)`.
pub fn is_ask(p: Option<&Jv>) -> bool {
    matches!(p, Some(Jv::Obj(o)) if pjs::is_text(o.get("kind"), ASK_KIND))
}

fn list(v: Option<&Jv>) -> Vec<Jv> {
    match v {
        Some(Jv::Arr(l)) => l.clone(),
        _ => Vec::new(),
    }
}

fn find_member(members: &[Jv], device: Option<&Jv>) -> Result<Option<Jv>, CoreError> {
    for m in members {
        if has_device(m, device)? {
            return Ok(Some(m.clone()));
        }
    }
    Ok(None)
}

/// `memberCanReadChannel(member, channel)`: not kept out by `excludedMemberIds`,
/// and one of the member's roles (the whole list, else `[role]`) sees it.
pub fn can_read(member: &Jv, channel: &Jv) -> Result<bool, CoreError> {
    let device = member.get("deviceId");
    let kept_out = match channel.get("excludedMemberIds") {
        Some(Jv::Arr(l)) => device.is_some_and(|d| l.iter().any(|x| x.strict_eq(d))),
        Some(Jv::Str(s)) => matches!(device, Some(Jv::Str(d)) if s.windows(d.len().max(1)).any(|w| w == d.as_slice()) || d.is_empty()),
        _ => false,
    };
    if kept_out {
        return Ok(false);
    }
    let roles = match member.get("roles") {
        Some(Jv::Arr(r)) if !r.is_empty() => Jv::Arr(r.clone()),
        _ => match member.get("role") {
            Some(r) if r.truthy() => Jv::Arr(vec![r.clone()]),
            _ => Jv::Arr(Vec::new()),
        },
    };
    can_see_channel(Some(&roles), channel)
}

fn channel_of(chans: Option<&Jv>, id: &Jv) -> Option<Jv> {
    list(chans).into_iter().find(|c| pjs::same(c.get("id"), Some(id)))
}

/// `channelVisibleTo(space, asker, channelId)`.
fn visible_channel(space: &Jv, asker: &Jv, id: &Jv) -> Result<Option<Jv>, CoreError> {
    if let Some(c) = channel_of(space.get("channels"), id) {
        return Ok(Some(c));
    }
    let rooms = crate::cards::house::sync::audience::rooms(space.get("rooms"), Some(asker), space.get("members"), space.get("founderId"))
        .map_err(|_| bad("the rooms do not read".into()))?;
    for room in list(Some(&rooms)) {
        if let Some(c) = channel_of(room.get("channels"), id) {
            return Ok(Some(c));
        }
    }
    Ok(None)
}

/// The author's checks before its own key and the limiter.
fn answer(a: &Jv) -> Result<Value, CoreError> {
    let ask = parse(a.get("payload"));
    if matches!(ask, Jv::Null) {
        return Ok(json!({ "verdict": "malformed" }));
    }
    if !pjs::same(ask.get("space_id"), a.get("envelope")) {
        return Ok(json!({ "verdict": "wrong-space" }));
    }
    let asker = a.get("asker").cloned().unwrap_or(Jv::Null);
    if !asker.truthy() || pjs::same(Some(&asker), a.get("me")) || asker.is_str("aregoland") {
        return Ok(json!({ "verdict": "not-member" }));
    }
    let Some(space) = a.get("space").filter(|s| s.truthy()) else { return Ok(json!({ "verdict": "no-space" })) };
    let members = list(space.get("members"));
    let Some(asker_member) = find_member(&members, Some(&asker))? else { return Ok(json!({ "verdict": "not-member" })) };
    let me = find_member(&members, a.get("me"))?;
    let id = ask.get("channel_id").cloned().unwrap_or(Jv::Null);
    let Some(channel) = visible_channel(space, &asker, &id)? else { return Ok(json!({ "verdict": "no-channel" })) };
    if !can_read(&asker_member, &channel)? {
        return Ok(json!({ "verdict": "not-reader" }));
    }
    match me {
        Some(me) if can_read(&me, &channel)? => {}
        _ => return Ok(json!({ "verdict": "not-mine" })),
    }
    Ok(json!({ "key": channel.get("id").map(Jv::to_value).unwrap_or(Value::Null), "space": space.get("id").map(Jv::to_value).unwrap_or(Value::Null) }))
}

impl AskGates {
    fn pacer(&mut self, g: Option<&Jv>) -> Result<&mut Pacer, CoreError> {
        match self.gates.get_mut(&(to_num(g) as u64)) {
            Some(Gate::Pacer(p)) => Ok(p),
            _ => Err(bad("no such pacer".into())),
        }
    }

    fn limiter(&mut self, g: Option<&Jv>) -> Result<&mut Limiter, CoreError> {
        match self.gates.get_mut(&(to_num(g) as u64)) {
            Some(Gate::Limiter(l)) => Ok(l),
            _ => Err(bad("no such limiter".into())),
        }
    }

    pub fn query(&self, v: &Value) -> Result<Value, CoreError> {
        let (q, mut m) = Members::tagged(v.clone(), "q", "sender-key ask question").map_err(bad)?;
        let a = args(&mut m)?;
        m.done().map_err(bad)?;
        Ok(match q.as_str() {
            // As its own text: member order and lone surrogates kept (serde would sort and lose them).
            "parse" => match parse(a.get("payload")) {
                Jv::Null => Value::Null,
                ask => Value::String(ask.text()),
            },
            "isAsk" => json!(is_ask(a.get("payload"))),
            "carries" => json!(a.get("report").is_some_and(Jv::truthy) || is_ask(a.get("payload")) || a.get("leave").is_some_and(Jv::truthy)),
            "pacerKey" => Value::String(String::from_utf16_lossy(&pacer_key(a.get("channel"), a.get("author")))),
            "pacerNext" => {
                let keys: Vec<Vec<u16>> = list(a.get("keys")).iter().map(|k| to_str(Some(k))).collect();
                match self.gates.get(&(to_num(a.get("g")) as u64)) {
                    Some(Gate::Pacer(p)) => p.next_due(&keys).map(|n| num_value(n)).unwrap_or(Value::Null),
                    _ => return Err(bad("no such pacer".into())),
                }
            }
            "answer" => answer(&a)?,
            other => return Err(bad(format!("skask: no question `{other}`"))),
        })
    }

    pub fn act(&mut self, v: &Value) -> Result<Value, CoreError> {
        let (op, mut m) = Members::tagged(v.clone(), "op", "sender-key ask action").map_err(bad)?;
        let a = args(&mut m)?;
        m.done().map_err(bad)?;
        Ok(match op.as_str() {
            "pacerNew" | "limiterNew" => {
                self.next += 1;
                let gate = if op == "pacerNew" { Gate::Pacer(Pacer::default()) } else { Gate::Limiter(Limiter::default()) };
                self.gates.insert(self.next, gate);
                json!(self.next)
            }
            // One for the life of this core: a native app has no module that would hold the number.
            "pacerOwn" | "limiterOwn" => {
                let pacer = op == "pacerOwn";
                let slot = usize::from(!pacer);
                let g = match self.own[slot] {
                    Some(g) => g,
                    None => {
                        self.next += 1;
                        self.gates.insert(self.next, if pacer { Gate::Pacer(Pacer::default()) } else { Gate::Limiter(Limiter::default()) });
                        self.next
                    }
                };
                self.own[slot] = Some(g);
                json!(g)
            }
            "gateDrop" => {
                self.gates.remove(&(to_num(a.get("g")) as u64));
                Value::Null
            }
            "pacerDue" => {
                let (key, now) = (to_str(a.get("key")), to_num(a.get("now")));
                json!(self.pacer(a.get("g"))?.due(key, now))
            }
            "pacerForget" => {
                let key = to_str(a.get("key"));
                self.pacer(a.get("g"))?.entries.remove(&key);
                Value::Null
            }
            "limiterAllow" => {
                let (asker, channel, now) = (to_str(a.get("asker")), to_str(a.get("channel")), to_num(a.get("now")));
                json!(self.limiter(a.get("g"))?.allow(&asker, &channel, now))
            }
            "scan" => {
                let now = to_num(a.get("now"));
                let me = a.get("me").cloned().unwrap_or(Jv::Null);
                let members = list(a.get("members"));
                let channel = a.get("channel").cloned();
                // `new Set(authors)` in order; a member's devices as a set (`memberHasDevice`
                // compares texts: a text id is found by its text, anything else by the scan).
                let mut seen_text: std::collections::HashSet<Vec<u16>> = std::collections::HashSet::new();
                let mut seen: Vec<Jv> = Vec::new();
                for id in list(a.get("authors")) {
                    let fresh = match &id {
                        Jv::Str(u) => seen_text.insert(u.clone()),
                        other => !seen.iter().any(|s| s.strict_eq(other)),
                    };
                    if fresh {
                        seen.push(id);
                    }
                }
                let mut devices: std::collections::HashSet<Vec<u16>> = std::collections::HashSet::new();
                for m in &members {
                    if let Some(Jv::Str(d)) = m.get("deviceId") {
                        devices.insert(d.clone());
                    }
                    if let Some(Jv::Arr(ds)) = m.get("memberDevices").and_then(|md| md.get("devices")) {
                        for d in ds {
                            if let Some(Jv::Str(x)) = d.get("deviceId") {
                                devices.insert(x.clone());
                            }
                        }
                    }
                }
                let mut targets = Vec::new();
                for id in seen {
                    if !id.truthy() || id.strict_eq(&me) || id.is_str("aregoland") {
                        continue;
                    }
                    let member = match &id {
                        Jv::Str(u) => devices.contains(u),
                        other => find_member(&members, Some(other))?.is_some(),
                    };
                    if member {
                        targets.push(id);
                    }
                }
                let pacer = self.pacer(a.get("g"))?;
                let mut keys = Vec::new();
                let mut send = Vec::new();
                for t in &targets {
                    let key = pacer_key(channel.as_ref(), Some(t));
                    keys.push(key.clone());
                    if send.len() >= MAX_ASKS_PER_SCAN {
                        continue;
                    }
                    if !pacer.due(key, now) {
                        continue;
                    }
                    send.push(t.to_value());
                }
                let mut nodes = Value::Null;
                if !targets.is_empty() {
                    let mut node = u16s("node:");
                    node.extend(to_str(a.get("spaceId")));
                    let key = pacer_key(channel.as_ref(), Some(&Jv::Str(node)));
                    keys.push(key.clone());
                    if pacer.due(key, now) {
                        nodes = Value::Array(targets.iter().take(MAX_ASKS_PER_SCAN).map(Jv::to_value).collect());
                    }
                }
                let next = pacer.next_due(&keys).map(num_value).unwrap_or(Value::Null);
                json!({ "send": send, "nodes": nodes, "next": next })
            }
            other => return Err(bad(format!("skask: no action `{other}`"))),
        })
    }
}
