//! The JavaScript the cooking card's web code leaned on, beyond `crate::js`
//! and the value type it shares with card 0's reports part ([`Jv`], `crate::jsv`): the
//! relational `<`, `toLowerCase`, `String(v)`, `Array.prototype.sort` as V8
//! runs it, an object literal with members set to `undefined`, and the store
//! door's answers (stored, or at least on the shelf).

use crate::jsv::text;
use crate::jsv::jv::{lossy, u16s, Jv, U16};
use crate::doors::LocalKey;
use crate::js::{js_num, js_number, JsObject};
use crate::viewmodel::{Context, CoreError};

/// What the adapters turn into the `TypeError` JavaScript threw (reading a
/// member of `null`, calling a string method on something else, iterating a
/// non-iterable).
pub const TYPE_ERROR: &str = "cooking-type-error";

/// The refusal the web adapters rethrow as a `TypeError`.
pub fn type_err() -> CoreError {
    CoreError::Refused(TYPE_ERROR)
}

/// `v.k` as JavaScript evaluates it on a parsed value: `null.k` throws, a
/// primitive or an array has none of the members this card reads.
/// `None` stands for `undefined` (also as the value read from).
pub fn prop<'a>(v: Option<&'a Jv>, k: &str) -> Result<Option<&'a Jv>, CoreError> {
    match v {
        None | Some(Jv::Null) => Err(type_err()),
        Some(Jv::Obj(o)) => Ok(o.get(k)),
        Some(_) => Ok(None),
    }
}

/// `v.k` where `v` is known not to be nullish (or `undefined` for anything else).
pub fn get<'a>(v: Option<&'a Jv>, k: &str) -> Option<&'a Jv> {
    match v {
        Some(Jv::Obj(o)) => o.get(k),
        _ => None,
    }
}

pub fn truthy(v: Option<&Jv>) -> bool {
    v.is_some_and(Jv::truthy)
}

/// `a === b` (`undefined` is `None`); two parsed objects are never the same.
pub fn same(a: Option<&Jv>, b: Option<&Jv>) -> bool {
    match (a, b) {
        (None, None) => true,
        (Some(x), Some(y)) => x.strict_eq(y),
        _ => false,
    }
}

/// `typeof v === "string"`.
pub fn as_str(v: Option<&Jv>) -> Option<&[u16]> {
    v.and_then(Jv::as_str)
}

/// JSON text the web handed over (`JSON.stringify` of a caller's value).
/// Text that is not JSON is the adapter's fault, never the person's.
pub fn parse(text: &str) -> Result<Jv, CoreError> {
    Jv::parse(text).ok_or_else(|| CoreError::Format("cooking: the web handed over text that is not JSON".into()))
}

/// An optional JSON text: absent is `undefined`.
pub fn parse_opt(text: Option<&str>) -> Result<Option<Jv>, CoreError> {
    text.map(parse).transpose()
}

/// `String.prototype.trim`.
pub fn trim(s: &[u16]) -> &[u16] {
    text::trim(s)
}

/// `String.prototype.toLowerCase` (and `toLocaleLowerCase()` in a locale
/// without special rules — the app's). Half a surrogate pair stays as it is.
pub fn to_lower(s: &[u16]) -> U16 {
    let mut out = Vec::with_capacity(s.len());
    let mut run: Vec<u16> = Vec::new();
    let flush = |run: &mut Vec<u16>, out: &mut Vec<u16>| {
        if !run.is_empty() {
            out.extend(String::from_utf16(run).expect("a run without lone surrogates").to_lowercase().encode_utf16());
            run.clear();
        }
    };
    let mut i = 0;
    while i < s.len() {
        let u = s[i];
        let high = (0xD800..0xDC00).contains(&u);
        let low = (0xDC00..0xE000).contains(&u);
        if high && i + 1 < s.len() && (0xDC00..0xE000).contains(&s[i + 1]) {
            run.push(u);
            run.push(s[i + 1]);
            i += 2;
            continue;
        }
        if high || low {
            flush(&mut run, &mut out);
            out.push(u);
        } else {
            run.push(u);
        }
        i += 1;
    }
    flush(&mut run, &mut out);
    out
}

