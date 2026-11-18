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
import { localKey } from "@/app/lib/local-store";
import { actCard, queryCard, CoreCard } from "@/app/lib/core/app-core";
import { childDeviceAliases } from "@/app/lib/child-device-aliases";
import { isMyChild, loadLinkedChildren } from "@/app/lib/guardian-children";
import { initCallGrantSync, initContactRevokeSync, dropCallGrantsForChildren, CALL_GRANTS_UPDATED_EVENT } from "@/app/lib/contact-grants";
import { forgetCoGuardianConsents } from "@/app/lib/co-guardian-consents";
import { initChildRequestAnswerSync } from "@/app/lib/parent-inbox";
import { ACCOUNT_FSK_LEVELS } from "@/app/auth/fsk";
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
 * Die Kategorien, die im Einstellungs-Spiegel stehen. `visible_spaces` hat
 * seine eigene Ablage. (Der frühere Schalter „Anrufe" stand nie hier und ist
 * seit 4703f ganz weg.)
 */
// 4456bp: the list is the core's (`guardianMirror` q `keys`); the type stays here.
export type MirrorSettingKey =
  | "language" | "start_screen" | "notifications" | "quiet_hours" | "room_likes" | "call_votes"
  | "world" | "allow_links" | "space_search" | "strangers" | "fsk" | "rewards";

// 3900s: the two stores, their stamps (`_at`, the layers under
// `visible_spaces`), the later-stamp rule with its future guard, the child's
// report read back, the merge of a selection, what the pots carry and the drop
// run in the core (card 2, part `guardianMirror`, start module). The sync
// engine, the child's ids, the linked children, the reward reading (card 5)
// and the FSK catalogue stay here.
function mirrorAsk<T>(question: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.Account, { guardianMirror: question });
}
function mirrorAct<T>(action: Record<string, unknown>): T {
  return actCard<T>(CoreCard.Account, { guardianMirror: action });
}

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



/** The categories the guardian side mirrors. */
export function guardianMirrorKeys(): string[] {
  return mirrorAsk<string[]>({ q: "keys" });
}

/** Is this a category the mirror holds? */
export function isGuardianMirrorKey(key: string): boolean {
  return isMirrorKey(key);
}

function isMirrorKey(key: string): key is MirrorSettingKey {
  return mirrorAsk<boolean>({ q: "isKey", key: String(key) });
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
// (`isFutureStamp` runs in the core.)


/**
 * Unter welcher Kennung dieses Kind in einer Ablage steht. Ein Kind mit mehreren
 * Geräten hat EINEN Eintrag: der vorhandene gewinnt, sonst die Gruppen-Kennung.
 * Ohne das legte die Rückmeldung eines zweiten Kind-Geräts einen zweiten Eintrag
 * an, und die Anzeige nähme mal den einen, mal den anderen.
 */
export function mirrorKeyFor(map: Record<string, unknown>, childId: string): string {
  return mirrorAsk<string>({ q: "keyFor", map: JSON.stringify(map ?? {}), who: whoOf(childId) });
}

function hintFor(childId: string): { groupId: string | null; alId: string | null } {
  const row = loadLinkedChildren().find((c) => c.childId === childId);
  return { groupId: row?.groupId ?? null, alId: row?.alId ?? null };
}

/** The child as the core needs it: its ids and its group. */
function whoOf(childId: string): { child: string; aliases: string[]; group: string | null } {
  const hint = hintFor(childId);
  return { child: String(childId ?? ""), aliases: childDeviceAliases(childId, hint), group: hint.groupId };
}

function notify(): void {
  if (typeof window === "undefined") return;
  try { window.dispatchEvent(new Event(GUARDIAN_MIRROR_UPDATED_EVENT)); } catch { /* noop */ }
}

// ── Einstellungen ────────────────────────────────────────────────────────────


// (`stampOf` and `putSetting` run in the core.)

/**
 * Eigene Verwalter-Handlung: Werte für ein Kind setzen und an die eigenen
 * Geräte verteilen. `at` ist der Setz-Zeitpunkt — derselbe, der beim Kind
 * ankommt, wo es ihn mitsigniert bekommt.
 */
/** Whether one mirror call goes on at all (the guards before the core's write). */
export function mirrorAdmits(what: "write" | "adopt" | "writeSpaces" | "adoptSpaces" | "reported", a: { childId?: unknown; key?: unknown; at?: unknown; ids?: unknown; payload?: unknown }): boolean {
  return mirrorAsk<boolean>({ q: "admits", what, args: a ?? {} });
}

export function writeGuardianSettingsMirror(
  childId: string,
  patch: Partial<Record<MirrorSettingKey, unknown>>,
  at: string = new Date().toISOString(),
): boolean {
  if (!mirrorAdmits("write", { childId })) return false;
  const out = mirrorAct<{ ok: boolean; items: SettingItem[] }>({ op: "write", who: whoOf(childId), patch: JSON.stringify(patch ?? {}), at: String(at) });
  for (const item of out.items) syncUpsert(POT_SETTING, item);
  return out.ok;
}

/**
 * Einen Wert von außen übernehmen — LWW je Kategorie. `true`, wenn er jetzt
 * dasteht. Ein Eintrag ohne Stempel (vor 1707 gesetzt) verliert gegen jeden
 * gestempelten: sein Zeitpunkt ist unbekannt, und die Rückmeldung des Kindes
 * trägt den wirklich übernommenen Stand.
 */
export function adoptGuardianSetting(childId: string, key: string, value: unknown, at: string): boolean {
  if (!mirrorAdmits("adopt", { childId, key, at })) return false;
  // `undefined` stays undefined (left out of the stored text), as before.
  const text = value === undefined ? undefined : JSON.stringify(value);
  return mirrorAct<boolean>({ op: "adopt", who: whoOf(childId), key, ...(text === undefined ? {} : { value: text }), at: String(at) });
}

// ── Sichtbare Kalender-Layer ─────────────────────────────────────────────────

// (`putSpaces` runs in the core.)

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
  return mirrorAsk<string[] | null>({ q: "merge", own: [...own], offered: [...offered], held: held === null ? null : [...held], next: [...next] });
}

