//! Attacks on the test mode's rules (card 0.130, 3642bl). A test device
//! answers what a partner device sends — and a chat can carry anything: a
//! person's message, a quoted test text, a forged receipt, look-alike
//! characters. The readers must take ONLY the exact forms, so a person's
//! message is never answered by a test device and a person's house is never
//! cleared as a test house; and a question of the wrong shape is refused,
//! never guessed.

use aregoland_core::jsv::jv::{u16s, Jv};
use aregoland_core::testmode::rules::{announce_action, call_busy, note_waiting, AnnounceAction, BusyFacts, OwnCall, Waiting};
use aregoland_core::testmode::text::{
    is_test_house_name, read_house_invite_text, read_test_file_name, read_test_text, read_trail_text, receipt_text, test_text,
};
use aregoland_core::testmode::TestMode;
use aregoland_core::viewmodel::CoreError;

fn u(s: &str) -> Vec<u16> {
    u16s(s)
}

#[test]
fn a_test_text_inside_a_message_is_no_test_text() {
    for hostile in [
        "Schau mal: [Testlauf] chat.text abcd1234",
        "[Testlauf] chat.text abcd1234\n[Testlauf] chat.text efgh5678",
        "[Testlauf] chat.text abcd1234 und noch was",
        "> [Testlauf] chat.text abcd1234",
        "[Testlauf] chat.text abcd1234\u{0}",
        "[Testlauf]\tchat.text abcd1234",
        "[Testlauf] chat.text\u{200b} abcd1234",
        "[Testlauf] chat.text abcd1234\u{200b}",
        "[Testlauf ] chat.text abcd1234",
        "[TESTLAUF] chat.text abcd1234",
    ] {
        assert_eq!(read_test_text(&u(hostile)), None, "{hostile:?} read as a test text");
    }
    // Only the trimmed whole message, as JavaScript's trim takes it.
    assert!(read_test_text(&u(" \u{feff}[Testlauf] chat.text abcd1234\u{2029} ")).is_some());
}

#[test]
fn look_alike_and_broken_nonces_are_refused() {
    for nonce in [
        "abc",                // too short
        "abcdefghijklmnopq",  // 17
        "ABCD1234",           // capitals
        "аbcd1234",           // Cyrillic а
        "abcd１２３４",       // full-width digits
        "abcd-123",           // a dash
        "abcd_123",
        "ab cd123",
    ] {
        let text = format!("[Testlauf] chat.text {nonce}");
        assert_eq!(read_test_text(&u(&text)), None, "{nonce:?} taken as a nonce");
        let file = format!("testlauf-media.picture-{nonce}.png");
        assert_eq!(read_test_file_name(Some(&u(&file))), None, "{nonce:?} taken in a file name");
        let house = format!("Testlauf-Haus {nonce}");
        assert!(!is_test_house_name(Some(&u(&house))), "{nonce:?} makes a test house");
    }
    // Half a surrogate pair (a cut text) is no nonce character either.
    let mut lone = u("[Testlauf] chat.text abcd");
    lone.push(0xD800);
    assert_eq!(read_test_text(&lone), None);
}

#[test]
fn a_receipt_is_no_request_and_names_only_its_nonce() {
    let receipt = receipt_text(&u("abcd1234"));
    assert_eq!(read_test_text(&receipt), None, "a receipt read as a request would be answered in a loop");
    // A forged receipt for another nonce is another text.
    assert_ne!(receipt, receipt_text(&u("abcd12345")));
    // A test text of the trail answer does not read as the callee's trail.
    assert_eq!(read_trail_text(&test_text(&u("calls.trail"), &u("abcd1234")), &u("abcd1234")), None);
    // The trail for one nonce is not the trail for a nonce it starts with.
    assert_eq!(read_trail_text(&u("[Testlauf-Spur] abcd12345 gesehen"), &u("abcd1234")), None);
    assert_eq!(read_trail_text(&u("[Testlauf-Spur] abcd1234 gesehen"), &u("abcd")), None);
}

