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
export const CORE_START_MODULE_MEASURED = 4_063_823; // card 2's guardian notes (3900t, 3642o guardian side part 2d: part `guardianNotes` — the rest of the signed strings with the sorted rebind list, the witness split, the dropped-guardian note, the child's own requests with their signs against the relay store, and the diagnosis kinds and lines — the child's family screen, the relay and the inbox ask from the start; +38,030, past the 32 KiB margin), measured 01.11.2026 on 902e9bb57; 4_025_793 with card 2's guardian mirror (3900s, 3642o guardian side part 2c: part `guardianMirror` — the two mirror stores with their per-category stamps and the later-stamp rule with its future guard, the child's report read back, the family tab's merged selection, what the two pots carry, the drop of unlinked children, and the calendar scope — the family tab, the child's report and the device sync read it from the start; +40,911 on the built 3,984,882, which includes 3900v's receipt (3900v did not move this line), past the 32 KiB margin), measured 01.11.2026 on 50826af42; 3_960_965 with a house's founder and anchor (4011a, 3642s card 6 part 4a: the ops of `founder_end` in part `roles` — the founder's choice for when the founder account is gone, the server's founder-gone state, the anchor failures with their first time and attempts, the founder device behind a pinned sibling on its signed device list, the founder's own devices out of the roster — the house sync, the house list and the notices ask them from the start; +23,583, inside the 32 KiB margin), 01.11.2026; 3_937_382 with a child's admission to a circle group (4010x, 3642s card 6 part 3m: the ops of `group_admission` in part `roles` — who decides, the guardian's yes per group with its sync record, the held invitations with their cap, the dismissed ones, the held creations, the roster digests, the screen's sentence keys — the invitation receivers and the circle screen ask them from the start; +28,831 on the built 3,908,551, inside the 32 KiB margin), 01.11.2026; 3_908_220 with card 2's guardian relay (3900r, 3642o guardian side part 2b: part `guardianRelay` — the child's held packages for its guardians with their key, the stranger reserve and the stub, what fits, the padding and opening on `formats::guardian` — the child's requests are held from the first screen; +20,919, inside the 32 KiB margin), 01.11.2026; 3_887_301 with a circle group's actor proofs (4010w, 3642s card 6 part 3l: the ops of `group_actor` in part `roles` — the member proof and the founder proof built, checked on the core's own verifier with card 2's certificates and judgement, the packet stamped, the proven pairs and founder actors kept, the founder's readiness — every group packet asks them from the start; +28,459, inside the 32 KiB margin), 01.11.2026; 3_858_842 with card 6's founder seat (4010aa, 3642s card 6 part 3k: whether a founder continues as another identity, whether the seat moves to this device, the house after the move with the hand-over chain, the seats a leaving device holds, whether a removal goes on, whom the new founder signs anew — the device list and the profile page ask them from the start; +14,101, inside the 32 KiB margin), 31.10.2026; 3_844_741 with card 6's member continue, the founder's apply and the member's answer (4010z, 3642s card 6 part 3j: `applyContinuation` — the applied marks, every refusal in its order, the soft-block and server answers asked, the re-key on the house as it stands with the role grant — and `applyContinued` — only this house's founder, only the pending statement, the refusal kept, the own copy re-keyed — the inbox listener asks them from the start; +28,459, inside the 32 KiB margin), 31.10.2026; 3_816_282 with card 6's member continue (4010t, 3642s card 6 part 3i: the ops of `member_continue` in part `roles` — the statement both identities sign with its canonical form, its check on card 2's chain with the stamp's window, the re-key of a house's roster, the member's pending list with its start, resend and dismiss — the house screen and the inbox listener ask them from the start; +34,239, past the 32 KiB margin), 31.10.2026; 3_782_043 with card 11.35's founder binding (4010g, 3642s card 6 part 3h: the ops of `founder_binding` in part `roles` — the anchor in a bound group id, the members digest, the founder proof's canonical string, building it, its check against the anchor on the core's own verifier, the clock-only question, the one verdict for every mirror writer and the mirror role — the receivers and the circle groups ask them from the start; +31,981, inside the 32 KiB margin), 31.10.2026; 3_750_062 with card 6's founding and closing (4009z, 3642s part 2d-4: part `server`, `founding` — the new house with its founder as the only member, FSK 18, the trial, the global channel; the founder's close for everyone: who may, sign, death book, store check, closing row, broadcast, held purge with the directory fallback, local purge; +10,343, inside the 32 KiB margin), 31.10.2026; 3_739_719 with card 6's device proof sync (4010s, 3642s card 6 part 3g: the reconcile of the own device proof — whether this device is the member, whether the old proof holds or the device set changed, the fresh proof or the lineage stored —, the drop of other members' proofs on a retired key and which houses go to a newly learned own device — the start, the device list and the lineage events ask them; +20,930, inside the 32 KiB margin), 31.10.2026; 3_718_789 with card 6's house traffic (4009c, 3642s part 2d-3: part `server`, `traffic` — /space-sync with the dead house's bar, the fan-out to a member's further devices, no send without a seal, the notice and report marks, the soft block's answer; the ask for the founder's state; the open-house gate; the restricted channels' reader lists with their signed hash; the three answers to „Wer sieht den Termin?"; +17,303, inside the 32 KiB margin), 31.10.2026; 3_701_486 with card 6's member devices (4010f, 3642s card 6 part 3f: the ops of `member_devices` in part `roles` — the account-signed device list of a member with its canonical form, its check against the member id with the remembered verdicts, the newest valid proof per member, the write-back after the merge, the set comparison and the own proof's selection and signature — every house sync asks them from the start; +41,031, past the 32 KiB margin), 31.10.2026; 3_660_455 with card 6's member records (4010e, 3642s card 6 part 3e: the ops of `member_records` in part `roles` — what a member says about itself in a house (its AL-ID, a profile's name, „I was here") with the stamp, the receive gates and the roll-back, the AL-ID of a contact from a roster, the founder's clean-up, the pre-key bundles in the roster and on the meta line, the house's AL-H-ID record with its check, display and receive gate — the inbox listener, the roster merge and the meta line ask them from the start; +104,367 on the built 3,556,088, past the 32 KiB margin), 31.10.2026; 3_556_398 with card 6's invite actions (4009v, 3642s: part `server`, `inviteActions` — the code and the on-site token drawn from the charset, whether a house needs the on-site token, the in-person payload, the issue loop with its five codes and its QR switch, the lookup with its shape check, ban notice and the founder's key learned, the own join mark laid and put back around a join request — the invite dialog and the redeem path ask them; +25,261, inside the 32 KiB margin), 31.10.2026; 3_531_137 with card 6's room rights and member door (4010d, 3642s card 6 part 3d: parts `roles` (room rights) and `gate` — the signed room-rights grant with its signer, the stored records and revocations with their cap, set, remove and backfill, the snapshots cut by size, an incoming change with the member gate; the member door with its cached index, the removed members, the channel's house and the outsider judgement — the channel receivers and every room message ask them from the start; +78,354, past the 32 KiB margin), 31.10.2026; 3_452_783 with card 2's guardian outbox (3900q, 3642o guardian side part 2a: part `guardianOutbox` — the held packages per child device and key with their grace, refusal and supersede rules, the pull resend's gap and the timed rounds, the receipt's and the refusal's strings with every check of them on the core's verifier — the inbox listener and the backoff driver hold and pull from the start; +56,016, past the 32 KiB margin), 31.10.2026; 3_396_767 with card 6's invite calls (4009r, 3642s: part `server`, `invites` — what a code seals, the inviter's key learned only for its founder id, the code registered with the loop's one signature, looked up with the session token, withdrawn by its own string, the heartbeat of the own codes — the invite dialog, the redeem path and the inbox listener's heartbeat ask them; +9,804, inside the 32 KiB margin), 31.10.2026; 3_386_963 with card 2's guardian delivery (3900l, 3642o guardian side part 1d: part `guardianDelivery` — the final refusals, the one time of a sending, the server request and the held package each device gets, the re-delivery marks, the waiting devices and the payloads built from the guardian's mirror — the family tab and the backoff driver ask from the first screen; +23,099, inside the 32 KiB margin), 31.10.2026; 3_363_864 with card 6's signed roles (4010c, 3642s card 6 part 3c: part `roles` — the founder's delegation with its point-in-time rights, merge and planner, the role grant with the best grant per member and the roster roles, the founder hand-over with its chain walk, the signed role matrix with its admin switches, founder-only rights and receive gate, and the records this device signs; every house sync resolves founder, grants and matrix through it from the start; +159,830, past the 32 KiB margin), 30.10.2026; 3_204_034 with card 6's join calls (4009b, 3642s: part `server`, `joins`/`pending` — what a request seals for the founder, the request with every refusal by name and the ban notice, the founder's list with the names opened and the keys it teaches, the founder's answer with the names only sealed, the own requests with the answers waiting at the house, the acknowledgement, the own join marks with their reconcile, a child's held answers — with the web's adapters (part 2) the inbox listener's answer path, the join dialog, the founder's request list and the houses screen's reconcile ask them; +34,623, past the 32 KiB margin), 30.10.2026; 3_169_411 with card 6's small rights of members (4010a, 3642s card 6 part 3a: part `rights` — the reader lists a founder publishes, the presence watch list of house members, the sender check of a circle message, the guardians this device knows of a child — and the server part's house ban calls and admission ticket; the circle receivers and the house screen ask them from the start; +42,558, past the 32 KiB margin), 30.10.2026; 3_126_853 with card 2's guardian admission (3900g, 3642o guardian side part 1c: part `guardianAdmission` — the one door of a guardian's setting with its value signature, the frozen head, the replay ledger asked of card 4, the strings a guardian signs and the switch values — the inbox listener checks a guardian's package from its start; +13,268, inside the 32 KiB margin), 30.10.2026; 3_113_585 with card 2's guardian setting taken over on the child device (3900f, 3642o guardian side part 1b: part `guardianApply` — which payload each category understands, what it writes, whether the value changed, the 12 bar, the FSK order's guards with the last delivered level, the quiet windows' bounds, the strict ends, opening the sealed payload on `formats::guardian` — the inbox listener applies a guardian's package from its start; +28,383, inside the 32 KiB margin), 30.10.2026; 3_085_202 with card 6's own server calls (4009a/4104a, 3642s: part `server` — the directory entry and its heartbeat with the listing digest, the purge, the search and its tags, the founder-gone mirror, the house subscription with its anchor reasons, the FSK heartbeat, status and level set, the founder hand-over; every request built and every answer read on the core's transport API, the key, the network and the notices kept by the web; past the 32 KiB margin), 30.10.2026; 2_939_726 with card 2's guardian lock records on a child device (3900a, 3642o guardian side part 1: part `guardianLock` — the guardian's switches as the gates read them, the call switch and limit, the approved contacts, the lock memo with the lock question and setter, the packages kept unread with their deadline — the contact list's filter, the inbox's stranger routing and the call gate ask from the first screen; +33,030, past the 32 KiB margin), 30.10.2026; 2_906_696 with card 2's own-device sync pieces (4091, 3642o: part `sync` query `pieces`, actions `piece`/`dropPieces` per pair room over `transport::sync::mesh` `Pieces` + `split` — the device sync splits and reassembles every large envelope from its start; inside the 32 KiB margin), 30.10.2026; 2_897_629 with card 6's house sync line (4008a, 3642s: part `line` — what may come into a house with the signature checks asked, the founder-only fields of a newer sync, the sealed sync's envelope, the house line's login, the wake preference with whom an event wakes, the roaming pointer and the own preference in the roster — read by the inbox listener's house sync, the house lines and every wake-up from the start; past the 32 KiB margin), 30.10.2026; 2_811_479 with card 6's house sync payload (4090, 3642s: part 2c — the full state a sync carries with the roster rows' pre-key bundles, a child's data only to its audience, the removed members and role delegations only to a member, cut to the guest list for a stranger of a listed house and to nothing for anyone else, one row's bundle field, the reader of an incoming attachment-storage pointer — every house sync and every answer to a sync request builds it from the start; past the 32 KiB margin), 30.10.2026; 2_773_510 with card 6's house sync, first part (4007a, 3642s: who may hold what of a house before a sync leaves — the roster, posts, channels, rooms with the org tree's sight, reports, a child's data — the sender's authority, the merges of posts, reports, channels, activity, rooms with the deletion gate, the roster with tombstones and rewards — read by every house sync from the start; past the 32 KiB margin), 30.10.2026; 2_589_371 with card 11's attachment head and sender binding (4006, 3642x: the reader of every `attachment_start` before a buffer is laid, the binding to the line's peer and the container's members — the line reads heads from the first connection on; inside the 32 KiB margin), 30.10.2026; 2_583_025 with card 11's receipt queues (4001, 3642x: part `receipts` — the marks `_receipt` of the eleven circle queues, one queue's operations over its stored list, the scan of the state row, the start sweep with its member rule and the invitation a member answered — the receipt handler, the start sweep and every flush ask them from the start on; past the 32 KiB margin), 29.10.2026; 2_521_379 with card 2's own-device sync sent forms (3996e, 3642o: part `sync` over `formats::device_sync` — the sync key and the previous one held in the core with the grace asked of part `secret`, the envelope sealed with the web's id and IV, its binding checked on opening, the sealed receipt built and opened for this pair; the device sync seals and opens from its start; inside the 32 KiB margin), 29.10.2026; 2_499_339 with card 2's own-device sync outbox (3996d, 3642o: part `sync` over the sync engine's outbox — transient events, dedupe key, 200 cap, the parse cache of 3660 and the write-behind of 3718; the device sync enqueues every own change from the first screen; inside the 32 KiB margin), 29.10.2026; 2_487_231 with card 2's own-device sync records (3996b, 3642o: part `sync` over the sync engine's memory, tombstones and clock — the known own devices with the registry reconcile, the replay memory and the sealed-receipt peers, the proven decrypt failures with threshold, touch brake, healing and pruning, the deletion notes with their parse cache, parse count and the batch of 4030, the future clamp's paths — the device sync starts at boot and nineteen modules ask the deletion notes from the first screen; past the 32 KiB margin), 29.10.2026; 2_420_029 with card 11's area switches (4005, 3642x: the shared switch record with its stamp rule and the bound sender, the owner gate over the member list with the account proof asked, my hiding and order, the resolver of what a group card shows, the pending outbox per line, a group's clean-up and move — the receivers, every group packet's meta, the teardown, the move and the sync pot ask them from the start; with them the area stamps and the web's answers (`ask`, `stamp`) now in both modules; past the 32 KiB margin), 29.10.2026; 2_374_165 with card 11's house timetable (4003, 3642x: the record aregoland_timetable_entries read past the shelf as the web did, its writers with the patch never moving a lesson to another house, the house sync's full replacement with its bounds and the newly disrupted ones, the readers — read synchronously by the house's full sync and feature check from the start on; inside the 32 KiB margin), 29.10.2026; 2_354_619 with card 6's house store and the stores beside it (3901b, 3642s: the houses with every lift of an older record, the save and the two migrations at load, the seen reports and own order, the appearance, look and look-off, the list records, the house ids, the house emojis, the network helper's record — read from the start by the house sync, the P2P receivers, the Menschen list's house rows; past the 32 KiB margin), 29.10.2026; 2_262_320 with card 2's account secret with its read grace, its rotation, the proof fingerprint and the whoami readers (3996a, 3642o: the stored secret past the shelf, the 14-day grace with its stamp kept honest, the rotation's guard; the pending list, the four _dsrot frames, the signed strings, the sealed inner record and every check of a received frame on the core's ECDSA verifier; the proof record, its replacement rule with the reveal/commit hashes, the own proof adopted, the verdicts; the readers of the server's own-account answer — the device sync and the cloud keys read the secret synchronously when they start, the device list shows the open targets, the suspension check and the pairing payload read the fingerprint, the inbox listener asks whoami; past the 32 KiB margin), 29.10.2026; 2_203_828 with card 2's account key certificate and device binding (3995a, 3642o: the two stored records valid only for the current key and device, the payloads, the chain device id → device key → account key → payload, the certificate alone, the acting device's through a converged predecessor, the carried and the proven anchor — every received device list, house proof and pairing payload checks the chain from the start) and the founder key rules (3995b: the founder's devices, the sender and this-device questions, the acting device, the sibling persona, the retired-key record filter, the hand-over approval's canonical form and check against the shipped keys — the receivers and the house screen ask them from the start; past the 32 KiB margin), 29.10.2026; 2_158_505 with card 2's account key lineage (3906ae, 3642o: the succession graph — the stored conclusions per proven origin with their caps, the session's proven edges, the check of both signatures on the core's ECDSA verifier, which the start module did not carry before, the verdicts and the two synchronous readers the person index asks from the start; past the 32 KiB margin), 27.10.2026; 2_105_749 with card 2's account key (3906e, 3642o: the stored record with only well-formed successions, the retired keys' private halves, the fresh-pairing marker, the same-identity rule, the convergence rule with its 14-day window, the guard after the awaits, the chain kept on the same key and the union, the derived secret — the public key is read synchronously by every pairing payload and device list from the start; inside the 32 KiB margin), 27.10.2026; 2_083_646 with card 2's roster shared with contacts (3906p, 3642o: the signed roster, profile, peer-name and attestation forms, the signature cache, the names given to a contact's devices, the contacts' rosters with gate, last writer wins, attestation upgrade and kept entries — read by every fan-out to a contact's devices from the start; past the 32 KiB margin), 27.10.2026; 2_026_207 with card 2's own device roster (3906c, 3642o: the account's device list read past the shelf, the own entry, a received entry's two lanes and kept certificates, the own profile and its suggested name, rename, a peer's name, forget, prune, the strictly rising share stamp — the permission „is this one of my devices" every gate asks from the start; past the 32 KiB margin), 27.10.2026; 1_991_900 with card 2's child-link code (3906b, 3642o: the payload a guardian shows, its reader with the case rules of 1357j — Rust's full Unicode case mapping, as toUpperCase/toLowerCase — the one-time part's shape and the string the child signs; read synchronously by the scanner), 27.10.2026; 1_979_284 with card 11's family points and the old family group's move (3893b, 3642x: the ledger aregoland_family_rewards with its hardening, union insert, minting and streak; the move's plan and family-mark removal), 26.10/27.10.2026; 1_930_906 with card 2's other readers and writers of the stored identity (3906a, 3642o: the child lock's child flag and the house call's child limit, the raw own device id of the media holders, the media reduce consent, the room tasks, the child device aliases and the roster, the shared profile's name, the own profile's display name on the wire, the server's child state back, the header avatar's name, the demo child's guardians — all read at boot or on the first screen), 26.10.2026; 1_922_920 with card 11's circle groups (3893a, 3642x: the member lists and the meta with the founder latch, the device sync's two ways in, the mirror of a wire list, the readers the receivers, the call gate and the sync pot ask from the start on), 26.10.2026; 1_829_615 with card 2's identity (3824, 3642o: the stored identity record, its builder, the staged link, guardian fields, display name, main-device election, AL-ID mirror, own device name, the EUDI anchor's local half — loadIdentity is read synchronously at boot and by the first screen), 26.10.2026; 1_782_686 with card 4's guardian relations (3882z: anchors, grant ledger, notify tier, children cache and child profiles), 26.10.2026; 1_727_802 with card 4's Menschen lists (3882x: tabs, per-group and per-house list settings, the stranger rule and its gates, the list), 26.10.2026; 1_654_414 with card 4's person index and person purge (3882d: the index over all devices of one person, the purge's targets, child pots and traces), 26.10.2026, inside the margin; 1_628_623 with card 4's 1:1 chat store (3882c: the chat list, histories, marks and muted chats, a received message's time, read marks, the mirror's record side), 26.10.2026, on 1_550_634 after the plain house SDP path left (3887a); 1_552_043 with card 4's contact requests, request switch, resend schedule, sender outbox with the pairing rules and pairing evidence (3882b), 26.10.2026; 1_459_032 with card 4's contact store, block list and the stores beside them (3882a: contacts, nonces, blocked list and labels, categories, notes, recommendations, the ban mirror's queue, the tombstone sweep), 26.10.2026; 1_384_519 with the house call's state machine (3851k), 25.10.2026; 1_355_312 with the 1:1 call's state machine (3851j), 25.10.2026; 1_335_617 with the P2P line's receive rules (3851c), 25.10.2026; 1_325_780 with the P2P line's signaling shapes (3851b) beside card 0's Nest send gate, 25.10.2026; 1_294_255 with card 0's Nest send gate `nestGate` (3835m, CEO 3835g: +20,294, inside the 32 KiB margin), 25.10.2026; 1_273_961 with the P2P line's frames (3767), 25.10.2026; 1_206_613 with card 0's start parts + the Dashboard (3733), 24.10.2026
export const CORE_START_MODULE_MARGIN = 32 * 1024;
export const CORE_START_MODULE_BUDGET = CORE_START_MODULE_MEASURED + CORE_START_MODULE_MARGIN;

