//! The backup source and the preview reduction of chat media against the web
//! app's vectors (chat-media-backup.json, 4933i part 2; writer
//! `scripts/native-shared/vectors/chat-media-backup.ts`, written from
//! `chat-media.ts` before it ran on the core). Every step replays through
//! card App's part `chatmediabackup` as the adapter asks it — the probe of a
//! blob (its first 523 bytes as text), the first ten characters of a DataURL,
//! flags for what lies at a record, sizes as `String(n)` — with what the web
//! read, stored, made and released, byte for byte.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/chat-media-backup.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn core() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, q: &str, a: Value) -> Value {
    m.query(Card::App, json!({ "chatmediabackup": { "q": q, "a": a.to_string() } })).unwrap()
}

/// `{num: "…"}` → the number text.
fn num(v: &Value) -> &str {
    v["num"].as_str().unwrap()
}

/// The writer's `out`: numbers as `{num: String(n)}`.
fn out(v: &Value) -> Value {
    match v {
        Value::Number(_) => json!({ "num": aregoland_core::js::js_string(v) }),
        Value::Array(a) => Value::Array(a.iter().map(out).collect()),
        Value::Object(o) => Value::Object(o.iter().map(|(k, v)| (k.clone(), out(v))).collect()),
        other => other.clone(),
    }
}

/// A recorded blob's bytes (all blobs replayed here are small).
fn blob_bytes(b: &Value) -> Vec<u8> {
    aregoland_core::js::atob(b["blob"]["b64"].as_str().expect("a small blob carries its bytes")).unwrap()
}

/// `new Blob([...], {type})`'s type: printable ASCII lowered, else "".
fn blob_type(t: &str) -> String {
    if t.chars().all(|c| (' '..='~').contains(&c)) { t.to_ascii_lowercase() } else { String::new() }
}

/// A blob record over these bytes.
fn blob_of(bytes: &[u8], ty: &str) -> Value {
    let mut b = Map::new();
    b.insert("size".into(), json!({ "num": bytes.len().to_string() }));
    if bytes.len() <= 4096 {
        b.insert("b64".into(), json!(b64(bytes)));
        b.insert("text".into(), json!(String::from_utf8_lossy(bytes)));
    }
    b.insert("type".into(), json!(ty));
    json!({ "blob": b })
}

/// What lies at a stored medium, as the core reads it.
fn media_of(m: &Value) -> Value {
    if m.is_null() {
        return Value::Null;
    }
    let blob = m.get("blob").map(|b| json!({ "size": b["blob"]["size"]["num"], "type": b["blob"]["type"] }));
    let truthy = |k: &str| m.get(k).and_then(Value::as_str).is_some_and(|s| !s.is_empty());
    json!({ "blob": blob, "mime": m.get("mime"), "dataUrl": truthy("dataUrl"), "preview": m.get("preview").is_some_and(|p| !p.is_null()) })
}

/// Standard base64 with padding.
fn b64(bytes: &[u8]) -> String {
    const A: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::new();
    for c in bytes.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        for i in 0..4 {
            out.push(if i <= c.len() { A[(n >> (18 - 6 * i) & 63) as usize] as char } else { '=' });
        }
    }
    out
}

fn utf8_len(s: &str) -> String {
    s.len().to_string()
}

struct Run<'a> {
    m: &'a AppModel,
    w: Value,
    calls: Vec<Value>,
}

