//! Attack tests for the handover reader (card 0.132, 3642k): a changed
//! segment or part byte, a changed digest, a missing file, a wrong count or
//! size, a truncated index, ids that name files outside `handover/`, garbage
//! and deeply nested JSON, malformed tags. Nothing may import, nothing may
//! panic, and the reader never asks for a path outside the handover's own.

use std::collections::HashMap;

use aregoland_core::crypto::{b64_decode, hex, sha256};
use aregoland_core::formats::handover::{self, HandoverError, HandoverSource, Unopened, Value, INDEX_FILE, MAX_DEPTH};
use serde_json::{json, Value as J};

#[derive(Clone)]
struct Files {
    files: HashMap<String, Vec<u8>>,
    /// Paths that may not open (the OS key refuses).
    refuse: Vec<String>,
}

fn allowed_path(p: &str) -> bool {
    let hex32 = |s: &str| s.len() == 32 && s.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'));
    if p == INDEX_FILE {
        return true;
    }
    if let Some(id) = p.strip_prefix("handover/s/") {
        return hex32(id);
    }
    if let Some(rest) = p.strip_prefix("handover/p/") {
        if let Some((id, n)) = rest.split_once('.') {
            return hex32(id) && !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit());
        }
    }
    false
}

impl HandoverSource for Files {
    fn open(&mut self, path: &str) -> Result<Option<Vec<u8>>, Unopened> {
        assert!(allowed_path(path), "the reader asked for {path:?}");
        if self.refuse.iter().any(|r| r == path) {
            return Err(Unopened);
        }
        Ok(self.files.get(path).cloned())
    }
}

fn base() -> Files {
    let p = format!("{}/../native/shared/generated/vectors/handover.json", env!("CARGO_MANIFEST_DIR"));
    let v: J = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let files = v["filesBase64"].as_object().unwrap().iter().map(|(k, b)| (k.clone(), b64_decode(b.as_str().unwrap()).unwrap())).collect();
    Files { files, refuse: Vec::new() }
}

fn read(f: &Files) -> Result<Option<handover::Handover>, HandoverError> {
    handover::read(&mut f.clone())
}

fn refused(f: &Files) -> HandoverError {
    match read(f) {
        Ok(_) => panic!("it imported"),
        Err(e) => e,
    }
}

fn index(f: &Files) -> J {
    serde_json::from_slice(&f.files[INDEX_FILE]).unwrap()
}

fn set_index(f: &mut Files, j: &J) {
    f.files.insert(INDEX_FILE.into(), serde_json::to_vec(j).unwrap());
}

fn sha(b: &[u8]) -> String {
    hex(&sha256(&[b]))
}

/// Every (store or localStore) entry of the index, as JSON pointers.
fn store_pointers(j: &J) -> Vec<String> {
    let mut out = Vec::new();
    for (d, db) in j["databases"].as_array().unwrap().iter().enumerate() {
        for s in 0..db["stores"].as_array().unwrap().len() {
            out.push(format!("/databases/{d}/stores/{s}"));
        }
    }
    out.push("/localStore".into());
    out
}

fn segment_files(f: &Files) -> Vec<String> {
    let mut v: Vec<String> = f.files.keys().filter(|k| k.starts_with("handover/s/")).cloned().collect();
    v.sort();
    v
}

fn part_files(f: &Files) -> Vec<String> {
    let mut v: Vec<String> = f.files.keys().filter(|k| k.starts_with("handover/p/")).cloned().collect();
    v.sort();
    v
}

/// Writes every segment's bytes/count/digest and every store's count/digest
/// anew from the files as they lie — so that a changed line gets past the
/// digests and reaches the record parser (a writer that lies consistently).
fn fix_digests(f: &mut Files) {
    let mut j = index(f);
    for ptr in store_pointers(&j) {
        let store = j.pointer_mut(&ptr).unwrap();
        let mut all = Vec::new();
        let mut count = 0;
        for seg in store["segments"].as_array_mut().unwrap() {
            let plain = &f.files[&handover::segment_file(seg["id"].as_str().unwrap())];
            let lines = plain.iter().filter(|&&b| b == b'\n').count();
            seg["bytes"] = json!(plain.len());
            seg["count"] = json!(lines);
            seg["digest"] = json!(sha(plain));
            all.extend_from_slice(plain);
            count += lines;
        }
        store["digest"] = json!(sha(&all));
        store["count"] = json!(count);
    }
    set_index(f, &j);
}

