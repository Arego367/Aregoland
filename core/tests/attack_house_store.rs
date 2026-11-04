//! Attacks on card 6's house store in the core (3901b): what a member of a
//! house — or anyone who can write into a sync — sends lands in these readers,
//! so a forged, replayed, foreign or over-long value must not get through.
//!
//! * forged: a look or text color naming a member of `Object.prototype`, an
//!   emoji claiming PNG over another data URL, a custom role's right that is
//!   „yes" instead of `true`, the old child flag and the removed succession
//!   fields in a stored house;
//! * replayed: a sync that still carries a channel this device deleted;
//!   a sender without the list right that would teach the record;
//! * foreign: a house id that binds another founder, a marker one hex off,
//!   an id without real randomness;
//! * over-long: an icon one character over 512 KiB, an emoji list over 200
//!   entries or 8 MiB, a deleted-id record over 256.

mod people_rig;

use aregoland_core::viewmodel::{Card, CoreError};
use people_rig::*;
use serde_json::{json, Value};

fn ask(r: &Rig, part: &str, q: Value) -> Result<Value, CoreError> {
    r.m.query(Card::House, json!({ part: q }))
}

fn act(r: &mut Rig, part: &str, a: Value) -> Result<Value, CoreError> {
    r.m.act(Card::House, json!({ part: a }))
}

fn text(v: Value) -> Value {
    match v {
        Value::String(t) => serde_json::from_str(&t).unwrap(),
        other => other,
    }
}

fn sanitize(r: &Rig, raw: Value) -> Value {
    text(ask(r, "look", json!({ "q": "sanitize", "raw": raw.to_string() })).unwrap())
}

const F: &str = "a1a1a1a1a1a1a1a1a1a1a1a1";
const RAND: &str = "00112233445566778899aabbccddeeff";

#[test]
fn a_forged_look_or_text_color_never_reaches_the_page() {
    let r = rig();
    for accent in ["__proto__", "constructor", "toString", "Teal", "teal "] {
        let got = sanitize(&r, json!({ "look": { "accent": accent, "background": "warm" }, "textColor": "__proto__" }));
        assert_eq!(got, Value::Null, "accent {accent}");
    }
    let got = sanitize(&r, json!({ "look": { "accent": "teal", "background": "hasOwnProperty" }, "textColor": "valueOf" }));
    assert_eq!(got, Value::Null);
    // Only the two words, only the known pairs.
    let got = sanitize(&r, json!({ "look": { "accent": "teal", "background": "warm", "x": 1 }, "textColor": "dark", "evil": "<script>" }));
    assert_eq!(got, json!({ "textColor": "dark", "look": { "accent": "teal", "background": "warm" } }));
}

#[test]
fn a_free_look_accent_passes_only_as_six_hex_digits() {
    // 4319: the free accent lands as a hue in a CSS variable on every
    // member's page — `#` and six hex digits, upper-cased, nothing else.
    let r = rig();
    let got = sanitize(&r, json!({ "look": { "accent": "pink", "background": "neutral", "accentColor": "#e8590c" } }));
    assert_eq!(got, json!({ "look": { "accent": "pink", "background": "neutral", "accentColor": "#E8590C" } }));
    for bad in [
        json!("e8590c"), json!("#e8590"), json!("#e8590cc"), json!("#gg590c"), json!("red"), json!("url(evil)"),
        json!("#e8590c;"), json!("#ｅ8590c"), json!(16711680), json!(null), json!(["#e8590c"]), json!({ "toString": "#e8590c" }),
    ] {
        let got = sanitize(&r, json!({ "look": { "accent": "pink", "background": "neutral", "accentColor": bad } }));
        // A bad free colour drops only itself: the tone still carries the look.
        assert_eq!(got, json!({ "look": { "accent": "pink", "background": "neutral" } }), "accentColor {bad}");
    }
    // A free colour never carries a look on its own.
    let got = sanitize(&r, json!({ "look": { "accent": "__proto__", "background": "neutral", "accentColor": "#E8590C" } }));
    assert_eq!(got, Value::Null);
}

