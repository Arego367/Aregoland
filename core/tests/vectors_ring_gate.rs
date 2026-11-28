//! Who may ring the locked device, against the web app's vectors
//! (ring-gate.json, 4932e; writer `scripts/native-shared/vectors/ring-gate.ts`,
//! written from `native-call-gate.ts` before it ran on the core). Every step
//! — the allowed rooms, the group rooms, the shell's payload, whether a call
//! may wake for a room — replays through card App's part `ringgate` over
//! the step's `world` as the adapter asks it: the facts of the contacts,
//! profile contacts, groups and members handed in, the pairs the core names
//! resolved by the writer's stand-in targets, the rooms united in order.

use std::sync::Arc;

use aregoland_core::jsv::jv::{lossy, Jv};
use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/ring-gate.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn core() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, q: &str, a: Jv) -> Value {
    m.query(Card::App, json!({ "ringgate": { "q": q, "a": a.text() } })).unwrap()
}

fn obj(members: Vec<(&str, Option<Jv>)>) -> Jv {
    let mut o = Jv::obj();
    for (k, v) in members {
        if let Some(v) = v {
            o.set(k, v);
        }
    }
    Jv::Obj(o)
}

/// `String(v)` for the ids the writer uses.
fn s(v: &Jv) -> String {
    match v {
        Jv::Str(u) => lossy(u),
        Jv::Num(n) => format!("{n}"),
        Jv::Null => "null".into(),
        Jv::Bool(b) => b.to_string(),
        other => other.text(),
    }
}

fn arr(v: Option<&Jv>) -> Vec<Jv> {
    match v {
        Some(Jv::Arr(l)) => l.clone(),
        _ => Vec::new(),
    }
}

struct W(Jv);

impl W {
    fn me(&self) -> Option<Jv> {
        self.0.get("me").cloned()
    }
    fn blocked(&self, id: Option<&Jv>) -> Jv {
        Jv::Bool(id.is_some_and(|id| arr(self.0.get("blocked")).iter().any(|b| b.strict_eq(id))))
    }
    /// `roomsOf(pairs)` with the writer's stand-in targets.
    fn rooms_of(&self, pairs: &Value) -> Vec<Jv> {
        let mut out: Vec<String> = Vec::new();
        let pairs: Vec<Jv> = match Jv::parse(pairs.as_str().unwrap()) {
            Some(Jv::Arr(l)) => l,
            _ => panic!("pairs"),
        };
        for p in pairs {
            let Jv::Arr(p) = p else { panic!("pair") };
            let (own, peer) = (s(&p[0]), s(&p[1]));
            let mut pair = [own.clone(), peer.clone()];
            pair.sort_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()));
            let mut rooms = vec![pair.join(":")];
            rooms.extend(arr(self.0.get("extra").and_then(|e| e.get(&format!("{own}|{peer}")))).iter().map(s));
            for r in rooms {
                if !out.contains(&r) {
                    out.push(r);
                }
            }
        }
        out.iter().map(|r| Jv::s(r)).collect()
    }
    fn rooms(&self, m: &AppModel) -> Vec<Jv> {
        let contacts: Vec<Jv> = arr(self.0.get("contacts")).iter().map(|c| obj(vec![("deviceId", c.get("deviceId").cloned()), ("blocked", Some(self.blocked(c.get("deviceId"))))])).collect();
        let keys = self.0.get("keys");
        let identities: Vec<Jv> = arr(self.0.get("identities"))
            .iter()
            .map(|c| {
                let own = c.get("identityId").and_then(|i| keys.and_then(|k| k.get(&s(i)))).cloned();
                obj(vec![("deviceId", c.get("deviceId").cloned()), ("blocked", Some(self.blocked(c.get("deviceId")))), ("own", own)])
            })
            .collect();
        let pairs = ask(m, "pairs", obj(vec![("me", self.me()), ("contacts", Some(Jv::Arr(contacts))), ("identities", Some(Jv::Arr(identities)))]));
        self.rooms_of(&pairs)
    }
    fn group_rooms(&self, m: &AppModel) -> Vec<Jv> {
        let ids = arr(self.0.get("groups"));
        let kreis: Vec<Jv> = ids.iter().map(|g| self.0.get("kreis").and_then(|k| k.get(&s(g))).cloned().unwrap_or(Jv::Null)).collect();
        let owners = ask(m, "owners", obj(vec![("me", self.me()), ("kreis", Some(Jv::Arr(kreis)))]));
        let owners = arr(Jv::parse(owners.as_str().unwrap()).as_ref());
        let mine = arr(self.0.get("mine"));
        let groups: Vec<Jv> = ids
            .iter()
            .enumerate()
            .map(|(i, g)| {
                let own = owners[i].clone();
                let is_mine = mine.iter().any(|x| s(x) == format!("{}|{}", s(g), s(&own)));
                let members: Vec<Jv> = arr(self.0.get("members").and_then(|mm| mm.get(&s(g)))).iter().map(|x| obj(vec![("deviceId", x.get("deviceId").cloned()), ("blocked", Some(self.blocked(x.get("deviceId"))))])).collect();
                obj(vec![("own", Some(own)), ("mine", Some(Jv::Bool(is_mine))), ("members", Some(Jv::Arr(members)))])
            })
            .collect();
        let pairs = ask(m, "groupPairs", obj(vec![("me", self.me()), ("groups", Some(Jv::Arr(groups)))]));
        self.rooms_of(&pairs)
    }
}