/// `String(v)` (`undefined` is `None`) — what a template literal makes of it.
pub fn to_js_string(v: Option<&Jv>) -> U16 {
    match v {
        None => u16s("undefined"),
        Some(Jv::Null) => u16s("null"),
        Some(Jv::Bool(b)) => u16s(if *b { "true" } else { "false" }),
        Some(Jv::Num(n)) => u16s(&num_string(*n)),
        Some(Jv::Str(s)) => s.clone(),
        Some(Jv::Arr(items)) => {
            let mut out = Vec::new();
            for (i, x) in items.iter().enumerate() {
                if i > 0 {
                    out.push(b',' as u16);
                }
                if !matches!(x, Jv::Null) {
                    out.extend(to_js_string(Some(x)));
                }
            }
            out
        }
        Some(Jv::Obj(_)) => u16s("[object Object]"),
    }
}

/// `String(n)` (Number::toString, NaN and the infinities too).
pub fn num_string(n: f64) -> String {
    if n.is_nan() {
        "NaN".into()
    } else if n.is_infinite() {
        if n > 0.0 { "Infinity".into() } else { "-Infinity".into() }
    } else {
        js_num(n)
    }
}

/// ToPrimitive with the number hint for a parsed value: objects become their
/// `toString` (arrays joined), the rest stays.
enum Prim {
    Undefined,
    Null,
    Bool(bool),
    Num(f64),
    Str(U16),
}

fn primitive(v: Option<&Jv>) -> Prim {
    match v {
        None => Prim::Undefined,
        Some(Jv::Null) => Prim::Null,
        Some(Jv::Bool(b)) => Prim::Bool(*b),
        Some(Jv::Num(n)) => Prim::Num(*n),
        Some(Jv::Str(s)) => Prim::Str(s.clone()),
        Some(other) => Prim::Str(to_js_string(Some(other))),
    }
}

fn to_number(p: &Prim) -> f64 {
    match p {
        Prim::Undefined => f64::NAN,
        Prim::Null => 0.0,
        Prim::Bool(b) => *b as u8 as f64,
        Prim::Num(n) => *n,
        Prim::Str(s) => js_number(&serde_json::Value::String(lossy(s))),
    }
}

/// `a < b` (IsLessThan): two strings compare by UTF-16 code units, anything
/// else as numbers, where NaN (`undefined` among them) is never less.
pub fn lt(a: Option<&Jv>, b: Option<&Jv>) -> bool {
    let (pa, pb) = (primitive(a), primitive(b));
    if let (Prim::Str(x), Prim::Str(y)) = (&pa, &pb) {
        return x < y;
    }
    let (x, y) = (to_number(&pa), to_number(&pb));
    x < y
}

/// `a > b`.
pub fn gt(a: Option<&Jv>, b: Option<&Jv>) -> bool {
    lt(b, a)
}

/// The JavaScript object literal `{...base, k: v, …}` while it is built:
/// a member may hold `undefined` (`None`), which `JSON.stringify` leaves out
/// but which still holds the member's place when it is set again later.
#[derive(Debug, Clone, Default)]
pub struct Lit(pub JsObject<Option<Jv>>);

impl Lit {
    pub fn new() -> Lit {
        Lit::default()
    }

    /// `...v`: an object's members, a string's units, an array's elements.
    pub fn spread(&mut self, v: Option<&Jv>) {
        if let Some(v) = v {
            for (k, x) in v.spread().iter() {
                self.0.set(k, Some(x.clone()));
            }
        }
    }

    /// `...entries` the adapter read off a caller's object
    /// (`Object.keys(o)`, each value as JSON text; `None` = `undefined`).
    pub fn spread_entries(&mut self, entries: &[(String, Option<Jv>)]) {
        for (k, v) in entries {
            self.0.set(k, v.clone());
        }
    }

