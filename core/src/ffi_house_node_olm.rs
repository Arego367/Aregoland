//! One message between this device and its house's node, sealed in the 1:1
//! session, for the native apps (card 6 6.73, 6.23 „Native"). The web's
//! `sendToNodeOverOlm` (`node-sender-keys.ts`) and `applyIncomingNodeOlm`
//! (`node-member-line.ts`); no rule is decided here.
//!
//! * [`AppCore::house_node_send`] — one message to every node that reads the
//!   house now, by the server and on the house's own line.
//! * [`AppCore::house_node_opened`] — a `node_olm_from` frame, opened: only for a
//!   house this device holds whose current grant names the node, a first
//!   message only from the key the node's bundle carries — the bundle checked
//!   against the grant, never on the server's word. What the message does is
//!   its kind's business, not this module's.

use std::sync::Arc;

use serde_json::{json, Value};

use crate::crypto::{b64, b64_decode};
use crate::ffi::{AppCore, CoreFault};
use crate::ffi_house::{items, object, Host};
use crate::ffi_house_line::{host, part, text, Carried, HouseSide, Way};
use crate::ffi_house_node::{grant_house, HouseNodeLines};
use crate::ffi_peer::PeerOlm;
use crate::ffi_session::ServerSession;
use crate::jsv::jv::Jv;

impl Host<'_> {
    /// The node's Olm keys out of its bundle in the server's list, checked against the house's grant.
    fn node_keys(&mut self, space: &str, house: &Jv, node: &str, session: &ServerSession) -> Result<Option<(String, String)>, CoreFault> {
        let id = Jv::s(node);
        for fresh in [false, true] {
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
        let (answer, copied) = way.carried("space-node-olm", &Value::Array(fields).to_string());
        let status = answer.as_ref().map(|a| f64::from(a.0));
        let server = match &answer {
            Some((s, body)) if (200..300).contains(s) => self.roles("nodeOlmDelivered", &[("data", json!(body))])? == json!(true),
            _ => false,
        };
        Ok(crate::cards::app::sender_key_dist::share_result(true, status, copied, server) == "delivered")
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

    /// `applyIncomingNodeOlm` up to the opened message.
    fn node_opened(&mut self, frame: &str, session: &ServerSession) -> Result<Value, CoreFault> {
        let why = |w: &str| Ok(json!({ "how": w }));
        let head = self.roles("nodeFrameHead", &[("frame", json!(frame))])?;
        let (Some(space), Some(node), Some(body)) = (head["spaceId"].as_str(), head["nodeId"].as_str(), head["body"].as_str()) else { return why("not_opened") };
        let Some(mut house) = self.house(&json!(space))? else { return why("no_house") };
        if !self.readers(&house)?.iter().any(|n| n == node) {
            // 3510gg: a grant this device does not hold yet stands in the server's list as the founder signed it.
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

    /// A `node_olm_from` frame of the server or of the house's line, opened:
    /// `{how: "opened", house, node, kind, message}`, or `{how}` with why not.
    /// It may ask the server's node list. Blocking.
    pub fn house_node_opened(&self, frame: String, session: Arc<ServerSession>, olm: Option<Arc<PeerOlm>>, side: Box<dyn HouseSide>) -> Result<String, CoreFault> {
        Ok(host(self, olm.as_deref(), side.as_ref()).node_opened(&frame, session.as_ref())?.to_string())
    }
}
