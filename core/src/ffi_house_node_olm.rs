//! One message between this device and its house's node, sealed in the 1:1
//! session, for the native apps (card 6 6.73, 6.23 „Native"). The web's
//! `sendToNodeOverOlm` (`node-sender-keys.ts`) and `applyIncomingNodeOlm`
//! (`node-member-line.ts`); no rule is decided here.
//!
//! * [`AppCore::house_node_send`] — one message to every node that reads the
//!   house now, on the house's own line.
//! * [`AppCore::house_state_to_nodes`] — the whole house to them, from the
//!   device that acts for its founder.
//! * [`AppCore::house_node_opened`] — a `node_olm_from` frame, opened: only for a
//!   house this device holds whose current grant names the node, a first
//!   message only from the key the node's bundle carries — the bundle checked
//!   against the grant, never on the server's word. What the message does is
//!   its kind's business, not this module's.

use std::sync::Arc;

use serde_json::{json, Value};

use crate::crypto::{b64, b64_decode};
use crate::ffi::{AppCore, CoreFault};
use crate::ffi_house::{items, object, untext, Host};
use crate::ffi_house_line::{host, part, text, Carried, HouseSide, Way};
use crate::ffi_house_node::{grant_house, has_list as listed, HouseNodeLines};
use crate::ffi_peer::PeerOlm;
use crate::ffi_session::ServerSession;
use crate::jsv::jv::Jv;
use crate::viewmodel::Card;

/// A question for the server's node list waits this long for the sign-in there.
const TOKEN_WAIT_MS: u64 = 10_000;
/// `nodeStateTiming`: a house state a node did not take goes again after this, doubling …
const OWED_FIRST_MS: u32 = 30_000;
/// … up to this.
const OWED_LAST_MS: u32 = 10 * 60_000;

