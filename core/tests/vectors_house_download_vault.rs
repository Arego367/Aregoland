//! House cloud, slice f, against the web app's vectors
//! (house-download-vault.json, 4015f; writer
//! `scripts/native-shared/vectors/house-download-vault.ts`, written before the
//! web ran them on the core). Every case is one call of the vault as a device;
//! the IndexedDB of the web stays the web's, so this replays each call with
//! the core's answers on the rows the case saw before — whose a row is, go on
//! or start over, the row a write puts, what counts as lying here, the list,
//! the entry ids, the pieces, what a clear counts and the "lay here" list —
//! and holds them against the answer and the rows and list after.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-download-vault.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

/// One core op; `args` as JSON texts (absent = `undefined`), the answer parsed.
fn op(m: &AppModel, clock: &str, name: &str, args: &[(&str, Option<String>)]) -> Value {
    let mut q: Map<String, Value> = args.iter().filter_map(|(k, v)| v.as_ref().map(|v| ((*k).to_string(), json!(v)))).collect();
    q.insert("q".into(), json!(name));
    q.insert("clock".into(), json!(clock));
    q.insert("answers".into(), json!({}));
    let out = m.query(Card::House, json!({ "roles": q })).unwrap();
    match out.as_str() {
        Some(t) => serde_json::from_str(t).unwrap(),
        None => Value::Null,
    }
}

fn t(v: &Value) -> Option<String> {
    Some(v.to_string())
}

/// A row as the core reads it: without its bytes.
fn bare(row: &Value) -> Value {
    let mut r = row.clone();
    r.as_object_mut().unwrap().remove("blob");
    r
}

fn utf16(s: &str) -> Vec<u16> {
    s.encode_utf16().collect()
}

/// `IDBKeyRange.bound(k, k + "#￿")` / `bound(k + "#", …)` in UTF-16 order.
fn in_range(key: &str, low: &str, high: &str) -> bool {
    let k = utf16(key);
    k >= utf16(low) && k <= utf16(high)
}

struct Case<'a> {
    m: &'a AppModel,
    c: &'a Value,
    clock: String,
}

impl Case<'_> {
    fn arg(&self, k: &str) -> Value {
        self.c["args"][k].as_str().map(|v| serde_json::from_str(v).unwrap()).unwrap_or(Value::Null)
    }
    fn raw(&self, k: &str) -> Option<String> {
        self.c["args"][k].as_str().map(str::to_string)
    }
    fn owner(&self) -> Option<String> {
        t(&self.c["owner"])
    }
    fn before(&self) -> &Vec<Value> {
        self.c["rowsBefore"].as_array().unwrap()
    }
    fn after(&self) -> &Vec<Value> {
        self.c["rowsAfter"].as_array().unwrap()
    }
    fn op(&self, name: &str, args: &[(&str, Option<String>)]) -> Value {
        op(self.m, &self.clock, name, args)
    }
    fn key(&self) -> String {
        self.op("vaultKey", &[("spaceId", self.raw("spaceId")), ("entryId", self.raw("entryId"))]).as_str().unwrap().to_string()
    }
    fn row_at<'b>(rows: &'b [Value], key: &str) -> Option<&'b Value> {
        rows.iter().find(|r| r["key"] == json!(key))
    }
    fn owns(&self, row: &Value) -> bool {
        self.op("vaultOwned", &[("row", t(&bare(row))), ("owner", self.owner())]) == json!(true)
    }
    fn kept(&self, which: &str) -> Option<String> {
        t(&self.c[which])
    }
    /// The list after `forgetKept` — unchanged when the core writes nothing.
    fn forgot(&self, what: Value) -> Value {
        let out = self.op("vaultKeptForget", &[("raw", self.kept("keptBefore")), ("owner", self.owner()), ("match", t(&what))]);
        if out.is_null() { self.c["keptBefore"].clone() } else { out }
    }
    fn remembered(&self, key: &str) -> Value {
        self.op("vaultKeptRemember", &[("raw", self.kept("keptBefore")), ("owner", self.owner()), ("key", t(&json!(key)))])
    }
    /// Only `owner`'s rows in `[low, high]` gone, all else as it was.
    fn dropped_owned(&self, low: &str, high: &str) -> Vec<Value> {
        self.before().iter().filter(|r| !(in_range(r["key"].as_str().unwrap(), low, high) && self.owns(r))).cloned().collect()
    }
    /// The rows of the owner index (`ownerDeviceId === owner`), with `spaceId` where given.
    fn indexed(&self, space: Option<&Value>) -> Vec<Value> {
        self.before().iter().filter(|r| r["ownerDeviceId"] == self.c["owner"] && space.is_none_or(|s| &r["spaceId"] == s)).cloned().collect()
    }
}

