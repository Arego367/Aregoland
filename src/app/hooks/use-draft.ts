/**
 * Aregoland — `useDraft`: Textfeld-Zustand, der den Neuaufbau überlebt (Support #91).
 *
 * Drop-in-Ersatz für `useState<string>("")` an jeder Stelle, an der der Nutzer
 * echten Text tippt:
 *
 *   const [text, setText] = useState("");
 *   const [text, setText] = useDraft(`chat:${roomId}`);
 *
 * Ab da schreibt jede Änderung nebenbei einen lokalen Entwurf (drafts.ts) und
 * jeder frische Mount holt ihn zurück. Ein leeres Feld heißt „nichts mehr
 * offen": `setText("")` löscht den Entwurf mit.
 *
 * **Beim Abschicken aber immer `clear()` nehmen, nicht `setText("")`.** Schließt
 * derselbe Klick die Komponente (Blatt zu, Modal zu), fasst React beide
 * Aktualisierungen zusammen: der Elternteil rendert, das Kind ist da schon aus
 * dem Baum genommen — und sein `setText("")` wird verworfen, ohne je gelaufen
 * zu sein. Der Entwurf bliebe liegen und der eben abgeschickte Text stünde beim
 * nächsten Öffnen wieder im Feld. `clear()` geht deshalb NICHT über den
 * React-Zustand, sondern löscht sofort im Speicher und schaltet das Sichern
 * danach ab.
 *
 * Zwei Feinheiten, die es braucht:
 *
 * * **Sofort sichern, wenn die App weggeht.** Der Auslöser des Ganzen war ein
 *   Telefonanruf mitten im Tippen. Genau dann feuert `visibilitychange` →
 *   `hidden`, und danach kann Android den Prozess jederzeit abräumen. Der
 *   Entwurf wird deshalb in diesem Moment ohne Verzögerung geschrieben, statt
 *   auf den Sammel-Timer zu warten.
 * * **Schlüssel-Wechsel** (anderer Chat, anderer Raum): der noch ausstehende
 *   Text gehört zum ALTEN Schlüssel und wird dorthin geschrieben, bevor der
 *   Entwurf des neuen Schlüssels geladen wird.
 *
 * `key === null` schaltet das Merken ab (z.B. solange die Ziel-ID noch nicht
 * feststeht) — der Hook verhält sich dann wie ein gewöhnliches `useState`.
 */

import { useState, useEffect, useRef, useCallback, type Dispatch, type SetStateAction } from "react";
import { readDraft, writeDraft, clearDraft } from "@/app/lib/drafts";

/**
 * Sammel-Fenster fürs Schreiben. Tippen soll nicht bei jedem Anschlag in den
 * Speicher (auf der Hülle hängt daran noch der native Speicher-Spiegel), aber
 * kurz genug, dass ein plötzlicher Abbruch höchstens den letzten Sekundenbruchteil
 * kostet. Beim Weggehen in den Hintergrund wird ohnehin sofort geschrieben.
 */
const WRITE_DELAY_MS = 400;