impl Host<'_> {
    /// The node's Olm keys out of its bundle in the server's list, checked against the house's grant.
    fn node_keys(&mut self, space: &str, house: &Jv, node: &str, session: &ServerSession) -> Result<Option<(String, String)>, CoreFault> {
        let id = Jv::s(node);
        for fresh in [false, true] {
            // The house's line may stand before our server's does; only the list needs that one.
            if fresh || !listed(space) {
                session.wait_token(TOKEN_WAIT_MS);
            }
            let Some(list) = self.node_list(space, fresh, session)? else { continue };
            let bundle = items(&json!(list)).into_iter().find(|n| n.get("id") == Some(&id)).and_then(|n| n.get("olm_bundle").filter(|b| b.truthy()).cloned());
            let Some(bundle) = bundle else { continue };
            let keys = self.roles("verifyNodeOlmBundle", &[("space", part(Some(&grant_house(house)))), ("bundle", part(Some(&bundle)))])?;
            if let (Some(i), Some(f)) = (keys["identityKey"].as_str(), keys["fallbackKey"].as_str()) {
                return Ok(Some((i.into(), f.into())));
            }
        }
        Ok(None)
    }

    /// `sendToNodeOverOlm` to one reader of the house.
    pub(crate) fn node_send(&mut self, space: &str, house: &Jv, node: &str, me: &str, message: &str, way: &Carried<'_>) -> Result<bool, CoreFault> {
        let Some(olm) = self.olm else { return Ok(false) };
        // Before anything is sealed: does the line lead to this node?
        if !way.lines.is_some_and(|l| l.leads_to(space, node)) {
            return Ok(false);
        }
        let who = self.side("identity", json!([]))?;
        if !who["publicKeyJwk"].is_object() {
            return Ok(false);
        }
        let Some(keys) = self.node_keys(space, house, node, way.session)? else { return Ok(false) };
        let now = self.now() as f64;
        let Ok((kind, body)) = olm.with(|b| b.encrypt_to(node, Some(keys), message.as_bytes(), now)) else { return Ok(false) };
        let args = json!({
            "spaceId": space, "nodeId": node, "myDeviceId": me, "sealed": { "type": kind, "body": b64(&body) },
            // The node opens a first message only from the key this bundle carries.
            "senderBundle": self.side("bundle", json!([]))?, "proof": {}, "senderPublicKeyJwk": who["publicKeyJwk"],
        });
        let post = self.roles("nodeOlmPostBody", &[("args", text(&args))])?;
        let Some(Jv::Obj(fields)) = post.as_str().and_then(Jv::parse) else { return Ok(false) };
        let fields: Vec<Value> = fields.iter().map(|(k, v)| json!([k, v.to_value()])).collect();
        Ok(way.call("space-node-olm", &Value::Array(fields).to_string()).is_some_and(|a| a.0 == 200))
    }

    /// The nodes of `space` that took `message`, and how many read the house.
    pub(crate) fn nodes_send(&mut self, space: &str, me: &str, message: &str, way: &Carried<'_>) -> Result<(usize, usize), CoreFault> {
        let Some(house) = self.house(&json!(space))? else { return Ok((0, 0)) };
        let readers = self.readers(&house)?;
        let mut took = 0;
        for node in &readers {
            took += usize::from(self.node_send(space, &house, node, me, message, way)?);
        }
        Ok((took, readers.len()))
    }

    /// `actsForFounder`: does this device do the founder's duties for `house` now? `present`: my other devices in reach.
    fn acts_for_founder(&self, house: &Jv, me: &str, present: &[String]) -> Result<bool, CoreFault> {
        if me.is_empty() || !self.founder_device(house, &json!(me))? {
            return Ok(false);
        }
        let order = self.ask(Card::Account, "identity", json!({ "q": "orderCached" }))?;
        let acting = self.ask(Card::Account, "founder", json!({ "q": "acting", "order": order.to_string(), "me": json!(me).to_string(), "present": json!(present).to_string() }))?;
        Ok(match untext(acting) {
            // No list yet, or a single device: the main device acts.
            Value::Null => untext(self.tell(Card::Account, "identity", json!({ "op": "load" }))?)["isMainDevice"] != json!(false),
            acting => acting == json!(me),
        })
    }

    /// `sendHouseState(spaceId)`: how many nodes took the whole house, and how many did not.
    fn state_to_nodes(&mut self, space: &str, me: &str, present: &[String], way: &Carried<'_>) -> Result<(usize, usize), CoreFault> {
        let Some(house) = self.house(&json!(space))? else { return Ok((0, 0)) };
        let nodes = self.readers(&house)?.len();
        if nodes == 0 || self.dead(&text(&json!(space)))? || !self.acts_for_founder(&house, me, present)? {
            return Ok((0, 0));
        }
        if !way.ready(space) {
            return Ok((0, nodes));
        }
        // The state as the founder's own device gets it; the rule adds every channel and room (3510db).
        let Some(founder) = house.get("founderId").filter(|f| f.truthy()).map(Jv::to_value) else { return Ok((0, 0)) };
        let Some(base) = self.state(space, founder.as_str().unwrap_or_default())? else { return Ok((0, 0)) };
        let mut of = Jv::obj();
        for k in ["id", "channels", "rooms"] {
            if let Some(v) = house.get(k) {
                of.set(k, v.clone());
            }
        }
        let Some(message) = self.crossed("nodeHouseStateMessage", &[("space", json!(Jv::Obj(of).text())), ("base", json!(base))])? else { return Ok((0, 0)) };
        let (took, all) = self.nodes_send(space, me, &message.text(), way)?;
        Ok((took, all - took))
    }

    /// `applyIncomingNodeOlm` up to the opened message.
    fn node_opened(&mut self, frame: &str, session: &ServerSession) -> Result<Value, CoreFault> {
        let why = |w: &str| Ok(json!({ "how": w }));
        let head = self.roles("nodeFrameHead", &[("frame", json!(frame))])?;
        let (Some(space), Some(node), Some(body)) = (head["spaceId"].as_str(), head["nodeId"].as_str(), head["body"].as_str()) else { return why("not_opened") };
        let Some(mut house) = self.house(&json!(space))? else { return why("no_house") };
        if !self.readers(&house)?.iter().any(|n| n == node) {
            // 3510gg: a grant this device does not hold yet stands in the server's list as the founder signed it.
            session.wait_token(TOKEN_WAIT_MS);
            self.adopt(space, true, session)?;
            house = match self.house(&json!(space))? {
                Some(h) => h,
                None => return why("no_house"),
            };
            if !self.readers(&house)?.iter().any(|n| n == node) {
                return why("not_house_node");
            }
        }
        let Some((trusted, _)) = self.node_keys(space, &house, node, session)? else { return why("no_bundle") };
        let (Some(olm), Some(sealed)) = (self.olm, b64_decode(body).ok()) else { return why("not_opened") };
        let (kind, now) = (head["type"].as_f64().unwrap_or(-1.0) as u32, self.now() as f64);
        let Ok(opened) = olm.with(|b| b.decrypt_from(node, Some(trusted), kind, &sealed, now)) else { return why("not_opened") };
        let Ok(plain) = String::from_utf8(opened.plaintext) else { return why("not_opened") };
        let inner = Jv::parse(&plain).unwrap_or(Jv::Null);
        // Only the two members the rule reads cross.
        let mut named = Jv::obj();
        for k in ["kind", "spaceId"] {
            if let Some(v) = inner.get(k) {
                named.set(k, v.clone());
            }
        }
        if self.roles("nodeMessageNamesHouse", &[("inner", json!(Jv::Obj(named).text())), ("spaceId", text(&json!(space)))])? != json!(true) {
            return why("wrong_house");
        }
        let kind = inner.get("kind").map(Jv::to_value);
        Ok(json!({ "how": "opened", "house": space, "node": node, "kind": kind, "message": plain }))
    }
}

