// Deckblatt 1377f — die Kontakt-Warteschlange, wenn der Server nichts mehr sagt.
//
// Seit 1377f antwortet der Server einem Absender nur noch mit einem echten
// `delivered`, wenn er für das Paar einen GRUND kennt (Verzeichnis, Haus,
// Kontakt, Familie, eigenes Konto). Ohne Grund kommt `delivered: null` —
// dieselbe Antwort für online, offline und unbekannt. Beim Einlösen eines
// QR/Kurzcodes, beim Annehmen einer Anfrage und bei einer Anfrage aus einer
// Empfehlung ist das der Normalfall (1377h Zeilen 3–5). Die App muss darum:
//
//   W1  bei `null` den Auftrag BEHALTEN. Bis 1377f stand in `reconcileOutbox`
//       „null → unverändert lassen": ein Auftrag, der noch nicht in der
//       Warteschlange stand, war damit still verloren (P16).
//   W2  beim erneuten Einreihen den ERSTEN Zeitpunkt behalten und KEIN
//       Änderungs-Ereignis feuern — sonst liefe die Frist nie ab, und
//       Ereignis → update_presence → Wiederholung → Ereignis liefe im Kreis.
//   W3  den Auftrag schließen, wenn das Ziel antwortet (`sym_pairing` von ihm).
//   W4  Kopplung und Anfrage schließen, wenn das Ziel im Paar-Raum sitzt — eine
//       Empfehlung dagegen NEU senden (dass es mich als Kontakt hat, heißt
//       nicht, dass die Empfehlung ankam).
//   W5  nach 7 Tagen ohne Abschluss enden — mit Ereignis für den Hinweis,
//       nicht still (P14, P16). Ein junger Auftrag bleibt.
//   W6  den Weckruf höchstens einmal am Tag je Auftrag schicken (ohne Auskunft
//       weiß der Absender nicht, ob das Ziel da ist). Gemessen am Auftrag
//       selbst — `sendWakeup` drosselt zusätzlich 20 s je Ziel, und ein Zählen
//       der Aufrufe mäße diese fremde Drossel mit.
//   W7  den Schlüssel der empfohlenen Person mitschicken und im Auftrag halten.
//   W8  bei einer Anfrage aus einem Haus das Haus nennen (`space_id`) und es für
//       die Beobachtungs-Liste bereithalten (`contactOutboxSpaces`).
//   W9  bei `delivered: true` den Auftrag schließen (Anker: der Grund-Fall läuft
//       wie immer).
//   W10 (Regel 5) EINE Beobachtungs-Liste für `auth` und `update_presence` —
//       mit Kindern, Verwaltern und deren Zweitgeräten, auch wenn die keine
//       Kontakte sind. Bis 1377f fehlten sie im `update_presence`, und dessen
//       Antwort ersetzte den ganzen Stand der Kind→Verwalter-Warteschlange.
//   W11 an der Grenze von 50 Aufträgen den ältesten nicht still verwerfen,
//       sondern melden (Ereignis für den Hinweis) — P16.
//   W12 einen Auftrag, auf den der Server zuletzt KEINE Auskunft gab, beim
//       Verbinden höchstens einmal am Tag wieder schicken; mit Auskunft
//       (`false`) wie immer. Sonst schlüge eine abgelehnte Anfrage beim
//       Empfänger bei jedem Verbinden neu auf (Befund des Prüf-Helfers).
//   W12b a contact request from a software-key account is exempt from W12 —
//       without a reason the drain is its only retry (checklist 4:P18); a
//       touch account keeps the gate. Since 2955bw the reverse leg of a
//       pairing (`sym-pairing`) too: parked for a day, a leg that missed the
//       code owner never arrived (one short-code pairing in four or five).
//   W14 a 429 (the server's 10 per minute and sender were full) is no refusal:
//       a queued job stays as it is (deadline, marks), a new one is queued; 403
//       still closes. The connect drain sends at most 4 per minute and
//       endpoint (the resend timer's count), so a sender with 12 pending
//       requests never runs into the server's limiter and loses none.
//   W13 eine hier abgelehnte Anfrage 30 Tage lang wiedererkennen — genau so
//       lange, wie der Absender sie höchstens hält. Geprüft ist das
//       Gedächtnis; dass der Empfangs-Zweig in `use-inbox-listener.ts` es
//       fragt, deckt dieser Lauf NICHT (der Zweig hängt am ganzen Hook).
//   W15 (2802i) a house member who is no contact stands on the list with its
//       house as the reason (`house-member-watch.ts`) — before the contacts,
//       and gone again once its user drops it. Before, its key was never
//       learned („Der Schlüssel dieses Mitglieds ist noch nicht bekannt").
//   W16 (3322b) a request to a target already SAVED as a contact goes out at
//       once, sealed with the saved key — the share link (4.33) saves the
//       owner, then asks. Before, it waited for a presence key that the
//       server never hands without a reason (the owner has no pair with the
//       adder), so the owner never heard of it (4:P20). Counter-check: a
//       target that is neither learned nor saved still waits in the outbox.
//   W17 (3347j) a saved key that does not certify the target's id (a broken
//       entry, `{}`, or another device's key) is no key: nothing is posted,
//       the request waits in the outbox instead of failing.
//   W18 (3711) a touch account's (passkey's) request that waited only for the
//       key goes out when the answer to its own send brings the key (within
//       ASKED_FOR_KEY_MS). Counter-checks: a key after the window, a request
//       queued from the outbox, and a pairing still wait for the own connect
//       (456).
//   W19 (3712) the Android Keystore is no touch account: its request goes out
//       whenever the target turns up. On a locked phone the signature fails
//       (`device_locked`): nothing is posted, nothing throws, the job stays,
//       and it goes out at the next turn-up after the unlock.
//
// Prüft die ECHTEN Module (`contact-pairing.ts`, `contact-outbox.ts`); gestellt
// sind nur `localStorage`, `fetch` und `window`.
//
// Lauf:  npx tsx tests/contact-outbox-answer.smoke.mjs

// ── localStorage-Ersatz + Browser-Globals (vor dem Import setzen) ────────────
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
const events = [];
globalThis.window = globalThis;
globalThis.dispatchEvent = (e) => { events.push(e); return true; };
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.WebSocket = { OPEN: 1 };
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* schon gesetzt */ }
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

