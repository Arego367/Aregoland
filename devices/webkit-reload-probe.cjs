// WebKit reload probe (3382aa) — see devices/webkit-reload-probe.sh.
// node webkit-reload-probe.cjs <profile-dir> <url> <result-dir>
const path = require("node:path");
const { webkit } = require(require.resolve("playwright", { paths: [process.cwd()] }));

const [profile, url, out, mode = ""] = process.argv.slice(2);
// 3382bc: `block-sw` = the same run with service workers blocked for the
// context — tells whether the stuck request waits on the worker.
const blockSw = mode === "block-sw";
const t0 = Date.now();
const log = (s) => console.log(`${((Date.now() - t0) / 1000).toFixed(1).padStart(6)}s ${s}`);

// Runs in every document before the page's own code.
const INIT = `(() => {
  const doc = Math.random().toString(36).slice(2, 6);
  const say = (s) => { try { console.log("[probe " + doc + " " + Math.round(performance.now()) + "ms] " + s); } catch {} };
  say("document start " + location.href);
  const open = IDBFactory.prototype.open;
  IDBFactory.prototype.open = function (name, version) {
    const req = version === undefined ? open.call(this, name) : open.call(this, name, version);
    say("idb open " + name + " v" + version);
    req.addEventListener("blocked", (e) => say("idb BLOCKED " + name + " old=" + e.oldVersion + " new=" + e.newVersion));
    req.addEventListener("upgradeneeded", (e) => say("idb upgrade " + name + " " + e.oldVersion + "->" + e.newVersion));
    req.addEventListener("error", () => say("idb error " + name + " " + (req.error && req.error.name)));
    req.addEventListener("success", () => {
      say("idb success " + name);
      try { req.result.addEventListener("versionchange", (e) => say("idb versionchange " + name + " -> " + e.newVersion)); } catch {}
    });
    return req;
  };
  const close = IDBDatabase.prototype.close;
  IDBDatabase.prototype.close = function () { say("idb close " + this.name); return close.call(this); };
  const del = IDBFactory.prototype.deleteDatabase;
  IDBFactory.prototype.deleteDatabase = function (name) {
    const req = del.call(this, name);
    say("idb delete " + name);
    req.addEventListener("blocked", () => say("idb delete BLOCKED " + name));
    req.addEventListener("success", () => say("idb deleted " + name));
    return req;
  };
  if (navigator.locks) {
    const request = navigator.locks.request.bind(navigator.locks);
    navigator.locks.request = function (name, a, b) {
      const opts = typeof a === "function" ? {} : a;
      const fn = typeof a === "function" ? a : b;
      say("lock request " + name + " " + JSON.stringify({ mode: opts.mode, ifAvailable: opts.ifAvailable, steal: opts.steal, signal: !!opts.signal }));
      return request(name, opts, (lock) => { say("lock " + (lock ? "GRANTED " : "not available ") + name); return fn(lock); });
    };
  }
  // 3382an: localStorage — every call that takes long, the writes while the
  // page goes, and the store's size. The new document's first getItem (in
  // boot-theme.js) is a synchronous load of the whole storage area.
  try {
    const proto = Storage.prototype;
    let leaving = false;
    let writesLeaving = 0, bytesLeaving = 0, calls = 0;
    addEventListener("beforeunload", () => { leaving = true; say("storage: leaving starts"); }, true);
    addEventListener("pagehide", () => say("storage: writes while leaving so far " + writesLeaving + " (" + bytesLeaving + " chars)"), true);
    for (const name of ["getItem", "setItem", "removeItem", "key"]) {
      const orig = proto[name];
      proto[name] = function (...args) {
        const t = performance.now();
        if (calls++ === 0) say("storage: first call " + name + "(" + String(args[0]).slice(0, 60) + ") starts");
        const r = orig.apply(this, args);
        const dt = performance.now() - t;
        if (calls === 1 || dt > 50) say("storage: " + name + "(" + String(args[0]).slice(0, 60) + ") took " + Math.round(dt) + " ms");
        if (leaving && name !== "getItem" && name !== "key") { writesLeaving++; bytesLeaving += String(args[1] ?? "").length; }
        return r;
      };
    }
    setTimeout(() => {
      try {
        let n = 0, chars = 0;
        for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); n++; chars += (k?.length ?? 0) + (localStorage.getItem(k)?.length ?? 0); }
        say("storage: " + n + " keys, " + chars + " chars");
      } catch (e) { say("storage size failed " + e); }
    }, 15000);
  } catch (e) { say("storage wrap failed " + e); }
  for (const ev of ["pagehide", "pageshow", "beforeunload", "unload", "visibilitychange", "freeze", "resume"]) {
    addEventListener(ev, () => say("event " + ev + " " + document.visibilityState), true);
  }
  document.addEventListener("DOMContentLoaded", () => say("DOMContentLoaded"));
  addEventListener("load", () => say("load"));
  setInterval(() => say("alive " + document.readyState), 10000);
  // 3382bc: the service worker this document runs under, and every registration.
  const swReport = () => {
    try {
      const c = navigator.serviceWorker && navigator.serviceWorker.controller;
      say("sw: controller " + (c ? c.scriptURL + " (" + c.state + ")" : "none"));
      navigator.serviceWorker && navigator.serviceWorker.getRegistrations().then((rs) => {
        say("sw: " + rs.length + " registration(s) " + rs.map((r) => r.scope + " active=" + (r.active ? r.active.state : "-") + " waiting=" + (r.waiting ? "yes" : "no") + " installing=" + (r.installing ? "yes" : "no")).join(" | "));
      }, (e) => say("sw: getRegistrations failed " + e));
    } catch (e) { say("sw: report failed " + e); }
  };
  swReport();
  setTimeout(swReport, 12000);
})();`;

