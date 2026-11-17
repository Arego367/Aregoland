/**
 * Kind-Geräte-Aliasse — unter WELCHEN Kennungen liegen die Daten EINES Kindes?
 *
 * Alles, was ein Verwalter über sein Kind hält, hängt an einer GERÄTE-Kennung
 * (`childId`): das Kind-Profil (Name, Avatar, Adressen), das Taschengeld
 * (Einstellung, Kassenbuch, Anfragen), die Familien-Runde und die
 * Familien-Punkte. Die Kennung, unter der die Oberfläche das Kind führt, ist
 * aber NICHT fest:
 *
 *  * Die Kinder-Liste zeigt ein Kind als EINE Karte (`loadLinkedChildPersons`)
 *    und nimmt dafür den Vertreter der Geräte-Gruppe — die `group_id` aus dem
 *    Server-Paket, also das ÄLTESTE Gerät des Kind-Kontos. Fällt dieses Gerät
 *    weg, rückt das nächste nach: die Karte trägt ab da eine andere Kennung.
 *  * Wird auf einem Kind-Gerät der Speicher geleert und das Gerät danach neu
 *    ans Konto gehängt, entsteht eine ZUSÄTZLICHE Kennung unter demselben
 *    Konto-Anker.
 *  * Kind und Verwalter meinen ohnehin verschiedene Kennungen: der Verwalter
 *    rechnet mit dem Vertreter der Gruppe, das Kind auf seinem Gerät mit
 *    SEINER eigenen Kennung. Auf einem Kind-Zweitgerät gingen die beiden
 *    Seiten damit von Haus aus aneinander vorbei.
 *
 * In allen drei Fällen stand die Karte danach ohne Profil und ohne
 * Taschengeld da — die Daten lagen noch, nur unter der vorigen Kennung.
 * Genau das war Aras' „Eigentlich das ganze Konto ist dann weg" (1336c),
 * ohne dass er an seinem eigenen Gerät irgendetwas getan hätte.
 *
 * **Ein Kind ist ein MENSCH, kein Gerät.** Darum LESEN alle kind-gebundenen
 * Speicher über {@link childDeviceAliases}: die gefragte Kennung PLUS alle
 * anderen Geräte-Kennungen desselben Kindes. GESCHRIEBEN wird weiter unter
 * der gefragten Kennung — es gibt keine Umschlüsselung, keine Wanderung von
 * Bestand und damit auch keinen halben Zustand, wenn zwei Verwalter-Geräte
 * verschiedene Vertreter sehen.
 *
 * Zwei Quellen, je nach Seite:
 *  * VERWALTER-Seite — der `linked_children`-Zwischenspeicher. Zwei Zeilen
 *    gehören zum selben Kind, wenn sie dieselbe `groupId` tragen ODER dieselbe
 *    nicht-leere `alId`. Die AL-ID ist die konto-weite, server-vergebene
 *    Kennung des MENSCHEN (`al_id_account_anchor`) — sie überlebt den
 *    Geräte-Tausch, den die `groupId` nicht übersteht.
 *  * KIND-SEITE (bzw. jedes eigene Gerät) — die eigene Konto-Geräte-Liste.
 *
 * **Das Gedächtnis (1347h).** Der Zwischenspeicher trägt nur die Geräte, die
 * der Server GERADE meldet. Fällt eine Zeile heraus — Gerät entfernt, oder das
 * einzige Gerät des Kindes kommt nach dem Speicher-Leeren unter neuer Kennung
 * zurück —, wäre die Brücke zu allem gekappt, was unter der alten Kennung
 * geschrieben wurde. Die Daten lägen weiter im Speicher, nur fände sie niemand
 * mehr; die Karte sähe dabei gesund aus und meldete still „noch kein
 * Taschengeld eingerichtet". Darum merkt sich dieses Modul jede Zeile, die es
 * je gesehen hat ({@link rememberChildAliases}, Speicher
 * `aregoland_child_alias_memory`), und faltet sie mit.
 *
 * **Es wächst nicht ins Unendliche (R6).** Direkt nach dem Merken wird
 * aufgeräumt — über die KETTE, nicht über die einzelne Zeile: ein Eintrag
 * überlebt, solange er über eine seiner Gruppen oder seine AL-ID an etwas
 * anschließt, das die aktuelle Liste nennt (auch mehrere Glieder weit, siehe
 * {@link rememberChildAliases}). Ist das Kind ganz weg (Verknüpfung gelöst),
 * fällt sein ganzes Gedächtnis im selben Zug mit — die Zuordnung „diese Geräte
 * gehören diesem Kind" hat dann keinen Zweck mehr.
 *
 * **Es reist mit den eigenen Geräten des Verwalters (1403).** Die
 * kind-gebundenen Daten reisen im Abgleich; ein Verwalter-Gerät, das ERST NACH
 * dem Wegfall einer Zeile eingerichtet wird, bekäme sonst das Kassenbuch, aber
 * nicht den Weg dorthin. Der Topf dafür (`child_alias_memory`) hängt NICHT
 * hier, sondern in `child-alias-memory-sync.ts` daneben: dieses Modul bleibt
 * frei vom Abgleich-Baum und bietet dem Topf nur drei Stellen an —
 * {@link readChildAliasMemory} (Stand), {@link mergeChildAliasMemory}
 * (Fern-Eintrag hineinfalten, VEREINIGEN statt überschreiben) und
 * {@link onChildAliasMemoryChange} (was sich hier geändert hat). Gelöscht wird
 * über den Abgleich nichts: jedes Gerät räumt selbst gegen die Server-Liste
 * auf, und eine Lösch-Notiz eines Geräts mit halbem Stand könnte den Weg auf
 * allen anderen kappen.
 *
 * Since 3900ag the join, the memory's rules and the cloud log run in the core
 * (card 2, part `childAliases`, `core/src/cards/account/child_aliases.rs`);
 * this module is the adapter and keeps only the announcements to the sync pot.
 * The core reads the server's rows, the own account's devices and the identity
 * itself, so no mirrored keys stand here any more.
 */

