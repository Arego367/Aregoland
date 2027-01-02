//! What an envelope of a house carries besides its state, and what this
//! device sends into a house, for the native apps (4478cx, 4478cy; card 6
//! 6.23 „Native", 6.87, 6.99, 6.138). On the web `use-inbox-listener.ts` and
//! the transport files (`space-death-sync.ts`, `space-removal-sync.ts`,
//! `space-leave-sync.ts`, `space-member-al-id.ts`, `space-sync-send.ts`,
//! `space-purge.ts`) carry this order; here it stands once for every native
//! app. No rule is decided here: each is card 6's, by the web's name.
//!
//! * [`AppCore::house_message`] — one opened envelope: the death and its
//!   receipt, a removal, a leave and its answer, a member's wake wish, AL-ID
//!   and name. It answers what became of it and what has to be sent.
//! * [`AppCore::house_asked`] — a member's `space_sync_request`.
//! * [`AppCore::house_owed`] — the deaths somebody has not acknowledged yet. A device whose account is gone,
//!   or that was silent for 30 days, leaves them first (7387, card 0.80; `transport::delivery::stall`).
//! * [`AppCore::house_shown`] — whom an applied state shows this device's own.
//! * [`AppCore::house_opened`] — what an opened house is told about me.
//! * [`AppCore::house_ask`] — an open house asks its founder for its state,
//!   and when it asks again (2957cl, 3510gg, 5922, 5976, 6525dd).
//! * [`AppCore::house_send`] — one sending of these, sealed 1:1 and posted
//!   on the house's own line (`server` `sendSpaceSync`: a dead house
//!   sends nothing but its death, no sending without a seal, the fan-out).
//! * [`AppCore::house_clear`] — a house cleared from this device
//!   (`purgeSpaceData`).
//!
//! A sending is `{to, message | state, opts, undo?}`: `message` its JSON
//! text; `state` a house id, its state built for the recipient at the moment
//! it goes; `undo` what a failed sending takes back, `done` what a taken one notes. Two more are the channel
//! keys' (`ffi_house_keys`): `{to, key}` and `{keys}`.
//!
//! What a message brings belongs on ONE thread, one after the other: the
//! brake of a repeated death answer is the core's memory of that thread.
//! [`AppCore::house_send`] and [`AppCore::house_ask`] wait for the server and
//! may run beside it.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard};

use serde_json::{json, Map, Value};

use crate::doors::{LocalKey, ALL_FAMILIES};
use crate::ffi::{AppCore, CoreFault};
use crate::ffi_house::{bad, items, object, parse, untext, Host, Said};
use crate::ffi_house_node::HouseNodeLines;
use crate::ffi_peer::PeerOlm;
use crate::ffi_session::ServerSession;
use crate::jsv::jv::Jv;
use crate::transport::delivery::stall;
use crate::viewmodel::Card;

/// What only the app knows, answered at once: `args` is a JSON list of JSON
/// texts, the answer a JSON text (none = `null`).
///
/// * `identity` — `{deviceId, publicKeyJwk}` of this device;
/// * `bundle` — its signed live bundle;
/// * `signDevice` — a text signed by the device key;
/// * `ownName` — the name I send as this device (`ownShareableNameAs`); `listName` — it, or none when a
///   list these ids read may not carry it (`memberListMayCarryMyName`); `unnamedHouse` — the word for a
///   house whose name nobody told (all three only while joining);
/// * `dateParse`, `collate`, `alId` as for [`AppCore::house_run`].
#[uniffi::export(callback_interface)]
pub trait HouseSide: Send + Sync {
    fn answer(&self, rule: String, args: String) -> Option<String>;
}

pub(crate) fn answered(side: &dyn HouseSide, f: &str, args: &Value) -> Result<Value, CoreFault> {
    let args = if args.is_array() { args.to_string() } else { "[]".into() };
    side.answer(f.into(), args).map_or(Ok(Value::Null), |t| parse(&t, f))
}

/// The way out of this device: the token the rules ask for and one call of the route table.
pub(crate) trait Way {
    fn token(&self) -> Option<String>;
    /// Status and text; `None` without an answer.
    fn call(&self, route: &str, body: &str) -> Option<(u16, String)>;
}

/// The house's own line, the one way of what a house says (4478gs); the signed-in session beside it only reads
/// the server's node list.
pub(crate) struct Carried<'a> {
    pub(crate) session: &'a ServerSession,
    pub(crate) lines: Option<&'a HouseNodeLines>,
}

impl Carried<'_> {
    /// Is the house's line open, or does it open in a moment? Asked before anything is built or sealed: an
    /// envelope that cannot leave would only use up a key. Blocking.
    pub(crate) fn ready(&self, space: &str) -> bool {
        self.lines.is_some_and(|l| l.when_open(space))
    }
}

impl Way for Carried<'_> {
    /// The line is the login; the rule only asks for one.
    fn token(&self) -> Option<String> {
        Some("house-line".into())
    }

    /// `houseLineFetch`.
    fn call(&self, route: &str, body: &str) -> Option<(u16, String)> {
        self.lines?.carry(route, body)
    }
}

pub(crate) struct Outgoing<'a> {
    way: &'a dyn Way,
    me: String,
    message: String,
}

/// When something last went or came, per `kind|house|peer` (in memory only, as the web's `lastAnswer`,
/// `lastDone`, `lastOpenAsk`, `lastReturnAsk`, `lastStateArrived` and its showings' brakes).
static LAST: Mutex<Option<HashMap<String, f64>>> = Mutex::new(None);

fn memory() -> MutexGuard<'static, Option<HashMap<String, f64>>> {
    LAST.lock().unwrap_or_else(|p| p.into_inner())
}

pub(crate) fn last(key: &str) -> Option<f64> {
    memory().as_ref()?.get(key).copied()
}

pub(crate) fn note(key: &str, at: f64) {
    memory().get_or_insert_with(HashMap::new).insert(key.into(), at);
}

/// Drops the entries of `kind` whose rest of the key does not hold.
pub(crate) fn forget_other(kind: &str, holds: impl Fn(&str) -> bool) {
    if let Some(m) = memory().as_mut() {
        m.retain(|k, _| k.strip_prefix(kind).is_none_or(&holds));
    }
}

/// Takes the entry back when it is still the one made at `at`.
fn forget(key: &str, at: f64) {
    if let Some(m) = memory().as_mut().filter(|m| m.get(key) == Some(&at)) {
        m.remove(key);
    }
}

