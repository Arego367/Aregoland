//! The test mode's rules (card 0.130, 3642bl) against the web app's vectors
//! (testmode.json; writer `scripts/native-shared/vectors/testmode.ts`,
//! written before the web ran them on the core): every question goes through
//! the JSON text face the web's adapter calls (`TestMode::query_text`) and
//! gives the answer the web's code gave — the test texts written and read,
//! the error texts cut in UTF-16 units, the capabilities, the selection and
//! the round's order, the busy decision and line, the scenario table.
//!
//! The file is read with the core's own JSON reader (`Jv`): it carries lone
//! surrogates, which serde_json refuses.

use aregoland_core::js::JsObject;
use aregoland_core::jsv::jv::Jv;
use aregoland_core::testmode::TestMode;

fn vectors() -> Jv {
    let p = format!("{}/../native/shared/generated/vectors/testmode.json", env!("CARGO_MANIFEST_DIR"));
    Jv::parse(&std::fs::read_to_string(p).unwrap()).expect("testmode.json is JSON")
}

fn at<'a>(v: &'a Jv, path: &str) -> &'a Jv {
    path.split('.').fold(v, |v, k| v.get(k).unwrap_or_else(|| panic!("no {k} in {path}")))
}

fn items(v: &Jv) -> &[Jv] {
    match v {
        Jv::Arr(a) => a,
        other => panic!("no list: {other:?}"),
    }
}

/// The same value, objects compared by members (the file sorts them).
fn same(a: &Jv, b: &Jv) -> bool {
    match (a, b) {
        (Jv::Obj(x), Jv::Obj(y)) => x.len() == y.len() && x.iter().all(|(k, v)| y.get(k).is_some_and(|w| same(v, w))),
        (Jv::Arr(x), Jv::Arr(y)) => x.len() == y.len() && x.iter().zip(y).all(|(v, w)| same(v, w)),
        (Jv::Num(x), Jv::Num(y)) => x == y,
        _ => a == b,
    }
}

/// `{"q": name, …members}` — absent members are left out, as `JSON.stringify`
/// drops `undefined`.
fn q(name: &str, members: Vec<(&str, Option<Jv>)>) -> Jv {
    let mut o = JsObject::new();
    o.set("q", Jv::s(name));
    for (k, v) in members {
        if let Some(v) = v {
            o.set(k, v);
        }
    }
    Jv::Obj(o)
}

/// Asks through the text face, as the adapter does.
fn ask(question: Jv) -> Jv {
    let text = TestMode.query_text(&question.text()).unwrap_or_else(|e| panic!("{}: {e}", question.text()));
    Jv::parse(&text).expect("the answer is JSON")
}

fn get(v: &Jv, k: &str) -> Option<Jv> {
    v.get(k).cloned()
}

/// `null` in the file for `undefined` in the writer: left out.
fn defined(v: &Jv, k: &str) -> Option<Jv> {
    v.get(k).filter(|x| **x != Jv::Null).cloned()
}

fn check(what: &str, got: Jv, want: &Jv) {
    assert!(same(&got, want), "{what}: got {} want {}", got.text(), want.text());
}

#[test]
fn the_table_and_the_vocabularies() {
    let v = vectors();
    let read = TestMode.read();
    check("prefixes", read.get("prefixes").unwrap().clone(), at(&v, "prefixes"));
    check("categories", read.get("categories").unwrap().clone(), at(&v, "vocab.categories"));
    check("capabilities", read.get("capabilities").unwrap().clone(), at(&v, "vocab.capabilities"));
    check("waitingTtlMs", read.get("waitingTtlMs").unwrap().clone(), at(&v, "vocab.waitingTtlMs"));
    check("announceFreshMs", read.get("announceFreshMs").unwrap().clone(), at(&v, "vocab.announceFreshMs"));
    check("table", read.get("scenarios").unwrap().clone(), at(&v, "table"));
}

#[test]
fn the_test_texts_written() {
    let v = vectors();
    for w in items(at(&v, "texts.write")) {
        let (s, n) = (get(w, "scenario"), get(w, "nonce"));
        check("testText", ask(q("testText", vec![("scenario", s.clone()), ("nonce", n.clone())])), at(w, "test"));
        check("receiptText", ask(q("receiptText", vec![("nonce", n.clone())])), at(w, "receipt"));
        let busy = ask(q("busyNonce", vec![("nonce", n.clone())]));
        check("busy receipt", ask(q("receiptText", vec![("nonce", Some(busy))])), at(w, "busy"));
        let paused = ask(q("pausedNonce", vec![("nonce", n.clone())]));
        check("paused receipt", ask(q("receiptText", vec![("nonce", Some(paused))])), at(w, "paused"));
        let mut trail = aregoland_core::jsv::jv::u16s("gesehen › ");
        trail.extend_from_slice(s.as_ref().unwrap().as_str().unwrap());
        check("trailText", ask(q("trailText", vec![("nonce", n.clone()), ("text", Some(Jv::Str(trail)))])), at(w, "trail"));
        check("testFileName", ask(q("testFileName", vec![("scenario", s.clone()), ("nonce", n.clone())])), at(w, "file"));
        check("houseInviteText", ask(q("houseInviteText", vec![("nonce", n.clone()), ("code", Some(Jv::s("ABCD2345")))])), at(w, "invite"));
        check("testHouseName", ask(q("testHouseName", vec![("nonce", n)])), at(w, "house"));
    }
}

