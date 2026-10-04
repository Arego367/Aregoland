/**
 * Nest-Warteschlange — was dieses Gerät noch an welches Nest schuldet (2916c).
 *
 * Die Kommentare im Transport versprachen es seit 577h („beim nächsten Treffen
 * erneut anbieten"), gebaut war es nie: ein Objekt, das das Nest nicht
 * erreichte, blieb lokal liegen und niemand bot es wieder an. Hier steht jetzt
 * je Objekt, an welche Nest-Adressen es noch muss und wie weit es dort ist
 * (Upload-Kennung zum Fortsetzen, „voll"-Meldung). Der Transport arbeitet die
 * Liste ab, sobald ein Nest wieder erreichbar sein könnte: App-Start, Netz
 * zurück, App im Vordergrund, Nest-Einstellungen gelesen, alle paar Minuten.
 *
 * Die Bytes stehen NICHT hier — sie liegen im lokalen Nest-Bestand
 * (`nest-byte-store.ts`). Fehlen sie dort (inzwischen sicher gelöscht, weil ein
 * anderer Halter bestätigt hat), fällt der Eintrag weg.
 */

import { localKey, readLocal, writeLocal } from "@/app/lib/local-store";
import type { NestFullInfo } from "@/app/lib/nest/nest-piece-client";

const QUEUE_KEY = localKey("aregoland_nest_upload_queue", {
  stays: "transport",
  why: "Welche Objekte dieses Gerät noch an welches Nest schuldet und wie weit der Upload dort steht — die Bytes dazu liegen nur hier.",
});

/** Feuert, wenn sich die Warteschlange geändert hat — die Nest-Karten zeigen
 *  daraus „Nest ist voll" und wie viele Dateien warten (2916d). */
export const NEST_QUEUE_CHANGED_EVENT = "aregoland-nest-queue-changed";

/** Höchstzahl Einträge; darüber fallen die ältesten (die Bytes bleiben lokal). */
const QUEUE_CAP = 2000;

/** Stand an EINEM Nest. */
export interface NestQueueTarget {
  /** Upload-Kennung des Nests (Fortsetzen über `GET /nest/upload/<id>`). */
  uploadId?: string | null;
  /** Gesetzt, solange das Nest „voll" gemeldet hat — mit seinen Zahlen. */
  full?: NestFullInfo & { at: string };
  /** Fehlversuche in Folge (nur Anzeige/Diagnose — aufgegeben wird nie). */
  tries: number;
  lastTryAt?: string;
}

export interface NestQueueItem {
  hash: string;
  area: "photos" | "videos" | "documents";
  name: string;
  mime: string;
  sizeBytes: number;
  /** Selbsttätig aufgenommen (939): wartet aufs WLAN, wenn Mobilfunk gebremst ist. */
  auto: boolean;
  /** `not-this` (sicheres Löschen): lokal löschen, sobald ein Nest bestätigt hat. */
  drop: boolean;
  /** Nest-Adresse → Stand dort. Leer = alles erledigt. */
  targets: Record<string, NestQueueTarget>;
  addedAt: string;
}

export function loadNestQueue(): NestQueueItem[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const arr = JSON.parse(readLocal(QUEUE_KEY) ?? "[]");
    return Array.isArray(arr) ? arr.filter((i) => i && typeof i.hash === "string" && i.targets) : [];
  } catch {
    return [];
  }
}

function saveNestQueue(items: NestQueueItem[]): void {
  writeLocal(QUEUE_KEY, JSON.stringify(items.slice(-QUEUE_CAP)));
  if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
    try { window.dispatchEvent(new Event(NEST_QUEUE_CHANGED_EVENT)); } catch { /* keine Oberfläche */ }
  }
}

/** Einen Eintrag anlegen oder um weitere Nest-Adressen ergänzen. */
export function enqueueNestUpload(item: Omit<NestQueueItem, "targets" | "addedAt">, urls: string[]): void {
  if (!urls.length) return;
  const all = loadNestQueue();
  const existing = all.find((i) => i.hash === item.hash);
  if (existing) {
    for (const u of urls) existing.targets[u] ??= { tries: 0 };
    existing.drop = item.drop;
    existing.auto = existing.auto && item.auto;
  } else {
    const targets: Record<string, NestQueueTarget> = {};
    for (const u of urls) targets[u] = { tries: 0 };
    all.push({ ...item, targets, addedAt: new Date().toISOString() });
  }
  saveNestQueue(all);
}

/**
 * Einen Eintrag frisch gelesen ändern (die Liste kann sich zwischen zwei
 * Stücken geändert haben). `fn` gibt false zurück → Eintrag fällt weg.
 */
export function updateNestQueueItem(hash: string, fn: (item: NestQueueItem) => boolean): void {
  const all = loadNestQueue();
  const idx = all.findIndex((i) => i.hash === hash);
  if (idx < 0) return;
  if (fn(all[idx]) && Object.keys(all[idx].targets).length > 0) {
    saveNestQueue(all);
  } else {
    all.splice(idx, 1);
    saveNestQueue(all);
  }
}

export function removeNestQueueItem(hash: string): void {
  updateNestQueueItem(hash, () => false);
}

/** Wie viele Objekte noch an diese Nest-Adresse müssen. */
export function nestWaitingCount(url: string): number {
  return loadNestQueue().filter((i) => i.targets[url]).length;
}

/** Nest-Adressen, die gerade „voll" gemeldet haben, mit der jüngsten Meldung. */
export function nestFullReports(): Map<string, NestFullInfo & { at: string }> {
  const out = new Map<string, NestFullInfo & { at: string }>();
  for (const item of loadNestQueue()) {
    for (const [url, t] of Object.entries(item.targets)) {
      if (t.full && (!out.has(url) || out.get(url)!.at < t.full.at)) out.set(url, t.full);
    }
  }
  return out;
}