/** Eigene Verwalter-Handlung: Kalender-Layer setzen und verteilen. */
export function writeVisibleSpacesMirror(childId: string, ids: string[] | null, at: string = new Date().toISOString()): boolean {
  if (!mirrorAdmits("writeSpaces", { childId, ids })) return false;
  if (!mirrorAct<boolean>({ op: "writeSpaces", who: whoOf(childId), ids, at: String(at) })) return false;
  syncUpsert(POT_SPACES, { childId, ids, at });
  return true;
}

/** Kalender-Layer von außen übernehmen — LWW. */
export function adoptVisibleSpaces(childId: string, ids: string[] | null, at: string): boolean {
  if (!mirrorAdmits("adoptSpaces", { childId, ids, at })) return false;
  return mirrorAct<boolean>({ op: "adoptSpaces", who: whoOf(childId), ids, at: String(at) });
}

// ── Rückmeldung des Kindes, übersetzt in den Spiegel ─────────────────────────

/**
 * Eine vom Kind zurückgemeldete Einstellung (Klartext-Payload, wie sie beim Kind
 * ankam) in den Spiegel übernehmen und an die eigenen Geräte weiterreichen.
 * Die Payload-Form ist die aus `child-settings-resend.ts` (`buildSettingPayloads`),
 * nur rückwärts gelesen. Unbekanntes oder Unlesbares bleibt draußen.
 */
export function adoptReportedSetting(childId: string, kategorie: string, payload: string, at: string): boolean {
  if (!mirrorAdmits("reported", { payload })) return false;
  // The reward is read as strictly as on the child (card 5, `applyGuardianSetting`).
  const reward = kategorie === "rewards" ? parseGuardianRewardSetting(payload) : undefined;
  const out = mirrorAct<{ pot: "spaces"; item: SpacesItem } | { pot: "setting"; item: SettingItem } | null>({
    op: "reported",
    who: whoOf(childId),
    kind: String(kategorie),
    payload,
    at: String(at ?? ""),
    ...(reward !== undefined && reward !== null ? { reward: JSON.stringify(reward) } : {}),
    levels: [...ACCOUNT_FSK_LEVELS],
  });
  if (!out) return false;
  if (out.pot === "spaces") syncUpsert(POT_SPACES, out.item);
  else syncUpsert(POT_SETTING, out.item);
  return true;
}

