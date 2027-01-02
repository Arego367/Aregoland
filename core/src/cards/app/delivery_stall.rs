//! The stalled-outbox check's face, card 0's part `delivery` (4454aj, start
//! module; card 0 0.134.8) over [`crate::transport::delivery::stall`]:
//!
//! * `stallWaiting` `{me, rooms, closings?}` — the waiting peers, each with its
//!   rooms; 7387: `closings` `[{peer, waited}]` are the devices a closed house's
//!   notice waits for (`deathWaiting`), a peer that waits for nothing else
//!   carries its `waited`;
//! * `stallAnswered` `{ledger, peer}` — 7387: the peer is there, its entry goes;
//! * `stallPlan` `{ledger, now, peers: [{peer, seen, deleted, asked, waited?}]}` — the
//!   ledger made true, the peers to ask now and (6359) the peers given up
//!   (`giveUp`: waited 30 days, not seen in that time — their orders leave);
//! * `stallChecked` `{ledger, peer, at, status}` — what the server's answer
//!   notes (`status` null: no answer);
//! * `stallNames` — the three windows, for the callers that name them.
//!
//! `save` says what the platform does with the stored ledger: `keep` it,
//! `remove` it (nothing waits) or `write` the answer's `ledger`. The ledger
//! itself, the session's asked set, the server question, the marks and the
//! ending of the rooms' trying stay the platform's. Every answer is JSON text.

use serde_json::Value;

use crate::js::js_str;
use crate::transport::delivery::stall::{answered, checked, join_closings, plan, waiting, Facts, Write, GIVE_UP_AFTER_MS, RECHECK_AFTER_MS, STALL_AFTER_MS};
use crate::viewmodel::CoreError;

type O = serde_json::Map<String, Value>;

fn bad(why: &str) -> CoreError {
    CoreError::Format(format!("delivery: {why}"))
}

fn only(o: &O, members: &[&str], what: &str) -> Result<(), CoreError> {
    match o.keys().find(|k| !members.contains(&k.as_str())) {
        Some(extra) => Err(bad(&format!("unknown member {extra} of {what}"))),
        None => Ok(()),
    }
}

fn text(o: &O, k: &str) -> Result<String, CoreError> {
    o.get(k).and_then(Value::as_str).map(str::to_string).ok_or_else(|| bad(k))
}

fn num(o: &O, k: &str) -> Result<f64, CoreError> {
    o.get(k).and_then(Value::as_f64).filter(|n| n.is_finite()).ok_or_else(|| bad(k))
}

fn flag(o: &O, k: &str) -> Result<bool, CoreError> {
    o.get(k).and_then(Value::as_bool).ok_or_else(|| bad(k))
}

fn list(items: &[String]) -> String {
    format!("[{}]", items.iter().map(|s| js_str(s)).collect::<Vec<_>>().join(","))
}

fn save(w: &Write) -> &'static str {
    match w {
        None => "keep",
        Some(None) => "remove",
        Some(Some(_)) => "write",
    }
}

pub fn query(what: &str, o: &O) -> Result<Option<String>, CoreError> {
    Ok(Some(match what {
        "stallWaiting" => {
            only(o, &["q", "me", "rooms", "closings"], "stallWaiting")?;
            let rooms: Vec<String> = o.get("rooms").and_then(Value::as_array).ok_or_else(|| bad("rooms"))?.iter().map(|r| r.as_str().map(str::to_string).ok_or_else(|| bad("rooms"))).collect::<Result<_, _>>()?;
            let mut closings = vec![];
            for c in o.get("closings").and_then(Value::as_array).into_iter().flatten() {
                closings.push((c.get("peer").and_then(Value::as_str).ok_or_else(|| bad("closings"))?.to_string(), c.get("waited").and_then(Value::as_f64)));
            }
            let parts: Vec<String> = join_closings(waiting(&rooms, &text(o, "me")?), &closings)
                .iter()
                .map(|(p, r, w)| format!("{{\"peer\":{},\"rooms\":{}{}}}", js_str(p), list(r), w.map_or(String::new(), |w| format!(",\"waited\":{w}"))))
                .collect();
            format!("[{}]", parts.join(","))
        }
        "stallPlan" => {
            only(o, &["q", "ledger", "now", "peers"], "stallPlan")?;
            let ledger = match o.get("ledger") {
                None | Some(Value::Null) => None,
                Some(Value::String(t)) => Some(t.as_str()),
                _ => return Err(bad("ledger")),
            };
            let rows = o.get("peers").and_then(Value::as_array).ok_or_else(|| bad("peers"))?;
            let mut facts = vec![];
            for r in rows {
                let f = r.as_object().ok_or_else(|| bad("peers"))?;
                only(f, &["peer", "seen", "deleted", "asked", "waited"], "a stall peer")?;
                let seen = match f.get("seen") {
                    None | Some(Value::Null) => None,
                    Some(_) => Some(num(f, "seen")?),
                };
                facts.push((f.get("peer").and_then(Value::as_str).ok_or_else(|| bad("peer"))?, seen, flag(f, "deleted")?, flag(f, "asked")?, f.get("waited").and_then(Value::as_f64)));
            }
            let facts: Vec<Facts> = facts.into_iter().map(|(peer, seen, deleted, asked, waited)| Facts { peer, seen, deleted, asked, waited }).collect();
            let p = plan(ledger, &facts, num(o, "now")?);
            format!("{{\"ledger\":{},\"save\":\"{}\",\"ask\":{},\"giveUp\":{}}}", js_str(&p.ledger), save(&p.write), list(&p.ask), list(&p.give_up))
        }
        "stallChecked" => {
            only(o, &["q", "ledger", "peer", "at", "status"], "stallChecked")?;
            let status = match o.get("status") {
                None | Some(Value::Null) => None,
                Some(v) => Some(v.as_i64().ok_or_else(|| bad("status"))?),
            };
            let c = checked(&text(o, "ledger")?, &text(o, "peer")?, num(o, "at")?, status);
            format!("{{\"ledger\":{},\"save\":\"{}\",\"gone\":{}}}", js_str(&c.ledger), save(&c.write), c.gone)
        }
        "stallAnswered" => {
            only(o, &["q", "ledger", "peer"], "stallAnswered")?;
            let w = answered(o.get("ledger").and_then(Value::as_str), &text(o, "peer")?);
            let kept = w.clone().flatten().unwrap_or_else(|| "{}".into());
            format!("{{\"ledger\":{},\"save\":\"{}\"}}", js_str(&kept), save(&w))
        }
        "stallNames" => {
            only(o, &["q"], "stallNames")?;
            format!("{{\"stallAfterMs\":{},\"recheckAfterMs\":{},\"giveUpAfterMs\":{}}}", STALL_AFTER_MS as i64, RECHECK_AFTER_MS as i64, GIVE_UP_AFTER_MS as i64)
        }
        _ => return Ok(None),
    }))
}
