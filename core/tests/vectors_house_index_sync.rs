//! The house cloud index sync's rules (5201c, card 10 10.53) against the web
//! app's vectors (house-index-sync.json; writer
//! `scripts/native-shared/vectors/house-index-sync.ts`, written before
//! `space-cloud-index-sync.ts` asked these rules of the core). The rig plays
//! the adapter's parts — the held map and the put-back list of the session,
//! the sends in order, card 6's rights (a stand-in: a write waits while its
//! folder or parent is unknown) — and every decision is asked of the core:
//! the recipients and members, which answers hold a send, where a held send
//! or a put-back write goes, whether it goes again, the backfill's kinds and
//! cap, the healed delete requests, the folder a deletion must not take, the
//! rounds and the snapshot's kind order.

use std::collections::HashMap;
use std::sync::Arc;

use aregoland_core::doors::LocalKey;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-index-sync.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
}

impl Rig {
    fn new(now: i64) -> Rig {
        let store = Arc::new(MemoryStore::default());
        let m = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(now) });
        Rig { m, store }
    }
    fn lay(&self, stores: &Value) {
        for (k, v) in stores.as_object().unwrap() {
            let key = LocalKey::known(k).unwrap_or_else(|| panic!("no key {k}"));
            match v.as_str() {
                Some(t) => self.store.put(&key, t.as_bytes()).unwrap(),
                None => self.store.remove(&key).unwrap(),
            }
        }
    }
    fn ask(&self, q: Value) -> Value {
        self.m.query(Card::Cloud, json!({ "houseIndex": q })).unwrap_or_else(|e| panic!("{q}: {e}"))
    }
}

fn steps(v: &Value) -> &Vec<Value> {
    v["steps"].as_array().unwrap()
}

fn step<'a>(v: &'a Value, name: &str) -> &'a Value {
    steps(v).iter().find(|s| s["name"] == name).unwrap_or_else(|| panic!("no step {name}"))
}

fn text(v: &Value) -> Value {
    if v.is_null() { Value::Null } else { Value::String(v.to_string()) }
}

/// The house record a step's house had (`null` = unknown here).
fn house<'a>(v: &'a Value, space: &str) -> &'a Value {
    &v["houses"][space]
}

/// `[to, op, kind, id, ts, answer, (records)]`
fn to(send: &Value) -> &str {
    send[0].as_str().unwrap()
}

#[test]
fn the_recipients_and_the_members() {
    let v = vectors();
    let r = Rig::new(v["now"].as_i64().unwrap());
    let me = v["me"].as_str().unwrap();
    for name in ["a request to the house", "a request to a house with a bent roster", "a request to an unknown house", "remove a folder: who holds what"] {
        let s = step(&v, name);
        let space = s["space"].as_str().unwrap();
        let got = r.ask(json!({ "q": "recipients", "space": text(house(&v, space)), "me": me }));
        let got: Vec<String> = got.as_array().unwrap().iter().map(|x| x.as_str().unwrap().to_string()).collect();
        // The sends fan out to a recipient's further devices and are sealed
        // in the order their lookups end: the same devices, in any order.
        let mut want = got.clone();
        for m in house(&v, space)["members"].as_array().into_iter().flatten() {
            if m["deviceId"].as_str().is_some_and(|d| got.iter().any(|g| g == d)) {
                for d in m["memberDevices"]["devices"].as_array().into_iter().flatten() {
                    want.push(d["deviceId"].as_str().unwrap().to_string());
                }
            }
        }
        let mut sent: Vec<String> = s["sends"].as_array().unwrap().iter().map(|x| to(x).to_string()).collect();
        want.sort();
        sent.sort();
        assert_eq!(want, sent, "recipients of {name}");
    }
    // A request answered with a snapshot iff its sender is a member — but
    // never to this device itself, and not when the message names another house.
    for s in steps(&v).iter().filter(|s| s["kind"] == "receive" && s["op"] == "request") {
        let name = s["name"].as_str().unwrap();
        let (space, sender) = (s["space"].as_str().unwrap(), s["sender"].as_str().unwrap());
        let member = r.ask(json!({ "q": "isMember", "space": text(house(&v, space)), "spaceId": space, "deviceId": sender })) == json!(true);
        let answered = !s["sends"].as_array().unwrap().is_empty();
        let expect = member && sender != me && s["messageSpace"] == s["space"];
        assert_eq!(answered, expect, "member check of {name}");
        if name == "a request from myself" || name == "a request whose message names another house" {
            assert!(member, "{name}: the sender is a member");
        }
    }
}

