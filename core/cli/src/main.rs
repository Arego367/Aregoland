//! aregoland-cli — the headless core CLI of N1 (3640i). A test tool: an
//! Aregoland device of its own that signs in on dev and talks to the web app.
//!
//!   aregoland-cli --state DIR init [NAME]      make the identity (device key,
//!                                              account key, Olm account, bundle)
//!   aregoland-cli --state DIR show             id, keys, bundle, contacts
//!   aregoland-cli --state DIR signin           sign in, print auth_ok
//!   aregoland-cli --state DIR role ROLE        take a test role on dev
//!   aregoland-cli --state DIR partners         the other roles' device ids (dev)
//!   aregoland-cli --state DIR request ID [S]   ask ID to be a contact, wait S
//!                                              seconds (default 60) for the answer
//!   aregoland-cli --state DIR chat ID [S]      the partner test of chat.text on the
//!                                              Olm line (3640j): message out, receipt
//!                                              and the web's answer in
//!   aregoland-cli --state DIR account          a new account for this device (3640k)
//!   aregoland-cli --state DIR code             its device code AG1d:…
//!   aregoland-cli --state DIR pair-add CODE [S]  add the device of CODE to the account;
//!                                              prints the pair code, waits for the ack
//!   aregoland-cli --state DIR pair-join [S]    wait for an anchor, take it once DIR/pair-code
//!                                              holds the pair code, link, acknowledge
//!   aregoland-cli --state DIR sync [S] [POT=JSON]  own-device sync over the relay;
//!                                              sends POT once as a value change
//!   aregoland-cli --state DIR house-member [S] the web founder adds the CLI to a house and
//!                                              its MLS group (4018a); the code from DIR/invite-code
//!   aregoland-cli --state DIR house-found [S]  the CLI founds a house and adds a web device to
//!                                              it and its MLS group (4018a); code to DIR/invite-code-out
//!   aregoland-cli --state DIR listen [S]       stay online S seconds (default
//!                                              300): answer contact requests,
//!                                              take answers to own requests
//!
//! Server: `AREGOLAND_HTTP` / `AREGOLAND_WS`, default dev.aregoland.eu.
//! Exit code 0 = done, 1 = failed (the reason on stderr).

mod bundle;
mod contact;
mod crypto;
mod house;
mod own;
mod p2p;
mod signal;
mod state;
mod ws;

use serde_json::{json, Value};
use state::State;
use std::path::PathBuf;
use std::time::Duration;

type Result<T> = std::result::Result<T, String>;

fn usage() -> String {
    "usage: aregoland-cli --state DIR (init [NAME] | show | signin | role ROLE | partners | request ID [SECONDS] | chat ID [SECONDS] | account | code | pair-add CODE [S] | pair-join [S] | sync [S] [POT=JSON] | house-member [S] | house-found [S] | listen [SECONDS])".into()
}

#[tokio::main]
async fn main() {
    env_logger::Builder::from_env(env_logger::Env::default().default_filter_or("warn")).target(env_logger::Target::Stderr).init();
    if let Err(e) = run(std::env::args().skip(1).collect()).await {
        eprintln!("aregoland-cli: {e}");
        std::process::exit(1);
    }
}

/// One JSON line per event, flushed at once (a log file must show it while the run lasts).
fn log(v: Value) {
    use std::io::Write;
    let mut out = std::io::stdout().lock();
    let _ = writeln!(out, "{v}");
    let _ = out.flush();
}

