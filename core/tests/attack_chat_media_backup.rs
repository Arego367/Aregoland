//! Attacks on the backup source and the preview reduction of chat media
//! (4933i part 2, card App part `chatmediabackup`): a backup file that only
//! looks like a raw envelope (a wrong or cut magic, a head past its 512
//! characters, a head that is no object, a MIME that is no text), a probe
//! longer than any head may be, a reduced medium that tries to go out as an
//! empty shell, a record that does not open, a reduction without consent or
//! of a medium too small or of no picture, freed bytes that would run
//! negative, and broken questions — the core answers the safe way or
//! refuses, and never panics.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn core() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, q: &str, a: Value) -> Result<Value, String> {
    m.query(Card::App, json!({ "chatmediabackup": { "q": q, "a": a.to_string() } })).map_err(|e| e.to_string())
}

const MAGIC: &str = "AREGO-RAW1\n";
const BIG: f64 = 512.0 * 1024.0;

fn media(blob: Option<(&str, &str)>, mime: Option<&str>, data_url: bool, preview: bool) -> Value {
    json!({ "blob": blob.map(|(s, t)| json!({ "size": s, "type": t })), "mime": mime, "dataUrl": data_url, "preview": preview })
}

#[test]
fn a_reduced_medium_never_goes_out_as_an_empty_shell() {
    let m = core();
    // reduced to its preview: nothing to back up (an empty blob would overwrite the original).
    assert_eq!(ask(&m, "read", json!({ "media": media(None, None, false, true) })).unwrap(), Value::Null);
    assert_eq!(ask(&m, "read", json!({ "media": media(None, Some("image/png"), false, false) })).unwrap(), Value::Null);
    assert_eq!(ask(&m, "read", json!({ "media": Value::Null })).unwrap(), Value::Null);
    assert_eq!(ask(&m, "read", json!({ "media": media(None, None, true, true) })).unwrap(), json!({ "from": "dataUrl" }));
    // raw bytes always go out in their envelope, the MIME first, then the blob's type, then the default.
    let head = |mime: Option<&str>, ty: &str| ask(&m, "read", json!({ "media": media(Some(("9", ty)), mime, false, false) })).unwrap()["head"].clone();
    assert_eq!(head(Some("video/mp4"), "image/png"), json!(format!("{MAGIC}{{\"mime\":\"video/mp4\"}}\n")));
    assert_eq!(head(Some(""), "image/png"), json!(format!("{MAGIC}{{\"mime\":\"image/png\"}}\n")));
    assert_eq!(head(None, ""), json!(format!("{MAGIC}{{\"mime\":\"application/octet-stream\"}}\n")));
    // a MIME cannot break out of the head line.
    let h = head(Some("x/y\"}\nAREGO-RAW1\n"), "");
    assert_eq!(h.as_str().unwrap().matches('\n').count(), 2, "{h}");
}

#[test]
fn a_record_that_does_not_open_is_listed_oldest() {
    let m = core();
    let metas = json!([{ "id": "a", "kind": "photo", "storedAt": "2026-01-01T00:00:00.000Z" }, { "id": "b", "kind": "voice", "storedAt": "2026-02-01T00:00:00.000Z" }]);
    let l = ask(&m, "list", json!({ "metas": metas, "unopenable": ["b", "zz"] })).unwrap();
    assert_eq!(l[0]["updatedAt"], json!("2026-01-01T00:00:00.000Z"));
    assert_eq!(l[1]["updatedAt"], json!("1970-01-01T00:00:00.000Z"));
    assert_eq!(l.as_array().unwrap().len(), 2, "never dropped from the list");
    // an id that only resembles an unopenable one keeps its version.
    let l = ask(&m, "list", json!({ "metas": metas, "unopenable": ["B", "a "] })).unwrap();
    assert_eq!(l[0]["updatedAt"], json!("2026-01-01T00:00:00.000Z"));
    assert_eq!(l[1]["updatedAt"], json!("2026-02-01T00:00:00.000Z"));
    assert!(ask(&m, "list", json!({ "metas": metas, "unopenable": [1] })).is_err());
    assert!(ask(&m, "list", json!({ "metas": [{ "kind": "photo" }], "unopenable": [] })).is_err());
    assert!(ask(&m, "list", json!({ "metas": {}, "unopenable": [] })).is_err());
}

