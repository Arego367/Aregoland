import { useState, useEffect, useMemo, useRef, useCallback } from "react";
import SelectField from "@/app/components/SelectField";
import { showAppToast } from "@/app/lib/app-toast";
import { Shield, ChevronRight, Baby, Lock, QrCode, X, Phone, Bell, Globe, HeartHandshake, Camera, Pencil, Save, Plus, Settings, History, ShieldCheck, Download, AlertTriangle, Check, LayoutGrid, MapPin, Link as LinkIcon, Trash2, MessageSquare, Inbox, Layers, Search, Calendar, UserPlus, UserMinus, Moon, Smartphone, Cloud, Loader2 } from "lucide-react";
import { motion } from "motion/react";
import { loadIdentity, createChildLinkPayload, decodeChildLinkPayload, getSigningKey, buildWhoamiUrl, type LinkedChild } from "@/app/auth/identity";
import { ensureAccountKeyCert } from "@/app/lib/account-key-cert";
import { loadFsk } from "@/app/auth/fsk";
import { signData } from "@/app/auth/crypto";
import { childLinkErrorMessage } from "@/app/lib/child-link-error";
import { linkToGuardian } from "@/app/lib/fsk-actions";
import { loadLinkedChildren } from "@/app/lib/guardian-children";
import { loadCallGrants, approveContactForChild, removeCallGrant, notifyContactRevoked } from "@/app/lib/contact-grants";
import {
  loadPendingChildRequests,
  acceptPendingChildRequest,
  rejectPendingChildRequest,
  type PendingChildRequest,
  loadPendingChildCalendarRequests,
  removePendingChildCalendarRequest,
  type PendingChildCalendarRequest,
} from "@/app/lib/parent-inbox";
import { approveCalendarSubscriptionForChild } from "@/app/lib/calendar-subscriptions";
import { sendGuardianDelivery, settingDeliveryKey, childProfileDeliveryKey, clearGuardianDeliveriesForChild } from "@/app/lib/guardian-delivery-outbox";
import {
  loadChildDecisionLog,
  removeChildDecisionNotice,
  type ChildDecisionNotice,
} from "@/app/lib/child-decision-log";
import {
  loadChildCalendarLog,
  removeChildCalendarNotice,
  type ChildCalendarNotice,
} from "@/app/lib/child-calendar-log";
import {
  loadChildCloudLog,
  removeChildCloudNotice,
  type ChildCloudNotice,
} from "@/app/lib/child-cloud-log";
import { Html5Qrcode } from "html5-qrcode";
import AppHeader from "../AppHeader";
import QrCodeTile from "../QrCodeTile";
import Button from "../Button";
import { MEDIA_SURFACE } from "../MediaOverlay";
import SettingsCard from "../SettingsCard";
import Toggle from "../Toggle";
import NoticeBox from "../NoticeBox";
import HelpLink from "../HelpLink";
import StatusCard from "../StatusCard";
import CollapsibleSection from "../CollapsibleSection";
import SectionTile from "../SectionTile";
import FamilyGroupsManager from "./FamilyGroupsManager";
import SettingRow from "../SettingRow";
import ActionRow from "../ActionRow";
import ReplaceChildDeviceCard from "./ReplaceChildDeviceCard";
import ChoicePills from "../ChoicePills";
import DeviceConfirmBanner from "./DeviceConfirmBanner";
import GuardianCertBanner from "./GuardianCertBanner";
import { useDeviceTrust } from "@/app/auth/device-trust";
import { CenteredDialog, DialogTitle, DialogDescription } from "../ui/AppDialog";
import { LANGUAGES, languageName } from "@/app/lib/languages";
import i18n from "@/i18n/i18n";
import { buildDeviceCards } from "@/app/lib/device-directory";
import { setPeerDeviceName } from "@/app/lib/peer-device-names";
import { ACCOUNT_DEVICES_UPDATED_EVENT } from "@/app/lib/account-devices";
import { deviceKindIcon, formatDeviceLastSeen } from "./device-list-parts";
import { encryptGuardianSettingPayload } from "@/app/lib/guardian-settings-crypto";
import { sendGuardianSettingToChildDevices } from "@/app/lib/guardian-settings-send";
import { getChildPublicKey, getChildProfile } from "@/app/lib/guardian-children";
import { persistChildProfile } from "@/app/lib/child-profile-sync";
import { getGuardianAuditDetailMap, GUARDIAN_AUDIT_UPDATED_EVENT } from "@/app/lib/guardian-audit-local";
import { loadContacts, updateContactDisplayName, type StoredContact } from "@/app/auth/contacts";
import { resolveContactAlId, resolveSenderDisplayName } from "@/app/lib/app-helpers";
import { loadSharedContactProfiles, type StoredSharedProfile } from "@/app/lib/shared-contact-profiles";
import {
  START_SCREENS,
  DEFAULT_CHILD_NOTIF,
  type ChildNotifSettings,
} from "@/app/lib/guardian-settings";
import { QUIET_HOURS_DEFAULTS, type QuietHoursSettings } from "@/app/lib/quiet-hours";
import QuietHoursEditor from "./QuietHoursEditor";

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
  // 694: Verwalter-Welt-Hebel fürs FSK-0/6-Kind ("on" | "limited" | "off").
  world?: 'on' | 'limited' | 'off';
  // 838: Verwalter-Freigabe „Links erlauben" fürs FSK-0/6-Kind (Default aus).
  allow_links?: boolean;
  // 569a: Diagnose-Freigabe (call_diagnostics/diagnostics) entfernt — das Kind
  // schaltet die Diagnose auf seinem eigenen Gerät selbst, kein Verwalter-Zwang.
}
const CHILD_GUARDIAN_SETTINGS_KEY = "aregoland_child_guardian_settings";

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
  const contactName = contact && trim(contact.displayName) !== vid ? trim(contact.displayName) : '';
  return sharedName || serverName || contactName || trim(server?.al_id) || trim(contact?.alId) || vid;
}

// Deutsche Labels für die Start-Bildschirm-Auswahl (Reihenfolge wie START_SCREENS).
const START_SCREEN_LABELS: Record<string, string> = {
  dashboard: "Übersicht (Dashboard)",
  menschen: "Menschen",
  calendar: "Kalender",
  spaces: "Haus",
  discover: "Entdecken",
  world: "Welt",
  cloud: "Wolke",
};

// Aktivitäts-Historie (368b): Zeitpunkt einer Kind-Aktivität / -Anfrage als
// deutsches Datum „TT.MM.JJJJ". Die Verwalter-Sicht ist „Entscheiden + Historie
// statt Mitlesen" — jede Zeile sagt, WANN das Kind etwas getan/gewünscht hat,
// nie WAS es geschrieben hat. Quelle ist der lokal gemerkte Unix-ms-Zeitstempel.
function formatActivityDate(ts: number): string {
  const d = new Date(ts);
  return `${d.getDate().toString().padStart(2, "0")}.${(d.getMonth() + 1).toString().padStart(2, "0")}.${d.getFullYear()}`;
}

// Änderungsverlauf-Beschriftung (368g, Weg A): Der Server speichert vom Verlauf
// nur noch ART + DATUM — KEINE konkrete Kontakt-/Raum-ID. Hier übersetzen wir
// den ART-Typ (`kategorie` + `aktion`) in einen kurzen deutschen Satz, sodass
// die Zeile „Kontakt-Freigabe, am 4.6." lesbar ist. Der ausführliche Verlauf
// mit Namen lebt lokal beim Verwalter-Gerät (kommt mit dem Geräte-Abgleich).
function auditEntryLabel(kategorie: string, aktion: string): string {
  switch (kategorie) {
    case "contact_approval": return "Kontakt-Freigabe";
    case "calendar_sub_approval": return "Raum-Kalender freigegeben";
    case "language": return "Sprache geändert";
    case "start_screen": return "Startbildschirm geändert";
    case "notifications": return "Benachrichtigungen geändert";
    case "world": return "Welt angepasst";
    case "visibility": return "Sichtbarkeit geändert";
    case "guardian_access":
      return aktion === "deactivated" ? "Verwalter-Zugriff deaktiviert" : "Verwalter-Zugriff aktiviert";
    case "export": return "Daten-Export";
    default: return kategorie;
  }
}

// 417o/503c: /child-unlink-Fehlercode → ehrliche, konkrete deutsche Meldung.
// Wird sowohl beim Lösen der ganzen Verknüpfung (alle Geräte) als auch beim
// Entfernen eines einzelnen Geräts genutzt.
function unlinkErrorMessage(code: string): string {
  switch (code) {
    case "invalid_signature":
      return "Geht gerade nicht: Dein Verwalter-Konto lässt sich nicht bestätigen. Bitte richte dein Konto einmal neu ein (abmelden und neu anmelden) und versuche es dann erneut.";
    case "not_guardian":
      return "Du bist nicht als Verwalter dieses Kindes hinterlegt.";
    case "timestamp_expired":
      return "Die Uhrzeit deines Geräts weicht zu stark ab. Bitte Datum und Uhrzeit prüfen und erneut versuchen.";
    case "child_not_found":
      return "Dieses Gerät ist nicht mehr verknüpft.";
    default:
      return "Konnte nicht entfernt werden.";
  }
}

type GuardianSettingDialog = "language" | "start_screen" | "notifications" | "quiet_hours" | null;

