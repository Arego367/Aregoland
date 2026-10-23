//! Own devices (3640k): pairing a further device of one account and the
//! own-device sync, as the web app does it.
//!
//! * account: `POST /eudi/register` with a fresh anchor hash and an account
//!   secret (`identity.ts` `registerEudiHash`, `account-secret.ts`);
//! * the device code `AG1d:<deviceId>:<b64url raw point>` (`device-pairing.ts`);
//! * existing device (`pair-add`): `/identity/device-hold` asked first, then
//!   the anchor `{v:1, eudi_hash, account_secret, ack_nonce, pair_code}` sealed
//!   `enc:pw1:` for the new device, relayed into its inbox on an anonymous
//!   line (`inbox-relay.ts`); the pair code is shown; the ack is checked by its
//!   HMAC (`pairing-ack-proof.ts`);
//! * new device (`pair-join`): the anchor from its inbox, the pair code typed
//!   in (here: a file `pair-code` in the state folder), `/eudi/recover`, then
//!   `/identity/link` under the account — the CLI links its own key (the web
//!   app makes a fresh one, which a test tool need not), and the ack without
//!   `joined`;
//! * sync: channel id and key by HKDF from the anchor hash and the account
//!   secret (`device-sync.ts`), the pair room `dsrtc:<…>` per own device
//!   (`device-sync-mesh.ts`), envelopes `{id,sender,iv,ciphertext[,ob]}` with
//!   `_bind` inside, sealed acks `_dsack2`, all over the relay `{_dsrelay}`
//!   on the signaling line (the CLI never answers the direct offers).

use crate::contact::http_base;
use crate::crypto::{b64, hmac_hex, is_self_certifying, normalise_id, open_string, random_bytes, raw_of_jwk, seal_string, sha256, unb64};
use crate::state::{now_ms, State};
use crate::ws::Line;
use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use futures_util::{SinkExt, StreamExt};
use hkdf::Hkdf;
use serde_json::{json, Value};
use sha2::Sha256;
use std::collections::BTreeMap;
use std::time::Duration;
use tokio_tungstenite::tungstenite::Message;

pub type Result<T> = std::result::Result<T, String>;

/// `new Date().toISOString()` for now: `2026-10-23T12:00:00.000Z`.
pub fn iso_now() -> String {
    iso_of_ms(now_ms())
}

pub fn iso_of_ms(ms: u64) -> String {
    let secs = ms / 1000;
    let (days, rem) = (secs / 86400, secs % 86400);
    // Civil date from days since 1970-01-01 (Howard Hinnant's algorithm).
    let z = days as i64 + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + if m <= 2 { 1 } else { 0 };
    format!("{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}.{:03}Z", rem / 3600, rem % 3600 / 60, rem % 60, ms % 1000)
}

pub fn uuid4() -> String {
    let mut b = random_bytes(16);
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    let h = hex::encode(b);
    format!("{}-{}-{}-{}-{}", &h[0..8], &h[8..12], &h[12..16], &h[16..20], &h[20..])
}

async fn post(path: &str, body: &Value, token: Option<&str>) -> Result<Value> {
    let url = format!("{}{path}", http_base());
    let mut r = reqwest::Client::new().post(&url).json(body);
    if let Some(t) = token {
        r = r.header("x-session-token", t);
    }
    let r = r.send().await.map_err(|e| format!("{url}: {e}"))?;
    let status = r.status();
    let v: Value = r.json().await.unwrap_or(Value::Null);
    if !status.is_success() {
        return Err(format!("{path}: HTTP {status} {v}"));
    }
    Ok(v)
}

// ── account and codes ───────────────────────────────────────────────────────

