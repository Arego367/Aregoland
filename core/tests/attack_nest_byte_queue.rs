//! Attacks on card 10's Nest byte queue (5200c,
//! `core/src/cards/cloud/nest_transport.rs`): an original dropped before any
//! holder confirmed, a file that lay here taken away without this device's
//! consent, an unbound or foreign Nest counted as a holder, this device or a
//! Nest sent to over the mesh, an address that is no holder kept in the queue,
//! a full Nest asked again in the same round, a broken upload taken as held,
//! a drop on the first offer's path, mobile data used by itself, and open
//! transfers without bound. Each asserts the safe outcome.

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

fn end(drop: bool, confirmed: f64, consent: bool, had: Option<bool>) -> Value {
    let mut a = json!({ "q": "offerEnd", "drop": drop, "hold": !drop, "confirmed": confirmed, "consent": consent });
    if let Some(h) = had {
        a["had"] = json!(h);
    }
    q(a)
}

#[test]
fn nothing_is_dropped_before_a_holder_confirmed() {
    for consent in [false, true] {
        for had in [None, Some(false), Some(true)] {
            let e = end(true, 0.0, consent, had);
            assert_eq!(e["do"], "store", "{consent} {had:?}");
            assert_eq!(e["droppedLocal"], false);
        }
    }
    assert_eq!(end(true, -1.0, true, None)["do"], "store");
}

#[test]
fn a_file_that_lay_here_stays_without_consent() {
    assert_eq!(end(true, 1.0, false, None)["do"], "askHad");
    let e = end(true, 2.0, false, Some(true));
    assert_eq!((e["do"].clone(), e["droppedLocal"].clone(), e["heldLocal"].clone()), (json!("keep"), json!(false), json!(true)));
    assert_eq!(end(true, 1.0, false, Some(false))["do"], "preview");
    assert_eq!(end(true, 1.0, true, Some(true))["do"], "preview");
    // Mirrored, never dropped.
    let e = end(false, 3.0, true, Some(true));
    assert_eq!((e["do"].clone(), e["heldLocal"].clone()), (json!("none"), json!(true)));
}

#[test]
fn only_bound_holder_nests_are_targets() {
    let eps = t(json!([{ "url": "u-unbound" }, { "url": "u-foreign", "deviceId": "OTHER" }, { "url": "u-empty", "deviceId": "" }, { "url": "u-1", "deviceId": "N1" }]));
    assert_eq!(q(json!({ "q": "nestTargets", "targets": t(json!(["N1", "N2", ""])), "eps": eps })), json!(["u-1"]));
    let c = q(json!({ "q": "candidates", "known": t(json!(["me", "me"])), "eps": eps }));
    assert_eq!(c, json!(["me", "OTHER", "N1"]));
}

#[test]
fn the_mesh_never_names_this_device_or_a_nest() {
    let eps = t(json!([{ "url": "u-1", "deviceId": "N1" }, { "url": "u-x", "deviceId": "NX" }]));
    let got = q(json!({ "q": "queueTargets", "targets": t(json!(["me", "N1", "NX", "tab", ""])), "eps": eps, "own": t(json!("me")) }));
    assert_eq!(got, json!(["u-1", "u-x", "mesh:tab"]));
    // With no own id yet, every non-Nest holder goes over the mesh.
    let got = q(json!({ "q": "queueTargets", "targets": t(json!(["me"])), "eps": t(json!([])), "own": t(Value::Null) }));
    assert_eq!(got, json!(["mesh:me"]));
}

#[test]
fn a_round_drops_stale_addresses_and_skips_the_full() {
    let got = q(json!({ "q": "queueSteps", "targets": t(json!(["u-gone", "u-full", "mesh:tab", "u-1", "mesh:"])), "due": t(json!(["u-full", "mesh:tab", "u-1", "mesh:"])), "skip": t(json!(["u-full"])) }));
    assert_eq!(got, json!([
        { "url": "u-gone", "do": "drop" },
        { "url": "u-full", "do": "skip" },
        { "url": "mesh:tab", "peer": "tab", "do": "mesh" },
        { "url": "u-1", "do": "nest" },
        { "url": "mesh:", "peer": "", "do": "mesh" },
    ]));
}

#[test]
fn only_a_finished_upload_is_asked_for_its_proof() {
    for (kind, prove, skip) in [("ok", true, false), ("full", false, true), ("interrupted", false, true), ("rejected", false, false), ("OK", false, false)] {
        assert_eq!(q(json!({ "q": "afterUpload", "kind": kind })), json!({ "prove": prove, "skip": skip }), "{kind}");
    }
}

#[test]
fn the_queue_drops_only_with_consent_and_not_on_the_first_offer() {
    let d = |confirmed: f64, drop: bool, given: bool, consent: bool| q(json!({ "q": "queueDrop", "confirmed": confirmed, "drop": drop, "given": given, "consent": consent }));
    assert_eq!(d(1.0, true, false, true), json!(true));
    assert_eq!(d(1.0, true, false, false), json!(false));
    assert_eq!(d(1.0, true, true, true), json!(false));
    assert_eq!(d(0.0, true, false, true), json!(false));
    assert_eq!(d(1.0, false, false, true), json!(false));
}

#[test]
fn mobile_data_only_holds_what_goes_out_by_itself() {
    let w = |auto: bool, defer: bool| q(json!({ "q": "waitsForWifi", "auto": auto, "defer": defer }));
    assert_eq!((w(true, true), w(true, false), w(false, true), w(false, false)), (json!(true), json!(false), json!(false), json!(false)));
}

#[test]
fn open_transfers_stay_bounded() {
    let now = 10_000_000.0;
    let fresh: Vec<f64> = vec![now; 40];
    let gone = q(json!({ "q": "evict", "now": now, "touched": t(json!(fresh)) }));
    assert_eq!(gone.as_array().unwrap().len(), 40 - 15);
    assert_eq!(gone[0], json!(0));
    // A clock that went back never keeps a transfer forever past the cap.
    let future: Vec<f64> = vec![now + 1e9; 16];
    assert_eq!(q(json!({ "q": "evict", "now": now, "touched": t(json!(future)) })), json!([0]));
    let l = q(json!({ "q": "limits" }));
    assert_eq!((l["maxIncoming"].clone(), l["incomingStaleMs"].clone(), l["queueEveryMs"].clone(), l["queueStartMs"].clone(), l["meshTarget"].clone()), (json!(16), json!(300000), json!(600000), json!(15000), json!("mesh:")));
}
