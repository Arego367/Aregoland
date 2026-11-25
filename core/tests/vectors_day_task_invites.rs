//! Card 5's invited tasks and lists — the send queue, the contact rebuilders
//! and the receivers — against the web app's vectors (`day-task-invites.json`,
//! cover 4099; writer `scripts/native-shared/vectors/day-task-invites.ts`,
//! written before the web ran them on the core), and the attacks on them
//! (`mod attack`). Every step replays through the JSON face as the adapter
//! calls it; what stays on the web — the delivery queue's store, the sending
//! ledger, the send ways — is played here by a small model of it, and the
//! store write a receiver names runs through part `tasks` as `tasks.ts`
//! runs it. The clock stands where the writer's stood.

mod people_rig;

use std::collections::BTreeMap;
use std::sync::atomic::Ordering;

use aregoland_core::doors::LocalKey;
use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::Store;
use aregoland_core::transport::delivery::rule::{known_kind, tries_until_for};
use aregoland_core::viewmodel::{Card, CoreError};
use people_rig::{rig, s, Rig};
use serde_json::{json, Map, Value};

const PEER: &str = "b1b1b1b1b1b1b1b1b1b1b1b1";
const OTHER: &str = "c1c1c1c1c1c1c1c1c1c1c1c1";
const STORES: [&str; 2] = ["aregoland_tasks", "aregoland_task_lists"];

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/day-task-invites.json", env!("CARGO_MANIFEST_DIR"));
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

fn ask_text(r: &Rig, q: &str, args: &str) -> String {
    answered(r.m.query(Card::Day, json!({ "taskinvites": { "q": q, "args": args } })))
}

/// One question; its value (`{"v": …}`).
fn ask(r: &Rig, q: &str, args: &Value) -> Value {
    let t = ask_text(r, q, &args.to_string());
    let v: Value = serde_json::from_str(&t).unwrap();
    assert!(v.get("throws").is_none(), "{q} threw on {args}");
    v["v"].clone()
}

fn parse(t: &str) -> Value {
    serde_json::from_str(t).unwrap()
}

/// Numbers as numbers: `6` and `6.0` are one value here.
fn norm(v: &Value) -> Value {
    match v {
        Value::Number(n) => json!(n.as_f64().unwrap()),
        Value::Array(a) => Value::Array(a.iter().map(norm).collect()),
        Value::Object(o) => Value::Object(o.iter().map(|(k, x)| (k.clone(), norm(x))).collect()),
        x => x.clone(),
    }
}

fn is_undef(v: &Value) -> bool {
    matches!(v, Value::Object(o) if o.len() == 1 && o.contains_key("\u{0}u"))
}

fn nullish(v: &Value) -> bool {
    v.is_null() || is_undef(v)
}

fn rig_at(seed: &Map<String, Value>, now: i64) -> Rig {
    let r = rig();
    r.now.store(now, Ordering::SeqCst);
    for (k, v) in seed {
        if let Some(key) = LocalKey::known(k) {
            r.store.raw_put(&key, v.as_str());
        }
    }
    r
}

// ── the web's queue, as the replay needs it ─────────────────────────────────

fn attempts_of(o: &Value) -> f64 {
    o["attemptsBy"].as_object().map_or(0.0, |m| m.values().filter_map(Value::as_f64).fold(0.0, |a, b| a + b))
}

/// `[receipt, row, order, attempts, deadline]` of each order.
fn projection(list: &[Value]) -> Value {
    let rows = list.iter().map(|o| json!([o["receipt"], o["kind"], o["order"], attempts_of(o), o.get("triesUntil").filter(|t| !is_undef(t)).cloned().unwrap_or(Value::Null)]));
    norm(&Value::Array(rows.collect()))
}

/// A recorded projection, its order texts read.
fn recorded(t: &str) -> Value {
    let rows = parse(t).as_array().unwrap().iter().map(|e| json!([e[0], e[1], parse(e[2].as_str().unwrap()), e[3], e[4]])).collect();
    norm(&Value::Array(rows))
}

/// The ledger's parked notes as the writer projects them.
type Ledger = BTreeMap<String, (Map<String, Value>, Map<String, Value>)>;

fn ledger_value(l: &Ledger) -> Value {
    Value::Object(l.iter().map(|(k, (p, r))| (k.clone(), json!({ "parked": p, "reached": r }))).collect())
}

