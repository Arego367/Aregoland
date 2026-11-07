//! The CLI in a house (card 6 part 11, 4018a): the core founds, invites,
//! joins and admits natively — the CLI only answers what the core asks of
//! its host (signing, the network, randomness, the short-code and pw1 seals,
//! the Olm envelope, the bundles it learned) — and the house's MLS group runs
//! on the core's MLS module (`aregoland_core::mls::ops`) with the house's
//! rules from `cards/house/mls_group.rs` (the Welcome's form and sender, the
//! Welcome of an added device, the broadcast's wire form).
//!
//!   house-member S   — the web founder adds the CLI: wait for `DIR/invite-code`,
//!                      join, take the approval and the house sync, offer
//!                      KeyPackages on the pair line, take the founder's Welcome
//!   house-found S    — the CLI founds and adds a web device: found, anchor,
//!                      invite (code printed), approve the join, sync the house,
//!                      take the member's KeyPackage, add it, send the Welcome
//!
//! Both then prove the group: the CLI prints its application message
//! (`mls-out`, base64) and reads the web's from `DIR/mls-in`; exit 0 only when
//! the web's message opened to the text in `DIR/mls-in-text`.

use crate::bundle::{own_bundle, verify_peer};
use crate::contact;
use crate::crypto::{b64, open_string, random_bytes, seal_string, unb64};
use crate::p2p::{self, PairLine};
use crate::state::{now_ms, State};
use crate::ws::Line;
use aregoland_core::doors::keys;
use aregoland_core::mls::ops as mls;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};
use std::collections::BTreeMap;
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

pub type Result<T> = std::result::Result<T, String>;

fn log(v: Value) {
    use std::io::Write;
    let mut out = std::io::stdout().lock();
    let _ = writeln!(out, "{v}");
    let _ = out.flush();
}

/// The core and its store for one run; what it learned of others.
pub struct Host {
    model: AppModel,
    store: Arc<MemoryStore>,
    token: Option<String>,
    /// Device keys learned (`learnKey`, the invite's founder key, a join row's key).
    keys: BTreeMap<String, Value>,
    /// The payload `seal(to)` seals for `sendSpaceSync` (the plaintext never enters the core).
    pending_payload: Option<String>,
    http: reqwest::Client,
}

fn text(v: &Value) -> Value {
    Value::String(v.to_string())
}

