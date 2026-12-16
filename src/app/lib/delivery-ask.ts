/**
 * Fragen statt neu senden (Deckblatt 1816, Card 0.69).
 *
 * DER ANLASS. Ein Gerät, das nach einer Pause wieder verbindet, schickte seine
 * Warteschlange blind hinterher — jede Nachricht, jede Datei, jede Einladung, deren
 * Quittung noch fehlte. Hatte die Gegenseite sie längst (die Leitung riss, bevor
 * die Quittung ankam), räumte sie das Doppel beim Ablegen weg: für den Menschen
 * unsichtbar, für die Leitung nicht. Gemessen kostete ein Nachsenden 2,77 Byte auf
 * der Leitung je Byte Nutzlast (Prüfer, 1801s §3); seit dem schlanken Umschlag
 * (Card 0.70) sind es gegenüber einer Gegenseite, die ihn liest, rund 1,01. Bei
 * einer Datei ist es so oder so die ganze Datei noch einmal, womöglich über den
 * Notweg, also über unseren Server.
 *
 * WAS JETZT PASSIERT. Bevor eine Warteschlange nachsendet, fragt sie die
 * Gegenseite in EINER Nachricht nach allen wartenden Einträgen dieses Raums: „das
 * habe ich für dich". Die Gegenseite antwortet mit den Kennungen, die sie schon
 * quittiert hat; genau die räumt der Absender über denselben Weg wie eine
 * Quittung, und erst dann läuft das Nachsenden — für das, was fehlt.
 *
 * OB EINE SORTE FRAGT, SAGT IHRE ZEILE IN DER ZUSTELL-TÜR (`ask`), nicht diese
 * Datei. Die Quellen unten melden jeden wartenden Eintrag mit der Sorte, unter der
 * er hinausging; was die Zeile mit `asks: "never"` beantwortet, fällt hier
 * heraus. Eine Liste daneben, welche Sorten fragen, gibt es nicht — das ist die
 * Bauform, die bei den Weck-Sorten versagt hat (Card 0.56).
 *
 * WAS DIE ANTWORT SAGT UND WAS NICHT (**P9**). Sie kommt allein aus dem
 * Gedächtnis der Quittungen, die die Gegenseite schon ausgestellt hat
 * (`answerHaveItems` in `contact-delivery.ts`) — nie aus ihrem Verlauf. Sie sagt
 * also genau, was die verlorene Quittung gesagt hätte, und nichts darüber, ob
 * der Mensch drüben etwas gelöscht, gelesen oder weitergegeben hat, oder ob sein
 * Konto eines ist, das Fremde an einen Verwalter leitet. Die erste Fassung
 * antwortete für Text und Datei aus dem Verlauf; die Sicherheits-Prüfung hat
 * gezeigt, dass das genau diese Orakel öffnet. Der Preis ist benannt: hat das
 * zweite Gerät des Empfängers eine Nachricht über seinen eigenen Spiegel
 * bekommen, ohne sie diesem Absender je quittiert zu haben, heißt die Antwort
 * „fehlt" — dort wird nachgesendet wie vor 1816 (**G1**: Sicherheit vor Produkt).
 *
 * KEINE ANTWORT IST EIN NEIN (**S10**). Antwortet die Gegenseite nicht binnen
 * `ASK_TIMEOUT_MS`, geht alles raus wie vor 1816. Das trifft auch den, den die
 * Gegenseite blockiert: ihr Gerät verwirft seine Pakete vor dem Entschlüsseln,
 * also auch die Frage — er bekommt kein Nein, sondern gar nichts, und das sah vor
 * der Frage genauso aus (ein Nachsenden ohne Quittung).
 *
 * WAS SIE NICHT BERÜHRT. Kein Server (**S2**): die Frage ist ein Paket über
 * dieselbe Ende-zu-Ende-Leitung wie die Nutzlast (**S1**), nur über die geprüfte
 * Linie, und was die Gegenseite zum Antworten liest, liegt auf ihrem Gerät. Und
 * keine Verbindung: die Frage braucht eine stehende Leitung, sie spart keinen
 * Aufbau, sondern die Bytes danach. Die Aufbauten staffelt die Drossel beim
 * Zurückkommen (`connect-stagger.ts`, 1826).
 */

import type { DeliveryKind } from "@/app/lib/delivery-pipeline";
import { deliveryAsk } from "@/app/lib/core/delivery-core";
import { askCandidate, askEnough, askNames, askPeer, askRoute } from "@/app/lib/contact-ask-rules";
import {
  beginHaveAsk,
  openHaveAsk,
  settleHaveAsk,
  wasAskedRecently,
  type AskOutcome,
  type HaveItem,
} from "@/app/lib/contact-delivery";
import { loadPendingFiles, loadPendingMessages } from "@/app/lib/chats";
import { loadIdentity } from "@/app/auth/identity";
import { noteHaveAsk } from "@/app/lib/delivery-diag";

