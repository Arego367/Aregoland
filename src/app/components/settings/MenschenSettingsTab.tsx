import { useState, useMemo } from "react";
import { Eye, EyeOff, Clock, Baby, Shield } from "lucide-react";
import { loadIdentity } from "@/app/auth/identity";
import { loadFskLevel } from "@/app/lib/child-lock";
import { directoryRegister, directoryRemove, DISCOVERABLE_KEY } from "@/app/lib/directory";
import AppHeader from "../AppHeader";
import Toggle from "../Toggle";
import SettingsCard from "../SettingsCard";

interface MenschenSettingsTabProps {
  onBack: () => void;
  t: (key: string, opts?: Record<string, unknown>) => string;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  onOpenSearch: () => void;
}

// Aufgabe 358g: „Öffentlich auffindbar" ist aus „Datenschutz & Sicherheit" hierher
// (Einstellungen → Menschen) gewandert. Die Verzeichnis-Logik liegt jetzt in
// lib/directory.ts und wird zusätzlich per Heartbeat (use-inbox-listener)
// aufgefrischt, damit der Eintrag nicht nach 3 Tagen abläuft.
export default function MenschenSettingsTab({ onBack, t, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, onOpenSearch }: MenschenSettingsTabProps) {
  const identity = useMemo(() => loadIdentity(), []);
  const isChildAccount = useMemo(() => {
    try { const id = JSON.parse(localStorage.getItem("aregoland_identity") ?? "{}"); return id.is_child === true || id.accountType === "child"; }
    catch { return false; }
  }, []);
  // 344a: Konten unter FSK 16 dürfen sich nicht öffentlich auffindbar machen.
  const underFsk16 = useMemo(() => loadFskLevel() < 16, []);
  const discoverabilityLocked = isChildAccount || underFsk16;

  const [discoverable, setDiscoverable] = useState(() => localStorage.getItem(DISCOVERABLE_KEY) === "true");
  const [directoryStatus, setDirectoryStatus] = useState<"idle" | "loading" | "success" | "error">("idle");

  const handleDiscoverableToggle = async () => {
    if (discoverabilityLocked) return;
    const next = !discoverable;
    setDirectoryStatus("loading");
    const ok = next
      ? await directoryRegister(identity?.aregolandId ?? "", identity?.displayName ?? "")
      : await directoryRemove(identity?.aregolandId ?? "");
    if (ok) {
      setDiscoverable(next);
      localStorage.setItem(DISCOVERABLE_KEY, String(next));
      setDirectoryStatus("success");
    } else {
      setDirectoryStatus("error");
    }
    setTimeout(() => setDirectoryStatus("idle"), 2000);
  };

  return (
    <div className="flex flex-col h-screen w-full bg-gray-900 text-white font-sans">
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
        <div className="space-y-6 max-w-lg mx-auto">

          {/* Discoverable toggle */}
          <div className="space-y-2">
            <h3 className="text-sm font-bold text-gray-500 uppercase tracking-wider px-2">{t('settings.discoverability')}</h3>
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

        </div>
      </div>
    </div>
  );
}
