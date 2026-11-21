//! Card 4's part `sync`, what becomes of a sibling's change (4928s), against
//! the web app's own run (`vectors/sync-incoming.json`, writer
//! `scripts/native-shared/vectors/sync-incoming.ts`): every answer replayed
//! through the JSON face as `sync-engine.ts` now drives it — the plan before
//! the pot is asked, the pot's check and write (a JSON list pot, a pot that
//! defers, an unknown pot, a store that refuses), the verdict after; the
//! removals with the local stamp; the travelling notes merged and the covered
//! local entries pruned — must leave the web's stored list and deletion
//! notes, tell the pot what the web told it, write the web's diagnostics line
//! and keep or raise the watermark as the web did; the export rows read from
//! the history the verdicts recorded.

use std::cell::RefCell;
use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::jsv::jv::{num_value, Jv};
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::transport::sync::json::{iso, parse_iso};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const POT: &str = "inc";
const DEFER: &str = "incd";

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/sync-incoming.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

struct Rig {
    m: RefCell<AppModel>,
    store: Arc<MemoryStore>,
    now: Arc<AtomicI64>,
}

impl Rig {
    fn ask(&self, q: Value) -> Value {
        self.m.borrow().query(Card::Account, json!({ "sync": q })).unwrap()
    }
    fn act(&self, a: Value) -> Value {
        self.m.borrow_mut().act(Card::Account, json!({ "sync": a })).unwrap()
    }
    fn text(&self, key: &aregoland_core::doors::LocalKey) -> Option<String> {
        self.store.get(key).unwrap().map(|b| String::from_utf8(b).unwrap())
    }
}

/// `tsMs`: `Date.parse(iso) || 0` of the forms the run holds.
fn ts(v: Option<&Jv>) -> f64 {
    match v {
        Some(Jv::Str(s)) => parse_iso(&String::from_utf16_lossy(s)).map(|n| n as f64).unwrap_or(0.0),
        _ => 0.0,
    }
}

/// `String(item.id ?? "")`.
fn id_of(item: &Jv) -> String {
    match item.get("id") {
        None | Some(Jv::Null) => String::new(),
        Some(Jv::Str(s)) => String::from_utf16_lossy(s),
        Some(Jv::Num(n)) => aregoland_core::js::js_num(*n),
        Some(v) => v.text(),
    }
}

/// `String(item.updatedAt ?? "")`.
fn updated_of(item: &Jv) -> String {
    match item.get("updatedAt") {
        Some(Jv::Str(s)) => String::from_utf16_lossy(s),
        _ => String::new(),
    }
}

/// The two registered pots as the platform holds them.
struct Pots {
    /// `readLocalList(STORE)`: what the page sees (a refused write lies on the shelf).
    inc: Vec<Jv>,
    /// What the store itself holds.
    stored: Option<String>,
    deferred: Vec<Jv>,
    full: bool,
    rejections: u32,
    /// A refused write lies on the store's shelf until a later write gets through (local-store, 1445).
    shelved: bool,
}

impl Pots {
    fn write(&mut self, list: Vec<Jv>) -> bool {
        let text = Jv::Arr(list.clone()).text();
        self.inc = list;
        if self.full {
            self.rejections += 1;
            self.shelved = true;
            return false;
        }
        self.shelved = false;
        self.stored = Some(text);
        true
    }
    /// `registerJsonArrayPot`'s `applyUpsert`.
    fn upsert(&mut self, item: &Jv) -> bool {
        let id = id_of(item);
        if id.is_empty() {
            return false;
        }
        let mut all = self.inc.clone();
        match all.iter().position(|x| id_of(x) == id) {
            Some(i) => {
                if ts(all[i].get("updatedAt")) >= ts(item.get("updatedAt")) {
                    return false;
                }
                all[i] = item.clone();
            }
            None => all.push(item.clone()),
        }
        self.write(all)
    }
    fn remove(&mut self, pot: &str, id: &str) -> bool {
        if pot == DEFER {
            let n = self.deferred.len();
            self.deferred.retain(|x| id_of(x) != id);
            return self.deferred.len() != n;
        }
        let next: Vec<Jv> = self.inc.iter().filter(|x| id_of(x) != id).cloned().collect();
        if next.len() == self.inc.len() {
            return false;
        }
        self.write(next)
    }
    fn list(&self, pot: &str) -> &[Jv] {
        if pot == DEFER { &self.deferred } else { &self.inc }
    }
}

