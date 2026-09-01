// Smoke-Test für Aufgabe 1018 (Datenarten ohne Frist → R6).
//
// Prüft die zwei Hälften der Aufgabe:
//
//   1018c — DIE LÖSCH-KETTE. Fünf Datenarten haben bewusst keinen eigenen Timer,
//   weil sie an einem Haus hängen. Nach R6 ist das nur dann eine Frist, wenn die
//   Kette wirklich hält. Getestet wird deshalb nicht „gibt es die Funktion",
//   sondern: nach `purgeSpaceBoundRows` ist von diesem Haus KEINE Zeile mehr da —
//   und die eines Nachbar-Hauses ist unangetastet.
//
//   1018d — DIE VIER ECHTEN FRISTEN. Sperren/Banns (6 Monate nach Wirkungsende),
//   EUDI-Hash-Spur (6 Monate), Raum-Adress-Anträge (6 Monate) und
//   Support-Schlüssel (30 Tage). Jede Datenart wird in zwei Ausfertigungen
//   geseedet: eine knapp diesseits der Frist (muss bleiben) und eine jenseits
//   (muss weg). Ein Lauf, der einfach alles löscht, fällt damit genauso auf wie
//   einer, der nichts löscht.
//
// Lauf: `node signaling-server/retention-deadlines.smoke.mjs`.

import { unlinkSync, existsSync } from 'fs';
import { smokeDbPath } from './test-db.mjs';

const TEST_DB = smokeDbPath('retention-1018-smoke.db');
for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

process.env.DB_PATH = TEST_DB;
process.env.PORT = '0';

const { runRetentionSweep1018, purgeSpaceBoundRows } = await import('./server.js');
const { openDb } = await import('./db.js');

const db = openDb(TEST_DB);

const now = Date.now();
const D = 24 * 60 * 60 * 1000;
const ago = (days) => new Date(now - days * D).toISOString();
const ahead = (days) => new Date(now + days * D).toISOString();

let failed = 0;
const expect = (cond, label) => {
  console.log(`${cond ? '✓' : '✗'} ${label}`);
  if (!cond) failed += 1;
};
const count = (sql, params = []) => {
  const rows = db.exec(sql, params);
  return (rows.length && rows[0].values.length) ? (rows[0].values[0][0] | 0) : 0;
};

// ───────────────────────────────────────────────────────────────────────────
// Teil 1 (1018c): Die Lösch-Kette eines Hauses
// ───────────────────────────────────────────────────────────────────────────
//
// KETTE-HAUS wird abgebaut, NACHBAR-HAUS nicht. Am Ende darf von KETTE-HAUS
// nichts mehr da sein und von NACHBAR-HAUS alles.