/** Ein wartender Eintrag, wie eine Warteschlange ihn meldet. */
export interface AskCandidate {
  /**
   * Die Zeile der Zustell-Tür, unter der der Eintrag hinausging — `null`, wenn
   * seine Sendung KEINE Zeile hat (Aufgaben-Status, Freigabe, RSVP …). Solche
   * Einträge werden nicht gefragt: ohne Zeile gibt es keine Spalte, die das
   * entscheiden könnte, und eine geratene Zeile ist schlimmer als keine (**A17**).
   */
  kind: DeliveryKind | null;
  /** Die Kennung, auf die die Gegenseite quittiert (msgId bzw. Tür-Kennung). */
  id: string;
}

/** Liefert die wartenden Einträge eines Raums. Darf werfen — dann fehlt nur diese Quelle. */
export type AskSource = (roomId: string) => AskCandidate[] | Promise<AskCandidate[]>;

/**
 * The registry, made on first touch — not at load. The queue modules that
 * register sit in one import cycle with this file; loaded first, one of them
 * registers before this body ran, and a `const` here would not exist yet (3421).
 */
function askSources(): Map<string, AskSource> {
  const self = askSources as { map?: Map<string, AskSource> };
  return (self.map ??= new Map());
}

/**
 * Meldet eine Warteschlange als Quelle an. Idempotent je Name.
 *
 * Wie die Rebuilder-Registry von 4.77 (**A13**): die Warteschlangen-Module
 * melden sich hier an, diese Datei kennt sie nicht — sonst hinge sie an jedem
 * Warteschlangen-Modul, und die hängen umgekehrt an ihr (sie fragen in ihrem
 * eigenen Flush).
 */
export function registerAskSource(name: string, fn: AskSource): void {
  askSources().set(name, fn);
}

/** Eine Quelle, die nicht binnen der Frist antwortet, fehlt — sie hält die Frage nicht auf. */
function withDeadline<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    p.finally(() => { if (timer) clearTimeout(timer); }),
    new Promise<T>((resolve) => {
      timer = setTimeout(() => resolve(fallback), ms);
      (timer as { unref?: () => void }).unref?.();
    }),
  ]);
}

/**
 * Sammelt, wonach in diesem Raum gefragt wird: jeder wartende Eintrag, dessen
 * Zeile fragt und nach dem nicht gerade erst gefragt wurde — höchstens
 * `askNames().maxItems`. Was darüber liegt, geht ohne Frage raus wie vorher.
 *
 * Jede Quelle hat dafür dieselbe Frist wie die Frage selbst: eine Warteschlange,
 * die nicht aufgeht (IndexedDB), hielte sonst jeden Nachsende-Weg des Raums an.
 *
 * Die Zuordnung prüft allein die SORTE (die `ask`-Spalte ihrer Zeile) — nie, ob die
 * Kennung zu dieser Sorte gehört. Meldet eine Quelle eine fremde Kennung unter
 * geliehener Sorte (etwa die Quittungs-Kennung der Geräte-Liste unter
 * `message`), geht sie glatt durch: der Empfänger quittiert sie, und was
 * dahinter hängt, gilt als angekommen, ohne es zu sein (**P16**). Eine Quelle
 * meldet darum nur Kennungen ihrer eigenen Sorte (1583bj).
 */
export async function collectAskItems(roomId: string): Promise<HaveItem[]> { // test seam (2943l)
  // 4454w: which of them are asked about is the core's (card 0 part
  // `delivery`, `transport::delivery::rule::collect_ask_items`: the row's
  // `ask` column, each id once, at most ASK_MAX_ITEMS). Here only the sources
  // are read, and whether an id was asked about recently comes along — that
  // memory is the line's (`contact-delivery.ts`).
  const candidates: Array<{ kind: string | null; id: string; recent: boolean }> = [];
  for (const source of askSources().values()) {
    let list: AskCandidate[];
    try {
      list = await withDeadline(Promise.resolve().then(() => source(roomId)), askNames().timeoutMs, []);
    } catch {
      continue;
    }
    for (const c of list) {
      // 5987g: whether an entry is one at all, and when the later sources stay shut, are the core's.
      if (!askCandidate(c)) continue;
      candidates.push({ kind: c.kind, id: c.id, recent: wasAskedRecently(roomId, c.id) });
    }
    // Enough asking entries already: the later sources are not opened (as before).
    if (askEnough(candidates)) break;
  }
  return deliveryAsk<HaveItem[]>({ q: "askItems", candidates });
}