    pub fn set(&mut self, k: &str, v: Option<Jv>) -> &mut Lit {
        self.0.set(k, v);
        self
    }

    /// The value as it is stored: `undefined` members left out.
    pub fn done(&self) -> Jv {
        let mut o = JsObject::new();
        for (k, v) in self.0.iter() {
            if let Some(v) = v {
                o.set(k, v.clone());
            }
        }
        Jv::Obj(o)
    }
}

/// `Array.prototype.sort(cmp)` as V8 runs it (TimSort, ported from
/// third_party/v8/builtins/array-sort.tq). `less(a, b)` is `cmp(a, b) < 0`.
/// The web code's comparators never answer 0 (`a < b ? -1 : 1`), so which
/// of two equal elements comes first is decided by the algorithm itself —
/// a port, not just any stable sort, gives the same order.
pub fn v8_sort(v: &mut [Jv], less: &mut dyn FnMut(&Jv, &Jv) -> bool) {
    let n = v.len();
    if n < 2 {
        return;
    }
    let mut st = TimSort { min_gallop: MIN_GALLOP, runs: Vec::new() };
    let min_run = min_run_length(n);
    let mut low = 0;
    let mut remaining = n;
    while remaining != 0 {
        let mut run = count_and_make_run(v, low, low + remaining, less);
        if run < min_run {
            let forced = remaining.min(min_run);
            binary_insertion_sort(v, low, low + run, low + forced, less);
            run = forced;
        }
        st.runs.push((low, run));
        st.merge_collapse(v, less);
        low += run;
        remaining -= run;
    }
    st.merge_force_collapse(v, less);
}

const MIN_GALLOP: usize = 7;

fn min_run_length(mut n: usize) -> usize {
    let mut r = 0;
    while n >= 64 {
        r |= n & 1;
        n >>= 1;
    }
    n + r
}

fn count_and_make_run(v: &mut [Jv], low: usize, high: usize, less: &mut dyn FnMut(&Jv, &Jv) -> bool) -> usize {
    let mut run = 2;
    if low + 1 == high {
        return 1;
    }
    let descending = less(&v[low + 1], &v[low]);
    let mut i = low + 2;
    while i < high {
        let l = less(&v[i], &v[i - 1]);
        if descending != l {
            break;
        }
        run += 1;
        i += 1;
    }
    if descending {
        v[low..low + run].reverse();
    }
    run
}

fn binary_insertion_sort(v: &mut [Jv], low: usize, start: usize, high: usize, less: &mut dyn FnMut(&Jv, &Jv) -> bool) {
    let mut start = if low == start { start + 1 } else { start };
    while start < high {
        let pivot = v[start].clone();
        let (mut left, mut right) = (low, start);
        while left < right {
            let mid = left + ((right - left) >> 1);
            if less(&pivot, &v[mid]) {
                right = mid;
            } else {
                left = mid + 1;
            }
        }
        let mut p = start;
        while p > left {
            v[p] = v[p - 1].clone();
            p -= 1;
        }
        v[left] = pivot;
        start += 1;
    }
}

/// The leftmost place for `key` in the sorted `a[base..base+len]`:
/// a[k-1] < key <= a[k]. `hint` is where to start (< len).
fn gallop_left(a: &[Jv], key: &Jv, base: usize, len: usize, hint: usize, less: &mut dyn FnMut(&Jv, &Jv) -> bool) -> usize {
    let (mut last_ofs, mut ofs): (usize, usize) = (0, 1);
    if less(&a[base + hint], key) {
        // a[hint] < key: gallop right until a[hint+last] < key <= a[hint+ofs].
        let max_ofs = len - hint;
        while ofs < max_ofs {
            if less(&a[base + hint + ofs], key) {
                last_ofs = ofs;
                ofs = (ofs << 1) + 1;
            } else {
                break;
            }
        }
        ofs = ofs.min(max_ofs);
        last_ofs += hint;
        ofs += hint;
    } else {
        // key <= a[hint]: gallop left until a[hint-ofs] < key <= a[hint-last].
        let max_ofs = hint + 1;
        while ofs < max_ofs {
            if less(&a[base + hint - ofs], key) {
                break;
            }
            last_ofs = ofs;
            ofs = (ofs << 1) + 1;
        }
        ofs = ofs.min(max_ofs);
        let tmp = last_ofs;
        // `hint - ofs` may be -1: kept as a wrapping offset, +1 below.
        last_ofs = hint.wrapping_sub(ofs);
        ofs = hint - tmp;
    }
    last_ofs = last_ofs.wrapping_add(1);
    while last_ofs < ofs {
        let m = last_ofs + ((ofs - last_ofs) >> 1);
        if less(&a[base + m], key) {
            last_ofs = m + 1;
        } else {
            ofs = m;
        }
    }
    ofs
}