async fn run(args: Vec<String>) -> Result<()> {
    let mut it = args.into_iter();
    let (Some(flag), Some(dir)) = (it.next(), it.next()) else { return Err(usage()) };
    if flag != "--state" {
        return Err(usage());
    }
    let dir = PathBuf::from(dir);
    let cmd = it.next().ok_or_else(usage)?;
    let rest: Vec<String> = it.collect();
    match cmd.as_str() {
        "init" => {
            let s = State::create(&dir, rest.first().map(String::as_str).unwrap_or("Kern-CLI"))?;
            log(json!({ "event": "init", "deviceId": s.device_id() }));
        }
        "show" => {
            let s = State::load(&dir)?;
            log(json!({
                "deviceId": s.device_id(),
                "displayName": s.display_name,
                "publicKeyJwk": s.device_key().jwk(),
                "bundle": bundle::own_bundle(&s),
                "contacts": s.contacts.values().map(|c| json!({ "deviceId": c.device_id, "name": c.display_name, "how": c.how, "olm": c.bundle.as_ref().and_then(|b| b.get("olm")).is_some() })).collect::<Vec<_>>(),
                "asked": s.asked.keys().collect::<Vec<_>>(),
                "testRole": s.test_role,
            }));
        }
        "signin" => {
            let s = State::load(&dir)?;
            let line = ws::Line::sign_in(&s, &[]).await?;
            log(json!({ "event": "signed-in", "proven": line.proven(), "auth_ok": line.auth_ok }));
            if !line.proven() {
                return Err("auth_ok came, but the server did not count the line as proven".into());
            }
        }
        "role" => {
            let mut s = State::load(&dir)?;
            let role = rest.first().ok_or_else(usage)?.clone();
            let line = ws::Line::sign_in(&s, &[]).await?;
            let token = line.session_token().ok_or("auth_ok without session_token")?.to_string();
            let url = format!("{}/testgeraete/rolle", contact::http_base());
            let r = reqwest::Client::new()
                .post(&url)
                .header("x-session-token", token)
                .json(&json!({ "role": role, "deviceLabel": "Kern-CLI (3640)" }))
                .send()
                .await
                .map_err(|e| format!("{url}: {e}"))?;
            let status = r.status();
            let answer: Value = r.json().await.unwrap_or(Value::Null);
            if !status.is_success() {
                return Err(format!("role: HTTP {status} {answer}"));
            }
            s.test_role = Some(role);
            s.save()?;
            log(json!({ "event": "role", "answer": answer }));
        }
        "partners" => {
            let s = State::load(&dir)?;
            let line = ws::Line::sign_in(&s, &[]).await?;
            let token = line.session_token().ok_or("auth_ok without session_token")?.to_string();
            let url = format!("{}/testgeraete/partner", contact::http_base());
            let r = reqwest::Client::new().get(&url).header("x-session-token", token).send().await.map_err(|e| format!("{url}: {e}"))?;
            let status = r.status();
            let answer: Value = r.json().await.unwrap_or(Value::Null);
            if !status.is_success() {
                return Err(format!("partners: HTTP {status} {answer}"));
            }
            log(json!({ "event": "partners", "answer": answer }));
        }
        "request" => {
            let mut s = State::load(&dir)?;
            let target = crypto::normalise_id(rest.first().ok_or_else(usage)?);
            let secs: u64 = rest.get(1).and_then(|x| x.parse().ok()).unwrap_or(60);
            let mut line = ws::Line::sign_in(&s, std::slice::from_ref(&target)).await?;
            let (_, seal) = contact::learned_key(&line, &target).ok_or(format!(
                "the server gives no key for {target} (no reason: not a test-role pair, no shared house, not online before)"
            ))?;
            let answer = contact::send_request(&mut s, &target, &seal).await?;
            log(json!({ "event": "request-sent", "target": target, "answer": answer }));
            wait_loop(&mut s, &mut line, secs, Some(&target)).await?;
        }
        "chat" => {
            // The partner test of `chat.text` (testmode/partner-half.ts): send
            // `[Testlauf] chat.text <nonce>` on the Olm line, wait for the web
            // device's `[Testlauf-Quittung] <nonce>` (its message to us) and its
            // receipt `msg_ack` for ours. Exit 0 only when both came.
            let mut s = State::load(&dir)?;
            let peer = crypto::normalise_id(rest.first().ok_or_else(usage)?);
            let secs: u64 = rest.get(1).and_then(|x| x.parse().ok()).unwrap_or(120);
            let mut line = ws::Line::sign_in(&s, std::slice::from_ref(&peer)).await?;
            let mut pair = p2p::PairLine::open(&s, &mut line, &peer).await?;
            let nonce: String = crypto::random_bytes(8).iter().map(|b| "abcdefghijklmnopqrstuvwxyz0123456789".as_bytes()[(*b as usize) % 36] as char).collect();
            let test = format!("[Testlauf] chat.text {nonce}");
            let receipt = format!("[Testlauf-Quittung] {nonce}");
            let (mut sent, mut acked, mut answered): (Option<String>, bool, bool) = (None, false, false);
            let end = tokio::time::Instant::now() + Duration::from_secs(secs);
            while tokio::time::Instant::now() < end {
                let mut events = Vec::new();
                if let Some(f) = line.next(Duration::from_millis(40)).await? {
                    if f.msg["room"].is_string() {
                        if let Err(e) = pair.on_signal(&mut s, &mut line, &f.msg, &mut events).await {
                            log(json!({ "event": "error", "where": "signal", "error": e }));
                        }
                    } else if let Ok(Some(_)) = contact::handle(&mut s, &f.msg, f.attested).await {
                        log(json!({ "event": "contact-frame", "type": f.msg["type"] }));
                    }
                }
                if let Err(e) = pair.next_rtc(&mut s, &mut line, Duration::from_millis(40), &mut events).await {
                    log(json!({ "event": "error", "where": "channel", "error": e }));
                }
                for e in events {
                    match e {
                        p2p::Event::Chat { id, text } => {
                            log(json!({ "event": "chat-in", "id": id, "text": text }));
                            if text.trim() == receipt {
                                answered = true;
                            }
                        }
                        p2p::Event::Ack(ids) => {
                            log(json!({ "event": "ack-in", "ids": ids }));
                            if sent.as_ref().is_some_and(|id| ids.contains(id)) {
                                acked = true;
                            }
                        }
                        other => log(json!({ "event": "line", "what": format!("{other:?}") })),
                    }
                }
                if sent.is_none() && pair.ready() {
                    let id = pair.send_chat(&mut s, &test).await?;
                    log(json!({ "event": "chat-out", "id": id, "text": test }));
                    sent = Some(id);
                }
                if answered && acked {
                    log(json!({ "event": "chat-ok", "peer": peer, "nonce": nonce }));
                    pair.close().await;
                    return Ok(());
                }
            }
            pair.close().await;
            return Err(format!("chat with {peer}: sent={} acked={acked} answered={answered} within {secs} s", sent.is_some()));
        }
        "account" => {
            let mut s = State::load(&dir)?;
            let answer = own::create_account(&mut s).await?;
            log(json!({ "event": "account", "answer": answer }));
        }
        "code" => {
            let s = State::load(&dir)?;
            log(json!({ "event": "code", "code": own::device_code(&s) }));
        }
        "pair-add" => {
            let mut s = State::load(&dir)?;
            let code = rest.first().ok_or_else(usage)?.clone();
            let secs: u64 = rest.get(1).and_then(|x| x.parse().ok()).unwrap_or(180);
            let mut line = ws::Line::sign_in(&s, &[]).await?;
            let out = own::pair_add(&mut s, &mut line, &code, secs, |pc| log(json!({ "event": "pair-code", "code": pc }))).await?;
            log(json!({ "event": "paired", "result": out }));
        }
        "pair-join" => {
            let mut s = State::load(&dir)?;
            let secs: u64 = rest.first().and_then(|x| x.parse().ok()).unwrap_or(300);
            let mut line = ws::Line::sign_in(&s, &[]).await?;
            log(json!({ "event": "waiting-for-anchor", "code": own::device_code(&s), "pairCodeFile": dir.join("pair-code") }));
            let out = own::pair_join(&mut s, &mut line, secs).await?;
            log(json!({ "event": "joined-account", "result": out }));
        }
        "sync" => {
            let mut s = State::load(&dir)?;
            let secs: u64 = rest.first().and_then(|x| x.parse().ok()).unwrap_or(120);
            let set = match rest.get(1) {
                Some(kv) => {
                    let (k, v) = kv.split_once('=').ok_or("set as POT=JSON")?;
                    Some((k.to_string(), serde_json::from_str::<Value>(v).map_err(|e| format!("value: {e}"))?))
                }
                None => None,
            };
            let mut line = ws::Line::sign_in(&s, &[]).await?;
            let got = own::sync(&mut s, &mut line, secs, set, log).await?;
            log(json!({ "event": "sync-done", "changesIn": got.len() }));
        }
        "house-member" | "house-found" => {
            let mut s = State::load(&dir)?;
            let secs: u64 = rest.first().and_then(|x| x.parse().ok()).unwrap_or(300);
            if cmd == "house-member" {
                house::member(&dir, &mut s, secs).await?;
            } else {
                house::found(&dir, &mut s, secs).await?;
            }
        }
        "listen" => {
            let mut s = State::load(&dir)?;
            let secs: u64 = rest.first().and_then(|x| x.parse().ok()).unwrap_or(300);
            let mut line = ws::Line::sign_in(&s, &[]).await?;
            log(json!({ "event": "listening", "deviceId": s.device_id(), "seconds": secs }));
            wait_loop(&mut s, &mut line, secs, None).await?;
        }
        _ => return Err(usage()),
    }
    Ok(())
}

