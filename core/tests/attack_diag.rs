//! The diagnostics recordings under attack (3642bk; cover 564, the iron rule;
//! 2941i, 3359, 3396): whatever a request, a refusal, the native shell or a
//! caller hands the `diag` part, a forbidden piece never lands in the
//! diagnostics store — no query, no foreign host, no path of a foreign host,
//! no id in a path of our own, no message text of a refusal, no member the
//! line does not have, and nothing at all while a probe is off.

use std::sync::Arc;

use aregoland_core::doors::{families, keys, LocalKey};
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

/// Pieces that must never stand in a recording.
const SECRETS: [&str; 10] = [
    "geheim",
    "X-Amz-Signature",
    "familienfotos",
    "your-objectstorage",
    "K7M2XQ",
    "AC-1234",
    "Mustermann",
    "84.12.3.4",
    "dyndns",
    "SECRET-TOKEN",
];

fn rig() -> (AppModel, Arc<MemoryStore>) {
    let store = Arc::new(MemoryStore::new());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(1_792_584_000_000) };
    (AppModel::new(cx), store)
}

fn act(m: &mut AppModel, a: Value) -> Result<Value, String> {
    m.act(Card::App, json!({ "diag": a })).map_err(|e| e.to_string())
}

fn flush_all(m: &mut AppModel) {
    for p in ["connection", "delivery", "push", "sync", "day", "guardian", "chat", "cloud", "discover", "network", "sensors"] {
        act(m, json!({ "op": "flush", "probe": p })).unwrap();
    }
}

/// Every diagnostics key the store holds, with its text.
fn everything(store: &MemoryStore) -> String {
    let mut keys: Vec<LocalKey> = store.members(&families::AREGOLAND_DIAG_).unwrap();
    keys.push(keys::AREGOLAND_DIAG_NATIVE_PUSH_SEEN.clone());
    keys.iter().filter_map(|k| store.get(k).unwrap().map(|v| format!("{}={}\n", k.name(), String::from_utf8(v).unwrap()))).collect()
}

fn assert_clean(store: &MemoryStore) {
    let all = everything(store);
    for s in SECRETS {
        assert!(!all.contains(s), "„{s}“ landed in the diagnostics store:\n{all}");
    }
}

fn url(hostname: &str, path: &str) -> Value {
    json!({ "hostname": hostname, "host": hostname, "path": path, "app": "app.aregoland.eu" })
}

#[test]
fn a_request_leaves_only_its_shape() {
    let (mut m, store) = rig();
    let requests = [
        // A person's own bucket: host and path are names.
        (url("familienfotos-mueller.nbg1.your-objectstorage.com", "/familienfotos-mueller/blob-1"), 200.0, None),
        // Our own server: the code, the AL-ID in the path become `…`.
        (url("app.aregoland.eu", "/code/K7M2XQ"), 403.0, Some(json!("invalid_signature"))),
        (url("app.aregoland.eu", "/whoami/AC-1234"), 404.0, Some(json!("Kein Konto für Max Mustermann"))),
        // A refusal code longer than a code may be, a message with an id.
        (url("app.aregoland.eu", "/push/reminders"), 409.0, Some(json!(format!("a{}", "b".repeat(48))))),
        (url("app.aregoland.eu", "/push/reminders"), 401.0, Some(json!({ "error": "SECRET-TOKEN" }))),
        // A home IP, a DynDNS name.
        (url("84.12.3.4", "/nest/sync"), 500.0, None),
        (url("familie-mueller.dyndns.org", "/nest/sync"), 200.0, None),
    ];
    for (u, status, refusal) in requests {
        let mut a = json!({ "op": "request", "phase": true, "url": u, "method": "GET", "status": status, "sent": 12, "ms": 3 });
        if let Some(r) = refusal {
            a["refusal"] = r;
        }
        assert_eq!(act(&mut m, a).unwrap()["write"], json!(true));
    }
    // A failure text carries the foreign host after its first 60 characters.
    let error = "TypeError: fetch failed — ENOTFOUND (a long message, long..) familie-mueller.dyndns.org";
    act(&mut m, json!({ "op": "requestFailed", "phase": true, "url": url("familie-mueller.dyndns.org", "/x"), "method": "PUT", "error": error })).unwrap();
    flush_all(&mut m);
    let all = everything(&store);
    assert!(all.contains("host=own-storage path=…"), "{all}");
    assert!(all.contains("host=app.aregoland.eu path=/code/…"), "{all}");
    assert!(all.contains("err=invalid_signature"), "a plain code is kept: {all}");
    assert_clean(&store);
}