#[test]
fn a_persons_house_is_never_a_test_house_and_no_code_smuggles_in() {
    for name in ["Familie", "Testlauf-Haus", "Testlauf-Haus ", "testlauf-haus abcd1234", "Testlauf-Haus abcd1234 ", "Testlauf-Haus abcd1234\n", "XTestlauf-Haus abcd1234"] {
        assert!(!is_test_house_name(Some(&u(name))), "{name:?} cleared as a test house");
    }
    assert!(!is_test_house_name(None));
    for invite in [
        "[Testlauf-Haus] abcd1234 ABCD2345; rm",
        "[Testlauf-Haus] abcd1234 ABCD2345\nhttps://evil.example",
        "[Testlauf-Haus] abcd1234 ABCDÄ234",
        "[Testlauf-Haus] abcd1234 ABCD0O1I",
        "[Testlauf-Haus] abcd1234 https://x",
        "[Testlauf-Haus] abcd1234 QR",
        "[Testlauf-Haus] abcd1234",
        "[Testlauf-Haus]  abcd1234 ABCD2345",
    ] {
        assert_eq!(read_house_invite_text(&u(invite)), None, "{invite:?} taken as an invitation");
    }
}

fn ask(q: &str) -> Result<String, CoreError> {
    TestMode.query_text(q)
}

