//! Card 5's received invitations and the calendar's send queue against the
//! web app's vectors (`day-invitations.json`, cover 4098; writer
//! `scripts/native-shared/vectors/day-invitations.ts`, written before the web
//! ran them on the core), and the attacks on them (`mod attack`). Every step
//! replays through the JSON face as the adapter calls it — the same answer
//! text and the same stored bytes; the clock stands where the writer's stood.

mod people_rig;

use std::sync::atomic::Ordering;

use aregoland_core::doors::LocalKey;
use aregoland_core::js::parse_iso;
use aregoland_core::store::Store;
use aregoland_core::viewmodel::{Card, CoreError};
use people_rig::{rig, s, Rig};
use serde_json::{json, Value};

const KEY: &str = "aregoland_calendar_invitations";

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/day-invitations.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// The answer text as the adapter reads it.
fn answered(r: Result<Value, CoreError>) -> String {
    match r {
        Ok(Value::String(t)) => t,
        Ok(other) => panic!("an answer that is no text: {other}"),
        Err(CoreError::Format(m)) if m.contains("TypeError: ") => json!({ "throws": "TypeError" }).to_string(),
        Err(e) => panic!("{e}"),
    }
}

/// A rig at the writer's clock with the identity and a stored text.
fn rig_at(seed: Option<&str>, me: &str) -> Rig {
    let r = rig();
    r.now.store(parse_iso("2026-10-21T12:00:00.000Z").unwrap(), Ordering::SeqCst);
    r.store.raw_put(&LocalKey::known("aregoland_identity").unwrap(), Some(&json!({ "deviceId": me, "displayName": "Ich" }).to_string()));
    if let Some(t) = seed {
        r.store.raw_put(&LocalKey::known(KEY).unwrap(), Some(t));
    }
    r
}

/// One call of part `invitations`.
fn call(r: &mut Rig, k: &str, q: &str, args: &str) -> String {
    let c = json!({ "invitations": { "q": q, "args": args } });
    if k == "q" { answered(r.m.query(Card::Day, c)) } else { answered(r.m.act(Card::Day, c)) }
}

fn stored(r: &Rig) -> Value {
    r.store.inner.get(&LocalKey::known(KEY).unwrap()).unwrap().map(|b| Value::String(String::from_utf8(b).unwrap())).unwrap_or(Value::Null)
}

#[test]
fn day_invitations_replay() {
    let d = doc();
    let me = s(&d["me"]);
    let mut n = 0;
    for sc in d["scenarios"].as_array().unwrap() {
        let seed = sc["seed"].as_str();
        let mut r = rig_at(seed, &me);
        let name = s(&sc["name"]);
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            r.store.full.store(st["full"] == json!(true), Ordering::SeqCst);
            let got = call(&mut r, &s(&st["k"]), &s(&st["q"]), &s(&st["a"]));
            r.store.full.store(false, Ordering::SeqCst);
            assert_eq!(got, s(&st["r"]), "{name} step {i} ({}): answer to {}", st["q"], st["a"]);
            assert_eq!(stored(&r), st["after"], "{name} step {i} ({}): stored", st["q"]);
            n += 1;
        }
    }
    assert!(n >= 480, "{n} steps");
}

/// Attacks on the invitations: everything here arrives from a peer (an
/// invitation, a cancellation, a split piece's series id) or from an own
/// device's sync that once took one in, and lies in the store.
///
/// 1. A stored entry the calendar cannot draw is never shown — no date, no
///    time, an id that is no id, a title or name that is no text, a span
///    over its limit — and a member that looks like the border's
///    `undefined` mark is an object there, never absent.
/// 2. A merge never moves the organizer: a co-invitee re-sending the same id
///    with his own device as organizer cannot steer the answer (2944c #1).
/// 3. A split piece only joins a series the LINE proves and this person took
///    up, and at most 30 pieces join without asking (3005t).
/// 4. A cancellation of a blocked invitation removes it; nothing of it stays.
/// 5. The queue rules never take a foreign entry for an own one: an
///    un-invitation drops only the invitation of ITS appointment.
/// 6. The shield gives a recipient outside the release list the bare time
///    window — no title, place or note — unless the web says the device is a
///    listed person's.
mod attack {
    use super::*;

    fn v(t: &str) -> Value {
        serde_json::from_str::<Value>(t).unwrap()["v"].clone()
    }

