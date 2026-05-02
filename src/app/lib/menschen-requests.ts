/** Anfragen-System für Erwachsene-Konten (siehe Aufgabe 1021m).
 *
 * Im Strikt-Modus landen Nachrichten/Anrufe von Unbekannten als Anfragen
 * in einer separaten Liste. Der Nutzer entscheidet pro Anfrage, ob sie
 * angenommen (wandert in normale Liste) oder abgelehnt (verworfen) wird.
 * Im Locker-Modus wird das Anfragen-System komplett übersprungen — alles
 * landet direkt in der Hauptliste.
 */

import { savePersistedChat, loadPersistedChats } from "@/app/lib/chats";
import { loadContacts } from "@/app/auth/contacts";

const REQUEST_MODE_KEY = "aregoland_request_mode";
const REQUESTS_KEY = "aregoland_pending_requests";

export type RequestMode = "strict" | "locker";

export interface MenschenRequest {
  /** aregolandId des Absenders */
  id: string;
  name: string;
  avatar?: string;
  kind: "message" | "call";
  /** Vorschau-Text (Nachricht oder Anruf-Beschreibung) */
  preview?: string;
  /** Bei kind === "call" */
  callKind?: "audio" | "video";
  timestamp: number;
}

export function loadRequestMode(): RequestMode {
  try {
    const v = localStorage.getItem(REQUEST_MODE_KEY);
    return v === "locker" ? "locker" : "strict";
  } catch {
    return "strict";
  }
}

export function setRequestMode(mode: RequestMode): void {
  localStorage.setItem(REQUEST_MODE_KEY, mode);
  window.dispatchEvent(new Event("aregoland-request-mode-changed"));
}

export function loadRequests(): MenschenRequest[] {
  try {
    const arr = JSON.parse(localStorage.getItem(REQUESTS_KEY) ?? "[]");
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function saveRequests(arr: MenschenRequest[]): void {
  localStorage.setItem(REQUESTS_KEY, JSON.stringify(arr));
  window.dispatchEvent(new Event("aregoland-requests-changed"));
}

/** Prüft ob ein Aregoland-Nutzer bereits bekannt ist (Kontakt oder bestehender Chat). */
export function isKnownPeer(aregolandId: string): boolean {
  if (loadContacts().some((c) => c.aregolandId === aregolandId)) return true;
  if (loadPersistedChats().some((c) => c.id === aregolandId)) return true;
  return false;
}

/** Eingehender Kontakt-Versuch von Unbekanntem. Bei strict → Anfrage, bei locker → wird false zurückgegeben (Caller routet direkt). */
export function shouldGoToRequests(aregolandId: string): boolean {
  if (loadRequestMode() === "locker") return false;
  if (isKnownPeer(aregolandId)) return false;
  return true;
}

/** Fügt eine neue Anfrage hinzu (oder aktualisiert bestehende mit derselben id). */
export function addRequest(req: MenschenRequest): void {
  const all = loadRequests().filter((r) => r.id !== req.id);
  all.unshift(req);
  saveRequests(all);
}

export function removeRequest(id: string): void {
  saveRequests(loadRequests().filter((r) => r.id !== id));
}

/** Anfrage annehmen: verschiebt den Absender in die normale Liste (als Chat-Eintrag). */
export function acceptRequest(id: string): MenschenRequest | undefined {
  const all = loadRequests();
  const req = all.find((r) => r.id === id);
  if (!req) return undefined;
  saveRequests(all.filter((r) => r.id !== id));

  savePersistedChat({
    id: req.id,
    name: req.name,
    avatarUrl: req.avatar ?? "",
    isGroup: false,
    lastMessage: req.preview ?? "",
    time: new Date(req.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    sortKey: req.timestamp,
    unreadCount: req.kind === "message" ? 1 : 0,
    roomId: "",
  });
  window.dispatchEvent(new Event("aregoland-chats-changed"));
  return req;
}

/** Anfrage ablehnen: wird einfach verworfen (kein Block, der Nutzer kann erneut anfragen). */
export function rejectRequest(id: string): void {
  removeRequest(id);
}

export function getRequestCount(): number {
  return loadRequests().length;
}
