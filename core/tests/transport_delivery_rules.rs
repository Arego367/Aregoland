//! Every row of `DELIVERY_RULES` and every decision the web takes from it
//! (`vectors/delivery-rules.json`, written by
//! `scripts/native-shared/vectors/delivery.ts` with the web's own
//! `delivery-pipeline.ts`): the typed row of the core says what the row says,
//! column by column, and every exported decision gives the web's answer.
//! Plus the parts the vector cannot carry: the absence hold
//! (`heldTriesUntil`/`tryingEndedFor`), `haveKeyFor`, `collectAskItems`, and
//! the targets that need a contact book.

use aregoland_core::doors::DeliveryKind;
use aregoland_core::transport::delivery::rule::*;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/delivery-rules.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).expect("delivery-rules.json")).unwrap()
}

fn audience(a: Audience) -> &'static str {
    match a {
        Audience::All => "all",
        Audience::Unreached => "unreached",
    }
}

/// The typed row, written back in the web's shape (without the `why` sentences).
fn row_json(kind: DeliveryKind) -> Value {
    let r = Row::of(kind);
    let targets = json!({ "how": match r.targets {
        TargetHow::AnchorFanout => "anchor-fanout",
        TargetHow::AnchorOnly => "anchor-only",
        TargetHow::PersonDevices => "person-devices",
        TargetHow::ServerRelay => "server-relay",
    }});
    let durability = match r.durability {
        Durability::None => json!({ "parkAt": "none" }),
        Durability::BeforeSend { cleared_by, send_history, resend } => json!({
            "parkAt": "before-send",
            "clearedBy": match cleared_by { ClearedBy::AckIfAcknowledged => "ack-if-acknowledged", ClearedBy::Fixed(c) => c.as_str() },
            "sendHistory": match send_history { SendHistory::None => json!(false), SendHistory::OnSend => json!("on-send"), SendHistory::Upfront => json!("upfront") },
            "resend": match resend { Resend::Flush => "flush", Resend::FlushDelta => "flush+delta", Resend::None => "none" },
        }),
    };
    let wake = match r.wake {
        Wake::None => json!({ "via": "none" }),
        Wake::Wakeup { kind, on_revoke, audience: a, cap_per_send, once_per_order_ms } => {
            json!({ "via": "wakeup", "kind": kind, "onRevoke": on_revoke, "audience": audience(a), "capPerSend": cap_per_send, "oncePerOrderMs": once_per_order_ms })
        }
        Wake::CallPush { audience: a } => json!({ "via": "call-push", "audience": audience(a) }),
        Wake::CallPushWakeup { kind, audience: a } => json!({ "via": "call-push+wakeup", "kind": kind, "audience": audience(a) }),
    };
    let ask = match r.ask {
        Ask::Never => json!({ "asks": "never" }),
        Ask::BeforeResend(HaveKey::Msg) => json!({ "asks": "before-resend", "by": "message-ack" }),
        Ask::BeforeResend(HaveKey::Pkt) => json!({ "asks": "before-resend", "by": "door-ack" }),
    };
    let expiry = match r.expiry {
        Expiry::Deadline { after_ms, quiet_after, absence } => json!({
            "ends": "deadline", "afterMs": after_ms, "quietAfter": quiet_after,
            "absence": { "holds": if absence == AbsenceHold::WhileAbsent { "while-absent" } else { "never" } },
        }),
        Expiry::NothingWaits => json!({ "ends": "nothing-waits" }),
        Expiry::Event { by } => json!({ "ends": "event", "by": by }),
    };
    let mirror = match r.mirror {
        Mirror::None => json!({ "via": "none" }),
        Mirror::Pot { pots, timing, payload } => json!({
            "via": "pot", "pots": pots,
            "timing": match timing { MirrorTiming::Live => "live", MirrorTiming::NextExchange => "next-exchange", MirrorTiming::FullStateOnly => "full-state-only" },
            "payload": match payload { MirrorPayload::Full => "full", MirrorPayload::LiveBytesOnly => "live-bytes-only" },
        }),
    };
    let offline = json!({ "then": match r.offline {
        Offline::QueueAndWake => "queue-and-wake",
        Offline::WakeOnly => "wake-only",
        Offline::Drop => "drop",
        Offline::RelayDrops => "relay-drops",
    }});
    let spread = json!({ "stops": if r.spread == Spread::AtFirstFiled { "at-first-filed" } else { "never" } });
    json!({ "targets": targets, "durability": durability, "wake": wake, "ask": ask, "expiry": expiry, "mirror": mirror, "offline": offline, "spread": spread })
}

