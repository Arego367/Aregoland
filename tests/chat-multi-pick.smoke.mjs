// 3522 (card 4, P99) — several pictures in one pick: what shows is what goes.
//
// Each picked file becomes its own message, in the order picked, with rising
// send times. When the person leaves the chat while later ones are still being
// prepared, those are not made at all: nothing shows in the chat that did not
// go, and nothing goes that does not show. On the test Galaxy (24.10, 3522cc)
// two of five pictures (j, k) reached B and stood nowhere in A's chat: the
// "still in this chat?" check stood only at the top of each round, and a
// picture whose metadata and storage were under way when the chat was left
// went out anyway. Read from the source — the handler lives in ChatScreen.
//
// Counter-check (tests/mutants/tests/chat-multi-pick.smoke.mjs.patch): the
// check after the preparation removed → "left while prepared" goes red.
//
// Runs as:  npx tsx tests/chat-multi-pick.smoke.mjs

import { readFileSync } from "node:fs";

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? "✓ " : "✗ ") + label);
  if (!cond) failed++;
};

const src = readFileSync(new URL("../src/app/components/ChatScreen.tsx", import.meta.url), "utf8");
const start = src.indexOf("const handleFileSelect = async");
const body = src.slice(start, src.indexOf("// ── Sprachnachricht aufnehmen", start));

ok("the handler is found", start > 0 && body.length > 200);
ok("every picked file in order, each its own message", /const picked = Array\.from\(e\.target\.files \?\? \[\]\);/.test(body) && /for \(const one of picked\)/.test(body));
ok("rising send times, one per message", /const sentAt = Math\.max\(Date\.now\(\), lastAt \+ 1\);/.test(body) && /const msgId = sentAt\.toString\(\);/.test(body));
ok("a chat left before a file is prepared: the rest is not made", /if \(shownRoomRef\.current !== pickedIn\) break;/.test(body));
const prepared = body.indexOf("await externalizeMedia(newMsg, 'direct');");
const recheck = body.indexOf("if (shownRoomRef.current !== pickedIn) {", prepared);
const append = body.indexOf("appendOwnMessage(storedMsg);", prepared);
ok("left while it was prepared: not made either — checked after the preparation, before it shows",
  prepared > 0 && recheck > prepared && append > recheck);
ok("…and its stored file is dropped, not left lying", /if \(storedMsg\.mediaId\) void deleteChatMedia\(\[storedMsg\.mediaId\]\)/.test(body.slice(recheck, append)));
const send = body.indexOf("sendP2PFile(file, file.name", append);
ok("the send starts only after the message shows", append > 0 && send > append);

if (failed) { console.log(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall checks green");
