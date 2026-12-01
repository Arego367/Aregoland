//! The storage form of chat media against the web app's vectors
//! (chat-media-form.json, 4933i; writer
//! `scripts/native-shared/vectors/chat-media-form.ts`, written from
//! `chat-media.ts` before it ran on the core). Every step replays through
//! card App's part `chatmediaform` as the adapter asks it — the first five
//! characters of `fileData`, flags for what lies at a record, sizes as
//! `String(n)` — with what the web sealed, stored, fired and noted, byte for
//! byte, and the opened media and object addresses kept after the step.

use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const NOW: &str = "2026-10-21T12:00:00.000Z";
const ARRIVED: &str = "aregoland-chat-media-arrived";

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/chat-media-form.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn core() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, q: &str, a: Value) -> Value {
    m.query(Card::App, json!({ "chatmediaform": { "q": q, "a": a.to_string() } })).unwrap()
}

/// JavaScript truthiness of a field (absent, `null`, `""`, `false`: false).
fn truthy(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) | Some(Value::Bool(false)) => false,
        Some(Value::String(s)) => !s.is_empty(),
        _ => true,
    }
}

fn s(v: &Value) -> &str {
    v.as_str().unwrap()
}

/// One step's replay: the world, what happened, the tab's memory.
struct Run<'a> {
    m: &'a AppModel,
    w: Value,
    calls: Vec<Value>,
    ids: u32,
    urls: u32,
    opened: BTreeSet<String>,
    object_urls: BTreeMap<String, String>,
    resealing: BTreeSet<String>,
}

/// A message as the core reads it: `{type, lead, blob, mime, mediaId}`.
fn carrier(msg: &Value) -> Value {
    let o = msg.as_object().cloned().unwrap_or_default();
    let lead = o.get("fileData").and_then(Value::as_str).map(|d| d.chars().take(5).collect::<String>());
    let blob = o.get("fileBlob").map(|b| json!({ "size": b["blob"]["size"]["num"], "type": b["blob"]["type"] }));
    json!({ "type": o.get("type"), "lead": lead, "blob": blob, "mime": o.get("fileMime"), "mediaId": o.get("mediaId") })
}

fn blob_of(body: &str, size: &str, ty: &str) -> Value {
    json!({ "blob": { "body": body, "size": { "num": size }, "type": ty } })
}

/// An error as `Error(message)`.
fn error(message: &str) -> Value {
    json!({ "name": "Error", "message": message })
}

