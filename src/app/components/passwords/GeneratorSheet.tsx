import { useState } from "react";
import { RefreshCw, X } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import { BottomSheet, DialogTitle } from "../ui/AppDialog";
import Button from "../Button";
import LongValue from "../LongValue";
import NumberField from "../NumberField";
import SettingRow from "../SettingRow";
import InlineError from "../InlineError";
import {
  GENERATOR_DEFAULTS,
  GENERATOR_MAX,
  GENERATOR_MIN,
  generatePassword,
  type GeneratorOptions,
} from "@/app/lib/passwords/generator";

/**
 * „Passwort würfeln" (`Tresor-597.html` 4): the new value in 0.1.98 (`plain`),
 * the length as a NumberField (8–128, ab Werk 20), the character sets as
 * SettingRows. All sets off is a refusal at the place, and „Übernehmen" is
 * locked then.
 */
export default function GeneratorSheet({
  open,
  onClose,
  onTake,
}: {
  open: boolean;
  onClose: () => void;
  onTake: (password: string) => void;
}) {
  const { t } = useTranslation();
  const [opts, setOpts] = useState<GeneratorOptions>(GENERATOR_DEFAULTS);
  const [lengthText, setLengthText] = useState<number | null>(GENERATOR_DEFAULTS.length);
  const [value, setValue] = useState<string | null>(() => generatePassword(GENERATOR_DEFAULTS));

  const noSet = !(opts.lower || opts.upper || opts.digits || opts.symbols);

  const change = (patch: Partial<GeneratorOptions>) => {
    const next = { ...opts, ...patch };
    setOpts(next);
    setValue(generatePassword(next));
  };

  const setLength = (n: number | null) => {
    setLengthText(n);
    if (n !== null && n >= GENERATOR_MIN && n <= GENERATOR_MAX) change({ length: n });
  };

  return (
    <BottomSheet open={open} onClose={onClose} className="max-w-lg mx-auto">
      <div className="p-6 pt-2 space-y-4">
        <div className="flex items-center justify-between">
          <DialogTitle className="text-lg font-bold">{t("passwords.generatorTitle")}</DialogTitle>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label={t("common.close")}>
            <X size={20} aria-hidden="true" />
          </Button>
        </div>
        {value && !noSet ? (
          <LongValue form="plain" label={t("passwords.generatorValue")} value={value} />
        ) : (
          <LongValue form="plain" label={t("passwords.generatorValue")} value="—" />
        )}
        <div>
          <label className="block text-xs font-medium text-fg-muted mb-1.5" htmlFor="pw-gen-length">
            {t("passwords.generatorLength")}
          </label>
          <NumberField
            id="pw-gen-length"
            value={lengthText}
            onChange={setLength}
            min={GENERATOR_MIN}
            max={GENERATOR_MAX}
            unit={t("passwords.generatorLengthUnit")}
            ariaLabel={t("passwords.generatorLength")}
            className="max-w-[12rem]"
          />
        </div>
        <div className="space-y-1">
          <SettingRow title={t("passwords.generatorUpper")} description="A–Z" checked={opts.upper} onChange={(v) => change({ upper: v })} />
          <SettingRow title={t("passwords.generatorLower")} description="a–z" checked={opts.lower} onChange={(v) => change({ lower: v })} />
          <SettingRow title={t("passwords.generatorDigits")} description="0–9" checked={opts.digits} onChange={(v) => change({ digits: v })} />
          <SettingRow title={t("passwords.generatorSymbols")} description="! # $ % & * + - = ? @ _" checked={opts.symbols} onChange={(v) => change({ symbols: v })} />
          <SettingRow
            title={t("passwords.generatorAmbiguous")}
            description={t("passwords.generatorAmbiguousHint")}
            checked={opts.avoidAmbiguous}
            onChange={(v) => change({ avoidAmbiguous: v })}
          />
        </div>
        <InlineError>{noSet ? t("passwords.generatorNoSet") : null}</InlineError>
        <div className="flex gap-3">
          <Button variant="secondary" className="flex-1" disabled={noSet} onClick={() => setValue(generatePassword(opts))}>
            <RefreshCw size={15} aria-hidden="true" />
            {t("passwords.generatorAgain")}
          </Button>
          <Button
            className="flex-1"
            disabled={noSet || !value}
            onClick={() => {
              if (value) onTake(value);
            }}
          >
            {t("passwords.generatorTake")}
          </Button>
        </div>
      </div>
    </BottomSheet>
  );
}
