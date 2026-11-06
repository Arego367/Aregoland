//! Attacks on the house's public site (4016f, `core/src/cards/house/site.rs`).
//! The page is what the open web sees of a house, so what may go out is
//! narrow: a link that only looks like ours, an address with a name and
//! password in it, a flood of rows and a megabyte of text, a block written
//! again and again, an entry of the neighbour house slipped into the pot, a
//! block id that is a name of the object prototype, publishing from a
//! member's device or the neighbour's house. None of it may reach the page,
//! the packet may carry no member but the founder's devices, and it must
//! stay quick. The stores are the vector file's.

use std::cell::Cell;
use std::sync::Arc;
use std::time::{Duration, Instant};

use aregoland_core::doors::LocalKey;
use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const NOW: f64 = 1_792_584_000_000.0;
const S: &str = "space-4016-site";
const SITE: &str = "aregoland_house_site";

struct Fx {
    doc: Value,
    store: Arc<MemoryStore>,
    m: AppModel,
    url_asks: Cell<usize>,
}

impl Fx {
    fn new() -> Fx {
        let p = format!("{}/../native/shared/generated/vectors/house-site.json", env!("CARGO_MANIFEST_DIR"));
        let doc: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
        let store = Arc::new(MemoryStore::default());
        for (k, v) in doc["store"].as_object().unwrap() {
            store.put(&LocalKey::known(k).unwrap(), v.as_str().unwrap().as_bytes()).unwrap();
        }
        let m = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| NOW as i64) });
        Fx { doc, store, m, url_asks: Cell::new(0) }
    }

    fn me(&self) -> Value {
        self.doc["me"].clone()
    }

    fn site(&self) -> Vec<Value> {
        let raw = self.store.get(&LocalKey::known(SITE).unwrap()).unwrap().map(|b| String::from_utf8(b).unwrap()).unwrap_or_else(|| "[]".into());
        serde_json::from_str(&raw).unwrap()
    }

    fn put_site(&self, v: Value) {
        self.store.put(&LocalKey::known(SITE).unwrap(), v.to_string().as_bytes()).unwrap();
    }

    /// `new URL` for the texts these attacks use: the parts the web gives.
    fn url(&self, t: &str) -> Value {
        self.url_asks.set(self.url_asks.get() + 1);
        if let Some(known) = self.doc["urls"].get(t) {
            return known.clone();
        }
        let parts = |protocol: &str, hostname: &str, username: &str, password: &str| {
            json!(json!({ "protocol": protocol, "hostname": hostname, "username": username, "password": password, "hash": "", "pathname": "/", "keys": ["invite"], "invite": "ABCDEF" }).to_string())
        };
        match t {
            "https://app.aregoland.eu.evil.example/?invite=ABCDEF" => parts("https:", "app.aregoland.eu.evil.example", "", ""),
            "https://app.aregoland.eu@evil.example/?invite=ABCDEF" => parts("https:", "evil.example", "app.aregoland.eu", ""),
            "https://evilaregoland.eu/?invite=ABCDEF" => parts("https:", "evilaregoland.eu", "", ""),
            _ if t.starts_with("https://flood.example/") => parts("https:", "flood.example", "", ""),
            _ if t.starts_with("https://") => parts("https:", "x.example", "", ""),
            _ => Value::Null,
        }
    }

    /// One op asked (and, for a writer, acted) until nothing is missing.
    fn call(&mut self, op: &str, args: Value, act: bool) -> Result<Jv, String> {
        let base: Map<String, Value> = args.as_object().unwrap().iter().map(|(k, v)| (k.clone(), json!(v.to_string()))).collect();
        let mut answers = Map::new();
        for _ in 0..200 {
            let mut q = base.clone();
            q.insert("clock".into(), json!(NOW.to_string()));
            q.insert("answers".into(), Value::Object(answers.clone()));
            q.insert("q".into(), json!(op));
            let out = self.m.query(Card::House, json!({ "roles": q.clone() })).map_err(|e| format!("{e:?}"))?;
            let Some(need) = out.get("need").and_then(Value::as_array) else {
                let out = if act {
                    q.remove("q");
                    q.insert("op".into(), json!(op));
                    self.m.act(Card::House, json!({ "wishes": q })).map_err(|e| format!("{e:?}"))?
                } else {
                    out
                };
                return Ok(out.as_str().map(|t| Jv::parse(t).unwrap()).unwrap_or(Jv::Null));
            };
            for n in need.clone() {
                let a = n["args"].as_array().unwrap();
                let arg = |i: usize| a[i].as_str().map(|t| serde_json::from_str::<Value>(t).unwrap()).unwrap_or(Value::Null);
                let v = match n["fn"].as_str().unwrap() {
                    "siteUrl" => self.url(arg(0).as_str().unwrap()),
                    "siblings" => json!([]),
                    "sealKey" => json!("null"),
                    "memberName" => json!("Name"),
                    "downloads" => json!("[]"),
                    f => panic!("asked {f}"),
                };
                answers.insert(n["key"].as_str().unwrap().into(), v);
            }
        }
        panic!("{op}: still asking");
    }
}