/// The rightmost place for `key`: a[k-1] <= key < a[k].
fn gallop_right(a: &[Jv], key: &Jv, base: usize, len: usize, hint: usize, less: &mut dyn FnMut(&Jv, &Jv) -> bool) -> usize {
    let (mut last_ofs, mut ofs): (usize, usize) = (0, 1);
    if less(key, &a[base + hint]) {
        // key < a[hint]: gallop left.
        let max_ofs = hint + 1;
        while ofs < max_ofs {
            if less(key, &a[base + hint - ofs]) {
                last_ofs = ofs;
                ofs = (ofs << 1) + 1;
            } else {
                break;
            }
        }
        ofs = ofs.min(max_ofs);
        let tmp = last_ofs;
        last_ofs = hint.wrapping_sub(ofs);
        ofs = hint - tmp;
    } else {
        // a[hint] <= key: gallop right.
        let max_ofs = len - hint;
        while ofs < max_ofs {
            if less(key, &a[base + hint + ofs]) {
                break;
            }
            last_ofs = ofs;
            ofs = (ofs << 1) + 1;
        }
        ofs = ofs.min(max_ofs);
        last_ofs += hint;
        ofs += hint;
    }
    last_ofs = last_ofs.wrapping_add(1);
    while last_ofs < ofs {
        let m = last_ofs + ((ofs - last_ofs) >> 1);
        if less(key, &a[base + m]) {
            ofs = m;
        } else {
            last_ofs = m + 1;
        }
    }
    ofs
}

struct TimSort {
    min_gallop: usize,
    /// (base, length) of the pending runs.
    runs: Vec<(usize, usize)>,
}

impl TimSort {
    fn merge_collapse(&mut self, v: &mut [Jv], less: &mut dyn FnMut(&Jv, &Jv) -> bool) {
        while self.runs.len() > 1 {
            let mut n = self.runs.len() - 2;
            let len = |i: usize| self.runs[i].1;
            if (n > 0 && len(n - 1) <= len(n) + len(n + 1)) || (n > 1 && len(n - 2) <= len(n - 1) + len(n)) {
                if len(n - 1) < len(n + 1) {
                    n -= 1;
                }
                self.merge_at(v, n, less);
            } else if len(n) <= len(n + 1) {
                self.merge_at(v, n, less);
            } else {
                break;
            }
        }
    }

    fn merge_force_collapse(&mut self, v: &mut [Jv], less: &mut dyn FnMut(&Jv, &Jv) -> bool) {
        while self.runs.len() > 1 {
            let mut n = self.runs.len() - 2;
            if n > 0 && self.runs[n - 1].1 < self.runs[n + 1].1 {
                n -= 1;
            }
            self.merge_at(v, n, less);
        }
    }