/// The web's held map, its entries in insertion order.
struct Held {
    key: String,
    to: String,
    ts: Value,
    since: f64,
    send: Value,
}

fn message_of(send: &Value, space: &str) -> Value {
    let op = send[1].as_str().unwrap();
    let mut m = json!({ "kind": "space-cloud-index", "op": op, "space_id": space, "record_kind": send[2], "ts": send[4] });
    if op == "remove" {
        m["record_id"] = send[3].clone();
    } else if op == "add" || op == "update" {
        m["record"] = json!({ "id": send[3] });
    }
    m
}

#[test]
fn the_held_sends_replayed() {
    let v = vectors();
    let me = v["me"].as_str().unwrap();
    let results = &v["results"];
    let mut held: Vec<Held> = Vec::new();
    let mut played = 0;
    // The held-send part of the run: from the first own removal to the empty flush.
    let all = steps(&v);
    let from = all.iter().position(|s| s["name"] == "remove a folder: who holds what").unwrap();
    let till = all.iter().position(|s| s["name"] == "nothing held").unwrap();
    for s in &all[from..=till] {
        let name = s["name"].as_str().unwrap();
        let r = Rig::new(s["now"].as_i64().unwrap());
        let now = s["now"].as_f64().unwrap();
        let space = s["space"].as_str().unwrap();
        // A send to a member's further device is the fan-out of the one to
        // the member (`sendSpaceSync`), never held on its own: left out.
        let further: Vec<Value> = house(&v, space)["members"].as_array().into_iter().flatten()
            .flat_map(|m| m["memberDevices"]["devices"].as_array().cloned().unwrap_or_default()).map(|d| d["deviceId"].clone()).collect();
        let sends: Vec<Value> = s["sends"].as_array().unwrap().iter().filter(|x| !further.contains(&x[0])).cloned().collect();
        let sends = &sends;
        // The houses as the step saw them: the one who left is gone.
        let mut h = house(&v, space).clone();
        if name == "a recipient left the house: dropped at the flush" {
            let net = v["net"].as_str().unwrap();
            h["members"] = Value::Array(h["members"].as_array().unwrap().iter().filter(|m| m["deviceId"] != net).cloned().collect());
        }
        let failed = |send: &Value| -> bool {
            let res = &results[send[5].as_str().map(str::to_string).unwrap_or_else(|| send[5].to_string())];
            r.ask(json!({ "q": "lineFailed", "result": text(res) })) == json!(true)
        };
        if s["kind"] == "flush" {
            // Every held send either goes again or is dropped (the core's);
            // a send that fails again is held anew, in the order it went.
            let mut going: Vec<Held> = Vec::new();
            for entry in held.drain(..) {
                let goes = r.ask(json!({ "q": "heldGoes", "since": entry.since, "now": now, "recipient": entry.to, "space": text(&h), "me": me }));
                if goes == json!(true) {
                    going.push(entry);
                }
            }
            assert_eq!(going.len(), sends.len(), "{name}: every flushed send");
            for sent in sends {
                let pos = going.iter().position(|e| e.to == to(sent) && e.send[3] == sent[3] && e.send[2] == sent[2] && e.ts == sent[4])
                    .unwrap_or_else(|| panic!("{name}: {sent} was not held"));
                let entry = going.remove(pos);
                if failed(sent) {
                    held.push(entry);
                }
            }
        } else {
            for send in sends {
                let msg = message_of(send, space);
                let key = r.ask(json!({ "q": "heldKey", "recipient": to(send), "message": text(&msg) }));
                let Some(key) = key.as_str().map(str::to_string) else { continue };
                if !failed(send) {
                    continue;
                }
                let list: Vec<Value> = held.iter().map(|x| json!([x.key, x.ts])).collect();
                let place = r.ask(json!({ "q": "holdPlace", "held": text(&Value::Array(list)), "key": key, "ts": text(&send[4]) }));
                if place["skip"] == json!(true) {
                    continue;
                }
                held.retain(|x| x.key != key);
                held.push(Held { key, to: to(send).to_string(), ts: send[4].clone(), since: now, send: send.clone() });
                for _ in 0..place["trim"].as_u64().unwrap() {
                    held.remove(0);
                }
            }
        }
        let mut counts: HashMap<String, u64> = HashMap::new();
        for x in &held {
            *counts.entry(x.to.clone()).or_default() += 1;
        }
        for (who, n) in s["held"].as_object().unwrap() {
            assert_eq!(counts.get(who).copied().unwrap_or(0), n.as_u64().unwrap(), "{name}: held for {who}");
        }
        assert_eq!(held.len() as u64, s["total"].as_u64().unwrap(), "{name}: held in all");
        played += 1;
    }
    assert!(played >= 14, "played {played}");
}

