//! Attacks on card 10's Nest byte frames (5200d,
//! `core/src/cards/cloud/nest_transport.rs`): a reply that claims windows of
//! another size, a line answer from a device not asked or with a status out
//! of range, a refusal from a device never asked, a media offer from a device
//! not asked or after another one was taken, an offer whose piece count does
//! not fit its size, of an unknown area or a hash of the wrong form, pieces
//! out of range, a transfer stored on a wrong fingerprint or a failed store
//! acked, media ids of the wrong form, a moment's small version handed out
//! as its original, and a reduce chain that drops the original first. Each
//! asserts the safe outcome.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn q(a: Value) -> Value {
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    match m.query(Card::Cloud, json!({ "nestTransport": a })).unwrap() {
        Value::String(t) => serde_json::from_str(&t).unwrap_or(Value::String(t)),
        v => v,
    }
}

fn t(v: Value) -> Value {
    Value::String(v.to_string())
}

const H: &str = "abababababababababababababababababababababababababababababababab";

#[test]
fn a_reply_resumes_only_in_our_window_size() {
    let r = |k: &str, have: Value, win: Value| q(json!({ "q": "reply", "k": k, "have": t(have), "win": t(win) }));
    assert_eq!(r("need", json!("AQ=="), json!(40)), json!({ "do": "send", "resume": true }));
    for (have, win) in [(json!("AQ=="), json!(20)), (json!("AQ=="), json!("40")), (json!(""), json!(40)), (Value::Null, json!(40))] {
        assert_eq!(r("need", have, win)["resume"], false);
    }
    assert_eq!(r("skip", json!("AQ=="), json!(40)), json!({ "do": "refused", "resume": false }));
    assert_eq!(r("other", Value::Null, Value::Null)["do"], "refused");
    let f = q(json!({ "q": "frame", "size": 0 }));
    assert_eq!((f["chunks"].clone(), f["ackWaitMs"].clone()), (json!(1), json!(60000)));
}

#[test]
fn a_line_answer_only_from_the_nest_asked() {
    let a = |asked: Value, by: &str, status: Value| q(json!({ "q": "lineAnswer", "asked": t(asked), "by": by, "status": t(status), "headers": t(Value::Null), "body": t(Value::Null) }));
    assert_eq!(a(json!("nest"), "other", json!(200))["take"], false);
    assert_eq!(a(Value::Null, "nest", json!(200))["take"], false);
    for s in [json!(0), json!(199), json!(600), json!(200.5), json!("200"), json!(true)] {
        assert_eq!(a(json!("nest"), "nest", s.clone())["status"], json!(502), "{s}");
    }
    assert_eq!(a(json!("nest"), "nest", json!(304))["noBody"], true);
}

#[test]
fn refusals_count_only_from_asked_devices() {
    let c = |via: &str, asked: bool, is_from: bool| q(json!({ "q": "refusalCounts", "via": via, "asked": asked, "isFrom": is_from }));
    assert_eq!(c("mnone", false, true), json!(false));
    assert_eq!(c("mnone", true, false), json!(true));
    assert_eq!(c("failed", true, false), json!(false));
    assert_eq!(c("failed", false, true), json!(true));
    assert_eq!(q(json!({ "q": "allRefused", "refused": 1, "of": 2 })), json!(false));
    assert_eq!(q(json!({ "q": "allRefused", "refused": 2, "of": 2 })), json!(true));
}

#[test]
fn a_media_offer_only_from_an_asked_device_and_the_first() {
    let o = |wanted: bool, asked: bool, from: Value, size: Value, chunks: Value, hash: &str| {
        q(json!({ "q": "mediaOffer", "wanted": wanted, "asked": asked, "from": t(from), "by": "a", "size": t(size), "chunks": t(chunks), "hash": t(json!(hash)) }))["do"].clone()
    };
    assert_eq!(o(true, true, Value::Null, json!(10), json!(1), H), "whole");
    assert_eq!(o(false, true, Value::Null, json!(10), json!(1), H), "skip");
    assert_eq!(o(true, false, Value::Null, json!(10), json!(1), H), "skip");
    assert_eq!(o(true, true, json!("b"), json!(10), json!(1), H), "skip");
    assert_eq!(o(true, true, json!("a"), json!(10), json!(1), H), "whole");
    assert_eq!(o(true, true, Value::Null, json!(10), json!(1_000_000), H), "skip");
    assert_eq!(o(true, true, Value::Null, json!(-24_000), json!(1), H), "skip");
    assert_eq!(o(true, true, Value::Null, json!(10), json!("1"), H), "skip");
    assert_eq!(o(true, true, Value::Null, json!(8_388_608), json!(350), H), "windows");
    assert_eq!(o(true, true, Value::Null, json!(8_388_608), json!(350), "AB"), "whole");
}

