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
// Card 6's posts on a not-newer sync (4009bc, 6:P51): + 27,768 bytes
// (8,074,751 → 8,102,519) for `postsGainedFromStaleSync` / `ownPostsMissingIn`
// in `core/src/cards/house/sync/merges.rs` — every house sync the inbox takes
// asks them. Stated on card 0.134.5.
// The identity registry (5457, cover 4455 piece g): + 72,103 bytes
// (8,196,287 → 8,268,390) for `core/src/cards/account/identity_registry.rs`
// — the identity list, its bindings and the identity questions of a Haus
// are read synchronously from the start. Stated on card 0.134.5.
// The identity join (5458, cover 4455 piece h): + 33,018 bytes
// (8,268,380 → 8,301,398) for `core/src/cards/account/identity_join.rs`
// — the own identities' list is taken over by the sync pot from the start
// and the join's events arrive on the device sync. Stated on card 0.134.5.
// The profile merge (5459, cover 4455 piece i): + 52,950 bytes
// (8,306,431 → 8,359,381, main b5e82633b with the auto policy's + 5,033
// inside the margin) for `core/src/cards/account/profile_merge.rs`
// — the one view merges every put-away stand at the start (`one-view.ts`
// from App.tsx), so its classes, union and plan are asked from the start.
// Stated on card 0.134.5.
// The files on their way into a chat (5511, cover 4933 piece d): + 8,999
// bytes (8,451,154 → 8,460,153, main 0c2cd20ef) for
// `core/src/cards/app/incoming_transfers.rs` — the live line's receive
// handler asks it at every file head and piece, from the start. Past the
// margin as the sum with 5484 and 5510 since 8,419,574. Stated on card 0.134.5.
// The account record v:2 (5356o, card 2 part `proofFp`, plan 5148w): +16,743
// bytes (8,563,521 → 8,580,264, run 22478) for `core/src/cards/account/
// proof_fp.rs` — the recovery key's public half read and checked (the P-256
// point, its fingerprint v:2, the Argon2id record's set), the renewal chain
// verified (ECDSA P-256 per step), the step from v:1. The suspension check
// and the pairing anchor read the record from the start, so it stays in the
// start module. Stated on card 0.134.5.
export const CORE_START_MODULE_MEASURED = 8_694_115; // the live line's streamed send ways (5984s, cover 5984, card 0 part `sendtable`, `app/send_table.rs`: the rows of sendFile, sendMoment, sendAttachment and sendAvatarChunks, a file's receipt timer only with chunks left and a peer that receipts files, the chunk size and the moment's plan — small form and start chunk; +2,448 on main 86ff828f8 at 8,691,667) — past the 32 KiB margin by 317 B as the sum with what landed since 8,661,030, measured by the seat build (run 23609) 08.12.2026 — before it 8_661_030 for the orphan sweep of chat media (5655, cover 4933 piece i part 4, card 0 part `chatmediasweep`, `app/chat_media_sweep.rs`: once a day by the swept marker, the keys that name a medium and which count as a source, the texts parsed as JSON.parse does with broken ones throwing, the orphan map with its 30-day grace counted as JavaScript counts its values, the marker before the orphan map; +27,569 on main 9632dfb3a+5654a at 8,633,461) — past the 32 KiB margin by 14,472 B over 8,613,790 as the sum with the migration (5654, +18,678) that rode inside it, measured 06.12.2026 — before it 8_613_790 for the backup source and the preview reduction of chat media (5653, cover 4933 piece i part 2, card 0 part `chatmediabackup`, `app/chat_media_backup.rs`: the backup list with the oldest version for a record that does not open, the raw envelope head and its read-back, the kind from a MIME or a DataURL head, the read, the view, the reduction gate and the bytes freed; +18,275 on main c104789b2 at 8,595,515) — past the 32 KiB margin by 758 B as the sum with what landed since 8,580,264, measured 05.12.2026 — before it 8_580_264 for the account record v:2 (5356o, +16,743 at 8,563,521, run 22478: recovery key public half, renewal chain, step from v:1) — before it 8_532_156 for the storage form of chat media (5516, cover 4933 piece i part 1, card 0 part `chatmediaform`, `app/chat_media_form.rs`: the kind of a medium, the DataURL head, the split at the storage border, what goes out on the wire and what is shown, filling a second delivery, bytes fetched from an own device, the read and the reseal compare-and-swap; +17,649 on main b750aca0d at 8,514,507) — past the 32 KiB margin by 324 B as the sum with the storage limit (5515, +15,443) that rode inside it since 8,499,064, measured 01.12.2026 — before it 8_499_064 for the shared transfer gate (5514, cover 4933 piece g, card 0 part `transfergate`, `app/transfer_gate.rs`: a kind's class from the stored choices or its default, the choice written back, the speed cap read and written, the rank booked on entry, stepping back only for a more important rank, the 10-s deadline and 250-ms naps, whom a finished transfer wakes; +10,423 on main 84363448c at 8,488,641) — past the 32 KiB margin as the sum with the media retrieval (5512, +10,808) and the file chunk store (5513, +14,344) that rode inside it since 8,460,153, measured 01.12.2026 — before it 8_460_153 for the files on their way into a chat (5511, cover 4933 piece d, card 0 part `incoming`, `app/incoming_transfers.rs`: the kind a file head announces, the 20-s stall, bytes and percent arrived, a piece never running back, a second head keeping the furthest point, the bar's text) — past the margin as the sum with the auto policy (5484, +5,033) and the tap and preview (5510, +5,672) that rode inside it since 8,419,574 — before it 8_419_574 for the profiles (5460, cover 4455 piece j, card 2 part `profiles`, `account/profiles.rs`: the list as read, the start, the registry and key store following a separated profile, the stands and orphans, a switch's moves, a profile joined, created, followed, hidden, forgotten, deleted) — before it 8_359_381 for the profile merge (5459, cover 4455 piece i, card 2 part `profileMerge`, `account/profile_merge.rs`: the key classes of a put-away stand, the structural union, the kept map, the plan of a stand, its relations and shared items converted) — before it 8_301_398 for the identity join (5458)
export const CORE_START_MODULE_MARGIN = 32 * 1024;
export const CORE_START_MODULE_BUDGET = CORE_START_MODULE_MEASURED + CORE_START_MODULE_MARGIN;

