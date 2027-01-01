//! Card 6's questions answered inside the core, for the native apps (4478cw;
//! card 6 6.23 „Native", 6.141). A house rule that needs another card — a
//! signature chain, a retired key, the guardians of a child, the folder
//! rules' signatures — answers `{"need": [...]}`; on the web `house-core.ts`
//! and its callers ask the other card and call again. Here one call does it
//! for every native app: [`AppCore::house_run`] asks, answers and asks again
//! until the rule is done.
//!
//! No rule stands here: an answer is the other card's, by its name. What only
//! the platform knows (`alId`: NFC of a non-ASCII AL-ID; `dateParse` of a
//! stamp that is no ISO text; `collate`) goes back to the app as
//! `{"need": [...], "answers": {...}}`; it adds its answers and calls again.
//! Done is `{"ret": value}`.
//!
//! [`AppCore::house_follow`] stores what a received house state names for
//! other cards ([`crate::cards::house::sync::apply`]) — the version counts as
//! seen from then on, so a state never brings it a second time.

use std::sync::Arc;

use serde_json::{json, Map, Value};

use crate::doors::families;
use crate::ffi::{AppCore, CoreFault};
use crate::ffi_house_line::{answered, HouseSide, Outgoing};
use crate::ffi_peer::PeerOlm;
use crate::jsv::jv::Jv;
use crate::viewmodel::Card;

/// Rounds one rule may ask before it counts as stuck.
const MAX_ROUNDS: usize = 256;

pub(crate) fn bad(detail: impl std::fmt::Display) -> CoreFault {
    CoreFault::Format { detail: format!("house: {detail}") }
}

pub(crate) fn parse(text: &str, what: &str) -> Result<Value, CoreFault> {
    serde_json::from_str(text).map_err(|e| bad(format!("{what} is no JSON: {e}")))
}

pub(crate) fn object(text: &str, what: &str) -> Result<Map<String, Value>, CoreFault> {
    match parse(text, what)? {
        Value::Object(o) => Ok(o),
        _ => Err(bad(format!("{what} is no object"))),
    }
}

/// A rule's answer: its value, or what only the platform can say.
pub(crate) enum Said {
    Done(Value),
    Platform,
}

pub(crate) struct Host<'a> {
    pub(crate) core: &'a AppCore,
    pub(crate) olm: Option<&'a PeerOlm>,
    pub(crate) answers: Map<String, Value>,
    pub(crate) need: Vec<Value>,
    /// Who answers the platform's questions at once ([`crate::ffi_house_line`]); without one they go back as `need`.
    pub(crate) side: Option<&'a dyn HouseSide>,
    /// The envelope under way: what `seal`, `fetch` and `post` work on.
    pub(crate) out: Option<Outgoing<'a>>,
}

