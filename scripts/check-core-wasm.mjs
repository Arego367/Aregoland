#!/usr/bin/env node
/**
 * 3534c: `pnpm build` checks the committed WebAssembly core against its
 * MANIFEST.json — a hand edit of the glue or a .wasm from elsewhere stops the
 * build. It needs no Rust; that the files are what `core/` builds is proven by
 * `scripts/core-wasm.sh --check` (scripts/core-check.sh: seat build kind `wasm`,
 * and the land gate for a change that touches the core, 4094); `core-wasm.sh`
 * without --check rewrites the manifest. Exit 1 with the file named.
 */
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src/app/lib/core/wasm');
const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * 4006m: what the modules are built from — the rule of `sources_hash` in
 * scripts/core-wasm.sh, which writes it into MANIFEST.json as `sources`. A
 * wasm that matches its manifest but was built from other Rust (a change to
 * core/ without `pnpm core:wasm`, or a build on another state) used to pass
 * here; `pnpm build` runs without Rust and cannot rebuild it. This hash
 * catches it in milliseconds; `core-wasm.sh --check` (scripts/core-check.sh,
 * seat build and land gate, 4094) stays the byte-for-byte proof. Builds are byte-reproducible (measured
 * 30.10.2026: two clean builds of main, all four modules identical, ~9 min
 * each), so the hash of the inputs stands for the bytes.
 */
export const CORE_SOURCE_FILES = [
  'core/build.rs', 'core/Cargo.toml', 'core/Cargo.lock', 'core/rust-toolchain.toml',
  'native/shared/generated/doors/local-keys.json', 'native/shared/generated/vectors/delivery-rules.json',
];

function filesUnder(root, rel) {
  return readdirSync(path.join(root, rel), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? filesUnder(root, `${rel}/${e.name}`) : e.isFile() ? [`${rel}/${e.name}`] : []);
}

/** `sha256sum` over the sorted inputs, then the sha256 of that listing — as core-wasm.sh does. */
export function coreSourcesHash(root = repo) {
  const names = [...filesUnder(root, 'core/src'), ...CORE_SOURCE_FILES]
    .sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
  const listing = names.map((n) => {
    if (/[\\\n]/.test(n)) throw new Error(`core source name sha256sum would escape: ${n}`);
    return `${createHash('sha256').update(readFileSync(path.join(root, n))).digest('hex')}  ${n}\n`;
  }).join('');
  return createHash('sha256').update(listing).digest('hex');
}

/**
 * 3642bu (CEO): the start load must not grow with the module cards still to
 * come. The core's module is a start piece (card 0.134.3), so its size is a
 * wall here, not a report: the measured size of the start set — card 0's
 * parts that the start needs (age level, settings, app lock, notifications,
 * diagnostics) and the Dashboard (card 3, decided on 0.134.5) — plus a stated
 * margin of 32 KiB for fixes. Card parts the first screen does not need go
 * into the module that loads on first use (proposal on card 0.134.5); a
 * change that pushes the start module past this number stops the build.
 * Raising it is a decision on card 0.134, not a number to bump here.
 */
