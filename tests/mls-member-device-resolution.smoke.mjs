// Aufgabe 1253 — die Konto→Geräte-Auflösung des MLS-Fanouts kommt aus dem
// Haus-Roster, nicht mehr vom Server.
//
// Der Server hat `POST /mls/account-devices` verloren (Beleg dafür:
// `signaling-server/mls-account-devices-gone.smoke.mjs`). Hier wird die andere
// Hälfte geprüft: dass die Auflösung ohne ihn richtig herauskommt — und vor
// allem, dass sie ein SCHWEIGEN nicht wie eine Antwort behandelt.
//
// Das ist der Kern des Umbaus. Ein Mitglied, dessen Geräte-Liste noch nicht
// angekommen ist, sieht im Roster genauso aus wie eines, das wirklich allein ist
// — es sei denn, wer allein ist, sagt das ausdrücklich. Genau darum unterschreibt
// ein Ein-Geräte-Mitglied seit 1253 die LEERE Liste (`space-member-devices.ts`).
// Ohne diese Unterscheidung wären zwei Dinge kaputt:
//   • der Wartezustand wäre unsichtbar (P14 — „geht nicht" ohne Grund), und
//   • der Abgleich würde ein legitimes Zweitgerät, dessen Beweis nur unterwegs
//     ist, als „ausgetreten" aus der MLS-Gruppe werfen (586be) und einen echten
//     Menschen lautlos vom Haus-Chat abschneiden.
//
// Geprüft:
//   1. Ein Mitglied MIT Beweis löst in seine Geräte auf.
//   2. Ein Mitglied mit LEEREM Beweis steht für sich allein — und gilt als
//      beantwortet.
//   3. Ein Mitglied OHNE Beweis steht ebenfalls für sich allein, gilt aber als
//      WARTEND, und die Auflösung ist unvollständig.
//   4. Kaputte/fremde Formen fallen sauber durch, ohne etwas zu erfinden.
//   5. Der Abgleich entfernt bei unvollständiger Auflösung NICHTS — auch dann
//      nicht, wenn ein Leaf offensichtlich nicht im Soll-Satz steht.
//   6. Bei vollständiger Auflösung entfernt er wieder (das Sicherheitsnetz ist
//      kein Ausschalter für 586be).
//   7. Das eigene Gerät steht nie in `missing` oder `stale`.
//
// Rein rechnerisch, kein Browser, kein Netz, kein MLS (~1 s).
//
// Läuft als:  npx tsx tests/mls-member-device-resolution.smoke.mjs

const {
  resolveSpaceMemberDevices,
  planMlsMembership,
} = await import("../src/app/lib/mls/member-device-resolution.ts");

let failed = 0;
const ok = (cond, label) => {
  if (cond) console.log(`✓ ${label}`);
  else { console.error(`✗ ${label}`); failed++; }
};
const eq = (a, b, label) => ok(JSON.stringify(a) === JSON.stringify(b), `${label} — ${JSON.stringify(a)}`);
const sorted = (a) => [...a].sort();

const ANNA = "AC-ANNA";
const ANNA_PC = "AC-ANNA-PC";
const BEN = "AC-BEN";
const BEN_TABLET = "AC-BEN-TABLET";
const CARLA = "AC-CARLA";
const FREMD = "AC-FREMD";

/** Ein Beweis, so wie er nach der Prüfung im Roster liegt (Rest interessiert hier nicht). */
const proofFor = (...ids) => ({ devices: ids.map((deviceId) => ({ deviceId })) });

console.log("── 1. Mitglied mit Beweis ──");
{
  const r = resolveSpaceMemberDevices([{ deviceId: ANNA, memberDevices: proofFor(ANNA_PC) }]);
  eq(sorted(r.devices), sorted([ANNA, ANNA_PC]), "beide Geräte im Soll-Satz");
  eq(r.pending, [], "nichts wartet");
  ok(r.complete === true, "die Auflösung ist vollständig");
}

console.log("\n── 2. Mitglied mit LEEREM Beweis: „ich bin allein\" ──");
{
  const r = resolveSpaceMemberDevices([{ deviceId: CARLA, memberDevices: { devices: [] } }]);
  eq(r.devices, [CARLA], "nur das Mitglieds-Gerät");
  eq(r.pending, [], "es wartet nichts — die Auskunft LIEGT vor");
  ok(r.complete === true, "die Auflösung ist vollständig");
}

console.log("\n── 3. Mitglied OHNE Beweis: das ist ein Schweigen, keine Antwort ──");
{
  const r = resolveSpaceMemberDevices([{ deviceId: CARLA }]);
  eq(r.devices, [CARLA], "das Mitglieds-Gerät steht trotzdem im Soll-Satz (es ist ja im Roster)");
  eq(r.pending, [CARLA], "…aber es gilt als wartend");
  ok(r.complete === false, "und die Auflösung ist NICHT vollständig");
}
{
  // Der entscheidende Vergleich: Punkt 2 und Punkt 3 dürfen sich NICHT gleichen.
  const antwort = resolveSpaceMemberDevices([{ deviceId: CARLA, memberDevices: { devices: [] } }]);
  const schweigen = resolveSpaceMemberDevices([{ deviceId: CARLA }]);
  eq(antwort.devices, schweigen.devices, "beide sehen im Soll-Satz gleich aus");
  ok(antwort.complete !== schweigen.complete,
     "…und trotzdem sind sie unterscheidbar (genau das war der Umbau)");
}

