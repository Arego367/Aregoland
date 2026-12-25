/**
 * Erlaubnis zum Vorschau-Ersatz (Aufgabe 940) — der EINE Riegel davor, dass die
 * App ein schon vorhandenes Original lokal durch sein Vorschaubild ersetzt.
 *
 * Aras (940b): „Es ist nicht unser Problem, für jemanden aufzuräumen. Wir dürfen
 * gerne einen Hinweis geben, aber nicht eigenständig aufräumen. Dafür hätte ich
 * lieber einen Schalter, der uns quasi die Erlaubnis gibt, das zu tun."
 *
 * DEFAULT IST AUS — auf JEDEM Gerät, auch dem Hauptgerät. Ohne diese Erlaubnis
 * ersetzt kein Weg im Code ein vorhandenes Original durch eine Vorschau. Vorher
 * entschied das die Wahl „Behalten / Nur Vorschau" je Gerät mit, und die steht auf
 * jedem Gerät außer dem Hauptgerät standardmäßig auf „nur Vorschau" — es wurde also
 * weggeräumt, ohne dass je jemand gefragt wurde. Genau das ist hier abgestellt.
 *
 * WAS DIE ERLAUBNIS NICHT BETRIFFT:
 *  - Die Wahl „Behalten / Nur Vorschau" ([[10.12]]) behält ihre andere Bedeutung:
 *    was ein Gerät von sich aus VORAB holt und hält. Ein Gerät, das eine Datei nie
 *    hatte, muss sie nicht holen — da wird niemandem etwas weggenommen. Nur das
 *    Wegnehmen von schon Vorhandenem braucht die Erlaubnis.
 *  - Der lokale Wolke-Datei-Cache (`cloud-file-cache.ts`) darf weiter ohne
 *    Erlaubnis geleert werden: reine Kopien von Dateien, die ohnehin in der
 *    eigenen Cloud liegen — dort geht nichts verloren.
 *
 * WO SIE LIEGT: geräte-lokal in `localStorage`, KEIN Server-Feld (eiserne Regel —
 * der Server speichert nichts). Pro-Gerät-Schlüssel wie beim Speicher-Limit
 * (`storage-limit.ts`): `aregoland.media.reduce.consent.v1.<deviceId>`. So erbt ein
 * anderes Konto auf demselben Gerät die Erlaubnis nicht, und sie wandert nicht über
 * den Geräte-Abgleich mit — jedes Gerät wird einzeln gefragt.
 *
 * BEWUSST OHNE `identity.ts`-IMPORT: Dieses Modul hängt am heißen Reduktions-Pfad
 * von `chat-media.ts`/`diary-media.ts`, und die ziehen die Identitäts-Kette (die
 * beim Modul-Laden `window` anfasst) heute nicht mit herein. Die Geräte-Kennung
 * kommt darum direkt aus dem Identitäts-Eintrag im `localStorage` — dasselbe
 * Muster, das `identity.ts` intern für seine kleinen Lese-Helfer nutzt.
 */

import { writeLocal, localKeyFamily, type LocalKey } from "@/app/lib/local-store";
import { queryCard, CoreCard } from "@/app/lib/core/app-core";
/** Identitäts-Eintrag im localStorage (Quelle der Geräte-Kennung). */
const KEY_PREFIX = "aregoland.media.reduce.consent.v1.";

export const MEDIA_REDUCE_CONSENT_CHANGED_EVENT = "aregoland-media-reduce-consent-changed";

/** Geräte-Kennung aus dem Identitäts-Eintrag (`null`, wenn kein Konto geladen ist). */
export function ownDeviceId(): string | null {
  // 3906a: read raw by the core's account card (part `identity`).
  return queryCard<string | null>(CoreCard.Account, { identity: { q: "deviceIdRaw" } });
}

const consentKeyOf = localKeyFamily(KEY_PREFIX, {
  stays: "device",
  why: "Erlaubnis, auf DIESEM Gerät Originale durch Vorschauen zu ersetzen.",
});

/** 5988f: what counts as a yes, and how it is written, is the core's (card App part `chatmediabackup`). */
function ask<T>(q: string, a: unknown): T {
  return queryCard<T>(CoreCard.App, { chatmediabackup: { q, a: JSON.stringify(a) } });
}

function consentKey(): LocalKey | null {
  const deviceId = ownDeviceId();
  return deviceId ? consentKeyOf(deviceId) : null;
}

/**
 * Hat der Nutzer diesem Gerät erlaubt, vorhandene Originale durch ihr Vorschaubild
 * zu ersetzen, wenn der Platz eng wird? Default `false`.
 *
 * Ohne Konto/ohne lesbaren Speicher ebenfalls `false` — im Zweifel wird NICHT
 * weggeräumt (dieselbe Richtung wie die eiserne Regel „nie das einzige Exemplar
 * wegwerfen": lieber behalten als irrtümlich abgeben).
 */
export function mayReplaceOriginalWithPreview(): boolean {
  const key = consentKey();
  if (!key) return false;
  try {
    return ask<boolean>("consent", { raw: localStorage.getItem(key) });
  } catch {
    return false;
  }
}

/** Erlaubnis dieses Geräts setzen und Änderungs-Ereignis feuern. */
export function setMediaReduceConsent(allowed: boolean): void {
  const key = consentKey();
  if (!key) return;
  try {
    const raw = ask<string | null>("consentRaw", { allowed: !!allowed });
    if (raw !== null) writeLocal(key, raw);
    else localStorage.removeItem(key);
  } catch {
    /* Speicher gesperrt — best effort. */
  }
  try {
    window.dispatchEvent(new CustomEvent(MEDIA_REDUCE_CONSENT_CHANGED_EVENT));
  } catch {
    /* kein window (Test/SSR) — egal. */
  }
}

/** Auf Erlaubnis-Änderungen hören (z.B. aus einem anderen Screen). */
export function subscribeMediaReduceConsent(fn: () => void): () => void {
  window.addEventListener(MEDIA_REDUCE_CONSENT_CHANGED_EVENT, fn);
  return () => window.removeEventListener(MEDIA_REDUCE_CONSENT_CHANGED_EVENT, fn);
}
