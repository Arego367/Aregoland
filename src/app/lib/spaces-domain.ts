// Aufgabe 1371: Pure Helpers, Types und Konstanten für SpacesScreen.tsx
// in ein eigenes Domain-Modul gezogen. Inhaltlich unverändert — nur Ort und
// `export`-Marker. Verwender: SpacesScreen.tsx (Haupt-Konsument), plus
// extrahierte Sub-Komponenten in components/spaces/.
//
// `migrateSpaceFeaturesV1` läuft beim Modul-Load (einmalig pro Tab/Session).

import { ownIdentityForDevice } from '@/app/lib/identities/haus-identity';
import type { ShareableName } from "@/app/lib/shareable-name";
import { Home, School, Heart, Briefcase, Landmark, Globe, Wrench } from "lucide-react";
import i18n from "@/i18n/i18n";
import { isDeviceId } from "@/app/auth/crypto";
import { loadIdentity, normalizeAlId } from "@/app/auth/identity";
import { resolveKnownMemberName, localContactNickname } from "@/app/lib/app-helpers";
import { fskLevelsFromFloor, normalizeFskLevels, type FskLevel } from "@/app/auth/fsk";
import type { FounderGoneAction } from "@/app/lib/space-founder-gone";
import { normalizeFounderGoneAction } from "@/app/lib/space-founder-gone";
import type { RoomTaskAward, ChildScheduleConfig } from "@/app/types";
import { localGuardiansOfChild } from "@/app/lib/space-child-guardians";
import type { AccountKeySuccession } from "@/app/lib/account-key-lineage";
import type { SpaceMemberBundle } from "@/app/lib/space-member-bundles";
import { getAccountRoster } from "@/app/lib/account-devices";
import { loadLocalSignalBundle } from "@/app/lib/signal/local-bundle-mirror";
import { ownBundleOffer } from "@/app/lib/space-bundle-exchange";
import { loadRoomTasks } from "@/app/lib/room-tasks";
import { getEntriesBySpace } from "@/app/lib/timetable";
import { spaceHasWishes } from "@/app/lib/space-wishes";
import { getHolidaysBySpace, getConfigsBySpace } from "@/app/lib/school-schedule";
import { getAbsencesBySpace } from "@/app/lib/member-absence";
import { loadTemplatesForSpace } from "@/app/lib/room-task-templates";
import { loadSpaceImageRefs } from "@/app/lib/space-image-refs";
import { toSpaceTextColor, type SpaceTextColor } from "@/app/lib/space-text-color";
import { sanitizeSpaceLook, type SpaceLook } from "@/app/lib/space-look";
import { SpaceVersionStore } from "@/app/lib/gossip";
import { type OrgVisibility, buildOrgTree, type OrgTreeNode } from "@/app/lib/org-tree";
import { notifySpacesChanged } from "@/app/lib/spaces-events";
import { ensureSpacePayState, type SpacePayStatus } from "@/app/auth/space-subscription";
import type { SpaceFeatures, SpaceReport, SpaceSyncPayload } from "@/app/lib/spaces-api";
// Aufgabe 863: Rollen-/Gründer-Signatur. Nur TYPEN (kein Laufzeit-Import → kein
// Zyklus, space-role-signature importiert Werte aus diesem Modul).
import type { RoleGrant, FounderTransfer, RoleDelegation } from "@/app/lib/space-role-signature";
// 925: Signatur der Rechte-Matrix — ebenfalls nur als TYP.
import type { RoleMatrixGrant } from "@/app/lib/space-role-matrix-signature";
// 1107: Nachweis über die AL-H-ID des Hauses — ebenfalls nur als TYP.
import type { SpaceAlIdGrant } from "@/app/lib/space-al-id-grant";
// 1151: Nachweis über die FSK-Stufen-Menge des Hauses — ebenfalls nur als TYP.
import type { SpaceFskGrant } from "@/app/lib/space-fsk-grant";
import type { SignedFolderSharePolicy } from "@/app/lib/space-cloud-folder-share-policy";
import type { NodeGrant } from "@/app/lib/node-grant";
import { writeLocal, localKey } from "@/app/lib/local-store";

// ── Types ──

export type SpaceTemplate = "family" | "school" | "club" | "work" | "government" | "community" | "custom";
export type SpaceRole = "founder" | "admin" | "guest";

/**
 * 880: Benachrichtigungs-Modus eines Mitglieds für EIN Haus — zugleich das
 * Wire-Format des mit-synchronisierten Weck-Wunsches ({@link SpaceMember.wake}).
 *
 *  - `all`      — auch eine normale Chat-Nachricht darf wecken.
 *  - `mentions` — nur Wichtiges (@Erwähnung, News/Ankündigung, Moderation). STANDARD.
 *  - `muted`    — nichts aus diesem Haus weckt.
 *
 * Die Werte stehen HIER und nicht bei der Einstellungs-Oberfläche, weil sie über
 * die Leitung gehen: `menschen-rooms.ts` (`RoomNotificationsMode`) ist nur noch
 * ein Alias darauf. Eine zweite Liste derselben Werte würde beim nächsten
 * Zusatz-Modus auseinanderlaufen, und die Seite, die den Weck-Ruf entscheidet,
 * ist die, die recht behalten muss.
 */
export type SpaceWakePref = "all" | "mentions" | "muted";

/** Standard-Weck-Wunsch, wenn ein Mitglied keinen veröffentlicht hat (Aras 873o). */
export const DEFAULT_SPACE_WAKE_PREF: SpaceWakePref = "mentions";

/** Ein unbekannter/fehlender Wert fällt auf den Standard — nie auf `all`. */
export function normalizeSpaceWakePref(value: unknown): SpaceWakePref {
  return value === "all" || value === "mentions" || value === "muted"
    ? value
    : DEFAULT_SPACE_WAKE_PREF;
}

/**
 * 880: Klasse eines Haus-Ereignisses — zusammen mit {@link SpaceWakePref} die
 * ganze Regel, ob gemeldet/geweckt wird.
 *  - `important` = @Erwähnung, News/Ankündigung/Termin, Moderator-Ereignisse
 *    (Beitritt, neues Mitglied, Meldung) — das Wichtige, selten.
 *  - `chat`      = normale Chat-Nachricht im Haus — die Masse.
 */
export type SpaceWakeClass = "important" | "chat";

/**
 * 880: Darf ein Ereignis dieser Klasse jemanden mit diesem Wunsch erreichen?
 *
 * DIE EINE STELLE für diese Regel — sie entscheidet an zwei weit auseinander
 * liegenden Orten dasselbe: beim EMPFÄNGER über die Meldung der laufenden App
 * (`spaceEventAllowed`, menschen-rooms.ts) und beim ABSENDER darüber, wen er bei
 * geschlossener App überhaupt wecken darf (`wakeSpaceMembers`, space-wake.ts).
 * Zwei Kopien wären genau der Fehler, den 880 aufgeräumt hat: die Oberfläche
 * kannte einen Modus („Alle"), den auf der anderen Seite niemand abfragte.
 *
 * Steht hier und nicht bei einem der beiden Aufrufer, weil beide dieses Modul
 * ohnehin laden — anderswo entstünde ein Import-Ring.
 */
export function mayWake(pref: SpaceWakePref, cls: SpaceWakeClass): boolean {
  if (pref === "muted") return false;
  if (pref === "mentions") return cls === "important";
  return true;
}

/**
 * 880: Was dieses Mitglied veröffentlicht hat; ohne Angabe gilt der Standard.
 *
 * Ein UNBEKANNTES Mitglied (nicht im Roster, oder ein Gerät, dessen Wunsch uns
 * noch nicht erreicht hat) zählt damit als „Nur Erwähnungen": Wichtiges ja, Chat
 * nein. Bewusst diese Richtung — eine Kenntnislücke darf niemanden ungefragt
 * lauter stellen.
 */
export function memberWakePref(member: Pick<SpaceMember, "wake"> | undefined): SpaceWakePref {
  return normalizeSpaceWakePref(member?.wake);
}

export interface SpaceMember {
  deviceId: string;
  displayName: ShareableName;
  /**
   * Primär-/Anzeige-Rolle = höchste Präzedenz aus `roles` (founder > admin >
   * Custom > guest, siehe `primaryRole`). Bleibt für Abwärtskompatibilität mit
   * Alt-Clients erhalten, die nur dieses Feld kennen. Single Source of Truth ist
   * `roles`; `role` wird daraus abgeleitet (siehe `addMemberRole`/`removeMemberRole`).
   */
  role: SpaceRole;
  /**
   * 187i (Aufgabe 187, Aras-Entscheidung Schritt H): ein Mitglied darf mehrere
   * Rollen gleichzeitig tragen (z.B. Lehrer UND Elternteil). Kanonische Liste —
   * built-in (`founder`/`admin`/`guest`) und Custom-Rollen-Namen gemischt, wie
   * `role`. Bestand ohne `roles` wird in `loadSpaces` aus `role` aufgefüllt
   * (`[role]`); umgekehrt leitet sich `role` per `primaryRole` aus `roles` ab.
   * Lese-Helfer: `memberRoleList`, `memberHasRole`.
   */
  roles?: (SpaceRole | string)[];
  joinedAt?: string;
  /**
   * Änderungs-Stempel dieses Mitglieds-Eintrags (Beitritt, Rollenwechsel,
   * Gründer-Übergabe) — der LWW-Anker des Roster-Merges (`mergeSpaceRoster`):
   * bei zwei Ständen desselben Mitglieds gewinnt der jüngere Stempel, und ein
   * Eintrag überlebt einen Entfernungs-Tombstone nur, wenn sein Stempel jünger
   * als `removedAt` ist (Re-Join). Fehlend (Bestand) zählt als ältester Stand —
   * ein eingehender Eintrag ersetzt ihn wie vor dem Umbau. Wird an den
   * Mutations-Stellen gesetzt, nicht automatisch.
   */
  updatedAt?: string;
  /**
   * Lebenszeichen: wann dieses Mitglied das Haus zuletzt GEÖFFNET hat. Wird vom
   * Mitglied selbst gesetzt (`markSpaceVisited`, `space-member-seen.ts`, Takt
   * 6h) und beim Empfang MONOTON gemergt (nur der spätere Stempel gewinnt,
   * `maxIso` — wie `joinedAt`), damit ein alter Sync die Anzeige nicht
   * zurückdreht.
   *
   * BEWUSST NICHT an `updatedAt` gehängt: das ist der LWW-Anker des
   * Roster-Merges und bumpt bei jedem Rollenwechsel — daran gehängt sähe jeder
   * aktiv aus, dessen Rolle mal jemand angefasst hat.
   *
   * Der Stempel ist selbst gesetzt und nicht signiert — man kann sich „aktiv"
   * schummeln. Die einzige Folge wäre, dass ein Gründer einen nicht aufräumt;
   * dagegen wird bewusst nichts gebaut. Die Gegenrichtung (jemanden fälschlich
   * als inaktiv hinstellen) ist durch die Monotonie ausgeschlossen — ein
   * älterer Stempel gewinnt nie.
   */
  lastSeen?: string;
  /**
   * 880: Weck-Wunsch dieses Mitglieds für DIESES Haus — die einzige Angabe, aus
   * der ein Absender ablesen kann, ob er den Empfänger bei geschlossener App
   * wecken darf. Vom Mitglied selbst gesetzt (`publishSpaceWakePref`,
   * `space-wake.ts`), Standard-Bedeutung bei fehlendem Feld: `'mentions'`.
   *
   * WARUM ÜBERHAUPT SYNCHRONISIERT: Der Weck-Ruf ist inhaltsfrei — er trägt
   * kein `spaceId` (der Server darf das Haus nie erfahren) und wird am
   * gesperrten Handy von der Hülle angezeigt, ohne dass die Web-Schicht läuft.
   * Der Empfänger kann ihn dort also nicht mehr filtern. Wer „Stumm" wirklich
   * halten will, muss dafür sorgen, dass der ABSENDER gar nicht erst weckt —
   * und dazu muss der Absender den Wunsch kennen.
   *
   * VERTRAUEN: nicht signiert, wie {@link lastSeen}. Ein Mitglied kann im
   * Roster den Wunsch eines anderen fälschen und ihn damit gegenüber Dritten
   * stummstellen. Drei Riegel begrenzen das: `wakeAt` wird gegen die Zukunft
   * gekappt (`clampMemberStamps`), sodass keine Fälschung dauerhaft gewinnt;
   * das eigene Gerät liest den eigenen Wunsch NIE aus dem Roster, sondern aus
   * den lokalen Einstellungen; und beim Öffnen des Hauses stellt es einen
   * abweichenden Roster-Eintrag mit frischem Stempel richtig
   * (`reassertSpaceWakePref`). Bewusst keine Signatur: es geht um eine
   * Benachrichtigung, nicht um ein Recht — die Nachricht selbst kommt so oder
   * so an, sobald das Haus geöffnet wird.
   */
  wake?: SpaceWakePref;
  /**
   * 880: LWW-Anker von {@link wake} — bei zwei Ständen gewinnt der jüngere
   * Stempel. BEWUSST NICHT an `updatedAt` gehängt (dem Roster-LWW): sonst
   * setzte ein Rollenwechsel von einem Gerät, das den Wunsch noch nicht kennt,
   * die Wahl des Mitglieds zurück — derselbe Grund wie bei {@link lastSeen}.
   */
  wakeAt?: string;
  /**
   * Öffentliche AL-ID dieses Mitglieds („AL-…"). Die EINZIGE Kennung, die im
   * Haus angezeigt werden darf — die Geräte-ID bleibt intern (technische
   * Identität: MLS-Leaves, Sender-Keys, Roster-Schlüssel) und steht nirgends
   * mehr in der Oberfläche.
   *
   * WARUM IM ROSTER: Die AL-ID muss P2P mitreisen. Der Weg „Server fragen,
   * welche AL-ID zu dieser Geräte-ID gehört" ist verboten (S2) — eine solche
   * Abfrage verriete dem Server, wer sich für wen interessiert, und baute genau
   * die Beziehung auf, die er nicht haben darf. Sie reist darum wie der Rest des
   * Mitglieds-Eintrags im verschlüsselten Haus-Sync.
   *
   * SELBST GESETZT: Jedes Mitglied trägt nur seine EIGENE ein
   * (`space-member-al-id.ts`), auf demselben Vertrauens-Niveau wie
   * {@link displayName}, {@link lastSeen} und {@link wake} — nicht signiert,
   * also grundsätzlich fälschbar. Bewusst so: sie ist eine ANZEIGE, kein Recht.
   * Nichts autorisiert über sie; jede Entscheidung im Haus (Rollen, Zugang,
   * Weck-Erlaubnis) hängt weiter an der Geräte-ID. Drei Riegel begrenzen die
   * Fälschung wie beim Weck-Wunsch: der Empfang nimmt nur die AL-ID des
   * authentifizierten Absenders an, {@link alIdAt} wird gegen die Zukunft
   * gekappt, und das eigene Gerät liest die eigene AL-ID nie aus dem Roster,
   * sondern aus `loadAlId()` und stellt einen abweichenden Roster-Eintrag beim
   * Öffnen des Hauses richtig.
   */
  alId?: string;
  /**
   * LWW-Anker von {@link alId} — bei zwei Ständen gewinnt der jüngere Stempel.
   * BEWUSST NICHT an `updatedAt` gehängt (dem Roster-LWW), aus demselben Grund
   * wie bei {@link wakeAt}: sonst setzte ein Rollenwechsel von einem Gerät, das
   * die AL-ID noch nicht kennt, die Kennung des Mitglieds wieder auf leer.
   * Nötig, weil eine AL-ID sich ändern kann (Wunsch-ID, Zwangstausch).
   */
  alIdAt?: string;
  /**
   * 3301 (U1c): LWW anchor of {@link displayName} when the member changed its
   * name after joining (`space-member-name.ts`) — its own stamp, like
   * {@link alIdAt}, so a sync from a device that does not know it (or a role
   * change) never sets the name back. Absent = the name from the join.
   */
  displayNameAt?: string;
  /**
   * 1172c: Belohnungs-Ledger pro Kind in diesem Raum — die Wahrheit hinter
   * Punkten/Sternen/Serie. Ein Eintrag pro gutgeschriebenem Aufgaben-Vorkommen,
   * geschrieben von `awardRoomTaskCompletion` (`room-tasks.ts`). Punkte, Serie
   * und letzter Erledigungstag werden daraus abgeleitet (`getRewardBalance`)
   * statt fortgeschrieben — Begründung am {@link RoomTaskAward}-Typ.
   * Nicht-Kind-Mitglieder lassen das Feld undefined.
   */
  rewardAwards?: RoomTaskAward[];
  /**
   * Bestands-Bilanz vor dem Ledger-Umbau. STRIKT LOKAL: die Felder reisen
   * nicht im Sync (kein Wire-Feld) und können daher auch nicht von einem
   * eingehenden Sync überschrieben werden. `awardRoomTaskCompletion` hebt sie
   * beim nächsten Award verlustfrei in den Ledger (`legacy:<deviceId>`) und
   * löscht sie; bis dahin zählt `getRewardBalance` sie lokal mit. Was hier
   * liegt, hat zwingend dieses Gerät vergeben — die Werte wurden nie
   * synchronisiert, deshalb ist die Geräte-ID in der Ledger-ID korrekt und
   * zwei Geräte addieren sich sauber statt sich zu überschreiben.
   */
  points?: number;
  /**
   * Bestands-Serie. Wird NICHT mehr gelesen: eine Serie ist eine Kette von
   * Tagen und aus einem blossen Zähler nicht rekonstruierbar — sie wächst ab
   * dem ersten Ledger-Award neu (`deriveStreak`). Bleibt nur im Typ, damit
   * Bestandsdaten weiter sauber parsen.
   */
  streak?: number;
  /** YYYY-MM-DD des letzten Erledigungstags — Bestandsfeld, siehe `points`. */
  lastTaskDoneDay?: string;
  // 3404 (Aras 3404f): there is no child flag on a member any more. No device
  // learns whether another member is a child — `/is-child/lookup` is no longer
  // asked, a stored flag is dropped on load (`loadSpaces`) and on receipt
  // (`sanitizeIncomingMember`).
  /**
   * Aufgabe 863: Vom Gründer signierter Rollen-Nachweis für DIESES Mitglied
   * (`admin`/`guest`/Custom — nie `founder`). Reist im Sync mit; der Empfänger
   * autorisiert die Rollen daraus (`applyRosterRoles`/`computeBestGrants` in
   * space-role-signature.ts). Fehlt er (Bestand vor 863 / reine Gast-Rolle),
   * werden die lokal bekannten Rollen grandfathered und eine ungeprüfte
   * Elevation verworfen. `granted_at` ist der Rollen-LWW-Anker (entkoppelt von
   * `updatedAt`). Die `founder`-Rolle steht NIE im Grant — sie ist am `founderId`
   * verankert.
   */
  roleGrant?: RoleGrant;
  /**
   * 1221: Die weiteren Geräte DESSELBEN Kontos, unter denen dieses Mitglied
   * erreichbar ist — der Grund, warum ein Haus auf allen eigenen Geräten liegt.
   *
   * Die Mitglieds-Identität bleibt `deviceId` (das Gerät, das beigetreten ist).
   * Alles, was an einer Mitgliedschaft hängt — Rollen-Nachweis, Entfernung,
   * Mitgliederzahl, MLS-Schwelle, Gründer-Verankerung — bleibt damit an EINER
   * Kennung; die Geschwister-Geräte fächern nur die Zustellung auf (Sync,
   * Sender-Keys, Kanal-ACL). Genau die Form, die `contact-device-rosters` eine
   * Ebene weiter oben schon benutzt.
   *
   * VERTRAUEN (S17): Der Beweis wird LOKAL geprüft, nie auf Zuruf geglaubt —
   * `verifyAccountKeyChain` gegen die Mitglieds-`deviceId` als Anker
   * (Geräte-ID → Geräte-Schlüssel → Konto-Schlüssel → Liste). Der Server sagt
   * dazu nichts und weiß nichts davon (S2/S11); die eigene Geräte-Menge kommt
   * aus dem eigenen Cluster (`readOwnClusterDevices`, abgespaltene Profile
   * fallen dort heraus). Prüfung + Übernahme: `space-member-devices.ts`.
   *
   * Bestand ohne das Feld ist ein Ein-Geräte-Mitglied — kein Formatwechsel,
   * kein Stichtag (S15). Alt-Geräte überlesen es.
   */
  memberDevices?: SpaceMemberDevices;
  /**
   * 1291: Das Pre-Key-Bündel dieses Mitglieds — der Erstkontakt-Schlüssel, ohne
   * den kein Haus-Zustand zu ihm reisen kann (`space-member-bundles.ts`, dort
   * auch die Regel, welches von zweien gilt).
   *
   * Es beweist sich selbst (die Geräte-ID ist der Fingerabdruck des beiliegenden
   * Schlüssels), reist im Roster mit und wird beim Empfang wie der Geräte-Beweis
   * behandelt: im Merge IMMER abgeschnitten, danach geprüft wieder eingesetzt.
   *
   * Der EIGENE Eintrag trägt es NICHT — dort setzt `buildSyncPayload` beim
   * Senden den frischen Stand aus dem Spiegel ein, sonst ginge nach jeder
   * Rotation (7 Tage) eine alte Abschrift hinaus.
   *
   * Bestand ohne das Feld ist ein Mitglied, zu dem dieses Gerät (noch) nicht
   * versiegeln kann — kein Formatwechsel, kein Stichtag (S15).
   */
  signalBundle?: SpaceMemberBundle;
  /**
   * 3510bh: the Signal bundles of the member's OTHER devices — the ones its
   * account-signed device proof (`memberDevices`) lists, keyed by device id.
   * Without them a fellow member had a bundle only for the entry's own device:
   * a sibling's first message (a founder duty done on the second device, the
   * house moving there when the first one is removed) was refused as „first
   * contact without a fitting bundle" and never opened. Self-certifying like
   * `signalBundle`; filled fresh at send time on the account's own devices
   * (`memberBundleField`), stripped in the merge and put back only for devices
   * the verified proof lists (`computeBestDeviceBundles`).
   */
  deviceBundles?: Record<string, SpaceMemberBundle>;
}

/**
 * 1221: Der konto-signierte Beweis „diese Geräte gehören zum selben Konto wie
 * das Mitglied". Reist im Roster mit (wie `roleGrant`), LWW über `issuedAt`.
 */
export interface SpaceMemberDevices {
  /**
   * Die weiteren Geräte OHNE die Mitglieds-ID selbst, aufsteigend sortiert.
   *
   * 1221k: Jeder Eintrag bringt seinen eigenen Beleg mit — vorher war das eine
   * blosse ID-Liste, also ein Wort des Ausstellers, und ein Mitglied konnte ein
   * wildfremdes Gerät hineinschreiben.
   */
  devices: SpaceMemberDevice[];
  /** ISO — LWW-Anker dieses Beweises (eigene Bahn, unabhängig von `updatedAt`). */
  issuedAt: string;
  /** Geräte-/Identitäts-Schlüssel des Mitglieds (hasht zur Mitglieds-`deviceId`). */
  identityPublicKeyJwk: JsonWebKey;
  /** Konto-Schlüssel des Mitglieds. */
  accountKeyJwk: JsonWebKey;
  /** Beglaubigung: der Geräte-Schlüssel unterschreibt den Konto-Schlüssel. */
  accountKeyCert: string;
  /** Signatur des Konto-Schlüssels über die kanonische Form (space+member+devices+issuedAt). */
  sig: string;
  /**
   * 1843: Die Nachfolge-Kette des Konto-Schlüssels (`account-key-lineage.ts`),
   * AUSSERHALB der kanonischen Form — jede Aussage belegt sich selbst. Mit ihr
   * erfährt jedes Haus-Mitglied, welche Konto-Schlüssel abgelöst sind.
   */
  accountKeyLineage?: AccountKeySuccession[];
}

/**
 * 1221k: Ein aufgeführtes Gerät — und sein eigener Beleg dafür, dass es zum
 * selben Konto gehört.
 *
 * `publicKeyJwk` hasht zu `deviceId` (self-zertifizierend), und `accountKeyCert`
 * ist die Unterschrift GENAU DIESES Geräte-Schlüssels unter den Konto-Schlüssel
 * des Mitglieds ({@link account-key-cert}). Beides zusammen kann nur das Gerät
 * selbst hergestellt haben; das ausstellende Mitglied kann es für ein fremdes
 * Gerät nicht erfinden, weil ihm dessen privater Geräte-Schlüssel fehlt.
 */
export interface SpaceMemberDevice {
  deviceId: string;
  publicKeyJwk: JsonWebKey;
  accountKeyCert: string;
}

/**
 * 1221: Das Minimum, das ein Mitglied mitbringen muss, damit die Helfer unten
 * greifen. Bewusst STRUKTURELL statt `Pick<SpaceMember, …>`: Module wie
 * `org-tree` und `sender-key-distribution` reichen eigene, schlankere
 * Mitglieds-Typen durch und sollen dafür nicht das ganze Haus-Modell importieren.
 */
export interface MemberDeviceRef {
  deviceId: string;
  memberDevices?: { devices?: readonly { deviceId?: string }[] };
}

/**
 * 1221: Alle Geräte-IDs, unter denen dieses Mitglied erreichbar ist — seine
 * Mitglieds-ID zuerst, danach die geprüften Geschwister. Die eine Stelle, an
 * der aus einem Mitglied eine Zustell-Menge wird (Sync, Sender-Keys, ACL).
 */
export function memberDeviceIds(member: MemberDeviceRef): string[] {
  const extra = member.memberDevices?.devices ?? [];
  if (!extra.length) return [member.deviceId];
  const ids = extra.map(d => d?.deviceId).filter((id): id is string => !!id && id !== member.deviceId);
  return [member.deviceId, ...ids];
}

/** 1221: Gehört diese Geräte-ID zu diesem Mitglied (Mitglieds-ID oder Geschwister)? */
export function memberHasDevice(
  member: MemberDeviceRef,
  deviceId: string | null | undefined,
): boolean {
  if (!deviceId) return false;
  if (member.deviceId === deviceId) return true;
  return member.memberDevices?.devices?.some(d => d?.deviceId === deviceId) === true;
}

/**
 * 1221: Das Mitglied zu einer Geräte-ID — der Ersatz für das frühere
 * `members.find(m => m.deviceId === x)`. Findet ein Mitglied auch dann, wenn
 * die ID eines seiner Geschwister-Geräte gemeint ist (mein Zweitgerät fragt
 * nach seiner eigenen Rolle; ein Absender schreibt vom PC statt vom Handy).
 */
export function findSpaceMember<M extends MemberDeviceRef>(
  members: readonly M[] | undefined,
  deviceId: string | null | undefined,
): M | undefined {
  if (!deviceId) return undefined;
  const list = members ?? [];
  // Direkter Treffer zuerst: die Mitglieds-ID sticht immer, auch wenn ein
  // (fehlerhafter) Beweis eines anderen Mitglieds dieselbe ID mitführte.
  return list.find(m => m.deviceId === deviceId) ?? list.find(m => memberHasDevice(m, deviceId));
}

/**
 * 3382cg: How many PEOPLE the given absence reports cover — not how many
 * reports. A person reported twice (or from two of their devices, under
 * different device ids) counts once. A report whose id matches no member
 * (left the house) still counts as its own person, as the list still shows it.
 */
export function countAbsentPeople(
  absences: readonly { memberId: string }[],
  members: readonly MemberDeviceRef[] | undefined,
): number {
  const people = new Set<string>();
  for (const a of absences) people.add(findSpaceMember(members, a.memberId)?.deviceId ?? a.memberId);
  return people.size;
}

/** 1221: Ist diese Geräte-ID Mitglied des Hauses (eigenes Gerät oder Geschwister)? */
export function isSpaceMemberDevice(
  members: readonly MemberDeviceRef[] | undefined,
  deviceId: string | null | undefined,
): boolean {
  return findSpaceMember(members, deviceId) !== undefined;
}

/**
 * 1291k: Steht hier erst der Stumpf eines Hauses — das, was die Beitritts-Antwort
 * anlegt, bevor der erste Hausstand vom Gründer kommt?
 *
 * DER BEFUND (Tester, 18.09.2026). Nimmt der Gründer an und schliesst danach die
 * App, kommt beim Beitretenden ein Haus an, das aus einem Namen und einem
 * einzigen Mitglied besteht — ihm selbst. Keine Kanäle, keine Mitglieder, und
 * NICHTS auf dem Schirm sagte, dass das die halbe Sache ist. Es heilt von selbst,
 * sobald der Gründer die App auch nur öffnet; bis dahin sah es aus wie ein
 * kaputtes Haus statt wie eines, das noch unterwegs ist (**P14**).
 *
 * DER MASSSTAB ist der Roster selbst, kein gespeicherter Merker: ein Haus, dessen
 * GRÜNDER dieses Gerät kennt, der aber in der Mitgliederliste fehlt, hat nie
 * einen Hausstand gesehen — in seinem eigenen Roster steht der Gründer immer.
 * Damit räumt sich der Zustand mit dem ersten Sync von selbst ab: kein Merker,
 * der gesetzt und vergessen werden kann, kein Stichtag für Bestands-Häuser (S15).
 *
 * Für das eigene Haus gilt es nie — wer selbst Gründer ist, wartet auf niemanden.
 */
