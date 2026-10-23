//! The signaling line (3640i): sign-in with the line-bound proof `auth_v: 3`
//! (`auth/ownership-proof.ts`, server.js `auth`), a frame key for
//! server-attested frames (`server-frame-proof.ts`), and reading frames.

use crate::crypto::{hmac_hex, random_bytes, P256};
use crate::state::{now_ms, State};
use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use std::time::Duration;
use tokio::net::TcpStream;
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::{MaybeTlsStream, WebSocketStream};

pub type Result<T> = std::result::Result<T, String>;

/// One frame off the line, and whether the server attested it.
pub struct Frame {
    pub msg: Value,
    pub attested: bool,
}

pub struct Line {
    ws: WebSocketStream<MaybeTlsStream<TcpStream>>,
    frame_key: Vec<u8>,
    /// This line's challenge nonce; a room join is proven against it too.
    nonce: String,
    pub auth_ok: Value,
}

pub fn ws_url() -> String {
    std::env::var("AREGOLAND_WS").unwrap_or_else(|_| "wss://dev.aregoland.eu/ws-signal".into())
}

const SRV_SUFFIX_LEN: usize = r#","srv":""#.len() + 64 + r#""}"#.len();

/// `{…,"srv":"<64 hex>"}` → the frame without the suffix, if the HMAC over
/// `aregoland-server-frame:v1\n` + that frame holds under this line's key.
fn attested(raw: &str, key: &[u8]) -> bool {
    if raw.len() < SRV_SUFFIX_LEN || !raw.ends_with("\"}") {
        return false;
    }
    let cut = raw.len() - SRV_SUFFIX_LEN;
    let (body, suffix) = raw.split_at(cut);
    let Some(mac) = suffix.strip_prefix(r#","srv":""#).and_then(|m| m.strip_suffix("\"}")) else { return false };
    if mac.len() != 64 || !mac.bytes().all(|c| c.is_ascii_hexdigit()) {
        return false;
    }
    let body = format!("{body}}}");
    hmac_hex(key, format!("aregoland-server-frame:v1\n{body}").as_bytes()) == mac
}

impl Line {
    /// Opens the line, proves the identity bound to it, waits for `auth_ok`.
    pub async fn sign_in(s: &State, watch_ids: &[String]) -> Result<Line> {
        let (ws, _) = tokio_tungstenite::connect_async(ws_url()).await.map_err(|e| format!("connect {}: {e}", ws_url()))?;
        let frame_key = random_bytes(32);
        let mut line = Line { ws, frame_key, nonce: String::new(), auth_ok: Value::Null };
        line.send(&json!({ "type": "auth_challenge_request" })).await?;
        let nonce = line
            .wait(Duration::from_secs(10), |f| f.msg["type"] == "auth_challenge")
            .await?
            .msg["nonce"]
            .as_str()
            .ok_or("auth_challenge without nonce")?
            .to_string();
        line.nonce = nonce.clone();
        let me = s.device_key();
        let id = s.device_id();
        let session = P256::generate();
        let sjwk = session.jwk();
        let ts = now_ms().to_string();
        let frame_key_hex = hex::encode(&line.frame_key);
        let signature = me.sign(&format!("aregoland/ws-session/v1|{id}|{}|{}|{ts}", sjwk["x"].as_str().unwrap(), sjwk["y"].as_str().unwrap()));
        let binding = session.sign(&format!("aregoland/ws-bind/v1|{id}|{nonce}|auth|{frame_key_hex}"));
        line.send(&json!({
            "type": "auth",
            "deviceId": id,
            "displayName": s.display_name,
            "publicKeyJwk": me.jwk(),
            "signature": signature,
            "timestamp": ts,
            "auth_v": 3,
            "session_jwk": sjwk,
            "binding": binding,
            "frame_key": frame_key_hex,
            "watchIds": watch_ids,
            "hideOnlineStatus": true,
        }))
        .await?;
        let ok = line
            .wait(Duration::from_secs(15), |f| f.msg["type"] == "auth_ok" || f.msg["type"] == "auth_error")
            .await?;
        if ok.msg["type"] == "auth_error" {
            return Err(format!("auth_error: {}", ok.msg));
        }
        line.auth_ok = ok.msg;
        Ok(line)
    }

    /// Joins a room on this line (`signaling-mux.ts` `sendJoin`): the
    /// line-bound proof with purpose `join` (`getLineProof`), `mux: true`.
    pub async fn join(&mut self, s: &State, room: &str) -> Result<()> {
        let me = s.device_key();
        let id = s.device_id();
        let session = P256::generate();
        let sjwk = session.jwk();
        let ts = now_ms().to_string();
        let signature = me.sign(&format!("aregoland/ws-session/v1|{id}|{}|{}|{ts}", sjwk["x"].as_str().unwrap(), sjwk["y"].as_str().unwrap()));
        let binding = session.sign(&format!("aregoland/ws-bind/v1|{id}|{}|join|", self.nonce));
        self.send(&json!({
            "type": "join", "roomId": room, "selfId": id, "mux": true,
            "deviceId": id, "publicKeyJwk": me.jwk(), "signature": signature, "timestamp": ts,
            "auth_v": 3, "session_jwk": sjwk, "binding": binding,
        }))
        .await
    }

    pub fn session_token(&self) -> Option<&str> {
        self.auth_ok["session_token"].as_str()
    }

    pub fn proven(&self) -> bool {
        self.auth_ok["proven"] == true
    }

    pub async fn send(&mut self, v: &Value) -> Result<()> {
        self.ws.send(Message::Text(v.to_string())).await.map_err(|e| format!("send: {e}"))
    }

    /// The next frame, or `None` when nothing comes within `limit`. Pings are
    /// answered on the way.
    pub async fn next(&mut self, limit: Duration) -> Result<Option<Frame>> {
        loop {
            let m = match tokio::time::timeout(limit, self.ws.next()).await {
                Err(_) => return Ok(None),
                Ok(None) => return Err("line closed".into()),
                Ok(Some(Err(e))) => return Err(format!("line: {e}")),
                Ok(Some(Ok(m))) => m,
            };
            let raw = match m {
                Message::Text(t) => t,
                Message::Ping(p) => {
                    self.ws.send(Message::Pong(p)).await.ok();
                    continue;
                }
                Message::Close(_) => return Err("line closed by the server".into()),
                _ => continue,
            };
            let Ok(msg) = serde_json::from_str::<Value>(&raw) else { continue };
            if msg["type"] == "ping" {
                self.send(&json!({ "type": "pong" })).await?;
                continue;
            }
            return Ok(Some(Frame { attested: attested(&raw, &self.frame_key), msg }));
        }
    }

    /// Reads until a frame matches, within `limit` overall.
    pub async fn wait(&mut self, limit: Duration, want: impl Fn(&Frame) -> bool) -> Result<Frame> {
        let end = tokio::time::Instant::now() + limit;
        loop {
            let left = end.saturating_duration_since(tokio::time::Instant::now());
            if left.is_zero() {
                return Err("timed out waiting for a frame".into());
            }
            match self.next(left).await? {
                Some(f) if want(&f) => return Ok(f),
                _ => {}
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn attested_frames() {
        let key = [7u8; 32];
        let body = r#"{"type":"sym_pairing","payload":"x"}"#;
        let mac = hmac_hex(&key, format!("aregoland-server-frame:v1\n{body}").as_bytes());
        let raw = format!(r#"{{"type":"sym_pairing","payload":"x","srv":"{mac}"}}"#);
        assert!(attested(&raw, &key));
        assert!(!attested(&raw, &[8u8; 32]), "another line's key");
        assert!(!attested(&raw.replace("\"x\"", "\"y\""), &key), "a changed frame");
        assert!(!attested(body, &key), "no suffix");
    }
}
