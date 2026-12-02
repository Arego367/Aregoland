//! The export archive (4457t) against the web app's vectors
//! (app-export-archive.json; writer `scripts/native-shared/vectors/app-export-archive.ts`,
//! written before the web ran its rules on the core): from what the device
//! held, the media references, the analysis, which media go in under which
//! name and the archive's texts built through the `dataExport` part's JSON
//! face are the very answers and files the web built.

use std::sync::Arc;

use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn rig() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) })
}

fn ask(m: &AppModel, q: &str, input: &Jv) -> Value {
    m.query(Card::App, json!({ "dataExport": { "q": q, "input": input.text() } })).unwrap_or_else(|e| panic!("{q}: {e}"))
}

fn obj(members: &[(&str, Jv)]) -> Jv {
    let mut o = Jv::obj();
    for (k, v) in members {
        o.set(k, v.clone());
    }
    Jv::Obj(o)
}

fn jv(t: &str) -> Jv {
    Jv::parse(t).unwrap()
}

fn s(v: &str) -> Jv {
    Jv::s(v)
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

#[test]
fn the_export_archive_step_by_step() {
    let p = format!("{}/../native/shared/generated/vectors/app-export-archive.json", env!("CARGO_MANIFEST_DIR"));
    let v: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let seed = jv(v["seed"].as_str().unwrap());
    let m = rig();
    let held = |key: &str| -> Jv {
        let Some(Jv::Arr(keys)) = seed.get("keys") else { panic!() };
        keys.iter().find_map(|p| match p {
            Jv::Arr(kv) if kv.first().is_some_and(|k| k.is_str(key)) => kv.get(1).cloned(),
            _ => None,
        }).unwrap_or(Jv::Null)
    };
    // The active part's refs, as `analyzeGdprMedia` gathers them.
    let msgs: Vec<Jv> = match seed.get("keys") {
        Some(Jv::Arr(keys)) => keys.iter().filter(|p| matches!(p, Jv::Arr(kv) if kv.first().and_then(Jv::as_str).is_some_and(|k| String::from_utf16_lossy(k).starts_with("aregoland_msg_")))).cloned().collect(),
        _ => Vec::new(),
    };
    let chat = jv(ask(&m, "archiveChatRefs", &obj(&[("sources", Jv::Arr(vec![obj(&[("msgs", Jv::Arr(msgs)), ("space", held("aregoland_space_chats"))])]))])).as_str().unwrap());
    let Jv::Arr(chat) = chat else { panic!() };
    let seen: Vec<Jv> = chat.iter().map(|r| r.get("mediaId").cloned().unwrap()).collect();
    let other = jv(ask(&m, "archiveOtherRefs", &obj(&[("seen", Jv::Arr(seen)), ("moments", held("aregoland_moments")), ("archived", s("[]")), ("diary", held("aregoland_diary_entries"))])).as_str().unwrap());
    let Jv::Arr(other) = other else { panic!() };
    let refs: Vec<Jv> = chat.into_iter().chain(other).collect();
    let media = seed.get("media").cloned().unwrap();
    let results: Vec<Jv> = refs.iter().map(|r| {
        let id = String::from_utf16_lossy(r.get("mediaId").and_then(Jv::as_str).unwrap_or(&[]));
        match media.get(&id) {
            Some(Jv::Arr(kd)) => {
                let url: Vec<u16> = kd[1].as_str().unwrap().to_vec();
                let comma = url.iter().position(|u| *u == b',' as u16).map_or(-1.0, |c| c as f64);
                obj(&[("kind", kd[0].clone()), ("comma", Jv::Num(comma)), ("length", Jv::Num(url.len() as f64)), ("tail", Jv::Str(url[url.len().saturating_sub(2)..].to_vec())), ("head", Jv::Str(url[..url.len().min(512)].to_vec()))])
            }
            _ => Jv::Null,
        }
    }).collect();
    let analysis = jv(ask(&m, "archiveAnalyze", &obj(&[("refs", Jv::Arr(refs)), ("results", Jv::Arr(results))])).as_str().unwrap());
    let mut checked = 0;
    for (i, step) in v["steps"].as_array().unwrap().iter().enumerate() {
        let at = format!("archive step {i} {} {}", step["op"], step["label"]);
        let want = jv(step["ret"].as_str().unwrap());
        match step["op"].as_str().unwrap() {
            "analyze" if step["part"] == json!("active") => {
                assert_eq!(analysis.text(), want.text(), "{at}");
                checked += 1;
            }
            "analyze" => {
                let empty = jv(ask(&m, "archiveAnalyze", &obj(&[("refs", Jv::Arr(vec![])), ("results", Jv::Arr(vec![]))])).as_str().unwrap());
                assert_eq!(empty.text(), want.text(), "{at}");
                checked += 1;
            }
            "archive" => {
                let Jv::Arr(entries) = want else { panic!() };
                let file = |name: &str| entries.iter().find_map(|e| match e {
                    Jv::Arr(kv) if kv.first().is_some_and(|k| k.is_str(name)) => kv.get(1).and_then(Jv::as_str).map(String::from_utf16_lossy),
                    _ => None,
                });
                let data = jv(step["data"].as_str().unwrap());
                let Jv::Arr(others) = jv(step["others"].as_str().unwrap()) else { panic!() };
                let mut parts: Vec<(String, Jv)> = Vec::new();
                if !matches!(data, Jv::Null) {
                    parts.push((String::new(), data));
                }
                for o in others {
                    parts.push((String::from_utf16_lossy(o.get("folder").and_then(Jv::as_str).unwrap()), o.get("exportData").cloned().unwrap()));
                }
                for (base, ed) in &parts {
                    let gaps = ed.get("gaps").cloned().unwrap_or(Jv::Null);
                    if matches!(&gaps, Jv::Arr(g) if !g.is_empty()) {
                        assert_eq!(ask(&m, "archiveGapText", &obj(&[("gaps", gaps)])).as_str().map(String::from), file(&format!("{base}fehlende-daten.txt")), "{at}: gaps");
                    }
                    let oms = ed.get("omissions").cloned().unwrap_or(Jv::Null);
                    if matches!(&oms, Jv::Arr(g) if !g.is_empty()) {
                        assert_eq!(ask(&m, "archiveOmissionText", &obj(&[("omissions", oms)])).as_str().map(String::from), file(&format!("{base}nicht-im-export.txt")), "{at}: omissions");
                    }
                    let a = ask(&m, "archiveAuskunft", &obj(&[("categories", ed.get("categories").cloned().unwrap_or(Jv::Arr(vec![])))]));
                    assert_eq!(a.as_str().map(String::from), file(&format!("{base}auskunft.txt")), "{at}: Auskunft");
                }
                // The media by the choice, and the missing ones.
                let plan = ask(&m, "archivePlan", &obj(&[("present", analysis.get("present").cloned().unwrap()), ("selection", Jv::from_value(&step["selection"]))]));
                let present = match analysis.get("present") { Some(Jv::Arr(p)) => p.clone(), _ => vec![] };
                let names: Vec<String> = entries.iter().filter_map(|e| match e {
                    Jv::Arr(kv) => kv.first().and_then(Jv::as_str).map(String::from_utf16_lossy).filter(|n| n.starts_with("medien/")),
                    _ => None,
                }).collect();
                // The web's half: a medium whose bytes do not decode (`atob` throws) goes to the missing list.
                let decodes = |r: &Jv| -> bool {
                    let id = String::from_utf16_lossy(r.get("mediaId").and_then(Jv::as_str).unwrap_or(&[]));
                    let Some(Jv::Arr(kd)) = media.get(&id) else { return false };
                    let url = String::from_utf16_lossy(kd[1].as_str().unwrap());
                    let b64 = url.split_once(',').map_or(url.as_str(), |(_, b)| b);
                    b64.chars().all(|c| c.is_ascii_alphanumeric() || c == '+' || c == '/' || c == '=')
                };
                let mut planned = Vec::new();
                let Some(Jv::Arr(mut missing)) = analysis.get("missingRefs").cloned() else { panic!() };
                for p in plan.as_array().unwrap() {
                    let r = present[p["index"].as_u64().unwrap() as usize].get("ref").cloned().unwrap();
                    if decodes(&r) {
                        planned.push(p["path"].as_str().unwrap().to_string());
                    } else {
                        missing.push(r);
                    }
                }
                assert_eq!(planned, names, "{at}: the media and their names");
                let kinds: Vec<Jv> = missing.iter().map(|r| s(kind_of(r))).collect();
                let tz = step["tz"].as_f64().unwrap();
                let whens: Vec<Jv> = missing.iter().map(|r| match r.get("timestamp").and_then(Jv::as_str).map(String::from_utf16_lossy).and_then(|t| aregoland_core::js::parse_iso(&t)) {
                    Some(ms) => obj(&[("ms", Jv::Num(ms as f64)), ("offset", Jv::Num(tz))]),
                    None => obj(&[("ms", Jv::Null), ("offset", Jv::Null)]),
                }).collect();
                let mt = ask(&m, "archiveMissingText", &obj(&[("refs", Jv::Arr(missing.clone())), ("kinds", Jv::Arr(kinds)), ("whens", Jv::Arr(whens))]));
                assert_eq!(mt.as_str().map(String::from), file("fehlende-medien.txt").or_else(|| if missing.is_empty() { None } else { Some(String::new()) }), "{at}: fehlende-medien.txt");
                checked += 1;
            }
            "identityParts" => {
                let Jv::Arr(parts) = want else { panic!() };
                let ids_jv = held("aregoland_identities").as_str().map(|t| jv(&String::from_utf16_lossy(t))).unwrap();
                let Jv::Arr(ids_list) = ids_jv.clone() else { panic!() };
                let ids = Jv::Arr(ids_list.clone());
                let ids_list = ids_list;
                let shown: Vec<&Jv> = ids_list.iter().filter(|r| !r.get("hidden").is_some_and(Jv::truthy)).collect();
                for (n, (p, rec)) in parts.iter().zip(shown.clone()).enumerate() {
                    let name = rec.get("nickname").cloned().unwrap();
                    let folder = jv(ask(&m, "archiveFolder", &obj(&[("index", Jv::Num(3.0 + n as f64)), ("name", name)])).as_str().unwrap());
                    let Jv::Arr(pf) = p else { panic!() };
                    assert_eq!(folder.text(), pf[0].text(), "{at}: folder {n}");
                    // 4457ah: the part itself is the core's — the record as the registry
                    // handed it (read back from the part, without its places), no keys on
                    // this device, so no server part but its gap.
                    let want = jv(&String::from_utf16_lossy(pf[1].as_str().unwrap()));
                    let Some(Jv::Arr(cats)) = want.get("categories") else { panic!() };
                    let Some(Jv::Obj(rec)) = cats[0].get("data").cloned() else { panic!() };
                    let mut rec = rec;
                    rec.remove("orte");
                    let part = ask(&m, "identityPart", &obj(&[("record", Jv::Obj(rec)), ("bindings", Jv::Arr(vec![])), ("exportDate", want.get("exportDate").cloned().unwrap()), ("appVersion", want.get("appVersion").cloned().unwrap()), ("server", Jv::Null)]));
                    assert_eq!(part.as_str().unwrap(), want.text(), "{at}: part {n}");
                }
                // Which profiles get a part: not the hidden one, not the active one.
                let chosen = ask(&m, "identityChosen", &obj(&[("records", ids.clone()), ("active", Jv::Null)]));
                let ids_of: Vec<Jv> = chosen.as_array().unwrap().iter().map(|n| ids_list[n.as_u64().unwrap() as usize].get("id").cloned().unwrap()).collect();
                let want_ids: Vec<Jv> = parts.iter().map(|p| {
                    let Jv::Arr(pf) = p else { panic!() };
                    jv(&String::from_utf16_lossy(pf[1].as_str().unwrap())).get("categories").and_then(|c| if let Jv::Arr(c) = c { c[0].get("data").and_then(|d| d.get("id")).cloned() } else { None }).unwrap()
                }).collect();
                assert_eq!(Jv::Arr(ids_of).text(), Jv::Arr(want_ids).text(), "{at}: which profiles");
                checked += 1;
            }
            other => panic!("{at}: no op {other}"),
        }
    }
    assert_eq!(checked, v["steps"].as_array().unwrap().len());
}
