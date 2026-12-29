import { appLocale } from "@/app/lib/clock-format";
import { NO_NAME, wireName } from "@/app/lib/shareable-name";
import { useState, useEffect, useMemo, useRef, useCallback, type ReactNode } from "react";
import SelectField from "@/app/components/SelectField";
import { Award, Shield, ChevronRight, Baby, Lock, QrCode, X, Phone, Bell, Globe, HeartHandshake, Camera, Pencil, Save, Plus, Settings, History, ShieldCheck, Download, Check, LayoutGrid, MapPin, Link as LinkIcon, Trash2, Inbox, Layers, UserPlus, UserMinus, Moon, Smartphone, Cloud, Loader2, Users, UserCog, Calendar } from "lucide-react";
import { motion } from "@/app/components/ui/motion";
import { loadIdentity, createChildLinkPayload, decodeChildLinkPayload, getSigningKey, buildWhoamiUrl, removeVerwalter, getVerwalter, type LinkedChild, type ChildLinkCode } from "@/app/auth/identity";
import { revokeUnusedGuardianAnchor } from "@/app/lib/guardian-anchors";
import { isChildSelfDetermined, isSelfDeterminedLevel, isChildAccount as readIsChildAccount, loadFskLevel } from "@/app/lib/child-lock";
import { ensureAccountKeyCert } from "@/app/lib/account-key-cert";
import { loadFsk, type GuardianFskLevel } from "@/app/auth/fsk";
import { readLocal } from "@/app/lib/local-store";
import { signData, isDeviceId } from "@/app/auth/crypto";
import { childLinkErrorMessage } from "@/app/lib/child-link-error";
import { useRequestAnswers } from "@/app/components/settings/use-request-answers";
import { guardianName } from "@/app/lib/guardian-name";
import { isGuardianDropShown } from "@/app/lib/guardian-drop";
import { GUARDIAN_DROP_NOTE_EVENT } from "@/app/lib/guardian-drop-note";
import {
  loadIncomingConsentRequests,
  grantChildLinkConsent,
  declineChildLinkConsent,
  type IncomingConsentRequest,
} from "@/app/lib/child-link-consent";
import { requestGuardianLink } from "@/app/lib/fsk-actions";
import { issueChildLinkTicket } from "@/app/lib/child-link-tickets";
import {
  loadPendingChildLinks,
  clearPendingChildLink,
  clearAllPendingChildLinks,
  isChildLinkExpired,
  type PendingChildLink,
} from "@/app/lib/child-link-pending";
import {
  loadIncomingChildLinkRequests,
  confirmChildLinkRequest,
  declineChildLinkRequest,
  type IncomingChildLinkRequest,
} from "@/app/lib/child-link-requests";
import { loadLinkedChildren, removeLinkedChildFromCache, saveLinkedChildrenFromServer, childOwnName } from "@/app/lib/guardian-children";
import { loadCallGrants, approveContactForChild, answerReleasedChildRequests, removeCallGrant, notifyContactRevoked, CALL_GRANTS_UPDATED_EVENT, HELD_REVOKES_CHANGED_EVENT, loadHeldContactRevokes, ApprovalRateLimited, releaseAnswerOf } from "@/app/lib/contact-grants";
import {
  loadPendingChildRequests,
  rejectPendingChildRequest,
  type PendingChildRequest,
  loadPendingChildSpaceJoinRequests,
  removePendingChildSpaceJoinRequest,
  markPendingChildSpaceJoinRequestAnswered,
  type PendingChildSpaceJoinRequest,
  loadPendingChildGroupJoinRequests,
  removePendingChildGroupJoinRequest,
  markPendingChildGroupJoinRequestAnswered,
  type PendingChildGroupJoinRequest,
  loadPendingChildCalendarInviteRequests,
  removePendingChildCalendarInviteRequest,
  markPendingChildCalendarInviteRequestAnswered,
  type PendingChildCalendarInviteRequest,
  loadPendingChildGroupCreateRequests,
  removePendingChildGroupCreateRequest,
  markPendingChildGroupCreateRequestAnswered,
  dropAnsweredChildRequests,
  type PendingChildGroupCreateRequest,
} from "@/app/lib/parent-inbox";
import ParentInboxReason from "./ParentInboxReason";
import ChildRequestPerson from "@/app/components/settings/ChildRequestPerson";
import { approveSpaceJoinForChild } from "@/app/lib/space-join-approval";
import { approveCalendarInviteForChild, approveGroupCreateForChild, approveGroupJoinForChild } from "@/app/lib/group-join-approval";
import { calendarInviteWhen } from "@/app/lib/calendar-invite-when";
import { sendChildProfileDelivery, clearGuardianDeliveriesForChild, waitingGuardianDeliveries, waitingDeliveryKeys, refusedDeliveryKeys, resendRefusedGuardianDelivery, contactDeliveryKey, settingDeliveryKey, childProfileDeliveryKey, spaceJoinDeliveryKey, groupJoinDeliveryKey, groupCreateDeliveryKey, calendarInviteDeliveryKey, GUARDIAN_DELIVERIES_CHANGED_EVENT } from "@/app/lib/guardian-delivery-outbox";
import {
  loadChildCloudLog,
  removeChildCloudNotice,
  type ChildCloudNotice,
} from "@/app/lib/child-cloud-log";
import { useCodeScanner } from "@/app/hooks/use-code-scanner";
import ScannedElsewhereNotice from "@/app/components/ScannedElsewhereNotice";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "../AppHeader";
import QrCodeTile from "../QrCodeTile";
import Button from "../Button";
import AddEntryButton from "../AddEntryButton";
import { MEDIA_SURFACE } from "../MediaOverlay";
import SettingsCard from "../SettingsCard";
import Tabs from "../Tabs";
import Toggle from "../Toggle";
import NoticeBox from "../NoticeBox";
import InlineError from "../InlineError";
import LiveRegion from "../LiveRegion";
import HelpLink from "../HelpLink";
import StatusCard from "../StatusCard";
import CollapsibleSection from "../CollapsibleSection";
import SectionTile from "../SectionTile";
import SettingRow from "../SettingRow";
import ActionRow from "../ActionRow";
import DeliveryMark, { AnswerMark } from "./DeliveryMark";
import { ReleaseRefused, ReleaseWaiting } from "@/app/components/ReleaseAnswerNotice";

/**
 * 1979e (0.1.88): Wie viele Bitten noch eine ANTWORT wollen — eine
 * beantwortete will keine. Das Abzeichen zählt genau das; die Karte der
 * beantworteten Bitte bleibt trotzdem stehen und trägt „Antwort in
 * Zustellung", bis die Quittung des Kindes kommt.
 */
function offeneBitten<T extends { answeredAt?: number }>(list: T[]): number {
  return list.filter((r) => !r.answeredAt).length;
}

import ReplaceChildDeviceCard from "./ReplaceChildDeviceCard";
import ChoicePills from "../ChoicePills";
import RadioCardGroup from "../RadioCardGroup";
import { REWARD_PRESETS, guardianRewardPayload, parseGuardianRewardSetting, type GuardianRewardSetting, type RewardPreset } from "@/app/lib/task-rewards";
import DeviceConfirmBanner from "./DeviceConfirmBanner";
import ChildDeviceHoldsSection from "./ChildDeviceHoldsSection";
import StorageFailureNotice from "@/app/components/StorageFailureNotice";
import { CHILD_APPLIED_STORAGE_KEYS, CHILD_REPORT_STORAGE_KEYS, FAMILY_STORAGE_KEYS } from "@/app/lib/storage-watch-keys";
import { useDeviceTrust } from "@/app/auth/device-trust";
import { CenteredDialog, ConfirmDialog, DialogTitle, DialogDescription } from "../ui/AppDialog";
import { LANGUAGES, languageName } from "@/app/lib/languages";
import i18n from "@/i18n/i18n";
import { buildDeviceCards } from "@/app/lib/device-directory";
import { setPeerDeviceName } from "@/app/lib/peer-device-names";
import { ACCOUNT_DEVICES_UPDATED_EVENT } from "@/app/lib/account-devices";
import { deviceKindIcon, formatDeviceLastSeen } from "./device-list-parts";
import { encryptGuardianSettingPayload } from "@/app/lib/guardian-settings-crypto";
import { sendGuardianSettingToChildDevices } from "@/app/lib/guardian-settings-send";
import { markChildDeviceForResend, settingCategoriesWaiting, profileWaiting, CHILD_GUARDIAN_SETTINGS_KEY } from "@/app/lib/child-settings-resend";
import { writeGuardianSettingsMirror, writeVisibleSpacesMirror, mergeVisibleSpacesSelection, GUARDIAN_MIRROR_UPDATED_EVENT } from "@/app/lib/guardian-mirror";
import { spacesSharedWithChild, type ScopeMember } from "@/app/lib/guardian-calendar-scope";
import { postChildSwitches } from "@/app/lib/child-switches-send";
import { getChildPublicKey, getChildProfile } from "@/app/lib/guardian-children";
import { pickByChildAlias, childDeviceAliases } from "@/app/lib/child-device-aliases";
import { persistChildProfile, removeChildProfile } from "@/app/lib/child-profile-sync";
import { purgePersonLocally } from "@/app/lib/person-purge";
import { loadGuardianAuditEntries, GUARDIAN_AUDIT_UPDATED_EVENT, type GuardianAuditEntry } from "@/app/lib/guardian-audit-local";
import { noteGuardianAction, flushAuditRebind, hasAuditRebindPending, rescueAuditNotesBeforeDeviceRemoval, farewellAuditAndClear } from "@/app/lib/guardian-audit-notify";
import {
  loadChildGuardianAuditNewestFirst,
  recordOwnAuditEntry,
  CHILD_AUDIT_UPDATED_EVENT,
  type ChildGuardianAuditEntry,
} from "@/app/lib/child-guardian-audit";
import { childUnlinkSignedData, childExportSignedData, childRemoveCoGuardianSignedData } from "@/app/lib/guardian-grant-signing";
import { loadContacts, updateContactDisplayName, type StoredContact } from "@/app/auth/contacts";
import { resolveContactAlId, resolveKnownContactRequestName, resolveSenderDisplayName, resolveKnownSenderName, resolvePeerLabel, resolveKnownShareableName } from "@/app/lib/app-helpers";
import { loadSharedContactProfiles, type StoredSharedProfile } from "@/app/lib/shared-contact-profiles";
import {
  startScreens,
  defaultChildNotif,
  type ChildNotifSettings,
} from "@/app/lib/guardian-settings";
import { QUIET_HOURS_DEFAULTS, type QuietHoursSettings } from "@/app/lib/quiet-hours";
import { loadOwnLinkedDeviceIds } from "@/app/lib/device-sync";
import { auditEntryLabel } from "@/app/lib/child-audit-labels";
import QuietHoursEditor from "./QuietHoursEditor";
import TextField from "../TextField";
import Badge from "../Badge";
import MultiSelect from "../MultiSelect";
import { PEOPLE_SEARCH_FROM, nameMatches } from "../PeoplePart";
import { CONTACT_CATEGORIES_EVENT, loadContactCategories } from "@/app/lib/contact-categories";
import { loadOwnTabs, type MenschenTab } from "@/app/lib/menschen-tabs";
import { proofHeaders } from "@/app/lib/proof-headers";
import { stripMediaMetadata } from "@/app/lib/media-metadata";

// Verwalter-Einstellungen fürs Kinderkonto (Aufgabe 80): parent-seitig zuletzt
// gesetzte Werte je Kind, damit die Auswahl-Zeile den aktuellen Wert zeigt und
// der Dialog ihn vorauswählt. Wirkung beim Kind passiert über
// `applyGuardianSetting` (siehe guardian-settings.ts).
interface ChildGuardianSettings {
  language?: string;
  start_screen?: string;
  notifications?: ChildNotifSettings;
  quiet_hours?: QuietHoursSettings;
  // 552h: Verwalter-Freigabe der Haus-„Gefällt-mir"/Upvote-Zähler (Default aus).
  room_likes?: boolean;
  // 556: upvoting questions in a house call (default ON).
  call_votes?: boolean;
  // 694: Verwalter-Welt-Hebel fürs FSK-0/6-Kind ("on" | "limited" | "off").
  world?: 'on' | 'limited' | 'off';
  // 838: Verwalter-Freigabe „Links erlauben" fürs FSK-0/6-Kind (Default aus).
  allow_links?: boolean;
  // 1129b: Verwalter-Schalter „Häuser finden" fürs FSK-0/6-Kind (Default AN).
  space_search?: boolean;
  // 3404i: Verwalter-Schalter „Nachrichten von Unbekannten" fürs Kind unter 12 (Default AN).
  strangers?: boolean;
  // Aras 2944q: Wochen-Belohnung des Kindes (`{enabled, preset, scheme}`), gilt
  // auch ab FSK 12 (2944z). Gelesen nur über `parseGuardianRewardSetting`.
  rewards?: GuardianRewardSetting;
  // 1601: Zuletzt vom Verwalter gesetzte Altersfreigabe samt Setz-Zeitpunkt. Sie
  // war die einzige Vorgabe, die NICHT gehalten wurde — ein Gerät, dessen
  // Schlüssel beim Setzen noch fehlte, bekam sie nie. Der Zeitstempel gehört
  // dazu: das Kind entscheidet an ihm, ob ein nachgelieferter Auftrag noch
  // aktuell ist (Stale-Schutz, 694).
  // 2990: nur 0 oder 6 — 12 und darüber schaltet das Kind selbst frei.
  fsk?: { level: GuardianFskLevel; ts: string };
  // 569a: Diagnose-Freigabe (call_diagnostics/diagnostics) entfernt — das Kind
  // schaltet die Diagnose auf seinem eigenen Gerät selbst, kein Verwalter-Zwang.
}

// 417s: Anzeigenamen eines Verwalters für die „Meine Verwalter"-Liste auflösen.
// Gleiche lokale Quelle wie die Menschen-Liste (geteiltes Profil, dann Kontakt) —
// dort erscheint der vom Verwalter gesetzte Name, sobald er per P2P beim Kind
// angekommen ist. Der signierte Verzeichnis-Name vom Server kommt danach, zuletzt
// die AL-/Geräte-ID. So zeigen Verwalter-Liste und Menschen-Liste denselben Namen,
// auch wenn das Server-Verzeichnis den Namen noch nicht kennt.
function resolveVerwalterName(
  vid: string,
  server: { firstName?: string; lastName?: string; displayName?: string; al_id?: string } | null,
  shared: StoredSharedProfile | undefined,
  contact: StoredContact | undefined,
): string {
  const trim = (s?: string) => s?.trim() ?? '';
  const sharedName = trim(shared?.displayName) || [shared?.firstName, shared?.lastName].map(trim).filter(Boolean).join(' ');
  const serverName = server ? (trim([server.firstName, server.lastName].filter(Boolean).join(' ')) || trim(server.displayName)) : '';
  // 1187: `!== vid` reichte nicht — der gespeicherte Name kann eine ANDERE
  // Geräte-Kennung tragen (Konto ohne Namen auf der Gegenseite). Und die
  // Kaskade endete auf der rohen Kennung selbst; jetzt übernimmt die
  // zentrale Auflösung den Rest (AL-ID, sonst „Unbekannt").
  const stored = trim(contact?.displayName);
  const contactName = stored && stored !== vid && !isDeviceId(stored) ? stored : '';
  return sharedName || serverName || contactName || trim(server?.al_id)
    || trim(contact?.alId) || resolvePeerLabel(vid);
}

// Übersetzung der Oberflächen-Texte. Diese Datei bekommt `t` als Prop; die
// Helfer ausserhalb der Komponente nehmen es als ersten Parameter.
type TranslateFn = (key: string, opts?: Record<string, unknown>) => string;

// Übersetzungs-Schlüssel der Start-Bildschirm-Auswahl (Reihenfolge wie
// START_SCREENS) — dieselben Schlüssel wie in der eigenen Start-Bildschirm-
// Einstellung (StartScreenSettingsTab), damit dort und hier dasselbe Wort steht.
const START_SCREEN_LABEL_KEYS: Record<string, string> = {
  dashboard: "settings.dashboardDefault",
  menschen: "dashboard.menschen",
  calendar: "dashboard.calendar",
  spaces: "dashboard.spacesLabel",
  discover: "dashboard.discover",
  world: "dashboard.world",
  cloud: "dashboard.cloud",
};

function startScreenLabel(t: TranslateFn, id: string): string {
  const key = START_SCREEN_LABEL_KEYS[id];
  return key ? t(key) : id;
}

// Aktivitäts-Historie (368b): Zeitpunkt einer Kind-Aktivität / -Anfrage als
// deutsches Datum „TT.MM.JJJJ". Die Verwalter-Sicht ist „Entscheiden + Historie
// statt Mitlesen" — jede Zeile sagt, WANN das Kind etwas getan/gewünscht hat,
// nie WAS es geschrieben hat. Quelle ist der lokal gemerkte Unix-ms-Zeitstempel.
/**
 * 2822y: Eine Verwalter-Freigabe (Kontakt, Kalender, Haus-Beitritt) nimmt der
 * Server nur von einem bestätigten Gerät (`device_not_verified`). Auf einem
 * unbestätigten steht der Grund unter dem gesperrten Knopf — sonst scheiterte
 * „Annehmen" mit einem Satz, der nach Zustell-Fehler klingt.
 */
function FreigabeGesperrt({ id, trusted, t }: { id?: string; trusted: boolean; t: TranslateFn }) {
  if (trusted) return null;
  return <p id={id} className="text-xs text-fg-muted mt-1">{t('deviceTrust.actionLockedHint')}</p>;
}

function formatActivityDate(ts: number): string {
  const d = new Date(ts);
  return `${d.getDate().toString().padStart(2, "0")}.${(d.getMonth() + 1).toString().padStart(2, "0")}.${d.getFullYear()}`;
}

// Änderungsverlauf-Handelnder (1180): WER die Zeile ausgelöst hat. Der Server
// gibt vom Verlauf nur `guardian_id` zurück — und die Zeilen, die das KIND
// selbst schreibt (`removed_by_child`: das Kind entfernt ab FSK 12 einen
// Verwalter), tragen dort die eigene Kennung des Kindes. Ohne diese
// Unterscheidung stand darunter „von einem anderen Verwalter": eine Handlung,
// zugeschrieben an einen Menschen, der sie nicht getan hat.
//
// Erkannt wird der Fall an der Aktion ODER daran, dass der Handelnde ein Gerät
// des Kind-Kontos ist. Beides zusammen, weil beides für sich lücken kann: die
// Geräte-Liste des Verwalters kann ein frisch angehängtes Kind-Gerät noch
// nicht kennen, und eine künftige Selbst-Aktion hieße nicht `removed_by_child`.
//
// „von dir" meint den MENSCHEN, nicht das Gerät: wer das Kind von seinem Handy
// aus freigibt und den Verlauf am Rechner liest, hat es trotzdem selbst getan.
// Der blanke Vergleich mit der eigenen Geräte-Kennung schrieb ihm dort „von
// einem anderen Verwalter" — dieselbe falsche Zuschreibung, nur eine Person
// weiter. `loadOwnLinkedDeviceIds()` ist dabei best-effort (ein frisch
// gekoppeltes eigenes Gerät steht erst nach dem ersten Kanal-Kontakt drin);
// fehlt es, bleibt es beim alten Text, es wird also nie schlechter.
function auditEntryActor(
  t: TranslateFn,
  entry: { guardian_id: string; aktion: string },
  childDeviceIds: string[],
  childName: string,
  myDeviceId: string | undefined,
): string {
  // Trägt die Zeile im Handelnden-Feld die Kennung des KINDES? Dann kommt sie
  // aus der Server-Zeit (bis 1375i): Die Tabelle verlangte dort eine
  // `user_auth`-Zeile als Fremdschlüssel, und ein nie verbundener Verwalter
  // hatte keine — also schrieb der Server ersatzweise das Kind hinein (1353j,
  // Begründung an der Schreib-Stelle in `server.js`). Wer wirklich gehandelt
  // hat, sagte dort allein die Aktion.
  //
  // 1375i: Frische Zeilen tragen den ECHTEN Handelnden — der Verlauf liegt jetzt
  // auf dem Gerät dessen, der handelt. Die Sonderbehandlung darf darum nicht
  // mehr an der Aktion allein hängen: sonst läse ein Verwalter „von deinem
  // Verwalter" über eine Verknüpfung, die er selbst gelöst hat. Sie greift jetzt
  // genau dort, wo die alte Lüge wirklich steht.
  const traegtKindKennung = childDeviceIds.includes(entry.guardian_id);
  if (entry.aktion === "removed_by_guardian" && traegtKindKennung) {
    return t("settings.childAuditBy", { who: t("settings.childAuditByGuardian") });
  }
  if (entry.aktion === "removed_by_child" || traegtKindKennung) {
    return t("settings.childAuditBy", { who: t("settings.childAuditByChild", { name: childName }) });
  }
  const ichSelbst = entry.guardian_id === myDeviceId || loadOwnLinkedDeviceIds().includes(entry.guardian_id);
  return t("settings.childAuditBy", {
    who: t(ichSelbst ? "settings.childAuditByYou" : "settings.childAuditByOther"),
  });
}

// 417o/503c: /child-unlink-Fehlercode → ehrliche, konkrete deutsche Meldung.
// Wird sowohl beim Lösen der ganzen Verknüpfung (alle Geräte) als auch beim
// Entfernen eines einzelnen Geräts genutzt.
/**
 * 1347k: Absagen beim Entfernen EINES Kind-Geräts. Eigene Abbildung statt
 * {@link unlinkErrorMessage}: die beiden Codes, die diesen Weg auszeichnen,
 * gibt es beim Lösen der ganzen Verknüpfung nicht — und ein „das ging nicht"
 * ohne den Weg daraus ist keine Antwort (**P14**).
 */
function removeDeviceErrorMessage(t: TranslateFn, code: string): string {
  switch (code) {
    case "last_device": return t("settings.childDeviceRemoveErrorLast");
    case "child_self_verified": return t("settings.childDeviceRemoveErrorSelfVerified");
    default: return unlinkErrorMessage(t, code);
  }
}

/**
 * 1979c: A setting the server refused for good is not held for re-delivery —
 * so its reason has to stand in the section, with who resolves it (**P14**).
 * Where the unlink path already has the sentence for the same code, it is
 * that sentence (**A22**).
 */
function refusalText(code: string, fallback = "settings.childSettingRefused"): string {
  switch (code) {
    case "child_self_verified": return "settings.childSettingRefusedSelf";
    case "not_guardian": return "settings.childUnlinkErrorNotGuardian";
    case "child_not_found": return "settings.childUnlinkErrorNotFound";
    case "invalid_signature": return "settings.childUnlinkErrorSignature";
    // 2943 D5: the two refusals an unconfirmed guardian / unverified device
    // meets — each with who resolves it, not the generic sentence.
    case "guardian_not_confirmed": return "settings.childSettingRefusedGuardianNotConfirmed";
    case "device_not_verified": return "settings.childSettingRefusedDeviceNotVerified";
    default: return fallback;
  }
}

/** 2943 D14: the refusal code of a failed switch POST, read from its body. */
async function switchRefusalText(t: TranslateFn, resp: Response): Promise<string> {
  const body: unknown = await resp.json().catch(() => ({}));
  const code = body && typeof body === "object" && typeof (body as { error?: unknown }).error === "string"
    ? (body as { error: string }).error : "";
  console.error('child-settings Fehler:', code || resp.status);
  return t(refusalText(code, "settings.childSwitchFailed"));
}

function unlinkErrorMessage(t: TranslateFn, code: string): string {
  switch (code) {
    case "invalid_signature": return t("settings.childUnlinkErrorSignature");
    case "not_guardian": return t("settings.childUnlinkErrorNotGuardian");
    case "timestamp_expired": return t("settings.childUnlinkErrorTimestamp");
    case "child_not_found": return t("settings.childUnlinkErrorNotFound");
    default: return t("settings.childUnlinkErrorGeneric");
  }
}

type GuardianSettingDialog = "language" | "start_screen" | "notifications" | "quiet_hours" | null;

interface FamilyTabProps {
  onBack: () => void;
  t: TranslateFn;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  /**
   * 11.16: Deep-Links vom Kreis. `initialChildId` springt direkt in die
   * Kind-Detailansicht (Kreis „Verwalten"); `initialShowAddChild` öffnet
   * direkt den Kind-hinzufügen-QR (Kreis-Kopf-Menü). Beide werden einmalig
   * beim Mount verbraucht.
   */
  initialChildId?: string | null;
  initialShowAddChild?: boolean;
}

const NEWEST_ENTRIES = 10;

/** 7099: a history (newest first) inside a page that scrolls: the newest ten, the rest on a tap. */
function NewestEntries<T>({ entries, t, children }: { entries: readonly T[]; t: TranslateFn; children: (entry: T) => ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="divide-y divide-line">
      {(open ? entries : entries.slice(0, NEWEST_ENTRIES)).map(children)}
      {entries.length > NEWEST_ENTRIES && (
        <div className="flex justify-center py-1">
          <Button variant="ghost" size="sm" className="min-h-[44px]" aria-expanded={open} onClick={() => setOpen(o => !o)}>
            {open ? t('kreis.sendingShowLess') : t('kreis.sendingShowMore', { count: entries.length - NEWEST_ENTRIES })}
          </Button>
        </div>
      )}
    </div>
  );
}

/**
 * 6660: the people under „Kontakte freigeben", with „Name suchen", the own
 * lists from Menschen and one button that releases a whole list.
 *
 * The rows keep the order they had when the list appeared (lowest `rank` first,
 * else as given): a tap changes a row's rank, and it must not jump away under
 * the finger; a row that comes later goes to the end. Search and list only hide
 * rows. A card's body mounts anew at each opening, which sorts again and shows
 * everybody again.
 */
function ReleaseList<T extends { deviceId: string; name: string }>({ rows, rank, isReleased, locked, running, onReleaseAll, t, children }: {
  rows: readonly T[];
  rank: (row: T) => number;
  isReleased: (row: T) => boolean;
  /** No release possible right now. */
  locked: boolean;
  /** A whole list is being released. */
  running: boolean;
  onReleaseAll: (rows: T[]) => Promise<void>;
  t: TranslateFn;
  children: (row: T) => ReactNode;
}) {
  const [place] = useState(() => new Map(rows.map(r => [r.deviceId, rank(r)] as const).sort((a, b) => a[1] - b[1]).map(([id], i) => [id, i] as const)));
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState('');
  const [ownTabs] = useState(loadOwnTabs);
  const [sorted, setSorted] = useState(loadContactCategories);
  const pillsRef = useRef<HTMLDivElement>(null);
  const allRef = useRef<HTMLButtonElement>(null);
  // A locked button loses the focus, and it goes with the last release: when the run is
  // over the focus goes back to it, or to the list it was about.
  const ran = useRef(false);
  useEffect(() => {
    if (running) { ran.current = true; return; }
    if (!ran.current) return;
    ran.current = false;
    if (document.activeElement && document.activeElement !== document.body) return;
    (allRef.current ?? pillsRef.current?.querySelector<HTMLElement>('[aria-checked="true"]'))?.focus({ preventScroll: true });
  }, [running]);
  useEffect(() => {
    const read = () => setSorted(loadContactCategories());
    window.addEventListener(CONTACT_CATEGORIES_EVENT, read);
    return () => window.removeEventListener(CONTACT_CATEGORIES_EVENT, read);
  }, []);

  const at = (r: T) => place.get(r.deviceId) ?? place.size;
  const isIn = (r: T, list: string) => (sorted[r.deviceId] ?? []).includes(list);
  const lists = ownTabs.filter(tab => rows.some(r => isIn(r, tab.id)));
  // A list whose last person was taken out meanwhile has no pill: everybody shows.
  const list = lists.find(tab => tab.id === chosen);
  const listName = (tab: MenschenTab) => tab.label.trim() || t('menschen.tabs.unnamed');
  const searchable = rows.length >= PEOPLE_SEARCH_FROM;
  const needle = searchable ? query.trim() : '';
  const shown = [...rows].sort((a, b) => at(a) - at(b)).filter(r => (!list || isIn(r, list.id)) && nameMatches(r.name, needle));
  // Never with a search typed: it would release somebody who is not on the screen.
  const open = list && !needle ? shown.filter(r => !isReleased(r)) : [];

  return (
    <>
      {searchable && (
        <TextField form="search" ariaLabel={t('day.peopleSearch')} placeholder={t('day.peopleSearch')} value={query} onChange={setQuery} disabled={running} />
      )}
      {lists.length > 0 && (
        <div ref={pillsRef}>
          <ChoicePills<string>
            options={[{ value: '', label: t('spaces.filterAll') }, ...lists.map(tab => ({ value: tab.id, label: listName(tab) }))]}
            value={list?.id ?? ''}
            onChange={setChosen}
            ariaLabel={t('settings.menschenPage.tabsRow')}
            className="flex-wrap"
            disabled={running}
          />
        </div>
      )}
      {list && open.length > 0 && (
        <Button ref={allRef} variant="secondary" block onClick={() => void onReleaseAll(open)} disabled={locked}>
          {t('settings.childReleaseAll', { list: listName(list) })}
        </Button>
      )}
      {shown.length === 0 ? (
        <p className="text-sm text-fg-muted">{t('day.peopleSearchNone', { query: needle })}</p>
      ) : (
        <SettingsCard padding="none" className="divide-y divide-line">{shown.map(children)}</SettingsCard>
      )}
    </>
  );
}