const seedSpaceRows = (sid, founder) => {
  db.run(
    `INSERT INTO space_subscriptions (space_id, gruender_id, pay_status, created_at, updated_at)
     VALUES (?, ?, 'trial', ?, ?)`,
    [sid, founder, ago(10), ago(10)]
  );
  db.run(
    `INSERT INTO fsk_approved_spaces
       (space_id, fsk_stufe, freischaltcode, code_erstellt_am, code_gueltig_bis, code_eingeloest, letzter_heartbeat)
     VALUES (?, 12, '', ?, ?, 1, ?)`,
    [sid, ago(10), ago(10), ago(1)]
  );
  db.run(
    `INSERT INTO join_requests (user_id, user_name, space_id, gruender_id, status, erstellt_am)
     VALUES (?, 'Wer', ?, ?, 'pending', ?)`,
    [`BEWERBER-${sid}`, sid, founder, ago(2)]
  );
  db.run(
    `INSERT INTO space_channel_acl (space_id, channel_id, reader_ids, version, updated_at)
     VALUES (?, 'kanal-1', '["AL-1","AL-2"]', 1, ?)`,
    [sid, ago(2)]
  );
  db.run(
    `INSERT INTO space_nodes (id, space_id, public_key, label, scoped_rooms, status, registered_at)
     VALUES (?, ?, 'PK', 'Knoten', '[]', 'revoked', ?)`,
    [`KNOTEN-${sid}`, sid, ago(30)]
  );
  db.run(
    `INSERT INTO space_node_pending_claims (token, public_key, proposed_label, announced_at, expires_at, claimed_node_id)
     VALUES (?, 'PK', 'K', ?, ?, ?)`,
    [`TOKEN-${sid}`, ago(30), ago(29), `KNOTEN-${sid}`]
  );
  db.run(
    `INSERT INTO aregoland_space_bans (space_id, id, device_id, reason, set_by, set_at, status)
     VALUES (?, ?, 'AL-BOESE', '', ?, ?, 'active')`,
    [sid, `BANN-${sid}`, founder, ago(5)]
  );
  db.run(
    `INSERT INTO space_url_requests
       (space_id, gruender_id, slug_wish, impressum_name, impressum_address, impressum_contact,
        disclaimer_accepted_at, status, created_at, updated_at)
     VALUES (?, ?, ?, 'Echter Name', 'Echte Anschrift 1', 'kontakt@example.org', ?, 'approved', ?, ?)`,
    [sid, founder, `slug-${sid}`, ago(9), ago(9), ago(9)]
  );
  // public_space_urls trägt eine ZWEITE Kopie der Impressum-Angaben (Schnappschuss
  // zum Zeitpunkt der Freischaltung) — auch die muss mit dem Haus gehen.
  db.run(
    `INSERT INTO public_space_urls
       (slug, space_id, granted_at, granted_by, impressum_name, impressum_address, impressum_contact)
     VALUES (?, ?, ?, ?, 'Echter Name', 'Echte Anschrift 1', 'kontakt@example.org')`,
    [`slug-${sid}`, sid, ago(9), founder]
  );
  db.run(
    `INSERT INTO calendar_subscriptions (sub_token, space_id, created_at) VALUES (?, ?, ?)`,
    [`ABO-${sid}`, sid, ago(9)]
  );
  db.run(
    `INSERT INTO al_id_registry (device_id, al_id, kind, seq, created_at) VALUES (?, ?, 'space', 1, ?)`,
    [sid, `AL-H-${sid}`, ago(10)]
  );
  // 1183: Erben-Übergabe-Zeile. Bewusst mit LAUFENDER Frist (`awaiting_heir`,
  // Ende in der Zukunft) geseedet — die räumt kein Timer, sie kann also nur
  // über die Kette fallen. Sie trägt die Arego-ID eines gelöschten Kontos.
  db.run(
    `INSERT INTO space_founder_deleted
       (space_id, old_founder_id, founder_deleted_at, grace_ends_at,
        current_heir_index, current_heir_window_ends_at, status, reason)
     VALUES (?, ?, ?, ?, 0, ?, 'awaiting_heir', 'manual')`,
    [sid, `AL-TOT-${sid}`, ago(5), ahead(55), ahead(9)]
  );
};

seedSpaceRows('KETTE-HAUS', 'AL-GRUENDER');
seedSpaceRows('NACHBAR-HAUS', 'AL-NACHBAR');

// Die fünf Datenarten aus 1018c + alles, was dieselbe Kette seither mitnimmt.
const CHAIN_TABLES = [
  ['space_subscriptions', 'Gründer-Anker'],
  ['fsk_approved_spaces', 'FSK-Freigabe'],
  ['join_requests', 'Beitritts-Anfrage'],
  ['space_channel_acl', 'Kanal-Lesekreis'],
  ['space_nodes', 'Haus-Knoten'],
  ['aregoland_space_bans', 'Haus-Bann'],
  ['space_url_requests', 'Raum-Adress-Antrag (Impressum!)'],
  ['public_space_urls', 'vergebene Raum-Adresse'],
  ['calendar_subscriptions', 'Kalender-Abo'],
  ['space_founder_deleted', 'Erben-Übergabe (Arego-ID des gelöschten Gründers!)'],
];

// Vorbedingung: alles wirklich geseedet — sonst prüfte ein grüner Test nichts.
for (const [table, label] of CHAIN_TABLES) {
  expect(
    count(`SELECT COUNT(*) FROM ${table} WHERE space_id = ?`, ['KETTE-HAUS']) === 1,
    `Seed: ${label} für KETTE-HAUS liegt vor`
  );
}

purgeSpaceBoundRows('KETTE-HAUS');

