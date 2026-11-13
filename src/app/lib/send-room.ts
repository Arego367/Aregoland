/**
 * Der SENDE-RAUM — ein Ausweis, ohne den ein Sende-Weg nichts hinausschickt
 * (Deckblatt 1661, Schritt E; als Wert seit Deckblatt 1825, Schritt P).
 *
 * WOZU. Die Zustell-Tür ({@link delivery-pipeline}) beantwortet die fünf Fragen
 * einer Sendung an EINER Stelle, die Nachsende-Tür ({@link resendFromQueue})
 * meldet jede Wiederholung an die Diagnose. Solange ein Feature daneben einen
 * Paar-Raum selbst herstellen und den Bytes-Weg direkt rufen kann, sind beide
 * Türen eine BITTE und kein Riegel (**S12**: Schutz wird unmöglich gemacht,
 * nicht verboten).
 *
 * DER AUSWEIS TRÄGT SEINE ZEILE. Auf ihm steht, wofür er ausgestellt wurde,
 * und jeder Sende-Weg nennt beim Prüfen die Zeilen, die er trägt — ein Ausweis
 * fürs Klingeln bringt keinen Poll hinaus. Ohne das konnte ein Nachsende-Weg
 * einen Live-Fanout der erlaubten Sorte aufmachen und dessen Ausweise für etwas
 * anderes benutzen: es ging hinaus, und die Karte nannte die falsche Zeile
 * (Befund des Prüfers, 1825ag) — sichtbar unter falschem Namen ist für die
 * Diagnose dasselbe wie unsichtbar (**P16**).
 *
 * WIE — DER BEWEIS STECKT IM WERT, NICHT IM TYP. Die Sende-Wege des
 * {@link P2PManager}, die zu einer Zeile der Zustell-Tabelle gehören, nehmen
 * keinen Raum-String, sondern einen `SendRoom`: ein eingefrorenes Objekt, das in
 * einem Register DIESES Moduls steht. Jeder dieser Wege fragt als Erstes
 * {@link admitSendRoom}; steht der Wert nicht im Register oder ist er
 * eingezogen, sendet er nicht, sondern gibt `false` zurück (geschlossen, nicht
 * offen). Damit hängt der Riegel an keiner Schreibweise mehr:
 *
 *  - ein String — roh, mit `as any`, mit `@ts-expect-error`, mit einem Cast,
 *    aus einem generischen Helfer `<T>(x) => x as T` — ist kein Objekt aus dem
 *    Register;
 *  - ein gespeicherter und zurückgelesener Eintrag (`JSON.parse`,
 *    `readLocalList<T>`) ist ein NEUES Objekt, auch wenn er genauso aussieht;
 *  - eine Kopie (`{ ...raum }`) ebenso.
 *
 * Der Übersetzer bleibt die Frühwarnung (ein String passt nicht auf den Typ),
 * aber er ist nicht mehr der Riegel. Bis 1825p war er es: die Marke lebte allein
 * im Typ, und ein Typ lässt sich immer behaupten — der Prüfer hat drei Formen
 * gemessen, die an ihm vorbei sendeten (1825r).
 *
 * WER AUSSTELLT — drei Aussteller, jeder genau einmal zu haben. Ein Aussteller
 * wird mit {@link claimSendRoomIssuer} geholt, und jede Herkunft gibt es nur
 * EINMAL: das Modul, dem sie gehört, holt sie beim Laden. Wer sie danach noch
 * einmal holen will, bekommt einen Fehler; wer sie vorher holt, lässt das
 * rechtmäßige Modul beim Laden scheitern — laut, nicht still. Der Name der
 * Funktion hilft also niemandem, der an einer Tür vorbei will.
 *
 *  1. **`door` — die Tür** (`delivery-pipeline.ts`), und dort an genau zwei
 *     Stellen, die beide der Karte melden: `deliver` (zieht am Ende der
 *     Zustellung wieder ein — ein aufgehobenes Ziel taugt danach nicht mehr
 *     für ein Nachsenden) und `openDirectFanout` für die eine Sorte, die ohne
 *     die Tür fanout-t (Klingeln; das Gruppen-Ereignis geht seit 1758m durch
 *     `deliver`); es wirft für jede andere
 *     und zieht bei `close()` ein. **Die reine Frage `deliveryTargetsFor`
 *     stellt nichts aus** — bis 1825y tat sie es, und ein Nachsende-Weg konnte
 *     sich dort im Moment des Nachsendens einen holen und ohne Meldung senden
 *     (Befund des Prüfers, 1825y).
 *  2. **`resend` — die Nachsende-Tür** (`delivery-resend.ts`). Der Ausweis gilt
 *     nur während ihres Rückrufs; danach ist er eingezogen. Jede Wiederholung,
 *     die ihn bekommt, ist der Diagnose gemeldet.
 *  3. **`before-door` — das erste Senden eines Aufgaben-Kommentars**
 *     (`use-calendar-sync-outbox.ts`). Er geht heute an der Tür vorbei (Frage
 *     an die Tür, nicht an die Diagnose: Deckblatt 1851). Sein Ausweis gilt für
 *     GENAU EIN Senden. Diese Herkunft verschwindet, sobald der Kommentar durch
 *     die Tür geht.
 *
 * WAS DAS NICHT LEISTET — benannt statt verschwiegen:
 *
 *  - **Ein Live-Fanout, den niemand schließt**, behält seine Ausweise: der
 *    Gruppen-Anruf klingelt bis zu zehnmal und bricht am Ende bei den
 *    Nie-Beigetretenen ab, beides mit den Zielen aus der Klingel-Zeit. Wer sie
 *    aufhebt und später für ein Nachsenden benutzt, kommt durch — aber nicht
 *    unbemerkt: das Ausstellen steht in der Karte, und es gibt ihn nur für zwei
 *    Sorten. Einen Neustart übersteht so ein Ausweis nicht.
 *  - **Wer an den Sende-Wegen vorbei direkt an die Leitung greift** (die
 *    privaten Felder des Managers über `any`), sendet — dann aber auch ohne
 *    Verschlüsselung und ohne die übrigen Riegel des Managers. Das ist kein
 *    Sende-Weg mehr, den dieses Modul kennen könnte.
 *  - **In der Datei, die `before-door` hält**, kann jede Zeile einen
 *    Einmal-Ausweis für jeden Raum holen. Bis 1851 ist das die eine Stelle, an
 *    der ein Nachsenden ohne Meldung noch möglich wäre — beschränkt auf diese
 *    Datei, denn die Herkunft kann niemand sonst holen.
 *
 * UND ER GILT NICHT FÜR ALLES. Ausweise verlangen die Sende-Wege, die zu einer
 * Zeile in {@link DELIVERY_RULES} gehören, dazu `sendTaskDiscussion` (er
 * schickt Einträge der Sorte `message`). Sendungen ohne Zeile (Kontakt-Anfrage,
 * Verwalter-Bridge, Familien-Belohnung, Aufgaben-Status, Raum-Aufgaben …)
 * nehmen weiter einen `string`: ihnen einen Ausweis abzuverlangen hieße zu
 * behaupten, die Tür beantworte ihre fünf Fragen — und das tut sie nicht, weil
 * niemand sie für sie gemessen hat. Eine geratene Zeile ist schlimmer als keine
 * (**A17**).
 *
 * ZWEI STELLEN SIND NICHT ÜBER DEN AUSWEIS ZU, und der Grund je Stück:
 *
 *  1. **`space` (das Haus).** Kein Geräte-Fanout beim Absender, die Sendung geht
 *     über den Server. Zu ist es trotzdem, nur anders: die Tür WIRFT für diese
 *     Zeile, statt still null Ziele zu liefern (1641v, 1646).
 *  2. **{@link P2PManager.sendCallSignal}.** WebRTC-Transport (Offer, Answer,
 *     Auflegen) — nicht die Zustellung, die die `call`-Zeile beschreibt; deren
 *     Zustellung ist der Weckruf, und der geht von einem Ziel der Tür aus. Die
 *     Räume dieser Signale kommen aus dem laufenden Anruf-Zustand.
 *
 * 2943 (G MED 8): {@link P2PManager.sendGroupCallKey} was the third place and
 * is no longer one — it takes a `SendRoom` now, drawn from a `group-call`
 * fanout anchored at exactly the peer (`sendGroupCallKeyWithRetry`, App.tsx).
 * The door always lists the anchor itself, so the pass never mutes a call.
 *
 * 2943 (G MED 8, second pass): {@link P2PManager.sendMlsWelcome} and
 * {@link P2PManager.sendAttachment} take a `SendRoom` now as well. The welcome
 * carries the `group-message` row (anchor-only pair room to the one new
 * device); it is always parked in its outbox first and leaves only through the
 * resend door (`flushPendingWelcome`, use-p2p-handlers). The attachment (11.20,
 * group and task scope) carries the `group-area` row: the outbox resends it
 * through the resend door, and its first live send (use-calendar-sync-outbox)
 * takes a one-shot `before-door` pass — the second use of that origin, in the
 * same file, with the same "exactly one send" limit.
 *
 * Wer eine Sorte dazunimmt, prüft diese zwei Stellen und nicht eine Zahl: die
 * Frage lautet „geht die Zustellung dieser Zeile durch die Tür?", und wenn ja,
 * verlangt ihr Sende-Weg den Ausweis. Welcher Weg zu welcher Zeile gehört, hält
 * `tests/send-room-ausweis.smoke.mjs` am echten Manager fest.
 */

