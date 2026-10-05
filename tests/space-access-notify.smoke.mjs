// Aufgabe 187l — Unit-Tests für die Empfänger-seitige Rollen-/Sichtbarkeits-
// Benachrichtigung (computeAccessChangeNotices).
//
// Deckt die Fälle ab, die Aras' Wunsch („bei jeder Änderung sofort benachrichtigt,
// du siehst jetzt Raum X über Rolle Y") und die Audit-Vorgaben treffen:
//   • Rolle bekommen → Raum über diese Rolle sichtbar (mit Rollen-Attribution)
//   • Rolle bekommen ohne Raum-Wirkung → reiner Rollen-Hinweis
//   • Rolle verloren → Raum nicht mehr sichtbar
//   • Personen-Maske (memberIds) öffnet Raum → Hinweis ohne Rolle
//   • Erst-Sync (kein alter Stand) → kein Spam
//   • brandneuer Raum → keine „jetzt sichtbar"-Meldung (Raum-Erstellung ≠ Wechsel)
//
// Läuft als:  npx tsx tests/space-access-notify.smoke.mjs

import { readFileSync } from "node:fs";
import { computeAccessChangeNotices as computeRaw, accessNoticeHeadline } from "../src/app/lib/space-access-notify.ts";

// 2945: the texts come from the language file now. The run translates with
// the German file itself (the source of every other language), so the
// expected sentences below are what a German user reads.
const DE = JSON.parse(readFileSync(new URL("../src/i18n/locales/de.json", import.meta.url), "utf8"));
const tDe = (key, values = {}) => {
  const hit = key.split(".").reduce((node, part) => (node && typeof node === "object" ? node[part] : undefined), DE);
  if (typeof hit !== "string") return `MISSING:${key}`;
  return hit.replace(/\{\{\s*(\w+)\s*\}\}/g, (whole, name) => (name in values ? String(values[name]) : whole));
};
const computeAccessChangeNotices = (a, b, me) => computeRaw(a, b, me, tDe);

let failed = 0;
function ok(cond, msg) {
  if (cond) {
    console.log(`✓ ${msg}`);
  } else {
    failed++;
    console.error(`✗ ${msg}`);
  }
}

const ME = "me@aregoland";
const OTHER = "other@aregoland";

// Helfer: Haus-Stand bauen.
function space(members, rooms) {
  return { members, rooms };
}
function member(id, roles) {
  return { deviceId: id, roles, role: roles[0] };
}
function room(id, name, opts = {}) {
  return {
    id,
    name,
    memberIds: opts.memberIds ?? [],
    visibleRoles: opts.visibleRoles,
    creatorId: opts.creatorId ?? OTHER,
    parentRoomId: opts.parentRoomId,
  };
}

// ── 1) Rolle bekommen → Raum über Rolle sichtbar (mit Attribution) ────────────
{
  const before = space([member(ME, ["guest"])], [room("r1", "Lehrerzimmer", { visibleRoles: ["lehrer"] })]);
  const after = space([member(ME, ["guest", "lehrer"])], [room("r1", "Lehrerzimmer", { visibleRoles: ["lehrer"] })]);
  const n = computeAccessChangeNotices(before, after, ME);
  ok(n.length === 1, "Rolle+Raum: genau ein Hinweis");
  ok(n[0] === 'Du siehst jetzt den Raum „Lehrerzimmer" (über Rolle lehrer).', "Rolle+Raum: Text mit Rollen-Attribution");
}

// ── 2) Rolle bekommen, kein Raum betroffen → reiner Rollen-Hinweis ────────────
{
  const before = space([member(ME, ["guest"])], []);
  const after = space([member(ME, ["guest", "admin"])], []);
  const n = computeAccessChangeNotices(before, after, ME);
  ok(n.length === 1 && n[0] === "Du hast jetzt die Rolle Admin.", "Rolle ohne Raum: Built-in-Label übersetzt");
}

// ── 3) Rolle verloren → Raum nicht mehr sichtbar ──────────────────────────────
{
  const before = space([member(ME, ["lehrer"])], [room("r1", "Lehrerzimmer", { visibleRoles: ["lehrer"] })]);
  const after = space([member(ME, ["guest"])], [room("r1", "Lehrerzimmer", { visibleRoles: ["lehrer"] })]);
  const n = computeAccessChangeNotices(before, after, ME);
  ok(n.length === 1 && n[0] === 'Du siehst den Raum „Lehrerzimmer" nicht mehr.', "Rolle verloren: Raum-weg-Hinweis, Rolle nicht doppelt gemeldet");
}