export function spaceAwaitsFounder(
  space: { founderId?: string; members?: readonly MemberDeviceRef[] } | null | undefined,
  myDeviceId: string | null | undefined,
): boolean {
  const founderId = space?.founderId;
  if (!founderId) return false;
  // Ohne eigene Kennung lässt sich die Ausnahme „mein eigenes Haus" gar nicht
  // anwenden — dann wird nichts behauptet. Ein Zustand, den niemand auflösen
  // kann, ist schlechter als keiner (**P14**).
  if (!myDeviceId) return false;
  // Mein eigenes Haus. Hier steht bewusst NUR der direkte Vergleich: ein
  // `isSameSpacePerson`-Griff daneben wäre tote Zeile, und die Gegenprobe hat
  // das gezeigt (Mutante „Geschwister-Zeile raus" blieb grün). Er kann das
  // Urteil nie ändern — findet er den Gründer im Roster, ist die Zeile darunter
  // ohnehin `false`; findet er ihn nicht, findet ihn auch `isSameSpacePerson`
  // nicht. Was der direkte Vergleich abfängt, ist der eine Fall, den es wirklich
  // gibt: der Gründer mit einem Roster, in dem er selbst (noch) fehlt.
  //
  // BENANNTE RESTFLÄCHE: ein ZWEITGERÄT des Gründers, dessen Roster den Gründer
  // verloren hat, sieht den Hinweis. Das ist nicht falsch — diesem Gerät fehlt
  // der Hausstand wirklich —, nur zeigt der Text dann auf den Menschen selbst.
  // Um es zu unterscheiden, müsste hier die eigene Geräte-Menge des Kontos
  // gelesen werden; das ist mehr Maschinerie, als der Fall wert ist (**P14**:
  // benannt statt verschwiegen).
  if (founderId === myDeviceId) return false;
  return !isSpaceMemberDevice(space?.members, founderId);
}

/**
 * 1221: Sind zwei Geräte-IDs in diesem Haus DIESELBE Person? Für „meiner"- und
 * „ich bin das"-Prüfungen (eigener Beitrag, eigene Nachricht, ich als Gründer),
 * die sonst am Zweitgerät scheitern. Zwei unbekannte IDs sind nur dann dieselbe
 * Person, wenn sie gleich sind — geraten wird nichts.
 */
export function isSameSpacePerson(
  members: readonly MemberDeviceRef[] | undefined,
  a: string | null | undefined,
  b: string | null | undefined,
): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  const member = findSpaceMember(members, a);
  return !!member && memberHasDevice(member, b);
}

/**
 * 1221: Alle Geräte-IDs aller übergebenen Mitglieder — die Zustell-Menge eines
 * Hauses (Sender-Key-Verteilung, Kanal-ACL). Reihenfolge stabil, keine Dubletten.
 */