/// An open house still without its state asks this often (`AWAITING_FOUNDER_ASK_MS`).
const AWAITING_ASK_MS: f64 = 20_000.0;
/// A return asks at most this often per house (`RETURN_ASK_GAP_MS`) …
const RETURN_ASK_GAP_MS: f64 = 30_000.0;
/// … unless the ask before stayed without an answer for so long (`RETURN_ANSWER_WAIT_MS`).
const RETURN_ANSWER_WAIT_MS: f64 = 8_000.0;
/// When it asks again after a return, until an answer arrived (`RETURN_ASK_RETRY_MS`).
const RETURN_ASK_RETRY_MS: [f64; 4] = [5_000.0, 20_000.0, 45_000.0, 90_000.0];
/// My own state is shown to the same sender once in this time (`BackfillThrottle`) …
const SHOWN_GAP_MS: f64 = 60_000.0;
/// … and a kept own field edit to a house's members once in this (`OWN_FIELDS_SHOW_GAP_MS`).
const OWN_FIELDS_SHOWN_GAP_MS: f64 = 20_000.0;

const STALL_LEDGER: &str = "aregoland_outbox_stall";
/// Since when a closing waits for a device in this run, and whether its account was asked for (7387).
const CLOSING_WAITS: &str = "closing-waits|";
const CLOSING_ASKED: &str = "closing-asked|";

pub(crate) fn text(v: &Value) -> Value {
    Value::String(v.to_string())
}

pub(crate) fn truthy(v: &Value) -> bool {
    Jv::from_value(v).truthy()
}

/// A JSON text's value as an op's argument, its members in their order.
pub(crate) fn part(v: Option<&Jv>) -> Value {
    v.map_or(Value::Null, |v| Value::String(v.text()))
}

fn sending(to: &Value, message: String, opts: Value) -> Value {
    json!({ "to": to, "message": message, "opts": opts })
}

pub(crate) fn state_for(to: &Value, space: &str) -> Value {
    json!({ "to": to, "state": space, "opts": {} })
}

/// What came of a message: `how`, whether a stored house changed, what has to be sent.
#[derive(Default)]
struct Came {
    how: String,
    changed: bool,
    send: Vec<Value>,
}

impl Came {
    fn how(how: &str) -> Came {
        Came { how: how.into(), ..Came::default() }
    }

    fn text(self) -> String {
        json!({ "how": self.how, "changed": self.changed, "send": self.send }).to_string()
    }
}

