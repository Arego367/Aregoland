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
 *
 * 4454aj: which peers wait, their clocks, whom to ask and what an answer
 * notes are the core's (card 0 part `delivery`, `transport::delivery::stall`,
 * card 0 0.134.8). Here the ledger is read and stored through its key, the
 * facts the core weighs are read (last seen, marked deleted, asked in this
 * session), the server is asked, and a gone account is marked and its rooms'
 * trying ended — as before.
 */
import { fetchAccountStatus } from "@/app/lib/account-existence";
import { writeLocalBackground, localKey } from "@/app/lib/local-store";
import { getDeviceLastSeen } from "@/app/lib/device-last-seen";
import { isDeletedAccountContact, markContactAccountDeleted } from "@/app/lib/shared-contact-profiles";
import { endTryingForRoom } from "@/app/lib/delivery-refusal";
import { deliveryAsk } from "@/app/lib/core/delivery-core";

const LEDGER_KEY = localKey("aregoland_outbox_stall", {
  stays: "transport",
  why: "Die Takt-Uhr dieses Geräts, seit wann eine Warteschlange an eine Gegenseite steht.",
});

/** „Einige Tage" (Aras): so lange muss etwas festhängen, bevor überhaupt gefragt wird — the core's number, named here for callers. */
export const STALL_AFTER_MS = 3 * 24 * 60 * 60 * 1000;
/**
 * Frühestens so viel später wird derselbe Kontakt erneut gefragt. Der Stau
 * dauert an, die Frage soll trotzdem nicht bei jedem Wieder-Online rausgehen —
 * „wird damit keiner zugespammt" (Aras). The core's number, named here.
 */
export const RECHECK_AFTER_MS = 7 * 24 * 60 * 60 * 1000;

/** Was das Gerät mit dem gespeicherten Merker tut: lassen, löschen (nichts wartet), schreiben. */
type Save = "keep" | "remove" | "write";

/**
 * Innerhalb einer Sitzung wird ein Kontakt höchstens einmal gefragt. Fängt den
 * Netzfehler-Fall ab: der schreibt `checkedAt` bewusst NICHT fort, sonst würde
 * ein Aussetzer das 7-Tage-Fenster verbrennen — ohne diesen Riegel liefe die
 * Frage dann bei jedem Flush erneut.
 */
const askedThisSession = new Set<string>();

function loadLedger(): string | null {
  try { return localStorage.getItem(LEDGER_KEY); } catch { return null; }
}

/**
 * Die Uhr ablegen — still, aber GEFANGEN.
 *
 * **Bewusst NICHT ueber `writeLocal`** (1409h), aus demselben Grund wie die
 * Aufraeum-Marker in `chat-media.ts` und die Wetter-Zwischenspeicher: Der
 * ehrliche Weg zaehlt jede Ablehnung mit, und an diesem Zaehler haengt der
 * Riegel des Daten-Verteilers („ist bei DIESEM Vorgang etwas nicht in den
 * Speicher gekommen?", `0 App Module.md` 0.48). Diese Uhr laeuft im Hintergrund
 * auf einen Takt, nicht dort, wo ein Mensch gerade etwas ablegen wollte — sie
 * duerfte einen nebenher laufenden Abgleich nicht umstossen.
 *
 * Und der Verlust ist wirklich folgenlos: geht die Uhr verloren, faengt sie beim
 * naechsten Lauf neu an. Die Frage wird dann spaeter gestellt, nie falsch.
 */
function saveLedger(save: Save, ledger: string): void {
  if (save === "keep") return;
  try {
    if (save === "remove") localStorage.removeItem(LEDGER_KEY);
    else writeLocalBackground(LEDGER_KEY, ledger);
  } catch { /* Quota — dann startet die Uhr eben neu */ }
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
  const waiting = deliveryAsk<Array<{ peer: string; rooms: string[] }>>({ q: "stallWaiting", me: selfDeviceId, rooms: [...rooms] });
  const peers = waiting.map(({ peer }) => {
    const at = getDeviceLastSeen(peer);
    return { peer, seen: at ? Date.parse(at) : null, deleted: isDeletedAccountContact(peer), asked: askedThisSession.has(peer) };
  });
  const plan = deliveryAsk<{ ledger: string; save: Save; ask: string[] }>({ q: "stallPlan", ledger: loadLedger(), now, peers });
  saveLedger(plan.save, plan.ledger);
  let ledger = plan.ledger;
  let marked = false;
  for (const peerId of plan.ask) {
    askedThisSession.add(peerId);
    const status = await fetchAccountStatus(peerId);
    const checked = deliveryAsk<{ ledger: string; save: Save; gone: boolean }>({ q: "stallChecked", ledger, peer: peerId, at: Date.now(), status });
    ledger = checked.ledger;
    saveLedger(checked.save, ledger);
    if (!checked.gone) continue;
    markContactAccountDeleted(peerId);
    marked = true;
    for (const roomId of waiting.find((w) => w.peer === peerId)?.rooms ?? []) {
      try { await endTryingForRoom(roomId); }
      catch (err) {
        console.error(`[1831] Das Nein für "${roomId}" konnte nicht geschrieben werden — die Sendung wartet bis zu ihrer Frist weiter:`, err);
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
