//! Joining a house by invitation, for the native apps (4478as; card 6 6.14,
//! 6.7, 6.23 „Native"). On the web `house-actions.ts` (the code looked up, the
//! request sent), `SpacesScreen.tsx` (`joinFromCode`, `submitPendingJoin`) and
//! `use-inbox-listener.ts` (`applyServerJoinResponse`) carry this order; here
//! it stands once for every native app. No rule is decided here: what a
//! request seals, what a refusal is called, which grant holds are card 6's
//! (`server` `joins`, `invite_actions`, `pending`; `roles`
//! `nodeGrantsForJoinAnswer`), by the web's names.
//!
//! * [`AppCore::house_invite`] — what a code opens, or why it opens nothing.
//! * [`AppCore::house_join`] — the request. The mark „I asked" lies here
//!   before it leaves (3510gg) and goes back when it did not. Where the guardian
//!   stands before the house (1129a: under 12; 2945ak: above the own level at
//!   every age) his devices are asked instead, with my name sealed for the
//!   founder.
//! * [`AppCore::house_join_agreed`] — the guardian's signed yes: checked, then
//!   my wish becomes the request the server already holds.
//! * [`AppCore::house_join_answers`] — the answers waiting at the server for
//!   this device, applied and acknowledged. Only what the server hands out on
//!   the own signed question counts (1297): a frame of the line says that one
//!   waits, never what it says.
//!
//! A house its node let me in to also wants my name over the node's own Olm
//! line (`sendJoinNameToNode`); that line comes with the native house chat.

use std::sync::Arc;

use serde_json::{json, Map, Value};

use crate::ffi::{seal_for_recipient, AppCore, CoreFault};
use crate::ffi_house::{bad, object, untext, Host};
use crate::ffi_house_line::{answered, host, note, text, truthy, HouseSide};
use crate::ffi_peer::PeerOlm;
use crate::ffi_session::ServerSession;
use crate::jsv::jv::Jv;
use crate::viewmodel::Card;

/// How long a lookup waits for this run's session token (2957dk).
const TOKEN_WAIT_MS: u64 = 15_000;
/// Rounds one call may ask before it counts as stuck.
const MAX_ROUNDS: usize = 64;

/// The three things a house may ask of who joins; anything else is unknown (5925).
fn asks(v: &Value) -> Option<&str> {
    v.as_str().filter(|s| matches!(*s, "none" | "displayName" | "fullName"))
}

fn stop(why: &str) -> Value {
    json!({ "ok": false, "reason": why })
}

/// A house's words out of the blob sealed for this device.
#[derive(Default)]
struct Words {
    name: String,
    description: String,
    founder: String,
}