/// `noteSendingParked(id, target, receipt)`.
fn note_parked(l: &mut Ledger, id: &Value, target: &str, receipt: &str) {
    let Some(id) = id.as_str().filter(|s| !s.is_empty()) else { return };
    if receipt.is_empty() {
        return;
    }
    let e = l.entry(id.to_string()).or_default();
    if e.1.get(target).is_some_and(|x| x != receipt) {
        e.1.remove(target);
    }
    e.0.insert(target.to_string(), json!(receipt));
}

/// `addTaskPending(room, item)` played on `list`: the core's `park` answer
/// applied as the web applies it; the receipt it parked under.
fn park(r: &Rig, list: &mut Vec<Value>, ledger: &mut Ledger, item: &Value, target: &str, minted: Option<&Value>, me: &str, now: i64) -> String {
    let ans = ask(r, "park", &json!({ "orders": list, "item": item, "target": target }));
    let drops = ans["drops"].as_array().unwrap().clone();
    list.retain(|o| !drops.contains(&o["receipt"]));
    let receipt = match ans["receipt"].as_str() {
        Some(x) => x.to_string(),
        None => s(minted.expect("a minted receipt")),
    };
    if !list.iter().any(|o| o["receipt"] == json!(receipt)) {
        let row = ans["row"].clone();
        let until = row.as_str().and_then(|k| known_kind(Some(k))).and_then(|k| tries_until_for(k, now as _));
        let n = ans["attempts"].as_f64().unwrap();
        let mut o = json!({ "target": target, "receipt": receipt, "kind": row, "order": ans["order"], "attemptsBy": {} });
        if n > 0.0 {
            o["attemptsBy"] = json!({ me: n });
        }
        if let Some(t) = until {
            o["triesUntil"] = json!(t);
        }
        list.push(o);
    }
    note_parked(ledger, &ans["sending"], target, &receipt);
    if let Some(first) = ans["first"].as_str() {
        if ledger.get(first).is_none_or(|e| e.0.get(target).is_none()) {
            note_parked(ledger, &ans["first"], target, &receipt);
        }
    }
    receipt
}

fn set_deadline(list: &mut [Value], receipt: &Value, until: f64) {
    for o in list.iter_mut().filter(|o| &o["receipt"] == receipt) {
        let t = o.get("triesUntil").and_then(Value::as_f64).unwrap_or(f64::INFINITY).min(until);
        o["triesUntil"] = json!(t);
    }
}

fn bump(list: &mut [Value], receipt: &Value, me: &str) -> f64 {
    let o = list.iter_mut().find(|o| &o["receipt"] == receipt).unwrap();
    let n = o["attemptsBy"][me].as_f64().unwrap_or(0.0) + 1.0;
    o["attemptsBy"][me] = json!(n);
    attempts_of(o)
}

/// `firstTaskInvitationReachedBy` with the ledger's record read from `ledger`.
fn reached(r: &Rig, item: &Value, target: &str, ledger: Option<&str>) -> Value {
    let a = json!({ "item": item, "target": target });
    let first = ask(r, "reached", &a);
    let Some(need) = first.get("need") else { return first };
    let id = s(&need[0]["t"]);
    let record = ledger.map(parse).and_then(|l| l.as_array().unwrap().iter().find(|x| x["id"] == json!(id)).cloned()).unwrap_or(Value::Null);
    let mut a = a;
    a["record"] = record;
    ask(r, "reached", &a)
}

// ── the receivers' store writes, as `tasks.ts` runs them ────────────────────

fn tasks_call(r: &mut Rig, args: &Value) -> Value {
    let c = json!({ "tasks": { "q": args["q"], "args": args["args"] } });
    let t = answered(r.m.act(Card::Day, c));
    let v = parse(&t)["v"].clone();
    assert!(v.get("need").is_none(), "part tasks asked {v} for {args}");
    v["ret"].clone()
}

fn method_of(kind: &str) -> &'static str {
    match kind {
        "task_invite" => "sendTaskInvite",
        "task_status_update" => "sendTaskStatusUpdate",
        "task_list_invite" => "sendTaskListInvite",
        _ => "sendTaskListItemStatus",
    }
}

fn stored(r: &Rig, k: &str) -> Value {
    let key = LocalKey::known(k).unwrap();
    r.store.inner.get(&key).unwrap().map(|b| Value::String(String::from_utf8(b).unwrap())).unwrap_or(Value::Null)
}