export function spaceMemberDeviceIds(
  members: readonly MemberDeviceRef[] | undefined,
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const m of members ?? []) {
    for (const id of memberDeviceIds(m)) {
      if (!id || seen.has(id)) continue;
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

/**
 * 1221: Ein Gerät, für das ein Entfernungs-Tombstone vorliegt, darf nicht als
 * Geschwister eines anderen Mitglieds wieder ins Haus reisen. Der Beweis bleibt
 * gültig, seine Wirkung wird nur lokal eingeengt — fail-closed, wie überall bei
 * Entfernungen. Die Mitglieds-ID selbst bleibt unangetastet; über die entscheidet
 * `applyMemberTombstones` (ein Tombstone auf ein Geschwister darf nie ein ganzes
 * Mitglied fällen).
 */
export function narrowMemberDevices<M extends Pick<SpaceMember, "deviceId" | "memberDevices">>(
  member: M,
  removedDeviceIds: ReadonlySet<string>,
): M {
  const proof = member.memberDevices;
  if (!proof?.devices?.length || removedDeviceIds.size === 0) return member;
  const kept = proof.devices.filter(d => !removedDeviceIds.has(d.deviceId));
  if (kept.length === proof.devices.length) return member;
  return { ...member, memberDevices: { ...proof, devices: kept } };
}

/**
 * Entfernungs-Tombstone: dieses Gerät weiß, dass das Mitglied `deviceId` zum
 * Zeitpunkt `removedAt` aus dem Haus entfernt wurde. Nötig, weil der Sync-
 * Payload Abwesenheit nicht deuten kann — „Sender kennt den Beitritt nicht"
 * und „Sender hat das Mitglied entfernt" sehen ohne Tombstone identisch aus.
 * Lebt am Space (`removedMembers`), reist im Sync-Payload mit und wird per
 * Union gemergt; ein Re-Join (Mitglieds-`updatedAt` jünger als `removedAt`)
 * überstimmt den Tombstone und räumt ihn ab (`mergeSpaceRoster`).
 */
export interface RemovedSpaceMember {
  deviceId: string;
  removedAt: string;
}

export interface SpaceComment {
  id: string;
  authorId: string;
  authorName: ShareableName;
  text: string;
  createdAt: string;
}

export interface SpacePost {
  id: string;
  authorId: string;
  authorName: ShareableName;
  authorRole: SpaceRole;
  title: string;
  text: string;
  badge: "announcement" | "news" | "event";
  pinned: boolean;
  upvotes: string[]; // deviceIds
  comments: SpaceComment[];
  createdAt: string;
  // 1171a: Vorraum-Flag — Gäste sehen den Post nur, wenn `public === true`.
  public?: boolean;
  // 3399: events only — on the open web (house page, ICS feed, calendar
  // subscription). Only together with `public` (EventVisibilityChoice); the
  // calendar broadcast reads this, not the guest flag.
  webPublic?: boolean;
  // Event-specific fields
  eventDate?: string;   // ISO date YYYY-MM-DD
  eventTime?: string;   // HH:mm
  eventLocation?: string;
  rsvp?: Record<string, "yes" | "no" | "maybe">; // deviceId → response
}

export interface SpaceChannel {
  id: string;
  spaceId: string;
  name: string;
  isGlobal: boolean; // Globaler Chat — nur Admin/Moderator/Founder kann schreiben
  readRoles: (SpaceRole | string)[];  // Wer darf lesen (built-in + custom role names)
  writeRoles: (SpaceRole | string)[]; // Wer darf schreiben
  excludedMemberIds?: string[]; // Moderatoren die sich selbst ausgeschlossen haben (deviceIds)
  // 1171a: Gast-Sicht. Channels mit `public === true` zählen zum „Vorraum"
  // und sind für die Gast-Rolle sichtbar, auch ohne Eintrag in `readRoles`.
  public?: boolean;
  createdAt: string;
  lastMessage?: string;
  lastMessageTime?: string;
  unreadCount: number;
}

export interface CustomRole {
  id: string;
  name: string;
  color: string;
  permissions: {
    inviteMembers: boolean;
    removeMembers: boolean;
    manageChats: boolean;
    postNews: boolean;
    createEvents: boolean;
    // 213g: Recht, auf News-Beiträge zu reagieren (Liken/Kommentieren/Zusagen).
    // Wirkt nur, wenn der Gründer `Space.restrictReactions` einschaltet — sonst
    // darf jeder reagieren, der den Beitrag sieht (Default, heutiges Verhalten).
    // Founder/Admin reagieren immer (Bypass in `memberGrantsPerm`).
    reactNews: boolean;
    viewSettings: boolean;
    visibleSettingsSections: string[]; // e.g. ["appearance","tags","emoji","visibility","invite","chats","roles"]
    manageSchedule: boolean;
    reportAbsence: boolean;
    viewAbsenceDetails: boolean;
    manageBookingSlots: boolean;
    // 202k: Recht, im Raum-Call zu moderieren (Teilnehmer stummschalten/kicken).
    // Aras: Moderation ist rollengebunden, nicht „erster Joiner gewinnt".
    moderateCalls: boolean;
    // 225e: Recht, die Rollen-Verwaltung zu BEARBEITEN (Rollen anlegen/umbenennen/
    // löschen/Rechte ändern, Rollen-Mitglieder verwalten, restrictReactions schalten).
    // Aras-Entscheidung: Schreibzugriff hängt an diesem eigenen Recht, NICHT mehr
    // an der bloßen Sichtbarkeit der „Rollen & Rechte"-Sektion (viewSettings +
    // visibleSettingsSections "roles" zeigen sie nur lesend). Founder/Admin haben
    // es immer (Bypass in `memberGrantsPerm`). Selbst-Hochstufung ist dann bewusst
    // erlaubt — wer das Recht vergibt, ist „selber schuld".
    manageRoles: boolean;
    // 2912am: right to set and lift a soft block and the house ban (Meldungen
    // tab). Off by default; NO founder/admin bypass — for the admin role the
    // founder switches it on separately (`roleMatrixAdminAllows`). Holders reach
    // the server through the founder-published list `MODERATE_ACL_CHANNEL`.
    moderateBlocks: boolean;
    // 2702 (Aras 2702an): right to moderate the house's Wünsche — answer,
    // hide, report decisions, points, locks. Its own right, off by default, no
    // admin bypass: „wer die Rolle hat, der darf das, mehr nicht, weniger auch nicht".
    moderateWishes: boolean;
  };
}

export interface Room {
  id: string;
  spaceId: string;
  name: string;
  creatorId?: string; // deviceId des Raum-Erstellers (Moderator)
  moderatorId?: string; // expliziter Moderator (falls nicht der Ersteller)
  // Aufgabe 1195d: Privacy-Maske, KEINE eigene Mitglieder-Liste. Members,
  // Rollen, FSK und Pay-Status erbt der Raum vom Haus (Space). `memberIds`
  // ist die Teilmenge der Haus-Mitglieder, die in diesen Raum hineinsehen
  // dürfen. Bei verschachtelten Räumen multipliziert sich die Maske
  // (Schnittmenge mit allen Eltern-Räumen) — siehe lib/room-membership.ts.
  memberIds: string[];
  channels: SpaceChannel[];
  createdAt: string;
  // Aufgabe 1195b: optionale Eltern-Raum-ID für rekursive Verschachtelung.
  // null/undef = direkt unterm Haus (Space). Sonst Geschwister-Raum im selben
  // Space. Tree-Walker und Cascade-Delete leben in src/app/lib/room-tree.ts.
  parentRoomId?: string;
  // Aufgabe 1196b: Sichtbarkeit des Knotens im Organigramm-Tab (6.70).
  // 1210: 'house_members' (Default) — alle Haus-Mitglieder; 'room_members' —
  // nur Mitglieder in der Privacy-Maske des Raums (bzw. eines Sub-Raums);
  // 'none' — nur Founder/Admin. Subtree-Kaskade: unsichtbarer Knoten → alle
  // Kinder unsichtbar. Filter-Helper: lib/org-tree.ts (buildOrgTree).
  orgVisibility?: OrgVisibility;
  // Aufgabe 187j: Raum-Sichtbarkeit über Rolle. Trägt ein Mitglied eine hier
  // gelistete Rolle, sieht es den Raum — ZUSÄTZLICH zur Personen-Maske
  // `memberIds`. KEIN Founder/Admin-Bypass (Entscheidung Aras, Schritt E): wer
  // weder in der Maske steht noch eine gelistete Rolle trägt, sieht den Raum
  // nicht, auch der Gründer nicht. Bei verschachtelten Räumen gilt die Regel
  // pro Ebene (Schnittmenge entlang aller Eltern). Fehlend/leer = nur Personen-
  // Maske (kein Verhaltenswechsel für Bestandsräume). Logik: lib/room-membership.ts.
  visibleRoles?: (SpaceRole | string)[];
  // Aufgabe 524bx: optionale Zuordnung einer Raum-Wolke — die Id eines
  // Haus-Wolke-Ordners (space_cloud_folders / SpaceCloudFolder), der diesem Raum
  // als „dein Platz" dient (Aras 524bs). Dateien in Unter-Ordnern erben den Raum
  // über die Ordner-Eltern-Kette. Die raum-gebundenen Rechte (sehen/hochladen/
  // löschen pro Mitglied) leben in lib/space-room-rights-sync.ts; Setzen/Auflösen
  // + Brücken-Durchsetzung in lib/space-room-cloud.ts. Fehlend = keine Raum-Wolke.
  cloudFolderId?: string;
  // 2949r: wann die Zuordnung zuletzt gesetzt ODER gelöst wurde (ISO). Der
  // Merge nimmt den jüngeren Stand — auch ein Lösen; ohne Stempel (Bestand)
  // gilt die alte Regel „ein eingehender Wert gewinnt".
  cloudFolderSetAt?: string;
}

// Aufgabe 415: Welche Identitäts-Angabe der Gründer beim Beitritt von
// Anfragenden sehen will. Drei Stufen:
//   'none'        — keine Angabe, nur die Geräte-Kennung.
//   'displayName' — der Anzeigename (Spitzname), den die Person in der App trägt.
//   'fullName'    — die Person tippt ihren echten vollen Namen extra für dieses
//                   Haus ein (selbst angegeben). Vorbereitet für eine spätere
//                   EUDI-geprüfte Variante: der `name_verification`-Flag am
//                   Beitritts-Namen ('self'|'eudi', siehe JoinRequest) dockt
//                   daran an, ohne dass diese Stufe sich ändern muss.
// Default (undefined) = 'displayName' — das heutige Verhalten, keine Regression.
export type JoinIdentityRequirement = 'none' | 'displayName' | 'fullName';

export interface Space {
  id: string;
  name: string;
  description: string;
  template: SpaceTemplate;
  color: string;
  founderId: string;
  members: SpaceMember[];
  /**
   * Entfernungs-Tombstones (siehe {@link RemovedSpaceMember}) — halten eine
   * Entfernung gegen Sync-Stände wirksam, die das Mitglied noch führen, und
   * unterscheiden sie vom bloßen Nicht-Kennen eines Beitritts. Gedeckelt auf
   * `MAX_REMOVED_MEMBERS` (älteste fliegen zuerst).
   */
  removedMembers?: RemovedSpaceMember[];
  posts: SpacePost[];
  channels: SpaceChannel[];
  rooms: Room[];
  customRoles: CustomRole[];
  tags?: string[];
  createdAt: string;
  visibility: "public" | "private";
  fsk: FskLevel;
  /**
   * 1140 — Die Stufen-MENGE des Hauses; `fsk` ist ihre Untergrenze.
   *
   * **Nur gesetzt, wenn der Server sie geliefert hat** (Gründer-Anker
   * `POST /spaces/:id/subscription`, oder Sync vom Gründer). Fehlt das Feld,
   * gilt die geschlossene Menge zu `fsk` — genau das heutige Verhalten. Lesen
   * immer über {@link spaceFskLevels}, nie direkt: ein Haus, das seine Menge
   * noch nie vom Server gehört hat, hat hier `undefined`, und das ist ein
   * anderer Zustand als „Menge = nur 18".
   */
  fskLevels?: FskLevel[];
  /**
   * 1151 — Der vom Gründer unterschriebene Nachweis „dieses Haus trägt die
   * Stufen-Menge {…}" (space-fsk-grant.ts). ER entscheidet, ob ein eingehender
   * Voll-Sync die Stufe ändern darf: ohne gültigen, echt neueren Nachweis bleibt
   * der lokale Stand stehen. Vorher übernahm der Empfänger `msg.fsk` roh — jedes
   * Mitglied konnte allen anderen eine beliebige Stufe unterschieben, und ein
   * Nicht-Zahl-Wert lief bis in die Anzeige.
   *
   * Nur der Gründer stellt ihn aus (er allein bekommt die Stufe vom Server); auf
   * seinem Gerät hält ihn `maintainSpaceFskGrant` still auf Stand.
   */
  fskGrant?: SpaceFskGrant;
  /**
   * 1156 — Welche Stufen der Gründer für dieses Haus BEANTRAGEN darf (Card 6.49,
   * „Was ein Gründer beantragen darf: die Obergrenze ist sein Haus").
   *
   * Kommt allein aus der Antwort des Gründer-Ankers (`POST
   * /spaces/:id/subscription`) — server-gerechnet aus der Gründungs-Stufe des
   * HAUSES, vereinigt mit dem, was das Haus schon trägt. Fehlt das Feld, kennt
   * dieses Gerät die Obergrenze noch nicht; dann bietet der Antrag nur an, was
   * das Haus schon hat (S10 — ein Rückfall auf „alle fünf" böte in diesem
   * Fenster einem Kind FSK 18 an).
   *
   * **Reist NICHT im Sync** (`buildSyncPayload` führt eine feste Feldliste). Sie
   * ist die Auskunft des Servers an den Gründer über sein eigenes Haus; bei den
   * Mitgliedern wäre sie eine Alters-Aussage über einen Dritten (R4).
   */
  fskRequestable?: FskLevel[];
  // Aufgabe 1168 Sub c: Raum-Abo (Pay-as-you-go pro Raum, 1 € / 30 Tage).
  // Trial-Counter bei Erstellung 7 Tage, Karenz 7 Tage, Sperre 30 Tage, dann
  // Hard-Delete. Server ist die Wahrheit — diese Felder spiegeln den Sync.
  paidUntil?: string | null;
  autoRenew?: boolean;
  payStatus?: SpacePayStatus;
  // Aufgabe 1170a: 11 togglebare Features pro Raum. Bei Neuerstellung kommt das
  // Set aus der Vorlage (TEMPLATES.defaultFeatures), bei bestehenden Räumen
  // wird per Migration alles aktiviert (Backward-Compat, keine Regression).
  features?: SpaceFeatures;
  // 213g: Master-Schalter „Reagieren auf Rollen beschränken". Fehlend/false
  // (Default, heutiges Verhalten) = jeder, der einen News-Beitrag sieht, darf
  // reagieren (Liken/Kommentieren/Zusagen) — auch Gäste im Vorraum. true = nur
  // Founder/Admin und Mitglieder mit einer Rolle, die das `reactNews`-Recht
  // trägt. Sync wie andere Space-Felder (LWW über versionMeta).
  restrictReactions?: boolean;
  // Aufgabe 1171b: Melde-Inbox des Raums. Sync wie andere Space-Felder.
  // „Gesehen"-Status pro Empfänger ist lokal (siehe REPORT_SEEN_KEY).
  reports?: SpaceReport[];
  // ISO-Stempel des letzten Gründer-Heartbeats. Der Gründer frischt ihn alle 6h
  // auf; der Sync, der ihn trägt, verteilt beiläufig den ganzen Roster samt der
  // `lastSeen`-Stempel aller Mitglieder (siehe `space-member-seen.ts`). Der
  // Stempel selbst löst seit 1617 NICHTS mehr aus — die Inaktivitäts-Nachfolge,
  // die ihn als Zähler benutzte, ist ersatzlos ausgebaut. Er bleibt, weil er den
  // 6h-Takt drosselt (nur auffrischen, wenn älter) und weil er beim Empfang
  // MONOTON gehalten wird (`monotonicFounderLastSeen`).
  founderLastSeen?: string;
  // Was passiert, wenn der Gründer weg ist — vom Gründer gesetzt, Sync wie
  // andere Space-Felder (LWW über versionMeta). `transfer` (Standard, auch für
  // Bestands-Häuser): das Haus bleibt nach dem Wegfall des Gründer-Kontos die
  // Frist über stehen und kann in dieser Zeit über einen bei uns freigegebenen
  // Antrag einen neuen Gründer bekommen. `dissolve`: das Haus geht sofort mit
  // dem Konto weg. Entschieden wird auf dem SERVER im Moment der Konto-Löschung
  // — dorthin gespiegelt über `maybeMirrorFounderGoneAction`.
  founderGoneAction?: FounderGoneAction;
  // Aufgabe 863: Vom ABGEBENDEN Gründer signierte manuelle Übergabe. Reist im
  // Sync mit; der Empfänger akzeptiert den `founderId`-Wechsel nur mit gültiger
  // Übergabe ODER re-derivierter Nachfolge (`resolveIncomingFounderId` in
  // space-role-signature.ts). Fehlt sie, bleibt der lokale Gründer stehen.
  founderTransfer?: FounderTransfer;
  // 2957: Every hand-over this device verified (or made) for this house, oldest
  // first, capped (`appendFounderTransferChain`). Travels in the sync next to
  // the single `founderTransfer` (kept for old clients), so a device that
  // missed one hand-over can still follow the later ones: the receiver walks
  // the chain from ITS founder, link by link (`resolveIncomingFounderId`).
  founderTransferChain?: FounderTransfer[];
  // 2957: Founder-signed folder restrictions of the house cloud, newest per
  // folder (`space-cloud-folder-share-policy.ts`). They gate the forwarding of
  // folder keys on every device — also on one that never held the local
  // restriction marker, or lost it. Merged only signed + newer.
  folderSharePolicies?: SignedFolderSharePolicy[];
  // 3510am: the founder's house grants for its nodes, newest per node
  // (`node-grant.ts`). What a node signs counts for a member only through
  // one. Merged only signed + newer, like the folder policies.
  nodeGrants?: NodeGrant[];
  // 2957bk: STRICTLY LOCAL (never in `buildSyncPayload`). The newest house
  // version this device saw from a sender that may change the channel / room
  // list. Deletions are read only from a sync strictly newer than THIS, not
  // than the general house version: a plain member's sync moves that version
  // too (by one step), and a device that came back online and heard a member
  // first then took the founder's sync with the deletion for "not newer".
  listAuthorityVersion?: ListAuthorityVersion;
  // 2957cx: STRICTLY LOCAL. Channel / room ids this device removed, so that no
  // sync brings them back (`space-list-deleted.ts`).
  listDeletedIds?: string[];
  // 863f: Vom Gründer signierte Rollen-Vollmachten („darf Rollen vergeben").
  // Reisen im Sync mit und werden beim Empfang verifiziert gemergt
  // (`mergeRoleDelegations`, neueste je Bevollmächtigtem). Sie entscheiden, ob ein
  // von einem Bevollmächtigten signierter Rollen-Nachweis zählt — und tragen den
  // WIDERRUF (Vollmacht mit leeren Capabilities), damit er auch dann greift, wenn
  // ein Sender ihn in seinem Payload verschweigt.
  roleDelegations?: RoleDelegation[];
  // 925: Vom Gründer (oder einem Bevollmächtigten) signierter Nachweis über die
  // GANZE Rechte-Matrix (`customRoles` samt Häkchen). Reist im Sync mit; eine
  // eingehende Matrix OHNE gültigen Nachweis wandert nicht mehr ein, die lokale
  // bleibt stehen (`resolveIncomingRoleMatrix` in space-role-matrix-signature.ts).
  roleMatrix?: RoleMatrixGrant;
  // Aufgabe 1215 (Foundation): Verschluesselungs-Protokoll des Raums.
  //   'sender-keys' — libsignal + Sender Keys (heute live, Default fuer
  //     Bestand und Neuanlage unter der MLS-Schwelle).
  //   'mls'         — MLS (RFC 9420) per ts-mls, ab konfigurierter Schwelle
  //     (Default 1000 Mitglieder, siehe lib/mls/threshold.ts). Lock-Feld:
  //     wer einmal MLS hat, bleibt MLS.
  //   undefined     — Bestandsraum / Neuanlage unter Schwelle, Decision per
  //     `getDesiredEncryptionMode` aus Mitgliederzahl. Foundation 1215 schreibt
  //     dieses Feld nicht — Voll-Impl setzt es nach erfolgreichem MLS-Bootstrap.
  encryptionProtocol?: "sender-keys" | "mls";
  // Aufgabe 359: Öffentliche, vom Server vergebene, unveränderliche AL-H-ID des
  // Hauses (eigener Häuser-Zähler, getrennt von Personen).
  //
  // 1101c (Aras: „jedes Haus soll immer eine eigene ID bekommen, immer"): Sie
  // hängt NICHT mehr am Verzeichnis-Eintrag. Vergeben wird sie über den Weg, den
  // jedes eigene Haus ohnehin geht — den Gründer-Anker `POST
  // /spaces/:id/subscription` (`initSpaceSubscription`, beim Mount für jedes
  // eigene Haus, ohne Sichtbarkeits-Filter). `POST /spaces` (Verzeichnis) vergibt
  // weiterhin ebenfalls; beide laufen durch dasselbe first-wins
  // `assignAlIdIfAbsent`, eine zweite Vergabe gibt es nie.
  //
  // Undefined heißt daher nur noch: dieses Gerät hat sie noch nicht abgeholt
  // (Bestands-Haus vor dem ersten Mount, oder Mitglied statt Gründer — der
  // Anker-Aufruf läuft nur beim Gründer). Sie geht auch nicht wieder weg: fällt
  // das Haus aus dem Verzeichnis, bleibt die Registry-Zeile stehen; erst der
  // vollständige Haus-Abbau (`purgeSpaceBoundRows`) nimmt sie mit.
  alId?: string | null;
  // 1107: Der vom Gründer unterschriebene Nachweis „dieses Haus trägt die
  // Kennung AL-H-…" (space-al-id-grant.ts). ER ist es, der im Haus-Sync mitreist
  // — `alId` selbst reist NIE mit: ein space-weites Feld im unsignierten Sync
  // ließe ein Mitglied allen anderen eine fremde Kennung unterschieben. Auf
  // fremden Geräten ist der Nachweis darum die EINZIGE Quelle der Anzeige
  // (`spaceAlIdForDisplay`, fail-closed); auf dem Gründer-Gerät bleibt es
  // `alId` aus der Anker-Antwort, die er selbst geholt hat.
  alIdGrant?: SpaceAlIdGrant;
  // Aufgabe 415: Vom Gründer gewählte Beitritts-Anforderung (was er von
  // Anfragenden sehen will). Fehlend = 'displayName' (heutiges Verhalten).
  // Reist im Space-Sync zwischen den Geräten mit; öffentliche Häuser melden den
  // Wert zusätzlich ans Listing (registerPublicSpace), Kurzcode-Einladungen an
  // die Invite-Registry, damit der Anfragende die Anforderung VOR dem Beitritt
  // sieht.
  joinIdentityRequirement?: JoinIdentityRequirement;
  // Aufgabe 536 (Schritt d, Modell 2): Per-Haus-Anhang-Speicher für die
  // Raum-Aufgaben-Anhänge (Nachweise). Raum-Aufgaben hängen am HAUS, nicht an
  // einem Raum (kein `roomId`) — sie können daher keinen raum-gebundenen
  // Wolke-Ordner als Ziel nutzen (Befund 536i). Ein Verwalter richtet stattdessen
  // EINEN Haus-Anhang-Speicher ein: ein Haus-Wolke-Ordner OHNE Raum-Bindung
  // (`evaluateRoomCloudAccess` = 'no-room' → alle Haus-Mitglieder dürfen laden).
  // Hier steht NUR die nicht-geheime Kette (Ordner-Id + {position, provider}) —
  // die Speicher-Geheimnisse bleiben client-seitig auf den Brücken-Geräten
  // (space-cloud-folder-secret-sync), NIE auf dem Server (eiserne Regel). Diese
  // nicht-geheime Kette reist mit dem Space-Sync zu ALLEN Mitgliedern, damit auch
  // ein Mitglied ohne Geheimnis die Kandidaten lokal bauen und die Bytes über eine
  // online Brücke relayen kann (Weg B). Fehlend = kein Haus-Speicher →
  // Plattform-Fallback (Modell b, abwerfbar). Setzen/Lesen + Transport:
  // lib/space-attachment-transfer.ts; Einrichtungs-UI: Folge-Schritt 536k.
  attachmentCloudFolder?: {
    folderId: string;
    providers: Array<{ position: number; provider: string }>;
  };
}

export type SpaceAppearance = {
  // `image` hält die dataURL nur noch LOKAL (Appearance-Store) — im Sync reist
  // stattdessen eine Ref auf den verschlüsselten Objekt-Speicher mit
  // (space-image-refs.ts / space-image-transfer.ts); Emoji-Icons bleiben inline.
  icon?: { type: "emoji" | "image"; value: string };
  // Banner ist immer eine Farbe (Tailwind-Verlaufsklasse). Ein Bild-Banner war
  // im Typ vorgesehen, aber von keiner Oberfläche erzeugbar und nirgends
  // gerendert — toter Pfad, entfernt.
  banner?: { type: "color"; value: string };
  // Schriftfarbe auf der Haus-Farbe (0.1.42, space-text-color.ts). Fehlt das
  // Feld, hat das Haus nichts gewählt und jede der fünf Flächen bleibt bei dem,
  // was sie ohnehin trägt — ein Haus, das die Einstellung nie angefasst hat,
  // sieht damit unverändert aus.
  textColor?: SpaceTextColor;
  // Haus-Look (0.1.54 / 6.86, space-look.ts): Hintergrund + Akzentfarbe für die
  // App der Mitglieder, solange sie im Haus sind. Fehlt das Feld, hat das Haus
  // keinen Look und es wird NICHTS angewendet — Bestand sieht aus wie heute.
  look?: SpaceLook;
};

export interface SpaceInvitePayload {
  type: "space-invite";
  spaceId: string;
  spaceName: string;
  spaceDesc?: string;
  template: SpaceTemplate;
  role: SpaceRole;
  founderId?: string;
  founderName?: ShareableName;
  exp: number;
  n: string;
}

// ── Storage ──

export const SPACES_KEY = localKey("aregoland_spaces", {
  travels: "space",
  how: "Häuser samt Roster reisen im Haus-Abgleich an jedes Gerät jedes Mitglieds, die eigenen eingeschlossen.",
});

// Aufgabe 1170a: Feature-Defaults.
// "All on" — Backward-Compat für bestehende Räume. Wer schon Räume nutzt,
// sieht keine Features verschwinden.
export const ALL_FEATURES_ON: SpaceFeatures = {
  channels: true,
  rooms: true,
  tasks: true,
  events: true,
  news: true,
  timetable: true,
  absence: true,
  customRoles: true,
  fsk: true,
  publicVisibility: true,
  // 2702: the wish forum is opt-in. „All on" is the fill-up for houses from
  // before a key existed; a house that never chose Wünsche must not get it
  // because its record is older than the switch.
  wishes: false,
};

// "All off" — Simple-View für die Vorlage „Benutzerdefiniert" (Gründer baut
// alles selbst auf, indem er Features einzeln anhakt).
export const ALL_FEATURES_OFF: SpaceFeatures = {
  channels: false,
  rooms: false,
  tasks: false,
  events: false,
  news: false,
  timetable: false,
  absence: false,
  customRoles: false,
  fsk: false,
  publicVisibility: false,
  wishes: false,
};

/**
 * 3382cg: feature keys that are no switch any more — channels and custom roles
 * are always available, nothing reads these flags. They stay in the stored
 * record and in `space_sync` unchanged (passed through by normalizeFeatures)
 * so an older peer compares the features field equal (3004 gated-field hold)
 * and its old switch shows a value. Never gate anything on them; drop the keys
 * once no client older than 3382cg is in use.
 */
export type LegacyFeatureKey = "channels" | "customRoles";
export const LEGACY_FEATURE_KEYS: readonly LegacyFeatureKey[] = ["channels", "customRoles"];

/** Normalisiert ein SpaceFeatures-Objekt: füllt fehlende Keys mit dem Fallback auf. */
export function normalizeFeatures(value: unknown, fallback: SpaceFeatures): SpaceFeatures {
  const v = (value ?? {}) as Partial<SpaceFeatures>;
  return {
    channels: v.channels ?? fallback.channels,
    // TODO: Kompat-Pfad entfernen wenn a4 durch — alte Datensätze haben `subrooms` statt `rooms`.
    rooms: v.rooms ?? (v as { subrooms?: boolean }).subrooms ?? fallback.rooms,
    tasks: v.tasks ?? fallback.tasks,
    events: v.events ?? fallback.events,
    news: v.news ?? fallback.news,
    timetable: v.timetable ?? fallback.timetable,
    absence: v.absence ?? fallback.absence,
    customRoles: v.customRoles ?? fallback.customRoles,
    fsk: v.fsk ?? fallback.fsk,
    publicVisibility: v.publicVisibility ?? fallback.publicVisibility,
    wishes: v.wishes ?? fallback.wishes,
  };
}

// Aufgabe 1170a: Idempotente Einmal-Migration. Räume, die vor 1170a angelegt
// wurden, haben kein `features`-Feld — die füllen wir hier mit ALL_FEATURES_ON
// auf, damit Bestandsnutzer keine Regression sehen. Marker verhindert
// Wiederausführung.
export const SPACE_FEATURES_INIT_MARKER = localKey("aregoland_space_features_init_v1_done", {
  stays: "marker",
  why: "Einmal-Merker: das features-Feld wurde auf diesem Gerät aufgefüllt.",
});

export function migrateSpaceFeaturesV1(): void {
  try {
    if (localStorage.getItem(SPACE_FEATURES_INIT_MARKER) === "1") return;
    const raw = localStorage.getItem(SPACES_KEY);
    if (raw) {
      const spaces: Array<Record<string, unknown>> = JSON.parse(raw);
      let changed = false;
      for (const s of spaces) {
        if (!s.features) {
          s.features = { ...ALL_FEATURES_ON };
          changed = true;
        }
      }
      if (changed) writeLocal(SPACES_KEY, JSON.stringify(spaces));
    }
    writeLocal(SPACE_FEATURES_INIT_MARKER, "1");
  } catch { /* ignore */ }
}

// Migration läuft beim Modul-Load (einmalig pro Tab/Session, dann gesperrt
// durch den Marker). Muss vor dem ersten loadSpaces() laufen.
migrateSpaceFeaturesV1();

// ── 1617: Die Erbfolge ist ausgebaut — ihre Reste gehen mit ──────────────────
//
// Auf jedem Gerät, das die App vor diesem Umbau benutzt hat, liegen im Haus-
// Stand noch `heirOrder`, `heirEligibility`, `inactivitySuccessionDays` und ein
// laufender `founderDeletion`-Übergabestand. Kein Code liest sie mehr — aber
// liegenlassen ist keine Antwort (**S15**: ein Umbau bringt den Weg für die
// alten Daten mit). `heirOrder` trägt Geräte-Kennungen von Mitgliedern; ein
// Feld, das niemand mehr pflegt und niemand mehr anzeigt, ist genau die Sorte
// Leiche, die zwei Jahre später jemand findet und für gültig hält.
//
// DREI STELLEN, EINE FUNKTION — und das ist Absicht, nicht Gürtel-und-Hosen-
// träger. Die drei beantworten drei verschiedene Fragen:
//   1. hier, beim Modul-Load: räumt den BESTAND weg und schreibt ihn zurück;
//   2. `loadSpaces`: hält den Lese-Pfad sauber, auch bevor (1) gelaufen ist
//      oder wenn ein Aufrufer den Rohspeicher an (1) vorbei gefüllt hat;
//   3. der Empfangs-Pfad im `use-inbox-listener`: ein ALT-CLIENT schickt
//      `heirOrder` weiter mit. Ohne (3) käme die Liste über den Sync zurück,
//      und (1) hätte sie genau einmal weggeräumt.
// Ohne (3) wäre der Ausbau nicht dicht, ohne (1) bliebe der Bestand liegen.
//
// KEIN MARKER, anders als bei `migrateSpaceFeaturesV1`: die Auffüll-Migration
// dort darf nur einmal laufen (sie SETZT Werte, ein zweiter Lauf könnte etwas
// überschreiben). Diese hier ENTFERNT nur und schreibt nur, wenn wirklich etwas
// weg war — sie ist damit idempotent, und ein Marker würde sie ausgerechnet in
// dem Fall stillsetzen, für den sie da ist (Feld kommt später doch noch einmal
// herein). Kostet einen JSON-Durchlauf pro Tab.
export const ERBFOLGE_ALTFELDER = [
  "heirOrder", "heirEligibility", "inactivitySuccessionDays", "founderDeletion",
] as const;

/** Entfernt die Erbfolge-Reste an einem Haus. `true` = es war etwas da. */
export function stripErbfolgeAltfelder(space: unknown): boolean {
  if (!space || typeof space !== "object") return false;
  const rec = space as Record<string, unknown>;
  let entfernt = false;
  for (const feld of ERBFOLGE_ALTFELDER) {
    if (feld in rec) { delete rec[feld]; entfernt = true; }
  }
  return entfernt;
}

// Die Merker der ausgebauten Server-Aufrufe. `aregoland_space_anchor_claims`
// gehörte zu `maybeClaimFounderAnchor` (der `claim`-Modus des Anker-Endpunkts
// ist mit 1617 weg); der Schlüssel wüchse sonst als toter Eintrag mit jedem
// Haus weiter.
export const ERBFOLGE_ALTSCHLUESSEL = ["aregoland_space_anchor_claims"] as const;

export function migrateErbfolgeRausV1(): void {
  try {
    for (const key of ERBFOLGE_ALTSCHLUESSEL) {
      if (localStorage.getItem(key) !== null) localStorage.removeItem(key);
    }
    const raw = localStorage.getItem(SPACES_KEY);
    if (!raw) return;
    const spaces: unknown[] = JSON.parse(raw);
    if (!Array.isArray(spaces)) return;
    let changed = false;
    for (const s of spaces) if (stripErbfolgeAltfelder(s)) changed = true;
    if (changed) writeLocal(SPACES_KEY, JSON.stringify(spaces));
  } catch { /* ignore */ }
}

migrateErbfolgeRausV1();

// ── 187i: Mehrere Rollen pro Mitglied (Foundation) ──
// Ein Mitglied trägt eine Rollen-LISTE (`roles`). `role` bleibt die abgeleitete
// Primär-Rolle für Abwärtskompatibilität. Diese Helfer sind die einzige Stelle,
// an der `role` ↔ `roles` zusammengehalten wird — überall sonst wird über
// `memberRoleList`/`memberHasRole` gelesen.

/**
 * Präzedenz für die Primär-Rolle: founder > admin > erste Custom-Rolle > guest.
 * `role` (Anzeige/Alt-Client-Kompat) wird daraus abgeleitet.
 */
export function primaryRole(roles: readonly (SpaceRole | string)[]): SpaceRole | string {
  if (roles.includes("founder")) return "founder";
  if (roles.includes("admin")) return "admin";
  const custom = roles.find(r => r !== "guest");
  if (custom !== undefined) return custom;
  return roles[0] ?? "guest";
}

/**
 * Vollständige Rollen-Liste eines Mitglieds. Fällt auf `[role]` zurück, solange
 * ein Datensatz noch kein `roles` trägt (vor Migration / Sync von Alt-Clients).
 * Nie ein leeres Array für ein Mitglied mit gesetzter `role`.
 */
export function memberRoleList(member: Pick<SpaceMember, "role" | "roles">): (SpaceRole | string)[] {
  if (member.roles && member.roles.length > 0) return member.roles;
  return member.role ? [member.role] : [];
}

/**
 * 2702cc: whether the settings view would show this member any section.
 * Mirrors canSeeSection in the settings view (SpacesScreen.tsx): invite/chats/
 * roles open their section by their own right; „Einstellungen sehen" only
 * opens the sections picked for it — a role with the switch on and no section
 * picked sees none, so the tile must not lead to an empty page.
 * Test: tests/member-sees-any-settings.smoke.mjs.
 */
export function memberSeesAnySettings(
  member: Pick<SpaceMember, "role" | "roles"> | undefined,
  customRoles: CustomRole[] | undefined,
): boolean {
  if (!member) return false;
  const roles = memberRoleList(member);
  if (roles.includes("founder") || roles.includes("admin")) return true;
  const mine = (customRoles ?? []).filter(cr => roles.includes(cr.name));
  return mine.some(cr => cr.permissions.inviteMembers || cr.permissions.manageChats || cr.permissions.manageRoles
    || (cr.permissions.viewSettings && (cr.permissions.visibleSettingsSections ?? []).length > 0));
}

/** Trägt das Mitglied die Rolle? Prüft die ganze Rollen-Liste (multi-role). */
export function memberHasRole(member: Pick<SpaceMember, "role" | "roles">, roleId: SpaceRole | string): boolean {
  return memberRoleList(member).includes(roleId);
}

/** Rolle hinzufügen (idempotent). Leitet die Primär-`role` neu ab. */
export function addMemberRole<M extends SpaceMember>(member: M, roleId: SpaceRole | string): M {
  const roles = memberRoleList(member);
  const next = roles.includes(roleId) ? roles : [...roles, roleId];
  return { ...member, roles: next, role: primaryRole(next) as SpaceRole };
}

/**
 * Rolle entfernen. Die Liste bleibt nie leer — verliert ein Mitglied seine
 * letzte Rolle, fällt es auf `guest` (Wartezimmer) zurück, statt rollenlos und
 * damit unsichtbar zu werden.
 */
export function removeMemberRole<M extends SpaceMember>(member: M, roleId: SpaceRole | string): M {
  const next = memberRoleList(member).filter(r => r !== roleId);
  const finalRoles = next.length > 0 ? next : ["guest"];
  return { ...member, roles: finalRoles, role: primaryRole(finalRoles) as SpaceRole };
}

/**
 * Rolle ZUWEISEN: die Rollen-Liste wird auf GENAU diese eine Rolle gesetzt.
 * Das Gegenstück zu `addMemberRole` (Rolle dazu) und `removeMemberRole` (Rolle
 * weg) — für das Einfach-Auswahlfeld „Rolle zuweisen": was dort gewählt wurde,
 * IST danach die Rolle des Mitglieds. Zweit-Rollen fallen dabei bewusst weg;
 * wer mehrere behalten will, vergibt sie im Rollen-Manager (`addMemberRole`).
 *
 * Warum die LISTE und nicht nur `role`: `roles` ist die Wahrheit. Bei jedem
 * `loadSpaces` leitet `normalizeMemberRoles` die Primär-`role` daraus ab, und
 * der signierte Rollen-Nachweis liest `memberRoleList`. Wer nur `role` setzt,
 * dessen Zuweisung ist beim nächsten Laden wieder weg und propagiert auf kein
 * anderes Gerät.
 *
 * Die Liste bleibt nie leer — ohne Rolle fiele ein Mitglied aus jedem
 * Rollen-Filter und wäre unsichtbar; ohne Rolle heißt darum `guest` (gleiche
 * Regel wie `removeMemberRole`).
 */
export function setMemberRole<M extends SpaceMember>(member: M, roleId: SpaceRole | string): M {
  const roles: (SpaceRole | string)[] = [roleId || "guest"];
  return { ...member, roles, role: primaryRole(roles) as SpaceRole };
}

/**
 * Welche Rollen eine Zuweisung (`setMemberRole`) dem Mitglied wegnehmen würde.
 * Das ist der Text der Rückfrage — sie nennt jede Rolle, die wegfällt.
 */
export function rolesDroppedBySet(
  member: Pick<SpaceMember, "role" | "roles">,
  roleId: SpaceRole | string,
): (SpaceRole | string)[] {
  return memberRoleList(member).filter(r => r !== roleId);
}

/**
 * Muss vor dem Zuweisen gefragt werden? Ja, sobald das Mitglied MEHR ALS EINE
 * Rolle trägt: „Ersetzen" nimmt ihm dann etwas, das ein anderer Bildschirm (der
 * Rollen-Manager) bewusst vergeben hat — und das darf nicht stillschweigend
 * verschwinden.
 *
 * Der Normalfall — genau eine Rolle, auch jeder Gast aus dem Wartezimmer —
 * läuft ohne Rückfrage durch: ein einfacher Rollen-Wechsel (Admin → Gast) ist
 * genau das, was das Feld verspricht, und soll nicht nachfragen.
 */
export function assignNeedsConfirm(
  member: Pick<SpaceMember, "role" | "roles">,
  roleId: SpaceRole | string,
): boolean {
  return memberRoleList(member).length > 1 && rolesDroppedBySet(member, roleId).length > 0;
}

/**
 * Gründer-Wechsel im Roster: der neue Gründer trägt danach `['founder']`, der
 * bisherige `['admin']` — Rolle UND Liste.
 *
 * Warum die Liste: `roles` ist die Wahrheit, `normalizeMemberRoles` leitet
 * `role` bei jedem `loadSpaces` daraus ab. Wer bei der Übergabe nur `role`
 * setzt, bei dem stehen nach dem nächsten Laden wieder der alte Gründer als
 * Gründer und der neue als Admin da — während `founderId` längst gewechselt hat.
 * Der Empfangspfad (`applyRosterRoles`, `space-role-signature.ts`) setzt beides
 * schon so; die schreibenden Stellen ziehen hier nach, damit lokal dasselbe
 * steht wie bei den Empfängern.
 *
 * Herabgestuft wird nur, wer die Gründer-Rolle wirklich trägt. `stamp` setzt den
 * LWW-Anker `updatedAt` — weglassen, wo der Aufrufer ihn bewusst nicht anfasst.
 */
export function applyFounderHandover<M extends SpaceMember>(
  members: readonly M[],
  args: { newFounderId: string; oldFounderId?: string; stamp?: string },
): M[] {
  const { newFounderId, oldFounderId, stamp } = args;
  const stamped = stamp ? { updatedAt: stamp } : {};
  return members.map(m => {
    if (m.deviceId === newFounderId) {
      return { ...m, role: "founder" as SpaceRole, roles: ["founder"], ...stamped };
    }
    if (oldFounderId && m.deviceId === oldFounderId && memberHasRole(m, "founder")) {
      return { ...m, role: "admin" as SpaceRole, roles: ["admin"], ...stamped };
    }
    return m;
  });
}

/**
 * Normalisiert ein (evtl. aus Sync/Bestand stammendes) Mitglied auf das
 * `roles`-Schema: füllt `roles` aus `role` auf, mappt das Alt-Label `member`
 * auf `guest` (in `role` UND `roles`) und leitet `role` als Primär-Rolle ab.
 * Idempotent.
 */
export function normalizeMemberRoles<M extends SpaceMember>(member: M): M {
  const mapLegacy = (r: string) => (r === "member" ? "guest" : r);
  const baseRole = mapLegacy((member.role as string) ?? "guest");
  const roles = (Array.isArray(member.roles) && member.roles.length > 0)
    ? Array.from(new Set(member.roles.map(r => mapLegacy(r as string))))
    : [baseRole];
  return { ...member, roles, role: primaryRole(roles) as SpaceRole };
}

/**
 * 1140 — Die Stufen-Menge eines Hauses, mit Ableitung für alles, was sie nicht
 * kennt.
 *
 * Fehlt `fskLevels` (Bestands-Haus, frisch gegründet, Sync von einem Alt-Client),
 * gilt die nach oben geschlossene Menge zu `fsk` — also genau das bisherige
 * „ab dieser Stufe aufwärts". Jede Leseseite geht hier durch, damit nirgends ein
 * roher `space.fskLevels`-Zugriff steht, der für den Normalfall `undefined` ist.
 */
export function spaceFskLevels(space: Pick<Space, "fsk" | "fskLevels">): FskLevel[] {
  return normalizeFskLevels(space.fskLevels) ?? fskLevelsFromFloor(space.fsk ?? 18);
}

/**
 * 3399 (Aras 3399k): before the web flag, a guest-visible event in a public
 * house was on the web too — it stays there. Every other event gets an
 * explicit `false`, so a house that turns public later puts none of its old
 * events onto the web by itself. Once set, the flag is never touched again.
 */
export function migrateEventWebPublic(posts: SpacePost[], visibility: Space["visibility"] | undefined): SpacePost[] {
  if (!posts.some(p => p.badge === "event" && p.webPublic === undefined)) return posts;
  return posts.map(p => p.badge === "event" && p.webPublic === undefined
    ? { ...p, webPublic: p.public === true && visibility === "public" }
    : p);
}

/** 3399: what goes onto the web — the web flag, and only with the guest flag. */
export function isEventOnWeb(p: Pick<SpacePost, "public" | "webPublic">): boolean {
  return p.public === true && p.webPublic === true;
}

export function loadSpaces(): Space[] {
  try {
    const raw: Array<Space & { subrooms?: Room[] }> = JSON.parse(localStorage.getItem(SPACES_KEY) ?? "[]");
    // Migration: ensure posts, channels, rooms arrays exist.
    // TODO: Kompat-Pfad entfernen wenn a4 durch — alte Persistenz nutzt noch `subrooms`.
    return raw.map(s => ensureSpacePayState({
      ...s,
      fsk: s.fsk ?? 18,
      posts: migrateEventWebPublic(s.posts ?? [], s.visibility),
      channels: s.channels ?? [],
      rooms: s.rooms ?? s.subrooms ?? [],
      reports: s.reports ?? [],
      // Bestand-Migration: ältere Persistenz speicherte role="member" — neues Schema
      // kennt nur founder/admin/guest, also auf "guest" mappen.
      // 187i: zusätzlich `roles` aus `role` auffüllen (Single → Liste), damit das
      // ganze Lese-System (memberRoleList/memberHasRole) konsistent eine Liste sieht.
      // 3404: a child flag stored before 3404 goes (see `SpaceMember`).
      members: (s.members ?? []).map(({ is_child: _c, ...m }: SpaceMember & { is_child?: unknown }) => normalizeMemberRoles({ ...m, joinedAt: m.joinedAt ?? s.createdAt })),
      customRoles: (s.customRoles ?? []).map((cr: any) => ({
        ...cr,
        permissions: {
          inviteMembers: cr.permissions?.inviteMembers ?? false,
          removeMembers: cr.permissions?.removeMembers ?? false,
          manageChats: cr.permissions?.manageChats ?? false,
          postNews: cr.permissions?.postNews ?? false,
          createEvents: cr.permissions?.createEvents ?? false,
          reactNews: cr.permissions?.reactNews ?? false,
          viewSettings: cr.permissions?.viewSettings ?? false,
          visibleSettingsSections: cr.permissions?.visibleSettingsSections ?? [],
          manageSchedule: cr.permissions?.manageSchedule ?? false,
          reportAbsence: cr.permissions?.reportAbsence ?? false,
          viewAbsenceDetails: cr.permissions?.viewAbsenceDetails ?? false,
          manageBookingSlots: cr.permissions?.manageBookingSlots ?? false,
          moderateCalls: cr.permissions?.moderateCalls ?? false,
          // 225e: Bestands-Rollen ohne dieses Feld erben `false` — der Gründer
          // muss das Schreibrecht bewusst neu vergeben (kein stiller Voll-Zugriff).
          manageRoles: cr.permissions?.manageRoles ?? false,
          // 2912am: off unless the founder switched it on.
          moderateBlocks: cr.permissions?.moderateBlocks === true,
          // 2702: off unless the founder gave it to the role.
          moderateWishes: cr.permissions?.moderateWishes === true,
        },
      })),
      // Aufgabe 1170a: Backward-Compat-Default „alles an" für jeden Raum ohne
      // features-Feld. Doppelte Sicherung neben der Einmal-Migration:
      // Race-Conditions oder neu hereinkommende Sync-Räume ohne features
      // werden hier ebenfalls aufgefangen.
      features: normalizeFeatures(s.features, ALL_FEATURES_ON),
      // Aufgabe 415: Beitritts-Anforderung — Bestand ohne Feld erbt das heutige
      // Verhalten 'displayName' (Anzeigename reist mit der Anfrage).
      joinIdentityRequirement: s.joinIdentityRequirement ?? 'displayName',
    })).map(s => { stripErbfolgeAltfelder(s); return s; });
  }
  catch { return []; }
}

/**
 * Aufgabe 1170a: Permission-Check für das Feature-Toggle-UI.
 * Founder und Admin dürfen Features an/aus schalten, alle anderen nicht.
 */
export function canToggleFeature(space: Pick<Space, "founderId">, member: Pick<SpaceMember, "deviceId" | "role">): boolean {
  if (!member) return false;
  if (space.founderId && member.deviceId === space.founderId) return true;
  return member.role === "founder" || member.role === "admin";
}

// Aufgabe 1170b/c: gemeinsame Anzeige-Gruppen der togglebaren Features.
// 1266: `fsk` ist ein Pflicht-Feature (Schutz-Schalter) und wird hier NICHT
// aufgeführt — es ist in jedem neuen Raum immer an (siehe
// `featuresWithProtection()` in den Vorlagen-Defaults). Wer es dennoch
// ausschalten will, geht über den Schutz-Antrags-Pfad (Card 6.49).
// 3382cg: `channels` and `customRoles` are no switches any more — channels and
// custom roles are always available (see LEGACY_FEATURE_KEYS).
export const FEATURE_GROUPS: { titleKey: string; keys: (keyof SpaceFeatures)[] }[] = [
  { titleKey: 'spaces.featuresStep_groupCommunication', keys: ['rooms'] },
  { titleKey: 'spaces.featuresStep_groupContent', keys: ['tasks', 'events', 'news', 'timetable', 'wishes'] },
  { titleKey: 'spaces.featuresStep_groupAdmin', keys: ['absence', 'publicVisibility'] },
];

// Features offered only in the creation step: `publicVisibility` lists the
// house right after it is made. In the house settings the switch
// "Sichtbarkeit" is the one place for it, so the feature list there leaves it out.
export const CREATION_ONLY_FEATURES: ReadonlySet<keyof SpaceFeatures> = new Set([
  'publicVisibility',
]);

/**
 * Aufgabe 1170c: Prüft, ob ein Feature-Aus aktuell genutzten Inhalt verstecken
 * würde. Wenn ja, erzwingt das UI eine Confirmation („Inhalte werden nur
 * ausgeblendet, beim Wieder-Einschalten sind sie zurück"). Die Daten bleiben
 * immer in der DB — das hier ist nur die Schwelle für die Sicherheitsabfrage.
 */
export function featureHasContent(space: Space, key: keyof SpaceFeatures): boolean {
  switch (key) {
    case "channels":
    case "customRoles":
      // 3382cg: legacy keys, no switch — nothing to hide.
      return false;
    case "rooms":
      return (space.rooms ?? []).length > 0;
    case "tasks":
      return loadRoomTasks(space.id).length > 0;
    case "events":
      return (space.posts ?? []).some(p => p.badge === "event");
    case "news":
      return (space.posts ?? []).some(p => p.badge === "news" || p.badge === "announcement");
    case "timetable":
      return getEntriesBySpace(space.id).length > 0;
    case "absence":
      return getAbsencesBySpace(space.id).length > 0;
    case "fsk":
      // 1140: „benutzt" heißt, dass das Haus mehr als nur FSK 18 trägt — als
      // Menge gelesen, damit ein freigegebenes Kinder-Haus ({0,6,12}) hier
      // nicht als ungenutzt durchfällt.
      return spaceFskLevels(space).some(l => l !== 18);
    case "publicVisibility":
      return (space.visibility ?? "private") === "public";
    case "wishes":
      return spaceHasWishes(space.id);
  }
}

export function createGlobalChannel(spaceId: string): SpaceChannel {
  return {
    id: `ch-global-${spaceId}`,
    spaceId,
    name: "Global",
    isGlobal: true,
    readRoles: ["founder", "admin", "guest"],
    writeRoles: ["founder", "admin"],
    // 1171a: Vorraum-Default — der globale Chat ist die Willkommens-Sicht
    // für neue Gäste. Gründer/Admin können weitere Kanäle gezielt
    // öffentlich schalten.
    public: true,
    createdAt: new Date().toISOString(),
    unreadCount: 0,
  };
}

/**
 * Häuser ablegen. `false` = der Speicher hat es nicht angenommen (1445).
 *
 * Der Rückgabewert zählt dort, wo der Bestand WÄCHST — vor allem beim Beitritt
 * über eine Einladung: ohne ihn stünde „beigetreten" für ein Haus, das nirgends
 * liegt und nach dem nächsten Start weg ist (**P16**). Bewusst ein Rückgabewert
 * und kein geworfener Fehler: die meisten Aufrufer sind Knopf-Handler ohne
 * Fangnetz, und ein Wurf risse dort die ganze Oberfläche mit.
 */
export function saveSpaces(spaces: Space[]): boolean {
  const ok = writeLocal(SPACES_KEY, JSON.stringify(spaces));
  notifySpacesChanged();
  return ok;
}

export const APPEARANCE_KEY = localKey("aregoland_space_appearance", {
  travels: "space",
  how: "Das Aussehen eines Hauses reist im Feld appearance des Haus-Abgleichs.",
});

// 194b: Icon-Bilder werden vor dem Speichern proportional auf max. ICON_MAX_DIM
// px (längere Kante) verkleinert. Begrenzt sowohl localStorage-Verbrauch als
// auch die Größe im Haus-Sync-Paket.
export const ICON_MAX_DIM = 256;
// 194b: Obergrenze für die dataURL-Länge eines Appearance-Bildes. Eingehende
// (fremde) Appearance über dieser Grenze wird verworfen, damit ein Mitglied
// kein beliebig großes Bild in den Speicher der anderen drücken kann. Großzügig
// bemessen: ein auf ICON_MAX_DIM verkleinertes Bild liegt klar darunter.
export const APPEARANCE_IMAGE_MAX_CHARS = 512 * 1024;

export function loadAppearance(spaceId: string): SpaceAppearance {
  try { const all = JSON.parse(localStorage.getItem(APPEARANCE_KEY) ?? "{}"); return all[spaceId] ?? {}; }
  catch { return {}; }
}
// 194b: Gibt zurück, ob das Speichern geklappt hat. Bei vollem localStorage
// (QuotaExceededError) ist das `false` — der Aufrufer zeigt dann eine Meldung,
// statt den Fehler stumm zu schlucken.
export function saveAppearance(spaceId: string, app: SpaceAppearance): boolean {
  let all: Record<string, SpaceAppearance>;
  try { all = JSON.parse(localStorage.getItem(APPEARANCE_KEY) ?? "{}"); } catch { return false; }
  all[spaceId] = app;
  return writeLocal(APPEARANCE_KEY, JSON.stringify(all));
}

/**
 * 194b: Hochgeladenes Icon-Bild laden, proportional auf max. ICON_MAX_DIM
 * verkleinern und als dataURL zurückgeben. PNG/WEBP behalten ihr Format
 * (Transparenz), alles andere wird JPEG (kleinste Foto-Größe). `null` bei
 * Lade-/Verarbeitungs-Fehler — der Aufrufer zeigt dann eine Meldung.
 */
export async function resizeIconImage(file: File): Promise<string | null> {
  if (!file.type.startsWith("image/")) return null;
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error("image_load_failed"));
      i.src = url;
    });
    const longest = Math.max(img.width, img.height);
    const scale = longest > ICON_MAX_DIM ? ICON_MAX_DIM / longest : 1;
    const w = Math.max(1, Math.round(img.width * scale));
    const h = Math.max(1, Math.round(img.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, w, h);
    const outMime = file.type === "image/png" ? "image/png" : file.type === "image/webp" ? "image/webp" : "image/jpeg";
    return canvas.toDataURL(outMime, 0.85);
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * 194b: Eingehende (fremde) Appearance aus dem Sync prüfen, bevor sie übernommen
 * wird. Validiert die Struktur und verwirft Bild-Werte, die über
 * APPEARANCE_IMAGE_MAX_CHARS liegen. Gibt `undefined` zurück, wenn nichts
 * Brauchbares übrig bleibt.
 *
 * Inline-Bild-Icons kommen nur noch von Alt-Clients (neue senden eine Ref im
 * `spaceImages`-Feld) — sie werden weiter angenommen (Abwärtskompatibilität).
 * Bild-Banner waren nie erzeugbar/gerendert und werden verworfen.
 */
export function sanitizeAppearance(raw: unknown): SpaceAppearance | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const a = raw as { icon?: { type?: string; value?: unknown }; banner?: { type?: string; value?: unknown }; textColor?: unknown; look?: unknown };
  const out: SpaceAppearance = {};
  if (a.icon && typeof a.icon.value === "string") {
    const typeOk = a.icon.type === "emoji" || a.icon.type === "image";
    const sizeOk = a.icon.type !== "image" || a.icon.value.length <= APPEARANCE_IMAGE_MAX_CHARS;
    if (typeOk && sizeOk) out.icon = { type: a.icon.type as "emoji" | "image", value: a.icon.value };
  }
  if (a.banner && typeof a.banner.value === "string" && a.banner.type === "color") {
    out.banner = { type: "color", value: a.banner.value };
  }
  // Schriftfarbe: nur die zwei bekannten Wörter, alles andere fällt auf „nichts
  // gewählt". Der Sync-Sender ist jedes Mitglied — ein erfundener Wert würde
  // sonst als Klassen-Name in die Oberfläche wandern.
  const textColor = toSpaceTextColor(a.textColor);
  if (textColor) out.textColor = textColor;
  // Haus-Look (0.1.54): dieselbe Lage wie die Schriftfarbe — der Wert reist im
  // Sync jedes Mitglieds und landet als Zahl in einer CSS-Variablen. Geprüft
  // wird in `sanitizeSpaceLook`, hier kommt nur Fertiges an.
  const look = sanitizeSpaceLook(a.look);
  if (look) out.look = look;
  return (out.icon || out.banner || out.textColor || out.look) ? out : undefined;
}

