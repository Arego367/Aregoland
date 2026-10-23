//! The native driver (`transport::net`, 3642l): the pin verifier on rcgen
//! chains, one HTTPS request and the signaling line against a local TLS
//! server, and (ignored) `/version` on dev and live.
#![cfg(not(target_arch = "wasm32"))]

use std::sync::Arc;
use std::time::Duration;

use aregoland_core::transport::net::{anchor_pin, core_roots, spki_pin, LineJob, Net, Pins, PinnedVerifier};
use aregoland_core::transport::{HttpRequest, LineCommand, LineEvent, LineMachine, Method, Millis, SPKI_PINS};
use futures_util::{SinkExt, StreamExt};
use rcgen::{BasicConstraints, CertificateParams, DnType, IsCa, Issuer, KeyPair, KeyUsagePurpose, PublicKeyData};
use rustls::client::danger::ServerCertVerifier;
use rustls::pki_types::{CertificateDer, PrivateKeyDer, PrivatePkcs8KeyDer, ServerName, UnixTime};
use rustls::{CertificateError, RootCertStore};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use tokio::sync::{mpsc, oneshot};
use tokio_tungstenite::tungstenite::Message;

// ── test PKI ────────────────────────────────────────────────────────────────

struct Ca {
    params: CertificateParams,
    key: KeyPair,
    der: CertificateDer<'static>,
}

impl Ca {
    fn issuer(&self) -> Issuer<'_, &KeyPair> {
        Issuer::from_params(&self.params, &self.key)
    }
    fn pin(&self) -> String {
        spki_pin(&self.key.subject_public_key_info())
    }
}

fn ca_params(name: &str) -> CertificateParams {
    let mut p = CertificateParams::new(Vec::<String>::new()).unwrap();
    p.is_ca = IsCa::Ca(BasicConstraints::Unconstrained);
    p.distinguished_name.push(DnType::CommonName, name);
    p.key_usages = vec![KeyUsagePurpose::KeyCertSign, KeyUsagePurpose::CrlSign];
    p
}

fn root(name: &str) -> Ca {
    let params = ca_params(name);
    let key = KeyPair::generate().unwrap();
    let der = params.self_signed(&key).unwrap().der().clone();
    Ca { params, key, der }
}

fn intermediate(name: &str, by: &Ca) -> Ca {
    let params = ca_params(name);
    let key = KeyPair::generate().unwrap();
    let der = params.signed_by(&key, &by.issuer()).unwrap().der().clone();
    Ca { params, key, der }
}

struct Leaf {
    key: KeyPair,
    der: CertificateDer<'static>,
}

fn leaf(host: &str, by: &Ca) -> Leaf {
    let mut p = CertificateParams::new(vec![host.to_string()]).unwrap();
    p.distinguished_name.push(DnType::CommonName, host);
    let key = KeyPair::generate().unwrap();
    let der = p.signed_by(&key, &by.issuer()).unwrap().der().clone();
    Leaf { key, der }
}

fn roots_of(cas: &[&Ca]) -> RootCertStore {
    let mut r = RootCertStore::empty();
    for ca in cas {
        r.add(ca.der.clone()).unwrap();
    }
    r
}

fn name(h: &str) -> ServerName<'static> {
    ServerName::try_from(h.to_string()).unwrap()
}

