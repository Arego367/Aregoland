import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Wifi, BellRing, Smartphone, Info } from "lucide-react";
import AppHeader from "./AppHeader";
import NoticeBox from "./NoticeBox";
import CallDiagnosticsSection from "./settings/CallDiagnosticsSection";
import ProbeSection from "./settings/ProbeSection";
import { isChildAccount } from "@/app/lib/child-lock";
import { snapshotPushState } from "@/app/lib/diagnostics";

/**
 * 564b — Diagnose-Bereich beim Support (Hilfe → Diagnose). Bündelt alle geräte-
 * lokalen Diagnose-Sonden an EINER Stelle: die Anruf-Diagnose (558/564a) als
 * Grundlage plus die neue Welle (Verbindung, Push-Zustellung, Geräte-Abgleich).
 *
 * Jede Sonde folgt streng demselben Modell (Deckblatt 564): lokal, standardmäßig
 * AUS, manuelles Teilen, kein Inhalt, kein Auto-Upload, keine Schnappschüsse. Bei
 * Kind-Konten sind die Schalter gesperrt; der Verwalter schaltet aus der Ferne.
 *
 * Struktur A: eine Kartenliste aus CollapsibleSection(variant="card"); je Sonde
 * eine Karte, immer nur eine offen (gemeinsamer Akkordeon-Zustand).
 */
export default function DiagnosticsTab({
  onBack,
  onOpenProfile,
  onOpenQRCode,
  onOpenSettings,
  onOpenHelp,
}: {
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState<string | null>(null);
  const toggle = (key: string) => setOpen((cur) => (cur === key ? null : key));
  const childManaged = isChildAccount();

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
      <AppHeader
        title={t("help.diagnostics")}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />

      <div className="flex-1 overflow-y-auto p-4 pb-20">
        <div className="space-y-3 max-w-lg mx-auto">
          <p className="text-sm text-fg-muted">{t("settings.diagnostics.intro")}</p>

          <NoticeBox tone="info" icon={<Info size={16} aria-hidden="true" />}>
            {t("settings.diagnostics.areaHint")}
          </NoticeBox>

          {/* Anruf-Diagnose (558/564a) — bestehende Sonde, hier mit eingereiht. */}
          <CallDiagnosticsSection isOpen={open === "call"} onToggle={() => toggle("call")} />

          {/* Verbindung — Signaling, Peer-Verbindung, TURN-Notweg, Datenkanal. */}
          <ProbeSection
            id="connection"
            icon={Wifi}
            tone="blue"
            isOpen={open === "connection"}
            onToggle={() => toggle("connection")}
            childManaged={childManaged}
          />

          {/* Push-Zustellung — Weck-Ruf, Token-Registrierung, Berechtigung. */}
          <ProbeSection
            id="push"
            icon={BellRing}
            tone="violet"
            isOpen={open === "push"}
            onToggle={() => toggle("push")}
            childManaged={childManaged}
            onEnable={snapshotPushState}
          />

          {/* Geräte-Abgleich — Senden/Empfangen/Quittung zwischen eigenen Geräten. */}
          <ProbeSection
            id="sync"
            icon={Smartphone}
            tone="teal"
            isOpen={open === "sync"}
            onToggle={() => toggle("sync")}
            childManaged={childManaged}
          />
        </div>
      </div>
    </div>
  );
}