// ── gestelltes fetch: Antwort je Weg einstellbar, jeder Aufruf mitgeschrieben ─
const calls = [];
let antwort = { delivered: null };
// W14: a status other than 202 answers with `{ error }`; `limit` plays the
// server's limiter (posts per minute per endpoint, then 429).
let antwortStatus = 202;
let limit = Infinity;
const limiterHits = new Map();
globalThis.fetch = async (url, init = {}) => {
  const body = init.body ? JSON.parse(init.body) : null;
  calls.push({ url: String(url), body });
  if (String(url).includes("/push/")) {
    return { ok: true, status: 200, json: async () => ({ ok: true, pushed: 1 }) };
  }
  const endpoint = String(url).split("/")[3];
  const hits = (limiterHits.get(endpoint) ?? []).filter((t) => t > Date.now() - 60_000);
  if (hits.length >= limit) return { ok: false, status: 429, json: async () => ({ error: "rate_limit" }) };
  hits.push(Date.now());
  limiterHits.set(endpoint, hits);
  if (antwortStatus !== 202) {
    return { ok: false, status: antwortStatus, json: async () => ({ error: antwortStatus === 429 ? "rate_limit" : "requests_disabled" }) };
  }
  return { ok: true, status: 202, json: async () => ({ ...antwort, buffered: false }) };
};

const pairing = await import("../src/app/lib/contact-pairing.ts");
const outbox = await import("../src/app/lib/contact-outbox.ts");
const { storeLearnedIdentityKey } = await import("../src/app/lib/learned-identity-keys.ts");
const { presenceWatchList } = await import("../src/app/lib/presence-watch-list.ts");
const houseWatch = await import("../src/app/lib/house-member-watch.ts");
const { LINKED_CHILDREN_KEY: LINKED_KEY } = await import("../src/app/lib/guardian-children.ts");
const anfragen = await import("../src/app/lib/contact-requests.ts");

let failed = 0;
function ok(cond, msg) {
  if (cond) { console.log(`✓ ${msg}`); }
  else { failed++; console.error(`✗ ${msg}`); }
}

const KEY_ALGO = { name: "ECDSA", namedCurve: "P-256" };
async function makeDevice(name) {
  const kp = await crypto.subtle.generateKey(KEY_ALGO, true, ["sign", "verify"]);
  const publicKeyJwk = await crypto.subtle.exportKey("jwk", kp.publicKey);
  const privateKeyJwk = await crypto.subtle.exportKey("jwk", kp.privateKey);
  const raw = await crypto.subtle.exportKey("raw", kp.publicKey);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", raw));
  const deviceId = Array.from(hash.slice(0, 12)).map((b) => b.toString(16).padStart(2, "0")).join("");
  return { deviceId, publicKeyJwk, privateKeyJwk, displayName: name, keyType: "jwk" };
}

const me = await makeDevice("Ich");
const bob = await makeDevice("Bob");
const carla = await makeDevice("Carla");
const dora = await makeDevice("Dora");
// W6 braucht ein eigenes Ziel: `sendWakeup` drosselt selbst (20 s je Ziel), und
// ein in einem früheren Halt schon angeklingeltes Ziel mäße diese Drossel statt
// der eigenen.
const eva = await makeDevice("Eva");
localStorage.setItem("aregoland_identity", JSON.stringify(me));
// Onboarding durchlaufen, sonst hält die Mauer (441i) jede Anfrage an.
localStorage.setItem("aregoland_fsk", JSON.stringify({ level: 18, verified: true }));

const jobs = (kind, target) => outbox.loadContactOutbox().filter((i) => i.kind === kind && i.targetDeviceId === target);
const changed = () => events.filter((e) => e.type === outbox.CONTACT_OUTBOX_CHANGED).length;
// The drain's per-minute count would otherwise carry over from section to section.
const reset = () => { outbox.loadContactOutbox().forEach((i) => outbox.removeContactOutbox(i.kind, i.targetDeviceId)); calls.length = 0; events.length = 0; pairing.resetPairingPostsForTests(); limiterHits.clear(); };

// ── W1 ─────────────────────────────────────────────────────────────────────
reset();
antwort = { delivered: null };
await pairing.sendSymPairing(me, bob.deviceId, bob.publicKeyJwk, false);
ok(jobs("sym-pairing", bob.deviceId).length === 1, "W1 delivered:null → Kopplung bleibt in der Warteschlange");
// Anker W9: derselbe Weg mit `true` schließt.
antwort = { delivered: true };
await pairing.sendSymPairing(me, bob.deviceId, bob.publicKeyJwk, false);
ok(jobs("sym-pairing", bob.deviceId).length === 0, "W9 Anker: delivered:true schließt den Auftrag");

// ── W2 ─────────────────────────────────────────────────────────────────────
reset();
antwort = { delivered: null };
await pairing.sendSymPairing(me, bob.deviceId, bob.publicKeyJwk, false);
const erst = jobs("sym-pairing", bob.deviceId)[0]?.queuedAt;
const ereignisseNachErst = changed();
await new Promise((r) => setTimeout(r, 15));
await pairing.sendSymPairing(me, bob.deviceId, bob.publicKeyJwk, false);
const danach = jobs("sym-pairing", bob.deviceId);
ok(ereignisseNachErst === 1, `W2 Anker: das erste Einreihen feuert genau ein Ereignis (${ereignisseNachErst})`);
ok(danach.length === 1 && danach[0].queuedAt === erst, "W2 erneutes Einreihen: ein Auftrag, erster Zeitpunkt bleibt");
ok(changed() === ereignisseNachErst, `W2 erneutes Einreihen feuert KEIN Ereignis (${changed()} statt ${ereignisseNachErst})`);

// ── W3 ─────────────────────────────────────────────────────────────────────
reset();
antwort = { delivered: null };
storeLearnedIdentityKey(carla.deviceId, carla.publicKeyJwk);
await pairing.sendSymPairing(me, bob.deviceId, bob.publicKeyJwk, false);
await pairing.sendContactRequest(me, carla.deviceId);
ok(jobs("contact-request", carla.deviceId).length === 1, "W3 Anker: die Anfrage wartet (delivered:null)");
pairing.onPairingAnswered(bob.deviceId);
pairing.onPairingAnswered(carla.deviceId);
ok(jobs("sym-pairing", bob.deviceId).length === 0, "W3 sym_pairing vom Ziel → Kopplung erledigt");
ok(jobs("contact-request", carla.deviceId).length === 0, "W3 sym_pairing vom Ziel → Anfrage erledigt");

