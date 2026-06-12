import { useState, useMemo, useEffect } from "react";
import { Eye, EyeOff, Clock, Baby, Shield, Check, Ban, Users, MapPin, Phone, Link as LinkIcon, UserPlus, UserX, X, DoorOpen, MessageSquareOff } from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { loadIdentity } from "@/app/auth/identity";
import { loadFskLevel } from "@/app/lib/child-lock";
import { loadBlocked, unblockContact, loadContacts } from "@/app/auth/contacts";
import { loadUnknownPolicy, setUnknownPolicy, type UnknownPolicy } from "@/app/lib/menschen-unknown";
import CollapsibleSection from "../CollapsibleSection";
import {
  directoryRegister,
  directoryRemove,
  DISCOVERABLE_KEY,
  loadDiscoverableFields,
  saveDiscoverableFields,
  type DiscoverableField,
} from "@/app/lib/directory";
import {
  loadContactRequestPolicy,
  setContactRequestPolicy,
  fetchContactRequestPolicy,
  type ContactRequestPolicy,
} from "@/app/lib/contact-request-policy";
import { BottomSheet, DialogTitle } from "@/app/components/ui/AppDialog";
import AppHeader from "../AppHeader";
import Toggle from "../Toggle";
import SettingsCard from "../SettingsCard";
import Button from "../Button";

interface MenschenSettingsTabProps {
  onBack: () => void;
  t: (key: string, opts?: Record<string, unknown>) => string;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  onOpenSearch: () => void;
}

// 367a: Profil-Sichtbarkeit ist aus „Datenschutz & Sicherheit" (PrivacyTab)
// hierher gewandert — wer pro Datenfeld sieht, welche Kontakt-Kategorien.
const PRIVACY_KEY = "aregoland_privacy_visibility";
type VisLevel = "all" | "custom" | "none";
interface PrivacyVisibility {
  personal: VisLevel; address: VisLevel; contact: VisLevel; social: VisLevel;
  personalCats?: string[]; addressCats?: string[]; contactCats?: string[]; socialCats?: string[];
}
function loadPrivacyVisibility(): PrivacyVisibility {
  const defaults: PrivacyVisibility = { personal: "all", address: "custom", contact: "custom", social: "all", addressCats: ["family"], contactCats: ["family"] };
  try { return { ...defaults, ...JSON.parse(localStorage.getItem(PRIVACY_KEY) ?? "{}") }; }
  catch { return defaults; }
}
function loadTabs(): { id: string; label: string }[] {
  try {
    const saved = JSON.parse(localStorage.getItem("aregoland_tabs") ?? "[]");
    if (Array.isArray(saved) && saved.length > 0) return saved.filter((t: any) => t.id !== "all");
  } catch {}
  return [
    { id: "family", label: "Familie" }, { id: "friends", label: "Freunde" },
    { id: "work", label: "Arbeit" }, { id: "school", label: "Schule" },
    { id: "children", label: "Kinder" }, { id: "space", label: "Spaces" },
    { id: "other", label: "Sonstige" },
  ];
}

// 430: 40×40-Tile mit Gradient + Icon als `leading`-Slot der CollapsibleSection,
// gleiche Optik wie die Karten im AddContactScreen / den Haus-Akkordeons.
function SectionTile({ icon: Icon, gradient }: { icon: typeof Eye; gradient: string }) {
  return (
    <div className={`w-10 h-10 rounded-xl bg-gradient-to-br ${gradient} flex items-center justify-center text-white`}>
      <Icon size={20} aria-hidden="true" />
    </div>
  );
}

// 430: Akkordeon-Schlüssel — nur eine Sektion gleichzeitig offen.
// 432: „Online-Status" aus „App Einstellungen" (AppSettingsTab) hierher gewandert.
type SectionKey = "onlineStatus" | "discoverability" | "unknownPolicy" | "contactRequest" | "profileVisibility" | "blockedUsers";

