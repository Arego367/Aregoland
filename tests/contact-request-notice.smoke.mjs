// 3328k — answering a contact request in its notice (Aras 3328j: default D,
// a switch turns on A).
//
// HOLDS:
//   R1  the switch `requestActions` is off by default, and off in the child's
//       safe set
//   R2  the target `contacts` carries the request (`requestId`) through decode,
//       and stays plain without it
//   R3  switch off: the system notification is the plain one, no buttons, its
//       tap opens the request; switch on with a worker: the worker's
//       notification with „Annehmen"/„Ablehnen"; switch on without a worker:
//       the plain one (form D)
//   R4  the worker's button message becomes the answer event; anything else
//       does not
//   R5  after Annehmen a STANDING notification is replaced in place (same tag)
//       by „<Name> ist jetzt dein Kontakt"; none standing → nothing posted;
//       Ablehnen closes it
//   R6  wiring: the worker leaves the notification standing for a running app
//       and opens the request when none runs; the toast carries the buttons
//       only with the switch on; App answers quietly (no toast, no sheet line)
//   R7  [core] 3005x: while any lock stands (the full `lockOverlayCoversScreen`
//       set) a button press neither accepts nor rejects — it opens the request
//       and returns before either answer
//   R8  (3347l) the worker hands a button answer only to a window that TAKES
//       it (the app's bridge answers on the reply port): a page without the
//       listener is passed over, two app windows do not both get it, and no
//       taker at all means the worker opens the request itself. App: the
//       notification turns into „ist jetzt dein Kontakt" only after the
//       contact is stored; a failed accept opens the request instead.
//
// Runs as:  npx tsx tests/contact-request-notice.smoke.mjs

import { code } from "./harness/source-reader.mjs";

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {}, visibilityState: "visible" };
const winListeners = new Map();
globalThis.addEventListener = (t, f) => { (winListeners.get(t) ?? winListeners.set(t, new Set()).get(t)).add(f); };
globalThis.removeEventListener = (t, f) => { winListeners.get(t)?.delete(f); };
globalThis.dispatchEvent = (ev) => { for (const f of winListeners.get(ev.type) ?? []) f(ev); return true; };
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.Event = class { constructor(type) { this.type = type; } };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

// Page notifications (the plain form).
const pagePosted = [];
globalThis.Notification = class {
  static permission = "granted";
  constructor(title, options) { this.title = title; this.options = options; pagePosted.push(this); }
  close() {}
};

// The worker: its notifications by tag, and its message listeners.
let reg = null;
const swListeners = new Set();
const shown = [];
function makeReg() {
  const standing = new Map();
  return {
    standing,
    async showNotification(title, options) { shown.push({ title, options }); standing.set(options.tag, { title, options, close() { standing.delete(options.tag); } }); },
    async getNotifications({ tag }) { const n = standing.get(tag); return n ? [n] : []; },
  };
}
try {
  Object.defineProperty(globalThis, "navigator", {
    value: {
      userAgent: "node", language: "de", onLine: true,
      serviceWorker: {
        getRegistration: async () => reg,
        ready: new Promise(() => {}),
        addEventListener: (t, f) => { if (t === "message") swListeners.add(f); },
        removeEventListener: (t, f) => { swListeners.delete(f); },
      },
    },
    configurable: true,
  });
} catch { /* already set */ }

let failed = 0;
let passed = 0;
const ok = (cond, label) => {
  if (cond) { passed++; console.log(`  ok  ${label}`); }
  else { failed++; console.error(`  XX  ${label}`); }
};

const { NOTIF_SETTINGS_DEFAULTS, loadNotifSettings, NOTIF_SETTINGS_KEY } = await import("../src/app/lib/notif-settings.ts");
const { safeChildDefaults } = await import("../src/app/lib/child-safe-defaults.ts");
const SAFE_CHILD_NOTIF = safeChildDefaults().notif;
const { decodeNotificationTarget } = await import("../src/app/lib/notification-tap.ts");
const notice = await import("../src/app/lib/contact-request-notice.ts");
const i18n = (await import("../src/i18n/i18n.ts")).default;
const de = JSON.parse(code("src/i18n/locales/de.json"));