fn wake_json(w: Option<WakeInstruction>) -> Value {
    match w {
        None => Value::Null,
        Some(WakeInstruction::Wakeup(k)) => json!({ "via": "wakeup", "kind": k }),
        Some(WakeInstruction::CallPush) => json!({ "via": "call-push" }),
        Some(WakeInstruction::CallPushWakeup(k)) => json!({ "via": "call-push+wakeup", "kind": k }),
    }
}

fn channels_json(c: WakeChannels) -> Value {
    json!({ "callPush": c.call_push, "wakeup": c.wakeup })
}

fn kind_of(v: &Value) -> DeliveryKind {
    DeliveryKind::from_wire(v["kind"].as_str().unwrap()).unwrap()
}

#[test]
fn every_row_is_the_web_row_column_by_column() {
    let v = vectors();
    let kinds = v["kinds"].as_array().unwrap();
    assert_eq!(kinds.len(), DeliveryKind::ALL.len(), "every kind has a row, no more");
    for k in kinds {
        let kind = kind_of(k);
        let mine = row_json(kind);
        for col in ["targets", "durability", "wake", "ask", "expiry", "mirror", "offline", "spread"] {
            // A column the web leaves unset (`undefined`) is written without the member.
            let mut want = k["rule"][col].clone();
            let mut have = mine[col].clone();
            if let (Some(w), Some(h)) = (want.as_object_mut(), have.as_object_mut()) {
                for (key, val) in h.clone() {
                    if !w.contains_key(&key) && val.is_null() {
                        h.remove(&key);
                    }
                }
                let _ = w;
            }
            assert_eq!(have, want, "{kind:?}: column {col}");
        }
    }
}

