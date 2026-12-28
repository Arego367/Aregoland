//! The delivery store's face, card 0's part `delivery` (4454d, start module;
//! card 0 0.134.8). The rules live in `crate::transport::delivery` (0.134.2);
//! this part hands them to the web:
//!
//! * **the sending-state fold** (TS `sending-state.ts`, `state::fold`): the
//!   ONE sign a sent thing carries — in delivery · delivered · not delivered ·
//!   none — and when it changes next;
//! * **the resend spacing** (TS `resend-spacing.ts`, `resend::ResendSpacing`):
//!   15 s doubling per unacknowledged run up to 5 min, and the door's records
//!   of when it last sent an entry — in memory, one set per page, as the web's
//!   module maps were: a restart may knock once more, never once less.
//!
//! **Rules of another card come with the question** (0.134.3): whether two
//! devices belong to one person is card 4's (`samePerson`); the fold takes
//! the pairs for which it holds as `same`.
//!
//! Every question answers JSON TEXT as `JSON.stringify` writes it. The
//! spacing records are actions that change no screen: they do not announce a
//! change of card 0 (a send would otherwise wake every listener of the card).

use serde_json::Value;

use crate::doors::DeliveryKind;
use crate::js::{js_num, js_str};
use crate::transport::delivery::ended::{self, ended_order_keep_ms};
use crate::transport::delivery::transit;
use crate::transport::delivery::start_sweep::{shown_at_start, Stands};
use crate::transport::delivery::json::{js, obj_of, Json};
use crate::transport::delivery::ledger::{ended_targets_of, merge_records, Ledger, Record};
use crate::transport::delivery::order::{OrderQueue, RosterIntros};
use crate::transport::delivery::rule::{collect_ask_items, AskCandidate};
use crate::transport::delivery::SyncOut;
use crate::transport::delivery::resend::{resend_open, resend_spacing_ms, ResendSpacing, RESEND_SPACING_MAX_MS, RESEND_THROTTLE_MS};
use crate::transport::delivery::state::{fold, FoldInput, SendingOrder};
use crate::transport::Millis;
use crate::viewmodel::{Context, CoreError};

/// The part's state: the door's send records of this page, and the sending
/// ledger with its write-behind (3858; 4454p).
#[derive(Debug)]
pub struct Delivery {
    pub spacing: ResendSpacing,
    pub ledger: Ledger,
    /// The travelling queue (4454u): its waiting attempts, held writes, queue
    /// times and waiting packets live per page, as the web's module state did.
    pub queue: OrderQueue,
    pub rosters: RosterIntros,
    /// The deliveries and holds running through the door (4454af).
    pub doors: super::delivery_door::Doors,
    /// The send room's Ausweise (4454al).
    pub rooms: crate::transport::delivery::send_room::SendRooms,
    /// The contact line's memory: throttles, packet marks, open asks (4454ah).
    pub contact: crate::transport::delivery::contact::ContactMemory,
    /// The wake-back: its entries, block, pacing, drain timer and nonces (4454aw).
    pub wake: crate::transport::delivery::wake_back::WakeBack,
    /// The wake series of every target and the silent wakes of the own devices (3998f).
    pub series: super::delivery_wake::WakeSeries,
    /// The resend wakers: their minute budget and knock counts (4454ax).
    pub resend: super::delivery_wake::ResendWakers,
    /// The tapped notifications' reservations (4454ay).
    pub taps: crate::transport::delivery::tap::Taps,
    /// The chat history's stored yes, by token (4454bg).
    pub stored_yes: crate::transport::delivery::receipt_verdict::StoredYes,
}

impl Default for Delivery {
    fn default() -> Delivery {
        Delivery { spacing: ResendSpacing::default(), ledger: Ledger::with_write_behind(), queue: OrderQueue::new(""), rosters: RosterIntros::default(), doors: Default::default(), rooms: Default::default(), contact: Default::default(), wake: Default::default(), series: Default::default(), resend: Default::default(), taps: Default::default(), stored_yes: Default::default() }
    }
}

/// A record handed in as its JSON text (member order is part of the stored form).
fn record_text(o: &Obj, k: &str) -> Result<Json, CoreError> {
    js::parse(&text(o, k)?).ok_or_else(|| bad(k))
}

