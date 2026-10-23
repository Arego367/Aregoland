//! Web vectors of the signaling line (3642l): `signaling-line.json`, written
//! by `scripts/native-shared/vectors/signaling-line.ts` from the web's real
//! `SignalingMux` and `getLineProof`. The core's line is driven through the
//! same steps with signers that insist on the exact text the web signed and
//! hand back the web's signature — so equal frames prove the signed strings
//! AND the frame bytes are the web's. The signatures themselves are checked
//! with the core's verifier (they come from the writer's deterministic nonce:
//! verified, not reproduced).

use std::sync::{Arc, Mutex};

use aregoland_core::crypto::P256Public;
use aregoland_core::formats::account::{self, LineProof, LinePurpose};
use aregoland_core::transport::line::{frames, Entropy, IdentitySigner, LoginFields, Mode, Prover, SignalLine, Signer};
use aregoland_core::transport::{LineCommand, LineEvent, LineMachine};
use serde_json::Value;

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/signaling-line.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn s<'a>(v: &'a Value, path: &[&str]) -> &'a str {
    let mut at = v;
    for k in path {
        at = &at[*k];
    }
    at.as_str().unwrap_or_else(|| panic!("{path:?} is not a string"))
}

/// A signer that only signs the texts it was told, with the web's signatures.
struct Replay {
    public: P256Public,
    device_id: String,
    jwk_text: String,
    answers: Vec<(String, String)>,
    asked: Arc<Mutex<Vec<String>>>,
}

impl Signer for Replay {
    fn public_key(&self) -> P256Public {
        self.public.clone()
    }
    fn sign(&mut self, data: &str) -> Option<String> {
        self.asked.lock().unwrap().push(data.to_string());
        let hit = self.answers.iter().find(|(d, _)| d == data).map(|(_, sig)| sig.clone());
        assert!(hit.is_some(), "asked to sign a text the web never signed: {data}");
        hit
    }
}

impl IdentitySigner for Replay {
    fn device_id(&self) -> &str {
        &self.device_id
    }
    fn public_jwk_text(&self) -> String {
        self.jwk_text.clone()
    }
}

struct VecEntropy {
    self_id: String,
    frame_key: String,
}

impl Entropy for VecEntropy {
    fn unit(&mut self) -> f64 {
        1.0
    }
    fn frame_key(&mut self) -> String {
        self.frame_key.clone()
    }
    fn uuid(&mut self) -> String {
        self.self_id.clone()
    }
}

struct Kit {
    prover: aregoland_core::transport::line::SharedProver,
    id_asked: Arc<Mutex<Vec<String>>>,
    session_asked: Arc<Mutex<Vec<String>>>,
}

fn kit(d: &Value) -> Kit {
    let join: Value = serde_json::from_str(s(d, &["mux", "join"])).unwrap();
    let identity_public = account::public_from_jwk(&d["identity"]["publicJwk"]).unwrap();
    let session_public = account::public_from_jwk(&d["sessionKey"]["publicJwk"]).unwrap();
    let id_asked = Arc::new(Mutex::new(Vec::new()));
    let session_asked = Arc::new(Mutex::new(Vec::new()));
    let identity = Replay {
        public: identity_public,
        device_id: s(d, &["identity", "deviceId"]).into(),
        jwk_text: s(d, &["identity", "publicKeyJwkText"]).into(),
        answers: vec![(s(d, &["mux", "sessionSigned"]).into(), join["signature"].as_str().unwrap().into())],
        asked: id_asked.clone(),
    };
    let session = Replay {
        public: session_public,
        device_id: String::new(),
        jwk_text: String::new(),
        answers: vec![
            (s(d, &["mux", "bindingSigned"]).into(), join["binding"].as_str().unwrap().into()),
            (s(d, &["auth", "bindingSigned"]).into(), s(d, &["auth", "proof", "binding"]).into()),
        ],
        asked: session_asked.clone(),
    };
    Kit { prover: Prover::new_with(Box::new(identity), Box::new(session)).shared(), id_asked, session_asked }
}

