//! The N2 frame (3642j): the doors as types match the web app's lists, the
//! sealed profile store holds what it promises, and the view-model contract
//! carries a module from action to change notice.

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;

use aregoland_core::doors::{families, keys, DeliveryKind, LocalKey, Reach, StayReason, Way, ALL_FAMILIES, ALL_KEYS};
use aregoland_core::store::sqlite::SqliteStore;
use aregoland_core::store::{MemoryStore, Store, StoreError};
use aregoland_core::viewmodel::{Card, Changes, Clock, Context, CoreError, ViewModel};
use aregoland_core::world::World;

fn generated(rel: &str) -> serde_json::Value {
    let p = format!("{}/../native/shared/generated/{rel}", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

#[test]
fn every_declared_store_key_is_a_core_key_with_the_same_reach() {
    let doc = generated("doors/local-keys.json");
    let list = doc["keys"].as_array().unwrap();
    assert!(list.len() > 300, "the list is the whole app's, several hundred keys");
    let fixed = list.iter().filter(|k| !k["family"].as_bool().unwrap()).count();
    assert_eq!(ALL_KEYS.len(), fixed);
    assert_eq!(ALL_FAMILIES.len(), list.len() - fixed);
    for k in list {
        let name = k["name"].as_str().unwrap();
        let want = &k["reach"];
        let reach = if k["family"].as_bool().unwrap() {
            ALL_FAMILIES.iter().find(|f| f.prefix() == name).unwrap_or_else(|| panic!("family {name}")).reach()
        } else {
            ALL_KEYS.iter().find(|f| f.name() == name).unwrap_or_else(|| panic!("key {name}")).reach()
        };
        let got = match reach {
            Reach::Stays(r) => serde_json::json!({ "stays": format!("{r:?}").to_lowercase() }),
            Reach::Travels(Way::Pot(p)) => serde_json::json!({ "travels": "pot", "pot": p }),
            Reach::Travels(w) => serde_json::json!({ "travels": format!("{w:?}").to_lowercase() }),
        };
        assert_eq!(&got, want, "{name}");
    }
}

#[test]
fn every_delivery_row_is_a_kind_and_back() {
    let doc = generated("vectors/delivery-rules.json");
    let rows = doc["kinds"].as_array().unwrap();
    assert_eq!(rows.len(), DeliveryKind::ALL.len());
    for r in rows {
        let name = r["kind"].as_str().unwrap();
        let kind = DeliveryKind::from_wire(name).unwrap_or_else(|| panic!("{name} has no kind"));
        let rule = kind.rule();
        assert_eq!(rule.targets, r["rule"]["targets"]["how"].as_str().unwrap(), "{name}");
        assert_eq!(rule.mirror_via, r["rule"]["mirror"]["via"].as_str().unwrap(), "{name}");
        assert_eq!(rule.offline, r["rule"]["offline"]["then"].as_str().unwrap(), "{name}");
        assert_eq!(rule.cleared_by, r["rule"]["durability"]["clearedBy"].as_str(), "{name}");
    }
    assert_eq!(DeliveryKind::from_wire("telegram"), None);
    assert_eq!(DeliveryKind::Message.as_str(), "message");
}

#[test]
fn known_finds_keys_and_family_members_and_nothing_else() {
    let first = &ALL_KEYS[0];
    assert_eq!(LocalKey::known(first.name()).as_ref(), Some(first));
    let fam = ALL_FAMILIES.iter().find(|f| f.prefix().len() > 6).unwrap();
    let member = LocalKey::known(&format!("{}room-1", fam.prefix())).unwrap();
    assert!(fam.holds(&member) || ALL_FAMILIES.iter().any(|g| g.prefix().len() > fam.prefix().len() && g.holds(&member)));
    assert_eq!(LocalKey::known("not_a_key_of_this_app"), None);
    assert_eq!(LocalKey::known(fam.prefix()).filter(|k| k.name() == fam.prefix() && !ALL_KEYS.contains(k)), None);
}

const SEAL: [u8; 32] = [7u8; 32];

fn round_trip(store: &dyn Store) {
    let k = keys::AREGOLAND_THEME.clone();
    assert_eq!(store.get(&k).unwrap(), None);
    store.put(&k, b"dark").unwrap();
    assert_eq!(store.get(&k).unwrap().as_deref(), Some(&b"dark"[..]));
    store.put(&k, b"light").unwrap();
    assert_eq!(store.get(&k).unwrap().as_deref(), Some(&b"light"[..]));
    store.remove(&k).unwrap();
    assert_eq!(store.get(&k).unwrap(), None);

    let fam = families::AREGOLAND_PINBOARD_PENDING_;
    for room in ["b", "a", "c"] {
        store.put(&fam.key(room), room.as_bytes()).unwrap();
    }
    // A key outside the family must not count.
    store.put(&keys::AREGOLAND_THEME, b"x").unwrap();
    let names: Vec<String> = store.members(&fam).unwrap().iter().map(|k| k.name().to_string()).collect();
    assert_eq!(names, ["a", "b", "c"].map(|r| format!("{}{r}", fam.prefix())));
}

#[test]
fn memory_and_sqlite_stores_behave_the_same() {
    round_trip(&MemoryStore::new());
    round_trip(&SqliteStore::in_memory(&SEAL).unwrap());
}

/// Attack test: the file read raw holds no plain text, a value moved to
/// another key does not open, and another seal key opens nothing.
#[test]
fn attack_sealed_store_file() {
    let dir = std::env::temp_dir().join(format!("aregoland-core-frame-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("p.sqlite");
    let _ = std::fs::remove_file(&path);
    let secret = b"Geheimnis-im-Speicher-3642j";
    {
        let s = SqliteStore::open(&path, &SEAL).unwrap();
        s.put(&keys::AREGOLAND_THEME, secret).unwrap();
    }
    let mut raw = std::fs::read(&path).unwrap();
    for side in ["-wal", "-shm"] {
        if let Ok(b) = std::fs::read(format!("{}{side}", path.display())) {
            raw.extend(b);
        }
    }
    assert!(!raw.windows(secret.len()).any(|w| w == secret), "plain text in the store file");

    let other = SqliteStore::open(&path, &[8u8; 32]).unwrap();
    assert!(matches!(other.get(&keys::AREGOLAND_THEME), Err(StoreError::Sealed(_))));

    // Move the sealed bytes of one key under another name: refused.
    let conn = rusqlite::Connection::open(&path).unwrap();
    conn.execute(
        "INSERT INTO kv (name, value) SELECT ?1, value FROM kv WHERE name = ?2",
        rusqlite::params![keys::AREGOLAND_LANGUAGE.name(), keys::AREGOLAND_THEME.name()],
    )
    .unwrap();
    drop(conn);
    let s = SqliteStore::open(&path, &SEAL).unwrap();
    assert!(matches!(s.get(&keys::AREGOLAND_LANGUAGE), Err(StoreError::Sealed(_))));
    assert_eq!(s.get(&keys::AREGOLAND_THEME).unwrap().as_deref(), Some(&secret[..]));
    std::fs::remove_dir_all(&dir).unwrap();
}

/// A view model as the module steps will write them: state in the store under
/// a declared key, an action that a rule can refuse, a change notice.
struct Counter;

impl ViewModel for Counter {
    const CARD: Card = Card::App;
    type Read = u32;
    type Action = u32;
    type Query = ();
    type Done = ();

    fn read(&self, cx: &Context) -> Result<u32, CoreError> {
        Ok(match cx.store.get(&keys::AREGOLAND_THEME)? {
            Some(b) => String::from_utf8(b).map_err(|e| CoreError::Format(e.to_string()))?.parse().map_err(|_| CoreError::Format("not a number".into()))?,
            None => 0,
        })
    }

    fn act(&mut self, cx: &Context, add: u32) -> Result<(), CoreError> {
        if add == 0 {
            return Err(CoreError::Refused("add-nothing"));
        }
        let now = self.read(cx)? + add;
        cx.store.put(&keys::AREGOLAND_THEME, now.to_string().as_bytes())?;
        cx.changes.changed(Self::CARD);
        Ok(())
    }
}

#[test]
fn a_view_model_reads_acts_and_tells() {
    let cx = Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) };
    let heard = Arc::new(AtomicUsize::new(0));
    let h = heard.clone();
    let id = cx.changes.subscribe(move |card| {
        assert_eq!(card, Card::App);
        h.fetch_add(1, Ordering::SeqCst);
    });
    let mut vm = Counter;
    assert_eq!(vm.read(&cx).unwrap(), 0);
    vm.act(&cx, 2).unwrap();
    vm.act(&cx, 3).unwrap();
    assert_eq!(vm.read(&cx).unwrap(), 5);
    assert_eq!(vm.act(&cx, 0), Err(CoreError::Refused("add-nothing")));
    assert_eq!(heard.load(Ordering::SeqCst), 2, "a refused action tells nobody");
    cx.changes.unsubscribe(id);
    vm.act(&cx, 1).unwrap();
    assert_eq!(heard.load(Ordering::SeqCst), 2);
    assert_eq!(Card::ALL.len(), 14);
    assert!(matches!(keys::AREGOLAND_THEME.reach(), Reach::Stays(_) | Reach::Travels(_)));
    let _ = StayReason::Secret;
}

/// 3642n: the JSON face and the registry the web and the bindings go through.
#[test]
fn the_app_model_carries_a_module_as_json() {
    use aregoland_core::viewmodel::{AppModel, CARD_NOT_IN_CORE};
    use serde_json::json;
    let cx = Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) };
    let mut m = AppModel::empty(cx);
    assert_eq!(m.read(Card::App), Err(CoreError::Refused(CARD_NOT_IN_CORE)));
    m.add(Box::new(Counter));
    assert_eq!(m.cards(), vec![Card::App]);
    assert_eq!(m.read(Card::App).unwrap(), json!(0));
    assert_eq!(m.act(Card::App, json!(4)).unwrap(), json!(null));
    assert_eq!(m.read(Card::App).unwrap(), json!(4));
    // An action of the wrong shape is a format error, never a guess.
    assert!(matches!(m.act(Card::App, json!("4")), Err(CoreError::Format(_))));
    assert!(matches!(m.act(Card::App, json!(-1)), Err(CoreError::Format(_))));
    assert_eq!(m.act(Card::App, json!(0)), Err(CoreError::Refused("add-nothing")));
    assert_eq!(m.act(Card::Day, json!(1)), Err(CoreError::Refused(CARD_NOT_IN_CORE)));
    assert_eq!(m.read(Card::App).unwrap(), json!(4));
    assert_eq!(m.query(Card::App, json!(null)), Err(CoreError::Refused(aregoland_core::viewmodel::NO_QUERY)));
    assert!(matches!(m.query(Card::App, json!({"x": 1})), Err(CoreError::Format(_))));
    assert_eq!(Card::from_number(0), Some(Card::App));
    assert_eq!(Card::from_number(1), None);
    assert_eq!(Card::from_number(14), Some(Card::Cooking));
}

/// 3642n: a listener may subscribe or unsubscribe while it is told (the
/// web's adapter re-registers inside a notice).
#[test]
fn a_listener_may_change_the_listeners_while_told() {
    let changes = Changes::new();
    let heard = Arc::new(AtomicUsize::new(0));
    let (c, h) = (changes.clone(), heard.clone());
    changes.subscribe(move |_| {
        let h2 = h.clone();
        let id = c.subscribe(move |_| {
            h2.fetch_add(1, Ordering::SeqCst);
        });
        c.unsubscribe(id);
    });
    changes.changed(Card::App);
    changes.changed(Card::App);
    assert_eq!(heard.load(Ordering::SeqCst), 0);
}