/**
 * Gewählte Schriftfarbe eines Hauses — der eine Lese-Weg für die Flächen, die
 * die volle Haus-Farbe tragen (Haus-Kachel, Haus-Kopf, Wurzel-Kachel im
 * Knoten-Baum, Raum-Avatar, Haus-Marker). `undefined` = nichts gewählt.
 */
export function loadSpaceTextColor(spaceId: string): SpaceTextColor | undefined {
  return toSpaceTextColor(loadAppearance(spaceId).textColor);
}

/**
 * Look eines Hauses (0.1.54 / 6.86) — der eine Lese-Weg. `undefined` = das Haus
 * hat keinen gesetzt, dann wird nichts angewendet. Ob das MITGLIED ihn sehen
 * will, steht hier bewusst nicht mit drin: das ist seine lokale Sache
 * (`isSpaceLookOff` in space-look.ts) und nicht die Wahl des Hauses.
 */
export function loadSpaceLook(spaceId: string): SpaceLook | undefined {
  return sanitizeSpaceLook(loadAppearance(spaceId).look);
}

// Aufgabe 1171b: Lokaler „gesehen"-Status pro Empfänger. Wird NICHT mitgesendet —
// jeder Empfänger einer Rolle hat seine eigene Inbox-Sicht. Map: `{ [reportId]: true }`.
export const REPORT_SEEN_KEY = localKey("aregoland_space_report_seen", {
  stays: "device",
  why: "Welche Meldungen auf DIESEM Gerät als gesehen markiert sind.",
});

export function loadReportSeen(): Record<string, true> {
  try { return JSON.parse(localStorage.getItem(REPORT_SEEN_KEY) ?? "{}"); } catch { return {}; }
}
export function isReportSeen(reportId: string): boolean {
  return loadReportSeen()[reportId] === true;
}
export function markReportSeen(reportId: string) {
  const map = loadReportSeen();
  map[reportId] = true;
  writeLocal(REPORT_SEEN_KEY, JSON.stringify(map));
}

/**
 * Aufgabe 213b: Merge eingehender Posts in die lokale Post-Liste beim
 * Voll-Sync. Union per `post.id` — wie bei `rooms`/`reports`, damit weder die
 * eigenen noch die fremden Beiträge verloren gehen:
 *  - Posts nur einer Seite bleiben erhalten.
 *  - Bei gemeinsamer id gewinnt der eingehende Stand für Inhalt/`pinned`
 *    (der Voll-Sync wird nur übernommen, wenn er per Space-LWW als neuer gilt),
 *    aber die additiven Sammel-Felder werden vereinigt: `upvotes` (Set),
 *    `comments` (Union per id, nach `createdAt` sortiert), `rsvp` (Map-Merge,
 *    eingehender Wert gewinnt pro Schlüssel). So gehen lokal hinzugefügte
 *    Stimmen/Kommentare/Zusagen nicht verloren.
 * Tombstones (gelöschte Posts) propagieren NICHT — gleiche Einschränkung wie
 * beim `rooms`-Merge; ein anderswo gelöschter Post kann re-erscheinen.
 * Ergebnis ist nach `createdAt` absteigend sortiert (neueste zuerst, wie die UI
 * sie beim Erstellen voranstellt) — deterministische Reihenfolge über Geräte.
 */
export function mergeSpacePosts(local: SpacePost[] | undefined, remote: SpacePost[] | undefined): SpacePost[] {
  const localPosts = local ?? [];
  if (!remote || remote.length === 0) return localPosts;
  const byId = new Map<string, SpacePost>();
  for (const p of localPosts) byId.set(p.id, p);
  for (const r of remote) {
    const l = byId.get(r.id);
    if (!l) { byId.set(r.id, r); continue; }
    const upvotes = Array.from(new Set([...(l.upvotes ?? []), ...(r.upvotes ?? [])]));
    const commentsById = new Map<string, SpaceComment>();
    for (const c of l.comments ?? []) commentsById.set(c.id, c);
    for (const c of r.comments ?? []) if (!commentsById.has(c.id)) commentsById.set(c.id, c);
    const comments = Array.from(commentsById.values()).sort((a, b) => (a.createdAt ?? "").localeCompare(b.createdAt ?? ""));
    const rsvp = (l.rsvp || r.rsvp) ? { ...(l.rsvp ?? {}), ...(r.rsvp ?? {}) } : undefined;
    byId.set(r.id, { ...r, upvotes, comments, ...(rsvp ? { rsvp } : {}) });
  }
  return Array.from(byId.values()).sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
}

/**
 * Aufgabe 238b: Meldungen (`SpaceReport`) sind vertraulich und gehören NUR den
 * Mitgliedern mit der jeweiligen Ziel-Rolle (`targetRoleId`). Rollen-
 * Zugehörigkeit ist exakt `member.role === roleId` (wie `memberHasRole` /
 * `getTargetRoles` in SpacesScreen). Diese Funktion filtert eine Melde-Liste
 * auf die, die der genannte Empfänger sehen darf — verwendet beim Senden
 * (`buildSyncPayload`) UND beim Empfangen (Merge), damit die Roh-Daten (Melder,
 * Vorschau, Notiz) gar nicht erst auf Geräten ohne die Rolle landen.
 */
export function filterReportsForRecipient(
  reports: SpaceReport[] | undefined,
  recipientId: string | undefined,
  members: Pick<SpaceMember, "deviceId" | "role" | "roles" | "memberDevices">[] | undefined,
): SpaceReport[] {
  if (!reports || reports.length === 0) return [];
  if (!recipientId) return [];
  // 1221: Der Empfänger darf auch ein Geschwister-Gerät eines Mitglieds sein.
  const recipient = findSpaceMember(members, recipientId);
  if (!recipient) return [];
  // 187i: Empfänger sieht eine Meldung, wenn er die Ziel-Rolle in IRGENDEINER
  // seiner Rollen trägt (multi-role).
  return reports.filter(r => r.targetRoleId !== undefined && memberHasRole(recipient, r.targetRoleId));
}

/**
 * 2961at: Incoming reports merged into the local list — union by `id`, the
 * local entry wins. Kept are only reports whose target role I carry (the same
 * filter as on sending); without an own member entry the union stays as it is
 * (the old rule of the full merge: never empty a list on an unknown role).
 * `added` = what is new here and kept — the reports to announce.
 *
 * The union is commutative and idempotent, so a sync that loses the version
 * gate may still bring its reports: a report only ever adds. Without that, a
 * guest whose house counter stood level with or behind the founder's lost
 * every report on the founder's device, while its own screen said „sent".
 */
export function mergeIncomingReports(
  local: SpaceReport[] | undefined,
  remote: unknown,
  myDeviceId: string | undefined,
  members: Pick<SpaceMember, "deviceId" | "role" | "roles" | "memberDevices">[] | undefined,
): { reports: SpaceReport[]; added: SpaceReport[] } {
  const byId = new Map<string, SpaceReport>();
  for (const r of local ?? []) if (r && typeof r.id === "string") byId.set(r.id, r);
  const fresh: SpaceReport[] = [];
  for (const r of Array.isArray(remote) ? remote as SpaceReport[] : []) {
    if (!r || typeof r.id !== "string" || byId.has(r.id)) continue;
    byId.set(r.id, r);
    fresh.push(r);
  }
  const me = myDeviceId ? findSpaceMember(members, myDeviceId) : undefined;
  const mine = (r: SpaceReport) => !me || (r.targetRoleId !== undefined && memberHasRole(me, r.targetRoleId));
  return { reports: Array.from(byId.values()).filter(mine), added: fresh.filter(mine) };
}

/**
 * 237e (Aras): Beiträge (`SpacePost`) gehören nur auf das Gerät eines Empfängers,
 * der sie laut seiner Rolle auch sehen darf — gleiche Grundregel wie bei den
 * Meldungen (`filterReportsForRecipient`). Vorher landete der VOLLE Text aller
 * nicht-öffentlichen Beiträge auf jedem Gast-/Mitglieds-Gerät; nur die UI blendete
 * sie aus (canSeeContent), die Roh-Daten lagen aber lokal vor.
 *
 * Sicher beim Voll-Sync, weil Posts beim Empfänger per Union gemerged werden
 * (`mergeSpacePosts`) — ein gefilterter (kürzerer) Payload entfernt also NIE
 * fremde Beiträge, er fügt nur weniger hinzu. (Anders als Kanäle/Räume, die beim
 * Empfänger voll ersetzt werden und daher hier NICHT pro Rolle gefiltert werden
 * dürfen, solange ihr Merge keine Union ist.)
 *
 * Sicht-Regel exakt wie die Anzeige: `canSeeContent(rolle, post)` (Founder/Admin
 * sehen alles, `public` für alle, sonst `readRoles`-Treffer). Empfänger, der noch
 * kein Mitglied ist (z.B. Beitritts-Approve, bevor er in `members` steht), wird
 * als Gast behandelt → nur öffentliche Beiträge (Wartezimmer). Ohne `recipientId`
 * (unbekannter Kontext, kein aktueller Aufrufer) bleibt der Bestand unverändert.
 */
export function filterPostsForRecipient(
  posts: SpacePost[] | undefined,
  recipientId: string | undefined,
  members: Pick<SpaceMember, "deviceId" | "role" | "roles" | "memberDevices">[] | undefined,
): SpacePost[] {
  if (!posts || posts.length === 0) return [];
  if (!recipientId) return posts;
  const recipient = findSpaceMember(members, recipientId);
  const roles = recipient ? memberRoleList(recipient) : ["guest"];
  return posts.filter(p => canSeeContent(roles, p));
}

/**
 * 237g (Aras' Regel, jetzt für Kanäle): Ein Kanal (`SpaceChannel`) gehört nur auf
 * das Gerät eines Empfängers, der ihn laut seiner Rolle auch sehen darf — gleiche
 * Grundregel wie bei Beiträgen (`filterPostsForRecipient`) und Meldungen. Sicht-
 * Regel exakt wie die Anzeige: `canSeeChannel(rolle, channel)` (global/public für
 * alle, sonst `readRoles`-Treffer — KEIN Founder/Admin-Bypass, Privacy by Design).
 *
 * Anders als Beiträge werden Kanäle beim Empfänger NICHT pauschal nach dieser
 * Regel über den ganzen Bestand gefiltert (canSeeChannel hat keinen Founder-
 * Bypass — ein beschränkter, selbst verwalteter Kanal würde sonst vom eigenen
 * Gerät fallen). Deshalb filtert diese Funktion immer nur, was über die Leitung
 * geht: beim Senden (`buildSyncPayload`) und auf den eingehenden Stand vor dem
 * Union-Merge (`mergeSpaceChannels`) — der lokale Bestand bleibt unangetastet.
 *
 * Empfänger, der (noch) kein Mitglied ist, wird als Gast behandelt → nur
 * global/public. Ohne `recipientId` (unbekannter Kontext) bleibt die Liste
 * unverändert.
 */
export function filterChannelsForRecipient(
  channels: SpaceChannel[] | undefined,
  recipientId: string | undefined,
  members: Pick<SpaceMember, "deviceId" | "role" | "roles" | "memberDevices">[] | undefined,
): SpaceChannel[] {
  if (!channels || channels.length === 0) return [];
  if (!recipientId) return channels;
  const recipient = findSpaceMember(members, recipientId);
  const roles = recipient ? memberRoleList(recipient) : ["guest"];
  return channels.filter(ch => canSeeChannel(roles, ch));
}

/**
 * 237g: Räume (`Room`) gehören nur auf das Gerät eines Empfängers, der sie auch
 * sehen darf — gleiche Sicht wie das Organigramm (`buildOrgTree`): Subtree-
 * Kaskade über `orgVisibility` (`none`/`house_members`/`room_members`) plus
 * Privacy-Maske/`visibleRoles` (`canAccessRoom`). Innerhalb eines sichtbaren
 * Raums werden zusätzlich die verschachtelten Kanäle per `canSeeChannel`
 * gefiltert (wie die Raum-Kanal-Liste in der Anzeige).
 *
 * Wie bei Kanälen filtert das immer nur, was über die Leitung geht (Senden +
 * eingehender Stand vor dem Union-Merge), nie der lokale Bestand — ein
 * lückenhafter Stand darf nie fremde Räume vom Gerät eines Gründers löschen.
 * Empfänger ohne `recipientId` → unverändert.
 */
export function filterRoomsForRecipient(
  rooms: Room[] | undefined,
  recipientId: string | undefined,
  members: Pick<SpaceMember, "deviceId" | "role" | "roles" | "memberDevices">[] | undefined,
  founderId: string | undefined,
): Room[] {
  if (!rooms || rooms.length === 0) return [];
  if (!recipientId) return rooms;
  // 1221: Ist der Empfänger ein Geschwister-Gerät, zählt für Sichtbarkeit und
  // Raum-Zugehörigkeit die MITGLIEDS-ID — sonst sähe mein Zweitgerät die Räume
  // wie ein Fremder. Ein Nicht-Mitglied bleibt bei seiner eigenen ID (Gast).
  const viewerId = findSpaceMember(members, recipientId)?.deviceId ?? recipientId;
  const tree = buildOrgTree(rooms, {
    viewerDeviceId: viewerId,
    spaceMembers: (members ?? []).map(m => ({ deviceId: m.deviceId, role: m.role, roles: memberRoleList(m) as string[], memberDevices: m.memberDevices })),
    founderId: founderId ?? "",
  });
  const visibleIds = new Set<string>();
  const collect = (nodes: OrgTreeNode<Room>[]): void => {
    for (const n of nodes) { visibleIds.add(n.room.id); collect(n.children); }
  };
  collect(tree as OrgTreeNode<Room>[]);
  const recipient = findSpaceMember(members, viewerId);
  const roles = recipient ? memberRoleList(recipient) : ["guest"];
  return rooms
    .filter(r => visibleIds.has(r.id))
    .map(r => ({ ...r, channels: (r.channels ?? []).filter(ch => canSeeChannel(roles, ch)) }));
}

/**
 * Der Mitglieder-Roster (inkl. Klarnamen, `displayName`) ist vertraulich und
 * gehört NUR auf Geräte, die selbst in `members` stehen. Vorher ging er in
 * jeder Sync-Antwort ungefiltert mit — ein Nicht-Mitglied, das die Raum-ID
 * kennt, bekam per Sync-Request die komplette Klarnamen-Liste (kritisch bei
 * Kinder-Räumen). Posts/Kanäle/Räume/Meldungen waren längst pro Empfänger
 * gefiltert (Nicht-Mitglied → Gast → nur Öffentliches); die Mitgliederliste
 * war die Lücke.
 *
 * Regel: Empfänger steht in `members` → volle Liste (Mitglieder brauchen den
 * Roster für Anzeige und Rollen-Ableitung). Empfänger unbekannt oder nicht in
 * `members` → leere Liste (fail-closed, wie `filterReportsForRecipient`). Der
 * Empfänger deutet die leere Liste als „keine Aussage" und lässt seinen
 * Bestand unangetastet (Leer-Guard in `mergeSpaceMembers`/`mergeSpaceRoster`) —
 * ein Haus hat immer mindestens den Gründer, ein legitimer Leer-Roster
 * existiert nicht. Legitimer Gast-Sync (öffentliche Inhalte) läuft unverändert
 * weiter — nur der Roster fehlt.
 *
 * Stale-Schutz: Antwortet ein Peer mit veraltetem Stand (Empfänger ist dort
 * noch nicht Mitglied), verhindert die Versions-LWW-Prüfung beim Empfänger
 * (`SpaceVersionStore.shouldAccept`), dass die leere Liste einen frischeren
 * Stand überschreibt.
 */
export function filterMembersForRecipient<M extends Pick<SpaceMember, "deviceId" | "memberDevices">>(
  members: M[] | undefined,
  recipientId: string | undefined,
): M[] {
  const list = members ?? [];
  if (!recipientId) return [];
  // 1221: Ein Geschwister-Gerät eines Mitglieds IST das Mitglied — es bekommt
  // denselben Roster. Der Beweis dafür ist konto-signiert und wurde lokal
  // geprüft, bevor er im Roster stand (space-member-devices.ts).
  return isSpaceMemberDevice(list, recipientId) ? list : [];
}

/**
 * 3404: Who a child's data in a house is for. A child's day configuration
 * (OGS/after-school times, bus times, notes — 6.45) and its reward ledger
 * (`rewardAwards`, 6.34f) used to travel in the full house sync to every
 * member, guests included: the daily routine of every child of a school or club
 * on every member's device. Since Aras 3404f no one in a house may be able to
 * tell a child at all — so not the managers either. Only to
 *
 * - the member it is about (any of its member devices);
 * - its guardians — as far as the deciding device knows them
 *   (`guardiansOf`, see `space-child-guardians.ts`; the roster carries no
 *   guardian link, so a plain member's or a manager's device never names one);
 * - my own other devices (`self`): they hold what I hold.
 *
 * A recipient that is not in the roster gets nothing. On receipt the same
 * question is asked about this device itself, with `myDeviceId` left out so
 * the `self` shortcut does not apply — and about the SENDER, whether he may
 * hand it to me at all (`use-inbox-listener.ts`).
 */
export interface ChildDataAudience {
  members: readonly SpaceMember[] | undefined;
  /** The deciding device — only to let my own devices pass; leave out on receipt. */
  myDeviceId?: string;
  guardiansOf: (childId: string) => ReadonlySet<string>;
}

export function mayReceiveChildData(
  childId: string,
  recipientId: string | undefined,
  ctx: ChildDataAudience,
): boolean {
  if (!childId || !recipientId) return false;
  const recipient = findSpaceMember(ctx.members, recipientId);
  if (!recipient) return false;
  const me = ctx.myDeviceId ? findSpaceMember(ctx.members, ctx.myDeviceId) : undefined;
  if (me && memberHasDevice(me, recipientId)) return true;
  if (memberHasDevice(recipient, childId)) return true;
  const guardians = ctx.guardiansOf(childId);
  if (guardians.size === 0) return false;
  if (guardians.has(recipientId) || guardians.has(recipient.deviceId)) return true;
  return recipient.memberDevices?.devices?.some(d => !!d?.deviceId && guardians.has(d.deviceId)) === true;
}

/** 3404: The child configurations of a house the recipient may hold (see {@link ChildDataAudience}). */
export function filterChildConfigsForRecipient(
  configs: readonly ChildScheduleConfig[] | undefined,
  recipientId: string | undefined,
  ctx: ChildDataAudience,
): ChildScheduleConfig[] {
  if (!configs || configs.length === 0) return [];
  return configs.filter(c => !!c && typeof c.childId === "string" && mayReceiveChildData(c.childId, recipientId, ctx));
}

/** 3404: The audience of this device's own house data — what both send paths use. */
export function localChildDataAudience(space: Pick<Space, "members">): ChildDataAudience {
  return {
    members: space.members,
    myDeviceId: loadIdentity()?.deviceId,
    guardiansOf: localGuardiansOfChild,
  };
}

/**
 * What the AUTHENTICATED sender of a `space_sync` may change on this device.
 *
 * Admission (`space-sync-admission.ts`) only asks whether the sender belongs to
 * the house. Every member — a guest as well — then passed the whole payload:
 * name, visibility, features, channel ACLs, room privacy masks, timetable and
 * child schedule data. The roles that may edit those fields in the app are
 * known locally, so the receiver asks the same question here, against its OWN
 * roster and its own (signed, `roleMatrix`) custom roles — never against the
 * body.
 *
 * - `founder`: the stored founder or one of his proven devices.
 * - `admin`: holds the admin role in the local roster.
 * - `self`: a device of MY own account (my phone pushing to my new PC). Its
 *   copy is mine; it only holds what it has itself accepted.
 * - otherwise the custom roles of the sender decide per field, mirroring the
 *   checks in the settings screens (`memberGrantsPerm`, `canSeeSection`).
 */
export interface SpaceSyncSenderAuthority {
  founder: boolean;
  admin: boolean;
  self: boolean;
  /** Primary role of the sender in the local roster (`guest` when unknown). */
  role: string;
  perms: ReadonlySet<keyof CustomRole["permissions"]>;
  sections: ReadonlySet<string>;
}

export function spaceSyncSenderAuthority(input: {
  members: readonly SpaceMember[] | undefined;
  customRoles: readonly CustomRole[] | undefined;
  founderId: string | undefined;
  senderDeviceId: string | undefined;
  myDeviceId: string | undefined;
  /**
   * 3510dm: the house's nodes with an active grant of its current founder
   * (`houseNodeReaders`) — such a node writes as the founder's side.
   */
  houseNodeIds?: readonly string[];
}): SpaceSyncSenderAuthority {
  const sender = input.senderDeviceId ?? "";
  const members = input.members ?? [];
  const senderMember = sender ? findSpaceMember(members, sender) : undefined;
  const roles = senderMember ? memberRoleList(senderMember) : [];
  const founderMember = input.founderId ? findSpaceMember(members, input.founderId) : undefined;
  const founder = !!sender && (
    sender === input.founderId
    || (!!founderMember && memberHasDevice(founderMember, sender))
    || roles.includes("founder")
    || (input.houseNodeIds ?? []).includes(sender)
  );
  const admin = roles.includes("admin");
  const myMember = input.myDeviceId ? findSpaceMember(members, input.myDeviceId) : undefined;
  const self = !!sender && !!input.myDeviceId && (
    sender === input.myDeviceId || (!!myMember && memberHasDevice(myMember, sender))
  );
  const perms = new Set<keyof CustomRole["permissions"]>();
  const sections = new Set<string>();
  for (const cr of input.customRoles ?? []) {
    if (!cr || !roles.includes(cr.name)) continue;
    const p = cr.permissions;
    if (!p) continue;
    for (const [k, v] of Object.entries(p)) {
      if (v === true) perms.add(k as keyof CustomRole["permissions"]);
    }
    if (p.viewSettings && Array.isArray(p.visibleSettingsSections)) {
      for (const sec of p.visibleSettingsSections) if (typeof sec === "string") sections.add(sec);
    }
  }
  const role = founder ? "founder" : (roles.length ? String(primaryRole(roles)) : "guest");
  return { founder, admin, self, role, perms, sections };
}

/** The field groups of a `space_sync` that carry authority. */
export type SpaceSyncGatedField =
  | "identity" // name, description, template, color
  | "tags"
  | "visibility"
  | "joinIdentity"
  | "features"
  | "restrictReactions"
  | "channels"
  | "rooms"
  | "taskTemplates"
  | "schedule" // timetable entries, school holidays, child schedule configs
  | "founderGoneAction"
  | "founderLastSeen"
  | "attachmentCloudFolder";

/**
 * May this sender change `field`? Founder, admin and my own devices may change
 * everything; everyone else only what one of his custom roles grants. A field
 * that is not granted keeps its LOCAL value — the rest of the sync (posts,
 * roster union, reward ledger) still applies.
 */
export function spaceSyncSenderMay(auth: SpaceSyncSenderAuthority, field: SpaceSyncGatedField): boolean {
  if (auth.self || auth.founder) return true;
  if (field === "founderGoneAction") return false;
  // 2945 (2943c): the founder's last-seen stamp decides when succession may
  // start; a plain member must not be able to push it (keep a gone founder
  // "alive"). Founder, admin and own devices carry it on.
  if (field === "founderLastSeen") return auth.admin;
  if (auth.admin) return true;
  switch (field) {
    case "identity": return auth.sections.has("appearance");
    case "tags": return auth.sections.has("tags");
    case "visibility": return auth.sections.has("visibility");
    case "joinIdentity": return auth.sections.has("joinIdentity");
    case "restrictReactions": return auth.perms.has("manageRoles");
    case "channels": return auth.perms.has("manageChats");
    case "schedule": return auth.perms.has("manageSchedule");
    default: return false;
  }
}

/**
 * Receive check for the attachment-storage pointer (`Space.attachmentCloudFolder`).
 * `undefined` = cleared or malformed. Only the non-secret shape passes: a folder
 * id and a short, sorted provider chain of plain names.
 */
export function sanitizeAttachmentCloudFolder(raw: unknown): Space["attachmentCloudFolder"] {
  if (!raw || typeof raw !== "object") return undefined;
  const o = raw as { folderId?: unknown; providers?: unknown };
  if (typeof o.folderId !== "string" || !o.folderId || o.folderId.length > 200) return undefined;
  if (!Array.isArray(o.providers)) return undefined;
  const providers: Array<{ position: number; provider: string }> = [];
  for (const p of o.providers.slice(0, 16)) {
    const q = p as { position?: unknown; provider?: unknown } | null;
    if (!q || typeof q.position !== "number" || !Number.isSafeInteger(q.position)) continue;
    if (typeof q.provider !== "string" || !q.provider || q.provider.length > 64) continue;
    providers.push({ position: q.position, provider: q.provider });
  }
  if (!providers.length) return undefined;
  providers.sort((a, b) => a.position - b.position);
  return { folderId: o.folderId, providers };
}

/**
 * 237g: Union-Merge eingehender Kanäle in die lokale Kanal-Liste (per `id`) —
 * ersetzt das frühere Voll-Ersetzen beim Empfänger. So kann ein lückenhafter
 * (rollen-gefilterter) Sync nie fremde Kanäle vom Gerät löschen; ein Gast-Gerät,
 * das seinen Stand weiter-broadcastet, leert keinem Gründer die Kanal-Liste.
 * Bei gemeinsamer id gewinnt der eingehende Struktur-Stand, die lokalen UI-Felder
 * (`unreadCount`, `lastMessage`, `lastMessageTime`) bleiben erhalten (der Sync
 * trägt sie nicht). Tombstones propagieren NICHT — ein anderswo gelöschter Kanal
 * kann re-erscheinen (gleiche bewusste Einschränkung wie bei Beiträgen/Räumen;
 * Langfrist-Fix: Lösch-Notizen, 257).
 */
export function mergeSpaceChannels(local: SpaceChannel[] | undefined, remote: SpaceChannel[] | undefined, nowMs: number = Date.now()): SpaceChannel[] {
  const localCh = local ?? [];
  if (!remote || remote.length === 0) return localCh;
  const byId = new Map<string, SpaceChannel>();
  for (const c of localCh) byId.set(c.id, c);
  for (const r of remote) {
    const l = byId.get(r.id);
    // `lastMessage` never comes from the wire; `lastMessageTime` (unread dot)
    // only moves forward and is clamped against the clock.
    const { lastMessage: _wirePreview, ...rest } = r;
    void _wirePreview;
    if (l) {
      byId.set(r.id, {
        ...l,
        ...rest,
        lastMessage: l.lastMessage,
        unreadCount: l.unreadCount,
        lastMessageTime: laterChannelActivity(l.lastMessageTime, r.lastMessageTime, nowMs),
      });
    } else {
      byId.set(r.id, { ...rest, unreadCount: typeof r.unreadCount === "number" ? r.unreadCount : 0, lastMessageTime: laterChannelActivity(undefined, r.lastMessageTime, nowMs) });
    }
  }
  return Array.from(byId.values());
}

/** 2957bk: see {@link Space.listAuthorityVersion}. */
export interface ListAuthorityVersion {
  channels?: number;
  rooms?: number;
}

/**
 * 2957bk: May a received sync delete channels / rooms here, and what does this
 * device remember afterwards? A list counts as authoritative when the sender
 * may change it AND the sync's version is strictly newer than the last
 * version an authorised sender showed for that list (`seen`) — falling back
 * to the local house version where nothing was recorded yet (houses from
 * before 2957bk). A plain member's sync can no longer use up the step that
 * carried the founder's deletion. `seen` grows with every authorised sync
 * (also the first one of a new house, `localVersion === null`), never shrinks.
 */
export function listDeletionGate(args: {
  seen: ListAuthorityVersion | undefined;
  localVersion: number | null;
  incomingVersion: number | null | undefined;
  mayChannels: boolean;
  mayRooms: boolean;
}): { channels: boolean; rooms: boolean; seen: ListAuthorityVersion | undefined } {
  const inc = args.incomingVersion;
  if (typeof inc !== "number" || !Number.isSafeInteger(inc) || inc < 0) {
    return { channels: false, rooms: false, seen: args.seen };
  }
  const known = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
  const gate = (may: boolean, floor: unknown) => {
    if (!may || args.localVersion === null) return false;
    const f = known(floor) ? floor : args.localVersion;
    return inc > f;
  };
  const bump = (may: boolean, prev: unknown) => (may ? Math.max(known(prev) ? prev : 0, inc) : (known(prev) ? prev : undefined));
  const channels = bump(args.mayChannels, args.seen?.channels);
  const rooms = bump(args.mayRooms, args.seen?.rooms);
  const seen = channels === undefined && rooms === undefined
    ? undefined
    : { ...(channels !== undefined ? { channels } : {}), ...(rooms !== undefined ? { rooms } : {}) };
  return {
    channels: gate(args.mayChannels, args.seen?.channels),
    rooms: gate(args.mayRooms, args.seen?.rooms),
    seen,
  };
}

