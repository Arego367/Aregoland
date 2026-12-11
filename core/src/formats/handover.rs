//! The handover file — the READER (card 0.132, N4 cover 3501; TS
//! `src/app/lib/native/handover.ts`, `readHandover` / `decodeHandoverValue`).
//!
//! The old apps (Tauri, the Apple WKWebView app) dump everything that lives
//! only in their WebView storage — IndexedDB and localStorage — into the app's
//! private file store, so that the native app's first start can import it. The
//! core only ever reads a handover; the old apps are the only writer.
//!
//! ```text
//! handover/index        UTF-8 JSON  { format: "aregoland-handover", version: 1, writtenAt,
//!                                     databases: [ { name, version, stores: [ {
//!                                       name, keyPath, autoIncrement, indexes, form,
//!                                       count, unopened, keysWithoutMaterial, digest,
//!                                       segments: [ { id, count, bytes, digest } ], … } ] } ],
//!                                     localStore: { count, digest, segments } | null,
//!                                     parts: { <id>: { size, parts: [ <sha256 hex> ] } }, … }
//! handover/s/<id>       UTF-8 NDJSON, one record per line: {"k":<key>,"v":<value>}\n
//! handover/p/<id>.<n>   part n of a large value, raw bytes (2 MiB each, the last shorter)
//!
//! <id>              = 32 lowercase hex characters
//! segment digest    = SHA-256 hex of its plaintext; bytes = its length; count = its lines
//! store digest      = SHA-256 hex of all its segment plaintexts in order; count = Σ lines
//! part digests      = SHA-256 hex of each part; size = Σ part lengths
//! ```
//!
//! Every file is sealed by the OS key store (`mirror_seal`, card 0.13); opening
//! it is the platform's job, so the core reads the OPENED bytes through
//! [`HandoverSource`]. `cache` and `sourceDigest` are the writer's own and are
//! not read (card 0.132).
//!
//! Values are tagged JSON (card 0.132 „Values"); [`Value`] keeps everything a
//! native import needs, strings as UTF-16 code units ([`JsString`]) because a
//! JavaScript string — in IndexedDB as in localStorage — may hold a lone
//! surrogate that no Rust `String` can carry. For the same reason the reader
//! has its own small JSON parser: `JSON.stringify` writes a lone surrogate as
//! `\udXXX`, which a UTF-8 JSON parser refuses.
//!
//! The rule of the import (card 0.132, Vision 1B.2A.3L Native apps, plan 4.2): import only when
//! everything holds. [`read`] checks every byte count, line count and digest
//! against the index before it hands anything back, and names what failed in
//! a [`HandoverError`] otherwise; the files stay for the next try.

use std::collections::HashMap;

use crate::crypto;

pub const FORMAT: &str = "aregoland-handover";
pub const VERSION: u32 = 1;
pub const INDEX_FILE: &str = "handover/index";

/// Nesting depth of any JSON in the handover. A record of the app never comes
/// near it; a file built to exhaust the stack is refused before it can.
pub const MAX_DEPTH: usize = 512;

pub fn segment_file(id: &str) -> String {
    format!("handover/s/{id}")
}

pub fn part_file(id: &str, n: usize) -> String {
    format!("handover/p/{id}.{n}")
}

// ── The platform's side ─────────────────────────────────────────────────────

/// A file that is there but does not open under the OS key (card 0.13).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Unopened;

/// The opened handover files. Only paths of the form [`INDEX_FILE`],
/// [`segment_file`] and [`part_file`] with checked ids are ever asked for.
pub trait HandoverSource {
    /// The opened plaintext of `path`, `None` when no such file lies there.
    fn open(&mut self, path: &str) -> Result<Option<Vec<u8>>, Unopened>;
}

// ── Errors ──────────────────────────────────────────────────────────────────

/// What failed; the import does not happen. File names are the handover's own
/// paths (`handover/s/<id>`, …), store names `<database>/<store>` or `localStore`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum HandoverError {
    /// The file is there but the OS key does not open it.
    Unopened(String),
    /// A file the index names is not there.
    Missing(String),
    /// A JSON file or line is not UTF-8.
    NotUtf8(String),
    /// Not JSON (garbage, truncated) at this byte offset.
    Json { file: String, at: usize },
    /// Nested deeper than [`MAX_DEPTH`].
    TooDeep(String),
    /// `format` is not [`FORMAT`] (or the index is no JSON object).
    Format,
    /// `version` is not [`VERSION`].
    Version,
    /// An index field is missing or of the wrong kind.
    Index(&'static str),
    /// A segment or part id is not 32 lowercase hex characters — it could name
    /// a file outside `handover/`.
    BadId(String),
    SegmentBytes(String),
    SegmentDigest(String),
    /// A segment does not end in a newline.
    SegmentEnd(String),
    SegmentCount(String),
    StoreDigest(String),
    StoreCount(String),
    /// A record references a part the index does not list.
    PartUnknown(String),
    /// A reference's `size`/`parts` differ from the index's entry.
    PartRef(String),
    PartDigest(String),
    PartSize(String),
    /// A record (line `line`, from 1, of a segment file) is not what card 0.132 allows.
    Record { file: String, line: usize, what: &'static str },
}

impl std::fmt::Display for HandoverError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "handover: {self:?}")
    }
}