fn verify(roots: RootCertStore, pins: Pins, leaf: &Leaf, chain: &[CertificateDer<'static>], host: &str) -> Result<(), rustls::Error> {
    let v = PinnedVerifier::new(roots, pins).unwrap();
    v.verify_server_cert(&leaf.der, chain, &name(host), &[], UnixTime::now()).map(|_| ())
}

const PINNED: &str = "pinned.test";

fn not_pinned() -> rustls::Error {
    rustls::Error::InvalidCertificate(CertificateError::ApplicationVerificationFailure)
}

// ── 1. the pin verifier ─────────────────────────────────────────────────────

#[test]
fn a_chain_with_a_pinned_intermediate_is_accepted() {
    let r = root("Test Root");
    let i = intermediate("Test E7", &r);
    let l = leaf(PINNED, &i);
    let pins = Pins::new(&[PINNED], &[&i.pin()]).unwrap();
    verify(roots_of(&[&r]), pins, &l, &[i.der.clone()], PINNED).unwrap();
}

#[test]
fn the_root_and_the_leaf_count_as_chain_members() {
    let r = root("Test Root");
    let i = intermediate("Test E7", &r);
    let l = leaf(PINNED, &i);
    // The anchor is never sent by the server; its SPKI still counts.
    verify(roots_of(&[&r]), Pins::new(&[PINNED], &[&r.pin()]).unwrap(), &l, &[i.der.clone()], PINNED).unwrap();
    let leaf_pin = spki_pin(&l.key.subject_public_key_info());
    verify(roots_of(&[&r]), Pins::new(&[PINNED], &[&leaf_pin]).unwrap(), &l, &[i.der.clone()], PINNED).unwrap();
}

#[test]
fn a_valid_chain_without_a_pinned_certificate_is_refused() {
    let r = root("Test Root");
    let i = intermediate("Test E7", &r);
    let l = leaf(PINNED, &i);
    // Valid for the test root: with no pins it passes …
    verify(roots_of(&[&r]), Pins::none(), &l, &[i.der.clone()], PINNED).unwrap();
    // … with pins of someone else's CA it does not.
    let other = root("Other CA");
    let pins = Pins::new(&[PINNED], &[&other.pin(), SPKI_PINS[2]]).unwrap();
    assert_eq!(verify(roots_of(&[&r]), pins, &l, &[i.der.clone()], PINNED), Err(not_pinned()));
}

#[test]
fn a_host_not_pinned_gets_normal_verification_only() {
    let r = root("Test Root");
    let i = intermediate("Test E7", &r);
    let l = leaf("other.test", &i);
    let other = root("Other CA");
    let pins = Pins::new(&[PINNED], &[&other.pin()]).unwrap();
    verify(roots_of(&[&r]), pins.clone(), &l, &[i.der.clone()], "other.test").unwrap();
    // and a subdomain of a pinned host is not pinned (includeSubdomains="false")
    let l = leaf("sub.pinned.test", &i);
    verify(roots_of(&[&r]), pins, &l, &[i.der.clone()], "sub.pinned.test").unwrap();
}

#[test]
fn pinned_host_matching_ignores_case_and_a_trailing_dot() {
    let pins = Pins::new(&["App.Aregoland.EU"], &[]).unwrap();
    assert!(pins.pins_host("app.aregoland.eu"));
    assert!(pins.pins_host("APP.aregoland.eu."));
    assert!(!pins.pins_host("dev.aregoland.eu"));
    assert!(Pins::core().pins_host("app.aregoland.eu"));
}

/// Attack: a MITM with its own (here: trusted) CA appends the real pinned
/// intermediate to its chain. Only the VERIFIED path counts, so it is refused.
#[test]
fn a_pinned_certificate_appended_off_the_path_does_not_pass() {
    let r = root("Test Root");
    let real = intermediate("Real E7", &r);
    let mitm = intermediate("MITM CA", &r);
    let l = leaf(PINNED, &mitm);
    let pins = Pins::new(&[PINNED], &[&real.pin()]).unwrap();
    assert_eq!(verify(roots_of(&[&r]), pins, &l, &[mitm.der.clone(), real.der.clone()], PINNED), Err(not_pinned()));
}

/// Attack: the pin alone is not enough — a chain to an untrusted root holding
/// a pinned key fails the normal verification first.
#[test]
fn a_pinned_chain_to_an_untrusted_root_is_refused() {
    let trusted = root("Test Root");
    let rogue = root("Rogue Root");
    let i = intermediate("Rogue E7", &rogue);
    let l = leaf(PINNED, &i);
    let pins = Pins::new(&[PINNED], &[&i.pin(), &rogue.pin()]).unwrap();
    let e = verify(roots_of(&[&trusted]), pins, &l, &[i.der.clone(), rogue.der.clone()], PINNED).unwrap_err();
    assert_eq!(e, rustls::Error::InvalidCertificate(CertificateError::UnknownIssuer));
    // wrong name, pinned chain: refused as well
    let r = root("Test Root 2");
    let i = intermediate("Test E7", &r);
    let l = leaf("evil.test", &i);
    let pins = Pins::new(&[PINNED], &[&i.pin()]).unwrap();
    assert!(verify(roots_of(&[&r]), pins, &l, &[i.der.clone()], PINNED).is_err());
}

/// When a pinned host has two valid paths, one pinned, it passes (the pin
/// check runs inside path building, so webpki tries the next candidate).
#[test]
fn a_second_valid_path_through_a_pin_is_found() {
    let r1 = root("Root One");
    let r2 = root("Root Two (pinned)");
    // the same intermediate key and name, issued by both roots (a cross-sign)
    let params = ca_params("Cross E7");
    let key = KeyPair::generate().unwrap();
    let by1 = params.signed_by(&key, &r1.issuer()).unwrap().der().clone();
    let by2 = params.signed_by(&key, &r2.issuer()).unwrap().der().clone();
    let i = Ca { params, key, der: by1.clone() };
    let l = leaf(PINNED, &i);
    let pins = Pins::new(&[PINNED], &[&r2.pin()]).unwrap();
    // in either order, and with either root listed first
    for chain in [[by1.clone(), by2.clone()], [by2.clone(), by1.clone()]] {
        verify(roots_of(&[&r1, &r2]), pins.clone(), &l, &chain, PINNED).unwrap();
        verify(roots_of(&[&r2, &r1]), pins.clone(), &l, &chain, PINNED).unwrap();
    }
}

#[test]
fn a_pin_is_32_bytes_of_base64() {
    assert!(Pins::new(&[PINNED], &["not base64!"]).is_err());
    assert!(Pins::new(&[PINNED], &["AAAA"]).is_err());
    assert!(Pins::new(&[PINNED], SPKI_PINS).is_ok());
}

/// The roots compiled in hold ISRG Root X1 (RSA, long DER length) and X2
/// under the core's pins: the anchor's SPKI is re-wrapped exactly as the
/// Android file's OpenSSL hashes were taken.
#[test]
fn the_isrg_root_pins_are_in_the_compiled_roots() {
    let roots: Vec<String> = core_roots().roots.iter().map(anchor_pin).collect();
    for pin in &SPKI_PINS[3..] {
        assert!(roots.contains(&pin.to_string()), "{pin} not among webpki-roots");
    }
    // the LE intermediates are not roots
    for pin in &SPKI_PINS[..3] {
        assert!(!roots.contains(&pin.to_string()));
    }
}

// ── 2. a local HTTPS + WSS server ──────────────────────────────────────────

struct Server {
    root: Ca,
    inter: Ca,
    tls: Arc<rustls::ServerConfig>,
}

fn server() -> Server {
    let root = root("Local Root");
    let inter = intermediate("Local E7", &root);
    let l = leaf("localhost", &inter);
    let key = PrivateKeyDer::Pkcs8(PrivatePkcs8KeyDer::from(l.key.serialize_der()));
    let tls = rustls::ServerConfig::builder_with_provider(Arc::new(rustls::crypto::ring::default_provider()))
        .with_safe_default_protocol_versions()
        .unwrap()
        .with_no_client_auth()
        .with_single_cert(vec![l.der.clone(), inter.der.clone()], key)
        .unwrap();
    Server { root, inter, tls: Arc::new(tls) }
}

/// A one-request-per-connection HTTPS echo: status 201, the method in
/// `x-echo-method`, the request line + headers + body back as the body.
async fn https_echo(tls: Arc<rustls::ServerConfig>) -> u16 {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let acceptor = tokio_rustls::TlsAcceptor::from(tls);
    tokio::spawn(async move {
        loop {
            let (tcp, _) = listener.accept().await.unwrap();
            let acceptor = acceptor.clone();
            tokio::spawn(async move {
                let Ok(mut s) = acceptor.accept(tcp).await else { return };
                let mut buf = Vec::new();
                let mut chunk = [0u8; 4096];
                let head_end = loop {
                    let n = s.read(&mut chunk).await.unwrap();
                    if n == 0 {
                        return;
                    }
                    buf.extend_from_slice(&chunk[..n]);
                    if let Some(p) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                        break p + 4;
                    }
                };
                let head = String::from_utf8_lossy(&buf[..head_end]).to_string();
                let len: usize = head
                    .lines()
                    .find_map(|l| l.to_ascii_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse().unwrap()))
                    .unwrap_or(0);
                while buf.len() < head_end + len {
                    let n = s.read(&mut chunk).await.unwrap();
                    buf.extend_from_slice(&chunk[..n]);
                }
                let method = head.split(' ').next().unwrap().to_string();
                let mut body = head.into_bytes();
                body.extend_from_slice(&buf[head_end..head_end + len]);
                let resp = format!(
                    "HTTP/1.1 201 Created\r\nX-Echo-Method: {method}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    body.len()
                );
                s.write_all(resp.as_bytes()).await.unwrap();
                s.write_all(&body).await.unwrap();
                s.shutdown().await.ok();
            });
        }
    });
    port
}