#[uniffi::export]
impl AppCore {
    /// One message (JSON text with its `kind` and `spaceId`) to every node that
    /// reads the house now: `{took, nodes}` — how many of them it was handed to.
    /// Blocking: off the main thread.
    #[allow(clippy::too_many_arguments)]
    pub fn house_node_send(&self, space_id: String, message: String, me: String, session: Arc<ServerSession>, lines: Option<Arc<HouseNodeLines>>, olm: Option<Arc<PeerOlm>>, side: Box<dyn HouseSide>) -> Result<String, CoreFault> {
        object(&message, "the message")?;
        let way = Carried { session: session.as_ref(), lines: lines.as_deref() };
        let (took, nodes) = host(self, olm.as_deref(), side.as_ref()).nodes_send(&space_id, &me, &message, &way)?;
        Ok(json!({ "took": took, "nodes": nodes }).to_string())
    }

    /// The whole house to its nodes, when this device acts for its founder
    /// (`node-house-state.ts`): `{took, missed, next}`. A node keeps the house
    /// running without a founder's device, so it gets every change; `next` are
    /// the milliseconds after which a missed one goes again, null when nothing
    /// is owed. `waited`: the `next` of the try before, null for a first one.
    /// `present`: my other devices in reach now. Blocking.
    #[allow(clippy::too_many_arguments)]
    pub fn house_state_to_nodes(&self, space_id: String, me: String, present: Vec<String>, waited: Option<f64>, session: Arc<ServerSession>, lines: Option<Arc<HouseNodeLines>>, olm: Option<Arc<PeerOlm>>, side: Box<dyn HouseSide>) -> Result<String, CoreFault> {
        let way = Carried { session: session.as_ref(), lines: lines.as_deref() };
        let mut h = host(self, olm.as_deref(), side.as_ref());
        let (took, missed) = h.state_to_nodes(&space_id, &me, &present, &way)?;
        let next = match missed {
            0 => Value::Null,
            _ => {
                let mut args = vec![("timing", text(&json!({ "retryMs": OWED_FIRST_MS, "retryMaxMs": OWED_LAST_MS })))];
                if let Some(ms) = waited {
                    args.push(("prevWaitMs", json!(ms.to_string())));
                }
                h.roles("nextOwedWait", &args)?
            }
        };
        Ok(json!({ "took": took, "missed": missed, "next": next }).to_string())
    }

    /// A `node_olm_from` frame of the house's line, opened:
    /// `{how: "opened", house, node, kind, message}`, or `{how}` with why not.
    /// It may ask the server's node list. Blocking.
    pub fn house_node_opened(&self, frame: String, session: Arc<ServerSession>, olm: Option<Arc<PeerOlm>>, side: Box<dyn HouseSide>) -> Result<String, CoreFault> {
        Ok(host(self, olm.as_deref(), side.as_ref()).node_opened(&frame, session.as_ref())?.to_string())
    }
}
