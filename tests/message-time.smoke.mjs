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
//
// Läuft als:  npx tsx tests/message-time.smoke.mjs

import { readFileSync } from "node:fs";
import { readSentAt, clampSentAt, lastShownAt } from "../src/app/lib/message-time.ts";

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

// ── lastShownAt ───────────────────────────────────────────────────────────────
eq(lastShownAt([]), null, "leerer Verlauf");
eq(lastShownAt([{ at: 5 }, { at: 9 }]), 9, "letzter Eintrag");
eq(lastShownAt([{ at: 5 }, {}]), null, "letzter Eintrag ohne Zeit → keine Untergrenze");

// ── Draht und Nachsenden (Quelltext) ─────────────────────────────────────────
const mgr = readFileSync(new URL("../src/app/lib/p2p-manager.ts", import.meta.url), "utf8");
ok(/\{ _t: 'msg', id: msgId, text, at: sentAt \}/.test(mgr), "send() legt `at` ins msg-Paket");
ok(/relatedTaskTitle,\s*\.\.\.\(readSentAt\(sentAt\) !== null \? \{ at: sentAt \} : \{\}\)/.test(mgr), "sendTaskDiscussion() legt `at` ins msg-Paket");
ok(/const sentAt = readSentAt\(parsed\.at\);\s*if \(sentAt !== null\) incoming\.sentAt = sentAt;/.test(mgr), "Empfang reicht `at` als sentAt weiter");

const hook = readFileSync(new URL("../src/app/hooks/use-p2p-handlers.ts", import.meta.url), "utf8");
ok(hook.includes("manager.send(raum, item.text, item.msgId, item.sentAt)"), "Outbox-Flush schickt die ursprüngliche Zeit");
ok(hook.includes("item.relatedTaskTitle ?? '', item.sentAt)"), "Outbox-Flush (Kommentar) schickt die ursprüngliche Zeit");
ok(hook.includes("const sentAt = m.at ?? parked?.sentAt;") && hook.includes("manager.send(raum, m.text, m.id, sentAt)"), "Delta-Nachlieferung schickt die ursprüngliche Zeit");
ok(/clampSentAt\(msg\.sentAt, Date\.now\(\), lastShownAt\(loadHistory\(roomId\)\)\)/.test(hook), "Empfang klemmt gegen jetzt und die vorige Nachricht");
ok(/timestamp: msg\.sentAt !== undefined \? clockStamp\(shownAt\) : msg\.timestamp,\s*at: shownAt,/.test(hook), "Empfang zeigt die geklemmte Zeit und legt sie ab");

const fanout = readFileSync(new URL("../src/app/lib/message-fanout.ts", import.meta.url), "utf8");
ok(fanout.includes("savePendingMessage(t.roomId, msgId, text, undefined, undefined, sentAt)"), "Outbox merkt sich die Sendezeit");
ok(fanout.includes("manager.send(t.room, text, msgId, sentAt)"), "Erstversand trägt dieselbe Zeit");

const chats = readFileSync(new URL("../src/app/lib/chats.ts", import.meta.url), "utf8");
ok(chats.includes("if (typeof sentAt === 'number') entry.sentAt = sentAt;"), "Outbox-Eintrag trägt sentAt");
ok(chats.includes("typeof ord.sentAt === 'number' ? ord.sentAt : Date.parse(o.queuedAt)"), "alter Outbox-Eintrag fällt auf queuedAt zurück");

console.log(`message-time: ${pass} ok, ${fail} failed`);
if (fail) process.exit(1);
