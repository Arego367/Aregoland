//! Attacks on the account card's guardian audit part (3900d): the child's
//! log is what guardians did at this account, and the open relay lets anyone
//! send a child device a package — so a note must not be forged, bent after
//! signing, moved from another child or replayed into a second entry; the
//! core's accept must hold its checks even when called without the check
//! first; a rebind is all or nothing; nothing the child once saw is ever
//! overwritten; and a broken entry from an own device never gets in.

use std::sync::Arc;

use aregoland_core::crypto::P256Secret;
use aregoland_core::doors::keys;
use aregoland_core::formats::account::{public_jwk, sign_data};
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const ME: &str = "c0ffee00c0ffee00c0ffee00";
const G: &str = "9a9a9a9a9a9a9a9a9a9a9a9a";
const AT: &str = "2026-11-03T09:00:00.000Z";

fn rig() -> (AppModel, Arc<MemoryStore>) {
    let store = Arc::new(MemoryStore::new());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(1_793_696_400_000) };
    (AppModel::new(cx), store)
}

fn ask(m: &AppModel, q: Value) -> Value {
    m.query(Card::Account, json!({ "guardianAudit": q })).unwrap()
}

fn act(m: &mut AppModel, a: Value) -> Value {
    m.act(Card::Account, json!({ "guardianAudit": a })).unwrap()
}

fn data(m: &AppModel, child: &str, aktion: &str, at: &str) -> String {
    ask(m, json!({ "q": "noteData", "child": child, "aktion": aktion, "timestamp": at })).as_str().unwrap().to_string()
}

fn note(child: &str, aktion: &str, at: &str, sig: &str) -> Value {
    json!({ "child_id": child, "guardian_id": G, "kategorie": "konto", "aktion": aktion, "timestamp": at, "signature": sig })
}

fn accept(m: &mut AppModel, p: &Value, key: &P256Secret) -> Value {
    act(m, json!({ "op": "noteAccept", "me": ME, "payload": p.to_string(), "jwk": public_jwk(&key.public()).to_string() }))
}

fn log(store: &MemoryStore) -> Vec<Value> {
    store.get(&keys::AREGOLAND_CHILD_GUARDIAN_AUDIT).unwrap().map_or(Vec::new(), |b| serde_json::from_slice(&b).unwrap())
}

#[test]
fn a_note_cannot_be_forged_bent_moved_or_replayed() {
    let (mut m, store) = rig();
    let (g, evil) = (P256Secret::generate().unwrap(), P256Secret::generate().unwrap());
    let sig = sign_data(&g, &data(&m, ME, "account_anchor_read", AT));
    let good = note(ME, "account_anchor_read", AT, &sig);
    assert_eq!(accept(&mut m, &good, &g)["accepted"], json!(true));
    assert_eq!(log(&store).len(), 1);
    // Replayed: accepted (the guardian's outbox lets go), but no second entry.
    assert_eq!(accept(&mut m, &good, &g)["inserted"], json!(false));
    assert_eq!(log(&store).len(), 1);
    // Bent after signing: another action, another time. (`account_anchor_read`
    // and `account_anchor_created` sign the same string — the server decides
    // which it was —, so the swap between those two is not caught, as before.)
    for bent in [note(ME, "art20_export", AT, &sig), note(ME, "removed_by_guardian", AT, &sig), note(ME, "account_anchor_read", "2026-11-03T09:00:01.000Z", &sig)] {
        assert_eq!(accept(&mut m, &bent, &g), json!({ "refused": "bad-signature" }), "{bent}");
    }
    // Moved from another child: signed over that child's id.
    let other = sign_data(&g, &data(&m, "OTHER", "art20_export", AT));
    assert_eq!(accept(&mut m, &note(ME, "art20_export", AT, &other), &g), json!({ "refused": "bad-signature" }));
    // Signed by someone else, checked against the guardian's key.
    let forged = sign_data(&evil, &data(&m, ME, "removed_by_guardian", AT));
    assert_eq!(accept(&mut m, &note(ME, "removed_by_guardian", AT, &forged), &g), json!({ "refused": "bad-signature" }));
    assert_eq!(log(&store).len(), 1, "nothing of it got in");
}

