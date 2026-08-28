/**
 * Ehrlich in den Browser-Speicher schreiben — die EINE Stelle, an der ein
 * abgelehnter Schreibvorgang bemerkt wird (Aufgaben 1381 und 1445).
 *
 * Anlass: `localStorage.setItem` steckte app-weit in `try { … } catch { }`,
 * und der Aufrufer lief danach weiter, als wäre geschrieben worden. Bei den
 * Momenten hieß das: der Moment war nirgends, die Meldung „Neuer Moment" ging
 * trotzdem raus, das Paket reiste an die eigenen Geräte — und weil der
 * Verteiler einen Eintrag, den er hier nicht wiederfindet, als GELÖSCHT liest,
 * nahm er ihn dem Schwestergerät wieder weg. Aus einem stillen `catch` wurde
 * eine Löschung auf allen Geräten.
 *
 * Drei Sachen macht diese Stelle, und die drei gehören zusammen:
 *
 * 1. **Sie gibt zurück, ob geschrieben wurde.** Der Rückgabewert ist die
 *    einzige ehrliche Auskunft — ein Aufrufer, der ihn nicht liest, kann
 *    nichts behaupten, was er nicht weiß.
 * 2. **Sie merkt sich, welcher Schlüssel gerade nicht schreibbar ist.** Das
 *    ist ein ZUSTAND, kein Ereignis: er gilt so lange, bis derselbe Schlüssel
 *    wieder durchgeht. Genau daran hängt die Status-Karte an der betroffenen
 *    Stelle (`0 App Modul.md` 0.1.13), die stehen bleibt, bis es vorbei ist.
 * 3. **Sie legt das Abgelehnte auf ein Nachhol-Brett** ({@link readLocal},
 *    Aufgabe 1445). Nach **P16** gilt, was nicht abgelegt wurde, als nicht
 *    geschehen — es bleibt liegen und wird weiter versucht, statt still zu
 *    verschwinden. Eine Warteschlange, deren Eintrag am vollen Speicher
 *    scheitert, meldete bisher „leer" und damit „alles zugestellt". Solange die
 *    App läuft, hält das Brett den Stand, den der Speicher nicht annehmen
 *    wollte: `readLocal` gibt ihn zurück, und jeder spätere gelungene
 *    Schreibvorgang versucht ihn erneut abzulegen.
 *
 * **Nur im Speicher, mit Absicht.** Weder der Merker noch das Nachhol-Brett
 * wandern in den localStorage — der ist ja gerade das Problem. Nach einem
 * Neustart sind beide weg; ist der Speicher weiterhin voll, hebt den Merker der
 * nächste abgelehnte Schreibvorgang von selbst wieder. Ein Zustand, der sich nur
 * beweisen lässt, indem man es noch einmal versucht, gehört nicht aufbewahrt.
 * Dass das Brett einen Neustart nicht überlebt, ist die Grenze dieser Stelle und
 * genau der Grund, warum der Mensch es SEHEN muss (`0 App Modul.md` 0.1.13) —
 * ein Nachhol-Brett ersetzt keinen Platz auf dem Gerät.
 *
 * **Warum eine eigene Datei und nicht zehn sorgfältige Aufrufer:** ein
 * `catch { }` ist zwei Zeichen breit und in 94 Stellen dieser App
 * unbeobachtet. Eine Bitte an den nächsten Bauenden wäre ein Schalter und kein
 * Schutz (**S12**); ein Griff, der ohne Prüfung des Ergebnisses gar nicht
 * sinnvoll benutzbar ist, ist einer.
 */

/** Der Speicher hat einen Schreibvorgang abgelehnt oder wieder angenommen. */
export const LOCAL_WRITE_EVENT = "aregoland-local-write-changed";

/**
 * Warum nichts geschrieben wurde.
 *
 * * `full` — das Kontingent ist erschöpft (`QuotaExceededError`). Der Mensch
 *   kann das selbst auflösen: Platz schaffen.
 * * `blocked` — der Browser lässt uns überhaupt nicht schreiben (privates
 *   Fenster, gesperrter Seiten-Speicher). Da hilft kein Aufräumen.
 *
 * Der Unterschied zählt, weil die Absage sagen muss, WER sie auflösen kann
 * (**P14**) — ein „schaff Platz" an jemanden, dessen Browser gar nichts
 * speichert, schickt ihn ins Leere.
 */
export type LocalWriteFailure = "full" | "blocked";

/**
 * Schlüssel → der abgelehnte Versuch. Leer = alles schreibbar.
 *
 * `chars` ist die Größe, die nicht mehr hineinpasste. Sie steht hier, damit der
 * Merker wieder WEGGEHT: nimmt der Speicher später irgendwo ebenso viele Zeichen
 * an, beweist dieser Eintrag nichts mehr. Ohne das klebte er an einem Schlüssel,
 * den vielleicht nie wieder jemand schreibt (eine Leitungs-Outbox etwa) — und
 * die Status-Karte stünde nach dem Aufräumen weiter da (`0 App Modul.md`
 * 0.1.13: sie bleibt, bis es WIRKLICH vorbei ist, nicht länger).
 */
