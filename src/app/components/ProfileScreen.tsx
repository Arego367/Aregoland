import { useState, useMemo, useRef, useEffect } from "react";
import { todayLocal } from "@/app/lib/calendar-grid";
import { Camera, Copy, Check, Phone, Mail, MapPin, Link as LinkIcon, X, Trash2, Pencil, Home, Briefcase, Package, FileText, Smartphone, Printer, Cake, Globe, Users, EyeOff, CalendarOff } from "lucide-react";
import { motion, AnimatePresence } from "@/app/components/ui/motion";
import { useTranslation, Trans } from "@/i18n/react";
import { loadIdentity, loadAlId, saveAlId, changeAlIdOnServer, buildWhoamiUrl, wishAlIdOnServer, checkAlIdAvailable, AL_ID_WISH_MIN_LEN, redeemAlIdVoucherOnServer, type AlIdAvailability, type AlIdWishReason, type AlIdVoucherReason, type AlIdVoucherMuster, IDENTITY_STORAGE_KEY, setOwnDisplayName, clearOwnDisplayName } from "@/app/auth/identity";
import { isSelfDeterminedLevel, isChildAccount, loadFskLevel } from "@/app/lib/child-lock";
import { sendChildProfileEditLive } from "@/app/lib/guardian-relay-outbox";
import { isDeviceId } from "@/app/auth/crypto";
import Button from "./Button";
import AddEntryButton from "./AddEntryButton";
import { MEDIA_SURFACE } from "./MediaOverlay";
import ChoicePills from "./ChoicePills";
import SettingsCard from "./SettingsCard";
import SettingRow from "./SettingRow";
import NoticeBox from "./NoticeBox";
import CollapsibleSection from "./CollapsibleSection";
import InlineError from "./InlineError";
import LiveRegion from "./LiveRegion";
import BirthdayAge from "./BirthdayAge";
import {
  reduceBirthday,
  readBirthdayParts,
  readAgeUnits,
  partsAllowAge,
  parseBirthday,
  formatBirthdayFragment,
  AGE_UNITS,
  ALL_BIRTHDAY_PARTS,
  type BirthdayVisibility,
  type BirthdayParts,
  type AgeUnit,
} from "@/app/lib/birthday";
import { hasFskFor } from "@/app/lib/fsk-catalog";
import { broadcastOwnProfile, PROFILE_KEY } from "@/app/lib/own-profile-sync";
import AppHeader, { SCREEN_EDGE } from "./AppHeader";
import { BottomSheet, DialogTitle, DialogClose, ConfirmDialog } from "@/app/components/ui/AppDialog";
import TextField from "./TextField";
import MultiSelect from "./MultiSelect";
import { isMyProfileDeleted } from "@/app/lib/shared-contact-profiles";
import { followIndex, followStoredProfile } from "@/app/lib/profile-form";
import { readLocal, writeLocal } from "@/app/lib/local-store";
import StorageFailureNotice from "./StorageFailureNotice";
import OwnProfilesSection from "./profile/OwnProfilesSection";
import DataDeletionSection from "./settings/DataDeletionSection";
import type { DeleteAccountResult } from "@/app/auth/account-deletion";
import { stripMediaMetadata } from "@/app/lib/media-metadata";
import { AudienceRow, AudienceSheet } from "./AudiencePicker";
import { summarizeAudience } from "@/app/lib/audience-summary";
import {
  ABSENCE_TEXT_MAX,
  AUDIENCE_ALL,
  formatAbsenceDate,
  formatAbsenceDay,
  newAbsenceId,
  readOwnAbsences,
  type OwnAbsence,
} from "@/app/lib/contact-absence";


interface SocialLink {
  platform: string;
  username: string;
}

interface Address {
  label: string;
  street: string;
  houseNumber: string;
  zipCode: string;
  city: string;
  country: string;
}

interface ContactEntry {
  type: string;   // phone, mobile, email, fax, other
  label: string;  // Privat, Arbeit, Schule, etc.
  value: string;
}

interface ProfileData {
  firstName: string;
  lastName: string;
  nickname: string;
  status: string;
  // Support #74: Geburtstag als ISO-Datum `YYYY-MM-DD` (leer = keiner gesetzt).
  birthday: string;
  // Wer den Geburtstag sehen darf. `none` = nichts wird geteilt (Withdraw-Flow:
  // beim nächsten Austausch fällt das Feld raus und der Empfänger löscht es).
  birthdayVisibility: BirthdayVisibility;
  // Welche Teile des Datums rausgehen — frei kombinierbar, nichts an = nichts teilen.
  birthdayParts: BirthdayParts;
  // In welchen Einheiten der Empfänger das Alter sieht. Nur wirksam, wenn alle
  // drei Datums-Teile geteilt werden — sonst ist kein Alter berechenbar.
  birthdayAgeUnits: AgeUnit[];
  socialLinks: SocialLink[];
  addresses: Address[];
  contactEntries: ContactEntry[];
  avatarBase64: string | null;
  /** 1827: absences with their audiences (building block 0.1.110), saved with the profile. */
  absences: OwnAbsence[];
}

/** Die drei Datums-Schalter, in der Reihenfolge Tag → Monat → Jahr. */
const BIRTHDAY_PART_ROWS: { key: keyof BirthdayParts; labelKey: string; hintKey: string }[] = [
  { key: "day", labelKey: "birthday.partDay", hintKey: "birthday.partDayHint" },
  { key: "month", labelKey: "birthday.partMonth", hintKey: "birthday.partMonthHint" },
  { key: "year", labelKey: "birthday.partYear", hintKey: "birthday.partYearHint" },
];

/** Schlüssel je Alters-Einheit — ausgeschrieben, damit sie auffindbar bleiben. */
const AGE_UNIT_LABELS: Record<AgeUnit, string> = {
  years: "birthday.unitYears",
  months: "birthday.unitMonths",
  days: "birthday.unitDays",
  hours: "birthday.unitHours",
  minutes: "birthday.unitMinutes",
  seconds: "birthday.unitSeconds",
};

// 2941h: Beschriftungen als Schlüssel statt fest auf Deutsch — die Oberfläche
// spricht die gewählte Sprache. Nur die Telefon-Beispiele bleiben Ziffern.
const CONTACT_TYPES = [
  { id: "phone", labelKey: "profile.contactTypePhone", icon: Phone, inputType: "tel", placeholder: "+49 123 4567890" },
  { id: "mobile", labelKey: "profile.contactTypeMobile", icon: Smartphone, inputType: "tel", placeholder: "+49 170 1234567" },
  { id: "email", labelKey: "profile.contactTypeEmail", icon: Mail, inputType: "email", placeholderKey: "profile.contactEmailPlaceholder" },
  { id: "fax", labelKey: "profile.contactTypeFax", icon: Printer, inputType: "tel", placeholder: "+49 123 456789-0" },
  { id: "other", labelKey: "profile.contactTypeOther", icon: LinkIcon, inputType: "text", placeholder: "" },
] as const;

/** Welche Tastatur je Kontakt-Art aufgeht — der Baustein kennt kein `type`
 *  (0.1.37), nur `inputMode`. */
const CONTACT_INPUT_MODE: Record<string, "tel" | "email" | "text"> = {
  tel: "tel",
  email: "email",
  text: "text",
};

// Vorschläge für das Label eines Kontakt-Eintrags. Gewählt wird der TEXT in der
// Sprache der Oberfläche — er ist danach Inhalt des Eintrags wie ein selbst
// getipptes Label.
const CONTACT_LABEL_KEYS = ["profile.contactLabelPrivate", "profile.contactLabelWork", "profile.contactLabelSchool", "profile.contactLabelOther"] as const;

function getContactType(id: string) {
  return CONTACT_TYPES.find(t => t.id === id) ?? CONTACT_TYPES[CONTACT_TYPES.length - 1];
}

const ADDRESS_PRESETS = [
  { id: "home", labelKey: "profile.addressPresetHome", icon: Home },
  { id: "work", labelKey: "profile.addressPresetWork", icon: Briefcase },
  { id: "delivery", labelKey: "profile.addressPresetDelivery", icon: Package },
  { id: "billing", labelKey: "profile.addressPresetBilling", icon: FileText },
  { id: "custom", labelKey: "profile.addressPresetCustom", icon: Pencil },
] as const;