/** Was eine Leitung können muss, damit hier gefragt werden kann. `P2PManager` erfüllt es. */
export interface AskPort {
  /** Versteht die Gegenseite die Frage? Sonst sähe ein älterer Client sie als Chat-Text. */
  peerSupportsHaveAsk(roomId: string): boolean;
  /**
   * Wartet, bis die Gegenseite sich auf dieser Leitung vorgestellt hat, und sagt
   * dann, ob sie die Frage versteht. Auf einer FRISCHEN Leitung ist das beim
   * ersten Nachsenden noch nicht bekannt — ohne dieses Warten ginge gerade die
   * erste Wiederholung nach dem Verbinden ungefragt hinaus (Befund der
   * Korrektheits-Prüfung). Fehlt es, wird nur gefragt, wenn es schon feststeht.
   */
  awaitHaveCapability?(roomId: string): Promise<boolean>;
  /** Die Frage hinaus — `false`, wenn sie nicht hinausging. */
  sendDeliveryHaveRequest(roomId: string, pid: string, items: HaveItem[]): Promise<boolean>;
}

const running = new Map<string, Promise<AskOutcome | null>>();

/**
 * Fragt die Gegenseite, bevor in diesem Raum nachgesendet wird, und wartet auf
 * die Antwort (höchstens `ASK_TIMEOUT_MS`). Wenn sie zurückkommt, sind die
 * Einträge, die dort schon quittiert sind, bereits geräumt — über denselben Weg
 * wie eine Quittung.
 *
 * JE RAUM HÖCHSTENS EINE FRAGE ZUGLEICH. Alle Nachsende-Wege eines Raums
 * (Text/Datei, Aufgaben, Termine, die Delta-Antwort) rufen hier; wer kommt,
 * während schon gefragt wird, wartet auf dieselbe Antwort, statt eine zweite
 * Frage hinterherzuschicken. Die erste Frage sammelt dafür aus ALLEN Quellen.
 * Weil die Wartenden danach im selben Takt loslaufen, setzen die Nachsende-Wege
 * ihre Resend-Drossel VOR dem Senden (`markPacketSent`/`unmarkPacketSent`).
 *
 * `null` heißt: es wurde nicht gefragt (keine Paar-Leitung, Gegenseite versteht
 * die Frage nicht, nichts Fragbares). Dann geht alles raus wie vor 1816.
 */
export function askBeforeResend(port: AskPort, roomId: string): Promise<AskOutcome | null> {
  const current = running.get(roomId);
  if (current) return current;
  const run = runAsk(port, roomId).catch(() => null);
  const tracked = run.finally(() => {
    if (running.get(roomId) === tracked) running.delete(roomId);
  });
  running.set(roomId, tracked);
  return tracked;
}

async function runAsk(port: AskPort, roomId: string): Promise<AskOutcome | null> {
  // 5987g: whether this room is asked is the core's (`askRoute`): a pair room
  // only, an open ask answers instead, a peer that understands the ask.
  const open = openHaveAsk(roomId);
  let route = askRoute(roomId, !!open, port.peerSupportsHaveAsk(roomId), !!port.awaitHaveCapability);
  if (route === "open") return open;
  if (route === "await") route = askRoute(roomId, false, false, true, await port.awaitHaveCapability!(roomId));
  if (route !== "ask") return null;
  const items = await collectAskItems(roomId);
  if (items.length === 0) return null;
  const { pid, done } = beginHaveAsk(roomId, items);
  const sent = await port.sendDeliveryHaveRequest(roomId, pid, items).catch(() => false);
  if (!sent) settleHaveAsk(roomId, pid, { answered: false, asked: items.length, why: "not-sent", ms: 0 });
  const outcome = await done;
  noteHaveAsk(peerOf(roomId), outcome);
  return outcome;
}

function peerOf(roomId: string): string | null {
  return askPeer(roomId, loadIdentity()?.deviceId);
}

// ── Die Quellen der Chat-Warteschlangen (Text und Datei) ──
//
// Stehen hier und nicht in `chats.ts`: dort hinein führte der Import der
// Zustell-Tür im Kreis zurück. Gemeldet werden auch die Kreis-Einträge — mit
// IHRER Sorte; dass sie nicht fragen, sagt ihre Zeile, nicht diese Quelle.
// Zwei Quellen und nicht eine: die Datei-Warteschlange liegt in IndexedDB, und
// geht die nicht auf, soll die Frist nur die Dateien kosten, nicht die Texte.
registerAskSource("chat-text", (roomId) =>
  loadPendingMessages(roomId).map((m) => ({ kind: m.groupId ? "group-message" : "message", id: m.msgId })),
);
registerAskSource("chat-file", async (roomId) =>
  (await loadPendingFiles(roomId)).map((f) => ({ kind: f.groupId ? "group-file" : "file", id: f.msgId })),
);