#[test]
fn an_icon_over_512_kib_is_dropped_and_one_at_it_is_kept() {
    let r = rig();
    let at = "a".repeat(512 * 1024);
    let over = "a".repeat(512 * 1024 + 1);
    assert_eq!(sanitize(&r, json!({ "icon": { "type": "image", "value": at } }))["icon"]["value"].as_str().map(str::len), Some(512 * 1024));
    assert_eq!(sanitize(&r, json!({ "icon": { "type": "image", "value": over } })), Value::Null);
    // A banner is a color, never a picture.
    assert_eq!(sanitize(&r, json!({ "banner": { "type": "image", "value": "data:image/png;base64,AA" } })), Value::Null);
}

fn emoji(id: &str, code: &str, data: &str) -> Value {
    json!({ "id": id, "spaceId": "x", "shortcode": code, "imageData": data, "mime": "image/png", "createdAt": "2026-10-01T00:00:00.000Z" })
}

fn sanitize_emojis(r: &Rig, raw: Value) -> Vec<Value> {
    let got = ask(r, "emojis", json!({ "q": "sanitize", "raw": raw.to_string(), "spaceId": "\"s1\"" })).unwrap();
    text(got).as_array().unwrap().clone()
}

#[test]
fn an_incoming_emoji_list_is_bounded_and_typed_by_its_data() {
    let r = rig();
    let png = "data:image/png;base64,iVBORw0KGgo=";
    let many: Vec<Value> = (0..230).map(|i| emoji(&format!("e{i}"), &format!("c{i}"), png)).collect();
    assert_eq!(sanitize_emojis(&r, json!(many)).len(), 200);
    // 8 MiB of text together: 33 entries of 255 KiB pass, the rest is dropped.
    let big = format!("data:image/png;base64,{}", "A".repeat(255 * 1024));
    let heavy: Vec<Value> = (0..40).map(|i| emoji(&format!("h{i}"), &format!("h{i}"), &big)).collect();
    let kept = sanitize_emojis(&r, json!(heavy));
    let total: usize = kept.iter().map(|e| e["imageData"].as_str().unwrap().len()).sum();
    assert!(total <= 8 * 1024 * 1024 && kept.len() == 32, "kept {} with {total}", kept.len());
    // One over 256 KiB of text, a claimed type over another data URL, a script.
    let over = format!("data:image/png;base64,{}", "A".repeat(256 * 1024));
    let forged = vec![
        emoji("o", "over", &over),
        emoji("w", "webp", "data:image/webp;base64,UklGRg=="),
        emoji("s", "skript", "data:text/html;base64,PHNjcmlwdD4="),
        emoji("j", "js", "javascript:alert(1)"),
        emoji("w2", "webp", "data:image/png;base64,AAAA"),
    ];
    let kept = sanitize_emojis(&r, json!(forged));
    assert_eq!(kept.len(), 1);
    assert_eq!(kept[0]["mime"], json!("image/webp"), "the type comes from the URL, not the claim");
    assert_eq!(kept[0]["spaceId"], json!("s1"), "an entry belongs to the house it arrived for");
}

