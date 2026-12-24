//! The test mode's rules (card 0.130, N2 step 3642bl): what the test devices
//! must agree on across platforms — the test texts between partner devices
//! ([`text`]), the scenario table ([`table`]) and which of its scenarios a
//! device runs in what order, the capabilities from the probe's facts and the
//! partner half's answer to a call announcement ([`rules`]).
//!
//! **Only in a test build** (Aras 3653a: „Damit haben nur wir diesen Testteil
//! und kein Nutzer auf seinem Handy.“). This module exists only with the cargo
//! feature `test-module`: on the web it is the third WebAssembly module
//! `aregoland_testmode`, which only the test app's bundle loads
//! (`src/app/lib/testmode/testmode-core.ts`, never in a store bundle —
//! `scripts/check-store-bundle.mjs`); a native app links it only in its test
//! build. It is no module card and not part of the [`crate::viewmodel::AppModel`]
//! a person's app builds: card 0's `App` sits in the start module, every app
//! carries it, and a second face for card 0 would replace it in a native
//! model. So it has its own face, the same two halves a card's view model
//! has: [`TestMode::read`] (the table and the vocabularies) and
//! [`TestMode::query`] (`{"q": "<question>", …}`, unknown members refused).
//! It has no actions: it holds no state and writes nothing — the web (and each
//! native test app) measures, keeps the last-run times, drives chats and
//! calls, and hands the facts in.
//!
//! JSON crosses as [`Jv`]: JavaScript's member order, and strings as UTF-16
//! units — an error text cut by `slice` may end in half a surrogate pair, and
//! a test text may carry anything a partner sent. A number may also come as
//! the text `"NaN"`, `"Infinity"` or `"-Infinity"` (`JSON.stringify` would
//! turn those into `null`; the adapter sends `String(n)` for them).

use crate::js::JsObject;
use crate::jsv::jv::{u16s, Jv, U16};
use crate::viewmodel::CoreError;

pub mod rules;
pub mod table;
pub mod text;

use rules::{AnnounceAction, BusyFacts, Candidate, DeviceProbe, LastRun, OwnCall, QueueRow, QueueState, Waiting};
use text::AnnounceWaits;

/// The test mode's face (no state; one per page or app).
#[derive(Debug, Default, Clone, Copy)]
pub struct TestMode;

fn bad(what: impl std::fmt::Display) -> CoreError {
    CoreError::Format(format!("testmode: {what}"))
}

fn strs(list: &[&str]) -> Jv {
    Jv::Arr(list.iter().map(|s| Jv::s(s)).collect())
}

fn obj(members: Vec<(&str, Jv)>) -> Jv {
    let mut o = JsObject::new();
    for (k, v) in members {
        o.set(k, v);
    }
    Jv::Obj(o)
}

fn pair(a: (&str, U16), b: (&str, U16)) -> Jv {
    obj(vec![(a.0, Jv::Str(a.1)), (b.0, Jv::Str(b.1))])
}

/// A number as the adapter sends it (see the module's head).
fn number(v: &Jv, k: &str) -> Result<f64, CoreError> {
    match v {
        Jv::Num(n) => Ok(*n),
        Jv::Str(s) if *s == u16s("NaN") => Ok(f64::NAN),
        Jv::Str(s) if *s == u16s("Infinity") => Ok(f64::INFINITY),
        Jv::Str(s) if *s == u16s("-Infinity") => Ok(f64::NEG_INFINITY),
        _ => Err(bad(format!("{k} is no number"))),
    }
}

fn string<'a>(v: &'a Jv, k: &str) -> Result<&'a [u16], CoreError> {
    v.as_str().ok_or_else(|| bad(format!("{k} is no string")))
}

fn list<'a>(v: &'a Jv, k: &str) -> Result<&'a [Jv], CoreError> {
    match v {
        Jv::Arr(a) => Ok(a),
        _ => Err(bad(format!("{k} is no list"))),
    }
}

fn strings(v: &Jv, k: &str) -> Result<Vec<U16>, CoreError> {
    list(v, k)?.iter().map(|x| string(x, k).map(<[u16]>::to_vec)).collect()
}