impl Host<'_> {
    /// One rule of `part` on its own: its questions are asked anew, its answer is a value.
    pub(crate) fn go(&mut self, part: &str, op: &str, args: &[(&str, Value)], act: bool) -> Result<Value, CoreFault> {
        self.answers.clear();
        let mut m: Map<String, Value> = args.iter().filter(|(_, v)| !v.is_null()).map(|(k, v)| (k.to_string(), v.clone())).collect();
        if part == "roles" {
            m.insert("clock".into(), json!(self.now().to_string()));
        }
        match self.rule(part, op, &m, act)? {
            Said::Done(v) => Ok(untext(v)),
            Said::Platform => Err(bad(format!("`{part}.{op}` has nobody to ask"))),
        }
    }

    pub(crate) fn roles(&mut self, op: &str, args: &[(&str, Value)]) -> Result<Value, CoreFault> {
        self.go("roles", op, args, false)
    }

    pub(crate) fn roles_act(&mut self, op: &str, args: &[(&str, Value)]) -> Result<Value, CoreFault> {
        self.go("roles", op, args, true)
    }

    pub(crate) fn now(&self) -> i64 {
        self.core.clock_ms()
    }

    /// The stored house, its members in their order.
    pub(crate) fn house(&self, id: &Value) -> Result<Option<Jv>, CoreFault> {
        let id = Jv::from_value(id);
        Ok(items(&self.ask(Card::House, "store", json!({ "q": "spaces" }))?).into_iter().find(|h| h.get("id") == Some(&id)))
    }

    /// `isSpaceDead(id)`, the id as JSON text; asked inside a rule, so its answers stay.
    pub(crate) fn dead(&mut self, id: &Value) -> Result<bool, CoreFault> {
        let held = std::mem::take(&mut self.answers);
        let dead = self.roles("isSpaceDead", &[("spaceId", id.clone())]);
        self.answers = held;
        Ok(dead? == json!(true))
    }

    pub(crate) fn side(&self, f: &str, args: Value) -> Result<Value, CoreFault> {
        self.side.map_or(Ok(Value::Null), |s| answered(s, f, &args))
    }

    /// The answers about this device itself and its way out.
    pub(crate) fn own(&mut self, f: &str, args: &[Value]) -> Result<Value, CoreFault> {
        let at = |i: usize| args.get(i).cloned().unwrap_or(Value::Null);
        let plain = |i: usize| untext(at(i));
        Ok(match f {
            // `hausIdentity(spaceId)` with the account's public key.
            "signer" => {
                let mut who = self.side("identity", json!([]))?;
                if !who.is_object() {
                    return Ok(Value::Null);
                }
                who["accountKeyJwk"] = self.account_jwk()?;
                text(&who)
            }
            // `founderSiblingPersona(spaceId, founderId)`.
            "sibling" => {
                let (me, founder, account) = (self.me()?, plain(1), self.account_jwk()?);
                if !truthy(&me) || !truthy(&founder) || me == founder || !truthy(&account) {
                    return Ok(json!("null"));
                }
                let id = Jv::from_value(&founder);
                let house = self.house(&plain(0))?;
                // The proof handed along goes before the stored one: the house may be gone already.
                let given = args.get(2).and_then(Value::as_str).and_then(Jv::parse).filter(Jv::truthy);
                let row = match house.as_ref().and_then(|h| h.get("members")) {
                    Some(Jv::Arr(a)) => a.iter().find(|m| m.get("deviceId") == Some(&id)).cloned(),
                    _ => None,
                };
                let mut q = json!({ "q": "persona", "me": text(&me), "account": text(&account) });
                if let Some(p) = given.as_ref().or_else(|| row.as_ref().and_then(|r| r.get("memberDevices"))) {
                    q["proof"] = json!(p.text());
                }
                self.ask(Card::Account, "founder", q)?
            }
            // `ensureAccountKeyCert`: the stored one, else signed once by the device key and kept.
            "cert" => {
                let held = self.ask(Card::Account, "cert", json!({ "q": "sig" }))?;
                if truthy(&held) {
                    return Ok(held);
                }
                let account = self.account_jwk()?;
                if !truthy(&account) {
                    return Ok(Value::Null);
                }
                let payload = self.ask(Card::Account, "cert", json!({ "q": "payload", "jwk": text(&account) }))?;
                let sig = self.side("signDevice", json!([text(&payload)]))?;
                if truthy(&sig) {
                    self.tell(Card::Account, "cert", json!({ "op": "save", "jwk": text(&account), "sig": text(&sig) }))?;
                }
                sig
            }
            "sign" => plain(0).as_str().and_then(|t| self.core.account_key_sign(t.into())).map_or(Value::Null, Value::String),
            // `ownBundleOffer(ownIdentityForDevice(id), loadLocalSignalBundle(id))`.
            "ownOffer" => {
                if plain(0) != self.me()? {
                    return Ok(Value::Null);
                }
                let (who, bundle) = (self.side("identity", json!([]))?, self.side("bundle", json!([]))?);
                let held = std::mem::take(&mut self.answers);
                let offer = self.roles("ownBundleOffer", &[("identity", text(&who)), ("bundle", text(&bundle))]);
                self.answers = held;
                match offer? {
                    Value::Null => Value::Null,
                    offer => text(&offer),
                }
            }
            "rosterOffer" => {
                let id = Jv::from_value(&plain(0));
                let list = items(&self.ask(Card::Account, "roster", json!({ "q": "list" }))?);
                let mut o = Jv::obj();
                let row = list.iter().find(|d| d.get("deviceId") == Some(&id));
                match row.map(|d| (d.get("publicKeyJwk").filter(|v| v.truthy()), d.get("signalBundle").filter(|v| v.truthy()))) {
                    Some((Some(key), Some(bundle))) => {
                        o.set("publicKeyJwk", key.clone());
                        o.set("bundle", bundle.clone());
                        Value::String(Jv::Obj(o).text())
                    }
                    _ => Value::Null,
                }
            }
            "seal" => plain(0).as_str().map_or(Ok(Value::Null), |to| self.seal(to))?,
            "fetch" => self.fetch(&plain(0)).map_or(Value::Null, |(status, text)| json!({ "status": status, "text": text })),
            "post" => {
                self.fetch(&plain(0));
                json!(true)
            }
            _ => Value::Null,
        })
    }

    /// `getAccountPublicKeyJwk()`, `null` before this device holds an account key.
    fn account_jwk(&self) -> Result<Value, CoreFault> {
        Ok(untext(self.ask(Card::Account, "accountKey", json!({ "q": "publicJwk" }))?))
    }

    /// `encryptSpaceSync`: the envelope for one recipient, `null` when there is no session to it.
    fn seal(&self, to: &str) -> Result<Value, CoreFault> {
        let (Some(out), Some(olm)) = (&self.out, self.olm) else { return Ok(Value::Null) };
        let me = json!(json!(out.me).to_string());
        if self.ask(Card::House, "line", json!({ "q": "maySealSpaceSync", "myDeviceId": me, "targetUserId": json!(to).to_string(), "answers": {} }))? != json!(true) {
            return Ok(Value::Null);
        }
        let Ok(m) = olm.encrypt(to.into(), out.message.clone().into_bytes(), self.now() as f64) else { return Ok(Value::Null) };
        let sealed = json!({ "olm_message": { "type": m.message_type, "body": crate::crypto::b64(&m.body) } });
        Ok(untext(self.ask(Card::House, "line", json!({ "q": "spaceSyncEnvelope", "myDeviceId": me, "sealed": sealed.to_string(), "answers": {} }))?))
    }

    /// One request of a rule, sent as this device with its session.
    fn fetch(&self, request: &Value) -> Option<(u16, String)> {
        let request: Value = serde_json::from_str(request.as_str()?).ok()?;
        let route = request["path"].as_str()?.trim_start_matches('/').to_string();
        let Some(Jv::Obj(body)) = request["body"].as_str().and_then(Jv::parse) else { return None };
        let fields: Vec<Value> = body.iter().map(|(k, v)| json!([k, v.to_value()])).collect();
        self.out.as_ref()?.way.call(&route, &Value::Array(fields).to_string())
    }

    /// `buildSyncPayload(space, recipient)` with this device's stores; `None`: nothing goes to this recipient.
    pub(crate) fn state(&mut self, space: &str, to: &str) -> Result<Option<String>, CoreFault> {
        let Some(house) = self.house(&json!(space))? else { return Ok(None) };
        let id = json!(space).to_string();
        let raw = self.stored("aregoland_space_image_refs")?.map_or(Value::Null, |t| text(&json!(t)));
        let images = self.roles("imgRefsLoad", &[("raw", raw), ("spaceId", json!(id))])?;
        let templates = self.roles("loadTemplatesForSpace", &[("spaceId", json!(id))])?;
        let look = untext(self.ask(Card::House, "look", json!({ "q": "appearance", "id": space }))?);
        let or_empty = |v: Value| if v.is_object() { text(&v) } else { json!("{}") };
        let args = [
            ("space", json!(house.text())),
            ("recipientId", json!(json!(to).to_string())),
            ("appearance", or_empty(look)),
            ("imageRefs", or_empty(images)),
            ("me", text(&self.me()?)),
            ("templates", text(&templates)),
            ("timetable", self.ask(Card::Circle, "timetable", json!({ "q": "bySpace", "spaceId": id }))?),
            ("holidays", self.ask(Card::Circle, "school", json!({ "q": "holidaysBySpace", "spaceId": id }))?),
            ("configs", self.ask(Card::Circle, "school", json!({ "q": "configsBySpace", "spaceId": id }))?),
            ("version", self.tell(Card::App, "gossip", json!({ "op": "versionGet", "a": json!({ "s": space }).to_string() }))?),
        ];
        self.answers.clear();
        let args: Map<String, Value> = args.into_iter().filter(|(_, v)| !v.is_null()).map(|(k, v)| (k.to_string(), v)).collect();
        let Said::Done(Value::String(built)) = self.rule("sync", "buildSyncPayload", &args, false)? else { return Ok(None) };
        let Some(Jv::Obj(mut o)) = Jv::parse(&built) else { return Ok(None) };
        // 6553: a house on MLS says so to its members (a guest's payload carries no `removedMembers`).
        if house.get("encryptionProtocol").is_some_and(|p| p.is_str("mls")) && o.get("removedMembers").is_some() {
            o.set("encryptionProtocol", Jv::s("mls"));
        }
        Ok(Some(Jv::Obj(o).text()))
    }

    pub(crate) fn stored(&self, key: &str) -> Result<Option<String>, CoreFault> {
        let Some(key) = LocalKey::known(key) else { return Ok(None) };
        Ok(self.core.store().get(&key)?.and_then(|b| String::from_utf8(b).ok()))
    }

    /// The stall ledger of this device (`aregoland_outbox_stall`, card 0.80); natively only closings wait by it.
    fn stall_ledger(&self) -> Result<Option<String>, CoreFault> {
        self.stored(STALL_LEDGER)
    }

    fn stall_write(&self, write: stall::Write) -> Result<(), CoreFault> {
        let (Some(text), Some(key)) = (write, LocalKey::known(STALL_LEDGER)) else { return Ok(()) };
        match text {
            Some(t) => self.core.store().put(&key, t.as_bytes())?,
            None => self.core.store().remove(&key)?,
        };
        Ok(())
    }

    /// 7387 (`checkStalledOutboxAccounts` for the closings): who waited 30 days leaves every death's outbox —
    /// once it also waited ten minutes in this run. Answers whose account to ask the server for.
    fn closings_checked(&mut self) -> Result<Vec<String>, CoreFault> {
        let waiting = self.roles("deathWaiting", &[])?;
        let closings: Vec<(String, Option<f64>)> = waiting.as_array().into_iter().flatten().filter_map(|w| Some((w["peer"].as_str()?.to_string(), w["waited"].as_f64()))).collect();
        let ledger = self.stall_ledger()?;
        forget_other(CLOSING_WAITS, |p| closings.iter().any(|(c, _)| c == p));
        if closings.is_empty() && ledger.is_none() {
            return Ok(Vec::new());
        }
        let now = self.now() as f64;
        let facts: Vec<stall::Facts> = closings
            .iter()
            .map(|(peer, waited)| stall::Facts { peer, seen: None, deleted: false, asked: last(&format!("{CLOSING_ASKED}{peer}")).is_some(), waited: *waited })
            .collect();
        let plan = stall::plan(ledger.as_deref(), &facts, now);
        self.stall_write(plan.write)?;
        for (peer, _) in &closings {
            let key = format!("{CLOSING_WAITS}{peer}");
            if last(&key).is_none() {
                note(&key, now);
            }
        }
        let over: Vec<&String> = plan.give_up.iter().filter(|p| last(&format!("{CLOSING_WAITS}{p}")).is_some_and(|at| now - at >= stall::GIVE_UP_SESSION_GRACE_MS)).collect();
        if !over.is_empty() {
            self.roles_act("endDeathDeliveries", &[("devices", text(&json!(over)))])?;
        }
        Ok(plan.ask)
    }

    /// 7387: does the account of `peer` still exist? Only a clear 410 ends what waits for it. Blocking.
    fn closing_account_gone(&mut self, peer: &str, session: &ServerSession) -> Result<bool, CoreFault> {
        note(&format!("{CLOSING_ASKED}{peer}"), self.now() as f64);
        if peer.is_empty() || !peer.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') {
            return Ok(false);
        }
        let status = session.raw(&json!({ "method": "GET", "path": format!("/whoami/{peer}"), "headers": [], "body": "" }).to_string()).map(|(s, _)| i64::from(s));
        let done = stall::checked(&self.stall_ledger()?.unwrap_or_default(), peer, self.now() as f64, status);
        self.stall_write(done.write)?;
        if done.gone {
            self.roles_act("endDeathDeliveries", &[("devices", text(&json!([peer])))])?;
        }
        Ok(done.gone)
    }

    /// The deaths still owed to somebody, of one house or all (`flushSpaceDeaths`).
    fn deaths(&mut self, only: Option<&str>) -> Result<Vec<Value>, CoreFault> {
        let list = self.roles("deathDeliveries", &[("onlySpaceId", only.map_or(Value::Null, |s| json!(json!(s).to_string())))])?;
        let mut out = Vec::new();
        for d in list.as_array().into_iter().flatten() {
            for to in d["pending"].as_array().into_iter().flatten() {
                out.push(death_to(to, &d["spaceId"], &d["death"]));
            }
        }
        Ok(out)
    }

    /// `answerWithSpaceDeath` for a dead house, `answerWithSpaceRemoval` for a proven removed peer:
    /// what the peer is told instead of being heard. `None`: neither.
    fn instead(&mut self, space: &str, peer: &str) -> Result<Option<Came>, CoreFault> {
        let (id, who) = (json!(json!(space).to_string()), json!(json!(peer).to_string()));
        if self.dead(&id)? {
            let mut came = Came::how("closed-here");
            let death = self.roles("answerWithSpaceDeath", &[("peerDeviceId", who), ("spaceId", id)])?;
            if truthy(&death) {
                came.send.push(death_to(&json!(peer), &json!(space), &death));
            }
            return Ok(Some(came));
        }
        let removal = self.roles_act("currentSpaceRemoval", &[("spaceId", id), ("deviceId", who)])?;
        if !truthy(&removal) {
            return Ok(None);
        }
        let mut came = Came::how("removed-here");
        let (key, now) = (format!("removal|{space}|{peer}"), self.now() as f64);
        let prev = last(&key);
        if self.roles("removalAnswerDue", &[("prev", prev.map_or(Value::Null, |p| json!(p.to_string()))), ("now", json!(now.to_string()))])? == json!(true) {
            note(&key, now);
            came.send.push(removal_to(&json!(peer), &removal));
        }
        Ok(Some(came))
    }

    fn message(&mut self, space: &str, sender: &str, me: &str, notice: bool, report: bool, message: &str) -> Result<Came, CoreFault> {
        let Some(m) = Jv::parse(message) else { return Err(bad("the message is no JSON")) };
        let (msg, id, who, mine) = (json!(message), json!(json!(space).to_string()), json!(json!(sender).to_string()), json!(json!(me).to_string()));
        let is = |k: &str| m.get("kind").is_some_and(|v| v.is_str(k));
        let mut kind = |op: &str, arg: &str| self.roles(op, &[(arg, msg.clone())]).map(|v| v == json!(true));
        let death = is("space-death") && kind("isSpaceDeathMessage", "payload")?;
        let removal = is("space-removal") && kind("isSpaceRemovalMessage", "payload")?;
        let leave = is("space-leave") && kind("isSpaceLeaveMessage", "p")?;
        let ask = crate::cards::app::sender_key_ask::is_ask(Some(&m));
        // 2961an/2961ax: a mark passed a block on the server; out of a marked packet only what it stands for is taken.
        if (notice && !death && !removal) || (report && !leave && !ask) {
            return Ok(Came::how("refused: under a mark"));
        }
        if death {
            let out = self.roles_act("applyIncomingSpaceDeath", &[("message", msg.clone()), ("expectedSpaceId", id.clone()), ("myDeviceId", mine), ("senderDeviceId", who)])?;
            let mut came = Came::how(if out["ret"] == json!(true) { "closed" } else { "closing: nothing new" });
            came.changed = out["ret"] == json!(true);
            for e in out["events"].as_array().into_iter().flatten() {
                match e.as_str() {
                    Some("ack") => came.send.push(sending(&json!(sender), json!({ "kind": "space-death-ack", "space_id": space }).to_string(), json!({ "allowDead": true }))),
                    Some("flush") => came.send.extend(self.deaths(Some(space))?),
                    _ => {}
                }
            }
            // 4195: the answer to my leave of a house its founder closed — nobody applies it any more.
            let parked = self.roles("leaveDeathFor", &[("msg", msg), ("envelopeSpaceId", id.clone())])?;
            if parked.is_object() {
                let expected = json!({ "spaceId": space, "founderId": parked["founderId"] });
                if self.roles("verifySpaceDeath", &[("death", part(m.get("death"))), ("expected", text(&expected))])? == json!(true) {
                    self.roles_act("dropPendingLeave", &[("spaceId", id)])?;
                }
            }
            return Ok(came);
        }
        if is("space-death-ack") {
            self.roles_act("applyIncomingSpaceDeathAck", &[("message", msg), ("expectedSpaceId", id), ("senderDeviceId", who)])?;
            // 7387: it is there — its clock and a given-up mark go.
            self.stall_write(stall::answered(self.stall_ledger()?.as_deref(), sender))?;
            return Ok(Came::how("closing acknowledged"));
        }
        if removal {
            let out = self.roles_act("applyIncomingSpaceRemoval", &[("message", msg), ("expectedSpaceId", id), ("myDeviceId", mine), ("senderDeviceId", who)])?;
            let how = out.as_str().unwrap_or("ignored").to_string();
            let mut came = Came::how(&format!("removal {how}"));
            if how == "purged" {
                self.clear(space, true)?;
                came.changed = true;
            }
            return Ok(came);
        }
        if leave {
            if self.dead(&id)? {
                return Ok(self.instead(space, sender)?.unwrap_or_else(|| Came::how("leave ignored")));
            }
            return self.leave(space, sender, me, &m, message);
        }
        if is("space-leave-done") {
            let taken = self.roles_act("applyIncomingSpaceLeaveDone", &[("msg", msg), ("envelopeSpaceId", id), ("senderDeviceId", who)])?;
            return Ok(Came::how(if taken == json!(true) { "leave answered" } else { "leave answer not taken" }));
        }
        if let Some(came) = self.instead(space, sender)? {
            return Ok(came);
        }
        if m.get("kind").is_none() {
            return Ok(Came::how("state"));
        }
        // 2114d: who asks is the envelope's proven sender, the house the envelope's.
        if ask {
            return Ok(match self.key_ask(space, sender, me, &m)? {
                Ok(channel) => {
                    let mut came = Came::how("key asked");
                    came.send.push(json!({ "to": sender, "key": channel }));
                    came
                }
                Err(why) => Came::how(&format!("key asked, not given: {why}")),
            });
        }
        let mut came = Came::how("taken");
        if is("space-wake-pref") {
            came.changed = self.go("line", "applyIncomingWakePref", &[("payload", msg), ("senderDeviceId", who)], true)? == json!(true);
        } else if is("space-member-al-id") {
            let w = self.roles_act("applyIncomingMemberAlId", &[("payload", msg), ("senderDeviceId", who), ("me", mine)])?;
            came.changed = w["changed"] == json!(true);
            // 1246: at once at the contact too — the sender itself says it.
            if w["adopt"].is_array() {
                self.roles("adoptRosterAlIdsIntoContacts", &[("members", text(&w["adopt"])), ("opts", text(&json!({ "authenticatedSender": sender })))])?;
            }
        } else if is("space-member-name") {
            came.changed = self.roles_act("applyIncomingMemberName", &[("payload", msg), ("senderDeviceId", who), ("me", mine)])?["changed"] == json!(true);
        } else if is("space-member-seen") {
            // 6177: gone; an older device's is dropped unread.
        } else {
            came.how = "not taken here yet".into();
        }
        Ok(came)
    }

    /// `applyIncomingSpaceLeave` on a device that may remove members; the roster decides who that is.
    fn leave(&mut self, space: &str, sender: &str, me: &str, m: &Jv, message: &str) -> Result<Came, CoreFault> {
        let now = self.now();
        let clock = json!(now.to_string());
        let asked = [("msg", json!(message)), ("envelopeSpaceId", json!(json!(space).to_string())), ("senderDeviceId", json!(json!(sender).to_string())), ("now", clock.clone())];
        self.answers.clear();
        let mut args: Map<String, Value> = asked.into_iter().map(|(k, v)| (k.to_string(), v)).collect();
        args.insert("clock".into(), clock.clone());
        let Said::Done(Value::String(decided)) = self.rule("roles", "decideIncomingSpaceLeave", &args, false)? else { return Err(bad("a leave has nobody to ask")) };
        // Read as it crossed: the house keeps the order of its members.
        let d = Jv::parse(&decided).ok_or_else(|| bad("a leave without a decision"))?;
        let result = d.get("result").and_then(|r| r.to_value().as_str().map(String::from)).unwrap_or_default();
        let mut came = Came::how(&format!("leave {result}"));
        if result == "apply" {
            let houses = d.get("spaces").map(Jv::to_value).unwrap_or(Value::Null);
            if !matches!(self.tell(Card::House, "store", json!({ "op": "save", "spaces": houses }))?, Value::Bool(true)) {
                came.how = "leave not stored".into();
                return Ok(came);
            }
            came.changed = true;
            self.after_leave(space, me, &d, &mut came)?;
        }
        if result == "apply" || result == "confirmed-again" {
            let key = format!("leave|{space}|{sender}");
            let prev = last(&key);
            let done = self.roles("leaveDoneAnswer", &[("leave", part(m.get("leave"))), ("prev", prev.map_or(Value::Null, |p| json!(p.to_string()))), ("now", clock)])?;
            if truthy(&done) {
                note(&key, now as f64);
                came.send.push(sending(&json!(sender), done.to_string(), json!({ "noFanout": true })));
            }
        }
        Ok(came)
    }

    /// What follows an applied leave: the version, the new roster to those who stay, the signed notice for
    /// the leaver's other devices, fresh channel keys. The reader list and MLS follow with the native house chat.
    fn after_leave(&mut self, space: &str, me: &str, d: &Jv, came: &mut Came) -> Result<(), CoreFault> {
        let (updated, row, mine) = (d.get("updated"), d.get("leftRow"), d.get("myRow"));
        let mut siblings = untext(self.ask(Card::Account, "roster", json!({ "q": "list" }))?);
        siblings = siblings.as_array().map_or(json!([]), |a| a.iter().map(|x| x["deviceId"].clone()).filter(|x| x.is_string()).collect());
        let founder = self.ask(Card::Account, "founder", json!({ "q": "isDevice", "space": part(updated), "me": json!(me).to_string(), "siblings": siblings.to_string() }))?;
        let after = self.roles("leaveAfterApplied", &[("updated", part(updated)), ("me", json!(json!(me).to_string())), ("founderDevice", text(&founder)), ("myRow", part(mine))])?;
        self.tell(Card::App, "gossip", json!({ "op": "versionIncrement", "a": json!({ "s": space, "by": me, "role": after["myRole"] }).to_string() }))?;
        for to in after["rosterTo"].as_array().into_iter().flatten() {
            came.send.push(state_for(to, space));
        }
        let left = row.and_then(|r| r.get("deviceId")).map_or(Value::Null, Jv::to_value);
        let mut args = Jv::obj();
        args.set("spaceId", Jv::s(space));
        args.set("removedDeviceId", Jv::from_value(&left));
        args.set("founderId", updated.and_then(|u| u.get("founderId")).cloned().unwrap_or(Jv::Null));
        args.set("myGrant", mine.and_then(|r| r.get("roleGrant")).cloned().unwrap_or(Jv::Null));
        args.set("allowTouch", Jv::Bool(false));
        // Kept and sent as it was signed, its members in that order.
        let removal = self.roles("createSpaceRemoval", &[("args", json!(Jv::Obj(args).text()))])?;
        if !truthy(&removal) {
            came.send.push(json!({ "keys": "rotate" }));
            return Ok(());
        }
        self.roles_act("rememberSpaceRemoval", &[("removal", text(&removal))])?;
        let mut devices: Vec<Value> = vec![left];
        if let Some(Jv::Arr(list)) = row.and_then(|r| r.get("memberDevices")).and_then(|p| p.get("devices")) {
            devices.extend(list.iter().filter_map(|x| x.get("deviceId")).map(Jv::to_value));
        }
        let to = self.roles("removalTargets", &[("removal", text(&removal)), ("members", part(updated.and_then(|u| u.get("members")))), ("myDeviceId", json!(json!(me).to_string())), ("removedDevices", text(&json!(devices)))])?;
        for t in to.as_array().into_iter().flatten() {
            came.send.push(removal_to(t, &removal));
        }
        came.send.push(json!({ "keys": "rotate" }));
        Ok(())
    }

    /// `purgeSpaceData(spaceId)`: the house off the list, the guard against its return, then every store that names it.
    pub(crate) fn clear(&mut self, space: &str, guard: bool) -> Result<(), CoreFault> {
        let id = json!(json!(space).to_string());
        let houses = items(&self.ask(Card::House, "store", json!({ "q": "spaces" }))?);
        let key = Jv::s(space);
        let house = houses.iter().find(|h| h.get("id") == Some(&key)).cloned();
        // A leave or the house's death may still have to go out after all of this (5530w).
        if let Some(h) = &house {
            self.keep_left_line(space, h)?;
        }
        self.forget_shut(space)?;
        let steps = self.roles("purgeAfter", &[("keepDeletedMarker", json!(guard.to_string()))])?;
        if steps["markDeleted"] == json!(true) {
            self.roles_act("markSpaceDeleted", &[("spaceId", id.clone())])?;
        }
        if house.is_some() {
            let rest: Vec<Jv> = houses.into_iter().filter(|h| h.get("id") != Some(&key)).collect();
            self.tell(Card::House, "store", json!({ "op": "save", "spaces": Jv::Arr(rest).text() }))?;
        }
        let reads = self.roles("purgeReads", &[("spaceId", id.clone())])?;
        let store = self.core.store();
        let (mut raws, mut listed) = (Jv::obj(), Jv::obj());
        let read = |name: &str, raws: &mut crate::js::JsObject<Jv>| -> Result<(), CoreFault> {
            raws.set(name, self.stored(name)?.map_or(Jv::Null, |t| Jv::s(&t)));
            Ok(())
        };
        for k in reads["keys"].as_array().into_iter().flatten().filter_map(Value::as_str) {
            read(k, &mut raws)?;
        }
        for prefix in reads["prefixes"].as_array().into_iter().flatten().filter_map(Value::as_str) {
            let mut names = std::collections::BTreeSet::new();
            for f in ALL_FAMILIES.iter().filter(|f| f.prefix().starts_with(prefix) || prefix.starts_with(f.prefix())) {
                names.extend(store.members(f)?.into_iter().map(|k| k.name().to_string()).filter(|n| n.starts_with(prefix)));
            }
            for n in &names {
                read(n, &mut raws)?;
            }
            listed.set(prefix, Jv::Arr(names.iter().map(|n| Jv::s(n)).collect()));
        }
        let plan = self.roles("purgePlan", &[("spaceId", id.clone()), ("space", part(house.as_ref())), ("raws", json!(Jv::Obj(raws).text())), ("listed", json!(Jv::Obj(listed).text()))])?;
        for a in plan["actions"].as_array().into_iter().flatten() {
            // A key the core does not know was never written by a native app.
            let Some(key) = a["key"].as_str().and_then(LocalKey::known) else { continue };
            match a["text"].as_str() {
                Some(t) => store.put(&key, t.as_bytes())?,
                None => store.remove(&key)?,
            }
        }
        for medium in plan["mediaIds"].as_array().into_iter().flatten().filter_map(Value::as_str) {
            // The history is gone either way; a file that will not go now is an orphan like any other.
            let _ = self.core.media_drop(medium.into());
        }
        let channels = plan["channelIds"].as_array().cloned().unwrap_or_default();
        if !channels.is_empty() {
            self.roles_act("forgetChannelRead", &[("channelIds", text(&json!(channels)))])?;
            for c in channels.iter().filter_map(Value::as_str) {
                if let Some(k) = LocalKey::known(&format!("aregoland_draft:space-chat:{c}")) {
                    store.remove(&k)?;
                }
            }
        }
        for step in steps["after"].as_array().into_iter().flatten().filter_map(Value::as_str) {
            self.clear_step(step, space, &id)?;
        }
        Ok(())
    }

    /// One store beside the plan, by the name `purgeAfter` gives it.
    fn clear_step(&mut self, step: &str, space: &str, id: &Value) -> Result<(), CoreFault> {
        match step {
            "customEmojis" => {
                self.tell(Card::House, "emojis", json!({ "op": "replace", "spaceId": space, "list": "[]" }))?;
            }
            "imageRefs" => {
                let raw = self.stored("aregoland_space_image_refs")?.map_or(Value::Null, |t| text(&json!(t)));
                let next = self.roles("imgRefsClear", &[("raw", raw), ("spaceId", id.clone())])?;
                if let (Some(t), Some(k)) = (next.as_str(), LocalKey::known("aregoland_space_image_refs")) {
                    self.core.store().put(&k, t.as_bytes())?;
                }
            }
            "forcedAlIdNotice" => {
                self.tell(Card::Account, "alIdForced", json!({ "op": "spaceForget", "spaceId": space }))?;
            }
            "anchorFailure" => {
                self.roles_act("clearSpaceAnchorFailure", &[("spaceId", id.clone())])?;
            }
            "joinWish" => {
                self.roles_act("removeSpaceJoinWish", &[("spaceId", id.clone())])?;
            }
            "founderGone" => {
                self.roles_act("clearFounderGone", &[("spaceId", id.clone())])?;
            }
            "houseOrders" => {
                let me = self.me()?;
                let queue = |h: &Self, mut a: Value| {
                    a["me"] = me.clone();
                    h.tell(Card::App, "delivery", a).map(|d| untext(d)["ret"].clone())
                };
                let waiting = untext(queue(self, json!({ "op": "qOfFamily", "family": "house" }))?);
                let leaving = untext(self.ask(Card::App, "delivery", json!({ "q": "circleSpace", "orders": waiting.to_string(), "spaceId": space }))?);
                for row in leaving.as_array().into_iter().flatten() {
                    queue(self, json!({ "op": "qRemove", "target": row[0], "receipts": row[1] }))?;
                }
                queue(self, json!({ "op": "qFlush" }))?;
                self.tell(Card::Circle, "points", json!({ "op": "dropScope", "scope": format!("house:{space}") }))?;
                self.forget_points_of(space)?;
            }
            // The native app has no such store yet: the history it could not read, the MLS records and
            // epoch secrets, the cloud's folder keys, delegations and vault. Each comes with its own step.
            _ => {}
        }
        Ok(())
    }

    fn ask_founder(&mut self, space: &str, me: &str, cause: &str, way: &Carried<'_>) -> Result<Value, CoreFault> {
        let none = json!({ "asked": false, "taken": false });
        let Some(house) = self.house(&json!(space))? else { return Ok(none) };
        let Some(founder) = house.get("founderId").filter(|f| f.truthy()).map(Jv::to_value) else { return Ok(none) };
        if founder == json!(me) {
            return Ok(none);
        }
        let now = self.now() as f64;
        let (open, back, arrived) = (format!("ask|{space}"), format!("return|{space}"), last(&format!("arrived|{space}")));
        let since = format!("back|{space}");
        // 2957cl: just let in — the founder's own send after his yes may have missed this device; one ask if none came since.
        if cause == "joined" {
            let due = last(&format!("joined|{space}")).is_some_and(|at| arrived.is_none_or(|a| a < at));
            let taken = due && self.request_state(space, &founder, me, way)?;
            return Ok(json!({ "asked": due, "taken": taken }));
        }
        let stump = self.go("sync", "spaceAwaitsFounder", &[("space", json!(house.text())), ("myDeviceId", text(&json!(me)))], false)? == json!(true);
        let version = untext(self.tell(Card::App, "gossip", json!({ "op": "versionGet", "a": json!({ "s": space }).to_string() }))?);
        // `houseStateMissing`: no version stored and none arrived in this run.
        if stump || (arrived.is_none() && version["version"].as_f64().is_none_or(|v| v <= 0.0)) {
            let taken = self.request_state(space, &founder, me, way)?;
            return Ok(json!({ "asked": true, "taken": taken, "next": AWAITING_ASK_MS }));
        }
        if cause == "back" {
            if let Some(m) = memory().as_mut() {
                m.remove(&open);
            }
            note(&since, now);
        }
        // The return this house is still waiting for, and how long already.
        let waited = last(&since).filter(|s| arrived.is_none_or(|a| a < *s)).map(|s| now - s);
        let due = match waited {
            // Only an ask whose answer arrived, or one younger than the wait for it, holds the gap.
            Some(_) => {
                let held = last(&back).is_some_and(|at| now - at < RETURN_ASK_GAP_MS && (now - at < RETURN_ANSWER_WAIT_MS || arrived.is_some_and(|a| a >= at)));
                if !held {
                    forget(&open, last(&open).unwrap_or(now));
                }
                !held
            }
            None => true,
        } && self.go("server", "askHouseStateOnOpen", &[
            ("at", json!(now.to_string())), ("spaceId", text(&json!(space))), ("founderId", text(&founder)), ("now", json!(now.to_string())),
            ("last", last(&open).map_or(Value::Null, |l| json!(l.to_string()))),
        ], false)? == json!(true);
        let mut taken = false;
        if due {
            note(&open, now);
            note(&back, now);
            taken = self.request_state(space, &founder, me, way)?;
            if !taken {
                // An ask that did not go out holds nothing.
                forget(&open, now);
                forget(&back, now);
            }
        }
        let next = waited.and_then(|w| RETURN_ASK_RETRY_MS.iter().find(|ms| **ms > w).map(|ms| ms - w));
        Ok(json!({ "asked": due, "taken": taken, "next": next }))
    }

    /// `requestSpaceSyncFromFounder`: whether the house's line took the ask.
    fn request_state(&mut self, space: &str, founder: &Value, me: &str, way: &Carried<'_>) -> Result<bool, CoreFault> {
        let args = [
            ("at", json!(self.now().to_string())),
            ("token", way.token().map_or(Value::Null, |t| text(&json!(t)))),
            ("spaceId", text(&json!(space))),
            ("founderId", text(founder)),
            ("requesterId", text(&json!(me))),
        ];
        let mut h = Host { core: self.core, olm: None, answers: Map::new(), need: Vec::new(), side: self.side, out: Some(Outgoing { way, me: me.into(), message: String::new() }) };
        Ok(h.go("server", "requestSpaceSyncFromFounder", &args, false)? == json!(true))
    }

    pub(crate) fn send(&mut self, space: &str, item: &Value, me: &str, way: &Carried<'_>) -> Result<Value, CoreFault> {
        if let Some(done) = self.key_sending(space, item, me, way)? {
            return Ok(done);
        }
        let to = item["to"].as_str().unwrap_or_default();
        if item["askAccount"] == json!(true) && self.closing_account_gone(to, way.session)? {
            return Ok(json!({ "ok": false, "reason": "gone" }));
        }
        let done = if way.ready(space) {
            let message = match item["message"].as_str() {
                Some(m) => m.to_string(),
                None => match self.state(space, to)? {
                    Some(s) => s,
                    // 1274: silence — not an empty state and no word that there is one.
                    None => return Ok(json!({ "ok": false, "reason": "silent" })),
                },
            };
            self.sealed_out(space, to, message, &item["opts"], me, way)?
        } else {
            json!({ "ok": false, "reason": "network" })
        };
        let then = &item[if done["ok"] == json!(true) { "done" } else { "undo" }];
        if let Some(op) = then["op"].as_str() {
            let args: Vec<(&str, Value)> = then["args"].as_object().into_iter().flatten().map(|(k, v)| (k.as_str(), v.clone())).collect();
            self.roles_act(op, &args)?;
        }
        Ok(done)
    }

    /// `sendSpaceSync` of one text.
    fn sealed_out(&mut self, space: &str, to: &str, message: String, opts: &Value, me: &str, way: &Carried<'_>) -> Result<Value, CoreFault> {
        let args = [
            ("at", json!(self.now().to_string())),
            ("token", way.token().map_or(Value::Null, |t| text(&json!(t)))),
            ("spaceId", text(&json!(space))),
            ("targetUserId", text(&json!(to))),
            ("opts", text(opts)),
            ("myId", text(&json!(me))),
        ];
        let mut h = Host { core: self.core, olm: self.olm, answers: Map::new(), need: Vec::new(), side: self.side, out: Some(Outgoing { way, me: me.into(), message }) };
        h.go("server", "sendSpaceSync", &args, false)
    }
}