/// The answer of a ledger write: what it returned and what the platform must do now.
fn ledger_done(l: &mut Ledger, ret: String) -> String {
    let notes = l.take_notes();
    let sync: Vec<String> = l
        .take_sync()
        .into_iter()
        .map(|o| match o {
            SyncOut::Upsert { value, .. } => format!("{{\"op\":\"upsert\",\"value\":{}}}", js::stringify(&value)),
            SyncOut::Remove { id, .. } => format!("{{\"op\":\"remove\",\"id\":{}}}", js_str(&id)),
        })
        .collect();
    format!("{{\"ret\":{ret},\"changed\":{},\"schedule\":{},\"dropped\":{},\"sync\":[{}]}}", notes.changed, notes.schedule, notes.dropped, sync.join(","))
}

fn list_text(records: impl IntoIterator<Item = Json>) -> String {
    js::stringify(&Json::Arr(records.into_iter().collect()))
}

fn ids_text(ids: &[String]) -> String {
    format!("[{}]", ids.iter().map(|i| js_str(i)).collect::<Vec<_>>().join(","))
}

type Obj = serde_json::Map<String, Value>;

fn bad(why: &str) -> CoreError {
    CoreError::Format(format!("delivery: {why}"))
}

/// A JavaScript number for the answer: Infinity and NaN travel as their names (as `deliveryNum` sends them).
fn num_or_name(n: f64) -> String {
    if n.is_nan() {
        "\"NaN\"".to_string()
    } else if n.is_infinite() {
        if n > 0.0 { "\"Infinity\"".to_string() } else { "\"-Infinity\"".to_string() }
    } else {
        js_num(n)
    }
}

fn only(o: &Obj, members: &[&str], what: &str) -> Result<(), CoreError> {
    match o.keys().find(|k| !members.contains(&k.as_str())) {
        Some(extra) => Err(bad(&format!("unknown member {extra} of {what}"))),
        None => Ok(()),
    }
}

fn obj(v: &Value) -> Result<&Obj, CoreError> {
    v.as_object().ok_or_else(|| bad("not an object"))
}

fn num(o: &Obj, k: &str) -> Result<f64, CoreError> {
    o.get(k).and_then(Value::as_f64).ok_or_else(|| bad(k))
}

/// A JavaScript number: JSON has no Infinity or NaN, so those travel as their names.
fn js_number(o: &Obj, k: &str) -> Result<f64, CoreError> {
    match o.get(k) {
        Some(Value::Number(n)) => n.as_f64().ok_or_else(|| bad(k)),
        Some(Value::String(t)) if t == "Infinity" => Ok(f64::INFINITY),
        Some(Value::String(t)) if t == "-Infinity" => Ok(f64::NEG_INFINITY),
        Some(Value::String(t)) if t == "NaN" => Ok(f64::NAN),
        _ => Err(bad(k)),
    }
}

fn text(o: &Obj, k: &str) -> Result<String, CoreError> {
    o.get(k).and_then(Value::as_str).map(str::to_string).ok_or_else(|| bad(k))
}

fn opt_text(o: &Obj, k: &str) -> Result<Option<String>, CoreError> {
    match o.get(k) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(t)) => Ok(Some(t.clone())),
        _ => Err(bad(k)),
    }
}

fn kind(o: &Obj) -> Result<DeliveryKind, CoreError> {
    let k = text(o, "kind")?;
    DeliveryKind::from_wire(&k).ok_or_else(|| bad("kind not in DELIVERY_RULES"))
}

fn texts(o: &Obj, k: &str) -> Result<Vec<String>, CoreError> {
    o.get(k)
        .and_then(Value::as_array)
        .ok_or_else(|| bad(k))?
        .iter()
        .map(|v| v.as_str().map(str::to_string).ok_or_else(|| bad(k)))
        .collect()
}

/// `[[key, value], …]` — an object's members in the order JavaScript lists them.
fn pairs(o: &Obj, k: &str) -> Result<Vec<(String, String)>, CoreError> {
    match o.get(k) {
        None | Some(Value::Null) => Ok(vec![]),
        Some(Value::Array(a)) => a
            .iter()
            .map(|p| match p.as_array().map(Vec::as_slice) {
                Some([Value::String(a), Value::String(b)]) => Ok((a.clone(), b.clone())),
                _ => Err(bad(k)),
            })
            .collect(),
        _ => Err(bad(k)),
    }
}

