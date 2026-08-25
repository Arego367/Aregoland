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
 *  * KIND-Seite (bzw. jedes eigene Gerät) — die eigene Konto-Geräte-Liste.
 *
 * Bewusst abhängigkeits-arm: dieses Modul liest den localStorage direkt und
 * importiert KEINEN App-Code — gleiche Bauart und gleiche Begründung wie
 * `person-identity.ts`. So dürfen auch die kind-gebundenen Speicher (die
 * selbst tief unten liegen) es benutzen, ohne einen Import-Zyklus oder den
 * schweren Sync-Abhängigkeitsbaum einzufangen. Die gespiegelten Schlüssel
 * stehen unten mit ihrem Eigentümer-Modul dabei; `tests/child-device-aliases.smoke.mjs`
 * liest sie dort nach und wird rot, wenn einer davon wegwandert.
 */

/** Spiegel von `STORAGE_KEY` in `guardian-children.ts`. */
const LINKED_CHILDREN_KEY = 'aregoland_linked_children';
/** Spiegel von `ROSTER_KEY` in `account-devices.ts`. */
const ACCOUNT_DEVICES_KEY = 'aregoland_account_devices';
/** Spiegel des Identitäts-Schlüssels aus `auth/identity.ts`. */
const IDENTITY_KEY = 'aregoland_identity';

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
  const rows = linkedChildRows();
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
