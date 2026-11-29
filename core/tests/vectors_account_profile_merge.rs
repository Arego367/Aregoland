//! The account card's profile merge part (cover 4455 piece 5459) against the
//! web app's vectors (account-profile-merge.json; writer
//! `scripts/native-shared/vectors/account-profile-merge.ts`, written before
//! the web asked the core): every step goes through card 2's JSON face as the
//! adapters (`identities/profile-merge-plan.ts`, `profile-merge.ts`) ask it.
//! The key classes and the union must be the web's answers; a stand merged is
//! replayed as the adapter runs it — the plan from the facts the step
//! recorded as handed in (`in`), then every key by its way over the store as
//! the web read it before (`before`): what is kept aside, unioned into the
//! page's key or the profile's own shopping list, converted, left or dropped
//! from the stand must give the web's report, and every store text the part
//! decides must be the bytes the web stored (`view`). What the conversions
//! hand to other modules (contacts, chat rows, requests, orders) lands in
//! those modules' stores, which their own vectors hold. A merge that threw a
//! `TypeError` must be refused by the core with one.

use std::collections::BTreeMap;
use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/account-profile-merge.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn model() -> AppModel {
    let cx = Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 1_792_584_000_000) };
    AppModel::new(cx)
}

struct Face {
    m: AppModel,
}

impl Face {
    fn ask(&self, q: &str, mut body: Value) -> Result<Value, CoreError> {
        body["q"] = json!(q);
        self.m.query(Card::Account, json!({ "profileMerge": body }))
    }
}

#[derive(Default, Debug, PartialEq)]
struct Report {
    merged: Vec<String>,
    converted: Vec<String>,
    kept_aside: Vec<String>,
    left: Vec<String>,
}

fn strings(v: &Value) -> Vec<String> {
    v.as_array().unwrap().iter().map(|s| s.as_str().unwrap().to_string()).collect()
}

/// The web's store as the adapter sees it, and the keys this part wrote.
struct Store {
    values: BTreeMap<String, Option<String>>,
    full: bool,
    written: Vec<String>,
}

impl Store {
    fn read(&self, k: &str) -> Option<String> {
        self.values.get(k).cloned().flatten()
    }

    fn write(&mut self, k: &str, v: String) -> bool {
        if self.full {
            return false;
        }
        self.values.insert(k.to_string(), Some(v));
        self.written.push(k.to_string());
        true
    }
}

struct Run<'a> {
    f: &'a Face,
    id: String,
    store: Store,
}

impl Run<'_> {
    fn kept_key(&self) -> String {
        format!("aregoland_profile_kept_{}", self.id)
    }

    fn stand_key(&self, key: &str) -> String {
        format!("__p_{}__{key}", self.id)
    }

    fn keep(&mut self, key: &str, raw: &str) -> Result<bool, CoreError> {
        let kk = self.kept_key();
        let kept = self.f.ask("keep", json!({ "kept": self.store.read(&kk), "key": key, "raw": raw }))?;
        Ok(self.store.write(&kk, kept.as_str().unwrap().to_string()))
    }

    /// `unionInto`: `None` = failed, else whether it was kept aside.
    fn union_into(&mut self, target: &str, key: &str, raw: &str) -> Result<Option<bool>, CoreError> {
        let u = self.f.ask("union", json!({ "main": self.store.read(target), "stand": raw }))?;
        if !self.store.write(target, u["raw"].as_str().unwrap().to_string()) {
            return Ok(None);
        }
        let conflict = u["conflict"].as_bool().unwrap();
        if conflict && !self.keep(key, raw)? {
            return Ok(None);
        }
        Ok(Some(conflict))
    }

    fn merge(&mut self, input: &Value) -> Result<Report, CoreError> {
        let keys = strings(&input["keys"]);
        let classes = strings(&input["classes"]);
        let plan = self.f.ask(
            "plan",
            json!({ "keys": keys, "separated": input["separated"], "classes": classes, "identity": input["identity"], "keysDevice": input["keysDevice"], "known": input["known"], "spaces": input["spaces"] }),
        )?;
        let mut report = Report::default();
        if plan.is_null() {
            report.left = keys;
            return Ok(report);
        }
        let device = plan["device"].as_str().unwrap().to_string();
        assert!(serde_json::from_str::<Value>(plan["bind"].as_str().unwrap()).unwrap().is_array());
        for step in plan["steps"].as_array().unwrap() {
            let key = step["key"].as_str().unwrap();
            let sk = self.stand_key(key);
            let Some(raw) = self.store.read(&sk) else { continue };
            let way = step["way"].as_str().unwrap();
            let done = match way {
                "left" => {
                    report.left.push(key.into());
                    continue;
                }
                "keep" => {
                    let d = self.keep(key, &raw)?;
                    if d {
                        report.kept_aside.push(key.into());
                    }
                    d
                }
                "union" => match self.union_into(key, key, &raw)? {
                    None => false,
                    Some(kept) => {
                        if kept { &mut report.kept_aside } else { &mut report.merged }.push(key.into());
                        true
                    }
                },
                "shared" => {
                    let s = self.f.ask("shared", json!({ "key": key, "raw": raw, "identity": self.id, "device": device }))?;
                    let raw2 = s["raw"].as_str().unwrap().to_string();
                    let d = match s["target"].as_str() {
                        Some(target) => {
                            let u = self.f.ask("union", json!({ "main": self.store.read(target), "stand": raw2 }))?;
                            self.store.write(target, u["raw"].as_str().unwrap().to_string()) && (!u["conflict"].as_bool().unwrap() || self.keep(key, &raw)?)
                        }
                        None => self.union_into(key, key, &raw2)?.is_some(),
                    };
                    if d {
                        report.converted.push(key.into());
                    }
                    d
                }
                "relation" => {
                    let mut body = json!({ "key": key, "raw": raw, "identity": self.id, "device": device, "shared": classes.iter().any(|c| c == "shared"), "now": input["now"] });
                    if key == "aregoland_contacts" {
                        body["categories"] = json!(self.store.read(&self.stand_key("aregoland_contact_categories")));
                    }
                    if key == "aregoland_chats" {
                        body["have"] = input["have"].clone();
                    }
                    let r = self.f.ask("relation", body)?;
                    let d = match r["do"].as_str().unwrap() {
                        "keep" => self.keep(key, &raw)?,
                        "union" => self.union_into(key, key, r["raw"].as_str().unwrap())?.is_some(),
                        "chats" => {
                            if let Some(w) = r["wait"].as_str() {
                                self.store.write(&sk, w.to_string());
                            }
                            r["done"].as_bool().unwrap()
                        }
                        // Another module's store takes it (its own vectors hold how).
                        "contacts" | "requests" | "declined" | "outbox" | "orders" | "ledger" | "asked" => !self.store.full,
                        other => panic!("relation way {other}"),
                    };
                    if d {
                        report.converted.push(key.into());
                    }
                    d
                }
                other => panic!("way {other}"),
            };
            if done {
                self.store.values.insert(sk, None);
            } else {
                report.left.push(key.into());
            }
        }
        Ok(report)
    }
}