/// A new account for this device: anchor hash (32 random bytes, hex) and
/// account secret (32 random bytes, base64url), registered with the server.
pub async fn create_account(s: &mut State) -> Result<Value> {
    if s.eudi_hash.is_some() {
        return Err("this device already belongs to an account".into());
    }
    let hash = hex::encode(random_bytes(32));
    let ts = iso_now();
    let id = s.device_id();
    let answer = post(
        "/eudi/register",
        &json!({
            "device_id": id, "eudi_hash": hash, "key_material": "software",
            "public_key_jwk": s.device_key().jwk(),
            "signature": s.device_key().sign(&format!("{id}eudi_register{hash}{ts}")), "timestamp": ts,
        }),
        None,
    )
    .await?;
    s.eudi_hash = Some(hash);
    s.account_secret = Some(URL_SAFE_NO_PAD.encode(random_bytes(32)));
    s.save()?;
    Ok(answer)
}

/// The code the existing device scans or types: `AG1d:<id>:<b64url point>`.
pub fn device_code(s: &State) -> String {
    format!("AG1d:{}:{}", s.device_id(), URL_SAFE_NO_PAD.encode(s.device_key().public_raw()))
}

/// Reads a device code; the key must certify the id.
pub fn parse_device_code(code: &str) -> Result<(String, Value)> {
    let body = code.trim().strip_prefix("AG1d:").ok_or("not an AG1d device code")?;
    let mut parts = body.split(':');
    let (Some(id), Some(raw)) = (parts.next(), parts.next()) else { return Err("device code without id and key".into()) };
    if parts.next().is_some() {
        return Err("a device code with a seal key (hardware identity) — not handled by the CLI".into());
    }
    let raw = URL_SAFE_NO_PAD.decode(raw).map_err(|e| format!("device code key: {e}"))?;
    let jwk = crate::crypto::jwk_of_raw(&raw);
    raw_of_jwk(&jwk)?;
    if !is_self_certifying(id, &jwk) {
        return Err("the device code's key does not certify its id".into());
    }
    Ok((id.to_string(), jwk))
}

const PAIR_ALPHABET: &[u8] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

fn pair_code() -> String {
    random_bytes(6).iter().map(|b| PAIR_ALPHABET[(*b as usize) % 32] as char).collect()
}

/// `ackProof(domain, nonce, a, b)`: base64url(HMAC-SHA256(b64url-decode(nonce), "<domain>|<a>|<b>")).
pub fn ack_proof(domain: &str, nonce: &str, a: &str, b: &str) -> Result<String> {
    let key = URL_SAFE_NO_PAD.decode(nonce).map_err(|e| format!("ack nonce: {e}"))?;
    let mac = hex::decode(hmac_hex(&key, format!("{domain}|{}|{}", normalise_id(a), normalise_id(b)).as_bytes())).unwrap();
    Ok(URL_SAFE_NO_PAD.encode(mac))
}

/// Sends one frame into another device's inbox the way `relayToInbox` does: a
/// fresh anonymous line, `join inbox:<target>`, the frame four times.
pub async fn relay_to_inbox(target: &str, frame: &Value) -> Result<()> {
    let (mut ws, _) = tokio_tungstenite::connect_async(crate::ws::ws_url()).await.map_err(|e| format!("relay line: {e}"))?;
    ws.send(Message::Text(json!({ "type": "join", "roomId": format!("inbox:{target}") }).to_string())).await.map_err(|e| e.to_string())?;
    let text = frame.to_string();
    for wait in [0u64, 1500, 2500, 5000] {
        tokio::time::sleep(Duration::from_millis(wait)).await;
        ws.send(Message::Text(text.clone())).await.map_err(|e| e.to_string())?;
    }
    tokio::time::sleep(Duration::from_millis(1500)).await;
    let _ = ws.close(None).await;
    let _ = ws.next().await;
    Ok(())
}

// ── pairing: the existing device ────────────────────────────────────────────

