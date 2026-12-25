//! The core's native I/O driver (N2, 3642l): the one place in `transport`
//! that opens sockets. Every other piece is a sans-IO machine (see `mod.rs`);
//! this file runs them on tokio for the native apps. The web app never
//! compiles it: there the browser's `fetch`/`WebSocket` drive the same
//! machines (wasm32 is gated off in `mod.rs`).
//!
//! Three parts:
//!
//! * **HTTP** — [`Net::request`] sends one [`HttpRequest`] against the server
//!   base the driver was opened for and gives back the [`HttpResponse`].
//!   reqwest over rustls (ring), HTTP/1.1, no proxy, no redirects followed
//!   (a 3xx goes back to the machine as it came), no cookies.
//!   TS counterpart: the web app's `fetch` calls in `src/lib/` (signed API).
//!
//! * **Signaling line** — [`Net::run_line`] drives a [`LineMachine`] over a
//!   WebSocket (tokio-tungstenite over the same rustls config). The loop:
//!
//!   ```text
//!   start ─► tick(now) ─► commands ─┐
//!            ▲                      ▼
//!   every tick_every          Open  → connect <base as ws(s)><path>
//!   job from the inbox        Send  → one text frame (dropped if not open)
//!   socket event              Close → close the socket, then handle(Closed)
//!            │
//!            ├─ connected           → handle(Opened)
//!            ├─ text frame          → handle(Text)
//!            └─ close/error/failed  → handle(Closed)   (also a failed connect)
//!   ```
//!
//!   Every `Opened` is followed by exactly one `Closed`, a failed connect
//!   gives a `Closed` alone; a `Close` while still connecting drops the
//!   attempt silently, and a `Send` while not open is dropped (a machine
//!   sends after `Opened`). An `Open` on a line
//!   that is open or still connecting replaces it without a `Closed` for the
//!   old one (the machine asked for it). Binary frames are ignored (the
//!   server's line speaks JSON text, `signaling-server/server.js`
//!   `wss.on('connection')`); pings are answered by tungstenite itself (the
//!   server's 30-s `isAlive` sweep). The loop ends when every sender of the
//!   inbox is gone; the app talks to its machine through [`LineJob`]s.
//!   TS counterpart: the web app's signaling WebSocket owner (card 2).
//!
//! * **Pins** — [`PinnedVerifier`]: the certificate pins of card 2 §2.9.4,
//!   the same set as the Android shell's `network_security_config.xml`
//!   ([`SPKI_PINS`] for [`PINNED_HOSTS`]). A server certificate first gets
//!   the normal webpki verification against the root set (name, validity,
//!   chain to a root, EKU). For a pinned host the chain must then
//!   additionally hold, on a VERIFIED path from the leaf to the root, at
//!   least one certificate whose SubjectPublicKeyInfo hashes (SHA-256,
//!   base64) to one of the pins; the trust anchor counts (ISRG X1/X2 are
//!   pinned and never sent by the server). Only the verified path counts, not
//!   whatever the server sends along: a MITM with its own CA could otherwise
//!   append the public LE intermediate to its chain and pass. Hosts not
//!   pinned get the normal verification only.
//!
//!   Roots: the Mozilla set compiled in (`webpki-roots`), not the platform's
//!   store. Every platform (Android, Windows, Linux, macOS) then verifies the
//!   same way with no JNI/keychain glue; a root the user or an MDM added to
//!   the device is not trusted (which the pins would refuse on the app host
//!   anyway); new or distrusted roots arrive with an app update, which the
//!   pins make the update path regardless.
//!
//! Call everything inside a tokio runtime (current-thread is enough).

use std::collections::VecDeque;
use std::future::Future;
use std::pin::Pin;
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use futures_util::{SinkExt, StreamExt};
use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::client::WebPkiServerVerifier;
use rustls::crypto::{CryptoProvider, WebPkiSupportedAlgorithms};
use rustls::pki_types::{CertificateDer, ServerName, UnixTime};
use rustls::{CertificateError, ClientConfig, DigitallySignedStruct, RootCertStore, SignatureScheme};
use tokio::net::TcpStream;
use tokio::sync::mpsc;
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::{Connector, MaybeTlsStream, WebSocketStream};