#[test]
fn every_step_as_the_web_took_it() {
    let doc = vectors();
    let steps = doc["steps"].as_array().unwrap();
    assert!(steps.len() >= 60);
    let m = core();
    let mut seen = std::collections::BTreeMap::<String, usize>::new();
    for st in steps {
        let name = st["name"].as_str().unwrap();
        let f = st["fn"].as_str().unwrap();
        let w = W(Jv::parse(st["world"].as_str().unwrap()).unwrap());
        let strangers = w.0.get("strangers").cloned();
        let got: String = match f {
            "rooms" => Jv::Arr(w.rooms(&m)).text(),
            "groupRooms" => Jv::Arr(w.group_rooms(&m)).text(),
            "payload" => {
                let t = ask(&m, "payload", obj(vec![("strangers", strangers), ("rooms", Some(Jv::Arr(w.rooms(&m)))), ("groupRooms", Some(Jv::Arr(w.group_rooms(&m))))]));
                Jv::s(t.as_str().unwrap()).text()
            }
            "allowed" => {
                let args = arr(Jv::parse(st["args"].as_str().unwrap()).as_ref());
                let room = args.first().cloned();
                let group = args.get(1).cloned().unwrap_or(Jv::Bool(false));
                let group_rooms = if group.truthy() { w.group_rooms(&m) } else { Vec::new() };
                let a = obj(vec![("strangers", strangers), ("room", room), ("groupRing", Some(group)), ("rooms", Some(Jv::Arr(w.rooms(&m)))), ("groupRooms", Some(Jv::Arr(group_rooms)))]);
                ask(&m, "allowed", a).to_string()
            }
            // 5444: the shells' half — the core's answer over the mirrored payload.
            "gate" => {
                let args = arr(Jv::parse(st["args"].as_str().unwrap()).as_ref());
                let p = Jv::parse(&lossy(args[0].as_str().unwrap())).unwrap();
                let a = obj(vec![("strangers", p.get("allowStrangers").cloned()), ("room", Some(args[1].clone())), ("groupRing", Some(args[2].clone())), ("rooms", p.get("rooms").cloned()), ("groupRooms", p.get("groupRooms").cloned())]);
                ask(&m, "allowed", a).to_string()
            }
            other => panic!("{name}: unknown fn {other}"),
        };
        assert_eq!(Some(got.as_str()), st["ret"].as_str(), "{name}");
        *seen.entry(f.to_string()).or_default() += 1;
    }
    assert_eq!(seen.len(), 5, "{seen:?}");
    assert!(seen["gate"] >= 30, "{seen:?}");
    assert!(seen["allowed"] >= 25, "{seen:?}");
}