/// Adds the device of `code` to this device's account. Shows the pair code
/// (returned at once through `on_code`) and waits for the new device's ack.
pub async fn pair_add(s: &mut State, line: &mut Line, code: &str, secs: u64, on_code: impl Fn(&str)) -> Result<Value> {
    let hash = s.eudi_hash.clone().ok_or("this device has no account yet (run `account`)")?;
    let secret = s.account_secret.clone().ok_or("no account secret")?;
    let (target, jwk) = parse_device_code(code)?;
    let me = s.device_id();
    let ts = iso_now();
    let hold = post(
        "/identity/device-hold",
        &json!({
            "action": "request", "device_id": me, "new_device_id": target,
            "signature": s.device_key().sign(&format!("{me}device_hold_request{target}{ts}")), "timestamp": ts,
            "public_key_jwk": s.device_key().jwk(),
        }),
        None,
    )
    .await?;
    let status = hold["status"].as_str().unwrap_or("");
    if !matches!(status, "free" | "approved" | "linked") {
        return Err(format!("device hold answered {hold} — a guardian decides, no anchor goes out"));
    }
    let nonce = URL_SAFE_NO_PAD.encode(random_bytes(32));
    let pc = pair_code();
    let anchor = json!({ "v": 1, "eudi_hash": hash, "account_secret": secret, "ack_nonce": nonce, "pair_code": pc }).to_string();
    let sealed = seal_string(&target, &jwk, &anchor)?;
    line.send(&json!({ "type": "join", "roomId": format!("inbox:{me}") })).await?;
    relay_to_inbox(&target, &json!({ "type": "device_add_anchor", "sealed": sealed, "from": me })).await?;
    on_code(&pc);
    let want = ack_proof("aregoland/device-add-ack/v1", &nonce, &me, &target)?;
    let ack = line
        .wait(Duration::from_secs(secs), |f| f.msg["type"] == "device_add_anchor_ack" && f.msg["from"].as_str().map(normalise_id) == Some(normalise_id(&target)))
        .await
        .map_err(|_| format!("no ack from {target} within {secs} s"))?
        .msg;
    if ack["proof"].as_str() != Some(want.as_str()) {
        return Err("the ack's proof does not hold — not from the device the code named".into());
    }
    let mut out = json!({ "ack": "valid", "newDevice": target, "hold": status });
    if let Some(j) = ack.get("joined") {
        let new_id = j["device_id"].as_str().unwrap_or("");
        let ok_id = j["proof"].as_str() == Some(ack_proof("aregoland/device-add-joined/v1", &nonce, &me, new_id)?.as_str());
        let msg = format!("aregoland/device-add-joined-key/v1|{}|{}|{}", normalise_id(&me), normalise_id(&target), normalise_id(new_id));
        let ok_key = j["key_proof"].as_str().is_some_and(|sig| crate::crypto::verify(&j["public_key_jwk"], &msg, sig)) && is_self_certifying(new_id, &j["public_key_jwk"]);
        out["joined"] = json!({ "deviceId": new_id, "idProof": ok_id, "keyProof": ok_key });
        if !(ok_id && ok_key) {
            return Err(format!("the joined device's proofs do not hold: {out}"));
        }
    }
    Ok(out)
}

// ── pairing: the new device ─────────────────────────────────────────────────