(async () => {
  const ctx = await webkit.launchPersistentContext(profile, { headless: true, ...(blockSw ? { serviceWorkers: "block" } : {}) });
  log(`mode ${blockSw ? "block-sw (service workers blocked)" : "normal"}`);
  await ctx.addInitScript(INIT);
  const page = ctx.pages()[0] || (await ctx.newPage());
  page.on("console", (m) => log(`[${m.type()}] ${m.text().slice(0, 400)}`));
  page.on("framenavigated", (f) => { if (f === page.mainFrame()) log(`navigated ${f.url()}`); });
  page.on("pageerror", (e) => log(`pageerror ${e.message}`));
  page.on("crash", () => log("CRASH"));
  page.on("requestfailed", (r) => log(`requestfailed ${r.url()} ${r.failure()?.errorText}`));
  const kinds = new Set(["document", "script", "stylesheet"]);
  page.on("requestfinished", (r) => { if (kinds.has(r.resourceType())) log(`finished ${r.resourceType()} ${r.url()}`); });
  // 3382bc: who answered — the network or a service worker.
  page.on("response", (r) => { if (kinds.has(r.request().resourceType())) log(`answered-by ${r.fromServiceWorker() ? "service-worker" : "network"} ${r.url()}`); });
  page.on("request", (r) => { if (kinds.has(r.resourceType())) log(`request ${r.resourceType()} ${r.url()}`); });
  page.on("response", (r) => { if (kinds.has(r.request().resourceType())) log(`response ${r.status()} ${r.url()}`); });

  const state = async (label) => {
    const r = await Promise.race([
      page.evaluate(() => ({ ready: document.readyState, text: (document.body?.innerText ?? "").slice(0, 300) })),
      new Promise((res) => setTimeout(() => res("evaluate timed out after 10 s"), 10000)),
    ]).catch((e) => `evaluate failed: ${e.message}`);
    log(`STATE ${label}: ${JSON.stringify(r)}`);
  };

  log(`goto ${url}`);
  await page.goto(url, { waitUntil: "commit", timeout: 60000 }).catch((e) => log(`goto: ${e.message}`));
  await page.waitForTimeout(25000);
  await state("first load");
  await page.screenshot({ path: path.join(out, "1-first-load.png"), timeout: 10000 }).catch((e) => log(`shot 1: ${e.message}`));

  log("RELOAD");
  await page.reload({ waitUntil: "commit", timeout: 60000 }).catch((e) => log(`reload: ${e.message}`));
  await page.waitForTimeout(60000);
  await state("after reload");
  await page.screenshot({ path: path.join(out, "2-after-reload.png"), timeout: 10000 }).catch((e) => log(`shot 2: ${e.message}`));
  await ctx.close().catch(() => {});
  log("done");
  process.exit(0);
})().catch((e) => { log(`probe failed: ${e.stack || e}`); process.exit(1); });
