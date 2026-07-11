/**
 * Momente — privater Kreis-Feed (Neubau; die Welt ist eine Filter-Werkstatt
 * über Fremd-Inhalte, kein Nutzer-Feed).
 *
 * Eiserne Regel strikt: Momente reisen NUR P2P an die Empfänger-Menge über die
 * bestehenden 1:1-E2E-Leitungen (`p2p-manager.ts` `sendMoment`, Foto chunked
 * nach der Chat-Datei-Mechanik), liegen bei jedem Empfänger LOKAL und nie am
 * Server — auch kein Index. Offline-Empfänger bekommen den Moment aus der
 * Pending-Outbox beim nächsten gemeinsamen Online-Fenster.
 */

import type { MomentWire, MomentRevokeMessage } from "@/app/lib/p2p-manager";
import { isSenderAccountBound } from "@/app/lib/task-invitations";

export interface Moment extends MomentWire {
  /** Komprimierte JPEG-DataURL (clientseitig verkleinert, reist in Chunks). */
  photo?: string;
}

const MOMENTS_KEY = "aregoland_moments";
/** Deckel: die neuesten N Momente bleiben, älteste fallen raus (lokaler Feed). */
const MOMENTS_CAP = 200;
const PENDING_PREFIX = "aregoland_moments_pending_";
/** Deckel je Leitung — Momente tragen Fotos, die Outbox darf nicht wuchern. */
const PENDING_CAP_PER_ROOM = 20;

export const MOMENTS_EVENT = "aregoland-moments-changed";

function notify(): void {
  if (typeof window === "undefined") return;
  try { window.dispatchEvent(new Event(MOMENTS_EVENT)); } catch { /* noop */ }
}