#[test]
fn the_test_texts_read() {
    let v = vectors();
    for r in items(at(&v, "texts.read")) {
        check("readTestText", ask(q("readTestText", vec![("text", get(r, "text"))])), at(r, "ret"));
    }
    for r in items(at(&v, "texts.readFile")) {
        check("readTestFileName", ask(q("readTestFileName", vec![("name", defined(r, "name"))])), at(r, "ret"));
    }
    for r in items(at(&v, "texts.readInvite")) {
        check("readHouseInviteText", ask(q("readHouseInviteText", vec![("text", get(r, "text"))])), at(r, "ret"));
    }
    for r in items(at(&v, "texts.isHouse")) {
        check("isTestHouseName", ask(q("isTestHouseName", vec![("name", defined(r, "name"))])), at(r, "ret"));
    }
    for r in items(at(&v, "texts.readTrail")) {
        check("readTrailText", ask(q("readTrailText", vec![("text", get(r, "text")), ("nonce", get(r, "nonce"))])), at(r, "ret"));
    }
}

#[test]
fn the_error_texts() {
    let v = vectors();
    for r in items(at(&v, "texts.callError")) {
        let question = q("callErrorText", vec![("failed", get(r, "failed")), ("caller", get(r, "caller")), ("callee", get(r, "callee")), ("max", get(r, "max"))]);
        check("callErrorText", ask(question), at(r, "ret"));
    }
    for r in items(at(&v, "texts.announce")) {
        let question = q("announceGaveUpText", vec![("role", get(r, "role")), ("minutes", get(r, "minutes")), ("waits", get(r, "waits"))]);
        check("announceGaveUpText", ask(question), at(r, "ret"));
    }
}

#[test]
fn the_capabilities() {
    let v = vectors();
    for r in items(at(&v, "capabilities.probes")) {
        check("capabilities", ask(q("capabilities", vec![("probe", get(r, "probe"))])), at(r, "caps"));
    }
    for r in items(at(&v, "capabilities.partner")) {
        check("withPartner", ask(q("withPartner", vec![("caps", get(r, "caps")), ("partnerCount", get(r, "partnerCount"))])), at(r, "ret"));
    }
}

/// The ids of `list` at the answer's indices.
fn ids_at(list: &[Jv], answer: &Jv) -> Jv {
    Jv::Arr(items(answer).iter().map(|i| list[match i { Jv::Num(n) => *n as usize, _ => panic!("no index") }].get("id").unwrap().clone()).collect())
}

