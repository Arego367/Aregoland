import { useState, useMemo, useEffect } from "react";
import { Shield, Check, Eye, EyeOff, Users, MapPin, Phone, Link as LinkIcon, Ban, Clock, Baby, Trash2, X, DoorOpen, HardDrive, Loader2, UserPlus, UserX } from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { loadIdentity, signDirectoryRegistration } from "@/app/auth/identity";
import { loadBlocked, unblockContact, loadContacts } from "@/app/auth/contacts";
import { markMyProfileDeleted } from "@/app/lib/shared-contact-profiles";
import { loadUnknownPolicy, setUnknownPolicy, type UnknownPolicy } from "@/app/lib/menschen-unknown";
import {
  loadContactRequestPolicy,
  setContactRequestPolicy,
  fetchContactRequestPolicy,
  type ContactRequestPolicy,
} from "@/app/lib/contact-request-policy";
import { deleteAccountOnServer, wipeLocalCacheKeepIdentity } from "@/app/auth/account-deletion";
import { loadFskLevel } from "@/app/lib/child-lock";
import {
  BottomSheet,
  CenteredAlertDialog,
  DialogTitle,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogCancel,
} from "@/app/components/ui/AppDialog";
import AppHeader from "../AppHeader";
import Button from "../Button";
import Toggle from "../Toggle";
import SettingsCard from "../SettingsCard";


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

async function directoryRegister(aregolandId: string, displayName: string): Promise<boolean> {
  try {
    const profile = JSON.parse(localStorage.getItem("aregoland_profile") ?? "{}");
    const identity = loadIdentity();
    if (!identity) return false;
    // Aufgabe 282: Eintrag mit Eigentümer-Nachweis signieren — der Server lehnt
    // unsignierte/fremde Verzeichnis-Einträge sonst ab (Identitäts-Übernahme).
    const { signature, timestamp } = await signDirectoryRegistration(identity);
    const res = await fetch("/directory", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        aregolandId,
        displayName,
        firstName: profile.firstName ?? "",
        lastName: profile.lastName ?? "",
        nickname: profile.nickname ?? "",
        publicKeyJwk: identity.publicKeyJwk ?? null,
        signature,
        timestamp,
      }),
    });
    if (res.ok) localStorage.setItem("aregoland_directory_last_heartbeat", new Date().toISOString());
    return res.ok;
  } catch { return false; }
}
async function directoryRemove(aregolandId: string): Promise<boolean> {
  try {
    const res = await fetch("/directory", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ aregolandId }) });
    if (res.ok) localStorage.removeItem("aregoland_directory_last_heartbeat");
    return res.ok;
  } catch { return false; }
}

interface PrivacyTabProps {
  onBack: () => void;
  t: (key: string, opts?: Record<string, unknown>) => string;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  onOpenSearch: () => void;
  onResetAccount?: () => void;
}

