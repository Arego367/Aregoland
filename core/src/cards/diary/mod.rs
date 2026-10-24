//! Card 12, the diary (`Doku/12 Diary Module.md`), in the core (N2, 3642y),
//! moved from `src/app/lib/diary.ts` and the rules of `lib/diary-media.ts`.
//! The web's files are adapters over this since; their comments keep the
//! reasons where they still act (events, sync, IndexedDB), this module keeps
//! the rules and the stored forms.
//!
//! The diary is the most private area of the app: entries, moods and
//! attachments live only on the device and in the person's own cloud; the
//! server sees none of it. Syncing runs directly between the person's own
//! devices.
//!
//! Parts, each with its own JSON at the border:
//!
//! * [`entries`] — `aregoland_diary_entries`: the normaliser, saving,
//!   deleting, entries and removals from own devices (LWW), the look back
//!   „An diesem Tag" and the mood week.
//! * [`questions`] — `aregoland_diary_settings`: the own daily questions.
//! * [`wants`] — `aregoland_diary_media_wants`: the media wants between own
//!   devices and the orphan sweep's choices.
//! * [`media`] — the sealed at-rest record of a medium (native seal/open) and
//!   the byte rules (which bytes answer a want, which arriving bytes count).
//!
//! What stays on the web, and why: the media bytes in IndexedDB and their
//! sealing (a non-extractable WebCrypto key, asynchronous, megabytes — the
//! core's synchronous store does not hold them), the sync engine's
//! registration and its `syncUpsert`/`syncRemove` calls (a module of its
//! own; an action answers what to send), `aregoland-diary-changed`, random
//! ids (handed in, drawn only where the web drew them), and the device's
//! zone (`getTimezoneOffset`, handed in as `zone`, see [`Zone`]).
//!
//! Across the border: `{"entries": {"op": "save", …}}`, `{"questions": {"q":
//! "load"}}`. The readers are written by hand (`wire.rs`): serde's derived
//! readers of tagged enums cost the WebAssembly module ~100 KB per part.

use std::cmp::Ordering;

use serde::de::{Deserialize, Deserializer};
use serde::Serialize;
use serde_json::Value;

use crate::jsv::jv::Jv;
use crate::doors::LocalKey;
use crate::store::StoreError;
use crate::viewmodel::{Card, Context, CoreError, ViewModel};

pub mod entries;
pub mod media;
pub mod questions;
pub mod wants;
mod wire;

use wire::Members;

/// The device's zone: `[instant ms, getTimezoneOffset() minutes]` for the
/// instants a step needs a local day of (`{"q": "times"}` names them). An
/// instant missing here takes the offset of the nearest one given; none at
/// all is UTC. The web builds it with `deviceZone` (`lib/diag-time.ts`).
pub type Zone = Vec<(f64, f64)>;

#[derive(Debug, Default)]
pub struct Diary;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiaryRead {
    /// The settings as `loadDiarySettings` gives them (JSON text, member
    /// order kept). The entries come through `{"entries": {"q": "load"}}`:
    /// their days need the device's zone.
    pub questions: String,
    pub max_questions: usize,
}

#[derive(Debug, Clone)]
pub enum DiaryAction {
    Entries(entries::EntriesAction),
    Questions(questions::QuestionsAction),
    Wants(wants::WantsAction),
}

#[derive(Debug, Clone)]
pub enum DiaryQuery {
    Entries(entries::EntriesQuery),
    Questions(questions::QuestionsQuery),
    Wants(wants::WantsQuery),
    Media(media::MediaQuery),
}

/// `{"<part>": {…}}` — exactly one member naming the part.
fn part(v: Value) -> Result<(String, Value), String> {
    let Value::Object(m) = v else { return Err("diary: an object naming the part expected".into()) };
    if m.len() != 1 {
        return Err("diary: exactly one part per call".into());
    }
    Ok(m.into_iter().next().expect("one member"))
}

impl DiaryAction {
    fn read(v: Value) -> Result<DiaryAction, String> {
        let (name, inner) = part(v)?;
        let (op, m) = Members::of(inner, "op", &name)?;
        Ok(match name.as_str() {
            "entries" => DiaryAction::Entries(entries::EntriesAction::read(&op, m)?),
            "questions" => DiaryAction::Questions(questions::QuestionsAction::read(&op, m)?),
            "wants" => DiaryAction::Wants(wants::WantsAction::read(&op, m)?),
            other => return Err(format!("diary: unknown part \"{other}\"")),
        })
    }
}

impl DiaryQuery {
    fn read(v: Value) -> Result<DiaryQuery, String> {
        let (name, inner) = part(v)?;
        let (q, m) = Members::of(inner, "q", &name)?;
        Ok(match name.as_str() {
            "entries" => DiaryQuery::Entries(entries::EntriesQuery::read(&q, m)?),
            "questions" => DiaryQuery::Questions(questions::QuestionsQuery::read(&q, m)?),
            "wants" => DiaryQuery::Wants(wants::WantsQuery::read(&q, m)?),
            "media" => DiaryQuery::Media(media::MediaQuery::read(&q, m)?),
            other => return Err(format!("diary: unknown part \"{other}\"")),
        })
    }
}

impl<'de> Deserialize<'de> for DiaryAction {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        DiaryAction::read(Value::deserialize(d)?).map_err(serde::de::Error::custom)
    }
}

