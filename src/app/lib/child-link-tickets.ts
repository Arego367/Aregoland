/**
 * Der Einmal-Teil des Verwalter-Codes (Aufgabe 1357).
 *
 * Bis 1357 war der Code, den „Kind hinzufügen" zeigt, die nackte Geräte-Kennung
 * des Verwalters — `AG1k:<kennung>`. Die ist kein Geheimnis: jeder Kontakt hat
 * sie als `Contact.deviceId` liegen. Wer sie kannte, konnte dem Verwalter
 * jederzeit eine Bitte in die Inbox legen, beliebig oft. Die Bestätigung aus
 * 1353d verhindert zwar, dass daraus eine Verknüpfung wird — aber sie verlegt
 * den Schutz auf die Aufmerksamkeit eines Menschen, der immer wieder „möchte
 * dein Kind werden" wegtippen muss. Ein Schutz, der davon lebt, dass niemand
 * unachtsam auf *Bestätigen* tippt, ist keiner (**S12**: Schutz wird unmöglich
 * gemacht, nicht verboten).
 *
 * Der Code trägt darum seit 1357 einen zweiten Teil: `AG1k:<kennung>.<einmal>`.
 * Die Kennung bleibt im Klartext drin — der Verwalter-Anker (834) lebt davon,
 * dass das Kind sie unmittelbar aus dem Code bekommt und nie über den Server.
 * Neu ist daneben ein Wert, den **nur sieht, wer den Code wirklich vor sich
 * hatte**. Genau dort hört der Satz aus 1353d auf zu gelten („wer die Kennung
 * kennt, tippt sie ohnehin ein"): eine Kennung kann man kennen, ein Geheimnis
 * nicht raten.
 *
 * **Das ist keine Frist.** 1353d hat ausdrücklich entschieden, dass der Code
 * kein Ablauf-Datum bekommt — ein Ablauf auf einer öffentlichen Kennung schützt
 * nichts und behauptet Schutz (**S7**). Daran ändert sich nichts: Der Schutz
 * kommt hier aus *einmalig + geheim*, nicht aus der Uhr. Es gibt auch bewusst
 * **keinen zweiten Zeitgeber** — ein ausgestellter Teil lebt exakt so lange wie
 * die Bitte selbst ({@link CHILD_LINK_REQUEST_TTL_MS}, 24 h). Zwei Uhren, die um
 * Minuten auseinanderlaufen, wären nur eine neue Art, wie eine gültige Bitte
 * stirbt.
 *
 * **Der Server bekommt nichts zu halten** (**S2**). Ausgestellt und eingelöst
 * wird auf dem Verwalter-Gerät — also genau dort, wo auch die Zustimmung fällt.
 * Der Server sieht den Wert nur als Teil des unterschriebenen Strings; er prüft
 * damit die Unterschrift und legt ihn nirgends ab.
 *
 * **Verworfen wird stumm.** {@link claimChildLinkTicket} liefert nur `false`;
 * der Aufrufer ({@link acceptIncomingChildLinkRequest}) zeigt nichts an und
 * schickt nichts zurück — auch keine Absage. Eine Antwort wäre ein
 * Auskunfts-Schalter darüber, welche Kennung gerade ein Blatt offen hat.
 *
 * Rein lokal, pro Gerät (localStorage) — wie die beiden Bitten-Speicher
 * (`child-link-pending.ts` auf dem Kind-Gerät, `child-link-requests.ts` hier).
 */

import { isChildLinkTicket } from "@/app/auth/identity";
import { CHILD_LINK_REQUEST_TTL_MS } from "@/app/lib/child-link-pending";
import { dropLocal, readLocal, writeLocal, localKey } from "@/app/lib/local-store";

const KEY = localKey("aregoland_child_link_tickets", {
  stays: "secret",
  why: "Geheimer Einmal-Teil eines Verwalter-Codes, nur auf diesem Gerät ausgestellt und eingelöst.",
});

/**
 * 6 Bytes = 48 Bit, geschrieben als 12 Kleinbuchstaben-Hex — genau die Form, die
 * `CHILD_LINK_TICKET_RE` (`identity.ts`, dort liegt das Wire-Format des Codes)
 * verlangt. Über der Untergrenze von 40 Bit (1357f) und auf einer Byte-Grenze,
 * ohne den Code unnötig zu verlängern.
 *
 * Warum so viel weniger als die 130 Bit des Haus-QR (1133i): Dort rät man gegen
 * einen Server, der auf jeden Versuch antwortet. Hier rät man gegen ein fremdes
 * Gerät, das jeden Fehlversuch stumm wegwirft — der Rater erfährt nie, ob er
 * richtig lag, und jeder Versuch kostet ihn eine zugestellte Relay-Nachricht.
 * Nicht die Entropie ist die Grenze, sondern das Zustellen.
 */