impl Host {
    pub fn new(line: &Line) -> Host {
        let store = Arc::new(MemoryStore::new());
        let model = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| now_ms() as i64) });
        Host { model, store, token: line.session_token().map(String::from), keys: BTreeMap::new(), pending_payload: None, http: reqwest::Client::new() }
    }

    pub fn spaces(&self) -> Value {
        self.store.get(&keys::AREGOLAND_SPACES).ok().flatten().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or(json!([]))
    }

    pub fn spaces_text(&self) -> Option<String> {
        self.store.get(&keys::AREGOLAND_SPACES).ok().flatten().map(|b| String::from_utf8_lossy(&b).into_owned())
    }

    pub fn put_space(&self, space: &Value) {
        let mut all: Vec<Value> = self.spaces().as_array().cloned().unwrap_or_default();
        all.retain(|s| s["id"] != space["id"]);
        all.push(space.clone());
        let _ = self.store.put(&keys::AREGOLAND_SPACES, Value::Array(all).to_string().as_bytes());
    }

    pub fn space(&self, id: &str) -> Option<Value> {
        self.spaces().as_array()?.iter().find(|s| s["id"] == id).cloned()
    }

    /// One op of the house card: asked round by round until nothing is missing;
    /// `write`: its last round as an action. The answer as a value (`null` = undefined).
    pub async fn op(&mut self, s: &mut State, part: &str, op: &str, args: Value, write: bool) -> Result<Value> {
        let mut answers = Map::new();
        let stamp = now_ms();
        for round in 0..400 {
            let mut q = Map::new();
            for (k, v) in args.as_object().ok_or("op args")? {
                // Arguments are JSON text; `ids`' `rand` is raw (`Value::String` passed through as `raw:`).
                match k.strip_prefix("raw:") {
                    Some(raw) => q.insert(raw.into(), v.clone()),
                    None => q.insert(k.clone(), text(v)),
                };
            }
            match part {
                "server" | "line" => {
                    q.insert("at".into(), text(&json!(stamp)));
                    if let Some(t) = &self.token {
                        q.insert("token".into(), text(&json!(t)));
                    }
                    q.insert("key".into(), text(&s.device_key().jwk()));
                }
                "roles" | "wishes" => {
                    q.insert("clock".into(), text(&json!(stamp)));
                }
                _ => {}
            }
            q.insert("answers".into(), Value::Object(answers.clone()));
            let mut ask = q.clone();
            ask.insert("q".into(), json!(op));
            let out = self.model.query(Card::House, json!({ part: ask })).map_err(|e| format!("{part}.{op}: {e:?}"))?;
            let Some(need) = out.get("need").and_then(Value::as_array).cloned() else {
                let last = if write {
                    let mut act = q;
                    act.insert("op".into(), json!(op));
                    self.model.act(Card::House, json!({ part: act })).map_err(|e| format!("{part}.{op} (write): {e:?}"))?
                } else {
                    out
                };
                return Ok(match last {
                    Value::String(t) => serde_json::from_str(&t).map_err(|e| format!("{op}: {e}"))?,
                    _ => Value::Null,
                });
            };
            for n in need {
                let f = n["fn"].as_str().unwrap_or("").to_string();
                let a: Vec<Value> = n["args"].as_array().cloned().unwrap_or_default().iter().map(|x| x.as_str().and_then(|t| serde_json::from_str(t).ok()).unwrap_or(Value::Null)).collect();
                let v = self.answer(s, op, &f, &a).await?;
                answers.insert(n["key"].as_str().unwrap_or("").into(), v);
            }
            if round == 399 {
                break;
            }
        }
        Err(format!("{part}.{op}: still asking"))
    }

    fn learned(&self, id: &str, s: &State) -> Option<Value> {
        self.keys.get(id).cloned().or_else(|| s.contacts.get(id).map(|c| c.public_key_jwk.clone()))
    }

    /// What the web answers when the core asks `f(args)`.
    async fn answer(&mut self, s: &mut State, op: &str, f: &str, a: &[Value]) -> Result<Value> {
        let st = |i: usize| a.get(i).and_then(Value::as_str).unwrap_or("").to_string();
        Ok(match f {
            "sign" => json!(s.device_key().sign(&st(0))),
            "fetch" | "post" => {
                // The request is JSON text of its own (`Run::fetch`).
                let req = &match &a[0] {
                    Value::String(t) => serde_json::from_str::<Value>(t).map_err(|e| format!("{op}: request: {e}"))?,
                    v => v.clone(),
                };
                let url = format!("{}{}", contact::http_base(), req["path"].as_str().unwrap_or(""));
                let method = reqwest::Method::from_bytes(req["method"].as_str().unwrap_or("GET").as_bytes()).map_err(|e| e.to_string())?;
                let mut rb = self.http.request(method, &url);
                for h in req["headers"].as_array().cloned().unwrap_or_default() {
                    rb = rb.header(h[0].as_str().unwrap_or(""), h[1].as_str().unwrap_or(""));
                }
                if let Some(b) = req["body"].as_str() {
                    rb = rb.body(b.to_string());
                }
                match rb.send().await {
                    Ok(r) => {
                        let status = r.status().as_u16();
                        let body = r.text().await.unwrap_or_default();
                        log(json!({ "event": "http", "op": op, "path": req["path"], "status": status }));
                        if f == "post" { json!(true) } else { json!({ "status": status, "text": body }) }
                    }
                    Err(e) => {
                        log(json!({ "event": "http-error", "op": op, "path": req["path"], "error": e.to_string() }));
                        Value::Null
                    }
                }
            }
            "dead" => json!(false),
            "anchorFailed" | "anchorOk" | "alIdForced" | "diag" => Value::Null,
            "createSpaceId" => {
                let rand = hex::encode(random_bytes(16));
                let out = self.model.query(Card::House, json!({ "ids": { "q": "spaceId", "founder": text(&a[0]), "rand": rand } })).map_err(|e| format!("spaceId: {e:?}"))?;
                out.as_str().map(|t| serde_json::from_str::<Value>(t).unwrap_or(json!(t))).unwrap_or(out)
            }
            "makeInitialSpacePayState" => json!({ "paidUntil": null, "autoRenew": true, "payStatus": "active" }),
            "ownShareableNameAs" | "ownName" => json!(s.display_name),
            "founderDevice" | "canSign" => json!(true),
            "learnedKey" => self.learned(&st(0), s).map(|k| json!(k.to_string())).unwrap_or(Value::Null),
            "random" => {
                // The count as raw text or a number (`Draws::bytes`).
                let n: usize = a.first().and_then(|v| v.as_u64().map(|x| x as usize).or_else(|| v.as_str().and_then(|t| t.parse().ok()))).unwrap_or(0);
                json!(hex::encode(random_bytes(n)))
            }
            "sealWithCode" => json!(aregoland_core::formats::pins::short_code_seal(&st(0), &st(1)).map_err(|e| format!("sc1: {e:?}"))?),
            "openWithCode" => aregoland_core::formats::pins::short_code_open(&st(0), &st(1)).map(|t| json!(t)).unwrap_or(Value::Null),
            "sessionToken" => self.token.clone().map(|t| json!(t)).unwrap_or(Value::Null),
            "learnKey" => {
                if let (Some(id), Some(k)) = (a.first().and_then(Value::as_str), a.get(1)) {
                    if k.is_object() {
                        self.keys.insert(id.into(), k.clone());
                    }
                }
                json!(true)
            }
            "learnSealCert" => json!(true),
            "open" => open_string(&s.device_key(), &s.device_id(), &st(0)).map(|t| json!(t)).unwrap_or(Value::Null),
            "sealFor" => match self.learned(&st(0), s) {
                Some(k) => json!(seal_string(&st(0), &k, &st(1))?),
                None => json!(""),
            },
            "ownBundle" | "ownOffer" => {
                let offer = json!({ "publicKeyJwk": s.device_key().jwk(), "bundle": own_bundle(s) });
                if f == "ownOffer" { json!(offer.to_string()) } else { offer }
            }
            "rosterOffer" => {
                let id = st(0);
                let found = self.spaces().as_array().into_iter().flatten().flat_map(|sp| sp["members"].as_array().cloned().unwrap_or_default()).find(|m| m["deviceId"] == id.as_str()).and_then(|m| m.get("signalBundle").cloned());
                found.map(|b| json!(b.to_string())).unwrap_or(Value::Null)
            }
            "ownSealCert" | "ownAlId" => Value::Null,
            "nodeSealed" | "guardians" | "verifyIncomingNodeGrants" => json!([]),
            "activeNodeGrant" | "verifyMemberDevices" => json!(false),
            "dateParse" => Value::Null,
            "seal" => {
                let to = st(0);
                let plain = self.pending_payload.clone().ok_or("seal asked without a payload")?;
                json!(olm_envelope(s, &to, &plain)?)
            }
            other => return Err(format!("{op}: the core asks `{other}`, which this host does not answer")),
        })
    }
}

