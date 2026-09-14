/**
 * „Dieses Gerät steht nicht in der Geräte-Liste des Kontos" (Aufgabe 1131b, S6).
 *
 * Ein aus dem Konto entferntes Gerät merkte davon bisher nichts. Die sichtbare
 * Spur (`removed-devices.ts`) entsteht ausdrücklich nur auf den VERBLEIBENDEN
 * Geräten, und das signierte Widerruf-Flag → `lockDevice("removed")` greift in
 * zwei Fällen nicht: es kam nicht durch (das Hinterlegen ist seit 1029 „Bemühen,
 * keine Bedingung"), oder der Aussteller steht nicht im Roster des Ziels
 * (`device-revocation.ts`; das ist richtig so und bleibt). Das Gerät fiel also
 * aus dem Konto und sagte es niemandem — genau das verbietet S6.
 *
 * **Kein Riegel.** Die Registry-Antwort ist nicht signiert und nicht gegen das
 * Roster prüfbar; aus ihr folgt hier NIE eine Sperre — sonst wäre der Server
 * genau die Waffe, die ihm 2.7.11 ausdrücklich nicht gibt (S9, S10). Die App
 * läuft normal weiter, die Notfall-Hilfe bleibt erreichbar (R3). `lockDevice`
 * hängt unverändert allein am signierten Flag; von hier führt kein Weg dorthin.
 *
 * **Zustand, nicht Nachricht.** Was hier steht, ist reine Beweislage: der
 * Hinweis wird daraus abgeleitet und endet von selbst, sobald das eigene Gerät
 * wieder in einer Antwort steht. Kein Wegklicken, keine Frist — anders als die
 * Notiz in `removed-devices.ts`, die eine Nachricht über ein ANDERES Gerät ist
 * und darum verfällt.
 *
 * Speicher (localStorage): `aregoland_device_unlisted` — profil-gebunden wie
 * jeder `aregoland_*`-Schlüssel (profiles.ts swappt ihn beim Profil-Wechsel mit).
 */

import type { OwnRegistryEntryState } from "@/app/auth/identity";
import { writeLocal, localKey } from "@/app/lib/local-store";

const STORAGE_KEY = localKey("aregoland_device_unlisted", {
  stays: "device",
  why: "Beweislage, dass DIESES Gerät nicht in der Geräte-Liste des Kontos steht.",
});

/** Feuert, wenn der abgeleitete Hinweis erscheint oder verschwindet. */
export const DEVICE_UNLISTED_EVENT = "aregoland-device-unlisted-changed";

/**
 * Die Entprellung. Ein Fehlalarm sagt einem Nutzer, sein Gerät gehöre nicht
 * mehr zum Konto, und bewegt ihn zum Neu-Koppeln oder lokalen Löschen — ein
 * Schaden, den wir selbst ausgelöst hätten. Darum drei Bedingungen, die
 * zusammen erst nach einem Tag echter Abwesenheit aufgehen:
 *
 * * `MIN_CONFIRMATIONS` — eine einzelne Antwort bestätigt nichts.
 * * `MIN_GAP_MS` — zwei Abrufe im selben Atemzug sind EIN Abruf. Der Seed läuft
 *   im 60-s-Takt; ohne diesen Abstand wären „drei Bestätigungen" nach drei
 *   Minuten Laufzeit voll, also nicht unabhängig.
 * * `MIN_SPAN_MS` — Funkloch, Server-Neustart und ein hängender Abruf sind
 *   Sache von Minuten bis Stunden. Was einen ganzen Tag über mehrere getrennte
 *   Abrufe hinweg fehlt, fehlt nicht transient.
 * * `MAX_STEP_MS` — wieviel EIN Abstand höchstens zur Spanne beitragen darf
 *   (1131m). Die Spanne wird nicht als `zuletzt − zuerst` gerechnet, sondern aus
 *   den einzelnen Abständen aufsummiert, und jeder wird hier gekappt. Sonst
 *   reicht ein Uhr-Sprung nach VORN, um den Tag vorzutäuschen: ein Gerät ohne
 *   gepufferte Uhr startet mit altem Datum, wird per Netz korrigiert — und der
 *   eine Schritt über Jahre hätte die Spanne allein gefüllt. Gekappt bleibt er
 *   ein halber Tag, und es braucht einen zweiten echten Abstand. Bei normalen
 *   Abständen (Minuten bis Stunden) ändert die Kappung nichts; wo sie greift,
 *   macht sie die Wartezeit nur länger, nie kürzer — die Zusage „seit über
 *   einem Tag" bleibt also in jedem Fall wahr.
 */
const MIN_CONFIRMATIONS = 3;
const MIN_GAP_MS = 60 * 60_000;
const MIN_SPAN_MS = 24 * 60 * 60_000;
const MAX_STEP_MS = 12 * 60 * 60_000;