#[test]
fn a_query_or_a_member_the_line_does_not_have_is_refused() {
    let (mut m, store) = rig();
    // The address has no place for a query: a caller that sends one is refused, nothing is written.
    let mut u = url("app.aregoland.eu", "/spaces/mine");
    u["search"] = json!("?token=geheim");
    let a = json!({ "op": "request", "phase": true, "url": u, "method": "GET", "status": 200, "sent": 0, "ms": 1 });
    assert!(act(&mut m, a).is_err(), "an unknown member of the address is refused");
    let a = json!({ "op": "log", "phase": true, "probe": "connection", "ev": "socket open", "token": "SECRET-TOKEN" });
    assert!(act(&mut m, a).is_err(), "an unknown member of a line is refused");
    let a = json!({ "op": "requestFailed", "phase": true, "method": "GET", "error": "x", "body": "geheim" });
    assert!(act(&mut m, a).is_err());
    flush_all(&mut m);
    assert_eq!(everything(&store).lines().filter(|l| l.contains("[{")).count(), 0, "no line stands");
    assert_clean(&store);
}

#[test]
fn the_native_mirror_takes_only_its_line() {
    let (mut m, store) = rig();
    let ring = json!([
        { "t": 1_792_584_000_100_i64, "ev": "fcm:push", "d": "type=chat room=r:abc…", "token": "SECRET-TOKEN", "body": "geheim" },
        { "t": 1_792_584_000_200_i64, "ev": "call:ring", "d": "Max Mustermann ruft an" },
        { "t": 1_792_584_000_300_i64, "ev": "fcm:push", "d": { "from": "AC-1234" } },
    ]);
    act(&mut m, json!({ "op": "native", "phase": true, "entries": ring })).unwrap();
    act(&mut m, json!({ "op": "native", "phase": true, "entries": ring.to_string() })).unwrap();
    flush_all(&mut m);
    let all = everything(&store);
    assert!(all.contains("［nativ］ Push angekommen"), "{all}");
    assert_clean(&store);
}

#[test]
fn a_probe_that_is_off_records_nothing() {
    let (mut m, store) = rig();
    // Outside the development phase a probe nobody switched on is off.
    let a = json!({ "op": "log", "phase": false, "probe": "chat", "ev": "sent", "detail": "geheim" });
    assert_eq!(act(&mut m, a).unwrap()["write"], json!(false));
    act(&mut m, json!({ "op": "setEnabled", "probe": "network", "on": false })).unwrap();
    let a = json!({ "op": "request", "phase": true, "url": url("app.aregoland.eu", "/code/K7M2XQ"), "method": "GET", "status": 200, "sent": 0, "ms": 1 });
    assert_eq!(act(&mut m, a).unwrap()["write"], json!(false));
    act(&mut m, json!({ "op": "setEnabled", "probe": "push", "on": false })).unwrap();
    let ring = json!([{ "t": 5, "ev": "fcm:push", "d": "geheim" }]);
    assert_eq!(act(&mut m, json!({ "op": "native", "phase": true, "entries": ring })).unwrap()["write"], json!(false));
    act(&mut m, json!({ "op": "setAll", "phase": true, "on": false })).unwrap();
    for p in ["connection", "push", "sync"] {
        let a = json!({ "op": "log", "phase": true, "probe": p, "ev": "x", "detail": "SECRET-TOKEN" });
        assert_eq!(act(&mut m, a).unwrap()["write"], json!(false), "{p}");
    }
    flush_all(&mut m);
    for k in store.members(&families::AREGOLAND_DIAG_).unwrap() {
        let v = String::from_utf8(store.get(&k).unwrap().unwrap()).unwrap();
        // The switches, empty rings, and the native watermark (it moves with the probe off, 3360).
        let watermark = k.name() == keys::AREGOLAND_DIAG_NATIVE_PUSH_SEEN.name() && v == "5";
        assert!(k.name().ends_with("_enabled") || v == "[]" || watermark, "{}={v}", k.name());
    }
    assert_clean(&store);
}

/// 3832b: the PC shell has no ShellInfo — its head named the platform „Browser/PWA"
/// (#141, a Windows app). With its edition the head names the PC shell; without, the
/// browser stays the browser, and a member of the wrong shape is refused.
#[test]
fn the_pc_shell_is_named_in_the_head() {
    let (m, _) = rig();
    let head = |pc: Value| {
        let header = json!({ "freshness": "App-Stand: x", "appState": "a", "shell": null, "nativeShell": false, "pcShell": pc, "heap": null, "driven": false });
        m.query(Card::App, json!({ "diag": { "q": "text", "probe": "connection", "title": "Verbindung", "since": null, "header": header, "zone": [] } }))
    };
    let text = head(json!("Windows v0.0.59")).unwrap();
    assert!(text.as_str().unwrap().contains("\nPlattform: PC-Hülle Windows v0.0.59\n"), "{text}");
    let text = head(Value::Null).unwrap();
    assert!(text.as_str().unwrap().contains("\nPlattform: Browser/PWA\n"), "{text}");
    assert!(head(json!(7)).is_err(), "a pcShell that is no string is refused");
}
