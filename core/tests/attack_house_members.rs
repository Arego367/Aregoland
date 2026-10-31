//! Card 6's member records under attack (4010e): forged, replayed, foreign and
//! over-long input against what a member says about itself (its AL-ID, its
//! name, „I was here"), the founder's clean-up, the bundle gate on the roster
//! and the meta line, and the house's AL-H-ID — through the JSON face, on the
//! real keys, bundles and signed records of the vector file
//! (house-members.json). The signature checks are the core's own account card.

use std::cell::Cell;
use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::js::parse_iso;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const NOW: f64 = 1_792_584_000_000.0;
const DAY: f64 = 86_400_000.0;

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-members.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn case<'a>(doc: &'a Value, name: &str) -> &'a Value {
    doc["cases"].as_array().unwrap().iter().find(|c| c["name"] == name).unwrap_or_else(|| panic!("no case {name}"))
}

fn made(doc: &Value, name: &str) -> Value {
    serde_json::from_str(case(doc, name)["ret"].as_str().unwrap()).unwrap()
}

fn iso(ms: f64) -> String {
    aregoland_core::transport::sync::json::iso(ms as i64)
}

struct W {
    store: Arc<MemoryStore>,
    m: AppModel,
    account: AppModel,
    genuine: Vec<Value>,
    learns: Cell<usize>,
    chains: Cell<usize>,
    device: Value,
}

impl W {
    fn new(doc: &Value, seed_case: &str) -> W {
        let store = Arc::new(MemoryStore::default());
        let seed = &case(doc, seed_case)["seed"];
        if let Some(t) = seed["aregoland_spaces"].as_str() {
            store.put(&keys::AREGOLAND_SPACES, t.as_bytes()).unwrap();
        }
        let m = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| NOW as i64) });
        let account = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
        W { store, m, account, genuine: doc["genuine"].as_array().unwrap().clone(), learns: Cell::new(0), chains: Cell::new(0), device: case(doc, "al-h-id grant: the founder")["device"].clone() }
    }

    fn spaces(&self) -> Value {
        self.store.get(&keys::AREGOLAND_SPACES).unwrap().map(|b| serde_json::from_slice(&b).unwrap()).unwrap_or(json!([]))
    }

    fn member(&self, space: &str, id: &str) -> Value {
        let all = self.spaces();
        let house = all.as_array().unwrap().iter().find(|s| s["id"] == space).cloned().unwrap_or(Value::Null);
        house["members"].as_array().and_then(|l| l.iter().find(|m| m["deviceId"] == id).cloned()).unwrap_or(Value::Null)
    }

    /// One op through the roles part; a writer's last round is an action.
    fn op(&mut self, op: &str, args: Value, write: bool) -> Value {
        let base: Map<String, Value> = args.as_object().unwrap().iter().map(|(k, v)| (k.clone(), json!(v.to_string()))).collect();
        let mut answers = Map::new();
        for _ in 0..2000 {
            let mut q = base.clone();
            q.insert("clock".into(), json!(NOW.to_string()));
            q.insert("q".into(), json!(op));
            q.insert("answers".into(), Value::Object(answers.clone()));
            let done = self.m.query(Card::House, json!({ "roles": q })).expect("the core answers");
            let Some(need) = done.get("need").filter(|_| done.is_object()).cloned() else {
                let out = if write {
                    let mut q = base.clone();
                    q.insert("clock".into(), json!(NOW.to_string()));
                    q.insert("op".into(), json!(op));
                    q.insert("answers".into(), Value::Object(answers));
                    self.m.act(Card::House, json!({ "roles": q })).expect("the core writes")
                } else {
                    done
                };
                return out.as_str().map(|s| serde_json::from_str(s).unwrap()).unwrap_or(Value::Null);
            };
            for n in need.as_array().unwrap() {
                let a: Vec<Value> = n["args"].as_array().unwrap().clone();
                let p = |i: usize| -> Value { a[i].as_str().map(|t| serde_json::from_str(t).unwrap()).unwrap_or(Value::Null) };
                let ans = match n["fn"].as_str().unwrap() {
                    "chain" => {
                        self.chains.set(self.chains.get() + 1);
                        let mut q: Map<String, Value> = ["sender", "identity", "account", "cert", "payload", "sig"].iter().zip(&a).filter(|(_, v)| v.is_string()).map(|(k, v)| ((*k).to_string(), v.clone())).collect();
                        q.insert("q".into(), json!("chain"));
                        q.insert("stored".into(), json!(true));
                        self.account.query(Card::Account, json!({ "cert": q })).unwrap()
                    }
                    "retired" => json!(false),
                    "dateParse" => parse_iso(p(0).as_str().unwrap()).map_or(Value::Null, |ms| json!(ms as f64)),
                    "alId" => Value::Null,
                    "fold" => json!(p(0).as_str().unwrap().trim().to_lowercase()),
                    "learn" => {
                        self.learns.set(self.learns.get() + 1);
                        let (id, offer) = (p(0), p(1));
                        let ok = self.genuine.iter().any(|g| g["id"] == id && g["offer"] == offer && g["ok"] == true);
                        json!({ "ok": ok, "learned": ok })
                    }
                    "signer" => self.device["signer"].clone(),
                    "sibling" => self.device["sibling"].clone(),
                    "cert" => self.device["cert"].clone(),
                    f => panic!("unexpected need {f}"),
                };
                answers.insert(n["key"].as_str().unwrap().to_string(), ans);
            }
        }
        panic!("{op}: still asking");
    }
}