    fn merge_at(&mut self, v: &mut [Jv], i: usize, less: &mut dyn FnMut(&Jv, &Jv) -> bool) {
        let (mut base_a, mut len_a) = self.runs[i];
        let (base_b, mut len_b) = self.runs[i + 1];
        self.runs[i] = (base_a, len_a + len_b);
        self.runs.remove(i + 1);

        let key_right = v[base_b].clone();
        let k = gallop_right(v, &key_right, base_a, len_a, 0, less);
        base_a += k;
        len_a -= k;
        if len_a == 0 {
            return;
        }
        let key_left = v[base_a + len_a - 1].clone();
        len_b = gallop_left(v, &key_left, base_b, len_b, len_b - 1, less);
        if len_b == 0 {
            return;
        }
        if len_a <= len_b {
            self.merge_low(v, base_a, len_a, base_b, len_b, less);
        } else {
            self.merge_high(v, base_a, len_a, base_b, len_b, less);
        }
    }

    fn merge_low(&mut self, v: &mut [Jv], base_a: usize, mut len_a: usize, base_b: usize, mut len_b: usize, less: &mut dyn FnMut(&Jv, &Jv) -> bool) {
        let tmp: Vec<Jv> = v[base_a..base_a + len_a].to_vec();
        let mut dest = base_a;
        let mut ca = 0; // cursor in tmp
        let mut cb = base_b; // cursor in v
        v[dest] = v[cb].clone();
        dest += 1;
        cb += 1;
        len_b -= 1;
        // `succeed`: copy what is left of A; `copy_b`: B then the last of A.
        let finish = |v: &mut [Jv], dest: usize, ca: usize, cb: usize, len_a: usize, len_b: usize, copy_b: bool| {
            if copy_b {
                for j in 0..len_b {
                    v[dest + j] = v[cb + j].clone();
                }
                v[dest + len_b] = tmp[ca].clone();
            } else {
                for j in 0..len_a {
                    v[dest + j] = tmp[ca + j].clone();
                }
            }
        };
        if len_b == 0 {
            return finish(v, dest, ca, cb, len_a, len_b, false);
        }
        if len_a == 1 {
            return finish(v, dest, ca, cb, len_a, len_b, true);
        }
        let mut min_gallop = self.min_gallop;
        loop {
            let mut na = 0usize;
            let mut nb = 0usize;
            loop {
                if less(&v[cb], &tmp[ca]) {
                    v[dest] = v[cb].clone();
                    dest += 1;
                    cb += 1;
                    nb += 1;
                    na = 0;
                    len_b -= 1;
                    if len_b == 0 {
                        return finish(v, dest, ca, cb, len_a, len_b, false);
                    }
                    if nb >= min_gallop {
                        break;
                    }
                } else {
                    v[dest] = tmp[ca].clone();
                    dest += 1;
                    ca += 1;
                    na += 1;
                    nb = 0;
                    len_a -= 1;
                    if len_a == 1 {
                        return finish(v, dest, ca, cb, len_a, len_b, true);
                    }
                    if na >= min_gallop {
                        break;
                    }
                }
            }
            min_gallop += 1;
            loop {
                min_gallop -= (min_gallop > 1) as usize;
                self.min_gallop = min_gallop;
                let k = gallop_right(&tmp, &v[cb].clone(), ca, len_a, 0, less);
                na = k;
                if k > 0 {
                    for j in 0..k {
                        v[dest + j] = tmp[ca + j].clone();
                    }
                    dest += k;
                    ca += k;
                    len_a -= k;
                    if len_a == 1 {
                        return finish(v, dest, ca, cb, len_a, len_b, true);
                    }
                    // Only an inconsistent comparator gets here.
                    if len_a == 0 {
                        return finish(v, dest, ca, cb, len_a, len_b, false);
                    }
                }
                v[dest] = v[cb].clone();
                dest += 1;
                cb += 1;
                len_b -= 1;
                if len_b == 0 {
                    return finish(v, dest, ca, cb, len_a, len_b, false);
                }
                let key = tmp[ca].clone();
                let k = gallop_left(v, &key, cb, len_b, 0, less);
                nb = k;
                if k > 0 {
                    for j in 0..k {
                        v[dest + j] = v[cb + j].clone();
                    }
                    dest += k;
                    cb += k;
                    len_b -= k;
                    if len_b == 0 {
                        return finish(v, dest, ca, cb, len_a, len_b, false);
                    }
                }
                v[dest] = tmp[ca].clone();
                dest += 1;
                ca += 1;
                len_a -= 1;
                if len_a == 1 {
                    return finish(v, dest, ca, cb, len_a, len_b, true);
                }
                if na < MIN_GALLOP && nb < MIN_GALLOP {
                    break;
                }
            }
            min_gallop += 1;
            self.min_gallop = min_gallop;
        }
    }

