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

import type { MomentWire, MomentRevokeMessage, MomentReactMessage, MomentCommentMessage } from "@/app/lib/p2p-manager";
import { isSenderAccountBound } from "@/app/lib/task-invitations";

/**
 * Herz einer Person — hält den LETZTEN Stand pro Person (Union pro deviceId,
 * LWW über `at`). `on=false` bleibt als Notiz stehen, sonst ließe ein
 * Outbox-Nachzügler mit älterem `on=true` das zurückgenommene Herz wieder
 * aufleben. Die Anzeige zählt nur `on !== false`.
 */
export interface MomentHeart {
  deviceId: string;
  name: string;
  at: string;
  on?: boolean;
}

/** Aktive Herzen (Rücknahme-Notizen ausgefiltert) — für Zähler und Anzeige. */
export function activeHearts(moment: Moment): MomentHeart[] {
  return (moment.hearts ?? []).filter((h) => h.on !== false);
}

/** Kommentar (Insert-only, Union per `id`). */
export interface MomentComment {
  id: string;
  authorDeviceId: string;
  authorName: string;
  text: string;
  createdAt: string;
}

export interface Moment extends MomentWire {
  /** Komprimierte JPEG-DataURL (clientseitig verkleinert, reist in Chunks). */
  photo?: string;
  /** Kurzvideo-DataURL (≤ 3 MB, reist in Chunks). */
  video?: string;
  hearts?: MomentHeart[];
  comments?: MomentComment[];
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
  video?: string;
  recipients: { deviceId: string; name: string }[];
  /** 11.15: markiert einen Familien-Moment (Publikum = Familien-Gruppe(n) des Kindes). */
  family?: boolean;
}): Moment {
  const now = new Date().toISOString();
  const moment: Moment = {
    id: newMomentId(),
    authorDeviceId: input.authorDeviceId,
    authorName: input.authorName,
    text: input.text,
    ...(input.photo ? { photo: input.photo } : {}),
    ...(input.video ? { video: input.video } : {}),
    ...(input.family ? { family: true } : {}),
    createdAt: now,
    updatedAt: now,
    recipients: input.recipients,
  };
  writeMoments([moment, ...loadMoments()]);
  notify();
  return moment;
}

/** Union der Herzen (pro Person, LWW über `at`) — für den Voll-Stand-Merge. */
function unionHearts(a: MomentHeart[] | undefined, b: MomentHeart[] | undefined): MomentHeart[] | undefined {
  if (!a?.length && !b?.length) return a ?? b;
  const map = new Map<string, MomentHeart>();
  for (const h of [...(a ?? []), ...(b ?? [])]) {
    const prev = map.get(h.deviceId);
    if (!prev || (prev.at ?? "") < (h.at ?? "")) map.set(h.deviceId, h);
  }
  return Array.from(map.values());
}

/** Union der Kommentare (Insert-only per `id`, chronologisch). */
function unionComments(a: MomentComment[] | undefined, b: MomentComment[] | undefined): MomentComment[] | undefined {
  if (!a?.length && !b?.length) return a ?? b;
  const map = new Map<string, MomentComment>();
  for (const c of [...(a ?? []), ...(b ?? [])]) if (!map.has(c.id)) map.set(c.id, c);
  return Array.from(map.values()).sort((x, y) => x.createdAt.localeCompare(y.createdAt));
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
    // Inhalts-Felder ersetzt der frischere Stand; die Sammel-Felder werden
    // VEREINIGT (wie SpacePosts) — ein Re-Fanout des Autors überschreibt keine
    // Reaktionen anderer.
    all[idx] = {
      ...incoming,
      hearts: unionHearts(all[idx].hearts, incoming.hearts),
      comments: unionComments(all[idx].comments, incoming.comments),
    };
  } else {
    all.unshift(incoming);
  }
  writeMoments(all);
  notify();
  return true;
}

// ── Herzen + Kommentare ───────────────────────────────────────────────────────

function mutateMoment(momentId: string, mutate: (m: Moment) => Moment): boolean {
  const all = loadMoments();
  const idx = all.findIndex((m) => m.id === momentId);
  if (idx < 0) return false;
  all[idx] = mutate(all[idx]);
  writeMoments(all);
  notify();
  return true;
}

/** Eigenes Herz setzen/zurücknehmen — liefert die Wire-Reaktion für den Fanout. */
export function setOwnMomentHeart(
  momentId: string,
  me: { deviceId: string; name: string },
  on: boolean,
): MomentReactMessage | null {
  const at = new Date().toISOString();
  const ok = mutateMoment(momentId, (m) => ({
    ...m,
    hearts: unionHearts(m.hearts, [{ deviceId: me.deviceId, name: me.name, at, on }]),
  }));
  if (!ok) return null;
  return { _t: "moment_react", momentId, deviceId: me.deviceId, name: me.name, on, at };
}