impl<'de> Deserialize<'de> for DiaryQuery {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        DiaryQuery::read(Value::deserialize(d)?).map_err(serde::de::Error::custom)
    }
}

impl ViewModel for Diary {
    const CARD: Card = Card::Diary;
    type Read = DiaryRead;
    type Action = DiaryAction;
    type Query = DiaryQuery;
    type Done = Value;

    fn read(&self, cx: &Context) -> Result<DiaryRead, CoreError> {
        Ok(DiaryRead { questions: questions::load(cx).text(), max_questions: questions::MAX_QUESTIONS })
    }

    fn query(&self, cx: &Context, q: DiaryQuery) -> Result<Value, CoreError> {
        match q {
            DiaryQuery::Entries(q) => entries::query(cx, q),
            DiaryQuery::Questions(q) => questions::query(cx, q),
            DiaryQuery::Wants(q) => wants::query(cx, q),
            DiaryQuery::Media(q) => Ok(media::query(q)),
        }
    }

    fn act(&mut self, cx: &Context, action: DiaryAction) -> Result<Value, CoreError> {
        let done = match action {
            DiaryAction::Entries(a) => entries::act(cx, a)?,
            DiaryAction::Questions(a) => questions::act(cx, a)?,
            DiaryAction::Wants(a) => wants::act(cx, a)?,
        };
        cx.changes.changed(Card::Diary);
        Ok(done)
    }
}

// ── the store, as the web's door gives it ───────────────────────────────────

/// The stored text (`readLocal`: the shelf of refused writes included). An
/// error of the store below is passed on — on the web the door never errs
/// (`readLocal` answers `null`), natively a sealed value that does not open
/// is one: a writer must then not write a list that drops what it could not
/// read.
pub(crate) fn stored_text(cx: &Context, key: &LocalKey) -> Result<Option<String>, StoreError> {
    Ok(cx.store.get(key)?.map(|b| String::from_utf8_lossy(&b).into_owned()))
}

/// `readLocalList(key)`: the stored JSON list, `[]` for nothing, broken JSON
/// or anything that is not a list.
pub(crate) fn read_list(cx: &Context, key: &LocalKey) -> Result<Vec<Jv>, StoreError> {
    Ok(match stored_text(cx, key)? {
        Some(raw) if !raw.is_empty() => match Jv::parse(&raw) {
            Some(Jv::Arr(items)) => items,
            _ => Vec::new(),
        },
        _ => Vec::new(),
    })
}

/// `writeLocal`: `true` only when the store took it.
pub(crate) fn write(cx: &Context, key: &LocalKey, text: &str) -> bool {
    cx.store.put(key, text.as_bytes()).is_ok()
}

/// `placeLocal(key, text) !== "nowhere"`: stored, or refused but kept on the
/// door's shelf, where every later read sees it. The shelf keeps exactly the
/// refused text, so a read that gives it back says the text lies there.
pub(crate) fn place(cx: &Context, key: &LocalKey, text: &str) -> bool {
    write(cx, key, text) || stored_text(cx, key).ok().flatten().as_deref() == Some(text)
}

/// A refusal of the store below as the core's error.
pub(crate) fn unreadable(e: StoreError) -> CoreError {
    CoreError::Store(e)
}

/// What JavaScript threw where the web code threw (a `null` in a stored list
/// read as `w.id`): the call fails as it failed there.
pub(crate) fn type_error(what: &str) -> CoreError {
    CoreError::Format(format!("diary: TypeError: {what}"))
}

/// A stable order of `n` positions by `cmp` — JavaScript's `sort` is stable.
/// One merge sort for every list of the card: the standard library's sort is
/// generated once per comparator, a few KB of WebAssembly each.
pub(crate) fn stable_order(n: usize, cmp: &dyn Fn(usize, usize) -> Ordering) -> Vec<usize> {
    let mut v: Vec<usize> = (0..n).collect();
    let mut buf = v.clone();
    let mut width = 1;
    while width < n {
        let mut i = 0;
        while i < n {
            let mid = (i + width).min(n);
            let hi = (i + 2 * width).min(n);
            let (mut a, mut b, mut k) = (i, mid, i);
            while a < mid && b < hi {
                // The left one first unless the right one is strictly smaller.
                if cmp(v[b], v[a]) == Ordering::Less {
                    buf[k] = v[b];
                    b += 1;
                } else {
                    buf[k] = v[a];
                    a += 1;
                }
                k += 1;
            }
            buf[k..k + (mid - a)].copy_from_slice(&v[a..mid]);
            k += mid - a;
            buf[k..k + (hi - b)].copy_from_slice(&v[b..hi]);
            i += 2 * width;
        }
        std::mem::swap(&mut v, &mut buf);
        width *= 2;
    }
    v
}

/// A set of ids in the order they came (small lists; one plain vector keeps
/// the WebAssembly module smaller than a tree per element type).
#[derive(Debug, Default, Clone)]
pub struct IdSet(Vec<String>);

impl IdSet {
    pub fn insert(&mut self, id: &str) -> bool {
        if self.contains(id) {
            return false;
        }
        self.0.push(id.to_string());
        true
    }
    pub fn contains(&self, id: &str) -> bool {
        self.0.iter().any(|x| x == id)
    }
    pub fn into_vec(self) -> Vec<String> {
        self.0
    }
}
