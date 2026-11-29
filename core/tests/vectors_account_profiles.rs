//! The account card's profiles part (cover 4455 piece 5460) against the web
//! app's vectors (account-profiles.json; writer
//! `scripts/native-shared/vectors/account-profiles.ts`, written before the
//! web asked the core): every step is replayed through card 2's JSON face as
//! the adapter (`src/app/lib/profiles.ts`) asks it, over the store as the web
//! read it before (`before`, in the store's key order `keys`). The answers
//! must be the web's (`ret`), and every store text the part decides — the
//! list, the marker, the row copies, the stands moved, joined or dropped, the
//! records and keys the registry and key store were handed — must be the bytes
//! the web stored (`view`). What the registry makes of a record is card 2's
//! `identityRegistry`, asked here as the registry asks it. A step that threw
//! must throw the same (the core's `TypeError` as one).

use std::collections::BTreeMap;
use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/account-profiles.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn model() -> AppModel {
    let cx = Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 1_792_584_000_000) };
    AppModel::new(cx)
}

const PROFILES: &str = "aregoland_profiles";
const ACTIVE: &str = "aregoland_active_profile_id";
const SELF_META: &str = "aregoland_profile_self_meta";
const IDENTITIES: &str = "aregoland_identities";
const OWNED: [&str; 3] = ["aregoland_identity_contacts", "aregoland_identities", "aregoland_identity_bindings"];
const PREFIXES: [&str; 4] = ["aregoland_identity_keys_", "aregoland_identity_mls_pool_", "aregoland_identity_signal_bundle_", "aregoland_identity_session_token_"];

struct Face {
    m: AppModel,
}

impl Face {
    fn ask(&self, q: &str, mut body: Value) -> Result<Value, CoreError> {
        body["q"] = json!(q);
        self.m.query(Card::Account, json!({ "profiles": body }))
    }

    fn ok(&self, q: &str, body: Value) -> Value {
        self.ask(q, body).unwrap_or_else(|e| panic!("{q}: {e:?}"))
    }

    fn registry(&self, q: &str, mut body: Value) -> Value {
        body["q"] = json!(q);
        self.m.query(Card::Account, json!({ "identityRegistry": body })).unwrap()
    }
}

/// `new Date(ms).toISOString()`.
fn iso(ms: i64) -> String {
    let (days, rem) = (ms.div_euclid(86_400_000), ms.rem_euclid(86_400_000));
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!("{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}.{:03}Z", rem / 3_600_000, rem / 60_000 % 60, rem / 1000 % 60, rem % 1000)
}

/// The web's store as the adapter sees it, and the keys this part wrote.
struct Store {
    values: BTreeMap<String, String>,
    order: Vec<String>,
    full: bool,
    touched: Vec<String>,
}

impl Store {
    fn get(&self, k: &str) -> Option<String> {
        self.values.get(k).cloned()
    }

    fn opt(&self, k: &str) -> Value {
        json!(self.get(k))
    }

    fn write(&mut self, k: &str, v: &str) -> bool {
        self.touched.push(k.to_string());
        if self.full {
            return false;
        }
        if !self.values.contains_key(k) {
            self.order.push(k.to_string());
        }
        self.values.insert(k.to_string(), v.to_string());
        true
    }

    fn remove(&mut self, k: &str) {
        self.touched.push(k.to_string());
        self.values.remove(k);
        self.order.retain(|x| x != k);
    }

    fn keys(&self) -> Vec<String> {
        self.order.clone()
    }

    /// The registry's `stored(IDENTITIES_KEY)`: the list, or `[]`.
    fn identities(&self) -> String {
        match self.get(IDENTITIES) {
            Some(t) if serde_json::from_str::<Value>(&t).is_ok_and(|v| v.is_array()) => t,
            _ => "[]".into(),
        }
    }

    /// `writeIdentities`: an empty list goes.
    fn write_identities(&mut self, t: &str) -> bool {
        if t == "[]" {
            self.remove(IDENTITIES);
            return true;
        }
        self.write(IDENTITIES, t)
    }
}

struct Run<'a> {
    f: &'a Face,
    s: Store,
    now: String,
}

fn text(v: &Value) -> String {
    v.as_str().unwrap_or_else(|| panic!("no text: {v}")).to_string()
}

