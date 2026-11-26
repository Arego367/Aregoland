//! The delivery pipeline against the web app's own runs
//! (`vectors/delivery-store.json`, written by
//! `scripts/native-shared/vectors/delivery-store.ts`): every step of every
//! scenario is replayed on `transport::delivery` and must leave the SAME stored
//! texts (queue, brake, introductions, ledger — byte for byte), give the same
//! result and announce the same device-sync changes; the spacing table, the
//! sending-state fold and every call the door makes on its wire, per kind and
//! wire behaviour, are held to the web's answers.

use std::collections::BTreeSet;

use aregoland_core::doors::{keys, DeliveryKind, LocalKey};
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::transport::delivery::door::{Answer, Door, DoorStep, WireHas};
use aregoland_core::transport::delivery::json::{js, Json};
use aregoland_core::transport::delivery::ledger::{ended_targets_of, Ledger};
use aregoland_core::transport::delivery::order::{OrderQueue, PageOnly};
use aregoland_core::transport::delivery::resend::{resend_spacing_ms, ResendSpacing};
use aregoland_core::transport::delivery::rule::{no_absence, DeliveryRequest, NoIndex, WakeInstruction};
use aregoland_core::transport::delivery::state::{fold, FoldInput, SendingOrder};
use aregoland_core::transport::delivery::{ended, SyncOut};
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/delivery-store.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).expect("delivery-store.json")).unwrap()
}

fn key_of(name: &str) -> LocalKey {
    match name {
        "aregoland_delivery_queue" => keys::AREGOLAND_DELIVERY_QUEUE.clone(),
        "aregoland_delivery_brake" => keys::AREGOLAND_DELIVERY_BRAKE.clone(),
        "aregoland_delivery_intro" => keys::AREGOLAND_DELIVERY_INTRO.clone(),
        "aregoland_sending_ledger" => keys::AREGOLAND_SENDING_LEDGER.clone(),
        other => panic!("unknown key {other}"),
    }
}

fn text(store: &dyn Store, name: &str) -> Value {
    match store.get(&key_of(name)).unwrap() {
        Some(b) => Value::String(String::from_utf8(b).unwrap()),
        None => Value::Null,
    }
}

fn strs(v: &Json, key: &str) -> Vec<String> {
    match v.field(key) {
        Some(Json::Arr(a)) => a.iter().filter_map(|x| x.str().map(str::to_string)).collect(),
        _ => vec![],
    }
}

fn st<'a>(v: &'a Json, key: &str) -> &'a str {
    v.field(key).and_then(Json::str).unwrap_or("")
}

fn opt_num(v: &Json, key: &str) -> Option<f64> {
    v.field(key).and_then(Json::num)
}

fn ids(list: &[Vec<(String, Option<Json>)>]) -> Value {
    Value::Array(list.iter().map(|o| json!(aregoland_core::transport::delivery::json::get_str(o, "id").unwrap_or(""))).collect())
}

struct World {
    store: MemoryStore,
    queue: OrderQueue,
    ledger: Ledger,
    spacing: ResendSpacing,
    tombstones: BTreeSet<String>,
}

impl World {
    fn find(&mut self, id: &str) -> Option<Vec<(String, Option<Json>)>> {
        let target = id.split('|').next().unwrap_or("");
        self.queue.load_orders(&self.store, target).into_iter().find(|o| aregoland_core::transport::delivery::json::get_str(o, "id") == Some(id))
    }

