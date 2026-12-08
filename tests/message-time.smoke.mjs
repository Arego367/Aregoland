// Smoke-Test für die Sendezeit einer 1:1-Nachricht (src/app/lib/message-time.ts,
// 4 People Module.md — Zustellung im Chat).
//
// Abgesichert:
//   • `readSentAt` nimmt nur eine endliche, positive Zahl — fehlt das Feld
//     (alter Client) oder steht Müll darin, gilt die Ankunftszeit.
//   • `clampSentAt`: nie später als das eigene Jetzt, nie früher als die
//     vorige Nachricht im Chat; die Obergrenze gewinnt.
//   • `lastShownAt` liest die Untergrenze nur aus dem LETZTEN Eintrag.
//   • Der Draht: `send()` und `sendTaskDiscussion()` legen `at` in das
//     `msg`-Paket, der Empfang reicht es als `sentAt` weiter; die Nachsende-
//     Wege (Outbox-Flush, Delta) schicken die URSPRÜNGLICHE Zeit.
//   • Kreis-Text (`group_msg`) und Dateien/Sprachnachrichten (`file_start`,
//     `group_file_start`; die Stücke nicht) tragen dasselbe `at`; der Empfang
//     reicht es durch, der Kreis-Empfang klemmt wie das 1:1; die geparkten
//     Einträge (Text-Outbox, Datei-Queue) behalten die ursprüngliche Zeit.
//   • Die Menschen-Zeile zeigt das `at` der Nachricht, nie vor ihrem eigenen
//     letzten Stand; ohne `at` die Ankunft wie bisher.
//
// Läuft als:  npx tsx tests/message-time.smoke.mjs

import { readFileSync } from "node:fs";
import { readSentAt, clampSentAt, lastShownAt, placeReceived, insertReceived, BURST_WINDOW_MS } from "../src/app/lib/message-time.ts";

let pass = 0;
let fail = 0;
const ok = (cond, name) => {
  if (cond) pass++;
  else { fail++; console.error(`  FAIL: ${name}`); }
};
const eq = (a, b, name) => ok(a === b, `${name}: ${JSON.stringify(a)} !== ${JSON.stringify(b)}`);

// ── readSentAt ────────────────────────────────────────────────────────────────
eq(readSentAt(1_700_000_000_000), 1_700_000_000_000, "Zahl gilt");
eq(readSentAt(1_700_000_000_000.7), 1_700_000_000_000, "Bruchteil abgeschnitten");
eq(readSentAt(undefined), null, "fehlt → null");
eq(readSentAt("1700000000000"), null, "Text → null");
eq(readSentAt(NaN), null, "NaN → null");
eq(readSentAt(Infinity), null, "Infinity → null");
eq(readSentAt(0), null, "0 → null");
eq(readSentAt(-5), null, "negativ → null");
eq(readSentAt(null), null, "null → null");

// ── clampSentAt ───────────────────────────────────────────────────────────────
const now = 1_800_000_000_000;
const hour = 3_600_000;
eq(clampSentAt(null, now, null), now, "ohne Sendezeit → Ankunft");
eq(clampSentAt(undefined, now, now - hour), now, "ohne Sendezeit, mit Untergrenze → Ankunft");
eq(clampSentAt(now - 3 * hour, now, null), now - 3 * hour, "verspätet → Sendezeit");
eq(clampSentAt(now - 3 * hour, now, now - 5 * hour), now - 3 * hour, "Untergrenze darunter → Sendezeit");
eq(clampSentAt(now + hour, now, null), now, "Zukunft → jetzt");
eq(clampSentAt(now - 3 * hour, now, now - hour), now - hour, "vor der vorigen Nachricht → deren Zeit");
eq(clampSentAt(now - 3 * hour, now, now + hour), now, "vorige Nachricht in der Zukunft → jetzt (Obergrenze gewinnt)");
eq(clampSentAt(now - hour, now, NaN), now - hour, "kaputte Untergrenze zählt nicht");
// Review 2952jb (3): with no floor, a wrong sender clock must not show 01:00.
eq(clampSentAt(1, now, null), now, "Uhr auf 1970, leerer Chat → Ankunft");
eq(clampSentAt(now - 9 * 24 * hour, now, null), now, "älter als jede Zustellfrist → Ankunft");
eq(clampSentAt(now - 6 * 24 * hour, now, null), now - 6 * 24 * hour, "sechs Tage alt (in der Frist) → Sendezeit");