/// Waits in its own inbox for an anchor, takes it once the pair code (file
/// `pair-code` in the state folder) matches, recovers and links under the
/// account, and acknowledges.
pub async fn pair_join(s: &mut State, line: &mut Line, secs: u64) -> Result<Value> {
    if s.eudi_hash.is_some() {
        return Err("this device already belongs to an account".into());
    }
    let me = s.device_id();
    line.send(&json!({ "type": "join", "roomId": format!("inbox:{me}") })).await?;
    let code_file = s.path.with_file_name("pair-code");
    let _ = std::fs::remove_file(&code_file);
    let end = tokio::time::Instant::now() + Duration::from_secs(secs);
    let mut anchors: Vec<(Value, String)> = Vec::new();
    loop {
        if tokio::time::Instant::now() >= end {
            return Err(format!("no matching anchor and pair code within {secs} s ({} anchor(s) came)", anchors.len()));
        }
        if let Some(f) = line.next(Duration::from_millis(500)).await? {
            if f.msg["type"] == "device_add_anchor" {
                if let Ok(text) = open_string(&s.device_key(), &me, f.msg["sealed"].as_str().unwrap_or("")) {
                    if let Ok(a) = serde_json::from_str::<Value>(&text) {
                        if a["v"] == 1 && a["eudi_hash"].is_string() && anchors.len() < 16 {
                            println!("{}", json!({ "event": "anchor", "from": f.msg["from"] }));
                            anchors.push((a, f.msg["from"].as_str().unwrap_or("").to_string()));
                        }
                    }
                }
            }
        }
        let typed = std::fs::read_to_string(&code_file).unwrap_or_default().trim().to_uppercase();
        if typed.len() != 6 {
            continue;
        }
        let Some((anchor, scanner)) = anchors.iter().rev().find(|(a, _)| a["pair_code"].as_str() == Some(typed.as_str())).cloned() else { continue };
        let hash = anchor["eudi_hash"].as_str().unwrap().to_string();
        let recovered = post("/eudi/recover", &json!({ "eudi_hash": hash }), None).await?;
        if recovered["found"] != true {
            return Err(format!("the account of the anchor is not found: {recovered}"));
        }
        let ts = iso_now();
        let linked = post(
            "/identity/link",
            &json!({
                "eudi_hash": hash, "device_id": me, "key_material": "software", "public_key_jwk": s.device_key().jwk(),
                "signature": s.device_key().sign(&format!("{me}identity_link{hash}{ts}")), "timestamp": ts,
            }),
            None,
        )
        .await?;
        s.eudi_hash = Some(hash);
        s.account_secret = anchor["account_secret"].as_str().map(String::from);
        s.save()?;
        let mut ack = json!({ "type": "device_add_anchor_ack", "from": me });
        if let Some(n) = anchor["ack_nonce"].as_str() {
            ack["proof"] = json!(ack_proof("aregoland/device-add-ack/v1", n, &scanner, &me)?);
        }
        relay_to_inbox(&scanner, &ack).await?;
        return Ok(json!({ "linkedUnder": "account of the anchor", "scanner": scanner, "alId": linked["al_id"], "devices": linked["linked_identities"].as_array().map(|a| a.len()) }));
    }
}

// ── sync ────────────────────────────────────────────────────────────────────

struct Sync {
    key: Aes256Gcm,
    channel: String,
    me: String,
    rooms: BTreeMap<String, String>, // room → peer
    seen: std::collections::BTreeSet<String>,
    chunks: BTreeMap<String, Vec<Option<String>>>,
}

fn hkdf32(ikm: &[u8], salt: &str, info: &str) -> [u8; 32] {
    let mut out = [0u8; 32];
    Hkdf::<Sha256>::new(Some(salt.as_bytes()), ikm).expand(info.as_bytes(), &mut out).expect("32 bytes");
    out
}

/// `channelId` (32 base64url characters) and the AES-256-GCM key.
pub fn sync_keys(eudi_hash: &str, account_secret: &str) -> (String, [u8; 32]) {
    let ch = URL_SAFE_NO_PAD.encode(hkdf32(eudi_hash.as_bytes(), "aregoland-device-sync-channel", "v1"));
    (ch[..32].to_string(), hkdf32(account_secret.as_bytes(), "aregoland-device-sync-key", "v1"))
}

pub fn sync_room(channel: &str, a: &str, b: &str) -> String {
    let mut ids = [a, b];
    ids.sort();
    let digest = sha256(format!("{channel}|{}|{}", ids[0], ids[1]).as_bytes());
    format!("dsrtc:{}", &URL_SAFE_NO_PAD.encode(digest)[..32])
}

impl Sync {
    fn seal(&self, plain: &Value) -> (String, String) {
        let iv = random_bytes(12);
        let ct = self.key.encrypt(Nonce::from_slice(&iv), plain.to_string().as_bytes()).expect("seal");
        (b64(&iv), b64(&ct))
    }

    fn open(&self, iv: &str, ct: &str) -> Result<Value> {
        let (iv, ct) = (unb64(iv)?, unb64(ct)?);
        if iv.len() != 12 {
            return Err("iv".into());
        }
        let plain = self.key.decrypt(Nonce::from_slice(&iv), ct.as_slice()).map_err(|_| "envelope does not open")?;
        serde_json::from_slice(&plain).map_err(|e| e.to_string())
    }

