// Aufgabe 1371: Pure Helpers, Types und Konstanten für SpacesScreen.tsx
// in ein eigenes Domain-Modul gezogen. Inhaltlich unverändert — nur Ort und
// `export`-Marker. Verwender: SpacesScreen.tsx (Haupt-Konsument), plus
// extrahierte Sub-Komponenten in components/spaces/.
//
// `migrateSpaceFeaturesV1` läuft beim Start (`start-migrations.ts`).
//
// 3901b (card 6 part 2, N2): the house store runs in the core
// (`core/src/cards/house/store.rs` and `look.rs`, start module): the loader
// with every lift, the save, the two migrations at load, the „seen" reports,
// the own order, the appearance with its reader of an incoming one, and the
// rules the loader shares (features, roles, the event web flag). The
// functions here are adapters through `core/house-core.ts`; the change event,
// the removal of the undeclared old key `aregoland_space_anchor_claims` and
// the receive path's in-place strip of the succession fields (the house sync,
// 3901ak) stay here.

import { hausDeviceId, ownIdentityForDevice } from '@/app/lib/identities/haus-identity';
import type { ShareableName } from "@/app/lib/shareable-name";
import { Home, School, Heart, Briefcase, Landmark, Globe, Wrench } from "lucide-react";
import i18n from "@/i18n/i18n";
import { isDeviceId } from "@/app/auth/crypto";
import { loadIdentity } from "@/app/auth/identity";
import { resolveKnownMemberName, localContactNickname } from "@/app/lib/app-helpers";
import { type SpaceFskLevel } from "@/app/auth/fsk";
import type { FounderGoneAction } from "@/app/lib/space-founder-gone";
import type { RoomTaskAward, ChildScheduleConfig, CalendarEvent, EventReminder } from "@/app/types";
import { localGuardiansOfChild } from "@/app/lib/space-child-guardians";
import type { AccountKeySuccession } from "@/app/lib/account-key-lineage";
import type { SpaceMemberBundle } from "@/app/lib/space-member-bundles";
import { getAccountRoster } from "@/app/lib/account-devices";
import { loadLocalSignalBundle, siblingBundleOffer } from "@/app/lib/signal/local-bundle-mirror";
import { ownBundleOffer } from "@/app/lib/space-bundle-exchange";
import { loadRoomTasks } from "@/app/lib/room-tasks";
import { getEntriesBySpace } from "@/app/lib/timetable";
import { spaceHasWishes } from "@/app/lib/space-wishes";
import { getHolidaysBySpace, getConfigsBySpace } from "@/app/lib/school-schedule";
import { getAbsencesBySpace } from "@/app/lib/member-absence";
import { loadTemplatesForSpace } from "@/app/lib/room-task-templates";
import { loadSpaceImageRefs } from "@/app/lib/space-image-refs";
import type { SpaceTextColor } from "@/app/lib/space-text-color";
import type { SpaceLook } from "@/app/lib/space-look";
import { SpaceVersionStore } from "@/app/lib/gossip";
import type { OrgVisibility } from "@/app/lib/org-tree";
import { notifySpacesChanged } from "@/app/lib/spaces-events";
import type { SpacePayStatus } from "@/app/auth/space-subscription";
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
import { localKey } from "@/app/lib/local-store";
import { houseAct, houseAsk, houseLine, houseRights, houseServerSync, houseSync, houseSyncValue, houseText, houseValue, HOUSE_UNDEFINED, type HouseSyncRules } from "@/app/lib/core/house-core";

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
  // 4008a: the rule is the core's (`core/src/cards/house/line/wake.rs`).
  return houseLine<SpaceWakePref>("normalizeSpaceWakePref", { value: houseText(value) });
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
  return houseLine<boolean>("mayWake", { pref: houseText(pref), cls: houseText(cls) });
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
  // 5329: card 6's rule on the core (`sync/features.rs`); only the wish crosses.
  return houseSyncValue<SpaceWakePref>("memberWakePref", { member: houseText(isRecord(member) ? { wake: member.wake } : member) });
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
   * VERTRAUEN: nicht signiert, wie {@link displayName}. Ein Mitglied kann im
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
   * die Wahl des Mitglieds zurück.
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
   * {@link displayName} und {@link wake} — nicht signiert,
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
   * seit 6791g schreibt es niemand mehr (card 6 6.142). Punkte, Serie
   * und letzter Erledigungstag werden daraus abgeleitet (`getRewardBalance`)
   * statt fortgeschrieben — Begründung am {@link RoomTaskAward}-Typ.
   * Nicht-Kind-Mitglieder lassen das Feld undefined.
   */
  rewardAwards?: RoomTaskAward[];
  /**
   * Bestands-Bilanz vor dem Ledger-Umbau. STRIKT LOKAL: die Felder reisen
   * nicht im Sync (kein Wire-Feld) und können daher auch nicht von einem
   * eingehenden Sync überschrieben werden. `getRewardBalance` zählt sie
   * lokal mit. Was hier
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
 * 5307: What the core's device rules read of a member — its `deviceId` and
 * the `deviceId` of every entry of `memberDevices.devices` — and nothing
 * else, so a crossing carries the ids and not the keys and certificates of
 * the proof (a 1.2 KB member crossed in 130 µs, its ids in 39 µs). Only a
 * selection: any shape the rules would read otherwise (no object, no list,
 * an entry that is no object) crosses as it is.
 */
function deviceRefText(member: unknown): string | undefined {
  if (!member || typeof member !== "object" || Array.isArray(member)) return houseText(member);
  const m = member as { deviceId?: unknown; memberDevices?: unknown };
  const proof = m.memberDevices;
  if (!proof || typeof proof !== "object" || Array.isArray(proof)) return houseText({ deviceId: m.deviceId, memberDevices: proof });
  const devices = (proof as { devices?: unknown }).devices;
  if (!Array.isArray(devices)) return houseText({ deviceId: m.deviceId, memberDevices: { devices } });
  const ids = devices.map((d: unknown) => (d && typeof d === "object" && !Array.isArray(d) ? { deviceId: (d as { deviceId?: unknown }).deviceId } : d));
  return houseText({ deviceId: m.deviceId, memberDevices: { devices: ids } });
}

/**
 * 1221: Alle Geräte-IDs, unter denen dieses Mitglied erreichbar ist — seine
 * Mitglieds-ID zuerst, danach die geprüften Geschwister. Die eine Stelle, an
 * der aus einem Mitglied eine Zustell-Menge wird (Sync, Sender-Keys, ACL).
 */
export function memberDeviceIds(member: MemberDeviceRef): string[] {
  // 5307: card 6's rule on the core (`sync/members.rs` `device_ids`).
  return houseSyncValue<string[]>("memberDeviceIds", { member: deviceRefText(member) });
}

/** 1221: Gehört diese Geräte-ID zu diesem Mitglied (Mitglieds-ID oder Geschwister)? */
export function memberHasDevice(
  member: MemberDeviceRef,
  deviceId: string | null | undefined,
): boolean {
  // 5307: card 6's rule on the core (`sync/members.rs` `has_device`).
  return houseSyncValue<boolean>("memberHasDevice", { member: deviceRefText(member), deviceId: houseText(deviceId) });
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
  // 5326: card 6's rule on the core (`sync/members.rs` `find_at`): the
  // member id first — it always wins, even when another member's (faulty)
  // proof carried the same id — then a sibling. The core answers the
  // member's place, so the caller gets its own object back.
  if (!deviceId) return undefined;
  const at = houseSyncValue<number | undefined>("findSpaceMember", { members: deviceRefsText(members), deviceId: houseText(deviceId) });
  return at === undefined ? undefined : (members as readonly M[])[at];
}

