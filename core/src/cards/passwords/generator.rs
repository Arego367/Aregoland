//! The password generator („Passwort würfeln", card 13 13.3, `Tresor-597.html`
//! 4; web `src/app/lib/passwords/generator.ts`): length 8–128, ab Werk 20, four
//! character sets and „Verwechselbare weglassen" (0 O 1 l I, off by default).
//! Every chosen set appears at least once; every character is drawn by
//! rejection sampling, so none is likelier than another; then the characters
//! are shuffled so the guaranteed ones do not stand at the front.
//!
//! The randomness is the platform's (`crypto.getRandomValues` on the web): the
//! adapter hands in random bytes, this part takes them one by one exactly as
//! the web drew them — one byte per draw, a byte at or above the limit thrown
//! away — and asks for more when they run out. It never makes a password from
//! anything else: no byte is used twice, none is invented.

use serde_json::{json, Value};

use crate::jsv::jv::{type_error, Jv};
use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;

pub const GENERATOR_MIN: f64 = 8.0;
pub const GENERATOR_MAX: f64 = 128.0;
pub const GENERATOR_DEFAULT_LENGTH: f64 = 20.0;

const SETS: [(&str, &str); 4] = [
    ("lower", "abcdefghijklmnopqrstuvwxyz"),
    ("upper", "ABCDEFGHIJKLMNOPQRSTUVWXYZ"),
    ("digits", "0123456789"),
    ("symbols", "!#$%&*+-=?@_"),
];
const AMBIGUOUS: &str = "0O1lI";

#[derive(Debug, Clone)]
pub enum GeneratorQuery {
    /// `generatePassword(opts)` over `random` (hex): `{password}` with the
    /// password or `null` (the form refuses the options), or `{more: true}`
    /// when the bytes ran out.
    Generate { opts: Option<String>, random: String },
    Constants {},
}

impl GeneratorQuery {
    pub fn from_json(v: Value) -> Result<GeneratorQuery, String> {
        let (q, mut m) = Members::tagged(v, "q", "generator query")?;
        let q = match q.as_str() {
            "generate" => GeneratorQuery::Generate { opts: m.opt_string("opts")?, random: m.string("random")? },
            "constants" => GeneratorQuery::Constants {},
            other => return Err(format!("generator query: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(q)
    }
}

fn unhex(s: &str) -> Result<Vec<u8>, CoreError> {
    let bad = || CoreError::Format("generator: the random bytes are no hex".into());
    if s.len() % 2 != 0 {
        return Err(bad());
    }
    (0..s.len()).step_by(2).map(|i| s.get(i..i + 2).and_then(|h| u8::from_str_radix(h, 16).ok()).ok_or_else(bad)).collect()
}

/// The bytes as the web drew them, one per draw.
struct Draws<'a> {
    bytes: &'a [u8],
    at: usize,
}

impl Draws<'_> {
    /// `randomBelow(n)` (n ≤ 256); `None` when the bytes ran out.
    fn below(&mut self, n: usize) -> Option<usize> {
        let limit = 256 - (256 % n);
        loop {
            let b = *self.bytes.get(self.at)? as usize;
            self.at += 1;
            if b < limit {
                return Some(b % n);
            }
        }
    }
}

/// `generatePassword`: `Ok(None)` when no set is chosen or the length is
/// outside 8–128; `Err(())` when the bytes ran out.
pub fn generate(opts: &Jv, random: &[u8]) -> Result<Result<Option<String>, ()>, CoreError> {
    let mut chosen: Vec<Vec<u8>> = Vec::new();
    let avoid = opts.prop("avoidAmbiguous")?.is_some_and(Jv::truthy);
    for (k, set) in SETS {
        if opts.prop(k)?.is_some_and(Jv::truthy) {
            chosen.push(set.bytes().filter(|b| !(avoid && AMBIGUOUS.as_bytes().contains(b))).collect());
        }
    }
    if chosen.is_empty() {
        return Ok(Ok(None));
    }
    let length = match opts.prop("length")? {
        Some(Jv::Num(n)) if n.is_finite() && n.fract() == 0.0 && (GENERATOR_MIN..=GENERATOR_MAX).contains(n) => *n as usize,
        _ => return Ok(Ok(None)),
    };
    let all: Vec<u8> = chosen.concat();
    let mut d = Draws { bytes: random, at: 0 };
    let mut chars: Vec<u8> = Vec::with_capacity(length);
    for set in &chosen {
        let Some(i) = d.below(set.len()) else { return Ok(Err(())) };
        chars.push(set[i]);
    }
    while chars.len() < length {
        let Some(i) = d.below(all.len()) else { return Ok(Err(())) };
        chars.push(all[i]);
    }
    for i in (1..chars.len()).rev() {
        let Some(j) = d.below(i + 1) else { return Ok(Err(())) };
        chars.swap(i, j);
    }
    Ok(Ok(Some(String::from_utf8(chars).expect("ASCII sets"))))
}

impl GeneratorQuery {
    pub fn answer(self) -> Result<Value, CoreError> {
        Ok(match self {
            GeneratorQuery::Generate { opts, random } => {
                let opts = match opts {
                    None => return Err(type_error("Cannot read properties of undefined (reading 'lower')")),
                    Some(t) => Jv::parse(&t).ok_or_else(|| CoreError::Format("generator: the options are no JSON".into()))?,
                };
                match generate(&opts, &unhex(&random)?)? {
                    Ok(password) => json!({ "password": password }),
                    Err(()) => json!({ "more": true }),
                }
            }
            GeneratorQuery::Constants {} => json!({
                "min": GENERATOR_MIN as u32,
                "max": GENERATOR_MAX as u32,
                "defaults": { "length": GENERATOR_DEFAULT_LENGTH as u32, "lower": true, "upper": true, "digits": true, "symbols": true, "avoidAmbiguous": false },
            }),
        })
    }
}
