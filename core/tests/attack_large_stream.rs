//! Attacks on large-file streaming (3835aj, card 10 10.59): whether a
//! player's `Range` header can read outside the file or pull the whole file
//! into one answer, and whether the running hash that binds a large file to
//! its record and the house's seal can be bent by how the pieces are cut or
//! read twice. The pieces and the answer lines are the web's; these are the
//! core's decisions around them.

use aregoland_core::cards::cloud::stream::{chunks_for_range, head_plan, native_plan, parse_range, Range, Sha256Stream, MAX_RANGE_SPAN_BYTES};
use aregoland_core::jsv::jv::Jv;

const MIB: f64 = 1024.0 * 1024.0;

fn h(s: &str) -> Jv {
    Jv::s(s)
}

#[test]
fn a_range_never_reads_outside_the_file() {
    let size = 10_000.0;
    for bent in ["bytes=10000-", "bytes=99999999999-", "bytes=-0", "bytes=5-3"] {
        assert_eq!(parse_range(Some(&h(bent)), size), Range::Unsatisfiable, "{bent}");
    }
    // An end past the file is cut at its last byte; a tail longer than the file starts at 0.
    assert_eq!(parse_range(Some(&h("bytes=0-99999999")), size), Range::Span { start: 0.0, end: 9999.0 });
    assert_eq!(parse_range(Some(&h("bytes=-99999999")), size), Range::Span { start: 0.0, end: 9999.0 });
    // Signs, exponents, lists and other units are no range at all.
    for bent in ["bytes=-5-", "bytes=1e3-", "bytes=+1-2", "bytes=0-1,5-6", "items=0-1", "bytes=0x10-"] {
        assert_eq!(parse_range(Some(&h(bent)), size), Range::None, "{bent}");
    }
    // Whatever range is asked, no piece lies past the last one and no byte past its piece.
    for (s, e) in [(-5.0, 3.0), (9_000.0, 1e18), (1e18, 1e18), (7.0, 2.0)] {
        for (index, from, to) in chunks_for_range(s, e, 4096.0, size) {
            assert!(index >= 0.0 && index <= (size / 4096.0).floor(), "piece {index} for {s}-{e}");
            assert!(from >= 0.0 && from <= to && to < 4096.0, "bytes {from}-{to} for {s}-{e}");
            assert!(index * 4096.0 + to < size, "past the file for {s}-{e}");
        }
    }
}

#[test]
fn no_answer_pulls_a_large_file_into_memory_at_once() {
    for size in [64.0 * MIB + 1.0, 2048.0 * MIB] {
        for header in [None, Some(h("bytes=0-")), Some(h("bytes=-999999999999"))] {
            let (_, start, end) = native_plan(header.as_ref(), size).unwrap();
            assert!(end - start + 1.0 <= MAX_RANGE_SPAN_BYTES, "native {header:?} of {size}");
            let (_, a, _, span) = head_plan(header.as_ref(), size).unwrap();
            assert!(span - a + 1.0 <= MAX_RANGE_SPAN_BYTES, "head {header:?} of {size}");
        }
    }
}

#[test]
fn the_running_hash_cannot_be_bent() {
    let bytes: Vec<u8> = (0..10_000u32).map(|i| (i * 7 % 256) as u8).collect();
    let whole = {
        let mut s = Sha256Stream::default();
        s.update(&bytes).unwrap();
        s.digest_hex().unwrap()
    };
    // The cut of the pieces never changes the value.
    for cut in [1usize, 55, 56, 63, 64, 65, 4096] {
        let mut s = Sha256Stream::default();
        for piece in bytes.chunks(cut) {
            s.update(piece).unwrap();
        }
        assert_eq!(s.digest_hex().unwrap(), whole, "pieces of {cut}");
    }
    // One byte more or one byte changed does.
    let mut longer = Sha256Stream::default();
    longer.update(&bytes).unwrap();
    longer.update(&[0]).unwrap();
    assert_ne!(longer.digest_hex().unwrap(), whole);
    // A spent hasher gives no second value and takes no more bytes.
    let mut s = Sha256Stream::default();
    s.update(&bytes).unwrap();
    s.digest_hex().unwrap();
    assert!(s.digest_hex().is_err());
    assert!(s.update(&bytes).is_err());
}