fn entropy(d: &Value) -> Box<VecEntropy> {
    Box::new(VecEntropy { self_id: s(d, &["selfId"]).into(), frame_key: s(d, &["auth", "frameKey"]).into() })
}

fn sent(cmds: &[LineCommand]) -> Vec<String> {
    cmds.iter().filter_map(|c| if let LineCommand::Send(t) = c { Some(t.clone()) } else { None }).collect()
}

#[test]
fn the_web_signatures_verify_under_the_core() {
    let d = doc();
    let identity = account::public_from_jwk(&d["identity"]["publicJwk"]).unwrap();
    let session = account::public_from_jwk(&d["sessionKey"]["publicJwk"]).unwrap();
    assert_eq!(account::device_id(&identity), s(&d, &["identity", "deviceId"]));
    let join: Value = serde_json::from_str(s(&d, &["mux", "join"])).unwrap();
    assert!(account::verify_data(&identity, join["signature"].as_str().unwrap(), s(&d, &["mux", "sessionSigned"])));
    assert!(account::verify_data(&session, join["binding"].as_str().unwrap(), s(&d, &["mux", "bindingSigned"])));
    assert!(account::verify_data(&session, s(&d, &["auth", "proof", "binding"]), s(&d, &["auth", "bindingSigned"])));
    // The core's own builders of the signed strings say the same.
    let ts = join["timestamp"].as_str().unwrap();
    assert_eq!(account::session_proof_data(s(&d, &["identity", "deviceId"]), &session, ts), s(&d, &["mux", "sessionSigned"]));
    assert_eq!(account::line_binding_data(s(&d, &["identity", "deviceId"]), s(&d, &["mux", "nonce"]), LinePurpose::Join, ""), s(&d, &["mux", "bindingSigned"]));
    assert_eq!(
        account::line_binding_data(s(&d, &["identity", "deviceId"]), s(&d, &["auth", "nonce"]), LinePurpose::Auth, s(&d, &["auth", "frameKey"])),
        s(&d, &["auth", "bindingSigned"])
    );
    // And the server's reader (`verifyLineSessionProof`, in the core) takes both frames.
    let now = d["nowMs"].as_f64().unwrap();
    assert!(LineProof::from_value(&join).unwrap().verify(s(&d, &["mux", "nonce"]), LinePurpose::Join, "", now));
    assert!(LineProof::from_value(&d["auth"]["proof"]).unwrap().verify(s(&d, &["auth", "nonce"]), LinePurpose::Auth, s(&d, &["auth", "frameKey"]), now));
}

#[test]
fn the_mux_line_sends_the_webs_bytes() {
    let d = doc();
    let now = d["nowMs"].as_i64().unwrap();
    let room = s(&d, &["room"]);
    let k = kit(&d);
    let mut l = SignalLine::new_with(Mode::Mux, k.prover.clone(), entropy(&d));
    assert_eq!(l.join_room(now, room), vec![LineCommand::Open]);
    // 1: the line opens → the nonce is asked
    let out = l.handle(now, LineEvent::Opened);
    assert_eq!(sent(&out), vec![s(&d, &["mux", "challengeRequest"]).to_string()]);
    // 2: the server's nonce → the proving join
    let out = l.handle(now, LineEvent::Text(format!("{{\"type\":\"auth_challenge\",\"nonce\":\"{}\"}}", s(&d, &["mux", "nonce"]))));
    assert_eq!(sent(&out), vec![s(&d, &["mux", "join"]).to_string()]);
    assert_eq!(*k.id_asked.lock().unwrap(), vec![s(&d, &["mux", "sessionSigned"]).to_string()]);
    assert_eq!(*k.session_asked.lock().unwrap(), vec![s(&d, &["mux", "bindingSigned"]).to_string()]);
    l.handle(now, LineEvent::Text(format!("{{\"type\":\"joined\",\"room\":\"{room}\",\"peers\":1}}")));
    // 3: sendToRoom — the caller's object as JSON.stringify writes it, then `room`
    let offer_js = "{\"type\":\"offer\",\"sdp\":\"v=0 vector\"}";
    let out = l.send_to_room(now, room, offer_js).unwrap();
    assert_eq!(sent(&out), vec![s(&d, &["mux", "roomFrame"]).to_string()]);
    // 4: leaveRoom
    let out = l.leave_room(now, room);
    assert_eq!(sent(&out), vec![s(&d, &["mux", "leave"]).to_string()]);
    assert_eq!(out.last(), Some(&LineCommand::Close), "the last room gone closes the mux line");
}

