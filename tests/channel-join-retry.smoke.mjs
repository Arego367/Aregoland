// 5923 — the first post in a fresh chat came late: the line never sat in the room.
//
// A member became a reader of a fresh chat after it was made (its role was
// changed). The server's reader list of the chat follows only once the
// founder's device has published it again; the member's device opened the
// chat first and its join got `channel_access_denied`. The channel line did
// not read that frame: open, never in the room, nothing asked again — the
// founder's post stood missing until the member left the chat and came back
// (tester 4011au, card 6 P36: > 100 s).
//
//   1. The refusal of THIS line's room is recognised; another room's or another
//      frame is not.
//   2. A refusal books a re-join: first after JOIN_RETRY_FIRST_MS, the gap
//      doubling to JOIN_RETRY_MAX_MS, never beyond.
//   3. `joined` ends the asking and a later refusal starts at the first gap;
//      `stop` (the line closes) ends it without a further join.
//   4. The channel line in SpacesScreen reads the frame, asks again, and stops
//      on `joined` and on close (the wiring that was missing).
//   5. 5923h (the fault came back): the history ask (digest) goes out when the
//      server CONFIRMS a join — on every `joined`, a re-join included — and no
//      longer on a timer after the join frame. The server drops a room frame
//      from a line not in the room, so the old 300 ms digest of a refused join
//      was lost, and after the re-join nothing asked for the post written
//      meanwhile (tester 5921i, 6:P36: the first post stood missing > 82 s,
//      the second came live).
//
// Runs as:  npx tsx tests/channel-join-retry.smoke.mjs

import { readFileSync } from "node:fs";

const {
  ChannelJoinRetry, isChannelAccessDenied, JOIN_RETRY_FIRST_MS, JOIN_RETRY_MAX_MS,
} = await import("../src/app/lib/channel-join-retry.ts");

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };

// 1.
ok(isChannelAccessDenied({ type: "channel_access_denied", space_id: "S", channel_id: "ch-1" }, "S", "ch-1"), "1: the refusal of this room is recognised");
ok(isChannelAccessDenied({ type: "channel_access_denied" }, "S", "ch-1"), "1: a refusal that names no room counts for the line it came on");
ok(!isChannelAccessDenied({ type: "channel_access_denied", space_id: "S", channel_id: "ch-2" }, "S", "ch-1"), "1: another channel's refusal is not ours");
ok(!isChannelAccessDenied({ type: "channel_access_denied", space_id: "T", channel_id: "ch-1" }, "S", "ch-1"), "1: another house's refusal is not ours");
ok(!isChannelAccessDenied({ type: "joined", room: "space-chat:S:ch-1" }, "S", "ch-1"), "1: `joined` is no refusal");
ok(!isChannelAccessDenied(null, "S", "ch-1") && !isChannelAccessDenied("channel_access_denied", "S", "ch-1"), "1: no object, no refusal");

// A hand-driven clock: one booked timer at a time.
let booked = null;
const timers = {
  set: (fn, ms) => { booked = { fn, ms }; return booked; },
  clear: (t) => { if (booked === t) booked = null; },
};
const fire = () => { const b = booked; booked = null; b.fn(); };

// 2.
let joins = 0;
const r = new ChannelJoinRetry(() => { joins++; }, timers);
const gaps = [];
for (let i = 0; i < 8; i++) { gaps.push(r.refused()); fire(); }
ok(gaps[0] === JOIN_RETRY_FIRST_MS, `2: first re-join after ${JOIN_RETRY_FIRST_MS} ms`);
ok(gaps[1] === JOIN_RETRY_FIRST_MS * 2 && gaps[2] === JOIN_RETRY_FIRST_MS * 4, "2: the gap doubles");
ok(gaps.every((g) => g <= JOIN_RETRY_MAX_MS) && gaps[7] === JOIN_RETRY_MAX_MS, `2: capped at ${JOIN_RETRY_MAX_MS} ms`);
ok(joins === 8 && r.attempts === 8, "2: every refusal is followed by exactly one join");
ok(JOIN_RETRY_MAX_MS <= 30_000, "2: a reader waits at most 30 s after the server's list caught up (P36 allows 60 s)");

// 3.
r.refused();
ok(r.waiting, "3: a refusal books an ask");
r.joined();
ok(!r.waiting && booked === null, "3: `joined` cancels the booked ask");
ok(r.refused() === JOIN_RETRY_FIRST_MS, "3: after `joined` a refusal starts at the first gap again");
r.stop();
ok(!r.waiting && booked === null && joins === 8, "3: `stop` cancels without a further join");

// 4.
const screen = readFileSync(new URL("../src/app/components/SpacesScreen.tsx", import.meta.url), "utf8");
const line = screen.slice(screen.indexOf("const connectToChannel = useCallback"), screen.indexOf("const connectToChannel = useCallback") + 60_000);
ok(/new ChannelJoinRetry\(\(\) => \{\s*if \(ws\.readyState === WebSocket\.OPEN\) ws\.send\(JSON\.stringify\(\{ type: "join", roomId \}\)\)/.test(line), "4: the channel line re-sends its own room's join");
ok(/isChannelAccessDenied\(data, channel\.spaceId, channel\.id\)\)\s*\{\s*const wait = joinRetry\.refused\(\)/.test(line), "4: the channel line reads `channel_access_denied` and asks again");
ok(/channelJoinedRef\.current = ws;\s*joinRetry\.joined\(\);/.test(line), "4: `joined` ends the asking");
ok(/ws\.onclose = \(\) => \{[\s\S]{0,400}joinRetry\.stop\(\);/.test(line), "4: the line's close ends the asking");

// 5.
ok(/channelJoinedRef\.current = ws;\s*joinRetry\.joined\(\);[\s\S]{0,600}?sendDigest\(\);\s*return;/.test(line), "5: a confirmed join asks for the history");
ok(!/setTimeout\(sendDigest/.test(line), "5: no digest on a timer before the join is confirmed");
const auth = line.slice(line.indexOf("attachSpaceSocketAuth(ws, identity"), line.indexOf("ws.onmessage = (ev)"));
ok(auth.length > 0 && !/sendDigest\(/.test(auth), "5: the login callback sends no digest of its own");

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nchannel-join-retry: all checks passed");