// ── W4 ─────────────────────────────────────────────────────────────────────
reset();
antwort = { delivered: null };
localStorage.setItem("aregoland_contacts", JSON.stringify([
  { deviceId: bob.deviceId, displayName: "Bob", publicKeyJwk: bob.publicKeyJwk, addedAt: new Date().toISOString() },
  { deviceId: dora.deviceId, displayName: "Dora", publicKeyJwk: dora.publicKeyJwk, addedAt: new Date().toISOString() },
]));
await pairing.sendSymPairing(me, bob.deviceId, bob.publicKeyJwk, false);
await pairing.sendContactShare(me, bob.deviceId, { deviceId: dora.deviceId, displayName: "Dora" });
ok(jobs("contact-share", bob.deviceId).length === 1, "W4 Anker: die Empfehlung wartet (delivered:null)");
calls.length = 0;
antwort = { delivered: true };
pairing.onPairPeerPresent(me, bob.deviceId);
// Waits until the resent recommendation is settled (its job closed), not a fixed
// 200 ms: under gate load the clock lost (2585). Never closed → red after the limit.
{
  const bis = Date.now() + 10_000;
  while (jobs("contact-share", bob.deviceId).length && Date.now() < bis) await new Promise((r) => setTimeout(r, 10));
}
ok(jobs("sym-pairing", bob.deviceId).length === 0, "W4 Ziel im Paar-Raum → Kopplung erledigt");
ok(calls.some((c) => c.url.includes("/contact-share/")), "W4 Ziel im Paar-Raum → die Empfehlung geht NEU hinaus (nicht still geschlossen)");
ok(jobs("contact-share", bob.deviceId).length === 0, "W4 … und schließt erst mit der echten Antwort (delivered:true)");

// ── W5 ─────────────────────────────────────────────────────────────────────
reset();
const jetzt = Date.now();
outbox.addContactOutbox({ kind: "contact-request", targetDeviceId: bob.deviceId, targetDisplayName: "Bob", queuedAt: jetzt - outbox.contactOutboxTables().maxAgeMs - 1000 });
outbox.addContactOutbox({ kind: "contact-request", targetDeviceId: carla.deviceId, queuedAt: jetzt - 1000 });
events.length = 0;
const abgelaufen = pairing.expireContactOutbox(jetzt);
ok(abgelaufen.length === 1 && abgelaufen[0].targetDeviceId === bob.deviceId, "W5 der Auftrag ueber der Frist endet");
// 1874: Was endet, ist das VERSUCHEN — der Eintrag bleibt liegen. Vorher flog er
// heraus, und mit dem Toast war eine Minute spaeter beides weg (**P16**).
ok(jobs("contact-request", bob.deviceId).length === 1, "W5 … und bleibt trotzdem liegen (P16)");
ok(outbox.laufendeContactOutbox(jetzt).every((i) => i.targetDeviceId !== bob.deviceId),
   "W5 … wird aber nicht mehr versucht");
ok(!outbox.contactOutboxTargets().includes(bob.deviceId),
   "W5 … und sein Ziel steht nicht mehr in der Anwesenheits-Liste — Beobachten ist Versuchen");
ok(jobs("contact-request", carla.deviceId).length === 1, "W5 Anker: der junge Auftrag bleibt");
const hinweis = events.find((e) => e.type === outbox.CONTACT_OUTBOX_EXPIRED);
ok(!!hinweis && Array.isArray(hinweis.detail) && hinweis.detail[0]?.targetDisplayName === "Bob", "W5 das Ende wird gemeldet (Ereignis für den Hinweis), nicht still");
// … und genau EINMAL. Ohne den Merker ginge der Hinweis bei jedem Durchgang neu
// raus, sobald der Eintrag liegen bleibt.
events.length = 0;
const nochmal = pairing.expireContactOutbox(jetzt + 1000);
ok(nochmal.length === 0 && !events.some((e) => e.type === outbox.CONTACT_OUTBOX_EXPIRED),
   "W5 … und nur EINMAL, obwohl der Eintrag liegen bleibt");
// Und die Gegenprobe, dass die Frist wirklich sieben Tage ist und nicht dreissig.
reset();
outbox.addContactOutbox({ kind: "contact-request", targetDeviceId: bob.deviceId, queuedAt: jetzt - 7 * 24 * 60 * 60 * 1000 + 1000 });
ok(pairing.expireContactOutbox(jetzt).length === 0, "W5b eine Sekunde vor sieben Tagen laeuft die Anfrage noch");
ok(pairing.expireContactOutbox(jetzt + 2000).length === 1, "W5b … und mit dem siebten Tag ist das Versuchen vorbei");

// ── W6 ─────────────────────────────────────────────────────────────────────
reset();
antwort = { delivered: null };
storeLearnedIdentityKey(eva.deviceId, eva.publicKeyJwk);
// Der Weckruf geht ohne `await` los (er soll die Anfrage nicht aufhalten) —
// darum auf ihn warten, bevor gezählt wird.
await pairing.sendContactRequest(me, eva.deviceId);
// Waits for the wake-up call itself, not a fixed 300 ms: under gate load the clock lost (2585).
{
  const bis = Date.now() + 10_000;
  while (!calls.some((c) => c.url.includes("/push/")) && Date.now() < bis) await new Promise((r) => setTimeout(r, 10));
}
ok(calls.some((c) => c.url.includes("/contact-request/")), "W6 Aufbau: die Anfrage ging wirklich raus");
const weck1 = calls.filter((c) => c.url.includes("/push/")).length;
// Ein zweiter Versuch am selben Tag bliebe ohnehin still — `sendWakeup` hat
// seine eigene 20-s-Drossel je Ziel. Gezählt würde dort also DIESE Drossel,
// nicht die eigene. Darum zweierlei: der Auftrag trägt den Zeitpunkt, und die
// 24-h-Grenze wird an ihm von beiden Seiten angefahren.
const woke = jobs("contact-request", eva.deviceId)[0]?.wokeAt;
ok(weck1 === 1, `W6 Anker: ohne Auskunft geht beim ersten Mal ein Weckruf raus (${weck1})`);
ok(typeof woke === "number", "W6 der Auftrag merkt sich den Weckruf");
ok(outbox.claimContactOutboxWake("contact-request", eva.deviceId, woke + outbox.contactOutboxTables().wakeGapMs - 1000) === false,
  "W6 knapp unter 24 h: kein neuer Weckruf");
ok(outbox.claimContactOutboxWake("contact-request", eva.deviceId, woke + outbox.contactOutboxTables().wakeGapMs + 1000) === true,
  "W6 Gegenseite: knapp über 24 h darf er wieder");

