//! The own-device mesh's pieces through card 2's JSON face (part `sync`,
//! 3996k, card 2 rest part 7d), against the web app's vectors
//! (account-mesh-pieces.json; writer
//! `scripts/native-shared/vectors/account-mesh-pieces.ts`, written while
//! `device-sync-mesh.ts` still split and reassembled itself): every frame is
//! cut into the same pieces under the web's frame id, and every received text
//! goes up — or is held, or dropped — as the web's `receiveFrame` did, per pair
//! room, with the web's clock.

use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::crypto::{hex, sha256};
use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/account-mesh-pieces.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn rig() -> (AppModel, Arc<AtomicI64>) {
    let now = Arc::new(AtomicI64::new(0));
    let n = now.clone();
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) });
    (m, now)
}

fn frame_of(r: &Value) -> String {
    r["unit"].as_str().unwrap().repeat(r["count"].as_u64().unwrap() as usize)
}

fn sha(s: &str) -> String {
    hex(&sha256(&[s.as_bytes()]))
}

/// The web's record of a text: itself, or its UTF-16 length and SHA-256 when long.
fn short(s: &str) -> Value {
    let len = s.encode_utf16().count();
    if len > 200 { json!({ "len": len, "sha256": sha(s) }) } else { json!(s) }
}

fn pieces(m: &AppModel, raw: &str, id: &str) -> Value {
    m.query(Card::Account, json!({ "sync": { "q": "pieces", "raw": raw, "id": id } })).unwrap()
}

/// `receiveFrame`: what goes up.
fn receive(m: &mut AppModel, room: &str, data: &str) -> Vec<String> {
    let got = m.act(Card::Account, json!({ "sync": { "op": "piece", "room": room, "data": data } })).unwrap();
    match got.get("frame").and_then(Value::as_str) {
        Some(f) => vec![f.to_string()],
        None if got.is_null() => vec![data.to_string()],
        None => vec![],
    }
}

fn room(link: &Value) -> String {
    format!("dsrtc:room-{}", link.as_str().unwrap())
}

#[test]
fn every_frame_is_cut_into_the_web_pieces() {
    let v = vectors();
    let (m, _) = rig();
    for s in v["splits"].as_array().unwrap() {
        let raw = frame_of(&s["recipe"]);
        let sent = s["sent"].as_array().unwrap();
        if sent[0].get("whole").is_some() {
            assert_eq!(pieces(&m, &raw, "any"), Value::Null, "{}: goes whole", s["recipe"]);
            continue;
        }
        let head = sent[0]["head"].as_str().unwrap();
        let id = &head[10..46];
        let got = pieces(&m, &raw, id);
        let got = got.as_array().unwrap();
        assert_eq!(got.len(), sent.len(), "{}", s["recipe"]);
        for (g, w) in got.iter().zip(sent) {
            let g = g.as_str().unwrap();
            assert_eq!(json!(g.encode_utf16().count()), w["len"]);
            assert_eq!(json!(sha(g)), w["sha256"], "{}: piece bytes", s["recipe"]);
        }
    }
}

#[test]
fn every_received_text_goes_up_as_the_web_did() {
    let v = vectors();
    let (mut m, now) = rig();
    let steps = v["steps"].as_array().unwrap();
    assert!(steps.len() > 60);
    for (i, step) in steps.iter().enumerate() {
        let at = format!("step {i} {}", step["op"]);
        let up: Vec<String> = match step["op"].as_str().unwrap() {
            "recv" => {
                let data = match &step["data"] {
                    Value::String(s) => s.clone(),
                    // The long texts of the writer: a piece of `y`s.
                    long => {
                        let len = long["len"].as_u64().unwrap() as usize;
                        let id = if len == 48_289 { "f5" } else { "f6" };
                        let shell = format!(r#"{{"__dsc":"{id}","i":0,"n":1,"d":""}}"#).len();
                        let d = "y".repeat(len - shell);
                        let t = format!(r#"{{"__dsc":"{id}","i":0,"n":1,"d":"{d}"}}"#);
                        assert_eq!(json!(sha(&t)), long["sha256"], "{at}: the long text rebuilt");
                        t
                    }
                };
                receive(&mut m, &room(&step["link"]), &data)
            }
            "wait" => {
                now.fetch_add(step["ms"].as_i64().unwrap(), Ordering::SeqCst);
                vec![]
            }
            "teardown" => {
                m.act(Card::Account, json!({ "sync": { "op": "dropPieces", "room": room(&step["link"]) } })).unwrap();
                vec![]
            }
            "recvBig" => {
                let raw = frame_of(&step["recipe"]);
                let ps = pieces(&m, &raw, "00000000-0000-4000-8000-000000000000");
                let mut out = vec![];
                for p in ps.as_array().unwrap().iter().rev() {
                    out.extend(receive(&mut m, &room(&step["link"]), p.as_str().unwrap()));
                }
                // The frame id is a random draw of the web's: lengths only.
                let lens: Vec<Value> = out.iter().map(|s| json!(s.encode_utf16().count())).collect();
                let want: Vec<Value> = step["up"].as_array().unwrap().iter().map(|u| u["len"].clone()).collect();
                assert_eq!(lens, want, "{at}");
                continue;
            }
            other => panic!("{at}: no op {other}"),
        };
        assert_eq!(json!(now.load(Ordering::SeqCst)), step["at"], "{at}: clock");
        let up: Vec<Value> = up.iter().map(|s| short(s)).collect();
        assert_eq!(json!(up), step["up"], "{at}");
    }
}