#[test]
fn an_offer_of_a_file_is_checked_before_anything() {
    let shape = |size: Value, chunks: Value, hash: &str, area: &str| q(json!({ "q": "offerIn", "size": t(size), "chunks": t(chunks), "hash": t(json!(hash)), "area": t(json!(area)) }))["do"].clone();
    assert_eq!(shape(json!(30_000), json!(2), H, "documents"), "askPlan");
    assert_eq!(shape(json!(30_000), json!(2), H, "music"), "skip");
    assert_eq!(shape(json!(30_000), json!(3), H, "photos"), "skip");
    assert_eq!(shape(json!(30_000), json!(2), &H.to_uppercase(), "videos"), "skip");
    assert_eq!(shape(json!(1e300), json!(2), H, "videos"), "skip");
    let full = |hold: bool, wanted: bool, have: Option<bool>| {
        let mut a = json!({ "q": "offerIn", "size": t(json!(30_000)), "chunks": t(json!(2)), "hash": t(json!(H)), "area": t(json!("photos")), "hold": hold, "wanted": wanted });
        if let Some(h) = have {
            a["have"] = json!(h);
        }
        q(a)["do"].clone()
    };
    assert_eq!(full(false, false, Some(false)), "skip");
    assert_eq!(full(false, true, Some(false)), "whole");
    assert_eq!(full(true, false, None), "askHave");
    assert_eq!(full(true, false, Some(true)), "have");
    assert_eq!(full(true, false, Some(false)), "windows");
}

#[test]
fn pieces_out_of_range_are_dropped() {
    let w = |idx: Value, stored: Value| q(json!({ "q": "windowIn", "idx": t(idx), "chunks": 81, "stored": t(stored) }));
    for idx in [json!(-1), json!(81), json!(1.5), json!("3"), Value::Null] {
        assert_eq!(w(idx.clone(), json!([]))["take"], false, "{idx}");
    }
    assert_eq!(w(json!(41), json!([1]))["take"], false);
    assert_eq!(w(json!(80), json!([0, 1])), json!({ "take": true, "win": 2, "at": 0, "size": 1 }));
    let c = |idx: Value| q(json!({ "q": "chunkIn", "idx": t(idx), "parts": 3 }));
    assert_eq!((c(json!(-1)), c(json!(3)), c(json!(2))), (json!(false), json!(false), json!(true)));
}

#[test]
fn nothing_is_acked_on_a_wrong_fingerprint_or_a_failed_store() {
    let r = |hash_ok: bool, persist: bool, stored: Option<bool>| {
        let mut a = json!({ "q": "received", "hashOk": hash_ok, "persist": persist, "media": false, "wanted": true });
        if let Some(s) = stored {
            a["stored"] = json!(s);
        }
        q(a)
    };
    assert_eq!(r(false, true, None)["ok"], false);
    assert_eq!(r(true, true, None)["do"], "store");
    assert_eq!(r(true, true, Some(false))["ok"], false);
    assert_eq!(r(true, true, Some(true))["give"], "wanted");
    let w = |parts: u32, blob: u32, hash: Option<bool>, media: bool| {
        let mut a = json!({ "q": "windowedEnd", "parts": parts, "count": 3, "blobSize": blob, "size": 100, "media": media, "wanted": false });
        if let Some(h) = hash {
            a["hashOk"] = json!(h);
        }
        q(a)
    };
    assert_eq!(w(2, 100, None, false)["ok"], false);
    assert_eq!(w(3, 99, None, true)["failed"], true);
    assert_eq!(w(3, 100, None, true)["do"], "askHash");
    let bad = w(3, 100, Some(false), true);
    assert_eq!((bad["ok"].clone(), bad["failed"].clone(), bad["dropWindows"].clone()), (json!(false), json!(true), json!(true)));
    let good = w(3, 100, Some(true), true);
    assert_eq!((good["give"].clone(), good["dropWindows"].clone()), (json!("media"), json!(false)));
}

#[test]
fn only_media_ids_of_the_right_form_are_answered() {
    let k = |id: Value| q(json!({ "q": "heldMedia", "id": t(id) }));
    assert_eq!(k(json!("cm-0123456789abcdef")), "chat");
    assert_eq!(k(json!("att-0123456789abcdef0123")), "attachment");
    assert_eq!(k(json!("mom:a")), "moment");
    for id in [json!("cm-0123456789ABCDEF"), json!("cm-0123456789abcdef0"), json!("att-0123"), json!("mom:"), json!(format!("mom:{}", "a".repeat(129))), json!("mom:a/b"), json!(5), Value::Null, json!(" cm-0123456789abcdef")] {
        assert_eq!(k(id.clone()), Value::Null, "{id}");
    }
}

#[test]
fn a_moments_small_version_is_never_its_original() {
    let m = |small: bool, removed: bool| q(json!({ "q": "momentOriginal", "found": true, "removed": removed, "hasMedia": true, "small": small, "mediaId": true }));
    assert_eq!((m(false, false), m(true, false), m(false, true)), (json!(true), json!(false), json!(false)));
    let mm = q(json!({ "q": "momentMedia", "found": true, "inCloud": true, "comma": 10, "head": "image/png", "kind": t(json!("photo")) }));
    assert_eq!(mm["ok"], false);
}

#[test]
fn the_original_goes_last() {
    let c = q(json!({ "q": "reduceChain" }));
    let c: Vec<&str> = c.as_array().unwrap().iter().map(|v| v.as_str().unwrap()).collect();
    assert_eq!(c.last(), Some(&"delete"));
    let at = |s: &str| c.iter().position(|x| *x == s).unwrap();
    assert!(at("consent") < at("local") && at("put") < at("verify") && at("verify") < at("delete"));
    assert_eq!(q(json!({ "q": "reduceFreed", "size": 10, "previewSize": 50 })), json!(0));
}