// ── W7 ─────────────────────────────────────────────────────────────────────
reset();
antwort = { delivered: null };
// 2943 (H LOW 10): den Klartext-Weg gibt es nicht mehr — die Empfehlung reist
// nur versiegelt für Bob. Bob mit Schlüssel im Kontakt; Bob öffnet den Blob.
localStorage.setItem("aregoland_contacts", JSON.stringify([
  { deviceId: bob.deviceId, displayName: "Bob", publicKeyJwk: bob.publicKeyJwk, addedAt: new Date().toISOString() },
  { deviceId: dora.deviceId, displayName: "Dora", publicKeyJwk: dora.publicKeyJwk, addedAt: new Date().toISOString() },
]));
await pairing.sendContactShare(me, bob.deviceId, { deviceId: dora.deviceId, displayName: "Dora" });
const share = calls.find((c) => c.url.includes("/contact-share/"));
const { decryptStringFromSender } = await import("../src/app/lib/cross-owner-crypto.ts");
let geoeffnet = null;
try { geoeffnet = JSON.parse(await decryptStringFromSender(bob.privateKeyJwk, bob.deviceId, share?.body?.sealed ?? "")); } catch { geoeffnet = null; }
ok(geoeffnet?.recId === dora.deviceId && geoeffnet?.recKey?.x === dora.publicKeyJwk.x, "W7 der Schlüssel der empfohlenen Person reist mit (versiegelt für das Ziel)");
ok(!share?.body?.recommended && !JSON.stringify(share?.body ?? {}).includes(dora.publicKeyJwk.x),
  "W7 … und der Server sieht weder die empfohlene Person noch ihren Schlüssel im Klartext");
ok(jobs("contact-share", bob.deviceId)[0]?.recommended?.publicKeyJwk?.x === dora.publicKeyJwk.x, "W7 … und steht im Auftrag (für die Wiederholung)");
// Gegenprobe: ohne Bobs Schlüssel geht NICHTS im Klartext hinaus — der Auftrag
// bleibt mit Doras Schlüssel liegen, bis Bob versiegelt erreichbar ist.
reset();
localStorage.setItem("aregoland_contacts", JSON.stringify([
  { deviceId: bob.deviceId, displayName: "Bob", publicKeyJwk: null, addedAt: new Date().toISOString() },
  { deviceId: dora.deviceId, displayName: "Dora", publicKeyJwk: dora.publicKeyJwk, addedAt: new Date().toISOString() },
]));
const ohneSchluessel = await pairing.sendContactShare(me, bob.deviceId, { deviceId: dora.deviceId, displayName: "Dora" });
ok(ohneSchluessel === false && !calls.some((c) => c.url.includes("/contact-share/")),
  "W7 ohne Schlüssel des Ziels: kein Klartext-Versand");
ok(jobs("contact-share", bob.deviceId)[0]?.recommended?.publicKeyJwk?.x === dora.publicKeyJwk.x,
  "W7 … der Auftrag bleibt (mit dem Schlüssel der empfohlenen Person) für die Wiederholung");

// ── W8 ─────────────────────────────────────────────────────────────────────
reset();
antwort = { delivered: null };
storeLearnedIdentityKey(carla.deviceId, carla.publicKeyJwk);
await pairing.sendContactRequest(me, carla.deviceId, { spaceId: "space-1377-haus" });
const anfrage = calls.find((c) => c.url.includes("/contact-request/"));
ok(anfrage?.body?.space_id === "space-1377-haus", "W8 die Anfrage nennt das Haus (space_id)");
ok(outbox.contactOutboxSpaces()[carla.deviceId] === "space-1377-haus", "W8 das Haus steht für die Beobachtungs-Liste bereit");
calls.length = 0;
await pairing.sendContactRequest(me, carla.deviceId);
ok(calls.find((c) => c.url.includes("/contact-request/"))?.body?.space_id === "space-1377-haus",
  "W8 auch die Wiederholung (ohne neue Angabe) nennt das Haus weiter");

// ── W10 ────────────────────────────────────────────────────────────────────
reset();
{
  const verwalterHandy = await makeDevice("Mama-Handy");
  const verwalterPc = await makeDevice("Mama-PC");
  const kindGeraet = await makeDevice("Kind");
  const kontakt = await makeDevice("Kontakt");
  localStorage.setItem("aregoland_identity", JSON.stringify({ ...me, guardians: [verwalterHandy.deviceId] }));
  localStorage.setItem("aregoland_contacts", JSON.stringify([
    { deviceId: kontakt.deviceId, displayName: "Kontakt", publicKeyJwk: kontakt.publicKeyJwk, addedAt: new Date().toISOString() },
  ]));
  localStorage.setItem("aregoland_contact_device_rosters", JSON.stringify({
    [verwalterHandy.deviceId]: {
      devices: [{ deviceId: verwalterPc.deviceId, publicKeyJwk: verwalterPc.publicKeyJwk, isMain: false, updatedAt: "2026-01-01T00:00:00.000Z" }],
      updatedAt: "2026-01-01T00:00:00.000Z",
    },
  }));
  localStorage.setItem(LINKED_KEY, JSON.stringify([{ childId: kindGeraet.deviceId, displayName: "Kind" }]));
  outbox.addContactOutbox({ kind: "contact-request", targetDeviceId: carla.deviceId, spaceId: "space-1377-w10", queuedAt: Date.now() });
  const { watchIds, watchSpaces } = presenceWatchList();
  for (const [name, id] of [["Verwalter (kein Kontakt)", verwalterHandy.deviceId], ["Zweitgerät des Verwalters", verwalterPc.deviceId],
    ["verknüpftes Kind", kindGeraet.deviceId], ["Outbox-Ziel", carla.deviceId], ["Kontakt", kontakt.deviceId]]) {
    ok(watchIds.includes(id), `W10 die Liste nennt: ${name}`);
  }
  ok(watchIds.indexOf(verwalterPc.deviceId) < watchIds.indexOf(kontakt.deviceId), "W10 Familie vor den Kontakten (die 200er-Grenze trifft zuletzt einen Kontakt)");
  ok(watchSpaces[carla.deviceId] === "space-1377-w10", "W10 das Haus des Outbox-Ziels steht dabei");
  localStorage.setItem("aregoland_identity", JSON.stringify(me));
}

// ── W11 ────────────────────────────────────────────────────────────────────
reset();
{
  const basis = Date.now();
  for (let n = 0; n < outbox.contactOutboxTables().max; n++) {
    outbox.addContactOutbox({ kind: "contact-request", targetDeviceId: `w11-${String(n).padStart(3, "0")}`, queuedAt: basis + n });
  }
  const vorher = events.filter((e) => e.type === outbox.CONTACT_OUTBOX_DROPPED).length;
  ok(vorher === 0 && outbox.loadContactOutbox().length === outbox.contactOutboxTables().max,
    `W11 Anker: genau an der Grenze fällt nichts heraus (${vorher} Meldungen, ${outbox.loadContactOutbox().length} Aufträge)`);
  outbox.addContactOutbox({ kind: "contact-request", targetDeviceId: "w11-neu", queuedAt: basis + 999 });
  const gemeldet = events.filter((e) => e.type === outbox.CONTACT_OUTBOX_DROPPED);
  ok(gemeldet.length === 1 && gemeldet[0].detail?.length === 1 && gemeldet[0].detail[0].targetDeviceId === "w11-000",
    "W11 über der Grenze: der älteste Auftrag wird gemeldet, nicht still verworfen");
  ok(outbox.loadContactOutbox().length === outbox.contactOutboxTables().max && jobs("contact-request", "w11-neu").length === 1,
    "W11 … und der neue steht in der Warteschlange");
}