const PLATFORMS: { id: string; label: string; prefix: string; icon: React.ReactNode }[] = [
  { id: "instagram", label: "Instagram", prefix: "@",
    icon: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect width="20" height="20" x="2" y="2" rx="5" ry="5"/><path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z"/><line x1="17.5" x2="17.51" y1="6.5" y2="6.5"/></svg> },
  { id: "tiktok", label: "TikTok", prefix: "@",
    icon: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 12a4 4 0 1 0 4 4V4a5 5 0 0 0 5 5"/></svg> },
  { id: "youtube", label: "YouTube", prefix: "@",
    icon: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M2.5 17a24.12 24.12 0 0 1 0-10 2 2 0 0 1 1.4-1.4 49.56 49.56 0 0 1 16.2 0A2 2 0 0 1 21.5 7a24.12 24.12 0 0 1 0 10 2 2 0 0 1-1.4 1.4 49.55 49.55 0 0 1-16.2 0A2 2 0 0 1 2.5 17"/><path d="m10 15 5-3-5-3z"/></svg> },
  { id: "discord", label: "Discord", prefix: "",
    icon: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 9a5 5 0 0 0-5-5 8.26 8.26 0 0 0-2 0 5 5 0 0 0-5 5c0 5 3 7.5 6 10 3-2.5 6-5 6-10z"/><circle cx="9.5" cy="10" r="1"/><circle cx="14.5" cy="10" r="1"/></svg> },
  { id: "twitch", label: "Twitch", prefix: "",
    icon: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 2H3v16h5v4l4-4h5l4-4V2zm-10 9V7m5 4V7"/></svg> },
  { id: "mastodon", label: "Mastodon", prefix: "@",
    icon: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10 10-4.5 10-10S17.5 2 12 2z"/><path d="M8 12v-2a4 4 0 0 1 8 0v2c0 1.1-.9 2-2 2h-4a2 2 0 0 1-2-2z"/></svg> },
  { id: "linkedin", label: "LinkedIn", prefix: "",
    icon: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M16 8a6 6 0 0 1 6 6v7h-4v-7a2 2 0 0 0-2-2 2 2 0 0 0-2 2v7h-4v-7a6 6 0 0 1 6-6z"/><rect width="4" height="12" x="2" y="9"/><circle cx="4" cy="4" r="2"/></svg> },
  { id: "twitter", label: "X / Twitter", prefix: "@",
    icon: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 4l11.7 16H20L8.3 4z"/><path d="M4 20l6.5-8.5M14 4l6 8"/></svg> },
  { id: "snapchat", label: "Snapchat", prefix: "",
    icon: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2C9 2 7 4.5 7 7v2c-1.5.5-3 1-3 2 0 .8.7 1.2 1.5 1.5-.3 1.2-1.3 2.3-2.5 3 1.5 1 3 1.5 5 1.5h8c2 0 3.5-.5 5-1.5-1.2-.7-2.2-1.8-2.5-3 .8-.3 1.5-.7 1.5-1.5 0-1-1.5-1.5-3-2V7c0-2.5-2-5-5-5z"/></svg> },
  { id: "pinterest", label: "Pinterest", prefix: "",
    icon: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><path d="M9 20.5c.6-2 1.4-4.2 2-5.5.4-.8.8-1.5 1.5-2s1.5-.7 2.5-.5c1.5.3 2 1.5 1.5 3-.3 1-.8 2-1.5 3l-2 3"/></svg> },
  { id: "telegram", label: "Telegram", prefix: "@",
    icon: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m22 2-7 20-4-9-9-4z"/><path d="M22 2 11 13"/></svg> },
  { id: "other", label: "Sonstiges", prefix: "",
    icon: <LinkIcon size={16} /> },
];

function getPlatform(id: string) {
  return PLATFORMS.find(p => p.id === id) ?? PLATFORMS[PLATFORMS.length - 1];
}

// Aufgabe 364: Ein frisch erzeugtes Konto ohne eingegebenen Namen trägt als
// displayName den Krypto-Fingerabdruck (Geräte-ID), weil createIdentity dorthin
// zurückfällt. Dieser Fingerabdruck darf nicht als Vorname im Profil landen — er
// ist ein Platzhalter, kein echter Name. Aufgabe 376: erkennt sowohl das neue
// reine Hex-Format als auch Bestands-`AC-…` über den geteilten `isDeviceId`.
function isDeviceIdFingerprint(name: string): boolean {
  return isDeviceId(name);
}

function defaultProfile(identity: { displayName: string } | null): ProfileData {
  const rawName = identity?.displayName ?? "";
  const realName = isDeviceIdFingerprint(rawName) ? "" : rawName;
  const nameParts = realName.split(" ");
  return {
    firstName: nameParts[0] ?? "",
    lastName: nameParts.slice(1).join(" ") ?? "",
    nickname: "",
    status: "",
    birthday: "",
    birthdayVisibility: "none",
    birthdayParts: { ...ALL_BIRTHDAY_PARTS },
    birthdayAgeUnits: [...AGE_UNITS],
    socialLinks: [],
    addresses: [],
    contactEntries: [],
    avatarBase64: null,
    absences: [],
  };
}

function loadProfile(identity: { displayName: string } | null, t: (key: string) => string): ProfileData {
  const defaults = defaultProfile(identity);
  try {
    const raw = readLocal(PROFILE_KEY);
    if (raw) {
      const saved = JSON.parse(raw) as Record<string, unknown>;
      const merged = { ...defaults, ...Object.fromEntries(
        Object.entries(saved).filter(([, v]) => v !== undefined)
      ) } as ProfileData;
      // Migrate old fixed social fields → socialLinks
      if (!Array.isArray(merged.socialLinks)) merged.socialLinks = [];
      const oldSocial = saved as { instagram?: string; tiktok?: string; otherSocial?: string };
      if (oldSocial.instagram && !merged.socialLinks.some(l => l.platform === "instagram")) {
        merged.socialLinks.push({ platform: "instagram", username: oldSocial.instagram as string });
      }
      if (oldSocial.tiktok && !merged.socialLinks.some(l => l.platform === "tiktok")) {
        merged.socialLinks.push({ platform: "tiktok", username: oldSocial.tiktok as string });
      }
      if (oldSocial.otherSocial && !merged.socialLinks.some(l => l.platform === "other")) {
        merged.socialLinks.push({ platform: "other", username: oldSocial.otherSocial as string });
      }
      // Migrate old flat address fields → addresses array
      if (!Array.isArray(merged.addresses)) merged.addresses = [];
      const oldAddr = saved as { street?: string; houseNumber?: string; zipCode?: string; city?: string; country?: string };
      if (oldAddr.street && merged.addresses.length === 0) {
        merged.addresses.push({
          label: t("profile.addressPresetHome"),
          street: (oldAddr.street as string) ?? "",
          houseNumber: (oldAddr.houseNumber as string) ?? "",
          zipCode: (oldAddr.zipCode as string) ?? "",
          city: (oldAddr.city as string) ?? "",
          country: (oldAddr.country as string) ?? "",
        });
      }
      // Migrate old flat phone/email → contactEntries
      if (!Array.isArray(merged.contactEntries)) merged.contactEntries = [];
      const oldContact = saved as { phone?: string; email?: string };
      if (oldContact.phone && merged.contactEntries.length === 0) {
        merged.contactEntries.push({ type: "mobile", label: t("profile.contactLabelPrivate"), value: oldContact.phone as string });
      }
      if (oldContact.email && !merged.contactEntries.some(c => c.type === "email")) {
        merged.contactEntries.push({ type: "email", label: t("profile.contactLabelPrivate"), value: oldContact.email as string });
      }
      // Support #87: alte feste Genauigkeits-Stufe → freie Teil-Auswahl. Muss
      // NACH dem Merge stehen: ein Bestandsprofil hat kein `birthdayParts`, bekäme
      // also die Voreinstellung „alles an" und würde plötzlich das Jahr teilen,
      // obwohl der Nutzer „Tag und Monat" eingestellt hatte. Die Reader kennen
      // beide Stände und sind idempotent.
      merged.birthdayParts = readBirthdayParts(saved);
      merged.birthdayAgeUnits = readAgeUnits(saved);
      merged.absences = readOwnAbsences(saved.absences);
      return merged;
    }
  } catch { /* ignore */ }
  return defaults;
}

interface ProfileScreenProps {
  onBack: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  /** 6051h: account deletion (App.tsx) for the card „Daten löschen“ at the bottom. */
  onResetAccount?: () => Promise<DeleteAccountResult>;
}

export default function ProfileScreen({ onBack, onOpenQRCode, onOpenSettings, onOpenHelp, onResetAccount }: ProfileScreenProps) {
  const { t, i18n } = useTranslation();
  const identity = useMemo(() => loadIdentity(), []);
  // Aufgabe 359: öffentliche AL-ID anzeigen statt des Krypto-Fingerabdrucks.
  // Fallback auf den Fingerabdruck, solange der Server noch keine AL-ID geliefert
  // hat. Live-Nachzug, falls die AL-ID erst nach dem Öffnen eintrifft.
  const [alId, setAlId] = useState<string | null>(loadAlId);
  useEffect(() => {
    const onUpdate = (e: Event) => setAlId((e as CustomEvent).detail?.alId ?? loadAlId());
    window.addEventListener('aregoland-al-id-updated', onUpdate);
    return () => window.removeEventListener('aregoland-al-id-updated', onUpdate);
  }, []);
  // Aufgabe 425: NIE die Geräte-ID als „Deine AL-ID" zeigen (vgl. 359/377). Liegt
  // die öffentliche AL-ID noch nicht lokal vor, holt sie der /whoami-Aufruf unten
  // nach (Server vergibt sie lazy) — bis dahin Platzhalter statt Geräte-ID.
  const uniqueId = alId ?? "";
  const [copied, setCopied] = useState(false);
  // ── 997b: AL-ID wechseln ───────────────────────────────────────────────────
  const [showIdChange, setShowIdChange] = useState(false);
  const [idChanging, setIdChanging] = useState(false);
  // Absage der AL-ID-Wege (wechseln, aussuchen, Gutschein), soweit sie NICHT am
  // getippten Text liegt — die Text-Absagen stehen weiter am Feld. Diese hier
  // steht unter der Knopf-Reihe und bleibt bis zum nächsten Versuch (0.1.56).
  const [idActionError, setIdActionError] = useState<string | null>(null);
  // ── 1001: AL-ID aussuchen (erst ab FSK 18) ─────────────────────────────────
  const [showIdWish, setShowIdWish] = useState(false);
  const [wishInput, setWishInput] = useState("");
  const [wishBusy, setWishBusy] = useState(false);
  // Auskunft des Servers zur gerade getippten ID. `null` = noch nichts gefragt
  // oder nicht zu erreichen — dann sagt die Oberfläche NICHTS, statt etwas
  // Falsches zu behaupten.
  const [wishCheck, setWishCheck] = useState<AlIdAvailability | null>(null);
  /**
   * 1031: Das Urteil des Servers vom Abschicken — bewusst NEBEN der Auskunft
   * beim Tippen, und zusammen mit dem Text, für den es gilt. Beides in denselben
   * Zustand zu schreiben hieß: die 400-ms-Auskunft feuerte nach der Absage und
   * stellte „ist frei" unter eine ID, die der Server gerade abgelehnt hatte.
   */
  const [wishDenied, setWishDenied] = useState<{ core: string; reason: AlIdWishReason } | null>(null);
  // ── 1042b: Gutschein einlösen (für ALLE Konten, auch unter FSK 18) ──────────
  // Anders als beim Aussuchen sucht sich hier niemand etwas aus: die AL-ID steht
  // schon auf dem Gutschein und ist von uns geprüft. Darum gibt es hier keine
  // Alters-Schranke — und keine Sofort-Auskunft beim Tippen, die wäre eine
  // Einladung zum Durchprobieren.
  const [showIdVoucher, setShowIdVoucher] = useState(false);
  const [voucherInput, setVoucherInput] = useState("");
  const [voucherBusy, setVoucherBusy] = useState(false);
  /**
   * Das Urteil des Servers zum ABGESCHICKTEN Code — samt dem Code, für den es
   * gilt (dieselbe Trennung wie beim Wunsch, 1031). Tippt der Mensch etwas
   * anderes, ist es hinfällig; sonst stünde „schon eingelöst" unter einem
   * frisch getippten Code.
   */
  const [voucherDenied, setVoucherDenied] = useState<{ code: string; wish: string; reason: AlIdVoucherReason } | null>(null);
  // 1342es: Der offene Gutschein. `voucherMuster` steht erst, wenn der Server es
  // gesagt hat — die App sieht dem Code nicht an, welche Sorte er ist.
  const [voucherWish, setVoucherWish] = useState("");
  const [voucherMuster, setVoucherMuster] = useState<AlIdVoucherMuster | null>(null);
  /**
   * 1491c: „Was nicht geht" — zugeklappt, bis jemand es wissen will. Der offene
   * Gutschein ist die Stelle, an der zum ersten Mal ein FREMDER die Nummer
   * wählt; die Sperrlisten gelten dort ungebrochen (2.1.17), und wer sie erst
   * aus der Absage erfährt, steht mit einem Zettel da, für den er schon bezahlt
   * hat (P14). Fünf Punkte offen im Blatt wären dagegen eine Wand vor dem Feld
   * (P13) — also der EINE Aufklapper der App (0.1.36), nicht ein sechster Kasten.
   */
  const [voucherRulesOpen, setVoucherRulesOpen] = useState(false);
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [profile, setProfile] = useState<ProfileData>(() => loadProfile(identity, t));
  const isChild = useMemo(() => isChildAccount(), []);
  // 2943cx: the stricter of the stored level and the last server answer (D8).
  const fskLevel = useMemo(() => loadFskLevel(), []);
  const [nickSelfEdit, setNickSelfEdit] = useState(false);
  // /whoami als Wahrheitsquelle: spiegelt die öffentliche AL-ID lokal (der Server
  // vergibt sie lazy) und liefert für Kinder nickname_self_edit. Aufgabe 425: für
  // ALLE Konten holen, damit die AL-ID auch ohne Boot-Race vorliegt und nie auf
  // die Geräte-ID zurückgefallen wird.
  // 1245: mit Eigentümer-Nachweis (buildWhoamiUrl) — die eigene AL-ID gibt der
  // Server nur noch gegen Signatur heraus.
  useEffect(() => {
    if (!identity) return;
    buildWhoamiUrl(identity)
      .then(url => fetch(url))
      .then(r => r.ok ? r.json() : null)
      // 1276: `nickname_self_edit` kommt nur mit Nachweis — fehlt er (Signieren
      // fehlgeschlagen), bleibt der bisherige Stand, statt „aus" zu werden.
      .then(data => { if (data) { if (typeof data.nickname_self_edit === 'boolean') setNickSelfEdit(data.nickname_self_edit); saveAlId(data.al_id); } })
      .catch(() => {});
  }, [identity]);
  // Kind: darf Nickname ändern?
  // 987b: Ab FSK 12 immer ja. Der Schalter „Spitzname selbst ändern" ist einer der
  // drei Verwalter-Schalter, die ab 12 wegfallen — bliebe er auf „aus" stehen,
  // säße ein 12-Jähriger dauerhaft fest, weil ihn niemand mehr umlegen darf. Der
  // Server meldet in /whoami ohnehin schon den effektiven Wert
  // (effectiveChildSwitches); die lokale Stufe zieht hier nach, damit es auch ohne
  // Server-Antwort sofort greift (fail-open, es geht um die eigene Freiheit).
  const canEditNickname = !isChild || isSelfDeterminedLevel(fskLevel) || nickSelfEdit;
  const [showPlatformPicker, setShowPlatformPicker] = useState(false);
  const [showAddressForm, setShowAddressForm] = useState(false);
  const [editingAddressIdx, setEditingAddressIdx] = useState<number | null>(null);
  const [addressDraft, setAddressDraft] = useState<Address>({ label: "", street: "", houseNumber: "", zipCode: "", city: "", country: "" });

  const update = (patch: Partial<ProfileData>) => setProfile(prev => ({ ...prev, ...patch }));

  // Support #74: Geburtstag darf nicht in der Zukunft liegen.
  const todayIso = useMemo(() => todayLocal(), []);
  // Der Baustein kennt kein `max` (0.1.37) — ein getipptes Datum in der
  // Zukunft wird darum als Fehler AM Feld gemeldet, statt still zu fallen.
  const [birthdayError, setBirthdayError] = useState<string | null>(null);
  // Vorschau: genau das, was ein Kontakt bei der gewählten Genauigkeit sieht.
  const birthdayPreview = profile.birthday
    ? reduceBirthday(profile.birthday, profile.birthdayParts, profile.birthdayAgeUnits)
    : null;
  // Ein Alter gibt es nur mit vollem Datum — sonst ist die Einheiten-Auswahl
  // gegenstandslos und wird sichtbar gesperrt statt still wirkungslos.
  const birthdayHasAge = partsAllowAge(profile.birthdayParts);
  // Jede Schalter-Zeile sagt mit dem ECHTEN Datum, was sie preisgibt („Andere
  // sehen: März"). Ein festes Beispiel im Text stünde sonst im Widerspruch zur
  // Vorschau zwei Zeilen darunter. Gleicher Formatierer wie beim Empfänger —
  // was hier steht, sieht der Kontakt genau so.
  const birthdayLocale = i18n.language?.startsWith('en') ? 'en-GB' : 'de-DE';
  const birthdayParsed = parseBirthday(profile.birthday);
  const partExample = (key: keyof BirthdayParts): string => {
    if (!birthdayParsed) return '';
    const only = key === 'day' ? { day: birthdayParsed.day }
      : key === 'month' ? { month: birthdayParsed.month }
      : { year: birthdayParsed.year };
    return formatBirthdayFragment(only, birthdayLocale);
  };

  const addSocialLink = (platformId: string) => {
    setProfile(prev => ({
      ...prev,
      socialLinks: [...prev.socialLinks, { platform: platformId, username: "" }],
    }));
    setShowPlatformPicker(false);
  };

  const updateSocialLink = (index: number, username: string) => {
    setProfile(prev => ({
      ...prev,
      socialLinks: prev.socialLinks.map((l, i) => i === index ? { ...l, username } : l),
    }));
  };

  const removeSocialLink = (index: number) => {
    setProfile(prev => ({
      ...prev,
      socialLinks: prev.socialLinks.filter((_, i) => i !== index),
    }));
  };

  const openAddAddress = (presetLabel?: string) => {
    // 2941h: kein vorbelegtes Land — „Deutschland" stand bei jedem, egal in
    // welcher Sprache und wo er wohnt. Leer heißt: nicht angegeben.
    setAddressDraft({ label: presetLabel ?? "", street: "", houseNumber: "", zipCode: "", city: "", country: "" });
    setEditingAddressIdx(null);
    setShowAddressForm(true);
  };

  const openEditAddress = (idx: number) => {
    setAddressDraft({ ...profile.addresses[idx] });
    setEditingAddressIdx(idx);
    setShowAddressForm(true);
  };

  const saveAddress = () => {
    if (!addressDraft.label.trim()) return;
    setProfile(prev => {
      const addrs = [...prev.addresses];
      if (editingAddressIdx !== null) {
        addrs[editingAddressIdx] = addressDraft;
      } else {
        addrs.push(addressDraft);
      }
      return { ...prev, addresses: addrs };
    });
    setShowAddressForm(false);
    setEditingAddressIdx(null);
  };

  const removeAddress = (idx: number) => {
    setProfile(prev => ({
      ...prev,
      addresses: prev.addresses.filter((_, i) => i !== idx),
    }));
  };

  // 1827: absences — entries like the contact entries, form inline like the address form.
  const [absenceForm, setAbsenceForm] = useState<{ idx: number | null; draft: OwnAbsence } | null>(null);
  const [audienceOpen, setAudienceOpen] = useState(false);
  const openAddAbsence = () => {
    const today = todayIso;
    setAbsenceForm({ idx: null, draft: { id: newAbsenceId(), from: today, until: today, text: "", audience: { ...AUDIENCE_ALL } } });
  };
  const openEditAbsence = (idx: number) => {
    const a = profile.absences[idx];
    if (a) setAbsenceForm({ idx, draft: { ...a, audience: { ...a.audience, lists: [...a.audience.lists], contacts: [...a.audience.contacts] } } });
  };
  const absenceDraft = absenceForm?.draft ?? null;
  const absenceEndBeforeStart = !!absenceDraft && !!absenceDraft.from && !!absenceDraft.until && absenceDraft.until < absenceDraft.from;
  const absenceComplete = !!absenceDraft && !!absenceDraft.from && !!absenceDraft.until && !absenceEndBeforeStart;
  const updateAbsenceDraft = (patch: Partial<OwnAbsence>) => setAbsenceForm((f) => (f ? { ...f, draft: { ...f.draft, ...patch } } : f));
  const saveAbsence = () => {
    if (!absenceForm || !absenceComplete) return;
    const clean: OwnAbsence = { ...absenceForm.draft, text: absenceForm.draft.text.trim().slice(0, ABSENCE_TEXT_MAX) };
    setProfile(prev => {
      const list = [...(prev.absences ?? [])];
      if (absenceForm.idx !== null) list[absenceForm.idx] = clean;
      else list.push(clean);
      return { ...prev, absences: list };
    });
    setAbsenceForm(null);
  };
  const removeAbsence = (idx: number) => {
    setProfile(prev => ({ ...prev, absences: (prev.absences ?? []).filter((_, i) => i !== idx) }));
  };

  // Contact entries
  const [showContactForm, setShowContactForm] = useState(false);
  const [editingContactIdx, setEditingContactIdx] = useState<number | null>(null);
  const [contactDraft, setContactDraft] = useState<ContactEntry>({ type: "mobile", label: t("profile.contactLabelPrivate"), value: "" });

  const openAddContact = () => {
    setContactDraft({ type: "mobile", label: t("profile.contactLabelPrivate"), value: "" });
    setEditingContactIdx(null);
    setShowContactForm(true);
  };

  const openEditContact = (idx: number) => {
    setContactDraft({ ...profile.contactEntries[idx] });
    setEditingContactIdx(idx);
    setShowContactForm(true);
  };

  const saveContact = () => {
    if (!contactDraft.value.trim()) return;
    setProfile(prev => {
      const entries = [...prev.contactEntries];
      if (editingContactIdx !== null) {
        entries[editingContactIdx] = contactDraft;
      } else {
        entries.push(contactDraft);
      }
      return { ...prev, contactEntries: entries };
    });
    setShowContactForm(false);
    setEditingContactIdx(null);
  };

  const removeContact = (idx: number) => {
    setProfile(prev => ({
      ...prev,
      contactEntries: prev.contactEntries.filter((_, i) => i !== idx),
    }));
  };

  // 7096: the open form follows the stored profile (`profile-form.ts`) — a
  // deletion or a save from another own device, a guardian's change, „Profildaten
  // löschen" below. `storedRef` is what was stored when the form last matched it.
  const storedRef = useRef<ProfileData>(profile);
  const formsRef = useRef({ profile, showAddressForm, editingAddressIdx, addressDraft, showContactForm, editingContactIdx, contactDraft, absenceForm });
  formsRef.current = { profile, showAddressForm, editingAddressIdx, addressDraft, showContactForm, editingContactIdx, contactDraft, absenceForm };
  const followStored = (): ProfileData => {
    const now = formsRef.current;
    const before = storedRef.current;
    // Name freshly read: the identity remembered at opening still carries a deleted one.
    const stored = loadProfile(loadIdentity(), t);
    const next = followStoredProfile(before, now.profile, stored);
    storedRef.current = stored;
    // An entry open for editing: it may have moved, or be gone. Gone and not
    // touched, its form closes; what the person typed stays, as a new entry.
    const reopen = <E,>(open: boolean, idx: number | null, draft: E | undefined, was: readonly E[], is: readonly E[]) => {
      if (!open || idx === null) return { idx, close: false };
      const at = followIndex(was, is, idx);
      return { idx: at, close: at === null && JSON.stringify(was[idx]) === JSON.stringify(draft) };
    };
    const address = reopen(now.showAddressForm, now.editingAddressIdx, now.addressDraft, now.profile.addresses, next.addresses);
    const contact = reopen(now.showContactForm, now.editingContactIdx, now.contactDraft, now.profile.contactEntries, next.contactEntries);
    const absence = reopen(now.absenceForm !== null, now.absenceForm?.idx ?? null, now.absenceForm?.draft, now.profile.absences, next.absences);
    // Kept here at once too: saving follows twice before the next render.
    const after = {
      ...now,
      profile: next,
      editingAddressIdx: address.idx,
      showAddressForm: now.showAddressForm && !address.close,
      editingContactIdx: contact.idx,
      showContactForm: now.showContactForm && !contact.close,
      absenceForm: now.absenceForm && !absence.close ? { ...now.absenceForm, idx: absence.idx } : null,
    };
    formsRef.current = after;
    setProfile(next);
    setEditingAddressIdx(after.editingAddressIdx);
    setShowAddressForm(after.showAddressForm);
    setEditingContactIdx(after.editingContactIdx);
    setShowContactForm(after.showContactForm);
    setAbsenceForm(after.absenceForm);
    return next;
  };
  const followStoredRef = useRef(followStored);
  followStoredRef.current = followStored;
  useEffect(() => {
    const onStored = () => { followStoredRef.current(); };
    window.addEventListener("aregoland-profile-updated", onStored);
    return () => window.removeEventListener("aregoland-profile-updated", onStored);
  }, []);

  const initials = (
    (profile.firstName?.[0] ?? "").toUpperCase() +
    ((profile.lastName?.[0] ?? "") || (profile.firstName?.[1] ?? "")).toUpperCase()
  );

  const handleCopyId = () => {
    navigator.clipboard.writeText(uniqueId);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  /**
   * 997b: Tauscht die AL-ID gegen eine frische. Aussuchen kann man sie nicht —
   * der Server zieht die nächste Nummer aus seinem Zähler. `changeAlIdOnServer`
   * spiegelt sie selbst lokal, die Anzeige oben zieht über das
   * `aregoland-al-id-updated`-Event nach.
   */
  const handleChangeAlId = async () => {
    if (!identity || idChanging) return;
    setIdActionError(null);
    setIdChanging(true);
    const res = await changeAlIdOnServer(identity);
    setIdChanging(false);
    setShowIdChange(false);
    if (res.ok) {
      // Kein Erfolgs-Toast: die neue AL-ID steht ab jetzt oben im Profil — der
      // geänderte Stand IST die Rückmeldung (`0 App Module.md` 0.1.56).
      setIdActionError(null);
      return;
    }
    // Die Absage steht unter der Knopf-Reihe, aus der sie kam, und bleibt dort
    // bis zum nächsten Versuch. Vorher schloss der Dialog und ein Toast trug den
    // Grund davon — samt dem Zeitpunkt, den man sich hätte merken sollen.
    if (res.reason === 'too_soon') {
      // Der Server sagt, ab wann es wieder geht — den Zeitpunkt zeigen wir, statt
      // den Nutzer raten zu lassen. Fehlt er (Alt-Server), bleibt der Satz allgemein.
      setIdActionError(res.nextAt
        ? t('profile.idChangeTooSoonAt', { when: res.nextAt.toLocaleString(i18n.language) })
        : t('profile.idChangeTooSoon'));
      return;
    }
    setIdActionError(res.reason === 'no_al_id' ? t('profile.idChangeNoId') : t('profile.idChangeFailed'));
  };

  /**
   * 1001: Der getippte Wunsch ohne mitgetipptes „AL-" und in Großbuchstaben —
   * dieselbe Form, die der Server speichert. Nur fürs Anzeigen und um zu wissen,
   * ab wann sich das Fragen lohnt; entschieden wird alles am Server.
   */
  const wishCore = wishInput.trim().toUpperCase().replace(/^AL-/, "");
  const wishLongEnough = wishCore.length >= AL_ID_WISH_MIN_LEN;

  /**
   * 1031: Steht das Urteil des Servers noch? Es gehört zu genau dem Text, der
   * abgeschickt wurde. Tippt der Mensch etwas anderes, ist es hinfällig; tippt
   * er wieder dasselbe, gilt es wieder — dazu hat der Server ja schon gesprochen.
   */
  const wishDeniedNow = wishDenied && wishDenied.core === wishCore ? wishDenied : null;

  /**
   * 1001: Sofort-Rückmeldung beim Tippen. Kurz abwarten (der Mensch tippt
   * weiter), dann EINE Frage an den Server. Die Antwort auf einen alten Stand
   * wird verworfen — sonst überholt eine langsame Antwort eine schnellere und
   * das Feld zeigt das Urteil über einen Text, der gar nicht mehr dasteht.
   * Kürzer als die Mindestlänge wird gar nicht erst gefragt: „zu kurz" weiß die
   * App selbst, dafür braucht es kein Netz.
   */
  useEffect(() => {
    if (!showIdWish) return;
    // Erst das alte Urteil wegräumen: es galt für einen Text, der nicht mehr
    // dasteht. Sonst stünde „schon vergeben" noch eine halbe Sekunde unter der
    // frisch getippten ID und der Knopf bliebe solange gesperrt.
    setWishCheck(null);
    if (!wishLongEnough) return;
    // 1031: Zu genau diesem Text hat der Server schon Nein gesagt. Das ist das
    // verbindliche Urteil, eine Auskunft trägt nichts mehr dazu bei. Wichtiger
    // noch: dieser Neu-Lauf räumt über sein Aufräumen einen noch laufenden
    // Wecker samt unterwegs befindlicher Antwort weg — die Absage kommt genau
    // dann, wenn jemand innerhalb der 400 ms nach dem letzten Tastendruck
    // abschickt, also mitten in die laufende Auskunft hinein.
    if (wishDeniedNow) return;
    let aktuell = true;
    const timer = setTimeout(async () => {
      const res = await checkAlIdAvailable(wishCore);
      if (aktuell) setWishCheck(res);
    }, 400);
    return () => { aktuell = false; clearTimeout(timer); };
  }, [showIdWish, wishCore, wishLongEnough, wishDeniedNow]);

  const openIdWish = () => {
    setWishInput("");
    setWishCheck(null);
    setWishDenied(null);
    setShowIdWish(true);
  };

  /**
   * 1001: Setzt die ausgesuchte AL-ID. Der Server entscheidet — die Auskunft
   * beim Tippen ist nur eine Auskunft, zwischen ihr und dem Abschicken kann
   * jemand schneller gewesen sein. Jeder Grund bekommt seinen eigenen Satz;
   * eine technische Meldung sieht der Nutzer nie.
   */
  const handleWishAlId = async () => {
    if (!identity || wishBusy || !wishLongEnough) return;
    // 1031: Den abgeschickten Text festhalten — das Urteil gehört zu IHM, nicht
    // zu dem, was beim Eintreffen der Antwort im Feld steht.
    const core = wishCore;
    setWishBusy(true);
    const res = await wishAlIdOnServer(identity, core);
    setWishBusy(false);
    if (res.ok) {
      // Kein Erfolgs-Toast: die gewählte AL-ID steht oben im Profil.
      setShowIdWish(false);
      setIdActionError(null);
      return;
    }
    if (res.reason === 'too_soon') {
      // „Zu früh" liegt nicht am getippten Text — die Absage gehört darum nicht
      // ans Feld, sondern unter die Knopf-Reihe, aus der der Weg kam.
      setShowIdWish(false);
      setIdActionError(res.nextAt
        ? t('profile.idChangeTooSoonAt', { when: res.nextAt.toLocaleString(i18n.language) })
        : t('profile.idChangeTooSoon'));
      return;
    }
    // Grund am Feld stehen lassen (das Blatt bleibt offen) — der Mensch soll
    // gleich etwas anderes eintippen können, ohne den Weg neu zu öffnen.
    setWishDenied({ core, reason: res.reason });
  };

  /** 1001: Ablehnungs-Grund als Satz. Für jeden Grund einer, nie „Fehler 409". */
  const wishReasonText = (reason: AlIdWishReason): string => t(`profile.idWishReason.${reason}`);

  /**
   * 1031: Was am Feld steht. Das Urteil des Servers zuerst — es ist das spätere
   * und das verbindliche; die Auskunft beim Tippen darf es nie überholen. Die
   * Rangfolge steht hier im Anzeigen und nicht in der Reihenfolge zweier
   * Schreiber, weil nur so KEINE Reihenfolge sie umdrehen kann.
   */
  const wishError = wishDeniedNow
    ? wishReasonText(wishDeniedNow.reason)
    : wishCheck && !wishCheck.available ? wishReasonText(wishCheck.reason) : undefined;
  /** Die frohe Botschaft gilt nur, solange keine Absage zu diesem Text steht. */
  const wishFreeId = !wishDeniedNow && wishCheck?.available ? wishCheck.alId : null;
  /**
   * 1031: „Hat nicht geklappt" ist kein Urteil über den Text — da war das Netz
   * weg oder die Unterschrift weggeklickt. Derselbe Wunsch muss dann noch einmal
   * drückbar sein (der Satz sagt genau das). Jede andere Absage gilt genau
   * diesem Text und bleibt gesperrt, bis der Mensch etwas anderes eintippt.
   */
  const wishBlocked = wishDeniedNow
    ? wishDeniedNow.reason !== 'failed'
    : wishCheck ? !wishCheck.available : false;

  const openIdVoucher = () => {
    setVoucherInput("");
    setVoucherWish("");
    setVoucherMuster(null);
    setVoucherDenied(null);
    setVoucherRulesOpen(false);
    setShowIdVoucher(true);
  };

  /**
   * 1042b: Löst den getippten Gutschein ein. Es gibt hier NICHTS auszusuchen —
   * welche AL-ID dabei herauskommt, steht auf dem Gutschein. Der Code wird
   * geschickt, wie er getippt wurde (groß/klein, mit oder ohne Striche); aufgeräumt
   * wird er am Server, der genau das prüfen muss, was signiert wurde.
   */
  const handleRedeemVoucher = async () => {
    const code = voucherInput.trim();
    if (!identity || voucherBusy || !code) return;
    setVoucherBusy(true);
    const res = await redeemAlIdVoucherOnServer(identity, code, voucherWish.trim());
    setVoucherBusy(false);
    if (res.ok) {
      // Kein Erfolgs-Toast: die eingelöste AL-ID steht oben im Profil.
      setShowIdVoucher(false);
      setIdActionError(null);
      return;
    }
    // 1342es: Auf einem OFFENEN Gutschein steht keine Nummer, sondern ein Muster.
    // Das erfährt die App erst hier — sie hat ja nur den Code. Also klappt jetzt
    // das zweite Feld auf, und der Mensch sieht, was er eintippen darf.
    //
    // Das Muster bleibt stehen, sobald es einmal da war: die nächste Ablehnung
    // („zu kurz", „schon vergeben") kommt ohne es zurück, und ohne diese Zeile
    // verschwände das Feld mitten im Tippen wieder.
    if (res.muster) setVoucherMuster(res.muster);
    // Der Grund bleibt am Feld stehen und das Blatt offen — wer sich vertippt
    // hat, soll gleich weitertippen können, ohne den Weg neu zu öffnen.
    setVoucherDenied({ code, wish: voucherWish.trim(), reason: res.reason });
  };

  /**
   * Steht das Urteil noch? Es gehört zu genau dem Code, der abgeschickt wurde.
   * Tippt der Mensch etwas anderes, ist es hinfällig.
   */
  //
  // 1342es: Bei einem offenen Gutschein gehört es zu BEIDEM — Code und Wahl.
  // Tippt der Mensch eine andere Nummer, ist „schon vergeben" hinfällig, auch
  // wenn der Code derselbe blieb.
  const voucherDeniedNow =
    voucherDenied
    && voucherDenied.code === voucherInput.trim()
    && voucherDenied.wish === voucherWish.trim()
      ? voucherDenied : null;
  /** Jede Ablehnung ist ein Satz, nie ein Fehlercode. */
  const voucherError = voucherDeniedNow
    ? t(`profile.idVoucherReason.${voucherDeniedNow.reason}`)
    : undefined;
  /**
   * „Hat nicht geklappt" und „zu viele Versuche" sind kein Urteil über den Code —
   * da war das Netz weg, die Unterschrift weggeklickt oder die Bremse dran.
   * Derselbe Code muss dann noch einmal drückbar sein (die Sätze sagen genau das).
   */
  //
  // 1342es: `wish_required` gehört ebenfalls dazu — es ist keine Ablehnung des
  // Codes, sondern die Rückfrage „such dir eine Nummer aus". Der Knopf muss
  // danach drückbar bleiben, sonst käme der Mensch nicht weiter.
  const voucherBlocked =
    !!voucherDeniedNow
    && voucherDeniedNow.reason !== 'failed'
    && voucherDeniedNow.reason !== 'rate_limit'
    && voucherDeniedNow.reason !== 'wish_required';

  const handleSave = () => {
    // 7096: never write back a value that changed in the store meanwhile.
    const form = followStored();
    const clean: ProfileData = {
      firstName: form.firstName ?? "",
      lastName: form.lastName ?? "",
      nickname: form.nickname ?? "",
      status: form.status ?? "",
      birthday: form.birthday ?? "",
      birthdayVisibility: form.birthdayVisibility ?? "none",
      birthdayParts: form.birthdayParts,
      birthdayAgeUnits: form.birthdayAgeUnits,
      socialLinks: (form.socialLinks ?? []).filter(l => l.username.trim()),
      addresses: (form.addresses ?? []).filter(a => a.label.trim()),
      contactEntries: (form.contactEntries ?? []).filter(c => c.value.trim()),
      avatarBase64: form.avatarBase64 ?? null,
      absences: form.absences ?? [],
    };
    // A deleted profile and nothing typed since: there is nothing to save. An
    // empty profile would lift the withdrawal at the contacts (`isMyProfileDeleted`).
    if (isMyProfileDeleted() && JSON.stringify(clean) === JSON.stringify(storedRef.current)) return;
    writeLocal(PROFILE_KEY, JSON.stringify(clean));
    // Also update displayName in identity
    //
    // 2941d: Auch ein GELEERTER Name gilt. Bis hierher blieb der alte volle Name
    // in der Identität stehen, sobald Vor- und Nachname leer waren — und ging
    // weiter an QR-Code, Kontaktkarte und (bis 2941d) ins Verzeichnis. Ohne
    // Namen fällt die Anzeige bei anderen auf die AL-ID zurück (961).
    // 2943: frisch gelesen und nur den Namen gesetzt (setOwnDisplayName /
    // clearOwnDisplayName) — der beim Öffnen gemerkte Stand hätte is_child/
    // guardians/accountType überschrieben, die auth_ok oder die Kind-Aktionen
    // inzwischen geschrieben haben.
    if (identity) {
      const fullName = [clean.firstName.trim(), clean.lastName.trim()].filter(Boolean).join(" ");
      const current = loadIdentity()?.displayName ?? "";
      // Der Platzhalter eines namenlosen Kontos (Geräte-Fingerabdruck, 364) ist
      // schon „kein Name" — ihn gegen "" zu tauschen änderte nichts.
      if (fullName !== current && !(fullName === "" && isDeviceIdFingerprint(current))) {
        if (fullName) setOwnDisplayName(fullName);
        else clearOwnDisplayName();
      }
    }
    // Kind: den Spitznamen an die Verwalter melden — ab FSK 12 gar nicht (das Kind
    // bestimmt selbst), darunter verschlossen über die Kind→Verwalter-Bridge, ohne
    // Warteschlange: offline verpasst der Verwalter den Hinweis (CEO 2941, T3).
    if (isChild) {
      void sendChildProfileEditLive(clean.nickname);
    }
    // Eigenes Profil an die eigenen verknüpften Geräte syncen (Aufgabe 483).
    // Vorher landete eine Namens-/Bild-Änderung nur lokal, nie auf dem 2. Gerät.
    broadcastOwnProfile();
    // Notify other components (Dashboard, ChatList) about avatar change
    window.dispatchEvent(new Event("aregoland-profile-updated"));
    // Kein Erfolgs-Toast: Name und Bild stehen ab jetzt oben im Profil — und in
    // jeder Liste, die sie zeigt (0.1.56).
  };

  const handleAvatarUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 500_000) {
      // max 500KB — sichtbare Rückmeldung statt stillem Abbruch
      setAvatarError(t('profile.avatarTooLarge', { size: Math.round(file.size / 1000) }));
      e.target.value = "";
      return;
    }
    setAvatarError(null);
    e.target.value = "";
    // 3405: the picture goes to every contact — camera location and device out first.
    void stripMediaMetadata(file).then((clean) => {
      const reader = new FileReader();
      reader.onload = () => {
        update({ avatarBase64: reader.result as string });
      };
      reader.readAsDataURL(clean);
    }).catch(() => setAvatarError(t('spaces.fileReadFailed')));
  };

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">

      <AppHeader
        title={t('profile.title')}
        onBack={onBack}
        onOpenProfile={onBack}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />


      <div className="flex-1 overflow-y-auto">
        <div className={`py-6 ${SCREEN_EDGE} max-w-lg mx-auto w-full flex flex-col items-center`}>

          {/* Avatar Section */}
          <div
            role="button"
            tabIndex={0}
            aria-label={t('profile.avatarChange')}
            className="relative mb-8 group cursor-pointer rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            onClick={() => fileInputRef.current?.click()}
            onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fileInputRef.current?.click(); } }}
          >
            <div className="w-32 h-32 rounded-full border-4 border-line shadow-xl bg-icon-blue-solid text-white flex items-center justify-center overflow-hidden">
              {profile.avatarBase64 ? (
                <img src={profile.avatarBase64} alt={t('profile.avatarAlt')} className="w-full h-full object-cover" />
              ) : (
                <span className="text-4xl font-bold select-none">{initials}</span>
              )}
            </div>
            {/* Die Ebene liegt AUF dem Profilbild → Aufschrift auf Medien (0.1.27):
                eigene Flaeche, weisse Glyphe. `text-fg` auf einer `bg-fg/20`-Toenung
                war in beiden Themes fast unsichtbar (gleiche Rolle auf sich selbst). */}
            <div className={`absolute inset-0 ${MEDIA_SURFACE} rounded-full flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity`}>
              <Camera size={32} aria-hidden="true" />
            </div>
            <div className="absolute bottom-1 end-1 bg-accent p-2 rounded-full border-4 border-line text-accent-fg">
              <Camera size={16} aria-hidden="true" />
            </div>
            {profile.avatarBase64 && (
              /* Tap-Ziel 44 x 44 (R5), sichtbar bleiben 28 px: der Knopf selbst
                 ist durchsichtig und traegt sein Abzeichen als Kern. Ein voller
                 44-px-Kreis wuerde ein Viertel des Bildes zudecken — WCAG 2.5.8
                 verlangt die 44 fuer das ZIEL, nicht fuer das Bild darauf. Die
                 negativen Kanten (-2 = 8 px) heben den groesseren Rahmen genau
                 wieder auf: das Abzeichen sitzt, wo es vorher sass.
                 Vorher stand hier `min-h-0 w-7 h-7` — die Aufrufstelle hat die
                 Zusage des Bausteins unterschritten; heute kann sie das nicht
                 mehr (Button, TAP_ZIEL). */
              <Button
                variant="ghost"
                size="icon"
                onClick={(e) => { e.stopPropagation(); update({ avatarBase64: null }); }}
                className="absolute -top-2 -end-2"
                aria-label={t('common.delete')}
              >
                <span
                  className="w-7 h-7 rounded-full border-2 border-line bg-danger text-danger-fg flex items-center justify-center"
                  aria-hidden="true"
                >
                  <X size={12} />
                </span>
              </Button>
            )}
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={handleAvatarUpload}
            />
          </div>

          {/* Ansage-Bereich steht vorher schon da (0.1.64): die Absage kommt nach der
              Bildwahl — sonst bliebe sie beim Erscheinen stumm. */}
          <InlineError className="-mt-6 mb-6 max-w-xs">{avatarError || null}</InlineError>

          {/* Unique ID Section */}
          <div className="w-full bg-accent-soft border border-accent/30 rounded-2xl p-4 mb-4 flex flex-col items-center text-center relative overflow-hidden">
            <div className="absolute top-0 start-0 w-1 h-full bg-accent"></div>
            <span className="text-accent text-xs font-bold uppercase tracking-wider mb-1">{t('profile.yourId')}</span>
            <div className="flex w-full items-center justify-center gap-3">
              {uniqueId ? (
                <>
                  {/*
                    1100e: Eine AL-ID darf bis zu 32 Zeichen lang sein (`AL-` dazu
                    also 35). In `text-2xl tracking-widest` wären das rund 590 px —
                    weit über der Breite eines Handys, und die Umgebung hat
                    `overflow-hidden`, hätte sie also STUMM abgeschnitten. Darum
                    zwei Dinge: `break-all` (eine AL-ID hat keine Leerzeichen, an
                    denen sie von selbst umbräche) und eine kleinere Stufe, sobald
                    sie lang wird. Kurze IDs — und das sind heute alle — sehen
                    unverändert aus.
                  */}
                  <span className={`font-mono font-bold text-fg min-w-0 break-all ${
                    uniqueId.length > 12 ? 'text-base tracking-wider' : 'text-2xl tracking-widest'
                  }`}>{uniqueId}</span>
                  <Button
                    variant="ghost"
                    onClick={handleCopyId}
                    className="w-11 h-11 shrink-0 rounded-lg px-0 text-accent hover:bg-accent-soft"
                    title={t('profile.copyId')}
                    aria-label={t('profile.copyId')}
                  >
                    {copied ? <Check size={18} aria-hidden="true" /> : <Copy size={18} aria-hidden="true" />}
                  </Button>
                </>
              ) : (
                <span className="text-lg font-medium text-fg-muted">{t('profile.idPending')}</span>
              )}
            </div>
            {/*
              1001: Für Erwachsene stimmt „aussuchen kannst du sie nicht" nicht
              mehr. Zwei Sätze statt einem — der Kinder-Satz sagt weiterhin nichts
              vom Aussuchen (kein „ab 18 möglich", das weckt nur Begehrlichkeiten).
            */}
            <p className="text-xs text-fg-muted mt-2">
              {t(fskLevel >= 18 ? 'profile.idUniqueAdult' : 'profile.idUnique')}
            </p>
            {/*
              997b: Wechseln ist eine Neben-Aktion an der Anzeige, also eine der
              leisen Stufen (0.1.7) — weich im Warn-Ton, weil die alte ID danach
              tot ist. Gewechselt werden kann nur, wenn schon eine ID da ist.
            */}
          </div>

          {/*
            1172m: Die Neben-Aktionen stehen UNTER der Karte, nicht darin.
            Grund ist der Kontrast, nicht der Geschmack: Die Karte ist eine
            weiche Toenung (`bg-accent-soft`), der Wechseln-Knopf ebenfalls
            (`variant="soft" tone="warning"`). Zwei Toenungen uebereinander
            ergeben einen Grund, fuer den die gemessene Zusage nicht gilt — sie
            gilt fuer `text-<rolle>` auf `bg-<rolle>-soft` ueber den DREI
            neutralen Flaechen (0.1.2), nicht ueber einer zweiten Toenung.
            Gemessen: 3,94 : 1 bei 14 px statt der noetigen 4,5 (R5).
            Hier unten liegt neutraler Grund, und die Zusage haelt wieder —
            fuer alle Knoepfe und fuer jeden, der spaeter dazukommt.
            Gefunden vom Ansichts-Modus des UI-Standard-Pruefers.
          */}
          <div className="w-full flex flex-wrap items-center justify-center gap-2 mb-4">
              {/*
                1057d: „Wechseln" gibt es ab FSK 12 — darunter erscheint der Knopf
                gar nicht (Katalog `fsk-catalog.ts`). Kein Hinweis, kein
                grauer Knopf. Entschieden wird die Grenze am Server
                (`account:al-id-change`), das hier ist nur der Spiegel.
              */}
              {hasFskFor('account:al-id-change') && (
                <Button
                  variant="soft"
                  tone="warning"
                  size="sm"
                  onClick={() => setShowIdChange(true)}
                  disabled={!uniqueId || idChanging}
                >
                  {t('profile.idChange')}
                </Button>
              )}
              {/*
                1001: „Aussuchen" gibt es erst ab FSK 18 — darunter erscheint der
                Knopf gar nicht. Bewusst OHNE Hinweis „ab 18 möglich": das weckt
                bei Kindern nur Begehrlichkeiten.
                Die Sichtbarkeit ist reine Höflichkeit; entschieden wird die
                Altersgrenze am Server, aus user_auth.
              */}
              {fskLevel >= 18 && (
                <Button variant="secondary" size="sm" onClick={openIdWish}>
                  {t('profile.idWish')}
                </Button>
              )}
              {/*
                1042b: „Gutschein einlösen" steht für ALLE da — anders als das
                Aussuchen, das erst ab 18 auftaucht. Hier sucht sich niemand etwas
                aus: die AL-ID steht schon auf dem Gutschein und ist von uns
                geprüft, also darf auch ein Kind ein Geschenk einlösen. Gesperrt
                nur, solange gar keine AL-ID da ist — genauso wie das Wechseln.
              */}
              <Button
                variant="secondary"
                size="sm"
                onClick={openIdVoucher}
                disabled={!uniqueId || voucherBusy}
                aria-describedby={idActionError ? "al-id-absage" : undefined}
              >
                {t('profile.idVoucher')}
              </Button>
          </div>
          {/* Die Absage zu den AL-ID-Wegen — unter der Reihe, aus der sie kam,
              und sie bleibt bis zum nächsten Versuch stehen (0.1.56). */}
          {/* Hülle und Absage stehen immer, nur der Satz ist bedingt (0.1.64) — der
              Abstand kommt erst mit dem Satz. */}
          <div className={idActionError ? "w-full mb-4" : "w-full"}><InlineError id="al-id-absage">{idActionError}</InlineError></div>

          {/*
            997b: Wechsel-Bestätigung. Unumkehrbar (die alte Nummer ist danach
            weg und lässt sich nicht zurückholen) → `destructive`, damit
            „Abbrechen" auf dem Handy oben steht und der Daumen nicht
            versehentlich wechselt.
          */}
          {/* delete-confirm-ok: die AL-ID wechseln löscht nichts; eine Stufe (CEO 3276d) */}
          <ConfirmDialog
            open={showIdChange}
            onOpenChange={setShowIdChange}
            variant="destructive"
            busy={idChanging}
            title={t('profile.idChangeTitle')}
            description={t('profile.idChangeExplain')}
            confirmLabel={t('profile.idChangeConfirm')}
            cancelLabel={t('common.cancel')}
            onConfirm={handleChangeAlId}
          />

          {/*
            1001: AL-ID aussuchen. Kein Bestätigungs-Dialog obendrauf — dass die
            bisherige ID danach nicht mehr gilt, steht als Warn-Hinweis IM Blatt,
            und der eine hervorgehobene Knopf ist die Bestätigung (0.1.8).
          */}
          <BottomSheet
            open={showIdWish}
            onClose={() => setShowIdWish(false)}
            ariaLabel={t('profile.idWishTitle')}
          >
            <div className="flex items-center justify-between px-5 py-3">
              <DialogTitle className="font-bold text-lg text-fg">{t('profile.idWishTitle')}</DialogTitle>
              <DialogClose asChild>
                <Button variant="ghost" size="icon" aria-label={t('common.close')}>
                  <X size={20} aria-hidden="true" />
                </Button>
              </DialogClose>
            </div>
            <div className="px-5 pb-6 space-y-4">
              <NoticeBox tone="danger">
                {t('profile.idWishWarn')}
              </NoticeBox>
              <TextField
                value={wishInput}
                onChange={setWishInput}
                label={t('profile.idWishLabel')}
                hint={t('profile.idWishHint')}
                placeholder={t('profile.idWishPlaceholder')}
                error={wishError}
                charwise
                autoCapitalize="characters"
                autoCorrect="off"
                spellCheck={false}
                /* 1100e: 32 Zeichen Kern plus ein mitgetipptes `AL-`, das Zeile
                   515 wieder abschneidet. Weniger hier hieße: die erlaubte Länge
                   ist gar nicht eintippbar. */
                maxLength={35}
                disabled={wishBusy}
              />
              {/*
                Die frohe Botschaft. Der höfliche Ansage-Bereich meldet sie dem Screenreader
                nach, ohne ihn zu unterbrechen — den Gegenfall (abgelehnt) trägt
                schon das Feld selbst über `error` (0.1.37).
              */}
              {/* Ansage-Bereich steht vorher schon da (0.1.64): die Auskunft kommt 400 ms
                  nach dem letzten Tastendruck — sonst bliebe sie beim Erscheinen stumm. */}
              <LiveRegion tone="polite">
                {wishFreeId && (
                  <p className="flex items-start gap-2 text-sm text-accent">
                    <Check size={16} className="shrink-0 mt-0.5" aria-hidden="true" />
                    {t('profile.idWishFree', { id: wishFreeId })}
                  </p>
                )}
              </LiveRegion>
              <NoticeBox tone="info">
                {t('profile.idWishReserved')}
              </NoticeBox>
              <Button
                block
                onClick={handleWishAlId}
                disabled={wishBusy || !wishLongEnough || wishBlocked}
              >
                {t('profile.idWishSubmit')}
              </Button>
            </div>
          </BottomSheet>

          {/*
            1042b: Gutschein einlösen. Aufgebaut wie das Aussuchen-Blatt (0.1.8):
            Warn-Hinweis, ein Feld, ein hervorgehobener Knopf — der IST die
            Bestätigung, ein Dialog obendrauf wäre eine Ebene zu viel. Kein Wort
            über Geld: kein Preis, weil über AL-ID-Preise nichts entschieden
            ist — und kein „geschenkt"/„kostenlos", weil P15 eine
            Gratis-Behauptung verbietet.
          */}
          <BottomSheet
            open={showIdVoucher}
            onClose={() => setShowIdVoucher(false)}
            ariaLabel={t('profile.idVoucherTitle')}
          >
            <div className="flex items-center justify-between px-5 py-3">
              <DialogTitle className="font-bold text-lg text-fg">{t('profile.idVoucherTitle')}</DialogTitle>
              <DialogClose asChild>
                <Button variant="ghost" size="icon" aria-label={t('common.close')}>
                  <X size={20} aria-hidden="true" />
                </Button>
              </DialogClose>
            </div>
            <div className="px-5 pb-6 space-y-4">
              <NoticeBox tone="danger">
                {t('profile.idVoucherWarn')}
              </NoticeBox>
              <TextField
                value={voucherInput}
                onChange={setVoucherInput}
                label={t('profile.idVoucherLabel')}
                hint={t('profile.idVoucherHint')}
                placeholder={t('profile.idVoucherPlaceholder')}
                error={voucherMuster ? undefined : voucherError}
                charwise
                autoCapitalize="characters"
                autoCorrect="off"
                spellCheck={false}
                maxLength={24}
                disabled={voucherBusy}
              />
              {/*
                1342es: Steht auf dem Gutschein keine Nummer, sondern ein Muster,
                sucht der Mensch sich seine selbst aus. Das Feld klappt erst auf,
                wenn der Server das gesagt hat — vorher weiß niemand, welche Sorte
                Zettel das ist, und ein leeres Feld „nur für den Fall" stünde bei
                jedem gewöhnlichen Gutschein im Weg (P13).

                Die Ablehnung hängt ab hier an DIESEM Feld: „zu kurz" und „schon
                vergeben" gelten der Wahl, nicht dem Code.
              */}
              {voucherMuster && (
                <>
                  {/*
                    Das Muster gehoert NICHT in die `hint`-Zeile des Feldes: dort
                    tritt ein `error` an seine Stelle (0.1.37), und beim offenen
                    Gutschein steht IMMER einer da — die Absage ist ja der Grund,
                    aus dem das Feld ueberhaupt aufgeklappt ist. Der Mensch saehe
                    dann ein Feld und nie, was hineingehoert. Also ein eigener
                    Kasten, der stehen bleibt (P14).
                  */}
                  <NoticeBox tone="info">
                    {t(
                      voucherMuster.max === null
                        ? 'profile.idVoucherWishHintAb'
                        : 'profile.idVoucherWishHintGenau',
                      { praefix: voucherMuster.praefix, n: voucherMuster.min },
                    )}
                  </NoticeBox>
                  <TextField
                    value={voucherWish}
                    onChange={setVoucherWish}
                    label={t('profile.idVoucherWishLabel')}
                    placeholder={t('profile.idVoucherWishPlaceholder')}
                    error={voucherError}
                    autoCorrect="off"
                    spellCheck={false}
                    maxLength={32}
                    disabled={voucherBusy}
                  />
                  {/*
                    1491c: Was nicht geht. Beim OFFENEN Gutschein gelten beide
                    Sperrlisten ungebrochen (2.1.17) — anders als beim festen,
                    bei dem wir die Nummer aussuchen und die reservierte Liste
                    stechen. Der Unterschied ist für niemanden zu erraten, und
                    die Absage kommt sonst erst nach dem Drücken (P14).

                    Zugeklappt, weil ein Verstoß dagegen vom Server ohnehin
                    einen Satz bekommt — wer es vorher wissen will, klappt auf.
                  */}
                  <CollapsibleSection
                    variant="inline"
                    title={t('profile.idVoucherRules')}
                    isOpen={voucherRulesOpen}
                    onToggle={() => setVoucherRulesOpen((v) => !v)}
                  >
                    <ul className="list-disc ps-5 space-y-1.5 text-xs leading-relaxed text-fg-muted">
                      {(t('profile.idVoucherRulesItems', {
                        returnObjects: true, praefix: voucherMuster.praefix,
                      }) as string[]).map((satz) => <li key={satz}>{satz}</li>)}
                    </ul>
                  </CollapsibleSection>
                  {/*
                    Der EINE Punkt, der NICHT zugeklappt sein darf: dass eine
                    fremde Marke die Nummer später wieder wegnimmt, lässt sich
                    durch Ausprobieren nicht herausfinden — wir prüfen es beim
                    Einlösen gar nicht. Wer sich eine ID aussucht, soll das
                    vorher wissen, nicht Monate später aus einem Zwangstausch
                    (2.1.19) erfahren (Aras, 1491a).
                  */}
                  <NoticeBox tone="warning">
                    {t('profile.idVoucherRightsWarn')}
                  </NoticeBox>
                </>
              )}
              <Button
                block
                onClick={handleRedeemVoucher}
                disabled={
                  voucherBusy
                  || !voucherInput.trim()
                  || voucherBlocked
                  || (!!voucherMuster && !voucherWish.trim())
                }
              >
                {t(voucherMuster ? 'profile.idVoucherWishSubmit' : 'profile.idVoucherSubmit')}
              </Button>
            </div>
          </BottomSheet>

          {/* 3301 (U1): the profiles the Häuser know the person by — under the
              AL-ID, as the sheet draws it; not there under 12. */}
          <OwnProfilesSection onOpenHelp={onOpenHelp} />

          {/* Privacy Notice */}
          <NoticeBox tone="accent" className="w-full mb-8">
            <Trans i18nKey="profile.privacyNote" components={{ u: <u /> }} />
          </NoticeBox>

          {/* Form Fields */}
          <div className="w-full space-y-8">

            {/* Personal Info */}
            <div className="space-y-4">
               <h3 className="text-sm font-bold text-fg-muted uppercase tracking-wider mb-2 border-b border-line pb-1">{t('profile.personalData')}</h3>

               {isChild && (
                 <NoticeBox tone="info">{t('settings.childNameOnlyVerwalter')}</NoticeBox>
               )}

               <div className="grid grid-cols-2 gap-4">
                  <TextField
                    value={profile.firstName}
                    onChange={(v) => update({ firstName: v })}
                    label={t('profile.firstName')}
                    placeholder={t('profile.firstNameExample')}
                    readOnly={isChild}
                  />
                  <TextField
                    value={profile.lastName}
                    onChange={(v) => update({ lastName: v })}
                    label={t('profile.lastName')}
                    placeholder={t('profile.lastNameExample')}
                    readOnly={isChild}
                  />
               </div>

               {/* Der Sperr-Hinweis haengt als `hint` am Feld (0.1.37) — vorher
                   ein loser Absatz darunter, der mit dem Feld nicht verbunden war.
                   Die schmueckenden Symbolchen in der Beschriftung fallen weg: der
                   Baustein nimmt einen Text, damit die `label`-Verbindung haelt. */}
               <TextField
                 value={profile.nickname}
                 onChange={(v) => update({ nickname: v })}
                 label={t('profile.nickname')}
                 placeholder={t('profile.nicknamePlaceholder')}
                 readOnly={!canEditNickname}
                 hint={isChild && !canEditNickname ? t('settings.childNicknameLockedByVerwalter') : undefined}
               />

               <TextField
                 value={profile.status}
                 onChange={(v) => update({ status: v })}
                 label={t('profile.status')}
                 placeholder={t('profile.statusPlaceholder')}
               />
            </div>

            {/* Birthday — Support #74 */}
            <div className="space-y-4">
              <h3 className="text-sm font-bold text-fg-muted uppercase tracking-wider mb-2 border-b border-line pb-1 flex items-center gap-2">
                <Cake size={14} /> {t('birthday.section')}
              </h3>

              <div className="space-y-1">
                {/* Datums-Form des Bausteins (0.1.37) mit eigenem Auswaehler statt
                    des nativen `type="date"` — der System-Auswaehler ignoriert das
                    Erscheinungsbild. Ein `max` kennt der Baustein bewusst nicht:
                    die Grenze „nicht in der Zukunft" wird zum Fehler am Feld,
                    damit sie auch beim Tippen sichtbar ist. */}
                <div className="flex items-end gap-2">
                  <TextField
                    form="date"
                    id="birthday-input"
                    value={profile.birthday}
                    onChange={(v) => {
                      setBirthdayError(v > todayIso ? t('birthday.dateFuture') : null);
                      if (v <= todayIso) update({ birthday: v });
                    }}
                    label={t('birthday.dateLabel')}
                    error={birthdayError ?? undefined}
                    className="flex-1"
                  />
                  {profile.birthday && (
                    <Button
                      variant="soft"
                      tone="danger"
                      size="icon"
                      onClick={() => update({ birthday: "" })}
                      aria-label={t('birthday.clear')}
                    >
                      <Trash2 size={16} aria-hidden="true" />
                    </Button>
                  )}
                </div>
              </div>

              {profile.birthday && (
                <>
                  {/* Was rausgeht — drei freie Schalter, jede Kombination erlaubt.
                      Die Gruppe trägt ihre sichtbare Überschrift als Namen: sonst
                      hört ein Screenreader beim Durchspringen nur „Tag" und kurz
                      darauf „Tage" (die Alters-Einheit) — ohne zu wissen, wozu
                      welcher Schalter gehört. */}
                  <div className="space-y-2" role="group" aria-labelledby="birthday-parts-label">
                    <span id="birthday-parts-label" className="text-xs font-medium text-fg-muted">{t('birthday.partsLabel')}</span>
                    <SettingsCard padding="none" className="divide-y divide-line">
                      {BIRTHDAY_PART_ROWS.map(({ key, labelKey, hintKey }) => (
                        <div className="p-3" key={key}>
                          <SettingRow
                            title={t(labelKey)}
                            description={t(hintKey, { value: partExample(key) })}
                            checked={profile.birthdayParts[key]}
                            onChange={(next) => update({ birthdayParts: { ...profile.birthdayParts, [key]: next } })}
                          />
                        </div>
                      ))}
                    </SettingsCard>
                    {!birthdayPreview && (
                      <NoticeBox tone="info">
                        {t('birthday.partsNoneHint')}
                      </NoticeBox>
                    )}
                  </div>

                  {/* Alters-Einheiten — nur wirksam, wenn ein Alter berechenbar ist */}
                  <div className="space-y-2" role="group" aria-labelledby="birthday-units-label">
                    <span id="birthday-units-label" className="text-xs font-medium text-fg-muted">{t('birthday.unitsLabel')}</span>
                    {/* Mehrere aus einer festen Menge → Mehrfachauswahl (0.1.38),
                        Form `list`. Vorher sechs einzelne Schalter-Zeilen ohne
                        Stand-Text und ohne „alle/keine" — beides bringt der
                        Baustein mit. Die Reihenfolge bleibt die kanonische aus
                        AGE_UNITS, nicht die Klick-Reihenfolge des Nutzers. */}
                    <SettingsCard padding="sm">
                      <MultiSelect
                        options={AGE_UNITS.map((unit) => ({
                          value: unit,
                          label: t(AGE_UNIT_LABELS[unit]),
                          disabled: !birthdayHasAge,
                        }))}
                        value={profile.birthdayAgeUnits}
                        onChange={(next) => update({
                          birthdayAgeUnits: AGE_UNITS.filter((u) => next.includes(u)),
                        })}
                        ariaLabel={t('birthday.unitsLabel')}
                        form="list"
                        selectAll
                        summary={t('birthday.unitsSummary', {
                          count: profile.birthdayAgeUnits.length,
                          total: AGE_UNITS.length,
                        })}
                      />
                    </SettingsCard>
                    {!birthdayHasAge && (
                      <NoticeBox tone="info">
                        {t('birthday.unitsLockedHint')}
                      </NoticeBox>
                    )}
                  </div>

                  {/* Live-Vorschau dessen, was die Schalter oben freigeben. Hängt
                      bewusst NICHT an der Sichtbarkeit: sie gehört zur Frage „was
                      gebe ich frei", nicht „wer darf es sehen" — sonst ist die
                      Rückmeldung ausgerechnet in der Voreinstellung „Niemand" weg.
                      Dass gerade niemand es bekommt, sagt der Hinweis darunter.
                      `block` am Label, weil die Anzeige ohne Alter ein
                      Inline-Element ist und sonst an der Überschrift klebt. */}
                  {birthdayPreview && (
                    <div className="space-y-1">
                      <span className="block text-xs font-medium text-fg-muted">{t('birthday.previewLabel')}</span>
                      <BirthdayAge birthday={birthdayPreview} />
                    </div>
                  )}

                  {/* Sichtbarkeit — öffentlich / nur Kontakte / niemand */}
                  <div className="space-y-2">
                    <span className="text-xs font-medium text-fg-muted flex items-center gap-1.5">
                      {profile.birthdayVisibility === 'public' ? <Globe size={12} aria-hidden="true" />
                        : profile.birthdayVisibility === 'contacts' ? <Users size={12} aria-hidden="true" />
                        : <EyeOff size={12} aria-hidden="true" />}
                      {t('birthday.visibilityLabel')}
                    </span>
                    <ChoicePills<BirthdayVisibility>
                      ariaLabel={t('birthday.visibilityLabel')}
                      value={profile.birthdayVisibility}
                      onChange={(v) => update({ birthdayVisibility: v })}
                      options={[
                        { value: 'public', label: t('birthday.visPublic') },
                        { value: 'contacts', label: t('birthday.visContacts') },
                        { value: 'none', label: t('birthday.visNone') },
                      ]}
                    />
                    <p className="text-[11px] text-fg-muted leading-relaxed">
                      {profile.birthdayVisibility === 'none'
                        ? t('birthday.withdrawHint')
                        : t('birthday.shareHint')}
                    </p>
                  </div>
                </>
              )}
            </div>

            {/* Addresses — dynamic */}
            <div className="space-y-4">
              <h3 className="text-sm font-bold text-fg-muted uppercase tracking-wider mb-2 border-b border-line pb-1 flex items-center gap-2">
                <MapPin size={14} /> {t('profile.address')}
              </h3>

              {/* Address cards */}
              {profile.addresses.map((addr, idx) => {
                const line1 = [addr.street, addr.houseNumber].filter(Boolean).join(" ");
                const line2 = [addr.zipCode, addr.city].filter(Boolean).join(" ");
                return (
                  <div key={idx} className="bg-surface border border-line rounded-xl p-4">
                    <div className="flex items-start justify-between mb-1">
                      <div className="flex items-center gap-2">
                        <MapPin size={14} className="text-accent shrink-0" />
                        <span className="text-sm font-semibold text-accent">{addr.label}</span>
                      </div>
                      <div className="flex items-center gap-1">
                        <Button variant="ghost" size="icon" onClick={() => openEditAddress(idx)} aria-label={t('common.edit')}>
                          <Pencil size={14} aria-hidden="true" />
                        </Button>
                        <Button variant="soft" tone="danger" size="icon" onClick={() => removeAddress(idx)} aria-label={t('common.delete')}>
                          <Trash2 size={14} aria-hidden="true" />
                        </Button>
                      </div>
                    </div>
                    <div className="text-sm text-fg-muted ps-[22px]">
                      {line1 && <div>{line1}</div>}
                      {line2 && <div>{line2}</div>}
                      {addr.country && addr.country !== "Deutschland" && <div className="text-fg-muted">{addr.country}</div>}
                    </div>
                  </div>
                );
              })}

              {/* Add address button */}
              {!showAddressForm && (
                <AddEntryButton label={t('profile.addAddress')} onClick={() => openAddAddress()} />
              )}

              {/* Address form (inline) */}
              <AnimatePresence>
                {showAddressForm && (
                  <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: "auto" }}
                    exit={{ opacity: 0, height: 0 }}
                    className="overflow-hidden"
                  >
                    <div className="bg-surface border border-accent/30 rounded-xl p-4 space-y-4">
                      <div className="flex items-center justify-between">
                        <h4 className="text-sm font-bold text-fg">
                          {editingAddressIdx !== null ? t('profile.editAddress') : t('profile.addAddress')}
                        </h4>
                        <button onClick={() => setShowAddressForm(false)} className="p-1 text-fg-muted hover:text-fg" aria-label={t('common.close')}>
                          <X size={18} aria-hidden="true" />
                        </button>
                      </div>

                      {/* Label presets */}
                      <div className="space-y-1">
                        <label className="text-xs font-medium text-fg-muted">{t('profile.addressLabel')}</label>
                        <div className="flex flex-wrap gap-2 mb-2">
                          {ADDRESS_PRESETS.slice(0, 4).map((p) => (
                            <button
                              key={p.id}
                              onClick={() => setAddressDraft(d => ({ ...d, label: t(p.labelKey) }))}
                              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                                addressDraft.label === t(p.labelKey)
                                  ? "bg-accent-soft text-accent border border-accent/50"
                                  : "bg-surface-2 text-fg-muted border border-line hover:border-line"
                              }`}
                            >
                              <p.icon size={12} />
                              {t(p.labelKey)}
                            </button>
                          ))}
                        </div>
                        <TextField
                          value={addressDraft.label}
                          onChange={(v) => setAddressDraft(d => ({ ...d, label: v }))}
                          ariaLabel={t('profile.addressLabelPlaceholder')}
                          placeholder={t('profile.addressLabelPlaceholder')}
                          size="sm"
                        />
                      </div>

                      <div className="grid grid-cols-3 gap-3">
                        <TextField
                          value={addressDraft.street}
                          onChange={(v) => setAddressDraft(d => ({ ...d, street: v }))}
                          label={t('profile.street')}
                          placeholder={t('profile.streetPlaceholder')}
                          size="sm"
                          className="col-span-2"
                        />
                        <TextField
                          value={addressDraft.houseNumber}
                          onChange={(v) => setAddressDraft(d => ({ ...d, houseNumber: v }))}
                          label={t('profile.houseNumber')}
                          placeholder="1"
                          size="sm"
                        />
                      </div>

                      <div className="grid grid-cols-3 gap-3">
                        <TextField
                          value={addressDraft.zipCode}
                          onChange={(v) => setAddressDraft(d => ({ ...d, zipCode: v }))}
                          label={t('profile.zip')}
                          placeholder="12345"
                          inputMode="numeric"
                          size="sm"
                        />
                        <TextField
                          value={addressDraft.city}
                          onChange={(v) => setAddressDraft(d => ({ ...d, city: v }))}
                          label={t('profile.city')}
                          placeholder={t('profile.cityPlaceholder')}
                          size="sm"
                          className="col-span-2"
                        />
                      </div>

                      <TextField
                        value={addressDraft.country}
                        onChange={(v) => setAddressDraft(d => ({ ...d, country: v }))}
                        label={t('profile.country')}
                        placeholder={t('profile.countryPlaceholder')}
                        size="sm"
                      />

                      <Button
                        onClick={saveAddress}
                        disabled={!addressDraft.label.trim()}
                        block
                      >
                        <Check size={16} />
                        {editingAddressIdx !== null ? t('common.save') : t('profile.addAddress')}
                      </Button>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* Social Media — dynamic */}
            <div className="space-y-4">
              <h3 className="text-sm font-bold text-fg-muted uppercase tracking-wider mb-2 border-b border-line pb-1 flex items-center gap-2">
                <LinkIcon size={14} /> {t('profile.socialMedia')}
              </h3>

              {/* Added links */}
              {profile.socialLinks.map((link, idx) => {
                const p = getPlatform(link.platform);
                return (
                  <div key={idx} className="flex items-center gap-2">
                    <div className="shrink-0 w-9 h-9 rounded-lg bg-surface flex items-center justify-center text-fg-muted">
                      {p.icon}
                    </div>
                    {/* Das Zeichen vor dem Namen (@) sass frueher als absolut
                        gesetzte Aufschrift IM Feld; der Baustein hat dafuer keinen
                        Platz (0.1.37). Es steht jetzt daneben — sichtbar, ohne den
                        getippten Text zu ueberlagern. */}
                    {p.prefix && (
                      <span className="shrink-0 text-sm text-fg-muted" aria-hidden="true">{p.prefix}</span>
                    )}
                    <TextField
                      value={link.username}
                      onChange={(v) => updateSocialLink(idx, v)}
                      ariaLabel={p.label}
                      placeholder={p.label}
                      size="sm"
                      className="flex-1"
                    />
                    <Button
                      variant="soft"
                      tone="danger"
                      size="icon"
                      onClick={() => removeSocialLink(idx)}
                      aria-label={t('common.delete')}
                    >
                      <Trash2 size={16} aria-hidden="true" />
                    </Button>
                  </div>
                );
              })}

              {/* Add button */}
              <AddEntryButton label={t('profile.addSocial')} onClick={() => setShowPlatformPicker(true)} />

              {/* Platform Picker — BottomSheet (1356/AppDialog) */}
              <BottomSheet
                open={showPlatformPicker}
                onClose={() => setShowPlatformPicker(false)}
                ariaLabel={t('profile.choosePlatform')}
              >
                <div className="flex items-center justify-between px-5 py-3">
                  <DialogTitle className="font-bold text-lg text-fg">{t('profile.choosePlatform')}</DialogTitle>
                  <DialogClose asChild>
                    <Button variant="ghost" size="icon" aria-label={t('common.close')}>
                      <X size={20} aria-hidden="true" />
                    </Button>
                  </DialogClose>
                </div>
                <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} pb-8`}>
                  <div className="grid grid-cols-2 gap-2">
                    {PLATFORMS.map((p) => (
                      <button
                        key={p.id}
                        onClick={() => addSocialLink(p.id)}
                        className="flex items-center gap-3 p-3 min-h-[44px] bg-surface hover:bg-surface border border-line rounded-xl transition-colors text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                      >
                        <div className="text-fg-muted" aria-hidden="true">{p.icon}</div>
                        <span className="text-sm font-medium text-fg">{p.label}</span>
                      </button>
                    ))}
                  </div>
                </div>
              </BottomSheet>
            </div>

            {/* Contact — dynamic */}
            <div className="space-y-4">
              <h3 className="text-sm font-bold text-fg-muted uppercase tracking-wider mb-2 border-b border-line pb-1">{t('profile.contact')}</h3>

              {/* Contact cards */}
              {profile.contactEntries.map((entry, idx) => {
                const ct = getContactType(entry.type);
                const Icon = ct.icon;
                return (
                  <div key={idx} className="bg-surface border border-line rounded-xl p-3 flex items-center gap-3">
                    <div className="shrink-0 w-9 h-9 rounded-lg bg-surface-2 flex items-center justify-center text-fg-muted">
                      <Icon size={16} />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="text-sm text-fg truncate">{entry.value}</div>
                      <div className="text-xs text-fg-muted">{t(ct.labelKey)} · {entry.label}</div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <Button variant="ghost" size="icon" onClick={() => openEditContact(idx)} aria-label={t('common.edit')}>
                        <Pencil size={14} aria-hidden="true" />
                      </Button>
                      <Button variant="soft" tone="danger" size="icon" onClick={() => removeContact(idx)} aria-label={t('common.delete')}>
                        <Trash2 size={14} aria-hidden="true" />
                      </Button>
                    </div>
                  </div>
                );
              })}

              {/* Add contact button */}
              {!showContactForm && (
                <AddEntryButton label={t('profile.addContact')} onClick={openAddContact} />
              )}

              {/* Contact form (inline) */}
              <AnimatePresence>
                {showContactForm && (
                  <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: "auto" }}
                    exit={{ opacity: 0, height: 0 }}
                    className="overflow-hidden"
                  >
                    <div className="bg-surface border border-accent/30 rounded-xl p-4 space-y-4">
                      <div className="flex items-center justify-between">
                        <h4 className="text-sm font-bold text-fg">
                          {editingContactIdx !== null ? t('profile.editContact') : t('profile.addContact')}
                        </h4>
                        <button onClick={() => setShowContactForm(false)} className="p-1 text-fg-muted hover:text-fg" aria-label={t('common.close')}>
                          <X size={18} aria-hidden="true" />
                        </button>
                      </div>

                      {/* Type selection */}
                      <div className="space-y-1">
                        <label className="text-xs font-medium text-fg-muted">{t('profile.contactType')}</label>
                        <div className="flex flex-wrap gap-2">
                          {CONTACT_TYPES.map((ct) => {
                            const Icon = ct.icon;
                            return (
                              <button
                                key={ct.id}
                                onClick={() => setContactDraft(d => ({ ...d, type: ct.id }))}
                                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                                  contactDraft.type === ct.id
                                    ? "bg-accent-soft text-accent border border-accent/50"
                                    : "bg-surface-2 text-fg-muted border border-line hover:border-line"
                                }`}
                              >
                                <Icon size={12} />
                                {t(ct.labelKey)}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {/* Label selection */}
                      <div className="space-y-1">
                        <label className="text-xs font-medium text-fg-muted">{t('profile.contactLabel')}</label>
                        <div className="flex flex-wrap gap-2 mb-2">
                          {CONTACT_LABEL_KEYS.map((key) => t(key)).map((lbl) => (
                            <button
                              key={lbl}
                              onClick={() => setContactDraft(d => ({ ...d, label: lbl }))}
                              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                                contactDraft.label === lbl
                                  ? "bg-accent-soft text-accent border border-accent/50"
                                  : "bg-surface-2 text-fg-muted border border-line hover:border-line"
                              }`}
                            >
                              {lbl}
                            </button>
                          ))}
                        </div>
                        <TextField
                          value={contactDraft.label}
                          onChange={(v) => setContactDraft(d => ({ ...d, label: v }))}
                          ariaLabel={t('profile.contactLabelPlaceholder')}
                          placeholder={t('profile.contactLabelPlaceholder')}
                          size="sm"
                        />
                      </div>

                      {/* Value input */}
                      {/* Telefon/E-Mail sind keine eigenen Formen des Bausteins
                          (0.1.37) — die passende Tastatur kommt ueber `inputMode`. */}
                      <TextField
                        value={contactDraft.value}
                        onChange={(v) => setContactDraft(d => ({ ...d, value: v }))}
                        label={t(getContactType(contactDraft.type).labelKey)}
                        placeholder={(() => {
                          const ct = getContactType(contactDraft.type);
                          return "placeholderKey" in ct ? t(ct.placeholderKey) : ct.placeholder;
                        })()}
                        inputMode={CONTACT_INPUT_MODE[getContactType(contactDraft.type).inputType]}
                        size="sm"
                      />

                      <Button
                        onClick={saveContact}
                        disabled={!contactDraft.value.trim()}
                        block
                      >
                        <Check size={16} />
                        {editingContactIdx !== null ? t('common.save') : t('profile.addContact')}
                      </Button>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* 1827: Abwesenheit — last section, saved with the profile („Speichern"). */}
            <div className="space-y-4">
              <h3 className="text-sm font-bold text-fg-muted uppercase tracking-wider mb-2 border-b border-line pb-1 flex items-center gap-2">
                <CalendarOff size={14} aria-hidden="true" /> {t('absence.section')}
              </h3>

              {profile.absences.map((a, idx) => (
                <div key={a.id} className="bg-surface border border-line rounded-xl p-3 flex items-center gap-3">
                  <div className="shrink-0 w-9 h-9 rounded-lg bg-surface-2 flex items-center justify-center text-fg-muted">
                    <CalendarOff size={16} aria-hidden="true" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="text-sm text-fg truncate">{formatAbsenceDay(a.from, i18n.language)} – {formatAbsenceDate(a.until, i18n.language)}</div>
                    <div className="text-xs text-fg-muted truncate">{a.text ? `${a.text} · ` : ""}{summarizeAudience(a.audience, t)}</div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <Button variant="ghost" size="icon" onClick={() => openEditAbsence(idx)} aria-label={t('common.edit')}>
                      <Pencil size={14} aria-hidden="true" />
                    </Button>
                    <Button variant="soft" tone="danger" size="icon" onClick={() => removeAbsence(idx)} aria-label={t('common.delete')}>
                      <Trash2 size={14} aria-hidden="true" />
                    </Button>
                  </div>
                </div>
              ))}

              {!absenceForm && (
                <AddEntryButton label={t('absence.add')} onClick={openAddAbsence} />
              )}

              <AnimatePresence>
                {absenceForm && absenceDraft && (
                  <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: "auto" }}
                    exit={{ opacity: 0, height: 0 }}
                    className="overflow-hidden"
                  >
                    <div className="bg-surface border border-accent/30 rounded-xl p-4 space-y-4">
                      <div className="flex items-center justify-between">
                        <h4 className="text-sm font-bold text-fg">
                          {absenceForm.idx !== null ? t('absence.edit') : t('absence.add')}
                        </h4>
                        <button onClick={() => setAbsenceForm(null)} className="p-1 text-fg-muted hover:text-fg" aria-label={t('common.close')}>
                          <X size={18} aria-hidden="true" />
                        </button>
                      </div>

                      <div className="grid grid-cols-2 gap-3">
                        <TextField
                          form="date"
                          id="absence-from"
                          value={absenceDraft.from}
                          onChange={(v) => updateAbsenceDraft({ from: v })}
                          label={t('absence.from')}
                          className="flex-1"
                        />
                        <TextField
                          form="date"
                          id="absence-until"
                          value={absenceDraft.until}
                          onChange={(v) => updateAbsenceDraft({ until: v })}
                          label={t('absence.until')}
                          className="flex-1"
                        />
                      </div>
                      {/* Always rendered, only the sentence is conditional (0.1.64). */}
                      <InlineError>{absenceEndBeforeStart ? t('absence.errEnd') : null}</InlineError>
                      {!absenceEndBeforeStart && absenceDraft.until && (
                        <p className="text-[11px] text-fg-muted leading-relaxed">
                          {t('absence.endHint', { d: formatAbsenceDay(absenceDraft.until, i18n.language) })}
                        </p>
                      )}

                      <TextField
                        value={absenceDraft.text}
                        onChange={(v) => updateAbsenceDraft({ text: v })}
                        label={t('absence.text')}
                        placeholder={t('absence.textPlaceholder')}
                        maxLength={ABSENCE_TEXT_MAX}
                        size="sm"
                      />

                      <AudienceRow audience={absenceDraft.audience} onOpen={() => setAudienceOpen(true)} />

                      <NoticeBox tone="info">
                        <p className="text-xs leading-relaxed">{t('absence.onlineHint')}</p>
                      </NoticeBox>

                      <Button onClick={saveAbsence} disabled={!absenceComplete} block>
                        <Check size={16} aria-hidden="true" />
                        {absenceForm.idx !== null ? t('absence.apply') : t('absence.add')}
                      </Button>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>

              <AudienceSheet
                open={audienceOpen && !!absenceDraft}
                audience={absenceDraft?.audience ?? AUDIENCE_ALL}
                onChange={(audience) => updateAbsenceDraft({ audience })}
                onClose={() => setAudienceOpen(false)}
                outsideNote={t('absence.audienceOutsideExpiry')}
              />
            </div>

          </div>

          <div className="h-10"></div>

          {/* 2941h: „Speichern" ohne Erfolgs-Toast (0.1.56) — nimmt der Speicher
              das Profil nicht an, muss das hier stehen, sonst sähe der Mensch
              erst beim nächsten Start, dass nichts geblieben ist. */}
          <StorageFailureNotice
            keys={[PROFILE_KEY, IDENTITY_STORAGE_KEY]}
            title={t('profile.storageFullTitle')}
            fullBody={t('profile.storageFullBody')}
            className="mb-4"
          />

          <Button
            onClick={handleSave}
            block
            className="py-3.5 shadow-lg shadow-accent/20 active:scale-98 sticky bottom-6 z-10"
          >
            <Check size={20} />
            {t('common.save')}
          </Button>


          <div className="h-10"></div>

          {/* 6051h: „Daten löschen“ (from the Wolke) — at the very bottom,
              below „Speichern“, full width; the card itself is unchanged. */}
          <DataDeletionSection t={t} onResetAccount={onResetAccount} />

          <div className="h-10"></div>
        </div>
      </div>
    </div>
  );
}