#[test]
fn every_decision_is_the_web_decision() {
    let v = vectors();
    for k in v["kinds"].as_array().unwrap() {
        let kind = kind_of(k);
        let name = kind.as_str();
        let cb = |a: bool| cleared_by_for(kind, a).map(|c| c.as_str());
        assert_eq!(json!(cb(true)), k["clearedBy"]["acknowledges"], "{name}: clearedBy ack");
        assert_eq!(json!(cb(false)), k["clearedBy"]["notAcknowledges"], "{name}: clearedBy no ack");
        assert_eq!(json!(receipt_id_toward(kind, Some("ack-0001"), true)), k["receiptIdToward"]["acknowledges"], "{name}");
        assert_eq!(json!(receipt_id_toward(kind, Some("ack-0001"), false)), k["receiptIdToward"]["notAcknowledges"], "{name}");
        assert_eq!(json!(receipt_id_toward(kind, None, true)), k["receiptIdToward"]["noAckId"], "{name}");
        assert_eq!(receipt_id_toward(kind, Some(""), true), None, "{name}: an empty id is none");
        assert_eq!(json!(waits_for_receipt(kind)), k["waitsForReceipt"], "{name}: waitsForReceipt");
        assert_eq!(json!(travelling_kind(Some(name), true).map(|x| x.as_str())), k["travellingKind"]["acknowledges"], "{name}");
        assert_eq!(json!(travelling_kind(Some(name), false).map(|x| x.as_str())), k["travellingKind"]["notAcknowledges"], "{name}");
        let from = k["triesUntil"]["from"].as_i64().unwrap();
        assert_eq!(json!(tries_until_for(kind, from)), k["triesUntil"]["until"], "{name}: triesUntil");
        let m = &k["missingTriesUntil"];
        let now = m["now"].as_i64().unwrap();
        assert_eq!(json!(missing_tries_until(kind, None, now)), m["result"], "{name}: missing");
        assert_eq!(json!(missing_tries_until(kind, Some((now + 1) as f64), now)), m["givenSet"], "{name}: missing given");
        assert_eq!(json!(quiet_after_for(kind)), k["quietAfter"], "{name}: quietAfter");
        assert_eq!(wake_json(wake_for(kind, false)), k["wake"]["send"], "{name}: wake");
        assert_eq!(wake_json(wake_for(kind, true)), k["wake"]["revoke"], "{name}: wake revoke");
        assert_eq!(channels_json(wake_channels(kind, false)), k["wake"]["channelsSend"], "{name}: channels");
        assert_eq!(channels_json(wake_channels(kind, true)), k["wake"]["channelsRevoke"], "{name}: channels revoke");
        let t = &k["targets"];
        match stateless_targets_for(kind, &DeliveryRequest { from_device_id: "AL-SENDER-0001".into(), anchors: vec![] }) {
            None => assert!(t.is_null(), "{name}: the web wrote targets the core calls stateful"),
            Some(_) => {
                let req = DeliveryRequest {
                    from_device_id: t["request"]["fromDeviceId"].as_str().unwrap().into(),
                    anchors: t["request"]["anchors"].as_array().unwrap().iter().map(|x| x.as_str().unwrap().into()).collect(),
                };
                let got: Vec<Value> = stateless_targets_for(kind, &req)
                    .unwrap()
                    .iter()
                    .map(|x| json!({ "deviceId": x.device_id, "roomId": x.room_id, "isMain": x.is_main, "isAnchor": x.is_anchor }))
                    .collect();
                assert_eq!(Value::Array(got), t["result"], "{name}: targets");
            }
        }
    }
    for c in v["knownKind"].as_array().unwrap() {
        assert_eq!(json!(known_kind(c["input"].as_str()).map(|k| k.as_str())), c["result"], "knownKind {}", c["input"]);
    }
    assert_eq!(known_kind(None), None);
    for c in v["tryingEnded"].as_array().unwrap() {
        assert_eq!(json!(trying_ended(c["triesUntil"].as_f64(), c["now"].as_i64().unwrap())), c["result"], "tryingEnded {c}");
    }
    assert_eq!(json!(longest_deadline_ms()), v["longestDeadlineMs"]);
}

// ── what the vector cannot carry, from the TS read line by line ──────────────

const T: i64 = 1_792_584_000_000;

fn hold_to(until: f64) -> impl Fn(&str, f64) -> Option<f64> {
    move |target, t| (target == "AL-AWAY" && t < until).then_some(until)
}

#[test]
fn the_absence_holds_only_where_the_row_says_and_below_the_cap() {
    let h = hold_to((T + 10_000) as f64);
    let t = Some(T as f64);
    // message: while-absent → held
    assert_eq!(held_tries_until(Some(DeliveryKind::Message), "AL-AWAY", t, 0, &h), Some((T + 10_000) as f64));
    assert!(!trying_ended_for(Some(DeliveryKind::Message), "AL-AWAY", t, 0, T + 5, &h));
    assert!(trying_ended_for(Some(DeliveryKind::Message), "AL-AWAY", t, 0, T + 10_000, &h));
    // not absent: the stamp
    assert!(trying_ended_for(Some(DeliveryKind::Message), "AL-HERE", t, 0, T, &h));
    // at the cap nothing is held — the other side is there and silent
    assert_eq!(held_tries_until(Some(DeliveryKind::Message), "AL-AWAY", t, 8, &h), t);
    assert_eq!(held_tries_until(Some(DeliveryKind::Message), "AL-AWAY", t, 7, &h), Some((T + 10_000) as f64));
    // space-leave: absence never holds
    assert_eq!(held_tries_until(Some(DeliveryKind::SpaceLeave), "AL-AWAY", t, 0, &h), t);
    // no row, no target, no stamp: the stamp as it is
    assert_eq!(held_tries_until(None, "AL-AWAY", t, 0, &h), t);
    assert_eq!(held_tries_until(Some(DeliveryKind::Message), "", t, 0, &h), t);
    assert_eq!(held_tries_until(Some(DeliveryKind::Message), "AL-AWAY", None, 0, &h), None);
    assert!(!trying_ended_for(Some(DeliveryKind::Message), "AL-AWAY", None, 0, T, &h));
    // a kind that does not wait has nothing to hold
    assert_eq!(held_tries_until(Some(DeliveryKind::Call), "AL-AWAY", t, 0, &h), t);
}