const TICKET_BYTES = 6;

/**
 * Wie viele ausgestellte Teile das Gerät mitführt. Jedes Öffnen des Blattes legt
 * einen an; abgelaufene fliegen bei jedem Schreiben raus. 64 deckt „Blatt den
 * ganzen Tag immer wieder aufgemacht" ab, ohne dass der Speicher wächst
 * (ein Eintrag ist ~60 Byte).
 *
 * Läuft es doch über, fällt der ÄLTESTE weg. Eine Bitte, die dann eintrifft,
 * wird verworfen — das Kind sieht seine Bitte nach Ablauf als verfallen
 * (`settings.fskParentRequestExpired`) und lässt sich einen neuen Code zeigen.
 */
const MAX_TICKETS = 64;

/**
 * Was das Ausstellen zurueckgibt (1589): der Teil UND ob er wirklich liegt.
 *
 * Zwei Felder statt eines, weil der Aufrufer beides braucht und nur eins davon
 * raten koennte. `stored: false` bedeutet nicht „vielleicht" — es bedeutet, dass
 * dieses Geraet den Teil beim Eintreffen der Bitte nicht wiederfinden wird.
 */
export interface IssuedChildLinkTicket {
  /** Der ausgestellte Wert; gehoert in den Code (`createChildLinkPayload`). */
  ticket: string;
  /** Liegt er ab (Speicher oder Nachhol-Brett)? Sonst ist der Code tot. */
  stored: boolean;
}

interface IssuedTicket {
  /** Der ausgestellte Wert (Form: `CHILD_LINK_TICKET_RE`, 12 Hex-Zeichen). */
  ticket: string;
  /** Wann ausgestellt (Unix-ms) — gegen {@link CHILD_LINK_REQUEST_TTL_MS} gemessen. */
  issuedAt: number;
  /**
   * Kind-Kennung, die ihn eingelöst hat. Gesetzt heißt verbraucht.
   *
   * Der Eintrag bleibt trotzdem bis zum Ablauf stehen, und zwar aus zwei
   * Gründen: Das Kind stellt seine Bitte absichtlich mehrfach zu, bis sie
   * ankommt (`startChildLinkRequestFlusher`, alle 60 s) — jede Wiederholung
   * muss durchkommen, sonst verschwände die Bitte beim ersten erfolgreichen
   * Empfang aus der Liste des Verwalters. Und ein ANDERES Kind mit demselben
   * abfotografierten Teil muss abprallen; dafür muss dastehen, wem er gehört.
   */
  usedBy?: string;
}

/**
 * Lesen — ueber {@link readLocal}, nicht am Speicher vorbei (1589).
 *
 * Der Unterschied ist der ganze Fall: `writeLocal` legt einen abgelehnten Stand
 * aufs Nachhol-Brett (`local-store.ts`), damit er die Sitzung und den Neustart
 * uebersteht. Ein `localStorage.getItem` findet das Brett nicht. Der
 * ausgestellte Teil lag damit nirgends, wo ihn jemand wiederfindet — der
 * Verwalter zeigte einen QR, und JEDE Bitte darauf fiel stumm bei
 * {@link claimChildLinkTicket} durch. Gemessen in 1589: Speicher lehnt ab →
 * ausstellen liefert einen Teil, `claimChildLinkTicket` sagt `false`.
 */