// ── W11b (1874): ein BEENDETER Auftrag geht vor einem laufenden ────────────
//
// Seit ein abgelaufener Auftrag liegen bleibt, kann der Deckel ihn treffen — und
// dann soll er ihn treffen und nicht den aeltesten laufenden. Bei dem ist das
// Versuchen vorbei, beim anderen laeuft es noch.
reset();
{
  const basis = Date.now();
  // Der aelteste Auftrag ist noch am Laufen, ein juengerer ist schon abgelaufen.
  outbox.addContactOutbox({ kind: "contact-request", targetDeviceId: "w11b-alt-laeuft", queuedAt: basis });
  outbox.addContactOutbox({ kind: "contact-request", targetDeviceId: "w11b-beendet", queuedAt: basis - outbox.contactOutboxTables().maxAgeMs - 1000 });
  for (let n = 0; n < outbox.contactOutboxTables().max - 2; n++) {
    outbox.addContactOutbox({ kind: "contact-request", targetDeviceId: `w11b-${String(n).padStart(3, "0")}`, queuedAt: basis + n });
  }
  ok(outbox.loadContactOutbox().length === outbox.contactOutboxTables().max,
    `W11b Anker: der Speicher steht genau an der Grenze (${outbox.loadContactOutbox().length})`);
  events.length = 0;
  outbox.addContactOutbox({ kind: "contact-request", targetDeviceId: "w11b-neu", queuedAt: basis + 999 });
  const gemeldet = events.filter((e) => e.type === outbox.CONTACT_OUTBOX_DROPPED);
  ok(gemeldet.length === 1 && gemeldet[0].detail[0].targetDeviceId === "w11b-beendet",
    "W11b der BEENDETE Auftrag wird verdraengt, nicht der aelteste laufende");
  ok(jobs("contact-request", "w11b-alt-laeuft").length === 1,
    "W11b … der aelteste laufende bleibt — ein beendeter schiebt keinen laufenden hinaus");
  ok(jobs("contact-request", "w11b-neu").length === 1, "W11b … und der neue steht drin");
}

// ── W12 ────────────────────────────────────────────────────────────────────
reset();
{
  antwort = { delivered: null };
  await pairing.sendSymPairing(me, dora.deviceId, dora.publicKeyJwk, false);
  const ohne = jobs("sym-pairing", dora.deviceId)[0]?.ohneAuskunftAt;
  ok(typeof ohne === "number", "W12 delivered:null → der Auftrag merkt sich „ohne Auskunft\"");
  const gezaehlt = () => calls.filter((c) => c.url.includes("/sym-pairing/")).length;
  calls.length = 0;
  // 2955bw: the daily gate holds for a touch account (a software key resends
  // a pairing at every connect, W12b).
  const touchW12 = { ...me, keyType: "android-keystore", keystoreAlias: "w12" };
  pairing.flushContactOutbox(touchW12, ohne + outbox.contactOutboxTables().wakeGapMs - 1000);
  // Fixed wait on purpose: absence check — nothing may go out in this window.
  await new Promise((r) => setTimeout(r, 200));
  ok(gezaehlt() === 0, `W12 Touch-Konto, knapp unter 24 h: beim Verbinden geht er NICHT wieder hinaus (${gezaehlt()})`);
  // 1530p: the sends that MUST happen are awaited up to a deadline, not a fixed
  // 200 ms — under gate load (6 at a time) the send had not gone out yet and this
  // read 0. The „must NOT go out" case above keeps its fixed wait.
  const bisGesendet = async () => { const ende = Date.now() + 5000; while (gezaehlt() < 1 && Date.now() < ende) await new Promise((r) => setTimeout(r, 20)); };
  pairing.flushContactOutbox(me, ohne + outbox.contactOutboxTables().wakeGapMs + 1000);
  await bisGesendet();
  ok(gezaehlt() === 1, `W12 Gegenseite: knapp über 24 h geht er wieder hinaus (${gezaehlt()})`);
  antwort = { delivered: false };
  await pairing.sendSymPairing(me, dora.deviceId, dora.publicKeyJwk, false);
  ok(jobs("sym-pairing", dora.deviceId)[0]?.ohneAuskunftAt === undefined,
    "W12 mit Auskunft (delivered:false) fällt die Marke weg");
  calls.length = 0;
  pairing.flushContactOutbox(me);
  await bisGesendet();
  ok(gezaehlt() === 1, `W12 … und beim nächsten Verbinden geht er sofort wieder hinaus (${gezaehlt()})`);
}

