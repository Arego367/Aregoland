//! The channel keys of a house's chat, for the native apps (4478ax; card 6
//! 6.24 „Sender keys architecture", „Asking for a missing key", Native). The
//! web's `sender-keys.ts`, `sender-key-distribution.ts`, `sender-key-ask.ts`,
//! `sender-key-reader-watch.ts` and the channel key of `node-sender-keys.ts`;
//! no rule is decided here, each is card App's (`skstore`, `skdist`, `skask`)
//! or card 6's by its name.
//!
//! * [`AppCore::house_keys`] — my own key of a channel to everybody who reads
//!   it, a fresh one where a holder no longer does.
//! * [`AppCore::house_key_taken`] — another device's key, out of its sealed
//!   envelope; [`AppCore::house_key_from_node`] — one the house's node kept.
//! * [`AppCore::house_key_ask`] — asks the authors of unreadable messages, and
//!   the house's nodes, for their keys, as often as the pacer allows.
//!
//! A member's ask comes in with [`AppCore::house_message`]; its answer is a
//! sending `{to, key}`, a leave's fresh keys one `{keys: "rotate"}`, both
//! carried by [`AppCore::house_send`].
//!
//! Both stores are one text each, read, changed and written back: one writer
//! at a time ([`STORES`]), whichever thread asks.

use std::sync::{Arc, Mutex, MutexGuard};

use serde_json::{json, Value};

use crate::cards::app::sender_key_dist::share_result;
use crate::crypto::{b64, b64_decode, random};
use crate::doors::{keys, LocalKey};
use crate::ffi::{AppCore, CoreFault};
use crate::ffi_house::{bad, items, Host};
use crate::ffi_house_line::{host, text, Carried, HouseSide, Way};
use crate::ffi_house_node::HouseNodeLines;
use crate::ffi_peer::PeerOlm;
use crate::ffi_session::ServerSession;
use crate::jsv::jv::Jv;
use crate::transport::sync::json::iso;
use crate::viewmodel::Card;

static STORES: Mutex<()> = Mutex::new(());

fn hold() -> MutexGuard<'static, ()> {
    STORES.lock().unwrap_or_else(|p| p.into_inner())
}

fn obj(pairs: Vec<(&str, Jv)>) -> Jv {
    let mut o = Jv::obj();
    for (k, v) in pairs {
        o.set(k, v);
    }
    Jv::Obj(o)
}

fn list(v: Option<&Jv>) -> &[Jv] {
    match v {
        Some(Jv::Arr(a)) => a,
        _ => &[],
    }
}

fn texts(v: &Value) -> Vec<String> {
    v.as_array().into_iter().flatten().filter_map(Value::as_str).map(String::from).collect()
}

/// A text of the core's answer that is itself JSON.
fn inner(v: &Value) -> Option<Jv> {
    v.as_str().and_then(Jv::parse)
}

/// What a distribution came to: how many hold the key now, how many do not.
#[derive(Default)]
struct Shared {
    held: usize,
    missed: usize,
    rotated: Vec<String>,
}