impl Run<'_> {
    fn media(&mut self, id: &str) -> Value {
        self.calls.push(json!(["get", id]));
        self.w["media"].get(id).cloned().unwrap_or(Value::Null)
    }

    fn list(&mut self, origin: &str) -> Result<Value, String> {
        self.calls.push(json!(["listMeta", origin]));
        if self.w["metas"] == json!("throws") {
            return Err("Error".into());
        }
        self.calls.push(json!(["unopenable", origin]));
        let metas = self.w.get("metas").cloned().unwrap_or(json!([]));
        let unopenable = self.w.get("unopenable").cloned().unwrap_or(json!([]));
        Ok(ask(self.m, "list", json!({ "metas": metas, "unopenable": unopenable })))
    }

    fn read(&mut self, id: &str) -> Value {
        let media = self.media(id);
        let a = ask(self.m, "read", json!({ "media": media_of(&media) }));
        match a.get("from").and_then(Value::as_str) {
            None => Value::Null,
            Some("dataUrl") => blob_of(media["dataUrl"].as_str().unwrap().as_bytes(), ""),
            Some(_) => {
                let mut bytes = a["head"].as_str().unwrap().as_bytes().to_vec();
                bytes.extend_from_slice(&blob_bytes(&media["blob"]));
                blob_of(&bytes, "")
            }
        }
    }

    fn view(&mut self, id: &str) -> Value {
        let media = self.media(id);
        let a = ask(self.m, "view", json!({ "media": media_of(&media) }));
        if a.is_null() {
            return Value::Null;
        }
        let full = match a["full"].as_str() {
            Some("blobUrl") => {
                self.calls.push(json!(["url", id, media["blob"]]));
                json!(format!("blob:{id}"))
            }
            Some("dataUrl") => media["dataUrl"].clone(),
            _ => Value::Null,
        };
        let preview = if a["preview"] == json!(true) { media["preview"].clone() } else { Value::Null };
        json!({ "full": full, "preview": preview })
    }

    fn raw_read(&self, blob: &Value) -> Option<(Value, Value, Value)> {
        let bytes = &blob_bytes(blob);
        let probe: String = bytes[..bytes.len().min(523)].iter().map(|&b| b as char).collect();
        let a = ask(self.m, "rawRead", json!({ "probe": probe }));
        if a.is_null() {
            return None;
        }
        let end = a["end"].as_u64().unwrap() as usize;
        let mime = a["mime"].clone();
        let body = blob_of(&bytes[(end + 1).min(bytes.len())..], &blob_type(&aregoland_core::js::js_string(&mime)));
        Some((mime, body, a["kind"].clone()))
    }

    fn write(&mut self, origin: &str, item: &Value, blob: &Value) -> Result<Value, String> {
        let item_kind = item.get("kind").filter(|k| !k.is_null());
        if let Some((mime, body, kind)) = self.raw_read(blob) {
            let kind = match item_kind {
                Some(k) => k.clone(),
                None if kind.is_null() => return Err("TypeError".into()),
                None => kind,
            };
            let rec = json!({ "id": item["id"], "kind": kind, "origin": origin, "blob": body, "mime": out(&mime), "storedAt": item["updatedAt"] });
            self.calls.push(json!(["putBlob", rec]));
            return Ok(Value::Null);
        }
        let data = String::from_utf8_lossy(&blob_bytes(blob)).into_owned();
        let data = data.as_str();
        let kind = match item_kind {
            Some(k) => k.clone(),
            None => ask(self.m, "dataKind", json!({ "lead": data.chars().take(10).collect::<String>() })),
        };
        self.calls.push(json!(["put", { "id": item["id"], "kind": kind, "origin": origin, "dataUrl": data, "storedAt": item["updatedAt"] }]));
        Ok(Value::Null)
    }

    fn reduce(&mut self, id: &str) -> Value {
        self.calls.push(json!(["consent"]));
        let consent = self.w["consent"] == json!(true);
        let zero = json!({ "num": "0" });
        let first = ask(self.m, "reduce", json!({ "consent": consent }));
        if first["do"] == json!("none") {
            return zero;
        }
        assert_eq!(first["do"], json!("read"));
        let media = self.media(id);
        let a = ask(self.m, "reduce", json!({ "consent": consent, "media": media_of(&media) }));
        let made = || self.w.get("made").cloned().unwrap_or(Value::Null);
        let (original, preview) = match a["do"].as_str().unwrap() {
            "none" => return zero,
            "blob" => {
                let p = if a["make"] == json!(true) {
                    self.calls.push(json!(["makePreview", media["blob"], a["mime"]]));
                    made()
                } else {
                    media["preview"].clone()
                };
                (num(&media["blob"]["blob"]["size"]).to_string(), p)
            }
            _ => {
                let d = media["dataUrl"].as_str().unwrap();
                self.calls.push(json!(["dataUrlToBlob", d]));
                let info = match self.w.get("info") {
                    None | Some(Value::Null) => Value::Null,
                    Some(i) => json!({ "mime": i["mime"], "size": num(&i["sizeBytes"]) }),
                };
                if ask(self.m, "gate", json!({ "info": info })) != json!(true) {
                    return zero;
                }
                let p = if a["make"] == json!(true) {
                    self.calls.push(json!(["makePreviewFromDataUrl", d]));
                    made()
                } else {
                    media["preview"].clone()
                };
                (utf8_len(d), p)
            }
        };
        let Some(p) = preview.as_str().filter(|p| !p.is_empty()) else { return zero };
        let freed = ask(self.m, "freed", json!({ "original": original, "preview": utf8_len(p) }));
        let mut next = media.as_object().unwrap().clone();
        let had_blob = next.remove("blob").is_some();
        next.insert("dataUrl".into(), json!(""));
        next.insert("preview".into(), json!(p));
        self.calls.push(json!(["put", next]));
        if had_blob {
            self.calls.push(json!(["release", id]));
        }
        json!({ "num": freed })
    }
}

