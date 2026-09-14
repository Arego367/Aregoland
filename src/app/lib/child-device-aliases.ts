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
 * **Grenze, bewusst so:** Das Gedächtnis reist NICHT zwischen den Geräten des
 * Verwalters (kein Sync-Topf). Jedes Verwalter-Gerät baut es selbst auf,
 * während es die Zeilen sieht — was für jedes Gerät gilt, das zu der Zeit
 * schon dabei war. Ein Verwalter-Gerät, das ERST NACH dem Wegfall einer Zeile
 * eingerichtet wird, kennt die alte Kennung nicht und sieht den Bestand
 * darunter nicht. Es reist mit der Wolke-Sicherung mit (Kategorie `settings`,
 * neben den Kind-Profilen), das deckt den Regelfall ab.
 *
 * Bewusst abhängigkeits-arm: dieses Modul liest den localStorage direkt und
 * importiert KEINEN App-Code — gleiche Bauart und gleiche Begründung wie
 * `person-identity.ts`. So dürfen auch die kind-gebundenen Speicher (die
 * selbst tief unten liegen) es benutzen, ohne einen Import-Zyklus oder den
 * schweren Sync-Abhängigkeitsbaum einzufangen. Die gespiegelten Schlüssel
 * stehen unten mit ihrem Eigentümer-Modul dabei; `tests/child-device-aliases.smoke.mjs`
 * liest sie dort nach und wird rot, wenn einer davon wegwandert.
 */

import { writeLocal, localKey } from "@/app/lib/local-store";
/** Spiegel von `STORAGE_KEY` in `guardian-children.ts`. */
const LINKED_CHILDREN_KEY = 'aregoland_linked_children';
/** Spiegel von `ROSTER_KEY` in `account-devices.ts`. */
const ACCOUNT_DEVICES_KEY = 'aregoland_account_devices';
/** Spiegel des Identitäts-Schlüssels aus `auth/identity.ts`. */
const IDENTITY_KEY = 'aregoland_identity';
/** Eigener Speicher: gesehene Kind-Geräte-Zeilen (1347h). Gehört DIESEM Modul. */
const ALIAS_MEMORY_KEY = localKey("aregoland_child_alias_memory", {
  stays: "cache",
  why: "Gedächtnis gesehener Kind-Geräte aus der Kind-Liste; jedes Verwalter-Gerät baut es selbst auf.",
});

/**
 * Obergrenze des Gedächtnisses. Es fasst Geräte-Zeilen VERKNÜPFTER Kinder —
 * ein Verwalter kommt nie in die Nähe. Der Deckel ist der Notnagel gegen eine
 * verbogene Ablage; ausgeworfen wird der älteste Eintrag zuerst.
 */
const MAX_MEMORY = 200;

/**
 * Obergrenze der zurückgegebenen Kennungen. Ein Mensch hat keine 32 Geräte;
 * der Deckel hält eine verbogene Ablage davon ab, jede Lese-Stelle in eine
 * lange Schleife zu schicken.
 */
const MAX_ALIASES = 32;

interface LinkedChildRow {
  childId?: unknown;
  alId?: unknown;
  groupId?: unknown;
}

/** Zusatzwissen über ein Kind, das (noch) nicht im Zwischenspeicher steht. */
export interface ChildAliasHint {
  /** Gruppen-Kennung aus dem Server-Paket (`group_id`). */
  groupId?: string | null;
  /** Öffentliche AL-ID des Kindes (`al_id`). */
  alId?: string | null;
}