// ── lastShownAt ───────────────────────────────────────────────────────────────
eq(lastShownAt([]), null, "leerer Verlauf");
eq(lastShownAt([{ at: 5 }, { at: 9 }]), 9, "letzter Eintrag");
eq(lastShownAt([{ at: 5 }, {}]), null, "letzter Eintrag ohne Zeit → keine Untergrenze");

// ── Draht und Nachsenden (Quelltext) ─────────────────────────────────────────
const mgr = readFileSync(new URL("../src/app/lib/p2p-manager.ts", import.meta.url), "utf8");
ok(/\{ _t: 'msg', id: msgId, text, \.\.\.\(readSentAt\(sentAt\) !== null \? \{ at: sentAt \} : \{\}\)/.test(mgr), "send() legt `at` ins msg-Paket");
ok(/relatedTaskTitle,\s*\.\.\.\(readSentAt\(sentAt\) !== null \? \{ at: sentAt \} : \{\}\)/.test(mgr), "sendTaskDiscussion() legt `at` ins msg-Paket");
ok(/const sentAt = readSentAt\(parsed\.at\);\s*if \(sentAt !== null\) incoming\.sentAt = sentAt;/.test(mgr), "Empfang reicht `at` als sentAt weiter");

const hook = readFileSync(new URL("../src/app/hooks/use-p2p-handlers.ts", import.meta.url), "utf8");
ok(hook.includes("manager.send(raum, item.text, item.msgId, item.sentAt, item.reply, item.callback)"), "Outbox-Flush schickt die ursprüngliche Zeit");
ok(hook.includes("item.relatedTaskTitle ?? '', item.sentAt)"), "Outbox-Flush (Kommentar) schickt die ursprüngliche Zeit");
ok(hook.includes("const sentAt = m.at ?? parked?.sentAt;") && hook.includes("manager.send(raum, m.text, m.id, sentAt, "), "Delta-Nachlieferung schickt die ursprüngliche Zeit");
ok(/placeReceived\(loadHistory\(roomId\), msg\.sentAt, Date\.now\(\), \{ sender: 'them' \}\)\.at/.test(hook)
  && (hook.match(/history\.splice\(receivedIndex\(history, shownAt, stored\), 0, stored\)/g) ?? []).length === 4,
  "Empfang klemmt gegen jetzt und die Nachricht davor — und legt sie an ihren Platz (3522bz)");
ok(/timestamp: msg\.sentAt !== undefined \? clockStamp\(shownAt\) : msg\.timestamp,\s*at: shownAt,/.test(hook), "Empfang zeigt die geklemmte Zeit und legt sie ab");

const fanout = readFileSync(new URL("../src/app/lib/message-fanout.ts", import.meta.url), "utf8");
ok(fanout.includes("savePendingMessage(t.roomId, msgId, text, undefined, undefined, sentAt, reply, callback)"), "Outbox merkt sich die Sendezeit");
ok(fanout.includes("manager.send(t.room, text, msgId, sentAt, reply, callback)"), "Erstversand trägt dieselbe Zeit");

const chats = readFileSync(new URL("../src/app/lib/chats.ts", import.meta.url), "utf8");
ok(chats.includes("if (typeof sentAt === 'number') entry.sentAt = sentAt;"), "Outbox-Eintrag trägt sentAt");
ok(chats.includes("typeof ord.sentAt === 'number' ? ord.sentAt : Date.parse(o.queuedAt)"), "alter Outbox-Eintrag fällt auf queuedAt zurück");

// ── Kreis-Text und Dateien (Quelltext) ──────────────────────────────────────
ok(/kind: 'text',[\s\S]{0,200}?\.\.\.\(readSentAt\(args\.sentAt\) !== null \? \{ at: args\.sentAt \} : \{\}\),\s*\.\.\.\(args\.re \? \{ re: args\.re \} : \{\}\),\s*\}, args\.groupId\);/.test(mgr), "sendGroupText() legt `at` ins group_msg-Paket");
ok(/_t: 'file_start', chunkId: msgId, fileName, fileMime, totalChunks: chunkCountForSize\(blob\.size\), size: blob\.size,\s*\.\.\.\(readSentAt\(sentAt\) !== null \? \{ at: sentAt \} : \{\}\),/.test(mgr), "sendFile() legt `at` auf file_start");
ok(/_t: 'group_file_start',[\s\S]{0,400}?\.\.\.\(readSentAt\(args\.sentAt\) !== null \? \{ at: args\.sentAt \} : \{\}\),/.test(mgr), "sendGroupFile() legt `at` auf group_file_start");
ok(!/_t: '(group_)?file_chunk'[^}]*\bat\b/.test(mgr), "Datei-Stücke tragen kein `at`");
// 4931j: the group branch is the core's verdict (`chatrx` `fallback` → `group`).
ok(/kind\.v === 'group'[\s\S]{0,900}?sentAt: readSentAt\(parsed\.at\) \?\? undefined,/.test(mgr), "Kreis-Empfang reicht `at` als sentAt weiter");
ok((mgr.match(/sentAt: readSentAt\(parsed\.at\) \?\? undefined,/g) ?? []).length === 4, "Datei-Köpfe (Strom, Kreis-Puffer, 1:1-Puffer) und group_msg lesen `at`");
ok(/senderMsgId: chunkId,\s*sentAt: entry\.sentAt,/.test(mgr), "fertige Strom-Datei meldet die Sendezeit");
ok((mgr.match(/sentAt: buf\.sentAt,/g) ?? []).length === 2, "gepufferte Dateien (1:1, Kreis) melden die Sendezeit");

