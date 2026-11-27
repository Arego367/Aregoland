import { useEffect, useState } from "react";
import { Check, ChevronLeft, ChevronRight, Sparkles } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "./AppHeader";
import Button from "./Button";
import NoticeBox from "./NoticeBox";
import type { Recipe } from "@/app/types";
import { scaleAmount, servingsOf } from "@/app/lib/cooking";
import { RecipeMediaRow, RecipeMediaTile, RecipeMediaViewer, StepMinutes, useShownRecipeMedia, type ShownRecipeMedia } from "./CookingParts";

interface WakeLockSentinelLike {
  release: () => Promise<void>;
}
type WakeLockNavigator = Navigator & { wakeLock?: { request: (type: "screen") => Promise<WakeLockSentinelLike> } };

/**
 * Keep the screen on while mounted. The browser drops the lock whenever the
 * page is hidden, so it is asked for again on every return. `false` = this
 * device cannot hold it (the notice says so instead of promising it).
 */
function useScreenStaysOn(): boolean {
  const [held, setHeld] = useState(() => typeof navigator !== "undefined" && !!(navigator as WakeLockNavigator).wakeLock);
  useEffect(() => {
    const api = (navigator as WakeLockNavigator).wakeLock;
    if (!api) return;
    let sentinel: WakeLockSentinelLike | null = null;
    let alive = true;
    const ask = () => {
      if (document.visibilityState !== "visible") return;
      api.request("screen").then(
        (s) => {
          if (!alive) { void s.release().catch(() => {}); return; }
          sentinel = s;
          setHeld(true);
        },
        () => { if (alive) setHeld(false); },
      );
    };
    ask();
    document.addEventListener("visibilitychange", ask);
    return () => {
      alive = false;
      document.removeEventListener("visibilitychange", ask);
      if (sentinel) void sentinel.release().catch(() => {});
    };
  }, []);
  return held;
}

interface CookingModeProps {
  recipe: Recipe;
  /** Persons chosen on the recipe page; the amounts scale to it (3968b). Missing = as stored. */
  persons?: number;
  onDone: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
}

/** „Jetzt kochen" (0.1.106): ingredients to tick off, one step large at a time. */
export default function CookingMode({ recipe, persons, onDone, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp }: CookingModeProps) {
  const { t } = useTranslation();
  const screenOn = useScreenStaysOn();
  const [ticked, setTicked] = useState<Set<string>>(() => new Set());
  const [step, setStep] = useState(0);
  const ingredients = recipe.ingredients ?? [];
  const steps = recipe.steps ?? [];
  const factor = persons ? persons / servingsOf(recipe) : 1;
  const at = Math.min(step, Math.max(0, steps.length - 1));
  const stepMedia = useShownRecipeMedia(recipe.stepDetails?.[at]?.media);
  const [viewing, setViewing] = useState<ShownRecipeMedia | null>(null);
  const [lead, ...rest] = stepMedia;

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans overflow-hidden">
      <AppHeader
        title={recipe.name}
        onBack={onDone}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />
      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} pb-6 ${SCREEN_BODY_TOP}`}>
        <div className="max-w-2xl mx-auto space-y-4">
          <NoticeBox tone={screenOn ? "accent" : "info"} icon={<Sparkles size={14} aria-hidden="true" />}>
            {screenOn ? t("cooking.cookScreenOn") : t("cooking.cookScreenNotHeld")}
          </NoticeBox>

          {ingredients.length > 0 && (
            <section className="space-y-1.5">
              <h2 className="text-xs font-semibold text-fg-muted">
                {t("cooking.cookReady", { done: ingredients.filter((i) => ticked.has(i.id)).length, count: ingredients.length })}
              </h2>
              <div className="rounded-2xl border border-line bg-surface px-2 divide-y divide-line">
                {ingredients.map((ing) => {
                  const on = ticked.has(ing.id);
                  return (
                    <button
                      key={ing.id}
                      type="button"
                      aria-pressed={on}
                      onClick={() => setTicked((cur) => {
                        const next = new Set(cur);
                        if (on) next.delete(ing.id);
                        else next.add(ing.id);
                        return next;
                      })}
                      className="w-full flex items-center gap-3 py-2.5 min-h-[44px] text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-lg"
                    >
                      <span className={`w-5 h-5 shrink-0 rounded-md border flex items-center justify-center ${on ? "bg-accent border-accent text-accent-fg" : "border-line-strong"}`} aria-hidden="true">
                        {on && <Check size={12} />}
                      </span>
                      <span className="flex-1 min-w-0 text-sm">
                        <span className={on ? "line-through text-fg-muted" : "text-fg"}>{ing.name}</span>
                        {ing.note && <span className="block text-xs text-fg-muted">{ing.note}</span>}
                      </span>
                      {ing.amount && <span className="text-sm text-fg-muted">{scaleAmount(ing.amount, factor)}</span>}
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {steps.length > 0 ? (
            <section className="space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold text-fg-muted">
                <h2 aria-live="polite">{t("cooking.cookStep", { n: at + 1, count: steps.length })}</h2>
                <StepMinutes minutes={recipe.stepDetails?.[at]?.minutes} className="inline-flex" />
              </div>
              <div className="rounded-2xl border border-line bg-surface p-4 min-h-[140px]">
                {lead && <RecipeMediaTile item={lead} className="block w-full h-44 rounded-xl mb-3" t={t} onOpen={() => setViewing(lead)} />}
                <p className="text-lg leading-relaxed text-fg">{steps[at]}</p>
                <RecipeMediaRow items={rest} tileClass="w-16 h-16 rounded-xl" className="mt-3" t={t} onOpen={setViewing} />
              </div>
              <div className="flex gap-2">
                <Button variant="secondary" disabled={at === 0} onClick={() => setStep(at - 1)}>
                  <ChevronLeft className="rtl-mirror" size={15} aria-hidden="true" />
                  {t("common.back")}
                </Button>
                {at < steps.length - 1 ? (
                  <Button className="flex-1" onClick={() => setStep(at + 1)}>
                    {t("cooking.cookNext")}
                    <ChevronRight className="rtl-mirror" size={15} aria-hidden="true" />
                  </Button>
                ) : (
                  <Button className="flex-1" onClick={onDone}>
                    <Check size={15} aria-hidden="true" />
                    {t("cooking.cookDone")}
                  </Button>
                )}
              </div>
            </section>
          ) : (
            <>
              <p className="text-sm text-fg-muted">{t("cooking.cookNoSteps")}</p>
              <Button block onClick={onDone}>{t("cooking.cookDone")}</Button>
            </>
          )}
        </div>
      </div>
      {viewing && <RecipeMediaViewer item={viewing} name={recipe.name} onClose={() => setViewing(null)} />}
    </div>
  );
}
