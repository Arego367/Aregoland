// 2955bx / 3006a — the corner markers of a Menschen row are announced to
// screen readers.
//
// An `aria-label` on a span WITHOUT a role is not exposed: a screen reader
// never said „Haus“ (room marker), „Stumm“ (muted room), the missed call or
// the unread count. Since 2955bx the count Badge carries role="img" when it
// has a label, and the three corner markers in MenschenScreen carry
// role="img" next to their aria-label.
//
// HOLDS:
//   B1  Badge form="count" with a label renders role="img" + aria-label (real render)
//   B2  without a label it renders no role (no nameless image)
//   B3  count 0 renders nothing
//   M1  MenschenScreen: room marker, muted marker and missed-call marker each
//       carry role="img" and an aria-label
//   M2  the unread count Badge is handed an ariaLabel (so B1 applies)
//
// Run:  npx tsx tests/row-markers-announced.smoke.mjs

import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { parse, findAll, ts } from "./harness/source-reader.mjs";

const { default: Badge } = await import("../src/app/components/Badge.tsx");

let passed = 0;
let failed = 0;
const ok = (cond, label) => {
  if (cond) { passed++; console.log(`  ok  ${label}`); }
  else { failed++; console.error(`  XX  ${label}`); }
};

// B1–B3 — the real component.
const render = (props) => renderToStaticMarkup(React.createElement(Badge, props));
const labelled = render({ form: "count", count: 3, ariaLabel: "3 ungelesen" });
ok(/role="img"/.test(labelled) && /aria-label="3 ungelesen"/.test(labelled), "B1 labelled count → role=img with its name");
ok(/>3</.test(labelled), "B1b and still shows the number");
const capped = render({ form: "count", count: 120, ariaLabel: "120 ungelesen" });
ok(/role="img"/.test(capped) && /aria-label="120 ungelesen"/.test(capped) && />99\+</.test(capped),
  "B1c a capped count („99+“) is read by its full label");
const bare = render({ form: "count", count: 3, ariaLabel: "" });
ok(!/role=/.test(bare), "B2 no label → no role");
ok(render({ form: "count", count: 0, ariaLabel: "0" }) === "", "B3 count 0 → nothing");

// M1–M2 — the markers in MenschenScreen, read through the parser.
const sf = parse("src/app/components/MenschenScreen.tsx");
const opening = (n) => (ts.isJsxElement(n) ? n.openingElement : ts.isJsxSelfClosingElement(n) ? n : null);
const attr = (o, name) => o.attributes.properties.find((a) => ts.isJsxAttribute(a) && a.name.getText(sf) === name);
const elementsLabelled = (key) => findAll(sf, (n) => {
  const o = opening(n);
  if (!o) return false;
  const a = attr(o, "aria-label");
  return !!a && (a.initializer?.getText(sf) ?? "").includes(key);
}).map(opening);
for (const [key, what] of [["menschen.roomMarker", "room marker"], ["menschen.roomMuted", "muted marker"], ["menschen.missedCallBadge", "missed-call marker"]]) {
  const els = elementsLabelled(key);
  const allImg = els.length > 0 && els.every((o) => attr(o, "role")?.initializer?.getText(sf) === '"img"');
  ok(allImg, `M1 ${what}: role="img" beside its aria-label`);
}
const countBadges = findAll(sf, (n) => {
  const o = opening(n);
  return !!o && o.tagName.getText(sf) === "Badge" && attr(o, "form")?.initializer?.getText(sf) === '"count"';
}).map(opening);
const labelOf = (o) => attr(o, "ariaLabel")?.initializer?.getText(sf) ?? "";
ok(countBadges.some((o) => labelOf(o).includes("menschen.unseenBadge")), "M2a the unread count Badge is handed its label");
ok(countBadges.length > 0 && countBadges.every((o) => /\bt\(/.test(labelOf(o))), "M2b every count Badge on the screen has a translated label");

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