#[test]
fn chat_media_backup_vectors() {
    let doc = vectors();
    let steps = doc["steps"].as_array().unwrap();
    assert!(steps.len() >= 600, "only {} steps", steps.len());
    let m = core();
    for step in steps {
        let name = step["name"].as_str().unwrap();
        let w: Value = step["world"].as_str().map(|t| serde_json::from_str(t).unwrap()).unwrap_or(Value::Null);
        let args: Value = serde_json::from_str(step["args"].as_str().unwrap()).unwrap();
        let mut run = Run { m: &m, w, calls: vec![] };
        let s = |i: usize| args[i].as_str().unwrap().to_string();
        let ret: Result<Value, String> = match step["fn"].as_str().unwrap() {
            "list" => run.list(&s(0)),
            "read" => Ok(run.read(&s(0))),
            "view" => Ok(run.view(&s(0))),
            "has" => {
                let id = s(0);
                run.calls.push(json!(["has", id]));
                Ok(json!(run.w["media"].get(&id).is_some()))
            }
            "write" => run.write(&s(0), &args[1], &args[2]),
            "rawRead" => Ok(match run.raw_read(&args[0]) {
                None => Value::Null,
                Some((mime, body, _)) => json!({ "mime": out(&mime), "body": body }),
            }),
            "rawHead" => {
                let body = &args[0];
                let head = ask(&m, "rawHead", json!({ "mime": args[1], "blobType": body["blob"]["type"] }));
                let mut bytes = head.as_str().unwrap().as_bytes().to_vec();
                bytes.extend_from_slice(&blob_bytes(body));
                Ok(blob_of(&bytes, ""))
            }
            "kindForMime" => Ok(ask(&m, "kindForMime", json!({ "mime": args[0] }))),
            "reduce" => Ok(run.reduce(&s(0))),
            other => panic!("{name}: unknown fn {other}"),
        };
        let got = match ret {
            Ok(v) => serde_json::to_string(&v).unwrap(),
            Err(e) => format!("throws {e}"),
        };
        let want = step["ret"].as_str().map(str::to_string).unwrap_or_else(|| "null".into());
        if want.starts_with("throws") || got.starts_with("throws") {
            assert_eq!(got, want, "{name}: ret");
        } else {
            let (g, w): (Value, Value) = (serde_json::from_str(&got).unwrap(), serde_json::from_str(&want).unwrap());
            assert_eq!(g, w, "{name}: ret");
        }
        let want_calls: Value = serde_json::from_str(step["calls"].as_str().unwrap()).unwrap();
        assert_eq!(Value::Array(run.calls), want_calls, "{name}: calls");
    }
}
