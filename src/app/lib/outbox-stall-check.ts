/**
 * Träge Konto-Prüfung bei Zustell-Stau (999a).
 *
 * Es wird NICHT auf Vorrat geprüft, ob ein Kontakt-Konto noch existiert. Ein
 * vergessener Kontakt darf einfach liegen bleiben — niemand räumt ihn weg und
 * niemand meldet ihn (Aras, 903c). Gefragt wird nur, wenn es drauf ankommt:
 * wenn etwas an diesen Kontakt seit TAGEN nicht rausgeht.
 *
 * Auslöser: eine Sendung, die seit mehr als {@link STALL_AFTER_MS} in der
 * lokalen Outbox liegt, ohne dass eine Verbindung zustande kam. Dann einmal
 * `GET /whoami/<id>` ({@link account-existence}); NUR bei einem eindeutigen
 * HTTP 410 wird der Kontakt als „Gelöschtes Konto" markiert
 * ({@link markContactAccountDeleted}), damit der Nutzer nicht weiter ins Leere
 * schreibt. 404 und Netzfehler ändern nichts.
 *
 * SEIT 1831 BEENDET EIN EINDEUTIGES NEIN AUCH DAS VERSUCHEN. Gibt es das Konto
 * nicht mehr, weiß das Gerät sicher, dass nichts ankommt — und dann hört es auf,
 * statt bis zur Frist weiterzuprobieren (**S2** „Warten hat eine Frist — ein
 * Nein kommt sofort"). Es gilt für ALLE Sendungen an diesen Kontakt, nicht nur
 * für die, die die Frage ausgelöst hat.
 *
 * **Die Prüfung bleibt trotzdem kein Aufräumer.** Nichts wird entfernt: jede
 * Sendung bleibt liegen, die Datei samt Bytes, und steht beim Absender als
 * „nicht zugestellt" (**P16**). Geschrieben wird allein die Frist
 * (`triesUntil`) — dasselbe Feld, das Uhr, Deckel und Sperre schreiben, also
 * kein Grund, den eine Oberfläche später doch zeigen könnte (**P9**).
 *
 * **Und nur ein EINDEUTIGES Nein zählt** (HTTP 410). Netzfehler, Zeitablauf,
 * 404, jede Antwort, die nicht genau „gibt es nicht" heißt: der Eintrag wartet
 * weiter bis zu seiner Frist. Ein voreiliges „nicht zugestellt" nähme dem
 * Absender eine Sendung, die noch angekommen wäre — im Zweifel wartet sie.
 *
 * Ein Server-Puffer kommt ohnehin nicht in Frage (S2): was wartet, wartet hier.
 * Gefragt wird nichts Neues und gespeichert wird nichts Neues — die Auskunft
 * wurde schon geholt und schon ausgewertet.
 *
 * Der Stau-Zähler hängt am Kontakt (Geräte-ID), nicht an der einzelnen Nachricht:
 *  - taucht ein Kontakt neu in der Warte-Liste auf, startet seine Uhr,
 *  - geht irgendetwas an ihn raus (Outbox leer), fällt sein Eintrag weg,
 *  - nach einer eindeutigen Server-Antwort ruht er {@link RECHECK_AFTER_MS} lang.
 * Die Uhr zählt also die Zeit, in der die App es wirklich versucht hat — eine
 * Woche mit geschlossener App ist kein Stau.
 *
 * Rein lokal pro Gerät; `localStorage.clear()` beim Konto-Reset räumt mit.
 */
import { getPeerIdFromRoomId } from "@/app/lib/app-helpers";
import { isDeviceId } from "@/app/auth/crypto";
import { fetchAccountStatus } from "@/app/lib/account-existence";
import { writeLocalBackground, localKey } from "@/app/lib/local-store";
import { getDeviceLastSeen } from "@/app/lib/device-last-seen";
import { isDeletedAccountContact, markContactAccountDeleted } from "@/app/lib/shared-contact-profiles";
import { endTryingForRoom } from "@/app/lib/delivery-refusal";

const LEDGER_KEY = localKey("aregoland_outbox_stall", {
  stays: "transport",
  why: "Die Takt-Uhr dieses Geräts, seit wann eine Warteschlange an eine Gegenseite steht.",
});

