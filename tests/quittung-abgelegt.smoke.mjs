// Quittung nur fuer ein abgelegtes Paket (Deckblatt 1844, Card 4.77).
//
// DER BEFUND, DEN DIESER LAUF FESTNAGELT. Die Empfangs-Quittung stand im
// Quelltext hinter dem AUFRUF des Empfangs-Handlers, nicht hinter seinem
// ERGEBNIS. Sie ging darum auch fuer ein Paket hinaus, das der Handler verworfen
// hatte (ein Absender, den dieses Geraet keinem Konto zuordnen kann), und bei
// einem `async` Handler auch fuer eines, das noch gar nicht abgelegt WAR — der
// 1:1-Empfang hat vor dem Verlaufs-Schreiber ein `await`. Der Absender raeumt
// auf eine Quittung hin Warteschlange UND Sende-Historie; das Paket kommt danach
// nie wieder (**P16**).
//
// WAS DIESER LAUF PRUEFT, in vier Teilen:
//
//  1) DIE DREI ANTWORTEN UND IHRE FOLGE. `yes` und `never` quittieren, `not-yet`
//     schweigt. Ein `never` ohne Satz waere ein „geht nicht" ohne Grund
//     (**P14**); dass jeder geteilte Satz einer ist, steht hier als Halt.
//
//  2) DIE ECHTE TUER, GEFAHREN. Sie wird am echten Prototyp des `P2PManager`
//     gerufen — unter dem Namen, den ihre Deklaration heute traegt (heute
//     `ackWhenFiled`); die Rahmen-Sender sind abgefangen, alles andere laeuft: quittiert wird nur bei `yes`/`never`, und das
//     Quittungs-Gedaechtnis (1816) waechst im selben Takt — die Antwort auf die
//     Nachfrage darf nie „liegt hier" sagen, wo nichts abgelegt wurde. Dazu die
//     zwei stillen Faelle, die vorher zu einem „ja" wurden: der Handler wirft,
//     und es ist gar keiner angemeldet.
//
//  3) EINE TUER, NICHT FUENFZEHN. Im `P2PManager` ruft kein Empfangs-Zweig mehr
//     einen Rahmen-Sender direkt; jeder geht durch die Tuer. Das ist der
//     eigentliche Ertrag (**S12**): ein sechzehnter Zweig kann nicht mehr aus
//     Versehen blind quittieren.
//
//  4) KEIN STILLES „FERTIG" IM HOOK. Die Empfangs-Handler, an denen eine
//     Quittung haengt, verlassen sich nicht mit einem nackten `return;` — jeder
//     Ausgang traegt ein Urteil. Den Riegel dahinter haelt der Uebersetzer (der
//     Rueckgabetyp ist Pflicht, kein `void`); dieser Halt faengt den Griff,
//     ihn wieder aufzuweichen.
//
// WAS DIESER LAUF NICHT DECKT — benannt statt verschwiegen:
//
//  * KEINE LEITUNG. Dass die Quittung dann auch wirklich als Rahmen hinausgeht
//    und drueben die Warteschlange raeumt, faehrt `tests/delivery-ask-wire.spec.ts`
//    zwischen zwei echten Geraeten.
//  * WELCHE SORTE WAS ANTWORTET, steht in den Handlern (`use-p2p-handlers.ts`)
//    und in Card 4.77; hier gemessen ist die Mechanik, nicht die Einordnung je
//    Sorte. Ein falsch eingeordneter Zweig faellt hier nicht auf.
//
// Laeuft als:  npx tsx tests/quittung-abgelegt.smoke.mjs

import { readFileSync } from "node:fs";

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
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;

const verdicts = await import("../src/app/lib/receipt-verdict.ts");
const { FILED, neverFiled, notYetFiled, receiptIsDue, settleReceipt } = verdicts;
const { hasIssuedAck } = await import("../src/app/lib/contact-delivery.ts");
const { P2PManager } = await import("../src/app/lib/p2p-manager.ts");