#[test]
fn the_selection() {
    let v = vectors();
    let fake = items(at(&v, "selection.fake"));
    let now = get(&v.get("selection").unwrap().clone(), "now");
    let candidates = |last_at: Option<&Jv>| {
        Jv::Arr(
            fake.iter()
                .map(|s| {
                    let mut o = JsObject::new();
                    for k in ["id", "category", "needs", "everyMs"] {
                        if let Some(x) = s.get(k) {
                            o.set(k, x.clone());
                        }
                    }
                    if let Some(a) = last_at.and_then(|l| l.get(&String::from_utf16_lossy(s.get("id").unwrap().as_str().unwrap()))) {
                        o.set("lastAt", a.clone());
                    }
                    Jv::Obj(o)
                })
                .collect(),
        )
    };
    for r in items(at(&v, "selection.runnable")) {
        let question = q("runnable", vec![("list", Some(candidates(r.get("lastAt")))), ("caps", get(r, "caps")), ("disabled", get(r, "disabled")), ("now", now.clone())]);
        check("runnable", ids_at(fake, &ask(question)), at(r, "ids"));
    }
    let all = Jv::Arr(["calls", "camera", "location", "partner"].iter().map(|c| Jv::s(c)).collect());
    let question = q("runnable", vec![("list", Some(candidates(None))), ("caps", Some(all)), ("disabled", Some(Jv::Arr(vec![]))), ("now", Some(Jv::Num(1.0e13)))]);
    check("runnable without a plan", ids_at(fake, &ask(question)), at(&v, "selection.noPlan"));

    // Over the core's own table: the selection the web gave over its catalog.
    let table = TestMode.read().get("scenarios").unwrap().clone();
    let rows = items(&table);
    let list = Jv::Arr(
        rows.iter()
            .map(|s| {
                let mut o = JsObject::new();
                for k in ["id", "category", "needs", "everyMs"] {
                    if let Some(x) = s.get(k) {
                        o.set(k, x.clone());
                    }
                }
                Jv::Obj(o)
            })
            .collect(),
    );
    for r in items(at(&v, "selection.real")) {
        let question = q("runnable", vec![("list", Some(list.clone())), ("caps", get(r, "caps")), ("disabled", Some(Jv::Arr(vec![]))), ("now", Some(Jv::Num(1.0e13)))]);
        check("runnable over the table", ids_at(rows, &ask(question)), at(r, "ids"));
    }

    for r in items(at(&v, "selection.sectionTouched")) {
        check("sectionTouched", ask(q("sectionTouched", vec![("touched", get(r, "touched")), ("section", get(r, "section"))])), at(r, "ret"));
    }

    let order_list = items(at(&v, "selection.orderList"));
    for r in items(at(&v, "selection.order")) {
        let runs = r.get("runs").unwrap();
        let list = Jv::Arr(
            order_list
                .iter()
                .map(|s| {
                    let mut o = JsObject::new();
                    o.set("sections", s.get("sections").unwrap().clone());
                    if let Some(l) = runs.get(&String::from_utf16_lossy(s.get("id").unwrap().as_str().unwrap())) {
                        o.set("last", l.clone());
                    }
                    Jv::Obj(o)
                })
                .collect(),
        );
        let touched = match r.get("touched").unwrap() {
            Jv::Obj(o) => Jv::Arr(o.iter().map(|(k, at)| Jv::Arr(vec![Jv::s(k), at.clone()])).collect()),
            _ => panic!("touched is no object"),
        };
        let question = q("orderRound", vec![("list", Some(list)), ("touched", Some(touched)), ("pageLoadedAt", get(r, "pageLoadedAt"))]);
        check("orderRound", ids_at(order_list, &ask(question)), at(r, "ids"));
    }

    let sections_of = |id: &Jv| order_list.iter().find(|s| s.get("id") == Some(id)).unwrap().get("sections").unwrap().clone();
    for r in items(at(&v, "selection.lift")) {
        let question = q(
            "liftOf",
            vec![
                ("sections", Some(sections_of(r.get("id").unwrap()))),
                ("touched", Some(entries(r.get("touched").unwrap()))),
                ("last", get(r, "last")),
                ("pageLoadedAt", get(r, "pageLoadedAt")),
            ],
        );
        check(&format!("liftOf {}", r.text()), ask(question), at(r, "ret"));
    }

    // The whole queue (3815): over the made-up catalog with sections, then over the core's table.
    let queue_rows = |cat: &[Jv], runs: Option<&Jv>| {
        Jv::Arr(
            cat.iter()
                .map(|s| {
                    let mut o = JsObject::new();
                    for k in ["id", "category", "needs", "sections", "everyMs"] {
                        if let Some(x) = s.get(k) {
                            o.set(k, x.clone());
                        }
                    }
                    if let Some(l) = runs.and_then(|r| r.get(&String::from_utf16_lossy(s.get("id").unwrap().as_str().unwrap()))) {
                        o.set("last", l.clone());
                    }
                    Jv::Obj(o)
                })
                .collect(),
        )
    };
    let queue_fake = items(at(&v, "selection.queueFake"));
    for r in items(at(&v, "selection.queue")) {
        let question = q(
            "roundQueue",
            vec![
                ("catalog", Some(queue_rows(queue_fake, r.get("runs")))),
                ("caps", get(r, "caps")),
                ("touched", Some(entries(r.get("touched").unwrap()))),
                ("pageLoadedAt", get(r, "pageLoadedAt")),
                ("now", get(r, "now")),
            ],
        );
        check(&format!("roundQueue {} {} {}", at(r, "caps").text(), at(r, "runs").text(), at(r, "touched").text()), ask(question), at(r, "ret"));
    }
    let mut house_call = JsObject::new();
    house_call.set("house.call", obj(vec![("at", Jv::Num(1_500.0)), ("loadedAt", Jv::Num(1_000.0))]));
    let real_touched = Jv::Arr(vec![
        Jv::Arr(vec![Jv::s("4.*"), Jv::Num(900.0)]),
        Jv::Arr(vec![Jv::s("6.73"), Jv::Num(800.0)]),
        Jv::Arr(vec![Jv::s("0.130"), Jv::Num(2_000.0)]),
    ]);
    for r in items(at(&v, "selection.queueReal")) {
        let question = q(
            "roundQueue",
            vec![
                ("catalog", Some(queue_rows(rows, Some(&Jv::Obj(house_call.clone()))))),
                ("caps", get(r, "caps")),
                ("touched", Some(real_touched.clone())),
                ("pageLoadedAt", Some(Jv::Num(1_500.0))),
                ("now", Some(Jv::Num(1_600.0))),
            ],
        );
        check(&format!("roundQueue over the table {}", at(r, "caps").text()), ask(question), at(r, "ret"));
    }
}