/// A WSS echo; on the text "bye" it echoes and then closes the socket.
async fn wss_echo(tls: Arc<rustls::ServerConfig>) -> (u16, Arc<std::sync::atomic::AtomicUsize>) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let acceptor = tokio_rustls::TlsAcceptor::from(tls);
    let conns = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let c = conns.clone();
    tokio::spawn(async move {
        loop {
            let (tcp, _) = listener.accept().await.unwrap();
            let acceptor = acceptor.clone();
            let c = c.clone();
            tokio::spawn(async move {
                let Ok(tls) = acceptor.accept(tcp).await else { return };
                let Ok(mut ws) = tokio_tungstenite::accept_async(tls).await else { return };
                c.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                while let Some(Ok(m)) = ws.next().await {
                    if let Message::Text(t) = m {
                        ws.send(Message::Text(t.clone())).await.unwrap();
                        if t.as_str() == "bye" {
                            ws.close(None).await.ok();
                            return;
                        }
                    }
                }
            });
        }
    });
    (port, conns)
}

fn local_net(srv: &Server, port: u16, pin: &str) -> Net {
    Net::with_tls(&format!("https://localhost:{port}"), roots_of(&[&srv.root]), Pins::new(&["localhost"], &[pin]).unwrap()).unwrap()
}

