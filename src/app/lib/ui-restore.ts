/**
 * Aregoland — „Wo war ich?" über einen Neuaufbau der Oberfläche hinweg (Support #91).
 *
 * Die App hält ihren Ort in gewöhnlichem React-State (`currentScreen` &
 * Begleiter in `App.tsx`). Baut die Oberfläche neu auf, ist der Ort weg und
 * die App startet auf dem eingestellten Startbildschirm. Auf Android passiert
 * genau das ungefragt: das System räumt eine App im Hintergrund ab und baut die
 * WebView beim Zurückkommen neu auf — ein Telefonanruf mitten in der Nutzung
 * reicht. Für den Nutzer ist das kein Neustart; er will da weitermachen, wo er
 * war.
 *
 * Dieses Modul merkt den Ort deshalb lokal mit und gibt ihn beim Start zurück.
 * Alles bleibt auf dem Gerät (`localStorage`) — nichts davon geht an den Server
 * (eiserne Regel „Der Server speichert NICHTS") und nichts in die Wolken-
 * Sicherung (deren Schlüssel-Liste ist eine Positiv-Liste ohne diesen Eintrag).
 *
 * **Abgrenzung zum Startbildschirm (2.4.35).** Die Einstellung gilt für den
 * echten Kaltstart — wenn der Nutzer die App selbst geschlossen hat. Ob er das
 * getan hat oder Android sie im Hintergrund abgeräumt hat, lässt sich von innen
 * NICHT unterscheiden: beide Fälle enden in demselben frischen Prozess, und das
 * letzte Ereignis, das die App sieht, ist in beiden Fällen dasselbe „ich gehe in
 * den Hintergrund". Deshalb entscheidet das Alter des Merkers
 * ({@link SPOT_MAX_AGE_MS}): frisch genug → zurück an die Stelle, sonst →
 * Startbildschirm. Im Zweifel gewinnt die Stelle; eine verlorene Stelle ärgert,
 * eine wiederhergestellte zerstört nie etwas.
 *
 * Die App-Sperre wird davon nicht berührt: sie liegt als Vollbild-Ebene über
 * der App (`LockScreen`), unabhängig davon, welcher Bildschirm darunter steht.
 * Erst die Sperre, dann die Stelle.
 */

import { writeLocal, localKey, dropLocal } from "@/app/lib/local-store";
const STORAGE_KEY = localKey("aregoland_last_spot", {
  stays: "device",
  why: "„Wo war ich?“ nach einem Neuaufbau der Oberfläche auf diesem Gerät.",
});

/**
 * So frisch muss der Merker sein, damit die Stelle wiederhergestellt wird.
 *
 * 12 Stunden decken alles ab, was aus Nutzersicht „ich war doch gerade noch
 * drin" ist: ein Telefonat, ein Arbeitstag mit der App im Hintergrund, eine
 * Nacht. Wer die App länger nicht angefasst hat, kommt zum eingestellten
 * Startbildschirm zurück — sonst wäre die Einstellung für aktive Nutzer
 * faktisch wirkungslos.
 */
export const SPOT_MAX_AGE_MS = 12 * 60 * 60 * 1000;

/** Der offene Chat, wenn der Ort `chatConversation` ist. */
export interface ChatSpot {
  id: string;
  name: string;
  avatarUrl: string;
  isGroup: boolean;
  roomId: string;
}

/** Der offene Ort im Haus-Modul, wenn der Bildschirm `spaces` ist. */
export interface SpaceSpot {
  spaceId: string;
  /** Reiter innerhalb des Hauses (Chat, Aufgaben, …), falls bekannt. */
  tab?: string;
  /** Offener Kanal im Haus-Chat, falls einer offen war. */
  channelId?: string;
}

export interface UiSpot {
  screen: string;
  chat?: ChatSpot | null;
  space?: SpaceSpot | null;
  /** Gruppen-Profil (`groupProfile`). */
  groupId?: string | null;
  /** Wohin „Zurück" aus Profil/QR/Einstellungen/Hilfe führt. */
  returnTo?: string;
  /** Zeitpunkt der letzten Änderung. */
  at: number;
}

/**
 * Bildschirme, an die zurückgekehrt werden darf.
 *
 * Bewusst OHNE `qrcode`: dort läuft ein Kamera-Scanner: von selbst in einem
 * offenen Sucher zu landen wäre übergriffig. Alles andere ist ein Ort, den der
 * Nutzer bewusst aufgesucht hat.
 *
 * This list says nothing about whether the account may still SEE the screen:
 * a spot remembered before a level drop can name a tile that is gone now. That
 * check is `isTileReachable` (`tile-gate.ts`), applied where the spot is opened
 * (`restoreSpot` in App.tsx) — 2942j.
 */
const RESTORABLE_SCREENS = new Set([
  "dashboard",
  "menschen",
  "spaces",
  "calendar",
  "discover",
  "world",
  "cloud",
  "weather",
  "money",
  "kreis",
  "diary",
  "passwords",
  "cooking",
  "chatConversation",
  "groupProfile",
  "settings",
  "profile",
  "help",
  "family",
]);

