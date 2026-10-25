//! The 1:1 line's receive rules against the web app's own answers
//! (`p2p-receive.json`, N2 step "P2P and calls", third part): how a frame is
//! read, whether an ECDH frame may be opened on a line in each state, what an
//! opened frame says, and whole ECDH frames — sealed, on another line,
//! forged, replayed — through the rule and the line key.
//!
//! The file holds lone surrogates (`\udxxx`), which serde_json refuses, so it
//! is read with [`Jv`] and compared with sorted members.

use aregoland_core::crypto::{hex, hex_decode, P256Secret};
use aregoland_core::formats::p2p::{self, SessionKey};
use aregoland_core::formats::p2p_receive::{self as rx, LineFrame, LineState, Opened};
use aregoland_core::jsv::jv::{lossy, Jv};

fn vectors() -> Jv {
    let p = format!("{}/../native/shared/generated/vectors/p2p-receive.json", env!("CARGO_MANIFEST_DIR"));
    Jv::parse(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn at<'a>(v: &'a Jv, k: &str) -> &'a Jv {
    v.get(k).unwrap_or_else(|| panic!("no {k} in {}", v.text()))
}

fn s(v: &Jv) -> String {
    lossy(v.as_str().unwrap_or_else(|| panic!("not a string: {}", v.text())))
}

fn list(v: &Jv) -> &[Jv] {
    match v {
        Jv::Arr(a) => a,
        _ => panic!("not a list: {}", v.text()),
    }
}

fn flag(v: &Jv, k: &str) -> bool {
    matches!(v.get(k), Some(Jv::Bool(true)))
}

/// JSON with sorted members, as the file is written.
fn canon(v: &Jv) -> String {
    match v {
        Jv::Obj(o) => {
            let mut members: Vec<(&str, &Jv)> = o.iter().collect();
            members.sort_by(|a, b| a.0.encode_utf16().cmp(b.0.encode_utf16()));
            let inner: Vec<String> = members.iter().map(|(k, v)| format!("{}:{}", Jv::s(k).text(), canon(v))).collect();
            format!("{{{}}}", inner.join(","))
        }
        Jv::Arr(a) => format!("[{}]", a.iter().map(canon).collect::<Vec<_>>().join(",")),
        _ => v.text(),
    }
}

fn parsed(text: &str) -> Jv {
    Jv::parse(text).unwrap_or_else(|| panic!("no JSON: {text}"))
}

/// The web's refusal: its message where it is the rule's own, else "refused".
fn refusal(v: &Jv, rules: &[String]) -> Option<String> {
    let m = v.get("threw")?;
    let m = m.as_str().map(lossy).unwrap_or_default();
    Some(if rules.contains(&m) { m } else { "refused".into() })
}

fn ours(err: &str) -> String {
    if [rx::MALFORMED_OLM, rx::AFTER_SIGNAL, rx::NO_SESSION_KEY, rx::FAIL_CLOSED].contains(&err) { err.into() } else { "refused".into() }
}

fn rules(v: &Jv) -> Vec<String> {
    let r: Vec<String> = list(at(v, "ruleRefusals")).iter().map(s).collect();
    assert_eq!(r, [rx::MALFORMED_OLM, rx::AFTER_SIGNAL, rx::NO_SESSION_KEY, rx::FAIL_CLOSED], "the rule's refusals are worded as the web words them");
    r
}

