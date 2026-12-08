// Guard (6050q): a house opened from outside (deep link: calendar task, notice,
// house link) goes back to where the person came from — not into a house list
// they never saw (Vision 1B.2A.3V.4A: back leads exactly one step).
// Source check on SpacesScreen.tsx: the deep link marks the house as entered
// directly, opening it from the list clears the mark, and both backs (house
// head and the deep-linked channel's head) leave the screen with onBack.
import { readFileSync } from "node:fs";

const src = readFileSync(new URL("../src/app/components/SpacesScreen.tsx", import.meta.url), "utf8");
let failed = 0;
function check(label, ok) {
  if (ok) console.log("  ok  " + label);
  else { console.log("  FAIL " + label); failed++; }
}

check("deep link marks the house as entered directly",
  /enteredHouseRef\.current = \{ spaceId: target\.id, tab: deepLink\.tab \?\? "overview", channelId: deepLink\.channelId \?\? null \}/.test(src));
check("opening a house from the list clears the mark",
  /fromList\(\(\) => \{ enteredHouseRef\.current = null; setSelectedSpace\(space\)/.test(src));
check("showing the list clears the mark",
  /if \(view === "list"\) enteredHouseRef\.current = null;/.test(src));
check("house head back leaves the screen when entered directly",
  /\(tab === entered\.tab \|\| tab === "overview"\)\) \{[\s\S]{0,200}?enteredHouseRef\.current = null;\s*onBack\(\);\s*return;/.test(src));
check("deep-linked channel back leaves the screen",
  /entered\.channelId === chOpen\.id\) \{\s*enteredHouseRef\.current = null;\s*onBack\(\);/.test(src));

if (failed) { console.log(`house-back: ${failed} failed`); process.exit(1); }
console.log("house-back: all ok");