#[test]
fn every_answer_as_the_web_took_it() {
    let v = vectors();
    let store = Arc::new(MemoryStore::new());
    let now = Arc::new(AtomicI64::new(0));
    let n = now.clone();
    let m = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) });
    let r = Rig { m: RefCell::new(m), store, now };
    let mut p = Pots { inc: vec![], stored: None, deferred: vec![], full: false, rejections: 0, shelved: false };
    let steps = v["steps"].as_array().unwrap();
    for (i, step) in steps.iter().enumerate() {
        let a = Jv::parse(step["args"].as_str().unwrap()).unwrap();
        let op = a.get("op").and_then(|o| o.as_str()).map(String::from_utf16_lossy).unwrap();
        let t = match a.get("now") { Some(Jv::Num(n)) => *n, _ => panic!() };
        r.now.store(t as i64, Ordering::SeqCst);
        let at = format!("step {i} ({op})");
        let mut lines: Vec<String> = vec![];
        let mut told: Vec<Value> = vec![];
        match op.as_str() {
            "local" => {
                let Some(Jv::Arr(list)) = a.get("list") else { panic!() };
                p.inc = list.clone();
                p.stored = Some(Jv::Arr(list.clone()).text());
            }
            "remove" => {
                let id = a.get("id").and_then(|x| x.as_str()).map(String::from_utf16_lossy).unwrap();
                let next: Vec<Jv> = p.inc.iter().filter(|x| id_of(x) != id).cloned().collect();
                p.inc = next.clone();
                p.stored = Some(Jv::Arr(next).text());
                r.act(json!({ "op": "mark", "pot": POT, "id": id, "at": t }));
                r.act(json!({ "op": "historyRecord", "pot": POT, "id": id, "origin": "Unknown", "deleted": t }));
            }
            "full" => p.full = matches!(a.get("value"), Some(Jv::Bool(true))),
            "state" => {
                let from = a.get("from").and_then(|x| x.as_str()).map(String::from_utf16_lossy).unwrap();
                let e = a.get("event").unwrap();
                let sender = match e.get("origin") { Some(Jv::Str(s)) => String::from_utf16_lossy(s), _ => String::new() };
                let mut missed: Vec<(String, f64)> = vec![];
                let mut note = |k: String| match missed.iter_mut().find(|(x, _)| *x == k) {
                    Some((_, n)) => *n += 1.0,
                    None => missed.push((k, 1.0)),
                };
                if let Some(tombs) = e.get("tombstones") {
                    r.act(json!({ "op": "merge", "incoming": tombs.text(), "allowed": null }));
                }
                let mut applied: Vec<(String, Vec<String>)> = vec![];
                let mut removed: Vec<(String, Vec<String>)> = vec![];
                let push = |list: &mut Vec<(String, Vec<String>)>, pot: &str, id: String| match list.iter_mut().find(|(x, _)| x == pot) {
                    Some((_, v)) => v.push(id),
                    None => list.push((pot.to_string(), vec![id])),
                };
                if let Some(Jv::Obj(pots)) = e.get("pots") {
                    for (pot, items) in pots.iter() {
                        let Jv::Arr(items) = items else { continue };
                        let known = pot == POT || pot == DEFER;
                        if !known {
                            if !items.is_empty() {
                                note(format!("{pot}: unbekannter Topf"));
                            }
                            continue;
                        }
                        for item in items {
                            let id = id_of(item);
                            let changed = e.get("changedAt").and_then(|c| c.get(pot)).and_then(|c| c.get(&id)).map(Jv::to_value);
                            let plan = r.ask(json!({ "q": "entryPlan", "pot": pot, "known": true, "id": if id.is_empty() { Value::Null } else { json!(id) }, "ts": ts(item.get("updatedAt")) }));
                            let verdict = if plan["go"] == json!(true) {
                                let accepted = !(pot == POT && item.get("bad").is_some_and(Jv::truthy));
                                let (mut ok, mut rejected, mut deferred) = (false, false, false);
                                if accepted {
                                    let before = p.rejections;
                                    if pot == DEFER {
                                        if item.get("defer").is_some_and(Jv::truthy) {
                                            deferred = true;
                                        } else {
                                            p.deferred.retain(|x| id_of(x) != id);
                                            p.deferred.push(item.clone());
                                            ok = true;
                                        }
                                    } else {
                                        ok = p.upsert(item);
                                    }
                                    rejected = p.rejections != before;
                                }
                                let mut d = json!({ "op": "entryDone", "pot": pot, "id": id, "origin": sender, "accepted": accepted, "rejected": rejected, "applied": ok, "deferred": deferred });
                                if let Some(c) = changed {
                                    d["changed"] = c;
                                }
                                r.act(d)
                            } else {
                                plan
                            };
                            match verdict["outcome"].as_str().unwrap() {
                                "applied" => push(&mut applied, pot, id),
                                "missed" => note(format!("{pot}: {}", verdict["why"].as_str().unwrap())),
                                _ => {}
                            }
                        }
                    }
                }
                if let Some(Jv::Obj(rm)) = e.get("removes") {
                    for (pot, entries) in rm.iter() {
                        let Jv::Arr(entries) = entries else { continue };
                        for en in entries {
                            let Some(Jv::Str(id)) = en.get("id") else { continue };
                            let id = String::from_utf16_lossy(id);
                            // `clampFutureMs(Number(e.at) || Date.now())`
                            let ms = match en.get("at") { Some(Jv::Num(n)) if *n != 0.0 => *n, _ => t };
                            let at_ms = r.ask(json!({ "q": "clampMs", "ms": ms })).as_f64().unwrap();
                            let known = pot == POT || pot == DEFER;
                            let mut start = json!({ "op": "removalStart", "pot": pot, "known": known, "id": id, "at": at_ms });
                            if known {
                                if let Some(local) = p.list(pot).iter().find(|x| id_of(x) == id) {
                                    start["localTs"] = json!(ts(local.get("updatedAt")));
                                }
                            }
                            let before = p.rejections;
                            let s = r.act(start);
                            let verdict = if s["go"] == json!(true) {
                                let ok = p.remove(pot, &id);
                                r.act(json!({ "op": "removalDone", "pot": pot, "id": id, "origin": sender, "at": at_ms, "rejected": p.rejections != before, "removed": ok }))
                            } else {
                                s
                            };
                            match verdict["outcome"].as_str().unwrap() {
                                "applied" => push(&mut removed, pot, id),
                                "missed" => note(format!("{pot}: {}", verdict["why"].as_str().unwrap())),
                                _ => {}
                            }
                        }
                    }
                }
                if e.get("full").is_some_and(Jv::truthy) {
                    for pot in [POT, DEFER] {
                        let items: Vec<Value> = p.list(pot).iter().map(|x| json!([id_of(x), ts(x.get("updatedAt"))])).collect();
                        let ids: Vec<String> = p.list(pot).iter().map(id_of).collect();
                        for k in r.ask(json!({ "q": "pruneIds", "pot": pot, "items": items })).as_array().unwrap() {
                            let id = ids[k.as_u64().unwrap() as usize].clone();
                            if p.remove(pot, &id) {
                                push(&mut removed, pot, id);
                            }
                        }
                    }
                }
                // Only the JSON list pot has an `afterApply`.
                let ap: Vec<String> = applied.iter().find(|(x, _)| x == POT).map(|(_, v)| v.clone()).unwrap_or_default();
                let rm: Vec<String> = removed.iter().find(|(x, _)| x == POT).map(|(_, v)| v.clone()).unwrap_or_default();
                if !ap.is_empty() || !rm.is_empty() {
                    told.push(json!({ "pot": POT, "applied": ap, "removed": rm }));
                }
                // With room again, the run's writes take the shelf along.
                if !p.full && p.shelved {
                    p.stored = Some(Jv::Arr(p.inc.clone()).text());
                    p.shelved = false;
                }
                let n: f64 = missed.iter().map(|(_, n)| n).sum();
                let device = from != "cloud" && from != "nest";
                if n > 0.0 {
                    let text = r.ask(json!({ "q": "missedText", "entries": missed.iter().map(|(k, n)| json!([k, n])).collect::<Vec<_>>() }));
                    lines.push(format!("state ← device unvollständig | {} nicht übernommen ({}), Merker bleibt", aregoland_core::js::js_num(n), text.as_str().unwrap()));
                } else if device {
                    if let Some(Jv::Num(seq)) = e.get("maxSeq") {
                        r.act(json!({ "op": "peerSeqRaise", "peer": from, "seq": seq }));
                    }
                }
            }
            other => panic!("unknown op {other}"),
        }
        assert_eq!(json!(p.stored), step["stored"], "{at}: stored list");
        assert_eq!(json!(Jv::Arr(p.deferred.clone()).text()), step["deferred"], "{at}: the deferring pot");
        assert_eq!(json!(r.text(&keys::AREGOLAND_SYNC_TOMBSTONES)), step["tombstones"], "{at}: deletion notes");
        assert_eq!(json!(r.text(&keys::AREGOLAND_SYNC_PEER_SEQ)), step["peers"], "{at}: watermarks");
        assert_eq!(json!(told), step["told"], "{at}: what the pot was told");
        assert_eq!(json!(lines), step["lines"], "{at}: diagnostics");
        // The export (always the full one here: since lies before the horizon).
        let h = r.ask(json!({ "q": "historySince", "since": null }));
        assert_eq!(h["full"], json!(true));
        let mut rows = vec![];
        for pot in [POT, DEFER] {
            let origins = r.ask(json!({ "q": "historyOrigins", "pot": pot }));
            for item in p.list(pot) {
                let id = id_of(item);
                if id.is_empty() {
                    continue;
                }
                let mut c = json!({ "pot": pot, "id": id, "op": "upsert", "updatedAt": updated_of(item) });
                if let Some(o) = origins.get(&id) {
                    c["origin"] = o.clone();
                }
                rows.push(c);
            }
            let bundle = r.ask(json!({ "q": "export", "pots": [pot] }));
            if let Some(Jv::Obj(notes)) = Jv::parse(bundle.as_str().unwrap()).unwrap().get(pot) {
                for (id, t) in notes.iter() {
                    let Jv::Num(t) = t else { panic!() };
                    rows.push(json!({ "pot": pot, "id": id, "op": "remove", "updatedAt": iso(*t as i64), "deletedAt": num_value(*t) }));
                }
            }
        }
        assert_eq!(json!(rows), step["rows"], "{at}: export rows");
    }
    assert!(steps.len() >= 12);
}