    /// One envelope for `peer`'s room; `queued` gives it an `ob` the peer acknowledges.
    fn envelope(&self, event: &Value, queued: bool) -> String {
        let id = uuid4();
        let ob = if queued { Some(id.clone()) } else { None };
        let mut e = event.clone();
        e["_bind"] = json!({ "id": id, "sender": self.me, "ob": ob });
        let (iv, ct) = self.seal(&e);
        let mut env = json!({ "id": id, "sender": self.me, "iv": iv, "ciphertext": ct });
        if let Some(ob) = ob {
            env["ob"] = json!(ob);
        }
        env.to_string()
    }

    /// A relayed frame of a room: a piece, an envelope or a sealed ack.
    fn receive(&mut self, peer: &str, raw: &str) -> Result<Option<(Value, Option<String>)>> {
        let v: Value = serde_json::from_str(raw).map_err(|e| e.to_string())?;
        if let Some(cid) = v["__dsc"].as_str() {
            let (i, n) = (v["i"].as_u64().unwrap_or(0) as usize, v["n"].as_u64().unwrap_or(0) as usize);
            if n == 0 || i >= n || n > 4096 {
                return Err("bad piece".into());
            }
            let slot = self.chunks.entry(cid.to_string()).or_insert_with(|| vec![None; n]);
            slot[i] = v["d"].as_str().map(String::from);
            if slot.iter().all(Option::is_some) {
                let whole: String = self.chunks.remove(cid).unwrap().into_iter().map(Option::unwrap).collect();
                return self.receive(peer, &whole);
            }
            return Ok(None);
        }
        if v["_dsack2"] == 1 {
            if v["sender"].as_str() != Some(peer) {
                return Err("ack from another sender".into());
            }
            let body = self.open(v["iv"].as_str().unwrap_or(""), v["ciphertext"].as_str().unwrap_or(""))?;
            return Ok(Some((json!({ "type": "_ack", "ob": body["_ack"]["ob"] }), None)));
        }
        if v["sender"].as_str() != Some(peer) {
            return Err(format!("envelope from {} in {peer}'s room", v["sender"]));
        }
        let id = v["id"].as_str().ok_or("envelope without id")?.to_string();
        if !self.seen.insert(id.clone()) {
            return Ok(None);
        }
        let mut e = self.open(v["iv"].as_str().unwrap_or(""), v["ciphertext"].as_str().unwrap_or(""))?;
        let bind = e["_bind"].clone();
        let ob = v["ob"].as_str().map(String::from);
        if bind["id"].as_str() != Some(id.as_str()) || bind["sender"].as_str() != Some(peer) || bind["ob"].as_str().map(String::from) != ob {
            return Err("the envelope's _bind does not match its clear fields".into());
        }
        e.as_object_mut().unwrap().remove("_bind");
        Ok(Some((e, ob)))
    }

    fn ack(&self, peer: &str, ob: &str) -> String {
        let (iv, ct) = self.seal(&json!({ "_ack": { "ob": ob, "from": self.me, "to": peer } }));
        json!({ "_dsack2": 1, "sender": self.me, "iv": iv, "ciphertext": ct }).to_string()
    }
}

async fn send_value(st: &Sync, line: &mut Line, room: &str, pot: &str, value: &Value) -> Result<()> {
    let now = iso_now();
    let event = json!({ "type": "sync_change", "pot": pot, "op": "upsert", "id": "v",
        "item": { "id": "v", "value": value, "updatedAt": now }, "updatedAt": now, "origin": "Kern-CLI", "ts": now });
    line.send(&json!({ "_dsrelay": st.envelope(&event, true), "room": room })).await
}