/**
 * 2957bu: Does a STRICTLY NEWER sync lack channels / rooms this device holds,
 * from a sender who may not change that list? Then the deletion it reflects
 * came from somebody else (the founder) and was not applied here. Storing
 * this sync's house version anyway made the device look up to date: its
 * version probe showed no gap, nobody with the right sent the authoritative
 * state, and a member who had been offline kept the deleted chat until some
 * later sync (2.5 min in check dev:P1, 2957bu). The caller then keeps the
 * stored version where it was; everything else of the sync is applied.
 */
export function syncLeavesDeletionsOpen(
  args: Omit<Parameters<typeof channelsRemovedBySync>[0], "channelsAuthoritative" | "roomsAuthoritative"> & {
    mayChannels: boolean;
    mayRooms: boolean;
    strictlyNewer: boolean;
  },
): boolean {
  if (!args.strictlyNewer || (args.mayChannels && args.mayRooms)) return false;
  const r = channelsRemovedBySync({ ...args, channelsAuthoritative: !args.mayChannels, roomsAuthoritative: !args.mayRooms });
  return r.channelIds.length + r.roomIds.length > 0;
}

/**
 * 2957: Which channels (and rooms) a received house sync DELETED on this
 * device. The channel/room merges are unions on purpose (`mergeSpaceChannels`)
 * — a partial or old payload must never delete. So deletion is only read from
 * a sync that is authoritative for the list, and only for an entry whose
 * absence cannot have another reason:
 *
 *  - `channelsAuthoritative` / `roomsAuthoritative`: the caller's verdict —
 *    the authenticated sender may change that list (`spaceSyncSenderMay`) AND
 *    the sync carries a house version strictly newer than the local one (a
 *    stale or equal state says nothing about deletions).
 *  - The payload is a MEMBER payload for me: the sender's roster lists my
 *    device. A guest payload (sender does not know me yet) carries only the
 *    public part and would otherwise "delete" everything else.
 *  - The sender WOULD have sent it: run the sender's own recipient filter
 *    (`filterChannelsForRecipient` / `filterRoomsForRecipient`) over the
 *    LOCAL entry with the sender's roster. A channel the sender filters away
 *    for me is not evidence of deletion.
 *  - The entry existed before the sender's change (`createdAt` ≤ the sender's
 *    `lastChangedAt`, capped at now) — a channel created here (or elsewhere)
 *    after that change may simply not have reached the sender yet. No
 *    parsable `createdAt` → kept.
 *
 * Every channel of a deleted room counts as deleted as well (as on the device
 * that deleted the room); a channel missing from a room that stays counts by
 * the same guards (room list authoritative, sender's channel filter, created
 * before the cut). Pure; the caller removes the ids from the merged
 * lists and clears their local data (`purgeChannelData`).
 */
export function channelsRemovedBySync(args: {
  localChannels: readonly SpaceChannel[] | undefined;
  localRooms: readonly Room[] | undefined;
  incomingChannels: unknown;
  incomingRooms: unknown;
  incomingMembers: unknown;
  myDeviceId: string | undefined;
  founderId: string | undefined;
  senderChangedAt: string | undefined;
  channelsAuthoritative: boolean;
  roomsAuthoritative: boolean;
  nowMs?: number;
}): { channelIds: string[]; roomIds: string[] } {
  const none = { channelIds: [] as string[], roomIds: [] as string[] };
  const me = args.myDeviceId;
  if (!me || !Array.isArray(args.incomingMembers)) return none;
  const members = (args.incomingMembers as unknown[]).filter(
    (m): m is SpaceMember => !!m && typeof m === "object" && typeof (m as SpaceMember).deviceId === "string",
  );
  if (!findSpaceMember(members, me)) return none;
  const nowMs = typeof args.nowMs === "number" ? args.nowMs : Date.now();
  const changed = args.senderChangedAt ? Date.parse(args.senderChangedAt) : NaN;
  if (!Number.isFinite(changed)) return none;
  const cut = Math.min(changed, nowMs);
  const before = (createdAt: unknown) => {
    if (typeof createdAt !== "string") return false;
    const t = Date.parse(createdAt);
    return Number.isFinite(t) && t <= cut;
  };
  const idsOf = (list: unknown): Set<string> | null => {
    if (!Array.isArray(list)) return null;
    const out = new Set<string>();
    for (const x of list) {
      const id = (x as { id?: unknown } | null)?.id;
      if (typeof id === "string") out.add(id);
    }
    return out;
  };
  const channelIds: string[] = [];
  const roomIds: string[] = [];
  const incCh = args.channelsAuthoritative ? idsOf(args.incomingChannels) : null;
  if (incCh) {
    for (const ch of args.localChannels ?? []) {
      if (!ch?.id || incCh.has(ch.id) || !before(ch.createdAt)) continue;
      if (filterChannelsForRecipient([ch], me, members).length === 0) continue;
      channelIds.push(ch.id);
    }
  }
  const incRooms = args.roomsAuthoritative ? idsOf(args.incomingRooms) : null;
  if (incRooms && (args.localRooms ?? []).length) {
    const local = [...(args.localRooms ?? [])];
    const wouldSend = new Set(filterRoomsForRecipient(local, me, members, args.founderId).map(r => r.id));
    // Channel ids per incoming room — a channel deleted inside a room that
    // stays is missing only there.
    const incRoomChannels = new Map<string, Set<string> | null>();
    for (const r of args.incomingRooms as unknown[]) {
      const id = (r as { id?: unknown } | null)?.id;
      if (typeof id === "string") incRoomChannels.set(id, idsOf((r as { channels?: unknown }).channels));
    }
    // The sender's view of each local room — its channel filter (`canSeeChannel`)
    // decides which room channels it would have sent me.
    const sentChannels = new Map<string, Set<string>>();
    for (const r of filterRoomsForRecipient(local, me, members, args.founderId)) {
      sentChannels.set(r.id, new Set((r.channels ?? []).map(ch => ch.id)));
    }
    for (const room of local) {
      if (!room?.id || !wouldSend.has(room.id)) continue;
      if (incRooms.has(room.id)) {
        const incChannels = incRoomChannels.get(room.id);
        if (!incChannels) continue;
        const sent = sentChannels.get(room.id);
        for (const ch of room.channels ?? []) {
          if (!ch?.id || incChannels.has(ch.id) || !sent?.has(ch.id) || !before(ch.createdAt)) continue;
          channelIds.push(ch.id);
        }
        continue;
      }
      if (!before(room.createdAt)) continue;
      roomIds.push(room.id);
      for (const ch of room.channels ?? []) if (ch?.id) channelIds.push(ch.id);
    }
  }
  return { channelIds: [...new Set(channelIds)], roomIds };
}

/** How far ahead of the local clock an incoming `lastMessageTime` may lie. */
export const MAX_CHANNEL_ACTIVITY_SKEW_MS = 5 * 60 * 1000;

/**
 * The later of the local and the incoming `lastMessageTime` (ISO string). The
 * incoming value is checked (parsable, short) and clamped to now + 5 min, so a
 * far-future stamp cannot pin the unread dot on.
 */
export function laterChannelActivity(local: string | undefined, incoming: unknown, nowMs: number = Date.now()): string | undefined {
  if (typeof incoming !== "string" || incoming.length > 40) return local;
  const t = Date.parse(incoming);
  if (!Number.isFinite(t)) return local;
  const cap = nowMs + MAX_CHANNEL_ACTIVITY_SKEW_MS;
  const inc = t > cap ? new Date(cap).toISOString() : incoming;
  const l = local ? Date.parse(local) : NaN;
  if (Number.isFinite(l) && l >= Math.min(t, cap)) return local;
  return inc;
}

/**
 * Activity-only merge for a sender who may not change the channel structure
 * (`spaceSyncSenderMay(..., 'channels')` false): no channel is added and no
 * ACL field changes — only `lastMessageTime` of channels this device already
 * holds moves forward.
 */
export function mergeChannelActivityOnly(local: SpaceChannel[] | undefined, remote: readonly { id?: unknown; lastMessageTime?: unknown }[] | undefined, nowMs: number = Date.now()): SpaceChannel[] {
  const localCh = local ?? [];
  if (!remote || remote.length === 0) return localCh;
  const inc = new Map<string, unknown>();
  for (const r of remote) if (r && typeof r.id === "string") inc.set(r.id, r.lastMessageTime);
  return localCh.map(c => {
    if (!inc.has(c.id)) return c;
    const next = laterChannelActivity(c.lastMessageTime, inc.get(c.id), nowMs);
    return next === c.lastMessageTime ? c : { ...c, lastMessageTime: next };
  });
}

/** Same as `mergeChannelActivityOnly` for the channels inside rooms this device already holds. */
export function mergeRoomChannelActivityOnly(local: Room[] | undefined, remote: readonly { id?: unknown; channels?: unknown }[] | undefined, nowMs: number = Date.now()): Room[] {
  const localRooms = local ?? [];
  if (!remote || remote.length === 0) return localRooms;
  const inc = new Map<string, readonly { id?: unknown; lastMessageTime?: unknown }[]>();
  for (const r of remote) if (r && typeof r.id === "string" && Array.isArray(r.channels)) inc.set(r.id, r.channels);
  return localRooms.map(room => {
    const rc = inc.get(room.id);
    if (!rc) return room;
    return { ...room, channels: mergeChannelActivityOnly(room.channels, rc, nowMs) };
  });
}

/**
 * 237g: Union-Merge eingehender Räume in die lokale Raum-Liste (per `id`).
 * Vereint die bislang in use-inbox-listener.ts inline gepflegte Logik und ersetzt
 * im Meta-WS-Pfad (SpacesScreen) das frühere „lokalen Stand behalten, Remote
 * ignorieren". Bei gemeinsamer id: jüngerer `createdAt` gewinnt die Raum-Felder,
 * `memberIds` werden vereinigt, verschachtelte Kanäle per `mergeSpaceChannels`
 * vereinigt (ein gefilterter Remote-Raum darf nie lokale Kanäle wegnehmen).
 * Lösch-Tombstones propagieren NICHT (bewusst, siehe `mergeSpaceChannels`).
 */
/**
 * 2949r: the room's cloud folder as its own last-writer-wins field. The newer
 * `cloudFolderSetAt` wins — an unset (no folder) as well, which before never
 * reached anyone (an absent field kept the old value). Equal stamps: the larger
 * folder id, so every device ends on the same value. A stamp more than five
 * minutes ahead counts as now. Without stamps on either side: the old rule.
 */
function mergeRoomCloudFolder(localSr: Room, rSr: Room): Pick<Room, 'cloudFolderId' | 'cloudFolderSetAt'> {
  const at = (r: Room): number => {
    const t = r.cloudFolderSetAt ? Date.parse(r.cloudFolderSetAt) : NaN;
    return Number.isFinite(t) ? Math.min(t, Date.now() + 5 * 60 * 1000) : -1;
  };
  const l = at(localSr);
  const r = at(rSr);
  if (l < 0 && r < 0) return { cloudFolderId: rSr.cloudFolderId ?? localSr.cloudFolderId, cloudFolderSetAt: undefined };
  const takeRemote = r > l || (r === l && (rSr.cloudFolderId ?? '') > (localSr.cloudFolderId ?? ''));
  const src = takeRemote ? rSr : localSr;
  return { cloudFolderId: src.cloudFolderId || undefined, cloudFolderSetAt: src.cloudFolderSetAt };
}

export function mergeSpaceRooms(local: Room[] | undefined, remote: Room[] | undefined): Room[] {
  const localRooms = local ?? [];
  if (!remote || remote.length === 0) return localRooms;
  const merged = [...localRooms];
  for (const rSr of remote) {
    const li = merged.findIndex(s => s.id === rSr.id);
    if (li >= 0) {
      const localSr = merged[li];
      const useRemote = !localSr.createdAt || rSr.createdAt > localSr.createdAt;
      const unionMembers = Array.from(new Set([...(localSr.memberIds ?? []), ...(rSr.memberIds ?? [])]));
      const channels = mergeSpaceChannels(localSr.channels, rSr.channels);
      // 524bx: die Raum-Wolke-Zuordnung (`cloudFolderId`) konvergiert unabhängig
      // vom `createdAt`-LWW (wie memberIds/channels) — ein eingehender Wert gewinnt,
      // sonst bleibt der lokale. So erreicht eine vom Gründer frisch gesetzte
      // Zuordnung auch Mitglieder, deren Raum-Kopie nicht älter ist. Best-effort
      // (keine Per-Feld-Zeitstempel); die kanonische Wahrheit hält ohnehin das
      // Brücken-Gerät lokal (Durchsetzung in space-room-cloud.ts).
      const { cloudFolderId, cloudFolderSetAt } = mergeRoomCloudFolder(localSr, rSr);
      merged[li] = { ...(useRemote ? rSr : localSr), memberIds: unionMembers, channels, cloudFolderId, cloudFolderSetAt };
    } else {
      merged.push(rSr);
    }
  }
  return merged;
}

/**
 * 1274 — DIE POSITIVLISTE: was ein NICHT-MITGLIED aus dem Hausstand bekommen darf.
 *
 * Die Empfänger-Filter darüber (`filterMembersForRecipient`,
 * `filterPostsForRecipient`, `filterChannelsForRecipient`,
 * `filterRoomsForRecipient`, `filterReportsForRecipient`) beantworten je EINE
 * Frage: wer darf DIESE Liste sehen. Alles, wofür es keinen solchen Filter gab,
 * fuhr bis hierher ungeprüft mit — der Stundenplan samt Klarnamen der Lehrkraft,
 * die Kind-Konfigs mit OGS-Zeiten und Bus-Ankunft, die Ferien, die ganze
 * Erbfolge, die Rechte-Matrix, die Zahlungslage. Wer eine Haus-Kennung erriet
 * oder noch kannte, bekam das auf Anfrage zugestellt, versiegelt an ihn selbst —
 * er konnte es also lesen. Beim Stundenplan und den Kind-Zeiten hört das beim
 * Datenschutz auf und fängt beim Kinderschutz an (R1/R2): dort steht, wann ein
 * bestimmtes Kind am Bus steht.
 *
 * WARUM POSITIVLISTE UND KEINE SPERRLISTE. Eine Sperrliste schützt nur die
 * Felder, an die jemand beim Schreiben gedacht hat. Das nächste Feld im Payload
 * — und es kommt eines — wäre wieder offen, und zwar leise: genau so ist dieser
 * Befund entstanden. Hier ist es umgekehrt. Was nicht in dieser Liste steht,
 * geht an einen Fremden NICHT hinaus, auch wenn es erst morgen erfunden wird.
 * Wer ein neues Feld für Gäste freigeben will, trägt es hier ein und begründet
 * es an dieser Stelle.
 *
 * WAS DRIN STEHT UND WARUM: das Schaufenster, das ein Haus ohnehin nach außen
 * zeigt. Im Kern genau die Felder, die der Server für ein gelistetes Haus im
 * Verzeichnis veröffentlicht (`public_spaces`: Name, Beschreibung, Schlagworte,
 * Gründer, FSK, Beitritts-Anforderung), dazu das Aussehen und die Inhalte, die
 * die Filter oben schon auf Gast-Niveau gekürzt haben (öffentliche
 * Kanäle/Beiträge/Räume; Roster, Grabsteine und Meldungen kommen dort als leere
 * Liste heraus und bleiben es).
 *
 * DIESE LISTE GILT NUR FÜR EIN GELISTETES HAUS. Das ist die Korrektur aus
 * Schritt J: Der Maßstab „steht ohnehin im Verzeichnis" trägt nur, solange das
 * Haus wirklich dort steht. Schaltet der Gründer auf privat, nimmt die App es
 * mit `unregisterPublicSpace` heraus — danach gibt der Server einem Fremden
 * NICHTS mehr, und dasselbe muss dann für dieses Gerät gelten. `private` ist
 * dabei die Vorgabe, das gelistete Haus der Sonderfall. Wer entscheidet, steht
 * in {@link syncPayloadForRecipient}; hier steht nur, WAS im gelisteten Fall
 * hinausgeht.
 *
 * WAS BEWUSST DRIN BLEIBT, obwohl „Nachweis" draufsteht: `fskGrant` und
 * `alIdGrant`. Beide tragen nur öffentliches Schlüssel-Material, den Wert und
 * die Unterschrift des Gründers — keine Person, und der Server veröffentlicht
 * `fsk`/`fsk_levels` und `al_id` für ein gelistetes Haus selbst mit. Ohne
 * `fskGrant` bliebe ein Gast-Gerät auf der strengsten Stufe 18 stehen und
 * zeigte für ein freigegebenes Kinder-Haus die falsche.
 *
 * WAS BEWUSST FEHLT, obwohl es harmlos aussieht: `visibility`. Ein privates
 * Haus, das einem Fremden sagt „ich bin privat", hat schon zu viel gesagt.
 *
 * Die Typ-Angabe `keyof SpaceSyncPayload` ist Absicht und keine Zierde: ein
 * Vertipper in der Liste wäre sonst ein stilles Loch (der Name träfe kein Feld,
 * das Feld ginge trotzdem nicht hinaus — oder umgekehrt). So ist er ein
 * Übersetzungsfehler. Nachgemessen: `joinIdentityRequirment` -> TS2820.
 */
const GUEST_SYNC_FIELDS: readonly (keyof SpaceSyncPayload)[] = [
  "space_id",
  // Schaufenster. Es geht NUR an ein gelistetes Haus hinaus (Entscheidung in
  // `syncPayloadForRecipient`) — dort veröffentlicht der Server dieselben
  // Angaben an jeden, und ein Ausstieg aus dem Verzeichnis nimmt sie zurück.
  "name", "description", "template", "color", "founderId", "tags",
  "appearance", "spaceImages",
  // Schon auf Gast-Niveau gefiltert (Roster/Grabsteine/Meldungen: leer).
  "members", "removedMembers", "channels", "posts", "rooms", "reports",
  // Welche Teile das Haus überhaupt hat, und ob auf Öffentliches reagiert werden
  // darf — sonst zeigte das Gast-Gerät Teile, die es nicht gibt, und eine
  // eingeschaltete Beschränkung fiele beim Fehlen auf „erlaubt" zurück.
  "features", "restrictReactions",
  // Altersfreigabe: ohne sie bleibt der Gast auf der strengsten Stufe stehen.
  "fsk", "fskLevels", "fskGrant",
  // Die öffentliche Kennung des Hauses (nur mit Unterschrift lesbar).
  "alIdGrant",
  // Was der Gründer für den Beitritt verlangt — diese Angabe ist für den
  // Anfragenden gemacht, VOR dem Beitritt.
  "joinIdentityRequirement",
];

/**
 * 1274: Den fertigen Payload auf die Gast-Positivliste eindampfen.
 *
 * Bewusst NACH dem Bauen und nicht als zweiter Bauplan: es gibt genau EINE
 * Stelle, die den Hausstand zusammenstellt, und diese Funktion nimmt wieder weg.
 * Ein zweiter Bauplan wäre die nächste Stelle, die beim Hinzufügen eines Feldes
 * vergessen wird — davon hat dieser Weg schon eine (der handgebaute Antwort-Pfad
 * in `use-inbox-listener.ts`, der genau deshalb ebenfalls hier durchläuft).
 */
export function guestSyncPayload(full: SpaceSyncPayload): SpaceSyncPayload {
  const src = full as unknown as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of GUEST_SYNC_FIELDS) {
    if (src[key] !== undefined) out[key] = src[key];
  }
  // `customRoles` ist Pflichtfeld der Wire-Form, die Rollen-Struktur des Hauses
  // aber nichts für einen Fremden. Leer heißt hier „keine Aussage": ohne den
  // signierten `roleMatrix`-Nachweis — der nicht mitgeht — behält der Empfänger
  // ohnehin seine lokale Matrix (`resolveIncomingRoleMatrix`, fail-closed).
  // Dieselbe Semantik wie beim leeren Roster.
  out.customRoles = [];
  // Die Versions-Meta MUSS mit: ohne sie überspringt der Empfänger die
  // LWW-Prüfung und ein alter Stand überschreibt bedingungslos einen frischeren
  // (200b). Der NAME des letzten Änderers gehört aber zum Roster und nicht in
  // eine Fremd-Antwort — für die Reihenfolge zählt er nicht (`resolveConflict`
  // liest nur version/role/at), also fährt er leer mit.
  if (full.versionMeta) out.versionMeta = { ...full.versionMeta, lastChangedBy: "" };
  return out as unknown as SpaceSyncPayload;
}

/**
 * 1274 (Schritt J): Steht dieses Haus im öffentlichen Verzeichnis?
 *
 * `private` ist die Vorgabe (`space.visibility ?? "private"` — so liest es die
 * ganze Datei), das gelistete Haus ist der Sonderfall. Der Wert ist derselbe,
 * an dem `registerPublicSpace`/`unregisterPublicSpace` und der
 * Verzeichnis-Heartbeat hängen: was hier `true` sagt, hat der Server auch.
 *
 * Ein Mitglied, das per Gossip antwortet, kann eine veraltete Fassung dieses
 * Werts halten (der Gründer hat gerade auf privat geschaltet, der Sync ist noch
 * unterwegs). Das ist ein Nachlauf von einem Sync-Umlauf, kein offenes Tor: der
 * Wert reist im Voll-Sync mit und richtet sich von selbst. Ein Fremder kann ihn
 * nicht setzen — er bekommt `visibility` gar nicht erst (Positivliste).
 */
export function spaceIsListed(space: Pick<Space, "visibility">): boolean {
  return (space.visibility ?? "private") === "public";
}

/**
 * 1274 — DIE EINE STELLE, an der entschieden wird, was dieses Gerät über ein
 * Haus verlässt. Drei Fälle, in dieser Reihenfolge:
 *
 * 1. **Mitglied** (auch ein Geschwister-Gerät, `isSpaceMemberDevice`) → alles.
 * 2. **Nicht-Mitglied, Haus gelistet** → die Gast-Positivliste
 *    ({@link GUEST_SYNC_FIELDS}). Der Server gibt für ein gelistetes Haus
 *    dieselben Angaben an jeden heraus, der danach fragt.
 * 3. **Nicht-Mitglied, Haus NICHT gelistet** → `null`, es geht nichts hinaus.
 *
 * WARUM FALL 3 (Schritt J). Bis hierher hing die Auslieferung an „kennt die
 * Haus-Kennung und hat eine Leitung" — ein Zustand, den der Gründer nicht
 * zurücknehmen kann. Wer einmal drin war und freiwillig ging, bekam damit
 * dauerhaft den AKTUELLEN Stand des Schaufensters: Umbenennungen, neue
 * Beschreibung, neue öffentliche Kanäle und Räume, Jahre nach dem Weggang. Der
 * Knopf daneben verspricht wörtlich „Nicht zu finden — Beitritt nur per
 * Einladung"; ein Schalter, der das Finden verbietet, während das Gerät weiter
 * ausliefert, ist kein Schutz (**S12**), und ein Widerruf, der beim Server
 * wirkt und hier nicht, ist keiner (**R6**).
 *
 * Jetzt hängt sie an der Verzeichnis-Listung — und die ist ein Schalter, den
 * der Gründer selbst umlegt. Ab dem nächsten Sync-Umlauf schweigt jedes
 * Mitglieds-Gerät.
 *
 * WARUM DAS DEN BEITRITT NICHT BESCHÄDIGT (nachgesehen, nicht vermutet). Der
 * Beitritt über Einladung, Kurzcode und QR legt das Haus NICHT vorab lokal an:
 * `redeemInviteCode` öffnet den Beitritts-Dialog (`openJoinDialog`) und schickt
 * eine Anfrage; erst die Zusage des Gründers legt das Haus an
 * (`join_response` → `approve`), und da steht der Beitretende bereits im Roster
 * — er bekommt also den VOLLEN Stand, nie diesen hier. Haus-Name und Gründer
 * reisen dabei in der Einladung selbst mit (mit dem Kurzcode versiegelt), nicht
 * im Sync. Was ein Nicht-Mitglied vor der Aufnahme braucht, steht damit alles
 * schon vor ihm.
 *
 * WAS ES KOSTET, offen gesagt: Die zwei ALTEN Selbst-Beitritte — ein
 * Base64-`space-invite` (die App stellt seit dem Kurzcode keinen mehr aus) und
 * ein Registry-Code ohne `founderId` — legen das Haus ohne Zusage lokal an und
 * füllten es aus genau dieser Antwort. Bei einem gelisteten Haus tun sie das
 * weiter. Bei einem nicht gelisteten bleibt ihr Haus auf dem Stand, den die
 * Einladung trug (Name, Beschreibung, Vorlage, Gründer), auf Stufe 18 und ohne
 * Kanäle. Das ist der Preis dafür, dass ein Widerruf ankommt: eine Einladung
 * ohne Zusage ist nichts, was der Gründer je zurücknehmen könnte.
 */
export function syncPayloadForRecipient(
  full: SpaceSyncPayload,
  space: Pick<Space, "members" | "visibility">,
  recipientId: string | undefined,
): SpaceSyncPayload | null {
  // Ohne `recipientId` gibt es überhaupt keinen Nachweis von Mitgliedschaft,
  // also gilt der Fremd-Fall: fail-closed, derselbe Maßstab wie in
  // `filterMembersForRecipient`.
  if (isSpaceMemberDevice(space.members, recipientId)) return full;
  if (!spaceIsListed(space)) return null;
  return guestSyncPayload(full);
}

/**
 * 1291: Das Pre-Key-Bündel, das für DIESEN Roster-Eintrag hinausgeht.
 *
 * Zwei Quellen, und die Unterscheidung ist der ganze Witz:
 *  • der EIGENE Eintrag bekommt den frischen Stand aus dem Spiegel (454k). Er
 *    liegt bewusst nicht im gespeicherten Roster — sonst ginge nach jeder
 *    Rotation (7 Tage) eine alte Abschrift hinaus, und jede Rotation müsste in
 *    jedes Haus geschrieben werden.
 *  • jeder ANDERE Eintrag bekommt, was dieses Gerät geprüft übernommen hat
 *    (`space-member-bundles.ts`). Weitergereicht wird also nur Geprüftes; ein
 *    eingehendes Bündel wird im Merge abgeschnitten und kommt gar nicht erst
 *    ungeprüft in den Roster, aus dem hier gelesen wird.
 *
 * Fehlt beides, bleibt das Feld weg — ein Empfänger ohne Bündel wartet wie
 * bisher auf die Meta-Leitung.
 */
export function memberBundleField(
  m: Pick<SpaceMember, "deviceId" | "signalBundle" | "memberDevices" | "deviceBundles">,
): { signalBundle?: SpaceMemberBundle; deviceBundles?: Record<string, SpaceMemberBundle> } {
  const devices = deviceBundlesField(m);
  // 3301 (H1/H2): my entry — under the page's identity or a FURTHER one (a
  // profile in this Haus) — carries the bundle of exactly that identity's own
  // Signal store; the page's bundle never stands under a profile's name.
  const me = ownIdentityForDevice(m.deviceId);
  if (me) {
    const own = ownBundleOffer(me, loadLocalSignalBundle(m.deviceId));
    return { ...(own ? { signalBundle: own } : {}), ...devices };
  }
  return { ...(m.signalBundle ? { signalBundle: m.signalBundle } : {}), ...devices };
}

/** 3510bh: at most this many other-device bundles per member entry. */
export const MAX_DEVICE_BUNDLES = 16;

/**
 * 3510bh: the bundles of the entry's other devices. An entry of this account —
 * this device's own, or the one whose proof lists this device — gets them
 * fresh: this device's from the mirror, every sibling's from the account
 * roster, which learned them checked (3305). Any other entry passes on what
 * arrived checked. Only devices the proof lists, never more than
 * {@link MAX_DEVICE_BUNDLES}.
 */
function deviceBundlesField(
  m: Pick<SpaceMember, "deviceId" | "memberDevices" | "deviceBundles">,
): { deviceBundles?: Record<string, SpaceMemberBundle> } {
  const listed = (m.memberDevices?.devices ?? [])
    .map((d) => d?.deviceId)
    .filter((id): id is string => typeof id === "string" && !!id && id !== m.deviceId)
    .slice(0, MAX_DEVICE_BUNDLES);
  if (!listed.length) return {};
  const me = loadIdentity();
  const out: Record<string, SpaceMemberBundle> = {};
  if (me?.deviceId && (m.deviceId === me.deviceId || listed.includes(me.deviceId))) {
    const roster = new Map(getAccountRoster().map((d) => [d.deviceId, d]));
    for (const id of listed) {
      if (id === me.deviceId) {
        const own = ownBundleOffer(me, loadLocalSignalBundle(id));
        if (own) out[id] = own;
        continue;
      }
      const d = roster.get(id);
      if (d?.signalBundle && d.publicKeyJwk) out[id] = { publicKeyJwk: d.publicKeyJwk, bundle: d.signalBundle };
    }
  } else {
    for (const id of listed) {
      const offer = m.deviceBundles?.[id];
      if (offer) out[id] = offer;
    }
  }
  return Object.keys(out).length ? { deviceBundles: out } : {};
}

/**
 * Baut den Hausstand für einen Empfänger — und entscheidet am Ende über
 * {@link syncPayloadForRecipient}, wie viel davon hinausgeht.
 *
 * `null` heißt: an diesen Empfänger geht NICHTS. Der Rückgabetyp ist Absicht
 * und keine Bequemlichkeit — er zwingt jede Sende-Stelle, den Fall zu
 * behandeln, statt ihn zu übersehen. Eine neue Stelle, die das Schweigen
 * vergisst, übersetzt nicht.
 */
