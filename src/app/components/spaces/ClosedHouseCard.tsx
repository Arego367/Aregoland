import { Lock, Trash2 } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import { purgeSpaceData } from "@/app/lib/space-purge";
import Button from "../Button";

/**
 * 1097: what a closed house shows, wherever it is opened — in the house list and
 * (5530iv) in the settings. The button takes it off this device's list;
 * `onRemoved` leads back.
 */
export default function ClosedHouseCard({ spaceId, onRemoved }: { spaceId: string; onRemoved?: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="bg-surface border border-line rounded-2xl p-6 text-center space-y-3" data-closed-house="">
      <Lock size={40} className="mx-auto text-fg-muted" aria-hidden="true" />
      <p className="text-base font-semibold text-fg">{t('spaces.deadTitle')}</p>
      <p className="text-sm text-fg-muted leading-relaxed">{t('spaces.deadDesc')}</p>
      <p className="text-xs text-fg-muted leading-relaxed">{t('spaces.deadKeepHint')}</p>
      <Button
        variant="soft"
        tone="danger"
        block
        onClick={() => {
          void purgeSpaceData(spaceId).catch(err => console.warn("[space-purge] Räumen fehlgeschlagen", err));
          onRemoved?.();
        }}
      >
        <Trash2 size={18} aria-hidden="true" />
        {t('spaces.deadRemoveLocal')}
      </Button>
    </div>
  );
}