/**
 * 5326: A member list as the core's device rules read it — every member as
 * its ids only (`deviceRefText`); anything that is no list crosses as it is.
 */
function deviceRefsText(members: unknown): string | undefined {
  return Array.isArray(members) ? `[${Array.from(members, (m) => deviceRefText(m) ?? "null").join(",")}]` : houseText(members);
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
  // 5326: card 6's rule on the core (`sync/members.rs` `count_absent`).
  return houseSyncValue<number>("countAbsentPeople", { absences: houseText(absences), members: deviceRefsText(members) });
}

/** 1221: Ist diese Geräte-ID Mitglied des Hauses (eigenes Gerät oder Geschwister)? */
export function isSpaceMemberDevice(
  members: readonly MemberDeviceRef[] | undefined,
  deviceId: string | null | undefined,
): boolean {
  // 5326: card 6's rule on the core (`sync/members.rs` `is_member_device`).
  return houseSyncValue<boolean>("isSpaceMemberDevice", { members: deviceRefsText(members), deviceId: houseText(deviceId) });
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
  // 5326: card 6's rule on the core (`sync/members.rs` `awaits_founder`).
  // Without my own id the exception „my own house" cannot apply — then
  // nothing is claimed (**P14**). For my own house only the direct
  // comparison stands: the founder whose own roster lacks them. NAMED REST:
  // a SECOND device of the founder whose roster lost the founder sees the
  // hint — true for that device, only the text points at the person
  // themselves (**P14**: named rather than hidden).
  return houseSyncValue<boolean>("spaceAwaitsFounder", { space: spaceRefText(space), myDeviceId: houseText(myDeviceId) });
}

/** 5326: A house as `spaceAwaitsFounder` reads it — its founder and its members' ids. */
export function spaceRefText(space: unknown): string | undefined {
  if (!space || typeof space !== "object" || Array.isArray(space)) return houseText(space);
  const s = space as { founderId?: unknown; members?: unknown };
  const parts: string[] = [];
  const founder = houseText(s.founderId);
  if (founder !== undefined) parts.push(`"founderId":${founder}`);
  const members = deviceRefsText(s.members);
  if (members !== undefined) parts.push(`"members":${members}`);
  return `{${parts.join(",")}}`;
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
  // 5326: card 6's rule on the core (`sync/members.rs` `same_person`).
  return houseSyncValue<boolean>("isSameSpacePerson", { members: deviceRefsText(members), a: houseText(a), b: houseText(b) });
}

/**
 * Every id of mine in this house: this device, the member it belongs to and
 * that member's checked devices. "Mine" in a house is asked of the person,
 * never of the one device (7167).
 */
export function houseMyIds(space: { members?: readonly MemberDeviceRef[] }, me: string | null | undefined): ReadonlySet<string> {
  const mine = findSpaceMember(space.members, me);
  return new Set([me ?? "", ...(mine ? memberDeviceIds(mine) : [])].filter(Boolean));
}

/** The id the house knows me by: my member's, on a second device too (7167). */
export function houseMemberId(space: { members?: readonly MemberDeviceRef[] }, me: string): string {
  return findSpaceMember(space.members, me)?.deviceId ?? me;
}

/** Did I make this room, or moderate it — on whichever of my devices (7167)? `myIds` = {@link houseMyIds}. */
export function leadsRoom(myIds: ReadonlySet<string>, room: { creatorId?: string; moderatorId?: string }): boolean {
  return (!!room.creatorId && myIds.has(room.creatorId)) || (!!room.moderatorId && myIds.has(room.moderatorId));
}

/**
 * 1221: Alle Geräte-IDs aller übergebenen Mitglieder — die Zustell-Menge eines
 * Hauses (Sender-Key-Verteilung, Kanal-ACL). Reihenfolge stabil, keine Dubletten.
 */
export function spaceMemberDeviceIds(
  members: readonly MemberDeviceRef[] | undefined,
): string[] {
  // 5307: card 6's rule on the core (`sync/members.rs` `space_device_ids`).
  return houseSyncValue<string[]>("spaceMemberDeviceIds", { members: deviceRefsText(members) });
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
  // No tombstone, nothing to narrow: the member as it is (the core would
  // answer the same; this spares a crossing per member in a big house).
  if (removedDeviceIds.size === 0 && member != null) return member;
  const narrowed = houseSyncValue<M | undefined>("narrowMemberDevices", { member: houseText(member), removedDeviceIds: houseText([...removedDeviceIds]) });
  return narrowed === undefined ? member : narrowed;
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
  /**
   * 4699y (card 0.1.121, designer 4699v): a house appointment holds what a
   * group appointment holds — its time window, repetition, reminders, colour,
   * label (the shapes of `CalendarEvent`). Absent = as every older post: a
   * start time is one hour, none is all day.
   */
  duration?: CalendarEvent["duration"];
  customDurationMinutes?: number;
  endDate?: string;
  rrule?: string;
  exdates?: string[];
  reminders?: EventReminder[];
  color?: string;
  label?: string;
  /** 4699x (card 0.1.121): a house appointment's people (device ids, one per person). */
  people?: string[];
  /**
   * 4699x: „Für alle im Haus sichtbar". `false` = only its author and its
   * people get it whole (`filterPostsForRecipient`); absent = visible, as
   * every older post.
   */
  visibleToAll?: boolean;
  /** 4699x: a stub — its one use is that the receiving device drops its copy. Never kept. */
  hide?: boolean;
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
  /** The newest post this device has, and who wrote it. */
  lastMessageTime?: string;
  lastMessageBy?: string;
  /** 7197k: a newer one a member spoke of in the house sync; it is not here (yet). */
  heardAt?: string;
  heardBy?: string;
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
  fsk: SpaceFskLevel;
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
  fskLevels?: SpaceFskLevel[];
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
  fskRequestable?: SpaceFskLevel[];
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
  // 2957cx: Channel / room ids this device removed, so that no sync brings
  // them back (`space-list-deleted.ts`); to members since 4012ax, the ids of
  // deleted posts too since 4713e.
  listDeletedIds?: string[];
  // 6306: STRICTLY LOCAL (never in `buildSyncPayload`). Channel / room ids an
  // authoritative sync no longer sent here without naming them deleted — this
  // device lost sight of them. Holds back only a stale copy; an authoritative
  // sync that shows them again brings them back (`noteListUnseen`).
  listUnseenIds?: string[];
  // 5937: field → ISO time of the last edit of each plain field (name,
  // description, …), stamped where the edit was made, sent to members; a sync
  // takes such a field only with the newer edit of it (`space-field-stamps.ts`).
  fieldStamps?: Record<string, string>;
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
  //   'sender-keys' — Olm + Sender Keys (heute live, Default fuer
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
  // TODO: Kompat-Pfad entfernen wenn a4 durch — alte Datensätze haben `subrooms` statt `rooms`.
  return houseValue(houseAsk("store", { q: "features", value: houseText(value), fallback: houseText(fallback) }));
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
  try { houseAct("store", { op: "migrate", only: "features" }); } catch { /* ignore */ }
}

// Called by `start-migrations.ts` before the first render (7185: at import the
// core has not run yet), then locked by the marker.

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
//   1. hier, beim Start (`start-migrations.ts`): räumt den BESTAND weg und schreibt ihn zurück;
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
    // The old key has no door any more: its removal is the platform's own call.
    for (const key of ERBFOLGE_ALTSCHLUESSEL) {
      if (localStorage.getItem(key) !== null) localStorage.removeItem(key);
    }
  } catch { /* ignore */ }
  try { houseAct("store", { op: "migrate", only: "succession" }); } catch { /* ignore */ }
}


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
  return houseValue(houseAsk("store", { q: "primaryRole", roles: houseText(roles) }));
}