function readAll(): IssuedTicket[] {
  try {
    const raw = readLocal(KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/**
 * Ablegen — `false` heisst, die Liste liegt NICHT so da (1409m).
 *
 * Das `try` von frueher ist weg: `writeLocal` wirft seit 1445 nicht mehr, es
 * MELDET. Ein Fangnetz um etwas, das nicht wirft, liest sich wie ein Schutz und
 * ist keiner.
 */
function writeAll(items: IssuedTicket[]): boolean {
  if (!items.length) { dropLocal(KEY); return true; }
  return writeLocal(KEY, JSON.stringify(items));
}

function isLive(entry: IssuedTicket, now: number): boolean {
  const age = now - entry.issuedAt;
  return Number.isFinite(age) && age >= 0 && age <= CHILD_LINK_REQUEST_TTL_MS;
}

/**
 * Einen frischen Einmal-Teil ausstellen und mitführen. Aufgerufen, wenn der
 * Verwalter „Kind hinzufügen" öffnet — jedes Öffnen würfelt neu, damit zwei
 * Kinder nacheinander nicht denselben Code bekommen.
 *
 * **Ein neu ausgestellter Teil macht die früheren NICHT ungültig**, und das ist
 * Absicht. Der naheliegende Gedanke wäre, immer nur den jüngsten gelten zu
 * lassen — dann stirbt ein abfotografierter Code, sobald der Verwalter das Blatt
 * noch einmal aufmacht. Der Gewinn ist aber klein: Wer den Code abfotografiert,
 * löst ihn in Sekunden ein, nicht später; und einmalig ist er ohnehin, das
 * Foto trägt also höchstens einen einzigen Versuch.
 *
 * Der Schaden wäre dagegen konkret und still. Ein Kind unterschreibt beim
 * Scannen und schickt die Bitte los, sobald es Netz hat — bei einem frisch
 * eingerichteten Gerät kann das Minuten später sein. Ein Verwalter, der in der
 * Zwischenzeit das Blatt für sein ZWEITES Kind öffnet, hätte damit die Bitte des
 * ersten weggeworfen, ohne dass einer der beiden je erführe, warum. Der Schutz
 * hier kommt aus *einmalig + geheim*; ein drittes, unsichtbares Ablauf-Ereignis
 * gehört nicht dazu.
 *
 * Alt werden die Teile trotzdem: nach {@link CHILD_LINK_REQUEST_TTL_MS} — exakt
 * dann, wenn auch die Bitte selbst nicht mehr gilt. Kein zweiter Zeitgeber.
 *
 * **`stored: false` heisst: den Code NICHT zeigen** (1589). Nahm der Speicher den
 * Teil nicht an — auch nicht aufs Nachhol-Brett —, kann dieses Geraet ihn spaeter
 * nicht wiedererkennen: die Bitte des Kindes prallt stumm ab
 * ({@link claimChildLinkTicket}), und zwar fuer immer und ohne dass irgendwo
 * etwas dazu steht. Genau das ist „ich scanne und es passiert nichts". Der
 * Aufrufer sagt dann, was fehlt und wer es aufloesen kann (**P14**), statt einen
 * QR hinzustellen, den er nicht einloesen wird (**P16**).
 */
export function issueChildLinkTicket(): IssuedChildLinkTicket {
  const bytes = new Uint8Array(TICKET_BYTES);
  crypto.getRandomValues(bytes);
  const ticket = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  const now = Date.now();
  const live = readAll().filter((e) => isLive(e, now));
  // 1589: Das Ergebnis wird GELESEN und weitergereicht. Vorher fiel es hier auf
  // den Boden — der Rueckgabewert war der Teil allein, also konnte der Aufrufer
  // gar nichts anderes tun als ihn zu zeigen. Ein QR, dessen Teil nirgends
  // liegt, ist ein „Ja" der App, das nicht wahr ist (**P16**).
  const stored = writeAll([...live, { ticket, issuedAt: now }].slice(-MAX_TICKETS));
  return { ticket, stored };
}

/**
 * Einen eingetroffenen Einmal-Teil einlösen. Liefert `true`, wenn DIESES Gerät
 * ihn ausgestellt hat, er nicht abgelaufen ist und ihn entweder noch niemand
 * verbraucht hat oder genau dieses Kind (Wiederholung derselben Bitte).
 *
 * Der Aufrufer prüft die Unterschrift des Kindes **vorher** — sonst verbrennt
 * ein gefälschter Rahmen mit einem abfotografierten Teil den Platz des echten
 * Kindes.
 */
export function claimChildLinkTicket(ticket: string, childId: string): boolean {
  if (!isChildLinkTicket(ticket) || !childId) return false;
  const now = Date.now();
  const all = readAll();
  const hit = all.find((e) => e.ticket === ticket);
  if (!hit || !isLive(hit, now)) return false;
  if (hit.usedBy && hit.usedBy !== childId) return false;
  if (!hit.usedBy) {
    hit.usedBy = childId;
    // Kein „verbraucht" abgelegt ⇒ nicht eingeloest (1409m). Sonst gilt der Teil
    // hier als verwendet und ist es nirgends: nach einem Neustart koennte ihn ein
    // ZWEITES Kind mit demselben abfotografierten Code einloesen — genau das, was
    // der Einmal-Teil verhindern soll (**S12**). Das echte Kind wiederholt seine
    // Bitte ohnehin im Minutentakt.
    if (!writeAll(all.filter((e) => isLive(e, now)))) return false;
  }
  return true;
}

/**
 * Nur für Prüfläufe: den Speicher leeren. In der App gibt es keinen Anlass —
 * abgelaufene Teile räumt jedes Ausstellen mit weg, und `localStorage.clear()`
 * beim Konto-Zurücksetzen nimmt den Rest.
 */
export function clearChildLinkTickets(): void {
  writeAll([]);
}