#[test]
fn day_task_invites_replay() {
    let d = doc();
    let me = s(&d["me"]);
    let now = d["now"].as_i64().unwrap();
    let mut n = 0;
    for sc in d["scenarios"].as_array().unwrap() {
        let seed = sc["seed"].as_object().unwrap();
        let mut r = rig_at(seed, now);
        let name = s(&sc["name"]);
        let mut ledger = Ledger::new();
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            let at = format!("{name} step {i} ({})", st["q"]);
            // A lone surrogate (`T\ud800x`) is no text serde reads: those are `q` steps, compared as text.
            let a = serde_json::from_str::<Value>(&s(&st["a"])).unwrap_or(Value::Null);
            match s(&st["k"]).as_str() {
                "q" if st["q"] == "reached" => {
                    let got = reached(&r, &a["item"], a["target"].as_str().unwrap(), st["ledger"].as_str());
                    assert_eq!(norm(&got), norm(&parse(&s(&st["ret"]))["v"]), "{at}");
                }
                "q" => assert_eq!(ask_text(&r, &s(&st["q"]), &s(&st["a"])), s(&st["ret"]), "{at}: {}", st["a"]),
                "park" => {
                    let mut list = a["orders"].as_array().unwrap().clone();
                    assert_eq!(projection(&list), recorded(&s(&st["before"])), "{at}: before");
                    park(&r, &mut list, &mut ledger, &a["item"], PEER, st.get("minted"), &me, now);
                    assert_eq!(projection(&list), recorded(&s(&st["after"])), "{at}: after");
                    assert_eq!(norm(&ledger_value(&ledger)), norm(&parse(&s(&st["parked"]))), "{at}: ledger");
                }
                "bump" | "end" | "remove" => {
                    let mut list = a["orders"].as_array().unwrap().clone();
                    let hits = ask(&r, "match", &a);
                    let hits = hits.as_array().unwrap();
                    let ret = match s(&st["k"]).as_str() {
                        "remove" => {
                            list.retain(|o| !hits.contains(&o["receipt"]));
                            json!({ "v": { "\u{0}u": 1 } })
                        }
                        "end" => {
                            for h in hits {
                                set_deadline(&mut list, h, now as f64);
                            }
                            json!({ "v": { "\u{0}u": 1 } })
                        }
                        _ => json!({ "v": hits.first().map_or(0.0, |h| bump(&mut list, h, &me)) }),
                    };
                    assert_eq!(norm(&ret), norm(&parse(&s(&st["ret"]))), "{at}: ret");
                    assert_eq!(projection(&list), recorded(&s(&st["after"])), "{at}: after");
                }
                "acked" => {
                    let mut list = a["orders"].as_array().unwrap().clone();
                    let hits = ask(&r, "acked", &a);
                    let mut out = Vec::new();
                    for h in hits.as_array().unwrap() {
                        list.retain(|o| o["receipt"] != h["receipt"]);
                        let target = s(&h["target"]);
                        if !h["sending"].is_null() {
                            out.push(json!({ "sending": h["sending"], "target": target, "receipt": h["receipt"] }));
                        }
                        let item = a["orders"].as_array().unwrap().iter().find(|o| o["receipt"] == h["receipt"]).unwrap()["order"].clone();
                        let first = reached(&r, &item, &target, st["ledger"].as_str());
                        if !first.is_null() {
                            out.push(json!({ "sending": first["sending"], "target": target, "receipt": first["receipt"] }));
                        }
                    }
                    assert_eq!(norm(&json!({ "v": out })), norm(&parse(&s(&st["ret"]))), "{at}: ret");
                    assert_eq!(projection(&list), recorded(&s(&st["after"])), "{at}: after");
                }
                "legacy" => {
                    let mut moved = 0;
                    let mut rooms = Vec::new();
                    for (target, key) in [(PEER, format!("aregoland_tasks_pending_{me}:{PEER}")), (OTHER, format!("aregoland_tasks_pending_{me}:{OTHER}"))] {
                        let mut list = Vec::new();
                        if let Some(text) = seed.get(&key).and_then(Value::as_str) {
                            for e in ask(&r, "legacy", &json!({ "text": text })).as_array().unwrap() {
                                let receipt = park(&r, &mut list, &mut ledger, &e["item"], target, None, &me, now);
                                if let Some(t) = e["until"].as_f64() {
                                    set_deadline(&mut list, &json!(receipt), t);
                                }
                                moved += 1;
                            }
                        }
                        rooms.push(list);
                    }
                    assert_eq!(norm(&json!({ "v": moved })), norm(&parse(&s(&st["ret"]))), "{at}: ret");
                    assert_eq!(projection(&rooms[0]), recorded(&s(&st["after"])), "{at}: after");
                    assert_eq!(projection(&rooms[1]), recorded(&s(&st["other"])), "{at}: other room");
                    assert_eq!(norm(&ledger_value(&ledger)), norm(&parse(&s(&st["parked"]))), "{at}: ledger");
                }
                "flush" => {
                    let acks = a["acknowledges"] == json!(true);
                    let mut list = a["orders"].as_array().unwrap().clone();
                    assert_eq!(projection(&list), recorded(&s(&st["before"])), "{at}: before");
                    let sends = parse(&s(&st["sends"]));
                    let mut sends = sends.as_array().unwrap().iter();
                    for o in a["orders"].as_array().unwrap() {
                        let cur = list.iter().find(|x| x["receipt"] == o["receipt"]).cloned().unwrap_or(o.clone());
                        let item = ask(&r, "item", &json!({ "order": cur }));
                        let step = ask(&r, "step", &json!({ "item": item, "acks": acks }));
                        match step["do"].as_str().unwrap() {
                            "ended" => continue,
                            "stop" => break,
                            _ => {}
                        }
                        let sent = sends.next().unwrap_or_else(|| panic!("{at}: a send the web did not make: {step}"));
                        assert_eq!(sent[0], step["way"], "{at}: way");
                        assert_eq!(norm(&parse(sent[1].as_str().unwrap())), norm(&step["msg"]), "{at}: packet");
                        if sent[2] != json!(true) {
                            break;
                        }
                        let kind = item["kind"].clone();
                        let hits = ask(&r, "match", &json!({ "orders": list, "kind": kind, "key": step["key"] }));
                        let hits = hits.as_array().unwrap().clone();
                        if ask(&r, "after", &json!({ "item": item, "acks": acks })) == json!("remove") {
                            list.retain(|x| !hits.contains(&x["receipt"]));
                            continue;
                        }
                        let n = hits.first().map_or(0.0, |h| bump(&mut list, h, &me));
                        let cap = ask(&r, "capped", &json!({ "item": item, "n": n }));
                        if cap["end"] == json!(true) {
                            for h in &hits {
                                set_deadline(&mut list, h, now as f64);
                            }
                        }
                    }
                    assert!(sends.next().is_none(), "{at}: a send the core did not make");
                    assert_eq!(projection(&list), recorded(&s(&st["after"])), "{at}: after");
                }
                "rebuild" => {
                    let ans = ask(&r, "rebuild", &a);
                    let ret = parse(&s(&st["ret"]));
                    let sends = parse(&s(&st["sends"]));
                    if ans.get("gone").is_some() {
                        assert_eq!(ret, json!("gone"), "{at}");
                        continue;
                    }
                    let mut msg = ans["msg"].clone();
                    assert!(ans.get("need").is_none(), "{at}: asked {ans}");
                    for k in ["senderName", "name"] {
                        if msg.get(k).is_some_and(is_undef) {
                            msg[k] = json!("Anna");
                        }
                    }
                    assert_eq!(ret, json!("sent"), "{at}");
                    assert_eq!(sends[0][0], json!(method_of(a["kind"].as_str().unwrap())), "{at}: way");
                    assert_eq!(norm(&parse(sends[0][1].as_str().unwrap())), norm(&msg), "{at}: packet");
                }
                "handle" => {
                    let before = parse(&s(&st["before"]));
                    for k in STORES {
                        r.store.raw_put(&LocalKey::known(k).unwrap(), before[k].as_str());
                    }
                    let ans = ask(&r, "handle", &a);
                    assert!(ans.get("need").is_none(), "{at}: asked {ans}");
                    let got = if let Some(v) = ans.get("ret") {
                        // 5314: `handleTaskInviteDecline` names a refused sender.
                        if a["type"] == "task_invite_decline" && *v == json!(false) { json!("unproven") } else { v.clone() }
                    } else if ans.get("call").is_none() {
                        assert!(ans.get("held").is_some(), "{at}: {ans}");
                        json!(false)
                    } else {
                        // The call's arguments keep their member order (the stored bytes depend
                        // on it): they are taken from the answer text, not re-serialized.
                        let text = ask_text(&r, "handle", &s(&st["a"]));
                        let Some(Jv::Obj(top)) = Jv::parse(&text) else { panic!() };
                        let Some(Jv::Obj(v)) = top.get("v").cloned() else { panic!() };
                        let Some(Jv::Obj(call)) = v.get("call").cloned() else { panic!() };
                        let Some(Jv::Obj(mut args)) = call.get("args").cloned() else { panic!() };
                        let mut extra = json!({
                            "own": parse(&s(&st["own"])), "myName": "Ich", "tomb": 0, "me": me,
                            "clock": { "provens": a["facts"]["provens"], "parses": a["facts"]["parses"] },
                        });
                        if ans["call"]["q"] == "receivedListInvite" {
                            let mut tombs = Map::new();
                            for it in ans["call"]["args"]["incoming"]["items"].as_array().cloned().unwrap_or_default() {
                                tombs.insert(it["id"].as_str().unwrap_or("undefined").to_string(), json!(0));
                            }
                            extra["tombs"] = Value::Object(tombs);
                        }
                        for (k, x) in extra.as_object().unwrap() {
                            args.set(k, Jv::parse(&x.to_string()).unwrap());
                        }
                        let c = json!({ "q": ans["call"]["q"], "args": Jv::Obj(args).text() });
                        let v = tasks_call(&mut r, &c);
                        match ans["then"].as_str().unwrap() {
                            "true" => json!(true),
                            "ret" => v,
                            _ => json!(v == json!(true)),
                        }
                    };
                    let ret = parse(&s(&st["ret"]));
                    if ret.get("throws").is_none() {
                        assert_eq!(json!({ "v": got }), ret, "{at}: {}", st["a"]);
                    }
                    let after = parse(&s(&st["after"]));
                    for k in STORES {
                        let (got, want) = (stored(&r, k), after[k].clone());
                        if got != want {
                            let (g, w) = (got.as_str().unwrap_or("null").to_string(), want.as_str().unwrap_or("null").to_string());
                            let at_byte = g.bytes().zip(w.bytes()).position(|(x, y)| x != y).unwrap_or(g.len().min(w.len()));
                            let from = at_byte.saturating_sub(80);
                            panic!("{at}: {k} differs at {at_byte}:\n core {}\n web  {}", &g[from..(at_byte + 200).min(g.len())], &w[from..(at_byte + 200).min(w.len())]);
                        }
                    }
                }
                other => panic!("{at}: unknown step kind {other}"),
            }
            n += 1;
        }
    }
    assert!(n >= 200, "{n} steps");
}