// ── 4) Personen-Maske öffnet Raum → Hinweis ohne Rolle ────────────────────────
{
  const before = space([member(ME, ["guest"])], [room("r1", "Elternraum", { memberIds: [] })]);
  const after = space([member(ME, ["guest"])], [room("r1", "Elternraum", { memberIds: [ME] })]);
  const n = computeAccessChangeNotices(before, after, ME);
  ok(n.length === 1 && n[0] === 'Du siehst jetzt den Raum „Elternraum".', "Personen-Maske: Hinweis ohne Rollen-Zusatz");
}

// ── 5) Erst-Sync (kein alter Stand) → kein Spam ───────────────────────────────
{
  const after = space([member(ME, ["lehrer"])], [room("r1", "Lehrerzimmer", { visibleRoles: ["lehrer"] })]);
  const n = computeAccessChangeNotices(undefined, after, ME);
  ok(n.length === 0, "Erst-Sync: keine Hinweise");
}

// ── 6) Brandneuer Raum (nicht im alten Stand) → keine „sichtbar"-Meldung ───────
{
  const before = space([member(ME, ["lehrer"])], []);
  const after = space([member(ME, ["lehrer"])], [room("r1", "Neuer Raum", { visibleRoles: ["lehrer"] })]);
  const n = computeAccessChangeNotices(before, after, ME);
  ok(n.length === 0, "Brandneuer Raum: kein Sichtbarkeits-Hinweis (Raum-Erstellung ≠ Wechsel)");
}

// ── 7) Keine Änderung → kein Hinweis ──────────────────────────────────────────
{
  const s = space([member(ME, ["lehrer"])], [room("r1", "Lehrerzimmer", { visibleRoles: ["lehrer"] })]);
  const n = computeAccessChangeNotices(s, space([member(ME, ["lehrer"])], [room("r1", "Lehrerzimmer", { visibleRoles: ["lehrer"] })]), ME);
  ok(n.length === 0, "Keine Änderung: kein Hinweis");
}

// ── 8) Verschachtelter Raum: Ausschluss im Elternraum verbirgt Sub-Raum ────────
{
  const parent = room("p", "Schule", { memberIds: [ME] });
  const child = room("c", "Klasse 1a", { memberIds: [ME], parentRoomId: "p" });
  const before = space([member(ME, ["guest"])], [parent, child]);
  // ME aus dem Elternraum entfernt → Sub-Raum-Schnittmenge verliert ME.
  const parentClosed = room("p", "Schule", { memberIds: [] });
  const after = space([member(ME, ["guest"])], [parentClosed, child]);
  const n = computeAccessChangeNotices(before, after, ME);
  ok(
    n.some(x => x === 'Du siehst den Raum „Klasse 1a" nicht mehr.') && n.some(x => x === 'Du siehst den Raum „Schule" nicht mehr.'),
    "Verschachtelt: Eltern-Ausschluss verbirgt Eltern- UND Sub-Raum",
  );
}

// ── 9) 2945: headline with "(+n weitere)" from the language file ─────────────
{
  ok(accessNoticeHeadline(["Eins."], tDe) === "Eins.", "headline: a single notice stands alone");
  ok(accessNoticeHeadline(["Eins.", "Zwei.", "Drei."], tDe) === "Eins. (+2 weitere)", "headline: more notices are counted (translated suffix)");
  ok(accessNoticeHeadline([], tDe) === "", "headline: nothing → empty");
  const src = readFileSync(new URL("../src/app/lib/space-access-notify.ts", import.meta.url), "utf8");
  ok(!/Du siehst|Du hast jetzt|Gründer"|"Gast"/.test(src), "no hard-coded German notice text left in the module");
}

// ── Ergebnis ─────────────────────────────────────────────────────────────────
console.log("");
if (failed === 0) {
  console.log("— Alle Zugriffs-Benachrichtigungs-Tests OK —");
} else {
  console.error(`— ${failed} Test(s) fehlgeschlagen —`);
  process.exit(1);
}