export function useDraft(
  key: string | null,
  initial = "",
): [string, Dispatch<SetStateAction<string>>, () => void] {
  // Beim ERSTEN Render schon den gespeicherten Entwurf nehmen, nicht erst in
  // einem Effekt nachreichen — sonst blitzt das leere Feld einmal auf und ein
  // Autofokus/Cursor säße an der falschen Stelle.
  const [value, setValue] = useState<string>(() => (key ? readDraft(key) || initial : initial));

  const keyRef = useRef(key);
  const valueRef = useRef(value);
  valueRef.current = value;
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /**
   * Der Entwurf ist erledigt (abgeschickt/verworfen) und darf nicht mehr
   * geschrieben werden — auch nicht von der Aufräum-Runde beim Abbau, die sonst
   * den eben gelöschten Text zurückschriebe.
   */
  const doneRef = useRef(false);

  /** Ausstehenden Text sofort in den Speicher schreiben. */
  const flush = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (doneRef.current) return;
    const k = keyRef.current;
    if (k) writeDraft(k, valueRef.current);
  }, []);

  /**
   * Entwurf abschließen: sofort löschen und nichts mehr nachschreiben. Der Weg
   * fürs Abschicken und fürs bewusste Verwerfen — er funktioniert auch dann
   * noch, wenn derselbe Klick die Komponente aus dem Baum nimmt (siehe
   * Kopfkommentar).
   */
  const clear = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    doneRef.current = true;
    const k = keyRef.current;
    if (k) clearDraft(k);
    valueRef.current = "";
    // Falls die Komponente doch weiterlebt (Formular bleibt offen), soll das
    // Feld auch sichtbar leer sein.
    setValue("");
  }, []);

  // Schlüssel-Wechsel: erst den offenen Text beim alten Schlüssel sichern,
  // dann den Entwurf des neuen laden. Der erste Lauf ist übersprungen — dort
  // hat der useState-Initialisierer oben schon gelesen.
  const firstRunRef = useRef(true);
  useEffect(() => {
    if (firstRunRef.current) {
      firstRunRef.current = false;
      keyRef.current = key;
      return;
    }
    flush();
    keyRef.current = key;
    // Neues Ziel = neuer Entwurf, also auch eine neue Chance zu sichern.
    doneRef.current = false;
    setValue(key ? readDraft(key) || initial : initial);
    // `initial` bewusst nicht in den Abhängigkeiten: es ist ein Startwert, kein
    // laufender Eingabewert — ein neu erzeugter Default-String pro Render würde
    // sonst den getippten Text überschreiben.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, flush]);

  // Tippen sammeln und verzögert schreiben.
  useEffect(() => {
    if (!key) return;
    // Bleibt das Formular nach dem Abschicken offen und der Nutzer tippt neu,
    // ist wieder etwas offen — die Sperre aus `clear()` fällt.
    if (value) doneRef.current = false;
    if (doneRef.current) return;
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      writeDraft(key, valueRef.current);
    }, WRITE_DELAY_MS);
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [key, value]);

  // App geht weg (Anruf, Home-Taste, App-Wechsel) oder die Eingabe wird
  // abgebaut: ohne Verzögerung sichern. Danach darf Android den Prozess
  // jederzeit abräumen.
  useEffect(() => {
    const onHidden = () => {
      if (document.visibilityState === "hidden") flush();
    };
    document.addEventListener("visibilitychange", onHidden);
    // `pagehide` deckt den Fall ab, in dem die Seite ohne
    // `visibilitychange` verschwindet (Navigation, Reload, Hüllen-Neustart).
    window.addEventListener("pagehide", flush);
    return () => {
      document.removeEventListener("visibilitychange", onHidden);
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, [flush]);

  return [value, setValue, clear];
}

/**
 * Wie {@link useDraft}, nur für einen strukturierten Entwurf statt eines
 * einzelnen Textfelds — etwa mehrere Antwortfelder in einem Formular.
 *
 * Der Wert wird als JSON abgelegt; `isEmpty` sagt, wann er als „nichts offen"
 * gilt und der Entwurf gelöscht wird (das Gegenstück zum leeren String beim
 * Text-Entwurf).
 */
export function useDraftValue<T>(
  key: string | null,
  initial: T,
  isEmpty: (value: T) => boolean,
): [T, Dispatch<SetStateAction<T>>, () => void] {
  const serialize = useCallback(
    (value: T) => (isEmpty(value) ? "" : JSON.stringify(value)),
    // `isEmpty` ist an jeder Aufrufstelle eine feste Prüfung; sie in die
    // Abhängigkeiten zu nehmen hieße, bei jedem Render neu zu serialisieren.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const [raw, setRaw, clearRaw] = useDraft(key, "");

  const value = useRef<T>(initial);
  // Aus dem Rohtext lesen, aber die Objekt-Identität halten, solange sich der
  // Text nicht ändert — sonst bekäme jeder Render ein neues Objekt und alle
  // Effekte, die daran hängen, liefen dauernd.
  const lastRawRef = useRef<string | null>(null);
  if (lastRawRef.current !== raw) {
    lastRawRef.current = raw;
    if (!raw) {
      value.current = initial;
    } else {
      try {
        value.current = JSON.parse(raw) as T;
      } catch {
        value.current = initial;
      }
    }
  }

  const setValue = useCallback<Dispatch<SetStateAction<T>>>(
    (next) => {
      setRaw((prevRaw) => {
        let prev: T;
        if (!prevRaw) {
          prev = initial;
        } else {
          try {
            prev = JSON.parse(prevRaw) as T;
          } catch {
            prev = initial;
          }
        }
        const resolved = typeof next === "function" ? (next as (p: T) => T)(prev) : next;
        return serialize(resolved);
      });
    },
    // `initial` bewusst außen vor: ein pro Render neu erzeugtes Default-Objekt
    // würde den Setter sonst bei jedem Render austauschen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [setRaw, serialize],
  );

  return [value.current, setValue, clearRaw];
}