console.log('\n--- 1018c: nach dem Haus-Abbau ---');
for (const [table, label] of CHAIN_TABLES) {
  expect(
    count(`SELECT COUNT(*) FROM ${table} WHERE space_id = ?`, ['KETTE-HAUS']) === 0,
    `${label}: geht mit dem Haus`
  );
  expect(
    count(`SELECT COUNT(*) FROM ${table} WHERE space_id = ?`, ['NACHBAR-HAUS']) === 1,
    `${label}: Nachbar-Haus unangetastet`
  );
}
// Die Kopplungs-Anfrage hängt über claimed_node_id am Knoten, nicht an space_id.
expect(
  count(`SELECT COUNT(*) FROM space_node_pending_claims WHERE claimed_node_id = ?`, ['KNOTEN-KETTE-HAUS']) === 0,
  'Kopplungs-Anfrage des Knotens: geht mit dem Haus'
);
expect(
  count(`SELECT COUNT(*) FROM space_node_pending_claims WHERE claimed_node_id = ?`, ['KNOTEN-NACHBAR-HAUS']) === 1,
  'Kopplungs-Anfrage: Nachbar-Haus unangetastet'
);
expect(
  count(`SELECT COUNT(*) FROM al_id_registry WHERE device_id = ? AND kind = 'space'`, ['KETTE-HAUS']) === 0,
  'Haus-AL-ID: geht mit dem Haus'
);
// Idempotenz: ein zweiter Abbau desselben Hauses darf nichts kaputt machen.
purgeSpaceBoundRows('KETTE-HAUS');
expect(
  count(`SELECT COUNT(*) FROM space_subscriptions WHERE space_id = ?`, ['NACHBAR-HAUS']) === 1,
  'Zweiter Abbau-Lauf: idempotent, Nachbar lebt weiter'
);

// ───────────────────────────────────────────────────────────────────────────
// Teil 2 (1018d): Die vier echten Fristen
// ───────────────────────────────────────────────────────────────────────────
//
// 182 Tage = die Sechs-Monats-Frist. Geseedet wird je einmal bei 170 Tagen
// (muss BLEIBEN) und bei 200 Tagen (muss WEG).

// — Zeit-Sperren —
// A: läuft noch (Ablauf in der Zukunft) → bleibt, egal wie alt sie ist.
db.run(
  `INSERT INTO aregoland_soft_blocks (id, device_id, scope, scope_target, reason, set_by, set_at, expires_at, status)
   VALUES ('SB-LAEUFT', 'AL-X', 'space-post', 'HAUS', '', 'AL-MOD', ?, ?, 'active')`,
  [ago(400), ahead(30)]
);
// B: seit 170 Tagen abgelaufen → Beschwerdefrist läuft noch, bleibt.
db.run(
  `INSERT INTO aregoland_soft_blocks (id, device_id, scope, scope_target, reason, set_by, set_at, expires_at, status)
   VALUES ('SB-170', 'AL-X', 'space-post', 'HAUS', '', 'AL-MOD', ?, ?, 'expired')`,
  [ago(200), ago(170)]
);
// C: seit 200 Tagen abgelaufen → weg.
db.run(
  `INSERT INTO aregoland_soft_blocks (id, device_id, scope, scope_target, reason, set_by, set_at, expires_at, status)
   VALUES ('SB-200', 'AL-X', 'space-post', 'HAUS', '', 'AL-MOD', ?, ?, 'expired')`,
  [ago(300), ago(200)]
);
// D: vor 200 Tagen zurückgenommen, wäre aber erst in der Zukunft abgelaufen.
// MAX nimmt den SPÄTEREN Anker → bleibt. (Fängt ein versehentliches MIN.)
db.run(
  `INSERT INTO aregoland_soft_blocks (id, device_id, scope, scope_target, reason, set_by, set_at, expires_at, status, revoked_at)
   VALUES ('SB-FRUEH-ZURUECK', 'AL-X', 'space-post', 'HAUS', '', 'AL-MOD', ?, ?, 'revoked', ?)`,
  [ago(300), ahead(60), ago(200)]
);
// E (1018p): Die Eskalations-Leiter darf der Aufräum-Lauf NICHT untergraben.
// `suggestSoftBlockDurationDays` schlägt die nächste Sperr-Dauer anhand der
// Sperren der letzten 30 bzw. 90 Tage vor (gezählt über `set_at`). Räumte die
// Frist eine Sperre weg, die noch in diesem Fenster liegt, fiele die Leiter
// still auf Stufe 1 zurück — ein Wiederholungstäter bekäme wieder einen Tag
// statt dreißig, und niemandem fiele auf, warum. Heute kann das nicht passieren
// (182 Tage Aufbewahrung > 90 Tage Zählfenster), aber genau diese Zahl könnte
// jemand später senken. Diese Sperre liegt mit 89 Tagen knapp INNERHALB des
// Fensters und muss den Lauf überleben.
db.run(
  `INSERT INTO aregoland_soft_blocks (id, device_id, scope, scope_target, reason, set_by, set_at, expires_at, status)
   VALUES ('SB-IN-ESKALATIONSFENSTER', 'AL-WIEDERHOLER', 'space-post', 'HAUS', '', 'AL-MOD', ?, ?, 'expired')`,
  [ago(89), ago(88)]
);

