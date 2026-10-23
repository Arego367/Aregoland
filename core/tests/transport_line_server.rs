//! The signaling line (3642l, `transport::line::SignalLine`) against the REAL
//! server: `signaling-server/server.js` started on localhost with a scratch
//! database (`DB_PATH`, `PORT`, `NODE_ENV=test`, `S3_BUCKET=` — the way the
//! server's own smokes start it, e.g. `pair-knock.smoke.mjs`), driven by a
//! tiny blocking std WebSocket client in this file. The machine stays
//! sans-IO; this file is its driver, honouring the driver contract of the
//! module doc (every `Opened` is followed by exactly one `Closed`, also after
//! our own `Close`).
//!
//! What it walks, in order (one server for all, the steps build on each other):
//!   S1 login line of A: `auth_challenge_request` → nonce → proven `auth` →
//!      `auth_ok` with `proven:true`; then the plain `join inbox:<A>` → `joined`.
//!   S2 mux line of B: the proven pair-room join `<A>:<B>` → `joined`.
//!   S3 B's signed `/push/wakeup` knocks on A's login line: `pair_knock`
//!      arrives ATTESTED under the login line's frame key (`srv`, 1859).
//!   S4 mux line of A joins the same pair room: A `joined` with 2 peers, B
//!      hears `peer_joined`; a room frame A → B arrives demultiplexed by room.
//!   S5 keepalive: an urgent probe (`wake`) gets its `pong`, the line stays.
//!   S6 the line drops under A's mux (socket cut): `LineDown`, backoff,
//!      reconnect, a NEW nonce, the room is joined again (`LineOpen`, `joined`).
//!   S7 B leaves: A hears `peer_left`.
//!   S8 refusal: a stranger C joins `<A>:<B>` → `join_rejected` `not_a_member`.
//!   S9 a login whose identity will not sign goes out without a proof and the
//!      server answers `proven:false` (P14) — the machine reports it so.
//!
//! The server lives in the real repo folder (`AREGOLAND_REPO`, default
//! `/srv/cc/Aregoland-work/3642`). When it or `node` is not there, the test
//! says so and passes without running (a build host without the server).

mod line_kit;

use std::io::{BufRead, BufReader, Read, Write};
use std::net::{Shutdown, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::Ordering;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use aregoland_core::formats::account;
use aregoland_core::transport::line::*;
use aregoland_core::transport::{LineCommand, LineEvent, LineMachine, Millis};
use line_kit::{me, secret, Me};

fn now_ms() -> Millis {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_millis() as Millis
}

// ── the server ──────────────────────────────────────────────────────────────

struct Server {
    child: Child,
    port: u16,
    db: PathBuf,
    log: PathBuf,
}

impl Drop for Server {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
        if !std::thread::panicking() {
            let _ = std::fs::remove_file(&self.log);
        }
        for ext in ["", "-wal", "-shm"] {
            let _ = std::fs::remove_file(format!("{}{ext}", self.db.display()));
        }
    }
}

fn free_port() -> u16 {
    TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port()
}

fn start_server() -> Option<Server> {
    let repo = std::env::var("AREGOLAND_REPO").unwrap_or_else(|_| "/srv/cc/Aregoland-work/3642".into());
    let script = Path::new(&repo).join("signaling-server/server.js");
    if !script.exists() || Command::new("node").arg("--version").output().is_err() {
        eprintln!("SKIP: no signaling-server/server.js under {repo} or no node");
        return None;
    }
    // Scratch in cargo's own temp folder for integration tests (inside the
    // target dir, never in the repo).
    let scratch = Path::new(env!("CARGO_TARGET_TMPDIR")).join("line-server");
    std::fs::create_dir_all(&scratch).unwrap();
    let port = free_port();
    let db = scratch.join(format!("line-server-{port}.db"));
    let log = scratch.join(format!("line-server-{port}.log"));
    for ext in ["", "-wal", "-shm"] {
        let _ = std::fs::remove_file(format!("{}{ext}", db.display()));
    }
    let out = std::fs::File::create(&log).unwrap();
    let child = Command::new("node")
        .arg(&script)
        .current_dir(script.parent().unwrap())
        .env("DB_PATH", &db)
        .env("PORT", port.to_string())
        .env("NODE_ENV", "test")
        .env("S3_BUCKET", "")
        .stdin(Stdio::null())
        .stdout(out.try_clone().unwrap())
        .stderr(out)
        .spawn()
        .ok()?;
    let mut server = Server { child, port, db, log };
    let deadline = Instant::now() + Duration::from_secs(30);
    loop {
        if let Ok(Some(st)) = server.child.try_wait() {
            panic!("server ended at start ({st}); log {}:\n{}", server.log.display(), std::fs::read_to_string(&server.log).unwrap_or_default());
        }
        if http(port, "GET", "/api/health", "").is_some_and(|(s, _)| s == 200) {
            return Some(server);
        }
        assert!(Instant::now() < deadline, "server not ready in 30 s; log {}", server.log.display());
        std::thread::sleep(Duration::from_millis(100));
    }
}