export function buildSyncPayload(space: Space, recipientId?: string): SpaceSyncPayload | null {
  // 814: Bild-Bytes reisen NICHT mehr inline im Sync. Ein Bild-Icon liegt
  // AES-GCM-verschlüsselt im Objekt-Speicher, der Sync trägt nur die Ref
  // (spaceImages, s.u.); die Custom-Emojis reisen als EIN verschlüsseltes
  // Bündel-Objekt. Inline bleiben nur die winzigen Nicht-Bild-Anteile:
  // Emoji-Icon + Banner-Farbe. Vorher trug ein Alltags-Haus (Icon + 5
  // Emojis) ~110 KB Base64 in JEDEM Sync an JEDEN Empfänger.
  const appearance = loadAppearance(space.id);
  const inlineAppearance: SpaceAppearance = {};
  if (appearance.icon?.type === "emoji") inlineAppearance.icon = appearance.icon;
  if (appearance.banner) inlineAppearance.banner = appearance.banner;
  // Schriftfarbe reist inline wie die Banner-Farbe — ein Wort, keine Bytes.
  if (appearance.textColor) inlineAppearance.textColor = appearance.textColor;
  // Haus-Look (0.1.54) ebenso — zwei Wörter. Ohne diese Zeile käme der Look
  // eines Hauses ohne Icon/Banner/Schriftfarbe bei niemandem an.
  if (appearance.look) inlineAppearance.look = appearance.look;
  const imageRefs = loadSpaceImageRefs(space.id);
  const spaceImages = (imageRefs.icon || imageRefs.emojiBundle)
    ? { icon: imageRefs.icon, emojiBundle: imageRefs.emojiBundle }
    : undefined;
  const childAudience = localChildDataAudience(space);
  const full: SpaceSyncPayload = {
    space_id: space.id,
    name: space.name,
    description: space.description,
    template: space.template,
    color: space.color,
    founderId: space.founderId,
    // 187i: `roles` (Multi-Role-Liste) mit-syncen, sonst sieht das Zielgerät nur
    // die abgeleitete Primär-`role` und verliert Zweit-/Dritt-Rollen still.
    // Alt-Clients ignorieren das Feld und nutzen weiter `role`.
    // Der Klarnamen-Roster geht nur an Empfänger, die selbst Mitglied sind
    // (filterMembersForRecipient) — ein fremder Anfrager mit bekannter Raum-ID
    // bekommt eine leere Liste.
    // 1172c: `rewardAwards` mitschicken — sonst bleibt die Belohnungs-Bilanz auf
    // dem Gerät liegen, das die Aufgabe abgehakt hat, und der Verwalter sieht 0.
    // `updatedAt` (LWW-Anker) mitschicken, sonst zählt jeder Eintrag beim
    // Empfänger als ältester Stand und verliert jeden Roster-Vergleich.
    // 1221: `memberDevices` (konto-signierte Geräte-Liste je Mitglied) reist im
    // Roster mit — sie ist der Weg, auf dem ein Haus die eigenen Geräte erreicht.
    // Der Empfänger prüft sie, bevor er sie übernimmt (space-member-devices.ts);
    // ein Alt-Gerät überliest das Feld und verhält sich wie vorher.
    // 863: `roleGrant` (Gründer-signierter Rollen-Nachweis) mit-syncen, sonst
    // könnte der Empfänger die Rollen nicht autorisieren und würde sie
    // grandfathern/auf guest kappen. Nur an Mitglieder (wie der Roster).
    // `lastSeen` (Lebenszeichen „zuletzt hier") reist mit dem Roster mit — es
    // löst KEINEN eigenen Sync aus, sondern fährt in dem mit, der ohnehin
    // fährt. So bleibt ein großes Haus bei linearem Verkehr statt sich mit
    // Heartbeats selbst zuzufunken.
    // 880: `wake`/`wakeAt` (Weck-Wunsch je Mitglied) reisen genauso beiläufig
    // mit. Sie sind die EINZIGE Quelle, aus der ein Absender lesen kann, wen er
    // bei geschlossener App wecken darf — fehlen sie im Roster, fällt jedes
    // Mitglied für den Empfänger auf den Standard zurück und ein „Stumm" wäre
    // nach dem nächsten Sync wieder wirkungslos.
    // `alId`/`alIdAt` (öffentliche Kennung je Mitglied) reisen ebenso mit. Der
    // Roster ist der EINZIGE Weg, auf dem sie ankommen darf: den Server danach
    // zu fragen verriete ihm, wer sich für wen interessiert (S2).
    // 3404: a member's reward ledger only to that member and its known
    // guardians (`mayReceiveChildData`) — not the day-by-day record of every
    // child to every member. The receiver unites ledgers, so leaving it out
    // removes nothing there.
    members: filterMembersForRecipient(space.members, recipientId).map(m => ({ deviceId: m.deviceId, displayName: m.displayName, role: m.role, roles: memberRoleList(m), joinedAt: m.joinedAt, ...(m.updatedAt ? { updatedAt: m.updatedAt } : {}), ...(m.lastSeen ? { lastSeen: m.lastSeen } : {}), ...(m.wake && m.wakeAt ? { wake: m.wake, wakeAt: m.wakeAt } : {}), ...(m.alId && m.alIdAt ? { alId: m.alId, alIdAt: m.alIdAt } : {}), ...(m.displayNameAt ? { displayNameAt: m.displayNameAt } : {}), ...(m.rewardAwards?.length && mayReceiveChildData(m.deviceId, recipientId, childAudience) ? { rewardAwards: m.rewardAwards } : {}), ...(m.roleGrant ? { roleGrant: m.roleGrant } : {}), ...(m.memberDevices ? { memberDevices: m.memberDevices } : {}), ...memberBundleField(m) })),
    // Entfernungs-Tombstones — IMMER als Array (auch leer): die Feld-Anwesenheit
    // sagt dem Empfänger „dieser Sender spricht Tombstones", erst dann darf er
    // vom Ersetzen auf den Union-Merge umschalten (`mergeSpaceRoster`). Wie der
    // Roster nur an Mitglieder — ein Fremder bekommt auch keine Entfernungs-
    // Historie (leere Liste löst beim Empfänger wegen des Leer-Roster-Guards
    // nichts aus).
    removedMembers: isSpaceMemberDevice(space.members, recipientId)
      ? (space.removedMembers ?? [])
      : [],
    // 237g: Pro Empfänger auf die Kanäle filtern, die seine Rolle sehen darf
    // (canSeeChannel) — die Struktur nicht-öffentlicher Kanäle darf nicht auf
    // Geräten landen, die sie laut Rolle nicht sehen (Gast → nur global/public).
    // Merge beim Empfänger via `mergeSpaceChannels` (Union per id).
    // House channels carry `excludedMemberIds` like room channels do: the
    // sender-key fan-out (`sender-key-distribution.ts`) reads it locally on
    // every device, so a list that only lived on one device left the others
    // distributing keys to the excluded member.
    channels: filterChannelsForRecipient(space.channels, recipientId, space.members).map(ch => ({ id: ch.id, spaceId: ch.spaceId, name: ch.name, isGlobal: ch.isGlobal, readRoles: ch.readRoles, writeRoles: ch.writeRoles, public: ch.public, excludedMemberIds: ch.excludedMemberIds, lastMessageTime: ch.lastMessageTime, createdAt: ch.createdAt })),
    customRoles: space.customRoles,
    // 925: Der Nachweis über die Rechte-Matrix reist MIT ihr — ohne ihn nimmt
    // kein Empfänger eine geänderte Matrix mehr an (er behielte die lokale).
    // Geht an alle Empfänger, die auch die Matrix bekommen: er enthält nur
    // öffentliches Schlüssel-Material + Signatur, nichts Zusätzliches.
    roleMatrix: space.roleMatrix,
    // 1107: Der Nachweis über die AL-H-ID reist mit — und ZWAR NUR ER. Ein
    // ungedecktes `alId`-Feld gibt es im Payload bewusst nicht: der Empfänger
    // soll gar keinen Wert vorfinden, den er ohne Unterschrift anzeigen könnte
    // (fail-closed). Er enthält nur öffentliches Schlüssel-Material, die Kennung
    // und die Unterschrift des Gründers — geht darum an jeden Empfänger, der
    // ohnehin einen Sync bekommt.
    alIdGrant: space.alIdGrant,
    // Aufgabe 213b: Posts (News/Ankündigungen/Events) mit-syncen, sonst sieht
    // jedes Mitglied nur selbst erstellte Beiträge. Merge beim Empfänger via
    // `mergeSpacePosts` (Union per id, Sammel-Felder vereinigt).
    // 237e: Pro Empfänger auf das filtern, was seine Rolle sehen darf
    // (canSeeContent) — nicht-öffentliche Beiträge (voller Text) dürfen nicht auf
    // Geräten landen, die sie laut Rolle nicht sehen (Gast → nur public).
    posts: filterPostsForRecipient(space.posts, recipientId, space.members),
    // 245b: parentRoomId + orgVisibility mit-syncen (wie der Antwort-Pfad in
    // use-inbox-listener.ts:892). Ohne parentRoomId rutschen verschachtelte
    // Räume beim Empfänger auf die Wurzel (Organigramm-Baum flach); ohne
    // orgVisibility fällt der Wert auf Default 'house_members' und ein als
    // 'none'/'room_members' verborgener Raum wird als Knoten sichtbar.
    // 187j: visibleRoles (Raum-Sichtbarkeit über Rolle) analog moderatorId/orgVisibility mit-syncen.
    // 237g: Pro Empfänger auf die sichtbaren Räume filtern (filterRoomsForRecipient,
    // gleiche Sicht wie das Organigramm), inkl. der darin sichtbaren Kanäle. Merge
    // beim Empfänger via `mergeSpaceRooms` (Union per id).
    rooms: filterRoomsForRecipient(space.rooms, recipientId, space.members, space.founderId).map(sr => ({ id: sr.id, spaceId: sr.spaceId, name: sr.name, creatorId: sr.creatorId, moderatorId: sr.moderatorId, memberIds: sr.memberIds, parentRoomId: sr.parentRoomId, orgVisibility: sr.orgVisibility, visibleRoles: sr.visibleRoles, cloudFolderId: sr.cloudFolderId, cloudFolderSetAt: sr.cloudFolderSetAt, channels: sr.channels.map(ch => ({ id: ch.id, spaceId: ch.spaceId, name: ch.name, isGlobal: ch.isGlobal, readRoles: ch.readRoles, writeRoles: ch.writeRoles, public: ch.public, excludedMemberIds: ch.excludedMemberIds, lastMessageTime: ch.lastMessageTime, createdAt: ch.createdAt })), createdAt: sr.createdAt })),
    tags: space.tags ?? [],
    visibility: space.visibility,
    appearance: (inlineAppearance.icon || inlineAppearance.banner || inlineAppearance.textColor || inlineAppearance.look) ? inlineAppearance : undefined,
    // 814: Refs auf die verschlüsselten Haus-Bilder im Objekt-Speicher
    // (Icon + Emoji-Bündel) — der Empfänger lädt die Bytes einmal nach
    // (ensureSpaceImagesLoaded) und hält sie in seinen lokalen Stores.
    spaceImages,
    paidUntil: space.paidUntil ?? null,
    autoRenew: space.autoRenew ?? true,
    payStatus: space.payStatus,
    // Aufgabe 1170a: Features ins Sync-Payload. Fallback all-on, falls das
    // Space-Objekt im Speicher noch kein features-Feld hat (z.B. direkt nach
    // Migration in einem anderen Tab).
    features: space.features ?? { ...ALL_FEATURES_ON },
    // 213g: Reagieren-Beschränkung mit-syncen, sonst greift sie nur auf dem
    // Gerät des Gründers und Mitglieder sähen weiter alle Reaktions-Knöpfe.
    restrictReactions: space.restrictReactions ?? false,
    // 1258d: FSK-Stufe des Raums mit-synchronisieren, damit Mitglieder den
    // tatsächlichen Wert sehen statt dem Bestands-Default 18.
    // 1140: dazu die ganze Menge — sie ist die Wahrheit, `fsk` nur ihre
    // Untergrenze. Der Gründer ist der Einzige, der sie vom Server bekommt
    // (Anker), also reist sie von ihm zu den Mitgliedern. Nur mitschicken, wenn
    // er sie hat: ein `[18]` aus einer Ableitung würde beim Mitglied eine echte,
    // per Sync schon angekommene Menge überschreiben.
    // 1151: Beide Felder sind seither UNGEDECKT — ein neuer Empfänger liest sie
    // gar nicht mehr, für ihn zählt allein `fskGrant`. Sie bleiben im Payload
    // stehen, weil Alt-Empfänger nur sie kennen: sie wegzulassen nähme denen die
    // echte Stufe, ohne irgendwem Schutz zu geben (ein Angreifer schickt sie
    // ohnehin, was auch immer wir hier tun).
    fsk: space.fsk ?? 18,
    ...(space.fskLevels ? { fskLevels: space.fskLevels } : {}),
    // 1151: Der Nachweis über die Stufen-Menge reist mit — DAS ist der Weg, auf
    // dem die Stufe seither zu den Mitgliedern kommt. Er enthält nur öffentliches
    // Schlüssel-Material, die Menge und die Unterschrift des Gründers; er geht
    // darum an jeden Empfänger, der ohnehin einen Sync bekommt. Ohne ihn behält
    // der Empfänger seinen lokalen Stand (fail-closed).
    fskGrant: space.fskGrant,
    // Aufgabe 415: Beitritts-Anforderung mit-syncen, damit alle Geräte des
    // Gründers (und spätere Erben) dieselbe Regel halten. Fehlend → 'displayName'.
    joinIdentityRequirement: space.joinIdentityRequirement ?? 'displayName',
    // Aufgabe 1171b: Reports-Inbox des Raums. Lokaler „gesehen"-Status nicht
    // mitsenden — jeder Empfänger verwaltet seine eigene Sicht.
    // 238b: Meldungen sind vertraulich. NUR die Meldungen mitsenden, deren
    // Ziel-Rolle der Empfänger trägt — sonst lägen die Roh-Daten (Melder,
    // Vorschau, Notiz) auf den Geräten ALLER Mitglieder. Ohne `recipientId`
    // (z.B. unbekannter Kontext) gehen sicherheitshalber keine Meldungen raus.
    reports: filterReportsForRecipient(space.reports, recipientId, space.members),
    // 814: `customEmojis` (inline-Base64) entfällt im Sende-Pfad — die Emojis
    // reisen als verschlüsseltes Bündel-Objekt (spaceImages.emojiBundle, oben).
    // Der Empfangs-Pfad nimmt das Inline-Feld von Alt-Clients weiter an.
    // Aufgabe 1177: Aufgaben-Vorlagen mitschicken. Voll-Ersetzung beim
    // Empfänger über `versionMeta`-LWW (wie die Emojis).
    taskTemplates: loadTemplatesForSpace(space.id),
    // Aufgabe 214b: Stundenplan-Einträge (6.40) mitschicken, sonst sieht nur
    // die eintragende Lehrkraft den Plan. Voll-Ersetzung beim Empfänger über
    // `replaceTimetableForSpace` (LWW über `versionMeta` wie `taskTemplates`).
    timetableEntries: getEntriesBySpace(space.id),
    // Aufgabe 218c: Ferien/Schließtage + Kind-Konfigs (6.43/6.44/6.45)
    // mitschicken, sonst sieht nur der eintragende Moderator sie. Voll-
    // Ersetzung beim Empfänger über `replaceHolidaysForSpace` /
    // `replaceConfigsForSpace` (LWW über `versionMeta` wie timetableEntries).
    schoolHolidays: getHolidaysBySpace(space.id),
    // 3404: per recipient — see `filterChildConfigsForRecipient`.
    childScheduleConfigs: filterChildConfigsForRecipient(getConfigsBySpace(space.id), recipientId, childAudience),
    // Der Gründer-Heartbeat reist mit (er trägt den Roster).
    founderLastSeen: space.founderLastSeen,
    // Die Wahl „weitergeben oder auflösen" reist mit, damit sie auf allen
    // Geräten des Gründers gleich steht — gespiegelt wird sie von dort auf den
    // Server, der sie im Moment der Konto-Löschung anwendet.
    founderGoneAction: normalizeFounderGoneAction(space.founderGoneAction),
    // The attachment-storage pointer (non-secret folder id + provider chain)
    // travels to every member, otherwise only the device that set it could use
    // the direct path (Weg B). `null` = cleared, so a removal travels as well.
    // The receiver takes it only from founder/admin senders
    // (`spaceSyncSenderMay`). Not on the guest positive list: a stranger gets
    // nothing about the house's storage.
    attachmentCloudFolder: space.attachmentCloudFolder ?? null,
    // 863: Signierte manuelle Übergabe mitschicken (falls vorhanden), damit der
    // Empfänger einen `founderId`-Wechsel als berechtigt anerkennen kann.
    founderTransfer: space.founderTransfer,
    // 2957: the whole hand-over chain (the single `founderTransfer` above stays
    // for old clients). Not on the guest positive list — members only.
    ...(space.founderTransferChain?.length ? { founderTransferChain: space.founderTransferChain } : {}),
    // 2957: founder-signed folder restrictions (members only, like the chain).
    ...(space.folderSharePolicies?.length ? { folderSharePolicies: space.folderSharePolicies } : {}),
    // 3510am: the house grants of its nodes (members only, like the policies).
    ...(space.nodeGrants?.length ? { nodeGrants: space.nodeGrants } : {}),
    // 863f: Rollen-Vollmachten nur an MITGLIEDER (wie Roster/Tombstones) — ein
    // Fremder braucht die Haus-interne Rechte-Struktur nicht. Wichtig: IMMER die
    // volle Liste inkl. der Widerrufe, sonst wirkte ein Entzug beim Empfänger nicht.
    roleDelegations: (space.members ?? []).some(m => m.deviceId === recipientId)
      ? (space.roleDelegations ?? [])
      : [],
    // 200b: Versions-Meta in den Vollsync aufnehmen. Ohne diese überspringt der
    // Empfänger die LWW-Prüfung und ein alter Stand überschreibt bedingungslos
    // frischere Daten ('wer zuletzt ankommt' statt versionsbasiert).
    versionMeta: SpaceVersionStore.get(space.id),
  };
  // 1274: Die Entscheidung steht in EINER Funktion, nicht hier — der zweite,
  // von Hand gebaute Antwort-Pfad (`space_sync_request` in
  // use-inbox-listener.ts) ruft dieselbe auf. Zwei Bauplätze wären die nächste
  // Stelle, die beim nächsten Feld auseinanderläuft.
  return syncPayloadForRecipient(full, space, recipientId);
}

/**
 * Anzeigename eines Mitglieds im Space — plus die Auskunft, ob dahinter
 * überhaupt ein echter Name steckt.
 *
 * 216i (Aras-Entscheidung Schritt H): die separate Identitäts-Regel pro Raum
 * ist abgeschafft — Sichtbarkeit läuft allein über Rollen (wer einen Raum/Kanal
 * sieht, entscheidet `visibleRoles`/`readRoles`, nicht eine Namens-Maske). Der
 * Anzeigename ist daher schlicht der echte Name; eine Maskierung gibt es nicht
 * mehr.
 *
 * Support #89 (Forgejo): Der Roster-Eintrag trägt sehr oft KEINEN brauchbaren
 * Namen — ein frisch aufgenommenes Mitglied kommt mit `displayName === deviceId`
 * herein, weil `identity.displayName` bei namenloser Konto-Erstellung auf die
 * Geräte-ID zurückfällt und so durch die Beitritts-Anfrage reist (und weil der
 * Aufnahme-Pfad `req.user_name || req.user_id` schreibt). Der alte Fallback
 * `member.displayName || member.deviceId` schrieb diese rohe ID direkt ins
 * Namens-Feld der Mitgliederliste. Stattdessen greift jetzt dieselbe Kaskade wie
 * überall sonst in der App (439k/711, {@link resolveKnownMemberName}):
 * verknüpftes Kind → Kontakt → geteiltes Profil → Chat → AL-ID. Bleibt auch die
 * leer, gibt es `known: false` und den Platzhalter — die rohe Geräte-ID
 * erscheint NIE als Name.
 */
export function memberNameInfo(
  member: { deviceId: string; displayName?: string; alId?: string },
): { name: string; known: boolean } {
  const own = member.displayName?.trim();
  const cacheKey = `${member.deviceId}\u0000${own ?? ""}\u0000${member.alId ?? ""}`;
  const cached = takeCachedName(cacheKey);
  if (cached) return cached;
  // Mein eigener lokaler Spitzname steht vorn — auch im Haus (0.1.60: die
  // Kaskade gilt überall). Der Roster-Name ist der Schnappschuss des Mitglieds
  // und kommt gleich danach, genau wie ein `wireName` in `resolvePeerLabel`.
  // Beide stehen HINTER dem Merker: der Spitzname liest einen localStorage-Topf,
  // und die Kanal-Liste fragt pro Nachricht.
  const nick = localContactNickname(member.deviceId);
  if (nick) return putCachedName(cacheKey, { name: nick, known: true });
  // `isDeviceId` filtert den ID-als-Name-Fall.
  if (own && !isDeviceId(own)) return putCachedName(cacheKey, { name: own, known: true });
  // 3301 (H1): my own entry under a profile carries that profile's nickname.
  const ownAs = ownIdentityForDevice(member.deviceId);
  if (ownAs && ownAs.deviceId !== loadIdentity()?.deviceId) return putCachedName(cacheKey, { name: ownAs.displayName, known: true });
  const resolved = resolveKnownMemberName(member.deviceId, loadIdentity()?.deviceId ?? "");
  // Kennt die App den Menschen nirgends (kein Kontakt, kein geteiltes Profil,
  // kein Chat), ist die im Roster mitgereiste AL-ID die letzte lesbare Auskunft
  // vor dem Platzhalter — dieselbe Rolle, die `resolveKnownSenderName` der AL-ID
  // eines Kontakts gibt. Die rohe Geräte-ID tritt an KEINER Stelle an ihre
  // Stelle. Sie gehört MIT in den Merker-Schlüssel: sonst liefert der Merker
  // für dieselbe Geräte-ID mit und ohne Kennung dieselbe Antwort, und ein
  // Eintrag ohne Kennung erbte im selben Durchlauf die eines anderen Aufrufs.
  const best = resolved ?? (member.alId?.trim() || null);
  const info = best
    ? { name: best, known: true }
    : { name: i18n.t("menschen.unknownLabel"), known: false };
  return putCachedName(cacheKey, info);
}

/**
 * Merker für die Namens-Kaskade, gültig nur bis zum nächsten Microtask.
 *
 * Die Kaskade liest vier localStorage-Töpfe (verknüpfte Kinder, Kontakte,
 * geteilte Profile, Chats). Sie läuft nur für NAMENLOSE Einträge — aber dann in
 * Render-Schleifen: die Nachrichtenliste eines Haus-Kanals löst den Absender pro
 * Nachricht auf, bei 200 Nachrichten also 200-mal dieselbe Frage. Ein
 * Render-Durchlauf ist synchron, also teilen sich alle Aufrufe darin einen
 * Merker; danach ist er weg. Damit kann er nie veralten — ein geänderter Name
 * (Kontakt umbenannt, Profil angekommen) greift ab dem nächsten Durchlauf, ohne
 * dass hier irgendein Änderungs-Ereignis mitgeführt werden müsste.
 */
let nameCache: Map<string, { name: string; known: boolean }> | null = null;

function takeCachedName(key: string): { name: string; known: boolean } | undefined {
  return nameCache?.get(key);
}

function putCachedName(key: string, info: { name: string; known: boolean }) {
  if (!nameCache) {
    nameCache = new Map();
    queueMicrotask(() => { nameCache = null; });
  }
  nameCache.set(key, info);
  return info;
}

/** Anzeigename eines Mitglieds im Space — siehe {@link memberNameInfo}. */
export function memberDisplayName(member: { deviceId: string; displayName?: string }): string {
  return memberNameInfo(member).name;
}

/** YYYY-MM-DD — Tagesformat der Ledger-Einträge. */
const AWARD_DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Empfangs-Härtung für den Belohnungs-Ledger: nur wohlgeformte Einträge
 * übernehmen. Spiegelt die Regel, die `awardRoomTaskCompletion` beim Schreiben
 * anlegt (`Number.isFinite` + positiv) — ohne sie könnte ein kaputter oder
 * manipulierter Eintrag vom Peer die abgeleitete Bilanz zerstören: ein einziges
 * `points: -1000` zöge die Summe ins Negative, ein unförmiges `day` bräche die
 * Serien-Ableitung. Verworfen statt korrigiert, damit ein defekter Eintrag nicht
 * still als 0-Punkte-Award weiterlebt.
 */
function sanitizeRewardAwards(raw: unknown): RoomTaskAward[] {
  if (!Array.isArray(raw)) return [];
  const out: RoomTaskAward[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const { id, points, day } = item as Record<string, unknown>;
    if (typeof id !== "string" || !id) continue;
    if (typeof points !== "number" || !Number.isFinite(points) || points <= 0) continue;
    if (typeof day !== "string" || !AWARD_DAY_PATTERN.test(day)) continue;
    out.push({ id, points: Math.floor(points), day });
  }
  return out;
}

/**
 * Vereinigt zwei Belohnungs-Ledger über die Vorkommens-`id`.
 *
 * Append-only: ein Award, den eine Seite kennt, überlebt den Merge immer. Bei
 * gleicher `id` gewinnt der lokale Eintrag — dieselbe `id` beschreibt dasselbe
 * Vorkommen, die Punkte sind also identisch, und der Vergleich fällt weg. Damit
 * ist der Merge kommutativ und idempotent: jede Reihenfolge und jede
 * Wiederholung eingehender Syncs liefert denselben Stand.
 */
function mergeRewardAwards(
  existing: RoomTaskAward[] | undefined,
  incoming: RoomTaskAward[] | undefined,
): RoomTaskAward[] | undefined {
  const local = sanitizeRewardAwards(existing);
  const remote = sanitizeRewardAwards(incoming);
  if (!local.length) return remote.length ? remote : undefined;
  if (!remote.length) return local;
  const byId = new Map<string, RoomTaskAward>();
  for (const award of remote) byId.set(award.id, award);
  for (const award of local) byId.set(award.id, award);
  return [...byId.values()];
}

/**
 * Rettet NUR die Belohnungs-Ledger aus einem Sync, den das Versions-Gate als
 * Ganzes ablehnt. Basis bleibt die lokale Mitglieder-Liste — der abgelehnte
 * Stand darf nichts anderes anfassen. Liefert `changed: false`, wenn kein neuer
 * Award dabei war (dann nicht speichern).
 *
 * Warum am Gate vorbei: Das Gate ist Space-global und schützt ersetzte Felder
 * (Name, Farbe) vor einem Stale-Overwrite. Der Ledger wird nie ersetzt, sondern
 * vereinigt — ein „alter" Sync kann ihn nicht beschädigen, wohl aber Awards
 * tragen, die uns fehlen. Ohne diese Ausnahme bliebe der Ledger ausgerechnet im
 * Nebenläufigkeits-Fall stecken, für den er gebaut ist: Erledigen Kind und
 * Verwalter je eine Aufgabe, bumpen beide dieselbe Space-Version, und bei
 * Gleichstand entscheidet die Rolle (`resolveConflict`) — das Gerät des Kindes
 * (Gast/Mitglied) verlöre also systematisch gegen den Gründer, und der Award
 * des Kindes käme nie an.
 */
export function mergeRewardAwardsOnly(
  existing: SpaceMember[] | undefined,
  incoming: SpaceMember[] | undefined,
): { members: SpaceMember[]; changed: boolean } {
  const local = existing ?? [];
  if (!incoming?.length) return { members: local, changed: false };
  const incomingById = new Map(incoming.map(m => [m.deviceId, m]));
  let changed = false;
  const members = local.map(m => {
    const inc = incomingById.get(m.deviceId);
    const fresh = sanitizeRewardAwards(inc?.rewardAwards);
    if (!fresh.length) return m;
    const known = new Set((m.rewardAwards ?? []).map(a => a.id));
    if (fresh.every(a => known.has(a.id))) return m;
    changed = true;
    return { ...m, rewardAwards: mergeRewardAwards(m.rewardAwards, fresh) };
  });
  return { members, changed };
}

/**
 * ALT-SENDER-Pfad des Roster-Merges: Voll-Ersetzung durch den eingehenden
 * Stand. Gilt nur noch für Payloads OHNE `removedMembers`-Feld (Clients vor dem
 * Tombstone-Umbau) — dort ist Abwesenheit die einzige Form, eine Entfernung zu
 * transportieren, also muss der Empfänger ersetzen, sonst würde jeder Alt-Kick
 * unwirksam. Neue Payloads (Feld vorhanden, auch leer) laufen über
 * `mergeSpaceRoster` (Union + LWW + Tombstones), das den Kernfehler der
 * Ersetzung behebt: ein Mitglied, das der Sender schlicht noch nicht kennt,
 * fiel hier mitsamt Rollen und Belohnungs-Ledger aus dem Roster.
 *
 * 187i: `roles` konsistent auffüllen — trägt der eingehende Payload schon eine
 * Liste, gewinnt sie (Voll-Ersetzung wie der Rest des Mitglieds); fehlt sie
 * (Alt-Client schickt nur `role`), wird sie aus `role` abgeleitet, statt den
 * Mehrfach-Rollen-Stand still zu verlieren. `normalizeMemberRoles` leitet `role`
 * daraus neu ab.
 *
 * 1172c: Die Belohnungs-Bilanz ist von der Voll-Ersetzung AUSGENOMMEN — sie ist
 * das einzige Pro-Person-Feld am Mitglied, das nicht dem Sender gehört. Der
 * Ledger wird vereinigt (`mergeRewardAwards`), die lokalen Bestandsfelder
 * (`points`/`streak`/`lastTaskDoneDay`) bleiben unangetastet stehen. Ohne diese
 * Ausnahme löschte jeder eingehende Sync die Punkte jedes Kindes: der Sender
 * schickt die Felder nicht mit, und das Versions-Gate schützt nicht, weil ein
 * Award die Space-Version gar nicht erhöhte.
 */