/** Fern-Reaktion übernehmen (Bindung: reagierendes Gerät ↔ Transport-Peer). */
export function applyMomentReaction(msg: MomentReactMessage, transportPeerId: string | null | undefined): boolean {
  if (!msg || typeof msg.momentId !== "string" || typeof msg.deviceId !== "string") return false;
  if (!isSenderAccountBound(msg.deviceId, transportPeerId)) return false;
  return mutateMoment(msg.momentId, (m) => ({
    ...m,
    // Union-LWW pro Person — ein stale Paket (älterer Stempel) verliert.
    hearts: unionHearts(m.hearts, [{ deviceId: msg.deviceId, name: msg.name, at: msg.at, on: msg.on }]),
  }));
}

/** Eigenen Kommentar anlegen — liefert die Wire-Nachricht für den Fanout. */
export function addOwnMomentComment(
  momentId: string,
  me: { deviceId: string; name: string },
  text: string,
): MomentCommentMessage | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const comment: MomentComment = {
    id: newMomentId().replace("moment-", "comment-"),
    authorDeviceId: me.deviceId,
    authorName: me.name,
    text: trimmed,
    createdAt: new Date().toISOString(),
  };
  const ok = mutateMoment(momentId, (m) => ({ ...m, comments: unionComments(m.comments, [comment]) }));
  if (!ok) return null;
  return { _t: "moment_comment", momentId, comment };
}

/** Fern-Kommentar übernehmen (Bindung auf den Kommentar-Autor, Insert-only). */
export function applyMomentComment(msg: MomentCommentMessage, transportPeerId: string | null | undefined): boolean {
  if (!msg?.comment || typeof msg.momentId !== "string") return false;
  if (typeof msg.comment.id !== "string" || typeof msg.comment.text !== "string") return false;
  if (!isSenderAccountBound(msg.comment.authorDeviceId, transportPeerId)) return false;
  return mutateMoment(msg.momentId, (m) => {
    if ((m.comments ?? []).some((c) => c.id === msg.comment.id)) return m;
    return { ...m, comments: unionComments(m.comments, [msg.comment]) };
  });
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
  | { kind: "revoke"; momentId: string; msg: MomentRevokeMessage }
  | { kind: "react"; momentId: string; msg: MomentReactMessage }
  | { kind: "comment"; momentId: string; msg: MomentCommentMessage };

/** Dedupe-Slot: Post/Rückzug teilen einen Slot pro Moment; die EIGENE Reaktion
 *  hält nur den letzten Stand; Kommentare sind je Id eigenständig. */
function pendingSlot(item: PendingMomentItem): string {
  if (item.kind === "react") return `r:${item.momentId}`;
  if (item.kind === "comment") return `c:${item.msg.comment.id}`;
  return `p:${item.momentId}`;
}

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
 * Paket in die Leitungs-Outbox legen. Dedupe pro Slot (frischer Stand ersetzt);
 * ein Rückzug räumt ALLES Wartende zum Moment (Post/Reaktion/Kommentar dürfen
 * ihn nicht überholen) — war der Post nie zugestellt, entfällt der Rückzug.
 * Deckel je Leitung, älteste fallen raus.
 */
export function addMomentPending(roomId: string, item: PendingMomentItem): void {
  const before = loadMomentPending(roomId);
  if (item.kind === "revoke") {
    const hadPost = before.some((x) => x.momentId === item.momentId && x.kind === "post");
    const items = before.filter((x) => x.momentId !== item.momentId);
    if (!hadPost) items.push(item);
    try {
      if (items.length === 0) localStorage.removeItem(pendingKey(roomId));
      else localStorage.setItem(pendingKey(roomId), JSON.stringify(items.slice(-PENDING_CAP_PER_ROOM)));
    } catch { /* Quota */ }
    return;
  }
  const slot = pendingSlot(item);
  const items = [...before.filter((x) => pendingSlot(x) !== slot), item].slice(-PENDING_CAP_PER_ROOM);
  try { localStorage.setItem(pendingKey(roomId), JSON.stringify(items)); } catch { /* Quota */ }
}

export function removeMomentPending(roomId: string, item: PendingMomentItem): void {
  const slot = pendingSlot(item);
  const items = loadMomentPending(roomId).filter((x) => pendingSlot(x) !== slot);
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
 * Längste Kante eines aufgenommenen/verkleinerten Fotos. Reicht für jeden
 * Bildschirm, den wir bedienen — die volle Kamera-Auflösung ist ein Vielfaches
 * an Bytes für Pixel, die nie jemand sieht. Auch der Kamera-Pfad des Chats
 * rechnet damit, damit es EINE Zahl bleibt.
 */
export const PHOTO_MAX_EDGE = 1280;

/**
 * Verkleinert ein Bild auf max. `maxEdge` px Kantenlänge und komprimiert als
 * JPEG-DataURL — kleine Pakete für den Chunk-Transport. Fällt die erste Stufe
 * zu groß aus (> ~350 KB), wird eine kleinere Stufe versucht.
 */
export async function compressPhotoToDataUrl(file: File, maxEdge = PHOTO_MAX_EDGE): Promise<string> {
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