/// The member's AL-ID: only its own, never a double, never past the future cap,
/// never a new member, never an over-long or malformed one.
#[test]
fn a_members_al_id_cannot_be_forged() {
    let doc = vectors();
    let (f, m) = (doc["people"]["F"]["id"].as_str().unwrap().to_string(), doc["people"]["M"]["id"].as_str().unwrap().to_string());
    let s = "space-4010-members";
    let msg = |dev: &str, al: &str, at: f64| json!({ "kind": "space-member-al-id", "space_id": s, "device_id": dev, "al_id": al, "al_id_at": iso(at) });
    let mut w = W::new(&doc, "al-id in: a member's own");
    let before = w.member(s, "anna");
    // Somebody else's entry, from a member and from a stranger.
    w.op("applyIncomingMemberAlId", json!({ "payload": msg("anna", "AL-EVIL-0001", NOW), "senderDeviceId": m, "me": f }), true);
    assert_eq!(w.member(s, "anna"), before, "a member set another's AL-ID");
    let x = doc["people"]["X"]["id"].as_str().unwrap();
    w.op("applyIncomingMemberAlId", json!({ "payload": msg(x, "AL-X-0001", NOW), "senderDeviceId": x, "me": f }), true);
    assert_eq!(w.member(s, x), Value::Null, "a stranger with the house id wrote itself into the roster");
    // A double of another member's AL-ID, in another case.
    w.op("applyIncomingMemberAlId", json!({ "payload": msg(&m, "al-ANNA-0001", NOW), "senderDeviceId": m, "me": f }), true);
    assert_eq!(w.member(s, &m)["alId"], "AL-MIA-0001", "a member took another's AL-ID");
    // Over-long and malformed.
    for bad in ["AL-".to_string() + &"A".repeat(40), "AL MIA".into(), "AL-\u{202e}MIA".into(), String::new()] {
        w.op("applyIncomingMemberAlId", json!({ "payload": msg(&m, &bad, NOW), "senderDeviceId": m, "me": f }), true);
        assert_eq!(w.member(s, &m)["alId"], "AL-MIA-0001", "a malformed AL-ID was taken: {bad:?}");
    }
    // A stamp a year ahead is capped to now: an honest later one still wins.
    w.op("applyIncomingMemberAlId", json!({ "payload": msg(&m, "AL-MIA-0002", NOW + 365.0 * DAY), "senderDeviceId": m, "me": f }), true);
    let e = w.member(s, &m);
    assert_eq!((e["alId"].as_str(), e["alIdAt"].as_str()), (Some("AL-MIA-0002"), Some(iso(NOW).as_str())), "the future stamp was not capped");
    // A replay of the older message changes nothing.
    w.op("applyIncomingMemberAlId", json!({ "payload": msg(&m, "AL-MIA-0001", NOW - DAY), "senderDeviceId": m, "me": f }), true);
    assert_eq!(w.member(s, &m)["alId"], "AL-MIA-0002", "a replayed older AL-ID won");
}

