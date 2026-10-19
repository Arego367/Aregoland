// 3328 — „<Name> ist jetzt dein Kontakt": one notice per person.
//
// Aras got „Aras hat dich als Kontakt hinzugefügt" very often: the repeat guard
// was the per-device contact status, own devices and identities were not left
// out, and the sender's resends raced past a check that stood after two awaits.
//
// HOLDS:
//   N1  a person not in my list: the first claim is due, every further copy
//       of the same session is not (resends, the drain)
//   N2  a person already in my list — e.g. arrived from my other device over
//       the contact pot — gets no notice, whatever the local status says
//   N3  my own device of the account, my own identity, myself: never
//   N4  the notice follows decideNotif('contact') and says the new text in
//       toast and system notification alike; the tap opens the chat
//   N5  the three add paths take the claim BEFORE their first await, and the
//       old text is gone from the handlers
//   N6  (3347i) a first copy that fails after its claim takes nothing: the
//       valid copy behind it announces
//   N7  (3347i) a person removed and added again in the same session is
//       announced again
//
// Runs as:  npx tsx tests/contact-added-notice.smoke.mjs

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
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.Event = class { constructor(type) { this.type = type; } };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

let failed = 0;
let passed = 0;
const ok = (cond, label) => {
  if (cond) { passed++; console.log(`  ok  ${label}`); }
  else { failed++; console.error(`  XX  ${label}`); }
};

const ME = "aa11bb22cc33";
const NEW = "dd44ee55ff66";
const KNOWN = "112233445566";
store.set("aregoland_identity", JSON.stringify({ deviceId: ME, displayName: "Prüf-A", publicKeyJwk: {} }));

const { saveContact, removeContact } = await import("../src/app/auth/contacts.ts");
const notice = await import("../src/app/lib/contact-added-notice.ts");
const asContact = (id) => saveContact({ deviceId: id, displayName: "Prüf", publicKeyJwk: {}, addedAt: new Date().toISOString() });
/** How many toasts one handler run puts up: claim at the start, save + show at the end (as use-inbox-listener). */
const toasts = [];
const finish = (id, due) => { asContact(id); if (due) notice.showContactAddedNotice(id, "Prüf", (t) => toasts.push(t), { systemNotification: false }); };

// ── N1 ─────────────────────────────────────────────────────────────────────
{
  const c1 = notice.claimContactAddedNotice(NEW);
  const c2 = notice.claimContactAddedNotice(NEW); // a resend that overlaps the first
  ok(c1 === true, "N1 a new person: the first copy is due");
  const before = toasts.length;
  finish(NEW, c1);
  finish(NEW, c2);
  ok(toasts.length - before === 1, "N1 … overlapping copies put up ONE notice (the first to get through)");
  ok(notice.claimContactAddedNotice(NEW) === false, "N1 … and a copy after it (the drain's) is not due — the person is in the list now");
}

// ── N2 ─────────────────────────────────────────────────────────────────────
saveContact({ deviceId: KNOWN, displayName: "Prüf-K", publicKeyJwk: {}, addedAt: new Date().toISOString() });
ok(notice.claimContactAddedNotice(KNOWN) === false, "N2 a person already in my list (no local status) gets no notice");

// ── N3 ─────────────────────────────────────────────────────────────────────
ok(notice.isOwnContactPeer(ME) === true, "N3 myself is my own");
ok(notice.claimContactAddedNotice(ME) === false, "N3 … and never announced");
ok(notice.isOwnContactPeer(NEW) === false, "N3 counter-probe: a stranger is not my own");