    fn step(&mut self, op: &str, a: &Json, now: i64) -> Value {
        let s = &self.store;
        match op {
            "enqueue" => {
                let kind = a.field("kind").and_then(Json::str).and_then(DeliveryKind::from_wire);
                let order = a.field("order").cloned().unwrap_or(Json::Null);
                let tried = opt_num(a, "tried").unwrap_or(0.0) as u64;
                json!(self.queue.enqueue(s, st(a, "family"), kind, st(a, "target"), st(a, "receipt"), order, tried, now))
            }
            "update" => {
                let set = a.field("set").cloned();
                let patch = move |o: &Json| {
                    let mut m = match o {
                        Json::Obj(m) => m.clone(),
                        _ => vec![],
                    };
                    if let Some(Json::Obj(add)) = &set {
                        for (k, v) in add {
                            js::set(&mut m, k, v.clone());
                        }
                    }
                    Json::Obj(m)
                };
                self.queue.update(s, st(a, "target"), st(a, "receipt"), &patch, now);
                Value::Null
            }
            "attempt" => json!(self.queue.note_attempt(s, st(a, "target"), st(a, "receipt"), now)),
            "flush" => {
                self.queue.flush_attempts(s);
                Value::Null
            }
            "deadlines" => {
                self.queue.set_deadlines(s, st(a, "target"), opt_num(a, "until"), a.field("receipt").and_then(Json::str), now);
                Value::Null
            }
            "resend" => json!(self.queue.resend(s, st(a, "target"), st(a, "receipt"), now)),
            "remove" => ids(&self.queue.remove(s, st(a, "target"), &strs(a, "receipts"))),
            "load" => ids(&self.queue.load_orders(s, st(a, "target"))),
            "targets" => json!(self.queue.targets_with_orders(s)),
            "rooms" => json!(self.queue.rooms_with_orders_of(s, st(a, "family"))),
            "potState" => json!(js::stringify(&Json::Arr(self.queue.pot_state(s)))),
            "brake" => match self.find(st(a, "id")) {
                Some(o) => json!(self.queue.take_brake_turn(&self.store, &o, now)),
                None => Value::Null,
            },
            "may" => {
                let ack = a.field("ack") == Some(&Json::Bool(true));
                match self.find(st(a, "id")) {
                    Some(o) => json!(self.queue.may_i_deliver(&self.store, &o, ack, &PageOnly)),
                    None => Value::Null,
                }
            }
            "introduced" => {
                self.queue.note_introduced(s, st(a, "target"), a.field("attested") == Some(&Json::Bool(true)), now);
                Value::Null
            }
            "upsert" => {
                let tomb = self.tombstones.clone();
                json!(self.queue.apply_upsert(s, a.field("item").unwrap(), &|id| tomb.contains(id)))
            }
            "removePot" => json!(self.queue.apply_remove(s, st(a, "id"))),
            "introUpsert" => json!(self.queue.apply_intro_upsert(s, a.field("item").unwrap())),
            "introRemove" => json!(self.queue.apply_intro_remove(s, st(a, "id"))),
            "forget" => {
                let keep = strs(a, "keep");
                self.queue.forget_target(s, st(a, "target"), &|o| {
                    aregoland_core::transport::delivery::json::get_str(o, "receipt").is_some_and(|r| keep.iter().any(|k| k == r))
                });
                Value::Null
            }
            "prune" => {
                let c = strs(a, "connected");
                json!(self.queue.prune_intros(s, &|t| c.iter().any(|x| x == t)))
            }
            "raw" => {
                s.put(&key_of(st(a, "key")), st(a, "text").as_bytes()).unwrap();
                Value::Null
            }
            "unset" => {
                s.remove(&key_of(st(a, "key"))).unwrap();
                Value::Null
            }
            "parked" => {
                self.ledger.note_parked(s, st(a, "id"), st(a, "target"), st(a, "receipt"), now);
                Value::Null
            }
            "reached" => {
                self.ledger.note_reached(s, st(a, "id"), st(a, "target"), st(a, "receipt"), now);
                Value::Null
            }
            "ended" => json!(self.ledger.note_ended(s, st(a, "target"), st(a, "receipt"), now)),
            "endedTargets" => json!(ended_targets_of(Ledger::read(s, st(a, "id")).as_ref())),
            "sweep" => {
                let (shown, all) = (strs(a, "shown"), strs(a, "allReached"));
                let (removed, folded) = Ledger::sweep(s, &|id| shown.iter().any(|x| x == id), &|r| all.iter().any(|x| x == r.id()));
                json!({ "removed": removed, "folded": folded })
            }
            "lUpsert" => json!(Ledger::apply_upsert(s, a.field("item").unwrap())),
            "lRemove" => json!(Ledger::apply_remove(s, st(a, "id"))),
            "lPotState" => json!(js::stringify(&Json::Arr(Ledger::pot_state(s)))),
            "prefix" => json!(js::stringify(&Json::Arr(Ledger::read_with_prefix(s, st(a, "prefix")).into_iter().map(|r| r.0).collect()))),
            "sweepEnded" => {
                let keep = opt_num(a, "keepMs").unwrap() as i64;
                json!(ended::sweep(&mut self.queue, &mut self.ledger, &self.store, now, keep, &no_absence))
            }
            "note" => {
                let kind = DeliveryKind::from_wire(st(a, "kind")).unwrap();
                let started = opt_num(a, "startedAt").unwrap() as i64;
                self.spacing.note_send(kind, st(a, "room"), a.field("receipt").and_then(Json::str), started, opt_num(a, "unacked").unwrap_or(0.0) as u64);
                Value::Null
            }
            "notDue" => {
                let kind = DeliveryKind::from_wire(st(a, "kind")).unwrap();
                json!(self.spacing.not_due(kind, st(a, "room"), a.field("receipt").and_then(Json::str), opt_num(a, "unacked").unwrap_or(0.0) as u64, now))
            }
            "forgetFresh" => {
                self.spacing.forget_fresh(st(a, "room"), now);
                Value::Null
            }
            other => panic!("unknown op {other}"),
        }
    }

