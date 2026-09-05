// Test-Helfer: legt die GRÜNDER-ANKER-Zeile eines Hauses an (`space_subscriptions`).
//
// Warum es den seit Deckblatt 1273 (Schritt R) braucht: `POST /space-node/claim`
// nimmt einen Knoten nur noch vom GRÜNDER des genannten Hauses an. Wer der ist,
// liest der Server aus dem Anker bzw. dem Verzeichnis-Eintrag (`getSpaceFounderId`).
// Vorher stand die Haus-Kennung im Claim auf blosse Behauptung — ein Fremder band
// seinen Knoten an ein fremdes Haus und bekam dessen Verkehr.
//
// Prüfläufe, die einen Knoten setzen, müssen ihr Haus also erst verankern — genau
// wie die App es tut (`initSpaceSubscription` läuft bei der Gründung UND bei jedem
// Öffnen eines eigenen Hauses). Ein Gründer, der sein Haus nie verankert hat, ist
// in der App kein normaler Zustand, sondern der Rest eines fehlgeschlagenen
// Aufrufs.
//
// BEDINGUNG: die Gründer-Identität muss VOR dem Server-Start feststehen und in
// `AREGOLAND_ACCOUNT_FSK` mit einer ausreichenden Stufe stehen — der Anker-Weg
// hat einen Alters-Riegel (`space:create`). Ohne die Stufe kommt 403, und der
// Prüflauf wäre rot aus einem Grund, der mit seinem Gegenstand nichts zu tun hat.

import { createHash, randomBytes } from 'crypto';
import Database from 'better-sqlite3';

/**
 * Eine Haus-Kennung, die an `gruenderId` gebunden ist — die Form, die der Server
 * seit Deckblatt 1525 Schritt C für ein ihm UNBEKANNTES Haus verlangt
 * (`spaceIdBindsTo` in `server.js`).
 *
 * Vorher tippten die Prüfläufe ihre Kennungen von Hand (`space-kid-gegruendet`).
 * Genau diese Bestands-Form weist der Server jetzt ab, wenn er das Haus noch
 * nicht kennt: liesse er sie durch, könnte ein Fremder einfach eine frei
 * gewählte Kennung nehmen und das Vorab-Besetzen liefe unverändert weiter.
 *
 * `label` geht NICHT in die Kennung ein — die Form ist streng (32 Hex Zufall +
 * 24 Hex Marker), ein sprechender Teil hat darin keinen Platz. Es dient nur der
 * Lesbarkeit am Aufrufer und macht aus dem Zufall einen FESTEN Wert, damit zwei
 * Läufe desselben Tests dieselbe Kennung sehen. Wer echten Zufall will, lässt
 * `label` weg.
 *
 * Nachgebaut, nicht importiert: `server.js` ist ein laufender Dienst, kein
 * Modul, aus dem sich eine Funktion ziehen liesse. Dass beide Seiten dieselbe
 * Zeichenkette hashen, hält der Prüflauf `haus-kennung-bindung.smoke.mjs` fest —
 * er misst gegen den ECHTEN Server, nicht gegen diese Zeilen.
 */
export function gebundeneHausKennung(gruenderId, label) {
  const hex = String(gruenderId).replace(/^AC-/i, '').replace(/-/g, '').toLowerCase();
  // Laut, nicht still. Der Server prueft die Gruender-Kennung mit `deviceIdHex`
  // und bekommt fuer alles, was kein reines Hex ist, `null` — die Bindung
  // schlaegt dann fehl und der Anker antwortet 403, ohne zu sagen warum.
  // Genau da lief ich hinein: die Prueflauf-Identitaeten heissen `.id`, nicht
  // `.deviceId`, und `undefined` ergab hier klaglos einen Marker. Ein Wurf an
  // dieser Stelle nennt die Ursache sofort, statt sie in ein 403 zu verwandeln.
  if (!/^[0-9a-f]+$/.test(hex)) {
    throw new Error(
      `gebundeneHausKennung: unbrauchbare Gruender-Kennung ${JSON.stringify(gruenderId)} — ` +
      `erwartet wird die Geraete-Kennung als Hex (bei makeIdentity ist das \`.id\`, nicht \`.deviceId\`)`,
    );
  }
  // Fester Zufalls-Anteil aus dem Label (nur für die Wiederholbarkeit), sonst echter.
  const rand = label
    ? createHash('sha256').update(`test-rand|${label}`, 'utf8').digest('hex').slice(0, 32)
    : randomBytes(16).toString('hex');
  const marker = createHash('sha256')
    .update(`aregoland-space-id-v1|${rand}|${hex}`, 'utf8')
    .digest('hex').slice(0, 24);
  return `space-${rand}-${marker}`;
}

/**
 * Saet eine Anker-Zeile direkt in die Datenbank — der einzige Weg, ein Haus in
 * der BESTANDS-Kennungsform herzustellen, seit 1525 Schritt C.
 *
 * Ueber einen Endpunkt geht das nicht mehr: eine Kennung, die der Server noch
 * nicht kennt, muss an ihren Gruender gebunden sein, und `space-alt-1273` ist
 * das nicht. Genau darum braucht ein Prueflauf, der die BESTANDS-Zusage misst
 * („ein Haus, das der Server schon kennt, laeuft unveraendert weiter"), diesen
 * Weg — sonst koennte er den Fall gar nicht mehr herstellen.
 *
 * Muss VOR dem Server-Start laufen: `pragma user_version` haelt den Server
 * davon ab, beim Hochfahren alle Tabellen zu verwerfen (server.js, 376m).
 *
 * Liegt hier und nicht im Prueflauf selbst, weil `better-sqlite3` eine
 * Abhaengigkeit des signaling-servers ist — aus `tests/` heraus laesst sie sich
 * nicht aufloesen.
 */