/**
 * The cards module (card 0.134.5, CEO 3642bz condition 4) loads after the
 * first paint and grows by design — one card at a time. So it has a number
 * too: each change that moves a card into it raises the measured size here
 * by what it measured, said on card 0.134.5; anything else that makes it grow
 * stops the build.
 */
export const CORE_CARDS_MODULE_MEASURED = 3_628_455; // card 5 Day's home screen widget moved in, card 5 on the core whole (4170, part 10b of 4027, 3642r: part `widget` — the rolling days and their sections, the month grids, the filter, names or the neutral words, asked in the tasks' session): +33,136 bytes over 3,595,319, past the 16 KiB margin, 31.10.2026; 3_595_319 card 5 Day's birthdays and the end of the in-app subscriptions moved in (4169, part 10a of 4027, 3642r: part `birthdays` — the date rules, a reminder rule's day on the zone, the hand-entered store, the contacts' birthdays with card 4's range check, what the Alltag shows; part `subs` — the old stores dropped once, the notice marker): +20,030 bytes over 3,575,289, past the 16 KiB margin, 31.10.2026; 3_575_289 card 5 Day's sync between the own devices and the shared appointments' resync moved in (4100, 3642r: part `sync` — a received calendar record into its store with the deletion note handed in, a received removal, the layers' visibility and colour, an invitation's answer, the stamp; the resync's packet, cut, what an incoming one may create, the order record; the task store put aside, the task merge by parts, the lists): +60,746 bytes, 31.10.2026; 3_514_543 with card 5 Day's viewers of a group task or list (4115t: part `taskinvites` — who gets it only to look at, the packet per recipient marked `viewer` without the list of viewers, a received mark kept, a viewer's own answers silenced; part `tasks` — no own entry for a viewer): +6,907 bytes, 31.10.2026; 3_507_636 with card 5 Day's invited tasks and lists moved in (4099, 3642r: part `taskinvites` — the send queue's keys, rows, ledger records, park plan, receipt and first-invitation rules, the old queue's lift with its counter as a count, the flush's step, after and cap, whether a peer still belongs to a task, the four contact rebuilders, the nine receivers with the line's proof asked; +60,154, past the 16 KiB margin), 31.10.2026; 3_447_482 card 5 Day's viewers of a group entry (4148, 4115r: part `invitations` — the viewers are targets unless invited as well, their wire form says `viewer`, a stored one shows `viewOnly`): +4,894 bytes, 31.10.2026; 3_442_588 with card 5 Day's absence state moved in (4026, 3642r: part `absence` — the store of a Haus's absences, what still goes out, a member's view, the founder's distribution and its answer to `request_sync`, its half of a report and a withdrawal, who a message speaks for, its outbox key): +20,416 bytes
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
