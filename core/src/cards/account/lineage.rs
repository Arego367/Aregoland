//! The account key's succession graph (card 2 „Konto-Schlüssel", 1843,
//! 1843r/s, 1622), moved into the core from `src/app/lib/account-key-lineage.ts`
//! (3642o, card 2 rest part 5b, 3906ae):
//!
//! * a succession's well-formed shape and its canonical form (what both keys
//!   sign), the check of both signatures (`verifyData`, the software form;
//!   the keys read as WebCrypto imports them for `verify`), the session's
//!   memo of checked successions;
//! * an account key's fingerprint (its device id) and the session's way back
//!   from a fingerprint to the key;
//! * the stored record `aregoland_account_key_lineage`: version 2 keeps the
//!   successions' conclusions („K1 has a successor K2") per proven origin,
//!   the first version's list is checked once and taken under `legacy`;
//! * the caps: what one message carries (16), the edges per origin (32; a
//!   full part gives way only for an edge whose retirement is still held
//!   elsewhere), the origins on the disk (1024; a new one above is held for
//!   this session only), the walk (64);
//! * the session's proven edges — only they (and a chain that travels with
//!   the checked statement) open `successor`;
//! * the verdicts: retired, against a pin (`same`, `successor`, `unrelated`,
//!   `retired`, `ambiguous`, `unproven`) and which of them are accepted, the
//!   predecessors a key converged from, an ambiguous pin, a contested key,
//!   and the two synchronous readers (they know only fingerprints counted in
//!   this session and never load the store).
//!
//! **Start module** (card 0.134.5): the synchronous readers are asked by the
//! person index and the contact list from the start, and every received
//! device list and house proof asks the verdicts.
//!
//! What stays on the web: making a succession (both private halves sign —
//! WebCrypto), the page's event when something new was learned, and where a
//! chain came from (the origin is what the web proved about the line).
//!
//! **JavaScript's rules kept.** Records cross as JSON text and keep their
//! member order; a key's canonical form is `JSON.stringify` of its four
//! curve members; the stored origins keep JavaScript's member order
//! (`__proto__` is not written, as a plain object drops it). Keys are read
//! strictly (base64url without padding, as Chrome does); `key_ops`, `use`,
//! `alg` and `d` are judged as WebCrypto's `importKey(…, ["verify"])` does.

use std::collections::{HashMap, HashSet};
use std::sync::Mutex;

use serde_json::{json, Value};

use crate::cards::account::account_key::{canonical, well_formed};
use crate::cards::account::roster::Io;
use crate::crypto::P256Public;
use crate::doors::keys;
use crate::formats::account::{device_id, verify_data};
use crate::js::JsObject;
use crate::jsv::jv::{lossy, Jv};
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

/// TS `MAX_CARRIED_SUCCESSIONS`.
pub const MAX_CARRIED_SUCCESSIONS: usize = 16;
/// TS `EDGES_PER_ORIGIN`.
pub const EDGES_PER_ORIGIN: usize = 32;
/// TS `MAX_ORIGINS`.
pub const MAX_ORIGINS: usize = 1024;
/// TS `MAX_WALK`: a longer walk through the succession is „ambiguous".
pub const MAX_WALK: usize = 64;
/// The first version's list: at most its last 256 statements are taken.
const LEGACY_TAKEN: usize = 256;
/// The session memos' caps (cleared whole when full, as the web did).
const VERIFIED_MEMO: usize = 4096;
const FINGERPRINT_MEMO: usize = 8192;
const PROVEN_MEMO: usize = 8192;

const SUCCESSION_DOMAIN: &str = "aregoland-account-key-succession:v1:";

