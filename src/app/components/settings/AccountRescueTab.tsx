import { useEffect, useState } from "react";
import { LifeBuoy } from "lucide-react";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "../AppHeader";
import { NestRecoveryCard } from "./NestSection";
import { isTauri } from "@/app/lib/tauri-bridge";
import {
  getNestByteTransport,
  NEST_ENDPOINTS_CHANGED_EVENT,
  NEST_ENDPOINTS_SYNCED_EVENT,
} from "@/app/lib/nest/nest-byte-transport";

/**
 * Konto-Rettung from Einstellungen → Konto (5895, Aras Q1375/Q1381, sheet
 * In-Bau/Konto-Rettung-Weg-5895.html): the same page as from the Nest page
 * („Was im Nest liegt" → „Konto-Rettung", CloudScreen), for every account —
 * with or without a Nest. „Zurück" leads back to Einstellungen.
 *
 * The page itself is `NestRecoveryCard asPage` (5356); this only gives it the
 * header and the Nest addresses the sealed copy carries (none without a Nest).
 */
type TFn = (key: string, opts?: Record<string, unknown>) => string;

interface AccountRescueTabProps {
  t: TFn;
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  onOpenSearch: () => void;
}

const endpointKeyNow = () =>
  isTauri() ? getNestByteTransport().getEndpoints().map((e) => e.url).join("|") : "";

export default function AccountRescueTab({ t, onBack, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp }: AccountRescueTabProps) {
  // A Nest added or synced while the page stands: the copy is sealed again.
  const [endpointKey, setEndpointKey] = useState(endpointKeyNow);
  useEffect(() => {
    const reload = () => setEndpointKey(endpointKeyNow());
    window.addEventListener(NEST_ENDPOINTS_SYNCED_EVENT, reload);
    window.addEventListener(NEST_ENDPOINTS_CHANGED_EVENT, reload);
    return () => {
      window.removeEventListener(NEST_ENDPOINTS_SYNCED_EVENT, reload);
      window.removeEventListener(NEST_ENDPOINTS_CHANGED_EVENT, reload);
    };
  }, []);

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
      <AppHeader
        title={t("settings.nestRecoveryTitle")}
        titleIcon={<LifeBuoy size={20} className="text-icon-amber" aria-hidden="true" />}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />
      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} pb-4 ${SCREEN_BODY_TOP}`}>
        <div className="max-w-lg mx-auto">
          <NestRecoveryCard t={t} isOpen onToggle={() => {}} endpointKey={endpointKey} asPage />
        </div>
      </div>
    </div>
  );
}