const failing = new Map<string, { reason: LocalWriteFailure; chars: number }>();

/**
 * Nachhol-Brett: Schlüssel → der Stand, den der Speicher NICHT annahm.
 *
 * Gedeckelt, und zwar bewusst knapp: Was hier liegt, liegt im Arbeitsspeicher
 * eines Geräts, dessen Speicher gerade nicht mehr mitmacht. Die Warteschlangen,
 * um die es geht (Zustellungen, Freigaben, Widerrufe), sind kleine Listen aus
 * Kennungen und Zeitstempeln — die passen zigfach hinein. Ein einzelner Moment
 * mit Video (~4 Mio. Zeichen) passt mit Absicht NICHT: große Inhalte kürzen
 * ihren eigenen Bestand und sagen es (`moments.ts`, `chats.ts`), sie brauchen
 * kein Brett. Passt etwas nicht, ist die Auskunft dieselbe — `false`, und der
 * Merker steht — nur eben ohne zweiten Versuch.
 */
const shelf = new Map<string, string>();
const SHELF_MAX_CHARS = 512 * 1024;
const SHELF_TOTAL_CHARS = 2 * 1024 * 1024;

/**
 * Wie oft der Speicher bisher einen Schreibvorgang abgelehnt hat.
 *
 * Ein Zählerstand allein sagt nichts; interessant ist die DIFFERENZ um einen
 * Abschnitt herum. Damit lässt sich eine Frage beantworten, die man sonst nur
 * an jeder einzelnen Stelle beantworten könnte: „ist bei DIESEM Vorgang etwas
 * nicht in den Speicher gekommen?" Der Verteiler nutzt genau das
 * ({@link localWriteRejections} in `sync-engine.ts`): ein Topf, der eine
 * Fern-Änderung mit „übernommen" quittiert, während nebenher ein Schreibvorgang
 * abgelehnt wurde, hat sie eben NICHT übernommen — und darf sie nicht als
 * vorhanden verbuchen. Ein Topf muss dafür nichts von dieser Stelle wissen.
 */
let rejections = 0;

export function localWriteRejections(): number {
  return rejections;
}

function shelfChars(): number {
  let n = 0;
  for (const [key, value] of shelf) n += key.length + value.length;
  return n;
}

function emit(): void {
  if (typeof window === "undefined") return;
  try { window.dispatchEvent(new Event(LOCAL_WRITE_EVENT)); } catch { /* kein window (Test/SSR) */ }
}

/**
 * Ein volles Kontingent von einem gesperrten Speicher unterscheiden.
 *
 * Die Browser sind sich beim Namen nicht einig: Chromium wirft
 * `QuotaExceededError` (Code 22), Firefox `NS_ERROR_DOM_QUOTA_REACHED`
 * (Code 1014), ältere Safari-Stände `QUOTA_EXCEEDED_ERR`. Geprüft wird darum
 * breit — und im Zweifel gilt „voll": das ist der Fall, den der Mensch selbst
 * auflösen kann, und ein falsches „dein Browser speichert nicht" wäre die
 * unangenehmere Fehlauskunft.
 */
function classify(error: unknown): LocalWriteFailure {
  const name = (error as { name?: unknown })?.name;
  const code = (error as { code?: unknown })?.code;
  if (name === "SecurityError") return "blocked";
  if (code === 22 || code === 1014) return "full";
  if (typeof name === "string" && /quota/i.test(name)) return "full";
  return "full";
}

/**
 * Schreiben und ehrlich zurückgeben, ob es geklappt hat. `false` heißt: es
 * liegt NICHTS unter diesem Schlüssel — der bisherige Stand steht unverändert
 * weiter da.
 */
export function writeLocal(key: string, value: string): boolean {
  const chars = key.length + value.length;
  try {
    localStorage.setItem(key, value);
    shelf.delete(key);
    // Der eigene Schlüssel ist direkt bewiesen; alle anderen Merker, die auf
    // eine nicht größere Menge zeigen, sind damit ebenfalls überholt.
    let changed = failing.delete(key);
    for (const [other, tried] of failing) {
      if (tried.chars <= chars) { failing.delete(other); changed = true; }
    }
    // Es ging wieder etwas hinein — also die Nachzügler noch einmal versuchen.
    if (retryShelf()) changed = true;
    if (changed) emit();
    return true;
  } catch (error) {
    rejections += 1;
    const reason = classify(error);
    const before = failing.get(key);
    failing.set(key, { reason, chars });
    shelve(key, value);
    if (before?.reason !== reason) emit();
    return false;
  }
}

/** Einen abgelehnten Stand aufs Brett legen, solange der Deckel es hergibt. */
function shelve(key: string, value: string): void {
  shelf.delete(key); // der neue Stand ersetzt den alten — auch beim Messen
  if (key.length + value.length > SHELF_MAX_CHARS) return;
  if (shelfChars() + key.length + value.length > SHELF_TOTAL_CHARS) return;
  shelf.set(key, value);
}