interface Evidence {
  /** Wann zuletzt bestätigt — Bezug für Mindest-Abstand und Uhr-Rücksprung. */
  lastAt: number;
  /** Wie viele Abrufe mit Mindest-Abstand es bestätigt haben. */
  count: number;
  /** Summe der ANERKANNTEN Abstände zwischen den Bestätigungen (je gekappt). */
  spanMs: number;
}

function read(): Evidence | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<Evidence> | null;
    if (!parsed || typeof parsed !== "object") return null;
    const { lastAt, count, spanMs } = parsed;
    // Alles, was nicht die volle Form hat, gilt als keine Beweislage — auch die
    // Vorform mit `firstAt` statt `spanMs` (1131m). Neu anfangen ist hier immer
    // die sichere Richtung: der Hinweis wird dadurch später, nie früher.
    if (!Number.isFinite(lastAt) || !Number.isFinite(count) || !Number.isFinite(spanMs)) return null;
    return { lastAt: lastAt as number, count: count as number, spanMs: spanMs as number };
  } catch {
    return null;
  }
}

function write(ev: Evidence | null): void {
  try {
    if (ev) writeLocal(STORAGE_KEY, JSON.stringify(ev));
    else localStorage.removeItem(STORAGE_KEY);
  } catch { /* Quota / gesperrter Speicher — die Beweislage baut sich neu auf */ }
}

function derive(ev: Evidence | null): boolean {
  if (!ev) return false;
  return ev.count >= MIN_CONFIRMATIONS && ev.spanMs >= MIN_SPAN_MS;
}

/** Steht dieses Gerät nach mehreren unabhängigen Abrufen nicht in der Liste? */
export function isDeviceUnlisted(): boolean {
  return derive(read());
}

/**
 * Eine Registry-Antwort verbuchen — gefüttert aus dem Geräte-Abgleich
 * (`seedKnownDevices`), der die Liste ohnehin regelmäßig holt.
 *
 * * `listed` — das eigene Gerät steht drin: die Beweislage ist hinfällig und
 *   wird gelöscht. Damit endet der Hinweis von selbst, ohne Zutun des Nutzers.
 * * `unanswered` — keine brauchbare Antwort (Funkloch, Registry weg, leere
 *   Liste). Bestätigt nichts und widerlegt nichts: die Beweislage bleibt
 *   unangetastet stehen, es wird aber auch nichts hinzugezählt (S10).
 * * `missing` — es kam eine Antwort ohne das eigene Gerät. Zählt, aber nur mit
 *   Mindest-Abstand zum letzten Mal.
 */
export function noteOwnRegistryEntry(state: OwnRegistryEntryState): void {
  if (state === "unanswered") return;

  const before = read();
  const wasVisible = derive(before);

  if (state === "listed") {
    if (before) write(null);
    if (wasVisible) notifyChanged();
    return;
  }

  const now = Date.now();

  if (before && now < before.lastAt) {
    // Die Uhr ist zurückgesprungen (falsche Uhr beim Start und danach gestellt,
    // Zeit-Korrektur aus dem Netz, von Hand verstellt). Ein Bezugspunkt aus der
    // Zukunft macht jede Spanne wertlos — und den Anfang einfach auf die
    // zurückgesprungene Zeit zu setzen wäre das Schlimmste: sobald die Uhr wieder
    // stimmt, sähe die Spanne nach Tagen aus und der Hinweis ginge nach zwei
    // Stunden auf. Darum wird die Beweislage verworfen und baut sich mit der
    // korrigierten Uhr neu auf. Lieber einmal von vorn — auch wenn dabei ein
    // schon stehender Hinweis geht und einen Tag später wiederkommt — als einer,
    // den eine schiefe Uhr aufgehen lässt.
    write(null);
    if (wasVisible) notifyChanged();
    return;
  }

  let next: Evidence;
  if (!before) {
    next = { lastAt: now, count: 1, spanMs: 0 };
  } else if (now - before.lastAt < MIN_GAP_MS) {
    return; // derselbe Atemzug — kein unabhängiger Abruf, nichts zu buchen
  } else {
    // 1131m: Der Abstand geht GEKAPPT in die Spanne ein. Ein Sprung nach vorn
    // (altes Datum beim Start, danach Zeit-Korrektur aus dem Netz) ist derselbe
    // Fall wie der Rücksprung oben: einem Bezugspunkt, dem man nicht trauen
    // kann, darf die Spanne nicht gehören. Gekappt kostet er einen halben Tag
    // statt Jahre, und der Tag muss weiterhin aus echten Abständen zusammen-
    // kommen.
    next = {
      lastAt: now,
      count: before.count + 1,
      spanMs: before.spanMs + Math.min(now - before.lastAt, MAX_STEP_MS),
    };
  }

  write(next);
  if (derive(next) !== wasVisible) notifyChanged();
}

function notifyChanged(): void {
  try { window.dispatchEvent(new Event(DEVICE_UNLISTED_EVENT)); } catch { /* SSR/Tests */ }
}