impl Host<'_> {
    /// One of card 6's calls to the server, everything it asks answered by this device and its session.
    pub(crate) fn served(&mut self, op: &str, args: &[(&str, Value)], act: bool, session: &ServerSession) -> Result<Value, CoreFault> {
        let who = self.side("identity", json!([]))?;
        let mut m: Map<String, Value> = args.iter().map(|(k, v)| (k.to_string(), v.clone())).collect();
        m.insert(if act { "op" } else { "q" }.into(), json!(op));
        m.insert("at".into(), json!(self.now().to_string()));
        m.insert("key".into(), text(&who["publicKeyJwk"]));
        if let Some(t) = session.token() {
            m.insert("token".into(), text(&json!(t)));
        }
        let mut answers = Map::new();
        for _ in 0..MAX_ROUNDS {
            m.insert("answers".into(), Value::Object(answers.clone()));
            let body = Value::Object(m.clone());
            let out = if act { self.tell(Card::House, "server", body)? } else { self.ask(Card::House, "server", body)? };
            let Some(need) = out.get("need").and_then(Value::as_array) else { return Ok(untext(out)) };
            for n in need {
                let (key, f) = (n["key"].as_str().unwrap_or_default(), n["fn"].as_str().unwrap_or_default());
                let given: Vec<Value> = n["args"].as_array().map(|a| a.iter().map(|v| untext(v.clone())).collect()).unwrap_or_default();
                let answer = match self.at_the_door(f, &given, session)? {
                    Some(v) => v,
                    None => answered(self.side.ok_or_else(|| bad("nobody to ask"))?, f, &n["args"])?,
                };
                answers.insert(key.to_string(), answer);
            }
        }
        Err(bad(format!("`server.{op}` keeps asking")))
    }

    /// `serverRules` and `joinRules` (`spaces-api.ts`): the answers of this device. `None`: the platform's.
    fn at_the_door(&mut self, f: &str, given: &[Value], session: &ServerSession) -> Result<Option<Value>, CoreFault> {
        let word = |i: usize| given.get(i).and_then(Value::as_str).unwrap_or_default();
        let at = |i: usize| given.get(i).cloned().unwrap_or(Value::Null);
        let account = Card::Account;
        Ok(Some(match f {
            "sign" => session.sign(word(0)).map_or(Value::Null, Value::String),
            "fetch" => session.raw(word(0)).map_or(Value::Null, |(status, text)| json!({ "status": status, "text": text })),
            "dead" => json!(self.dead(&text(&at(0)))?),
            "sessionToken" => session.wait_token(TOKEN_WAIT_MS).map_or(Value::Null, Value::String),
            "openWithCode" => self.ask(Card::People, "pairing", json!({ "q": "codeOpen", "code": word(0), "stored": word(1) }))?,
            "learnKey" => json!(self.learn_key(word(0), &at(1), None)),
            "ownAlId" => self.ask(account, "identity", json!({ "q": "alId" }))?,
            "sealFor" => json!(self.seal_for(word(0), word(1))?),
            "ownBundle" => untext(self.own("ownOffer", &[text(&at(0))])?),
            "ownSealCert" => untext(self.ask(account, "sealKeys", json!({ "q": "own" }))?),
            "nodeSealed" => self.sealed_for_nodes(word(0), word(1), word(3), session).unwrap_or_else(|_| json!([])),
            // The diagnostics log is the web's.
            "diag" => Value::Null,
            _ => return Ok(None),
        }))
    }

    /// `learnPresenceKeyAndSealCert`: kept only when the key is the id's own; a key of no known form teaches nothing.
    fn learn_key(&self, id: &str, key: &Value, cert: Option<&Value>) -> bool {
        if id.is_empty() || !key.is_object() {
            return false;
        }
        let mut a = json!({ "op": "learnPresence", "device": id, "jwk": key.to_string() });
        if let Some(c) = cert.filter(|c| c.is_object()) {
            a["certs"] = json!(json!({ id: c }).to_string());
        }
        self.tell(Card::Account, "sealKeys", a).is_ok_and(|r| r["learned"] == json!(true))
    }

    /// `sealFor(id, text)`: to the certified seal key where one is known, `""` without a key.
    fn seal_for(&self, id: &str, plain: &str) -> Result<String, CoreFault> {
        let Value::String(key) = self.ask(Card::Account, "sealKeys", json!({ "q": "learned", "device": id }))? else { return Ok(String::new()) };
        let certified = self.ask(Card::Account, "sealKeys", json!({ "q": "sealing", "device": id, "identity": key }))?;
        let to = certified.as_str().map_or(key, String::from);
        Ok(seal_for_recipient(id.into(), to, plain.into()).unwrap_or_default())
    }

    /// `sealJoinForHouseNodes` (3510eo): the same content for the house's nodes the asked founder granted.
    fn sealed_for_nodes(&mut self, space: &str, founder: &str, content: &str, session: &ServerSession) -> Result<Value, CoreFault> {
        let Some(nodes) = self.node_list(space, true, session)? else { return Ok(json!([])) };
        let args = [("args", text(&json!({ "spaceId": space, "founderId": founder }))), ("nodes", json!(nodes)), ("now", json!(self.now().to_string()))];
        let to = self.roles("nodeJoinSealTargets", &args)?;
        let mut out = Vec::new();
        for t in to.as_array().into_iter().flatten() {
            let (Some(node), Some(x), Some(y)) = (t["node_id"].as_str(), t["node_key_jwk"]["x"].as_str(), t["node_key_jwk"]["y"].as_str()) else { continue };
            let Ok(key) = crate::crypto::P256Public::from_jwk(x, y) else { continue };
            if let Ok(blob) = crate::formats::cross_owner::seal(node, &key, content.as_bytes()) {
                out.push(json!({ "node_id": node, "sealed": crate::crypto::b64(&blob) }));
            }
        }
        Ok(Value::Array(out))
    }

    /// `spaceJoinGate`, `spaceJoinGateAboveLevel`, `houseJoinWalled`, `spaceJoinBlockedKey` over this account's facts.
    pub(crate) fn gate(&mut self, op: &str) -> Result<Value, CoreFault> {
        self.gated(op, false)
    }

    /// `pruneSpaceJoinWishesIfSelfDetermined`: from 12 only the asks for a house above the own level stay.
    pub(crate) fn wishes_pruned(&mut self) -> Result<(), CoreFault> {
        self.gated("pruneSpaceJoinWishesIfSelfDetermined", true).map(|_| ())
    }

    fn gated(&mut self, op: &str, act: bool) -> Result<Value, CoreFault> {
        let mut answers = Map::new();
        for _ in 0..MAX_ROUNDS {
            let mut body = json!({ "clock": self.now().to_string(), "answers": answers });
            body[if act { "op" } else { "q" }] = json!(op);
            let out = if act { self.tell(Card::House, "roles", body)? } else { self.ask(Card::House, "roles", body)? };
            let Some(need) = out.get("need").and_then(Value::as_array) else { return Ok(untext(out)) };
            for n in need {
                let account = |q: &str| self.ask(Card::Account, "identity", json!({ "q": q }));
                let fact = |q: &str| self.ask(Card::App, "fsk", json!({ "q": q }));
                let v = match n["fn"].as_str().unwrap_or_default() {
                    "fsk" => fact("level")?,
                    "unverified" => json!(fact("unverified")? == json!(true)),
                    "guardians" => untext(account("guardians")?),
                    "confirmed" => json!(account("confirmed")? == json!(true)),
                    "child" => {
                        let mut q = json!({ "q": "childAccount", "unsaved": false, "local": account("childFlag")? == json!(true) });
                        let server = fact("serverAccount")?;
                        if let Some(s) = server.get("isChild").filter(|s| !s.is_null()) {
                            q["server"] = s.clone();
                        }
                        self.ask(Card::Account, "guardianLock", q)?
                    }
                    other => return Err(bad(format!("`{op}` asks for `{other}`"))),
                };
                answers.insert(n["key"].as_str().unwrap_or_default().to_string(), v);
            }
        }
        Err(bad(format!("`{op}` keeps asking")))
    }

    /// `joinFromCode` and `redeemInviteCode`.
    fn invite(&mut self, code: &str, session: &ServerSession) -> Result<Value, CoreFault> {
        if self.gate("houseJoinWalled")? == json!(true) {
            return Ok(stop("walled"));
        }
        if self.gate("spaceJoinGate")? == json!("blocked") {
            return Ok(json!({ "ok": false, "reason": "blocked", "text": self.gate("spaceJoinBlockedKey")? }));
        }
        let mut out = self.served("lookupHouseInvite", &[("code", text(&json!(code)))], false, session)?;
        if out["ok"] != json!(true) {
            return Ok(out);
        }
        let space = out["invite"]["spaceId"].clone();
        // 1097: a code may outlive its house.
        if self.dead(&text(&space))? {
            return Ok(stop("dead"));
        }
        // 5530ip: a house whose server no longer takes me is asked like a new one.
        if let Some(held) = self.house(&space)? {
            if self.refused(&held)?.is_none() {
                return Ok(json!({ "ok": true, "here": space }));
            }
        }
        if !truthy(&out["invite"]["founderId"]) {
            return Ok(stop("noFounder"));
        }
        let asked = asks(&out["invite"]["joinIdentity"]).unwrap_or("displayName").to_string();
        out["invite"]["joinIdentity"] = json!(asked);
        Ok(out)
    }

    /// `readHouseJoinIdentity` (5925): what the house asks now, `None` without an answer; a listed founder's key is learned (6007).
    fn asked_now(&self, space: &str, session: &ServerSession) -> Option<String> {
        session.token()?;
        let answer = session.call("space-join-identity".into(), vec![space.into()], "[]".into(), "[]".into(), None, None).ok().filter(|a| (200..300).contains(&a.status))?;
        let body: Value = serde_json::from_str(&answer.body).ok()?;
        self.learn_key(body["founderId"].as_str().unwrap_or_default(), &body["founderKey"], Some(&body["founderSealCert"]));
        asks(&body["joinIdentity"]).map(String::from)
    }

    /// `submitPendingJoin` and `sendHouseJoin`.
    fn join(&mut self, req: &Map<String, Value>, me: &str, session: &ServerSession) -> Result<Value, CoreFault> {
        let of = |k: &str| req.get(k).and_then(Value::as_str).unwrap_or_default();
        let (space, founder, wants) = (of("spaceId"), of("founderId"), asks(&req["joinIdentity"]).unwrap_or("displayName"));
        // 5925: the founder may have switched it since the sheet opened — the person agrees again.
        if let Some(now) = self.asked_now(space, session).filter(|now| now != wants) {
            return Ok(json!({ "ok": false, "reason": "changed", "joinIdentity": now }));
        }
        let above = req.get("needsGuardian") == Some(&json!(true));
        let gate = self.gate(if above { "spaceJoinGateAboveLevel" } else { "spaceJoinGate" })?;
        // 3329au: my own guardian's invitation is his consent; the request goes straight to him as founder.
        let over_guardian = gate == json!("guardian") && {
            let args = [("gate", text(&gate)), ("founderId", text(&json!(founder))), ("inviteCode", text(&json!(of("inviteCode"))))];
            self.roles("joinGoesStraightToGuardian", &args)? != json!(true)
        };
        if gate != json!("free") && gate != json!("guardian") {
            return Ok(json!({ "ok": false, "reason": "blocked", "text": self.gate("spaceJoinBlockedKey")? }));
        }
        let name = match wants {
            "none" => String::new(),
            "fullName" => of("fullName").trim().to_string(),
            _ => self.side("ownName", json!([text(&json!(me))]))?.as_str().unwrap_or_default().to_string(),
        };
        if wants == "fullName" && name.is_empty() {
            return Ok(stop("name"));
        }
        if over_guardian {
            return self.guardians_asked((space, of("spaceName")), founder, (&name, wants), above, me, session);
        }
        let mark = json!({ "spaceId": space, "spaceName": of("spaceName"), "founderId": founder, "user_name": name, "name_kind": wants });
        let before = self.served("houseJoinMark", &[("req", text(&mark))], true, session)?;
        let mut data = json!({
            "user_id": me, "user_name": name, "space_id": space, "gruender_id": founder, "name_kind": wants, "name_verification": "self",
        });
        if !of("inviteCode").is_empty() {
            data["inviteCode"] = json!(of("inviteCode"));
        }
        let sent = self.served("sendJoinRequest", &[("data", text(&data))], false, session);
        if !sent.as_ref().is_ok_and(|s| s["ok"] == json!(true)) {
            self.served("houseJoinUndo", &[("spaceId", text(&json!(space))), ("before", text(&before))], true, session)?;
        }
        // What a throw was on the web: the request never arrived.
        let mut sent = sent.unwrap_or_else(|_| stop("offline"));
        if sent["reason"] == json!("no_guardian") {
            sent["text"] = self.gate("spaceJoinBlockedKey")?;
        }
        Ok(sent)
    }

    /// A house's join goes over my guardians: the wish is the anchor of their yes, so it lies here before they are asked (2158t).
    fn guardians_asked(&mut self, (space, space_name): (&str, &str), founder: &str, (name, kind): (&str, &str), above: bool, me: &str, session: &ServerSession) -> Result<Value, CoreFault> {
        let id = text(&json!(space));
        let data = json!({ "user_name": name, "gruender_id": founder, "name_kind": kind, "name_verification": "self", "user_id": me });
        let sealed = self.served("buildJoinSealed", &[("data", text(&data))], false, session)?;
        let before = self.wishes()?.into_iter().find(|w| w["spaceId"] == json!(space)).unwrap_or(Value::Null);
        let opts = text(&json!({ "aboveLevel": above }));
        if self.roles_act("addSpaceJoinWish", &[("spaceId", id.clone()), ("opts", opts)])?["ret"] != json!(true) {
            return Ok(json!({ "ok": false, "reason": "not_asked", "text": self.not_asked("nowhere")? }));
        }
        let mut req = json!({ "spaceId": space, "spaceName": space_name, "gruenderId": founder, "sealed": sealed });
        // 1291: only this device holds its bundle; the guardian passes it on.
        if let bundle @ Value::Object(_) = untext(self.own("ownOffer", &[text(&json!(me))])?) {
            req["bundle"] = bundle;
        }
        if above {
            req["aboveLevel"] = json!(true);
        }
        let ask = self.ask(Card::Account, "parentInbox", json!({ "q": "spaceJoinAsk", "req": req.to_string() }))?;
        // Where it lies now, by the app's queue for the guardians; no word = nowhere.
        let sent = self.side("askGuardians", json!([ask])).ok().and_then(|v| v.as_str().map(String::from)).unwrap_or_else(|| "nowhere".into());
        match self.not_asked(&sent)? {
            Value::Null => Ok(json!({ "ok": true, "guardian": true })),
            // 2158: no „waiting" stands for an ask that never left.
            why => {
                self.roles_act("restoreSpaceJoinWish", &[("spaceId", id), ("previous", text(&before))])?;
                Ok(json!({ "ok": false, "reason": "not_asked", "text": why }))
            }
        }
    }

    /// `guardianAskReasonKey`: the sentence of an ask that did not go out.
    fn not_asked(&self, sent: &str) -> Result<Value, CoreFault> {
        self.ask(Card::Account, "parentInbox", json!({ "q": "reason", "sent": sent, "failure": null }))
    }

    fn wishes(&mut self) -> Result<Vec<Value>, CoreFault> {
        Ok(self.roles("loadSpaceJoinWishes", &[])?.as_array().cloned().unwrap_or_default())
    }

    /// `handleChildSpaceJoinApproved` and what the listener does after it.
    fn agreed(&mut self, msg: &Value, know: &Map<String, Value>, me: &str, session: &ServerSession) -> Result<Value, CoreFault> {
        let of = |k: &str| msg[k].as_str().unwrap_or_default();
        let knows = |k: &str| know.get(k) == Some(&json!(true));
        let (space, founder, parent, signature, at) = (of("space_id"), of("gruender_id"), of("parent_id"), of("signature"), of("timestamp"));
        let left = |act: &str, why: &str| json!({ "act": act, "why": why });
        if space.is_empty() {
            return Ok(left("none", "no_subject"));
        }
        let id = text(&json!(space));
        // 987/2945ak: from 12 only for a house above the own level this device asked about.
        if knows("selfDetermined") && self.roles("hasAboveLevelSpaceJoinWish", &[("spaceId", id.clone())])? != json!(true) {
            return Ok(left(if knows("myGuardian") { "ack" } else { "none" }, "self_determined"));
        }
        if founder.is_empty() {
            return Ok(left("none", "no_subject"));
        }
        if msg["child_id"].as_str().is_some_and(|c| c != me) {
            return Ok(left("none", "not_for_me"));
        }
        if parent.is_empty() || signature.is_empty() || at.is_empty() {
            return Ok(left("refuse", "unsigned"));
        }
        let parts = [me, space, founder, at, of("sealed"), of("space_name_encrypted")];
        let signed = self.ask(Card::Account, "guardianNotes", json!({ "q": "signed", "kind": "spaceJoinApproval", "args": parts }))?;
        let signed = signed.as_str().ok_or_else(|| bad("no signed string"))?;
        if !knows("myGuardian") {
            // 3356b: a device its roster names only is not proven yet, no stranger.
            let mut out = left(if knows("claimed") { "none" } else { "refuse" }, "not_my_guardian");
            out["proof"] = json!({ "jwk": msg["parent_public_key_jwk"], "signature": signature, "signedData": signed });
            return Ok(out);
        }
        if !knows("confirmed") {
            return Ok(left("none", "guardian_not_confirmed"));
        }
        let Some(key) = know.get("key").and_then(crate::formats::account::public_from_jwk) else { return Ok(left("none", "no_guardian_key")) };
        if !crate::formats::account::verify_any_identity_signature(&key, signature, signed) {
            return Ok(left("none", "bad_signature"));
        }
        // 835: only behind the signature.
        let subject = self.ask(Card::People, "family", json!({ "q": "subject", "kind": "spacejoin", "id": space }))?;
        if self.tell(Card::People, "family", json!({ "op": "admit", "subject": subject, "ts": at }))? != json!(true) {
            return Ok(left("ack", "superseded"));
        }
        // 368c: the house's name is sealed for me; without it its id stands.
        let name = self.name_sealed(of("space_name_encrypted"), me)?.unwrap_or_else(|| space.to_string());
        let mark = json!({ "space_id": space, "space_name": name, "gruender_id": founder, "sent_at": crate::transport::sync::json::iso(self.now()) });
        self.served("savePendingRequest", &[("req", text(&mark))], true, session)?;
        // 1445: nothing is acknowledged that does not lie here.
        if !self.marks(session)?.iter().any(|m| m["space_id"] == json!(space)) {
            return Ok(left("none", "not_kept"));
        }
        self.roles_act("removeSpaceJoinWish", &[("spaceId", id.clone())])?;
        let mut out = json!({ "act": "ack", "why": "applied", "applied": true });
        // 1211: a yes that comes again may be about a house I am in by now; else a founder's answer may have waited for it.
        let here = self.house(&json!(space))?.is_some();
        if here {
            self.served("removePendingRequest", &[("spaceId", id.clone())], true, session)?;
        }
        let held = self.served("takeHeldJoinResponse", &[("spaceId", id)], true, session)?;
        if !here && !held.is_null() {
            out["fetch"] = json!(true);
        }
        Ok(out)
    }

    /// A house's name a guardian sealed for this device.
    fn name_sealed(&self, sealed: &str, me: &str) -> Result<Option<String>, CoreFault> {
        let key = self.ask(Card::Account, "sealKeys", json!({ "q": "privateKey" }))?;
        let (false, Some(key)) = (sealed.is_empty(), key.as_str().filter(|k| !k.is_empty())) else { return Ok(None) };
        let open = json!({ "op": "open", "deviceId": me, "jwk": key, "payload": sealed });
        Ok(self.tell(Card::Account, "guardianApply", open).ok().and_then(|n| n.as_str().filter(|n| !n.is_empty()).map(String::from)))
    }

    fn marks(&mut self, session: &ServerSession) -> Result<Vec<Value>, CoreFault> {
        Ok(self.served("loadPendingRequests", &[], false, session)?.as_array().cloned().unwrap_or_default())
    }

    /// `pullJoinResponses`: every waiting answer applied; `None` when the server could not be asked.
    fn answers(&mut self, me: &str, session: &ServerSession) -> Result<Option<Vec<Value>>, CoreFault> {
        let mine = self.served("fetchOwnJoinRequests", &[("userId", text(&json!(me)))], false, session)?;
        let Some(waiting) = mine["responses"].as_array() else { return Ok(None) };
        let mut came = Vec::new();
        for one in waiting {
            came.extend(self.answer_taken(one, me, session)?);
        }
        Ok(Some(came))
    }

    /// `applyServerJoinResponse`.
    fn answer_taken(&mut self, one: &Value, me: &str, session: &ServerSession) -> Result<Option<Value>, CoreFault> {
        let space = one["space_id"].clone();
        let id = text(&space);
        // 1157: only what this device asked for. A child's wish whose guardian has not agreed yet keeps the word that one waits (1211).
        let Some(mark) = self.marks(session)?.into_iter().find(|m| m["space_id"] == space) else {
            if self.roles("hasSpaceJoinWish", &[("spaceId", id.clone())])? == json!(true) {
                self.served("holdJoinResponse", &[("spaceId", id), ("msg", text(one))], true, session)?;
            }
            return Ok(None);
        };
        // 1291: checked against the founder this device asked, never the one the answer names.
        if let (Some(founder), true) = (mark["gruender_id"].as_str().filter(|f| !f.is_empty()), one["gruender_bundle"].is_object()) {
            self.answers.clear();
            self.learn(founder, &one["gruender_bundle"].to_string())?;
        }
        let words = self.words(one["sealed"].as_str(), me)?;
        let named = |w: &str, m: &Value| if w.is_empty() { m.as_str().unwrap_or_default().to_string() } else { w.to_string() };
        let mut name = named(&words.name, &mark["space_name"]);
        if name.is_empty() {
            name = self.side("unnamedHouse", json!([]))?.as_str().unwrap_or_default().to_string();
        }
        let yes = one["action"] == json!("approve");
        let dead = self.dead(&id)?;
        if yes && !dead {
            // 6.99: who is let in again comes in again.
            self.roles_act("allowSpaceAgain", &[("spaceId", id.clone())])?;
            // 2117: lies the house nowhere, nothing is settled — the answer stays with the server and comes again.
            if !self.laid(one, &mark, &name, &words, me)? {
                return Ok(None);
            }
            note(&format!("joined|{}", space.as_str().unwrap_or_default()), self.now() as f64);
        }
        self.served("removePendingRequest", &[("spaceId", id.clone())], true, session)?;
        // Not acknowledged is no harm: it comes again and finds the house here.
        self.served("ackJoinResponse", &[("userId", text(&json!(me))), ("spaceId", id)], false, session)?;
        Ok((!dead).then(|| json!({ "spaceId": space, "name": name, "in": yes })))
    }

    /// The names sealed for this device (366u), opened with its own seal key.
    fn words(&self, sealed: Option<&str>, me: &str) -> Result<Words, CoreFault> {
        let mut out = Words::default();
        let Some(sealed) = sealed else { return Ok(out) };
        let key = untext(self.ask(Card::Account, "sealKeys", json!({ "q": "privateKey" }))?);
        let Some(key) = key["d"].as_str().and_then(|d| crate::crypto::P256Secret::from_jwk_d(d).ok()) else { return Ok(out) };
        let Ok(plain) = crate::formats::cross_owner::open_text(&key, me, sealed) else { return Ok(out) };
        let said: Value = serde_json::from_str(&plain).unwrap_or(Value::Null);
        let of = |k: &str| said[k].as_str().unwrap_or_default().to_string();
        out.name = of("space_name");
        out.description = of("space_description");
        out.founder = of("gruender_name");
        Ok(out)
    }

    /// `storeApprovedSpace`: the house as the yes describes it, until its first state comes. Whether it lies here.
    fn laid(&mut self, one: &Value, mark: &Value, name: &str, words: &Words, me: &str) -> Result<bool, CoreFault> {
        // 3510do: a node's grant counts only signed by the founder this device asked.
        let grants = self.crossed("nodeGrantsForJoinAnswer", &[("answer", text(one)), ("ownMark", text(mark)), ("now", json!(self.now().to_string()))]);
        let grants = match grants {
            Ok(Some(Jv::Arr(a))) => a,
            _ => Vec::new(),
        };
        let stored = self.ask(Card::House, "store", json!({ "q": "spaces" }))?;
        let mut all = match stored.as_str().map(Jv::parse) {
            None => Vec::new(),
            Some(Some(Jv::Arr(a))) => a,
            // No list: nothing is overwritten.
            Some(_) => return Ok(false),
        };
        let id = Jv::from_value(&one["space_id"]);
        if all.iter().any(|h| h.get("id") == Some(&id)) {
            return Ok(true);
        }
        let founder = one["gruender_id"].as_str().unwrap_or_default();
        let now = crate::transport::sync::json::iso(self.now());
        let row = |device: &str, name: &str, role: &str| json!({ "deviceId": device, "displayName": name, "role": role, "joinedAt": now });
        let mut members = Vec::new();
        if !founder.is_empty() && !words.founder.is_empty() {
            members.push(row(founder, &words.founder, "founder"));
        }
        // 2943: my name stands in the list only if who is in it may see it.
        let readers: Vec<&str> = members.iter().filter_map(|m| m["deviceId"].as_str()).collect();
        let mine = self.side("listName", json!([text(&json!(me)), text(&json!(readers))]))?;
        members.push(row(me, mine.as_str().unwrap_or_default(), "guest"));
        let features: Map<String, Value> =
            ["channels", "rooms", "tasks", "events", "news", "timetable", "absence", "customRoles", "fsk", "publicVisibility"].iter().map(|k| (k.to_string(), json!(true))).chain([("wishes".to_string(), json!(false))]).collect();
        let mut house = Jv::obj();
        for (k, v) in [
            ("id", one["space_id"].clone()),
            ("name", json!(name)),
            ("description", json!(words.description)),
            ("template", json!("community")),
            ("color", json!("from-purple-600 to-fuchsia-500")),
            ("founderId", json!(founder)),
            ("members", Value::Array(members)),
            ("posts", json!([])),
            ("channels", json!([])),
            ("rooms", json!([])),
            ("customRoles", json!([])),
            ("tags", json!([])),
            ("createdAt", json!(now)),
            ("visibility", json!("public")),
            ("features", Value::Object(features)),
        ] {
            house.set(k, Jv::from_value(&v));
        }
        if !grants.is_empty() {
            house.set("nodeGrants", Jv::Arr(grants));
        }
        all.push(Jv::Obj(house));
        Ok(self.tell(Card::House, "store", json!({ "op": "save", "spaces": Jv::Arr(all).text() }))? == json!(true))
    }
}