#[test]
fn the_backfill_and_the_healing() {
    let v = vectors();
    let r = Rig::new(v["now"].as_i64().unwrap());
    let p = r.ask(json!({ "q": "syncPolicy" }));
    let kinds: Vec<&str> = p["backfillKinds"].as_array().unwrap().iter().map(|k| k.as_str().unwrap()).collect();
    assert_eq!(kinds, ["folder", "file", "fileVersion", "fileDeleteRequest"]);
    // Of the own records of every kind, only these got a proof.
    for (kind, n) in step(&v, "backfill: the kinds with an author, mine only")["signed"].as_array().unwrap().iter().map(|x| (x[0].as_str().unwrap(), x[1].as_u64().unwrap())) {
        if n > 0 {
            assert!(kinds.contains(&kind), "{kind} signed");
        }
    }
    assert_eq!(step(&v, "backfill: the kinds with an author, mine only")["ret"], json!("31"));
    assert_eq!(step(&v, "backfill 520 more: 500 a run")["ret"], json!(p["backfillMax"].to_string()));
    assert_eq!(step(&v, "backfill again: the rest")["ret"], json!("20"));
    assert_eq!(p["backfillChunk"], json!(25));
    // The healing: from the stores before, the rewritten requests are what was sent and stored.
    let (me, page) = (v["profile"].as_str().unwrap(), v["me"].as_str().unwrap());
    for name in ["heal: my open requests under the page's id", "heal again: nothing left"] {
        let s = step(&v, name);
        let r = Rig::new(s["now"].as_i64().unwrap());
        r.lay(&s["before"]);
        let space = s["space"].as_str().unwrap();
        let healed: Vec<Value> = serde_json::from_str(r.ask(json!({ "q": "healRequests", "spaceId": space, "me": me, "page": page })).as_str().unwrap()).unwrap();
        let ids: Vec<&Value> = healed.iter().map(|h| &h["id"]).collect();
        let mut sent: Vec<&Value> = s["sends"].as_array().unwrap().iter().map(|x| &x[3]).collect();
        sent.dedup();
        assert_eq!(ids, sent, "{name}: the healed requests went out");
        for h in &healed {
            let line = format!("{}@{}:{}", h["id"].as_str().unwrap(), h["updatedAt"].as_str().unwrap(), h["requestedByDeviceId"].as_str().unwrap());
            assert!(s["index"]["fileDeleteRequest"].as_array().unwrap().iter().any(|x| x == &json!(line)), "{name}: {line} stored");
        }
    }
    let s = step(&v, "an unbound house: nothing to heal");
    assert!(s["sends"].as_array().unwrap().is_empty());
}

