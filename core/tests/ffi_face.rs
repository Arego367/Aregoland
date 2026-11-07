//! The native apps' face (N2 bindings, 3997; card 0.133): `ffi::AppCore`, the
//! object UniFFI hands to Kotlin, Swift and C#, called here from Rust the way
//! the generated bindings call it. It replays the bindings smoke table
//! (`native/shared/bindings/smoke.tsv`, the same rows every language's smoke
//! replays — `bindings_smoke.rs` proves the rows on the app model itself)
//! and holds what only the face promises: every action is told to the
//! listeners, outside the core's lock (a listener that reads inside its
//! notice does not wait on itself), once per card; the three faults arrive
//! typed; the profile file and its seal key are what open it again.

use std::sync::{Arc, Mutex, OnceLock};

use aregoland_core::ffi::{AppCore, ChangeListener, CoreFault};

struct Row {
    line: usize,
    card: u8,
    verb: String,
    input: String,
    must: String,
}

fn rows() -> Vec<Row> {
    let p = format!("{}/../native/shared/bindings/smoke.tsv", env!("CARGO_MANIFEST_DIR"));
    std::fs::read_to_string(p)
        .unwrap()
        .lines()
        .enumerate()
        .filter(|(_, l)| !l.trim().is_empty() && !l.starts_with('#'))
        .map(|(i, l)| {
            let f: Vec<&str> = l.split('\t').collect();
            assert_eq!(f.len(), 4, "smoke.tsv line {}", i + 1);
            Row { line: i + 1, card: f[0].parse().unwrap(), verb: f[1].into(), input: f[2].into(), must: f[3].into() }
        })
        .collect()
}

/// Hears every notice and reads the card inside it.
struct Heard {
    cards: Mutex<Vec<u8>>,
    core: OnceLock<Arc<AppCore>>,
}

/// What the face holds of it.
struct Ear(Arc<Heard>);

impl ChangeListener for Ear {
    fn changed(&self, card: u8) {
        self.0.cards.lock().unwrap().push(card);
        if let Some(core) = self.0.core.get() {
            core.read(card).expect("a listener reads inside its notice");
        }
    }
}

struct Temp(std::path::PathBuf);
impl Drop for Temp {
    fn drop(&mut self) {
        for ext in ["", "-wal", "-shm", "-journal"] {
            let _ = std::fs::remove_file(format!("{}{ext}", self.0.display()));
        }
    }
}

const KEY: [u8; 32] = [0x5a; 32];

fn check(core: &AppCore, r: &Row, phase: &str) {
    if r.must == "-" {
        return;
    }
    let seen = if r.verb == "act" { core.read(r.card).unwrap() } else { core.query(r.card, r.input.clone()).unwrap() };
    assert!(seen.contains(&r.must), "{phase}, line {}, card {}: `{}` not in {seen}", r.line, r.card, r.must);
}

#[test]
fn the_smoke_table_replays_through_the_face_and_survives_a_reopen() {
    let file = Temp(std::env::temp_dir().join(format!("ffi-face-{}-{}.db", std::process::id(), line!())));
    let path = file.0.to_string_lossy().into_owned();
    let table = rows();

    let core = AppCore::open(path.clone(), KEY.to_vec(), "test".into()).unwrap();
    let carried = core.cards();
    for r in &table {
        assert!(carried.contains(&r.card), "the core does not carry card {}", r.card);
    }
    let heard = Arc::new(Heard { cards: Mutex::default(), core: OnceLock::new() });
    let _ = heard.core.set(core.clone());
    let id = core.subscribe(Box::new(Ear(heard.clone())));

    for r in &table {
        match r.verb.as_str() {
            "act" => {
                heard.cards.lock().unwrap().clear();
                core.act(r.card, r.input.clone()).unwrap_or_else(|e| panic!("line {}: {e}", r.line));
                assert_eq!(*heard.cards.lock().unwrap(), vec![r.card], "line {}: told once, this card", r.line);
            }
            "query" => {}
            v => panic!("line {}: verb {v}", r.line),
        }
        check(&core, r, "first open");
    }

    core.unsubscribe(id);
    heard.cards.lock().unwrap().clear();
    let first = table.iter().find(|r| r.verb == "act").unwrap();
    core.act(first.card, first.input.clone()).unwrap();
    assert!(heard.cards.lock().unwrap().is_empty(), "an unsubscribed listener heard");

    // The listener holds the core; dropping both closes the profile.
    drop(heard);
    drop(core);

    let again = AppCore::open(path, KEY.to_vec(), "test".into()).unwrap();
    for r in &table {
        check(&again, r, "after reopening");
    }
}

#[test]
fn faults_arrive_typed() {
    let file = Temp(std::env::temp_dir().join(format!("ffi-face-{}-{}.db", std::process::id(), line!())));
    let path = file.0.to_string_lossy().into_owned();

    assert!(matches!(AppCore::open(path.clone(), vec![0; 31], "test".into()), Err(CoreFault::Format { .. })));
    assert!(matches!(AppCore::open(path.clone(), KEY.to_vec(), "moon".into()), Err(CoreFault::Format { .. })));
    let core = AppCore::open(path.clone(), KEY.to_vec(), "test".into()).unwrap();
    assert!(matches!(core.read(1), Err(CoreFault::Format { .. })), "card 1 is the table of contents");
    assert!(matches!(core.act(3, "not json".into()), Err(CoreFault::Format { .. })));
    assert!(matches!(core.act(3, r#"{"nothing":{}}"#.into()), Err(CoreFault::Format { .. })));
    assert!(matches!(core.query(9, r#"{"prices":{"q":"noSuchQuestion"}}"#.into()), Err(CoreFault::Format { .. } | CoreFault::Refused { .. })));
    core.act(3, r#"{"start":{"op":"save","screen":"calendar"}}"#.into()).unwrap();
    drop(core);

    // Another seal key does not open what the first one sealed.
    let other = AppCore::open(path, vec![0x11; 32], "test".into()).unwrap();
    let read = other.read(3);
    assert!(
        matches!(read, Err(CoreFault::Store { .. })) || !read.as_deref().unwrap_or("").contains(r#""saved":"calendar""#),
        "a foreign seal key read the profile: {read:?}"
    );
}
