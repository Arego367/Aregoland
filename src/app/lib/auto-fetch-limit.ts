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
import { CoreCard, queryCard } from "@/app/lib/core/app-core";

const KEY_PREFIX = "aregoland.autofetch.limit.v1.";

/*
 * 4933b: the rules are the core's (card App part `autopolicy`,
 * `core/src/cards/app/auto_policy.rs`, card 0 0.134.8): the default, how the
 * stored text reads back and is written, and which size may come unasked.
 * Numbers cross as `String(n)` (`Infinity` is „never ask"). The device's
 * store, its key and the change event stay here.
 */
function ask<T>(q: string, a: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.App, { autopolicy: { q, a: JSON.stringify(a) } });
}

export const AUTO_FETCH_LIMIT_CHANGED_EVENT = "aregoland-auto-fetch-limit-changed";

/**
 * Voreinstellung: bis hierher holt das Gerät von selbst. 200 MB seit 1490af
 * (Aras' Zahl für Videos in Momenten, 1490y); vorher 64 MB. Großzügig genug, dass
 * ein Foto oder ein kurzes Video einfach da ist (wie vor der Einstellung), und
 * klein genug, dass niemandem ungefragt Gigabyte über sein Mobilfunk-Netz auf
 * ein Handy gezogen werden, das den Platz vielleicht gar nicht hat.
 */
export function autoFetchDefaultBytes(): number {
  return ask<number>("defaultBytes", {});
}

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
  let raw: string | null = null;
  try {
    // 2941f: durch die Tür — ein vom Speicher abgelehnter, vom Nachhol-Brett
    // aufgefangener Stand ist die Wahl, die gilt (wie `transfer-gate.ts`).
    raw = key ? readLocal(key) : null;
  } catch {
    raw = null;
  }
  return Number(ask<string>("limitOf", { raw }));
}

/** Schwelle setzen und Änderungs-Ereignis feuern. */
export function saveAutoFetchLimit(limit: AutoFetchLimit): void {
  const key = limitKey();
  if (!key) return;
  writeLocal(key, ask<string>("rawOf", { limit: String(limit) }));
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
  return ask<boolean>("may", { size: String(sizeBytes), limit: String(limit) });
}
