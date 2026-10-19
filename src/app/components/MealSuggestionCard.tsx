import { useEffect, useState } from "react";
import { Utensils } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import StatusCard from "./StatusCard";
import Button from "./Button";
import { showAppToast } from "@/app/lib/app-toast";
import { loadIdentity } from "@/app/auth/identity";
import { resolveKnownMemberName } from "@/app/lib/app-helpers";
import { MEAL_SUGGESTIONS_EVENT, decideMealSuggestion, openMealSuggestions, type MealSuggestion } from "@/app/lib/meal-suggestions";

/**
 * Shared meals that reached me (0.1.106, „Mahlzeiten teilen"): one card per
 * person at the top of Alltag — „Vorschlag von <Name>", the meals with their
 * times; „Übernehmen" lays them as blocks „Essen" every day, „Lassen" puts the
 * card away. Either answer goes to my other devices too.
 */
export default function MealSuggestionCards() {
  const [open, setOpen] = useState<MealSuggestion[]>(() => openMealSuggestions());
  useEffect(() => {
    const reload = () => setOpen(openMealSuggestions());
    window.addEventListener(MEAL_SUGGESTIONS_EVENT, reload);
    return () => window.removeEventListener(MEAL_SUGGESTIONS_EVENT, reload);
  }, []);
  if (open.length === 0) return null;
  return <>{open.map((s) => <MealSuggestionCard key={s.id} suggestion={s} />)}</>;
}

function MealSuggestionCard({ suggestion }: { suggestion: MealSuggestion }) {
  const { t } = useTranslation();
  const myId = loadIdentity()?.deviceId ?? "";
  const name = resolveKnownMemberName(suggestion.fromDeviceId, myId) ?? (suggestion.fromName || t("menschen.unknownLabel"));
  const meals = suggestion.meals.map((m) => t("cooking.mealShare.line", { name: m.name, from: m.from, to: m.to })).join(" · ");
  const decide = (decision: "taken" | "left") => {
    if (!decideMealSuggestion(suggestion.id, decision)) { showAppToast({ type: "danger", text: t("cooking.notSaved") }); return; }
    if (decision === "taken") showAppToast({ type: "success", text: t("cooking.mealShare.taken") });
  };
  return (
    <StatusCard
      tone="accent"
      icon={<Utensils size={20} aria-hidden="true" />}
      title={t("cooking.mealShare.from", { name })}
      description={t("cooking.mealShare.cardBody", { meals })}
      action={
        <div className="flex flex-col gap-2">
          <Button variant="primary" size="sm" onClick={() => decide("taken")}>{t("cooking.mealShare.take")}</Button>
          <Button variant="ghost" size="sm" onClick={() => decide("left")}>{t("cooking.mealShare.leave")}</Button>
        </div>
      }
    />
  );
}