// ── W12b (checklist 4:P18) ─────────────────────────────────────────────────
//
// A contact request without a reason (from a recommendation) to a target that
// is offline: the server gives no presence for the pair, so the drain at the
// sender's own connect is the only retry. A software-key account sends it at
// EVERY connect — under the daily gate the target that came back got nothing
// until the next day. A touch account keeps the gate (456).
reset();
{
  storeLearnedIdentityKey(dora.deviceId, dora.publicKeyJwk);
  antwort = { delivered: null };
  await pairing.sendContactRequest(me, dora.deviceId);
  const ohne = jobs("contact-request", dora.deviceId)[0]?.ohneAuskunftAt;
  ok(typeof ohne === "number", "W12b delivered:null → die Anfrage bleibt mit „ohne Auskunft\" liegen");
  const gezaehlt = () => calls.filter((c) => c.url.includes("/contact-request/")).length;
  const bisGesendet = async () => { const ende = Date.now() + 5000; while (gezaehlt() < 1 && Date.now() < ende) await new Promise((r) => setTimeout(r, 20)); };
  calls.length = 0;
  pairing.flushContactOutbox(me, ohne + 1000);
  await bisGesendet();
  ok(gezaehlt() === 1, `W12b Software-Schlüssel: eine Sekunde später geht die Anfrage beim Verbinden wieder hinaus (${gezaehlt()})`);
  ok(jobs("contact-request", dora.deviceId).length === 1,
    "W12b … und bleibt liegen, bis das Ziel sie abschließt (die Antwort bleibt null)");
  // 2955bw: the reverse leg of a pairing beside it goes out at the next
  // connect as well — before, it stayed under the daily gate and a leg that
  // missed the code owner never arrived.
  await pairing.sendSymPairing(me, dora.deviceId, dora.publicKeyJwk, false);
  const ohnePaar = jobs("sym-pairing", dora.deviceId)[0]?.ohneAuskunftAt;
  ok(typeof ohnePaar === "number", "W12b die Kopplung liegt mit „ohne Auskunft\" da");
  calls.length = 0;
  const paarGezaehlt = () => calls.filter((c) => c.url.includes("/sym-pairing/")).length;
  pairing.flushContactOutbox(me, ohnePaar + 1000);
  { const ende = Date.now() + 5000; while ((paarGezaehlt() < 1 || gezaehlt() < 1) && Date.now() < ende) await new Promise((r) => setTimeout(r, 20)); }
  ok(paarGezaehlt() === 1 && gezaehlt() === 1,
    `W12b Software-Schlüssel: Kopplung und Anfrage gehen beim nächsten Verbinden beide wieder hinaus (${paarGezaehlt()}/${gezaehlt()})`);
  ok(jobs("sym-pairing", dora.deviceId).length === 1,
    "W12b … und die Kopplung bleibt liegen, bis das Ziel sie abschließt");
  // A touch account: the request too stays under the gate.
  calls.length = 0;
  const touchIch = { ...me, keyType: "android-keystore", keystoreAlias: "w12b" };
  pairing.flushContactOutbox(touchIch, ohne + 1000);
  // Fixed wait on purpose: absence check — nothing may go out in this window.
  await new Promise((r) => setTimeout(r, 200));
  ok(gezaehlt() === 0 && paarGezaehlt() === 0,
    `W12b Touch-Konto: Anfrage und Kopplung bleiben unter der Tages-Sperre (${gezaehlt()}/${paarGezaehlt()})`);
}

// ── W14 (429 keeps, the drain is capped) ───────────────────────────────────
reset();
{
  storeLearnedIdentityKey(carla.deviceId, carla.publicKeyJwk);
  antwort = { delivered: null };
  await pairing.sendContactRequest(me, carla.deviceId);
  const vorher = jobs("contact-request", carla.deviceId)[0];
  antwortStatus = 429;
  // 2943: the queued job's next try comes from the outbox (the drain / timed
  // resend) — a deliberate re-send by the person starts a new period instead.
  await pairing.sendContactRequest(me, carla.deviceId, { fromOutbox: true });
  const nach = jobs("contact-request", carla.deviceId)[0];
  ok(!!nach && nach.triesUntil === vorher.triesUntil && nach.queuedAt === vorher.queuedAt && nach.ohneAuskunftAt === vorher.ohneAuskunftAt,
    "W14 429 on a queued request: it stays, deadline and marks unchanged");
  // 2943 (4.36 „kann jederzeit erneut gesendet werden"): the person sending
  // again by hand starts a new period — an expired job would else never go out.
  await new Promise((r) => setTimeout(r, 5));
  await pairing.sendContactRequest(me, carla.deviceId);
  const erneut = jobs("contact-request", carla.deviceId)[0];
  ok(!!erneut && erneut.triesUntil > vorher.triesUntil && erneut.ohneAuskunftAt === undefined,
    "W14b a deliberate re-send starts a new period and clears the marks");
  outbox.removeContactOutbox("contact-request", carla.deviceId);
  await pairing.sendContactRequest(me, carla.deviceId);
  ok(jobs("contact-request", carla.deviceId).length === 1, "W14 429 on a new request: it is queued for the next try");
  await pairing.sendSymPairing(me, bob.deviceId, bob.publicKeyJwk, false);
  ok(jobs("sym-pairing", bob.deviceId).length === 1, "W14 429 on a pairing: it is kept as well");
  antwortStatus = 403;
  await pairing.sendContactRequest(me, carla.deviceId);
  ok(jobs("contact-request", carla.deviceId).length === 0, "W14 anchor: 403 (block / requests_disabled) still closes the request");
  antwortStatus = 202;
}
reset();
{
  // Twelve pending requests (keys learned) and six pairings, a server that
  // allows 10 per minute and endpoint — the drain sends 4 of each, no 429.
  const ziele = [];
  for (let n = 0; n < 12; n++) {
    const d = await makeDevice(`W14-${n}`);
    storeLearnedIdentityKey(d.deviceId, d.publicKeyJwk);
    outbox.addContactOutbox({ kind: "contact-request", targetDeviceId: d.deviceId, queuedAt: Date.now() });
    if (n < 6) outbox.addContactOutbox({ kind: "sym-pairing", targetDeviceId: d.deviceId, recipientPublicKeyJwk: d.publicKeyJwk, queuedAt: Date.now() });
    ziele.push(d);
  }
  antwort = { delivered: null };
  limit = 10;
  const posts = (ep) => calls.filter((c) => c.url.includes(`/${ep}/`)).length;
  pairing.flushContactOutbox(me);
  {
    const bis = Date.now() + 10_000;
    while ((posts("contact-request") < 4 || posts("sym-pairing") < 4) && Date.now() < bis) await new Promise((r) => setTimeout(r, 20));
  }
  // Fixed wait on purpose: absence check — no fifth post may follow.
  await new Promise((r) => setTimeout(r, 300));
  ok(posts("contact-request") === 4, `W14 drain: 4 of 12 requests go out now (${posts("contact-request")})`);
  ok(posts("sym-pairing") === 4, `W14 drain: 4 of 6 pairings go out now — each endpoint has its own count (${posts("sym-pairing")})`);
  ok(outbox.loadContactOutbox().filter((i) => i.kind === "contact-request").length === 12
    && outbox.loadContactOutbox().filter((i) => i.kind === "sym-pairing").length === 6,
    "W14 … and none is lost: all stay queued for the next tick");
  // A second connect within the minute adds nothing over the cap.
  calls.length = 0;
  pairing.flushContactOutbox(me);
  await new Promise((r) => setTimeout(r, 300));
  ok(posts("contact-request") === 0 && posts("sym-pairing") === 0,
    `W14 a reconnect within the minute sends nothing more (${posts("contact-request")}/${posts("sym-pairing")})`);
  // Without the cap the server's limiter would have refused: prove the fake does.
  limit = 0;
  const vorher = jobs("contact-request", ziele[0].deviceId)[0];
  pairing.resetPairingPostsForTests();
  calls.length = 0;
  pairing.flushContactOutbox(me);
  {
    const bis = Date.now() + 10_000;
    while (posts("contact-request") < 4 && Date.now() < bis) await new Promise((r) => setTimeout(r, 20));
  }
  await new Promise((r) => setTimeout(r, 300));
  ok(outbox.loadContactOutbox().filter((i) => i.kind === "contact-request").length === 12
    && jobs("contact-request", ziele[0].deviceId)[0]?.triesUntil === vorher.triesUntil,
    "W14 the drain answered 429 throughout: still all 12 queued, deadline unchanged");
  limit = Infinity;
}