/**
 * Vollständige Rollen-Liste eines Mitglieds. Fällt auf `[role]` zurück, solange
 * ein Datensatz noch kein `roles` trägt (vor Migration / Sync von Alt-Clients).
 * Nie ein leeres Array für ein Mitglied mit gesetzter `role`.
 */
export function memberRoleList(member: Pick<SpaceMember, "role" | "roles">): (SpaceRole | string)[] {
  // 5327: card 6's rule on the core (`sync/roles.rs`, `members.rs` `role_list`).
  return houseSyncValue<(SpaceRole | string)[]>("memberRoleList", { member: roleRefText(member) });
}

/**
 * 5327: What the core's role rules read of a member — its `role` and
 * `roles` (and `deviceId` where `withId`) and nothing else, so a crossing
 * carries no proofs and bundles. Anything that is no object crosses as it is.
 */
function roleRefText(member: unknown, withId = false): string | undefined {
  return houseText(roleRef(member, withId));
}

function roleRef(member: unknown, withId: boolean): unknown {
  if (!member || typeof member !== "object" || Array.isArray(member)) return member;
  const m = member as { deviceId?: unknown; role?: unknown; roles?: unknown };
  return withId ? { deviceId: m.deviceId, role: m.role, roles: m.roles } : { role: m.role, roles: m.roles };
}

/** 5327: A member list as the core's role rules read it (`roleRef` each). */
function roleRefs(members: unknown, withId = false): unknown {
  return Array.isArray(members) ? Array.from(members, (m) => roleRef(m, withId)) : members;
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
  // 5327: card 6's rule on the core (`sync/roles.rs`).
  return houseSyncValue<boolean>("memberSeesAnySettings", { member: roleRefText(member), customRoles: houseText(customRoles) });
}

/** Trägt das Mitglied die Rolle? Prüft die ganze Rollen-Liste (multi-role). */
export function memberHasRole(member: Pick<SpaceMember, "role" | "roles">, roleId: SpaceRole | string): boolean {
  // 5327: card 6's rule on the core (`members.rs` `has_role`).
  return houseSyncValue<boolean>("memberHasRole", { member: roleRefText(member), roleId: houseText(roleId) });
}

/** 5327: A role change of the core (`{roles, role}`) spread onto the caller's own member. */
function withRoles<M>(member: M, op: string, roleId: unknown, send = true): M {
  const args: Record<string, string | undefined> = { roleId: houseText(roleId) };
  if (send) args.member = roleRefText(member);
  return { ...member, ...houseSyncValue<object>(op, args) };
}

/** Rolle hinzufügen (idempotent). Leitet die Primär-`role` neu ab. */
export function addMemberRole<M extends SpaceMember>(member: M, roleId: SpaceRole | string): M {
  // 5327: card 6's rule on the core (`sync/roles.rs`).
  return withRoles(member, "addMemberRole", roleId);
}

/**
 * Rolle entfernen. Die Liste bleibt nie leer — verliert ein Mitglied seine
 * letzte Rolle, fällt es auf `guest` (Wartezimmer) zurück, statt rollenlos und
 * damit unsichtbar zu werden.
 */
export function removeMemberRole<M extends SpaceMember>(member: M, roleId: SpaceRole | string): M {
  // 5327: card 6's rule on the core (`sync/roles.rs`).
  return withRoles(member, "removeMemberRole", roleId);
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
  // 5327: card 6's rule on the core (`sync/roles.rs`); the member is not read.
  return withRoles(member, "setMemberRole", roleId, false);
}

/**
 * Welche Rollen eine Zuweisung (`setMemberRole`) dem Mitglied wegnehmen würde.
 * Das ist der Text der Rückfrage — sie nennt jede Rolle, die wegfällt.
 */
export function rolesDroppedBySet(
  member: Pick<SpaceMember, "role" | "roles">,
  roleId: SpaceRole | string,
): (SpaceRole | string)[] {
  // 5327: card 6's rule on the core (`sync/roles.rs`).
  return houseSyncValue<(SpaceRole | string)[]>("rolesDroppedBySet", { member: roleRefText(member), roleId: houseText(roleId) });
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
  // 5327: card 6's rule on the core (`sync/roles.rs`).
  return houseSyncValue<boolean>("assignNeedsConfirm", { member: roleRefText(member), roleId: houseText(roleId) });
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
  // 5327: card 6's rule on the core (`sync/roles.rs`): per member its
  // changes, `null` for one left as it is (the caller's own object).
  const changes = houseSyncValue<(object | null)[]>("applyFounderHandover", { members: houseText(roleRefs(members, true)), args: houseText(args) });
  return members.map((m, i) => (changes[i] ? { ...m, ...changes[i] } : m));
}

/**
 * Normalisiert ein (evtl. aus Sync/Bestand stammendes) Mitglied auf das
 * `roles`-Schema: füllt `roles` aus `role` auf, mappt das Alt-Label `member`
 * auf `guest` (in `role` UND `roles`) und leitet `role` als Primär-Rolle ab.
 * Idempotent.
 */
export function normalizeMemberRoles<M extends SpaceMember>(member: M): M {
  return houseValue(houseAsk("store", { q: "normalizeRoles", member: houseText(member) ?? "null" }));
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
export function spaceFskLevels(space: Pick<Space, "fsk" | "fskLevels">): SpaceFskLevel[] {
  // 5329: card 6's rule on the core (`sync/features.rs`).
  return houseSyncValue<SpaceFskLevel[]>("spaceFskLevels", { space: fskRefText(space) });
}

/** 5329: what a house's FSK rule reads — `fsk` and `fskLevels`. */
function fskRefText(space: unknown): string | undefined {
  return houseText(isRecord(space) ? { fsk: space.fsk, fskLevels: space.fskLevels } : space);
}

/** `typeof v === "object" && v !== null` (arrays included). */
function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null;
}

/**
 * 3399 (Aras 3399k): before the web flag, a guest-visible event in a public
 * house was on the web too — it stays there. Every other event gets an
 * explicit `false`, so a house that turns public later puts none of its old
 * events onto the web by itself. Once set, the flag is never touched again.
 */
export function migrateEventWebPublic(posts: SpacePost[], visibility: Space["visibility"] | undefined): SpacePost[] {
  // `null`: nothing to lift — the same array, as before.
  const lifted = houseAsk<string | null>("store", { q: "eventWebFlag", posts: houseText(posts) ?? "null", visibility: houseText(visibility) });
  return lifted === null ? posts : JSON.parse(lifted);
}

/** 3399, 4009bl: what goes onto the web — the web flag alone (the window's „Auf der Webseite zeigen"; an old post carries the guest flag beside it). */
export function isEventOnWeb(p: Pick<SpacePost, "public" | "webPublic">): boolean {
  // 5329: card 6's rule on the core (`sync/features.rs`); only the two flags cross.
  return houseSyncValue<boolean>("isEventOnWeb", { post: houseText(isRecord(p) ? { public: p.public, webPublic: p.webPublic } : p) });
}

export function loadSpaces(): Space[] {
  // The lifts of every older record (core `store.rs`, 3901b): fsk, posts and
  // their web flag (3399), channels, rooms from `subrooms` (a4), reports,
  // members (the old child flag of 3404 out, `joinedAt`, 187i's role list),
  // the custom role rights (225e, 2912am, 2702), features (1170a), the join
  // requirement (415), the pay state, the succession fields (1617). A stored
  // house the lifts cannot read makes the answer an empty list.
  return houseValue(houseAsk("store", { q: "spaces" }));
}

