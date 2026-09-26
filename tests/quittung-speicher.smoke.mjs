// Deckblatt 2013 — keine Quittung für eine Nachricht, die der Empfänger nicht
// gespeichert hat.
//
// DER BEFUND (1976b, am echten Draht mit dem echten Empfangs-Handler): der
// Speicher des Empfängers voll, ein Kreis-Text von 20 KB — `saveHistory`
// vermerkt „unsaved", der Handler sagt trotzdem `yes`, eine Quittung geht
// hinaus, der Absender räumt seine Warteschlange, und die Nachricht liegt
// nirgends mehr. `saveHistory` gab `void` zurück; jedes `return FILED` dahinter
// behauptete einen Schreibvorgang, den niemand geprüft hatte.
//
// WAS HIER FESTSTEHT:
//  1) `saveHistory` meldet, was wirklich steht — für jeden Weg ins Nichts:
//     voller Speicher, ein Raum, den `isStorableRoom` ablehnt, ein Kürzen, das
//     gerade die neue Nachricht verworfen hat. Und die Gegenrichtung: steht sie,
//     ist die Quittung fällig (ein unnötiges Nachsenden schickte bei einer
//     Kreis-Datei das ganze Foto noch einmal, je Mitglied).
//  2) Das `yes` eines Chat-Zweigs zählt nur, wenn der Verlauf es ausgestellt
//     hat. `FILED`, ein Literal, eine Kopie — am Manager angemeldet, geht dafür
//     KEINE Quittung hinaus. Gefahren wird die echte Anmeldung (`onMessage`,
//     `onGroupMessage`) und die echte `ackWhenFiled` des Managers.
//  3) Die beiden echten Chat-Zweige (`use-p2p-handlers.ts`) geben kein `FILED`
//     mehr zurück, und der Übersetzer würde eines ablehnen (`HistoryVerdict`).
//
// Lauf:  npx tsx tests/quittung-speicher.smoke.mjs

import { readFileSync } from "node:fs";

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? "✓ " : "✗ ") + label);
  if (!cond) failed++;
};

// localStorage mit echtem Kontingent — `setItem` wirft über der Grenze
// (derselbe Eigenbau wie in `chat-history-quota.smoke.mjs`).
let quotaLimit = Infinity;
globalThis.localStorage = new Proxy({}, {
  get(t, k) {
    if (k === "getItem") return (key) => (key in t ? t[key] : null);
    if (k === "setItem") return (key, v) => {
      const others = Object.keys(t).reduce((s, kk) => (kk === key ? s : s + kk.length + t[kk].length), 0);
      if (others + key.length + String(v).length > quotaLimit) {
        const err = new Error("quota");
        err.name = "QuotaExceededError";
        throw err;
      }
      t[key] = String(v);
    };
    if (k === "removeItem") return (key) => { delete t[key]; };
    if (k === "length") return Object.keys(t).length;
    if (k === "key") return (i) => Object.keys(t)[i] ?? null;
    throw new Error(`localStorage stand-in has no ${String(k)}`);
  },
});
globalThis.window = {
  dispatchEvent: () => true,
  addEventListener: () => {},
  removeEventListener: () => {},
  location: { protocol: "https:", host: "localhost", origin: "https://localhost" },
};
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };

const { saveHistory, loadHistory, clearHistory, receiptFromWrite, receiptFromHistory } =
  await import("../src/app/lib/chats.ts");
const { FILED, receiptIsDue, settleStoredReceipt, claimStoredYesIssuer } =
  await import("../src/app/lib/receipt-verdict.ts");
const { loadChatStorageState } = await import("../src/app/lib/chat-storage-state.ts");

const msg = (id, text = "hallo") => ({
  id, text, sender: "them", timestamp: "12:00", status: "delivered", type: "text",
});
const verdictOf = (roomId, history, id) => receiptFromWrite(saveHistory(roomId, history), id);

// ── 1) Der Schreibvorgang sagt, was steht ──────────────────────────────────

const PAIR = "a:b";
const KREIS = "group-2013";

// Gegenrichtung zuerst: mit Platz steht sie — und die Quittung ist fällig.
quotaLimit = Infinity;
{
  const v = verdictOf(PAIR, [msg("p1")], "p1");
  ok("mit Platz: gespeichert → `yes`, die Quittung geht", v.filed === "yes" && receiptIsDue(v));
  const w = verdictOf(KREIS, [msg("k1")], "k1");
  ok("mit Platz, Kreis: gespeichert → `yes`, die Quittung geht", w.filed === "yes" && receiptIsDue(w));
}