fn text(v: &Jv) -> String {
    v.text()
}

#[test]
fn a_link_that_only_looks_like_ours_is_no_invite() {
    let mut f = Fx::new();
    for forged in [
        "https://app.aregoland.eu.evil.example/?invite=ABCDEF",
        "https://app.aregoland.eu@evil.example/?invite=ABCDEF",
        "https://evilaregoland.eu/?invite=ABCDEF",
    ] {
        let ours = f.call("siteInviteIsOurs", json!({ "url": forged }), false).unwrap();
        assert_eq!(text(&ours), "false", "{forged}");
        let typed = f.call("einladungsLinkNormal", json!({ "eingabe": forged }), false).unwrap();
        assert_eq!(text(&typed), "null", "{forged} became {}", text(&typed));
        let check = f.call("checkSiteBlock", json!({ "blockId": "beitreten", "enabled": true, "raw": { "heading": "H", "text": "T", "invite": forged } }), false).unwrap();
        assert!(text(&check).contains("invite_invalid"), "{forged}: {}", text(&check));
    }
}

#[test]
fn a_flood_of_rows_and_text_is_cut_to_the_limits_and_stays_quick() {
    let mut f = Fx::new();
    let t = Instant::now();
    let rows: Vec<Value> = (0..20_000).map(|i| json!({ "title": format!("L{i}"), "url": format!("https://flood.example/{i}") })).collect();
    let clean = f.call("cleanSitePayload", json!({ "blockId": "links", "raw": { "items": rows } }), false).unwrap();
    let Some(Jv::Arr(items)) = clean.get("items") else { panic!("{}", text(&clean)) };
    assert_eq!(items.len(), 12);
    assert!(f.url_asks.get() <= 12, "asked {} addresses", f.url_asks.get());
    let huge = "x".repeat(1_000_000);
    let clean = f.call("cleanSitePayload", json!({ "blockId": "recht:datenschutz", "raw": { "text": huge, "extra": huge } }), false).unwrap();
    assert_eq!(clean.get("text").and_then(Jv::as_str).map(<[u16]>::len), Some(20_000));
    assert!(clean.get("extra").is_none(), "a field outside the limits was kept");
    let long = "y".repeat(1_000);
    let news: Vec<Value> = (0..50).map(|i| json!({ "title": long.clone(), "text": format!("{i}"), "date": "2026-11-01" })).collect();
    let clean = f.call("cleanSitePayload", json!({ "blockId": "news", "raw": { "items": news } }), false).unwrap();
    let Some(Jv::Arr(items)) = clean.get("items") else { panic!() };
    assert_eq!(items.len(), 20);
    assert!(items.iter().all(|i| i.get("title").and_then(Jv::as_str).is_some_and(|t| t.len() == 200)));
    assert!(t.elapsed() < Duration::from_secs(60), "{:?}", t.elapsed());
}

