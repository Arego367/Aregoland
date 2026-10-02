// Real devices, one account: what comes back after pairing, and what never does.
//
// Two devices, and a third that only shows up after pairing. Each device is a worker thread — its own storage, its own module instances
// (engine, transport, group store). They talk through the REAL transport path:
// `onPeerReachable` builds the request, the engine answers, the answer goes back
// through `injectEvent`. Only the wire itself (WebRTC + encryption) is replaced.
// The last section drives the engine's own `sync_change` branch (cut out of
// `sync-engine.ts`, real `filterDropsEntry`): a single change is never dropped
// by the restore period, and its change time reaches the store (2373).
//
// Run:  npx tsx tests/restore-watermark-two-devices.smoke.mjs
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";

if (!isMainThread) {
  // ── Device side ───────────────────────────────────────────────────────────
  const { name, seed, registerGroups, rejectKey, oldSender, clockOffsetMs } = workerData;
  // A device's own clock, shiftable: what this device writes „100 days ago"
  // carries that moment in the distributor's history, as it would have back then.
  let clockOffset = clockOffsetMs ?? 0;
  const realNow = Date.now.bind(Date);
  Date.now = () => realNow() + clockOffset;
  const reachable = new Set();
  const store = new Map(seed);
  // 1730t: The device sync asks whether this device may take in a group it does
  // not know (`mayJoinGroup`); a device without any level stands before the
  // wall and may not. This run is about the watermark, not about admission —
  // every device here is an adult account.
  if (!store.has("aregoland_fsk")) store.set("aregoland_fsk", JSON.stringify({ level: 18, verified: true, verifiedAt: "2026-01-01T00:00:00.000Z", method: "eudi" }));
  let rejecting = !!rejectKey;
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => {
      if (rejecting && k === rejectKey) {
        const e = new Error("QuotaExceededError"); e.name = "QuotaExceededError"; throw e;
      }
      store.set(k, String(v));
    },
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
    key: (i) => Array.from(store.keys())[i] ?? null,
    get length() { return store.size; },
  };
  // The idle signal (2591): work in flight on this device is microtasks and
  // zero-delay timers — the engine yields with setTimeout(0), and nothing here
  // waits on I/O (the envelope is the event itself, storage is a Map). So the
  // device counts its pending zero-delay timers; after one full loop turn with
  // none pending, every promise chain has run to its end and the device is idle.
  let pendingSoon = 0;
  const realSetTimeout = globalThis.setTimeout;
  const realClearTimeout = globalThis.clearTimeout;
  const soon = new Set();
  globalThis.setTimeout = (fn, ms, ...args) => {
    if (ms > 0) return realSetTimeout(fn, ms, ...args);
    pendingSoon++;
    const t = realSetTimeout(() => { if (soon.delete(t)) pendingSoon--; fn(...args); }, ms);
    soon.add(t);
    return t;
  };
  globalThis.clearTimeout = (t) => { if (soon.delete(t)) pendingSoon--; realClearTimeout(t); };
  const idle = async () => {
    do await new Promise((r) => setImmediate(r)); while (pendingSoon > 0);
  };
  globalThis.window = globalThis;
  globalThis.addEventListener = () => {};
  globalThis.removeEventListener = () => {};
  globalThis.dispatchEvent = () => true;
  globalThis.Event = class { constructor(t) { this.type = t; } };
  globalThis.CustomEvent = class { constructor(t, o) { this.type = t; this.detail = o?.detail; } };
  globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
  globalThis.document = { addEventListener() {}, removeEventListener() {}, visibilityState: "visible", createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };

  // A worker does not inherit tsx's loader — register it once, for the whole
  // module graph (one instance of each module per device, as on a phone).
  (await import("tsx/esm/api")).register();
  const load = (path) => import(path);
  const ds = await load("../src/app/lib/device-sync.ts");
  const engine = await load("../src/app/lib/sync-engine.ts");
  const rc = await load("../src/app/lib/restore-choice.ts");
  const groups = await load("../src/app/lib/menschen-group-members.ts");
  if (registerGroups) groups.initGroupSync();
  // A plain pot in the „tasks“ row, to watch a choice hold next to the circle.
  const tasks = [];
  engine.registerSyncPot({
    pot: engine.definePot("task"),
    idOf: (t) => t.id,
    updatedAtOf: (t) => t.updatedAt,
    applyUpsert: (t) => { if (tasks.some((x) => x.id === t.id)) return false; tasks.push(t); return true; },
    applyRemove: () => false,
    readState: () => tasks,
  });
  // A pot like `contact`: its own stamp is `addedAt`, which never moves when the
  // entry changes — and may be empty.
  const contacts = [];
  engine.registerSyncPot({
    pot: engine.definePot("contact"),
    idOf: (c) => c.id,
    updatedAtOf: (c) => c.addedAt ?? "",
    applyUpsert: (c) => {
      const i = contacts.findIndex((x) => x.id === c.id);
      if (i >= 0) { if (contacts[i].name === c.name) return false; contacts[i] = c; } else contacts.push(c);
      return true;
    },
    applyRemove: () => false,
    readState: () => contacts,
  });
  engine.initSyncEngine();

  const sync = ds.getDeviceSync();
  sync.stopped = false;
  sync.encodeEnvelope = async (event) => event;
  sync.mesh = {
    sendTo: (to, event) => {
      // A sibling on the version before 1708z sends no change time.
      if (oldSender && event && typeof event === "object") {
        event = { ...event };
        delete event.changedAt;
        delete event.at;
      }
      parentPort.postMessage({ kind: "wire", from: name, to, event });
    },
    reachablePeerIds: () => [...reachable],
    setPeers: async () => {},
    nudgeAll: () => {},
  };

  const report = () => ({
    groupHere: !!groups.loadGroupMeta("g-fussball"),
    tabletGroupHere: !!groups.loadGroupMeta("g-tablet"),
    peerSeq: JSON.parse(store.get("aregoland_sync_peer_seq") ?? "null"),
    phase: rc.getRestorePhase(),
    tasks: tasks.map((t) => t.id),
    contacts: contacts.map((c) => `${c.id}=${c.name}`),
  });

  parentPort.on("message", async (msg) => {
    try {
      if (msg.cmd === "deliver") {
        // …and does not know the field names of the choice: it filters nothing.
        if (oldSender && msg.event?.type === "sync_state_request") delete msg.event.restore;
        sync.injectEvent(msg.event, msg.from);
      }
      else if (msg.cmd === "meet") { reachable.add(msg.peer); sync.snapshotReqAt.clear(); sync.onPeerReachable(msg.peer); }
      else if (msg.cmd === "pair") { ds.markDeviceNeedsInitialSnapshot(); sync.needsInitialSnapshot = true; }
      else if (msg.cmd === "createGroup") {
        groups.saveGroupMeta({ id: msg.groupId ?? "g-fussball", name: "Fußball", createdAt: new Date(Date.now() - 86_400_000).toISOString() });
        groups.saveGroupMembers(msg.groupId ?? "g-fussball", [{ deviceId: "HANDY", displayName: "Ich", role: "owner" }]);
        // The circle is old: its live change was delivered and acknowledged long
        // ago. Only the state exchange can bring it to a device paired today.
        if (!msg.keepOutbox) store.delete("aregoland_device_sync_outbox");
      } else if (msg.cmd === "createTask") {
        const t = { id: msg.id2 ?? msg.taskId, updatedAt: new Date().toISOString() };
        tasks.push(t);
        engine.syncUpsert(engine.definePot("task"), t);
        if (!msg.keepOutbox) store.delete("aregoland_device_sync_outbox");
      } else if (msg.cmd === "contact") {
        const c = { id: msg.contactId, name: msg.name, addedAt: msg.addedAt };
        const i = contacts.findIndex((x) => x.id === c.id);
        if (i >= 0) contacts[i] = c; else contacts.push(c);
        engine.syncUpsert(engine.definePot("contact"), c);
        if (!msg.keepOutbox) store.delete("aregoland_device_sync_outbox");
      } else if (msg.cmd === "clock") { clockOffset = msg.offsetMs;
      } else if (msg.cmd === "rows") {
        const rows = rc.summarizeOffers(rc.listRestoreOffers(), "?").filter((r) => r.items > 0);
        parentPort.postMessage({ kind: "reply", id: msg.id, value: rows.map((r) => `${r.id}:${r.items}`) });
        return;
      } else if (msg.cmd === "choose") { rc.saveRestoreChoice(msg.groups, msg.days ?? null); sync.resumeAfterRestoreChoice(); }
      // 2757: the way back (0.1.72) — the same question, entered from the place.
      else if (msg.cmd === "wayBack") { rc.widenRestoreChoice(msg.groups, msg.days ?? null); engine.fetchAgainAfterRestoreChoice(); }
      else if (msg.cmd === "leave") { reachable.delete(msg.peer); }
      else if (msg.cmd === "heldBack") { parentPort.postMessage({ kind: "reply", id: msg.id, value: rc.heldBackRows() }); return; }
      else if (msg.cmd === "freeSpace") { rejecting = false; }
      else if (msg.cmd === "idle") { await idle(); }
      else if (msg.cmd === "dump") { parentPort.postMessage({ kind: "reply", id: msg.id, value: [...store] }); return; }
      else if (msg.cmd === "report") { parentPort.postMessage({ kind: "reply", id: msg.id, value: report() }); return; }
      parentPort.postMessage({ kind: "reply", id: msg.id, value: null });
    } catch (e) {
      parentPort.postMessage({ kind: "reply", id: msg.id, value: { error: String(e?.stack ?? e) } });
    }
  });
  parentPort.postMessage({ kind: "ready" });
} else {
  // ── The room both devices sit in ──────────────────────────────────────────
  let failed = 0;
  const ok = (label, cond) => { console.log((cond ? "✓ " : "✗ ") + label); if (!cond) failed++; };
  const devices = new Map();
  let inFlight = 0;
  let wires = 0;
  let seq = 0;
  const waiting = new Map();

  function spawn(name, _peer, opts = {}) {
    const w = new Worker(new URL(import.meta.url), {
      workerData: { name, seed: opts.seed ?? [], registerGroups: opts.registerGroups ?? true, rejectKey: opts.rejectKey ?? null, oldSender: !!opts.oldSender, clockOffsetMs: opts.clockOffsetMs ?? 0 },
    });
    return new Promise((resolve) => {
      w.on("message", (msg) => {
        if (msg.kind === "ready") { devices.set(name, w); resolve(w); }
        else if (msg.kind === "wire") {
          wires++;
          if (process.env.WIRE_LOG) console.log("  wire", msg.from, "→", msg.to, msg.event?.type, msg.event?.full ?? "", Object.keys(msg.event?.pots ?? {}).join(","));
          const target = devices.get(msg.to);
          if (target) { inFlight++; call(msg.to, { cmd: "deliver", from: msg.from, event: msg.event }).then(() => inFlight--); }
        } else if (msg.kind === "reply") { waiting.get(msg.id)?.(msg.value); waiting.delete(msg.id); }
      });
      w.on("error", (e) => { console.error(name, e); process.exit(2); });
    });
  }
  function call(name, msg) {
    const id = ++seq;
    return new Promise((resolve) => { waiting.set(id, resolve); devices.get(name).postMessage({ ...msg, id }); });
  }
  // A quiescence round (2591), not a quiet window on the clock: every device
  // reports idle, and in the whole round nothing crossed the wire and nothing is
  // still being delivered. A frame a device sends reaches this thread before its
  // idle reply (one port, in order), so a round that saw no frame saw them all.
  // Two devices that never stop talking are a finding, not a wait: after the
  // limit this throws.
  const SETTLE_LIMIT_MS = 10_000;
  async function settle() {
    const until = Date.now() + SETTLE_LIMIT_MS;
    for (;;) {
      const seen = wires;
      await Promise.all([...devices.keys()].map((n) => call(n, { cmd: "idle" })));
      if (seen === wires && inFlight === 0) return;
      if (Date.now() > until) throw new Error(`settle: the devices did not go quiet within ${SETTLE_LIMIT_MS} ms (${wires - seen} frames in the last round, ${inFlight} in delivery)`);
    }
  }
  async function meet(a = "PC", b = "HANDY") { await call(a, { cmd: "meet", peer: b }); await call(b, { cmd: "meet", peer: a }); await settle(); }
  async function stop(name) { await settle(); inFlight = 0; await devices.get(name).terminate(); devices.delete(name); }

  const ALL_ROWS = ["people", "chats", "calendar", "tasks", "diary", "money", "cloud", "world", "circles", "other"];
  const without = (...rows) => ALL_ROWS.filter((r) => !rows.includes(r));

  async function scenario(title, { keep, pcOpts = {}, handyOpts = {}, between }) {
    console.log(`\n── ${title}`);
    await spawn("HANDY", "PC", handyOpts);
    await spawn("PC", "HANDY", pcOpts);
    await call("HANDY", { cmd: "createGroup" });
    await call("HANDY", { cmd: "createTask", taskId: "t-old" });
    await call("PC", { cmd: "pair" });
    await meet();
    const rows = await call("PC", { cmd: "rows" });
    console.log("  rows with content:", rows.join(" "));
    await call("PC", { cmd: "choose", groups: keep });
    await settle();
    const first = await call("PC", { cmd: "report" });
    console.log("  after the choice:", JSON.stringify(first));
    if (between) await between();
    await meet();
    const later = await call("PC", { cmd: "report" });
    console.log("  next meeting:    ", JSON.stringify(later));
    await stop("HANDY"); if (devices.has("PC")) await stop("PC");
    return { rows, first, later };
  }

  // Counter-check: nothing unticked, everything arrives.
  const kept = await scenario("user keeps every row", { keep: ALL_ROWS });
  ok("counter-check: with every row kept the circle arrives", kept.first.groupHere && kept.first.tasks.includes("t-old"));
  ok("… and the watermark moves", !!kept.first.peerSeq?.HANDY);

  // The circle has its own row now — the catch-all no longer holds it.
  ok("the circle is offered under its own row, not under „other“", kept.rows.includes("circles:1") && !kept.rows.some((r) => r.startsWith("other")));
  const catchAll = await scenario("user unticks the catch-all", { keep: without("other") });
  ok("unticking the catch-all no longer takes the circle", catchAll.first.groupHere);

  // The choice still holds: whoever unticks circles does not get them — ever.
  const noCircles = await scenario("user unticks „Kreise“", { keep: without("circles") });
  ok("unticked circle does not arrive", !noCircles.first.groupHere);
  ok("… a decided skip lets the watermark move (the choice is the reason)", !!noCircles.first.peerSeq?.HANDY);
  ok("… and it does not come on the next meeting either", !noCircles.later.groupHere);

  // Version skew: the PC does not know the circle pot yet.
  for (const oldSender of [false, true]) {
  let skewMid = null;
  const skew = await scenario(`PC does not know the circle pot yet, user unticks tasks, then PC updates${oldSender ? " — phone on the version before 1708" : ""}`, {
    keep: without("tasks"),
    pcOpts: { registerGroups: false },
    handyOpts: { oldSender },
    between: async () => {
      // While the PC waits, the phone creates something NEW in the unticked row.
      await call("HANDY", { cmd: "createTask", taskId: "t-new" });
      await meet();
      skewMid = await call("PC", { cmd: "report" });
      console.log("  still old version:", JSON.stringify(skewMid));
      const seed = await call("PC", { cmd: "dump" });
      await stop("PC");
      await spawn("PC", "HANDY", { seed, registerGroups: true });
    },
  });
  const tag = oldSender ? " (old sender)" : "";
  ok("unknown pot: the watermark does not move over it" + tag, skew.first.peerSeq?.HANDY == null);
  ok("… the restore stays open instead of ending unfiltered" + tag, skew.first.phase === "chosen");
  ok("… something NEW in the unticked row arrives while waiting" + tag, skewMid.tasks.includes("t-new"));
  ok("after the update the circle arrives" + tag, skew.later.groupHere);
  ok("… and now the watermark moves and the restore is done" + tag, !!skew.later.peerSeq?.HANDY && skew.later.phase === "done");
  ok("… and what was new while waiting is still there" + tag, skew.later.tasks.includes("t-new"));
  if (!oldSender) {
    ok("… the choice holds on the retry: the old unticked task stays away", !skewMid.tasks.includes("t-old"));
    ok("… the choice still holds after the update", !skew.later.tasks.includes("t-old"));
  } else {
    // Named residual: without a change time nothing is thrown away — an old
    // sender brings the unticked task. Nothing is lost, the choice is not kept.
    ok("an old sender sends no change time, so nothing is held back — not even the unticked task", skew.later.tasks.includes("t-old"));
  }
  }

  // ── A sibling that shows up only after pairing ───────────────────────────
  // The choice speaks about a point in time, not about the devices that were
  // reachable while pairing. The tablet sleeps through the pairing; when it wakes
  // up, this device has never met it and gets its FULL state.
  {
    console.log("\n── the tablet was off while pairing; it shows up afterwards");
    await spawn("HANDY", "PC");
    await spawn("TABLET", "PC");
    await spawn("PC", "HANDY");
    await call("HANDY", { cmd: "createGroup" });
    await call("HANDY", { cmd: "createTask", taskId: "t-old" });
    // The tablet never got its changes acknowledged: they still wait in its
    // outbox and go out as single changes the moment it meets anyone.
    await call("TABLET", { cmd: "createGroup", groupId: "g-tablet", keepOutbox: true });
    await call("TABLET", { cmd: "createTask", taskId: "t-old-tablet", keepOutbox: true });
    await call("PC", { cmd: "pair" });
    await meet("PC", "HANDY");
    await call("PC", { cmd: "choose", groups: without("circles", "tasks") });
    await settle();
    const afterPairing = await call("PC", { cmd: "report" });
    console.log("  after pairing with the phone:", JSON.stringify(afterPairing));
    // After the choice, the tablet gets something NEW in an unticked row.
    await new Promise((r) => setTimeout(r, 5));
    await call("TABLET", { cmd: "createTask", taskId: "t-new-tablet", keepOutbox: true });
    await meet("PC", "TABLET");
    const afterTablet = await call("PC", { cmd: "report" });
    console.log("  after the tablet shows up:   ", JSON.stringify(afterTablet));
    ok("counter-check: the restore is done before the tablet shows up", afterPairing.phase === "done" && !afterPairing.groupHere);
    ok("the tablet exchange really happened: its watermark moved", !!afterTablet.peerSeq?.TABLET);
    ok("a sibling met only after pairing does not bring an unticked circle from before the choice", !afterTablet.tabletGroupHere);
    ok("… nor an unticked task from before the choice", !afterTablet.tasks.includes("t-old-tablet"));
    ok("… but something NEW in the unticked row still arrives", afterTablet.tasks.includes("t-new-tablet"));

    // The way back that exists today: pair this device again. The question comes
    // again, and a new choice replaces the old one.
    await call("PC", { cmd: "pair" });
    await meet("PC", "HANDY");
    await meet("PC", "TABLET");
    await call("PC", { cmd: "choose", groups: ALL_ROWS });
    await settle();
    const repaired = await call("PC", { cmd: "report" });
    console.log("  after pairing again, all kept:", JSON.stringify(repaired));
    ok("pairing again with every row kept brings back what was unticked before", repaired.groupHere && repaired.tasks.includes("t-old"));
    ok("… from every sibling reachable at that moment", repaired.tabletGroupHere && repaired.tasks.includes("t-old-tablet"));
    await stop("HANDY"); await stop("TABLET"); await stop("PC");
  }

  // ── The way back (2757, 0.1.72) ──────────────────────────────────────────
  // No second device to scan, no pairing again: from the place where the choice
  // stands, the same question once more. The tablet is away at that moment and
  // shows up later — what it holds comes then, because every watermark is gone.
  {
    console.log("\n── the way back: fetch the circles after all, the tablet comes later");
    await spawn("HANDY", "PC");
    await spawn("TABLET", "PC");
    await spawn("PC", "HANDY");
    await call("HANDY", { cmd: "createGroup" });
    await call("HANDY", { cmd: "createTask", taskId: "t-old" });
    await call("TABLET", { cmd: "createGroup", groupId: "g-tablet" });
    await call("PC", { cmd: "pair" });
    await meet("PC", "HANDY");
    await meet("PC", "TABLET");
    await call("PC", { cmd: "choose", groups: without("circles", "tasks") });
    await settle();
    const before = await call("PC", { cmd: "report" });
    const placeBefore = await call("PC", { cmd: "heldBack" });
    console.log("  after the choice:", JSON.stringify(before), JSON.stringify(placeBefore));
    ok("counter-check: circles and tasks stayed out, both watermarks moved",
      !before.groupHere && !before.tabletGroupHere && !before.tasks.includes("t-old") && !!before.peerSeq?.HANDY && !!before.peerSeq?.TABLET);
    ok("the place names exactly the two rows held back",
      JSON.stringify(placeBefore) === JSON.stringify([{ id: "tasks", state: "whole" }, { id: "circles", state: "whole" }]));

    await call("PC", { cmd: "leave", peer: "TABLET" });
    await call("PC", { cmd: "wayBack", groups: ["circles"] });
    const fetching = await call("PC", { cmd: "heldBack" });
    ok("right after Holen the circles row is on its way",
      fetching.some((r) => r.id === "circles" && r.state === "fetching"));
    await settle();
    const afterPhone = await call("PC", { cmd: "report" });
    const placeAfter = await call("PC", { cmd: "heldBack" });
    console.log("  after Holen, phone reachable:", JSON.stringify(afterPhone), JSON.stringify(placeAfter));
    ok("the way back brings the circle from the reachable phone — no pairing, no scan", afterPhone.groupHere);
    ok("… the row left out stays out", !afterPhone.tasks.includes("t-old"));
    ok("… and the place clears itself: one row left", JSON.stringify(placeAfter) === JSON.stringify([{ id: "tasks", state: "whole" }]));

    await meet("PC", "TABLET");
    const afterTablet = await call("PC", { cmd: "report" });
    console.log("  after the tablet comes back: ", JSON.stringify(afterTablet));
    ok("the tablet, away at the moment of Holen, brings its circle when it shows up", afterTablet.tabletGroupHere);
    await stop("HANDY"); await stop("TABLET"); await stop("PC");
  }

  // ── What has to get through ──────────────────────────────────────────────
  // The choice asks „is this new?". The answer must not come from a field the
  // pot fills: `contact` stamps `addedAt`, which never moves on a change and may
  // be empty. Found by the tester (1708v, 1708w) against the first two versions.
  const DAY = 24 * 60 * 60 * 1000;
  {
    console.log("\n── period „30 Tage“, everything kept; an old contact is renamed afterwards");
    await spawn("HANDY", "PC", { clockOffsetMs: -100 * DAY });
    await spawn("PC", "HANDY");
    const addedAt = new Date(Date.now() - 100 * DAY).toISOString();
    await call("HANDY", { cmd: "contact", contactId: "oma", name: "Oma", addedAt });
    await call("HANDY", { cmd: "clock", offsetMs: 0 });
    await call("PC", { cmd: "pair" });
    await meet();
    await call("PC", { cmd: "choose", groups: ALL_ROWS, days: 30 });
    await settle();
    const paired = await call("PC", { cmd: "report" });
    console.log("  after pairing:", JSON.stringify(paired));
    // Renamed while the PC is away: only the next state answer brings it.
    await call("HANDY", { cmd: "contact", contactId: "oma", name: "Oma Hilde", addedAt });
    await meet();
    const viaState = await call("PC", { cmd: "report" });
    console.log("  renamed, next meeting:", JSON.stringify(viaState));
    // Renamed while the PC is there: the single change brings it.
    await call("HANDY", { cmd: "contact", contactId: "oma", name: "Oma Hilde B.", addedAt, keepOutbox: true });
    await meet();
    const viaChange = await call("PC", { cmd: "report" });
    console.log("  renamed again, live:  ", JSON.stringify(viaChange));
    ok("counter-check: the period keeps an untouched old contact out of the full state", paired.phase === "done" && !paired.contacts.some((c) => c.startsWith("oma=")));
    ok("a change to an old contact arrives through the next state answer", viaState.contacts.includes("oma=Oma Hilde"));
    ok("… and as a single change", viaChange.contacts.includes("oma=Oma Hilde B."));
    await stop("HANDY"); await stop("PC");
  }
  {
    console.log("\n── „Menschen“ unticked; new contacts afterwards, one without any stamp");
    await spawn("HANDY", "PC", { clockOffsetMs: -1 * DAY });
    await spawn("PC", "HANDY");
    await call("HANDY", { cmd: "contact", contactId: "alt", name: "Alt", addedAt: new Date(Date.now() - DAY).toISOString() });
    await call("HANDY", { cmd: "clock", offsetMs: 0 });
    await call("PC", { cmd: "pair" });
    await meet();
    await call("PC", { cmd: "choose", groups: without("people") });
    await settle();
    await new Promise((r) => setTimeout(r, 5));
    await call("HANDY", { cmd: "contact", contactId: "mit", name: "Mit Stempel", addedAt: new Date().toISOString() });
    await call("HANDY", { cmd: "contact", contactId: "ohne", name: "Ohne Stempel", addedAt: "" });
    await meet();
    await call("HANDY", { cmd: "contact", contactId: "ohne-live", name: "Ohne Stempel live", keepOutbox: true });
    await meet();
    const r = await call("PC", { cmd: "report" });
    console.log("  after:", JSON.stringify(r));
    ok("counter-check: the old, unticked contact stays out", !r.contacts.some((c) => c.startsWith("alt=")));
    ok("counter-check: a new contact with a stamp arrives", r.contacts.includes("mit=Mit Stempel"));
    ok("a new contact WITHOUT a stamp arrives through the state answer", r.contacts.includes("ohne=Ohne Stempel"));
    ok("… and as a single change", r.contacts.includes("ohne-live=Ohne Stempel live"));
    await stop("HANDY"); await stop("PC");
  }
  {
    console.log("\n── an old contact the tablet only receives after the choice, passed on to the PC");
    await spawn("HANDY", "PC", { clockOffsetMs: -100 * DAY });
    await spawn("TABLET", "PC");
    await spawn("PC", "HANDY");
    // A stamp that says „new": whatever the pot claims, the distributor knows better.
    await call("HANDY", { cmd: "contact", contactId: "relay", name: "Relay", addedAt: new Date(Date.now() + 1000).toISOString() });
    await call("HANDY", { cmd: "clock", offsetMs: 0 });
    await call("PC", { cmd: "pair" });
    await meet("PC", "HANDY");
    await call("PC", { cmd: "choose", groups: without("people") });
    await settle();
    await meet("TABLET", "HANDY");
    const tablet = await call("TABLET", { cmd: "report" });
    await new Promise((r) => setTimeout(r, 5));
    await call("TABLET", { cmd: "contact", contactId: "tab-new", name: "Tablet neu", addedAt: "" });
    await meet("PC", "TABLET");
    const r = await call("PC", { cmd: "report" });
    console.log("  tablet:", JSON.stringify(tablet.contacts), " PC:", JSON.stringify(r));
    ok("counter-check: the tablet took the old contact after the choice", tablet.contacts.includes("relay=Relay"));
    ok("an old, unticked entry stays old when passed on — even with a pot stamp that looks new", !r.contacts.some((c) => c.startsWith("relay=")));
    ok("… while something really new from the tablet arrives", r.contacts.includes("tab-new=Tablet neu"));
    await stop("HANDY"); await stop("TABLET"); await stop("PC");
  }

  // Full storage: the circle could not be stored, the app is closed.
  const full = await scenario("PC storage refuses the circle; app closed, space freed, reopened", {
    keep: ALL_ROWS,
    pcOpts: { rejectKey: "aregoland_group_meta" },
    between: async () => {
      const seed = await call("PC", { cmd: "dump" });
      await stop("PC");
      await spawn("PC", "HANDY", { seed });
    },
  });
  ok("refused by storage: the watermark does not move over it", full.first.peerSeq?.HANDY == null);
  ok("after reopening with space the circle arrives", full.later.groupHere);

  // ── A single change, driven: the period never applies, the change time travels ──
  // The scenarios above only hold the unticked-row filter on a single change.
  // Two more claims live in the engine's `sync_change` branch and were green
  // under a break (2373): the restore PERIOD must never drop a single change
  // (it limits what is fetched, not what gets through — `kind "change"`), and
  // the sender's change time `at` must reach `applyIncomingUpsert`, so the entry
  // is passed on with its real age. Here the real `sync.onEvent` callback of
  // `sync-engine.ts` is cut out and run with the real `filterDropsEntry` (the
  // one the file imports); the filter it sees and `applyIncomingUpsert` are
  // handed in, the latter as a recording spy.
  {
    console.log("\n── single change: the engine's sync_change branch, driven");
    const mem = new Map();
    globalThis.localStorage ??= { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k), clear: () => mem.clear(), key: (i) => [...mem.keys()][i] ?? null, get length() { return mem.size; } };
    globalThis.window ??= globalThis;
    globalThis.addEventListener ??= () => {};
    globalThis.removeEventListener ??= () => {};
    globalThis.dispatchEvent ??= () => true;
    const { cut, drive, spy, settle: drain, importsFor } = await import("./harness/source-reader.mjs");
    const ENGINE = "src/app/lib/sync-engine.ts";
    const handler = cut(ENGINE, { callArg: "sync.onEvent" });
    ok("drive: the engine's sync.onEvent callback is cut out", !!handler.node);
    const { filterDropsEntry } = await importsFor(ENGINE, ["filterDropsEntry"]);
    const NOW = Date.now();
    const single = async (filter, at) => {
      const log = [];
      const run = drive(handler.text, {
        activeRestoreFilter: () => filter,
        filterDropsEntry,
        applyIncomingUpsert: spy("applyIncomingUpsert", async () => false, log),
        pots: new Map(),
        logDiag: () => {},
      }, { log, name: ENGINE });
      run.value({ type: "sync_change", op: "upsert", pot: "task", item: { id: "t-single" }, origin: "HANDY", ...(at === undefined ? {} : { at }) }, "HANDY");
      await drain();
      return log.filter((e) => e.call && e.name === "applyIncomingUpsert").map((e) => e.args);
    };
    const old = NOW - 100 * DAY;
    const unticked = await single({ unticked: ["tasks"], untickedBeforeMs: NOW }, old);
    ok("counter-check: an old single change in an unticked row is dropped (the drive reaches the filter)", unticked.length === 0);
    const fresh = await single({ unticked: ["tasks"], untickedBeforeMs: NOW }, NOW + 1000);
    ok("counter-check: a new single change in an unticked row is applied", fresh.length === 1);
    ok("… with the sender's change time handed on to the store (it is passed on with its real age)", fresh[0]?.[5] === NOW + 1000 && fresh[0]?.[4] === true);
    const period = await single({ minChangedAtMs: NOW - 30 * DAY }, old);
    ok("the restore period never drops a single change — a 100-day-old change still arrives under „30 Tage“", period.length === 1);
    ok("… and it keeps its own change time, not the time it arrived", period[0]?.[5] === old);
    const noTime = await single({ unticked: ["tasks"], untickedBeforeMs: NOW, minChangedAtMs: NOW }, undefined);
    ok("a single change without a change time (old sender) is not thrown away", noTime.length === 1 && noTime[0]?.[5] === undefined);
  }

  console.log(failed === 0 ? "\nAll green." : `\n${failed} failed.`);
  process.exit(failed === 0 ? 0 : 1);
}