#[uniffi::export]
impl AppCore {
    /// What the invitation `code` (six letters, or the on-site token of a
    /// children's house) opens: `{ok: true, invite}` with the house's name,
    /// whom the request goes to and what the house asks (`joinIdentity`);
    /// `{ok: true, here: <house>}` when I am in it already; else `{ok: false,
    /// reason}`: `walled`, `blocked` (`text`: its sentence), `malformed`,
    /// `unknown`, `banned` (`notice`), `dead`, `noFounder`, `failed`. Blocking.
    pub fn house_invite(&self, code: String, session: Arc<ServerSession>, side: Box<dyn HouseSide>) -> Result<String, CoreFault> {
        Ok(host(self, None, side.as_ref()).invite(&code, &session)?.to_string())
    }

    /// Asks to join. `request`: the `invite` as it was shown, with the typed
    /// `fullName` where the house asks for one. `{ok: true}`; with `guardian:
    /// true` my guardians were asked instead: the app queued it for them when
    /// `side` was asked `askGuardians` (the ask as JSON text) and answered where
    /// it lies (`stored`, `nowhere`, `refused`, `silent`). Or `{ok: false,
    /// reason}`: `changed` (the house asks for `joinIdentity` now, nothing
    /// went out), `name`, `not_asked` (`text`: my guardians were not reached),
    /// `needs_guardian` (the server's word), `blocked` (`text`), `banned`
    /// (`notice`), `space_closed`, `no_guardian` (`text`), `declined`, `identity`,
    /// `offline`, `server` (`code`). After a yes the founder is woken by the
    /// app. Blocking.
    pub fn house_join(&self, request: String, me: String, session: Arc<ServerSession>, side: Box<dyn HouseSide>) -> Result<String, CoreFault> {
        let request = object(&request, "the request")?;
        Ok(host(self, None, side.as_ref()).join(&request, &me, &session)?.to_string())
    }