const setSwitch = (on) => store.set(NOTIF_SETTINGS_KEY, JSON.stringify({ ...loadNotifSettings(), requestActions: on }));

// ── R1 ─────────────────────────────────────────────────────────────────────
ok(NOTIF_SETTINGS_DEFAULTS.requestActions === false, "R1 the switch is off by default");
ok(notice.requestActionsOn() === false, "R1 … and reads off when never set");
ok(SAFE_CHILD_NOTIF.requestActions === false, "R1 … and off in the child's safe set");

// ── R2 ─────────────────────────────────────────────────────────────────────
{
  const t = decodeNotificationTarget(JSON.stringify({ screen: "contacts", requestId: "req-1" }));
  ok(t?.screen === "contacts" && t.requestId === "req-1", "R2 the request travels through decode");
  const plain = decodeNotificationTarget({ screen: "contacts", requestId: 7 });
  ok(plain?.screen === "contacts" && !("requestId" in plain), "R2 … a bad id is dropped, the list stays");
}

// ── R3 ─────────────────────────────────────────────────────────────────────
{
  reg = makeReg();
  setSwitch(false);
  await notice.postContactRequestNotice("req-1", "Prüf-B möchte sich mit dir verbinden");
  ok(shown.length === 0 && pagePosted.length === 1, "R3 off: the plain notification, not the worker's");
  ok(!pagePosted[0].options.actions, "R3 … without buttons");
  ok(pagePosted[0].options.tag === "aregoland-contact-request-req-1", "R3 … tagged by the request");
  ok(typeof pagePosted[0].onclick === "function", "R3 … its tap is wired (to the request's target)");

  setSwitch(true);
  await notice.postContactRequestNotice("req-1", "Prüf-B möchte sich mit dir verbinden");
  const w = shown.at(-1);
  ok(shown.length === 1 && pagePosted.length === 1, "R3 on: the worker's notification");
  ok(w?.options.actions?.map((a) => a.action).join(",") === "accept,reject", "R3 … with Annehmen then Ablehnen");
  ok(w?.options.actions?.map((a) => a.title).join(",") === `${i18n.t("common.accept")},${i18n.t("common.reject")}`, "R3 … worded common.accept / common.reject");
  ok(w?.options.data?.target?.screen === "contacts" && w.options.data.target.requestId === "req-1", "R3 … its body tap opens the request");
  ok(w?.options.data?.contactRequest?.requestId === "req-1", "R3 … and the buttons know the request");

  reg = null;
  await notice.postContactRequestNotice("req-2", "x");
  ok(pagePosted.length === 2 && !pagePosted[1].options.actions, "R3 on without a worker: the plain form D");
}

// ── R4 ─────────────────────────────────────────────────────────────────────
{
  const got = [];
  const onAnswer = (e) => got.push(e.detail);
  addEventListener(notice.CONTACT_REQUEST_ANSWER_EVENT, onAnswer);
  const remove = notice.installContactRequestAnswerBridge();
  const send = (data) => { for (const f of swListeners) f({ data }); };
  send({ type: "contact-request-answer", requestId: "req-1", answer: "accept" });
  send({ type: "contact-request-answer", requestId: "req-1", answer: "block" });
  send({ type: "contact-request-answer", requestId: "", answer: "reject" });
  send({ type: "notification-click", requestId: "req-1", answer: "reject" });
  ok(got.length === 1 && got[0].requestId === "req-1" && got[0].answer === "accept", "R4 only a well-formed button message becomes an answer");
  remove();
  send({ type: "contact-request-answer", requestId: "req-1", answer: "reject" });
  ok(got.length === 1, "R4 … and the bridge comes off again");
  removeEventListener(notice.CONTACT_REQUEST_ANSWER_EVENT, onAnswer);
}