use super::{HttpRequest, HttpResponse, LineCommand, LineEvent, LineMachine, Method, Millis, PINNED_HOSTS, SPKI_PINS};

/// What the driver could not do. A refused certificate (pins included)
/// shows up as `Http`/`Line` with rustls' message inside.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum NetError {
    /// The base URL or a path is not usable.
    Url(String),
    /// A pin is not 32 bytes of base64, or the TLS setup failed.
    Tls(String),
    /// The HTTP exchange failed (connect, TLS, timeout, too large).
    Http(String),
    /// The signaling WebSocket failed outside a connect.
    Line(String),
}

impl std::fmt::Display for NetError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            NetError::Url(e) => write!(f, "url: {e}"),
            NetError::Tls(e) => write!(f, "tls: {e}"),
            NetError::Http(e) => write!(f, "http: {e}"),
            NetError::Line(e) => write!(f, "line: {e}"),
        }
    }
}

impl std::error::Error for NetError {}

pub type Result<T> = std::result::Result<T, NetError>;

/// The largest response body [`Net::request`] reads (64 MiB): a larger one
/// is an error, not an allocation the server picks.
pub const MAX_BODY: usize = 64 << 20;

/// How long an idle HTTP connection may be used again (4477yv). The server
/// closes one after 75 s, and the blocking callers drive the client only
/// while a call runs, so nobody notices the close: with reqwest's own 90 s a
/// call between the two went out on a dead connection and failed at once.
const POOL_IDLE: Duration = Duration::from_secs(30);

/// The pin of one SubjectPublicKeyInfo (full DER, outer SEQUENCE included):
/// base64 of its SHA-256, the form of [`SPKI_PINS`] and the Android file.
pub fn spki_pin(spki_der: &[u8]) -> String {
    crate::crypto::b64(&crate::crypto::sha256(&[spki_der]))
}

/// Which hosts are pinned to which SPKI hashes.
#[derive(Debug, Clone)]
pub struct Pins {
    hosts: Vec<String>,
    pins: Vec<[u8; 32]>,
}

impl Pins {
    /// The app's pins: [`SPKI_PINS`] for [`PINNED_HOSTS`].
    pub fn core() -> Self {
        Self::new(PINNED_HOSTS, SPKI_PINS).expect("the core's pins are base64 SHA-256")
    }

    /// No host pinned (normal verification only).
    pub fn none() -> Self {
        Pins { hosts: Vec::new(), pins: Vec::new() }
    }

    /// `hosts` matched exactly, case-insensitively (no subdomains, as the
    /// Android file's `includeSubdomains="false"`); `pins` in base64.
    pub fn new(hosts: &[&str], pins: &[&str]) -> Result<Self> {
        let pins = pins
            .iter()
            .map(|p| {
                crate::crypto::b64_decode(p)
                    .ok()
                    .and_then(|b| <[u8; 32]>::try_from(b.as_slice()).ok())
                    .ok_or_else(|| NetError::Tls(format!("pin {p:?} is not base64 of 32 bytes")))
            })
            .collect::<Result<Vec<_>>>()?;
        Ok(Pins { hosts: hosts.iter().map(|h| h.to_ascii_lowercase()).collect(), pins })
    }

    /// Whether `host` (a DNS name) is pinned.
    pub fn pins_host(&self, host: &str) -> bool {
        let host = host.trim_end_matches('.').to_ascii_lowercase();
        self.hosts.iter().any(|h| *h == host)
    }

    fn matches(&self, spki_der: &[u8]) -> bool {
        let h = crate::crypto::sha256(&[spki_der]);
        self.pins.iter().any(|p| *p == h)
    }
}

/// The root set the app trusts: the Mozilla roots compiled in.
pub fn core_roots() -> RootCertStore {
    RootCertStore { roots: webpki_roots::TLS_SERVER_ROOTS.to_vec() }
}

fn provider() -> Arc<CryptoProvider> {
    Arc::new(rustls::crypto::ring::default_provider())
}