#[test]
fn have_key_and_ask_items_follow_the_ask_column() {
    for k in DeliveryKind::ALL {
        let want = match Row::of(*k).ask {
            Ask::Never => None,
            Ask::BeforeResend(h) => Some(h),
        };
        assert_eq!(have_key_for(*k), want, "{k:?}");
    }
    assert_eq!(have_key_for(DeliveryKind::Message), Some(HaveKey::Msg));
    assert_eq!(have_key_for(DeliveryKind::Task), Some(HaveKey::Pkt));
    assert_eq!(have_key_for(DeliveryKind::SpaceLeave), None);
    let c = |kind: Option<&str>, id: &str| AskCandidate { kind: kind.map(str::to_string), id: id.to_string() };
    let items = collect_ask_items(
        &[c(Some("message"), "m1"), c(Some("task"), "ob-1"), c(Some("message"), "m1"), c(Some("call"), "x"), c(Some("nope"), "y"), c(None, "z"), c(Some("file"), ""), c(Some("file"), "recent")],
        &|id| id == "recent",
    );
    assert_eq!(items, vec![(HaveKey::Msg, "m1".to_string()), (HaveKey::Pkt, "ob-1".to_string())]);
    let many: Vec<AskCandidate> = (0..250).map(|i| c(Some("message"), &format!("m{i}"))).collect();
    assert_eq!(collect_ask_items(&many, &|_| false).len(), ASK_MAX_ITEMS);
}

struct Book;
impl DeliveryIndex for Book {
    fn devices_of(&self, d: &str) -> Vec<String> {
        match d {
            "AL-ANNA-1" | "AL-ANNA-2" => vec![d.into(), "AL-ANNA-1".into(), "AL-ANNA-2".into()],
            _ => vec![d.into()],
        }
    }
    fn same_account(&self, a: &str, b: &str) -> bool {
        a == b || (a.starts_with("AL-ANNA") && b.starts_with("AL-ANNA"))
    }
    fn is_main(&self, d: &str) -> bool {
        d == "AL-ANNA-2"
    }
    fn call_targets(&self, from: &str, anchor: &str) -> Vec<(String, bool, bool)> {
        let mut v = vec![(anchor.to_string(), false, true)];
        for d in self.devices_of(anchor) {
            if d != anchor && d != from {
                v.push((d.clone(), self.is_main(&d), false));
            }
        }
        v
    }
}

#[test]
fn stateful_targets_fan_out_dedupe_and_skip_me() {
    let req = DeliveryRequest { from_device_id: "AL-ME".into(), anchors: vec!["AL-ANNA-1".into(), "AL-ME".into(), "AL-ANNA-2".into(), "".into()] };
    let ids = |k| targets_for(k, &req, &Book).into_iter().map(|t| (t.device_id, t.is_main, t.is_anchor)).collect::<Vec<_>>();
    // anchor-fanout: the anchor first, its siblings after; the second anchor is already in
    assert_eq!(ids(DeliveryKind::Message), vec![("AL-ANNA-1".into(), false, true), ("AL-ANNA-2".into(), true, false)]);
    // person-devices: isAnchor = the id the caller named
    assert_eq!(ids(DeliveryKind::Task), vec![("AL-ANNA-1".into(), false, true), ("AL-ANNA-2".into(), true, false)]);
    // anchor-only: the anchors only
    assert_eq!(ids(DeliveryKind::TaskStatus), vec![("AL-ANNA-1".into(), false, true), ("AL-ANNA-2".into(), false, true)]);
    assert!(ids(DeliveryKind::Space).is_empty());
    assert_eq!(targets_for(DeliveryKind::Message, &req, &Book)[0].room_id, "AL-ANNA-1:AL-ME");
    // UTF-16 order of the pair room, as JS sorts
    assert_eq!(pair_room("b", "a"), "a:b");
    assert_eq!(pair_room("\u{ff61}", "\u{1F600}"), "\u{1F600}:\u{ff61}");
}