/// The first segment of the store "keyed" (one segment, out-of-line keys).
fn keyed_segment(f: &Files) -> String {
    let j = index(f);
    handover::segment_file(j.pointer("/databases/0/stores/1/segments/0/id").unwrap().as_str().unwrap())
}

/// The handover with `line` appended to the store "keyed", digests fixed.
fn with_line(line: &str) -> Files {
    let mut f = base();
    let seg = keyed_segment(&f);
    f.files.get_mut(&seg).unwrap().extend_from_slice(format!("{line}\n").as_bytes());
    fix_digests(&mut f);
    f
}

/// A tiny xorshift: the fuzz loops are the same on every run.
struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }
    fn below(&mut self, n: usize) -> usize {
        (self.next() % n as u64) as usize
    }
}

#[test]
fn the_base_reads() {
    assert!(read(&base()).unwrap().is_some());
    // fix_digests on unchanged files changes nothing that matters.
    let mut f = base();
    fix_digests(&mut f);
    assert!(read(&f).unwrap().is_some());
}

#[test]
fn attack_changed_segment_byte() {
    let f = base();
    for seg in segment_files(&f) {
        let len = f.files[&seg].len();
        for at in [0, 1, len / 2, len - 2, len - 1] {
            let mut g = f.clone();
            g.files.get_mut(&seg).unwrap()[at] ^= 0x01;
            assert_eq!(refused(&g), HandoverError::SegmentDigest(seg.clone()), "{seg} byte {at}");
        }
    }
}

#[test]
fn attack_changed_part_byte() {
    let f = base();
    for part in part_files(&f) {
        let len = f.files[&part].len();
        for at in [0, len / 2, len - 1] {
            let mut g = f.clone();
            g.files.get_mut(&part).unwrap()[at] ^= 0x80;
            assert_eq!(refused(&g), HandoverError::PartDigest(part.clone()), "{part} byte {at}");
        }
    }
}

#[test]
fn attack_changed_digest() {
    let f = base();
    let j = index(&f);
    let flip = |d: &str| format!("{}{}", if d.starts_with('0') { '1' } else { '0' }, &d[1..]);
    for ptr in store_pointers(&j) {
        // A segment's digest.
        for (i, seg) in j.pointer(&format!("{ptr}/segments")).unwrap().as_array().unwrap().iter().enumerate() {
            let mut k = j.clone();
            let p = format!("{ptr}/segments/{i}/digest");
            *k.pointer_mut(&p).unwrap() = json!(flip(k.pointer(&p).unwrap().as_str().unwrap()));
            let mut g = f.clone();
            set_index(&mut g, &k);
            assert_eq!(refused(&g), HandoverError::SegmentDigest(handover::segment_file(seg["id"].as_str().unwrap())));
        }
        // The store's digest.
        let mut k = j.clone();
        let p = format!("{ptr}/digest");
        *k.pointer_mut(&p).unwrap() = json!(flip(k.pointer(&p).unwrap().as_str().unwrap()));
        let mut g = f.clone();
        set_index(&mut g, &k);
        assert!(matches!(refused(&g), HandoverError::StoreDigest(_)), "{ptr}");
    }
    // A part's digest in the index only: the record's ref no longer repeats it.
    for (id, entry) in j["parts"].as_object().unwrap() {
        let mut k = j.clone();
        let old = entry["parts"][0].as_str().unwrap();
        k["parts"][id]["parts"][0] = json!(flip(old));
        let mut g = f.clone();
        set_index(&mut g, &k);
        assert_eq!(refused(&g), HandoverError::PartRef(id.clone()));
        // … in the index and every ref (a consistent lie): the part file no longer holds it.
        let mut g = f.clone();
        set_index(&mut g, &k);
        for seg in segment_files(&g) {
            let text = String::from_utf8(g.files[&seg].clone()).unwrap().replace(old, &flip(old));
            g.files.insert(seg, text.into_bytes());
        }
        fix_digests(&mut g);
        assert_eq!(refused(&g), HandoverError::PartDigest(handover::part_file(id, 0)));
    }
}