// Der gemessene Fall: der Speicher bis auf 64 Bytes voll, ein Kreis-Text von
// 20 KB. `saveHistory` findet nichts mehr zu kürzen und vermerkt „unsaved".
{
  clearHistory(KREIS);
  const fueller = "x".repeat(40_000);
  localStorage.setItem("fremder-topf", fueller);
  const belegt = "fremder-topf".length + fueller.length;
  quotaLimit = belegt + 64;
  const gross = msg("k-20kb", "y".repeat(20_000));
  const write = saveHistory(KREIS, [gross]);
  const v = receiptFromWrite(write, "k-20kb");
  ok(`voller Speicher: der Schreibvorgang sagt „unsaved“ (${write.outcome})`, write.outcome === "unsaved");
  ok("…der Hinweis über dem Verlauf steht wie bisher", loadChatStorageState(KREIS) === "unsaved");
  ok("…es liegt nichts im Verlauf", loadHistory(KREIS).length === 0);
  ok(`…und das Urteil ist „not-yet“: KEINE Quittung (${v.filed})`, v.filed === "not-yet" && !receiptIsDue(v));
  ok("…mit einem Satz, der den vollen Speicher nennt", v.filed !== "yes" && v.why.includes("voll"));

  // Das Nachsenden, sobald wieder Platz ist: jetzt steht sie, jetzt quittiert.
  localStorage.removeItem("fremder-topf");
  quotaLimit = Infinity;
  const nochmal = verdictOf(KREIS, [...loadHistory(KREIS), gross], "k-20kb");
  ok("das Nachsenden mit Platz: gespeichert → `yes`", nochmal.filed === "yes" && loadHistory(KREIS).length === 1);
}

// Ein Raum, den `isStorableRoom` ablehnt.
{
  const write = saveHistory("krumm", [msg("z1")]);
  const v = receiptFromWrite(write, "z1");
  ok(`nicht speicherbarer Raum: „${write.outcome}“, KEINE Quittung`, write.outcome === "not-storable" && !receiptIsDue(v));
}

// Das Kürzen verwirft gerade die neue Nachricht: sie steht nicht am Ende des
// Verlaufs (ein Aufrufer, der die neue vorn einreiht) — der jüngste Teil passt,
// sie ist nicht dabei.
{
  clearHistory(PAIR);
  quotaLimit = Infinity;
  const alt = Array.from({ length: 40 }, (_, i) => msg(`alt${i}`, "a".repeat(200)));
  const neu = msg("neu", "n".repeat(200));
  const schluessel = "aregoland_msg_" + PAIR;
  let andere = 0;
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k !== schluessel) andere += k.length + localStorage.getItem(k).length;
  }
  quotaLimit = andere + schluessel.length + JSON.stringify(alt.slice(-20)).length + 10;
  const write = saveHistory(PAIR, [neu, ...alt]);
  const v = receiptFromWrite(write, "neu");
  ok(`gekürzt: der Schreibvorgang sagt „trimmed“ (${write.outcome})`, write.outcome === "trimmed");
  ok("…die neue Nachricht steht nicht darin", !loadHistory(PAIR).some((m) => m.id === "neu"));
  ok("…und das Urteil ist „not-yet“: KEINE Quittung", v.filed === "not-yet");
  // Gegenprobe: gekürzt, aber die neue ist dabei → Quittung.
  const neu2 = msg("neu2", "n".repeat(200));
  const write2 = saveHistory(PAIR, [...alt, neu2]);
  const v2 = receiptFromWrite(write2, "neu2");
  ok(`Gegenprobe: gekürzt, die neue steht → \`yes\` (${write2.outcome})`, write2.outcome === "trimmed" && v2.filed === "yes");
  quotaLimit = Infinity;
}

// Das Doppel fragt den Verlauf, nicht die Erinnerung.
{
  ok("Doppel, das dasteht → `yes`", receiptFromHistory(KREIS, "k-20kb").filed === "yes");
  ok("Doppel, das nicht (mehr) dasteht → `not-yet`", receiptFromHistory(KREIS, "weg").filed === "not-yet");
}

// ── 2) Nur das Ja des Verlaufs trägt eine Quittung ──────────────────────────

ok("es gibt genau einen Aussteller des Speicher-Ja (der Verlauf hat ihn)", (() => {
  try { claimStoredYesIssuer(); return false; } catch { return true; }
})());