/**
 * Aufgabe 1170a: Permission-Check für das Feature-Toggle-UI.
 * Founder und Admin dürfen Features an/aus schalten, alle anderen nicht.
 */
export function canToggleFeature(space: Pick<Space, "founderId">, member: Pick<SpaceMember, "deviceId" | "role">): boolean {
  // 5327: card 6's rule on the core (`sync/roles.rs`).
  const sp = space && typeof space === "object" && !Array.isArray(space) ? houseText({ founderId: space.founderId }) : houseText(space);
  const mm = member && typeof member === "object" && !Array.isArray(member) ? houseText({ deviceId: member.deviceId, role: member.role }) : houseText(member);
  return houseSyncValue<boolean>("canToggleFeature", { space: sp, member: mm });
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
  // 5329: card 6's rule on the core (`sync/features.rs`). It reads the
  // house's rooms (their number), posts (their badge), FSK set and
  // visibility; the stores outside card 6 are asked with the house's id.
  return houseSyncValue<boolean>("featureHasContent", { space: contentRefText(space), key: houseText(key) }, {
    roomTasks: (id: string) => loadRoomTasks(id).length,
    timetable: (id: string) => getEntriesBySpace(id).length,
    absences: (id: string) => getAbsencesBySpace(id).length,
    wishes: (id: string) => spaceHasWishes(id),
  });
}

/** 5329: what `featureHasContent` reads of a house. */
function contentRefText(space: unknown): string | undefined {
  if (!isRecord(space)) return houseText(space);
  const { rooms, posts } = space;
  return houseText({
    id: space.id,
    rooms: Array.isArray(rooms) ? rooms.map(() => null) : rooms,
    posts: Array.isArray(posts) ? posts.map((p) => (isRecord(p) ? { badge: p.badge } : p)) : posts,
    fsk: space.fsk,
    fskLevels: space.fskLevels,
    visibility: space.visibility,
  });
}

export function createGlobalChannel(spaceId: string): SpaceChannel {
  // 5329: card 6's rule on the core (`sync/features.rs`): `ch-global-<id>`,
  // read by founder, admin and guest, written by founder and admin, public
  // (1171a — the global chat is the welcome view for new guests), now.
  return houseSyncValue<SpaceChannel>("createGlobalChannel", { spaceId: houseText(spaceId) });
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
  const ok = houseAct<boolean>("store", { op: "save", spaces: JSON.stringify(spaces) });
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
  const answer = houseAsk<string | null>("look", { q: "appearance", id: spaceId });
  // `null`: the id names a member of `Object.prototype` — read as it was.
  return answer === null ? ({} as Record<string, SpaceAppearance>)[spaceId] : JSON.parse(answer);
}
// 194b: Gibt zurück, ob das Speichern geklappt hat. Bei vollem localStorage
// (QuotaExceededError) ist das `false` — der Aufrufer zeigt dann eine Meldung,
// statt den Fehler stumm zu schlucken.
export function saveAppearance(spaceId: string, app: SpaceAppearance): boolean {
  return houseAct<boolean>("look", { op: "save", id: spaceId, app: JSON.stringify(app) });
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
  // Schriftfarbe nur als eines der zwei bekannten Wörter, der Look nur als
  // bekanntes Paar (`sanitizeSpaceLook`) — der Sync-Sender ist jedes Mitglied.
  return houseValue(houseAsk("look", { q: "sanitize", raw: houseText(raw) }));
}

/**
 * Gewählte Schriftfarbe eines Hauses — der eine Lese-Weg für die Flächen, die
 * die volle Haus-Farbe tragen (Haus-Kachel, Haus-Kopf, Wurzel-Kachel im
 * Knoten-Baum, Raum-Avatar, Haus-Marker). `undefined` = nichts gewählt.
 */
export function loadSpaceTextColor(spaceId: string): SpaceTextColor | undefined {
  return houseValue(houseAsk("look", { q: "textColor", id: spaceId }));
}

/**
 * Look eines Hauses (0.1.54 / 6.86) — der eine Lese-Weg. `undefined` = das Haus
 * hat keinen gesetzt, dann wird nichts angewendet. Ob das MITGLIED ihn sehen
 * will, steht hier bewusst nicht mit drin: das ist seine lokale Sache
 * (`isSpaceLookOff` in space-look.ts) und nicht die Wahl des Hauses.
 */
export function loadSpaceLook(spaceId: string): SpaceLook | undefined {
  return houseValue(houseAsk("look", { q: "look", id: spaceId }));
}

// Aufgabe 1171b: Lokaler „gesehen"-Status pro Empfänger. Wird NICHT mitgesendet —
// jeder Empfänger einer Rolle hat seine eigene Inbox-Sicht. Map: `{ [reportId]: true }`.
export const REPORT_SEEN_KEY = localKey("aregoland_space_report_seen", {
  stays: "device",
  why: "Welche Meldungen auf DIESEM Gerät als gesehen markiert sind.",
});

