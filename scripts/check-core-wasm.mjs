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
export const CORE_START_MODULE_MEASURED = 3_363_864; // card 6's signed roles (4010c, 3642s card 6 part 3c: part `roles` — the founder's delegation with its point-in-time rights, merge and planner, the role grant with the best grant per member and the roster roles, the founder hand-over with its chain walk, the signed role matrix with its admin switches, founder-only rights and receive gate, and the records this device signs; every house sync resolves founder, grants and matrix through it from the start; +159,830, past the 32 KiB margin), 30.10.2026; 3_204_034 with card 6's join calls (4009b, 3642s: part `server`, `joins`/`pending` — what a request seals for the founder, the request with every refusal by name and the ban notice, the founder's list with the names opened and the keys it teaches, the founder's answer with the names only sealed, the own requests with the answers waiting at the house, the acknowledgement, the own join marks with their reconcile, a child's held answers — with the web's adapters (part 2) the inbox listener's answer path, the join dialog, the founder's request list and the houses screen's reconcile ask them; +34,623, past the 32 KiB margin), 30.10.2026; 3_169_411 with card 6's small rights of members (4010a, 3642s card 6 part 3a: part `rights` — the reader lists a founder publishes, the presence watch list of house members, the sender check of a circle message, the guardians this device knows of a child — and the server part's house ban calls and admission ticket; the circle receivers and the house screen ask them from the start; +42,558, past the 32 KiB margin), 30.10.2026; 3_126_853 with card 2's guardian admission (3900g, 3642o guardian side part 1c: part `guardianAdmission` — the one door of a guardian's setting with its value signature, the frozen head, the replay ledger asked of card 4, the strings a guardian signs and the switch values — the inbox listener checks a guardian's package from its start; +13,268, inside the 32 KiB margin), 30.10.2026; 3_113_585 with card 2's guardian setting taken over on the child device (3900f, 3642o guardian side part 1b: part `guardianApply` — which payload each category understands, what it writes, whether the value changed, the 12 bar, the FSK order's guards with the last delivered level, the quiet windows' bounds, the strict ends, opening the sealed payload on `formats::guardian` — the inbox listener applies a guardian's package from its start; +28,383, inside the 32 KiB margin), 30.10.2026; 3_085_202 with card 6's own server calls (4009a/4104a, 3642s: part `server` — the directory entry and its heartbeat with the listing digest, the purge, the search and its tags, the founder-gone mirror, the house subscription with its anchor reasons, the FSK heartbeat, status and level set, the founder hand-over; every request built and every answer read on the core's transport API, the key, the network and the notices kept by the web; past the 32 KiB margin), 30.10.2026; 2_939_726 with card 2's guardian lock records on a child device (3900a, 3642o guardian side part 1: part `guardianLock` — the guardian's switches as the gates read them, the call switch and limit, the approved contacts, the lock memo with the lock question and setter, the packages kept unread with their deadline — the contact list's filter, the inbox's stranger routing and the call gate ask from the first screen; +33,030, past the 32 KiB margin), 30.10.2026; 2_906_696 with card 2's own-device sync pieces (4091, 3642o: part `sync` query `pieces`, actions `piece`/`dropPieces` per pair room over `transport::sync::mesh` `Pieces` + `split` — the device sync splits and reassembles every large envelope from its start; inside the 32 KiB margin), 30.10.2026; 2_897_629 with card 6's house sync line (4008a, 3642s: part `line` — what may come into a house with the signature checks asked, the founder-only fields of a newer sync, the sealed sync's envelope, the house line's login, the wake preference with whom an event wakes, the roaming pointer and the own preference in the roster — read by the inbox listener's house sync, the house lines and every wake-up from the start; past the 32 KiB margin), 30.10.2026; 2_811_479 with card 6's house sync payload (4090, 3642s: part 2c — the full state a sync carries with the roster rows' pre-key bundles, a child's data only to its audience, the removed members and role delegations only to a member, cut to the guest list for a stranger of a listed house and to nothing for anyone else, one row's bundle field, the reader of an incoming attachment-storage pointer — every house sync and every answer to a sync request builds it from the start; past the 32 KiB margin), 30.10.2026; 2_773_510 with card 6's house sync, first part (4007a, 3642s: who may hold what of a house before a sync leaves — the roster, posts, channels, rooms with the org tree's sight, reports, a child's data — the sender's authority, the merges of posts, reports, channels, activity, rooms with the deletion gate, the roster with tombstones and rewards — read by every house sync from the start; past the 32 KiB margin), 30.10.2026; 2_589_371 with card 11's attachment head and sender binding (4006, 3642x: the reader of every `attachment_start` before a buffer is laid, the binding to the line's peer and the container's members — the line reads heads from the first connection on; inside the 32 KiB margin), 30.10.2026; 2_583_025 with card 11's receipt queues (4001, 3642x: part `receipts` — the marks `_receipt` of the eleven circle queues, one queue's operations over its stored list, the scan of the state row, the start sweep with its member rule and the invitation a member answered — the receipt handler, the start sweep and every flush ask them from the start on; past the 32 KiB margin), 29.10.2026; 2_521_379 with card 2's own-device sync sent forms (3996e, 3642o: part `sync` over `formats::device_sync` — the sync key and the previous one held in the core with the grace asked of part `secret`, the envelope sealed with the web's id and IV, its binding checked on opening, the sealed receipt built and opened for this pair; the device sync seals and opens from its start; inside the 32 KiB margin), 29.10.2026; 2_499_339 with card 2's own-device sync outbox (3996d, 3642o: part `sync` over the sync engine's outbox — transient events, dedupe key, 200 cap, the parse cache of 3660 and the write-behind of 3718; the device sync enqueues every own change from the first screen; inside the 32 KiB margin), 29.10.2026; 2_487_231 with card 2's own-device sync records (3996b, 3642o: part `sync` over the sync engine's memory, tombstones and clock — the known own devices with the registry reconcile, the replay memory and the sealed-receipt peers, the proven decrypt failures with threshold, touch brake, healing and pruning, the deletion notes with their parse cache, parse count and the batch of 4030, the future clamp's paths — the device sync starts at boot and nineteen modules ask the deletion notes from the first screen; past the 32 KiB margin), 29.10.2026; 2_420_029 with card 11's area switches (4005, 3642x: the shared switch record with its stamp rule and the bound sender, the owner gate over the member list with the account proof asked, my hiding and order, the resolver of what a group card shows, the pending outbox per line, a group's clean-up and move — the receivers, every group packet's meta, the teardown, the move and the sync pot ask them from the start; with them the area stamps and the web's answers (`ask`, `stamp`) now in both modules; past the 32 KiB margin), 29.10.2026; 2_374_165 with card 11's house timetable (4003, 3642x: the record aregoland_timetable_entries read past the shelf as the web did, its writers with the patch never moving a lesson to another house, the house sync's full replacement with its bounds and the newly disrupted ones, the readers — read synchronously by the house's full sync and feature check from the start on; inside the 32 KiB margin), 29.10.2026; 2_354_619 with card 6's house store and the stores beside it (3901b, 3642s: the houses with every lift of an older record, the save and the two migrations at load, the seen reports and own order, the appearance, look and look-off, the list records, the house ids, the house emojis, the network helper's record — read from the start by the house sync, the P2P receivers, the Menschen list's house rows; past the 32 KiB margin), 29.10.2026; 2_262_320 with card 2's account secret with its read grace, its rotation, the proof fingerprint and the whoami readers (3996a, 3642o: the stored secret past the shelf, the 14-day grace with its stamp kept honest, the rotation's guard; the pending list, the four _dsrot frames, the signed strings, the sealed inner record and every check of a received frame on the core's ECDSA verifier; the proof record, its replacement rule with the reveal/commit hashes, the own proof adopted, the verdicts; the readers of the server's own-account answer — the device sync and the cloud keys read the secret synchronously when they start, the device list shows the open targets, the suspension check and the pairing payload read the fingerprint, the inbox listener asks whoami; past the 32 KiB margin), 29.10.2026; 2_203_828 with card 2's account key certificate and device binding (3995a, 3642o: the two stored records valid only for the current key and device, the payloads, the chain device id → device key → account key → payload, the certificate alone, the acting device's through a converged predecessor, the carried and the proven anchor — every received device list, house proof and pairing payload checks the chain from the start) and the founder key rules (3995b: the founder's devices, the sender and this-device questions, the acting device, the sibling persona, the retired-key record filter, the hand-over approval's canonical form and check against the shipped keys — the receivers and the house screen ask them from the start; past the 32 KiB margin), 29.10.2026; 2_158_505 with card 2's account key lineage (3906ae, 3642o: the succession graph — the stored conclusions per proven origin with their caps, the session's proven edges, the check of both signatures on the core's ECDSA verifier, which the start module did not carry before, the verdicts and the two synchronous readers the person index asks from the start; past the 32 KiB margin), 27.10.2026; 2_105_749 with card 2's account key (3906e, 3642o: the stored record with only well-formed successions, the retired keys' private halves, the fresh-pairing marker, the same-identity rule, the convergence rule with its 14-day window, the guard after the awaits, the chain kept on the same key and the union, the derived secret — the public key is read synchronously by every pairing payload and device list from the start; inside the 32 KiB margin), 27.10.2026; 2_083_646 with card 2's roster shared with contacts (3906p, 3642o: the signed roster, profile, peer-name and attestation forms, the signature cache, the names given to a contact's devices, the contacts' rosters with gate, last writer wins, attestation upgrade and kept entries — read by every fan-out to a contact's devices from the start; past the 32 KiB margin), 27.10.2026; 2_026_207 with card 2's own device roster (3906c, 3642o: the account's device list read past the shelf, the own entry, a received entry's two lanes and kept certificates, the own profile and its suggested name, rename, a peer's name, forget, prune, the strictly rising share stamp — the permission „is this one of my devices" every gate asks from the start; past the 32 KiB margin), 27.10.2026; 1_991_900 with card 2's child-link code (3906b, 3642o: the payload a guardian shows, its reader with the case rules of 1357j — Rust's full Unicode case mapping, as toUpperCase/toLowerCase — the one-time part's shape and the string the child signs; read synchronously by the scanner), 27.10.2026; 1_979_284 with card 11's family points and the old family group's move (3893b, 3642x: the ledger aregoland_family_rewards with its hardening, union insert, minting and streak; the move's plan and family-mark removal), 26.10/27.10.2026; 1_930_906 with card 2's other readers and writers of the stored identity (3906a, 3642o: the child lock's child flag and the house call's child limit, the raw own device id of the media holders, the media reduce consent, the room tasks, the child device aliases and the roster, the shared profile's name, the own profile's display name on the wire, the server's child state back, the header avatar's name, the demo child's guardians — all read at boot or on the first screen), 26.10.2026; 1_922_920 with card 11's circle groups (3893a, 3642x: the member lists and the meta with the founder latch, the device sync's two ways in, the mirror of a wire list, the readers the receivers, the call gate and the sync pot ask from the start on), 26.10.2026; 1_829_615 with card 2's identity (3824, 3642o: the stored identity record, its builder, the staged link, guardian fields, display name, main-device election, AL-ID mirror, own device name, the EUDI anchor's local half — loadIdentity is read synchronously at boot and by the first screen), 26.10.2026; 1_782_686 with card 4's guardian relations (3882z: anchors, grant ledger, notify tier, children cache and child profiles), 26.10.2026; 1_727_802 with card 4's Menschen lists (3882x: tabs, per-group and per-house list settings, the stranger rule and its gates, the list), 26.10.2026; 1_654_414 with card 4's person index and person purge (3882d: the index over all devices of one person, the purge's targets, child pots and traces), 26.10.2026, inside the margin; 1_628_623 with card 4's 1:1 chat store (3882c: the chat list, histories, marks and muted chats, a received message's time, read marks, the mirror's record side), 26.10.2026, on 1_550_634 after the plain house SDP path left (3887a); 1_552_043 with card 4's contact requests, request switch, resend schedule, sender outbox with the pairing rules and pairing evidence (3882b), 26.10.2026; 1_459_032 with card 4's contact store, block list and the stores beside them (3882a: contacts, nonces, blocked list and labels, categories, notes, recommendations, the ban mirror's queue, the tombstone sweep), 26.10.2026; 1_384_519 with the house call's state machine (3851k), 25.10.2026; 1_355_312 with the 1:1 call's state machine (3851j), 25.10.2026; 1_335_617 with the P2P line's receive rules (3851c), 25.10.2026; 1_325_780 with the P2P line's signaling shapes (3851b) beside card 0's Nest send gate, 25.10.2026; 1_294_255 with card 0's Nest send gate `nestGate` (3835m, CEO 3835g: +20,294, inside the 32 KiB margin), 25.10.2026; 1_273_961 with the P2P line's frames (3767), 25.10.2026; 1_206_613 with card 0's start parts + the Dashboard (3733), 24.10.2026
export const CORE_START_MODULE_MARGIN = 32 * 1024;
export const CORE_START_MODULE_BUDGET = CORE_START_MODULE_MEASURED + CORE_START_MODULE_MARGIN;