// — Haus-Banns — (an einem Haus, das der Sweep nicht anfasst)
db.run(
  `INSERT INTO aregoland_space_bans (id, space_id, device_id, reason, set_by, set_at, status)
   VALUES ('BANN-AKTIV', 'HAUS-LEBT', 'AL-B', '', 'AL-MOD', ?, 'active')`,
  [ago(900)]
);
db.run(
  `INSERT INTO aregoland_space_bans (id, space_id, device_id, reason, set_by, set_at, status, revoked_at)
   VALUES ('BANN-170', 'HAUS-LEBT', 'AL-B', '', 'AL-MOD', ?, 'revoked', ?)`,
  [ago(300), ago(170)]
);
db.run(
  `INSERT INTO aregoland_space_bans (id, space_id, device_id, reason, set_by, set_at, status, revoked_at)
   VALUES ('BANN-200', 'HAUS-LEBT', 'AL-B', '', 'AL-MOD', ?, 'revoked', ?)`,
  [ago(300), ago(200)]
);

// — Kontakt-Sperren —
db.run(
  `INSERT INTO aregoland_contact_bans (id, blocker_id, target_id, set_at, status)
   VALUES ('KB-AKTIV', 'AL-A', 'AL-B', ?, 'active')`,
  [ago(900)]
);
db.run(
  `INSERT INTO aregoland_contact_bans (id, blocker_id, target_id, set_at, status, revoked_at)
   VALUES ('KB-170', 'AL-A', 'AL-B', ?, 'revoked', ?)`,
  [ago(300), ago(170)]
);
db.run(
  `INSERT INTO aregoland_contact_bans (id, blocker_id, target_id, set_at, status, revoked_at)
   VALUES ('KB-200', 'AL-A', 'AL-B', ?, 'revoked', ?)`,
  [ago(300), ago(200)]
);

// — EUDI-Hash-Spuren —
db.run(`INSERT INTO deleted_eudi_traces (eudi_hash, deleted_at) VALUES (?, ?)`, ['d'.repeat(64), ago(170)]);
db.run(`INSERT INTO deleted_eudi_traces (eudi_hash, deleted_at) VALUES (?, ?)`, ['e'.repeat(64), ago(200)]);

// — Raum-Adress-Anträge —
const seedUrlRequest = (id, status, updatedDaysAgo, opts = {}) => {
  db.run(
    `INSERT INTO space_url_requests
       (id, space_id, gruender_id, slug_wish, impressum_name, impressum_address, impressum_contact,
        disclaimer_accepted_at, status, created_at, updated_at, address_removed_at)
     VALUES (?, ?, ?, ?, ?, 'Anschrift', 'kontakt@example.org', ?, ?, ?, ?, ?)`,
    [
      id, opts.spaceId ?? `HAUS-URL-${id}`, 'AL-GR', `slug-${id}`,
      opts.wiped ? '' : 'Name', ago(400), status, ago(400),
      ago(updatedDaysAgo), opts.addressRemovedAt ?? null,
    ]
  );
};
// pending, frisch bewegt → bleibt (lebender Antrag).
seedUrlRequest(101, 'pending', 5);
// pending, 200 Tage keine Bewegung → weg (sonst trüge er Name+Anschrift ewig).
seedUrlRequest(102, 'pending', 200);
// rejected vor 170 Tagen → bleibt (Beschwerdefrist läuft).
seedUrlRequest(103, 'rejected', 170, { wiped: true });
// rejected vor 200 Tagen → weg.
seedUrlRequest(104, 'rejected', 200, { wiped: true });
// approved MIT aktiver Adresse → bleibt, egal wie alt (Zweck besteht fort).
seedUrlRequest(105, 'approved', 400, { spaceId: 'HAUS-MIT-ADRESSE' });
db.run(
  `INSERT INTO public_space_urls
     (slug, space_id, granted_at, granted_by, impressum_name, impressum_address, impressum_contact)
   VALUES ('slug-105', 'HAUS-MIT-ADRESSE', ?, 'AL-GR', 'Name', 'Anschrift', 'kontakt@example.org')`,
  [ago(400)]
);
// approved OHNE Adresse, noch ungestempelt → wird gestempelt, bleibt diesen Lauf.
seedUrlRequest(106, 'approved', 400);
// approved OHNE Adresse, vor 200 Tagen gestempelt → weg.
seedUrlRequest(107, 'approved', 400, { addressRemovedAt: ago(200) });

