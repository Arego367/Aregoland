// 2956am — the „Räume" feature switched off hides the rooms AND the ways to
// make one. Before, a „Schule" house (rooms off) still showed the section
// „RÄUME" with „Raum im Haus erstellen" in the Chats tab and created the room,
// although the switch says its content is hidden (6.61).
//
// HOLDS (read from SpacesScreen.tsx):
//   R1  the header menu entry „Raum im Haus erstellen" asks the feature
//   R2  the rooms section of the Chats tab (list + „+") asks it
//   R3  „Raum in <Raum> erstellen" inside an open room asks it
//
// Runs as:  npx tsx tests/rooms-feature-create.smoke.mjs

import { code } from "./harness/source-reader.mjs";

let failed = 0;
let passed = 0;
const ok = (cond, label) => {
  if (cond) { passed++; console.log(`  ok  ${label}`); }
  else { failed++; console.error(`  XX  ${label}`); }
};

const src = code("src/app/components/SpacesScreen.tsx");
const ROOMS_ON = /\(selectedSpace\.features \?\? ALL_FEATURES_ON\)\.rooms/;

const menu = src.slice(src.indexOf('id: "createRoom"') - 400, src.indexOf('id: "createRoom"'));
ok(ROOMS_ON.test(menu), "R1 the menu entry asks the „Räume“ feature");

const sectionAt = src.indexOf("const showSection =");
ok(sectionAt > 0 && ROOMS_ON.test(src.slice(sectionAt, sectionAt + 200)), "R2 the rooms section asks it");

const inRoomAt = src.indexOf("label={t('spaces.createRoomInParent'");
ok(inRoomAt > 0 && ROOMS_ON.test(src.slice(inRoomAt - 300, inRoomAt)), "R3 the in-room „+“ asks it");

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
