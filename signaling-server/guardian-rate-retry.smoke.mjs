// 2958lx — a guardian's refused approval says when the next one goes through.
//
// Tester (2958lv): A1 got 429 on „Annehmen" and kept getting it for ~5 minutes
// while the card said „versuche es gleich noch einmal". The limit is per
// guardian DEVICE over a sliding hour (5 per category, 20 in all), so the
// answer needs the moment the oldest slot leaves the window.
//
// The limiter lives inline in server.js; this run evaluates exactly those two
// function texts (no copy to drift) with a controlled clock.
//
// Checked:
//   1. five contact approvals pass, the sixth is refused with rate_limit_category
//      and retryAfterSec = time until the first of the five is an hour old.
//   2. twenty actions of other kinds fill the total; the next is refused with
//      rate_limit_total, retryAfterSec measured from the oldest relevant slot.
//   3. denyGuardianRateLimit answers 429 with Retry-After and retry_after.
//   4. once that moment passed, the next approval goes through.
//
// Counter-check: drop `retryAfterSec` from the category refusal → 1 red.
//
// Run:  node signaling-server/guardian-rate-retry.smoke.mjs

import { readFileSync } from "node:fs";

const src = readFileSync(new URL("./server.js", import.meta.url), "utf8");
function fnText(name) {
  const start = src.indexOf(`function ${name}(`);
  if (start < 0) throw new Error(`${name} not found in server.js`);
  let i = src.indexOf("{", start), depth = 0;
  for (; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}" && --depth === 0) break;
  }
  return src.slice(start, i + 1);
}

let now = 1_000_000_000_000;
const RealDate = Date;
const FakeDate = { now: () => now };
// eslint-disable-next-line no-new-func
const make = new Function("Date", "guardianRateLimit",
  `${fnText("denyGuardianRateLimit")}\n${fnText("checkGuardianRateLimit")}\nreturn { check: checkGuardianRateLimit, deny: denyGuardianRateLimit };`);
const { check, deny } = make(FakeDate, new Map());

let failed = 0;
const ok = (c, m) => { if (c) console.log("✓", m); else { failed++; console.error("✗", m); } };

// 1. category
const first = now;
for (let i = 0; i < 5; i++) { ok(check("A1", "contact_approval").allowed, `approval ${i + 1} passes`); now += 10_000; }
const r1 = check("A1", "contact_approval");
ok(!r1.allowed && r1.reason === "rate_limit_category", "the sixth is refused per category");
ok(r1.retryAfterSec === Math.ceil((first + 3_600_000 - now) / 1000), `retry after = until the first is an hour old (${r1.retryAfterSec} s)`);

// 2. total, other kinds
const { check: check2 } = make(FakeDate, new Map());
const t0 = now;
for (let i = 0; i < 20; i++) { check2("A2", `cat${i % 5}_${Math.floor(i / 5)}`); now += 1_000; }
const r2 = check2("A2", "contact_approval");
ok(!r2.allowed && r2.reason === "rate_limit_total", "the 21st action of any kind is refused in all");
ok(r2.retryAfterSec === Math.ceil((t0 + 3_600_000 - now) / 1000), `retry after measured from the oldest slot (${r2.retryAfterSec} s)`);

// 3. the answer
const res = { head: null, body: null, writeHead(s, h) { this.head = [s, h]; }, end(b) { this.body = JSON.parse(b); } };
deny(res, r1);
ok(res.head[0] === 429 && res.head[1]["Retry-After"] === String(r1.retryAfterSec), "429 with Retry-After");
ok(res.body.error === "rate_limit_category" && res.body.retry_after === r1.retryAfterSec, "body names error and retry_after");

// 4. after the moment
now += r1.retryAfterSec * 1000;
ok(check("A1", "contact_approval").allowed, "once the moment passed, the next approval goes through");

void RealDate;
console.log(failed ? `\n✗ ${failed} failed` : "\nALL PASS");
process.exit(failed ? 1 : 0);