/// The house sync's sealed part for `to`: an Olm message on the session with
/// that device (a new outbound one from its checked bundle when there is none).
fn olm_envelope(s: &mut State, to: &str, plain: &str) -> Result<Value> {
    let key = s.pickle_key();
    let mut sessions: Vec<aregoland_core::olm::Session> = s.olm_sessions.get(to).map(|v| v.iter().filter_map(|p| aregoland_core::olm::Session::from_pickle(p, &key).ok()).collect()).unwrap_or_default();
    if sessions.is_empty() {
        let b = s.contacts.get(to).and_then(|c| c.bundle.clone()).ok_or(format!("no checked bundle of {to}"))?;
        let (ik, fk) = (b["olm"]["identityKey"].as_str().ok_or("no olm identity")?, b["olm"]["fallbackKey"].as_str().ok_or("no olm fallback")?);
        sessions.push(s.olm().create_outbound_session(ik, fk)?);
    }
    let e = sessions[0].encrypt(plain.as_bytes())?;
    let pickles = sessions.iter().take(5).map(|x| x.pickle(&key)).collect::<std::result::Result<Vec<_>, _>>()?;
    s.olm_sessions.insert(to.into(), pickles);
    s.save()?;
    use base64::Engine;
    Ok(json!({ "olm_message": { "type": e.message_type, "body": base64::engine::general_purpose::STANDARD.encode(&e.body) } }))
}