    fn merge_high(&mut self, v: &mut [Jv], base_a: usize, mut len_a: usize, base_b: usize, mut len_b: usize, less: &mut dyn FnMut(&Jv, &Jv) -> bool) {
        let tmp: Vec<Jv> = v[base_b..base_b + len_b].to_vec();
        // Cursors point AT the element (signed: they may step below the base).
        let mut dest = (base_b + len_b - 1) as isize;
        let mut ca = (base_a + len_a - 1) as isize; // in v
        let mut cb = (len_b - 1) as isize; // in tmp
        let base_a = base_a as isize;
        v[dest as usize] = v[ca as usize].clone();
        dest -= 1;
        ca -= 1;
        len_a -= 1;
        // `succeed`: what is left of B to the front; `copy_a`: A moves up, then
        // the first of B before it.
        let finish = |v: &mut [Jv], dest: isize, ca: isize, cb: isize, len_a: usize, len_b: usize, copy_a: bool| {
            if copy_a {
                let dest = dest - len_a as isize;
                let ca = ca - len_a as isize;
                for j in (1..=len_a as isize).rev() {
                    v[(dest + j) as usize] = v[(ca + j) as usize].clone();
                }
                v[dest as usize] = tmp[cb as usize].clone();
            } else if len_b > 0 {
                let start = dest - (len_b as isize - 1);
                for j in 0..len_b {
                    v[start as usize + j] = tmp[j].clone();
                }
            }
        };
        if len_a == 0 {
            return finish(v, dest, ca, cb, len_a, len_b, false);
        }
        if len_b == 1 {
            return finish(v, dest, ca, cb, len_a, len_b, true);
        }
        let mut min_gallop = self.min_gallop;
        loop {
            let mut na = 0usize;
            let mut nb = 0usize;
            loop {
                if less(&tmp[cb as usize], &v[ca as usize]) {
                    v[dest as usize] = v[ca as usize].clone();
                    dest -= 1;
                    ca -= 1;
                    na += 1;
                    nb = 0;
                    len_a -= 1;
                    if len_a == 0 {
                        return finish(v, dest, ca, cb, len_a, len_b, false);
                    }
                    if na >= min_gallop {
                        break;
                    }
                } else {
                    v[dest as usize] = tmp[cb as usize].clone();
                    dest -= 1;
                    cb -= 1;
                    nb += 1;
                    na = 0;
                    len_b -= 1;
                    if len_b == 1 {
                        return finish(v, dest, ca, cb, len_a, len_b, true);
                    }
                    if nb >= min_gallop {
                        break;
                    }
                }
            }
            min_gallop += 1;
            loop {
                min_gallop -= (min_gallop > 1) as usize;
                self.min_gallop = min_gallop;
                let key = tmp[cb as usize].clone();
                let k = len_a - gallop_right(v, &key, base_a as usize, len_a, len_a - 1, less);
                na = k;
                if k > 0 {
                    dest -= k as isize;
                    ca -= k as isize;
                    for j in (1..=k as isize).rev() {
                        v[(dest + j) as usize] = v[(ca + j) as usize].clone();
                    }
                    len_a -= k;
                    if len_a == 0 {
                        return finish(v, dest, ca, cb, len_a, len_b, false);
                    }
                }
                v[dest as usize] = tmp[cb as usize].clone();
                dest -= 1;
                cb -= 1;
                len_b -= 1;
                if len_b == 1 {
                    return finish(v, dest, ca, cb, len_a, len_b, true);
                }
                let key = v[ca as usize].clone();
                let k = len_b - gallop_left(&tmp, &key, 0, len_b, len_b - 1, less);
                nb = k;
                if k > 0 {
                    dest -= k as isize;
                    cb -= k as isize;
                    for j in 1..=k as isize {
                        v[(dest + j) as usize] = tmp[(cb + j) as usize].clone();
                    }
                    len_b -= k;
                    if len_b == 1 {
                        return finish(v, dest, ca, cb, len_a, len_b, true);
                    }
                    // Only an inconsistent comparator gets here.
                    if len_b == 0 {
                        return finish(v, dest, ca, cb, len_a, len_b, false);
                    }
                }
                v[dest as usize] = v[ca as usize].clone();
                dest -= 1;
                ca -= 1;
                len_a -= 1;
                if len_a == 0 {
                    return finish(v, dest, ca, cb, len_a, len_b, false);
                }
                if na < MIN_GALLOP && nb < MIN_GALLOP {
                    break;
                }
            }
            min_gallop += 1;
            self.min_gallop = min_gallop;
        }
    }
}

