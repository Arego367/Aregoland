/**
 * „Ich bin wach — schick jetzt": Rück-Weckruf an den Absender (Deckblatt 956).
 *
 * DAS PROBLEM. Eine Nachricht liegt IMMER beim Absender und fließt nur P2P (der
 * Server speichert nichts, eiserne Regel). Erreicht der Absender den Empfänger
 * nicht, legt er sie in seine Warteschlange und schickt einen inhaltsfreien
 * Weckruf. Bis hierher gut — aber der Weckruf weckt nur EINE Seite. Am gesperrten
 * Handy passiert dann regelmäßig Folgendes:
 *
 *   1. Der Empfänger bekommt den Weckruf. Android hat seine App längst beendet,
 *      also postet allein der native Dienst die Meldung — die Web-Schicht (und
 *      damit P2P) läuft gar nicht.
 *   2. Der Nutzer tippt die Meldung an, die App startet, verbindet sich.
 *   3. Genau jetzt schläft der ABSENDER. Seine App ist eingefroren oder beendet,
 *      also merkt sie nicht, dass die Gegenseite online ist, und schickt nichts.
 *
 * Ergebnis: die Meldung steht da, die Nachricht fehlt — sie kommt erst, wenn der
 * Absender zufällig wieder wach wird (Aras: „es kommt später erst irgendwann an").
 * Beide Seiten müssen im SELBEN Moment wach sein, und dafür sorgte nichts.
 *
 * DIE LÖSUNG. Der Weckruf trägt seit 956 zusätzlich die verschleierte Kennung des
 * Paar-Raums (`rn`/`rt`, gleiches Verfahren wie beim Anruf, 905a). Damit weiß das
 * geweckte Gerät, WER es erreichen will — der Push-Vermittler weiterhin nicht. Es
 * zieht die Leitung zu genau diesem Raum hoch UND weckt den Absender zurück
 * (`kind:'deliver'`). Dessen Hülle taut die Web-Schicht auf, sie sieht die
 * Gegenseite im Raum und schickt die wartende Nachricht los.
 *
 * SO SPARSAM WIE MÖGLICH. Ein Rück-Weckruf ist ein zusätzlicher Push und damit
 * eine zusätzliche Spur beim Push-Vermittler („diese beiden Geräte wieder"). Er
 * geht deshalb nur raus, wenn er wirklich gebraucht wird:
 *  • Bei einem LIVE eingetroffenen Weckruf warten wir erst kurz — kommt die
 *    Leitung von allein zustande (der Absender ist meist noch wach, er hat ja
 *    gerade gesendet), entfällt der Rück-Ruf ganz.
 *  • Nur bei einem NACHGEREICHTEN Weckruf (die App lief beim Eintreffen nicht,
 *    der Ruf ist also älter) geht er fast sofort raus — dort schläft der
 *    Absender mit hoher Wahrscheinlichkeit längst.
 *  • Stille Weck-Typen wecken nie zurück (siehe {@link shouldWakeBack}).
 *  • Pro Gegenüber gilt eine Sperrzeit.
 *
 * KEINE Endlos-Schleife: Auf einen `deliver`-Weckruf antwortet niemand mit einem
 * weiteren — er stößt nur die eigene Warteschlange an.
 *
 * EISERNE REGEL unberührt: Der Rück-Weckruf ist wieder nur ein inhaltsfreies
 * Wecksignal — kein Inhalt, kein Zwischenspeicher, nichts, was der Server sich
 * merken müsste. Die Nachricht selbst nimmt weiter ausschließlich den
 * verschlüsselten P2P-Weg.
 */

import { isBlocked } from '@/app/auth/contacts';
import { getSigningKey, loadIdentity } from '@/app/auth/identity';
import { getPeerIdFromRoomId } from '@/app/lib/app-helpers';
import { loadPersistedChats } from '@/app/lib/chats';
import { logDiag, shortId } from '@/app/lib/diagnostics';
import { allowedCallRooms } from '@/app/lib/native-call-gate';
import { recentCallRooms, resolveCallRoomToken } from '@/app/lib/signal/call-room-token';
import { sendWakeup } from '@/app/lib/signal/push-wakeup';