/// A `space_sync_enc` frame opened on the Olm line with its sender.
fn olm_open(s: &mut State, from: &str, msg: &Value) -> Result<String> {
    use base64::Engine;
    let t = msg["type"].as_u64().ok_or("olm type")? as u32;
    let body = base64::engine::general_purpose::STANDARD.decode(msg["body"].as_str().ok_or("olm body")?).map_err(|e| e.to_string())?;
    let key = s.pickle_key();
    let mut sessions: Vec<aregoland_core::olm::Session> = s.olm_sessions.get(from).map(|v| v.iter().filter_map(|p| aregoland_core::olm::Session::from_pickle(p, &key).ok()).collect()).unwrap_or_default();
    let mut plain = None;
    for x in sessions.iter_mut() {
        if t == 0 && !x.matches_pre_key(&body) {
            continue;
        }
        if let Ok(p) = x.decrypt(t, &body) {
            plain = Some(p);
            break;
        }
    }
    if plain.is_none() && t == 0 {
        let ik = s.contacts.get(from).and_then(|c| c.bundle.as_ref()).and_then(|b| b["olm"]["identityKey"].as_str().map(String::from)).ok_or(format!("no checked bundle of {from}"))?;
        let mut account = s.olm();
        let inbound = account.create_inbound_session(&ik, &body)?;
        s.save_olm(&account)?;
        sessions.insert(0, inbound.session);
        plain = Some(inbound.plaintext);
    }
    let plain = plain.ok_or("an Olm message no session reads")?;
    let pickles = sessions.iter().take(5).map(|x| x.pickle(&key)).collect::<std::result::Result<Vec<_>, _>>()?;
    s.olm_sessions.insert(from.into(), pickles);
    s.save()?;
    String::from_utf8(plain).map_err(|e| e.to_string())
}

/// A peer's offer `{publicKeyJwk, bundle}` kept as a contact-like record (its bundle checked).
fn learn_offer(s: &mut State, id: &str, offer: &Value) -> bool {
    let (jwk, bundle) = (&offer["publicKeyJwk"], &offer["bundle"]);
    if !verify_peer(id, jwk, bundle) {
        return false;
    }
    let entry = s.contacts.entry(id.into()).or_insert_with(|| crate::state::Contact { device_id: id.into(), display_name: String::new(), public_key_jwk: jwk.clone(), bundle: None, added_at: now_ms(), how: "house".into() });
    entry.bundle = Some(bundle.clone());
    let _ = s.save();
    true
}

/// POST /fsk/self-set: the dev account's self-chosen level (the place of the EUDI proof in the development phase).
pub async fn self_set_adult(s: &State) -> Result<()> {
    let ts = crate::own::iso_now();
    let id = s.device_id();
    let body = json!({ "device_id": id, "fsk_level": 18, "signature": s.device_key().sign(&format!("{id}fsk_self_set18{ts}")), "timestamp": ts, "public_key_jwk": s.device_key().jwk() });
    let r = reqwest::Client::new().post(format!("{}/fsk/self-set", contact::http_base())).json(&body).send().await.map_err(|e| e.to_string())?;
    let status = r.status();
    log(json!({ "event": "fsk-self-set", "status": status.as_u16() }));
    if !status.is_success() {
        return Err(format!("fsk self-set: HTTP {status}"));
    }
    // From 12 on a device takes no requests from strangers by default (343c), and a
    // dropped one answers like a delivered one — the web asks this one from its house.
    let ts = now_ms();
    let body = json!({ "deviceId": id, "accept": true, "signature": s.device_key().sign(&format!("contact-request-policy|{id}|1|{ts}")), "timestamp": ts, "publicKeyJwk": s.device_key().jwk() });
    let r = reqwest::Client::new().post(format!("{}/contact-request-policy", contact::http_base())).json(&body).send().await.map_err(|e| e.to_string())?;
    log(json!({ "event": "accept-requests", "status": r.status().as_u16() }));
    if !r.status().is_success() {
        return Err(format!("contact-request-policy: HTTP {}", r.status()));
    }
    Ok(())
}

/// The house's MLS rule `op` of part `roles` (`mls_group.rs`).
async fn rule(h: &mut Host, s: &mut State, op: &str, args: Value) -> Result<Value> {
    h.op(s, "roles", op, args, false).await
}

/// The group on this device and the KeyPackages it offered (public b64 → private state).
pub struct Group {
    pub space_id: String,
    pub state: Option<Vec<u8>>,
    pub offered: BTreeMap<String, Vec<u8>>,
}