export function isRestorableScreen(screen: string): boolean {
  return RESTORABLE_SCREENS.has(screen);
}

/**
 * Ziele, die „Zurück" aus Profil/QR/Einstellungen/Hilfe ansteuern darf. Eigene,
 * engere Liste als {@link RESTORABLE_SCREENS} — ein alter oder verfälschter Wert
 * schlüge sonst erst viel später zu, wenn der Nutzer „Zurück" antippt, und
 * landete auf einem leeren Bildschirm.
 */
const RETURN_TARGETS = new Set([
  "dashboard",
  "menschen",
  "spaces",
  "calendar",
  "discover",
  "world",
  "cloud",
  "weather",
  "chatConversation",
]);

/**
 * Letzter Stand im Speicher dieses Laufs. Der Ort setzt sich aus zwei Quellen
 * zusammen — dem Bildschirm (App.tsx) und dem Ort innerhalb des Haus-Moduls
 * (SpacesScreen) —, die unabhängig voneinander melden. Der Zwischenstand hier
 * hält beide Hälften zusammen, damit die eine die andere nicht überschreibt.
 */
let current: UiSpot | null = null;

function persist(): void {
  if (!current) return;
  writeLocal(STORAGE_KEY, JSON.stringify(current));
}

/**
 * Den Bildschirm samt Begleitern merken. Aufgerufen aus `App.tsx`, sobald sich
 * der Ort ändert.
 *
 * Ein Bildschirm, an den nicht zurückgekehrt wird (siehe
 * {@link RESTORABLE_SCREENS}), löscht den Merker: es wäre falsch, statt seiner
 * den vorletzten Ort aufzuheben und den Nutzer später dorthin zu schicken.
 */
export function rememberScreen(input: {
  screen: string;
  chat?: ChatSpot | null;
  groupId?: string | null;
  returnTo?: string;
}): void {
  if (!isRestorableScreen(input.screen)) {
    forgetSpot();
    return;
  }
  current = {
    screen: input.screen,
    chat: input.chat ?? null,
    // Der Ort im Haus gehört nur zum Haus-Bildschirm; woanders wäre er ein
    // veralteter Rest, der beim nächsten Besuch in den falschen Raum führte.
    space: input.screen === "spaces" ? (current?.space ?? null) : null,
    groupId: input.groupId ?? null,
    returnTo: input.returnTo,
    at: Date.now(),
  };
  persist();
}

/**
 * Den offenen Ort im Haus-Modul melden (`null` = zurück auf der Häuser-Liste).
 * Aufgerufen aus `SpacesScreen`, das diesen Teil allein kennt.
 */
export function rememberSpacePlace(place: SpaceSpot | null): void {
  if (!current || current.screen !== "spaces") return;
  current = { ...current, space: place, at: Date.now() };
  persist();
}

/** Merker verwerfen. */
export function forgetSpot(): void {
  current = null;
  dropLocal(STORAGE_KEY);
}

/**
 * Gemerkte Stelle beim Start lesen — `null`, wenn keine da, zu alt oder der
 * Bildschirm nicht (mehr) wiederherstellbar ist. Ein zu alter Merker wird
 * gleich mit weggeräumt.
 */
export function readSpot(now: number = Date.now()): UiSpot | null {
  let spot: UiSpot;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    spot = JSON.parse(raw) as UiSpot;
  } catch {
    return null;
  }
  if (!spot || typeof spot.screen !== "string" || typeof spot.at !== "number") {
    forgetSpot();
    return null;
  }
  // Uhr zurückgestellt (`at` in der Zukunft) zählt als frisch, nicht als alt.
  if (now - spot.at > SPOT_MAX_AGE_MS) {
    forgetSpot();
    return null;
  }
  if (!isRestorableScreen(spot.screen)) {
    forgetSpot();
    return null;
  }
  // Ein Chat-Bildschirm ohne Chat-Daten ist nicht darstellbar — dann lieber
  // gar nicht wiederherstellen als auf einem leeren Bildschirm landen.
  if (spot.screen === "chatConversation" && !spot.chat?.roomId) {
    forgetSpot();
    return null;
  }
  if (spot.screen === "groupProfile" && !spot.groupId) {
    forgetSpot();
    return null;
  }
  // Unbekanntes Rückkehr-Ziel lieber fallen lassen als später beim Antippen von
  // „Zurück" auf einem leeren Bildschirm zu landen.
  if (spot.returnTo && !RETURN_TARGETS.has(spot.returnTo)) {
    spot = { ...spot, returnTo: undefined };
  }
  // Ab hier ist der gelesene Stand auch der laufende — sonst überschriebe die
  // erste Meldung aus dem Haus-Modul den gerade wiederhergestellten Ort.
  current = spot;
  return spot;
}