// ── W13 ────────────────────────────────────────────────────────────────────
{
  const t0 = Date.now();
  ok(anfragen.isContactRequestDeclined(eva.deviceId, t0) === false, "W13 Anker: ohne Ablehnung nichts gemerkt");
  anfragen.markContactRequestDeclined(eva.deviceId, t0);
  ok(anfragen.isContactRequestDeclined(eva.deviceId, t0 + anfragen.contactRequestsTables().declinedMs - 1000) === true,
    "W13 knapp unter 30 Tagen: die Ablehnung gilt noch");
  ok(anfragen.isContactRequestDeclined(eva.deviceId, t0 + anfragen.contactRequestsTables().declinedMs + 1000) === false,
    "W13 Gegenseite: knapp über 30 Tagen ist sie vergessen");
  ok(anfragen.isContactRequestDeclined(carla.deviceId, t0) === false, "W13 … und gilt nur für diesen Absender");
  ok(anfragen.contactRequestsTables().declinedMs >= outbox.contactOutboxTables().maxAgeMs,
    "W13 das Gedächtnis hält mindestens so lange, wie der Absender die Anfrage hält");
}

// ── W15 ────────────────────────────────────────────────────────────────────
reset();
{
  const kontakt = await makeDevice("Kontakt W15");
  localStorage.setItem("aregoland_contacts", JSON.stringify([
    { deviceId: kontakt.deviceId, displayName: "Kontakt", publicKeyJwk: kontakt.publicKeyJwk, addedAt: new Date().toISOString() },
  ]));
  const vorher = presenceWatchList();
  ok(!vorher.watchIds.includes(carla.deviceId), "W15 Anker: ohne Nennung steht das Mitglied nicht auf der Liste");
  const feuerVorher = events.filter((e) => e.type === houseWatch.HOUSE_MEMBER_WATCH_CHANGED).length;
  houseWatch.setHouseMemberWatch("space-cloud:space-2802", () => ({ [carla.deviceId]: "space-2802" }));
  ok(events.filter((e) => e.type === houseWatch.HOUSE_MEMBER_WATCH_CHANGED).length === feuerVorher + 1,
    "W15 das Nennen löst ein neues update_presence aus (Ereignis)");
  const { watchIds, watchSpaces } = presenceWatchList();
  ok(watchIds.includes(carla.deviceId), "W15 das Haus-Mitglied (kein Kontakt) steht auf der Liste");
  ok(watchSpaces[carla.deviceId] === "space-2802", "W15 … mit seinem Haus als Grund");
  ok(watchIds.indexOf(carla.deviceId) < watchIds.indexOf(kontakt.deviceId), "W15 … vor den Kontakten");
  houseWatch.setHouseMemberWatch("space-cloud:viele", () => Object.fromEntries(
    Array.from({ length: 300 }, (_, n) => [`w15-${n}`, "space-viele"])));
  const gross = presenceWatchList().watchIds.filter((id) => id.startsWith("w15-")).length;
  ok(gross <= houseWatch.HOUSE_MEMBER_WATCH_MAX && presenceWatchList().watchIds.includes(kontakt.deviceId),
    `W15 ein großes Haus nimmt höchstens ${houseWatch.HOUSE_MEMBER_WATCH_MAX} Plätze (${gross}), der Kontakt bleibt`);
  houseWatch.setHouseMemberWatch("space-cloud:viele", null);
  houseWatch.setHouseMemberWatch("space-cloud:space-2802", null);
  const nachher = presenceWatchList();
  ok(!nachher.watchIds.includes(carla.deviceId) && !nachher.watchSpaces[carla.deviceId],
    "W15 Gegenseite: zurückgenommen ist es wieder weg");
}

// ── W16 (3322b) ────────────────────────────────────────────────────────────
{
  reset();
  antwort = { delivered: true };
  const owner = await makeDevice("Owner");
  const fremd = await makeDevice("Fremd");
  localStorage.setItem("aregoland_contacts", JSON.stringify([
    { deviceId: owner.deviceId, displayName: "Owner", publicKeyJwk: owner.publicKeyJwk, addedAt: new Date().toISOString() },
  ]));
  const r = await pairing.sendContactRequest(me, owner.deviceId);
  const post = calls.find((c) => c.url.includes(`/contact-request/${owner.deviceId}`));
  ok(r.ok && !!post, "W16 a saved contact without a learned key: the request is posted at once");
  ok(typeof post?.body?.sealed === "string" && post.body.sealed.length > 0, "W16 … sealed with the saved key");
  ok(jobs("contact-request", owner.deviceId).length === 0, "W16 … and closed (delivered:true)");
  calls.length = 0;
  await pairing.sendContactRequest(me, fremd.deviceId);
  ok(!calls.some((c) => c.url.includes("/contact-request/")) && jobs("contact-request", fremd.deviceId).length === 1,
    "W16 counter-check: no key anywhere → nothing posted, the request waits");
}

// ── W17 (3347j) ────────────────────────────────────────────────────────────
for (const [label, keyOf] of [["{}", () => ({})], ["another device's key", (other) => other.publicKeyJwk]]) {
  reset();
  antwort = { delivered: true };
  const owner = await makeDevice("Owner");
  const other = await makeDevice("Other");
  localStorage.setItem("aregoland_contacts", JSON.stringify([
    { deviceId: owner.deviceId, displayName: "Owner", publicKeyJwk: keyOf(other), addedAt: new Date().toISOString() },
  ]));
  const r = await pairing.sendContactRequest(me, owner.deviceId);
  ok(r.ok && !calls.some((c) => c.url.includes(`/contact-request/${owner.deviceId}`)) && jobs("contact-request", owner.deviceId).length === 1,
    `W17 a saved key that does not certify the id (${label}): nothing posted, the request waits`);
}