function readRaw(key: string): unknown {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function trimmed(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** Kennung dieses Geräts (leer, solange keine Identität liegt). */
function ownDeviceId(): string {
  const raw = readRaw(IDENTITY_KEY) as { deviceId?: unknown } | null;
  return trimmed(raw?.deviceId);
}

/** Alle Geräte-Kennungen des EIGENEN Kontos (Schlüssel und Eintrags-Feld). */
function ownAccountDeviceIds(): string[] {
  const raw = readRaw(ACCOUNT_DEVICES_KEY);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const fromKey = trimmed(key);
    if (fromKey) out.push(fromKey);
    const fromValue = trimmed((value as { deviceId?: unknown } | null)?.deviceId);
    if (fromValue && fromValue !== fromKey) out.push(fromValue);
  }
  return out;
}

/** Die Zeilen des `linked_children`-Zwischenspeichers (roh, ungefiltert). */
function linkedChildRows(): LinkedChildRow[] {
  const raw = readRaw(LINKED_CHILDREN_KEY);
  return Array.isArray(raw) ? (raw as LinkedChildRow[]) : [];
}

// ── Gedächtnis: einmal gesehene Kind-Geräte-Zeilen (1347h) ───────────────────

/**
 * Ein gemerktes Kind-Gerät.
 *
 * `groups` sind ALLE Gruppen-Kennungen, unter denen dieses Gerät je gemeldet
 * wurde — nicht nur die letzte. Das ist der Punkt: die Gruppen-Kennung ist die
 * des ältesten Geräts, und die WANDERT, sobald dieses Gerät wegfällt. Nur die
 * jüngste zu behalten hieße, die Kette genau an der Stelle zu kappen, an der
 * sie gebraucht wird. `seenAt` ordnet allein den Auswurf beim Deckel.
 */
interface RememberedRow {
  groups: string[];
  alId?: string | null;
  seenAt: string;
}

function readMemory(): Record<string, RememberedRow> {
  const raw = readRaw(ALIAS_MEMORY_KEY);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, RememberedRow> = {};
  for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
    const v = value as Partial<RememberedRow> | null;
    if (!v || typeof v !== 'object') continue;
    const groups = Array.isArray(v.groups) ? v.groups.filter((g) => !!trimmed(g)) : [];
    out[id] = { groups, alId: trimmed(v.alId) || null, seenAt: trimmed(v.seenAt) };
  }
  return out;
}

function writeMemory(map: Record<string, RememberedRow>): void {
  writeLocal(ALIAS_MEMORY_KEY, JSON.stringify(map));
}

/**
 * Die gemerkten Zeilen in derselben Form wie die des Zwischenspeichers — je
 * Gerät EINE Zeile pro gemerkter Gruppe. So verbindet die Faltung unten die
 * alte Gruppen-Kennung mit der neuen, ohne eine eigene Regel dafür zu brauchen.
 */