impl Host<'_> {
    fn sk(&self, part: &str, q: &str, args: Vec<(&str, Jv)>) -> Result<Value, CoreFault> {
        self.ask(Card::App, part, json!({ "q": q, "a": obj(args).text() }))
    }

    fn sk_do(&self, op: &str, args: Vec<(&str, Jv)>) -> Result<Value, CoreFault> {
        self.tell(Card::App, "skask", json!({ "op": op, "a": obj(args).text() }))
    }

    fn kept(&self, key: &LocalKey) -> Result<Jv, CoreFault> {
        Ok(self.core.store().get(key)?.and_then(|b| String::from_utf8(b).ok()).map_or(Jv::Null, |t| Jv::s(&t)))
    }

    /// Writes a store's next text; `null` = nothing changed.
    fn keep(&self, key: &LocalKey, next: &Value) -> Result<bool, CoreFault> {
        match next.as_str() {
            Some(t) => self.core.store().put(key, t.as_bytes()).map(|()| true).map_err(CoreFault::from),
            None => Ok(false),
        }
    }

    /// `loadOwnSenderKey(channelId)`.
    fn own_key(&self, channel: &str) -> Result<Option<Jv>, CoreFault> {
        Ok(inner(&self.sk("skstore", "ownGet", vec![("text", self.kept(&keys::AREGOLAND_SENDER_KEYS)?), ("channel", Jv::s(channel))])?))
    }

    /// `freshOwnSenderKey(channelId)`: stored before it is sent, so a sending that fails leaves it to the next.
    fn fresh_key(&self, channel: &str) -> Result<Jv, CoreFault> {
        let key = random::<32>().map_err(|_| bad("no random key"))?;
        let entry = obj(vec![
            ("channelId", Jv::s(channel)),
            ("keyBase64", Jv::s(&b64(&key))),
            ("generatedAt", Jv::s(&iso(self.now()))),
            ("sharedWith", Jv::Arr(Vec::new())),
        ]);
        let next = self.sk("skstore", "ownSave", vec![("text", self.kept(&keys::AREGOLAND_SENDER_KEYS)?), ("entry", entry.clone())])?;
        self.keep(&keys::AREGOLAND_SENDER_KEYS, &next)?;
        Ok(entry)
    }

    /// `noteOwnSenderKeyShared`: only for the key still current under that channel.
    fn note_shared(&self, channel: &str, own: &Jv, devices: Vec<Jv>) -> Result<(), CoreFault> {
        if devices.is_empty() {
            return Ok(());
        }
        let _one = hold();
        let next = self.sk("skstore", "ownShared", vec![
            ("text", self.kept(&keys::AREGOLAND_SENDER_KEYS)?),
            ("channel", Jv::s(channel)),
            ("key", own.get("keyBase64").cloned().unwrap_or(Jv::Null)),
            ("devices", Jv::Arr(devices)),
        ])?;
        self.keep(&keys::AREGOLAND_SENDER_KEYS, &next).map(|_| ())
    }

    /// `saveReceivedSenderKey`: refused (false) when a tombstone proves the sender removed.
    fn received(&self, sender: &str, channel: &str, key: &str) -> Result<bool, CoreFault> {
        let entry = obj(vec![("senderDeviceId", Jv::s(sender)), ("channelId", Jv::s(channel)), ("keyBase64", Jv::s(key)), ("receivedAt", Jv::s(&iso(self.now())))]);
        let saved = {
            let _one = hold();
            let next = self.sk("skstore", "recvSave", vec![("text", self.kept(&keys::AREGOLAND_RECEIVED_SENDER_KEYS)?), ("entry", entry)])?;
            self.keep(&keys::AREGOLAND_RECEIVED_SENDER_KEYS, &next)?
        };
        if saved {
            // The next miss of this author starts at the first gap again.
            let (pacer, at) = (self.sk_do("pacerOwn", vec![])?, self.sk("skask", "pacerKey", vec![("channel", Jv::s(channel)), ("author", Jv::s(sender))])?);
            self.sk_do("pacerForget", vec![("g", Jv::from_value(&pacer)), ("key", Jv::from_value(&at))])?;
        }
        Ok(saved)
    }

    /// `distributeOwnSenderKey`: my current key of the channel (`fresh`: a new one), sealed for each of `readers`.
    #[allow(clippy::too_many_arguments)]
    fn distribute(&mut self, space: &str, channel: &str, readers: &[Jv], fresh: bool, me: &str, way: &dyn Way, out: &mut Shared) -> Result<(), CoreFault> {
        let own = {
            let _one = hold();
            match self.own_key(channel)?.filter(|_| !fresh) {
                Some(k) => k,
                None => self.fresh_key(channel)?,
            }
        };
        let to = self.sk("skdist", "split", vec![("memberIds", Jv::Arr(readers.to_vec())), ("me", Jv::s(me))])?;
        let of = |k: &str| own.get(k).cloned().unwrap_or(Jv::Null);
        let named = vec![("spaceId", Jv::s(space)), ("channelId", Jv::s(channel)), ("keyBase64", of("keyBase64")), ("generatedAt", of("generatedAt"))];
        let mut held: Vec<Jv> = Vec::new();
        // 3510co: the house's nodes take the key over their own way.
        let nodes = texts(&to["nodes"]);
        if !nodes.is_empty() {
            let house = self.house(&json!(space))?;
            let message = self.crossed("nodeSenderKeyMessage", &[("args", json!(obj(named.clone()).text()))])?;
            for node in &nodes {
                let took = match (&house, &message, way.house_way()) {
                    // One node out of reach holds nobody else up.
                    (Some(h), Some(m), Some(w)) => self.node_send(space, h, node, me, &m.text(), w).unwrap_or(false),
                    _ => false,
                };
                if took {
                    held.push(Jv::s(node));
                } else {
                    out.missed += 1;
                }
            }
        }
        let words = self.sk("skdist", "inner", named)?;
        let words = words.as_str().ok_or_else(|| bad("a key without its form"))?;
        for target in texts(&to["recipients"]) {
            if self.share(space, channel, &target, me, words, way) {
                held.push(Jv::s(&target));
            } else {
                out.missed += 1;
            }
        }
        out.held += held.len();
        // 3510cf: who holds this key — a holder who stops reading makes it turn over.
        self.note_shared(channel, &own, held)
    }

    /// One share: sealed 1:1, to the server and on the house's line. No session to be had: not shared.
    fn share(&self, space: &str, channel: &str, target: &str, me: &str, words: &str, way: &dyn Way) -> bool {
        let Some(sealed) = self.olm.and_then(|o| o.encrypt(target.into(), words.as_bytes().to_vec(), self.now() as f64).ok()) else { return false };
        let envelope = json!({
            "sender_device_id": me, "channel_id": channel, "space_id": space,
            "olm_message": { "type": sealed.message_type, "body": b64(&sealed.body) },
        });
        let (answer, copied) = way.carried("space-sender-key-share", &json!([["target_user_id", target], ["payload", envelope]]).to_string());
        share_result(false, answer.map(|a| f64::from(a.0)), copied, false) == "delivered"
    }

    /// `reconcileSpaceSenderKeys` over `channels`; `only_left`: nothing goes out but a fresh key where a holder no
    /// longer reads (`rotateOwnSenderKeysWhereReadersLeft`).
    #[allow(clippy::too_many_arguments)]
    fn reconcile(&mut self, space: &str, channels: &[Jv], members: &[Jv], rotate: bool, only_left: bool, me: &str, way: &dyn Way, out: &mut Shared) -> Result<(), CoreFault> {
        let Some(house) = self.house(&json!(space))? else { return Ok(()) };
        let nodes: Vec<Jv> = self.readers(&house)?.iter().map(|n| Jv::s(n)).collect();
        for ch in channels {
            let Some(id) = ch.get("id").map(Jv::to_value).and_then(|v| v.as_str().map(String::from)) else { continue };
            let own = if rotate { None } else { self.own_key(&id)? };
            let plan = self.sk("skdist", "plan", vec![
                ("members", Jv::Arr(members.to_vec())),
                ("me", Jv::s(me)),
                ("channel", ch.clone()),
                ("nodes", Jv::Arr(nodes.clone())),
                ("rotate", Jv::Bool(rotate)),
                ("onlyLeft", Jv::Bool(only_left)),
                ("own", own.clone().unwrap_or(Jv::Null)),
            ])?;
            if let (Some(own), Value::Array(note)) = (&own, &plan["note"]) {
                self.note_shared(&id, own, note.iter().map(Jv::from_value).collect())?;
            }
            let action = plan["action"].as_str().unwrap_or("skip");
            if action != "rotate" && action != "distribute" {
                continue;
            }
            let readers: Vec<Jv> = plan["readers"].as_array().into_iter().flatten().map(Jv::from_value).collect();
            self.distribute(space, &id, &readers, action == "rotate", me, way, out)?;
            if action == "rotate" {
                out.rotated.push(id);
            }
        }
        Ok(())
    }

    /// `pruneReceivedSenderKeysOfNonMembers`: the keys of everybody proven removed go.
    fn prune(&self) -> Result<(), CoreFault> {
        let _one = hold();
        let got = self.sk("skstore", "recvPrune", vec![("text", self.kept(&keys::AREGOLAND_RECEIVED_SENDER_KEYS)?)])?;
        self.keep(&keys::AREGOLAND_RECEIVED_SENDER_KEYS, &got["text"]).map(|_| ())
    }

    fn keys_pass(&mut self, why: &str, space: Option<&str>, channel: Option<&str>, me: &str, way: &dyn Way) -> Result<Shared, CoreFault> {
        let mut out = Shared::default();
        match (why, space) {
            // Every house: did a key of mine go to a device that no longer reads there?
            ("left", _) => {
                if self.own_keys_none()? {
                    return Ok(out);
                }
                let stored = self.kept(&LocalKey::known("aregoland_spaces").ok_or_else(|| bad("no store of houses"))?)?;
                let watched = self.sk("skdist", "watch", vec![("text", stored)])?;
                for h in watched.as_array().into_iter().flatten() {
                    let Some(id) = h["id"].as_str() else { continue };
                    if self.dead(&text(&h["id"]))? {
                        continue;
                    }
                    let of = |k: &str| h[k].as_array().into_iter().flatten().map(Jv::from_value).collect::<Vec<_>>();
                    self.reconcile(id, &of("channels"), &of("members"), false, true, me, way, &mut out)?;
                }
            }
            ("open" | "rotate", Some(space)) => {
                if self.dead(&text(&json!(space)))? {
                    return Ok(out);
                }
                let Some(house) = self.house(&json!(space))? else { return Ok(out) };
                self.prune()?;
                let mut channels = list(house.get("channels")).to_vec();
                if why == "open" {
                    // The one channel, wherever it hangs: in the house or in one of its rooms.
                    channels.extend(list(house.get("rooms")).iter().flat_map(|r| list(r.get("channels")).iter().cloned()));
                    channels.retain(|c| c.get("id").is_some_and(|i| channel.is_some_and(|c| i.is_str(c))));
                    channels.truncate(1);
                }
                self.reconcile(space, &channels, list(house.get("members")), why == "rotate", false, me, way, &mut out)?;
            }
            _ => return Err(bad(format!("no reason {why:?} to give keys"))),
        }
        Ok(out)
    }

    fn own_keys_none(&self) -> Result<bool, CoreFault> {
        Ok(match self.kept(&keys::AREGOLAND_SENDER_KEYS)? {
            Jv::Null => true,
            t => matches!(inner(&t.to_value()), Some(Jv::Obj(o)) if o.len() == 0),
        })
    }

    /// `answerSenderKeyAsk` up to the sending: the channel whose key the asker may have. The asker is told nothing.
    pub(crate) fn key_ask(&mut self, space: &str, sender: &str, me: &str, message: &Jv) -> Result<Result<String, String>, CoreFault> {
        let mut args = vec![("payload", message.clone()), ("envelope", Jv::s(space)), ("asker", Jv::s(sender)), ("me", Jv::s(me))];
        if let Some(house) = self.house(&json!(space))? {
            let of = |k: &str| house.get(k).cloned().unwrap_or(Jv::Null);
            args.push(("space", obj(["id", "founderId", "members", "channels", "rooms"].iter().map(|k| (*k, of(k))).collect())));
        }
        let got = self.sk("skask", "answer", args)?;
        let Some(channel) = got["key"].as_str() else { return Ok(Err(got["verdict"].as_str().unwrap_or("no answer").into())) };
        if self.own_key(channel)?.is_none() {
            return Ok(Err("no-own-key".into()));
        }
        let limiter = self.sk_do("limiterOwn", vec![])?;
        let free = self.sk_do("limiterAllow", vec![("g", Jv::from_value(&limiter)), ("asker", Jv::s(sender)), ("channel", Jv::s(channel)), ("now", Jv::Num(self.now() as f64))])?;
        Ok(if free == json!(true) { Ok(channel.into()) } else { Err("throttled".into()) })
    }

    /// The two sendings of this module: `{to, key}` and `{keys: "rotate"}`.
    pub(crate) fn key_sending(&mut self, space: &str, item: &Value, me: &str, way: &dyn Way) -> Result<Option<Value>, CoreFault> {
        let out = match (item["key"].as_str(), item["keys"].as_str()) {
            (Some(channel), _) => {
                let mut out = Shared::default();
                self.distribute(space, channel, &[Jv::from_value(&item["to"])], false, me, way, &mut out)?;
                out
            }
            (None, Some(why)) => self.keys_pass(why, Some(space), None, me, way)?,
            _ => return Ok(None),
        };
        Ok(Some(json!({ "ok": out.missed == 0, "reason": if out.missed == 0 { Value::Null } else { json!("key not shared") } })))
    }

    /// `askForMissingSenderKeys`.
    fn key_wanted(&mut self, space: &str, channel: &str, authors: &[String], me: &str, way: &dyn Way) -> Result<Value, CoreFault> {
        let Some(house) = self.house(&json!(space))? else { return Ok(json!({ "asked": 0, "nodes": 0, "next": null })) };
        let now = self.now() as f64;
        let pacer = self.sk_do("pacerOwn", vec![])?;
        let members = house.get("members").cloned().unwrap_or(Jv::Arr(Vec::new()));
        let plan = self.sk_do("scan", vec![
            ("g", Jv::from_value(&pacer)),
            ("members", members),
            ("authors", Jv::Arr(authors.iter().map(|a| Jv::s(a)).collect())),
            ("me", Jv::s(me)),
            ("channel", Jv::s(channel)),
            ("spaceId", Jv::s(space)),
            ("now", Jv::Num(now)),
        ])?;
        let ask = json!({ "kind": crate::cards::app::sender_key_ask::ASK_KIND, "v": 1, "space_id": space, "channel_id": channel }).to_string();
        let mut asked = 0;
        for to in texts(&plan["send"]) {
            // 4012ce: marked like a report, so it passes the asker's own posting block; it carries no post.
            let item = json!({ "to": to, "message": ask, "opts": { "noFanout": true, "report": true } });
            asked += usize::from(self.send(space, &item, me, way).is_ok_and(|d| d["ok"] == json!(true)));
        }
        // 3510ee: the node holds every channel key, the author may be away for days.
        let mut nodes = 0;
        if let (Value::Array(from), Some(w)) = (&plan["nodes"], way.house_way()) {
            let message = json!({ "kind": "sender_key_ask", "spaceId": space, "channelId": channel, "authorIds": from }).to_string();
            nodes = self.nodes_send(space, me, &message, w).map_or(0, |(took, _)| took);
        }
        Ok(json!({ "asked": asked, "nodes": nodes, "next": plan["next"].as_f64().map(|at| (at - now).max(0.0)) }))
    }

    /// `handleIncomingSenderKeyShare`.
    fn key_taken(&mut self, envelope: &str, me: &str) -> Result<Value, CoreFault> {
        let how = |w: &str| Ok(json!({ "how": w }));
        let Some(env) = Jv::parse(envelope) else { return how("no envelope") };
        let of = |k: &str| env.get(k).cloned().unwrap_or(Jv::Null);
        let asked = obj(vec![("sender_device_id", of("sender_device_id")), ("olm_message", of("olm_message"))]);
        if self.sk("skdist", "incoming", vec![("envelope", asked), ("me", Jv::s(me))])? != json!(true) {
            return how("own or not sealed");
        }
        let (sender, sealed) = (of("sender_device_id").to_value(), of("olm_message").to_value());
        let (Some(sender), Some(kind), Some(body)) = (sender.as_str(), sealed["type"].as_f64(), sealed["body"].as_str().and_then(|b| b64_decode(b).ok())) else { return how("not sealed") };
        let message = crate::ffi_peer::PeerOlmMessage { message_type: kind as u32, body };
        let Some(opened) = self.olm.and_then(|o| o.decrypt(sender.into(), message, self.now() as f64).ok()) else { return how("not opened") };
        let Some(words) = String::from_utf8(opened.plaintext).ok().as_deref().and_then(Jv::parse) else { return how("not opened") };
        let named = self.sk("skdist", "incomingInner", vec![("inner", words)])?;
        let (Some(channel), Some(key)) = (named["channelId"].as_str(), named["keyBase64"].as_str()) else { return how("no key in it") };
        Ok(self.came(sender, channel, key)?)
    }

    fn came(&mut self, sender: &str, channel: &str, key: &str) -> Result<Value, CoreFault> {
        let how = if self.received(sender, channel, key)? { "kept" } else { "refused: removed" };
        Ok(json!({ "how": how, "sender": sender, "channel": channel }))
    }

    /// `applyNodeSenderKey`.
    fn key_from_node(&mut self, space: &str, node: &str, message: &str, me: &str) -> Result<Value, CoreFault> {
        let house = items(&self.ask(Card::House, "store", json!({ "q": "spaces" }))?).into_iter().find(|h| h.get("id").is_some_and(|i| i.is_str(space)));
        let Some(house) = house else { return Ok(json!({ "how": "no house" })) };
        let of = |k: &str| house.get(k).cloned().unwrap_or(Jv::Null);
        let asked = obj(["id", "founderId", "nodeGrants", "members"].iter().map(|k| (*k, of(k))).collect());
        let ctx = json!({ "spaceId": space, "nodeId": node, "myDeviceId": me });
        let taken = self.roles("nodeSenderKeyTaken", &[("msg", json!(message)), ("ctx", text(&ctx)), ("space", json!(asked.text()))])?;
        match (taken["authorId"].as_str(), taken["channelId"].as_str(), taken["keyBase64"].as_str()) {
            (Some(author), Some(channel), Some(key)) => self.came(author, channel, key),
            _ => Ok(json!({ "how": "not taken" })),
        }
    }
}