/** Routing-Metadaten eines eingegangenen Weckrufs — inhaltsfrei. */
export interface WakeupRouting {
  /** Weck-Typ (`message`, `file`, `calendar`, … bzw. `deliver` für den Rück-Ruf). */
  kind?: string;
  /** Paar-Raum im Klartext — nur auf dem Web-Push-Weg (Nutzlast dort verschlüsselt). */
  room?: string;
  /** Verschleierte Paar-Raum-Kennung (Nonce) — der Weg über den Google-Push. */
  rn?: string;
  /** Verschleierte Paar-Raum-Kennung (Prüfwert). */
  rt?: string;
  /**
   * Nachgereicht aus dem Speicher der Hülle statt live eingetroffen — die
   * Web-Schicht lief beim Eintreffen nicht (App beendet oder Hintergrund-WebView
   * verworfen). Der Ruf ist dann schon eine Weile alt und der Absender mit hoher
   * Wahrscheinlichkeit längst wieder eingeschlafen.
   */
  replayed?: boolean;
}

/** Ist das der Rück-Weckruf „ich bin wach"? */
export function isDeliveryWake(routing: WakeupRouting | undefined): boolean {
  return routing?.kind === 'deliver';
}

/**
 * Weck-Typen, die KEINEN Rück-Weckruf auslösen:
 *
 *  • `deliver` — sonst würfen sich zwei Geräte den Ruf endlos hin und her.
 *  • `revoke`  — der Rückzug einer Freigabe ist bewusst STILL (das Gerät zeigt
 *    dafür keine Meldung). Würde er zurückwecken, hätte jeder Kontakt eine
 *    lautlose Sonde „bist du gerade wach?" in der Hand: hinschicken, auf den
 *    Rück-Ruf warten, fertig — und das Gegenüber merkt nichts davon. Bei den
 *    sichtbaren Typen fällt so ein Versuch sofort auf, weil eine Meldung
 *    erscheint.
 *  • `sync`    — der Abgleich zwischen den EIGENEN Geräten läuft über einen
 *    eigenen Weg ohne Paar-Raum-Kennung; hier käme ohnehin nie einer an.
 */
export function shouldWakeBack(routing: WakeupRouting | undefined): boolean {
  const kind = routing?.kind;
  return kind !== 'deliver' && kind !== 'revoke' && kind !== 'sync';
}

/**
 * Die Räume, gegen die sich ein Weckruf auflösen lässt: alle Paar-Räume der
 * eigenen Kontakte (inkl. ihrer BELEGTEN Zusatz-Geräte) und die Räume offener
 * Unterhaltungen, dazu die gerade aktiven Anruf-Räume. OHNE blockierte —
 * `allowedCallRooms` lässt sie bewusst weg, und die Unterhaltung bleibt beim
 * Blockieren stehen, also käme der Raum sonst durch die Hintertür zurück. Ein
 * Blockierter, der einen Rück-Weckruf bekäme, wüsste damit „das Gerät ist wach
 * und kennt mich noch" — genau davor schützt das Blockieren.
 *
 * DIESE LISTE IST NICHT NUR EINE LESE-FRAGE, UND DAS WAR DER FEHLER BIS 1650.
 * Ihr Ergebnis geht durch {@link resolveWakeupRoom} in `requestDeliveryFrom`
 * (`use-p2p-handlers`) und von dort in {@link sendWakeup} — es entscheidet also,
 * WEM dieses Gerät antwortet. Bis 1650 speiste sich `allowedCallRooms` aus der
 * rohen Geräte-Liste der Kontakte: schrieb ein Kontakt die Kennung eines
 * Unbeteiligten in seine eigene Liste, wuchs diese Liste von 1 auf 2, der Weckruf
 * des Unbeteiligten wurde angenommen statt abgewiesen, und der Rück-Weckruf kam
 * bei ihm an — gefahren vom Tester (1650e, echter Signaling-Server, echte
 * Nutzlast; ohne die Behauptung kam nichts an). Der Satz kommt seit 1650 aus
 * `resolveCallTargets`; der Riegel dafür sitzt in {@link native-call-gate}.
 *
 * Der Absender kann sich seinen Raum dabei nicht selbst aussuchen: der Server
 * leitet ihn aus den signatur-gebundenen Kennungen ab (`pairRoom`), ein
 * mitgeschickter Raum wird ignoriert und eine fremde Identität mit 403 abgewiesen
 * (ebenfalls 1650e). Ein Weckruf auf den Raum ICH↔X kann darum nur von X kommen.
 *
 * Rein lokal — nichts davon verlässt das Gerät.
 */
