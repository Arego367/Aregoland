//! This member's own signed device list in its houses, for the native apps
//! (4478di; card 6 6.119, 6.133, 6.73 „A member's new device gets in without
//! the founder"). On the web `space-member-devices.ts` and
//! `space-member-devices-sync.ts` carry this; the rules are
//! `cards/house/member_devices.rs`, here they meet what this device holds.
//!
//! * [`AppCore::house_own_devices`] — after the account's device list changed,
//!   and when a house opens: a house in which THIS device is the member gets a
//!   fresh proof when the set changed or the old one no longer holds.
//! * [`AppCore::house_own_device_learned`] — an own device's Olm bundle came:
//!   nothing could be sealed to it before, so it gets its houses now.
//! * [`AppCore::house_tell_own_devices`] — the house's own node gets the list
//!   on the house's line, at every opening (5530jo).
//!
//! What leaves: the list with each device's public key and certificate, inside
//! the sealed house state to the members, and to the house's node. What stays:
//! every private key, and the device list of an account in no house.

use std::sync::Arc;

use serde_json::{json, Value};

use crate::ffi::{AppCore, CoreFault};
use crate::ffi_house::{items, Host};
use crate::ffi_house_line::{host, part, state_for, text, truthy, HouseSide};
use crate::ffi_house_node::HouseNodeLines;
use crate::jsv::jv::Jv;
use crate::viewmodel::Card;

impl Host<'_> {
    /// `getAccountKeyLineage()` as JSON text, the statements as they were signed.
    fn own_lineage(&self) -> Result<Value, CoreFault> {
        let rec = self.ask(Card::Account, "accountKey", json!({ "q": "record" }))?;
        let chain = rec.as_str().and_then(Jv::parse).and_then(|r| r.get("lineage").cloned());
        Ok(json!(chain.filter(|c| matches!(c, Jv::Arr(_))).map_or_else(|| "[]".into(), |c| c.text())))
    }

    /// `buildOwnMemberDevices(spaceId)`; `cluster`: the server's list of my
    /// devices, `None` while it has not named this one — no answer is not „alone".
    fn own_proof(&mut self, id: &Value, me: &Value, cluster: Option<&[String]>) -> Result<Jv, CoreFault> {
        let unknown = Jv::parse(r#"{"status":"unknown"}"#).unwrap_or(Jv::Null);
        let Some(cluster) = cluster else { return Ok(unknown) };
        let snapshot = json!({ "self": "listed", "devices": cluster.iter().map(|d| json!({ "deviceId": d })).collect::<Vec<_>>() });
        let others = self.roles("ownClusterIds", &[("snapshot", text(&snapshot)), ("memberId", text(me))])?;
        let who = self.side("identity", json!([]))?;
        let account = self.own("signer", &[])?.as_str().and_then(|s| serde_json::from_str::<Value>(s).ok()).map_or(Value::Null, |s| s["accountKeyJwk"].clone());
        if !others.is_array() || !truthy(&account) || who["deviceId"] != *me {
            return Ok(unknown);
        }
        let cert = self.own("cert", &[])?;
        if !truthy(&cert) {
            return Ok(unknown);
        }
        let mut entries = Vec::new();
        for d in items(&self.ask(Card::Account, "roster", json!({ "q": "list" }))?) {
            let mut e = Jv::obj();
            for k in ["publicKeyJwk", "accountKeyCert"] {
                if let Some(v) = d.get(k) {
                    e.set(k, v.clone());
                }
            }
            entries.push(Jv::Arr(vec![d.get("deviceId").cloned().unwrap_or(Jv::Null), Jv::Obj(e)]));
        }
        let made = self.crossed("ownMemberDevices", &[
            ("spaceId", id.clone()), ("memberId", text(me)), ("identityPublicKeyJwk", text(&who["publicKeyJwk"])), ("accountKeyJwk", text(&account)),
            ("accountKeyCert", text(&cert)), ("clusterIds", text(&others)), ("entries", json!(Jv::Arr(entries).text())), ("lineage", self.own_lineage()?),
        ])?;
        Ok(made.unwrap_or(unknown))
    }

    /// `reconcileForSpaceNow(spaceId)`: whether the house has to go out.
    fn renew_devices(&mut self, space: &str, me: &Value, cluster: Option<&[String]>) -> Result<bool, CoreFault> {
        let id = text(&json!(space));
        let dead = self.dead(&id)?;
        if self.roles("reconcileStart", &[("spaceId", id.clone()), ("me", text(me)), ("dead", text(&json!(dead)))])? != json!(true) {
            return Ok(false);
        }
        let result = self.own_proof(&id, me, cluster)?;
        let lineage = self.own_lineage()?;
        let out = self.roles_act("reconcileFinish", &[("spaceId", id), ("me", text(me)), ("result", part(Some(&result))), ("lineage", lineage)])?;
        Ok(out["push"] == json!(true))
    }

    /// `pushSpaceToAllMemberDevices`: my own id is among them, its sending reaches my further devices.
    fn to_members(&self, space: &str) -> Result<Vec<Value>, CoreFault> {
        let house = self.house(&json!(space))?;
        let Some(Jv::Arr(rows)) = house.as_ref().and_then(|h| h.get("members")) else { return Ok(Vec::new()) };
        Ok(rows.iter().filter_map(|m| m.get("deviceId").filter(|d| d.truthy())).map(|d| state_for(&d.to_value(), space)).collect())
    }

    /// `tellNodeOwnDevices(spaceId)`: the stored proof to the house's node; false when no line is open or none is stored.
    fn tell_node(&mut self, space: &str, lines: &HouseNodeLines) -> Result<bool, CoreFault> {
        let me = Jv::from_value(&self.me()?);
        if !me.truthy() || self.dead(&text(&json!(space)))? {
            return Ok(false);
        }
        let house = self.house(&json!(space))?;
        let Some(Jv::Arr(rows)) = house.as_ref().and_then(|h| h.get("members")) else { return Ok(false) };
        let proof = rows.iter().find(|m| m.get("deviceId") == Some(&me)).and_then(|m| m.get("memberDevices")).filter(|p| p.truthy());
        let Some(proof) = proof else { return Ok(false) };
        let mut frame = Jv::obj();
        frame.set("type", Jv::s("member_devices"));
        frame.set("proof", proof.clone());
        Ok(lines.send(space, None, Jv::Obj(frame).text()))
    }
}