/// Attacks on the task invitations: everything a receiver reads arrives from
/// a peer, and the queue's orders travel between the own devices (a device
/// of an older or a broken version wrote them).
///
/// 1. A packet speaks only for the line's person: a claimed sender the line
///    does not prove is refused before anything is read, and an invite whose
///    envelope names another id than its task never reaches the store
///    (2944e #1).
/// 2. On an approval task a member's `done` is refused unless the owner's
///    account sends it; a call-off by someone outside the task is refused.
/// 3. A list withdrawal counts only from the list's established owner; with
///    no such list nothing is written (only a held share may go).
/// 4. The old queue's junk lifts nothing it cannot read, never throws, and
///    no counter grows past its cap or from a text.
/// 5. A rebuild never hands a task to a peer outside it, and a missing fact
///    is asked, never guessed as „gone".
/// 6. No question crashes on foreign shapes.
/// 7. A viewer of a group task or list (4115t) only looks: a mark that is no
///    boolean is refused, a viewer gets no entry of its own, its own answers
///    are silenced, and who else may look never travels.
mod attack {
    use super::*;

    const ME: &str = "a1a1a1a1a1a1a1a1a1a1a1a1";

    fn r0(tasks: Value) -> Rig {
        let mut seed = Map::new();
        seed.insert("aregoland_identity".into(), json!(json!({ "deviceId": ME, "displayName": "Ich" }).to_string()));
        seed.insert("aregoland_tasks".into(), json!(tasks.to_string()));
        seed.insert("aregoland_task_lists".into(), json!(json!([{ "id": "L1", "title": "L", "invitedBy": PEER, "invitedMembers": [] }]).to_string()));
        rig_at(&seed, 1_792_584_000_000)
    }

