// 2955cb / 3006a / 4936n — while the full page „Kontakt hinzufügen“ covers
// the page it was opened from, the page under it is out of reach.
//
// Since 4936n „Kontakt hinzufügen" is opened from Einstellungen › Menschen
// (MenschenSettingsTab), no longer from the Menschen profile menu; the
// wrapper moved with it. AddContactScreen opens as a full page. Before 2955cb the
// list under it stayed in the tab order and in the screen-reader tree: Tab
// walked into rows nobody could see, a screen reader read the hidden list.
// Since 2955cb the whole screen body sits in a `display: contents` wrapper
// that is `inert` and `aria-hidden` while `addContactOpen` is true (same
// pattern as LockShield).
//
// Read from MenschenSettingsTab.tsx through the TypeScript parser; the wrapper's
// attribute expressions are run (harness level 3) for both states.
//
// HOLDS:
//   C1  the wrapper exists and keeps the layout (`display: contents`)
//   C2  addContactOpen → aria-hidden true and an `inert` attribute; closed →
//       neither (aria-hidden undefined, not "false"; no inert key)
//   C3  it wraps the header and the page body with the opening button
//   C4  AddContactScreen itself stands OUTSIDE it — the page that covers
//       must not be inert
//
// Run:  npx tsx tests/menschen-covered-inert.smoke.mjs

import { parse, findAll, ts, drive } from "./harness/source-reader.mjs";

let passed = 0;
let failed = 0;
const ok = (cond, label) => {
  if (cond) { passed++; console.log(`  ok  ${label}`); }
  else { failed++; console.error(`  XX  ${label}`); }
};

const sf = parse("src/app/components/settings/MenschenSettingsTab.tsx");
const attrs = (el) => (ts.isJsxElement(el) ? el.openingElement : el).attributes.properties;
const tagName = (el) => (ts.isJsxElement(el) ? el.openingElement : el).tagName.getText(sf);

const wrapper = findAll(sf, (n) => ts.isJsxElement(n) && tagName(n) === "div"
  && attrs(n).some((a) => ts.isJsxAttribute(a) && a.name.getText(sf) === "style"
    && /display:\s*"contents"/.test(a.initializer?.getText(sf) ?? "")))[0];
ok(!!wrapper, "C1 a display: contents wrapper exists");

const attrExpr = (name) => {
  const a = wrapper && attrs(wrapper).find((x) => ts.isJsxAttribute(x) && x.name.getText(sf) === name);
  return a?.initializer && ts.isJsxExpression(a.initializer) ? a.initializer.expression.getText(sf) : "";
};
const spreads = wrapper ? attrs(wrapper).filter((x) => ts.isJsxSpreadAttribute(x)).map((x) => x.expression.getText(sf)) : [];

/** The wrapper's effective props for one state of `addContactOpen`. */
const propsAt = (addContactOpen) => {
  const out = {};
  const aria = attrExpr("aria-hidden");
  if (aria) out["aria-hidden"] = drive(aria, { addContactOpen }, { strict: true }).value;
  for (const s of spreads) Object.assign(out, drive(s, { addContactOpen }, { strict: true }).value ?? {});
  return out;
};
const open = propsAt(true);
const closed = propsAt(false);
ok(open["aria-hidden"] === true, "C2a covered: aria-hidden");
ok("inert" in open, "C2b covered: inert");
ok(closed["aria-hidden"] === undefined, "C2c open screen: no aria-hidden (not even \"false\")");
ok(!("inert" in closed), "C2d open screen: not inert");

const inside = (name) => !!wrapper && findAll(wrapper, (n) => (ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n)) && tagName(n) === name).length > 0;
ok(inside("AppHeader"), "C3a the header is inside the wrapper");
ok(inside("Button"), "C3b the page body (its „Kontakt hinzufügen“ button) is inside the wrapper");
const addContact = findAll(sf, (n) => (ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n)) && tagName(n) === "AddContactScreen");
ok(addContact.length === 1 && !inside("AddContactScreen"), "C4a AddContactScreen stands outside the wrapper");

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