#[test]
fn an_address_with_a_name_or_another_scheme_never_becomes_a_link() {
    let mut f = Fx::new();
    let raw = json!({ "items": [
        { "title": "Name", "url": "https://user:pw@bach.example/" },
        { "title": "Skript", "url": "javascript:alert(1)" },
        { "title": "Daten", "url": "data:text/html,hi" },
        { "title": "Klar", "url": "http://bach.example/" },
    ] });
    let clean = f.call("cleanSitePayload", json!({ "blockId": "links", "raw": raw }), false).unwrap();
    assert_eq!(text(&clean), r#"{"items":[]}"#);
    let check = f.call("checkSiteBlock", json!({ "blockId": "links", "enabled": true, "raw": raw }), false).unwrap();
    assert!(text(&check).contains("link_invalid"), "{}", text(&check));
}

#[test]
fn a_block_written_again_stands_once() {
    let mut f = Fx::new();
    let before = f.site().len();
    for i in 0..30 {
        let out = f.call("publishSiteBlock", json!({ "spaceId": S, "blockId": "kontakt", "enabled": true, "payload": { "phone": format!("{i}") }, "me": f.me() }), true).unwrap();
        assert_eq!(out.get("answer").map(text).as_deref(), Some(r#"{"ok":true}"#));
    }
    let site = f.site();
    assert_eq!(site.len(), before, "the replay added entries");
    let kontakt: Vec<&Value> = site.iter().filter(|e| e["id"] == format!("{S}|kontakt")).collect();
    assert_eq!(kontakt.len(), 1);
    assert_eq!(kontakt[0]["payload"]["phone"], "29");
}

#[test]
fn only_the_founder_s_device_publishes_and_only_for_its_house() {
    let mut f = Fx::new();
    let before = f.site();
    for (space, me) in [("space-4016-site-member", f.me()), (S, json!("m0000000000000000000mmmm")), ("space-nowhere", f.me()), (S, json!(""))] {
        let out = f.call("publishSiteBlock", json!({ "spaceId": space, "blockId": "willkommen", "enabled": true, "payload": { "heading": "H", "text": "T" }, "me": me }), true).unwrap();
        let ans = out.get("answer").map(text).unwrap();
        assert!(ans.contains("block_not_founder") || ans.contains("no_account"), "{space}: {ans}");
        assert!(out.get("entry").is_none());
        let packet = f.call("buildSitePacket", json!({ "spaceId": space, "me": me }), false).unwrap();
        assert_eq!(text(&packet), "null", "{space}");
        let ask = f.call("sitePageReportAsk", json!({ "spaceId": space, "me": me }), false).unwrap();
        assert_eq!(text(&ask), "null", "{space}");
    }
    assert_eq!(f.site(), before, "a refused publish wrote");
}

#[test]
fn a_neighbour_s_entry_and_a_prototype_name_never_reach_the_page() {
    let mut f = Fx::new();
    let mut site = f.site();
    // The neighbour's entry carrying our house's id, a block named like the prototype.
    site.push(json!({ "id": format!("{S}|news"), "spaceId": "space-other", "blockId": "news", "enabled": true, "payload": { "items": [{ "title": "Fremd" }] }, "updatedAt": "2026-10-20T12:00:00.000Z" }));
    site.push(json!({ "id": format!("{S}|__proto__"), "spaceId": S, "blockId": "__proto__", "enabled": true, "payload": { "text": "Gift" }, "updatedAt": "2026-10-20T12:00:00.000Z" }));
    site.push(json!({ "id": format!("{S}|constructor"), "spaceId": S, "blockId": "constructor", "enabled": false, "payload": { "text": "aus" }, "updatedAt": "2026-10-20T12:00:00.000Z" }));
    f.put_site(Value::Array(site));
    let packet = text(&f.call("buildSitePacket", json!({ "spaceId": S, "me": f.me() }), false).unwrap());
    assert!(packet.contains("\"public-site\""), "{packet}");
    assert!(!packet.contains("Fremd") && !packet.contains("Gift") && !packet.contains("aus\""), "{packet}");
    for block in ["__proto__", "constructor", "hasOwnProperty"] {
        let check = f.call("checkSiteBlock", json!({ "blockId": block, "enabled": true, "raw": {} }), false).unwrap();
        assert!(text(&check).contains("unknown_block"), "{block}");
    }
}

#[test]
fn the_packet_carries_no_member_but_the_founder_s_devices() {
    let mut f = Fx::new();
    let packet = f.call("buildSitePacket", json!({ "spaceId": S, "me": f.me() }), false).unwrap();
    let t = text(&packet);
    assert!(!t.contains("m0000000000000000000mmmm") && !t.contains("Moritz") && !t.contains("Gründerin"), "{t}");
    assert!(!t.contains("\"links\""), "a switched-off block went out: {t}");
    assert!(!t.contains("\"news\""), "a block on in name only went out: {t}");
    assert_eq!(packet.get("page").and_then(|p| p.get("space")).and_then(|s| s.get("member_count")).map(text).as_deref(), Some("2"));
}

#[test]
fn a_node_list_from_the_server_with_odd_rows_names_no_stranger() {
    let mut f = Fx::new();
    let nodes = json!([
        { "id": "node-a", "status": "revoked", "label": "Alt", "page_url": "https://alt.example", "scoped_rooms": [] },
        { "id": "node-b", "status": "active", "label": "Raum", "page_url": "https://raum.example", "scoped_rooms": ["r"] },
        { "id": "node-c", "status": "active", "label": "Bach", "page_url": "javascript:alert(1)", "scoped_rooms": [] },
    ]);
    let st = text(&f.call("pageNodeState", json!({ "nodes": nodes }), false).unwrap());
    assert_eq!(st, r#"{"kind":"no-domain","name":"Bach"}"#);
}