    fn facts(provens: Value) -> Value {
        json!({ "provens": provens, "parses": { "2026-10-20T08:00:00.000Z": 1_792_483_200_000_i64 } })
    }

    fn handle(r: &Rig, ty: &str, msg: Value, provens: Value) -> Value {
        ask(r, "handle", &json!({ "type": ty, "msg": msg, "line": PEER, "me": ME, "facts": facts(provens) }))
    }

    #[test]
    fn a_packet_speaks_only_for_its_line() {
        let r = r0(json!([]));
        let msg = json!({ "taskId": "t", "senderDeviceId": OTHER, "task": { "id": "t", "invitedBy": OTHER } });
        assert_eq!(handle(&r, "task_invite", msg.clone(), json!({ OTHER: false })), json!({ "ret": false }));
        // An unanswered sender is asked, never let through.
        assert!(handle(&r, "task_invite", msg, json!({})).get("need").is_some());
        let forged = json!({ "taskId": "mine", "senderDeviceId": PEER, "task": { "id": "theirs", "invitedBy": PEER } });
        assert_eq!(handle(&r, "task_invite", forged, json!({ PEER: true })), json!({ "ret": false }));
        let honest = json!({ "taskId": "t", "senderDeviceId": PEER, "task": { "id": "t", "invitedBy": PEER } });
        let ans = handle(&r, "task_invite", honest, json!({ PEER: true }));
        assert_eq!(ans["call"]["q"], json!("receivedInvite"));
        assert_eq!(ans["call"]["args"]["senderIsOwner"], json!(true));
        // No line, no proof.
        let none = ask(&r, "handle", &json!({ "type": "task_invite_decline", "msg": { "taskId": "t", "deviceId": PEER }, "line": null, "me": ME, "facts": facts(json!({ PEER: true })) }));
        assert_eq!(none, json!({ "ret": false }));
    }