    /// The pot changes of the step, as the web announced them: `[op, pot, id, item]`, in each pot's order.
    fn sync(&mut self) -> Vec<Value> {
        let mut out = self.queue.take_sync();
        out.extend(self.ledger.take_sync());
        out.into_iter()
            .map(|c| match c {
                SyncOut::Upsert { pot, value } => {
                    let id = value.field("id").and_then(Json::str).unwrap_or("").to_string();
                    if pot == "delivery_order" {
                        self.tombstones.remove(&id);
                    }
                    json!(["upsert", pot, id, js::stringify(&value)])
                }
                SyncOut::Remove { pot, id } => {
                    if pot == "delivery_order" {
                        self.tombstones.insert(id.clone());
                    }
                    json!(["remove", pot, id, null])
                }
            })
            .collect()
    }
}

fn by_pot(list: &[Value]) -> Vec<(String, Vec<Value>)> {
    let mut out: Vec<(String, Vec<Value>)> = Vec::new();
    for c in list {
        let pot = c[1].as_str().unwrap().to_string();
        match out.iter_mut().find(|(p, _)| *p == pot) {
            Some((_, l)) => l.push(c.clone()),
            None => out.push((pot, vec![c.clone()])),
        }
    }
    out.sort_by(|a, b| a.0.cmp(&b.0));
    out
}

#[test]
fn every_scenario_writes_the_web_bytes() {
    let v = vectors();
    let mut steps = 0;
    for sc in v["scenarios"].as_array().unwrap() {
        let name = sc["name"].as_str().unwrap();
        let mut w = World {
            store: MemoryStore::new(),
            queue: OrderQueue::new(sc["me"].as_str().unwrap()),
            ledger: Ledger::new(),
            spacing: ResendSpacing::new(),
            tombstones: BTreeSet::new(),
        };
        for (i, step) in sc["steps"].as_array().unwrap().iter().enumerate() {
            let op = step["op"].as_str().unwrap();
            let args = js::parse(step["args"].as_str().unwrap()).unwrap();
            let now = args.field("now").and_then(Json::num).unwrap() as i64;
            let at = format!("{name} step {i} ({op})");
            let got = w.step(op, &args, now);
            assert_eq!(got, step["result"], "{at}: result");
            for k in ["queue", "brake", "intro", "ledger"] {
                let key = v["keys"][k].as_str().unwrap();
                assert_eq!(text(&w.store, key), step[k], "{at}: stored {k}");
            }
            let sync = w.sync();
            let want: Vec<Value> = step["sync"].as_array().unwrap().clone();
            assert_eq!(by_pot(&sync), by_pot(&want), "{at}: device-sync changes");
            steps += 1;
        }
        w.queue.flush_attempts(&w.store);
    }
    assert!(steps > 100, "the vectors carry {steps} steps");
}

#[test]
fn spacing_table_is_the_web_one() {
    let v = vectors();
    for row in v["spacingMs"].as_array().unwrap() {
        let n = match &row["unacked"] {
            Value::String(s) if s == "NaN" => f64::NAN,
            Value::String(s) if s == "Infinity" => f64::INFINITY,
            x => x.as_f64().unwrap(),
        };
        assert_eq!(resend_spacing_ms(n), row["ms"].as_i64().unwrap(), "unacked {n}");
    }
}