fn death_to(to: &Value, space: &Value, death: &Value) -> Value {
    // 2961an: as a notice, so it also reaches a member the house had banned.
    sending(to, json!({ "kind": "space-death", "space_id": space, "death": death }).to_string(), json!({ "allowDead": true, "notice": true }))
}

fn removal_to(to: &Value, removal: &Value) -> Value {
    sending(to, json!({ "kind": "space-removal", "space_id": removal["space_id"], "removal": removal }).to_string(), json!({ "notice": true }))
}

pub(crate) fn host<'a>(core: &'a AppCore, olm: Option<&'a PeerOlm>, side: &'a dyn HouseSide) -> Host<'a> {
    Host { core, olm, answers: Map::new(), need: Vec::new(), side: Some(side), out: None }
}

#[uniffi::export]
impl AppCore {
    /// One opened envelope of the house `space_id` (the envelope's, never the
    /// message's) from `sender` (the id its session proves). `notice`,
    /// `report`: the marks it came under. The answer is `{how, changed,
    /// send}`; `how: "state"` leaves the text to `applyHouseSync`.
    #[allow(clippy::too_many_arguments)]
    pub fn house_message(&self, space_id: String, sender: String, me: String, notice: bool, report: bool, message: String, olm: Option<Arc<PeerOlm>>, side: Box<dyn HouseSide>) -> Result<String, CoreFault> {
        Ok(host(self, olm.as_deref(), side.as_ref()).message(&space_id, &sender, &me, notice, report, &message)?.text())
    }

