// 3934 — a 1:1 call that never rang says why in the call trail.
//
// The iPhone's calls.accept went red 26.10. with „kein Anruf-Push an den
// Server gegangen (20 s gewartet)" and nothing else: between opening the chat
// and the ring push the call start has several ways out (line locked, calls
// off — gone with 4703f, absence dialog, reception down, all targets refusing, already dialling,
// no identity, nothing to wake) and the pending call in App can go stale —
// each was silent. Now each writes „Anruf nicht gestartet: <why>" into the call
// diagnostics, and the rung step's red carries that trail.
//
// HOLDS (source reading — the call start lives in a component):
//   T1  every `return` of `initiateCall` before the ring is preceded by `held(`
//   T2  the ring itself names a missing identity, wake rule or target
//   T3  App's pending chat call logs when the chat never took it
//   T4  the rung step's red carries callDiagnosticsTrail(since)
//   T5  a call waits while its chat's piece is still coming (4135)
//
// Runs as:  node tests/call-held-trail.smoke.mjs

import { readFileSync } from "node:fs";

let failed = 0;
let passed = 0;
const ok = (cond, label) => {
  if (cond) { passed++; console.log(`  ok  ${label}`); }
  else { failed++; console.error(`  XX  ${label}`); }
};

const chat = readFileSync(new URL("../src/app/components/ChatScreen.tsx", import.meta.url), "utf8");
const start = chat.indexOf("const initiateCall = useCallback(");
const ringAt = chat.indexOf("const how = deliveryWakeFor(\"call\");", start);
ok(start > 0 && ringAt > start, "T1 initiateCall and its ring found");
const before = chat.slice(start, ringAt).split("\n");
let returns = 0;
for (let i = 0; i < before.length; i++) {
  if (!/^\s*return;/.test(before[i])) continue;
  // The group call hands over to App, which rings itself.
  if (before.slice(Math.max(0, i - 2), i).some((l) => l.includes("onStartGroupCall("))) continue;
  returns++;
  const near = before.slice(Math.max(0, i - 4), i).join("\n");
  ok(near.includes("held("), `T1 way out at initiateCall line ${i + 1} writes held()`);
}
// 4703f removed the „calls off" way out with the call switch — five remain.
ok(returns >= 5, `T1 the ways out were found (${returns})`);

const ring = chat.slice(ringAt, chat.indexOf("for (const tgt of targets)", ringAt));
ok(/held\(!how \?/.test(ring), "T2 no wake rule or no target is named");
ok(/if \(!identity\) held\(/.test(chat.slice(start, ringAt)), "T2 a missing identity is named");

const app = readFileSync(new URL("../src/app/App.tsx", import.meta.url), "utf8");
const req = app.slice(app.indexOf("const requestChatCall = "), app.indexOf("useEffect(() => {", app.indexOf("const requestChatCall = ")));
ok(/logCallDiag\("Anruf nicht gestartet", `Chat meldete sich nicht bereit/.test(req), "T3 a stale pending chat call is logged");
// 3986: the line says where the app stood — screen, the chat's answer, the page's age.
ok(/\$\{onChat\}, \$\{mounted\}, \$\{heard\}, \$\{why\}, Seite \$\{pageAge\} s alt/.test(req), "T3 the line names screen, listening chat, chat answer, piece and page age");
// 4135: the iPhone's chat stood on screen 15 s without listening, 5 s after a reload — its piece.
ok(/chunkPhase\("chatConversation"\)\.phase === "loading" && Date\.now\(\) - asked < CHAT_CALL_PIECE_WAIT_MS/.test(req), "T5 the call waits while the chat's piece is coming");
ok(/pending\.until = Date\.now\(\) \+ 15_000;/.test(req), "T5 the waiting call stays takeable for the ready signal");
// 4082: a chat that still listens gets the call at once — it never says „ready" again.
ok(/if \(alreadyOpen \|\| listeningChatRef\.current === chatId\)/.test(req), "T3 a listening chat takes the call without a ready signal");
const onReady = app.slice(app.indexOf("const onReady = (e: Event) =>"), app.indexOf('window.addEventListener("aregoland-chat-call-ready"'));
ok(/lastChatReadyRef\.current = /.test(onReady), "T3 every chat signal is kept for the line");
ok(/if \(Date\.now\(\) > pending\.until\) return;/.test(onReady), "T3 a late signal leaves the pending call to the timer's line");
ok(/listeningChatRef\.current = /.test(onReady), "T3 the ready signal marks the listening chat");
ok(/'aregoland-chat-call-gone'/.test(chat), "T3 the chat says when it stops listening");

const cat = readFileSync(new URL("../src/app/lib/testmode/catalog.ts", import.meta.url), "utf8");
const rung = cat.slice(cat.indexOf("await ctx.step('rung'"), cat.indexOf("CALL_PUSH_NO_ANSWER)", cat.indexOf("await ctx.step('rung'")));
ok(rung.includes("callDiagnosticsTrail(since)"), "T4 the rung red carries the call trail");
ok(/piece\.phase === 'loading' \? Infinity/.test(rung), "T5 the rung wait counts from when the chat's piece stood");

console.log(`\n${passed} ok, ${failed} failed`);
process.exit(failed ? 1 : 0);
