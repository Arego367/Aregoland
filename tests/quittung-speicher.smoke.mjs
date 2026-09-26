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
  const echt = receiptFromHistory(KREIS, "k-20kb");
  ok("das Ja des Verlaufs geht durch", (await settleStoredReceipt(echt)).filed === "yes");
  ok("`FILED` geht NICHT durch", (await settleStoredReceipt(FILED)).filed === "not-yet");
  ok("ein Literal `{ filed: \"yes\" }` geht NICHT durch", (await settleStoredReceipt({ filed: "yes" })).filed === "not-yet");
  ok("eine Kopie des echten Ja geht NICHT durch", (await settleStoredReceipt({ ...echt })).filed === "not-yet");
}

// Am echten Manager: angemeldet wie die App (`onMessage`/`onGroupMessage`),
// geprüft an der echten `ackWhenFiled` — gezählt wird, was als Quittung
// hinausginge.
{
  const { P2PManager } = await import("../src/app/lib/p2p-manager.ts");
  const m = Object.create(P2PManager.prototype);
  const quittungen = [];
  m.issueReceipt = async (roomId, ids) => { quittungen.push(ids[0]); };
  const lauf = async (cb, name, id) => {
    m.onMessage(cb);
    m.onGroupMessage(cb);
    m.ackWhenFiled(PAIR, [`${id}-1`], m.messageCb(PAIR, { senderMsgId: id }), "message-ack");
    m.ackWhenFiled(PAIR, [`${id}-g`], m.groupMessageCb(PAIR, { senderMsgId: id, groupId: KREIS }), "message-ack");
    await new Promise((r) => setTimeout(r, 20));
    return [`${id}-1`, `${id}-g`].filter((q) => quittungen.includes(q)).length;
  };
  ok("ein Handler, der `FILED` behauptet: 1:1 und Kreis — KEINE Quittung",
     (await lauf(async () => FILED, "filed", "q-filed")) === 0);
  ok("ein Handler, der ein Literal behauptet: KEINE Quittung",
     (await lauf(async () => ({ filed: "yes" }), "literal", "q-lit")) === 0);
  ok("ein Handler, dessen Schreiben scheitert (voller Speicher): KEINE Quittung",
     (await lauf(async (_r, x) => {
       quotaLimit = 0;
       const v = verdictOf(x.groupId ?? PAIR, [...loadHistory(x.groupId ?? PAIR), msg(x.senderMsgId + "-voll")], x.senderMsgId + "-voll");
       quotaLimit = Infinity;
       return v;
     }, "voll", "q-voll")) === 0);
  ok("Gegenprobe: ein Handler, der wirklich speichert — 1:1 und Kreis quittiert",
     (await lauf(async (_r, x) => verdictOf(x.groupId ?? PAIR, [...loadHistory(x.groupId ?? PAIR), msg(x.senderMsgId)], x.senderMsgId), "echt", "q-echt")) === 2);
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
