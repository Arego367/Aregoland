import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronRight, Shield } from "lucide-react";
import AppHeader from "./AppHeader";
import SettingsCard from "./SettingsCard";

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
    <div className="flex flex-col h-full w-full bg-gray-900 text-white font-sans">
      <AppHeader
        title={t("help.securityFaq")}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />

      <div className="flex-1 overflow-y-auto p-4 pb-20 space-y-3">
        <p className="text-sm text-gray-400 mb-4">
          {t("help.securityFaqIntro")}
        </p>

        {securityFaqItems.map((item, i) => {
          const heading = blockHeadingFor(i);
          return (
          <div key={i} className="space-y-3">
          {heading && (
            <h2 className={`text-xs font-semibold uppercase tracking-wide text-gray-400 ${i === 0 ? '' : 'pt-3'}`}>
              {heading}
            </h2>
          )}
          <SettingsCard padding="none">
            <button
              onClick={() => setOpenIdx(openIdx === i ? null : i)}
              aria-expanded={openIdx === i}
              className="w-full text-start p-4 flex items-start gap-3"
            >
              <Shield size={18} className="text-yellow-400 mt-0.5 shrink-0" aria-hidden="true" />
              <span className="font-medium text-sm flex-1">{item.q}</span>
              <ChevronRight size={18} aria-hidden="true" className={`text-gray-500 transition-transform shrink-0 ${openIdx === i ? 'rotate-90' : ''} rtl-mirror`} />
            </button>
            {openIdx === i && (
              <div className="px-4 pb-4 ps-11">
                <p className="text-sm text-gray-300 leading-relaxed">{item.a}</p>
              </div>
            )}
          </SettingsCard>
          </div>
          );
        })}
      </div>
    </div>
  );
}