    /// A member's `space_sync_request`: the state as this member may have it, a
    /// closed house's death, a removed member's removal (`{how, changed, send}`).
    pub fn house_asked(&self, space_id: String, requester: String, side: Box<dyn HouseSide>) -> Result<String, CoreFault> {
        let mut h = host(self, None, side.as_ref());
        let mut came = match h.instead(&space_id, &requester)? {
            Some(came) => came,
            None => Came::how("asked"),
        };
        if came.how == "asked" && h.house(&json!(space_id))?.is_some() {
            came.send.push(state_for(&json!(requester), &space_id));
        }
        Ok(came.text())
    }

    /// What is still owed of a house gone here: its closing to its members, my
    /// leave to those who take me out — a list of sendings.
    pub fn house_owed(&self, side: Box<dyn HouseSide>) -> Result<String, CoreFault> {
        let mut h = host(self, None, side.as_ref());
        let mut ask = h.closings_checked()?;
        let mut out = h.deaths(None)?;
        for one in &mut out {
            // One question per device, with its first sending.
            if let Some(i) = ask.iter().position(|p| one["to"] == json!(p)) {
                ask.swap_remove(i);
                one["askAccount"] = json!(true);
            }
        }
        out.extend(h.leaves_owed()?);
        Ok(Value::Array(out).to_string())
    }