#[test]
fn a_folder_deletion_while_its_subtree_holds_files() {
    let v = vectors();
    let me = v["me"].as_str().unwrap();
    let founder = v["founder"].as_str().unwrap();
    // name → (kept, renewed, the snapshot to)
    let expect: [(&str, bool, bool, Option<&str>); 6] = [
        ("the top folder, a file deep below: kept, renewed, the deleter gets the snapshot", true, true, Some(founder)),
        ("the same old deletion again: nothing", false, false, None),
        ("a folder newer than the deletion: not this rule", false, false, None),
        ("an empty folder (a file of another house in it): taken", false, false, None),
        ("my own deletion holding a file: kept, no snapshot to me", true, true, None),
        ("a guest here: kept, not renewed", true, false, Some(founder)),
    ];
    for (name, kept, renewed, snap) in expect {
        let s = step(&v, name);
        let now = s["now"].as_i64().unwrap();
        let r = Rig::new(now);
        r.lay(&s["before"]);
        let space = s["space"].as_str().unwrap();
        let proof: Value = serde_json::from_str(s["deletion"].as_str().unwrap()).unwrap();
        let target = r.ask(json!({ "q": "deletionTarget", "proof": text(&proof), "spaceId": space, "now": now }));
        let at = target["at"].clone();
        let got = r.ask(json!({ "q": "folderKept", "proof": text(&proof), "at": at, "now": now, "spaceId": space, "me": me }));
        assert_eq!(!got.is_null(), kept, "{name}: kept");
        let id = proof["record_id"].as_str().unwrap();
        let after = s["index"]["folder"].as_array().unwrap().iter().find(|x| x.as_str().unwrap().starts_with(&format!("{id}@"))).cloned();
        if kept {
            assert!(after.is_some(), "{name}: the folder stays");
            let fresh: Value = serde_json::from_str(got["renewed"].as_str().unwrap()).unwrap();
            let stored = after.unwrap();
            let line = format!("{id}@{}", fresh["updatedAt"].as_str().unwrap());
            // The web signs it anew only where it may write (card 6).
            assert_eq!(stored == json!(line), renewed, "{name}: renewed");
            assert_eq!(got["snapshotTo"].as_str(), snap, "{name}: the snapshot's way");
            let snapshots = s["sends"].as_array().unwrap().iter().filter(|x| x[1] == "snapshot").count();
            assert_eq!(snapshots > 0, snap.is_some() && renewed, "{name}: a snapshot went out");
        }
    }
}

/// The adapter's put-back list with card 6 stood in: a write is unresolved
/// while its folder (a file's) or parent (a folder's) is not stored.
struct Deferred {
    kind: String,
    id: Value,
    at: f64,
    since: f64,
    rec: Value,
}

/// ISO `YYYY-MM-DDTHH:MM:SS.mmmZ` to milliseconds (the writer's stamps).
fn chrono_like(s: &str) -> f64 {
    let n = |a: usize, b: usize| s[a..b].parse::<i64>().unwrap();
    let (y, mo, d, h, mi, se, mss) = (n(0, 4), n(5, 7), n(8, 10), n(11, 13), n(14, 16), n(17, 19), n(20, 23));
    let days = {
        let (y, m) = if mo <= 2 { (y - 1, mo + 9) } else { (y, mo - 3) };
        let era = y.div_euclid(400);
        let yoe = y - era * 400;
        let doy = (153 * m + 2) / 5 + d - 1;
        let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
        era * 146_097 + doe - 719_468
    };
    (((days * 24 + h) * 60 + mi) * 60 + se) as f64 * 1000.0 + mss as f64
}