export function mergeSpaceMembers(
  existing: SpaceMember[] | undefined,
  incoming: SpaceMember[] | undefined,
  opts?: RosterMergeOptions,
): SpaceMember[] {
  // Leerer Roster = kein Stand, nicht „Haus ohne Mitglieder": der Sende-Filter
  // (`filterMembersForRecipient`) liefert bewusst eine leere Liste an jeden, den
  // der Sender nicht als Mitglied führt — etwa weil er einen frischen Beitritt
  // noch nicht gesehen hat. Ohne diesen Guard löschte so ein Sync die komplette
  // lokale Mitgliederliste samt Belohnungs-Ledger. Ein Haus hat immer mindestens
  // den Gründer, ein legitimer Leer-Roster existiert also nicht.
  if (!incoming?.length) return existing ?? [];
  const localById = new Map((existing ?? []).map(m => [m.deviceId, m]));
  const wakeMay = wakeChangeGate(existing, opts);
  return incoming.map(inc => {
    const local = localById.get(inc.deviceId);
    // 3404: an old sender's `is_child` is dropped (see `sanitizeIncomingMember`).
    const { is_child: _wireChild, ...incNoChild } = inc as SpaceMember & { is_child?: unknown };
    void _wireChild;
    const normalized = normalizeMemberRoles(incNoChild as SpaceMember);
    // 2957: a wake choice the sender may not set for this member stays local.
    const wakeFromInc = wakeMay(inc.deviceId, local);
    if (!local) return wakeFromInc ? normalized : withWakeFields(normalized, {});
    return mergeSpaceMembersEntry(local, inc, normalized, wakeFromInc);
  });
}

/** One entry of {@link mergeSpaceMembers} (local entry present). `wakeFromInc`
 *  = may the incoming wake choice count (2957, {@link wakeChangeGate}). */
function mergeSpaceMembersEntry(
  local: SpaceMember,
  inc: SpaceMember,
  normalized: SpaceMember,
  wakeFromInc: boolean,
): SpaceMember {
  const rewardAwards = mergeRewardAwards(local.rewardAwards, inc.rewardAwards);
  // Lebenszeichen monoton statt ersetzt: ein Alt-Client kennt das Feld gar
  // nicht und schickt es nie mit — die Voll-Ersetzung löschte sonst bei jedem
  // seiner Syncs das „zuletzt hier" aller Mitglieder, und jedes aktive Haus
  // mit einem einzigen Alt-Gerät sähe dauerhaft verwaist aus.
  const lastSeen = maxIso(local.lastSeen, inc.lastSeen);
  // 880: Weck-Wunsch nach eigenem Stempel statt ersetzt — aus demselben Grund
  // wie das Lebenszeichen: ein Gerät, das das Feld noch nicht kennt, schickt es
  // nie mit und würde sonst bei jedem Sync die Wahl aller Mitglieder löschen.
  const wake = pickWakePref(local, wakeFromInc ? inc : undefined);
  // Die AL-ID ebenso nach eigenem Stempel statt ersetzt — sonst räumte ein
  // Alt-Client, der das Feld nicht kennt, mit jedem Sync die Kennungen ab und
  // die Mitgliederliste fiele auf „keine Kennung" zurück.
  const alId = pickMemberAlId(local, inc);
  const name = pickMemberName(local, inc); // 3301 (U1c)
  return {
    ...(wakeFromInc ? normalized : withWakeFields(normalized, {})),
    ...(lastSeen ? { lastSeen } : {}),
    ...wake,
    ...alId,
    ...name,
    ...(rewardAwards ? { rewardAwards } : {}),
    // Bestandsfelder sind strikt lokal (reisen nicht) — der eingehende Stand
    // hat dazu nichts zu sagen, also den lokalen durchreichen.
    points: local.points,
    streak: local.streak,
    lastTaskDoneDay: local.lastTaskDoneDay,
    // 1221: Der geprüfte Geräte-Beweis ist lokales Wissen — der eingehende
    // Stand trägt ihn nie (abgeschnitten in `sanitizeIncomingMember`), also
    // den lokalen durchreichen wie die Bestandsfelder.
    ...(local.memberDevices ? { memberDevices: local.memberDevices } : {}),
    // 1291: Das Pre-Key-Bündel ebenso — `computeBestMemberBundles` setzt den
    // geprüften Stand nach dem Merge wieder ein.
    ...(local.signalBundle ? { signalBundle: local.signalBundle } : {}),
    // 3510bh: and the bundles of the member's other devices.
    ...(local.deviceBundles ? { deviceBundles: local.deviceBundles } : {}),
  };
}

/**
 * 2957: Options of the roster merge. `wakeSenderDeviceId` = the AUTHENTICATED
 * sender of the sync (envelope sender, never a body field). When set (also as
 * `''` = unknown sender), a member's wake choice (`wake`/`wakeAt`) only changes
 * when the sender is that member (one of its devices) or the founder (one of
 * the founder's devices); otherwise the local value stays. Absent = the merge
 * as before (local callers, tests).
 */
export interface RosterMergeOptions {
  wakeSenderDeviceId?: string;
  /** The trusted (resolved) founder — never the body's `founderId`. */
  founderId?: string;
  /**
   * 3301 (U1b): founders a VERIFIED founder change of this very sync has
   * passed (`resolveIncomingFounderId` → `formerFounderIds`). Their local
   * founder role no longer shields them from a tombstone — a founder who
   * continued under another identity is tombstoned under the old id, and
   * without this his old entry stayed for good as an admin.
   */
  releasedFounderIds?: readonly string[];
}

/**
 * 2957: Who may change member X's wake choice in a sync. Before, the choice
 * merged last-writer-wins from ANY member — one member could mute another
 * member's wake-ups with a fresher stamp. Device sets come from the LOCAL
 * roster (verified device lists), never from the incoming entry.
 */
function wakeChangeGate(
  localMembers: readonly SpaceMember[] | undefined,
  opts: RosterMergeOptions | undefined,
): (memberId: string, local: SpaceMember | undefined) => boolean {
  if (!opts || opts.wakeSenderDeviceId === undefined) return () => true;
  const sender = opts.wakeSenderDeviceId;
  if (!sender) return () => false;
  const founderDevices = new Set<string>();
  if (opts.founderId) {
    founderDevices.add(opts.founderId);
    const fm = findSpaceMember(localMembers, opts.founderId);
    if (fm) for (const id of memberDeviceIds(fm)) founderDevices.add(id);
  }
  if (founderDevices.has(sender)) return () => true;
  return (memberId, local) => memberId === sender || (!!local && memberDeviceIds(local).includes(sender));
}

/** Replaces the wake fields of `m` by `wake` (`{}` = none) without writing
 *  `wake: undefined` into the record. */
function withWakeFields<M extends { wake?: SpaceWakePref; wakeAt?: string }>(
  m: M,
  wake: { wake?: SpaceWakePref; wakeAt?: string },
): M {
  const { wake: _w, wakeAt: _a, ...rest } = m;
  void _w; void _a;
  return { ...rest, ...wake } as M;
}

/** Obergrenze der Tombstone-Liste — Schutz vor Flutung durch manipulierte
 * Payloads. Bei Überlauf fliegen die ältesten Entfernungen zuerst: die haben
 * alle aktiven Geräte längst gesehen. */
export const MAX_REMOVED_MEMBERS = 500;

/** Toleranz für Geräte-Uhren-Versatz, bevor ein Zeitstempel als „aus der
 * Zukunft" gilt und gekappt wird. */
const CLOCK_SKEW_TOLERANCE_MS = 5 * 60 * 1000;

/**
 * LWW-Stempel eines Mitglieds-Eintrags (`updatedAt`). Entscheidet bei zwei
 * Ständen desselben Mitglieds, wessen Rollen/Name gewinnen. Fehlend/kaputt = 0
 * (ältester Stand) — Bestand ohne Stempel verhält sich wie vor dem Umbau.
 *
 * WICHTIG: NICHT für die Tombstone-Prüfung verwenden — dafür `memberJoinStamp`.
 * `updatedAt` bumpt bei JEDER Mutation (auch Rollenwechsel); ein Rollenwechsel
 * ist aber kein Re-Join und darf eine Entfernung nicht aufheben.
 */
function memberStamp(m: { updatedAt?: string }): number {
  return m.updatedAt ? (Date.parse(m.updatedAt) || 0) : 0;
}

/**
 * Re-Join-Anker eines Mitglieds (`joinedAt`) — der Zeitpunkt des (letzten)
 * Beitritts, gegen den ein Entfernungs-Tombstone geprüft wird: ein Mitglied
 * überlebt einen Tombstone nur, wenn es NACH der Entfernung wieder beigetreten
 * ist (`joinedAt > removedAt`). Anders als `memberStamp` (`updatedAt`) bleibt
 * `joinedAt` bei Rollenwechseln/Übergaben unberührt — nur ein echter (Re-)Beitritt
 * setzt ihn frisch. Fehlend = 0 (fail-closed: ein Tombstone entfernt das
 * Mitglied, bis ein Re-Join `joinedAt` setzt).
 */
function memberJoinStamp(m: { joinedAt?: string }): number {
  return m.joinedAt ? (Date.parse(m.joinedAt) || 0) : 0;
}

/** Der spätere zweier ISO-Zeitstempel (undefined-tolerant). Für den monotonen
 * Merge von `joinedAt`: der jüngste bekannte Beitritt gewinnt, unabhängig vom
 * `updatedAt`-LWW — sonst könnte ein späterer Rollenwechsel (höheres
 * `updatedAt`, aber altes `joinedAt`) einen frischen Re-Join-Anker überschreiben
 * und das Mitglied fiele fälschlich einem alten Tombstone zum Opfer. */
function maxIso(a: string | undefined, b: string | undefined): string | undefined {
  if (!a) return b;
  if (!b) return a;
  return (Date.parse(a) || 0) >= (Date.parse(b) || 0) ? a : b;
}

/**
 * 880: Weck-Wunsch zweier Stände desselben Mitglieds zusammenführen — es gewinnt
 * der mit dem jüngeren `wakeAt`. Liefert die zu übernehmenden Felder als Objekt
 * zum Reinspreizen (leer, wenn keine Seite einen Wunsch trägt), damit ein
 * fehlender Wunsch kein `wake: undefined` in den Datensatz schreibt.
 *
 * Ein Stand OHNE `wakeAt` zählt als ältester — sonst könnte ein Alt-Client, der
 * das Feld nicht kennt, mit einem stempellosen Eintrag eine frische Wahl kippen.
 */
function pickWakePref(
  local: { wake?: SpaceWakePref; wakeAt?: string } | undefined,
  inc: { wake?: SpaceWakePref; wakeAt?: string } | undefined,
): { wake?: SpaceWakePref; wakeAt?: string } {
  const lStamp = local?.wakeAt ? (Date.parse(local.wakeAt) || 0) : 0;
  const iStamp = inc?.wakeAt ? (Date.parse(inc.wakeAt) || 0) : 0;
  const win = iStamp > lStamp ? inc : local;
  if (!win?.wake || !win.wakeAt) return {};
  return { wake: normalizeSpaceWakePref(win.wake), wakeAt: win.wakeAt };
}

/**
 * Wie {@link pickWakePref} für die AL-ID eines Mitglieds: eigener Stempel
 * (`alIdAt`), unabhängig vom `updatedAt`-LWW. Ein Gerät, das das Feld noch
 * nicht kennt, schickt es nie mit — ohne diesen eigenen Vergleich löschte jeder
 * seiner Syncs die Kennung aller Mitglieder (derselbe Grund wie beim
 * Lebenszeichen und beim Weck-Wunsch).
 */
function pickMemberAlId(
  local: { alId?: string; alIdAt?: string } | undefined,
  inc: { alId?: string; alIdAt?: string } | undefined,
): { alId?: string; alIdAt?: string } {
  const lStamp = local?.alIdAt ? (Date.parse(local.alIdAt) || 0) : 0;
  const iStamp = inc?.alIdAt ? (Date.parse(inc.alIdAt) || 0) : 0;
  const win = iStamp > lStamp ? inc : local;
  // The central AL-ID shape check (NFC, Latin letters/digits/hyphen, short):
  // anything else in a roster entry is no AL-ID and is dropped.
  const alId = normalizeAlId(win?.alId);
  if (!alId || !win?.alIdAt || alId.length > MAX_AL_ID_LENGTH) return {};
  return { alId, alIdAt: win.alIdAt };
}

/**
 * 3301 (U1c): the member's name by its own stamp (`displayNameAt`), like
 * {@link pickMemberAlId} — only where a stamp exists; without one on either
 * side the roster's `updatedAt` LWW decides as before (`{}`).
 */
function pickMemberName(
  local: { displayName?: ShareableName; displayNameAt?: string } | undefined,
  inc: { displayName?: ShareableName; displayNameAt?: string } | undefined,
): { displayName?: ShareableName; displayNameAt?: string } {
  const lStamp = local?.displayNameAt ? (Date.parse(local.displayNameAt) || 0) : 0;
  const iStamp = inc?.displayNameAt ? (Date.parse(inc.displayNameAt) || 0) : 0;
  if (!lStamp && !iStamp) return {};
  const win = iStamp > lStamp ? inc : local;
  if (!win?.displayNameAt || typeof win.displayName !== 'string' || win.displayName.length > MAX_MEMBER_NAME_LENGTH) return {};
  return { displayName: win.displayName, displayNameAt: win.displayNameAt };
}

/** Upper bound of a member name carried in a roster (cuts only rubbish). */
const MAX_MEMBER_NAME_LENGTH = 200;

/**
 * Obergrenze für eine im Roster mitreisende AL-ID. Der Server vergibt „AL-" +
 * fortlaufende Crockford-Base32-Nummer bzw. eine selbst gewählte Wunsch-ID;
 * 64 Zeichen sind weit darüber und schneiden nur Müll ab.
 */
const MAX_AL_ID_LENGTH = 64;

/**
 * Kappt Zeitstempel aus der Zukunft auf „jetzt". Ohne die Kappung könnte ein
 * manipulierter Payload mit `updatedAt`/`joinedAt`/`removedAt` weit in der
 * Zukunft jeden künftigen legitimen LWW-Vergleich für immer gewinnen (ein
 * Mitglied unentfernbar machen bzw. einen Re-Join dauerhaft blocken). Gekappt
 * wirkt der Eintrag wie eine frische Änderung — die nächste legitime Änderung
 * überstimmt ihn.
 */
function clampFutureIso(iso: string, nowMs: number): string {
  const t = Date.parse(iso) || 0;
  return t > nowMs + CLOCK_SKEW_TOLERANCE_MS ? new Date(nowMs).toISOString() : iso;
}

/** Klemmt die Zeit-Anker eines eingehenden Mitglieds (`updatedAt`, `joinedAt`,
 * `lastSeen`, `wakeAt`) gegen die Zukunft — ein manipulierter Ewigkeits-Stempel
 * darf weder den LWW noch die Re-Join-Prüfung dauerhaft gewinnen. Beim
 * Lebenszeichen (`lastSeen`) würde er das Mitglied sonst für immer „aktiv"
 * halten: der Merge ist monoton, ein Stempel im Jahr 9999 wäre nie wieder
 * einzuholen. 880: Dasselbe für den Weck-Wunsch (`wakeAt`) — ohne Kappung
 * könnte ein gefälschtes `wake: 'muted'` mit Ewigkeits-Stempel ein Mitglied
 * dauerhaft von allen Haus-Weckrufen abschneiden, ohne dass es das je
 * zurückstellen könnte. */
function clampMemberStamps<M extends { updatedAt?: string; joinedAt?: string; lastSeen?: string; wakeAt?: string; alIdAt?: string; displayNameAt?: string }>(m: M, nowMs: number): M {
  const updatedAt = m.updatedAt ? clampFutureIso(m.updatedAt, nowMs) : m.updatedAt;
  const joinedAt = m.joinedAt ? clampFutureIso(m.joinedAt, nowMs) : m.joinedAt;
  const lastSeen = m.lastSeen ? clampFutureIso(m.lastSeen, nowMs) : m.lastSeen;
  const wakeAt = m.wakeAt ? clampFutureIso(m.wakeAt, nowMs) : m.wakeAt;
  const alIdAt = m.alIdAt ? clampFutureIso(m.alIdAt, nowMs) : m.alIdAt;
  const displayNameAt = m.displayNameAt ? clampFutureIso(m.displayNameAt, nowMs) : m.displayNameAt; // 3301 (U1c)
  return (updatedAt === m.updatedAt && joinedAt === m.joinedAt && lastSeen === m.lastSeen && wakeAt === m.wakeAt && alIdAt === m.alIdAt && displayNameAt === m.displayNameAt)
    ? m
    : { ...m, updatedAt, joinedAt, lastSeen, wakeAt, alIdAt, displayNameAt };
}

/**
 * Empfangs-Härtung eines eingehenden Mitglieds: Zukunfts-Stempel gekappt
 * ({@link clampMemberStamps}) UND die mitgereiste AL-ID auf Form gebracht.
 *
 * Die AL-ID braucht das schon HIER und nicht erst im LWW-Vergleich: ein
 * Mitglied, das lokal noch gar nicht existiert (Erstbeitritt im eingehenden
 * Roster), wandert unverglichen ein — ohne diese Stelle käme eine unförmige
 * oder kilobyte-lange „AL-ID" ungeprüft in den Speicher und von dort in jeden
 * weiteren Sync.
 */
function sanitizeIncomingMember<M extends SpaceMember>(m: M, nowMs: number): M {
  // 1221: Der Geräte-Beweis wird hier IMMER abgeschnitten. Er ist das einzige
  // Roster-Feld, das Zustell-Rechte vergibt (Sync, Sender-Keys, Kanal-ACL) —
  // und die Prüfung dafür ist Krypto, also asynchron und in diesem synchronen
  // Merge nicht zu haben. Übernommen wird er erst danach durch
  // `applyMemberDevices` (space-member-devices.ts), aus geprüfter Quelle.
  // Ohne diesen Schnitt könnte jeder Sync-Partner mit einer erfundenen Liste
  // fremde Geräte in ein Haus schreiben (S17).
  // 1291: Das Pre-Key-Bündel aus demselben Grund und mit derselben Folge —
  // `computeBestMemberBundles` setzt es geprüft wieder ein (space-member-bundles.ts).
  // 3404: an `is_child` from an old device is dropped — no device keeps
  // another member's child status.
  // 3510bh: the bundles of the member's other devices likewise
  // (`computeBestDeviceBundles`).
  const stripped = (m.memberDevices !== undefined || m.signalBundle !== undefined || m.deviceBundles !== undefined || (m as { is_child?: unknown }).is_child !== undefined
    ? { ...m, memberDevices: undefined, signalBundle: undefined, deviceBundles: undefined, is_child: undefined }
    : m) as M;
  const clamped = clampMemberStamps(stripped, nowMs);
  if (clamped.alId === undefined && clamped.alIdAt === undefined) return clamped;
  const picked = pickMemberAlId(undefined, clamped);
  if (picked.alId === clamped.alId && picked.alIdAt === clamped.alIdAt) return clamped;
  return { ...clamped, alId: picked.alId, alIdAt: picked.alIdAt };
}

/**
 * Empfangs-Härtung für Tombstones: nur wohlgeformte Einträge (nicht-leere
 * `deviceId`, parsebares `removedAt`), Zukunfts-Stempel gekappt, pro `deviceId`
 * nur der jüngste, absteigend nach `removedAt` sortiert und auf
 * `MAX_REMOVED_MEMBERS` gedeckelt.
 */
export function sanitizeRemovedMembers(raw: unknown, nowMs: number): RemovedSpaceMember[] {
  if (!Array.isArray(raw)) return [];
  const byId = new Map<string, RemovedSpaceMember>();
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const { deviceId, removedAt } = item as Record<string, unknown>;
    if (typeof deviceId !== "string" || !deviceId) continue;
    if (typeof removedAt !== "string" || !Date.parse(removedAt)) continue;
    const clamped = clampFutureIso(removedAt, nowMs);
    const prev = byId.get(deviceId);
    if (!prev || Date.parse(clamped) > Date.parse(prev.removedAt)) {
      byId.set(deviceId, { deviceId, removedAt: clamped });
    }
  }
  return [...byId.values()]
    .sort((a, b) => Date.parse(b.removedAt) - Date.parse(a.removedAt) || (a.deviceId < b.deviceId ? -1 : 1))
    .slice(0, MAX_REMOVED_MEMBERS);
}

/** Tombstone für `deviceId` anhängen (bestehenden ersetzen) — für die lokale
 * Entfern-Stelle. Deckelt wie der Merge. */
export function addRemovedMember(
  removed: RemovedSpaceMember[] | undefined,
  deviceId: string,
  removedAt: string,
): RemovedSpaceMember[] {
  const nowMs = Date.now();
  return sanitizeRemovedMembers([...(removed ?? []).filter(t => t.deviceId !== deviceId), { deviceId, removedAt }], nowMs);
}

/** Tombstone für `deviceId` abräumen — für die lokalen Hinzufüge-Stellen
 * (Re-Join: die neue Mitgliedschaft überstimmt die alte Entfernung). */
export function clearRemovedMember(
  removed: RemovedSpaceMember[] | undefined,
  deviceId: string,
): RemovedSpaceMember[] {
  return (removed ?? []).filter(t => t.deviceId !== deviceId);
}

/**
 * Roster-Merge für Payloads MIT `removedMembers`-Feld: Union + LWW pro Mitglied
 * + Tombstones. Ersetzt die Voll-Ersetzung (`mergeSpaceMembers`), die zwei
 * ununterscheidbare Fälle gleich behandelte — „Sender hat das Mitglied
 * entfernt" und „Sender kennt den Beitritt noch nicht". Mit Tombstones ist die
 * Entfernung explizit belegt, Abwesenheit heißt nur noch „kenne ich nicht":
 *
 * - **Union:** ein lokal bekanntes Mitglied, das im Payload fehlt, bleibt —
 *   solange kein Tombstone es entfernt. Kein stiller Mitglieder-Verlust mehr,
 *   wenn zwei Geräte dieselbe Versionsnummer nebenläufig bumpen (Split-Brain)
 *   und der Stand mit dem fehlenden Beitritt das Versions-Gate gewinnt.
 * - **LWW pro Mitglied** über `updatedAt` (`memberStamp`): der jüngere Stand
 *   eines Eintrags gewinnt Rollen/Namen; bei Gleichstand der eingehende
 *   (Bestand ohne Stempel verhält sich wie die frühere Ersetzung). `joinedAt`
 *   (der Re-Join-Anker) wird dagegen MONOTON als Maximum gemergt (`maxIso`),
 *   nicht dem `updatedAt`-LWW nachgezogen — sonst überschriebe ein späterer
 *   Rollenwechsel (höheres `updatedAt`, altes `joinedAt`) einen frischen
 *   Re-Join-Anker und das Mitglied fiele einem alten Tombstone zum Opfer.
 *   Belohnungs-Ledger wird immer vereinigt, `points`/`streak`/`lastTaskDoneDay`
 *   bleiben strikt lokal.
 * - **Tombstones:** Union beider Listen (jüngster `removedAt` pro Gerät); ein
 *   Mitglied fliegt, wenn sein Beitritts-Anker (`joinedAt`, `memberJoinStamp` —
 *   NICHT `updatedAt`, sonst höbe jeder Rollenwechsel die Entfernung auf) nicht
 *   jünger als `removedAt` ist. Bei Gleichstand gewinnt die Entfernung (fail-
 *   closed: rausgeworfen heißt keine Klarnamen mehr). Ein Re-Join (jüngeres
 *   `joinedAt`) überlebt und räumt den Tombstone ab. Verworfen werden
 *   Tombstones auf `founderId` (ein Haus verliert seinen Gründer nie per
 *   Tombstone; bei legitimer Übergabe wechselt `founderId` zuerst) UND auf die
 *   eigene `selfDeviceId` (mein Mitgliedsstatus im eigenen Roster wird nicht
 *   von fremden Tombstones bestimmt — sonst würfe ein Mit-Mitglied mich aus
 *   meinem eigenen Haus und mein Gerät propagierte das viral weiter).
 *
 * Der Merge ist kommutativ und idempotent (Union, pro-Eintrag-LWW, `joinedAt`-
 * Maximum, Tombstone-Maximum) — er darf deshalb wie der Belohnungs-Ledger AM
 * VERSIONS-GATE VORBEI laufen (`use-inbox-listener.ts`, Reject-Zweig): ein
 * „alter" Sync kann ihn nicht beschädigen, wohl aber Beitritte oder
 * Entfernungen tragen, die uns fehlen. Ohne den Bypass strandete ein per Union
 * gerettetes Mitglied auf dem Gerät, das es gerettet hat — der Stand trägt
 * dieselbe `versionMeta` wie der Sender und würde von jedem Dritten mit
 * identischer Meta abgelehnt.
 *
 * Leerer eingehender Roster bleibt „keine Aussage" (Guard wie
 * `mergeSpaceMembers`): der Sende-Filter (`filterMembersForRecipient`) schickt
 * bewusst eine leere Liste an jeden, den der Sender nicht als Mitglied führt —
 * dann werden auch dessen Tombstones ignoriert, sonst könnte ein solcher Sync
 * den Roster über Tombstones doch noch leeren.
 *
 * Alt-Payloads (Feld fehlt): Voll-Ersetzung wie bisher (eingehende Stempel
 * vorher gegen die Zukunft geklemmt — sonst machte ein `updatedAt: "9999"` im
 * Alt-Pfad ein Mitglied unentfernbar), danach lokale Tombstones anwenden — eine
 * hiesige Entfernung bleibt so auch gegen den Re-Add eines Alt-Stands wirksam,
 * und Alt-Kicks (Abwesenheit) wirken weiter.
 *
 * `founderId`/`selfDeviceId`: die beiden vor Tombstones geschützten IDs. Beide
 * müssen VERTRAUENSWÜRDIG (lokal ermittelt) übergeben werden — der Aufrufer gibt
 * den lokal bekannten `founderId` und die eigene Geräte-ID, NICHT die aus dem
 * (angreifer-kontrollierten) Payload.
 */