export function saeAnkerZeile(dbPfad, spaceId, gruenderId) {
  const seed = new Database(dbPfad);
  seed.pragma('user_version = 2');
  seed.exec(`
    CREATE TABLE IF NOT EXISTS space_subscriptions (
      space_id TEXT PRIMARY KEY, gruender_id TEXT NOT NULL, paid_until TEXT DEFAULT NULL,
      auto_renew INTEGER NOT NULL DEFAULT 1, pay_status TEXT NOT NULL DEFAULT 'trial',
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
  `);
  const jetzt = new Date().toISOString();
  seed.prepare(`INSERT OR IGNORE INTO space_subscriptions
    (space_id, gruender_id, pay_status, created_at, updated_at) VALUES (?, ?, 'active', ?, ?)`)
    .run(spaceId, gruenderId, jetzt, jetzt);
  seed.close();
}

export async function signiere(privateKey, data) {
  const sig = await globalThis.crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' }, privateKey, new TextEncoder().encode(data),
  );
  return Buffer.from(sig).toString('base64');
}

/**
 * Verankert `spaceId` auf `gruenderId`. Wirft mit klarem Text, wenn der Server
 * ablehnt — ein still übergangener Fehlschlag würde erst viel später als
 * unerklärliches `403` beim Knoten-Binden auftauchen.
 */
export async function verankereHaus(base, spaceId, gruenderId, { privateKey, publicKeyJwk }) {
  const timestamp = Date.now();
  const res = await fetch(`${base}/spaces/${encodeURIComponent(spaceId)}/subscription`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      gruender_id: gruenderId, timestamp,
      signature: await signiere(privateKey, `space-sub-init|${spaceId}|${gruenderId}|${timestamp}`),
      gruender_public_key_jwk: publicKeyJwk,
    }),
  });
  if (res.status !== 200) {
    const text = await res.text().catch(() => '');
    throw new Error(`Gründer-Anker für ${spaceId} nicht angelegt (${res.status}): ${text}`);
  }
}

/**
 * Publiziert die haus-weite ANWESENHEITS-LISTE (`__call__`) über den echten,
 * signierten Endpunkt `/space-channel-acl` — genau wie es das Gründer-Gerät bei
 * jeder Änderung an der Mitglieder-Liste tut.
 *
 * Warum das seit Deckblatt 1535 mehr Prüfläufe brauchen: der Beitritt zu
 * `space-meta:` und `space-mls:` hängt nicht mehr an einer nachgewiesenen
 * Sitzung, sondern an der ZUGEHÖRIGKEIT — Gründer (über sein Konto aufgelöst)
 * oder in dieser Liste. Ein Prüflauf, dessen Absender nur „irgendwer" ist,
 * kommt in diese Räume nicht mehr hinein und bekommt dort auch nichts mehr
 * zugestellt.
 *
 * Und hier statt in jedem Lauf noch einmal, weil die Normalisierung vor dem
 * Hash BIT-IDENTISCH zu Client und Server sein muss (`aclsHash` in server.js).
 * Drei Abschriften derselben Sortier- und Filter-Regel sind drei Stellen, die
 * beim nächsten Umbau auseinanderlaufen — und der Fehlschlag sähe dann aus wie
 * ein kaputter Riegel statt wie ein kaputter Prüflauf.
 *
 * `acls` ist wahlweise die volle Kanal-Liste oder — der Normalfall — nur die
 * Kennungen, die in die Anwesenheits-Liste gehören.
 */
export async function publiziereAnwesenheitsListe(
  base, spaceId, gruenderId, { privateKey, publicKeyJwk }, mitgliedsIds, extraAcls = [],
) {
  const acls = [{ channel_id: '__call__', reader_ids: mitgliedsIds.map(String) }, ...extraAcls];
  const norm = acls
    .map((e) => ({ c: String(e.channel_id ?? ''), r: [...(e.reader_ids ?? [])].map(String).sort() }))
    .filter((e) => e.c)
    .sort((a, b) => (a.c < b.c ? -1 : a.c > b.c ? 1 : 0));
  const digest = await globalThis.crypto.subtle.digest(
    'SHA-256', new TextEncoder().encode(JSON.stringify(norm)),
  );
  const aclsHash = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  const version = Date.now();
  const timestamp = Date.now();
  const res = await fetch(`${base}/space-channel-acl`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      space_id: spaceId, gruender_id: gruenderId, version, timestamp, acls,
      signature: await signiere(privateKey,
        `space-channel-acl|${spaceId}|${gruenderId}|${version}|${aclsHash}|${timestamp}`),
      gruender_public_key_jwk: publicKeyJwk,
    }),
  });
  if (res.status !== 200) {
    const text = await res.text().catch(() => '');
    throw new Error(`Anwesenheits-Liste für ${spaceId} nicht publiziert (${res.status}): ${text}`);
  }
}
