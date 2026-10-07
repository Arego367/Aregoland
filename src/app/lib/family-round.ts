/**
 * Familien-Runde (11.14) — die Verwalter-Liste eines Kindes, beim Verwalter.
 *
 * Wozu: ein Verwalter kennt seine Kinder (`linked_children`), aber nicht den
 * zweiten Verwalter desselben Kindes. Den braucht er fürs Taschengeld
 * (`pocketMoneySenderRole`, `KreisScreen.pocketTargetsFor`) und für die
 * Familien-Belohnungen (`familyRewardTargets`). Das weiß nur das Kind selbst
 * (`getVerwalter`) — also sendet das KIND seine Verwalter-Liste an seine
 * Verwalter, über die 1:1-Leitung als `family_round`-Paket: bei jedem App-Start
 * und bei Verknüpfungs-Änderungen, idempotent, LWW über den Sende-Stempel,
 * Pending-Outbox je Leitung mit nur der neuesten Runde (`App.tsx`). Der
 * Verwalter nimmt eine Runde nur vom Kind selbst an (`use-p2p-handlers.ts`) und
 * spiegelt sie über den Sync-Topf `family_round` auf seine eigenen Geräte. Kein
 * Server (eiserne Regel) — reine Geräte-Kennungen zwischen Kind und Verwaltern.
 *
 * Die Kind-Seite liest die Runde nicht: sie kennt ihre Verwalter direkt. Und
 * Momente hängen nicht daran — ein Moment trägt seine Empfänger selbst.
 */
import { registerSyncPot, syncUpsert, definePot } from "@/app/lib/sync-engine";
import { childDeviceAliases } from "@/app/lib/child-device-aliases";
import { getVerwalter } from "@/app/auth/identity";
import { isChildAccount } from "@/app/lib/child-lock";
import { readLocal, readLocalList, writeLocal, writeLocalList, localKey, localKeyFamily } from "@/app/lib/local-store";

const ROUND_KEY = localKey("aregoland_family_round", { travels: "pot", pot: "family_round" });
/** Exportiert fuer `storage-watch-keys.ts`: die Absage bei vollem Speicher
 *  fragt genau ueber diesen Schluessel ab (`0 App Module.md` 0.48). Darum als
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
  /**
   * Immer leer, und nirgends gelesen. Gesendet wird es nur noch, weil ein
   * Verwalter-Gerät auf älterem Stand eine Runde OHNE dieses Feld als kaputt
   * verwirft — und dann den Mit-Verwalter nie erführe. Kein Versprechen: hier
   * wird nichts nachgeliefert. Dieser Stand nimmt eine Runde ohne das Feld an
   * (Marke `siblingIds-optional` in {@link isValidRoundShape}).
   *
   * WANN ES WEG KANN — nachsehbar, nicht geschätzt: sobald jede ausgelieferte
   * Fassung die Marke trägt. Nachgesehen wird beim nächsten Release, nach dem
   * alle drei Plattformen einen Stand von nach dieser Marke tragen — vorher ist
   * die Antwort sicher 0 (gemessen an `android-v0.0.55`, `windows-v0.0.51`,
   * `linux-v0.0.51`). Im Repo-Wurzelordner liefert dann jede der drei
   * Zeilen eine Zahl größer 0 (die Web-App trägt ohnehin immer den Stand von
   * `main`):
   *
   *   for p in android windows linux; do
   *     v=$(node -p "require('./versions.json').$p")
   *     git show "$p-v$v:src/app/lib/family-round.ts" | grep -c "siblingIds-optional"
   *   done
   *
   * und auf keinem Gerät der Konten läuft noch eine ältere Fassung (die Fassung
   * steht in den Einstellungen des Geräts). Dann fällt das Feld hier, im
   * Paket-Typ (`p2p-manager.ts`, `FamilyRoundMessage`), beim Senden
   * (`computeOwnFamilyRound`) und in der Karte (`11 Circle Module.md`).
   */
  siblingIds?: string[];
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
 * Die Runde, die unter GENAU dieser Kennung liegt — ohne Aliasse, roh gelesen.
 *
 * Für eine Berechtigung (`guardian-witness.ts`, 1752), nicht für die Anzeige.
 * Zwei Unterschiede zu {@link getFamilyRound}, beide gewollt:
 *  * Keine Aliasse: die kommen aus dem `linked_children`-Zwischenspeicher, also
 *    vom Server. Eine Runde, die ein fremdes Gerät unter SEINER Kennung
 *    geschickt hat, würde sonst über eine Server-Angabe zur Runde des Kindes.
 *  * Kein Nachhol-Brett: eine nicht abgelegte Runde bezeugt nichts (1409z).
 */
export function getFamilyRoundExact(childId: string): FamilyRound | null {
  if (!childId) return null;
  try {
    const raw = JSON.parse(localStorage.getItem(ROUND_KEY) ?? "{}");
    const round = raw && typeof raw === "object" && !Array.isArray(raw) ? raw[childId] : null;
    return round && isValidRoundShape(round) && round.childId === childId ? round : null;
  } catch {
    return null;
  }
}

/**
 * Die eigene Runde dieses Kind-Geräts: seine Verwalter, so wie es sie selbst
 * kennt (`getVerwalter`). `null` auf jedem Gerät, das kein Kind-Konto ist — nur
 * das Kind ist die Autorität über seine Verwalter, ein Verwalter hat nichts zu
 * senden.
 */
export function computeOwnFamilyRound(myDeviceId: string): FamilyRound | null {
  if (!isChildAccount()) return null;
  return {
    childId: myDeviceId,
    guardianIds: getVerwalter(),
    siblingIds: [],
    sentBy: myDeviceId,
    updatedAt: new Date().toISOString(),
  };
}

function isValidRoundShape(r: Partial<FamilyRound>): boolean {
  if (!r || typeof r.childId !== "string" || !r.childId) return false;
  if (!Array.isArray(r.guardianIds) || !r.guardianIds.every((x) => typeof x === "string" && x)) return false;
  // siblingIds-optional: fehlt das Feld, ist die Runde trotzdem ganz. Ist es da,
  // gelten dieselben Grenzen wie früher (eine aufgeblähte Runde bleibt draußen).
  if (r.siblingIds !== undefined) {
    if (!Array.isArray(r.siblingIds) || !r.siblingIds.every((x) => typeof x === "string" && x)) return false;
    if (r.siblingIds.length > 32) return false;
  }
  if (r.guardianIds.length > 8) return false;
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