export function loadReportSeen(): Record<string, true> {
  return JSON.parse(houseAsk<string>("store", { q: "seenAll" }));
}
export function isReportSeen(reportId: string): boolean {
  return houseAsk<boolean>("store", { q: "seen", id: reportId });
}
export function markReportSeen(reportId: string) {
  houseAct("store", { op: "markSeen", id: reportId });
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
 * Eine Löschung steckt nicht im Merge: seit 4713e legt das löschende Gerät
 * die Post-id in `listDeletedIds`, der Empfänger nimmt den Post heraus, wenn
 * der Absender ihn löschen darf (`space-posts-deleted.ts`).
 * Ergebnis ist nach `createdAt` absteigend sortiert (neueste zuerst, wie die UI
 * sie beim Erstellen voranstellt) — deterministische Reihenfolge über Geräte.
 */
export function mergeSpacePosts(local: SpacePost[] | undefined, remote: SpacePost[] | undefined): SpacePost[] {
  // The core answers nothing for "unchanged" (no remote list): the caller's own list.
  return houseSyncValue<SpacePost[] | undefined>("mergeSpacePosts", { local: houseText(local), remote: houseText(remote) }) ?? local ?? [];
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
  return houseSyncValue("filterReportsForRecipient", { reports: houseText(reports), recipientId: houseText(recipientId), members: houseText(members) });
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
  return houseSyncValue("mergeIncomingReports", { local: houseText(local), remote: houseText(remote), myDeviceId: houseText(myDeviceId), members: houseText(members) });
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
  return houseSyncValue("filterPostsForRecipient", { posts: houseText(posts), recipientId: houseText(recipientId), members: houseText(members) });
}

/**
 * 4699x: what this device keeps of the house's posts after a sync's union
 * merge — the sender's sight (`filterPostsForRecipient`) for me, a stub and a
 * hidden house appointment that is not mine dropped (core `keepPostsForMe`).
 */
export function keepPostsForMe(
  posts: SpacePost[] | undefined,
  myDeviceId: string | undefined,
  members: Pick<SpaceMember, "deviceId" | "role" | "roles" | "memberDevices">[] | undefined,
): SpacePost[] {
  return houseSyncValue("keepPostsForMe", { posts: houseText(posts), me: houseText(myDeviceId), members: houseText(members) });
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
  return houseSyncValue("filterChannelsForRecipient", { channels: houseText(channels), recipientId: houseText(recipientId), members: houseText(members) });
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
  return houseSyncValue("filterRoomsForRecipient", { rooms: houseText(rooms), recipientId: houseText(recipientId), members: houseText(members), founderId: houseText(founderId) });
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
  return houseSyncValue("filterMembersForRecipient", { members: houseText(members), recipientId: houseText(recipientId) });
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

/** The audience's members and deciding device as the core reads them. */
function childArgs(ctx: ChildDataAudience, args: Record<string, string | undefined>): Record<string, string | undefined> {
  return { ...args, members: houseText(ctx.members), myDeviceId: houseText(ctx.myDeviceId) };
}

/** The audience's `guardiansOf` as the core asks it. */
function childRules(ctx: ChildDataAudience): HouseSyncRules {
  return { guardians: (childId: string) => [...ctx.guardiansOf(childId)] };
}

export function mayReceiveChildData(
  childId: string,
  recipientId: string | undefined,
  ctx: ChildDataAudience,
): boolean {
  return houseSync<boolean>("mayReceiveChildData", childArgs(ctx, { childId: houseText(childId), recipientId: houseText(recipientId) }), childRules(ctx));
}

/** 3404: The child configurations of a house the recipient may hold (see {@link ChildDataAudience}). */
export function filterChildConfigsForRecipient(
  configs: readonly ChildScheduleConfig[] | undefined,
  recipientId: string | undefined,
  ctx: ChildDataAudience,
): ChildScheduleConfig[] {
  return houseSyncValue("filterChildConfigsForRecipient", childArgs(ctx, { configs: houseText(configs), recipientId: houseText(recipientId) }), childRules(ctx));
}

/**
 * 3404: The audience of this device's own house data — what both send paths use.
 * 7107: „me" is the id this Haus knows the device by. With the main id a member
 * under a separate profile did not find its own row: neither its other devices'
 * bundles nor what only they may hold went out.
 */
export function localChildDataAudience(space: Pick<Space, "id" | "members">): ChildDataAudience {
  return {
    members: space.members,
    myDeviceId: hausDeviceId(space.id) ?? undefined,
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
  const a = houseSyncValue<{ founder: boolean; admin: boolean; self: boolean; role: string; perms: (keyof CustomRole["permissions"])[]; sections: string[] }>("spaceSyncSenderAuthority", { input: houseText(input) });
  return { ...a, perms: new Set(a.perms), sections: new Set(a.sections) };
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
  | "attachmentCloudFolder"
  // 5947: tombstones on OTHER members in the roster merge (`removeMembers`).
  | "removals"
  // 5948: new members in the roster merge (`inviteMembers`).
  | "adds";

/**
 * May this sender change `field`? Founder, admin and my own devices may change
 * everything; everyone else only what one of his custom roles grants. A field
 * that is not granted keeps its LOCAL value — the rest of the sync (posts,
 * roster union, reward ledger) still applies.
 */
export function spaceSyncSenderMay(auth: SpaceSyncSenderAuthority, field: SpaceSyncGatedField): boolean {
  return houseSync<boolean>("spaceSyncSenderMay", { auth: houseText({ ...auth, perms: [...auth.perms], sections: [...auth.sections] }), field });
}

/**
 * Receive check for the attachment-storage pointer (`Space.attachmentCloudFolder`).
 * `undefined` = cleared or malformed. Only the non-secret shape passes: a folder
 * id and a short, sorted provider chain of plain names.
 */
export function sanitizeAttachmentCloudFolder(raw: unknown): Space["attachmentCloudFolder"] {
  return houseSyncValue("sanitizeAttachmentCloudFolder", { raw: houseText(raw) });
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
  // `lastMessage` and the time of a post held here never come from the wire;
  // what a member says of a newer one goes to `heardAt` (unread dot), only
  // forward and clamped against the clock (in the core).
  return houseSyncValue<SpaceChannel[] | undefined>("mergeSpaceChannels", { local: houseText(local), remote: houseText(remote), nowMs: syncNowText(nowMs) }) ?? local ?? [];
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
  return houseSyncValue("listDeletionGate", { args: houseText(args) });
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
  return houseSync<boolean>("syncLeavesDeletionsOpen", syncArgsText(args));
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
  return houseSyncValue("channelsRemovedBySync", syncArgsText(args));
}

/** `nowMs` as the house sync reads it: a number's JSON, the non-finite ones as text (absent = the core's clock). */
function syncNowText(nowMs: unknown): string | undefined {
  if (nowMs === undefined) return undefined;
  return JSON.stringify(typeof nowMs === "number" && !Number.isFinite(nowMs) ? String(nowMs) : nowMs);
}

/** The `args` of `channelsRemovedBySync` / `syncLeavesDeletionsOpen`: their JSON, and `nowMs` beside them when it is a number. */
function syncArgsText(args: unknown): Record<string, string | undefined> {
  const nowMs = (args as { nowMs?: unknown } | null | undefined)?.nowMs;
  return { args: houseText(args), nowMs: typeof nowMs === "number" ? syncNowText(nowMs) : undefined };
}

/**
 * The later of the local and the incoming `lastMessageTime` (ISO string). The
 * incoming value is checked (parsable, short) and clamped to now + 5 min, so a
 * far-future stamp cannot pin the unread dot on.
 */
export function laterChannelActivity(local: string | undefined, incoming: unknown, nowMs: number = Date.now()): string | undefined {
  return houseSyncValue("laterChannelActivity", { local: houseText(local), incoming: houseText(incoming), nowMs: syncNowText(nowMs) });
}

/**
 * Activity-only merge for a sender who may not change the channel structure
 * (`spaceSyncSenderMay(..., 'channels')` false): no channel is added and no
 * ACL field changes — only `heardAt` of channels this device already holds
 * moves forward.
 */
export function mergeChannelActivityOnly(local: SpaceChannel[] | undefined, remote: readonly { id?: unknown; lastMessageTime?: unknown }[] | undefined, nowMs: number = Date.now()): SpaceChannel[] {
  return houseSyncValue<SpaceChannel[] | undefined>("mergeChannelActivityOnly", { local: houseText(local), remote: houseText(remote), nowMs: syncNowText(nowMs) }) ?? local ?? [];
}

/** Same as `mergeChannelActivityOnly` for the channels inside rooms this device already holds. */
export function mergeRoomChannelActivityOnly(local: Room[] | undefined, remote: readonly { id?: unknown; channels?: unknown }[] | undefined, nowMs: number = Date.now()): Room[] {
  return houseSyncValue<Room[] | undefined>("mergeRoomChannelActivityOnly", { local: houseText(local), remote: houseText(remote), nowMs: syncNowText(nowMs) }) ?? local ?? [];
}

/**
 * 237g: Union-Merge eingehender Räume in die lokale Raum-Liste (per `id`).
 * Vereint die bislang in use-inbox-listener.ts inline gepflegte Logik und ersetzt
 * im Meta-WS-Pfad (SpacesScreen) das frühere „lokalen Stand behalten, Remote
 * ignorieren". Bei gemeinsamer id: jüngerer `createdAt` gewinnt die Raum-Felder,
 * `memberIds` werden vereinigt, verschachtelte Kanäle per `mergeSpaceChannels`
 * vereinigt (ein gefilterter Remote-Raum darf nie lokale Kanäle wegnehmen).
 * Lösch-Tombstones propagieren NICHT (bewusst, siehe `mergeSpaceChannels`).
 *
 * 2949r: the room's cloud folder as its own last-writer-wins field. The newer
 * `cloudFolderSetAt` wins — an unset (no folder) as well, which before never
 * reached anyone (an absent field kept the old value). Equal stamps: the larger
 * folder id, so every device ends on the same value. A stamp more than five
 * minutes ahead counts as now. Without stamps on either side: the old rule.
 * (524bx: it converges apart from the `createdAt` LWW, like `memberIds` and
 * the channels; the bridge device holds the canonical truth, space-room-cloud.ts.)
 */
export function mergeSpaceRooms(local: Room[] | undefined, remote: Room[] | undefined): Room[] {
  return houseSyncValue<Room[] | undefined>("mergeSpaceRooms", { local: houseText(local), remote: houseText(remote) }) ?? local ?? [];
}

// 1274: the guest list (`GUEST_SYNC_FIELDS`) — what a non-member of a listed
// house gets — lives in the core with its reasons
// (`core/src/cards/house/sync/payload.rs`, 4007a).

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
  // A function as `versionMeta` (a house id named like an `Object.prototype`
  // member) crosses as the mark: truthy, absent from JSON.
  const v = (full as unknown as { versionMeta?: unknown } | null | undefined)?.versionMeta;
  const text = typeof v === "function" ? houseText({ ...full, versionMeta: STORE_FUNCTION }) : houseText(full);
  return houseSyncValue("guestSyncPayload", { full: text });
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
  return houseSync<boolean>("spaceIsListed", { visibility: houseText(space.visibility) });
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
  // `filterMembersForRecipient`. The core decides; a member gets the caller's
  // own object back.
  const cut = houseSyncValue<"member" | "guest" | undefined>("syncPayloadForRecipient", { members: houseText(space.members), visibility: houseText(space.visibility), recipientId: houseText(recipientId) });
  if (cut === "member") return full;
  return cut === "guest" ? guestSyncPayload(full) : null;
}

/** 4007a: the mark of a store value that is a function (`payload.rs`). */
const STORE_FUNCTION = { "\u0000f": 1 } as const;

/**
 * 4007a: the web's answers to the payload's questions about a roster row's
 * bundles (`payload.rs`): `ownOffer(id)` — `null` when the id is not one of
 * my identities, else the JSON text of that identity's own offer;
 * `rosterOffer(id)` — the JSON text of the offer the account roster learned
 * checked (3305) or, for a profile's device, the kept one (7107), or `null`. Offers cross as text to keep their member order.
 */
function bundleRules(): HouseSyncRules {
  let roster: Map<string, ReturnType<typeof getAccountRoster>[number]> | undefined;
  return {
    ownOffer: (id: string) => {
      const me = ownIdentityForDevice(id);
      return me ? JSON.stringify(ownBundleOffer(me, loadLocalSignalBundle(id))) : null;
    },
    rosterOffer: (id: string) => {
      roster ??= new Map(getAccountRoster().map((d) => [d.deviceId, d]));
      const d = roster.get(id);
      if (d?.signalBundle && d.publicKeyJwk) return JSON.stringify({ publicKeyJwk: d.publicKeyJwk, bundle: d.signalBundle });
      // 7107: a further identity's devices are not in the account roster.
      const sibling = d ? null : siblingBundleOffer(id);
      return sibling ? JSON.stringify(sibling) : null;
    },
  };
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
  return houseSyncValue("memberBundleField", { m: houseText(m), me: houseText(loadIdentity()?.deviceId) }, bundleRules());
}

/** 3510bh: at most this many other-device bundles per member entry. */
export const MAX_DEVICE_BUNDLES = 16;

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
  // 4007a: the state is put together in the core (`payload.rs`); this
  // device's stores are read here, in the order the web read them. Bild-Bytes
  // reisen NICHT inline (814): the core keeps only the emoji icon, banner,
  // text colour and look of the appearance, and the image refs.
  const id = space.id;
  const appearance = loadAppearance(id) as unknown;
  const imageRefs = loadSpaceImageRefs(id) as unknown;
  const audience = localChildDataAudience(space);
  const templates = loadTemplatesForSpace(id);
  const timetable = getEntriesBySpace(id);
  const holidays = getHolidaysBySpace(id);
  const configs = getConfigsBySpace(id);
  const version = SpaceVersionStore.get(id) as unknown;
  // A store value under an `Object.prototype` name is a function: it reads like `{}`.
  const asObject = (v: unknown) => (v !== null && typeof v === "object" ? v : {});
  const out = houseSyncValue<SpaceSyncPayload | null>("buildSyncPayload", {
    space: houseText(space),
    recipientId: houseText(recipientId),
    appearance: houseText(asObject(appearance)),
    imageRefs: houseText(asObject(imageRefs)),
    me: houseText(audience.myDeviceId),
    templates: houseText(templates),
    timetable: houseText(timetable),
    holidays: houseText(holidays),
    configs: houseText(configs),
    version: houseText(typeof version === "function" ? STORE_FUNCTION : version),
  }, { ...bundleRules(), ...childRules(audience) });
  // 6553: a house on MLS says so to its members (a member's full payload
  // carries `removedMembers`, a guest's never). Before, only the founder's
  // own copy held the mark: a member device never read its house as MLS and
  // never offered the house's node a KeyPackage, so a device that joined
  // while no founder device was on stayed outside the group.
  if (out && space.encryptionProtocol === "mls" && "removedMembers" in out) {
    out.encryptionProtocol = "mls";
  }
  return out;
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
  // 5330: card 6's order on the core (`sync/members.rs` `name_info`): my own
  // local nickname (0.1.60: the cascade holds everywhere), the member's own
  // name unless it is a device id, for a device of one of my OTHER identities
  // that identity's name (3301 H1), the name this device knows, the AL-ID
  // that travelled in the roster (the last readable answer before the
  // placeholder — never the raw device id). The look-ups stay here and are
  // asked only when the ones before gave nothing; all of them stand BEHIND
  // the memo (they read localStorage pots, the channel list asks per message).
  // The AL-ID belongs in the memo key: else one call without it would hand
  // its answer to another with it in the same pass.
  const me = loadIdentity()?.deviceId;
  const info = houseSyncValue<{ name: string; known: boolean }>("memberNameInfo", {
    member: houseText({ deviceId: member.deviceId, displayName: member.displayName, alId: member.alId }),
    me: houseText(me),
    unknown: houseText(i18n.t("menschen.unknownLabel")),
  }, {
    nick: (id: string) => localContactNickname(id),
    ownName: (id: string) => ownIdentityForDevice(id)?.displayName ?? null,
    known: (id: string, myId: string | undefined) => resolveKnownMemberName(id, myId ?? ""),
  });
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
  // The core answers the merged members, or nothing when no new award came.
  const members = houseSyncValue<SpaceMember[] | undefined>("mergeRewardAwardsOnly", { existing: houseText(existing), incoming: houseText(incoming) });
  return members === undefined ? { members: existing ?? [], changed: false } : { members, changed: true };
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
  return houseSyncValue("mergeSpaceMembers", { existing: houseText(existing), incoming: houseText(incoming), opts: houseText(opts) });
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
  /**
   * 5947: the AUTHENTICATED sender of the sync, for its tombstones. When set
   * (also `''` = unknown sender: none), an incoming tombstone on another
   * member only counts from the founder (one of the founder's devices) or
   * when `removalSenderMay` — the sender may remove members by MY roster and
   * rights table (`spaceSyncSenderMay(auth, 'removals')`). Anyone else only
   * lays its own member's farewell. Absent = as before (local callers, tests).
   */
  removalSenderDeviceId?: string;
  removalSenderMay?: boolean;
  /**
   * 5948 (the 2912w rule): the AUTHENTICATED sender of the sync, for the
   * members it brings. When set (also `''` = unknown sender) and the local
   * roster is not empty, a member unknown here is only taken from the founder
   * (one of the founder's devices) or when `addSenderMay` — the sender may add
   * members by MY roster and rights table (`spaceSyncSenderMay(auth, 'adds')`:
   * admin, `inviteMembers`, my own devices) — or when the member carries a
   * verified role grant (`grantedAt`: deviceId → `granted_at` ms, from
   * `computeBestGrants`). From anyone else a `joinedAt` counts only up to that
   * grant time (no grant: the local anchor stays), and an old payload without
   * `removedMembers` is read as a union without removals. Absent = as before.
   */
  addSenderDeviceId?: string;
  addSenderMay?: boolean;
  grantedAt?: Readonly<Record<string, number>>;
}

/** Obergrenze der Tombstone-Liste — Schutz vor Flutung durch manipulierte
 * Payloads. Bei Überlauf fliegen die ältesten Entfernungen zuerst: die haben
 * alle aktiven Geräte längst gesehen. */
export const MAX_REMOVED_MEMBERS = 500;

/**
 * Empfangs-Härtung für Tombstones: nur wohlgeformte Einträge (nicht-leere
 * `deviceId`, parsebares `removedAt`), Zukunfts-Stempel gekappt, pro `deviceId`
 * nur der jüngste, absteigend nach `removedAt` sortiert und auf
 * `MAX_REMOVED_MEMBERS` gedeckelt.
 */
export function sanitizeRemovedMembers(raw: unknown, nowMs: number): RemovedSpaceMember[] {
  return houseSyncValue("sanitizeRemovedMembers", { raw: houseText(raw), nowMs: houseText(nowMs) });
}

/** Tombstone für `deviceId` anhängen (bestehenden ersetzen) — für die lokale
 * Entfern-Stelle. Deckelt wie der Merge. */
export function addRemovedMember(
  removed: RemovedSpaceMember[] | undefined,
  deviceId: string,
  removedAt: string,
): RemovedSpaceMember[] {
  return houseSyncValue("addRemovedMember", { removed: houseText(removed), deviceId: houseText(deviceId), removedAt: houseText(removedAt) });
}

/** Tombstone für `deviceId` abräumen — für die lokalen Hinzufüge-Stellen
 * (Re-Join: die neue Mitgliedschaft überstimmt die alte Entfernung). */
export function clearRemovedMember(
  removed: RemovedSpaceMember[] | undefined,
  deviceId: string,
): RemovedSpaceMember[] {
  return houseSyncValue("clearRemovedMember", { removed: houseText(removed), deviceId: houseText(deviceId) });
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
  return houseSyncValue("mergeSpaceRoster", {
    local: houseText(local), incoming: houseText(incoming), founderId: houseText(founderId),
    selfDeviceId: houseText(selfDeviceId), opts: houseText(opts),
  });
}

export const ORDER_KEY = localKey("aregoland_spaces_order", {
  stays: "unserved",
  why: "Die selbst gewählte Reihenfolge der Häuser liegt nur auf diesem Gerät.",
});

export function applyOrder(spaces: Space[]): Space[] {
  try {
    // The ids (`undefined` marked) and whether each house is there at all;
    // the core answers the positions, so the houses keep their identity.
    const ids = spaces.map(s => (s.id === undefined ? HOUSE_UNDEFINED : s.id));
    const at = houseAsk<number[]>("store", { q: "order", ids: JSON.stringify(ids), truthy: spaces.map(s => !!s) });
    return at.map(i => spaces[i]);
  } catch { return spaces; }
}

export function saveOrder(spaces: Space[]) {
  houseAct("store", { op: "saveOrder", ids: JSON.stringify(spaces.map(s => s.id)) });
}

// ── Invite Payload ──

export function createInvitePayload(space: Space, role: SpaceRole, ttlMs: number): string {
  // 4009v: built by the core (`invite_actions.rs`); the web gives the random nonce.
  const view = {
    id: space.id, name: space.name, description: space.description, template: space.template, founderId: space.founderId,
    members: space.members.map((m) => ({ role: m.role, displayName: m.displayName })),
  };
  return houseServerSync<string>("createInvitePayload", { space: houseText(view), role: houseText(role), ttlMs: houseText(ttlMs) }, {
    random: (n: number) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, "0")).join(""),
  });
}

