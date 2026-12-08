// Task 6050o — „Zurück" from a recipe goes exactly one step back.
//
// A recipe entered from outside Kochen (`initialRecipeId`: a meal in Alltag,
// a notice) went back to the recipe list the person never saw. Now its back
// leaves Kochen (onBack); a recipe opened from the list goes back to the list.
// Source guard on CookingScreen.tsx:
//   • the entry is remembered from `initialRecipeId`;
//   • the recipe page's back leaves Kochen for exactly that recipe;
//   • opening a recipe from the list forgets the entry.
//
// Läuft als:  node tests/cooking-back.smoke.mjs

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const src = readFileSync(resolve(ROOT, "src/app/components/CookingScreen.tsx"), "utf8");
let failed = 0;
const ok = (cond, label) => { if (cond) console.log(`ok   ${label}`); else { failed++; console.error(`FAIL ${label}`); } };

ok(/const enteredRecipeRef = useRef<string \| null>\(initialRecipeId \?\? null\);/.test(src), "the recipe entered from outside is remembered");
const page = src.slice(src.indexOf("const recipeNode"), src.indexOf("const recipeNode") + 1200);
ok(/if \(enteredRecipeRef\.current === opened\.id\) \{ enteredRecipeRef\.current = null; onBack\(\); \}/.test(page), "its back leaves Kochen");
const item = src.slice(src.indexOf("const item = (r: Recipe)"), src.indexOf("const item = (r: Recipe)") + 600);
ok(/enteredRecipeRef\.current = null;/.test(item), "a recipe opened from the list goes back to the list");

if (failed) { console.error(`${failed} failed`); process.exit(1); }
console.log("cooking-back: all ok");