interface FamilyTabProps {
  onBack: () => void;
  t: (key: string, opts?: Record<string, unknown>) => string;
  onFskUpdated?: () => void;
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

export default function FamilyTab({ onBack, t, onFskUpdated, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, initialChildId, initialShowAddChild }: FamilyTabProps) {
  const identity = useMemo(() => loadIdentity(), []);
  const isChildAccount = useMemo(() => {
    try { const id = JSON.parse(localStorage.getItem("aregoland_identity") ?? "{}"); return id.is_child === true || id.accountType === "child"; }
    catch { return false; }
  }, []);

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
  // Kind verknüpft/umbenennt (Server-Push `child_linked`/`child_profile_updated`).
  const [familyRefreshBump, setFamilyRefreshBump] = useState(0);
  // 593a: Verwalter-Beziehung ändern (Kind verknüpfen/lösen, Kind-Einstellungen)
  // ist eine kritische Aktion — nur auf einem EUDI-bestätigten Gerät; der Server
  // setzt es zusätzlich durch.
  const trusted = useDeviceTrust();
  const [showAddChild, setShowAddChild] = useState(false);
  const [familyGroupsOpen, setFamilyGroupsOpen] = useState(true);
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
  const [childCallsEnabled, setChildCallsEnabled] = useState(true);
  // 464: „Kontakte freigeben" im Kind-Detail — der Verwalter setzt einen seiner
  // eigenen Kontakte direkt beim Kind ein (selber signierter Pfad wie „Beim Kind
  // einfügen" im Kontakt-Profil). releaseBusyId = gerade laufende Freigabe,
  // releaseDone = zuletzt freigegebener Name (Erfolg), grantsVersion erzwingt das
  // Neu-Lesen der schon-freigegeben-Liste nach einer Freigabe.
  const [releaseBusyId, setReleaseBusyId] = useState<string | null>(null);
  const [releaseDone, setReleaseDone] = useState<string | null>(null);
  const [releaseFailed, setReleaseFailed] = useState(false);
  const [grantsVersion, setGrantsVersion] = useState(0);
  // 478: Eine schon erteilte Freigabe wieder zurückziehen (vorher gar nicht
  // möglich — die Zeile war nur deaktiviert). revokeReleaseTarget = der gerade zu
  // widerrufende Kontakt (öffnet den Bestätigungs-Dialog).
  const [revokeReleaseTarget, setRevokeReleaseTarget] = useState<{ deviceId: string; name: string } | null>(null);
  const [revokeReleaseBusy, setRevokeReleaseBusy] = useState(false);
  const [childVisibleSpaceIds, setChildVisibleSpaceIds] = useState<string[] | null>(null);
  const [parentSpaces, setParentSpaces] = useState<{ id: string; name: string; color?: string }[]>([]);
  const [childNameSaving, setChildNameSaving] = useState(false);
  const childAvatarInputRef = useRef<HTMLInputElement>(null);
  const [guardianNames, setVerwalterNames] = useState<{ id: string; name: string }[]>([]);
  const [childSettingsView, setChildSettingsView] = useState<'profile' | 'settings' | 'audit'>('profile');
  const [childAuditLog, setChildAuditLog] = useState<{ id: number; guardian_id: string; aktion: string; kategorie: string; zeitstempel: string }[]>([]);
  const [childAuditLoading, setChildAuditLoading] = useState(false);
  // 368l: Klartext-Detail (Kontakt-/Raum-Name) zum server-blinden Verlauf, lokal
  // + geräte-synchron gepflegt. JOIN über die Server-Audit-ID (entry.id).
  const [auditDetailMap, setAuditDetailMap] = useState<Map<number, string>>(new Map());
  const [childSettingSaving, setChildSettingSaving] = useState(false);
  const [childVerwalterEinstellungenErlaubt, setChildVerwalterEinstellungenErlaubt] = useState(true);
  // 417k: „Verknüpfung lösen" (Kind aus der Familie entfernen) + Bestätigungsdialog.
  const [showUnlinkConfirm, setShowUnlinkConfirm] = useState(false);
  const [unlinking, setUnlinking] = useState(false);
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
  const [selfDeterminationSaving, setSelfDeterminationSaving] = useState(false);
  // Struktur A (510i): Akkordeon im Kind-Einstellungen-Tab — nur eine Karte
  // gleichzeitig offen, wie auf der Menschen-Einstellungsseite (Referenz).
  type ChildSection = "fsk" | "guardianSettings" | "releaseContacts" | "calendarLayers" | "devices" | "unlink";
  const [openChildSection, setOpenChildSection] = useState<ChildSection | null>(null);
  const toggleChildSection = (key: ChildSection) => setOpenChildSection((cur) => (cur === key ? null : key));

  // Verwalter-Inbox: fremde Anfragen für FSK 6/12-Kinder (siehe Aufgabe 1021k)
  const [pendingRequests, setPendingRequests] = useState<PendingChildRequest[]>([]);
  useEffect(() => {
    if (isChildAccount) return;
    const refresh = () => setPendingRequests(loadPendingChildRequests());
    refresh();
    window.addEventListener("aregoland-parent-inbox-updated", refresh);
    return () => window.removeEventListener("aregoland-parent-inbox-updated", refresh);
  }, [isChildAccount]);

  // 154q (FSK-Treppe, FSK 0/6): Abo-Wünsche, die ein Kind unter FSK 12 gestellt
  // hat. Der Verwalter genehmigt (→ Abo landet beim Kind) oder verwirft sie.
  const [pendingCalendarRequests, setPendingCalendarRequests] = useState<PendingChildCalendarRequest[]>([]);
  useEffect(() => {
    if (isChildAccount) return;
    const refresh = () => setPendingCalendarRequests(loadPendingChildCalendarRequests());
    refresh();
    window.addEventListener("aregoland-parent-calendar-inbox-updated", refresh);
    return () => window.removeEventListener("aregoland-parent-calendar-inbox-updated", refresh);
  }, [isChildAccount]);

  // 343d (FSK-Treppe): Entscheidungen, die FSK-12-Kinder selbst getroffen haben.
  // Rein informativ — der Verwalter greift nicht ein, sieht aber jede Entscheidung.
  const [decisionLog, setDecisionLog] = useState<ChildDecisionNotice[]>([]);
  useEffect(() => {
    if (isChildAccount) return;
    const refresh = () => setDecisionLog(loadChildDecisionLog());
    refresh();
    window.addEventListener("aregoland-child-decision-log-updated", refresh);
    return () => window.removeEventListener("aregoland-child-decision-log-updated", refresh);
  }, [isChildAccount]);

  // 154l (FSK-Treppe): Kalender-Abos, die FSK-12-Kinder selbst angelegt/beendet
  // haben. Rein informativ — der Verwalter greift nicht ein, sieht es aber.
  const [calendarLog, setCalendarLog] = useState<ChildCalendarNotice[]>([]);
  useEffect(() => {
    if (isChildAccount) return;
    const refresh = () => setCalendarLog(loadChildCalendarLog());
    refresh();
    window.addEventListener("aregoland-child-calendar-log-updated", refresh);
    return () => window.removeEventListener("aregoland-child-calendar-log-updated", refresh);
  }, [isChildAccount]);

  // 590b (FSK-Treppe): Externe Cloud-Dienste, die ein Kind (FSK 0/6/12) selbst
  // angebunden hat. Rein informativ — der Verwalter greift nicht ein, sieht es aber.
  const [cloudLog, setCloudLog] = useState<ChildCloudNotice[]>([]);
  useEffect(() => {
    if (isChildAccount) return;
    const refresh = () => setCloudLog(loadChildCloudLog());
    refresh();
    window.addEventListener("aregoland-child-cloud-log-updated", refresh);
    return () => window.removeEventListener("aregoland-child-cloud-log-updated", refresh);
  }, [isChildAccount]);
  // 368l: Detail-Map (Server-Audit-ID → Kontakt-/Raum-Name) laden und bei jeder
  // lokalen/geräte-synchronen Änderung auffrischen. Nur Verwalter-Seite — der
  // Klartext-Name liegt ausschließlich auf den Geräten des Verwalters.
  useEffect(() => {
    if (isChildAccount) return;
    const refresh = () => setAuditDetailMap(getGuardianAuditDetailMap());
    refresh();
    window.addEventListener(GUARDIAN_AUDIT_UPDATED_EVENT, refresh);
    return () => window.removeEventListener(GUARDIAN_AUDIT_UPDATED_EVENT, refresh);
  }, [isChildAccount]);
  // 550a: Die Schein-Erneuerung entfällt — es gibt keine Anruf-Erlaubnis-Scheine
  // mehr (Aras: Server speichert nichts, keine Erlaubnis-Zettel). Das Anruf-Gate
  // liegt allein auf dem Empfänger-Gerät (Kontaktliste). Eine Freigabe wirkt
  // dauerhaft über die Kontaktliste des Kindes; ein Entzug läuft über
  // child_contact_revoked (Hold-und-Pull), nicht über ablaufende Scheine.

  const childIdToName = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of linkedChildren) {
      const display = [c.firstName, c.lastName].filter(Boolean).join(" ") || c.displayName || c.al_id || t("menschen.unknownLabel");
      map.set(c.child_id, display);
    }
    return map;
  }, [linkedChildren, t]);
  const handleAcceptRequest = async (req: PendingChildRequest) => {
    acceptPendingChildRequest(req.id);
    if (!identity) return;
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
    } catch { /* Server-Sync läuft asynchron, Inbox-Status ist bereits lokal aktuell. */ }
  };
  const handleRejectRequest = (req: PendingChildRequest) => {
    rejectPendingChildRequest(req.id);
  };

  // 154q: Verwalter genehmigt einen Kalender-Abo-Wunsch eines FSK-<12-Kindes.
  // Signierter Push ans Kind (approveCalendarSubscriptionForChild); erst dann
  // legt das Kind-Gerät das Abo an. Inbox-Eintrag wird lokal sofort entfernt.
  const handleAcceptCalendarRequest = async (req: PendingChildCalendarRequest) => {
    removePendingChildCalendarRequest(req.id);
    if (!identity) return;
    try {
      await approveCalendarSubscriptionForChild({
        identity,
        childId: req.childId,
        spaceId: req.spaceId,
        spaceName: req.spaceName,
        // 374: wie beim Kontakt-Annehmen — ohne Kind-Schlüssel bliebe der
        // Raum-Name unverschlüsselt und käme beim Kind nie an.
        childPublicKeyJwk: getChildPublicKey(req.childId),
      });
    } catch { /* Server-Sync läuft asynchron; Inbox-Status ist bereits lokal aktuell. */ }
  };
  const handleRejectCalendarRequest = (req: PendingChildCalendarRequest) => {
    removePendingChildCalendarRequest(req.id);
  };

  // Parent-Link Scanner State
  const [parentScanActive, setParentScanActive] = useState(false);
  const [parentScanError, setParentScanError] = useState<string | null>(null);
  const [parentLinked, setParentLinked] = useState<string | null>(null);
  const parentScannerRef = useRef<Html5Qrcode | null>(null);
  const parentScanProcessed = useRef(false);
  // Manuelle Code-Eingabe als Alternative zum Kamera-Scan (Support #84): das
  // Kind tippt/fügt den Verknüpfungscode vom Elternteil ein, wenn die Kamera
  // nicht geht oder kein QR zur Hand ist.
  const [parentManualOpen, setParentManualOpen] = useState(false);
  const [parentManualCode, setParentManualCode] = useState("");
  const [parentLinkBusy, setParentLinkBusy] = useState(false);

  const stopParentScanner = useCallback(() => {
    if (parentScannerRef.current) {
      parentScannerRef.current.stop().catch(() => {});
      parentScannerRef.current.clear();
      parentScannerRef.current = null;
    }
    setParentScanActive(false);
  }, []);

  // Gemeinsamer Abschluss der Verwalter-Verknüpfung — vom Kamera-Scanner UND von
  // der manuellen Code-Eingabe genutzt. `parentId` ist die bereits dekodierte
  // Eltern-Geräte-ID (decodeChildLinkPayload). Signatur-Gate (281): erst Server
  // fragen, Kind-Status wird ERST nach bestätigter Verknüpfung gesetzt (316c).
  const finishGuardianLink = useCallback(async (parentId: string) => {
    const childId = identity?.deviceId ?? '';
    if (!childId) return;
    if (parentId === childId) { setParentScanError(t('qrScreen.childLinkSelf')); return; }
    const res = await linkToGuardian(identity!, parentId);
    if (!res.ok) {
      if (res.errorCode === 'network') {
        setParentScanError(t('qrScreen.childLinkNetworkError'));
      } else {
        console.error('child-link fehlgeschlagen:', res.status);
        setParentScanError(childLinkErrorMessage(t, res.status, res.errorCode));
      }
      return;
    }
    onFskUpdated?.();
    setParentLinked(parentId);
  }, [identity, t, onFskUpdated]);

  const startParentScanner = useCallback(async () => {
    setParentScanError(null);
    setParentScanActive(true);
    parentScanProcessed.current = false;
    await new Promise(r => setTimeout(r, 100));
    const el = document.getElementById("parent-scan-region");
    if (!el) { setParentScanError(t('settings.fskParentCameraError')); setParentScanActive(false); return; }
    try {
      const cameras = await Promise.race([
        Html5Qrcode.getCameras(),
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error("timeout")), 5000)),
      ]);
      if (!cameras.length) { setParentScanError(t('settings.fskParentNoCamera')); setParentScanActive(false); return; }
      const scanner = new Html5Qrcode("parent-scan-region");
      parentScannerRef.current = scanner;
      await scanner.start(
        { facingMode: "environment" },
        { fps: 10, qrbox: { width: 250, height: 250 } },
        async (decoded) => {
          if (parentScanProcessed.current) return;
          const parentId = decodeChildLinkPayload(decoded.trim());
          if (!parentId) return;
          parentScanProcessed.current = true;
          try { await scanner.stop(); } catch {}
          try { scanner.clear(); } catch {}
          parentScannerRef.current = null;
          setParentScanActive(false);
          // Gemeinsamer Abschluss (Scan + manuelle Eingabe), siehe finishGuardianLink.
          await finishGuardianLink(parentId);
        },
        () => {}
      );
    } catch (e) {
      console.error("Scanner-Fehler:", e);
      setParentScanError(t('settings.fskParentCameraError'));
      setParentScanActive(false);
    }
  }, [t, finishGuardianLink]);

  // Manuelle Alternative zum Kamera-Scan: den Verknüpfungscode vom Elternteil
  // eintippen/einfügen (gestempelter `AG1k:…`-Code ODER bare Eltern-Geräte-ID).
  const submitParentCode = useCallback(async () => {
    setParentScanError(null);
    const parentId = decodeChildLinkPayload(parentManualCode.trim());
    if (!parentId) { setParentScanError(t('settings.fskParentInvalidQR')); return; }
    setParentLinkBusy(true);
    await finishGuardianLink(parentId);
    setParentLinkBusy(false);
  }, [parentManualCode, t, finishGuardianLink]);

  // Load children from server
  useEffect(() => {
    if (!identity) return;
    // Aufgabe 280: linked_children + Verwalter sind sensibel — signiert anfragen,
    // sonst liefert der Server nur die unsensiblen Felder.
    buildWhoamiUrl(identity)
      .then(url => fetch(url))
      .then(r => r.ok ? r.json() : null)
      .then(data => {
        if (data?.linked_children) {
          // 368j (A3): Der Server liefert für Kinder keinen Namen mehr in
          // linked_children. Den Anzeigenamen aus dem geräte-synchron gepflegten
          // Profil-Speicher (aregoland_child_profiles, 368i) ergänzen, sonst zeigt
          // die Liste die Aregoland-ID statt des Namens. Verknüpfung/FSK/Key
          // bleiben Server-Wahrheit.
          const enriched = (data.linked_children as LinkedChild[]).map(c => {
            if (c.firstName || c.lastName || c.displayName) return c;
            const p = getChildProfile(c.child_id);
            if (!p) return c;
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
        if (data?.guardian_settings_allowed !== undefined) setChildVerwalterEinstellungenErlaubt(!!data.guardian_settings_allowed);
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
              const params = new URLSearchParams({
                requester_id: identity!.deviceId,
                signature: sig,
                timestamp: ts,
              });
              const r = await fetch(`/child-settings/${encodeURIComponent(vid)}?${params.toString()}`);
              const d = r.ok ? await r.json() : null;
              return { id: vid, name: resolveVerwalterName(vid, d, sharedProfiles[vid], contactsById.get(vid)) };
            } catch {
              return { id: vid, name: resolveVerwalterName(vid, null, sharedProfiles[vid], contactsById.get(vid)) };
            }
          })).then(names => setVerwalterNames(names));
        }
      })
      .catch(() => {});
  }, [identity, familyRefreshBump]);

  // Aufgabe 79: Auf Server-Pushes anderer Verwalter-Geräte die Kinderliste
  // frisch aus der Server-Wahrheit (/whoami) nachladen — kein Client-Merge.
  useEffect(() => {
    const onRefresh = () => setFamilyRefreshBump(v => v + 1);
    window.addEventListener('aregoland-family-refresh', onRefresh);
    return () => window.removeEventListener('aregoland-family-refresh', onRefresh);
  }, []);

  // Load child profile when selected
  useEffect(() => {
    if (!selectedChild) return;
    // 464: Freigabe-Status nicht über einen Kind-Wechsel hinweg stehen lassen.
    setReleaseDone(null);
    setReleaseFailed(false);
    setReleaseBusyId(null);
    const child = linkedChildren.find(c => c.child_id === selectedChild);
    if (!child) return;
    const childProfiles = JSON.parse(localStorage.getItem('aregoland_child_profiles') ?? '{}');
    const cp = childProfiles[child.child_id] ?? {};
    setChildFirstName(cp.firstName ?? child.firstName ?? '');
    setChildLastName(cp.lastName ?? child.lastName ?? '');
    setChildNickname(cp.nickname ?? child.nickname ?? '');
    setChildStatus(cp.status ?? '');
    setChildAddresses(cp.addresses ?? []);
    setChildSocialLinks(cp.socialLinks ?? []);
    setChildContactEntries(cp.contactEntries ?? []);
    setChildAvatarBase64(cp.avatarBase64 ?? null);
    setChildNickSelfEdit(child.nickname_self_edit ?? false);
    setChildCallsEnabled(child.calls_enabled ?? true);
    // visibleSpaceIds — parent-side per-child Whitelist (Aufgabe 1083)
    try {
      const map = JSON.parse(localStorage.getItem('aregoland_child_visible_spaces') ?? '{}');
      const ids = map[child.child_id];
      setChildVisibleSpaceIds(Array.isArray(ids) ? ids : null);
    } catch { setChildVisibleSpaceIds(null); }
    // Räume des Verwalters laden — Quelle für die Multi-Select-Liste
    try {
      const spaces = JSON.parse(localStorage.getItem('aregoland_spaces') ?? '[]');
      setParentSpaces(Array.isArray(spaces)
        ? spaces.map((s: { id: string; name: string; color?: string }) => ({ id: s.id, name: s.name, color: s.color }))
        : []);
    } catch { setParentSpaces([]); }
    // Aufgabe 80: zuletzt gesetzte Verwalter-Einstellungen für dieses Kind laden.
    try {
      const map = JSON.parse(localStorage.getItem(CHILD_GUARDIAN_SETTINGS_KEY) ?? '{}');
      setChildGuardianSettings((map && typeof map === 'object' ? map[child.child_id] : null) ?? {});
    } catch { setChildGuardianSettings({}); }
  }, [selectedChild, linkedChildren]);

  // Live-Updates from child/other manager
  useEffect(() => {
    if (!selectedChild) return;
    const handler = () => {
      const childProfiles = JSON.parse(localStorage.getItem('aregoland_child_profiles') ?? '{}');
      const cp = childProfiles[selectedChild] ?? {};
      if (cp.nickname !== undefined) setChildNickname(cp.nickname);
      if (cp.socialLinks !== undefined) setChildSocialLinks(cp.socialLinks);
      if (cp.contactEntries !== undefined) setChildContactEntries(cp.contactEntries);
    };
    window.addEventListener('aregoland-child-profile-updated', handler);
    return () => window.removeEventListener('aregoland-child-profile-updated', handler);
  }, [selectedChild]);

  const handleGenerateQR = () => {
    if (!identity) return;
    // 834 (Weg a): „Kind hinzufügen" ist ein interaktiver Einrichtungs-Moment — hier
    // den einmaligen Beglaubigungs-Tipp setzen, der den (touch-freien) Konto-Schlüssel
    // des Verwalters an sein Gerät bindet. Nötig, damit das Kind die geteilte Geräte-
    // Liste an die verankerte Verwalter-ID binden kann (834o); touch-frei bei
    // Software-Konten. Fire-and-forget — der QR erscheint sofort.
    void ensureAccountKeyCert({ allowTouch: true });
    // 599i: einheitliche QR-Schablone — gestempelter Kind-Code (AG1k) in QrCodeTile.
    setChildLinkCode(createChildLinkPayload(identity));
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
    const childDisplayName = [activeChild.firstName, activeChild.lastName].filter(Boolean).join(' ') || activeChild.displayName || activeChild.al_id || t("menschen.unknownLabel");
    const childInitial = (activeChild.firstName?.[0] || activeChild.al_id?.[0] || '?').toUpperCase();
    // 503c: Alle Geräte DIESES Kindes (gleiche group_id). Mehrere Geräte desselben
    // Kind-Menschen erscheinen als EINE Karte; hier liegt die Geräte-Liste fürs
    // Detail (Anzeige + „Gerät entfernen"). FSK ist kontoweit → höchste Stufe.
    const groupId = activeChild.group_id ?? activeChild.child_id;
    const groupDevices = linkedChildren.filter(c => (c.group_id ?? c.child_id) === groupId);
    const childFsk = Math.max(activeChild.fsk_stufe ?? 0, ...groupDevices.map(d => d.fsk_stufe ?? 0));
    const isFsk16Plus = childFsk >= 16;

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
        showAppToast({ text: 'Bitte einen Namen eingeben.', type: 'warning' });
        return;
      }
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
    const releasedContactIds = new Set(
      loadCallGrants().filter(g => g.childId === activeChild.child_id).map(g => g.contactId),
    );
    // Eigene echte P2P-Kontakte (mit Schlüssel), die freigegeben werden können —
    // ausser das Kind selbst. 464: nur sinnvoll für gelockte Kinder (FSK < 12);
    // ab FSK 12 teilt der Verwalter normal und das Kind nimmt selbst an.
    const releasableContacts = loadContacts().filter(
      c => !!c.publicKeyJwk && c.deviceId !== activeChild.child_id,
    );

    // 464: Einen eigenen Kontakt direkt beim Kind als freigegeben einsetzen —
    // derselbe signierte Verwalter-Pfad (approveContactForChild) wie „Beim Kind
    // einfügen" im Kontakt-Profil und wie das Annehmen einer Inbox-Anfrage. Das
    // Kind bekommt den Kontakt sofort (kein Annehmen) + einen Bescheid-Toast.
    const handleReleaseContact = async (c: StoredContact) => {
      if (!identity || !c.publicKeyJwk) { setReleaseFailed(true); return; }
      setReleaseFailed(false);
      setReleaseDone(null);
      setReleaseBusyId(c.deviceId);
      try {
        // 503d: Freigabe auf ALLE Geräte des Kindes (gleiche group_id) ausführen,
        // je Gerät mit dessen eigenem Schlüssel E2E verschlüsselt. Vorher erreichte
        // der Anruf-Erlaubnis-Schein nur das Hauptgerät; das zweite Gerät bekam
        // für einen frisch freigegebenen Kontakt keinen gültigen Schein.
        let anyOk = false;
        let lastErr: unknown = null;
        for (const d of groupDevices) {
          try {
            await approveContactForChild({
              signingKey: getSigningKey(identity),
              guardianId: identity.deviceId,
              childId: d.child_id,
              contactDeviceId: c.deviceId,
              contactDisplayName: contactName(c),
              contactPublicKeyJwk: c.publicKeyJwk,
              childPublicKeyJwk: getChildPublicKey(d.child_id),
            });
            anyOk = true;
          } catch (err) { lastErr = err; }
        }
        if (!anyOk) throw lastErr ?? new Error('release failed');
        setReleaseDone(contactName(c));
        setGrantsVersion(v => v + 1);
      } catch {
        setReleaseFailed(true);
      } finally {
        setReleaseBusyId(null);
      }
    };

    // 478: Eine erteilte Freigabe zurückziehen — derselbe Pfad wie „Zurücknehmen"
    // im Kontakt-Profil (ContactDetailModal, 454i): removeCallGrant löscht die
    // Freigabe auf dem Verwalter-Gerät (Bookkeeping/UI-Status),
    // notifyContactRevoked stellt dem Kind den Widerruf zu (Hold-und-Pull, 454cx),
    // bis es ihn quittiert und den Kontakt lokal entfernt. Bestätigungs-Dialog
    // davor, damit nichts versehentlich gekappt wird.
    const handleRevokeRelease = async (deviceId: string) => {
      if (!identity) return;
      setRevokeReleaseBusy(true);
      try {
        // 503d: Widerruf über ALLE Geräte des Kindes — sonst behält ein zweites
        // Gerät den Kontakt in seiner Liste und bleibt für ihn erreichbar.
        for (const d of groupDevices) removeCallGrant(d.child_id, deviceId);
        await notifyContactRevoked(groupDevices.map(d => ({ childId: d.child_id, contactId: deviceId })));
        setGrantsVersion(v => v + 1);
        setReleaseDone(null);
      } finally {
        setRevokeReleaseBusy(false);
        setRevokeReleaseTarget(null);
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
    const handleVerwalterSettingUpdate = async (kategorie: string, aktion: string, payload?: string) => {
      if (!identity) return;
      setChildSettingSaving(true);
      const res = await sendGuardianSettingToChildDevices(
        identity, groupDevices.map(d => d.child_id), kategorie, aktion, payload,
      );
      if (res.missingKey) {
        showAppToast({ text: 'Konnte Einstellung nicht sicher senden — Schlüssel des Kindes fehlt.', type: 'danger', durationMs: 4000 });
      }
      setChildSettingSaving(false);
    };

    // Aufgabe 80: Wert wählen → ans Kind schicken (handleVerwalterSettingUpdate),
    // parent-seitig merken (Anzeige + Vorauswahl) und Bestätigung zeigen.
    const pushGuardianSetting = (
      kategorie: 'language' | 'start_screen' | 'notifications' | 'quiet_hours' | 'room_likes' | 'world' | 'allow_links',
      payload: string,
      patch: ChildGuardianSettings,
      confirmMsg: string,
    ) => {
      // Aufgabe 154f: ohne Kind-Schlüssel kann nicht E2E verschlüsselt werden —
      // fail-closed (kein optimistisches Übernehmen, keine Erfolgsmeldung).
      // 417e: gelernter/Kontakt-Schlüssel zählt (Server liefert seit 374 keinen).
      // 503d: mindestens EIN Gerät des Kindes muss einen Schlüssel haben.
      if (!groupDevices.some(d => getChildPublicKey(d.child_id))) {
        showAppToast({ text: 'Konnte Einstellung nicht sicher senden — Schlüssel des Kindes fehlt.', type: 'danger', durationMs: 4000 });
        return;
      }
      const next = { ...childGuardianSettings, ...patch };
      setChildGuardianSettings(next);
      try {
        const map = JSON.parse(localStorage.getItem(CHILD_GUARDIAN_SETTINGS_KEY) ?? '{}');
        const safeMap = map && typeof map === 'object' ? map : {};
        safeMap[activeChild.child_id] = next;
        localStorage.setItem(CHILD_GUARDIAN_SETTINGS_KEY, JSON.stringify(safeMap));
      } catch { /* Speicher voll/gesperrt — Versand läuft trotzdem */ }
      void handleVerwalterSettingUpdate(kategorie, 'update', payload);
      showAppToast({ text: confirmMsg, type: 'success', durationMs: 2600 });
    };

    // Aufgabe 369: Verwalter setzt FSK 0 oder 6 fürs Kind — OHNE EUDI. Die Stufe
    // läuft Ende-zu-Ende verschlüsselt ans Kind (lokale Übernahme via
    // applyGuardianSetting 'fsk' → applyGuardianFsk) UND als Klartext-Feld
    // `fsk_level` an den Server, der damit Verzeichnis-Band + Inbox-Routing
    // aktualisiert. 12/16/18 bleiben EUDI-pflichtig (Kind selbst).
    const pushFskLevel = async (level: 0 | 6) => {
      if (!identity || childSettingSaving) return;
      // FSK ist kontoweit; childFsk ist die höchste Stufe über alle Geräte.
      if (childFsk === level) return;
      // 417e: Server liefert seit 374 keinen Kind-Schlüssel in linked_children —
      // auf den live gelernten/Kontakt-Schlüssel zurückfallen, sonst meldet das
      // FSK-Setzen „Schlüssel des Kindes fehlt", obwohl der Schlüssel da ist.
      // 503d: mindestens EIN Gerät des Kindes muss einen Schlüssel haben.
      const hasAnyKey = groupDevices.some(d => getChildPublicKey(d.child_id));
      if (!hasAnyKey) {
        showAppToast({ text: 'Konnte FSK nicht sicher senden — Schlüssel des Kindes fehlt.', type: 'danger', durationMs: 4000 });
        return;
      }
      setChildSettingSaving(true);
      try {
        // 503d: FSK an ALLE Geräte des Kindes (gleiche group_id). FSK ist
        // serverseitig kontoweit, muss aber je Geräte-Zeile als Klartext-Feld
        // `fsk_level` gesetzt UND der E2E-Payload je Gerät mit dessen eigenem
        // Schlüssel verschlüsselt werden.
        let anyOk = false;
        for (const d of groupDevices) {
          const childKey = getChildPublicKey(d.child_id);
          if (!childKey) continue;
          const ts = new Date().toISOString();
          // 694: Der FSK-Auftrag trägt seinen Setz-Zeitstempel im E2E-Payload mit
          // (JSON {level, ts}), damit das Kind einen veralteten, nie quittierten
          // Auftrag erkennt und einen neueren/EUDI-verbürgten Zustand nicht mehr
          // herunterstufen lässt (isStaleGuardianFsk). Server-`fsk_level` bleibt die
          // blanke Stufe.
          const payloadEncrypted = await encryptGuardianSettingPayload(d.child_id, childKey, JSON.stringify({ level, ts }));
          const sig = await signData(getSigningKey(identity), d.child_id + 'fsk' + ts);
          const resp = await fetch('/child-settings/update', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              guardian_id: identity.deviceId,
              child_id: d.child_id,
              kategorie: 'fsk',
              aktion: 'update',
              fsk_level: level,
              payload_encrypted: payloadEncrypted,
              signature: sig,
              timestamp: ts,
            }),
          });
          if (resp.ok) {
            anyOk = true;
            // 483h: FSK ist server-autoritativer Anker (greift dort sofort), die
            // lokale Übernahme am Kind-Gerät läuft über dieselbe Hold-und-Pull-Outbox
            // wie die übrigen Einstellungen (kein Server-Offline-Puffer).
            sendGuardianDelivery(
              d.child_id,
              settingDeliveryKey('fsk'),
              {
                type: 'child_settings_update',
                guardian_id: identity.deviceId,
                child_id: d.child_id,
                kategorie: 'fsk',
                aktion: 'update',
                payload_encrypted: payloadEncrypted,
              },
            );
          } else {
            const err = await resp.json().catch(() => ({}));
            console.error('child-settings/update FSK Fehler:', err);
          }
        }
        if (anyOk) {
          setLinkedChildren(prev => prev.map(c =>
            (c.group_id ?? c.child_id) === groupId ? { ...c, fsk_stufe: level } : c
          ));
          showAppToast({ text: level === 6 ? 'FSK 6 fürs Kind gesetzt' : 'FSK 0 fürs Kind gesetzt', type: 'success', durationMs: 2600 });
        } else {
          showAppToast({ text: 'FSK konnte nicht gesetzt werden.', type: 'danger', durationMs: 4000 });
        }
      } catch (err) {
        console.error('child-settings/update FSK Netzwerkfehler:', err);
      }
      setChildSettingSaving(false);
    };

    const currentNotif: ChildNotifSettings = childGuardianSettings.notifications ?? DEFAULT_CHILD_NOTIF;
    const toggleChildNotif = (key: keyof ChildNotifSettings) => {
      const next: ChildNotifSettings = { ...currentNotif, [key]: !currentNotif[key] };
      pushGuardianSetting('notifications', JSON.stringify(next), { notifications: next }, 'Benachrichtigungen ans Kind übernommen');
    };
    // 446f: Verwalter setzt Ruhezeiten fürs Kind (Schule, Schlaf). Das Kind sieht
    // sie, kann sie aber nicht abschalten — sie kommen E2E über den Verwalter-Kanal.
    const currentQuietHours: QuietHoursSettings = childGuardianSettings.quiet_hours ?? QUIET_HOURS_DEFAULTS;
    const setChildQuietHours = (next: QuietHoursSettings) => {
      pushGuardianSetting('quiet_hours', JSON.stringify(next), { quiet_hours: next }, 'Ruhezeiten ans Kind übernommen');
    };
    // 552h: Verwalter schaltet die Haus-„Gefällt-mir"/Upvote-Zähler fürs Kind frei.
    // Default aus (EU-Leitlinie 6.3.1.9) — der Schalter setzt 'room_likes' E2E ans Kind.
    const childRoomLikes = childGuardianSettings.room_likes === true;
    const toggleChildRoomLikes = () => {
      const next = !childRoomLikes;
      pushGuardianSetting('room_likes', next ? 'true' : 'false', { room_likes: next }, next ? 'Gefällt-mir im Haus freigeschaltet' : 'Gefällt-mir im Haus deaktiviert');
    };
    // 838: Verwalter erlaubt/sperrt das Öffnen von Links fürs FSK-0/6-Kind. Default
    // aus — bis der Verwalter freigibt, sieht das Kind Links als reinen Text. Wirkt
    // nur bei gelockten Kindern (FSK 0/6); ab FSK 12 steuert das Kind es selbst, der
    // Schalter wird darum nur für FSK < 12 gezeigt.
    const childAllowLinks = childGuardianSettings.allow_links === true;
    const toggleChildAllowLinks = () => {
      const next = !childAllowLinks;
      pushGuardianSetting('allow_links', next ? 'true' : 'false', { allow_links: next }, next ? 'Links für dein Kind erlaubt' : 'Links für dein Kind gesperrt');
    };
    // 694 (Aras-Grundsatz): Verwalter-Welt-Hebel — nur bei FSK-0/6-Kindern. Der
    // Verwalter darf die Welt (öffentlicher Feed) zusätzlich begrenzen ("limited",
    // nur FSK-0-Inhalte) oder ganz abschalten ("off"). Ab FSK 12 verschwindet der
    // Hebel — das echte Alter bestimmt, kein Verwalter-Eingriff mehr.
    const childWorldMode: 'on' | 'limited' | 'off' = childGuardianSettings.world ?? 'on';
    const WORLD_MODE_LABELS: Record<'on' | 'limited' | 'off', string> = {
      on: 'Welt an — normal, nach Alter gefiltert',
      limited: 'Welt begrenzt — nur die harmlosesten Inhalte',
      off: 'Welt aus — kein öffentlicher Feed',
    };
    const setChildWorldMode = (mode: 'on' | 'limited' | 'off') => {
      if (mode === childWorldMode) return;
      pushGuardianSetting('world', mode, { world: mode }, `Welt: „${WORLD_MODE_LABELS[mode]}" ans Kind übernommen`);
    };
    // 569a: Diagnose-Schalter fürs Kind entfernt — das Kind schaltet die Diagnose
    // auf seinem eigenen Gerät selbst (sie enthält keine Info über das Kind).

    const loadAuditLog = async () => {
      if (!identity) return;
      setChildAuditLoading(true);
      try {
        const ts = new Date().toISOString();
        const sig = await signData(getSigningKey(identity), activeChild.child_id + 'audit' + ts);
        const params = new URLSearchParams({ requester_id: identity.deviceId, signature: sig, timestamp: ts });
        const resp = await fetch(`/child-settings/audit/${encodeURIComponent(activeChild.child_id)}?${params}`);
        if (resp.ok) {
          const data = await resp.json();
          setChildAuditLog(data.audits ?? []);
        }
      } catch (err) {
        console.error('audit-log Fehler:', err);
      }
      setChildAuditLoading(false);
    };

    const handleSaveChildProfile = () => {
      if (!identity) return;
      setChildNameSaving(true);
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
      persistChildProfile(activeChild.child_id, { ...profile, updatedAt: new Date().toISOString() });
      // 368h: Das Kind-Profil läuft Ende-zu-Ende (PWCv1) — der Server sieht
      // keinen Klartext-Namen mehr. Pro Empfänger einmal verschlüsselt:
      //  - das Kind selbst (Schlüssel aus linked_children/auth_ok, Anker 283),
      //  - die Familien-Kontakte (Mit-Verwalter, Schlüssel aus dem
      //    auth_ok-family_contacts-Sync, lokal als Kontakt mit Public-Key).
      // Der Server pickt daraus Kind + zweiten Verwalter und leitet nur den
      // jeweiligen Ciphertext weiter. Ohne Empfänger-Schlüssel wird nichts
      // gesendet — kein Klartext-Fallback (server-blind).
      void (async () => {
        const profileJson = JSON.stringify(profile);
        const encrypted: Record<string, string> = {};
        const childKey = getChildPublicKey(activeChild.child_id);
        if (childKey) {
          try {
            encrypted[activeChild.child_id] = await encryptGuardianSettingPayload(
              activeChild.child_id, childKey, profileJson,
            );
          } catch { /* Schlüssel des Kindes unbrauchbar — Empfänger fällt weg */ }
        }
        // Familien-Kontakte (Kategorie 'family') mit Public-Key — der zweite
        // Verwalter ist hierüber erreichbar; weitere Familien-Kontakte schaden
        // nicht, der Server nutzt nur den passenden zweiten Verwalter.
        let famCats: Record<string, string[]> = {};
        try { famCats = JSON.parse(localStorage.getItem('aregoland_contact_categories') ?? '{}') || {}; } catch { famCats = {}; }
        for (const c of loadContacts()) {
          if (!c.deviceId || !c.publicKeyJwk || c.deviceId === identity.deviceId) continue;
          if (!Array.isArray(famCats[c.deviceId]) || !famCats[c.deviceId].includes('family')) continue;
          if (encrypted[c.deviceId]) continue;
          try {
            encrypted[c.deviceId] = await encryptGuardianSettingPayload(
              c.deviceId, c.publicKeyJwk, profileJson,
            );
          } catch { /* Kontakt-Schlüssel unbrauchbar — überspringen */ }
        }
        if (Object.keys(encrypted).length === 0) return;
        const syncMsg = JSON.stringify({
          type: 'child_profile_sync',
          child_id: activeChild.child_id,
          encrypted_profiles: encrypted,
        });
        const sendSync = (attempt: number) => {
          const wsRaw = (window as any).__aregolandWs;
          if (wsRaw && wsRaw.readyState === 1) {
            wsRaw.send(syncMsg);
          } else if (attempt < 3) {
            setTimeout(() => sendSync(attempt + 1), 1000 * Math.pow(2, attempt));
          }
        };
        sendSync(0);
        // 483l: Der frühere Server-Offline-Puffer (pending_child_sync, 48h) ist WEG.
        // Damit das Kind-Profil das Kind auch dann erreicht, wenn es beim Speichern
        // offline ist, wird es zusätzlich lokal gehalten und per Hold-und-Pull
        // (Inbox-Relay, Weck-Ruf + Backoff, App.tsx) ans Kind nachgestellt, bis es
        // signiert quittiert. `child_profile_sync` (oben) bleibt der validierte
        // Live-Weg ans Kind UND den zweiten Verwalter; die Outbox sichert das Kind
        // über lange Offline-Zeiten. Voraussetzung: ein für das Kind verschlüsselter
        // Ciphertext liegt vor (sonst kann das Kind nichts entschlüsseln).
        const childCipher = encrypted[activeChild.child_id];
        if (childCipher) {
          sendGuardianDelivery(
            activeChild.child_id,
            childProfileDeliveryKey(activeChild.child_id),
            {
              type: 'child_profile_sync',
              child_id: activeChild.child_id,
              from: identity.deviceId,
              encrypted_profile: childCipher,
            },
          );
        }
      })();
      // 368j (A3): KEIN Klartext-POST an /child-profile mehr — der Server hält
      // den Kind-Namen nicht länger im Klartext. Zustellung läuft komplett Ende-
      // zu-Ende: an die eigenen Verwalter-Geräte via persistChildProfile/Device-
      // Sync (oben), ans Kind + den zweiten Verwalter via child_profile_sync
      // (PWCv1, oben). Die lokale Liste aktualisieren wir direkt.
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
      setChildNameSaving(false);
      showAppToast({ text: t('settings.childNameSaved'), type: 'success', durationMs: 2500 });
    };

    const handleToggleNickSelfEdit = async () => {
      if (!identity || isFsk16Plus) return;
      const newVal = !childNickSelfEdit;
      try {
        const resp = await fetch('/child-settings', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ child_id: activeChild.child_id, parent_id: identity.deviceId, nickname_self_edit: newVal }),
        });
        if (resp.ok) {
          setChildNickSelfEdit(newVal);
          setLinkedChildren(prev => prev.map(c =>
            c.child_id === activeChild.child_id ? { ...c, nickname_self_edit: newVal } : c
          ));
        }
      } catch (err) { console.error('child-settings Fehler:', err); }
    };

    const handleToggleVisibleSpace = async (spaceId: string) => {
      // Aufgabe 1083: Eltern-Whitelist welche Raum-Layer das Kind im Kalender sieht.
      // Toggle aktualisiert die parent-seitige Map und schickt sie via /child-settings/update an das Kind.
      const current = childVisibleSpaceIds ?? parentSpaces.map(s => s.id);
      const next = current.includes(spaceId) ? current.filter(id => id !== spaceId) : [...current, spaceId];
      setChildVisibleSpaceIds(next);
      try {
        const map = JSON.parse(localStorage.getItem('aregoland_child_visible_spaces') ?? '{}');
        map[activeChild.child_id] = next;
        localStorage.setItem('aregoland_child_visible_spaces', JSON.stringify(map));
      } catch {}
      void handleVerwalterSettingUpdate('visible_spaces', 'update', JSON.stringify(next));
    };

    const handleToggleCallsEnabled = async () => {
      if (!identity) return;
      const newVal = !childCallsEnabled;
      try {
        const resp = await fetch('/child-settings', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ child_id: activeChild.child_id, parent_id: identity.deviceId, calls_enabled: newVal }),
        });
        if (resp.ok) {
          setChildCallsEnabled(newVal);
          setLinkedChildren(prev => prev.map(c =>
            c.child_id === activeChild.child_id ? { ...c, calls_enabled: newVal } : c
          ));
          // Der Server-Schalter oben ist die Wahrheitsquelle und setzt Anrufe dort
          // durch, wo der Server vermittelt (Weck-Ruf, Haus-Beitritt). Zusätzlich
          // ans Kind-Gerät zustellen: nur das gated den 1:1-Anruf, der direkt über
          // den Daten-Kanal läuft — da ist der Server nicht im Weg. Bewusst NACH
          // dem Server-POST und best-effort: fehlt der Kind-Schlüssel, bricht nur
          // diese Zustellung ab, der Server-Schalter bleibt gesetzt und das
          // Kind-Gerät zieht den Stand beim nächsten Start (/whoami).
          void handleVerwalterSettingUpdate('calls', 'update', String(newVal));
        }
      } catch (err) { console.error('child-settings calls_enabled Fehler:', err); }
    };

    // 417k/503c: Verwalter-Slot EINES Kind-Geräts lösen (signiert, /child-unlink).
    // Das Kinderkonto/Gerät selbst bleibt bestehen — es ist danach nur nicht mehr
    // mit diesem Verwalter verknüpft. Rückgabe { ok, code? } für den Aufrufer.
    const unlinkOneDevice = async (childId: string): Promise<{ ok: boolean; code?: string }> => {
      if (!identity) return { ok: false, code: 'no_identity' };
      const ts = new Date().toISOString();
      const sig = await signData(getSigningKey(identity), childId + 'child_unlink' + ts);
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
        // 483h: ganze gehaltene Verwalter→Kind-Outbox für dieses Gerät löschen.
        clearGuardianDeliveriesForChild(childId);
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
      setUnlinking(true);
      try {
        let anyOk = false;
        let lastErr = '';
        for (const d of groupDevices) {
          const r = await unlinkOneDevice(d.child_id);
          if (r.ok) anyOk = true; else lastErr = r.code ?? '';
        }
        if (anyOk) {
          setLinkedChildren(prev => prev.filter(c => (c.group_id ?? c.child_id) !== groupId));
          setShowUnlinkConfirm(false);
          setSelectedChild(null);
          setFamilyRefreshBump(v => v + 1);
        } else {
          showAppToast({ text: unlinkErrorMessage(lastErr), type: 'danger', durationMs: 7000 });
        }
      } catch (err) {
        console.error('child-unlink Fehler:', err);
        showAppToast({ text: 'Verknüpfung konnte nicht gelöst werden — keine Verbindung zum Server.', type: 'danger', durationMs: 5000 });
      }
      setUnlinking(false);
    };

    // 503c: Ein EINZELNES Gerät des Kindes entfernen. Bleiben weitere Geräte übrig,
    // bleibt das Kind in der Familie; war es das letzte (bzw. das gerade geöffnete
    // Hauptgerät), schließt die Detailansicht. Liste danach frisch vom Server holen.
    const handleRemoveDevice = async (deviceId: string) => {
      if (!identity || removingDevice) return;
      setRemovingDevice(true);
      try {
        const r = await unlinkOneDevice(deviceId);
        if (r.ok) {
          setLinkedChildren(prev => prev.filter(c => c.child_id !== deviceId));
          setRemoveDeviceTarget(null);
          if (deviceId === activeChild.child_id || groupDevices.length <= 1) setSelectedChild(null);
          setFamilyRefreshBump(v => v + 1);
        } else {
          setRemoveDeviceTarget(null);
          showAppToast({ text: unlinkErrorMessage(r.code ?? ''), type: 'danger', durationMs: 7000 });
        }
      } catch (err) {
        console.error('child-unlink (Gerät) Fehler:', err);
        setRemoveDeviceTarget(null);
        showAppToast({ text: 'Gerät konnte nicht entfernt werden — keine Verbindung zum Server.', type: 'danger', durationMs: 5000 });
      }
      setRemovingDevice(false);
    };

    const handleChildAvatarUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file || file.size > 500_000) return;
      const reader = new FileReader();
      reader.onload = () => setChildAvatarBase64(reader.result as string);
      reader.readAsDataURL(file);
      e.target.value = '';
    };

    return (
      <div className="flex flex-col h-full w-full bg-background text-fg font-sans">

        <AppHeader
          title={childDisplayName}
          titleIcon={
            <div className="w-8 h-8 rounded-full bg-icon-pink-solid flex items-center justify-center text-white font-bold text-sm overflow-hidden">
              {childAvatarBase64 ? <img src={childAvatarBase64} alt="" className="w-full h-full object-cover" /> : childInitial}
            </div>
          }
          onBack={() => { setSelectedChild(null); setChildFirstName(''); setChildLastName(''); setChildNickname(''); setChildStatus(''); setChildAddresses([]); setChildSocialLinks([]); setChildContactEntries([]); setChildAvatarBase64(null); setChildSettingsView('profile'); }}
          onOpenProfile={onOpenProfile}
          onOpenQRCode={onOpenQRCode}
          onOpenSettings={onOpenSettings}
          onOpenHelp={onOpenHelp}
        />

        <div className="flex border-b border-line bg-background sticky top-16 z-10">
          {[
            { id: 'profile' as const, label: 'Profil', icon: Pencil },
            { id: 'settings' as const, label: 'Einstellungen', icon: Settings },
            { id: 'audit' as const, label: 'Aktivit\u00e4t', icon: History },
          ].map(tab => (
            <button key={tab.id} onClick={() => { setChildSettingsView(tab.id); if (tab.id === 'audit') loadAuditLog(); }}
              className={`flex-1 flex items-center justify-center gap-1.5 py-3 text-sm font-medium transition-colors border-b-2 ${childSettingsView === tab.id ? 'text-accent border-accent' : 'text-fg-muted border-transparent hover:text-fg'}`}>
              <tab.icon size={14} /> {tab.label}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto p-4">
          <div className="space-y-4 max-w-lg mx-auto">
            <DeviceConfirmBanner />
            <StatusCard
              tone="accent"
              icon={<Shield size={20} aria-hidden="true" />}
              title={`FSK ${childFsk} — ${t('settings.childFskProtected')}`}
              description={t('settings.childFskUpgradeHint')}
            />
            <NoticeBox tone="info">
              <p className="font-medium text-fg mb-1">{t('settings.childFskSelfVerifyHelper')}</p>
              <p>{t('settings.childFskSelfVerifyStep')}</p>
            </NoticeBox>

            {/* PROFIL TAB */}
            {childSettingsView === 'profile' && <>
              <div className="flex justify-center">
                <div
                  role="button"
                  tabIndex={0}
                  aria-label="Profilbild ändern"
                  onClick={() => childAvatarInputRef.current?.click()}
                  onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); childAvatarInputRef.current?.click(); } }}
                  className="relative group cursor-pointer rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  <div className="w-24 h-24 rounded-full border-4 border-line shadow-xl bg-icon-pink-solid flex items-center justify-center overflow-hidden">
                    {childAvatarBase64 ? <img src={childAvatarBase64} alt="" className="w-full h-full object-cover" /> : <span className="text-3xl font-bold text-fg select-none">{childInitial}</span>}
                  </div>
                  {/* Ebene AUF dem Kind-Profilbild → Aufschrift auf Medien (0.1.27). */}
                  <div className={`absolute inset-0 ${MEDIA_SURFACE} rounded-full flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity`}><Camera size={24} aria-hidden="true" /></div>
                  <div className="absolute bottom-0 end-0 bg-icon-pink-solid p-1.5 rounded-full border-3 border-background text-white"><Camera size={12} aria-hidden="true" /></div>
                  {childAvatarBase64 && <Button variant="danger" onClick={(e) => { e.stopPropagation(); setChildAvatarBase64(null); }} className="absolute top-0 end-0 min-h-0 w-7 h-7 px-0 rounded-full border-2 border-background" aria-label="Avatar entfernen"><X size={10} aria-hidden="true" /></Button>}
                  <input ref={childAvatarInputRef} type="file" accept="image/*" className="hidden" onChange={handleChildAvatarUpload} />
                </div>
              </div>

              <SettingsCard className="space-y-3">
                <div className="flex items-center gap-2 mb-1"><Pencil size={16} className="text-icon-pink" /><h3 className="font-medium text-sm">{t('profile.personalData')}</h3></div>
                <div className="grid grid-cols-2 gap-2">
                  <input aria-label={t('settings.childFirstName')} type="text" value={childFirstName} onChange={e => setChildFirstName(e.target.value)} placeholder={t('settings.childFirstName')} className="w-full bg-surface-2 border border-line rounded-xl px-3 py-2.5 text-sm text-fg placeholder-fg-muted focus:outline-none focus:border-accent" />
                  <input aria-label={t('settings.childLastName')} type="text" value={childLastName} onChange={e => setChildLastName(e.target.value)} placeholder={t('settings.childLastName')} className="w-full bg-surface-2 border border-line rounded-xl px-3 py-2.5 text-sm text-fg placeholder-fg-muted focus:outline-none focus:border-accent" />
                </div>
                <div className="flex items-center gap-2">
                  <input aria-label={t('settings.childNickname')} type="text" value={childNickname} onChange={e => setChildNickname(e.target.value)} placeholder={t('settings.childNickname')} readOnly={isFsk16Plus} className={`flex-1 bg-surface-2 border border-line rounded-xl px-3 py-2.5 text-sm text-fg placeholder-fg-muted focus:outline-none focus:border-accent ${isFsk16Plus ? 'opacity-60 cursor-not-allowed' : ''}`} />
                  {isFsk16Plus && <Lock size={14} className="text-warning shrink-0" />}
                </div>
                {isFsk16Plus && <p className="text-[10px] text-warning">Spitzname wird ab FSK 16 vom Kind selbst verwaltet</p>}
                <input aria-label={t('profile.statusPlaceholder')} type="text" value={childStatus} onChange={e => setChildStatus(e.target.value)} placeholder={t('profile.statusPlaceholder')} className="w-full bg-surface-2 border border-line rounded-xl px-3 py-2.5 text-sm text-fg placeholder-fg-muted focus:outline-none focus:border-accent" />
              </SettingsCard>

              {/* Adressen */}
              <SettingsCard className="space-y-3">
                <div className="flex items-center gap-2 mb-1"><MapPin size={16} className="text-icon-blue" /><h3 className="font-medium text-sm">{t('profile.address')}</h3></div>
                {childAddresses.map((addr, idx) => (
                  <div key={idx} className="bg-surface-2 border border-line rounded-xl p-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-icon-blue">{addr.label}</span>
                      <button onClick={() => setChildAddresses(prev => prev.filter((_, i) => i !== idx))} aria-label="Adresse entfernen" className="p-1 text-fg-muted hover:text-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"><Trash2 size={12} aria-hidden="true" /></button>
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      <input aria-label={t('profile.street')} type="text" value={addr.street} onChange={e => setChildAddresses(prev => prev.map((a, i) => i === idx ? { ...a, street: e.target.value } : a))} placeholder="Stra\u00dfe" className="col-span-2 bg-surface-2 border border-line rounded-lg px-2 py-1.5 text-xs text-fg placeholder-fg-muted focus:outline-none focus:border-accent" />
                      <input aria-label={t('profile.houseNumber')} type="text" value={addr.houseNumber} onChange={e => setChildAddresses(prev => prev.map((a, i) => i === idx ? { ...a, houseNumber: e.target.value } : a))} placeholder="Nr." className="bg-surface-2 border border-line rounded-lg px-2 py-1.5 text-xs text-fg placeholder-fg-muted focus:outline-none focus:border-accent" />
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      <input aria-label={t('profile.zip')} type="text" value={addr.zipCode} onChange={e => setChildAddresses(prev => prev.map((a, i) => i === idx ? { ...a, zipCode: e.target.value } : a))} placeholder="PLZ" className="bg-surface-2 border border-line rounded-lg px-2 py-1.5 text-xs text-fg placeholder-fg-muted focus:outline-none focus:border-accent" />
                      <input aria-label={t('profile.city')} type="text" value={addr.city} onChange={e => setChildAddresses(prev => prev.map((a, i) => i === idx ? { ...a, city: e.target.value } : a))} placeholder="Stadt" className="col-span-2 bg-surface-2 border border-line rounded-lg px-2 py-1.5 text-xs text-fg placeholder-fg-muted focus:outline-none focus:border-accent" />
                    </div>
                  </div>
                ))}
                <button onClick={() => setChildAddresses(prev => [...prev, { label: 'Zuhause', street: '', houseNumber: '', zipCode: '', city: '', country: 'Deutschland' }])} className="w-full flex items-center justify-center gap-2 py-2.5 border border-line border-dashed rounded-xl text-fg-muted hover:text-fg hover:border-accent text-xs font-medium">
                  <Plus size={14} /> {t('profile.addAddress')}
                </button>
              </SettingsCard>

              {/* Social Media */}
              <SettingsCard className={`space-y-3 ${isFsk16Plus ? 'opacity-60' : ''}`}>
                <div className="flex items-center gap-2 mb-1"><LinkIcon size={16} className="text-icon-violet" /><h3 className="font-medium text-sm">{t('profile.socialMedia')}</h3>{isFsk16Plus && <Lock size={12} className="text-warning ms-auto" />}</div>
                {isFsk16Plus && <p className="text-[10px] text-warning">Ab FSK 16 wird Social Media vom Kind selbst verwaltet</p>}
                {childSocialLinks.map((link, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <input aria-label={t('settings.familySocialPlatform')} type="text" value={link.platform} readOnly className="w-20 bg-surface-2 border border-line rounded-lg px-2 py-2 text-xs text-fg-muted" />
                    <input aria-label={t('settings.familySocialUsername')} type="text" value={link.username} onChange={e => { if (!isFsk16Plus) setChildSocialLinks(prev => prev.map((l, i) => i === idx ? { ...l, username: e.target.value } : l)); }} readOnly={isFsk16Plus} placeholder="@username" className="flex-1 bg-surface-2 border border-line rounded-lg px-2 py-2 text-xs text-fg placeholder-fg-muted focus:outline-none focus:border-accent" />
                    {!isFsk16Plus && <button onClick={() => setChildSocialLinks(prev => prev.filter((_, i) => i !== idx))} aria-label="Social-Media-Eintrag entfernen" className="p-1 text-fg-muted hover:text-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"><Trash2 size={12} aria-hidden="true" /></button>}
                  </div>
                ))}
                {!isFsk16Plus && <button onClick={() => setChildSocialLinks(prev => [...prev, { platform: 'instagram', username: '' }])} className="w-full flex items-center justify-center gap-2 py-2.5 border border-line border-dashed rounded-xl text-fg-muted hover:text-fg hover:border-accent text-xs font-medium"><Plus size={14} /> {t('profile.addSocial')}</button>}
              </SettingsCard>

              {/* Kontaktdaten */}
              <SettingsCard className={`space-y-3 ${isFsk16Plus ? 'opacity-60' : ''}`}>
                <div className="flex items-center gap-2 mb-1"><Phone size={16} className="text-icon-green" /><h3 className="font-medium text-sm">{t('profile.contact')}</h3>{isFsk16Plus && <Lock size={12} className="text-warning ms-auto" />}</div>
                {isFsk16Plus && <p className="text-[10px] text-warning">Ab FSK 16 werden Kontaktdaten vom Kind selbst verwaltet</p>}
                {childContactEntries.map((entry, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <SelectField
                      value={entry.type}
                      onChange={type => { if (!isFsk16Plus) setChildContactEntries(prev => prev.map((c, i) => i === idx ? { ...c, type } : c)); }}
                      disabled={isFsk16Plus}
                      ariaLabel={t('settings.familyContactType')}
                      size="sm"
                      className="w-28"
                      options={[
                        { value: 'phone', label: 'Telefon' },
                        { value: 'mobile', label: 'Handy' },
                        { value: 'email', label: 'E-Mail' },
                      ]}
                    />
                    <input aria-label={t('settings.familyContactValue')} type="text" value={entry.value} onChange={e => { if (!isFsk16Plus) setChildContactEntries(prev => prev.map((c, i) => i === idx ? { ...c, value: e.target.value } : c)); }} readOnly={isFsk16Plus} placeholder="Wert" className="flex-1 bg-surface-2 border border-line rounded-lg px-2 py-2 text-xs text-fg placeholder-fg-muted focus:outline-none focus:border-accent" />
                    {!isFsk16Plus && <button onClick={() => setChildContactEntries(prev => prev.filter((_, i) => i !== idx))} aria-label="Kontakt-Eintrag entfernen" className="p-1 text-fg-muted hover:text-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"><Trash2 size={12} aria-hidden="true" /></button>}
                  </div>
                ))}
                {!isFsk16Plus && <button onClick={() => setChildContactEntries(prev => [...prev, { type: 'mobile', label: 'Privat', value: '' }])} className="w-full flex items-center justify-center gap-2 py-2.5 border border-line border-dashed rounded-xl text-fg-muted hover:text-fg hover:border-accent text-xs font-medium"><Plus size={14} /> {t('profile.addContact')}</button>}
              </SettingsCard>

              {/* Spitzname-Toggle */}
              <SettingsCard className="space-y-3">
                <SettingRow
                  title={t('settings.childNicknameSelfEdit')}
                  description={t('settings.childNicknameSelfEditHint')}
                  checked={childNickSelfEdit || isFsk16Plus}
                  onChange={() => void handleToggleNickSelfEdit()}
                  disabled={isFsk16Plus}
                />
                {isFsk16Plus && <NoticeBox tone="accent">{t('settings.childNicknameFsk16Auto')}</NoticeBox>}
              </SettingsCard>

              <Button onClick={handleSaveChildProfile} disabled={childNameSaving} block size="lg">
                <Save size={18} /> {childNameSaving ? '...' : 'Profil speichern'}
              </Button>

              <NoticeBox tone="accent" icon={<Bell size={18} aria-hidden="true" />}>
                {t('settings.childActionInfo')}
              </NoticeBox>

              <SettingsCard>
                {/* 417: Öffentliche Aregoland-ID (AL-…) statt interner Geräte-ID —
                    konsistent mit Profil/QR, wo der Nutzer überall die AL-ID sieht. */}
                <p className="text-[10px] text-fg-muted uppercase tracking-wider mb-1">AL-ID</p>
                <p className="text-sm text-fg-muted font-mono">{activeChild.al_id ?? activeChild.child_id}</p>
              </SettingsCard>
            </>}

            {/* EINSTELLUNGEN TAB */}
            {childSettingsView === 'settings' && <>
              {/* Aufgabe 369 / 694: Altersfreigabe (FSK 0/6) + Welt-Hebel — nur bei
                  FSK-0/6-Kindern. Ab FSK 12 hat sich das Kind selbst (später per
                  EUDI) ausgewiesen; dann kein Verwalter-Eingriff mehr (Aras-Grundsatz),
                  die Karte zeigt nur noch einen Hinweis. */}
              <CollapsibleSection
                variant="card"
                title="Altersfreigabe (FSK)"
                leading={<SectionTile icon={ShieldCheck} tone="green" />}
                isOpen={openChildSection === 'fsk'}
                onToggle={() => toggleChildSection('fsk')}
              >
                <div className="p-3 space-y-3">
                  {childFsk >= 12 ? (
                    <NoticeBox tone="info" icon={<ShieldCheck size={18} aria-hidden="true" />}>
                      Dein Kind hat sich selbst mit dem digitalen Altersnachweis ausgewiesen (FSK {childFsk}). Ab FSK 12 bestimmt es seine Altersfreigabe und die Welt selbst — hier gibt es für dich nichts mehr einzustellen.
                    </NoticeBox>
                  ) : (
                    <>
                      <p className="text-xs text-fg-muted">Du entscheidest, ob dein Kind nur Inhalte ab 0 (für die Kleinsten) oder ab 6 Jahren sieht. Höhere Stufen (12/16/18) kommen später über den digitalen Altersnachweis (EUDI) — die stellt das Kind dann selbst.</p>
                      <ChoicePills<'0' | '6'>
                        ariaLabel="Altersfreigabe fürs Kind wählen"
                        value={(String(activeChild.fsk_stufe ?? 0)) as '0' | '6'}
                        onChange={(v) => void pushFskLevel(Number(v) as 0 | 6)}
                        options={[
                          { value: '0', label: 'FSK 0 · unter 6 Jahren' },
                          { value: '6', label: 'FSK 6 · ab 6 Jahren' },
                        ]}
                      />
                      {/* 694: Verwalter-Welt-Hebel — begrenzen oder ganz abschalten. */}
                      <div className="pt-1">
                        <p className="text-xs font-medium text-fg mb-1">Welt (öffentlicher Feed)</p>
                        <p className="text-xs text-fg-muted mb-2">Du kannst die Welt für dein Kind zusätzlich begrenzen oder ganz abschalten.</p>
                        <ChoicePills<'on' | 'limited' | 'off'>
                          ariaLabel="Welt fürs Kind einstellen"
                          value={childWorldMode}
                          onChange={(v) => setChildWorldMode(v)}
                          options={[
                            { value: 'on', label: 'An' },
                            { value: 'limited', label: 'Begrenzt' },
                            { value: 'off', label: 'Aus' },
                          ]}
                        />
                      </div>
                    </>
                  )}
                </div>
              </CollapsibleSection>
              <CollapsibleSection
                variant="card"
                title="Verwalter-Einstellungen"
                leading={<SectionTile icon={Settings} tone="pink" />}
                isOpen={openChildSection === 'guardianSettings'}
                onToggle={() => toggleChildSection('guardianSettings')}
              >
                <div className="p-3 space-y-3">
                  <p className="text-xs text-fg-muted">Einstellungen für das Kinderkonto ändern.</p>
                  <SettingsCard padding="none" className="divide-y divide-line">
                    <ActionRow
                      icon={<Bell size={16} aria-hidden="true" />}
                      iconTone="accent"
                      title="Benachrichtigungen"
                      subtitle={[currentNotif.push && 'Push', currentNotif.messages && 'Nachrichten', currentNotif.calls && 'Anrufe', currentNotif.sounds && 'Töne'].filter(Boolean).join(', ') || 'Alle aus'}
                      actionLabel="Ändern"
                      actionAriaLabel={`Benachrichtigungen für ${childDisplayName} ändern`}
                      onAction={() => setSettingDialog('notifications')}
                    />
                    <ActionRow
                      icon={<Moon size={16} aria-hidden="true" />}
                      iconTone="accent"
                      title="Ruhezeiten"
                      subtitle={currentQuietHours.enabled && currentQuietHours.windows.length > 0 ? `${currentQuietHours.windows.length} Zeitfenster aktiv` : 'Aus'}
                      actionLabel="Ändern"
                      actionAriaLabel={`Ruhezeiten für ${childDisplayName} ändern`}
                      onAction={() => setSettingDialog('quiet_hours')}
                    />
                    <ActionRow
                      icon={<Globe size={16} aria-hidden="true" />}
                      iconTone="accent"
                      title="Sprache"
                      subtitle={childGuardianSettings.language ? languageName(childGuardianSettings.language) : 'Noch nicht gesetzt'}
                      actionLabel="Ändern"
                      actionAriaLabel={`App-Sprache für ${childDisplayName} ändern`}
                      onAction={() => { setLangQuery(''); setSettingDialog('language'); }}
                    />
                    <ActionRow
                      icon={<LayoutGrid size={16} aria-hidden="true" />}
                      iconTone="accent"
                      title="Start-Bildschirm"
                      subtitle={childGuardianSettings.start_screen ? (START_SCREEN_LABELS[childGuardianSettings.start_screen] ?? childGuardianSettings.start_screen) : 'Noch nicht gesetzt'}
                      actionLabel="Ändern"
                      actionAriaLabel={`Start-Bildschirm für ${childDisplayName} ändern`}
                      onAction={() => setSettingDialog('start_screen')}
                    />
                  </SettingsCard>
                  <SettingRow
                    title="Anrufe"
                    description={childCallsEnabled ? 'Anrufe erlaubt' : 'Anrufe deaktiviert'}
                    checked={childCallsEnabled}
                    onChange={() => void handleToggleCallsEnabled()}
                    disabled={childSettingSaving}
                  />
                  {/* 552h: Gefällt-mir/Upvote im Haus — für Kinder per Default aus
                      (EU-Leitlinie 6.3.1.9). Der Verwalter schaltet die Zähler hier
                      bewusst frei. */}
                  <SettingRow
                    title="Gefällt-mir im Haus"
                    description={childRoomLikes ? 'Dein Kind sieht und nutzt die Gefällt-mir-Knöpfe' : 'Aus — keine Gefällt-mir-Zähler im Haus'}
                    checked={childRoomLikes}
                    onChange={toggleChildRoomLikes}
                    disabled={childSettingSaving}
                  />
                  {/* 838: Links erlauben — für FSK-0/6-Kinder steuert der Verwalter,
                      ob Links klickbar sind (Default aus = Links als reiner Text). Ab
                      FSK 12 entscheidet das Kind selbst, darum nur für FSK < 12. */}
                  {childFsk < 12 && (
                    <SettingRow
                      title="Links erlauben"
                      description={childAllowLinks ? 'Dein Kind kann Links antippen und öffnen' : 'Aus — Links werden deinem Kind nur als Text gezeigt'}
                      checked={childAllowLinks}
                      onChange={toggleChildAllowLinks}
                      disabled={childSettingSaving}
                    />
                  )}
                  {/* 569a: Diagnose-Schalter fürs Kind entfernt — das Kind schaltet
                      die Diagnose selbst (Hilfe → Diagnose), sie enthält keine Info
                      über das Kind, nur technische Geräte-/Verbindungs-Schritte. */}
                </div>
              </CollapsibleSection>

              {/* 464: Kontakte freigeben — der Verwalter gibt dem Kind direkt einen
                  seiner eigenen Kontakte. Schließt die Lücke aus Aufgabe 464: ein
                  „Teilen" auf ein gelocktes Kind verschwand still; hier ist der
                  sichtbare, freigebende Weg in den Einstellungen. Nur für gelockte
                  Kinder (FSK < 12) — ab 12 entscheidet das Kind selbst (Teilen). */}
              {/* 464/510i: „Kontakte freigeben" als aufklappbare Karte (Struktur A).
                  Die Freigabe-/Widerruf-Liste ist ein Spezial-Listenfeld (kein
                  kanonisches Pendant); Erfolg/Fehler laufen über NoticeBox. */}
              <CollapsibleSection
                variant="card"
                title="Kontakte freigeben"
                leading={<SectionTile icon={UserPlus} tone="green" />}
                isOpen={openChildSection === 'releaseContacts'}
                onToggle={() => toggleChildSection('releaseContacts')}
              >
                <div className="p-3 space-y-3">
                {childFsk < 12 ? (
                  <>
                    <p className="text-xs text-fg-muted">Gib {childDisplayName} einen deiner eigenen Kontakte. Dein Kind bekommt ihn sofort — ohne dass es selbst etwas bestätigen muss.</p>
                    {releaseDone && (
                      <NoticeBox tone="accent" icon={<Check size={16} aria-hidden="true" />}>
                        {releaseDone} ist jetzt bei {childDisplayName} freigegeben.
                      </NoticeBox>
                    )}
                    {releaseFailed && (
                      <NoticeBox tone="danger" icon={<AlertTriangle size={16} aria-hidden="true" />}>
                        Das Freigeben hat nicht geklappt. Bitte gleich nochmal versuchen.
                      </NoticeBox>
                    )}
                    {releasableContacts.length === 0 ? (
                      <p className="text-xs text-fg-muted text-center py-4">Du hast noch keine eigenen Kontakte, die du freigeben kannst. Füge zuerst selbst jemanden hinzu.</p>
                    ) : (
                      <SettingsCard padding="none" className="divide-y divide-line max-h-72 overflow-y-auto">
                      {releasableContacts.map(c => {
                        const already = releasedContactIds.has(c.deviceId);
                        const busy = releaseBusyId === c.deviceId;
                        const nm = contactName(c);
                        return (
                          // 478: Schon freigegebene Kontakte sind jetzt antippbar zum
                          // Zurückziehen (vorher nur deaktiviert). Nicht-freigegebene
                          // wie bisher zum Freigeben.
                          <button key={c.deviceId} onClick={() => already ? setRevokeReleaseTarget({ deviceId: c.deviceId, name: nm }) : void handleReleaseContact(c)} disabled={busy || releaseBusyId !== null || revokeReleaseBusy}
                            aria-label={already ? `${nm} bei ${childDisplayName} nicht mehr freigeben — Freigabe zurückziehen` : `${nm} bei ${childDisplayName} freigeben`}
                            className="w-full p-4 flex items-center justify-between gap-3 hover:bg-surface-2 transition-colors text-start min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60">
                            <div className="flex items-center gap-3 min-w-0">
                              <div className="w-9 h-9 rounded-full bg-icon-blue-solid flex items-center justify-center text-white font-bold text-xs shrink-0" aria-hidden="true">{(nm[0] || '?').toUpperCase()}</div>
                              <div className="min-w-0"><p className="text-sm font-medium truncate">{nm}</p>{already && <p className="text-xs text-fg-muted">Freigegeben — tippen zum Zurückziehen</p>}</div>
                            </div>
                            {already ? <UserMinus size={18} className="text-danger shrink-0" aria-hidden="true" /> : busy ? <span className="text-xs text-fg-muted" aria-hidden="true">…</span> : <Plus size={18} className="text-accent shrink-0" aria-hidden="true" />}
                          </button>
                        );
                      })}
                      </SettingsCard>
                    )}
                  </>
                ) : (
                  <NoticeBox tone="accent" icon={<UserPlus size={18} aria-hidden="true" />}>
                    Ab FSK 12 entscheidet {childDisplayName} selbst über Kontakte. Öffne den Kontakt in „Menschen" und nutze „Teilen" — dein Kind nimmt ihn dann selbst an.
                  </NoticeBox>
                )}
                </div>
              </CollapsibleSection>

              {/* Sichtbare Kalender-Layer (Aufgabe 1083) — Eltern-Whitelist welche
                  Räume das Kind im Kalender sieht. 510i: Struktur A — aufklappbare
                  Karte, Schalter je Raum als kanonische SettingRow. */}
              <CollapsibleSection
                variant="card"
                title="Sichtbare Kalender-Layer"
                leading={<SectionTile icon={Layers} tone="blue" />}
                isOpen={openChildSection === 'calendarLayers'}
                onToggle={() => toggleChildSection('calendarLayers')}
              >
                <div className="p-3 space-y-3">
                  <p className="text-xs text-fg-muted">Wähle aus, welche Raum-Kalender im Kalender deines Kindes erscheinen.</p>
                  {parentSpaces.length === 0 ? (
                    <p className="text-xs text-fg-muted text-center py-4">Du bist in keinen Räumen — sobald du einem Raum beitrittst, kannst du hier festlegen, ob dein Kind den Kalender-Layer sieht.</p>
                  ) : (
                    <SettingsCard padding="none" className="divide-y divide-line">
                      {parentSpaces.map(sp => {
                        // childVisibleSpaceIds === null → alles sichtbar (Default).
                        const visible = childVisibleSpaceIds === null ? true : childVisibleSpaceIds.includes(sp.id);
                        return (
                          <div key={sp.id} className="p-4">
                            <SettingRow
                              title={sp.name}
                              description={visible ? 'Im Kind-Kalender sichtbar' : 'Versteckt'}
                              checked={visible}
                              onChange={() => handleToggleVisibleSpace(sp.id)}
                              disabled={childSettingSaving}
                            />
                          </div>
                        );
                      })}
                    </SettingsCard>
                  )}
                </div>
              </CollapsibleSection>

              <NoticeBox tone="warning" icon={<ShieldCheck size={18} aria-hidden="true" />}>
                <p className="font-medium">Kinderschutz aktiv</p>
                <p>FSK-Feature-Locks koennen nicht umgangen werden. E2E-Verschluesselung bleibt aktiv. Kein Zugriff auf Chat-Inhalte.</p>
              </NoticeBox>

              {/* 503c: Geräte des Kindes — ein Kind kann mehrere Geräte haben (alle
                  mit demselben Account-Anker). Hier listet der Verwalter sie und kann
                  ein einzelnes Gerät entfernen (löst nur dessen Verwalter-Slot). */}
              {/* 503c/510i: Geräte des Kindes — aufklappbare Karte (Struktur A),
                  je Gerät zwei ActionRows: der Steckbrief mit „Entfernen" (löst
                  nur dessen Verwalter-Slot) und darunter „Umbenennen". */}
              <CollapsibleSection
                variant="card"
                title="Geräte"
                leading={<SectionTile icon={Smartphone} tone="cyan" />}
                isOpen={openChildSection === 'devices'}
                onToggle={() => toggleChildSection('devices')}
              >
                <div className="p-3 space-y-3">
                  <p className="text-xs text-fg-muted">{groupDevices.length > 1
                    ? `${childDisplayName} ist auf ${groupDevices.length} Geräten angemeldet. Du kannst ein einzelnes Gerät entfernen — die anderen bleiben mit dir verknüpft.`
                    : `${childDisplayName} ist auf einem Gerät angemeldet.`}</p>
                  {/* 941 (Schritt B+C): Steckbrief statt AL-ID. Vorher stand hier
                      in JEDER Zeile derselbe Text (die AL-ID gehört der PERSON,
                      nicht dem Gerät) — Aras konnte nicht erkennen, welches Gerät
                      welches ist, und damit auch nicht, welches er gefahrlos
                      entfernt. Jetzt: Name groß, darunter Art (Symbol UND Wort),
                      zuletzt gesehen und App-Version; der Name ist änderbar. */}
                  <SettingsCard padding="none" className="divide-y divide-line">
                    {groupDevices.map((d) => {
                      const card = childDeviceCards.get(d.child_id);
                      const label = card?.label ?? 'Gerät';
                      // 717: Gruppen-Repräsentant = ältestes Gerät des Kindes (der
                      // Server liefert es als group_id) — das ist zugleich das
                      // automatisch gewählte Hauptgerät.
                      const isRepresentative = d.child_id === groupId;
                      const seen = formatDeviceLastSeen(card?.lastSeenAt ?? null, t, i18n.language);
                      const KindIcon = deviceKindIcon(card?.kind);
                      const details = [
                        card?.art,
                        seen ? `zuletzt gesehen ${seen}` : null,
                        card?.appVersion ? `App ${card.appVersion}` : null,
                        isRepresentative ? 'Hauptgerät' : null,
                      ].filter(Boolean).join(' · ');
                      const isRenamingThis = renamingDeviceId === d.child_id;
                      return (
                        <div key={d.child_id}>
                          <ActionRow
                            icon={<KindIcon size={16} aria-hidden="true" />}
                            title={label}
                            subtitle={details || 'Steckbrief noch nicht angekommen'}
                            actionLabel="Entfernen"
                            actionAriaLabel={`Gerät ${label} von ${childDisplayName} entfernen`}
                            actionVariant="danger"
                            onAction={() => setRemoveDeviceTarget({ deviceId: d.child_id, label })}
                          />
                          {isRenamingThis ? (
                            <div className="flex items-center gap-2 p-3">
                              <input
                                type="text"
                                value={renameDeviceValue}
                                onChange={(e) => setRenameDeviceValue(e.target.value)}
                                maxLength={60}
                                autoFocus
                                aria-label={`Neuer Name für ${label}`}
                                className="flex-1 min-w-0 px-3 py-2 bg-surface-2 border border-line rounded-xl text-sm text-fg focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                              />
                              <Button size="icon" onClick={() => commitChildDeviceRename(d.child_id)} aria-label="Namen speichern">
                                <Check size={16} aria-hidden="true" />
                              </Button>
                              <Button variant="secondary" size="icon" onClick={() => setRenamingDeviceId(null)} aria-label="Umbenennen abbrechen">
                                <X size={16} aria-hidden="true" />
                              </Button>
                            </div>
                          ) : (
                            <ActionRow
                              icon={<Pencil size={16} aria-hidden="true" />}
                              title="Umbenennen"
                              subtitle={label}
                              actionLabel="Ändern"
                              actionAriaLabel={`Gerät ${label} umbenennen`}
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
                      Aras' Befund war „umständlich". Nur unter FSK 12: ab 12 macht
                      das Kind das über seine EIGENE EUDI-Identifikation (der Server
                      weist den Verwalter-Abruf dann ab, child_self_verified). */}
                  {childFsk < 12 && (
                    <ReplaceChildDeviceCard
                      t={t}
                      childId={groupId}
                      childName={childDisplayName}
                      onReplaced={() => setFamilyRefreshBump(v => v + 1)}
                    />
                  )}
                </div>
              </CollapsibleSection>

              {/* 417k/510i: Verknüpfung lösen — aufklappbare Karte (Struktur A),
                  Gefahr-Aktion als kanonische ActionRow. */}
              <CollapsibleSection
                variant="card"
                title="Verknüpfung lösen"
                leading={<SectionTile icon={Trash2} tone="pink" />}
                isOpen={openChildSection === 'unlink'}
                onToggle={() => toggleChildSection('unlink')}
              >
                <div className="p-3 space-y-3">
                  <p className="text-xs text-fg-muted">Entfernt {childDisplayName} aus deiner Familie. Das Kinderkonto selbst bleibt bestehen — es ist danach nur nicht mehr mit dir verknüpft. Du kannst es jederzeit neu verknüpfen.</p>
                  <SettingsCard padding="none">
                    <ActionRow
                      icon={<Trash2 size={16} aria-hidden="true" />}
                      iconTone="danger"
                      title="Verknüpfung lösen"
                      subtitle={`${childDisplayName} aus der Familie entfernen`}
                      actionLabel="Lösen"
                      actionAriaLabel={`Verknüpfung zu ${childDisplayName} lösen`}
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
                <div className="p-4 border-b border-line flex items-center justify-between">
                  <div className="flex items-center gap-2"><History size={16} className="text-icon-pink" /><h3 className="font-medium text-sm">Aenderungsverlauf</h3></div>
                  <button onClick={loadAuditLog} className="text-xs text-accent hover:brightness-110">Aktualisieren</button>
                </div>
                {childAuditLoading ? (
                  <div className="p-8 text-center text-fg-muted text-sm">Lade...</div>
                ) : childAuditLog.length === 0 ? (
                  <div className="p-8 text-center text-fg-muted text-sm">
                    <History size={32} className="mx-auto mb-2 opacity-30" />
                    Noch keine Aenderungen protokolliert.
                  </div>
                ) : (
                  <div className="divide-y divide-line max-h-96 overflow-y-auto">
                    {childAuditLog.map(entry => (
                      <div key={entry.id} className="p-3 hover:bg-surface-2">
                        <div className="flex items-center justify-between mb-1">
                          <span className="text-xs font-medium text-accent bg-accent-soft px-2 py-0.5 rounded">{auditEntryLabel(entry.kategorie, entry.aktion)}</span>
                          <span className="text-[10px] text-fg-muted">{new Date(entry.zeitstempel).toLocaleString('de-DE')}</span>
                        </div>
                        {/* 368l: Klartext-Name aus dem lokalen, geräte-synchronen Detail-Verlauf
                            (der Server hält ihn nicht). Fehlt er, bleibt nur die Art sichtbar. */}
                        {auditDetailMap.get(entry.id) && (
                          <p className="text-xs text-fg">{auditDetailMap.get(entry.id)}</p>
                        )}
                        <p className="text-[10px] text-fg-muted mt-0.5">von {entry.guardian_id === identity?.deviceId ? 'dir' : 'einem anderen Verwalter'}</p>
                      </div>
                    ))}
                  </div>
                )}
              </SettingsCard>
              <button onClick={async () => {
                if (!identity) return;
                try {
                  const ts = new Date().toISOString();
                  const sig = await signData(getSigningKey(identity), activeChild.child_id + 'export' + ts);
                  const params = new URLSearchParams({ requester_id: identity.deviceId, signature: sig, timestamp: ts });
                  const resp = await fetch(`/child-settings/export/${encodeURIComponent(activeChild.child_id)}?${params}`);
                  if (resp.ok) {
                    const data = await resp.json();
                    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url; a.download = `datenexport-${activeChild.child_id}.json`; a.click();
                    URL.revokeObjectURL(url);
                  }
                } catch (err) { console.error('DSGVO-Export Fehler:', err); }
              }} className="w-full bg-surface-2 text-fg hover:brightness-110 font-medium py-3 rounded-2xl transition-colors flex items-center justify-center gap-2 text-sm">
                <Download size={16} /> DSGVO-Datenexport (Art. 20)
              </button>
            </>}
          </div>
        </div>

        {/* Aufgabe 80: Sprache wählen */}
        <CenteredDialog open={settingDialog === 'language'} onClose={() => setSettingDialog(null)} size="sm" ariaLabel="App-Sprache fürs Kind wählen">
          <DialogTitle className="text-lg font-bold mb-1">App-Sprache wählen</DialogTitle>
          <DialogDescription className="text-sm text-fg-muted mb-3">Diese Sprache wird auf dem Gerät deines Kindes eingestellt.</DialogDescription>
          <div className="relative mb-3">
            <Search size={16} className="absolute start-3 top-1/2 -translate-y-1/2 text-fg-muted" aria-hidden="true" />
            <input
              type="text"
              value={langQuery}
              onChange={(e) => setLangQuery(e.target.value)}
              aria-label="Sprache suchen"
              placeholder="Sprache suchen…"
              className="w-full bg-surface-2 border border-line rounded-lg ps-9 pe-3 py-2 text-sm min-h-[44px] focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
            />
          </div>
          <div className="max-h-72 overflow-y-auto -mx-1 px-1 space-y-1">
            {LANGUAGES.filter(l => l.name.toLowerCase().includes(langQuery.trim().toLowerCase()) || l.code.includes(langQuery.trim().toLowerCase())).map(l => {
              const active = childGuardianSettings.language === l.code;
              return (
                <button key={l.code}
                  onClick={() => { pushGuardianSetting('language', l.code, { language: l.code }, `Sprache „${l.name}" ans Kind übernommen`); setSettingDialog(null); }}
                  aria-label={`Sprache ${l.name} wählen`}
                  className={`w-full flex items-center gap-3 p-3 rounded-xl text-start min-h-[44px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${active ? 'bg-accent-soft border border-accent/40' : 'hover:bg-surface-2 border border-transparent'}`}>
                  <span className="text-2xl" aria-hidden="true">{l.flag}</span>
                  <span className="flex-1 text-sm font-medium">{l.name}</span>
                  {active && <Check size={16} className="text-accent" aria-hidden="true" />}
                </button>
              );
            })}
          </div>
        </CenteredDialog>

        {/* 478: Freigabe eines Kontakts zurückziehen — Bestätigung */}
        <CenteredDialog open={!!revokeReleaseTarget} onClose={() => { if (!revokeReleaseBusy) setRevokeReleaseTarget(null); }} size="sm" ariaLabel="Kontakt-Freigabe zurückziehen">
          <div className="flex items-center gap-3 mb-1">
            <div className="p-3 bg-danger-soft rounded-full text-danger shrink-0" aria-hidden="true"><UserMinus size={22} /></div>
            <DialogTitle className="text-lg font-bold">Freigabe zurückziehen</DialogTitle>
          </div>
          <DialogDescription className="text-sm text-fg-muted mb-4">
            {revokeReleaseTarget?.name} wird bei {childDisplayName} entfernt. Die beiden können sich danach nicht mehr schreiben oder anrufen.
          </DialogDescription>
          <div className="flex flex-col gap-2">
            <Button variant="danger" block disabled={revokeReleaseBusy}
              onClick={() => { if (revokeReleaseTarget) void handleRevokeRelease(revokeReleaseTarget.deviceId); }}>
              {revokeReleaseBusy ? 'Wird zurückgezogen…' : 'Freigabe zurückziehen'}
            </Button>
            <Button variant="ghost" block disabled={revokeReleaseBusy} className="border border-line text-fg-muted"
              onClick={() => setRevokeReleaseTarget(null)}>
              Abbrechen
            </Button>
          </div>
        </CenteredDialog>

        {/* Aufgabe 80: Start-Bildschirm wählen */}
        <CenteredDialog open={settingDialog === 'start_screen'} onClose={() => setSettingDialog(null)} size="sm" ariaLabel="Start-Bildschirm fürs Kind wählen">
          <DialogTitle className="text-lg font-bold mb-1">Start-Bildschirm wählen</DialogTitle>
          <DialogDescription className="text-sm text-fg-muted mb-3">Diese Ansicht erscheint, wenn dein Kind die App öffnet.</DialogDescription>
          <div className="space-y-1">
            {START_SCREENS.map(screen => {
              const active = childGuardianSettings.start_screen === screen;
              return (
                <button key={screen}
                  onClick={() => { pushGuardianSetting('start_screen', screen, { start_screen: screen }, `Start-Bildschirm „${START_SCREEN_LABELS[screen]}" ans Kind übernommen`); setSettingDialog(null); }}
                  aria-label={`Start-Bildschirm ${START_SCREEN_LABELS[screen]} wählen`}
                  className={`w-full flex items-center gap-3 p-3 rounded-xl text-start min-h-[44px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${active ? 'bg-accent-soft border border-accent/40' : 'hover:bg-surface-2 border border-transparent'}`}>
                  <span className="flex-1 text-sm font-medium">{START_SCREEN_LABELS[screen]}</span>
                  {active && <Check size={16} className="text-accent" aria-hidden="true" />}
                </button>
              );
            })}
          </div>
        </CenteredDialog>

        {/* Aufgabe 80: Benachrichtigungen schalten */}
        <CenteredDialog open={settingDialog === 'notifications'} onClose={() => setSettingDialog(null)} size="sm" ariaLabel="Benachrichtigungen fürs Kind">
          {/* Schließen sitzt im Kopf (0.1.8) — die Schalter greifen sofort, ein
              „Fertig" unten wäre nur ein zweiter Ausgang, der wie die Haupt-Aktion aussieht. */}
          <div className="flex items-start gap-2 mb-1">
            <DialogTitle className="flex-1 text-lg font-bold">Benachrichtigungen</DialogTitle>
            <button
              type="button"
              onClick={() => setSettingDialog(null)}
              aria-label={t('common.close')}
              className="shrink-0 min-h-[44px] min-w-[44px] -me-2 -mt-2 flex items-center justify-center rounded-full text-fg-muted hover:bg-surface-2 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <X size={20} aria-hidden="true" />
            </button>
          </div>
          <DialogDescription className="text-sm text-fg-muted mb-3">Schalte einzeln an oder aus, was dein Kind auf dem Gerät bekommt.</DialogDescription>
          <div className="divide-y divide-line">
            {([
              { key: 'push' as const, label: 'Push-Benachrichtigungen', desc: 'Mitteilungen auf dem Sperrbildschirm' },
              { key: 'messages' as const, label: 'Nachrichten', desc: 'Hinweis bei neuen Nachrichten' },
              { key: 'calls' as const, label: 'Anrufe', desc: 'Hinweis bei eingehenden Anrufen' },
              { key: 'sounds' as const, label: 'Töne', desc: 'Akustische Signale' },
            ]).map(item => (
              <div key={item.key} className="flex items-center justify-between gap-3 py-3">
                <div className="min-w-0"><p className="text-sm font-medium">{item.label}</p><p className="text-xs text-fg-muted">{item.desc}</p></div>
                <Toggle checked={currentNotif[item.key]} onChange={() => toggleChildNotif(item.key)} disabled={childSettingSaving} aria-label={`${item.label} ${currentNotif[item.key] ? 'ausschalten' : 'einschalten'}`} />
              </div>
            ))}
          </div>
        </CenteredDialog>

        {/* Aufgabe 446f: Ruhezeiten fürs Kind setzen (Kinderschutz) */}
        <CenteredDialog open={settingDialog === 'quiet_hours'} onClose={() => setSettingDialog(null)} size="md" ariaLabel="Ruhezeiten fürs Kind">
          {/* Schließen im Kopf (0.1.8) — gesetzte Ruhezeiten sind sofort gespeichert. */}
          <div className="flex items-start gap-2 mb-1">
            <DialogTitle className="flex-1 text-lg font-bold">Ruhezeiten</DialogTitle>
            <button
              type="button"
              onClick={() => setSettingDialog(null)}
              aria-label={t('common.close')}
              className="shrink-0 min-h-[44px] min-w-[44px] -me-2 -mt-2 flex items-center justify-center rounded-full text-fg-muted hover:bg-surface-2 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <X size={20} aria-hidden="true" />
            </button>
          </div>
          <DialogDescription className="text-sm text-fg-muted mb-3">Zeitfenster, in denen dein Kind nicht benachrichtigt wird (z.B. Schule, Schlaf). Dein Kind sieht die Ruhezeiten, kann sie aber nicht abschalten.</DialogDescription>
          <QuietHoursEditor value={currentQuietHours} onChange={setChildQuietHours} disabled={childSettingSaving} t={t} />
        </CenteredDialog>

        {/* 469: „Sichtbarkeit"-Dialog (Online-Status des Kindes verbergen) entfernt —
            den Online-Status gibt es nicht mehr. */}

        {/* 417k: Verknüpfung lösen — Bestätigung */}
        <CenteredDialog open={showUnlinkConfirm} onClose={() => setShowUnlinkConfirm(false)} size="sm" ariaLabel="Verknüpfung lösen bestätigen">
          <DialogTitle className="text-lg font-bold mb-1">Verknüpfung lösen?</DialogTitle>
          <DialogDescription className="text-sm text-fg-muted mb-4">
            {childDisplayName} wird aus deiner Familie entfernt. Das Kinderkonto selbst bleibt bestehen. Du kannst es später jederzeit neu verknüpfen.
          </DialogDescription>
          <div className="flex gap-2 justify-end">
            <Button variant="secondary" onClick={() => setShowUnlinkConfirm(false)} disabled={unlinking}>Abbrechen</Button>
            <Button variant="danger" onClick={() => void handleUnlinkChild()} disabled={unlinking || !trusted} title={!trusted ? t('deviceTrust.actionLockedHint') : undefined}>{unlinking ? '...' : 'Verknüpfung lösen'}</Button>
          </div>
        </CenteredDialog>

        {/* 503c: Einzelnes Gerät entfernen — Bestätigung */}
        <CenteredDialog open={!!removeDeviceTarget} onClose={() => setRemoveDeviceTarget(null)} size="sm" ariaLabel="Gerät entfernen bestätigen">
          <DialogTitle className="text-lg font-bold mb-1">Gerät entfernen?</DialogTitle>
          <DialogDescription className="text-sm text-fg-muted mb-4">
            {groupDevices.length > 1
              ? `Das Gerät ${removeDeviceTarget?.label} wird von ${childDisplayName} entfernt. Die anderen Geräte bleiben mit dir verknüpft.`
              : `Das ist das einzige Gerät von ${childDisplayName}. Entfernst du es, ist das Kind nicht mehr mit dir verknüpft. Das Konto selbst bleibt bestehen.`}
          </DialogDescription>
          <div className="flex gap-2 justify-end">
            <Button variant="secondary" onClick={() => setRemoveDeviceTarget(null)} disabled={removingDevice}>Abbrechen</Button>
            <Button variant="danger" onClick={() => { if (removeDeviceTarget) void handleRemoveDevice(removeDeviceTarget.deviceId); }} disabled={removingDevice}>{removingDevice ? '...' : 'Gerät entfernen'}</Button>
          </div>
        </CenteredDialog>
      </div>
    );
  }

  // ── Family Main View ──
  const fskLevel = loadFsk()?.level ?? 0;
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
      <div className="flex-1 overflow-y-auto p-4">
        <div className="space-y-4 max-w-lg mx-auto">

          {!isChildAccount && <DeviceConfirmBanner />}
          {!isChildAccount && <GuardianCertBanner />}

          {/* Die Familien-Erklaerung („so laeuft das Verknuepfen, so kommt das
              Kind zu seiner FSK-Stufe") stand hier als dauerhafte Box. Sie steht
              jetzt in der Anleitung; der Hilfe-Verweis unten zeigt darauf
              (0.1.12/0.1.34). */}

          {!isChildAccount && pendingRequests.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider px-2 flex items-center gap-2">
                <Inbox size={14} className="text-icon-pink" />
                {t('settings.parentInboxTitle')}
                <span className="ms-1 text-[10px] bg-accent-soft text-accent px-1.5 py-0.5 rounded-full font-bold">{pendingRequests.length}</span>
              </h3>
              <SettingsCard padding="none" className="divide-y divide-line">
                {pendingRequests.map((req) => {
                  const childName = childIdToName.get(req.childId) ?? t("menschen.unknownLabel");
                  const Icon = req.kind === 'call' ? Phone : req.kind === 'connect' ? UserPlus : MessageSquare;
                  const initial = (req.fromDisplayName[0] || '?').toUpperCase();
                  return (
                    <div key={req.id} className="p-4 space-y-3">
                      <div className="flex items-start gap-3">
                        <div className="w-10 h-10 rounded-full bg-icon-blue-solid flex items-center justify-center text-white font-bold text-sm shrink-0">{initial}</div>
                        <div className="flex-1 min-w-0">
                          <div className="font-medium text-sm text-fg truncate">{req.fromDisplayName}</div>
                          <div className="text-[11px] text-fg-muted font-mono truncate">{resolveContactAlId(req.fromDeviceId) ?? t('profile.idPending')}</div>
                          <div className="flex items-center gap-1.5 text-xs text-accent mt-1">
                            <Icon size={12} className="shrink-0" />
                            <span className="truncate">{req.kind === 'connect'
                              ? t('settings.parentInboxConnect', { name: childName })
                              : t('settings.parentInboxAttempt', { name: childName, kind: t(req.kind === 'call' ? 'settings.parentInboxCall' : 'settings.parentInboxMessage') })}</span>
                          </div>
                          {req.preview && <div className="text-xs text-fg-muted mt-1 truncate italic">„{req.preview}"</div>}
                          <div className="text-[11px] text-fg-muted mt-1">{t('settings.activityOnDate', { date: formatActivityDate(req.receivedAt) })}</div>
                        </div>
                      </div>
                      <div className="flex gap-2">
                        <button onClick={() => handleAcceptRequest(req)} className="flex-1 flex items-center justify-center gap-1.5 bg-accent text-accent-fg hover:brightness-110 py-2 rounded-xl text-xs font-medium transition-colors">
                          <Check size={14} /> {t('settings.parentInboxAccept')}
                        </button>
                        <button onClick={() => handleRejectRequest(req)} className="flex-1 flex items-center justify-center gap-1.5 bg-surface-2 text-fg hover:brightness-110 py-2 rounded-xl text-xs font-medium transition-colors">
                          <X size={14} /> {t('settings.parentInboxReject')}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </SettingsCard>
              <p className="text-[11px] text-fg-muted px-2 leading-relaxed">{t('settings.parentInboxHint')}</p>
            </div>
          )}

          {!isChildAccount && pendingCalendarRequests.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider px-2 flex items-center gap-2">
                <Layers size={14} className="text-icon-pink" aria-hidden="true" />
                {t('settings.calendarRequestTitle')}
                <span className="ms-1 text-[10px] bg-accent-soft text-accent px-1.5 py-0.5 rounded-full font-bold">{pendingCalendarRequests.length}</span>
              </h3>
              <SettingsCard padding="none" className="divide-y divide-line">
                {pendingCalendarRequests.map((req) => {
                  const childName = childIdToName.get(req.childId) ?? t("menschen.unknownLabel");
                  const roomLabel = req.spaceName || t('settings.calendarRequestRoomFallback');
                  return (
                    <div key={req.id} className="p-4 space-y-3">
                      <div className="flex items-start gap-3">
                        <div className="w-10 h-10 rounded-full bg-icon-violet-solid flex items-center justify-center text-white shrink-0" aria-hidden="true">
                          <Calendar size={18} />
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="font-medium text-sm text-fg truncate">{roomLabel}</div>
                          <div className="text-xs text-accent mt-1">{t('settings.calendarRequestAttempt', { name: childName })}</div>
                          <div className="text-[11px] text-fg-muted mt-1">{t('settings.activityOnDate', { date: formatActivityDate(req.requestedAt) })}</div>
                        </div>
                      </div>
                      <div className="flex gap-2">
                        <button onClick={() => handleAcceptCalendarRequest(req)} className="flex-1 flex items-center justify-center gap-1.5 bg-accent text-accent-fg hover:brightness-110 py-2 rounded-xl text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
                          <Check size={14} aria-hidden="true" /> {t('settings.parentInboxAccept')}
                        </button>
                        <button onClick={() => handleRejectCalendarRequest(req)} className="flex-1 flex items-center justify-center gap-1.5 bg-surface-2 text-fg hover:brightness-110 py-2 rounded-xl text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
                          <X size={14} aria-hidden="true" /> {t('settings.parentInboxReject')}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </SettingsCard>
              <p className="text-[11px] text-fg-muted px-2 leading-relaxed">{t('settings.calendarRequestHint')}</p>
            </div>
          )}

          {!isChildAccount && decisionLog.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider px-2 flex items-center gap-2">
                <History size={14} className="text-icon-pink" aria-hidden="true" />
                {t('settings.childDecisionLogTitle')}
                <span className="ms-1 text-[10px] bg-accent-soft text-accent px-1.5 py-0.5 rounded-full font-bold">{decisionLog.length}</span>
              </h3>
              <SettingsCard padding="none" className="divide-y divide-line">
                {decisionLog.map((n) => {
                  const childName = childIdToName.get(n.childId) ?? t("menschen.unknownLabel");
                  const initial = (n.fromDisplayName[0] || '?').toUpperCase();
                  const decisionKey =
                    n.decision === 'accepted' ? 'settings.childDecisionLogAccepted'
                    : n.decision === 'blocked' ? 'settings.childDecisionLogBlocked'
                    : 'settings.childDecisionLogRejected';
                  const tone =
                    n.decision === 'accepted' ? 'text-accent'
                    : n.decision === 'blocked' ? 'text-danger'
                    : 'text-fg-muted';
                  return (
                    <div key={n.id} className="p-4 flex items-start gap-3">
                      <div className="w-10 h-10 rounded-full bg-icon-blue-solid flex items-center justify-center text-white font-bold text-sm shrink-0" aria-hidden="true">{initial}</div>
                      <div className="flex-1 min-w-0">
                        <div className="font-medium text-sm text-fg truncate">{n.fromDisplayName}</div>
                        <div className="text-[11px] text-fg-muted font-mono truncate">{resolveContactAlId(n.fromDeviceId) ?? t('profile.idPending')}</div>
                        <div className={`text-xs mt-1 ${tone}`}>{t(decisionKey, { child: childName })}</div>
                        <div className="text-[11px] text-fg-muted mt-0.5">{t('settings.activityOnDate', { date: formatActivityDate(n.decidedAt) })}</div>
                      </div>
                      <button
                        onClick={() => removeChildDecisionNotice(n.id)}
                        aria-label={t('settings.childDecisionLogDismiss')}
                        className="shrink-0 w-11 h-11 -me-2 -mt-1 flex items-center justify-center text-fg-muted hover:text-fg rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent transition-colors"
                      >
                        <X size={16} aria-hidden="true" />
                      </button>
                    </div>
                  );
                })}
              </SettingsCard>
              <p className="text-[11px] text-fg-muted px-2 leading-relaxed">{t('settings.childDecisionLogHint')}</p>
            </div>
          )}

          {!isChildAccount && calendarLog.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider px-2 flex items-center gap-2">
                <Layers size={14} className="text-icon-pink" aria-hidden="true" />
                {t('settings.childCalendarLogTitle')}
                <span className="ms-1 text-[10px] bg-accent-soft text-accent px-1.5 py-0.5 rounded-full font-bold">{calendarLog.length}</span>
              </h3>
              <SettingsCard padding="none" className="divide-y divide-line">
                {calendarLog.map((n) => {
                  const childName = childIdToName.get(n.childId) ?? n.childId;
                  const roomLabel = n.spaceName || t('settings.childCalendarLogRoomFallback');
                  const tone = n.action === 'subscribed' ? 'text-accent' : 'text-fg-muted';
                  return (
                    <div key={n.id} className="p-4 flex items-start gap-3">
                      <div className="w-10 h-10 rounded-full bg-icon-blue-solid flex items-center justify-center text-white shrink-0" aria-hidden="true">
                        <Layers size={18} />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="font-medium text-sm text-fg truncate">{roomLabel}</div>
                        <div className={`text-xs mt-1 ${tone}`}>
                          {t(n.action === 'subscribed' ? 'settings.childCalendarLogSubscribed' : 'settings.childCalendarLogUnsubscribed', { child: childName })}
                        </div>
                        <div className="text-[11px] text-fg-muted mt-0.5">{t('settings.activityOnDate', { date: formatActivityDate(n.noticedAt) })}</div>
                      </div>
                      <button
                        onClick={() => removeChildCalendarNotice(n.id)}
                        aria-label={t('settings.childCalendarLogDismiss')}
                        className="shrink-0 w-11 h-11 -me-2 -mt-1 flex items-center justify-center text-fg-muted hover:text-fg rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent transition-colors"
                      >
                        <X size={16} aria-hidden="true" />
                      </button>
                    </div>
                  );
                })}
              </SettingsCard>
              <p className="text-[11px] text-fg-muted px-2 leading-relaxed">{t('settings.childCalendarLogHint')}</p>
            </div>
          )}

          {!isChildAccount && cloudLog.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider px-2 flex items-center gap-2">
                <Cloud size={14} className="text-icon-pink" aria-hidden="true" />
                {t('settings.childCloudLogTitle')}
                <span className="ms-1 text-[10px] bg-accent-soft text-accent px-1.5 py-0.5 rounded-full font-bold">{cloudLog.length}</span>
              </h3>
              <SettingsCard padding="none" className="divide-y divide-line">
                {cloudLog.map((n) => {
                  const childName = childIdToName.get(n.childId) ?? n.childId;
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
                      const name = [rep.firstName, rep.lastName].filter(Boolean).join(' ') || rep.displayName || rep.al_id || rep.child_id;
                      const initial = (rep.firstName?.[0] || rep.child_id[0] || '?').toUpperCase();
                      const fsk = Math.max(...devices.map(d => d.fsk_stufe ?? 0));
                      return (
                        <button key={gid} onClick={() => setSelectedChild(rep.child_id)} className="w-full p-4 border-b border-line last:border-0 flex items-center justify-between hover:bg-surface-2 transition-colors text-start">
                          <div className="flex items-center gap-3">
                            <div className="w-10 h-10 rounded-full bg-icon-pink-solid flex items-center justify-center text-white font-bold text-sm">{initial}</div>
                            <div><div className="font-medium">{name}</div><div className="text-xs text-fg-muted">FSK {fsk} — {t('settings.childFskProtected')}{devices.length > 1 ? ` · ${devices.length} Geräte` : ''}</div></div>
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

          {/* Familien-Gruppen (11.15/11.16): Aufnahme-Zuordnung + Verwaltung. */}
          {!isChildAccount && identity && linkedChildren.length > 0 && (
            <CollapsibleSection
              variant="card"
              title={t('familyGroups.sectionTitle')}
              leading={<SectionTile icon={HeartHandshake} tone="pink" />}
              isOpen={familyGroupsOpen}
              onToggle={() => setFamilyGroupsOpen((v) => !v)}
            >
              {identity.isMainDevice === false ? (
                // Familien-Verwaltung nur auf dem Hauptgerät — ein Zweitgerät, dessen
                // family_group-Abgleich noch nicht angekommen ist, würde sonst schon
                // eingeordnete Kinder als „ohne Familie" zeigen und Doppel-Familien anlegen.
                <div className="p-3">
                  <NoticeBox tone="info">{t('familyGroups.mainDeviceOnly')}</NoticeBox>
                </div>
              ) : (
                <FamilyGroupsManager identity={identity} t={t} />
              )}
            </CollapsibleSection>
          )}

          {isChildAccount && guardianNames.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider px-2">{t('settings.myVerwalter')}</h3>
              <SettingsCard padding="none">
                {guardianNames.map(v => (
                  <div key={v.id} className="p-4 border-b border-line last:border-0 flex items-center gap-3">
                    <div className="w-10 h-10 rounded-full bg-icon-blue-solid flex items-center justify-center text-white font-bold text-sm">{(v.name[0] || '?').toUpperCase()}</div>
                    <div><div className="font-medium">{v.name}</div><div className="text-xs text-fg-muted">{t('settings.guardianRole')}</div></div>
                  </div>
                ))}
              </SettingsCard>
            </div>
          )}

          {isChildAccount && (loadFsk()?.level ?? 6) >= 16 && identity && (
            <SettingsCard className="space-y-3">
              <SettingRow
                title="Verwalter-Einstellungen erlauben"
                description="Dein Verwalter kann Einstellungen an deinem Konto aendern"
                checked={childVerwalterEinstellungenErlaubt}
                disabled={selfDeterminationSaving}
                onChange={async () => {
                  if (!identity || selfDeterminationSaving) return;
                  setSelfDeterminationSaving(true);
                  const newVal = !childVerwalterEinstellungenErlaubt;
                  try {
                    const ts = new Date().toISOString();
                    const sig = await signData(getSigningKey(identity), identity.deviceId + 'self_determination' + ts);
                    const resp = await fetch('/child-settings/self-determination', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ child_id: identity.deviceId, guardian_settings_allowed: newVal, signature: sig, timestamp: ts }),
                    });
                    if (resp.ok) setChildVerwalterEinstellungenErlaubt(newVal);
                  } catch (err) { console.error('self-determination Fehler:', err); }
                  setSelfDeterminationSaving(false);
                }}
              />
              <NoticeBox tone="warning" icon={<AlertTriangle size={12} aria-hidden="true" />}>
                Ab FSK 16 kannst du selbst entscheiden ob dein Verwalter Einstellungen aendern darf.
              </NoticeBox>
            </SettingsCard>
          )}

          {isChildAccount && (loadFsk()?.level ?? 6) >= 12 && identity && (
            <div className="space-y-2">
              <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider px-2">Aenderungsverlauf</h3>
              <SettingsCard>
                <button onClick={async () => {
                  if (!identity) return;
                  setChildAuditLoading(true);
                  try {
                    const ts = new Date().toISOString();
                    const sig = await signData(getSigningKey(identity), identity.deviceId + 'audit' + ts);
                    const params = new URLSearchParams({ requester_id: identity.deviceId, signature: sig, timestamp: ts });
                    const resp = await fetch(`/child-settings/audit/${encodeURIComponent(identity.deviceId)}?${params}`);
                    if (resp.ok) { const data = await resp.json(); setChildAuditLog(data.audits ?? []); }
                  } catch (err) { console.error('audit-log Fehler:', err); }
                  setChildAuditLoading(false);
                }} className="w-full flex items-center justify-center gap-2 py-2 text-sm text-accent hover:brightness-110">
                  <History size={16} /> Aenderungsverlauf anzeigen
                </button>
                {childAuditLog.length > 0 && (
                  <div className="mt-3 divide-y divide-line max-h-64 overflow-y-auto">
                    {childAuditLog.map(entry => (
                      <div key={entry.id} className="py-2">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-medium text-accent">{auditEntryLabel(entry.kategorie, entry.aktion)}</span>
                          <span className="text-[10px] text-fg-muted">{new Date(entry.zeitstempel).toLocaleString('de-DE')}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </SettingsCard>
            </div>
          )}

          {!isChildAccount && (!showAddChild ? (
            <button
              onClick={() => {
                if (!isFsk18) {
                  showAppToast({ text: t('settings.addChildFsk18Required'), type: 'warning', durationMs: 3000 });
                  return;
                }
                // 593a: Kind verknüpfen ist eine kritische Aktion — Gerät erst bestätigen.
                if (!trusted) {
                  showAppToast({ text: t('deviceTrust.actionLockedHint'), type: 'warning', durationMs: 3000 });
                  return;
                }
                handleGenerateQR();
              }}
              aria-disabled={!isFsk18 || !trusted}
              className={`w-full font-semibold py-3.5 rounded-2xl transition-all flex items-center justify-center gap-3 active:scale-98 ${isFsk18 && trusted ? 'bg-accent text-accent-fg hover:brightness-110 shadow-lg' : 'bg-surface-2 text-fg-muted border border-line cursor-not-allowed'}`}
            >
              <QrCode size={20} /> {t('settings.addChild')}
            </button>
          ) : (
            <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}>
              <SettingsCard padding="lg" className="space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-bold text-lg">{t('settings.addChild')}</h3>
                <button onClick={() => { setShowAddChild(false); setChildLinkCode(null); }} aria-label="Schließen" className="p-1 text-fg-muted hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"><X size={20} aria-hidden="true" /></button>
              </div>
              <NoticeBox tone="accent" icon={<Shield size={16} aria-hidden="true" />}>
                {t('settings.addChildFskHint')}
              </NoticeBox>
              {childLinkCode && (
                <div className="flex flex-col items-center space-y-3">
                  <QrCodeTile value={childLinkCode} ariaLabel={t('settings.addChild')} maxWidthClass="max-w-[240px]" />
                  <div className="flex items-center gap-2 text-xs text-fg-muted"><QrCode size={14} aria-hidden="true" /><span>{t('settings.addChildScanInstruction')}</span></div>
                  {/* Fallback ohne Kamera (Support #84): das Kind kann diesen Code auch
                      abtippen/einfügen (FamilyTab → „Kein QR? Code eingeben"). */}
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(childLinkCode).then(
                        () => showAppToast({ text: t('settings.fskParentCodeCopied'), type: 'success', durationMs: 2000 }),
                        () => {},
                      );
                    }}
                    className="flex items-center gap-2 max-w-full min-h-[44px] text-xs text-accent hover:brightness-110 rounded px-2 py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    aria-label={t('settings.fskParentShareCode')}
                  >
                    <LinkIcon size={13} aria-hidden="true" className="shrink-0" />
                    <span className="font-mono break-all">{childLinkCode}</span>
                  </button>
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
                {parentLinked || (loadFsk()?.verified && loadFsk()?.method === "parent") ? (
                  <div className="flex items-center gap-2 justify-center py-2">
                    <Check size={18} className="text-accent" />
                    <p className="text-sm text-accent">{t('settings.fskParentLinked', { name: parentLinked || t('settings.fskParentDefault') })}</p>
                  </div>
                ) : parentScanActive ? (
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
                      <button
                        type="button"
                        onClick={() => { setParentManualOpen(true); setParentScanError(null); }}
                        className="w-full min-h-[44px] text-center text-xs text-accent hover:brightness-110 py-1.5 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                      >
                        {t('settings.fskParentManualToggle')}
                      </button>
                    ) : (
                      <div className="space-y-2">
                        <input
                          type="text"
                          value={parentManualCode}
                          onChange={(e) => setParentManualCode(e.target.value)}
                          placeholder={t('settings.fskParentManualPlaceholder')}
                          aria-label={t('settings.fskParentManualPlaceholder')}
                          autoComplete="off"
                          autoCapitalize="none"
                          spellCheck={false}
                          className="w-full bg-surface-2 border border-line rounded-xl px-3 py-2.5 text-sm text-fg placeholder-fg-muted focus:outline-none focus:border-accent"
                        />
                        <Button onClick={submitParentCode} block disabled={!parentManualCode.trim() || parentLinkBusy}>
                          {parentLinkBusy ? <Loader2 size={18} className="animate-spin" aria-hidden="true" /> : <LinkIcon size={18} aria-hidden="true" />}
                          {t('settings.fskParentManualConnect')}
                        </Button>
                        <p className="text-xs text-fg-muted text-center">{t('settings.fskParentManualHint')}</p>
                      </div>
                    )}
                  </>
                )}
                {parentScanError && <p className="text-xs text-danger text-center">{parentScanError}</p>}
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
      </div>
    </div>
  );
}