/**
 * The cards module (card 0.134.5, CEO 3642bz condition 4) loads after the
 * first paint and grows by design — one card at a time. So it has a number
 * too: each change that moves a card into it raises the measured size here
 * by what it measured, said on card 0.134.5; anything else that makes it grow
 * stops the build.
 */
export const CORE_CARDS_MODULE_MEASURED = 4_943_869; // the recovery copy's form 2 and content 2 (5931d/e, card 10 10.22: the copy padded to 16 KiB with form 1 still opened, card 2 part `recovery` `copy`/`copyRead` — the content with guardians, the account recovery key and the separated profiles built and read back — asked by every copy deposit; +22,306 over main 31f32aa14 at 4,921,563, past the 16 KiB margin as the sum since 4,914,930), measured by the seat build (run 22954) 06.12.2026 — before it 4_914_930 for the pending recovery key (5356ag, card 2 part `proofPending`, `account/proof_pending.rs`: a new key made without the old one, its own 7 days per device, stop and withdrawal, the promotion into the account record; `proof_fp.rs` compiled into the cards module too to write that record; +30,250 at 4,884,680 on run 22484, with 5356o's signing face +10,018 that rode inside the margin since 4,874,662) — before it 4_874_662 for the recovery key v:2 (5356n, card 10 10.22, `formats/recovery_key.rs`: our German list of 2048 words (14 KB of text), the 7 words packed, the QR text with its checksum, typed words read back, the key pair through Argon2id and the fingerprint v:2 — asked only when a recovery key is made, typed or scanned; +24,599 over 4,850,063, past the 16 KiB margin), measured by the seat build (run 22469) 04.12.2026; 4_850_063 our own Argon2id and BLAKE2b (5356b, card 0 0.134.1, `crypto/argon2.rs`, `crypto/blake2b.rs` and the face `wasm_kdf.rs`: the memory-hard stretch of the recovery key's words, records `{alg, v, m, t, p, salt}` read and checked — asked only when a recovery key is made or typed; +25,327 over main 4dfe8b0c8 at 4,824,736, which stood 8,181 over 4,816,555, past the 16 KiB margin as the sum), measured by the seat build (run 22462) 04.12.2026; 4_816_555 card 14's sharing rules and card 5's invitation rest (4460ci with 4460cj, card 14 parts `settings`/`blocks`/`rules`/`suggestions` — a new filter, whether a block is a cooked meal, a recipe's media ids, whom a meal suggestion goes to, who may send one, what a send leaves of the line, a stored one's anchor — and card 5 part `invitations` — the own answer's way, a received cancellation's way with the organizer's proof asked, „Löschen" on many withdrawn — asked by every meal suggestion sent and received, every answer to an invitation and every cancellation received; +16,962 over 4,799,593 as the sum (ci +12,918, cj +4,044), past the 16 KiB margin), measured by the seat build (run 22292) 04.12.2026; 4_799_593 the shopping list's rules around its store (4460ay, card 5 part `tasks`, `day/shopping_flow.rs`: the view by store over the places the web's collation hands in, whether a tick stands, whom an announcement reaches with its payload and the ids that gate my name, the profiles' tagged pots, the waiting list's shape, what a send leaves of it, the move of the old waiting list — asked by every shopping list shown, every announcement, every own-device state and every send of the list; +16,776 over 4,782,817 (+16,792 over 4,782,801), past the 16 KiB margin), measured by the seat build (run 22270) 03.12.2026; 4_782_801 the reminders' runner round and sync (4460br with 4460bq and the absence flow and block do-not-disturb riding inside since 4460bg, card 5 parts `reminders`, `absence` and `blocks`, `day/reminder_sync.rs`, `day/reminder_tick.rs`, `day/absence_flow.rs`, `day/block_dnd.rs`: the immediate sync's gap, the quiet deferrals grouped by end, what a server answer to a set leads to, the empty plans of a locked device and push off, the remembered stamp; what a runner round does with what is due and a fired reminder's words; the Haus absence flow; the block's do-not-disturb — asked by every reminder sync, every runner round, every absence message and every incoming message's quiet check; +28,265 over 4,754,536 as the sum (bg +5,098, aw +3,474, bq +5,274, br +14,419), past the 16 KiB margin), measured by the seat build (run 22248) 03.12.2026; 4_754_536 the Haus booking flow (4460av, card 5 part `bookings`, `day/booking_flow.rs`: a counter proposal settled when the member books the offered slot, a cancelled booking's request ended, the offered slot, whether I moderate a template, never a relay to the house's placeholder, the members with a device and their role signatures, whose view is due after a member change, the Gast's empty view, what an incoming relay message does — asked by every booking relay message, every member change of a Haus with bookings and every counter proposal taken; +21,870 over 4,732,666, past the 16 KiB margin), measured by the seat build (run 22208) 03.12.2026; 4_732_666 the task messages and the proposal answer (4460au with 4460j, card 5 parts `taskinvites` and `alt`, `day/task_messages.rs` and `day/answers.rs`: a deleted shared task's and list's messages — who hears of it account-wide, a leave as my account's entry, the creator's withdrawal with its snapshot —, an invite's recipient groups, a list's peer proofs, a leave's end state, a received task's nudge; the conflict dialog's decline and what a guardian's answer to a child's proposal files — asked by every deletion of a shared task or list, every invite sent, every list item received and every proposal answered; +10,089 (4460j) and +11,909 (4460au), +21,998 over 4,710,668, past the 16 KiB margin), measured by the seat build (run 22199) 03.12.2026; 4_710_668 getting recipes in (4460i, card 14 part `import`, `cooking/import.rs`: a page's schema.org recipe — the ld+json blocks, the node, entities and tags, steps cut into sentences, persons —, a Wikibooks-Kochbuch page — the RezeptBox, the sections, the markup to plain text, the address with encodeURI —, the search word and its hits; asked by „Aus einem Link", the Wikibooks search and every recipe taken over; +33,367 over 4,677,301, past the 16 KiB margin), measured by the seat build (run 22176) 03.12.2026; 4_677_301 the rules behind Kochen's list, recipe page and saved filters (4460h, card 14 part `rules`, `cooking/rules.rs`: servings, a saved filter, the search, the list's order over the ranks the web's collation hands in, the meal sections, an amount scaled, split and joined with the count units, ingredients by shop, kcal per serving, a day shifted on the calendar, what planning does to the shopping list — asked by every list, filter count, recipe page, form and week plan; +53,250 over 4,624,051, past the 16 KiB margin), measured by the seat build (run 22164) 03.12.2026; 4_624_051 what Kochen reads out of plain text (4460g, card 14 part `text`, `cooking/text.rs`: the allergen word list over JavaScript's letters — the table `letters.rs`, 684 ranges —, an ingredient line's amount and name, a recipe from a photo's text; asked by every recipe page, the allergen filter, the recipe import and „Von einem Foto"; +27,095 over 4,596,956, past the 16 KiB margin), measured by the seat build (run 22126) 03.12.2026; 4_596_956 the password matching (4460f, card 13 part `domain`, `passwords/domain.rs`: the host of a text, the registrable domain over the public suffix list with its private section — the list itself, 155,984 bytes of text, comes in as `public_suffix_list.txt` and leaves the app's JavaScript, which no longer imports `public-suffix-data.ts` — and which vault entry belongs to a page or an app — asked by the passkey site check and every autofill and vault-device match; +176,005 over 4,420,951 with 4460v, past the 16 KiB margin), measured by the seat build (run 22100) 03.12.2026; 4_409_734 the Nest invitation's rules (5737b, card 10 part `nestInvite`, `cloud/nest_invite.rs`: an offer's shape and lifetime, a decline's shape, the id origin#place, the guest's and the owner's pot entries, whether an incoming offer is new, a winning stamp, what a decline does — asked by every offer and answer; +9,550 over 4,400,184 on main 4546f084b, past the 16 KiB margin as the sum since 4,391,969), measured 02.12.2026; 4_391_969 the stored time blocks (4460e, card 5 part `blocks` questions `storedList`/`persistPlan`: the old block forms migrated, the order, which blocks of a new list changed, were added or removed — every save of the week view and Settings → Alltag asks them; +18,847 on main 4d08e49df (4,373,122), past the 16 KiB margin), measured 02.12.2026; 4_373_122 the child place's sync rows (5706, card 10 part `nestSeal` question `potField` and the child form in `bound_ok`/`seal_out`/`open_out`: one pot field `child`, the hour kept clear, the exact stamp opened from the sealed `at` — asked by every push and pull to a child's place; +17,174 over 4,355,948, past the 16 KiB margin as the sum since 5186), measured by the gate on candidate 9abe2490 (run 21824), 02.12.2026; 4_355_948 the school PDF's dates (5186, card 11 part `groupTimetable` question `fromText`, `circle/timetable_text.rs`: dates and spans in a line, the school year deciding a missing year, the name without weekdays and times, the kind by the name, what already stands in the plan — asked when „Aus PDF eintragen" has read a PDF; +32,412 on main 32ecef643 (4,323,536 with 5489's deposit), past the 16 KiB margin over 4,307,278 by 32,286), measured 29.11.2026; 4_307_278 the house cloud's key and rights rules (5201f, card 10 parts `houseCrypto`/`houseKeys`/`houseSecrets`: which key seals an upload, the exporter's label, context and suite, a sealed name's size, a body's hash, who distributes folder keys with authority, the admins a catch-up asks, who is answered and the 30-s throttle, a recipient's outcome, the name key, whom a delegation catch-up asks, a member's secret ask, a stale bridge's removal targets, when a folder policy is signed anew — every upload, key catch-up and bridge change asks them; +11,901 on main db0e72f23 (4,295,377), past the 16 KiB margin as the sum with 5201e; raise allowed by the CEO for cover 5201, 5201r), measured 25.11.2026; 4_295_377 the house cloud API's flow rules (5201e, card 10 part `houseApi`: the stored tag and the records that go with a file, an own-PC chain entry's binding, the upload targets of a bridge and of a member, the upload chain's steps, whether a commit or restore archives and a restore's new content, a delete request's decision, who sets the chain, the trash, a folder delete's message — every house cloud write asks them; +20,111 on main a82f84881 (4,275,266), past the 16 KiB margin; raise allowed by the CEO for cover 5201, 5201r), measured 25.11.2026; 4_275_266 the house cloud relay's flow rules (5201d, card 10 part `houseRelay`: the slot this device serves — one rule for the relay's bridge and space-cloud-api's direct adapter —, the member's bridge pick, a full storage moving on, the dispatcher's gates, the bridge's door and limits, the transfer a chunk or go belongs to, the upload's folders, who may cancel; every relay frame and every direct house upload asks them; +10,071 on main c2d9489f3 (4,265,195), past the 16 KiB margin as the sum with 5201c's +14,694 since 4,250,501; raise allowed by the CEO for cover 5201, 5201r), measured 25.11.2026; 4_250_501 „Wie oft am Tag" (5267v, card 5 5.49: how many ticks a day needs, a day done at its count for the occurrence, the reminders, the widget, the priority rise and the calendar's done entries, a one-off task counting its ticks per day; every tick and every day list asks it; +4,538 on main 8f20095cb (4,245,963), past the margin as the sum since 4,232,463), measured 24.11.2026; 4_232_463 the Nest piece readers (5200q, card 10 part `nestUpload`: a sealed range's answer and size, the walk's windows and pieces, a whole content's way and fingerprint, a range's checks and copy, the plain reads from before; every download and every range asks it; with the reseal round (5200o, +10,779) +23,090 over 4,209,373, past the 16 KiB margin), measured 24.11.2026; 4_209_373 the Nest recovery's flow (5200h, card 10 part `nestRecovery`: a deposit's sorting and memo, a drop, the health's order, whether the deposit is current, a renewed proof, the silent refresh, an account recovered from a Nest; with the door's flow (5200g, part `nestAuthFlow`, +8,741) +16,131 over 4,192,137 on main c93fee39a (4,201,983), past the 16 KiB margin), measured 22.11.2026; 4_192_137 the Nest upload's outcome machine (5200f, card 10 part `nestUpload`: the rest gate and pin, a resume's validity, the open's answer, an object already there — which sealed hash to trust, when the meta goes in again —, the pieces held and their answers, the finish and its verify poll, the held proof's way, a meta's form; every upload and every held proof asks it; +12,824 on main 61ab337c4 (4,179,313), the sum since 4,174,616 past the 16 KiB margin), measured 21.11.2026; 4_174_616 the Nest byte transport's listings (5200e, card 10 part `nestTransport`: a Nest address's form, a Nest's settings state read, the object list's rows over the Nests merged newest first, a folder's entries, the folder list merged, a folder change's plain-list removals and its answer named by path, a drop's and an upload's success; every settings read, list and folder round asks it; +28,705 on main 2cdd66759 (4,145,911), past the 16 KiB margin), measured 21.11.2026; 4_145_911 the Nest byte transport (5200c/d, card 10 part `nestTransport`: the queue's holder targets, an offer's end, one entry's round and the incoming transfers cleared (5200c, +11,754), then the frames — a holder's reply, a Nest's answer over the line, the refusals and media offers, the offers of a file, the pieces taken whole and in windows, which media ids are answered, the reduce chain (5200d, +15,565); every offer, every frame and every piece asks it; +27,319 over 4,118,592, past the 16 KiB margin as the sum), measured 21.11.2026; 4_118_592 the Nest seal (4459h, card 10 part `nestSeal`: a sync change sealed for the Nest and opened from its answer with the carrier's try counts merged, the way to a Nest's rest secret — a wrap, the cache checked against the Nest, a fresh R or waiting — and the folder rounds' retry waits and add checks — every push and pull of the Nest's sync store asks them; +18,162 over 4,100,430 after the Nest card (4459g), past the 16 KiB margin), measured 20.11.2026; 4_100_430 the Nest card, addresses and areas (4459g, card 10 part `nestCard`: a file's byte area by its type, a contact's card and its line part before the signature is checked and what they change, my own card read, signed, given its line and removed, another device's address list cleaned — every roster that carries a card, every byte offer and the address pot ask them; +18,306 over 4,082,124 after the Nest mail take (4459t), past the 16 KiB margin), measured 20.11.2026; 4_082_124 the Nest mail take (4459t, card 10 part `nestMailTake`: an item's form, the packet inside, a body mail's form against its body and the body's fetch plan, the own Nest card signed, kept or dropped, the no-mailbox recheck, the page loop, the mail key and a sealed row — every round of the own Nest's mailbox asks them; +11,543 over 4,070,581 after the Nest mail send (4459f, +11,554), past the 16 KiB margin as the sum), measured 20.11.2026; 4_059_027 the Nest carry (4459e, card 10 part `nestCarry`: a carried frame's shape, the seal naming this device, the packet's way, the signed form against the body, a door's shape and seal, the three signed strings, and on the sending side who may carry, the packet id, the inline cap, the travelling form and when a door can be built — every carried frame and every order handed to the own Nest asks them; +21,442 on main ff1317f9d (4,037,585), past the 32 KiB margin as the sum), measured 20.11.2026; 4_024_216 the files of a kept report moved in (4457af, cover 4457: card 0 reports `share` — the readable lines as parts, echtheit.txt, the stamp, pruefwert.json and meldung.json with their own JSON writer, the media's names, the PDF's title; +34,433 over 3,989,783 on main, 28,233 bytes past the budget, so raised at once), measured 19.11.2026; 3_979_599 a chat report's sending rules moved in (4457ae, cover 4457: card 0 reports `send` — a message's kind and time, the items, the note and media checks, the media names, the body around its media, what an answer means; +23,909 over 3,955,690 on main, 1,896 bytes past the budget, so raised at once), measured 19.11.2026; 3_941_202 the export archive moved in (4457t, cover 4457 piece 4b: card 0 part `dataExport`'s archive questions — the media references, the analysis, which media go in under which name, fehlende-medien/fehlende-daten/nicht-im-export/auskunft texts, the media note, a further identity's folder name): +34,093 bytes over main 158f92ad3 (3,907,109), past the 16 KiB margin, 18.11.2026; 3_901_899 what goes into the data export moved in (4457e, cover 4457 piece 4a: card 0 part `dataExport` — the key table, collecting a part, the omissions with their sentences, every private key dropped, the server part's verdict): +22,726 bytes over main 873870d37 (3,879,173), past the 16 KiB margin, 17.11.2026; 3_879_173 the saved reports' records moved in (4457d, cover 4457 piece 3: card 0 part `reports`, sub-part `saved` — a kept report from messages and from a public page, the list's order, the items given back, sent and amend sent, amended, the proof kept once and confirmed, „Jetzt prüfen“): +44,179 bytes over main 3bf19f80a (3,834,994), past the 16 KiB margin, 17.11.2026; 3_828_579 the pocket money requests and the queue per line (4456t, 3998c area 3: card 11's part `pocketMoney` — a child's requests, adding and resolving one, a received request and one from a peer, the queue's slot, cap and sent stamp; +23,920 on main 02d138c70 (3,804,659), past the 16 KiB margin), measured 10.11.2026; 3_803_971 the pocket money ledger (4456s, 3998c area 3: card 11's part `pocketMoney` — a received record and one from a peer with its kind and payout rules, a child's ledger with the scheduled credits laid in, its rows with the newest correction per record, its balance, an expense, a correction, a request paid and a payout confirmed; +38,383 on main 98193f662, past the 16 KiB margin), measured 10.11.2026; 3_765_588 the pocket money configs (4456r, 3998c area 3: card 11's part `pocketMoney` — the configs per child, a child's config over its ids, the shape a config must have, lifting stored credits into `carried` records, setting a config with the old schedule closed, a received config merged over the stamp; computed in memory, written at the end; +28,243 on main 0d85bd515, past the 16 KiB margin), measured 10.11.2026; 3_737_345 the credit schedule's own questions (4456h, 3998c area 3: card 11's part `credit` — the JSON face over `credit.rs` that pocket money asks: the dates of a rule, the credits a schedule carries, closing it, its root, lifting and uniting `carried`, the merge of a received schedule, the shape of a history, the credit id — with 4456g's `rwPresets`; +13,001 on main 5fc086941 as the sum, past the 16 KiB margin), measured 10.11.2026; 3_717_377 card 10's Nest content sealed at rest moved in (4307f: `formats::nest_rest` + its byte face — the at-rest keys, the address, the piece key, nonce and AAD, the size and range arithmetic, the sealed meta, folder and entry ids, the held proof v2): +18,360 bytes over 3,699,017, past the 16 KiB margin, 04.11.2026; 3_699_017 the circle's batched questions made linear (4011v: `circle::ask` keeps a set of the keys asked; +4,328 on the built 3,694,689), 03.11.2026; 3_694_569 card 10's folder sync moved in (4236, was 4225ag; CEO 4225af: part `folderSync` — `needsHash` and the plan: what goes up, comes down, is deleted where, which local copy may go after the Nest's proof, a conflict's copy, refused paths): +31,274 bytes over 3,663,295, past the 16 KiB margin, 01.11.2026 on a537d92b3; 3_663_295 card 11 timetable Fassung 3 (4234: part `groupTimetable` — the times as a chain with its head, double lessons split per day, free days by state and own, school days, sick days, links at the plan and the subject, their merge and bounds): +34,840 bytes over 3,628,455, past the 16 KiB margin, 01.11.2026; 3_628_455 card 5 Day's home screen widget moved in, card 5 on the core whole (4170, part 10b of 4027, 3642r: part `widget` — the rolling days and their sections, the month grids, the filter, names or the neutral words, asked in the tasks' session): +33,136 bytes over 3,595,319, past the 16 KiB margin, 31.10.2026; 3_595_319 card 5 Day's birthdays and the end of the in-app subscriptions moved in (4169, part 10a of 4027, 3642r: part `birthdays` — the date rules, a reminder rule's day on the zone, the hand-entered store, the contacts' birthdays with card 4's range check, what the Alltag shows; part `subs` — the old stores dropped once, the notice marker): +20,030 bytes over 3,575,289, past the 16 KiB margin, 31.10.2026; 3_575_289 card 5 Day's sync between the own devices and the shared appointments' resync moved in (4100, 3642r: part `sync` — a received calendar record into its store with the deletion note handed in, a received removal, the layers' visibility and colour, an invitation's answer, the stamp; the resync's packet, cut, what an incoming one may create, the order record; the task store put aside, the task merge by parts, the lists): +60,746 bytes, 31.10.2026; 3_514_543 with card 5 Day's viewers of a group task or list (4115t: part `taskinvites` — who gets it only to look at, the packet per recipient marked `viewer` without the list of viewers, a received mark kept, a viewer's own answers silenced; part `tasks` — no own entry for a viewer): +6,907 bytes, 31.10.2026; 3_507_636 with card 5 Day's invited tasks and lists moved in (4099, 3642r: part `taskinvites` — the send queue's keys, rows, ledger records, park plan, receipt and first-invitation rules, the old queue's lift with its counter as a count, the flush's step, after and cap, whether a peer still belongs to a task, the four contact rebuilders, the nine receivers with the line's proof asked; +60,154, past the 16 KiB margin), 31.10.2026; 3_447_482 card 5 Day's viewers of a group entry (4148, 4115r: part `invitations` — the viewers are targets unless invited as well, their wire form says `viewer`, a stored one shows `viewOnly`): +4,894 bytes, 31.10.2026; 3_442_588 with card 5 Day's absence state moved in (4026, 3642r: part `absence` — the store of a Haus's absences, what still goes out, a member's view, the founder's distribution and its answer to `request_sync`, its half of a report and a withdrawal, who a message speaks for, its outbox key): +20,416 bytes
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
export const CORE_TESTMODE_MODULE_MEASURED = 197_763; // the scenario rows up to family.timetable-pdf-dates (5186: +136 on main 32ecef643 at 197,627, past the 16 KiB margin over 181,363 by 16), 29.11.2026; 181_363 texts, table, selection and queue, partner half (3642bl), 26.10.2026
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

