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
 *
 * Since 3835c (card 10) the queue and its target state machine run in the
 * core (`core/src/cards/cloud/queue.rs`, cards module): this file is the
 * adapter, keeps the key declaration and fires the window event the core
 * names. Every caller runs after the cards module stands (the transport and
 * the Nest card await it).
 */

import { localKey } from "@/app/lib/local-store";
import { actCard, queryCard, CoreCard } from "@/app/lib/core/app-core";
import type { NestFullInfo, NestUploadOutcome } from "@/app/lib/nest/nest-piece-client";

// Declared here so the core's door knows the key (reach: transport).
localKey("aregoland_nest_upload_queue", {
  stays: "transport",
  why: "Welche Objekte dieses Gerät noch an welches Nest schuldet und wie weit der Upload dort steht — die Bytes dazu liegen nur hier.",
});

/** Feuert, wenn sich die Warteschlange geändert hat — die Nest-Karten zeigen
 *  daraus „Nest ist voll" und wie viele Dateien warten (2916d). */
export const NEST_QUEUE_CHANGED_EVENT = "aregoland-nest-queue-changed";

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

/** One action of the queue; the core names the events, fired here in its order. */
function act(op: Record<string, unknown>): void {
  const done = actCard<{ events: string[] }>(CoreCard.Cloud, { queue: op });
  if (typeof window === "undefined" || typeof window.dispatchEvent !== "function") return;
  for (const name of done.events) {
    try { window.dispatchEvent(new Event(name)); } catch { /* keine Oberfläche */ }
  }
}

/** A TypeError the queue code throws stays a TypeError for the caller. */
function rethrown(err: unknown): never {
  const msg = err instanceof Error ? err.message : String(err);
  const at = msg.indexOf("TypeError: ");
  if (at >= 0) throw new TypeError(msg.slice(at + "TypeError: ".length));
  throw err;
}

function guarded<T>(fn: () => T): T {
  try { return fn(); } catch (err) { return rethrown(err); }
}

export function loadNestQueue(): NestQueueItem[] {
  return JSON.parse(queryCard<string>(CoreCard.Cloud, { queue: { q: "items" } })) as NestQueueItem[];
}

/** Einen Eintrag anlegen oder um weitere Nest-Adressen ergänzen. */
export function enqueueNestUpload(item: Omit<NestQueueItem, "targets" | "addedAt">, urls: string[]): void {
  guarded(() => act({ op: "enqueue", item: JSON.stringify(item), urls }));
}

export function removeNestQueueItem(hash: string): void {
  guarded(() => act({ op: "remove", hash }));
}

/** Die Adresse hält den Bereich nicht mehr: ihr Ziel fällt weg. */
export function dropNestQueueTarget(hash: string, url: string): void {
  guarded(() => act({ op: "dropTarget", hash, url }));
}

/** Ein eigenes Gerät über die Mesh: angenommen (Ziel erledigt) oder ein Versuch mehr. */
export function noteNestPeerTry(hash: string, url: string, sent: boolean): void {
  guarded(() => act({ op: "peerTried", hash, url, sent }));
}

/** Die Upload-Kennung des Nests, zum Fortsetzen. */
export function noteNestUploadId(hash: string, url: string, id: string | null): void {
  guarded(() => act({ op: "uploadId", hash, url, id }));
}

/** Das Ende eines Uploads an EINEM Nest; „voll" gilt nur, solange das Nest es sagt (2916d). */
export function noteNestUploadOutcome(hash: string, url: string, outcome: NestUploadOutcome): void {
  const op: Record<string, unknown> = { op: "outcome", hash, url, kind: outcome.kind };
  if (outcome.kind === "full") op.info = JSON.stringify(outcome.info);
  if ("uploadId" in outcome) op.uploadId = outcome.uploadId;
  guarded(() => act(op));
}

/** Wie viele Objekte noch an diese Nest-Adresse müssen. */
export function nestWaitingCount(url: string): number {
  return guarded(() => queryCard<number>(CoreCard.Cloud, { queue: { q: "waiting", url } }));
}

/** Nest-Adressen, die gerade „voll" gemeldet haben, mit der jüngsten Meldung. */
export function nestFullReports(): Map<string, NestFullInfo & { at: string }> {
  const pairs = guarded(() => JSON.parse(queryCard<string>(CoreCard.Cloud, { queue: { q: "full" } }))) as Array<[string, NestFullInfo & { at: string }]>;
  return new Map(pairs);
}