impl Delivery {
    /// A question: `{"q": "fold" | "spacingMs" | "dueIn", …}`.
    pub fn query(&self, _cx: &Context, q: &Value) -> Result<Value, CoreError> {
        let o = obj(q)?;
        let what = text(o, "q")?;
        Ok(Value::String(match what.as_str() {
            "fold" => {
                only(o, &["q", "recipients", "parked", "reached", "ended", "done", "orders", "same", "now"], "fold")?;
                let recipients = texts(o, "recipients")?;
                let (parked, reached, ended) = (pairs(o, "parked")?, pairs(o, "reached")?, pairs(o, "ended")?);
                let same = pairs(o, "same")?;
                let orders = o
                    .get("orders")
                    .and_then(Value::as_array)
                    .ok_or_else(|| bad("orders"))?
                    .iter()
                    .map(|v| {
                        let r = obj(v)?;
                        only(r, &["target", "triesUntil"], "an order")?;
                        let tries_until = match r.get("triesUntil") {
                            None | Some(Value::Null) => None,
                            Some(_) => Some(js_number(r, "triesUntil")?),
                        };
                        Ok(SendingOrder { target: text(r, "target")?, tries_until })
                    })
                    .collect::<Result<Vec<_>, CoreError>>()?;
                let done = match o.get("done") {
                    None | Some(Value::Null) => false,
                    Some(Value::Bool(b)) => *b,
                    _ => return Err(bad("done")),
                };
                let is_same = |a: &str, b: &str| same.iter().any(|(x, y)| x == a && y == b);
                let f = fold(&FoldInput {
                    recipients: &recipients,
                    parked: &parked,
                    reached: &reached,
                    ended: &ended,
                    done,
                    orders: &orders,
                    same_person: &is_same,
                    now: num(o, "now")? as Millis,
                });
                format!(
                    "{{\"state\":{},\"nextChangeAt\":{}}}",
                    f.state.map_or_else(|| "null".to_string(), |s| js_str(s.as_str())),
                    f.next_change_at.map_or_else(|| "null".to_string(), js_num)
                )
            }
            "spacingMs" => {
                only(o, &["q", "unacked"], "spacingMs")?;
                js_num(resend_spacing_ms(js_number(o, "unacked")?) as f64)
            }
            "dueIn" => {
                only(o, &["q", "kind", "room", "receipt", "unacked", "now"], "dueIn")?;
                let ms = self.spacing.due_in_ms(kind(o)?, &text(o, "room")?, opt_text(o, "receipt")?.as_deref(), js_number(o, "unacked")?, num(o, "now")? as Millis);
                js_num(ms as f64)
            }
            // ── the sending ledger (4454p); its reads are actions (see `act`) ──
            "endedTargets" => {
                only(o, &["q", "record"], "endedTargets")?;
                let rec = match o.get("record") {
                    None | Some(Value::Null) => None,
                    Some(_) => Some(Record(record_text(o, "record")?)),
                };
                ids_text(&ended_targets_of(rec.as_ref()))
            }
            "merge" => {
                only(o, &["q", "mine", "theirs"], "merge")?;
                js::stringify(&merge_records(&record_text(o, "mine")?, &record_text(o, "theirs")?))
            }
            // ── the sweep at start (4454ac, `sending-sweep.ts`): which records still count as shown ──
            "shownSendings" => {
                only(o, &["q", "stands"], "shownSendings")?;
                let st = o.get("stands").and_then(Value::as_object).ok_or_else(|| bad("stands"))?;
                only(st, &["mine", "events", "echoes", "orders", "tasks", "lists", "answers", "moments", "areas", "budget", "pending"], "stands")?;
                let pairs_of = |k: &str| -> Result<Vec<(String, String)>, CoreError> { pairs(st, k) };
                let orders = match st.get("orders") {
                    None | Some(Value::Null) => vec![],
                    Some(Value::Array(a)) => a
                        .iter()
                        .map(|x| {
                            let it = obj(x)?;
                            only(it, &["family", "order"], "an order")?;
                            // A payload that is no object names nothing (the web's `q?.kind`).
                            Ok((text(it, "family")?, obj_of(&record_text(it, "order")?).unwrap_or_default()))
                        })
                        .collect::<Result<Vec<_>, CoreError>>()?,
                    _ => return Err(bad("orders")),
                };
                let stands = Stands {
                    mine: texts(st, "mine")?,
                    events: texts(st, "events")?,
                    echoes: pairs_of("echoes")?,
                    orders,
                    tasks: texts(st, "tasks")?,
                    lists: texts(st, "lists")?,
                    answers: texts(st, "answers")?,
                    moments: texts(st, "moments")?,
                    areas: pairs_of("areas")?,
                    budget: texts(st, "budget")?,
                    pending: texts(st, "pending")?,
                };
                let (ids, prefixes) = shown_at_start(&stands);
                format!("{{\"ids\":{},\"prefixes\":{}}}", ids_text(&ids.into_iter().collect::<Vec<_>>()), ids_text(&prefixes))
            }
            // ── the ended-order sweep (4454s, `ended-orders.ts`) ──
            // The orders of the swept families as the queue face read them, each
            // with what the contact's absence holds its deadline to (card 4's answer).
            "endedDue" => {
                only(o, &["q", "orders", "now", "keepMs"], "endedDue")?;
                let list = o.get("orders").and_then(Value::as_array).ok_or_else(|| bad("orders"))?;
                let mut orders = Vec::with_capacity(list.len());
                let mut holds = Vec::with_capacity(list.len());
                for item in list {
                    let it = obj(item)?;
                    only(it, &["order", "hold"], "an ended order")?;
                    let order = obj_of(&record_text(it, "order")?).ok_or_else(|| bad("order"))?;
                    let hold = match it.get("hold") {
                        None | Some(Value::Null) => None,
                        Some(_) => Some(js_number(it, "hold")?),
                    };
                    orders.push(order);
                    holds.push(hold);
                }
                let leaving = ended::due(orders.iter(), num(o, "now")? as Millis, num(o, "keepMs")? as Millis, &|i, _, _| holds[i]);
                let parts: Vec<String> = leaving.iter().map(|(t, r)| format!("[{},{}]", js_str(t), ids_text(r))).collect();
                format!("[{}]", parts.join(","))
            }
            // ── the own Nest's hidden folder of waiting files (4352d, `nest-transit.ts`) ──
            // The file orders as the pot holds them, the folder's entries, and
            // which entries' orders carry a deletion note (the device sync's answer).
            "transitPlan" => {
                only(o, &["q", "me", "orders", "entries", "gone", "now"], "transitPlan")?;
                let me = text(o, "me")?;
                let mut orders = Vec::new();
                for item in o.get("orders").and_then(Value::as_array).ok_or_else(|| bad("orders"))? {
                    let it = obj(item)?;
                    only(it, &["id", "createdBy", "hash"], "a transit order")?;
                    orders.push(transit::TransitOrder { id: text(it, "id")?, created_by: text(it, "createdBy")?, hash: opt_text(it, "hash")? });
                }
                let mut entries = Vec::new();
                for item in o.get("entries").and_then(Value::as_array).ok_or_else(|| bad("entries"))? {
                    let it = obj(item)?;
                    only(it, &["path", "mtime"], "a transit entry")?;
                    entries.push(transit::TransitEntry { path: text(it, "path")?, mtime: num(it, "mtime")? });
                }
                let gone: std::collections::HashSet<String> = texts(o, "gone")?.into_iter().collect();
                let (up, out) = transit::plan(&me, &orders, &entries, &|p| gone.contains(p), num(o, "now")? as Millis);
                format!("{{\"up\":{},\"out\":{}}}", ids_text(&up), ids_text(&out))
            }
            "transitOrphanMs" => {
                only(o, &["q"], "transitOrphanMs")?;
                js_num(transit::TRANSIT_ORPHAN_MS as f64)
            }
            "endedKeepMs" => {
                only(o, &["q", "testWorld"], "endedKeepMs")?;
                let test = matches!(o.get("testWorld"), Some(Value::Bool(true)));
                js_num(ended_order_keep_ms(test) as f64)
            }
            "endedFamilies" => {
                only(o, &["q"], "endedFamilies")?;
                ids_text(&ended::FAMILIES.iter().map(|f| f.to_string()).collect::<Vec<_>>())
            }
            "deliveryNumbers" | "stallGrace" | "giveUpMarks" | "bookNeed" => match super::delivery_rest::query(what.as_str(), o)? {
                Some(t) => t,
                None => return Err(bad("unknown question")),
            },
            "askNames" | "askCandidate" | "askEnough" | "askRoute" | "askPeer" | "askPidMatch" | "askNotSent" | "askClear" => match super::delivery_contact::query(what.as_str(), o)? {
                Some(t) => t,
                None => return Err(bad("unknown question")),
            },
            // ── the ask before a resend (4454w, `delivery-ask.ts`) ──
            // The candidates of every source in their order; whether an id was
            // asked about recently is the platform's ask memory and comes along.
            "askItems" => {
                only(o, &["q", "candidates"], "askItems")?;
                let list = o.get("candidates").and_then(Value::as_array).ok_or_else(|| bad("candidates"))?;
                let mut cands = Vec::with_capacity(list.len());
                let mut recent = std::collections::HashSet::new();
                for c in list {
                    let c = obj(c)?;
                    only(c, &["kind", "id", "recent"], "a candidate")?;
                    // A candidate without a text id is not asked about (the web's `typeof c.id`).
                    let Some(id) = c.get("id").and_then(Value::as_str) else { continue };
                    if matches!(c.get("recent"), Some(Value::Bool(true))) {
                        recent.insert(id.to_string());
                    }
                    cands.push(AskCandidate { kind: c.get("kind").and_then(Value::as_str).map(str::to_string), id: id.to_string() });
                }
                let items = collect_ask_items(&cands, &|id| recent.contains(id));
                let parts: Vec<String> = items.iter().map(|(k, id)| format!("{{\"k\":{},\"id\":{}}}", js_str(k.as_str()), js_str(id))).collect();
                format!("[{}]", parts.join(","))
            }
            "names" => {
                only(o, &["q"], "names")?;
                format!("{{\"throttleMs\":{RESEND_THROTTLE_MS},\"spacingMaxMs\":{RESEND_SPACING_MAX_MS}}}")
            }
            "ipTable" => {
                only(o, &["q"], "ipTable")?;
                let rows: Vec<String> = crate::transport::delivery::inbox_proof::TABLE.iter().map(|(t, k)| format!("[{},\"{}\"]", crate::js::js_str(t), k.as_str())).collect();
                format!("[{}]", rows.join(","))
            }
            "ipAdmit" => {
                use crate::transport::delivery::inbox_proof::{admit, kind_of, Kind};
                only(o, &["q", "type", "kind", "sender", "serverFrame"], "ipAdmit")?;
                let kind = match (o.get("type"), o.get("kind")) {
                    (Some(Value::String(t)), None) => kind_of(t),
                    (Some(_), None) => None, // not a text: no message type
                    (None, Some(Value::String(k))) => Some(Kind::parse(k).ok_or_else(|| bad("kind"))?),
                    (None, Some(Value::Null)) => None,
                    _ => return Err(bad("type or kind")),
                };
                let sender = o.get("sender").and_then(Value::as_str);
                let server_frame = o.get("serverFrame") == Some(&Value::Bool(true));
                let (pass, reason) = admit(kind, sender, server_frame);
                format!("{{\"pass\":{pass},\"reason\":\"{reason}\"}}")
            }
            "rvDue" => {
                only(o, &["q", "filed"], "rvDue")?;
                crate::transport::delivery::receipt_verdict::due(&text(o, "filed")?).to_string()
            }
            "rvId" => {
                only(o, &["q", "token"], "rvId")?;
                let token = o.get("token").and_then(Value::as_u64).ok_or_else(|| bad("token"))?;
                self.stored_yes.id_of(token).map_or("null".to_string(), crate::js::js_str)
            }
            "srState" | "srFits" | "srBytesGone" | "srRows" | "sa" | "sendingId" | "chatSendingIds" | "sweepPick" | "sweepReached" | "ordersNaming" | "recordDevices" | "reparkShape" | "kreisWhatKey" | "kreisNamesKey" | "kreisLineNames" => match super::delivery_sending::query(what.as_str(), o)? {
                Some(t) => t,
                None => return Err(bad("unknown question")),
            },
            "ntNames" | "ntDecode" | "ntBuild" | "ntVerdict" | "ntStart" | "ntTexts" | "ntTextMax" => match super::delivery_tap::query(what.as_str(), o)? {
                Some(t) => t,
                None => return Err(bad("unknown question")),
            },
            "doorKind" | "doorPairs" => match super::delivery_door::query(what.as_str(), o)? {
                Some(t) => t,
                None => return Err(bad("unknown question")),
            },
            "wakeKeys" | "wakePick" | "knockRoom" | "knockKept" | "knockVerdict" | "knockNames" | "wakePeerOf" | "wakeCandidates" | "wakeRouting" | "wakeWay" | "wakeNonceStep" | "wakeBackPeer" | "rwNames" => match super::delivery_wake::query(what.as_str(), o)? {
                Some(t) => t,
                None => return Err(bad("unknown question")),
            },
            other if other.starts_with("ws") => match self.series.query(other, o)? {
                Some(t) => t,
                None => return Err(bad("unknown question")),
            },
            other if other.starts_with("stall") => match super::delivery_stall::query(other, o)? {
                Some(t) => t,
                None => return Err(bad("unknown question")),
            },
            other if other.starts_with("circle") => match super::delivery_circle::query(other, o)? {
                Some(t) => t,
                None => return Err(bad("unknown question")),
            },
            "targetsFor" | "fanOut" | "sameAccount" => match super::delivery_targets::query(what.as_str(), o)? {
                Some(t) => t,
                None => return Err(bad("unknown question")),
            },
            other if other.starts_with("outbound") => match super::delivery_rooms::query(other, o)? {
                Some(t) => t,
                None => return Err(bad("unknown question")),
            },
            other => match super::delivery_rules::query(other, o)? {
                Some(t) => t,
                None => match super::delivery_queue::query(other, o)? {
                    Some(t) => t,
                    None => return Err(bad("unknown question")),
                },
            },
        }))
    }

