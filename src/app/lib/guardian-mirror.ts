/**
 * Der Verwalter-Spiegel eines Kindes — was die Verwalter am Kind gesetzt haben,
 * auf JEDEM Gerät JEDES bestätigten Verwalters (Deckblatt 1707).
 *
 * DER BEFUND (1707k). Drei Ablagen standen auf genau EINEM Gerät: die
 * Kind-Einstellungen, die sichtbaren Kalender-Layer und die erteilten
 * Kontakt-Freigaben (die letzte liegt in `contact-grants.ts`). Nicht einmal das
 * zweite Gerät desselben Verwalters zeigte, was er selbst gesetzt hatte, und
 * der zweite Verwalter las an ihrer Stelle fest verdrahtete Vorgabewerte — ein
 * konkretes Bild, das falsch sein konnte.
 *
 * ZWEI WEGE FÜLLEN DIESEN SPIEGEL, und beide schreiben über dieselbe
 * LWW-Regel (je Kategorie der Zeitpunkt, zu dem ein Verwalter sie gesetzt hat):
 *
 *  1. **Die eigenen Geräte** — über den Geräte-Abgleich (Töpfe
 *     `child_guardian_setting` und `child_visible_spaces`). Sofort, auch wenn
 *     das Kind gerade nicht erreichbar ist.
 *  2. **Die anderen Verwalter** — über das KIND (`child-guardian-state.ts`).
 *     Das Kind hält, was es von seinen Verwaltern übernommen hat, und meldet es
 *     jedem Verwalter-Gerät zurück. Die zwei Erwachsenen tauschen dabei nichts
 *     miteinander aus: keinen Schlüssel, keine Kennung, keinen Kontakt.
 *
 * WER GLEICHZEITIG ÄNDERT: je Kategorie gewinnt der spätere Setz-Zeitpunkt, und
 * zwar ganz — ein Wert wird nie aus zwei Ständen zusammengesetzt. Das Kind
 * wendet dieselbe Regel an (`guardian-grant-ledger.ts`, je Kategorie), darum
 * steht beim Kind und in jedem Spiegel am Ende derselbe Wert.
 */

import { definePot, registerSyncPot, syncUpsert } from "@/app/lib/sync-engine";
import { readLocal, writeLocal, localKey } from "@/app/lib/local-store";
import { MAX_FUTURE_SKEW_MS } from "@/app/lib/device-sync-clock";
import { childDeviceAliases, pickByChildAlias } from "@/app/lib/child-device-aliases";
import { isMyChild, loadLinkedChildren } from "@/app/lib/guardian-children";
import { initCallGrantSync, dropCallGrantsForChildren, CALL_GRANTS_UPDATED_EVENT } from "@/app/lib/contact-grants";
import { initChildRequestAnswerSync } from "@/app/lib/parent-inbox";
import { FSK_LEVELS } from "@/app/auth/fsk";
import { parseGuardianRewardSetting } from "@/app/lib/task-rewards";

/** Verwalter-seitig gehaltene Kind-Einstellungen: Map Kind-ID → Werte (+ `_at`). */
export const CHILD_GUARDIAN_SETTINGS_KEY = localKey("aregoland_child_guardian_settings", {
  travels: "pot",
  pot: "child_guardian_setting",
});
/**
 * Verwalter-seitig gehaltene sichtbare Kalender-Layer: Map Kind-ID → Raum-IDs.
 * Kein Eintrag = keine Auswahl, das Kind sieht alle Räume. Ob das „nie gesetzt"
 * oder „zurückgenommen" heißt, sagt der Stempel `visible_spaces` im
 * Einstellungs-Spiegel.
 */
export const CHILD_VISIBLE_SPACES_KEY = localKey("aregoland_child_visible_spaces", {
  travels: "pot",
  pot: "child_visible_spaces",
});

/** Feuert, wenn ein Spiegel-Wert von außen (eigenes Gerät oder Kind) hereinkam. */
export const GUARDIAN_MIRROR_UPDATED_EVENT = "aregoland-guardian-mirror-updated";