// N2 step "P2P and calls" (3767): + 66,915 bytes (start module 1,207,046 →
// 1,273,961) for the P2P line's frames (`wire.rs`, the ECDH layer of
// `formats/p2p.rs` with P-256 and AES-GCM, `wasm_p2p.rs`) — the first P2P line
// opens at start, before the cards module stands; stated on card 0.134.5.
// Second part (3851b): + 31,525 bytes (1,294,255 → 1,325,780) for the line's
// signaling shapes (`formats/p2p_signal.rs`: pair-room offer/answer with the
// `ek`, ICE, the introduction, call signals, the house call's sealed SDP/ICE)
// beside card 0's Nest send gate — both start parts, stated on card 0.134.5.
// Third part (3851c): + 9,837 bytes (1,325,780 → 1,335,617) for the line's
// receive rules (`formats/p2p_receive.rs`: which way a frame opens, the ECDH
// gate, what an opened frame says) — the first frame arrives at start.
// Fourth part (3851j): + 19,695 bytes (1,335,617 → 1,355,312) for the 1:1
// call's state machine (`calls/one_to_one.rs` with its JSON face) — a call can
// ring at start.
// Fifth part (3851k): + 29,207 bytes (1,355,312 → 1,384,519) for the house
// call's state machine (`calls/house.rs` with its JSON face) — a house call
// can ring at start as well.
// Card 2's identity (3824, 3642o): + 46,929 bytes (1,782,686 → 1,829,615) for
// `core/src/cards/account/identity.rs` — `loadIdentity` is read synchronously
// at boot and by the first screen (the boot's quarantine, the Dashboard, every
// signer); in the cards module it would throw CoreNotReady before the first
// paint. Stated on card 0.134.5.
// Card 6's house store (3901b, 3642s): + 92,299 bytes (2,262,320 → 2,354,619)
// for `core/src/cards/house/` — the houses are read synchronously by fifty-odd
// files from the first second and their two migrations run when
// `spaces-domain.ts` loads; in the cards module they would throw
// CoreNotReady. Stated on card 0.134.5.
// Card 11's area switches (4005, 3642x): + 45,864 bytes (2,374,165 → 2,420,029)
// for `core/src/cards/circle/switches.rs` with the stamps and the web's answers
// (`stamp.rs`, `ask.rs`) — the receivers, every group packet's meta, a group's
// teardown and move and the sync pot read them synchronously from the start.
// Stated on card 0.134.5.
// Card 6's own server calls (4009a/4104a, 3642s): + 145,476 bytes (2,939,726 →
// 3,085,202) for `core/src/cards/house/server/` with the transport API's
// request builder and reader it drives — card 6 is dispatched in the start
// module, the listing digest, the subscription row and the e-mail form are
// read synchronously, and the heartbeats run as the houses screen opens. The
// test devices' three routes stay out (`TEST_ROUTES`, test-module only). Stated
// on card 0.134.5.
// Card 6's small rights of members (4010a, 3642s part 3a): + 42,558 bytes
// (3,126,853 → 3,169,411) for `core/src/cards/house/rights.rs` and the server
// part's `bans.rs`/`admission.rs` — the circle receivers' sender check, the
// house sync's guardian filter and the founder's lists run from the start.
// Stated on card 0.134.5.
// Card 6's join calls (4009b, 3642s part 2d-2): + 34,623 bytes (3,169,411 →
// 3,204,034) for the server part's `joins.rs`/`pending.rs` — once the web's
// adapters land (4009b part 2) the inbox listener's answer path reads the own
// join marks and holds and takes a child's held answers synchronously from the
// start. Stated on card 0.134.5.
// Card 6's signed roles (4010c, 3642s part 3c): + 159,830 bytes (3,204,034 →
// 3,363,864) for `core/src/cards/house/roles.rs` — every house sync resolves
// the founder, the role grants, the delegations and the role matrix through it,
// and card 6 is dispatched in the start module. Stated on card 0.134.5.
// Card 6's room rights and member door (4010d, 3642s part 3d): + 78,354 bytes
// (3,452,783 → 3,531,137) for `core/src/cards/house/room_rights.rs` and
// `gate.rs` — every room message, the channel receivers' sender check and the
// house sync's member test ask them synchronously from the start. Stated on
// card 0.134.5.
// Card 6's member records (4010e, 3642s part 3e): + 104,367 bytes (3,556,088 →
// 3,660,455) for `core/src/cards/house/member_records.rs` — the receivers of a
// member's AL-ID, name and „I was here", the roster merge's bundles and the
// meta line's bundle frame run from the start, and every house opening stamps
// the own entry. Stated on card 0.134.5.
// Card 6's member devices (4010f, 3642s part 3f): + 41,031 bytes (3,660,455 →
// 3,701,486) for `core/src/cards/house/member_devices.rs` — every house sync
// checks each member's device proof and picks the newest valid one before the
// roster merge, from the start. Stated on card 0.134.5.
// Card 6's house traffic (4009c, 3642s part 2d-3): + 17,303 bytes (3,701,486 →
// 3,718,789) for `core/src/cards/house/server/traffic.rs` — every send out of a
// house (`sendSpaceSync` with its dead-house bar, fan-out and soft block), the
// ask for the founder's state, the open-house gate, the reader lists of the
// restricted channels and „Wer sieht den Termin?" ask it from the start.
// Stated on card 0.134.5.
// Card 6's device proof sync (4010s, 3642s part 3g): + 20,930 bytes (3,718,789 →
// 3,739,719) in `core/src/cards/house/member_devices.rs` — the own proof's
// reconcile runs at every start and device-list change, the retired-key drop
// on every lineage change. Stated on card 0.134.5.
// Card 6's founding and closing (4009z, 3642s part 2d-4): + 10,343 bytes
// (3,739,719 → 3,750,062) for `core/src/cards/house/server/founding.rs` — the
// new house record and the founder's close with its order; the houses screen
// founds and closes from its first view. Stated on card 0.134.5.
// Card 11.35's founder binding (4010g, 3642s part 3h): + 31,981 bytes
// (3,750,062 → 3,782,043) for `core/src/cards/house/founder_binding.rs` —
// every group bootstrap and the receivers' mirror writers ask the verdict
// from the start, and the circle groups ask the anchor. Stated on card 0.134.5.
// Card 6's member continue (4010t, 3642s part 3i): + 34,239 bytes
// (3,782,043 → 3,816,282) for `core/src/cards/house/member_continue.rs` —
// the house screen asks the pending statement at every opening, the inbox
// listener the message kinds. Stated on card 0.134.5.
// Card 6's member continue, the founder's apply and the member's answer
// (4010z, 3642s part 3j): + 28,459 bytes (3,816,282 → 3,844,741) in
// `core/src/cards/house/member_continue.rs` — the inbox listener applies a
// statement or an answer the moment it arrives. Stated on card 0.134.5.
// Card 6's founder seat (4010aa, 3642s part 3k): + 14,101 bytes (3,844,741 →
// 3,858,842) in `core/src/cards/house/member_continue.rs` — the device list
// asks the seat moves before a removal, the profile page the founder's own
// continuation. Stated on card 0.134.5.
// A circle group's actor proofs (4010w, 3642s part 3l): + 28,459 bytes
// (3,858,842 → 3,887,301) for `core/src/cards/house/group_actor.rs` — every
// group packet is stamped and every received one read for its proofs from
// the start. Stated on card 0.134.5.
// A child's admission to a circle group (4010x, 3642s part 3m): + 28,831 bytes
// on the built 3,908,551 (→ 3,937,382) for `core/src/cards/house/group_admission.rs`
// — every group invitation, group message and the circle screen ask who
// decides and what is held from the start. Stated on card 0.134.5.
export const CORE_START_MODULE_MEASURED = 6_616_260; // what a surface reads about its sendings, per object (4454g, card 0 part `delivery`: a chat sending with its files and their bytes, an invitation with its word and who is ended, a withdrawal, a task's line, my answer, a circle object, the group row, whether an ended order fits the members — `transport::delivery::sending_read` linked into the module; +45,330 on main 59ae8b13d (6,570,930), past the 32 KiB margin), measured 14.11.2026; 6_549_992 the resend wake (4454ax, card 0 part `delivery`: one look per target, twelve knocks per absence, one a minute across all targets, an unsent knock gives its count back, the counts kept across a start and forgotten when the line came back — `transport::delivery::resend_wake` linked into the module; +15,398 on main 1f16ddffa (6,534,594), past the 32 KiB margin over 6,511,372), measured 14.11.2026; 6_511_372 a child's wishes to create a group and the sweep of the guardian's answered cards (4456ad, 3998c area 3: card 2's part `parentInbox` — the inbox of the wishes with the full member list or none, the withdrawal, the payload never cut and whether it fits, the sweep over the five inboxes against the delivery queue; the inbox listener and the family view ask from the start on; +16,100 on main 6bfa820ac (6,495,272), raised at once since the queue keeps growing the module), measured 14.11.2026; 6_484_623 a child's group invitations (4456ac, 3998c area 3: card 2's part `parentInbox` — the guardian's inbox of the invitations with the names and count capped, the roster digest's form and the held yes, the ask's payload with as many names as fit the envelope, asked of `guardianRelay`; the inbox listener and the family view ask from the start on; +10,652 on main 9d621c712 (6,473,971), raised at once since the queue keeps growing the module — 4456ab came back once for a margin too narrow), measured 13.11.2026; 6_460_651 a child's house join wishes (4456ab, 3998c area 3: card 2's part `parentInbox` — the guardian's inbox of the wishes with its caps and the held yes, marking answered and removing, the ask's payload with the sealed blob dropped past 4096 and the bundle only within 5000; the inbox listener and the family view ask from the start on; +11,033 on main 382305efb (6,449,618), returned once over the measure by 4456ai), measured 13.11.2026; 6_432_358 the contact line's delivery memory (4454ah, card 0 part `delivery`: the send history and its cursor, the delta, the throttles, the packet marks, the issued receipts and the have-ask — every resend, every reconnect and every receipt asks it; `transport::delivery::contact` linked into the module for the first time; +55,637 on main d39badf86 (6,376,721), past the 32 KiB margin), measured 13.11.2026; 6_376_721 who a delivery goes to (4454ag, card 0 part `delivery`: the fan-out of every row — an anchor's call targets, a person's proven devices, the anchors alone — the one-person rule and the fan-out of a device list; every send and every resend asks it; +15,783 on main d00d91dd3 (6,360,938, which other pieces had brought within 1,649 bytes of the margin), past the 32 KiB margin), measured 13.11.2026; 6_329_819 the delivery door on the core (4454af, card 0 part `delivery`: the step machine of one delivery and of each spread hold — which target is parked with which id, when it is sent to, unparked and woken, which devices of one person wait for the anchor's proof, the outcome — every send of the app goes through it; `transport::delivery::door` linked into the module for the first time; +51,567 on main 5bd2a8d78 (6,278,252), past the 32 KiB margin), measured 13.11.2026; 6_250_626 the ledger's sweep at start (4454ac, card 0 part `delivery`: which sendings still count as shown — the id forms per message, appointment, withdrawal and its order, task, list, answer, moment, Kreis area object, budget key and Kreis queue entry — every start asks it; +8,442 on main 653349bb1 (6,242,184, which other pieces had brought within 4,386 bytes of the margin), past the 32 KiB margin), measured 12.11.2026; 6_213_802 card 2's pay state and the line's identity proof state (4455d, parts `pay` — the switched-off pay machine with its day counts, trial and top-up — and `proofState` — the reproof run, its 75 s and 1.5 s, the notices, the relogin delays; the space subscription, the inbox line and the notice ask them from the start; +15,306 on main 9d8e178a7 (built 6,198,496), past the 32 KiB margin as the sum +39,611), measured 12.11.2026; 6_174_191 the resend door and the ask before a resend (4454w, card 0 part `delivery`: whether a queue resend is held as not due, its receipt expectation, attempt and send record, which waiting entries are asked about — every resend out of every queue asks them; +4,518 on main ba45999ea (6,169,673, which other pieces had brought within 2,093 bytes of the margin), past the 32 KiB margin), measured 11.11.2026; 6_138_998 the travelling queue (4454u, card 0 part `delivery`: every writer of the queue, its reads with the attempts' write-behind and the held writes, the deadlines, „send again“, the brake, the introductions, the carried packet, a queue's whole list, the pots' receiving side, the roster introductions — every send, receipt and resend asks it; `transport::delivery::order` linked into the module for the first time; +96,117 on main 606679392 (6,042,881), the wasm face's `actText` included, past the 32 KiB margin), measured 10.11.2026; 6_020_097 the sending ledger (4454p, card 0 part `delivery`: every writer of the ledger, its reading, merge, travel rule, the pot's receiving side and the write-behind and parse cache of 3858 — every queue's park and receipt and every sign ask it; `transport::delivery::ledger` linked into the module for the first time; +37,097 on main 29b4e882a (5,983,000), past the 32 KiB margin), measured 10.11.2026; 5_983_000 a guardian's contact releases (4456f, 3998c area 3: card 2's part `contactGrants` — the releases one per child and contact, a reported one only when newer and never over a deletion note, the pot's upsert and removal, the held revokes one per pair, what an acknowledgement carries and which revoke it clears, the signed strings, the pairs a revoke goes to, the minutes of a limit; the inbox listener and the pot ask from the start on; +40,917 on main e04585ce4 alone, past the 32 KiB margin), measured 10.11.2026; 5_942_083 the device hold and the family round (4456d/e, 3998c area 3: card 2's parts `deviceHold` — the signed strings of the hold, which answers count, the sent and waiting stores, a notice's names, the nudge gap, the guardian's list — and `familyRound` — the rounds over the child's ids, the exact read, the shape, the newer stamp, the queue per line; the pairing, the receivers and the pot ask from the start on; +37,090 on main 3b9aad6e3 as the sum, past the 32 KiB margin), measured 10.11.2026; 5_904_993 a child's calendar on the guardian's terms and the small guardian rules (4456b/c, 3998c area 3: card 2's parts `childCalendar` — the held invitations for a child under 12 with their digest, staleness, caps and put-back, the proposal outbox and inbox, the guardian's house list and the display filter — and `childConsent`/`guardianNotes`/card 0 `settings`/card 11 `round` from 4456b; the receivers hold and file from the start on; +49,795 on main 5ff48ecdf as the sum, past the 32 KiB margin), measured 10.11.2026; 5_855_198 the delivery store's face, part 1 (4454d, card 0 part `delivery`: the sending-state fold every sent thing's sign reads and the resend spacing with the door's send records, which every send and every resend asks — `transport::delivery`'s state and resend code linked into the module for the first time; +36,703 on main 02793a556 (5,818,495), past the 32 KiB margin), measured 10.11.2026; 5_816_442 the live line's beat and the shared signaling line's policy (4454b/4454c, card 0 part `line`: the reconnect wait, the connect stagger, the renegotiate ladder and its notes, the inbox line's watch list; the mux's reconnect and join waits, the follow-up after `full`, what a refusal does, which rooms an occasion joins again, the occasion's line, the join state, a frame's room — every line of the app asks them from the first second; +26,498 and +21,101 on main a894a7a43 (5,768,843), questions read by hand instead of serde's derive, which cost +80,175 alone; past the 32 KiB margin as the sum +48,617), measured 07.11.2026; 5_767_825 the house's MLS group rules (4018a, 3642s card 6 part 11: part `roles`' MLS ops — the Welcome's form and its sender's verdict against the house this device holds, the Welcome outbox's stored text, who gets a leaf from the members' own device lists, the membership plan and the house nodes' leaves, which protocol a house wants and runs, whether the switch runs, the broadcast's wire form, which frame is one and the receiver's route — every Welcome, every space-mls frame and the founder's switch and reconcile ask them; +26,263 on main 3e9266ba8, past the 32 KiB margin as the sum +45,961), measured 07.11.2026; 5_721_864 the house's public site (4016f, 3642s card 6 part 9f: part `roles`' site ops and part `wishes`' site writers — what a link and our invite may be, the invite link from what is typed, each building block cleaned and checked with its refusals, whether a block stands open or needs content, the site pot read and written, publishing a block from the founder's device, the packet for the node, the public events kept for it, the report ask and what the page tab says about the node — the Webseite screen, every block published and every page handed to the node ask them; +46,326 on main 502628e3b (built 5,675,538 — 4017e's +15,856 rode inside the margin), past the 32 KiB margin as the sum +62,182), measured 06.11.2026; 5_659_682 the node's line, its channel keys and joins through it (4017d, 3642s card 6 part 10c: part `roles`' node-line ops — a node frame's form, the house an opened message names, a house sync's state, the house's node readers merged once, the list cache, the message to a node with its proof and answer, a node's channel key taken, the grant a join answer carries with card 2's chain, the name and decision messages, the nodes a request is sealed for, the node's request rows — every node frame, every channel key to or from a node and every join through a node ask them from the start; +33,404 on main 554761ec8 (built 5,626,278 — 4017c's +29,849, the node list and pairing, rode inside the margin), past the 32 KiB margin as the sum +63,253), measured 06.11.2026; 5_596_429 the house call's questions and their up-votes (4014g, 3642s card 6 part 7g: part `roles`' question ops — the asked text, the additional data, the sealed body and what an opened one yields, the door for a question, which path a frame takes, a snapshot, what a meta frame changes, the key share's gates and the fingerprint, the key requests, the open plan, the sheet's view, sections and badge, every sent frame — every question frame of a house call asks them from the start; +27,304 on main 69c4b57ce, inside the 32 KiB margin), measured 06.11.2026; 5_569_125 what the Wünsche screens show (4016e, 3642s card 6 part 9e: part `roles`' view ops — the views with counts, my vote, status and hide, the sorts, filter, pages and the similar wishes as positions, a person's points, the decision preview, the report queue, the people with points or a lock, the suggested lock — the Wünsche area and its moderation screen read them on every change; +54,925 on main cdd39c661, past the 32 KiB margin), measured 06.11.2026; 5_514_200 the house's images and the group image (4015g, 3642s card 6 part 8g: part `roles`' image ops — the image ref store and its own keys, the receive hardening of a ref and taking a sync's refs in, the transfer's decisions (the ref an upload makes, upload and drop, delete or forget, what is due, an old platform ref, the cap on the bytes, taken, rejected or superseded, the retry gap, the founder's re-upload), the group image and name a member takes — every house sync, the house list and every circle group update ask them; +35,741 on main d5c455f4c, past the 32 KiB margin), measured 06.11.2026; 5_478_459 the house call manager's decisions beside the call machine (4014f, 3642s card 6 part 7f: part `roles`' call-signal ops — the sealed SDP/ICE buffer and its flush, the early candidates, what an offer, a glare and an answer do, whose tiles the roster shows and the call's key channel — every signal of a house call asks them from the start; +9,822 on main 6b95b9e3c, inside the 32 KiB margin), measured 06.11.2026; 5_468_637 the Wünsche writers (4016d, 3642s card 6 part 9d: part `roles`' writer ops and part `wishes`' writers — the one way an own record leaves the device with each writer's record and its id asked where it is built, the proof on the stored record, the lock after a decision, the house rules, my ballot and lock notice, who hears of an answer — every Wünsche write and the screens that read it ask them; +57,850 on main df2b08651, past the 32 KiB margin), measured 06.11.2026; 5_410_787 the bound vault and opening a bound entry (4015f, 3642s card 6 part 8f: part `roles`' vault and open ops — the vault's keys, whose a row is, go on or start over, the rows as stored, what counts as lying here, the list, a house's entry ids and the "lay here" list; how a bound content is shown, the gate, the way, what the device carries on the blob way, the chunk reader's start and what is told — every bound entry opened, kept, listed or cleared asks them; +29,959 on main ebf466c58, inside the 32 KiB margin), measured 06.11.2026; 5_380_828 the circle's group event fan-out and the attachment ids (4014e, 3642s card 6 part 7e for card 11: part `roles`' fan-out ops — the frame, the invitation to a new member, the name rule per recipient, whether every recipient is served, the attachment id and listing — every group event, every member added and every orphan run ask them from the start; +14,860 on main 0ad5ef3de (built 5,365,968), inside the 32 KiB margin), measured 06.11.2026; 5_373_293 the Wünsche messages (4016c, 3642s card 6 part 9c: part `roles`' message ops and part `wishes`' receive writer — what a message is, whom an own record goes to, the snapshot pieces, the receive plan and each record against its signer with the lock and the notice, the request answers, the node packet's plan, the switched-off node's answer, the node's member list — every Wünsche message sent or received asks them; +45,687 on main 8c346b8d2 (built 5,327,606), past the 32 KiB margin; main then lost 7,325 with 4348d, so the merged module stays below this), measured 06.11.2026; 5_327_606 the pieces of a download entry (4015e, 3642s card 6 part 8e: part `roles`' piece ops — when an entry is cut, how many pieces, where each lies and the room they take, the 48-byte head built and checked, the opened body's length and checksum — every piece put up, fetched, kept in the vault or streamed asks them; +10,190 on main cd0fa7ede, inside the 32 KiB margin), measured 06.11.2026; 5_317_416 the download records and their way to the public page (4015d, 3642s card 6 part 8d: part `roles`' record ops — the storage key, the list, what a device sees, the public list, whether a seal holds for exactly its record, who may publish, remove, list publicly and seal, the objects and piece plan, the sending side's build rules, building and saving, sealing and resealing, the public switch, the sweep, the public link, row and list — the download area, the bridge relay's overwrite check and the founder's page publish ask them; +58,080 on main 0d510292e, past the 32 KiB margin), measured 06.11.2026; 5_259_336 the house grant for a node and the node's own keys (4017a, 3642s card 6 part 10a: part `roles`' node-grant ops — the node key's form, the grant's string and issuing as the founder or his other device, the receiver's check against the resolved founder with card 2's chain, a sync's grants capped before any crypto and strictly newer per node, the merge, the grant that holds now, the founder's duty, the node's Olm bundle and MLS KeyPackages under the granted key — every house sync, the node line and the admission check ask them from the start; +37,217 on main 42ce8038d, past the 32 KiB margin), measured 06.11.2026; 5_222_119 the house chat's large files and the attachment records (4014d, 3642s card 6 part 7d: part `roles`' file ops — the doors for a file request and a file piece, the transfer id, the wanted transfers, the consent, whether to fetch by itself, the attachment key, chain, folder and its setting — every file frame, every opened channel and every proof upload ask them from the start; +23,519 on main 93841c13f, inside the 32 KiB margin), measured 06.11.2026; 5_198_600 the Wünsche records (4016b, 3642s card 6 part 9b: part `roles`' record ops and part `wishes`' one writer — the twelve stores' reader and the one way in with its bounds, the form of every kind, the ids, a ballot's vote, a running lock, an item's author, the moderating node, the member a device writes for, who moderates, who may write and hold a record — every Wünsche record sent, received or shown asks them; +47,364 on main f919898ab (built 5,151,236 — 4016a's +29,465 rode inside the margin, 4016a), past the 32 KiB margin), measured 06.11.2026; 5_121_765 the entitlements to bound download entries (4015c, 3642s card 6 part 8c: part `roles`' grant ops — the issuer's entry keys and ledger never written over while unreadable, the held entitlements and learned account keys capped at 2,000, handing out to the ledger, asking, answering a request only after the asker's chain and only from the ledger, taking a grant in only for my account, opening my key — the download area, every grant and request packet and every bound file opened ask them; +49,846 on main d28c753e1, past the 32 KiB margin), measured 05.11.2026; 5_071_919 the download area's signatures (4015b, 3642s card 6 part 8b: part `roles`' seal and entitlement ops — the seal's and the entitlement's strings, issuing them as the founder, his other device or a delegate, the receiver's checks with the delegation at the record's moment and now and card 2's chain, who may sign, the account key's form and id — every download record, the public page's entries and every entitlement ask them; +34,027 on main 2c8ff0fe2 (built 5,037,892), past the 32 KiB margin), measured 05.11.2026; 5_036_342 the house cloud's room gate (4015a, 3642s card 6 part 8a: part `roles`' room-cloud ops — which room a cloud folder belongs to along its parent chain, the bridge's gate per folder and per room, the room of an index record, every receiver's delete and write gates on an incoming index record with the download record's build rules, the plan of setting a room's folder, the house cloud's rights from a role — the bridge relay, every incoming cloud index record and the house cloud tab ask them from the start; +44,539 on main 23cef343f, past the 32 KiB margin), measured 05.11.2026; 4_991_803 the house chat's unread mark and the report that travels on its own (4014c, 3642s card 6 part 7c: part `roles`' unread ops — the read marks only forwards and at most ten minutes ahead, the gap marker, unseen per channel and per house, the seeding, the report message and its receive checks — every house tile, every opened channel and every report packet ask them from the start; +16,400 on main 647528115 (built 4,975,403), inside the 32 KiB margin), measured 05.11.2026; 4_977_126 the house chat's records (4014b, 3642s card 6 part 7b: part `roles`' chat ops — the history with its unreadable copy, the replay key, the newest 500 and the largest rest that fits, the wire form and its door, the stored budget, the payload's check, the canonical forms, the second signature's rule, the back-fill plan, the pending buffer — every chat frame, every opened channel and every back-fill ask them from the start; +45,735 on main fc24070ff, past the 32 KiB margin), measured 05.11.2026; 4_931_391 the ring and key rules of the group call and the house call's guest line (4014a, 3642s card 6 part 7a: part `roles`' call-ring ops — whether a circle group is really mine and a ring passes, when a ring gives up, a group call's ids, to whom the own key goes and with which name, where a received key goes and its record, the guest line's filing, parking and the parked keys' fate — every incoming ring, every call key over a 1:1 line and the native call gate ask them from the start; +24,553 on main bb8f569b3, inside the 32 KiB margin), measured 05.11.2026; 4_906_838 a house's task templates and the room-task aggregator (4013f, 3642s card 6 part 6f: part `roles`' template ops — reading, saving, creating, editing, deleting, taking a sync's list in with every field cleaned, applying a template into room tasks — and the aggregator over my houses and my children's; the house screen's templates, the Alltag view and the calendar bridge ask them from the start; +36,841 on main dc284b970, past the 32 KiB margin), measured 05.11.2026; 4_869_997 the pending queues per pair line (4013e, 3642s card 6 part 6e: part `roles`' queue ops — the room-task queue with its dedupe and the receivers' two membership questions, the group-event queue with what a fresher event supersedes and whether something still waits — every room-task and group-event packet, the flush on each connect and the circle's "still on the way" ask them from the start; +30,692 on main 54c958067, inside the 32 KiB margin), measured 05.11.2026; 4_839_305 a room task's attachment record rules (4013d, 3642s card 6 part 6d: part `roles`' attachment ops — the check of a record from another device, the type whitelist and the safe type, image and PDF, the house of a storage key; the room-task receive path calls the check directly instead of asking the web — every room-task packet and every shown proof ask them from the start; +5,662 on main b50fb7193, inside the 32 KiB margin), measured 05.11.2026; 4_833_643 a house's room-task rewards (4013c, 3642s card 6 part 6c: part `roles`' reward ops — points to stars, whether rewards are on here, a member's balance from its ledger and over several houses, booking an occurrence — the house screen, the child's profile and every completed room task ask them from the start; +19,968 on main afb092c76, inside the 32 KiB margin), measured 05.11.2026; 4_813_675 a house's room-task records (4013b, 3642s card 6 part 6b: part `roles`' room-task ops — the three stores, adding, editing, completing an occurrence, removing with the deletion mark and its cap, the receive rules for a task, a removal and a comment, who may create, the member ids and to whom an upsert goes — the inbox, the house screen's task list and every room-task packet ask them from the start; +55,720 on main 964594e6f, past the 32 KiB margin), measured 05.11.2026; 4_757_955 a house's rooms (4013a, 3642s card 6 part 6a: part `sync`'s room ops — a room's children, lookup, descendants and ancestors, whether a parent is fine, the masks cut along the parents, who may see a room and its effective members, the pair rooms of a group — and part `ids`' group-room questions; the walk is indexed so a 20 000-room chain stays linear — every house screen, the access notices of each sync and every group's pair rooms ask them from the start; +35,105 on main aa7a1132e, past the 32 KiB margin), measured 04.11.2026; 4_722_850 a circle group's end (4011h, 3642s card 6 part 4h for card 11: part `roles`' group-end ops — whose entry is mine, whether my membership ended and the mark settles, the teardown plans of removing a group, its content, a sibling device's exit and being taken out — every group change, the circle screen and the sync ask them from the start; +8,285 on main d36b130f5, inside the 32 KiB margin), measured 04.11.2026; 4_714_565 an account's farewell and clearing a house (4011g, 3642s card 6 part 4g: part `roles`' purge ops — the farewell's plan, the re-creation guard, which stores a purge empties and what it takes out of each — the account farewell, a removal, a closed or left house purge from the start; +30,548 on main aebdaf6de, inside the 32 KiB margin), measured 04.11.2026; 4_684_017 how a house's death travels (4011f, 3642s card 6 part 4f: part `roles`' death-sync ops — the notice and acknowledgement shapes, the founder's broadcast, the receive path with the check, the acknowledgement taken in, the flush's selection, the answer with its brake — the inbox and every packet to a dead house ask them from the start; +12,575 on main 82e35694a, inside the 32 KiB margin), measured 04.11.2026; 4_671_442 a house's death (4011e, 3642s card 6 part 4e: part `roles`' death ops — the signed sentence, closing on the founder device and the founder's other device, the receiver's check with card 2's chain, the death book with its fail-closed rows, the forward mark, the outbox, the owed teardown and the founder's rows; the leave reads the book directly — every house packet, the inbox and the house list ask them from the start; +41,720 on main 4ee1e5cca (built 4,629,722), past the 32 KiB margin), measured 04.11.2026; 4_629_017 the stub-house rollback and the access notices (4012h, 3642s card 6 part 5h: the ops of `rollback_notices` in part `roles` — the one-time rollback at start and the notices of every full house sync; +15,214 on main 45f4e877a, inside the 32 KiB margin), measured 04.11.2026; 4_613_803 a member leaving a house (4011d, 3642s card 6 part 4d: part `roles`' leave ops — the signed sentence, signing, the applier's check with card 2's chain, the re-join rule, who gets the request, the parked requests with the send run's plan and end, the answer's check, the applier's decision — the inbox listener, every house packet and the Haus profile ask them from the start; +43,343 on main 2c0a7b642, past the 32 KiB margin), measured 04.11.2026; 4_570_460 a circle group's move book and refused moves (4012g, 3642s card 6 part 5g for card 11.36: the ops of `move_books` in part `roles` — the move book, the refused moves and which sentence the circle shows — every chat card, member change and circle row asks them from the start; +18,813 on main 3549637ec, inside the 32 KiB margin), measured 04.11.2026; 4_551_647 a deletion names itself (4012ax, card 6 6.50: the member payload carries `listDeletedIds`, `lists` op `deletedBySender` drops what a list-right sender names; +4,153 on main 1fc7fa91f, inside the 32 KiB margin), measured 04.11.2026; 4_547_494 removing a member from a house (4011c, 3642s card 6 part 4c: part `roles`' removal ops — the signed sentence, who may remove, issuing, the receiver's check with card 2's chain and the founder's grant, the right here, the re-join rule, the proof book with its cap of 50, the receive decision — the inbox listener and every house packet's sender check ask them from the start; +38,120, past the 32 KiB margin), 03.11.2026; 4_509_374 a circle group moving onto a bound id (4012f, 3642s card 6 part 5f for card 11.36: the ops of `group_move` in part `roles` — moving an id's content, my own move and following another's, the start run, the announcements owed, whether a sender may tell me of a move and the proof it carries — the start run, every group sync with `movedFrom` and every announcement ask them from the start; +40,292 on main d8678489d, past the 32 KiB margin), measured 03.11.2026; 4_469_082 building and adopting a circle owner handover (4011r, 3642s card 6 part 4b3 for card 11.41: `buildOwnerHandover` and `adoptOwnerHandover` in part `roles` — the owner entry and the chain before it, the route, the stamp, the signature asked; a bound chain only longer and extending, an old suffix without a held link, the tip as owner — the circle's leave and its receivers ask them from the start; +14,608, inside the 32 KiB margin), 03.11.2026; 4_454_474 the circle's batched questions made linear (4011v: `circle::ask` keeps a set of the keys asked — a 50 000-entry list no longer scans the list per question; +450), 03.11.2026; 4_454_024 a circle invitation taken in on this device (4012e, 3642s card 6 part 5e for card 11: the ops of `invitation_apply` in part `roles` — my guardian's own invitation and his group message, the parking and the question to the guardians, asking again about a held roster, the order applying writes in and the drain — every group invitation and group message asks them from the start; +38,355 on main 51487fc1a, past the 32 KiB margin), measured 03.11.2026; 4_415_669 who owns a circle group, the read side (4011j, 3642s card 6 part 4b2 for card 11.41: the ops of `group_ownership` in part `roles` — the anchor, the checked handover tip, the owner entry against my account's devices, the device-gone answer, a foreign owner, the candidates and the successor — the circle screen and the receivers ask them from the start; +10,083, inside the 32 KiB margin), 03.11.2026; 4_405_586 card 2's child guardian state (3900am, 3642o guardian side part 4c: part `guardianState` — the state a child device holds of its guardians with newest-wins and the future clamp, the legacy move, the report's signed body and sealed plaintext, the admission of an opened report and the plan of adopting it — the child's inbox, every adopted guardian package and the guardian's reconnect ask from the start; +35,912 on the built 4,369,674, past the 32 KiB margin), measured 03.11.2026 on 84b90bed6; 4_369_674 with a guardian's yes to a child's circle request (4012d, 3642s card 6 part 5d: the ops of `join_request` in part `roles` — the roster digest a yes covers, the three yes payloads, the creation gate, the new group's chat card and the creation wish — the guardian inbox and the circle screen ask them from the start), 03.11.2026
export const CORE_START_MODULE_MARGIN = 32 * 1024;
export const CORE_START_MODULE_BUDGET = CORE_START_MODULE_MEASURED + CORE_START_MODULE_MARGIN;

