import { lazy, Suspense, useState, useEffect } from "react";
import { useTranslation } from "@/i18n/react";
import { ChevronRight, MessageCircle, BookOpen, Shield, Phone, Activity, Inbox, FileText, ScrollText } from "lucide-react";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "./AppHeader";
import SettingsCard from "./SettingsCard";
import { useSupportUnread } from "@/app/hooks/use-support-unread";
import { HELP_TARGET_EVENT, peekHelpTarget, takeHelpTarget, type HelpTarget } from "@/app/lib/help-target";
import type { UserIdentity } from "@/app/auth/identity";

const BedienungTab = lazy(() => import("./BedienungTab"));
const SecurityFaqTab = lazy(() => import("./SecurityFaqTab"));
const EmergencyContactsTab = lazy(() => import("./EmergencyContactsTab"));
const DiagnosticsTab = lazy(() => import("./DiagnosticsTab"));
const SupportChatTab = lazy(() => import("./SupportChatTab"));
const SupportTicketsTab = lazy(() => import("./SupportTicketsTab"));
const PrivacyPolicyTab = lazy(() => import("./PrivacyPolicyTab"));
const TermsOfServiceTab = lazy(() => import("./TermsOfServiceTab"));

type HelpSubmenu = "main" | "support" | "tickets" | "usage" | "securityFaq" | "emergency" | "diagnostics" | "privacy" | "terms";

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
  // 0 App Module.md 0.1.34: Der Hilfe-Verweis auf einer Seite merkt sein Ziel und
  // wechselt dann hierher. Wir holen es beim Aufbau ab — das Ereignis unten
  // käme zu früh, denn beim Antippen gibt es diese Seite noch gar nicht.
  const [helpTarget, setHelpTarget] = useState<HelpTarget | null>(() => peekHelpTarget());
  const [active, setActive] = useState<HelpSubmenu>(helpTarget || initialBedienungFile ? "usage" : "main");
  // 570b: Aus der Anliegen-Übersicht angetipptes Anliegen, das der Support-Chat
  // beim Öffnen anzeigen soll. 1189: null = neues, leeres Anliegen (Menü-Klick,
  // Deep-Link) — früher wurde dabei das jüngste Anliegen fortgeführt.
  const [supportInitialIssue, setSupportInitialIssue] = useState<number | null>(null);
  const { t } = useTranslation();
  // 642g (#34): letzter Punkt der Spur vor der Anliegen-Zeile — der Eintrag
  // „Meine Anliegen" bekommt bei ungelesener Antwort denselben roten Punkt.
  const supportUnread = useSupportUnread();

  // Das oben nur gelesene Ziel jetzt abräumen — es ist übernommen.
  useEffect(() => {
    takeHelpTarget();
  }, []);

  // Sub f (1070): Deep-Link-Event vom Intrusion-Alert öffnet direkt Notfall-Anlaufstellen
  useEffect(() => {
    const handler = () => setActive("emergency");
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

  // 625j: Tap auf den „Neue Support-Antwort"-Toast öffnet direkt „Meine Anliegen",
  // wo die ungelesene Antwort steht (latest first). Gleiche Deep-Link-Mechanik wie
  // Notfall/Bedienung — App.tsx wechselt auf Hilfe und feuert dann dieses Event.
  useEffect(() => {
    const handler = () => setActive("tickets");
    window.addEventListener("aregoland-open-tickets", handler);
    return () => window.removeEventListener("aregoland-open-tickets", handler);
  }, []);

  // 997b: „AL-ID melden" im Profil legt den fertigen Text als Entwurf ab und
  // schickt den Nutzer hierher — gleiche Deep-Link-Mechanik wie Notfall/Anliegen.
  // 1056n: Der Hinweis an der FSK-0-Mauer (`VerifyWallNotice`) nutzt DENSELBEN
  // Weg — er ist die Gegenstelle, die dem früheren Warte-Bildschirm fehlte: was
  // hier geschrieben wird, landet als Ticket bei uns.
  // Ein neues Anliegen wird bewusst NICHT von selbst abgeschickt: der Nutzer soll
  // sehen, was rausgeht, und ergänzen können. Immer ein NEUES Anliegen (kein
  // `supportInitialIssue`, 1189) — der Entwurf trägt den Inhalt und bleibt dabei
  // erhalten: er liegt unter `SUPPORT_DRAFT_KEY` im Speicher, nicht am Faden.
  useEffect(() => {
    const handler = () => { setSupportInitialIssue(null); setActive("support"); };
    window.addEventListener("aregoland-open-support", handler);
    return () => window.removeEventListener("aregoland-open-support", handler);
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
          // Der Knopf „Meine Anliegen" im Chat führt hierher zurück — derselbe
          // Wechsel wie der Menü-Eintrag und der Deep-Link `aregoland-open-tickets`.
          onOpenTickets={() => setActive("tickets")}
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
          initialFile={helpTarget?.file ?? initialBedienungFile}
          initialSection={helpTarget?.section}
          onInitialFileConsumed={() => {
            setHelpTarget(null);
            onInitialBedienungConsumed?.();
          }}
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
            <button
              onClick={() => {
                setSupportInitialIssue(null);
                setActive("support");
              }}
              className="w-full flex items-center justify-between p-4 hover:bg-surface transition-colors border-b border-line last:border-0"
            >
              <div className="flex items-center gap-3">
                <div className="bg-accent-soft p-2 rounded-lg text-accent">
                  <MessageCircle size={20} aria-hidden="true" />
                </div>
                <span className="font-medium">{t("help.supportChat")}</span>
              </div>
              <ChevronRight size={20} className="text-fg-muted rtl-mirror" aria-hidden="true" />
            </button>

            {/* 570b: Meine Anliegen — Liste der eigenen Support-Fäden, direkt nach dem
                Support-Chat. Gebaut allein aus den lokal gemerkten Anliegen-Referenzen
                (kein Server-Verzeichnis, Anonymität). Antippen öffnet den Faden. */}
            <button
              onClick={() => setActive("tickets")}
              className="w-full flex items-center justify-between p-4 hover:bg-surface transition-colors border-b border-line last:border-0"
            >
              <div className="flex items-center gap-3">
                <div className="bg-icon-indigo-soft p-2 rounded-lg text-icon-indigo">
                  <Inbox size={20} aria-hidden="true" />
                </div>
                <span className="font-medium">{t("help.myTickets")}</span>
                {supportUnread && (
                  <span
                    // EAA: als Bild mit Namen für Screenreader.
                    className="w-2.5 h-2.5 rounded-full bg-danger shrink-0"
                    role="img"
                    aria-label={t("help.supportUnreadBadge")}
                  />
                )}
              </div>
              <ChevronRight size={20} className="text-fg-muted rtl-mirror" aria-hidden="true" />
            </button>

            {/* 564b: Diagnose — geräte-lokale Sonden zum Teilen, wenn etwas hängt.
                Direkt nach dem Support-Chat: wer ein Problem meldet, findet hier
                gleich den Mitschnitt zum Mitschicken. */}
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

function TabLoading() {
  return (
    <div className="flex flex-col h-full w-full bg-background text-fg items-center justify-center">
      <div className="h-6 w-6 rounded-full border-2 border-line border-t-emerald-400 animate-spin" />
    </div>
  );
}