/**
 * Die Kategorien, die im Einstellungs-Spiegel stehen. `calls` fehlt mit Absicht:
 * der Schalter liegt beim Server (`linked_children.calls_enabled`), jeder
 * Verwalter liest ihn dort. `visible_spaces` hat seine eigene Ablage.
 */
export const MIRROR_SETTING_KEYS = [
  "language",
  "start_screen",
  "notifications",
  "quiet_hours",
  "room_likes",
  // 556: upvoting questions in a house call (boolean, default ON).
  "call_votes",
  "world",
  "allow_links",
  "space_search",
  "strangers",
  "fsk",
  // Aras 2944q: die Wochen-Belohnung als `{enabled, preset, scheme}` (ohne Wochen).
  "rewards",
] as const;
export type MirrorSettingKey = (typeof MIRROR_SETTING_KEYS)[number];

/** Stempel-Feld im Einstellungs-Eintrag: Kategorie → ISO-Setz-Zeitpunkt. */
const AT_FIELD = "_at";
/** Unter diesem Stempel steht der Setz-Zeitpunkt der Kalender-Layer. */
const SPACES_AT = "visible_spaces";

interface SettingItem {
  childId: string;
  key: MirrorSettingKey;
  value: unknown;
  at: string;
}
interface SpacesItem {
  childId: string;
  /** `null` = Auswahl zurückgenommen, keine Whitelist. */
  ids: string[] | null;
  at: string;
}

const POT_SETTING = definePot<SettingItem>("child_guardian_setting");
const POT_SPACES = definePot<SpacesItem>("child_visible_spaces");

type Entry = Record<string, unknown> & { _at?: Record<string, string> };