export function loadMoments(): Moment[] {
  try {
    const raw = JSON.parse(localStorage.getItem(MOMENTS_KEY) ?? "[]");
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

function writeMoments(moments: Moment[]): void {
  // Neueste zuerst halten, Deckel anwenden.
  const sorted = [...moments].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, MOMENTS_CAP);
  try { localStorage.setItem(MOMENTS_KEY, JSON.stringify(sorted)); } catch { /* Quota */ }
}

function newMomentId(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return `moment-${Array.from(bytes).map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}

/** Eigenen Moment lokal anlegen (der Versand läuft über das Send-Event des Aufrufers). */
export function addOwnMoment(input: {
  authorDeviceId: string;
  authorName: string;
  text: string;
  photo?: string;
  recipients: { deviceId: string; name: string }[];
}): Moment {
  const now = new Date().toISOString();
  const moment: Moment = {
    id: newMomentId(),
    authorDeviceId: input.authorDeviceId,
    authorName: input.authorName,
    text: input.text,
    ...(input.photo ? { photo: input.photo } : {}),
    createdAt: now,
    updatedAt: now,
    recipients: input.recipients,
  };
  writeMoments([moment, ...loadMoments()]);
  notify();
  return moment;
}

/**
 * Empfangenen Moment übernehmen. Absender-Bindung: die behauptete
 * `authorDeviceId` muss konto-gebunden zum Transport-Peer gehören (gleiche
 * Prüfung wie geteilte Aufgaben) — niemand postet im Namen eines anderen.
 * Dedupe/LWW über `id`/`updatedAt`. True = übernommen.
 */
export function applyReceivedMoment(incoming: Moment, transportPeerId: string | null | undefined): boolean {
  if (!incoming || typeof incoming.id !== "string" || !incoming.id) return false;
  if (typeof incoming.authorDeviceId !== "string" || typeof incoming.text !== "string") return false;
  if (!Array.isArray(incoming.recipients)) return false;
  if (!isSenderAccountBound(incoming.authorDeviceId, transportPeerId)) return false;
  const all = loadMoments();
  const idx = all.findIndex((m) => m.id === incoming.id);
  if (idx >= 0) {
    if ((all[idx].updatedAt ?? "") >= (incoming.updatedAt ?? "")) return false;
    all[idx] = incoming;
  } else {
    all.unshift(incoming);
  }
  writeMoments(all);
  notify();
  return true;
}

/** Moment lokal entfernen (eigener Rückzug bzw. angenommener Fern-Rückzug). */
export function removeMomentLocal(momentId: string): boolean {
  const all = loadMoments();
  const next = all.filter((m) => m.id !== momentId);
  if (next.length === all.length) return false;
  writeMoments(next);
  notify();
  return true;
}

/**
 * Fern-Rückzug übernehmen: nur der GEBUNDENE Autor des lokal gespeicherten
 * Moments darf zurückziehen. True = entfernt.
 */
export function applyRemoteMomentRevoke(msg: MomentRevokeMessage, transportPeerId: string | null | undefined): boolean {
  if (!msg || typeof msg.momentId !== "string" || !msg.momentId) return false;
  const stored = loadMoments().find((m) => m.id === msg.momentId);
  if (!stored) return false;
  if (stored.authorDeviceId !== msg.authorDeviceId) return false;
  if (!isSenderAccountBound(msg.authorDeviceId, transportPeerId)) return false;
  return removeMomentLocal(msg.momentId);
}

// ── Pending-Outbox pro Leitung (Muster task-invitations) ─────────────────────

export type PendingMomentItem =
  | { kind: "post"; momentId: string; moment: Moment }
  | { kind: "revoke"; momentId: string; msg: MomentRevokeMessage };

function pendingKey(roomId: string): string {
  return `${PENDING_PREFIX}${roomId}`;
}

export function loadMomentPending(roomId: string): PendingMomentItem[] {
  try {
    const raw = JSON.parse(localStorage.getItem(pendingKey(roomId)) ?? "[]");
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

/**
 * Paket in die Leitungs-Outbox legen. Dedupe pro Moment (frischer Stand
 * ersetzt); ein Rückzug räumt einen noch wartenden Post desselben Moments
 * (er darf ihn nicht überholen). Deckel je Leitung, älteste fallen raus.
 */
export function addMomentPending(roomId: string, item: PendingMomentItem): void {
  let items = loadMomentPending(roomId).filter((x) => x.momentId !== item.momentId);
  if (item.kind === "revoke") {
    const hadPost = loadMomentPending(roomId).some((x) => x.momentId === item.momentId && x.kind === "post");
    // Post war noch nie zugestellt → einfach fallen lassen, kein Rückzug nötig.
    if (hadPost) {
      try { localStorage.setItem(pendingKey(roomId), JSON.stringify(items)); } catch { /* Quota */ }
      return;
    }
  }
  items = [...items, item].slice(-PENDING_CAP_PER_ROOM);
  try { localStorage.setItem(pendingKey(roomId), JSON.stringify(items)); } catch { /* Quota */ }
}

export function removeMomentPending(roomId: string, momentId: string, kind: PendingMomentItem["kind"]): void {
  const items = loadMomentPending(roomId).filter((x) => !(x.momentId === momentId && x.kind === kind));
  try {
    if (items.length === 0) localStorage.removeItem(pendingKey(roomId));
    else localStorage.setItem(pendingKey(roomId), JSON.stringify(items));
  } catch { /* Quota */ }
}

export function listMomentPendingRooms(): string[] {
  const rooms: string[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(PENDING_PREFIX)) rooms.push(key.slice(PENDING_PREFIX.length));
    }
  } catch { /* noop */ }
  return rooms;
}

// ── Foto-Kompression (Standard-Web-APIs, kein Roh-Upload) ────────────────────

/**
 * Verkleinert ein Bild auf max. `maxEdge` px Kantenlänge und komprimiert als
 * JPEG-DataURL — kleine Pakete für den Chunk-Transport. Fällt die erste Stufe
 * zu groß aus (> ~350 KB), wird eine kleinere Stufe versucht.
 */
export async function compressPhotoToDataUrl(file: File, maxEdge = 1280): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const render = (edge: number, quality: number): string => {
    const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("canvas");
    ctx.drawImage(bitmap, 0, 0, w, h);
    return canvas.toDataURL("image/jpeg", quality);
  };
  let out = render(maxEdge, 0.8);
  if (out.length > 350_000) out = render(960, 0.7);
  if (out.length > 350_000) out = render(720, 0.6);
  bitmap.close();
  return out;
}