    /// A guardian's yes to a house I asked about (`frame`: `child_space_join_approved`).
    /// `know`: what this device knows of who signed it — `{selfDetermined,
    /// myGuardian, claimed, confirmed, key}`. `{act, why}`: `act` = `ack`,
    /// `refuse` (`why` = the reason; `proof` with `not_my_guardian`) or `none`;
    /// `applied` when my request stands now, `fetch` when an answer of the
    /// house waited for it ([`AppCore::house_join_answers`]). Blocking.
    pub fn house_join_agreed(&self, frame: String, know: String, me: String, session: Arc<ServerSession>, side: Box<dyn HouseSide>) -> Result<String, CoreFault> {
        let (frame, know) = (Value::Object(object(&frame, "the frame")?), object(&know, "what is known")?);
        Ok(host(self, None, side.as_ref()).agreed(&frame, &know, &me, &session)?.to_string())
    }

    /// Is „Häuser entdecken" away here (1129b)? `off`: a guardian shut the
    /// search (card 2 `guardianLock` gate `spaceSearch`).
    pub fn house_search_hidden(&self, off: bool, side: Box<dyn HouseSide>) -> Result<bool, CoreFault> {
        Ok(off || host(self, None, side.as_ref()).gate("spaceJoinGate")? == json!("blocked"))
    }

    /// The houses this device asked and still waits for: `[{space_id,
    /// space_name, gruender_id, sent_at, …}]`.
    pub fn house_joins_open(&self, session: Arc<ServerSession>, side: Box<dyn HouseSide>) -> Result<String, CoreFault> {
        Ok(Value::Array(host(self, None, side.as_ref()).marks(&session)?).to_string())
    }

    /// Fetches the answers waiting for this device and applies them: a yes
    /// lays the house down here (its state follows from its members), a no
    /// ends the mark. `[{spaceId, name, in}]`, what was settled now; `null`
    /// when the server could not be asked. Calls belong on one thread, one
    /// after the other. Blocking.
    pub fn house_join_answers(&self, me: String, session: Arc<ServerSession>, olm: Option<Arc<PeerOlm>>, side: Box<dyn HouseSide>) -> Result<String, CoreFault> {
        let came = host(self, olm.as_deref(), side.as_ref()).answers(&me, &session)?;
        Ok(came.map_or(Value::Null, Value::Array).to_string())
    }
}

