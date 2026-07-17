// Aufgabe 831 — Smoke-Test fuer die Digest-Bremse (BackfillThrottle, gossip.ts).
//
// Anlass: Der `space-chat-digest`-Handler in SpacesScreen.tsx plante je
// eintreffendem Digest einen vollen Backfill-Bau ein (bis BACKFILL_MAX
// IndexedDB-Lesevorgaenge + AES-GCM je Medien-Nachricht, seit 828 die Bytes
// wieder mitreisen) — ohne Rate-Limit, ohne Dedup. Ein Peer konnte das im Burst
// wiederholen und den Tab des Opfers festrechnen. `requesterId` ist zudem ein
// reines Payload-Feld (der Relay reicht Digest-Frames roh durch), also je Frame
// faelschbar. BackfillThrottle deckelt beides.
//
// Der echte Modul-Code nimmt `now` als Parameter — der Test spielt eine
// VIRTUELLE Uhr durch (kein echtes Warten) und importiert die ECHTE Klasse
// (kein Nachbau, der driften koennte). gossip.ts ist beim Laden nebenwirkungs-
// frei (keine Top-Level-Browser-Aufrufe), darum ohne localStorage-Shim.
//
// Lauf:  npx tsx tests/backfill-throttle.smoke.mjs

import {
  BackfillThrottle,
  BACKFILL_COOLDOWN_MS,
  BACKFILL_MAX_IN_FLIGHT,
  BACKFILL_PEER_LIMIT,
} from "../src/app/lib/gossip.ts";

let failed = false;
const expect = (label, actual, expected) => {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) {
    console.error(`X ${label}\n  erwartet: ${e}\n  bekommen: ${a}`);
    failed = true;
  } else {
    console.log(`OK ${label}`);
  }
};

// ── 1) Sperrzeit je Peer: derselbe requesterId nur einmal je Cooldown ──────────
{
  const th = new BackfillThrottle();
  expect("sperrzeit: erste Anfrage durch", th.tryAcquire("peerA", 0), true);
  th.release();
  // Innerhalb des Fensters: verworfen (kein Bau).
  expect("sperrzeit: Wiederholung kurz danach verworfen",
    th.tryAcquire("peerA", BACKFILL_COOLDOWN_MS - 1), false);
  // Genau am Fenster-Ende wieder erlaubt.
  expect("sperrzeit: nach Ablauf wieder durch",
    th.tryAcquire("peerA", BACKFILL_COOLDOWN_MS), true);
  th.release();
  // Ein ANDERER Peer ist von der Sperrzeit des ersten unabhaengig.
  expect("sperrzeit: fremder Peer nicht mitgesperrt", th.tryAcquire("peerB", 0), true);
}

// ── 2) Globaler In-Flight-Deckel: fuer gefaelschte requesterIds ────────────────
{
  const th = new BackfillThrottle();
  // MAX verschiedene Peers gleichzeitig (kein release) — alle bekommen einen Slot.
  let allIn = true;
  for (let i = 0; i < BACKFILL_MAX_IN_FLIGHT; i++) {
    if (th.tryAcquire(`flood${i}`, 0) !== true) allIn = false;
  }
  expect("deckel: die ersten MAX kommen durch", allIn, true);
  expect("deckel: MAX Slots belegt", th.pending, BACKFILL_MAX_IN_FLIGHT);
  // Ein weiterer (neuer, nicht gesperrter) Peer wird trotzdem abgewiesen.
  expect("deckel: ueber MAX hinaus verworfen", th.tryAcquire("floodX", 0), false);
  // Wird ein Bau fertig, ist wieder Platz.
  th.release();
  expect("deckel: nach release ein Slot frei", th.pending, BACKFILL_MAX_IN_FLIGHT - 1);
  expect("deckel: freier Slot wird vergeben", th.tryAcquire("floodX", 0), true);
}

// ── 3) release() geht nie unter null ───────────────────────────────────────────
{
  const th = new BackfillThrottle();
  th.release();
  th.release();
  expect("release: kein Unterlauf", th.pending, 0);
}

// ── 4) Peer-Deckel: die Sperrzeit-Map waechst nicht unbegrenzt ─────────────────
// Gefaelschte, immer neue requesterIds duerfen die Map nicht sprengen. Jeder
// Bau wird sofort freigegeben (release), damit der In-Flight-Deckel hier nicht
// bremst und die Map sich wirklich fuellt.
{
  const th = new BackfillThrottle();
  const overshoot = 50;
  for (let i = 0; i < BACKFILL_PEER_LIMIT + overshoot; i++) {
    th.tryAcquire(`ghost${i}`, i); // now = i, alle innerhalb eines Cooldown-Fensters
    th.release();
  }
  expect("peer-deckel: Map bleibt gedeckelt", th.trackedPeers, BACKFILL_PEER_LIMIT);
  expect("peer-deckel: keine Slots geleakt", th.pending, 0);
  // Der zuletzt gesehene Peer ist noch gemerkt und in seiner Sperrzeit → verworfen.
  const last = BACKFILL_PEER_LIMIT + overshoot - 1;
  expect("peer-deckel: juengster Peer noch gesperrt",
    th.tryAcquire(`ghost${last}`, last), false);
  // Der aelteste Peer wurde verdraengt → seine Sperrzeit ist vergessen → durch.
  expect("peer-deckel: aeltester Peer verdraengt und wieder frei",
    th.tryAcquire("ghost0", last), true);
}

console.log(failed ? "\nFEHLGESCHLAGEN" : "\nALLE OK");
process.exit(failed ? 1 : 0);