/**
 * The cards module (card 0.134.5, CEO 3642bz condition 4) loads after the
 * first paint and grows by design — one card at a time. So it has a number
 * too: each change that moves a card into it raises the measured size here
 * by what it measured, said on card 0.134.5; anything else that makes it grow
 * stops the build.
 */
export const CORE_CARDS_MODULE_MEASURED = 3_828_579; // the pocket money requests and the queue per line (4456t, 3998c area 3: card 11's part `pocketMoney` — a child's requests, adding and resolving one, a received request and one from a peer, the queue's slot, cap and sent stamp; +23,920 on main 02d138c70 (3,804,659), past the 16 KiB margin), measured 10.11.2026; 3_803_971 the pocket money ledger (4456s, 3998c area 3: card 11's part `pocketMoney` — a received record and one from a peer with its kind and payout rules, a child's ledger with the scheduled credits laid in, its rows with the newest correction per record, its balance, an expense, a correction, a request paid and a payout confirmed; +38,383 on main 98193f662, past the 16 KiB margin), measured 10.11.2026; 3_765_588 the pocket money configs (4456r, 3998c area 3: card 11's part `pocketMoney` — the configs per child, a child's config over its ids, the shape a config must have, lifting stored credits into `carried` records, setting a config with the old schedule closed, a received config merged over the stamp; computed in memory, written at the end; +28,243 on main 0d85bd515, past the 16 KiB margin), measured 10.11.2026; 3_737_345 the credit schedule's own questions (4456h, 3998c area 3: card 11's part `credit` — the JSON face over `credit.rs` that pocket money asks: the dates of a rule, the credits a schedule carries, closing it, its root, lifting and uniting `carried`, the merge of a received schedule, the shape of a history, the credit id — with 4456g's `rwPresets`; +13,001 on main 5fc086941 as the sum, past the 16 KiB margin), measured 10.11.2026; 3_717_377 card 10's Nest content sealed at rest moved in (4307f: `formats::nest_rest` + its byte face — the at-rest keys, the address, the piece key, nonce and AAD, the size and range arithmetic, the sealed meta, folder and entry ids, the held proof v2): +18,360 bytes over 3,699,017, past the 16 KiB margin, 04.11.2026; 3_699_017 the circle's batched questions made linear (4011v: `circle::ask` keeps a set of the keys asked; +4,328 on the built 3,694,689), 03.11.2026; 3_694_569 card 10's folder sync moved in (4236, was 4225ag; CEO 4225af: part `folderSync` — `needsHash` and the plan: what goes up, comes down, is deleted where, which local copy may go after the Nest's proof, a conflict's copy, refused paths): +31,274 bytes over 3,663,295, past the 16 KiB margin, 01.11.2026 on a537d92b3; 3_663_295 card 11 timetable Fassung 3 (4234: part `groupTimetable` — the times as a chain with its head, double lessons split per day, free days by state and own, school days, sick days, links at the plan and the subject, their merge and bounds): +34,840 bytes over 3,628,455, past the 16 KiB margin, 01.11.2026; 3_628_455 card 5 Day's home screen widget moved in, card 5 on the core whole (4170, part 10b of 4027, 3642r: part `widget` — the rolling days and their sections, the month grids, the filter, names or the neutral words, asked in the tasks' session): +33,136 bytes over 3,595,319, past the 16 KiB margin, 31.10.2026; 3_595_319 card 5 Day's birthdays and the end of the in-app subscriptions moved in (4169, part 10a of 4027, 3642r: part `birthdays` — the date rules, a reminder rule's day on the zone, the hand-entered store, the contacts' birthdays with card 4's range check, what the Alltag shows; part `subs` — the old stores dropped once, the notice marker): +20,030 bytes over 3,575,289, past the 16 KiB margin, 31.10.2026; 3_575_289 card 5 Day's sync between the own devices and the shared appointments' resync moved in (4100, 3642r: part `sync` — a received calendar record into its store with the deletion note handed in, a received removal, the layers' visibility and colour, an invitation's answer, the stamp; the resync's packet, cut, what an incoming one may create, the order record; the task store put aside, the task merge by parts, the lists): +60,746 bytes, 31.10.2026; 3_514_543 with card 5 Day's viewers of a group task or list (4115t: part `taskinvites` — who gets it only to look at, the packet per recipient marked `viewer` without the list of viewers, a received mark kept, a viewer's own answers silenced; part `tasks` — no own entry for a viewer): +6,907 bytes, 31.10.2026; 3_507_636 with card 5 Day's invited tasks and lists moved in (4099, 3642r: part `taskinvites` — the send queue's keys, rows, ledger records, park plan, receipt and first-invitation rules, the old queue's lift with its counter as a count, the flush's step, after and cap, whether a peer still belongs to a task, the four contact rebuilders, the nine receivers with the line's proof asked; +60,154, past the 16 KiB margin), 31.10.2026; 3_447_482 card 5 Day's viewers of a group entry (4148, 4115r: part `invitations` — the viewers are targets unless invited as well, their wire form says `viewer`, a stored one shows `viewOnly`): +4,894 bytes, 31.10.2026; 3_442_588 with card 5 Day's absence state moved in (4026, 3642r: part `absence` — the store of a Haus's absences, what still goes out, a member's view, the founder's distribution and its answer to `request_sync`, its half of a report and a withdrawal, who a message speaks for, its outbox key): +20,416 bytes
export const CORE_CARDS_MODULE_MARGIN = 16 * 1024;
export const CORE_CARDS_MODULE_BUDGET = CORE_CARDS_MODULE_MEASURED + CORE_CARDS_MODULE_MARGIN;