// Nur der Typ — ein Wert-Import waere ein Kreis (die Tuer importiert dieses
// Modul). Die Sorte steht auf dem Ausweis, damit ein Klingel-Ausweis keinen
// Poll traegt (Befund des Pruefers, 1825ag).
import type { DeliveryKind } from "@/app/lib/delivery-pipeline";
import { deliveryAct } from "@/app/lib/core/delivery-core";

declare const SEND_ROOM_MARKE: unique symbol;

/**
 * Der Ausweis für einen Paar-Raum. `roomId` darf man lesen — ein gelesener
 * String ist kein Ausweis und wird nie wieder einer.
 */
export interface SendRoom {
  readonly roomId: string;
  readonly [SEND_ROOM_MARKE]: true;
}

/** Wer einen Ausweis ausstellen darf — jede Herkunft genau einmal. */
export type SendRoomOrigin = "door" | "resend" | "before-door";

/*
 * 4454al: WHAT AN AUSWEIS MAY DO IS THE CORE'S (card 0 part `delivery`,
 * `transport::delivery::send_room`): which origins exist and that each is
 * claimed once, which kind an Ausweis carries, whether it is valid (revoked by
 * its own issuer, the door-free one only once), whether it was used, and the
 * refusals counted. What stays here is the object itself — a copy, a string or
 * an object of the right shape is none (**S12**), so only this module knows
 * which object is which token (`WeakMap`), and gives the token up when the
 * object is gone (`FinalizationRegistry`); and which module holds which origin
 * (each claimed once, while the modules load).
 */