/**
 * The cards module (card 0.134.5, CEO 3642bz condition 4) loads after the
 * first paint and grows by design — one card at a time. So it has a number
 * too: each change that moves a card into it raises the measured size here
 * by what it measured, said on card 0.134.5; anything else that makes it grow
 * stops the build.
 */
export const CORE_CARDS_MODULE_MEASURED = 3_422_172; // card 5 Day's received invitations moved in (4098, 3642r: part `invitations` — the store and its loader with the field checks, the merge, the answer, a split piece's series, a received cancellation, „Behalten“, the calendar entries with the shield's label, the send queue's rules and the flush's step, the shield and the wire form per recipient; +64,502 over 3,357,670 on main, past the 16 KiB margin), 30.10.2026; 3_347_706 card 5 Day's bookings and time blocks moved in (4025, 3642r: part `bookings` — the template and request stores, the slot windows, the writers, the member's view, the distribution, the moderator's half and a moderator's sync; part `blocks` — the block on a day and its substitute, the pause that follows its appointment, the block type catalogue, the stored blocks, the running block's do-not-disturb and its whitelist; +72,498, past the 16 KiB margin), 30.10.2026; 3_275_208 card 5 Day's room tasks in the calendar moved in (4024, 3642r: part `rooms` — the house gradient's colour, an own and a child's room task as a read-only entry, the entry ids built, recognised and taken apart; +7,252, inside the 16 KiB margin), 30.10.2026; 3_267_956 card 5 Day's receive check of the day packets moved in (4023, 3642r: part `wire` — the field checks, the span limits, the recurrence fields, the invitation, the child's wish and the guardian's answer, the counter-proposal, an own appointment of a resync; +11,673, inside the 16 KiB margin), 30.10.2026; 3_256_283 card 5 Day's .ics import and export moved in (4022, 3642r: part `ics` — the reader with its limits and the UTC times on the platform's zone, the import's records with the fresh-id places, the re-import merge, the whole export file, the window presets; +74,801, past the 16 KiB margin), 30.10.2026; 3_181_482 with card 11's timetables per group moved in (4071a, part 2 of 4003a/c: the record with its cap of 60 that never pushes my own plans out, the reader bounds, the own writers of grid, lessons, picture, weekdays and the copy from a house, the per-field, per-row and per-lesson merge with the creator's removal right, the receipt's questions, this device's packed ticks and chosen weeks; past the 16 KiB margin), 30.10.2026; 3_084_041 card 5 Day's reminder plan refuses an appointment id in its own namespaces (4021e: +780, inside the 16 KiB margin), 30.10.2026; 3_083_261 with card 5 Day's reminders moved in (4021, 3642r: part `reminders` — the reminder units and default leads, the plans of appointments, tasks, birthdays and time blocks with the quiet time, the store's records with their lifts and the received sync record, the runner's due choice; the zone handed in as a table; past the 16 KiB margin), 30.10.2026; 3_010_410 with card 11's group attachments' records moved in (4006: the queue of every line with its cap and dedupe, the orphan run's record; inside the 16 KiB margin), 30.10.2026; 2_994_211 with card 11's cost split and budget fixes (4004d: lengths, a member's reserve below the cap, no confirm of a retracted settlement, no second removal stamp, no group move by id from an own device, own amounts real numbers, a text amount skipped in the balance, a config's amount below 0 refused; +1,536), 29.10.2026; 2_992_675 with the sync engine's tombstone parse cache and its parse count (3996b: +3,079, the cards that read deletion notes carry it), 29.10.2026; 2_989_596 with card 11's moments on my own devices moved in (4000d: the sync pot's shape and merge with the group, the removal line and the author's moderators kept, the full state, the mirror's live budget, the media catch-up's candidates, the backfill, the move of inline bytes, the daily sweep's strict references, recipient lists and orphans' grace; past the 16 KiB margin), 29.10.2026; 2_961_054 with card 11's moment receipt moved in (4000c: what other members send — the door with its shape, caps and positive list, the merge with removals and the moderator rule, reactions and comments warm and archived, revocations, the covered and asked media questions with the own-device and known-sender questions; past the 16 KiB margin), 29.10.2026; 2_890_353 with card 11's food offers moved in (3956d/4002: the record with its cap, the own writers, the per-field and per-eater merge with the author, cook and eater rules, the readers' order, the receipt's questions; past the 16 KiB margin), 29.10.2026; 2_847_515 with card 11's cost split and budget moved in (4004a: the expenses and settlements with the creator, debtor and creditor rules, the split and the debt overview; the budget configs with their credit schedule and history, the ledger with its computed credits, the owner and stored-row rules; past the 16 KiB margin), 29.10.2026; 2_712_234 with card 5 Day's shopping household moved in (4020/3897an: the roster per scope with its merge, the sender check with the narrow bootstrap, the received packet, the pending outbox, the apply halves of the item pots), 29.10.2026; 2_677_620 with card 11's moments' feed store moved in (4000b: the feed with its recipient table, cap and fair warm choice for the archive, tombstones, the queue of every line, readers, the moderation rule and the own writers; past the 16 KiB margin), 29.10.2026; card 11's moment records of this device moved in (4000a: „Ausgeblendet", „An diesem Tag" with its never-show list, the six switches, „Nur bei dir" with its clean reader and writers, „Momente aufbewahren" with the due originals and the round, the archive and media record rules; past the 16 KiB margin), 29.10.2026; 2_495_378 with card 11's polls moved in (3956c: the record with its cap, the own writers, whether a poll is closed, the per-voter merge with the creator and voter rules, the receipt's questions), 27.10.2026; 2_459_055 with card 5 Day's shopping list moved in (3897c: the items and the pantry per scope, the merges, the item and pantry writers, the meal plan's projection and its reconcile), 27.10.2026; 2_394_149 with card 2's check of a joined device's key proof (3906d: the pairing part's `joinedHolds`), 27.10.2026; 2_392_781 with card 10's large-file streaming moved in (3835aj: the running SHA-256 on the byte face, the player's ranges, the answers' plans), 27.10.2026; 2_384_574 with card 5 Day's task rewards moved in (3897ad: the settings with their frozen weeks, a guardian's value read strictly, the activity per day, the week maths, points, bonus, streak and settling), 27.10.2026; 2_337_836 with card 10's house cloud crypto decisions moved in (3835dp: the binding text, a body's form and how it opens, the open path, the plaintext size, the stored name forms, a folder's chain), 27.10.2026; 2_324_326 with card 5 Day's received tasks and lists moved in (3897r: task and list invites with the deletion notes handed in, withdrawals, keep or delete, a member's leave, the list's members), 27.10.2026; 2_277_498 with card 10's house cloud API rules moved in (3835ct: the views and records, the lists and tag filter, the folder tree's depth and moves, the purge keys and archived copies, the delete requests, the provider chain, settings and versions), 27.10.2026; 2_210_696 with card 11 part 2 moved in (3826, 3642x: the Pinnwand and „Wer bringt was“ with the area stamps they merge with), 27.10.2026; 2_132_302 with card 10's house relay moved in (3835dg: the keys a member may upload into, the limits, the offer's and chunk's checks, the chunk plan, the real folders and download rooms of a key, the bridge's slots, the other bridges, the message shapes), 27.10.2026; 2_104_671 with card 5 Day's shared task members and approvals moved in (3897q: which member entry is mine, a member's state on a day, the content lock, my status and a member's arriving status, reports and decisions with the creator's account read from the line), 27.10.2026; 2_066_605 with card 10's house provider secrets and bridges moved in (3835cs: the secret store with its deletion notes, the chain plan, the bridges, founder devices and eligible requesters, the verdict on an arriving secret, the revocation of stale bridges), 27.10.2026; 2_024_967 with card 10's house folder keys and delegation moved in (3835cr: the key cache's choice of the latest generation, the verdicts on arriving keys and grants, a new member's skips, the catch-up targets, the founder's delegation choice), 27.10.2026; 2_007_145 with card 5 Day's tasks moved in (3897b, 3642r: the task and list stores with their lifts, every writer with its effects, the occurrence maps, the cascades, triggers, visibility, priority, completions, the card's cap, done tasks in the calendar), 27.10.2026; 1_912_074 with card 10's house cloud index moved in (3835cq: the eight stores and the deletion archive, last write wins with the house boundary and the deletion notes, the creator rule, the check and apply halves of the receive path, snapshots), 26.10.2026; 1_866_646 with card 7 World's second part (3825, 3642t: link safety, the content view's sort and filter), 26.10.2026; 1_825_692 with card 10's house cloud signed forms moved in (3835cp: write, creation and delete proofs, delegation grants, the folder marker and signed folder policies, with the account key chain), 26.10.2026; 1_734_037 with card 5 Day's event store and day frame moved in (3897a, 3642r: the own appointments and a received answer, labels, counter-proposal inbox, Settings → Alltag, the „Tage" view and widget filter, rolling days, withdrawn entry, probe counts, weekday summary), 26.10.2026; 1_664_435 with card 2's identity part gone to the start module, card 2 here dispatches by part (3824, 3642o, +55), 26.10.2026; 1_664_380 with card 10's cross-owner outbox moved in (3835cb: outbox, received list, offer gate and quota, chunk plan, messages), 26.10.2026; 1_644_640 with card 5 Day's occurrence model (rrule, series, span) moved in (3770, 3642r), 26.10.2026; 1_514_249 with card 10's cross-owner copy key part moved in (3835an), 26.10.2026; 1_490_931 with card 10's desktop relay rules moved in (3835am), 26.10.2026; 1_483_984 with card 10's transfer engine rules moved in (3835ao), 26.10.2026; 1_471_830 with card 10's media holder pot moved in (3835bm), 26.10.2026; 1_456_338 with card 10's offload filter and plan, preview store answer and pressure order moved in (3835ak), 26.10.2026; 1_437_117 with card 10's restore answer moved in (3835ap), 26.10.2026; 1_430_095 with card 10's backup chunk rules moved in (3835bf: part sizes, paths, head, manifest checks), 26.10.2026; 1_417_887 with card 10's backup transfer rules moved in (3835az: listing, signing, providers, network errors), 26.10.2026; 1_404_524 with card 10's backup sources, restore allow-list and local manifest moved in (3835ay), 26.10.2026; 1_392_808 with card 10's backup paths, windows, sealed note and rankings moved in (3835ax), 25.10.2026; 1_352_558 with card 10's backup scope and status moved in (3835ai), 25.10.2026; 1_335_881 with card 10's index rules moved in (3835ah: folder tree, files, tags, retention, statistics, settings, byte deletes), 25.10.2026; 1_273_474 with card 10's chunked file format WCv3 on the byte face (3835d), 25.10.2026; 1_262_491 with card 10's Nest placements and distribution moved in (3835m), 25.10.2026; 1_242_694 with card 10's Nest pieces' rules moved in (3835l), 25.10.2026; 1_221_008 with card 10's Nest crypto and sign-in moved in (3835k: formats on the byte face, bulk AES on the platform), 25.10.2026; 1_163_644 with card 10's storage rules moved in (3835j: S3 signing, WebDAV, desktop slot), 25.10.2026; 1_121_806 with card 10's Google PKCE login moved in (3835i), 25.10.2026; 1_092_315 with card 10's provider rules moved in (3835h: URL rules, provider secrets, backup cloud access, wallet), 25.10.2026; 1_027_472 with card 10's upload queue and capture state moved in (3835c: the Nest upload queue, the photo backup's and the Nest auto-capture's state), 25.10.2026; 996_107 with card 10 Cloud moved in (3764, 3642w: the cloud index, the folder view mode), 25.10.2026; 970_650 with the rest of card 13 moved in (3828: cards and tickets, filters, passkeys, otpauth, generator, pkpass, autofill markers, vault feed), 25.10.2026; 815_596 with card 13 Passwords moved in (3750, 3642z: entries, Google 2FA transfer, HOTP/TOTP codes), 25.10.2026; 766_749 with card 11 Circle moved in (3749, 3642x: Kreis news, tile count, circle queues liveness), 25.10.2026; 727_187 with card 7 World moved in (3748, 3642t: lists, seen marks, settings, age ceiling, feed filter), 24.10.2026; 619_054 with card 2 Account (3747, 3642o: pairing guards, vault fingerprint); 522_190 with card 12 Diary (3732), 447_001 with card 14 Cooking (3731), 351_901 with card 9 Money (3730), 328_623 with card 0's reports (3723), 205_422 with card 8 Discover (3729), frame alone 95_832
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