/**
 * Die Nachzügler noch einmal ablegen. Läuft nach jedem gelungenen Schreibvorgang
 * — der ist der einzige Beleg dafür, dass wieder Platz da ist. Meldet, ob
 * dadurch ein Merker wegfiel.
 */
function retryShelf(): boolean {
  if (!shelf.size) return false;
  let changed = false;
  for (const [key, value] of [...shelf]) {
    try {
      localStorage.setItem(key, value);
      shelf.delete(key);
      if (failing.delete(key)) changed = true;
    } catch {
      break; // immer noch voll — die restlichen sparen wir uns
    }
  }
  return changed;
}

/**
 * Lesen — und dabei sehen, was der Speicher nicht annehmen wollte.
 *
 * Das Gegenstück zu {@link writeLocal}: liegt für den Schlüssel ein abgelehnter
 * Stand auf dem Nachhol-Brett, ist DAS der Stand, den die App gemeint hat. Wer
 * hier liest statt direkt am `localStorage`, meldet eine Warteschlange nicht als
 * „leer", nur weil das Einreihen scheiterte (**P16**).
 *
 * `null` heißt: unter diesem Schlüssel liegt nichts (auch nicht auf dem Brett).
 */
export function readLocal(key: string): string | null {
  const shelved = shelf.get(key);
  if (shelved !== undefined) return shelved;
  try { return localStorage.getItem(key); } catch { return null; }
}

/**
 * Eine Liste ablegen — leer heißt, der Schlüssel kommt weg (das ist überall in
 * der App das Muster für „nichts mehr offen"). Rückgabe wie {@link writeLocal}.
 */
export function writeLocalList(key: string, items: readonly unknown[]): boolean {
  if (!items.length) { dropLocal(key); return true; }
  return writeLocal(key, JSON.stringify(items));
}

/**
 * Alle Schlüssel einer Familie — inklusive derer, die nur auf dem Nachhol-Brett
 * liegen. Die Raum-Warteschlangen legen je Raum EINEN Schlüssel an
 * (`aregoland_pinboard_pending_<Raum>`) und fragen beim Zustellen ab, welche
 * Räume überhaupt etwas offen haben. Wer dafür nur den `localStorage` abläuft,
 * übersieht genau den Raum, dessen Einreihen am vollen Speicher scheiterte —
 * und stellt ihm nie wieder etwas zu.
 */
export function listLocalKeys(prefix: string): string[] {
  const keys = new Set<string>();
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith(prefix)) keys.add(key);
    }
  } catch { /* Speicher gesperrt */ }
  for (const key of shelf.keys()) if (key.startsWith(prefix)) keys.add(key);
  return [...keys];
}

/**
 * Eine Liste lesen, die über {@link writeLocalList} abgelegt wurde. Alles, was
 * kein Array ist (kaputter Stand, fremder Schreiber), zählt als leer.
 */
export function readLocalList<T>(key: string): T[] {
  try {
    const raw = readLocal(key);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

/**
 * Schlüssel wegnehmen. Löschen macht Platz statt ihn zu verbrauchen und geht
 * darum auch bei vollem Speicher — es hebt den Merker für diesen Schlüssel
 * gleich mit auf.
 */
export function dropLocal(key: string): void {
  try { localStorage.removeItem(key); } catch { /* Speicher gesperrt */ }
  shelf.delete(key);
  let changed = failing.delete(key);
  // Wegnehmen schafft Platz — der beste Moment für die Nachzügler.
  if (retryShelf()) changed = true;
  if (changed) emit();
}

/**
 * Wird gerade einer dieser Schlüssel abgewiesen? Ein Eintrag zählt, wenn er
 * genau passt ODER mit dem übergebenen Anfang beginnt — so deckt ein einziger
 * Aufruf auch eine Schlüssel-Familie ab (`aregoland_moments_pending_<Raum>`).
 * Ohne Argument: irgendetwas in der App.
 */
export function localWriteFailure(...keysOrPrefixes: string[]): LocalWriteFailure | null {
  if (!failing.size) return null;
  if (!keysOrPrefixes.length) return failing.values().next().value?.reason ?? null;
  for (const [key, tried] of failing) {
    if (keysOrPrefixes.some((k) => key === k || key.startsWith(k))) return tried.reason;
  }
  return null;
}

/** Auf Änderungen am Schreib-Zustand hören (für die Status-Karte). */
export function subscribeLocalWrite(fn: () => void): () => void {
  window.addEventListener(LOCAL_WRITE_EVENT, fn);
  return () => window.removeEventListener(LOCAL_WRITE_EVENT, fn);
}

/** Nur für Prüfläufe: den Merker zurücksetzen. */
export function resetLocalWriteState(): void {
  const had = failing.size > 0;
  failing.clear();
  shelf.clear();
  if (had) emit();
}