/// DER-wrap content in a SEQUENCE (a trust anchor keeps its SPKI without the
/// outer SEQUENCE; the pins hash the full SPKI).
fn der_sequence(content: &[u8]) -> Vec<u8> {
    let n = content.len();
    let mut out = vec![0x30];
    if n < 0x80 {
        out.push(n as u8);
    } else {
        let len = n.to_be_bytes();
        let skip = len.iter().take_while(|b| **b == 0).count();
        out.push(0x80 | (len.len() - skip) as u8);
        out.extend_from_slice(&len[skip..]);
    }
    out.extend_from_slice(content);
    out
}

/// The pin of a trust anchor (its SPKI is kept without the outer SEQUENCE).
pub fn anchor_pin(anchor: &rustls::pki_types::TrustAnchor<'_>) -> String {
    spki_pin(&der_sequence(&anchor.subject_public_key_info))
}

/// The rustls verifier with the pins on top of webpki (see the module doc).
#[derive(Debug)]
pub struct PinnedVerifier {
    inner: Arc<WebPkiServerVerifier>,
    roots: Arc<RootCertStore>,
    algs: WebPkiSupportedAlgorithms,
    pins: Pins,
}

impl PinnedVerifier {
    pub fn new(roots: RootCertStore, pins: Pins) -> Result<Arc<Self>> {
        let provider = provider();
        let roots = Arc::new(roots);
        let inner = WebPkiServerVerifier::builder_with_provider(roots.clone(), provider.clone())
            .build()
            .map_err(|e| NetError::Tls(e.to_string()))?;
        Ok(Arc::new(PinnedVerifier { inner, roots, algs: provider.signature_verification_algorithms, pins }))
    }

    /// Whether some verified path of the chain holds a pinned SPKI.
    fn pinned_path(&self, end_entity: &CertificateDer<'_>, intermediates: &[CertificateDer<'_>], now: UnixTime) -> bool {
        let Ok(ee) = webpki::EndEntityCert::try_from(end_entity) else { return false };
        let pinned = |path: &webpki::VerifiedPath<'_>| -> std::result::Result<(), webpki::Error> {
            let hit = self.pins.matches(&path.end_entity().subject_public_key_info())
                || path.intermediate_certificates().any(|c| self.pins.matches(&c.subject_public_key_info()))
                || self.pins.matches(&der_sequence(&path.anchor().subject_public_key_info));
            // Not fatal: path building goes on with the next candidate.
            if hit { Ok(()) } else { Err(webpki::Error::UnknownIssuer) }
        };
        ee.verify_for_usage(
            self.algs.all,
            &self.roots.roots,
            intermediates,
            now,
            webpki::KeyUsage::server_auth(),
            None,
            Some(&pinned),
        )
        .is_ok()
    }
}

impl ServerCertVerifier for PinnedVerifier {
    fn verify_server_cert(
        &self,
        end_entity: &CertificateDer<'_>,
        intermediates: &[CertificateDer<'_>],
        server_name: &ServerName<'_>,
        ocsp_response: &[u8],
        now: UnixTime,
    ) -> std::result::Result<ServerCertVerified, rustls::Error> {
        let ok = self.inner.verify_server_cert(end_entity, intermediates, server_name, ocsp_response, now)?;
        let host = match server_name {
            ServerName::DnsName(d) => d.as_ref(),
            // An IP address is never a pinned host.
            _ => return Ok(ok),
        };
        if !self.pins.pins_host(host) || self.pinned_path(end_entity, intermediates, now) {
            Ok(ok)
        } else {
            Err(rustls::Error::InvalidCertificate(CertificateError::ApplicationVerificationFailure))
        }
    }

    fn verify_tls12_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> std::result::Result<HandshakeSignatureValid, rustls::Error> {
        self.inner.verify_tls12_signature(message, cert, dss)
    }

    fn verify_tls13_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> std::result::Result<HandshakeSignatureValid, rustls::Error> {
        self.inner.verify_tls13_signature(message, cert, dss)
    }

    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.inner.supported_verify_schemes()
    }
}