const HERKUNFTEN: ReadonlySet<string> = new Set<SendRoomOrigin>(["door", "resend", "before-door"]);
const claimed = new Set<SendRoomOrigin>();
const tokens = new WeakMap<object, number>();
const gone = typeof FinalizationRegistry === "function"
  ? new FinalizationRegistry<number>((token) => { try { deliveryAct({ op: "roomForget", token }); } catch { /* the page is going */ } })
  : null;

const tokenOf = (room: unknown): number | undefined =>
  typeof room === "object" && room !== null ? tokens.get(room) : undefined;

export interface SendRoomIssuer {
  /** Stellt einen Ausweis für diesen Raum und diese Zeile aus. */
  issue(roomId: string, kind: DeliveryKind): SendRoom;
  /** Zieht einen eigenen Ausweis ein — ein fremder bleibt unberührt. */
  revoke(room: SendRoom): void;
  /**
   * Gibt die Herkunft zurück, damit dasselbe Modul sie nach einem Neuladen im
   * Entwicklungs-Server wieder holen kann (`import.meta.hot.dispose`). Die
   * schon ausgestellten Ausweise bleiben gültig.
   */
  release(): void;
}

/**
 * Holt den Aussteller einer Herkunft — genau einmal.
 *
 * Wirft, wenn die Herkunft schon vergeben ist oder keine der drei ist. Das
 * rechtmäßige Modul ruft das beim Laden; ein zweiter Aufruf von woanders ist
 * damit zur Laufzeit unmöglich, nicht bloß verboten.
 */
export function claimSendRoomIssuer(origin: SendRoomOrigin): SendRoomIssuer {
  // Which module holds which origin is this module's to keep: issuers are claimed
  // while the app's modules load, and nothing asks the core then (3421).
  if (!HERKUNFTEN.has(origin)) {
    throw new Error(`[send-room] unbekannte Herkunft „${String(origin)}"`);
  }
  if (claimed.has(origin)) {
    throw new Error(`[send-room] die Herkunft „${origin}" ist schon vergeben — ein Ausweis dieser Herkunft kommt nur aus ihrem Modul`);
  }
  claimed.add(origin);
  let held = true;
  return {
    issue(roomId: string, kind: DeliveryKind): SendRoom {
      if (!held) throw new Error(`[send-room] Aussteller „${origin}" ist zurückgegeben`);
      const token = deliveryAct<number>({ op: "roomIssue", origin, room: roomId, kind });
      const room = Object.freeze({ roomId }) as unknown as SendRoom;
      tokens.set(room, token);
      gone?.register(room, token);
      return room;
    },
    revoke(room: SendRoom): void {
      const token = tokenOf(room);
      if (token !== undefined) deliveryAct({ op: "roomRevoke", origin, token });
    },
    release(): void {
      if (!held) return;
      held = false;
      claimed.delete(origin);
    },
  };
}