{
  const nachKreis = { id: "k-20kb", roomMatches: (r) => r === KREIS };
  ok("das Ja des Verlaufs geht durch — für seine Kennung in seinem Verlauf",
     (await settleStoredReceipt(receiptFromHistory(KREIS, "k-20kb"), nachKreis)).filed === "yes");
  ok("`FILED` geht NICHT durch", (await settleStoredReceipt(FILED, nachKreis)).filed === "not-yet");
  ok("ein Literal `{ filed: \"yes\" }` geht NICHT durch", (await settleStoredReceipt({ filed: "yes" }, nachKreis)).filed === "not-yet");
  ok("eine Kopie des echten Ja geht NICHT durch",
     (await settleStoredReceipt({ ...receiptFromHistory(KREIS, "k-20kb") }, nachKreis)).filed === "not-yet");
  // 2013o: das Ja ist gebunden und gilt einmal.
  ok("ein Ja für eine ANDERE Kennung geht NICHT durch",
     (await settleStoredReceipt(receiptFromHistory(KREIS, "k-20kb"), { id: "etwas-anderes", roomMatches: () => true })).filed === "not-yet");
  ok("ein Ja für einen ANDEREN Verlauf geht NICHT durch",
     (await settleStoredReceipt(receiptFromHistory(KREIS, "k-20kb"), { id: "k-20kb", roomMatches: (r) => r === PAIR })).filed === "not-yet");
  const einmal = receiptFromHistory(KREIS, "k-20kb");
  await settleStoredReceipt(einmal, nachKreis);
  ok("dasselbe Ja ein zweites Mal geht NICHT durch", (await settleStoredReceipt(einmal, nachKreis)).filed === "not-yet");
  ok("ein von Hand gebauter Schreibvorgang bekommt kein Ja",
     receiptFromWrite({ outcome: "written", roomId: KREIS, holds: () => true }, "k-20kb").filed === "not-yet");
}