/// Two row lists the same — member order aside (IndexedDB keeps no order of members).
fn same_rows(a: &[Value], b: &[Value]) -> bool {
    a.len() == b.len() && a.iter().zip(b).all(|(x, y)| x == y)
}

#[test]
fn house_download_vault_vectors() {
    let doc = vectors();
    let cases = doc["cases"].as_array().unwrap();
    assert!(cases.len() >= 150, "house-download-vault.json: {} cases", cases.len());
    let m = model();
    let mut seen = std::collections::BTreeSet::new();
    for c in cases {
        let name = c["name"].as_str().unwrap();
        let fun = c["fn"].as_str().unwrap();
        seen.insert(fun.to_string());
        let ret = c["ret"].as_str().unwrap_or("null");
        let ms = c["now"].as_str().map(|n| aregoland_core::transport::sync::json::parse_iso(n).unwrap()).unwrap_or(0);
        let x = Case { m: &m, c, clock: ms.to_string() };
        let nobody = c["owner"].is_null();
        let unchanged = || same_rows(x.after(), x.before()) && c["keptAfter"] == c["keptBefore"];
        let ret_v = || -> Value { serde_json::from_str(ret).unwrap() };
        let full = ret.starts_with("throws VaultFullError");
        match fun {
            "vaultKey" | "vaultChunkKey" => {
                let args: Vec<(&str, Option<String>)> = ["spaceId", "entryId", "index"].iter().map(|k| (*k, x.raw(k))).collect();
                assert_eq!(x.op(fun, &args), ret_v(), "{name}");
            }
            "putVaultEntry" => {
                if nobody || full {
                    assert!(unchanged(), "{name}: nothing written");
                    assert!(nobody || x.c["limit"].is_string(), "{name}: only a set limit refuses here");
                    continue;
                }
                let key = x.key();
                let head = Case::row_at(x.before(), &key);
                if x.op("vaultForeign", &[("row", head.map(|h| bare(h).to_string())), ("owner", x.owner())]) == json!(true) {
                    assert_eq!(ret, "throws VaultForeignOwnerError: space_download_vault_foreign_owner", "{name}");
                    assert!(unchanged(), "{name}: a foreign row stays");
                    continue;
                }
                assert_eq!(ret, "null", "{name}");
                let mut args = x.c["args"].clone();
                let cipher: Value = serde_json::from_str(args["cipher"].as_str().unwrap()).unwrap();
                args.as_object_mut().unwrap().remove("cipher");
                let rest: Map<String, Value> = args.as_object().unwrap().iter().map(|(k, v)| (k.clone(), serde_json::from_str(v.as_str().unwrap()).unwrap())).collect();
                let mut want = x.op("vaultRow", &[("kind", t(&json!("whole"))), ("args", t(&Value::Object(rest))), ("owner", x.owner())]);
                want["blob"] = cipher["blob"].clone();
                assert_eq!(Case::row_at(x.after(), &key), Some(&want), "{name}: the row");
                let others: Vec<Value> = x.dropped_owned(&format!("{key}#"), &format!("{key}#\u{ffff}")).into_iter().filter(|r| r["key"] != json!(key)).collect();
                let after: Vec<Value> = x.after().iter().filter(|r| r["key"] != json!(key)).cloned().collect();
                assert!(same_rows(&after, &others), "{name}: the own pieces go with it");
                assert_eq!(c["keptAfter"], x.remembered(&key), "{name}: kept");
            }
            "beginVaultChunks" => {
                if nobody || full {
                    assert!(unchanged(), "{name}: nothing written");
                    if nobody {
                        assert_eq!(ret, "false", "{name}");
                    }
                    continue;
                }
                let key = x.key();
                let head = Case::row_at(x.before(), &key);
                let args: Map<String, Value> = x.c["args"].as_object().unwrap().iter().map(|(k, v)| (k.clone(), serde_json::from_str(v.as_str().unwrap()).unwrap())).collect();
                let plan = x.op("vaultBegin", &[("head", head.map(|h| bare(h).to_string())), ("owner", x.owner()), ("args", t(&Value::Object(args.clone())))]);
                match plan.as_str().unwrap() {
                    "foreign" => {
                        assert_eq!(ret, "throws VaultForeignOwnerError: space_download_vault_foreign_owner", "{name}");
                        assert!(unchanged(), "{name}");
                    }
                    "same" => {
                        assert_eq!(ret, "true", "{name}");
                        assert!(unchanged(), "{name}: going on touches nothing");
                    }
                    _ => {
                        assert_eq!(ret, "false", "{name}");
                        let want = x.op("vaultRow", &[("kind", t(&json!("begin"))), ("args", t(&Value::Object(args))), ("owner", x.owner())]);
                        assert_eq!(Case::row_at(x.after(), &key), Some(&want), "{name}: the head");
                        let mut kept: Vec<Value> = x.dropped_owned(&key, &format!("{key}#\u{ffff}"));
                        kept.retain(|r| r["key"] != json!(key));
                        let after: Vec<Value> = x.after().iter().filter(|r| r["key"] != json!(key)).cloned().collect();
                        assert!(same_rows(&after, &kept), "{name}: the old version's rows go");
                        assert_eq!(c["keptAfter"], x.forgot(json!({ "key": key })), "{name}: kept");
                    }
                }
            }
            "putVaultChunk" => {
                if nobody {
                    assert!(unchanged(), "{name}");
                    continue;
                }
                let key = x.op("vaultChunkKey", &[("spaceId", x.raw("spaceId")), ("entryId", x.raw("entryId")), ("index", x.raw("index"))]);
                let there = Case::row_at(x.before(), key.as_str().unwrap());
                if x.op("vaultForeign", &[("row", there.map(|h| bare(h).to_string())), ("owner", x.owner())]) == json!(true) {
                    assert_eq!(ret, "throws VaultForeignOwnerError: space_download_vault_foreign_owner", "{name}");
                    assert!(unchanged(), "{name}");
                    continue;
                }
                let a = json!({ "spaceId": x.arg("spaceId"), "entryId": x.arg("entryId"), "index": x.arg("index") });
                let mut want = x.op("vaultRow", &[("kind", t(&json!("chunk"))), ("args", t(&a)), ("owner", x.owner())]);
                want["blob"] = x.arg("frame")["blob"].clone();
                assert_eq!(Case::row_at(x.after(), key.as_str().unwrap()), Some(&want), "{name}");
            }
            "finishVaultChunks" | "markVaultEntryPending" => {
                let key = if nobody { String::new() } else { x.key() };
                let head = Case::row_at(x.before(), &key);
                let core = if fun == "finishVaultChunks" { "vaultFinish" } else { "vaultMarkPending" };
                let out = if nobody { Value::Null } else { x.op(core, &[("head", head.map(|h| bare(h).to_string())), ("owner", x.owner())]) };
                if out.is_null() {
                    assert!(unchanged(), "{name}: nothing to do");
                    continue;
                }
                let mut want = out;
                if let Some(b) = head.and_then(|h| h.get("blob")) {
                    want["blob"] = b.clone();
                }
                assert_eq!(Case::row_at(x.after(), &key), Some(&want), "{name}: the head");
                let kept = if fun == "finishVaultChunks" { x.remembered(&key) } else { c["keptBefore"].clone() };
                assert_eq!(c["keptAfter"], kept, "{name}: kept");
            }
            "dropVaultChunk" | "dropVaultEntry" => {
                if nobody {
                    assert!(unchanged(), "{name}");
                    continue;
                }
                let key = x.key();
                let (low, high) = if fun == "dropVaultChunk" {
                    let k = x.op("vaultChunkKey", &[("spaceId", x.raw("spaceId")), ("entryId", x.raw("entryId")), ("index", x.raw("index"))]);
                    (k.as_str().unwrap().to_string(), k.as_str().unwrap().to_string())
                } else {
                    (key.clone(), format!("{key}#\u{ffff}"))
                };
                assert!(same_rows(x.after(), &x.dropped_owned(&low, &high)), "{name}: only the own rows go");
                let kept = if fun == "dropVaultEntry" { x.forgot(json!({ "key": key })) } else { c["keptBefore"].clone() };
                assert_eq!(c["keptAfter"], kept, "{name}: kept");
            }
            "getVaultChunk" => {
                let key = x.op("vaultChunkKey", &[("spaceId", x.raw("spaceId")), ("entryId", x.raw("entryId")), ("index", x.raw("index"))]);
                let row = Case::row_at(x.before(), key.as_str().unwrap());
                let want = match row {
                    Some(r) if !nobody && x.owns(r) => json!({ "blob": r["blob"] }),
                    _ => Value::Null,
                };
                assert_eq!(ret_v(), want, "{name}");
            }
            "getVaultEntryInfo" | "getVaultCipher" | "hasVaultEntry" => {
                let head = if nobody { None } else { Case::row_at(x.before(), &x.key()) };
                let expect = if fun == "hasVaultEntry" { None } else { x.raw("expect") };
                let readable = head.is_some_and(|h| x.op("vaultReadable", &[("entry", t(&bare(h))), ("owner", x.owner()), ("expect", expect)]) == json!(true));
                let want = match fun {
                    "hasVaultEntry" => json!(readable),
                    "getVaultEntryInfo" => if readable { bare(head.unwrap()) } else { Value::Null },
                    _ => match head.and_then(|h| h.get("blob")) {
                        Some(b) if readable => json!({ "blob": b }),
                        _ => Value::Null,
                    },
                };
                assert_eq!(ret_v(), want, "{name}");
            }
            "listVaultEntries" => {
                let want = if nobody {
                    json!([])
                } else {
                    let space = c["args"]["spaceId"].as_str().map(|v| serde_json::from_str::<Value>(v).unwrap()).filter(|s| s.as_str().is_some_and(|s| !s.is_empty()));
                    let rows: Vec<Value> = x.indexed(space.as_ref()).iter().map(bare).collect();
                    x.op("vaultListed", &[("rows", t(&Value::Array(rows)))])
                };
                assert_eq!(ret_v(), want, "{name}");
            }
            "listVaultEntryIds" | "listVaultChunkIndexes" => {
                let space = x.arg("spaceId");
                let want = if nobody || (fun == "listVaultEntryIds" && space.as_str() == Some("")) {
                    json!([])
                } else if fun == "listVaultEntryIds" {
                    let keys: Vec<Value> = x.indexed(Some(&space)).iter().map(|r| r["key"].clone()).collect();
                    x.op("vaultEntryIds", &[("keys", t(&Value::Array(keys))), ("spaceId", x.raw("spaceId"))])
                } else {
                    let mut parts: Vec<i64> = x.indexed(Some(&space)).iter().filter_map(|r| x.op("vaultChunkPart", &[("row", t(&bare(r))), ("entryId", x.raw("entryId"))]).as_i64()).collect();
                    parts.sort();
                    parts.dedup();
                    json!(parts)
                };
                assert_eq!(ret_v(), want, "{name}");
            }
            "clearOwnVault" | "dropVaultEntriesForSpace" => {
                let space = x.arg("spaceId");
                if nobody || (fun == "dropVaultEntriesForSpace" && space.as_str() == Some("")) {
                    assert_eq!(ret, "0", "{name}");
                    assert!(unchanged(), "{name}");
                    continue;
                }
                let gone = x.indexed(if fun == "clearOwnVault" { None } else { Some(&space) });
                let count = gone.iter().filter(|r| x.op("vaultIsEntry", &[("row", t(&bare(r)))]) == json!(true)).count();
                assert_eq!(ret, count.to_string(), "{name}: entries counted, pieces not");
                let left: Vec<Value> = x.before().iter().filter(|r| !gone.contains(r)).cloned().collect();
                assert!(same_rows(x.after(), &left), "{name}: only the own rows go");
                let what = if fun == "clearOwnVault" { json!({ "all": true }) } else { json!({ "spaceId": space }) };
                assert_eq!(c["keptAfter"], x.forgot(what), "{name}: kept");
            }
            "wasKeptOnDevice" => {
                let want = !nobody && x.op("vaultKeptHas", &[("raw", x.kept("keptBefore")), ("owner", x.owner()), ("key", t(&json!(x.key())))]) == json!(true);
                assert_eq!(ret_v(), json!(want), "{name}");
            }
            other => panic!("{name}: unknown fn {other}"),
        }
    }
    for fun in ["putVaultEntry", "beginVaultChunks", "putVaultChunk", "finishVaultChunks", "markVaultEntryPending", "getVaultEntryInfo", "listVaultEntries", "listVaultEntryIds", "clearOwnVault", "dropVaultEntriesForSpace", "wasKeptOnDevice"] {
        assert!(seen.contains(fun), "no case of {fun}");
    }
}