/**
 * The test module (card 0.130, 3642bl: cargo feature `test-module`, the test
 * mode's rules, no card) is loaded only by the test app's bundle — never by a
 * store bundle — so its size costs no person anything; it has a wall anyway,
 * so it does not grow unnoticed (something pulling a card or the 1:1 sessions
 * into it would show here first). Raised by what a change that moves more of
 * the test mode in measured.
 */
export const CORE_TESTMODE_MODULE_MEASURED = 181_363; // texts, table, selection and queue, partner half (3642bl), 26.10.2026
export const CORE_TESTMODE_MODULE_MARGIN = 16 * 1024;
export const CORE_TESTMODE_MODULE_BUDGET = CORE_TESTMODE_MODULE_MEASURED + CORE_TESTMODE_MODULE_MARGIN;

/**
 * The MLS module (3901a; CEO 3901n, card 0.134.5: cargo feature `mls-module`,
 * the house groups on openmls, no card) is fetched only on a device that
 * holds a house on MLS — never in the start load, never with the cards
 * module. Its wall keeps it from growing unnoticed (a card pulled into it, or
 * openmls into another module, would show here or at the walls above).
 */
export const CORE_MLS_MODULE_MEASURED = 1_422_589; // openmls 0.7.4 with its `js` feature, the ts-mls import and the group operations (3901a), 26.10.2026
export const CORE_MLS_MODULE_MARGIN = 16 * 1024;
export const CORE_MLS_MODULE_BUDGET = CORE_MLS_MODULE_MEASURED + CORE_MLS_MODULE_MARGIN;