impl Host<'_> {
    pub(crate) fn ask(&self, card: Card, part: &str, body: Value) -> Result<Value, CoreFault> {
        let mut q = Map::new();
        q.insert(part.into(), body);
        parse(&self.core.query(card.number(), Value::Object(q).to_string())?, part)
    }

    pub(crate) fn tell(&self, card: Card, part: &str, body: Value) -> Result<Value, CoreFault> {
        let mut a = Map::new();
        a.insert(part.into(), body);
        parse(&self.core.act(card.number(), Value::Object(a).to_string())?, part)
    }

    /// One house rule until it answers. `lists` takes no answers, the others do.
    pub(crate) fn rule(&mut self, part: &str, op: &str, args: &Map<String, Value>, act: bool) -> Result<Said, CoreFault> {
        for _ in 0..MAX_ROUNDS {
            let mut body = args.clone();
            body.insert(if act { "op" } else { "q" }.into(), json!(op));
            if part != "lists" {
                body.insert("answers".into(), Value::Object(self.answers.clone()));
            }
            let body = Value::Object(body);
            let out = if act { self.tell(Card::House, part, body)? } else { self.ask(Card::House, part, body)? };
            let Some(need) = out.get("need").and_then(Value::as_array) else { return Ok(Said::Done(out)) };
            let mut open = false;
            for n in need {
                let key = n["key"].as_str().ok_or_else(|| bad("a question without a key"))?;
                if self.answers.contains_key(key) {
                    continue;
                }
                match self.answer(n["fn"].as_str().unwrap_or_default(), n["args"].as_array().map(Vec::as_slice).unwrap_or_default())? {
                    Said::Done(v) => {
                        self.answers.insert(key.to_string(), v);
                    }
                    Said::Platform => match self.side {
                        Some(side) => {
                            let v = answered(side, n["fn"].as_str().unwrap_or_default(), &n["args"])?;
                            self.answers.insert(key.to_string(), v);
                        }
                        None => {
                            open = true;
                            if !self.need.contains(n) {
                                self.need.push(n.clone());
                            }
                        }
                    },
                }
            }
            if open {
                return Ok(Said::Platform);
            }
        }
        Err(bad(format!("`{part}.{op}` keeps asking")))
    }

    /// The other card's answer to `f(args)`; the arguments are JSON texts (`null` = `undefined`).
    fn answer(&mut self, f: &str, args: &[Value]) -> Result<Said, CoreFault> {
        let at = |i: usize| args.get(i).cloned().unwrap_or(Value::Null);
        // An argument that is a plain string there (`null` for anything else).
        let plain = |i: usize| match args.get(i).and_then(Value::as_str).and_then(|t| serde_json::from_str(t).ok()) {
            Some(Value::String(s)) => Value::String(s),
            _ => Value::Null,
        };
        let account = Card::Account;
        Ok(Said::Done(match f {
            "chain" | "fullChain" => self.ask(account, "cert", json!({
                "q": "chain", "stored": f == "chain", "sender": at(0), "identity": at(1), "account": at(2), "cert": at(3), "payload": at(4), "sig": at(5),
            }))?,
            "deviceCert" => self.ask(account, "cert", json!({ "q": "certificate", "actor": false, "deviceId": at(0), "identity": at(1), "account": at(2), "cert": at(3) }))?,
            "retiredKey" => self.ask(account, "lineage", json!({ "q": "retired", "jwk": at(0), "extra": at(1) }))?,
            "retired" => self.ask(account, "founder", json!({ "q": "retiredRecord", "record": at(0) }))?,
            "approval" => self.ask(account, "founder", json!({ "q": "approval", "approval": at(0), "urkunde": at(1), "keys": at(2) }))?,
            "absorb" => match plain(1) {
                Value::String(origin) => self.tell(account, "lineage", json!({ "op": "absorb", "raw": at(0), "origin": origin }))?,
                _ => json!(0),
            },
            "learn" => self.learn(plain(0).as_str().unwrap_or_default(), at(1).as_str().unwrap_or("null"))?,
            "me" => self.me()?,
            "aliases" => match plain(0) {
                Value::String(child) if !child.is_empty() => self.ask(account, "childAliases", json!({ "q": "aliases", "child": child }))?,
                _ => json!([]),
            },
            "verwalter" => self.listed(account, "identity", json!({ "q": "guardians" }))?,
            "linked" => ids(self.listed(Card::People, "family", json!({ "q": "children" }))?, "childId"),
            "round" => match plain(0) {
                Value::String(child) => match self.ask(account, "familyRound", json!({ "q": "round", "child": child }))? {
                    Value::String(text) => parse(&text, "a round")?["guardianIds"].clone(),
                    _ => Value::Null,
                },
                _ => Value::Null,
            },
            "accountDevices" => ids(self.listed(account, "roster", json!({ "q": "list" }))?, "deviceId"),
            "contacts" => self.ask(Card::People, "contacts", json!({ "q": "list", "me": self.me()? }))?["list"].clone(),
            "accept" => {
                let mut raw = Map::new();
                raw.insert("raw".into(), at(0));
                raw.insert("clock".into(), json!("0"));
                match self.rule("roles", "normalizeSpaceAlId", &raw, false)? {
                    // The rule's answer crosses as JSON text.
                    Said::Done(v) => self.ask(Card::People, "profileShare", json!({ "q": "alId", "incoming": untext(v), "known": plain(1), "fresher": false }))?,
                    Said::Platform => return Ok(Said::Platform),
                }
            }
            "update" => self.tell(Card::People, "contacts", json!({ "op": "updateAlId", "id": plain(0), "alId": plain(1), "me": self.me()? }))?,
            "folderPolicies" => self.folder_policies(at(0).as_str().unwrap_or("null"))?,
            "folderPoliciesCombine" => self.folder_combine(&at(0), &at(1), &plain(2))?,
            "guardians" => {
                let mut child = Map::new();
                child.insert("childId".into(), at(0));
                match self.rule("rights", "guardiansOf", &child, false)? {
                    Said::Done(v) => untext(v),
                    Said::Platform => return Ok(Said::Platform),
                }
            }
            "dead" => json!(self.dead(&at(0))?),
            // The native app binds no profile to a house: this device's own id everywhere.
            "myDeviceId" | "hausDeviceId" | "hausDevice" => self.me()?,
            // The next day of a series (card 5's rule); without it „done" ends the whole series.
            "nextOccurrence" => {
                let q = json!({ "startDate": untext(at(0)), "rrule": untext(at(1)), "afterDate": untext(at(2)) });
                untext(self.ask(Card::Day, "rrule", json!({ "q": "next", "args": q.to_string() }))?)["v"].as_str().map_or(Value::Null, |day| json!(day))
            }
            // A template's day (6.34g), and the id of each task it makes.
            "dueDate" => {
                let days = Map::from_iter([("anchor".to_string(), at(0)), ("days".to_string(), at(1)), ("clock".to_string(), json!("0"))]);
                match self.rule("roles", "roomTaskDueDate", &days, false)? {
                    Said::Done(v) => untext(v),
                    Said::Platform => return Ok(Said::Platform),
                }
            }
            "uuid" => json!(crate::formats::device_sync::random_uuid().map_err(|e| bad(e.to_string()))?),
            "founder" => json!(self.house(&plain(0))?.and_then(|h| h.get("founderId").cloned()).map_or(Value::Null, |f| f.to_value())),
            "signer" | "sibling" | "cert" | "sign" | "ownOffer" | "rosterOffer" | "seal" | "fetch" | "post" if self.side.is_some() || self.out.is_some() => self.own(f, args)?,
            // `alId`, `dateParse`, `collate` — and what a rule not named here asks: the app's.
            _ => return Ok(Said::Platform),
        }))
    }

    /// `loadIdentity()?.deviceId`.
    pub(crate) fn me(&self) -> Result<Value, CoreFault> {
        self.ask(Card::Account, "identity", json!({ "q": "deviceIdRaw" }))
    }

    /// An answer that is a list written as JSON text.
    fn listed(&self, card: Card, part: &str, q: Value) -> Result<Value, CoreFault> {
        Ok(untext(self.ask(card, part, q)?))
    }

    /// `learnPeerBundleOffer(id, offer)`: checked against its key and kept; a bundle that says no counts as none.
    pub(crate) fn learn(&mut self, id: &str, offer: &str) -> Result<Value, CoreFault> {
        let none = json!({ "ok": false, "learned": false });
        let offered = Jv::parse(offer);
        let part = |k: &str| offered.as_ref().and_then(|o| o.get(k)).filter(|v| matches!(v, Jv::Obj(_) | Jv::Arr(_))).map(Jv::text);
        let (Some(olm), Some(jwk), Some(bundle), false) = (self.olm, part("publicKeyJwk"), part("bundle"), id.is_empty()) else { return Ok(none) };
        let family = families::AREGOLAND_PEER_BUNDLE_.key(id);
        let store = self.core.store();
        let held = || store.get(&family).ok().flatten().and_then(|b| String::from_utf8(b).ok());
        let before = held();
        if !matches!(olm.learn_bundle(id.to_string(), jwk, bundle), Ok(true)) {
            return Ok(none);
        }
        let mut args = Map::new();
        args.insert("known".into(), before.map_or(json!("null"), Value::String));
        args.insert("verified".into(), held().map_or(json!("null"), Value::String));
        args.insert("clock".into(), json!("0"));
        let new = match self.rule("roles", "bundleIsNew", &args, false)? {
            Said::Done(v) => untext(v) == json!(true),
            Said::Platform => false,
        };
        Ok(json!({ "ok": true, "learned": new }))
    }

    /// `verifyIncomingFolderSharePolicies(args)`; the answer is a list as JSON text.
    fn folder_policies(&self, args: &str) -> Result<Value, CoreFault> {
        let a = Jv::parse(args);
        let of = |k: &str| a.as_ref().and_then(|a| a.get(k));
        let text = |k: &str| of(k).map_or(Value::Null, |v| Value::String(v.text()));
        let plain = |k: &str| of(k).filter(|v| matches!(v, Jv::Str(_) | Jv::Num(_))).map_or(Value::Null, Jv::to_value);
        let (Some(Jv::Arr(incoming)), space @ Value::String(_), founder, now) = (of("incoming"), plain("spaceId"), plain("founderId"), plain("now")) else { return Ok(json!("[]")) };
        let picked = self.ask(Card::Cloud, "houseProofs", json!({
            "q": "shareCandidates", "spaceId": space, "founderId": founder, "local": text("local"), "incoming": text("incoming"),
        }))?;
        let mut out = Vec::new();
        for p in places(&picked).filter_map(|i| incoming.get(i)) {
            let record = p.text();
            if self.ask(Card::Account, "founder", json!({ "q": "retiredRecord", "record": record }))? == json!(true) {
                continue;
            }
            if self.ask(Card::Cloud, "houseProofs", json!({ "q": "shareVerify", "policy": record, "spaceId": space, "founderId": founder, "now": now }))? == json!(true) {
                out.push(p.clone());
            }
        }
        Ok(Value::String(Jv::Arr(out).text()))
    }

    /// `combineFolderSharePolicies(local, accepted, spaceId)`; a list as JSON text.
    fn folder_combine(&self, local: &Value, accepted: &Value, space: &Value) -> Result<Value, CoreFault> {
        let picked = self.ask(Card::Cloud, "houseProofs", json!({ "q": "shareCombine", "local": local, "accepted": accepted, "spaceId": space }))?;
        let mut all = items(local);
        all.extend(items(accepted));
        Ok(Value::String(Jv::Arr(places(&picked).filter_map(|i| all.get(i).cloned()).collect()).text()))
    }

    fn done(self, ret: Value) -> String {
        if self.need.is_empty() {
            json!({ "ret": ret }).to_string()
        } else {
            json!({ "need": self.need, "answers": self.answers }).to_string()
        }
    }
}

