/**
 * „Regeln für Wünsche" — the founder sets the house's Wünsche rules (2702,
 * sheet `Designer/In-Bau/Wuensche-Hausbesitzer-2702.html`; card 6.135).
 *
 * Categories (add, remove), points for Spam and Beleidigung, how long a point
 * counts, the ladder „ab N Punkten → Dauer" with „+ Stufe" and ✕, „Hausverbot
 * vorschlagen ab", and „Zurücksetzen" once anything differs from Aregoland's
 * defaults. Every change is written right away as the founder's signed rules
 * record (`setWishRules`); the controls only offer values that keep the steps
 * from overtaking each other, so no invalid set is ever proposed.
 */
import { useMemo, useState } from "react";
import { Plus, X } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import Button from "@/app/components/Button";
import NumberField from "@/app/components/NumberField";
import SelectField from "@/app/components/SelectField";
import TextField from "@/app/components/TextField";
import LiveRegion from "@/app/components/LiveRegion";
import { useWishesVersion } from "@/app/hooks/use-space-wishes";
import { readWishRules, setWishRules } from "@/app/lib/space-wishes";
import { WISH_RULE_DEFAULTS, WISH_RULE_LIMITS, sameWishRules, wishRulesAreValid, type WishRuleValues } from "@/app/lib/space-wishes-rules";

/**
 * A number of the rules: visible label beside the field (0.1.31), the value
 * is written when the field is left — not on every keystroke, or typing „90"
 * would first write a 9.
 */
function RuleNumber({ label, ariaLabel, value, min, max, unit, onCommit, className }: {
  /** Visible label; absent inside a ladder row, which carries its own words. */
  label?: string; ariaLabel: string; value: number | null; min: number; max: number; unit?: string;
  onCommit: (v: number) => void; className?: string;
}) {
  const [draft, setDraft] = useState<number | null>(value);
  const [seen, setSeen] = useState(value);
  if (seen !== value) { setSeen(value); setDraft(value); }
  const field = (
    <NumberField className={unit ? "w-40 shrink-0" : "w-20 shrink-0"} ariaLabel={ariaLabel} value={draft} min={min} max={max} unit={unit}
      onChange={setDraft}
      onBlur={() => {
        if (draft !== null && draft >= min && draft <= max && draft !== value) onCommit(draft);
        else setDraft(value);
      }} />
  );
  if (!label) return field;
  return (
    <label className={`flex min-h-[44px] items-center justify-between gap-3 ${className ?? ""}`}>
      <span className="text-sm text-fg">{label}</span>
      {field}
    </label>
  );
}

/** Lock durations offered for a step, in days. */
const DURATIONS = [1, 2, 3, 7, 14, 30, 60, 90, 180, 365];