    fn args(v: Value) -> String {
        v.to_string()
    }

    const ME: &str = "me0me0me0me0me0me0me0me0";

    #[test]
    fn broken_stored_entries_stay_hidden() {
        let good = json!({"eventId":"g","date":"2026-10-05","startTime":"10:00","organizerDeviceId":"o"});
        let mut list = vec![good.clone()];
        for (k, bad) in [
            ("date", json!("2026-02-30")), ("startTime", json!("24:00")), ("eventId", json!("")), ("eventId", json!("a\u{0}b")),
            ("organizerDeviceId", json!({"\u{0}u":1})), ("title", json!({"\u{0}u":1})), ("organizerName", json!(["x"])),
            ("endDate", json!("2099-01-01")), ("date", json!(null)),
        ] {
            let mut e = good.clone();
            e[k] = bad;
            e["eventId"] = if k == "eventId" { e["eventId"].clone() } else { json!(format!("b-{k}")) };
            list.push(e);
        }
        let mut r = rig_at(Some(&Value::Array(list).to_string()), ME);
        let got = v(&call(&mut r, "q", "load", "{}"));
        assert_eq!(got, json!([good]));
    }

    #[test]
    fn a_merge_keeps_the_organizer() {
        let seed = json!([{"eventId":"a","title":"T","date":"2026-10-05","startTime":"10:00","duration":"1h","organizerDeviceId":"org","myStatus":"accepted"}]);
        let mut r = rig_at(Some(&seed.to_string()), ME);
        let inv = json!({"eventId":"a","title":"Umgelenkt","date":"2026-10-05","startTime":"10:00","duration":"1h","organizerDeviceId":"thief"});
        let got = v(&call(&mut r, "a", "add", &args(json!({"inv": inv, "tombstoned": false}))));
        assert_eq!(got["record"]["organizerDeviceId"], json!("org"));
        assert_eq!(got["record"]["myStatus"], json!("accepted"));
        // A tombstone blocks a new one only.
        let fresh = json!({"eventId":"n","date":"2026-10-05","startTime":"10:00","organizerDeviceId":"org"});
        let got = v(&call(&mut r, "a", "add", &args(json!({"inv": fresh, "tombstoned": true}))));
        assert_eq!(got["saved"], json!(false));
        assert!(!stored(&r).as_str().unwrap().contains("\"n\""));
    }

    #[test]
    fn a_series_only_under_the_proven_line() {
        let mut list = vec![json!({"eventId":"s","date":"2026-10-05","startTime":"10:00","organizerDeviceId":"org","myStatus":"accepted"})];
        let mut r = rig_at(Some(&Value::Array(list.clone()).to_string()), ME);
        let ask = |r: &mut Rig, ans: Option<Value>| {
            let mut a = json!({"splitFrom":"s","peerId":"line"});
            if let Some(x) = ans { a["ans"] = x; }
            v(&call(r, "q", "series", &args(a)))
        };
        assert_eq!(ask(&mut r, None), json!({"need":[{"k":"proven","t":"org"}]}));
        assert_eq!(ask(&mut r, Some(json!([false]))), json!({"\u{0}u":1}));
        assert_eq!(ask(&mut r, Some(json!([true])))["eventId"], json!("s"));
        // A forged `ans` that is no list asks again; a `true` that is a text is no yes.
        assert!(ask(&mut r, Some(json!("yes")))["need"].is_array());
        assert_eq!(ask(&mut r, Some(json!(["true"]))), json!({"\u{0}u":1}));
        for i in 0..30 {
            list.push(json!({"eventId":format!("p{i}"),"date":"2026-10-05","startTime":"10:00","organizerDeviceId":"org","splitFrom":"s"}));
        }
        let mut r = rig_at(Some(&Value::Array(list).to_string()), ME);
        assert_eq!(ask(&mut r, Some(json!([true]))), json!({"\u{0}u":1}));
    }

    #[test]
    fn a_blocked_invitation_goes_on_cancel() {
        let seed = json!([{"eventId":"b","title":"","blocked":true,"date":"2026-10-05","startTime":"10:00","organizerDeviceId":"org"}]);
        let mut r = rig_at(Some(&seed.to_string()), ME);
        assert_eq!(v(&call(&mut r, "a", "cancel", &args(json!({"eventId":"b","origin":"deleted","at":1})))), json!("removed"));
        assert_eq!(stored(&r), json!("[]"));
    }