/// A value that may cross as JSON text.
pub(crate) fn untext(v: Value) -> Value {
    match v {
        Value::String(text) => serde_json::from_str(&text).unwrap_or(Value::Null),
        other => other,
    }
}

/// A list that crosses as JSON text.
pub(crate) fn items(v: &Value) -> Vec<Jv> {
    match v.as_str().and_then(Jv::parse) {
        Some(Jv::Arr(a)) => a,
        _ => Vec::new(),
    }
}

/// The places a rule names in a list.
fn places(v: &Value) -> impl Iterator<Item = usize> + '_ {
    v.as_array().into_iter().flatten().filter_map(Value::as_u64).map(|i| i as usize)
}

/// The non-empty ids of a list's records.
fn ids(list: Value, k: &str) -> Value {
    Value::Array(list.as_array().into_iter().flatten().filter_map(|x| x[k].as_str()).filter(|s| !s.is_empty()).map(|s| json!(s)).collect())
}

#[uniffi::export]
impl AppCore {
    /// One rule of card 6's part `part` with everything it asks of the other
    /// cards. `args`: its arguments, JSON texts as on the web (an object as
    /// JSON; `roles` and a received state take their `clock` here, the same
    /// over all calls of one question). `act`: an action — it writes in the
    /// round in which nothing is missing any more. `answers`: `{}`, or the
    /// `answers` of the call before with the platform's added.
    pub fn house_run(&self, part: String, op: String, args: String, act: bool, answers: String, olm: Option<Arc<PeerOlm>>) -> Result<String, CoreFault> {
        let mut h = Host { core: self, olm: olm.as_deref(), answers: object(&answers, "`answers`")?, need: Vec::new(), side: None, out: None };
        let args = object(&args, "`args`")?;
        let ret = match h.rule(&part, &op, &args, act)? {
            Said::Done(v) => v,
            Said::Platform => Value::Null,
        };
        Ok(h.done(ret))
    }