/// A name: own only, bounded, never in a full-name house, never a new entry.
#[test]
fn a_members_name_cannot_be_forged() {
    let doc = vectors();
    let (f, m) = (doc["people"]["F"]["id"].as_str().unwrap().to_string(), doc["people"]["M"]["id"].as_str().unwrap().to_string());
    let msg = |s: &str, dev: &str, name: &str| json!({ "kind": "space-member-name", "space_id": s, "device_id": dev, "display_name": name, "name_at": iso(NOW - 1000.0) });
    let mut w = W::new(&doc, "name in: a member's own");
    let anna = w.member("space-4010-members", "anna");
    assert_eq!(w.op("applyIncomingMemberName", json!({ "payload": msg("space-4010-members", "anna", "Hacker"), "senderDeviceId": m, "me": f }), true)["ret"], false);
    assert_eq!(w.member("space-4010-members", "anna"), anna);
    for long in [201usize, 10_000] {
        let r = w.op("applyIncomingMemberName", json!({ "payload": msg("space-4010-members", &m, &"x".repeat(long)), "senderDeviceId": m, "me": f }), true);
        assert_eq!(r["ret"], false, "a name of {long} units was taken");
    }
    assert_eq!(w.op("applyIncomingMemberName", json!({ "payload": msg("space-4010-verein", &m, "Mia"), "senderDeviceId": m, "me": f }), true)["ret"], false, "a full-name house took a nickname");
    assert_eq!(w.member("space-4010-verein", &m)["displayName"], "Mia Muster");
    assert_eq!(w.op("applyIncomingMemberName", json!({ "payload": msg("space-4010-members", "emil", "Emil"), "senderDeviceId": "emil", "me": f }), true)["ret"], false, "an entry without a name got one");
    assert_eq!(w.op("applyIncomingMemberName", json!({ "payload": msg("space-4010-members", &f, "Ich"), "senderDeviceId": f, "me": f }), true)["ret"], false, "my own name was set from outside");
}

/// „I was here": nobody keeps another alive, a device of nobody claims nothing,
/// the future is capped, the stamp never goes back.
#[test]
fn a_members_last_seen_cannot_be_forged() {
    let doc = vectors();
    let m = doc["people"]["M"]["id"].as_str().unwrap().to_string();
    let s = "space-4010-members";
    let msg = |dev: &str, at: f64| json!({ "kind": "space-member-seen", "space_id": s, "device_id": dev, "last_seen": iso(at) });
    let mut w = W::new(&doc, "seen in: a member's own");
    let ben = w.member(s, "ben");
    w.op("applyIncomingMemberSeen", json!({ "payload": msg("ben", NOW), "senderDeviceId": m }), true);
    assert_eq!(w.member(s, "ben"), ben, "a member kept another alive");
    w.op("applyIncomingMemberSeen", json!({ "payload": msg("ben", NOW), "senderDeviceId": "m-tablet" }), true);
    assert_eq!(w.member(s, "ben"), ben, "a sibling device of another member kept ben alive");
    w.op("applyIncomingMemberSeen", json!({ "payload": msg(&m, NOW + 10.0 * 365.0 * DAY), "senderDeviceId": m }), true);
    assert_eq!(w.member(s, &m)["lastSeen"], iso(NOW), "a stamp ten years ahead was not capped");
    w.op("applyIncomingMemberSeen", json!({ "payload": msg(&m, NOW - 30.0 * DAY), "senderDeviceId": m }), true);
    assert_eq!(w.member(s, &m)["lastSeen"], iso(NOW), "the stamp went back");
}