ok(hook.includes("sentAt: item.sentAt, // the ORIGINAL send moment"), "Kreis-Text-Nachsenden schickt die ursprüngliche Zeit");
ok(hook.includes("sentAt: f.sentAt, // the ORIGINAL send moment"), "Kreis-Datei-Nachsenden schickt die ursprüngliche Zeit");
ok((hook.match(/manager\.sendFile\(raum, source, f\.fileName, f\.fileMime, f\.msgId, f\.sentAt\)/g) ?? []).length === 2, "1:1-Datei: Flush und Delta schicken die ursprüngliche Zeit");
ok(/placeReceived\(loadHistory\(groupRoomId\), msg\.sentAt, Date\.now\(\), \{ sender: 'them', senderDeviceId: msg\.senderDeviceId \}\)\.at/.test(hook), "Kreis-Empfang klemmt und legt an den Platz wie das 1:1 (3522bz)");
ok((hook.match(/timestamp: msg\.sentAt !== undefined \? clockStamp\(shownAt\) : msg\.timestamp,\s*at: shownAt,/g) ?? []).length === 2, "1:1- und Kreis-Empfang zeigen die geklemmte Zeit");
ok(hook.includes("updateChatLastMessage(chatId, lastMessageText, stored.at)"), "1:1-Zeile nimmt das `at` der Nachricht");
ok(hook.includes("updateChatLastMessage(groupRoomId, `${senderLabel}: ${msg.text}`, stored.at)"), "Kreis-Zeile nimmt das `at` der Nachricht");

ok(fanout.includes("{ mediaId, fileName, fileMime, sentAt }") && fanout.includes("{ fileData, fileName, fileMime, sentAt }"), "Datei-Queue merkt sich die Sendezeit");
ok(fanout.includes("manager.sendFile(t.room, fileData, fileName, fileMime, msgId, sentAt)"), "Datei-Erstversand trägt dieselbe Zeit");

const app = readFileSync(new URL("../src/app/App.tsx", import.meta.url), "utf8");
ok(app.includes("savePendingMessage(t.roomId, msgId, text, data.roomId, undefined, sentAt, reply)"), "Kreis-Text-Outbox merkt sich die Sendezeit");
ok(app.includes("{ mediaId, fileName, fileMime, groupId: data.roomId, sentAt }"), "Kreis-Datei-Queue merkt sich die Sendezeit");
ok(app.includes("}, mediaId, sentAt);") && /signingKey: getSigningKey\((me|speaker)\),\s*\}, sentAt, reply, callback\);/.test(app), "1:1 Text und Datei bekommen die Zeit der Nachricht");

const screen = readFileSync(new URL("../src/app/components/ChatScreen.tsx", import.meta.url), "utf8");
ok(screen.includes("sendP2PMessage(inputText, newMessage.id, sentAt, "), "Chat schickt das `at` des Textes");
ok((screen.match(/sendP2PFile\([^)]*sentAt\)/g) ?? []).length === 3, "Foto, Datei und Sprachnachricht schicken ihr `at`");