// — Support-Antwort-Schlüssel —
const seedToken = (issue, createdDaysAgo, lastUsedDaysAgo, closedDaysAgo) => {
  db.run(
    `INSERT INTO support_reply_tokens (issue_number, token_hash, created_at, last_used_at, closed_at)
     VALUES (?, 'hash', ?, ?, ?)`,
    [
      issue, ago(createdDaysAgo),
      lastUsedDaysAgo === null ? null : ago(lastUsedDaysAgo),
      closedDaysAgo === null ? null : ago(closedDaysAgo),
    ]
  );
};
// Offen, gestern noch abgerufen → bleibt.
seedToken(201, 400, 1, null);
// Vor 20 Tagen geschlossen → bleibt (30 Tage noch nicht um).
seedToken(202, 400, 1, 20);
// Vor 40 Tagen geschlossen → weg.
seedToken(203, 400, 1, 40);
// Offen, aber seit 40 Tagen kein Abruf mehr → weg (äußerer Deckel).
seedToken(204, 400, 40, null);
// Alt-Zeile ganz ohne Stempel, vor 5 Tagen angelegt → bleibt (created_at-Rückfall).
seedToken(205, 5, null, null);
// Alt-Zeile ganz ohne Stempel, vor 40 Tagen angelegt → weg.
seedToken(206, 40, null, null);

// — Beitritts-Anfragen und die Antworten darauf (1220) —
// Vor 1220 starb die Zeile mit der Entscheidung des Gründers und brauchte
// deshalb nie eine eigene Frist. Jetzt bleibt die ANTWORT darin liegen, bis der
// Antragsteller sie abholt und quittiert — wer nie wiederkommt, ließe sie sonst
// für immer liegen (R6). Gezählt wird COALESCE(beantwortet_am, erstellt_am),
// die Frist deckt also BEIDE Zustände: auch die nie beantwortete Anfrage, die
// vor 1220 als einzige Zeile der Tabelle unbefristet stehenblieb.
const seedJoinRequest = (userId, spaceId, createdDaysAgo, answeredDaysAgo = null) => {
  db.run(
    `INSERT INTO join_requests (user_id, user_name, space_id, gruender_id, status, erstellt_am, response_action, beantwortet_am)
     VALUES (?, '', ?, 'AL-GR', ?, ?, ?, ?)`,
    [
      userId, spaceId,
      answeredDaysAgo === null ? 'pending' : 'answered',
      ago(createdDaysAgo),
      answeredDaysAgo === null ? null : 'approve',
      answeredDaysAgo === null ? null : ago(answeredDaysAgo),
    ]
  );
};
// Offen, vor 5 Tagen gestellt → bleibt (der Gründer darf sich Zeit lassen).
seedJoinRequest('JR-OFFEN-JUNG', 'haus-1', 5);
// Offen, aber seit 40 Tagen unbeantwortet → weg (der Rest, den R6 vorher offen ließ).
seedJoinRequest('JR-OFFEN-ALT', 'haus-2', 40);
// Vor 3 Tagen beantwortet, noch nicht abgeholt → bleibt (er soll sie noch bekommen).
seedJoinRequest('JR-WARTET', 'haus-3', 50, 3);
// Vor 40 Tagen beantwortet und nie abgeholt → weg.
seedJoinRequest('JR-VERFALLEN', 'haus-4', 50, 40);
// Uralt gestellt, aber GESTERN beantwortet → bleibt: gezählt wird ab der
// Antwort, nicht ab der Anfrage. Ohne COALESCE-Reihenfolge fiele genau diese
// frische Zusage weg, und zwar die eines Menschen, der lange gewartet hat.
seedJoinRequest('JR-SPAET-BEANTWORTET', 'haus-5', 300, 1);