#[uniffi::export]
impl AppCore {
    /// My device list in my houses, or in `space_id` alone. `cluster`: the ids
    /// the server lists as my account's devices, this one among them; `None`
    /// before it has. A changed list goes to the house's node in `lines` first
    /// — before the new device gets the house and knocks. The answer is a list
    /// of `{house, send}`: the sendings of each house that changed.
    pub fn house_own_devices(&self, space_id: Option<String>, cluster: Option<Vec<String>>, lines: Option<Arc<HouseNodeLines>>, side: Box<dyn HouseSide>) -> Result<String, CoreFault> {
        let mut h = host(self, None, side.as_ref());
        let me = h.me()?;
        let mut out = Vec::new();
        if !truthy(&me) {
            return Ok("[]".into());
        }
        let houses = match space_id {
            Some(id) => json!([id]),
            None => h.roles("proofSpaceIds", &[])?,
        };
        for space in houses.as_array().into_iter().flatten().filter_map(Value::as_str) {
            if !h.renew_devices(space, &me, cluster.as_deref())? {
                continue;
            }
            if let Some(lines) = &lines {
                h.tell_node(space, lines)?;
            }
            out.push(json!({ "house": space, "send": h.to_members(space)? }));
        }
        if !out.is_empty() {
            self.changed(Card::House);
        }
        Ok(Value::Array(out).to_string())
    }

    /// The houses an own device gets now that it can be sealed to: those whose
    /// stored list names it, as [`AppCore::house_own_devices`] answers.
    pub fn house_own_device_learned(&self, device_id: String, side: Box<dyn HouseSide>) -> Result<String, CoreFault> {
        let mut h = host(self, None, side.as_ref());
        let targets = h.roles("pushTargets", &[("deviceId", text(&json!(device_id)))])?;
        let one = |t: &Value| {
            let space = t[1]["id"].as_str()?;
            Some(json!({ "house": space, "send": [state_for(&t[0], space)] }))
        };
        Ok(Value::Array(targets.as_array().into_iter().flatten().filter_map(one).collect()).to_string())
    }

    /// My stored device list to the house's node, on its open line; whether it left.
    pub fn house_tell_own_devices(&self, space_id: String, lines: Arc<HouseNodeLines>, side: Box<dyn HouseSide>) -> Result<bool, CoreFault> {
        host(self, None, side.as_ref()).tell_node(&space_id, &lines)
    }
}
