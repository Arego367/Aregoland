import { writeLocal, localKey } from "@/app/lib/local-store";

// Aufgabe 405d: App-weites Hintergrundbild — der Nutzer setzt ein eigenes Bild
// als App-Hintergrund. BEWUSST getrennt vom teilbaren Theme (theme.ts):
//
//  - Das Bild lebt LOKAL (IndexedDB, nur dieses Gerät) und wandert beim Theme-
//    Teilen (Schritt f) NICHT mit. Kinderschutz + Datenschutz: kein fremdes,
//    nutzergeneriertes Bild und keine Personendaten reisen mit einem Theme.
//  - Darum stecken weder Bild noch diese Einstellungen in ThemeConfig; der
//    Export trägt nur die Stil-Parameter, dieses Modul bleibt außen vor.
//
// Lesbarkeits-Schutz (EAA): Über dem Bild liegt eine Tönung in der Theme-
// Hintergrundfarbe (--background wird halbtransparent). Karten/Flächen
// (bg-surface) bleiben voll deckend, also bleibt Text auf Karten immer lesbar.
// Nur die freien Hintergrund-Flächen (bg-background) lassen das Bild durch — und
// auch dort hält die Tönung den Kontrast. Stärke ist wählbar, Default „stark".

const IMAGE_DB = "aregoland-appearance";
const IMAGE_STORE = "kv";
const IMAGE_KEY = "background-image";
export const BACKGROUND_SETTINGS_KEY = localKey("aregoland_background", {
  stays: "device",
  why: "Die Tönung gehört zum Hintergrundbild, das nur in der IndexedDB dieses Geräts liegt.",
});
const SETTINGS_KEY = BACKGROUND_SETTINGS_KEY;

// Höchstens 4 MB Rohdatei — als Daten-URL etwas größer, IndexedDB trägt das
// locker. Begrenzt den Speicher und hält die App schlank.
export const MAX_BG_BYTES = 4 * 1024 * 1024;

// Lesbarkeits-Schutz: wie deckend die Tönung über dem Bild liegt. Höher = mehr
// Schutz (Text sicher lesbar), Bild dezenter. Default „stark" hält den Kontrast
// nahe am bildlosen Zustand. Diskrete Stufen statt freier Regler — vorhersehbar
// und konsistent mit dem Rest der Theme-Seite.
export type BgOverlay = "strong" | "medium" | "light";
const OVERLAY_PCT: Record<BgOverlay, number> = { strong: 92, medium: 82, light: 70 };

export interface BackgroundSettings {
  overlay: BgOverlay;
}

export const DEFAULT_BACKGROUND: BackgroundSettings = { overlay: "strong" };

export function loadBackgroundSettings(): BackgroundSettings {
  try {
    const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}");
    return { ...DEFAULT_BACKGROUND, ...raw };
  } catch {
    return { ...DEFAULT_BACKGROUND };
  }
}

export function saveBackgroundSettings(settings: BackgroundSettings): void {
  writeLocal(SETTINGS_KEY, JSON.stringify(settings));
}

// ── IndexedDB: das Bild als Daten-URL, lokal pro Gerät ──────────────────────

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB nicht verfügbar"));
      return;
    }
    const req = indexedDB.open(IMAGE_DB, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IMAGE_STORE)) db.createObjectStore(IMAGE_STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function getBackgroundImage(): Promise<string | null> {
  try {
    const db = await openDb();
    return await new Promise<string | null>((resolve, reject) => {
      const tx = db.transaction(IMAGE_STORE, "readonly");
      const req = tx.objectStore(IMAGE_STORE).get(IMAGE_KEY);
      req.onsuccess = () => resolve((req.result as string) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function setBackgroundImage(dataUrl: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(IMAGE_STORE, "readwrite");
    tx.objectStore(IMAGE_STORE).put(dataUrl, IMAGE_KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function clearBackgroundImage(): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IMAGE_STORE, "readwrite");
      tx.objectStore(IMAGE_STORE).delete(IMAGE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    /* nichts zu löschen */
  }
}

/**
 * Datei zu einer Daten-URL lesen. Wirft bei zu großer Datei oder Nicht-Bild.
 */
export function readImageFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith("image/")) {
      reject(new Error("not-an-image"));
      return;
    }
    if (file.size > MAX_BG_BYTES) {
      reject(new Error("too-large"));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error ?? new Error("read-failed"));
    reader.readAsDataURL(file);
  });
}

/**
 * Hintergrund auf <html> anwenden. Bild als fixe Vollflächen-Leinwand (CSS-
 * Klasse `has-bg-image` liest `--bg-image`), darüber die Tönung über das
 * halbtransparente `--background`. Idempotent; `null` entfernt alles wieder.
 *
 * --bg-l/-c/-h bleiben unangetastet → der Auto-Kontrast aus dem Farb-Fundament
 * (theme.css) rechnet Schrift/Icons weiter gegen die Theme-Helligkeit, und der
 * Hell/Dunkel-Wechsel färbt die Tönung automatisch mit (color-mix liest die
 * Kanäle live).
 */
export function applyBackground(dataUrl: string | null, settings: BackgroundSettings): void {
  const html = document.documentElement;
  const s = html.style;
  if (dataUrl) {
    s.setProperty("--bg-image", `url("${dataUrl}")`);
    const pct = OVERLAY_PCT[settings.overlay];
    s.setProperty(
      "--background",
      `color-mix(in oklab, oklch(var(--bg-l) var(--bg-c) var(--bg-h)) ${pct}%, transparent)`,
    );
    html.classList.add("has-bg-image");
  } else {
    s.removeProperty("--bg-image");
    s.removeProperty("--background");
    html.classList.remove("has-bg-image");
  }
}

/**
 * Beim App-Start (und nach jeder Änderung) den gespeicherten Hintergrund laden
 * und anwenden. Tut nichts Sichtbares, wenn kein Bild gesetzt ist.
 */
export async function initBackground(): Promise<void> {
  const image = await getBackgroundImage();
  applyBackground(image, loadBackgroundSettings());
}
