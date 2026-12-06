//! The orphan sweep of chat media against the web app's vectors
//! (chat-media-sweep.json, 4933i part 4; writer
//! `scripts/native-shared/vectors/chat-media-sweep.ts`, written from
//! `chat-media.ts` before it ran on the core). Every step replays
//! `sweepOrphanedChatMedia` through card App's part `chatmediasweep` as the
//! adapter asks it — `due` over the marker's `Date.parse` (taken as recorded),
//! `reads` over the listed keys, `collect` over what they read, the orphan map
//! read, each origin with a source listed, `decide`, the deletion and the two
//! writes — with what the web read, listed, deleted and wrote, in the same
//! order. Where the web threw on a broken text it stopped reading there; the
//! adapter reads all texts `reads` names first (reads change nothing), so
//! there the web's calls are the start of the adapter's and the rest are
//! reads. Texts are compared as `JSON.stringify` writes them, so a lone
//! surrogate counts.

use std::sync::Arc;

use aregoland_core::js::JsObject;
use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const SWEEP_KEY: &str = "aregoland_chat_media_swept";
const ORPHAN_KEY: &str = "aregoland_chat_media_orphans";
const NOW: f64 = 1_792_584_000_000.0;

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/chat-media-sweep.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn core() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn obj(members: Vec<(&str, Jv)>) -> Jv {
    let mut o = JsObject::new();
    for (k, v) in members {
        o.set(k, v);
    }
    Jv::Obj(o)
}

fn ask(m: &AppModel, q: &str, a: Jv) -> Value {
    m.query(Card::App, json!({ "chatmediasweep": { "q": q, "a": a.text() } })).unwrap()
}

fn text_or_null(t: Option<&[u16]>) -> Jv {
    t.map(|t| Jv::Str(t.to_vec())).unwrap_or(Jv::Null)
}

fn call(parts: Vec<Jv>) -> Jv {
    Jv::Arr(parts)
}

struct Run<'a> {
    m: &'a AppModel,
    w: Jv,
    /// The recorded `Date.parse` calls, in order.
    parses: std::collections::VecDeque<Jv>,
    calls: Vec<Jv>,
}

impl Run<'_> {
    fn read(&mut self, key: &str) -> Option<Vec<u16>> {
        self.calls.push(call(vec![Jv::s("read"), Jv::s(key)]));
        let v = match key {
            SWEEP_KEY => self.w.get("marker"),
            ORPHAN_KEY => self.w.get("orphans"),
            _ => self.w.get("store").and_then(|s| s.get(key)),
        };
        v.and_then(Jv::as_str).map(<[u16]>::to_vec)
    }

    fn flag(&self, k: &str) -> bool {
        self.w.get(k).is_some_and(Jv::truthy)
    }

    /// `Err(name)` where the web threw.
    fn sweep(&mut self) -> Result<(), String> {
        let marker = self.read(SWEEP_KEY).unwrap_or_default();
        let rec = self.parses.pop_front().expect("a Date.parse the web did not make");
        let Jv::Arr(rec_parts) = &rec else { panic!("parse call") };
        assert_eq!(rec_parts[1], Jv::Str(marker), "Date.parse of another text");
        self.calls.push(rec.clone());
        let last = rec_parts[2].clone();
        if ask(self.m, "due", obj(vec![("last", last), ("now", Jv::Num(NOW))])) != json!(true) {
            return Ok(());
        }
        let keys: Vec<String> = match self.w.get("store") {
            Some(Jv::Obj(o)) => o.keys().map(str::to_string).collect(),
            _ => Vec::new(),
        };
        let keys_jv = Jv::Arr(keys.iter().map(|k| Jv::s(k)).collect());
        self.calls.push(call(vec![Jv::s("keys"), keys_jv.clone()]));
        let reads = ask(self.m, "reads", obj(vec![("keys", keys_jv.clone())]));
        let texts: Vec<Jv> = reads.as_array().unwrap().iter().map(|k| text_or_null(self.read(k.as_str().unwrap()).as_deref())).collect();
        let scan = ask(self.m, "collect", obj(vec![("keys", keys_jv), ("texts", Jv::Arr(texts))]));
        if let Some(t) = scan.get("throws") {
            return Err(t.as_str().unwrap().to_string());
        }
        let orphans = self.read(ORPHAN_KEY);
        let mut listed = Vec::new();
        for origin in scan["origins"].as_array().unwrap() {
            let origin = origin.as_str().unwrap();
            self.calls.push(call(vec![Jv::s("list"), Jv::s(origin)]));
            if self.flag("listFails") {
                return Err("Error".into());
            }
            let ids = self.w.get("metas").and_then(|m| m.get(origin)).cloned().unwrap_or(Jv::Arr(Vec::new()));
            listed.push(Jv::Arr(vec![Jv::s(origin), ids]));
        }
        let d = ask(
            self.m,
            "decide",
            obj(vec![
                ("now", Jv::Num(NOW)),
                ("seen", text_or_null(orphans.as_deref())),
                ("ids", Jv::s(scan["ids"].as_str().unwrap())),
                ("listed", Jv::Arr(listed)),
            ]),
        );
        let doomed = Jv::parse(d["doomed"].as_str().unwrap()).unwrap();
        let empty = matches!(&doomed, Jv::Arr(a) if a.is_empty());
        self.calls.push(call(vec![Jv::s("delete"), doomed]));
        if self.flag("deleteFails") && !empty {
            return Err("Error".into());
        }
        for w in d["writes"].as_array().unwrap() {
            self.calls.push(call(vec![Jv::s("write"), Jv::s(w[0].as_str().unwrap()), Jv::s(w[1].as_str().unwrap())]));
        }
        Ok(())
    }
}

#[test]
fn chat_media_sweep_matches_the_web() {
    let v = vectors();
    let steps = v["steps"].as_array().unwrap();
    assert!(steps.len() >= 190, "only {} steps", steps.len());
    let m = core();
    let (mut swept, mut thrown, mut fell) = (0, 0, 0);
    for step in steps {
        let name = step["name"].as_str().unwrap();
        let w = Jv::parse(step["world"].as_str().unwrap()).unwrap();
        let Jv::Arr(recorded) = Jv::parse(step["calls"].as_str().unwrap()).unwrap() else { panic!("{name}: calls") };
        let parses = recorded.iter().filter(|c| matches!(c, Jv::Arr(p) if p[0].is_str("parse"))).cloned().collect();
        let mut run = Run { m: &m, w, parses, calls: Vec::new() };
        let ret = run.sweep();
        let want: Vec<String> = recorded.iter().map(Jv::text).collect();
        let got: Vec<String> = run.calls.iter().map(Jv::text).collect();
        match (&ret, step["ret"].as_str()) {
            (Ok(()), None) => assert_eq!(got, want, "{name}"),
            (Err(e), Some(r)) if r == format!("throws {e}") => {
                assert!(got.len() >= want.len() && got[..want.len()] == want[..], "{name}: {got:?} vs {want:?}");
                assert!(got[want.len()..].iter().all(|c| c.starts_with("[\"read\"")), "{name}: more than reads after the web threw");
                thrown += 1;
            }
            (r, w) => panic!("{name}: core {r:?}, web {w:?}"),
        }
        swept += usize::from(want.iter().any(|c| c.contains(SWEEP_KEY) && c.starts_with("[\"write\"")));
        fell += usize::from(want.iter().any(|c| c.starts_with("[\"delete\",[\"")));
    }
    assert!(swept > 0 && thrown > 0 && fell > 0 && swept < steps.len());
}