#[test]
fn attack_missing_file() {
    let f = base();
    for name in segment_files(&f).into_iter().chain(part_files(&f)) {
        let mut g = f.clone();
        g.files.remove(&name);
        assert_eq!(refused(&g), HandoverError::Missing(name));
    }
    // A file the OS key does not open.
    for name in segment_files(&f).into_iter().chain(part_files(&f)).chain([INDEX_FILE.to_string()]) {
        let mut g = f.clone();
        g.refuse.push(name.clone());
        assert_eq!(refused(&g), HandoverError::Unopened(name));
    }
}

#[test]
fn attack_wrong_count_or_size() {
    let f = base();
    let j = index(&f);
    for ptr in store_pointers(&j) {
        for field in ["count", "bytes"] {
            let mut k = j.clone();
            let p = format!("{ptr}/segments/0/{field}");
            let n = k.pointer(&p).unwrap().as_u64().unwrap();
            *k.pointer_mut(&p).unwrap() = json!(n + 1);
            let mut g = f.clone();
            set_index(&mut g, &k);
            let seg = handover::segment_file(k.pointer(&format!("{ptr}/segments/0/id")).unwrap().as_str().unwrap());
            let want = if field == "count" { HandoverError::SegmentCount(seg) } else { HandoverError::SegmentBytes(seg) };
            assert_eq!(refused(&g), want, "{p}");
        }
        for delta in [1i64, -1] {
            let mut k = j.clone();
            let p = format!("{ptr}/count");
            let n = k.pointer(&p).unwrap().as_i64().unwrap();
            *k.pointer_mut(&p).unwrap() = json!(n + delta);
            let mut g = f.clone();
            set_index(&mut g, &k);
            assert!(matches!(refused(&g), HandoverError::StoreCount(_)), "{p} {delta}");
        }
        // Not a count at all.
        for bad in [json!(-1), json!(1.5), json!("3"), J::Null] {
            let mut k = j.clone();
            *k.pointer_mut(&format!("{ptr}/count")).unwrap() = bad;
            let mut g = f.clone();
            set_index(&mut g, &k);
            assert!(matches!(refused(&g), HandoverError::Index(_)));
        }
    }
    // A segment dropped from a store whose count and digest still name it.
    let mut k = j.clone();
    k.pointer_mut("/databases/0/stores/0/segments").unwrap().as_array_mut().unwrap().pop();
    let mut g = f.clone();
    set_index(&mut g, &k);
    assert!(matches!(refused(&g), HandoverError::StoreCount(_)));
    // A part's size, in the index and every ref alike: the parts do not add up.
    for (id, entry) in j["parts"].as_object().unwrap() {
        let size = entry["size"].as_u64().unwrap();
        for wrong in [size + 1, size - 1] {
            let mut k = j.clone();
            k["parts"][id]["size"] = json!(wrong);
            let mut g = f.clone();
            set_index(&mut g, &k);
            assert_eq!(refused(&g), HandoverError::PartRef(id.clone()));
            for seg in segment_files(&g) {
                let text = String::from_utf8(g.files[&seg].clone()).unwrap();
                let text = text.replace(&format!("{{\"id\":\"{id}\",\"size\":{size},"), &format!("{{\"id\":\"{id}\",\"size\":{wrong},"));
                g.files.insert(seg, text.into_bytes());
            }
            fix_digests(&mut g);
            assert_eq!(refused(&g), HandoverError::PartSize(id.clone()), "{id} size {wrong}");
        }
    }
}

#[test]
fn attack_truncated_index() {
    let f = base();
    let whole = f.files[INDEX_FILE].clone();
    for n in 0..whole.len() {
        let mut g = f.clone();
        g.files.insert(INDEX_FILE.into(), whole[..n].to_vec());
        assert!(read(&g).is_err(), "an index cut at {n} imported");
    }
    // A segment cut short (digests fixed): no newline at its end, or a cut line.
    let seg = keyed_segment(&f);
    let full = f.files[&seg].clone();
    for n in [1, full.len() / 3, full.len() - 1] {
        let mut g = f.clone();
        g.files.insert(seg.clone(), full[..n].to_vec());
        fix_digests(&mut g);
        // The segment no longer ends in a newline.
        assert_eq!(refused(&g), HandoverError::SegmentEnd(seg.clone()), "cut at {n}");
    }
}