export default function PrivacyTab({ onBack, t, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, onOpenSearch, onResetAccount }: PrivacyTabProps) {
  const identity = useMemo(() => loadIdentity(), []);
  const isChildAccount = useMemo(() => {
    try { const id = JSON.parse(localStorage.getItem("aregoland_identity") ?? "{}"); return id.is_child === true || id.accountType === "child"; }
    catch { return false; }
  }, []);
  // 344a: Konten unter FSK 16 dürfen sich nicht öffentlich auffindbar machen —
  // nicht nur Kind-Konten, sondern jede Altersfreigabe unter 16. Sperrt den
  // „Öffentlich auffindbar"-Schalter; der Server lehnt die Registrierung
  // zusätzlich ab (POST /directory, under16_not_discoverable).
  const underFsk16 = useMemo(() => loadFskLevel() < 16, []);
  const discoverabilityLocked = isChildAccount || underFsk16;
  const availableTabs = useMemo(() => loadTabs(), []);

  const [discoverable, setDiscoverable] = useState(() => localStorage.getItem("aregoland_discoverable") === "true");
  const [directoryStatus, setDirectoryStatus] = useState<"idle" | "loading" | "success" | "error">("idle");
  const [privacyVis, setPrivacyVis] = useState<PrivacyVisibility>(loadPrivacyVisibility);
  const [catPickerKey, setCatPickerKey] = useState<keyof PrivacyVisibility | null>(null);
  const [privacyToast, setPrivacyToast] = useState(false);
  const [privacyToastMsg, setPrivacyToastMsg] = useState("");
  const [privacyToastError, setPrivacyToastError] = useState(false);
  const [blockedList, setBlockedList] = useState<string[]>(() => loadBlocked());
  const [unknownPolicy, setUnknownPolicyState] = useState<UnknownPolicy>(() => loadUnknownPolicy());
  // 343c: Schutzschalter „Kontakt-Anfragen von Unbekannten" (server-seitig).
  const [contactRequestPolicy, setContactRequestPolicyState] = useState<ContactRequestPolicy>(() => loadContactRequestPolicy());

  useEffect(() => {
    const refresh = () => {
      setBlockedList(loadBlocked());
      setUnknownPolicyState(loadUnknownPolicy());
      setContactRequestPolicyState(loadContactRequestPolicy());
    };
    window.addEventListener("aregoland-contacts-changed", refresh);
    window.addEventListener("aregoland-unknown-policy-changed", refresh);
    window.addEventListener("aregoland-contact-request-policy-changed", refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener("aregoland-contacts-changed", refresh);
      window.removeEventListener("aregoland-unknown-policy-changed", refresh);
      window.removeEventListener("aregoland-contact-request-policy-changed", refresh);
      window.removeEventListener("storage", refresh);
    };
  }, []);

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

  const showPrivacyToast = (msg: string, isError = false) => {
    setPrivacyToastMsg(msg);
    setPrivacyToastError(isError);
    setPrivacyToast(true);
    setTimeout(() => setPrivacyToast(false), 2000);
  };

  const updateUnknownPolicy = (policy: UnknownPolicy) => {
    setUnknownPolicy(policy);
    setUnknownPolicyState(policy);
    showPrivacyToast(t('settings.unknownPolicySaved'));
  };

  // 343c: lokal sofort umschalten + signiert an den Server schieben. Schlägt der
  // Server-Push fehl, offen melden (der Schalter haftet sonst nur lokal).
  const updateContactRequestPolicy = async (policy: ContactRequestPolicy) => {
    setContactRequestPolicyState(policy);
    const ok = await setContactRequestPolicy(policy, identity);
    if (ok) {
      showPrivacyToast(t('settings.contactRequestPolicySaved'));
    } else {
      showPrivacyToast(t('settings.contactRequestPolicySyncFailed'), true);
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

  const handleDiscoverableToggle = async () => {
    if (discoverabilityLocked) return;
    const next = !discoverable;
    setDirectoryStatus("loading");
    const ok = next
      ? await directoryRegister(identity?.aregolandId ?? "", identity?.displayName ?? "")
      : await directoryRemove(identity?.aregolandId ?? "");
    if (ok) {
      setDiscoverable(next);
      localStorage.setItem("aregoland_discoverable", String(next));
      setDirectoryStatus("success");
    } else {
      setDirectoryStatus("error");
    }
    setTimeout(() => setDirectoryStatus("idle"), 2000);
  };

  return (
    <div className="flex flex-col h-screen w-full bg-gray-900 text-white font-sans">
      {/* Toast */}
      <AnimatePresence>
        {privacyToast && (
          <motion.div
            initial={{ opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            className={`fixed top-4 start-1/2 -translate-x-1/2 rtl:translate-x-1/2 z-50 ${privacyToastError ? "bg-red-600" : "bg-green-600"} text-white px-5 py-2.5 rounded-xl shadow-2xl flex items-center gap-2 text-sm font-medium`}
          >
            {privacyToastError ? <Ban size={16} aria-hidden="true" /> : <Check size={16} aria-hidden="true" />}
            {privacyToastMsg || t('settings.profileDeleted')}
          </motion.div>
        )}
      </AnimatePresence>
      <AppHeader
        title={t('settings.privacy')}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
        search={{ onToggle: onOpenSearch, active: false, label: t('settings.searchToggle') }}
      />
      <div className="flex-1 overflow-y-auto p-4">
        <div className="space-y-6 max-w-lg mx-auto">

          {/* Info banner */}
          <div className="bg-yellow-500/10 border border-yellow-500/20 p-4 rounded-2xl flex gap-3">
            <Shield className="text-yellow-500 shrink-0" size={20} />
            <p className="text-sm text-yellow-200/80 leading-relaxed">{t('settings.privacyNote')}</p>
          </div>

          {/* Discoverable toggle */}
          <div className="space-y-2">
            <h3 className="text-sm font-bold text-gray-500 uppercase tracking-wider px-2">{t('settings.discoverability')}</h3>
            <SettingsCard className={`space-y-3 ${discoverabilityLocked ? "opacity-60" : ""}`}>
              <div className="flex items-center justify-between gap-4">
                <div className="flex items-center gap-3 min-w-0">
                  <div className={`p-2 rounded-lg shrink-0 ${discoverable && !discoverabilityLocked ? "bg-green-500/20 text-green-400" : "bg-gray-700/50 text-gray-500"}`}>
                    {discoverable && !discoverabilityLocked ? <Eye size={18} /> : <EyeOff size={18} />}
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

              <div className="space-y-1.5">
                <p className="text-[10px] text-gray-500 font-medium">{t('settings.discoverableDataLabel')}</p>
                <div className="flex flex-wrap gap-1.5">
                  <span className="px-2 py-0.5 rounded-md text-[10px] font-medium bg-blue-500/15 text-blue-400">Aregoland-ID</span>
                  <span className="px-2 py-0.5 rounded-md text-[10px] font-medium bg-purple-500/15 text-purple-400">{t('settings.firstName')}</span>
                  <span className="px-2 py-0.5 rounded-md text-[10px] font-medium bg-purple-500/15 text-purple-400">{t('settings.lastName')}</span>
                  <span className="px-2 py-0.5 rounded-md text-[10px] font-medium bg-cyan-500/15 text-cyan-400">{t('settings.nickname')}</span>
                </div>
                <p className="text-[9px] text-gray-600">{t('settings.discoverableOnlyIfSet')}</p>
              </div>

              <div className="flex items-start gap-2 bg-amber-500/10 border border-amber-500/20 rounded-lg p-2.5">
                <Clock size={13} className="text-amber-400 shrink-0 mt-0.5" />
                <p className="text-[10px] text-amber-300/80 leading-relaxed">{t('settings.discoverableExpiry')}</p>
              </div>

              {isChildAccount && (
                <div className="flex items-center gap-2 text-xs text-pink-400 bg-pink-500/10 border border-pink-500/20 rounded-lg p-2">
                  <Baby size={14} className="shrink-0" />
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

          {/* 1146b: Nachrichten und Anrufe von Unbekannten — Blockieren oder Erlauben.
                Default Erlauben (offene Kommunikations-Vision). Auf Kind-Konten ausgeblendet,
                weil 4.9-Hardlock greift. */}
          {!isChildAccount && (
            <div className="space-y-2">
              <h3 className="text-sm font-bold text-gray-500 uppercase tracking-wider px-2">{t('settings.unknownPolicy')}</h3>
              <p className="text-xs text-gray-400 px-2 mb-2">{t('settings.unknownPolicyDesc')}</p>
              <SettingsCard padding="none">
                <button
                  onClick={() => updateUnknownPolicy("block")}
                  className={`w-full flex items-start gap-3 p-4 text-start transition-colors border-b border-gray-700/50 ${unknownPolicy === "block" ? "bg-blue-600/15" : "hover:bg-gray-800"}`}
                >
                  <div className={`p-2 rounded-lg shrink-0 ${unknownPolicy === "block" ? "bg-blue-500/20 text-blue-400" : "bg-gray-700/50 text-gray-500"}`}>
                    <Ban size={18} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <span className={`text-sm font-medium ${unknownPolicy === "block" ? "text-blue-400" : "text-white"}`}>{t('settings.unknownPolicyBlock')}</span>
                    <div className="text-xs text-gray-500 mt-0.5">{t('settings.unknownPolicyBlockDesc')}</div>
                  </div>
                  <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 mt-1 ${unknownPolicy === "block" ? "bg-blue-600 border-blue-600" : "border-gray-600"}`}>
                    {unknownPolicy === "block" && <Check size={12} className="text-white" />}
                  </div>
                </button>
                <button
                  onClick={() => updateUnknownPolicy("allow")}
                  className={`w-full flex items-start gap-3 p-4 text-start transition-colors ${unknownPolicy === "allow" ? "bg-blue-600/15" : "hover:bg-gray-800"}`}
                >
                  <div className={`p-2 rounded-lg shrink-0 ${unknownPolicy === "allow" ? "bg-blue-500/20 text-blue-400" : "bg-gray-700/50 text-gray-500"}`}>
                    <DoorOpen size={18} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className={`text-sm font-medium ${unknownPolicy === "allow" ? "text-blue-400" : "text-white"}`}>{t('settings.unknownPolicyAllow')}</div>
                    <div className="text-xs text-gray-500 mt-0.5">{t('settings.unknownPolicyAllowDesc')}</div>
                  </div>
                  <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 mt-1 ${unknownPolicy === "allow" ? "bg-blue-600 border-blue-600" : "border-gray-600"}`}>
                    {unknownPolicy === "allow" && <Check size={12} className="text-white" />}
                  </div>
                </button>
              </SettingsCard>
            </div>
          )}

          {/* 343c: Schutzschalter „Kontakt-Anfragen von Unbekannten". Default
                Erlauben (offene Kommunikations-Vision). Steht er auf „Keine
                Anfragen", weist der Server ab und der Absender bekommt es offen
                angezeigt. Auf Kind-Konten ausgeblendet (4.9-Hardlock / 343d). */}
          {!isChildAccount && (
            <div className="space-y-2">
              <h3 className="text-sm font-bold text-gray-500 uppercase tracking-wider px-2">{t('settings.contactRequestPolicy')}</h3>
              <p className="text-xs text-gray-400 px-2 mb-2">{t('settings.contactRequestPolicyDesc')}</p>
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
          )}

          {/* Profile Visibility */}
          <div className="space-y-2">
            <h3 className="text-sm font-bold text-gray-500 uppercase tracking-wider px-2">{t('settings.profileVisibility')}</h3>
            <p className="text-xs text-gray-400 px-2 mb-2">{t('settings.profileVisibilityDesc')}</p>
            <SettingsCard padding="none">
              {visCategories.map(({ key, label, desc, icon: Icon }) => {
                const selectedCats = getSelectedCats(key);
                return (
                  <div key={key} className="p-4 border-b border-gray-700/50 last:border-0">
                    <div className="flex items-center gap-3 mb-3">
                      <div className="p-1.5 rounded-lg bg-gray-700/50 text-gray-400"><Icon size={16} /></div>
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

          {/* Delete data — alle Lösch-Aktionen in einer Sektion (1352).
              Profildaten löschen + Konto zurücksetzen + Lokal löschen. */}
          <div className="space-y-2">
            <h3 className="text-sm font-bold text-gray-500 uppercase tracking-wider px-2">{t('settings.deleteData')}</h3>
            <SettingsCard padding="none">
              <button
                onClick={() => { localStorage.removeItem("aregoland_profile"); markMyProfileDeleted(); window.dispatchEvent(new Event("aregoland-profile-updated")); setPrivacyToastError(false); setPrivacyToastMsg(t('settings.profileDeleted')); setPrivacyToast(true); setTimeout(() => setPrivacyToast(false), 2500); }}
                className="w-full flex items-center justify-between p-4 hover:bg-gray-800 transition-colors border-b border-gray-700/50 last:border-0"
              >
                <div className="flex items-center gap-3">
                  <Users size={16} className="text-gray-400" aria-hidden="true" />
                  <span className="text-sm">{t('settings.deleteProfile')}</span>
                </div>
                <Trash2 size={16} className="text-red-400" aria-hidden="true" />
              </button>
              <DeleteRowResetAccount onResetAccount={onResetAccount} t={t} />
              <DeleteRowLocalDelete t={t} />
            </SettingsCard>
          </div>

          {/* Blocked users */}
          <div className="space-y-2">
            <h3 className="text-sm font-bold text-gray-500 uppercase tracking-wider px-2">{t('settings.blockedUsers')}</h3>
            {blockedList.length === 0 ? (
              <SettingsCard className="text-center">
                <p className="text-sm text-gray-500">{t('settings.noBlockedUsers')}</p>
              </SettingsCard>
            ) : (
              <SettingsCard padding="none">
                {blockedList.map((id) => {
                  const contact = loadContacts().find(c => c.aregolandId === id);
                  return (
                    <div key={id} className="flex items-center justify-between p-4 border-b border-gray-700/50 last:border-0">
                      <div className="flex items-center gap-3">
                        <div className="w-9 h-9 rounded-full bg-orange-500/20 flex items-center justify-center">
                          <Ban size={16} className="text-orange-400" />
                        </div>
                        <div>
                          <div className="text-sm font-medium">{contact?.displayName ?? id}</div>
                          <div className="text-xs text-gray-500 font-mono">{id}</div>
                        </div>
                      </div>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          unblockContact(id);
                          setBlockedList(loadBlocked());
                          setPrivacyToastError(false);
                          setPrivacyToastMsg(t('settings.userUnblocked'));
                          setPrivacyToast(true);
                          setTimeout(() => setPrivacyToast(false), 2500);
                        }}
                        className="text-xs text-blue-400 hover:text-blue-300 bg-blue-600/10 hover:bg-blue-600/20"
                      >
                        {t('settings.unblock')}
                      </Button>
                    </div>
                  );
                })}
              </SettingsCard>
            )}
          </div>

        </div>
      </div>
    </div>
  );
}

// 1352: Konto-Reset und Lokal-Löschen sind aus der ehemaligen „Gefahrenzone"
// in Mein Konto hierher gewandert — Aras-Linie: alle Lösch-Aktionen in einer
// Sektion. Logik unverändert aus 1137a/1137b (zweistufiger Reset, einstufiges
// Lokal-Löschen).

function DeleteRowResetAccount({ onResetAccount, t }: { onResetAccount?: () => void; t: (key: string, opts?: Record<string, unknown>) => string }) {
  const [step, setStep] = useState<'idle' | 'confirm1' | 'confirm2' | 'deleting' | 'failed'>('idle');
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [online, setOnline] = useState<boolean>(() => typeof navigator !== 'undefined' ? navigator.onLine : true);
  useEffect(() => {
    const set = () => setOnline(navigator.onLine);
    window.addEventListener('online', set);
    window.addEventListener('offline', set);
    return () => {
      window.removeEventListener('online', set);
      window.removeEventListener('offline', set);
    };
  }, []);

  const open = step !== 'idle';
  const setOpen = (next: boolean) => { if (!next) { setStep('idle'); setErrorMsg(''); } };

  const handleFinalConfirm = async () => {
    setStep('deleting');
    setErrorMsg('');
    const result = await deleteAccountOnServer();
    if (!result.ok) {
      setErrorMsg(result.error);
      setStep('failed');
      return;
    }
    // 74: Den lokalen Wipe übernimmt onResetAccount (App.tsx) — es meldet
    // davor den Kontakten die Konto-Löschung über den profile_share-Kanal,
    // was die noch vorhandenen Kontakte/Verbindungen braucht. Kein separater
    // wipeLocalAccount() mehr hier, sonst wären die Kontakte vor dem Broadcast
    // schon weg.
    onResetAccount?.();
  };

  return (
    <>
      <button
        onClick={() => { if (online) setStep('confirm1'); }}
        disabled={!online}
        title={!online ? t('settings.resetOfflineHint') : undefined}
        className="w-full flex items-center justify-between p-4 hover:bg-red-500/10 transition-colors border-b border-gray-700/50 last:border-0 disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-transparent text-start"
      >
        <div className="flex items-center gap-3">
          <Trash2 size={16} className="text-red-400" aria-hidden="true" />
          <span className="text-sm text-red-400">{t('settings.resetAccount')}</span>
        </div>
        <Trash2 size={16} className="text-red-400" aria-hidden="true" />
      </button>

      <CenteredAlertDialog open={open} onOpenChange={setOpen}>
        <div className="flex justify-center mb-4">
          <div className="bg-red-500/15 p-4 rounded-2xl">
            <Trash2 size={32} className="text-red-500" />
          </div>
        </div>
        {step === 'confirm1' && (
          <>
            <AlertDialogTitle className="text-lg font-bold text-white text-center mb-2">
              {t('settings.resetConfirmTitle')}
            </AlertDialogTitle>
            <AlertDialogDescription className="text-sm text-gray-400 text-center leading-relaxed mb-6">
              {t('settings.resetConfirmDesc')}
            </AlertDialogDescription>
            <div className="flex flex-col gap-2">
              <Button variant="danger" onClick={() => setStep('confirm2')} block>
                {t('settings.resetConfirmBtn')}
              </Button>
              <AlertDialogCancel asChild>
                <Button variant="secondary" block className="border border-gray-700">
                  {t('common.cancel')}
                </Button>
              </AlertDialogCancel>
            </div>
          </>
        )}
        {step === 'confirm2' && (
          <>
            <AlertDialogTitle className="text-lg font-bold text-white text-center mb-2">
              {t('settings.resetConfirmFinalTitle')}
            </AlertDialogTitle>
            <AlertDialogDescription className="text-sm text-gray-400 text-center leading-relaxed mb-6">
              {t('settings.resetConfirmFinalDesc')}
            </AlertDialogDescription>
            <div className="flex flex-col gap-2">
              <Button variant="danger" onClick={handleFinalConfirm} block>
                {t('settings.resetConfirmFinalBtn')}
              </Button>
              <AlertDialogCancel asChild>
                <Button variant="secondary" block className="border border-gray-700">
                  {t('common.cancel')}
                </Button>
              </AlertDialogCancel>
            </div>
          </>
        )}
        {step === 'deleting' && (
          <>
            <AlertDialogTitle className="text-lg font-bold text-white text-center mb-2">
              {t('settings.resetDeleting')}
            </AlertDialogTitle>
            <div className="flex justify-center py-4">
              <Loader2 size={32} className="text-red-500 animate-spin" />
            </div>
          </>
        )}
        {step === 'failed' && (
          <>
            <AlertDialogTitle className="text-lg font-bold text-white text-center mb-2">
              {t('settings.resetConfirmFinalTitle')}
            </AlertDialogTitle>
            <AlertDialogDescription className="text-sm text-red-300 text-center leading-relaxed mb-2">
              {t('settings.resetFailed')}
            </AlertDialogDescription>
            {errorMsg && (
              <p className="text-xs text-gray-500 text-center mb-4 font-mono break-all">{errorMsg}</p>
            )}
            <div className="flex flex-col gap-2">
              <Button variant="danger" onClick={handleFinalConfirm} block>
                {t('common.retry') ?? 'Erneut versuchen'}
              </Button>
              <AlertDialogCancel asChild>
                <Button variant="secondary" block className="border border-gray-700">
                  {t('common.cancel')}
                </Button>
              </AlertDialogCancel>
            </div>
          </>
        )}
      </CenteredAlertDialog>
    </>
  );
}

function DeleteRowLocalDelete({ t }: { t: (key: string, opts?: Record<string, unknown>) => string }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const handleConfirm = async () => {
    setBusy(true);
    await wipeLocalCacheKeepIdentity();
    window.location.reload();
  };

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="w-full flex items-center justify-between p-4 hover:bg-amber-500/10 transition-colors border-b border-gray-700/50 last:border-0 text-start"
      >
        <div className="flex items-center gap-3">
          <HardDrive size={16} className="text-amber-400" aria-hidden="true" />
          <div className="flex flex-col">
            <span className="text-sm text-amber-400">{t('settings.localDeleteAction')}</span>
            <span className="text-xs text-gray-500">{t('settings.localDeleteHint')}</span>
          </div>
        </div>
        <Trash2 size={16} className="text-amber-400" aria-hidden="true" />
      </button>

      <CenteredAlertDialog open={open} onOpenChange={(next) => { if (!busy) setOpen(next); }}>
        <div className="flex justify-center mb-4">
          <div className="bg-amber-500/15 p-4 rounded-2xl">
            <HardDrive size={32} className="text-amber-500" />
          </div>
        </div>
        {!busy ? (
          <>
            <AlertDialogTitle className="text-lg font-bold text-white text-center mb-2">
              {t('settings.localDeleteConfirmTitle')}
            </AlertDialogTitle>
            <AlertDialogDescription className="text-sm text-gray-400 text-center leading-relaxed mb-6">
              {t('settings.localDeleteConfirmDesc')}
            </AlertDialogDescription>
            <div className="flex flex-col gap-2">
              <Button variant="warn" onClick={handleConfirm} block>
                {t('settings.localDeleteConfirmBtn')}
              </Button>
              <AlertDialogCancel asChild>
                <Button variant="secondary" block className="border border-gray-700">
                  {t('common.cancel')}
                </Button>
              </AlertDialogCancel>
            </div>
          </>
        ) : (
          <>
            <AlertDialogTitle className="text-lg font-bold text-white text-center mb-2">
              {t('settings.localDeleteRunning')}
            </AlertDialogTitle>
            <div className="flex justify-center py-4">
              <Loader2 size={32} className="text-amber-500 animate-spin" />
            </div>
          </>
        )}
      </CenteredAlertDialog>
    </>
  );
}