// ── R5 ─────────────────────────────────────────────────────────────────────
{
  reg = makeReg();
  shown.length = 0;
  await notice.replaceContactRequestNoticeAccepted("req-9", "Prüf-B", { screen: "chat", chatId: "b" });
  ok(shown.length === 0, "R5 nothing standing → nothing posted after Annehmen");
  setSwitch(true);
  await notice.postContactRequestNotice("req-9", "Prüf-B möchte sich mit dir verbinden");
  await notice.replaceContactRequestNoticeAccepted("req-9", "Prüf-B", { screen: "chat", chatId: "b" });
  const r = shown.at(-1);
  ok(r?.options.tag === "aregoland-contact-request-req-9", "R5 the standing one is replaced in place (same tag)");
  ok(r?.title === i18n.t("contactRequest.nowContactTitle") && r?.options.body === i18n.t("contactRequest.nowContactToast", { name: "Prüf-B" }), "R5 … by „<Name> ist jetzt dein Kontakt\"");
  ok(de.contactRequest.nowContactTitle === "Neuer Kontakt" && de.contactRequest.nowContactToast === "{{name}} ist jetzt dein Kontakt", "R5 … (the German words)");
  ok(!r?.options.actions && r?.options.data?.target?.screen === "chat", "R5 … without buttons, its tap opens the chat");
  await notice.closeContactRequestNotice("req-9");
  ok(!reg.standing.has("aregoland-contact-request-req-9"), "R5 Ablehnen: the notification goes away");
}