/// The rustls client config of both HTTP and the line: ring, TLS 1.2/1.3,
/// ALPN http/1.1, the pinned verifier.
pub fn client_config(roots: RootCertStore, pins: Pins) -> Result<ClientConfig> {
    let verifier = PinnedVerifier::new(roots, pins)?;
    let mut cfg = ClientConfig::builder_with_provider(provider())
        .with_safe_default_protocol_versions()
        .map_err(|e| NetError::Tls(e.to_string()))?
        .dangerous() // only to set our own verifier; it does MORE than the default
        .with_custom_certificate_verifier(verifier)
        .with_no_client_auth();
    cfg.alpn_protocols = vec![b"http/1.1".to_vec()];
    Ok(cfg)
}

/// The time a machine sees: milliseconds since 1970 UTC.
pub fn now_ms() -> Millis {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as Millis).unwrap_or(0)
}

/// Something the app wants done with its line machine, run inside the loop
/// at time `now`; the commands it returns are carried out like any other.
pub type LineJob<M> = Box<dyn FnOnce(&mut M, Millis) -> Vec<LineCommand> + Send>;

/// The native driver for one server.
pub struct Net {
    /// `scheme://host[:port][/prefix]`, no trailing slash.
    base: String,
    http: reqwest::Client,
    tls: Arc<ClientConfig>,
    /// 6147gn: why the line last failed to open or went down (connect error
    /// with its causes, timeout, the server's close frame, a read error);
    /// none while it stands or before it ever failed.
    line_fault: Arc<Mutex<Option<String>>>,
}

impl Net {
    /// A driver for `base_url` (`https://app.aregoland.eu`) with the app's
    /// roots and pins.
    pub fn new(base_url: &str) -> Result<Self> {
        Self::with_tls(base_url, core_roots(), Pins::core())
    }

    /// The same with other roots and pins (tests, a local server).
    pub fn with_tls(base_url: &str, roots: RootCertStore, pins: Pins) -> Result<Self> {
        let url = reqwest::Url::parse(base_url).map_err(|e| NetError::Url(format!("{base_url}: {e}")))?;
        if !matches!(url.scheme(), "https" | "http") || url.host_str().is_none() || url.query().is_some() {
            return Err(NetError::Url(format!("{base_url}: not an http(s) server base")));
        }
        let tls = client_config(roots, pins)?;
        let http = reqwest::Client::builder()
            .use_preconfigured_tls(tls.clone())
            .redirect(reqwest::redirect::Policy::none())
            .no_proxy()
            .connect_timeout(Duration::from_secs(15))
            .timeout(Duration::from_secs(60))
            .pool_idle_timeout(POOL_IDLE)
            .build()
            .map_err(|e| NetError::Tls(e.to_string()))?;
        Ok(Net { base: base_url.trim_end_matches('/').to_string(), http, tls: Arc::new(tls), line_fault: Arc::new(Mutex::new(None)) })
    }

    fn url(&self, path: &str) -> Result<String> {
        if !path.starts_with('/') || path.starts_with("//") {
            return Err(NetError::Url(format!("{path:?}: a path starts with one '/'")));
        }
        Ok(format!("{}{path}", self.base))
    }

    /// 6147gn: the slot [`Self::run_line`] writes the line's last fault into.
    pub fn line_fault(&self) -> Arc<Mutex<Option<String>>> {
        self.line_fault.clone()
    }

    /// The line's URL: the base with `ws(s)` for `http(s)`, then `path`.
    pub fn line_url(&self, path: &str) -> Result<String> {
        let url = self.url(path)?;
        Ok(match url.strip_prefix("https://") {
            Some(rest) => format!("wss://{rest}"),
            None => format!("ws://{}", url.trim_start_matches("http://")),
        })
    }