function rememberedRows(): LinkedChildRow[] {
  const out: LinkedChildRow[] = [];
  for (const [childId, r] of Object.entries(readMemory())) {
    const groups = r.groups.length ? r.groups : [childId];
    for (const groupId of groups) out.push({ childId, groupId, alId: r.alId ?? null });
  }
  return out;
}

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
  const map = readMemory();
  const jetzt = new Date().toISOString();
  for (const row of rows) {
    const id = trimmed(row?.childId);
    if (!id) continue;
    const groupId = trimmed(row?.groupId) || id;
    const alId = trimmed(row?.alId);
    const bisher = map[id];
    const groups = bisher?.groups ? [...bisher.groups] : [];
    if (!groups.includes(groupId)) groups.push(groupId);
    map[id] = {
      // Ein Gerät wandert nicht durch beliebig viele Gruppen; der Schnitt hält
      // eine verbogene Ablage klein und behält das Jüngste.
      groups: groups.slice(-MAX_ALIASES),
      // Eine einmal bekannte AL-ID nicht gegen eine leere tauschen: der Server
      // liefert sie nicht in jedem Paket, und sie ist die stärkere Klammer.
      alId: alId || bisher?.alId || null,
      seenAt: jetzt,
    };
  }

  const lebendeGruppen = new Set<string>();
  const lebendeAlIds = new Set<string>();
  const anschliessen = (groups: string[], alId: string | null | undefined): boolean => {
    let gewachsen = false;
    for (const g of groups) {
      const wert = trimmed(g);
      if (wert && !lebendeGruppen.has(wert)) { lebendeGruppen.add(wert); gewachsen = true; }
    }
    const a = trimmed(alId);
    if (a && !lebendeAlIds.has(a)) { lebendeAlIds.add(a); gewachsen = true; }
    return gewachsen;
  };
  for (const row of rows) {
    const id = trimmed(row?.childId);
    if (!id) continue;
    anschliessen([trimmed(row?.groupId) || id, ...(map[id]?.groups ?? [])], trimmed(row?.alId) || map[id]?.alId);
  }
  // Weiterziehen, bis nichts Neues mehr dazukommt. Die Grenze ist keine
  // Schätzung: die beiden Mengen wachsen nur, und mehr Elemente als hier
  // gezählt kann es nicht geben — jede Runde, die weiterläuft, legt mindestens
  // eines nach. Sie ist der Notnagel gegen eine verbogene Ablage, nicht die
  // Abbruch-Bedingung.
  const obergrenze = Object.keys(map).length * (MAX_ALIASES + 1) + rows.length * 2 + 2;
  for (let runde = 0; runde < obergrenze; runde += 1) {
    let gewachsen = false;
    for (const [id, eintrag] of Object.entries(map)) {
      const groups = eintrag.groups.length ? eintrag.groups : [id];
      const haengtDran =
        groups.some((g) => lebendeGruppen.has(trimmed(g)))
        || (!!trimmed(eintrag.alId) && lebendeAlIds.has(trimmed(eintrag.alId)));
      if (!haengtDran) continue;
      if (anschliessen(groups, eintrag.alId)) gewachsen = true;
    }
    if (!gewachsen) break;
  }
  // Geprüft wird NUR noch über die Gruppen. Das ist keine Lücke: wer über seine
  // AL-ID an etwas Lebendiges anschließt, hat oben im Weiterziehen seine eigene
  // Gruppe lebendig gemacht. Eine zweite AL-ID-Abfrage hier wäre ein Zweig, den
  // kein Prüflauf mehr rot bekommt — und genau solche Zweige verrotten.
  for (const [id, eintrag] of Object.entries(map)) {
    const groups = eintrag.groups.length ? eintrag.groups : [id];
    if (groups.some((g) => lebendeGruppen.has(trimmed(g)))) continue;
    delete map[id];
  }

  // Notnagel-Deckel: ältester Eintrag fliegt zuerst.
  const ids = Object.keys(map);
  if (ids.length > MAX_MEMORY) {
    ids
      .sort((a, b) => (map[a]?.seenAt ?? '').localeCompare(map[b]?.seenAt ?? ''))
      .slice(0, ids.length - MAX_MEMORY)
      .forEach((id) => delete map[id]);
  }
  writeMemory(map);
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
  const self = trimmed(childId);
  if (!self) return [];

  // Eigenes Konto (Kind-Sicht auf sein eigenes Taschengeld, Verwalter auf sich
  // selbst): die Konto-Geräte-Liste ist hier die genauere Quelle.
  const ownIds = ownAccountDeviceIds();
  if (self === ownDeviceId() || ownIds.includes(self)) {
    return capped([self, ...ownIds]);
  }

  // Verwalter-Sicht: Zeilen desselben Kindes über Gruppen-Kennung ODER AL-ID
  // einsammeln, bis nichts Neues mehr dazukommt (eine Zeile kann über die
  // Gruppe hereinkommen und eine weitere über ihre AL-ID nachziehen).
  // 1347h: aktuelle Zeilen PLUS die einmal gesehenen — sonst reißt die Brücke
  // in dem Moment, in dem eine Zeile aus der Server-Liste fällt.
  const rows = [...linkedChildRows(), ...rememberedRows()];
  const ids = new Set<string>([self]);
  const groups = new Set<string>();
  const alIds = new Set<string>();
  const hintGroup = trimmed(hint?.groupId);
  const hintAlId = trimmed(hint?.alId);
  if (hintGroup) groups.add(hintGroup);
  if (hintAlId) alIds.add(hintAlId);

  for (let runde = 0; runde < MAX_ALIASES; runde += 1) {
    let gewachsen = false;
    for (const row of rows) {
      const id = trimmed(row?.childId);
      if (!id) continue;
      // Die Gruppen-Kennung fehlt in Alt-Zeilen; dann ist das Gerät seine
      // eigene Gruppe (gleiche Regel wie `loadLinkedChildPersons`).
      const group = trimmed(row?.groupId) || id;
      const alId = trimmed(row?.alId);
      const gehoertDazu = ids.has(id) || groups.has(group) || (!!alId && alIds.has(alId));
      if (!gehoertDazu) continue;
      if (!ids.has(id)) { ids.add(id); gewachsen = true; }
      if (!groups.has(group)) { groups.add(group); gewachsen = true; }
      if (alId && !alIds.has(alId)) { alIds.add(alId); gewachsen = true; }
    }
    if (!gewachsen) break;
  }

  return capped([self, ...ids]);
}

/** Doppelte raus, gefragte Kennung zuerst, auf {@link MAX_ALIASES} gedeckelt. */
function capped(ids: string[]): string[] {
  const out: string[] = [];
  for (const id of ids) {
    const value = trimmed(id);
    if (!value || out.includes(value)) continue;
    out.push(value);
    if (out.length >= MAX_ALIASES) break;
  }
  return out;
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
  for (const alias of childDeviceAliases(childId, hint)) {
    const value = map[alias];
    if (value !== undefined && value !== null) return value;
  }
  return undefined;
}

/**
 * Dieselben Kennungen als Menge — für Filter-Schleifen über kind-gebundene
 * Listen (Kassenbuch, Anfragen, Punkte). EINMAL vor der Schleife bilden, nicht
 * je Eintrag: {@link childDeviceAliases} liest den Speicher.
 */
export function childAliasSet(childId: string, hint?: ChildAliasHint): Set<string> {
  return new Set(childDeviceAliases(childId, hint));
}