import { readLocal, localKey } from "@/app/lib/local-store";
import { actCard, queryCard, CoreCard } from "@/app/lib/core/app-core";

// 3900ag: the join of a child's ids, the memory's rules (read, remember,
// merge) and the cloud log are the core's (card 2, part `childAliases`). The
// sync pot's announcements stay here.
function aliasAsk<T>(question: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.Account, { childAliases: question });
}
function aliasAct<T>(action: Record<string, unknown>): T {
  return actCard<T>(CoreCard.Account, { childAliases: action });
}
/** Eigener Speicher: gesehene Kind-Geräte-Zeilen (1347h). Gehört DIESEM Modul. */
export const CHILD_ALIAS_MEMORY_KEY = localKey("aregoland_child_alias_memory", { travels: "pot", pot: "child_alias_memory" });

// (3900ag: at most 200 remembered children and 32 ids per child — the core's.)

/** Zusatzwissen über ein Kind, das (noch) nicht im Zwischenspeicher steht. */
export interface ChildAliasHint {
  /** Gruppen-Kennung aus dem Server-Paket (`group_id`). */
  groupId?: string | null;
  /** Öffentliche AL-ID des Kindes (`al_id`). */
  alId?: string | null;
}

/** Kennung dieses Geräts (leer, solange keine Identität liegt). */
export function ownDeviceId(): string {
  const id = queryCard<string | null>(CoreCard.Account, { identity: { q: "deviceIdRaw" } });
  return typeof id === "string" ? id.trim() : "";
}

// ── Gedächtnis: einmal gesehene Kind-Geräte-Zeilen (1347h) ───────────────────