    /// Sends one request and reads the whole answer (at most [`MAX_BODY`]).
    /// Any status is an answer; only a failed exchange is an error.
    pub async fn request(&self, req: HttpRequest) -> Result<HttpResponse> {
        let method = match req.method {
            Method::Get => reqwest::Method::GET,
            Method::Post => reqwest::Method::POST,
            Method::Put => reqwest::Method::PUT,
            Method::Delete => reqwest::Method::DELETE,
        };
        let mut headers = reqwest::header::HeaderMap::new();
        for (n, v) in &req.headers {
            let name = reqwest::header::HeaderName::from_bytes(n.as_bytes()).map_err(|e| NetError::Http(format!("header {n:?}: {e}")))?;
            let value = reqwest::header::HeaderValue::from_str(v).map_err(|e| NetError::Http(format!("header {n:?}: {e}")))?;
            headers.append(name, value);
        }
        let mut b = self.http.request(method, self.url(&req.path)?).headers(headers);
        if !req.body.is_empty() || matches!(req.method, Method::Post | Method::Put) {
            b = b.body(req.body);
        }
        let mut resp = b.send().await.map_err(|e| NetError::Http(err_chain(&e)))?;
        if resp.content_length().is_some_and(|n| n > MAX_BODY as u64) {
            return Err(NetError::Http(format!("answer larger than {MAX_BODY} bytes")));
        }
        let status = resp.status().as_u16();
        let headers = resp
            .headers()
            .iter()
            .map(|(n, v)| (n.as_str().to_string(), String::from_utf8_lossy(v.as_bytes()).into_owned()))
            .collect();
        let mut body = Vec::new();
        while let Some(chunk) = resp.chunk().await.map_err(|e| NetError::Http(err_chain(&e)))? {
            if body.len() + chunk.len() > MAX_BODY {
                return Err(NetError::Http(format!("answer larger than {MAX_BODY} bytes")));
            }
            body.extend_from_slice(&chunk);
        }
        Ok(HttpResponse { status, headers, body })
    }

    /// Drives `machine` over the signaling WebSocket at `path` (e.g.
    /// `/ws-signal`) until every sender of `inbox` is dropped; then closes
    /// an open socket and returns. `tick` is called right away and then every
    /// `tick_every`. See the module doc for the event order.
    pub async fn run_line<M: LineMachine>(
        &self,
        path: &str,
        machine: &mut M,
        mut inbox: mpsc::UnboundedReceiver<LineJob<M>>,
        tick_every: Duration,
    ) -> Result<()> {
        let url = self.line_url(path)?;
        let mut conn = Conn::Idle;
        let mut todo: VecDeque<LineCommand> = VecDeque::new();
        let mut ticker = tokio::time::interval(tick_every);
        ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        loop {
            // Carry out what the machine asked for, feeding back what that causes.
            while let Some(cmd) = todo.pop_front() {
                match cmd {
                    LineCommand::Open => conn = Conn::Connecting(self.connect(url.clone())),
                    LineCommand::Send(text) => {
                        if let Conn::Open(ws) = &mut conn {
                            if ws.send(Message::text(text)).await.is_err() {
                                conn = Conn::Idle;
                                todo.extend(machine.handle(now_ms(), LineEvent::Closed));
                            }
                        }
                    }
                    LineCommand::Close => {
                        let was = std::mem::replace(&mut conn, Conn::Idle);
                        if let Conn::Open(mut ws) = was {
                            let _ = ws.close(None).await;
                            todo.extend(machine.handle(now_ms(), LineEvent::Closed));
                        }
                    }
                }
            }
            let step = tokio::select! {
                job = inbox.recv() => match job {
                    Some(job) => Step::Job(job),
                    None => Step::Stop,
                },
                s = conn.next(&self.line_fault) => s,
                _ = ticker.tick() => Step::Tick,
            };
            match step {
                Step::Stop => {
                    if let Conn::Open(mut ws) = conn {
                        let _ = ws.close(None).await;
                    }
                    return Ok(());
                }
                Step::Job(job) => todo.extend(job(machine, now_ms())),
                Step::Tick => todo.extend(machine.tick(now_ms())),
                Step::Connected(ws) => {
                    note_fault(&self.line_fault, None);
                    conn = Conn::Open(ws);
                    todo.extend(machine.handle(now_ms(), LineEvent::Opened));
                }
                Step::Text(t) => todo.extend(machine.handle(now_ms(), LineEvent::Text(t))),
                Step::Ignored => {}
                Step::Gone => {
                    conn = Conn::Idle;
                    todo.extend(machine.handle(now_ms(), LineEvent::Closed));
                }
            }
        }
    }