impl std::error::Error for HandoverError {}

// ── The value model ─────────────────────────────────────────────────────────

/// A JavaScript string: UTF-16 code units, lone surrogates kept.
#[derive(Clone, Default, PartialEq, Eq, Hash)]
pub struct JsString(pub Vec<u16>);

impl JsString {
    pub fn units(&self) -> &[u16] {
        &self.0
    }

    /// The string as Rust text — `None` when it holds a lone surrogate.
    pub fn as_string(&self) -> Option<String> {
        String::from_utf16(&self.0).ok()
    }

    pub fn is(&self, s: &str) -> bool {
        self.0.iter().copied().eq(s.encode_utf16())
    }
}

impl From<&str> for JsString {
    fn from(s: &str) -> JsString {
        JsString(s.encode_utf16().collect())
    }
}

impl std::fmt::Debug for JsString {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{:?}", String::from_utf16_lossy(&self.0))
    }
}

/// The type of a binary value (`$bin.t`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BinaryKind {
    ArrayBuffer,
    DataView,
    Int8Array,
    Uint8Array,
    Uint8ClampedArray,
    Int16Array,
    Uint16Array,
    Int32Array,
    Uint32Array,
    Float32Array,
    Float64Array,
    BigInt64Array,
    BigUint64Array,
}

impl BinaryKind {
    const ALL: [BinaryKind; 13] = [
        BinaryKind::ArrayBuffer,
        BinaryKind::DataView,
        BinaryKind::Int8Array,
        BinaryKind::Uint8Array,
        BinaryKind::Uint8ClampedArray,
        BinaryKind::Int16Array,
        BinaryKind::Uint16Array,
        BinaryKind::Int32Array,
        BinaryKind::Uint32Array,
        BinaryKind::Float32Array,
        BinaryKind::Float64Array,
        BinaryKind::BigInt64Array,
        BinaryKind::BigUint64Array,
    ];

    /// The JavaScript constructor name, as `$bin.t` writes it.
    pub fn name(self) -> &'static str {
        match self {
            BinaryKind::ArrayBuffer => "ArrayBuffer",
            BinaryKind::DataView => "DataView",
            BinaryKind::Int8Array => "Int8Array",
            BinaryKind::Uint8Array => "Uint8Array",
            BinaryKind::Uint8ClampedArray => "Uint8ClampedArray",
            BinaryKind::Int16Array => "Int16Array",
            BinaryKind::Uint16Array => "Uint16Array",
            BinaryKind::Int32Array => "Int32Array",
            BinaryKind::Uint32Array => "Uint32Array",
            BinaryKind::Float32Array => "Float32Array",
            BinaryKind::Float64Array => "Float64Array",
            BinaryKind::BigInt64Array => "BigInt64Array",
            BinaryKind::BigUint64Array => "BigUint64Array",
        }
    }

    /// Bytes per element: a typed array over a byte count it does not divide
    /// is refused, as `new Int16Array(buf)` throws in the TS reader.
    pub fn element_size(self) -> usize {
        match self {
            BinaryKind::Int16Array | BinaryKind::Uint16Array => 2,
            BinaryKind::Int32Array | BinaryKind::Uint32Array | BinaryKind::Float32Array => 4,
            BinaryKind::Float64Array | BinaryKind::BigInt64Array | BinaryKind::BigUint64Array => 8,
            _ => 1,
        }
    }

    fn from_name(t: &JsString) -> Option<BinaryKind> {
        BinaryKind::ALL.into_iter().find(|k| t.is(k.name()))
    }
}

/// `$blob.file`: the Blob was a File.
#[derive(Debug, Clone, PartialEq)]
pub struct FileMeta {
    pub name: JsString,
    pub last_modified: f64,
}

/// `$key`: a CryptoKey. `jwk` is there for an extractable key; a
/// non-extractable one comes without material (card 0.132: the import restores
/// it elsewhere, e.g. the cloud master key from its locked raw copy).
#[derive(Debug, Clone, PartialEq)]
pub struct CryptoKeyValue {
    pub key_type: JsString,
    pub algorithm: Box<Value>,
    pub usages: Vec<JsString>,
    pub extractable: bool,
    pub jwk: Option<Box<Value>>,
}

/// One value as the old app's IndexedDB held it (structured clone).
#[derive(Debug, Clone, PartialEq)]
pub enum Value {
    /// `undefined` (also an array hole) — `$undef`.
    Undefined,
    Null,
    Bool(bool),
    /// Every number, NaN/±Infinity/-0 included (`$num`).
    Number(f64),
    /// A bigint in canonical decimal (`$big`).
    BigInt(String),
    /// Inline, or a long one from its UTF-16LE parts (`$str`).
    String(JsString),
    /// ms since 1970; NaN = an invalid date (`$date`).
    Date(f64),
    /// The view's own bytes (`$bin`, inline or from parts).
    Binary { kind: BinaryKind, bytes: Vec<u8> },
    /// A Blob, with `file` a File (`$blob`).
    Blob { mime: JsString, bytes: Vec<u8>, file: Option<FileMeta> },
    Key(CryptoKeyValue),
    Map(Vec<(Value, Value)>),
    Set(Vec<Value>),
    RegExp { source: JsString, flags: JsString },
    /// A boxed primitive (`$box`): Bool, Number, String or BigInt inside.
    Boxed(Box<Value>),
    Error { name: JsString, message: JsString },
    Array(Vec<Value>),
    /// A plain object in its key order (also one written as `$obj`).
    Object(Vec<(JsString, Value)>),
}

