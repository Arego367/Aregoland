// WebKit reload probe (3382aa) — see devices/webkit-reload-probe.sh.
// node webkit-reload-probe.cjs <profile-dir> <url> <result-dir>
const path = require("node:path");
const { webkit } = require(require.resolve("playwright", { paths: [process.cwd()] }));

const [profile, url, out, mode = ""] = process.argv.slice(2);
// 3382bc: `block-sw` = the same run with service workers blocked for the
// context — tells whether the stuck request waits on the worker.
const blockSw = mode === "block-sw";
// 3382bh: `close-ws` = close every WebSocket of the page right before the
// reload — tells whether the old document's open sockets starve the new
// document's first uncached request (HTTP/1.1, a few connections per host).
const closeWs = mode === "close-ws";
// 3382bk: `blank-first` = leave to about:blank and load the app again instead
// of reloading; `static` = after the app ran once, open a static page of the
// same origin (no app code) and reload THAT — whether the hang is the reload
// of the app document or anything in this profile.
const blankFirst = mode === "blank-first";
const staticPage = mode === "static";
// 3382bo: `close-idb` = like `static`, but the page's IndexedDB connections are
// closed (and the inventory taken) before it navigates — whether tearing down
// live connections/transactions wedges the tab.
const closeIdb = mode === "close-idb";
// 3382br: `release-line` = like static, but the Web Lock „aregoland-signaling-line"
// is given back first; `close-line-ws` = like static, but only the page's
// signaling WebSockets are closed first — which of the two wedges the tab.
const releaseLine = mode === "release-line";
const closeLineWs = mode === "close-line-ws";
const t0 = Date.now();
const log = (s) => console.log(`${((Date.now() - t0) / 1000).toFixed(1).padStart(6)}s ${s}`);