    /// An action on the send records: `{"op": "noteSend" | "notDue" | "forgetFresh", …}`.
    pub fn act(&mut self, _cx: &Context, a: &Value) -> Result<Value, CoreError> {
        let o = obj(a)?;
        let op = text(o, "op")?;
        Ok(Value::String(match op.as_str() {
            "noteSend" => {
                only(o, &["op", "kind", "room", "receipt", "startedAt", "unacked", "now"], "noteSend")?;
                let (started, unacked, now) = (num(o, "startedAt")? as Millis, js_number(o, "unacked")?, num(o, "now")? as Millis);
                let receipt = opt_text(o, "receipt")?;
                if receipt.as_deref().is_none_or(str::is_empty) {
                    // No receipt, no record — and no listener hears of it.
                    "null".to_string()
                } else {
                    self.spacing.note_send_js(kind(o)?, &text(o, "room")?, receipt.as_deref(), started, unacked);
                    // When the entry may go again — the listeners' `dueInMs`.
                    js_num((started + resend_spacing_ms(unacked) - now).max(0) as f64)
                }
            }
            "notDue" => {
                only(o, &["op", "kind", "room", "receipt", "unacked", "now"], "notDue")?;
                let nd = self.spacing.not_due_js(kind(o)?, &text(o, "room")?, opt_text(o, "receipt")?.as_deref(), js_number(o, "unacked")?, num(o, "now")? as Millis);
                nd.to_string()
            }
            // 4454w: `resendFromQueue` before it sends — held as not due, or its plan.
            "resendOpen" => {
                only(o, &["op", "kind", "room", "receipt", "unacked", "via", "now"], "resendOpen")?;
                let via_queue = match text(o, "via")?.as_str() {
                    "queue" => true,
                    "delta" => false,
                    _ => return Err(bad("via")),
                };
                let unacked = match o.get("unacked") {
                    None | Some(Value::Null) => None,
                    Some(_) => Some(js_number(o, "unacked")?),
                };
                let receipt = opt_text(o, "receipt")?;
                match resend_open(&mut self.spacing, kind(o)?, &text(o, "room")?, receipt.as_deref(), unacked, via_queue, num(o, "now")? as Millis) {
                    None => "{\"notDue\":true}".to_string(),
                    Some(p) => format!(
                        "{{\"notDue\":false,\"spaced\":{},\"expectation\":{},\"attempt\":{},\"noteUnacked\":{}}}",
                        p.spaced,
                        js_str(p.expectation),
                        p.attempt.map_or_else(|| "null".to_string(), num_or_name),
                        num_or_name(p.note_unacked)
                    ),
                }
            }
            "forgetFresh" => {
                only(o, &["op", "room", "now"], "forgetFresh")?;
                self.spacing.forget_fresh(&text(o, "room")?, num(o, "now")? as Millis);
                "null".to_string()
            }
            // ── the sending ledger (4454p): every write answers {ret, changed, schedule, dropped, sync} ──
            // Its reads are actions too: like the web's `readAll`, a read drops a
            // waiting list whose base moved on (and the platform its timer).
            "ledgerAll" => {
                only(o, &["op"], "ledgerAll")?;
                self.ledger.settle(&*_cx.store);
                let all = list_text(self.ledger.view(&*_cx.store).into_iter().map(|(_, r)| r));
                ledger_done(&mut self.ledger, all)
            }
            "ledgerGet" => {
                only(o, &["op", "id"], "ledgerGet")?;
                self.ledger.settle(&*_cx.store);
                let got = self.ledger.get(&*_cx.store, &text(o, "id")?).map_or_else(|| "null".to_string(), |r| js::stringify(&r.0));
                ledger_done(&mut self.ledger, got)
            }
            "ledgerPrefix" => {
                only(o, &["op", "prefix"], "ledgerPrefix")?;
                self.ledger.settle(&*_cx.store);
                let got = list_text(self.ledger.with_prefix(&*_cx.store, &text(o, "prefix")?).into_iter().map(|r| r.0));
                ledger_done(&mut self.ledger, got)
            }
            "ledgerPot" => {
                only(o, &["op"], "ledgerPot")?;
                self.ledger.settle(&*_cx.store);
                let got = list_text(self.ledger.pot_state_of(&*_cx.store));
                ledger_done(&mut self.ledger, got)
            }
            "parked" | "reached" => {
                only(o, &["op", "id", "target", "receipt", "now"], "a ledger note")?;
                let (id, target, receipt, now) = (text(o, "id")?, text(o, "target")?, text(o, "receipt")?, num(o, "now")? as Millis);
                if op == "parked" {
                    self.ledger.note_parked(&*_cx.store, &id, &target, &receipt, now);
                } else {
                    self.ledger.note_reached(&*_cx.store, &id, &target, &receipt, now);
                }
                ledger_done(&mut self.ledger, "null".to_string())
            }
            "ended" => {
                only(o, &["op", "target", "receipt", "now"], "ended")?;
                let ids = self.ledger.note_ended(&*_cx.store, &text(o, "target")?, &text(o, "receipt")?, num(o, "now")? as Millis);
                ledger_done(&mut self.ledger, ids_text(&ids))
            }
            "drop" => {
                only(o, &["op", "ids"], "drop")?;
                let n = self.ledger.drop_records(&*_cx.store, &texts(o, "ids")?);
                ledger_done(&mut self.ledger, n.to_string())
            }
            "adopt" => {
                only(o, &["op", "raw", "identity"], "adopt")?;
                let raw = record_text(o, "raw")?;
                let ok = self.ledger.adopt_identity(&*_cx.store, &raw, &text(o, "identity")?);
                ledger_done(&mut self.ledger, ok.to_string())
            }
            "sweep" => {
                only(o, &["op", "shown", "allReached"], "sweep")?;
                let (shown, all) = (texts(o, "shown")?, texts(o, "allReached")?);
                let (removed, folded) = self.ledger.sweep_with(&*_cx.store, &|id| shown.iter().any(|x| x == id), &|r| all.iter().any(|x| x == r.id()));
                ledger_done(&mut self.ledger, format!("{{\"removed\":{removed},\"folded\":{folded}}}"))
            }
            "upsert" => {
                only(o, &["op", "item"], "upsert")?;
                let ok = self.ledger.upsert(&*_cx.store, &record_text(o, "item")?);
                ledger_done(&mut self.ledger, ok.to_string())
            }
            "remove" => {
                only(o, &["op", "id"], "remove")?;
                let ok = self.ledger.remove(&*_cx.store, &text(o, "id")?);
                ledger_done(&mut self.ledger, ok.to_string())
            }
            "flush" => {
                only(o, &["op"], "flush")?;
                self.ledger.flush(&*_cx.store);
                ledger_done(&mut self.ledger, "null".to_string())
            }
            other if other.starts_with('c') && other.as_bytes().get(1).is_some_and(u8::is_ascii_uppercase) => {
                match super::delivery_contact::act(&mut self.contact, &mut self.spacing, &*_cx.store, other, o)? {
                    Some(t) => t,
                    None => return Err(bad("unknown action")),
                }
            }
            "rvIssue" => {
                only(o, &["op", "room", "id"], "rvIssue")?;
                self.stored_yes.issue(&text(o, "room")?, &text(o, "id")?).to_string()
            }
            "rvRedeem" => {
                use crate::transport::delivery::receipt_verdict::Redeem;
                only(o, &["op", "token", "expect"], "rvRedeem")?;
                let token = match o.get("token") {
                    None | Some(Value::Null) => None,
                    Some(v) => Some(v.as_u64().ok_or_else(|| bad("token"))?),
                };
                let expect = match o.get("expect") {
                    None | Some(Value::Null) => None,
                    Some(Value::String(s)) => Some(s.clone()),
                    _ => return Err(bad("expect")),
                };
                match self.stored_yes.redeem(token, expect.as_deref()) {
                    Redeem::Unvouched => r#"{"is":"unvouched"}"#.to_string(),
                    Redeem::Reused => r#"{"is":"reused"}"#.to_string(),
                    Redeem::Misbound => r#"{"is":"misbound"}"#.to_string(),
                    Redeem::Room(r) => format!("{{\"is\":\"room\",\"room\":{}}}", crate::js::js_str(&r)),
                }
            }
            "rvForget" => {
                only(o, &["op", "token"], "rvForget")?;
                self.stored_yes.forget(o.get("token").and_then(Value::as_u64).ok_or_else(|| bad("token"))?);
                "null".to_string()
            }
            "ntNote" | "ntNotHere" | "ntClaim" | "ntDrop" | "ntCircle" => match super::delivery_tap::act(&mut self.taps, op.as_str(), o)? {
                Some(t) => t,
                None => return Err(bad("unknown action")),
            },
            "rwNew" | "rwConsider" | "rwTick" | "rwLive" | "rwKnocked" | "rwSweepRooms" | "rwSweepDone" | "rwDrop" => match super::delivery_wake::resend_act(&mut self.resend, op.as_str(), o)? {
                Some(t) => t,
                None => return Err(bad("unknown action")),
            },
            "wbRequest" | "wbSend" | "wbResult" | "wbDrain" | "wbArm" | "wbPace" | "wbReset" | "wbNonce" | "wbNonceDone" => match super::delivery_wake::act(&mut self.wake, op.as_str(), o)? {
                Some(t) => t,
                None => return Err(bad("unknown action")),
            },
            other if other.starts_with("ws") => match self.series.act(other, o)? {
                Some(t) => t,
                None => return Err(bad("unknown action")),
            },
            other if other.starts_with("room") => match super::delivery_rooms::act(&mut self.rooms, other, o)? {
                Some(t) => t,
                None => return Err(bad("unknown action")),
            },
            other if other.starts_with("door") || other == "holdNext" => match super::delivery_door::act(&mut self.doors, &mut self.spacing, other, o)? {
                Some(t) => t,
                None => return Err(bad("unknown action")),
            },
            other => match super::delivery_queue::act(&mut self.queue, &mut self.rosters, &self.contact, _cx, other, o)? {
                Some(t) => t,
                None => return Err(bad("unknown action")),
            },
        }))
    }
}