// Am echten Manager: angemeldet wie die App (`onMessage`/`onGroupMessage`),
// geprüft an der echten `ackWhenFiled` — gezählt wird, was als Quittung
// hinausginge. Quittiert wird wie im echten Empfang auf die Kennung des
// Pakets (`senderMsgId`); je Lauf ein 1:1- und ein Kreis-Paket.
{
  const { P2PManager } = await import("../src/app/lib/p2p-manager.ts");
  const m = Object.create(P2PManager.prototype);
  const quittungen = [];
  m.issueReceipt = async (roomId, ids) => { quittungen.push(...ids); };
  const zaehle = (id) => quittungen.filter((q) => q === id).length;
  // `quittiert`: the case expects both receipts — wait until each packet got a new
  // one, not a fixed 20 ms: under gate load the clock lost (2585). Otherwise:
  const lauf = async (cb, id, { quittiert = false } = {}) => {
    const vorher = { p: zaehle(`${id}-p`), k: zaehle(`${id}-k`) };
    m.onMessage(cb);
    m.onGroupMessage(cb);
    m.ackWhenFiled(PAIR, [`${id}-p`], m.messageCb(PAIR, { senderMsgId: `${id}-p` }), "message-ack");
    m.ackWhenFiled(PAIR, [`${id}-k`], m.groupMessageCb(PAIR, { senderMsgId: `${id}-k`, groupId: KREIS }), "message-ack");
    if (quittiert) {
      const bis = Date.now() + 10_000;
      while (!(zaehle(`${id}-p`) > vorher.p && zaehle(`${id}-k`) > vorher.k) && Date.now() < bis) {
        await new Promise((r) => setTimeout(r, 10));
      }
    } else {
      // Fixed wait on purpose: absence check — no receipt may go out in this window.
      await new Promise((r) => setTimeout(r, 20));
    }
    return zaehle(`${id}-p`) + zaehle(`${id}-k`);
  };
  const raumVon = (x) => x.groupId ?? PAIR;
  const speichere = (x, id = x.senderMsgId) => verdictOf(raumVon(x), [...loadHistory(raumVon(x)), msg(id)], id);
  // Eine ältere Nachricht, die in beiden Verläufen liegt — vor jedem Fall, der
  // sie braucht, neu gelegt (ein Lauf mit vollem Speicher kann sie verdrängen).
  const legeAlt = () => {
    quotaLimit = Infinity;
    for (const r of [PAIR, KREIS]) {
      if (!loadHistory(r).some((x) => x.id === "alt")) verdictOf(r, [...loadHistory(r), msg("alt")], "alt");
    }
    return loadHistory(PAIR).some((x) => x.id === "alt") && loadHistory(KREIS).some((x) => x.id === "alt");
  };

  ok("ein Handler, der `FILED` behauptet: 1:1 und Kreis — KEINE Quittung",
     (await lauf(async () => FILED, "q-filed")) === 0);
  ok("ein Handler, der ein Literal behauptet: KEINE Quittung",
     (await lauf(async () => ({ filed: "yes" }), "q-lit")) === 0);
  ok("ein Handler, dessen Schreiben scheitert (voller Speicher): KEINE Quittung",
     (await lauf(async (_r, x) => {
       quotaLimit = 0;
       const v = speichere(x);
       quotaLimit = Infinity;
       return v;
     }, "q-voll")) === 0);
  // Die drei Fälle des Prüfers (2013m) — jeder speichert NICHTS.
  ok("die ältere Nachricht liegt in beiden Verläufen (sonst prüften A und B nichts)", legeAlt());
  ok("Fall A (2013m): das Ja einer ÄLTEREN gespeicherten Kennung — KEINE Quittung",
     (await lauf(async (_r, x) => receiptFromHistory(raumVon(x), "alt"), "q-a")) === 0);
  legeAlt();
  const zwischengespeichert = { p: receiptFromHistory(PAIR, "alt"), k: receiptFromHistory(KREIS, "alt") };
  ok("Fall B (2013m): EIN zwischengespeichertes echtes Ja für jedes Paket — KEINE Quittung",
     (await lauf(async (_r, x) => (x.groupId ? zwischengespeichert.k : zwischengespeichert.p), "q-b")) === 0);
  ok("Fall C (2013m): in den vollen Speicher geschrieben, das Ergebnis übergangen, das Ja eines früheren Schreibens — KEINE Quittung",
     (await lauf(async (_r, x) => {
       const frueher = speichere(x, `${x.senderMsgId}-frueher`);
       quotaLimit = 0;
       saveHistory(raumVon(x), [...loadHistory(raumVon(x)), msg(x.senderMsgId)]);
       quotaLimit = Infinity;
       return frueher;
     }, "q-c")) === 0);
  // Zwei weitere Wege, auf denen ein Ja für etwas bürgen könnte, für das es nicht ausgestellt ist.
  ok("Fall D: die richtige Kennung in einem FREMDEN Verlauf gespeichert — KEINE Quittung",
     (await lauf(async (_r, x) => verdictOf("c:d", [...loadHistory("c:d"), msg(x.senderMsgId)], x.senderMsgId), "q-d")) === 0);
  ok("Fall E: ein von Hand gebauter Schreibvorgang — KEINE Quittung",
     (await lauf(async (_r, x) => receiptFromWrite({ outcome: "written", roomId: raumVon(x), holds: () => true }, x.senderMsgId), "q-e")) === 0);
  // Die Gegenprobe: wer wirklich speichert, bekommt seine Quittung — 1:1 und Kreis.
  ok("Gegenprobe: ein Handler, der wirklich speichert — 1:1 und Kreis quittiert",
     (await lauf(async (_r, x) => speichere(x), "q-echt", { quittiert: true })) === 2);
  ok("Gegenprobe: das Doppel (liegt schon da) quittiert ebenfalls",
     (await lauf(async (_r, x) => receiptFromHistory(raumVon(x), x.senderMsgId), "q-echt", { quittiert: true })) === 4);

  // Die Tür quittiert nur, wofür das Ja bürgt — auch wenn das Paket mehrere Kennungen trüge.
  ok("…vor dem Tür-Fall liegt die ältere Nachricht wieder", legeAlt());
  const vorher = quittungen.length;
  m.ackWhenFiled(PAIR, ["fremd-1", "alt"], Promise.resolve(receiptFromHistory(PAIR, "alt")), "message-ack");
  // Waits on the receipt going out, not a fixed 20 ms: under gate load the clock lost (2585).
  const bisTuer = Date.now() + 10_000;
  while (quittungen.length === vorher && Date.now() < bisTuer) await new Promise((r) => setTimeout(r, 10));
  // Fixed wait on purpose: absence check — no receipt for "fremd-1" may follow in this window.
  await new Promise((r) => setTimeout(r, 20));
  const raus = quittungen.slice(vorher);
  ok(`die Tür quittiert nur die Kennung, für die das Ja bürgt (${JSON.stringify(raus)})`,
     raus.length === 1 && raus[0] === "alt");
}

// ── 3) Die echten Zweige ───────────────────────────────────────────────────

{
  const src = readFileSync(new URL("../src/app/hooks/use-p2p-handlers.ts", import.meta.url), "utf8");
  const zweig = (start) => {
    const a = src.indexOf(start);
    if (a < 0) return "";
    const b = src.indexOf("\n    });\n", a);
    return src.slice(a, b);
  };
  for (const [name, start] of [["1:1", "manager.onMessage(async"], ["Kreis", "manager.onGroupMessage(async"]]) {
    const body = zweig(start);
    ok(`${name}-Zweig gefunden`, body.length > 1000);
    ok(`${name}-Zweig: kein \`return FILED\` mehr`, !body.includes("return FILED"));
    ok(`${name}-Zweig: jedes saveHistory geht in receiptFromWrite`,
       (body.match(/saveHistory\(/g) ?? []).length === (body.match(/receiptFromWrite\(saveHistory\(/g) ?? []).length &&
       (body.match(/saveHistory\(/g) ?? []).length > 0);
  }
}

console.log(failed ? `\n${failed} Fehler` : "\nAlle Pruefungen gruen");
process.exit(failed ? 1 : 0);