#[test]
fn attack_ids_outside_handover() {
    let f = base();
    let j = index(&f);
    for evil in ["../../../etc/passwd", "../index", "/etc/shadow", "0123456789abcdef0123456789ABCDEF", "0123456789abcdef0123456789abcde", "0123456789abcdef0123456789abcdef/..", ""] {
        // As a segment id.
        let mut k = j.clone();
        *k.pointer_mut("/databases/0/stores/0/segments/0/id").unwrap() = json!(evil);
        let mut g = f.clone();
        set_index(&mut g, &k);
        assert_eq!(refused(&g), HandoverError::BadId(evil.into()), "segment {evil}");
        // As a localStore segment id.
        let mut k = j.clone();
        *k.pointer_mut("/localStore/segments/0/id").unwrap() = json!(evil);
        let mut g = f.clone();
        set_index(&mut g, &k);
        assert_eq!(refused(&g), HandoverError::BadId(evil.into()), "localStore segment {evil}");
        // As a part id in the index.
        let mut k = j.clone();
        let parts = k["parts"].as_object_mut().unwrap();
        let first = parts.keys().next().unwrap().clone();
        let entry = parts.remove(&first).unwrap();
        parts.insert(evil.into(), entry);
        let mut g = f.clone();
        set_index(&mut g, &k);
        assert_eq!(refused(&g), HandoverError::BadId(evil.into()), "part {evil}");
        // As a ref's id in a record.
        let g = with_line(&format!(r#"{{"k":"zz","v":{{"$bin":{{"t":"Uint8Array","ref":{{"id":"{evil}","size":1,"parts":[]}}}}}}}}"#));
        assert_eq!(refused(&g), HandoverError::BadId(evil.into()), "ref {evil}");
    }
}

#[test]
fn attack_garbage_json() {
    let f = base();
    let mut rng = Rng(0x9e37_79b9_7f4a_7c15);
    // Garbage as the index.
    for i in 0..3000 {
        let len = rng.below(64);
        let bytes: Vec<u8> = (0..len)
            .map(|_| if i % 2 == 0 { rng.next() as u8 } else { b"{}[]\":,0-1e.tnulfase\\u\x00 "[rng.below(23)] })
            .collect();
        let mut g = f.clone();
        g.files.insert(INDEX_FILE.into(), bytes);
        assert!(read(&g).is_err());
    }
    // Not an object, or no format.
    for text in ["null", "[]", "\"aregoland-handover\"", "{}", "{\"format\":\"aregoland-handover\"}"] {
        let mut g = f.clone();
        g.files.insert(INDEX_FILE.into(), text.as_bytes().to_vec());
        assert!(matches!(refused(&g), HandoverError::Format | HandoverError::Version), "{text}");
    }
    // Garbage lines with the digests fixed: the record parser refuses them.
    for line in ["", "garbage", "{", "{\"k\":1}", "{\"k\":1,\"v\":2,\"x\":3}", "{\"k\":1,\"k\":1}", "{\"k\":\"zz\",\"v\":{\"a\":1,\"a\":2}}", "{\"k\":\"zz\",\"k\":\"zy\"}","[1,2]", "{\"k\":1,\"v\":tru}", "{\"k\":\"\\ud8\",\"v\":1}", "{\"k\":1,\"v\":01}", "{\"k\":1,\"v\":1.}", "{\"k\":1,\"v\":\"a\tb\"}", "{\"k\":1,\"v\":[1,]}", "{\"k\":1,\"v\":1} x"] {
        assert!(matches!(refused(&with_line(line)), HandoverError::Record { .. }), "{line:?}");
    }
    // Random bytes as a line (no newline inside), digests fixed.
    for _ in 0..200 {
        let len = 1 + rng.below(40);
        let mut b: Vec<u8> = (0..len).map(|_| rng.next() as u8).filter(|&c| c != b'\n').collect();
        b.insert(0, b'{');
        let mut g = base();
        let seg = keyed_segment(&g);
        let file = g.files.get_mut(&seg).unwrap();
        file.extend_from_slice(&b);
        file.push(b'\n');
        fix_digests(&mut g);
        assert!(read(&g).is_err());
    }
    // Random byte changes inside the lines, digests fixed: never a panic (a
    // change inside a string may still be a valid, different handover).
    for _ in 0..200 {
        let mut g = base();
        let segs = segment_files(&g);
        let seg = &segs[rng.below(segs.len())];
        let file = g.files.get_mut(seg).unwrap();
        let at = rng.below(file.len() - 1);
        file[at] = rng.next() as u8;
        fix_digests(&mut g);
        let _ = read(&g);
    }
}

#[test]
fn attack_deep_nesting() {
    let f = base();
    for depth in [MAX_DEPTH + 1, 100_000, 1_000_000] {
        let mut g = f.clone();
        g.files.insert(INDEX_FILE.into(), "[".repeat(depth).into_bytes());
        assert_eq!(refused(&g), HandoverError::TooDeep(INDEX_FILE.into()));
        let mut g = f.clone();
        g.files.insert(INDEX_FILE.into(), format!("{}1{}", "[".repeat(depth), "]".repeat(depth)).into_bytes());
        assert_eq!(refused(&g), HandoverError::TooDeep(INDEX_FILE.into()));
        for open in ["[", "{\"a\":", "{\"$obj\":{\"a\":", "{\"$box\":"] {
            let g = with_line(&format!("{{\"k\":\"zz\",\"v\":{}", open.repeat(depth)));
            assert!(matches!(refused(&g), HandoverError::Record { what: "nested too deep", .. }), "{open} × {depth}");
        }
    }
    // Deep but within the limit: read (the line object and `v` take two levels).
    let d = MAX_DEPTH - 2;
    let g = with_line(&format!("{{\"k\":\"zz\",\"v\":{}{}}}", "[".repeat(d), "]".repeat(d)));
    assert!(read(&g).unwrap().is_some());
}

#[test]
fn attack_wrong_format_or_version() {
    let f = base();
    let j = index(&f);
    for (field, bad, want) in [
        ("format", json!("aregoland-handover2"), HandoverError::Format),
        ("format", json!(null), HandoverError::Format),
        ("version", json!(2), HandoverError::Version),
        ("version", json!("1"), HandoverError::Version),
        ("version", json!(0), HandoverError::Version),
    ] {
        let mut k = j.clone();
        k[field] = bad;
        let mut g = f.clone();
        set_index(&mut g, &k);
        assert_eq!(refused(&g), want);
    }
    for field in ["databases", "parts", "localStore", "writtenAt"] {
        let mut k = j.clone();
        k.as_object_mut().unwrap().remove(field);
        let mut g = f.clone();
        set_index(&mut g, &k);
        assert!(matches!(refused(&g), HandoverError::Index(_)), "without {field}");
    }
    for ptr in ["/databases/0/stores/0/form", "/databases/0/stores/0/keyPath", "/databases/0/stores/0/autoIncrement", "/databases/0/name", "/parts"] {
        let mut k = j.clone();
        *k.pointer_mut(ptr).unwrap() = json!(7);
        let mut g = f.clone();
        set_index(&mut g, &k);
        assert!(matches!(refused(&g), HandoverError::Index(_)), "{ptr}");
    }
}

#[test]
fn attack_malformed_values() {
    // Each line is refused as a record; the base reads, so it is the line.
    for v in [
        r#"{"$nope":1}"#,
        r#"{"$undef":2}"#,
        r#"{"$num":"nan"}"#,
        r#"{"$num":1}"#,
        r#"{"$big":"01"}"#,
        r#"{"$big":"-0"}"#,
        r#"{"$big":"1e3"}"#,
        r#"{"$big":12}"#,
        r#"{"$date":"2020"}"#,
        r#"{"$bin":{"t":"Uint9Array","b64":""}}"#,
        r#"{"$bin":{"t":"Int16Array","b64":"AAAA"}}"#,
        r#"{"$bin":{"t":"Uint8Array","b64":"!!"}}"#,
        r#"{"$bin":{"t":"Uint8Array"}}"#,
        r#"{"$bin":{"t":"Uint8Array","b64":"","x":1}}"#,
        r#"{"$blob":{"b64":""}}"#,
        r#"{"$blob":{"type":"","b64":"","file":{"name":"a"}}}"#,
        r#"{"$key":{"type":"secret","algorithm":{},"usages":"x","extractable":true}}"#,
        r#"{"$key":{"type":"secret","algorithm":{},"usages":[],"extractable":1}}"#,
        r#"{"$map":[[1]]}"#,
        r#"{"$map":{}}"#,
        r#"{"$set":1}"#,
        r#"{"$re":["a"]}"#,
        r#"{"$box":{"a":1,"b":2}}"#,
        r#"{"$box":null}"#,
        r#"{"$err":{"name":"E"}}"#,
        r#"{"$obj":[1]}"#,
        r#"{"$str":{"ref":{"id":"00000000000000000000000000000000","size":0,"parts":[]},"x":1}}"#,
    ] {
        let g = with_line(&format!(r#"{{"k":"zz","v":{v}}}"#));
        assert!(matches!(refused(&g), HandoverError::Record { .. }), "{v}");
    }
    // Keys IndexedDB does not allow.
    for k in [r#"{"$undef":1}"#, "null", "true", r#"{"a":1}"#, r#"{"$num":"NaN"}"#, r#"{"$date":{"$num":"NaN"}}"#, r#"[1,{"a":1}]"#, r#"{"$map":[]}"#] {
        let g = with_line(&format!(r#"{{"k":{k},"v":1}}"#));
        assert!(matches!(refused(&g), HandoverError::Record { what: "key", .. }), "{k}");
    }
    // A part the index does not list.
    let g = with_line(r#"{"k":"zz","v":{"$bin":{"t":"Uint8Array","ref":{"id":"0123456789abcdef0123456789abcdef","size":0,"parts":[]}}}}"#);
    assert_eq!(refused(&g), HandoverError::PartUnknown("0123456789abcdef0123456789abcdef".into()));
}

/// A large value over several parts (the app: 2 MiB each), a 0-byte one with
/// its one empty part, and a `$str` part of odd length.
#[test]
fn several_parts_and_their_attacks() {
    let id = "00112233445566778899aabbccddeeff";
    let empty = "ffeeddccbbaa99887766554433221100";
    let odd = "0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f";
    let make = |chunks: &[&[u8]], size: usize| {
        let mut f = base();
        let digests: Vec<String> = chunks.iter().map(|c| sha(c)).collect();
        for (n, c) in chunks.iter().enumerate() {
            f.files.insert(handover::part_file(id, n), c.to_vec());
        }
        f.files.insert(handover::part_file(empty, 0), Vec::new());
        f.files.insert(handover::part_file(odd, 0), vec![0x41, 0, 0x42]);
        let mut j = index(&f);
        j["parts"][id] = json!({ "size": size, "parts": digests });
        j["parts"][empty] = json!({ "size": 0, "parts": [sha(b"")] });
        j["parts"][odd] = json!({ "size": 3, "parts": [sha(&[0x41, 0, 0x42])] });
        set_index(&mut f, &j);
        let seg = keyed_segment(&f);
        let line = json!({ "k": "zz", "v": [
            { "$bin": { "t": "Uint8Array", "ref": { "id": id, "size": size, "parts": digests } } },
            { "$blob": { "type": "", "ref": { "id": empty, "size": 0, "parts": [sha(b"")] } } },
        ] });
        f.files.get_mut(&seg).unwrap().extend_from_slice(format!("{line}\n").as_bytes());
        fix_digests(&mut f);
        f
    };
    let f = make(&[b"abc", b"de", b"f"], 6);
    let h = read(&f).unwrap().unwrap();
    let last = h.databases[0].stores[1].records.last().unwrap();
    match &last.value {
        Value::Array(a) => {
            assert!(matches!(&a[0], Value::Binary { bytes, .. } if bytes == b"abcdef"));
            assert!(matches!(&a[1], Value::Blob { bytes, .. } if bytes.is_empty()));
        }
        other => panic!("{other:?}"),
    }
    // One part fewer on disk: missing. One part too many in the index: the size does not hold.
    let mut g = f.clone();
    g.files.remove(&handover::part_file(id, 2));
    assert_eq!(refused(&g), HandoverError::Missing(handover::part_file(id, 2)));
    let g = make(&[b"abc", b"de", b"f", b"g"], 6);
    assert_eq!(refused(&g), HandoverError::PartSize(id.into()));
    let g = make(&[b"abc", b"de"], 6);
    assert_eq!(refused(&g), HandoverError::PartSize(id.into()));
    // A $str whose UTF-16LE bytes are odd.
    let mut g = f.clone();
    let seg = keyed_segment(&g);
    let line = json!({ "k": "zy", "v": { "$str": { "ref": { "id": odd, "size": 3, "parts": [sha(&[0x41, 0, 0x42])] } } } });
    g.files.get_mut(&seg).unwrap().extend_from_slice(format!("{line}\n").as_bytes());
    fix_digests(&mut g);
    assert!(matches!(refused(&g), HandoverError::Record { what: "$str is not UTF-16LE", .. }));
}
