//! Who a delivery goes to, card 0's part `delivery` (4454ag, start module;
//! card 0 0.134.8): the fan-out of `transport::delivery::rule::targets_for`
//! handed to the web's `deliveryTargetsFor` (`delivery-pipeline.ts`) and
//! `delivery-targets.ts`:
//!
//! * `targetsFor` — the targets of a row for its anchors (anchor-fanout:
//!   each anchor's call targets; person-devices: each anchor with its
//!   person's proven devices; anchor-only: the anchors; server-relay: none);
//! * `fanOut` — every device of every anchor's person, the anchor first, each
//!   once, one device left out on request;
//! * `sameAccount` — two devices are one person when their person ids agree.
//!
//! **Rules of another card come with the question** (0.134.3): which devices
//! a person has, which is the main one and which call targets an anchor has
//! are card 4's answers — the `book`, per id.

use std::collections::BTreeMap;

use serde_json::Value;

use crate::doors::DeliveryKind;
use crate::js::js_str;
use crate::transport::delivery::rule::{targets_for, DeliveryIndex, DeliveryRequest};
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

fn texts(o: &O, k: &str) -> Result<Vec<String>, CoreError> {
    o.get(k).and_then(Value::as_array).ok_or_else(|| bad(k))?.iter().map(|v| v.as_str().map(str::to_string).ok_or_else(|| bad(k))).collect()
}

#[derive(Default)]
struct Entry {
    /// `resolveCallTargets(me, id)`: `(device, isMain, isKnown)` in its order.
    calls: Vec<(String, bool, bool)>,
    /// The person index's devices of this id, with their main flag.
    devices: Vec<(String, bool)>,
    main: bool,
}

/// Card 4's answers per id.
struct Book(BTreeMap<String, Entry>);

impl Book {
    fn read(o: &O) -> Result<Book, CoreError> {
        let mut out = BTreeMap::new();
        let Some(b) = o.get("book") else { return Ok(Book(out)) };
        let b = b.as_object().ok_or_else(|| bad("book"))?;
        for (id, e) in b {
            let e = e.as_object().ok_or_else(|| bad("book entry"))?;
            only(e, &["calls", "devices", "main"], "a book entry")?;
            let flag = |v: &Value, k: &str| v.get(k).and_then(Value::as_bool).unwrap_or(false);
            let calls = match e.get("calls") {
                None => vec![],
                Some(Value::Array(a)) => a
                    .iter()
                    .map(|c| Ok((c.get("deviceId").and_then(Value::as_str).ok_or_else(|| bad("calls"))?.to_string(), flag(c, "isMain"), flag(c, "isKnown"))))
                    .collect::<Result<_, CoreError>>()?,
                _ => return Err(bad("calls")),
            };
            let devices = match e.get("devices") {
                None => vec![],
                Some(Value::Array(a)) => a
                    .iter()
                    .map(|c| Ok((c.get("deviceId").and_then(Value::as_str).ok_or_else(|| bad("devices"))?.to_string(), flag(c, "isMain"))))
                    .collect::<Result<_, CoreError>>()?,
                _ => return Err(bad("devices")),
            };
            let main = matches!(e.get("main"), Some(Value::Bool(true)));
            out.insert(id.clone(), Entry { calls, devices, main });
        }
        Ok(Book(out))
    }
}

impl DeliveryIndex for Book {
    /// `buildDeliveryIndex().devicesOf`: the id itself first, then its person's proven devices, each once.
    fn devices_of(&self, device_id: &str) -> Vec<String> {
        if device_id.is_empty() {
            return vec![];
        }
        let mut out = vec![device_id.to_string()];
        if let Some(e) = self.0.get(device_id) {
            for (d, _) in &e.devices {
                if !d.is_empty() && !out.contains(d) {
                    out.push(d.clone());
                }
            }
        }
        out
    }
    fn same_account(&self, a: &str, b: &str) -> bool {
        !a.is_empty() && a == b
    }
    fn is_main(&self, device_id: &str) -> bool {
        !device_id.is_empty()
            && (self.0.get(device_id).is_some_and(|e| e.main) || self.0.values().any(|e| e.devices.iter().any(|(d, m)| d == device_id && *m)))
    }
    fn call_targets(&self, _from: &str, anchor: &str) -> Vec<(String, bool, bool)> {
        self.0.get(anchor).map(|e| e.calls.clone()).unwrap_or_default()
    }
}

fn ids_text(ids: &[String]) -> String {
    format!("[{}]", ids.iter().map(|i| js_str(i)).collect::<Vec<_>>().join(","))
}

/// A question of the fan-out, or `None`.
pub fn query(what: &str, o: &O) -> Result<Option<String>, CoreError> {
    Ok(Some(match what {
        "targetsFor" => {
            only(o, &["q", "kind", "from", "anchors", "book"], "targetsFor")?;
            let kind = o.get("kind").and_then(Value::as_str).and_then(DeliveryKind::from_wire).ok_or_else(|| bad("kind not in DELIVERY_RULES"))?;
            let req = DeliveryRequest { from_device_id: text(o, "from")?, anchors: texts(o, "anchors")? };
            let targets = targets_for(kind, &req, &Book::read(o)?);
            let parts: Vec<String> = targets
                .iter()
                .map(|t| format!("{{\"deviceId\":{},\"roomId\":{},\"isMain\":{},\"isAnchor\":{}}}", js_str(&t.device_id), js_str(&t.room_id), t.is_main, t.is_anchor))
                .collect();
            format!("[{}]", parts.join(","))
        }
        "fanOut" => {
            only(o, &["q", "anchors", "exclude", "book"], "fanOut")?;
            let book = Book::read(o)?;
            let mut out: Vec<String> = Vec::new();
            for a in texts(o, "anchors")? {
                for d in book.devices_of(&a) {
                    if !out.contains(&d) {
                        out.push(d);
                    }
                }
            }
            if let Some(Value::String(x)) = o.get("exclude") {
                out.retain(|d| d != x);
            }
            ids_text(&out)
        }
        // Card 4 names each device's person (an unknown device is its own).
        "sameAccount" => {
            only(o, &["q", "a", "b", "personA", "personB"], "sameAccount")?;
            let (a, b) = (text(o, "a")?, text(o, "b")?);
            let same = if a.is_empty() || b.is_empty() {
                false
            } else if a == b {
                true
            } else {
                text(o, "personA")? == text(o, "personB")?
            };
            same.to_string()
        }
        _ => return Ok(None),
    }))
}
