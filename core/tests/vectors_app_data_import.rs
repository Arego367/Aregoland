//! Playing a data export back (4457f) against the web app's vectors
//! (app-data-import.json; writer `scripts/native-shared/vectors/app-data-import.ts`,
//! written before the web ran its rules on the core): which files read as an
//! export, the keys written and the answer, what is excluded and why, the
//! media of an archive with their id, kind, origin and type, what is still
//! missing — through the `dataExport` part's JSON face — are the very answers,
//! store contents and media the web had after every step.

use std::collections::BTreeMap;
use std::sync::Arc;

use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use base64::Engine;
use serde_json::{json, Value};

fn rig() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) })
}

fn ask(m: &AppModel, q: &str, input: &Jv) -> Value {
    m.query(Card::App, json!({ "dataExport": { "q": q, "input": input.text() } })).unwrap_or_else(|e| panic!("{q}: {e}"))
}

fn text(m: &AppModel, q: &str, input: &Jv) -> Jv {
    Jv::parse(ask(m, q, input).as_str().unwrap()).unwrap()
}

fn obj(members: &[(&str, Jv)]) -> Jv {
    let mut o = Jv::obj();
    for (k, v) in members {
        o.set(k, v.clone());
    }
    Jv::Obj(o)
}

fn st(v: &Jv) -> String {
    String::from_utf16_lossy(v.as_str().unwrap())
}

/// The kinds `chatMediaKindOf(type, fileMime)` names (card 4's rule, handed in by the web).
fn kind_of(r: &Jv) -> &'static str {
    let ty = r.get("type").and_then(Jv::as_str).map(String::from_utf16_lossy);
    let mime = r.get("fileMime").and_then(Jv::as_str).map(String::from_utf16_lossy).unwrap_or_default();
    match ty.as_deref() {
        Some("audio") => "voice",
        Some("image") => "photo",
        _ if mime.starts_with("image/") || mime.starts_with("video/") => "photo",
        _ => "file",
    }
}

/// The entries of a stored zip (the web's `listZipEntries` + `readStoredEntry`).
fn zip_entries(b: &[u8]) -> Vec<(String, Vec<u8>)> {
    let u16le = |i: usize| u16::from_le_bytes([b[i], b[i + 1]]) as usize;
    let u32le = |i: usize| u32::from_le_bytes([b[i], b[i + 1], b[i + 2], b[i + 3]]) as usize;
    let eocd = (0..=b.len() - 22).rev().find(|&i| u32le(i) == 0x0605_4b50).unwrap();
    let (count, mut at) = (u16le(eocd + 10), u32le(eocd + 16));
    let mut out = Vec::new();
    for _ in 0..count {
        assert_eq!(u32le(at), 0x0201_4b50);
        let (size, nl, el, cl, local) = (u32le(at + 20), u16le(at + 28), u16le(at + 30), u16le(at + 32), u32le(at + 42));
        let name = String::from_utf8(b[at + 46..at + 46 + nl].to_vec()).unwrap();
        let start = local + 30 + u16le(local + 26) + u16le(local + 28);
        out.push((name, b[start..start + size].to_vec()));
        at += 46 + nl + el + cl;
    }
    out
}

const NOW: &str = "2026-11-18T12:00:00.000Z";

