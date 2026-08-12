import { useState } from "react";
import { useTranslation } from "@/i18n/react";
import { Shield } from "lucide-react";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "./AppHeader";
import SettingsCard from "./SettingsCard";
import CollapsibleSection from "./CollapsibleSection";
import { AppSecurityStatusBlock } from "./AppSecurityStatusBlock";

interface SecurityFaqTabProps {
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
}

export default function SecurityFaqTab({ onBack, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp }: SecurityFaqTabProps) {
  const [openIdx, setOpenIdx] = useState<number | null>(null);
  const { t } = useTranslation();

  const securityFaqItems = t("help.securityFaqItems", { returnObjects: true }) as { q: string; a: string }[];

  // Two visible blocks: items 0–5 = encryption & local security, 6+ = account deletion & privacy.
  // A heading is rendered before the first item of each block.
  const BLOCK2_START = 6;
  const blockHeadingFor = (i: number): string | null => {
    if (i === 0) return t("help.securityFaqBlock1");
    if (i === BLOCK2_START) return t("help.securityFaqBlock2");
    return null;
  };

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
      <AppHeader
        title={t("help.securityFaq")}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />

      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} ${SCREEN_BODY_TOP} pb-20`}>
        {/* Standard-Spalte (0.1.50): Frage-Antwort-Karten, kein Fließtext am
            Stück — darum `max-w-lg` wie überall, nicht die Lesebreite. Die
            Fläche bleibt außen herum voll breit, damit der Rollbalken am
            Fensterrand sitzt wie auf jeder anderen Seite. */}
        <div className="max-w-lg mx-auto space-y-3">
          <p className="text-sm text-fg-muted mb-4">
            {t("help.securityFaqIntro")}
          </p>

          {/* 1135: Der App-Status stand im „Über"-Reiter des festverdrahteten
              Aregoland-Raums, den es nicht mehr gibt. Er gehört hierher: die
              Antworten unten sagen, was zugesichert ist — dieser Block sagt,
              was davon auf DIESEM Gerät gerade tatsächlich greift. Ohne ihn
              verschwände der einzige Ort, an dem ein herabgestufter Zustand
              (Bündel nicht erkannt, Root erkannt, unsignierte Fassung)
              sichtbar wird (S6). */}
          <div className="mb-4">
            <AppSecurityStatusBlock />
          </div>

          {securityFaqItems.map((item, i) => {
            const heading = blockHeadingFor(i);
            return (
            <div key={i} className="space-y-3">
            {heading && (
              <h2 className={`text-xs font-semibold uppercase tracking-wide text-fg-muted ${i === 0 ? '' : 'pt-3'}`}>
                {heading}
              </h2>
            )}
            {/* Zeile IN einer Karte → Variante `slim` (0.1.36), kleines Icon im
                `leading`-Slot. Der selbst gedrehte Pfeil, die fehlende Verbindung
                zum Inhalt (`aria-controls`) und der harte Auf-/Zu-Schnitt ohne
                Geste kommen jetzt vom Baustein. */}
            <SettingsCard padding="none">
              <CollapsibleSection
                variant="slim"
                title={item.q}
                titleClassName="font-medium text-sm"
                leading={<Shield size={18} className="text-warning shrink-0" aria-hidden="true" />}
                isOpen={openIdx === i}
                onToggle={() => setOpenIdx(openIdx === i ? null : i)}
              >
                <p className="text-sm text-fg-muted leading-relaxed ps-7">{item.a}</p>
              </CollapsibleSection>
            </SettingsCard>
            </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