#[test]
fn only_a_real_envelope_reads_as_raw_bytes() {
    let m = core();
    let read = |probe: &str| ask(&m, "rawRead", json!({ "probe": probe })).unwrap();
    for probe in ["", "AREGO-RAW1", "arego-raw1\n{}\n", "AREGO-RAW2\n{\"mime\":\"a/b\"}\n", " AREGO-RAW1\n{}\n", "data:AREGO-RAW1\n{}\n", "AREGO-RAW1\n{\"mime\":\"a/b\"}"] {
        assert_eq!(read(probe), Value::Null, "{probe:?}");
    }
    assert_eq!(read(&format!("{MAGIC}\n")), json!({ "mime": "application/octet-stream", "end": 11, "kind": "file" }));
    // a head that is no object or names no truthy MIME gives the default.
    for head in ["null", "[\"audio/ogg\"]", "\"audio/ogg\"", "{\"mime\":\"\"}", "{\"mime\":0}", "{\"mime\":false}", "{\"mime\":null}", "{", "{\"mime\":\"\\ud800\"}", "{\"mime\":1e400}"] {
        let r = read(&format!("{MAGIC}{head}\nBODY"));
        assert_eq!(r["mime"], json!("application/octet-stream"), "{head}");
        assert_eq!(r["kind"], json!("file"), "{head}");
    }
    // a truthy MIME that is no text stays what it is, and has no kind (the web throws).
    let r = read(&format!("{MAGIC}{{\"mime\":5}}\nBODY"));
    assert_eq!((r["mime"].clone(), r["kind"].clone()), (json!(5), Value::Null));
    // the end is a byte offset (5956): the probe carries each byte as one
    // character. `{"mime":"😀"}` is 15 bytes (the emoji four), 13 UTF-16 units.
    let bytes = |b: &[u8]| b.iter().map(|&x| x as char).collect::<String>();
    let r = read(&bytes(format!("{MAGIC}{{\"mime\":\"😀\"}}\nBODY").as_bytes()));
    assert_eq!((r["mime"].clone(), r["end"].clone()), (json!("😀"), json!(11 + 15)));
    // a non-ASCII MIME: the body starts right behind the head's newline, not
    // inside it (the defect of 5956 restored `\nBÖDY` for `BÖDY`).
    let blob = format!("{MAGIC}{{\"mime\":\"bild/ä\"}}\nBÖDY");
    let r = read(&bytes(blob.as_bytes()));
    assert_eq!(r["mime"], json!("bild/ä"));
    assert_eq!(&blob.as_bytes()[r["end"].as_u64().unwrap() as usize + 1..], "BÖDY".as_bytes());
    // a broken byte in the head stays one byte: U+FFFD in the MIME, the end exact.
    let mut b = MAGIC.as_bytes().to_vec();
    b.extend_from_slice(b"{\"mime\":\"a/\xff\"}\nB");
    let r = read(&bytes(&b));
    assert_eq!((r["mime"].clone(), r["end"].clone()), (json!("a/\u{fffd}"), json!(b.len() - 2)));
    // a decoded text is no probe: a character past U+00FF is refused.
    assert!(ask(&m, "rawRead", json!({ "probe": format!("{MAGIC}{{\"mime\":\"ā\"}}\n") })).is_err());
    // the head's end must lie within the 523 characters of the probe; a longer probe is refused.
    let at = |pad: usize| format!("{MAGIC}{{\"mime\":\"a/{}\"}}\n", "x".repeat(pad));
    assert_eq!(read(&at(498))["end"], json!(522));
    assert_eq!(read(&at(498)[..522]), Value::Null);
    assert!(ask(&m, "rawRead", json!({ "probe": at(499) })).is_err());
    assert!(ask(&m, "rawRead", json!({ "probe": "x".repeat(524) })).is_err());
    assert!(ask(&m, "rawRead", json!({ "probe": "é".repeat(523) })).is_ok());
}

#[test]
fn kinds_follow_the_head_not_a_look_alike() {
    let m = core();
    let kind = |mime: &str| ask(&m, "kindForMime", json!({ "mime": mime })).unwrap();
    assert_eq!(kind("audio/ogg"), json!("voice"));
    assert_eq!(kind("audio"), json!("file"));
    assert_eq!(kind("Audio/ogg"), json!("file"));
    assert_eq!(kind(" image/png"), json!("file"));
    assert_eq!(kind("video/"), json!("photo"));
    let data = |lead: &str| ask(&m, "dataKind", json!({ "lead": lead })).unwrap();
    assert_eq!(data("data:audio"), json!("voice"));
    assert_eq!(data("data:audi"), json!("file"));
    assert_eq!(data("data:Audio"), json!("file"));
    assert_eq!(data("data:imag"), json!("file"));
    assert_eq!(data("data:video"), json!("photo"));
    assert_eq!(data("xdata:audio"), json!("file"));
}