    #[test]
    fn the_approval_and_the_call_off_hold() {
        let r = r0(json!([{ "id": "a", "requiresApproval": true, "invitedBy": OTHER, "invitedMembers": [{ "deviceId": PEER }] }, { "id": "p", "invitedMembers": [{ "deviceId": OTHER }] }]));
        let done = json!({ "taskId": "a", "deviceId": PEER, "status": "done", "updatedAt": "x" });
        assert_eq!(handle(&r, "task_status_update", done.clone(), json!({ PEER: true, OTHER: false })), json!({ "ret": false }));
        assert_eq!(handle(&r, "task_list_item_status", done, json!({ PEER: true, OTHER: false })), json!({ "ret": false }));
        let off = json!({ "taskId": "p", "deviceId": PEER, "cancel": "set", "cancelAt": "2026-10-20T08:00:00.000Z" });
        assert_eq!(handle(&r, "task_status_update", off, json!({ PEER: true, OTHER: false })), json!({ "ret": false }));
    }

    #[test]
    fn a_list_withdrawal_needs_the_owner() {
        let r = r0(json!([]));
        let w = |id: &str| json!({ "listId": id, "senderDeviceId": OTHER, "origin": "deleted", "deletedAt": "2026-10-20T08:00:00.000Z" });
        // The list's owner is PEER: OTHER's line is no owner.
        assert_eq!(handle(&r, "task_list_invite_revoke", w("L1"), json!({ OTHER: true, PEER: false })), json!({ "ret": false }));
        // No such list: only a held share may go — no store write.
        let ans = handle(&r, "task_list_invite_revoke", w("none"), json!({ OTHER: true }));
        assert_eq!(ans, json!({ "held": { "kind": "task_list", "id": "none" } }));
    }

    #[test]
    fn the_old_queue_lifts_only_what_it_reads() {
        let r = r0(json!([]));
        for t in ["null", "{\"kind\":\"task_invite\"}", "5", "\"ab\"", "{nope", "[null,5,\"x\",{\"kind\":\"\"},[1]]"] {
            assert_eq!(ask(&r, "legacy", &json!({ "text": t })), json!([]), "{t}");
        }
        let text = json!([
            { "kind": "task_invite", "taskId": "a", "attempts": 1e300, "triesUntil": "soon" },
            { "kind": "task_invite", "taskId": "b", "attempts": "2" },
            { "kind": "task_invite", "taskId": "c", "attempts": -3 },
            { "kind": "task_invite", "taskId": "d", "attempts": 2.5, "triesUntil": 7 },
        ])
        .to_string()
        .replace("1e300", "1e400");
        let got = ask(&r, "legacy", &json!({ "text": text }));
        let n: Vec<Value> = got.as_array().unwrap().iter().map(|e| e["item"].get("attempts").cloned().unwrap_or(json!(0))).collect();
        assert_eq!(norm(&Value::Array(n)), norm(&json!([1000, 0, 0, 3])));
        assert_eq!(norm(&got[3]["until"]), norm(&json!(7)));
        assert_eq!(got[0]["until"], Value::Null);
        // Parking counts a carried counter once and as a count.
        let p = ask(&r, "park", &json!({ "orders": [], "item": { "kind": "task_invite", "taskId": "x", "attempts": "9" } }));
        assert_eq!(norm(&p["attempts"]), json!(0.0));
        assert_eq!(p["receipt"], Value::Null);
    }

