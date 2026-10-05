import { lazy, Suspense, useState, useEffect } from "react";
import { useTranslation } from "@/i18n/react";
import { ChevronRight, MessageCircle, BookOpen, Shield, Phone, Activity, FileText, ScrollText } from "lucide-react";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "./AppHeader";
import SettingsCard from "./SettingsCard";
import { HELP_TARGET_EVENT, peekHelpTarget, takeHelpTarget, peekHelpSubpage, takeHelpSubpage, type HelpTarget } from "@/app/lib/help-target";
import { SUPPORT_WINDOW_SUBPAGE_EVENT } from "@/app/lib/support-tickets";

const BedienungTab = lazy(() => import("./BedienungTab"));
const SecurityFaqTab = lazy(() => import("./SecurityFaqTab"));
const EmergencyContactsTab = lazy(() => import("./EmergencyContactsTab"));
const DiagnosticsTab = lazy(() => import("./DiagnosticsTab"));
const SupportWindowTab = lazy(() => import("./SupportWindowTab"));
const PrivacyPolicyTab = lazy(() => import("./PrivacyPolicyTab"));
const TermsOfServiceTab = lazy(() => import("./TermsOfServiceTab"));

type HelpSubmenu = "main" | "support" | "usage" | "securityFaq" | "emergency" | "diagnostics" | "privacy" | "terms";

interface HelpScreenProps {
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
}

