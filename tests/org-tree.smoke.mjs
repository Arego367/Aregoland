// Aufgabe 1196b — Smoke-Test für buildOrgTree gegen das Schul-Haus-Szenario
// aus der Akzeptanz (Card 6.70). Läuft als `node tests/org-tree.smoke.mjs`.
//
// 1210: Der `'all'`-Modus ist entfernt. Der Lehrer-Raum trägt jetzt
// `'house_members'`. Ein zusätzlicher Legacy-Raum mit `'all'` testet die
// defensive Abbildung auf `'house_members'` in `effectiveOrgVisibility`.
//
// Aufbau:
//   Schul-Haus mit Founder, Lehrer Frau Schmidt, Eltern E1 und E2, Kindern
//   K1 (Klasse 1A) und K2 (Klasse 1B), und einem Außenstehenden X.
//
//   Räume:
//     • Lehrer-Raum (orgVisibility: 'house_members', Privacy-Maske nur Lehrer + Founder)
//     • Klasse 1A   (orgVisibility: 'room_members', Privacy-Maske K1 + Frau Schmidt)
//     • Klasse 1B   (orgVisibility: 'room_members', Privacy-Maske K2 + Frau Schmidt)
//     • Internes Beratungs-Stübchen (orgVisibility: 'none', Sub-Raum vom Lehrer-Raum)
//
// Erwartete Sichten:
//   Eltern E1 (Haus-Mitglied, in keiner Privacy-Maske):
//     → sieht Lehrer-Raum (house_members, E1 ist Mitglied)
//     → sieht NICHT Klasse 1A (room_members + nicht in Maske)
//     → sieht NICHT Klasse 1B
//     → sieht NICHT internes Stübchen (none)
//   Kind K1 (Haus-Mitglied, in Privacy-Maske Klasse 1A):
//     → sieht Lehrer-Raum
//     → sieht Klasse 1A
//     → sieht NICHT Klasse 1B
//     → sieht NICHT internes Stübchen
//   Founder:
//     → sieht alles (auch internes Stübchen)
//   Außenstehender X (kein Haus-Mitglied):
//     → sieht NICHTS (Mitgliedschafts-Lookup negativ).

import { buildOrgTree } from '../src/app/lib/org-tree.ts';

const founderId = 'founder';
const teacher = 'teacher';
const parentE1 = 'parent-e1';
const parentE2 = 'parent-e2';
const childK1 = 'child-k1';
const childK2 = 'child-k2';
const outsiderX = 'outsider-x';

const spaceMembers = [
  { aregolandId: founderId, role: 'founder' },
  { aregolandId: teacher, role: 'member' },
  { aregolandId: parentE1, role: 'member' },
  { aregolandId: parentE2, role: 'member' },
  { aregolandId: childK1, role: 'member' },
  { aregolandId: childK2, role: 'member' },
];

const rooms = [
  {
    id: 'r-teacher',
    spaceId: 'school',
    name: 'Lehrer-Raum',
    memberIds: [teacher, founderId],
    orgVisibility: 'house_members',
  },
  {
    id: 'r-1a',
    spaceId: 'school',
    name: 'Klasse 1A',
    memberIds: [childK1, teacher],
    orgVisibility: 'room_members',
  },
  {
    id: 'r-1b',
    spaceId: 'school',
    name: 'Klasse 1B',
    memberIds: [childK2, teacher],
    orgVisibility: 'room_members',
  },
  {
    id: 'r-beratung',
    spaceId: 'school',
    name: 'Internes Beratungs-Stübchen',
    parentRoomId: 'r-teacher',
    memberIds: [teacher, founderId],
    orgVisibility: 'none',
  },
];

const opts = (viewer) => ({
  viewerAregolandId: viewer,
  spaceMembers,
  founderId,
});

const flatten = (tree) => {
  const out = [];
  const walk = (nodes) => {
    for (const n of nodes) {
      out.push(n.room.name);
      walk(n.children);
    }
  };
  walk(tree);
  return out.sort();
};

const expect = (label, actual, expected) => {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) {
    console.error(`✗ ${label}\n  erwartet: ${e}\n  bekommen: ${a}`);
    process.exitCode = 1;
  } else {
    console.log(`✓ ${label}`);
  }
};

expect(
  'Eltern E1 sieht nur Lehrer-Raum',
  flatten(buildOrgTree(rooms, opts(parentE1))),
  ['Lehrer-Raum'],
);

expect(
  'Kind K1 sieht Lehrer-Raum + Klasse 1A',
  flatten(buildOrgTree(rooms, opts(childK1))),
  ['Klasse 1A', 'Lehrer-Raum'],
);

expect(
  'Kind K2 sieht Lehrer-Raum + Klasse 1B (nicht 1A)',
  flatten(buildOrgTree(rooms, opts(childK2))),
  ['Klasse 1B', 'Lehrer-Raum'],
);

expect(
  'Founder sieht alles (auch internes Stübchen)',
  flatten(buildOrgTree(rooms, opts(founderId))),
  ['Internes Beratungs-Stübchen', 'Klasse 1A', 'Klasse 1B', 'Lehrer-Raum'],
);

expect(
  'Außenstehender sieht nichts',
  flatten(buildOrgTree(rooms, opts(outsiderX))),
  [],
);

expect(
  'Anonymer Viewer (leere ID) sieht nichts',
  flatten(buildOrgTree(rooms, opts(''))),
  [],
);

// Migrations-Default: Raum ohne orgVisibility-Feld → house_members.
const legacyRooms = [
  { id: 'r-legacy', spaceId: 'school', name: 'Alt-Raum', memberIds: [] },
];
expect(
  'Legacy-Raum ohne Feld ist für Haus-Mitglied sichtbar',
  flatten(buildOrgTree(legacyRooms, opts(parentE1))),
  ['Alt-Raum'],
);

// 1210: Legacy-Raum mit altem 'all'-Wert wird defensiv auf 'house_members'
// abgebildet — Haus-Mitglieder sehen ihn, Außenstehende nicht.
const legacyAllRooms = [
  { id: 'r-legacy-all', spaceId: 'school', name: 'Legacy-All-Raum', memberIds: [], orgVisibility: 'all' },
];
expect(
  '1210: Legacy-Raum mit all-Wert ist für Haus-Mitglied sichtbar',
  flatten(buildOrgTree(legacyAllRooms, opts(parentE1))),
  ['Legacy-All-Raum'],
);
expect(
  '1210: Legacy-Raum mit all-Wert bleibt für Außenstehende unsichtbar',
  flatten(buildOrgTree(legacyAllRooms, opts(outsiderX))),
  [],
);

// Subtree-Kaskade: Sub-Knoten eines unsichtbaren Knotens nicht aufgelistet.
const cascadeRooms = [
  {
    id: 'r-hidden',
    spaceId: 'school',
    name: 'Verborgen',
    memberIds: [],
    orgVisibility: 'none',
  },
  {
    id: 'r-child',
    spaceId: 'school',
    name: 'Kind-eines-Verborgenen',
    parentRoomId: 'r-hidden',
    memberIds: [parentE1],
    orgVisibility: 'house_members',
  },
];
expect(
  'Subtree-Kaskade: sichtbares Kind eines verborgenen Knotens bleibt verborgen',
  flatten(buildOrgTree(cascadeRooms, opts(parentE1))),
  [],
);

console.log(process.exitCode ? '\n— Smoke-Test fehlgeschlagen —' : '\n— Alle Smoke-Tests OK —');