/// The clean-up never touches the founder (field or role) or this device, even
/// with a decision list that names them.
#[test]
fn the_cleanup_never_removes_the_founder() {
    let doc = vectors();
    let f = doc["people"]["F"]["id"].as_str().unwrap().to_string();
    let mut w = W::new(&doc, "cleanup apply: guest and remove");
    let members: Value = serde_json::from_str(case(&doc, "cleanup apply: guest and remove")["args"]["args"].as_str().unwrap()).unwrap();
    let all = members["members"].clone();
    let mut decisions = Map::new();
    for m in all.as_array().unwrap() {
        decisions.insert(m["deviceId"].as_str().unwrap().into(), json!("remove"));
    }
    let r = w.op("applyMemberCleanup", json!({ "args": { "members": all, "decisions": decisions, "founderId": "someone-else", "selfDeviceId": "cara", "nowMs": NOW } }), false);
    let kept: Vec<&str> = r["members"].as_array().unwrap().iter().map(|m| m["deviceId"].as_str().unwrap()).collect();
    assert!(kept.contains(&f.as_str()), "the founder by role was removed");
    assert!(kept.contains(&"dora"), "a member with the founder role was removed");
    assert!(kept.contains(&"cara"), "this device removed itself");
    let removed = r["removedIds"].as_array().unwrap();
    assert!(!removed.iter().any(|x| x == &json!(f) || x == "dora" || x == "cara"));
    // Removed is a tombstone, so a union merge does not bring them back.
    let tomb: Vec<&str> = r["removedMembers"].as_array().unwrap().iter().map(|t| t["deviceId"].as_str().unwrap()).collect();
    for id in removed {
        assert!(tomb.contains(&id.as_str().unwrap()), "{id} removed without a tombstone");
    }
}

/// The bundle gate: a stranger or our own echo is never verified or learned,
/// a forged or foreign bundle is never taken, a flood of the same bundle costs
/// one check, and a member's other devices stop at the cap.
#[test]
fn the_bundle_gate_takes_only_genuine_bundles_of_members() {
    let doc = vectors();
    let f = doc["people"]["F"]["id"].as_str().unwrap().to_string();
    let frame: Value = serde_json::from_str(case(&doc, "frame: own")["ret"].as_str().unwrap()).unwrap();
    let b1 = frame["responderId"].as_str().unwrap().to_string();
    let offer = json!({ "publicKeyJwk": frame["publicKeyJwk"], "bundle": frame["bundle"] });
    let mut w = W::new(&doc, "accept frame: a member announces");
    // Not a member, our echo, another house: refused before any check.
    for (data, me) in [
        (json!({ "type": "space-bundle", "spaceId": "space-4010-members", "responderId": "stranger", "publicKeyJwk": offer["publicKeyJwk"], "bundle": offer["bundle"] }), f.clone()),
        (frame.clone(), b1.clone()),
        (json!({ "type": "space-bundle", "spaceId": "space-4010-verein", "responderId": b1, "publicKeyJwk": offer["publicKeyJwk"], "bundle": offer["bundle"] }), f.clone()),
    ] {
        let r = w.op("acceptSpaceBundleFrame", json!({ "data": data, "expectedSpaceId": "space-4010-members", "myDeviceId": me }), false);
        assert_eq!(r["peerId"], Value::Null);
    }
    assert_eq!(w.learns.get(), 0, "the gate checked a bundle of a stranger");
    // A forged one is checked and refused.
    let mut forged = frame.clone();
    forged["bundle"]["signedPreKeyId"] = json!(99);
    let r = w.op("acceptSpaceBundleFrame", json!({ "data": forged, "expectedSpaceId": "space-4010-members", "myDeviceId": f }), false);
    assert_eq!(r["peerId"], Value::Null, "a forged bundle was taken");
    let r = w.op("acceptSpaceBundleFrame", json!({ "data": frame, "expectedSpaceId": "space-4010-members", "myDeviceId": f }), false);
    assert_eq!(r["peerId"], json!(b1), "the genuine bundle was refused");
    // A roster of 3,000 entries of the same bundle we hold costs no check at all.
    w.learns.set(0);
    let local = json!([{ "deviceId": b1, "signalBundle": offer }]);
    let flood: Vec<Value> = (0..3000).map(|_| json!({ "deviceId": b1, "signalBundle": offer })).collect();
    let best = w.op("computeBestMemberBundles", json!({ "localMembers": local, "incomingMembers": flood }), false);
    assert_eq!(w.learns.get(), 0, "a flood of a known bundle was verified");
    assert_eq!(best, json!([[b1, offer]]));
    // A foreign key under a member's id is checked and not taken.
    let foreign = json!({ "publicKeyJwk": { "kty": "EC", "x": "AAAA", "y": "BBBB", "crv": "P-256" }, "bundle": offer["bundle"] });
    let best = w.op("computeBestMemberBundles", json!({ "localMembers": local, "incomingMembers": [{ "deviceId": b1, "signalBundle": foreign }] }), false);
    assert_eq!(best, json!([[b1, offer]]), "a foreign key displaced the member's bundle");
    // A proof listing 100 devices: at most 16 checks.
    w.learns.set(0);
    let devices: Vec<Value> = (0..100).map(|i| json!({ "deviceId": format!("dev-{i}") })).collect();
    let bundles: Map<String, Value> = (0..100).map(|i| (format!("dev-{i}"), offer.clone())).collect();
    w.op("computeBestDeviceBundles", json!({ "localMembers": [], "incomingMembers": [{ "deviceId": "m", "deviceBundles": bundles }], "verifiedDevices": [["m", { "devices": devices }]] }), false);
    assert_eq!(w.learns.get(), 16, "the other devices were not capped");
}

