/**
 * Familien-Runde (11.15) — das feste Publikum der Kind-Momente: die VERWALTER
 * des Kindes + seine GESCHWISTER (die anderen verknüpften Kinder derselben
 * Verwalter). STRENG und nicht erweiterbar (Aras: „nur Verwalter und Kinder …
 * Streng, nicht lockerbar. Wenn jemand was anderes will, kann die Gruppe
 * erstellen.").
 *
 * Ein Kind-Gerät kennt seine Geschwister lokal NICHT — die Verwalter kennen
 * sie (`linked_children`). Darum errechnet jeder Verwalter die Runde je Kind
 * deterministisch (`computeFamilyRoundFor`) und schickt sie dem Kind als
 * versiegeltes `family_round`-Paket über die 1:1-Leitung (idempotent bei
 * jedem App-Start + bei Verknüpfungs-Änderungen; LWW über den Sende-Stempel;
 * Pending-Outbox je Leitung mit nur der neuesten Runde). Kind-Zweitgeräte
 * bekommen die Runde über den Sync-Topf `family_round`. Kein Server (eiserne
 * Regel) — reine Geräte-Kennungen zwischen Kind und Verwaltern.
 */
import { registerSyncPot, syncUpsert } from "@/app/lib/sync-engine";
import { loadLinkedChildren } from "@/app/lib/guardian-children";
import { getVerwalter, isChildAccount } from "@/app/auth/identity";

const ROUND_KEY = "aregoland_family_round";
const PENDING_PREFIX = "aregoland_family_round_pending_";
const POT_ROUND = "family_round";

export const FAMILY_ROUND_EVENT = "aregoland-family-round-changed";

export interface FamilyRound {
  /** Für welches Kind die Runde gilt (Kind-Kennung wie in der Verknüpfung). */
  childId: string;
  /** Die Verwalter des Kindes — autoritativ vom Kind selbst (getVerwalter). */
  guardianIds: string[];
  /** Die Geschwister: die übrigen verknüpften Kinder derselben Verwalter. */
  siblingIds: string[];
  sentBy: string;
  updatedAt: string;
}

function readRounds(): Record<string, FamilyRound> {
  try {
    const raw = JSON.parse(localStorage.getItem(ROUND_KEY) ?? "{}");
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  } catch { return {}; }
}

function writeRounds(map: Record<string, FamilyRound>): void {
  try { localStorage.setItem(ROUND_KEY, JSON.stringify(map)); } catch { /* Quota */ }
}

function notify(): void {
  if (typeof window === "undefined") return;
  try { window.dispatchEvent(new Event(FAMILY_ROUND_EVENT)); } catch { /* noop */ }
}

/** Die empfangene Runde des Kindes (auf Kind-Geräten; sonst null). */
export function getFamilyRound(childId: string): FamilyRound | null {
  return readRounds()[childId] ?? null;
}

/**
 * Die Runde eines Kindes aus dem lokalen Stand — die beiden Fakten haben je
 * EINE Autorität, die sie direkt kennt (kein Safe-Space-Spiegel mehr):
 *
 *  • KIND-Seite (ich BIN das Kind, `childId === myDeviceId`): ich kenne meine
 *    Verwalter direkt (`getVerwalter`) und bin die Autorität darüber → sende
 *    `guardianIds`. Meine Geschwister kenne ich lokal nicht → `siblingIds`
 *    bleibt leer (die liefert ein Verwalter).
 *  • VERWALTER-Seite (`childId` ist ein verknüpftes Kind): ich kenne die
 *    Geschwister (die übrigen verknüpften Kinder) → sende `siblingIds`. Den
 *    Mit-Verwalter kenne ich NICHT direkt → `guardianIds` trägt nur mich; die
 *    volle Verwalter-Liste liefert das Kind über seine eigene Runde.
 *
 * Kind→Verwalter und Verwalter→Kind sind disjunkte Sende-Ziele, darum
 * überschreiben sich die beiden Runden-Sorten beim Empfänger nie: ein
 * Kind-Gerät bekommt nur Verwalter-Runden (`siblingIds` stabil), ein
 * Verwalter-Gerät nur Kind-Runden (`guardianIds` stabil).
 */
export function computeFamilyRoundFor(childId: string, myDeviceId: string): FamilyRound {
  const now = new Date().toISOString();
  if (isChildAccount() && childId === myDeviceId) {
    return { childId, guardianIds: getVerwalter(), siblingIds: [], sentBy: myDeviceId, updatedAt: now };
  }
  const siblings = loadLinkedChildren()
    .map((c) => c.childId)
    .filter((id) => id !== childId);
  return { childId, guardianIds: [myDeviceId], siblingIds: siblings, sentBy: myDeviceId, updatedAt: now };
}

