//! Transport (N2, 3642l): how the core talks to the server — the signed
//! server API, the one signaling line, the delivery queue, own-device sync.
//!
//! **Sans-IO.** Every piece here is a state machine: it is fed what arrived
//! and the time, and gives back what to send. It never opens a socket, never
//! sleeps, never reads a clock itself. That is what lets ONE implementation
//! run under every platform's I/O:
//!
//! * native apps drive the machines with the core's own driver
//!   (`transport::net`, not on wasm32): reqwest + rustls with the certificate
//!   pins below, tokio-tungstenite for the signaling line;
//! * the web app drives the same machines from its adapter over the browser's
//!   `fetch` and `WebSocket` (the module steps move the web callers over).
//!
//! The types below are the seam between a machine and its driver.

/// An HTTP request a machine wants sent. `path` is relative to the server
/// base the driver was opened for (`/api/...`); the driver adds the host.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HttpRequest {
    pub method: Method,
    pub path: String,
    /// Header names in lowercase, in the order the machine set them.
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Method {
    Get,
    Post,
    Put,
    Delete,
}

impl Method {
    pub fn as_str(self) -> &'static str {
        match self {
            Method::Get => "GET",
            Method::Post => "POST",
            Method::Put => "PUT",
            Method::Delete => "DELETE",
        }
    }
}

/// What came back. Header names in lowercase.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HttpResponse {
    pub status: u16,
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
}

impl HttpResponse {
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers.iter().find(|(n, _)| n == name).map(|(_, v)| v.as_str())
    }
}

/// What happened on the signaling line, as the driver reports it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LineEvent {
    /// The WebSocket is open.
    Opened,
    /// One text frame arrived.
    Text(String),
    /// The socket closed or failed; the machine decides whether to reconnect.
    Closed,
}

/// What a line machine wants the driver to do.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LineCommand {
    /// Open (or reopen) the signaling WebSocket.
    Open,
    /// Send one text frame.
    Send(String),
    /// Close the socket.
    Close,
}

/// Milliseconds since 1970 (UTC) — the only clock a machine sees, handed in
/// by its driver, so tests run on any time they choose.
pub type Millis = i64;

/// The certificate pins of the server hosts (card 2 §2.9.4; the same set as
/// the Android shell's `network_security_config.xml`): base64 SHA-256 of the
/// SubjectPublicKeyInfo of the Let's Encrypt ECDSA intermediates and the ISRG
/// roots. A chain is accepted when ANY certificate in it matches ANY pin — the
/// leaf rotates every ~60 days and is never pinned. The driver applies them;
/// dev hosts are not pinned (no native build talks to dev with the real pins).
pub const PINNED_HOSTS: &[&str] = &["app.aregoland.eu"];

/// The pins, in the Android file's order: LE E5, E6, E7 (ECDSA), ISRG Root X1
/// (RSA), ISRG Root X2 (ECDSA). Whoever changes this list changes the
/// Android file too.
pub const SPKI_PINS: &[&str] = &[
    "NYbU7PBwV4y9J67c4guWTki8FJ+uudrXL0a4V4aRcrg=",
    "0Bbh/jEZSKymTy3kTOhsmlHKBB32EDu1KojrP3YfV9c=",
    "y7xVm0TVJNahMr2sZydE2jQH8SquXV9yLF9seROHHHU=",
    "C5+lpZ7tcVwmwQIMcRtPbsQtWLABXhQzejna0wHFr8M=",
    "diGVwiVYbubAI3RW4hB9xU8e/CH2GnkuvVFZE8zmgzI=",
];

/// A signaling-line machine as a driver runs it (the native one is
/// `transport::net::Net::run_line`; the web adapter does the same over the
/// browser's `WebSocket`). The driver feeds every [`LineEvent`] to `handle`
/// and calls `tick` on a steady beat (timeouts, reconnect backoff, keepalive
/// live there), and carries out the [`LineCommand`]s both return, in order.
pub trait LineMachine {
    fn handle(&mut self, now: Millis, ev: LineEvent) -> Vec<LineCommand>;
    fn tick(&mut self, now: Millis) -> Vec<LineCommand>;
}

/// The signaling line (signaling-mux.ts + the login handshake): rooms,
/// auth_v 3 proofs, attested server frames, keepalive, reconnect.
pub mod line;

/// The line to a house's own node (4478cz): login, ping, redial — sans-IO,
/// for the native apps; the web keeps `house-line.ts`. Never on wasm32.
#[cfg(not(target_arch = "wasm32"))]
pub mod house;

/// Own-device sync (3642l): outbox, receipts, meetings, the mesh frame level.
pub mod sync;

/// The native I/O driver of the machines above (3642l): reqwest + rustls with
/// the pins, tokio-tungstenite for the line. Never on wasm32.
#[cfg(not(target_arch = "wasm32"))]
pub mod net;

/// The line key and introduction of a native peer link (6147h): sans-IO,
/// for the native apps; the web keeps `p2p-manager.ts`. Never on wasm32.
#[cfg(not(target_arch = "wasm32"))]
pub mod peer;

/// The delivery pipeline (3642l): every send under its `DELIVERY_RULES` row —
/// park, send, receipt, resend spacing, deadline, ended orders, the ledger.
pub mod delivery;

/// The signed server API (3642l): every route's canonical string, the session
/// token, proof headers and the server's own check of them, as data and builder.
pub mod api;