export function mergeSpaceRoster(
  local: { members?: SpaceMember[]; removedMembers?: RemovedSpaceMember[] },
  incoming: { members?: SpaceSyncPayload["members"]; removedMembers?: unknown },
  founderId?: string,
  selfDeviceId?: string,
  opts?: RosterMergeOptions,
): { members: SpaceMember[]; removedMembers: RemovedSpaceMember[] } {
  const nowMs = Date.now();
  // 2957: wake choices only from the member itself or the founder.
  const wakeOpts: RosterMergeOptions | undefined = opts
    ? { ...opts, founderId: opts.founderId ?? founderId }
    : undefined;
  const wakeMay = wakeChangeGate(local.members, wakeOpts);
  // Vor Tombstones geschützte IDs — Gründer + eigenes Gerät (beide lokal, nie
  // aus dem Payload). Filtert in BEIDEN Tombstone-Quellen (lokal + eingehend).
  // Zusätzlich zum übergebenen `founderId` jeder LOKAL als Gründer geführte
  // Eintrag: das `founderId`-Feld wird beim Empfang unauthentifiziert aus dem
  // Payload übernommen, die lokale founder-ROLLE ist der stabilere Anker —
  // sonst könnte ein Angreifer erst `founderId` überschreiben und dann den
  // echten Gründer per Tombstone entfernen. Die Rolle des Gründers selbst per
  // LWW herabzustufen bliebe nötig und ist ein eigenes, breiteres Thema
  // (Sync-Payload-Authentizität), das dieser Roster-Fix nicht abdeckt.
  const guarded = new Set([founderId, selfDeviceId].filter(Boolean) as string[]);
  const released = new Set((opts?.releasedFounderIds ?? []).filter(id => id !== founderId && id !== selfDeviceId));
  for (const m of local.members ?? []) {
    if (released.has(m.deviceId)) continue;
    if (m.role === "founder" || (Array.isArray(m.roles) && m.roles.includes("founder"))) {
      guarded.add(m.deviceId);
    }
  }
  // 1221: Der Schutz gilt der PERSON, nicht dem einzelnen Gerät — sonst würfe ein
  // Tombstone auf das Zweitgerät des Gründers (oder auf mein eigenes Zweitgerät)
  // dieses Gerät aus dem Haus, während das Mitglied selbst geschützt bleibt.
  for (const m of local.members ?? []) {
    if (memberDeviceIds(m).some(id => guarded.has(id))) {
      for (const id of memberDeviceIds(m)) guarded.add(id);
    }
  }
  const localRemoved = sanitizeRemovedMembers(local.removedMembers, nowMs)
    .filter(t => !guarded.has(t.deviceId));

  // Alt-Sender ohne Tombstone-Feld: Voll-Ersetzung wie bisher, lokale
  // Tombstones bleiben und wirken (siehe Doku oben). Eingehende Stempel
  // vorher klemmen — mergeSpaceMembers selbst tut es nicht.
  if (!Array.isArray(incoming.removedMembers)) {
    const clampedIncoming = (incoming.members as SpaceMember[] | undefined)?.map(m => sanitizeIncomingMember(m, nowMs));
    const replaced = mergeSpaceMembers(local.members, clampedIncoming, wakeOpts);
    // 1536: Der Gründer und das eigene Gerät überleben auch die VOLL-ERSETZUNG.
    // Bis hierher galt der `guarded`-Schutz nur den Tombstones — auf diesem Pfad
    // ist Abwesenheit aber selbst die Entfernung, und dieselben zwei fielen
    // deshalb genau hier durch. Gemessen (1536, Schritt C): eine einzige
    // Nachricht ohne `removedMembers`-Feld warf den Gründer aus seiner eigenen
    // Mitgliederliste, das hielt über den Neustart, und danach hielt sein Gerät
    // die echten Mitglieder für Fremde und schickte ihnen die Gast-Antwort
    // (28 → 19 Felder, Stundenplan weg). Der Eingangs-Riegel (1536,
    // `space-sync-admission.ts`) hält dafür heute den Fremden ab; dieser Schutz
    // steht daneben und gilt auch dem MITGLIED, das einen Alt-Payload schickt —
    // ein Haus ohne seinen Gründer ist kein Stand, den irgendein Sender
    // behaupten darf.
    const rescued = (local.members ?? []).filter(m =>
      memberDeviceIds(m).some(id => guarded.has(id))
      && !replaced.some(r => memberDeviceIds(r).includes(m.deviceId)),
    );
    return applyMemberTombstones(rescued.length ? [...replaced, ...rescued] : replaced, localRemoved);
  }

  // Leerer Roster = keine Aussage über Mitglieder — dann auch keine über
  // Entfernungen übernehmen (Begründung an `mergeSpaceMembers`).
  const incomingMembers = incoming.members ?? [];
  if (!incomingMembers.length) {
    return { members: local.members ?? [], removedMembers: localRemoved };
  }

  const removedMerged = sanitizeRemovedMembers(
    [...localRemoved, ...sanitizeRemovedMembers(incoming.removedMembers, nowMs)],
    nowMs,
  ).filter(t => !guarded.has(t.deviceId));

  // Union + LWW pro Mitglied.
  const byId = new Map<string, SpaceMember>();
  for (const m of local.members ?? []) byId.set(m.deviceId, m);
  for (const incRaw of incomingMembers) {
    const inc = sanitizeIncomingMember(incRaw as SpaceMember, nowMs);
    const localM = byId.get(inc.deviceId);
    const wakeFromInc = wakeMay(inc.deviceId, localM);
    if (!localM) {
      const fresh = normalizeMemberRoles(inc);
      byId.set(inc.deviceId, wakeFromInc ? fresh : withWakeFields(fresh, {}));
      continue;
    }
    const rewardAwards = mergeRewardAwards(localM.rewardAwards, inc.rewardAwards);
    // joinedAt monoton (jüngster Beitritt gewinnt), unabhängig vom LWW.
    const joinedAt = maxIso(localM.joinedAt, inc.joinedAt);
    // Lebenszeichen ebenso monoton (späteres „zuletzt hier" gewinnt) und
    // ebenfalls unabhängig vom `updatedAt`-LWW: sonst drehte ein Sync mit
    // frischerem `updatedAt`, aber altem/fehlendem `lastSeen` (z.B. ein
    // Rollenwechsel von einem Gerät, das das Lebenszeichen noch nicht kennt)
    // die Anzeige zurück und ein aktives Mitglied sähe verwaist aus.
    const lastSeen = maxIso(localM.lastSeen, inc.lastSeen);
    // 880: Weck-Wunsch nach eigenem Stempel, unabhängig vom `updatedAt`-LWW —
    // sonst nähme ein Rollenwechsel von einem Gerät, das die Wahl noch nicht
    // gesehen hat, dem Mitglied sein „Stumm" wieder weg.
    // 2957: … and only from the member itself or the founder (`wakeChangeGate`).
    const wake = pickWakePref(localM, wakeFromInc ? inc : undefined);
    // AL-ID nach eigenem Stempel — sonst nähme ein Rollenwechsel von einem
    // Gerät, das die Kennung noch nicht gesehen hat, sie dem Mitglied wieder weg.
    const alId = pickMemberAlId(localM, inc);
    const name = pickMemberName(localM, inc); // 3301 (U1c): the name by its own stamp
    if (memberStamp(inc) >= memberStamp(localM)) {
      byId.set(inc.deviceId, {
        ...(wakeFromInc ? normalizeMemberRoles(inc) : withWakeFields(normalizeMemberRoles(inc), {})),
        ...(joinedAt ? { joinedAt } : {}),
        ...(lastSeen ? { lastSeen } : {}),
        ...wake,
        ...alId,
        ...name,
        ...(rewardAwards ? { rewardAwards } : {}),
        points: localM.points,
        streak: localM.streak,
        lastTaskDoneDay: localM.lastTaskDoneDay,
        // 1221: wie im Alt-Pfad — geprüfter Geräte-Beweis bleibt lokal stehen.
        ...(localM.memberDevices ? { memberDevices: localM.memberDevices } : {}),
        // 1291: dito für das Pre-Key-Bündel.
        ...(localM.signalBundle ? { signalBundle: localM.signalBundle } : {}),
        ...(localM.deviceBundles ? { deviceBundles: localM.deviceBundles } : {}),
      });
    } else {
      byId.set(inc.deviceId, { ...localM, ...(joinedAt ? { joinedAt } : {}), ...(lastSeen ? { lastSeen } : {}), ...wake, ...alId, ...name, ...(rewardAwards ? { rewardAwards } : {}) });
    }
  }

  return applyMemberTombstones([...byId.values()], removedMerged);
}

/**
 * Wendet Tombstones auf eine Mitglieder-Liste an: Einträge, deren Beitritts-
 * Anker (`joinedAt`) nicht jünger als `removedAt` ist, fliegen; ein Re-Join
 * (jüngeres `joinedAt`) überlebt und räumt seinen Tombstone ab.
 */
function applyMemberTombstones(
  members: SpaceMember[],
  removed: RemovedSpaceMember[],
): { members: SpaceMember[]; removedMembers: RemovedSpaceMember[] } {
  if (!removed.length) return { members, removedMembers: removed };
  const removedById = new Map(removed.map(t => [t.deviceId, t]));
  const surviving: SpaceMember[] = [];
  for (const m of members) {
    const tomb = removedById.get(m.deviceId);
    if (tomb && Date.parse(tomb.removedAt) >= memberJoinStamp(m)) continue;
    if (tomb) removedById.delete(m.deviceId);
    surviving.push(m);
  }
  // 1221: Ein rausgeworfenes Gerät darf nicht als Geschwister eines anderen
  // Mitglieds zurückkommen. Der Tombstone bleibt dafür stehen (er wird nur von
  // einem echten Re-Join des MITGLIEDS abgeräumt, oben).
  const removedIds = new Set(removedById.keys());
  return {
    members: surviving.map(m => narrowMemberDevices(m, removedIds)),
    removedMembers: [...removedById.values()],
  };
}

export const ORDER_KEY = localKey("aregoland_spaces_order", {
  stays: "unserved",
  why: "Die selbst gewählte Reihenfolge der Häuser liegt nur auf diesem Gerät.",
});

export function applyOrder(spaces: Space[]): Space[] {
  try {
    const order: string[] = JSON.parse(localStorage.getItem(ORDER_KEY) ?? "[]");
    if (!order.length) return spaces;
    const map = new Map(spaces.map(s => [s.id, s]));
    const ordered: Space[] = [];
    for (const id of order) { const s = map.get(id); if (s) { ordered.push(s); map.delete(id); } }
    map.forEach(s => ordered.push(s));
    return ordered;
  } catch { return spaces; }
}

export function saveOrder(spaces: Space[]) {
  writeLocal(ORDER_KEY, JSON.stringify(spaces.map(s => s.id)));
}

// ── Invite Payload ──

export function createInvitePayload(space: Space, role: SpaceRole, ttlMs: number): string {
  const founder = space.members.find(m => m.role === "founder");
  const payload: SpaceInvitePayload = {
    type: "space-invite",
    spaceId: space.id,
    spaceName: space.name,
    spaceDesc: space.description || undefined,
    template: space.template,
    role,
    founderId: space.founderId || undefined,
    founderName: founder?.displayName || undefined,
    exp: Date.now() + ttlMs,
    n: Array.from(crypto.getRandomValues(new Uint8Array(8))).map(b => b.toString(16).padStart(2, "0")).join(""),
  };
  const json = JSON.stringify(payload);
  return btoa(new TextEncoder().encode(json).reduce((s, b) => s + String.fromCharCode(b), ""));
}

export const ROLE_ORDER: SpaceRole[] = ["founder", "admin", "guest"];
export const ROLE_COLORS: Record<SpaceRole, { bg: string; text: string }> = {
  founder: { bg: "bg-warning-soft", text: "text-warning" },
  admin: { bg: "bg-danger-soft", text: "text-danger" },
  guest: { bg: "bg-surface-2", text: "text-fg-muted" },
};

// 1171a: Sichtbarkeits-Helper für Vorraum-Logik.
// Gäste sehen einen Inhalt nur, wenn er explizit als `public` markiert ist.
// Founder/Admin sehen immer alles. Andere Custom-Rollen sehen den Inhalt,
// wenn er public ist oder ihre Rolle in `readRoles` steht (sonst — bei
// Posts/Tasks ohne readRoles — default sichtbar).
// 187i: akzeptiert eine einzelne Rolle ODER eine Rollen-Liste (multi-role).
// Bei einer Liste gilt „sieht, wenn IRGENDEINE Rolle es darf". Für eine einzelne
// Rolle verhält es sich exakt wie zuvor (Abwärtskompatibilität aller Aufrufer).
export function canSeeContent(
  role: SpaceRole | string | readonly (SpaceRole | string)[] | undefined,
  content: { public?: boolean; readRoles?: readonly (SpaceRole | string)[] },
): boolean {
  const roles = role == null ? [] : (Array.isArray(role) ? role : [role as SpaceRole | string]);
  if (roles.length === 0) return false;
  if (roles.includes("founder") || roles.includes("admin")) return true;
  if (content.public === true) return true;
  const nonGuest = roles.filter(r => r !== "guest");
  if (nonGuest.length === 0) return false; // reines Gast-Mitglied
  if (content.readRoles && content.readRoles.length > 0) {
    return nonGuest.some(r => content.readRoles!.includes(r));
  }
  return true;
}

// 1173b: Strikte Sicht-Permission für Kanäle — Privacy by Design.
// Im Gegensatz zu `canSeeContent` gibt es KEINEN Auto-Bypass für
// Founder/Admin: wer keine Rolle in `readRoles` hat, sieht den Kanal
// nicht. Global-Kanäle (`isGlobal: true`) sind für alle sichtbar,
// `public: true` öffnet den Kanal für Gäste (Vorraum-Sicht).
export function canSeeChannel(
  role: SpaceRole | string | readonly (SpaceRole | string)[] | undefined,
  channel: { public?: boolean; isGlobal?: boolean; readRoles?: readonly (SpaceRole | string)[] },
): boolean {
  // 187i: einzelne Rolle ODER Rollen-Liste (multi-role, „lesen, wenn eine Rolle darf").
  const roles = role == null ? [] : (Array.isArray(role) ? role : [role as SpaceRole | string]);
  if (roles.length === 0) return false;
  if (channel.isGlobal === true) return true;
  if (channel.public === true) return true;
  if (!channel.readRoles || channel.readRoles.length === 0) return false;
  return roles.some(r => channel.readRoles!.includes(r));
}

// 182c: Schreib-Grenze als echte Prüfung, nicht nur UI. Spiegelt canSeeChannel
// für die Schreib-Seite — wird beim Senden (UI-Sperre) UND beim Empfang
// (processIncomingMsg verwirft Nachrichten von Absendern ohne Schreibrecht)
// genutzt. Custom-Rollen greifen über ihren Namen (member.role kann ein
// Custom-Rollen-Name sein), built-in über founder/admin/guest.
export function canWriteChannel(
  role: SpaceRole | string | readonly (SpaceRole | string)[] | undefined,
  channel: { writeRoles?: readonly (SpaceRole | string)[] },
): boolean {
  // 187i: einzelne Rolle ODER Rollen-Liste (multi-role, „schreiben, wenn eine Rolle darf").
  const roles = role == null ? [] : (Array.isArray(role) ? role : [role as SpaceRole | string]);
  if (roles.length === 0) return false;
  if (!channel.writeRoles || channel.writeRoles.length === 0) return false;
  return roles.some(r => channel.writeRoles!.includes(r));
}

// 182k (Weg C, Teil 1): Lese-Allowlist je beschränktem Kanal für die server-
// seitige Zustell-Trennung. Spiegelt exakt die clientseitige Lese-Sicht
// (`excludedMemberIds`-Ausschluss UND `canSeeChannel`, identisch zu
// `memberCanReadChannel` der Sender-Key-Verteilung), damit Anzeige, Schlüssel-
// Verteilung und Server-Gate nicht auseinanderlaufen. Globale/öffentliche
// Kanäle werden ausgelassen — der Server gated sie nicht (sie bleiben offen).
// Beschränkte Kanäle ohne `readRoles` ergeben eine leere Allowlist (komplett
// dicht). Der Gründer-Client publiziert das Ergebnis an `/space-channel-acl`.
export function computeRestrictedChannelAcls(
  members: Pick<SpaceMember, "deviceId" | "role" | "roles" | "memberDevices">[],
  channels: Pick<SpaceChannel, "id" | "isGlobal" | "public" | "readRoles" | "excludedMemberIds">[],
): { channel_id: string; reader_ids: string[] }[] {
  const out: { channel_id: string; reader_ids: string[] }[] = [];
  for (const ch of channels) {
    if (ch.isGlobal === true || ch.public === true) continue;
    // 187i: gegen die ganze Rollen-Liste des Mitglieds prüfen (multi-role).
    // 1221: Die Entscheidung fällt am MITGLIED (Ausschluss + Rolle), gelistet
    // werden seine GERÄTE — sonst käme ein Mitglied vom Zweitgerät nicht an den
    // Kanal, obwohl seine Rolle ihn lesen darf. Damit steht die Erlaubnis
    // ausdrücklich in der Liste, statt dass der Server sie über Konto-Geschwister
    // erraten müsste.
    const readerIds = spaceMemberDeviceIds(
      members.filter(m => !ch.excludedMemberIds?.includes(m.deviceId) && canSeeChannel(memberRoleList(m), ch)),
    );
    out.push({ channel_id: ch.id, reader_ids: readerIds });
  }
  return out;
}

// 202g: Reservierter Sentinel-channel_id für die Call-Beitritts-Allowlist. Muss
// bit-identisch zur Server-Konstante `CALL_ACL_CHANNEL` (signaling-server/
// server.js) sein. Kollidiert mit keiner echten channelId.
export const CALL_ACL_CHANNEL = "__call__";

// 202g: Beitritts-Allowlist für den Raum-Call = alle Mitglieder (jeder mit einer
// Rolle im Haus ist Mitglied; der Call ist haus-weit, nicht pro Kanal). Der
// Gründer publiziert sie zusammen mit den Kanal-ACLs an `/space-channel-acl`;
// der Server gated den space-call-Join dagegen — „keine Rolle → nicht mal sehen"
// (Aras 202g).
//
// 1221: Die weiteren Geräte eines Mitglieds stehen jetzt AUSDRÜCKLICH in der
// Liste. Früher musste der Server sie über den EUDI-Hash erraten — und lag dabei
// falsch, sobald ein Profil abgespalten war (der Erlaubnis-Pfad löste über den
// Sperr-Helfer auf, der die Abspaltungs-Grenze absichtlich überschreitet). Die
// Server-Auflösung bleibt für Alt-Clients bestehen, ist hier aber nicht mehr
// nötig.
export function computeCallAcl(
  members: Pick<SpaceMember, "deviceId" | "memberDevices">[],
): { channel_id: string; reader_ids: string[] } {
  return { channel_id: CALL_ACL_CHANNEL, reader_ids: spaceMemberDeviceIds(members) };
}

// 202k: Reservierter Sentinel-channel_id für die Call-Moderatoren-Allowlist. Muss
// bit-identisch zur Server-Konstante `CALL_MOD_ACL_CHANNEL` (server.js) sein.
export const CALL_MOD_ACL_CHANNEL = "__call_mod__";

// 202k: Trägt ein Mitglied das Recht, im Raum-Call zu moderieren? Founder/Admin
// haben es immer (Bypass, analog `memberGrantsPerm`), sonst aus einer Custom-Rolle
// mit gesetztem `moderateCalls`. Multi-role: Treffer, wenn IRGENDEINE Rolle es trägt.
export function memberCanModerateCalls(
  member: Pick<SpaceMember, "role" | "roles">,
  customRoles: CustomRole[],
): boolean {
  const roles = memberRoleList(member);
  if (roles.includes("founder") || roles.includes("admin")) return true;
  return roles.some(r => Boolean(customRoles.find(cr => cr.name === r)?.permissions.moderateCalls));
}

// 202k: Moderatoren-Allowlist für den Raum-Call = alle Mitglieder mit dem Recht
// `moderateCalls` (Founder/Admin immer). Der Gründer publiziert sie zusammen mit
// den Kanal-ACLs und der Call-Beitritts-Allowlist an `/space-channel-acl`; der
// Server gated Mute/Kick im Call dagegen (statt „erster Joiner gewinnt"). Aras
// 202k: „für jede Rolle soll seine Rechte bekommen — wie die es einstellen, ist
// uns egal." Fail-open auf den Alt-Pfad (erster Joiner), solange nicht publiziert.
export function computeCallModeratorAcl(
  members: Pick<SpaceMember, "deviceId" | "role" | "roles" | "memberDevices">[],
  customRoles: CustomRole[],
): { channel_id: string; reader_ids: string[] } {
  // 1221: wie bei den Kanal-ACLs — die Rolle entscheidet am Mitglied, gelistet
  // werden seine Geräte.
  const ids = spaceMemberDeviceIds(members.filter(m => memberCanModerateCalls(m, customRoles)));
  return { channel_id: CALL_MOD_ACL_CHANNEL, reader_ids: ids };
}

// 2912am: sentinel channel_id for the list of who may set and lift a soft block
// or a house ban besides the founder. Bit-identical to the server constant
// `MODERATE_ACL_CHANNEL` (server.js). Unlike `__call_mod__` the server reads it
// FAIL-CLOSED: no list = the founder alone.
export const MODERATE_ACL_CHANNEL = "__moderate__";

// 2912am: may this member set and lift soft blocks and house bans? The founder
// always. Everyone else — the admin role included — only if the founder switched
// the right on: for a custom role its `moderateBlocks`, for the admin role
// `adminAllowed` (the founder-signed admin switch, `roleMatrixAdminAllows`).
// Multi-role: any role that carries it is enough.
// 3005d: putting a member into such a role is founder-only. A role that came
// with a DELEGATE-signed grant (`roleGrant.issuer_id`) does not count here —
// newly arriving ones are refused on receive already (`verifyRoleGrant`); this
// also covers one stored before that rule, on the founder device that publishes
// the `__moderate__` list. The founder re-assigns to restore it.
export function memberCanModerateBlocks(
  member: Pick<SpaceMember, "role" | "roles" | "roleGrant">,
  customRoles: CustomRole[],
  adminAllowed: boolean,
): boolean {
  const roles = memberRoleList(member);
  if (roles.includes("founder")) return true;
  if (member.roleGrant?.issuer_id) return false;
  if (adminAllowed && roles.includes("admin")) return true;
  // 863f: a custom role named like a built-in one never counts.
  return roles.some(r => r !== "admin" && r !== "founder" && r !== "guest"
    && customRoles.find(cr => cr.name === r)?.permissions.moderateBlocks === true);
}

// 2912am: the list the founder publishes under `MODERATE_ACL_CHANNEL` — the
// devices of every member who may block (the founder's own included; the server
// lets him through anyway). Like `computeCallModeratorAcl`: the role decides at
// the member, his devices are listed.
export function computeModerateAcl(
  members: Pick<SpaceMember, "deviceId" | "role" | "roles" | "memberDevices" | "roleGrant">[],
  customRoles: CustomRole[],
  adminAllowed: boolean,
): { channel_id: string; reader_ids: string[] } {
  const ids = spaceMemberDeviceIds(members.filter(m => memberCanModerateBlocks(m, customRoles, adminAllowed)));
  return { channel_id: MODERATE_ACL_CHANNEL, reader_ids: ids };
}

// 181c: Custom-Rollen sind über ihren NAMEN an alles gebunden
// (member.role, channel.readRoles/writeRoles, room.channels[].read/writeRoles),
// nicht über ihre id. Wird eine Rolle umbenannt oder gelöscht, müssen alle
// diese Referenzen mitgezogen werden — sonst verwaisen Mitglieder still und
// in den Kanal-Listen bleiben tote Rollen-Namen stehen.

/** Hilfsfunktion: ersetzt (oder entfernt bei `to === null`) einen Rollen-Namen
 *  in einer Kanal-Rollen-Liste, ohne Duplikate zu erzeugen. */
function remapRoleInList(list: (SpaceRole | string)[], from: string, to: string | null): (SpaceRole | string)[] {
  const out: (SpaceRole | string)[] = [];
  for (const r of list) {
    const next = r === from ? to : r;
    if (next !== null && !out.includes(next)) out.push(next);
  }
  return out;
}

function remapChannelRoles(ch: SpaceChannel, from: string, to: string | null): SpaceChannel {
  return { ...ch, readRoles: remapRoleInList(ch.readRoles, from, to), writeRoles: remapRoleInList(ch.writeRoles, from, to) };
}

/** Benennt eine Custom-Rolle space-weit um: Mitglieder, Kanäle des Hauses und
 *  Kanäle in allen (verschachtelten) Räumen tragen danach den neuen Namen. */
export function renameRoleInSpace(space: Space, oldName: string, newName: string): Space {
  if (oldName === newName) return space;
  return {
    ...space,
    // 187i: in der ganzen Rollen-Liste umbenennen, Primär-`role` neu ableiten.
    members: space.members.map(m => {
      const roles = memberRoleList(m);
      if (!roles.includes(oldName)) return m;
      const next = Array.from(new Set(roles.map(r => (r === oldName ? newName : r))));
      return { ...m, roles: next, role: primaryRole(next) as SpaceRole };
    }),
    channels: space.channels.map(ch => remapChannelRoles(ch, oldName, newName)),
    rooms: (space.rooms ?? []).map(rm => ({ ...rm, channels: rm.channels.map(ch => remapChannelRoles(ch, oldName, newName)) })),
  };
}

/** Entfernt eine Custom-Rolle space-weit: betroffene Mitglieder fallen auf
 *  „guest" zurück, der Name wird aus allen Kanal-Rollen-Listen gestrichen. */
export function removeRoleFromSpace(space: Space, name: string): Space {
  return {
    ...space,
    // 187i: nur die gelöschte Rolle aus der Liste streichen — andere Rollen des
    // Mitglieds bleiben erhalten. Wer dadurch rollenlos würde, fällt auf "guest".
    members: space.members.map(m => {
      const roles = memberRoleList(m);
      if (!roles.includes(name)) return m;
      const next = roles.filter(r => r !== name);
      const finalRoles = next.length > 0 ? next : ["guest"];
      return { ...m, roles: finalRoles, role: primaryRole(finalRoles) as SpaceRole };
    }),
    channels: space.channels.map(ch => remapChannelRoles(ch, name, null)),
    rooms: (space.rooms ?? []).map(rm => ({ ...rm, channels: rm.channels.map(ch => remapChannelRoles(ch, name, null)) })),
  };
}

export const BANNER_PRESETS = [
  "from-pink-600 to-rose-500", "from-blue-600 to-cyan-500", "from-orange-600 to-amber-500",
  "from-indigo-600 to-violet-500", "from-emerald-600 to-teal-500", "from-purple-600 to-fuchsia-500",
  "from-red-600 to-orange-500", "from-cyan-600 to-blue-500", "from-yellow-500 to-orange-400",
];

/**
 * Die 16 Schnell-Symbole eines Hauses — Zeichen und lesbarer Name in EINER
 * Liste. Die Symbol-Auswahl (`0 App Module.md` 0.1.47) verlangt zu jedem Zeichen
 * einen Namen für die Sprachausgabe: ein Emoji wird je nach Gerät gar nicht
 * oder anders benannt, als es hier gemeint ist.
 *
 * Zwei getrennte Listen liefen unweigerlich auseinander — mehrere dieser
 * Zeichen tragen ein unsichtbares Zusatz-Zeichen (Variantenwähler), ein von
 * Hand abgeschriebener Schlüssel passt dann nicht mehr und das Symbol stünde
 * still ohne Namen da.
 */
export const EMOJI_QUICK_NAME_KEYS: Record<string, string> = {
  "🏠": "spaces.iconNameHouse",
  "🏫": "spaces.iconNameSchool",
  "⚽": "spaces.iconNameFootball",
  "💼": "spaces.iconNameBriefcase",
  "🏛️": "spaces.iconNameLandmark",
  "🌍": "spaces.iconNameGlobe",
  "🎮": "spaces.iconNameGamepad",
  "🎵": "spaces.iconNameNote",
  "📚": "spaces.iconNameBooks",
  "🎨": "spaces.iconNamePalette",
  "🏋️": "spaces.iconNameDumbbell",
  "🍕": "spaces.iconNamePizza",
  "🚀": "spaces.iconNameRocket",
  "💡": "spaces.iconNameBulb",
  "❤️": "spaces.iconNameHeart",
  "🌟": "spaces.iconNameStar",
};

/** Nur die Zeichen, in der Reihenfolge von `EMOJI_QUICK_NAME_KEYS`. */
export const EMOJI_QUICK = Object.keys(EMOJI_QUICK_NAME_KEYS);

export const SPACE_TAGS = [
  "Familie", "Schule", "Verein", "Handwerk", "Community",
  "Gemeinde", "Sport", "Musik", "Gaming", "Sonstiges",
] as const;

export const INVITE_TTLS = [
  { id: "10m", ms: 10 * 60 * 1000 },
  { id: "1h", ms: 60 * 60 * 1000 },
  { id: "24h", ms: 24 * 60 * 60 * 1000 },
  { id: "7d", ms: 7 * 24 * 60 * 60 * 1000 },
  { id: "30d", ms: 30 * 24 * 60 * 60 * 1000 },
  { id: "unlimited", ms: 365 * 24 * 60 * 60 * 1000 }, // 1 year as "unlimited"
  { id: "custom", ms: 0 },
];

export const INVITABLE_ROLES: { role: SpaceRole; descKey: string }[] = [
  { role: "admin", descKey: "roleDesc_admin" },
  { role: "guest", descKey: "roleDesc_guest" },
];

export function isHighRole(r: SpaceRole) { return r === "admin"; }

// ── Template Definitions ──

// Aufgabe 1170a: Helper, der ALL_FEATURES_OFF nimmt und einzelne Keys auf
// true schaltet. Hält die Vorlagen-Defaults kompakt und gut lesbar.
export function featuresFromKeys(...keys: Exclude<keyof SpaceFeatures, LegacyFeatureKey>[]): SpaceFeatures {
  const f: SpaceFeatures = { ...ALL_FEATURES_OFF };
  // 3382cg: the legacy keys always go out as on — an older peer still shows
  // them as switches and should see the truth (the feature is there).
  for (const k of LEGACY_FEATURE_KEYS) f[k] = true;
  for (const k of keys) f[k] = true;
  return f;
}

// 1266: Vorlagen-Defaults sind die strengsten verfügbaren Werte (Linie C aus
// Aras' Schutz-Pfad). `fsk` ist Pflicht-Feature (jedes Template trägt es immer
// mit, der Häkchen-Schritt zeigt es nicht als Toggle). Die Vorlagen-spezifischen
// Features bleiben sonst wie 1170a.
export function featuresWithProtection(...keys: Exclude<keyof SpaceFeatures, LegacyFeatureKey>[]): SpaceFeatures {
  return featuresFromKeys("fsk", ...keys);
}

// 2996r: family, school, club and work start with „Räume" on — the house cloud
// lives inside a room, and with „Räume" off there is no way to make one (2956am).
export const TEMPLATES: {
  id: SpaceTemplate;
  icon: typeof Home;
  color: string;
  gradient: string;
  defaultFeatures: SpaceFeatures;
}[] = [
  {
    id: "family", icon: Home, color: "text-icon-pink", gradient: "from-pink-600 to-rose-500",
    defaultFeatures: featuresWithProtection("rooms", "tasks", "events", "absence", "news"),
  },
  {
    id: "school", icon: School, color: "text-accent", gradient: "from-blue-600 to-cyan-500",
    defaultFeatures: featuresWithProtection("rooms", "timetable", "tasks", "events", "news", "absence"),
  },
  {
    id: "club", icon: Heart, color: "text-warning", gradient: "from-orange-600 to-amber-500",
    defaultFeatures: featuresWithProtection("rooms", "events", "tasks", "news", "absence"),
  },
  {
    id: "work", icon: Briefcase, color: "text-icon-indigo", gradient: "from-indigo-600 to-violet-500",
    defaultFeatures: featuresWithProtection("rooms", "tasks", "news", "absence"),
  },
  {
    id: "government", icon: Landmark, color: "text-icon-green", gradient: "from-emerald-600 to-teal-500",
    defaultFeatures: featuresWithProtection("news", "events", "publicVisibility"),
  },
  {
    id: "community", icon: Globe, color: "text-icon-violet", gradient: "from-purple-600 to-fuchsia-500",
    defaultFeatures: featuresWithProtection("news", "events", "publicVisibility"),
  },
  {
    id: "custom", icon: Wrench, color: "text-fg-muted", gradient: "from-gray-600 to-gray-500",
    defaultFeatures: featuresWithProtection(),
  },
];

// 3306: houses are for organisations — family and friends belong in the
// circle. „family" stays in TEMPLATES only so houses made from it before keep
// their look and defaults; the picker offers this list.
export const OFFERED_TEMPLATES = TEMPLATES.filter((t) => t.id !== "family");

export function getTemplate(id: SpaceTemplate) {
  return TEMPLATES.find(t => t.id === id) ?? TEMPLATES[TEMPLATES.length - 1];
}