// ── W18 (3711; a passkey since 3712) ───────────────────────────────────────
reset();
const posted = (target) => calls.filter((c) => c.url.includes(`/contact-request/${target}`)).length;
const bisGesendet = async (target) => { const ende = Date.now() + 5000; while (posted(target) < 1 && Date.now() < ende) await new Promise((r) => setTimeout(r, 20)); };
{
  antwort = { delivered: true };
  // The passkey stands in through WebAuthn: the server is played, nobody checks
  // the assertion here.
  globalThis.PublicKeyCredential = class PublicKeyCredential {};
  navigator.credentials = {
    create: async () => null,
    get: async () => ({ response: { signature: new Uint8Array(64).buffer, authenticatorData: new Uint8Array(37).buffer, clientDataJSON: new Uint8Array(8).buffer } }),
  };
  const { privateKeyJwk: _soft, ...hardware } = me;
  const touch = { ...hardware, keyType: "webauthn", credentialId: "dzE4" };
  const neu = await makeDevice("Neu");
  await pairing.sendContactRequest(touch, neu.deviceId);
  ok(posted(neu.deviceId) === 0 && jobs("contact-request", neu.deviceId).length === 1,
    "W18 touch account, no key yet: the request waits in the outbox");
  // The presence answer came without the key: the mark stays for the next one.
  pairing.onContactTargetOnline(touch, neu.deviceId);
  await new Promise((r) => setTimeout(r, 200));
  ok(posted(neu.deviceId) === 0, "W18 an answer without the key sends nothing");
  storeLearnedIdentityKey(neu.deviceId, neu.publicKeyJwk);
  pairing.onContactTargetOnline(touch, neu.deviceId);
  await bisGesendet(neu.deviceId);
  ok(posted(neu.deviceId) === 1, `W18 the key of its own send arrives: the request goes out (${posted(neu.deviceId)})`);
  ok(jobs("contact-request", neu.deviceId).length === 0, "W18 … and is closed (delivered:true)");

  // Counter-check: the key comes only after the window.
  const spaet = await makeDevice("Spaet");
  await pairing.sendContactRequest(touch, spaet.deviceId);
  storeLearnedIdentityKey(spaet.deviceId, spaet.publicKeyJwk);
  pairing.onContactTargetOnline(touch, spaet.deviceId, Date.now() + pairing.askedForKeyMs());
  // Fixed wait on purpose: absence check — nothing may go out in this window.
  await new Promise((r) => setTimeout(r, 200));
  ok(posted(spaet.deviceId) === 0 && jobs("contact-request", spaet.deviceId).length === 1,
    "W18 counter-check: a key after the window — the touch account waits for its own connect (456)");

  // Counter-check: a request that only came from the outbox (a drain) is no own send.
  const alt = await makeDevice("Alt");
  await pairing.sendContactRequest(touch, alt.deviceId, { fromOutbox: true });
  storeLearnedIdentityKey(alt.deviceId, alt.publicKeyJwk);
  await pairing.sendSymPairing(touch, alt.deviceId, null, false);
  calls.length = 0;
  pairing.onContactTargetOnline(touch, alt.deviceId);
  await new Promise((r) => setTimeout(r, 200));
  ok(calls.length === 0, `W18 counter-check: an outbox request and a pairing do not go out when the target turns up (${calls.length})`);
}

// ── W19 (3712) the Android Keystore signs silently, and waits out a lock ───
reset();
{
  antwort = { delivered: true };
  // The Keystore stands in through Tauri's IPC: it signs with my software key,
  // as the phone's hardware key would (raw P1363, standard Base64) — or, on a
  // locked phone, refuses with the shell's one word.
  let gesperrt = false;
  globalThis.__TAURI_INTERNALS__ = {
    transformCallback: () => 1,
    invoke: async (cmd, args) => {
      if (cmd === "plugin:aregolandnative|shell_info") return { platform: "android" };
      if (cmd === "plugin:aregolandnative|sign_with_hardware_key") {
        if (gesperrt) throw "device_locked";
        const key = await crypto.subtle.importKey("jwk", me.privateKeyJwk, KEY_ALGO, false, ["sign"]);
        const data = Uint8Array.from(atob(args.dataB64.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
        const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, data);
        return { signatureBase64: btoa(String.fromCharCode(...new Uint8Array(sig))) };
      }
      return null;
    },
  };
  await (await import("../src/app/lib/native/bridge.ts")).initNativeBridge();
  const { privateKeyJwk: _soft, ...hardware } = me;
  const ks = { ...hardware, keyType: "android-keystore", keystoreAlias: "w19" };

  // The key comes long after the own send: a silent key delivers anyway (no 456 gate).
  const fern = await makeDevice("Fern");
  await pairing.sendContactRequest(ks, fern.deviceId);
  storeLearnedIdentityKey(fern.deviceId, fern.publicKeyJwk);
  pairing.onContactTargetOnline(ks, fern.deviceId, Date.now() + 10 * pairing.askedForKeyMs());
  await bisGesendet(fern.deviceId);
  ok(posted(fern.deviceId) === 1 && jobs("contact-request", fern.deviceId).length === 0,
    `W19 Keystore: the request goes out whenever the target turns up (${posted(fern.deviceId)})`);
  ok(!(await import("../src/app/auth/identity.ts")).requiresTouchToSign(ks),
    "W19 Keystore is no touch account");

  // Locked phone: the signature fails, nothing goes out, the job stays — no throw.
  const nacht = await makeDevice("Nacht");
  storeLearnedIdentityKey(nacht.deviceId, nacht.publicKeyJwk);
  gesperrt = true;
  let warf = false;
  try { await pairing.sendContactRequest(ks, nacht.deviceId); } catch { warf = true; }
  ok(!warf && posted(nacht.deviceId) === 0 && jobs("contact-request", nacht.deviceId).length === 1,
    `W19 locked phone: nothing posted, the request waits in the outbox, no throw (${posted(nacht.deviceId)}, ${warf})`);
  // Unlocked: the next turn-up (the unlock reconnects the lines) delivers it.
  gesperrt = false;
  pairing.onContactTargetOnline(ks, nacht.deviceId);
  await bisGesendet(nacht.deviceId);
  ok(posted(nacht.deviceId) === 1 && jobs("contact-request", nacht.deviceId).length === 0,
    `W19 after the unlock the waiting request goes out and closes (${posted(nacht.deviceId)})`);
  // Counter-check: the same lock seen through the shell's word.
  const { isDeviceLockedSignError } = await import("../src/app/auth/sign-unlock.ts");
  ok(isDeviceLockedSignError("device_locked") && isDeviceLockedSignError(new Error("x: device_locked"))
    && !isDeviceLockedSignError(new Error("alias_not_found")), "W19 the lock is told apart from another failure");
}

console.log(failed === 0 ? "\nAlle Pruefungen gruen" : `\n${failed} Pruefung(en) rot`);
process.exit(failed === 0 ? 0 : 1);