/// Stays in the sync rooms of the own devices for `secs` seconds: answers
/// state requests with an empty full state, acknowledges what comes, logs
/// every change, and sends `set` (pot, JSON value) once as a value change.
pub async fn sync(s: &mut State, line: &mut Line, secs: u64, set: Option<(String, Value)>, log: impl Fn(Value)) -> Result<Vec<Value>> {
    let hash = s.eudi_hash.clone().ok_or("no account")?;
    let secret = s.account_secret.clone().ok_or("no account secret")?;
    let (channel, key) = sync_keys(&hash, &secret);
    let token = line.session_token().ok_or("no session token")?.to_string();
    let list = post("/identity/list", &json!({ "eudi_hash": hash }), Some(&token)).await?;
    let me = s.device_id();
    let peers: Vec<String> = list["linked_identities"]
        .as_array()
        .map(|a| a.iter().filter(|l| l["is_separated"] != true).filter_map(|l| l["device_id"].as_str().map(String::from)).filter(|d| *d != me).collect())
        .unwrap_or_default();
    log(json!({ "event": "sync-peers", "peers": peers }));
    let mut st = Sync { key: Aes256Gcm::new(&key.into()), channel, me: me.clone(), rooms: BTreeMap::new(), seen: Default::default(), chunks: Default::default() };
    for p in &peers {
        let room = sync_room(&st.channel, &me, p);
        line.join(s, &room).await?;
        st.rooms.insert(room, p.clone());
    }
    let mut received = Vec::new();
    let mut resent = std::collections::BTreeSet::new();
    let end = tokio::time::Instant::now() + Duration::from_secs(secs);
    while tokio::time::Instant::now() < end {
        let Some(f) = line.next(Duration::from_millis(500)).await? else { continue };
        let Some(room) = f.msg["room"].as_str().map(String::from) else { continue };
        let Some(peer) = st.rooms.get(&room).cloned() else { continue };
        match f.msg["type"].as_str() {
            Some("joined") | Some("peer_joined") => {
                log(json!({ "event": "sync-room", "peer": peer, "type": f.msg["type"], "peers": f.msg["peers"] }));
                let present = f.msg["type"] == "peer_joined" || f.msg["peers"].as_u64().unwrap_or(1) >= 2;
                if present {
                    if let Some((pot, value)) = &set {
                        send_value(&st, line, &room, pot, value).await?;
                        log(json!({ "event": "sync-sent", "peer": peer, "pot": pot, "value": value }));
                    }
                }
                continue;
            }
            Some("join_rejected") => {
                log(json!({ "event": "sync-join-rejected", "peer": peer, "reason": f.msg["reason"] }));
                continue;
            }
            _ => {}
        }
        let Some(raw) = f.msg["_dsrelay"].as_str() else { continue };
        match st.receive(&peer, raw) {
            Ok(Some((event, ob))) => {
                // The peer reads its own-device list only after the pairing ack
                // and then every 60 s: a change sent before it knew this device
                // was dropped. Its first frame says it knows us now — the change
                // goes once more (the value change is idempotent).
                if !resent.contains(&peer) {
                    resent.insert(peer.clone());
                    if let Some((pot, value)) = &set {
                        send_value(&st, line, &room, pot, value).await?;
                        log(json!({ "event": "sync-resent", "peer": peer, "pot": pot }));
                    }
                }
                if let Some(ob) = &ob {
                    line.send(&json!({ "_dsrelay": st.ack(&peer, ob), "room": room })).await?;
                }
                let kind = event["type"].as_str().unwrap_or("").to_string();
                match kind.as_str() {
                    "sync_state_request" => {
                        let answer = json!({ "type": "sync_state", "full": true, "maxSeq": now_ms(), "pots": {}, "ts": iso_now() });
                        line.send(&json!({ "_dsrelay": st.envelope(&answer, false), "room": room })).await?;
                        log(json!({ "event": "sync-state-answered", "peer": peer }));
                    }
                    "sync_change" => {
                        log(json!({ "event": "sync-change-in", "peer": peer, "pot": event["pot"], "op": event["op"], "id": event["id"], "value": event["item"]["value"] }));
                        received.push(event.clone());
                    }
                    "sync_state" => log(json!({ "event": "sync-state-in", "peer": peer, "pots": event["pots"].as_object().map(|m| m.iter().map(|(k, v)| (k.clone(), v.as_array().map(|a| a.len()).unwrap_or(0))).collect::<BTreeMap<_, _>>()) })),
                    "_ack" => log(json!({ "event": "sync-ack-in", "peer": peer, "ob": event["ob"] })),
                    other => log(json!({ "event": "sync-event-in", "peer": peer, "type": other })),
                }
            }
            Ok(None) => {}
            Err(e) => log(json!({ "event": "sync-error", "peer": peer, "error": e })),
        }
    }
    Ok(received)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::crypto::P256;

    #[test]
    fn iso_and_uuid() {
        assert_eq!(iso_of_ms(0), "1970-01-01T00:00:00.000Z");
        assert_eq!(iso_of_ms(1_792_584_000_123), "2026-10-21T12:00:00.123Z");
        assert_eq!(iso_of_ms(951_782_400_000), "2000-02-29T00:00:00.000Z");
        let u = uuid4();
        assert_eq!((u.len(), &u[14..15]), (36, "4"));
    }

    #[test]
    fn codes_and_proofs() {
        let k = P256::generate();
        let code = format!("AG1d:{}:{}", k.device_id(), URL_SAFE_NO_PAD.encode(k.public_raw()));
        let (id, jwk) = parse_device_code(&code).unwrap();
        assert_eq!(id, k.device_id());
        assert!(is_self_certifying(&id, &jwk));
        assert!(parse_device_code(&code.replace("AG1d:", "AG1c:")).is_err());
        let other = P256::generate();
        assert!(parse_device_code(&format!("AG1d:{}:{}", other.device_id(), URL_SAFE_NO_PAD.encode(k.public_raw()))).is_err());
        let pc = pair_code();
        assert!(pc.len() == 6 && pc.bytes().all(|c| PAIR_ALPHABET.contains(&c)));
        let n = URL_SAFE_NO_PAD.encode([9u8; 32]);
        assert_eq!(ack_proof("d", &n, "AC-AB-CD", "x").unwrap(), ack_proof("d", &n, "abcd", "X").unwrap(), "ids normalised");
        assert_ne!(ack_proof("d", &n, "a", "b").unwrap(), ack_proof("e", &n, "a", "b").unwrap());
    }

    #[test]
    fn sync_envelope_round_trip_and_bind() {
        let (ch, key) = sync_keys("hash", "secret");
        assert_eq!(ch.len(), 32);
        assert!(sync_room(&ch, "b", "a").starts_with("dsrtc:") && sync_room(&ch, "b", "a") == sync_room(&ch, "a", "b"));
        let mk = |me: &str| Sync { key: Aes256Gcm::new(&key.into()), channel: ch.clone(), me: me.into(), rooms: BTreeMap::new(), seen: Default::default(), chunks: Default::default() };
        let a = mk("aaa");
        let mut b = mk("bbb");
        let env = a.envelope(&json!({ "type": "sync_change", "pot": "p" }), true);
        let (e, ob) = b.receive("aaa", &env).unwrap().unwrap();
        assert_eq!(e["pot"], "p");
        assert!(ob.is_some() && e.get("_bind").is_none());
        assert!(b.receive("aaa", &env).unwrap().is_none(), "a repeat is dropped");
        assert!(b.receive("ccc", &a.envelope(&json!({}), false)).is_err(), "only from the room's peer");
        let mut forged: Value = serde_json::from_str(&a.envelope(&json!({}), true)).unwrap();
        forged["ob"] = json!("other");
        assert!(b.receive("aaa", &forged.to_string()).is_err(), "ob must match _bind");
        let ack = b.ack("aaa", ob.as_deref().unwrap());
        let mut a2 = mk("aaa");
        let (got, _) = a2.receive("bbb", &ack).unwrap().unwrap();
        assert_eq!(got["ob"].as_str(), ob.as_deref());
    }
}