#[test]
fn the_accept_holds_its_checks_without_the_check_first() {
    let (mut m, store) = rig();
    let g = P256Secret::generate().unwrap();
    // A note for another child, signed correctly for it.
    let sig = sign_data(&g, &data(&m, "OTHER", "account_anchor_read", AT));
    assert_eq!(accept(&mut m, &note("OTHER", "account_anchor_read", AT, &sig), &g), json!({ "refused": "other-child" }));
    // A kind with its own way, signed over a string that would match.
    let sig = sign_data(&g, &data(&m, ME, "account_anchor_read", AT));
    let mut p = note(ME, "approve_contact", AT, &sig);
    p["kategorie"] = json!("contact_approval");
    assert_eq!(accept(&mut m, &p, &g), json!({ "refused": "unknown-action" }));
    // A time that is none.
    assert_eq!(accept(&mut m, &note(ME, "account_anchor_read", "soon", &sig), &g), json!({ "refused": "bad-time" }));
    // A private key handed in is no key to check against.
    let out = act(&mut m, json!({ "op": "noteAccept", "me": ME, "payload": note(ME, "account_anchor_read", AT, &sig).to_string(), "jwk": json!({ "kty": "EC", "crv": "P-256", "d": "x" }).to_string() }));
    assert_eq!(out, json!({ "refused": "bad-signature" }));
    assert!(log(&store).is_empty());
}

#[test]
fn a_rebind_is_all_or_nothing() {
    let (mut m, store) = rig();
    let g = P256Secret::generate().unwrap();
    let list = [("konto", "account_anchor_read", AT), ("export", "art20_export", "2026-11-03T09:05:00.000Z")];
    let entries: Vec<(String, String, String)> = list.iter().map(|(k, a, t)| (k.to_string(), a.to_string(), t.to_string())).collect();
    let liste = m.query(Card::Account, json!({ "guardianNotes": { "q": "rebindList", "entries": entries.iter().map(|(k, a, t)| json!({ "kategorie": k, "aktion": a, "timestamp": t })).collect::<Vec<_>>() } })).unwrap();
    let signed = m.query(Card::Account, json!({ "guardianNotes": { "q": "signed", "kind": "guardianAuditRebind", "args": [ME, G, liste] } })).unwrap();
    let sig = sign_data(&g, signed.as_str().unwrap());
    let mut smuggled: Vec<Value> = list.iter().map(|(k, a, t)| json!({ "kategorie": k, "aktion": a, "timestamp": t })).collect();
    smuggled.push(json!({ "kategorie": "konto", "aktion": "account_anchor_created", "timestamp": AT }));
    let p = json!({ "child_id": ME, "guardian_id": G, "entries": smuggled, "signature": sig });
    let out = act(&mut m, json!({ "op": "rebindAccept", "me": ME, "payload": p.to_string(), "jwk": public_jwk(&g.public()).to_string() }));
    assert_eq!(out, json!({ "refused": "bad-signature" }));
    assert!(log(&store).is_empty(), "not even the two signed entries");
    smuggled.pop();
    let p = json!({ "child_id": ME, "guardian_id": G, "entries": smuggled, "signature": sig });
    let out = act(&mut m, json!({ "op": "rebindAccept", "me": ME, "payload": p.to_string(), "jwk": public_jwk(&g.public()).to_string() }));
    assert_eq!(out["inserted"].as_array().unwrap().len(), 2);
}

#[test]
fn nothing_the_child_saw_is_overwritten_and_no_broken_entry_gets_in() {
    let (mut m, store) = rig();
    act(&mut m, json!({ "op": "recordVerified", "guardian": G, "kategorie": "fsk", "aktion": "update", "timestamp": AT }));
    let before = log(&store);
    // The same id with other content: an entry whose id names the first one.
    let id = format!("{G}|fsk|update|{AT}");
    store.put(&keys::AREGOLAND_CHILD_GUARDIAN_AUDIT, json!([before[0], { "id": "x" }]).to_string().as_bytes()).unwrap();
    let out = act(&mut m, json!({ "op": "recordVerified", "guardian": G, "kategorie": "fsk", "aktion": "update", "timestamp": AT }));
    assert_eq!(out["inserted"], json!(false));
    assert_eq!(log(&store)[0]["id"], json!(id));
    // The pot's check: only a well-formed entry with a real time.
    let ok = json!({ "id": "a", "guardianId": "", "kategorie": "k", "aktion": "a", "zeitstempel": AT });
    assert_eq!(ask(&m, json!({ "q": "childValid", "entry": ok.to_string() })), json!(true));
    for (k, bad) in [("id", json!("")), ("kategorie", json!("")), ("aktion", json!(5)), ("zeitstempel", json!("soon")), ("zeitstempel", json!(1_793_696_400_000_i64)), ("guardianId", json!(null))] {
        let mut e = ok.clone();
        e[k] = bad.clone();
        assert_eq!(ask(&m, json!({ "q": "childValid", "entry": e.to_string() })), json!(false), "{k} = {bad}");
    }
    assert_eq!(ask(&m, json!({ "q": "childValid", "entry": "null" })), json!(false));
}