impl Run<'_> {
    fn active(&self) -> Value {
        self.s.opt(ACTIVE)
    }

    /// `listProfiles`.
    fn list(&mut self) -> String {
        let out = self.f.ok("list", json!({ "raw": self.s.opt(PROFILES) }));
        if let Some(w) = out["write"].as_str() {
            self.s.write(PROFILES, w);
        }
        text(&out["list"])
    }

    fn at(&self, id: &Value, key: &str) -> String {
        text(&self.f.ok("at", json!({ "id": id, "active": self.active(), "key": key })))
    }

    fn al_id(&self, id: &Value) -> Value {
        let k = self.at(id, "aregoland_al_id");
        self.f.ok("alId", json!({ "raw": self.s.opt(&k) }))
    }

    fn stand_facts(&self, ids: &[String]) -> Value {
        json!(ids
            .iter()
            .map(|id| json!({ "id": id, "identity": self.s.opt(&format!("__p_{id}__aregoland_identity")), "own": self.s.opt(&format!("__p_{id}__{SELF_META}")) }))
            .collect::<Vec<_>>())
    }

    fn orphans(&mut self) -> Result<String, CoreError> {
        let list = self.list();
        let ids: Vec<String> = serde_json::from_value(self.f.ok("standIds", json!({ "keys": self.s.keys() }))).unwrap();
        let out = self.f.ask("orphans", json!({ "list": list, "stands": self.stand_facts(&ids), "now": self.now }))?;
        Ok(text(&out))
    }

    /// `syncIdentityRegistry`, the registry and key store as the step's facts held them.
    fn sync(&mut self, facts: &Value) -> Result<(), CoreError> {
        let listed: Vec<Value> = serde_json::from_str(&self.list()).unwrap();
        let orphans: Vec<Value> = serde_json::from_str(&self.orphans()?).unwrap();
        for meta in listed.iter().chain(orphans.iter()) {
            let id = meta.get("id").cloned().unwrap_or(Value::Null);
            let fact = &facts[aregoland_core::js::js_string(&id).as_str()];
            let read = |r: &Self, k: &str| r.s.opt(&r.at(&id, k));
            let out = self.f.ok(
                "adopt",
                json!({
                    "meta": meta.to_string_js(), "record": fact["record"], "keys": fact["keys"], "alId": self.al_id(&id),
                    "identity": read(self, "aregoland_identity"), "profile": read(self, "aregoland_profile"), "eudi": read(self, "aregoland_eudi_hash"),
                    "secret": read(self, "aregoland_account_secret"), "accountKey": read(self, "aregoland_account_key"),
                }),
            );
            if let Some(put) = out["put"].as_str() {
                let list = self.f.registry("put", json!({ "list": self.s.identities(), "record": put, "order": out["order"], "keep": false, "now": self.now }));
                self.s.write_identities(&text(&list));
            }
            if let Some(keys) = out["keys"].as_str() {
                let k: Value = serde_json::from_str(keys).unwrap();
                let name = format!("aregoland_identity_keys_{}", k.get("identityId").map_or("undefined".into(), aregoland_core::js::js_string));
                self.s.write(&name, keys);
            }
        }
        Ok(())
    }

    fn mirror(&mut self, meta: &str) {
        let at = self.f.ok("mirror", json!({ "meta": meta, "active": self.active() }));
        if at["active"] == json!(true) {
            self.s.write(SELF_META, meta);
        } else if self.s.get(at["check"].as_str().unwrap()).is_some() {
            self.s.write(at["key"].as_str().unwrap(), meta);
        }
    }

    /// `moveAll`: every copy lands before its source goes.
    fn move_all(&mut self, moves: &Value) -> bool {
        for m in moves.as_array().unwrap() {
            let (from, to) = (m[0].as_str().unwrap(), m[1].as_str().unwrap());
            let Some(v) = self.s.get(from) else { continue };
            if !self.s.write(to, &v) {
                return false;
            }
            self.s.remove(from);
        }
        true
    }

    fn moves(&self, dir: &str, id: &str) -> Value {
        self.f.ok("moves", json!({ "dir": dir, "id": id, "keys": self.s.keys(), "owned": OWNED, "prefixes": PREFIXES }))
    }

    fn forget(&mut self, id: &str) {
        let stand = self.f.ok("forget", json!({ "keys": self.s.keys(), "id": id, "active": self.active() }));
        let Some(stand) = stand.as_array() else { return };
        for k in stand {
            self.s.remove(k.as_str().unwrap());
        }
        let list = self.list();
        let next = self.f.ok("without", json!({ "list": list, "id": id }));
        self.s.write(PROFILES, &text(&next));
    }
}