    #[test]
    fn a_rebuild_stays_with_the_task() {
        let r = r0(json!([{ "id": "t", "invitedMembers": [{ "deviceId": OTHER }] }]));
        let a = |same: Value| json!({ "kind": "task_invite", "domKey": "t", "peer": PEER, "me": ME, "facts": { "same": same, "parses": {} } });
        assert_eq!(ask(&r, "rebuild", &a(json!({ OTHER: false }))), json!({ "gone": true }));
        assert!(ask(&r, "rebuild", &a(json!({}))).get("need").is_some());
        assert!(ask(&r, "rebuild", &a(json!({ OTHER: true }))).get("msg").is_some());
    }

    #[test]
    fn a_viewer_only_looks() {
        let r = r0(json!([]));
        let task = json!({ "id": "v", "invitedBy": PEER, "invitedMembers": [{ "deviceId": PEER }] });
        // The mark is a boolean or nothing.
        for junk in [json!("true"), json!(1), json!(null), json!({})] {
            let msg = json!({ "taskId": "v", "senderDeviceId": PEER, "task": task, "viewer": junk });
            assert_eq!(handle(&r, "task_invite", msg, json!({ PEER: true })), json!({ "ret": false }), "{junk}");
            let list = json!({ "listId": "L", "senderDeviceId": PEER, "list": { "id": "L" }, "viewer": junk });
            assert_eq!(handle(&r, "task_list_invite", list, json!({ PEER: true })), json!({ "ret": false }), "{junk}");
        }
        // A true mark reaches the store write; a false one says nothing.
        let msg = |v: Value| json!({ "taskId": "v", "senderDeviceId": PEER, "task": task, "viewer": v });
        assert_eq!(handle(&r, "task_invite", msg(json!(true)), json!({ PEER: true }))["call"]["args"]["viewer"], json!(true));
        assert!(handle(&r, "task_invite", msg(json!(false)), json!({ PEER: true }))["call"]["args"].get("viewer").is_none());
        // The forged sender is still refused first.
        assert_eq!(handle(&r, "task_invite", msg(json!(true)), json!({ PEER: false })), json!({ "ret": false }));
        // Who gets it to look at: no member, not the owner, not me, each once.
        let owned = json!({ "invitedBy": ME, "invitedMembers": [{ "deviceId": PEER }], "viewers": [OTHER, PEER, ME, OTHER, 7] });
        assert_eq!(ask(&r, "viewers", &json!({ "item": owned, "me": ME, "own": [] })), json!([OTHER]));
        // The packet per recipient.
        let out = json!({ "_t": "task_invite", "taskId": "v", "task": owned, "viewer": true });
        let to = |who: &str| ask(&r, "wire", &json!({ "msg": out, "to": who }));
        assert_eq!(to(OTHER)["viewer"], json!(true));
        assert!(to(PEER).get("viewer").is_none(), "an invitee is never a viewer");
        assert!(to("e1e1").get("viewer").is_none(), "nobody else is a viewer");
        assert!(to(OTHER)["task"].get("viewers").is_none(), "the viewers stay home");
        // Silenced: the own answers of a viewer, never an invite.
        let seen = json!({ "id": "s", "viewer": true });
        for k in ["task_status_update", "task_list_item_status", "task_approval_report", "task_invite_decline"] {
            assert_eq!(ask(&r, "silent", &json!({ "kind": k, "task": seen })), json!(true), "{k}");
            assert_eq!(ask(&r, "silent", &json!({ "kind": k, "task": { "id": "s" } })), json!(false), "{k}");
        }
        assert_eq!(ask(&r, "silent", &json!({ "kind": "task_invite", "task": seen })), json!(false));
        assert_eq!(ask(&r, "viewOnly", &json!({ "item": { "viewer": "true" } })), json!(false));
    }