/**
 * The page module (4457ab; ceo 4457j, card 0.134.5: cargo feature
 * `page-module`, the report rules of a house's public page, no card) is
 * fetched by the public page bundle and the app only when „Melden" opens. Its
 * wall keeps it small — the public page loads no card, and a card pulled in
 * would show here at once.
 */
export const CORE_PAGE_MODULE_MEASURED = 223_301; // the report rules of a public page alone (4457ab, ceo 4457j: own module, no card), 19.11.2026
export const CORE_PAGE_MODULE_MARGIN = 8 * 1024;
export const CORE_PAGE_MODULE_BUDGET = CORE_PAGE_MODULE_MEASURED + CORE_PAGE_MODULE_MARGIN;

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
  for (const must of ['aregoland_core_bg.wasm', 'aregoland_cards_bg.wasm', 'aregoland_testmode_bg.wasm', 'aregoland_mls_bg.wasm', 'aregoland_page_bg.wasm']) {
    if (folder === dir && !names.includes(must)) findings.push(`MANIFEST.json names no ${must} (the modules of the split, the MLS and the page module, card 0.134.5, and the test module, 0.130)`);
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
    if (name === 'aregoland_page_bg.wasm' && bytes.length > CORE_PAGE_MODULE_BUDGET) {
      findings.push(`${name}: ${bytes.length} bytes — over the page-module budget ${CORE_PAGE_MODULE_BUDGET} (card 0.134.5, 4457j)`);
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