    /// What the applied state `outcome` (`applyHouseSync`'s answer) names for
    /// other cards, stored: the read marks of channels that arrived for the
    /// first time, the sender's own AL-ID at the contact, the timetable, the
    /// holidays, the children's times. The answer names the lessons that newly
    /// fell out or got a substitute, as places in `outcome.timetable`. Each
    /// part can be stored twice without a difference, so the app calls again
    /// with the platform's answers; the timetable goes only once all are there.
    pub fn house_follow(&self, space_id: String, sender: String, outcome: String, clock: String, answers: String) -> Result<String, CoreFault> {
        let mut h = Host { core: self, olm: None, answers: object(&answers, "`answers`")?, need: Vec::new(), side: None, out: None };
        let out = object(&outcome, "`outcome`")?;
        let space = json!(space_id);
        let space_text = space.to_string();
        // A list of the state, as the JSON text it crossed in.
        let list = |k: &str| out.get(k).filter(|v| matches!(v.as_str().and_then(Jv::parse), Some(Jv::Arr(_)))).cloned();

        let fresh = list("newChannels").map(|v| items(&v)).unwrap_or_default();
        if !fresh.is_empty() {
            let id = Jv::s(&space_id);
            let house = items(&h.ask(Card::House, "store", json!({ "q": "spaces" }))?).into_iter().find(|x| x.get("id") == Some(&id));
            let of = |v: Option<&Jv>, k: &str| match v.and_then(|v| v.get(k)) {
                Some(Jv::Arr(a)) => a.clone(),
                _ => Vec::new(),
            };
            let mut channels = of(house.as_ref(), "channels");
            for r in of(house.as_ref(), "rooms").into_iter().chain(of(house.as_ref(), "subrooms")) {
                channels.extend(of(Some(&r), "channels"));
            }
            channels.retain(|c| c.get("id").is_some_and(|i| fresh.contains(i)));
            let mut args = Map::new();
            args.insert("channels".into(), Value::String(Jv::Arr(channels).text()));
            args.insert("clock".into(), json!(clock));
            h.rule("roles", "seedChannelRead", &args, true)?;
        }
        if let Some(members) = list("alIds") {
            let mut args = Map::new();
            args.insert("members".into(), members);
            args.insert("opts".into(), json!(json!({ "authenticatedSender": sender }).to_string()));
            args.insert("clock".into(), json!(clock));
            h.rule("roles", "adoptRosterAlIdsIntoContacts", &args, false)?;
        }
        if let Some(holidays) = list("holidays") {
            h.tell(Card::Circle, "school", json!({ "op": "replaceHolidays", "spaceId": space_text, "remote": holidays }))?;
        }
        if let Some(configs) = list("childConfigs") {
            let places = h.ask(Card::Circle, "school", json!({ "q": "configsKeep", "spaceId": space_text, "remote": configs }))?;
            let held = items(&h.ask(Card::Circle, "school", json!({ "q": "loadConfigs" }))?);
            let mut keep = Vec::new();
            for i in self::places(&places) {
                let mut args = Map::new();
                args.insert("childId".into(), held.get(i).and_then(|c| c.get("childId")).map_or(Value::Null, |c| Value::String(c.text())));
                // Card 6 alone knows whose data it is; a doubt keeps the config.
                keep.push(match h.rule("rights", "isOwnChildData", &args, false)? {
                    Said::Done(v) => untext(v) == json!(true),
                    Said::Platform => true,
                });
            }
            h.tell(Card::Circle, "school", json!({ "op": "replaceConfigs", "spaceId": space_text, "remote": configs, "keep": keep }))?;
        }
        let mut lessons = json!([]);
        if let (Some(entries), true) = (list("timetable"), h.need.is_empty()) {
            lessons = h.tell(Card::Circle, "timetable", json!({ "op": "replace", "spaceId": space_text, "remote": entries }))?;
        }
        Ok(h.done(json!({ "lessons": lessons })))
    }
}