// ── Menschen-Zeile (verhalten) ───────────────────────────────────────────────
{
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
  if (!globalThis.addEventListener) {
    globalThis.addEventListener = () => {};
    globalThis.removeEventListener = () => {};
    globalThis.dispatchEvent = () => true;
  }
  if (!globalThis.CustomEvent) globalThis.CustomEvent = class CustomEvent extends Event {
    constructor(type, init) { super(type); this.detail = init?.detail; }
  };
  const { savePersistedChat, loadPersistedChats, updateChatLastMessage } = await import("../src/app/lib/chats.ts");
  const { clockStamp } = await import("../src/app/lib/clock-format.ts");
  const row = () => loadPersistedChats().find((c) => c.id === "anna");
  const t0 = Date.now() - 5 * hour;
  savePersistedChat({ id: "anna", name: "Anna", avatarUrl: "", isGroup: false, lastMessage: "", time: "", sortKey: t0, unreadCount: 0, roomId: "a:b" });
  updateChatLastMessage("anna", "spät", t0 + 2 * hour);
  eq(row()?.sortKey, t0 + 2 * hour, "Zeile nimmt das `at` der Nachricht");
  eq(row()?.time, clockStamp(t0 + 2 * hour), "Zeile zeigt die Uhrzeit des `at`");
  updateChatLastMessage("anna", "noch früher", t0 + hour);
  eq(row()?.sortKey, t0 + 2 * hour, "Zeile läuft nicht zurück");
  const before = Date.now();
  updateChatLastMessage("anna", "ohne at");
  ok((row()?.sortKey ?? 0) >= before, "ohne `at` → Ankunft wie bisher");
  eq(row()?.lastMessage, "ohne at", "Vorschau-Text gesetzt");
}

// ── 3522bz: a burst of files from one sender stands in send order (P99) ─────
// Measured on the test devices (24.10): A picked a, b, c, d.pdf; the PDF was
// complete first, and B showed d, a, c, b.
{
  const T = 1_800_000_000_000;
  const them = (id, at) => ({ id, sender: "them", at });
  let h = [{ id: "x", sender: "me", at: T - 60_000 }];
  // arrival order d, a, c, b of send times a=T, b=T+1, c=T+2, d=T+3
  for (const [id, sent] of [["d", T + 3], ["a", T], ["c", T + 2], ["b", T + 1]]) {
    const p = placeReceived(h, sent, T + 30_000, { sender: "them" });
    h = [...h.slice(0, p.index), them(id, p.at), ...h.slice(p.index)];
  }
  ok(h.map((m) => m.id).join(",") === "x,a,b,c,d", `ein Schwall eines Absenders steht in Sende-Reihenfolge (${h.map((m) => m.id).join(",")})`);
  ok(h.every((m, i) => i === 0 || m.at >= h[i - 1].at), "die Zeiten laufen nicht zurück");
  // never before my own message written after it
  let g = [them("a", T), { id: "mine", sender: "me", at: T + 5 }];
  const q = placeReceived(g, T + 1, T + 30_000, { sender: "them" });
  ok(q.index === 2 && q.at === T + 5, "nie vor eine eigene Nachricht dazwischen — dahinter, mit deren Zeit als Boden");
  // not further back than the burst window
  g = [them("old", T)];
  const r = placeReceived(g, T - BURST_WINDOW_MS - 1, T + 30_000, { sender: "them" });
  ok(r.index === 1, "nicht weiter zurück als das Schwall-Fenster");
  // another sender in a circle is not jumped over
  g = [{ id: "u", sender: "them", senderDeviceId: "u1", at: T + 9 }];
  ok(placeReceived(g, T + 1, T + 30_000, { sender: "them", senderDeviceId: "v1" }).index === 1, "im Kreis nie vor die Nachricht eines anderen Absenders");
  // the open chat's state takes the same place
  const list = insertReceived([them("a", T), them("c", T + 2)], them("b", T + 1));
  ok(list.map((m) => m.id).join(",") === "a,b,c", "der offene Chat legt sie an denselben Platz");
}

console.log(`message-time: ${pass} ok, ${fail} failed`);
if (fail) process.exit(1);