// — Erben-Übergabe-Zeilen (1183) —
// Die einzige Frist im Lauf, die nicht an einem Zeitstempel hängt: aufgelöst =
// zweckfrei = weg. Beide Richtungen, sonst fiele ein Lauf nicht auf, der stumpf
// alles räumt — und ausgerechnet die LAUFENDE Übergabe zu killen wäre der
// teuerste Fehler (das Haus verlöre seinen Weg zu einem Erben).
const seedUebergabe = (sid, status, graceAheadDays) => {
  db.run(
    `INSERT INTO space_founder_deleted
       (space_id, old_founder_id, founder_deleted_at, grace_ends_at,
        current_heir_index, current_heir_window_ends_at, status, resolved_at, resolved_by, reason)
     VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?, 'manual')`,
    [
      sid, `AL-TOT-${sid}`, ago(5), ahead(graceAheadDays), ahead(Math.min(9, graceAheadDays)),
      status,
      status === 'awaiting_heir' ? null : ago(1),
      status === 'awaiting_heir' ? null : `AL-ERBE-${sid}`,
    ]
  );
};
// Läuft noch → bleibt, der Erben-Tick steuert sie weiter.
seedUebergabe('UEBERGABE-LAEUFT', 'awaiting_heir', 30);
// Frist längst abgelaufen, aber noch nicht abgebaut → bleibt AUCH. Sie ist der
// Auslöser, an dem `runHeirTransitionTick` den Haus-Abbau nachholt; hier
// vorweggelöscht wäre das Haus für immer halb abgebaut.
seedUebergabe('UEBERGABE-UEBERFAELLIG', 'awaiting_heir', -30);
// Aufgelöst (Bestands-Zeile von vor 1183) → weg, samt `old_founder_id`.
seedUebergabe('UEBERGABE-ANGENOMMEN', 'heir_accepted', 30);

runRetentionSweep1018();

console.log('\n--- 1018d: nach dem Fristen-Lauf ---');
const alive = (table, idCol, id) => count(`SELECT COUNT(*) FROM ${table} WHERE ${idCol} = ?`, [id]) === 1;

expect(alive('aregoland_soft_blocks', 'id', 'SB-LAEUFT'), 'Zeit-Sperre, läuft noch: bleibt');
expect(alive('aregoland_soft_blocks', 'id', 'SB-170'), 'Zeit-Sperre, 170 Tage abgelaufen: bleibt (Beschwerdefrist)');
expect(!alive('aregoland_soft_blocks', 'id', 'SB-200'), 'Zeit-Sperre, 200 Tage abgelaufen: weg');
expect(alive('aregoland_soft_blocks', 'id', 'SB-FRUEH-ZURUECK'), 'Zeit-Sperre, früh zurückgenommen aber später ablaufend: bleibt');
expect(
  alive('aregoland_soft_blocks', 'id', 'SB-IN-ESKALATIONSFENSTER'),
  'Zeit-Sperre im 90-Tage-Eskalationsfenster: bleibt (sonst fällt die Stufen-Leiter still zurück)',
);

expect(alive('aregoland_space_bans', 'id', 'BANN-AKTIV'), 'Haus-Bann, aktiv: bleibt');
expect(alive('aregoland_space_bans', 'id', 'BANN-170'), 'Haus-Bann, 170 Tage aufgehoben: bleibt');
expect(!alive('aregoland_space_bans', 'id', 'BANN-200'), 'Haus-Bann, 200 Tage aufgehoben: weg');

expect(alive('aregoland_contact_bans', 'id', 'KB-AKTIV'), 'Kontakt-Sperre, aktiv: bleibt');
expect(alive('aregoland_contact_bans', 'id', 'KB-170'), 'Kontakt-Sperre, 170 Tage aufgehoben: bleibt');
expect(!alive('aregoland_contact_bans', 'id', 'KB-200'), 'Kontakt-Sperre, 200 Tage aufgehoben: weg');

expect(alive('deleted_eudi_traces', 'eudi_hash', 'd'.repeat(64)), 'EUDI-Spur, 170 Tage: bleibt');
expect(!alive('deleted_eudi_traces', 'eudi_hash', 'e'.repeat(64)), 'EUDI-Spur, 200 Tage: weg');

