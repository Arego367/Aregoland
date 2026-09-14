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
import { registerSyncPot, syncUpsert, definePot } from "@/app/lib/sync-engine";
import { childAliasSet, childDeviceAliases } from "@/app/lib/child-device-aliases";
import { loadLinkedChildren } from "@/app/lib/guardian-children";
import { getVerwalter, isChildAccount } from "@/app/auth/identity";
import { readLocal, readLocalList, writeLocal, writeLocalList, localKey, localKeyFamily } from "@/app/lib/local-store";

const ROUND_KEY = localKey("aregoland_family_round", { travels: "pot", pot: "family_round" });
/** Exportiert fuer `storage-watch-keys.ts`: die Absage bei vollem Speicher
 *  fragt genau ueber diesen Schluessel ab (`0 App Modul.md` 0.48). Darum als
 *  Konstante und nicht als Zeichenkette in der Oberflaeche — ein umbenannter
 *  Schluessel liesse den Hinweis sonst still verschwinden. */
export const FAMILY_ROUND_PENDING_PREFIX = "aregoland_family_round_pending_";
const PENDING_PREFIX = FAMILY_ROUND_PENDING_PREFIX;
const pendingKey = localKeyFamily(PENDING_PREFIX, {
  stays: "transport",
  why: "Warteschlange je Leitung für Runden an Kind und Mit-Verwalter.",
});
const POT_ROUND = definePot<FamilyRound>("family_round");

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
    const raw = JSON.parse(readLocal(ROUND_KEY) ?? "{}");
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  } catch { return {}; }
}

/** Ablegen — `false` heisst, die Runden liegen NICHT so da (1409f). */
function writeRounds(map: Record<string, FamilyRound>): boolean {
  return writeLocal(ROUND_KEY, JSON.stringify(map));
}

function notify(): void {
  if (typeof window === "undefined") return;
  try { window.dispatchEvent(new Event(FAMILY_ROUND_EVENT)); } catch { /* noop */ }
}

/**
 * Die empfangene Runde des Kindes (auf Kind-Geräten; sonst null).
 *
 * 1347a: Auch hier über alle Geräte-Kennungen des Kindes — die Runde kommt
 * unter der Kennung an, die der SENDER führt (Verwalter: Vertreter der
 * Geräte-Gruppe; Kind: sein eigenes Gerät). Auf einem Kind-Zweitgerät stand
 * sonst keine Runde, und daran hängt die Rollen-Zuordnung des Taschengelds.
 */
export function getFamilyRound(childId: string): FamilyRound | null {
  const map = readRounds();
  const direct = map[childId];
  if (direct) return direct;
  let best: FamilyRound | null = null;
  for (const alias of childDeviceAliases(childId)) {
    const round = map[alias];
    if (!round) continue;
    if (!best || (round.updatedAt ?? "") > (best.updatedAt ?? "")) best = round;
  }
  return best;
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
  // 1347a: Ausgenommen sind ALLE Geräte dieses Kindes, nicht nur das gefragte —
  // sonst stand das Kind-Zweitgerät in der eigenen Geschwister-Liste und das
  // Kind schickte seine Momente an sich selbst.
  const eigene = childAliasSet(childId);
  const siblings = loadLinkedChildren()
    .map((c) => c.childId)
    .filter((id) => !eigene.has(id));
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
  // Erst ablegen, dann spiegeln und melden (1409f).
  if (!writeRounds(map)) return false;
  syncUpsert(POT_ROUND, r as FamilyRound);
  notify();
  return true;
}

// ── Pending-Outbox (Kind offline) ────────────────────────────────────────────

export function loadFamilyRoundPending(roomId: string): FamilyRound[] {
  return readLocalList<FamilyRound>(PENDING_PREFIX + roomId);
}

/** Einreihen — je Kind nur die NEUESTE Runde (ersetzt Wartendes). */
/**
 * 1445: `false` = die Sendung liegt NICHT dauerhaft in der Warteschlange. Der
 * abgelehnte Stand bleibt diese Sitzung über in Reichweite (Nachhol-Brett in
 * `local-store.ts`) — was nicht eingereiht werden konnte, gilt als nicht
 * abgeschickt und wird weiter versucht (**P16**).
 */
export function addFamilyRoundPending(roomId: string, round: FamilyRound): boolean {
  const queue = loadFamilyRoundPending(roomId).filter((p) => p.childId !== round.childId);
  queue.push(round);
  return writeLocalList(pendingKey(roomId), queue.slice(-10));
}

export function removeFamilyRoundPending(roomId: string, round: FamilyRound): boolean {
  const queue = loadFamilyRoundPending(roomId)
    .filter((p) => !(p.childId === round.childId && p.updatedAt === round.updatedAt));
  return writeLocalList(pendingKey(roomId), queue);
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
