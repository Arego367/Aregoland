/**
 * An ingredient line into amount and name (Kochen, 0.1.106) — shared by the
 * recipe import (`recipe-import.ts`) and the recipe from a photo
 * (`recipe-from-text.ts`): „500 g Hackfleisch" → amount „500 g", name
 * „Hackfleisch"; „Salz, Pfeffer" stays a name.
 *
 * Since 4460g the rules are card 14's part `text` in the core
 * (`core/src/cards/cooking/text.rs`); this file is the adapter.
 */
import { cookingAsk } from "@/app/lib/core/cooking-core";

export function splitIngredientLine(line: string): { name: string; amount?: string } {
  return JSON.parse(cookingAsk<string>("text", { q: "split", line: JSON.stringify(line) })) as { name: string; amount?: string };
}