fn frame_json(f: &LineFrame) -> String {
    match f {
        LineFrame::Olm { olm_type, body, packed } => format!(r#"{{"bodyHex":"{}","kind":"olm","olmType":{olm_type},"packed":{packed}}}"#, hex(body)),
        LineFrame::Signal { frame_type, body } => format!(r#"{{"bodyHex":"{}","frameType":{frame_type},"kind":"signal"}}"#, hex(body)),
        LineFrame::SignalText { outer } | LineFrame::Ecdh { outer } => format!(r#"{{"kind":"{}","outer":{}}}"#, f.kind(), Jv::s(&outer.text()).text()),
    }
}

fn read(raw: &Jv) -> Result<LineFrame, String> {
    match raw.get("text") {
        Some(t) => rx::read_text(&s(t)),
        None => rx::read_binary(&hex_decode(&s(at(raw, "hex"))).unwrap()),
    }
}

fn state(v: &Jv) -> LineState {
    LineState { signal_proven: flag(v, "signalProven"), session_key: flag(v, "sessionKey"), signal_session: flag(v, "signalSession") }
}

fn opened_canon(o: &Opened) -> String {
    canon(&parsed(&o.json()))
}

/// `{noText:true}` in the file is a missing `text`.
fn web_opened(v: &Jv) -> String {
    let mut o = Jv::obj();
    if let Some(t) = v.get("text") {
        o.set("text", t.clone());
    }
    o.set("innerMsg", at(v, "innerMsg").clone());
    assert!(v.get("text").is_some() != flag(v, "noText"), "text or noText: {}", v.text());
    canon(&Jv::Obj(o))
}

#[test]
fn frames_are_read_as_the_web_read_them() {
    let v = vectors();
    let rules = rules(&v);
    for c in list(at(&v, "read")) {
        let label = s(at(c, "label"));
        let want = at(c, "got");
        match (read(at(c, "raw")), refusal(want, &rules)) {
            (Ok(f), None) => assert_eq!(frame_json(&f), canon(want), "read {label}"),
            (Err(e), Some(w)) => assert_eq!(ours(&e), w, "read {label}: refused as {e}"),
            (got, want) => panic!("read {label}: core {got:?}, web {want:?}"),
        }
    }
}

#[test]
fn the_ecdh_gate_answers_as_the_web_did_in_every_line_state() {
    let v = vectors();
    let rules = rules(&v);
    for c in list(at(&v, "gate")) {
        let label = format!("{} {}", s(at(c, "label")), at(c, "state").text());
        let want = at(c, "got");
        match (rx::ecdh_ciphertext(state(at(c, "state")), &parsed(&s(at(c, "outer")))), refusal(want, &rules)) {
            (Ok(ct), None) => assert_eq!(ct, s(at(want, "ct")), "gate {label}"),
            (Err(e), Some(w)) => assert_eq!(e, w, "gate {label}"),
            (got, want) => panic!("gate {label}: core {got:?}, web {want:?}"),
        }
    }
}

#[test]
fn opened_frames_say_what_they_said_on_the_web() {
    let v = vectors();
    let o = at(&v, "opened");
    for c in list(at(o, "packed")) {
        let label = s(at(c, "label"));
        let want = at(c, "got");
        match (rx::opened_packed(&hex_decode(&s(at(c, "hex"))).unwrap()), want.get("threw")) {
            (Ok(got), None) => assert_eq!(opened_canon(&got), web_opened(want), "packed {label}"),
            (Err(_), Some(_)) => {}
            (got, _) => panic!("packed {label}: core {got:?}, web {}", want.text()),
        }
    }
    for c in list(at(o, "olmText")) {
        let got = rx::opened_olm_text(&hex_decode(&s(at(c, "hex"))).unwrap());
        assert_eq!(opened_canon(&got), web_opened(at(c, "got")), "olm text {}", s(at(c, "label")));
    }
    let signal = at(o, "signalText");
    let outer = parsed(&s(at(signal, "outer")));
    for c in list(at(signal, "cases")) {
        let got = rx::opened_signal_text(&s(at(c, "text")), outer.clone());
        assert_eq!(opened_canon(&got), web_opened(at(c, "got")), "signal text {}", s(at(c, "label")));
    }
}

/// `decryptForConn`'s ECDH way on the core: read, gate, open with the line key.
fn receive(key: Option<&SessionKey>, line: LineState, raw: &str) -> Result<Opened, String> {
    let outer = match rx::read_text(raw)? {
        LineFrame::Ecdh { outer } | LineFrame::SignalText { outer } => outer,
        f => return Err(format!("way {}", f.kind())),
    };
    let ct = rx::ecdh_ciphertext(line, &outer)?;
    let text = p2p::decrypt_text(key.ok_or("no key")?, &ct).map_err(|e| e.to_string())?;
    Ok(Opened { text: Some(Jv::s(&text)), inner: outer })
}

#[test]
fn whole_ecdh_frames_open_and_are_refused_as_on_the_web() {
    let v = vectors();
    let rules = rules(&v);
    let e = at(&v, "ecdh");
    let own = P256Secret::from_jwk_d(&s(at(e, "ownD"))).unwrap();
    let peer = p2p::parse_ek_text(&at(e, "peerPublic").text()).unwrap();
    let key = SessionKey::derive(&own, &peer);
    for c in list(at(e, "cases")) {
        let label = s(at(c, "label"));
        let line = state(at(c, "line"));
        let want = at(c, "got");
        let k = if line.session_key { Some(&key) } else { None };
        match (receive(k, line, &s(at(c, "raw"))), refusal(want, &rules)) {
            (Ok(got), None) => assert_eq!(opened_canon(&got), web_opened(want), "ecdh {label}"),
            (Err(err), Some(w)) => assert_eq!(ours(&err), w, "ecdh {label}: refused as {err}"),
            (got, want) => panic!("ecdh {label}: core {got:?}, web {want:?}"),
        }
    }
}