/** „Einige Tage" (Aras): so lange muss etwas festhängen, bevor überhaupt gefragt wird. */
export const STALL_AFTER_MS = 3 * 24 * 60 * 60 * 1000;
/**
 * Frühestens so viel später wird derselbe Kontakt erneut gefragt. Der Stau
 * dauert an, die Frage soll trotzdem nicht bei jedem Wieder-Online rausgehen —
 * „wird damit keiner zugespammt" (Aras).
 */
export const RECHECK_AFTER_MS = 7 * 24 * 60 * 60 * 1000;

interface StallEntry {
  /** Seit wann dieser Kontakt ununterbrochen mit Wartendem in der Outbox steht. */
  since: number;
  /** Wann zuletzt eine eindeutige Server-Antwort kam (fehlt = noch nie gefragt). */
  checkedAt?: number;
}

type StallLedger = Record<string, StallEntry>;

/**
 * Innerhalb einer Sitzung wird ein Kontakt höchstens einmal gefragt. Fängt den
 * Netzfehler-Fall ab: der schreibt `checkedAt` bewusst NICHT fort, sonst würde
 * ein Aussetzer das 7-Tage-Fenster verbrennen — ohne diesen Riegel liefe die
 * Frage dann bei jedem Flush erneut.
 */
const askedThisSession = new Set<string>();

function loadLedger(): StallLedger {
  try {
    const parsed = JSON.parse(localStorage.getItem(LEDGER_KEY) ?? "{}");
    return parsed && typeof parsed === "object" ? (parsed as StallLedger) : {};
  } catch {
    return {};
  }
}

/**
 * Die Uhr ablegen — still, aber GEFANGEN.
 *
 * **Bewusst NICHT ueber `writeLocal`** (1409h), aus demselben Grund wie die
 * Aufraeum-Marker in `chat-media.ts` und die Wetter-Zwischenspeicher: Der
 * ehrliche Weg zaehlt jede Ablehnung mit, und an diesem Zaehler haengt der
 * Riegel des Daten-Verteilers („ist bei DIESEM Vorgang etwas nicht in den
 * Speicher gekommen?", `0 App Modul.md` 0.48). Diese Uhr laeuft im Hintergrund
 * auf einen Takt, nicht dort, wo ein Mensch gerade etwas ablegen wollte — sie
 * duerfte einen nebenher laufenden Abgleich nicht umstossen.
 *
 * Und der Verlust ist wirklich folgenlos: geht die Uhr verloren, faengt sie beim
 * naechsten Lauf neu an. Die Frage wird dann spaeter gestellt, nie falsch.
 */
function saveLedger(ledger: StallLedger): void {
  try {
    if (Object.keys(ledger).length === 0) localStorage.removeItem(LEDGER_KEY);
    else writeLocalBackground(LEDGER_KEY, JSON.stringify(ledger));
  } catch { /* Quota — dann startet die Uhr eben neu */ }
}

/** Alle Kontakt-Geräte, an die aus diesen Rooms gerade etwas wartet. */
function waitingPeers(rooms: Iterable<string>, selfDeviceId: string): Map<string, string[]> {
  // 1831: Geräte-Kennung → die Räume, in denen etwas an sie wartet. Bis dahin
  // war es nur eine Menge der Kennungen; das Nein muss aber WISSEN, wo die
  // Sendungen liegen, die es beendet. Mehrere Räume je Kennung gibt es nur,
  // wenn ein Raum-Name doppelt auftaucht — die Liste kostet nichts und rät
  // nicht, welcher der eine wäre.
  const peers = new Map<string, string[]>();
  for (const roomId of rooms) {
    const peerId = getPeerIdFromRoomId(roomId, selfDeviceId);
    // Nur echte Geräte-IDs: Gruppen-/Mock-Rooms haben kein Konto zum Fragen.
    if (!peerId || peerId === selfDeviceId || !isDeviceId(peerId)) continue;
    const bisher = peers.get(peerId);
    if (bisher) { if (!bisher.includes(roomId)) bisher.push(roomId); }
    else peers.set(peerId, [roomId]);
  }
  return peers;
}

/**
 * Haben wir dieses Gerät kürzlich nachweislich live gesehen? Dann lebt sein
 * Konto offensichtlich und die Frage an den Server erübrigt sich. Quelle ist
 * das rein lokale Merkbuch ({@link device-last-seen}), das bei jeder
 * hergestellten P2P-Verbindung fortgeschrieben wird.
 */
function seenRecently(deviceId: string, now: number): boolean {
  const at = getDeviceLastSeen(deviceId);
  if (!at) return false;
  const t = Date.parse(at);
  return Number.isFinite(t) && t <= now && now - t < STALL_AFTER_MS;
}