#[test]
fn the_data_import_step_by_step() {
    let p = format!("{}/../native/shared/generated/vectors/app-data-import.json", env!("CARGO_MANIFEST_DIR"));
    let v: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let archive = base64::engine::general_purpose::STANDARD.decode(v["archive"].as_str().unwrap()).unwrap();
    let m = rig();
    // What the web's store and media store hold, as the steps go.
    let mut held: BTreeMap<String, String> = BTreeMap::new();
    let mut media: BTreeMap<String, Jv> = BTreeMap::new();
    let mut export: Option<Jv> = None;
    // `readGdprFile`: JSON.parse on the web, the rule in the core.
    let read = |t: &str| -> Option<Jv> { Jv::parse(t).filter(|d| ask(&m, "importValid", &obj(&[("data", d.clone())])) == json!(true)) };
    let import = |d: &Jv, held: &mut BTreeMap<String, String>| -> Jv {
        let plan = text(&m, "importPlan", &obj(&[("data", d.clone())]));
        let Some(Jv::Arr(writes)) = plan.get("writes") else { panic!() };
        for w in writes {
            let Jv::Arr(kv) = w else { panic!() };
            held.insert(st(&kv[0]), st(&kv[1]));
        }
        plan.get("result").cloned().unwrap()
    };
    let refs_of = |d: &Jv| -> Vec<Jv> {
        let Jv::Arr(r) = text(&m, "importRefs", &obj(&[("data", d.clone())])) else { panic!() };
        r.into_iter().map(|r| { let k = kind_of(&r); let mut o = match r { Jv::Obj(o) => o, _ => panic!() }; o.set("kind", Jv::s(k)); Jv::Obj(o) }).collect()
    };
    let finish = |base: Jv, from_archive: bool, restored: usize, refs: &[Jv], media: &BTreeMap<String, Jv>| -> Jv {
        let kinds: Vec<Jv> = refs.iter().map(|r| r.get("kind").cloned().unwrap()).collect();
        let present: Vec<Jv> = refs.iter().map(|r| Jv::Bool(media.contains_key(&st(r.get("mediaId").unwrap())))).collect();
        let miss = ask(&m, "importMissing", &obj(&[("kinds", Jv::Arr(kinds)), ("present", Jv::Arr(present))]));
        let Jv::Obj(mut o) = base else { panic!() };
        o.set("fromArchive", Jv::Bool(from_archive));
        o.set("restoredMedia", Jv::Num(restored as f64));
        o.set("missingPhotos", Jv::from_value(&miss["photos"]));
        o.set("missingVoice", Jv::from_value(&miss["voice"]));
        o.set("missingFiles", Jv::from_value(&miss["files"]));
        Jv::Obj(o)
    };
    let mut checked = 0;
    for (i, step) in v["steps"].as_array().unwrap().iter().enumerate() {
        let at = format!("import step {i} {} {}", step["op"], step["label"]);
        let mut error = Value::Null;
        let ret: Jv = match (step["op"].as_str().unwrap(), step["label"].as_str()) {
            ("read", _) => {
                let r = read(step["text"].as_str().unwrap());
                if step["label"] == json!("valid") {
                    export = r.clone();
                }
                r.unwrap_or(Jv::Null)
            }
            ("unhandled", _) => Jv::from_value(&ask(&m, "importUnhandled", &Jv::Obj(Jv::obj()))),
            ("excluded", _) => text(&m, "importExcluded", &Jv::Obj(Jv::obj())),
            ("import", _) => import(export.as_ref().unwrap(), &mut held),
            ("clear", _) => {
                held.clear();
                Jv::Null
            }
            ("importData", Some("plain JSON")) => {
                let d = read(&export.as_ref().unwrap().text()).unwrap();
                let refs = refs_of(&d);
                let base = import(&d, &mut held);
                finish(base, false, 0, &refs, &media)
            }
            ("importData", Some("an archive")) => {
                let entries = zip_entries(&archive);
                let d = read(&String::from_utf8(entries.iter().find(|e| e.0 == "daten.json").unwrap().1.clone()).unwrap()).unwrap();
                let refs = refs_of(&d);
                let names: Vec<Jv> = entries.iter().map(|e| Jv::s(&e.0)).collect();
                let Jv::Arr(plan) = text(&m, "importMediaPlan", &obj(&[("names", Jv::Arr(names)), ("refs", Jv::Arr(refs.clone()))])) else { panic!() };
                for p in &plan {
                    let bytes = &entries[p.get("index").and_then(|n| match n { Jv::Num(n) => Some(*n as usize), _ => None }).unwrap()].1;
                    let url = format!("data:{};base64,{}", st(p.get("mime").unwrap()), base64::engine::general_purpose::STANDARD.encode(bytes));
                    media.insert(st(p.get("mediaId").unwrap()), obj(&[("kind", p.get("kind").cloned().unwrap()), ("origin", p.get("origin").cloned().unwrap()), ("dataUrl", Jv::s(&url)), ("storedAt", Jv::s(NOW))]));
                }
                let base = import(&d, &mut held);
                finish(base, true, plan.len(), &refs, &media)
            }
            ("importData", Some("an archive without daten.json")) => {
                // The web's half: no `daten.json` in the zip.
                error = json!("threw gdpr_import_no_daten");
                Jv::Null
            }
            ("importData", Some("invalid JSON file")) => {
                assert!(read("kaputt").is_none(), "{at}");
                error = json!("threw gdpr_import_invalid");
                Jv::Null
            }
            other => panic!("{at}: no op {other:?}"),
        };
        assert_eq!(step["error"], error, "{at}: error");
        assert_eq!(ret.text(), Jv::parse(step["ret"].as_str().unwrap()).unwrap().text(), "{at}: answer");
        let h = Jv::Arr(held.iter().map(|(k, v)| Jv::Arr(vec![Jv::s(k), Jv::s(v)])).collect());
        assert_eq!(h.text(), Jv::parse(step["held"].as_str().unwrap()).unwrap().text(), "{at}: store");
        let ids = ["cm-1", "cm-2", "cm-3", "cm-4", "orphan", "noext", ".hidden", "cm-gone"];
        let mut mo = Jv::obj();
        for id in ids {
            if let Some(x) = media.get(id) {
                mo.set(id, x.clone());
            }
        }
        assert_eq!(Jv::Obj(mo).text(), Jv::parse(step["media"].as_str().unwrap()).unwrap().text(), "{at}: media");
        checked += 1;
    }
    assert_eq!(checked, v["steps"].as_array().unwrap().len());
}
