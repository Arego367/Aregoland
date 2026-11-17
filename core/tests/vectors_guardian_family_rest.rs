//! The last guardian and family rules the web kept (cover 4456, piece
//! 4456bv), against the web app's vectors (guardian-family-rest.json; writer
//! `scripts/native-shared/vectors/guardian-family-rest.ts`, written before
//! `family-rewards.ts`, `family-group-migrate.ts` and `guardian-audit-notify.ts`
//! asked the core): card 11's `rewards` (mine, day, targets) and `familyMove`
//! (drops, shares, chat), card 2's `auditNotes` (noteAdmits, farewellDrops,
//! rebindStep).

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

#[test]
fn the_family_rest_step_by_step() {
    let p = format!("{}/../native/shared/generated/vectors/guardian-family-rest.json", env!("CARGO_MANIFEST_DIR"));
    let v: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let steps = v["steps"].as_array().unwrap();
    assert!(steps.len() > 25, "too few steps");
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) });
    for (i, step) in steps.iter().enumerate() {
        let op = step["op"].as_str().unwrap();
        let at = format!("family rest step {i} {op} {}", step["label"]);
        assert_eq!(step["error"], Value::Null, "{at}: the web threw");
        let q = |card: Card, part: &str, b: Value| m.query(card, json!({ part: b })).unwrap_or_else(|e| panic!("{at}: {e}"));
        let out = match op {
            "mine" => q(Card::Circle, "rewards", json!({ "q": "mine", "me": step["me"], "child": step["child"], "myChild": step["myChild"] })),
            "day" => q(Card::Circle, "rewards", json!({ "q": "day", "y": step["y"], "m": step["m"], "d": step["d"] })),
            "targets" => {
                let mut b = json!({ "q": "targets", "child": step["child"], "isChild": step["isChild"], "guardians": step["guardians"] });
                if !step["round"].is_null() {
                    b["round"] = step["round"].clone();
                }
                q(Card::Circle, "rewards", b)
            }
            "drops" => q(Card::Circle, "familyMove", json!({ "q": "drops", "keys": step["keys"] })),
            "shares" => q(Card::Circle, "familyMove", json!({ "q": "shares", "shares": step["shares"] })),
            "chat" => serde_json::from_str(q(Card::Circle, "familyMove", json!({ "q": "chat", "id": step["id"], "name": step["name"], "now": step["now"] })).as_str().unwrap()).unwrap(),
            "note" => q(Card::Account, "auditNotes", json!({ "q": "noteAdmits", "has": step["has"], "child": step["child"], "kategorie": step["k"], "aktion": step["a"] })),
            "farewell" => q(Card::Account, "auditNotes", json!({ "q": "farewellDrops", "child": step["child"], "items": step["items"] })),
            "rebind" => q(Card::Account, "auditNotes", json!({ "q": "rebindStep", "next": step["next"] })),
            other => panic!("{at}: unknown op {other}"),
        };
        assert_eq!(&out, &step["ret"], "{at}");
    }
}
