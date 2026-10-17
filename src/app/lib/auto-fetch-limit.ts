/**
 * 870i — Ab welcher Größe fragt dieses Gerät nach, bevor es eine Datei von
 * selbst holt?
 *
 * Aras: „Das sollte der Nutzer selber entscheiden ab wann er gefragt werden
 * will. Vielleicht auch niemals, so wie bei mir." Die feste 64-MB-Schwelle ist
 * damit nur noch die VOREINSTELLUNG — wer nichts anfasst, merkt keinen
 * Unterschied.
 *
 * GERÄTE-LOKAL, nicht am Konto. Der Grund fürs Fragen ist gerätespezifisch:
 * Mobilfunk und knapper Speicher. Ein Rechner am Festnetz darf „nie fragen"
 * stehen haben, während dasselbe Konto auf dem Handy weiter gefragt wird —
 * dieselbe Linie wie beim Speicher-Limit (2.4.26) und beim Geräte-Speicher-Modus
 * (10.12). Der Wert reist darum nirgendwohin.
 *
 * ZENTRAL, nicht Haus-Chat-eigen. Er gilt überall, wo ein Gerät Bytes von sich
 * aus HOLT: der Haus-Chat (Card 6.85) und, seit 1490af, die Medien der Momente
 * (Card 11.9, `moment-media-receive.ts`) — der zweite Holer hängt hier statt an
 * einer eigenen Zahl. Im Direkt-Chat schiebt der Absender (Card 4.84), da gibt
 * es gar keinen Punkt zum Fragen.
 *
 * NICHT ZU VERWECHSELN mit der Rückfrage beim SENDEN (`handleFileSelect`, ab
 * 50 MB): die fragt den Absender, ob er eine große Datei wirklich abschicken
 * will. Hier geht es um den Empfänger.
 */

import { loadIdentity } from "@/app/auth/identity";
import { writeLocal, readLocal, localKeyFamily, type LocalKey } from "@/app/lib/local-store";

const KEY_PREFIX = "aregoland.autofetch.limit.v1.";

/** Gespeicherte Sonderfälle — alles andere ist eine Byte-Zahl. */
const NEVER_ASK = "unlimited";
const ALWAYS_ASK = "none";

export const AUTO_FETCH_LIMIT_CHANGED_EVENT = "aregoland-auto-fetch-limit-changed";

/**
 * Voreinstellung: bis hierher holt das Gerät von selbst. 200 MB seit 1490af
 * (Aras' Zahl für Videos in Momenten, 1490y); vorher 64 MB. Großzügig genug, dass
 * ein Foto oder ein kurzes Video einfach da ist (wie vor der Einstellung), und
 * klein genug, dass niemandem ungefragt Gigabyte über sein Mobilfunk-Netz auf
 * ein Handy gezogen werden, das den Platz vielleicht gar nicht hat.
 */
export const AUTO_FETCH_DEFAULT_BYTES = 200 * 1024 * 1024;

/**
 * Die Schwelle in Bytes. Zwei Sonderwerte, die dieselbe Vergleichs-Zeile
 * (`größe <= schwelle`) mit abdeckt, statt drei Fälle im Code zu verzweigen:
 *  * `Infinity` — nie fragen, alles selbst holen (Aras' eigener Fall).
 *  * `0` — immer fragen, nichts von selbst holen.
 */
export type AutoFetchLimit = number;

/** Nie fragen: alles wird selbst geholt. */
export const AUTO_FETCH_UNLIMITED: AutoFetchLimit = Infinity;
/** Immer fragen: nichts wird selbst geholt. */
export const AUTO_FETCH_NONE: AutoFetchLimit = 0;

const limitKeyOf = localKeyFamily(KEY_PREFIX, {
  stays: "device",
  why: "Ab welcher Größe nachgefragt wird, hängt an Netz und Speicher dieses Geräts.",
});

function limitKey(): LocalKey | null {
  const deviceId = loadIdentity()?.deviceId;
  return deviceId ? limitKeyOf(deviceId) : null;
}

/**
 * Die Schwelle dieses Geräts. Ohne Eintrag (und bei allem Unlesbaren) gilt die
 * Voreinstellung.
 *
 * Bewusst ein Wert-Vergleich statt eines Nachschlagens in einer Tabelle: ein
 * gespeicherter Wert wie `__proto__` liefert dort ein Objekt statt `undefined`,
 * und `??`/`||` greifen dann nicht (siehe Prototyp-Falle in der Doku).
 */
export function loadAutoFetchLimit(): AutoFetchLimit {
  const key = limitKey();
  if (!key) return AUTO_FETCH_DEFAULT_BYTES;
  try {
    // 2941f: durch die Tür — ein vom Speicher abgelehnter, vom Nachhol-Brett
    // aufgefangener Stand ist die Wahl, die gilt (wie `transfer-gate.ts`).
    const raw = readLocal(key);
    if (raw === null) return AUTO_FETCH_DEFAULT_BYTES;
    if (raw === NEVER_ASK) return AUTO_FETCH_UNLIMITED;
    if (raw === ALWAYS_ASK) return AUTO_FETCH_NONE;
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? n : AUTO_FETCH_DEFAULT_BYTES;
  } catch {
    return AUTO_FETCH_DEFAULT_BYTES;
  }
}

/** Schwelle setzen und Änderungs-Ereignis feuern. */
export function saveAutoFetchLimit(limit: AutoFetchLimit): void {
  const key = limitKey();
  if (!key) return;
  const raw =
    limit === AUTO_FETCH_UNLIMITED
      ? NEVER_ASK
      : limit <= 0
        ? ALWAYS_ASK
        : String(Math.floor(limit));
  writeLocal(key, raw);
  try {
    window.dispatchEvent(new CustomEvent(AUTO_FETCH_LIMIT_CHANGED_EVENT));
  } catch {
    /* kein window (Test/SSR) — egal. */
  }
}

/** Auf Änderungen hören (auch aus einem anderen Bildschirm/Tab). */
export function subscribeAutoFetchLimit(fn: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener(AUTO_FETCH_LIMIT_CHANGED_EVENT, fn);
  return () => window.removeEventListener(AUTO_FETCH_LIMIT_CHANGED_EVENT, fn);
}

/**
 * Darf dieses Gerät eine Datei dieser Größe ungefragt holen?
 *
 * EINE Zeile für alle drei Fälle: bei „nie fragen" ist die Schwelle
 * `Infinity` (jede Größe passt), bei „immer fragen" ist sie 0 (keine Datei
 * passt), sonst entscheidet der Vergleich.
 */
export function mayAutoFetch(sizeBytes: number, limit: AutoFetchLimit = loadAutoFetchLimit()): boolean {
  if (limit <= 0) return false;
  return sizeBytes <= limit;
}
