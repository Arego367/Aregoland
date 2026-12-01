// Boot watchdog of the test world (5681, card 0.130 / 0.88 „The start does not wait for good").
//
// 5678: a Firefox test page stood 80 min on the boot splash after a build
// reload, no notice — the start hung before main.tsx armed its deadline, and
// nothing on a test page recovers by itself. Held here:
//   1. public/boot-watchdog.js reloads a dev page whose splash still stands,
//      once per 10 min (sessionStorage brake), never on live, never while the
//      stand-back notice waits for a person, never after the app rendered.
//   2. main.tsx arms the start deadline around claimAppInstance and the claim
//      clears it as soon as the lock answers.
// Mutants: the host gate dropped → red at „live"; the brake dropped → red at „brake".
import { readFileSync } from "node:fs";
import vm from "node:vm";

const SRC = readFileSync(new URL("../public/boot-watchdog.js", import.meta.url), "utf8");
let failed = 0;
const check = (name, ok) => { console.log(`${ok ? "ok  " : "FAIL"} ${name}`); if (!ok) failed++; };

function run({ host = "dev.aregoland.eu", splash = true, hidden = false, standBack = false, online = true, session = new Map(), now = 1_000_000_000 } = {}) {
  let reloads = 0;
  let timer = null;
  const ctx = {
    location: { hostname: host, reload: () => { reloads++; } },
    navigator: { onLine: online },
    Date: { now: () => now },
    Number, isFinite,
    setTimeout: (fn, ms) => { timer = { fn, ms }; },
    sessionStorage: { getItem: (k) => session.get(k) ?? null, setItem: (k, v) => session.set(k, String(v)) },
    document: {
      getElementById: (id) => (id === "boot-splash" && splash ? { classList: { contains: (c) => c === "boot-hide" && hidden } } : null),
      documentElement: { hasAttribute: (a) => a === "data-boot-stand-back" && standBack },
    },
  };
  vm.runInNewContext(SRC, ctx);
  if (timer) timer.fn();
  return { reloads, armed: timer !== null, ms: timer?.ms, session };
}

const first = run();
check("a dev page still on the splash reloads", first.reloads === 1 && first.ms === 180_000);
check("the reload leaves the fired stamp", /^\d+ fired$/.test(first.session.get("aregoland_boot_watchdog") ?? ""));
check("brake: a second hang within 10 min does not reload", run({ session: first.session, now: 1_000_000_000 + 9 * 60_000 }).reloads === 0);
check("brake: after 10 min it reloads again", run({ session: first.session, now: 1_000_000_000 + 11 * 60_000 }).reloads === 1);
check("live: never armed on aregoland.eu", !run({ host: "aregoland.eu" }).armed && run({ host: "aregoland.eu" }).reloads === 0);
check("rendered: splash gone, no reload", run({ splash: false }).reloads === 0);
check("rendered: splash fading, no reload", run({ hidden: true }).reloads === 0);
check("stand-back: waits for the person, no reload", run({ standBack: true }).reloads === 0);
check("offline: no reload", run({ online: false }).reloads === 0);

const main = readFileSync(new URL("../src/main.tsx", import.meta.url), "utf8");
check("main.tsx arms the deadline before the claim and hands the claim its clear",
  /const claimDeadline = setTimeout\(sayBootStuck, BOOT_DEADLINE_MS\);\s*await claimAppInstance\(\(\) => clearTimeout\(claimDeadline\)\);/.test(main));
const inst = readFileSync(new URL("../src/app/lib/app-instance.ts", import.meta.url), "utf8");
check("the lock callback calls answered() before either branch",
  /\{ ifAvailable: true \}, \(lock\) => \{[^}]*?answered\(\);\s*if \(lock\)/s.test(inst));
const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
check("index.html loads the watchdog as a classic script", /<script src="\/boot-watchdog\.js"><\/script>/.test(html));

if (failed) { console.error(`${failed} failed`); process.exit(1); }
console.log("boot-watchdog: all green");