/**
 * Führt den Stau-Merker nach und fragt für die fälligen Kontakte EINMAL beim
 * Server nach, ob ihr Konto noch existiert.
 *
 * `rooms` sind die Rooms mit Wartendem — dieselbe Liste, die der zentrale
 * Wieder-Online-Flush ohnehin schon gebildet hat (kein zweiter Durchlauf über
 * den Speicher). Gibt zurück, ob ein Kontakt neu als „Gelöschtes Konto"
 * markiert wurde (dann ist die Personen-Liste schon angestoßen).
 */
export async function checkStalledOutboxAccounts(
  rooms: Iterable<string>,
  selfDeviceId: string | null | undefined,
): Promise<boolean> {
  if (!selfDeviceId) return false;
  const now = Date.now();
  const ledger = loadLedger();
  const waiting = waitingPeers(rooms, selfDeviceId);

  // Merker nachführen: wer nichts mehr wartend hat, ist bedient — Uhr weg.
  let dirty = false;
  for (const peerId of Object.keys(ledger)) {
    if (!waiting.has(peerId)) { delete ledger[peerId]; dirty = true; }
  }
  for (const peerId of waiting.keys()) {
    const entry = ledger[peerId];
    // Uhr starten — und eine in der Zukunft liegende (Gerätezeit zurückgestellt)
    // zurückholen, sonst liefe sie nie ab.
    if (!entry || typeof entry.since !== "number" || entry.since > now) {
      ledger[peerId] = { since: now, ...(entry?.checkedAt ? { checkedAt: entry.checkedAt } : {}) };
      dirty = true;
    }
  }
  if (dirty) saveLedger(ledger);

  let marked = false;
  for (const [peerId, peerRooms] of waiting) {
    const entry = ledger[peerId];
    if (!entry) continue;
    if (now - entry.since < STALL_AFTER_MS) continue;                        // noch kein Stau
    if (isDeletedAccountContact(peerId)) continue;                           // schon markiert
    if (typeof entry.checkedAt === "number" && entry.checkedAt <= now
        && now - entry.checkedAt < RECHECK_AFTER_MS) continue;               // ruht noch
    if (seenRecently(peerId, now)) continue;                                 // lebt nachweislich
    if (askedThisSession.has(peerId)) continue;
    askedThisSession.add(peerId);

    const status = await fetchAccountStatus(peerId);
    if (status === null) continue; // keine Antwort → keine Aussage, Merker unberührt
    entry.checkedAt = Date.now();
    saveLedger(ledger);
    // NUR die eindeutige 410 zählt. Alles andere — 404, 200, ein Netzfehler,
    // eine Zeitüberschreitung — lässt die Sendung weiter bis zu ihrer Frist
    // warten: im Zweifel wartet sie, statt zu früh „nicht zugestellt" zu sagen
    // (**P16**).
    if (status === 410) {
      markContactAccountDeleted(peerId);
      marked = true;
      // 1831: Das Versuchen endet — für ALLE Sendungen an diesen Kontakt, nicht
      // nur für die, die die Frage ausgelöst hat. Entfernt wird nichts; die
      // Sendungen bleiben liegen und stehen als „nicht zugestellt".
      //
      // GEFANGEN, ABER NICHT VERSCHWIEGEN: Eine der vier Warteschlangen liegt
      // in IndexedDB, und die kann auf einem Gerät fehlen oder gesperrt sein.
      // Ohne diesen Riegel risse ein solcher Fehler den ganzen Rundgang ab und
      // die übrigen Kontakte kämen nicht mehr dran. Was dann NICHT passiert,
      // ist die sichere Seite: die Sendung wartet weiter bis zu ihrer Frist —
      // sie behauptet nichts (**P16**), sie hört nur später auf.
      for (const roomId of peerRooms) {
        try { await endTryingForRoom(roomId); }
        catch (err) {
          console.error(`[1831] Das Nein für "${roomId}" konnte nicht geschrieben werden — die Sendung wartet bis zu ihrer Frist weiter:`, err);
        }
      }
    }
  }

  if (marked) {
    try { window.dispatchEvent(new CustomEvent("aregoland-contacts-changed")); } catch { /* kein window */ }
  }
  return marked;
}

/** Nur für Tests: den Sitzungs-Riegel zurücksetzen. */
export function resetOutboxStallSession(): void {
  askedThisSession.clear();
}
