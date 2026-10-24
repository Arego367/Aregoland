// App-weite Sprach-Liste (Code + nativer Name + Flagge). Einzige Quelle der
// Wahrheit — genutzt vom App-Sprache-Dropdown (AppSettingsTab) und von der
// Verwalter-Sprach-Auswahl fürs Kinderkonto (FamilyTab, Aufgabe 80).
// Die Codes müssen mit den in `src/i18n/i18n.ts` registrierten `resources`
// übereinstimmen.
//
// 3642bg: the list lives in the core (card 0, `core/src/cards/app/settings.rs`,
// LANGUAGES), so the native apps offer the same languages. The exports below
// fill themselves from it on first touch — nothing here may call the core
// while modules load (card 0.134).
import { queryCard, CoreCard } from "@/app/lib/core/app-core";
import { filledOnTouch } from "@/app/lib/core/lazy-table";

export interface LanguageOption {
  code: string;
  name: string;
  flag: string;
}

function settingsAsk<T>(question: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.App, { settings: question });
}

export const LANGUAGES: LanguageOption[] = filledOnTouch([] as LanguageOption[], (t) => {
  t.push(...(JSON.parse(settingsAsk<string>({ q: "languages" })) as LanguageOption[]));
});

export const LANGUAGE_CODES: Set<string> = filledOnTouch(new Set<string>(), (t) => {
  for (const l of LANGUAGES) t.add(l.code);
});

export function languageName(code: string): string {
  return settingsAsk<string>({ q: "languageName", code });
}