    /// Whom the applied state `outcome` (`applyHouseSync`'s answer) shows this
    /// device's own, as a list of sendings; also notes that a state arrived.
    pub fn house_shown(&self, space_id: String, outcome: String) -> Result<String, CoreFault> {
        let out = object(&outcome, "the outcome")?;
        let now = self.clock_ms() as f64;
        if out.get("how").and_then(Value::as_str).is_some_and(|h| h != "refused") {
            note(&format!("arrived|{space_id}"), now);
        }
        let due = |key: String, gap: f64| {
            let free = last(&key).is_none_or(|at| now - at >= gap);
            if free {
                note(&key, now);
            }
            free
        };
        let mut to: Vec<&Value> = Vec::new();
        for s in out.get("send").and_then(Value::as_array).into_iter().flatten() {
            let why = s["why"].as_str().unwrap_or_default();
            let all = s["to"].as_array().map(Vec::as_slice).unwrap_or_default();
            if why == "ownFields" && !all.is_empty() && !due(format!("shown|{space_id}"), OWN_FIELDS_SHOWN_GAP_MS) {
                continue;
            }
            for one in all {
                let peer = one.as_str().unwrap_or_default();
                if !peer.is_empty() && !to.contains(&one) && (why == "ownFields" || due(format!("shown|{space_id}|{peer}|{why}"), SHOWN_GAP_MS)) {
                    to.push(one);
                }
            }
        }
        Ok(Value::Array(to.into_iter().map(|t| state_for(t, &space_id)).collect()).to_string())
    }