impl Group {
    fn new(space_id: &str) -> Group {
        Group { space_id: space_id.into(), state: None, offered: BTreeMap::new() }
    }

    fn offer(&mut self, s: &State, n: usize) -> Result<Vec<String>> {
        let kps = mls::key_packages(&s.device_id(), n)?;
        Ok(kps
            .into_iter()
            .map(|k| {
                let p = b64(&k.public);
                self.offered.insert(p.clone(), k.private);
                p
            })
            .collect())
    }

    fn epoch(&self) -> Option<u64> {
        self.state.as_ref().and_then(|st| mls::info(st, &self.space_id).ok()).map(|i| i.epoch)
    }
}

/// The proof both ways: my application message out, the web's in (from files).
async fn prove(dir: &Path, g: &mut Group, secs: u64) -> Result<()> {
    let nonce = hex::encode(random_bytes(6));
    let mine = format!("[Testlauf] mls von der CLI {nonce}");
    let st = g.state.clone().ok_or("no group")?;
    let (after, msg) = mls::encrypt(&st, &g.space_id, mine.as_bytes())?;
    g.state = Some(after.state);
    log(json!({ "event": "mls-out", "spaceId": g.space_id, "epoch": after.info.epoch, "text": mine, "msg": b64(&msg) }));
    let end = std::time::Instant::now() + Duration::from_secs(secs);
    while std::time::Instant::now() < end {
        if let (Ok(m), Ok(want)) = (std::fs::read_to_string(dir.join("mls-in")), std::fs::read_to_string(dir.join("mls-in-text"))) {
            let bytes = unb64(m.trim())?;
            let st = g.state.clone().ok_or("no group")?;
            let (after, processed) = mls::process(&st, &g.space_id, &bytes)?;
            if let Some(a) = after {
                g.state = Some(a.state);
            }
            match processed {
                aregoland_core::mls::Processed::Application { sender, plaintext } => {
                    let got = String::from_utf8_lossy(&plaintext).into_owned();
                    log(json!({ "event": "mls-in", "sender": sender, "text": got, "epoch": g.epoch() }));
                    if got == want.trim() {
                        log(json!({ "event": "mls-ok", "spaceId": g.space_id }));
                        return Ok(());
                    }
                    return Err(format!("the web's message opened to {got:?}, expected {:?}", want.trim()));
                }
                other => return Err(format!("mls-in is no application message: {}", matches!(other, aregoland_core::mls::Processed::Commit { .. }))),
            }
        }
        tokio::time::sleep(Duration::from_millis(300)).await;
    }
    Err(format!("no application message from the web within {secs} s"))
}

/// Reads frames and the pair line; answers contact requests (the web asks for the pair line).
async fn pump(s: &mut State, line: &mut Line, pair: &mut Option<PairLine>, frames: &mut Vec<Value>, events: &mut Vec<p2p::Event>) -> Result<()> {
    if let Some(f) = line.next(Duration::from_millis(60)).await? {
        if f.msg["room"].is_string() {
            if let Some(p) = pair.as_mut() {
                if let Err(e) = p.on_signal(s, line, &f.msg, events).await {
                    log(json!({ "event": "error", "where": "signal", "error": e }));
                }
            }
        } else {
            match contact::handle(s, &f.msg, f.attested).await {
                Ok(Some(o)) => log(json!({ "event": "contact", "what": format!("{o:?}") })),
                Ok(None) => {
                    if std::env::var("LIVE_VERBOSE").is_ok() {
                        log(json!({ "event": "frame", "type": f.msg["type"], "attested": f.attested }));
                    }
                    frames.push(f.msg)
                }
                Err(e) => log(json!({ "event": "error", "where": "contact", "error": e })),
            }
        }
    }
    if let Some(p) = pair.as_mut() {
        if let Err(e) = p.next_rtc(s, line, Duration::from_millis(40), events).await {
            log(json!({ "event": "error", "where": "channel", "error": e }));
        }
    }
    Ok(())
}