#[test]
fn the_writes_put_back_replayed() {
    let v = vectors();
    let all = steps(&v);
    let from = all.iter().position(|s| s["name"] == "a file before its folder: put back").unwrap();
    let r = Rig::new(v["now"].as_i64().unwrap());
    let p = r.ask(json!({ "q": "syncPolicy" }));
    let rounds = p["deferredRounds"].as_u64().unwrap();
    let order: Vec<String> = p["snapshotKinds"].as_array().unwrap().iter().map(|k| k.as_str().unwrap().to_string()).collect();
    // What this part stored: id → stamp.
    let mut stored: HashMap<String, String> = HashMap::new();
    let mut list: Vec<Deferred> = Vec::new();
    let resolved = |stored: &HashMap<String, String>, kind: &str, rec: &Value| -> bool {
        let need = if kind == "file" { &rec[2] } else if kind == "folder" { &rec[3] } else { &Value::Null };
        match need.as_str() {
            None => true,
            Some(f) => stored.contains_key(f),
        }
    };
    let mut played = 0;
    for s in &all[from..] {
        if s["kind"] != "receive" {
            continue;
        }
        let name = s["name"].as_str().unwrap();
        let now = s["now"].as_f64().unwrap();
        let r = Rig::new(s["now"].as_i64().unwrap());
        let mut recs: Vec<Value> = s["records"].as_array().unwrap().clone();
        if s["op"] == "snapshot" {
            recs.sort_by_key(|x| order.iter().position(|k| x[0] == json!(k)).unwrap_or(usize::MAX));
        }
        let save = |stored: &mut HashMap<String, String>, rec: &Value| {
            let id = rec[1].as_str().unwrap().to_string();
            let at = rec[4].as_str().unwrap().to_string();
            match stored.get(&id) {
                Some(old) if chrono_like(old) >= chrono_like(&at) => {}
                _ => {
                    stored.insert(id, at);
                }
            }
        };
        for rec in &recs {
            if rec[1].is_null() {
                continue;
            }
            let kind = rec[0].as_str().unwrap();
            if resolved(&stored, kind, rec) {
                save(&mut stored, rec);
                continue;
            }
            let row = |d: &Deferred| json!([d.kind, s["space"], d.id, d.at]);
            let entry = Deferred { kind: kind.into(), id: rec[1].clone(), at: chrono_like(rec[4].as_str().unwrap()), since: now, rec: rec.clone() };
            let held: Vec<Value> = list.iter().map(row).collect();
            let place = r.ask(json!({ "q": "deferPlace", "held": text(&Value::Array(held)), "entry": text(&row(&entry)) }));
            if place["skip"] == json!(true) {
                continue;
            }
            if let Some(i) = place["remove"].as_u64() {
                list.remove(i as usize);
            }
            list.push(entry);
            for _ in 0..place["trim"].as_u64().unwrap() {
                list.remove(0);
            }
        }
        // The drain, as the web runs it after every write message and snapshot.
        if s["op"] == "add" || s["op"] == "update" || s["op"] == "snapshot" {
            let mut round = 0;
            while round < rounds && !list.is_empty() {
                let mut progress = false;
                let ids: Vec<Value> = list.iter().map(|d| d.id.clone()).collect();
                for id in ids {
                    let Some(pos) = list.iter().position(|d| d.id == id) else { continue };
                    let goes = r.ask(json!({ "q": "deferGoes", "since": list[pos].since, "now": now }));
                    if goes != json!(true) {
                        list.remove(pos);
                        continue;
                    }
                    if !resolved(&stored, &list[pos].kind.clone(), &list[pos].rec.clone()) {
                        continue;
                    }
                    let d = list.remove(pos);
                    let before = stored.len();
                    let had = stored.get(d.id.as_str().unwrap()).cloned();
                    save(&mut stored, &d.rec);
                    if stored.len() != before || stored.get(d.id.as_str().unwrap()) != had.as_ref() {
                        progress = true;
                    }
                }
                if !progress {
                    break;
                }
                round += 1;
            }
        }
        // The index after the step, this part's records only.
        let index = &s["index"];
        for kind in ["folder", "file"] {
            match &index[kind] {
                Value::Array(lines) => {
                    for line in lines {
                        let l = line.as_str().unwrap();
                        let (id, at) = l.split_once('@').unwrap();
                        if !is_part(id) {
                            continue;
                        }
                        assert_eq!(stored.get(id).map(String::as_str), Some(at), "{name}: {id} stored");
                    }
                    let mine = stored.keys().filter(|k| is_part(k) && (kind == "folder") == k.starts_with("fo-")).count();
                    let there = lines.iter().filter(|l| is_part(l.as_str().unwrap().split_once('@').unwrap().0)).count();
                    assert_eq!(mine, there, "{name}: {kind}s of this part");
                }
                Value::Object(cap) => {
                    let mut caps: Vec<&String> = stored.keys().filter(|k| k.starts_with("f-cap-")).collect();
                    caps.sort();
                    assert_eq!(caps.len() as u64, cap["cap"].as_u64().unwrap(), "{name}: the capped files");
                    let first = cap["first"].as_str().map(|f| f.split_once('@').unwrap().0.to_string());
                    assert_eq!(caps.first().map(|c| c.to_string()), first, "{name}: the first capped file");
                }
                _ => panic!("{name}: index"),
            }
        }
        played += 1;
    }
    assert!(played >= 20, "played {played}");
}

/// The records this part of the run writes (the rest of the house is older).
fn is_part(id: &str) -> bool {
    ["f-late", "fo-late", "f-stale", "fo-stale", "f-edge", "fo-edge", "fo-snap", "f-snap", "fo-cap"].contains(&id) || id.starts_with("fo-chain-") || id.starts_with("f-cap-")
}