trait JsText {
    fn to_string_js(&self) -> String;
}

impl JsText for Value {
    /// The entry as the adapter hands it (`JSON.stringify` of the parsed entry).
    fn to_string_js(&self) -> String {
        serde_json::to_string(self).unwrap()
    }
}

/// What the step says the web answered: `Ok(ret text)` or `Err(message)`.
fn web(step: &Value) -> Result<String, String> {
    let ret = step["ret"].as_str().unwrap();
    // A lone surrogate is no serde text — such an answer is no throw.
    let Ok(v) = serde_json::from_str::<Value>(ret) else { return Ok(ret.to_string()) };
    match v.get("throws") {
        Some(_) if v.get("message").is_some() && v.as_object().unwrap().len() == 2 => Err(v["message"].as_str().unwrap().to_string()),
        _ => Ok(ret.to_string()),
    }
}

fn store_of(v: &Value, order: &Value) -> Store {
    let values: BTreeMap<String, String> = v.as_object().unwrap().iter().filter_map(|(k, v)| v.as_str().map(|s| (k.clone(), s.to_string()))).collect();
    let order = order.as_array().unwrap().iter().map(|k| k.as_str().unwrap().to_string()).filter(|k| values.contains_key(k)).collect();
    Store { values, order, full: false, touched: Vec::new() }
}

