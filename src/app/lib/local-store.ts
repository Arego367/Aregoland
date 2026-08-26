/**
 * Ehrlich in den Browser-Speicher schreiben — die EINE Stelle, an der ein
 * abgelehnter Schreibvorgang bemerkt wird (Aufgabe 1381).
 *
 * Anlass: `localStorage.setItem` steckte app-weit in `try { … } catch { }`,
 * und der Aufrufer lief danach weiter, als wäre geschrieben worden. Bei den
 * Momenten hieß das: der Moment war nirgends, die Meldung „Neuer Moment" ging
 * trotzdem raus, das Paket reiste an die eigenen Geräte — und weil der
 * Verteiler einen Eintrag, den er hier nicht wiederfindet, als GELÖSCHT liest,
 * nahm er ihn dem Schwestergerät wieder weg. Aus einem stillen `catch` wurde
 * eine Löschung auf allen Geräten.
 *
 * Zwei Sachen macht diese Stelle, und beide gehören zusammen:
 *
 * 1. **Sie gibt zurück, ob geschrieben wurde.** Der Rückgabewert ist die
 *    einzige ehrliche Auskunft — ein Aufrufer, der ihn nicht liest, kann
 *    nichts behaupten, was er nicht weiß.
 * 2. **Sie merkt sich, welcher Schlüssel gerade nicht schreibbar ist.** Das
 *    ist ein ZUSTAND, kein Ereignis: er gilt so lange, bis derselbe Schlüssel
 *    wieder durchgeht. Genau daran hängt die Status-Karte an der betroffenen
 *    Stelle (`0 App Modul.md` 0.1.13), die stehen bleibt, bis es vorbei ist.
 *
 * **Nur im Speicher, mit Absicht.** Der Merker wandert nicht in den
 * localStorage — der ist ja gerade das Problem. Nach einem Neustart ist er
 * weg; ist der Speicher weiterhin voll, hebt ihn der nächste abgelehnte
 * Schreibvorgang von selbst wieder. Ein Zustand, der sich nur beweisen lässt,
 * indem man es noch einmal versucht, gehört nicht aufbewahrt.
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
    // Der eigene Schlüssel ist direkt bewiesen; alle anderen Merker, die auf
    // eine nicht größere Menge zeigen, sind damit ebenfalls überholt.
    let changed = failing.delete(key);
    for (const [other, tried] of failing) {
      if (tried.chars <= chars) { failing.delete(other); changed = true; }
    }
    if (changed) emit();
    return true;
  } catch (error) {
    const reason = classify(error);
    const before = failing.get(key);
    failing.set(key, { reason, chars });
    if (before?.reason !== reason) emit();
    return false;
  }
}

/**
 * Schlüssel wegnehmen. Löschen macht Platz statt ihn zu verbrauchen und geht
 * darum auch bei vollem Speicher — es hebt den Merker für diesen Schlüssel
 * gleich mit auf.
 */
export function dropLocal(key: string): void {
  try { localStorage.removeItem(key); } catch { /* Speicher gesperrt */ }
  if (failing.delete(key)) emit();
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
  if (failing.size) { failing.clear(); emit(); }
}