// ── The store door ──────────────────────────────────────────────────────────

/// `readLocal(key)`: what the app sees, a refused write on the shelf included.
pub fn read(cx: &Context, key: &LocalKey) -> Option<String> {
    cx.store.get(key).ok().flatten().and_then(|b| String::from_utf8(b).ok())
}

/// `readLocalList(key)`: the stored array, `[]` for anything else.
pub fn read_list(cx: &Context, key: &LocalKey) -> Vec<Jv> {
    match read(cx, key).filter(|t| !t.is_empty()).and_then(|t| Jv::parse(&t)) {
        Some(Jv::Arr(items)) => items,
        _ => Vec::new(),
    }
}

/// `writeLocal(key, text)`: `true` when the store took it.
pub fn write(cx: &Context, key: &LocalKey, text: &str) -> bool {
    cx.store.put(key, text.as_bytes()).is_ok()
}

/// `placeLocal(key, text) !== "nowhere"`: stored, or caught by the web's
/// shelf of refused writes (which `readLocal` then gives back).
pub fn place(cx: &Context, key: &LocalKey, text: &str) -> bool {
    write(cx, key, text) || read(cx, key).as_deref() == Some(text)
}

/// The text of a value, or `null` as JSON for `undefined`.
pub fn text_or_null(v: Option<&Jv>) -> serde_json::Value {
    match v {
        Some(v) => serde_json::Value::String(v.text()),
        None => serde_json::Value::Null,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lower_keeps_half_pairs() {
        let s: Vec<u16> = vec![0x41, 0xD83D, 0x42, 0xD83D, 0xDE00, 0x3A3];
        assert_eq!(to_lower(&s), vec![0x61, 0xD83D, 0x62, 0xD83D, 0xDE00, 0x3C3]);
    }

    #[test]
    fn relational() {
        let s = |x: &str| Jv::s(x);
        assert!(lt(Some(&s("a")), Some(&s("b"))));
        assert!(!lt(None, Some(&s("b"))));
        assert!(lt(Some(&Jv::Null), Some(&Jv::Num(1.0))));
        assert!(lt(Some(&s("10")), Some(&Jv::Num(11.0))));
        assert!(lt(Some(&s("10")), Some(&s("9"))));
    }

    #[test]
    fn sort_is_stable_for_a_consistent_comparator() {
        let item = |i: usize| Jv::Arr(vec![Jv::Num((i * 7919 % 13) as f64), Jv::Num(i as f64)]);
        let key = |v: &Jv| match v {
            Jv::Arr(a) => match a[0] {
                Jv::Num(n) => n,
                _ => unreachable!(),
            },
            _ => unreachable!(),
        };
        let mut v: Vec<Jv> = (0..500).map(item).collect();
        let mut want = v.clone();
        want.sort_by(|a, b| key(a).partial_cmp(&key(b)).unwrap());
        v8_sort(&mut v, &mut |a, b| key(a) < key(b));
        assert_eq!(v, want);
    }
}