function isValidRoundShape(r: Partial<FamilyRound>): boolean {
  if (!r || typeof r.childId !== "string" || !r.childId) return false;
  if (!Array.isArray(r.guardianIds) || !r.guardianIds.every((x) => typeof x === "string" && x)) return false;
  if (!Array.isArray(r.siblingIds) || !r.siblingIds.every((x) => typeof x === "string" && x)) return false;
  if (r.guardianIds.length > 8 || r.siblingIds.length > 32) return false;
  return typeof r.updatedAt === "string";
}

/** Empfangene Runde übernehmen (Verwalter-P2P oder eigene Geräte) — LWW. */
export function applyIncomingFamilyRound(raw: unknown): boolean {
  const r = raw as Partial<FamilyRound>;
  if (!isValidRoundShape(r)) return false;
  const map = readRounds();
  const local = map[r.childId as string];
  if (local && Date.parse(local.updatedAt) >= (Date.parse(r.updatedAt as string) || 0)) return false;
  map[r.childId as string] = r as FamilyRound;
  writeRounds(map);
  syncUpsert(POT_ROUND, r as FamilyRound);
  notify();
  return true;
}

// ── Pending-Outbox (Kind offline) ────────────────────────────────────────────

export function loadFamilyRoundPending(roomId: string): FamilyRound[] {
  try {
    const raw = JSON.parse(localStorage.getItem(PENDING_PREFIX + roomId) ?? "[]");
    return Array.isArray(raw) ? raw : [];
  } catch { return []; }
}

/** Einreihen — je Kind nur die NEUESTE Runde (ersetzt Wartendes). */
export function addFamilyRoundPending(roomId: string, round: FamilyRound): void {
  const queue = loadFamilyRoundPending(roomId).filter((p) => p.childId !== round.childId);
  queue.push(round);
  try { localStorage.setItem(PENDING_PREFIX + roomId, JSON.stringify(queue.slice(-10))); } catch { /* Quota */ }
}

export function removeFamilyRoundPending(roomId: string, round: FamilyRound): void {
  const queue = loadFamilyRoundPending(roomId)
    .filter((p) => !(p.childId === round.childId && p.updatedAt === round.updatedAt));
  try {
    if (queue.length === 0) localStorage.removeItem(PENDING_PREFIX + roomId);
    else localStorage.setItem(PENDING_PREFIX + roomId, JSON.stringify(queue));
  } catch { /* Quota */ }
}

/**
 * Alle Rooms mit wartender Familien-Runde — Quelle für den zentralen Wieder-Online-
 * Flush (use-p2p-handlers), analog zu den Familien-Gruppen (757be). Ein frisch
 * verknüpftes Kind sendet seine Verwalter-Liste an den Guardian; trifft es ihn beim
 * ersten Versuch noch nicht verbunden, hing die Runde bisher fest (der Room verbindet
 * ohne Chat-Aktivität nie von selbst neu). So stößt das Kind die Verbindung beim
 * nächsten Online-/Sichtbar-Werden aktiv an — was zugleich hilft, die Guardian→Kind-
 * Familien-Gruppe auf demselben Room durchzureichen.
 */
export function getFamilyRoundPendingRooms(): string[] {
  const rooms: string[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || !key.startsWith(PENDING_PREFIX)) continue;
      const roomId = key.slice(PENDING_PREFIX.length);
      if (loadFamilyRoundPending(roomId).length > 0) rooms.push(roomId);
    }
  } catch { /* localStorage nicht verfügbar */ }
  return rooms;
}

// ── Registrierung am Daten-Verteiler (eigene Geräte) ─────────────────────────

let wired = false;

export function initFamilyRoundSync(): void {
  if (wired) return;
  wired = true;
  registerSyncPot<FamilyRound>({
    pot: POT_ROUND,
    idOf: (r) => r.childId,
    updatedAtOf: (r) => r.updatedAt ?? "",
    applyUpsert: (r) => {
      // Direkt-Übernahme ohne Re-Broadcast-Schleife: der Topf ruft uns nur
      // zwischen den eigenen Geräten — gleiche LWW-Regel wie der P2P-Empfang.
      const map = readRounds();
      const local = map[(r as FamilyRound).childId];
      if (local && Date.parse(local.updatedAt) >= (Date.parse((r as FamilyRound).updatedAt) || 0)) return false;
      if (!isValidRoundShape(r as Partial<FamilyRound>)) return false;
      map[(r as FamilyRound).childId] = r as FamilyRound;
      writeRounds(map);
      notify();
      return true;
    },
    applyRemove: () => false,
    readState: () => Object.values(readRounds()),
  });
}