expect(alive('space_url_requests', 'id', 101), 'Adress-Antrag, offen und frisch: bleibt');
expect(!alive('space_url_requests', 'id', 102), 'Adress-Antrag, offen und 200 Tage unbewegt: weg');
expect(alive('space_url_requests', 'id', 103), 'Adress-Antrag, 170 Tage abgelehnt: bleibt');
expect(!alive('space_url_requests', 'id', 104), 'Adress-Antrag, 200 Tage abgelehnt: weg');
expect(alive('space_url_requests', 'id', 105), 'Adress-Antrag, Adresse noch aktiv: bleibt');
expect(alive('space_url_requests', 'id', 106), 'Adress-Antrag, Adresse gerade weggefallen: bleibt (frisch gestempelt)');
expect(!alive('space_url_requests', 'id', 107), 'Adress-Antrag, Adresse vor 200 Tagen weg: weg');

// Der Stempel muss WIRKLICH gesetzt worden sein — sonst liefe die Frist nie an
// und 106 bliebe für immer stehen.
const stamped = db.exec(`SELECT address_removed_at FROM space_url_requests WHERE id = 106`);
expect(
  stamped.length && stamped[0].values.length && !!stamped[0].values[0][0],
  'Adress-Wegfall wurde gestempelt (sonst liefe die Frist nie an)'
);
// Und der Stempel darf bei einem Antrag mit aktiver Adresse NICHT gesetzt sein.
const notStamped = db.exec(`SELECT address_removed_at FROM space_url_requests WHERE id = 105`);
expect(
  notStamped.length && notStamped[0].values.length && !notStamped[0].values[0][0],
  'Antrag mit aktiver Adresse bleibt ungestempelt'
);

expect(alive('support_reply_tokens', 'issue_number', 201), 'Support-Schlüssel, offen und benutzt: bleibt');
expect(alive('support_reply_tokens', 'issue_number', 202), 'Support-Schlüssel, 20 Tage geschlossen: bleibt');
expect(!alive('support_reply_tokens', 'issue_number', 203), 'Support-Schlüssel, 40 Tage geschlossen: weg');
expect(!alive('support_reply_tokens', 'issue_number', 204), 'Support-Schlüssel, 40 Tage unbenutzt: weg');
expect(alive('support_reply_tokens', 'issue_number', 205), 'Support-Schlüssel, Alt-Zeile 5 Tage alt: bleibt');
expect(!alive('support_reply_tokens', 'issue_number', 206), 'Support-Schlüssel, Alt-Zeile 40 Tage alt: weg');

expect(alive('join_requests', 'user_id', 'JR-OFFEN-JUNG'), 'Beitritts-Anfrage, 5 Tage offen: bleibt');
expect(!alive('join_requests', 'user_id', 'JR-OFFEN-ALT'), 'Beitritts-Anfrage, 40 Tage unbeantwortet: weg');
expect(alive('join_requests', 'user_id', 'JR-WARTET'), 'Antwort wartet seit 3 Tagen auf Abholung: bleibt');
expect(!alive('join_requests', 'user_id', 'JR-VERFALLEN'), 'Antwort seit 40 Tagen nie abgeholt: weg');
expect(alive('join_requests', 'user_id', 'JR-SPAET-BEANTWORTET'), 'alt gestellt, gestern beantwortet: bleibt (ab der Antwort gezählt)');

expect(alive('space_founder_deleted', 'space_id', 'UEBERGABE-LAEUFT'), 'Übergabe läuft: bleibt');
expect(
  alive('space_founder_deleted', 'space_id', 'UEBERGABE-UEBERFAELLIG'),
  'Übergabe überfällig, aber nicht abgebaut: bleibt (Auslöser für den Erben-Tick)',
);
expect(
  !alive('space_founder_deleted', 'space_id', 'UEBERGABE-ANGENOMMEN'),
  'Übergabe angenommen: weg (Bestands-Zeile von vor 1183, samt old_founder_id)',
);

// Zweiter Lauf: idempotent, und der frisch gestempelte 106 darf NICHT sofort
// nachfallen (sein Stempel ist von jetzt, nicht von vor 182 Tagen).
runRetentionSweep1018();
expect(alive('space_url_requests', 'id', 106), 'Zweiter Lauf: frisch gestempelter Antrag fällt nicht sofort nach');
expect(alive('aregoland_soft_blocks', 'id', 'SB-170'), 'Zweiter Lauf: idempotent');

db.close();
console.log(failed === 0 ? '\nAlle Smoke-Asserts grün.' : `\n${failed} Smoke-Assert(s) fehlgeschlagen.`);
process.exit(failed === 0 ? 0 : 1);