/// One object's members, read by hand; a member nobody reads is refused.
struct Members<'a> {
    o: &'a JsObject<Jv>,
    read: Vec<&'static str>,
    what: &'static str,
}

impl<'a> Members<'a> {
    fn of(v: &'a Jv, what: &'static str) -> Result<Members<'a>, CoreError> {
        match v {
            Jv::Obj(o) => Ok(Members { o, read: Vec::new(), what }),
            _ => Err(bad(format!("{what} is no object"))),
        }
    }

    /// The member, `None` when absent (`undefined`).
    fn get(&mut self, k: &'static str) -> Option<&'a Jv> {
        self.read.push(k);
        self.o.get(k)
    }

    fn must(&mut self, k: &'static str) -> Result<&'a Jv, CoreError> {
        let what = self.what;
        self.get(k).ok_or_else(|| bad(format!("{what}: {k} missing")))
    }

    fn str(&mut self, k: &'static str) -> Result<&'a [u16], CoreError> {
        string(self.must(k)?, k)
    }

    /// Absent or `null` is `None` (the web's `?? ''`, `callee: null`).
    fn opt_str(&mut self, k: &'static str) -> Result<Option<&'a [u16]>, CoreError> {
        match self.get(k) {
            None | Some(Jv::Null) => Ok(None),
            Some(v) => string(v, k).map(Some),
        }
    }

    fn num(&mut self, k: &'static str) -> Result<f64, CoreError> {
        number(self.must(k)?, k)
    }

    /// Absent or `null` is `None`.
    fn opt_num(&mut self, k: &'static str) -> Result<Option<f64>, CoreError> {
        match self.get(k) {
            None | Some(Jv::Null) => Ok(None),
            Some(v) => number(v, k).map(Some),
        }
    }

    /// JavaScript's truthiness; absent is `false`.
    fn flag(&mut self, k: &'static str) -> bool {
        self.get(k).is_some_and(Jv::truthy)
    }

    fn done(self) -> Result<(), CoreError> {
        match self.o.keys().find(|k| !self.read.iter().any(|r| r == k)) {
            Some(k) => Err(bad(format!("{}: unknown member {k}", self.what))),
            None => Ok(()),
        }
    }
}

fn opt(v: Option<Jv>) -> Jv {
    v.unwrap_or(Jv::Null)
}

fn indices(v: Vec<usize>) -> Jv {
    Jv::Arr(v.into_iter().map(|i| Jv::Num(i as f64)).collect())
}

/// `[[peer, since, last], …]` — the busy line as it crosses.
fn line_of(v: &Jv, k: &str) -> Result<Vec<(U16, Waiting)>, CoreError> {
    list(v, k)?
        .iter()
        .map(|e| match list(e, k)? {
            [peer, since, last] => Ok((string(peer, k)?.to_vec(), Waiting { since: number(since, k)?, last: number(last, k)? })),
            _ => Err(bad(format!("{k}: an entry is no [peer, since, last]"))),
        })
        .collect()
}

/// `{at, loadedAt, red?}`, absent or `null` none.
fn last_of(v: Option<&Jv>) -> Result<Option<LastRun>, CoreError> {
    match v {
        None | Some(Jv::Null) => Ok(None),
        Some(l) => {
            let mut l = Members::of(l, "last")?;
            let run = LastRun { at: l.num("at")?, loaded_at: l.num("loadedAt")?, red: l.flag("red") };
            l.done()?;
            Ok(Some(run))
        }
    }
}

/// `[[section, at], …]` — the server's touched sections in its order.
fn touched_of(v: &Jv) -> Result<Vec<(U16, f64)>, CoreError> {
    list(v, "touched")?
        .iter()
        .map(|e| match list(e, "touched")? {
            [k, at] => Ok((string(k, "touched")?.to_vec(), number(at, "touched")?)),
            _ => Err(bad("touched: an entry is no [section, at]")),
        })
        .collect()
}

fn line_jv(line: &[(U16, Waiting)]) -> Jv {
    Jv::Arr(line.iter().map(|(p, w)| Jv::Arr(vec![Jv::Str(p.clone()), Jv::Num(w.since), Jv::Num(w.last)])).collect())
}

impl TestMode {
    /// The table and the vocabularies: the prefixes of the test texts, the
    /// categories in round order, the capabilities, the busy line's patience
    /// and every scenario's row.
    pub fn read(&self) -> Jv {
        let rows = table::SCENARIOS
            .iter()
            .map(|r| {
                let mut m = vec![
                    ("id", Jv::s(r.id)),
                    ("category", Jv::s(r.category)),
                    ("needs", strs(r.needs)),
                    ("sections", strs(r.sections)),
                    ("steps", strs(r.steps)),
                ];
                if let Some(e) = r.every_ms {
                    m.push(("everyMs", Jv::Num(e)));
                }
                obj(m)
            })
            .collect();
        obj(vec![
            (
                "prefixes",
                obj(vec![
                    ("test", Jv::s(text::TEST_PREFIX)),
                    ("receipt", Jv::s(text::RECEIPT_PREFIX)),
                    ("trail", Jv::s(text::TRAIL_PREFIX)),
                    ("houseInvite", Jv::s(text::HOUSE_INVITE_PREFIX)),
                ]),
            ),
            ("categories", strs(rules::CATEGORIES)),
            ("capabilities", strs(rules::CAPABILITIES)),
            ("waitingTtlMs", Jv::Num(rules::WAITING_TTL_MS)),
            ("announceFreshMs", Jv::Num(rules::ANNOUNCE_FRESH_MS)),
            ("scenarios", Jv::Arr(rows)),
        ])
    }

    /// Answers one question; a question of the wrong shape is
    /// [`CoreError::Format`] — never a guess.
    pub fn query(&self, q: &Jv) -> Result<Jv, CoreError> {
        let mut m = Members::of(q, "question")?;
        let name = String::from_utf16_lossy(m.str("q")?);
        let ret = match name.as_str() {
            "testText" => Jv::Str(text::test_text(m.str("scenario")?, m.str("nonce")?)),
            "readTestText" => opt(text::read_test_text(m.str("text")?).map(|(s, n)| pair(("scenario", s), ("nonce", n)))),
            "receiptText" => Jv::Str(text::receipt_text(m.str("nonce")?)),
            "busyNonce" => Jv::Str(text::busy_nonce(m.str("nonce")?)),
            "pausedNonce" => Jv::Str(text::paused_nonce(m.str("nonce")?)),
            "trailText" => Jv::Str(text::trail_text(m.str("nonce")?, m.str("text")?)),
            "readTrailText" => {
                let t = m.str("text")?;
                opt(text::read_trail_text(t, m.str("nonce")?).map(Jv::Str))
            }
            "callErrorText" => {
                let (failed, caller, callee) = (m.str("failed")?, m.str("caller")?, m.opt_str("callee")?);
                Jv::Str(text::call_error_text(failed, caller, callee, m.num("max")?))
            }
            "announceGaveUpText" => {
                let role = m.str("role")?;
                let minutes = m.num("minutes")?;
                let mut w = Members::of(m.must("waits")?, "waits")?;
                let waits = AnnounceWaits {
                    partner_busy: w.num("partnerBusy")?,
                    partner_paused: w.num("partnerPaused")?,
                    armed_here: w.num("armedHere")?,
                    in_call_here: w.num("inCallHere")?,
                    hidden_here: w.num("hiddenHere")?,
                    unanswered: w.num("unanswered")?,
                };
                w.done()?;
                Jv::Str(text::announce_gave_up_text(role, minutes, &waits))
            }
            "testFileName" => Jv::Str(text::test_file_name(m.str("scenario")?, m.str("nonce")?)),
            "testDocumentName" => Jv::Str(text::test_document_name(m.str("scenario")?, m.str("nonce")?)),
            "readTestFileName" => opt(text::read_test_file_name(m.opt_str("name")?).map(|(s, n)| pair(("scenario", s), ("nonce", n)))),
            "houseInviteText" => Jv::Str(text::house_invite_text(m.str("nonce")?, m.str("code")?)),
            "readHouseInviteText" => opt(text::read_house_invite_text(m.str("text")?).map(|(n, c)| pair(("nonce", n), ("code", c)))),
            "testHouseName" => Jv::Str(text::test_house_name(m.str("nonce")?)),
            "isTestHouseName" => Jv::Bool(text::is_test_house_name(m.opt_str("name")?)),
            "capabilities" => {
                let mut p = Members::of(m.must("probe")?, "probe")?;
                let probe = DeviceProbe {
                    video_inputs: p.num("videoInputs")?,
                    audio_inputs: p.num("audioInputs")?,
                    geolocation: p.flag("geolocation"),
                    webrtc: p.flag("webrtc"),
                    wake_when_closed: p.flag("wakeWhenClosed"),
                    system_notifications: p.flag("systemNotifications"),
                };
                p.done()?;
                strs(&rules::capabilities_from(&probe))
            }
            "withPartner" => {
                let caps = strings(m.must("caps")?, "caps")?;
                Jv::Arr(rules::with_partner(&caps, m.opt_num("partnerCount")?).into_iter().map(Jv::Str).collect())
            }
            "runnable" => {
                let mut cands = Vec::new();
                for s in list(m.must("list")?, "list")? {
                    let mut s = Members::of(s, "scenario")?;
                    cands.push(Candidate {
                        id: s.str("id")?.to_vec(),
                        category: s.str("category")?.to_vec(),
                        needs: strings(s.must("needs")?, "needs")?,
                        sections: strings(s.must("sections")?, "sections")?,
                        every_ms: s.opt_num("everyMs")?,
                        last: last_of(s.get("last"))?,
                    });
                    s.done()?;
                }
                let caps = strings(m.must("caps")?, "caps")?;
                let disabled = strings(m.must("disabled")?, "disabled")?;
                let touched = touched_of(m.must("touched")?)?;
                indices(rules::runnable(&cands, &caps, &disabled, &touched, m.num("pageLoadedAt")?, m.num("now")?))
            }
            "sectionTouched" => Jv::Bool(rules::section_touched(m.str("touched")?, m.str("section")?)),
            "orderRound" => {
                let mut rows = Vec::new();
                for s in list(m.must("list")?, "list")? {
                    let mut s = Members::of(s, "scenario")?;
                    let sections = strings(s.must("sections")?, "sections")?;
                    let last = last_of(s.get("last"))?;
                    s.done()?;
                    rows.push((sections, last));
                }
                let touched = touched_of(m.must("touched")?)?;
                indices(rules::order_round(&rows, &touched, m.num("pageLoadedAt")?))
            }
            "liftOf" => {
                let sections = strings(m.must("sections")?, "sections")?;
                let touched = touched_of(m.must("touched")?)?;
                let last = last_of(m.get("last"))?;
                let lift = rules::lift_of(&sections, &touched, last, m.num("pageLoadedAt")?);
                opt(lift.map(|(section, at)| obj(vec![("section", Jv::Str(section)), ("at", Jv::Num(at))])))
            }
            "roundQueue" => {
                let mut rows = Vec::new();
                for s in list(m.must("catalog")?, "catalog")? {
                    let mut s = Members::of(s, "scenario")?;
                    rows.push(QueueRow {
                        id: s.str("id")?.to_vec(),
                        category: s.str("category")?.to_vec(),
                        needs: strings(s.must("needs")?, "needs")?,
                        sections: strings(s.must("sections")?, "sections")?,
                        every_ms: s.opt_num("everyMs")?,
                        last: last_of(s.get("last"))?,
                    });
                    s.done()?;
                }
                let caps = strings(m.must("caps")?, "caps")?;
                let touched = touched_of(m.must("touched")?)?;
                let queue = rules::round_queue(&rows, &caps, &touched, m.num("pageLoadedAt")?, m.num("now")?);
                Jv::Arr(
                    queue
                        .into_iter()
                        .map(|(i, st)| {
                            let id = ("id", Jv::Str(rows[i].id.clone()));
                            match st {
                                QueueState::Front { section, at } => obj(vec![id, ("st", Jv::s("vorn")), ("s", Jv::Str(section)), ("t", Jv::Num(at))]),
                                QueueState::Row => obj(vec![id, ("st", Jv::s("reihe"))]),
                                QueueState::Pause { due } => obj(vec![id, ("st", Jv::s("pause")), ("due", Jv::Num(due))]),
                                QueueState::Not { needs } => obj(vec![id, ("st", Jv::s("nicht")), ("needs", Jv::Arr(needs.into_iter().map(Jv::Str).collect()))]),
                            }
                        })
                        .collect(),
                )
            }
            "announceAction" => {
                let nonce = m.str("nonce")?;
                let at = m.opt_num("at")?;
                let mine = strings(m.must("mine")?, "mine")?;
                let action = rules::announce_action(nonce, at, &mine, m.num("now")?);
                Jv::s(match action {
                    AnnounceAction::Answer => "answer",
                    AnnounceAction::Rearm => "rearm",
                    AnnounceAction::Skip => "skip",
                })
            }
            "callBusy" => {
                let own = match m.opt_str("own")? {
                    None => None,
                    Some(s) if s == u16s("announcing") => Some(OwnCall::Announcing),
                    Some(s) if s == u16s("calling") => Some(OwnCall::Calling),
                    Some(s) if s == u16s("waiting") => Some(OwnCall::Waiting),
                    Some(_) => return Err(bad("own is no call phase")),
                };
                let target = m.opt_str("target")?.map(<[u16]>::to_vec);
                let my_id = m.str("myId")?.to_vec();
                let from = m.str("from")?.to_vec();
                let mut armed = Vec::new();
                for e in list(m.must("armed")?, "armed")? {
                    match list(e, "armed")? {
                        [peer, until] => armed.push((string(peer, "armed")?.to_vec(), number(until, "armed")?)),
                        _ => return Err(bad("armed: an entry is no [peer, until]")),
                    }
                }
                let now = m.num("now")?;
                let waiting = match m.get("waiting") {
                    None | Some(Jv::Null) => Vec::new(),
                    Some(v) => line_of(v, "waiting")?,
                };
                let facts = BusyFacts {
                    own,
                    target,
                    my_id,
                    from,
                    armed,
                    now,
                    hidden: m.flag("hidden"),
                    serving: m.flag("serving"),
                    waiting,
                    own_since: m.opt_num("ownSince")?,
                    paused: m.flag("paused"),
                };
                Jv::Bool(rules::call_busy(&facts))
            }
            "noteWaiting" => {
                let mut line = line_of(m.must("line")?, "line")?;
                let from = m.str("from")?;
                rules::note_waiting(&mut line, from, m.num("now")?);
                line_jv(&line)
            }
            "callerDevice" => {
                let room = m.opt_str("roomId")?;
                opt(rules::caller_device(room, m.str("myId")?).map(Jv::Str))
            }
            other => return Err(bad(format!("no question {other:?}"))),
        };
        m.done()?;
        Ok(ret)
    }

    /// [`TestMode::query`] over JSON text, as the web's adapter calls it; the
    /// answer as `JSON.stringify` writes it (a lone surrogate as `\udxxx`).
    pub fn query_text(&self, q: &str) -> Result<String, CoreError> {
        let q = Jv::parse(q).ok_or_else(|| bad("the question is no JSON"))?;
        self.query(&q).map(|v| v.text())
    }
}

/// The web's face of the test module (`aregoland_testmode`).
#[cfg(target_arch = "wasm32")]
mod web {
    use wasm_bindgen::prelude::*;

    #[wasm_bindgen]
    pub struct TestCore(super::TestMode);

    #[wasm_bindgen]
    impl TestCore {
        #[wasm_bindgen(constructor)]
        #[allow(clippy::new_without_default)]
        pub fn new() -> TestCore {
            TestCore(super::TestMode)
        }

        /// The table and the vocabularies, as JSON.
        pub fn read(&self) -> String {
            self.0.read().text()
        }

        /// Answers one question (JSON), as JSON.
        pub fn query(&self, q: &str) -> Result<String, JsError> {
            self.0.query_text(q).map_err(|e| JsError::new(&e.to_string()))
        }
    }
}
