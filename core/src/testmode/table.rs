//! The scenario table of the test mode (3461e, card 0.130): every scenario
//! all test devices carry, with what it needs, the card sections whose
//! function it runs and its steps. One table for every platform's test app —
//! the KZ keeps results under the id, the test-run screen shows „Schritt n
//! von m" from the steps (each step's text is
//! `testmode.scenario.<id>.steps.<step>`), and the round's order lifts a
//! scenario whose section a change touched (3550). What a scenario DOES stays
//! with each platform (the web's bodies are `testmode/catalog.ts`, keyed by
//! the id). Both name the same ids in the same order.
//! A new function brings its row here and its body there
//! (plan 3461a point 6).
//!
//! * `needs`: the capabilities a device must have (`rules::CAPABILITIES`).
//! * `sections`: the card sections it runs (3461aa).
//! * `every_ms`: at most one run in this time on a device (3483) — for a
//!   scenario that spends a pot the server keeps per address, which all test
//!   devices behind one connection share; `None`: every round.
//!
//! The list order is the catalog order within a category.

/// One scenario's row.
#[derive(Debug, Clone, Copy)]
pub struct Row {
    /// `<category>.<name>` — the KZ keeps results under it.
    pub id: &'static str,
    pub category: &'static str,
    pub needs: &'static [&'static str],
    pub sections: &'static [&'static str],
    pub steps: &'static [&'static str],
    pub every_ms: Option<f64>,
}

const MINUTE: f64 = 60_000.0;
const HOUR: f64 = 60.0 * MINUTE;
const DAY: f64 = 24.0 * HOUR;

const fn row(
    id: &'static str,
    category: &'static str,
    needs: &'static [&'static str],
    sections: &'static [&'static str],
    steps: &'static [&'static str],
    every_ms: Option<f64>,
) -> Row {
    Row { id, category, needs, sections, steps, every_ms }
}