    /// An opened house hears what it does not have of me: my wake wish (the
    /// house's own setting here, `getRoomFloatingSettings`) and my AL-ID (1101a).
    pub fn house_opened(&self, space_id: String, me: String, side: Box<dyn HouseSide>) -> Result<String, CoreFault> {
        let mut h = host(self, None, side.as_ref());
        let (id, mine) = (text(&json!(space_id)), text(&json!(me)));
        let mut came = Came::how("opened");
        let mine_here = untext(h.ask(Card::People, "menschen", json!({ "q": "room", "id": space_id }))?);
        let wake = h.go("line", "reassertSpaceWakePref", &[("spaceId", id.clone()), ("localPref", text(&mine_here["notifications"]))], true)?;
        if wake.is_object() {
            came.changed = true;
            for to in untext(wake["targets"].clone()).as_array().into_iter().flatten() {
                came.send.push(sending(to, wake["message"].as_str().unwrap_or("null").into(), json!({})));
            }
        }
        let al_id = h.ask(Card::Account, "identity", json!({ "q": "alId" }))?;
        let w = h.roles_act("publishSpaceAlId", &[("spaceId", id.clone()), ("me", mine.clone()), ("alId", text(&al_id))])?;
        came.changed |= w["changed"] == json!(true);
        let r = &w["ret"];
        if r["message"].is_object() && r["announcedTo"].is_string() && r["prev"].is_object() {
            let mut item = sending(&r["announcedTo"], r["message"].to_string(), json!({}));
            // 2945: not told — the stamp goes back, so the next opening tries again.
            item["undo"] = json!({ "op": "rollBackAlId", "args": { "spaceId": id, "deviceId": mine, "stamp": text(&r["prev"]["stamp"]), "prev": text(&r["prev"]["prev"]) } });
            came.send.push(item);
        }
        Ok(came.text())
    }