export const ROLE_ORDER: SpaceRole[] = ["founder", "admin", "guest"];
export const ROLE_COLORS: Record<SpaceRole, { bg: string; text: string }> = {
  founder: { bg: "bg-warning-soft", text: "text-warning" },
  admin: { bg: "bg-danger-soft", text: "text-danger" },
  guest: { bg: "bg-surface-2", text: "text-fg-muted" },
};

type SightRole = SpaceRole | string | readonly (SpaceRole | string)[] | undefined;

/**
 * 5328: The sight rules as the core reads them (`role` one role or a list, the
 * subject sliced to the fields the rule reads, `null`/`undefined` crossing as
 * themselves so the core throws where the code did).
 */
function sightAsk(op: string, role: SightRole, key: "content" | "channel", subject: unknown): boolean {
  return houseSyncValue<boolean>(op, { role: houseText(role), [key]: houseText(subject) });
}

/**
 * Who sees content (posts, tasks; 1171a/187i, on card 6's core since 5328,
 * `core/src/cards/house/sync/members.rs`): founder and admin see all, `public`
 * is for everyone, a plain guest sees nothing else, any other role by
 * `readRoles` — and all where that is empty. A role list sees when any of its
 * roles may.
 */
export function canSeeContent(
  role: SightRole,
  content: { public?: boolean; readRoles?: readonly (SpaceRole | string)[] },
): boolean {
  const c = content as { public?: unknown; readRoles?: unknown } | null | undefined;
  return sightAsk("canSeeContent", role, "content", c == null ? c : { public: c.public, readRoles: c.readRoles });
}