/// Every scenario, in catalog order.
pub const SCENARIOS: &[Row] = &[
    row("connection.server-version", "connection", &[], &["0.130"], &["request", "answer"], None),
    row("connection.licences", "connection", &[], &["2.3.11"], &["local", "list", "whole"], None),
    row("connection.account", "connection", &[], &["3.1"], &["consent", "identity", "whoami"], None),
    row("connection.line-proof", "connection", &[], &["4.121", "0.74"], &["inbox", "replay", "second", "whoami", "bare"], None),
    row("connection.inbox-line", "connection", &[], &["4.19"], &["open", "pong", "dead", "back", "said", "shut", "ended"], None),
    // 5393d: the device vault keeps every raw value at most 512 characters (Apple WebKit's WAL).
    row("connection.device-vault", "connection", &[], &["0.88"], &["open", "short", "rewrite", "names"], None),
    row("connection.fsk-level", "connection", &[], &["2.4.13", "2.4.13a"], &["server", "device", "onboarding", "levels", "choose", "kept"], None),
    // 4945k: the EU wallet round trip as far as a device gets without a wallet — ready, signed start, pending.
    row("connection.eudi-wallet", "connection", &[], &["2.4.13c"], &["ready", "start", "pending"], None),
    // 4937u: App Einstellungen and Wolke › Speicher/Übertragen as read on this device — nothing set.
    row("connection.app-settings", "connection", &[], &["2.4.4", "2.4.26", "2.4.50", "2.4.51", "0.36"], &["language", "storage", "ask", "transfer", "words"], None),
    // 6503: English is the source — the English bundle took no German text at build, its count texts stand whole.
    row("connection.english-source", "connection", &[], &["0.30"], &["source", "plural"], None),
    // 6251aw: own-cloud addresses through the form's and the save path's rules (card 10 P14/P18/P26).
    row("connection.cloud-address", "connection", &[], &["10.4"], &["webdav", "nextcloud", "home-names", "s3"], None),
    // 4944i: Einstellungen › Sicherheit as read on this device — nothing switched.
    row("connection.security-settings", "connection", &[], &["2.4.44", "2.4.46", "2.8", "2.8.6"], &["locks", "key", "links", "words"], None),
    row("connection.wake-self", "connection", &["push"], &["2.4.48", "2.4.10", "4.68"], &["enabled", "send", "arrived"], None),
    row("connection.wake-sealed", "connection", &["push"], &["4.125"], &["key", "send", "arrived"], None),
    row("connection.wake-stranger", "connection", &[], &["4.117"], &["target", "send", "answer"], Some(30.0 * MINUTE)),
    // 6728: the wake-up pot per sender AND target (5/min) and per sender (15/min) —
    // 12 silent wakes to fresh ids; once an hour, the address pot is shared.
    row("connection.wake-group-pot", "connection", &[], &["2.4.9", "2.4.10"], &["group", "single"], Some(HOUR)),
    // 3483: the server gives one address 20 tasks an hour (support-outside.js
    // LIMITS.challengePerSender) — and the test devices share one. Every round
    // on every device ran into 429; once an hour each stays well below.
    row("connection.support-outside", "connection", &[], &["2.3.10"], &["challenge", "seal", "work", "send"], Some(HOUR)),
    row("connection.privacy-page", "connection", &[], &["2.3.7"], &["app", "page", "wording"], None),
    row("connection.root-house", "connection", &[], &["6.106"], &["root", "house"], None),
    row("connection.root-node-page", "connection", &[], &["6.73", "0.1.104"], &["page", "proof", "report"], None),
    row("connection.root-node-calendar", "connection", &[], &["6.54", "6.73"], &["node", "old-gone"], None),
    row("connection.node-pairing-code", "connection", &[], &["6.73"], &["register", "redeem", "foreign-key"], None),
    // 5357: the Nest take-over by code — reads only, nothing signed off.
    row("connection.nest-takeover", "connection", &[], &["10.87"], &["rule", "foreign", "own"], None),
    // 6931: a throwaway Nest leaves the account without a lock; no secret rotated.
    row("connection.nest-removal", "connection", &[], &["10.66", "2.7.11"], &["reasons", "button", "link", "remove", "refused", "note"], None),
    // 6606: a thrown Nest call — answers below CORS → refused, nothing answers → unreachable (10.25); stand-in addresses, no token.
    row("connection.nest-refused", "connection", &[], &["10.25"], &["rule", "refused", "unreachable", "texts"], None),
    // 5582: a node's house line address counts only as its granted key signed it.
    row("connection.house-line-check", "connection", &[], &["6.73"], &["sign", "check", "forged"], None),
    // 5527h: a house is founded only on its server — this device plays founder and node; the test house is taken off again.
    row("connection.node-founding", "connection", &[], &["6.53", "6.73"], &["register", "reach", "waiting", "claim", "confirm", "founded", "gone"], Some(HOUR)),
    // 5527al: the Testhaus node's storage over the house line — founder reads it, a wrong key is refused, the store kept; a plain member is refused.
    row("house.testhaus-storage", "house", &[], &["6.73"], &["read", "page", "refused", "kept", "member"], Some(DAY)),
    // 5528g: house monitoring — the screen's notices from made-up rows, the member tally frame, the Testhaus node's health through our server.
    row("house.node-monitoring", "house", &[], &["6.73"], &["words", "tally", "health"], Some(DAY)),
    // 5645c: the node's own frames over the house line — Wünsche (6.136) and page reports (6.67).
    row("connection.node-frames-line", "connection", &[], &["6.67", "6.136", "6.73"], &["no-line", "stamp", "once"], None),
    row("connection.accent-painted", "connection", &[], &["0.1.2"], &["table", "paint", "contrast"], None),
    // 6313: the demo (0.59) — the view ids max/maria/lea/lina, old and unknown values fall back to Max, the placeholder family with its invented contact ways; pure reads, nothing seeded.
    row("connection.demo-family", "connection", &[], &["0.59"], &["views", "names", "children"], None),
    // 6377: the line's path only from the selected candidate pair (0.68) — pair reading, the „ICE path" line, delivery „Notweg" text; invented stats, no line opened.
    row("connection.ice-path", "connection", &[], &["0.68"], &["pair", "text", "line"], None),
    row("connection.button-names", "connection", &[], &["0.3", "0.1.33"], &["menu", "toggle", "screen"], None),
    row("connection.select-touch", "connection", &[], &["0.1.32", "0.1.33"], &["scroll", "tap", "mouse"], None),
    // 5137: centred sheets carry no static transform; rows are hit where they stand (0.1, 0.1.8). 6882: a full dialog stays inside the area above the keyboard.
    row("connection.dialog-centre", "connection", &[], &["0.1", "0.1.8"], &["sheet", "card", "rows", "keyboard", "swipe"], None),
    // 5900: a squeezed button label wraps inside its button, never past its edges (0.1.7).
    // 7050: the buttons side by side in a bottom bar move to the next line before a word is split (0.1.124).
    row("connection.button-wrap", "connection", &[], &["0.1.7", "0.1.124"], &["row", "word", "tap", "lines"], None),
    // 5969: a region stands before its text; the text lands in the same node, same role (0.1.13, 0.1.64).
    row("connection.live-region", "connection", &[], &["0.1.13", "0.1.64"], &["frame", "error", "late"], None),
    // 6136: six fixed message kinds — glyph, tone and bold kind word per box; „Fehler:" on the error line (0.1.12, 0.1.56).
    row("connection.message-kinds", "connection", &[], &["0.1.12", "0.1.56"], &["boxes", "error", "plain"], None),
    // 6188: a phone field links as tel: only with a dialable number — public page Kontakt (6.102), emergency contacts (2.3.4).
    row("connection.tel-link", "connection", &[], &["6.102", "2.3.4"], &["rule", "page", "emergency"], None),
    // 6391: a long line in the readout box wraps with a hanging indent, no sideways scroll; copy hands out the stored text (0.1.46).
    row("connection.readout-wrap", "connection", &[], &["0.1.46"], &["draw", "no-sideways", "wrap", "copy"], None),
    // 6261: the chat's day bars — Heute/Gestern/date, none without a moment, words follow midnight (4.124).
    row("connection.chat-day-bar", "connection", &[], &["4.124"], &["label", "midnight", "cuts"], None),
    // 6513: the house member row's „sent" stays after a reload — read from the stored asked note, put back; profile and 8-day age (4.29, 4.30); 6795: a member without a device proof gives its key; 6853: my own ask is no yes, a heal ask stores nobody (4.17, 4.28).
    row("connection.sent-request-stays", "connection", &[], &["4.17", "4.28", "4.29", "4.30"], &["none", "asked", "profile", "aged", "key", "counter", "older", "removed"], None),
    // 6660: a contact out of a shared group — who gets „Einfügen", who asks the guardians (4.9, 4.15, 4.29); a co-member's request arrives with the switch off, a stranger's and a blocked member's do not (4.28, 4.30); real posts of made-up accounts, six hours apart.
    row("connection.group-contact", "connection", &[], &["4.9", "4.15", "4.28", "4.29", "4.30", "4.31"], &["rule", "card", "arrives", "guardians", "stranger", "blocked", "accept", "contact", "ask", "sent", "again"], Some(6.0 * HOUR)),
    row("connection.two-device-request", "connection", &[], &["4.28", "4.36"], &["once", "accept", "leftover", "opens", "decline"], Some(6.0 * HOUR)),
    // 6958: a request without a name is called by the AL-ID it brought — row, dialog, notice, guardian's card, after the yes (4.28, 4.9, 4.17); who set only a nickname sends it.
    row("connection.nameless-request", "connection", &[], &["4.28", "4.9", "4.17"], &["order", "row", "dialog", "notice", "guardian", "nickname", "accept"], Some(24.0 * HOUR)),
    // 7101: a request and a recommendation sent while the receiver's app is closed outlast its house line, its pair room and a frozen inbox line, and arrive at the running app (4.36, 4.26, 4.28).
    row("connection.closed-receiver", "connection", &[], &["4.26", "4.28", "4.36"], &["closed", "frozen", "opened", "answers"], Some(6.0 * HOUR)),
    // 6660: a contact link asks — nobody stands in the list before the owner's yes, also with the owner offline at the tap; somebody I have stays (4.33, 4.17).
    row("connection.contact-link", "connection", &[], &["4.33", "4.17"], &["sent", "accept", "known", "offline"], Some(6.0 * HOUR)),
    // 6660: who wrote it in a group chat — the order of names, never a device id; picture and name open the member window; a name learned later stands at old messages too (4.87, 4.15).
    row("connection.group-sender", "connection", &[], &["4.87", "4.15"], &["names", "chat", "open", "later"], None),
    // 6785: who may write into a group — a member's message is confirmed; one taken out, a sender posing as another device and an unknown group whose list lacks the sender are refused, each for its own reason (4.80).
    row("connection.group-guard", "connection", &[], &["4.80"], &["member", "removed", "posing", "unknown"], None),
    // 6660: a child's reset to safe settings — who sees it, „Abbrechen", what it throws, the server not reached, below 12; with stand-in switches, the device's own stay (2.4.52).
    row("connection.safe-reset", "connection", &[], &["2.4.52"], &["place", "cancel", "reset", "offline", "young"], None),
    // 6660w: the two switches for contact requests, asked of an account made for the run — the same refusal and the same plain answer at every age, one house against all, a blocked sender, the older one-switch route (4.30); the app's own request and the contact link's dialog say the refusal (4.28, 4.29).
    row("connection.request-switches", "connection", &[], &["4.28", "4.29", "4.30"], &["child", "untouched", "house-on", "house-off", "follow", "link-off", "blocked", "old-app", "link-dialog", "own-house"], Some(6.0 * HOUR)),
    // 6682: a contact released for a child — elternteil releases made-up people to the server child skript-kind, on order (kind stands at 12); the child asks, the guardian reads waiting, accepted, switched off (2.5.8, 4.17, 4.26, 4.30); a block reads as waiting; every release taken back.
    row("connection.release-answer", "connection", &["partner"], &["2.5.8", "4.17", "4.26", "4.30"], &["linked", "waiting", "accepted", "off", "again", "blocked", "gone"], None),
    // 6660: somebody who had asked the child is released: the child's pairing answers, it sends no request of its own (4:P77).
    row("connection.release-asked", "connection", &["partner"], &["4.9", "4.26", "4.30"], &["linked", "asked", "answered", "gone"], None),
    // 6296: the account part rosterTrust answers on the web (start module) — a stranger's roster refused, the own accepted (4.49, 4.51, 0.134.5).
    row("connection.roster-trust", "connection", &[], &["4.49", "4.51", "0.134.5"], &["stranger", "own"], None),
    // 6321: a contact's Nest card taken with its roster and found at the hand-over; a foreign key refused; the own roster carries the own card (10.62).
    row("connection.nest-card", "connection", &[], &["10.62"], &["made", "kept", "found", "foreign", "own"], None),
    // 4193p: „Neue Version bereit" in the banner row (0.1.79), a stand-in restart — nothing restarts.
    row("connection.update-ready", "connection", &[], &["0.1.79"], &["entry", "restart", "dismiss", "reopen"], None),
    // 5548: the silent restart after 10 min in the background, every platform (2.9.2).
    row("connection.silent-restart", "connection", &[], &["2.9.2"], &["rule", "typed"], None),
    // 3202br: what cover 3202 changed, on every test device — the notification
    // texts the page hands the closed-app paths (2.4.53), the seal key a short
    // code carries (4.17), the receive latch (0.35), the PC cloud folder (10.4).
    row("connection.notif-texts", "connection", &[], &["2.4.53"], &["table", "current", "merge", "greek"], None),
    row("connection.seal-cert", "connection", &[], &["4.17"], &["cert", "seal"], None),
    row("connection.listen-latch", "connection", &[], &["0.35"], &["open", "held"], None),
    row("connection.pc-folder", "connection", &[], &["10.4"], &["offer", "root"], None),
    // 5392c: the house cloud's provider chain per top folder (10.2), read only.
    row("connection.provider-chain", "connection", &[], &["10.2"], &["empty", "order", "secret", "offer"], None),
    row("connection.app-core", "connection", &[], &["0.134", "2.8", "2.4.2"], &["core", "age", "look", "lock"], None),
    // 5522c: the delivery queue on this device's core (0.56): one test order that never travels, read back, removed.
    row("connection.delivery-queue", "connection", &[], &["0.56"], &["park", "reads", "remove"], None),
    // 6863: another own device's rising count holds a text one brake, never longer; the contact's „not here" lifts it (0.79, 0.69).
    row("connection.brake-held", "connection", &["partner"], &["0.79", "0.69", "4.41", "4.77"], &["rising", "again", "missing", "line"], None),
    // 5743d: the ended-order sweep on this device's core (0.80) — the keep time, the swept families (the file queue among them), which ended orders leave, a left file parked anew only from my own bytes; made-up orders, nothing stored or sent.
    row("connection.ended-orders", "connection", &[], &["0.80"], &["keep", "families", "due", "resend"], None),
    // 6359: a device not reached for 30 days is given up — its orders leave, marked „nicht zugestellt".
    row("connection.give-up-device", "connection", &[], &["0.80"], &["window", "decide", "mark", "remove", "member-copy"], None),
    // 6469: a chat wake the last chat notice does not cover, and a catch-up flushed at hiding, never wait out a pause (2.4.10, 4.92).
    row("connection.held-wake-hidden", "connection", &[], &["2.4.10", "4.92"], &["revoke-last", "covered", "old-notice", "flushed"], None),
    // 6583: a wake-up's coarse notice names its sender before the content is here; day notices open the item (2.4.10, 4.68).
    row("connection.wake-names-sender", "connection", &[], &["2.4.10", "4.68"], &["message", "day", "held", "item"], None),
    // 7100: a tapped coarse notice opens the chat its wake's tags name, never the one with older unread; untagged and Kreis notices count only what came with them; made-up chats, dropped at the end.
    row("connection.notice-tap-chat", "connection", &[], &["4.69", "11.51"], &["tagged", "unknown", "waiting", "untagged", "kreis"], None),
    // 6595: the relay mailbox for people without a Nest, against the real relay with this device as recipient (4.132, 4.68).
    row("connection.relay-mailbox", "connection", &[], &["4.132", "4.68"], &["deposit", "many", "again", "restart", "refuse", "take", "empty"], None),
    // 3767i: the P2P line's frames on this device's start module (0.134.6).
    row("connection.p2p-frames", "connection", &[], &["0.134", "0.134.6"], &["pack", "frame", "olm", "ecdh"], None),
    // 4928u: the sync engine's change history on this device's core (0.134.8 part 4a), read only.
    row("connection.sync-history", "connection", &[], &["0.*", "0.134", "0.134.8"], &["horizon", "delta", "stored", "peer"], None),
    // 4092: the own-device mesh's pieces on this device's core (card 2 part
    // 7d under 2.10, 0.133): split, put back together, guards, a room dropped.
    row("connection.mesh-pieces", "connection", &[], &["2.10", "0.133"], &["split", "join", "refuse", "drop"], None),
    // 6040: the key-rotation card (2.7.11) — the open list trimmed to the account on the core (own list put back), the real card with made-up devices.
    row("connection.key-rotation-card", "connection", &[], &["2.7.11"], &["prune", "lines", "open", "empty"], None),
    row("connection.diagnostics", "connection", &[], &["2.3.6"], &["switch", "line", "text", "mask", "auto"], None),
    // 4998: the call diagnostics switch; on Android also the shell's own call store emptied when off.
    row("connection.call-diagnostics", "connection", &[], &["4.54"], &["switch", "line", "off", "native"], None),
    row("connection.help-requests", "connection", &[], &["2.3"], &["core", "list", "merge", "status", "files"], None),
    row("connection.money-prices", "connection", &[], &["9.9", "0.1.16"], &["plans", "button"], None),
    row("connection.money-girocode", "connection", &[], &["9.*", "9.3", "9.4"], &["build", "own", "foreign", "none"], None),
    // 3729d: the whole card — its rules run in the core's cards module (card
    // 0.134.5), so the run waits for that module and also asks the screen's
    // gate: this device's level decides whether Entdecken shows anything.
    row("connection.discover-categories", "connection", &[], &["8", "8.8", "8.11", "8.*"], &["gate", "stored", "live"], None),
    // 4433ab: long lists read and draw only what is near (0.1.117, 0.1.118), on this device only.
    row("connection.near-view", "connection", &[], &["0.1.117", "0.1.118"], &["near", "sticky", "tail"], None),
    // 4433ae: the grey placeholder of a list still being read (0.1.116), on this device only.
    row("connection.reading-list", "connection", &[], &["0.1.116"], &["quiet", "grey", "late"], None),
    // 4433t: the probe „Ladezeiten" (0.136) on every test device — only on the
    // tester's order (the web's body is `onOrder`): it moves the app's own screens.
    row("connection.load-times", "connection", &[], &["0.136", "0.1.118", "0.130"], &["start", "round1", "round2"], None),
    row("connection.dashboard", "connection", &[], &["3", "3.3", "3.*"], &["tiles", "columns", "start", "names"], None),
    // 4477ik: the native Menschen (4.140) reads people and labels as the web does — asked here as the Kotlin side asks.
    row("connection.native-people", "connection", &[], &["4.140"], &["contacts", "labels"], None),
    // 4477pi: what waits in „Mit dir geteilt" and its notice, asked as the native app asks (ShareGate, ShareConsent, NoticeGate).
    row("connection.native-share-consent", "connection", &[], &["4.140", "4.81", "5.6"], &["held", "person", "declined", "notice"], None),
    // 6912k: a waiting share never takes the app down at the start.
    row("connection.withdrawn-share", "connection", &[], &["4.81", "5.6"], &["filed", "late", "removed", "announced"], None),
    row("connection.waiting-share", "connection", &[], &["4.81"], &["broken", "early"], None),
    // 4872: a restart opens the setting „Startseite", the remembered place only on a reload in the same run.
    row("connection.start-after-restart", "connection", &[], &["0.17", "2.4.35"], &["mark", "reload", "restart"], None),
    row("connection.diary", "connection", &[], &["12", "12.2", "12.5", "12.6", "12.7", "12.9", "12.*"], &["write", "read", "lookback", "mood", "questions", "delete"], None),
    row("connection.vault", "connection", &[], &["13", "13.1", "13.2", "13.3", "13.4", "13.5", "13.10", "13.12", "13.13", "13.*", "0.134"], &["write", "read", "code", "link", "generate", "edit", "card", "delete"], None),
    row("connection.pairing-guards", "connection", &[], &["2", "2.7.2", "2.7.19", "2.6.4a", "2.*"], &["code", "ack", "device-code", "inbox", "fingerprint"], None),
    row("connection.cooking", "connection", &[], &["14.*", "14.1", "14.2"], &["recipe", "plan", "rename", "settings", "share", "delete"], None),
    // 5262: the form „Neues Rezept" — own units, amount as number and unit, note and minutes stored; 5262j: media sealed on the device.
    row("connection.cooking-form", "connection", &[], &["14.2"], &["units", "amount", "steps", "media", "words"], None),
    // 4123 (card 11 11.31, 0.1.37): the timetable's subjects, the week that
    // switches by itself, the view that stays on the device, the time field's
    // places — local only, the test plan dropped at the end. 4316: a subject
    // keeps a free colour from the appointments' colour row.
    row("family.timetable-subjects", "family", &[], &["11.31", "11.59", "0.1.37"], &["subject", "legacy", "week", "view", "colour", "time", "gone"], None),
    // 4234 (card 11 11.31): the times as a chain, a double lesson split on one
    // day, holidays computed on the device, sick days, links — local only.
    row("family.timetable-chain", "family", &[], &["11.31", "11.59"], &["chain", "split", "free", "sick", "links", "gone"], None),
    // 4938 (card 11 11.31): „Duplizieren" — a copy into the same group is named
    // „(Kopie)" and takes everything along, one into another group keeps its
    // name — local only, the test plans dropped at the end.
    row("family.timetable-copy", "family", &[], &["11.31"], &["same", "elsewhere", "gone"], None),
    // 4650 (card 6 6.11): „Krank" only with its consent per report, the board
    // names it only then — local only, a test house no device knows.
    row("house.absence-sick-consent", "house", &[], &["6.11"], &["refused", "consented", "unstated", "gone", "founder"], None),
    // 3749e: also '11.*' — a sheet touching card 11 as a whole is covered only by a
    // scenario that names the whole card (3461dk); this one runs the card's core part.
    row("connection.circle-core", "connection", &[], &["11.1", "11.51", "11.53", "11.*"], &["tile", "news", "queues"], None),
    // 4007i: '6.*' — a sheet touching card 6 as a whole is covered only by a
    // scenario that names the whole card (3461dk); this one runs the house
    // sync's rules on the core (6.141, part 2b).
    row("connection.house-sync-core", "connection", &[], &["6.141", "6.*"], &["audience", "merge", "roster"], None),
    // '10.*': a sheet touching card 10 as a whole is covered only by a scenario
    // that names the whole card (3461dk); this one runs the card's core parts.
    row("connection.cloud-core", "connection", &[], &["10.*", "10.41", "10.42", "10.43", "10.44", "10.45", "10.46", "10.47", "10.48"], &["restore", "listing", "parts", "offload", "answer", "cut", "holders"], None),
    row("connection.cloud-index", "connection", &[], &["10.*", "10.29", "10.6", "10.1"], &["guess", "resolve", "bookmark", "index"], None),
    // 6803: trash and final delete — own cloud with bookmarks, a made-up house without its storage, the refusal inside the open dialog.
    row("connection.cloud-trash", "connection", &[], &["10.16"], &["trash", "restore", "date", "purge", "no-storage", "dialog"], Some(24.0 * HOUR)),
    // 7093: the open list of the own cloud and its open trash follow the index without being left.
    row("connection.cloud-open-list", "connection", &[], &["10.5", "10.16"], &["folder", "trash"], None),
    row("connection.folder-key-late", "connection", &[], &["10.7"], &["arrives", "refusal"], None),
    row("connection.delete-answer", "connection", &[], &["10.7", "6.74"], &["open", "declined", "tap", "again", "accepted", "bare", "others", "quiet"], None),
    // 5213: the own cloud's GDPR model (10.10) — the upload form sealed, §7 names the own cloud providers, the public page word for word; nothing uploaded.
    row("connection.cloud-privacy", "connection", &[], &["10.10"], &["seal", "statement", "page"], None),
    row("connection.device-back", "connection", &[], &["0.91"], &["router", "arrow", "leave"], None),
    // 6437d: the mirror start sweep's counters as figures; step sweep checks it rewrote only what changed (0.11).
    row("connection.native-store", "connection", &[], &["0.130", "0.11"], &["boot", "list", "write", "read", "sweep"], None),
    row("connection.folder-hands", "connection", &[], &["10.61"], &["known", "guard", "picked"], None),
    row("connection.nest-folders", "connection", &[], &["10.14", "10.61"], &["level", "nest"], None),
    row("connection.folder-sync-round", "connection", &[], &["10.61", "10.13"], &["plan", "round", "drop"], None),
    row("connection.nest-at-rest", "connection", &[], &["10.64", "10.13"], &["seal", "round", "drop"], None),
    // 5672: kept mail rows and bodies padded to size buckets still open on this device (10.79).
    row("connection.nest-mail-padded", "connection", &[], &["10.79", "10.64"], &["row", "plan", "open"], None),
    // 5670: a guest place — this device's storage voucher; on a Nest here, open + withdraw (10.77, 10.75).
    row("connection.nest-guest-place", "connection", &[], &["10.77", "10.75"], &["voucher", "line", "open", "withdraw"], None),
    // 5737: a Nest invitation to a partner over the pair line; its decline withdraws the place (10.77).
    row("connection.nest-invite", "connection", &["partner"], &["10.77", "10.76", "10.83"], &["partner", "offer", "listed", "declined", "gone", "cleared"], None),
    // 5739: the partner device accepts a Nest invitation (the guest's „Annehmen", 10.82) — at most once per 30 days per test Nest (ceo 5739d).
    row("connection.nest-invite-accept", "connection", &["partner"], &["10.82", "10.77", "10.81", "10.93"], &["partner", "room", "offer", "active", "guest2", "removed", "kept"], None),
    // 5671: the rescue found by its mark alone, without a place tag; a foreign mark refused (10.78, 10.22).
    row("connection.nest-place-recovery", "connection", &[], &["10.78", "10.22"], &["state", "fetch", "foreign"], None),
    // 5673: a child's place — opened on a Nest here, shown to the owner with its share only, withdrawn (10.80, 10.75).
    row("connection.nest-child-place", "connection", &[], &["10.80", "10.75"], &["open", "list", "withdraw"], None),
    // 5713: a further person device is vouched for — own recovery key at the server, in the vault, an unvouched link refused (2.7.22).
    row("connection.person-voucher", "connection", &[], &["2.7.22"], &["key", "vault", "refused"], None),
    // 5124: the Nest sign-in on the wire against stand-ins — never the token, sealed and remembered.
    row("connection.nest-sign-in", "connection", &[], &["10.34", "10.63", "10.90", "10.93", "10.94", "10.95", "10.96"], &["sign", "seal", "kept", "sign2", "power", "emergency", "verified", "sealed2", "plain2", "held3", "material", "refs2"], None),
    row("calls.notif-permission", "calls", &[], &["2.4.9"], &["state", "notice", "allowed"], None),
    // 4943m (card 2 2.4.12, 2.4.31): sound, trigger switches and trigger texts as the gate reads them; read only.
    row("connection.notif-switches", "connection", &[], &["2.4.12", "2.4.31"], &["sound", "switches", "texts"], None),
    // 4470 (card 4 4.131): the call's sound output — the call bar's rule, and in
    // the Android app outside a call the shell's route, a pick and the release.
    row("calls.audio-route", "calls", &[], &["4.131"], &["rule", "route", "pick", "release"], None),
    // 5102i (card 4 4.59): the caller's ring window on this device's call machine — a callee that accepted on its lock screen stretches it, capped at 120 s; its in-call 'accepted' opens a fresh one; without either the ring ends the call. Nothing is sent.
    row("calls.accept-window", "calls", &[], &["4.59"], &["ring", "pending", "capped", "accepted", "timeout"], None),
    // 5287 (card 4 4.136): the switch „Anrufe über den Server starten" on this
    // device — never set reads on; off, a call starts with every candidate type;
    // on, relay-only when this device has relay credentials. Restored after.
    row("calls.relay-start", "calls", &[], &["4.136"], &["default", "off", "on", "words"], None),
    // 5586 (card 4 4.136/4.137, card 10 10.74): the own Nest as the call relay —
    // the probe red and green, the call's source, a relaying Nest green, the fallback list.
    row("calls.nest-relay", "calls", &[], &["4.136", "4.137", "10.74"], &["probe", "source", "nest", "fallback"], None),
    // 5335 (card 4 4.139): who a 1:1 call asks about first — a stranger yes,
    // a contact, my guardian and a linked child no; judged from own data only.
    row("calls.no-contact-ask", "calls", &[], &["4.139", "4.60"], &["stranger", "contact", "family", "words"], None),
    // 5335g (card 4 4.128): „Um Rückruf bitten" on this device's core — when a
    // request is open or closed, where „Keine Antwort" offers it; read only.
    row("calls.callback-request", "calls", &[], &["4.128"], &["open", "closed", "no-answer", "words"], None),
    // 5406p (card 4 4.138): a line the Android shell writes to its call store
    // reaches the open page at once (no drain) and stands in the call trail.
    row("calls.native-trail", "calls", &[], &["4.138"], &["live", "trail"], None),
    // 6216g (card 2 2.4.11, P321): one call rings once — a standing call
    // notification and the in-app ringtone never sound together (Android shell probe).
    row("calls.one-ring", "calls", &[], &["2.4.11", "4.138"], &["notice-first", "cancel-foreign", "ring-first", "trail"], None),
    // 4893 (card 4 4.133): the camera on and off in a running voice call —
    // two calls of the page, the call's own renegotiation.
    row("calls.camera-switch", "calls", &[], &["4.133", "4.131"], &["free", "voice", "camera", "on", "off", "again"], None),
    // 6847: who has no camera sees the others in a video call, 1:1 and house; no picture stays standing after a later change.
    row("calls.cameraless-caller", "calls", &[], &["4.133", "4.135", "6.25", "11.12"], &["free", "refused", "missing", "house-start", "house-join", "released"], None),
    // 7069: a recorded video call shows every camera the other side turned on while it ran. 7126: who agreed sees the recording and can end it.
    row("calls.recording", "calls", &[], &["4.61", "4.133"], &["free", "sign", "record", "played"], None),
    // 6831: a microphone the system took and a screen share that failed say so in the call window; a tap brings the microphone back.
    row("calls.own-trouble", "calls", &[], &["4.133", "4.61", "6.25", "11.12"], &["free", "one", "house"], None),
    // 6169 (card 4 4.136): a video call whose caller candidates were lost while
    // it rang, their nonces already burnt at the far end — the resends after the
    // answer go as new signals and connect it (diagnosis #385/#386).
    row("calls.lost-candidates", "calls", &[], &["4.136"], &["free", "lost", "connected"], None),
    // 5043: the own screen shared in a running 1:1 call (a drawn picture stands in for the picker).
    row("calls.screen-share", "calls", &[], &["4.135", "4.61", "4.95"], &["free", "voice", "share", "seen", "stop"], None),
    // 6842: the Linux app's real screen capture — the desktop's own picker, answered by the test app's shell.
    row("calls.screen-capture", "calls", &[], &["4.126", "4.135", "6.25"], &["free", "cancel", "share", "seen", "stop"], None),
    // 6764: camera and screen added to a running house/group call are decoded by
    // the others, who hear on throughout; a late joiner gets the running share.
    row("calls.mid-call-media", "calls", &[], &["6.25", "11.12"], &["free", "voice", "camera-on", "camera-off", "camera-again", "server-line", "share", "late"], None),
    // 6818: two in a call without a way to each other: both stay listed, both
    // calls say so, and the line comes back by itself once there is a way.
    row("calls.unreachable", "calls", &[], &["6.25", "11.12"], &["free", "unreachable", "circle", "again", "place"], None),
    // 5042: a running group call seen by the members not in it — the notice
    // filed, its names, full, my own call, the end and a notice gone stale.
    row("calls.group-live", "calls", &[], &["11.12", "11.1", "11.2"], &["notice", "names", "full", "mine", "left", "ended", "stale"], None),
    // 5087: the group call's split for 3 and 4 with the own tile (5058) —
    // every case of the pure split rule, and the device's remembered choice.
    row("calls.group-split", "calls", &[], &["11.12", "6.25"], &["split", "remembered"], None),
    // 6760: the call key between a guest and a member of a house call who are no contacts.
    row("calls.guest-key", "calls", &[], &["6.25", "4.12"], &["peers", "sender", "key"], None),
    // 6900: a group call's keys, made and received while the key store is full.
    row("calls.full-store-keys", "calls", &[], &["11.12", "0.48"], &["own", "peers", "gone"], None),
    // 6897: the key store has room left; red on WebKit before it is full.
    row("connection.store-room", "connection", &[], &["0.48"], &["measure", "room"], None),
    // 6912: contact and calendar lists and the guardian anchor while the key store is full.
    row("connection.full-store-lists", "connection", &[], &["0.48", "4.8", "4.22", "4.28", "4.78", "4.105", "5.6", "6.40"], &["contacts", "groups", "calendar", "timetable", "anchor", "guardian"], None),
    // 6916: the other lists and the permissions on them while the key store is full.
    row("connection.full-store-rest", "connection", &[], &["0.1.92", "0.48", "2.1.19", "2.5.3b", "4.49", "4.86", "10.15", "10.46"], &["themes", "pictures", "notices", "people", "consent", "devices", "contact"], None),
    // 6930: what was learned about people nothing here names any more goes after 30 days.
    row("connection.learned-keys", "connection", &[], &["2.5.20"], &["gone", "fresh", "named"], None),
    // 6575x: the delivery door with a made-up wire — order, receipt id, clearing, wake.
    row("connection.delivery-door", "connection", &[], &["0.57", "0.131"], &["table", "park", "receipt", "clear", "wake", "nest", "outside"], None),
    // 6785: the call screen drawn in Greek — no word of it is fixed in the code.
    row("calls.call-words", "calls", &[], &["6.25", "11.12"], &["free", "tiles", "own"], None),
    // 6755: every button on a call tile whole and reachable, in low, narrow and upright windows.
    row("calls.tile-buttons", "calls", &[], &["6.25", "11.12"], &["free", "sheets", "low", "narrow", "upright", "still"], None),
    // 7134: a call that rings over an open window of the app is answered with one tap.
    row("calls.ring-over-dialog", "calls", &[], &["4.61", "0.1.8", "0.1.33"], &["dialog", "warning", "menu"], None),
    // 6873: the own microphone and camera button after a moderator's mute, and one tap back.
    row("calls.moderator-mute", "calls", &[], &["6.25", "11.12"], &["free", "muted", "on", "own", "camera"], None),
    // 6785: the website settings and the emergency hotlines, drawn in Greek like the call screen.
    row("house.website-words", "house", &[], &["6.107"], &["states", "ask", "sheets"], None),
    row("connection.emergency-words", "connection", &[], &["2.3.4", "0.27"], &["tab", "lock"], None),
    // 6785: the data export's readable files, read in Greek; the server's information word for word known.
    row("connection.export-words", "connection", &[], &["2.6.7"], &["notes", "information"], None),
    // 6785: the notices before the start, in the chosen language without a language file.
    row("connection.boot-notices", "connection", &[], &["0.30", "0.88", "0.1.76"], &["words", "copy"], None),
    row("house.public-page-words", "house", &[], &["6.102", "6.106", "0.39", "0.1.104", "2.3.10"], &["page", "report", "others"], None),
    // 6735: the video call's hidden controls stay reachable by key, focus and screen reader.
    row("calls.controls-keyboard", "calls", &[], &["6.25", "11.12", "4.90"], &["hidden", "key", "focus"], None),
    // 6743: the speaking mark follows the sound that arrives, never a live but silent track.
    row("calls.speaking-mark", "calls", &[], &["6.25", "11.12"], &["energy", "silent", "talking", "drawn"], None),
    row("connection.native-handover", "connection", &[], &["0.12", "0.13", "0.91", "0.132"], &["boot", "mirror", "seal", "files", "open"], None),
    row("location.gps-place-name", "location", &[], &["3.6"], &["lookup", "name"], None),
    // 6882: the weather's city search above the keyboard — real screen, made-up hits, no place stored (3.5).
    row("location.weather-search", "location", &[], &["3.5"], &["open", "hits", "view", "close"], None),
    row("connection.hardware-key", "connection", &[], &["0.130"], &["offered", "make", "sign"], None),
    row("connection.silent-keystore", "connection", &[], &["4.36", "4.49", "2.5", "10.27", "6.100"], &["no-touch", "sign", "roster", "child-notice", "cert"], None),
    // Every run adds and removes a device in the account's list — six hours apart is enough.
    row("connection.vault-extension", "connection", &[], &["13.8", "13.9"], &["key", "link", "peers", "unlink", "removed"], Some(6.0 * HOUR)),
    // 4460aj: which vault entry belongs to a page or an app, and the passkey site check; read only.
    row("connection.vault-match", "connection", &[], &["13.7", "13.11"], &["domain", "match", "passkey"], None),
    row("connection.seal-key-open", "connection", &[], &["2.5.8", "6.7", "6.74"], &["target", "guardian", "join", "cloud"], None),
    row("connection.no-directory", "connection", &[], &["2.4.6"], &["bare", "search"], None),
    row("connection.request-switch", "connection", &[], &["4.30"], &["read", "gate"], None),
    // 4936o: messages and calls from strangers, each its own rule; nothing is set. 7097: `again` hands a made-up stranger's message in twice.
    row("connection.stranger-rules", "connection", &[], &["4.12"], &["carry", "messages", "calls", "again"], None),
    // 5444g: the browser's call push gate (service worker mirror and its adapter); read only.
    row("connection.sw-call-gate", "connection", &[], &["4.111"], &["payload", "stored", "contact", "stranger", "group"], None),
    // 4936af: the Menschen list and its settings on the device's own data; read only.
    row("connection.people-list", "connection", &[], &["4.3", "4.4", "4.5", "4.16", "2.4", "4.9", "11.47"], &["tabs", "sort", "search", "add", "pairing", "holds", "visibility"], None),
    // 6084: a contact sorted into the own Menschen tabs — made-up tabs and contacts on the core, the store put back; nothing is sent.
    row("connection.contact-tabs", "connection", &[], &["4.3", "4.4", "4.23"], &["sort", "drop", "filter", "label", "page"], None),
    // 6053: the contact page's „Über …" card and the phone/e-mail/address in the shared profile — built on made-up stores, never sent.
    row("connection.about-card", "connection", &[], &["4.21", "4.22", "4.23", "2.4.7"], &["build", "receive", "rows", "card"], None),
    // 5181d: 2.2 — one's own contact code (the card on „QR-Code" and on „Kontakt hinzufügen", 4.16).
    row("connection.own-code", "connection", &[], &["2.2", "2.2.1", "2.2.1a", "2.2.1b", "2.2.1c", "4.16"], &["register", "scan", "used", "share"], None),
    // 5766e: 2.1.1 — one's own AL-ID: the proven /whoami names it, the device mirrors it, a bare ask gets none.
    row("connection.al-id", "connection", &[], &["2.1.1"], &["proven", "mirror", "bare"], None),
    // 5600: a run of starts asks /eudi/recover no more once the server confirmed the anchor.
    row("connection.anchor-start", "connection", &[], &["2.7.10", "3.17"], &["confirmed", "quiet", "shared"], None),
    // 5818: 2.7.16 — every registered pot in a named row of the reconnect question, the own-device pots basics; read only.
    row("connection.restore-groups", "connection", &[], &["2.7.16"], &["registered", "named", "basics"], None),
    row("connection.child-anchor-gate", "connection", &["partner"], &["2.5.20"], &["partners", "refused"], None),
    row("connection.young-join", "connection", &[], &["6.91"], &["level", "refused"], None),
    row("connection.eudi-sandbox", "connection", &[], &["2.4.13c"], &["info", "csr"], None),
    row("connection.contacts", "connection", &["partner"], &["4.28"], &["partners", "request", "mutual"], None),
    // 5133: 4.126 — the Linux app's direct line (pair room, a picture over the data channel, call audio both ways).
    row("connection.pair-rooms", "connection", &["partner"], &["4.73", "4.126"], &["partners", "chats", "rooms"], None),
    // 6674h: WebRTC broken while signaling lives, and the shared line closed without its close event.
    row("connection.line-rebuild", "connection", &["partner"], &["4.65"], &["partner", "rebuild", "text", "line"], None),
    row("connection.guardian-targets", "connection", &[], &["4.57"], &["world", "guardian", "stranger"], None),
    row("connection.guardian-approve", "connection", &[], &["4.26"], &["world", "guardian", "stranger"], None),
    // 6088: the contact detail's name rule and „Teilen" sealed for the target, taken by the server, refused in a foreign name.
    // 6328: plus the recommendation row's preview and a group member named by the shared label (4.29, 4.15).
    row("connection.contact-detail-share", "connection", &[], &["4.23", "4.29", "4.15"], &["world", "name", "preview", "member", "seal", "share", "forged"], None),
    // 6298: add-way — „Kontakt hinzufügen" first on Einstellungen › Menschen › Kontakte (4.16).
    // 6416: tab-name — „Neuer Reiter" refuses a preset list's or an own tab's name (4.3).
    row("connection.menschen-pages", "connection", &[], &["0.1.124", "0.1.61", "4.3", "4.16", "4.55"], &["list", "pages", "add-way", "tab-name", "back", "gear", "delete", "relic"], None),
    // 6051k: „Daten löschen" at the bottom of the profile, gone from the Wolke; each row asks, „Abbrechen" deletes nothing.
    // 6137: a chat report stays on the device (saved, nothing to /support/report); the server refuses chat reports and still takes house reports.
    row("connection.report-stays", "connection", &[], &["0.1.104", "0.134.4", "0.134.11"], &["window", "save", "list", "door"], None),
    row("connection.data-deletion-profile", "connection", &[], &["2.1", "2.1.10", "2.1.20", "2.4.27", "2.4.28"], &["place", "wolke", "ask", "follow"], None),
    row("connection.house-heartbeat", "connection", &[], &["6.22"], &["world", "heartbeat", "stranger", "fsk"], None),
    // 6007: the public search as another adult sees it, and the founder key the pre-join read hands.
    row("connection.house-discover", "connection", &[], &["6.15"], &["world", "listed", "founder-key"], None),
    row("connection.house-mirror", "connection", &[], &["6.140"], &["travels", "entries"], None),
    row("connection.founder-devices", "connection", &[], &["6.73"], &["own-houses", "other-houses"], None),
    // 5063e (card 6 6.138): its step „leave" is a member leaving on its own and the founder applying it within 120 s.
    row("house.family", "house", &["partner"], &["6.7", "6.14", "6.53", "6.87", "6.98", "6.138"], &["world", "found", "invite", "adult", "adultIn", "leave", "close"], Some(HOUR)),
    // 6527: a parent and his child below 12 (script accounts) join the standing Testhaus by the founder's code — the child only over its guardian — and are taken out again.
    row("house.guardian-join", "house", &["partner"], &["6.7", "6.14", "6.91", "6.73"], &["line", "world", "order", "parent", "stranger", "parentIn", "childAlone", "consent", "childIn", "founder-back"], Some(DAY)),
    // 4893: camera-on/-off — the own camera on and off in the running house voice call.
    row("house.call", "house", &["calls"], &["6.25"], &["found", "free", "join", "seated", "camera-on", "camera-off", "leave", "close"], Some(HOUR)),
    // 5794: the standing test house on dev — upkeep, once a day; edge-laptop founds and holds it.
    row("house.testhaus", "house", &[], &["6.73", "6.22", "6.27"], &["house", "level", "node", "members", "line", "mls"], Some(DAY)),
    // 5794j: pairs the test node with the Testhaus — only on the tester's order (Code S in, Code A out).
    row("house.testhaus-pair", "house", &[], &["6.73"], &["order", "redeem", "claim", "anchor"], None),
    // 6598e: takes a node off the Testhaus (the test node moved machines) — only on the tester's order.
    row("house.testhaus-unpair", "house", &[], &["6.73"], &["order", "revoke", "grant"], None),
    // 5646: the house's frames over the Testhaus' node line both ways — room join, node backfill, sync from the founder.
    row("house.transport", "house", &[], &["6.73"], &["line", "room", "node", "sync"], Some(HOUR)),
    // 5661: a house call in the Testhaus over its node — joined, relay, a question under its id (P242), a member's signals and leave over the node (5661c), hung up; the sound over the node's own TURN and SFU (5661d), both cameras over the SFU (6802), a moderator's mute and the way back over it (6873).
    row("house.node-call", "house", &["calls"], &["6.25", "6.73"], &["line", "free", "join", "relay", "turn", "question", "member", "signals", "third", "third-ticket", "member-left", "leave", "sfu", "sfu-sound", "sfu-picture", "sfu-mute"], Some(HOUR)),
    // 6765: a house call on the house screen whose window becomes wide — same view, the duration and the microphone button go on.
    row("house.call-widen", "house", &["calls"], &["6.25"], &["free", "call", "narrow", "wide", "back", "leave"], Some(HOUR)),
    // 6525f: P185 — a task the founder made while a member was away reaches it from the Testhaus' node while the founder is away too (both step off the server, away.ts).
    row("house.member-away", "house", &["partner"], &["6.73", "6.34"], &["line", "order", "away", "node", "founder-back"], Some(DAY)),
    // 6525m: P186 — J (freund) joins the MLS Testhaus under a fresh probe profile while the founder is off the server; the node admits it and takes it into the house group.
    row("house.member-join-away", "house", &["partner"], &["6.73", "6.27"], &["line", "order", "leave", "join", "mls", "welcome", "founder-back", "back"], Some(DAY)),
    // 6525bp: P36 — a real posting block on a Testhaus member (android-erwachsen) set, lifted and set again by the founder; the blocked member keeps receiving the house state, its input closes and opens live.
    row("house.post-block", "house", &["partner"], &["6.65", "6.73"], &["line", "set", "closed", "channel", "row", "lift", "again", "founder-back"], Some(DAY)),
    // 6525bw: P10 — a chat the founder deletes goes at a member online and at one that was away, and stays gone.
    row("house.folder-ticks-pair", "house", &["partner"], &["6.74", "10.7"], &["line", "made", "trash", "restore", "upload", "founder-back"], Some(DAY)),
    row("house.chat-delete", "house", &["partner"], &["6.50", "6.73"], &["line", "made", "online", "away", "back", "stays", "others", "founder-back"], Some(DAY)),
    // 6525cd: P180 — a member opens a post the node hands back while its author (the founder) is off the server.
    row("house.author-away", "house", &["partner"], &["6.73"], &["line", "written", "room", "open", "founder-back"], Some(DAY)),
    // 6525ce: P27 — a member's chat made while the founder was away survives the founder's offline description change.
    row("house.chat-founder-away", "house", &["partner"], &["6.50", "6.73"], &["line", "role", "made", "founder", "kept", "lists", "gone", "founder-back"], Some(DAY)),
    // 5526f: P352–P355 — a member off its line is woken by the Testhaus' node (browser: the node's own Web Push) and pulls the house after the wake.
    row("house.node-wake", "house", &["partner", "push"], &["6.73", "4.68"], &["line", "subscribed", "order", "away", "wake", "pull", "founder"], Some(DAY)),
    // 6580: a house/channel line waiting out a grown pause is built at once when the network comes back (or the page turns visible).
    row("house.line-online", "house", &[], &["6.129", "6.130"], &["grow", "online", "refused", "visible", "standing", "window"], None),
    // 6299: P67 — „Auf der Webseite zeigen" puts only the flagged appointment onto the Testhaus page and calendar.ics (test node's page, 6.73).
    row("house.web-events", "house", &[], &["6.55", "6.102"], &["page", "blocks", "on", "off", "tidy"], Some(DAY)),
    // 3964: P152's held house call with a question standing — only on the
    // tester's order (the web's body is `onOrder`), never in the round.
    row("house.call-questions", "house", &["calls", "partner"], &["2.5", "6.25"], &["linked", "found", "invite", "childIn", "call", "childCall", "question", "held", "leave", "close"], None),
    // 3964i: the server child (skript-kind) becomes elternteil's child below
    // 12 — P152's child; only on the tester's order, like the one above.
    row("family.child-setup", "family", &["partner"], &["2.5", "2.5.3a", "2.5.14"], &["partner", "ticket", "request", "confirm", "level", "linked"], None),
    // 4014az: one report of skript-kind over the sealed child→guardian bridge (4.38), acknowledged by a guardian device; on order.
    row("family.guardian-relay", "family", &["partner"], &["4.38"], &["linked", "relay"], None),
    // 7124: somebody redeems the code of a child below 12 — its guardian is asked, the child gets no contact (4.9, 4.17); on order.
    row("family.child-code", "family", &["partner"], &["4.9", "4.17"], &["linked", "redeem", "asked", "kept"], None),
    // 7091: a contact request to a child below 12 — one card at its guardian however many devices the asker has, nothing at the child (4.31); on order. From 12 on: connection.group-contact `arrives`, `guardians`.
    row("family.child-request", "family", &["partner"], &["4.31", "4.9", "4.28"], &["linked", "asked", "once", "kept"], None),
    // 7099: a braked release names the wait in the contact's row — real page, the server's answer made up (2.5.8, 4.26).
    row("family.release-brake", "family", &[], &["2.5.8", "4.26"], &["linked", "open", "braked"], None),
    // 7099: the change history, guardian's and child's page with made-up entries, forged notes refused; nothing recorded (2.5.9).
    row("family.history", "family", &[], &["2.5.9"], &["forged", "newest", "all"], None),
    // 4150c: card 2's guardian delivery on the core (2.10 core module, 2.5.20), asked only — nothing sent, no mark written.
    row("family.guardian-delivery", "family", &[], &["2.10", "2.5.20"], &["refusals", "stamp", "forms", "waiting"], None),
    // 4175i: a child under 12, an invitation not from its guardian waits for his yes (4.81, 11.5, 0.1.88), asked only — nothing held, nothing sent.
    row("family.child-calendar-invite", "family", &[], &["4.81", "11.5", "0.1.88"], &["digest", "past", "withdraw", "when"], None),
    row("house.page-text", "house", &[], &["0.1.102", "0.1.28", "0.1.25"], &["write", "page", "paste"], None),
    row("house.mls-remove", "house", &[], &["6.27"], &["group", "remove", "lockedOut", "stays"], None),
    // 5642c: the house sync's rules on this device's core (6.23) — version order, bounded jump, member/guest/unlisted cut, removal tombstones; a made-up house in memory, nothing sent.
    row("house.version-sync", "house", &[], &["6.23"], &["order", "bounded", "cut", "removal"], None),
    // 5922c: a deleted chat reaches a member that was away (6.50) — named deletion by the list right only, the ask again on coming back; made-up chats and houses in memory, nothing sent.
    row("house.list-delete", "house", &[], &["6.50"], &["named", "return"], None),
    // 6306b: a chat a guest lost sight of is not deleted and comes back when shown again (6.50); made-up chat ids in memory, nothing sent.
    row("house.list-sight-back", "house", &[], &["6.50"], &["split", "back", "stale"], None),
    // 5686e: the soft block on this device's core (6.65) — which block holds, no self block, the moderator's kept blocks, the report mark; made-up blocks in memory, nothing sent.
    row("house.soft-block", "house", &[], &["6.65"], &["active", "self", "kept", "mark"], None),
    // 5726c: the reporting system on this device's core (6.63) — kept by the target role, the reporter's own copy too; the per-recipient cut; the report message's mark. A made-up house in memory, nothing sent.
    row("house.reports", "house", &[], &["6.63"], &["role", "recipient", "message"], None),
    // 6178: a child's care times (6.45) go to the child, its guardians and the sender's own devices — never to the founder, an admin or another member without guardianship; which care blocks count. 6527: kind's among the standing Testhaus' real members, nothing stored or sent.
    row("house.child-care-times", "house", &[], &["6.45"], &["guardian", "others", "summary", "words"], None),
    row("house.child-tasks", "house", &[], &["6.34d"], &["listed", "calendar", "card", "linked"], None),
    // 5921c: the role matrix on this device's core (6.79, 6.51, 6.71) — the block-and-ban right of an Admin + „Helfer“ holder follows the role switch, an unsigned matrix never replaces the held one, an older sender is shown the newer matrix; a made-up house in memory, nothing sent.
    row("house.role-matrix", "house", &[], &["6.79", "6.51", "6.71"], &["holder", "unsigned", "behind"], None),
    // 4008a: the house sync's line on this device's core (6.141), made-up houses in memory.
    row("house.line", "house", &[], &["6.141"], &["wake", "admit", "gated"], Some(HOUR)),
    // 4882f: Buchungs-Slots on this device's core (6.12), a made-up Vorlage removed at the end — nothing distributed.
    row("house.booking", "house", &[], &["6.12"], &["date", "book", "cancel", "counter", "join"], None),
    // 4895: the Haus leave on this device's core (6.99) — signed without a touch, checked, the founder's key from the roster; a made-up house, nothing stored or sent.
    row("house.full-store-member", "house", &[], &["6.7", "0.48"], &["listed", "kept", "stored"], None),
    row("house.leave", "house", &[], &["6.99"], &["sign", "check", "key"], None),
    // 5282: an admin's role assignment as the founder takes it (6.76, 6:P31) — this device the founder of a made-up house, a throwaway delegate; nothing stored or sent.
    row("house.role-grant", "house", &[], &["6.76"], &["delegation", "grant", "refused"], None),
    // 4982i: a house's own roles renamed and deleted on this device's core (6.3) — a made-up house in memory, nothing stored or sent.
    row("house.custom-roles", "house", &[], &["6.3"], &["rename", "delete", "sight", "words"], None),
    // 4950i: Einstellungen › Haus as read on this device (2.4.33, 2.4.24, 2.4.22) — each house's two switches, its notification pill, the network helper, „Anhänge und Bilder", the group words; nothing is set.
    row("house.settings", "house", &[], &["2.4.33", "2.4.24", "2.4.22"], &["list", "notif", "helper", "transfer", "words"], None),
    // 5924c: the house attachment storage as read on this device (6.34c) — the set folder named by the synced index, never its id; a house not here has none. Nothing set or sent.
    row("house.attachment-storage", "house", &[], &["6.34c"], &["name", "missing", "words"], None),
    // 6177: no „zuletzt hier" (6.81) — a roster merge drops `lastSeen` (also an old sender's), the travelling state carries none, the texts are gone. Made-up members, nothing stored or sent.
    row("house.no-last-seen", "house", &[], &["6.81", "6.26"], &["merge", "payload", "words"], None),
    // 6039: a list row's two-stage trash says what it does — „Entfernen" for a house member (6.46), „Löschen" where the entry is destroyed (5.43); a made-up row off-screen, nothing stored or sent.
    row("house.member-remove-label", "house", &[], &["6.46", "5.43"], &["remove", "delete", "missing"], None),
    // 6825: a house count of one reads in the singular („1 Raum", „1 Kanal") — the real rooms tab with a made-up house off-screen, nothing stored or sent.
    // 7102: a decision and a delete are offered only where the others' devices take them.
    row("house.delete-offers", "house", &[], &["6.74", "10.7"], &["admin", "authorised", "founder", "founder-second", "second", "room", "trash"], None),
    row("house.folder-ticks", "house", &[], &["6.74", "10.7"], &["none", "delete", "upload", "mark"], None),
    row("house.delete-readers", "house", &[], &["6.74", "10.7"], &["sent", "snapshot", "kept", "old"], None),
    // 6575ao: the index of a house's cloud — the newest state counts, houses stay apart, only signed records of a member are taken, a late folder, a signed deletion, catching up; made-up houses, nothing sent.
    row("house.cloud-index", "house", &[], &["10.53"], &["newest", "apart", "signed", "maker", "waits", "deleted", "caught-up"], None),
    // 7107: the access to a house's storage lies on every device of the founder and the managers, goes when the right or the device goes, and accepting a delete request works on a second device.
    row("house.storage-access", "house", &[], &["6.74", "10.7"], &["holders", "taken", "founder-second", "manager-second", "withdrawn", "member", "claimed"], None),
    // 7012: a house cleared from this device leaves nothing in any store that keeps something per house, another house keeps all; what older versions left goes at start.
    row("house.purge", "house", &[], &["6.98"], &["cleared", "leftover"], None),
    row("house.counts", "house", &[], &["6.9", "0.26"], &["rooms", "words"], None),
    row("house.delete-stages", "house", &[], &["0.1.8", "6.2", "4.23", "6.50"], &["emoji", "template", "house", "contact", "chat"], None),
    // 6008f: the founder side on the core, made-up houses — age-level sets (6.49), a failed anchor kept and cleared (6.112), a hand-over without our approval refused and ordered (6.117). Nothing leaves the device.
    row("house.founder-side", "house", &[], &["6.49", "6.112", "6.117"], &["levels", "anchor", "transfer", "newer"], None),
    // 6008g: the contact share link on this device, a made-up card — round trip, refusal, what the server reads (4.33). Nothing leaves the device.
    row("connection.share-link", "connection", &[], &["4.33"], &["link", "refuse", "server"], None),
    // 6008g: withdrawing a call approval on the core, made-up child and contact — pot id, signed answer, stamp, forged answers change nothing (4.45).
    row("family.revoke-call", "family", &[], &["4.45"], &["pot", "signed", "stamp", "forged"], None),
    // 6008h: the existing guardian's consent to a second one, made-up ids — strings, a consent that holds for its request only, a foreign question refused (2.5.3b). Nothing is stored or sent.
    row("family.second-guardian", "family", &[], &["2.5.3b"], &["strings", "consent", "refuse", "foreign"], None),
    // 7105: a link request says who asks, both sides, the other side made up over the real server — asked back, named, kept, told only to the guardian from the code, handed to the existing guardian (2.5.3a, 2.5.3b). Nobody confirms.
    row("family.link-name", "family", &[], &["2.5.3a", "2.5.3b"], &["asked", "named", "kept", "shut", "told", "second"], Some(24.0 * HOUR)),
    // 6008h: a member continues under another own identity, made-up house in memory — statement, re-key, founder start (6.137). Nothing is stored or sent.
    row("house.member-continue", "house", &[], &["6.137"], &["statement", "rekey", "founder"], None),
    row("chat.text", "chat", &["partner"], &["4.41", "4.42"], &["partner", "send", "receipt"], None),
    // 5984ba: outbox-first — the text sits in its queue until the partner's receipt clears it, queue and send history both (4.77).
    row("chat.receipt-queue", "chat", &["partner"], &["4.77"], &["partner", "send", "receipt", "cleared"], None),
    row("chat.read-mark", "chat", &["partner"], &["4.129"], &["partner", "answer", "read", "mark"], None),
    // 4892ag: the background fetch on one device — sign rule, wake-up to the page, Nest mail on a message wake-up (4.132, 0.1.68).
    row("chat.background-fetch", "chat", &[], &["4.132", "0.1.68"], &["sign", "wake", "nest"], None),
    // 6290: the ticks behind the time over the core's fold, made-up devices — only here, sent, delivered, group count, not deliverable, words (0.1.68). Nothing is stored or sent.
    row("chat.delivery-ticks", "chat", &[], &["0.1.68", "4.132", "0.89"], &["here", "sent", "delivered", "group", "undeliverable", "words"], None),
    // 5595d: a file on its way into a chat on one device — kind, running, stopped after 20 s, second head, handed over (0.1.111).
    row("chat.incoming-transfer", "chat", &[], &["0.1.111"], &["kind", "running", "stalled", "second-head", "end"], None),
    // 5984ci: the waiting chat signals and the history restore on one device, made-up rooms — correction, deletion, clear, restore (4.89, 4.85). Nothing is stored or sent.
    row("chat.signal-queues", "chat", &[], &["4.89", "4.85"], &["edit", "delete", "clear", "restore"], None),
    // 7137: corrected and deleted messages between the own devices, two made-up conversations — correction, deletion, deletion before the message, chat deleted for both, one id in two chats (4.49). Only notes of made-up ids travel.
    // 7140: a group message corrected or deleted by its author, as a member's device takes it — nobody else changes it, a deletion before its message holds, the waiting entry keeps its group (4.89); the menu's delete entries (4.64). A made-up group, nothing is sent.
    row("chat.group-signals", "chat", &[], &["4.89", "4.64"], &["author", "foreign", "early", "queue", "menu"], None),
    row("chat.deleted-stays", "chat", &[], &["4.49"], &["corrected", "deleted", "early", "cleared", "foreign"], None),
    row("media.picture", "media", &["partner"], &["4.72", "4.75", "4.126"], &["partner", "send", "receipt", "delete-both"], None),
    row("media.pictures", "media", &["partner"], &["4.72"], &["partner", "send", "receipt"], None),
    row("media.moment-video-cellular", "media", &[], &["11.9"], &["rule", "words"], None),
    // 5230: an audio in a moment (11.9, P125) — a voice file without a type known by its ending, a PDF refused, the Opus place stripped, a WAV's length read as a tile reads it, the receive rule; built in memory, nothing stored or sent.
    row("media.moment-audio", "media", &[], &["11.9"], &["pick", "strip", "length", "receive", "words"], None),
    // 4118: the smiley in the moment comment line — the chat's picker loads.
    row("media.moment-comment-emoji", "media", &[], &["11.9"], &["picker", "words"], None),
    // 5196: „Moment teilen" › „Aufnehmen" › Sprachnachricht — the microphone opens, a short recording is an audio a moment takes, a cancelled one keeps nothing.
    row("media.moment-capture", "media", &["microphone"], &["11.9"], &["record", "cancel", "words"], None),
    // 5365: „Aufnehmen" › Foto / Video without a camera app and the chat's camera — the app's own viewfinder: a camera is named, the frame is a photo at most PHOTO_MAX_EDGE, a short recording is a video, each refusal has its sentence. Nothing stored or sent.
    row("media.moment-camera", "media", &["camera", "microphone"], &["11.9", "4.74"], &["here", "photo", "video", "refusal", "words"], None),
    // 5365l: the chat camera — Plus › Kamera: camera opens video-only, the frame is a photo at most PHOTO_MAX_EDGE, sent to a partner (drawn to 64 px), confirmed.
    row("media.chat-camera", "media", &["camera", "partner"], &["4.74"], &["open", "shot", "partner", "send", "receipt"], None),
    // 5438c (card 4 4.63, card 6 6.24, card 12 12.4): the chat's, house chat's and diary's voice recorders ask the microphone with the 48 kHz wish and record in this engine's type; a short recording hands back bytes of that type. Nothing stored or sent.
    row("media.voice-recorders", "media", &["microphone"], &["4.63", "6.24", "11.9", "12.4"], &["type", "record", "length", "words"], None),
    // 4949k: Einstellungen › Kreis as read on this device (11.8, 11.9) — the keep rule as its two switches, Empfangen, Teilen, the Kreis Vorrang, „An diesem Tag", „Ausgeblendet", the group words; nothing is set.
    row("media.kreis-settings", "media", &[], &["11.8", "11.9"], &["keep", "receive", "sharing", "transfer", "on-this-day", "hidden", "words"], None),
    // 4006 (card 11 11.20): the group attachments' head, sender binding and
    // queue on the core, local only.
    row("media.group-attachment", "media", &[], &["11.20"], &["head", "binding", "queue", "withdrawn"], None),
    // 4317 (card 10 10.15a/10.15b): „An wen senden?" offers and hands over; in
    // the Android app the phone gallery and the share inbox answer — read only.
    row("media.phone-gallery", "media", &[], &["10.15a", "10.15b"], &["targets", "handoff", "gallery", "inbox"], None),
    // 4896 (card 10 10.7, 10.66): the Haus file to a member's own cloud — the copy sealed for the member only, the size limit, no stranger's carried copy taken, and the door my Nest hands a member who holds no card of it; local only.
    row("media.member-copy", "media", &[], &["10.7", "10.66"], &["seal", "limits", "keeps", "gate", "door"], None),
    // 6575x: the outbox of a house file for a member — answers, chunks, full, house gone.
    row("media.member-outbox", "media", &[], &["10.51", "10.53"], &["offer", "answers", "again", "chunks", "full", "house", "own-devices"], None),
    // 4352c (card 0 0.79): a sister device fetches the bytes of a waiting file —
    // the check against the order on made-up bytes; in the app, a question for
    // a made-up medium over the own byte mesh that nobody holds. Nothing filed.
    row("media.file-orders", "media", &[], &["0.79"], &["match", "ask"], None),
    // 4355a (card 0 0.79, card 10 10.62, 10.66): the packet a waiting order carries for
    // my Nest — none to myself or on a foreign line; with an own Nest a packet
    // for a made-up device opens only with its key, holds exactly the packet,
    // and my signature does not hold for a changed one. 4355w (10.65): a waiting
    // file's bytes go up to a Nest once under the order's id, come back only for
    // the right hash, and go once the order is gone — on an in-memory Nest, this
    // device's core deciding. Nothing sent or parked. 6616 (card 0 0.73): `admit`
    // also checks that every frame another ear reads stays without a refused line.
    row("connection.nest-carry", "connection", &[], &["0.73", "0.79", "10.62", "10.65", "10.66"], &["admit", "none", "transit", "seal", "tamper"], None),
    // 5975 C6 (card 10 10.62 „Option C", card 0 0.80): my own Nest holds a
    // probe mail this device sends it as a contact — `held` signed, an ask
    // answered `held`, the late signed receipt once this device took it;
    // `undeliverable` from a probe that asks its Nest for a short hold
    // (Nest 1.79, probe tag only, 5–120 s) instead of 7 days.
    row("connection.nest-mail-held", "connection", &[], &["10.62", "0.80"], &["held", "ask", "taken", "undeliverable"], None),
    // 6291 (card 10 10.62, card 4 4.132): my own Nest wakes my devices when it
    // keeps new mail — a probe mail this device sends it as a contact is kept,
    // and a `message` wake-up reaches this page through the push path within
    // 60 s and makes it ask its Nest (Nest 1.90; a device without push skips).
    row("connection.nest-mail-wake", "connection", &[], &["10.62", "4.132"], &["kept", "woken"], None),
    // 6264 (card 10 10.61, 10.88): the Nest's address stored, not typed —
    // the sealed address of the pairing ack opens only with its number, the
    // address form, the internet address kept on an own Nest's entry through
    // the list's cleaning; with an own Nest its entry carries its id.
    row("connection.nest-address", "connection", &[], &["10.61", "10.88"], &["open", "form", "clean", "own"], None),
    // 6280d (card 10 10.66, 2.7.9): every own Nest of the account has its
    // row and its page in the app, also without a saved address — a stand-in
    // by its id, never written to the travelling list; the second stage of
    // „Gerät entfernen“ on the Nest page has its texts.
    row("connection.nest-stand-in", "connection", &[], &["10.66", "2.7.9"], &["rule", "local", "row", "used", "words"], None),
    // 6266 (card 10 10.27, 10.72): the secret hand-over by the line — the
    // own Nest's `/nest/rotate` door answers over its line (frame `nr`, Nest
    // 1.94): its key for this account, a broken hand-over refused there.
    row("connection.nest-rotate-line", "connection", &[], &["10.27", "10.72"], &["get", "post", "stale"], None),
    // 4071 (card 11 11.31, 11.59): the timetables per group on the core —
    // plan and lesson, the merge per row, the creator's removal right, the
    // ticks; local only.
    row("family.group-timetable", "family", &[], &["11.31", "11.59"], &["plan", "merge", "removal", "rights", "ticks", "gone"], None),
    // 5182: which day the group timetable shows — today, the Monday at the
    // weekend, the next school day after the last lesson; paging skips Sat/Sun.
    row("family.timetable-day", "family", &[], &["11.31"], &["default", "after", "weekend", "paging", "words", "gone"], None),
    // 5184: „Ferien und Termine" — a Termin with school leaves the lessons, a
    // school-free one and Ferien free the day; the month sheet; edit keeps the id.
    row("family.timetable-month", "family", &[], &["11.31"], &["kinds", "month", "edit", "merge", "words", "gone"], None),
    // 5185: school holidays of the state shipped with the app — free days, the
    // month, „Doch Schule" for a whole span, a member's taken, copy, „Keine".
    row("family.timetable-school-breaks", "family", &[], &["11.31"], &["data", "free", "school", "merge", "copy", "off", "words", "gone"], None),
    // 5186: „Aus PDF eintragen" — a school PDF read on the device (pdf.js), the
    // core's entries with kind and year, present ones, written as own entries;
    // the PDF block itself (0.1.122) and the multi-select's row with a second
    // line and a value (0.1.38) the check list shows.
    row("family.timetable-pdf-dates", "family", &[], &["11.31", "0.1.38", "0.1.122"], &["read", "found", "enter", "rows", "refused", "words", "gone"], None),
    // 5265: photos at a subject — at most six, a removed one gone, a member's
    // taken, a copy into another group without them; local only.
    row("family.timetable-photos", "family", &[], &["11.31"], &["set", "remove", "merge", "copy", "words", "gone"], None),
    // 4161: „… zuweisen" for Pinnwand, Abstimmungen, „Wer bringt was", Essen — whom the item and every later change go to.
    row("family.group-audience", "family", &[], &["11.13"], &["chosen", "everyone", "resend", "name"], None),
    // 5192: a member who joins later gets what the group holds — each member answers with its own whole-group items; the ask has its queue slot.
    row("family.group-catch-up", "family", &[], &["11.69", "11.7"], &["whole", "assigned", "gone", "others", "key", "list"], None),
    // 4219: „Nicht mehr senden" at the row above the group list (0.1.68) — made-up group and peers, cleaned up.
    row("family.group-give-up", "family", &[], &["0.1.68", "11.2"], &["park", "ended", "giveup", "kept"], None),
    // 2837h: the group window's round on this device (11.2) — all its people in, mine aside; two rows and „more"; local only.
    row("family.group-round", "family", &[], &["11.2"], &["people", "mine", "rows"], None),
    // 5092: creating a group, read only — no group in Menschen, the sheet texts, a touch field at 16 px (11.4, 0.1.37).
    row("family.group-create", "family", &[], &["11.4", "0.1.37"], &["menschen", "words", "field"], None),
    // 2828f: split costs (11.22) — the cent split, pair debts, the two-sided settlement, the name a non-contact brought; test group, dropped at the end.
    row("family.cost-split", "family", &[], &["11.22"], &["split", "debts", "settle", "names", "gone"], None),
    // 5489: the guardian's deposit raises the balance, a child's deposit over the line is refused, a deposit is corrected; a test child, dropped at the end.
    row("family.pocket-deposit", "family", &[], &["11.14"], &["deposit", "child", "correct", "words", "gone"], None),
    // 6838: pocket money arrives and is receipted — an own device, the child and a co-guardian pass the 4.12 filter, no order to own devices; a real send elternteil ↔ kind (a credit booking: receipted, never kept).
    row("family.pocket-receipt", "family", &["partner"], &["11.14", "4.12"], &["own", "guardians", "targets", "send", "receipt"], None),
    // 4477xd: a confirmed done of the own child is one family point — who may send one (pocket money's rule too), whom it goes to, one per task and day of a series, foreign ones refused; a test child, dropped at the end.
    row("family.point", "family", &[], &["11.24", "11.14"], &["who", "targets", "mint", "refused", "gone"], None),
    // 4136: the group areas reach a member who is no contact (the 4.12 filter), and each area's own check keeps a non-member out; example ids only.
    row("family.group-areas", "family", &[], &["11.18", "11.19", "11.21", "11.22", "11.23", "11.52", "4.12"], &["pinboard", "pinboardLink", "bring", "poll", "cost", "budget", "budgetForm", "food", "household"], None),
    row("calendar.invite", "calendar", &["partner"], &["5.6"], &["partner", "invite", "accepted", "cancel", "cancelSeen"], None),
    row("calendar.reminder", "calendar", &[], &["5.7"], &["plan", "stored", "cancel", "gone"], None),
    // 6176: a reminder names its subject — an old record (OFF, no mark) reads ON, every kind named, OFF holds, the child's safe set stays OFF.
    row("calendar.reminder-named", "calendar", &[], &["5.7"], &["age", "chosen", "old", "named", "off", "child"], None),
    row("calendar.reminder-tap", "calendar", &[], &["4.69", "5.7"], &["ids", "kept"], None),
    row("calendar.label-remove", "calendar", &[], &["5.4"], &["add", "remove", "gone", "duration"], None),
    row("calendar.task-behind-cap", "calendar", &[], &["5.59"], &["split", "reveal"], None),
    // 4390: „Neue Aufgabe“ repeats like an appointment (0.1.113 second round) — the rule both ways, the end, the preset weekday, the texts.
    row("calendar.task-form-repeat", "calendar", &[], &["5.39"], &["off", "weekdays", "end", "follow", "names"], None),
    // 5267v: „Mehrmals am Tag erledigen" with „Wie oft am Tag" — the day done at its count, a series and a one-off test task (removed at the end), the texts.
    row("calendar.times-per-day", "calendar", &[], &["5.34", "5.49", "0.1.119"], &["rule", "series", "one-off", "cascade", "names"], None),
    // 6427: a task's reminder rows planned at their times, kept by the whole replan (also a task added while it runs), cleared on delete; own test tasks.
    row("calendar.task-reminder", "calendar", &[], &["5.40", "5.7"], &["plan", "replan", "gone"], None),
    // 5267w: „Muss bis zu einer Uhrzeit erledigt sein“ — the creator's line and notice at day + „Bis“, read only (example tasks, nothing scheduled).
    row("calendar.task-deadline", "calendar", &[], &["5.36", "0.1.119"], &["line", "notice", "names"], None),
    // 5267x: „Abwechselnd erledigen“ — who is up from the done marks, a missed day keeps the turn, the creator's tick counts; example tasks only.
    row("calendar.task-turns", "calendar", &[], &["0.1.119", "11.6", "5.41"], &["first", "passes", "creator", "names"], None),
    // 4477rk: what stands on a day in Alltag and in a list, in which order, what holds a task back — the core's one answer for web and native; example tasks only.
    row("calendar.day-rows", "calendar", &[], &["5.37", "5.50", "5.57", "5.59"], &["day", "order", "held", "own", "card", "list"], None),
    // 4477qy: what a tap does to an own task, for the web and the native app.
    row("calendar.task-acts", "calendar", &[], &["5.37", "5.49", "5.50"], &["days", "tick", "counted", "putOff", "callOff"], None),
    // 4477qz: the task page hands its fields to the core, for the web and the native app; makes its own tasks and removes them.
    row("calendar.task-page", "calendar", &[], &["5.39", "5.45", "5.49", "5.58"], &["make", "change", "depends", "switches", "off", "waits", "circle", "subs", "house", "group", "photos", "copy", "locked"], None),
    // 4477ra: the list page and „+ Eintrag", for the web and the native app; makes its own lists and removes them.
    row("calendar.list-page", "calendar", &[], &["5.39", "5.46"], &["make", "entry", "change", "locked", "remove"], None),
    row("calendar.task-places", "calendar", &[], &["0.1.119"], &["defaults", "group", "house", "alltag"], None),
    // 4894u (P160): a house task's own list, time block and „Wartet auf …" stay on this device; the house task and another member's device get none.
    row("house.task-own", "house", &[], &["0.1.119"], &["fields", "own", "other"], None),
    // 4894: the task window's reminder rows and its texts.
    row("calendar.task-window", "calendar", &[], &["0.1.119"], &["rows", "saved", "texts"], None),
    // 4699: group appointments in Alltag only by the stage, the card's number beside the tasks', a house appointment in the one window (4699y), a received one's group (4699n), the window's texts.
    row("calendar.event-places", "calendar", &[], &["0.1.121"], &["defaults", "stage", "beside", "house", "received", "texts"], None),
    // 6497: the group appointments card shows its N rows whole (rows of differing height), its heading and gear name come from English.
    row("calendar.group-events-card", "calendar", &[], &["0.1.121"], &["rows", "english"], None),
    // 4115: the free colour of an appointment (0.1.42) — ready colours, names, lettering, paint.
    row("calendar.free-colour", "calendar", &[], &["5.4", "5.27"], &["ready", "names", "ink", "paint"], None),
    // 4319: the free colour everywhere (0.1.42 „Since 4319“) — House banner surface and its lettering (6.16), World tile, time-block tint (5.10), accent, House look.
    row("calendar.colour-everywhere", "calendar", &[], &["0.1.42", "0.1.54", "2.4.42", "5.10", "6.16"], &["house", "world", "tint", "accent", "look"], None),
    // 4115r: the viewers of a group entry — who gets it, the view-only mark, no answer asked.
    row("calendar.viewers", "calendar", &[], &["5.4", "5.6"], &["targets", "mark", "answer"], None),
    // 4477nx: a child's proposal asked as the native app asks (DayView.propose, CalendarOutbox.proposal).
    row("calendar.native-proposal", "calendar", &[], &["5.30"], &["outbox", "packet", "queue", "answer"], None),
    // 4477ny: the guardian's answer and the child taking it over, asked as the native app asks (ChildProposals).
    row("calendar.native-proposal-answer", "calendar", &[], &["5.30"], &["inbox", "approve", "queue", "applied"], None),
    // 4477jj: my answer, the sending's line and a withdrawn invitation, asked as the native card asks (DayView.card).
    row("calendar.native-invitation-card", "calendar", &[], &["5.25", "5.6"], &["answer", "line", "resend", "withdrawn"], None),
    // 4111: the Alltag bar — symbol tabs named for the speech output, the short dates.
    row("calendar.bar", "calendar", &[], &["5.3", "0.1.35", "0.1.108"], &["tabs", "date"], None),
    // 4927 (card 5 5.1, 5.2): how a Monat and a Woche pill lay out name, start time and place; pure, local only.
    row("calendar.pills", "calendar", &[], &["5.1", "5.2"], &["month", "week"], None),
    // 5006: „Woche" 1–7 days from the chosen day — the setting is put back.
    row("calendar.week-days", "calendar", &[], &["5.71", "5.2"], &["count", "rolling", "paging"], None),
    // 4477wy: the reward card of today — whose done tasks count, bonus and weeks in a row, settled weeks keep their points, what stands under them; made-up tasks, nothing written.
    row("calendar.reward-card", "calendar", &[], &["5.64"], &["points", "week", "settled", "said", "quiet"], None),
    // 4477rd: which house tasks stand in Alltag — by the house's stage, held back by my own „Wartet auf …", in the own list they were put into; made-up tasks, nothing written.
    row("calendar.house-tasks", "calendar", &[], &["6.34b", "5.37"], &["stage", "held", "list"], None),
    // 4947j: Einstellungen › Alltag as read on this device (5.71) — tasks at once, the reward as goal + bonus (5.60), layout with the week plan, the week view, the widget, the group words; nothing is set.
    row("calendar.alltag-settings", "calendar", &[], &["5.71", "5.60"], &["tasks", "reward", "layout", "week", "widget", "words"], None),
    // 5812: settings per page — Einstellungen › Alltag a list of five pages, each page only its groups, back to the list, the page gear; nothing is set.
    row("calendar.settings-pages", "calendar", &[], &["0.1.61", "2.4.30", "5.3", "5.4"], &["list", "pages", "back", "gear"], None),
    row("calendar.page-pattern", "calendar", &[], &["0.1.124", "0.1.8", "5.25", "5.27"], &["detail", "delete", "color"], None),
    // 7073: the bins of „Zeitblöcke" and „Typen verwalten" ask twice in the page's bar; one tap or a double tap deletes nothing.
    row("calendar.block-delete", "calendar", &[], &["5.10", "5.10.7", "0.1.124", "0.1.8"], &["block", "type"], None),
    // 4935: the mouse wheel pages the swipe areas (0.1.55, 5.70).
    row("calendar.wheel", "calendar", &[], &["0.1.55", "5.70"], &["plain", "burst", "held", "across"], None),
    // 3770: card 5's occurrence model in the cards module — series, the
    // „Diesen und alle zukünftigen" cut, day pieces and their cap; the whole
    // card (5.*) moved its first part with it.
    // 4024e: room tasks in the calendar on the core (5.53, part `rooms` 5.79).
    row("calendar.room-tasks", "calendar", &[], &["5.53", "5.79"], &["entry", "ids", "child", "colour"], None),
    row("calendar.series", "calendar", &[], &["5", "5.*", "5.5", "5.5.1", "5.25", "5.26"], &["expand", "split", "span", "cap"], None),
    // 4979f: Alltag's „Essen" card (5.61) — free and linked meals, the slot, the bin's words, the delete; what it writes is removed again.
    row("calendar.meals", "calendar", &[], &["5.61"], &["free", "link", "slot", "words", "delete"], None),
    // 4020: card 5's shopping household on the core (5.62, 5.75), local only.
    row("calendar.shopping-household", "calendar", &[], &["5.62", "5.75"], &["roster", "ticks", "stranger", "refused", "accepted", "joined", "child"], None),
    // 4113: a fellow group member's Termin invitation skips the consent question (4.81, 11.5), local only.
    // 6510: step formercontact — a group owner I removed as contact stays vouched (4.12).
    row("calendar.group-invite", "calendar", &[], &["5.6", "11.5", "4.81", "4.12"], &["member", "stranger", "ended", "noncontact", "formercontact"], None),
    // 4021: card 5's reminder plan on the core (5.36 task nudges, 5.76), local only.
    row("calendar.task-nudge", "calendar", &[], &["5.36", "5.76"], &["daily", "snooze", "stranger", "off"], None),
    row("calendar.ics-core", "calendar", &[], &["5.19", "5.42", "5.77"], &["import", "reimport", "export"], None),
    // 4023: card 5's receive check of the day packets on the core (5.6, 5.73, 5.78).
    row("calendar.wire-guard", "calendar", &[], &["5.6", "5.73", "5.78"], &["accept", "shield", "refuse", "forged", "span"], None),
    // 4099c: card 5's invited tasks on the core (5.41, part `taskinvites` 5.82), example packets only.
    row("calendar.task-invites", "calendar", &[], &["5.41", "5.82"], &["accept", "forged", "status", "queue"], None),
    // 4477up: what a partner's packets do to the stored tasks and lists (5.41), for the web and the native app; its own test records only.
    row("calendar.task-received", "calendar", &[], &["5.41"], &["invite", "list", "status", "look", "withdraw", "keep", "late", "leave"], None),
    // 4477vg: a shared list as its page and „+ Eintrag" write it (core `own_list.rs`), its own test records only, nothing is sent.
    row("calendar.list-share", "calendar", &[], &["5.39", "5.41", "5.46", "5.66"], &["share", "entry", "people", "alone", "viewers", "refused", "private", "maker-gets", "maker-looks"], None),
    // 4477vq: the small chat at the foot of a shared list — the real strip over a made-up conversation, its way out caught (list-chat-check.ts).
    row("calendar.list-chat", "calendar", &[], &["5.51"], &["empty", "shown", "older", "folded", "send", "several"], None),
    // 4477sw: a task for others as its page writes it (core `own_task.rs`), its own test records only, nothing is sent.
    row("calendar.task-share", "calendar", &[], &["5.39", "5.41", "5.45", "5.66"], &["make", "people", "alone", "list", "viewers", "turns", "visible", "photos", "refused", "private"], None),
    // 7128: a shared task's photo and the answers of others that come while it waits for „Annehmen" are here right after it; made-up people, nothing is sent.
    row("calendar.held-photo", "calendar", &[], &["4.81", "5.39", "5.60", "11.20"], &["photo", "list", "answers", "declined", "foreign", "full"], None),
    // 4477vi: what the creator of a shared task or list sees of it on its way — the X, „Erneut senden" and the withdrawn line; made-up ids, one test snapshot, nothing is sent.
    row("calendar.task-signs", "calendar", &[], &["5.41"], &["mine", "line", "again", "withdrawn", "place"], None),
    // 4477uq: a person's own tap on a shared task — what it stores and who hears of it (core `own_answer.rs`), its own test records only, nothing is sent.
    row("calendar.task-answers", "calendar", &[], &["5.37", "5.41", "5.49", "5.60"], &["tick", "day", "putOff", "callOff", "entry", "refused", "report", "decide", "turn"], None),
    // 4025: card 5's time blocks on the core (5.10, 5.58, part `blocks` 5.80), local only.
    row("calendar.time-blocks", "calendar", &[], &["5.10", "5.10.7", "5.58", "5.80"], &["substitute", "pause", "types", "rank", "change", "own-type", "lists"], None),
    // 6659: a group task somebody has done stays for the others, a series keeps its later days, and „Erledigt" deletes neither; its own test records only.
    row("calendar.task-group-done", "calendar", &[], &["5.41", "0.1.119"], &["others", "later", "turned", "trash", "leave"], None),
    // 6659l: who did it is named, and where one person is enough the first done finishes it for everybody until it is opened again; three made-up people.
    row("calendar.task-one-enough", "calendar", &[], &["5.39", "5.41", "5.50"], &["note", "enough", "reopen", "confirm", "queue"], None),
    // 4098: the calendar on the own devices (5.32; the invitations through the core, 5.81), this device's half.
    row("calendar.own-devices", "calendar", &[], &["5.32", "5.81"], &["pots", "state", "stamp"], None),
    // 4100c: card 5 between the own devices and the resync on the core (5.32, 5.38, part `sync` 5.85), example records only.
    row("calendar.day-sync", "calendar", &[], &["5.32", "5.38", "5.85"], &["merge", "deleted", "resync", "proto"], None),
    // 4170c: the home screen widget on the core (5.56, part `widget` 5.84), example birthdays only.
    row("calendar.widget", "calendar", &[], &["5.56", "5.84"], &["days", "month", "names", "snapshot"], None),
    // 4169f: the birthdays and the end of the in-app subscriptions on the core (5.11, 5.31, parts `birthdays`/`subs` 5.84), example dates only.
    row("calendar.birthdays", "calendar", &[], &["5.11", "5.31", "5.84"], &["dates", "ages", "reminder", "shown", "subs"], None),
    // 4460do: done tasks in the calendar on the day they were done (5.57, the core's part `tasks` `doneEvents`), example tasks only.
    row("calendar.done-tasks", "calendar", &[], &["5.57"], &["day", "series", "left-out"], None),
    // 4477acl: two appointments at the same time (5.52, the core's part `alt`), example appointments only.
    row("calendar.conflicts", "calendar", &[], &["5.52"], &["target", "take-over", "put-away"], None),
    // 4477acm: an appointment dragged in „Woche" (5.35, the core's part `series` `dragged`, `moved`), example appointments only.
    row("calendar.drag", "calendar", &[], &["5.35"], &["target", "series"], None),
    // 4477acn: what a new appointment starts with (5.4.3, the core's part `events` `formDefaults`), the stored defaults put back.
    row("calendar.form-defaults", "calendar", &[], &["5.4"], &["built-in", "kept"], None),
    // 4477aeq: what the card of the full storage over Alltag listens to, one refused time block, and its short form (0.48).
    row("calendar.storage-full", "calendar", &[], &["0.48", "5.4"], &["list", "state", "short"], None),
    // 4477hg: what the search of Alltag finds and on which day a hit stands (5.22, the core's part `frame` `search`), example appointments only.
    row("calendar.search", "calendar", &[], &["5.22"], &["text", "range", "filters"], None),
    // 5808: the week-plan help (5.63): week days, the handled marker and when the impulse is due (example weeks only), the dialog's texts.
    row("calendar.week-plan", "calendar", &[], &["5.63"], &["week", "impulse", "texts"], None),
    // The call scenarios (3461bn), audio and video, taken and declined; the
    // taken one talks (4.90).
    // 2955iu: 2.4.11 the signed ring push the server took (`rung`); 4.56 the
    // call starts at the partner's live pair room (`pickReadyTargetRoom`).
    row("calls.accept", "calls", &["calls", "partner"], &["4.90", "4.39", "2.4.11", "4.56", "4.136"], &["partner", "announce", "call", "rung", "talked", "path"], None),
    row("calls.reject", "calls", &["calls", "partner"], &["4.39", "2.4.11", "4.56", "4.138"], &["partner", "announce", "call", "rung", "declined"], None),
    row("calls.video-accept", "calls", &["calls", "camera", "partner"], &["4.90", "4.39", "2.4.11", "4.56", "4.136"], &["partner", "announce", "call", "rung", "talked", "path"], None),
    // 5021: a group call to the partner, taken; both see each other, the caller
    // hangs up and the partner's call lets go of „Anruf läuft" (4.134).
    // 5021d: `media` — audio really flows both ways (line, track, rising bytes).
    row("calls.group-accept", "calls", &["calls", "partner"], &["4.134", "2.4.11", "4.126", "4.137"], &["partner", "announce", "call", "rung", "joined", "media", "path", "hangup", "released"], None),
    row("connection.world", "connection", &[], &["7", "7.16", "7.17", "7.18", "7.19", "7.22", "7.23", "7.*"], &["filter", "override", "ceiling", "list", "seen", "remove"], None),
    // 4951i: Einstellungen › Welt as read on this device — nothing set.
    row("connection.world-settings", "connection", &[], &["7.20"], &["display", "start", "words"], None),
    // 5121n: the Wolke's „Hinzufügen" and the Nest page's „Zustand" rules, local only.
    row("connection.nest-view", "connection", &[], &["10.60", "10.1", "10.84", "10.93", "10.95"], &["attention", "mail", "guest", "kind", "route", "locked", "again", "words"], None),
    // 5355: the Nest page's card „Diagnose" — reader, rows, the sent text, words; local only.
    row("connection.nest-diag", "connection", &[], &["10.85"], &["reader", "rows", "text", "words"], None),
    // 5927o/z: one-code Nest pairing as read here — a pasted Nest code, the device row's name, a Nest's keep mode, words; local only.
    row("connection.nest-one-code", "connection", &[], &["10.88", "10.26", "10.12"], &["code", "name", "mode", "words"], None),
    // 5995q: „Nest hinzufügen“ in the home network — the Nest's app link, a found Nest's name, where the search is offered, one search (figures), words; nothing stored or sent to us.
    row("connection.nest-home", "connection", &[], &["10.92", "10.91", "10.66"], &["link", "name", "offered", "search", "words", "whose", "own", "website"], None),
    // 5356b: our own Argon2id on the device — RFC vector, both sets timed (figures), a weak record refused; once a day.
    row("connection.argon2", "connection", &[], &["0.134.1"], &["rfc", "default", "fallback", "refuse"], Some(24.0 * HOUR)),
    // 5356t: the Konto-Rettung page's recovery key — shown words and QR open it, a sealed copy opens with them, words; once a day (Argon2id).
    row("connection.wrap-rows", "connection", &[], &["0.1.14", "2.7.15"], &["rows", "suspended"], None),
    row("connection.recovery-key", "connection", &[], &["10.86", "10.22", "2.7.15"], &["key", "copy", "renew", "ask", "unlock", "words"], Some(24.0 * HOUR)),
    // 5561: the notice „Dein Nest braucht deine Aufmerksamkeit" — decision, tag, tap target, switch, words; local only.
    row("connection.nest-notice", "connection", &[], &["10.60", "2.4.9", "2.4.31", "4.69"], &["decision", "tag", "target", "switch", "words"], None),
    // 5584: the card „Anrufe über dein Nest" — line, pill, notices, ports box, words; local only.
    row("connection.nest-relay", "connection", &[], &["10.74"], &["view", "ports", "words"], None),
    // 3825k: link safety on the core (card 2 2.4.47, card 7 part `links`), local only.
    row("connection.link-safety", "connection", &[], &["2.4.47", "2.*"], &["host", "table", "status"], None),
    // 3824k: card 2's identity on this device's start module (0.134.5), read only.
    row("connection.identity-start", "connection", &[], &["2", "2.*", "0.134", "0.134.5"], &["read", "guardians", "main"], None),
    // 4873: the column frame on a wide window (0.1.120, page width 0.1.50), local only.
    row("connection.column-frame", "connection", &[], &["0.1.120", "0.1.50"], &["count", "widths", "hidden", "memory"], None),
    // 4953: the module gears (0.1.1 exception 8) and Kochen's gear moved from the bar into the header (0.1.106 → 14.2).
    // 6865: a long page title on two lines in the unchanged header, and the series question's title; drawn off-screen.
    row("connection.header-title", "connection", &[], &["0.1.1", "5.5.1"], &["short", "long", "cut", "word", "series", "largest"], None),
    // 6582: the lock screen's brake line counts down and stands again when opened anew; drawn off-screen, no lock switched on.
    row("connection.unlock-wait", "connection", &[], &["2.8.2", "2.8.3"], &["count", "reopen", "gone"], None),
    // 6972: a fold-out card shows only its title, on up to two lines; drawn off-screen.
    row("connection.card-title", "connection", &[], &["0.1.5", "0.1.36"], &["long", "cut", "row", "qr"], None),
    // 6939: a start tile's name is whole at the largest text; drawn off-screen.
    row("connection.start-tile-name", "connection", &[], &["3.3", "0.1.22"], &["two", "three", "own"], None),
    // 7034: the weather button's lines are whole at the largest text; drawn off-screen.
    row("connection.weather-lines", "connection", &[], &["3.4"], &["prompt", "place", "stand", "long", "six", "normal"], None),
    // 6748: white text on a picture is readable over a white one; drawn off-screen with made-up data.
    row("connection.media-caption", "connection", &[], &["0.1.27", "0.1.102", "11.8"], &["surface", "page", "moment"], None),
    // 6994: selection fields side by side stay inside their row; drawn off-screen.
    row("connection.select-width", "connection", &[], &["0.1.32", "6.49"], &["age", "long"], None),
    // 7071: a refusal comes into view where it was pressed; a sheet with made-up texts.
    row("connection.refusal-view", "connection", &[], &["0.1.56", "0.1.64", "6.71"], &["press", "again", "field", "quiet"], None),
    row("connection.module-gear", "connection", &[], &["0.1.1", "0.1.106", "14.2"], &["gears", "none", "cooking"], None),
];