    /// One sending, sealed and put on the house's line in `lines`: `{ok,
    /// reason?, status?}` — `network` without an open line. `session` reads
    /// the node list, nothing of the house goes there. Blocking: off the main thread.
    #[allow(clippy::too_many_arguments)]
    pub fn house_send(&self, space_id: String, sending: String, me: String, session: Arc<ServerSession>, lines: Option<Arc<HouseNodeLines>>, olm: Option<Arc<PeerOlm>>, side: Box<dyn HouseSide>) -> Result<String, CoreFault> {
        let item = Value::Object(object(&sending, "the sending")?);
        Ok(host(self, olm.as_deref(), side.as_ref()).send(&space_id, &item, &me, &Carried { session: session.as_ref(), lines: lines.as_deref() })?.to_string())
    }

    /// An open house asks its founder for its state, when an ask is due:
    /// `cause` is `open` (the house opens, or the time named by the answer
    /// before has come) or `back` (the house's line is up again — what
    /// was sent meanwhile is lost) or
    /// `joined` (a moment after the yes to my joining). The
    /// answer is `{asked, taken, next?}`: `next` are the milliseconds after
    /// which the page calls again with `open`, while it stands. Blocking.
    pub fn house_ask(&self, space_id: String, me: String, cause: String, session: Arc<ServerSession>, lines: Option<Arc<HouseNodeLines>>, side: Box<dyn HouseSide>) -> Result<String, CoreFault> {
        Ok(host(self, None, side.as_ref()).ask_founder(&space_id, &me, &cause, &Carried { session: session.as_ref(), lines: lines.as_deref() })?.to_string())
    }

    /// Clears the house from this device (`purgeSpaceData`); it does not come back with a member's next state.
    pub fn house_clear(&self, space_id: String, side: Box<dyn HouseSide>) -> Result<(), CoreFault> {
        host(self, None, side.as_ref()).clear(&space_id, true)
    }
}