/// Direction A: the web founder adds the CLI.
pub async fn member(dir: &Path, s: &mut State, secs: u64) -> Result<()> {
    let mut line = Line::sign_in(s, &[]).await?;
    self_set_adult(s).await?;
    let mut h = Host::new(&line);
    log(json!({ "event": "ready", "deviceId": s.device_id(), "codeFile": dir.join("invite-code") }));
    let end = std::time::Instant::now() + Duration::from_secs(secs);
    let code = loop {
        if let Ok(c) = std::fs::read_to_string(dir.join("invite-code")) {
            break c.trim().to_string();
        }
        if std::time::Instant::now() > end {
            return Err("no invite code".into());
        }
        let _ = line.next(Duration::from_millis(300)).await?;
    };
    let look = h.op(s, "server", "lookupHouseInvite", json!({ "code": code }), false).await?;
    log(json!({ "event": "invite", "answer": look }));
    let inv = look.get("invite").cloned().ok_or(format!("lookup: {look}"))?;
    let (space_id, founder) = (inv["spaceId"].as_str().unwrap_or("").to_string(), inv["founderId"].as_str().unwrap_or("").to_string());
    let req = json!({ "spaceId": space_id, "spaceName": inv["spaceName"], "founderId": founder, "user_name": s.display_name, "name_kind": "displayName", "inviteCode": inv["inviteCode"] });
    h.op(s, "server", "houseJoinMark", json!({ "req": req }), true).await?;
    let sent = h.op(s, "server", "sendJoinRequest", json!({ "data": { "user_id": s.device_id(), "user_name": s.display_name, "space_id": space_id, "gruender_id": founder, "name_kind": "displayName", "name_verification": null, "inviteCode": inv["inviteCode"] } }), false).await?;
    log(json!({ "event": "join-sent", "answer": sent }));
    if sent["ok"] != json!(true) {
        return Err(format!("join request: {sent}"));
    }
    let mut g = Group::new(&space_id);
    let (mut pair, mut frames, mut events): (Option<PairLine>, Vec<Value>, Vec<p2p::Event>) = (None, vec![], vec![]);
    let (mut approved, mut synced) = (false, false);
    let mut next_poll = std::time::Instant::now();
    while std::time::Instant::now() < end {
        pump(s, &mut line, &mut pair, &mut frames, &mut events).await?;
        for f in std::mem::take(&mut frames) {
            match f["type"].as_str() {
                Some("join_response") => next_poll = std::time::Instant::now(),
                Some("space_sync_enc") if f["enc"]["sender_device_id"] == founder.as_str() => match olm_open(s, &founder, &f["enc"]["olm_message"]) {
                    Ok(t) => {
                        let p: Value = serde_json::from_str(&t).unwrap_or(Value::Null);
                        if p["space_id"] == space_id.as_str() {
                            let mut sp = h.space(&space_id).unwrap_or(json!({ "id": space_id }));
                            sp["founderId"] = p["founderId"].clone();
                            sp["members"] = p["members"].clone();
                            sp["name"] = p["name"].clone();
                            h.put_space(&sp);
                            synced = true;
                            log(json!({ "event": "house-sync", "members": p["members"].as_array().map(|m| m.len()) }));
                        }
                    }
                    Err(e) => log(json!({ "event": "error", "where": "space_sync_enc", "error": e })),
                },
                _ => {}
            }
        }
        if !approved && std::time::Instant::now() >= next_poll {
            next_poll = std::time::Instant::now() + Duration::from_secs(4);
            let mine = h.op(s, "server", "fetchOwnJoinRequests", json!({ "userId": s.device_id() }), false).await?;
            if let Some(r) = mine["responses"].as_array().and_then(|a| a.iter().find(|r| r["space_id"] == space_id.as_str() && r["action"] == "approve")).cloned() {
                if r.get("gruender_bundle").is_some_and(|b| learn_offer(s, &founder, b)) {
                    h.put_space(&json!({ "id": space_id, "name": inv["spaceName"], "founderId": founder, "members": [{ "deviceId": founder, "role": "founder" }, { "deviceId": s.device_id(), "role": "guest" }] }));
                    let ack = h.op(s, "server", "ackJoinResponse", json!({ "userId": s.device_id(), "spaceId": space_id }), false).await?;
                    approved = true;
                    log(json!({ "event": "approved", "ack": ack }));
                } else {
                    log(json!({ "event": "error", "where": "approval", "error": "the founder's bundle does not check" }));
                }
            }
        }
        if approved && pair.is_none() && s.contacts.get(&founder).is_some_and(|c| c.how != "house") {
            let mut p = PairLine::open(s, &mut line, &founder).await?;
            p.key_packages = g.offer(s, 4)?;
            log(json!({ "event": "pair-line", "peer": founder, "keyPackages": p.key_packages.len() }));
            pair = Some(p);
        }
        for e in std::mem::take(&mut events) {
            match e {
                p2p::Event::MlsWelcome(inner) if g.state.is_none() => {
                    let form = rule(&mut h, s, "isMlsWelcomeInner", json!({ "value": inner })).await?;
                    let spaces_text = h.spaces_text();
                    let verdict = rule(&mut h, s, "welcomeSenderVerdict", json!({ "spacesText": spaces_text, "spaceId": inner["spaceId"], "senderDeviceId": founder })).await?;
                    log(json!({ "event": "mls-welcome", "form": form, "verdict": verdict, "epoch": inner["epoch"] }));
                    if form != json!(true) || verdict != json!("founder") || inner["spaceId"] != space_id.as_str() {
                        continue;
                    }
                    let private = g.offered.get(inner["ownKeyPackage"].as_str().unwrap_or("")).cloned().ok_or("a Welcome for a KeyPackage this device did not offer")?;
                    let after = mls::join(&private, &unb64(inner["welcome"].as_str().unwrap_or(""))?, &space_id)?;
                    log(json!({ "event": "mls-joined", "spaceId": space_id, "epoch": after.info.epoch, "synced": synced }));
                    g.state = Some(after.state);
                }
                other => log(json!({ "event": "line", "what": format!("{other:?}") })),
            }
        }
        if g.state.is_some() {
            let left = end.saturating_duration_since(std::time::Instant::now()).as_secs().max(1);
            return prove(dir, &mut g, left).await;
        }
    }
    Err(format!("house-member: approved={approved} synced={synced} pair={} within {secs} s", pair.is_some()))
}