impl Run<'_> {
    fn world(&self, k: &str) -> bool {
        self.w[k].as_bool().unwrap_or(false)
    }

    /// `noteStoreRefused`.
    fn note(&mut self, err: &Value) {
        let name = match &err["name"] {
            Value::String(n) => n.clone(),
            _ => "object".into(),
        };
        let message: String = err["message"].as_str().map(|m| m.chars().take(160).collect()).unwrap_or_default();
        let text = if message.is_empty() { name } else { format!("{name}: {message}") };
        self.calls.push(json!(["diag", "chat", "media store refused", text]));
    }

    /// `putChatMedia`: `Err(error)` when sealing or the store refused.
    fn put(&mut self, media: Value) -> Result<(), Value> {
        self.calls.push(json!(["seal", media]));
        if self.world("sealThrows") {
            return Err(error("no at-rest key"));
        }
        let id = s(&media["id"]).to_string();
        self.opened.remove(&id);
        self.calls.push(json!(["db.put", { "id": id, "sealedFrom": media["storedAt"] }]));
        if !self.w["putFails"].is_null() {
            let e = &self.w["putFails"]["error"];
            return Err(if e.is_null() { error("chat_media_tx_aborted") } else { e.clone() });
        }
        let held = ask(self.m, "held", json!({ "blob": media.get("blob").is_some(), "dataUrl": truthy(media.get("dataUrl")) }));
        self.calls.push(json!(["held", id, held]));
        Ok(())
    }

    /// `externalizeMedia` / `internalizeMedia`.
    fn carry(&mut self, external: bool, msg: Value, origin: &str) -> Value {
        let a = ask(self.m, "carry", json!({ "external": external, "msg": carrier(&msg) }));
        let mut o = msg.as_object().unwrap().clone();
        match s(&a["do"]) {
            "keep" => msg,
            "external" => self.carry(true, msg, origin),
            "inline" => {
                let body = s(&o["fileBlob"]["blob"]["body"]).to_string();
                o.insert("fileData".into(), json!(format!("data:{};base64,B64({body})", s(&a["mime"]))));
                o.remove("fileBlob");
                self.carry(external, Value::Object(o), origin)
            }
            way @ ("put" | "putBlob") => {
                let new_id = a["newId"].as_bool().unwrap();
                let id = if new_id {
                    self.ids += 1;
                    let id = format!("cm-new{}", self.ids);
                    self.calls.push(json!(["newId", id]));
                    id
                } else {
                    s(&o["mediaId"]).to_string()
                };
                let media = if way == "putBlob" {
                    json!({ "id": id, "kind": a["kind"], "origin": origin, "dataUrl": "", "blob": o["fileBlob"], "mime": a["mime"], "storedAt": NOW })
                } else {
                    let data = s(&o["fileData"]);
                    let url = match a["head"].as_str() {
                        Some(h) => format!("{h}{data}"),
                        None => data.to_string(),
                    };
                    json!({ "id": id, "kind": a["kind"], "origin": origin, "dataUrl": url, "storedAt": NOW })
                };
                if let Err(e) = self.put(media) {
                    self.note(&e);
                    return msg;
                }
                if new_id {
                    o.insert("mediaId".into(), json!(id));
                }
                o.remove(if way == "putBlob" { "fileBlob" } else { "fileData" });
                Value::Object(o)
            }
            other => panic!("carry: {other}"),
        }
    }

    /// The stand-in `getChatMedia` of the other functions.
    fn media(&mut self, id: &str) -> Value {
        self.calls.push(json!(["get", id]));
        self.w["media"].get(id).cloned().unwrap_or(Value::Null)
    }

    fn held_of(media: &Value) -> Value {
        if media.is_null() {
            Value::Null
        } else {
            json!({ "blob": media.get("blob").is_some(), "dataUrl": truthy(media.get("dataUrl")) })
        }
    }

    fn create_url(&mut self, blob: &Value) -> String {
        self.urls += 1;
        let u = format!("blob:{}", self.urls);
        self.calls.push(json!(["url", u, blob]));
        u
    }

    fn resolve(&mut self, wire: bool, msg: &Value) -> Value {
        let mut media = Value::Null;
        if truthy(msg.get("mediaId")) {
            media = self.media(s(&msg["mediaId"]));
        }
        let a = ask(self.m, "resolve", json!({ "wire": wire, "msg": carrier(msg), "stored": Self::held_of(&media) }));
        if a.is_null() {
            return Value::Null;
        }
        match s(&a["from"]) {
            "storedDataUrl" => media["dataUrl"].clone(),
            "storedBlob" => {
                let id = s(&msg["mediaId"]).to_string();
                if let Some(u) = self.object_urls.get(&id) {
                    return json!(u);
                }
                let u = self.create_url(&media["blob"]);
                self.object_urls.insert(id, u.clone());
                json!(u)
            }
            "msgBlob" => json!(self.create_url(&msg["fileBlob"])),
            "fileData" => {
                let data = s(&msg["fileData"]);
                json!(match a["head"].as_str() {
                    Some(h) => format!("{h}{data}"),
                    None => data.to_string(),
                })
            }
            other => panic!("resolve: {other}"),
        }
    }

    fn for_wire(&mut self, msg: &Value) -> Value {
        let mut media = Value::Null;
        if truthy(msg.get("mediaId")) {
            media = self.media(s(&msg["mediaId"]));
        }
        match ask(self.m, "forWire", json!({ "msg": carrier(msg), "stored": Self::held_of(&media) })).as_str() {
            None => Value::Null,
            Some("same") => msg.clone(),
            Some("storedDataUrl") => {
                let mut o = msg.as_object().unwrap().clone();
                o.insert("fileData".into(), media["dataUrl"].clone());
                o.remove("mediaId");
                Value::Object(o)
            }
            Some(other) => panic!("forWire: {other}"),
        }
    }

    fn fill(&mut self, existing: &Value, incoming: &Value, origin: &str) -> Value {
        let e = if existing.is_null() { Value::Null } else { carrier(existing) };
        if ask(self.m, "fill", json!({ "existing": e, "incoming": carrier(incoming) })) != json!(true) {
            return json!(false);
        }
        let id = s(&existing["mediaId"]).to_string();
        if !self.media(&id).is_null() {
            return json!(false);
        }
        let mut o = incoming.as_object().unwrap().clone();
        o.insert("mediaId".into(), json!(id));
        let stored = self.carry(false, Value::Object(o), origin);
        if ask(self.m, "bytes", json!({ "msg": carrier(&stored) })) == json!(true) {
            return json!(false);
        }
        self.calls.push(json!(["event", ARRIVED, { "mediaId": id }]));
        json!(true)
    }

    /// `storeRetrievedChatMedia` (`blob` none: from bytes) and `…Blob`.
    fn retrieved(&mut self, args: &Value, blob: Option<&Value>) -> Result<(), Value> {
        let (size, blob_type) = match blob {
            Some(b) => (b["blob"]["size"]["num"].clone(), b["blob"]["type"].clone()),
            None => (args["bytes"]["num"].clone(), Value::Null),
        };
        let a = ask(self.m, "retrieved", json!({ "mime": args["mime"], "blobType": blob_type, "size": size, "type": args.get("type") }));
        let mime = s(&a["mime"]);
        let blob = match blob {
            Some(b) => b.clone(),
            None => blob_of(&format!("bytes:{}", s(&size)), s(&size), mime),
        };
        let id = &args["id"];
        let media = if a["form"] == json!("blob") {
            json!({ "id": id, "kind": a["kind"], "origin": args["origin"], "dataUrl": "", "blob": blob, "mime": mime, "storedAt": NOW })
        } else {
            let url = format!("data:{mime};base64,B64({})", s(&blob["blob"]["body"]));
            json!({ "id": id, "kind": a["kind"], "origin": args["origin"], "dataUrl": url, "storedAt": NOW })
        };
        self.put(media)?;
        self.calls.push(json!(["event", ARRIVED, { "mediaId": id }]));
        Ok(())
    }

    /// `getChatMedia` itself, over the stand-in store.
    fn get(&mut self, id: &str) -> Value {
        if self.opened.contains(id) {
            return self.w["opened"].clone();
        }
        self.calls.push(json!(["db.get", id]));
        let Some(rec) = self.w["records"].get(id).cloned() else { return Value::Null };
        let sealed = rec.get("sealed").is_some();
        let media = if sealed {
            self.w["opened"].clone()
        } else {
            let mut o = rec.as_object().unwrap().clone();
            if !truthy(o.get("dataUrl")) && o.get("dataUrl").is_none_or(Value::is_null) {
                o.insert("dataUrl".into(), json!(""));
            }
            Value::Object(o)
        };
        if media.is_null() {
            return Value::Null;
        }
        let a = ask(self.m, "afterRead", json!({
            "sealed": sealed, "blob": media.get("blob").is_some(),
            "dataUrl": truthy(media.get("dataUrl")), "preview": truthy(media.get("preview")),
        }));
        if a["reseal"] == json!(true) {
            self.calls.push(json!(["reseal", media]));
        }
        if a["cache"] == json!(true) {
            self.opened.insert(id.to_string());
        }
        media
    }

    fn plain(v: &Value) -> Value {
        json!({
            "dataUrl": v.get("dataUrl"), "preview": v.get("preview"), "mime": v.get("mime"),
            "blobSize": v.get("blob").map(|b| b["blob"]["size"]["num"].clone()),
        })
    }

    /// `resealLegacy`.
    fn reseal(&mut self, legacy: &Value) {
        let id = s(&legacy["id"]).to_string();
        if self.resealing.contains(&id) {
            return;
        }
        self.resealing.insert(id.clone());
        self.calls.push(json!(["seal", legacy]));
        if !self.world("sealThrows") {
            self.calls.push(json!(["db.get", id]));
            let cur = match self.w["records"].get(&id) {
                None => Value::Null,
                Some(c) => {
                    let mut p = Self::plain(c);
                    p["sealed"] = json!(c.get("sealed").is_some());
                    p
                }
            };
            if ask(self.m, "reseal", json!({ "cur": cur, "legacy": Self::plain(legacy) })) == json!(true) {
                self.calls.push(json!(["db.put", { "id": id, "sealedFrom": legacy["storedAt"] }]));
            }
        }
    }
}