#[test]
fn the_auth_proof_is_the_webs_object() {
    let d = doc();
    let now = d["nowMs"].as_i64().unwrap();
    let k = kit(&d);
    // The mux join first signs the session (as in the writer); the auth proof reuses it.
    let p = k.prover.lock().unwrap().proof(now, s(&d, &["mux", "nonce"]), LinePurpose::Join, "").unwrap();
    assert_eq!(p.timestamp, now.to_string());
    let p = k.prover.lock().unwrap().proof(now, s(&d, &["auth", "nonce"]), LinePurpose::Auth, s(&d, &["auth", "frameKey"])).unwrap();
    assert_eq!(frames::proof_json(&p), s(&d, &["auth", "proofJson"]));
    assert_eq!(k.id_asked.lock().unwrap().len(), 1, "one identity signature for both lines (one touch per four minutes)");
}

fn login_fields(d: &Value, desktop: bool, seal: bool) -> LoginFields {
    let f = &d["auth"]["loginFields"];
    let kv = |k: &str| (k.to_string(), f[k].clone());
    LoginFields {
        before_key: vec![kv("displayName")],
        after_key: vec![kv("fsk_stufe"), kv("watchIds"), kv("watchSpaces"), kv("hideOnlineStatus")],
        tail: if seal { vec![kv("sealCert")] } else { vec![] },
        client_type: desktop.then(|| "aregoland-desktop".to_string()),
    }
}

#[test]
fn the_login_line_sends_the_webs_auth_and_join() {
    let d = doc();
    let now = d["nowMs"].as_i64().unwrap();
    let inbox = format!("inbox:{}", s(&d, &["identity", "deviceId"]));
    for (desktop, seal, key) in [(false, false, "frame"), (true, true, "desktopFrame")] {
        let k = kit(&d);
        let mut l = SignalLine::new_with(Mode::Login(login_fields(&d, desktop, seal)), k.prover.clone(), entropy(&d));
        l.join_room(now, &inbox);
        assert_eq!(l.start(now), vec![LineCommand::Open]);
        let out = l.handle(now, LineEvent::Opened);
        assert_eq!(sent(&out), vec![s(&d, &["auth", "challengeRequest"]).to_string()]);
        let out = l.handle(now, LineEvent::Text(format!("{{\"type\":\"auth_challenge\",\"nonce\":\"{}\"}}", s(&d, &["auth", "nonce"]))));
        assert_eq!(sent(&out), vec![s(&d, &["auth", key]).to_string(), s(&d, &["auth", "inboxJoin"]).to_string()], "{key}");
        assert_eq!(l.frame_key(), Some(s(&d, &["auth", "frameKey"])));
    }
}

#[test]
fn the_frame_builders_match_the_vector_one_by_one() {
    let d = doc();
    let join: Value = serde_json::from_str(s(&d, &["mux", "join"])).unwrap();
    assert_eq!(frames::CHALLENGE_REQUEST, s(&d, &["mux", "challengeRequest"]));
    assert_eq!(frames::leave(s(&d, &["room"])), s(&d, &["mux", "leave"]));
    // Without a proof the join is the web's head of the same frame, closed (P14).
    let bare = frames::join(s(&d, &["room"]), join["selfId"].as_str().unwrap(), None);
    assert!(s(&d, &["mux", "join"]).starts_with(bare.trim_end_matches('}')));
    assert_eq!(frames::to_room("{\"type\":\"offer\",\"sdp\":\"v=0 vector\"}", s(&d, &["room"])).unwrap(), s(&d, &["mux", "roomFrame"]));
    assert_eq!(frames::join_plain(&format!("inbox:{}", s(&d, &["identity", "deviceId"]))), s(&d, &["auth", "inboxJoin"]));
}