fn pairs(v: &Value) -> Vec<(String, String)> {
    v.as_object().map(|m| m.iter().map(|(k, x)| (k.clone(), x.as_str().unwrap().to_string())).collect()).unwrap_or_default()
}

#[test]
fn every_fold_is_the_web_one() {
    let v = vectors();
    let same = |a: &str, b: &str| a.chars().take(7).eq(b.chars().take(7)) && a.starts_with("AL-P");
    for (i, c) in v["folds"].as_array().unwrap().iter().enumerate() {
        let inp = &c["input"];
        let recipients: Vec<String> = inp["recipients"].as_array().unwrap().iter().map(|x| x.as_str().unwrap().to_string()).collect();
        let orders: Vec<SendingOrder> = inp["orders"]
            .as_array()
            .unwrap()
            .iter()
            .map(|o| SendingOrder { target: o["target"].as_str().unwrap().to_string(), tries_until: o["triesUntil"].as_f64() })
            .collect();
        let (parked, reached, ended) = (pairs(&inp["parked"]), pairs(&inp["reached"]), pairs(&inp["ended"]));
        let f = fold(&FoldInput {
            recipients: &recipients,
            parked: &parked,
            reached: &reached,
            ended: &ended,
            done: inp["done"].as_bool().unwrap_or(false),
            orders: &orders,
            same_person: &same,
            now: inp["now"].as_i64().unwrap(),
        });
        assert_eq!(f.state.map(|s| s.as_str()), c["result"]["state"].as_str(), "fold {i}: state");
        assert_eq!(f.next_change_at, c["result"]["nextChangeAt"].as_f64(), "fold {i}: next change");
    }
}

fn how_value(h: &WakeInstruction) -> Value {
    match h {
        WakeInstruction::Wakeup(k) => json!({ "via": "wakeup", "kind": k }),
        WakeInstruction::CallPush => json!({ "via": "call-push" }),
        WakeInstruction::CallPushWakeup(k) => json!({ "via": "call-push+wakeup", "kind": k }),
    }
}

fn has_of(list: &[Value]) -> WireHas {
    let h = |n: &str| list.iter().any(|x| x == n);
    WireHas { ensure: h("ensure"), park: h("park"), unpark: h("unpark"), await_spread: h("awaitSpread"), note: h("note"), wake: h("wake"), mirror: h("mirror"), park_many: h("parkMany") }
}