// ── R6 ─────────────────────────────────────────────────────────────────────
{
  const sw = code("src/sw.ts");
  const from = sw.indexOf("event.action === \"accept\"");
  const branch = sw.slice(from, sw.indexOf("event.notification.close();\n  event.waitUntil(", from));
  ok(/if \(await handAnswerToApp\(clients, \{ type: "contact-request-answer", requestId, answer \}\)\) return;/.test(branch), "R6 worker: a running app that takes the answer gets it, the notification stays");
  ok(/event\.notification\.close\(\);\s*const url = notifData\.target/.test(branch) && /openWindow\(url\)/.test(branch), "R6 … no app running: it closes and opens the request");
  const inbox = code("src/app/hooks/use-inbox-listener.ts");
  ok(/\.\.\.\(requestActionsOn\(\) \? \{\s*actions: \[/.test(inbox), "R6 toast: the buttons only with the switch on");
  ok(/onClick: \(\) => openContactRequest\(anfrageId\),/.test(inbox), "R6 … and the tap opens the request either way");
  ok(/postContactRequestNotice\(anfrageId, reqText\)/.test(inbox), "R6 … the system notification is the toast's text");
  const app = code("src/app/App.tsx");
  const answer = app.slice(app.indexOf("const onAnswer = (e: Event)"), app.indexOf("window.addEventListener(CONTACT_REQUEST_ANSWER_EVENT, onAnswer)"));
  ok(/handleAcceptContactRequest\(req, \{ quiet: true \}\)/.test(answer), "R6 App: Annehmen answers quietly");
  ok(!/showAppToast|setToast/.test(answer), "R6 … and shows no second toast");
  ok(/if \(opts\.quiet\) return true;\s*setContactRequestResult\(ok\b/.test(app) && /if \(opts\.quiet\) return true;\s*setContactRequestResult\(okP/.test(app), "R6 … nor a result line in a closed sheet");
  const tab = code("src/app/components/settings/NotificationsTab.tsx");
  ok(/checked=\{notif\.requestActions\}/.test(tab), "R6 the switch stands in Einstellungen → Benachrichtigungen");
}

// ── R7 [core] ──────────────────────────────────────────────────────────────
{
  const app = code("src/app/App.tsx");
  const answer = app.slice(app.indexOf("const onAnswer = (e: Event)"), app.indexOf("window.addEventListener(CONTACT_REQUEST_ANSWER_EVENT, onAnswer)"));
  const guard = answer.search(/if \(answerLockedRef\.current\) \{ setContactRequestDetail\(req\); return; \}/);
  const firstAct = Math.min(
    ...["handleRejectContactRequest(req)", "handleAcceptContactRequest(req", "replaceContactRequestNoticeAccepted("]
      .map((s) => answer.indexOf(s)).filter((i) => i >= 0),
  );
  ok(guard >= 0 && guard < firstAct, "R7 [core] locked: the press opens the request and returns before any answer");
  ok(/\n  answerLockedRef\.current = lockOverlayCoversScreen;\n/.test(app), "R7 [core] … the lock reading is the full overlay set");
  const set = app.slice(app.indexOf("const lockOverlayCoversScreen ="), app.indexOf("answerLockedRef.current = lockOverlayCoversScreen"));
  ok(["deviceLocked", "appLocked", "accountLocked", "securityGate.gated"].every((k) => set.includes(k)), "R7 … which holds device, PIN, self-lock and security gate");
}

// ── R8 (3347l) ─────────────────────────────────────────────────────────────
{
  const { handAnswerToApp } = await import("../src/app/lib/contact-request-answer-route.ts");
  const got = [];
  const onAnswer = (e) => got.push(e.detail);
  addEventListener(notice.CONTACT_REQUEST_ANSWER_EVENT, onAnswer);
  const remove = notice.installContactRequestAnswerBridge();
  // A window running the app: its messages reach the bridge, with the port.
  const appWindow = (visibilityState) => ({ visibilityState, posts: 0, postMessage(data, ports) { this.posts++; for (const f of swListeners) f({ data, ports }); } });
  // A page of the origin without the listener (the public Haus page).
  const silentWindow = (visibilityState) => ({ visibilityState, posts: 0, postMessage() { this.posts++; } });
  const msg = { type: "contact-request-answer", requestId: "req-8", answer: "accept" };

  const pub = silentWindow("visible"), app = appWindow("hidden");
  ok(await handAnswerToApp([pub, app], msg, 200) === true && got.length === 1 && pub.posts === 1 && app.posts === 1,
    "R8 a visible page without the listener is passed over, the app window takes the answer");
  got.length = 0;
  const a1 = appWindow("visible"), a2 = appWindow("hidden");
  ok(await handAnswerToApp([a2, a1], msg, 200) === true && got.length === 1 && a1.posts === 1 && a2.posts === 0,
    "R8 two app windows: the visible one takes it, the other never gets it (no double accept)");
  got.length = 0;
  ok(await handAnswerToApp([silentWindow("visible"), silentWindow("hidden")], msg, 100) === false && got.length === 0,
    "R8 no window takes it → false (the worker then opens the request)");
  remove();
  removeEventListener(notice.CONTACT_REQUEST_ANSWER_EVENT, onAnswer);

  const app2 = code("src/app/App.tsx");
  const answer = app2.slice(app2.indexOf("const onAnswer = (e: Event)"), app2.indexOf("window.addEventListener(CONTACT_REQUEST_ANSWER_EVENT, onAnswer)"));
  ok(/handleAcceptContactRequest\(req, \{ quiet: true \}\)\.then\(\(accepted\) => \{\s*if \(accepted\) void replaceContactRequestNoticeAccepted\(/.test(answer)
    && /else setContactRequestDetail\(req\);/.test(answer),
    "R8 App: „ist jetzt dein Kontakt“ only after the accept stored the contact; else the request opens");
  ok(/if \(!stored\) return false;/.test(app2) && /if \(!storedP\) return false;/.test(app2), "R8 … and the accept says false when the contact was not stored");
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