// Aufgabe 358g: „Öffentlich auffindbar" ist aus „Datenschutz & Sicherheit" hierher
// (Einstellungen → Menschen) gewandert. Die Verzeichnis-Logik liegt jetzt in
// lib/directory.ts und wird zusätzlich per Heartbeat (use-inbox-listener)
// aufgefrischt, damit der Eintrag nicht nach 3 Tagen abläuft.
// 367a: Dazu kamen Kontakt-Anfragen von Unbekannten und Profil-Sichtbarkeit —
// beide ebenfalls aus dem PrivacyTab, weil sie thematisch zu Menschen gehören.
export default function MenschenSettingsTab({ onBack, t, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, onOpenSearch }: MenschenSettingsTabProps) {
  const identity = useMemo(() => loadIdentity(), []);
  const isChildAccount = useMemo(() => {
    try { const id = JSON.parse(localStorage.getItem("aregoland_identity") ?? "{}"); return id.is_child === true || id.accountType === "child"; }
    catch { return false; }
  }, []);
  const availableTabs = useMemo(() => loadTabs(), []);
  // 344a: Konten unter FSK 16 dürfen sich nicht öffentlich auffindbar machen.
  const underFsk16 = useMemo(() => loadFskLevel() < 16, []);
  const discoverabilityLocked = isChildAccount || underFsk16;

  // 432: Online-Status anzeigen — aus „App Einstellungen" hierher gewandert.
  // „aus" sendet hideOnlineStatus an den Server und versteckt auch fremde Anzeigen.
  const [showOnlineStatus, setShowOnlineStatus] = useState(() => localStorage.getItem("aregoland_hide_online") === "false");
  const [discoverable, setDiscoverable] = useState(() => localStorage.getItem(DISCOVERABLE_KEY) === "true");
  const [directoryStatus, setDirectoryStatus] = useState<"idle" | "loading" | "success" | "error">("idle");
  // 367e: Auffindbarkeit pro Feld (Aregoland-ID/Vorname/Nachname/Spitzname).
  const [discoverableFields, setDiscoverableFields] = useState(loadDiscoverableFields);
  // 367a: Schutzschalter „Kontakt-Anfragen von Unbekannten" (server-seitig, 343c).
  const [contactRequestPolicy, setContactRequestPolicyState] = useState<ContactRequestPolicy>(() => loadContactRequestPolicy());
  const [privacyVis, setPrivacyVis] = useState<PrivacyVisibility>(loadPrivacyVisibility);
  const [catPickerKey, setCatPickerKey] = useState<keyof PrivacyVisibility | null>(null);
  const [toast, setToast] = useState(false);
  const [toastMsg, setToastMsg] = useState("");
  const [toastError, setToastError] = useState(false);
  // 430: aus „Datenschutz & Sicherheit" (PrivacyTab) hierher gewandert —
  // „Nachrichten und Anrufe von Unbekannten" + die Blockier-Liste.
  const [unknownPolicy, setUnknownPolicyState] = useState<UnknownPolicy>(() => loadUnknownPolicy());
  const [blockedList, setBlockedList] = useState<string[]>(() => loadBlocked());
  // 430: Akkordeon — nur eine Sektion gleichzeitig offen. Klick auf eine offene
  // Sektion klappt sie wieder zu; Klick auf eine andere schließt die vorige.
  const [openSection, setOpenSection] = useState<SectionKey | null>(null);
  const toggleSection = (key: SectionKey) => setOpenSection((cur) => (cur === key ? null : key));

  useEffect(() => {
    const refresh = () => {
      setContactRequestPolicyState(loadContactRequestPolicy());
      setUnknownPolicyState(loadUnknownPolicy());
      setBlockedList(loadBlocked());
    };
    window.addEventListener("aregoland-contact-request-policy-changed", refresh);
    window.addEventListener("aregoland-unknown-policy-changed", refresh);
    window.addEventListener("aregoland-contacts-changed", refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener("aregoland-contact-request-policy-changed", refresh);
      window.removeEventListener("aregoland-unknown-policy-changed", refresh);
      window.removeEventListener("aregoland-contacts-changed", refresh);
      window.removeEventListener("storage", refresh);
    };
  }, []);

  const updateUnknownPolicy = (policy: UnknownPolicy) => {
    setUnknownPolicy(policy);
    setUnknownPolicyState(policy);
    showToast(t('settings.unknownPolicySaved'));
  };

  // 432: lokal merken + Präsenz-Meldung an den Server. Gleiche Logik wie früher
  // in AppSettingsTab.applyOnlineStatus.
  const applyOnlineStatus = (visible: boolean) => {
    setShowOnlineStatus(visible);
    localStorage.setItem("aregoland_hide_online", visible ? "false" : "true");
    const ws = (window as any).__aregolandWs;
    if (ws && ws.readyState === 1) {
      const contacts = loadContacts();
      ws.send(JSON.stringify({
        type: "update_presence",
        hideOnlineStatus: !visible,
        watchIds: contacts.map((c: any) => c.deviceId),
      }));
    }
  };

  const handleUnblock = (id: string) => {
    unblockContact(id);
    setBlockedList(loadBlocked());
    showToast(t('settings.userUnblocked'));
  };

  // 343c: Beim Öffnen den server-seitigen Stand holen (Quelle der Wahrheit),
  // damit der Schalter auch auf einem frischen Gerät den echten Wert zeigt.
  useEffect(() => {
    if (isChildAccount) return;
    let cancelled = false;
    fetchContactRequestPolicy(identity).then((p) => {
      if (p && !cancelled) setContactRequestPolicyState(p);
    });
    return () => { cancelled = true; };
  }, [isChildAccount, identity]);

  const showToast = (msg: string, isError = false) => {
    setToastMsg(msg);
    setToastError(isError);
    setToast(true);
    setTimeout(() => setToast(false), 2000);
  };

  const handleDiscoverableToggle = async () => {
    if (discoverabilityLocked) return;
    const next = !discoverable;
    setDirectoryStatus("loading");
    const ok = next
      ? await directoryRegister(identity?.deviceId ?? "", identity?.displayName ?? "")
      : await directoryRemove(identity?.deviceId ?? "");
    if (ok) {
      setDiscoverable(next);
      localStorage.setItem(DISCOVERABLE_KEY, String(next));
      setDirectoryStatus("success");
    } else {
      setDirectoryStatus("error");
    }
    setTimeout(() => setDirectoryStatus("idle"), 2000);
  };

  // 367e: ein einzelnes Feld der Auffindbarkeit umschalten. Regel: mindestens ein
  // Feld muss an bleiben. Ist „Öffentlich auffindbar" an, sofort neu registrieren,
  // damit die Änderung serverseitig greift (POST /directory mit dem neuen Feld-Set).
  const toggleDiscoverableField = async (key: DiscoverableField) => {
    if (discoverabilityLocked) return;
    const onCount = Object.values(discoverableFields).filter(Boolean).length;
    if (discoverableFields[key] && onCount <= 1) {
      showToast(t('settings.discoverableMinOneField'), true);
      return;
    }
    const next = { ...discoverableFields, [key]: !discoverableFields[key] };
    setDiscoverableFields(next);
    saveDiscoverableFields(next);
    if (discoverable && !discoverabilityLocked) {
      // directoryRegister liest das Feld-Set frisch aus dem Storage.
      const ok = await directoryRegister(identity?.deviceId ?? "", identity?.displayName ?? "");
      showToast(ok ? t('settings.discoverableFieldsSaved') : t('common.error'), !ok);
    }
  };

  // 343c: lokal sofort umschalten + signiert an den Server schieben. Schlägt der
  // Server-Push fehl, offen melden (der Schalter haftet sonst nur lokal).
  const updateContactRequestPolicy = async (policy: ContactRequestPolicy) => {
    setContactRequestPolicyState(policy);
    const ok = await setContactRequestPolicy(policy, identity);
    if (ok) {
      showToast(t('settings.contactRequestPolicySaved'));
    } else {
      showToast(t('settings.contactRequestPolicySyncFailed'), true);
      // Auf den echten Server-Stand zurückspiegeln.
      fetchContactRequestPolicy(identity).then((p) => { if (p) setContactRequestPolicyState(p); });
    }
  };

  const visCategories: { key: keyof PrivacyVisibility; label: string; desc: string; icon: typeof Users }[] = [
    { key: "personal", label: t('settings.visibilityPersonal'), desc: t('settings.visibilityPersonalDesc'), icon: Users },
    { key: "address", label: t('settings.visibilityAddress'), desc: t('settings.visibilityAddressDesc'), icon: MapPin },
    { key: "contact", label: t('settings.visibilityContact'), desc: t('settings.visibilityContactDesc'), icon: Phone },
    { key: "social", label: t('settings.visibilitySocial'), desc: t('settings.visibilitySocialDesc'), icon: LinkIcon },
  ];
  const visOptions: { value: VisLevel; label: string }[] = [
    { value: "all", label: t('settings.visAllContacts') },
    { value: "custom", label: t('settings.visCustomList') },
    { value: "none", label: t('settings.visNone') },
  ];
  const updatePrivacyVis = (key: keyof PrivacyVisibility, value: VisLevel) => {
    const next = { ...privacyVis, [key]: value };
    setPrivacyVis(next);
    localStorage.setItem(PRIVACY_KEY, JSON.stringify(next));
    if (value === "custom") setCatPickerKey(key);
  };
  const catsKeyFor = (key: keyof PrivacyVisibility) => `${key}Cats` as keyof PrivacyVisibility;
  const getSelectedCats = (key: keyof PrivacyVisibility): string[] => (privacyVis[catsKeyFor(key)] as string[] | undefined) ?? [];
  const toggleCat = (key: keyof PrivacyVisibility, catId: string) => {
    const cats = getSelectedCats(key);
    const next = cats.includes(catId) ? cats.filter(c => c !== catId) : [...cats, catId];
    const updated = { ...privacyVis, [catsKeyFor(key)]: next };
    setPrivacyVis(updated);
    localStorage.setItem(PRIVACY_KEY, JSON.stringify(updated));
  };

  return (
    <div className="flex flex-col h-screen w-full bg-gray-900 text-white font-sans">
      {/* Toast */}
      <AnimatePresence>
        {toast && (
          <motion.div
            initial={{ opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            className={`fixed top-4 start-1/2 -translate-x-1/2 rtl:translate-x-1/2 z-50 ${toastError ? "bg-red-600" : "bg-green-600"} text-white px-5 py-2.5 rounded-xl shadow-2xl flex items-center gap-2 text-sm font-medium`}
          >
            {toastError ? <Ban size={16} aria-hidden="true" /> : <Check size={16} aria-hidden="true" />}
            {toastMsg}
          </motion.div>
        )}
      </AnimatePresence>
      <AppHeader
        title={t('dashboard.menschen')}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
        search={{ onToggle: onOpenSearch, active: false, label: t('settings.searchToggle') }}
      />
      <div className="flex-1 overflow-y-auto p-4">
        <div className="space-y-4 max-w-lg mx-auto">

          {/* 430: Jede Sektion ist eine aufklappbare Karte (Akkordeon) — nur eine
                gleichzeitig offen. Inhalte unverändert, nur die frühere h3-Überschrift
                ist jetzt der Karten-Titel und die Beschreibung wandert in den Body. */}

          {/* 432: Online-Status — aus „App Einstellungen" (AppSettingsTab) hierher
                gewandert. Toggle statt Dropdown, passend zum Akkordeon-Stil. „aus"
                versteckt den eigenen Status UND blendet fremde Online-Anzeigen aus. */}
          <CollapsibleSection
            variant="card"
            title={t('settings.onlineStatus')}
            leading={<SectionTile icon={Eye} gradient="from-teal-600 to-cyan-500" />}
            isOpen={openSection === "onlineStatus"}
            onToggle={() => toggleSection("onlineStatus")}
          >
            <div className="p-3">
              <SettingsCard className="space-y-3">
                <div className="flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className={`p-2 rounded-lg shrink-0 ${showOnlineStatus ? "bg-teal-500/20 text-teal-400" : "bg-gray-700/50 text-gray-500"}`}>
                      {showOnlineStatus ? <Eye size={18} aria-hidden="true" /> : <EyeOff size={18} aria-hidden="true" />}
                    </div>
                    <div className="min-w-0">
                      <div className="font-medium text-sm">{t('settings.showOnlineStatus')}</div>
                      <div className="text-[11px] text-gray-500 mt-0.5">{showOnlineStatus ? t('settings.onlineVisible') : t('settings.onlineHidden')}</div>
                    </div>
                  </div>
                  <Toggle
                    tone="green"
                    checked={showOnlineStatus}
                    onChange={() => applyOnlineStatus(!showOnlineStatus)}
                    aria-label={t('settings.showOnlineStatus')}
                  />
                </div>
                <p className="text-xs text-gray-500">{t('settings.showOnlineStatusDesc')}</p>
              </SettingsCard>
            </div>
          </CollapsibleSection>

          {/* Discoverable toggle */}
          <CollapsibleSection
            variant="card"
            title={t('settings.discoverability')}
            leading={<SectionTile icon={Eye} gradient="from-green-600 to-emerald-500" />}
            isOpen={openSection === "discoverability"}
            onToggle={() => toggleSection("discoverability")}
          >
            <div className="p-3">
            <SettingsCard className={`space-y-3 ${discoverabilityLocked ? "opacity-60" : ""}`}>
              <div className="flex items-center justify-between gap-4">
                <div className="flex items-center gap-3 min-w-0">
                  <div className={`p-2 rounded-lg shrink-0 ${discoverable && !discoverabilityLocked ? "bg-green-500/20 text-green-400" : "bg-gray-700/50 text-gray-500"}`}>
                    {discoverable && !discoverabilityLocked ? <Eye size={18} aria-hidden="true" /> : <EyeOff size={18} aria-hidden="true" />}
                  </div>
                  <div className="min-w-0">
                    <div className="font-medium text-sm">{t('settings.publiclyDiscoverable')}</div>
                    <div className="text-[11px] text-gray-500 mt-0.5">{t('settings.discoverableShort')}</div>
                  </div>
                </div>
                <Toggle
                  tone="green"
                  checked={discoverable && !discoverabilityLocked}
                  onChange={handleDiscoverableToggle}
                  disabled={discoverabilityLocked || directoryStatus === "loading"}
                  aria-label={t('settings.publiclyDiscoverable')}
                />
              </div>

              {/* 367e: Auffindbarkeit pro Feld — jedes Feld einzeln schaltbar,
                  mindestens eines bleibt an. Die Aregoland-ID (kurze AL-ID) hat
                  einen erklärenden Untertext, weil ihr Aus nur die Anzeige in der
                  Suche betrifft (Variante A) — erreichbar bleibt man. */}
              <div className="space-y-2 pt-1 border-t border-gray-700/40">
                <p className="text-[10px] text-gray-500 font-medium">{t('settings.discoverableDataLabel')}</p>
                <div role="group" aria-label={t('settings.discoverableDataLabel')} className="space-y-1">
                  {([
                    { key: "alId", label: t('settings.discoverableFieldAlId'), desc: t('settings.discoverableFieldAlIdDesc') },
                    { key: "firstName", label: t('settings.firstName') },
                    { key: "lastName", label: t('settings.lastName') },
                    { key: "nickname", label: t('settings.nickname') },
                  ] as { key: DiscoverableField; label: string; desc?: string }[]).map(({ key, label, desc }) => (
                    <div key={key} className="flex items-center justify-between gap-3 py-1.5">
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-gray-200">{label}</div>
                        {desc && <div className="text-[10px] text-gray-500 mt-0.5 leading-snug">{desc}</div>}
                      </div>
                      <Toggle
                        tone="green"
                        checked={discoverableFields[key]}
                        onChange={() => toggleDiscoverableField(key)}
                        disabled={discoverabilityLocked}
                        aria-label={label}
                      />
                    </div>
                  ))}
                </div>
                <p className="text-[9px] text-gray-600">{t('settings.discoverableOnlyIfSet')}</p>
              </div>

              <div className="flex items-start gap-2 bg-amber-500/10 border border-amber-500/20 rounded-lg p-2.5">
                <Clock size={13} className="text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                <p className="text-[10px] text-amber-300/80 leading-relaxed">{t('settings.discoverableExpiry')}</p>
              </div>

              {isChildAccount && (
                <div className="flex items-center gap-2 text-xs text-pink-400 bg-pink-500/10 border border-pink-500/20 rounded-lg p-2">
                  <Baby size={14} className="shrink-0" aria-hidden="true" />
                  {t('settings.childNotDiscoverable')}
                </div>
              )}
              {/* 344a: Nicht-Kind-Konten unter FSK 16 — eigene Begründung. */}
              {!isChildAccount && underFsk16 && (
                <div className="flex items-center gap-2 text-xs text-amber-400 bg-amber-500/10 border border-amber-500/20 rounded-lg p-2">
                  <Shield size={14} className="shrink-0" aria-hidden="true" />
                  {t('settings.under16NotDiscoverable')}
                </div>
              )}
              {directoryStatus === "success" && (
                <p className="text-xs text-green-400">{discoverable ? t('settings.directoryRegister') : t('settings.directoryRemoved')}</p>
              )}
              {directoryStatus === "error" && (
                <p className="text-xs text-red-400">{t('common.error')}</p>
              )}
            </SettingsCard>
            </div>
          </CollapsibleSection>

          {/* 430: „Nachrichten und Anrufe von Unbekannten" — aus „Datenschutz &
                Sicherheit" (PrivacyTab) hierher gewandert. Blockieren/Erlauben,
                Default Erlauben. Auf Kind-Konten ausgeblendet (4.9-Hardlock). */}
          {!isChildAccount && (
            <CollapsibleSection
              variant="card"
              title={t('settings.unknownPolicy')}
              leading={<SectionTile icon={MessageSquareOff} gradient="from-orange-600 to-red-500" />}
              isOpen={openSection === "unknownPolicy"}
              onToggle={() => toggleSection("unknownPolicy")}
            >
              <div className="p-3 space-y-3">
                <p className="text-xs text-gray-400">{t('settings.unknownPolicyDesc')}</p>
                <SettingsCard padding="none">
                  <button
                    onClick={() => updateUnknownPolicy("block")}
                    aria-pressed={unknownPolicy === "block"}
                    className={`w-full flex items-start gap-3 p-4 text-start transition-colors border-b border-gray-700/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${unknownPolicy === "block" ? "bg-blue-600/15" : "hover:bg-gray-800"}`}
                  >
                    <div className={`p-2 rounded-lg shrink-0 ${unknownPolicy === "block" ? "bg-blue-500/20 text-blue-400" : "bg-gray-700/50 text-gray-500"}`}>
                      <Ban size={18} aria-hidden="true" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <span className={`text-sm font-medium ${unknownPolicy === "block" ? "text-blue-400" : "text-white"}`}>{t('settings.unknownPolicyBlock')}</span>
                      <div className="text-xs text-gray-500 mt-0.5">{t('settings.unknownPolicyBlockDesc')}</div>
                    </div>
                    <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 mt-1 ${unknownPolicy === "block" ? "bg-blue-600 border-blue-600" : "border-gray-600"}`}>
                      {unknownPolicy === "block" && <Check size={12} className="text-white" aria-hidden="true" />}
                    </div>
                  </button>
                  <button
                    onClick={() => updateUnknownPolicy("allow")}
                    aria-pressed={unknownPolicy === "allow"}
                    className={`w-full flex items-start gap-3 p-4 text-start transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${unknownPolicy === "allow" ? "bg-blue-600/15" : "hover:bg-gray-800"}`}
                  >
                    <div className={`p-2 rounded-lg shrink-0 ${unknownPolicy === "allow" ? "bg-blue-500/20 text-blue-400" : "bg-gray-700/50 text-gray-500"}`}>
                      <DoorOpen size={18} aria-hidden="true" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className={`text-sm font-medium ${unknownPolicy === "allow" ? "text-blue-400" : "text-white"}`}>{t('settings.unknownPolicyAllow')}</div>
                      <div className="text-xs text-gray-500 mt-0.5">{t('settings.unknownPolicyAllowDesc')}</div>
                    </div>
                    <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 mt-1 ${unknownPolicy === "allow" ? "bg-blue-600 border-blue-600" : "border-gray-600"}`}>
                      {unknownPolicy === "allow" && <Check size={12} className="text-white" aria-hidden="true" />}
                    </div>
                  </button>
                </SettingsCard>
              </div>
            </CollapsibleSection>
          )}

          {/* 343c/367a: Schutzschalter „Kontakt-Anfragen von Unbekannten". Default
                Erlauben (offene Kommunikations-Vision). Steht er auf „Keine
                Anfragen", weist der Server ab und der Absender bekommt es offen
                angezeigt. Auf Kind-Konten ausgeblendet (4.9-Hardlock / 343d). */}
          {!isChildAccount && (
            <CollapsibleSection
              variant="card"
              title={t('settings.contactRequestPolicy')}
              leading={<SectionTile icon={UserPlus} gradient="from-blue-600 to-cyan-500" />}
              isOpen={openSection === "contactRequest"}
              onToggle={() => toggleSection("contactRequest")}
            >
              <div className="p-3 space-y-3">
              <p className="text-xs text-gray-400">{t('settings.contactRequestPolicyDesc')}</p>
              <SettingsCard padding="none">
                <button
                  onClick={() => updateContactRequestPolicy("block")}
                  aria-pressed={contactRequestPolicy === "block"}
                  className={`w-full flex items-start gap-3 p-4 text-start transition-colors border-b border-gray-700/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${contactRequestPolicy === "block" ? "bg-blue-600/15" : "hover:bg-gray-800"}`}
                >
                  <div className={`p-2 rounded-lg shrink-0 ${contactRequestPolicy === "block" ? "bg-blue-500/20 text-blue-400" : "bg-gray-700/50 text-gray-500"}`}>
                    <UserX size={18} aria-hidden="true" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <span className={`text-sm font-medium ${contactRequestPolicy === "block" ? "text-blue-400" : "text-white"}`}>{t('settings.contactRequestPolicyBlock')}</span>
                    <div className="text-xs text-gray-500 mt-0.5">{t('settings.contactRequestPolicyBlockDesc')}</div>
                  </div>
                  <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 mt-1 ${contactRequestPolicy === "block" ? "bg-blue-600 border-blue-600" : "border-gray-600"}`}>
                    {contactRequestPolicy === "block" && <Check size={12} className="text-white" aria-hidden="true" />}
                  </div>
                </button>
                <button
                  onClick={() => updateContactRequestPolicy("allow")}
                  aria-pressed={contactRequestPolicy === "allow"}
                  className={`w-full flex items-start gap-3 p-4 text-start transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${contactRequestPolicy === "allow" ? "bg-blue-600/15" : "hover:bg-gray-800"}`}
                >
                  <div className={`p-2 rounded-lg shrink-0 ${contactRequestPolicy === "allow" ? "bg-blue-500/20 text-blue-400" : "bg-gray-700/50 text-gray-500"}`}>
                    <UserPlus size={18} aria-hidden="true" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className={`text-sm font-medium ${contactRequestPolicy === "allow" ? "text-blue-400" : "text-white"}`}>{t('settings.contactRequestPolicyAllow')}</div>
                    <div className="text-xs text-gray-500 mt-0.5">{t('settings.contactRequestPolicyAllowDesc')}</div>
                  </div>
                  <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 mt-1 ${contactRequestPolicy === "allow" ? "bg-blue-600 border-blue-600" : "border-gray-600"}`}>
                    {contactRequestPolicy === "allow" && <Check size={12} className="text-white" aria-hidden="true" />}
                  </div>
                </button>
              </SettingsCard>
              </div>
            </CollapsibleSection>
          )}

          {/* 367a: Profil-Sichtbarkeit — aus PrivacyTab hierher gewandert. */}
          <CollapsibleSection
            variant="card"
            title={t('settings.profileVisibility')}
            leading={<SectionTile icon={Shield} gradient="from-indigo-600 to-violet-500" />}
            isOpen={openSection === "profileVisibility"}
            onToggle={() => toggleSection("profileVisibility")}
          >
            <div className="p-3 space-y-3">
            <p className="text-xs text-gray-400">{t('settings.profileVisibilityDesc')}</p>
            <SettingsCard padding="none">
              {visCategories.map(({ key, label, desc, icon: Icon }) => {
                const selectedCats = getSelectedCats(key);
                return (
                  <div key={key} className="p-4 border-b border-gray-700/50 last:border-0">
                    <div className="flex items-center gap-3 mb-3">
                      <div className="p-1.5 rounded-lg bg-gray-700/50 text-gray-400"><Icon size={16} aria-hidden="true" /></div>
                      <div>
                        <div className="text-sm font-medium">{label}</div>
                        <div className="text-xs text-gray-500">{desc}</div>
                      </div>
                    </div>
                    {/* 1356: min-h-[44px] für EAA-Touch-Ziel.
                        „Niemand" bleibt rot — Sonderfall, deshalb nicht via Tabs-Komponente. */}
                    <div role="radiogroup" aria-label={label} className="flex gap-2">
                      {visOptions.map((opt) => {
                        const active = privacyVis[key] === opt.value;
                        const isNone = opt.value === "none";
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            onClick={() => updatePrivacyVis(key, opt.value)}
                            className={`flex-1 inline-flex items-center justify-center min-h-[44px] px-3 rounded-lg text-xs font-medium transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                              active
                                ? isNone ? "bg-red-500/20 text-red-400 ring-1 ring-red-500/50" : "bg-blue-600/20 text-blue-400 ring-1 ring-blue-500/50"
                                : "bg-gray-800 text-gray-500 hover:bg-gray-700"
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                    {privacyVis[key] === "custom" && (
                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        {selectedCats.length === 0 ? (
                          <button onClick={() => setCatPickerKey(key)} className="text-xs text-yellow-400 hover:underline">{t('settings.visSelectCategories')}</button>
                        ) : (
                          <>
                            {selectedCats.map(catId => {
                              const tab = availableTabs.find(t => t.id === catId);
                              return tab ? (
                                <span key={catId} className="text-xs bg-blue-600/15 text-blue-400 px-2 py-0.5 rounded-md">{tab.label}</span>
                              ) : null;
                            })}
                            <button onClick={() => setCatPickerKey(key)} className="text-xs text-gray-500 hover:text-white ms-1">{t('common.edit')}</button>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </SettingsCard>
            </div>
          </CollapsibleSection>

          {/* 430: „Blockierte Nutzer" — aus „Datenschutz & Sicherheit" (PrivacyTab)
                hierher gewandert. Entsperren pro Eintrag. */}
          <CollapsibleSection
            variant="card"
            title={t('settings.blockedUsers')}
            leading={<SectionTile icon={Ban} gradient="from-rose-600 to-red-500" />}
            isOpen={openSection === "blockedUsers"}
            onToggle={() => toggleSection("blockedUsers")}
          >
            <div className="p-3">
              {blockedList.length === 0 ? (
                <SettingsCard className="text-center">
                  <p className="text-sm text-gray-500">{t('settings.noBlockedUsers')}</p>
                </SettingsCard>
              ) : (
                <SettingsCard padding="none">
                  {blockedList.map((id) => {
                    const contact = loadContacts().find(c => c.deviceId === id);
                    return (
                      <div key={id} className="flex items-center justify-between p-4 border-b border-gray-700/50 last:border-0">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-9 h-9 rounded-full bg-orange-500/20 flex items-center justify-center shrink-0">
                            <Ban size={16} className="text-orange-400" aria-hidden="true" />
                          </div>
                          <div className="min-w-0">
                            <div className="text-sm font-medium truncate">{contact?.displayName ?? id}</div>
                            <div className="text-xs text-gray-500 font-mono truncate">{id}</div>
                          </div>
                        </div>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => handleUnblock(id)}
                          className="text-xs text-blue-400 hover:text-blue-300 bg-blue-600/10 hover:bg-blue-600/20 shrink-0"
                        >
                          {t('settings.unblock')}
                        </Button>
                      </div>
                    );
                  })}
                </SettingsCard>
              )}
            </div>
          </CollapsibleSection>

          {/* Category Picker Modal — Welle 4b (1358) auf BottomSheet umgezogen. */}
          <BottomSheet open={catPickerKey != null} onClose={() => setCatPickerKey(null)} className="max-w-lg mx-auto">
            <div className="px-5 pt-2 pb-8">
              <div className="flex items-center justify-between mb-4">
                <DialogTitle className="font-bold text-lg">{t('settings.visSelectCategories')}</DialogTitle>
                <button
                  onClick={() => setCatPickerKey(null)}
                  className="min-h-[44px] min-w-[44px] p-1 text-gray-500 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded-full"
                  aria-label={t('common.close')}
                >
                  <X size={20} aria-hidden="true" />
                </button>
              </div>
              <div className="space-y-2">
                {catPickerKey && availableTabs.map((tab) => {
                  const checked = getSelectedCats(catPickerKey).includes(tab.id);
                  return (
                    <button
                      key={tab.id}
                      onClick={() => toggleCat(catPickerKey, tab.id)}
                      className={`w-full min-h-[44px] flex items-center justify-between p-3 rounded-xl transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${checked ? "bg-blue-600/15 border border-blue-500/30" : "bg-gray-800/50 border border-gray-700/50 hover:bg-gray-800"}`}
                    >
                      <span className={`text-sm font-medium ${checked ? "text-blue-400" : "text-white"}`}>{tab.label}</span>
                      <div className={`w-5 h-5 rounded-md border-2 flex items-center justify-center transition-all ${checked ? "bg-blue-600 border-blue-600" : "border-gray-600"}`}>
                        {checked && <Check size={12} className="text-white" aria-hidden="true" />}
                      </div>
                    </button>
                  );
                })}
              </div>
              <Button onClick={() => setCatPickerKey(null)} block className="mt-4">
                {t('common.done')}
              </Button>
            </div>
          </BottomSheet>

        </div>
      </div>
    </div>
  );
}