// (`parseReportedValue` runs in the core; the reward is read above.)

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
/**
 * The ids whose mirrors stay (each linked child's group and device aliases),
 * or `null` = touch nothing: the server has children but this device lists
 * none yet, so an empty list is no reason to drop.
 */
export function mirrorKeepIds(rows: Array<{ groupId: string | null; aliases: string[] }>, serverChildCount: number): string[] | null {
  return mirrorAsk<string[] | null>({ q: "keepIds", rows, serverChildCount });
}

export function dropMirrorsOfUnlinkedChildren(serverChildCount: number): void {
  const rows = loadLinkedChildren();
  const ids = mirrorKeepIds(rows.map((row) => ({ groupId: row.groupId ?? null, aliases: childDeviceAliases(row.childId, { groupId: row.groupId ?? null, alId: row.alId ?? null }) })), serverChildCount);
  if (ids === null) return;
  const keep = new Set<string>(ids);
  if (mirrorAct<boolean>({ op: "drop", keep: [...keep] })) notify();
  if (dropCallGrantsForChildren((childId) => !keep.has(childId)) > 0 && typeof window !== "undefined") {
    window.dispatchEvent(new Event(CALL_GRANTS_UPDATED_EVENT));
  }
  // 4616a: the yeses this device gave to a co-guardian of a child that left
  // witness nothing any more — they go with the child.
  forgetCoGuardianConsents({ keep });
}

// ── Anmeldung am Geräte-Abgleich ─────────────────────────────────────────────

/** The pot id of a mirrored setting (`<child>|<key>`) or a child's spaces (`<child>`). */
export function mirrorPotId(pot: "setting" | "spaces", item: unknown): string {
  return mirrorAsk<string>({ q: "potId", pot, item });
}

/** The pot's time of a mirrored entry. */
export function mirrorPotAt(item: unknown): string {
  return mirrorAsk<string>({ q: "potAt", item });
}

/** Does an entry from a sister device have the pot's shape (before „one of my children")? */
export function mirrorShapeOk(pot: "setting" | "spaces", item: unknown): boolean {
  return mirrorAsk<boolean>({ q: "shapeOk", pot, item });
}

let wired = false;

export function initGuardianMirrorSync(): void {
  if (wired) return;
  wired = true;
  // Die dritte Spiegel-Ablage — die erteilten Kontakt-Freigaben — wohnt bei
  // ihrem Speicher in `contact-grants.ts` und wird hier mit angemeldet.
  initCallGrantSync(isMyChild);
  // 4351d: and the held contact revokes, so any guardian device delivers them.
  initContactRevokeSync(isMyChild);
  // 2958ly: and the marks „this request was answered", so a sister device
  // drops the card instead of offering the buttons again.
  initChildRequestAnswerSync(isMyChild);

  registerSyncPot<SettingItem>({
    pot: POT_SETTING,
    idOf: (item) => mirrorPotId("setting", item),
    updatedAtOf: (item) => mirrorPotAt(item),
    // Nur für eigene Kinder: ein entferntes Kind darf über ein Geschwister-Gerät
    // nicht zurückkommen (**R6**).
    accept: (item) => mirrorShapeOk("setting", item) && isMyChild(item.childId),
    applyUpsert: (item) => adoptGuardianSetting(item.childId, item.key, item.value, item.at),
    applyRemove: () => false,
    readState: () => JSON.parse(mirrorAsk<string>({ q: "settingState" })) as SettingItem[],
    afterApply: (applied) => { if (applied.length) notify(); },
  });

  registerSyncPot<SpacesItem>({
    pot: POT_SPACES,
    idOf: (item) => mirrorPotId("spaces", item),
    updatedAtOf: (item) => mirrorPotAt(item),
    accept: (item) => mirrorShapeOk("spaces", item) && isMyChild(item.childId),
    applyUpsert: (item) => adoptVisibleSpaces(item.childId, item.ids, item.at),
    applyRemove: () => false,
    readState: () => {
      // The core asks for every child's ids: first which children the stores name.
      const ids = mirrorAsk<{ settings: string[]; spaces: string[] }>({ q: "ids" });
      const who = [...new Set([...ids.spaces, ...ids.settings])].map(whoOf);
      return JSON.parse(mirrorAsk<string>({ q: "spacesState", who })) as SpacesItem[];
    },
    afterApply: (applied) => { if (applied.length) notify(); },
  });
}