#[test]
fn questions_of_the_wrong_shape_are_refused_never_guessed() {
    for q in [
        r#"{"q":"readTestText","text":"[Testlauf] chat.text abcd1234","answer":true}"#,
        r#"{"q":"readTestText"}"#,
        r#"{"q":"readTestText","text":5}"#,
        r#"{"q":"answerEverything"}"#,
        r#"{"text":"[Testlauf] chat.text abcd1234"}"#,
        r#"["readTestText"]"#,
        r#"{"q":"callBusy","own":"hacking","target":null,"myId":"a","from":"b","armed":[],"now":1}"#,
        r#"{"q":"callBusy","own":null,"target":null,"myId":"a","from":"b","armed":[["x"]],"now":1}"#,
        r#"{"q":"callBusy","own":null,"target":null,"myId":"a","from":"b","armed":[],"now":"soon"}"#,
        r#"{"q":"capabilities","probe":{"videoInputs":1,"audioInputs":1,"root":true}}"#,
        r#"{"q":"announceGaveUpText","role":"kind","minutes":3,"waits":{"partnerBusy":1,"partnerPaused":0,"armedHere":0,"inCallHere":0,"hiddenHere":0,"unanswered":0,"x":1}}"#,
        r#"{"q":"noteWaiting","line":[["x",1]],"from":"x","now":1}"#,
        r#"{"q":"announceAction","nonce":"n1","mine":["x"],"now":1,"force":"answer"}"#,
        r#"{"q":"announceAction","nonce":"n1","mine":"[Testlauf-Quittung] n1","now":1}"#,
        r#"{"q":"liftOf","sections":["4.41"],"touched":{"4.41":1},"pageLoadedAt":2}"#,
        r#"{"q":"liftOf","sections":["4.41"],"touched":[["4.41"]],"pageLoadedAt":2}"#,
        r#"{"q":"roundQueue","catalog":[{"id":"a","category":"chat","needs":[],"sections":[],"weight":9}],"caps":[],"touched":[],"pageLoadedAt":1,"now":1}"#,
        r#"{"q":"roundQueue","catalog":[],"caps":[],"touched":[],"pageLoadedAt":1}"#,
        "not json",
    ] {
        assert!(matches!(ask(q), Err(CoreError::Format(_))), "{q} was not refused");
    }
    // Deep nesting is refused, not a crash.
    let deep = format!(r#"{{"q":"readTestText","text":"x","z":{}{}}}"#, "[".repeat(5000), "]".repeat(5000));
    assert!(ask(&deep).is_err());
    // A huge partner message is read (and refused as a test text) without trouble.
    let huge = Jv::Str(u(&format!("[Testlauf] chat.text {}", "a".repeat(200_000)))).text();
    assert_eq!(ask(&format!(r#"{{"q":"readTestText","text":{huge}}}"#)).unwrap(), "null");
}

fn facts(from: &str) -> BusyFacts {
    BusyFacts { my_id: u("kind"), from: u(from), now: 1_000_000.0, ..BusyFacts::default() }
}

#[test]
fn a_caller_cannot_jump_the_line() {
    // Its own announcement armed here does not make it busy for itself …
    let mut f = facts("freund");
    f.armed = vec![(u("freund"), 2_000_000.0)];
    assert!(!call_busy(&f));
    // … but another partner's does, while due.
    f.armed = vec![(u("oma"), 1_000_001.0)];
    assert!(call_busy(&f));
    f.armed = vec![(u("oma"), 1_000_000.0)];
    assert!(!call_busy(&f), "an announcement due exactly now is over");
    // A newcomer waits behind one that waited longer.
    let mut line = Vec::new();
    note_waiting(&mut line, &u("oma"), 960_000.0);
    note_waiting(&mut line, &u("freund"), 970_000.0);
    let mut f = facts("freund");
    f.waiting = line.clone();
    assert!(call_busy(&f), "the later one jumped the line");
    let mut f = facts("oma");
    f.waiting = line.clone();
    assert!(!call_busy(&f), "the first in line did not get its turn");
    // Asking again keeps the place, it does not buy a better one.
    note_waiting(&mut line, &u("freund"), 990_000.0);
    assert_eq!(line[1], (u("freund"), Waiting { since: 970_000.0, last: 990_000.0 }));
    // One that gave up (silent past the patience) leaves the line.
    note_waiting(&mut line, &u("neu"), 990_000.0 + 90_001.0);
    assert_eq!(line.iter().map(|(p, _)| String::from_utf16_lossy(p)).collect::<Vec<_>>(), ["neu"]);
    // Both announcing at once: exactly one side takes the other's call.
    let mut a = BusyFacts { own: Some(OwnCall::Announcing), target: Some(u("b")), my_id: u("a"), from: u("b"), now: 1.0, ..BusyFacts::default() };
    let b = BusyFacts { own: Some(OwnCall::Announcing), target: Some(u("a")), my_id: u("b"), from: u("a"), now: 1.0, ..BusyFacts::default() };
    assert_ne!(call_busy(&a), call_busy(&b));
    // Paused, hidden or serving: busy, whoever asks.
    a.own = None;
    for set in [|f: &mut BusyFacts| f.paused = true, |f: &mut BusyFacts| f.hidden = true, |f: &mut BusyFacts| f.serving = true] {
        let mut f = a.clone();
        set(&mut f);
        assert!(call_busy(&f));
    }
}

#[test]
fn a_restarted_partner_half_answers_no_stale_announcement() {
    let now = 1_000_000.0;
    let receipt = |n: &str| receipt_text(&u(n));
    // Its caller gave up after 90 s: no „besetzt“ burst, no arming for a call that never comes.
    assert_eq!(announce_action(&u("n1"), Some(now - 90_001.0), &[], now), AnnounceAction::Skip);
    assert_eq!(announce_action(&u("n1"), Some(now - 90_001.0), &[receipt("n1")], now), AnnounceAction::Skip);
    assert_eq!(announce_action(&u("n1"), None, &[], now), AnnounceAction::Skip);
    assert_eq!(announce_action(&u("n1"), Some(f64::NAN), &[], now), AnnounceAction::Skip);
    // A receipt for another nonce, or one padded with spaces, is no receipt for this one.
    let padded = [u(" "), receipt("n1")].concat();
    assert_eq!(announce_action(&u("n1"), Some(now - 5_000.0), &[receipt("n2"), padded], now), AnnounceAction::Answer);
    // Answered busy before: the caller asks again under a new nonce — left alone.
    let busy = receipt_text(&aregoland_core::testmode::text::busy_nonce(&u("n1")));
    assert_eq!(announce_action(&u("n1"), Some(now - 5_000.0), &[busy], now), AnnounceAction::Skip);
    // A paused receipt alone is no answer: the busy one follows it.
    let paused = receipt_text(&aregoland_core::testmode::text::paused_nonce(&u("n1")));
    assert_eq!(announce_action(&u("n1"), Some(now - 5_000.0), &[paused], now), AnnounceAction::Answer);
}
