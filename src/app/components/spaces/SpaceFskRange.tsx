import { useTranslation } from "@/i18n/react";
import { Lock } from "lucide-react";
import SelectField, { type SelectOption } from "@/app/components/SelectField";
import { SPACE_FSK_LEVELS, type SpaceFskLevel } from "@/app/auth/fsk";

/**
 * The row „ab … bis …" of a house's age rating (card 6 6.49). The closed fields
 * show the short level („FSK 18"), the lists write it out. 6994: each word
 * stays with its field; where the text is too large for both side by side,
 * „bis" takes the next line, so both fields stay whole inside the card.
 */
export default function SpaceFskRange({ from, to, floor, onFrom, onTo }: {
  from: SpaceFskLevel | null;
  to: SpaceFskLevel | null;
  /** 3400 (3400aj): below our floor the levels stand there, locked (0.1.32). */
  floor?: number;
  onFrom: (level: SpaceFskLevel) => void;
  onTo: (level: SpaceFskLevel) => void;
}) {
  const { t } = useTranslation();
  const option = (l: SpaceFskLevel): SelectOption<SpaceFskLevel> => ({
    value: l,
    label: l === 18 ? t("spaces.spaceFskLevel18Label") : `FSK ${l}`,
    fieldLabel: `FSK ${l}`,
  });
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex min-w-max flex-1 items-center gap-2">
        <span className="text-[11px] text-fg-muted shrink-0">{t("spaces.spaceFskFrom")}</span>
        <SelectField<SpaceFskLevel>
          value={from}
          onChange={onFrom}
          options={SPACE_FSK_LEVELS.map((l) => ({
            ...option(l),
            ...(floor !== undefined && l < floor ? { disabled: true, icon: <Lock size={12} aria-hidden="true" /> } : {}),
          }))}
          ariaLabel={t("spaces.spaceFskFromAria")}
          size="sm"
          className="flex-1"
        />
      </div>
      <div className="flex min-w-max flex-1 items-center gap-2">
        <span className="text-[11px] text-fg-muted shrink-0">{t("spaces.spaceFskTo")}</span>
        {/* „bis" offers only what is at or above „ab": the forbidden half is not
            there at all, so a gap cannot be drawn (S12). */}
        <SelectField<SpaceFskLevel>
          value={to}
          onChange={onTo}
          options={SPACE_FSK_LEVELS.filter((l) => from === null || l >= from).map(option)}
          ariaLabel={t("spaces.spaceFskToAria")}
          size="sm"
          className="flex-1"
        />
      </div>
    </div>
  );
}
