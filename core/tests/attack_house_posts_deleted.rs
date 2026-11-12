//! 4713e: a house sync's deleted posts and the house co-member under attack.
//! `postsDeletedBySender` (lists): only a sender who may delete THAT post
//! deletes it — author (a sibling device counts), founder, admin, own
//! account, or for a Termin a role with `createEvents`; only posts held
//! here, each once; junk deletes nothing. `coMember` (store): only a peer in
//! the same stored roster as me counts, never myself, never an empty id.

use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn model_with(store: Arc<MemoryStore>) -> AppModel {
    AppModel::new(Context { store, world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn members() -> Value {
    json!([
        { "deviceId": "founder", "role": "founder" },
        { "deviceId": "trainer", "role": "Trainer", "memberDevices": { "devices": [{ "deviceId": "trainer-pc" }] } },
        { "deviceId": "lena", "role": "Spieler" },
    ])
}

fn posts() -> Value {
    json!([
        { "id": "ev-1", "badge": "event", "authorId": "founder" },
        { "id": "ev-2", "badge": "event", "authorId": "trainer" },
        { "id": "news-1", "badge": "news", "authorId": "founder" },
    ])
}

fn auth(founder: bool, admin: bool, own: bool, perms: Value) -> Value {
    json!({ "founder": founder, "admin": admin, "self": own, "perms": perms })
}

fn ask(incoming: Value, auth: Value, sender: &str) -> Value {
    let q = json!({ "lists": {
        "q": "postsDeletedBySender", "localPosts": posts().to_string(), "incoming": incoming.to_string(),
        "auth": auth.to_string(), "sender": json!(sender).to_string(), "members": members().to_string(),
    }});
    let out = model_with(Arc::new(MemoryStore::default())).query(Card::House, q).unwrap();
    serde_json::from_str(out.as_str().unwrap()).unwrap()
}

#[test]
fn only_who_may_delete_that_post_deletes_it() {
    let all = json!(["ev-1", "ev-2", "news-1"]);
    assert_eq!(ask(all.clone(), auth(true, false, false, json!([])), "founder"), json!(["ev-1", "ev-2", "news-1"]));
    assert_eq!(ask(all.clone(), auth(false, true, false, json!([])), "x"), json!(["ev-1", "ev-2", "news-1"]), "an admin");
    assert_eq!(ask(all.clone(), auth(false, false, true, json!([])), "x"), json!(["ev-1", "ev-2", "news-1"]), "my own device");
    assert_eq!(ask(all.clone(), auth(false, false, false, json!([])), "lena"), json!([]), "a plain member forges deletions: nothing");
    assert_eq!(ask(all.clone(), auth(false, false, false, json!([])), "trainer"), json!(["ev-2"]), "the author deletes only his own");
    assert_eq!(ask(all.clone(), auth(false, false, false, json!([])), "trainer-pc"), json!(["ev-2"]), "from his sibling device too");
    assert_eq!(ask(all, auth(false, false, false, json!(["createEvents"])), "lena"), json!(["ev-1", "ev-2"]), "„Termine erstellen“ deletes Termine, no news");
}

#[test]
fn foreign_replayed_and_junk_ids_delete_nothing_twice() {
    let f = auth(true, false, false, json!([]));
    assert_eq!(ask(json!(["ev-other-house"]), f.clone(), "founder"), json!([]));
    assert_eq!(ask(json!(["ev-1", "ev-1", "ev-1"]), f.clone(), "founder"), json!(["ev-1"]));
    assert_eq!(ask(json!(["x".repeat(201)]), f.clone(), "founder"), json!([]));
    for junk in [json!("ev-1"), json!(5), json!({ "0": "ev-1" }), json!([5, null, { "id": "ev-1" }, ""]), Value::Null] {
        assert_eq!(ask(junk.clone(), f.clone(), "founder"), json!([]), "{junk}");
    }
    // A forged author field that is no text gives no author right.
    let q = json!({ "lists": {
        "q": "postsDeletedBySender", "localPosts": json!([{ "id": "p", "authorId": 5 }]).to_string(), "incoming": json!(["p"]).to_string(),
        "auth": auth(false, false, false, json!([])).to_string(), "sender": json!(5).to_string(), "members": members().to_string(),
    }});
    let out = model_with(Arc::new(MemoryStore::default())).query(Card::House, q).unwrap();
    assert_eq!(serde_json::from_str::<Value>(out.as_str().unwrap()).unwrap(), json!([]));
}

fn co(store: &Arc<MemoryStore>, peer: Value, me: Value) -> Value {
    model_with(store.clone()).query(Card::House, json!({ "store": { "q": "coMember", "peer": peer.to_string(), "me": me.to_string() } })).unwrap()
}

#[test]
fn a_co_member_is_one_of_the_same_roster() {
    let store = Arc::new(MemoryStore::default());
    store.put(&keys::AREGOLAND_SPACES, json!([
        { "id": "h1", "founderId": "founder", "members": members() },
        { "id": "h2", "founderId": "other", "members": [{ "deviceId": "other", "role": "founder" }, { "deviceId": "stranger", "role": "guest" }] },
    ]).to_string().as_bytes()).unwrap();
    assert_eq!(co(&store, json!("lena"), json!("founder")), json!(true));
    assert_eq!(co(&store, json!("trainer-pc"), json!("founder")), json!(true), "a proven sibling device");
    assert_eq!(co(&store, json!("stranger"), json!("founder")), json!(false), "a member of another house only");
    assert_eq!(co(&store, json!("founder"), json!("founder")), json!(false), "never myself");
    for junk in [json!(""), json!(5), Value::Null, json!({ "deviceId": "lena" })] {
        assert_eq!(co(&store, junk.clone(), json!("founder")), json!(false), "{junk}");
    }
    assert_eq!(co(&Arc::new(MemoryStore::default()), json!("lena"), json!("founder")), json!(false), "no house stored");
}