#[test]
fn every_door_makes_the_web_calls() {
    let v = vectors();
    let mut cases = 0;
    for c in v["doors"].as_array().unwrap() {
        let kind = DeliveryKind::from_wire(c["kind"].as_str().unwrap()).unwrap();
        let req0 = DeliveryRequest { from_device_id: "AL-ME-0001".into(), anchors: vec!["AL-PEER-0002".into()] };
        if let Some(threw) = c.get("serverRelayThrows") {
            assert!(threw.as_bool().unwrap());
            assert!(Door::start(kind, &req0, None, false, WireHas::ALL, &|_| true, &NoIndex, 0).is_err(), "{kind:?}: server-relay");
            continue;
        }
        let w = &c["wire"];
        let name = format!("{} / {}", c["kind"].as_str().unwrap(), w["name"].as_str().unwrap());
        let list = |k: &str| -> Vec<String> { w[k].as_array().unwrap().iter().map(|x| x.as_str().unwrap().to_string()).collect() };
        let (send_ok, acks, park_false, wake_throws) = (list("sendOk"), list("acknowledges"), list("parkFalse"), list("wakeThrows"));
        let has_list = w["has"].as_array().unwrap().clone();
        let has = has_of(&has_list);
        let with_ack = has_list.iter().any(|x| x == "acknowledges");
        let req = DeliveryRequest {
            from_device_id: c["request"]["fromDeviceId"].as_str().unwrap().into(),
            anchors: c["request"]["anchors"].as_array().unwrap().iter().map(|x| x.as_str().unwrap().to_string()).collect(),
        };
        let calls = c["calls"].as_array().unwrap();
        // The ids the web minted, per target in target order (an unminted one never shows).
        let targets: Vec<String> = c["outcome"]["targets"].as_array().unwrap().iter().map(|t| t["deviceId"].as_str().unwrap().to_string()).collect();
        let mut minted: Vec<String> = targets
            .iter()
            .enumerate()
            .map(|(i, t)| {
                calls.iter().find(|x| x["target"] == t.as_str() && x["ack"].is_string()).map(|x| x["ack"].as_str().unwrap().to_string()).unwrap_or(format!("unminted-{i}"))
            })
            .collect::<Vec<_>>();
        minted.reverse();
        let acknowledges = |t: &aregoland_core::transport::delivery::rule::TargetInfo| with_ack && acks.contains(&t.device_id);
        let mut door = Door::start_with(kind, &req, c["request"]["receiptId"].as_str(), c["request"]["revoke"].as_bool().unwrap(), has, &acknowledges, &NoIndex, 0, &mut || minted.pop().unwrap())
            .unwrap();
        let mut spacing = ResendSpacing::new();
        let mut got: Vec<Value> = Vec::new();
        let mut answer = Answer::Done;
        loop {
            let step = door.next(answer, 0, &mut spacing);
            answer = Answer::Done;
            match step {
                DoorStep::Finished => break,
                DoorStep::Mirror => {
                    got.push(json!({ "call": "mirror" }));
                    answer = Answer::Ok(!w["mirrorThrows"].as_bool().unwrap());
                }
                DoorStep::Ensure { target } => got.push(json!({ "call": "ensure", "target": target.device_id })),
                DoorStep::Park { target, ack } => {
                    if park_false.contains(&target.device_id) {
                        answer = Answer::Ok(false);
                    }
                    got.push(json!({ "call": "park", "target": target.device_id, "ack": ack }));
                }
                DoorStep::Note { target, phase } => {
                    let p = match phase {
                        aregoland_core::transport::delivery::door::Phase::Queued => "queued",
                        aregoland_core::transport::delivery::door::Phase::Sent => "sent",
                    };
                    got.push(json!({ "call": "note", "target": target.device_id, "phase": p }));
                }
                DoorStep::Send { target, ack } => {
                    answer = Answer::Ok(send_ok.contains(&target.device_id));
                    got.push(json!({ "call": "send", "target": target.device_id, "ack": ack }));
                }
                DoorStep::Unpark { target, ack } => {
                    answer = Answer::Ok(!w["unparkThrows"].as_bool().unwrap());
                    got.push(json!({ "call": "unpark", "target": target.device_id, "ack": ack }));
                }
                DoorStep::Wake { target, how } => {
                    answer = Answer::Ok(!wake_throws.contains(&target.device_id));
                    got.push(json!({ "call": "wake", "target": target.device_id, "how": how_value(&how) }));
                }
                DoorStep::AwaitSpread { anchor, ack } => {
                    answer = Answer::Ok(false);
                    got.push(json!({ "call": "awaitSpread", "target": anchor.device_id, "ack": ack }));
                }
                // The probe's reports (4454af) are no calls on the wire.
                DoorStep::Sent { .. } | DoorStep::Released { .. } => {}
                // A door started with its ids given never asks for one.
                DoorStep::Mint { .. } => panic!("{name}: asked for an id it was given"),
                // 5309: the web's vectors name no wire that parks many.
                DoorStep::ParkMany { .. } => panic!("{name}: parked many without parkMany"),
            }
        }
        assert!(door.take_holds().is_empty(), "{name}: no holds without a contact book");
        assert_eq!(&got, calls, "{name}: the calls on the wire");
        let o = door.outcome();
        let out = &c["outcome"];
        let tv: Vec<Value> = o.targets.iter().map(|t| json!({ "deviceId": t.device_id, "roomId": t.room_id, "isMain": t.is_main, "isAnchor": t.is_anchor })).collect();
        assert_eq!(Value::Array(tv), out["targets"], "{name}: targets");
        assert_eq!(json!(o.delivered), out["delivered"], "{name}: delivered");
        assert_eq!(json!(o.pending_device_ids), out["pendingDeviceIds"], "{name}: pending");
        assert_eq!(json!(o.parked_device_ids), out["parkedDeviceIds"], "{name}: parked");
        assert_eq!(json!(o.woken_device_ids), out["wokenDeviceIds"], "{name}: woken");
        assert_eq!(json!(o.held_device_ids), out["heldDeviceIds"], "{name}: held");
        assert_eq!(json!(o.mirrored), out["mirrored"], "{name}: mirrored");
        cases += 1;
    }
    assert!(cases > 100, "{cases} door cases");
}