/// One HTTP/1.1 request, `Connection: close`; (status, body).
fn http(port: u16, method: &str, path: &str, body: &str) -> Option<(u16, String)> {
    let mut s = TcpStream::connect(("127.0.0.1", port)).ok()?;
    s.set_read_timeout(Some(Duration::from_secs(10))).ok()?;
    write!(
        s,
        "{method} {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    )
    .ok()?;
    let mut raw = Vec::new();
    s.read_to_end(&mut raw).ok()?;
    let text = String::from_utf8_lossy(&raw).to_string();
    let status = text.split_whitespace().nth(1)?.parse().ok()?;
    let body = text.split_once("\r\n\r\n").map(|(_, b)| b.to_string()).unwrap_or_default();
    Some((status, body))
}

// ── a tiny WebSocket client (RFC 6455, text frames, client-masked) ──────────

struct Ws {
    s: TcpStream,
    buf: Vec<u8>,
}

enum Read_ {
    Text(String),
    Nothing,
    Closed,
}

impl Ws {
    fn connect(port: u16) -> Option<Ws> {
        let mut s = TcpStream::connect(("127.0.0.1", port)).ok()?;
        s.set_read_timeout(Some(Duration::from_secs(5))).ok()?;
        let key = { use base64::Engine; base64::engine::general_purpose::STANDARD.encode(aregoland_core::crypto::random::<16>().ok()?) };
        write!(
            s,
            "GET /ws-signal HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n"
        )
        .ok()?;
        let mut r = BufReader::new(s.try_clone().ok()?);
        let mut status = String::new();
        r.read_line(&mut status).ok()?;
        if !status.contains(" 101 ") {
            return None;
        }
        loop {
            let mut l = String::new();
            r.read_line(&mut l).ok()?;
            if l == "\r\n" || l.is_empty() {
                break;
            }
        }
        // Whatever the reader already pulled past the header belongs to the frames.
        let buf = r.buffer().to_vec();
        Some(Ws { s, buf })
    }

    fn send_frame(&mut self, opcode: u8, payload: &[u8]) -> bool {
        let mask = [0x37u8, 0xfa, 0x21, 0x3d];
        let mut f = vec![0x80 | opcode];
        let n = payload.len();
        if n < 126 {
            f.push(0x80 | n as u8);
        } else if n < 65_536 {
            f.push(0x80 | 126);
            f.extend_from_slice(&(n as u16).to_be_bytes());
        } else {
            f.push(0x80 | 127);
            f.extend_from_slice(&(n as u64).to_be_bytes());
        }
        f.extend_from_slice(&mask);
        f.extend(payload.iter().enumerate().map(|(i, b)| b ^ mask[i % 4]));
        self.s.write_all(&f).is_ok()
    }

    fn send_text(&mut self, t: &str) -> bool {
        self.send_frame(0x1, t.as_bytes())
    }

    /// One whole frame out of `buf`, if there is one.
    fn parse(&mut self) -> Option<(u8, Vec<u8>)> {
        let b = &self.buf;
        if b.len() < 2 {
            return None;
        }
        let opcode = b[0] & 0x0f;
        let masked = b[1] & 0x80 != 0;
        let (len, mut at) = match b[1] & 0x7f {
            126 if b.len() >= 4 => (u16::from_be_bytes([b[2], b[3]]) as usize, 4),
            127 if b.len() >= 10 => (u64::from_be_bytes(b[2..10].try_into().unwrap()) as usize, 10),
            126 | 127 => return None,
            n => (n as usize, 2),
        };
        let mask = if masked {
            if b.len() < at + 4 {
                return None;
            }
            at += 4;
            Some([b[at - 4], b[at - 3], b[at - 2], b[at - 1]])
        } else {
            None
        };
        if b.len() < at + len {
            return None;
        }
        let mut payload = b[at..at + len].to_vec();
        if let Some(m) = mask {
            payload.iter_mut().enumerate().for_each(|(i, x)| *x ^= m[i % 4]);
        }
        self.buf.drain(..at + len);
        Some((opcode, payload))
    }

    /// Waits up to `wait` for one text frame (answers pings on the way).
    fn read(&mut self, wait: Duration) -> Read_ {
        let deadline = Instant::now() + wait;
        loop {
            while let Some((op, payload)) = self.parse() {
                match op {
                    0x1 => return Read_::Text(String::from_utf8_lossy(&payload).to_string()),
                    0x8 => return Read_::Closed,
                    0x9 => {
                        self.send_frame(0xA, &payload);
                    }
                    _ => {}
                }
            }
            let left = deadline.saturating_duration_since(Instant::now());
            if left.is_zero() {
                return Read_::Nothing;
            }
            self.s.set_read_timeout(Some(left.max(Duration::from_millis(1)))).ok();
            let mut chunk = [0u8; 16_384];
            match self.s.read(&mut chunk) {
                Ok(0) => return Read_::Closed,
                Ok(n) => self.buf.extend_from_slice(&chunk[..n]),
                Err(e) if matches!(e.kind(), std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut) => return Read_::Nothing,
                Err(_) => return Read_::Closed,
            }
        }
    }

    fn close(mut self) {
        self.send_frame(0x8, &1000u16.to_be_bytes());
        let _ = self.s.shutdown(Shutdown::Both);
    }
}

// ── the driver: carries out the machine's commands on the socket ────────────

struct Driven {
    line: SignalLine,
    port: u16,
    ws: Option<Ws>,
    notes: Vec<LineNote>,
    sent: Vec<String>,
    opens: usize,
}

impl Driven {
    fn new(line: SignalLine, port: u16) -> Driven {
        Driven { line, port, ws: None, notes: Vec::new(), sent: Vec::new(), opens: 0 }
    }

    fn apply(&mut self, cmds: Vec<LineCommand>) {
        let mut queue: std::collections::VecDeque<LineCommand> = cmds.into();
        while let Some(c) = queue.pop_front() {
            let more = match c {
                LineCommand::Open => {
                    // An Open replaces a line without a Closed for the old one.
                    if let Some(old) = self.ws.take() {
                        old.close();
                    }
                    self.opens += 1;
                    match Ws::connect(self.port) {
                        Some(ws) => {
                            self.ws = Some(ws);
                            self.line.handle(now_ms(), LineEvent::Opened)
                        }
                        None => self.line.handle(now_ms(), LineEvent::Closed),
                    }
                }
                LineCommand::Send(t) => {
                    self.sent.push(t.clone());
                    let ok = self.ws.as_mut().is_some_and(|w| w.send_text(&t));
                    if ok {
                        vec![]
                    } else {
                        self.drop_socket()
                    }
                }
                LineCommand::Close => match self.ws.take() {
                    Some(ws) => {
                        ws.close();
                        self.line.handle(now_ms(), LineEvent::Closed)
                    }
                    None => vec![],
                },
            };
            queue.extend(more);
        }
        self.notes.extend(self.line.take_notes());
    }

    /// The socket is gone under the line (as the network would do it).
    fn drop_socket(&mut self) -> Vec<LineCommand> {
        match self.ws.take() {
            Some(ws) => {
                let _ = ws.s.shutdown(Shutdown::Both);
                self.line.handle(now_ms(), LineEvent::Closed)
            }
            None => vec![],
        }
    }

    fn cut(&mut self) {
        let c = self.drop_socket();
        self.apply(c);
    }

    /// Reads and ticks for up to `wait`, until `done` holds for a new note.
    fn pump_until(&mut self, wait: Duration, mut done: impl FnMut(&LineNote) -> bool) -> Option<LineNote> {
        let deadline = Instant::now() + wait;
        let mut seen = self.notes.len();
        loop {
            if let Some(n) = self.notes[seen..].iter().find(|n| done(n)) {
                return Some(n.clone());
            }
            seen = self.notes.len();
            if Instant::now() >= deadline {
                return None;
            }
            let r = match self.ws.as_mut() {
                Some(w) => w.read(Duration::from_millis(25)),
                None => {
                    std::thread::sleep(Duration::from_millis(25));
                    Read_::Nothing
                }
            };
            let cmds = match r {
                Read_::Text(t) => self.line.handle(now_ms(), LineEvent::Text(t)),
                Read_::Closed => self.drop_socket(),
                Read_::Nothing => vec![],
            };
            self.apply(cmds);
            let t = self.line.tick(now_ms());
            self.apply(t);
        }
    }

    /// Lets the line run for `wait` (answers, ticks) without waiting on anything.
    fn pump(&mut self, wait: Duration) {
        self.pump_until(wait, |_| false);
    }
}

const WAIT: Duration = Duration::from_secs(5);

fn device_id(m: &Me) -> String {
    m.device_id.clone()
}

fn pair_room(a: &str, b: &str) -> String {
    let mut v = [a, b];
    v.sort();
    v.join(":")
}

/// As `sendWakeup` signs it (v2): `aregoland/push-wakeup/v2|<from>|<to>|<ts>|<kind>|<test>|0`.
fn wakeup(port: u16, seed: u8, from: &str, to: &str) -> Option<(u16, String)> {
    let mut id = SoftwareIdentity::new(secret(seed));
    let ts = iso_now();
    let sig = id.sign(&format!("aregoland/push-wakeup/v2|{from}|{to}|{ts}|message|0|0")).unwrap();
    let body = format!(
        "{{\"device_id\":\"{from}\",\"target_device_id\":\"{to}\",\"signature\":\"{sig}\",\"timestamp\":\"{ts}\",\"kind\":\"message\",\"sig_v\":2,\"public_key_jwk\":{}}}",
        id.public_jwk_text()
    );
    http(port, "POST", "/push/wakeup", &body)
}

/// `new Date().toISOString()` of now (UTC, milliseconds, `Z`).
fn iso_now() -> String {
    let ms = now_ms();
    let (secs, milli) = (ms.div_euclid(1000), ms.rem_euclid(1000));
    let days = secs.div_euclid(86_400);
    let sod = secs.rem_euclid(86_400);
    // Civil from days (H. Hinnant).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + if m <= 2 { 1 } else { 0 };
    format!("{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}.{milli:03}Z", sod / 3600, sod % 3600 / 60, sod % 60)
}

#[test]
fn the_line_signs_in_joins_and_routes_against_the_local_server() {
    let Some(server) = start_server() else { return };
    let port = server.port;

    let a = me(41);
    let b = me(42);
    let stranger = me(43);
    let (ida, idb) = (device_id(&a), device_id(&b));
    let room = pair_room(&ida, &idb);

    // ── S1: A's login line, proven, then its inbox ──────────────────────────
    let mut la = Driven::new(SignalLine::new(Mode::Login(LoginFields::default()), a.prover.clone()), port);
    let c0 = la.line.start(now_ms());
    la.apply(c0);
    let ok = la.pump_until(WAIT, |n| matches!(n, LineNote::AuthOk { .. } | LineNote::AuthError { .. }));
    match &ok {
        Some(LineNote::AuthOk { proven, sent_proof, text }) => {
            assert!(*sent_proof, "the auth carried the line-bound proof");
            assert!(*proven, "S1: the server took the proof (auth_ok.proven): {text}");
        }
        other => panic!("S1: no auth_ok: {other:?}; sent {:?}", la.sent),
    }
    assert_eq!(la.sent[0], r#"{"type":"auth_challenge_request"}"#);
    assert!(la.sent[1].starts_with(r#"{"type":"auth","deviceId":""#));
    let fk = la.line.frame_key().expect("a login line has a frame key").to_string();
    assert!(la.sent[1].contains(&format!(r#""frame_key":"{fk}""#)));
    let inbox = format!("inbox:{ida}");
    let c1 = la.line.join_room(now_ms(), &inbox);
    la.apply(c1);
    let j = la.pump_until(WAIT, |n| matches!(n, LineNote::Joined { .. } | LineNote::Rejected { .. }));
    assert!(matches!(&j, Some(LineNote::Joined { room, .. }) if *room == inbox), "S1: inbox joined: {j:?}");
    assert!(la.line.is_room_joined(&inbox));

    // ── S2: B's mux line joins the pair room with the proven join ───────────
    let mut mb = Driven::new(SignalLine::new(Mode::Mux, b.prover.clone()), port);
    let c2 = mb.line.join_room(now_ms(), &room);
    mb.apply(c2);
    let j = mb.pump_until(WAIT, |n| matches!(n, LineNote::Joined { .. } | LineNote::Rejected { .. }));
    assert!(matches!(&j, Some(LineNote::Joined { room: r, .. }) if *r == room), "S2: pair room joined: {j:?}; sent {:?}", mb.sent);
    assert!(mb.line.is_room_joined(&room));
    assert!(mb.sent.iter().any(|s| s.contains(r#""type":"join""#) && s.contains(r#""binding":"#)), "the mux join carried its proof");

    // ── S3: B knocks; A's login line hears it in the server's attested voice ─
    let r = wakeup(port, 42, &idb, &ida).expect("wakeup answered");
    assert_eq!(r.0, 200, "S3: /push/wakeup: {r:?}");
    let k = la.pump_until(WAIT, |n| match n {
        LineNote::Frame { text, .. } | LineNote::Signal { text, .. } => text.contains("pair_knock"),
        _ => false,
    });
    match &k {
        // A frame without `room` is the login line's own, as
        // use-inbox-listener reads it, even while only the inbox is joined.
        Some(LineNote::Frame { text, attested }) => {
            assert!(*attested, "S3: pair_knock is attested under the line's frame key: {text}");
            assert!(account::is_server_frame(text, &fk));
            assert!(text.contains(&idb), "the knock names the peer");
        }
        other => panic!("S3: no pair_knock: {other:?}"),
    }

    // ── S4: A's mux line joins too; presence and routing ────────────────────
    let mut ma = Driven::new(SignalLine::new(Mode::Mux, a.prover.clone()), port);
    let c4 = ma.line.join_room(now_ms(), &room);
    ma.apply(c4);
    let j = ma.pump_until(WAIT, |n| matches!(n, LineNote::Joined { .. } | LineNote::Rejected { .. }));
    match &j {
        Some(LineNote::Joined { room: r, peers, .. }) => {
            assert_eq!(r, &room);
            assert_eq!(*peers, Some(2.0), "S4: both sides in the room");
        }
        other => panic!("S4: A not joined: {other:?}"),
    }
    let pj = mb.pump_until(WAIT, |n| matches!(n, LineNote::PeerJoined { .. }));
    assert!(matches!(&pj, Some(LineNote::PeerJoined { room: r, .. }) if *r == room), "S4: B hears A: {pj:?}");
    let c = ma.line.send_to_room(now_ms(), &room, r#"{"type":"offer","sdp":"v=0 s4"}"#).expect("A may send into the joined room");
    ma.apply(c);
    let sig = mb.pump_until(WAIT, |n| matches!(n, LineNote::Signal { .. }));
    match &sig {
        Some(LineNote::Signal { room: r, text, attested }) => {
            assert_eq!(r, &room);
            assert!(text.contains("v=0 s4"), "S4: the frame arrived: {text}");
            assert!(!attested, "a peer's frame is never the server's word");
        }
        other => panic!("S4: no room frame at B: {other:?}"),
    }
    assert_eq!(mb.line.send_to_room(now_ms(), "aaaaaaaaaaaaaaaaaaaaaaaa:dddddddddddddddddddddddd", "{}"), Err(SendRefused::NotJoined));

    // ── S5: keepalive — an urgent probe is answered, the line stays ─────────
    let opens = ma.opens;
    let c = ma.line.wake(now_ms(), Some(3_000));
    assert!(ma_sent_ping(&c), "S5: the wake probes: {c:?}");
    ma.apply(c);
    ma.pump(Duration::from_millis(3_500));
    assert_eq!(ma.opens, opens, "S5: the pong came, no new line");
    assert!(ma.line.is_line_open() && ma.line.is_room_joined(&room));

    // ── S6: the socket dies under A's mux: backoff, new line, new nonce, rejoin
    let joins_before = ma.sent.iter().filter(|s| s.contains(r#""type":"join""#)).count();
    ma.notes.clear();
    ma.cut();
    assert!(ma.notes.contains(&LineNote::LineDown), "S6: the drop is reported: {:?}", ma.notes);
    assert!(!ma.line.is_room_joined(&room));
    let j = ma.pump_until(Duration::from_secs(8), |n| matches!(n, LineNote::Joined { .. } | LineNote::Rejected { .. }));
    assert!(matches!(&j, Some(LineNote::Joined { room: r, .. }) if *r == room), "S6: rejoined after the reconnect: {j:?}");
    assert!(ma.notes.contains(&LineNote::LineOpen));
    assert_eq!(ma.opens, opens + 1, "S6: one new line");
    let joins_after = ma.sent.iter().filter(|s| s.contains(r#""type":"join""#)).count();
    assert_eq!(joins_after, joins_before + 1);
    let challenges = ma.sent.iter().filter(|s| s.contains("auth_challenge_request")).count();
    assert_eq!(challenges, 2, "S6: the new line asked its own nonce");

    // ── S7: B leaves, A hears it ────────────────────────────────────────────
    // B's old seat may linger after A's line was cut; let presence settle.
    mb.pump(Duration::from_millis(300));
    ma.pump(Duration::from_millis(300));
    let c = mb.line.leave_room(now_ms(), &room);
    assert!(c.contains(&LineCommand::Send(format!(r#"{{"type":"leave","roomId":"{room}"}}"#))));
    assert!(c.contains(&LineCommand::Close), "a mux with no room left closes its line");
    mb.apply(c);
    let pl = ma.pump_until(WAIT, |n| matches!(n, LineNote::PeerLeft { .. }));
    assert!(matches!(&pl, Some(LineNote::PeerLeft { room: r, .. }) if *r == room), "S7: A hears B leave: {pl:?}");

    // ── S8: a stranger is turned away from the pair room ────────────────────
    let mut mc = Driven::new(SignalLine::new(Mode::Mux, stranger.prover.clone()), port);
    let c8 = mc.line.join_room(now_ms(), &room);
    mc.apply(c8);
    let rj = mc.pump_until(WAIT, |n| matches!(n, LineNote::Joined { .. } | LineNote::Rejected { .. }));
    match &rj {
        Some(LineNote::Rejected { room: r, reason }) => {
            assert_eq!(r, &room);
            assert_eq!(reason, "not_a_member", "S8");
        }
        other => panic!("S8: the stranger was not refused: {other:?}"),
    }
    assert_eq!(mc.line.join_rejection(&room), Some("not_a_member"));
    assert!(!mc.line.is_room_joined(&room));

    // ── S9: a login that cannot sign is taken as a claim only ───────────────
    let d = me(44);
    d.refuse.store(true, Ordering::SeqCst);
    let mut ld = Driven::new(SignalLine::new(Mode::Login(LoginFields::default()), d.prover.clone()), port);
    let c9 = ld.line.start(now_ms());
    ld.apply(c9);
    let ok = ld.pump_until(WAIT, |n| matches!(n, LineNote::AuthOk { .. } | LineNote::AuthError { .. }));
    match &ok {
        Some(LineNote::AuthOk { proven, sent_proof, .. }) => {
            assert!(!sent_proof, "S9: no signature, no proof in the auth");
            assert!(!proven, "S9: the server says proven:false");
        }
        other => panic!("S9: no auth_ok: {other:?}"),
    }

    for d in [&mut la, &mut ma, &mut mc, &mut ld] {
        let c = d.line.destroy(now_ms());
        d.apply(c);
    }
    drop(server);
}

fn ma_sent_ping(c: &[LineCommand]) -> bool {
    c.iter().any(|c| matches!(c, LineCommand::Send(t) if t == r#"{"type":"ping"}"#))
}