let failed = 0;
function ok(cond, msg) { if (!cond) { console.error("FAIL:", msg); failed++; } else console.log("ok:", msg); }

// Der Quelltext des Managers — und daraus der NAME seiner Quittungs-Tuer, aus
// ihrer eigenen Deklaration gelesen statt hier hingeschrieben. Eine
// durchgehende Umbenennung ist keine Aenderung am Verhalten und darf diesen
// Lauf nicht rot machen (**A13**, dieselbe Form wie in
// `termin-haltbarkeit.smoke.mjs`). Gerufen wird unten trotzdem die ECHTE
// Funktion, nur eben unter dem Namen, den sie heute traegt.
const MGR_SRC = readFileSync(new URL("../src/app/lib/p2p-manager.ts", import.meta.url), "utf8");
const TUER = MGR_SRC.match(/private\s+(\w+)\(\s*\n\s*roomId: string,\s*\n\s*ids: string\[\],/)?.[1];
ok(typeof TUER === "string" && typeof P2PManager.prototype[TUER] === "function",
   `Vorbedingung: die Quittungs-Tuer ist auffindbar und liegt am Prototyp (${TUER})`);

/** Ein Paar-Raum — nur so schreibt das Quittungs-Gedaechtnis ueberhaupt. */
const ROOM = "dev-a-00000000000000:dev-b-00000000000000";

// ── 1. Die drei Antworten ────────────────────────────────────────────────────
{
  ok(receiptIsDue(FILED), "abgelegt → es geht eine Quittung hinaus");
  ok(receiptIsDue(neverFiled("Grund")), "nie abgelegt, aber endgueltig → es geht trotzdem eine hinaus");
  ok(!receiptIsDue(notYetFiled("Grund")), "jetzt nicht abgelegt → es geht KEINE hinaus");

  // Gegenprobe, dass der Halt oben nicht an einem Feldnamen haengt, den es gar
  // nicht gibt: die drei Antworten sind wirklich drei verschiedene.
  const alle = [FILED, neverFiled("g"), notYetFiled("g")].map((v) => v.filed);
  ok(new Set(alle).size === 3, `drei unterscheidbare Antworten (${alle.join(", ")})`);

  // Ein „nie" ohne Satz waere ein „geht nicht" ohne Grund (**P14**). Der
  // Uebersetzer verlangt den Satz; hier stehen die GETEILTEN Saetze als Halt —
  // sie sind die, die auseinanderlaufen koennten.
  const geteilt = Object.entries(verdicts).filter(([k]) => k.endsWith("_WHY"));
  ok(geteilt.length >= 3, `Vorbedingung: es gibt geteilte Gruende (${geteilt.length})`);
  const stumm = geteilt.filter(([, v]) => typeof v !== "string" || v.trim().length < 40);
  ok(stumm.length === 0, `jeder geteilte Grund ist ein Satz${stumm.length ? `: ${stumm.map(([k]) => k).join(", ")}` : ""}`);
}

// ── 2. Die echte Tuer, gefahren ──────────────────────────────────────────────
//
// Kein Nachbau: gerufen wird `P2PManager.prototype.ackWhenFiled` selbst. Nur die
// beiden Rahmen-Sender sind abgefangen (sie brauchten eine Leitung); das
// Quittungs-Gedaechtnis laeuft echt, es ist der Teil, der eine Nachfrage
// beantwortet.
{
  const rahmen = [];
  const bau = () => {
    const m = Object.create(P2PManager.prototype);
    m.sendDeliveryAck = async (roomId, ids) => { rahmen.push({ kanal: "msg_ack", roomId, ids }); };
    m.sendPacketAck = async (roomId, ids) => { rahmen.push({ kanal: "pkt_ack", roomId, ids }); };
    return m;
  };
  const durchlauf = async (urteil, id, via = "message-ack") => {
    const m = bau();
    m[TUER](ROOM, [id], urteil, via);
    // Das Urteil wird abgewartet (`settleReceipt` ist async) — zwei Durchgaenge
    // durch die Microtask-Schlange reichen, das Gedaechtnis schreibt synchron.
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
  };

  await durchlauf(FILED, "abgelegt-1");
  ok(rahmen.some((r) => r.ids[0] === "abgelegt-1" && r.kanal === "msg_ack"),
     "abgelegt → der Rahmen geht hinaus");
  ok(hasIssuedAck(ROOM, "abgelegt-1"), "…und das Quittungs-Gedaechtnis kennt die Kennung");

  await durchlauf(neverFiled("Kind-Schirm: geht an die Verwalter"), "endgueltig-1", "door-ack");
  ok(rahmen.some((r) => r.ids[0] === "endgueltig-1" && r.kanal === "pkt_ack"),
     "endgueltig verworfen → der Rahmen geht trotzdem hinaus (**P9**: Schweigen waere die Auskunft)");
  ok(hasIssuedAck(ROOM, "endgueltig-1"), "…und auch hier weiss das Gedaechtnis Bescheid");

  await durchlauf(notYetFiled("Absender nicht belegt"), "spaeter-1");
  ok(!rahmen.some((r) => r.ids[0] === "spaeter-1"), "jetzt nicht → kein Rahmen");
  ok(!hasIssuedAck(ROOM, "spaeter-1"),
     "…und NICHTS im Gedaechtnis — die Nachfrage darf nicht „liegt hier“ sagen (1816)");

  // Das Versprechen wird abgewartet, nicht bloss angestossen: DAS ist der Fall
  // aus 1818c — der 1:1-Empfang ist `async` und hat vor dem Verlaufs-Schreiber
  // ein `await`.
  let abgelegt = false;
  const spaet = (async () => { await new Promise((r) => setTimeout(r, 5)); abgelegt = true; return FILED; })();
  const m = bau();
  m[TUER](ROOM, ["wartet-1"], spaet, "message-ack");
  await Promise.resolve();
  ok(!rahmen.some((r) => r.ids[0] === "wartet-1"), "solange der Handler laeuft, geht nichts hinaus");
  await spaet; await Promise.resolve(); await Promise.resolve();
  ok(abgelegt && rahmen.some((r) => r.ids[0] === "wartet-1"),
     "…und erst NACH dem Ablegen geht die Quittung hinaus");

  // Die zwei stillen Faelle, die vorher zu einem „ja" wurden.
  await durchlauf(Promise.reject(new Error("voller Speicher")), "geworfen-1");
  ok(!rahmen.some((r) => r.ids[0] === "geworfen-1") && !hasIssuedAck(ROOM, "geworfen-1"),
     "wirft der Handler, wird nicht quittiert");
  await durchlauf(undefined, "kein-handler-1");
  ok(!rahmen.some((r) => r.ids[0] === "kein-handler-1") && !hasIssuedAck(ROOM, "kein-handler-1"),
     "ist gar kein Handler angemeldet, wird nicht quittiert");

  // Gegenprobe, dass der Messfuehler ueberhaupt etwas sieht.
  ok(rahmen.length >= 3, `Gegenprobe: der Messfuehler hat Rahmen gesehen (${rahmen.length})`);
}

// ── 3. Eine Tuer, nicht fuenfzehn ────────────────────────────────────────────
{
  const mgr = MGR_SRC;
  const tuer = (mgr.match(new RegExp(`\\bthis\\.${TUER}\\(`, "g")) ?? []).length;
  ok(tuer >= 10, `Vorbedingung: die Empfangs-Zweige gehen durch die Tuer (${tuer} Stellen)`);

  // Jeder Aufruf eines Rahmen-Senders — ausser den zwei Deklarationen und den
  // zwei Zeilen in `issueReceipt`, der EINEN Stelle, die ausstellen darf.
  const roh = [];
  for (const zeile of mgr.split("\n")) {
    if (!/\b(sendDeliveryAck|sendPacketAck)\(/.test(zeile)) continue;
    if (/private\s+async\s+(sendDeliveryAck|sendPacketAck)\(/.test(zeile)) continue;
    if (/await this\.(sendDeliveryAck|sendPacketAck)\(roomId, ids\)/.test(zeile)) continue;
    roh.push(zeile.trim());
  }
  ok(roh.length === 0,
     `kein Empfangs-Zweig quittiert am Urteil vorbei${roh.length ? `:\n     ${roh.join("\n     ")}` : ""}`);

  // Und die eine Stelle, die ausstellt, schreibt VOR dem Rahmen ins Gedaechtnis:
  // geht die Quittung nicht mehr hinaus, ist das genau der Fall, fuer den es da
  // ist (1816).
  const aussteller = mgr.slice(mgr.indexOf("private async issueReceipt"));
  const kopf = aussteller.slice(0, aussteller.indexOf("\n  }"));
  ok(kopf.indexOf("recordIssuedAcks") < kopf.indexOf("sendDeliveryAck"),
     "das Gedaechtnis wird VOR dem Rahmen geschrieben");
}

// ── 4. Kein stilles „fertig" im Hook ─────────────────────────────────────────
{
  const hook = readFileSync(new URL("../src/app/hooks/use-p2p-handlers.ts", import.meta.url), "utf8");
  // Die Empfangs-Handler, an deren Zweig im Manager eine Quittung haengt.
  const HANDLER = [
    "manager.onMessage(", "manager.onGroupMessage(",
    "manager.onCalendarInvite(", "manager.onCalendarInviteCancel(", "manager.onCalendarRsvp(",
    "manager.onTaskInvite(", "manager.onTaskStatusUpdate(",
    "manager.onTaskListInvite(", "manager.onTaskListItemStatus(",
    "manager.onTaskInviteRevoke(", "manager.onTaskListInviteRevoke(",
    "manager.onTaskInviteDecline(",
  ];
  const stumm = [];
  for (const name of HANDLER) {
    const i = hook.indexOf(name);
    if (i < 0) { stumm.push(`${name} gibt es gar nicht`); continue; }
    // Bis zur naechsten Anmeldung — dasselbe Fenster-Muster wie in
    // `kreis-haltbarkeit.smoke.mjs` (**A13**): ein festes Fenster reichte in den
    // Nachbarn hinein und haelt sich an dessen Urteil gruen.
    const rest = hook.slice(i + name.length);
    const j = rest.indexOf("\n    manager.on");
    const block = j < 0 ? rest : rest.slice(0, j);
    // Nach der FORM gefragt, nicht nach einem Wortlaut: ein nacktes `return;`
    // ist der stille Ausgang, und gar kein `return` hiesse, der Handler faellt
    // unten heraus. Wie die Antwort HEISST, ist Sache des Uebersetzers.
    if (/\breturn\s*;/.test(block)) stumm.push(`${name} verlaesst sich mit einem nackten \`return;\``);
    if (!/\breturn\s+\S/.test(block)) stumm.push(`${name} gibt nirgends ein Urteil zurueck`);
  }
  ok(stumm.length === 0,
     `jeder quittierte Empfangs-Handler traegt an jedem Ausgang ein Urteil${stumm.length ? `:\n     ${stumm.join("\n     ")}` : ""}`);

  // Gegenprobe: das Muster passt nicht auf alles — ein Handler OHNE Quittung
  // darf sich weiter mit einem nackten `return;` verlassen, und genau das tut er.
  const ohne = hook.slice(hook.indexOf("manager.onCalendarProposal("));
  ok(hook.includes("manager.onCalendarProposal("), "Vorbedingung: es gibt Handler ohne Quittung");
  ok(/\breturn\s*;/.test(ohne), "Gegenprobe: ein Handler ohne Quittung kennt das nackte `return;` weiter");
}

console.log(failed === 0 ? "\nAlle Pruefungen gruen" : `\n${failed} Fehler`);
process.exit(failed === 0 ? 0 : 1);