// Runs in every document before the page's own code.
const INIT = `(() => {
  const doc = Math.random().toString(36).slice(2, 6);
  const say = (s) => { try { console.log("[probe " + doc + " " + Math.round(performance.now()) + "ms] " + s); } catch { /* already closed */ } };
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
      try { conns.add(req.result); } catch { /* already closed */ }
      try { req.result.addEventListener("versionchange", (e) => say("idb versionchange " + name + " -> " + e.newVersion)); } catch { /* already closed */ }
    });
    return req;
  };
  // 3382bo: the live connections and running transactions of this document.
  const conns = new Set();
  const txs = new Set();
  window.__probeIdb = { conns, txs };
  const close = IDBDatabase.prototype.close;
  IDBDatabase.prototype.close = function () { say("idb close " + this.name); conns.delete(this); return close.call(this); };
  const transaction = IDBDatabase.prototype.transaction;
  IDBDatabase.prototype.transaction = function (stores, mode, opts) {
    const tx = opts === undefined ? transaction.call(this, stores, mode) : transaction.call(this, stores, mode, opts);
    const info = { db: this.name, mode: mode || "readonly", at: Math.round(performance.now()) };
    txs.add(info);
    const done = () => txs.delete(info);
    tx.addEventListener("complete", done); tx.addEventListener("abort", done); tx.addEventListener("error", done);
    return tx;
  };
  window.__probeInventory = async () => {
    const out = {};
    out.connections = [...conns].map((d) => d.name);
    out.transactions = [...txs].map((t) => t.db + ":" + t.mode + "@" + t.at);
    try { const q = await navigator.locks.query(); out.locksHeld = (q.held || []).map((l) => l.name + ":" + l.mode); out.locksPending = (q.pending || []).map((l) => l.name + ":" + l.mode); } catch (e) { out.locks = "query failed " + e; }
    out.visibility = document.visibilityState; out.focus = document.hasFocus();
    return out;
  };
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
      return request(name, opts, (lock) => {
        say("lock " + (lock ? "GRANTED " : "not available ") + name);
        const held = fn(lock);
        if (!lock) return held;
        // 3382br: a way to give this held lock back from outside (mode release-line).
        let release;
        const released = new Promise((done) => { release = done; });
        const map = window.__probeLockRelease || (window.__probeLockRelease = {});
        (map[name] || (map[name] = [])).push(() => { say("lock released by probe " + name); release(); });
        return Promise.race([held, released]);
      });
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
  // 3382bh: every WebSocket this document opens, so the probe can count and close them.
  const sockets = [];
  window.__probeSockets = sockets;
  const WS = window.WebSocket;
  window.WebSocket = function (url, protocols) {
    const ws = protocols === undefined ? new WS(url) : new WS(url, protocols);
    sockets.push(ws);
    const t0 = Math.round(performance.now());
    say("ws open " + String(url).split("?")[0]);
    ws.addEventListener("close", (e) => say("ws closed " + String(url).split("?")[0] + " code=" + e.code + " after " + (Math.round(performance.now()) - t0) + "ms"));
    return ws;
  };
  window.WebSocket.prototype = WS.prototype;
  for (const k of ["CONNECTING", "OPEN", "CLOSING", "CLOSED"]) window.WebSocket[k] = WS[k];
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
  log(`mode ${mode || "normal"}`);
  await ctx.addInitScript(INIT);
  const page = ctx.pages()[0] || (await ctx.newPage());
  page.on("console", (m) => log(`[${m.type()}] ${m.text().slice(0, 400)}`));
  page.on("framenavigated", (f) => { if (f === page.mainFrame()) log(`navigated ${f.url()}`); });
  page.on("pageerror", (e) => log(`pageerror ${e.message}`));
  page.on("crash", () => log("CRASH"));
  page.on("requestfailed", (r) => log(`requestfailed ${r.url()} ${r.failure()?.errorText}`));
  const kinds = new Set(["document", "script", "stylesheet"]);
  // 3382bh: every request of the page that has not finished — what holds a
  // connection when the reload starts.
  const inFlight = new Map();
  page.on("request", (r) => inFlight.set(r, { t: Date.now(), type: r.resourceType(), url: r.url() }));
  page.on("requestfinished", (r) => inFlight.delete(r));
  page.on("requestfailed", (r) => inFlight.delete(r));
  const sockets = new Map();
  page.on("websocket", (ws) => {
    sockets.set(ws, Date.now());
    log(`websocket open ${ws.url().replace(/\?.*$/, "")}`);
    ws.on("close", () => { log(`websocket closed ${ws.url().replace(/\?.*$/, "")} after ${Math.round((Date.now() - sockets.get(ws)) / 1000)}s`); sockets.delete(ws); });
  });
  const openNow = (label) => {
    const reqs = [...inFlight.values()].map((v) => `${v.type} ${v.url.replace(/\?.*$/, "")} (${Math.round((Date.now() - v.t) / 1000)}s)`);
    log(`OPEN ${label}: ${sockets.size} websocket(s), ${reqs.length} request(s) in flight${reqs.length ? ": " + reqs.join(" | ") : ""}`);
    for (const u of [...sockets.keys()].map((w) => w.url().replace(/\?.*$/, ""))) log(`OPEN ${label}: websocket ${u}`);
  };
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

  openNow("before reload");
  const inv = await Promise.race([page.evaluate(() => window.__probeInventory && window.__probeInventory()), new Promise((r) => setTimeout(() => r("inventory timed out"), 10000))]).catch((e) => `inventory failed: ${e.message}`);
  log(`INVENTORY before reload: ${JSON.stringify(inv)}`);
  if (closeIdb) {
    const n = await page.evaluate(() => { const c = [...(window.__probeIdb?.conns ?? [])]; c.forEach((d) => { try { d.close(); } catch { /* already closed */ } }); return c.map((d) => d.name); }).catch((e) => `failed ${e.message}`);
    log(`close-idb: closed ${JSON.stringify(n)}`);
    await page.waitForTimeout(2000);
  }
  if (closeWs) {
    const n = await page.evaluate(() => { const s = window.__probeSockets || []; s.forEach((w) => { try { w.close(); } catch { /* already closed */ } }); return s.length; }).catch((e) => `failed ${e.message}`);
    log(`close-ws: closed ${n} socket(s) from the page`);
    await page.waitForTimeout(3000);
    openNow("after close-ws");
  }
  if (releaseLine) {
    const n = await page.evaluate(() => { const f = (window.__probeLockRelease || {})["aregoland-signaling-line"] || []; f.forEach((g) => g()); return f.length; }).catch((e) => `failed ${e.message}`);
    log(`release-line: released ${n} hold(s) of aregoland-signaling-line`);
    await page.waitForTimeout(2000);
    const inv2 = await page.evaluate(() => window.__probeInventory && window.__probeInventory()).catch((e) => `failed ${e.message}`);
    log(`INVENTORY after release-line: ${JSON.stringify(inv2)}`);
  }
  if (closeLineWs) {
    const n = await page.evaluate(() => { const s = (window.__probeSockets || []).filter((w) => String(w.url).includes("/ws-signal") && w.readyState < 2); s.forEach((w) => { try { w.close(1000); } catch { /* already closed */ } }); return s.length; }).catch((e) => `failed ${e.message}`);
    log(`close-line-ws: closed ${n} signaling socket(s)`);
    await page.waitForTimeout(2000);
    openNow("after close-line-ws");
  }
  if (staticPage || closeIdb || releaseLine || closeLineWs) {
    const staticUrl = new URL("/datenschutz.html", url).href;
    log(`static: goto ${staticUrl}`);
    await page.goto(staticUrl, { waitUntil: "commit", timeout: 60000 }).catch((e) => log(`static goto: ${e.message}`));
    await page.waitForTimeout(5000);
    await state("static page");
  }
  log("RELOAD");
  if (blankFirst) {
    await page.goto("about:blank", { timeout: 30000 }).catch((e) => log(`blank: ${e.message}`));
    await page.waitForTimeout(3000);
    log("blank-first: about:blank reached, loading the app again");
    await page.goto(url, { waitUntil: "commit", timeout: 60000 }).catch((e) => log(`goto again: ${e.message}`));
  } else {
    await page.reload({ waitUntil: "commit", timeout: 60000 }).catch((e) => log(`reload: ${e.message}`));
  }
  await page.waitForTimeout(5000);
  openNow("5 s after reload");
  await page.waitForTimeout(55000);
  openNow("60 s after reload");
  await state("after reload");
  await page.screenshot({ path: path.join(out, "2-after-reload.png"), timeout: 10000 }).catch((e) => log(`shot 2: ${e.message}`));
  await ctx.close().catch(() => {});
  log("done");
  process.exit(0);
})().catch((e) => { log(`probe failed: ${e.stack || e}`); process.exit(1); });
