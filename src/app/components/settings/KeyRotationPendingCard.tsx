import { KeyRound } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import i18n from "@/i18n/i18n";
import { getDeviceLastSeen } from "@/app/lib/device-last-seen";
import { formatDeviceLastSeen } from "@/app/components/settings/device-list-parts";
import Button from "../Button";
import StatusCard from "../StatusCard";

/**
 * 1531 / 6040k (card 2.7.11): „Schlüssel-Wechsel steht noch aus" — the own
 * devices that have not taken the fresh sync key yet, one line each with its
 * last-seen and „Öffnen" (opens its page, where it can be removed; removing it
 * ends its line at once). Nothing when the list is empty. Not dismissable: it
 * is a running state, it ends by itself (S6). Its own component so the test
 * mode renders exactly this card (scenario connection.key-rotation-card).
 */
export default function KeyRotationPendingCard({ ids, labelOf, onOpen }: {
  ids: string[];
  labelOf: (id: string) => string;
  onOpen: (id: string) => void;
}) {
  const { t } = useTranslation();
  if (ids.length === 0) return null;
  return (
    <StatusCard
      tone="warning"
      icon={<KeyRound size={20} aria-hidden="true" />}
      title={t('settings.deviceKeyRotationPendingTitle')}
      description={t('settings.deviceKeyRotationPendingDesc')}
    >
      <div className="mt-3 space-y-2">
        {ids.map((id) => {
          const label = labelOf(id);
          const seen = formatDeviceLastSeen(getDeviceLastSeen(id), t, i18n.language);
          return (
            <div key={id} className="flex items-center gap-3">
              <div className="flex-1 min-w-0">
                <div className="text-sm font-medium text-fg truncate">{label}</div>
                <div className="text-xs text-fg-muted">
                  {seen ? t('settings.deviceLastSeen', { when: seen }) : t('settings.deviceKeyRotationNeverSeen')}
                </div>
              </div>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => onOpen(id)}
                aria-label={t('settings.deviceOpenAria', { device: label })}
              >
                {t('common.open')}
              </Button>
            </div>
          );
        })}
        <p className="text-xs text-fg-muted leading-relaxed">{t('settings.deviceKeyRotationRemoveHint')}</p>
      </div>
    </StatusCard>
  );
}