/**
 * Merkt sich die übergebenen Kind-Geräte-Zeilen und räumt im selben Zug auf.
 *
 * Gerufen von `saveLinkedChildrenFromServer` und `removeLinkedChildFromCache`
 * (`guardian-children.ts`) mit dem Stand, der ab jetzt gilt. `rows` ist die
 * VOLLSTÄNDIGE neue Liste — nicht ein Ausschnitt, sonst räumt das Aufräumen
 * unten die übrigen Kinder weg.
 *
 * **Aufgeräumt wird über die Kette, nicht über die einzelne Zeile.** Lebendig
 * ist zunächst, was die aktuelle Liste nennt (Gruppen + AL-IDs, dazu das schon
 * Gemerkte dieser Geräte). Dann wird so lange weitergezogen, wie ein gemerkter
 * Eintrag über eine seiner Gruppen oder seine AL-ID an etwas Lebendiges
 * anschließt. Ohne dieses Weiterziehen fiele genau der Fall durch, für den das
 * Gedächtnis da ist: Wird das ÄLTESTE Gerät entfernt, wandert die
 * Gruppen-Kennung auf das nächste — die alte Gruppe steht dann in keiner
 * aktuellen Zeile mehr, obwohl das Kind unverändert da ist.
 *
 * Was am Ende an nichts Lebendigem hängt, fällt weg: das Kind ist nicht mehr
 * verknüpft, und die Zuordnung „diese Geräte gehören diesem Kind" hat keinen
 * Zweck mehr (**R6**).
 */
export function rememberChildAliases(
  rows: ReadonlyArray<{ childId?: unknown; groupId?: unknown; alId?: unknown }>,
): void {
  if (!Array.isArray(rows)) return;
  const out = aliasAct<{ saved?: boolean; stored?: boolean; text?: string; learned?: string[] } | null>({ op: "remember", rows: JSON.stringify(rows) });
  if (!out) return;
  // `placeLocal` !== "nowhere": stored, or on the shelf.
  if (!out.stored && !(out.text != null && readLocal(CHILD_ALIAS_MEMORY_KEY) === out.text)) return;
  announce(out.learned ?? []);
}

// ── Anbindung an den Abgleich (1403) ─────────────────────────────────────────

/** Ein gemerktes Kind-Gerät, so wie es zwischen den eigenen Geräten reist. */
export interface ChildAliasMemoryItem {
  childId: string;
  groups: string[];
  alId: string | null;
  changedAt: string;
}

/** Der ganze Stand des Gedächtnisses — Voll-Stand des Topfes. */
export function readChildAliasMemory(): ChildAliasMemoryItem[] {
  return JSON.parse(aliasAsk<string>({ q: "memory" })) as ChildAliasMemoryItem[];
}

/**
 * Einen Eintrag von einem eigenen Gerät hineinfalten. VEREINIGT, nicht
 * überschrieben: jedes Gerät kennt einen anderen Teil der Gruppen-Geschichte,
 * und ein „jüngster gewinnt" würde genau das Glied wegwerfen, das die Kette
 * trägt. Eine AL-ID wird nie gegen eine andere getauscht — sie ist die
 * Kennung des Menschen, und zwei verschiedene heißen: nicht dasselbe Kind.
 *
 * Aufgeräumt wird hier NICHT: auf einem frisch eingerichteten Gerät kann die
 * Kinder-Liste noch leer sein, und ein Aufräumen dagegen würfe den gerade
 * angekommenen Weg sofort wieder weg. Das nächste Server-Paket räumt auf
 * ({@link rememberChildAliases}), mit der Kette, die jetzt dazugehört.
 *
 * Kein Rückruf an {@link onChildAliasMemoryChange}: was hereinkam, geht nicht
 * wieder hinaus. `true`, wenn sich etwas geändert hat UND es liegt.
 */
export function mergeChildAliasMemory(raw: unknown): boolean {
  const out = aliasAct<{ merged: boolean; stored?: boolean; text?: string }>({ op: "merge", item: JSON.stringify(raw ?? null) });
  if (!out.merged) return false;
  return out.stored === true || (out.text != null && readLocal(CHILD_ALIAS_MEMORY_KEY) === out.text);
}

