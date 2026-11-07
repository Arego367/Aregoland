//! The bindings smoke table, replayed against the core itself (task 3997,
//! N2 bindings). `native/shared/bindings/smoke.tsv` is the one list the
//! bindings smokes of every language (Kotlin, Swift, C#) replay through their
//! generated `AppModel`; this test proves every row of it right here first:
//!
//! * every card of [`Card::ALL`] has at least one row;
//! * on a fresh, empty profile no row's proof is there yet — an `act` row's
//!   substring is absent from `read(card)`, a proof query's (a `query` row
//!   after an `act` row of its card) from the query's answer;
//! * replayed in order, every `act` succeeds and its substring shows in
//!   `read(card)`, every `query` answers with its substring in it;
//! * the effects are written to the profile store: after the model is dropped
//!   and the same SQLite file is opened by a new model, every `act` row's
//!   substring is still in `read(card)` and every `query` row still answers
//!   with its substring.
//!
//! An `act` row whose must-contain is `-` proves nothing through `read` (its
//! card reads no stored state); the `query` row after it is its proof.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use aregoland_core::store::sqlite::SqliteStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::Value;

const KEY: [u8; 32] = [0x39; 32];

#[derive(Debug)]
struct Row {
    line: usize,
    card: Card,
    act: bool,
    input: Value,
    must: Option<String>,
    /// A `query` row after an `act` row of its card: absent before the acts.
    proof: bool,
}

impl Row {
    fn name(&self) -> String {
        format!("card {} line {} ({} {})", self.card.number(), self.line, if self.act { "act" } else { "query" }, self.input)
    }
}

fn table() -> Vec<Row> {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../native/shared/bindings/smoke.tsv");
    let text = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
    let mut rows: Vec<Row> = Vec::new();
    for (i, raw) in text.lines().enumerate() {
        let line = i + 1;
        if raw.trim().is_empty() || raw.starts_with('#') {
            continue;
        }
        let cols: Vec<&str> = raw.split('\t').collect();
        assert_eq!(cols.len(), 4, "line {line}: four tab-separated columns expected, got {}", cols.len());
        let n: u8 = cols[0].parse().unwrap_or_else(|_| panic!("line {line}: card `{}` is no number", cols[0]));
        let card = Card::ALL.iter().copied().find(|c| c.number() == n).unwrap_or_else(|| panic!("line {line}: no card {n}"));
        let act = match cols[1] {
            "act" => true,
            "query" => false,
            other => panic!("line {line}: verb `{other}` is neither act nor query"),
        };
        let input: Value = serde_json::from_str(cols[2]).unwrap_or_else(|e| panic!("line {line}: input is no JSON: {e}"));
        assert_eq!(input.to_string(), cols[2], "line {line}: input is not compact JSON with sorted keys");
        let must = match cols[3] {
            "-" if act => None,
            "" => panic!("line {line}: empty must-contain"),
            s => Some(s.to_owned()),
        };
        let proof = !act && rows.iter().any(|r| r.act && r.card == card);
        rows.push(Row { line, card, act, input, must, proof });
    }
    for r in &rows {
        if r.act && r.must.is_none() {
            assert!(
                rows.iter().any(|q| q.proof && q.card == r.card && q.line > r.line),
                "{}: an act without must-contain needs a proof query after it",
                r.name()
            );
        }
    }
    rows
}

fn open(path: &Path) -> AppModel {
    let store = SqliteStore::open(path, &KEY).unwrap_or_else(|e| panic!("open {}: {e:?}", path.display()));
    AppModel::new(Context { store: Arc::new(store), world: World::Test, changes: Changes::new(), clock: Clock::system() })
}

fn read(m: &AppModel, r: &Row) -> String {
    m.read(r.card).unwrap_or_else(|e| panic!("{}: read failed: {e:?}", r.name())).to_string()
}

fn query(m: &AppModel, r: &Row) -> String {
    m.query(r.card, r.input.clone()).unwrap_or_else(|e| panic!("{}: query failed: {e:?}", r.name())).to_string()
}

struct TempFile(PathBuf);

impl Drop for TempFile {
    fn drop(&mut self) {
        for ext in ["", "-wal", "-shm", "-journal"] {
            let _ = std::fs::remove_file(format!("{}{ext}", self.0.display()));
        }
    }
}

#[test]
fn smoke_table_replays_and_persists() {
    let rows = table();
    for c in Card::ALL {
        assert!(rows.iter().any(|r| r.card == *c), "card {} ({c:?}) has no row in smoke.tsv", c.number());
    }
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
    let file = TempFile(std::env::temp_dir().join(format!("aregoland-bindings-smoke-{}-{nanos}.db", std::process::id())));

    let mut m = open(&file.0);
    // Nothing proven yet on the empty profile.
    for r in &rows {
        match (&r.must, r.act, r.proof) {
            (Some(s), true, _) => assert!(!read(&m, r).contains(s.as_str()), "{}: `{s}` already in read before the action", r.name()),
            (Some(s), false, true) => assert!(!query(&m, r).contains(s.as_str()), "{}: `{s}` already answered before the action", r.name()),
            _ => {}
        }
    }
    // The replay, in order.
    for r in &rows {
        if r.act {
            m.act(r.card, r.input.clone()).unwrap_or_else(|e| panic!("{}: act failed: {e:?}", r.name()));
            if let Some(s) = &r.must {
                let got = read(&m, r);
                assert!(got.contains(s.as_str()), "{}: `{s}` not in read after the action: {got}", r.name());
            }
        } else {
            let s = r.must.as_deref().unwrap();
            let got = query(&m, r);
            assert!(got.contains(s), "{}: `{s}` not in the answer: {got}", r.name());
        }
    }
    drop(m);

    // The same file, a new model: everything written is still there.
    let m = open(&file.0);
    for r in &rows {
        let Some(s) = r.must.as_deref() else { continue };
        let got = if r.act { read(&m, r) } else { query(&m, r) };
        assert!(got.contains(s), "{}: `{s}` gone after reopening the profile: {got}", r.name());
    }
}