/// Reads frames for `secs` seconds; with `until`, returns as soon as that
/// device became a contact, and fails if it did not in time.
async fn wait_loop(s: &mut State, line: &mut ws::Line, secs: u64, until: Option<&str>) -> Result<()> {
    let end = tokio::time::Instant::now() + Duration::from_secs(secs);
    loop {
        let left = end.saturating_duration_since(tokio::time::Instant::now());
        if left.is_zero() {
            return match until {
                Some(t) => Err(format!("{t} did not answer within {secs} s")),
                None => Ok(()),
            };
        }
        let Some(f) = line.next(left.min(Duration::from_secs(25))).await? else {
            line.send(&json!({ "type": "ping" })).await?;
            continue;
        };
        match contact::handle(s, &f.msg, f.attested).await {
            Ok(Some(contact::Outcome::Accepted(id))) => log(json!({ "event": "request-accepted-by-me", "from": id })),
            Ok(Some(contact::Outcome::Answered(id))) => {
                log(json!({ "event": "contact", "deviceId": id, "olm": s.contacts[&id].bundle.as_ref().and_then(|b| b.get("olm")).is_some() }));
                if until == Some(id.as_str()) {
                    return Ok(());
                }
            }
            Ok(Some(contact::Outcome::Ignored(why))) => log(json!({ "event": "ignored", "why": why })),
            Ok(None) => {}
            Err(e) => log(json!({ "event": "error", "frame": f.msg["type"], "error": e })),
        }
    }
}