    #[test]
    fn an_uninvitation_drops_only_its_own_invitation() {
        let order = |kind: &str, id: &str, receipt: &str| json!({"receipt": receipt, "order": {"kind": kind, "eventId": id}});
        let orders = json!([order("invite", "e1", "r1"), order("invite", "e2", "r2"), order("rsvp", "e1", "r3"), {"receipt":"r4","order":null}]);
        let mut r = rig_at(None, ME);
        let got = v(&call(&mut r, "q", "park", &args(json!({"orders": orders, "item": {"kind":"invite_cancel","eventId":"e1","ackId":"x"}}))));
        assert_eq!(got["drops"], json!(["r1"]));
        assert_eq!(got["sending"], json!("withdraw:event:e1"));
    }

    #[test]
    fn the_shield_withholds_the_content() {
        let ev = json!({"id":"e","title":"Geheim","note":"N","address":"A","date":"2026-10-05","startTime":"09:00","duration":"1h","shielded":true,"shieldedRecipients":["friend"]});
        let mut r = rig_at(None, ME);
        let ask = |r: &mut Rig, ans: Option<Value>| {
            let mut a = json!({"ev": ev, "to": "stranger", "me": ME, "name": "Ich"});
            if let Some(x) = ans { a["ans"] = x; }
            v(&call(r, "q", "message", &args(a)))
        };
        assert_eq!(ask(&mut r, None), json!({"need":[{"k":"same","t":["friend","stranger"]}]}));
        let bare = ask(&mut r, Some(json!([false])));
        assert_eq!(bare["blocked"], json!(true));
        assert_eq!(bare["title"], json!(""));
        assert!(bare.get("note").is_none() && bare.get("address").is_none());
        // The same person's other device sees the content.
        assert_eq!(ask(&mut r, Some(json!([true])))["title"], json!("Geheim"));
        // An empty release list: nobody sees it, and nothing is asked.
        let mut a = json!({"ev": ev, "to": "friend", "me": ME, "name": "Ich"});
        a["ev"]["shieldedRecipients"] = json!([]);
        assert_eq!(v(&call(&mut r, "q", "message", &args(a)))["blocked"], json!(true));
    }

    #[test]
    fn the_group_goes_with_the_invitation() {
        // 4699n: an entry made in a group says so to its invitees and viewers,
        // never in the busy-only variant; the received one shows it.
        let ev = json!({"id":"e","title":"Elternabend","date":"2026-11-10","startTime":"19:30","duration":"1h","organizerDeviceId":ME,
            "invitees":[{"deviceId":"karin"}],"groupId":"grp-1"});
        let mut r = rig_at(None, ME);
        let m = |r: &mut Rig, ev: &Value| v(&call(r, "q", "message", &args(json!({"ev": ev, "to": "karin", "me": ME, "name": "Ich"}))));
        assert_eq!(m(&mut r, &ev)["groupId"], json!("grp-1"));
        let mut none = ev.clone();
        none["groupId"] = json!(null);
        assert!(m(&mut r, &none).get("groupId").is_none());
        let mut sh = ev.clone();
        sh["shielded"] = json!(true);
        sh["shieldedRecipients"] = json!([]);
        assert!(m(&mut r, &sh).get("groupId").is_none());
        let inv = json!({"eventId":"x","title":"T","date":"2026-11-10","startTime":"19:30","duration":"1h","organizerDeviceId":"org","organizerName":"Ola","myStatus":"accepted","receivedAt":"2026-10-30T10:00:00.000Z","groupId":"grp-1"});
        let shown = v(&call(&mut r, "q", "toEvents", &args(json!({"list": [inv.clone()]}))));
        assert_eq!(shown[0]["groupId"], json!("grp-1"));
        let mut plain = inv;
        plain["groupId"] = json!(null);
        let shown = v(&call(&mut r, "q", "toEvents", &args(json!({"list": [plain]}))));
        assert!(shown[0].get("groupId").is_none());
    }

