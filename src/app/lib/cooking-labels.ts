import type { TFunction } from "@/i18n/lookup";
import { appLocale } from "@/app/lib/clock-format";
import { todayIso } from "@/app/lib/shopping-list";
import type { AllergenKey } from "@/app/lib/allergens";
import type { CookingFilter, CookingMeal, CookingSettings, CookingSort } from "@/app/lib/cooking-settings";

/**
 * Kochen (0.1.106): the names of meals, sorts, filters and allergens in the
 * app's language. Factory entries read from `cooking.*`; renamed ones carry
 * their own name.
 */

export function mealName(meal: CookingMeal, t: TFunction): string {
  return meal.name ?? (meal.factory ? t(`cooking.meal.${meal.factory}`) : "");
}

export function sortName(sort: CookingSort, t: TFunction): string {
  return sort.name ?? (sort.factory ? t(`cooking.sort.${sort.factory}`) : "");
}

export function filterName(filter: CookingFilter | null, t: TFunction): string {
  if (!filter) return t("cooking.filterAll");
  return filter.name ?? (filter.factory ? t(`cooking.filterFactory.${filter.factory}`) : "");
}

export function allergenName(key: AllergenKey, t: TFunction): string {
  return t(`cooking.allergen.${key}`);
}

/** The plain summary of a filter: „Frühstück · Schnell · ohne Nüsse". */
export function filterSummary(filter: CookingFilter | null, settings: CookingSettings, t: TFunction): string {
  if (!filter) return t("cooking.filterAllSummary");
  const parts: string[] = [];
  const meals = filter.meals.map((id) => settings.meals.find((m) => m.id === id)).filter((m): m is CookingMeal => !!m);
  if (meals.length) parts.push(meals.map((m) => mealName(m, t)).join(t("cooking.or")));
  const sorts = filter.sorts.map((id) => settings.sorts.find((s) => s.id === id)).filter((s): s is CookingSort => !!s);
  if (sorts.length) parts.push(sorts.map((s) => sortName(s, t)).join(t("cooking.and")));
  if (filter.favoritesOnly) parts.push(t("cooking.summaryFavorites"));
  if (filter.origin === "own") parts.push(t("cooking.summaryOwn"));
  if (filter.origin === "net") parts.push(t("cooking.summaryNet"));
  if (filter.withoutMyAllergens) {
    parts.push(settings.allergens.length
      ? t("cooking.summaryWithout", { list: settings.allergens.map((a) => allergenName(a, t)).join(", ") })
      : t("cooking.summaryWithoutAllergens"));
  }
  return parts.length ? parts.join(" · ") : t("cooking.summaryNothing");
}

/** „Mo, 12." in the app's language; „Heute" for today when `withToday`. */
export function dayLabel(iso: string, t: TFunction, withToday = true): string {
  if (withToday && iso === todayIso()) return t("cooking.today");
  const [y, m, d] = iso.split("-").map(Number);
  const date = new Date(y, m - 1, d);
  const wd = new Intl.DateTimeFormat(appLocale(), { weekday: "short" }).format(date).replace(/\.$/, "");
  return `${wd}, ${d}.`;
}