#[uniffi::export]
impl AppCore {
    /// Gives my channel keys: `why` is `open` (`channel` of `space_id` opens:
    /// its key, made when there is none, to everybody who reads it), `rotate`
    /// (a fresh key for every channel of the house: somebody was taken out) or
    /// `left` (over all houses, only where a holder no longer reads; a house
    /// changed). `{held, missed, rotated: [channel…]}`: how many devices and
    /// nodes hold a key now, how many could not be reached. Blocking.
    #[allow(clippy::too_many_arguments)]
    pub fn house_keys(&self, why: String, space_id: Option<String>, channel: Option<String>, me: String, session: Arc<ServerSession>, lines: Option<Arc<HouseNodeLines>>, olm: Option<Arc<PeerOlm>>, side: Box<dyn HouseSide>) -> Result<String, CoreFault> {
        let way = Carried { session: session.as_ref(), lines: lines.as_deref() };
        let out = host(self, olm.as_deref(), side.as_ref()).keys_pass(&why, space_id.as_deref(), channel.as_deref(), &me, &way)?;
        Ok(json!({ "held": out.held, "missed": out.missed, "rotated": out.rotated }).to_string())
    }

    /// The `payload` of a `space_sender_key_share` frame, opened and kept:
    /// `{how, sender?, channel?}`, `how: "kept"` when messages of this sender
    /// can be read in that channel now.
    pub fn house_key_taken(&self, payload: String, me: String, olm: Option<Arc<PeerOlm>>, side: Box<dyn HouseSide>) -> Result<String, CoreFault> {
        Ok(host(self, olm.as_deref(), side.as_ref()).key_taken(&payload, &me)?.to_string())
    }

    /// The opened `sender_key_from_node` message of the house's node: as [`AppCore::house_key_taken`].
    pub fn house_key_from_node(&self, space_id: String, node: String, message: String, me: String, side: Box<dyn HouseSide>) -> Result<String, CoreFault> {
        Ok(host(self, None, side.as_ref()).key_from_node(&space_id, &node, &message, &me)?.to_string())
    }

    /// Asks `authors` (devices whose messages in `channel` do not open) and the
    /// house's nodes for their keys, whoever is due: `{asked, nodes, next}` —
    /// `next` are the milliseconds until one of them may be asked again, null
    /// when nobody is left to ask. Blocking.
    #[allow(clippy::too_many_arguments)]
    pub fn house_key_ask(&self, space_id: String, channel: String, authors: Vec<String>, me: String, session: Arc<ServerSession>, lines: Option<Arc<HouseNodeLines>>, olm: Option<Arc<PeerOlm>>, side: Box<dyn HouseSide>) -> Result<String, CoreFault> {
        let way = Carried { session: session.as_ref(), lines: lines.as_deref() };
        Ok(host(self, olm.as_deref(), side.as_ref()).key_wanted(&space_id, &channel, &authors, &me, &way)?.to_string())
    }
}