#[derive(Debug, Clone)]
pub enum Query {
    /// TS `wellFormedSuccession(r)`.
    WellFormed { r: Option<Jv> },
    /// The string both keys sign (`successionCanonical`).
    Canonical { kind: Option<Jv>, prev: Option<Jv>, next: Option<Jv>, at: Option<Jv> },
    /// TS `verifyAccountKeySuccession(raw)`.
    Verify { raw: Option<Jv> },
    /// TS `accountKeyFingerprint(jwk)`.
    Fingerprint { jwk: Option<Jv> },
    /// TS `isAccountKeyRetired(jwk, extra)`.
    Retired { jwk: Option<Jv>, extra: Option<Jv> },
    /// TS `judgeAccountKeyAgainstPin(pin, candidate, extra)`.
    Judge { pin: String, candidate: Option<Jv>, extra: Option<Jv> },
    /// TS `pinVerdictAccepts(v)`.
    Accepts { verdict: String },
    /// TS `convergedPredecessors(current, carried)`.
    Converged { current: Option<Jv>, carried: Option<Jv> },
    /// TS `isAccountKeyPinAmbiguous(pin)`.
    Ambiguous { pin: Option<Jv> },
    /// TS `isAccountKeyContested(jwk, extra)`.
    Contested { jwk: Option<Jv>, extra: Option<Jv> },
    /// TS `isAccountKeyRetiredSync(jwk)`.
    RetiredSync { jwk: Option<Jv> },
    /// TS `accountKeyHeadCanonSync(jwk)`.
    HeadCanonSync { jwk: Option<Jv> },
    /// TS `carriedSuccessions(chain)`.
    Carried { chain: Option<Jv> },
}

#[derive(Debug, Clone)]
pub enum Action {
    /// TS `primeAccountKeyLineage`: load the store now.
    Prime,
    /// TS `absorbAccountKeySuccessions(raw, origin)`: the number of edges this
    /// device did not know before (the web tells the page when it is not 0).
    Absorb { raw: Option<Jv>, origin: String },
    /// TS `resetAccountKeyLineageForTests`: the session forgets (the disk stays).
    Reset,
}

fn opt_text(m: &mut Members, k: &str) -> Result<Option<Jv>, String> {
    match m.opt_string(k)? {
        Some(t) => Jv::parse(&t).map(Some).ok_or_else(|| format!("lineage: `{k}` is no JSON text")),
        None => Ok(None),
    }
}