    /// 6147fy: `inbox-relay.ts` `relayToInbox` — a short socket of its own,
    /// no login: `join` (the plain join of the target's inbox room) once
    /// open, then `frame` at each of `delays_ms` (from the join), closed
    /// 1.5 s after the last. The connect waits at most 10 s; what the server
    /// answers is not read. True when the frame went out at least once.
    pub async fn relay_once(&self, path: &str, join: String, frame: String, delays_ms: &[u64]) -> bool {
        let Ok(url) = self.line_url(path) else { return false };
        let Ok(Some(mut ws)) = tokio::time::timeout(Duration::from_secs(10), self.connect(url)).await else { return false };
        if ws.send(Message::text(join)).await.is_err() {
            return false;
        }
        let start = tokio::time::Instant::now();
        let mut sent = false;
        for &d in delays_ms {
            tokio::time::sleep_until(start + Duration::from_millis(d)).await;
            if ws.send(Message::text(frame.clone())).await.is_err() {
                return sent;
            }
            sent = true;
        }
        let last = delays_ms.last().copied().unwrap_or(0);
        tokio::time::sleep_until(start + Duration::from_millis(last + 1500)).await;
        let _ = ws.close(None).await;
        sent
    }

    fn connect(&self, url: String) -> ConnectFuture {
        let tls = Connector::Rustls(self.tls.clone());
        let fault = self.line_fault.clone();
        Box::pin(async move {
            let open = tokio_tungstenite::connect_async_tls_with_config(url, None, true, Some(tls));
            match tokio::time::timeout(Duration::from_secs(15), open).await {
                Ok(Ok((ws, _))) => Some(ws),
                Ok(Err(e)) => {
                    note_fault(&fault, Some(format!("connect: {}", err_chain(&e))));
                    None
                }
                Err(_) => {
                    note_fault(&fault, Some("connect: no answer in 15 s".into()));
                    None
                }
            }
        })
    }
}

type Ws = WebSocketStream<MaybeTlsStream<TcpStream>>;
type ConnectFuture = Pin<Box<dyn Future<Output = Option<Ws>> + Send>>;

enum Conn {
    Idle,
    Connecting(ConnectFuture),
    Open(Ws),
}

enum Step<M> {
    Job(LineJob<M>),
    Stop,
    Tick,
    Connected(Ws),
    Text(String),
    Ignored,
    Gone,
}

impl Conn {
    /// The next thing the socket has to say; pends forever when idle.
    /// Cancel-safe: the connect future stays in `self`, `next()` is.
    async fn next<M>(&mut self, fault: &Mutex<Option<String>>) -> Step<M> {
        match self {
            Conn::Idle => std::future::pending().await,
            Conn::Connecting(f) => match f.await {
                Some(ws) => Step::Connected(ws),
                None => Step::Gone,
            },
            Conn::Open(ws) => match ws.next().await {
                Some(Ok(Message::Text(t))) => Step::Text(t.as_str().to_string()),
                Some(Ok(Message::Close(frame))) => {
                    let why = match frame {
                        Some(f) => format!("closed by the server: {} {}", u16::from(f.code), f.reason.as_str()),
                        None => "closed by the server".to_string(),
                    };
                    note_fault(fault, Some(why));
                    Step::Gone
                }
                Some(Err(e)) => {
                    note_fault(fault, Some(format!("read: {}", err_chain(&e))));
                    Step::Gone
                }
                None => {
                    note_fault(fault, Some("the line ended".into()));
                    Step::Gone
                }
                Some(Ok(_)) => Step::Ignored,
            },
        }
    }
}

/// 6147gn: keeps the line's last fault (or clears it on an open line).
fn note_fault(slot: &Mutex<Option<String>>, why: Option<String>) {
    let mut s = slot.lock().unwrap_or_else(|p| p.into_inner());
    *s = why.map(|w| w.chars().take(300).collect());
}

/// The error with its causes (reqwest hides the rustls reason one level down).
fn err_chain(e: &dyn std::error::Error) -> String {
    let mut s = e.to_string();
    let mut cur = e.source();
    while let Some(c) = cur {
        s.push_str(": ");
        s.push_str(&c.to_string());
        cur = c.source();
    }
    s
}
