//! 5995p: find a new Nest in the home network, so nobody types its code.
//!
//! The Nest announces itself by mDNS (`daemon/nest/nest-mdns.js`, card 10
//! 10.91): service `_aregoland-nest._tcp.local`, TXT keys `v`, `name`, `host`,
//! `state` (`new` | `linked`), `port` and — only while new — `code`. Here one
//! one-shot question (RFC 6762 §6.7, "legacy unicast": sent from a free port,
//! so the Nest answers straight back to it) goes to 224.0.0.251:5353, and
//! for about two seconds every answer is read. Nothing is kept and nothing goes
//! to our servers; the question never leaves the home network (multicast TTL
//! 1, and a Nest answers private addresses only).
//!
//! Android and Windows (the designer's order 5995n); on macOS and iOS the
//! system asks for "local network" first, so there the search is not offered
//! and the page shows the way by code.

use std::collections::HashMap;
use std::net::{Ipv4Addr, SocketAddrV4, UdpSocket};
use std::time::{Duration, Instant};

const SERVICE: &str = "_aregoland-nest._tcp.local";
const MDNS: SocketAddrV4 = SocketAddrV4::new(Ipv4Addr::new(224, 0, 0, 251), 5353);
const T_A: u16 = 1;
const T_PTR: u16 = 12;
const T_TXT: u16 = 16;
const T_SRV: u16 = 33;
/// How long answers are read; a Nest answers within a few milliseconds.
const LISTEN: Duration = Duration::from_millis(2200);
/// The question goes out three times (a lost packet on Wi-Fi is common).
const SENDS: [u64; 3] = [0, 600, 1300];

#[derive(serde::Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct HomeNest {
    /// The service instance, e.g. `al-nest._aregoland-nest._tcp.local`.
    pub instance: String,
    /// The Nest's name as it gave it (TXT `name`).
    pub name: String,
    /// The machine's own name as the Nest wrote it (TXT `host`), e.g.
    /// `nest-test` — the name it is reached under stands in `instance` (6775j).
    pub host: String,
    /// `new` or `linked`.
    pub state: String,
    /// The 12 characters while new; empty when linked.
    pub code: String,
    /// The address it answered from.
    pub address: String,
    /// Its page's port (TXT `port`).
    pub port: u16,
}

fn put_name(out: &mut Vec<u8>, name: &str) {
    for label in name.split('.').filter(|l| !l.is_empty()) {
        out.push(label.len() as u8);
        out.extend_from_slice(label.as_bytes());
    }
    out.push(0);
}

/// The question: id 0x5995, one PTR question for the service.
pub fn question() -> Vec<u8> {
    let mut out = vec![0x59, 0x95, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0];
    put_name(&mut out, SERVICE);
    out.extend_from_slice(&T_PTR.to_be_bytes());
    out.extend_from_slice(&1u16.to_be_bytes());
    out
}

fn u16_at(b: &[u8], i: usize) -> Option<u16> {
    Some(u16::from_be_bytes([*b.get(i)?, *b.get(i + 1)?]))
}

/// A name at `at`, following compression pointers; returns it and the offset
/// after it in the record.
fn read_name(b: &[u8], mut at: usize) -> Option<(String, usize)> {
    let mut labels: Vec<String> = Vec::new();
    let mut end: Option<usize> = None;
    let mut jumps = 0;
    loop {
        let len = *b.get(at)? as usize;
        if len == 0 {
            return Some((labels.join("."), end.unwrap_or(at + 1)));
        }
        if len & 0xc0 == 0xc0 {
            let ptr = ((len & 0x3f) << 8) | *b.get(at + 1)? as usize;
            if end.is_none() {
                end = Some(at + 2);
            }
            jumps += 1;
            if jumps > 20 {
                return None;
            }
            at = ptr;
            continue;
        }
        let label = b.get(at + 1..at + 1 + len)?;
        labels.push(String::from_utf8_lossy(label).into_owned());
        at += 1 + len;
    }
}

struct Record {
    name: String,
    rtype: u16,
    data_at: usize,
    data: Vec<u8>,
}

fn records(b: &[u8]) -> Option<Vec<Record>> {
    let qd = u16_at(b, 4)? as usize;
    let total = u16_at(b, 6)? as usize + u16_at(b, 8)? as usize + u16_at(b, 10)? as usize;
    let mut at = 12;
    for _ in 0..qd {
        at = read_name(b, at)?.1 + 4;
    }
    let mut out = Vec::new();
    for _ in 0..total {
        let (name, next) = read_name(b, at)?;
        let rtype = u16_at(b, next)?;
        let len = u16_at(b, next + 8)? as usize;
        let data_at = next + 10;
        let data = b.get(data_at..data_at + len)?.to_vec();
        out.push(Record { name: name.to_ascii_lowercase(), rtype, data_at, data });
        at = data_at + len;
    }
    Some(out)
}

