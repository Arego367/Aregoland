/**
 * Kochen „Von einem Foto" (0.1.106): the text read from a recipe photo
 * (`photo-text.ts`, 0.1.108) turned into name, ingredients and steps. Pure —
 * the building block reads, this file only understands a recipe.
 *
 * Recognised: headings „Zutaten" / „Zubereitung" (also „Anleitung", „So
 * geht's"); without them, lines that begin with an amount are ingredients and
 * what follows is preparation. An amount the engine read with low confidence
 * is listed in `uncertainIds` — the form marks it to be checked.
 */

import { newIngredientId } from "@/app/lib/recipes";
import { splitIngredientLine, type ImportedRecipe } from "@/app/lib/recipe-import";
import { PHOTO_TEXT_UNCERTAIN, type PhotoTextLine, type PhotoTextResult } from "@/app/lib/photo-text";

export interface PhotoRecipe extends ImportedRecipe {
  /** Ingredient ids whose amount was read uncertainly. */
  uncertainIds: string[];
}

const INGREDIENTS_HEAD = /^(zutaten|einkaufsliste|du brauchst|man braucht)\b/i;
const STEPS_HEAD = /^(zubereitung|anleitung|so geht'?s|so wird'?s gemacht|arbeitsschritte)\b/i;
const AMOUNT_START = /^(ca\.\s*)?[\d½¼¾⅓⅔⅛]/;
const LIST_MARK = /^[-•*·–]\s*/;
const STEP_NUMBER = /^\d{1,2}\s*[.)]\s+/;

function clean(line: string): string {
  return line.replace(LIST_MARK, "").trim();
}

/** The words that make up the amount of an ingredient line, by count. */
function amountWordCount(line: string): number {
  const { amount } = splitIngredientLine(line);
  return amount ? amount.split(/\s+/).length : 0;
}

function stepsFrom(lines: string[]): string[] {
  if (lines.length === 0) return [];
  // Numbered: a new step at every „1." / „2)".
  if (lines.some((l) => STEP_NUMBER.test(l))) {
    const out: string[] = [];
    for (const l of lines) {
      if (STEP_NUMBER.test(l) || out.length === 0) out.push(l.replace(STEP_NUMBER, ""));
      else out[out.length - 1] += ` ${l}`;
    }
    return out.map((s) => s.trim()).filter(Boolean);
  }
  // Running text: OCR wraps lines; a step is a sentence.
  return lines
    .map(clean)
    .join(" ")
    .split(/(?<=[.!])\s+(?=[A-ZÄÖÜ])/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function recipeFromPhotoText(result: PhotoTextResult): PhotoRecipe | null {
  const lines = result.lines.filter((l) => l.text.trim());
  if (lines.length === 0) return null;
  let name = "";
  const ingredientLines: PhotoTextLine[] = [];
  const stepLines: string[] = [];
  let part: "head" | "ingredients" | "steps" = "head";
  for (const line of lines) {
    const text = line.text.trim();
    if (INGREDIENTS_HEAD.test(text)) { part = "ingredients"; continue; }
    if (STEPS_HEAD.test(text)) { part = "steps"; continue; }
    const looksIngredient = AMOUNT_START.test(clean(text)) || LIST_MARK.test(text);
    if (part === "head") {
      if (!name && !looksIngredient) { name = text; continue; }
      part = looksIngredient ? "ingredients" : "steps";
    }
    if (part === "ingredients" && !looksIngredient && /[.!]$/.test(text) && text.length > 30) part = "steps";
    if (part === "ingredients") ingredientLines.push({ ...line, text: clean(text) });
    else stepLines.push(text);
  }
  const uncertainIds: string[] = [];
  const ingredients = ingredientLines.map((line) => {
    const { name: n, amount } = splitIngredientLine(line.text);
    const id = newIngredientId();
    const count = amountWordCount(line.text);
    const amountWords = line.words.slice(0, Math.max(count, amount ? 1 : 0));
    if (amount && amountWords.some((w) => w.confidence < PHOTO_TEXT_UNCERTAIN)) uncertainIds.push(id);
    return { id, name: n, ...(amount ? { amount } : {}) };
  });
  if (!name && ingredients.length === 0 && stepLines.length === 0) return null;
  return { name, ingredients, steps: stepsFrom(stepLines), uncertainIds };
}