/// Direction B: the CLI founds and adds a web device.
pub async fn found(dir: &Path, s: &mut State, secs: u64) -> Result<()> {
    let mut line = Line::sign_in(s, &[]).await?;
    self_set_adult(s).await?;
    let mut h = Host::new(&line);
    let me = s.device_id();
    let name = format!("Testlauf MLS {}", hex::encode(random_bytes(3)));
    let space = h.op(s, "server", "newHouseRecord", json!({ "o": { "founderId": me, "name": name, "description": "", "template": "club", "color": "blue", "tags": [], "features": {} } }), false).await?;
    let space_id = space["id"].as_str().ok_or(format!("newHouseRecord: {space}"))?.to_string();
    h.put_space(&space);
    let anchor = h.op(s, "server", "initSpaceSubscription", json!({ "spaceId": space_id, "gruenderId": me, "spaceName": name, "opts": {} }), false).await?;
    log(json!({ "event": "founded", "spaceId": space_id, "anchor": anchor["ok"] }));
    if anchor["ok"] != json!(true) {
        return Err(format!("anchor: {anchor}"));
    }
    let slim = json!({ "id": space_id, "name": name, "founderId": me, "fsk": space["fsk"], "members": space["members"] });
    let inv = h.op(s, "server", "issueHouseInvite", json!({ "identity": { "deviceId": me, "publicKeyJwk": s.device_key().jwk() }, "space": slim, "role": "guest", "expiresAt": null }), false).await?;
    let code = inv["code"].as_str().ok_or(format!("invite: {inv}"))?.to_string();
    log(json!({ "event": "invite-code", "code": code, "spaceId": space_id }));
    std::fs::write(dir.join("invite-code-out"), &code).map_err(|e| e.to_string())?;
    let mut g = Group::new(&space_id);
    let own = mls::key_packages(&me, 1)?.remove(0);
    let (mut pair, mut frames, mut events): (Option<PairLine>, Vec<Value>, Vec<p2p::Event>) = (None, vec![], vec![]);
    let mut member: Option<String> = None;
    let mut held: Option<(Value, Vec<u8>)> = None;
    let mut next_poll = std::time::Instant::now();
    let end = std::time::Instant::now() + Duration::from_secs(secs);
    while std::time::Instant::now() < end {
        pump(s, &mut line, &mut pair, &mut frames, &mut events).await?;
        frames.clear();
        if member.is_none() && std::time::Instant::now() >= next_poll {
            next_poll = std::time::Instant::now() + Duration::from_secs(4);
            let rows = h.op(s, "server", "fetchJoinRequests", json!({ "gruenderId": me, "opening": true }), false).await?;
            if let Some(row) = rows.as_array().and_then(|a| a.iter().find(|r| r["space_id"] == space_id.as_str() && r["status"] == "pending")).cloned() {
                let user = row["user_id"].as_str().unwrap_or("").to_string();
                let offer = row["user_bundle"].clone();
                let ok = learn_offer(s, &user, &offer);
                let yes = h.op(s, "server", "respondJoinRequest", json!({ "data": { "user_id": user, "space_id": space_id, "gruender_id": me, "action": "approve", "space_name": name, "space_description": "", "gruender_name": s.display_name } }), false).await?;
                let applied = h.op(s, "roles", "applyApprovedJoin", json!({ "row": row, "bundle": offer, "bundleOk": ok, "myId": me }), true).await?;
                log(json!({ "event": "approved", "user": user, "respond": yes, "bundleOk": ok, "applied": applied["kind"] }));
                let house = h.space(&space_id).ok_or("the house went")?;
                let payload = h.op(s, "sync", "buildSyncPayload", json!({ "space": house, "recipientId": user, "appearance": {}, "imageRefs": {}, "me": me, "templates": [], "timetable": [], "holidays": [], "configs": [], "version": 1 }), false).await?;
                h.pending_payload = Some(payload.to_string());
                let synced = h.op(s, "server", "sendSpaceSync", json!({ "spaceId": space_id, "targetUserId": user, "opts": {}, "myId": me }), false).await?;
                let acl = h.op(s, "server", "publishSpaceChannelAcl", json!({ "spaceId": space_id, "gruenderId": me, "acls": [{ "channel_id": "__call__", "reader_ids": [me, user] }], "version": 1 }), false).await?;
                log(json!({ "event": "house-sync-sent", "answer": synced, "acl": acl }));
                member = Some(user);
            }
        }
        if let (Some(m), None) = (member.as_ref(), pair.as_ref()) {
            if s.contacts.get(m).is_some_and(|c| c.how != "house") {
                pair = Some(PairLine::open(s, &mut line, m).await?);
                log(json!({ "event": "pair-line", "peer": m }));
            }
        }
        for e in std::mem::take(&mut events) {
            match e {
                p2p::Event::KeyPackages(kps) if g.state.is_none() && held.is_none() => {
                    log(json!({ "event": "keypackages-in", "count": kps.len() }));
                    let m = member.clone().ok_or("KeyPackages before a member")?;
                    let founded = mls::found(&own.private, &space_id).map_err(|e| format!("mls found: {e}"))?;
                    let added = match mls::add(&founded.state, &space_id, &[unb64(&kps[0])?]) {
                        Ok(a) => a,
                        Err(e) => {
                            log(json!({ "event": "error", "where": "mls add", "error": e }));
                            continue;
                        }
                    };
                    let welcome = added.welcome.ok_or("the add made no Welcome")?;
                    let inner = rule(&mut h, s, "mlsWelcomeInner", json!({ "spaceId": space_id, "welcome": b64(&welcome), "ownKeyPackage": kps[0], "epoch": added.after.info.epoch })).await?;
                    // The Welcome goes once the channel is open (the introduction may come over the relay first).
                    held = Some((inner, added.after.state.clone()));
                    let frame = rule(&mut h, s, "encodeBroadcastMessage", json!({ "kind": "commit", "msg": b64(&added.commit), "epoch": added.after.info.epoch, "senderRegistrationId": s.registration_id, "senderDeviceId": me })).await?;
                    log(json!({ "event": "mls-added", "member": m, "epoch": added.after.info.epoch, "commitFrame": frame["algo"] }));
                }
                other => log(json!({ "event": "line", "what": format!("{other:?}") })),
            }
        }
        if let (Some((inner, state)), Some(p)) = (held.as_ref(), pair.as_ref()) {
            if p.ready() {
                p.send_olm(s, Some("mls_welcome"), &inner.to_string()).await?;
                log(json!({ "event": "mls-welcome-sent", "epoch": inner["epoch"] }));
                g.state = Some(state.clone());
                held = None;
            }
        }
        if g.state.is_some() {
            let left = end.saturating_duration_since(std::time::Instant::now()).as_secs().max(1);
            return prove(dir, &mut g, left).await;
        }
    }
    Err(format!("house-found: member={member:?} pair={} within {secs} s", pair.is_some()))
}