/**
 * Who sees a chat (1173b/187i, core since 5328): global and public chats for
 * everyone, any other only by `readRoles` — no founder/admin bypass, an empty
 * list is nobody.
 */
export function canSeeChannel(
  role: SightRole,
  channel: { public?: boolean; isGlobal?: boolean; readRoles?: readonly (SpaceRole | string)[] },
): boolean {
  const c = channel as { public?: unknown; isGlobal?: unknown; readRoles?: unknown } | null | undefined;
  return sightAsk("canSeeChannel", role, "channel", c == null ? c : { public: c.public, isGlobal: c.isGlobal, readRoles: c.readRoles });
}

/**
 * Who writes in a chat (182c/187i, core since 5328): only by `writeRoles`, an
 * empty or missing list lets nobody write. Read when sending (the lock in the
 * screen) and when receiving (processIncomingMsg drops a sender without the
 * right). Custom roles by their name.
 */
export function canWriteChannel(
  role: SightRole,
  channel: { writeRoles?: readonly (SpaceRole | string)[] },
): boolean {
  const c = channel as { writeRoles?: unknown } | null | undefined;
  return sightAsk("canWriteChannel", role, "channel", c == null ? c : { writeRoles: c.writeRoles });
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
  // 4010a: on the core (`core/src/cards/house/rights.rs`).
  return houseRights("restrictedChannelAcls", { members: houseText(members), channels: houseText(channels) });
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
  return houseRights("callAcl", { members: houseText(members) });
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
  return houseRights("memberCanModerateCalls", { member: houseText(member), customRoles: houseText(customRoles) });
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
  return houseRights("callModeratorAcl", { members: houseText(members), customRoles: houseText(customRoles) });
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
  return houseRights("memberCanModerateBlocks", { member: houseText(member), customRoles: houseText(customRoles), adminAllowed: houseText(adminAllowed) });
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
  return houseRights("moderateAcl", { members: houseText(members), customRoles: houseText(customRoles), adminAllowed: houseText(adminAllowed) });
}