// ── What the reader hands back ──────────────────────────────────────────────

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum KeyPath {
    One(String),
    Many(Vec<String>),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct IndexDef {
    pub name: String,
    pub key_path: KeyPath,
    pub unique: bool,
    pub multi_entry: bool,
}

/// `stored` = the records as they lay; `opened` = written opened by their own
/// module because the device's at-rest key cannot leave the WebView (card 0.132).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Form {
    Stored,
    Opened,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Record {
    pub key: Value,
    pub value: Value,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Store {
    pub name: String,
    /// `None` = out-of-line keys.
    pub key_path: Option<KeyPath>,
    pub auto_increment: bool,
    pub indexes: Vec<IndexDef>,
    pub form: Form,
    /// Records of an opened store that did not open on the device — not in it.
    pub unopened: u64,
    /// Non-extractable CryptoKeys in it, written without material.
    pub keys_without_material: u64,
    /// In key order.
    pub records: Vec<Record>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Database {
    pub name: String,
    pub version: u64,
    pub stores: Vec<Store>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct LocalEntry {
    pub key: JsString,
    pub value: JsString,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Handover {
    pub written_at: f64,
    pub databases: Vec<Database>,
    /// The localStorage as the app saw it, sorted by key (empty when the index has `null`).
    pub local_store: Vec<LocalEntry>,
}

// ── Reading ─────────────────────────────────────────────────────────────────

/// Reads and checks the whole handover. `Ok(None)` when there is no index
/// (no handover on this device); `Ok(Some)` only when every segment, store
/// and referenced part holds against the index.
pub fn read(src: &mut dyn HandoverSource) -> Result<Option<Handover>, HandoverError> {
    let Some(plain) = open(src, INDEX_FILE)? else { return Ok(None) };
    let index = parse_file(INDEX_FILE, &plain)?;
    if !index.get("format").is_some_and(|f| f.is_str(FORMAT)) {
        return Err(HandoverError::Format);
    }
    if index.get("version").and_then(Json::num) != Some(f64::from(VERSION)) {
        return Err(HandoverError::Version);
    }
    let written_at = index.get("writtenAt").and_then(Json::num).ok_or(HandoverError::Index("writtenAt"))?;
    let parts = parse_parts(index.get("parts").ok_or(HandoverError::Index("parts"))?)?;

    let mut databases = Vec::new();
    for db in index.get("databases").and_then(Json::arr).ok_or(HandoverError::Index("databases"))? {
        let name = text(db.get("name"), "database name")?;
        let version = uint(db.get("version"), "database version")?;
        let mut stores = Vec::new();
        for s in db.get("stores").and_then(Json::arr).ok_or(HandoverError::Index("stores"))? {
            stores.push(read_store(src, &parts, &name, s)?);
        }
        databases.push(Database { name, version, stores });
    }

    let local_store = match index.get("localStore") {
        Some(Json::Null) => Vec::new(),
        Some(ls) => {
            let mut out = Vec::new();
            for (file, line, j) in read_records(src, "localStore", ls)? {
                let (k, v) = record_fields(&j).ok_or_else(|| bad(&file, line, "record"))?;
                match (k, v) {
                    (Json::Str(key), Json::Str(value)) => out.push(LocalEntry { key: key.clone(), value: value.clone() }),
                    _ => return Err(bad(&file, line, "localStore entry")),
                }
            }
            out
        }
        None => return Err(HandoverError::Index("localStore")),
    };

    Ok(Some(Handover { written_at, databases, local_store }))
}

fn open(src: &mut dyn HandoverSource, path: &str) -> Result<Option<Vec<u8>>, HandoverError> {
    src.open(path).map_err(|Unopened| HandoverError::Unopened(path.to_string()))
}

fn open_named(src: &mut dyn HandoverSource, path: &str) -> Result<Vec<u8>, HandoverError> {
    open(src, path)?.ok_or_else(|| HandoverError::Missing(path.to_string()))
}

fn sha256_hex(parts: &[&[u8]]) -> String {
    crypto::hex(&crypto::sha256(parts))
}

fn bad(file: &str, line: usize, what: &'static str) -> HandoverError {
    HandoverError::Record { file: file.to_string(), line, what }
}

/// An id of a segment or part: exactly 32 lowercase hex characters. Anything
/// else could name a path outside `handover/` (`../…`) and is refused before a
/// file is asked for.
fn checked_id(j: Option<&Json>) -> Result<String, HandoverError> {
    let s = match j {
        Some(Json::Str(s)) => s,
        _ => return Err(HandoverError::Index("id")),
    };
    let ok = s.0.len() == 32 && s.0.iter().all(|&c| matches!(c, 0x30..=0x39 | 0x61..=0x66));
    let id = String::from_utf16_lossy(&s.0);
    if ok {
        Ok(id)
    } else {
        Err(HandoverError::BadId(id))
    }
}

fn digest_field(j: Option<&Json>) -> Result<String, HandoverError> {
    match j {
        Some(Json::Str(s)) if s.0.len() == 64 && s.0.iter().all(|&c| matches!(c, 0x30..=0x39 | 0x61..=0x66)) => {
            Ok(String::from_utf16_lossy(&s.0))
        }
        _ => Err(HandoverError::Index("digest")),
    }
}

fn uint(j: Option<&Json>, what: &'static str) -> Result<u64, HandoverError> {
    match j.and_then(Json::num) {
        Some(n) if n >= 0.0 && n.fract() == 0.0 && n <= 9_007_199_254_740_991.0 => Ok(n as u64),
        _ => Err(HandoverError::Index(what)),
    }
}

fn boolean(j: Option<&Json>, what: &'static str) -> Result<bool, HandoverError> {
    match j {
        Some(Json::Bool(b)) => Ok(*b),
        _ => Err(HandoverError::Index(what)),
    }
}

/// Index names (databases, stores, indexes, key paths) as Rust text: the
/// app's names are fixed ASCII, a lone surrogate there is no handover of ours.
fn text(j: Option<&Json>, what: &'static str) -> Result<String, HandoverError> {
    match j {
        Some(Json::Str(s)) => s.as_string().ok_or(HandoverError::Index(what)),
        _ => Err(HandoverError::Index(what)),
    }
}

fn parse_key_path(j: &Json) -> Result<KeyPath, HandoverError> {
    match j {
        Json::Str(_) => Ok(KeyPath::One(text(Some(j), "keyPath")?)),
        Json::Arr(a) => Ok(KeyPath::Many(a.iter().map(|p| text(Some(p), "keyPath")).collect::<Result<_, _>>()?)),
        _ => Err(HandoverError::Index("keyPath")),
    }
}

struct PartEntry {
    size: u64,
    digests: Vec<String>,
}

fn parse_parts(j: &Json) -> Result<HashMap<String, PartEntry>, HandoverError> {
    let Json::Obj(entries) = j else { return Err(HandoverError::Index("parts")) };
    let mut out = HashMap::with_capacity(entries.len());
    for (id, e) in entries {
        let id = checked_id(Some(&Json::Str(id.clone())))?;
        let size = uint(e.get("size"), "part size")?;
        let digests = e
            .get("parts")
            .and_then(Json::arr)
            .ok_or(HandoverError::Index("part digests"))?
            .iter()
            .map(|d| digest_field(Some(d)))
            .collect::<Result<Vec<_>, _>>()?;
        // A 0-byte value has one empty part (card 0.132).
        if digests.is_empty() {
            return Err(HandoverError::Index("part digests"));
        }
        out.insert(id, PartEntry { size, digests });
    }
    Ok(out)
}

fn read_store(src: &mut dyn HandoverSource, parts: &HashMap<String, PartEntry>, db: &str, s: &Json) -> Result<Store, HandoverError> {
    let name = text(s.get("name"), "store name")?;
    let key_path = match s.get("keyPath") {
        Some(Json::Null) => None,
        Some(k) => Some(parse_key_path(k)?),
        None => return Err(HandoverError::Index("keyPath")),
    };
    let auto_increment = boolean(s.get("autoIncrement"), "autoIncrement")?;
    let mut indexes = Vec::new();
    for ix in s.get("indexes").and_then(Json::arr).ok_or(HandoverError::Index("indexes"))? {
        indexes.push(IndexDef {
            name: text(ix.get("name"), "index name")?,
            key_path: parse_key_path(ix.get("keyPath").ok_or(HandoverError::Index("keyPath"))?)?,
            unique: boolean(ix.get("unique"), "unique")?,
            multi_entry: boolean(ix.get("multiEntry"), "multiEntry")?,
        });
    }
    let form = match s.get("form") {
        Some(f) if f.is_str("stored") => Form::Stored,
        Some(f) if f.is_str("opened") => Form::Opened,
        _ => return Err(HandoverError::Index("form")),
    };
    let unopened = uint(s.get("unopened"), "unopened")?;
    let keys_without_material = uint(s.get("keysWithoutMaterial"), "keysWithoutMaterial")?;

    let label = format!("{db}/{name}");
    let mut records = Vec::new();
    for (file, line, j) in read_records(src, &label, s)? {
        let (k, v) = record_fields(&j).ok_or_else(|| bad(&file, line, "record"))?;
        let mut dec = Decoder { src: &mut *src, parts };
        let key = dec.value(k).map_err(|e| e.at(&file, line))?;
        if !is_key(&key) {
            return Err(bad(&file, line, "key"));
        }
        let value = dec.value(v).map_err(|e| e.at(&file, line))?;
        records.push(Record { key, value });
    }
    Ok(Store { name, key_path, auto_increment, indexes, form, unopened, keys_without_material, records })
}

/// The lines of a store (or of `localStore`): every segment opened and held
/// against its `bytes`, `digest` and `count`, then the store's `digest` over
/// all of them and its `count` — before any line is read. Each line comes back
/// parsed, with its segment file and line number.
fn read_records(src: &mut dyn HandoverSource, label: &str, s: &Json) -> Result<Vec<(String, usize, Json)>, HandoverError> {
    let count = uint(s.get("count"), "count")?;
    let digest = digest_field(s.get("digest"))?;
    let mut segs: Vec<(String, u64, Vec<u8>)> = Vec::new();
    for seg in s.get("segments").and_then(Json::arr).ok_or(HandoverError::Index("segments"))? {
        let id = checked_id(seg.get("id"))?;
        let seg_count = uint(seg.get("count"), "segment count")?;
        let seg_bytes = uint(seg.get("bytes"), "segment bytes")?;
        let seg_digest = digest_field(seg.get("digest"))?;
        let file = segment_file(&id);
        let plain = open_named(src, &file)?;
        if plain.len() as u64 != seg_bytes {
            return Err(HandoverError::SegmentBytes(file));
        }
        if sha256_hex(&[&plain]) != seg_digest {
            return Err(HandoverError::SegmentDigest(file));
        }
        if plain.last() != Some(&b'\n') {
            return Err(HandoverError::SegmentEnd(file));
        }
        if plain.iter().filter(|&&b| b == b'\n').count() as u64 != seg_count {
            return Err(HandoverError::SegmentCount(file));
        }
        segs.push((file, seg_count, plain));
    }
    if segs.iter().map(|(_, c, _)| *c).sum::<u64>() != count {
        return Err(HandoverError::StoreCount(label.to_string()));
    }
    let all: Vec<&[u8]> = segs.iter().map(|(_, _, p)| p.as_slice()).collect();
    if sha256_hex(&all) != digest {
        return Err(HandoverError::StoreDigest(label.to_string()));
    }
    let mut out = Vec::new();
    for (file, _, plain) in &segs {
        // The segment ends in '\n' (checked): the last split piece is empty.
        let lines = plain.split(|&b| b == b'\n');
        for (i, line) in lines.take(plain.iter().filter(|&&b| b == b'\n').count()).enumerate() {
            let j = parse_file(file, line).map_err(|e| match e {
                HandoverError::Json { .. } | HandoverError::NotUtf8(_) => bad(file, i + 1, "JSON"),
                HandoverError::TooDeep(_) => bad(file, i + 1, "nested too deep"),
                other => other,
            })?;
            out.push((file.clone(), i + 1, j));
        }
    }
    Ok(out)
}

/// `{"k":…,"v":…}` and nothing else.
fn record_fields(j: &Json) -> Option<(&Json, &Json)> {
    match j {
        Json::Obj(e) if e.len() == 2 => Some((j.get("k")?, j.get("v")?)),
        _ => None,
    }
}

/// What IndexedDB allows as a key: number, string, Date, binary, arrays of these.
fn is_key(v: &Value) -> bool {
    match v {
        Value::Number(n) | Value::Date(n) => !n.is_nan(),
        Value::String(_) | Value::Binary { .. } => true,
        Value::Array(a) => a.iter().all(is_key),
        _ => false,
    }
}

// ── Tags ────────────────────────────────────────────────────────────────────

enum DecodeError {
    Bad(&'static str),
    Part(HandoverError),
}

impl DecodeError {
    fn at(self, file: &str, line: usize) -> HandoverError {
        match self {
            DecodeError::Bad(what) => bad(file, line, what),
            DecodeError::Part(e) => e,
        }
    }
}

type Decoded<T> = Result<T, DecodeError>;

struct Decoder<'a> {
    src: &'a mut dyn HandoverSource,
    parts: &'a HashMap<String, PartEntry>,
}

fn number_tag(j: &Json) -> Decoded<f64> {
    match j {
        Json::Num(n) => Ok(*n),
        Json::Obj(e) if e.len() == 1 => match j.get("$num") {
            Some(s) if s.is_str("NaN") => Ok(f64::NAN),
            Some(s) if s.is_str("Infinity") => Ok(f64::INFINITY),
            Some(s) if s.is_str("-Infinity") => Ok(f64::NEG_INFINITY),
            Some(s) if s.is_str("-0") => Ok(-0.0),
            _ => Err(DecodeError::Bad("$num")),
        },
        _ => Err(DecodeError::Bad("$num")),
    }
}

fn js_str(j: Option<&Json>, what: &'static str) -> Decoded<JsString> {
    match j {
        Some(Json::Str(s)) => Ok(s.clone()),
        _ => Err(DecodeError::Bad(what)),
    }
}

/// Only these keys in the tag body (`required` all present).
fn only_keys(j: &Json, required: &[&str], optional: &[&str]) -> bool {
    let Json::Obj(e) = j else { return false };
    required.iter().all(|k| j.get(k).is_some()) && e.iter().all(|(k, _)| required.iter().chain(optional).any(|r| k.is(r)))
}

/// `bigint.toString()`: `-?(0|[1-9][0-9]*)`, no `-0`.
fn canonical_bigint(s: &JsString) -> Option<String> {
    let t = s.as_string()?;
    let digits = t.strip_prefix('-').unwrap_or(&t);
    let ok = !digits.is_empty()
        && digits.bytes().all(|b| b.is_ascii_digit())
        && (digits == "0" || !digits.starts_with('0'))
        && !(t.starts_with('-') && digits == "0");
    ok.then_some(t)
}

impl Decoder<'_> {
    fn value(&mut self, j: &Json) -> Decoded<Value> {
        Ok(match j {
            Json::Null => Value::Null,
            Json::Bool(b) => Value::Bool(*b),
            Json::Num(n) => Value::Number(*n),
            Json::Str(s) => Value::String(s.clone()),
            Json::Arr(a) => Value::Array(a.iter().map(|x| self.value(x)).collect::<Decoded<_>>()?),
            Json::Obj(e) => {
                // A tag is an object with exactly one key starting with '$' (card 0.132).
                if let [(tag, body)] = e.as_slice() {
                    if tag.0.first() == Some(&u16::from(b'$')) {
                        return self.tag(tag, body, j);
                    }
                }
                self.object(e)?
            }
        })
    }

    fn object(&mut self, e: &[(JsString, Json)]) -> Decoded<Value> {
        let mut out = Vec::with_capacity(e.len());
        for (k, v) in e {
            out.push((k.clone(), self.value(v)?));
        }
        Ok(Value::Object(out))
    }

    fn tag(&mut self, tag: &JsString, body: &Json, whole: &Json) -> Decoded<Value> {
        let name = tag.as_string().unwrap_or_default();
        Ok(match name.as_str() {
            "$undef" if body.num() == Some(1.0) => Value::Undefined,
            "$num" => Value::Number(number_tag(whole)?),
            "$big" => match body {
                Json::Str(s) => Value::BigInt(canonical_bigint(s).ok_or(DecodeError::Bad("$big"))?),
                _ => return Err(DecodeError::Bad("$big")),
            },
            "$date" => Value::Date(number_tag(body)?),
            "$str" => {
                if !only_keys(body, &["ref"], &[]) {
                    return Err(DecodeError::Bad("$str"));
                }
                let bytes = self.part(body.get("ref"))?;
                if bytes.len() % 2 != 0 {
                    return Err(DecodeError::Bad("$str is not UTF-16LE"));
                }
                Value::String(JsString(bytes.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect()))
            }
            "$bin" => {
                let kind = match body.get("t") {
                    Some(Json::Str(t)) => BinaryKind::from_name(t).ok_or(DecodeError::Bad("$bin type"))?,
                    _ => return Err(DecodeError::Bad("$bin type")),
                };
                let bytes = self.bytes(body, &["t"], "$bin")?;
                if bytes.len() % kind.element_size() != 0 {
                    return Err(DecodeError::Bad("$bin length"));
                }
                Value::Binary { kind, bytes }
            }
            "$blob" => {
                let mime = js_str(body.get("type"), "$blob type")?;
                let bytes = self.bytes(body, &["type"], "$blob")?;
                let file = match body.get("file") {
                    None => None,
                    Some(f) if only_keys(f, &["name", "lastModified"], &[]) => Some(FileMeta {
                        name: js_str(f.get("name"), "$blob file")?,
                        last_modified: f.get("lastModified").and_then(Json::num).ok_or(DecodeError::Bad("$blob file"))?,
                    }),
                    Some(_) => return Err(DecodeError::Bad("$blob file")),
                };
                Value::Blob { mime, bytes, file }
            }
            "$key" => {
                if !only_keys(body, &["type", "algorithm", "usages", "extractable"], &["jwk"]) {
                    return Err(DecodeError::Bad("$key"));
                }
                let usages = body
                    .get("usages")
                    .and_then(Json::arr)
                    .ok_or(DecodeError::Bad("$key usages"))?
                    .iter()
                    .map(|u| js_str(Some(u), "$key usages"))
                    .collect::<Decoded<_>>()?;
                let extractable = match body.get("extractable") {
                    Some(Json::Bool(b)) => *b,
                    _ => return Err(DecodeError::Bad("$key extractable")),
                };
                let jwk = match body.get("jwk") {
                    Some(j) => Some(Box::new(self.value(j)?)),
                    None => None,
                };
                Value::Key(CryptoKeyValue {
                    key_type: js_str(body.get("type"), "$key type")?,
                    algorithm: Box::new(self.value(body.get("algorithm").ok_or(DecodeError::Bad("$key"))?)?),
                    usages,
                    extractable,
                    jwk,
                })
            }
            "$map" => {
                let mut out = Vec::new();
                for pair in body.arr().ok_or(DecodeError::Bad("$map"))? {
                    match pair.arr() {
                        Some([k, v]) => out.push((self.value(k)?, self.value(v)?)),
                        _ => return Err(DecodeError::Bad("$map entry")),
                    }
                }
                Value::Map(out)
            }
            "$set" => Value::Set(body.arr().ok_or(DecodeError::Bad("$set"))?.iter().map(|x| self.value(x)).collect::<Decoded<_>>()?),
            "$re" => match body.arr() {
                Some([s, f]) => Value::RegExp { source: js_str(Some(s), "$re")?, flags: js_str(Some(f), "$re")? },
                _ => return Err(DecodeError::Bad("$re")),
            },
            "$box" => {
                let inner = self.value(body)?;
                if !matches!(inner, Value::Bool(_) | Value::Number(_) | Value::String(_) | Value::BigInt(_)) {
                    return Err(DecodeError::Bad("$box"));
                }
                Value::Boxed(Box::new(inner))
            }
            "$err" if only_keys(body, &["name", "message"], &[]) => {
                Value::Error { name: js_str(body.get("name"), "$err")?, message: js_str(body.get("message"), "$err")? }
            }
            "$obj" => match body {
                Json::Obj(e) => self.object(e)?,
                _ => return Err(DecodeError::Bad("$obj")),
            },
            _ => return Err(DecodeError::Bad("unknown or malformed tag")),
        })
    }

    /// The bytes of `$bin`/`$blob`: inline `b64` or `ref` — exactly one, beside `fixed` (and `file`).
    fn bytes(&mut self, body: &Json, fixed: &[&str], what: &'static str) -> Decoded<Vec<u8>> {
        let optional = ["b64", "ref", "file"];
        let opt = if what == "$blob" { &optional[..] } else { &optional[..2] };
        if !only_keys(body, fixed, opt) || body.get("b64").is_some() == body.get("ref").is_some() {
            return Err(DecodeError::Bad(what));
        }
        match body.get("b64") {
            Some(Json::Str(s)) => {
                let s = s.as_string().ok_or(DecodeError::Bad("base64"))?;
                crypto::b64_decode(&s).map_err(|_| DecodeError::Bad("base64"))
            }
            Some(_) => Err(DecodeError::Bad("base64")),
            None => self.part(body.get("ref")),
        }
    }

    /// A large value's bytes: the ref must repeat the index's entry, and every
    /// part file must hold its digest, all together the entry's size.
    fn part(&mut self, r: Option<&Json>) -> Decoded<Vec<u8>> {
        let r = r.ok_or(DecodeError::Bad("ref"))?;
        if !only_keys(r, &["id", "size", "parts"], &[]) {
            return Err(DecodeError::Bad("ref"));
        }
        let id = checked_id(r.get("id")).map_err(DecodeError::Part)?;
        let entry = self
            .parts
            .get(&id)
            .ok_or_else(|| DecodeError::Part(HandoverError::PartUnknown(id.clone())))?;
        let size = r.get("size").and_then(Json::num);
        let digests: Option<Vec<&Json>> = r.get("parts").and_then(Json::arr).map(|a| a.iter().collect());
        let same = size == Some(entry.size as f64)
            && digests.is_some_and(|d| d.len() == entry.digests.len() && d.iter().zip(&entry.digests).all(|(a, b)| a.is_str(b)));
        if !same {
            return Err(DecodeError::Part(HandoverError::PartRef(id)));
        }
        let mut out = Vec::new();
        for (n, digest) in entry.digests.iter().enumerate() {
            let file = part_file(&id, n);
            let chunk = open_named(&mut *self.src, &file).map_err(DecodeError::Part)?;
            if sha256_hex(&[&chunk]) != *digest {
                return Err(DecodeError::Part(HandoverError::PartDigest(file)));
            }
            if (out.len() + chunk.len()) as u64 > entry.size {
                return Err(DecodeError::Part(HandoverError::PartSize(id)));
            }
            out.extend_from_slice(&chunk);
        }
        if out.len() as u64 != entry.size {
            return Err(DecodeError::Part(HandoverError::PartSize(id)));
        }
        Ok(out)
    }
}

// ── JSON, as JSON.parse reads it, strings as UTF-16 ─────────────────────────

/// A parsed JSON document. Strings stay UTF-16 code units (lone surrogates
/// from `\udXXX` escapes kept), objects keep their key order.
#[derive(Debug, Clone, PartialEq)]
enum Json {
    Null,
    Bool(bool),
    Num(f64),
    Str(JsString),
    Arr(Vec<Json>),
    Obj(Vec<(JsString, Json)>),
}

impl Json {
    fn get(&self, key: &str) -> Option<&Json> {
        match self {
            Json::Obj(e) => e.iter().find(|(k, _)| k.is(key)).map(|(_, v)| v),
            _ => None,
        }
    }

    fn num(&self) -> Option<f64> {
        match self {
            Json::Num(n) => Some(*n),
            _ => None,
        }
    }

    fn arr(&self) -> Option<&[Json]> {
        match self {
            Json::Arr(a) => Some(a),
            _ => None,
        }
    }

    fn is_str(&self, s: &str) -> bool {
        matches!(self, Json::Str(j) if j.is(s))
    }
}

enum JsonError {
    At(usize),
    Deep,
}

/// One whole JSON text (the index, one segment line); UTF-8 strictly.
fn parse_file(file: &str, bytes: &[u8]) -> Result<Json, HandoverError> {
    if std::str::from_utf8(bytes).is_err() {
        return Err(HandoverError::NotUtf8(file.to_string()));
    }
    let mut p = Parser { b: bytes, i: 0 };
    let out = p.value(0).and_then(|v| {
        p.ws();
        if p.i == p.b.len() {
            Ok(v)
        } else {
            Err(JsonError::At(p.i))
        }
    });
    out.map_err(|e| match e {
        JsonError::At(at) => HandoverError::Json { file: file.to_string(), at },
        JsonError::Deep => HandoverError::TooDeep(file.to_string()),
    })
}

struct Parser<'a> {
    b: &'a [u8],
    i: usize,
}

impl Parser<'_> {
    fn ws(&mut self) {
        while matches!(self.b.get(self.i), Some(b' ' | b'\t' | b'\n' | b'\r')) {
            self.i += 1;
        }
    }

    fn eat(&mut self, word: &[u8]) -> bool {
        if self.b[self.i..].starts_with(word) {
            self.i += word.len();
            true
        } else {
            false
        }
    }

    fn value(&mut self, depth: usize) -> Result<Json, JsonError> {
        self.ws();
        let at = self.i;
        match self.b.get(self.i).copied() {
            Some(b'{') => {
                if depth >= MAX_DEPTH {
                    return Err(JsonError::Deep);
                }
                self.i += 1;
                let mut e: Vec<(JsString, Json)> = Vec::new();
                let mut seen = std::collections::HashSet::new();
                self.ws();
                if self.eat(b"}") {
                    return Ok(Json::Obj(e));
                }
                loop {
                    self.ws();
                    let key_at = self.i;
                    if self.b.get(self.i) != Some(&b'"') {
                        return Err(JsonError::At(self.i));
                    }
                    let k = self.string()?;
                    // JSON.parse would keep the last; no writer of ours repeats a key.
                    if !seen.insert(k.clone()) {
                        return Err(JsonError::At(key_at));
                    }
                    self.ws();
                    if !self.eat(b":") {
                        return Err(JsonError::At(self.i));
                    }
                    let v = self.value(depth + 1)?;
                    e.push((k, v));
                    self.ws();
                    if self.eat(b",") {
                        continue;
                    }
                    if self.eat(b"}") {
                        return Ok(Json::Obj(e));
                    }
                    return Err(JsonError::At(self.i));
                }
            }
            Some(b'[') => {
                if depth >= MAX_DEPTH {
                    return Err(JsonError::Deep);
                }
                self.i += 1;
                let mut a = Vec::new();
                self.ws();
                if self.eat(b"]") {
                    return Ok(Json::Arr(a));
                }
                loop {
                    a.push(self.value(depth + 1)?);
                    self.ws();
                    if self.eat(b",") {
                        continue;
                    }
                    if self.eat(b"]") {
                        return Ok(Json::Arr(a));
                    }
                    return Err(JsonError::At(self.i));
                }
            }
            Some(b'"') => Ok(Json::Str(self.string()?)),
            Some(b't') if self.eat(b"true") => Ok(Json::Bool(true)),
            Some(b'f') if self.eat(b"false") => Ok(Json::Bool(false)),
            Some(b'n') if self.eat(b"null") => Ok(Json::Null),
            Some(b'-' | b'0'..=b'9') => self.number(),
            _ => Err(JsonError::At(at)),
        }
    }

    fn digits(&mut self) -> usize {
        let from = self.i;
        while matches!(self.b.get(self.i), Some(b'0'..=b'9')) {
            self.i += 1;
        }
        self.i - from
    }

    /// `-?(0|[1-9][0-9]*)(\.[0-9]+)?([eE][+-]?[0-9]+)?`, read to the nearest double (as JSON.parse).
    fn number(&mut self) -> Result<Json, JsonError> {
        let from = self.i;
        self.eat(b"-");
        if self.eat(b"0") {
            if matches!(self.b.get(self.i), Some(b'0'..=b'9')) {
                return Err(JsonError::At(self.i));
            }
        } else if self.digits() == 0 {
            return Err(JsonError::At(self.i));
        }
        if self.eat(b".") && self.digits() == 0 {
            return Err(JsonError::At(self.i));
        }
        if matches!(self.b.get(self.i), Some(b'e' | b'E')) {
            self.i += 1;
            if matches!(self.b.get(self.i), Some(b'+' | b'-')) {
                self.i += 1;
            }
            if self.digits() == 0 {
                return Err(JsonError::At(self.i));
            }
        }
        // ASCII only between `from` and `i`, so the slice is text.
        let s = std::str::from_utf8(&self.b[from..self.i]).map_err(|_| JsonError::At(from))?;
        s.parse::<f64>().map(Json::Num).map_err(|_| JsonError::At(from))
    }

    fn hex4(&mut self) -> Result<u16, JsonError> {
        let h = self.b.get(self.i..self.i + 4).ok_or(JsonError::At(self.i))?;
        let mut v = 0u16;
        for &c in h {
            let d = (c as char).to_digit(16).ok_or(JsonError::At(self.i))?;
            v = v << 4 | d as u16;
        }
        self.i += 4;
        Ok(v)
    }

    /// A string at `"`, its `\uXXXX` escapes as code units — paired or not.
    fn string(&mut self) -> Result<JsString, JsonError> {
        self.i += 1;
        let mut out = Vec::new();
        loop {
            let run = self.i;
            while matches!(self.b.get(self.i), Some(&c) if c != b'"' && c != b'\\' && c >= 0x20) {
                self.i += 1;
            }
            // The whole text is UTF-8 (checked) and the run stops only at ASCII.
            let text = std::str::from_utf8(&self.b[run..self.i]).map_err(|_| JsonError::At(run))?;
            out.extend(text.encode_utf16());
            match self.b.get(self.i) {
                Some(b'"') => {
                    self.i += 1;
                    return Ok(JsString(out));
                }
                Some(b'\\') => {
                    self.i += 1;
                    let c = *self.b.get(self.i).ok_or(JsonError::At(self.i))?;
                    self.i += 1;
                    out.push(match c {
                        b'"' => 0x22,
                        b'\\' => 0x5c,
                        b'/' => 0x2f,
                        b'b' => 0x08,
                        b'f' => 0x0c,
                        b'n' => 0x0a,
                        b'r' => 0x0d,
                        b't' => 0x09,
                        b'u' => self.hex4()?,
                        _ => return Err(JsonError::At(self.i - 1)),
                    });
                }
                // A raw control character, or the end of the text.
                _ => return Err(JsonError::At(self.i)),
            }
        }
    }
}
