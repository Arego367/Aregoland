//! A house's room-task rewards against the web app's vectors
//! (house-room-rewards.json, 4013c; writer
//! `scripts/native-shared/vectors/house-room-rewards.ts`, written before the
//! web ran them on the core). The scenarios replay through the JSON face the
//! way the adapter (`room-tasks.ts`) calls it: this device's id, the child
//! flag and today handed in (`in`), the web's answers from `asked`, and after
//! a booking what the adapter does on the web — the house version raised
//! (`SpaceVersionStore.increment`) and the spaces event — the same answer,
//! the same events and the same stored texts.

mod people_rig;

use std::sync::atomic::Ordering;

use aregoland_core::jsv::jv::Jv;
use aregoland_core::viewmodel::{AppModel, Card, CoreError};
use people_rig::*;
use serde_json::{json, Map, Value};

const SPACES_CHANGED: &str = "aregoland:spaces-changed";
const VERSIONS: &str = "aregoland_space_versions";

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-room-rewards.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn iso(ms: i64) -> String {
    let secs = ms.div_euclid(1000);
    let millis = ms.rem_euclid(1000);
    let days = secs.div_euclid(86_400);
    let rem = secs.rem_euclid(86_400);
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = if m <= 2 { y + 1 } else { y };
    format!("{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}.{millis:03}Z", rem / 3600, rem % 3600 / 60, rem % 60)
}

fn call(m: &mut AppModel, op: &str, args: &Map<String, Value>, clock: i64, write: bool, asked: &[Value]) -> Result<Value, CoreError> {
    let mut answers = Map::new();
    for _ in 0..50 {
        let mut q = args.clone();
        q.insert(if write { "op" } else { "q" }.into(), json!(op));
        q.insert("clock".into(), json!(clock.to_string()));
        q.insert("answers".into(), Value::Object(answers.clone()));
        let v = if write { m.act(Card::House, json!({ "roles": q })) } else { m.query(Card::House, json!({ "roles": q })) }?;
        let Some(need) = v.get("need").filter(|_| v.is_object()).cloned() else { return Ok(v) };
        for n in need.as_array().unwrap() {
            let hit = asked
                .iter()
                .find(|a| a["fn"] == n["fn"] && a["args"] == n["args"])
                .unwrap_or_else(|| panic!("{op}: the core asks {}{}, the web never did", n["fn"], n["args"]));
            answers.insert(n["key"].as_str().unwrap().into(), hit["answer"].clone());
        }
    }
    panic!("{op}: still asking");
}

/// `SpaceVersionStore.increment(spaceId, me, role)` on a store this file only ever raises.
fn raise_version(r: &Rig, space: &str, me: &str, role: &Value, now: i64) {
    let mut all = r.seen(VERSIONS).and_then(|t| Jv::parse(&t)).filter(|v| matches!(v, Jv::Obj(_))).unwrap_or(Jv::Obj(Jv::obj()));
    let version = match all.get(space).and_then(|v| v.get("version")) {
        Some(Jv::Num(n)) => *n,
        _ => 0.0,
    };
    let mut meta = Jv::obj();
    meta.set("version", Jv::Num(version + 1.0));
    meta.set("lastChangedBy", Jv::s(me));
    meta.set("lastChangedRole", Jv::parse(&role.to_string()).unwrap());
    meta.set("lastChangedAt", Jv::s(&iso(now)));
    if let Jv::Obj(o) = &mut all {
        o.set(space, Jv::Obj(meta));
    }
    r.raw(VERSIONS, &json!(all.text()));
}

#[test]
fn house_room_rewards_vectors() {
    let doc = doc();
    let mut steps = 0;
    for sc in doc["scenarios"].as_array().unwrap() {
        let mut r = rig();
        let name = s(&sc["name"]);
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            let now = st["now"].as_i64().unwrap();
            r.now.store(now, Ordering::SeqCst);
            if r.common(st) {
                r.check_after("house-room-rewards", &name, i, st);
                continue;
            }
            steps += 1;
            let op = st["op"].as_str().unwrap();
            let given = &st["in"];
            let (fun, write, names): (&str, bool, &[&str]) = match op {
                "stars" => ("pointsToStars", false, &["points"]),
                "active" => ("isRewardActiveForSpace", false, &["spaceId"]),
                "balance" => ("getRewardBalance", false, &["spaceId", "memberId"]),
                "aggregate" => ("aggregateRewardBalanceForChild", false, &["childId", "spaceIds"]),
                "award" => ("awardRoomTaskCompletion", true, &["spaceId", "assigneeIds", "rewardPoints", "occurrenceId"]),
                other => panic!("house-room-rewards: no op {other}"),
            };
            let mut args = Map::new();
            for k in names {
                if let Some(t) = st[*k].as_str() {
                    args.insert((*k).into(), json!(t));
                }
            }
            // What the adapter hands in from the web.
            match op {
                "active" => {
                    args.insert("child".into(), json!(given["child"].to_string()));
                }
                "balance" | "aggregate" => {
                    args.insert("today".into(), json!(given["today"].to_string()));
                }
                "award" => {
                    for k in ["me", "child", "today"] {
                        args.insert(k.into(), json!(given[k].to_string()));
                    }
                }
                _ => {}
            }
            let asked = st["asked"].as_array().cloned().unwrap_or_default();
            let out = thrown(call(&mut r.m, fun, &args, now, write, &asked));
            let mut events: Vec<String> = Vec::new();
            let got = if op == "award" {
                match &out {
                    Ok(Value::String(t)) => {
                        let a: Value = serde_json::from_str(t).unwrap();
                        let awarded = a["awarded"].clone();
                        if !awarded.as_array().unwrap().is_empty() {
                            raise_version(&r, &serde_json::from_str::<String>(st["spaceId"].as_str().unwrap()).unwrap(), given["me"].as_str().unwrap(), &a["role"], now);
                            events.push(SPACES_CHANGED.into());
                        }
                        Value::String(awarded.to_string())
                    }
                    other => ret_text(other.clone()),
                }
            } else {
                ret_text(out)
            };
            assert_eq!(got, st["ret"], "house-room-rewards {name} step {i} ({op}): answer");
            let want: Vec<String> = st["events"].as_array().unwrap().iter().map(s).collect();
            assert_eq!(events, want, "house-room-rewards {name} step {i} ({op}): events");
            r.check_after("house-room-rewards", &name, i, st);
        }
    }
    assert!(steps >= 200, "house-room-rewards: {steps} steps");
}