function candidateRooms(myDeviceId: string): string[] {
  const rooms = new Set<string>();
  const add = (roomId: string | undefined) => {
    if (!roomId || !roomId.includes(':')) return;
    const peerId = getPeerIdFromRoomId(roomId, myDeviceId);
    if (peerId && isBlocked(peerId)) return;
    rooms.add(roomId);
  };
  for (const roomId of allowedCallRooms()) add(roomId);
  for (const chat of loadPersistedChats()) add(chat.roomId);
  for (const roomId of recentCallRooms()) add(roomId);
  return [...rooms];
}

// Schon behandelte Weckrufe (Kennung `rn` — pro Push frisch gewürfelt, also
// einmalig). Die Hülle hebt einen nicht zugestellten Weckruf auf und reicht ihn
// mehrfach nach (der erste Abruf läuft vor dem Mount der Hörer, siehe
// PendingWakeStore) — diese Liste macht die Mehrfach-Zustellung folgenlos.
const handledWakeNonces = new Set<string>();

/**
 * Den Paar-Raum eines Weckrufs bestimmen: entweder er steht im Klartext da
 * (Web-Push) oder er wird aus der verschleierten Kennung nachgerechnet. In BEIDEN
 * Fällen muss es ein Raum sein, den dieses Gerät kennt und der nicht zu einem
 * Blockierten gehört — der Klartext-Weg darf die Prüfung nicht umgehen, die der
 * verschleierte Weg von Natur aus hat.
 *
 * Leerer String = gehört zu niemandem, den wir kennen (dann ist auch nichts
 * anzustoßen), oder dieser Ruf wurde hier schon behandelt.
 */
export async function resolveWakeupRoom(routing: WakeupRouting | undefined): Promise<string> {
  if (!routing) return '';
  const me = loadIdentity();
  if (!me?.deviceId) return '';
  const nonce = routing.rn;
  if (nonce && handledWakeNonces.has(nonce)) return '';
  let room = '';
  try {
    const candidates = candidateRooms(me.deviceId);
    if (routing.room) {
      room = candidates.includes(routing.room) ? routing.room : '';
    } else if (routing.rn && routing.rt) {
      room = (await resolveCallRoomToken(routing.rn, routing.rt, candidates)) ?? '';
    }
  } catch {
    return '';
  }
  // Erst bei ERFOLG abhaken. Scheitert das Auflösen (Kontakte beim Start noch
  // nicht geladen, Krypto-Fehler), muss ein nachgereichter Ruf beim nächsten
  // Anlauf erneut greifen können — sonst wäre er endgültig tot, obwohl der
  // Nachhol-Speicher genau dafür gebaut ist.
  if (room && nonce) {
    handledWakeNonces.add(nonce);
    // Die Liste bleibt klein: die Hülle hebt höchstens eine Handvoll Rufe auf.
    if (handledWakeNonces.size > 64) {
      for (const old of handledWakeNonces) {
        handledWakeNonces.delete(old);
        if (handledWakeNonces.size <= 32) break;
      }
    }
  }
  return room;
}

// Sperrzeit je Gegenüber. Großzügiger als die 20 s der normalen Weckruf-Drossel:
// Ein Rück-Ruf taut die Gegenseite für 45 s auf — in dieser Zeit bringt ein
// zweiter nichts und würde nur das Server-Budget (5 Weckrufe/Minute) verbrennen,
// das für die echten Weckrufe gebraucht wird.
const DELIVERY_WAKE_THROTTLE_MS = 60_000;
const lastDeliveryWakeByPeer = new Map<string, number>();

/**
 * Wie lange wir einem LIVE eingetroffenen Weckruf Zeit geben, die Leitung von
 * allein aufzubauen, bevor wir zurückwecken. Der Absender hat gerade gesendet,
 * ist also meist noch wach — dann kommt P2P in dieser Spanne zustande und der
 * zusätzliche Push entfällt komplett.
 *
 * Bemessen an den ECHTEN Aufbauzeiten des Chat-Kanals, nachgerechnet aus zwei
 * Geräte-Mitschnitten: „connecting → Kanal offen" lag bei 0,2 s in der Mitte und
 * 1,8 s im langsamsten von 36 Fällen; „Leitung offen → Kanal offen" bei 0,6–0,8 s
 * in der Mitte, 18 von 20 unter 5 s. Die Frist liegt also rund das Dreifache über
 * dem Normalfall — großzügig genug, dass ein zäher Aufbau sie nicht sprengt, und
 * kurz genug, dass niemand lange vor einem leeren Chat sitzt.
 *
 * (Vorher stand hier als Begründung „ICE 1–5 s aus der Anruf-Diagnose" — das war
 * die Anruf-Strecke, nicht dieser Kanal. Die Zahl bleibt, die Herleitung stimmt
 * jetzt.)
 */
