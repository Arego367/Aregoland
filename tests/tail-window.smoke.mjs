// The arithmetic of the chat window (use-tail-window.ts, card 0 App Module 0.1.118, 4433e).
// Lauf:  npx tsx tests/tail-window.smoke.mjs
import { tailStart, countToReveal, TAIL_WINDOW_STEP } from "../src/app/hooks/use-tail-window.ts";
let failed = 0;
const ok = (c, l, d = "") => { if (!c) { failed++; console.error(`✗ ${l} ${d}`); } else console.log(`✓ ${l}`); };
ok(TAIL_WINDOW_STEP === 100, "the step is 100");
ok(tailStart(300, 100) === 200, "300 messages, 100 drawn → from 200");
ok(tailStart(60, 100) === 0, "a short chat is drawn whole");
ok(tailStart(300, 400) === 0, "more drawn than there are → from 0");
ok(countToReveal(300, 150) === 200, "reaching message 150 draws it with half a step of air above", String(countToReveal(300, 150)));
ok(countToReveal(300, 3) === 300, "near the start: everything, never more", String(countToReveal(300, 3)));
ok(countToReveal(300, 0) === 300, "the very first message: all, never more", String(countToReveal(300, 0)));
ok(countToReveal(300, -1) === 0, "an unknown message draws nothing more");
if (failed) process.exit(1);
console.log("tail-window: all green");