export default function FamilyTab({ onBack, t, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, initialChildId, initialShowAddChild }: FamilyTabProps) {
  const identity = useMemo(() => loadIdentity(), []);
  const isChildAccount = useMemo(() => readIsChildAccount(), []);
  // 987: Bin ICH ab FSK 12 eigenständig? Steuert die Kind-Sicht dieser Seite
  // (Verwalter selbst entfernen). Die Verwalter-Sicht misst die Stufe des KINDES
  // separat (`isSelfDetermined` in der Kind-Detailansicht).
  const childSelfDetermined = isChildSelfDetermined();

  const [linkedChildren, setLinkedChildren] = useState<LinkedChild[]>(
    // 11.16: Sofort-Stand aus dem geräte-synchronen Cache (aregoland_linked_children),
    // damit die Liste + der Kreis-Deep-Link „Verwalten" ohne Warten auf /whoami
    // stehen. Der Live-Fetch unten überschreibt mit dem angereicherten Server-Stand.
    () => loadLinkedChildren().map((c) => ({
      child_id: c.childId,
      fsk_stufe: c.fsk_stufe ?? 0,
      al_id: c.alId ?? null,
      displayName: c.displayName,
      firstName: c.firstName,
      lastName: c.lastName,
      nickname: c.nickname,
    }) as LinkedChild),
  );
  // Aufgabe 79: Live-Refresh, wenn ein anderes Gerät desselben Verwalters ein
  // Kind verknüpft (Server-Push `child_linked`).
  const [familyRefreshBump, setFamilyRefreshBump] = useState(0);
  // 593a: Verwalter-Beziehung ändern (Kind verknüpfen/lösen, Kind-Einstellungen)
  // ist eine kritische Aktion — nur auf einem EUDI-bestätigten Gerät; der Server
  // setzt es zusätzlich durch.
  const trusted = useDeviceTrust();
  const [showAddChild, setShowAddChild] = useState(false);
  const [childLinkCode, setChildLinkCode] = useState<string | null>(null);
  const [selectedChild, setSelectedChild] = useState<string | null>(initialChildId ?? null);
  const [childFirstName, setChildFirstName] = useState("");
  const [childLastName, setChildLastName] = useState("");
  const [childNickname, setChildNickname] = useState("");
  const [childStatus, setChildStatus] = useState("");
  const [childAddresses, setChildAddresses] = useState<{ label: string; street: string; houseNumber: string; zipCode: string; city: string; country: string }[]>([]);
  const [childSocialLinks, setChildSocialLinks] = useState<{ platform: string; username: string }[]>([]);
  const [childContactEntries, setChildContactEntries] = useState<{ type: string; label: string; value: string }[]>([]);
  const [childAvatarBase64, setChildAvatarBase64] = useState<string | null>(null);
  const [childNickSelfEdit, setChildNickSelfEdit] = useState(false);
  // 464: „Kontakte freigeben" im Kind-Detail — der Verwalter setzt einen seiner
  // eigenen Kontakte direkt beim Kind ein (selber signierter Pfad wie „Beim Kind
  // einfügen" im Kontakt-Profil). releaseBusyId = gerade laufende Freigabe,
  // releaseDone = zuletzt freigegebener Name (Erfolg), grantsVersion erzwingt das
  // Neu-Lesen der schon-freigegeben-Liste nach einer Freigabe.
  const [releaseBusyId, setReleaseBusyId] = useState<string | null>(null);
  const [releaseDone, setReleaseDone] = useState<string | null>(null);
  // 6660: a whole list is being released, one person after the other; every control of
  // the card stays locked until it ends. The number tells a run that its child's page was left.
  const [releaseRunning, setReleaseRunning] = useState(false);
  const releaseRun = useRef(0);
  // 7099: what went wrong stands in the row of the contact it is about, until that row is
  // tried again. `took` = the child's devices that have it (2943 D14: some is no success);
  // `minutes` = the server brakes, the next release goes through then; `retrying` = the
  // sentence is gone, „Erneut senden" stays under the finger.
  const [releaseErrors, setReleaseErrors] = useState<Record<string, { took: string[]; total: number; minutes: number | null; retrying?: boolean }>>({});
  const [grantsVersion, setGrantsVersion] = useState(0);
  // 478: Eine schon erteilte Freigabe wieder zurückziehen (vorher gar nicht
  // möglich — die Zeile war nur deaktiviert). revokeReleaseTarget = der gerade zu
  // widerrufende Kontakt (öffnet den Bestätigungs-Dialog).
  const [revokeReleaseTarget, setRevokeReleaseTarget] = useState<{ deviceId: string; name: string } | null>(null);
  const [revokeReleaseBusy, setRevokeReleaseBusy] = useState(false);
  // 6008: a revoke that throws keeps the dialog open and says so in it.
  const [revokeReleaseError, setRevokeReleaseError] = useState<string | null>(null);
  const [childVisibleSpaceIds, setChildVisibleSpaceIds] = useState<string[] | null>(null);
  const [parentSpaces, setParentSpaces] = useState<{ id: string; name: string; color?: string; members?: ScopeMember[] }[]>([]);
  const [childNameSaving, setChildNameSaving] = useState(false);
  const childAvatarInputRef = useRef<HTMLInputElement>(null);
  const [guardianNames, setVerwalterNames] = useState<{ id: string; name: string }[]>([]);
  const [childSettingsView, setChildSettingsView] = useState<'profile' | 'settings' | 'audit'>('profile');
  // 1375h/i: Beide Verläufe liegen jetzt auf dem Gerät — kein Laden, kein
  // Ladezustand, kein „schon geholt"-Merker mehr. Sie sind sofort da und
  // frischen sich über das Änderungs-Ereignis ihres Topfs auf.
  const [guardianAuditLog, setGuardianAuditLog] = useState<GuardianAuditEntry[]>([]);
  const [ownAuditLog, setOwnAuditLog] = useState<ChildGuardianAuditEntry[]>([]);
  const [childSettingSaving, setChildSettingSaving] = useState(false);
  // 417k: „Verknüpfung lösen" (Kind aus der Familie entfernen) + Bestätigungsdialog.
  const [showUnlinkConfirm, setShowUnlinkConfirm] = useState(false);
  // 1586: Der andere Verwalter-Platz — wen räume ich gerade, und was ging schief.
  const [coGuardianTarget, setCoGuardianTarget] = useState<string | null>(null);
  const [coGuardianBusy, setCoGuardianBusy] = useState(false);
  const [coGuardianError, setCoGuardianError] = useState<string | null>(null);
  const [unlinking, setUnlinking] = useState(false);
  // 987h: Kind-Seite — einen Verwalter selbst entfernen (ab FSK 12). Ziel öffnet
  // den Bestätigungs-Dialog; das Lösen ist endgültig, darum nie ohne Rückfrage.
  const [removeGuardianTarget, setRemoveGuardianTarget] = useState<{ id: string; name: string } | null>(null);
  const [removingGuardian, setRemovingGuardian] = useState(false);
  // Die Absage im Verwalter-Entfernen-Dialog. Sie steht unter dessen Knopf und
  // hält den Dialog offen (`0 App Module.md` 0.1.56) — vorher schloss er sich,
  // und ein Toast trug den Grund fünf Sekunden lang davon, während in der Liste
  // der Verwalter unverändert stand.
  const [removeGuardianError, setRemoveGuardianError] = useState<string | null>(null);
  // Absage an EINER Bitte aus der Verwalter-Inbox — sie steht unter deren
  // Knöpfen, darum die Kennung der Bitte dazu (0.1.56).
  const [inboxError, setInboxError] = useState<{ id: string; text: string } | null>(null);
  // Der leere Geräte-Name ist ein FELD-Fehler — er gehört an das Feld, nicht in
  // eine Einblendung am oberen Rand (0.1.56 / 0.1.37).
  const [renameDeviceError, setRenameDeviceError] = useState<string | null>(null);
  // Eine Einstellung ging los, kam beim Kind aber nicht an — Zustand, kein
  // Knopf-Ergebnis: bleibt im Abschnitt stehen (0.1.56).
  const [settingDeliveryError, setSettingDeliveryError] = useState<string | null>(null);
  // Absage beim Setzen der Alters-Stufe — unter der Stufen-Auswahl.
  const [fskError, setFskError] = useState<string | null>(null);
  // 1601: „Gespeichert, aber noch nicht beim Kind" — steht unter dem Speichern-
  // Knopf des Profils, dort wo gespeichert wurde (**P14**).
  // Absagen an den beiden Kind-Schaltern (Spitzname selbst ändern, Anrufe). Der
  // Schalter springt bei einem Fehlschlag zurück — warum, steht seit dem Umbau
  // darunter und bleibt dort (0.1.56).
  const [nickSwitchError, setNickSwitchError] = useState<string | null>(null);
  // Absagen der beiden Lösch-Dialoge (ganze Verknüpfung / einzelnes Gerät). Sie
  // halten ihren Dialog offen und stehen unter dessen Knopf (0.1.56) — vorher
  // schloss er sich, und ein Toast trug den Grund davon, während das Kind
  // unverändert in der Liste stand.
  const [unlinkError, setUnlinkError] = useState<string | null>(null);
  const [removeDeviceError, setRemoveDeviceError] = useState<string | null>(null);
  // „Kind hinzufügen" braucht ein bestätigtes Gerät — die Absage steht unter dem
  // Knopf und bleibt, bis das Gerät bestätigt ist (0.1.56).
  const [addChildError, setAddChildError] = useState<string | null>(null);
  // Der kopierte Verknüpfungs-Code sagt es am Knopf selbst („Kopiert", 2 s).
  const [linkCodeCopied, setLinkCodeCopied] = useState(false);
  /**
   * 1589: Der Speicher hat den Einmal-Teil nicht angenommen — es gibt keinen
   * zeigbaren Code. Eigener Zustand statt `!childLinkCode`, weil das auch der
   * Zustand VOR dem ersten Ausstellen ist; die beiden dürfen nicht dasselbe
   * sagen.
   */
  const [childLinkCodeUnstored, setChildLinkCodeUnstored] = useState(false);
  // 503c: ein EINZELNES Gerät eines Kindes entfernen (Verwalter-Slot nur dieses
  // Geräts lösen). removeDeviceTarget öffnet den Bestätigungs-Dialog.
  const [removeDeviceTarget, setRemoveDeviceTarget] = useState<{ deviceId: string; label: string } | null>(null);
  const [removingDevice, setRemovingDevice] = useState(false);
  // 941 (Schritt C): ein Gerät des Kindes umbenennen. Der Name liegt lokal beim
  // Verwalter und reist P2P zum Kind (peer-device-names.ts) — nie über den Server.
  const [renamingDeviceId, setRenamingDeviceId] = useState<string | null>(null);
  const [renameDeviceValue, setRenameDeviceValue] = useState("");
  // 941 (Schritt B): Steckbriefe liegen lokal, nicht in den Server-Zeilen —
  // nach einem Umbenennen neu einlesen.
  const [deviceCardTick, setDeviceCardTick] = useState(0);
  // Aufgabe 80: aktive Auswahl-Dialoge + parent-seitig zuletzt gesetzte Werte je Kind
  const [settingDialog, setSettingDialog] = useState<GuardianSettingDialog>(null);
  const [childGuardianSettings, setChildGuardianSettings] = useState<ChildGuardianSettings>({});
  const [langQuery, setLangQuery] = useState("");
  // Struktur A (510i): Akkordeon im Kind-Einstellungen-Tab — nur eine Karte
  // gleichzeitig offen, wie auf der Menschen-Einstellungsseite (Referenz).
  type ChildSection = "fsk" | "guardianSettings" | "rewards" | "releaseContacts" | "calendarLayers" | "devices" | "coGuardians" | "unlink";
  const [openChildSection, setOpenChildSection] = useState<ChildSection | null>(null);
  const toggleChildSection = (key: ChildSection) => setOpenChildSection((cur) => (cur === key ? null : key));

  // Verwalter-Inbox: fremde Anfragen für Kinder unter FSK 12 (1021k, 2943ai)
  const [pendingRequests, setPendingRequests] = useState<PendingChildRequest[]>([]);
  useEffect(() => {
    if (isChildAccount) return;
    const refresh = () => setPendingRequests(loadPendingChildRequests());
    refresh();
    window.addEventListener("aregoland-parent-inbox-updated", refresh);
    return () => window.removeEventListener("aregoland-parent-inbox-updated", refresh);
  }, [isChildAccount]);

  // 1129a (FSK-Treppe, FSK 0/6): Beitritts-Bitten, die ein Kind unter FSK 12
  // gestellt hat. Der Verwalter stimmt zu (→ die Beitrittsanfrage geht ans Haus)
  // oder verwirft sie.
  const [pendingSpaceJoinRequests, setPendingSpaceJoinRequests] = useState<PendingChildSpaceJoinRequest[]>([]);
  useEffect(() => {
    if (isChildAccount) return;
    const refresh = () => setPendingSpaceJoinRequests(loadPendingChildSpaceJoinRequests());
    refresh();
    window.addEventListener("aregoland-parent-space-join-inbox-updated", refresh);
    return () => window.removeEventListener("aregoland-parent-space-join-inbox-updated", refresh);
  }, [isChildAccount]);

  // 1730: Gruppen-Einladungen an ein Kind unter 12. Die Einladung wartet auf
  // dem Kind-Gerät; hier entscheidet der Verwalter.
  const [pendingGroupJoinRequests, setPendingGroupJoinRequests] = useState<PendingChildGroupJoinRequest[]>([]);
  // 1730o: Gruppen, die ein Kind unter 12 anlegen möchte.
  const [pendingGroupCreateRequests, setPendingGroupCreateRequests] = useState<PendingChildGroupCreateRequest[]>([]);
  useEffect(() => {
    if (isChildAccount) return;
    const refresh = () => setPendingGroupCreateRequests(loadPendingChildGroupCreateRequests());
    refresh();
    window.addEventListener("aregoland-parent-group-create-inbox-updated", refresh);
    return () => window.removeEventListener("aregoland-parent-group-create-inbox-updated", refresh);
  }, [isChildAccount]);
  // 4175: Termin-Einladungen an ein Kind unter 12 von jemandem, der nicht sein
  // Verwalter ist. Die Einladung wartet auf dem Kind-Gerät; hier entscheidet er.
  const [pendingCalendarInviteRequests, setPendingCalendarInviteRequests] = useState<PendingChildCalendarInviteRequest[]>([]);
  useEffect(() => {
    if (isChildAccount) return;
    const refresh = () => setPendingCalendarInviteRequests(loadPendingChildCalendarInviteRequests());
    refresh();
    window.addEventListener("aregoland-parent-calendar-invite-inbox-updated", refresh);
    return () => window.removeEventListener("aregoland-parent-calendar-invite-inbox-updated", refresh);
  }, [isChildAccount]);
  useEffect(() => {
    if (isChildAccount) return;
    const refresh = () => setPendingGroupJoinRequests(loadPendingChildGroupJoinRequests());
    refresh();
    window.addEventListener("aregoland-parent-group-join-inbox-updated", refresh);
    return () => window.removeEventListener("aregoland-parent-group-join-inbox-updated", refresh);
  }, [isChildAccount]);

  // 590b (FSK-Treppe): Externe Cloud-Dienste, die ein Kind unter 12 selbst
  // angebunden hat (ab 12 erfährt der Verwalter nichts mehr, 3023). Rein informativ — der Verwalter greift nicht ein, sieht es aber.
  const [cloudLog, setCloudLog] = useState<ChildCloudNotice[]>([]);
  useEffect(() => {
    if (isChildAccount) return;
    const refresh = () => setCloudLog(loadChildCloudLog());
    refresh();
    window.addEventListener("aregoland-child-cloud-log-updated", refresh);
    return () => window.removeEventListener("aregoland-child-cloud-log-updated", refresh);
  }, [isChildAccount]);
  // 1375i: Der eigene Verwalter-Verlauf zu diesem Kind — lokal, geräte-synchron,
  // ohne Server. Frischt bei jeder Änderung des Topfs auf (eigene Handlung ODER
  // Abgleich von einem anderen eigenen Gerät).
  // Gehalten wird der GANZE eigene Verlauf, gefiltert wird beim Anzeigen: welche
  // Geräte zu dem gerade geöffneten Kind gehören, steht erst weiter unten im
  // Baum fest (`groupDevices`), und ein Effekt, der davon abhängt, liefe bei
  // jedem Kind-Wechsel neu an, ohne dass sich die Daten ändern.
  useEffect(() => {
    if (isChildAccount) return;
    const refresh = () => setGuardianAuditLog(loadGuardianAuditEntries());
    refresh();
    window.addEventListener(GUARDIAN_AUDIT_UPDATED_EVENT, refresh);
    return () => window.removeEventListener(GUARDIAN_AUDIT_UPDATED_EVENT, refresh);
  }, [isChildAccount]);
  // 1375r: Offene Umhäng-Aufträge hier abarbeiten — der Familien-Bereich ist der
  // ÜBERLEGTE Moment dafür. Bei einem Passkey- oder Keystore-Konto verlangt das
  // Umhängen eine Unterschrift, also einen Fingerabdruck-Dialog; der
  // Hintergrund-Takt versucht es aus gutem Grund nur bei still signierenden
  // Konten (App.tsx). Hier hat der Mensch die Familie gerade selbst geöffnet —
  // ein Dialog ist erklärbar. Läuft nichts an, weil nichts offen ist.
  useEffect(() => {
    if (isChildAccount || !identity || !hasAuditRebindPending()) return;
    void flushAuditRebind(identity, getSigningKey(identity));
  }, [isChildAccount, identity]);
  // 1375h: Der eigene Verlauf des Kindes — was Verwalter an seinem Konto getan
  // haben. Ab Stufe 6 und dauerhaft; niemand kann ihn ihm wegnehmen.
  useEffect(() => {
    if (!isChildAccount) return;
    const refresh = () => setOwnAuditLog(loadChildGuardianAuditNewestFirst());
    refresh();
    window.addEventListener(CHILD_AUDIT_UPDATED_EVENT, refresh);
    return () => window.removeEventListener(CHILD_AUDIT_UPDATED_EVENT, refresh);
  }, [isChildAccount]);
  // 550a: Die Schein-Erneuerung entfällt — es gibt keine Anruf-Erlaubnis-Scheine
  // mehr (Aras: Server speichert nichts, keine Erlaubnis-Zettel). Das Anruf-Gate
  // liegt allein auf dem Empfänger-Gerät (Kontaktliste). Eine Freigabe wirkt
  // dauerhaft über die Kontaktliste des Kindes; ein Entzug läuft über
  // child_contact_revoked (Hold-und-Pull), nicht über ablaufende Scheine.

  const childIdToName = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of linkedChildren) {
      // 1187: `displayName` aus dem linked_children-Zwischenspeicher kann die
      // Geräte-Kennung des Kindes sein — dann weiterreichen an AL-ID.
      const stored = c.displayName && !isDeviceId(c.displayName) ? c.displayName : "";
      const display = [c.firstName, c.lastName].filter(Boolean).join(" ") || stored || c.al_id || t("menschen.unknownLabel");
      map.set(c.child_id, display);
    }
    return map;
  }, [linkedChildren, t]);
  // 1353d: Die Bitte eines Kindes bestätigen — hier unterschreibt der Verwalter
  // selbst, und ERST damit trägt der Server die Verknüpfung ein.
  const handleConfirmChildLink = async (req: IncomingChildLinkRequest) => {
    if (!identity) return;
    await childLinkAnswers.answer(req, async () => {
      const res = await confirmChildLinkRequest(identity, req);
      if (!res.ok) {
        return res.errorCode === 'network'
          ? t('qrScreen.childLinkNetworkError')
          : childLinkErrorMessage(t, res.status, res.errorCode);
      }
      window.dispatchEvent(new CustomEvent('aregoland-family-refresh'));
      return null;
    });
  };

  // Ablehnen sagt dem Kind Bescheid (unterschrieben) — ein stummes Verwerfen
  // ließe es endlos warten (**P14**).
  const handleDeclineChildLink = async (req: IncomingChildLinkRequest) => {
    if (!identity) return;
    await childLinkAnswers.answer(req, async () => {
      await declineChildLinkRequest(identity, req);
      return null;
    });
  };

  // 1586: Über den zweiten Verwalter entscheiden. Zustimmung wie Ablehnung sind
  // unterschrieben und gehen zurück an das Kind — es trägt die Bitte weiter, und
  // ein stummes Verschwinden ließe es raten, warum nichts passiert (**P14**).
  const handleConsent = async (req: IncomingConsentRequest, granted: boolean) => {
    if (!identity) return;
    // `false` heißt: die Unterschrift kam nicht zustande, also ist NICHTS
    // entschieden — die Frage bleibt stehen (**P16**).
    await consentAnswers.answer(req, async () => (
      await (granted ? grantChildLinkConsent : declineChildLinkConsent)(identity, req)
        ? null
        : t('settings.childLinkConsentSignError')
    ));
  };

  // 2943 D6: approve FIRST, then take the request away. Until here the request
  // was accepted (removed, guardian marked approved) before the server had said
  // anything, and a 403/429 vanished in an empty catch — the card was gone and
  // the child never got the contact. Now a refusal keeps the card and says so
  // (the contract at `approveContactForChild`).
  const handleAcceptRequest = async (req: PendingChildRequest) => {
    if (!identity) return;
    setInboxError(null);
    try {
      // Gemeinsamer Freigabe-Pfad (signiert + lokal gemerkt + Push ans Kind).
      // Identisch zu „Beim Kind einfügen" aus dem Kontakt-Profil (Aufgabe 81).
      await approveContactForChild({
        signingKey: getSigningKey(identity),
        guardianId: identity.deviceId,
        childId: req.childId,
        contactDeviceId: req.fromDeviceId,
        contactDisplayName: req.fromDisplayName,
        contactPublicKeyJwk: req.fromPublicKeyJwk,
        // 374: Der Server liefert keinen Kind-Schlüssel mehr — er kommt aus den
        // fingerabdruck-geprüften Quellen (Kontakt-Eintrag, live gelernter
        // Anwesenheits-Schlüssel). Ohne ihn bleibt der Name unverschlüsselt und
        // damit ganz weg; das Kind zeigt die Kontakt-ID (368c).
        childPublicKeyJwk: getChildPublicKey(req.childId),
      });
    } catch (err) {
      const minutes = err instanceof ApprovalRateLimited ? err.minutes : null;
      setInboxError({ id: req.id, text: minutes !== null
        ? t('settings.parentInboxRateLimited', { count: minutes })
        : t('settings.parentInboxAcceptFailed') });
      return;
    }
    // The card itself is answered inside `approveContactForChild` (6682aw).
  };
  const handleRejectRequest = (req: PendingChildRequest) => {
    rejectPendingChildRequest(req.id);
  };

  // 987h (Aras 987k): Das Kind entfernt einen Verwalter selbst — ab FSK 12, ohne
  // dessen Zustimmung. Signiert mit dem eigenen Identitäts-Schlüssel; der
  // Public-Key reist mit (selbst-zertifizierend), weil Kind-Konten NIE im
  // Verzeichnis stehen und der Server ohne offene WS-Verbindung sonst keinen
  // Schlüssel zum Prüfen hätte. Die Server-Antwort schickt beiden Seiten ein
  // `child_unlinked` — die lokale Aufräum-Arbeit (Verwalter aus der Identität,
  // Familien-Gruppen des Ex-Verwalters) macht der vorhandene Handler dafür.
  const handleRemoveGuardian = async () => {
    if (!identity || !removeGuardianTarget || removingGuardian) return;
    setRemoveGuardianError(null);
    setRemovingGuardian(true);
    try {
      const ts = new Date().toISOString();
      const sig = await signData(
        getSigningKey(identity),
        identity.deviceId + 'remove_guardian' + removeGuardianTarget.id + ts,
      );
      const resp = await fetch('/child-settings/remove-guardian', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          child_id: identity.deviceId,
          guardian_id: removeGuardianTarget.id,
          signature: sig,
          timestamp: ts,
          public_key_jwk: identity.publicKeyJwk,
        }),
      });
      if (resp.ok) {
        // Lokal sofort nachziehen — der eigene `child_unlinked`-Push kommt über
        // den offenen WS, aber die Liste soll nicht darauf warten.
        // Kein Erfolgs-Toast: der Verwalter verschwindet aus der Liste — das
        // ist die Rückmeldung (0.1.56).
        removeVerwalter(removeGuardianTarget.id);
        // 1375h: Das Kind hat selbst gehandelt — der Eintrag entsteht hier, ohne
        // Zustellweg und ohne Prüfung. Er bleibt: was ein Kind über sein eigenes
        // Konto weiß, nimmt ihm niemand mehr weg.
        recordOwnAuditEntry('guardian_link', 'removed_by_child');
        setVerwalterNames(prev => prev.filter(v => v.id !== removeGuardianTarget.id));
        // 1353j: Mit dem Lösen ist JEDE wartende Bitte verbraucht — der Server
        // nimmt sie nicht mehr an. Stünde hier weiter „warte auf Bestätigung",
        // wartete der Mensch auf etwas, das nie kommt (**P14**).
        clearAllPendingChildLinks();
        setRemoveGuardianTarget(null);
      } else {
        const err = await resp.json().catch(() => ({}));
        console.error('remove-guardian Fehler:', resp.status, err);
        // Der Dialog bleibt offen und trägt den Grund unter seinem Knopf.
        setRemoveGuardianError(t('settings.childRemoveGuardianFailed'));
      }
    } catch (err) {
      console.error('remove-guardian Netzwerkfehler:', err);
      setRemoveGuardianError(t('settings.childRemoveGuardianNetworkError'));
    }
    setRemovingGuardian(false);
  };

  // 1129a: Verwalter stimmt dem Haus-Beitritt eines FSK-<12-Kindes zu. Signierter
  // POST an den Server (approveSpaceJoinForChild); ERST DORT entsteht die
  // Beitrittsanfrage ans Haus — der Gründer entscheidet danach wie immer. Die
  // Bitte fliegt lokal sofort aus der Inbox.
  //
  // 2945ak (Aras 2943af): der Verwalter KANN sein Kind in ein Haus über dessen
  // Stufe bringen — nach unten; ein Kinder-Haus nimmt auch so kein älteres
  // Kind. Weist der Server ab, bleibt die Bitte liegen und der Grund steht
  // an ihr (unten), dem Kind wird keiner genannt (Katalog: keine
  // Alters-Begründung nach außen).
  const handleAcceptSpaceJoinRequest = async (req: PendingChildSpaceJoinRequest) => {
    if (!identity) return;
    setInboxError(null);
    try {
      const ok = await approveSpaceJoinForChild({
        identity,
        childId: req.childId,
        spaceId: req.spaceId,
        spaceName: req.spaceName,
        gruenderId: req.gruenderId,
        sealed: req.sealed,
        // 1291: Das Pre-Key-Bündel des Kindes durchreichen — ohne es hätte das
        // Kind nach dem Beitritt keinen Weg, vom Gründer etwas zu empfangen.
        childBundle: req.bundle,
        // 374: wie beim Kontakt-Annehmen — ohne Kind-Schlüssel bliebe der
        // Haus-Name unverschlüsselt und käme beim Kind nie an.
        childPublicKeyJwk: getChildPublicKey(req.childId),
      });
      if (!ok) {
        // Die Bitte bleibt LIEGEN, wenn sie nicht durchkam — vorher flog sie
        // schon vor dem Aufruf aus der Inbox, und beim Scheitern war sie weg,
        // während ein Toast fünf Sekunden lang den Grund trug. Danach stand der
        // Verwalter ohne Bitte und ohne Erklärung da (P14).
        setInboxError({ id: req.id, text: t('settings.spaceJoinRequestFailed') });
        return;
      }
      markPendingChildSpaceJoinRequestAnswered(req.id);
    } catch {
      setInboxError({ id: req.id, text: t('settings.spaceJoinRequestNetworkError') });
    }
  };
  const handleRejectSpaceJoinRequest = (req: PendingChildSpaceJoinRequest) => {
    removePendingChildSpaceJoinRequest(req.id);
  };

  // 1730: Verwalter nimmt eine Gruppen-Einladung für sein Kind an. Kein Server
  // dazwischen — das unterschriebene Ja geht über die Zustell-Warteschlange
  // ans Kind-Gerät, und erst dort entsteht die Gruppe. Liegt das Ja nicht
  // sicher in der Warteschlange, bleibt die Einladung stehen und der Grund
  // steht an ihr (P14).
  const handleAcceptGroupJoinRequest = async (req: PendingChildGroupJoinRequest) => {
    if (!identity) return;
    setInboxError(null);
    const ok = await approveGroupJoinForChild({
      identity,
      childId: req.childId,
      groupId: req.groupId,
      groupName: req.groupName,
      rosterDigest: req.rosterDigest,
      members: req.members,
      memberCount: req.memberCount,
    });
    if (!ok) {
      setInboxError({ id: req.id, text: t('settings.groupJoinRequestFailed') });
      return;
    }
    markPendingChildGroupJoinRequestAnswered(req.id);
  };
  // Ablehnen: die Einladung fliegt hier raus, sonst passiert nichts. Das Kind
  // bleibt draußen, und niemand erfährt einen Grund (P9).
  const handleRejectGroupJoinRequest = (req: PendingChildGroupJoinRequest) => {
    removePendingChildGroupJoinRequest(req.id);
  };

  // 4175: Verwalter nimmt eine Termin-Einladung für sein Kind unter 12 an. Das
  // unterschriebene Ja geht über die Zustell-Warteschlange ans Kind-Gerät, und
  // erst dort kommt der Termin in den Kalender. Liegt das Ja nicht sicher in der
  // Warteschlange, bleibt die Karte stehen und der Grund steht an ihr (P14).
  const handleAcceptCalendarInviteRequest = async (req: PendingChildCalendarInviteRequest) => {
    if (!identity) return;
    setInboxError(null);
    const ok = await approveCalendarInviteForChild({
      identity,
      childId: req.childId,
      eventId: req.eventId,
      inviteDigest: req.inviteDigest,
      title: req.title,
    });
    if (!ok) {
      setInboxError({ id: req.id, text: t('settings.groupJoinRequestFailed') });
      return;
    }
    markPendingChildCalendarInviteRequestAnswered(req.id);
  };
  // Ablehnen: die Karte fliegt hier raus, sonst passiert nichts. Beim Kind
  // erscheint der Termin nie, und wer eingeladen hat, erfährt nichts (P9).
  const handleRejectCalendarInviteRequest = (req: PendingChildCalendarInviteRequest) => {
    removePendingChildCalendarInviteRequest(req.id);
  };

  // 1730o: Verwalter stimmt einer Gruppe zu, die sein Kind anlegen möchte. Das
  // Ja ist an genau den Namen und genau die Mitglieder dieser Karte gebunden —
  // das Kind-Gerät legt nichts anderes an. Liegt das Ja nicht sicher in der
  // Warteschlange, bleibt der Wunsch stehen und der Grund steht an ihm (P14).
  const handleAcceptGroupCreateRequest = async (req: PendingChildGroupCreateRequest) => {
    if (!identity) return;
    setInboxError(null);
    // 3382ao: the child may have withdrawn the wish while this card stood on
    // screen. Then its row is gone from the store, and a yes would create
    // nothing — the card goes instead of a button that silently does nothing.
    if (!loadPendingChildGroupCreateRequests().some((r) => r.id === req.id && !r.answeredAt)) {
      setPendingGroupCreateRequests(loadPendingChildGroupCreateRequests());
      return;
    }
    const ok = await approveGroupCreateForChild({
      identity,
      childId: req.childId,
      requestId: req.requestId,
      groupName: req.groupName,
      memberIds: req.members.map((m) => m.deviceId),
    });
    if (!ok) {
      setInboxError({ id: req.id, text: t('settings.groupJoinRequestFailed') });
      return;
    }
    markPendingChildGroupCreateRequestAnswered(req.id);
  };
  // Ablehnen: der Wunsch fliegt hier raus, sonst passiert nichts (P9). Beim Kind
  // bleibt er stehen, bis es ihn zurückzieht — gesagt wird es ihm am Küchentisch.
  const handleRejectGroupCreateRequest = (req: PendingChildGroupCreateRequest) => {
    removePendingChildGroupCreateRequest(req.id);
  };

  // Parent-Link Scanner State
  const [parentScanError, setParentScanError] = useState<string | null>(null);
  // 1353d: Verknüpft ist das Konto erst, wenn der Server es bestätigt hat — der
  // Stand steht darum im Verwalter-Speicher (`setKindStatus` aus dem
  // `child_linked`-Push), nicht in einer Bildschirm-Variable, die ein Wechsel
  // vergisst.
  // Geräte-ID des Verwalters — nie selbst anzeigen, nur über resolveSenderDisplayName (2822j).
  const parentLinked = getVerwalter()[0] ?? null;
  const heldGuardians = new Set(getVerwalter());
  // „Verknüpft" also stands when the list is empty but the FSK level came from a
  // guardian (a second device before its sync). Not in the dropped-guardian
  // state (0.1.91): there the FSK record still says „parent", yet this device
  // dropped the guardian for want of an anchor — the way back is a new scan,
  // so the scanner has to stand here, the very way the Kreis card names.
  const parentLinkedShown = !!parentLinked
    || (!isGuardianDropShown() && !!loadFsk()?.verified && loadFsk()?.method === "parent");
  // 1353d: Die eigene, noch unbestätigte Bitte um eine Verwalter-Verknüpfung. Sie
  // lebt im Speicher (`child-link-pending.ts`), nicht in diesem Bildschirm — sonst
  // wäre sie nach einem Wechsel oder Neustart unsichtbar, obwohl sie weiterläuft.
  // 1353e: Gescannte/getippte Verwalter-Kennung, die noch NICHT abgeschickt ist —
  // erst kommt die Frage, was das Verknüpfen bedeutet, dann der Knopf. Vorher
  // verknüpfte der Scan sofort, ohne dass irgendwo stand, was danach gilt.
  // 1357: Der Bestätigungs-Schritt hält den GANZEN Code, nicht nur die Kennung —
  // der Einmal-Teil muss bis zum Unterschreiben durchreisen.
  const [parentConfirm, setParentConfirm] = useState<ChildLinkCode | null>(null);
  const [parentPending, setParentPending] = useState<PendingChildLink | null>(
    () => loadPendingChildLinks()[0] ?? null,
  );
  useEffect(() => {
    const refresh = () => setParentPending(loadPendingChildLinks()[0] ?? null);
    window.addEventListener("aregoland-child-link-pending-changed", refresh);
    return () => window.removeEventListener("aregoland-child-link-pending-changed", refresh);
  }, []);
  // 2955cf: The guardian's name comes after the link — its card (contact) and
  // its shared profile arrive seconds later. The „Verknüpft mit …" line was
  // resolved once and kept „Unbekannt" while the name already stood in Menschen.
  const [, setGuardianNameTick] = useState(0);
  useEffect(() => {
    const bump = () => setGuardianNameTick((n) => n + 1);
    const events = ["aregoland-contacts-changed", "aregoland-shared-profile-updated", "aregoland-contact-notes-changed"];
    for (const e of events) window.addEventListener(e, bump);
    return () => { for (const e of events) window.removeEventListener(e, bump); };
  }, []);
  // 1353d: Bitten von Kindern, die MICH als Verwalter wollen — sie warten hier,
  // bis der Mensch sie bestätigt oder ablehnt.
  const [childLinkRequests, setChildLinkRequests] = useState<IncomingChildLinkRequest[]>(
    () => loadIncomingChildLinkRequests(),
  );
  const childLinkAnswers = useRequestAnswers(childLinkRequests, {
    keyOf: (r) => `${r.childId}|${r.timestamp}`,
    askerOf: (r) => r.childId,
    load: loadIncomingChildLinkRequests,
  });
  useEffect(() => {
    const refresh = () => setChildLinkRequests(loadIncomingChildLinkRequests());
    window.addEventListener("aregoland-child-link-requests-changed", refresh);
    return () => window.removeEventListener("aregoland-child-link-requests-changed", refresh);
  }, []);
  // 1586: Fragen an MICH als vorhandenen Verwalter — „soll dieser Mensch zweiter
  // Verwalter deines Kindes werden?". Ohne meine Zustimmung entsteht kein zweiter
  // Platz (der Riegel liegt am Server, `/child-link`).
  const [consentRequests, setConsentRequests] = useState<IncomingConsentRequest[]>(
    () => loadIncomingConsentRequests(),
  );
  const consentAnswers = useRequestAnswers(consentRequests, {
    keyOf: (r) => `${r.childId}|${r.newParentId}|${r.childTimestamp}`,
    askerOf: (r) => `${r.childId}|${r.newParentId}`,
    load: loadIncomingConsentRequests,
  });
  useEffect(() => {
    const refresh = () => setConsentRequests(loadIncomingConsentRequests());
    window.addEventListener("aregoland-child-link-consent-changed", refresh);
    return () => window.removeEventListener("aregoland-child-link-consent-changed", refresh);
  }, []);
  // Manuelle Code-Eingabe als Alternative zum Kamera-Scan (Support #84): das
  // Kind tippt/fügt den Verknüpfungscode vom Elternteil ein, wenn die Kamera
  // nicht geht oder kein QR zur Hand ist.
  const [parentManualOpen, setParentManualOpen] = useState(false);
  const [parentManualCode, setParentManualCode] = useState("");

  // Gemeinsamer Abschluss der Verwalter-Verknüpfung — vom Kamera-Scanner UND von
  // der manuellen Code-Eingabe genutzt. `code` ist der bereits dekodierte
  // Verknüpfungscode (Eltern-Geräte-ID + Einmal-Teil, decodeChildLinkPayload). Signatur-Gate (281): erst Server
  // fragen, Kind-Status wird ERST nach bestätigter Verknüpfung gesetzt (316c).
  const finishGuardianLink = useCallback(async (code: ChildLinkCode) => {
    const childId = identity?.deviceId ?? '';
    if (!childId) return;
    if (code.parentId === childId) { setParentScanError(t('qrScreen.childLinkSelf')); return; }
    // 1353d: Scan/Eingabe legen die Verknüpfung nicht mehr an, sie BITTEN darum.
    // Wirksam wird sie erst mit der Unterschrift des Verwalters; bis dahin bleibt
    // das eigene Konto unverändert. Netz braucht es dafür nicht — die Bitte wartet
    // lokal und geht raus, sobald der Verwalter erreichbar ist.
    const res = await requestGuardianLink(identity!, code.parentId, code.ticket);
    if (!res.ok) {
      setParentScanError(t('qrScreen.childLinkSignError'));
      return;
    }
    setParentConfirm(null);
    setParentManualOpen(false);
    setParentManualCode('');
  }, [identity, t]);

  // 1353e: Der Zwischenschritt zwischen Erkennen und Verknüpfen. Der Selbst-Check
  // läuft schon hier, damit der Mensch den Fehler dort sieht, wo er getippt hat —
  // und nicht erst hinter einer Frage, die er umsonst beantwortet hat.
  const askGuardianLink = useCallback((code: ChildLinkCode) => {
    setParentScanError(null);
    if (code.parentId === (identity?.deviceId ?? '')) { setParentScanError(t('qrScreen.childLinkSelf')); return; }
    setParentConfirm(code);
  }, [identity, t]);

  // 1349g: Kamera-Leben und Erkennung kommen aus dem gemeinsamen Scanner. Diese
  // Stelle erwartet einen VERWALTER-Code — alles andere wird jetzt trotzdem
  // erkannt und benannt. Vorher stand hier `if (!code) return;` ohne ein Wort:
  // ein Haus- oder Kontakt-Code verschwand lautlos, die Kamera lief weiter
  // (**P14**). Der Tipp-Weg darunter meldete denselben Fehlgriff sehr wohl.
  //
  // Nebenbei behoben: diese Stelle räumte die Kamera beim Verlassen NICHT ab —
  // sie lief nach einem Reiter-Wechsel weiter. Der gemeinsame Haken tut es.
  const {
    scanning: parentScanActive, cameraError: parentCameraError, other: parentScannedOther,
    start: startParentScanner, stop: stopParentScanner, restart: rescanParent,
  } = useCodeScanner({
    regionId: 'parent-scan-region',
    expect: 'child-link',
    // 1353e: Erst fragen, dann verknüpfen — der Scan allein entscheidet nichts.
    onMatch: (r) => { if (r.type === 'child-link') askGuardianLink({ parentId: r.parentId, ticket: r.ticket }); },
    noCameraText: t('settings.fskParentNoCamera'),
  });

  // Manuelle Alternative zum Kamera-Scan: den Verknüpfungscode vom Elternteil
  // eintippen/einfügen (gestempelter `AG1k:<kennung>.<einmal-teil>`-Code; eine
  // bare Eltern-Geräte-ID nimmt decodeChildLinkPayload seit 1357 nicht mehr an).
  const submitParentCode = useCallback(async () => {
    setParentScanError(null);
    const code = decodeChildLinkPayload(parentManualCode.trim());
    if (!code) { setParentScanError(t('settings.fskParentInvalidQR')); return; }
    askGuardianLink(code);
  }, [parentManualCode, t, askGuardianLink]);

  // Load children from server
  useEffect(() => {
    if (!identity) return;
    // 2943 D14: a burst of refresh events (link push, family refresh, identity)
    // ran up to three /whoami in a row, and a slower older answer could land
    // after the newer one. Now the burst is coalesced into ONE fetch, and an
    // answer whose effect was superseded is dropped (cancel flag).
    let cancelled = false;
    const timer = setTimeout(() => {
    if (cancelled) return;
    // Aufgabe 280: linked_children + Verwalter sind sensibel — signiert anfragen,
    // sonst liefert der Server nur die unsensiblen Felder.
    buildWhoamiUrl(identity)
      .then(url => fetch(url))
      .then(r => r.ok ? r.json() : null)
      .then(data => {
        if (cancelled) return;
        if (data?.linked_children) {
          // 368j (A3): Der Server liefert für Kinder keinen Namen mehr in
          // linked_children. Den Anzeigenamen aus dem geräte-synchron gepflegten
          // Profil-Speicher (aregoland_child_profiles, 368i) ergänzen, sonst zeigt
          // die Liste die Aregoland-ID statt des Namens. Verknüpfung/FSK/Key
          // bleiben Server-Wahrheit.
          // The list is server truth from an owner-proven answer, the same as in
          // `auth_ok`: keep the device cache in step with it. Otherwise a child
          // just confirmed here stayed out of every cache reader („Beim Kind
          // einfügen" in the contact detail) until the next reconnect.
          saveLinkedChildrenFromServer(data.linked_children);
          const enriched = (data.linked_children as LinkedChild[]).map(c => {
            if (c.firstName || c.lastName || c.displayName) return c;
            const hint = { groupId: c.group_id, alId: c.al_id };
            const p = getChildProfile(c.child_id, hint);
            if (!p) {
              // No name set by the guardian: the child's own (shared profile,
              // contact) — the name the Menschen list shows, not its AL-ID.
              const own = childOwnName(c.child_id, hint);
              return own ? { ...c, displayName: own } : c;
            }
            const full = [p.firstName, p.lastName].filter(Boolean).join(' ').trim();
            return {
              ...c,
              firstName: p.firstName,
              lastName: p.lastName,
              nickname: p.nickname,
              displayName: p.nickname?.trim() || full || undefined,
            };
          });
          setLinkedChildren(enriched);
        }
        // 987b: `guardian_settings_allowed` gibt es nicht mehr (Schalter, Feld und
        // Endpunkt sind weg) — ab FSK 12 wirkt ohnehin keine Verwalter-Einstellung.
        const guardianIds = [data?.guardian_1, data?.guardian_2].filter(Boolean) as string[];
        if (guardianIds.length > 0) {
          // Aufgabe 285: /child-settings/:id gibt Profildaten nur noch signiert
          // heraus. Das Kind weist sich aus, der Server liefert den Namen seines
          // Verwalters (Ziel ist ein Verwalter des Anfragenden).
          // 417s: lokale Namens-Quelle (geteiltes Profil + Kontakt) vorab laden —
          // gleiche Quelle wie die Menschen-Liste, damit der vom Verwalter gesetzte
          // Name auch dann erscheint, wenn das Server-Verzeichnis ihn noch nicht hat.
          const sharedProfiles = loadSharedContactProfiles();
          const contactsById = new Map(loadContacts().map(c => [c.deviceId, c]));
          Promise.all(guardianIds.map(async vid => {
            try {
              const ts = new Date().toISOString();
              const sig = await signData(getSigningKey(identity!), vid + 'child_settings' + ts);
              // 2955ct: the proof travels in headers, not in the address.
              const params = new URLSearchParams({ requester_id: identity!.deviceId });
              const r = await fetch(`/child-settings/${encodeURIComponent(vid)}?${params.toString()}`, {
                headers: proofHeaders({ signature: sig, timestamp: ts }),
              });
              const d = r.ok ? await r.json() : null;
              return { id: vid, name: resolveVerwalterName(vid, d, sharedProfiles[vid], contactsById.get(vid)) };
            } catch {
              return { id: vid, name: resolveVerwalterName(vid, null, sharedProfiles[vid], contactsById.get(vid)) };
            }
          })).then(names => { if (!cancelled) setVerwalterNames(names); });
        }
      })
      .catch(() => {});
    }, 150);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [identity, familyRefreshBump]);

  // 3212e (0.1.91): the drop note changes when a dropped guardian is scanned
  // again (or dropped) — „Meine Verwalter" re-reads which of them this device holds.
  const [, setDropNoteBump] = useState(0);
  useEffect(() => {
    const onDropNote = () => setDropNoteBump(v => v + 1);
    window.addEventListener(GUARDIAN_DROP_NOTE_EVENT, onDropNote);
    return () => window.removeEventListener(GUARDIAN_DROP_NOTE_EVENT, onDropNote);
  }, []);

  // Aufgabe 79: Auf Server-Pushes anderer Verwalter-Geräte die Kinderliste
  // frisch aus der Server-Wahrheit (/whoami) nachladen — kein Client-Merge.
  useEffect(() => {
    const onRefresh = () => setFamilyRefreshBump(v => v + 1);
    window.addEventListener('aregoland-family-refresh', onRefresh);
    return () => window.removeEventListener('aregoland-family-refresh', onRefresh);
  }, []);

  // 464: Freigabe-Status nicht über einen Kind-Wechsel hinweg stehen lassen.
  // 6660: only the change of the child — a mere refresh of the list of children
  // took the row's message away in the middle of a run.
  useEffect(() => {
    setReleaseDone(null);
    setReleaseErrors({});
    setReleaseBusyId(null);
    setReleaseRunning(false);
    return () => { releaseRun.current++; };
  }, [selectedChild]);

  // Load child profile when selected
  useEffect(() => {
    if (!selectedChild) return;
    const child = linkedChildren.find(c => c.child_id === selectedChild);
    if (!child) return;
    // 1347a: über alle Geräte-Kennungen dieses Kindes lesen. Rückt beim Server
    // ein anderes Gerät zum Vertreter der Gruppe nach (altes Gerät weg, neues
    // nach dem Speicher-Leeren dazu), lag das Profil sonst unerreichbar unter
    // der vorigen Kennung — die Seite stand leer da.
    const cp = (getChildProfile(child.child_id, { groupId: child.group_id, alId: child.al_id })
      ?? {}) as Record<string, any>;
    setChildFirstName(cp.firstName ?? child.firstName ?? '');
    setChildLastName(cp.lastName ?? child.lastName ?? '');
    setChildNickname(cp.nickname ?? child.nickname ?? '');
    setChildStatus(cp.status ?? '');
    setChildAddresses(cp.addresses ?? []);
    setChildSocialLinks(cp.socialLinks ?? []);
    setChildContactEntries(cp.contactEntries ?? []);
    setChildAvatarBase64(cp.avatarBase64 ?? null);
    setChildNickSelfEdit(child.nickname_self_edit ?? false);
    // visibleSpaceIds — parent-side per-child Whitelist (Aufgabe 1083)
    try {
      const map = JSON.parse(readLocal('aregoland_child_visible_spaces') ?? '{}');
      const ids = pickByChildAlias<string[]>(map, child.child_id, { groupId: child.group_id, alId: child.al_id });
      setChildVisibleSpaceIds(Array.isArray(ids) ? ids : null);
    } catch { setChildVisibleSpaceIds(null); }
    // Räume des Verwalters laden — Quelle für die Multi-Select-Liste. Die
    // Mitglieder braucht die Auswahl: angeboten werden nur Häuser, in denen
    // auch das Kind ist (1774, `spacesSharedWithChild`).
    try {
      const spaces = JSON.parse(readLocal('aregoland_spaces') ?? '[]');
      setParentSpaces(Array.isArray(spaces)
        ? spaces.map((s: { id: string; name: string; color?: string; members?: ScopeMember[] }) => ({ id: s.id, name: s.name, color: s.color, members: s.members }))
        : []);
    } catch { setParentSpaces([]); }
    // Aufgabe 80: zuletzt gesetzte Verwalter-Einstellungen für dieses Kind laden.
    try {
      const map = JSON.parse(readLocal(CHILD_GUARDIAN_SETTINGS_KEY) ?? '{}');
      setChildGuardianSettings(
        pickByChildAlias<Record<string, unknown>>(map, child.child_id, { groupId: child.group_id, alId: child.al_id }) ?? {},
      );
    } catch { setChildGuardianSettings({}); }
  }, [selectedChild, linkedChildren]);

  // 1601: Ein Kind-Wechsel nimmt die Absage des vorigen Kindes mit. Sie hängt an
  // DIESEM Kind ("noch nicht bei seinen Geräten") — stehen geblieben, stünde sie
  // beim nächsten über einem Profil, für das sie nie galt.

  // 1707: Was dieses Gerät dem Kind noch nicht zustellen konnte, steht als
  // Zustand an der Stelle, an der es gesetzt wurde — abgeleitet aus der
  // gehaltenen Zustellung selbst, nicht aus dem Moment des Speicherns. Neu
  // gelesen wird, wenn sich die Zustellungen ändern (Quittung, neuer Stand) und
  // wenn eine frische die Unterwegs-Spanne überschreitet.
  const [deliveriesVersion, setDeliveriesVersion] = useState(0);
  useEffect(() => {
    // 1979e: AUCH beim Betreten, nicht nur auf das Ereignis. Die Quittung kommt
    // meist, während der Verwalter ganz woanders in der App ist — dieser
    // Zuhörer hängt aber am Familien-Reiter. Ohne den Lauf beim Betreten stünde
    // eine längst angekommene Antwort hier weiter als „in Zustellung", bis
    // zufällig die nächste Zustellung etwas bewegt. Das wäre ein Ja, das nicht
    // stimmt, mit umgekehrtem Vorzeichen (**P16**).
    answerReleasedChildRequests(); // 6682aw: first, so the sweep below takes them too
    dropAnsweredChildRequests(linkedChildren.map(c => c.child_id));
    const onChange = () => {
      // 1979e (0.1.88): Die Quittung des Kindes räumt jede beantwortete Bitte
      // weg, deren Ja nicht mehr hier liegt. „Zugestellt" wird nicht angesagt —
      // die Ankunft sagt das Verschwinden der Karte (0.1.68).
      dropAnsweredChildRequests(linkedChildren.map(c => c.child_id));
      setDeliveriesVersion(v => v + 1);
    };
    // 6682aw: a release a sister device gave answers the card here as well.
    const onGrants = () => { answerReleasedChildRequests(); onChange(); };
    window.addEventListener(GUARDIAN_DELIVERIES_CHANGED_EVENT, onChange);
    window.addEventListener(CALL_GRANTS_UPDATED_EVENT, onGrants);
    return () => {
      window.removeEventListener(GUARDIAN_DELIVERIES_CHANGED_EVENT, onChange);
      window.removeEventListener(CALL_GRANTS_UPDATED_EVENT, onGrants);
    };
  }, [linkedChildren]);
  useEffect(() => {
    const child = selectedChild ? linkedChildren.find(c => c.child_id === selectedChild) : undefined;
    if (!child) return;
    const group = child.group_id ?? child.child_id;
    const ids = linkedChildren.filter(c => (c.group_id ?? c.child_id) === group).map(c => c.child_id);
    const { nextChangeInMs } = waitingGuardianDeliveries(ids, '');
    if (nextChangeInMs === null) return;
    const timer = setTimeout(() => setDeliveriesVersion(v => v + 1), nextChangeInMs + 50);
    return () => clearTimeout(timer);
  }, [selectedChild, linkedChildren, deliveriesVersion]);

  // Live-Updates vom Kind, von einem anderen Verwalter (über das Kind, 1707)
  // und von den eigenen Geräten.
  useEffect(() => {
    const child = selectedChild ? linkedChildren.find(c => c.child_id === selectedChild) : undefined;
    const hint = child ? { groupId: child.group_id, alId: child.al_id } : undefined;
    const onProfile = () => {
      // Die Kinder-Liste trägt den Namen mit — sonst stünde oben der neue Name
      // und in der Liste weiter der alte.
      setLinkedChildren(prev => prev.map(c => {
        const p = getChildProfile(c.child_id, { groupId: c.group_id, alId: c.al_id });
        if (!p) {
          // No name of the guardian's: the child's own, once it has arrived
          // (its contact entry lands a moment after „Bestätigen").
          const shown = c.displayName?.trim() ?? '';
          if (shown && shown !== c.al_id) return c;
          const own = childOwnName(c.child_id, { groupId: c.group_id, alId: c.al_id });
          return own ? { ...c, displayName: own } : c;
        }
        const full = [p.firstName, p.lastName].filter(Boolean).join(' ').trim();
        const displayName = p.nickname?.trim() || full || c.displayName;
        return { ...c, firstName: p.firstName, lastName: p.lastName, nickname: p.nickname, displayName };
      }));
      if (!selectedChild) return;
      const cp = (getChildProfile(selectedChild, hint) ?? {}) as Record<string, any>;
      if (cp.firstName !== undefined) setChildFirstName(cp.firstName);
      if (cp.lastName !== undefined) setChildLastName(cp.lastName);
      if (cp.nickname !== undefined) setChildNickname(cp.nickname);
      if (cp.status !== undefined) setChildStatus(cp.status);
      if (cp.addresses !== undefined) setChildAddresses(cp.addresses);
      if (cp.socialLinks !== undefined) setChildSocialLinks(cp.socialLinks);
      if (cp.contactEntries !== undefined) setChildContactEntries(cp.contactEntries);
      if (cp.avatarBase64 !== undefined) setChildAvatarBase64(cp.avatarBase64);
    };
    const onMirror = () => {
      if (!selectedChild) return;
      try {
        const map = JSON.parse(readLocal(CHILD_GUARDIAN_SETTINGS_KEY) ?? '{}');
        setChildGuardianSettings(pickByChildAlias<Record<string, unknown>>(map, selectedChild, hint) ?? {});
      } catch { /* unlesbar → Anzeige bleibt */ }
      try {
        const map = JSON.parse(readLocal('aregoland_child_visible_spaces') ?? '{}');
        const ids = pickByChildAlias<string[]>(map, selectedChild, hint);
        setChildVisibleSpaceIds(Array.isArray(ids) ? ids : null);
      } catch { /* unlesbar → Anzeige bleibt */ }
    };
    const onGrants = () => setGrantsVersion(v => v + 1);
    window.addEventListener('aregoland-child-profile-updated', onProfile);
    window.addEventListener('aregoland-linked-children-updated', onProfile);
    window.addEventListener(GUARDIAN_MIRROR_UPDATED_EVENT, onMirror);
    window.addEventListener(CALL_GRANTS_UPDATED_EVENT, onGrants);
    window.addEventListener(HELD_REVOKES_CHANGED_EVENT, onGrants);
    return () => {
      window.removeEventListener(HELD_REVOKES_CHANGED_EVENT, onGrants);
      window.removeEventListener('aregoland-child-profile-updated', onProfile);
      window.removeEventListener('aregoland-linked-children-updated', onProfile);
      window.removeEventListener(GUARDIAN_MIRROR_UPDATED_EVENT, onMirror);
      window.removeEventListener(CALL_GRANTS_UPDATED_EVENT, onGrants);
    };
  }, [selectedChild, linkedChildren]);

  const handleGenerateQR = () => {
    if (!identity) return;
    // 834 (Weg a): „Kind hinzufügen" ist ein interaktiver Einrichtungs-Moment — hier
    // den einmaligen Beglaubigungs-Tipp setzen, der den (touch-freien) Konto-Schlüssel
    // des Verwalters an sein Gerät bindet. Nötig, damit das Kind die geteilte Geräte-
    // Liste an die verankerte Verwalter-ID binden kann (834o); touch-frei bei
    // Software-Konten. Fire-and-forget — der QR erscheint sofort.
    void ensureAccountKeyCert({ allowTouch: true });
    // 599i: einheitliche QR-Schablone — gestempelter Kind-Code (AG1k) in QrCodeTile.
    // 1357: Jedes Öffnen würfelt einen frischen Einmal-Teil — zwei Kinder
    // nacheinander bekommen also nie denselben Code, und jeder Code trägt genau
    // eine Bitte. Rein lokal, kein Netz nötig: der Verwalter kann den Code auch
    // offline zeigen (warum die früheren Teile dabei gültig bleiben, steht bei
    // `issueChildLinkTicket`).
    // 1589: Das Ausstellen sagt jetzt, ob der Einmal-Teil wirklich abgelegt
    // wurde. Liegt er nicht, kann DIESES Gerät ihn beim Eintreffen der Bitte
    // nicht wiedererkennen — `claimChildLinkTicket` wirft sie stumm weg
    // (**S12**, so gewollt), und zwar jede und für immer. Genau das ist Aras'
    // „ich scanne und es passiert nichts" (Support #122). Der Code wird darum
    // gar nicht erst gezeigt; stattdessen steht da, was fehlt und wer es
    // auflösen kann (**P14**), statt eines QR, den wir nie einlösen (**P16**).
    const ausgestellt = issueChildLinkTicket();
    setChildLinkCode(ausgestellt.stored ? createChildLinkPayload(identity, ausgestellt.ticket) : null);
    setChildLinkCodeUnstored(!ausgestellt.stored);
    setShowAddChild(true);
  };

  // 11.16: Deep-Link „Kind hinzufügen" aus dem Kreis-Kopf-Menü öffnet direkt
  // den QR (einmalig beim Mount; nur Verwalter-Sicht, wie der bisherige
  // ChildProfileScreen — der Kreis-Add war schon immer der direkte Weg).
  useEffect(() => {
    if (initialShowAddChild && !isChildAccount) handleGenerateQR();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Child Detail View ──
  const activeChild = selectedChild ? linkedChildren.find(c => c.child_id === selectedChild) : null;
  if (activeChild) {
    // 1187: wie in `childIdToName` — eine Geräte-Kennung ist kein Name.
    const activeStored = activeChild.displayName && !isDeviceId(activeChild.displayName) ? activeChild.displayName : '';
    const childDisplayName = [activeChild.firstName, activeChild.lastName].filter(Boolean).join(' ') || activeStored || activeChild.al_id || t("menschen.unknownLabel");
    const childInitial = (activeChild.firstName?.[0] || activeChild.al_id?.[0] || '?').toUpperCase();
    // 503c: Alle Geräte DIESES Kindes (gleiche group_id). Mehrere Geräte desselben
    // Kind-Menschen erscheinen als EINE Karte; hier liegt die Geräte-Liste fürs
    // Detail (Anzeige + „Gerät entfernen"). FSK ist kontoweit → höchste Stufe.
    const groupId = activeChild.group_id ?? activeChild.child_id;
    const groupDevices = linkedChildren.filter(c => (c.group_id ?? c.child_id) === groupId);
    const childFsk = Math.max(activeChild.fsk_stufe ?? 0, ...groupDevices.map(d => d.fsk_stufe ?? 0));
    // 1774: Der Verwalter bestimmt nur über Häuser, in denen er UND das Kind
    // sind. Die Häuser, in denen nur das Kind ist, kennt er nicht und soll sie
    // nicht kennen (R2) — beim Kind bleiben sie immer sichtbar.
    const sharedSpaces = spacesSharedWithChild(parentSpaces, [
      ...groupDevices.map(d => d.child_id),
      ...childDeviceAliases(activeChild.child_id, { groupId: activeChild.group_id, alId: activeChild.al_id }),
    ]);
    const sharedSpaceIds = sharedSpaces.map(sp => sp.id);
    const shownVisibleSpaceIds = (childVisibleSpaceIds ?? sharedSpaceIds).filter(id => sharedSpaceIds.includes(id));
    // 987 (Aras-Grundsatz aus 921): Ab FSK 12 ist das Kind eigenständig — der
    // Verwalter kann an SEINEM Konto nichts mehr ändern. Diese Seite wird ab hier
    // zur reinen Anzeige: Profil nur lesen, Einstellungen nur ein Hinweis, kein
    // Datenexport. NICHT betroffen: „Verknüpfung lösen" (der Verwalter darf sich
    // jederzeit selbst herausnehmen, egal welche Stufe — Aras 987k). Die
    // Geräte-Liste fällt seit 3023 ab 12 ganz weg (Aras 3022 Q27: kein Hinweis
    // mehr über das, was das Kind tut — „zuletzt gesehen" war einer).
    const isSelfDetermined = isSelfDeterminedLevel(childFsk);
    // 1346: Die Stufe seines Kindes setzt nur ein BESTÄTIGTES Konto (FSK 18) —
    // der Server weist alles andere ab (`guardian_not_confirmed`). Dieselbe
    // Schwelle wie bei „Kind hinzufügen" (1057m) und derselbe Umgang: die Wahl
    // wird GAR NICHT gezeigt, statt grau dazustehen und beim Tippen eine
    // Alters-Begründung nachzuliefern (Katalog-Regel 1). Wer die Stufe nicht
    // setzen kann, kann sein Kind trotzdem enger stellen — die zehn übrigen
    // Vorgaben bleiben offen, und die Verknüpfung lösen kann er jederzeit.
    // 2943cx: the stricter of the stored level and the last server answer (D8).
    const mayVerwaltenFsk = loadFskLevel() >= 18;
    // 1979e: „Kein Gerät des Kindes hat einen Schlüssel" wird hier nicht mehr
    // ausgerechnet — die Frage hing an einem Kasten, den es nicht mehr gibt.
    // Aus Sicht des Verwalters ist das derselbe Zustand wie „noch nicht
    // quittiert": gehalten, geht von selbst raus (0.1.88 §4). Fail-closed
    // bleibt es, wo es hingehört — im Sende-Weg, der keinen Klartext schickt.
    // 1979e (0.1.88): Was der Verwalter setzt, ist eine SENDUNG MIT QUITTUNG —
    // sie wartet in seiner Outbox, bis das Kind-Gerät sie signiert annimmt. Ihr
    // Zustand steht an der ZEILE, an der er sie gemacht hat: eine gehaltene
    // Zustellung trägt einen Schlüssel je Sache, und die Zeile ist der Platz
    // genau dieser einen Sendung (Stufe 1 in 0.1.68).
    //
    // Der Warn-Kasten über den Reglern ist damit WEG, und mit ihm seine zwei
    // Sätze: „Dafür müssen dein Gerät und seins einmal gleichzeitig online
    // sein" war ein GRUND, und zwar einer, der in jedem gemessenen Lauf falsch
    // war (1979b, 1979n) — **P16** und **P18** sind ausdrücklich: der Absender
    // erfährt OB seine Sache ankam, nie warum nicht. „Konnte Einstellung nicht
    // sicher senden" war ein NEIN, das nicht stimmt: seit 1979c wird sie
    // gehalten und geht von selbst raus.
    //
    // Und KEINE ZAHL mehr: mehrere Kind-Geräte sind mehrere Empfänger EINER
    // Sendung (0.1.68). Damit fällt auch die falsche Zahl weg, die 1979b
    // gemessen hat — sie zählte das Gerät MIT Schlüssel, nicht das ohne.
    void deliveriesVersion;
    const kindGeraeteIds = groupDevices.map(d => d.child_id);
    const einstellungenUnterwegs = settingCategoriesWaiting(groupId, kindGeraeteIds);
    const wartetAufZustellung = (kategorie: string) => einstellungenUnterwegs.has(kategorie);
    const antwortenUnterwegs = waitingDeliveryKeys(kindGeraeteIds, '');
    const profilWartet = profileWaiting(groupId, kindGeraeteIds);
    // Eine Freigabe hängt an IHRER Zeile — `contact:<kontakt>`, eine je Zeile.
    const freigabeWartet = (contactId: string) => antwortenUnterwegs.has(contactDeliveryKey(contactId));
    // 3356b: what the child refused for good — 0.1.68's X at the same row,
    // with „Erneut senden" (0.1.88). Folded like the clock: any X → X.
    const abgelehnt = refusedDeliveryKeys(kindGeraeteIds, '');
    const zustellMarke = (key: string, wartet: boolean, className?: string) =>
      abgelehnt.has(key)
        ? <DeliveryMark state="refused" className={className} onResend={() => void resendRefusedGuardianDelivery(kindGeraeteIds, key)} />
        : wartet ? <DeliveryMark className={className} /> : null;
    // 4133: the profile is one sending per child device (`childprofile:<device>`);
    // refused on any of them → the X at the save button, and „Erneut senden"
    // seals it anew for every refused device.
    const profilAbgelehnt = kindGeraeteIds.map(childProfileDeliveryKey).filter((key) => abgelehnt.has(key));
    const einstellungsMarke = (kategorie: string, className?: string) =>
      zustellMarke(settingDeliveryKey(kategorie), wartetAufZustellung(kategorie), className);
    // 0.1.88: EINE Erklär-Zeile an der Karte, solange mindestens eine Zeile
    // unterwegs ist — der Zustand steht an jeder Zeile, die Erklärung einmal
    // (die Form von 0.1.65, wörtlich). Sie nennt keinen Grund, den sie nicht
    // kennt; auch nicht den einen, den **P14** erlauben würde (sein eigenes
    // Gerät offline) — den sagt die App app-weit (0.1.79), und eine Kopie hier
    // wäre die zweite Stelle (**A22**).
    // 1979ah (0.1.88 §5, 0.1.65): Die Erklär-Zeile gehört an DIE Karte, deren
    // Zeilen die Uhr tragen — „der Zustand an jeder Zeile, die Erklärung
    // einmal". Vorher stand sie einmal in „Verwalter-Einstellungen" und wurde
    // von JEDER wartenden Kategorie gespeist. Drei der markierten Zeilen liegen
    // aber in anderen Karten (`fsk` und `world` in der Stufen-Karte,
    // `visible_spaces` in der Kalender-Karte), und es ist immer nur EINE Karte
    // offen: gemessen (1979ah) zeigte die Kalender-Karte die Uhr ohne Erklärung
    // und „Verwalter-Einstellungen" die Erklärung ohne eine einzige markierte
    // Zeile. Jede Karte fragt jetzt nach dem, was sie selbst rendert.
    const wartenIn = (...kategorien: string[]) => kategorien.some(wartetAufZustellung);

    // Spitzname/Social/Kontaktdaten waren schon ab 16 schreibgeschützt; ab 12
    // kommt der Rest des Profils dazu. 2941g: Die 16 steckt in der 12 — ein
    // eigener `isFsk16Plus`-Zweig daneben war toter Code (samt vier Hinweisen,
    // die nie erscheinen konnten).
    const nickLocked = isSelfDetermined;
    const socialLocked = isSelfDetermined;
    const contactLocked = isSelfDetermined;

    // 941 (Schritt B): Steckbrief je Kind-Gerät — Name, Art, App-Version aus der
    // vom Kind geteilten Geräte-Liste, „zuletzt gesehen" aus dem eigenen
    // Merkbuch. `deviceCardTick` zieht das nach einem Umbenennen neu ein.
    void deviceCardTick;
    const childDeviceCards = new Map(
      buildDeviceCards(groupDevices.map(d => d.child_id)).map(c => [c.deviceId, c] as const),
    );

    // 941 (Schritt C): Der Verwalter vergibt den Namen lokal; das Ereignis stößt
    // den ohnehin vorhandenen Geräte-Listen-Versand an, der ihn beim nächsten
    // Verbinden zum Kind trägt (peerProfiles). Der Server erfährt ihn nicht.
    const commitChildDeviceRename = (deviceId: string) => {
      if (!setPeerDeviceName(deviceId, renameDeviceValue)) {
        setRenameDeviceError(t('settings.childDeviceRenameEmpty'));
        return;
      }
      setRenameDeviceError(null);
      setRenamingDeviceId(null);
      setDeviceCardTick(v => v + 1);
      try { window.dispatchEvent(new Event(ACCOUNT_DEVICES_UPDATED_EVENT)); } catch { /* egal */ }
    };

    // „Kontakte freigeben": Anzeige-Name eines eigenen Kontakts über dieselbe
    // robuste Auflösung wie Menschen-Liste und Chat-Kopf (Forgejo #59/#61) —
    // verknüpftes Kind (Verwalter-vergebener Name, childId===deviceId) › Kontakt-
    // Name › geteiltes Profil (Name, dann Spitzname) › AL-ID › „Unbekannt".
    // Der lokale displayName/alId-Fallback zeigte ein verknüpftes Kind und einen
    // namenlos-geteilten Kontakt pauschal als „Unbekannt", sodass der Verwalter
    // die Einträge nicht unterscheiden und nicht freigeben konnte.
    const contactName = (c: StoredContact): string => resolveSenderDisplayName(c.deviceId);
    // Schon beim Kind freigegebene Kontakte (loadCallGrants liegt nur auf dem
    // Verwalter-Gerät). grantsVersion erzwingt das Neu-Lesen nach einer Freigabe.
    void grantsVersion;
    // 1707: über ALLE Geräte des Kindes — die Freigabe eines anderen Verwalters
    // meldet jedes Kind-Gerät für sich zurück.
    const kindGeraete = new Set(groupDevices.map(d => d.child_id));
    const childGrants = loadCallGrants().filter(g => kindGeraete.has(g.childId));
    const releasedContactIds = new Set(childGrants.map(g => g.contactId));
    // 4616c (Aras 4690h): a revoke the child has not carried out yet stands
    // here — one row per contact (a child's devices answer each for itself;
    // one that failed wins), until the child reports it removed.
    const heldRevokes = [...loadHeldContactRevokes(kindGeraete).reduce((m, r) => {
      m.set(r.contactId, (m.get(r.contactId) ?? false) || r.failed === true);
      return m;
    }, new Map<string, boolean>())].map(([contactId, failed]) => ({ contactId, failed, name: resolveSenderDisplayName(contactId) }));
    // Eigene echte P2P-Kontakte (mit Schlüssel), die freigegeben werden können —
    // ausser das Kind selbst. 464: nur sinnvoll für gelockte Kinder (FSK < 12);
    // ab FSK 12 teilt der Verwalter normal und das Kind nimmt selbst an.
    const releasableContacts = loadContacts().filter(
      c => !!c.publicKeyJwk && c.deviceId !== activeChild.child_id,
    );
    // 1707: Eine Freigabe, die ein ANDERER Verwalter für einen Kontakt erteilt
    // hat, den dieses Konto gar nicht kennt, stand bis hierher nirgends — und
    // was nicht dasteht, lässt sich nicht zurücknehmen. Sie steht jetzt in
    // derselben Liste, als freigegeben, zum Zurücknehmen.
    const releaseRows: Array<{ deviceId: string; name: string; contact: StoredContact | null }> = [
      ...releasableContacts.map(c => ({ deviceId: c.deviceId, name: contactName(c), contact: c })),
      ...[...new Map(childGrants
        .filter(g => !releasableContacts.some(c => c.deviceId === g.contactId))
        .map(g => [g.contactId, g] as const)).values()]
        .map(g => ({
          deviceId: g.contactId,
          name: g.contactDisplayName?.trim() || resolveSenderDisplayName(g.contactId),
          contact: null,
        })),
    ];

    // 6660: released people first, on top those who refused or have not answered yet.
    const releaseRank = ({ deviceId }: { deviceId: string }): number => {
      if (!releasedContactIds.has(deviceId)) return 2;
      const answer = releaseAnswerOf(kindGeraete, deviceId);
      return abgelehnt.has(contactDeliveryKey(deviceId)) || (answer !== null && answer !== 'accepted') ? 0 : 1;
    };

    const clearReleaseError = (deviceId: string) => setReleaseErrors(({ [deviceId]: _gone, ...rest }) => rest);

    // 464: Einen eigenen Kontakt direkt beim Kind als freigegeben einsetzen —
    // derselbe signierte Verwalter-Pfad (approveContactForChild) wie „Beim Kind
    // einfügen" im Kontakt-Profil und wie das Annehmen einer Inbox-Anfrage. Das
    // Kind bekommt den Kontakt sofort (kein Annehmen) + einen Bescheid-Toast.
    // 6682: `again` = „Erneut senden" after a refusal: the child's device asks
    // the person anew; nothing was newly released, so nothing says so.
    const handleReleaseContact = async (c: Pick<StoredContact, 'deviceId' | 'publicKeyJwk'>, again?: { name: string }): Promise<'done' | 'braked' | 'failed'> => {
      // 7099: a retry after a partial release goes only to the devices still without it —
      // sent to all, the first slot the brake frees would go to the one that has it.
      const before = again ? releaseErrors[c.deviceId]?.took ?? [] : [];
      const took = groupDevices.map(d => d.child_id).filter(id => before.includes(id));
      const partial = took.length > 0;
      let minutes: number | null = null;
      let braked = false;
      const failed = () => setReleaseErrors(all => ({ ...all, [c.deviceId]: { took, total: groupDevices.length, minutes } }));
      if (!identity || !c.publicKeyJwk) { failed(); return 'failed'; }
      if (partial) setReleaseErrors(all => ({ ...all, [c.deviceId]: { took: before, total: groupDevices.length, minutes: null, retrying: true } }));
      else clearReleaseError(c.deviceId);
      setReleaseDone(null);
      setReleaseBusyId(c.deviceId);
      try {
        // 503d: Freigabe auf ALLE Geräte des Kindes (gleiche group_id) ausführen,
        // je Gerät mit dessen eigenem Schlüssel E2E verschlüsselt. Vorher erreichte
        // der Anruf-Erlaubnis-Schein nur das Hauptgerät; das zweite Gerät bekam
        // für einen frisch freigegebenen Kontakt keinen gültigen Schein.
        for (const d of groupDevices.filter(g => !before.includes(g.child_id))) {
          try {
            await approveContactForChild({
              signingKey: getSigningKey(identity),
              guardianId: identity.deviceId,
              childId: d.child_id,
              contactDeviceId: c.deviceId,
              // Reist verschlüsselt zum Kind: ohne meinen Spitznamen (0.1.60) —
              // `contactName` ist die Anzeige hier.
              contactDisplayName: resolveKnownShareableName(c.deviceId) ?? (again ? wireName(again.name) : NO_NAME),
              contactPublicKeyJwk: c.publicKeyJwk,
              childPublicKeyJwk: getChildPublicKey(d.child_id),
            });
            took.push(d.child_id);
          } catch (err) {
            // The brake counts per guardian: the child's next device would meet it too.
            if (err instanceof ApprovalRateLimited) { braked = true; minutes = err.minutes; break; }
          }
        }
        if (took.length > 0) setGrantsVersion(v => v + 1);
        // 2943 D14: some devices refused — say so instead of „released".
        if (took.length === 0 || took.length < groupDevices.length) { failed(); return braked ? 'braked' : 'failed'; }
        clearReleaseError(c.deviceId);
        if (!again || partial) setReleaseDone(contactName(c as StoredContact));
        return 'done';
      } catch {
        failed();
        return 'failed';
      } finally {
        setReleaseBusyId(null);
      }
    };

    // 6660: everybody of a list who is not released yet, one after the other. The
    // server's brake protects the child: it ends the run at the person who met it, the
    // rest stays unreleased. Any other failure stands in its row and the run goes on.
    // Leaving the child's page ends it after the person under way.
    const releaseAll = async (rows: typeof releaseRows) => {
      const run = ++releaseRun.current;
      setReleaseRunning(true);
      try {
        for (const { deviceId, contact } of rows) {
          // Released meanwhile, by another guardian of the child.
          if (!contact || loadCallGrants().some(g => kindGeraete.has(g.childId) && g.contactId === deviceId)) continue;
          if (await handleReleaseContact(contact) === 'braked' || releaseRun.current !== run) break;
        }
      } finally {
        if (releaseRun.current === run) setReleaseRunning(false);
      }
    };
    const releaseLocked = releaseBusyId !== null || releaseRunning || revokeReleaseBusy;

    // 478: Eine erteilte Freigabe zurückziehen — derselbe Pfad wie „Zurücknehmen"
    // im Kontakt-Profil (ContactDetailModal, 454i): removeCallGrant löscht die
    // Freigabe auf dem Verwalter-Gerät (Bookkeeping/UI-Status),
    // notifyContactRevoked stellt dem Kind den Widerruf zu (Hold-und-Pull, 454cx),
    // bis es ihn quittiert und den Kontakt lokal entfernt. Bestätigungs-Dialog
    // davor, damit nichts versehentlich gekappt wird.
    const handleRevokeRelease = async (deviceId: string) => {
      if (!identity) return;
      setRevokeReleaseBusy(true);
      setRevokeReleaseError(null);
      try {
        // 503d: Widerruf über ALLE Geräte des Kindes — sonst behält ein zweites
        // Gerät den Kontakt in seiner Liste und bleibt für ihn erreichbar.
        for (const d of groupDevices) removeCallGrant(d.child_id, deviceId);
        await notifyContactRevoked(groupDevices.map(d => ({ childId: d.child_id, contactId: deviceId })));
        setGrantsVersion(v => v + 1);
        setReleaseDone(null);
        clearReleaseError(deviceId);
        setRevokeReleaseTarget(null);
      } catch {
        setGrantsVersion(v => v + 1);
        setRevokeReleaseError(t('common.error'));
      } finally {
        setRevokeReleaseBusy(false);
      }
    };

    // Aufgabe 154f: `payload` kommt als Klartext rein und wird hier echt
    // Ende-zu-Ende für das Kind verschlüsselt (PWCv1 gegen seinen Identitäts-
    // Schlüssel über `getChildPublicKey`, Anker 283). Der Server sieht nur noch
    // den Ciphertext. Fehlt der Schlüssel des Kindes (nie gleichzeitig online),
    // wird NICHT im Klartext gesendet — der Versand bricht ab.
    // 876p: Der eigentliche Sende-Weg liegt jetzt in `lib/guardian-settings-send.ts`
    // (reine Extraktion, unverändertes Verhalten) — er wird auch vom Nachliefern
    // nach einem Geräte-Ersatz gebraucht, das außerhalb dieser Kind-Detailseite
    // läuft. Hier bleibt nur die Oberfläche: Speicher-Zustand + Fehler-Meldung.
    // 503d: Zustellung geht an ALLE Geräte des Kindes (gleiche group_id).
    const handleVerwalterSettingUpdate = async (kategorie: string, aktion: string, payload?: string, at?: string) => {
      if (!identity) return;
      setChildSettingSaving(true);
      const res = await sendGuardianSettingToChildDevices(
        identity, groupDevices.map(d => d.child_id), kategorie, aktion, payload, undefined, at,
      );
      // 1979e: NUR NOCH die Absage, die nicht heilen kann — „Du bist nicht als
      // Verwalter dieses Kindes hinterlegt.", „Dein Kind ist inzwischen
      // mindestens 12". Die hängen am Druck und stehen, wo 0.1.56 sie hinstellt
      // (0.1.88 „Eine Absage ist unberührt").
      //
      // Der fehlende Schlüssel steht hier NICHT mehr: er ist kein Ergebnis
      // dieses Drucks, sondern derselbe Zustand wie „noch nicht quittiert" —
      // gehalten und geht von selbst raus. Er trägt die Uhr an der Zeile.
      setSettingDeliveryError(res.refusalCode ? t(refusalText(res.refusalCode)) : null);
      setChildSettingSaving(false);
    };

    // Aufgabe 80: Wert wählen → ans Kind schicken (handleVerwalterSettingUpdate),
    // parent-seitig merken (Anzeige + Vorauswahl) und Bestätigung zeigen.
    const pushGuardianSetting = (
      kategorie: 'language' | 'start_screen' | 'notifications' | 'quiet_hours' | 'room_likes' | 'call_votes' | 'world' | 'allow_links' | 'space_search' | 'strangers' | 'rewards',
      payload: string,
      patch: ChildGuardianSettings,
      confirmMsg: string,
    ) => {
      // 1979e: HIER STAND EIN `return` OHNE KIND-SCHLÜSSEL — und das war die
      // Bedingung, unter der „kein Schlüssel" und „noch nicht quittiert" zwei
      // verschiedene Zustände blieben. Ohne Schlüssel wurde weder gespiegelt
      // noch vorgemerkt: der Tipp tat gar nichts, und daneben stand ein Nein.
      //
      // Der Riegel ist nicht gefallen, er ist gewandert — und zwar dorthin, wo
      // er sowieso schon steht: `sendGuardianSettingToChildDevices` verschickt
      // nach wie vor keinen Klartext (fail-closed, 154f/374/503d) und merkt
      // seit 1979c jedes Gerät ohne Schlüssel selbst zum Nachliefern vor. Der
      // Wert wird gespiegelt, damit das Nachliefern ihn später findet, und die
      // Zeile trägt die Uhr — aus Sicht des Verwalters EIN Zustand (0.1.88 §4).
      const next = { ...childGuardianSettings, ...patch };
      setChildGuardianSettings(next);
      // 1707: gestempelt und an die eigenen Geräte verteilt — mit dem Zeitpunkt,
      // den auch das Kind unterschrieben bekommt. Schlägt das Ablegen fehl,
      // läuft der Versand trotzdem.
      const at = new Date().toISOString();
      writeGuardianSettingsMirror(activeChild.child_id, patch, at);
      void handleVerwalterSettingUpdate(kategorie, 'update', payload, at);
      // Kein Erfolgs-Toast: die Zeile zeigt den neuen Wert, der Schalter steht um.
      void confirmMsg;
    };

    // 2990 (Aras, 06.10.2026): Der Verwalter setzt nur 0 oder 6
    // ({@link GUARDIAN_FSK_LEVELS}); 12 und darüber schaltet das Kind selbst frei.
    //
    // Aufgabe 369: Verwalter setzt die Stufe fürs Kind — OHNE EUDI. Die Stufe
    // läuft Ende-zu-Ende verschlüsselt ans Kind (lokale Übernahme via
    // applyGuardianSetting 'fsk' → applyGuardianFsk) UND als Klartext-Feld
    // `fsk_level` an den Server, der damit Verzeichnis-Band + Inbox-Routing
    // aktualisiert. 12/16/18 bleiben EUDI-pflichtig (Kind selbst).
    const pushFskLevel = async (level: GuardianFskLevel) => {
      if (!identity || childSettingSaving) return;
      setFskError(null);
      // FSK ist kontoweit; childFsk ist die höchste Stufe über alle Geräte.
      if (childFsk === level) return;
      setChildSettingSaving(true);
      // 694: Der FSK-Auftrag trägt seinen Setz-Zeitstempel im E2E-Payload mit
      // (JSON {level, ts}), damit das Kind einen veralteten, nie quittierten
      // Auftrag erkennt und einen neueren/EUDI-verbürgten Zustand nicht mehr
      // herunterstufen lässt (isStaleGuardianFsk). Server-`fsk_level` bleibt die
      // blanke Stufe.
      const ts = new Date().toISOString();
      // 1601: Die Stufe wird verwalter-seitig GEHALTEN, bevor sie rausgeht — wie
      // jede andere Vorgabe. Erst dadurch kann das Nachliefern sie überhaupt
      // finden (`child-settings-resend.ts`); vorher lag sie nirgends, und ein
      // Gerät ohne bekannten Schlüssel bekam sie nie mehr.
      const naechste: ChildGuardianSettings = { ...childGuardianSettings, fsk: { level, ts } };
      setChildGuardianSettings(naechste);
      writeGuardianSettingsMirror(activeChild.child_id, { fsk: { level, ts } }, ts);
      try {
        // 503d: FSK an ALLE Geräte des Kindes (gleiche group_id). FSK ist
        // serverseitig kontoweit, muss aber je Geräte-Zeile als Klartext-Feld
        // `fsk_level` gesetzt UND der E2E-Payload je Gerät mit dessen eigenem
        // Schlüssel verschlüsselt werden.
        // 1601: … und zwar über DENSELBEN Weg wie jede andere Kategorie. Der
        // eigene Nachbau hier hatte drei Löcher, die der gemeinsame Weg nicht
        // hat: ein Gerät ohne Schlüssel fiel still heraus (`continue`), ein
        // einziges gelungenes Gerät galt als Erfolg (`anyOk`), und dem Kind
        // fehlten Unterschrift und Zeitpunkt in der Zustellung — also gab es
        // für die Altersfreigabe nie einen Verlaufs-Eintrag (1375h).
        const zielIds = groupDevices.map(d => d.child_id);
        const res = await sendGuardianSettingToChildDevices(
          identity, zielIds, 'fsk', 'update', JSON.stringify({ level, ts }), { fsk_level: level }, ts,
        );
        // Geräte ohne bekannten Schlüssel warten jetzt, statt verloren zu gehen:
        // der Sende-Weg merkt sie selbst vor (1979c), sie bekommen die Stufe,
        // sobald ihr Schlüssel da ist (Backoff-Treiber in App.tsx).
        if (res.delivered > 0) {
          // 1979e: Der Teil-Erfolgs-Satz mit seiner Zahl ist weg — mehrere
          // Kind-Geräte sind mehrere Empfänger EINER Sendung (0.1.68), und was
          // noch unterwegs ist, steht als Uhr unter dieser Auswahl.
          setFskError(null);
          setLinkedChildren(prev => prev.map(c =>
            (c.group_id ?? c.child_id) === groupId ? { ...c, fsk_stufe: level } : c
          ));
        } else if (res.missingKey) {
          // Kein einziger Schlüssel: gehalten, geht von selbst raus — derselbe
          // Zustand wie „noch nicht quittiert" (0.1.88 §4), also dieselbe Uhr
          // und kein eigener Satz. Die AUSWAHL bleibt aber stehen, wo sie
          // stand: die Stufe gilt noch nirgends, weder beim Kind noch am
          // server-autoritativen Anker. Sie umspringen zu lassen wäre ein Ja,
          // das nicht stimmt (**P16**) — die Uhr darunter sagt, dass sie kommt.
          setFskError(null);
        } else if (res.refusalCode) {
          // 1979an (Zeiger des Designers, hier nachgemessen): NUR eine
          // endgültige Absage ist eine Absage — „Du bist nicht als Verwalter
          // dieses Kindes hinterlegt.", „Dein Kind ist inzwischen mindestens
          // 12". Die hängt am Druck und nennt ihren Grund, wo er entstand
          // (0.1.56, **P14**).
          setFskError(t(refusalText(res.refusalCode)));
        } else {
          // 1979an: Hier stand `settings.childFskSetFailed` für ALLES, was nicht
          // ankam — und traf damit auch den Fall, in dem der Versand bloß
          // fehlschlug. Der ist seit 1979c GEHALTEN (`undeliveredDevices` sind
          // vorgemerkt) und geht von selbst raus, „konnte nicht gesetzt werden"
          // ist dafür ein Nein, das nicht stimmt (**P16**) — dieselbe Sorte
          // Satz, die 0.1.88 §4 gestrichen hat. Also kein Satz, sondern die
          // Uhr an der Auswahl, wie überall sonst.
          setFskError(null);
        }
      } catch (err) {
        console.error('child-settings/update FSK Netzwerkfehler:', err);
        setFskError(t('settings.childFskSetNetworkError'));
      }
      setChildSettingSaving(false);
    };

    // 1764: A value missing from the mirror is UNKNOWN on this device — nobody
    // set it, or another guardian did and it has not arrived. The two cannot be
    // told apart, so a row never shows the built-in default as if it were known
    // (`0 App Module.md` 0.1.65). The default only remains where something has to
    // be sent whole (notifications, quiet hours): the dialog says so.
    const notifKnown = !!childGuardianSettings.notifications;
    const quietHoursKnown = !!childGuardianSettings.quiet_hours;
    const knownFlag = (v: unknown): boolean | null => (typeof v === 'boolean' ? v : null);
    const currentNotif: ChildNotifSettings = childGuardianSettings.notifications ?? defaultChildNotif();
    const toggleChildNotif = (key: keyof ChildNotifSettings) => {
      const next: ChildNotifSettings = { ...currentNotif, [key]: !currentNotif[key] };
      pushGuardianSetting('notifications', JSON.stringify(next), { notifications: next }, t('settings.childNotifApplied'));
    };
    // 446f: Verwalter setzt Ruhezeiten fürs Kind (Schule, Schlaf). Das Kind sieht
    // sie, kann sie aber nicht abschalten — sie kommen E2E über den Verwalter-Kanal.
    const currentQuietHours: QuietHoursSettings = childGuardianSettings.quiet_hours ?? QUIET_HOURS_DEFAULTS;
    const setChildQuietHours = (next: QuietHoursSettings) => {
      pushGuardianSetting('quiet_hours', JSON.stringify(next), { quiet_hours: next }, t('settings.childQuietHoursApplied'));
    };
    // 552h: Verwalter schaltet die Haus-„Gefällt-mir"/Upvote-Zähler fürs Kind frei.
    // Default aus (EU-Leitlinie 6.3.1.9) — der Schalter setzt 'room_likes' E2E ans Kind.
    const childRoomLikes = knownFlag(childGuardianSettings.room_likes);
    const setChildRoomLikes = (next: boolean) => {
      if (next === childRoomLikes) return;
      pushGuardianSetting('room_likes', next ? 'true' : 'false', { room_likes: next }, t(next ? 'settings.childRoomLikesOn' : 'settings.childRoomLikesOff'));
    };
    // 556: may the child upvote other people's questions in a house call and see
    // the counts? Asking is always allowed. Default ON on the child; unknown here
    // stays unknown (1764), like every other row.
    const childCallVotes = knownFlag(childGuardianSettings.call_votes);
    const setChildCallVotes = (next: boolean) => {
      if (next === childCallVotes) return;
      pushGuardianSetting('call_votes', next ? 'true' : 'false', { call_votes: next }, t(next ? 'settings.childCallVotesOn' : 'settings.childCallVotesOff'));
    };
    // 838: Verwalter erlaubt/sperrt das Öffnen von Links fürs FSK-0/6-Kind. Default
    // aus — bis der Verwalter freigibt, sieht das Kind Links als reinen Text. Wirkt
    // nur bei gelockten Kindern (FSK 0/6); ab FSK 12 steuert das Kind es selbst, der
    // Schalter wird darum nur für FSK < 12 gezeigt.
    const childAllowLinks = knownFlag(childGuardianSettings.allow_links);
    const setChildAllowLinks = (next: boolean) => {
      if (next === childAllowLinks) return;
      pushGuardianSetting('allow_links', next ? 'true' : 'false', { allow_links: next }, t(next ? 'settings.childAllowLinksOn' : 'settings.childAllowLinksOff'));
    };
    // 1129b (Aras): „Für Verwalter das erlauben es zu finden oder nicht, also
    // Schalter für sein Kind, aber Inhalt bleibt wie überall gleich." Der
    // Verwalter schaltet die Haus-SUCHE an oder aus — mehr nicht. WAS das Kind
    // findet, entscheidet allein der Stufenfilter am Server; es gibt keine
    // kuratierte Kinder-Auswahl. Default AN (anders als Links/Gefällt-mir):
    // die Stufe filtert bereits, und beitreten kann das Kind ohnehin nicht
    // allein (1129a). Reine Anzeige, kein Schutzversprechen (S7).
    const childSpaceSearch = knownFlag(childGuardianSettings.space_search);
    const setChildSpaceSearch = (next: boolean) => {
      if (next === childSpaceSearch) return;
      pushGuardianSetting('space_search', next ? 'true' : 'false', { space_search: next }, t(next ? 'settings.childSpaceSearchOn' : 'settings.childSpaceSearchOff'));
    };
    // 3404i (Aras 3404f/3404r): „Nachrichten von Unbekannten" — AN (Default):
    // ein Fremder kommt zuerst hierher, der Verwalter entscheidet. AUS: auf dem
    // Kind-Gerät quittiert und sofort verworfen, hier kommt nichts an. Nur unter
    // 12; ab 12 ist die ganze Karte weg und das Kind entscheidet selbst (4.12).
    const childStrangers = knownFlag(childGuardianSettings.strangers);
    const setChildStrangers = (next: boolean) => {
      if (next === childStrangers) return;
      pushGuardianSetting('strangers', next ? 'true' : 'false', { strangers: next }, t('settings.childStrangersRowTitle'));
    };
    // Aras 2944q: die Wochen-Belohnung des Kindes stellt nur der Verwalter ein
    // — auch ab FSK 12 (2944z, die eine Ausnahme von 987). Gesendet wird immer
    // der ganze Wert `{enabled, preset, scheme}`; die festgeschriebenen Wochen
    // bleiben beim Kind. Unbekannt (1764) = kein lesbarer Spiegel-Wert: dann
    // steht nur die An/Aus-Wahl, das Beispiel erscheint, sobald ein Wert steht.
    const childRewards: GuardianRewardSetting | null = childGuardianSettings.rewards !== undefined
      ? parseGuardianRewardSetting(childGuardianSettings.rewards) : null;
    const pushChildRewards = (next: GuardianRewardSetting) => {
      pushGuardianSetting('rewards', guardianRewardPayload(next), { rewards: next }, t('settings.childAuditKindRewards'));
    };
    const setChildRewardsEnabled = (on: boolean) => {
      if (childRewards?.enabled === on) return;
      pushChildRewards({
        enabled: on,
        preset: childRewards?.preset ?? 'gentle',
        scheme: childRewards ? { ...childRewards.scheme } : { ...REWARD_PRESETS.gentle },
      });
    };
    const setChildRewardsPreset = (preset: RewardPreset) => {
      if (!childRewards || childRewards.preset === preset) return;
      // Wie in Einstellungen → Alltag: „Eigene" nimmt einen sinnvollen Bonus mit.
      const scheme = preset === 'custom'
        ? { weeklyBonus: childRewards.scheme.weeklyBonus > 0 ? childRewards.scheme.weeklyBonus : 10, weeklyGoalDays: childRewards.scheme.weeklyGoalDays }
        : { ...REWARD_PRESETS[preset] };
      pushChildRewards({ enabled: childRewards.enabled, preset, scheme });
    };
    const setChildRewardsCustom = (patch: Partial<GuardianRewardSetting['scheme']>) => {
      if (!childRewards) return;
      pushChildRewards({ enabled: childRewards.enabled, preset: 'custom', scheme: { ...childRewards.scheme, ...patch } });
    };
    // Wie in Einstellungen → Alltag: ein Wert außerhalb des Standard-Satzes bleibt sichtbar.
    const rewardPill = (base: number[], current: number, label: (n: number) => string) =>
      (base.includes(current) ? base : [...base, current].sort((a, b) => a - b))
        .map((n) => ({ value: String(n), label: label(n) }));
    // 694 (Aras-Grundsatz): Verwalter-Welt-Hebel — nur bei FSK-0/6-Kindern. Der
    // Verwalter darf die Welt (öffentlicher Feed) zusätzlich begrenzen ("limited",
    // nur FSK-0-Inhalte) oder ganz abschalten ("off"). Ab FSK 12 verschwindet der
    // Hebel — das echte Alter bestimmt, kein Verwalter-Eingriff mehr.
    const childWorldMode: 'on' | 'limited' | 'off' | null = childGuardianSettings.world ?? null;
    const WORLD_MODE_LABEL_KEYS: Record<'on' | 'limited' | 'off', string> = {
      on: 'settings.childWorldModeOn',
      limited: 'settings.childWorldModeLimited',
      off: 'settings.childWorldModeOff',
    };
    const setChildWorldMode = (mode: 'on' | 'limited' | 'off') => {
      if (mode === childWorldMode) return;
      pushGuardianSetting('world', mode, { world: mode }, t('settings.childWorldApplied', { mode: t(WORLD_MODE_LABEL_KEYS[mode]) }));
    };
    // 569a: Diagnose-Schalter fürs Kind entfernt — das Kind schaltet die Diagnose
    // auf seinem eigenen Gerät selbst (sie enthält keine Info über das Kind).

    // 1764: Does any row of the „Verwalter-Einstellungen" card lack a value on
    // this device? Then the card explains once why (0.1.65).
    const settingsAnyUnknown = !notifKnown || !quietHoursKnown
      || !childGuardianSettings.language || !childGuardianSettings.start_screen
      || childRoomLikes === null || childCallVotes === null
      || childAllowLinks === null || childSpaceSearch === null || childStrangers === null;
    // 1764: One on/off setting as a choice (ChoicePills, 0.1.15). The state
    // sentence under the row says what holds — or that this device does not know.
    const renderOnOffChoice = (row: {
      title: string;
      desc: string;
      value: boolean | null;
      stateOn: string;
      stateOff: string;
      kategorie: string;
      onChange: (next: boolean) => void;
    }) => (
      <div>
        <p className="text-sm text-fg mb-0.5">{row.title}</p>
        <p className="text-xs text-fg-muted mb-2">{row.desc}</p>
        <ChoicePills<'on' | 'off'>
          ariaLabel={row.title}
          value={row.value === null ? null : row.value ? 'on' : 'off'}
          onChange={(v) => row.onChange(v === 'on')}
          disabled={childSettingSaving}
          options={[
            { value: 'on', label: t('settings.childChoiceOn') },
            { value: 'off', label: t('settings.childChoiceOff') },
          ]}
        />
        {/* 0.1.88: Der Wert weicht der Marke NIE — die feste Zustands-Zeile aus
            0.1.65 bleibt, die Uhr kommt darunter. Zwei Zeilen: eine über den
            Wert, eine über die Sendung. */}
        <p className="text-xs text-fg-muted mt-2">
          {row.value === null ? t('settings.childValueUnknown') : row.value ? row.stateOn : row.stateOff}
        </p>
        {einstellungsMarke(row.kategorie, 'mt-1')}
      </div>
    );

    // 1375i: `loadAuditLog` ist ERSATZLOS weg. Der Verlauf kommt nicht mehr vom
    // Server (`GET /child-settings/audit/:child_id`), sondern aus dem eigenen
    // Topf — er ist ohne Netz und ohne Warten da, und der Server hält keine
    // Liste mehr (Aras 1375g). Gefiltert wird auf die Geräte dieses Kindes.
    // 7099: the store appends (and a sister device's entries arrive late) — newest first for display.
    const childAuditEntries = guardianAuditLog.filter((e) =>
      groupDevices.some((d) => d.child_id === e.childId),
    ).reverse().sort((a, b) => Date.parse(b.zeitstempel) - Date.parse(a.zeitstempel));

    const handleSaveChildProfile = () => {
      if (!identity) return;
      setChildNameSaving(true);
      // 1707: EIN Setz-Zeitpunkt für den eigenen Speicher und für das Kind. Er
      // reist im Profil mit, das Kind hält ihn fest und meldet ihn jedem
      // Verwalter zurück — geändert haben zwei Verwalter kurz nacheinander,
      // gewinnt daran das spätere Profil ganz, nicht die Hälfte von jedem.
      const updatedAt = new Date().toISOString();
      const profile = {
        firstName: childFirstName.trim(),
        lastName: childLastName.trim(),
        nickname: childNickname.trim(),
        status: childStatus.trim(),
        addresses: childAddresses,
        socialLinks: childSocialLinks.filter(l => l.username.trim()),
        contactEntries: childContactEntries.filter(c => c.value.trim()),
        avatarBase64: childAvatarBase64,
      };
      // 368i: lokal speichern, linked-children-Cache anreichern und an die eigenen
      // Geräte des Verwalters per Device-Sync verteilen (dauerhafte Namensquelle).
      persistChildProfile(activeChild.child_id, { ...profile, updatedAt });
      // 368h: Das Kind-Profil läuft Ende-zu-Ende (PWCv1) — der Server sieht
      // keinen Klartext-Namen mehr. Verschlüsselt wird je Gerät des Kindes.
      // Ohne Empfänger-Schlüssel wird nichts gesendet — kein Klartext-Fallback.
      //
      // 1707: Hier stand zusätzlich eine Schleife über die Kontakte mit der
      // Kategorie „Familie", die das Profil für den zweiten Verwalter
      // verschlüsseln sollte. Sie traf nie: die Kategorie hatte seit dem
      // 12.07.2026 keinen Schreiber mehr, und der zweite Verwalter ist gar kein
      // Kontakt — die Liste, aus der sein Schlüssel kommen sollte, ist für
      // Verwalter leer (gemessen, 1707c). Den zweiten Verwalter erreicht das
      // Profil jetzt über das Kind (`child-guardian-state.ts`).
      void (async () => {
        const profileJson = JSON.stringify({ ...profile, updatedAt });
        const encrypted: Record<string, string> = {};
        // 1347a: an ALLE Geräte des Kindes, nicht nur an den Vertreter der Gruppe.
        // Der Vertreter ist das ÄLTESTE Gerät des Kind-Kontos — bei Aras war das
        // ein längst totes (zuletzt gesehen einen Monat davor). Das Profil wurde
        // gegen dessen Schlüssel verschlüsselt und an dessen Kennung zugestellt;
        // bei den lebenden Geräten des Kindes kam nie etwas an. Genau das ist sein
        // „Ich kann jetzt meinem Kind nichts einfügen" (1336c). Dieselbe Fächerung
        // über die Geräte-Gruppe nutzt die Einstellungs-Nachstellung längst
        // (`child-settings-resend.ts`). Geräte ohne bekannten Schlüssel fallen
        // still heraus — es gibt keinen Klartext-Rückfall (368h).
        const kindZiele = groupDevices.map((d) => d.child_id).filter(Boolean);
        for (const zielId of kindZiele) {
          if (encrypted[zielId]) continue;
          const childKey = getChildPublicKey(zielId);
          if (!childKey) continue;
          try {
            encrypted[zielId] = await encryptGuardianSettingPayload(zielId, childKey, profileJson);
          } catch { /* Schlüssel dieses Geräts unbrauchbar — Empfänger fällt weg */ }
        }
        // 1601: Kein einziger Empfänger-Schlüssel — bisher endete das Speichern
        // hier mit einem nackten `return`: nichts ging raus, nichts wurde
        // gehalten, und der Verwalter sah trotzdem den neuen Namen in seiner
        // Liste. Genau Aras' „Namen geändert, kam nicht an" (Support #126).
        // Jetzt: die Geräte warten vorgemerkt, und es steht am Knopf (**P16**).
        // 1979e: Der eigene Satz dafür ist weg — die Marke unter dem Knopf liest
        // diesen Zustand jetzt selbst aus der Vormerkung (`profileWaiting`), und
        // sie trägt keine Zahl (0.1.68: mehrere Geräte, EINE Sendung). Was hier
        // bleibt, ist das Vormerken.
        const keineZiele = kindZiele.filter((id) => !encrypted[id]);
        for (const offen of keineZiele) markChildDeviceForResend(offen);
        if (Object.keys(encrypted).length === 0) return;
        const sendSync = (syncMsg: string, attempt: number) => {
          const wsRaw = (window as any).__aregolandWs;
          if (wsRaw && wsRaw.readyState === 1) {
            wsRaw.send(syncMsg);
          } else if (attempt < 3) {
            setTimeout(() => sendSync(syncMsg, attempt + 1), 1000 * Math.pow(2, attempt));
          }
        };
        // Der Server leitet je Auftrag NUR an die ID weiter, die in `child_id`
        // steht — also ein Auftrag je erreichbarem Kind-Gerät.
        const relayZiele = kindZiele.filter((id) => encrypted[id]);
        for (const zielId of relayZiele) {
          sendSync(JSON.stringify({
            type: 'child_profile_sync',
            child_id: zielId,
            encrypted_profiles: { [zielId]: encrypted[zielId] },
          }), 0);
        }
        // 483l: Der frühere Server-Offline-Puffer (pending_child_sync, 48h) ist WEG.
        // Damit das Kind-Profil das Kind auch dann erreicht, wenn es beim Speichern
        // offline ist, wird es zusätzlich lokal gehalten und per Hold-und-Pull
        // (Inbox-Relay, Weck-Ruf + Backoff, App.tsx) ans Kind nachgestellt, bis es
        // signiert quittiert. `child_profile_sync` (oben) bleibt der validierte
        // Live-Weg ans Kind; die Outbox sichert das Kind
        // über lange Offline-Zeiten. Voraussetzung: ein für das Kind verschlüsselter
        // Ciphertext liegt vor (sonst kann das Kind nichts entschlüsseln).
        for (const zielId of relayZiele) {
          sendChildProfileDelivery({
            childId: zielId,
            from: identity.deviceId,
            encryptedProfile: encrypted[zielId],
            updatedAt,
          });
        }
      })();
      // 368j (A3): KEIN Klartext-POST an /child-profile mehr — der Server hält
      // den Kind-Namen nicht länger im Klartext. Zustellung läuft komplett Ende-
      // zu-Ende: an die eigenen Verwalter-Geräte via persistChildProfile/Device-
      // Sync (oben), ans Kind via child_profile_sync (PWCv1, oben) und von dort
      // an jeden Verwalter (1707). Die lokale Liste aktualisieren wir direkt.
      setLinkedChildren(prev => prev.map(c =>
        c.child_id === activeChild.child_id
          ? { ...c, firstName: profile.firstName, lastName: profile.lastName, nickname: profile.nickname, displayName: [profile.firstName, profile.lastName].filter(Boolean).join(' ') }
          : c
      ));
      // 448ay: Das Kind steht auch als normaler Kontakt in der Menschen-Liste.
      // Bisher aktualisierte das Profil-Speichern nur die Familien-Anzeige
      // (linkedChildren), nicht den Kontakt-Eintrag — dort blieb die AL-ID/
      // Geräte-ID als Name stehen. Den Anzeigenamen des Kontakts mitziehen, damit
      // der eingetippte Name auch unter Menschen erscheint.
      const childContactName = [profile.firstName, profile.lastName].filter(Boolean).join(' ').trim() || profile.nickname.trim();
      if (childContactName) updateContactDisplayName(activeChild.child_id, childContactName);
      // Kein Erfolgs-Toast: der neue Name steht ab jetzt oben am Kind und in
      // der Kinder-Liste.
      setChildNameSaving(false);
    };

    const handleToggleNickSelfEdit = async () => {
      if (!identity || isSelfDetermined) return;
      const newVal = !childNickSelfEdit;
      try {
        // 986: signiert — der Server nimmt den Schalter ohne Verwalter-Signatur
        // nicht mehr an (der nackte ID-Vergleich war kein Nachweis).
        const resp = await postChildSwitches(identity, activeChild.child_id, { nickname_self_edit: newVal });
        if (resp.ok) {
          setChildNickSelfEdit(newVal);
          setLinkedChildren(prev => prev.map(c =>
            c.child_id === activeChild.child_id ? { ...c, nickname_self_edit: newVal } : c
          ));
          setNickSwitchError(null);
        } else {
          setNickSwitchError(await switchRefusalText(t, resp)); // 2943 D14
        }
      } catch (err) {
        console.error('child-settings Fehler:', err);
        setNickSwitchError(t('settings.childSwitchNetworkError'));
      }
    };

    const handleSetVisibleSpaces = async (next: string[]) => {
      // Aufgabe 1083: Eltern-Whitelist welche Raum-Layer das Kind im Kalender sieht.
      // Die Auswahl aktualisiert die parent-seitige Map und schickt sie via /child-settings/update an das Kind.
      // Was daraus wird — Liste oder „keine Auswahl" —, steht in `mergeVisibleSpacesSelection`.
      const gesamt = mergeVisibleSpacesSelection(parentSpaces.map(sp => sp.id), sharedSpaceIds, childVisibleSpaceIds, next);
      setChildVisibleSpaceIds(gesamt);
      const at = new Date().toISOString();
      writeVisibleSpacesMirror(activeChild.child_id, gesamt, at);
      void handleVerwalterSettingUpdate('visible_spaces', 'update', JSON.stringify(gesamt), at);
    };

    // ── 1586: Den PLATZ DES ANDEREN räumen ─────────────────────────────────
    //
    // Bis 1586 gab es diesen Griff nicht, und das war die Hälfte des gemessenen
    // Risses (1586c): `/child-unlink` löst nur MICH — der Fremde rückte danach auf
    // Platz 1 nach und das Kind blieb allein bei ihm zurück. Unter Altersfreigabe
    // 12 gab es überhaupt keinen Weg.
    //
    // Der Riegel liegt am Server (nur ein bestätigtes Konto räumt einen fremden
    // Platz, **S17**); hier steht der Weg dorthin und, wenn es nicht geht, der
    // Grund samt dem, wer ihn auflösen kann (**P14**).
    const coGuardians = activeChild.co_guardians;
    // 1586t: Wer länger da ist als ich, geht nur selbst (Aras 1586s). Der
    // Server entscheidet (`target_linked_earlier`); hier fehlt der Knopf dort nur,
    // statt einen Weg anzubieten, der sicher abprallt — und der Grund steht da.
    const coGuardiansSenior = activeChild.co_guardians_senior ?? [];
    const handleRemoveCoGuardian = async (targetId: string) => {
      if (!identity) return;
      setCoGuardianBusy(true);
      setCoGuardianError(null);
      try {
        const ts = new Date().toISOString();
        const sig = await signData(
          getSigningKey(identity),
          childRemoveCoGuardianSignedData(activeChild.child_id, targetId, ts),
        );
        const resp = await fetch('/child-remove-co-guardian', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            child_id: activeChild.child_id,
            guardian_id: identity.deviceId,
            target_guardian_id: targetId,
            signature: sig,
            timestamp: ts,
            guardian_public_key_jwk: identity.publicKeyJwk,
          }),
        });
        if (!resp.ok) {
          const code = (await resp.json().catch(() => ({})))?.error ?? '';
          setCoGuardianError(
            code === 'guardian_not_confirmed' ? t('settings.coGuardianRemoveErrorNotConfirmed')
            : code === 'child_self_verified' ? t('settings.coGuardianRemoveErrorSelfVerified', { name: childDisplayName })
            : code === 'target_not_guardian' ? t('settings.coGuardianRemoveErrorNotGuardian')
            : code === 'target_is_self' ? t('settings.coGuardianRemoveErrorSelf')
            : code === 'target_linked_earlier' ? t('settings.coGuardianRemoveErrorLinkedEarlier')
            : t('settings.coGuardianRemoveError'),
          );
          return;
        }
        setCoGuardianTarget(null);
        // Der Stand kommt vom Server, nicht aus einer Bildschirm-Variablen:
        // sonst behauptete die Liste „Platz frei", während er vielleicht steht.
        setFamilyRefreshBump(v => v + 1);
      } catch {
        setCoGuardianError(t('settings.coGuardianRemoveNetworkError'));
      } finally {
        setCoGuardianBusy(false);
      }
    };

    // 417k/503c: Verwalter-Slot EINES Kind-Geräts lösen (signiert, /child-unlink).
    // Das Kinderkonto/Gerät selbst bleibt bestehen — es ist danach nur nicht mehr
    // mit diesem Verwalter verknüpft. Rückgabe { ok, code? } für den Aufrufer.
    const unlinkOneDevice = async (childId: string): Promise<{ ok: boolean; code?: string }> => {
      if (!identity) return { ok: false, code: 'no_identity' };
      const ts = new Date().toISOString();
      const sig = await signData(getSigningKey(identity), childUnlinkSignedData(childId, ts));
      const resp = await fetch('/child-unlink', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          child_id: childId,
          guardian_id: identity.deviceId,
          signature: sig,
          timestamp: ts,
          // 417r: selbst-zertifizierenden Public-Key mitschicken, damit der Server
          // den Eigentümer auch ohne live im WS bewiesenen Schlüssel bestätigt
          // (verifyIdentityOwnership) — analog zu child_public_key_jwk bei /child-link.
          guardian_public_key_jwk: identity.publicKeyJwk,
        }),
      });
      if (resp.ok) {
        // 483h + 1375af: ganze gehaltene Verwalter→Kind-Outbox für dieses Gerät
        // löschen — aber die noch nicht zugestellten VERLAUFS-Notizen vorher
        // einsammeln und danach zustellen. Nach dem Lösen erreicht sie sonst
        // niemand mehr (der Weg zum Umhängen geht allein über die Kind-Liste),
        // und der Augenblick des Lösens ist genau der, in dem die letzten
        // Handlungen zählen. Reihenfolge steckt in der Funktion.
        await farewellAuditAndClear(identity, getSigningKey(identity), childId);
        // 1375h: DANACH die Verlaufs-Notiz einreihen — die Reihenfolge ist der
        // ganze Punkt. `clearGuardianDeliveriesForChild` wirft ALLES für dieses
        // Kind weg; vorher eingereiht wäre die Notiz im selben Atemzug wieder
        // draußen, und beim offline-Kind bliebe nur der eine Sofort-Versuch aus
        // `sendGuardianDelivery` — also meistens nichts. Genau die Nachricht, die
        // ein Kind am wenigsten verpassen darf, wäre die unzuverlässigste.
        //
        // Bis dahin erfuhr es vom Lösen nur über den `child_unlinked`-Push, und
        // der ist unauthentifiziert (siehe [[2.5.3a]]) — jetzt steht es
        // unterschrieben in seinem Verlauf.
        noteGuardianAction(identity, childId, 'guardian_link', 'removed_by_guardian', {
          signature: sig,
          signedTimestamp: ts,
        });
        return { ok: true };
      }
      const err = await resp.json().catch(() => ({}));
      const code = (err && typeof err === 'object' ? (err as { error?: string }).error : '') || '';
      console.error('child-unlink Fehler:', resp.status, code);
      return { ok: false, code };
    };

    // 417k/503c: Die ganze Verknüpfung lösen — ALLE Geräte dieses Kindes (alle
    // Einträge derselben group_id), nicht nur das gerade gewählte. Sonst bliebe
    // ein zweites Gerät als verwaister Kind-Eintrag zurück.
    const handleUnlinkChild = async () => {
      if (!identity || unlinking) return;
      setUnlinkError(null);
      setUnlinking(true);
      try {
        let anyOk = false;
        let lastErr = '';
        for (const d of groupDevices) {
          const r = await unlinkOneDevice(d.child_id);
          if (r.ok) anyOk = true; else lastErr = r.code ?? '';
        }
        if (anyOk) {
          // 1589 (Support #122 / 1596): Hier stand NUR React-State — der lokale
          // Bestand blieb liegen. Der Server-Push `child_unlinked` raeumt zwar
          // auf und erreicht auch dieses Geraet, aber nur mit offener
          // Verbindung; im Zweifel gilt der sichere Zustand (**P16**), also
          // raeumt der Knopf selbst. Beide Wege rufen dieselben Griffe, und die
          // sind idempotent — zweimal ist so gut wie einmal.
          //
          // Aras hat den Unterschied gesehen: „das aber nur fuer sehr kurze Zeit
          // und es ist weg" — der Verwalter-Cache wurde erst beim naechsten
          // Anmelden ueberschrieben, das Aufblitzen war der Cache selbst.
          for (const d of groupDevices) {
            removeLinkedChildFromCache(d.child_id);
            removeChildProfile(d.child_id);
          }
          purgePersonLocally(activeChild.child_id, {
            meDeviceId: identity.deviceId,
            zusaetzlicheIds: groupDevices.map(d => d.child_id),
          });
          window.dispatchEvent(new CustomEvent('aregoland-contacts-changed'));
          setLinkedChildren(prev => prev.filter(c => (c.group_id ?? c.child_id) !== groupId));
          setShowUnlinkConfirm(false);
          setSelectedChild(null);
          setFamilyRefreshBump(v => v + 1);
        } else {
          setUnlinkError(unlinkErrorMessage(t, lastErr));
        }
      } catch (err) {
        console.error('child-unlink Fehler:', err);
        setUnlinkError(t('settings.childUnlinkNetworkError'));
      }
      setUnlinking(false);
    };

    // 1347k: EIN Gerät des Kindes aus seinem Konto nehmen — eigener Server-Weg
    // (`/child-remove-device`), der die Geräte-Zeile entfernt statt den Verwalter
    // auf allen Zeilen zu löschen. Vorher lief dieser Knopf über `unlinkOneDevice`
    // (`/child-unlink`), und das löste das GANZE Kind (1046 schreibt kontoweit).
    // Das letzte Gerät weist der Server ab (`last_device`) — dafür gibt es
    // „Verknüpfung lösen".
    const removeOneChildDevice = async (deviceId: string): Promise<{ ok: boolean; code?: string }> => {
      if (!identity) return { ok: false, code: 'no_identity' };
      const ts = new Date().toISOString();
      const sig = await signData(getSigningKey(identity), deviceId + 'child_remove_device' + ts);
      const resp = await fetch('/child-remove-device', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          child_id: deviceId,
          guardian_id: identity.deviceId,
          signature: sig,
          timestamp: ts,
          guardian_public_key_jwk: identity.publicKeyJwk,
        }),
      });
      if (resp.ok) {
        // 1375aa: ZUERST die Verlaufs-Notizen retten — die Reihenfolge ist der
        // ganze Punkt. Sie gehören dem KIND, nicht dem Gerät; das Räumen unten
        // wirft sie sonst weg, und weil die App direkt darunter zum Entfernen
        // rät (`childDeviceReplaceOldHint`), ist genau das der angeleitete
        // Normalfall nach einem Geräte-Ersatz. Das letzte Gerät weist der Server
        // ab, es bleibt also immer eines übrig, das sie bekommen kann.
        rescueAuditNotesBeforeDeviceRemoval(deviceId);
        // 483h: gehaltene Verwalter→Kind-Outbox für genau dieses Gerät räumen —
        // sie zeigt auf eine Kennung, die zu diesem Kind nicht mehr gehört.
        clearGuardianDeliveriesForChild(deviceId);
        return { ok: true };
      }
      const err = await resp.json().catch(() => ({}));
      const code = (err && typeof err === 'object' ? (err as { error?: string }).error : '') || '';
      console.error('child-remove-device Fehler:', resp.status, code);
      return { ok: false, code };
    };

    // 503c: Ein EINZELNES Gerät des Kindes entfernen. Die übrigen Geräte bleiben
    // mit dem Verwalter verknüpft; war es das gerade geöffnete Hauptgerät,
    // schließt die Detailansicht. Liste danach frisch vom Server holen.
    const handleRemoveDevice = async (deviceId: string) => {
      if (!identity || removingDevice) return;
      setRemoveDeviceError(null);
      setRemovingDevice(true);
      try {
        const r = await removeOneChildDevice(deviceId);
        if (r.ok) {
          setLinkedChildren(prev => prev.filter(c => c.child_id !== deviceId));
          setRemoveDeviceTarget(null);
          // 1347k: War es der Vertreter der Gruppe, zeigt der Deep-Link auf eine
          // Kennung, die es nicht mehr gibt — zurück zur Liste. Das Kind selbst
          // bleibt; das letzte Gerät kommt hier gar nicht mehr an (der Knopf ist
          // dort gesperrt, der Server weist es zusätzlich ab).
          if (deviceId === activeChild.child_id) setSelectedChild(null);
          setFamilyRefreshBump(v => v + 1);
        } else {
          // Das Ziel bleibt stehen — der Dialog trägt den Grund, statt sich zu
          // schließen und ihn einem Toast mitzugeben.
          setRemoveDeviceError(removeDeviceErrorMessage(t, r.code ?? ''));
        }
      } catch (err) {
        console.error('child-remove-device Fehler:', err);
        setRemoveDeviceError(t('settings.childDeviceRemoveNetworkError'));
      }
      setRemovingDevice(false);
    };

    const handleChildAvatarUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file || file.size > 500_000) return;
      e.target.value = '';
      // 3405: a child's picture — camera location and device out before it is shared.
      void stripMediaMetadata(file).then((clean) => {
        const reader = new FileReader();
        reader.onload = () => setChildAvatarBase64(reader.result as string);
        reader.readAsDataURL(clean);
      }).catch(() => {});
    };

    return (
      <div className="flex flex-col h-full w-full bg-background text-fg font-sans">

        <AppHeader
          title={childDisplayName}
          titleIcon={
            <div className="w-8 h-8 rounded-full bg-icon-pink-solid flex items-center justify-center text-white font-bold text-sm overflow-hidden">
              {childAvatarBase64 ? <img decoding="async" src={childAvatarBase64} alt="" className="w-full h-full object-cover" /> : childInitial}
            </div>
          }
          onBack={() => { setSelectedChild(null); setChildFirstName(''); setChildLastName(''); setChildNickname(''); setChildStatus(''); setChildAddresses([]); setChildSocialLinks([]); setChildContactEntries([]); setChildAvatarBase64(null); setChildSettingsView('profile'); }}
          onOpenProfile={onOpenProfile}
          onOpenQRCode={onOpenQRCode}
          onOpenSettings={onOpenSettings}
          onOpenHelp={onOpenHelp}
        />

        {/* Reiter-Leiste aus dem Baustein (0.1.35) \u2014 vorher eine seiten-eigene
            Leiste mit Unterstrich, ohne Reiter-Rollen und ohne Pfeiltasten.
            Ohne Symbole: mit ihnen brauchen die drei Reiter 374 px und laufen
            auf einem 390-px-Schirm rechts \u00fcber den Rand; die W\u00f6rter allein
            passen (302 px). Symbole sind am Reiter freiwillig (0.1.35). */}
        <div className="border-b border-line bg-background sticky top-16 z-10 px-4 py-2">
          <Tabs<'profile' | 'settings' | 'audit'>
            value={childSettingsView}
            onChange={(v) => setChildSettingsView(v)}
            ariaLabel={childDisplayName}
            options={[
              { value: 'profile', label: t('common.profile') },
              { value: 'settings', label: t('common.settings') },
              { value: 'audit', label: t('settings.childActivity') },
            ]}
          />
        </div>

        <div className="flex-1 overflow-y-auto p-4">
          <div className="space-y-4 max-w-lg mx-auto">
            <DeviceConfirmBanner />
            {/* 1400: Hier stand die Anleitung „so bestätigt dein Kind sein Alter
                selbst" — Mock-Hash eintragen, Stufe 6/12/16/18 wählen, bestätigen.
                Diesen Weg gibt es seit 1056b nicht mehr (der `FskTab` hat nur noch
                den Konto-Anker, `POST /fsk/eudi-upgrade` ist entfernt): ein
                Klickpfad ins Leere (**P14**) und zugleich Werbung für die
                Selbstauskunft, die **P1** verbietet.
                An seiner Stelle steht, was wirklich gilt — und die Absage trägt
                ihren Grund samt dem, wer ihn auflösen kann: heute niemand, ab 2027
                der Mensch selbst über die EU-Wallet.
                Drei Fälle, weil ein Satz sonst in zweien davon falsch wäre:
                • Ab FSK 12 gehört die Stufe dem Kind — dazu stehen die Hinweise in
                  beiden Reitern, hier bleibt die Karte darum ohne Beisatz.
                • Ein bestätigter Verwalter (FSK 18) setzt 0/6 — der liest, dass er
                  es ist.
                • Ohne Bestätigung ist die 0/6-Wahl gar nicht da (`mayVerwaltenFsk`,
                  Katalog-Regel 1). Dann nennt der Text nur den Stand — „setzt du"
                  wäre ein Knopf, den es nicht gibt (**A4**), und der Grund dafür
                  gehört nicht in die Oberfläche (Regel 1: nichts über die eigene
                  Stufe erklären, das weckt nur Begehrlichkeiten). */}
            <StatusCard
              tone="accent"
              icon={<Shield size={20} aria-hidden="true" />}
              title={`FSK ${childFsk} — ${t('settings.childFskProtected')}`}
              description={
                isSelfDetermined
                  ? undefined
                  : mayVerwaltenFsk
                    ? t('settings.childFskGuardianSetsHint')
                    : t('settings.childFskLimitHint')
              }
            />

            {/* PROFIL TAB */}
            {childSettingsView === 'profile' && <>
              {/* 987e: Ab FSK 12 ändert nur noch das Kind selbst sein Profil —
                  Name, Bild, Status, Adressen. Die Felder bleiben sichtbar (der
                  Verwalter darf wissen, was eingetragen ist), aber nur zum Lesen.
                  Nicht bloß ausblenden: der Server weist die Änderung ohnehin ab
                  (child_self_verified) — eine versteckte Regel ist keine Regel (863). */}
              {isSelfDetermined && (
                <NoticeBox tone="info">
                  {t('settings.childProfileSelfDeterminedNotice', { name: childDisplayName, level: childFsk })}
                </NoticeBox>
              )}
              <div className="flex justify-center">
                {isSelfDetermined ? (
                  <div className="w-24 h-24 rounded-full border-4 border-line shadow-xl bg-icon-pink-solid flex items-center justify-center overflow-hidden">
                    {childAvatarBase64 ? <img decoding="async" src={childAvatarBase64} alt="" className="w-full h-full object-cover" /> : <span className="text-3xl font-bold text-fg select-none">{childInitial}</span>}
                  </div>
                ) : (
                <div
                  role="button"
                  tabIndex={0}
                  aria-label={t('settings.childAvatarChange')}
                  onClick={() => childAvatarInputRef.current?.click()}
                  onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); childAvatarInputRef.current?.click(); } }}
                  className="relative group cursor-pointer rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  <div className="w-24 h-24 rounded-full border-4 border-line shadow-xl bg-icon-pink-solid flex items-center justify-center overflow-hidden">
                    {childAvatarBase64 ? <img decoding="async" src={childAvatarBase64} alt="" className="w-full h-full object-cover" /> : <span className="text-3xl font-bold text-fg select-none">{childInitial}</span>}
                  </div>
                  {/* Ebene AUF dem Kind-Profilbild → Aufschrift auf Medien (0.1.27). */}
                  <div className={`absolute inset-0 ${MEDIA_SURFACE} rounded-full flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity`}><Camera size={24} aria-hidden="true" /></div>
                  <div className="absolute bottom-0 end-0 bg-icon-pink-solid p-1.5 rounded-full border-3 border-background text-white"><Camera size={12} aria-hidden="true" /></div>
                  {/* Tap-Ziel 44 x 44 (R5), sichtbar bleiben 28 px — gleiche Form wie
                      am eigenen Profilbild: durchsichtiger Knopf, Abzeichen als Kern,
                      negative Kanten (-2 = 8 px) heben den groesseren Rahmen auf. */}
                  {childAvatarBase64 && <Button variant="ghost" size="icon" onClick={(e) => { e.stopPropagation(); setChildAvatarBase64(null); }} className="absolute -top-2 -end-2" aria-label={t('settings.childAvatarRemove')}><span className="w-7 h-7 rounded-full border-2 border-background bg-danger text-danger-fg flex items-center justify-center" aria-hidden="true"><X size={10} /></span></Button>}
                  <input ref={childAvatarInputRef} type="file" accept="image/*" className="hidden" onChange={handleChildAvatarUpload} />
                </div>
                )}
              </div>

              <SettingsCard className="space-y-3">
                <div className="flex items-center gap-2 mb-1"><Pencil size={16} className="text-icon-pink" /><h3 className="font-medium text-sm">{t('profile.personalData')}</h3>{isSelfDetermined && <Lock size={12} className="text-warning ms-auto" />}</div>
                <div className="grid grid-cols-2 gap-2">
                  <TextField value={childFirstName} onChange={setChildFirstName} ariaLabel={t('settings.childFirstName')} placeholder={t('settings.childFirstName')} readOnly={isSelfDetermined} size="sm" />
                  <TextField value={childLastName} onChange={setChildLastName} ariaLabel={t('settings.childLastName')} placeholder={t('settings.childLastName')} readOnly={isSelfDetermined} size="sm" />
                </div>
                {/* Der Sperr-Hinweis haengt als `hint` am Feld (0.1.37) statt als
                    loser Absatz darunter; das Schloss-Symbol daneben entfaellt —
                    die Aussage steht im Text. */}
                <TextField
                  value={childNickname}
                  onChange={setChildNickname}
                  ariaLabel={t('settings.childNickname')}
                  placeholder={t('settings.childNickname')}
                  readOnly={nickLocked}
                  size="sm"
                />
                <TextField value={childStatus} onChange={setChildStatus} ariaLabel={t('profile.statusPlaceholder')} placeholder={t('profile.statusPlaceholder')} readOnly={isSelfDetermined} size="sm" />
              </SettingsCard>

              {/* Adressen */}
              <SettingsCard className="space-y-3">
                <div className="flex items-center gap-2 mb-1"><MapPin size={16} className="text-icon-blue" /><h3 className="font-medium text-sm">{t('profile.address')}</h3></div>
                {childAddresses.map((addr, idx) => (
                  <div key={idx} className="bg-surface-2 border border-line rounded-xl p-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-icon-blue">{addr.label}</span>
                      {!isSelfDetermined && <button onClick={() => setChildAddresses(prev => prev.filter((_, i) => i !== idx))} aria-label={t('settings.childAddressRemove')} className="p-1 text-fg-muted hover:text-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"><Trash2 size={12} aria-hidden="true" /></button>}
                    </div>
                    {/* Der Strassen-Platzhalter stand als `Stra\u00dfe` im
                        JSX-Attribut — dort werden Escape-Folgen NICHT aufgeloest,
                        der Nutzer las die Zeichenkette wortwoertlich. Jetzt kommen
                        alle vier Platzhalter aus der Uebersetzung. */}
                    <div className="grid grid-cols-3 gap-2">
                      <TextField value={addr.street} onChange={v => setChildAddresses(prev => prev.map((a, i) => i === idx ? { ...a, street: v } : a))} ariaLabel={t('profile.street')} placeholder={t('profile.street')} readOnly={isSelfDetermined} size="sm" className="col-span-2" />
                      <TextField value={addr.houseNumber} onChange={v => setChildAddresses(prev => prev.map((a, i) => i === idx ? { ...a, houseNumber: v } : a))} ariaLabel={t('profile.houseNumber')} placeholder={t('profile.houseNumber')} readOnly={isSelfDetermined} size="sm" />
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      <TextField value={addr.zipCode} onChange={v => setChildAddresses(prev => prev.map((a, i) => i === idx ? { ...a, zipCode: v } : a))} ariaLabel={t('profile.zip')} placeholder={t('profile.zip')} readOnly={isSelfDetermined} inputMode="numeric" size="sm" />
                      <TextField value={addr.city} onChange={v => setChildAddresses(prev => prev.map((a, i) => i === idx ? { ...a, city: v } : a))} ariaLabel={t('profile.city')} placeholder={t('profile.city')} readOnly={isSelfDetermined} size="sm" className="col-span-2" />
                    </div>
                  </div>
                ))}
                {!isSelfDetermined && (
                  <AddEntryButton size="sm" label={t('profile.addAddress')} onClick={() => setChildAddresses(prev => [...prev, { label: 'Zuhause', street: '', houseNumber: '', zipCode: '', city: '', country: 'Deutschland' }])} />
                )}
              </SettingsCard>

              {/* Social Media */}
              <SettingsCard className={`space-y-3 ${socialLocked ? 'opacity-60' : ''}`}>
                <div className="flex items-center gap-2 mb-1"><LinkIcon size={16} className="text-icon-violet" /><h3 className="font-medium text-sm">{t('profile.socialMedia')}</h3>{socialLocked && <Lock size={12} className="text-warning ms-auto" />}</div>
                {childSocialLinks.map((link, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    {/* Die Plattform steht fest und war nur als Nur-Lese-Feld
                        gebaut — ein Feld, in das man nichts tippen kann, ist keins
                        (0.1.37). Jetzt schlichter Text. */}
                    <span className="w-20 shrink-0 text-xs text-fg-muted truncate">{link.platform}</span>
                    <TextField value={link.username} onChange={v => { if (!socialLocked) setChildSocialLinks(prev => prev.map((l, i) => i === idx ? { ...l, username: v } : l)); }} readOnly={socialLocked} ariaLabel={t('settings.familySocialUsername')} placeholder="@username" size="sm" className="flex-1" />
                    {!socialLocked && <button onClick={() => setChildSocialLinks(prev => prev.filter((_, i) => i !== idx))} aria-label={t('settings.childSocialRemove')} className="p-1 text-fg-muted hover:text-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"><Trash2 size={12} aria-hidden="true" /></button>}
                  </div>
                ))}
                {!socialLocked && <AddEntryButton size="sm" label={t('profile.addSocial')} onClick={() => setChildSocialLinks(prev => [...prev, { platform: 'instagram', username: '' }])} />}
              </SettingsCard>

              {/* Kontaktdaten */}
              <SettingsCard className={`space-y-3 ${contactLocked ? 'opacity-60' : ''}`}>
                <div className="flex items-center gap-2 mb-1"><Phone size={16} className="text-icon-green" /><h3 className="font-medium text-sm">{t('profile.contact')}</h3>{contactLocked && <Lock size={12} className="text-warning ms-auto" />}</div>
                {childContactEntries.map((entry, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <SelectField
                      value={entry.type}
                      onChange={type => { if (!contactLocked) setChildContactEntries(prev => prev.map((c, i) => i === idx ? { ...c, type } : c)); }}
                      disabled={contactLocked}
                      ariaLabel={t('settings.familyContactType')}
                      size="sm"
                      className="w-28"
                      options={[
                        { value: 'phone', label: t('settings.childContactTypePhone') },
                        { value: 'mobile', label: t('settings.childContactTypeMobile') },
                        { value: 'email', label: t('settings.childContactTypeEmail') },
                      ]}
                    />
                    <TextField value={entry.value} onChange={v => { if (!contactLocked) setChildContactEntries(prev => prev.map((c, i) => i === idx ? { ...c, value: v } : c)); }} readOnly={contactLocked} ariaLabel={t('settings.familyContactValue')} placeholder={t('settings.familyContactValue')} inputMode={entry.type === 'email' ? 'email' : 'tel'} size="sm" className="flex-1" />
                    {!contactLocked && <button onClick={() => setChildContactEntries(prev => prev.filter((_, i) => i !== idx))} aria-label={t('settings.childContactRemove')} className="p-1 text-fg-muted hover:text-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"><Trash2 size={12} aria-hidden="true" /></button>}
                  </div>
                ))}
                {!contactLocked && <AddEntryButton size="sm" label={t('profile.addContact')} onClick={() => setChildContactEntries(prev => [...prev, { type: 'mobile', label: 'Privat', value: '' }])} />}
              </SettingsCard>

              {/* Spitzname-Toggle. 987b: Ab FSK 12 fällt er ganz weg — er ist einer
                  der drei Schalter aus POST /child-settings, die der Server dort
                  nicht mehr annimmt; das Kind ändert seinen Spitznamen ohnehin
                  selbst (effectiveChildSwitches meldet nickname_self_edit=true). */}
              {!isSelfDetermined && (
                <SettingsCard className="space-y-3">
                  <SettingRow
                    title={t('settings.childNicknameSelfEdit')}
                    description={t('settings.childNicknameSelfEditHint')}
                    checked={childNickSelfEdit}
                    onChange={() => void handleToggleNickSelfEdit()}
                  />
                  {/* Immer da, nur der Satz ist bedingt (0.1.64): sonst bliebe die Absage beim Erscheinen stumm. */}
                  <InlineError>{nickSwitchError}</InlineError>
                </SettingsCard>
              )}

              {!isSelfDetermined && (
                <Button onClick={handleSaveChildProfile} disabled={childNameSaving} block size="lg">
                  <Save size={18} aria-hidden="true" /> {childNameSaving ? '...' : t('settings.childProfileSave')}
                </Button>
              )}

              {/* 1601: Der Name ist gespeichert, aber (noch) nicht beim Kind. Das
                  gehört DORTHIN, wo gespeichert wurde — direkt unter den Knopf
                  (**P14**). Vorher endete dieser Fall in einem stillen `return`,
                  und die Liste zeigte den neuen Namen, als wäre er angekommen.
                  1979e (0.1.88): Aus dem Warn-Kasten mit seinen zwei Sätzen ist
                  dieselbe Marke geworden, die jede andere Sendung trägt — ein
                  Profil ist `childprofile:<kind>`, eine Sendung, und ihr Platz
                  ist der Knopf, an dem sie gemacht wurde. */}
              {/* Ansage-Bereich steht vorher schon da (0.1.64): der Hinweis kommt nach dem Speichern — sonst stumm. */}
              <LiveRegion tone="polite">
                {!isSelfDetermined && profilAbgelehnt.length > 0 && (
                  <DeliveryMark state="refused" onResend={() => { for (const key of profilAbgelehnt) void resendRefusedGuardianDelivery(kindGeraeteIds, key); }} />
                )}
                {!isSelfDetermined && profilAbgelehnt.length === 0 && profilWartet && (
                  <>
                    <DeliveryMark />
                    {/* 1979ah: … und an der letzten Stelle, an der eine Uhr stehen
                        kann. Eine Uhr, die niemand lesen kann, ist derselbe Fehler,
                        den 1979ah an den drei Karten gemessen hat. */}
                    <p className="text-xs text-fg-muted mt-1">{t('settings.childSettingsHeldHint')}</p>
                  </>
                )}
              </LiveRegion>

              {!isSelfDetermined && (
                <NoticeBox tone="info">
                  {t('settings.childActionInfo')}
                </NoticeBox>
              )}

              <SettingsCard>
                {/* 417: Öffentliche Aregoland-ID (AL-…) statt interner Geräte-ID —
                    konsistent mit Profil/QR, wo der Nutzer überall die AL-ID sieht. */}
                <p className="text-[10px] text-fg-muted uppercase tracking-wider mb-1">AL-ID</p>
                {/* 1100e: `break-all` — eine AL-ID kann 32 Zeichen lang sein. */}
                {/* 1101a/0.1.60: ohne AL-ID nie die Geräte-Kennung an ihrer Stelle. */}
                <p className={`text-sm text-fg-muted break-all ${activeChild.al_id ? 'font-mono' : ''}`}>{activeChild.al_id ?? t('profile.alIdUnknown')}</p>
              </SettingsCard>
            </>}

            {/* EINSTELLUNGEN TAB */}
            {childSettingsView === 'settings' && <>
              {/* 987b (Aras-Grundsatz aus 921): Ab FSK 12 hat KEINE Verwalter-
                  Einstellung mehr Wirkung. Vorher stand hier die volle Bedienung —
                  Welt und Links wurden angenommen und gespeichert, wirkten beim Kind
                  aber nicht, und Anrufe/Gefällt-mir griffen sogar wirklich. Jetzt
                  bleibt an dieser Stelle nur der Hinweis; alles andere darunter
                  entfällt (Altersfreigabe, Verwalter-Einstellungen, Kontakte
                  freigeben, Kalender-Ebenen). Sichtbar bleiben die Geräte-Karte
                  (Anzeige) und „Verknüpfung lösen" — die darf jede Seite jederzeit. */}
              {isSelfDetermined && (
                <NoticeBox tone="info">
                  <p className="font-medium">{t('settings.childSettingsSelfDeterminedTitle', { level: childFsk })}</p>
                  <p>{t('settings.childSettingsSelfDeterminedRewardDesc', { name: childDisplayName })}</p>
                </NoticeBox>
              )}
              {!isSelfDetermined && <>
              {/* Aufgabe 369 / 694: Altersfreigabe (FSK 0/6) + Welt-Hebel — nur bei
                  FSK-0/6-Kindern. Ab FSK 12 ist die ganze Karte weg (987b, siehe
                  Hinweis oben) — der frühere „hat sich selbst ausgewiesen"-Zweig in
                  dieser Karte ist damit entfallen. */}
              <CollapsibleSection
                variant="card"
                // 1346: Ohne die Stufen-Wahl trägt die Karte nur noch den
                // Welt-Hebel — dann heißt sie auch danach. „Altersfreigabe" über
                // einer Karte ohne Altersfreigabe wäre eine falsche Beschriftung.
                title={mayVerwaltenFsk ? t('settings.childFskCardTitle') : t('settings.childWorldTitle')}
                leading={<SectionTile icon={ShieldCheck} tone="green" />}
                isOpen={openChildSection === 'fsk'}
                onToggle={() => toggleChildSection('fsk')}
              >
                <div className="p-3 space-y-3">
                    <>
                      {mayVerwaltenFsk && <>
                      <p className="text-xs text-fg-muted">{t('settings.childFskChoiceDesc')}</p>
                      <ChoicePills<'0' | '6'>
                        ariaLabel={t('settings.childFskChoiceAria')}
                        // 1601: dieselbe Zahl, gegen die `pushFskLevel` vergleicht.
                        // Vorher zeigte die Auswahl die Stufe des GERÄTS und
                        // verglichen wurde die kontoweite — bei zwei Geräten mit
                        // verschiedenem Stand tat ein Tipp darum gar nichts, ohne
                        // ein Wort zu sagen.
                        value={(String(childFsk)) as '0' | '6'}
                        onChange={(v) => void pushFskLevel(Number(v) as GuardianFskLevel)}
                        options={[
                          { value: '0', label: t('settings.childFskOption0') },
                          { value: '6', label: t('settings.childFskOption6') },
                        ]}
                      />
                      {/* Die Absage zur Stufe steht unter der Auswahl, an der sie
                          entstanden ist, und bleibt bis zum nächsten Versuch. */}
                      {/* Immer da, nur der Satz ist bedingt (0.1.64): sonst bliebe die Absage beim Erscheinen stumm. */}
                      <InlineError>{fskError}</InlineError>
                      {/* 0.1.88: Die Stufe ist eine Sendung wie jede andere, und
                          ihre Zeile ist diese Auswahl. Die Auswahl selbst bleibt
                          stehen, wo sie steht — der Wert weicht der Marke nie. */}
                      {einstellungsMarke('fsk')}
                      </>}
                      {/* 694: Verwalter-Welt-Hebel — begrenzen oder ganz abschalten. */}
                      <div className="pt-1">
                        <p className="text-xs font-medium text-fg mb-1">{t('settings.childWorldTitle')}</p>
                        <p className="text-xs text-fg-muted mb-2">
                          {t('settings.childWorldDesc')}
                          {childWorldMode === null && <> {t('settings.childSettingsUnknownHint')}</>}
                        </p>
                        <ChoicePills<'on' | 'limited' | 'off'>
                          ariaLabel={t('settings.childWorldAria')}
                          value={childWorldMode}
                          onChange={(v) => setChildWorldMode(v)}
                          options={[
                            { value: 'on', label: t('settings.childWorldOptionOn') },
                            { value: 'limited', label: t('settings.childWorldOptionLimited') },
                            { value: 'off', label: t('settings.childWorldOptionOff') },
                          ]}
                        />
                        {/* 1764: no pill lit is „unknown" — the sentence tells it apart from a real choice (0.1.65). */}
                        {childWorldMode === null && <p className="text-xs text-fg-muted mt-2">{t('settings.childValueUnknown')}</p>}
                        {einstellungsMarke('world', 'mt-2')}
                      </div>
                      {/* 1979ah: Diese Karte erklärt ihre EIGENEN Zeilen (0.1.88 §5). */}
                      {wartenIn('fsk', 'world') && (
                        <p className="text-xs text-fg-muted pt-1">{t('settings.childSettingsHeldHint')}</p>
                      )}
                    </>
                </div>
              </CollapsibleSection>
              <CollapsibleSection
                variant="card"
                title={t('settings.childGuardianSettingsTitle')}
                leading={<SectionTile icon={Settings} tone="pink" />}
                isOpen={openChildSection === 'guardianSettings'}
                onToggle={() => toggleChildSection('guardianSettings')}
              >
                <div className="p-3 space-y-3">
                  <p className="text-xs text-fg-muted">
                    {t('settings.childGuardianSettingsDesc')}
                    {/* 1764: why a row can be unknown — once per card, only while one is (0.1.65). */}
                    {settingsAnyUnknown && <> {t('settings.childSettingsUnknownHint')}</>}
                    {/* 1979e (0.1.88): … und warum eine Zeile eine Uhr trägt —
                        ebenfalls einmal je Karte, nur solange eine sie trägt.
                        Dieselbe Form wie darüber: der Zustand an jeder Zeile,
                        die Erklärung einmal. */}
                    {wartenIn('notifications', 'quiet_hours', 'language', 'start_screen',
                      'strangers', 'room_likes', 'call_votes', 'allow_links', 'space_search')
                      && <> {t('settings.childSettingsHeldHint')}</>}
                  </p>
                  {/* 1979e (0.1.88): Die zwei Warn-Kästen, die hier standen, sind
                      WEG — der über dem fehlenden Schlüssel und der über dem
                      Warten. Beide sagten ÜBER den Zeilen etwas, das jetzt AN
                      der Zeile steht, und beide sagten es falsch: der eine nannte
                      einen Grund, der in jedem gemessenen Lauf nicht zutraf
                      (**P16**, **P18**), der andere ein Nein, das seit 1979c nicht
                      mehr stimmt (gehalten, geht von selbst raus). Eine Kiste,
                      die den Zustand der Zeilen wiederholt, wäre die zweite
                      Stelle für eine Aussage (**A22**, 0.1.59). */}
                  {/* Immer da, nur der Satz ist bedingt (0.1.64): sonst bliebe die Absage beim Erscheinen stumm. */}
                  <InlineError>{settingDeliveryError}</InlineError>
                  <SettingsCard padding="none" className="divide-y divide-line">
                    <div>
                      <ActionRow
                        icon={<Bell size={16} aria-hidden="true" />}
                        iconTone="accent"
                        title={t('settings.childNotifRowTitle')}
                        subtitle={!notifKnown ? t('settings.childValueUnknown') : [
                          currentNotif.push && t('settings.childNotifPartPush'),
                          currentNotif.messages && t('settings.childNotifPartMessages'),
                          currentNotif.calls && t('settings.childNotifPartCalls'),
                          currentNotif.sounds && t('settings.childNotifPartSounds'),
                        ].filter(Boolean).join(', ') || t('settings.childNotifAllOff')}
                        actionLabel={t('common.change')}
                        actionAriaLabel={t('settings.childNotifChangeAria', { name: childDisplayName })}
                        onAction={() => setSettingDialog('notifications')}
                      />
                      {einstellungsMarke('notifications', 'px-4 pb-3 -mt-2')}
                    </div>
                    <div>
                      <ActionRow
                        icon={<Moon size={16} aria-hidden="true" />}
                        iconTone="accent"
                        title={t('settings.childQuietHoursRowTitle')}
                        subtitle={!quietHoursKnown ? t('settings.childValueUnknown') : currentQuietHours.enabled && currentQuietHours.windows.length > 0
                          ? t('settings.childQuietHoursActive', { count: currentQuietHours.windows.length })
                          : t('settings.childQuietHoursOff')}
                        actionLabel={t('common.change')}
                        actionAriaLabel={t('settings.childQuietHoursChangeAria', { name: childDisplayName })}
                        onAction={() => setSettingDialog('quiet_hours')}
                      />
                      {einstellungsMarke('quiet_hours', 'px-4 pb-3 -mt-2')}
                    </div>
                    <div>
                      <ActionRow
                        icon={<Globe size={16} aria-hidden="true" />}
                        iconTone="accent"
                        title={t('settings.childLanguageRowTitle')}
                        subtitle={childGuardianSettings.language ? languageName(childGuardianSettings.language) : t('settings.childValueUnknown')}
                        actionLabel={t('common.change')}
                        actionAriaLabel={t('settings.childLanguageChangeAria', { name: childDisplayName })}
                        onAction={() => { setLangQuery(''); setSettingDialog('language'); }}
                      />
                      {einstellungsMarke('language', 'px-4 pb-3 -mt-2')}
                    </div>
                    <div>
                      <ActionRow
                        icon={<LayoutGrid size={16} aria-hidden="true" />}
                        iconTone="accent"
                        title={t('settings.childStartScreenRowTitle')}
                        subtitle={childGuardianSettings.start_screen ? startScreenLabel(t, childGuardianSettings.start_screen) : t('settings.childValueUnknown')}
                        actionLabel={t('common.change')}
                        actionAriaLabel={t('settings.childStartScreenChangeAria', { name: childDisplayName })}
                        onAction={() => setSettingDialog('start_screen')}
                      />
                      {einstellungsMarke('start_screen', 'px-4 pb-3 -mt-2')}
                    </div>
                  </SettingsCard>
                  {/* 1764: An/Aus as a choice, not a switch. A switch only knows the
                      opposite of what it shows — from an unknown value that is a
                      guess, and „Aus" was not sendable at all. With no pill lit,
                      both directions are one tap away (0.1.65). 4703f: the row
                      „Anrufe" that stood first here is gone (Aras 4703d) — only
                      contacts can call a child anyway. */}
                  {/* 3404i: Nachrichten von Unbekannten. */}
                  {renderOnOffChoice({
                    title: t('settings.childStrangersRowTitle'),
                    kategorie: 'strangers',
                    desc: t('settings.childStrangersChoiceDesc'),
                    value: childStrangers,
                    stateOn: t('settings.childStrangersDescOn'),
                    stateOff: t('settings.childStrangersDescOff'),
                    onChange: setChildStrangers,
                  })}
                  {/* 552h: Gefällt-mir/Upvote im Haus — beim Kind ohne Verwalter-Wert aus
                      (EU-Leitlinie 6.3.1.9). Der Verwalter schaltet die Zähler hier
                      bewusst frei. */}
                  {renderOnOffChoice({
                    title: t('settings.childRoomLikesRowTitle'),
                    kategorie: 'room_likes',
                    desc: t('settings.childRoomLikesChoiceDesc'),
                    value: childRoomLikes,
                    stateOn: t('settings.childRoomLikesDescOn'),
                    stateOff: t('settings.childRoomLikesDescOff'),
                    onChange: setChildRoomLikes,
                  })}
                  {/* 556: upvoting questions in a house call — directly under
                      „Gefällt-mir im Haus". Default on; asking stays allowed. */}
                  {renderOnOffChoice({
                    title: t('settings.childCallVotesRowTitle'),
                    kategorie: 'call_votes',
                    desc: t('settings.childCallVotesChoiceDesc'),
                    value: childCallVotes,
                    stateOn: t('settings.childCallVotesDescOn'),
                    stateOff: t('settings.childCallVotesDescOff'),
                    onChange: setChildCallVotes,
                  })}
                  {/* 838: Links erlauben — für FSK-0/6-Kinder steuert der Verwalter,
                      ob Links klickbar sind (beim Kind ohne Verwalter-Wert: reiner Text).
                      Ab FSK 12 entscheidet das Kind selbst; die ganze Karte ist dort
                      ohnehin weg (987b). */}
                  {renderOnOffChoice({
                    title: t('settings.childAllowLinksRowTitle'),
                    kategorie: 'allow_links',
                    desc: t('settings.childAllowLinksChoiceDesc'),
                    value: childAllowLinks,
                    stateOn: t('settings.childAllowLinksDescOn'),
                    stateOff: t('settings.childAllowLinksDescOff'),
                    onChange: setChildAllowLinks,
                  })}
                  {/* 1129b: Häuser finden — der Verwalter schaltet die Haus-Suche
                      an oder aus. Was das Kind findet, ändert das nicht; das macht
                      der Stufenfilter am Server. */}
                  {renderOnOffChoice({
                    title: t('settings.childSpaceSearchRowTitle'),
                    kategorie: 'space_search',
                    desc: t('settings.childSpaceSearchChoiceDesc'),
                    value: childSpaceSearch,
                    stateOn: t('settings.childSpaceSearchDescOn'),
                    stateOff: t('settings.childSpaceSearchDescOff'),
                    onChange: setChildSpaceSearch,
                  })}
                  {/* 569a: Diagnose-Schalter fürs Kind entfernt — das Kind schaltet
                      die Diagnose selbst (Hilfe → Diagnose), sie enthält keine Info
                      über das Kind, nur technische Geräte-/Verbindungs-Schritte. */}
                </div>
              </CollapsibleSection>

              {/* 464: Kontakte freigeben — der Verwalter gibt dem Kind direkt einen
                  seiner eigenen Kontakte. Schließt die Lücke aus Aufgabe 464: ein
                  „Teilen" auf ein gelocktes Kind verschwand still; hier ist der
                  sichtbare, freigebende Weg in den Einstellungen. Nur für gelockte
                  Kinder (FSK < 12) — ab 12 entscheidet das Kind selbst (Teilen).
                  987a: Die Karte ist ab 12 ganz weg (nicht mehr nur ihr Inhalt), und
                  vor allem greift die Regel jetzt WIRKLICH — Server und Kind-Gerät
                  weisen eine trotzdem abgeschickte Freigabe ab. Vorher war sie nur
                  hier ausgeblendet, also gar keine Regel (863). */}
              {/* 464/510i: „Kontakte freigeben" als aufklappbare Karte (Struktur A).
                  Die Freigabe-/Widerruf-Liste ist ein Spezial-Listenfeld (kein
                  kanonisches Pendant); Erfolg/Fehler laufen über NoticeBox. */}
              <CollapsibleSection
                variant="card"
                title={t('settings.childReleaseTitle')}
                leading={<SectionTile icon={UserPlus} tone="green" />}
                isOpen={openChildSection === 'releaseContacts'}
                onToggle={() => toggleChildSection('releaseContacts')}
              >
                <div className="p-3 space-y-3">
                  <>
                    <p className="text-xs text-fg-muted">{t('settings.childReleaseDesc', { name: childDisplayName })}</p>
                    {/* 1764: with no grant on this device the list would read as „none
                        released" — and what is not listed cannot be withdrawn (0.1.65). */}
                    {childGrants.length === 0 && <p className="text-xs text-fg-muted">{t('settings.childReleaseUnknown')}</p>}
                    {/* 1707: „ist jetzt freigegeben" wäre ein falsches Ja, solange es beim Kind noch nicht angekommen ist. */}
                    {/* Ansage-Bereiche stehen vorher schon da (0.1.64): „wartet", „freigegeben"
                        und „ging nicht" kommen nach dem Tippen bzw. mit der Quittung des Kindes. */}
                    {/* 1979e (0.1.88): Der Warte-Kasten über der Liste ist weg —
                        eine Freigabe ist `contact:<kontakt>`, also eine Sendung je
                        ZEILE, und dort steht sie jetzt. „Ist jetzt freigegeben"
                        bleibt, wo es war: das ist keine Zustell-Marke, sondern
                        die Quittung, dass es beim Kind angekommen IST. */}
                    {/* 7099: the row itself shows a release; only the screen reader is told. */}
                    <LiveRegion tone="polite" className="sr-only">
                      {releaseDone && t('settings.childReleaseDone', { contact: releaseDone, name: childDisplayName })}
                    </LiveRegion>
                    <LiveRegion tone="polite">
                      {heldRevokes.map(({ contactId, failed, name: nm }) => (
                        <NoticeBox key={`held-${contactId}`} tone="info">
                          {t(failed ? 'settings.childRevokeHeldFailed' : 'settings.childRevokeHeld', { contact: nm, name: childDisplayName })}
                        </NoticeBox>
                      ))}
                    </LiveRegion>
                    {/* 2822y: Freigeben braucht ein bestätigtes Gerät (Zurückziehen nicht). */}
                    {releaseRows.length > 0 && <FreigabeGesperrt trusted={trusted} t={t} />}
                    {releaseRows.length === 0 ? (
                      <p className="text-xs text-fg-muted text-center py-4">{t('settings.childReleaseEmpty')}</p>
                    ) : (
                      <ReleaseList key={activeChild.child_id} rows={releaseRows} rank={releaseRank} isReleased={r => releasedContactIds.has(r.deviceId)}
                        locked={releaseLocked || !trusted} running={releaseRunning} onReleaseAll={releaseAll} t={t}>{({ deviceId, name: nm, contact: c }) => {
                        const already = releasedContactIds.has(deviceId);
                        const busy = releaseBusyId === deviceId;
                        const freigabeAbgelehnt = abgelehnt.has(contactDeliveryKey(deviceId));
                        // 6682: the person's answer to the child's request — once the release itself is there.
                        const answer = already && !freigabeAbgelehnt && !freigabeWartet(deviceId) ? releaseAnswerOf(kindGeraete, deviceId) : null;
                        const grant = childGrants.find(g => g.contactId === deviceId);
                        const askKey = c?.publicKeyJwk ?? grant?.contactPublicKeyJwk;
                        const resend = askKey ? () => void handleReleaseContact({ deviceId, publicKeyJwk: askKey }, { name: grant?.contactDisplayName ?? '' }) : undefined;
                        const resendLocked = releaseLocked || !trusted;
                        const error = releaseErrors[deviceId];
                        const partly = !!error && error.took.length > 0;
                        const errorId = error && !error.retrying ? `release-error-${deviceId}` : undefined;
                        return (
                          // 478: Schon freigegebene Kontakte sind jetzt antippbar zum
                          // Zurückziehen (vorher nur deaktiviert). Nicht-freigegebene
                          // wie bisher zum Freigeben.
                          <div key={deviceId}>
                            <button onClick={() => already ? setRevokeReleaseTarget({ deviceId, name: nm }) : c ? void handleReleaseContact(c) : undefined} disabled={releaseLocked || (!already && !trusted)}
                              aria-label={t(already ? 'settings.childReleaseRevokeAria' : 'settings.childReleaseGrantAria', { contact: nm, name: childDisplayName })} aria-describedby={errorId}
                              className="w-full p-4 flex items-center justify-between gap-3 hover:bg-surface-2 transition-colors text-start min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60">
                              <div className="flex items-center gap-3 min-w-0">
                                <div className="w-9 h-9 rounded-full bg-icon-blue-solid flex items-center justify-center text-white font-bold text-xs shrink-0" aria-hidden="true">{(nm[0] || '?').toUpperCase()}</div>
                                <div className="min-w-0">
                                  <p className="text-sm font-medium truncate">{nm}</p>
                                  {already && <p className="text-xs text-fg-muted">{t('settings.childReleasedHint')}</p>}
                                  {/* 0.1.88: unter allem, was die Zeile über den Wert sagt. */}
                                  {!freigabeAbgelehnt && freigabeWartet(deviceId) && <DeliveryMark className="mt-0.5" />}
                                  {(answer === 'waiting' || answer === 'silent') && <ReleaseWaiting name={nm} silent={answer === 'silent'} className="mt-0.5" />}
                                </div>
                              </div>
                              {already ? <UserMinus size={18} className="text-danger shrink-0" aria-hidden="true" /> : busy ? <span className="text-xs text-fg-muted" aria-hidden="true">…</span> : <Plus size={18} className="text-accent shrink-0" aria-hidden="true" />}
                            </button>
                            {/* 3356b: the X of a refused release, with its way out
                                OUTSIDE the row button — a button in a button is no
                                control (0.1.68's X with „Erneut senden", 0.1.88). */}
                            {freigabeAbgelehnt && zustellMarke(contactDeliveryKey(deviceId), false, 'px-4 pb-3 -mt-2')}
                            {/* The row button's label replaces its content — the waiting line is said here. */}
                            <LiveRegion tone="polite" className="sr-only">
                              {(answer === 'waiting' || answer === 'silent') && t(answer === 'silent' ? 'settings.childReleaseSilent' : 'settings.childReleaseWaiting', { name: nm })}
                            </LiveRegion>
                            <LiveRegion tone="polite" className="px-4 pb-4 -mt-1">
                              {answer === 'off' && (
                                <ReleaseRefused name={nm} busy={resendLocked} onResend={resend} describedBy={errorId} />
                              )}
                            </LiveRegion>
                            {resend && (answer === 'silent' || (partly && answer !== 'off' && !freigabeAbgelehnt)) && (
                              <div className="px-4 pb-4 -mt-1">
                                <Button variant="secondary" size="sm" onClick={resend} disabled={resendLocked} aria-describedby={errorId}>
                                  {t('settings.childDeliveryResend')}
                                </Button>
                              </div>
                            )}
                            <InlineError id={errorId} className="px-4 pb-4">{!error || error.retrying ? null
                              : partly ? t(error.minutes !== null ? 'settings.childReleasePartialRateLimited' : 'settings.childReleasePartial', {
                                contact: nm, name: childDisplayName, ok: error.took.length, total: error.total, ...(error.minutes !== null ? { count: error.minutes } : {}),
                              })
                              : error.minutes !== null ? t('contactDetail.insertAtChildRateLimited', { count: error.minutes })
                              : t('settings.childReleaseFailed')}</InlineError>
                          </div>
                        );
                      }}</ReleaseList>
                    )}
                    {/* 1979ah: Auch hier trägt eine ZEILE die Uhr — eine Freigabe ist
                        `contact:<kontakt>`, eine Sendung je Zeile. Dann gehört die
                        Erklärung an diese Karte, wie an die drei anderen (0.1.88 §5). */}
                    {releaseRows.some(r => freigabeWartet(r.deviceId)) && (
                      <p className="text-xs text-fg-muted">{t('settings.childSettingsHeldHint')}</p>
                    )}
                  </>
                </div>
              </CollapsibleSection>

              {/* Sichtbare Kalender-Layer (Aufgabe 1083) — Eltern-Whitelist welche
                  Räume das Kind im Kalender sieht. 510i: Struktur A — aufklappbare
                  Karte, Schalter je Raum als kanonische SettingRow. 1774: nur
                  gemeinsame Häuser — Titel und Text sagen, dass das ein
                  Ausschnitt ist. */}
              <CollapsibleSection
                variant="card"
                title={t('settings.childCalendarSharedTitle')}
                leading={<SectionTile icon={Layers} tone="blue" />}
                isOpen={openChildSection === 'calendarLayers'}
                onToggle={() => toggleChildSection('calendarLayers')}
              >
                <div className="p-3 space-y-3">
                  <p className="text-xs text-fg-muted">{t('settings.childCalendarSharedDesc', { name: childDisplayName })}</p>
                  {sharedSpaces.length === 0 ? (
                    <p className="text-xs text-fg-muted text-center py-4">{t('settings.childCalendarSharedEmpty', { name: childDisplayName })}</p>
                  ) : (
                    // Mehrere aus einer festen Menge → Mehrfachauswahl (0.1.38),
                    // Form `list`. Vorher eine Schalter-Zeile je Raum ohne
                    // Stand-Text und ohne „alle/keine" — bei vielen Raeumen genau
                    // der Fall, fuer den es den Sammel-Schalter gibt.
                    // `childVisibleSpaceIds === null` heisst „alles sichtbar";
                    // das wird hier zur vollen Liste aufgeloest.
                    <SettingsCard padding="sm">
                      <MultiSelect
                        options={sharedSpaces.map(sp => ({
                          value: sp.id,
                          label: sp.name,
                          disabled: childSettingSaving,
                        }))}
                        value={shownVisibleSpaceIds}
                        onChange={handleSetVisibleSpaces}
                        ariaLabel={t('settings.childCalendarSharedTitle')}
                        form="list"
                        selectAll
                        summary={t('settings.childCalendarLayersSummary', {
                          selected: shownVisibleSpaceIds.length,
                          total: sharedSpaces.length,
                        })}
                      />
                      {/* 0.1.88: „N von M Kalendern" bleibt stehen — die Uhr
                          kommt darunter, nicht an ihre Stelle. */}
                      {einstellungsMarke('visible_spaces', 'mt-2')}
                    </SettingsCard>
                  )}
                  {/* 1979ah: … und diese ihre eine (0.1.88 §5). */}
                  {wartenIn('visible_spaces') && (
                    <p className="text-xs text-fg-muted">{t('settings.childSettingsHeldHint')}</p>
                  )}
                </div>
              </CollapsibleSection>

              <NoticeBox tone="info">
                <p className="font-medium">{t('settings.childProtectionTitle')}</p>
                <p>{t('settings.childProtectionDesc')}</p>
              </NoticeBox>
              </>}

              {/* Aras 2944q/2944z: Wochen-Belohnung des Kindes — steht AUSSERHALB
                  der 12er-Klammer darüber: sie ist die eine Verwalter-Einstellung,
                  die auch ab FSK 12 gilt. Dieselben Bausteine wie in
                  Einstellungen → Alltag (RadioCardGroup + ChoicePills). */}
              <CollapsibleSection
                variant="card"
                title={t('settings.childRewardsTitle')}
                leading={<SectionTile icon={Award} tone="amber" />}
                isOpen={openChildSection === 'rewards'}
                onToggle={() => toggleChildSection('rewards')}
              >
                <div className="p-3 space-y-3">
                  <p className="text-xs text-fg-muted">
                    {t('settings.childRewardsDesc')}
                    {wartenIn('rewards') && <> {t('settings.childSettingsHeldHint')}</>}
                  </p>
                  {renderOnOffChoice({
                    title: t('settings.childRewardsRowTitle'),
                    kategorie: 'rewards',
                    desc: t('settings.childRewardsChoiceDesc'),
                    value: childRewards ? childRewards.enabled : null,
                    stateOn: t('settings.childRewardsDescOn'),
                    stateOff: t('settings.childRewardsDescOff'),
                    onChange: setChildRewardsEnabled,
                  })}
                  {childRewards?.enabled && (
                    <>
                      <RadioCardGroup<RewardPreset>
                        ariaLabel={t('calendarSettings.rewardPresetLabel')}
                        value={childRewards.preset}
                        onChange={setChildRewardsPreset}
                        disabled={childSettingSaving}
                        options={[
                          { value: 'gentle', label: t('calendarSettings.rewardPresetGentle'), description: t('calendarSettings.rewardPresetGentleHint') },
                          { value: 'push', label: t('calendarSettings.rewardPresetPush'), description: t('calendarSettings.rewardPresetPushHint') },
                          { value: 'pointsOnly', label: t('calendarSettings.rewardPresetPointsOnly'), description: t('calendarSettings.rewardPresetPointsOnlyHint') },
                          { value: 'custom', label: t('calendarSettings.rewardPresetCustom'), description: t('calendarSettings.rewardPresetCustomHint') },
                        ]}
                      />
                      {childRewards.preset === 'custom' && (
                        <SettingsCard padding="sm" className="space-y-3">
                          <div>
                            <p className="text-xs font-medium text-fg mb-1.5">{t('calendarSettings.rewardGoalLabel')}</p>
                            <ChoicePills<string>
                              ariaLabel={t('calendarSettings.rewardGoalLabel')}
                              value={String(childRewards.scheme.weeklyGoalDays)}
                              onChange={(v) => setChildRewardsCustom({ weeklyGoalDays: Number(v) })}
                              disabled={childSettingSaving}
                              options={rewardPill([4, 5, 6, 7], childRewards.scheme.weeklyGoalDays, (n) => t('calendarSettings.rewardGoalDays', { count: n }))}
                            />
                          </div>
                          <div>
                            <p className="text-xs font-medium text-fg mb-1.5">{t('calendarSettings.rewardBonusLabel')}</p>
                            <ChoicePills<string>
                              ariaLabel={t('calendarSettings.rewardBonusLabel')}
                              value={String(childRewards.scheme.weeklyBonus)}
                              onChange={(v) => setChildRewardsCustom({ weeklyBonus: Number(v) })}
                              disabled={childSettingSaving}
                              options={rewardPill([5, 10, 20, 40], childRewards.scheme.weeklyBonus, (n) => String(n))}
                            />
                          </div>
                        </SettingsCard>
                      )}
                    </>
                  )}
                </div>
              </CollapsibleSection>

              {/* 503c/510i: Geräte des Kindes — aufklappbare Karte (Struktur A),
                  je Gerät zwei ActionRows: der Steckbrief mit „Löschen" und
                  darunter „Umbenennen".
                  1347k: „Löschen" nimmt jetzt WIRKLICH nur dieses Gerät
                  (`/child-remove-device` entfernt die Geräte-Zeile). Vorher lief
                  der Knopf über `/child-unlink`, und das schreibt seit 1046 über
                  `setAccountGuardians` auf JEDE Geräte-Zeile — das Kind war
                  danach ganz gelöst, während der Dialog das Gegenteil versprach.
                  Beim LETZTEN Gerät ist der Knopf gesperrt: das wäre das Lösen
                  der Verknüpfung, und das ist ein eigener Griff.
                  3023 (Aras 3022 Q27): Nur unter 12. Ab 12 erfährt der
                  Verwalter nichts mehr über das, was das Kind tut — „zuletzt
                  gesehen" und App-Version je Gerät sind genau das, und
                  entfernen darf er ab 12 ohnehin keines (child_self_verified). */}
              {!isSelfDetermined && (
              <CollapsibleSection
                variant="card"
                title={t('settings.childDevicesTitle')}
                leading={<SectionTile icon={Smartphone} tone="cyan" />}
                isOpen={openChildSection === 'devices'}
                onToggle={() => toggleChildSection('devices')}
              >
                <div className="p-3 space-y-3">
                  <p className="text-xs text-fg-muted">{groupDevices.length > 1
                    ? t('settings.childDevicesMulti', { name: childDisplayName, count: groupDevices.length })
                    : t('settings.childDevicesSingle', { name: childDisplayName })}</p>
                  {/* 941 (Schritt B+C): Steckbrief statt AL-ID. Vorher stand hier
                      in JEDER Zeile derselbe Text (die AL-ID gehört der PERSON,
                      nicht dem Gerät) — Aras konnte nicht erkennen, welches Gerät
                      welches ist, und damit auch nicht, welches er gefahrlos
                      entfernt. Jetzt: Name groß, darunter Art (Symbol UND Wort),
                      zuletzt gesehen und App-Version; der Name ist änderbar. */}
                  <SettingsCard padding="none" className="divide-y divide-line">
                    {groupDevices.map((d) => {
                      const card = childDeviceCards.get(d.child_id);
                      const label = card?.label ?? t('settings.childDeviceFallbackLabel');
                      // 717: Gruppen-Repräsentant = ältestes Gerät des Kindes (der
                      // Server liefert es als group_id) — das ist zugleich das
                      // automatisch gewählte Hauptgerät.
                      const isRepresentative = d.child_id === groupId;
                      const seen = formatDeviceLastSeen(card?.lastSeenAt ?? null, t, i18n.language);
                      const KindIcon = deviceKindIcon(card?.kind);
                      const details = [
                        card?.art,
                        seen ? t('settings.childDeviceLastSeen', { when: seen }) : null,
                        card?.appVersion ? t('settings.childDeviceAppVersion', { version: card.appVersion }) : null,
                        isRepresentative ? t('settings.childDeviceMain') : null,
                      ].filter(Boolean).join(' · ');
                      const isRenamingThis = renamingDeviceId === d.child_id;
                      return (
                        <div key={d.child_id}>
                          <ActionRow
                            icon={<KindIcon size={16} aria-hidden="true" />}
                            title={label}
                            subtitle={details || t('settings.childDeviceNoCard')}
                            actionLabel={t('common.delete')}
                            actionAriaLabel={t('settings.childDeviceRemoveAria', { device: label, name: childDisplayName })}
                            actionVariant="danger"
                            // 1347k: Das LETZTE Gerät ist kein Entfernen, sondern
                            // das Lösen der Verknüpfung — eine eigene, ausgesprochene
                            // Handlung. Der Server weist es ohnehin ab
                            // (`last_device`); hier steht der Grund vorher da, samt
                            // dem Weg dorthin (P14, sichtbar seit 1347b).
                            disabled={groupDevices.length <= 1}
                            disabledHint={groupDevices.length <= 1 ? t('settings.childDeviceRemoveLastHint') : undefined}
                            onAction={() => { if (groupDevices.length > 1) setRemoveDeviceTarget({ deviceId: d.child_id, label }); }}
                          />
                          {isRenamingThis ? (
                            <div className="flex items-center gap-2 p-3">
                              <TextField
                                value={renameDeviceValue}
                                onChange={(v) => { setRenameDeviceValue(v); setRenameDeviceError(null); }}
                                maxLength={60}
                                autoFocus
                                ariaLabel={t('settings.familyDeviceRenameAria', { name: label })}
                                size="sm"
                                className="flex-1 min-w-0"
                                error={renameDeviceError ?? undefined}
                              />
                              <Button size="icon" onClick={() => commitChildDeviceRename(d.child_id)} aria-label={t('settings.childDeviceRenameSave')}>
                                <Check size={16} aria-hidden="true" />
                              </Button>
                              <Button variant="secondary" size="icon" onClick={() => setRenamingDeviceId(null)} aria-label={t('settings.childDeviceRenameCancel')}>
                                <X size={16} aria-hidden="true" />
                              </Button>
                            </div>
                          ) : (
                            <ActionRow
                              icon={<Pencil size={16} aria-hidden="true" />}
                              title={t('settings.childDeviceRenameRowTitle')}
                              subtitle={label}
                              actionLabel={t('common.change')}
                              actionAriaLabel={t('settings.childDeviceRenameRowAria', { device: label })}
                              onAction={() => { setRenamingDeviceId(d.child_id); setRenameDeviceValue(label); }}
                            />
                          )}
                        </div>
                      );
                    })}
                  </SettingsCard>

                  {/* 876w (Aras): Alles rund um die Geräte des Kindes an EINEM Ort —
                      Liste, „Entfernen" je Gerät (oben) und hier das Verbinden eines
                      neuen. Vorher lag das Verbinden in einer zweiten, eigenen Karte;
                      Aras' Befund war „umständlich". Nur unter FSK 12 (wie die ganze
                      Karte): ab 12 macht das Kind das über seine EIGENE
                      EUDI-Identifikation (der Server weist den Verwalter-Abruf dann
                      ab, child_self_verified). */}
                  <ReplaceChildDeviceCard
                    t={t}
                    childId={groupId}
                    childName={childDisplayName}
                    onReplaced={() => setFamilyRefreshBump(v => v + 1)}
                  />
                </div>
              </CollapsibleSection>
              )}

              {/* ── 1586: Weitere Verwalter — sehen und räumen ────────────────
                  Bis 1586 stand NIRGENDS in der Oberfläche, wer sonst noch auf
                  dem Konto sitzt; der einzige Weg war die heruntergeladene Datei
                  aus „Datenexport" (gemessen 1586c). Ein Verwalter konnte einen
                  Fremden neben sich also weder sehen noch loswerden — sein
                  einziger Hebel („Verknüpfung lösen") machte es schlimmer, weil
                  danach das Kind allein bei dem Fremden zurückblieb.
                  Struktur A: aufklappbare Karte, Gefahr-Aktion als ActionRow. */}
              <CollapsibleSection
                variant="card"
                title={t('settings.coGuardianTitle')}
                leading={<SectionTile icon={UserCog} tone="pink" />}
                isOpen={openChildSection === 'coGuardians'}
                onToggle={() => toggleChildSection('coGuardians')}
              >
                <div className="p-3 space-y-3">
                  <p className="text-xs text-fg-muted">{t('settings.coGuardianDesc', { name: childDisplayName })}</p>
                  {/* Ansage-Bereich steht vorher schon da (0.1.64): „niemand sonst" kommt erst
                      mit der Server-Antwort und löst „lädt" ab — sonst bliebe es stumm. */}
                  <LiveRegion tone="polite">
                    {coGuardians !== undefined && coGuardians.length === 0 && (
                      <NoticeBox tone="info">
                        {t('settings.coGuardianNone')}
                      </NoticeBox>
                    )}
                  </LiveRegion>
                  {coGuardians === undefined ? (
                    /* Noch nichts vom Server gehört (der Sofort-Stand kommt aus
                       dem Zwischenspeicher und kennt das Feld nicht). „Niemand
                       sonst" wäre hier eine Behauptung, die wir nicht belegen
                       können (**P16**). */
                    <div className="flex items-center gap-2 text-xs text-fg-muted py-2">
                      <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                      {t('common.loading')}
                    </div>
                  ) : coGuardians.length === 0 ? null : (
                    <>
                      {/* Ab 12 entscheidet das Kind über seine Verwalter (987), und
                          der Server weist den Verwalter-Auftrag ab. Der Knopf wird
                          dann nicht GESPERRT, sondern ist gar nicht da — ein
                          gesperrtes Bedienelement an einer Altersstufe verbietet
                          FSK-Katalog-Regel 1 (Wächter `tests/fsk-no-age-hints.smoke.mjs`).
                          Die Liste bleibt: SEHEN, wer draufsitzt, hängt an keiner
                          Stufe. Warum es nicht geht und wer es kann, steht darüber
                          (**P14**) — gleiche Bauform wie die „Meine Verwalter"-Liste
                          des Kindes weiter unten.
                          Den Bestätigt-Riegel spiegeln wir dagegen NICHT: was dieses
                          Gerät über seine eigene Stufe glaubt, ist eine Vermutung;
                          die Antwort gibt der Server und steht dann unter dem Knopf. */}
                      {childFsk >= 12 && (
                        <NoticeBox tone="info">
                          {t('settings.coGuardianSelfDeterminedHint', { name: childDisplayName })}
                        </NoticeBox>
                      )}
                      {/* 1586t: Der Grund, warum beim länger Sitzenden kein Knopf
                          steht, und wer den Platz freigeben kann (**P14**). Ab 12
                          sagt das der Hinweis darüber schon für alle Plätze. */}
                      {childFsk < 12 && coGuardians.filter(o => coGuardiansSenior.includes(o)).map((other) => (
                        <NoticeBox key={`senior-${other}`} tone="info">
                          {t('settings.coGuardianSeniorHint', { other: resolveContactAlId(other) ?? other, name: childDisplayName })}
                        </NoticeBox>
                      ))}
                      <SettingsCard padding="none" className="divide-y divide-line">
                        {coGuardians.map((other) => {
                          const otherLabel = resolveContactAlId(other) ?? other;
                          const senior = coGuardiansSenior.includes(other);
                          return childFsk < 12 && !senior ? (
                            <ActionRow
                              key={other}
                              icon={<UserCog size={16} aria-hidden="true" />}
                              iconTone="danger"
                              title={otherLabel}
                              subtitle={t('settings.coGuardianRowSubtitle', { name: childDisplayName })}
                              actionLabel={t('settings.coGuardianRemove')}
                              actionAriaLabel={t('settings.coGuardianRemoveAria', { other: otherLabel, name: childDisplayName })}
                              actionVariant="danger"
                              onAction={() => { setCoGuardianError(null); setCoGuardianTarget(other); }}
                            />
                          ) : (
                            <div key={other} className="p-4 flex items-center gap-3">
                              <div className="w-10 h-10 rounded-full bg-icon-pink-solid flex items-center justify-center shrink-0">
                                <UserCog size={18} className="text-white" aria-hidden="true" />
                              </div>
                              <div className="min-w-0">
                                <div className="font-medium break-all">{otherLabel}</div>
                                <div className="text-xs text-fg-muted">{t('settings.coGuardianRowSubtitle', { name: childDisplayName })}</div>
                              </div>
                            </div>
                          );
                        })}
                      </SettingsCard>
                    </>
                  )}
                </div>
              </CollapsibleSection>

              {/* 417k/510i: Verknüpfung lösen — aufklappbare Karte (Struktur A),
                  Gefahr-Aktion als kanonische ActionRow. */}
              <CollapsibleSection
                variant="card"
                title={t('settings.childUnlinkTitle')}
                leading={<SectionTile icon={Trash2} tone="pink" />}
                isOpen={openChildSection === 'unlink'}
                onToggle={() => toggleChildSection('unlink')}
              >
                <div className="p-3 space-y-3">
                  <p className="text-xs text-fg-muted">{t('settings.childUnlinkDesc', { name: childDisplayName })}</p>
                  <SettingsCard padding="none">
                    <ActionRow
                      icon={<Trash2 size={16} aria-hidden="true" />}
                      iconTone="danger"
                      title={t('settings.childUnlinkTitle')}
                      subtitle={t('settings.childUnlinkRowSubtitle', { name: childDisplayName })}
                      actionLabel={t('settings.childUnlinkAction')}
                      actionAriaLabel={t('settings.childUnlinkRowAria', { name: childDisplayName })}
                      actionVariant="danger"
                      onAction={() => setShowUnlinkConfirm(true)}
                    />
                  </SettingsCard>
                </div>
              </CollapsibleSection>
            </>}

            {/* AKTIVITAET TAB */}
            {childSettingsView === 'audit' && <>
              <SettingsCard padding="none">
                <div className="p-4 border-b border-line flex items-center gap-2">
                  <History size={16} className="text-icon-pink" aria-hidden="true" />
                  <h3 className="font-medium text-sm">{t('settings.childAuditTitle')}</h3>
                </div>
                {/* 1375i: Kein „Aktualisieren"-Knopf mehr — der Verlauf liegt auf
                    diesem Gerät und frischt sich selbst auf, sobald etwas
                    dazukommt. Ein Knopf, der nichts zu holen hat, ist Zierde
                    (**P13**). Auch kein Ladezustand: es gibt nichts zu laden. */}
                {childAuditEntries.length === 0 ? (
                  <div className="p-8 text-center text-fg-muted text-sm">
                    <History size={32} className="mx-auto mb-2 opacity-30" aria-hidden="true" />
                    {/* 1764: a sentence about this device's record, not about the world —
                        this list only holds what this account did (guardian-audit-local.ts). */}
                    {t('settings.childAuditEmptyGuardian')}
                  </div>
                ) : (
                  <NewestEntries key={activeChild.child_id} entries={childAuditEntries} t={t}>
                    {entry => (
                      <div key={entry.id} className="p-3 hover:bg-surface-2">
                        <div className="flex items-center justify-between mb-1">
                          <span className="text-xs font-medium text-accent bg-accent-soft px-2 py-0.5 rounded">{auditEntryLabel(t, entry.kategorie, entry.aktion)}</span>
                          <span className="text-[10px] text-fg-muted">{new Date(entry.zeitstempel).toLocaleString(appLocale())}</span>
                        </div>
                        {/* Der Klartext-Name liegt weiterhin AUSSCHLIESSLICH hier
                            (368g, Weg A) — der Server hat ihn nie gesehen und
                            sieht ihn nie. Ohne Namen bleibt die Art sichtbar. */}
                        {entry.detail && <p className="text-xs text-fg">{entry.detail}</p>}
                        <p className="text-[10px] text-fg-muted mt-0.5">{auditEntryActor(t, { guardian_id: entry.guardianId, aktion: entry.aktion }, groupDevices.map(d => d.child_id), childDisplayName, identity?.deviceId)}</p>
                      </div>
                    )}
                  </NewestEntries>
                )}
              </SettingsCard>
              {/* 987f (Aras 987d): Ab FSK 12 lädt nur noch das Kind SELBST seine
                  Daten herunter — der Verwalter-Export ist weg, der Server weist ihn
                  ab (child_self_verified). Das Recht geht nicht verloren, es wechselt
                  den Inhaber: das Kind holt denselben Verlauf über Wolke → „Deine
                  Daten" (gdpr-export.ts zieht ihn mit). Der Verlauf bleibt hier
                  sichtbar — lesen darf der Verwalter, herunterladen nicht mehr. */}
              {isSelfDetermined ? (
                <NoticeBox tone="info">
                  {t('settings.childExportSelfDeterminedNotice', { name: childDisplayName })}
                </NoticeBox>
              ) : (
              <button onClick={async () => {
                if (!identity) return;
                try {
                  const ts = new Date().toISOString();
                  const sig = await signData(getSigningKey(identity), childExportSignedData(activeChild.child_id, ts));
                  const params = new URLSearchParams({ requester_id: identity.deviceId });
                  const resp = await fetch(`/child-settings/export/${encodeURIComponent(activeChild.child_id)}?${params}`, {
                    headers: proofHeaders({ signature: sig, timestamp: ts }),
                  });
                  if (resp.ok) {
                    // 1375h: Dass der Verwalter die Daten seines Kindes
                    // heruntergeladen hat, gehört in dessen Verlauf — es stand
                    // bis dahin nur in der Server-Zeile, die das Kind unter
                    // Stufe 12 nie zu sehen bekam.
                    noteGuardianAction(identity, activeChild.child_id, 'export', 'art20_export', {
                      signature: sig,
                      signedTimestamp: ts,
                    });
                    const data = await resp.json();
                    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url; a.download = `datenexport-${activeChild.child_id}.json`; a.click();
                    URL.revokeObjectURL(url);
                  }
                } catch (err) { console.error('DSGVO-Export Fehler:', err); }
              }} className="w-full bg-surface-2 text-fg hover:brightness-110 font-medium py-3 rounded-2xl transition-colors flex items-center justify-center gap-2 text-sm">
                <Download size={16} aria-hidden="true" /> {t('settings.childExportGdpr')}
              </button>
              )}
            </>}
          </div>
        </div>

        {/* Aufgabe 80: Sprache wählen */}
        <CenteredDialog open={settingDialog === 'language'} onClose={() => setSettingDialog(null)} size="sm" ariaLabel={t('settings.childLanguageDialogAria')}>
          <DialogTitle className="text-lg font-bold mb-1">{t('settings.childLanguageDialogTitle')}</DialogTitle>
          <DialogDescription className="text-sm text-fg-muted mb-3">{t('settings.childLanguageDialogDesc')}</DialogDescription>
          {/* Such-Form (0.1.37): Lupe und Leeren-Kreuz kommen vom Baustein.
              Der Name stand hier fest im Code statt in der Uebersetzung. */}
          <TextField
            form="search"
            value={langQuery}
            onChange={setLangQuery}
            ariaLabel={t('settings.familyLanguageSearch')}
            placeholder={t('settings.familyLanguageSearch')}
            size="sm"
            className="mb-3"
          />
          <div className="max-h-72 overflow-y-auto -mx-1 px-1 space-y-1">
            {LANGUAGES.filter(l => l.name.toLowerCase().includes(langQuery.trim().toLowerCase()) || l.code.includes(langQuery.trim().toLowerCase())).map(l => {
              const active = childGuardianSettings.language === l.code;
              return (
                <button key={l.code}
                  onClick={() => { pushGuardianSetting('language', l.code, { language: l.code }, t('settings.childLanguageApplied', { name: l.name })); setSettingDialog(null); }}
                  aria-label={t('settings.childLanguagePickAria', { name: l.name })}
                  className={`w-full flex items-center gap-3 p-3 rounded-xl text-start min-h-[44px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${active ? 'bg-accent-soft border border-accent/40' : 'hover:bg-surface-2 border border-transparent'}`}>
                  <span className="text-2xl" aria-hidden="true">{l.flag}</span>
                  <span className="flex-1 text-sm font-medium">{l.name}</span>
                  {active && <Check size={16} className="text-accent" aria-hidden="true" />}
                </button>
              );
            })}
          </div>
        </CenteredDialog>

        {/* 478: Freigabe eines Kontakts zurückziehen — zweistufig (0.1.8, 3276). */}
        <ConfirmDialog
          open={!!revokeReleaseTarget}
          onOpenChange={(o) => { if (!o && !revokeReleaseBusy) { setRevokeReleaseTarget(null); setRevokeReleaseError(null); } }}
          title={t('settings.childRevokeDialogTitle')}
          description={t('settings.childRevokeDialogDesc', { contact: revokeReleaseTarget?.name ?? '', name: childDisplayName })}
          confirmLabel={t('settings.childRevokeDialogTitle')}
          cancelLabel={t('common.cancel')}
          variant="delete"
          finalDescription={t('settings.childRevokeFinal', { contact: revokeReleaseTarget?.name ?? '', name: childDisplayName })}
          busy={revokeReleaseBusy}
          error={revokeReleaseError}
          closeOnConfirm={false}
          onConfirm={() => { if (revokeReleaseTarget) void handleRevokeRelease(revokeReleaseTarget.deviceId); }}
        />

        {/* Aufgabe 80: Start-Bildschirm wählen */}
        <CenteredDialog open={settingDialog === 'start_screen'} onClose={() => setSettingDialog(null)} size="sm" ariaLabel={t('settings.childStartScreenDialogAria')}>
          <DialogTitle className="text-lg font-bold mb-1">{t('settings.childStartScreenDialogTitle')}</DialogTitle>
          <DialogDescription className="text-sm text-fg-muted mb-3">{t('settings.childStartScreenDialogDesc')}</DialogDescription>
          <div className="space-y-1">
            {/* 2947b: a child a guardian still sets things for is under 12 —
                „Entdecken" (18) never applies there, so it is not offered. */}
            {startScreens().filter(screen => screen !== 'discover').map(screen => {
              const active = childGuardianSettings.start_screen === screen;
              return (
                <button key={screen}
                  onClick={() => { pushGuardianSetting('start_screen', screen, { start_screen: screen }, t('settings.childStartScreenApplied', { name: startScreenLabel(t, screen) })); setSettingDialog(null); }}
                  aria-label={t('settings.childStartScreenPickAria', { name: startScreenLabel(t, screen) })}
                  className={`w-full flex items-center gap-3 p-3 rounded-xl text-start min-h-[44px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${active ? 'bg-accent-soft border border-accent/40' : 'hover:bg-surface-2 border border-transparent'}`}>
                  <span className="flex-1 text-sm font-medium">{startScreenLabel(t, screen)}</span>
                  {active && <Check size={16} className="text-accent" aria-hidden="true" />}
                </button>
              );
            })}
          </div>
        </CenteredDialog>

        {/* Aufgabe 80: Benachrichtigungen schalten */}
        <CenteredDialog open={settingDialog === 'notifications'} onClose={() => setSettingDialog(null)} size="sm" ariaLabel={t('settings.childNotifDialogAria')}>
          {/* Schließen sitzt im Kopf (0.1.8) — die Schalter greifen sofort, ein
              „Fertig" unten wäre nur ein zweiter Ausgang, der wie die Haupt-Aktion aussieht. */}
          <div className="flex items-start gap-2 mb-1">
            <DialogTitle className="flex-1 text-lg font-bold">{t('settings.childNotifDialogTitle')}</DialogTitle>
            <button
              type="button"
              onClick={() => setSettingDialog(null)}
              aria-label={t('common.close')}
              className="shrink-0 min-h-[44px] min-w-[44px] -me-2 -mt-2 flex items-center justify-center rounded-full text-fg-muted hover:bg-surface-2 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <X size={20} aria-hidden="true" />
            </button>
          </div>
          <DialogDescription className="text-sm text-fg-muted mb-3">{t('settings.childNotifDialogDesc')}</DialogDescription>
          {/* 1764: the four go out as one — from an unknown value, a single tap sends all of them as shown here. */}
          {!notifKnown && <p className="text-xs text-fg-muted mb-3">{t('settings.childNotifDialogUnknown')}</p>}
          <div className="divide-y divide-line">
            {([
              { key: 'push' as const, label: t('settings.childNotifPushTitle'), desc: t('settings.childNotifPushDesc') },
              { key: 'messages' as const, label: t('settings.childNotifMessagesTitle'), desc: t('settings.childNotifMessagesDesc') },
              { key: 'calls' as const, label: t('settings.childNotifCallsTitle'), desc: t('settings.childNotifCallsDesc') },
              { key: 'sounds' as const, label: t('settings.childNotifSoundsTitle'), desc: t('settings.childNotifSoundsDesc') },
            ]).map(item => (
              <div key={item.key} className="flex items-center justify-between gap-3 py-3">
                <div className="min-w-0"><p className="text-sm font-medium">{item.label}</p><p className="text-xs text-fg-muted">{item.desc}</p></div>
                <Toggle checked={currentNotif[item.key]} onChange={() => toggleChildNotif(item.key)} disabled={childSettingSaving} aria-label={t(currentNotif[item.key] ? 'settings.childNotifToggleOffAria' : 'settings.childNotifToggleOnAria', { label: item.label })} />
              </div>
            ))}
          </div>
        </CenteredDialog>

        {/* Aufgabe 446f: Ruhezeiten fürs Kind setzen (Kinderschutz) */}
        <CenteredDialog open={settingDialog === 'quiet_hours'} onClose={() => setSettingDialog(null)} size="md" ariaLabel={t('settings.childQuietHoursDialogAria')}>
          {/* Schließen im Kopf (0.1.8) — gesetzte Ruhezeiten sind sofort gespeichert. */}
          <div className="flex items-start gap-2 mb-1">
            <DialogTitle className="flex-1 text-lg font-bold">{t('settings.childQuietHoursDialogTitle')}</DialogTitle>
            <button
              type="button"
              onClick={() => setSettingDialog(null)}
              aria-label={t('common.close')}
              className="shrink-0 min-h-[44px] min-w-[44px] -me-2 -mt-2 flex items-center justify-center rounded-full text-fg-muted hover:bg-surface-2 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <X size={20} aria-hidden="true" />
            </button>
          </div>
          <DialogDescription className="text-sm text-fg-muted mb-3">{t('settings.childQuietHoursDialogDesc')}</DialogDescription>
          {/* 1764: quiet hours are replaced whole — say so while this device does not know them. */}
          {!quietHoursKnown && <p className="text-xs text-fg-muted mb-3">{t('settings.childQuietHoursDialogUnknown')}</p>}
          <QuietHoursEditor value={currentQuietHours} onChange={setChildQuietHours} disabled={childSettingSaving} t={t} />
        </CenteredDialog>

        {/* 469: „Sichtbarkeit"-Dialog (Online-Status des Kindes verbergen) entfernt —
            den Online-Status gibt es nicht mehr. */}

        {/* 1586: Den fremden Platz räumen — Bestätigung. Eigener Dialog neben dem
            Lösen darunter, weil es eine ANDERE Handlung ist: hier geht der andere,
            dort gehe ich. Zweistufig (0.1.8, 3276). */}
        <ConfirmDialog
          open={!!coGuardianTarget}
          onOpenChange={(o) => { if (!o && !coGuardianBusy) { setCoGuardianTarget(null); setCoGuardianError(null); } }}
          title={t('settings.coGuardianConfirmTitle')}
          description={t('settings.coGuardianConfirmDesc', {
            other: coGuardianTarget ? (resolveContactAlId(coGuardianTarget) ?? coGuardianTarget) : '',
            name: childDisplayName,
          })}
          confirmLabel={t('settings.coGuardianRemove')}
          cancelLabel={t('common.cancel')}
          variant="delete"
          finalDescription={t('settings.coGuardianFinal', {
            other: coGuardianTarget ? (resolveContactAlId(coGuardianTarget) ?? coGuardianTarget) : '',
            name: childDisplayName,
          })}
          busy={coGuardianBusy}
          confirmDisabled={!trusted}
          closeOnConfirm={false}
          error={coGuardianError}
          onConfirm={() => { if (coGuardianTarget) void handleRemoveCoGuardian(coGuardianTarget); }}
        >
          {!trusted && <p className="text-xs text-fg-muted">{t('deviceTrust.actionLockedHint')}</p>}
        </ConfirmDialog>

        {/* 417k: Verknüpfung lösen — zweistufig (0.1.8, 3276). */}
        <ConfirmDialog
          open={showUnlinkConfirm}
          onOpenChange={(o) => { if (!o && !unlinking) { setShowUnlinkConfirm(false); setUnlinkError(null); } }}
          title={t('settings.childUnlinkConfirmTitle')}
          description={t('settings.childUnlinkConfirmDesc', { name: childDisplayName })}
          confirmLabel={t('settings.childUnlinkTitle')}
          cancelLabel={t('common.cancel')}
          variant="delete"
          finalDescription={t('settings.childUnlinkFinal', { name: childDisplayName })}
          busy={unlinking}
          confirmDisabled={!trusted}
          closeOnConfirm={false}
          error={unlinkError}
          onConfirm={() => void handleUnlinkChild()}
        >
          {/* 1586: Was ZURÜCKBLEIBT, steht vor dem Knopf. Wer löst und glaubt, das
              Kind sei danach frei, hat ein falsches Ja bekommen (**P16**) — in
              Wahrheit rückt der andere auf Platz 1 nach und das Kind bleibt allein
              bei ihm. */}
          {!!coGuardians?.length && (
            <NoticeBox tone="warning">
              {t('settings.childUnlinkConfirmCoGuardian', {
                other: resolveContactAlId(coGuardians[0]) ?? coGuardians[0],
                name: childDisplayName,
              })}
            </NoticeBox>
          )}
          {!trusted && <p className="text-xs text-fg-muted">{t('deviceTrust.actionLockedHint')}</p>}
        </ConfirmDialog>

        {/* 503c: Einzelnes Gerät entfernen — zweistufig (0.1.8, 3276).
            1347k: KEIN Einzel-Zweig mehr — bei nur einem Gerät ist der Knopf
            gesperrt, dieser Dialog geht dort gar nicht auf. */}
        <ConfirmDialog
          open={!!removeDeviceTarget}
          onOpenChange={(o) => { if (!o && !removingDevice) { setRemoveDeviceTarget(null); setRemoveDeviceError(null); } }}
          title={t('settings.childDeviceRemoveConfirmTitle')}
          description={t('settings.childDeviceRemoveConfirmMulti', { device: removeDeviceTarget?.label ?? '', name: childDisplayName })}
          confirmLabel={t('settings.childDeviceRemoveAction')}
          cancelLabel={t('common.cancel')}
          variant="delete"
          finalDescription={t('settings.childDeviceRemoveFinal', { device: removeDeviceTarget?.label ?? '', name: childDisplayName })}
          busy={removingDevice}
          closeOnConfirm={false}
          error={removeDeviceError}
          onConfirm={() => { if (removeDeviceTarget) void handleRemoveDevice(removeDeviceTarget.deviceId); }}
        />
      </div>
    );
  }

  // ── Family Main View ──
  // 2943cx: the stricter of the stored level and the last server answer (D8).
  const fskLevel = loadFskLevel();
  const isFsk18 = fskLevel >= 18;

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
      <AppHeader
        title={isChildAccount ? t('settings.myVerwalter') : t('settings.familyChildren')}
        onBack={() => { onBack(); setShowAddChild(false); setChildLinkCode(null); }}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />
      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} pb-4 ${SCREEN_BODY_TOP}`}>
        <div className="space-y-4 max-w-lg mx-auto">

          {!isChildAccount && <DeviceConfirmBanner />}
          {/* Der Beglaubigungs-Hinweis stand hier und steht seit 1562 app-weit
              (`App.tsx`, neben `ProofMissingBanner`): wer diese Sicht nie
              oeffnet, erfuhr nie, dass sein Zweitgeraet sein Kind nicht
              erreicht (P14). Hier NICHT noch einmal — er wuerde doppelt
              stehen. Die Kind-Bedingung ist mit umgezogen und sitzt jetzt in
              der Komponente. */}

          {/* 1445: Ganz oben, weil hier der teuerste Verlust sitzt. Was der
              Verwalter hier einstellt oder freigibt, wird auf DIESEM Gerät
              gehalten, bis das Kind quittiert. Nimmt der Speicher die
              Warteschlange nicht an, sieht er trotzdem den neuen Stand in der
              Auswahl stehen — beim Kind kommt aber nichts an, und ein
              Kontakt-Widerruf, der still verschwindet, lässt eine Freigabe
              bestehen, die er für aufgehoben hält (**R1**, **R2**). Die Karte
              bleibt stehen, bis wieder etwas durchgeht. */}
          <StorageFailureNotice
            keys={isChildAccount ? CHILD_APPLIED_STORAGE_KEYS : FAMILY_STORAGE_KEYS}
            title={isChildAccount
              ? t('settings.childStorageFullTitle')
              : t('settings.familyStorageFullTitle')}
            fullBody={isChildAccount
              ? t('settings.childStorageFullBody')
              : t('settings.familyStorageFullBody')}
          />
          {/* 2158: Die andere Richtung — was das Kind den Verwaltern meldet.
              Die Karte darüber spricht vom Übernehmen, diese vom Aufbewahren
              bis zum Abholen; die Liste sagt, warum es zwei sind.
              live-region-ok: `isChildAccount` steht beim Öffnen fest; die
              Karte sagt ihr Erscheinen selbst an (StorageFailureNotice). */}
          {isChildAccount && (
            <StorageFailureNotice
              keys={CHILD_REPORT_STORAGE_KEYS}
              title={t('settings.childReportStorageFullTitle')}
              fullBody={t('settings.childReportStorageFullBody')}
            />
          )}

          {/* Die Familien-Erklaerung („so laeuft das Verknuepfen, so kommt das
              Kind zu seiner FSK-Stufe") stand hier als dauerhafte Box. Sie steht
              jetzt in der Anleitung; der Hilfe-Verweis unten zeigt darauf
              (0.1.12/0.1.34). */}

          {/* 1353d: Kinder, die sich mit MIR verknüpfen wollen. Bis hier jemand
              „Bestätigen" tippt, existiert die Verknüpfung nicht — kein Eintrag,
              keine FSK-Änderung. Vorher genügte der Scan des Kindes, und der
              Verwalter erfuhr es erst hinterher; sein Code trägt aber nur seine
              Geräte-Kennung, und die hat jeder Kontakt liegen. */}
          {!isChildAccount && childLinkAnswers.cards.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider px-2 flex items-center gap-2">
                <Baby size={14} className="text-icon-pink" aria-hidden="true" />
                {t('settings.childLinkRequestTitle')}
                {childLinkRequests.length > 0 && (
                  <Badge
                    form="count"
                    tone="accent"
                    count={childLinkRequests.length}
                    ariaLabel={`${t('settings.childLinkRequestTitle')}: ${childLinkRequests.length}`}
                    className="ms-1"
                  />
                )}
              </h3>
              <SettingsCard padding="none" className="divide-y divide-line">
                {childLinkAnswers.cards.map(({ key, row: req, busy, error, ended }) => {
                  const errorId = `kind-bitte-absage-${key}`;
                  // 7105: who asks, by the order of a contact request (own nickname,
                  // sent name, what is known here, AL-ID).
                  const knownName = resolveKnownContactRequestName({ deviceId: req.childId, displayName: req.childName, alId: req.childAlId });
                  const alId = resolveContactAlId(req.childId) ?? req.childAlId;
                  return (
                  <div key={key} className="p-4 space-y-3">
                    <div className="flex items-start gap-3">
                      <div className="w-10 h-10 rounded-full bg-icon-pink-solid flex items-center justify-center shrink-0">
                        <Baby size={18} className="text-white" aria-hidden="true" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="font-medium text-sm text-fg break-words">{knownName ?? t('settings.childLinkRequestFrom')}</div>
                        {/* 1101a/0.1.60: nie die rohe Geräte-Kennung — die AL-ID, sonst
                            „AL-ID unbekannt" wie an den Verwalter-Karten darunter. */}
                        {(!alId || alId !== knownName) && <div className={`text-[11px] text-fg-muted break-all ${alId ? 'font-mono' : ''}`}>{alId ?? t('profile.alIdUnknown')}</div>}
                        <div className="text-[11px] text-fg-muted mt-1">{t('settings.activityOnDate', { date: formatActivityDate(req.receivedAt) })}</div>
                      </div>
                    </div>
                    {/* 7135: a refusal that ended the request leaves nothing to answer. */}
                    {!ended && (<>
                    <NoticeBox tone="info">
                      {t('settings.childLinkRequestHint')}
                    </NoticeBox>
                    <div className="flex gap-2">
                      <Button
                        variant="primary"
                        size="sm"
                        className="flex-1"
                        disabled={busy}
                        onClick={() => void handleConfirmChildLink(req)}
                        aria-describedby={error ? errorId : undefined}
                      >
                        {busy
                          ? <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                          : <Check size={14} aria-hidden="true" />}
                        {t('settings.childLinkRequestAccept')}
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        className="flex-1"
                        disabled={busy}
                        onClick={() => void handleDeclineChildLink(req)}
                      >
                        <X size={14} aria-hidden="true" /> {t('settings.childLinkRequestReject')}
                      </Button>
                    </div>
                    </>)}
                    {/* Immer da, nur der Satz ist bedingt (0.1.64): sonst bliebe die Absage beim Erscheinen stumm. */}
                    <InlineError id={errorId}>{error}</InlineError>
                  </div>
                  );
                })}
              </SettingsCard>
            </div>
          )}

          {/* 1586: „Soll dieser Mensch zweiter Verwalter deines Kindes werden?"
              Bis 1586 wurde diese Frage NIE gestellt — ein Fremder mit dem
              entsperrten Kind-Handy kam als zweiter Verwalter durch, der echte
              Elternteil wurde nicht gefragt und erfuhr es nicht (gemessen 1586c).
              Ohne die Zustimmung hier entsteht kein zweiter Platz; der Riegel
              liegt am Server (`/child-link`), diese Karte ist der Weg dorthin. */}
          {!isChildAccount && consentAnswers.cards.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider px-2 flex items-center gap-2">
                <Users size={14} className="text-icon-pink" aria-hidden="true" />
                {t('settings.childLinkConsentTitle')}
                {consentRequests.length > 0 && (
                  <Badge
                    form="count"
                    tone="accent"
                    count={consentRequests.length}
                    ariaLabel={`${t('settings.childLinkConsentTitle')}: ${consentRequests.length}`}
                    className="ms-1"
                  />
                )}
              </h3>
              <SettingsCard padding="none" className="divide-y divide-line">
                {consentAnswers.cards.map(({ key, row: req, busy, error, ended }) => {
                  const errorId = `zweitverwalter-fehler-${key}`;
                  const name = childIdToName.get(req.childId) ?? t("menschen.unknownLabel");
                  const newParent = resolveKnownContactRequestName({ deviceId: req.newParentId, displayName: req.newParentName, alId: req.newParentAlId });
                  const newParentAlId = resolveContactAlId(req.newParentId) ?? req.newParentAlId;
                  // 7105d: who asks stands first, then what it is about — the order of the
                  // guardian inbox card below. Nobody known: the sentence leads.
                  const who = newParent ?? newParentAlId;
                  const about = t('settings.childLinkConsentFrom', { name });
                  return (
                    <div key={key} className="p-4 space-y-3">
                      <div className="flex items-start gap-3">
                        <div className="w-10 h-10 rounded-full bg-icon-pink-solid flex items-center justify-center shrink-0">
                          <Users size={18} className="text-white" aria-hidden="true" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="font-medium text-sm text-fg break-words">{who ?? about}</div>
                          {/* 1101a/0.1.60: nie die rohe Geräte-Kennung. */}
                          {(!newParentAlId || newParentAlId !== who) && <div className={`text-[11px] text-fg-muted break-all ${newParentAlId ? 'font-mono' : ''}`}>{newParentAlId ?? t('profile.alIdUnknown')}</div>}
                          {who && <div className="text-xs text-accent mt-1 break-words">{about}</div>}
                          <div className="text-[11px] text-fg-muted mt-1">{t('settings.activityOnDate', { date: formatActivityDate(req.receivedAt) })}</div>
                        </div>
                      </div>
                      {/* 7135: a refusal that ended the request leaves nothing to answer. */}
                      {!ended && (<>
                      <NoticeBox tone="warning">
                        {t('settings.childLinkConsentHint', { name })}
                      </NoticeBox>
                      <div className="flex gap-2">
                        <Button
                          variant="primary"
                          size="sm"
                          className="flex-1"
                          disabled={busy}
                          onClick={() => void handleConsent(req, true)}
                          aria-describedby={error ? errorId : undefined}
                        >
                          {busy
                            ? <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                            : <Check size={14} aria-hidden="true" />}
                          {t('settings.childLinkConsentAccept')}
                        </Button>
                        <Button
                          variant="secondary"
                          size="sm"
                          className="flex-1"
                          disabled={busy}
                          onClick={() => void handleConsent(req, false)}
                        >
                          <X size={14} aria-hidden="true" /> {t('settings.childLinkConsentReject')}
                        </Button>
                      </div>
                      </>)}
                      {/* Immer da, nur der Satz ist bedingt (0.1.64): sonst bliebe die Absage beim Erscheinen stumm. */}
                      <InlineError id={errorId}>{error}</InlineError>
                    </div>
                  );
                })}
              </SettingsCard>
            </div>
          )}

          {!isChildAccount && pendingRequests.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider px-2 flex items-center gap-2">
                <Inbox size={14} className="text-icon-pink" />
                {t('settings.parentInboxTitle')}
                {/* Zahl-Blase → Schildchen, Form `count` (0.1.39): der Stand steht
                    jetzt auch in Worten da, sonst trug ihn allein die Zahl neben
                    einer Ueberschrift. */}
                {offeneBitten(pendingRequests) > 0 && (
                  <Badge
                    form="count"
                    tone="accent"
                    count={offeneBitten(pendingRequests)}
                    ariaLabel={`${t('settings.parentInboxTitle')}: ${offeneBitten(pendingRequests)}`}
                    className="ms-1"
                  />
                )}
              </h3>
              <SettingsCard padding="none" className="divide-y divide-line">
                {pendingRequests.map((req) => {
                  const childName = childIdToName.get(req.childId) ?? t("menschen.unknownLabel");
                  // 1714bt (Fall C): Der Name laeuft durch dieselbe Kette wie
                  // ueberall sonst (Aras 363z: eigener Spitzname -> Name des
                  // Kontakts -> lokal Bekanntes -> AL-ID). Vorher stand hier der
                  // ROHE Leitungs-Name, und wo der leer ankam, setzte das Anlegen
                  // die Geraete-Kennung ein — bei einem frisch angelegten Konto
                  // der Normalfall, denn `createSharePayload` leert den Namen
                  // absichtlich (711/Forgejo #59), damit ihn niemand als Namen
                  // speichert. Die Kennung ist seit 1101a nirgends ein Name.
                  // Ist gar nichts bekannt, steht „Unbekannt" da und im Kreis ein
                  // Fragezeichen statt dessen erstem Buchstaben — „U" liesse den
                  // Platzhalter wie einen Namen aussehen. Was die Zeilen
                  // auseinanderhaelt, ist nicht der Name: beide Knoepfe sitzen IN
                  // der Zeile, dazu Kind, Art, Vorschau und Datum.
                  const knownName = resolveKnownContactRequestName({ deviceId: req.fromDeviceId, displayName: req.fromDisplayName, alId: req.fromAlId });
                  const initial = knownName ? knownName[0].toUpperCase() : '?';
                  // 987a: Ab FSK 12 entscheidet das Kind selbst über seine Kontakte.
                  // Ab 12 kommen Anfragen gar nicht mehr hierher (2943ah/2943ai);
                  // eine ältere, die noch liegt, kann der Verwalter nicht mehr
                  // durchreichen — der
                  // Server lehnt die Freigabe ab. Statt eines Knopfes, der ins Leere
                  // liefe, steht hier der Grund. 7066: the notice does not say how the
                  // child gets to the person — the asker's app repeats the request, and
                  // from 12 the server lets it through to the child itself.
                  // Kontoweit gemessen wie in der Kind-Detailansicht: FSK gehört dem
                  // MENSCHEN, nicht dem Gerät (Aufgabe 36). Eine noch nicht
                  // nachgezogene Zeile eines Zweitgeräts darf hier nicht dazu führen,
                  // dass „Annehmen" wieder auftaucht — der Server lehnte es ohnehin ab.
                  const reqGroupId = linkedChildren.find(c => c.child_id === req.childId)?.group_id ?? req.childId;
                  const childSelfDetermined = linkedChildren
                    .filter(c => (c.group_id ?? c.child_id) === reqGroupId)
                    .some(c => isSelfDeterminedLevel(c.fsk_stufe ?? 0));
                  return (
                    <div key={req.id} className="p-4 space-y-3">
                      <div className="flex items-start gap-3">
                        <div className="w-10 h-10 rounded-full bg-icon-blue-solid flex items-center justify-center text-white font-bold text-sm shrink-0">{initial}</div>
                        <div className="flex-1 min-w-0">
                          <ChildRequestPerson req={req} />
                          <ParentInboxReason req={req} childName={childName} />
                          {req.preview && <div className="text-xs text-fg-muted mt-1 truncate italic">„{req.preview}"</div>}
                          <div className="text-[11px] text-fg-muted mt-1">{t('settings.activityOnDate', { date: formatActivityDate(req.receivedAt) })}</div>
                        </div>
                      </div>
                      {/* Annehmen ist die Haupt-Aktion der Anfrage, Ablehnen die
                          Gegenwahl daneben (0.1.7) — beide aus dem Knopf-Baustein,
                          vorher die Flächen von Hand. */}
                      {/* 2958lw (0.1.88): answered — the buttons give way to the
                          state line, as on the other request cards; the card goes
                          with the child's receipt. */}
                      {req.answeredAt ? (
                        <AnswerMark childId={req.childId} deliveryKey={contactDeliveryKey(req.fromDeviceId)} />
                      ) : childSelfDetermined ? (
                        <>
                          <NoticeBox tone="info">
                            {t('settings.parentInboxSelfDetermined', { name: childName })}
                          </NoticeBox>
                          <Button variant="secondary" size="sm" block onClick={() => handleRejectRequest(req)}>
                            <X size={14} aria-hidden="true" /> {t('settings.parentInboxDismiss')}
                          </Button>
                        </>
                      ) : (
                      <div className="flex gap-2">
                        {/* 2822y: Annehmen ist eine Verwalter-Freigabe — der Server nimmt sie
                            nur von einem bestätigten Gerät (device_not_verified). Gesperrt mit
                            dem Grund, statt als Zustell-Fehler zu scheitern. */}
                        <Button variant="primary" size="sm" className="flex-1" onClick={() => void handleAcceptRequest(req)}
                          disabled={!trusted}
                          aria-describedby={!trusted ? `inbox-gesperrt-${req.id}` : inboxError?.id === req.id ? `inbox-absage-${req.id}` : undefined}>
                          <Check size={14} aria-hidden="true" /> {t('settings.parentInboxAccept')}
                        </Button>
                        <Button variant="secondary" size="sm" className="flex-1" onClick={() => handleRejectRequest(req)}>
                          <X size={14} aria-hidden="true" /> {t('settings.parentInboxReject')}
                        </Button>
                      </div>
                      )}
                      {!childSelfDetermined && !req.answeredAt && <FreigabeGesperrt id={`inbox-gesperrt-${req.id}`} trusted={trusted} t={t} />}
                      <InlineError id={`inbox-absage-${req.id}`}>{inboxError?.id === req.id ? inboxError.text : null}</InlineError>
                    </div>
                  );
                })}
              </SettingsCard>
              <p className="text-[11px] text-fg-muted px-2 leading-relaxed">{t('settings.parentInboxHint')}</p>
            </div>
          )}

          {/* 1129a: Beitritts-Bitten eines Kindes — unter FSK 12 jede, ab 12
              die um ein Haus über seiner Stufe (2945ak). Annehmen voll, Ablehnen
              als Gegenwahl daneben (0.1.7). */}
          {!isChildAccount && pendingSpaceJoinRequests.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider px-2 flex items-center gap-2">
                <Layers size={14} className="text-icon-pink" aria-hidden="true" />
                {t('settings.spaceJoinRequestTitle')}
                {offeneBitten(pendingSpaceJoinRequests) > 0 && (
                  <Badge
                    form="count"
                    tone="accent"
                    count={offeneBitten(pendingSpaceJoinRequests)}
                    ariaLabel={`${t('settings.spaceJoinRequestTitle')}: ${offeneBitten(pendingSpaceJoinRequests)}`}
                    className="ms-1"
                  />
                )}
              </h3>
              <SettingsCard padding="none" className="divide-y divide-line">
                {pendingSpaceJoinRequests.map((req) => {
                  const childName = childIdToName.get(req.childId) ?? t("menschen.unknownLabel");
                  const houseLabel = req.spaceName || t('settings.spaceJoinRequestHouseFallback');
                  return (
                    <div key={req.id} className="p-4 space-y-3">
                      <div className="flex items-start gap-3">
                        <div className="w-10 h-10 rounded-full bg-icon-violet-solid flex items-center justify-center text-white shrink-0" aria-hidden="true">
                          <Layers size={18} />
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="font-medium text-sm text-fg truncate">{houseLabel}</div>
                          <div className="text-xs text-accent mt-1">{t('settings.spaceJoinRequestAttempt', { name: childName })}</div>
                          {/* 2945ao: the guardian decides, so he sees that the house
                              lies above the child's level. A plain line in the date
                              line's form, no warning tone: saying yes is allowed
                              (Aras 2943af). The flag comes from the child's device
                              (server `needsGuardian`); it only informs — the server
                              decides the level itself. */}
                          {req.aboveLevel && (
                            <div className="text-[11px] text-fg-muted mt-1">{t('settings.spaceJoinRequestAboveLevel', { name: childName })}</div>
                          )}
                          <div className="text-[11px] text-fg-muted mt-1">{t('settings.activityOnDate', { date: formatActivityDate(req.requestedAt) })}</div>
                        </div>
                      </div>
                      {/* 1979e (0.1.88): Beantwortet — die zwei Knöpfe weichen der
                          Zustands-Zeile, denn es gibt nichts mehr zu drücken. Die Karte
                          selbst bleibt mit Titel, Datum und Namen des Kindes stehen und
                          geht erst, wenn die Quittung kommt. */}
                      {req.answeredAt
                        ? <AnswerMark childId={req.childId} deliveryKey={spaceJoinDeliveryKey(req.spaceId)} />
                        : <><div className="flex gap-2">
                          <Button
                            variant="primary"
                            size="sm"
                            className="flex-1"
                            onClick={() => void handleAcceptSpaceJoinRequest(req)}
                            disabled={!trusted}
                            aria-describedby={!trusted ? `inbox-gesperrt-${req.id}` : inboxError?.id === req.id ? `inbox-absage-${req.id}` : undefined}
                          >
                            <Check size={14} aria-hidden="true" /> {t('settings.parentInboxAccept')}
                          </Button>
                          <Button variant="secondary" size="sm" className="flex-1" onClick={() => handleRejectSpaceJoinRequest(req)}>
                            <X size={14} aria-hidden="true" /> {t('settings.parentInboxReject')}
                          </Button>
                        </div><FreigabeGesperrt id={`inbox-gesperrt-${req.id}`} trusted={trusted} t={t} /></>}
                      {/* Immer da, nur der Satz ist bedingt (0.1.64): sonst bliebe die Absage beim Erscheinen stumm. */}
                      <InlineError id={`inbox-absage-${req.id}`}>{inboxError?.id === req.id ? inboxError.text : null}</InlineError>
                    </div>
                  );
                })}
              </SettingsCard>
              <p className="text-[11px] text-fg-muted px-2 leading-relaxed">{t('settings.spaceJoinRequestHint')}</p>
            </div>
          )}

          {/* 1730: Gruppen-Einladungen an ein Kind unter 12. Dieselbe Karte
              wie die Haus-Bitte darüber — Annehmen voll, Ablehnen als
              Gegenwahl daneben (0.1.7). Die Mitglieder stehen dabei: wer
              zustimmt, muss wissen, zu wem sein Kind kommt. */}
          {!isChildAccount && pendingGroupJoinRequests.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider px-2 flex items-center gap-2">
                <Users size={14} className="text-icon-pink" aria-hidden="true" />
                {t('settings.groupJoinRequestTitle')}
                {offeneBitten(pendingGroupJoinRequests) > 0 && (
                  <Badge
                    form="count"
                    tone="accent"
                    count={offeneBitten(pendingGroupJoinRequests)}
                    ariaLabel={`${t('settings.groupJoinRequestTitle')}: ${offeneBitten(pendingGroupJoinRequests)}`}
                    className="ms-1"
                  />
                )}
              </h3>
              <SettingsCard padding="none" className="divide-y divide-line">
                {pendingGroupJoinRequests.map((req) => {
                  const childName = childIdToName.get(req.childId) ?? t("menschen.unknownLabel");
                  const groupLabel = req.groupName || t('settings.groupJoinRequestGroupFallback');
                  const inviterName = resolveKnownContactRequestName({ deviceId: req.inviterId, displayName: req.inviterName })
                    ?? t('menschen.unknownLabel');
                  const memberNames = req.members
                    .map((m) => resolveKnownContactRequestName({ deviceId: m.deviceId, displayName: m.displayName }) ?? t('menschen.unknownLabel'))
                    .join(', ');
                  const notListed = req.memberCount - req.members.length;
                  return (
                    <div key={req.id} className="p-4 space-y-3">
                      <div className="flex items-start gap-3">
                        <div className="w-10 h-10 rounded-full bg-icon-blue-solid flex items-center justify-center text-white shrink-0" aria-hidden="true">
                          <Users size={18} />
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="font-medium text-sm text-fg truncate">{groupLabel}</div>
                          <div className="text-xs text-accent mt-1">{t('settings.groupJoinRequestAttempt', { inviter: inviterName, name: childName })}</div>
                          {memberNames && (
                            <div className="text-xs text-fg-muted mt-1">
                              {notListed > 0
                                ? t('settings.groupJoinRequestMembersMore', { names: memberNames, count: notListed })
                                : t('settings.groupJoinRequestMembers', { names: memberNames })}
                            </div>
                          )}
                          <div className="text-[11px] text-fg-muted mt-1">{t('settings.activityOnDate', { date: formatActivityDate(req.requestedAt) })}</div>
                        </div>
                      </div>
                      {/* 1979e (0.1.88): Beantwortet — die zwei Knöpfe weichen der
                          Zustands-Zeile, denn es gibt nichts mehr zu drücken. Die Karte
                          selbst bleibt mit Titel, Datum und Namen des Kindes stehen und
                          geht erst, wenn die Quittung kommt. */}
                      {req.answeredAt
                        ? <AnswerMark childId={req.childId} deliveryKey={groupJoinDeliveryKey(req.groupId)} />
                        : <div className="flex gap-2">
                          <Button
                            variant="primary"
                            size="sm"
                            className="flex-1"
                            onClick={() => void handleAcceptGroupJoinRequest(req)}
                            aria-describedby={inboxError?.id === req.id ? `inbox-absage-${req.id}` : undefined}
                          >
                            <Check size={14} aria-hidden="true" /> {t('settings.parentInboxAccept')}
                          </Button>
                          <Button variant="secondary" size="sm" className="flex-1" onClick={() => handleRejectGroupJoinRequest(req)}>
                            <X size={14} aria-hidden="true" /> {t('settings.parentInboxReject')}
                          </Button>
                        </div>}
                      {/* Immer da, nur der Satz ist bedingt (0.1.64): sonst bliebe die Absage beim Erscheinen stumm. */}
                      <InlineError id={`inbox-absage-${req.id}`}>{inboxError?.id === req.id ? inboxError.text : null}</InlineError>
                    </div>
                  );
                })}
              </SettingsCard>
              <p className="text-[11px] text-fg-muted px-2 leading-relaxed">{t('settings.groupJoinRequestHint')}</p>
            </div>
          )}

          {/* 4175 (Blatt Termin-Verwalter-4175, 0.1.88): Termin-Einladungen an ein
              Kind unter 12 — derselbe Rahmen wie die Gruppen-Einladungen darüber. */}
          {!isChildAccount && pendingCalendarInviteRequests.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider px-2 flex items-center gap-2">
                <Calendar size={14} className="text-icon-pink" aria-hidden="true" />
                {t('settings.calendarInviteRequestTitle')}
                {offeneBitten(pendingCalendarInviteRequests) > 0 && (
                  <Badge
                    form="count"
                    tone="accent"
                    count={offeneBitten(pendingCalendarInviteRequests)}
                    ariaLabel={`${t('settings.calendarInviteRequestTitle')}: ${offeneBitten(pendingCalendarInviteRequests)}`}
                    className="ms-1"
                  />
                )}
              </h3>
              <SettingsCard padding="none" className="divide-y divide-line">
                {pendingCalendarInviteRequests.map((req) => {
                  const childName = childIdToName.get(req.childId) ?? t("menschen.unknownLabel");
                  const inviterName = resolveKnownContactRequestName({ deviceId: req.inviterId, displayName: req.inviterName });
                  return (
                    <div key={req.id} className="p-4 space-y-3">
                      <div className="flex items-start gap-3">
                        <div className="w-10 h-10 rounded-full bg-icon-green-solid flex items-center justify-center text-white shrink-0" aria-hidden="true">
                          <Calendar size={18} />
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="font-medium text-sm text-fg truncate">{req.title || t('calendar.form.untitled')}</div>
                          <div className="text-xs text-accent mt-1">
                            {inviterName
                              ? t('settings.calendarInviteRequestAttempt', { inviter: inviterName, name: childName })
                              : t('settings.calendarInviteRequestAttemptUnknown', { name: childName })}
                          </div>
                          <div className="text-xs text-fg-muted mt-1">{calendarInviteWhen(req, t('calendar.allDay'))}</div>
                          {req.address && <div className="text-xs text-fg-muted mt-1">📍 {req.address}</div>}
                          {req.groupName && (
                            <div className="text-xs text-fg-muted mt-1">{t('settings.calendarInviteRequestGroup', { group: req.groupName })}</div>
                          )}
                        </div>
                      </div>
                      {req.answeredAt
                        ? <AnswerMark childId={req.childId} deliveryKey={calendarInviteDeliveryKey(req.eventId)} />
                        : <div className="flex gap-2">
                          <Button
                            variant="primary"
                            size="sm"
                            className="flex-1"
                            onClick={() => void handleAcceptCalendarInviteRequest(req)}
                            aria-describedby={inboxError?.id === req.id ? `inbox-absage-${req.id}` : undefined}
                          >
                            <Check size={14} aria-hidden="true" /> {t('settings.parentInboxAccept')}
                          </Button>
                          <Button variant="secondary" size="sm" className="flex-1" onClick={() => handleRejectCalendarInviteRequest(req)}>
                            <X size={14} aria-hidden="true" /> {t('settings.parentInboxReject')}
                          </Button>
                        </div>}
                      <InlineError id={`inbox-absage-${req.id}`}>{inboxError?.id === req.id ? inboxError.text : null}</InlineError>
                    </div>
                  );
                })}
              </SettingsCard>
              <p className="text-[11px] text-fg-muted px-2 leading-relaxed">{t('settings.calendarInviteRequestHint')}</p>
            </div>
          )}

          {/* 1951b: Neue Geräte der Kinder unter 12 — erst nach dem Ja gehören sie dazu. */}
          {!isChildAccount && (
            <ChildDeviceHoldsSection t={t} childName={(id) => childIdToName.get(id) ?? t("menschen.unknownLabel")} />
          )}

          {/* 1730o: Gruppen, die ein Kind unter 12 anlegen möchte. Dieselbe
              Karte wie die Einladung darüber. Alle Mitglieder stehen da, nicht
              eine gekürzte Liste — das Ja gilt genau für diese Menschen. */}
          {!isChildAccount && pendingGroupCreateRequests.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider px-2 flex items-center gap-2">
                <Users size={14} className="text-icon-pink" aria-hidden="true" />
                {t('settings.groupCreateRequestTitle')}
                {offeneBitten(pendingGroupCreateRequests) > 0 && (
                  <Badge
                    form="count"
                    tone="accent"
                    count={offeneBitten(pendingGroupCreateRequests)}
                    ariaLabel={`${t('settings.groupCreateRequestTitle')}: ${offeneBitten(pendingGroupCreateRequests)}`}
                    className="ms-1"
                  />
                )}
              </h3>
              <SettingsCard padding="none" className="divide-y divide-line">
                {pendingGroupCreateRequests.map((req) => {
                  const childName = childIdToName.get(req.childId) ?? t("menschen.unknownLabel");
                  const memberNames = req.members
                    .map((m) => resolveKnownContactRequestName({ deviceId: m.deviceId, displayName: m.displayName }) ?? t('menschen.unknownLabel'))
                    .join(', ');
                  return (
                    <div key={req.id} className="p-4 space-y-3">
                      <div className="flex items-start gap-3">
                        <div className="w-10 h-10 rounded-full bg-icon-blue-solid flex items-center justify-center text-white shrink-0" aria-hidden="true">
                          <Users size={18} />
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="font-medium text-sm text-fg truncate">{req.groupName}</div>
                          <div className="text-xs text-accent mt-1">{t('settings.groupCreateRequestAttempt', { name: childName })}</div>
                          <div className="text-xs text-fg-muted mt-1">
                            {memberNames
                              ? t('settings.groupJoinRequestMembers', { names: memberNames })
                              : t('settings.groupCreateRequestNoMembers')}
                          </div>
                          <div className="text-[11px] text-fg-muted mt-1">{t('settings.activityOnDate', { date: formatActivityDate(req.requestedAt) })}</div>
                        </div>
                      </div>
                      {/* 1979e (0.1.88): Beantwortet — die zwei Knöpfe weichen der
                          Zustands-Zeile, denn es gibt nichts mehr zu drücken. Die Karte
                          selbst bleibt mit Titel, Datum und Namen des Kindes stehen und
                          geht erst, wenn die Quittung kommt. */}
                      {req.answeredAt
                        ? <AnswerMark childId={req.childId} deliveryKey={groupCreateDeliveryKey(req.requestId)} />
                        : <div className="flex gap-2">
                          <Button
                            variant="primary"
                            size="sm"
                            className="flex-1"
                            onClick={() => void handleAcceptGroupCreateRequest(req)}
                            aria-describedby={inboxError?.id === req.id ? `inbox-absage-${req.id}` : undefined}
                          >
                            <Check size={14} aria-hidden="true" /> {t('settings.parentInboxAccept')}
                          </Button>
                          <Button variant="secondary" size="sm" className="flex-1" onClick={() => handleRejectGroupCreateRequest(req)}>
                            <X size={14} aria-hidden="true" /> {t('settings.parentInboxReject')}
                          </Button>
                        </div>}
                      {/* Immer da, nur der Satz ist bedingt (0.1.64): sonst bliebe die Absage beim Erscheinen stumm. */}
                      <InlineError id={`inbox-absage-${req.id}`}>{inboxError?.id === req.id ? inboxError.text : null}</InlineError>
                    </div>
                  );
                })}
              </SettingsCard>
              <p className="text-[11px] text-fg-muted px-2 leading-relaxed">{t('settings.groupCreateRequestHint')}</p>
            </div>
          )}

          {!isChildAccount && cloudLog.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider px-2 flex items-center gap-2">
                <Cloud size={14} className="text-icon-pink" aria-hidden="true" />
                {t('settings.childCloudLogTitle')}
                                <Badge
                  form="count"
                  tone="accent"
                  count={cloudLog.length}
                  ariaLabel={`${t('settings.childCloudLogTitle')}: ${cloudLog.length}`}
                  className="ms-1"
                />
              </h3>
              <SettingsCard padding="none" className="divide-y divide-line">
                {cloudLog.map((n) => {
                  // 1101a: Platzhalter statt roher Kind-ID (wie in den anderen
                  // Protokoll-Listen darüber) — die Geräte-ID gehört in keine Oberfläche.
                  const childName = childIdToName.get(n.childId) ?? t("menschen.unknownLabel");
                  const serviceLabel = n.label || t('settings.childCloudLogServiceFallback');
                  return (
                    <div key={n.id} className="p-4 flex items-start gap-3">
                      <div className="w-10 h-10 rounded-full bg-icon-blue-solid flex items-center justify-center text-white shrink-0" aria-hidden="true">
                        <Cloud size={18} />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="font-medium text-sm text-fg truncate">{serviceLabel}</div>
                        <div className="text-xs mt-1 text-accent">
                          {t('settings.childCloudLogAdded', { child: childName })}
                        </div>
                        <div className="text-[11px] text-fg-muted mt-0.5">{t('settings.activityOnDate', { date: formatActivityDate(n.noticedAt) })}</div>
                      </div>
                      <button
                        onClick={() => removeChildCloudNotice(n.id)}
                        aria-label={t('settings.childCloudLogDismiss')}
                        className="shrink-0 w-11 h-11 -me-2 -mt-1 flex items-center justify-center text-fg-muted hover:text-fg rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent transition-colors"
                      >
                        <X size={16} aria-hidden="true" />
                      </button>
                    </div>
                  );
                })}
              </SettingsCard>
              <p className="text-[11px] text-fg-muted px-2 leading-relaxed">{t('settings.childCloudLogHint')}</p>
            </div>
          )}

          {!isChildAccount && (
            <div className="space-y-2">
              <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider px-2">{t('settings.linkedChildren')}</h3>
              {linkedChildren.length === 0 ? (
                <SettingsCard padding="xl" className="text-center">
                  <Baby size={40} className="text-fg-muted mx-auto mb-3" />
                  <p className="text-sm text-fg-muted">{t('settings.noChildren')}</p>
                </SettingsCard>
              ) : (
                <SettingsCard padding="none">
                  {/* 503c: Geräte desselben Kindes (gleiche group_id) zu EINER Zeile
                      bündeln — sonst erschien ein Kind mit zwei Geräten doppelt. */}
                  {(() => {
                    const groups = new Map<string, LinkedChild[]>();
                    for (const c of linkedChildren) {
                      const gid = c.group_id ?? c.child_id;
                      const arr = groups.get(gid);
                      if (arr) arr.push(c); else groups.set(gid, [c]);
                    }
                    return [...groups.entries()].map(([gid, devices]) => {
                      const rep = devices.find(d => d.child_id === gid) ?? devices[0];
                      // 1187: die Kaskade endete auf der rohen Kind-Kennung, und
                      // `displayName` kann selbst eine sein. Ende ist jetzt der
                      // Platzhalter; das Initial kommt vom angezeigten Namen
                      // statt vom ersten Zeichen der Kennung.
                      const repStored = rep.displayName && !isDeviceId(rep.displayName) ? rep.displayName : '';
                      const name = [rep.firstName, rep.lastName].filter(Boolean).join(' ') || repStored || rep.al_id || t("menschen.unknownLabel");
                      const initial = (rep.firstName?.[0] || name[0] || '?').toUpperCase();
                      const fsk = Math.max(...devices.map(d => d.fsk_stufe ?? 0));
                      return (
                        <button key={gid} onClick={() => setSelectedChild(rep.child_id)} className="w-full p-4 border-b border-line last:border-0 flex items-center justify-between hover:bg-surface-2 transition-colors text-start">
                          <div className="flex items-center gap-3">
                            <div className="w-10 h-10 rounded-full bg-icon-pink-solid flex items-center justify-center text-white font-bold text-sm">{initial}</div>
                            <div><div className="font-medium">{name}</div><div className="text-xs text-fg-muted">FSK {fsk} — {t('settings.childFskProtected')}{devices.length > 1 ? ` · ${t('settings.childDeviceCount', { n: devices.length })}` : ''}</div></div>
                          </div>
                          <ChevronRight size={20} className="text-fg-muted rtl-mirror" />
                        </button>
                      );
                    });
                  })()}
                </SettingsCard>
              )}
            </div>
          )}

          {/* 987h (Aras 987k): „Wenn ein Kind kein Bock auf Elternteil hat, kann er
              ihn entfernen." Ab Altersfreigabe 12 kann das Kind einen Verwalter
              allein entfernen — ohne dessen Zustimmung, serverseitig durchgesetzt
              (/child-settings/remove-guardian). Auch der LETZTE darf gehen: das
              Konto bleibt bestehen und läuft normal weiter, es ist von Grund auf
              sicher eingestellt (Aras 987l). Umgekehrt darf der Verwalter sich
              jederzeit selbst herausnehmen, in jedem Alter — dort steht bewusst
              kein Riegel. */}
          {isChildAccount && guardianNames.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider px-2">{t('settings.myVerwalter')}</h3>
              <SettingsCard padding="none" className="divide-y divide-line">
                {guardianNames.map(v => {
                  // 3212e (0.1.91): the names come from the server; a guardian this
                  // device holds no witnessed anchor for is missing here — the Kreis
                  // card says so, and this row says the same instead of „Verwalter".
                  const role = heldGuardians.has(v.id) ? t('settings.guardianRole') : t('settings.guardianMissingHere');
                  return childSelfDetermined ? (
                    <ActionRow
                      key={v.id}
                      icon={<UserMinus size={16} aria-hidden="true" />}
                      iconTone="danger"
                      title={v.name}
                      subtitle={role}
                      actionLabel={t('settings.childRemoveGuardianAction')}
                      actionAriaLabel={t('settings.childRemoveGuardianAria', { name: v.name })}
                      actionVariant="danger"
                      onAction={() => setRemoveGuardianTarget({ id: v.id, name: v.name })}
                    />
                  ) : (
                    <div key={v.id} className="p-4 flex items-center gap-3">
                      <div className="w-10 h-10 rounded-full bg-icon-blue-solid flex items-center justify-center text-white font-bold text-sm">{(v.name[0] || '?').toUpperCase()}</div>
                      <div><div className="font-medium">{v.name}</div><div className="text-xs text-fg-muted">{role}</div></div>
                    </div>
                  );
                })}
              </SettingsCard>
              {childSelfDetermined && (
                <p className="text-[11px] text-fg-muted px-2 leading-relaxed">{t('settings.childRemoveGuardianHint')}</p>
              )}
            </div>
          )}

          {/* 987b: Der Schalter „Verwalter-Einstellungen erlauben" (ab FSK 16) ist
              ERSATZLOS weg — samt Server-Feld und Endpunkt. Ab FSK 12 wirkt ohnehin
              keine Verwalter-Einstellung mehr, er wäre also immer aus gewesen: ein
              zweiter Schalter für dieselbe Aussage, der nur den Eindruck erweckte,
              es gäbe noch etwas zu erlauben. */}

          {/* 1375h: DER VERLAUF DES KINDES — ab Stufe 6 statt erst ab 12.
              Vorher hing hier `(loadFsk()?.level ?? 6) >= 12`, weil der Server
              ihn dem Kind erst ab 12 herausgab. Genau die Jahre, in denen ein
              Verwalter überhaupt etwas einstellen darf, sah das Kind also
              nichts. Jetzt liegt der Verlauf auf diesem Gerät: sofort da, ohne
              Netz, dauerhaft, und kein Verwalter kann ihn löschen. */}
          {isChildAccount && identity && (
            <div className="space-y-2">
              <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider px-2">{t('settings.childAuditTitle')}</h3>
              <SettingsCard>
                {/* Kein „anzeigen"-Knopf und kein Ladezustand mehr: es gibt
                    nichts zu holen. Der Leerfall bleibt benannt — wer nichts
                    sieht, soll wissen, dass nichts da ist, statt zu rätseln. */}
                {ownAuditLog.length === 0 ? (
                  <p className="text-center text-fg-muted text-sm">{t('settings.childAuditEmpty')}</p>
                ) : (
                  <NewestEntries entries={ownAuditLog} t={t}>
                    {entry => (
                      <div key={entry.id} className="py-2">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-medium text-accent">{auditEntryLabel(t, entry.kategorie, entry.aktion)}</span>
                          <span className="text-[10px] text-fg-muted">{new Date(entry.zeitstempel).toLocaleString(appLocale())}</span>
                        </div>
                      </div>
                    )}
                  </NewestEntries>
                )}
                {/* 1375r: Der Verlauf sagt selbst, dass er nicht lückenlos sein
                    MUSS. Ein Rest bleibt trotz Umhängen: Wurde ein Gerät
                    ersetzt und der Verwalter hat die Notizen noch nicht neu
                    gebunden (oder tut es nie), fehlt hier etwas — und das Kind
                    kann das von sich aus nicht wissen, die Kenntnis darüber
                    liegt auf dem Verwalter-Gerät. Ein Verlauf, der lückenlos
                    AUSSIEHT und es nicht ist, ist schlimmer als einer, der
                    seine Grenze nennt (**P14**). Steht immer da, nicht nur im
                    Verdachtsfall: „manchmal" wäre selbst schon eine Auskunft
                    darüber, was der Verwalter gerade tut. */}
                <p className="mt-3 text-[10px] text-fg-muted leading-relaxed">{t('settings.childAuditMaybeIncomplete')}</p>
              </SettingsCard>
            </div>
          )}

          {/* 1057m: Unter FSK 18 gibt es den Knopf GAR NICHT. Vorher stand er
              grau da und erklärte beim Klick „Nur verifizierte Erwachsene (FSK 18)
              können Kinder hinzufügen" — der gesperrte Knopf UND die
              Alters-Begründung, beides schließt Katalog-Regel 1 aus.

              Die GERÄTE-Bestätigung (`trusted`) bleibt dagegen als grauer Knopf
              mit Erklärung: das ist keine Altersgrenze, sondern ein Zustand, den
              der Mensch selbst auflösen kann — da IST der Hinweis die Hilfe. */}
          {!isChildAccount && isFsk18 && (!showAddChild ? (
            <>
            <Button
              variant={trusted ? "primary" : "secondary"}
              size="lg"
              block
              className={trusted ? undefined : "text-fg-muted border border-line cursor-not-allowed"}
              onClick={() => {
                // 1057m: Unter FSK 18 wird der Knopf gar nicht erst gerendert
                // (siehe Bedingung um diesen Block). Der Zweig bleibt als
                // Verteidigung stehen, aber ohne Alters-Begründung im Text —
                // die gehört in keinen Nutzer-Text (Katalog-Regel 1).
                if (!isFsk18) return;
                // 593a: Kind verknüpfen ist eine kritische Aktion — Gerät erst bestätigen.
                if (!trusted) {
                  setAddChildError(t('deviceTrust.actionLockedHint'));
                  return;
                }
                setAddChildError(null);
                handleGenerateQR();
              }}
              aria-disabled={!trusted}
              aria-describedby={addChildError ? "kind-hinzufuegen-absage" : undefined}
            >
              <QrCode size={20} aria-hidden="true" /> {t('settings.addChild')}
            </Button>
            {/* Immer da, nur der Satz ist bedingt (0.1.64): sonst bliebe die Absage beim Erscheinen stumm. */}
            <InlineError id="kind-hinzufuegen-absage">{addChildError}</InlineError>
            </>
          ) : (
            <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}>
              <SettingsCard padding="lg" className="space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-bold text-lg">{t('settings.addChild')}</h3>
                <button onClick={() => { setShowAddChild(false); setChildLinkCode(null); setChildLinkCodeUnstored(false); }} aria-label={t('common.close')} className="p-1 text-fg-muted hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"><X size={20} aria-hidden="true" /></button>
              </div>
              {/* 1589 (Aras, Support #122): Der FSK-Hinweis stand hier und ist weg
                  — „ist nicht nötig, der kann weg". Kein **P14**-Verlust: auf
                  diesem Blatt wird nichts abgelehnt, die Absage samt Auflöser
                  steht weiter dort, wo abgelehnt wird (`childFskGuardianSetsHint`,
                  `childFskLimitHint`). An seinen Platz und in seine Deutlichkeit
                  rückt die Anleitung, die vorher klein und grau unter dem Code
                  stand: was der Verwalter hier braucht, ist nicht die Stufe,
                  sondern was sein Kind jetzt tun soll. */}
              <NoticeBox tone="accent">
                {t('settings.addChildScanInstruction')}
              </NoticeBox>
              {/* 1589: Eine eingetroffene Bitte steht AUCH hier — dort, wo der
                  Verwalter gerade hinsieht. Die Karte zum Bestätigen liegt weit
                  oben auf derselben Seite, hinter sechs weiteren Abschnitten;
                  wer den QR hinhält und wartet, sieht sein Blatt unverändert und
                  schließt daraus, dass nichts passiert ist. Bestätigt wird
                  weiterhin nur an der einen Karte — hier steht der Weg dorthin,
                  kein zweiter Knopf mit derselben Wirkung. */}
              {/* Ansage-Bereich steht vorher schon da (0.1.64): die Bitte trifft ein, während
                  der Verwalter hier wartet — sonst bliebe sie beim Erscheinen stumm. */}
              <LiveRegion tone="polite">
                {childLinkRequests.length > 0 && (
                  <NoticeBox tone="accent">
                    <div className="space-y-2">
                      <p>{t('settings.addChildRequestArrived', { count: childLinkRequests.length })}</p>
                      <Button variant="secondary" size="sm" onClick={() => { setShowAddChild(false); setChildLinkCode(null); setChildLinkCodeUnstored(false); }}>
                        <Inbox size={14} aria-hidden="true" /> {t('settings.addChildRequestOpen')}
                      </Button>
                    </div>
                  </NoticeBox>
                )}
              </LiveRegion>
              {/* 1589: Der Speicher hat den Einmal-Teil nicht angenommen. Dann
                  gibt es hier keinen Code zu zeigen — ein QR, dessen Teil dieses
                  Gerät nicht wiedererkennt, sähe genauso aus und würde jede Bitte
                  stumm verschlucken. Der Grund steht statt seiner da und sagt,
                  wer ihn auflösen kann (**P14**): der Mensch, mit Platz auf dem
                  Gerät. Er bleibt stehen, bis es geht — ein neuer Versuch ist
                  einen Knopfdruck entfernt. */}
              {/* Ansage-Bereich steht vorher schon da (0.1.64): die Absage kommt nach „Neuer Code" — sonst stumm. */}
              <LiveRegion tone="assertive">
                {childLinkCodeUnstored && (
                  <NoticeBox tone="warning">
                    <div className="space-y-2">
                      <p>{t('settings.addChildCodeNotStored')}</p>
                      <Button variant="secondary" size="sm" onClick={handleGenerateQR}>
                        <QrCode size={14} aria-hidden="true" /> {t('settings.addChildNewCode')}
                      </Button>
                    </div>
                  </NoticeBox>
                )}
              </LiveRegion>
              {childLinkCode && (
                <div className="flex flex-col items-center space-y-3">
                  <QrCodeTile value={childLinkCode} ariaLabel={t('settings.addChild')} maxWidthClass="max-w-[240px]" />
                  {/* 1589: Zwei Knöpfe statt der Roh-Zeichenkette.
                      „Neu erstellen" hat Aras verlangt; es würfelt einen frischen
                      Einmal-Teil, der alte bleibt gültig (Begründung bei
                      `issueChildLinkTicket`).
                      Kopieren bleibt der Weg OHNE Kamera (Support #84) — das Kind
                      löst den Code unter „Kein QR? Code eingeben" ein. Sichtbar
                      ist der Code dabei nicht mehr: Aras hat gefragt, wozu
                      „AG1k:…" dasteht, und für den Menschen ist er nichts als
                      Rauschen. Er wandert in die Zwischenablage, nicht auf den
                      Schirm. */}
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <Button variant="secondary" size="sm" onClick={handleGenerateQR}>
                      <QrCode size={14} aria-hidden="true" /> {t('settings.addChildNewCode')}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        void navigator.clipboard?.writeText(childLinkCode).then(
                          () => {
                            setLinkCodeCopied(true);
                            setTimeout(() => setLinkCodeCopied(false), 2000);
                          },
                          () => {},
                        );
                      }}
                      aria-label={t('settings.fskParentShareCode')}
                    >
                      {linkCodeCopied
                        ? <Check size={14} aria-hidden="true" />
                        : <LinkIcon size={14} aria-hidden="true" />}
                      {linkCodeCopied ? t('common.copied') : t('settings.addChildCopyCode')}
                    </Button>
                  </div>
                </div>
              )}
              </SettingsCard>
            </motion.div>
          ))}

          {!(isFsk18 && loadFsk()?.verified) && (
            <div className="space-y-2">
              <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider px-2">{t('settings.fskParentTitle')}</h3>
              <SettingsCard className="space-y-3">
                <div className="flex items-center gap-3">
                  <SectionTile icon={HeartHandshake} tone="pink" />
                  <div><p className="font-medium">{t('settings.fskParentTitle')}</p><p className="text-xs text-fg-muted">{t('settings.fskParentDesc')}</p></div>
                </div>
                {/* Ansage-Bereich steht vorher schon da (0.1.64): „verknüpft", „Bitte ist raus"
                    (auch ihr Umspringen auf „abgelehnt") und die Rückfrage nach dem Scan kommen,
                    während der Mensch schon hier ist. Scanner und Code-Eingabe bleiben draußen. */}
                <LiveRegion tone="polite">
                  {parentLinkedShown ? (
                    <div className="flex items-center gap-2 justify-center py-2">
                      <Check size={18} className="text-accent" />
                      <p className="text-sm text-accent">{t('settings.fskParentLinked', { name: parentLinked ? (resolveKnownSenderName(parentLinked) ?? guardianNames.find((g) => g.id === parentLinked)?.name ?? resolveSenderDisplayName(parentLinked)) : t('settings.fskParentDefault') })}</p>
                    </div>
                  ) : parentPending ? (
                    /* 1353d: Die Bitte ist raus — verknüpft ist noch nichts. Was
                       fehlt und wer es auflösen kann, steht hier stehend statt als
                       Toast (**P14**). Lehnt der Verwalter ab oder läuft die Frist
                       ab, wechselt derselbe Block auf den Grund und bietet einen
                       neuen Anlauf an. */
                    <div className="space-y-2 py-1">
                      {/* 1586: Sitzt schon ein Verwalter auf diesem Konto, wartet die
                          Bitte auf SEINE Zustimmung — und das ist ein anderer Grund
                          als „der Neue hat noch nicht bestätigt". Wer beides gleich
                          benennt, schickt das Kind zum Falschen (**P14**: der Grund
                          sagt, wer ihn auflösen kann). Verknüpft ist in beiden Fällen
                          nichts (**P16**). */}
                      <NoticeBox
                        tone={(parentPending.declinedAt || parentPending.consentDeclinedBy) ? "warning" : "info"}
                      >
                        {parentPending.declinedAt
                          ? t('settings.fskParentDeclined')
                          : parentPending.consentDeclinedBy
                            ? t('settings.fskParentConsentDeclined', { name: parentPending.consentDeclinedBy })
                            : isChildLinkExpired(parentPending)
                              ? t('settings.fskParentRequestExpired')
                              : (!parentPending.consent && parentPending.consentRequests?.length)
                                /* 1589: Hier ist die volle Kaskade richtig — anders als
                                   bei der wartenden Bitte IST der Gefragte schon Verwalter.
                                   Der dritte Anlauf („gibt es genau einen, war er es")
                                   trifft damit genau den, der zustimmen muss. */
                                ? (guardianName(parentPending.consentRequests[0].guardianId, getVerwalter())
                                    ? t('settings.fskParentConsentPending', { name: guardianName(parentPending.consentRequests[0].guardianId, getVerwalter()) })
                                    : t('settings.fskParentConsentPendingNoName'))
                                /* 1589: Name statt roher Kennung — und ohne Namen ein
                                   Satz, der keinen braucht. Leere Verwalter-Liste, damit
                                   der „gibt es nur einen"-Anlauf von `guardianName` hier
                                   nicht den FALSCHEN Menschen benennt: der Erbetene ist
                                   noch kein Verwalter. Begründung im Kopf von
                                   `scannedParentName` (QRCodeScreen). */
                                : (guardianName(parentPending.parentId, []) 
                                    ? t('settings.fskParentRequestPending', { name: guardianName(parentPending.parentId, []) })
                                    : t('settings.fskParentRequestPendingNoName'))}
                      </NoticeBox>
                      {/* 1357: Kein „Bitte neu stellen" mehr. Die Bitte trägt den
                          Einmal-Teil aus dem Code, den das Kind gescannt hat — der ist
                          nach einer Ablehnung verbraucht und nach einem Tag abgelaufen,
                          genau wie die Bitte selbst. Ein Knopf, der ihn noch einmal
                          einreicht, wäre ein Knopf ins Leere (**P14**): der Verwalter
                          bekäme nichts zu sehen und das Kind erführe nie, warum. Was
                          wirklich hilft, steht darum im Text darüber — einen neuen Code
                          zeigen lassen und noch einmal scannen. */}
                      <Button
                        variant="secondary"
                        block
                        onClick={() => {
                          clearPendingChildLink(parentPending.parentId);
                          // 2943 D14: the scan-time anchor goes with the cancelled request.
                          revokeUnusedGuardianAnchor(parentPending.parentId, getVerwalter().includes(parentPending.parentId));
                        }}
                      >
                        <X size={18} aria-hidden="true" />{t('settings.fskParentRequestCancel')}
                      </Button>
                    </div>
                  ) : parentConfirm ? (
                    /* 1353e: Was das Verknüpfen bedeutet, steht VOR dem Knopf — und
                       zwar stehend, nicht als Toast (Aras 1138b). Vorher verknüpfte
                       der Scan sofort und nichts sagte, was danach gilt. Welcher der
                       beiden Sätze zutrifft, hängt an der eigenen Stufe; die Stufe
                       selbst steht nicht im Text (FSK-Katalog Regel 1). */
                    <div className="space-y-2 py-1">
                      <NoticeBox tone="warning">
                        {guardianName(parentConfirm.parentId, [])
                          ? t(isChildSelfDetermined() ? 'qrScreen.childLinkConfirmSelfDetermined' : 'qrScreen.childLinkConfirm', { name: guardianName(parentConfirm.parentId, []) })
                          : t(isChildSelfDetermined() ? 'qrScreen.childLinkConfirmSelfDeterminedNoName' : 'qrScreen.childLinkConfirmNoName')}
                      </NoticeBox>
                      <div className="flex gap-2">
                        <Button className="flex-1" onClick={() => void finishGuardianLink(parentConfirm)}>
                          <LinkIcon size={18} aria-hidden="true" />{t('qrScreen.childLinkConfirmButton')}
                        </Button>
                        <Button variant="secondary" className="flex-1" onClick={() => { setParentConfirm(null); setParentScanError(null); }}>
                          <X size={18} aria-hidden="true" />{t('common.cancel')}
                        </Button>
                      </div>
                    </div>
                  ) : null}
                </LiveRegion>
                {parentLinkedShown || parentPending || parentConfirm ? null : parentScanActive ? (
                  <>
                    <div id="parent-scan-region" className="w-full rounded-xl overflow-hidden" />
                    <Button variant="secondary" onClick={stopParentScanner} block><X size={18} />{t('common.cancel')}</Button>
                  </>
                ) : (
                  <>
                    <Button onClick={startParentScanner} block><Camera size={18} aria-hidden="true" />{t('settings.fskParentBtn')}</Button>
                    <p className="text-xs text-fg-muted text-center">{t('settings.fskParentScanHint')}</p>
                    {/* Ohne Kamera: den Verknüpfungscode vom Elternteil eintippen/einfügen (Support #84). */}
                    {!parentManualOpen ? (
                      /* Zweiter Weg neben dem Scannen — leichte Aktion, also
                         `ghost` (0.1.7) statt nackter Akzent-Schrift. */
                      <Button
                        variant="ghost"
                        size="sm"
                        block
                        className="text-xs"
                        onClick={() => { setParentManualOpen(true); setParentScanError(null); }}
                      >
                        {t('settings.fskParentManualToggle')}
                      </Button>
                    ) : (
                      <div className="space-y-2">
                        {/* 1357j: Die Bildschirm-Tastatur darf hier nichts
                            eigenmächtig groß schreiben oder „verbessern" — der
                            Code ist Hex plus Punkt, jede Korrektur macht ihn
                            kaputt. Die Schreibweise selbst ist seither egal
                            (`canonicalDeviceId`), aber ein eingefügtes Leer-
                            oder Satzzeichen wäre es nicht. */}
                        <TextField
                          value={parentManualCode}
                          onChange={setParentManualCode}
                          placeholder={t('settings.fskParentManualPlaceholder')}
                          ariaLabel={t('settings.fskParentManualPlaceholder')}
                          autoComplete="off"
                          spellCheck={false}
                          autoCapitalize="none"
                          autoCorrect="off"
                          size="sm"
                        />
                        <Button onClick={submitParentCode} block disabled={!parentManualCode.trim()}>
                          <LinkIcon size={18} aria-hidden="true" />
                          {t('settings.fskParentManualConnect')}
                        </Button>
                        <p className="text-xs text-fg-muted text-center">{t('settings.fskParentManualHint')}</p>
                      </div>
                    )}
                  </>
                )}
                {/* 1349g: Ein erkannter Code, der hier nicht hingehört. Vorher
                    verschwand er lautlos und die Kamera lief weiter (**P14**). */}
                <ScannedElsewhereNotice result={parentScannedOther ?? null} onRetry={rescanParent} />
                {/* Ansage-Bereich steht vorher schon da (0.1.64): sonst bleibt die Absage beim Erscheinen stumm. */}
                <InlineError>{parentScanError || parentCameraError || null}</InlineError>
              </SettingsCard>
            </div>
          )}

          <HelpLink
            file="2 Mein Konto Bedienung.md"
            section="Familie & Kinderschutz"
            label={t('settings.familyHelpLink')}
            onOpenHelp={onOpenHelp}
          />

        </div>

        {/* 987h: Verwalter selbst entfernen — endgültig, darum zweistufig (0.1.8, 3276). */}
        <ConfirmDialog
          open={!!removeGuardianTarget}
          onOpenChange={(o) => { if (!o && !removingGuardian) { setRemoveGuardianTarget(null); setRemoveGuardianError(null); } }}
          title={t('settings.childRemoveGuardianConfirmTitle')}
          description={t('settings.childRemoveGuardianConfirmDesc', { name: removeGuardianTarget?.name ?? '' })}
          confirmLabel={t('settings.childRemoveGuardianAction')}
          cancelLabel={t('common.cancel')}
          variant="delete"
          finalDescription={t('settings.childRemoveGuardianFinal', { name: removeGuardianTarget?.name ?? '' })}
          busy={removingGuardian}
          closeOnConfirm={false}
          error={removeGuardianError}
          onConfirm={() => void handleRemoveGuardian()}
        />
      </div>
    </div>
  );
}