#[test]
fn a_stored_house_loses_the_child_flag_the_succession_and_forged_rights() {
    let mut r = rig();
    let house = json!([{
        "id": "s1", "founderId": F,
        "members": [{ "deviceId": F, "role": "founder", "is_child": true }],
        "customRoles": [{ "name": "R", "permissions": { "moderateBlocks": "yes", "moderateWishes": 1, "manageRoles": "x" } }],
        "heirOrder": ["b2"], "heirEligibility": "all", "inactivitySuccessionDays": 1, "founderDeletion": { "at": 1 },
        "payStatus": "suspended", "paidUntil": "2020-01-01T00:00:00.000Z",
    }]);
    r.raw("aregoland_spaces", &Value::String(house.to_string()));
    let got = text(ask(&r, "store", json!({ "q": "spaces" })).unwrap());
    let h = &got[0];
    assert!(h["members"][0].get("is_child").is_none());
    for k in ["heirOrder", "heirEligibility", "inactivitySuccessionDays", "founderDeletion"] {
        assert!(h.get(k).is_none(), "{k} survived the load");
    }
    let p = &h["customRoles"][0]["permissions"];
    assert_eq!((p["moderateBlocks"].clone(), p["moderateWishes"].clone()), (json!(false), json!(false)));
    assert_eq!((h["payStatus"].clone(), h["paidUntil"].clone()), (json!("active"), Value::Null));
    // The migration at load takes them out of the stored record too.
    act(&mut r, "store", json!({ "op": "migrate" })).unwrap();
    assert!(!r.committed("aregoland_spaces").unwrap().contains("heirOrder"));
}

#[test]
fn a_replayed_sync_does_not_bring_back_a_deleted_channel() {
    let r = rig();
    let deleted = text(ask(&r, "lists", json!({ "q": "noteDeleted", "ids": "[\"ch-gone\"]" })).unwrap());
    let got = text(
        ask(
            &r,
            "lists",
            json!({
                "q": "newToDevice",
                "localChannels": "[]",
                "localRooms": "[{\"id\":\"r1\",\"channels\":[]}]",
                "incomingChannels": "[{\"id\":\"ch-gone\"},{\"id\":\"ch-new\"}]",
                "incomingRooms": "[{\"id\":\"r1\",\"channels\":[{\"id\":\"ch-gone\"}]},{\"id\":\"ch-gone\"}]",
                "deleted": deleted.to_string(),
            }),
        )
        .unwrap(),
    );
    assert_eq!(got["channels"], json!([{ "id": "ch-new" }]));
    assert_eq!(got["rooms"], json!([{ "id": "r1", "channels": [] }]));
    // Nor the plain filters of the newer path.
    let kept = text(ask(&r, "lists", json!({ "q": "without", "list": "[{\"id\":\"ch-gone\"},{\"id\":\"k\"}]", "deleted": deleted.to_string() })).unwrap());
    assert_eq!(kept, json!([{ "id": "k" }]));
}

#[test]
fn a_sender_without_the_list_right_teaches_the_record_nothing() {
    let r = rig();
    let got = ask(&r, "lists", json!({ "q": "recordKnownBy", "sender": "\"m1\"", "may": false, "incoming": "[\"c1\"]", "held": "[\"c1\"]" })).unwrap();
    assert_eq!(got, Value::Null);
    // And a deletion it never saw counts for nobody.
    let got = text(
        ask(
            &r,
            "lists",
            json!({ "q": "knownToSender", "removed": "{\"channelIds\":[\"c1\"],\"roomIds\":[]}", "knownBy": "{\"m2\":[\"c1\"]}", "sender": "\"m1\"" }),
        )
        .unwrap(),
    );
    assert_eq!(got, json!({ "channelIds": [], "roomIds": [] }));
}

#[test]
fn the_deleted_record_stays_bounded() {
    let r = rig();
    let ids: Vec<String> = (0..1000).map(|i| format!("id-{i}")).collect();
    let got = text(ask(&r, "lists", json!({ "q": "noteDeleted", "ids": json!(ids).to_string() })).unwrap());
    let got = got.as_array().unwrap();
    assert_eq!(got.len(), 256);
    assert_eq!(got.last().unwrap(), &json!("id-999"));
}

fn binds(r: &Rig, id: &str, founder: &str) -> bool {
    ask(r, "ids", json!({ "q": "bindsTo", "id": json!(id).to_string(), "founder": json!(founder).to_string() })).unwrap() == json!(true)
}

