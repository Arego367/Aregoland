//! 3642m (card 0.133): webrtc-rs 0.12 (the CLI's WebRTC library, set up as
//! the CLI does) against another engine on the same host, the SDP swapped
//! through files in a directory — the device job `devices/dtls-probe.sh` runs
//! it against the Linux app's own GStreamer webrtcbin (`devices/dtls/gst_side.py`).
//! Built static for the Linux VM:
//!   RUSTFLAGS="-C target-feature=+crt-static" cargo build --release --example dtls_probe --target x86_64-unknown-linux-gnu Prints the ICE, DTLS and peer states with times, and one line
//! `RESULT <state>`; RUST_LOG=webrtc_dtls=trace shows every DTLS record.
//!
//!   dtls-probe answer <dir> [active|passive|keep]   reads <dir>/offer.sdp, writes <dir>/answer.sdp
//!   dtls-probe offer  <dir> [active|keep]           writes <dir>/offer.sdp, reads <dir>/answer.sdp

use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant};

use webrtc::api::setting_engine::SettingEngine;
use webrtc::api::APIBuilder;
use webrtc::data_channel::data_channel_init::RTCDataChannelInit;
use webrtc::peer_connection::configuration::RTCConfiguration;
use webrtc::peer_connection::peer_connection_state::RTCPeerConnectionState;
use webrtc::peer_connection::sdp::session_description::RTCSessionDescription;

async fn wait_file(p: &PathBuf, secs: u64) -> String {
    let until = Instant::now() + Duration::from_secs(secs);
    loop {
        if let Ok(s) = std::fs::read_to_string(p) {
            if s.contains("\n") && s.trim_end().ends_with(|c: char| c != ' ') && s.contains("a=fingerprint") {
                return s;
            }
        }
        if Instant::now() > until {
            eprintln!("RESULT no-sdp {}", p.display());
            std::process::exit(2);
        }
        tokio::time::sleep(Duration::from_millis(200)).await;
    }
}

fn setup(sdp: &str, want: &str) -> String {
    if want == "keep" {
        return sdp.to_string();
    }
    let mut out = String::new();
    for line in sdp.split("\r\n") {
        if line.starts_with("a=setup:") {
            out.push_str(&format!("a=setup:{want}"));
        } else {
            out.push_str(line);
        }
        out.push_str("\r\n");
    }
    out.truncate(out.len() - 2);
    out
}

#[tokio::main]
async fn main() {
    env_logger::Builder::from_env(env_logger::Env::default().default_filter_or("info")).format_timestamp_millis().init();
    let args: Vec<String> = std::env::args().collect();
    let mode = args.get(1).cloned().unwrap_or_default();
    let dir = PathBuf::from(args.get(2).cloned().unwrap_or_else(|| ".".into()));
    let want = args.get(3).cloned().unwrap_or_else(|| if mode == "offer" { "active".into() } else { "keep".into() });
    let t0 = Instant::now();
    // As the CLI: a default APIBuilder. PROBE_LOOPBACK=1 only adds loopback
    // candidates (for a run on a host whose own address does not loop back).
    let mut se = SettingEngine::default();
    if std::env::var("PROBE_LOOPBACK").is_ok() {
        se.set_include_loopback_candidate(true);
    }
    // PROBE_DTLS_SERVER=1: webrtc-rs answers as DTLS server (passive) — its own
    // switch; editing a=setup in the SDP does not change its role.
    if std::env::var("PROBE_DTLS_SERVER").is_ok() {
        se.set_answering_dtls_role(webrtc::dtls_transport::dtls_role::DTLSRole::Server).expect("role");
    }
    let api = APIBuilder::new().with_setting_engine(se).build();
    let pc = Arc::new(api.new_peer_connection(RTCConfiguration::default()).await.expect("pc"));
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<String>();
    {
        let txs = tx.clone();
        pc.on_peer_connection_state_change(Box::new(move |s: RTCPeerConnectionState| {
            println!("[{:>6} ms] peer {s}", t0.elapsed().as_millis());
            let _ = txs.send(format!("{s}"));
            Box::pin(async {})
        }));
        pc.on_ice_connection_state_change(Box::new(move |s| {
            println!("[{:>6} ms] ice {s}", t0.elapsed().as_millis());
            Box::pin(async {})
        }));
        let tx2 = tx.clone();
        pc.on_data_channel(Box::new(move |dc| {
            let tx2 = tx2.clone();
            println!("[{:>6} ms] datachannel {} offered by the peer", t0.elapsed().as_millis(), dc.label());
            dc.on_open(Box::new(move || { let _ = tx2.send("channel-open".into()); Box::pin(async {}) }));
            Box::pin(async {})
        }));
    }
    let mut gathered;
    if mode == "offer" {
        let dc = pc.create_data_channel("chat", Some(RTCDataChannelInit { ordered: Some(true), ..Default::default() })).await.expect("dc");
        let txo = tx.clone();
        dc.on_open(Box::new(move || { let _ = txo.send("channel-open".into()); Box::pin(async {}) }));
        let offer = pc.create_offer(None).await.expect("offer");
        gathered = pc.gathering_complete_promise().await;
        pc.set_local_description(offer).await.expect("local");
        let _ = gathered.recv().await;
        let sdp = setup(&pc.local_description().await.unwrap().sdp, &want);
        std::fs::write(dir.join("offer.sdp"), &sdp).unwrap();
        println!("[{:>6} ms] offer written (setup {want})\n{sdp}", t0.elapsed().as_millis());
        let ans = wait_file(&dir.join("answer.sdp"), 60).await;
        println!("[{:>6} ms] answer read\n{ans}", t0.elapsed().as_millis());
        pc.set_remote_description(RTCSessionDescription::answer(ans).unwrap()).await.expect("remote");
    } else {
        let off = wait_file(&dir.join("offer.sdp"), 60).await;
        println!("[{:>6} ms] offer read\n{off}", t0.elapsed().as_millis());
        pc.set_remote_description(RTCSessionDescription::offer(off).unwrap()).await.expect("remote");
        let answer = pc.create_answer(None).await.expect("answer");
        gathered = pc.gathering_complete_promise().await;
        pc.set_local_description(answer).await.expect("local");
        let _ = gathered.recv().await;
        let sdp = setup(&pc.local_description().await.unwrap().sdp, &want);
        std::fs::write(dir.join("answer.sdp.tmp"), &sdp).unwrap();
        std::fs::rename(dir.join("answer.sdp.tmp"), dir.join("answer.sdp")).unwrap();
        println!("[{:>6} ms] answer written (setup {want})\n{sdp}", t0.elapsed().as_millis());
    }
    let until = tokio::time::sleep(Duration::from_secs(30));
    tokio::pin!(until);
    let mut last = String::from("new");
    loop {
        tokio::select! {
            _ = &mut until => break,
            m = rx.recv() => match m {
                Some(m) if m == "channel-open" => { println!("RESULT channel-open after {} ms", t0.elapsed().as_millis()); let _ = pc.close().await; return; }
                Some(m) => { last = m.clone(); if m == "failed" { break; } }
                None => break,
            }
        }
    }
    println!("RESULT {last} (no channel) after {} ms", t0.elapsed().as_millis());
    let _ = pc.close().await;
}
