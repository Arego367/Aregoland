// Das Zitat einer Antwort reist mit (People card 4, „Antworten", 3382y).
//
// DER BEFUND. „Antworten" zeigte das Zitat nur beim Absender: `msg` und
// `group_msg` trugen Text, Kennung und Zeit, der Empfänger sah eine Blase ohne
// Zitat (Prüfung 3382, Test-M4a/Test-M4b, beide Richtungen).
//
// Geprüft:
//   1. `replyForWire` / `readWireReply`: Kennung, gekürzter Text, wessen
//      Nachricht (`mine`), im Kreis der Autor (`by`); Müll → kein Zitat.
//   2. `replyFromWire` beschriftet beim Empfänger: aus dem eigenen Verlauf
//      zuerst („Du" für eigene, sonst Name), ohne ihn aus `mine`/`by`.
//   3. `replyOfStored` baut das Zitat für das Nachsenden aus dem Verlauf.
//   4. Der Draht (Quelltext): `send()` und `sendGroupText()` legen `re` ins
//      Paket, der Empfang liest es, Outbox, Flush und Delta tragen es weiter,
//      und der Empfang legt `replyTo` ab.
//
// Läuft als:  npx tsx tests/reply-quote.smoke.mjs

import { readFileSync } from "node:fs";
import { readWireReply, replyForWire, replyFromWire, replyOfStored } from "../src/app/lib/reply-quote.ts";

// 4931b: the cut is the core's (`wire_small.rs`, REPLY_TEXT_MAX).
const REPLY_TEXT_MAX = 400;

let pass = 0;
let fail = 0;
const ok = (cond, name) => {
  if (cond) pass++;
  else { fail++; console.error(`  FAIL: ${name}`); }
};
const eq = (a, b, name) => ok(JSON.stringify(a) === JSON.stringify(b), `${name} — got ${JSON.stringify(a)}`);

const mine = { id: "m1", text: "Hallo von A 1", sender: "me", timestamp: "", status: "sent", type: "text" };
const theirs = { id: "t1", text: "Hallo von B", sender: "them", timestamp: "", status: "delivered", type: "text" };
const member = { ...theirs, id: "g1", senderLabel: "Carla", senderDeviceId: "dev-carla" };

// 1 — out and back in
eq(replyForWire(mine), { id: "m1", text: "Hallo von A 1", mine: true }, "eigene Nachricht zitiert");
eq(replyForWire(theirs), { id: "t1", text: "Hallo von B", mine: false }, "fremde 1:1-Nachricht zitiert");
eq(replyForWire(member), { id: "g1", text: "Hallo von B", mine: false, by: "dev-carla" }, "Kreis: Autor reist mit");
eq(replyForWire({ ...mine, text: "x".repeat(1000) }).text.length, REPLY_TEXT_MAX, "Text gekürzt");
eq(readWireReply({ id: "m1", text: "a", mine: true }), { id: "m1", text: "a", mine: true }, "gültiges re");
ok(readWireReply(undefined) === null && readWireReply("x") === null, "kein re → kein Zitat");
ok(readWireReply({ id: "", text: "a", mine: true }) === null, "leere Kennung verworfen");
ok(readWireReply({ id: "m1", text: 5, mine: true }) === null, "Text kein String verworfen");
ok(readWireReply({ id: "m1", text: "a" }) === null, "mine fehlt verworfen");
eq(readWireReply({ id: "m1", text: "y".repeat(5000), mine: false, by: 7 }), { id: "m1", text: "y".repeat(REPLY_TEXT_MAX), mine: false }, "Text gekürzt, by kein String fällt weg");