/// The house's AL-H-ID: forged, foreign, from another founder, replayed older,
/// too old or ahead of time — none is taken, the local one stays.
#[test]
fn the_house_al_h_id_cannot_be_forged_or_replayed() {
    let doc = vectors();
    let f = doc["people"]["F"]["id"].as_str().unwrap().to_string();
    let x = doc["people"]["X"]["id"].as_str().unwrap().to_string();
    let g = made(&doc, "al-h-id grant: the founder");
    let s = "space-4010-members";
    let mut w = W::new(&doc, "al-h-id incoming: a newer one comes");
    let take = |w: &mut W, local: &Value, incoming: Value, founder: &str| w.op("resolveIncomingSpaceAlIdGrant", json!({ "args": { "spaceId": s, "founderId": founder, "localGrant": local, "incomingGrant": incoming, "now": NOW } }), false);
    let mut forged = g.clone();
    forged["al_id"] = json!("AL-H-9999-0001");
    forged["issued_at"] = json!(NOW - DAY);
    let mut foreign = g.clone();
    foreign["space_id"] = json!("space-4010-verein");
    foreign["issued_at"] = json!(NOW - DAY);
    let mut ahead = g.clone();
    ahead["issued_at"] = json!(NOW + DAY);
    let mut older = g.clone();
    older["issued_at"] = json!(NOW - 200.0 * DAY);
    for (label, inc) in [("forged", forged), ("foreign", foreign), ("ahead", ahead)] {
        let r = take(&mut w, &g, inc, &f);
        assert_eq!((r["via"].as_str(), &r["alIdGrant"]), (Some("local"), &g), "{label} grant was taken");
    }
    // A replay of an older genuine one is not even checked.
    w.chains.set(0);
    let r = take(&mut w, &g, older.clone(), &f);
    assert_eq!(r["alIdGrant"], g);
    assert_eq!(w.chains.get(), 0, "an older grant was checked");
    // Too old to be taken fresh (180 days), even with no local one.
    let r = take(&mut w, &Value::Null, made(&doc, "al-h-id grant: the founder").as_object().map(|_| older).unwrap(), &f);
    assert_eq!(r["alIdGrant"], Value::Null, "a 200-day-old grant was taken fresh");
    // The founder changed: the old founder's grant falls away, nobody else's is taken.
    let r = take(&mut w, &g, Value::Null, &x);
    assert_eq!(r, json!({ "via": "local" }), "the old founder's grant stayed after the hand-over");
    // A member's device shows the grant's id only, never a value that came along unsigned.
    let shown = w.op("spaceAlIdForDisplay", json!({ "space": { "id": s, "founderId": f, "alId": "AL-H-FAKE-0001", "alIdGrant": g }, "myDeviceId": "someone" }), false);
    assert_eq!(shown, g["al_id"]);
}