export default function HelpScreen({ onBack, onOpenProfile, onOpenQRCode, onOpenSettings }: HelpScreenProps) {
  // 0 App Module.md 0.1.34: Der Hilfe-Verweis auf einer Seite merkt sein Ziel und
  // wechselt dann hierher. Wir holen es beim Aufbau ab — das Ereignis unten
  // käme zu früh, denn beim Antippen gibt es diese Seite noch gar nicht.
  const [helpTarget, setHelpTarget] = useState<HelpTarget | null>(() => peekHelpTarget());
  // 2941i: Notfall-Tab und Support-Fenster kommen auf demselben Weg — ein
  // gemerktes Ziel, das beim Aufbau gelesen wird (help-target.ts).
  const [active, setActive] = useState<HelpSubmenu>(() => peekHelpSubpage() ?? (helpTarget ? "usage" : "main"));
  const { t } = useTranslation();

  // Die oben nur gelesenen Ziele jetzt abräumen — sie sind übernommen.
  useEffect(() => {
    takeHelpTarget();
    takeHelpSubpage();
  }, []);

  // Sub f (1070): Deep-Link-Event vom Intrusion-Alert öffnet direkt Notfall-Anlaufstellen
  useEffect(() => {
    const handler = () => {
      takeHelpSubpage();
      setActive("emergency");
    };
    window.addEventListener("aregoland-open-emergency", handler);
    return () => window.removeEventListener("aregoland-open-emergency", handler);
  }, []);

  // Sub f 1137f: Deep-Link-Event vom "Mehr Infos"-Link in der Gefahrenzone öffnet
  // direkt die Bedienungs-Liste; BedienungTab konsumiert den Dateinamen separat.
  // Greift nur, wenn diese Seite schon offen ist — sonst trägt das gemerkte Ziel
  // (oben). Das gemerkte Ziel wird hier mit abgeräumt, damit es nicht liegen
  // bleibt und beim nächsten Öffnen der Hilfe erneut losspringt.
  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<HelpTarget>).detail;
      takeHelpTarget();
      if (detail?.file) setHelpTarget(detail);
      setActive("usage");
    };
    window.addEventListener(HELP_TARGET_EVENT, handler as EventListener);
    return () => window.removeEventListener(HELP_TARGET_EVENT, handler as EventListener);
  }, []);

  // 2729x: the toast of a new support answer leads here and into the window.
  useEffect(() => {
    const handler = () => {
      takeHelpSubpage();
      setActive("support");
    };
    window.addEventListener(SUPPORT_WINDOW_SUBPAGE_EVENT, handler);
    return () => window.removeEventListener(SUPPORT_WINDOW_SUBPAGE_EVENT, handler);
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
        <SupportWindowTab onBack={goMain} {...accountSlots} />
      </Suspense>
    );
  }
  if (active === "usage") {
    return (
      <Suspense fallback={<TabLoading />}>
        <BedienungTab
          onBack={goMain}
          initialFile={helpTarget?.file}
          initialSection={helpTarget?.section}
          onInitialFileConsumed={() => setHelpTarget(null)}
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
  if (active === "privacy") {
    return (
      <Suspense fallback={<TabLoading />}>
        <PrivacyPolicyTab onBack={goMain} {...accountSlots} />
      </Suspense>
    );
  }
  if (active === "terms") {
    return (
      <Suspense fallback={<TabLoading />}>
        <TermsOfServiceTab onBack={goMain} {...accountSlots} />
      </Suspense>
    );
  }

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
      <AppHeader
        title={t("help.title")}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={goMain}
      />

      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} pb-4 ${SCREEN_BODY_TOP}`}>
        <div className="space-y-4 max-w-lg mx-auto">
          <SettingsCard padding="none">
            {/* 2729: das Support-Fenster — sieht aus wie ein Chat, ist ein Formular. */}
            <button
              onClick={() => setActive("support")}
              className="w-full flex items-center justify-between p-4 hover:bg-surface transition-colors border-b border-line last:border-0"
            >
              <div className="flex items-center gap-3">
                <div className="bg-accent-soft p-2 rounded-lg text-accent">
                  <MessageCircle size={20} aria-hidden="true" />
                </div>
                <span className="font-medium">{t("help.supportWindow")}</span>
              </div>
              <ChevronRight size={20} className="text-fg-muted rtl-mirror" aria-hidden="true" />
            </button>

            {/* 564b: Diagnose — geräte-lokale Sonden zum Teilen, wenn etwas hängt. */}
            <button
              onClick={() => setActive("diagnostics")}
              className="w-full flex items-center justify-between p-4 hover:bg-surface transition-colors border-b border-line last:border-0"
            >
              <div className="flex items-center gap-3">
                <div className="bg-warning-soft p-2 rounded-lg text-warning">
                  <Activity size={20} aria-hidden="true" />
                </div>
                <span className="font-medium">{t("help.diagnostics")}</span>
              </div>
              <ChevronRight size={20} className="text-fg-muted rtl-mirror" aria-hidden="true" />
            </button>

            <button
              onClick={() => setActive("usage")}
              className="w-full flex items-center justify-between p-4 hover:bg-surface transition-colors border-b border-line last:border-0"
            >
              <div className="flex items-center gap-3">
                <div className="bg-accent-soft p-2 rounded-lg text-accent">
                  <BookOpen size={20} aria-hidden="true" />
                </div>
                <span className="font-medium">{t("help.usage")}</span>
              </div>
              <ChevronRight size={20} className="text-fg-muted rtl-mirror" aria-hidden="true" />
            </button>

            <button
              onClick={() => setActive("securityFaq")}
              className="w-full flex items-center justify-between p-4 hover:bg-surface transition-colors border-b border-line last:border-0"
            >
              <div className="flex items-center gap-3">
                <div className="bg-warning-soft p-2 rounded-lg text-warning">
                  <Shield size={20} aria-hidden="true" />
                </div>
                <span className="font-medium">{t("help.securityFaq")}</span>
              </div>
              <ChevronRight size={20} className="text-fg-muted rtl-mirror" aria-hidden="true" />
            </button>

            {/* 1135: Die Datenschutzerklärung hing am „Aregoland Official"-Raum,
                den es nicht mehr gibt. Sie gehört zur Hilfe — direkt hinter den
                Sicherheitsfragen, die sie im Einzelnen beantwortet. */}
            <button
              onClick={() => setActive("privacy")}
              className="w-full flex items-center justify-between p-4 hover:bg-surface transition-colors border-b border-line last:border-0"
            >
              <div className="flex items-center gap-3">
                <div className="bg-icon-green-soft p-2 rounded-lg text-icon-green">
                  <FileText size={20} aria-hidden="true" />
                </div>
                <span className="font-medium">{t("help.privacy")}</span>
              </div>
              <ChevronRight size={20} className="text-fg-muted rtl-mirror" aria-hidden="true" />
            </button>

            {/* 1718: Die Nutzungsbedingungen (DSA Art. 14) stehen neben der
                Datenschutzerklärung — zwei Rechtstexte, ein Platz. Keine
                Zustimmung: sie müssen dastehen, nicht abgenickt werden. */}
            <button
              onClick={() => setActive("terms")}
              className="w-full flex items-center justify-between p-4 hover:bg-surface transition-colors border-b border-line last:border-0"
            >
              <div className="flex items-center gap-3">
                <div className="bg-icon-cyan-soft p-2 rounded-lg text-icon-cyan">
                  <ScrollText size={20} aria-hidden="true" />
                </div>
                <span className="font-medium">{t("help.terms")}</span>
              </div>
              <ChevronRight size={20} className="text-fg-muted rtl-mirror" aria-hidden="true" />
            </button>

            <button
              onClick={() => setActive("emergency")}
              className="w-full flex items-center justify-between p-4 hover:bg-surface transition-colors border-b border-line last:border-0"
            >
              <div className="flex items-center gap-3">
                <div className="bg-danger-soft p-2 rounded-lg text-danger">
                  <Phone size={20} aria-hidden="true" />
                </div>
                <span className="font-medium">{t("help.emergency")}</span>
              </div>
              <ChevronRight size={20} className="text-fg-muted rtl-mirror" aria-hidden="true" />
            </button>
          </SettingsCard>
        </div>
      </div>
    </div>
  );
}

// While a sub page's chunk loads: says so to the screen reader (R5) and marks
// itself busy — the UI-standard audit waits for `aria-busy` to clear instead of
// measuring the spinner as an empty page (2729q).
function TabLoading() {
  const { t } = useTranslation();
  return (
    <div
      className="flex flex-col h-full w-full bg-background text-fg items-center justify-center"
      role="status"
      aria-busy="true"
      aria-label={t("common.loading")}
    >
      <div className="h-6 w-6 rounded-full border-2 border-line border-t-emerald-400 animate-spin" aria-hidden="true" />
    </div>
  );
}

