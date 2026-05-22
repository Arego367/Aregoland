import { useMemo } from "react";
import { ArrowLeft, HardDrive } from "lucide-react";
import SettingsHeaderActions from "./SettingsHeaderActions";

// 1227e (Card 9.6, 1227-Strategie): Der frühere „Extra-Speicher"-Abschnitt
// (Pay-as-you-go-Speicher-Tier mit Quota-Progress-Bar) ist raus — Aregoland
// verkauft keinen Speicher mehr. Endkunden bringen ihren eigenen Speicher
// mit (PC-Wolke / OneDrive / Google Drive / eigener Server, siehe Wolke-
// Modul). Dieser Tab zeigt jetzt nur noch den lokalen Datenspeicher-Stand.

function estimateStorageBytes(key: string): number {
  const v = localStorage.getItem(key);
  return v ? new Blob([v]).size : 0;
}

interface StorageTabProps {
  onBack: () => void;
  t: (key: string, opts?: Record<string, unknown>) => string;
  onOpenProfile?: () => void;
  onOpenSearch?: () => void;
}

function LocalStorageSection({ t }: { t: (key: string, opts?: Record<string, unknown>) => string }) {
  const storageItems = useMemo(() => [
    { label: t('settings.storageChats'), key: "aregoland_chat_", estimate: () => {
      let total = 0;
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && (k.startsWith("aregoland_chat_") || k.startsWith("aregoland_history_") || k.startsWith("aregoland_pending_"))) total += estimateStorageBytes(k);
      }
      return total;
    }},
    { label: t('settings.storageProfile'), key: "aregoland_profile", estimate: () => estimateStorageBytes("aregoland_profile") },
    { label: t('settings.storageContacts'), key: "aregoland_contacts", estimate: () => estimateStorageBytes("aregoland_contacts") },
  ], [t]);

  const formatSize = (bytes: number) => bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  const totalBytes = storageItems.reduce((sum, s) => sum + s.estimate(), 0) + estimateStorageBytes("aregoland_identity");

  return (
    <div className="space-y-2">
      <h3 className="text-sm font-bold text-gray-500 uppercase tracking-wider px-2">{t('settings.dataStorage')}</h3>
      <div className="bg-gray-800/50 rounded-2xl border border-gray-700/50 p-4 space-y-3">
        <div className="flex items-center justify-between text-sm">
          <div className="flex items-center gap-2 text-gray-400"><HardDrive size={16} /> {t('settings.totalStorage')}</div>
          <span className="font-mono font-bold text-white">{formatSize(totalBytes)}</span>
        </div>
        <div className="h-px bg-gray-700/50" />
        {storageItems.map((s) => (
          <div key={s.key} className="flex items-center justify-between text-xs text-gray-400">
            <span>{s.label}</span>
            <span className="font-mono">{formatSize(s.estimate())}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function StorageTab({ onBack, t, onOpenProfile, onOpenSearch }: StorageTabProps) {
  return (
    <div className="flex flex-col h-screen w-full bg-gray-900 text-white font-sans">
      <header className="px-4 py-4 flex items-center gap-4 bg-gray-900 sticky top-0 z-20 border-b border-gray-800">
        <button
          onClick={onBack}
          className="p-2 -ml-2 text-gray-400 hover:text-white hover:bg-white/10 rounded-full transition-all"
        >
          <ArrowLeft size={24} />
        </button>
        <h1 className="text-xl font-bold flex-1 truncate">{t('settings.storageSection')}</h1>
        <SettingsHeaderActions onOpenProfile={onOpenProfile} onOpenSearch={onOpenSearch} />
      </header>
      <div className="flex-1 overflow-y-auto p-4">
        <div className="space-y-6 max-w-lg mx-auto">

          {/* Erklaerung */}
          <div className="bg-cyan-500/10 rounded-2xl p-4 border border-cyan-500/20">
            <div className="flex gap-3">
              <div className="mt-0.5 text-cyan-400 shrink-0"><HardDrive size={20} /></div>
              <div className="space-y-2 text-sm text-gray-300">
                <p className="text-cyan-300 font-semibold">{t('settings.storageExplainTitle')}</p>
                <p>{t('settings.storageExplainText')}</p>
                <p className="text-gray-500">{t('settings.storageExplainOptional')}</p>
              </div>
            </div>
          </div>

          {/* Lokaler Datenspeicher */}
          <LocalStorageSection t={t} />

        </div>
      </div>
    </div>
  );
}