const LIVE_WAKE_GRACE_MS = 5_000;

/**
 * Dasselbe für einen NACHGEREICHTEN Weckruf — nur kurz. Der Ruf ist schon älter,
 * der Absender schläft mit hoher Wahrscheinlichkeit; lange zu warten hieße nur,
 * den Nutzer länger vor einen leeren Chat zu setzen. Die kurze Spanne fängt
 * trotzdem den Fall ab, dass die Leitung beim Start ohnehin sofort steht.
 */
const REPLAYED_WAKE_GRACE_MS = 800;

/** Wartezeit vor dem Rück-Weckruf für diesen Weckruf. */
export function wakeBackGraceMs(routing: WakeupRouting | undefined): number {
  return routing?.replayed ? REPLAYED_WAKE_GRACE_MS : LIVE_WAKE_GRACE_MS;
}

/**
 * Den Gegenüber dieses Raums zurückwecken, damit er seine wartende Sendung
 * losschickt, solange WIR gerade online sind.
 *
 * @param opts.delayMs        Wartezeit, bevor der Ruf rausgeht (siehe {@link wakeBackGraceMs}).
 * @param opts.alreadyReached Wird kurz vor dem Senden gefragt: steht die Leitung
 *   inzwischen? Dann entfällt der Rück-Ruf — die Sendung ist ohnehin unterwegs,
 *   und ein Push weniger heißt eine Spur weniger beim Push-Vermittler.
 *
 * Best-effort und pro Gegenüber gedrosselt; Fehler werden geschluckt (die
 * Zustellung läuft auch ohne, nur eben später).
 */
export function requestDeliveryFrom(
  roomId: string,
  opts?: { delayMs?: number; alreadyReached?: () => boolean },
): void {
  if (!roomId || !roomId.includes(':')) return;
  const me = loadIdentity();
  if (!me?.deviceId) return;
  const peerId = getPeerIdFromRoomId(roomId, me.deviceId);
  // Ein Raum mit sich selbst (Selbst-Test) hat keinen Gegenüber.
  if (!peerId || peerId === me.deviceId) return;
  // Blockierte nie wecken. Der Raum sollte hier gar nicht ankommen
  // (candidateRooms filtert), aber der Riegel gehört an die Stelle, die sendet.
  if (isBlocked(peerId)) return;
  const now = Date.now();
  const last = lastDeliveryWakeByPeer.get(peerId) ?? 0;
  if (now - last < DELIVERY_WAKE_THROTTLE_MS) return;
  // Platz SOFORT belegen, nicht erst beim Senden: sonst planen mehrere Weckrufe
  // desselben Schwungs (Geräte-Fan-out) parallel je einen Rück-Ruf ein.
  lastDeliveryWakeByPeer.set(peerId, now);

  const fire = () => {
    if (opts?.alreadyReached?.()) {
      // Leitung steht — Sperre wieder freigeben, damit ein späterer echter
      // Bedarf nicht an einem nie gesendeten Ruf hängen bleibt.
      lastDeliveryWakeByPeer.delete(peerId);
      logDiag('push', 'Rück-Weckruf entfällt (Leitung steht)', `room=${shortId(roomId)}`);
      return;
    }
    logDiag('push', 'Rück-Weckruf (ich bin wach)', `room=${shortId(roomId)}`);
    void sendWakeup(me.deviceId, getSigningKey(me), peerId, me.publicKeyJwk, 'deliver').catch(() => {
      /* Wecken ist best-effort — Netzfehler nicht eskalieren. */
    });
  };

  const delay = opts?.delayMs ?? 0;
  if (delay > 0) setTimeout(fire, delay);
  else fire();
}

/** Nur für Tests: Sperrzeiten und Entdopplung zurücksetzen. */
export function resetDeliveryWakeStateForTests(): void {
  lastDeliveryWakeByPeer.clear();
  handledWakeNonces.clear();
}