fn txt_map(data: &[u8]) -> HashMap<String, String> {
    let mut map = HashMap::new();
    let mut i = 0;
    while i < data.len() {
        let len = data[i] as usize;
        let item = data.get(i + 1..i + 1 + len).unwrap_or(&[]);
        let text = String::from_utf8_lossy(item);
        if let Some((k, v)) = text.split_once('=') {
            map.insert(k.to_ascii_lowercase(), v.to_string());
        }
        i += 1 + len;
    }
    map
}

/// The Nests one answer names (an answer may also carry other services: only
/// instances under our service with a TXT count).
pub fn nests_in(b: &[u8], from: Ipv4Addr) -> Vec<HomeNest> {
    let Some(recs) = records(b) else { return Vec::new() };
    let suffix = format!(".{}", SERVICE);
    let mut instances: Vec<String> = Vec::new();
    for r in &recs {
        if r.rtype == T_PTR && r.name == SERVICE {
            if let Some((target, _)) = read_name(b, r.data_at) {
                let target = target.to_ascii_lowercase();
                if !instances.contains(&target) {
                    instances.push(target);
                }
            }
        }
    }
    for r in &recs {
        if (r.rtype == T_TXT || r.rtype == T_SRV) && r.name.ends_with(&suffix) && !instances.contains(&r.name) {
            instances.push(r.name.clone());
        }
    }
    let mut out = Vec::new();
    for inst in instances {
        let Some(txt) = recs.iter().find(|r| r.rtype == T_TXT && r.name == inst) else { continue };
        let map = txt_map(&txt.data);
        let host = map.get("host").cloned().unwrap_or_default();
        let address = recs
            .iter()
            .find(|r| r.rtype == T_A && r.data.len() == 4 && (host.is_empty() || r.name == host.to_ascii_lowercase()))
            .map(|r| Ipv4Addr::new(r.data[0], r.data[1], r.data[2], r.data[3]))
            .unwrap_or(from);
        let state = map.get("state").cloned().unwrap_or_default();
        let code: String = map
            .get("code")
            .map(|c| c.chars().filter(|ch| ch.is_ascii_alphanumeric()).collect())
            .unwrap_or_default();
        out.push(HomeNest {
            instance: inst,
            name: map.get("name").cloned().unwrap_or_default(),
            host,
            code: if state == "new" { code } else { String::new() },
            state,
            address: address.to_string(),
            port: map.get("port").and_then(|p| p.parse().ok()).unwrap_or(80),
        });
    }
    out
}

fn search_blocking() -> Result<Vec<HomeNest>, String> {
    let sock = UdpSocket::bind("0.0.0.0:0").map_err(|e| format!("bind: {e}"))?;
    let _ = sock.set_multicast_ttl_v4(1);
    sock.set_read_timeout(Some(Duration::from_millis(100))).map_err(|e| format!("timeout: {e}"))?;
    let q = question();
    let start = Instant::now();
    let mut sent = 0;
    let mut found: Vec<HomeNest> = Vec::new();
    let mut buf = [0u8; 9000];
    let mut send_error: Option<String> = None;
    while start.elapsed() < LISTEN {
        if sent < SENDS.len() && start.elapsed() >= Duration::from_millis(SENDS[sent]) {
            if let Err(e) = sock.send_to(&q, MDNS) {
                send_error = Some(format!("send: {e}"));
            }
            sent += 1;
        }
        match sock.recv_from(&mut buf) {
            Ok((n, std::net::SocketAddr::V4(from))) => {
                for nest in nests_in(&buf[..n], *from.ip()) {
                    if let Some(had) = found.iter_mut().find(|f| f.instance == nest.instance) {
                        *had = nest;
                    } else {
                        found.push(nest);
                    }
                }
            }
            Ok(_) => {}
            Err(_) => {}
        }
    }
    // No network at all (every send failed) is an error the page shows as
    // "nothing found"; a quiet network is an empty list.
    if found.is_empty() {
        if let Some(e) = send_error {
            return Err(e);
        }
    }
    Ok(found)
}

/// 5995p: the Nests in the home network (new and linked; the page lists the
/// new ones). `unsupported` where the search is not offered.
#[tauri::command]
pub async fn nest_home_search() -> Result<Vec<HomeNest>, String> {
    if cfg!(any(target_os = "macos", target_os = "ios")) {
        return Err("unsupported".into());
    }
    tauri::async_runtime::spawn_blocking(search_blocking)
        .await
        .map_err(|e| format!("join: {e}"))?
}