    #[test]
    fn a_viewer_only_looks() {
        // 4115r: Karin is invited, Emma only ticked as viewer, Mia not at all.
        let ev = json!({"id":"e","title":"Elternabend","date":"2026-11-10","startTime":"19:30","duration":"1h","organizerDeviceId":ME,
            "invitees":[{"deviceId":"karin"}],"viewers":["emma","karin"]});
        let mut r = rig_at(None, ME);
        let t = |r: &mut Rig, ev: &Value, ans: Option<Value>| {
            let mut a = json!({"ev": ev, "me": ME});
            if let Some(x) = ans { a["ans"] = x; }
            v(&call(r, "q", "targets", &args(a)))
        };
        assert_eq!(t(&mut r, &ev, None), json!({"need":[{"k":"same","t":["karin","emma"]}]}));
        assert_eq!(t(&mut r, &ev, Some(json!([false]))), json!(["karin", "emma"]));
        // Emma's device is Karin's: she stays an invitee and gets it once.
        assert_eq!(t(&mut r, &ev, Some(json!([true]))), json!(["karin"]));
        let mut none = ev.clone();
        none["viewers"] = json!(null);
        assert_eq!(t(&mut r, &none, None), json!(["karin"]));
        let m = |r: &mut Rig, ev: &Value, to: &str, ans: Option<Value>| {
            let mut a = json!({"ev": ev, "to": to, "me": ME, "name": "Ich"});
            if let Some(x) = ans { a["ans"] = x; }
            v(&call(r, "q", "message", &args(a)))
        };
        // The viewer, directly: only asked whether she is the invitee too.
        assert_eq!(m(&mut r, &ev, "emma", None), json!({"need":[{"k":"same","t":["karin","emma"]}]}));
        let to_viewer = m(&mut r, &ev, "emma", Some(json!([false])));
        assert_eq!((to_viewer["viewer"].clone(), to_viewer["title"].clone()), (json!(true), json!("Elternabend")));
        assert!(m(&mut r, &ev, "emma", Some(json!([true]))).get("viewer").is_none());
        // The invitee never carries the mark, and nothing is asked.
        assert!(m(&mut r, &ev, "karin", None).get("viewer").is_none());
        // A sibling device of the viewer: viewer too.
        assert_eq!(m(&mut r, &ev, "emma2", Some(json!([true, false, false])))["viewer"], json!(true));
        // A blocked one never says viewer.
        let mut sh = ev.clone();
        sh["shielded"] = json!(true);
        sh["shieldedRecipients"] = json!([]);
        let b = m(&mut r, &sh, "emma", Some(json!([false])));
        assert_eq!(b["blocked"], json!(true));
        assert!(b.get("viewer").is_none());
        // Stored, it shows view-only.
        let inv = json!({"eventId":"x","title":"T","date":"2026-11-10","startTime":"19:30","duration":"1h","organizerDeviceId":"org","organizerName":"Ola","myStatus":"accepted","receivedAt":"2026-10-30T10:00:00.000Z","viewer":true});
        let shown = v(&call(&mut r, "q", "toEvents", &args(json!({"list": [inv]}))));
        assert_eq!(shown[0]["viewOnly"], json!(true));
    }

    #[test]
    fn junk_never_crashes() {
        let mut r = rig_at(Some("[{\"eventId\":\"a\",\"date\":\"2026-10-05\",\"startTime\":\"10:00\",\"organizerDeviceId\":\"o\"}]"), ME);
        for q in ["load", "get", "revoked", "series", "keep", "toEvents", "key", "row", "hist", "sending", "park", "item", "byAck", "match", "former", "askItems", "firstReached", "step", "after", "capped", "withheld", "targets", "whitelist", "uninvited", "message"] {
            for a in [json!({}), json!({"item": null, "ev": null, "list": [null], "orders": [null]}), json!({"item": 5, "ev": "x", "list": "x", "orders": {"length": 1}}), json!({"item": {"kind": {"\u{0}\u{0}u": 1}}, "eventId": {"__proto__": 1}, "list": [[]], "orders": [[1]]})] {
                let c = json!({ "invitations": { "q": q, "args": a.to_string() } });
                match r.m.query(Card::Day, c) {
                    Ok(Value::String(_)) => {}
                    Err(CoreError::Format(_)) => {}
                    other => panic!("{q} {a}: {other:?}"),
                }
            }
        }
        for q in ["add", "rsvp", "remove", "cancel", "save"] {
            let c = json!({ "invitations": { "q": q, "args": json!({"inv": {"eventId": [1]}, "eventId": {"x": 1}, "list": null}).to_string() } });
            let _ = r.m.act(Card::Day, c);
        }
    }
}