#[test]
fn a_house_id_binds_its_founder_and_nobody_else() {
    let r = rig();
    let id = ask(&r, "ids", json!({ "q": "spaceId", "founder": json!(F).to_string(), "rand": RAND })).unwrap();
    let id = id.as_str().unwrap().to_string();
    assert!(binds(&r, &id, F));
    assert!(binds(&r, &id, &format!("AC-{}", F.to_uppercase())), "the same founder written another way");
    assert!(!binds(&r, &id, "b2b2b2b2b2b2b2b2b2b2b2b2"), "a foreign founder");
    // One hex of the marker off, the random part swapped, the old form.
    let mut off = id.clone().into_bytes();
    let last = off.len() - 1;
    off[last] = if off[last] == b'0' { b'1' } else { b'0' };
    assert!(!binds(&r, &String::from_utf8(off).unwrap(), F));
    assert!(!binds(&r, &id.replacen(RAND, "ffeeddccbbaa99887766554433221100", 1), F));
    assert!(!binds(&r, "space-lkj3h4k", F));
    assert!(!binds(&r, &id.to_uppercase().replacen("SPACE-", "space-", 1), F));
}

#[test]
fn no_house_id_without_real_randomness() {
    let r = rig();
    for rand in ["", "0", "00112233445566778899AABBCCDDEEFF", "00112233445566778899aabbccddeef", "00112233445566778899aabbccddeeff0", "zz112233445566778899aabbccddeeff"] {
        let got = ask(&r, "ids", json!({ "q": "spaceId", "founder": json!(F).to_string(), "rand": rand }));
        assert!(matches!(got, Err(CoreError::Format(_))), "rand {rand:?} made an id");
        let got = ask(&r, "ids", json!({ "q": "itemId", "kind": "ch", "rand": rand }));
        assert!(matches!(got, Err(CoreError::Format(_))), "rand {rand:?} made an item id");
    }
    for founder in ["", "AC-", "--", "xyz", "\u{212a}"] {
        let got = ask(&r, "ids", json!({ "q": "spaceId", "founder": json!(founder).to_string(), "rand": RAND }));
        assert!(matches!(got, Err(CoreError::Refused("house-founder-id"))), "founder {founder:?}");
    }
}

#[test]
fn an_over_long_or_hostile_stored_value_is_read_not_obeyed() {
    let mut r = rig();
    // A stored appearance map that is `null` throws on a save, as the web did.
    r.raw("aregoland_space_appearance", &json!("null"));
    let got = act(&mut r, "look", json!({ "op": "save", "id": "s1", "app": "{}" }));
    assert!(matches!(got, Err(CoreError::Refused("people-type-error"))));
    // `__proto__` as a house id writes no member anywhere.
    r.raw("aregoland_space_appearance", &Value::Null);
    act(&mut r, "look", json!({ "op": "save", "id": "__proto__", "app": "{\"textColor\":\"dark\"}" })).unwrap();
    assert_eq!(r.committed("aregoland_space_appearance").as_deref(), Some("{}"));
    act(&mut r, "helper", json!({ "op": "setEnabled", "id": "__proto__", "on": true })).unwrap();
    assert_eq!(r.committed("aregoland_network_helper").as_deref(), Some("{}"));
    act(&mut r, "look", json!({ "op": "setOff", "id": "__proto__", "off": true })).unwrap();
    assert_eq!(r.committed("aregoland_space_look_off").as_deref(), Some("{}"));
    // A huge order record is only an order: unknown ids change nothing.
    let order: Vec<String> = (0..5000).map(|i| format!("x{i}")).collect();
    r.raw("aregoland_spaces_order", &Value::String(json!(order).to_string()));
    let got = ask(&r, "store", json!({ "q": "order", "ids": "[\"a\",\"b\"]", "truthy": [true, true] })).unwrap();
    assert_eq!(got, json!([0, 1]));
}