#[tokio::test]
async fn one_https_request_through_the_pinned_driver() {
    let srv = server();
    let port = https_echo(srv.tls.clone()).await;
    let net = local_net(&srv, port, &srv.inter.pin());
    let resp = net
        .request(HttpRequest {
            method: Method::Post,
            path: "/api/echo?x=1".into(),
            headers: vec![("content-type".into(), "application/json".into()), ("x-sig".into(), "abc".into())],
            body: b"{\"a\":1}".to_vec(),
        })
        .await
        .unwrap();
    assert_eq!(resp.status, 201);
    assert_eq!(resp.header("x-echo-method"), Some("POST"));
    let body = String::from_utf8(resp.body).unwrap();
    assert!(body.starts_with("POST /api/echo?x=1 HTTP/1.1\r\n"), "{body}");
    assert!(body.contains("x-sig: abc\r\n"), "{body}");
    assert!(body.ends_with("{\"a\":1}"), "{body}");

    // the same server with a pin it does not carry: refused at the handshake
    let other = root("Other CA");
    let net = local_net(&srv, port, &other.pin());
    let e = net.request(HttpRequest { method: Method::Get, path: "/version".into(), headers: vec![], body: vec![] }).await.unwrap_err();
    assert!(e.to_string().contains("ApplicationVerificationFailure") || e.to_string().contains("certificate"), "{e}");
    // and with the app's real roots (no local root) it fails normal verification
    let net = Net::with_tls(&format!("https://localhost:{port}"), core_roots(), Pins::none()).unwrap();
    assert!(net.request(HttpRequest { method: Method::Get, path: "/".into(), headers: vec![], body: vec![] }).await.is_err());
}

#[test]
fn paths_and_bases_are_checked() {
    assert!(Net::new("ftp://x").is_err());
    assert!(Net::new("not a url").is_err());
    let net = Net::new("https://app.aregoland.eu/").unwrap();
    assert_eq!(net.line_url("/ws-signal").unwrap(), "wss://app.aregoland.eu/ws-signal");
    assert!(net.line_url("ws-signal").is_err());
    assert!(net.line_url("//evil.test/x").is_err());
    let net = Net::new("http://127.0.0.1:3001").unwrap();
    assert_eq!(net.line_url("/ws").unwrap(), "ws://127.0.0.1:3001/ws");
}

/// A test line machine: opens on the first tick, says "hello" on each open,
/// "bye" after the first echo (the server then closes), reopens once, and
/// closes itself after the app's job text came back.
#[derive(Default)]
struct Echo {
    log: Vec<String>,
    opens: usize,
    opened_once: bool,
    second: Option<oneshot::Sender<()>>,
    done: Option<oneshot::Sender<()>>,
}

impl LineMachine for Echo {
    fn handle(&mut self, _now: Millis, ev: LineEvent) -> Vec<LineCommand> {
        self.log.push(format!("{ev:?}"));
        match ev {
            LineEvent::Opened => {
                self.opens += 1;
                if self.opens == 2 {
                    self.second.take().unwrap().send(()).ok();
                }
                vec![LineCommand::Send(format!("hello {}", self.opens))]
            }
            LineEvent::Text(t) if t == "hello 1" => vec![LineCommand::Send("bye".into())],
            LineEvent::Text(t) if t == "from app" => vec![LineCommand::Close],
            LineEvent::Closed if self.opens == 1 => vec![LineCommand::Open],
            LineEvent::Closed => {
                if let Some(d) = self.done.take() {
                    d.send(()).ok();
                }
                vec![]
            }
            _ => vec![],
        }
    }
    fn tick(&mut self, now: Millis) -> Vec<LineCommand> {
        assert!(now > 1_700_000_000_000);
        if self.opened_once {
            return vec![];
        }
        self.opened_once = true;
        vec![LineCommand::Open]
    }
}