#[test]
fn every_step() {
    let doc = vectors();
    let f = Face { m: model() };
    let mut count: BTreeMap<String, usize> = BTreeMap::new();
    for sc in doc["scenarios"].as_array().unwrap() {
        let name = sc["name"].as_str().unwrap();
        let mut full = false;
        for (i, step) in sc["steps"].as_array().unwrap().iter().enumerate() {
            let at = format!("{name} #{i}");
            let op = step["op"].as_str().unwrap();
            match op {
                "seed" => continue,
                "full" => {
                    full = step["on"].as_bool().unwrap();
                    continue;
                }
                _ => {}
            }
            *count.entry(op.to_string()).or_default() += 1;
            let mut s = store_of(&step["before"], &step["keys"]);
            s.full = full;
            let mut r = Run { f: &f, s, now: iso(step["now"].as_i64().unwrap()) };
            let want = web(step);
            let got: Result<String, String> = match op {
                "list" => Ok(r.list()),
                "alId" => Ok(r.al_id(&step["id"]).to_string()),
                "ensure" => {
                    let list = r.list();
                    let start = f.ok("ensure", json!({ "list": list, "current": step["current"], "own": r.s.opt(SELF_META), "now": r.now }));
                    match start["do"].as_str().unwrap() {
                        "list" => {
                            r.sync(&step["in"]["facts"]).unwrap();
                            Ok(list)
                        }
                        "none" => Ok("[]".into()),
                        _ => {
                            let meta = text(&start["meta"]);
                            r.s.write(PROFILES, &format!("[{meta}]"));
                            let id: Value = serde_json::from_str(&meta).unwrap();
                            r.s.write(ACTIVE, id["id"].as_str().unwrap());
                            r.sync(&step["in"]["facts"]).unwrap();
                            Ok(format!("[{meta}]"))
                        }
                    }
                }
                "sync" => r.sync(&step["in"]["facts"]).map(|_| "null".into()).map_err(|e| format!("{e:?}")),
                "stands" => {
                    let ids = f.ok("standIds", json!({ "keys": r.s.keys() }));
                    match r.orphans() {
                        Ok(o) => Ok(format!("{{\"ids\":{ids},\"orphans\":{o}}}")),
                        Err(e) => Err(format!("{e:?}")),
                    }
                }
                "switch" => {
                    let target = step["target"].as_str().unwrap();
                    let active = r.s.get(ACTIVE);
                    let stand = r.stand_facts(&[target.to_string()]);
                    let list = r.list();
                    match f.ask("switch", json!({ "list": list, "active": active, "target": target, "identity": stand[0]["identity"], "own": stand[0]["own"], "now": r.now })) {
                        Err(e) => Err(format!("{e:?}")),
                        Ok(plan) if plan["unknown"] == json!(true) => Err("unknown_profile".into()),
                        Ok(plan) => (|| {
                            if let Some(l) = plan["list"].as_str() {
                                if !r.s.write(PROFILES, l) {
                                    return Err("profile_storage_full".to_string());
                                }
                            }
                            if plan["move"] == json!(true) {
                                let a = active.unwrap();
                                let list = r.list();
                                if let Some(m) = f.ok("self", json!({ "list": list, "id": a })).as_str() {
                                    r.s.write(SELF_META, m);
                                }
                                let out = r.moves("out", &a);
                                if !r.move_all(&out) {
                                    return Err("profile_storage_full".into());
                                }
                                let into = r.moves("in", target);
                                if !r.move_all(&into) || !r.s.write(ACTIVE, target) {
                                    return Err("profile_storage_full".into());
                                }
                                return Ok("null".into());
                            }
                            if !r.s.write(ACTIVE, target) {
                                return Err("profile_storage_full".into());
                            }
                            Ok("null".into())
                        })(),
                    }
                }
                "join" => {
                    let list = r.list();
                    let p = &step["p"];
                    let plan = f.ok("join", json!({ "list": list, "active": r.active(), "p": step["pText"], "now": r.now }));
                    if plan.is_null() {
                        Ok("false".into())
                    } else {
                        let id = p["identityId"].as_str().unwrap();
                        let mut ok = true;
                        for w in plan["writes"].as_array().unwrap() {
                            if !r.s.write(&format!("__p_{id}__{}", w[0].as_str().unwrap()), w[1].as_str().unwrap()) {
                                ok = false;
                                break;
                            }
                        }
                        Ok((ok && r.s.write(PROFILES, plan["list"].as_str().unwrap())).to_string())
                    }
                }
                "main" => {
                    let list = r.list();
                    match f.ok("main", json!({ "list": list, "active": r.active() })).as_str() {
                        None => Ok("null".into()),
                        Some(k) => Ok(f.ok("mainIdentity", json!({ "raw": r.s.opt(k) })).as_str().unwrap_or("null").to_string()),
                    }
                }
                "secret" => {
                    let id = step["id"].as_str().unwrap();
                    let way = f.ok("secret", json!({ "id": id, "active": r.active(), "identity": r.s.opt(&format!("__p_{id}__aregoland_identity")), "have": r.s.opt(&format!("__p_{id}__aregoland_account_secret")) }));
                    Ok(if way.is_null() {
                        "null".into()
                    } else if let Some(g) = way["give"].as_str() {
                        json!(g).to_string()
                    } else if r.s.write(&format!("__p_{id}__aregoland_account_secret"), "made-secret") {
                        "\"made-secret\"".into()
                    } else {
                        "null".into()
                    })
                }
                "follow" => {
                    let (prev, next) = (step["prev"].as_str().unwrap(), step["next"].as_str().unwrap());
                    if prev.is_empty() || next.is_empty() || prev == next {
                        Ok("false".into())
                    } else {
                        let active = r.s.get(ACTIVE);
                        let list = r.list();
                        let record = active.as_ref().and_then(|a| step["in"]["facts"][a.as_str()]["record"].as_str().map(str::to_string));
                        let plan = f.ok("follow", json!({ "list": list, "active": active, "previous": prev, "next": next, "record": record }));
                        if plan.is_null() || !r.s.write(PROFILES, plan["list"].as_str().unwrap()) {
                            Ok("false".into())
                        } else {
                            r.mirror(plan["meta"].as_str().unwrap());
                            if let Some(ids) = plan["deviceIds"].as_str() {
                                let change = format!("{{\"deviceIds\":{ids}}}");
                                let next = f.registry("update", json!({ "list": r.s.identities(), "id": active, "change": change, "order": ["deviceIds"], "now": r.now }));
                                if let Some(l) = next.as_str() {
                                    r.s.write_identities(l);
                                }
                            }
                            Ok("true".into())
                        }
                    }
                }
                "forget" => {
                    r.forget(step["id"].as_str().unwrap());
                    Ok("null".into())
                }
                "hidden" => {
                    let list = r.list();
                    let next = f.ok("hidden", json!({ "list": list, "id": step["id"], "hidden": step["hidden"] }));
                    if let (Some(l), Some(m)) = (next["list"].as_str(), next["meta"].as_str()) {
                        r.s.write(PROFILES, l);
                        r.mirror(m);
                    }
                    Ok("null".into())
                }
                "create" => {
                    let sent = step["sent"].as_array().unwrap();
                    let id = sent[0]["body"]["new_device_id"].as_str().unwrap();
                    let answer = &step["answers"][0];
                    if answer == "throw" {
                        Err("Failed to fetch".into())
                    } else if answer["status"].as_i64() != Some(200) {
                        Err("server_separate_failed".into())
                    } else {
                        let body = answer["body"].as_str().map_or_else(|| Some(answer["body"].to_string()), |s| serde_json::from_str::<Value>(s).ok().map(|v| v.to_string()));
                        let made = f.ok("created", json!({ "name": step["name"], "id": id, "body": body, "now": r.now }));
                        let keys_ok = r.s.write(&format!("aregoland_identity_keys_{id}"), "keys");
                        let rec = text(&made["record"]);
                        let order = ["id", "deviceIds", "alId", "nickname", "avatar", "createdAt", "hidden"];
                        let record_ok = keys_ok && {
                            let list = f.registry("put", json!({ "list": r.s.identities(), "record": rec, "order": order, "keep": false, "now": r.now }));
                            r.s.write_identities(&text(&list))
                        };
                        let previous = r.list();
                        if !record_ok || !r.s.write(PROFILES, &text(&f.ok("append", json!({ "list": previous, "meta": made["meta"] })))) {
                            Err("profile_storage_full".into())
                        } else {
                            Ok(text(&made["meta"]))
                        }
                    }
                }
                "delete" => {
                    let id = step["id"].as_str().unwrap();
                    let list = r.list();
                    let way = f.ok("delete", json!({ "list": list, "active": r.active(), "id": id }));
                    match way["do"].as_str().unwrap() {
                        "none" => Ok("null".into()),
                        "active" => Err("cannot_delete_active_profile".into()),
                        _ => {
                            let sent = step["sent"].as_array().unwrap();
                            assert_eq!(sent[0]["body"]["target_device_id"], way["deviceId"], "{at}: the unlinked device");
                            let a = &step["answers"][0];
                            let gone = a != "throw" && (a["status"] == json!(200) || (a["status"] == json!(404) && a["body"]["error"] == json!("target_not_linked")));
                            if gone {
                                r.forget(id);
                                Ok("null".into())
                            } else {
                                Err("server_unlink_failed".into())
                            }
                        }
                    }
                }
                other => panic!("{at}: op {other}"),
            };
            match (&want, &got) {
                (Ok(w), Ok(g)) => assert_eq!(g, w, "{at}: the answer"),
                (Err(w), Err(g)) => assert!(g.contains(w.as_str()), "{at}: threw {g}, the web {w}"),
                _ => panic!("{at}: the web {want:?}, the core {got:?}"),
            }
            if full {
                continue;
            }
            // Every key this part decided lies as the web stored it.
            let view = &step["view"];
            for k in &r.s.touched {
                if op == "create" && k.starts_with("aregoland_identity_keys_") {
                    continue;
                }
                assert_eq!(view[k.as_str()].as_str().map(str::to_string), r.s.get(k), "{at}: the stored {k}");
            }
            if op == "switch" || op == "forget" || op == "join" {
                for (k, v) in view.as_object().unwrap() {
                    if k.starts_with("__p_") || k.starts_with("aregoland_") && !k.starts_with("aregoland_identit") && !k.starts_with("aregoland_chat") {
                        assert_eq!(v.as_str().map(str::to_string), r.s.get(k), "{at}: the store's {k}");
                    }
                }
            }
        }
    }
    let n = |op: &str| count.get(op).copied().unwrap_or(0);
    assert!(n("list") >= 25 && n("sync") >= 10 && n("switch") >= 12 && n("create") >= 6 && n("delete") >= 9, "{count:?}");
}