/// `{section: at, …}` → `[[section, at], …]` in the object's order, as the adapter sends it.
fn entries(v: &Jv) -> Jv {
    match v {
        Jv::Obj(o) => Jv::Arr(o.iter().map(|(k, at)| Jv::Arr(vec![Jv::s(k), at.clone()])).collect()),
        _ => panic!("touched is no object"),
    }
}

fn obj(members: Vec<(&str, Jv)>) -> Jv {
    let mut o = JsObject::new();
    for (k, v) in members {
        o.set(k, v);
    }
    Jv::Obj(o)
}

/// `[[peer, {until}], …]` → `[[peer, until], …]`, as the adapter sends it.
fn armed(v: &Jv) -> Jv {
    Jv::Arr(items(v).iter().map(|e| Jv::Arr(vec![items(e)[0].clone(), items(e)[1].get("until").unwrap().clone()])).collect())
}

/// `[[peer, {since, last}], …]` → `[[peer, since, last], …]`.
fn line(v: &Jv) -> Jv {
    Jv::Arr(
        items(v)
            .iter()
            .map(|e| {
                let w = &items(e)[1];
                Jv::Arr(vec![items(e)[0].clone(), w.get("since").unwrap().clone(), w.get("last").unwrap().clone()])
            })
            .collect(),
    )
}

fn index(v: &Jv) -> usize {
    match v {
        Jv::Num(n) => *n as usize,
        _ => panic!("no index"),
    }
}

#[test]
fn the_partner_half() {
    let v = vectors();
    let now = get(v.get("partner").unwrap(), "now");
    let armed_sets = items(at(&v, "partner.armed"));
    let waiting_sets = items(at(&v, "partner.waiting"));
    for r in items(at(&v, "partner.busy")) {
        let own_since = match r.get("ownSince").unwrap() {
            s if s.is_str("undefined") => None,
            other => Some(other.clone()),
        };
        let question = q(
            "callBusy",
            vec![
                ("own", get(r, "own")),
                ("target", get(r, "target")),
                ("myId", get(r, "myId")),
                ("from", Some(Jv::s("x"))),
                ("armed", Some(armed(&armed_sets[index(r.get("armed").unwrap())]))),
                ("now", now.clone()),
                ("waiting", Some(line(&waiting_sets[index(r.get("waiting").unwrap())]))),
                ("ownSince", own_since),
            ],
        );
        check(&format!("callBusy {}", r.text()), ask(question), at(r, "busy"));
    }
    for r in items(at(&v, "partner.busyFlags")) {
        let waiting = if r.get("waiting").unwrap().is_str("none") { Some(Jv::Arr(vec![])) } else { None };
        let question = q(
            "callBusy",
            vec![
                ("own", Some(Jv::Null)),
                ("target", Some(Jv::Null)),
                ("myId", Some(Jv::s("m"))),
                ("from", Some(Jv::s("x"))),
                ("armed", Some(Jv::Arr(vec![]))),
                ("now", now.clone()),
                ("hidden", get(r, "hidden")),
                ("paused", get(r, "paused")),
                ("serving", get(r, "serving")),
                ("waiting", waiting),
            ],
        );
        check(&format!("callBusy {}", r.text()), ask(question), at(r, "busy"));
    }
    for r in items(at(&v, "partner.callerDevice")) {
        check("callerDevice", ask(q("callerDevice", vec![("roomId", defined(r, "roomId")), ("myId", get(r, "myId"))])), at(r, "ret"));
    }
    for r in items(at(&v, "partner.announce")) {
        let at_ = match r.get("at").unwrap() {
            s if s.is_str("undefined") => None,
            other => Some(other.clone()),
        };
        let question = q("announceAction", vec![("nonce", get(r, "nonce")), ("at", at_), ("mine", get(r, "mine")), ("now", now.clone())]);
        check(&format!("announceAction {}", r.text()), ask(question), at(r, "ret"));
    }
    let mut state = Jv::Arr(vec![]);
    for r in items(at(&v, "partner.noteWaiting")) {
        state = ask(q("noteWaiting", vec![("line", Some(state)), ("from", get(r, "from")), ("now", get(r, "now"))]));
        check("noteWaiting", state.clone(), at(r, "line"));
    }
}