/**
 * Die Frage, die jeder Sende-Weg mit Ausweis als Erstes stellt: ist das ein
 * gültiger Ausweis? Ja → der Raum-String, mit dem der Weg weiterarbeitet.
 * Nein → `null`, und der Weg sendet nicht.
 *
 * Nimmt `unknown`, weil genau das der Fall ist, den sie fangen soll: was hier
 * ankommt, kann getypt sein, wie es will.
 */
export function admitSendRoom(room: unknown, via: string, kinds: readonly DeliveryKind[]): string | null {
  const token = tokenOf(room);
  const a = deliveryAct<{ room: string | null; why?: "kind" | "revoked" | "none"; kind?: DeliveryKind | null }>({
    // A caller handing one kind instead of its list (the old `includes` took a string too) means that kind.
    op: "roomAdmit", token: token ?? null, kinds: typeof kinds === "string" ? [kinds] : [...kinds],
  });
  if (a.room !== null) return a.room;
  if (a.why === "kind") {
    console.error(`[send-room] ${via}: Ausweis für „${a.kind}", dieser Weg trägt ${kinds.join(", ")} — nichts gesendet`);
  } else {
    console.error(
      `[send-room] ${via}: kein gültiger Sende-Ausweis — nichts gesendet ` +
        `(${a.why === "revoked" ? "eingezogen" : typeof room === "object" && room !== null ? "Objekt ohne Ausweis" : typeof room})`,
    );
  }
  return null;
}

/** Für welche Zeile wurde dieser Ausweis ausgestellt? `null`, wenn es keiner ist. */
export function sendRoomKind(room: unknown): DeliveryKind | null {
  const token = tokenOf(room);
  return token === undefined ? null : deliveryAct<DeliveryKind | null>({ op: "roomKind", token });
}

/**
 * Hat ein Sende-Weg diesen Ausweis vorgelegt?
 *
 * WOZU: Die Tür und die Nachsende-Tür stellen ihn aus und geben ihn ihrem
 * Rückruf. Sagt der Rückruf danach „nicht angenommen", gibt es zwei ganz
 * verschiedene Fälle — die Leitung hat die Bytes nicht genommen (Ausweis
 * vorgelegt), oder der Weg hat mit etwas anderem gesendet und wurde abgewiesen
 * (Ausweis nie vorgelegt). In der Karte stand beides gleich da (Befund des
 * Prüfers, 1825z). Damit sie es auseinanderhalten kann, merkt sich das Register
 * das Vorlegen.
 */
export function sendRoomWasUsed(room: SendRoom): boolean {
  const token = tokenOf(room);
  return token !== undefined && deliveryAct<boolean>({ op: "roomUsed", token });
}

/** Wie oft ein Sende-Weg seit dem Laden etwas ohne gültigen Ausweis abgewiesen hat. */
export function sendRoomRejections(): number {
  return deliveryAct<number>({ op: "roomRejections" });
}

/**
 * Was the ticket left unpresented BECAUSE a send path refused the send?
 * `rejectionsBefore` is {@link sendRoomRejections} read just before the
 * callback ran.
 *
 * 4540c: an unpresented ticket alone does not say that. A callback whose send
 * path takes the plain room string (the RSVP, the task status, the proposals)
 * never presents the ticket, and when it finds no line it answers "not taken"
 * without anybody refusing anything. The card then said „der Weg hat den
 * Ausweis dieser Tür nicht vorgelegt" beside „keine Leitung zu diesem Gerät"
 * (Support #201) — a refusal that never happened. Only a counted refusal
 * during the callback makes the sentence true. Another send failing at the
 * same moment could be counted here too; that rare overlap reads as a refusal,
 * the case of 1825z, never the other way round.
 */
export function sendRoomRefused(room: SendRoom, rejectionsBefore: number): boolean {
  const token = tokenOf(room);
  if (token === undefined) return sendRoomRejections() > rejectionsBefore;
  return deliveryAct<boolean>({ op: "roomRefused", token, before: rejectionsBefore });
}
