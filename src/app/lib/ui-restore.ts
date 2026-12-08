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
 * **Abgrenzung zum Startbildschirm (2.4.35, 4872).** Nach einem NEUSTART der
 * App gilt immer die Einstellung — nie die letzte Stelle (Aras 4872a: „Es soll
 * immer nur das direkt angezeigt werden, was dort unter Einstellung ist").
 * Die Stelle kommt nur innerhalb DESSELBEN Laufs zurück: die Seite lädt neu,
 * der Prozess lebt weiter (ein Update, das Nachladen eines Stücks, eine
 * abgestürzte und neu gebaute Oberfläche). Woran das zu erkennen ist: am
 * Lauf-Zeichen ({@link runMark}) im `sessionStorage` — das überlebt ein
 * Neuladen, aber keinen neuen Prozess. Ein Merker mit einem anderen Zeichen
 * stammt aus einem früheren Lauf und wird verworfen. Ein Abräumen durch
 * Android im Hintergrund ist von innen nicht von einem eigenen Schließen zu
 * unterscheiden; beide enden im neuen Prozess und damit auf dem eingestellten
 * Startbildschirm — so gewollt (bis 4872 entschied ein 12-Stunden-Fenster,
 * und die letzte Stelle schlug die Einstellung fast immer).
 *
 * Die App-Sperre wird davon nicht berührt: sie liegt als Vollbild-Ebene über
 * der App (`LockScreen`), unabhängig davon, welcher Bildschirm darunter steht.
 * Erst die Sperre, dann die Stelle.
 */

import { writeLocal, localKey, dropLocal } from "@/app/lib/local-store";
import { parseTrail, type TrailStop } from "@/app/lib/screen-trail";
export const SPOT_KEY = localKey("aregoland_last_spot", {
  stays: "device",
  why: "„Wo war ich?“ nach einem Neuladen der Oberfläche im selben Lauf auf diesem Gerät (4872: kein Neustart).",
});

/**
 * 4872: Das Zeichen dieses Laufs. `sessionStorage` lebt so lange wie die
 * Oberfläche in DIESEM Prozess (übersteht ein Neuladen, keinen Neustart) —
 * genau die Grenze, an der die Stelle aufhören muss. Es trägt nichts als eine
 * Zufallszahl, darum liegt es roh dort (kein Ort, kein Name). Ohne
 * `sessionStorage` gibt es kein Zeichen, und die Stelle kommt nie zurück: im
 * Zweifel gilt die Einstellung.
 */
export const RUN_MARK_KEY = "aregoland_run_mark";
let cachedRunMark: string | null | undefined;

function runMark(): string | null {
  if (cachedRunMark !== undefined) return cachedRunMark;
  try {
    let mark = sessionStorage.getItem(RUN_MARK_KEY);
    if (!mark) {
      mark = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
      sessionStorage.setItem(RUN_MARK_KEY, mark);
      // Abgelehnt (voll, gesperrt)? Dann gibt es diesen Lauf nach dem Neuladen
      // nicht wieder — lieber gar keine Stelle als eine fremde.
      if (sessionStorage.getItem(RUN_MARK_KEY) !== mark) mark = null;
    }
    cachedRunMark = mark;
  } catch {
    cachedRunMark = null;
  }
  return cachedRunMark;
}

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
  /**
   * 6050e: the way back (screen-trail.ts) as it stood, so a reload in the
   * same run keeps back one step at a time. Replaces the single `returnTo`
   * of profile/QR/settings/help, which went stale (6050c item 4).
   */
  trail?: TrailStop<string>[];
  /** Zeitpunkt der letzten Änderung. */
  at: number;
  /** 4872: das Zeichen des Laufs, in dem gemerkt wurde ({@link runMark}). */
  run?: string;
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
 * Letzter Stand im Speicher dieses Laufs. Der Ort setzt sich aus zwei Quellen
 * zusammen — dem Bildschirm (App.tsx) und dem Ort innerhalb des Haus-Moduls
 * (SpacesScreen) —, die unabhängig voneinander melden. Der Zwischenstand hier
 * hält beide Hälften zusammen, damit die eine die andere nicht überschreibt.
 */
let current: UiSpot | null = null;

function persist(): void {
  if (!current) return;
  // Ohne Lauf-Zeichen kommt die Stelle ohnehin nie zurück — dann auch nichts
  // ablegen, was nur später weggeräumt würde.
  const run = runMark();
  if (!run) { dropLocal(SPOT_KEY); return; }
  current = { ...current, run };
  writeLocal(SPOT_KEY, JSON.stringify(current));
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
  trail?: readonly TrailStop<string>[];
  /**
   * @deprecated 6050e: not read any more — the way back is `trail`. Still
   * accepted only because the test-mode catalog passes it (file held in the
   * land queue); dropped with step 6050g.
   */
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
    trail: input.trail ? [...input.trail] : [],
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
  dropLocal(SPOT_KEY);
}

/**
 * Gemerkte Stelle beim Start lesen — `null`, wenn keine da ist, sie aus einem
 * früheren Lauf stammt (4872: nach einem Neustart gilt die Einstellung) oder
 * der Bildschirm nicht (mehr) wiederherstellbar ist. Ein verworfener Merker
 * wird gleich mit weggeräumt.
 */
export function readSpot(): UiSpot | null {
  let spot: UiSpot;
  try {
    const raw = localStorage.getItem(SPOT_KEY);
    if (!raw) return null;
    spot = JSON.parse(raw) as UiSpot;
  } catch {
    return null;
  }
  if (!spot || typeof spot.screen !== "string" || typeof spot.at !== "number") {
    forgetSpot();
    return null;
  }
  // 4872: Ein Merker aus einem anderen Lauf — die App wurde neu gestartet.
  const run = runMark();
  if (!run || spot.run !== run) {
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
  // 6050e: only well-formed stops on screens that can be restored come back
  // (no camera viewfinder, nothing made up) — a bad stop would otherwise strike
  // only later, when back is tapped, on an empty screen.
  spot = { ...spot, trail: parseTrail(spot.trail, (screen): screen is string => isRestorableScreen(screen)) };
  // Ab hier ist der gelesene Stand auch der laufende — sonst überschriebe die
  // erste Meldung aus dem Haus-Modul den gerade wiederhergestellten Ort.
  current = spot;
  return spot;
}