type MemoryListener = (items: ChildAliasMemoryItem[]) => void;
let memoryListener: MemoryListener | null = null;
/**
 * Was gelernt wurde, bevor der Topf angemeldet war (das erste Server-Paket
 * kommt beim Start oft vor `init*Sync()`): es wartet hier, statt verloren zu
 * gehen. Nur Kennungen — gelesen wird beim Ausliefern, dann ist es der Stand,
 * der wirklich liegt.
 */
const pendingAnnounce = new Set<string>();

function announce(ids: string[]): void {
  if (!ids.length) return;
  if (!memoryListener) {
    for (const id of ids) pendingAnnounce.add(id);
    return;
  }
  const items = JSON.parse(aliasAsk<string>({ q: "memoryItems", ids })) as ChildAliasMemoryItem[];
  if (items.length) memoryListener(items);
}

/**
 * Meldet jede Zeile, die das Gedächtnis durch ein Server-Paket NEU gelernt hat.
 * Genau EIN Abnehmer (der Topf); ein zweiter Aufruf ersetzt den ersten. Was vor
 * der Anmeldung gelernt wurde, kommt beim Anmelden sofort.
 */
export function onChildAliasMemoryChange(listener: MemoryListener): void {
  memoryListener = listener;
  const waiting = [...pendingAnnounce];
  pendingAnnounce.clear();
  announce(waiting);
}

/**
 * Alle Geräte-Kennungen, unter denen Daten zu DIESEM Kind liegen können —
 * die gefragte Kennung immer zuerst, danach die übrigen Geräte desselben
 * Kindes (bzw. desselben eigenen Kontos).
 *
 * `hint` trägt das, was der Zwischenspeicher noch nicht weiß: ein gerade
 * frisch gekoppeltes Kind-Gerät steht beim ersten Server-Paket noch in keiner
 * Zeile, bringt seine `group_id`/`al_id` aber schon mit. Ohne den Hinweis
 * fände es seine Geschwister erst eine Runde später — und genau in dieser
 * Runde wird der Name aus dem Kind-Profil übernommen.
 *
 * Nie leer: ohne jedes Wissen kommt genau die gefragte Kennung zurück.
 */
export function childDeviceAliases(childId: string, hint?: ChildAliasHint): string[] {
  if (typeof childId !== "string" || !childId.trim()) return [];
  return aliasAsk<string[]>({
    q: "aliases", child: childId,
    ...(typeof hint?.groupId === "string" ? { group: hint.groupId } : {}),
    ...(typeof hint?.alId === "string" ? { alId: hint.alId } : {}),
  });
}

/**
 * Erster Treffer für dieses Kind in einer `childId → Wert`-Ablage — die
 * gefragte Kennung zuerst, dann die übrigen Geräte desselben Kindes.
 *
 * Für die kleinen Verwalter-seitigen Ablagen, die genauso an einer
 * Geräte-Kennung hängen wie Profil und Taschengeld (Haus-Freigabe je Kind,
 * zuletzt gesetzte Kind-Einstellungen). Ohne das stand nach einem
 * Vertreter-Wechsel auch dort wieder nichts.
 */
export function pickByChildAlias<T>(
  map: Record<string, T> | null | undefined,
  childId: string,
  hint?: ChildAliasHint,
): T | undefined {
  if (!map || typeof map !== 'object') return undefined;
  const key = firstAliasWithValue(childDeviceAliases(childId, hint), Object.keys(map).filter((k) => map[k] !== undefined && map[k] !== null));
  return key === null ? undefined : map[key];
}

/** The first of the aliases under which a value stands (`held`), or `null`. */
export function firstAliasWithValue(aliases: readonly string[], held: readonly string[]): string | null {
  return aliasAsk<string | null>({ q: "firstWithValue", aliases: [...aliases], held: [...held] });
}

/**
 * Dieselben Kennungen als Menge — für Filter-Schleifen über kind-gebundene
 * Listen (Kassenbuch, Anfragen, Punkte). EINMAL vor der Schleife bilden, nicht
 * je Eintrag: {@link childDeviceAliases} liest den Speicher.
 */
export function childAliasSet(childId: string, hint?: ChildAliasHint): Set<string> {
  return new Set(childDeviceAliases(childId, hint));
}