#[test]
fn nothing_is_reduced_without_consent_or_a_worthwhile_original() {
    let m = core();
    let big = BIG.to_string();
    let reduce = |consent: bool, media: Option<Value>| {
        let mut a = json!({ "consent": consent });
        if let Some(md) = media {
            a["media"] = md;
        }
        ask(&m, "reduce", a).unwrap()
    };
    // no consent: nothing, not even a read.
    assert_eq!(reduce(false, None), json!({ "do": "none" }));
    assert_eq!(reduce(false, Some(media(Some((&big, "image/png")), Some("image/png"), false, false))), json!({ "do": "none" }));
    assert_eq!(reduce(true, None), json!({ "do": "read" }));
    assert_eq!(reduce(true, Some(Value::Null)), json!({ "do": "none" }));
    // raw bytes: a picture or video from 512 KiB on.
    assert_eq!(reduce(true, Some(media(Some((&big, "image/png")), Some("image/png"), false, false))), json!({ "do": "blob", "mime": "image/png", "make": true }));
    assert_eq!(reduce(true, Some(media(Some((&(BIG - 1.0).to_string(), "image/png")), Some("image/png"), false, false))), json!({ "do": "none" }));
    assert_eq!(reduce(true, Some(media(Some((&big, "image/png")), Some("application/pdf"), false, false))), json!({ "do": "none" }));
    assert_eq!(reduce(true, Some(media(Some((&big, "")), None, false, false))), json!({ "do": "none" }));
    assert_eq!(reduce(true, Some(media(Some(("NaN", "image/png")), None, false, false))), json!({ "do": "none" }));
    assert_eq!(reduce(true, Some(media(Some((&big, "video/mp4")), Some(""), false, true))), json!({ "do": "blob", "mime": "video/mp4", "make": false }));
    // a DataURL: already reduced is nothing.
    assert_eq!(reduce(true, Some(media(None, None, false, true))), json!({ "do": "none" }));
    assert_eq!(reduce(true, Some(media(None, None, true, false))), json!({ "do": "dataUrl", "make": true }));
    let gate = |info: Value| ask(&m, "gate", json!({ "info": info })).unwrap();
    assert_eq!(gate(Value::Null), json!(false));
    assert_eq!(gate(json!({ "mime": "image/png", "size": big })), json!(true));
    assert_eq!(gate(json!({ "mime": "image/png", "size": "Infinity" })), json!(true));
    assert_eq!(gate(json!({ "mime": "image/png", "size": "NaN" })), json!(false));
    assert_eq!(gate(json!({ "mime": "text/html", "size": big })), json!(false));
    assert_eq!(gate(json!({ "mime": "", "size": big })), json!(false));
}

#[test]
fn freed_bytes_never_run_negative() {
    let m = core();
    let freed = |a: &str, b: &str| ask(&m, "freed", json!({ "original": a, "preview": b })).unwrap();
    assert_eq!(freed("100", "30"), json!("70"));
    assert_eq!(freed("30", "100"), json!("0"));
    assert_eq!(freed("0", "0"), json!("0"));
    assert_eq!(freed("NaN", "1"), json!("NaN"));
    assert_eq!(freed("Infinity", "1"), json!("Infinity"));
    assert_eq!(freed("1", "Infinity"), json!("0"));
    assert_eq!(freed("9007199254740993", "0"), json!("9007199254740992"));
}

#[test]
fn the_view_names_what_lies_here() {
    let m = core();
    let view = |md: Value| ask(&m, "view", json!({ "media": md })).unwrap();
    assert_eq!(view(Value::Null), Value::Null);
    assert_eq!(view(media(Some(("3", "")), None, true, true)), json!({ "full": "blobUrl", "preview": true }));
    assert_eq!(view(media(None, None, true, false)), json!({ "full": "dataUrl", "preview": false }));
    assert_eq!(view(media(None, None, false, true)), json!({ "full": null, "preview": true }));
}

#[test]
fn broken_questions_are_refused() {
    let m = core();
    for (q, a) in [
        ("nope", json!({})),
        ("kindForMime", json!({})),
        ("kindForMime", json!({ "mime": 5 })),
        ("dataKind", json!({ "lead": null })),
        ("rawRead", json!({})),
        ("read", json!({})),
        ("read", json!({ "media": [] })),
        ("read", json!({ "media": { "blob": null, "mime": null, "dataUrl": "yes", "preview": false } })),
        ("read", json!({ "media": { "blob": { "size": 3, "type": "" }, "mime": null, "dataUrl": false, "preview": false } })),
        ("view", json!({ "media": { "blob": null, "mime": 5, "dataUrl": true, "preview": false } })),
        ("reduce", json!({ "consent": "yes" })),
        ("gate", json!({ "info": { "mime": "image/png", "size": 5 } })),
        ("freed", json!({ "original": 1, "preview": "0" })),
        ("list", json!({ "metas": [] })),
    ] {
        assert!(ask(&m, q, a.clone()).is_err(), "{q} {a}");
    }
    assert!(m.query(Card::App, json!({ "chatmediabackup": { "q": "read", "a": "[]" } })).is_err());
    assert!(m.query(Card::App, json!({ "chatmediabackup": { "q": "read", "a": "{" } })).is_err());
    assert!(m.query(Card::App, json!({ "chatmediabackup": { "q": "read", "a": "{}", "x": 1 } })).is_err());
    assert!(m.query(Card::App, json!({ "chatmediabackup": { "q": "read" } })).is_err());
}
