// 1487g: Shop im Haus — noch nicht gebaut (0.1.109). Ein Hinweis, dass er
// irgendwann kommt, darunter drei ausgedachte Beispiel-Angebote. Nichts davon
// reagiert: keine Eingabe, kein State, kein Speicher, kein Bezahlweg.

import { Clock, Gift, KeyRound, type LucideIcon } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import NoticeBox from "../NoticeBox";
import Badge from "../Badge";

const EXAMPLES: { icon: LucideIcon; key: string }[] = [
  { icon: Gift, key: "voucher10" },
  { icon: Gift, key: "voucher25" },
  { icon: KeyRound, key: "supporter" },
];

export default function ShopTab() {
  const { t } = useTranslation();
  return (
    <div className="space-y-4">
      <NoticeBox tone="info" icon={<Clock size={16} aria-hidden="true" />}>
        {t('spaces.shop.notice')}
      </NoticeBox>
      <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider">{t('spaces.shop.exampleLabel')}</h3>
      <div className="space-y-2">
        {EXAMPLES.map(({ icon: Icon, key }) => (
          <div key={key} className="bg-surface border border-line rounded-2xl p-4 flex items-center gap-4">
            <div className="w-12 h-12 rounded-xl bg-icon-green-soft text-icon-green flex items-center justify-center shrink-0">
              <Icon size={22} aria-hidden="true" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="text-sm font-bold text-fg">
                {t(`spaces.shop.${key}.title`)}
                <span className="ms-2 whitespace-nowrap align-middle"><Badge tone="neutral">{t('spaces.shop.exampleBadge')}</Badge></span>
              </div>
              <div className="text-[11px] text-fg-muted mt-0.5 leading-snug">{t(`spaces.shop.${key}.desc`)}</div>
            </div>
            <div className="text-sm font-bold text-fg shrink-0">{t(`spaces.shop.${key}.price`)}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