// 2 — the receiver labels it
const meNot = () => false;
const nameOf = (id) => (id === "dev-carla" ? "Carla" : "?");
// B replies to A's message: at A the quoted message is A's own
eq(replyFromWire({ id: "m1", text: "Hallo von A 1", mine: false }, [mine], "Test-M4b", () => true, nameOf), { id: "m1", text: "Hallo von A 1", sender: "Du" }, "1:1: eigene Nachricht aus dem Verlauf → Du");
// B quotes its own message: at A that is B's
eq(replyFromWire({ id: "t1", text: "Hallo von B", mine: true }, [theirs], "Test-M4b", () => true, nameOf), { id: "t1", text: "Hallo von B", sender: "Test-M4b" }, "1:1: Nachricht des Absenders aus dem Verlauf → sein Name");
eq(replyFromWire({ id: "zz", text: "weg", mine: true }, [], "Test-M4b", () => true, nameOf), { id: "zz", text: "weg", sender: "Test-M4b" }, "ohne Verlauf: mine → Absendername");
eq(replyFromWire({ id: "zz", text: "weg", mine: false }, [], "Test-M4b", () => true, nameOf), { id: "zz", text: "weg", sender: "Du" }, "ohne Verlauf 1:1: nicht mine → Du");
eq(replyFromWire({ id: "zz", text: "weg", mine: false, by: "dev-carla" }, [], "Bert", meNot, nameOf), { id: "zz", text: "weg", sender: "Carla" }, "ohne Verlauf Kreis: by → Mitgliedsname");
eq(replyFromWire({ id: "zz", text: "weg", mine: false, by: "dev-me" }, [], "Bert", (id) => id === "dev-me", nameOf), { id: "zz", text: "weg", sender: "Du" }, "ohne Verlauf Kreis: by = ich → Du");
eq(replyFromWire({ id: "g1", text: "anders", mine: false, by: "dev-carla" }, [member], "Bert", meNot, nameOf), { id: "g1", text: "Hallo von B", sender: "Carla" }, "Kreis aus dem Verlauf: eigener Text und Name gewinnen");

// 3 — resend from the history
eq(replyOfStored({ ...theirs, id: "r1", sender: "me", replyTo: { id: "m1", text: "Hallo von A 1", sender: "Du" } }, [mine]), { id: "m1", text: "Hallo von A 1", mine: true }, "Nachsenden: Zitat aus dem Verlauf");
eq(replyOfStored({ ...mine, id: "r2", replyTo: { id: "gone", text: "alt", sender: "Du" } }, []), { id: "gone", text: "alt", mine: true }, "Nachsenden ohne Original: Du → mine");
eq(replyOfStored({ ...mine, id: "r3", replyTo: { id: "gone", text: "alt", sender: "Anna" } }, []), { id: "gone", text: "alt", mine: false }, "Nachsenden ohne Original: Name → nicht mine");
ok(replyOfStored(mine, [mine]) === undefined, "keine Antwort → kein re");

// 4 — the wire (source)
const src = (p) => readFileSync(new URL(`../src/app/${p}`, import.meta.url), "utf8");
const mgr = src("lib/p2p-manager.ts");
ok(/_t: 'msg', id: msgId, text,[^\n]*\.\.\.\(re \? \{ re \} : \{\}\)/.test(mgr), "send() legt re ins msg-Paket");
ok(/\.\.\.\(args\.re \? \{ re: args\.re \} : \{\}\),\s*\}, args\.groupId\);/.test(mgr), "sendGroupText() legt re ins group_msg-Paket");
ok(/const reply = readWireReply\(parsed\.re\);\s*if \(reply\) incoming\.reply = reply;/.test(mgr), "1:1-Empfang liest re");
// 4931j: the group branch is the core's verdict (`chatrx` `fallback` → `group`).
ok(/kind\.v === 'group'[\s\S]{0,1200}?reply: readWireReply\(parsed\.re\) \?\? undefined,/.test(mgr), "Kreis-Empfang liest re");
const hook = src("hooks/use-p2p-handlers.ts");
ok(hook.includes("manager.send(raum, item.text, item.msgId, item.sentAt, item.reply, item.callback)"), "Outbox-Flush schickt das Zitat");
ok(hook.includes("re: item.reply,"), "Kreis-Flush schickt das Zitat");
ok(hook.includes("parked?.reply ?? replyOfStored(m, loadHistory(canonical), meId)"), "Delta schickt das Zitat");
ok((hook.match(/replyTo: msg\.reply \? replyFromWire\(/g) ?? []).length === 2, "1:1- und Kreis-Empfang legen replyTo ab");
const fanout = src("lib/message-fanout.ts");
ok(fanout.includes("sentAt, reply, callback)") && fanout.includes("manager.send(t.room, text, msgId, sentAt, reply, callback)"), "Fan-out parkt und sendet das Zitat");
const chats = src("lib/chats.ts");
ok(chats.includes("if (reply) entry.reply = reply;") && chats.includes("const reply = readWireReply(ord.reply);"), "Outbox-Eintrag trägt das Zitat");
const app = src("App.tsx");
ok(app.includes("re: reply, // 3382y") && app.includes("}, sentAt, reply, callback);"), "Kreis und 1:1 bekommen das Zitat");
const screen = src("components/ChatScreen.tsx");
ok(screen.includes("sendP2PMessage(inputText, newMessage.id, sentAt, replyTo ? replyForWire(replyTo) : undefined)"), "Chat schickt das Zitat");

console.log(`reply-quote: ${pass} ok, ${fail} failed`);
if (fail) process.exit(1);
