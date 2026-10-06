// 2957bl — with the feature „Räume" off, no way into creating a room.
//
// Seen at check 6:P18: a house from the template „Schule" starts with „Räume"
// off, its overview hides „Meine Räume" and „Organigramm" — but the Chats tab
// still showed „RÄUME / Raum im Haus erstellen", and the room got created.
// Both entry points now read the same flag as the overview tiles.
//
// Source checks (the screen needs the whole app):
//   1. the Chats tab's rooms section stands only with `features.rooms`;
//   2. the overview's header action „Raum im Haus erstellen" likewise;
//   3. the overview tiles keep their gate (the yardstick the two follow).
//
// Runs as:  npx tsx tests/space-rooms-feature-gate.smoke.mjs

import { readFileSync } from "node:fs";

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? "✓ " : "✗ ") + msg); if (!cond) failed++; };

const src = readFileSync(new URL("../src/app/components/SpacesScreen.tsx", import.meta.url), "utf8").replace(/\/\/.*$/gm, "");
const FLAG = /\(selectedSpace\.features \?\? ALL_FEATURES_ON\)\.rooms/;

const sectionAt = src.indexOf("const showSection = ");
ok(sectionAt > 0 && FLAG.test(src.slice(sectionAt, sectionAt + 200)), "1 the Chats tab's rooms section needs the feature");
const createAt = src.indexOf('id: "createRoom"');
ok(createAt > 0 && FLAG.test(src.slice(createAt - 300, createAt)), "2 the overview's „Raum im Haus erstellen“ needs the feature");
ok(/tk === "myRooms" && !spaceFeatures\.rooms/.test(src) && /tk === "organigram" && !spaceFeatures\.rooms/.test(src),
  "3 the overview tiles keep their gate");

console.log(failed === 0 ? "\nAll checks passed." : `\n${failed} check(s) failed.`);
process.exit(failed === 0 ? 0 : 1);