// 181c: Custom-Rollen sind über ihren NAMEN an alles gebunden
// (member.role, channel.readRoles/writeRoles, room.channels[].read/writeRoles),
// nicht über ihre id. Wird eine Rolle umbenannt oder gelöscht, müssen alle
// diese Referenzen mitgezogen werden — sonst verwaisen Mitglieder still und
// in den Kanal-Listen bleiben tote Rollen-Namen stehen.
// 5327: card 6's rules on the core (`sync/roles.rs`).

/**
 * 5327: The parts of a house the core's rename and removal read — the
 * members' roles, the chats, every room's chats; anything that is no object
 * or list crosses as it is.
 */
function roleSpaceText(space: unknown): string | undefined {
  if (!space || typeof space !== "object" || Array.isArray(space)) return houseText(space);
  const s = space as { members?: unknown; channels?: unknown; rooms?: unknown };
  const rooms = Array.isArray(s.rooms)
    ? s.rooms.map((rm: unknown) => (rm && typeof rm === "object" && !Array.isArray(rm) ? { channels: (rm as { channels?: unknown }).channels } : rm))
    : s.rooms;
  return houseText({ members: roleRefs(s.members), channels: s.channels, rooms });
}

/** 5327: The core's answer for a house spread onto the caller's own house. */
function withSpaceRoles(space: Space, changes: { members: (object | null)[]; channels: SpaceChannel[]; rooms: SpaceChannel[][] }): Space {
  return {
    ...space,
    members: space.members.map((m, i) => (changes.members[i] ? { ...m, ...changes.members[i] } : m)),
    channels: changes.channels,
    rooms: (space.rooms ?? []).map((rm, i) => ({ ...rm, channels: changes.rooms[i] })),
  };
}

/** Benennt eine Custom-Rolle space-weit um: Mitglieder, Kanäle des Hauses und
 *  Kanäle in allen (verschachtelten) Räumen tragen danach den neuen Namen. */
export function renameRoleInSpace(space: Space, oldName: string, newName: string): Space {
  // `null`: the same name — the caller's own house.
  const changes = houseSyncValue<Parameters<typeof withSpaceRoles>[1] | undefined>("renameRoleInSpace", { space: roleSpaceText(space), oldName: houseText(oldName), newName: houseText(newName) });
  return changes === undefined ? space : withSpaceRoles(space, changes);
}

/** Entfernt eine Custom-Rolle space-weit: betroffene Mitglieder fallen auf
 *  „guest" zurück, der Name wird aus allen Kanal-Rollen-Listen gestrichen. */
export function removeRoleFromSpace(space: Space, name: string): Space {
  return withSpaceRoles(space, houseSyncValue("removeRoleFromSpace", { space: roleSpaceText(space), name: houseText(name) }));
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

export function isHighRole(r: SpaceRole): boolean {
  // 5329: card 6's rule on the core (`sync/features.rs`).
  return houseSyncValue<boolean>("isHighRole", { role: houseText(r) });
}

// ── Template Definitions ──

// Aufgabe 1170a/1266 (5329: card 6's rules on the core, `sync/features.rs`):
// every feature off, the legacy keys on (3382cg — an older peer still shows
// them as switches and should see the truth), the named keys on; with
// protection `fsk` too — the strictest defaults of Aras' protection path,
// `fsk` is a required feature every template carries.
export function featuresFromKeys(...keys: Exclude<keyof SpaceFeatures, LegacyFeatureKey>[]): SpaceFeatures {
  return houseSyncValue<SpaceFeatures>("featuresFromKeys", { keys: houseText(keys) });
}

export function featuresWithProtection(...keys: Exclude<keyof SpaceFeatures, LegacyFeatureKey>[]): SpaceFeatures {
  return houseSyncValue<SpaceFeatures>("featuresWithProtection", { keys: houseText(keys) });
}

/** 5329: a template's default features, from the core (a fresh set each read). */
function templateFeatures(id: SpaceTemplate): SpaceFeatures {
  return houseSyncValue<SpaceFeatures>("templateFeatures", { template: houseText(id) });
}

// 2996r: family, school, club and work start with „Räume" on — the house cloud
// lives inside a room, and with „Räume" off there is no way to make one (2956am).
// 5329: the picker's look stays here; the defaults are the core's
// (`templateFeatures`), read when asked.
export const TEMPLATES: {
  id: SpaceTemplate;
  icon: typeof Home;
  color: string;
  gradient: string;
  defaultFeatures: SpaceFeatures;
}[] = [
  {
    id: "family", icon: Home, color: "text-icon-pink", gradient: "from-pink-600 to-rose-500",
    get defaultFeatures() { return templateFeatures(this.id); },
  },
  {
    id: "school", icon: School, color: "text-accent", gradient: "from-blue-600 to-cyan-500",
    get defaultFeatures() { return templateFeatures(this.id); },
  },
  {
    id: "club", icon: Heart, color: "text-warning", gradient: "from-orange-600 to-amber-500",
    get defaultFeatures() { return templateFeatures(this.id); },
  },
  {
    id: "work", icon: Briefcase, color: "text-icon-indigo", gradient: "from-indigo-600 to-violet-500",
    get defaultFeatures() { return templateFeatures(this.id); },
  },
  {
    id: "government", icon: Landmark, color: "text-icon-green", gradient: "from-emerald-600 to-teal-500",
    get defaultFeatures() { return templateFeatures(this.id); },
  },
  {
    id: "community", icon: Globe, color: "text-icon-violet", gradient: "from-purple-600 to-fuchsia-500",
    get defaultFeatures() { return templateFeatures(this.id); },
  },
  {
    id: "custom", icon: Wrench, color: "text-fg-muted", gradient: "from-gray-600 to-gray-500",
    get defaultFeatures() { return templateFeatures(this.id); },
  },
];

// 4680b: a template that names roles in its line under the picker creates
// them, so a new member can be given one right away — the founder does not
// have to build them first. Templates whose line names no role (Amt /
// Gemeinde, Community, Benutzerdefiniert) start with the built-in roles only.
// The names are the founder's language at founding time; after that they are
// the house's own role names like any the founder types (renamable, 181c).
// 5329: which roles, their colours and rights are the core's
// (`templateRoles`); the name's text and the id are the web's.

/** 4680b: the roles a new house of this template starts with (none for most). */
export function templateCustomRoles(template: SpaceTemplate, newId: () => string): CustomRole[] {
  const specs = houseSyncValue<{ nameKey: string; color: string; permissions: CustomRole["permissions"] }[]>("templateRoles", { template: houseText(template) });
  return specs.map(spec => ({ id: newId(), name: i18n.t(`spaces.${spec.nameKey}`), color: spec.color, permissions: spec.permissions }));
}

// 3306: houses are for organisations — family and friends belong in the
// circle. „family" stays in TEMPLATES only so houses made from it before keep
// their look and defaults; the picker offers the core's list.
export function offeredTemplates(): typeof TEMPLATES {
  const ids = houseSyncValue<SpaceTemplate[]>("offeredTemplates", {});
  return ids.map((id) => getTemplate(id));
}

export function getTemplate(id: SpaceTemplate) {
  const at = houseSyncValue<SpaceTemplate>("templateOf", { template: houseText(id) });
  return TEMPLATES.find(t => t.id === at) ?? TEMPLATES[TEMPLATES.length - 1];
}