function readMap(key: typeof CHILD_GUARDIAN_SETTINGS_KEY | typeof CHILD_VISIBLE_SPACES_KEY): Record<string, unknown> {
  try {
    const parsed = JSON.parse(readLocal(key) ?? "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function isMirrorKey(key: string): key is MirrorSettingKey {
  return (MIRROR_SETTING_KEYS as readonly string[]).includes(key);
}

function tsMs(iso: string | undefined): number {
  const n = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(n) ? n : 0;
}

/**
 * 2949 (J F12): Der Stempel eines übernommenen Werts stammt vom Absender (eigenes
 * Geschwister-Gerät oder Kind). Liegt er weit in der Zukunft (falsch gestellte
 * Uhr), gewänne der Wert jeden späteren LWW-Vergleich, und keine echte Änderung
 * käme je wieder durch. Solche Werte werden NICHT übernommen — dieselbe Toleranz
 * wie der Geräte-Abgleich (`device-sync-clock.ts`, 710e). Klemmen auf „jetzt"
 * reicht hier nicht: jede Wiederholung desselben Werts käme mit einem neueren
 * „jetzt" an und überschriebe die echte Änderung dazwischen.
 */
function isFutureStamp(at: string): boolean {
  return tsMs(at) > Date.now() + MAX_FUTURE_SKEW_MS;
}

/** Der abgelegte Stempel fürs LWW — einer aus der Zeit vor 2949, der in der
 *  Zukunft liegt, zählt nicht (sonst bliebe der Spiegel daran hängen). */
function heldMs(entry: Entry | undefined, key: string): number {
  const at = stampOf(entry, key);
  return isFutureStamp(at) ? 0 : tsMs(at);
}

/**
 * Unter welcher Kennung dieses Kind in einer Ablage steht. Ein Kind mit mehreren
 * Geräten hat EINEN Eintrag: der vorhandene gewinnt, sonst die Gruppen-Kennung.
 * Ohne das legte die Rückmeldung eines zweiten Kind-Geräts einen zweiten Eintrag
 * an, und die Anzeige nähme mal den einen, mal den anderen.
 */
export function mirrorKeyFor(map: Record<string, unknown>, childId: string): string {
  const hint = hintFor(childId);
  for (const alias of childDeviceAliases(childId, hint)) {
    if (map[alias] !== undefined && map[alias] !== null) return alias;
  }
  return hint.groupId || childId;
}

function hintFor(childId: string): { groupId: string | null; alId: string | null } {
  const row = loadLinkedChildren().find((c) => c.childId === childId);
  return { groupId: row?.groupId ?? null, alId: row?.alId ?? null };
}

function notify(): void {
  if (typeof window === "undefined") return;
  try { window.dispatchEvent(new Event(GUARDIAN_MIRROR_UPDATED_EVENT)); } catch { /* noop */ }
}

// ── Einstellungen ────────────────────────────────────────────────────────────

/** Liest den Stempel einer Kategorie (ISO) — leer, wenn nie gestempelt. */
function stampOf(entry: Entry | undefined, key: string): string {
  const at = entry?.[AT_FIELD];
  return at && typeof at === "object" && typeof at[key] === "string" ? at[key] : "";
}

/** Schreibt einen Wert samt Stempel, OHNE zu verteilen. `false` = nicht abgelegt. */
function putSetting(childId: string, key: string, value: unknown, at: string): boolean {
  const map = readMap(CHILD_GUARDIAN_SETTINGS_KEY);
  const storeKey = mirrorKeyFor(map, childId);
  const prev = (map[storeKey] && typeof map[storeKey] === "object" ? map[storeKey] : {}) as Entry;
  const next: Entry = { ...prev, [AT_FIELD]: { ...(prev[AT_FIELD] ?? {}), [key]: at } };
  if (key !== SPACES_AT) next[key] = value;
  map[storeKey] = next;
  return writeLocal(CHILD_GUARDIAN_SETTINGS_KEY, JSON.stringify(map));
}

/**
 * Eigene Verwalter-Handlung: Werte für ein Kind setzen und an die eigenen
 * Geräte verteilen. `at` ist der Setz-Zeitpunkt — derselbe, der beim Kind
 * ankommt, wo es ihn mitsigniert bekommt.
 */
export function writeGuardianSettingsMirror(
  childId: string,
  patch: Partial<Record<MirrorSettingKey, unknown>>,
  at: string = new Date().toISOString(),
): boolean {
  if (!childId) return false;
  let ok = true;
  for (const [key, value] of Object.entries(patch)) {
    if (!isMirrorKey(key) || value === undefined) continue;
    if (!putSetting(childId, key, value, at)) { ok = false; continue; }
    syncUpsert(POT_SETTING, { childId, key, value, at });
  }
  return ok;
}

/**
 * Einen Wert von außen übernehmen — LWW je Kategorie. `true`, wenn er jetzt
 * dasteht. Ein Eintrag ohne Stempel (vor 1707 gesetzt) verliert gegen jeden
 * gestempelten: sein Zeitpunkt ist unbekannt, und die Rückmeldung des Kindes
 * trägt den wirklich übernommenen Stand.
 */
export function adoptGuardianSetting(childId: string, key: string, value: unknown, at: string): boolean {
  if (!childId || !isMirrorKey(key) || !at) return false;
  if (isFutureStamp(at)) return false;
  const map = readMap(CHILD_GUARDIAN_SETTINGS_KEY);
  const prev = map[mirrorKeyFor(map, childId)] as Entry | undefined;
  if (heldMs(prev, key) >= tsMs(at)) return false;
  return putSetting(childId, key, value, at);
}

// ── Sichtbare Kalender-Layer ─────────────────────────────────────────────────

function putSpaces(childId: string, ids: string[] | null, at: string): boolean {
  const map = readMap(CHILD_VISIBLE_SPACES_KEY);
  if (ids === null) {
    // Unter JEDER Kennung des Kindes weg — bliebe eine alte stehen, läse die
    // Anzeige (`pickByChildAlias`) weiter eine Liste, die es beim Kind nicht
    // mehr gibt.
    const hint = hintFor(childId);
    for (const alias of childDeviceAliases(childId, hint)) delete map[alias];
    if (hint.groupId) delete map[hint.groupId];
  } else {
    map[mirrorKeyFor(map, childId)] = ids;
  }
  if (!writeLocal(CHILD_VISIBLE_SPACES_KEY, JSON.stringify(map))) return false;
  return putSetting(childId, SPACES_AT, null, at);
}

/**
 * Was aus einer Auswahl im Familien-Reiter wird. `own` sind ALLE Häuser dieses
 * Verwalters, `offered` die davon, in denen auch das Kind ist — nur über die
 * bestimmt er (1774, `guardian-calendar-scope.ts`). `held` ist die Auswahl, die
 * gerade für das Kind steht, `next` die neue Auswahl aus `offered`.
 *
 * Räume, die ein ANDERER Verwalter freigegeben hat und die nicht zu diesem
 * gehören (1707), bleiben freigegeben — sonst nähme jede Änderung hier sie still
 * weg. Eigene Häuser, die nicht angeboten werden, fallen heraus: dort ist das
 * Kind nicht, eine Wahl über sie bewirkt nichts.
 *
 * Alles Angebotene ausgewählt heißt „keine Auswahl" — `null`, nicht die volle
 * Liste (1774). Die Liste hielte jedes gemeinsame Haus draußen, das später
 * dazukommt, und ließe sich nie wieder loswerden. Steht eine Freigabe eines
 * anderen Verwalters darin, bleibt es eine Liste: seine Vorgabe nimmt dieser
 * Griff nicht weg.
 */
export function mergeVisibleSpacesSelection(
  own: readonly string[],
  offered: readonly string[],
  held: readonly string[] | null,
  next: readonly string[],
): string[] | null {
  const ownSet = new Set(own);
  const foreign = (held ?? []).filter((id) => !ownSet.has(id));
  if (foreign.length === 0 && offered.every((id) => next.includes(id))) return null;
  const chosen = next.filter((id) => offered.includes(id));
  return [...chosen, ...foreign.filter((id) => !chosen.includes(id))];
}

/** Eigene Verwalter-Handlung: Kalender-Layer setzen und verteilen. */
export function writeVisibleSpacesMirror(childId: string, ids: string[] | null, at: string = new Date().toISOString()): boolean {
  if (!childId || (ids !== null && !Array.isArray(ids))) return false;
  if (!putSpaces(childId, ids, at)) return false;
  syncUpsert(POT_SPACES, { childId, ids, at });
  return true;
}

/** Kalender-Layer von außen übernehmen — LWW. */
export function adoptVisibleSpaces(childId: string, ids: string[] | null, at: string): boolean {
  if (!childId || (ids !== null && !Array.isArray(ids)) || !at) return false;
  if (isFutureStamp(at)) return false;
  const settings = readMap(CHILD_GUARDIAN_SETTINGS_KEY);
  const prev = settings[mirrorKeyFor(settings, childId)] as Entry | undefined;
  if (heldMs(prev, SPACES_AT) >= tsMs(at)) return false;
  return putSpaces(childId, ids === null ? null : ids.filter((x) => typeof x === "string"), at);
}

// ── Rückmeldung des Kindes, übersetzt in den Spiegel ─────────────────────────

/**
 * Eine vom Kind zurückgemeldete Einstellung (Klartext-Payload, wie sie beim Kind
 * ankam) in den Spiegel übernehmen und an die eigenen Geräte weiterreichen.
 * Die Payload-Form ist die aus `child-settings-resend.ts` (`buildSettingPayloads`),
 * nur rückwärts gelesen. Unbekanntes oder Unlesbares bleibt draußen.
 */
export function adoptReportedSetting(childId: string, kategorie: string, payload: string, at: string): boolean {
  if (typeof payload !== "string") return false;
  if (kategorie === "visible_spaces") {
    let ids: unknown;
    try { ids = JSON.parse(payload); } catch { return false; }
    if (ids !== null && !Array.isArray(ids)) return false;
    const clean = ids === null ? null : ids.filter((x): x is string => typeof x === "string");
    if (!adoptVisibleSpaces(childId, clean, at)) return false;
    syncUpsert(POT_SPACES, { childId, ids: clean, at });
    return true;
  }
  if (!isMirrorKey(kategorie)) return false;
  const value = parseReportedValue(kategorie, payload);
  if (value === undefined) return false;
  if (!adoptGuardianSetting(childId, kategorie, value, at)) return false;
  syncUpsert(POT_SETTING, { childId, key: kategorie, value, at });
  return true;
}

function parseReportedValue(key: MirrorSettingKey, payload: string): unknown {
  switch (key) {
    case "language":
    case "start_screen":
      return payload ? payload : undefined;
    case "world":
      return payload === "on" || payload === "limited" || payload === "off" ? payload : undefined;
    case "room_likes":
    case "call_votes":
    case "allow_links":
    case "space_search":
    case "strangers":
      return payload === "true" ? true : payload === "false" ? false : undefined;
    case "notifications":
    case "quiet_hours": {
      try {
        const v = JSON.parse(payload);
        return v && typeof v === "object" && !Array.isArray(v) ? v : undefined;
      } catch { return undefined; }
    }
    case "fsk": {
      try {
        const v = JSON.parse(payload);
        // 2943 D14: only a level of the catalog and a readable stamp.
        return v && typeof v === "object" && typeof v.level === "number"
          && (FSK_LEVELS as readonly number[]).includes(v.level)
          && typeof v.ts === "string" && Number.isFinite(Date.parse(v.ts))
          ? { level: v.level, ts: v.ts }
          : undefined;
      } catch { return undefined; }
    }
    case "rewards":
      // 2944q: the same strict reading as on the child (`applyGuardianSetting`).
      return parseGuardianRewardSetting(payload) ?? undefined;
  }
}

// ── Widerruf: was zu keinem eigenen Kind mehr gehört ─────────────────────────

/**
 * Räumt aus allen drei Spiegel-Ablagen, was zu keinem Kind aus der frischen,
 * server-gelieferten Kind-Liste mehr gehört. Läuft direkt hinter
 * `saveLinkedChildrenFromServer` im `auth_ok`.
 *
 * Wofür: Das Entfernen als Verwalter räumt über den Push `child_unlinked`
 * (`person-purge.ts`) — der ist live-only. Verpasst ihn das Gerät, lägen die
 * Werte, die ein ANDERER Verwalter gesetzt hat, sonst für immer bei jemandem,
 * der nicht mehr Verwalter ist (**R6**). Angenommen wird dort ohnehin nichts
 * mehr (`isMyChild`); das hier nimmt auch den Bestand weg.
 *
 * Behalten wird jede Kennung, unter der ein verknüpftes Kind geführt wird,
 * samt seiner früheren Geräte (`childDeviceAliases`). `serverChildCount` hält
 * die gefährliche Richtung zu: meldet der Server Kinder und ist der Cache
 * trotzdem leer, ist das ein Lesefehler und kein „keine Kinder" — dann bleibt
 * alles stehen.
 */
export function dropMirrorsOfUnlinkedChildren(serverChildCount: number): void {
  const rows = loadLinkedChildren();
  if (serverChildCount > 0 && !rows.length) return;
  const keep = new Set<string>();
  for (const row of rows) {
    if (row.groupId) keep.add(row.groupId);
    for (const alias of childDeviceAliases(row.childId, { groupId: row.groupId ?? null, alId: row.alId ?? null })) {
      keep.add(alias);
    }
  }
  let changed = false;
  for (const key of [CHILD_GUARDIAN_SETTINGS_KEY, CHILD_VISIBLE_SPACES_KEY] as const) {
    const map = readMap(key);
    const ids = Object.keys(map).filter((id) => !keep.has(id));
    if (!ids.length) continue;
    for (const id of ids) delete map[id];
    if (writeLocal(key, JSON.stringify(map))) changed = true;
  }
  if (changed) notify();
  if (dropCallGrantsForChildren((childId) => !keep.has(childId)) > 0 && typeof window !== "undefined") {
    window.dispatchEvent(new Event(CALL_GRANTS_UPDATED_EVENT));
  }
}

// ── Anmeldung am Geräte-Abgleich ─────────────────────────────────────────────

let wired = false;

export function initGuardianMirrorSync(): void {
  if (wired) return;
  wired = true;
  // Die dritte Spiegel-Ablage — die erteilten Kontakt-Freigaben — wohnt bei
  // ihrem Speicher in `contact-grants.ts` und wird hier mit angemeldet.
  initCallGrantSync(isMyChild);
  // 2958ly: and the marks „this request was answered", so a sister device
  // drops the card instead of offering the buttons again.
  initChildRequestAnswerSync(isMyChild);

  registerSyncPot<SettingItem>({
    pot: POT_SETTING,
    idOf: (item) => (item?.childId && item.key ? `${item.childId}|${item.key}` : ""),
    updatedAtOf: (item) => item?.at ?? "",
    // Nur für eigene Kinder: ein entferntes Kind darf über ein Geschwister-Gerät
    // nicht zurückkommen (**R6**).
    accept: (item) => !!item && isMirrorKey(String(item.key)) && isMyChild(item.childId),
    applyUpsert: (item) => adoptGuardianSetting(item.childId, item.key, item.value, item.at),
    applyRemove: () => false,
    readState: () => {
      const out: SettingItem[] = [];
      for (const [childId, raw] of Object.entries(readMap(CHILD_GUARDIAN_SETTINGS_KEY))) {
        if (!raw || typeof raw !== "object") continue;
        const entry = raw as Entry;
        for (const key of MIRROR_SETTING_KEYS) {
          if (entry[key] === undefined) continue;
          out.push({ childId, key, value: entry[key], at: stampOf(entry, key) });
        }
      }
      return out;
    },
    afterApply: (applied) => { if (applied.length) notify(); },
  });

  registerSyncPot<SpacesItem>({
    pot: POT_SPACES,
    idOf: (item) => item?.childId ?? "",
    updatedAtOf: (item) => item?.at ?? "",
    accept: (item) => !!item && (item.ids === null || Array.isArray(item.ids)) && isMyChild(item.childId),
    applyUpsert: (item) => adoptVisibleSpaces(item.childId, item.ids, item.at),
    applyRemove: () => false,
    readState: () => {
      const settings = readMap(CHILD_GUARDIAN_SETTINGS_KEY);
      const spaces = readMap(CHILD_VISIBLE_SPACES_KEY);
      const out: SpacesItem[] = Object.entries(spaces)
        .filter(([, ids]) => Array.isArray(ids))
        .map(([childId, ids]) => ({
          childId,
          ids: ids as string[],
          // 2943 D14: the stamp stands under the SETTINGS map's key for this
          // child (an alias may differ from the spaces map's key).
          at: stampOf(settings[mirrorKeyFor(settings, childId)] as Entry | undefined, SPACES_AT),
        }));
      // Zurückgenommen: gestempelt, aber ohne Liste. Ohne diese Zeile käme ein
      // eigenes Gerät, das die Rücknahme verpasst hat, nie davon herunter.
      // Eine Liste unter einer anderen Kennung desselben Kindes ist keine
      // Rücknahme — dann steht ihr Stempel hier, und die Liste gilt.
      for (const [childId, raw] of Object.entries(settings)) {
        if (!raw || typeof raw !== "object") continue;
        if (pickByChildAlias(spaces, childId, hintFor(childId)) !== undefined) continue;
        const at = stampOf(raw as Entry, SPACES_AT);
        if (at) out.push({ childId, ids: null, at });
      }
      return out;
    },
    afterApply: (applied) => { if (applied.length) notify(); },
  });
}
