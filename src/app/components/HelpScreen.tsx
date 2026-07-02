import { lazy, Suspense, useState, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { ChevronRight, MessageCircle, BookOpen, Shield, Phone, Activity, Inbox } from "lucide-react";
import AppHeader from "./AppHeader";
import SettingsCard from "./SettingsCard";
import { useSupportUnread } from "@/app/hooks/use-support-unread";
import type { UserIdentity } from "@/app/auth/identity";

const BedienungTab = lazy(() => import("./BedienungTab"));
const SecurityFaqTab = lazy(() => import("./SecurityFaqTab"));
const EmergencyContactsTab = lazy(() => import("./EmergencyContactsTab"));
const DiagnosticsTab = lazy(() => import("./DiagnosticsTab"));
const SupportChatTab = lazy(() => import("./SupportChatTab"));
const SupportTicketsTab = lazy(() => import("./SupportTicketsTab"));

type HelpSubmenu = "main" | "support" | "tickets" | "usage" | "securityFaq" | "emergency" | "diagnostics";

interface HelpScreenProps {
  onBack: () => void;
  identity: UserIdentity | null;
  initialBedienungFile?: string | null;
  onInitialBedienungConsumed?: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
}

export default function HelpScreen({ onBack, identity, initialBedienungFile, onInitialBedienungConsumed, onOpenProfile, onOpenQRCode, onOpenSettings }: HelpScreenProps) {
  const [active, setActive] = useState<HelpSubmenu>(initialBedienungFile ? "usage" : "main");
  // 570b: Aus der Anliegen-Übersicht angetipptes Anliegen, das der Support-Chat
  // beim Öffnen anzeigen soll. null = jüngstes Anliegen fortführen (Menü-Klick).
  const [supportInitialIssue, setSupportInitialIssue] = useState<number | null>(null);
  const { t } = useTranslation();
  // 642g (#34): letzter Punkt der Spur vor der Anliegen-Zeile — der Eintrag
  // „Meine Anliegen" bekommt bei ungelesener Antwort denselben roten Punkt.
  const supportUnread = useSupportUnread();

  // Sub f (1070): Deep-Link-Event vom Intrusion-Alert öffnet direkt Notfall-Anlaufstellen
  useEffect(() => {
    const handler = () => setActive("emergency");
    window.addEventListener("aregoland-open-emergency", handler);
    return () => window.removeEventListener("aregoland-open-emergency", handler);
  }, []);

  // Sub f 1137f: Deep-Link-Event vom "Mehr Infos"-Link in der Gefahrenzone öffnet
  // direkt die Bedienungs-Liste; BedienungTab konsumiert den Dateinamen separat.
  useEffect(() => {
    const handler = () => setActive("usage");
    window.addEventListener("aregoland-open-bedienung", handler);
    return () => window.removeEventListener("aregoland-open-bedienung", handler);
  }, []);

  // 625j: Tap auf den „Neue Support-Antwort"-Toast öffnet direkt „Meine Anliegen",
  // wo die ungelesene Antwort steht (latest first). Gleiche Deep-Link-Mechanik wie
  // Notfall/Bedienung — App.tsx wechselt auf Hilfe und feuert dann dieses Event.
  useEffect(() => {
    const handler = () => setActive("tickets");
    window.addEventListener("aregoland-open-tickets", handler);
    return () => window.removeEventListener("aregoland-open-tickets", handler);
  }, []);

  const goMain = () => setActive("main");

  const accountSlots = {
    onOpenProfile,
    onOpenQRCode,
    onOpenSettings,
    onOpenHelp: goMain,
  };

  if (active === "support") {
    return (
      <Suspense fallback={<TabLoading />}>
        <SupportChatTab
          onBack={goMain}
          identity={identity}
          initialIssueNumber={supportInitialIssue}
          {...accountSlots}
        />
      </Suspense>
    );
  }
  if (active === "tickets") {
    return (
      <Suspense fallback={<TabLoading />}>
        <SupportTicketsTab
          onBack={goMain}
          onOpenTicket={(issueNumber) => {
            setSupportInitialIssue(issueNumber);
            setActive("support");
          }}
          {...accountSlots}
        />
      </Suspense>
    );
  }
  if (active === "usage") {
    return (
      <Suspense fallback={<TabLoading />}>
        <BedienungTab
          onBack={goMain}
          initialFile={initialBedienungFile}
          onInitialFileConsumed={onInitialBedienungConsumed}
          {...accountSlots}
        />
      </Suspense>
    );
  }
  if (active === "securityFaq") {
    return (
      <Suspense fallback={<TabLoading />}>
        <SecurityFaqTab onBack={goMain} {...accountSlots} />
      </Suspense>
    );
  }
  if (active === "emergency") {
    return (
      <Suspense fallback={<TabLoading />}>
        <EmergencyContactsTab onBack={goMain} {...accountSlots} />
      </Suspense>
    );
  }
  if (active === "diagnostics") {
    return (
      <Suspense fallback={<TabLoading />}>
        <DiagnosticsTab onBack={goMain} {...accountSlots} />
      </Suspense>
    );
  }

  return (
    <div className="flex flex-col h-full w-full bg-gray-900 text-white font-sans">
      <AppHeader
        title={t("help.title")}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={goMain}
      />

      <div className="flex-1 overflow-y-auto p-4">
        <div className="space-y-4 max-w-lg mx-auto">
          <SettingsCard padding="none">
            <button
              onClick={() => {
                setSupportInitialIssue(null);
                setActive("support");
              }}
              className="w-full flex items-center justify-between p-4 hover:bg-gray-800 transition-colors border-b border-gray-700/50 last:border-0"
            >
              <div className="flex items-center gap-3">
                <div className="bg-blue-500/20 p-2 rounded-lg text-blue-400">
                  <MessageCircle size={20} aria-hidden="true" />
                </div>
                <span className="font-medium">{t("help.supportChat")}</span>
              </div>
              <ChevronRight size={20} className="text-gray-500 rtl-mirror" aria-hidden="true" />
            </button>

            {/* 570b: Meine Anliegen — Liste der eigenen Support-Fäden, direkt nach dem
                Support-Chat. Gebaut allein aus den lokal gemerkten Anliegen-Referenzen
                (kein Server-Verzeichnis, Anonymität). Antippen öffnet den Faden. */}
            <button
              onClick={() => setActive("tickets")}
              className="w-full flex items-center justify-between p-4 hover:bg-gray-800 transition-colors border-b border-gray-700/50 last:border-0"
            >
              <div className="flex items-center gap-3">
                <div className="bg-indigo-500/20 p-2 rounded-lg text-indigo-400">
                  <Inbox size={20} aria-hidden="true" />
                </div>
                <span className="font-medium">{t("help.myTickets")}</span>
                {supportUnread && (
                  <span
                    // EAA: als Bild mit Namen für Screenreader.
                    className="w-2.5 h-2.5 rounded-full bg-red-500 shrink-0"
                    role="img"
                    aria-label={t("help.supportUnreadBadge")}
                  />
                )}
              </div>
              <ChevronRight size={20} className="text-gray-500 rtl-mirror" aria-hidden="true" />
            </button>

            {/* 564b: Diagnose — geräte-lokale Sonden zum Teilen, wenn etwas hängt.
                Direkt nach dem Support-Chat: wer ein Problem meldet, findet hier
                gleich den Mitschnitt zum Mitschicken. */}
            <button
              onClick={() => setActive("diagnostics")}
              className="w-full flex items-center justify-between p-4 hover:bg-gray-800 transition-colors border-b border-gray-700/50 last:border-0"
            >
              <div className="flex items-center gap-3">
                <div className="bg-amber-500/20 p-2 rounded-lg text-amber-400">
                  <Activity size={20} aria-hidden="true" />
                </div>
                <span className="font-medium">{t("help.diagnostics")}</span>
              </div>
              <ChevronRight size={20} className="text-gray-500 rtl-mirror" aria-hidden="true" />
            </button>

            <button
              onClick={() => setActive("usage")}
              className="w-full flex items-center justify-between p-4 hover:bg-gray-800 transition-colors border-b border-gray-700/50 last:border-0"
            >
              <div className="flex items-center gap-3">
                <div className="bg-emerald-500/20 p-2 rounded-lg text-emerald-400">
                  <BookOpen size={20} aria-hidden="true" />
                </div>
                <span className="font-medium">{t("help.usage")}</span>
              </div>
              <ChevronRight size={20} className="text-gray-500 rtl-mirror" aria-hidden="true" />
            </button>

            <button
              onClick={() => setActive("securityFaq")}
              className="w-full flex items-center justify-between p-4 hover:bg-gray-800 transition-colors border-b border-gray-700/50 last:border-0"
            >
              <div className="flex items-center gap-3">
                <div className="bg-yellow-500/20 p-2 rounded-lg text-yellow-400">
                  <Shield size={20} aria-hidden="true" />
                </div>
                <span className="font-medium">{t("help.securityFaq")}</span>
              </div>
              <ChevronRight size={20} className="text-gray-500 rtl-mirror" aria-hidden="true" />
            </button>

            <button
              onClick={() => setActive("emergency")}
              className="w-full flex items-center justify-between p-4 hover:bg-gray-800 transition-colors border-b border-gray-700/50 last:border-0"
            >
              <div className="flex items-center gap-3">
                <div className="bg-red-500/20 p-2 rounded-lg text-red-400">
                  <Phone size={20} aria-hidden="true" />
                </div>
                <span className="font-medium">{t("help.emergency")}</span>
              </div>
              <ChevronRight size={20} className="text-gray-500 rtl-mirror" aria-hidden="true" />
            </button>
          </SettingsCard>
        </div>
      </div>
    </div>
  );
}

function TabLoading() {
  return (
    <div className="flex flex-col h-full w-full bg-gray-900 text-white items-center justify-center">
      <div className="h-6 w-6 rounded-full border-2 border-gray-700 border-t-emerald-400 animate-spin" />
    </div>
  );
}