// ── N4 ─────────────────────────────────────────────────────────────────────
{
  const toasts = [];
  notice.showContactAddedNotice(NEW, "Prüf-N", (t) => toasts.push(t));
  const lib = code("src/app/lib/contact-added-notice.ts");
  ok(/decideNotif\("contact",\s*\{\s*senderDeviceId: deviceId\s*\}\)/.test(lib), "N4 gated by decideNotif('contact') with the sender");
  ok(/if \(!decision\.show\) return;/.test(lib), "N4 … nothing when the gate says no");
  ok(/postAppNotification\(i18n\.t\("contactRequest\.nowContactTitle"\),\s*\{\s*body: text/.test(lib), "N4 … the system notification carries the toast's text");
  ok(/targetForChat\(deviceId\)\)/.test(lib), "N4 … the tap opens the chat");
  const de = JSON.parse(code("src/i18n/locales/de.json"));
  ok(de.contactRequest.nowContactToast === "{{name}} ist jetzt dein Kontakt", "N4 the text reads „<Name> ist jetzt dein Kontakt\"");
  ok(toasts.length <= 1, "N4 … at most one toast per call");
}

// ── N6 (3347i) ─────────────────────────────────────────────────────────────
{
  const B = "a1b2c3d4e5f6";
  const before = toasts.length;
  const bad = notice.claimContactAddedNotice(B); // fails its key check: no save, no show
  const good = notice.claimContactAddedNotice(B);
  ok(bad === true && good === true, "N6 both copies of a new person are due at their start");
  finish(B, good);
  ok(toasts.length - before === 1, "N6 the failed first copy took nothing — the valid one announces");
}

// ── N7 (3347i) ─────────────────────────────────────────────────────────────
{
  const C = "c0ffee123456";
  const before = toasts.length;
  finish(C, notice.claimContactAddedNotice(C));
  removeContact(C);
  finish(C, notice.claimContactAddedNotice(C));
  ok(toasts.length - before === 2, "N7 removed and added again in the same session: announced again");
}

// ── N5 ─────────────────────────────────────────────────────────────────────
{
  const inbox = code("src/app/hooks/use-inbox-listener.ts");
  const p2p = code("src/app/hooks/use-p2p-handlers.ts");
  ok(!/hat dich als Kontakt hinzugefügt`/.test(inbox + p2p), "N5 the old text is gone from both handlers");
  ok(!/Familienkontakt hinzugefügt`/.test(inbox), "N5 … and the family toast's differing text too");
  const sym = inbox.slice(inbox.indexOf("msg.type === 'sym_pairing'"));
  ok(sym.indexOf("claimContactAddedNotice(p.deviceId, furtherId)") > 0
    && sym.indexOf("claimContactAddedNotice(p.deviceId, furtherId)") < sym.indexOf("await "), "N5 sym_pairing claims before its first await");
  const famChild = inbox.slice(inbox.indexOf("const reverse = p;"));
  ok(famChild.indexOf("claimContactAddedNotice(reverse.deviceId)") < famChild.indexOf("await "), "N5 family link (child side) claims before its first await");
  const fam = inbox.slice(inbox.indexOf("if (!msg.family) {"));
  ok(fam.indexOf("claimContactAddedNotice(p.deviceId)") < fam.indexOf("await "), "N5 family link (guardian side) claims before its first await");
  const hand = p2p.slice(p2p.indexOf("manager.onContactDiscovered("), p2p.indexOf("// ── Anruf-Push-Routing"));
  ok(!/showContactAddedNotice|postAppNotification|setToast/.test(hand), "N5 the connection handshake announces nothing");
}

// ── N8 (2958me) ────────────────────────────────────────────────────────────
// Foreground: the toast alone (Aras 955). Background or unfocused: the system
// notification too — exactly one.
{
  const posted = [];
  globalThis.Notification = class { constructor(title, opts) { posted.push({ title, opts }); } };
  globalThis.Notification.permission = "granted";
  const run = (id, visible, focus) => {
    globalThis.document.visibilityState = visible ? "visible" : "hidden";
    globalThis.document.hasFocus = () => focus;
    const t = [];
    const before = posted.length;
    notice.showContactAddedNotice(id, "Prüf-N7", (x) => t.push(x));
    return { toasts: t.length, posted: posted.length - before };
  };
  const fg = run("n7aa00000001", true, true);
  ok(fg.toasts === 1, "N8 the gate lets the notice through in this rig (otherwise the next lines say nothing)");
  ok(fg.posted === 0, "N8 app in the foreground: the toast, no system notification");
  ok(run("n7aa00000002", false, false).posted === 1, "N8 app in the background: one system notification");
  ok(run("n7aa00000003", true, false).posted === 1, "N8 window visible but unfocused (PC): one system notification");
  delete globalThis.document.visibilityState;
  delete globalThis.document.hasFocus;
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