console.log("\n── 4. gemischtes Haus + kaputte Formen ──");
{
  const r = resolveSpaceMemberDevices([
    { deviceId: ANNA, memberDevices: proofFor(ANNA_PC) },
    { deviceId: BEN, memberDevices: proofFor(BEN_TABLET) },
    { deviceId: CARLA },
    null,
    undefined,
    { deviceId: "" },
    { deviceId: ANNA, memberDevices: proofFor(ANNA_PC) }, // Dopplung
  ]);
  eq(sorted(r.devices), sorted([ANNA, ANNA_PC, BEN, BEN_TABLET, CARLA]), "jedes Gerät genau einmal");
  eq(r.pending, [CARLA], "nur Carla wartet");
}
{
  const r = resolveSpaceMemberDevices([
    { deviceId: ANNA, memberDevices: { devices: "nicht-array" } },
    { deviceId: BEN, memberDevices: { devices: [null, { deviceId: 42 }, { deviceId: BEN_TABLET }] } },
  ]);
  eq(r.devices.includes(ANNA), true, "Anna bleibt im Soll-Satz");
  eq(r.pending, [ANNA], "…zählt aber als wartend: ihre Liste ist keine");
  eq(sorted(r.devices), sorted([ANNA, BEN, BEN_TABLET]), "aus Bens Liste kommt nur das echte Gerät");
}
{
  const r = resolveSpaceMemberDevices(undefined);
  eq(r.devices, [], "kein Roster → keine Geräte");
  ok(r.complete === true, "…und nichts, worauf zu warten wäre");
}

console.log("\n── 5. unvollständige Auflösung entfernt NICHTS ──");
{
  // Anna ist Gründerin, Ben wartet noch. Bens Tablet hängt als Leaf in der
  // Gruppe (aus einer Zeit, als der Server noch auflöste) und steht mangels
  // Beweis nicht im Soll-Satz. Genau dieses Leaf darf nicht fliegen.
  const resolution = resolveSpaceMemberDevices([
    { deviceId: ANNA, memberDevices: proofFor(ANNA_PC) },
    { deviceId: BEN },
  ]);
  ok(resolution.complete === false, "Vorbedingung: unvollständig");
  const plan = planMlsMembership({
    myDeviceId: ANNA,
    resolution,
    currentLeaves: [ANNA, ANNA_PC, BEN, BEN_TABLET, FREMD],
  });
  eq(plan.stale, [], "kein Leaf wird entfernt — auch das offensichtlich fremde nicht");
  eq(plan.missing, [], "und es fehlt nichts (alle Soll-Geräte sind Leaves)");
}

console.log("\n── 6. vollständige Auflösung entfernt wieder ──");
{
  const resolution = resolveSpaceMemberDevices([
    { deviceId: ANNA, memberDevices: proofFor(ANNA_PC) },
    { deviceId: BEN, memberDevices: { devices: [] } }, // Ben hat geantwortet: allein
  ]);
  ok(resolution.complete === true, "Vorbedingung: vollständig");
  const plan = planMlsMembership({
    myDeviceId: ANNA,
    resolution,
    currentLeaves: [ANNA, ANNA_PC, BEN, BEN_TABLET, FREMD],
  });
  eq(sorted(plan.stale), sorted([BEN_TABLET, FREMD]), "Bens abgehängtes Tablet und der Fremde fliegen");
  eq(plan.missing, [], "nichts nachzuziehen");
}

console.log("\n── 7. das eigene Gerät bleibt außen vor ──");
{
  const resolution = resolveSpaceMemberDevices([
    { deviceId: ANNA, memberDevices: proofFor(ANNA_PC) },
    { deviceId: BEN, memberDevices: { devices: [] } },
  ]);
  const plan = planMlsMembership({ myDeviceId: ANNA, resolution, currentLeaves: [] });
  ok(!plan.missing.includes(ANNA), "ich selbst stehe nie in `missing`");
  eq(sorted(plan.missing), sorted([ANNA_PC, BEN]), "…die anderen schon");
  const plan2 = planMlsMembership({
    myDeviceId: ANNA,
    resolution,
    currentLeaves: [ANNA, BEN],
  });
  ok(!plan2.stale.includes(ANNA), "ich selbst stehe nie in `stale`");
}

console.log(failed === 0 ? "\nAlle Prüfungen grün." : `\n${failed} Prüfung(en) fehlgeschlagen.`);
process.exit(failed === 0 ? 0 : 1);