impl Query {
    pub fn from_value(v: Value) -> Result<Query, String> {
        let (q, mut m) = Members::tagged(v, "q", "lineage question")?;
        let out = match q.as_str() {
            "wellFormed" => Query::WellFormed { r: opt_text(&mut m, "r")? },
            "canonical" => Query::Canonical { kind: opt_text(&mut m, "kind")?, prev: opt_text(&mut m, "prev")?, next: opt_text(&mut m, "next")?, at: opt_text(&mut m, "at")? },
            "verify" => Query::Verify { raw: opt_text(&mut m, "raw")? },
            "fingerprint" => Query::Fingerprint { jwk: opt_text(&mut m, "jwk")? },
            "retired" => Query::Retired { jwk: opt_text(&mut m, "jwk")?, extra: opt_text(&mut m, "extra")? },
            "judge" => Query::Judge { pin: m.string("pin")?, candidate: opt_text(&mut m, "candidate")?, extra: opt_text(&mut m, "extra")? },
            "accepts" => Query::Accepts { verdict: m.string("verdict")? },
            "converged" => Query::Converged { current: opt_text(&mut m, "current")?, carried: opt_text(&mut m, "carried")? },
            "ambiguous" => Query::Ambiguous { pin: opt_text(&mut m, "pin")? },
            "contested" => Query::Contested { jwk: opt_text(&mut m, "jwk")?, extra: opt_text(&mut m, "extra")? },
            "retiredSync" => Query::RetiredSync { jwk: opt_text(&mut m, "jwk")? },
            "headCanonSync" => Query::HeadCanonSync { jwk: opt_text(&mut m, "jwk")? },
            "carried" => Query::Carried { chain: opt_text(&mut m, "chain")? },
            other => return Err(format!("lineage question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

impl Action {
    pub fn from_value(v: Value) -> Result<Action, String> {
        let (op, mut m) = Members::tagged(v, "op", "lineage action")?;
        let out = match op.as_str() {
            "prime" => Action::Prime,
            "absorb" => Action::Absorb { raw: opt_text(&mut m, "raw")?, origin: m.string("origin")? },
            "reset" => Action::Reset,
            other => return Err(format!("lineage action: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

// ── keys as WebCrypto imports them ──────────────────────────────────────────

fn str_member(jwk: &Jv, k: &str) -> Option<String> {
    jwk.get(k).and_then(Jv::as_str).map(lossy)
}

/// A curve point out of `x`/`y` of an `EC` `P-256` JWK.
fn point(jwk: &Jv) -> Option<P256Public> {
    if !jwk.get("kty").is_some_and(|k| k.is_str("EC")) || !jwk.get("crv").is_some_and(|c| c.is_str("P-256")) {
        return None;
    }
    P256Public::from_jwk(&str_member(jwk, "x")?, &str_member(jwk, "y")?).ok()
}

/// `importKey("jwk", jwk, ECDSA P-256, false, ["verify"])`: refused for a
/// private key (`d`), a `key_ops` that is no list, repeats a usage or lacks
/// `verify`, a `use` other than `sig`, an `alg` other than `ES256`.
pub(super) fn verify_key(jwk: &Jv) -> Option<P256Public> {
    if !jwk.is_obj() || jwk.get("d").is_some() {
        return None;
    }
    if let Some(ops) = jwk.get("key_ops") {
        let Jv::Arr(ops) = ops else { return None };
        let names: Vec<String> = ops.iter().map(|o| o.as_str().map(lossy).unwrap_or_else(|| o.text())).collect();
        let distinct: HashSet<&String> = names.iter().collect();
        if distinct.len() != names.len() || !names.iter().any(|n| n == "verify") {
            return None;
        }
    }
    if jwk.get("use").is_some_and(|u| !u.is_str("sig")) || jwk.get("alg").is_some_and(|a| !a.is_str("ES256")) {
        return None;
    }
    point(jwk)
}

/// TS `successionCanonical`.
fn canonical_form(kind: Option<&Jv>, prev: Option<&Jv>, next: Option<&Jv>, at: Option<&Jv>) -> String {
    let mut o = JsObject::new();
    if let Some(k) = kind {
        o.set("kind", k.clone());
    }
    o.set("prev", Jv::s(&canonical(prev)));
    o.set("next", Jv::s(&canonical(next)));
    if let Some(a) = at {
        o.set("at", a.clone());
    }
    format!("{SUCCESSION_DOMAIN}{}", Jv::Obj(o).text())
}

/// The memo's key: the canonical form and both signatures.
fn memo_key(r: &Jv) -> String {
    let sig = |k: &str| r.get(k).and_then(Jv::as_str).map(lossy).unwrap_or_default();
    format!("{}|{}|{}", canonical_form(r.get("kind"), r.get("prev"), r.get("next"), r.get("at")), sig("prevSig"), sig("nextSig"))
}

type Edge = (String, String);

/// TS `FP_RE`: `^[0-9A-Za-z_-]{8,64}$`.
fn fp_like(s: &[u16]) -> bool {
    (8..=64).contains(&s.len())
        && s.iter().all(|&c| c < 128 && matches!(c as u8, b'0'..=b'9' | b'A'..=b'Z' | b'a'..=b'z' | b'_' | b'-'))
}

/// One origin's part of the store (`OriginPart`).
#[derive(Debug, Clone)]
struct Part {
    edges: Vec<Edge>,
    /// The last delivery (ms) as it was read or written — only for the record.
    at: Jv,
}

/// A JavaScript `Map` with insertion order.
#[derive(Debug, Clone, Default)]
struct Pot(Vec<(String, Part)>);

impl Pot {
    fn get(&self, k: &str) -> Option<&Part> {
        self.0.iter().find(|(n, _)| n == k).map(|(_, p)| p)
    }
    fn has(&self, k: &str) -> bool {
        self.get(k).is_some()
    }
    fn set(&mut self, k: &str, p: Part) {
        match self.0.iter_mut().find(|(n, _)| n == k) {
            Some(slot) => slot.1 = p,
            None => self.0.push((k.to_string(), p)),
        }
    }
    fn parts(&self) -> impl Iterator<Item = &Part> {
        self.0.iter().map(|(_, p)| p)
    }
}

/// `Map<string, Set<string>>` with insertion order.
#[derive(Debug, Clone, Default)]
struct Graph {
    map: HashMap<String, Vec<String>>,
}

impl Graph {
    fn add(&mut self, a: &str, b: &str) {
        let set = self.map.entry(a.to_string()).or_default();
        if !set.iter().any(|x| x == b) {
            set.push(b.to_string());
        }
    }
    fn of(&self, a: &str) -> &[String] {
        self.map.get(a).map(Vec::as_slice).unwrap_or(&[])
    }
    fn has(&self, a: &str, b: &str) -> bool {
        self.of(a).iter().any(|x| x == b)
    }
}

#[derive(Debug, Default)]
struct State {
    loaded: bool,
    stored: Pot,
    session_only: Pot,
    proven: Graph,
    successors: Graph,
    predecessors: Graph,
    verified: HashSet<String>,
    fingerprints: HashMap<String, String>,
    canon_by_fp: HashMap<String, String>,
}

/// The session's lineage graph — held by card 2 between calls.
#[derive(Debug, Default)]
pub struct Lineage {
    state: Mutex<State>,
}

impl State {
    /// TS `accountKeyFingerprint`: `""` for a key that does not import.
    fn fingerprint(&mut self, jwk: Option<&Jv>) -> String {
        let canon = canonical(jwk);
        let Some(jwk) = jwk.filter(|j| !canon.is_empty() && j.truthy()) else { return String::new() };
        if let Some(fp) = self.fingerprints.get(&canon) {
            return fp.clone();
        }
        let Some(key) = point(jwk) else { return String::new() };
        let fp = device_id(&key);
        if self.fingerprints.len() >= FINGERPRINT_MEMO {
            self.fingerprints.clear();
            self.canon_by_fp.clear();
        }
        self.fingerprints.insert(canon.clone(), fp.clone());
        self.canon_by_fp.insert(fp.clone(), canon);
        fp
    }

    /// TS `verifyAccountKeySuccession`.
    fn verify(&mut self, raw: &Jv) -> bool {
        if !well_formed(raw) {
            return false;
        }
        let key = memo_key(raw);
        if self.verified.contains(&key) {
            return true;
        }
        let canon = canonical_form(raw.get("kind"), raw.get("prev"), raw.get("next"), raw.get("at"));
        let sig = |k: &str| raw.get(k).and_then(Jv::as_str).map(lossy).unwrap_or_default();
        let holds = |k: &str, s: &str| raw.get(k).and_then(verify_key).is_some_and(|key| verify_data(&key, &sig(s), &canon));
        let ok = holds("prev", "prevSig") && holds("next", "nextSig");
        if ok {
            if self.verified.len() >= VERIFIED_MEMO {
                self.verified.clear();
            }
            self.verified.insert(key);
        }
        ok
    }

    /// TS `edgeOf`.
    fn edge_of(&mut self, r: &Jv) -> Option<Edge> {
        let prev = self.fingerprint(r.get("prev"));
        let next = self.fingerprint(r.get("next"));
        (!prev.is_empty() && !next.is_empty() && prev != next).then_some((prev, next))
    }

    /// The checked edges of the last `MAX_CARRIED_SUCCESSIONS` statements
    /// (TS `extraEdges` and the head of `absorbAccountKeySuccessions`).
    fn checked_edges(&mut self, raw: Option<&Jv>) -> Vec<Edge> {
        let Some(Jv::Arr(a)) = raw else { return Vec::new() };
        let from = a.len().saturating_sub(MAX_CARRIED_SUCCESSIONS);
        let mut out = Vec::new();
        for r in &a[from..] {
            if !self.verify(r) {
                continue;
            }
            if let Some(e) = self.edge_of(r) {
                out.push(e);
            }
        }
        out
    }

    fn rebuild(&mut self) {
        let mut succ = Graph::default();
        let mut pred = Graph::default();
        for part in self.stored.parts().chain(self.session_only.parts()) {
            for (p, n) in &part.edges {
                succ.add(p, n);
                pred.add(n, p);
            }
        }
        for (p, nexts) in &self.proven.map {
            for n in nexts {
                succ.add(p, n);
                pred.add(n, p);
            }
        }
        self.successors = succ;
        self.predecessors = pred;
    }

    /// TS `ensureLoaded`: once per session.
    fn ensure_loaded(&mut self, io: &Io) {
        if self.loaded {
            return;
        }
        self.loaded = true;
        let parsed = io.get(&keys::AREGOLAND_ACCOUNT_KEY_LINEAGE).and_then(|t| Jv::parse(&t)).unwrap_or(Jv::Null);
        let mut next = Pot::default();
        match &parsed {
            Jv::Arr(list) => {
                let from = list.len().saturating_sub(LEGACY_TAKEN);
                let mut edges = Vec::new();
                for r in &list[from..] {
                    if !self.verify(r) {
                        continue;
                    }
                    if let Some(e) = self.edge_of(r) {
                        edges.push(e);
                    }
                }
                if !edges.is_empty() {
                    next.set("legacy", Part { edges, at: Jv::Num(io.now as f64) });
                }
            }
            Jv::Obj(_) if matches!(parsed.get("v"), Some(Jv::Num(n)) if *n == 2.0) => {
                let entries: Vec<(String, Jv)> = match parsed.get("origins") {
                    Some(Jv::Obj(o)) => o.iter().map(|(k, v)| (k.to_string(), v.clone())).collect(),
                    Some(Jv::Arr(a)) => a.iter().enumerate().map(|(i, v)| (i.to_string(), v.clone())).collect(),
                    _ => Vec::new(),
                };
                for (origin, raw) in entries.into_iter().take(MAX_ORIGINS) {
                    let Some(Jv::Arr(list)) = raw.get("edges") else { continue };
                    let kept: Vec<Edge> = list
                        .iter()
                        .filter_map(|e| match e {
                            Jv::Arr(pair) if pair.len() == 2 => match (&pair[0], &pair[1]) {
                                (Jv::Str(a), Jv::Str(b)) if fp_like(a) && fp_like(b) && a != b => Some((lossy(a), lossy(b))),
                                _ => None,
                            },
                            _ => None,
                        })
                        .collect();
                    let from = kept.len().saturating_sub(EDGES_PER_ORIGIN);
                    let edges = kept[from..].to_vec();
                    if !edges.is_empty() {
                        let at = match raw.get("at") {
                            Some(Jv::Num(n)) => Jv::Num(*n),
                            _ => Jv::Num(0.0),
                        };
                        next.set(&origin, Part { edges, at });
                    }
                }
            }
            _ => {}
        }
        self.stored = next;
        self.rebuild();
    }

    /// TS `persist`: origins in JavaScript's member order; `__proto__` is no
    /// member of a plain object and is dropped.
    fn persist(&self, io: &mut Io) {
        let mut origins = JsObject::new();
        for (origin, part) in &self.stored.0 {
            if origin == "__proto__" {
                continue;
            }
            let mut o = JsObject::new();
            o.set("edges", Jv::Arr(part.edges.iter().map(|(a, b)| Jv::Arr(vec![Jv::s(a), Jv::s(b)])).collect()));
            o.set("at", part.at.clone());
            origins.set(origin, Jv::Obj(o));
        }
        let mut doc = JsObject::new();
        doc.set("v", Jv::Num(2.0));
        doc.set("origins", Jv::Obj(origins));
        io.put(&keys::AREGOLAND_ACCOUNT_KEY_LINEAGE, &Jv::Obj(doc).text());
    }

    /// TS `heldElsewhere`: does this device hold `prev`'s retirement without
    /// the edge `prev → next` of the part `own` (in `pot` under `origin`)?
    fn held_elsewhere(&self, prev: &str, next: &str, own: &Part, own_origin: &str, own_pot_is_stored: bool) -> bool {
        if own.edges.iter().any(|(a, b)| a == prev && b != next) {
            return true;
        }
        let others = self
            .stored
            .0
            .iter()
            .filter(|(o, _)| !(own_pot_is_stored && o == own_origin))
            .chain(self.session_only.0.iter().filter(|(o, _)| !(!own_pot_is_stored && o == own_origin)));
        for (_, part) in others {
            if part.edges.iter().any(|(a, _)| a == prev) {
                return true;
            }
        }
        false
    }

    /// TS `absorbAccountKeySuccessions`.
    fn absorb(&mut self, io: &mut Io, raw: Option<&Jv>, origin: &str) -> usize {
        if !matches!(raw, Some(Jv::Arr(a)) if !a.is_empty()) || origin.is_empty() {
            return 0;
        }
        self.ensure_loaded(io);
        let edges = self.checked_edges(raw);
        if edges.is_empty() {
            return 0;
        }
        let mut learned = 0;
        // The session's proof is only there to OPEN; when it runs full it is
        // emptied — that costs at most an `unproven`, never a retirement.
        if self.proven.map.len() > PROVEN_MEMO {
            self.proven = Graph::default();
        }
        for (p, n) in &edges {
            if !self.successors.has(p, n) {
                learned += 1;
            }
            self.proven.add(p, n);
        }
        let persisted = self.stored.has(origin) || self.stored.0.len() < MAX_ORIGINS;
        let pot = if persisted { &self.stored } else { &self.session_only };
        let mut part = pot.get(origin).cloned().unwrap_or(Part { edges: Vec::new(), at: Jv::Num(0.0) });
        let mut changed = false;
        for e in edges {
            if part.edges.contains(&e) {
                continue;
            }
            if part.edges.len() >= EDGES_PER_ORIGIN {
                // Full. Only an edge whose retirement this device STILL holds
                // afterwards may give way; else the new one is not kept.
                let Some(idx) = part.edges.iter().position(|(p, n)| self.held_elsewhere(p, n, &part, origin, persisted)) else { continue };
                part.edges.remove(idx);
            }
            part.edges.push(e);
            changed = true;
        }
        part.at = Jv::Num(io.now as f64);
        if persisted {
            self.stored.set(origin, part);
        } else {
            self.session_only.set(origin, part);
        }
        self.rebuild();
        if changed && persisted {
            self.persist(io);
        }
        learned
    }

    fn nexts_of(&self, fp: &str, extra: &[Edge]) -> Vec<String> {
        let mut out: Vec<String> = self.successors.of(fp).to_vec();
        for (a, b) in extra {
            if a == fp && !out.contains(b) {
                out.push(b.clone());
            }
        }
        out
    }

    fn prevs_of(&self, fp: &str, extra: &[Edge]) -> Vec<String> {
        let mut out: Vec<String> = self.predecessors.of(fp).to_vec();
        for (a, b) in extra {
            if b == fp && !out.contains(a) {
                out.push(a.clone());
            }
        }
        out
    }

    /// TS `headsFrom`: the ends of the succession; empty when the walk grows
    /// too long (that is „ambiguous", never „free").
    fn heads_from(&self, fp: &str, extra: &[Edge]) -> Vec<String> {
        let mut heads = Vec::new();
        let mut seen: HashSet<String> = HashSet::from([fp.to_string()]);
        let mut stack = vec![fp.to_string()];
        while let Some(cur) = stack.pop() {
            let next = self.nexts_of(&cur, extra);
            if next.is_empty() {
                heads.push(cur);
                continue;
            }
            for n in next {
                if seen.contains(&n) {
                    continue;
                }
                if seen.len() >= MAX_WALK {
                    return Vec::new();
                }
                seen.insert(n.clone());
                stack.push(n);
            }
        }
        heads
    }

    /// TS `provenPath`: a way from `from` to `to` over CHECKED statements only.
    fn proven_path(&self, from: &str, to: &str, extra: &[Edge]) -> bool {
        let mut seen: HashSet<String> = HashSet::from([from.to_string()]);
        let mut stack = vec![from.to_string()];
        while let Some(cur) = stack.pop() {
            if cur == to {
                return true;
            }
            let mut next: Vec<String> = self.proven.of(&cur).to_vec();
            for (a, b) in extra {
                if *a == cur && !next.contains(b) {
                    next.push(b.clone());
                }
            }
            for n in next {
                if seen.contains(&n) || seen.len() >= MAX_WALK {
                    continue;
                }
                seen.insert(n.clone());
                stack.push(n);
            }
        }
        false
    }

    /// TS `judgeAccountKeyAgainstPin`.
    fn judge(&mut self, io: &Io, pin: &str, candidate: Option<&Jv>, extra: Option<&Jv>) -> &'static str {
        let cand = self.fingerprint(candidate);
        if pin.is_empty() || cand.is_empty() {
            return "retired";
        }
        self.ensure_loaded(io);
        let ex = self.checked_edges(extra);
        if self.nexts_of(pin, &ex).is_empty() {
            if cand == pin {
                return "same";
            }
            return if self.nexts_of(&cand, &ex).is_empty() { "unrelated" } else { "retired" };
        }
        let heads = self.heads_from(pin, &ex);
        if heads.len() != 1 {
            return "ambiguous";
        }
        if heads[0] != cand {
            return "retired";
        }
        if self.proven_path(pin, &cand, &ex) {
            "successor"
        } else {
            "unproven"
        }
    }

    /// TS `convergedPredecessors`.
    fn converged(&mut self, io: &Io, current: Option<&Jv>, carried: Option<&Jv>) -> Vec<Jv> {
        let head = self.fingerprint(current);
        let list = match carried {
            Some(Jv::Arr(a)) if !head.is_empty() && !a.is_empty() => a.clone(),
            _ => return Vec::new(),
        };
        let from = list.len().saturating_sub(MAX_CARRIED_SUCCESSIONS);
        let mut merges: Vec<(Jv, String, String)> = Vec::new();
        for r in &list[from..] {
            if !self.verify(r) || !r.get("kind").is_some_and(|k| k.is_str("merge")) {
                continue;
            }
            if let Some((p, n)) = self.edge_of(r) {
                merges.push((public_only(r.get("prev")), p, n));
            }
        }
        let mut out = Vec::new();
        let mut reached: Vec<String> = vec![head];
        let mut grew = true;
        while grew {
            grew = false;
            for (prev, prev_fp, next_fp) in &merges {
                if !reached.contains(next_fp) || reached.contains(prev_fp) {
                    continue;
                }
                reached.push(prev_fp.clone());
                grew = true;
                if self.judge(io, prev_fp, current, carried) == "successor" {
                    out.push(prev.clone());
                }
            }
        }
        out
    }

    /// TS `isAccountKeyContested`.
    fn contested(&mut self, io: &Io, jwk: Option<&Jv>, extra: Option<&Jv>) -> bool {
        let fp = self.fingerprint(jwk);
        if fp.is_empty() {
            return false;
        }
        self.ensure_loaded(io);
        let ex = self.checked_edges(extra);
        let mut seen: HashSet<String> = HashSet::from([fp.clone()]);
        let mut stack = vec![fp];
        while let Some(cur) = stack.pop() {
            for p in self.prevs_of(&cur, &ex) {
                if seen.contains(&p) {
                    continue;
                }
                if seen.len() >= MAX_WALK {
                    return true;
                }
                seen.insert(p.clone());
                if self.heads_from(&p, &ex).len() != 1 {
                    return true;
                }
                stack.push(p);
            }
        }
        false
    }

    /// TS `isAccountKeyRetiredSync`: only a fingerprint counted in this session.
    fn retired_sync(&self, jwk: Option<&Jv>) -> bool {
        self.fingerprints.get(&canonical(jwk)).is_some_and(|fp| !self.successors.of(fp).is_empty())
    }

    /// TS `accountKeyHeadCanonSync`: only for the display, never a permission.
    fn head_canon_sync(&self, jwk: Option<&Jv>) -> String {
        let start = canonical(jwk);
        let Some(fp) = self.fingerprints.get(&start).filter(|_| !start.is_empty()) else { return start };
        let heads = self.heads_from(fp, &[]);
        if heads.len() != 1 {
            return start;
        }
        self.canon_by_fp.get(&heads[0]).cloned().unwrap_or(start)
    }
}

/// TS `publicOnly`: `{kty, crv, x, y}` (absent members left out).
fn public_only(jwk: Option<&Jv>) -> Jv {
    let mut o = JsObject::new();
    for k in ["kty", "crv", "x", "y"] {
        if let Some(v) = jwk.and_then(|j| j.get(k)) {
            o.set(k, v.clone());
        }
    }
    Jv::Obj(o)
}

fn accepts(v: &str) -> bool {
    matches!(v, "same" | "successor" | "unrelated")
}

// ── the part ────────────────────────────────────────────────────────────────

impl Lineage {
    fn state(&self) -> std::sync::MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(|p| p.into_inner())
    }

    pub fn act(&self, cx: &Context, a: Action) -> Result<(Value, bool), CoreError> {
        let mut io = Io::new(cx);
        let mut st = self.state();
        let out = match a {
            Action::Prime => {
                st.ensure_loaded(&io);
                Value::Null
            }
            Action::Absorb { raw, origin } => json!(st.absorb(&mut io, raw.as_ref(), &origin)),
            Action::Reset => {
                *st = State::default();
                Value::Null
            }
        };
        Ok((out, io.wrote))
    }

    pub fn query(&self, cx: &Context, q: Query) -> Result<Value, CoreError> {
        let io = Io::new(cx);
        let mut st = self.state();
        Ok(match q {
            Query::WellFormed { r } => json!(r.as_ref().is_some_and(well_formed)),
            Query::Canonical { kind, prev, next, at } => json!(canonical_form(kind.as_ref(), prev.as_ref(), next.as_ref(), at.as_ref())),
            Query::Verify { raw } => json!(raw.as_ref().is_some_and(|r| st.verify(r))),
            Query::Fingerprint { jwk } => json!(st.fingerprint(jwk.as_ref())),
            Query::Retired { jwk, extra } => {
                let fp = st.fingerprint(jwk.as_ref());
                if fp.is_empty() {
                    json!(false)
                } else {
                    st.ensure_loaded(&io);
                    let ex = st.checked_edges(extra.as_ref());
                    json!(!st.nexts_of(&fp, &ex).is_empty())
                }
            }
            Query::Judge { pin, candidate, extra } => json!(st.judge(&io, &pin, candidate.as_ref(), extra.as_ref())),
            Query::Accepts { verdict } => json!(accepts(&verdict)),
            Query::Converged { current, carried } => json!(Jv::Arr(st.converged(&io, current.as_ref(), carried.as_ref())).text()),
            Query::Ambiguous { pin } => {
                let fp = st.fingerprint(pin.as_ref());
                if fp.is_empty() {
                    json!(false)
                } else {
                    st.ensure_loaded(&io);
                    json!(!st.successors.of(&fp).is_empty() && st.heads_from(&fp, &[]).len() != 1)
                }
            }
            Query::Contested { jwk, extra } => json!(st.contested(&io, jwk.as_ref(), extra.as_ref())),
            Query::RetiredSync { jwk } => json!(st.retired_sync(jwk.as_ref())),
            Query::HeadCanonSync { jwk } => json!(st.head_canon_sync(jwk.as_ref())),
            Query::Carried { chain } => json!(Jv::Arr(crate::cards::account::account_key::carried(chain.as_ref())).text()),
        })
    }
}

// ── for card 2's certificate part (3995a) ───────────────────────────────────

impl Lineage {
    /// TS `isAccountKeyRetired(jwk, extra)`.
    pub(super) fn retired(&self, cx: &Context, jwk: Option<&Jv>, extra: Option<&Jv>) -> bool {
        let io = Io::new(cx);
        let mut st = self.state();
        let fp = st.fingerprint(jwk);
        if fp.is_empty() {
            return false;
        }
        st.ensure_loaded(&io);
        let ex = st.checked_edges(extra);
        !st.nexts_of(&fp, &ex).is_empty()
    }

    /// TS `convergedPredecessors(current, carried)`.
    pub(super) fn converged(&self, cx: &Context, current: Option<&Jv>, carried: Option<&Jv>) -> Vec<Jv> {
        let io = Io::new(cx);
        self.state().converged(&io, current, carried)
    }

    /// TS `isAccountKeyContested(jwk, extra)`.
    pub(super) fn contested(&self, cx: &Context, jwk: Option<&Jv>, extra: Option<&Jv>) -> bool {
        let io = Io::new(cx);
        self.state().contested(&io, jwk, extra)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fingerprint_shape() {
        assert!(fp_like(&crate::jsv::jv::u16s("99a484003eb81c6258f020d5")));
        assert!(!fp_like(&crate::jsv::jv::u16s("short")));
        assert!(!fp_like(&crate::jsv::jv::u16s("ünicode-ünicode")));
        assert!(!fp_like(&crate::jsv::jv::u16s(&"a".repeat(65))));
    }

    #[test]
    fn webcrypto_import_rules() {
        let base = r#""kty":"EC","crv":"P-256","x":"wCTmBXtypkGNAk9D_Dxng9e1vJwr1S3oiGasPgaAulE","y":"A_LzEzhsuUvmQcO4TlsD1bliToOiPQgTacD9MsdSRqQ""#;
        let k = |extra: &str| Jv::parse(&format!("{{{base}{extra}}}")).unwrap();
        assert!(verify_key(&k("")).is_some());
        assert!(verify_key(&k(r#","key_ops":["verify","sign"],"use":"sig","alg":"ES256","ext":false"#)).is_some());
        for bad in [r#","key_ops":["sign"]"#, r#","key_ops":[]"#, r#","key_ops":"verify""#, r#","key_ops":["verify","verify"]"#, r#","use":"enc""#, r#","alg":"ES384""#, r#","d":"x""#] {
            assert!(verify_key(&k(bad)).is_none(), "{bad}");
        }
    }
}