/// `dataUrlToBlob`'s stand-in: `data:<type>[;base64],<body>`.
fn data_url_blob(d: &str) -> Value {
    let Some(rest) = d.strip_prefix("data:") else { return Value::Null };
    let Some(comma) = rest.find(',') else { return Value::Null };
    let head = &rest[..comma];
    let ty = head.strip_suffix(";base64").unwrap_or(head);
    if ty.contains(';') || ty.contains(',') {
        return Value::Null;
    }
    let body = &rest[comma + 1..];
    blob_of(body, &body.len().to_string(), ty)
}

fn thrown(e: &Value) -> Value {
    match &e["name"] {
        Value::String(n) => json!(format!("throws {n}")),
        n => json!(format!("throws {}", n["num"].as_str().unwrap())),
    }
}

#[test]
fn every_step_as_the_web_took_it() {
    let doc = vectors();
    let steps = doc["steps"].as_array().unwrap();
    assert!(steps.len() >= 2000);
    let m = core();
    let mut seen = BTreeMap::<String, usize>::new();
    for st in steps {
        let name = s(&st["name"]);
        let f = s(&st["fn"]);
        let w: Value = serde_json::from_str(s(&st["world"])).unwrap();
        let args: Value = serde_json::from_str(s(&st["args"])).unwrap();
        let mut r = Run { m: &m, w, calls: Vec::new(), ids: 0, urls: 0, opened: BTreeSet::new(), object_urls: BTreeMap::new(), resealing: BTreeSet::new() };
        let got: Value = match f {
            "kindOf" => ask(&m, "kindOf", json!({ "type": args[0], "mime": args[1] })),
            "externalize" | "internalize" => r.carry(f == "externalize", args[0].clone(), s(&args[1])),
            "forWire" => r.for_wire(&args[0]),
            "resolveData" => r.resolve(true, &args[0]),
            "resolveUrl" => r.resolve(false, &args[0]),
            "resolveUrlTwice" => json!([r.resolve(false, &args[0]), r.resolve(false, &args[0])]),
            "hasMedia" => ask(&m, "hasMedia", json!({ "msg": carrier(&args[0]) })),
            "fill" => r.fill(&args[0], &args[1], s(&args[2])),
            "retrieved" => r.retrieved(&args[0], None).map_or_else(|e| thrown(&e), |()| Value::Null),
            "retrievedBlob" => r.retrieved(&args[0], Some(&args[0]["blob"])).map_or_else(|e| thrown(&e), |()| Value::Null),
            "blobOf" => {
                let media = r.media("cm-a");
                match ask(&m, "blobOf", json!({ "stored": Run::held_of(&media) })).as_str() {
                    None => Value::Null,
                    Some("blob") => media["blob"].clone(),
                    Some("dataUrl") => {
                        let d = s(&media["dataUrl"]).to_string();
                        r.calls.push(json!(["dataUrlToBlob", d]));
                        data_url_blob(&d)
                    }
                    Some(other) => panic!("blobOf: {other}"),
                }
            }
            "put" => {
                r.opened.insert("cm-p".into());
                r.put(args[0].clone()).map_or_else(|e| thrown(&e), |()| Value::Null)
            }
            "get" => r.get("cm-g"),
            "getTwice" => json!([r.get("cm-g"), r.get("cm-g")]),
            "reseal" => {
                r.reseal(&args[0]);
                Value::Null
            }
            "resealTwice" => {
                r.reseal(&args[0]);
                r.reseal(&args[0]);
                json!([null, null])
            }
            other => panic!("{name}: unknown fn {other}"),
        };
        let want = st["ret"].as_str().map_or(Value::Null, |x| serde_json::from_str(x).unwrap_or_else(|_| json!(x)));
        assert_eq!(got, want, "{name}");
        let want: Value = serde_json::from_str(s(&st["calls"])).unwrap();
        assert_eq!(Value::Array(r.calls), want, "{name}: what was sealed, stored, fired and noted");
        let after = json!({ "opened": r.opened.iter().collect::<Vec<_>>(), "urls": r.object_urls.iter().map(|(k, v)| json!([k, v])).collect::<Vec<_>>() });
        let want: Value = serde_json::from_str(s(&st["state"])).unwrap();
        assert_eq!(after, want, "{name}: the tab's memory after");
        *seen.entry(f.to_string()).or_default() += 1;
    }
    assert_eq!(seen.len(), 17, "{seen:?}");
    assert!(seen["externalize"] >= 300 && seen["internalize"] >= 300 && seen["fill"] >= 150 && seen["reseal"] >= 40, "{seen:?}");
}