fn store_of(v: &Value) -> BTreeMap<String, Option<String>> {
    v.as_object().unwrap().iter().map(|(k, v)| (k.clone(), v.as_str().map(str::to_string))).collect()
}

#[test]
fn every_step() {
    let doc = vectors();
    let f = Face { m: model() };
    let (mut classes, mut unions, mut merges, mut throws) = (0, 0, 0, 0);
    for sc in doc["scenarios"].as_array().unwrap() {
        let name = sc["name"].as_str().unwrap();
        let mut full = false;
        for (i, step) in sc["steps"].as_array().unwrap().iter().enumerate() {
            let at = format!("{name} #{i}");
            match step["op"].as_str().unwrap() {
                "seed" => {}
                "full" => full = step["on"].as_bool().unwrap(),
                "classify" => {
                    let c = f.ask("classify", json!({ "key": step["key"] })).unwrap();
                    assert_eq!(json!(c.to_string()), step["ret"], "{at}: class of {}", step["key"]);
                    classes += 1;
                }
                "union" => {
                    let u = f.ask("union", json!({ "main": step["main"], "stand": step["stand"] })).unwrap();
                    let want: Value = serde_json::from_str(step["ret"].as_str().unwrap()).unwrap();
                    assert_eq!(u, want, "{at}: union of {} and {}", step["main"], step["stand"]);
                    unions += 1;
                }
                "merge" => {
                    merges += 1;
                    let mut run = Run { f: &f, id: step["id"].as_str().unwrap().to_string(), store: Store { values: store_of(&step["before"]), full, written: Vec::new() } };
                    let got = run.merge(&step["in"]);
                    if step["ret"].is_object() {
                        assert_eq!(step["ret"]["throws"], json!("TypeError"), "{at}");
                        let e = got.expect_err(&format!("{at}: the web threw"));
                        assert!(format!("{e:?}").contains("TypeError: "), "{at}: {e:?}");
                        throws += 1;
                        continue;
                    }
                    let got = got.unwrap_or_else(|e| panic!("{at}: {e:?}"));
                    let ret: Value = serde_json::from_str(step["ret"].as_str().unwrap()).unwrap();
                    let want = Report { merged: strings(&ret["merged"]), converted: strings(&ret["converted"]), kept_aside: strings(&ret["keptAside"]), left: strings(&ret["left"]) };
                    assert_eq!(got, want, "{at}: the report");
                    if full {
                        continue;
                    }
                    let view = store_of(&step["view"]);
                    for k in &run.store.written {
                        assert_eq!(view.get(k).cloned().flatten(), run.store.read(k), "{at}: the stored {k}");
                    }
                    let prefix = format!("__p_{}__", run.id);
                    for (k, v) in run.store.values.iter().filter(|(k, _)| k.starts_with(&prefix)) {
                        assert_eq!(view.get(k).cloned().flatten(), v.clone(), "{at}: the stand's {k}");
                    }
                }
                other => panic!("{at}: op {other}"),
            }
        }
    }
    assert!(classes >= 200 && unions >= 60 && merges >= 40 && throws >= 10, "{classes} {unions} {merges} {throws}");
}
