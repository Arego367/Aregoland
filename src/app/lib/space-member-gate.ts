/**
 * Aregoland — DIE EINE TÜR: „Ist dieses Gerät noch Mitglied dieses Hauses?"
 *
 * Ein Rauswurf ist eine Entscheidung des Hauses (P11). Solange er nur dafür
 * sorgt, dass ein EHRLICHER Client aufhört zu senden, ist er ein Schalter und
 * kein Riegel (S12) — ein umgebauter Client schreibt weiter, und die
 * verbliebenen Mitglieder zeigen es an. Dieses Modul beantwortet die eine Frage,
 * an der sich das entscheidet, und zwar für JEDEN Weg, auf dem etwas von einem
 * anderen Gerät hereinkommt: Kanal-Nachricht, Raum-Aufgabe, alles Künftige.
 *
 * WARUM EIN MODUL UND NICHT JE WEG EINE ZEILE: Bis hierher stand die Frage
 * zweimal verschieden im Baum — im Kanal-Empfang als Rollen-Prüfung auf einem
 * Mitglieder-Stand, der beim Öffnen des Kanals eingefroren wurde, und im
 * Aufgaben-Empfang gar nicht (dort prüfte `acceptedForSpace`, ob ICH noch
 * Mitglied bin, nie ob der ABSENDER es ist). Zwei Wege, dieselbe fehlende
 * Frage; beim dritten hätte sie wieder gefehlt. Jetzt gibt es eine Stelle, die
 * sie stellt, und jede neue Empfangs-Art ruft sie auf, statt sie nachzubauen.
 *
 * IMMER FRISCH, NIE AUS EINEM SCHNAPPSCHUSS. Der Mitglieder-Stand wird bei
 * JEDER Frage aus dem Speicher gelesen. Genau daran scheiterte der Kanal-Weg:
 * seine Mitglieder-Liste stammte aus der Closure des Kanal-Öffnens, und die
 * frischt sich nicht auf — wer rausgeworfen wurde, WÄHREND der Kanal offen war,
 * kam bis zum nächsten Öffnen weiter durch.
 *
 * KEIN SERVER-HEBEL (S11). Gelesen wird ausschließlich der lokale Haus-Stand,
 * den dieses Gerät selbst geprüft hat (Roster-Merge mit Tombstones). Der Server
 * sagt hier nichts, und niemand kann diese Tür von außen aufhalten.
 *
 * WAS ES NICHT IST: Das ist die MITGLIEDS-Frage, nicht die Rollen-Frage. Ob ein
 * Mitglied einen bestimmten Kanal lesen oder beschreiben darf, entscheiden
 * weiterhin `canSeeChannel`/`canWriteChannel` an ihren Stellen. Hier steht die
 * gröbere, davor liegende Frage — wer gar nicht mehr dazugehört, kommt an der
 * Rollen-Frage nie an.
 */

const SPACES_KEY = "aregoland_spaces";

/** Rohform, wie sie im Speicher liegt — bewusst nur die Felder, die zählen. */
interface RawMember {
  deviceId?: unknown;
  memberDevices?: { devices?: { deviceId?: unknown }[] };
}
interface RawChannel { id?: unknown }
interface RawRoom { channels?: RawChannel[] }
interface RawTombstone { deviceId?: unknown }
interface RawSpace {
  id?: unknown;
  founderId?: unknown;
  members?: RawMember[];
  removedMembers?: RawTombstone[];
  channels?: RawChannel[];
  rooms?: RawRoom[];
}

interface MembershipIndex {
  /** Haus-ID → Geräte-IDs aller Mitglieder (Gründer und Geschwister-Geräte inbegriffen). */
  membersBySpace: Map<string, Set<string>>;
  /**
   * Haus-ID → Geräte-IDs mit Entfernungs-Grabstein (`Space.removedMembers`).
   * Der BELEG einer Entfernung, im Unterschied zum blossen Fehlen im Roster.
   */
  removedBySpace: Map<string, Set<string>>;
  /** Kanal-ID → Haus-ID. Deckt Haus- UND Raum-Kanäle ab (die Kanal-Falle, siehe unten). */
  spaceByChannel: Map<string, string>;
}

/**
 * Zwischenspeicher gegen die ROHFORM, nicht gegen ein Ereignis.
 *
 * Der Haus-Stand wird an gut fünfzehn Stellen im Baum geschrieben, und nicht
 * jede davon meldet die Änderung an. Ein Zwischenspeicher, den ein Ereignis
 * verwerfen muss, wäre also genau der Riegel, den man beim nächsten Schreiber
 * vergisst — und sein Vergessen fiele niemandem auf, weil er dann einfach ein
 * altes Mitglied durchlässt. Verglichen wird darum die gelesene Zeichenkette
 * selbst: ändert sie sich, wird neu gebaut. Das kostet einen String-Vergleich
 * pro Frage und kann nicht veralten.
 */
let cachedRaw: string | null = null;
let cachedIndex: MembershipIndex | null = null;

