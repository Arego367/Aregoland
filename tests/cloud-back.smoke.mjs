// Task 6050l — „Zurück" out of a page of the Wolke goes exactly one step back.
//
//   • a page opened from the folders → the folders
//   • a page entered from outside (Mein Konto › Geräte, a toast, a Nest
//     notice) → leaves the Wolke to the screen before
//   • „Hinzufügen" → „Gerät verbinden" (Geräte) → a Nest page: back, back, back
//     = Geräte, Hinzufügen, the folders
//   • CloudScreen wires every page's back through subBack and every page
//     opened from another page through openSubFrom (source guard)
//
// Läuft als:  npx tsx tests/cloud-back.smoke.mjs

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { cloudSubBack } from "../src/app/lib/screen-trail.ts";

let failed = 0;
const eq = (name, got, want) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) console.log(`ok   ${name}`); else { failed++; console.error(`FAIL ${name}: ${g} != ${w}`); }
};

eq("from the folders → the folders", cloudSubBack([], false).to, "folders");
eq("entered from outside → leave the Wolke", cloudSubBack([], true).to, "outside");
{
  let from = ["add", "devices"];
  const went = [];
  for (let i = 0; i < 4; i++) {
    const s = cloudSubBack(from, false);
    went.push(s.to);
    from = s.rest;
    if (s.to === "folders" || s.to === "outside") break;
  }
  eq("Hinzufügen → Geräte → Nest: back, back, back", went.join(">"), "devices>add>folders");
}
{
  // Mein Konto › Geräte (outside) → a Nest page: back = Geräte, then out.
  const a = cloudSubBack(["devices"], true);
  const b = cloudSubBack(a.rest, true);
  eq("outside → Geräte → Nest: back, back", `${a.to}>${b.to}`, "devices>outside");
}

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const src = readFileSync(resolve(ROOT, "src/app/components/CloudScreen.tsx"), "utf8");
const nodeBack = (marker) => {
  const at = src.indexOf(marker);
  const slice = at >= 0 ? src.slice(at, at + 1500) : "";
  return (slice.match(/onBack=\{[^\n]*/) ?? [""])[0];
};
for (const [label, marker] of [["this phone", "const phoneNode"], ["Geräte", "const homeNode"], ["Nest page", "const nestPageNode"], ["Nest hinzufügen", "const pairNode"], ["Hinzufügen", "const addNode"]]) {
  eq(`${label}: back goes through subBack`, /subBack\(/.test(nodeBack(marker)), true);
}
eq("Geräte → Nest page opens from Geräte", /onOpenNest=\{\(url\) => openSubFrom\("devices"/.test(src), true);
eq("Hinzufügen → Nest hinzufügen opens from Hinzufügen", /onAddNest=\{\(\) => openSubFrom\("add"/.test(src), true);
eq("Hinzufügen → Gerät verbinden opens from Hinzufügen", /onConnectDevice=\{\(\) => openSubFrom\("add"/.test(src), true);
eq("every way in from outside marks the page", (src.match(/enteredDirectRef\.current = true/g) ?? []).length, 3);

if (failed) { console.error(`${failed} failed`); process.exit(1); }
console.log("cloud-back: all ok");