#[tokio::test]
async fn the_line_echoes_reconnects_and_carries_app_jobs() {
    let srv = server();
    let (port, conns) = wss_echo(srv.tls.clone()).await;
    let net = local_net(&srv, port, &srv.inter.pin());
    let (tx, rx) = mpsc::unbounded_channel::<LineJob<Echo>>();
    let (done_tx, done_rx) = oneshot::channel();
    let (second_tx, second_rx) = oneshot::channel();
    let mut m = Echo { second: Some(second_tx), done: Some(done_tx), ..Default::default() };
    let app = async {
        // the app's job once the second socket is up
        second_rx.await.unwrap();
        tx.send(Box::new(|_m: &mut Echo, _now| vec![LineCommand::Send("from app".into())])).unwrap();
        done_rx.await.unwrap();
        drop(tx);
    };
    let (r, ()) = tokio::time::timeout(Duration::from_secs(20), async {
        tokio::join!(net.run_line("/ws-signal", &mut m, rx, Duration::from_millis(50)), app)
    })
    .await
    .unwrap();
    r.unwrap();
    let texts: Vec<&str> = m.log.iter().map(String::as_str).filter(|l| *l != "Text(\"hello 2\")").collect();
    assert_eq!(
        texts,
        ["Opened", "Text(\"hello 1\")", "Text(\"bye\")", "Closed", "Opened", "Text(\"from app\")", "Closed"],
        "{:?}",
        m.log
    );
    assert_eq!(conns.load(std::sync::atomic::Ordering::SeqCst), 2);
}

/// A line whose pins do not match, or with nobody listening: the machine
/// hears `Closed` without an `Opened`.
#[tokio::test]
async fn a_refused_or_failed_connect_reports_closed() {
    struct Once(Vec<LineEvent>, bool, Option<oneshot::Sender<()>>);
    impl LineMachine for Once {
        fn handle(&mut self, _now: Millis, ev: LineEvent) -> Vec<LineCommand> {
            self.0.push(ev);
            if let Some(d) = self.2.take() {
                d.send(()).ok();
            }
            vec![]
        }
        fn tick(&mut self, _now: Millis) -> Vec<LineCommand> {
            if std::mem::replace(&mut self.1, true) { vec![] } else { vec![LineCommand::Open] }
        }
    }
    let srv = server();
    let (port, conns) = wss_echo(srv.tls.clone()).await;
    let dead = TcpListener::bind("127.0.0.1:0").await.unwrap().local_addr().unwrap().port(); // dropped: nobody listens
    let other = root("Other CA");
    for net in [local_net(&srv, port, &other.pin()), local_net(&srv, dead, &srv.inter.pin())] {
        let (tx, rx) = mpsc::unbounded_channel::<LineJob<Once>>();
        let (d, w) = oneshot::channel();
        let mut m = Once(vec![], false, Some(d));
        let app = async {
            w.await.unwrap();
            drop(tx);
        };
        let (r, ()) = tokio::time::timeout(Duration::from_secs(20), async { tokio::join!(net.run_line("/", &mut m, rx, Duration::from_millis(50)), app) })
            .await
            .unwrap();
        r.unwrap();
        assert_eq!(m.0, [LineEvent::Closed]);
    }
    assert_eq!(conns.load(std::sync::atomic::Ordering::SeqCst), 0);
}

// ── 3. the real servers (ignored: network; GET /version only, no sign-in) ──

#[tokio::test]
#[ignore]
async fn dev_version() {
    let net = Net::new("https://dev.aregoland.eu").unwrap();
    let r = net.request(HttpRequest { method: Method::Get, path: "/version".into(), headers: vec![], body: vec![] }).await.unwrap();
    assert_eq!(r.status, 200);
    let v: serde_json::Value = serde_json::from_slice(&r.body).unwrap();
    assert!(v.get("channel").is_some(), "{v}");
}

/// The pinned host with the app's real pins and roots.
#[tokio::test]
#[ignore]
async fn live_version_through_the_pins() {
    let net = Net::new("https://app.aregoland.eu").unwrap();
    let r = net.request(HttpRequest { method: Method::Get, path: "/version".into(), headers: vec![], body: vec![] }).await.unwrap();
    assert_eq!(r.status, 200);
}