function deviceIdsOf(member: RawMember | undefined): string[] {
  const out: string[] = [];
  if (typeof member?.deviceId === "string" && member.deviceId) out.push(member.deviceId);
  for (const d of member?.memberDevices?.devices ?? []) {
    if (typeof d?.deviceId === "string" && d.deviceId) out.push(d.deviceId);
  }
  return out;
}

function buildIndex(raw: string | null): MembershipIndex {
  const index: MembershipIndex = {
    membersBySpace: new Map(), removedBySpace: new Map(), spaceByChannel: new Map(),
  };
  let spaces: RawSpace[];
  try {
    const parsed = JSON.parse(raw ?? "[]");
    spaces = Array.isArray(parsed) ? parsed : [];
  } catch {
    // Unlesbarer Haus-Stand heißt „ich kenne kein Haus", nicht „alles erlaubt":
    // ein leerer Index lässt jede Frage mit bekanntem Haus scheitern, und wo
    // gar kein Haus bekannt ist, gibt es auch nichts zu entscheiden.
    return index;
  }
  for (const s of spaces) {
    if (!s || typeof s.id !== "string" || !s.id) continue;
    const ids = new Set<string>();
    // Der Gründer steht nicht in jeder Mitglieder-Liste — er ist trotzdem im
    // Haus. Ohne diese Zeile schlösse die Tür ausgerechnet den aus, dem das
    // Hausrecht gehört (P11).
    if (typeof s.founderId === "string" && s.founderId) ids.add(s.founderId);
    for (const m of s.members ?? []) for (const id of deviceIdsOf(m)) ids.add(id);
    index.membersBySpace.set(s.id, ids);
    const removed = new Set<string>();
    for (const t of s.removedMembers ?? []) {
      if (typeof t?.deviceId === "string" && t.deviceId) removed.add(t.deviceId);
    }
    index.removedBySpace.set(s.id, removed);
    // DIE KANAL-FALLE (dieselbe wie beim Haus-Räumen, `space-purge.ts`): nur der
    // globale Kanal trägt die Haus-ID in seiner eigenen ID; jeder weitere heißt
    // `ch-<zufall>`, und die Kanäle der Räume hängen noch eine Ebene tiefer. Wer
    // die Zuordnung über den Namen rät, erwischt genau einen Kanal pro Haus und
    // lässt alle anderen ungeschützt. Darum wird sie aus dem Haus-Stand
    // aufgelöst. Räume liegen flach in `space.rooms` (Verschachtelung läuft über
    // `parentRoomId`), eine Ebene genügt also für alle.
    for (const c of s.channels ?? []) {
      if (typeof c?.id === "string" && c.id) index.spaceByChannel.set(c.id, s.id);
    }
    for (const r of s.rooms ?? []) {
      for (const c of r?.channels ?? []) {
        if (typeof c?.id === "string" && c.id) index.spaceByChannel.set(c.id, s.id);
      }
    }
  }
  return index;
}

function currentIndex(): MembershipIndex {
  let raw: string | null;
  try {
    raw = localStorage.getItem(SPACES_KEY);
  } catch {
    return { membersBySpace: new Map(), removedBySpace: new Map(), spaceByChannel: new Map() };
  }
  if (raw !== cachedRaw || !cachedIndex) {
    cachedRaw = raw;
    cachedIndex = buildIndex(raw);
  }
  return cachedIndex;
}

/** Nur für Prüfläufe: den Zwischenspeicher vergessen. */
export function resetSpaceMemberGateCache(): void {
  cachedRaw = null;
  cachedIndex = null;
}

/**
 * Die Frage. `true` heißt: dieses Gerät gehört im aktuell gespeicherten Stand
 * zu diesem Haus — als Mitglied, als Gründer oder als Geschwister-Gerät eines
 * Mitglieds (1221: ein Mensch schreibt vom PC statt vom Handy und ist derselbe).
 *
 * Ein unbekanntes Haus ergibt `false`. Das ist kein Sonderfall, sondern die
 * ehrliche Antwort: über ein Haus, das dieses Gerät nicht kennt, kann es keine
 * Mitgliedschaft feststellen — und Nicht-Wissen ist ein Nein (S10).
 */
export function isSpaceMemberDevice(
  spaceId: string | null | undefined,
  deviceId: string | null | undefined,
): boolean {
  if (!spaceId || !deviceId) return false;
  return currentIndex().membersBySpace.get(spaceId)?.has(deviceId) === true;
}

/**
 * Welches Haus besitzt diesen Kanal? `null` heißt: keins von denen, die dieses
 * Gerät kennt.
 */
export function spaceIdOfChannel(channelId: string | null | undefined): string | null {
  if (!channelId) return null;
  return currentIndex().spaceByChannel.get(channelId) ?? null;
}