export default function WishRulesSection({ spaceId }: { spaceId: string }) {
  const { t } = useTranslation();
  const version = useWishesVersion(spaceId);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `version` is the change signal of the store
  const rules = useMemo(() => readWishRules(spaceId), [spaceId, version]);
  const [newCat, setNewCat] = useState("");
  const [status, setStatus] = useState("");

  const save = (next: WishRuleValues) => {
    if (!wishRulesAreValid(next)) return;
    void setWishRules(spaceId, next).then((r) => setStatus(r.ok ? t("spaces.wishes.rulesSaved") : t("spaces.wishes.errorFailed")));
  };
  const differs = !sameWishRules(rules, WISH_RULE_DEFAULTS);
  const catTaken = rules.categories.some((c) => c.toLocaleLowerCase("de") === newCat.trim().toLocaleLowerCase("de"));
  const ladder = rules.ladder;

  return (
    <div className="space-y-4">
      <LiveRegion tone="polite">{status}</LiveRegion>
      <p className="text-[11px] text-fg-muted">{t("spaces.wishes.rulesFounderOnly")}</p>

      <section className="space-y-2" aria-label={t("spaces.wishes.rulesCategories")}>
        <h4 className="text-[10px] uppercase tracking-wider text-fg-muted font-bold">{t("spaces.wishes.rulesCategories")}</h4>
        <ul className="bg-background border border-line rounded-xl divide-y divide-line">
          {rules.categories.map((c, i) => (
            <li key={c} className="flex min-h-[44px] items-center justify-between gap-2 px-3">
              <span className="text-sm text-fg">{c}</span>
              {rules.categories.length > 1 && (
                <Button variant="ghost" size="sm" aria-label={t("spaces.wishes.rulesRemoveCategory", { name: c })}
                  onClick={() => save({ ...rules, categories: rules.categories.filter((_, j) => j !== i) })}>
                  {t("spaces.wishes.rulesRemove")}
                </Button>
              )}
            </li>
          ))}
        </ul>
        <div className="flex items-end gap-2">
          <TextField className="flex-1" value={newCat} onChange={setNewCat} label={t("spaces.wishes.rulesNewCategory")}
            maxLength={WISH_RULE_LIMITS.maxCategoryLength} size="sm" />
          <Button variant="secondary" disabled={!newCat.trim() || catTaken || rules.categories.length >= WISH_RULE_LIMITS.maxCategories}
            onClick={() => { save({ ...rules, categories: [...rules.categories, newCat.trim()] }); setNewCat(""); }}>
            {t("spaces.wishes.add")}
          </Button>
        </div>
        <p className="text-[10px] text-fg-muted">{t("spaces.wishes.rulesCategoriesHint")}</p>
      </section>

      <section className="space-y-2" aria-label={t("spaces.wishes.rulesPoints")}>
        <h4 className="text-[10px] uppercase tracking-wider text-fg-muted font-bold">{t("spaces.wishes.rulesPoints")}</h4>
        <RuleNumber label={t("spaces.wishes.offence_spam")} ariaLabel={t("spaces.wishes.rulesPointsFor", { what: t("spaces.wishes.offence_spam") })} value={rules.spamPoints} min={0} max={WISH_RULE_LIMITS.maxPointsPerReport}
          onCommit={(v) => save({ ...rules, spamPoints: v })} />
        <RuleNumber label={t("spaces.wishes.offence_insult")} ariaLabel={t("spaces.wishes.rulesPointsFor", { what: t("spaces.wishes.offence_insult") })} value={rules.insultPoints} min={0} max={WISH_RULE_LIMITS.maxPointsPerReport}
          onCommit={(v) => save({ ...rules, insultPoints: v })} />
        <RuleNumber label={t("spaces.wishes.rulesWindow")} ariaLabel={t("spaces.wishes.rulesWindow")} unit={t("spaces.wishes.rulesDaysUnit")} value={rules.windowDays} min={1} max={WISH_RULE_LIMITS.maxWindowDays}
          onCommit={(v) => save({ ...rules, windowDays: v })} />
      </section>

      <section className="space-y-2" aria-label={t("spaces.wishes.rulesLadder")}>
        <h4 className="text-[10px] uppercase tracking-wider text-fg-muted font-bold">{t("spaces.wishes.rulesLadder")}</h4>
        {ladder.map((s, i) => {
          const lo = i > 0 ? ladder[i - 1].from + 1 : 1;
          const hi = i < ladder.length - 1 ? ladder[i + 1].from - 1 : WISH_RULE_LIMITS.maxThreshold;
          const dLo = i > 0 ? ladder[i - 1].days : 1;
          const dHi = i < ladder.length - 1 ? ladder[i + 1].days : WISH_RULE_LIMITS.maxLockDays;
          const options = [...new Set([...DURATIONS, s.days])].filter((d) => d >= dLo && d <= dHi).sort((a, b) => a - b);
          const put = (step: { from: number; days: number }) => save({ ...rules, ladder: ladder.map((x, j) => (j === i ? step : x)) });
          return (
            <div key={i} className="flex items-center gap-2 rounded-xl border border-line bg-background p-2">
              <RuleNumber ariaLabel={t("spaces.wishes.rulesStepFrom", { n: i + 1 })} value={s.from} min={lo} max={hi}
                onCommit={(v) => put({ ...s, from: v })} />
              <span className="shrink-0 text-sm text-fg">{t("spaces.wishes.rulesPointsArrow")}</span>
              <SelectField className="flex-1 min-w-0" ariaLabel={t("spaces.wishes.rulesStepDays", { n: i + 1 })} value={s.days}
                options={options.map((d) => ({ value: d, label: t("spaces.wishes.rulesDays", { count: d }) }))}
                onChange={(d) => put({ ...s, days: d })} />
              {ladder.length > 1 && (
                <Button variant="ghost" size="icon" aria-label={t("spaces.wishes.rulesRemoveStep", { n: i + 1 })}
                  onClick={() => save({ ...rules, ladder: ladder.filter((_, j) => j !== i) })}>
                  <X size={16} aria-hidden="true" />
                </Button>
              )}
            </div>
          );
        })}
        <Button variant="secondary" block disabled={ladder.length >= WISH_RULE_LIMITS.maxSteps} onClick={() => {
          const last = ladder[ladder.length - 1];
          const days = last ? (DURATIONS.find((d) => d > last.days) ?? last.days) : 1;
          save({ ...rules, ladder: [...ladder, { from: last ? last.from + 2 : 2, days }] });
        }}>
          <Plus size={16} aria-hidden="true" /> {t("spaces.wishes.rulesAddStep")}
        </Button>
        <p className="text-[10px] text-fg-muted">{t("spaces.wishes.rulesLadderHint")}</p>
      </section>

      <RuleNumber label={t("spaces.wishes.rulesBan")} ariaLabel={t("spaces.wishes.rulesBan")} unit={t("spaces.wishes.rulesPointsUnit")}
        value={rules.banSuggestAt} min={1} max={WISH_RULE_LIMITS.maxThreshold}
        onCommit={(v) => save({ ...rules, banSuggestAt: v })} />

      <div className="rounded-xl border border-line bg-background p-3 space-y-1">
        {differs ? (
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-fg-muted">{t("spaces.wishes.rulesDiffers")}</span>
            <Button variant="ghost" size="sm" onClick={() => save({ ...WISH_RULE_DEFAULTS, ladder: WISH_RULE_DEFAULTS.ladder.map((s) => ({ ...s })), categories: [...WISH_RULE_DEFAULTS.categories] })}>
              {t("spaces.wishes.rulesReset")}
            </Button>
          </div>
        ) : (
          <p className="text-[11px] text-fg-muted">{t("spaces.wishes.rulesStandard")}</p>
        )}
        <p className="text-[11px] text-fg-muted">{t("spaces.wishes.rulesNewLocksOnly")}</p>
      </div>
    </div>
  );
}