export function checkCoreWasm(folder = dir, root = repo) {
  const manifest = JSON.parse(readFileSync(path.join(folder, 'MANIFEST.json'), 'utf8'));
  const findings = [];
  const names = Object.keys(manifest.files ?? {});
  if (folder === dir || root !== repo) {
    const sources = coreSourcesHash(root);
    if (manifest.sources !== sources) {
      findings.push(`MANIFEST.json was built from other Rust sources (sources ${manifest.sources ?? 'missing'} ≠ ${sources} for core/src, Cargo and the generated door files): the modules are not what this core builds (4006m)`);
    }
  }
  if (!names.some((n) => n.endsWith('.wasm'))) findings.push('MANIFEST.json names no .wasm');
  for (const must of ['aregoland_core_bg.wasm', 'aregoland_cards_bg.wasm', 'aregoland_testmode_bg.wasm', 'aregoland_mls_bg.wasm']) {
    if (folder === dir && !names.includes(must)) findings.push(`MANIFEST.json names no ${must} (the modules of the split and the MLS module, card 0.134.5, and the test module, 0.130)`);
  }
  for (const name of names) {
    let bytes;
    try {
      bytes = readFileSync(path.join(folder, name));
    } catch {
      findings.push(`${name}: missing`);
      continue;
    }
    if (name === 'aregoland_core_bg.wasm' && bytes.length > CORE_START_MODULE_BUDGET) {
      findings.push(`${name}: ${bytes.length} bytes — over the start budget ${CORE_START_MODULE_BUDGET} (card 0.134.5, 3642bu)`);
    }
    if (name === 'aregoland_cards_bg.wasm' && bytes.length > CORE_CARDS_MODULE_BUDGET) {
      findings.push(`${name}: ${bytes.length} bytes — over the cards-module budget ${CORE_CARDS_MODULE_BUDGET} (card 0.134.5, 3642bz)`);
    }
    if (name === 'aregoland_testmode_bg.wasm' && bytes.length > CORE_TESTMODE_MODULE_BUDGET) {
      findings.push(`${name}: ${bytes.length} bytes — over the test-module budget ${CORE_TESTMODE_MODULE_BUDGET} (card 0.130, 3642bl)`);
    }
    if (name === 'aregoland_mls_bg.wasm' && bytes.length > CORE_MLS_MODULE_BUDGET) {
      findings.push(`${name}: ${bytes.length} bytes — over the MLS-module budget ${CORE_MLS_MODULE_BUDGET} (card 0.134.5, 3901n)`);
    }
    const got = createHash('sha256').update(bytes).digest('hex');
    if (got !== manifest.files[name]) findings.push(`${name}: sha256 ${got} ≠ manifest ${manifest.files[name]}`);
  }
  return findings;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const findings = checkCoreWasm();
  if (findings.length) {
    console.error('[core-wasm] the committed core is not what MANIFEST.json says — rebuild with `pnpm core:wasm`:');
    for (const f of findings) console.error(`  ${f}`);
    process.exit(1);
  }
  console.log('[core-wasm] committed core matches its manifest');
}