/**
 * Liegt für dieses Gerät ein Entfernungs-Grabstein vor (`Space.removedMembers`)?
 *
 * Das ist der BELEG einer Entfernung — im Unterschied zum blossen Fehlen im
 * Roster. Genau diese Unterscheidung pflegt der Roster-Merge ohnehin schon
 * ([[6.23]]): „mit Tombstones ist die Entfernung explizit belegt, Abwesenheit
 * heisst nur noch: kenne ich nicht". Ein Re-Beitritt raeumt den Grabstein ab
 * (`clearRemovedMember`), er zeigt also immer auf den JETZIGEN Stand.
 */
export function isRemovedFromSpace(
  spaceId: string | null | undefined,
  deviceId: string | null | undefined,
): boolean {
  if (!spaceId || !deviceId) return false;
  return currentIndex().removedBySpace.get(spaceId)?.has(deviceId) === true;
}

/**
 * Das Urteil für einen KANAL — die Form, die der Empfang braucht.
 *
 *  * `"member"`   — der Absender gehört zum Haus dieses Kanals.
 *  * `"removed"`  — er gehört nicht dazu, und ein Grabstein BELEGT die
 *                   Entfernung. Das ist der Rausgeworfene.
 *  * `"unknown"`  — er gehört nicht dazu, aber nichts belegt eine Entfernung.
 *  * `"no-space"` — kein bekanntes Haus besitzt diesen Kanal.
 *
 * WARUM `removed` UND `unknown` GETRENNT SIND, obwohl beide „kein Mitglied"
 * heissen: Fürs ANNEHMEN sind sie dasselbe — beide sind ein Nein, denn
 * Nicht-Wissen ist ein Nein (**S10**), und dabei bleibt es. Fürs WEGWERFEN von
 * Schlüsselmaterial sind sie es NICHT.
 *
 * `unknown` heisst nämlich auch: „mein Roster ist noch nicht so weit". Genau
 * das kommt vor und ist kein Fehler — ein frisch beigetretenes Mitglied und
 * ein frisch verknüpftes Geschwister-Gerät ([[6.100]]) verteilen ihren
 * Sender-Schlüssel, sobald SIE den Kanal öffnen, und der Beweis ihrer
 * Zugehörigkeit reist auf einem anderen Weg als der Schlüssel. Trifft der
 * Schlüssel zuerst ein und würde er dabei WEGGEWORFEN, wäre er dauerhaft weg:
 * nachgereicht wird er erst, wenn der Absender den Kanal das nächste Mal
 * öffnet. Aus einem gelösten Wettlauf würde so ein neuer.
 *
 * Der Riegel leidet darunter nicht. Unmöglich wird das Mitlesen durch das
 * VERWEIGERN, nicht durch das Wegwerfen — und verweigert wird bei `removed`
 * wie bei `unknown`. Das Wegwerfen ist das Aufräumen dahinter (**R6**), und
 * das hängt sich an den Beleg statt an eine Vermutung.
 *
 * `"no-space"` ist AUSDRÜCKLICH kein Nein. Zwei Fälle liegen darin, und in
 * beiden gibt es keine Mitgliedschaft, die etwas entscheiden könnte:
 *
 *  1. Ein Gruppen-Anruf (`call:group:<id>`). Der lebt nicht in einem Haus und
 *     hat seinen eigenen Teilnehmer-Kreis; ein Nein hier bräche jeden
 *     Gruppen-Anruf, ohne irgendetwas zu schützen.
 *  2. Ein Haus, das dieses Gerät gar nicht (mehr) hat. Dann bin ich selbst
 *     nicht darin, habe dort keinen Kanal offen und nichts zu entschlüsseln —
 *     es gibt niemanden, den ein Nein hier schützen würde.
 *
 * Wer einen neuen Kanal-Typ ANLEGT, der zu einem Haus gehört, muss ihn im
 * Haus-Stand führen — sonst landet er hier in `"no-space"` und ist ungeschützt.
 */
export type ChannelSenderVerdict = "member" | "removed" | "unknown" | "no-space";

export function judgeChannelSender(
  channelId: string | null | undefined,
  senderDeviceId: string | null | undefined,
): ChannelSenderVerdict {
  const spaceId = spaceIdOfChannel(channelId);
  if (!spaceId) return "no-space";
  if (isSpaceMemberDevice(spaceId, senderDeviceId)) return "member";
  return isRemovedFromSpace(spaceId, senderDeviceId) ? "removed" : "unknown";
}

/**
 * Der Aufrufer-freundliche Name für „kein Mitglied dieses Hauses" — `removed`
 * ODER `unknown`. Wer ANNIMMT, fragt das hier; wer WEGWIRFT, fragt nach
 * `"removed"`. Die Unterscheidung steht damit an EINER Stelle, statt sich an
 * jeder Aufrufstelle als String-Vergleich zu wiederholen (und dort beim
 * nächsten neuen Urteilswert falsch zu werden).
 */
export function channelSenderIsOutsider(verdict: ChannelSenderVerdict): boolean {
  return verdict === "removed" || verdict === "unknown";
}