    #[test]
    fn a_viewer_keeps_no_entry() {
        let mut r = r0(json!([{ "id": "m", "updatedAt": "2026-10-10T08:00:00.000Z", "invitedBy": PEER, "invitedMembers": [{ "deviceId": PEER, "status": "open", "updatedAt": "2026-10-10T08:00:00.000Z" }, { "deviceId": ME, "status": "done", "updatedAt": "2026-10-10T08:00:00.000Z" }] }]));
        let call = |r: &mut Rig, incoming: Value, viewer: bool| {
            let mut args = json!({ "incoming": incoming, "myDeviceId": ME, "myName": "Ich", "senderDeviceId": PEER, "senderIsOwner": true, "own": [], "tomb": 0,
                "clock": { "provens": { PEER: true }, "parses": { "2026-10-10T08:00:00.000Z": 1_791_619_200_000_i64, "2026-10-20T08:00:00.000Z": 1_792_483_200_000_i64 } } });
            if viewer {
                args["viewer"] = json!(true);
            }
            tasks_call(r, &json!({ "q": "receivedInvite", "args": args.to_string() }))
        };
        // New, as a viewer: no member row of mine, marked.
        let got = call(&mut r, json!({ "id": "n", "updatedAt": "2026-10-20T08:00:00.000Z", "invitedBy": PEER, "invitedMembers": [{ "deviceId": PEER, "status": "open", "updatedAt": "2026-10-20T08:00:00.000Z" }] }), true);
        assert_eq!(got["viewer"], json!(true));
        assert!(!got["invitedMembers"].as_array().unwrap().iter().any(|m| m["deviceId"] == json!(ME)));
        // Moved from the invited to the viewers: my entry goes.
        let got = call(&mut r, json!({ "id": "m", "updatedAt": "2026-10-20T08:00:00.000Z", "invitedBy": PEER, "invitedMembers": [{ "deviceId": PEER, "status": "open", "updatedAt": "2026-10-20T08:00:00.000Z" }] }), true);
        assert_eq!(got["viewer"], json!(true));
        assert_eq!(got["invitedMembers"].as_array().unwrap().len(), 1);
        // Marked but carrying me: a member, no mark.
        let got = call(&mut r, json!({ "id": "k", "updatedAt": "2026-10-20T08:00:00.000Z", "invitedBy": PEER, "invitedMembers": [{ "deviceId": ME, "status": "open", "updatedAt": "2026-10-20T08:00:00.000Z" }] }), true);
        assert!(got.get("viewer").is_none());
        // Without the mark nothing changes: I am added as before.
        let got = call(&mut r, json!({ "id": "p", "updatedAt": "2026-10-20T08:00:00.000Z", "invitedBy": PEER, "invitedMembers": [] }), false);
        assert!(got.get("viewer").is_none());
        assert!(got["invitedMembers"].as_array().unwrap().iter().any(|m| m["deviceId"] == json!(ME)));
    }

    #[test]
    fn junk_never_crashes() {
        let r = r0(json!([{ "id": "t", "cancelMarks": { "x": null } }]));
        let qs = ["key", "row", "sending", "view", "item", "park", "match", "acked", "reached", "legacy", "askItems", "step", "after", "capped", "involved", "consistent", "rebuild", "handle", "viewers", "wire", "viewOnly", "silent"];
        let args = [
            json!({}),
            json!({ "item": null, "orders": [null], "order": null, "msg": null, "members": [null], "kind": "task_status_update", "domKey": "t", "type": "task_invite", "me": ME }),
            json!({ "item": 5, "orders": { "length": 1 }, "order": "x", "msg": "x", "members": "x", "kind": "task_list_item_status", "domKey": 5, "type": "task_status_update", "text": 5 }),
            json!({ "item": { "kind": { "\u{0}\u{0}u": 1 } }, "orders": [[1]], "msg": { "__proto__": 1, "cancel": "set", "taskId": "t" }, "type": "nope", "facts": "x", "ackIds": "x" }),
        ];
        for q in qs {
            for a in &args {
                match r.m.query(Card::Day, json!({ "taskinvites": { "q": q, "args": a.to_string() } })) {
                    Ok(Value::String(_)) | Err(CoreError::Format(_)) => {}
                    other => panic!("{q} {a}: {other:?}"),
                }
            }
        }
        assert!(!nullish(&json!(1)));
    }
}
