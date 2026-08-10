/**
 * Arego Chat — Signaling Server v5
 *
 * HTTP:
 *  POST /code          → Kurzcode registrieren (in-memory + DB, TTL 5 Min, 6-stellig; QR = derselbe Code)
 *  GET  /code/:c       → Kurzcode einlösen (single-use, sofort gelöscht)
 *
 *  POST /sym-pairing/:targetId → Sym-Pairing-Envelope an inbox:<targetId> (1263a)
 *
 *  POST /spaces        → Öffentlichen Space registrieren / aktualisieren (Heartbeat)
 *  GET  /spaces        → Alle öffentlichen Spaces abrufen (sortierbar)
 *  GET  /api/public-stats → Transparenz-Stats (1138, anonym, Snapshot stündlich)
 *  GET  /spaces/tags   → Alle einzigartigen Tags
 *  DELETE /spaces/:id  → Space aus öffentlicher Liste entfernen
 *
 *  POST /spaces/:id/subscribe              → Anonymer Calendar-Abo (opaker Token)
 *  DELETE /spaces/:id/subscribe/:token     → Abmeldung
 *  POST /spaces/:id/calendar-broadcast     → Event-Snapshot pushen (Gründer-signiert)
 *  GET  /spaces/:id/calendar-feed?token=…  → Subscriber pulled Events
 *
 *  POST /spaces/:id/caldav-token            → Externen CalDAV-ICS-Feed aktivieren/regenerieren (Gründer)
 *  DELETE /spaces/:id/caldav-token          → Externen CalDAV-ICS-Feed deaktivieren (Gründer)
 *  GET  /spaces/:id/calendar.ics?token=…    → RFC 5545 iCalendar-Feed für Drittanbieter (read-only)
 *
 *  POST /join-request          → Beitrittsanfrage stellen
 *  GET  /join-requests/:id     → Ausstehende Anfragen für Gründer
 *  POST /join-request/respond  → Anfrage genehmigen oder ablehnen
 *
 *  POST /fsk/heartbeat          → Lebenszeichen des Hauses (hält Hand-Freigabe aktiv, 30-Tage-Frist)
 *  GET  /fsk/status/:id         → FSK-Status eines Spaces prüfen (Hand-Freigabe + Lebenszeichen)
 *
 *  POST /support               → Support-Nachricht als Forgejo-Issue/Kommentar
 *                                (anonym, optional Screenshots, 15-Min-Aggregation
 *                                über issue_number-Parameter vom Client gesteuert)
 *  POST /support/close         → Forgejo-Issue schließen (für KZ-Poller bei „erledigt")
 *
 *  GET  /push/vapid-public-key  → Öffentlicher VAPID-Schlüssel für Web-Push (350a)
 *  POST /push/register          → Push-Token/Abo registrieren (ECDSA-signiert; fcm | webpush)
 *  POST /push/wakeup            → Leeren Wakeup-Push an Arego-ID senden
 *                                 (+ Selbst-Test: `test` nur ans eigene Gerät,
 *                                  `delay_ms` schiebt ihn ein paar Sekunden auf)
 *  POST /push/sync-wakeup       → STILLER Geräte-Abgleich-Weckruf an eigenes Gerät (483g)
 *  POST /push/call              → High-Priority-Anruf-Push an Arego-ID (Kinderschutz)
 *  POST /push/cancel            → Anruf zurücknehmen, klingelnde Notification wegräumen (424n)
 *  POST /push/reject            → Anruf abgelehnt → Anrufer-Wählbildschirm verstummen (440an)
 *  POST /call/guardian-targets  → lebende Verwalter-/Kind-Geräte auflösen (635 Schicht 1; nur auflösen, kein Speicher)
 *  POST /push/reminders         → Reminder-Feuerzeiten synchronisieren (350b, inhaltsfrei)
 *  DELETE /push/register        → Push-Token/Abo deregistrieren (ECDSA-signiert)
 *
 *  (379e: /prekeys* und /mls/keypackages* entfernt — kein Server-Schlüssel-Vorrat
 *   mehr; Erstkontakt-Schlüssel werden direkt P2P beim Verbinden ausgetauscht.)
 *
 *  POST /child-settings                 → Verwalter setzt die drei Kind-Schalter (ECDSA-signiert):
 *                                        calls_enabled, max_call_participants, nickname_self_edit
 *  POST /child-settings/update          → Verwalter ändert Kind-Einstellung (ECDSA-signiert)
 *  POST /child-settings/account-anchor  → Verwalter holt den Konto-Anker seines Kindes (< FSK 12, ECDSA-signiert)
 *  POST /child-settings/approve-contact → Verwalter genehmigt fremden Kontakt für Kind (ECDSA-signiert)
 *  GET  /child-settings/audit/:child_id  → Audit-Log abrufen (Verwalter + Kind ab FSK 12)
 *  POST /child-settings/remove-guardian → Kind ab FSK 12 entfernt einen Verwalter (987h)
 *  (483h: GET /child-settings/pending entfernt — kein Server-Offline-Puffer mehr;
 *   Verwalter→Kind-Zustellung läuft P2P Hold-und-Pull, guardian-delivery-outbox.ts)
 *  GET  /child-settings/export/:child_id  → DSGVO Art. 20 Datenexport
 *  DELETE /child-settings/data/:child_id  → DSGVO Art. 17 Löschung ohne Vorbehalt
 *
 * WebSocket:
 *  Räume vom Typ "chat:…" / normale IDs → max 2 Peers (P2P Chat)
 *  Räume vom Typ "inbox:<deviceId>"      → bis zu 50 Peers, nur Live-Zustellung
 *  (379a: kein Offline-Puffer — Empfänger offline heißt: Sender hält lokal und
 *   versucht später erneut)
 *
 * Presence:
 *  update_presence     → als online markieren + Kontakte beobachten
 *  presence_update     → Server-Push wenn beobachteter Kontakt online/offline geht
 *  DSGVO: nur aktueller Status im RAM, kein Verlauf, kein Timestamp.
 *         Bei Disconnect sofort gelöscht.
 *
 * Space-Calls (Multi-Party, Mesh, harter 8er-Cap):
 *  join room "space-call:{spaceId}" → Call beitreten (Mesh, max MAX_SPACE_CALL_PARTICIPANTS)
 *  space_call_sdp        → SDP Offer/Answer an Ziel-Teilnehmer
 *  space_call_ice        → ICE Candidate an Ziel-Teilnehmer
 *  space_call_leave      → Call verlassen
 *  space_call_mute_remote → Moderator mutet Teilnehmer
 *  space_call_kick       → Moderator kickt Teilnehmer
 *  Server hat reine Signaling-Rolle (SDP/ICE = Adress-Handshake). Bild/Ton fliesst
 *  direkt zwischen Peers, niemals über den Server. Knoten (Card 6.73) bekommen
 *  jeden space_call_*-Frame zusätzlich als Kopie (Replay-Puffer für Spätzünder).
 *  DSGVO: nur RAM, keine Persistenz, keine Logs. Bei Disconnect sofort gelöscht.
 *
 * Datenschutz: kein Logging, kein Disk-Speicher für Chats.
 *              Öffentliche Spaces in SQLite — nur vom Gründer freigegebene Daten.
 *              Auth per WebSocket-Handshake: Session im RAM, keine Header-Prüfung.
 */

import { createServer } from 'http';
import { request as httpsRequest } from 'https';
import { WebSocketServer } from 'ws';
import { readFileSync, existsSync, statSync } from 'fs';
import { openDb } from './db.js';
import {
  testConnection as testStorage,
  uploadFile,
  getFileUrl,
  getUploadUrl,
  deleteFile,
} from './storage.js';
import { createHmac, randomBytes as nodeRandomBytes, createHash as nodeCreateHash, randomUUID, timingSafeEqual, X509Certificate } from 'crypto';
import { loadOrCreateVapidKeys, sendWebPush } from './web-push.js';
// 990 — Erkennung „Anliegen endgültig abgeschlossen" (siehe support-final.js).
import { supportTicketFinalClosed, stripSupportFinalMarker } from './support-final.js';
// 1001a — vereinheitlichte AL-ID-Form + die beiden Sperrlisten (al-id-policy.js).
import { canonAlId, alIdCanonSql, alIdWordBlock, normalizeWishAlId, canonVoucherCode } from './al-id-policy.js';

const PORT = process.env.PORT || 3001;
const CHARSET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const DB_PATH = process.env.DB_PATH || './spaces.db';

// 1261a: Versions-Manifest-Endpoint. INSTANCE_ID kommt aus der systemd-Unit
// (prod=Live-Container Port 3001, dev=Test-Container Port 3002). Wenn nicht
// gesetzt, fällt der Channel auf "live" zurück.
const INSTANCE_ID = (process.env.INSTANCE_ID || 'prod').toLowerCase();
const VERSION_CHANNEL = INSTANCE_ID === 'dev' ? 'test' : 'live';
const VERSION_DATA_DIR = process.env.VERSION_DATA_DIR || '/home/node/app/data';
const VERSION_MANIFEST_PATH = `${VERSION_DATA_DIR}/version-${INSTANCE_ID}.json`;
const NATIVE_VERSION_PATH = `${VERSION_DATA_DIR}/native-version-${INSTANCE_ID}.json`;
// 1261d: Known-Commits-Window pro Channel (eine sha pro Zeile, juengster oben).
// restart-frontend.sh schreibt den jeweils neuen Bundle-Commit hier rein,
// alte Eintraege werden auf KNOWN_COMMITS_LIMIT getrimmt. Server liest pro
// Request frisch (zwischengespeichert via mtime-Check, siehe readKnownCommits).
const KNOWN_COMMITS_PATH = `${VERSION_DATA_DIR}/known-commits-${INSTANCE_ID}.log`;
const KNOWN_COMMITS_LIMIT = 20;
const INACTIVITY_DAYS = 30;

// ── Aufbewahrungs-Fristen der Datenarten, die Konto und Haus überleben (1018d) ──
//
// R6 verlangt für JEDE Datenart eine feste Frist, nach der sie von selbst
// verschwindet. Vier Datenarten hatten gar keine: Sperren/Banns, die EUDI-Hash-
// Spur, Raum-Adress-Anträge und die Support-Antwort-Schlüssel. Sie bekommen hier
// eine — und zwar keine gewürfelte:
//
// SECHS MONATE überall dort, wo wir eine Entscheidung ÜBER EINEN MENSCHEN
// getroffen haben oder eine Identitäts-Spur halten. Der DSA nennt diese Zahl
// zweimal unabhängig voneinander:
//   * Art. 20 gibt dem Betroffenen MINDESTENS sechs Monate, um gegen eine
//     Moderations-Entscheidung Beschwerde einzulegen. Kürzer dürfen wir eine
//     Sperre nicht wegräumen — sonst könnten wir eine fristgerechte Beschwerde
//     gar nicht mehr prüfen.
//   * Art. 30 lässt Unternehmer-Angaben genau sechs Monate nach Ende des
//     Verhältnisses stehen und verlangt danach die Löschung.
// Länger als sechs Monate müssen wir in keinem der beiden Fälle.
//
// Die Impressumspflicht (§ 5 DDG) erzwingt NICHTS Längeres: sie verlangt, das
// Impressum anzuzeigen, SOLANGE der Dienst läuft — eine Aufbewahrungspflicht
// danach gibt es nicht. Die sechs Monate kommen also auch beim Raum-Adress-
// Antrag aus dem DSA, nicht aus § 5 DDG.
//
// 182 Tage = ein halbes Jahr auf Tagesbasis. Bewusst NICHT „180" wie die
// Konto-Inaktivität: dort ist die 6-Monats-Angabe eine Hausnummer, hier ist sie
// eine Rechtsfrist, die nicht zu kurz ausfallen darf.
const DSA_DECISION_RETENTION_MS = 182 * 24 * 60 * 60 * 1000;
// Der Support-Antwort-Schlüssel ist keine Entscheidung über einen Menschen,
// sondern ein reiner Zugangs-Prüfwert. Ist sein Anliegen erledigt, hat er keinen
// Grund weiterzuleben — kein Gesetz verlangt hier mehr.
const SUPPORT_TOKEN_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

// ── FSK-Senkung eines Hauses: nur per Hand, kein Selbst-Freischalten (366ad) ──
//
// Aras-Entscheidung (366ab/366ac/366ad): Ein Haus kann seine Altersfreigabe
// (FSK) NICHT mehr selbst herabsetzen. Es gibt keinen Freischaltcode, kein
// Admin-Token-Tor, kein Selbst-Einlösen mehr (die früheren /fsk/generate +
// /fsk/redeem sind raus). Ablauf:
//   1. Der Gründer stellt einen Schutz-Antrag (Forgejo-Issue 'schutz-antrag',
//      SpacesScreen) — das bleibt.
//   2. CC/Aras prüft den Antrag von Hand.
//   3. Sagt Aras Ja, trägt der Developer das Haus hier per Hand ein
//      ('<space_id>': 6|12|16). Das ist die einzige Stelle, die eine Freigabe
//      setzt — git-auditierbar, kein Laufzeit-Geheimnis.
// Fehlt ein Haus hier, gilt FSK 18 (keine Senkung).
//
// LEBENSZEICHEN / AUTO-RÜCKSETZUNG (366ad, Aras): Die Freigabe bleibt nur
// aktiv, solange das Haus ein Lebenszeichen sendet (POST /fsk/heartbeat, vom
// Gründer-Gerät). 30 Tage ohne Lebenszeichen → Haus gilt als inaktiv →
// GET /fsk/status liefert wieder FSK 18 (Freigabe fällt automatisch weg).
// Die Lebenszeichen-Zeit lebt in fsk_approved_spaces.letzter_heartbeat; die
// Zeile wird bei Inaktivität NICHT gelöscht (sonst würde ein Server-Neustart
// sie über reconcileFskApprovals wiederbeleben) — stattdessen prüft der Status
// die Frist live. Eine erneute Freigabe nach Ablauf: Eintrag aus der Liste
// nehmen (Reconcile löscht die Zeile), dann wieder eintragen (frisches Fenster).
// Bei tausenden Häusern später automatisieren (Aras, 366ab).
const MANUAL_FSK_APPROVALS = {
  // '<space_id>': 6,   // Beispiel — vom Developer nach geprüftem Schutz-Antrag gesetzt
};

// Server-seitiger Override (Operator-Hand, .env: AREGOLAND_FSK_APPROVALS als
// JSON-Objekt {"<space_id>": 12}). Gleiche Vertrauensebene wie die Code-Liste
// (nur wer Server-Zugriff hat), kein Client-Weg. Dient v.a. Tests/Ops; die
// kanonische Pflege ist die Code-Liste oben.
const FSK_APPROVALS = (() => {
  const merged = { ...MANUAL_FSK_APPROVALS };
  try {
    const raw = process.env.AREGOLAND_FSK_APPROVALS;
    if (raw) {
      const parsed = JSON.parse(raw);
      for (const [spaceId, stufe] of Object.entries(parsed)) {
        if ([6, 12, 16].includes(stufe)) merged[spaceId] = stufe;
      }
    }
  } catch { /* ungültiges JSON ignorieren */ }
  return merged;
})();

// Beim Start: fsk_approved_spaces an FSK_APPROVALS angleichen.
// - Neue Freigaben → Zeile mit frischem Lebenszeichen anlegen (INSERT OR IGNORE
//   refresht eine vorhandene Zeile NICHT, damit ein abgelaufenes Lebenszeichen
//   nicht durch einen Neustart wiederbelebt wird).
// - Freigaben, die nicht mehr in der Liste stehen → Zeile löschen (= zurück auf
//   FSK 18).
function reconcileFskApprovals() {
  if (!db) return;
  const now = new Date().toISOString();
  const ids = Object.keys(FSK_APPROVALS);
  for (const spaceId of ids) {
    const stufe = FSK_APPROVALS[spaceId];
    // freischaltcode/code_* sind NOT NULL (Alt-Schema) — Platzhalter setzen.
    db.run(
      `INSERT OR IGNORE INTO fsk_approved_spaces
         (space_id, fsk_stufe, freischaltcode, code_erstellt_am, code_gueltig_bis, code_eingeloest, letzter_heartbeat, gruender_id)
       VALUES (?, ?, '', ?, ?, 1, ?, NULL)`,
      [spaceId, stufe, now, now, now]
    );
    // Stufe nachziehen, falls der Developer den Wert in der Liste geändert hat.
    db.run(`UPDATE fsk_approved_spaces SET fsk_stufe = ? WHERE space_id = ?`, [stufe, spaceId]);
  }
  // Nicht (mehr) freigegebene Häuser entfernen → FSK 18.
  if (ids.length > 0) {
    const placeholders = ids.map(() => '?').join(',');
    db.run(`DELETE FROM fsk_approved_spaces WHERE space_id NOT IN (${placeholders})`, ids);
  } else {
    db.run(`DELETE FROM fsk_approved_spaces`);
  }
}

// ── Verbindlicher FSK-Schutz-Boden eines Hauses (524c, Fälschungsschutz) ──────
//
// Die EINZIGE Wahrheit, wie tief die Altersfreigabe eines Hauses sinken darf:
// genau die per Hand geprüfte Freigabe (FSK_APPROVALS, git-auditierbar) UND nur,
// solange das Haus ein frisches Lebenszeichen sendet (<30 Tage). Sonst gilt der
// strengste Wert FSK 18 (keine Senkung).
//
// 524c (Aras-Hinweis in 521): Ein Haus darf seine FSK nicht per Manipulation
// runtersetzen, um Kinder an strengere Inhalte zu lassen. Genau dieser Boden ist
// der Schutz-Anker. Sowohl POST /spaces (was der Gründer ans Verzeichnis meldet)
// als auch GET /spaces (was das Verzeichnis ausliefert) heben jede gemeldete oder
// gespeicherte FSK auf diesen Boden an. Damit greift der alte Angriff — im
// Request-Body einfach `fsk: 6` schicken, auch per direktem API-Aufruf am UI
// vorbei — nicht mehr: ohne legitime Hand-Verifikation bleibt es bei FSK 18.
// Strenger als der Boden (höhere FSK) darf der Gründer jederzeit gehen.
//
// Gleiche Logik wie GET /fsk/status (das die Helferfunktion mitnutzt) — eine
// Quelle der Wahrheit für „darf dieses Haus unter 18?".
function effectiveApprovedFsk(spaceId) {
  if (!db) return 18;
  const stufe = FSK_APPROVALS[spaceId];
  if (!stufe) return 18; // nicht hand-freigegeben → kein Absenken
  const rows = db.exec(`SELECT letzter_heartbeat FROM fsk_approved_spaces WHERE space_id = ?`, [spaceId]);
  const letzter_heartbeat = rows.length && rows[0].values.length ? rows[0].values[0][0] : null;
  const heartbeatAge = letzter_heartbeat ? Date.now() - new Date(letzter_heartbeat).getTime() : Infinity;
  return heartbeatAge > 30 * 24 * 60 * 60 * 1000 ? 18 : stufe;
}
const FORGEJO_BASE = process.env.FORGEJO_BASE || 'https://forgejo.aregoland.de';
const FORGEJO_REPO = process.env.FORGEJO_REPO || 'Aregoland/aregoland';
// 565e: Support-Tickets landen in einem EIGENEN, PRIVATEN Repo (nur Team sieht
// sie), getrennt vom oeffentlichen Code-Repo (FORGEJO_REPO bleibt unveraendert
// oeffentlich — AGPL/Transparenz). Nur die /support-Endpunkte nutzen dieses Repo;
// Release-Downloads und Raum-URL-Antraege bleiben auf FORGEJO_REPO.
const FORGEJO_SUPPORT_REPO = process.env.FORGEJO_SUPPORT_REPO || 'Aregoland/aregoland-support';
const FORGEJO_SUPPORT_BOT_TOKEN = process.env.FORGEJO_SUPPORT_BOT_TOKEN || '';

// 449c: TURN-Zugangsdaten werden server-seitig ausgegeben (Endpoint
// GET /turn-credentials). HMAC-SHA1 über das coturn static-auth-secret wird HIER
// gerechnet — das Geheimnis bleibt in der Server-Env (TURN_SECRET, KEIN
// VITE_-Prefix) und landet nie im Browser-Bundle. Früher lag es als
// VITE_TURN_SECRET im Bundle (auslesbar → Fremd-Nutzung des Relays).
// TTL 1h (DSGVO Auflage 3). Fehlt das Secret, liefert der Endpoint eine leere
// urls-Liste → Client fällt auf reines STUN zurück.
const TURN_SECRET = process.env.TURN_SECRET || '';
const TURN_HOST = process.env.TURN_HOST || '';
// 550a: Eigener STUN-Host (Souveränität, Säule 5 — ersetzt Google-STUN im Client).
// coturn macht STUN+TURN auf demselben Knoten; STUN braucht keine Zugangsdaten,
// darum getrennt ausgewiesen und auch ohne TURN_SECRET nutzbar. Default = TURN_HOST.
const STUN_HOST = process.env.STUN_HOST || TURN_HOST;
const TURN_TTL = 60 * 60;
const SUPPORT_LABEL_DEFAULTS = ['triage', 'support'];

// 566b — unsichtbare Markierung (HTML-Kommentar, im gerenderten Markdown nicht
// sichtbar) an JEDER vom Nutzer geschriebenen Support-Nachricht. So lassen sich
// beim Antwort-Abruf (GET /support/replies) die Nutzer-Nachrichten von den
// Team-Antworten trennen: Team-Antworten (aus der KZ/forgejo-antwort oder direkt
// im Forgejo getippt) tragen diese Markierung NICHT. Beide Seiten schreiben mit
// demselben Bot-Token, ein Autoren-Vergleich allein würde sie nicht trennen.
const SUPPORT_USER_MARKER = '<!-- al-user -->';

// Aufgabe 375: Cache für /api/downloads (Forgejo-Release-Assets). Releases sind
// selten — 10 Min Cache reicht, hält die Forgejo-API von Last frei.
const DOWNLOADS_CACHE_TTL_MS = 10 * 60 * 1000;
let _downloadsCache = { at: 0, data: null };

// Aufgabe 493: Cache für /api/desktop-update (Tauri-Update-Manifest der
// Desktop-Hülle). Gleiche Idee wie /api/downloads — Releases ändern sich
// selten, der Cache hält die Forgejo-API + den .sig-Abruf von Last frei.
// `fetched` trennt „noch nie geladen" von „geladen, aber kein Release" (data
// === null), damit auch der Null-Fall gecacht wird.
let _desktopUpdateCache = { at: 0, fetched: false, data: null };

// Klassifiziert ein Release-Asset zu einem Betriebssystem + Anzeigelabel für den
// Download-Tab (Aufgabe 375). Liefert null für Dateien, die der Nutzer nicht
// direkt installiert (AAB = nur Play Store, SHA256SUMS = Prüfsummen-Liste,
// Tauri-Updater-Artefakte). Reihenfolge der Checks: spezifisch vor generisch.
function classifyDownloadAsset(name) {
  const n = String(name || '').toLowerCase();
  if (n === 'sha256sums' || n.endsWith('.sha256') || n.endsWith('.sig')) return null;
  if (n.endsWith('.aab')) return null;                       // Play-Store-Bundle, nicht installierbar
  if (n.endsWith('.app.tar.gz') || n.endsWith('.tar.gz')) return null; // Updater-Artefakt
  if (n.endsWith('.apk')) return { os: 'android', osLabel: 'Android', label: 'APK (Direkt-Installation)' };
  if (n.endsWith('.appimage')) return { os: 'linux', osLabel: 'Linux', label: 'AppImage (portabel)' };
  if (n.endsWith('.deb')) return { os: 'linux', osLabel: 'Linux', label: 'Debian / Ubuntu (.deb)' };
  if (n.endsWith('.rpm')) return { os: 'linux', osLabel: 'Linux', label: 'Fedora / openSUSE (.rpm)' };
  if (n.endsWith('.msi')) return { os: 'windows', osLabel: 'Windows', label: 'Windows-Installer (MSI)' };
  if (n.endsWith('-setup.exe') || n.endsWith('.exe')) return { os: 'windows', osLabel: 'Windows', label: 'Windows-Installer (Setup)' };
  if (n.endsWith('.dmg')) return { os: 'macos', osLabel: 'macOS', label: 'macOS (DMG)' };
  return null;
}

// Forgejo erlaubt — anders als GitHub — MEHRERE Release-Assets mit demselben
// Dateinamen. Lief der desktop-release.yml-Workflow für einen Tag zweimal (Re-
// Run, doppelter Trigger), hängte release.sh die Installer ein zweites Mal an,
// sodass z.B. „…_x64-setup.exe" doppelt im Release stand — und im Download-Tab
// (375) doppelt erschien (Aufgabe 486ac, Aras' Meldung „zwei Dateien, beide
// gleich"). Diese Funktion entfernt Namens-Dubletten und behält je Name das
// ZULETZT hochgeladene Asset (höchste id = neuester Build). Der Download-Tab und
// das Updater-Manifest sehen so jede Datei genau einmal, auch wenn der Release
// verschmutzt ist.
function dedupeAssetsByName(assets) {
  if (!Array.isArray(assets)) return [];
  const byName = new Map(); // name → asset (späteres überschreibt früheres)
  for (const asset of assets) {
    const name = String((asset && asset.name) || '');
    if (!name) continue;
    const prev = byName.get(name);
    // „Zuletzt hochgeladen" = höhere id; fehlt die id, gewinnt die spätere Position.
    if (!prev || (typeof asset.id === 'number' && typeof prev.id === 'number' && asset.id > prev.id) || typeof prev.id !== 'number') {
      byName.set(name, asset);
    }
  }
  return [...byName.values()];
}

// Parst eine SHA256SUMS-Datei (Standard-`sha256sum`-Ausgabe: "<hash>  <datei>"
// pro Zeile, optional "*" vor dem Dateinamen) in eine Map dateiname → hash.
function parseSha256Sums(text) {
  const map = {};
  for (const line of String(text || '').split('\n')) {
    const m = line.match(/^([0-9a-fA-F]{64})\s+\*?(.+?)\s*$/);
    if (m) map[m[2]] = m[1].toLowerCase();
  }
  return map;
}

// Holt die jüngsten Android- + Desktop-Releases von Forgejo und baut die
// Download-Payload für /api/downloads. Public-Read — Token nur als Fallback,
// falls das Repo nicht-öffentlich gestellt wird. Gruppiert nach Betriebssystem,
// Android trägt den Sideload-Hinweis.
async function buildDownloadsPayload() {
  const headers = { Accept: 'application/json' };
  if (FORGEJO_SUPPORT_BOT_TOKEN) headers.Authorization = `token ${FORGEJO_SUPPORT_BOT_TOKEN}`;
  const api = `${FORGEJO_BASE}/api/v1/repos/${FORGEJO_REPO}`;

  // Release-Liste (neueste zuerst). Prereleases sind eingeschlossen — die
  // Android/Desktop-Releases werden als prerelease angelegt, /releases/latest
  // würde sie überspringen.
  const listRes = await fetch(`${api}/releases?limit=30`, { headers });
  if (!listRes.ok) throw new Error(`forgejo releases HTTP ${listRes.status}`);
  const releases = await listRes.json();
  if (!Array.isArray(releases)) throw new Error('forgejo releases not an array');

  const live = releases.filter(r => r && !r.draft);
  // Android: die gemeinsame Tauri-Hülle (Tag `android-tauri-v*`) löst die alte
  // Kotlin-Eigenbau-Hülle (Tag `v<zahl>`) ab (Aufgabe 497, Aras-Richtung
  // „Android wandert auf Tauri"). Den neuesten Tauri-Release bevorzugen; nur
  // solange noch keiner existiert, fällt der Download-Tab auf die alte
  // Kotlin-APK zurück. `releases` ist neueste-zuerst → `.find` liefert den
  // jüngsten passenden Release.
  const android =
    live.find(r => /^android-tauri-v/.test(r.tag_name || '')) ||
    live.find(r => /^v\d/.test(r.tag_name || ''));
  const desktop = live.find(r => /^desktop-v/.test(r.tag_name || ''));

  const groupsByOs = new Map(); // os → group

  const ingest = async (release) => {
    if (!release || !Array.isArray(release.assets)) return;
    const releaseUrl = `${FORGEJO_BASE}/${FORGEJO_REPO}/releases/tag/${encodeURIComponent(release.tag_name)}`;
    // SHA256SUMS-Asset laden (falls vorhanden) → Prüfsummen pro Datei.
    let sums = {};
    const sumsAsset = release.assets.find(a => String(a.name || '').toLowerCase() === 'sha256sums');
    if (sumsAsset && sumsAsset.browser_download_url) {
      try {
        const sRes = await fetch(sumsAsset.browser_download_url, { headers });
        if (sRes.ok) sums = parseSha256Sums(await sRes.text());
      } catch { /* Prüfsummen optional — UI zeigt "noch nicht verfügbar". */ }
    }
    for (const asset of dedupeAssetsByName(release.assets)) {
      const cls = classifyDownloadAsset(asset.name);
      if (!cls) continue;
      if (!groupsByOs.has(cls.os)) {
        groupsByOs.set(cls.os, {
          os: cls.os,
          label: cls.osLabel,
          release_tag: release.tag_name,
          release_url: releaseUrl,
          sideload: cls.os === 'android' || undefined,
          files: [],
        });
      }
      groupsByOs.get(cls.os).files.push({
        label: cls.label,
        filename: asset.name,
        url: asset.browser_download_url,
        size: typeof asset.size === 'number' ? asset.size : 0,
        sha256: sums[asset.name] || null,
      });
    }
  };

  await ingest(android);
  await ingest(desktop);

  // Stabile Reihenfolge: Android zuerst, dann Desktop-Plattformen.
  const ORDER = ['android', 'windows', 'macos', 'linux'];
  const groups = ORDER.map(os => groupsByOs.get(os)).filter(Boolean);
  return { generated_at: Date.now(), groups };
}

// Aufgabe 493: Ordnet ein Release-Asset einem Tauri-Updater-Target zu. Tauri
// erwartet im Manifest Plattform-Schlüssel wie `windows-x86_64`. Nur die
// installierbaren Hüllen-Artefakte (NSIS-Setup, AppImage) bekommen einen
// Updater-Pfad; alles andere (MSI, .deb, Prüfsummen) ignoriert der Updater.
function tauriTargetForAsset(name) {
  const n = String(name || '').toLowerCase();
  if (n.endsWith('-setup.exe')) return 'windows-x86_64';
  if (n.endsWith('.appimage')) return 'linux-x86_64';
  return null;
}

// Aufgabe 493: Baut das Tauri-Update-Manifest für die Desktop-Hülle aus dem
// jüngsten `desktop-v*`-Release. Für jedes installierbare Artefakt wird die
// zugehörige `<datei>.sig` (Tauri-Signatur, von `createUpdaterArtifacts`
// erzeugt) geladen und als `signature` eingsetzt. Der Tauri-Updater vergleicht
// die `version` selbst mit der laufenden Hülle und entscheidet, ob aktualisiert
// wird. Reiner Proxy auf öffentliche Release-Daten — nichts wird gespeichert.
async function buildDesktopUpdatePayload() {
  const headers = { Accept: 'application/json' };
  if (FORGEJO_SUPPORT_BOT_TOKEN) headers.Authorization = `token ${FORGEJO_SUPPORT_BOT_TOKEN}`;
  const api = `${FORGEJO_BASE}/api/v1/repos/${FORGEJO_REPO}`;

  const listRes = await fetch(`${api}/releases?limit=30`, { headers });
  if (!listRes.ok) throw new Error(`forgejo releases HTTP ${listRes.status}`);
  const releases = await listRes.json();
  if (!Array.isArray(releases)) throw new Error('forgejo releases not an array');

  const release = releases.find(r => r && !r.draft && /^desktop-v/.test(r.tag_name || ''));
  if (!release || !Array.isArray(release.assets)) return null;

  // Version aus dem Tag: "desktop-v0.3.0" → "0.3.0".
  const version = String(release.tag_name).replace(/^desktop-v/, '');
  // Namens-Dubletten entfernen (s. dedupeAssetsByName): ein verschmutzter Release
  // mit doppeltem setup.exe/.sig darf nicht zu einem gemischten exe/sig-Paar
  // führen — wir nehmen je Name das zuletzt hochgeladene Asset.
  const dedupedAssets = dedupeAssetsByName(release.assets);
  const assetByName = new Map(dedupedAssets.map(a => [String(a.name || ''), a]));

  const platforms = {};
  for (const asset of dedupedAssets) {
    const target = tauriTargetForAsset(asset.name);
    if (!target) continue;
    const sigAsset = assetByName.get(`${asset.name}.sig`);
    if (!sigAsset || !sigAsset.browser_download_url) continue; // ohne Signatur kein Updater-Eintrag
    let signature = '';
    try {
      const sRes = await fetch(sigAsset.browser_download_url, { headers });
      if (!sRes.ok) continue;
      signature = (await sRes.text()).trim();
    } catch { continue; }
    if (!signature) continue;
    platforms[target] = { signature, url: asset.browser_download_url };
  }

  if (Object.keys(platforms).length === 0) return null;

  return {
    version,
    notes: String(release.name || release.body || `Aregoland Desktop ${version}`).slice(0, 1000),
    pub_date: release.published_at || release.created_at || new Date().toISOString(),
    platforms,
  };
}

// Aufgabe 1178b: Admin-Token für Slug-Aktivierung/-Ablehnung. Wird per Bearer-
// Header geprüft (Authorization: Bearer <token>). Ohne gesetzte Variable
// werden die /admin/* Endpoints mit 503 ausgeliefert.
const AREGOLAND_ADMIN_TOKEN = process.env.AREGOLAND_ADMIN_TOKEN || '';

// Aufgabe 1178a: URL-Antrag-Flow
const URL_REQUEST_LABEL_DEFAULTS = ['triage', 'url-request'];
// Slug-Format: alphanumerisch + Unterstrich + Bindestrich, 3–40 Zeichen
const SLUG_FORMAT_RE = /^[a-z0-9][a-z0-9_-]{1,38}[a-z0-9]$/;
// Reservierte Slugs (Aregoland-Routing, Subdomains, Marken). Erweiterbar.
const RESERVED_URL_SLUGS = new Set([
  'app', 'dev', 'staging', 'test', 'signaling', 'support', 'info', 'api',
  'aregoland', 'admin', 'root', 'www', 'mail', 'forgejo', 'public', 'static',
  'assets', 'cdn', 'docs', 'doc', 'help', 'login', 'logout', 'register',
  'datenschutz', 'impressum', 'agb', 'terms', 'privacy',
  'invite', 'i', 'r', 'space', 'spaces', 'raum', 'raeume', 'world', 'welt',
  'discover', 'entdecken', 'people', 'menschen', 'day', 'alltag', 'money',
  'geld', 'documents', 'dokumente', 'settings', 'einstellungen', 'profile',
  'profil', 'me', 'oauth', 'auth', 'callback', 'about', 'ueber',
  // 242b: real existierende Hauptseiten-Pfade — als Slug beantragbar, aber von
  // public-main.tsx/nginx überschattet (→ toter Slug). 'konto-loeschen'
  // (statische Seite), 'get' (Empfänger-Seite 1254c).
  'konto-loeschen', 'get',
]);

// Aufgabe 1138 — Transparenz-Stats: Datenschutz-Threshold + monatliche Server-Kosten.
// Server-Kosten als Festwert in der Env (signaling-server/.env via aregoland-signaling.service);
// Aras pflegt den Wert, wenn sich Hetzner/Domains/S3-Kosten ändern. Default 0 → "—" in UI.
const STATS_PRIVACY_THRESHOLD = 10;
const STATS_MONTHLY_COSTS_EUR = Number.parseFloat(process.env.PUBLIC_STATS_MONTHLY_COSTS_EUR ?? '0') || 0;

// EUR-Counter, die sich 1:1 aus einer privacy-maskierten Zahl ableiten und
// deshalb selbst maskiert werden müssen. monthly_revenue_estimate_eur ist
// exakt subscriptions_active × 1€ — bliebe es unmaskiert, ließe sich die unter
// dem Threshold maskierte Abo-Zahl direkt aus dem Geld-Wert ablesen (Audit 188b).
// Echte Aggregat-Kosten (monthly_costs_eur) haben keinen Personenbezug.
const STATS_REVENUE_DERIVED_KEYS = new Set(['monthly_revenue_estimate_eur']);

// Maskiert einen Snapshot-Wert für /api/public-stats: nicht-monetäre Zähler und
// abo-abgeleitete EUR-Werte werden unter dem Threshold zu "<N", sonst Rohwert.
function maskStatCounter(key, rawValue) {
  const numericValue = Number(rawValue ?? 0);
  const isCurrencyKey = String(key).endsWith('_eur');
  const privacySensitive = !isCurrencyKey || STATS_REVENUE_DERIVED_KEYS.has(String(key));
  if (privacySensitive && numericValue > 0 && numericValue < STATS_PRIVACY_THRESHOLD) {
    return `<${STATS_PRIVACY_THRESHOLD}`;
  }
  return numericValue;
}

// ── SQLite initialisieren ─────────────────────────────────────────────────────
// better-sqlite3 mit WAL-Mode (siehe db.js). WAL erlaubt mehrere Prozesse auf
// derselben Datei — Voraussetzung für signaling-prod + signaling-dev parallel.
let db;

// VAPID-Schlüsselpaar für Web-Push (350a) — in initDb aus server_keys geladen
// bzw. einmalig erzeugt. Der öffentliche Teil geht via /push/vapid-public-key
// an den Client (applicationServerKey für pushManager.subscribe).
let vapidKeys = null;

async function initDb() {
  db = openDb(DB_PATH);
  // ── Speicher-Namen: `device_id` = Geräte-ID, `al_id` = Profil-ID (Aufgabe 376m) ──
  // Der technische Pro-Gerät-Routing-/Krypto-Anker heißt jetzt DURCHGÄNGIG
  // `device_id` (Geräte-ID) — im Client, in den DB-Spalten (auch PRIMARY KEYs),
  // in den Feldern signierter Blobs (`signer_device_id` u.a.) und in den Zählern.
  // Früher hieß die Spalte `aregoland_id`; mit 376m ist sie wirklich umbenannt
  // (die alte „Speicher-Vertrag, bewusst nicht umbenannt"-Notiz aus 376f entfällt).
  // Die öffentliche Profil-ID bleibt `al_id`. Lies also: Spalte `device_id` =
  // Geräte-ID, Spalte `al_id` = öffentliche Profil-ID.
  //
  // Schema-Generation (376m): der Rename ändert Spaltennamen über ~10 Tabellen
  // (inkl. PRIMARY KEYs). Bestehende DBs tragen noch die Alt-Namen — da es keine
  // Nutzer gibt und Daten brechen dürfen, wird die DB bei einem Generations-Sprung
  // EINMALIG komplett verworfen und unten frisch mit dem neuen Schema aufgebaut.
  // `PRAGMA user_version` ist der eingebaute SQLite-Zähler dafür (keine eigene
  // Tabelle). Foreign-Keys sind beim Drop kurz aus, damit die Reihenfolge egal ist.
  const SCHEMA_GENERATION = 2; // erhöhen, wenn erneut ein Voll-Reset gewollt ist
  try {
    const uv = db.exec('PRAGMA user_version');
    const gen = uv.length && uv[0].values.length ? Number(uv[0].values[0][0]) : 0;
    if (gen < SCHEMA_GENERATION) {
      db.run('PRAGMA foreign_keys = OFF');
      const tbls = db.exec(`SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'`);
      if (tbls.length && tbls[0].values.length) {
        for (const row of tbls[0].values) {
          try { db.run(`DROP TABLE IF EXISTS "${row[0]}"`); } catch {}
        }
      }
      db.run('PRAGMA foreign_keys = ON');
      db.run(`PRAGMA user_version = ${SCHEMA_GENERATION}`);
      console.log(`[376m] Schema-Generation ${SCHEMA_GENERATION}: Alt-Tabellen verworfen, Neuaufbau (aregoland_id -> device_id).`);
    }
  } catch (e) {
    console.error('[376m] Schema-Generations-Reset fehlgeschlagen:', e.message);
  }
  // Migration (Aufgabe 1066): deutsche → englische Identifier in DB-Schema
  // Tabellen umbenennen, dann Spalten umbenennen — vor CREATE TABLE IF NOT EXISTS,
  // sonst kollidiert die neue Definition mit der alten Tabelle.
  try { db.run(`ALTER TABLE verwalter_audit_log RENAME TO guardian_audit_log`); } catch {}
  try { db.run(`ALTER TABLE guardian_audit_log RENAME COLUMN verwalter_id TO guardian_id`); } catch {}
  try { db.run(`ALTER TABLE guardian_audit_log RENAME COLUMN kind_id TO child_id`); } catch {}
  // 483h: guardian_settings_sync ist ausgebaut — die früheren RENAME-Migrationen
  // dafür entfallen (die Tabelle wird unten ohnehin per DROP abgeräumt).
  try { db.run(`ALTER TABLE user_auth RENAME COLUMN verwalter_1 TO guardian_1`); } catch {}
  try { db.run(`ALTER TABLE user_auth RENAME COLUMN verwalter_2 TO guardian_2`); } catch {}
  try { db.run(`ALTER TABLE user_auth RENAME COLUMN verwalter_einstellungen_erlaubt TO guardian_settings_allowed`); } catch {}
  // Aufgabe 198b: inactivity_policy ('delete'|'transfer') war eine tote Attrappe —
  // gespeichert + gelistet, aber nie ausgewertet. Die echte Erbfolge lebt client-
  // seitig in Modul 6.26 (heirOrder, 90 Tage) bzw. server-getrieben in 6.72. Spalte
  // (unter altem wie neuem Namen) ersatzlos entfernen. 6.21 ist reine Verzeichnis-
  // Hygiene: inaktive öffentliche Einträge fallen nach 30 Tagen aus der Liste.
  try { db.run(`ALTER TABLE public_spaces DROP COLUMN inactivity_policy`); } catch {}
  try { db.run(`ALTER TABLE public_spaces DROP COLUMN inaktivitaets_regel`); } catch {}

  // Migration (Aufgabe 1068): Spitzname „Arego" → voller Markenname „Aregoland"
  // Spalten arego_id → device_id in allen betroffenen Tabellen — vor CREATE TABLE IF NOT EXISTS.
  try { db.run(`ALTER TABLE user_auth RENAME COLUMN arego_id TO device_id`); } catch {}
  try { db.run(`ALTER TABLE user_directory RENAME COLUMN arego_id TO device_id`); } catch {}
  try { db.run(`ALTER TABLE push_tokens RENAME COLUMN arego_id TO device_id`); } catch {}
  // 379e: pre_key_bundles entfernt (Server-Schlüssel-Vorrat raus) — zugehörige
  // Migrationen mit weg. Bestandstabelle wird durch den Generations-Reset ohnehin
  // nicht weitergeführt.
  db.run(`
    CREATE TABLE IF NOT EXISTS public_spaces (
      space_id           TEXT PRIMARY KEY,
      name               TEXT NOT NULL,
      beschreibung       TEXT DEFAULT '',
      sprache            TEXT DEFAULT 'de',
      tags               TEXT DEFAULT '[]',
      mitgliederzahl     INTEGER DEFAULT 1,
      gruender_id        TEXT NOT NULL,
      erstellt_am        TEXT NOT NULL,
      letzte_aktivitaet  TEXT NOT NULL,
      oeffentlich        INTEGER DEFAULT 1,
      fsk                INTEGER NOT NULL DEFAULT 18
    )
  `);
  // Aufgabe 1161: opaker Token für read-only iCalendar-Feed an Drittanbieter
  // (Apple Kalender / Google Calendar / Thunderbird). NULL = Toggle aus.
  try { db.run(`ALTER TABLE public_spaces ADD COLUMN caldav_token TEXT DEFAULT NULL`); } catch {}
  // Aufgabe 193d (Audit 6.15): jeder öffentliche Raum trägt zwingend eine
  // Altersfreigabe (FSK 0/6/12/16/18). Bestandseinträge ohne Spalte landen auf
  // 18 — bewusst restriktiv: ein noch nicht (per Heartbeat) re-registrierter
  // Alt-Raum bleibt für Kinder unsichtbar, bis der Gründer seine echte FSK meldet.
  try { db.run(`ALTER TABLE public_spaces ADD COLUMN fsk INTEGER NOT NULL DEFAULT 18`); } catch {}
  // Aufgabe 415: Beitritts-Anforderung des Hauses (none/displayName/fullName) —
  // damit der Anfragende VOR dem Beitritt sieht, welche Angabe der Gründer will.
  // Bestandseinträge erben 'displayName' (heutiges Verhalten, keine Regression).
  try { db.run(`ALTER TABLE public_spaces ADD COLUMN join_identity TEXT NOT NULL DEFAULT 'displayName'`); } catch {}
  // Aufgabe 1168 Sub c: Raum-Abo (Pay-as-you-go pro Raum). Eigene Tabelle —
  // unabhängig von public_spaces, damit auch private Räume die 7+30-Mechanik
  // durchlaufen. Server ist die Wahrheit; Client lädt den Stand via
  // /spaces/:id/subscription. paid_until + pay_status werden vom Pay-Tick
  // identisch zur User-Mechanik (computePayStatusFromExpiry) transitioniert.
  db.run(`
    CREATE TABLE IF NOT EXISTS space_subscriptions (
      space_id        TEXT PRIMARY KEY,
      gruender_id     TEXT NOT NULL,
      paid_until      TEXT DEFAULT NULL,
      auto_renew      INTEGER NOT NULL DEFAULT 1,
      pay_status      TEXT NOT NULL DEFAULT 'trial',
      created_at      TEXT NOT NULL,
      updated_at      TEXT NOT NULL
    )
  `);
  // Was passiert, wenn der Gründer weg ist — der Server-Spiegel der Haus-
  // Einstellung. Er MUSS hier stehen: die Entscheidung fällt im Moment der
  // Konto-Löschung auf dem Server, und der kennt die P2P-Haus-Daten nicht.
  // Setzt nur der eingetragene Gründer, signiert (POST /spaces/:id/founder-gone-action).
  // Bestands-Häuser bekommen den Standard 'transfer' — die Umstellung gilt
  // bewusst rückwirkend für alle (heute lösen sich alle auf).
  try { db.run(`ALTER TABLE space_subscriptions ADD COLUMN founder_gone_action TEXT NOT NULL DEFAULT 'transfer'`); } catch {}
  // Häuser sind kostenlos (SPACE_PAY_ENFORCEMENT = false): Bestands-Zeilen aus
  // der Abo-Zeit einmalig entschärfen. Jedes Haus wird 'active' ohne Ablauf —
  // auch eines, das schon in Karenz/Sperre/Lösch-Vormerk stand oder dessen
  // paid_until längst vorbei ist. Ohne das trüge die Zeile ihren alten
  // Sperr-Zustand weiter und würde beim Wiedereinschalten sofort zuschlagen.
  // Idempotent: läuft bei jedem Start, findet danach nichts mehr zu ändern.
  if (!SPACE_PAY_ENFORCEMENT) {
    try {
      db.run(
        `UPDATE space_subscriptions SET pay_status = 'active', paid_until = NULL, updated_at = ?
         WHERE pay_status <> 'active' OR paid_until IS NOT NULL`,
        [new Date().toISOString()]
      );
    } catch (err) {
      console.error('[Space-Pay] Entschärfen der Bestands-Abos fehlgeschlagen:', err.message);
    }
  }
  // Aufgabe 1209: Erbe-Übergabe nach Hard-Delete des Gründer-Kontos.
  // Wenn purgeSingleDeviceId(reason='unpaid') läuft, gehen die Räume des
  // Gründers NICHT direkt weg. Stattdessen landet pro Raum eine Zeile hier mit
  // 60-Tage-Frist und 14-Tage-Pro-Erbe-Fenster (Restzeit am letzten). Der
  // Cron-Tick stuft den Heir-Index hoch oder löscht endgültig wenn die Frist
  // abläuft. Server kennt heirOrder + Mitglieder nicht (P2P) — Clients
  // entscheiden lokal anhand `current_heir_index`, ob sie selbst dran sind.
  db.run(`
    CREATE TABLE IF NOT EXISTS space_founder_deleted (
      space_id                     TEXT PRIMARY KEY,
      old_founder_id               TEXT NOT NULL,
      founder_deleted_at           TEXT NOT NULL,
      grace_ends_at                TEXT NOT NULL,
      current_heir_index           INTEGER NOT NULL DEFAULT 0,
      current_heir_window_ends_at  TEXT NOT NULL,
      status                       TEXT NOT NULL DEFAULT 'awaiting_heir',
      resolved_at                  TEXT DEFAULT NULL,
      resolved_by                  TEXT DEFAULT NULL,
      reason                       TEXT NOT NULL DEFAULT 'unpaid'
    )
  `);
  try { db.run(`CREATE INDEX IF NOT EXISTS idx_space_founder_deleted_status ON space_founder_deleted(status)`); } catch {}
  db.run(`
    CREATE TABLE IF NOT EXISTS join_requests (
      id                 INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id            TEXT NOT NULL,
      user_name          TEXT DEFAULT '',
      space_id           TEXT NOT NULL,
      gruender_id        TEXT NOT NULL,
      status             TEXT DEFAULT 'pending',
      erstellt_am        TEXT NOT NULL,
      UNIQUE(user_id, space_id)
    )
  `);
  // 366u (Grundsatz „Server nur Ciphertext"): Der Anzeige-Name des Anfragenden
  // wandert in einen für den Gründer verschlüsselten Blob (`enc:pw1:`, ECIES).
  // Der Server speichert/reicht nur Ciphertext — `user_name` wird beim Insert
  // serverseitig ERZWUNGEN leer geschrieben (auch wenn ein Alt-/Fremd-Client
  // Klartext schickt); die Spalte bleibt nur fürs Schema von Alt-Deployments.
  try { db.run(`ALTER TABLE join_requests ADD COLUMN sealed TEXT DEFAULT NULL`); } catch {}
  // 374: Das Verzeichnis hält nur noch Name + ID (freigegebene öffentliche Felder,
  // 367) — KEINEN Krypto-Schlüssel mehr. Der frühere `public_key_jwk` ist entfernt;
  // der Server hält überhaupt keinen Schlüssel-Vorrat mehr. Für Neu-Installationen
  // wird die Spalte gar nicht mehr angelegt; Bestände lassen sie weiter unten fallen.
  db.run(`
    CREATE TABLE IF NOT EXISTS user_directory (
      device_id          TEXT PRIMARY KEY,
      display_name      TEXT DEFAULT '',
      first_name        TEXT DEFAULT '',
      last_name         TEXT DEFAULT '',
      nickname          TEXT DEFAULT '',
      updated_at        TEXT NOT NULL
    )
  `);
  // Aufgabe 524k (Aras-Klarstellung 521M, Single-Fact): Die FSK ist EINE Tatsache
  // und lebt allein in user_auth. Die früher hier mitgeführte Spalte
  // user_directory.fsk_stufe (344d) war eine synchron gehaltene Kopie und ist
  // damit ein verbotenes Duplikat zwischen Haupt-Tabelle und Verzeichnis. Sie
  // wird aus Bestands-DBs gedroppt; die Band-Suche (GET /directory) liest die
  // Treffer-FSK ab jetzt per JOIN direkt aus user_auth.
  try { db.run(`ALTER TABLE user_directory DROP COLUMN fsk_stufe`); } catch {}
  // Aufgabe 367e: Pro-Feld-Auffindbarkeit. firstName/lastName/nickname werden vom
  // Client leer geschickt, wenn der Nutzer sie nicht freigibt (der Server hält
  // dann nichts). Die kurze öffentliche AL-ID steuert dieser Schalter (Variante A,
  // 367d): show_al_id = 0 → GET /directory liefert al_id = null, der Eintrag und
  // die lange Aregoland-ID bleiben aber erhalten (Erreichbarkeit über „Anfrage").
  try { db.run(`ALTER TABLE user_directory ADD COLUMN show_al_id INTEGER NOT NULL DEFAULT 1`); } catch {}
  // Aufgabe 368j (A3): Kind-Namen raus aus dem Server-Klartext. Der Server hält
  // beim Kind nur noch die Verknüpfung (user_auth.guardian_1/2) + FSK; der Name
  // lebt Ende-zu-Ende beim Verwalter (Device-Sync, 368i) und beim Kind/zweiten
  // Verwalter (PWCv1, 368h). Diese einmalige Bereinigung leert die Klartext-
  // Namensspalten bestehender Kind-Einträge (Konten mit gesetztem guardian_1/2);
  // ab jetzt schreibt POST /child-profile sie gar nicht mehr.
  try {
    db.run(`
      UPDATE user_directory SET first_name = '', last_name = '', nickname = '', display_name = ''
      WHERE device_id IN (
        SELECT device_id FROM user_auth WHERE guardian_1 IS NOT NULL OR guardian_2 IS NOT NULL
      )
    `);
  } catch {}
  // Aufgabe 374: Der Server hält am Ende NULL Krypto-Schlüssel. Der frühere
  // MITM-/Identitäts-Anker (283, identity_key_anchors) war der letzte Schlüssel-
  // Vorrat und wird hier entfernt. Seine zwei Jobs sind regelkonform ersetzt:
  //   1) Signaturprüfung läuft jetzt gegen den LIVE im WS-Login bewiesenen, nur im
  //      Arbeitsspeicher gehaltenen Schlüssel (onlineIdentityKeys) bzw. einen in
  //      der Anfrage mitgelieferten selbst-zertifizierenden Schlüssel.
  //   2) Eltern→Kind- und Erstkontakt-Schlüssel reisen live im Anwesenheits-Signal
  //      und werden client-seitig self-zertifizierend gelernt (learned-identity-keys).
  // Die automatische Schlüssel-Wechsel-Erkennung des Ankers ist redundant: mit nur
  // noch 96-Bit-IDs IST die ID der Fingerabdruck des Schlüssels (deviceIdSelf-
  // Certifies), ein fremder Schlüssel kann eine ID nicht beanspruchen.
  try { db.run(`DROP TABLE IF EXISTS identity_key_anchors`); } catch {}
  // Aufgabe 374 (Punkt 3): Krypto-Spalte aus dem durchsuchbaren Verzeichnis
  // entfernen — das Verzeichnis hält nur Name + ID. try/catch: bereits gefallen
  // oder Neu-Installation ohne die Spalte → no-op.
  try { db.run(`ALTER TABLE user_directory DROP COLUMN public_key_jwk`); } catch {}
  // Aufgabe 359 / 376a: Öffentliche, vom Server vergebene Profil-ID „AL-…"
  // (Häuser „AL-H-…") als Schicht ÜBER dem Krypto-Fingerabdruck (deriveDeviceId).
  // Der Fingerabdruck bleibt der Sicherheits-Kern (beweist Schlüssel-Besitz,
  // nicht klaubar, kein Geheimnis auf dem Server); er ist ab jetzt nur noch
  // intern. Die AL-ID ist ab 376a eine feste PROFIL-ID: alle nicht-abgespaltenen
  // Geräte desselben EUDI-Profils tragen dieselbe al_id (mehrere Geräte-Zeilen
  // mit gleichem al_id-Wert) — ein Mensch hat damit über alle seine Geräte EINE
  // AL-ID. Abgespaltene Profile (is_separated=1) und Häuser ziehen je eine eigene.
  // Deshalb ist al_id NICHT mehr UNIQUE (geteilt innerhalb eines Profils); die
  // Vergabe bleibt fortlaufend (al_id_counters je kind) und first-wins — nichts
  // vergibt beiläufig eine zweite. 997a hebt die Unveränderlichkeit gezielt auf:
  // POST /identity/change-al-id tauscht die AL-ID gegen eine FRISCHE aus dem
  // Zähler. Frei setzen kann sie niemand, und die alte Nummer wird nie wieder
  // vergeben (der Zähler läuft nur vorwärts) — es gibt also keinen Handel mit
  // AL-IDs. Dargestellt als Crockford-Base32 (ohne I/L/O/U), damit man die ID
  // fehlerfrei vorlesen kann.
  db.run(`
    CREATE TABLE IF NOT EXISTS al_id_registry (
      device_id  TEXT PRIMARY KEY,
      al_id         TEXT NOT NULL,
      kind          TEXT NOT NULL,
      seq           INTEGER NOT NULL,
      created_at    TEXT NOT NULL,
      changed_at    TEXT
    )
  `);
  // 997a: Zeitpunkt des letzten AL-ID-Wechsels (NULL = nie gewechselt). Nur die
  // Sperrfrist (ein Wechsel je 24 h) hängt daran — es ist KEINE Historie: die
  // alte AL-ID steht nirgends. Für Bestands-Datenbanken nachrüsten.
  try { db.run(`ALTER TABLE al_id_registry ADD COLUMN changed_at TEXT`); } catch {}
  // 1000: Suche nach der AL-ID (statt nach der Geräte-ID). Jede frische Vergabe
  // fragt jetzt „ist diese Nummer schon belegt?" (drawFreshAlId → isAlIdTaken),
  // und al_id ist seit 376a nicht mehr UNIQUE, hatte also keinen Index mehr.
  try { db.run(`CREATE INDEX IF NOT EXISTS idx_al_id_registry_al_id ON al_id_registry(al_id)`); } catch {}
  // 1001a: Dieselbe Suche noch einmal über die VEREINHEITLICHTE Form (O wie 0,
  // I/L wie 1) — „ist diese AL-ID belegt?" fragt seit 1001a danach, denn
  // `AL-LOL` und `AL-101` sind dieselbe ID. Ein Ausdrucks-Index passt nur, wenn
  // der Ausdruck in Index und Abfrage Zeichen für Zeichen gleich ist; beide
  // kommen deshalb aus alIdCanonSql().
  try { db.run(`CREATE INDEX IF NOT EXISTS idx_al_id_registry_canon ON al_id_registry(${alIdCanonSql('al_id')})`); } catch {}
  db.run(`
    CREATE TABLE IF NOT EXISTS al_id_counters (
      kind      TEXT PRIMARY KEY,
      next_seq  INTEGER NOT NULL
    )
  `);
  // 607s: Konto-AL-ID-Anker. Die AL-ID ist kontoweit (genau EINE pro eudi_hash),
  // nicht pro Gerät — und muss den Wegfall ALLER App-Geräte überleben (z.B. nur
  // noch ein Nest übrig). Ein dediziertes Anker-Verzeichnis hält die Konto-AL-ID
  // unabhängig von den Geräte-Zeilen in al_id_registry: bleibt nur ein Nest übrig
  // und koppelt später ein neues App-Gerät daneben, erbt es dieselbe AL-ID statt
  // eine frische zu ziehen. Vorher lief das nur über Geschwister-Lookup
  // (376a/607c) — der griff ins Leere, sobald kein App-Geschwister mit AL-ID mehr
  // existierte (Wurzel des AL-ID-Wildwuchses, 611b). Die AL-ID-Zuordnung ist die
  // gewollte Server-Ausnahme (kein Inhalt) — der Anker hält nur eudi_hash → AL-ID.
  db.run(`
    CREATE TABLE IF NOT EXISTS al_id_account_anchor (
      eudi_hash  TEXT PRIMARY KEY,
      al_id      TEXT NOT NULL,
      seq        INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      changed_at TEXT
    )
  `);
  // 997a: Der Anker ist ab jetzt schwenkbar (POST /identity/change-al-id) — er
  // trägt immer GENAU EINE, die aktuelle Konto-AL-ID. `changed_at` hält nur den
  // Zeitpunkt des letzten Schwenks für die 24-h-Sperrfrist; die alte AL-ID wird
  // überschrieben und nirgends aufbewahrt (kein Umzugs-Verzeichnis, keine
  // Zuordnung alt→neu). Für Bestands-Datenbanken nachrüsten.
  try { db.run(`ALTER TABLE al_id_account_anchor ADD COLUMN changed_at TEXT`); } catch {}
  // 1001a: „belegt?" fragt beide Verzeichnisse, also braucht auch der Anker den
  // Index über die vereinheitlichte Form.
  try { db.run(`CREATE INDEX IF NOT EXISTS idx_al_id_anchor_canon ON al_id_account_anchor(${alIdCanonSql('al_id')})`); } catch {}
  // 1042a: AL-ID-Gutscheine. Ein Gutschein trägt eine AL-ID und sonst nichts —
  // keinen Betrag, keine Person, kein Ablaufdatum (P8: über Geld sagen wir nichts,
  // und ein Geschenk verfällt nicht). Er ist der EINZIGE Weg, auf dem eine ID aus
  // dem Vorrat unter fünf Zeichen (1000) oder aus der reservierten Liste (1001a) zu
  // einem Menschen kommt.
  //
  // `code` steht in der vereinheitlichten Form (canonVoucherCode) und ist der
  // Schlüssel; `al_id` ist die ANZEIGE-Schreibweise (`AL-Arego`), die der Gutschein
  // mitbringt. `redeemed_at` ist der ganze Einmal-Schutz: gesetzt = verbraucht.
  //
  // Wer den Gutschein eingelöst hat, steht bewusst NICHT hier (R6). Für „einmalig"
  // genügt der Zeitpunkt; eine Zuordnung Gutschein → Mensch wäre ein Datum, das wir
  // nicht brauchen — und beim Crowdfunding-Fall verbände sie Spender und Konto.
  db.run(`
    CREATE TABLE IF NOT EXISTS al_id_vouchers (
      code        TEXT PRIMARY KEY NOT NULL,
      al_id       TEXT NOT NULL,
      created_at  TEXT NOT NULL,
      redeemed_at TEXT
    )
  `);
  // Höchstens EIN offener Gutschein je AL-ID — in vereinheitlichter Form, sonst
  // rutschte ein zweiter über die Schreibweise durch. Das Anlege-Skript prüft es
  // auch, aber ohne Transaktion; hier hält es die Datenbank. Zwei Zettel auf
  // dieselbe ID wären eine Enttäuschung mit Ansage: einlösbar ist nur einer.
  // Eingelöste bleiben ausgenommen (`WHERE redeemed_at IS NULL`) — sie sind
  // Geschichte und dürfen einen späteren Gutschein nicht blockieren.
  try {
    db.run(`CREATE UNIQUE INDEX IF NOT EXISTS idx_al_id_vouchers_open
              ON al_id_vouchers(${alIdCanonSql('al_id')}) WHERE redeemed_at IS NULL`);
  } catch {}
  // 358n: Pairing-Codes (Mein Code → + Kontakt) dauerhaft ablegen. Vorher lebten
  // sie nur in der In-Memory-Map `codes`; jeder Server-Neustart/Deploy wischte
  // alle offenen Codes → der Empfänger sah „Code nicht gefunden". Jetzt überlebt
  // ein Code den Neustart bis zu seinem Ablauf (5 Min, Aras 554). `expires` ist ms-Epoch.
  db.run(`
    CREATE TABLE IF NOT EXISTS pairing_codes (
      code      TEXT PRIMARY KEY,
      payload   TEXT NOT NULL,
      expires   INTEGER NOT NULL
    )
  `);
  // 366x: Verschlüsselter Namens-Blob (`enc:sc1:`) des Kurzcodes. Der Client
  // erzeugt den Code selbst und verschließt damit NUR die Namensfelder mit einem
  // aus dem Code abgeleiteten Schlüssel; der Server speichert/reicht nur
  // Ciphertext. Der Public-Key liegt daneben im Payload-Klartext (nicht geheim,
  // 554). NULL bei sehr alten Codes (Name lag dort noch im Payload-Klartext).
  try { db.run(`ALTER TABLE pairing_codes ADD COLUMN sealed TEXT DEFAULT NULL`); } catch {}
  // 370: Geräte-Abgleich läuft jetzt rein P2P. Der Server ist NUR noch Relay/
  // Signaling — kein Inhalts-Puffer mehr (harte Regel „Server nie Speicher",
  // Aregoland.md). Die frühere Tabelle `pending_device_sync` (358p, 24h-Puffer)
  // ist ersatzlos raus; ein offline-Gerät holt verpasste Änderungen beim nächsten
  // direkten Treffen über den Schnappschuss inkl. Lösch-Notizen nach. Bestehende
  // Tabellen werden beim Start einmal weggeräumt (alte Deployments).
  try { db.run(`DROP TABLE IF EXISTS pending_device_sync`); } catch {}
  db.run(`
    CREATE TABLE IF NOT EXISTS invite_registry (
      short_code        TEXT PRIMARY KEY,
      space_id          TEXT NOT NULL,
      space_name        TEXT DEFAULT '',
      role              TEXT DEFAULT 'member',
      founder_id        TEXT NOT NULL,
      founder_name      TEXT DEFAULT '',
      created_at        TEXT NOT NULL,
      last_heartbeat    TEXT NOT NULL,
      expires_at        TEXT DEFAULT NULL,
      single_use        INTEGER DEFAULT 0
    )
  `);
  // 366u (Grundsatz „Server nur Ciphertext"): Haus-Name + Gründer-Name des
  // Einladungscodes wandern in einen aus dem Code abgeleiteten Blob (`enc:sc1:`,
  // short-code-crypto). Der Empfänger ist anonym („wer den Code hat") — der Code
  // selbst ist der gemeinsame Geheimwert. Der Server sieht nur Ciphertext;
  // `space_name`/`founder_name` bleiben für Alt-Clients als Klartext-Spalten,
  // neue Clients lassen sie leer. NULL bei Alt-Codes.
  try { db.run(`ALTER TABLE invite_registry ADD COLUMN sealed TEXT DEFAULT NULL`); } catch {}
  // Aufgabe 415: Beitritts-Anforderung des Hauses am Kurzcode mitführen, damit
  // der Einlöser sie VOR dem Beitritt sieht. Alt-Codes erben 'displayName'.
  try { db.run(`ALTER TABLE invite_registry ADD COLUMN join_identity TEXT NOT NULL DEFAULT 'displayName'`); } catch {}
  // Aufgabe 208c (Audit 6.34c): Schreib-/Lösch-Recht für Nachweis-Blobs an den
  // Hochlader binden. Der Server führt kein Mitglieder-Roster (Card 6.73/6.74),
  // also lässt sich Mitgliedschaft nicht serverseitig prüfen — der einzige
  // belastbare Eigentums-Nachweis ist: wer die Upload-URL geholt hat, darf auch
  // löschen. Beim Mint der Upload-URL ist die x-aregoland-id des Aufrufers
  // bekannt; sie wird hier pro s3Key festgehalten und beim Löschen erzwungen.
  // ABWURF-HINWEIS (Aras, 661): fällt zusammen mit dem Hetzner-Anhang-Fallback
  // bei der Haus-Generalüberholung weg (siehe Endpoint-Block
  // /room-task-attachments/* weiter unten). Nicht erweitern.
  db.run(`
    CREATE TABLE IF NOT EXISTS room_task_attachment_owners (
      s3_key       TEXT PRIMARY KEY,
      uploader_id  TEXT NOT NULL,
      created_at   TEXT NOT NULL
    )
  `);
  // 566b — Support-Antwort-Token: verknüpft eine Ticket-Nummer (Forgejo-Issue)
  // mit dem sha256-Hash eines auf dem Gerät erzeugten Geheimnisses. Damit kann
  // GENAU der Ersteller die Team-Antworten zu SEINEM Ticket abrufen, ohne dass
  // jemand fremde Ticket-Nummern durchprobieren kann. Keine AL-ID, keine Geräte-
  // ID, keine IP — nur Ticket-Nummer ↔ Token-Hash. Der Token selbst liegt nur
  // auf dem Gerät; der Server kennt nur den Hash und kann ihn nicht zurückrechnen.
  db.run(`
    CREATE TABLE IF NOT EXISTS support_reply_tokens (
      issue_number INTEGER PRIMARY KEY,
      token_hash   TEXT NOT NULL,
      created_at   TEXT NOT NULL
    )
  `);
  // 1018d (R6): Der Schlüssel geht mit dem geschlossenen Anliegen, spätestens 30
  // Tage danach. Dafür braucht die Zeile zwei Zeitstempel, die es bisher nicht gab:
  //   * `closed_at` — wann der Server das Anliegen zuletzt als `closed` gesehen hat
  //     (gesetzt beim Antwort-Abruf, geleert beim Wiederöffnen). Das ist der
  //     eigentliche Startpunkt der Frist.
  //   * `last_used_at` — wann der Schlüssel zuletzt benutzt wurde. Er ist der
  //     ÄUSSERE Deckel: ein Anliegen, das nie geschlossen wird und das auch
  //     niemand mehr abruft, liefe sonst wieder auf „keine feste Frist" hinaus.
  //     Eine lebende App fragt ihr offenes Anliegen spätestens alle 6 Stunden ab
  //     (`supportCheckIntervalMs`), ein geschlossenes alle 12 — 30 Tage erreicht
  //     also nur, wer wirklich weg ist.
  try { db.run(`ALTER TABLE support_reply_tokens ADD COLUMN last_used_at TEXT DEFAULT NULL`); } catch {}
  try { db.run(`ALTER TABLE support_reply_tokens ADD COLUMN closed_at TEXT DEFAULT NULL`); } catch {}
  db.run(`
    CREATE TABLE IF NOT EXISTS fsk_approved_spaces (
      space_id          TEXT PRIMARY KEY,
      fsk_stufe         INTEGER NOT NULL DEFAULT 6,
      freischaltcode    TEXT NOT NULL,
      code_erstellt_am  TEXT NOT NULL,
      code_gueltig_bis  TEXT NOT NULL,
      code_eingeloest   INTEGER DEFAULT 0,
      letzter_heartbeat TEXT NOT NULL
    )
  `);
  // Aufgabe 199d (Audit 6.22): FSK-Freischaltung an den Gründer binden. Vorher
  // hatte fsk_approved_spaces keinen Eigentümer — POST /fsk/heartbeat nahm jede
  // bekannte space_id an, sodass ein Fremder eine FSK-Freischaltung beliebig am
  // Leben halten konnte (Auto-Cleanup nach 30 Tagen ausgehebelt). gruender_id
  // wird beim Einlösen (/fsk/redeem) signiert gesetzt und beim Heartbeat geprüft.
  // Alt-Zeilen (vor 199d eingelöst) haben NULL → erster gültig signierter
  // Heartbeat bindet den Gründer (Trust-on-first-use).
  try { db.run(`ALTER TABLE fsk_approved_spaces ADD COLUMN gruender_id TEXT DEFAULT NULL`); } catch {}
  // child_links Tabelle entfernt — Verwalter-Info jetzt direkt in user_auth
  db.run(`
    CREATE TABLE IF NOT EXISTS user_auth (
      device_id          TEXT PRIMARY KEY,
      fsk_stufe         INTEGER NOT NULL DEFAULT 0,
      guardian_1       TEXT DEFAULT NULL,
      guardian_2       TEXT DEFAULT NULL,
      nickname_self_edit INTEGER NOT NULL DEFAULT 0,
      letzter_heartbeat TEXT NOT NULL
    )
  `);
  // Migration: guardians-Spalten hinzufügen falls Tabelle schon existiert
  try { db.run(`ALTER TABLE user_auth ADD COLUMN guardian_1 TEXT DEFAULT NULL`); } catch {}
  try { db.run(`ALTER TABLE user_auth ADD COLUMN guardian_2 TEXT DEFAULT NULL`); } catch {}
  // Migration: nickname_self_edit Spalte
  try { db.run(`ALTER TABLE user_auth ADD COLUMN nickname_self_edit INTEGER NOT NULL DEFAULT 0`); } catch {}
  // 987b: Spalte `guardian_settings_allowed` (der Schalter „Verwalter-Einstellungen
  // erlauben", ab FSK 16) ist WEG — samt Endpunkt und Oberfläche. Sie war ein
  // zweiter Schalter für dieselbe Aussage: ab FSK 12 wirkt ohnehin keine
  // Verwalter-Einstellung mehr (isChildSelfDetermined), sie stand also immer auf
  // „aus". Die frühere ADD-COLUMN-Migration steht nicht mehr hier — Bestands-
  // Datenbanken tragen die Spalte noch; das folgende DROP räumt sie ab (still
  // übersprungen, wenn sie nie existierte oder SQLite zu alt ist — sie wird
  // nirgends mehr gelesen oder geschrieben, ein Rest wäre also nur tot).
  // Beide Namen abräumen: die Umbenennung oben (verwalter_einstellungen_erlaubt →
  // guardian_settings_allowed) kann bei ganz alten Datenbanken fehlgeschlagen sein.
  try { db.run(`ALTER TABLE user_auth DROP COLUMN guardian_settings_allowed`); } catch {}
  try { db.run(`ALTER TABLE user_auth DROP COLUMN verwalter_einstellungen_erlaubt`); } catch {}
  // Migration: Kinderschutz Phase 1 — Anruf-Einstellungen
  try { db.run(`ALTER TABLE user_auth ADD COLUMN calls_enabled INTEGER NOT NULL DEFAULT 1`); } catch {}
  // Aufgabe 24d hat hier DEFAULT 2 gesetzt — passt nur für stark eingeschränkte
  // Kinder, aber jeder frisch erzeugte user_auth-Eintrag (auch Erwachsene)
  // bekam dadurch denselben 2er-Cap. Aufgabe 25 setzt den globalen Mesh-Cap
  // auf 8, also ist 8 auch der richtige Default. Kinderschutz-Settings setzt
  // der Verwalter weiterhin explizit über /child-settings/update kleiner.
  try { db.run(`ALTER TABLE user_auth ADD COLUMN max_call_participants INTEGER NOT NULL DEFAULT 8`); } catch {}
  // Aufgabe 25: Bestehende Default-Einträge (max_call_participants = 2 ohne
  // Verwalter-Eingriff) auf den globalen 8er-Cap hochziehen. Rows mit
  // guardian_1 IS NOT NULL bleiben unangetastet — dort hat ein Verwalter den
  // Wert bewusst gesetzt (auch wenn er zufällig 2 ist).
  try { db.run(`UPDATE user_auth SET max_call_participants = 8 WHERE max_call_participants = 2 AND guardian_1 IS NULL`); } catch {}
  // Migration: EUDI-Hash Spalte für Wiederherstellungssystem (ARE-305)
  try { db.run(`ALTER TABLE user_auth ADD COLUMN eudi_hash TEXT DEFAULT NULL`); } catch {}
  // Migration: Cloud-Backup Spalten (ARE-307)
  try { db.run(`ALTER TABLE user_auth ADD COLUMN backup_s3_key TEXT DEFAULT NULL`); } catch {}
  try { db.run(`ALTER TABLE user_auth ADD COLUMN backup_updated_at TEXT DEFAULT NULL`); } catch {}
  // Migration: 343c — Schutzschalter „Kontakt-Anfragen von Unbekannten". 1 =
  // annehmen (Default, offene Kommunikations-Vision), 0 = ablehnen. Steht er auf
  // 0, weist /contact-request die Anfrage mit 403 requests_disabled ab und der
  // Absender bekommt es offen angezeigt — kein Versteckspiel. Spiegelbild zum
  // clientseitigen „Nachrichten von Unbekannten"-Setting (4.12), aber server-
  // seitig, weil die Durchsetzung beim Senden passieren muss (Ziel evtl. offline).
  try { db.run(`ALTER TABLE user_auth ADD COLUMN accept_unknown_requests INTEGER NOT NULL DEFAULT 1`); } catch {}

  // Verwalter-Audit-Log (nur Metadaten, keine Hashes — CR-1).
  // 368g (Weg A): `aktion` enthält nur noch den ART-Typ (z.B. 'approve_contact'),
  // NIE die konkrete Kontakt-/Raum-ID. Der Server hält damit vom Verlauf nur
  // ART + DATUM (+ die ohnehin erlaubte Kind<->Verwalter-Verknüpfung). Der
  // ausführliche Verlauf mit Namen lebt lokal beim Verwalter-Gerät (Device-Sync).
  // HINWEIS (Aras-Entscheidung 661g): KEINE dauerhafte Server-Ausnahme. Bei der
  // Kinderschutz-/Verwalter-Überholung wandert der Nachweis auf die Kind-/
  // Verwalter-Geräte (client-seitig, aufbewahrt bis manuell gelöscht;
  // gesetzliche Mindestfrist als Untergrenze, FALLS DSGVO/Kinderschutz einen
  // Verwalter-Audit verpflichtend macht — das wird dann geklärt). Ist er nicht
  // verpflichtend, Tabelle samt Schreib-/Lesepfaden ganz entfernen. Bis dahin
  // nichts umbauen und nicht erweitern.
  db.run(`
    CREATE TABLE IF NOT EXISTS guardian_audit_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guardian_id TEXT NOT NULL,
      child_id TEXT NOT NULL,
      aktion TEXT NOT NULL,
      kategorie TEXT NOT NULL,
      zeitstempel TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (guardian_id) REFERENCES user_auth(device_id),
      FOREIGN KEY (child_id) REFERENCES user_auth(device_id)
    )
  `);

  // 483h: Verwalter-Settings-Sync (guardian_settings_sync) ENTFERNT — der Server
  // puffert keine Verwalter→Kind-Zustellungen mehr (eiserne Regel). Bestands-DBs
  // mit der Tabelle räumen wir aktiv ab; der Ersatz ist die lokale Hold-und-Pull-
  // Outbox auf dem Verwalter-Gerät (guardian-delivery-outbox.ts, Inbox-Relay).
  try { db.run(`DROP TABLE IF EXISTS guardian_settings_sync`); } catch {}
  // 483l: Verwalter→Kind-Profil-Puffer (pending_child_sync, 48h) ENTFERNT — der
  // Server puffert auch das volle Kind-Profil nicht mehr (eiserne Regel, kein
  // Server-Speicher, auch nicht verschlüsselt, auch nicht kurzzeitig). Bestands-DBs
  // mit der Tabelle räumen wir aktiv ab. Ersatz: dasselbe lokale Hold-und-Pull wie
  // bei den Einstellungen (483h) — das Verwalter-Gerät hält das Profil lokal
  // (guardian-delivery-outbox.ts) und stellt es per Inbox-Relay + Weck-Ruf + Backoff
  // zu, bis das Kind quittiert. Die Live-Zustellung läuft weiter über den
  // server-validierten `child_profile_sync`-Relay (unten, ohne Puffer).
  try { db.run(`DROP TABLE IF EXISTS pending_child_sync`); } catch {}

  // 550a: Anruf-Erlaubnis-Scheine (pending_call_permits) ENTFERNT. Der Server hebt
  // nichts mehr auf — auch keinen signierten Schein. Das Anruf-Gate liegt jetzt
  // allein auf dem Empfänger-Gerät (Kontaktliste: „kenne ich dich?"). Aras 550a:
  // „Server speichert nichts, keine Erlaubnis-Zettel." Bestandstabelle abräumen.
  try { db.run(`DROP TABLE IF EXISTS pending_call_permits`); } catch {}

  // 454cx: Der serverseitige Widerruf-Merker (revoked_call_permits, 454ar/454bg) ist
  // wieder ausgebaut (Aras 454cu). Der Server darf über Widerrufe nichts halten, wissen
  // oder nachschlagen — Datensparsamkeit hat Vorrang. Der Widerruf läuft jetzt rein
  // client-gehalten: das Verwalter-Gerät hält ihn, solange nötig, und stellt ihn dem
  // Kind beim Online-Gehen zu (Hold-und-Pull). Der Anruf-Schein läuft als Backstop nach
  // ≤14 Tagen ohnehin aus.

  // Migration: child_links Daten in user_auth übernehmen, dann Tabelle löschen
  try {
    const links = db.exec(`SELECT child_id, parent_id FROM child_links ORDER BY created_at`);
    if (links.length) {
      for (const row of links[0].values) {
        const [childId, parentId] = row;
        const existing = db.exec(`SELECT guardian_1, guardian_2 FROM user_auth WHERE device_id = ?`, [childId]);
        if (existing.length) {
          const v1 = existing[0].values[0][0];
          const v2 = existing[0].values[0][1];
          if (!v1) db.run(`UPDATE user_auth SET guardian_1 = ? WHERE device_id = ?`, [parentId, childId]);
          else if (!v2 && v1 !== parentId) db.run(`UPDATE user_auth SET guardian_2 = ? WHERE device_id = ?`, [parentId, childId]);
        }
      }
    }
    db.run(`DROP TABLE IF EXISTS child_links`);
  } catch {}
  // Aufgabe 25: LiveKit-Stub raus — alte Node-Registry aus dem Schema entfernen.
  // Calls laufen Mesh + Knoten-Fan-Out (Card 6.73), nicht über SFU.
  db.run(`DROP TABLE IF EXISTS livekit_nodes`);
  // Push-Tokens für Wakeup-Service (ARE-345). Aufgabe 350a: zweiter Provider
  // 'webpush' (VAPID-Web-Push für Browser/PWA) neben 'fcm' (native Android-Hülle).
  db.run(`
    CREATE TABLE IF NOT EXISTS push_tokens (
      device_id TEXT NOT NULL,
      token        TEXT NOT NULL,
      provider     TEXT NOT NULL CHECK(provider IN ('fcm','webpush')),
      updated_at   INTEGER NOT NULL,
      PRIMARY KEY (device_id, token)
    )
  `);
  // Migration (350a): Bestands-DBs haben die alte fcm-only-CHECK-Constraint.
  // SQLite kann CHECK nicht per ALTER ändern → Tabelle einmalig neu bauen, wenn
  // 'webpush' im gespeicherten Schema fehlt. Daten bleiben erhalten.
  try {
    const ptSchema = db.exec(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'push_tokens'`);
    const ptSql = ptSchema.length && ptSchema[0].values.length ? String(ptSchema[0].values[0][0] || '') : '';
    if (ptSql && !/webpush/.test(ptSql)) {
      db.run(`
        CREATE TABLE push_tokens_mig (
          device_id TEXT NOT NULL,
          token        TEXT NOT NULL,
          provider     TEXT NOT NULL CHECK(provider IN ('fcm','webpush')),
          updated_at   INTEGER NOT NULL,
          PRIMARY KEY (device_id, token)
        );
        INSERT INTO push_tokens_mig SELECT device_id, token, provider, updated_at FROM push_tokens;
        DROP TABLE push_tokens;
        ALTER TABLE push_tokens_mig RENAME TO push_tokens;
      `);
    }
  } catch {}
  // 459: Empfänger-Benachrichtigungs-Einstellungen je Push-Token, damit der
  // Server beim ZUVERLÄSSIGEN Nachrichten-Push (notification-Display-Message,
  // die Android selbst anzeigt, ohne die App zu wecken) richtig entscheidet:
  //   - notify_messages: Nachrichten-Benachrichtigungen an/aus (Master-Schalter
  //     gespiegelt) → aus = gar kein Push.
  //   - reveal: 'none' | 'sender' | 'full' — wie viel die Benachrichtigung
  //     verraten darf (Default 'none' = generisch „Neue Nachricht"). Höhere
  //     Stufen zeigen Absender bzw. Inhalt NUR, wenn der Absender sie im
  //     /push/wakeup mitschickt (Opt-in; dann läuft das über Google).
  // Diese Spiegelung ist nötig, weil die zuverlässige Anzeige vom Android-System
  // kommt — die App kann am gesperrten Gerät nicht mehr selbst filtern (459f).
  // 535l (eiserne Regel): Ruhezeiten (quiet_windows) und Zeitzone (tz_offset)
  // werden NICHT mehr server-seitig gehalten. Der Server kennt sie nicht und
  // pusht bedingungslos; das Empfangsgerät unterdrückt eingehende Pushes lokal
  // nach seinen eigenen Ruhezeiten (Service Worker / native Hülle).
  for (const col of [
    `ALTER TABLE push_tokens ADD COLUMN notify_messages INTEGER NOT NULL DEFAULT 1`,
    `ALTER TABLE push_tokens ADD COLUMN notify_sounds INTEGER NOT NULL DEFAULT 1`,
    `ALTER TABLE push_tokens ADD COLUMN reveal TEXT NOT NULL DEFAULT 'none'`,
  ]) {
    try { db.run(col); } catch { /* Spalte existiert bereits */ }
  }
  // 535l: Bestands-DBs mit den alten Ruhezeit-/Zeitzone-Spalten neu bauen, damit
  // der Server diese personenbezogenen Felder nicht weiter vorhält (eiserne Regel).
  // SQLite kann Spalten nicht per ALTER entfernen → Tabelle einmalig ohne sie neu
  // aufbauen. Daten (Token/Provider/Schalter/reveal) bleiben erhalten.
  try {
    const ptSchema = db.exec(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'push_tokens'`);
    const ptSql = ptSchema.length && ptSchema[0].values.length ? String(ptSchema[0].values[0][0] || '') : '';
    if (/quiet_windows|tz_offset/.test(ptSql)) {
      db.run(`
        CREATE TABLE push_tokens_q (
          device_id TEXT NOT NULL,
          token        TEXT NOT NULL,
          provider     TEXT NOT NULL CHECK(provider IN ('fcm','webpush')),
          updated_at   INTEGER NOT NULL,
          notify_messages INTEGER NOT NULL DEFAULT 1,
          notify_sounds   INTEGER NOT NULL DEFAULT 1,
          reveal          TEXT NOT NULL DEFAULT 'none',
          PRIMARY KEY (device_id, token)
        );
        INSERT INTO push_tokens_q SELECT device_id, token, provider, updated_at, notify_messages, notify_sounds, reveal FROM push_tokens;
        DROP TABLE push_tokens;
        ALTER TABLE push_tokens_q RENAME TO push_tokens;
      `);
    }
  } catch { /* Spalten bereits weg oder Tabelle frisch */ }
  // Reminder-Fälligkeiten für echten Push (350b): der Client meldet nur die
  // Feuer-Zeitpunkte seiner lokal (im Service Worker) geplanten Erinnerungen;
  // der Reminder-Ticker schickt zur fälligen Zeit ein inhaltsfreies Wecksignal,
  // worauf der Service Worker die Notification aus seinem lokalen Speicher
  // rendert (Titel/Body verlassen das Gerät nie). INHALTSFREI — gespeichert wird
  // nur (device_id, reminder_id = undurchsichtiger Hash der SW-eventId,
  // fire_at). Kein Termin-Inhalt, keine Klartext-Info.
  db.run(`
    CREATE TABLE IF NOT EXISTS reminder_schedule (
      device_id TEXT NOT NULL,
      reminder_id  TEXT NOT NULL,
      fire_at      INTEGER NOT NULL,
      PRIMARY KEY (device_id, reminder_id)
    )
  `);
  db.run(`CREATE INDEX IF NOT EXISTS idx_reminder_schedule_fire_at ON reminder_schedule(fire_at)`);
  // VAPID-Schlüsselpaar laden/erzeugen (350a) — braucht die DB.
  try { vapidKeys = loadOrCreateVapidKeys(db); } catch (e) { console.error('[web-push] VAPID-Init fehlgeschlagen:', e.message); }
  // 379e: pre_key_bundles + mls_key_packages entfernt. Der Server hält keinen
  // öffentlichen Schlüssel-Vorrat mehr (weder Signal-Pre-Key-Bundles noch
  // MLS-KeyPackages). Erstkontakt-Schlüssel tauschen die Geräte direkt P2P beim
  // Verbinden aus (kontosignierter id-Handshake). Ist die Gegenseite aus, wartet
  // die Zustellung lokal beim Absender, bis beide gleichzeitig erreichbar sind.

  // EUDI Identity Link Table (Aufgabe 1070, Sub a)
  // Mapping eudi_hash → device_id mit Flag is_separated.
  // 717 (Welle B): Die frühere Primär-Rolle (is_primary) ist ABGESCHAFFT — kein
  // Gerät ist mehr Konto-Anker; die Identität hängt am EUDI-Hash selbst. Wo
  // früher „das primäre Gerät" gebraucht wurde (Kind-Gruppierung, Recovery-Ziel),
  // gilt jetzt deterministisch das ÄLTESTE nicht-abgespaltene Personen-Gerät
  // (created_at ASC, kein Speicher-Gerät).
  // HINWEIS (Aras-Entscheidung 661g): device_name (Klartext-Gerätename) gehört
  // nicht auf den Server — beim nächsten Anfassen der EUDI-/Geräte-Anker-Stelle
  // die Spalte samt Schreib-/Lesepfaden entfernen; der Name lebt dann rein
  // client-seitig im Geräte-Abgleich. Kein dringender Umbau, nicht erweitern.
  db.run(`
    CREATE TABLE IF NOT EXISTS eudi_identity_link (
      eudi_hash      TEXT NOT NULL,
      device_id   TEXT NOT NULL,
      is_separated   INTEGER NOT NULL DEFAULT 0,
      device_name    TEXT DEFAULT NULL,
      created_at     TEXT NOT NULL,
      last_seen_at   TEXT NOT NULL,
      attestation    TEXT DEFAULT NULL,
      PRIMARY KEY (eudi_hash, device_id)
    )
  `);
  // Sub e Phase 1: attestation-Spalte für hardware-bound-Schlüssel-Attestation (optional, persistiert wenn vom Client geliefert)
  try { db.run(`ALTER TABLE eudi_identity_link ADD COLUMN attestation TEXT DEFAULT NULL`); } catch {}
  // Sub e Phase 2 (1074a): vom Client gemeldetes Schlüssel-Backend ('software' | 'hardware-webauthn' | 'hardware-android')
  try { db.run(`ALTER TABLE eudi_identity_link ADD COLUMN key_material TEXT DEFAULT NULL`); } catch {}
  // Sub e Phase 2 (1074a): Server-Format-Validierung der Attestation erfolgreich (1) oder nicht/fehlt (0). Voll-Chain-Verifikation = Sub-c.
  try { db.run(`ALTER TABLE eudi_identity_link ADD COLUMN attestation_verified INTEGER DEFAULT 0`); } catch {}
  // Aufgabe 1074b: bei hardware-android — vom Native-Layer gemeldetes Sicherheitslevel ('strongbox' | 'tee' | 'software' | 'unknown').
  try { db.run(`ALTER TABLE eudi_identity_link ADD COLUMN hardware_security_level TEXT DEFAULT NULL`); } catch {}
  // Aufgabe 1226a: Wolke-Speicher-Modus pro Gerät. 'storage' = Gerät hält volle
  // Datei lokal im IndexedDB-Cache, 'mirror' = nur Vorschau + Metadaten. Default
  // wird beim ersten Lesen je Gerät gesetzt (Hauptgerät='storage', Rest='mirror').
  // NULL = ungesetzt — Client-Resolver behandelt das wie 'mirror' für Nicht-
  // Hauptgeräte und 'storage' für das Hauptgerät.
  try { db.run(`ALTER TABLE eudi_identity_link ADD COLUMN cloud_device_mode TEXT DEFAULT NULL`); } catch {}
  // Aufgabe 611d: Ein reines Speicher-Gerät (Nest) ist als solches markiert und
  // meldet sich NIE als Person (keine AL-ID, kein Recovery-Ziel, kein
  // eudi_verified). cloud_device_mode taugt NICHT als Nest-Marker: auch ein per
  // „Dauer-Sicherung" gesetztes Personen-Gerät hat cloud_device_mode='storage'.
  // Darum ein eigenes, eindeutiges Flag: 1 = Nest (gesetzt bei role:'storage' im Link).
  try { db.run(`ALTER TABLE eudi_identity_link ADD COLUMN is_storage_device INTEGER NOT NULL DEFAULT 0`); } catch {}
  // 717 (Welle B): Die Primär-Rolle ist abgeschafft — Bestands-Spalte entfernen.
  // Wirft auf DBs, die die Spalte schon losgeworden sind (oder auf einem SQLite
  // ohne DROP-COLUMN-Support — dann bleibt sie als tote Spalte harmlos stehen).
  try { db.run(`ALTER TABLE eudi_identity_link DROP COLUMN is_primary`); } catch {}
  // Aufgabe 593a: Geräte-Vertrauensmodell. eudi_verified=1 = das Gerät hat sich
  // einmal per EUDI ausgewiesen (Testphase: eigenen EUDI-Hash eingekoppelt; später
  // Live-Wallet-Challenge) und darf kritische Aktionen ausführen. =0 = neu
  // hinzugefügtes Gerät, kritische Aktionen gesperrt. Das Gründungs-/Primärgerät
  // ist von Haus aus bestätigt (siehe /identity/link), neu angehängte Geräte nicht.
  let eudiVerifiedColumnAdded = false;
  try {
    db.run(`ALTER TABLE eudi_identity_link ADD COLUMN eudi_verified INTEGER NOT NULL DEFAULT 0`);
    eudiVerifiedColumnAdded = true;
  } catch {}
  if (eudiVerifiedColumnAdded) {
    // Einmaliger Backfill (läuft nur beim ersten Start nach dem Deploy, da der
    // ALTER danach wirft): Bestands-Geräte gab es vor dem Vertrauensmodell — sie
    // werden als bestätigt geführt, sonst sperrte das Update alle aktiven Tester
    // aus kritischen Aktionen aus. Neu angehängte Geräte starten danach mit 0.
    try { db.run(`UPDATE eudi_identity_link SET eudi_verified = 1`); } catch {}
  }
  db.run(`CREATE INDEX IF NOT EXISTS idx_eudi_identity_link_aregoland ON eudi_identity_link(device_id)`);

  // Backfill: bestehende user_auth.eudi_hash-Einträge in eudi_identity_link überführen
  // (jeder als is_separated=0 — Single-Device-Default).
  try {
    const legacyRows = db.exec(
      `SELECT ua.device_id, ua.eudi_hash, ua.letzter_heartbeat
       FROM user_auth ua
       LEFT JOIN eudi_identity_link eil
         ON eil.device_id = ua.device_id AND eil.eudi_hash = ua.eudi_hash
       WHERE ua.eudi_hash IS NOT NULL AND eil.device_id IS NULL`
    );
    if (legacyRows.length && legacyRows[0].values.length) {
      const now = new Date().toISOString();
      for (const [deviceId, eudiHash, lastHeartbeat] of legacyRows[0].values) {
        const created = lastHeartbeat || now;
        db.run(
          `INSERT OR IGNORE INTO eudi_identity_link
             (eudi_hash, device_id, is_separated, device_name, created_at, last_seen_at)
           VALUES (?, ?, 0, NULL, ?, ?)`,
          [eudiHash, deviceId, created, lastHeartbeat || now]
        );
      }
    }
  } catch {}

  // Aufgabe 376a: al_id-Registry vom alten Pro-Gerät-Stand auf den Profil-Stand
  // bringen. Zwei Schritte, beide idempotent:
  //  1) UNIQUE(al_id) entfernen — ab 376a teilen sich die Geräte eines Profils
  //     denselben al_id-Wert, das alte UNIQUE würde das verbieten. sql.js kann
  //     keinen Constraint per ALTER droppen → Tabelle einmalig neu fassen.
  //  2) Backfill: bestehende Mehrgeräte-Profile haben je Gerät noch eine eigene
  //     al_id; pro EUDI-Profil die nicht-abgespaltenen Geräte auf EINE al_id
  //     (älteste = kleinste seq) zusammenziehen.
  try {
    const info = db.exec(`SELECT sql FROM sqlite_master WHERE type='table' AND name='al_id_registry'`);
    const ddl = info.length && info[0].values.length ? String(info[0].values[0][0]) : '';
    if (/al_id\s+TEXT\s+UNIQUE/i.test(ddl)) {
      db.run('BEGIN IMMEDIATE');
      try {
        // 997a: `changed_at` gehört mit in die neu gefasste Tabelle — sonst
        // nähme dieses Umfassen die Spalte wieder weg (die ALTER-Nachrüstung
        // oben lief davor) und jeder AL-ID-Wechsel liefe danach auf Fehler.
        // Werte werden nicht übernommen: eine Datenbank, die noch das alte
        // UNIQUE trägt, ist von vor 376a — dort hat nie jemand gewechselt.
        db.run(`CREATE TABLE al_id_registry_new (
          device_id  TEXT PRIMARY KEY,
          al_id         TEXT NOT NULL,
          kind          TEXT NOT NULL,
          seq           INTEGER NOT NULL,
          created_at    TEXT NOT NULL,
          changed_at    TEXT
        )`);
        db.run(`INSERT INTO al_id_registry_new (device_id, al_id, kind, seq, created_at)
                SELECT device_id, al_id, kind, seq, created_at FROM al_id_registry`);
        db.run(`DROP TABLE al_id_registry`);
        db.run(`ALTER TABLE al_id_registry_new RENAME TO al_id_registry`);
        // 1000: Das DROP nimmt die Indizes der alten Tabelle mit — die Indizes für
        // die Vergabe-Frage „schon belegt?" hier gleich wieder mitziehen, sonst
        // fehlen sie bis zum nächsten Serverstart. Beide: exakt (1000) und über
        // die vereinheitlichte Form (1001a).
        db.run(`CREATE INDEX IF NOT EXISTS idx_al_id_registry_al_id ON al_id_registry(al_id)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_al_id_registry_canon ON al_id_registry(${alIdCanonSql('al_id')})`);
        db.run('COMMIT');
      } catch (e) { try { db.run('ROLLBACK'); } catch {} throw e; }
    }
  } catch {}
  try {
    const groups = db.exec(
      `SELECT eil.eudi_hash
         FROM eudi_identity_link eil
         JOIN al_id_registry reg ON reg.device_id = eil.device_id AND reg.kind = 'person'
        WHERE eil.is_separated = 0
        GROUP BY eil.eudi_hash
       HAVING COUNT(DISTINCT reg.al_id) > 1`
    );
    if (groups.length && groups[0].values.length) {
      for (const [eudiHash] of groups[0].values) {
        const canon = db.exec(
          `SELECT reg.al_id, reg.seq FROM al_id_registry reg
             JOIN eudi_identity_link eil ON eil.device_id = reg.device_id
            WHERE eil.eudi_hash = ? AND eil.is_separated = 0 AND reg.kind = 'person'
            ORDER BY reg.seq ASC LIMIT 1`,
          [eudiHash]
        );
        if (!canon.length || !canon[0].values.length) continue;
        // Nicht `canonAlId` nennen — so heißt seit 1001a die importierte
        // Falt-Funktion, und eine gleichnamige Variable hier würde sie in diesem
        // Block verdecken.
        const [canonicalAlId, canonicalSeq] = canon[0].values[0];
        const ids = db.exec(
          `SELECT device_id FROM eudi_identity_link WHERE eudi_hash = ? AND is_separated = 0`,
          [eudiHash]
        );
        if (ids.length) for (const [id] of ids[0].values) {
          db.run(
            `UPDATE al_id_registry SET al_id = ?, seq = ? WHERE device_id = ? AND kind = 'person'`,
            [canonicalAlId, canonicalSeq, id]
          );
        }
      }
    }
  } catch {}

  // 607s: Konto-AL-ID-Anker für alle Bestands-Konten festschreiben (idempotent).
  // Nach dem 376a-Backfill trägt jedes nicht-abgespaltene App-Gerät die kanonische
  // (älteste) AL-ID seines Kontos. Diese je eudi_hash als Anker sichern, damit sie
  // den Wegfall aller App-Geräte überlebt (nur Nest übrig) und das nächste daneben
  // gekoppelte App-Gerät sie erbt. Speicher-Geräte (Nest, is_storage_device=1)
  // fallen durch den JOIN raus. Vorhandene Anker bleiben unberührt (DO NOTHING).
  try {
    const accounts = db.exec(
      `SELECT eil.eudi_hash, reg.al_id, reg.seq
         FROM eudi_identity_link eil
         JOIN al_id_registry reg ON reg.device_id = eil.device_id AND reg.kind = 'person'
        WHERE eil.is_separated = 0 AND eil.is_storage_device = 0
        ORDER BY reg.seq ASC`
    );
    if (accounts.length && accounts[0].values.length) {
      const seen = new Set();
      for (const [eudiHash, alId, seq] of accounts[0].values) {
        if (seen.has(eudiHash)) continue; // erste Zeile je Hash = kleinste seq (ORDER BY)
        seen.add(eudiHash);
        db.run(
          `INSERT INTO al_id_account_anchor (eudi_hash, al_id, seq, created_at) VALUES (?, ?, ?, ?)
           ON CONFLICT(eudi_hash) DO NOTHING`,
          [eudiHash, alId, seq, new Date().toISOString()]
        );
      }
    }
  } catch {}

  // Aufgabe 503: Backfill der Verwalter-Beziehung über die Geräte eines Kindes.
  // Bestehende Kind-Konten, die schon ein zweites Gerät verknüpft haben, BEVOR die
  // Propagation (propagateGuardianToNewDevice) existierte: deren Zweitgerät-Zeile
  // trägt keinen Verwalter und fsk_stufe = 0 — der Verwalter sieht es nicht, und es
  // entgeht allen Kinderschutz-Sperren. Für jeden EUDI-Hash mit mindestens einem
  // guardian-tragenden, nicht-abgespaltenen Gerät: Verwalter + FSK auf alle nicht-
  // abgespaltenen Geschwister-Zeilen ohne Verwalter übertragen.
  try {
    const groups = db.exec(
      `SELECT DISTINCT eil.eudi_hash
         FROM eudi_identity_link eil
         JOIN user_auth ua ON ua.device_id = eil.device_id
        WHERE eil.is_separated = 0
          AND (ua.guardian_1 IS NOT NULL OR ua.guardian_2 IS NOT NULL)`
    );
    if (groups.length && groups[0].values.length) {
      for (const [eudiHash] of groups[0].values) {
        const src = db.exec(
          `SELECT ua.guardian_1, ua.guardian_2, ua.fsk_stufe
             FROM eudi_identity_link eil
             JOIN user_auth ua ON ua.device_id = eil.device_id
            WHERE eil.eudi_hash = ? AND eil.is_separated = 0
              AND (ua.guardian_1 IS NOT NULL OR ua.guardian_2 IS NOT NULL)
            ORDER BY (ua.fsk_stufe > 0) DESC, ua.fsk_stufe ASC
            LIMIT 1`,
          [eudiHash]
        );
        if (!src.length || !src[0].values.length) continue;
        const [g1, g2, fsk] = src[0].values[0];
        db.run(
          `UPDATE user_auth SET guardian_1 = ?, guardian_2 = ?, fsk_stufe = ?
            WHERE device_id IN (
              SELECT eil.device_id FROM eudi_identity_link eil
               WHERE eil.eudi_hash = ? AND eil.is_separated = 0
            )
            AND guardian_1 IS NULL AND guardian_2 IS NULL`,
          [g1 ?? null, g2 ?? null, fsk ?? 0, eudiHash]
        );
      }
    }
  } catch {}

  // 717 (Welle B): Die frühere Hauptgerät-Markierung (aregoland_main_device) ist
  // ABGESCHAFFT — das Hauptgerät wählt die App deterministisch selbst (ältestes
  // nicht-abgespaltenes Personen-Gerät, client-seitig aus der Geräte-Liste).
  // Der Server hält dazu KEINEN Zustand mehr.
  try { db.run(`DROP TABLE IF EXISTS aregoland_main_device`); } catch {}

  // Aufgabe 1082: Community-Kalender-Abos (Privacy-Preserving)
  // Server speichert pro Raum eine Liste anonymer opaker Sub-Tokens.
  // Token → space_id, NIE Token → device_id (sonst Privacy-Bruch).
  db.run(`
    CREATE TABLE IF NOT EXISTS calendar_subscriptions (
      sub_token   TEXT PRIMARY KEY,
      space_id    TEXT NOT NULL,
      created_at  TEXT NOT NULL
    )
  `);
  db.run(`CREATE INDEX IF NOT EXISTS idx_calendar_subs_space ON calendar_subscriptions(space_id)`);
  // Cache der öffentlichen Event-Posts pro Raum — Snapshot, vom Autor gepushed.
  db.run(`
    CREATE TABLE IF NOT EXISTS calendar_feed (
      space_id        TEXT NOT NULL,
      post_id         TEXT NOT NULL,
      title           TEXT NOT NULL,
      event_date      TEXT NOT NULL,
      event_time      TEXT,
      event_location  TEXT,
      updated_at      TEXT NOT NULL,
      PRIMARY KEY (space_id, post_id)
    )
  `);
  db.run(`CREATE INDEX IF NOT EXISTS idx_calendar_feed_space ON calendar_feed(space_id)`);
  // Aufgabe 1161: zusätzliche Felder für RFC-5545-Treue im externen CalDAV-Feed.
  // Werden vom Mitglied-Broadcast befüllt; alte Snapshots bleiben kompatibel (NULL).
  try { db.run(`ALTER TABLE calendar_feed ADD COLUMN event_end_time TEXT DEFAULT NULL`); } catch {}
  try { db.run(`ALTER TABLE calendar_feed ADD COLUMN description    TEXT DEFAULT NULL`); } catch {}
  try { db.run(`ALTER TABLE calendar_feed ADD COLUMN rrule          TEXT DEFAULT NULL`); } catch {}
  // Aufgabe 1178b: per-Event public-Flag — nur Events mit is_public = 1 landen
  // im /public-space/<slug>-Render. CalDAV-Subscriber und Alltag-Layer sehen
  // weiterhin alle Events (Mitgliedschafts-Permission, gleiches Sicht-Modell).
  try { db.run(`ALTER TABLE calendar_feed ADD COLUMN is_public INTEGER NOT NULL DEFAULT 0`); } catch {}

  // Aufgabe 1137a: Tombstone-Liste für endgültig gelöschte Aregoland-IDs.
  // Enthält ausschließlich den öffentlichen Identifier — keinen Konto-Zustand,
  // keine personenbezogenen Daten. Verhindert Resurrection nach Konto-Reset
  // (offline-Gerät könnte sonst per WS-Auth-Auto-Insert die ID neu anlegen).
  // TTL 30 Tage: nach Ablauf sind alle bekannten Geräte sicher 410'd, der
  // Tombstone kann verschwinden, ein neuer Nutzer könnte die ID rein
  // theoretisch wieder belegen (kryptographisch unmöglich ohne den Schlüssel).
  db.run(`
    CREATE TABLE IF NOT EXISTS deleted_device_ids (
      device_id TEXT PRIMARY KEY,
      deleted_at   TEXT NOT NULL
    )
  `);
  // Aufgabe 1138: deletion_reason ('manual' | 'auto_cleanup' | 'unpaid') auf der
  // Tombstone-Zeile. Wird im computeStatsSnapshot nicht direkt ausgewertet
  // (Counter sitzen in lifetime_counters), erleichtert aber forensische Checks.
  try { db.run(`ALTER TABLE deleted_device_ids ADD COLUMN deletion_reason TEXT DEFAULT NULL`); } catch {}

  // Aufgabe 1212: Hash-Spur für EUDI-Wiederbelebung. Wenn der Auto-Cleanup eine
  // EUDI-verknüpfte Gruppe komplett löscht, bleibt nur der Hash hier als Marker
  // — kein Klartext, keine alten Daten. `/eudi/recover` antwortet bei Treffer
  // mit `previously_existed:true`, damit der Client einen Wiederbeleben-Dialog
  // anzeigen kann (neue ID, alte ID wird nicht zurückgeholt). Kein TTL: die
  // Spur soll Jahre überdauern, weil EUDI-Wiederbelebung jederzeit möglich
  // sein muss. Wird beim erfolgreichen `/eudi/register` gelöscht (User ist da).
  db.run(`
    CREATE TABLE IF NOT EXISTS deleted_eudi_traces (
      eudi_hash  TEXT PRIMARY KEY,
      deleted_at TEXT NOT NULL
    )
  `);

  // Aufgabe 574g (Schalter 4): signiertes Geräte-Widerruf-Flag (Hold-und-Pull).
  // Ein Konto-Gerät signiert „dieses Gerät ist entkoppelt/verloren" mit seinem
  // eigenen Geräte-Schlüssel; der Server hinterlegt NUR das Flag + Signatur +
  // Aussteller-ID (KEIN Inhalt — eiserne Regel; ein signiertes Bann-Flag ist
  // erlaubt). Das Ziel-Gerät holt es beim nächsten Kontakt und verifiziert die
  // Signatur SELBST gegen sein lokales, P2P-aufgebautes Konto-Geräte-Roster. Der
  // Server ist nur blinder Briefkasten — er kann das Flag nicht fälschen, weil das
  // Ziel die Signatur lokal prüft (ein gehackter/leerer Server erzwingt KEIN Wipe).
  db.run(`
    CREATE TABLE IF NOT EXISTS device_revocation (
      target_device_id TEXT PRIMARY KEY,
      issuer_device_id TEXT NOT NULL,
      action           TEXT NOT NULL,
      issued_at        TEXT NOT NULL,
      signature        TEXT NOT NULL,
      created_at       TEXT NOT NULL
    )
  `);

  // Aufgabe 1138: Lifetime-Counter (KV) — kumulative Zähler, die aus den jetzigen
  // Tabellen nicht rekonstruiert werden können (gelöschte IDs/Räume/Hashes).
  // Wird beim Snapshot ausgewertet, niemals zurückgesetzt.
  db.run(`
    CREATE TABLE IF NOT EXISTS lifetime_counters (
      counter_key TEXT PRIMARY KEY,
      value       INTEGER NOT NULL DEFAULT 0
    )
  `);

  // Aufgabe 1138: Stats-Snapshot — Cache der für /api/public-stats berechneten
  // Werte. Wird stündlich vom MaintenanceTick aktualisiert, Endpoint liest nur.
  db.run(`
    CREATE TABLE IF NOT EXISTS stats_snapshot (
      counter_key TEXT PRIMARY KEY,
      value       INTEGER NOT NULL DEFAULT 0,
      computed_at TEXT NOT NULL
    )
  `);

  // Aufgabe 1176: Soft-Block-Tabelle (Niu Niu Niu). Eskalations-Stufe vor dem
  // permanenten EUDI-Hash-Bann — eine spezifische Aktion ist für 1–N Tage
  // gesperrt, App selbst bleibt nutzbar. Status-Maschine: 'active' → 'expired'
  // (durch Maintenance-Tick) oder 'revoked' (durch Admin). Counter pro
  // device_id liefert die 3-Stufen-Eskalation (30d/90d-Fenster).
  db.run(`
    CREATE TABLE IF NOT EXISTS aregoland_soft_blocks (
      id            TEXT PRIMARY KEY,
      device_id  TEXT NOT NULL,
      scope         TEXT NOT NULL,
      scope_target  TEXT NOT NULL,
      reason        TEXT NOT NULL DEFAULT '',
      set_by        TEXT NOT NULL,
      set_at        TEXT NOT NULL,
      expires_at    TEXT NOT NULL,
      status        TEXT NOT NULL DEFAULT 'active',
      revoked_at    TEXT,
      revoked_by    TEXT
    )
  `);
  try { db.run(`CREATE INDEX IF NOT EXISTS idx_soft_blocks_aregoland ON aregoland_soft_blocks(device_id, status)`); } catch {}
  try { db.run(`CREATE INDEX IF NOT EXISTS idx_soft_blocks_scope ON aregoland_soft_blocks(device_id, scope, scope_target, status)`); } catch {}

  // Aufgabe 1208: Permanenter Haus-Bann (Stufe darüber). Eine Aregoland-ID wird
  // dauerhaft aus einem konkreten Space ausgesperrt. Server löst den EUDI-Hash
  // (aus eudi_identity_link oder dem Legacy-Feld user_auth.eudi_hash) beim
  // Setzen auf und persistiert ihn parallel — damit ein abgespaltenes Zweit-
  // Profil derselben Person ebenfalls greift. Das Haus/UI sieht den eudi_hash
  // niemals; alle GET-Responses filtern das Feld heraus. Statusmaschine:
  // 'active' → 'revoked' (Admin-Aktion). Kein Ablauf (Permanent-Bann).
  db.run(`
    CREATE TABLE IF NOT EXISTS aregoland_space_bans (
      id            TEXT PRIMARY KEY,
      space_id      TEXT NOT NULL,
      device_id  TEXT NOT NULL,
      eudi_hash     TEXT,
      reason        TEXT NOT NULL DEFAULT '',
      set_by        TEXT NOT NULL,
      set_at        TEXT NOT NULL,
      status        TEXT NOT NULL DEFAULT 'active',
      revoked_at    TEXT,
      revoked_by    TEXT
    )
  `);
  try { db.run(`CREATE INDEX IF NOT EXISTS idx_space_bans_space ON aregoland_space_bans(space_id, status)`); } catch {}
  try { db.run(`CREATE INDEX IF NOT EXISTS idx_space_bans_aid ON aregoland_space_bans(device_id, status)`); } catch {}
  try { db.run(`CREATE INDEX IF NOT EXISTS idx_space_bans_eudi ON aregoland_space_bans(eudi_hash, space_id, status)`); } catch {}

  // Aufgabe 418b: Persönlicher Kontakt-Block auf EUDI-Hash-Ebene. Spiegelbild zum
  // Haus-Bann (aregoland_space_bans), nur ohne Space: blockt EIN Nutzer (blocker_id)
  // eine Person, löst der Server beim Setzen deren EUDI-Hash auf (via
  // eudi_identity_link / Legacy user_auth.eudi_hash) und persistiert ihn parallel
  // — damit ein NEUES/abgespaltenes Profil derselben Person ebenfalls nicht mehr
  // durchkommt (Kontakt-Anfrage). Privacy-Asymmetrie wie beim Haus: der
  // Blockierende erfährt den eudi_hash NIE; alle nach außen sichtbaren Pfade
  // führen den Hash nicht. Der client-seitige Geräte-Block (localStorage
  // aregoland_blocked) bleibt additiv für lokale Filterung bestehender Kontakte —
  // diese Tabelle schließt allein das „neues Profil schreibt mich an"-Loch.
  // Statusmaschine: 'active' → 'revoked' (Aufheben durch denselben Blockierenden).
  // Beide Seiten werden über den EUDI-Hash gespiegelt: target_eudi_hash, damit ein
  // neues Profil der geblockten Person erfasst bleibt; blocker_eudi_hash, damit der
  // Block für ALLE Profile/Geräte des Blockierenden gilt (eine Anfrage an mein
  // Zweit-Gerät greift genauso). So ist es ein echter Person-zu-Person-Block.
  db.run(`
    CREATE TABLE IF NOT EXISTS aregoland_contact_bans (
      id                TEXT PRIMARY KEY,
      blocker_id        TEXT NOT NULL,
      blocker_eudi_hash TEXT,
      target_id         TEXT NOT NULL,
      target_eudi_hash  TEXT,
      set_at            TEXT NOT NULL,
      status            TEXT NOT NULL DEFAULT 'active',
      revoked_at        TEXT
    )
  `);
  try { db.run(`CREATE INDEX IF NOT EXISTS idx_contact_bans_blocker ON aregoland_contact_bans(blocker_id, status)`); } catch {}
  try { db.run(`CREATE INDEX IF NOT EXISTS idx_contact_bans_target ON aregoland_contact_bans(blocker_id, target_id, status)`); } catch {}
  try { db.run(`CREATE INDEX IF NOT EXISTS idx_contact_bans_beudi ON aregoland_contact_bans(blocker_eudi_hash, status)`); } catch {}

  // Aufgabe 182k (Weg C, Teil 1): Server-seitige Zustell-Trennung pro Kanal.
  // Der Gründer veröffentlicht pro beschränktem Kanal die fertige Lese-Allowlist
  // (autorisierte Aregoland-IDs, clientseitig über `memberCanReadChannel`
  // berechnet). Der Server gated damit WS-Join + Sender-Key-Relay: keine Rolle →
  // keine Daten. Der Server kennt KEINE Rollen-Semantik, nur die Leser-Menge je
  // Kanal. Kanäle ohne Zeile (global/öffentlich oder noch nicht publiziert) sind
  // nicht gegated (fail-open) — die kryptografische Garantie liefert Weg A (182i:
  // Schlüssel geht ohnehin nur an Lese-Berechtigte). `version` = monoton
  // steigender Client-Zeitstempel; nur neuere Versionen werden akzeptiert.
  // HINWEIS (Aras-Entscheidung 661g): Bei der Haus-General-Überholung wird das
  // auf Rollen umgestellt (haus-/client-seitig) — der Server entscheidet an
  // dieser Stelle dann NICHTS mehr, und diese server-seitige Leser-Liste
  // (Sozialgraph-Metadaten im Klartext) wird ersatzlos entfernt. Bis dahin
  // nichts umbauen und nicht erweitern.
  db.run(`
    CREATE TABLE IF NOT EXISTS space_channel_acl (
      space_id    TEXT NOT NULL,
      channel_id  TEXT NOT NULL,
      reader_ids  TEXT NOT NULL DEFAULT '[]',
      version     INTEGER NOT NULL DEFAULT 0,
      updated_at  TEXT NOT NULL,
      PRIMARY KEY (space_id, channel_id)
    )
  `);
  try { db.run(`CREATE INDEX IF NOT EXISTS idx_space_channel_acl_space ON space_channel_acl(space_id)`); } catch {}

  // Aufgabe 1178a: Antrag auf öffentliche URL (aregoland.eu/<slug>) für einen
  // öffentlichen Raum. Antrag wird hier persistiert UND als Forgejo-Issue
  // angelegt; Aras prüft manuell und triggert die Aktivierung (Sub b).
  db.run(`
    CREATE TABLE IF NOT EXISTS space_url_requests (
      id                     INTEGER PRIMARY KEY AUTOINCREMENT,
      space_id               TEXT NOT NULL,
      gruender_id            TEXT NOT NULL,
      slug_wish              TEXT NOT NULL,
      impressum_name         TEXT NOT NULL,
      impressum_address      TEXT NOT NULL,
      impressum_contact      TEXT NOT NULL,
      anmerkung              TEXT DEFAULT '',
      disclaimer_accepted_at TEXT NOT NULL,
      forgejo_issue_number   INTEGER DEFAULT NULL,
      status                 TEXT NOT NULL DEFAULT 'pending',
      created_at             TEXT NOT NULL,
      updated_at             TEXT NOT NULL
    )
  `);
  try { db.run(`CREATE INDEX IF NOT EXISTS idx_space_url_requests_space ON space_url_requests(space_id)`); } catch {}
  try { db.run(`CREATE INDEX IF NOT EXISTS idx_space_url_requests_slug ON space_url_requests(slug_wish)`); } catch {}
  try { db.run(`CREATE INDEX IF NOT EXISTS idx_space_url_requests_gruender ON space_url_requests(gruender_id)`); } catch {}
  // Aufgabe 241b: höchstens EIN aktiver (pending/approved) Antrag je Slug —
  // deckt sich mit der Belegt-Prüfung und der Doku-Zusage „eindeutig". Partieller
  // UNIQUE-Index, damit abgelehnte/zurückgezogene Anträge denselben Slug nicht
  // dauerhaft sperren. Schlägt das CREATE fehl (try/catch), weil Alt-Bestand
  // bereits Duplikate enthält, bleibt allein die Anwendungs-Prüfung.
  try { db.run(`CREATE UNIQUE INDEX IF NOT EXISTS uq_space_url_requests_active_slug ON space_url_requests(slug_wish) WHERE status IN ('pending','approved')`); } catch {}
  // Aufgabe 1178b: Reject-Grund persistieren, damit der Settings-Tab nach Reload
  // weiterhin „Antrag abgelehnt: <Grund>" anzeigen kann (Reason kommt vom
  // /admin/space-url-reject-Body).
  try { db.run(`ALTER TABLE space_url_requests ADD COLUMN rejection_reason TEXT DEFAULT NULL`); } catch {}
  // 1018d (R6): Ein genehmigter Antrag geht „mit der Adresse, danach sechs
  // Monate". Der Zeitpunkt, an dem die Adresse wegfiel, stand nirgends — die
  // `public_space_urls`-Zeile verschwindet ersatzlos (Raum-Löschung, Verzeichnis-
  // Abgang), `updated_at` bleibt dabei auf dem Tag der Genehmigung stehen. Ohne
  // eigene Spalte könnte die Frist also gar nicht anlaufen. Der Wartungs-Lauf
  // stempelt hier EINMAL, sobald er einen genehmigten Antrag ohne aktive Adresse
  // sieht; ab dann läuft die halbe Jahresfrist.
  try { db.run(`ALTER TABLE space_url_requests ADD COLUMN address_removed_at TEXT DEFAULT NULL`); } catch {}
  // Aufgabe 521d (Eiserne Regel): Alt-Bestand säubern — bereits abgelehnte
  // Anträge dürfen keine personenbezogenen Impressum-Daten mehr halten (keine
  // Nutzer-Einwilligung). Einmaliger Lauf; betrifft nur Zeilen, die noch Daten
  // tragen. Spalten sind NOT NULL → auf '' statt NULL.
  try {
    db.run(`UPDATE space_url_requests
               SET impressum_name = '', impressum_address = '', impressum_contact = '', anmerkung = ''
             WHERE status = 'rejected'
               AND (impressum_name != '' OR impressum_address != '' OR impressum_contact != '' OR anmerkung != '')`);
  } catch {}

  // Aufgabe 1178b: aktive Slugs — die Aras-bestätigten Aufschalt-Einträge zum
  // Render-Pfad aregoland.eu/<slug>. Wird beim Admin-Activate angelegt; das
  // Impressum wird zum Zeitpunkt der Aktivierung aus space_url_requests
  // hierherkopiert (Snapshot, damit spätere Antrag-Edits den live-Stand nicht
  // verändern können).
  db.run(`
    CREATE TABLE IF NOT EXISTS public_space_urls (
      slug                TEXT PRIMARY KEY,
      space_id            TEXT NOT NULL,
      request_id          INTEGER DEFAULT NULL,
      granted_at          TEXT NOT NULL,
      granted_by          TEXT NOT NULL,
      impressum_name      TEXT NOT NULL,
      impressum_address   TEXT NOT NULL,
      impressum_contact   TEXT NOT NULL
    )
  `);
  try { db.run(`CREATE INDEX IF NOT EXISTS idx_public_space_urls_space ON public_space_urls(space_id)`); } catch {}

  // Aufgabe 1217a: Knoten-Datenmodell (Card 6.73 — dedizierte Haus-Verteiler).
  // Eigene Identitäts-Schicht ohne EUDI-Hash: Node.id ist gebunden an genau
  // einen Space. `scoped_rooms` ist ein JSON-Array von Room-IDs; leer = Haus-
  // weit. Statusmaschine: 'active' → 'revoked' (Schlüssel-Widerruf via DELETE,
  // analog Soft-Block/Permanent-Bann). Pairing läuft über kurzlebige Tokens
  // in der zweiten Tabelle — Daemon zeigt Token bei Erststart in der Konsole,
  // Gründer kopiert ihn in die Aregoland-App.
  db.run(`
    CREATE TABLE IF NOT EXISTS space_nodes (
      id              TEXT PRIMARY KEY,
      space_id        TEXT NOT NULL,
      public_key      TEXT NOT NULL,
      label           TEXT NOT NULL DEFAULT '',
      scoped_rooms    TEXT NOT NULL DEFAULT '[]',
      status          TEXT NOT NULL DEFAULT 'active',
      registered_at   TEXT NOT NULL,
      last_seen_at    TEXT,
      revoked_at      TEXT,
      revoked_by      TEXT
    )
  `);
  try { db.run(`CREATE INDEX IF NOT EXISTS idx_space_nodes_space ON space_nodes(space_id, status)`); } catch {}
  // Audit 248b: durable Setzer-Bindung. Der Widerruf darf nur vom ursprünglichen
  // Claimer ausgehen (der Server hält kein Mitglieder-Roster, kann Gründer/Admin
  // also nicht serverseitig prüfen — gleiche Lage wie beim Anhang-Eigentümer,
  // Audit 6.34c). Die pending_claims-Tabelle taugt nicht als Quelle: der
  // Cleanup-Tick löscht geclaimte Einträge nach 24 h. Darum wandert der Claimer
  // hier auf die dauerhafte Knoten-Zeile. Altbestände vor 248b haben NULL und
  // bleiben widerrufbar (fail-open, wie 6.34c-Altbestände).
  try { db.run(`ALTER TABLE space_nodes ADD COLUMN claimed_by TEXT DEFAULT NULL`); } catch {}

  // SSH-Style-Pairing (Card 6.73, Sub b): der Daemon zeigt beim Erststart einen
  // hoch-entropischen Token in der Konsole und meldet sich gleichzeitig hier als
  // pending-Claim mit seinem öffentlichen Schlüssel an. Der Gründer klebt den
  // Token in die UI ein, die ihn an /space-node/claim sendet — dabei wird der
  // wartende Daemon an einen Space gebunden und bekommt seine `Node.id`.
  // Sub a hatte die Richtung umgekehrt umgesetzt (UI generiert Token, Daemon
  // löst ein); diese Tabelle ersetzt die alte `space_node_pairing_tokens`.
  db.run(`
    CREATE TABLE IF NOT EXISTS space_node_pending_claims (
      token              TEXT PRIMARY KEY,
      public_key         TEXT NOT NULL,
      proposed_label     TEXT NOT NULL DEFAULT '',
      announced_at       TEXT NOT NULL,
      expires_at         TEXT NOT NULL,
      claimed_at         TEXT,
      claimed_by         TEXT,
      claimed_node_id    TEXT
    )
  `);
  try { db.run(`CREATE INDEX IF NOT EXISTS idx_space_node_pending_claims_expiry ON space_node_pending_claims(claimed_at, expires_at)`); } catch {}

  // Sub a-Schema entsorgen, falls noch vorhanden — wir sind vor GA, kein Migrationspfad.
  try { db.run(`DROP TABLE IF EXISTS space_node_pairing_tokens`); } catch {}

  // 536p: Tabelle space_storage_providers (1217e) ENTFERNT — server-gehaltene
  // Speicher-Zugangsdaten waren ein Verstoß gegen „Server speichert nichts".
  // Raum-Anhänge laufen client-direkt in den Per-Haus-Anhang-Speicher (536d/
  // 536k); der Server kennt nur noch den presigned Hetzner-Plattform-Fallback
  // (Env-Creds, Modell b). Alt-Tabelle wegräumen (vor GA, kein Migrationspfad).
  try { db.run(`DROP TABLE IF EXISTS space_storage_providers`); } catch {}

  // 524 A6b (Verstoß 1): Nutzer-Wolke-Metadaten vom Server gelöst. Ordner-/
  // Datei-Index liegt client-seitig (cloud-index-sync.ts) und gleicht P2P ab;
  // der Server hält keine Namen/Ordner/Größen mehr. Tabellen hart gedroppt.
  try { db.run(`DROP TABLE IF EXISTS user_cloud_folders`); } catch {}
  try { db.run(`DROP TABLE IF EXISTS user_cloud_files`); } catch {}

  // ── Aufgabe 486t: Cloud-Backup-Index ENTFERNT ────────────────────────────
  //
  // Der frühere Backup-Index pro Konto (user_cloud_backup_folders/_files, 486h)
  // ist gestrichen. Aras' verschärfte eiserne Regel: der Server führt KEINE
  // Liste / keinen Index / keine Metadaten über die Existenz von Backup-Paketen
  // — auch keine verschlüsselten. „Was ist neu" läuft jetzt P2P zwischen den
  // Geräten bzw. per direktem Cloud-Listing am Client (S3 ListObjects, eigene
  // Cloud des Nutzers). Die alten Tabellen werden nicht mehr angelegt; bestehende
  // bleiben ungenutzt liegen (kein Migrations-Zwang, sie werden nie mehr gelesen).

  // ── Aufgabe 1226a: Replika-Bookkeeping pro Datei (Card 10.12) ──────────────
  //
  // Jede Datei kennt die Liste der Geräte, die sie lokal real halten. Wird vom
  // Commit-Endpoint (Upload-Gerät) und vom POST /user-cloud-file/:id/replica
  // (andere Geräte, die nachladen) gepflegt. Lese-Logik fragt die Liste ab und
  // zeigt online vs. offline an.
  //
  //  status: 'cached'  — Datei real im IndexedDB-Cache des Geräts
  //          'dropped' — Gerät hatte sie mal, ist aber raus (Quota/Manuell)
  // 524a A6a: user_cloud_file_replicas entfernt — Replica-Tracking liegt client-seitig (cloud-index-sync.ts).
  try { db.run(`DROP TABLE IF EXISTS user_cloud_file_replicas`); } catch {}

  // ── Aufgabe 1253a: freie Schlagwort-Markierungen pro Nutzer-Wolke-Datei ───
  //
  // Tags sind Aregoland-Metadaten — beim E2E-Tresor verschlüsselt mit dem
  // nutzer-eigenen Cloud-Master-Key wäre nur dann sinnvoll, wenn der Server
  // sie nie sehen müsste. Da Filter (`?tag=…`) Server-seitige Selektion
  // braucht, bleiben Tags in Klartext in der Aregoland-DB (Trade-off wie
  // bei Datei-Namen — Card 10 E2E-Krypto-Sektion). Verschlüsselt liegen
  // weiterhin nur die Datei-Inhalte beim externen Provider.
  // 524a A6a: user_cloud_file_tags entfernt — Datei-Tags liegen client-seitig.
  try { db.run(`DROP TABLE IF EXISTS user_cloud_file_tags`); } catch {}

  // 542 (Aras-Go): Teilen-Link entfernt — der Server hielt pro Link einen
  // Merkzettel (Link → Datei/Sender, Ablauf) über die Existenz von Nutzerdaten.
  // Das ist ein Server-Index und reibt sich mit der eisernen Regel. Tabelle hart
  // gedroppt, nicht mehr angelegt. Teilen läuft nur noch direkt mit App-Kontakten.
  try { db.run(`DROP TABLE IF EXISTS user_cloud_share_tokens`); } catch {}

  // 524 A6b (Verstoß 1+2): Haus-Wolke-Metadaten vom Server gelöst. Ordner-/
  // Datei-Index der Haus-Wolke läuft über die Haus-Sync (space-cloud-index-sync.ts);
  // der Server hält keine Namen/Ordner/Größen mehr. Tabellen hart gedroppt.
  try { db.run(`DROP TABLE IF EXISTS space_cloud_folders`); } catch {}
  try { db.run(`DROP TABLE IF EXISTS space_cloud_files`); } catch {}

  // ── Aufgabe 1253a: freie Schlagwort-Markierungen pro Haus-Wolke-Datei ─────
  //
  // Spiegel zur Nutzer-Wolke-Tag-Tabelle. `created_by` ist die Aregoland-ID
  // des Mitglieds, das den Tag gesetzt hat (Audit-Spur — jedes schreibfähige
  // Mitglied darf tags an einer Haus-Wolke-Datei pflegen, unabhängig davon
  // wer sie hochgeladen hat).
  // 524a A6a: space_cloud_file_tags entfernt — Haus-Wolke-Tags liegen client-seitig.
  try { db.run(`DROP TABLE IF EXISTS space_cloud_file_tags`); } catch {}

  // 418e/418v → ausgebaut: Die blinden Blob-Ablagen für gewrappte Ordner-
  // Schlüssel (`space_cloud_folder_keys`) und Delegations-Nachweise
  // (`space_cloud_delegations`) waren ein Schlüssel-Vorrat auf dem Server —
  // die eiserne Regel verbietet den ausdrücklich „auch verschlüsselt".
  // Verteilung läuft rein P2P über die Haus-Sync; der Offline-Catch-up ist eine
  // P2P-Anfrage an die Verteiler (space-cloud-folder-key-sync.ts /
  // space-cloud-delegation-sync.ts, Muster wie die Anbieter-Geheimnisse 524bw).
  // Hart gedroppt (live waren 0 Zeilen), idempotent für Bestands-Deployments.
  try { db.run(`DROP TABLE IF EXISTS space_cloud_folder_keys`); } catch {}
  try { db.run(`DROP TABLE IF EXISTS space_cloud_delegations`); } catch {}

  // 524 A6b (Verstoß 1+2): byte-gekoppelte Wolke-Metadaten vom Server gelöst.
  // Provider-Ketten + Anbieter-Geheimnisse liegen client-seitig (cloud-index-
  // sync.ts / cloud-folder-secret-sync.ts / space-cloud-folder-secret-sync.ts),
  // der Byte-Transfer läuft Gerät↔Speicher (cloud-transfer-engine.ts). Hart
  // gedroppt — kein Bestandsdaten-Umzug (Aras 524n).
  try { db.run(`DROP TABLE IF EXISTS user_cloud_folder_providers`); } catch {}
  try { db.run(`DROP TABLE IF EXISTS space_cloud_folder_providers`); } catch {}
  try { db.run(`DROP TABLE IF EXISTS user_cloud_provider_accounts`); } catch {}
  try { db.run(`DROP TABLE IF EXISTS user_cloud_oauth_states`); } catch {}
  try { db.run(`DROP TABLE IF EXISTS user_cloud_file_versions`); } catch {}
  try { db.run(`DROP TABLE IF EXISTS space_cloud_file_versions`); } catch {}
  try { db.run(`DROP TABLE IF EXISTS space_cloud_file_delete_requests`); } catch {}
  // Ältere, unabhängige Server-Aufräumungen (idempotent auf Bestands-Deployments):
  try { db.run(`DROP TABLE IF EXISTS file_signatures`); } catch {}
  try { db.run(`DROP TABLE IF EXISTS user_cloud_settings`); } catch {}
  try { db.run(`DROP TABLE IF EXISTS space_cloud_settings`); } catch {}
}

// ── Konto-Löschung (Aufgabe 1137a) ────────────────────────────────────────────
// Gemeinsamer Pfad für: manueller Konto-Reset, Auto-Cleanup-Cron. Server-State
// wird minimal gehalten — alle Spuren der gelisteten Aregoland-IDs werden
// entfernt, eine Tombstone-Zeile pro ID verhindert das Resurrection-Szenario
// für offline-Geräte.

function isDeviceIdTombstoned(deviceId) {
  try {
    const rows = db.exec(
      `SELECT 1 FROM deleted_device_ids WHERE device_id = ? LIMIT 1`,
      [deviceId]
    );
    return !!(rows.length && rows[0].values.length);
  } catch {
    return false;
  }
}

// Findet den EUDI-Hash für eine Aregoland-ID — sowohl via eudi_identity_link
// (neues Multi-Device-Mapping) als auch über das Legacy-Feld user_auth.eudi_hash.
function findEudiHashForCleanup(deviceId) {
  try {
    const linkRows = db.exec(
      `SELECT eudi_hash FROM eudi_identity_link WHERE device_id = ? LIMIT 1`,
      [deviceId]
    );
    if (linkRows.length && linkRows[0].values.length) {
      return linkRows[0].values[0][0];
    }
    const authRows = db.exec(
      `SELECT eudi_hash FROM user_auth WHERE device_id = ? LIMIT 1`,
      [deviceId]
    );
    if (authRows.length && authRows[0].values.length && authRows[0].values[0][0]) {
      return authRows[0].values[0][0];
    }
  } catch {}
  return null;
}

// Sammelt alle Aregoland-IDs, die zum Konto gehören (entweder via gemeinsamem
// EUDI-Hash oder — wenn kein EUDI verknüpft ist — nur die übergebene ID).
function collectDeviceIdsForDeletion(initiatorDeviceId) {
  const eudiHash = findEudiHashForCleanup(initiatorDeviceId);
  const ids = new Set([initiatorDeviceId]);
  if (eudiHash) {
    try {
      const linkRows = db.exec(
        `SELECT device_id FROM eudi_identity_link WHERE eudi_hash = ?`,
        [eudiHash]
      );
      if (linkRows.length) {
        for (const row of linkRows[0].values) {
          if (row[0]) ids.add(row[0]);
        }
      }
      const legacyRows = db.exec(
        `SELECT device_id FROM user_auth WHERE eudi_hash = ?`,
        [eudiHash]
      );
      if (legacyRows.length) {
        for (const row of legacyRows[0].values) {
          if (row[0]) ids.add(row[0]);
        }
      }
    } catch {}
  }
  return { eudiHash, ids: Array.from(ids) };
}

// Schickt allen online-Sockets der Aregoland-ID einen account_deleted-Push und
// schließt die Verbindungen. Offline-Geräte bekommen den Reset beim nächsten
// WS-Auth/HTTP-Whoami über den Tombstone-Pfad.
function pushAccountDeletedAndClose(deviceId) {
  const sockets = onlineUsers.get(deviceId);
  if (!sockets || !sockets.size) return;
  const payload = JSON.stringify({
    type: 'account_deleted',
    device_id: deviceId,
    timestamp: new Date().toISOString(),
  });
  for (const ws of Array.from(sockets)) {
    try { ws.send(payload); } catch {}
    try { ws.close(4010, 'Account deleted'); } catch {}
  }
}

// ── 1017b: Anhang-Blobs beim Löschen mit abräumen ───────────────────────────
//
// Die Eigentums-Zeile (room_task_attachment_owners) allein zu löschen genügt
// nicht: die verschlüsselte Datei bliebe unbefristet im Plattform-Fallback-Eimer
// liegen — und OHNE Eigentums-Zeile bekäme sie danach auch niemand mehr weg, weil
// /room-task-attachments/delete genau auf `uploader_id` prüft. Eine Nutzer-Datei,
// die keiner mehr löschen kann, ist das Gegenteil von S2 und R6.
//
// Der früher hier angenommene „Haus-/Storage-Lösch-Pfad" räumt keine Dateien:
// deleteSpaceCompletely fasste S3 nie an, und die 30-Tage-Regel im Wartungs-Tick
// entfernt nur den öffentlichen Verzeichnis-Eintrag, nicht das Haus. Darum
// passiert es hier — an den beiden Stellen, an denen wirklich etwas verschwindet
// (Konto-Löschung und Haus-Abbau).
//
// Schlüssel-Format: room-task-attachments/<spaceId>/<attachmentId> (siehe
// /room-task-attachments/upload-url). Der Präfix-Vergleich läuft über substr(),
// nicht über LIKE: `_` ist ein LIKE-Platzhalter und in spaceId erlaubt (safe-
// Regex beim Mint) — mit LIKE träfe „haus_eins" auch „hausXeins" und risse
// fremde Anhänge mit.
function collectAttachmentKeys({ uploaderId = null, spaceId = null } = {}) {
  if (!db) return [];
  try {
    let rows;
    if (uploaderId) {
      rows = db.exec(
        `SELECT s3_key FROM room_task_attachment_owners WHERE uploader_id = ?`,
        [uploaderId]
      );
    } else if (spaceId) {
      const prefix = `room-task-attachments/${spaceId}/`;
      rows = db.exec(
        `SELECT s3_key FROM room_task_attachment_owners WHERE substr(s3_key, 1, ?) = ?`,
        [prefix.length, prefix]
      );
    } else {
      return [];
    }
    if (!rows.length) return [];
    return rows[0].values.map((row) => row[0]).filter(Boolean).map(String);
  } catch {
    return [];
  }
}

// Löscht die Blobs UND ihre Eigentums-Zeilen. Ein fehlgeschlagener Blob-Löschversuch
// wird protokolliert, bricht den Konto-/Haus-Abbau aber nicht ab — genau wie beim
// Backup-Blob in purgeSingleDeviceId. Die Eigentums-Zeile fällt trotzdem: sie
// nennt die Aregoland-ID des Hochladers, und die darf eine Konto-Löschung nicht
// überleben (R6). Bleibt dabei ausnahmsweise ein Blob liegen, steht der Schlüssel
// im Log.
async function purgeAttachments(keys) {
  for (const key of keys) {
    try {
      await deleteFile(key);
    } catch (err) {
      console.error('[Attachment-Purge] Anhang-Blob konnte nicht entfernt werden:', key, err.message);
    }
    try { db.run(`DELETE FROM room_task_attachment_owners WHERE s3_key = ?`, [key]); } catch {}
  }
}

// Alle Häuser, die der Server dieser Gründer-ID zuordnen kann — dieselben zwei
// Quellen, die auch getSpaceFounderId abfragt (öffentliches Verzeichnis + Abo-
// Zeile, letztere trägt rein private Häuser). Ein privates Haus ohne beide Zeilen
// kennt der Server nicht; dessen Anhänge kann auch dieser Pfad nicht finden.
function collectFounderSpaceIds(deviceId) {
  const spaceIds = new Set();
  try {
    const publicRows = db.exec(`SELECT space_id FROM public_spaces WHERE gruender_id = ?`, [deviceId]);
    if (publicRows.length) {
      for (const row of publicRows[0].values) if (row[0]) spaceIds.add(String(row[0]));
    }
  } catch {}
  try {
    const subRows = db.exec(`SELECT space_id FROM space_subscriptions WHERE gruender_id = ?`, [deviceId]);
    if (subRows.length) {
      for (const row of subRows[0].values) if (row[0]) spaceIds.add(String(row[0]));
    }
  } catch {}
  return Array.from(spaceIds);
}

// ── Die Lösch-Kette eines Hauses an EINER Stelle (1018c) ─────────────────────
//
// Fünf Datenarten hängen an einem Haus und haben deshalb keinen eigenen Timer:
// FSK-Freigaben, Gründer-Anker, Beitritts-Anfragen + Kanal-Lesekreise,
// Haus-Knoten und die Anhänge im Rückfall-Speicher. Nach R6 ist das nur dann
// eine Frist, wenn die Kette WIRKLICH hält — eine Zeile, deren Haus fällt, die
// selbst aber stehen bleibt, ist weiterhin fristlos.
//
// NICHT OFFENSICHTLICH — es gab bisher ZWEI Abbau-Pfade, die je eine andere
// Teilmenge räumten: `deleteSpaceCompletely` (Erben-/Pay-Tick) und die
// Haus-Schleife im Konto-Reset des Gründers. `space_channel_acl` und
// `space_nodes` standen in KEINEM von beiden — sie überlebten jedes gelöschte
// Haus. Genau deshalb liegt der Abbau jetzt in dieser einen Funktion: eine
// künftig hinzukommende haus-gebundene Tabelle wird an einer Stelle eingetragen
// und gilt damit für beide Pfade, statt in einem davon vergessen zu werden.
//
// NICHT hier aufgerufen wird der 30-Tage-Inaktivitäts-Lauf des Wartungs-Ticks.
// Der ist ein bloßer VERZEICHNIS-Abgang: er nimmt das Haus aus der öffentlichen
// Suche, das Haus selbst lebt P2P weiter (dieselbe Grenze, die schon für die
// Haus-AL-ID und den Anhang-Purge gilt, siehe 1020/1017b). Würde er diese Zeilen
// mitreißen, verlöre ein bloß stilles Haus seinen Gründer-Anker und seine
// Knoten. Die Kette endet für diese fünf deshalb nicht bei den 30 Tagen des
// Verzeichnis-Eintrags, sondern beim Konto des Gründers (180 bzw. 365 Tage ohne
// Lebenszeichen) — das ist die Endzahl, die auf der öffentlichen Seite steht.
//
// Die Anhang-Blobs bleiben ABSICHTLICH draußen: sie liegen im Object Storage,
// ihr Abbau ist asynchron, und beide Aufrufer erledigen ihn bereits selbst mit
// `purgeAttachments` (der eine synchron-feuernd, der andere awaitend). Diese
// Funktion ist rein synchron, damit sie auch in den beiden synchronen Tick-Pfaden
// aufgerufen werden kann, ohne ein unbeachtetes Promise zu erzeugen.
export function purgeSpaceBoundRows(spaceId) {
  if (!db || !spaceId) return;
  const sid = String(spaceId);
  // Gründer-Anker (trägt auch rein private Häuser).
  try { db.run(`DELETE FROM space_subscriptions WHERE space_id = ?`, [sid]); } catch {}
  // FSK-Freigabe. Ein Wiederbeleben durch `reconcileFskApprovals` droht nur,
  // solange die Haus-ID noch in der per Hand gepflegten Freigabe-Liste steht;
  // dann legt der nächste Server-Start eine Zeile für ein Haus an, das es nicht
  // mehr gibt. Das ist ein Listen-Pflegefall der Betreiber-Hand, kein Grund, die
  // Zeile eines abgebauten Hauses stehen zu lassen (366ad verbietet nur das
  // Löschen nach ABLAUF im Tick — dort käme sie mit frischem Lebenszeichen
  // zurück und die Freigabe wäre ungewollt wieder scharf).
  try { db.run(`DELETE FROM fsk_approved_spaces WHERE space_id = ?`, [sid]); } catch {}
  // Offene Beitritts-Anfragen.
  try { db.run(`DELETE FROM join_requests WHERE space_id = ?`, [sid]); } catch {}
  // Kanal-Lesekreise — Listen von Geräte-IDs. Standen in keinem Abbau-Pfad.
  try { db.run(`DELETE FROM space_channel_acl WHERE space_id = ?`, [sid]); } catch {}
  // Haus-Knoten samt ihren offenen Kopplungs-Anfragen. Die Anfragen tragen keine
  // `space_id` (sie entstehen, BEVOR ein Knoten einem Haus zugeordnet ist) — sie
  // hängen über `claimed_node_id` an den Knoten dieses Hauses. Deshalb erst die
  // Anfragen über die Knoten-IDs, dann die Knoten selbst; umgekehrt wäre die
  // Zuordnung schon weg. Nicht eingelöste Anfragen laufen ohnehin über ihre
  // eigene 24-Stunden-Frist aus (`cleanupExpiredPairingTokens`).
  try {
    db.run(
      `DELETE FROM space_node_pending_claims
        WHERE claimed_node_id IN (SELECT id FROM space_nodes WHERE space_id = ?)`,
      [sid]
    );
  } catch {}
  try { db.run(`DELETE FROM space_nodes WHERE space_id = ?`, [sid]); } catch {}
  // Haus-Bann-Liste. Sie ist eine Entscheidung über einen Menschen und hat
  // deshalb ihre eigene Sechs-Monats-Frist (1018d) — aber ohne das Haus, für das
  // sie gilt, hat sie überhaupt keinen Zweck mehr und geht sofort.
  try { db.run(`DELETE FROM aregoland_space_bans WHERE space_id = ?`, [sid]); } catch {}
  // Raum-Adress-Antrag samt der vergebenen Adresse. Der Antrag trägt bei
  // `pending`/`approved` die Impressum-Angaben (Name, Anschrift, Kontakt) — die
  // dürfen ein abgebautes Haus keine Sekunde überleben.
  try { db.run(`DELETE FROM public_space_urls WHERE space_id = ?`, [sid]); } catch {}
  try { db.run(`DELETE FROM space_url_requests WHERE space_id = ?`, [sid]); } catch {}
  // Kalender-Anhängsel und die Haus-AL-ID räumen beide Aufrufer schon selbst;
  // hier doppelt gemoppelt, damit ein dritter Aufrufer nichts vergisst.
  try { db.run(`DELETE FROM calendar_subscriptions WHERE space_id = ?`, [sid]); } catch {}
  try { db.run(`DELETE FROM calendar_feed WHERE space_id = ?`, [sid]); } catch {}
  try { db.run(`DELETE FROM al_id_registry WHERE device_id = ? AND kind = 'space'`, [sid]); } catch {}
}

// Entfernt alle Server-Spuren einer einzelnen Aregoland-ID. Idempotent.
async function purgeSingleDeviceId(deviceId, { reason = 'unknown' } = {}) {
  // Backup-Blob aus Object Storage (Hetzner) entfernen, falls vorhanden
  try {
    const rows = db.exec(
      `SELECT backup_s3_key FROM user_auth WHERE device_id = ? AND backup_s3_key IS NOT NULL`,
      [deviceId]
    );
    if (rows.length && rows[0].values.length && rows[0].values[0][0]) {
      const key = rows[0].values[0][0];
      try { await deleteFile(key); } catch (err) {
        console.error('[Account-Delete] S3-Blob konnte nicht entfernt werden:', err.message);
      }
    }
  } catch {}

  // DB-Cleanup — alle Tabellen mit device_id-Bezug
  try { db.run(`DELETE FROM user_directory WHERE device_id = ?`, [deviceId]); } catch {}
  // 374: Den flüchtigen In-Speicher-Identitäts-Schlüssel mit-entfernen (der Server
  // hält keinen dauerhaften Schlüssel mehr; der frühere identity_key_anchors-
  // Eintrag entfällt). Der Tombstone verhindert Resurrection.
  try { onlineIdentityKeys.delete(deviceId); } catch {}
  try { db.run(`DELETE FROM push_tokens WHERE device_id = ?`, [deviceId]); } catch {}
  try { db.run(`DELETE FROM reminder_schedule WHERE device_id = ?`, [deviceId]); } catch {}
  // 379e: pre_key_bundles entfernt — kein Cascade mehr nötig.
  try { db.run(`DELETE FROM eudi_identity_link WHERE device_id = ?`, [deviceId]); } catch {}
  // Aufgabe 1175b: Hauptgerät-Marker mit weg, falls vorhanden.
  try { db.run(`DELETE FROM guardian_audit_log WHERE child_id = ? OR guardian_id = ?`, [deviceId, deviceId]); } catch {}
  // 483h/483l: guardian_settings_sync und pending_child_sync sind ausgebaut — beim
  // Konto-Reset nichts mehr zu löschen (keine Verwalter→Kind-Server-Puffer mehr).
  // 550a: pending_call_permits ist entfernt — nichts mehr zu löschen.
  try { db.run(`DELETE FROM invite_registry WHERE founder_id = ?`, [deviceId]); } catch {}
  try { db.run(`DELETE FROM join_requests WHERE user_id = ? OR gruender_id = ?`, [deviceId, deviceId]); } catch {}
  // Was mit den Häusern des Gründers passiert, entscheidet die Einstellung AM
  // HAUS — nicht mehr der Löschgrund. Ob das Konto über `manual` (Konto
  // zurücksetzen), `auto_cleanup` (Inaktivität) oder `unpaid` verschwindet,
  // spielt keine Rolle (Aras: „Grund egal").
  //   * `transfer` (Standard, auch für Bestands-Häuser): das Haus bleibt stehen
  //     und geht in die 60-Tage-Erben-Übergabe mit 14-Tage-Fenster pro Erbe.
  //     Erster Erbe laut Erbfolge bzw. Verwalter-Fallback bekommt das Angebot;
  //     der Cron-Tick stuft weiter oder löscht nach 60 Tagen. Der Server kennt
  //     Erbfolge + Mitglieder nicht (P2P) — die Clients entscheiden lokal
  //     anhand des `current_heir_index`.
  //   * `dissolve`: das Haus geht mit dem Konto weg, wie bisher.
  // 1017b: Welche Häuser diesem Konto gehören, muss VOR den Löschungen
  // feststehen — danach ist die Zuordnung Gründer→Haus weg und die Anhänge
  // dieser Häuser wären nicht mehr auffindbar.
  const ownSpaceIds = collectFounderSpaceIds(deviceId);
  const spacesToTransfer = [];
  const spacesToDissolve = [];
  for (const spaceId of ownSpaceIds) {
    if (founderGoneActionFor(spaceId) === 'transfer') spacesToTransfer.push(spaceId);
    else spacesToDissolve.push(spaceId);
  }

  // ── Weitergeben ───────────────────────────────────────────────────────────
  for (const spaceId of spacesToTransfer) {
    try {
      insertFounderDeletion(spaceId, deviceId, reason);
      const fd = loadFounderDeletion(spaceId);
      if (!fd) continue;
      broadcastToAllOnline({
        type: 'space_founder_deleted',
        space_id: spaceId,
        old_founder_id: deviceId,
        founder_deleted_at: fd.founder_deleted_at ?? new Date().toISOString(),
        grace_ends_at: fd.grace_ends_at,
        current_heir_index: fd.current_heir_index,
        current_heir_window_ends_at: fd.current_heir_window_ends_at,
        reason,
      });
    } catch (err) {
      console.error('[Heir] Übergabe-Zeile fehlgeschlagen für', spaceId, err.message);
    }
  }

  // ── Auflösen ──────────────────────────────────────────────────────────────
  if (spacesToDissolve.length) {
    let publicDissolved = 0;
    for (const spaceId of spacesToDissolve) {
      try {
        const row = db.exec(`SELECT space_id FROM public_spaces WHERE space_id = ?`, [spaceId]);
        if (row.length && row[0].values.length) publicDissolved += 1;
      } catch {}
      try { db.run(`DELETE FROM public_spaces WHERE space_id = ?`, [spaceId]); } catch {}
    }
    if (publicDissolved) bumpLifetimeCounter('spaces_deleted', publicDissolved);
    // 1018c: Der haus-gebundene Abbau läuft über die Haus-Liste, NICHT über
    // `public_spaces` — sonst blieben die rein privaten Häuser des Gründers außen
    // vor, die der Server allein über die Abo-Zeile kennt. Genau daran hing die
    // FSK-Freigabe eines privaten Hauses bisher unbefristet fest: die Schleife
    // darüber lief nur über `public_spaces`.
    // 1020: Die AL-H-ID jedes mitgelöschten Hauses fällt mit — dieselbe Grenze wie
    // beim Anhang-Purge: hier verschwindet das Haus wirklich, beim bloßen
    // Verzeichnis-Abgang (Wartungs-Tick, DELETE /spaces/<id>) nicht.
    for (const spaceId of spacesToDissolve) {
      purgeSpaceBoundRows(spaceId);
      // Die Abo-Zeile ist der Gründer-Anker; beim aufgelösten Haus fällt sie mit.
      // NUR hier — bei einem weitergegebenen Haus muss sie stehen bleiben, sonst
      // wüsste der Server nach der Übergabe nicht mehr, dass es das Haus gibt.
      try { db.run(`DELETE FROM space_subscriptions WHERE space_id = ?`, [spaceId]); } catch {}
    }
    // 1017b: Das Haus ist weg — seine Anhänge im Plattform-Fallback-Eimer sind
    // damit unerreichbar und müssen mit. Das trifft auch Anhänge, die andere
    // Mitglieder hochgeladen haben: ohne Haus kommt niemand mehr an sie heran,
    // sie lägen sonst für immer im Eimer.
    for (const spaceId of spacesToDissolve) {
      await purgeAttachments(collectAttachmentKeys({ spaceId }));
    }
  }
  // Verwalter-Verknüpfung in fremden user_auth-Zeilen lösen (Kind verliert Eltern,
  // wenn Eltern-Konto gelöscht wird).
  try { db.run(`UPDATE user_auth SET guardian_1 = NULL WHERE guardian_1 = ?`, [deviceId]); } catch {}
  try { db.run(`UPDATE user_auth SET guardian_2 = NULL WHERE guardian_2 = ?`, [deviceId]); } catch {}
  // 208c: Nachweis-Eigentums-Einträge dieses Hochladers lösen — 1017b: samt der
  // Dateien selbst. Der früher hier angenommene „Haus-/Storage-Lösch-Pfad" räumt
  // keine Blobs; ohne diese Zeile bliebe die Datei unbefristet im Eimer und
  // niemand könnte sie mehr löschen (siehe purgeAttachments).
  await purgeAttachments(collectAttachmentKeys({ uploaderId: deviceId }));
  // Doppelter Boden — im Normalfall ein Nulltreffer: purgeAttachments hat die
  // Zeilen schon entfernt. Steht hier trotzdem, damit auf keinem denkbaren Weg ein
  // Eigentums-Vermerk mit der Aregoland-ID eines gelöschten Kontos zurückbleibt.
  try { db.run(`DELETE FROM room_task_attachment_owners WHERE uploader_id = ?`, [deviceId]); } catch {}
  // 1017a: Die AL-ID-Zuordnung überlebt die Konto-Löschung NICHT (R6) — sie geht
  // mit dem Konto, ohne Frist. Doppelvergabe entsteht dadurch nicht: al_id_counters
  // läuft nur vorwärts, eine gelöschte Nummer zieht der Zähler nie erneut.
  // NUR die Geräte-Zeile: der kontoweite Anker (al_id_account_anchor) darf hier
  // nicht fallen — er ist genau dafür da, den Wegfall einzelner App-Geräte zu
  // überleben (607s). Er fällt am Ende von deleteAccountForUser, wenn ALLE IDs
  // des Kontos durch sind.
  try { db.run(`DELETE FROM al_id_registry WHERE device_id = ?`, [deviceId]); } catch {}
  // 1018d: Der Geräte-Widerruf ist ein Sicherheits-Zustand, kein Urteil über einen
  // Menschen — er bekommt deshalb KEINEN eigenen Timer, sondern geht mit dem
  // Konto. Bisher ging er gar nicht: auf `device_revocation` gab es nirgends ein
  // DELETE, das signierte „dieses Gerät gehört nicht mehr zum Konto" blieb für
  // immer stehen. Beide Spalten müssen weg — Aussteller und Ziel liegen per
  // Endpunkt-Prüfung (`not_same_account`) immer unter DEMSELBEN EUDI-Hash, sind
  // also stets Geräte genau dieses einen Kontos. Eine Zeile, deren Aussteller
  // gelöscht ist, nennt sonst weiter die Aregoland-ID eines toten Kontos.
  try { db.run(`DELETE FROM device_revocation WHERE target_device_id = ? OR issuer_device_id = ?`, [deviceId, deviceId]); } catch {}
  // 1018d: Kontakt-Sperren, die dieses Konto gesetzt hat oder die gegen es
  // gerichtet sind. Sie haben zwar ihre eigene Sechs-Monats-Frist nach dem
  // Aufheben, aber sobald eine der beiden Seiten gelöscht ist, kann die Sperre
  // niemanden mehr schützen — sie nennt nur noch zwei IDs, eine davon tot.
  try { db.run(`DELETE FROM aregoland_contact_bans WHERE blocker_id = ? OR target_id = ?`, [deviceId, deviceId]); } catch {}
  // 1018d: Zeit-Sperre und Haus-Bann gegen dieses Konto. Auch hier gilt: das
  // gesperrte Konto existiert nicht mehr, es gibt nichts mehr auszusperren.
  try { db.run(`DELETE FROM aregoland_soft_blocks WHERE device_id = ?`, [deviceId]); } catch {}
  try { db.run(`DELETE FROM aregoland_space_bans WHERE device_id = ?`, [deviceId]); } catch {}
  // 1018c: Raum-Adress-Anträge dieses Gründers. Der haus-gebundene Abbau oben
  // erwischt sie über die `space_id`; diese Zeile fängt den Fall, dass der Server
  // das zugehörige Haus gar nicht (mehr) kennt — der Antrag trägt bei
  // `pending`/`approved` Name, Anschrift und Kontakt und darf unter keinen
  // Umständen ohne sein Konto weiterleben.
  try { db.run(`DELETE FROM space_url_requests WHERE gruender_id = ?`, [deviceId]); } catch {}
  // Eigentlicher user_auth-Eintrag zuletzt
  try { db.run(`DELETE FROM user_auth WHERE device_id = ?`, [deviceId]); } catch {}

  // Tombstone setzen — verhindert Resurrection durch offline-Gerät.
  // Aufgabe 1138: deletion_reason für Forensik + Lifetime-Counter.
  const now = new Date().toISOString();
  try {
    db.run(
      `INSERT INTO deleted_device_ids (device_id, deleted_at, deletion_reason) VALUES (?, ?, ?)
       ON CONFLICT(device_id) DO UPDATE SET
         deleted_at = excluded.deleted_at,
         deletion_reason = excluded.deletion_reason`,
      [deviceId, now, reason]
    );
  } catch {}

  // Aufgabe 1138: Lifetime-Counter für Transparenz-Stats.
  // 'unpaid' (Aufgabe 1168 Sub b) bekommt einen eigenen Bucket, damit die 1138-Karte
  // sauber zwischen Inaktivitäts- und Zahlungs-Lösch unterscheiden kann.
  if (reason === 'auto_cleanup') {
    bumpLifetimeCounter('device_ids_deleted_auto', 1);
  } else if (reason === 'unpaid') {
    bumpLifetimeCounter('device_ids_deleted_unpaid', 1);
  } else if (reason === 'manual') {
    bumpLifetimeCounter('device_ids_deleted_manual', 1);
  }

  // Online-Geräte aufräumen
  pushAccountDeletedAndClose(deviceId);

  // In-Memory-Spuren räumen
  try { sessionsByDeviceId.delete(deviceId); } catch {}
  try { onlineUsers.delete(deviceId); } catch {}
  try { hiddenPresenceUsers.delete(deviceId); } catch {}
}

// Endgültige Konto-Löschung: räumt alle Aregoland-IDs unter dem gemeinsamen
// EUDI-Hash; ohne EUDI nur die eine ID. Wird sowohl vom manuellen Reset
// (`POST /account/delete`) als auch vom Auto-Cleanup (Aufgabe 1137c) genutzt.
// `reason` fließt in den 1138-Lifetime-Counter.
async function deleteAccountForUser(initiatorDeviceId, { reason = 'manual' } = {}) {
  const { eudiHash, ids } = collectDeviceIdsForDeletion(initiatorDeviceId);
  for (const id of ids) {
    await purgeSingleDeviceId(id, { reason });
  }
  // 1017a: Der kontoweite AL-ID-Anker fällt erst HIER — nach der Schleife. Er
  // überlebt bewusst den Wegfall einzelner Geräte (607s: „nur noch ein Nest
  // übrig"), aber nicht das Konto: collectDeviceIdsForDeletion hat gerade ALLE
  // IDs dieses EUDI-Hashes geräumt (auch Speicher-Geräte), der Anker ist danach
  // verwaist. Ein Verzeichnis, das den EUDI-Hash eines Menschen dauerhaft mit
  // seiner alten Nummer verknüpft, nachdem er „lösch mich" gesagt hat, ist genau
  // der Rest, den R6 meint. Passt auch zu /eudi/recover: „Wiederbeleben = neue
  // Aregoland-ID unter diesem EUDI-Hash, alte ID bleibt gelöscht" — solange der
  // Anker stand, holte resolveAccountAlId die alte AL-ID trotzdem zurück.
  if (eudiHash) {
    try { db.run(`DELETE FROM al_id_account_anchor WHERE eudi_hash = ?`, [eudiHash]); } catch {}
  }
  return { deleted_count: ids.length };
}

// ── Aufgabe 1138: Transparenz-Stats-Helpers ─────────────────────────────────
// Lifetime-Counters speichern kumulative Werte (gelöschte IDs/Räume, EUDI-Hashes),
// die aus den jetzigen Tabellen nicht rekonstruiert werden können, weil
// Tombstones nach 30 Tagen verschwinden und das Schema sonst keine History hält.
// Counters werden niemals zurückgesetzt.
function bumpLifetimeCounter(key, delta = 1) {
  if (!db) return;
  try {
    db.run(
      `INSERT INTO lifetime_counters (counter_key, value) VALUES (?, ?)
       ON CONFLICT(counter_key) DO UPDATE SET value = value + excluded.value`,
      [key, delta]
    );
  } catch (err) {
    console.error('[Stats-1138] Counter-Update fehlgeschlagen:', key, err.message);
  }
}

function readLifetimeCounter(key) {
  if (!db) return 0;
  try {
    const rows = db.exec(`SELECT value FROM lifetime_counters WHERE counter_key = ?`, [key]);
    if (rows.length && rows[0].values.length) return Number(rows[0].values[0][0] ?? 0);
  } catch {}
  return 0;
}

function singleScalar(sql, params = []) {
  if (!db) return 0;
  try {
    const rows = db.exec(sql, params);
    if (rows.length && rows[0].values.length) return Number(rows[0].values[0][0] ?? 0);
  } catch {}
  return 0;
}

function writeSnapshotValue(key, value, computedAt) {
  if (!db) return;
  try {
    db.run(
      `INSERT INTO stats_snapshot (counter_key, value, computed_at) VALUES (?, ?, ?)
       ON CONFLICT(counter_key) DO UPDATE SET
         value = excluded.value,
         computed_at = excluded.computed_at`,
      [key, Math.max(0, Math.round(value)), computedAt]
    );
  } catch (err) {
    console.error('[Stats-1138] Snapshot-Update fehlgeschlagen:', key, err.message);
  }
}

// Berechnet alle Counter aus den jetzigen Tabellen + Lifetime-Counters und
// schreibt sie in stats_snapshot. Wird stündlich vom MaintenanceTick angestoßen.
function computeStatsSnapshot() {
  if (!db) return;
  const now = new Date().toISOString();

  const idsActive = singleScalar(`SELECT COUNT(*) FROM user_auth`);
  const idsDeletedAuto = readLifetimeCounter('device_ids_deleted_auto');
  const idsDeletedManual = readLifetimeCounter('device_ids_deleted_manual');
  const idsDeletedUnpaid = readLifetimeCounter('device_ids_deleted_unpaid');
  const idsTotalCreated = idsActive + idsDeletedAuto + idsDeletedManual + idsDeletedUnpaid;

  // EUDI-Hashes — Aktiv = COUNT(DISTINCT) in eudi_identity_link. Lifetime =
  // max(counter, aktiv), damit Backfill-Differenz nicht negativ wird.
  const eudiActive = singleScalar(`SELECT COUNT(DISTINCT eudi_hash) FROM eudi_identity_link`);
  const eudiLifetime = Math.max(readLifetimeCounter('eudi_hashes_total_linked'), eudiActive);
  const eudiWithDeleted = Math.max(0, eudiLifetime - eudiActive);

  const spacesActive = singleScalar(`SELECT COUNT(*) FROM public_spaces`);
  const spacesDeleted = readLifetimeCounter('spaces_deleted');
  const spacesTotal = spacesActive + spacesDeleted;

  // Konto-Abo wurde mit 1270 entfernt — nur noch Raum-Abo (1€/öffentlichem Raum).
  // Stillgelegt (SPACE_PAY_ENFORCEMENT = false): es gibt keine bezahlten Abos
  // mehr, jede Zeile steht auf 'active'. Der Zähler würde sonst jedes Haus als
  // zahlendes Abo ausweisen und die Transparenz-Stats meldeten Einnahmen, die
  // niemand zahlt.
  const subscriptionsActive = SPACE_PAY_ENFORCEMENT
    ? singleScalar(`SELECT COUNT(*) FROM space_subscriptions WHERE pay_status IN ('active','trial')`)
    : 0;
  const monthlyRevenueEstimate = subscriptionsActive;

  writeSnapshotValue('device_ids_total_created', idsTotalCreated, now);
  writeSnapshotValue('device_ids_active', idsActive, now);
  writeSnapshotValue('device_ids_deleted_auto', idsDeletedAuto, now);
  writeSnapshotValue('device_ids_deleted_manual', idsDeletedManual, now);
  writeSnapshotValue('device_ids_deleted_unpaid', idsDeletedUnpaid, now);

  writeSnapshotValue('eudi_hashes_total_linked', eudiLifetime, now);
  writeSnapshotValue('eudi_hashes_active', eudiActive, now);
  writeSnapshotValue('eudi_hashes_with_deleted', eudiWithDeleted, now);

  writeSnapshotValue('spaces_total_created', spacesTotal, now);
  writeSnapshotValue('spaces_active', spacesActive, now);
  writeSnapshotValue('spaces_deleted', spacesDeleted, now);

  writeSnapshotValue('subscriptions_active', subscriptionsActive, now);
  writeSnapshotValue('monthly_revenue_estimate_eur', monthlyRevenueEstimate, now);
  writeSnapshotValue('monthly_costs_eur', STATS_MONTHLY_COSTS_EUR, now);
}

// Auto-Cleanup-Cron (Aufgabe 1212, ersetzt 1137c Variante C): durchsetzt
// Inaktivitäts-Fristen 180d/365d-Löschung mit EUDI-Differenzierung.
// Frist-Logik:
//   * EUDI-Hash vorhanden → Gruppen-MAX(letzter_heartbeat) über alle verknüpften
//     Aregoland-IDs entscheidet. Solange ein Gerät einen Heartbeat sendet, läuft
//     kein Timer für die ganze Gruppe.
//   * Kein EUDI-Hash → Frist pro Aregoland-ID.
// Aktionen:
//   * effective_hb < 365 d (mit EUDI) → deleteAccountForUser + Hash-Spur in
//     deleted_eudi_traces. 1 Jahr, weil EUDI-Wiederbelebung jederzeit möglich.
//   * effective_hb < 180 d (ohne EUDI) → deleteAccountForUser. 6 Monate
//     (Korridor-Maximum 3-6 Monate), kulanter weil ohne EUDI kein Recovery-Pfad.
// Idempotent: ein Folge-Lauf findet keine neuen Kandidaten.
export async function runAutoCleanup1137c() {
  if (!db) return { deleted: 0 };
  const now = Date.now();
  const cutoffNoEudiMs = now - 180 * 24 * 60 * 60 * 1000;   // 6 Monate (Aufgabe 1212)
  const cutoffWithEudiMs = now - 365 * 24 * 60 * 60 * 1000; // 1 Jahr (Aufgabe 1212)

  // user_auth einlesen — Heartbeat + Legacy-EUDI-Hash pro ID.
  let authRows;
  try {
    const res = db.exec(
      `SELECT device_id, letzter_heartbeat, eudi_hash FROM user_auth`
    );
    authRows = res.length ? res[0].values : [];
  } catch (err) {
    console.error('[Auto-Cleanup-1137c] user_auth-Read fehlgeschlagen:', err.message);
    return { deleted: 0 };
  }
  if (!authRows.length) return { deleted: 0 };

  // eudi_identity_link einlesen — neues Multi-Device-Mapping bevorzugt.
  let linkRows;
  try {
    const res = db.exec(`SELECT device_id, eudi_hash FROM eudi_identity_link`);
    linkRows = res.length ? res[0].values : [];
  } catch {
    linkRows = [];
  }
  const eudiByDeviceId = new Map(); // device_id → eudi_hash
  for (const [id, hash] of linkRows) if (id && hash) eudiByDeviceId.set(id, hash);

  // Gruppen-MAX im Application-Code: pro EUDI-Hash das jüngste letzter_heartbeat.
  const groupMaxHb = new Map(); // eudi_hash → max ISO-Timestamp
  for (const [id, hb, legacyHash] of authRows) {
    const hash = eudiByDeviceId.get(id) || legacyHash;
    if (!hash || !hb) continue;
    const prev = groupMaxHb.get(hash);
    if (!prev || hb > prev) groupMaxHb.set(hash, hb);
  }

  const groupsToDelete = new Set();     // EUDI-Gruppen für 365d-Löschung
  const singlesToDelete = new Set();    // Aregoland-IDs ohne EUDI für 180d-Löschung

  for (const [deviceId, hb, legacyHash] of authRows) {
    if (!deviceId || !hb) continue;
    const hash = eudiByDeviceId.get(deviceId) || legacyHash;
    const effectiveHb = hash ? (groupMaxHb.get(hash) || hb) : hb;
    const effectiveMs = Date.parse(effectiveHb);
    if (Number.isNaN(effectiveMs)) continue;

    const deleteCutoff = hash ? cutoffWithEudiMs : cutoffNoEudiMs;
    if (effectiveMs < deleteCutoff) {
      if (hash) groupsToDelete.add(hash);
      else singlesToDelete.add(deviceId);
    }
  }

  let deleted = 0;
  // Pro EUDI-Gruppe genau einmal: ein beliebiger Member trägt die Löschung.
  // Hash-Spur in deleted_eudi_traces VOR der Löschung schreiben — purgeSingleDeviceId
  // räumt eudi_identity_link mit weg, danach wäre der Hash-Bezug nicht mehr da.
  for (const hash of groupsToDelete) {
    let initiator = null;
    for (const [id, , legacyHash] of authRows) {
      const h = eudiByDeviceId.get(id) || legacyHash;
      if (h === hash) { initiator = id; break; }
    }
    if (!initiator) continue;
    try {
      db.run(
        `INSERT INTO deleted_eudi_traces (eudi_hash, deleted_at) VALUES (?, ?)
         ON CONFLICT(eudi_hash) DO UPDATE SET deleted_at = excluded.deleted_at`,
        [hash, new Date().toISOString()]
      );
    } catch (err) {
      console.error('[Auto-Cleanup-1137c] Hash-Spur-Insert fehlgeschlagen für', hash, err.message);
    }
    try {
      const res = await deleteAccountForUser(initiator, { reason: 'auto_cleanup' });
      deleted += res?.deleted_count || 0;
    } catch (err) {
      console.error('[Auto-Cleanup-1137c] Gruppen-Löschung fehlgeschlagen für', hash, err.message);
    }
  }
  for (const id of singlesToDelete) {
    try {
      const res = await deleteAccountForUser(id, { reason: 'auto_cleanup' });
      deleted += res?.deleted_count || 0;
    } catch (err) {
      console.error('[Auto-Cleanup-1137c] Löschung fehlgeschlagen für', id, err.message);
    }
  }

  return { deleted };
}

// ── Pay-Status-Maschine (Karenz 7d → Sperre 30d → Lösch) ─────────────────────
// Wird vom Raum-Abo (Sub c) wiederverwendet — Konto-Abo wurde mit 1270 entfernt.
const PAY_GRACE_DAYS = 7;
const PAY_SUSPEND_DAYS = 30;
const PAY_DELETE_DAY = PAY_GRACE_DAYS + PAY_SUSPEND_DAYS; // 37

// Zentraler Schalter: durchsetzt der Server die Pay-Achse überhaupt?
// `false` = Aregoland ist kostenlos. Kein Haus kostet Geld, nichts läuft ab,
// nichts wird wegen Nichtzahlung gesperrt oder gelöscht. Die Mechanik ist
// stillgelegt, nicht ausgebaut — steigen die Server-Kosten irgendwann, wird
// hier auf `true` geschaltet. Client-Spiegel: `PAY_ENFORCEMENT_ENABLED` in
// `src/app/lib/pay-status.ts` (beide gehören immer gemeinsam umgelegt).
// Die Tabelle `space_subscriptions` bleibt in Betrieb: sie ist zugleich der
// Gründer-Anker des Servers (getSpaceFounderId), auch für private Häuser.
const SPACE_PAY_ENFORCEMENT = false;

// Berechnet den Pay-Status aus paid_until + aktuellem Status. Bleibt monoton:
// solange paid_until in der Zukunft, ist der Status active/trial; danach läuft die
// Karenz, dann die Sperre, dann der Lösch-Vormerk. Trial verhält sich nach
// Trial-Ablauf identisch zu paid-Ablauf (UX-fair: 7d Banner, 30d Sperre, Hard-Delete).
function computePayStatusFromExpiry(currentStatus, expiryIso, now = Date.now()) {
  // Stillgelegt: dauerhaft 'active'. Damit fallen Karenz, Sperre und
  // Lösch-Vormerk an JEDER Auswertungsstelle weg — auch bei Bestands-Zeilen
  // mit längst abgelaufenem paid_until (Kalender-Push, Beitritt, Sync-Request,
  // Raum-Nachrichten, Tick).
  if (!SPACE_PAY_ENFORCEMENT) return 'active';
  if (!expiryIso) return currentStatus || 'trial';
  const validUntil = new Date(expiryIso).getTime();
  if (Number.isNaN(validUntil)) return currentStatus || 'trial';
  if (validUntil > now) {
    return currentStatus === 'trial' ? 'trial' : 'active';
  }
  const deltaDays = (now - validUntil) / (24 * 60 * 60 * 1000);
  if (deltaDays >= PAY_DELETE_DAY) return 'deleted_pending';
  if (deltaDays >= PAY_GRACE_DAYS) return 'suspended';
  return 'grace';
}

// ── Aufgabe 1168 Sub c: Raum-Abo (Pay-as-you-go pro Raum) ────────────────────
// Generischer Pay-Mechanismus auf Räume angewandt — Karenz-/Sperr-/Lösch-Achse,
// eigene Daten-Tabelle. `computePayStatusFromExpiry` und die PAY_*-Konstanten
// werden direkt wiederverwendet (Helper-Lib analog zum Client-`src/app/lib/pay-status.ts`).

const SPACE_TRIAL_DAYS = 7;
const SPACE_TOP_UP_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

function loadSpaceSubscription(spaceId) {
  if (!db || !spaceId) return null;
  try {
    const rows = db.exec(
      `SELECT space_id, gruender_id, paid_until, auto_renew, pay_status, created_at, updated_at
       FROM space_subscriptions WHERE space_id = ?`,
      [spaceId]
    );
    if (!rows.length || !rows[0].values.length) return null;
    const [id, gruenderId, paidUntil, autoRenew, payStatus, createdAt, updatedAt] = rows[0].values[0];
    return {
      space_id: id,
      gruender_id: gruenderId,
      paid_until: paidUntil,
      auto_renew: autoRenew === 1 || autoRenew === '1' || autoRenew === true,
      pay_status: payStatus,
      created_at: createdAt,
      updated_at: updatedAt,
    };
  } catch (err) {
    console.error('[Space-Pay-1168c] Read fehlgeschlagen:', err.message);
    return null;
  }
}

function upsertSpaceSubscription(spaceId, gruenderId, fields = {}) {
  if (!db || !spaceId || !gruenderId) return null;
  const now = new Date().toISOString();
  const existing = loadSpaceSubscription(spaceId);
  if (!existing) {
    // Stillgelegt (kostenlos): kein Ablaufdatum, direkt 'active'. Ohne
    // paid_until kippt die Zeile auch dann nicht rückwirkend in Karenz, wenn
    // die Durchsetzung später wieder eingeschaltet wird.
    const defaultPaidUntil = SPACE_PAY_ENFORCEMENT
      ? new Date(Date.now() + SPACE_TRIAL_DAYS * DAY_MS).toISOString()
      : null;
    const paidUntil = fields.paid_until ?? defaultPaidUntil;
    const payStatus = fields.pay_status ?? (SPACE_PAY_ENFORCEMENT ? 'trial' : 'active');
    const autoRenew = fields.auto_renew === false ? 0 : 1;
    try {
      db.run(
        `INSERT INTO space_subscriptions (space_id, gruender_id, paid_until, auto_renew, pay_status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [spaceId, gruenderId, paidUntil, autoRenew, payStatus, now, now]
      );
    } catch (err) {
      console.error('[Space-Pay-1168c] Insert fehlgeschlagen:', err.message);
      return null;
    }
    return loadSpaceSubscription(spaceId);
  }
  // Update — Gründer-Wechsel separat über Erben-Modell (6.26), hier behalten.
  const paidUntil = fields.paid_until !== undefined ? fields.paid_until : existing.paid_until;
  const payStatus = fields.pay_status ?? existing.pay_status;
  const autoRenew = fields.auto_renew === undefined
    ? (existing.auto_renew ? 1 : 0)
    : (fields.auto_renew ? 1 : 0);
  try {
    db.run(
      `UPDATE space_subscriptions
       SET paid_until = ?, auto_renew = ?, pay_status = ?, updated_at = ?
       WHERE space_id = ?`,
      [paidUntil, autoRenew, payStatus, now, spaceId]
    );
  } catch (err) {
    console.error('[Space-Pay-1168c] Update fehlgeschlagen:', err.message);
    return null;
  }
  return loadSpaceSubscription(spaceId);
}

// Maintenance: pro Raum Pay-Status aus paid_until ableiten, deleted_pending → hartes Löschen.
function deleteSpaceCompletely(spaceId, reason) {
  // 1017b: Anhang-Schlüssel des Hauses VOR den DB-Löschungen einsammeln (synchron).
  // Das eigentliche Löschen läuft danach asynchron weiter — diese Funktion hängt
  // in zwei rein synchronen Tick-Pfaden (Heir-Tick, Pay-Tick) und darf nicht async
  // werden, sonst würde aus jedem Aufruf ein unbeachtetes Promise.
  const attachmentKeys = collectAttachmentKeys({ spaceId });
  try { db.run(`DELETE FROM public_spaces WHERE space_id = ?`, [spaceId]); } catch {}
  // 1018c: Alles Haus-Gebundene (Gründer-Anker, FSK-Freigabe, Beitritts-Anfragen,
  // Kanal-Lesekreise, Haus-Knoten, Bann-Liste, Raum-Adresse samt Antrag, Kalender-
  // Anhängsel, Haus-AL-ID) läuft über die eine gemeinsame Kette. Vorher standen
  // hier nur sechs der Tabellen einzeln — `space_channel_acl` und `space_nodes`
  // fehlten, sie überlebten jedes gelöschte Haus.
  // 1020: Die AL-H-ID fällt mit dem Haus. Eine Zeile `space_id → AL-H-…` für ein
  // Haus, das es nicht mehr gibt, dient keinem der vier Zwecke, die S2 dem Server
  // zugesteht — sie ist Server-Wissen ohne Auftrag, unabhängig davon, ob ein
  // Mensch darin steht. Doppelvergabe droht nicht: `al_id_counters` läuft nur
  // vorwärts, eine gelöschte Haus-Nummer zieht der Zähler nie erneut.
  // Aufgabe 1207: aktiver Slug mit-entfernt, damit aregoland.eu/<slug> 404 gibt.
  purgeSpaceBoundRows(spaceId);
  // 1017b: Das Haus ist weg — seine Anhänge im Plattform-Fallback-Eimer sind
  // unerreichbar und würden sonst für immer liegen bleiben.
  if (attachmentKeys.length) {
    purgeAttachments(attachmentKeys).catch((err) => {
      console.error('[Attachment-Purge] Haus-Anhänge fehlgeschlagen für', spaceId, err.message);
    });
  }
  bumpLifetimeCounter(reason === 'unpaid' ? 'spaces_deleted_unpaid' : 'spaces_deleted', 1);
}

async function runSpacePayStatusTickSubC() {
  if (!db) return { transitions: 0, deleted: 0 };
  // Stillgelegt (kostenlos): der Tick fasst gar nichts an. Doppelter Boden
  // neben `computePayStatusFromExpiry` — das hier ist der einzige Pfad, der
  // Häuser wegen Nichtzahlung wirklich löscht (deleteSpaceCompletely).
  if (!SPACE_PAY_ENFORCEMENT) return { transitions: 0, deleted: 0 };
  let rows;
  try {
    const res = db.exec(
      `SELECT space_id, pay_status, paid_until FROM space_subscriptions`
    );
    rows = res.length ? res[0].values : [];
  } catch (err) {
    console.error('[Space-Pay-Tick-1168c] Read fehlgeschlagen:', err.message);
    return { transitions: 0, deleted: 0 };
  }
  // Aufgabe 1209: Spaces in der Erben-Übergabe-Frist überspringen — paid_until
  // bleibt eingefroren bis ein Erbe übernimmt oder die 60-Tage-Frist abläuft.
  // Verhindert, dass der Raum durch die eigene Pay-Sperr-Achse gelöscht wird,
  // während er auf einen Erben wartet.
  const heirGraceSet = new Set();
  try {
    const heirRows = db.exec(
      `SELECT space_id FROM space_founder_deleted WHERE status = 'awaiting_heir'`
    );
    if (heirRows.length) {
      for (const row of heirRows[0].values) {
        if (row[0]) heirGraceSet.add(row[0]);
      }
    }
  } catch {}
  const now = Date.now();
  let transitions = 0;
  let deleted = 0;
  const toDelete = [];

  for (const [spaceId, payStatus, paidUntil] of rows) {
    if (!spaceId) continue;
    if (heirGraceSet.has(spaceId)) continue;
    const target = computePayStatusFromExpiry(payStatus, paidUntil, now);
    if (target === 'deleted_pending') {
      toDelete.push(spaceId);
      continue;
    }
    if (target !== payStatus) {
      try {
        db.run(`UPDATE space_subscriptions SET pay_status = ?, updated_at = ? WHERE space_id = ?`,
          [target, new Date(now).toISOString(), spaceId]);
        transitions += 1;
      } catch (err) {
        console.error('[Space-Pay-Tick-1168c] Status-Update fehlgeschlagen für', spaceId, err.message);
      }
    }
  }

  for (const id of toDelete) {
    try {
      deleteSpaceCompletely(id, 'unpaid');
      deleted += 1;
    } catch (err) {
      console.error('[Space-Pay-Tick-1168c] Löschung fehlgeschlagen für', id, err.message);
    }
  }

  return { transitions, deleted };
}

// ── Aufgabe 1209: Erbe-Übergabe nach Hard-Delete des Gründer-Kontos ──────────
// 60-Tage-Frist mit 14-Tage-Pro-Erbe-Fenstern. Server pflegt nur Zeitachse +
// current_heir_index. Welcher User der aktuelle Erbe ist, entscheiden die
// Clients lokal anhand ihrer heirOrder (6.26) + Admin-Fallback. Server fragt
// keine Mitgliedschaft ab (Privacy / P2P-Architektur).

const HEIR_GRACE_DAYS = 60;
const HEIR_WINDOW_DAYS = 14;

function founderDeletionRowToObject(row) {
  return {
    space_id: row[0],
    old_founder_id: row[1],
    founder_deleted_at: row[2],
    grace_ends_at: row[3],
    current_heir_index: row[4],
    current_heir_window_ends_at: row[5],
    status: row[6],
    resolved_at: row[7] ?? null,
    resolved_by: row[8] ?? null,
    reason: row[9] ?? 'unpaid',
  };
}

function loadFounderDeletion(spaceId) {
  if (!db || !spaceId) return null;
  try {
    const rows = db.exec(
      `SELECT space_id, old_founder_id, founder_deleted_at, grace_ends_at,
              current_heir_index, current_heir_window_ends_at, status,
              resolved_at, resolved_by, reason
       FROM space_founder_deleted WHERE space_id = ?`,
      [spaceId]
    );
    if (!rows.length || !rows[0].values.length) return null;
    return founderDeletionRowToObject(rows[0].values[0]);
  } catch (err) {
    console.error('[Heir-1209] Read fehlgeschlagen:', err.message);
    return null;
  }
}

function listFounderDeletions({ statusFilter } = {}) {
  if (!db) return [];
  const sql = statusFilter
    ? `SELECT space_id, old_founder_id, founder_deleted_at, grace_ends_at,
              current_heir_index, current_heir_window_ends_at, status,
              resolved_at, resolved_by, reason
       FROM space_founder_deleted WHERE status = ?`
    : `SELECT space_id, old_founder_id, founder_deleted_at, grace_ends_at,
              current_heir_index, current_heir_window_ends_at, status,
              resolved_at, resolved_by, reason
       FROM space_founder_deleted`;
  try {
    const rows = statusFilter ? db.exec(sql, [statusFilter]) : db.exec(sql);
    if (!rows.length) return [];
    return rows[0].values.map(founderDeletionRowToObject);
  } catch (err) {
    console.error('[Heir-1209] List fehlgeschlagen:', err.message);
    return [];
  }
}

// Pro-Erbe-Fenster: 14 Tage, am letzten Erben Restzeit bis grace_ends_at.
function computeNextHeirWindowEnd(nowMs, graceEndsAtIso) {
  const graceMs = new Date(graceEndsAtIso).getTime();
  const fourteenDaysOut = nowMs + HEIR_WINDOW_DAYS * DAY_MS;
  return new Date(Math.min(fourteenDaysOut, graceMs)).toISOString();
}

// Trägt eine Zeile ein. Wird aus purgeSingleDeviceId aufgerufen, wenn der
// gelöschte User Gründer eines Raums war (public_spaces oder space_subscriptions).
function insertFounderDeletion(spaceId, oldFounderId, reason = 'unpaid') {
  if (!db || !spaceId || !oldFounderId) return null;
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const graceEndsAt = new Date(nowMs + HEIR_GRACE_DAYS * DAY_MS).toISOString();
  const windowEndsAt = computeNextHeirWindowEnd(nowMs, graceEndsAt);
  try {
    // Bei einem erneuten Hard-Delete desselben Raums (z.B. ein Erbe hat
    // übernommen → status='heir_accepted' → wird später selbst unpaid gelöscht)
    // muss die alte, bereits aufgelöste Zeile durch eine frische 60-Tage-Frist
    // ersetzt werden. Ein simples DO NOTHING würde die veraltete Zeile (alter
    // Gründer, abgelaufene Frist, falscher Erben-Index) stehen lassen und der
    // Broadcast + Cron-Tick liefen auf Müll. Daher: DO UPDATE, aber nur wenn die
    // bestehende Zeile NICHT mehr 'awaiting_heir' ist — eine laufende Übergabe
    // wird nicht überschrieben.
    db.run(
      `INSERT INTO space_founder_deleted
         (space_id, old_founder_id, founder_deleted_at, grace_ends_at,
          current_heir_index, current_heir_window_ends_at, status, reason)
       VALUES (?, ?, ?, ?, 0, ?, 'awaiting_heir', ?)
       ON CONFLICT(space_id) DO UPDATE SET
         old_founder_id = excluded.old_founder_id,
         founder_deleted_at = excluded.founder_deleted_at,
         grace_ends_at = excluded.grace_ends_at,
         current_heir_index = 0,
         current_heir_window_ends_at = excluded.current_heir_window_ends_at,
         status = 'awaiting_heir',
         resolved_at = NULL,
         resolved_by = NULL,
         reason = excluded.reason
       WHERE space_founder_deleted.status != 'awaiting_heir'`,
      [spaceId, oldFounderId, nowIso, graceEndsAt, windowEndsAt, reason]
    );
    return loadFounderDeletion(spaceId);
  } catch (err) {
    console.error('[Heir-1209] Insert fehlgeschlagen für', spaceId, err.message);
    return null;
  }
}

// Räumt eine Zeile + alle Spuren des Raums weg. Wird aus dem Heir-Tick gerufen,
// wenn die 60-Tage-Frist verstrichen ist und kein Erbe übernommen hat.
function finalDeleteSpaceAfterGrace(spaceId) {
  try { db.run(`DELETE FROM space_founder_deleted WHERE space_id = ?`, [spaceId]); } catch {}
  try { deleteSpaceCompletely(spaceId, 'unpaid'); } catch (err) {
    console.error('[Heir-1209] finalDelete fehlgeschlagen für', spaceId, err.message);
  }
  broadcastToAllOnline({
    type: 'space_grace_expired',
    space_id: spaceId,
    timestamp: new Date().toISOString(),
  });
}

// Cron-Tick: stündlich (im runMaintenanceTick). Stuft heir-Index hoch wenn das
// Fenster verstrichen ist. Löscht den Raum endgültig wenn grace_ends_at < now.
function runHeirTransitionTick() {
  if (!db) return { advanced: 0, expired: 0 };
  const rows = listFounderDeletions({ statusFilter: 'awaiting_heir' });
  const nowMs = Date.now();
  let advanced = 0;
  let expired = 0;
  for (const row of rows) {
    const graceMs = new Date(row.grace_ends_at).getTime();
    if (graceMs <= nowMs) {
      try {
        finalDeleteSpaceAfterGrace(row.space_id);
        expired += 1;
      } catch (err) {
        console.error('[Heir-1209-Tick] finalDelete fehlgeschlagen:', err.message);
      }
      continue;
    }
    const windowMs = new Date(row.current_heir_window_ends_at).getTime();
    if (windowMs <= nowMs) {
      const nextIndex = row.current_heir_index + 1;
      const nextWindowEnd = computeNextHeirWindowEnd(nowMs, row.grace_ends_at);
      try {
        db.run(
          `UPDATE space_founder_deleted
             SET current_heir_index = ?, current_heir_window_ends_at = ?
           WHERE space_id = ?`,
          [nextIndex, nextWindowEnd, row.space_id]
        );
        advanced += 1;
        broadcastToAllOnline({
          type: 'space_heir_advanced',
          space_id: row.space_id,
          current_heir_index: nextIndex,
          current_heir_window_ends_at: nextWindowEnd,
          grace_ends_at: row.grace_ends_at,
          old_founder_id: row.old_founder_id,
        });
      } catch (err) {
        console.error('[Heir-1209-Tick] advance fehlgeschlagen für', row.space_id, err.message);
      }
    }
  }
  return { advanced, expired };
}

// Schwenkt den Server-Anker eines Hauses auf einen neuen Gründer. Der Anker
// steht in ZWEI Tabellen (`public_spaces.gruender_id` für den Verzeichnis-
// Eintrag, `space_subscriptions.gruender_id` als Gründer-Anker auch für rein
// private Häuser); beide müssen zusammen wandern, sonst beantwortet der Server
// „wer ist Gründer" je nach Endpunkt verschieden. Die offenen Beitritts-
// Anfragen ziehen mit, damit der neue Gründer sie beantworten kann.
// Legt NIE eine Zeile an — ein Haus, das der Server nicht kennt, bekommt hier
// auch keinen Eintrag (er dürfte von einem privaten Haus nichts erfahren).
function swingFounderAnchor(spaceId, newFounderId, oldFounderId) {
  const nowIso = new Date().toISOString();
  try {
    db.run(`UPDATE public_spaces SET gruender_id = ? WHERE space_id = ?`, [newFounderId, spaceId]);
  } catch {}
  try {
    db.run(`UPDATE space_subscriptions SET gruender_id = ?, updated_at = ? WHERE space_id = ?`,
      [newFounderId, nowIso, spaceId]);
  } catch {}
  if (oldFounderId) {
    try {
      db.run(`UPDATE join_requests SET gruender_id = ? WHERE space_id = ? AND gruender_id = ?`,
        [newFounderId, spaceId, oldFounderId]);
    } catch {}
  }
}

// Heir akzeptiert die Übernahme: Server schwenkt gruender_id in public_spaces
// + space_subscriptions auf den neuen Founder, markiert status='heir_accepted'.
// Der Client triggert P2P-Sync an alle Mitglieder (Founder-Wechsel auf der
// Space-Datenstruktur). Server vertraut der Selbst-Auswahl — er kennt die
// Mitgliedschaft nicht und prüft sie auch nicht (Privacy / P2P).
function acceptHeirOnServer(spaceId, newFounderId) {
  if (!db || !spaceId || !newFounderId) return { ok: false, error: 'bad_input' };
  const row = loadFounderDeletion(spaceId);
  if (!row) return { ok: false, error: 'not_found' };
  if (row.status !== 'awaiting_heir') return { ok: false, error: 'not_awaiting' };
  const nowIso = new Date().toISOString();
  try {
    db.run(
      `UPDATE space_founder_deleted
         SET status = 'heir_accepted', resolved_at = ?, resolved_by = ?
       WHERE space_id = ?`,
      [nowIso, newFounderId, spaceId]
    );
  } catch (err) {
    return { ok: false, error: 'update_failed', detail: err.message };
  }
  // gruender_id-Swap in public_spaces + space_subscriptions, damit die
  // bestehenden Server-Pfade (Pay-Top-Up, FSK-Heartbeat, Calendar-Feed etc.)
  // auf den neuen Founder zeigen.
  swingFounderAnchor(spaceId, newFounderId, row.old_founder_id);
  broadcastToAllOnline({
    type: 'space_heir_accepted',
    space_id: spaceId,
    new_founder_id: newFounderId,
    old_founder_id: row.old_founder_id,
    resolved_at: nowIso,
  });
  return { ok: true };
}

// Heir lehnt ab: Server springt sofort auf den nächsten Index + frisches
// 14-Tage-Fenster (Restzeit-Cap). Broadcast wie beim Cron-Tick.
function declineHeirOnServer(spaceId, declinerId) {
  if (!db || !spaceId || !declinerId) return { ok: false, error: 'bad_input' };
  const row = loadFounderDeletion(spaceId);
  if (!row) return { ok: false, error: 'not_found' };
  if (row.status !== 'awaiting_heir') return { ok: false, error: 'not_awaiting' };
  const nowMs = Date.now();
  const nextIndex = row.current_heir_index + 1;
  const nextWindowEnd = computeNextHeirWindowEnd(nowMs, row.grace_ends_at);
  try {
    db.run(
      `UPDATE space_founder_deleted
         SET current_heir_index = ?, current_heir_window_ends_at = ?
       WHERE space_id = ?`,
      [nextIndex, nextWindowEnd, spaceId]
    );
  } catch (err) {
    return { ok: false, error: 'update_failed', detail: err.message };
  }
  broadcastToAllOnline({
    type: 'space_heir_advanced',
    space_id: spaceId,
    current_heir_index: nextIndex,
    current_heir_window_ends_at: nextWindowEnd,
    grace_ends_at: row.grace_ends_at,
    old_founder_id: row.old_founder_id,
    declined_by: declinerId,
  });
  return { ok: true, current_heir_index: nextIndex, current_heir_window_ends_at: nextWindowEnd };
}

// ── Server-Anker folgt dem Gründer-Wechsel ──────────────────────────────────
// Ein Haus wechselt den Gründer auf drei Wegen: manuelle Übergabe (der Gründer
// gibt ab), Inaktivitäts-Nachfolge auf den Geräten (6.26) und Erben-Übergabe
// nach Konto-Löschung (6.72). Nur der dritte Weg läuft über den Server und
// bewegte bisher den Anker; die ersten beiden ließen ihn auf dem alten Gründer
// stehen. Folge: der neue Gründer konnte den Verzeichnis-Eintrag nicht mehr
// pflegen (`POST /spaces` weist ihn mit 403 ab), kein Abo/Auto-Verlängerung
// setzen, keine Kanal-Freigabeliste veröffentlichen, keine Gründer-Aktionen in
// der Haus-Wolke ausführen und keinen FSK-Heartbeat senden — und der
// Verzeichnis-Eintrag fiel 30 Tage nach dem letzten Lebenszeichen des ALTEN
// Gründers aus der Suche, obwohl das Haus einen aktiven Gründer hat.
//
// Der Server kann die Erbfolge nicht prüfen (er kennt weder Mitglieder noch
// `heirOrder` — P2P). Er prüft darum nur, was er selbst weiß, und lässt die
// Legitimität wie bei `heir-accept` von den Clients validieren:
//   * Abgabe  — signiert vom EINGETRAGENEN Anker-Gründer. Wer den Anker hält,
//     darf ihn weitergeben; gleiche Autorität wie beim Verzeichnis-Eintrag.
//   * Anspruch — signiert vom neuen Gründer, aber nur, wenn der Anker-Gründer
//     nachweislich lange still ist. Solange er Lebenszeichen sendet, ist der
//     Anker unbeweglich.
// Läuft gerade eine Erben-Übergabe (`awaiting_heir`), bleibt der Anker diesem
// Weg vorbehalten — dafür ist `heir-accept` da.
//
// Schwelle: der Standard der Inaktivitäts-Nachfolge (`inactivitySuccessionDays`,
// 90 Tage). Die ist eine Haus-Einstellung, die der Server nicht kennt — er
// nimmt darum den Standardwert. Hat ein Haus eine KÜRZERE Frist eingestellt,
// übernimmt der Erbe auf den Geräten früher und der Anker zieht am Tag 90 nach
// (der Client versucht es weiter); eine längere Frist verschiebt nur, wann die
// Geräte überhaupt wechseln.
const FOUNDER_ANCHOR_SILENCE_DAYS = 90;

// Server-Spiegel der Haus-Einstellung „was passiert, wenn der Gründer weg ist".
// Die Entscheidung fällt im Moment der Konto-Löschung HIER, und der Server kennt
// die P2P-Haus-Daten nicht — darum die eigene Spalte am Gründer-Anker. Ein
// unbekannter Wert und ein Haus ohne Abo-Zeile fallen auf 'transfer': das ist
// der Standard, und im Zweifel bleibt ein Haus lieber stehen, als dass es die
// Arbeit seiner Mitglieder mitnimmt.
function founderGoneActionFor(spaceId) {
  if (!db || !spaceId) return 'transfer';
  try {
    const rows = db.exec(`SELECT founder_gone_action FROM space_subscriptions WHERE space_id = ?`, [spaceId]);
    if (rows.length && rows[0].values.length && rows[0].values[0][0] === 'dissolve') return 'dissolve';
  } catch {}
  return 'transfer';
}

// Letztes Lebenszeichen, das der Server dem Anker-Gründer zuordnen kann:
// Konto-Heartbeat (dieselbe Spalte, an der auch der Auto-Cleanup misst) und der
// 3-Tage-Heartbeat des Verzeichnis-Eintrags. Der JÜNGERE der beiden zählt —
// konservativ, damit ein noch irgendwo aktiver Gründer seinen Anker behält.
// `null` = überhaupt kein Lebenszeichen bekannt (z.B. Konto schon gelöscht).
function lastFounderSignOfLifeMs(deviceId, spaceId) {
  let newest = null;
  const consider = (value) => {
    if (!value) return;
    const ts = new Date(value).getTime();
    if (!Number.isFinite(ts)) return;
    if (newest === null || ts > newest) newest = ts;
  };
  try {
    const rows = db.exec(`SELECT letzter_heartbeat FROM user_auth WHERE device_id = ?`, [deviceId]);
    if (rows.length && rows[0].values.length) consider(rows[0].values[0][0]);
  } catch {}
  try {
    const rows = db.exec(
      `SELECT letzte_aktivitaet FROM public_spaces WHERE space_id = ? AND gruender_id = ?`,
      [spaceId, deviceId]
    );
    if (rows.length && rows[0].values.length) consider(rows[0].values[0][0]);
  } catch {}
  return newest;
}

// Führt den Anker-Wechsel aus. `mode` ist 'give' (Absender ist der eingetragene
// Anker-Gründer) oder 'claim' (Absender behauptet, Nachfolger zu sein).
// Die Signatur des Absenders ist VOR dem Aufruf geprüft.
function moveFounderAnchor(spaceId, { mode, actorId, newFounderId }) {
  if (!db || !spaceId || !actorId) return { ok: false, error: 'bad_input' };
  const anchorId = getSpaceFounderId(spaceId);
  // Kein Anker = der Server kennt das Haus nicht. Dann gibt es auch nichts zu
  // schwenken; eine Zeile anzulegen würde ein bisher unbekanntes (privates)
  // Haus erst auf dem Server sichtbar machen.
  if (!anchorId) return { ok: false, error: 'unknown_space' };
  // Eine laufende Erben-Übergabe hat Vorrang — sonst ließe sich der Erben-Weg
  // samt Erbfolge-Prüfung der Clients über den Anker umgehen.
  const deletion = loadFounderDeletion(spaceId);
  if (deletion && deletion.status === 'awaiting_heir') {
    return { ok: false, error: 'heir_transfer_running' };
  }
  const target = mode === 'give' ? newFounderId : actorId;
  if (!target) return { ok: false, error: 'bad_input' };
  if (target === anchorId) return { ok: true, anchor: anchorId, unchanged: true };
  if (mode === 'give') {
    if (actorId !== anchorId) return { ok: false, error: 'not_anchor' };
  } else {
    // Anspruch-Form: `target` ist der Absender, der Gleichstand mit dem Anker ist
    // oben schon als `unchanged` beantwortet.
    const lastSeen = lastFounderSignOfLifeMs(anchorId, spaceId);
    if (lastSeen !== null && Date.now() - lastSeen < FOUNDER_ANCHOR_SILENCE_DAYS * DAY_MS) {
      return { ok: false, error: 'founder_active' };
    }
  }
  swingFounderAnchor(spaceId, target, anchorId);
  return { ok: true, anchor: target, old_anchor: anchorId };
}

// Broadcast an alle Online-Sockets. Wird für die Heir-Signale benutzt: Server
// weiß nicht, welche User Mitglied in welchem Raum sind (P2P), also breit
// fluten — die Clients filtern lokal anhand ihrer eigenen Space-Liste.
function broadcastToAllOnline(msg) {
  const payload = JSON.stringify(msg);
  for (const sockets of onlineUsers.values()) {
    if (!sockets) continue;
    for (const ws of sockets) {
      try {
        if (ws.readyState === 1) ws.send(payload);
      } catch {}
    }
  }
}

// ── Aufgabe 1176: Soft-Block-Mechanik ────────────────────────────────────────
// Status-Maschine: 'active' → 'expired' (Maintenance-Tick) oder 'revoked'
// (Admin). Helper liefern Lese- und Enforcement-Pfade.

function softBlockRowToObject(row) {
  return {
    id: row[0],
    device_id: row[1],
    scope: row[2],
    scope_target: row[3],
    reason: row[4] ?? '',
    set_by: row[5],
    set_at: row[6],
    expires_at: row[7],
    status: row[8],
    revoked_at: row[9] ?? null,
    revoked_by: row[10] ?? null,
  };
}

function listSoftBlocksForUser(deviceId, { includeInactive = false } = {}) {
  if (!db || !deviceId) return [];
  const sql = includeInactive
    ? `SELECT id, device_id, scope, scope_target, reason, set_by, set_at, expires_at, status, revoked_at, revoked_by
       FROM aregoland_soft_blocks WHERE device_id = ? ORDER BY set_at DESC`
    : `SELECT id, device_id, scope, scope_target, reason, set_by, set_at, expires_at, status, revoked_at, revoked_by
       FROM aregoland_soft_blocks WHERE device_id = ? AND status = 'active' ORDER BY set_at DESC`;
  const res = db.exec(sql, [deviceId]);
  if (!res.length) return [];
  return res[0].values.map(softBlockRowToObject);
}

// Liefert einen aktiven Block (nicht abgelaufen) für genau einen Scope + Target,
// oder null. Wird bei jeder Schreib-Operation aufgerufen (siehe /space-sync).
function findActiveSoftBlock(deviceId, scope, scopeTarget) {
  if (!db || !deviceId || !scope) return null;
  const nowIso = new Date().toISOString();
  const res = db.exec(
    `SELECT id, device_id, scope, scope_target, reason, set_by, set_at, expires_at, status, revoked_at, revoked_by
     FROM aregoland_soft_blocks
     WHERE device_id = ? AND scope = ? AND scope_target = ? AND status = 'active' AND expires_at > ?
     ORDER BY expires_at DESC LIMIT 1`,
    [deviceId, scope, scopeTarget, nowIso]
  );
  if (!res.length || !res[0].values.length) return null;
  return softBlockRowToObject(res[0].values[0]);
}

// Counter pro Aregoland-ID innerhalb eines Zeitfensters — für die 3-Stufen-
// Eskalation. Zählt alle gesetzten (nicht widerrufenen) Blocks unabhängig vom
// Status, da auch abgelaufene Blocks für die Eskalation zählen.
function countSoftBlocksSince(deviceId, sinceIso) {
  if (!db || !deviceId) return 0;
  const res = db.exec(
    `SELECT COUNT(*) FROM aregoland_soft_blocks
     WHERE device_id = ? AND status != 'revoked' AND set_at >= ?`,
    [deviceId, sinceIso]
  );
  if (!res.length || !res[0].values.length) return 0;
  return res[0].values[0][0] | 0;
}

// Schlägt anhand der bestehenden Blocks die nächste Dauer vor (Tage).
// Stufe 1: 1–2 Tage frei wählbar (Default 1).
// Stufe 2: >=1 Soft-Block innerhalb 30 Tagen → 7 Tage.
// Stufe 3: >=1 Soft-Block innerhalb 90 Tagen ZUSÄTZLICH zu Stufe-2-Treffer → 30 Tage.
function suggestSoftBlockDurationDays(deviceId) {
  const now = Date.now();
  const since30 = new Date(now - 30 * 24 * 60 * 60 * 1000).toISOString();
  const since90 = new Date(now - 90 * 24 * 60 * 60 * 1000).toISOString();
  const count30 = countSoftBlocksSince(deviceId, since30);
  const count90 = countSoftBlocksSince(deviceId, since90);
  if (count90 >= 2 && count30 >= 1) return { stage: 3, days: 30, count30, count90 };
  if (count30 >= 1) return { stage: 2, days: 7, count30, count90 };
  return { stage: 1, days: 1, count30, count90 };
}

function markExpiredSoftBlocks() {
  if (!db) return 0;
  const nowIso = new Date().toISOString();
  try {
    // SQLite (better-sqlite3) hat keinen direkten changes()-Return-Wert über
    // die exec()-Schicht — wir zählen vorher die Treffer für das Log.
    const res = db.exec(
      `SELECT COUNT(*) FROM aregoland_soft_blocks WHERE status = 'active' AND expires_at <= ?`,
      [nowIso]
    );
    const n = (res.length && res[0].values.length) ? (res[0].values[0][0] | 0) : 0;
    if (n > 0) {
      db.run(
        `UPDATE aregoland_soft_blocks SET status = 'expired' WHERE status = 'active' AND expires_at <= ?`,
        [nowIso]
      );
    }
    return n;
  } catch (err) {
    console.error('[Soft-Block-1176] Expire-Tick fehlgeschlagen:', err.message);
    return 0;
  }
}

// ── Die Fristen der vier Datenarten, die Konto UND Haus überleben (1018d) ─────
//
// Sperren/Banns, EUDI-Hash-Spur, Raum-Adress-Anträge und Support-Schlüssel
// hatten bis hier gar keine Frist — auf keine der Tabellen gab es irgendwo ein
// DELETE. `markExpiredSoftBlocks` setzte eine abgelaufene Zeit-Sperre nur auf
// `status = 'expired'`; die Zeile blieb für immer stehen. Das ist der Rest von
// R6, den die Lösch-Kette (1018c) nicht abdecken kann: hier ist kein Elternteil
// da, mit dem etwas mitgehen könnte.
//
// Läuft im stündlichen Wartungs-Lauf, NACH `markExpiredSoftBlocks` — der setzt
// erst den Status, danach räumt dieser Lauf. Die Reihenfolge ist aber nicht
// kritisch: die Bedingungen unten hängen an den ZEITSTEMPELN, nicht am Status.
// Ein Lauf, der aus irgendeinem Grund ohne den Expire-Schritt käme, räumt
// trotzdem richtig.
export function runRetentionSweep1018() {
  if (!db) return;
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const decisionCutoff = new Date(nowMs - DSA_DECISION_RETENTION_MS).toISOString();
  const supportCutoff = new Date(nowMs - SUPPORT_TOKEN_RETENTION_MS).toISOString();

  // ── Sperren und Banns: sechs Monate nach ABLAUF bzw. AUFHEBUNG ──────────────
  // Eine noch laufende Sperre bleibt — ihr Zweck besteht fort. Gezählt wird ab
  // dem Moment, in dem sie aufhört zu wirken, weil ab da die DSA-Beschwerdefrist
  // des Betroffenen läuft (Art. 20: mindestens sechs Monate). Würden wir früher
  // räumen, könnten wir eine fristgerechte Beschwerde nicht mehr prüfen.
  //
  // Zeit-Sperre: `expires_at` ist NOT NULL, also immer vorhanden. Zurückgenommene
  // Sperren tragen zusätzlich `revoked_at`. `MAX` nimmt bewusst den SPÄTEREN der
  // beiden Zeitpunkte — nie den früheren. Eine vor Ablauf zurückgenommene Sperre
  // wirkt zwar nur bis zur Rücknahme, aber die Beschwerdefrist bezieht sich auf
  // die ENTSCHEIDUNG, sie zu verhängen; der spätere Anker läuft also nie zu kurz.
  // Eine noch laufende Sperre (`expires_at` in der Zukunft) fällt damit von selbst
  // nicht unter den Schnitt und bleibt stehen, solange sie wirkt.
  try {
    db.run(
      `DELETE FROM aregoland_soft_blocks
        WHERE MAX(expires_at, COALESCE(revoked_at, expires_at)) < ?`,
      [decisionCutoff]
    );
  } catch (err) {
    console.error('[Retention-1018] Soft-Blocks räumen fehlgeschlagen:', err.message);
  }
  // Haus-Bann und Kontakt-Sperre kennen kein `expires_at` — sie gelten, bis
  // jemand sie aufhebt. Nur die aufgehobenen haben also überhaupt einen
  // Startpunkt; eine aktive Sperre bleibt so lange, wie sie jemanden schützt.
  // (Ihr zweiter Ausgang ist die Lösch-Kette: der Haus-Bann fällt mit dem Haus,
  // die Kontakt-Sperre mit einem der beiden Konten.)
  try {
    db.run(
      `DELETE FROM aregoland_space_bans WHERE revoked_at IS NOT NULL AND revoked_at < ?`,
      [decisionCutoff]
    );
  } catch (err) {
    console.error('[Retention-1018] Haus-Banns räumen fehlgeschlagen:', err.message);
  }
  try {
    db.run(
      `DELETE FROM aregoland_contact_bans WHERE revoked_at IS NOT NULL AND revoked_at < ?`,
      [decisionCutoff]
    );
  } catch (err) {
    console.error('[Retention-1018] Kontakt-Sperren räumen fehlgeschlagen:', err.message);
  }

  // ── EUDI-Hash-Spur: sechs Monate, oder früher bei Neuanmeldung ──────────────
  // Der zweite Weg (Neuanmeldung desselben Hashes löscht die Spur sofort) bleibt
  // unverändert bestehen — er ist der Regelfall, das hier ist der Deckel für
  // alle, die nie wiederkommen. Die Spur ist eine Identitäts-Spur: derselbe
  // Sechs-Monats-Maßstab wie bei den Sperren.
  try {
    db.run(`DELETE FROM deleted_eudi_traces WHERE deleted_at < ?`, [decisionCutoff]);
  } catch (err) {
    console.error('[Retention-1018] EUDI-Spuren räumen fehlgeschlagen:', err.message);
  }

  // ── Raum-Adress-Anträge samt Impressum-Angaben ──────────────────────────────
  // Genehmigt → mit der Adresse, danach sechs Monate. Der Wegfall der Adresse
  // hat keinen eigenen Zeitstempel (die `public_space_urls`-Zeile verschwindet
  // ersatzlos), deshalb wird er hier einmalig gestempelt. Ab dann läuft die Frist.
  try {
    db.run(
      `UPDATE space_url_requests
          SET address_removed_at = ?
        WHERE status = 'approved'
          AND address_removed_at IS NULL
          AND space_id NOT IN (SELECT space_id FROM public_space_urls)`,
      [nowIso]
    );
  } catch (err) {
    console.error('[Retention-1018] Adress-Wegfall stempeln fehlgeschlagen:', err.message);
  }
  // Abgelehnt → sechs Monate ab der Ablehnung. Auch eine Ablehnung ist eine
  // Entscheidung, gegen die man sich beschweren darf; `updated_at` trägt bei
  // `status = 'rejected'` genau deren Zeitpunkt. (Die Impressum-Felder sind bei
  // abgelehnten Anträgen ohnehin schon geleert — 521d.)
  try {
    db.run(
      `DELETE FROM space_url_requests WHERE status = 'rejected' AND updated_at < ?`,
      [decisionCutoff]
    );
  } catch (err) {
    console.error('[Retention-1018] Abgelehnte Adress-Anträge räumen fehlgeschlagen:', err.message);
  }
  try {
    db.run(
      `DELETE FROM space_url_requests
        WHERE status = 'approved' AND address_removed_at IS NOT NULL AND address_removed_at < ?`,
      [decisionCutoff]
    );
  } catch (err) {
    console.error('[Retention-1018] Genehmigte Adress-Anträge räumen fehlgeschlagen:', err.message);
  }
  // Unentschiedene Anträge: sechs Monate ohne jede Bewegung. Sie stehen NICHT in
  // der Vorlage aus 1018d — sie sind der Rest, den R6 sonst offen ließe: ein
  // Antrag, den niemand je entscheidet, trüge Name, Anschrift und Kontakt
  // unbefristet weiter. Ein lebender Antrag ist davon nicht betroffen; jede
  // Bewegung daran (Forgejo-Nummer, Genehmigung, Ablehnung) setzt `updated_at`.
  try {
    db.run(
      `DELETE FROM space_url_requests WHERE status = 'pending' AND updated_at < ?`,
      [decisionCutoff]
    );
  } catch (err) {
    console.error('[Retention-1018] Offene Adress-Anträge räumen fehlgeschlagen:', err.message);
  }

  // ── Support-Antwort-Schlüssel: 30 Tage ──────────────────────────────────────
  // Mit dem geschlossenen Anliegen weg, spätestens 30 Tage danach. `closed_at`
  // setzt der Antwort-Abruf, sobald er das Anliegen als geschlossen sieht (und
  // leert es beim Wiederöffnen) — das ist der gemeinte Startpunkt.
  // `last_used_at` ist der äußere Deckel für Anliegen, die nie geschlossen
  // werden: 30 Tage ohne jede Benutzung des Schlüssels. Eine lebende App fragt
  // ihr offenes Anliegen spätestens alle 6 Stunden ab, ein geschlossenes alle 12
  // (`supportCheckIntervalMs`) — 30 Tage erreicht also nur, wer wirklich weg ist.
  // Alt-Zeilen ohne beide Stempel fallen über `created_at` zurück.
  //
  // Das Wiederöffnen zerbricht daran NICHT: `POST /support` mit bekannter
  // Anliegen-Nummer verlangt gar keinen Schlüssel, sieht die fehlende Zeile,
  // vergibt einen frischen und gibt ihn als `reply_token` zurück; der Client
  // merkt ihn (SupportChatTab, `openData.reply_token`). Der Antwort-Abruf davor
  // läuft in ein 404, das der Client als Fehlgriff zählt und das Anliegen nach
  // drei Versuchen still legt (`SUPPORT_CHECK_MISS_LIMIT`) — kein Fehler-Bild,
  // kein kaputtes Anliegen.
  try {
    db.run(
      `DELETE FROM support_reply_tokens
        WHERE (closed_at IS NOT NULL AND closed_at < ?)
           OR COALESCE(last_used_at, created_at) < ?`,
      [supportCutoff, supportCutoff]
    );
  } catch (err) {
    console.error('[Retention-1018] Support-Schlüssel räumen fehlgeschlagen:', err.message);
  }

  // KEIN Waisen-Lauf über `space_nodes`/`space_channel_acl` — bewusst nicht.
  // „Haus dem Server unbekannt" ist NICHT dasselbe wie „Haus gelöscht": die
  // Knoten-Kopplung (`POST /space-node/claim`) prüft gar nicht, ob die
  // übergebene `space_id` im Verzeichnis oder in den Abo-Zeilen steht. Ein rein
  // privates Haus, von dem der Server nur die Knoten kennt, ist damit ein
  // normaler Betriebsfall — ein Lauf „lösche alles ohne public_spaces-/
  // space_subscriptions-Zeile" würde dessen LEBENDE Knoten wegräumen. Diese
  // beiden Tabellen gehen ausschließlich über die Lösch-Kette
  // (`purgeSpaceBoundRows`), also mit dem Haus bzw. dem Konto seines Gründers.
  // Es bleibt dieselbe Blindstelle, die schon für die Anhänge dokumentiert ist:
  // ein Haus, von dem der Server weder Verzeichnis- noch Abo-Zeile hat, kann er
  // beim Abbau auch nicht finden.
}

// Aufgabe 240b (Audit 6.65 Befund B3): Nur die beiden Scopes, die auch
// tatsächlich durchgesetzt werden (findActiveSoftBlock greift ausschließlich
// bei 'space-post' und 'space-call'). 'world-post' und 'message-send' wurden
// nie irgendwo geprüft — eine solche Sperre tat gar nichts. Die UI bietet
// ohnehin nur diese beiden an; tote Scopes werden jetzt serverseitig mit 400
// abgelehnt statt scheinbar akzeptiert.
const VALID_SOFT_BLOCK_SCOPES = new Set(['space-post', 'space-call']);

// ── Aufgabe 1217a: Knoten-Mechanik (Card 6.73) ──────────────────────────────
// Eigene Identitäts-Schicht ohne EUDI-Hash. Pairing-Token wird vom Gründer/
// Admin in der UI erzeugt, der Daemon löst ihn beim Erststart per Konsole-Copy
// ein. `scoped_rooms` ist ein JSON-Array — leeres Array = Haus-weit, alle
// Räume. Wechsel des Spaces nicht möglich (Re-Pairing nötig).

const NODE_PAIRING_TOKEN_TTL_MS = 10 * 60 * 1000;
const NODE_PAIRING_TOKEN_CLEANUP_MS = 24 * 60 * 60 * 1000;

function generateNodeId() {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return `node-${Buffer.from(bytes).toString('base64url')}`;
}

function parseScopedRooms(value) {
  if (Array.isArray(value)) {
    return value.filter((r) => typeof r === 'string' && r.length > 0);
  }
  if (typeof value === 'string' && value.length > 0) {
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) return parsed.filter((r) => typeof r === 'string' && r.length > 0);
    } catch {}
  }
  return [];
}

function spaceNodeRowToPublic(row) {
  return {
    id: row[0],
    space_id: row[1],
    public_key: row[2],
    label: row[3] ?? '',
    scoped_rooms: parseScopedRooms(row[4]),
    status: row[5],
    registered_at: row[6],
    last_seen_at: row[7] ?? null,
    revoked_at: row[8] ?? null,
    revoked_by: row[9] ?? null,
  };
}

function listNodesForSpace(spaceId, { includeRevoked = false } = {}) {
  if (!db || !spaceId) return [];
  const sql = includeRevoked
    ? `SELECT id, space_id, public_key, label, scoped_rooms, status, registered_at, last_seen_at, revoked_at, revoked_by
       FROM space_nodes WHERE space_id = ? ORDER BY registered_at DESC`
    : `SELECT id, space_id, public_key, label, scoped_rooms, status, registered_at, last_seen_at, revoked_at, revoked_by
       FROM space_nodes WHERE space_id = ? AND status = 'active' ORDER BY registered_at DESC`;
  const res = db.exec(sql, [spaceId]);
  if (!res.length) return [];
  return res[0].values.map(spaceNodeRowToPublic);
}

function findNodeById(nodeId) {
  if (!db || !nodeId) return null;
  const res = db.exec(
    `SELECT id, space_id, public_key, label, scoped_rooms, status, registered_at, last_seen_at, revoked_at, revoked_by
     FROM space_nodes WHERE id = ?`,
    [nodeId]
  );
  if (!res.length || !res[0].values.length) return null;
  return spaceNodeRowToPublic(res[0].values[0]);
}

// Audit 248b: der ursprüngliche Claimer einer Knoten-Zeile. Server-interne
// Authz-Daten — bewusst NICHT in spaceNodeRowToPublic, damit die (nun
// auth-gegatete) Knoten-Liste den Setzer nicht mit ausliefert. Liefert null
// für Altbestände vor 248b (Spalte NULL) → der Widerruf bleibt fail-open.
function getNodeClaimedBy(nodeId) {
  if (!db || !nodeId) return null;
  const res = db.exec(`SELECT claimed_by FROM space_nodes WHERE id = ?`, [String(nodeId)]);
  if (!res.length || !res[0].values.length) return null;
  return res[0].values[0][0] ?? null;
}

function cleanupExpiredPairingTokens() {
  if (!db) return 0;
  try {
    const nowMs = Date.now();
    const expiryCutoff = new Date(nowMs).toISOString();
    const claimedCutoff = new Date(nowMs - NODE_PAIRING_TOKEN_CLEANUP_MS).toISOString();
    db.run(
      `DELETE FROM space_node_pending_claims WHERE claimed_at IS NULL AND expires_at < ?`,
      [expiryCutoff]
    );
    db.run(
      `DELETE FROM space_node_pending_claims WHERE claimed_at IS NOT NULL AND claimed_at < ?`,
      [claimedCutoff]
    );
    return 1;
  } catch (err) {
    console.error('[Node-1217a] Cleanup-Tick fehlgeschlagen:', err.message);
    return 0;
  }
}

// ── Aufgabe 1222b: Nutzer-Wolke ────────────────────────────────────────────
// Helper für Ordner-/Datei-Endpunkte. ID-Format `cf-`/`cfile-` analog zu
// `node-` aus 1217a, damit Logs auf den ersten Blick lesbar sind.
function generateCloudFolderId() {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return `cf-${Buffer.from(bytes).toString('base64url')}`;
}
function generateCloudFileId() {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return `cfile-${Buffer.from(bytes).toString('base64url')}`;
}
function generateCloudStorageKey(ownerId, fileId) {
  return `user-cloud/${String(ownerId)}/${String(fileId)}`;
}

// ── Aufgabe 486h: Backup-Bereich pro AL-ID ──────────────────────────────────
// Auflösung Geräte-ID → AL-ID (Konto-Anker). Verknüpfte, nicht-abgetrennte
// Geräte teilen denselben Wert; ein abgetrenntes Gerät hat eine eigene AL-ID
// und damit keinen Zugriff auf den Bucket der anderen. null = Konto hatte noch
// keinen Server-Kontakt (keine AL-ID vergeben) → Backup nicht möglich.
function resolveBackupAlId(deviceId) {
  try {
    const rows = db.exec(
      `SELECT al_id FROM al_id_registry WHERE device_id = ? AND kind = 'person' LIMIT 1`,
      [String(deviceId)],
    );
    if (rows.length && rows[0].values.length && rows[0].values[0][0]) {
      return String(rows[0].values[0][0]);
    }
  } catch {}
  return null;
}
// 486t: Der frühere Cloud-Backup-Index (user_cloud_backup_*) ist entfernt — der
// Server führt KEINE Liste/keinen Index über Backup-Pakete mehr (eiserne Regel
// verschärft). Discovery läuft jetzt P2P bzw. per direktem Cloud-Listing am Client.

// 1243: Versionierung (Card 10.17).
// Storage-Key pro Version: `user-cloud/<owner>/<file_id>/v-<version_id>`. Der
// commit-Owner-Prefix-Check (`user-cloud/<owner>/`) deckt das mit ab.
function generateCloudFileVersionId() {
  const bytes = new Uint8Array(12);
  globalThis.crypto.getRandomValues(bytes);
  return `cfilever-${Buffer.from(bytes).toString('base64url')}`;
}
function generateCloudFileVersionStorageKey(ownerId, fileId, versionId) {
  return `user-cloud/${String(ownerId)}/${String(fileId)}/v-${String(versionId)}`;
}
function generateSpaceCloudFileVersionStorageKey(spaceId, fileId, versionId) {
  return `space-cloud/${String(spaceId)}/${String(fileId)}/v-${String(versionId)}`;
}

// Erlaubte Retention-Modi.
const RETENTION_MODES = ['all', 'count', 'days'];
function normalizeRetention(modeRaw, valueRaw) {
  // Liefert { mode, value } oder { error: 'retention_invalid' } / null um zurückzunehmen.
  if (modeRaw === null || modeRaw === '' || modeRaw === undefined) {
    return { mode: null, value: null }; // zurück auf Default
  }
  const mode = String(modeRaw);
  if (!RETENTION_MODES.includes(mode)) return { error: 'retention_mode_invalid' };
  if (mode === 'all') return { mode, value: null };
  // count / days brauchen eine positive ganze Zahl.
  const value = Number(valueRaw);
  if (!Number.isInteger(value) || value < 1) return { error: 'retention_value_invalid' };
  // Sinnvolle Obergrenzen (gegen versehentlich riesige Werte).
  if (mode === 'count' && value > 10000) return { error: 'retention_value_invalid' };
  if (mode === 'days' && value > 36500) return { error: 'retention_value_invalid' };
  return { mode, value };
}


// 266b (Notriegel, Card 6.74 Auth): Der Server führt KEIN Haus-Mitglieder-Roster
// (Pattern wie /space-storage-provider, /space-nodes). Das Einzige, was er
// serverseitig sicher kennt, ist der GRÜNDER eines Hauses. Quelle ist
// `public_spaces.gruender_id` (öffentlich gelistete Häuser) bzw.
// `space_subscriptions.gruender_id` (jedes Haus legt beim ersten Mount eine
// Abo-Zeile an, auch private — siehe initSpaceSubscription in SpacesScreen.tsx).
// Beide werden bei Erbübernahme synchron geschwenkt (acceptHeirOnServer). Gibt
// `null` zurück, wenn der Gründer nicht bekannt ist → die destruktiven
// Verwalter-Aktionen fallen dann fail-closed (kein Gründer = niemand darf).
function getSpaceFounderId(spaceId) {
  if (!db || !spaceId) return null;
  const sid = String(spaceId);
  try {
    const rows = db.exec(`SELECT gruender_id FROM public_spaces WHERE space_id = ?`, [sid]);
    if (rows.length && rows[0].values.length && rows[0].values[0][0]) {
      return String(rows[0].values[0][0]);
    }
  } catch {}
  try {
    const rows = db.exec(`SELECT gruender_id FROM space_subscriptions WHERE space_id = ?`, [sid]);
    if (rows.length && rows[0].values.length && rows[0].values[0][0]) {
      return String(rows[0].values[0][0]);
    }
  } catch {}
  return null;
}

// 271b (Notriegel, Card 10.7 Auth): Wie bei den zerstörerischen Ordner-/Provider-
// Aktionen aus 266b sind auch die destruktiven space-cloud-FILE-Aktionen
// (Soft-Delete, Restore, Purge, Trash leeren, Versions-Löschung, Lösch-Antrag
// entscheiden) auf den Haus-GRÜNDER beschränkt — die Signatur des Aktors belegt
// nur Schlüsselbesitz, nicht eine Lösch-Rolle im Haus (der Server führt kein
// Mitglieder-Roster). Bis die Gründer-signierte Delegation (266e-Familie) auch
// die Datei-Familie abdeckt, fallen diese Aktionen fail-closed auf den Gründer.
// Liefert true nur, wenn `actorId` der serverseitig bekannte Gründer ist;
// unbekannter Gründer = niemand (fail-closed).
function isSpaceFounderActor(spaceId, actorId) {
  const founderId = getSpaceFounderId(spaceId);
  return !!founderId && String(actorId) === founderId;
}

// 418v/418x: Die server-seitige Delegations-Prüfung (verifyDelegationGrant /
// authorizeSpaceManageAction) ist ausgebaut — die Haus-Wolke-Endpunkte, die sie
// nutzten, fielen mit A6b (Aktionen laufen client-direkt, Rechte P2P/an der
// Brücke). Der Grant selbst lebt rein client-seitig weiter
// (`src/app/lib/space-cloud-delegation.ts`).

// 266j (Sofort-Riegel, Card 10.7 Auth): Auch die LESENDEN space-cloud-file-
// Endpunkte (Datei-Liste, Download-URL, Papierkorb-Liste, Versions-Liste,
// Lösch-Anträge-Liste) waren bis hier nur über den (fälschbaren)
// x-aregoland-id-Header geschützt — jeder Aregoland-Nutzer konnte mit
// space_id + folder_id die Datei-Liste eines fremden Hauses lesen und über
// download-url die (bei Sub-MLS-Schwelle-Häusern unverschlüsselten) Bytes
// ziehen. Bis die gründer-signierte Delegation (266k/266l) steht, verlangen
// auch die Lese-Endpunkte eine Gründer-Signatur — fail-closed wie 271b. Da GET
// keinen Body hat, reisen `signature` und `timestamp` als Query-Parameter; der
// signierende Aktor ist der x-aregoland-id-Header und muss der Haus-Gründer
// sein. `canonicalParts` ist der feste Präfix (ohne Aktor/Timestamp) — die
// Funktion hängt `|<actor>|<timestamp>` an, symmetrisch zu den Setz-Routen.
// Liefert bei Erfolg null, sonst ein {status, error}-Objekt zum Ausliefern.
async function checkSpaceFounderSignedGet(spaceId, actorId, url, canonicalParts) {
  const signature = url.searchParams.get('signature') || '';
  const timestampRaw = url.searchParams.get('timestamp') || '';
  const timestamp = Number(timestampRaw);
  if (!signature || !timestampRaw) return { status: 401, error: 'signature_required' };
  if (!Number.isFinite(timestamp) || Math.abs(Date.now() - timestamp) > 60_000) {
    return { status: 401, error: 'timestamp_skew' };
  }
  const canonical = [...canonicalParts, String(actorId), timestamp].join('|');
  const ok = await verifyEcdsaSignature(String(actorId), String(signature), canonical);
  if (!ok) return { status: 401, error: 'invalid_signature' };
  if (!isSpaceFounderActor(spaceId, actorId)) return { status: 403, error: 'not_space_founder' };
  return null;
}

// 418i (Riegel-Abbau, Card 10.7 Auth): Mit der Wolke-Krypto (418e–418n) liegen
// alle Haus-Wolke-Dateien UND -Namen verschlüsselt (Ordner-Schlüssel / MLS-
// Exporter) — wer eine Datei lesen kann, hängt allein am Schlüsselbesitz, nicht
// an einer Server-Liste. Darum fällt der 266j-Sofort-Riegel (nur-Gründer) auf
// den LESENDEN Endpunkten (Datei-Liste, Download-URL, Papierkorb, Versionen,
// Lösch-Anträge): der Server wird hier blind. Verlangt bleibt nur eine gültige
// Signatur des Aufrufers (belegt Schlüsselbesitz, verhindert anonyme Massen-
// Abfragen) und der EUDI-Bann (aregoland_space_bans, über eudi_identity_link
// aufgelöst) als EINZIGE Server-Durchsetzung — eine gebannte Person kommt auch
// mit neuem Profil nicht durch. KEINE Founder-/Mitglieder-Prüfung mehr (der
// Server führt kein Roster). Symmetrisch zu checkSpaceFounderSignedGet, nur ohne
// Founder-Schranke und mit Bann-Prüfung. Liefert bei Erfolg null, sonst {status, error}.
async function checkSpaceSignedRead(spaceId, actorId, url, canonicalParts) {
  const signature = url.searchParams.get('signature') || '';
  const timestampRaw = url.searchParams.get('timestamp') || '';
  const timestamp = Number(timestampRaw);
  if (!signature || !timestampRaw) return { status: 401, error: 'signature_required' };
  if (!Number.isFinite(timestamp) || Math.abs(Date.now() - timestamp) > 60_000) {
    return { status: 401, error: 'timestamp_skew' };
  }
  const canonical = [...canonicalParts, String(actorId), timestamp].join('|');
  const ok = await verifyEcdsaSignature(String(actorId), String(signature), canonical);
  if (!ok) return { status: 401, error: 'invalid_signature' };
  if (findActiveSpaceBan(spaceId, actorId)) return { status: 403, error: 'space_banned' };
  return null;
}


// Verifiziert eine rohe ECDSA-P-256-Signatur (Base64) gegen einen direkt
// übergebenen JWK. Genutzt im /space-node/announce-Auth-Pfad (Aufgabe 1220b),
// weil der Daemon dort seinen eigenen Pubkey im Body mitliefert und noch
// keinen DB-Eintrag hat — also kein Lookup über space_nodes oder
// user_directory.
async function verifySignatureWithJwk(jwk, signature, dataToVerify) {
  try {
    const key = await globalThis.crypto.subtle.importKey(
      'jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']
    );
    const sig = Buffer.from(String(signature), 'base64');
    const data = new TextEncoder().encode(String(dataToVerify));
    return await globalThis.crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' }, key, sig, data
    );
  } catch {
    return false;
  }
}

// Verifiziert eine ECDSA-P-256-Signatur des Daemons gegen den im space_nodes-
// Eintrag gespeicherten public_key (JSON-encoded JWK). Spiegelbild von
// verifyEcdsaSignature, das aus user_directory liest — Knoten haben eine eigene
// Identitäts-Schicht ohne EUDI-Hash.
async function verifyNodeSignature(nodeId, signature, dataToVerify) {
  if (!db || !nodeId) return false;
  // Audit 248b (Nebenbefund): prüft NUR die Signatur (Identität des Knotens),
  // nicht den Status. Den Status (active/revoked) wertet der einzige Aufrufer
  // — der node_auth-Handler — direkt danach aus, damit ein widerrufener Knoten
  // den klaren Fehler `node_revoked` statt `invalid_signature` bekommt. Früher
  // kurzschloss diese Funktion bei status !== 'active' auf false, wodurch der
  // node_revoked-Zweig im Handler toter Code war.
  const rows = db.exec(`SELECT public_key FROM space_nodes WHERE id = ?`, [String(nodeId)]);
  if (!rows.length || !rows[0].values.length) return false;
  const [publicKeyJson] = rows[0].values[0];
  try {
    const jwk = JSON.parse(publicKeyJson);
    const key = await globalThis.crypto.subtle.importKey(
      'jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']
    );
    const sig = Buffer.from(String(signature), 'base64');
    const data = new TextEncoder().encode(String(dataToVerify));
    return await globalThis.crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' }, key, sig, data
    );
  } catch {
    return false;
  }
}

// ── Aufgabe 1208: Permanenter Haus-Bann ─────────────────────────────────────
//
// EUDI-Hash-Auflösung über findEudiHashForCleanup (Zeile ~651) — die zieht
// den Hash auch für abgespaltene Profile (is_separated=1), genau der Pfad
// den dieser Bann gegen Zweit-Profile braucht. findEudiHashForDeviceId
// filtert is_separated=0 und ist hier deshalb FALSCH.

function spaceBanRowToPublic(row) {
  // Bewusst OHNE eudi_hash — das Haus/UI sieht den Hash niemals. Server-interne
  // Aufrufer können direkt auf row[3] zugreifen, wenn sie ihn brauchen.
  return {
    id: row[0],
    space_id: row[1],
    device_id: row[2],
    reason: row[4] ?? '',
    set_by: row[5],
    set_at: row[6],
    status: row[7],
    revoked_at: row[8] ?? null,
    revoked_by: row[9] ?? null,
  };
}

// Aktive Banns für ein Space — sortiert nach Setz-Zeit (jüngste zuerst).
function listSpaceBansForSpace(spaceId, { includeRevoked = false } = {}) {
  if (!db || !spaceId) return [];
  const sql = includeRevoked
    ? `SELECT id, space_id, device_id, eudi_hash, reason, set_by, set_at, status, revoked_at, revoked_by
       FROM aregoland_space_bans WHERE space_id = ? ORDER BY set_at DESC`
    : `SELECT id, space_id, device_id, eudi_hash, reason, set_by, set_at, status, revoked_at, revoked_by
       FROM aregoland_space_bans WHERE space_id = ? AND status = 'active' ORDER BY set_at DESC`;
  const res = db.exec(sql, [spaceId]);
  if (!res.length) return [];
  return res[0].values.map(spaceBanRowToPublic);
}

// Aktive Banns für eine Aregoland-ID — sowohl direkt als auch über EUDI-Hash
// gespiegelt. Nutzt der Betroffene für seine „Aktive Sperren"-Sektion.
function listSpaceBansForUser(deviceId) {
  if (!db || !deviceId) return [];
  const collected = new Map();
  try {
    const direct = db.exec(
      `SELECT id, space_id, device_id, eudi_hash, reason, set_by, set_at, status, revoked_at, revoked_by
       FROM aregoland_space_bans WHERE device_id = ? AND status = 'active'`,
      [deviceId]
    );
    if (direct.length) for (const r of direct[0].values) collected.set(r[0], r);
  } catch {}
  const eudiHash = findEudiHashForCleanup(deviceId);
  if (eudiHash) {
    try {
      const viaHash = db.exec(
        `SELECT id, space_id, device_id, eudi_hash, reason, set_by, set_at, status, revoked_at, revoked_by
         FROM aregoland_space_bans WHERE eudi_hash = ? AND status = 'active'`,
        [eudiHash]
      );
      if (viaHash.length) for (const r of viaHash[0].values) collected.set(r[0], r);
    } catch {}
  }
  return Array.from(collected.values())
    .sort((a, b) => String(b[6] ?? '').localeCompare(String(a[6] ?? '')))
    .map(spaceBanRowToPublic);
}

// Prüft, ob für einen User in einem konkreten Space ein aktiver Bann existiert
// — entweder direkt über die Aregoland-ID oder gespiegelt über den EUDI-Hash
// (Zweit-Profil-Schutz). Liefert das Bann-Objekt oder null. Public-Variante
// ohne eudi_hash im Return-Wert.
function findActiveSpaceBan(spaceId, deviceId) {
  if (!db || !spaceId || !deviceId) return null;
  try {
    const direct = db.exec(
      `SELECT id, space_id, device_id, eudi_hash, reason, set_by, set_at, status, revoked_at, revoked_by
       FROM aregoland_space_bans WHERE space_id = ? AND device_id = ? AND status = 'active' LIMIT 1`,
      [spaceId, deviceId]
    );
    if (direct.length && direct[0].values.length) return spaceBanRowToPublic(direct[0].values[0]);
  } catch {}
  const eudiHash = findEudiHashForCleanup(deviceId);
  if (!eudiHash) return null;
  try {
    const viaHash = db.exec(
      `SELECT id, space_id, device_id, eudi_hash, reason, set_by, set_at, status, revoked_at, revoked_by
       FROM aregoland_space_bans WHERE space_id = ? AND eudi_hash = ? AND status = 'active' LIMIT 1`,
      [spaceId, eudiHash]
    );
    if (viaHash.length && viaHash[0].values.length) return spaceBanRowToPublic(viaHash[0].values[0]);
  } catch {}
  return null;
}

// ── Aufgabe 418b: Persönlicher Kontakt-Block auf EUDI-Hash ────────────────────
// Prüft, ob der Empfänger `recipientId` den Absender `senderId` blockiert hat —
// als echter Person-zu-Person-Block über beide EUDI-Hashes:
//   * Blockierende Seite: ein Block greift, wenn der Empfänger die blockierende
//     Person ist — direkt (blocker_id == recipientId) ODER über deren EUDI-Hash
//     (eine Anfrage an mein Zweit-Gerät greift genauso).
//   * Geblockte Seite: der Block trifft den Absender — direkt (target_id ==
//     senderId) ODER über dessen EUDI-Hash (neues/abgespaltenes Profil).
// Liefert true bei aktivem Block. Server-intern; der Blockierende erfährt den
// Hash des Anderen nie nach außen.
function isContactBanned(recipientId, senderId) {
  if (!db || !recipientId || !senderId) return false;
  const recipientEudi = findEudiHashForCleanup(recipientId);
  const senderEudi = findEudiHashForCleanup(senderId);
  try {
    // Kandidaten: alle aktiven Blocks, deren Blockierender der Empfänger ist —
    // direkt oder über dessen EUDI-Hash (NULL matcht nie, daher fail-closed sicher).
    const rows = db.exec(
      `SELECT target_id, target_eudi_hash FROM aregoland_contact_bans
       WHERE status = 'active'
         AND (blocker_id = ? OR (blocker_eudi_hash IS NOT NULL AND blocker_eudi_hash = ?))`,
      [recipientId, recipientEudi ?? null]
    );
    if (rows.length) {
      for (const [targetId, targetEudi] of rows[0].values) {
        if (targetId === senderId) return true;
        if (senderEudi && targetEudi && targetEudi === senderEudi) return true;
      }
    }
  } catch {}
  return false;
}

// ── Aufgabe 182k (Weg C, Teil 1): Kanal-Lese-Gate ─────────────────────────────
// Deterministischer Hash der vom Gründer publizierten Allowlist — bindet den
// ACL-Inhalt an die Signatur (sonst könnte ein Mittelsmann Kanäle/Leser
// austauschen). Normalisierung MUSS bit-identisch zum Client sein
// (`canonicalAclsHashHex` in spaces-api.ts): pro Kanal aufsteigend sortierte
// reader_ids, Kanäle nach channel_id sortiert.
function canonicalAclsHash(acls) {
  const norm = (Array.isArray(acls) ? acls : [])
    .map(e => ({
      c: String(e?.channel_id ?? ''),
      r: (Array.isArray(e?.reader_ids) ? e.reader_ids.map(String) : []).slice().sort(),
    }))
    .filter(e => e.c)
    .sort((a, b) => (a.c < b.c ? -1 : a.c > b.c ? 1 : 0));
  return nodeCreateHash('sha256').update(JSON.stringify(norm)).digest('hex');
}

// 202g: Reservierter Pseudo-Kanal für die Call-Beitritts-Allowlist. Der Raum-Call
// ist haus-weit (nicht pro Kanal), darum liegt die Mitglieder-Allowlist unter
// einem Sentinel-channel_id, der mit keiner echten channelId kollidiert. Muss
// bit-identisch zur Client-Konstante `CALL_ACL_CHANNEL` (spaces-domain.ts) sein.
const CALL_ACL_CHANNEL = '__call__';

// Lese-Allowlist eines Kanals als Set — oder null, wenn der Kanal nicht gegated
// ist (keine Zeile = global/öffentlich oder noch nicht publiziert = fail-open).
function loadChannelReaderSet(spaceId, channelId) {
  if (!db || !spaceId || !channelId) return null;
  try {
    const rows = db.exec(
      `SELECT reader_ids FROM space_channel_acl WHERE space_id = ? AND channel_id = ? LIMIT 1`,
      [spaceId, channelId]
    );
    if (!rows.length || !rows[0].values.length) return null;
    const parsed = JSON.parse(rows[0].values[0][0]);
    if (!Array.isArray(parsed)) return null;
    return new Set(parsed);
  } catch { return null; }
}

// Darf diese Aregoland-ID den Kanal lesen? true auch wenn der Kanal nicht
// gegated ist (kein Eintrag → offen). Nur eine vorhandene Allowlist sperrt.
function memberMayReadChannel(spaceId, channelId, deviceId) {
  const readers = loadChannelReaderSet(spaceId, channelId);
  if (readers === null) return true;
  return readers.has(deviceId);
}

// 202g: Darf diese beitretende Call-ID rein? Geprüft gegen die vom Gründer
// publizierte Call-Allowlist (`CALL_ACL_CHANNEL`). Die Allowlist enthält die
// Konto-IDs der Mitglieder; im Call ist aber jedes Gerät ein eigener Mesh-Peer
// mit eigener deviceId (Card 6.25). Ein Zweit-/Drittgerät steht daher NICHT
// direkt in der Liste — wir lösen seine ID über den EUDI-Hash auf die Konto-
// Geschwister auf und akzeptieren, wenn das in der Mitglieder-Liste eingetragene
// (Primär-)Gerät erlaubt ist. `readers` ist das bereits geladene Allowlist-Set.
function callJoinerIsMember(readers, deviceId) {
  if (readers.has(deviceId)) return true;
  try {
    const { ids } = collectDeviceIdsForDeletion(deviceId);
    return ids.some(id => readers.has(id));
  } catch { return false; }
}

// 202k: Sentinel-channel_id für die Call-Moderatoren-Allowlist (rollengebundene
// Moderation statt „erster Joiner gewinnt"). Bit-identisch zur Client-Konstante
// `CALL_MOD_ACL_CHANNEL` (spaces-domain.ts).
const CALL_MOD_ACL_CHANNEL = '__call_mod__';

// 202k: Darf diese ID im Call moderieren (mute/kick)? Geprüft gegen die vom
// Gründer publizierte Moderatoren-Allowlist (`CALL_MOD_ACL_CHANNEL`). Zweit-/
// Drittgeräte werden über den EUDI-Hash aufs Konto aufgelöst (callJoinerIsMember).
// Fail-open auf den Alt-Pfad „erster Joiner = Moderator" (call.moderatorId),
// solange (noch) keine Moderatoren-Allowlist publiziert ist.
function isCallModerator(spaceId, call, deviceId) {
  const modReaders = loadChannelReaderSet(spaceId, CALL_MOD_ACL_CHANNEL);
  if (modReaders === null) return call.moderatorId === deviceId;
  return callJoinerIsMember(modReaders, deviceId);
}

// 202k: aktuelle Moderatoren im Call (Schnittmenge Teilnehmer × Allowlist) — für
// den Broadcast an die Clients (Krone + Mod-Buttons). Fail-open: der einzelne
// Alt-Moderator (call.moderatorId), solange keine Allowlist publiziert ist.
function callModeratorIds(spaceId, call) {
  const modReaders = loadChannelReaderSet(spaceId, CALL_MOD_ACL_CHANNEL);
  if (modReaders === null) return call.moderatorId ? [call.moderatorId] : [];
  return Array.from(call.participants.keys()).filter(id => callJoinerIsMember(modReaders, id));
}

// ── Aufgabe 182l (Weg C, Teil 2): Gate für weiterleitende Geräte ─────────────
// Knoten/Helfer sind Weiterleit-Geräte, keine Raum-Peers — der Server beliefert
// sie zusätzlich (getScopedNodeSocketsForWsRoom / getHelperSocketsForSpace).
// Teil 1 (182k) gated den WS-Join echter Mitglieder; ein Weiterleit-Gerät
// klinkt sich aber nicht in die Kanal-Leitung ein, sondern bekommt haus-/
// scope-weite Kopien. Damit ein z.B. Moderatoren-Kanal NICHT auf dem Gerät
// eines Gasts landet (keine Rolle → keine Daten, weniger Verkehr), gated der
// Server die Weiterleitung gegen die Lese-Allowlist des Kanals — gebunden an
// die OWNER-Identität des Geräts (Helfer: helper.device_id; Knoten:
// claimed_by). Liefert das Leser-Set des Kanals einer space-chat-roomId — oder
// null, wenn nicht zu gaten ist (kein space-chat / kein channelId / keine ACL,
// d.h. global/öffentlich oder unpubliziert → fail-open wie für Mitglieder).
function channelReaderSetForWsRoom(roomId) {
  if (typeof roomId !== 'string' || !roomId.startsWith('space-chat:')) return null;
  const parts = roomId.slice('space-chat:'.length).split(':');
  const spaceId = parts[0];
  const channelId = parts[1] || '';
  if (!spaceId || !channelId) return null;
  return loadChannelReaderSet(spaceId, channelId);
}

// Darf das Weiterleit-Gerät mit Owner `ownerId` diesen Kanal lesen/relayen?
// `readers === null` → Kanal nicht gegated (offen). Ein Knoten ohne bekannten
// Claimer (Altbestand, claimed_by NULL) bekommt einen beschränkten Kanal NICHT
// (fail-closed nur für gegatete Kanäle) — „auch nicht über ein selbst
// aufgebautes Weiterleit-Gerät".
function forwardOwnerMayRead(readers, ownerId) {
  if (readers === null) return true;
  return ownerId != null && readers.has(ownerId);
}

// Höchste publizierte ACL-Version eines Raums (0 wenn keine). Stale-Schutz.
function loadSpaceAclVersion(spaceId) {
  if (!db || !spaceId) return 0;
  try {
    const rows = db.exec(`SELECT MAX(version) FROM space_channel_acl WHERE space_id = ?`, [spaceId]);
    if (!rows.length || !rows[0].values.length) return 0;
    const v = rows[0].values[0][0];
    return Number.isFinite(v) ? Number(v) : 0;
  } catch { return 0; }
}

// Cronjob: täglich inaktive Spaces löschen (älter als 30 Tage) + abgelaufene Directory-Einträge (3 Tage)
// 1020: exportiert wie `runAutoCleanup1137c` — der Smoke
// `account-delete-leftovers.smoke.mjs` prüft daran die Gegenrichtung (was ein
// Verzeichnis-Abgang NICHT anfassen darf) und über den mitlaufenden Heir-Tick
// den echten Haus-Abbau. Produktiv läuft die Funktion weiterhin nur über den
// Stunden-Takt unten; den Export nutzt sonst niemand.
export function runMaintenanceTick() {
  if (!db) return;
  const spaceCutoff = new Date(Date.now() - INACTIVITY_DAYS * 24 * 60 * 60 * 1000).toISOString();
  // Aufgabe 1138: Inaktivitäts-Löschung in den Lifetime-Counter eintragen, bevor die Zeile weg ist.
  const inactiveSpaces = singleScalar(
    `SELECT COUNT(*) FROM public_spaces WHERE letzte_aktivitaet < ?`, [spaceCutoff]
  );
  db.run(`DELETE FROM public_spaces WHERE letzte_aktivitaet < ?`, [spaceCutoff]);
  if (inactiveSpaces > 0) bumpLifetimeCounter('spaces_deleted', inactiveSpaces);
  const directoryCutoff = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString();
  db.run(`DELETE FROM user_directory WHERE updated_at < ?`, [directoryCutoff]);
  // Invite-Registry: Heartbeat älter als 3 Tage + abgelaufene Codes
  db.run(`DELETE FROM invite_registry WHERE last_heartbeat < ?`, [directoryCutoff]);
  const now = new Date().toISOString();
  db.run(`DELETE FROM invite_registry WHERE expires_at IS NOT NULL AND expires_at < ?`, [now]);
  // FSK (366ad): KEIN Löschen abgelaufener Freigaben mehr im Tick. Die
  // Rückstufung auf FSK 18 nach 30 Tagen ohne Lebenszeichen rechnet GET
  // /fsk/status live aus. Würden wir die Zeile hier löschen, legte
  // reconcileFskApprovals sie beim nächsten Server-Neustart mit frischem
  // Lebenszeichen wieder an (steht ja noch in der Hand-Liste) → Freigabe
  // ungewollt wiederbelebt. Entfernen einer Freigabe geschieht ausschließlich
  // über die Hand-Liste (Reconcile löscht dann die Zeile).
  // Auto-Cleanup 180d/365d (Aufgabe 1212, abgelöst 1137c): Inaktivitäts-Fristen
  // durchsetzen. EUDI-Gruppen-Ebene wenn EUDI-Hash vorhanden, sonst pro Aregoland-ID.
  // Fire-and-forget — Cron-Tick wartet nicht auf das Cleanup-Promise.
  runAutoCleanup1137c().catch((err) => {
    console.error('[Auto-Cleanup-1137c] unerwarteter Fehler:', err.message);
  });
  // Aufgabe 1168 Sub c: Raum-Pay-Status (Konto-Abo entfällt seit 1270).
  runSpacePayStatusTickSubC().catch((err) => {
    console.error('[Space-Pay-Tick-1168c] unerwarteter Fehler:', err.message);
  });
  // Aufgabe 1209: Erben-Übergabe-Tick — 14-Tage-Fenster pro Erbe weitersteuern,
  // 60-Tage-Frist final löschen.
  try { runHeirTransitionTick(); } catch (err) {
    console.error('[Heir-1209-Tick] unerwarteter Fehler:', err.message);
  }
  // Aufgabe 1176: Soft-Blocks mit abgelaufenem expires_at auf 'expired' setzen.
  try { markExpiredSoftBlocks(); } catch (err) {
    console.error('[Soft-Block-1176] Tick-Aufruf fehlgeschlagen:', err.message);
  }
  // 1018d: Die vier Datenarten, die Konto und Haus überleben, auf ihre Frist
  // bringen — Sperren/Banns (6 Monate nach Wirkungsende), EUDI-Hash-Spur
  // (6 Monate), Raum-Adress-Anträge (6 Monate) und Support-Schlüssel (30 Tage).
  // Läuft NACH markExpiredSoftBlocks, damit eine gerade abgelaufene Sperre im
  // selben Lauf schon den richtigen Status trägt.
  try { runRetentionSweep1018(); } catch (err) {
    console.error('[Retention-1018] Tick-Aufruf fehlgeschlagen:', err.message);
  }
  // Aufgabe 1217a: Abgelaufene/verbrauchte Pairing-Tokens entfernen (24h-Retention).
  try { cleanupExpiredPairingTokens(); } catch (err) {
    console.error('[Node-1217a] Tick-Aufruf fehlgeschlagen:', err.message);
  }
  // Audit-Log: Einträge älter als 90 Tage automatisch löschen
  const auditCutoff = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString();
  db.run(`DELETE FROM guardian_audit_log WHERE zeitstempel < ?`, [auditCutoff]);
  // 483h/483l: guardian_settings_sync- und pending_child_sync-TTL-Cleanup entfallen —
  // beide Server-Puffer sind ausgebaut (eiserne Regel). Kein Server-Speicher mehr für
  // Verwalter→Kind-Zustellungen; Ersatz ist die lokale Hold-und-Pull-Outbox.
  // 550a: pending_call_permits-TTL-Cleanup entfällt — der Zustellpuffer ist ausgebaut
  // (Aras: Server speichert nichts, keine Erlaubnis-Zettel). Das Anruf-Gate liegt
  // jetzt allein auf dem Empfänger-Gerät (Kontaktliste).
  // Push-Tokens: älter als 90 Tage löschen (ARE-345)
  const pushCutoff = Date.now() - 90 * 24 * 60 * 60 * 1000;
  db.run(`DELETE FROM push_tokens WHERE updated_at < ?`, [pushCutoff]);
  // Reminder-Fälligkeiten (350b): Sicherheitsnetz — der Ticker räumt gefeuerte
  // Zeilen ohnehin sofort ab; das hier fängt Konten ohne Push-Token (nie
  // getickt) und über einen Tag überfällige Reste.
  db.run(`DELETE FROM reminder_schedule WHERE fire_at < ?`, [Date.now() - 24 * 60 * 60 * 1000]);
  // 379e: pre_key_bundles + mls_key_packages entfernt — kein Vorrat-Cleanup mehr.
  // Aufgabe 1082: Calendar-Subscriptions räumen, wenn Raum nicht mehr public_spaces ist.
  db.run(`DELETE FROM calendar_subscriptions WHERE space_id NOT IN (SELECT space_id FROM public_spaces)`);
  db.run(`DELETE FROM calendar_feed WHERE space_id NOT IN (SELECT space_id FROM public_spaces)`);
  // 242b: Verwaiste URL-Slugs mit-räumen, wenn der Raum (Inaktivitäts-Löschung
  // oben) aus public_spaces verschwunden ist. Sonst meldet /space-url-active den
  // Slug weiter als aktiv und der Impressum-Snapshot bliebe liegen.
  db.run(`DELETE FROM public_space_urls WHERE space_id NOT IN (SELECT space_id FROM public_spaces)`);
  // Aufgabe 1137a: Tombstones nach 30 Tagen löschen — danach sind alle bekannten
  // Geräte sicher über 410/account_deleted resetet, der Tombstone wird obsolet.
  const tombstoneCutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  db.run(`DELETE FROM deleted_device_ids WHERE deleted_at < ?`, [tombstoneCutoff]);

  // Aufgabe 1138: Stats-Snapshot für /api/public-stats aktualisieren. Stündlich
  // ist deutlich häufiger als die geforderten „1x täglich" — kein Overhead, da
  // alle Counter aus winzigen Aggregat-SELECTs kommen.
  try { computeStatsSnapshot(); } catch (err) {
    console.error('[Stats-1138] Snapshot-Aktualisierung fehlgeschlagen:', err.message);
  }
}
setInterval(runMaintenanceTick, 60 * 60 * 1000).unref(); // stündlich (war: täglich; ARE-341 fordert 1h-Intervall)
// Aufgabe 1137c: Beim Server-Start einmal nach 60 s — verhindert, dass
// auf-restartete Server eine volle Stunde lang den Inaktivitäts-Cleanup-Cron verpassen.
setTimeout(runMaintenanceTick, 60_000).unref();

// ── Reminder-Push-Ticker (350b) ─────────────────────────────────────────────
// Echter Push für Kalender-/SW-Erinnerungen: schickt zur fälligen Zeit ein
// inhaltsfreies Wecksignal ({_t:'wakeup'}) an die Geräte des Nutzers — auch bei
// komplett geschlossener App. Der Service Worker rendert die Erinnerung dann aus
// seinem lokalen IndexedDB-Speicher (Titel/Body verlassen das Gerät nie, siehe
// 350a). Pro fälligem Nutzer genau EIN Wecksignal (der SW feuert daraufhin alle
// lokal fälligen Reminder); danach werden die gefeuerten Zeilen entfernt.
// Intervall 30 s → eine Erinnerung ist höchstens ~30 s verspätet.
let reminderTickRunning = false;
async function runReminderTick() {
  if (reminderTickRunning) return; // Überlappung vermeiden (langsame Push-Endpoints)
  reminderTickRunning = true;
  try {
    const now = Date.now();
    const dueRows = db.exec(`SELECT DISTINCT device_id FROM reminder_schedule WHERE fire_at <= ?`, [now]);
    if (!dueRows.length || !dueRows[0].values.length) return;
    for (const [deviceId] of dueRows[0].values) {
      let tokens = [];
      try {
        const r = db.exec(`SELECT token, provider FROM push_tokens WHERE device_id = ?`, [deviceId]);
        if (r.length && r[0].values.length) tokens = r[0].values;
      } catch { /* weiter — Zeilen trotzdem abräumen */ }
      for (const [token, provider] of tokens) {
        try {
          if (provider === 'fcm') {
            // 746: kind:'reminder' mitgeben, damit die native Hülle die generische
            // „Erinnerung"-Meldung selbst posten kann (vorher stiller Wakeup ohne
            // sichtbare native Meldung). Inhaltsfrei — der echte Titel steht lokal
            // im Gerät (IndexedDB), nie im Push.
            await sendFcmWakeup(token, 'reminder');
          } else if (provider === 'webpush' && vapidKeys) {
            const rr = await sendWebPush(JSON.parse(token), { _t: 'wakeup', kind: 'reminder' }, vapidKeys);
            // Erloschenes Abo (404/410) sofort entfernen — hält die Tabelle sauber.
            if (rr.gone) db.run(`DELETE FROM push_tokens WHERE token = ?`, [token]);
          }
        } catch { /* best-effort — Token evtl. ungültig, Cleanup erledigt das */ }
      }
      // Gefeuerte (fällige) Reminder dieses Nutzers entfernen — verhindert
      // Re-Fire beim nächsten Tick. Nur <= now: in der Zwischenzeit fällig
      // gewordene Einträge feuern erst im nächsten Tick.
      try { db.run(`DELETE FROM reminder_schedule WHERE device_id = ? AND fire_at <= ?`, [deviceId, now]); } catch {}
    }
  } catch (err) {
    console.error('[Reminder-350b] Tick fehlgeschlagen:', err.message);
  } finally {
    reminderTickRunning = false;
  }
}
// Intervall per Env übersteuerbar (Smoke-Test setzt es klein); Default 30 s.
const REMINDER_TICK_MS = Number(process.env.REMINDER_TICK_MS) || 30_000;
setInterval(runReminderTick, REMINDER_TICK_MS).unref();

// ── In-Memory Stores ──────────────────────────────────────────────────────────
const codes        = new Map(); // code → { payload, expires }
const rooms        = new Map(); // roomId → Set<WebSocket>
// 379a: Der 24-h-Offline-Puffer `inboxPending` ist ersatzlos raus (harte Regel,
// Aregoland.md: Server ist Vermittler, nie Speicher). Ist der Empfänger aus,
// hält der Server nichts mehr — er schickt nur einen inhaltsfreien Weck-Ruf
// (wakeupTargetDevices); die Zustellung läuft live, sobald beide erreichbar sind.

// Rate-Limiting für Support-Chat: max 5 Nachrichten pro 10 Sekunden pro Arego-ID
const supportRateLimit = new Map(); // deviceId → [timestamp, timestamp, ...]

// Primäre Support-Bremse pro Client-IP (Audit 188b): die mitgeschickte
// device_id ist frei wählbar und damit als alleiniger Schlüssel wertlos —
// wer pro Anfrage eine neue Zufalls-ID schickt, umgeht supportRateLimit komplett
// und die Map wächst dabei unbegrenzt. Die IP lässt sich nicht pro Request
// rotieren, begrenzt die Forgejo-Issue-Flut und hält die Map klein.
const supportIpRateLimit = new Map(); // client-IP → [timestamp, ...]

// 566b — Bremse für den schmalen Antwort-Abruf (GET /support/replies). Das ist
// ein reiner Lese-Check (pollt regelmäßig), darum großzügig: 240/60 s pro IP
// deckt eine Schule hinter einer NAT-IP (viele Geräte, ~alle 25 s ein Poll) ab.
const supportPollIpRateLimit = new Map(); // client-IP → [timestamp, ...]

// 651c — Bremse für den Anhang-Stream (/support/attachment + /support/finalize). Eine
// Sendung mit 20 Anhängen sind allein 21 Aufrufe; darum deutlich großzügiger als die
// Nachrichten-Bremse: 120/60 s pro IP (deckt mehrere Sendungen mit vielen Anhängen und
// eine NAT-Schule ab), gedeckelt gegen Dauer-Upload.
const supportAttachIpRateLimit = new Map(); // client-IP → [timestamp, ...]
// 651c — Grenzen für den Stream-Upload: pro Anhang bis 1 GB (Fotos + Videos), bis 20
// Anhänge pro Anliegen. Muss zu Forgejo (app.ini [attachment] MAX_SIZE=1024/MAX_FILES=20),
// zur nginx-Grenze (client_max_body_size auf /support) und zum Client (SUPPORT_MAX_*
// in SupportChatTab.tsx) passen.
const SUPPORT_MAX_ATTACHMENT_BYTES = 1024 * 1024 * 1024;
const SUPPORT_MAX_ATTACHMENTS = 20;

// Rate-Limiting für URL-Antrag (1178a): max 10 Anträge pro Tag pro Arego-ID
const urlRequestRateLimit = new Map(); // deviceId → [timestamp, ...]

// Pro-IP-Bremse für URL-Anträge (241b): gruender_id im Body ist — wie die
// device_id beim Support — frei wählbar und als alleiniger Schlüssel
// umgehbar. Wer sie pro Anfrage rotiert, hebelt das Tages-Limit aus und könnte
// beliebig viele Slugs belegen und Forgejo-Issues erzeugen. Die IP deckelt
// diese Flut (analog supportIpRateLimit, Audit 188b).
const urlRequestIpRateLimit = new Map(); // client-IP → [timestamp, ...]

// Rate-Limiting für Verwalter-Einstellungen: 20/h pro Verwalter, 5/h pro Kategorie
const guardianRateLimit = new Map(); // guardianId → { total: [ts], categories: { cat: [ts] } }

// 379e: preKeyRateLimit / preKeyGetVictimLimit / preKeyGetIpLimit entfernt —
// die /prekeys-Endpoints existieren nicht mehr (kein Server-Schlüssel-Vorrat).

// Aufgabe 155d: Bremse für POST /spaces/:id/subscribe gegen unbegrenztes Anwachsen
// von calendar_subscriptions (verwaiste Token, milder DoS-Punkt). Pro-IP, da der
// Server die Identität bewusst nicht kennt. Max 20 neue Abos pro Minute pro Quelle.
const subscribeIpLimit = new Map();     // client-IP → [timestamp, ...]

// 379e: mlsKeyPackageRateLimit entfernt — /mls/keypackages existiert nicht mehr.

// Rate-Limiting für Push-Wakeup: max 5/min pro Arego-ID (ARE-345)
const pushWakeupRateLimit = new Map(); // deviceId → [timestamp, ...]
const pushSyncWakeupRateLimit = new Map(); // deviceId → [timestamp, ...] — stiller Geräte-Abgleich-Weckruf (483g)
// Test-Weckruf (Selbst-Test der Benachrichtigungen): EIGENER Topf, max 3/min pro
// Arego-ID. Bewusst getrennt vom normalen Wakeup-Budget: sonst verbraucht ein
// paarmal Testen die 5 Weckrufe/Minute, und die nächste ECHTE Nachricht an einen
// offline Kontakt bliebe ohne Weckruf liegen.
const pushTestWakeupRateLimit = new Map(); // deviceId → [timestamp, ...]

// Rate-Limiting für Anruf-Push: max 5/min pro Arego-ID (84a)
const pushCallRateLimit = new Map(); // deviceId → [timestamp, ...]

// 635 (Schicht 1): Rate-Limiting für die Verwalter-Geräte-Auflösung — max 20/min
// pro Arego-ID. Endpunkt ist autorisiert (403 für Nicht-Verwalter) und read-only,
// aber ein berechtigtes Gerät soll ihn nicht ungebremst pollen.
const guardianTargetsRateLimit = new Map(); // deviceId → [timestamp, ...]

// Rate-Limiting für Reminder-Schedule-Sync: max 30/min pro Arego-ID (350b)
const pushReminderRateLimit = new Map(); // deviceId → [timestamp, ...]

// Rate-Limiting für is_child-Bulk-Lookup: max 30/min pro Arego-ID (Aufgabe 298)
const isChildLookupRateLimit = new Map(); // deviceId → [timestamp, ...]

// Rate-Limiting für Sym-Pairing/Sym-Removal: max 10/min pro Sender-ID (Aufgabe 306)
const symPairingRateLimit = new Map(); // senderId → [timestamp, ...]
const symRemovalRateLimit = new Map(); // senderId → [timestamp, ...]
// Rate-Limiting für Kontakt-Anfragen: max 10/min pro Sender-ID (Aufgabe 343a)
const contactRequestRateLimit = new Map(); // senderId → [timestamp, ...]
// Rate-Limiting für Kontakt-Empfehlungen: max 10/min pro Sender-ID (Aufgabe 343b)
const contactShareRateLimit = new Map(); // senderId → [timestamp, ...]
// Bremse für das Einlösen von AL-ID-Gutscheinen: max 10 FEHLversuche je Stunde pro
// nachgewiesenem Konto-Gerät (Aufgabe 1042a). Ein geglückter Einlöse-Vorgang zählt
// nicht mit. Der eigentliche Schutz gegen Durchprobieren ist die Code-Länge.
const voucherRedeemRateLimit = new Map(); // deviceId → [timestamp, ...]
// 857: Rate-Limiting für den Haus-Voll-Sync POST /space-sync. Anders als die
// „eine Aktion = eine Anfrage"-Endpoints oben ist /space-sync ein FAN-OUT: eine
// einzige Gründer-Aktion (Rollenwechsel, Wolke-Index, Beitritt) verschickt PRO
// Empfänger eine eigene, pro Empfänger verschlüsselte Anfrage — `broadcastToSpace`
// feuert `sendSpaceSync(recipient, …)` für JEDES Mitglied fire-and-forget in
// einem Rutsch (kein await dazwischen). Der Schlüssel ist die bewiesene
// Session-Identität (authOwner-Token, self-zertifizierender P-256-Schlüssel) —
// nicht pro Anfrage rotierbar wie ein freier Header, darum kein Pro-IP-Zusatz
// (der bräche NAT-Schulen). Die Grenze muss darum viel höher liegen als die
// 10-30/min der Einzel-Endpoints: sie trägt volle Fan-Out-Runden realer Häuser
// und bremst nur echte Fluten. Siehe SPACE_SYNC_RATE_LIMIT_PER_MIN.
const spaceSyncRateLimit = new Map(); // callerDeviceId → [timestamp, ...]

// Presence — nur RAM, kein Disk, kein Verlauf
const onlineUsers      = new Map(); // deviceId → Set<WebSocket>
const presenceWatchers = new Map(); // deviceId → Set<WebSocket>  (wer beobachtet diesen User?)
const hiddenPresenceUsers = new Set(); // deviceIds die ihren Status verbergen

// Authentifizierte Sessions — WebSocket-basiert, kein HTTP-Header nötig
const wsSessions       = new Map(); // WebSocket → { device_id, fsk_stufe }
const sessionsByDeviceId = new Map(); // deviceId → { device_id, fsk_stufe }

// ── In-Speicher Identitäts-Schlüssel der ONLINE Geräte (Aufgabe 374) ─────────
// Der Server hält KEINEN Krypto-Schlüssel mehr auf Vorrat (kein identity_key_
// anchors, kein public_key_jwk im Verzeichnis). Stattdessen beweist jeder Client
// beim WS-Login seinen selbst-zertifizierenden P-256-Identitäts-Schlüssel
// (Fingerabdruck = Aregoland-ID, deviceIdSelfCertifies + gültige Signatur). Den
// halten wir NUR im Arbeitsspeicher, gebunden an die offene Verbindung, solange
// das Gerät online ist — exakt wie die Anwesenheits-Schlüssel (kein dauerhafter
// Speicher). Quelle für: (a) Signaturprüfung jeder Anfrage des Geräts
// (verifyEcdsaSignature), (b) Live-Auslieferung an beobachtende Kontakte
// (presence keys, Erstkontakt-Namen). Wird beim WS-Close entfernt (letzter
// Socket gewinnt). deviceId → JsonWebKey.
const onlineIdentityKeys = new Map();
function setOnlineIdentityKey(deviceId, jwk) {
  if (deviceId && jwk) onlineIdentityKeys.set(deviceId, jwk);
}
function getOnlineIdentityKey(deviceId) {
  return onlineIdentityKeys.get(deviceId) || null;
}

// ── Session-Token (Aufgabe 240e, Audit 6.65 Befund B4) ───────────────────────
// Träger-Nachweis der beim signierten WS-Auth-Handshake (authOwner) bereits
// kryptografisch belegten Identität. Nötig für zustandslose HTTP-Endpoints, die
// eine Sicherheits-Entscheidung am Aufrufer festmachen (Soft-Block-/Permanent-
// Bann-Durchsetzung in /space-sync), ohne pro Aufruf eine frische Signatur zu
// verlangen — eine Signatur pro Sync wäre bei WebAuthn-Identitäten ein Nutzer-
// Touch pro Mitglied und bei Software-Schlüsseln ein Frische-Fenster (±5 min),
// das mit dem dauerhaften, hochfrequenten Sync-Pfad kollidiert. Der Token ist
// KEIN neuer Vertrauensanker: er ist die Trag-Form des WS-Auth-Nachweises (vgl.
// Standard-Session-Token). TTL entkoppelt ihn von der Socket-Lebensdauer, damit
// ein kurzer Reconnect den Sync nicht abreißt. Vorher hing /space-sync allein am
// frei fälschbaren `x-aregoland-id`-Header — und übersprang die Sperre komplett,
// wenn der Header fehlte (gesperrter Sender umging so den Offline-/Persistenz-
// Pfad). Siehe Härtung am POST /space-sync.
const SESSION_TOKEN_TTL_MS = 12 * 60 * 60 * 1000; // 12 h
const sessionTokens = new Map();              // token → { deviceId, authOwner, expiresAt }
const sessionTokenByDeviceId = new Map();  // deviceId → token (für Rotation)

function issueSessionToken(deviceId, authOwner) {
  // Alten Token derselben Identität fallen lassen (Rotation hält die Map klein).
  const prev = sessionTokenByDeviceId.get(deviceId);
  if (prev) sessionTokens.delete(prev);
  const token = nodeRandomBytes(32).toString('hex');
  sessionTokens.set(token, { deviceId, authOwner: !!authOwner, expiresAt: Date.now() + SESSION_TOKEN_TTL_MS });
  sessionTokenByDeviceId.set(deviceId, token);
  return token;
}

function resolveSessionToken(token) {
  if (!token || typeof token !== 'string') return null;
  const rec = sessionTokens.get(token);
  if (!rec) return null;
  if (rec.expiresAt < Date.now()) {
    sessionTokens.delete(token);
    if (sessionTokenByDeviceId.get(rec.deviceId) === token) sessionTokenByDeviceId.delete(rec.deviceId);
    return null;
  }
  return rec;
}

// Aufgabe 1217 Sub b: Knoten-Sessions — eigene Identitäts-Schicht ohne
// device_id. Eine WS-Verbindung ist entweder eine User-Session ODER eine
// Knoten-Session — beides parallel ist nicht vorgesehen (Knoten sind reine
// Infrastruktur). Sub d nutzt diese Map zur Routing-Selektion.
const wsNodeSessions   = new Map(); // WebSocket → { node_id, space_id, scoped_rooms: string[] }
const nodeSocketsByNodeId = new Map(); // node_id → Set<WebSocket>
// Aufgabe 1217 Sub d (Card 6.73): Routing-Index pro Space — wird beim
// `node_auth_ok` befüllt und beim WS-close geleert. Erlaubt O(1)-Lookup
// "alle online Knoten dieses Hauses" im Relay-Pfad.
const nodeSocketsBySpaceId = new Map(); // space_id → Set<WebSocket>

// Aufgabe 50 (Card 2.4.22): Netzwerk-Helfer — opportunistische Helfer-Geräte.
// Im Gegensatz zum Knoten (eigene Identitäts-Schicht, dedizierter Daemon) ist
// ein Helfer ein bereits per `auth` authentifiziertes Mitglieder-Gerät, das
// freiwillig Raum-Verkehr für andere Haus-Mitglieder weiterreicht. Eine WS
// kann gleichzeitig User-Session UND Helfer für mehrere Häuser sein. Helfer
// sind immer haus-weit (kein scoped_rooms) — der opportunistische Mittelweg
// zwischen Always-On-Knoten und Inbox-Relay. Routing-Reihenfolge
// Knoten → Helfer → Inbox-Relay: ein Helfer springt nur ein, wenn kein Knoten
// den Verkehr genommen hat.
const wsHelperSessions     = new Map(); // WebSocket → { device_id, space_ids: Set<string> }
const helperSocketsBySpaceId = new Map(); // space_id → Set<WebSocket>

// Aufgabe 1217 Sub d (Card 6.73): Routing-Helper für Knoten-Fan-Out.
//
// Liefert die WS-Sockets aller Knoten, die für eine gegebene WS-roomId
// Verkehr empfangen sollen. Filterregeln:
// * WS-roomId muss `space-chat:<spaceId>:<channelId>`, `space-meta:<spaceId>`
//   oder `space-call:<spaceId>` (Aufgabe 25) sein — andere Pfade
//   (inbox, ...) gehen Knoten strukturell nichts an (Card 6.73).
// * Knoten muss an genau diese `space_id` gebunden sein.
// * Wenn `scoped_rooms` leer → Haus-weit, Knoten bekommt alles für dieses Haus.
//   Sonst muss `scoped_rooms` entweder den `channelId` oder die volle
//   WS-roomId enthalten (UI darf beides liefern, der Server matched
//   defensiv gegen beide Formen). `space-call:` ist immer Haus-weit, weil
//   Calls pro Space laufen, nicht pro Channel — scoped Knoten überspringen.
function getScopedNodeSocketsForWsRoom(roomId) {
  let spaceId = null;
  let channelId = null;
  let callRoom = false;
  if (typeof roomId !== 'string') return [];
  if (roomId.startsWith('space-chat:')) {
    const parts = roomId.slice('space-chat:'.length).split(':');
    spaceId = parts[0];
    channelId = parts[1] || null;
  } else if (roomId.startsWith('space-meta:')) {
    spaceId = roomId.slice('space-meta:'.length);
  } else if (roomId.startsWith('space-call:')) {
    spaceId = roomId.slice('space-call:'.length);
    callRoom = true;
  } else {
    return [];
  }
  if (!spaceId) return [];
  const sockets = nodeSocketsBySpaceId.get(spaceId);
  if (!sockets || sockets.size === 0) return [];
  // Aufgabe 182l (Weg C, Teil 2): Lese-Allowlist des Kanals einmal laden und den
  // Knoten gegen seinen Claimer gaten — ein beschränkter Kanal wird nur an
  // Knoten weitergeleitet, deren Setzer ihn lesen darf. `null` = nicht gegated
  // (kein channelId / global / unpubliziert → offen, alter Pfad unverändert).
  const readers = channelReaderSetForWsRoom(roomId);
  const result = [];
  for (const ws of sockets) {
    if (ws.readyState !== 1) continue;
    const session = wsNodeSessions.get(ws);
    if (!session) continue;
    if (readers !== null && !forwardOwnerMayRead(readers, session.claimed_by)) continue;
    const rooms = session.scoped_rooms;
    if (!Array.isArray(rooms) || rooms.length === 0) {
      // Haus-weit
      result.push(ws);
      continue;
    }
    // Call-Verkehr ist pro Space, nicht pro Channel — scoped Knoten überspringen.
    if (callRoom) continue;
    if (rooms.includes(roomId)) { result.push(ws); continue; }
    if (channelId && rooms.includes(channelId)) { result.push(ws); continue; }
  }
  return result;
}

// Aufgabe 25: Knoten-Fan-Out für space_call_*-Frames. Die Signaling-Pfade
// (SDP/ICE/Join/Leave/Mute/Kick) liefern unverändert direkt an den
// Ziel-Teilnehmer aus — Knoten bekommen dieselbe Nachricht als Kopie und
// halten sie als Replay-Puffer für Spätzünder vor (Card 6.73). Returnt die
// Zahl der bedienten Knoten, falls Aufrufer das brauchen.
function fanOutSpaceCallToNodes(spaceId, payloadText, sourceWs) {
  if (!spaceId || typeof payloadText !== 'string') return 0;
  const targets = getScopedNodeSocketsForWsRoom('space-call:' + spaceId);
  let delivered = 0;
  for (const peer of targets) {
    if (peer === sourceWs) continue;
    try { peer.send(payloadText); delivered++; } catch {}
  }
  return delivered;
}

// Variante für REST-Endpoints wie `/space-sync`: nur Haus-weite Knoten
// erhalten Space-State-Pushes, weil scoped Knoten den Voll-Sync ihrer
// Räume aus dem Raum-Verkehr (`space-meta:` / `space-chat:`) selbst
// rekonstruieren — Voll-Snapshots eines fremden Raums würden Privacy
// brechen (Disney-Fall, Card 6.73).
function getHausWeitNodeSocketsForSpace(spaceId) {
  if (!spaceId) return [];
  const sockets = nodeSocketsBySpaceId.get(spaceId);
  if (!sockets || sockets.size === 0) return [];
  const result = [];
  for (const ws of sockets) {
    if (ws.readyState !== 1) continue;
    const session = wsNodeSessions.get(ws);
    if (!session) continue;
    const rooms = session.scoped_rooms;
    if (!Array.isArray(rooms) || rooms.length === 0) result.push(ws);
  }
  return result;
}

// ── Aufgabe 529 (Card 6.73, SFU-Steuer-Ebene): SFU-Inserat der Knoten ────────
//
// Ein Knoten, der eine LiveKit-SFU hostet, meldet das beim `node_auth` als
// `sfu: {url, threshold}`. Der Server merkt es in der Knoten-Session und gibt
// es den Call-Clients beim `space_call_joined` mit (`sfuAvailable`/
// `sfuThreshold`), damit sie ab der Schwelle vom 8er-Mesh auf die SFU DIESES
// Knotens wechseln. Das `secret` der SFU bleibt lokal auf dem Knoten — es
// verlässt ihn nie; der Server sieht nur URL + Schwelle.
//
// Parst/saniert das (von der Knoten-Signatur NICHT gedeckte, additive)
// SFU-Inserat. Nur ein bereits per Knoten-Signatur authentifizierter Knoten
// erreicht die Auswertungs-Stelle, daher ist das Inserat vertrauenswürdig.
function parseNodeSfuInserat(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const url = typeof raw.url === 'string' ? raw.url.slice(0, 256).trim() : '';
  if (!url) return null;
  let threshold = Number(raw.threshold);
  if (!Number.isFinite(threshold) || threshold < 1) threshold = 6; // Default-Schwelle
  threshold = Math.min(Math.floor(threshold), MAX_SPACE_CALL_PARTICIPANTS_SFU);
  return { url, threshold };
}

// Liefert das SFU-Inserat eines Space, falls aktuell ein SFU-Knoten online ist
// (erster online Knoten des Space mit gültigem `sfu`-Inserat), sonst null. Da
// die Knoten-Session beim WS-close aus `nodeSocketsBySpaceId` fällt, spiegelt
// das automatisch den Online-Stand — kein separater Aufräum-Pfad nötig.
function getSpaceSfu(spaceId) {
  if (!spaceId) return null;
  const sockets = nodeSocketsBySpaceId.get(spaceId);
  if (!sockets || sockets.size === 0) return null;
  for (const ws of sockets) {
    if (ws.readyState !== 1) continue;
    const session = wsNodeSessions.get(ws);
    if (session && session.sfu && session.sfu.url) return session.sfu;
  }
  return null;
}

// Eine server-gestempelte Steuer-Nachricht gezielt an die SFU-Knoten eines
// Space relayen (nur Knoten mit gültigem `sfu`-Inserat — ein Nicht-SFU-Knoten
// kann mit dem Frame nichts anfangen). Genutzt für SFU-Token-Anfragen (529b)
// und SFU-Moderation (Kick/Mute, 529g). Returnt die Zahl der bedienten Knoten.
function relayToSpaceSfuNodes(spaceId, payloadText) {
  if (!spaceId || typeof payloadText !== 'string') return 0;
  const nodeSockets = nodeSocketsBySpaceId.get(spaceId);
  if (!nodeSockets) return 0;
  let delivered = 0;
  for (const peer of nodeSockets) {
    if (peer.readyState !== 1) continue;
    const ns = wsNodeSessions.get(peer);
    if (ns && ns.sfu && ns.sfu.url) {
      try { peer.send(payloadText); delivered++; } catch {}
    }
  }
  return delivered;
}

// 379a: replayPendingToNode/replayPendingToHelper sind ersatzlos entfallen — der
// Server puffert keine `space-chat:`/`space-meta:`-Pakete mehr, also gibt es beim
// (Re)Connect eines Knotens/Helfers nichts nachzureichen. Live-Verkehr läuft
// unverändert über den Fan-Out im WS-Relay; offline verpasste Pakete holt der
// Knoten beim nächsten direkten Treffen über den P2P-Schnappschuss nach.

// ── Aufgabe 50 (Card 2.4.22): Netzwerk-Helfer Fan-Out ───────────────────────
//
// Helfer-Geräte sind immer haus-weit (kein scoped_rooms) — ein Mitglied, das
// seinen Helfer aktiviert, vermittelt den gesamten Raum-Verkehr seines Hauses,
// nicht einzelne Kanäle. Liefert die lebendigen Helfer-Sockets eines Spaces,
// ohne den Absender selbst.
function getHelperSocketsForSpace(spaceId, sourceWs) {
  if (!spaceId) return [];
  const sockets = helperSocketsBySpaceId.get(spaceId);
  if (!sockets || sockets.size === 0) return [];
  const result = [];
  for (const ws of sockets) {
    if (ws.readyState !== 1) continue;
    if (ws === sourceWs) continue;
    result.push(ws);
  }
  return result;
}

// Call-Fan-Out an Helfer-Geräte — Pendant zu fanOutSpaceCallToNodes. Wird nur
// gerufen, wenn kein Knoten den Verkehr genommen hat (siehe
// fanOutSpaceCallToInfra). Returnt die Zahl der bedienten Helfer.
function fanOutSpaceCallToHelpers(spaceId, payloadText, sourceWs) {
  if (!spaceId || typeof payloadText !== 'string') return 0;
  const targets = getHelperSocketsForSpace(spaceId, sourceWs);
  let delivered = 0;
  for (const peer of targets) {
    try { peer.send(payloadText); delivered++; } catch {}
  }
  return delivered;
}

// Einheitlicher Call-Fan-Out an die Infrastruktur in der Spec-Reihenfolge
// Knoten → Helfer (→ Inbox spielt für Calls keine Rolle, Calls sind live). Ein
// Knoten ist Vorrang; nur wenn keiner online ist, springen Helfer-Geräte ein.
function fanOutSpaceCallToInfra(spaceId, payloadText, sourceWs) {
  const nodeCount = fanOutSpaceCallToNodes(spaceId, payloadText, sourceWs);
  if (nodeCount === 0) fanOutSpaceCallToHelpers(spaceId, payloadText, sourceWs);
  return nodeCount;
}

// 379a: replayPendingToHelper entfällt — siehe Hinweis bei replayPendingToNode.

// Parst die Space-ID aus einer WS-roomId der Formen space-chat:/space-meta:/
// space-call: — für den Helfer-Fan-Out im Relay-Hook.
function parseSpaceIdFromWsRoom(roomId) {
  if (typeof roomId !== 'string') return null;
  if (roomId.startsWith('space-chat:')) return roomId.slice('space-chat:'.length).split(':')[0] || null;
  if (roomId.startsWith('space-meta:')) return roomId.slice('space-meta:'.length) || null;
  if (roomId.startsWith('space-call:')) return roomId.slice('space-call:'.length) || null;
  return null;
}

// Space-Calls — nur RAM, keine Persistenz, keine Logs (DSGVO)
// spaceId → { participants: Map<deviceId, WebSocket>, moderatorId, startTime }
const spaceCalls = new Map();

// Aufgabe 529: offene SFU-Token-Anfragen. requestId → { ws, spaceId, deviceId,
// expires }. Ein Call-Teilnehmer fragt ein SFU-Token an; der Server stempelt die
// `identity` aus der authentifizierten Session, relayt die Anfrage an die
// SFU-Knoten des Space und routet deren Antwort per requestId zurück an genau
// den anfragenden Client. Rein RAM, kurzlebig (TTL unten).
const sfuTokenRequests = new Map();
const SFU_TOKEN_REQUEST_TTL_MS = 30_000;

// Aufgabe 25: harter Mesh-Cap pro Space-Call. Ohne SFU-Knoten ist Aregoland
// reines P2P-Mesh (kein zentraler Relay für Bild/Ton), dessen Qualität ab 8-10
// Teilnehmern abrauscht — lieber ein ehrliches Limit als „funktioniert
// irgendwie". Globales Limit für alle Konten — Kinderschutz-Caps aus user_auth
// bleiben zusätzlich aktiv und können kleiner sein. Mit einem self-hosted
// SFU-Knoten des Hauses (Aufgabe 529, Card 6.73) wächst der Call darüber hinaus
// (MAX_SPACE_CALL_PARTICIPANTS_SFU) — der Medien-Relay bleibt der EIGENE Knoten,
// kein fremder/zentraler Server.
const MAX_SPACE_CALL_PARTICIPANTS = 8;

// Aufgabe 529 (SFU): Hostet ein Knoten des Space eine LiveKit-SFU, trägt diese
// den Medien-Verkehr und der Call darf über die 8er-Mesh-Grenze wachsen. Der
// höhere Cap gilt NUR, solange ein SFU-Knoten online ist — ohne ihn bleibt es
// beim 8er-Mesh (ein 9er-Mesh rauscht ab). Konfigurierbar, Vorschlag 50.
const MAX_SPACE_CALL_PARTICIPANTS_SFU = Number(process.env.MAX_SPACE_CALL_PARTICIPANTS_SFU) || 50;

// Abgelaufene Einträge jede Minute bereinigen
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of codes)        if (v.expires < now) codes.delete(k);
  // 358n: abgelaufene persistierte Codes mit aufräumen.
  try { db.run(`DELETE FROM pairing_codes WHERE expires < ?`, [now]); } catch {}
  // 379a: inboxPending-Aufräumschleife entfällt — es gibt keinen Puffer mehr.
  // 529: abgelaufene SFU-Token-Anfragen (Karteileichen, falls kein Knoten antwortet).
  for (const [reqId, p] of sfuTokenRequests) {
    if (p.expires < now) sfuTokenRequests.delete(reqId);
  }
  // 240e: abgelaufene Session-Token (12h-TTL) abräumen.
  for (const [token, rec] of sessionTokens) {
    if (rec.expiresAt < now) {
      sessionTokens.delete(token);
      if (sessionTokenByDeviceId.get(rec.deviceId) === token) sessionTokenByDeviceId.delete(rec.deviceId);
    }
  }
  // 1368: Rate-Limit-Maps. Einträge sind reine Timestamp-Arrays — wenn alle
  // Einträge älter als das Rate-Limit-Fenster sind, kann der Map-Eintrag weg.
  // Sonst sammeln sich Aregoland-IDs unbegrenzt an (Code-Audit 1363 Hoch 5).
  const tenSecAgo  = now - 10_000;
  const minuteAgo  = now - 60_000;
  const hourAgo    = now - 3_600_000;
  const dayAgo     = now - 24 * 60 * 60 * 1000;
  for (const [k, stamps] of supportRateLimit) {
    const fresh = stamps.filter(t => t > tenSecAgo);
    if (fresh.length === 0) supportRateLimit.delete(k);
    else                    supportRateLimit.set(k, fresh);
  }
  for (const [k, stamps] of supportIpRateLimit) {
    const fresh = stamps.filter(t => t > minuteAgo);
    if (fresh.length === 0) supportIpRateLimit.delete(k);
    else                    supportIpRateLimit.set(k, fresh);
  }
  for (const [k, stamps] of supportPollIpRateLimit) {
    const fresh = stamps.filter(t => t > minuteAgo);
    if (fresh.length === 0) supportPollIpRateLimit.delete(k);
    else                    supportPollIpRateLimit.set(k, fresh);
  }
  for (const [k, stamps] of urlRequestIpRateLimit) {
    const fresh = stamps.filter(t => t > minuteAgo);
    if (fresh.length === 0) urlRequestIpRateLimit.delete(k);
    else                    urlRequestIpRateLimit.set(k, fresh);
  }
  for (const [k, stamps] of urlRequestRateLimit) {
    const fresh = stamps.filter(t => t > dayAgo);
    if (fresh.length === 0) urlRequestRateLimit.delete(k);
    else                    urlRequestRateLimit.set(k, fresh);
  }
  // 1042a: Gutschein-Fehlversuche (Stunden-Fenster). Muss mit weg — nicht nur
  // wegen des Speichers, sondern weil ein liegengebliebener Eintrag verriete,
  // welches Gerät sich wann mit einem Gutschein beschäftigt hat (R6).
  for (const [k, stamps] of voucherRedeemRateLimit) {
    const fresh = stamps.filter(t => t > hourAgo);
    if (fresh.length === 0) voucherRedeemRateLimit.delete(k);
    else                    voucherRedeemRateLimit.set(k, fresh);
  }
  for (const [k, entry] of guardianRateLimit) {
    entry.total = entry.total.filter(t => t > hourAgo);
    for (const cat of Object.keys(entry.categories)) {
      const freshCat = entry.categories[cat].filter(t => t > hourAgo);
      if (freshCat.length === 0) delete entry.categories[cat];
      else                       entry.categories[cat] = freshCat;
    }
    if (entry.total.length === 0 && Object.keys(entry.categories).length === 0) {
      guardianRateLimit.delete(k);
    }
  }
  for (const [k, stamps] of pushWakeupRateLimit) {
    const fresh = stamps.filter(t => t > minuteAgo);
    if (fresh.length === 0) pushWakeupRateLimit.delete(k);
    else                    pushWakeupRateLimit.set(k, fresh);
  }
  for (const [k, stamps] of pushReminderRateLimit) {
    const fresh = stamps.filter(t => t > minuteAgo);
    if (fresh.length === 0) pushReminderRateLimit.delete(k);
    else                    pushReminderRateLimit.set(k, fresh);
  }
  for (const [k, stamps] of isChildLookupRateLimit) {
    const fresh = stamps.filter(t => t > minuteAgo);
    if (fresh.length === 0) isChildLookupRateLimit.delete(k);
    else                    isChildLookupRateLimit.set(k, fresh);
  }
  for (const [k, stamps] of symPairingRateLimit) {
    const fresh = stamps.filter(t => t > minuteAgo);
    if (fresh.length === 0) symPairingRateLimit.delete(k);
    else                    symPairingRateLimit.set(k, fresh);
  }
  for (const [k, stamps] of symRemovalRateLimit) {
    const fresh = stamps.filter(t => t > minuteAgo);
    if (fresh.length === 0) symRemovalRateLimit.delete(k);
    else                    symRemovalRateLimit.set(k, fresh);
  }
  for (const [k, stamps] of contactRequestRateLimit) {
    const fresh = stamps.filter(t => t > minuteAgo);
    if (fresh.length === 0) contactRequestRateLimit.delete(k);
    else                    contactRequestRateLimit.set(k, fresh);
  }
  for (const [k, stamps] of contactShareRateLimit) {
    const fresh = stamps.filter(t => t > minuteAgo);
    if (fresh.length === 0) contactShareRateLimit.delete(k);
    else                    contactShareRateLimit.set(k, fresh);
  }
  for (const [k, stamps] of subscribeIpLimit) {
    const fresh = stamps.filter(t => t > minuteAgo);
    if (fresh.length === 0) subscribeIpLimit.delete(k);
    else                    subscribeIpLimit.set(k, fresh);
  }
  for (const [k, stamps] of spaceSyncRateLimit) {
    const fresh = stamps.filter(t => t > minuteAgo);
    if (fresh.length === 0) spaceSyncRateLimit.delete(k);
    else                    spaceSyncRateLimit.set(k, fresh);
  }
  // 905b: Die drei Weckruf-Karten fehlten hier — „Gerät X hat um Zeit T geweckt"
  // blieb dadurch bis zum Neustart im Arbeitsspeicher stehen, obwohl das Fenster
  // längst abgelaufen war. Nur RAM, nie auf Platte, aber unnötig: der Weckruf soll
  // keine Spur hinterlassen, aus der sich lesen ließe, wer wann wen angestupst hat.
  for (const [k, stamps] of pushCallRateLimit) {
    const fresh = stamps.filter(t => t > minuteAgo);
    if (fresh.length === 0) pushCallRateLimit.delete(k);
    else                    pushCallRateLimit.set(k, fresh);
  }
  for (const [k, stamps] of pushSyncWakeupRateLimit) {
    const fresh = stamps.filter(t => t > minuteAgo);
    if (fresh.length === 0) pushSyncWakeupRateLimit.delete(k);
    else                    pushSyncWakeupRateLimit.set(k, fresh);
  }
  // Anders als die übrigen hält diese Karte je Ziel nur EINEN Zeitpunkt (Drossel
  // 1/60 s, siehe wakeupTargetDevices) — also den Eintrag selbst wegwerfen, sobald
  // er nichts mehr sperrt.
  for (const [k, at] of lastWakeupByTarget) {
    if (at <= minuteAgo) lastWakeupByTarget.delete(k);
  }
}, 60_000).unref();

// ── Aregoland-Desktop: Sitzungs-Erkennung ─────────────────────────────────────
// Der PC meldet sich im WS-Auth-Handshake mit `client_type: 'aregoland-desktop'`.
// Wir merken uns nur, DASS er verbunden ist — mehr nicht.
//
// Der frühere Byte-Weg (REST-Bridge-Token + HTTP↔WS-Pipe, 1227c) ist mit 958c
// AUSGEBAUT: die Wolke auf dem eigenen PC läuft jetzt über den Kanal der eigenen
// Geräte (`src/app/lib/desktop-cloud-relay.ts`) — WebRTC direkt Gerät↔Gerät, der
// Server sieht dort weder Bytes noch Adressen und stellt keine Erlaubnis mehr aus
// (der Aussteller des Bridge-Tokens war ohnehin mit A6b weggefallen, die Kette
// war seitdem durchtrennt). Was bleibt, ist die Erkennung selbst — und das
// Offline-Verhalten: KEIN Server-Puffer, sondern der inhaltsfreie Weck-Ruf
// (`wakeupTargetDevices`), mit dem der Anfrager seinen PC online holt.
const desktopSessions = new Map(); // deviceId → Set<WebSocket>

function registerDesktopSession(deviceId, ws) {
  if (!deviceId) return;
  if (!desktopSessions.has(deviceId)) desktopSessions.set(deviceId, new Set());
  desktopSessions.get(deviceId).add(ws);
  // 373: Kein Server-Puffer mehr — beim Reconnect gibt es nichts zurückzuspielen.
  // Der Anfrager wiederholt seinen Versuch von sich aus, sobald der PC online ist.
}

function unregisterDesktopSession(deviceId, ws) {
  if (!deviceId) return;
  const set = desktopSessions.get(deviceId);
  if (!set) return;
  set.delete(ws);
  if (set.size === 0) desktopSessions.delete(deviceId);
}

function findDesktopSession(deviceId) {
  const set = desktopSessions.get(deviceId);
  if (!set || set.size === 0) return null;
  for (const ws of set) {
    if (ws.readyState === 1) return ws;
  }
  return null;
}

// ── Hilfsfunktionen ───────────────────────────────────────────────────────────
function generateCode() {
  const bytes = new Uint8Array(6);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => CHARSET[b % CHARSET.length]).join('');
}

function cors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

// 1261a: Lese-Helfer für die beiden Versions-Manifest-Dateien. Wird pro Request
// aufgerufen, damit neue Deploys ohne Container-Restart sichtbar werden. Fehler
// (Datei fehlt, JSON kaputt) → null, der Handler liefert dann null-Felder.
function readJsonOrNull(path) {
  try {
    if (!existsSync(path)) return null;
    return JSON.parse(readFileSync(path, 'utf-8'));
  } catch {
    return null;
  }
}

// 1261d: Known-Commits-Cache. Datei wird pro Request gelesen (gecacht per mtime).
// Ein Cache-Eintrag ist klein (max KNOWN_COMMITS_LIMIT shas), File-I/O ist
// SSD-gecacht — kein Performance-Risiko.
let knownCommitsCache = { mtimeMs: 0, set: new Set(), list: [] };

function readKnownCommits() {
  try {
    if (!existsSync(KNOWN_COMMITS_PATH)) {
      knownCommitsCache = { mtimeMs: 0, set: new Set(), list: [] };
      return knownCommitsCache;
    }
    const stat = statSync(KNOWN_COMMITS_PATH);
    if (stat.mtimeMs === knownCommitsCache.mtimeMs) return knownCommitsCache;
    const raw = readFileSync(KNOWN_COMMITS_PATH, 'utf-8');
    const lines = raw.split(/\r?\n/).map(s => s.trim()).filter(s => /^[0-9a-f]{40}$/i.test(s));
    const unique = [];
    const seen = new Set();
    for (const l of lines) {
      if (seen.has(l)) continue;
      seen.add(l); unique.push(l);
      if (unique.length >= KNOWN_COMMITS_LIMIT) break;
    }
    knownCommitsCache = { mtimeMs: stat.mtimeMs, set: new Set(unique), list: unique };
    return knownCommitsCache;
  } catch {
    return knownCommitsCache;
  }
}

// 1261d: Pro-IP-Pro-Commit-Dedup fuer Unknown-Bundle-Logging. In-memory,
// reset per Minute. Vermeidet Log-Spam wenn ein Bot dauerhaft mit
// gefaelschtem Commit anklopft.
const unknownBundleLogged = new Map(); // key=`${ip}:${commit}` → expiresAt
function shouldLogUnknownBundle(ip, commit) {
  const key = `${ip}:${commit}`;
  const now = Date.now();
  const exp = unknownBundleLogged.get(key);
  if (exp && exp > now) return false;
  unknownBundleLogged.set(key, now + 60_000);
  if (unknownBundleLogged.size > 5000) {
    // Aufraeumen — alte Eintraege wegschmeissen.
    for (const [k, v] of unknownBundleLogged) {
      if (v < now) unknownBundleLogged.delete(k);
    }
  }
  return true;
}

function inspectBundleCommitHeader(req) {
  try {
    const raw = req.headers['x-aregoland-bundle-commit'];
    const commit = Array.isArray(raw) ? raw[0] : raw;
    if (!commit || typeof commit !== 'string') return;
    if (!/^[0-9a-f]{40}$/i.test(commit)) return;
    const { set } = readKnownCommits();
    const manifest = readJsonOrNull(VERSION_MANIFEST_PATH);
    if (set.has(commit.toLowerCase())) return;
    if (manifest?.buildCommit && commit.toLowerCase() === String(manifest.buildCommit).toLowerCase()) return;
    const ip = req.socket?.remoteAddress || 'unknown';
    if (!shouldLogUnknownBundle(ip, commit)) return;
    const ua = (req.headers['user-agent'] || '').slice(0, 200);
    // 535k (DSGVO/Eiserne Regel): IP NICHT ins persistente Log (journald)
    // schreiben. Die IP bleibt rein in-memory als Dedup-Schlüssel oben
    // (shouldLogUnknownBundle) — ephemer, kein Server-Speicher.
    console.warn('[bundle-integrity] unknown-commit',
      JSON.stringify({ commit, channel: VERSION_CHANNEL, ua, path: (req.url || '').slice(0, 120) }));
  } catch { /* never break the request */ }
}

// Aregoland-ID-Format ist `AC-` + 6 Hex-Gruppen + 5 Bindestriche = 32 Zeichen
// (12 Bytes, siehe deriveDeviceId in crypto.ts). Der frühere 20-Zeichen-Cap
// stammt aus der Zeit kürzerer IDs (16 Zeichen) und schnitt jede neue 32-Zeichen-ID
// ab — das ließ die Inbox-Zustellung in einen abgeschnittenen `inbox:<id>`-Raum
// laufen (Empfänger sieht nichts) und brach die Eigentümer-Signatur (Kanonisch mit
// abgeschnittener ID stimmte nicht). Cap auf 64 (gleich wie der Auth-Handler).
function sanitizeId(s) {
  return String(s ?? '').slice(0, 64).replace(/[^a-zA-Z0-9\-]/g, '');
}

// Aufgabe 359: Crockford-Base32 für die öffentliche AL-ID. Alphabet ohne die
// leicht verwechselbaren Buchstaben I, L, O, U — eine ID lässt sich so
// fehlerfrei vorlesen. seq (>=1) -> Großbuchstaben/Ziffern: 1..9 -> "1".."9",
// 10 -> "A", 31 -> "Z", 32 -> "10", …
const CROCKFORD_BASE32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const AL_ID_SEQ_START = 1;
function encodeCrockfordBase32(seq) {
  let n = Math.max(0, Math.floor(Number(seq) || 0));
  if (n === 0) return '0';
  let out = '';
  while (n > 0) {
    out = CROCKFORD_BASE32[n % 32] + out;
    n = Math.floor(n / 32);
  }
  return out;
}

// Aufgabe 1000 (Aras' Entscheidung aus 960): Personen-AL-IDs mit weniger als
// FÜNF Zeichen sind VORRAT. Die vergeben nur wir von Hand (Crowdfunding-
// Belohnung, Geschenk, eigene offizielle Konten) — der Zähler nie. Er beginnt
// deshalb bei der ersten fünfstelligen Zahl: 32^4 = 1.048.576 -> "10000".
// AL-1 … AL-ZZZZ (gut eine Million Stück) bleiben damit unvergeben.
//
// Das ist eine UNTERGRENZE, kein bloßer Startwert: eine Bestands-Datenbank, deren
// Zähler noch mitten im Vorrat steht (Testphase), springt beim nächsten Zug
// hierher hoch, statt den Vorrat weiter aufzufressen. Schon vergebene kurze IDs
// bleiben gültig, es wird nichts umgezogen — nur die künftige Vergabe verschiebt
// sich. Häuser (kind='space', "AL-H-…") sind NICHT betroffen: dort gibt es keinen
// Vorrat-Gedanken, ihr Zähler läuft weiter ab AL_ID_SEQ_START.
const AL_ID_PERSON_SEQ_START = 32 ** 4; // 1.048.576 -> "10000", die erste 5-stellige

// Ist diese AL-ID irgendwo in Gebrauch? Beide Verzeichnisse, in denen eine AL-ID
// wirklich hängt: die Geräte-Zeilen (al_id_registry, auch Häuser) und der
// Konto-Anker (al_id_account_anchor). Kommt später ein weiteres Verzeichnis dazu,
// in dem eine AL-ID belegt sein kann (etwa vorgemerkte Wunsch-/Vorrat-Nummern),
// gehört es HIER dazu — sonst vergibt drawFreshAlId sie ein zweites Mal.
//
// 1001a: Verglichen wird über die VEREINHEITLICHTE Form (canonAlId — O wie 0,
// I/L wie 1), nicht mehr Zeichen für Zeichen. `AL-LOL` und `AL-101` sind dieselbe
// AL-ID; ohne diese Prüfung könnte sich jemand die Schreibweise einer schon
// vergebenen Nummer wünschen und zwei Menschen wären nicht mehr auseinander-
// zuhalten. Der SQL-Ausdruck kommt aus alIdCanonSql, damit er zu canonAlId und
// zum Ausdrucks-Index (idx_*_canon) passt.
// 1042a: Dazu kommt das dritte Verzeichnis, das die Zeilen oben vorhergesehen
// haben — ein noch nicht eingelöster GUTSCHEIN. Seine AL-ID ist versprochen: der
// Zettel liegt schon bei jemandem, und der Zähler wie auch ein Wunsch müssen um
// sie herum. Ohne das könnte sich jemand die versprochene ID wünschen, bevor der
// Beschenkte dazu kommt — der Gutschein wäre dann nur noch Papier.
//
// `ignoreVouchers` schaltet genau dieses dritte Verzeichnis ab, und zwar für den
// Einlöse-Vorgang selbst. Dort lautet die Frage nicht „ist sie versprochen?",
// sondern „HAT sie jemand?" — ein Versprechen ist kein Besitz, und der Einlöser
// ist ja der, dem versprochen wurde. Bewusst ein Schalter statt einer Ausnahme
// für den einen Code: gäbe es (von Hand angelegt) zwei offene Gutscheine auf
// dieselbe ID, sperrten sie sich über eine Code-Ausnahme gegenseitig aus und
// BEIDE Zettel wären für immer tot. So gewinnt schlicht der erste, der einlöst,
// und der zweite bekommt danach ein ehrliches „schon vergeben".
function isAlIdTaken(alId, { ignoreVouchers = false } = {}) {
  const canon = canonAlId(alId);
  try {
    const reg = db.exec(
      `SELECT 1 FROM al_id_registry WHERE ${alIdCanonSql('al_id')} = ? LIMIT 1`, [canon]);
    if (reg.length && reg[0].values.length) return true;
    const anchor = db.exec(
      `SELECT 1 FROM al_id_account_anchor WHERE ${alIdCanonSql('al_id')} = ? LIMIT 1`, [canon]);
    if (anchor.length && anchor[0].values.length) return true;
    if (ignoreVouchers) return false;
    const voucher = db.exec(
      `SELECT 1 FROM al_id_vouchers
        WHERE ${alIdCanonSql('al_id')} = ? AND redeemed_at IS NULL LIMIT 1`, [canon]);
    if (voucher.length && voucher[0].values.length) return true;
  } catch (err) {
    // Bewusst „frei" bei einem Fehler (Altbestand: sonst käme gar keine AL-ID mehr
    // zustande). Aber NICHT mehr stumm: an dieser Antwort hängt die Zusage, dass
    // eine versprochene AL-ID niemandem sonst gegeben wird — fällt die Abfrage
    // aus, verschwindet die Zusage, und das soll man im Log sehen.
    console.error('[al-id] isAlIdTaken fehlgeschlagen, AL-ID gilt als frei:', err?.message || err);
  }
  return false;
}

// Aufgabe 1000: die EINE Stelle, die eine frische AL-ID aus dem Zähler zieht.
// Erstvergabe (assignAlIdIfAbsent), Konto-Anker (resolveAccountAlId) und Wechsel
// (changeAlIdForAccount) laufen alle hier durch — sonst stünde die Vorrat-Grenze
// an drei Stellen und liefe auseinander. Liefert { alId, seq } und schreibt den
// Zähler weiter. Zwei Dinge passieren hier:
//  * Untergrenze je kind (Personen ab 5 Zeichen, Häuser ab 1) — siehe
//    AL_ID_PERSON_SEQ_START.
//  * Schon BELEGTE Nummern überspringen. Der reine Zählerstand genügt nicht,
//    sobald es AL-IDs gibt, die nicht aus dem Zähler stammen (die von Hand
//    vergebenen Vorrat-/Wunsch-IDs) — die gäbe er sonst ein zweites Mal aus, und
//    zwei Menschen trügen dieselbe AL-ID.
//  * GESPERRTE Nummern überspringen (1001a). Der Zähler kann von sich aus ein
//    Schimpfwort ausgeben (ARSCH und SCHE1SS stehen im Crockford-Alphabet), und
//    eine reservierte Nummer wie AREG0 soll er nicht verschenken — vergeben wird
//    die nur von uns, absichtlich. Beide Listen greifen also auch hier, nicht nur
//    beim Wunsch.
// Der Zähler läuft dabei nur VORWÄRTS: eine durch einen Wechsel (997a) frei
// gewordene Nummer bleibt tot, sonst wären AL-IDs handelbar.
// Erwartet eine offene Transaktion des Aufrufers (BEGIN IMMEDIATE), damit zwei
// parallele Prozesse nicht dieselbe Sequenz ziehen.
function drawFreshAlId(kind) {
  const normKind = kind === 'space' ? 'space' : 'person';
  const prefix = normKind === 'space' ? 'AL-H-' : 'AL-';
  const floor = normKind === 'space' ? AL_ID_SEQ_START : AL_ID_PERSON_SEQ_START;
  const counterRows = db.exec(`SELECT next_seq FROM al_id_counters WHERE kind = ?`, [normKind]);
  const stored = (counterRows.length && counterRows[0].values.length)
    ? Number(counterRows[0].values[0][0])
    : AL_ID_SEQ_START;
  let seq = Math.max(Number.isFinite(stored) ? stored : AL_ID_SEQ_START, floor);
  // Zwei getrennte Zähler, weil die beiden Sprünge verschieden teuer und
  // verschieden lang sind:
  //  * Wort-Sprünge sind reine Zeichenvergleiche (keine Datenbank) und können am
  //    Stück VIELE sein: ein Muster am Anfang sperrt einen ganzen Block
  //    hintereinander (bei 6-stelligen Nummern sind "TEAM00".."TEAMZZ" 1024 in
  //    Folge). Ein gemeinsames Limit von 1000 hätte den Zähler dort stehen
  //    lassen und niemand bekäme mehr eine AL-ID.
  //  * Belegt-Sprünge kosten je zwei Datenbank-Abfragen und sollten praktisch nie
  //    vorkommen — dort bleibt die kleine Schranke, damit ein Fehler laut wird,
  //    statt den Server zu beschäftigen.
  let wordSkips = 0;
  let takenSkips = 0;
  let alId = prefix + encodeCrockfordBase32(seq);
  for (;;) {
    if (alIdWordBlock(alId)) {
      if (++wordSkips > 200000) throw new Error('no free al_id');
    } else if (isAlIdTaken(alId)) {
      if (++takenSkips > 1000) throw new Error('no free al_id');
    } else {
      break;
    }
    seq += 1;
    alId = prefix + encodeCrockfordBase32(seq);
  }
  db.run(
    `INSERT INTO al_id_counters (kind, next_seq) VALUES (?, ?)
     ON CONFLICT(kind) DO UPDATE SET next_seq = excluded.next_seq`,
    [normKind, seq + 1]
  );
  return { alId, seq };
}

// Aufgabe 359 / 376a: Vergibt einem Profil/Haus EINMALIG eine öffentliche AL-ID
// und gibt sie zurück. first-wins: existiert schon eine Zeile für diese ID, wird
// deren al_id geliefert (nie neu gezogen) — die AL-ID ist damit unveränderlich.
//
// 376a — die AL-ID ist eine feste PROFIL-ID, nicht pro Gerät: trägt schon ein
// nicht-abgespaltenes Geschwister-Gerät desselben EUDI-Profils eine al_id,
// übernimmt dieses Gerät genau diese (gleiche al_id + seq, KEINE neue Sequenz).
// So hat ein Mensch über alle verknüpften Geräte EINE AL-ID. Abgespaltene
// Profile (is_separated=1, findEudiHashForDeviceId liefert dann null) und
// Häuser (kind='space') fallen hier durch und ziehen je eine eigene AL-ID — die
// Trennung abgespaltener Profile nach außen bleibt damit erhalten.
//
// Atomar via BEGIN IMMEDIATE, damit zwei parallele Prozesse (WAL, siehe db.js)
// nicht dieselbe Sequenz ziehen. kind='space' -> Präfix "AL-H-", sonst "AL-".

// 607s: Ermittelt die kontoweite AL-ID (eine pro eudi_hash) aus dem Anker-
// Verzeichnis (al_id_account_anchor) und legt sie beim ersten Mal fest. Liefert
// { alId, seq } oder null. Steht ein Anker, gewinnt er immer — er überlebt den
// Wegfall aller App-Geräte (nur Nest übrig). Fehlt er, wird er EINMALIG gesetzt:
// kanonisch = älteste (kleinste seq) Personen-AL-ID der nicht-abgespaltenen,
// nicht-Speicher-Geräte dieses Kontos; gibt es noch keine (erstes Gerät mitten im
// Link), wird eine frische Sequenz gezogen. Annahme: der Aufrufer hält bereits
// eine Transaktion offen (assignAlIdIfAbsent: BEGIN IMMEDIATE).
function resolveAccountAlId(eudiHash) {
  if (!eudiHash) return null;
  const anchor = db.exec(`SELECT al_id, seq FROM al_id_account_anchor WHERE eudi_hash = ?`, [eudiHash]);
  if (anchor.length && anchor[0].values.length) {
    return { alId: anchor[0].values[0][0], seq: anchor[0].values[0][1] };
  }
  // Noch kein Anker → kanonische AL-ID des Kontos bestimmen. Speicher-Geräte (Nest)
  // haben keine Personen-Zeile in al_id_registry und fallen durch den JOIN raus;
  // is_storage_device=0 schließt sie zusätzlich explizit aus.
  const canon = db.exec(
    `SELECT reg.al_id, reg.seq FROM al_id_registry reg
       JOIN eudi_identity_link eil ON eil.device_id = reg.device_id
      WHERE eil.eudi_hash = ? AND eil.is_separated = 0 AND eil.is_storage_device = 0
        AND reg.kind = 'person'
      ORDER BY reg.seq ASC LIMIT 1`,
    [eudiHash]
  );
  let alId, seq;
  if (canon.length && canon[0].values.length) {
    alId = canon[0].values[0][0];
    seq = canon[0].values[0][1];
  } else {
    // 1000: über drawFreshAlId, damit auch der Anker-Pfad die Vorrat-Grenze hält
    // (Personen ab 5 Zeichen) — hier steht bewusst keine zweite Zähler-Logik.
    const fresh = drawFreshAlId('person');
    alId = fresh.alId;
    seq = fresh.seq;
  }
  db.run(
    `INSERT INTO al_id_account_anchor (eudi_hash, al_id, seq, created_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(eudi_hash) DO NOTHING`,
    [eudiHash, alId, seq, new Date().toISOString()]
  );
  // Falls parallel ein Anker entstand, gewinnt dessen Wert (re-read).
  const after = db.exec(`SELECT al_id, seq FROM al_id_account_anchor WHERE eudi_hash = ?`, [eudiHash]);
  if (after.length && after[0].values.length) {
    return { alId: after[0].values[0][0], seq: after[0].values[0][1] };
  }
  return { alId, seq };
}

function assignAlIdIfAbsent(deviceId, kind = 'person') {
  if (!deviceId) return null;
  const normKind = kind === 'space' ? 'space' : 'person';
  // 611d/607s: Ein Speicher-Gerät (Nest) bekommt NIE eine Personen-AL-ID — auch
  // nicht über den Konto-Anker. /identity/link überspringt diesen Aufruf für ein
  // Nest bereits; dieser Guard schützt zusätzlich alle übrigen Aufruf-Pfade
  // (WS-Auth, /whoami), die ohne Storage-Kontext laufen.
  if (normKind === 'person' && isStorageDeviceId(deviceId)) return null;
  let assigned = null;
  db.run('BEGIN IMMEDIATE');
  try {
    const existing = db.exec(`SELECT al_id, seq FROM al_id_registry WHERE device_id = ?`, [deviceId]);
    if (existing.length && existing[0].values.length) {
      assigned = existing[0].values[0][0];
      // 607c/607s — Rebind/Heilung statt reinem first-wins. Bei der Geräte-Kopplung
      // vergibt der WS-Handshake (user_auth) eine AL-ID, BEVOR /identity/link das
      // Gerät ans Konto hängt (376q). Das Gerät schnappt sich so eine EIGENE,
      // frische AL-ID und gilt faktisch als neues Konto. Sobald es nachweislich an
      // einem Konto (eudi_hash) hängt, auf die kontoweite Anker-AL-ID umbinden
      // (607s). So heilen auch bereits falsch verbundene Bestands-Geräte beim
      // nächsten /whoami. Der Anker ist fix gesetzt → es gibt genau EIN Ziel, kein
      // Hin-und-Her. Abgespaltene Profile (is_separated=1) fallen durch
      // findEudiHashForDeviceId raus und behalten ihre eigene AL-ID.
      if (normKind === 'person') {
        const eudiHash = findEudiHashForDeviceId(deviceId);
        if (eudiHash) {
          const anchor = resolveAccountAlId(eudiHash);
          if (anchor && anchor.alId !== assigned) {
            db.run(
              `UPDATE al_id_registry SET al_id = ?, seq = ? WHERE device_id = ?`,
              [anchor.alId, anchor.seq, deviceId]
            );
            assigned = anchor.alId;
          }
        }
      }
    } else {
      // 376a/607s: Hängt das Gerät an einem Konto (eudi_hash), erbt es die
      // kontoweite Anker-AL-ID (al_id_account_anchor) — eine pro Konto, fix,
      // überlebt den Wegfall aller App-Geräte (nur Nest übrig). Abgespaltene
      // Profile + Häuser haben keinen Anker und ziehen je eine eigene.
      let acctAlId = null;
      let acctSeq = null;
      if (normKind === 'person') {
        const eudiHash = findEudiHashForDeviceId(deviceId);
        if (eudiHash) {
          const anchor = resolveAccountAlId(eudiHash);
          if (anchor) { acctAlId = anchor.alId; acctSeq = anchor.seq; }
        }
      }
      if (acctAlId !== null) {
        db.run(
          `INSERT INTO al_id_registry (device_id, al_id, kind, seq, created_at) VALUES (?, ?, ?, ?, ?)`,
          [deviceId, acctAlId, normKind, acctSeq, new Date().toISOString()]
        );
        assigned = acctAlId;
      } else {
        const { alId, seq } = drawFreshAlId(normKind);
        db.run(
          `INSERT INTO al_id_registry (device_id, al_id, kind, seq, created_at) VALUES (?, ?, ?, ?, ?)`,
          [deviceId, alId, normKind, seq, new Date().toISOString()]
        );
        assigned = alId;
      }
    }
    db.run('COMMIT');
  } catch (err) {
    try { db.run('ROLLBACK'); } catch {}
    // Race/Unique-Kollision: die bereits geschriebene Zeile gewinnt (first-wins).
    try {
      const existing = db.exec(`SELECT al_id FROM al_id_registry WHERE device_id = ?`, [deviceId]);
      if (existing.length && existing[0].values.length) assigned = existing[0].values[0][0];
    } catch {}
  }
  return assigned;
}

// ── AL-ID wechseln (Aufgabe 997a) ───────────────────────────────────────────
// Ein Konto tauscht seine AL-ID gegen eine FRISCHE. Nötig, weil die Vergabe ein
// fortlaufender Zähler in Crockford-Base32 ist: eine Nummer kann in irgendeiner
// der 27 Sprachen übel klingen, und eine Sperrliste über alle Sprachen ist nicht
// baubar. Der Ausweg ist derselbe wie beim Wunschkennzeichen — melden und neu
// ziehen.
//
// Zwei Eigenschaften, die nicht verhandelbar sind:
//  * Die alte Nummer bleibt TOT. Der Zähler läuft nur vorwärts, die frei
//    gewordene ID wird nie wieder vergeben. Sonst könnten zwei Leute einen
//    Wechsel verabreden und eine Wunsch-ID weiterreichen — Aras will keinen
//    Handel mit AL-IDs.
//  * Es gibt KEINE Zuordnung alt→neu (Grundsatz S2). Der Anker wird
//    überschrieben, kein Umzugs-Verzeichnis, keine Historie. Wer die alte ID
//    notiert hat, findet den Menschen darüber nicht mehr — das ist der Sinn.
const AL_ID_CHANGE_COOLDOWN_MS = 24 * 60 * 60 * 1000;

// Tauscht die AL-ID des Kontos, an dem `deviceId` hängt — gegen eine frische aus
// dem Zähler (nur `deviceId`), gegen eine selbst ausgesuchte (`wish`, 1001b) oder
// gegen die, die ein Gutschein mitbringt (`voucher`, 1042a). `wish` und `voucher`
// schließen einander aus; ist beides gesetzt, gewinnt der Gutschein (er entscheidet
// die AL-ID selbst, ein zusätzlicher Wunsch wäre dabei bedeutungslos).
//
// Alle drei Wege laufen bewusst durch DIESELBE Funktion: Sperrfrist, Anker-Schwenk
// und das Nachziehen aller Konto-Geräte sind Wort für Wort dasselbe, und ein
// zweiter Schreibweg würde irgendwann davon abweichen. Verschieden ist nur, WOHER
// die neue Nummer kommt — und welche Prüfungen dabei gelten.
//
// Liefert { alId, changedAt } oder { error, nextAt? }:
//   'storage_device'  — Speicher-Gerät (Nest) hat nie eine Personen-AL-ID
//                       (gleicher Ausschluss wie in assignAlIdIfAbsent).
//   'no_al_id'        — es gibt gar nichts zu wechseln.
//   'too_soon'        — Sperrfrist (Aras 960m): ein Wechsel je 24 h, server-seitig
//                       durchgesetzt. `nextAt` = ms-Epoch, ab wann es wieder geht.
//                       Beim Gutschein gibt es diesen Fall nicht (siehe unten).
//   'change_failed'   — Schreibfehler, alter Stand bleibt (Rollback).
//   'taken'           — in vereinheitlichter Form schon vergeben (Wunsch + Gutschein).
//   'blocked'         — Schimpfwort-Liste (Wunsch: beide Listen, 1001a).
// Nur beim Wunsch:
//   'not_adult'       — erst ab FSK 18, server-autoritativ aus user_auth geprüft.
//   'invalid'         — Zeichen, die keine AL-ID haben kann.
//   'too_short'       — unter fünf Zeichen (Vorrat, nur von uns vergeben).
//   'too_long'        — über AL_ID_WISH_MAX_LEN.
// Nur beim Gutschein:
//   'unknown_voucher' — diesen Code gibt es nicht (auch: Code unlesbar).
//   'voucher_used'    — schon eingelöst, ein Gutschein gilt genau einmal.
//
// Geltungsbereich: hängt das Gerät an einem Konto (eudi_hash, nicht abgespalten),
// schwenkt der Konto-Anker UND jede Personen-Zeile der verknüpften Geräte — alle
// Geräte des Menschen tragen danach dieselbe neue AL-ID. Ein abgespaltenes
// Profil (is_separated=1) hat keinen Anker; dort schwenkt nur seine eigene Zeile.
// Verwaiste Zeilen abgekoppelter Alt-Geräte bleiben bewusst liegen: sie gehören
// nicht mehr zum Konto und dürfen die neue ID nicht mitbekommen.
function changeAlIdForAccount(deviceId, wish = null, voucher = null) {
  if (!db || !deviceId) return { error: 'no_al_id' };
  if (isStorageDeviceId(deviceId)) return { error: 'storage_device' };
  // Wechseln setzt voraus, dass es etwas zu wechseln GIBT. Bewusst kein Anlegen
  // hier: sonst wäre dieser Endpunkt ein zweiter Vergabe-Weg, über den sich mit
  // frisch erzeugten Schlüsseln beliebig viele Nummern aus dem Zähler ziehen
  // ließen. Angelegt wird eine AL-ID nur auf den bekannten Wegen (WS-Login,
  // /whoami, /identity/link).
  const own = db.exec(
    `SELECT 1 FROM al_id_registry WHERE device_id = ? AND kind = 'person' LIMIT 1`,
    [deviceId]
  );
  if (!own.length || !own[0].values.length) return { error: 'no_al_id' };

  // Gutschein (1042a): der Code entscheidet, WELCHE AL-ID es wird — der Aufrufer
  // sucht nichts aus. Hier steht nur die Form-Prüfung; nachgeschlagen und
  // entwertet wird INNERHALB der Transaktion, sonst löste ein zweiter Aufruf im
  // selben Moment denselben Gutschein ein zweites Mal ein.
  let voucherCode = null;
  if (voucher !== null) {
    voucherCode = canonVoucherCode(voucher);
    // Unlesbarer Code und unbekannter Code sind derselbe Satz nach außen: „diesen
    // Gutschein gibt es nicht". Wer rät, soll aus der Antwort nicht ablesen
    // können, ob er wenigstens die richtige Form getroffen hat.
    if (!voucherCode) return { error: 'unknown_voucher' };
  }

  // Wunsch: die Prüfungen, die es nur beim Aussuchen gibt. Alle VOR der
  // Transaktion, damit ein abgelehnter Wunsch die Sperrfrist nicht verbraucht —
  // wer sich vertippt, soll es gleich noch einmal versuchen dürfen.
  let wishAlId = null;
  if (wish !== null && !voucherCode) {
    // FSK 18 wird HIER entschieden, aus user_auth (getAccountFsk) — nie aus dem
    // Aufruf. Das ist die einzige Stelle, die Kinder und Jugendliche von
    // Wunsch-AL-IDs fernhält; stünde die Prüfung in der App, wäre sie keine.
    if (getAccountFsk(deviceId) < 18) return { error: 'not_adult' };
    const norm = normalizeWishAlId(wish);
    if (norm.error) return { error: norm.error };
    wishAlId = 'AL-' + norm.core;
    // Beide Sperrlisten, in vereinheitlichter Form (1001a). Verboten und
    // reserviert kommen als EIN Grund zurück: welche der beiden Listen greift,
    // geht den Fragenden nichts an.
    if (alIdWordBlock(wishAlId)) return { error: 'blocked' };
  }

  // Bindung ans Konto heilen, bevor geschwenkt wird — trägt das Gerät noch eine
  // eigene statt der Konto-AL-ID (607s-Rebind), zieht assignAlIdIfAbsent sie
  // zuerst auf den Anker. Öffnet eine eigene Transaktion, muss also VOR dem
  // BEGIN IMMEDIATE hier laufen.
  assignAlIdIfAbsent(deviceId, 'person');

  const eudiHash = findEudiHashForDeviceId(deviceId);
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  let result = { error: 'change_failed' };
  db.run('BEGIN IMMEDIATE');
  try {
    // Sperrfrist INNERHALB der Transaktion lesen, sonst kommen zwei parallele
    // Anfragen beide durch und ziehen zwei Nummern.
    const guardRows = eudiHash
      ? db.exec(`SELECT changed_at FROM al_id_account_anchor WHERE eudi_hash = ?`, [eudiHash])
      : db.exec(`SELECT changed_at FROM al_id_registry WHERE device_id = ? AND kind = 'person'`, [deviceId]);
    const lastRaw = (guardRows.length && guardRows[0].values.length) ? guardRows[0].values[0][0] : null;
    const lastMs = lastRaw ? new Date(lastRaw).getTime() : NaN;
    // Der Gutschein sticht die Sperrfrist: wer einen hat, soll ihn einlösen können,
    // ohne auf den nächsten Tag zu warten. Der Grund der Frist trifft hier auch
    // nicht zu — sie bremst das Herumspielen mit dem Zähler, und ein Gutschein
    // zieht keine Nummer aus dem Zähler, sondern bringt seine eigene mit. Nach
    // ihm läuft die Frist trotzdem wieder an (changed_at wird unten gesetzt):
    // eingelöst IST gewechselt.
    if (!voucherCode && Number.isFinite(lastMs) && now - lastMs < AL_ID_CHANGE_COOLDOWN_MS) {
      db.run('ROLLBACK');
      return { error: 'too_soon', nextAt: lastMs + AL_ID_CHANGE_COOLDOWN_MS };
    }

    let alId;
    let seq;
    if (voucherCode) {
      const vRows = db.exec(
        `SELECT al_id, redeemed_at FROM al_id_vouchers WHERE code = ?`, [voucherCode]);
      if (!vRows.length || !vRows[0].values.length) { db.run('ROLLBACK'); return { error: 'unknown_voucher' }; }
      const [voucherAlId, redeemedAt] = vRows[0].values[0];
      // Einmalig. Zwei Anfragen im selben Moment kommen hier nicht beide durch:
      // BEGIN IMMEDIATE hält den Schreib-Riegel über die ganze Transaktion, die
      // zweite liest erst NACH dem Festschreiben der ersten — und sieht dann das
      // gesetzte redeemed_at.
      if (redeemedAt) { db.run('ROLLBACK'); return { error: 'voucher_used' }; }
      // Die Schimpfwort-Liste sticht der Gutschein NIE (Aras). Geprüft wird sie
      // hier ein zweites Mal, obwohl das Anlegen sie schon abweist: die Liste
      // wächst, und ein alter Gutschein darf durch ein neu aufgenommenes Wort
      // nicht hindurchrutschen. Die reservierte Liste gilt hier bewusst NICHT —
      // genau dafür ist sie da (nicht frei wählbar, aber von uns vergebbar).
      if (alIdWordBlock(voucherAlId) === 'blocked') { db.run('ROLLBACK'); return { error: 'blocked' }; }
      // Inzwischen vergeben? Der Gutschein sticht die Fünf-Zeichen-Grenze und die
      // reservierte Liste, aber nicht die Einmaligkeit einer AL-ID — zwei Menschen
      // mit derselben ID darf es nie geben. Offene Gutscheine zählen HIER nicht
      // mit (`ignoreVouchers`): ein Versprechen ist kein Besitz, und der Einlöser
      // ist der, dem versprochen wurde.
      if (isAlIdTaken(voucherAlId, { ignoreVouchers: true })) { db.run('ROLLBACK'); return { error: 'taken' }; }
      alId = voucherAlId;
      // seq = 0 wie beim Wunsch: nicht aus dem Zähler.
      seq = 0;
      // Verbraucht — im SELBEN Zug wie der Schwenk. Ein eigener Schreibvorgang
      // danach könnte dazwischen abbrechen und den Gutschein wiederverwendbar
      // zurücklassen.
      db.run(
        `UPDATE al_id_vouchers SET redeemed_at = ? WHERE code = ? AND redeemed_at IS NULL`,
        [nowIso, voucherCode]
      );
    } else if (wishAlId) {
      // Frei? Die Frage muss INNERHALB der Transaktion stehen: zwei Menschen, die
      // im selben Moment dieselbe AL-ID wollen, kämen sonst beide durch und
      // trügen danach dieselbe Nummer. isAlIdTaken vergleicht in
      // vereinheitlichter Form (AL-LOL und AL-101 sind dieselbe ID) und deckt
      // beide Verzeichnisse ab — auch die eigene aktuelle AL-ID zählt als
      // vergeben, ein Wunsch auf die eigene Nummer ändert also nichts.
      if (isAlIdTaken(wishAlId)) { db.run('ROLLBACK'); return { error: 'taken' }; }
      alId = wishAlId;
      // seq = 0 heißt „nicht aus dem Zähler". Die Spalte ist NOT NULL und dient
      // nur dazu, die älteste AL-ID eines Kontos zu finden (resolveAccountAlId);
      // eine ausgesuchte hat keine Sequenz und ist immer die aktuelle.
      seq = 0;
      // Der Zähler braucht hier NICHTS zu lernen: er fragt bei jedem Zug selbst
      // „schon belegt?" (drawFreshAlId → isAlIdTaken) und findet die Wunsch-ID in
      // al_id_registry bzw. am Anker — in derselben vereinheitlichten Form.
    } else {
      // Frische Sequenz ziehen. Der Zähler bleibt die einzige Quelle — er
      // überspringt dabei belegte und gesperrte Nummern und beginnt frühestens
      // bei der ersten fünfstelligen (Vorrat, 1000): auch eine gewechselte AL-ID
      // greift nie in den Vorrat, sonst käme man über den Wechsel doch an eine
      // kurze Nummer.
      ({ alId, seq } = drawFreshAlId('person'));
    }

    if (eudiHash) {
      // Der Anker führt — er überlebt den Wegfall aller App-Geräte (607s) und
      // ist damit die Stelle, an der die Konto-AL-ID wirklich hängt.
      db.run(
        `INSERT INTO al_id_account_anchor (eudi_hash, al_id, seq, created_at, changed_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(eudi_hash) DO UPDATE SET
           al_id = excluded.al_id, seq = excluded.seq, changed_at = excluded.changed_at`,
        [eudiHash, alId, seq, nowIso, nowIso]
      );
      db.run(
        `UPDATE al_id_registry SET al_id = ?, seq = ?, changed_at = ?
          WHERE kind = 'person' AND device_id IN (
            SELECT device_id FROM eudi_identity_link
             WHERE eudi_hash = ? AND is_separated = 0 AND is_storage_device = 0
          )`,
        [alId, seq, nowIso, eudiHash]
      );
    } else {
      db.run(
        `UPDATE al_id_registry SET al_id = ?, seq = ?, changed_at = ?
          WHERE device_id = ? AND kind = 'person'`,
        [alId, seq, nowIso, deviceId]
      );
    }
    db.run('COMMIT');
    result = { alId, changedAt: nowIso };
  } catch (err) {
    try { db.run('ROLLBACK'); } catch {}
    console.error('[al-id] Wechsel fehlgeschlagen:', err?.message || err);
    result = { error: 'change_failed' };
  }
  // 1042f: Heißt ein verwaltetes Kind auf einmal anders, erfahren es seine
  // Verwalter — bei JEDER ausdrücklichen Änderung, egal über welchen Weg.
  //
  // Warum HIER und nicht in den drei Endpunkten: die Regel hängt an der Sache,
  // nicht am Weg. Diese Funktion IST die Definition von „ausdrückliche AL-ID-
  // Änderung" — Wechsel (997a), Wunsch (1001b) und Gutschein (1042a) laufen alle
  // durch sie, und ein künftiger vierter Weg tut es auch. Hinge die Meldung an
  // den Endpunkten, fiele er still durch. Genau das war der Fall beim Wunsch: er
  // ist an FSK 18 gebunden, und FSK ist in der Testphase Selbstauskunft — ein
  // Kind-Konto konnte sich selbst hochsetzen und daran vorbeiziehen.
  //
  // Umgekehrt meldet die technische Heilung bewusst NICHT: Konto-Anker-Rebind und
  // Geräte-Kopplung laufen über assignAlIdIfAbsent, nicht hier. Dort entscheidet
  // niemand etwas, es zieht nur eine Geräte-Zeile auf die AL-ID nach, die der
  // Verwalter längst kennt.
  //
  // Dasselbe gilt für die Meldung an die EIGENEN Geräte des Menschen
  // (notifyAlIdChanged): sie stand bis 1042f dreimal in den Endpunkten. Nach
  // demselben Argument gehört sie hierher — sonst erreichte ein künftiger vierter
  // Weg zwar die Verwalter, aber nicht die Geschwister-Geräte. Beide Meldungen
  // hängen jetzt an der Änderung, nicht am Weg.
  //
  // Nur bei Erfolg, und NACH der Transaktion: die Änderung ist festgeschrieben,
  // eine misslungene Meldung darf sie nicht kippen (beide Funktionen schlucken
  // darum selbst alles).
  if (result.alId) {
    notifyAlIdChanged(deviceId, result.alId);
    notifyGuardiansOfAlIdChange(deviceId, result.alId);
  }
  return result;
}

// Die anderen Geräte desselben Kontos tragen ab sofort dieselbe neue AL-ID. Sind
// sie online, sagen wir es ihnen sofort — sonst sähen sie bis zum nächsten
// /whoami die alte. Reine Zustands-Meldung, kein Inhalt. Wechsel (997a) und
// Wunsch (1001b) benutzen dieselbe Meldung; sie sieht von außen gleich aus, weil
// sie dasselbe bedeutet: „deine AL-ID ist jetzt diese".
function notifyAlIdChanged(deviceId, alId) {
  try {
    const eudiHash = findEudiHashForDeviceId(deviceId);
    if (!eudiHash) return;
    const notice = JSON.stringify({ type: 'al_id_changed', al_id: alId });
    const linked = db.exec(
      `SELECT device_id FROM eudi_identity_link
        WHERE eudi_hash = ? AND is_separated = 0 AND is_storage_device = 0 AND device_id != ?`,
      [eudiHash, deviceId]
    );
    if (!linked.length) return;
    for (const [id] of linked[0].values) {
      const sockets = onlineUsers.get(id);
      if (!sockets) continue;
      for (const ws of sockets) {
        if (ws.readyState === 1) { try { ws.send(notice); } catch {} }
      }
    }
  } catch {}
}

// 1042a/1042f: Ändert ein KIND seine AL-ID, erfahren es seine Verwalter — über
// denselben Weg, auf dem sie heute schon Profil-Änderungen des Kindes erreichen
// (`child_profile_self_edit`, 2.1.11). Grund: Die AL-ID ist der Ersatz-Anzeigename;
// heißt das Kind auf einmal anders, muss der Verwalter das mitbekommen.
//
// Aufgerufen wird das an EINER Stelle — am Ende von changeAlIdForAccount, also
// bei jeder ausdrücklichen Änderung (Wechsel, Wunsch, Gutschein und was noch
// dazukommt). Die Begründung für diesen Ort steht dort.
//
// Bewusst dieselbe Nachricht statt einer neuen Sorte: der Empfangs-Weg beim
// Verwalter (alle seine Geräte, live oder Weck-Ruf) ist gebaut und geprüft, und
// eine zweite Sorte für dieselbe Aussage liefe irgendwann davon weg.
//
// Kein Kind-Konto (kein Verwalter eingetragen) → nichts zu tun. Der Aufruf ist
// still: eine misslungene Benachrichtigung darf die Änderung nicht kippen, sie
// ist schon festgeschrieben.
function notifyGuardiansOfAlIdChange(deviceId, alId) {
  try {
    if (!db || !deviceId) return;
    // Verwalter KONTOWEIT suchen, nicht nur in der Zeile des auslösenden Geräts.
    // Die Verwalter-Beziehung ist ein Merkmal des MENSCHEN (eudi_hash), nicht des
    // einzelnen Geräts — genauso wie die FSK (siehe propagateGuardianToNewDevice
    // und getAccountFsk). Ein Zweitgerät, dessen user_auth-Zeile den Verwalter
    // (noch) nicht trägt, ändert nichts daran, dass das KONTO verwaltet ist.
    // Ohne diese Sicht fiele eine Änderung von genau diesem Gerät still durch —
    // und das ist kein Randfall: `/child-link` zieht den Verwalter NICHT auf schon
    // vorhandene Geschwister-Geräte nach, nur `/identity/link` propagiert ihn auf
    // NEUE. Wer sein zweites Gerät koppelt, BEVOR ein Verwalter dazukommt, hat
    // genau diese Lage.
    const eudiHash = findEudiHashForDeviceId(deviceId);
    // Die FSK kommt aus DERSELBEN Abfrage (kontoweites Maximum, wie getAccountFsk)
    // statt aus einem zweiten Aufruf: ein zusätzlicher Datenbank-Zugriff wäre eine
    // zweite Stelle, an der diese Meldung scheitern kann — und dann bekäme KEIN
    // Verwalter etwas, obwohl es nur um ein Zusatzfeld ginge.
    const rows = eudiHash
      ? db.exec(
          `SELECT ua.guardian_1, ua.guardian_2, ua.fsk_stufe
             FROM eudi_identity_link eil
             JOIN user_auth ua ON ua.device_id = eil.device_id
            WHERE eil.eudi_hash = ? AND eil.is_separated = 0 AND eil.is_storage_device = 0
              AND (ua.guardian_1 IS NOT NULL OR ua.guardian_2 IS NOT NULL)`,
          [eudiHash])
      : db.exec(`SELECT guardian_1, guardian_2, fsk_stufe FROM user_auth WHERE device_id = ?`, [deviceId]);
    if (!rows.length || !rows[0].values.length) return;
    const guardians = new Set();
    let fsk = 0;
    for (const [g1, g2, stufe] of rows[0].values) {
      if (g1) guardians.add(g1);
      if (g2) guardians.add(g2);
      if (typeof stufe === 'number' && stufe > fsk) fsk = stufe;
    }
    if (!guardians.size) return;
    const payload = JSON.stringify({
      type: 'child_profile_self_edit',
      child_id: deviceId,
      profile: { alId },
      fsk_stufe: fsk,
    });
    // Zusammengefasst wird auf der Ebene der ZIEL-GERÄTE, nicht der Verwalter-IDs.
    // Ein Verwalter kann mit MEHREREN seiner Geräte-IDs eingetragen sein (`/child-link`
    // prüft nur, ob die ID schon steht — nicht, ob sie demselben Menschen gehört wie
    // die andere), und pushToGuardianDevices fächert jede davon auf denselben
    // Geräte-Verbund auf. Auf Verwalter-IDs zusammengefasst bekäme dieser Mensch
    // die Meldung dann doppelt.
    const ziele = new Set();
    for (const parentId of guardians) {
      for (const id of getLinkedDeviceIds(parentId)) ziele.add(id);
    }
    for (const id of ziele) {
      const sockets = onlineUsers.get(id);
      let delivered = false;
      if (sockets) {
        for (const ws of sockets) { if (ws.readyState === 1) { try { ws.send(payload); delivered = true; } catch {} } }
      }
      // Offline → nur der inhaltsfreie Weck-Ruf, kein Server-Puffer (eiserne Regel).
      // Damit gilt: ist der Verwalter gerade nirgends erreichbar, ist DIESER Hinweis
      // weg — anders als bei den Verwalter→Kind-Zustellungen gibt es hier keinen
      // Absender, der ihn wiederholen könnte (die Meldung entsteht im Server).
      // Die ANZEIGE heilt trotzdem: die Kind-AL-ID kommt aus `linked_children` und
      // zieht beim nächsten Anmelden nach. Nur der Hinweis ist einmalig.
      if (!delivered) wakeupTargetDevices(id);
    }
  } catch {}
}

// 379a: storePending und der (bereits ungenutzte) deliverToInbox sind entfallen.
// Es gibt keinen Server-Puffer mehr — jede Inbox-Zustellung läuft live über
// deliverLiveOnly; ist das Ziel offline, weckt der Aufrufer es per
// wakeupTargetDevices und der Sender wiederholt beim nächsten Treffen.

// 371d / 379a: Live-only-Zustellung für Inbox-Envelopes (Kontakt-Envelopes wie
// sym_pairing/contact_request/contact_share/contact_removed und seit 379a auch
// alle übrigen Inbox-Inhalte) — erst direkte Sockets der Ziel-ID, dann
// Multi-Device-Fallback, KEIN Puffer. Harte Regel (Aregoland.md): Server ist
// Vermittler, nie Speicher. Bei offline-Empfänger wiederholt der Sender selbst
// (Client-Outbox + Presence-Weckruf, siehe 371c). buffered ist immer false.
function deliverLiveOnly(targetDeviceId, raw) {
  const text = typeof raw === 'string' ? raw : raw.toString();
  let delivered = 0;
  const direct = onlineUsers.get(targetDeviceId);
  if (direct && direct.size > 0) {
    for (const s of direct) {
      if (s.readyState === 1) {
        try { s.send(text); delivered++; } catch { /* ignore */ }
      }
    }
  }
  if (delivered > 0) {
    return { delivered: true, buffered: false, viaFallback: false };
  }
  const fallback = getOnlineLinkedFallbackSockets(targetDeviceId);
  if (fallback) {
    for (const s of fallback.sockets) {
      if (s.readyState === 1) {
        try { s.send(text); delivered++; } catch { /* ignore */ }
      }
    }
    if (delivered > 0) {
      return { delivered: true, buffered: false, viaFallback: true };
    }
  }
  return { delivered: false, buffered: false, viaFallback: false };
}

// 372: Server-seitiger Weck-Ruf — Ersatz für den abgeschafften 24-h-Inbox-Puffer
// auf den reinen Relay-Kanälen (Buchungs-/Abwesenheits-Relay, child_action_*,
// stranger_request). Greift die Live-Zustellung NICHT (Ziel offline), schickt
// dieser Aufruf nur ein inhaltsfreies Wecksignal ({_t:'wakeup'}) an die
// registrierten Geräte des Ziels — KEIN Inhalt, kein Absendername (P2P-Prinzip
// 350a). Der eigentliche Catch-up läuft sender-/pull-seitig: Buchungs-/Abwesen-
// heits-Pull beim Haus-Öffnen (request_sync), erneutes Senden der Kind-Bridge
// beim nächsten Versuch. Das Wecksignal bringt nur die App des Ziels schneller
// online. Pro Ziel auf 1/60 s gedrosselt — ein Reconnect holt ohnehin alles
// Anstehende nach, und das hält die FCM/WebPush-Endpoints locker. Fire-and-
// forget: die Pushes laufen asynchron, der Aufrufer wartet nicht.
const lastWakeupByTarget = new Map();
function wakeupTargetDevices(targetDeviceId) {
  if (!targetDeviceId) return;
  const now = Date.now();
  const last = lastWakeupByTarget.get(targetDeviceId) ?? 0;
  if (now - last < 60_000) return;
  lastWakeupByTarget.set(targetDeviceId, now);
  let rows;
  try {
    rows = db.exec(`SELECT token, provider FROM push_tokens WHERE device_id = ?`, [targetDeviceId]);
  } catch { return; }
  if (!rows.length || !rows[0].values.length) return;
  for (const [token, provider] of rows[0].values) {
    (async () => {
      try {
        if (provider === 'fcm') {
          // 876: Totes FCM-Token (404 UNREGISTERED — App weg / Gerät zurückgesetzt)
          // sofort abräumen, wie beim Web-Push. Sonst weckt der Server jahrelang
          // eine Identität, die es auf keinem Gerät mehr gibt.
          const r = await sendFcmWakeup(token);
          if (r?.gone) db.run(`DELETE FROM push_tokens WHERE device_id = ? AND token = ?`, [targetDeviceId, token]);
        } else if (provider === 'webpush' && vapidKeys) {
          const r = await sendWebPush(JSON.parse(token), { _t: 'wakeup' }, vapidKeys);
          // Erloschenes Abo (404/410) sofort entfernen — hält die Tabelle sauber.
          if (r.gone) db.run(`DELETE FROM push_tokens WHERE device_id = ? AND token = ?`, [targetDeviceId, token]);
        }
      } catch { /* best-effort — Token evtl. ungültig, Cleanup erledigt das */ }
    })();
  }
}

// Text-JSON-Bodies. Standard-Limit 8 KiB; Endpoints mit legitim großen Bodies
// (Voll-Sync SPACE_SYNC_MAX_BODY_BYTES, Kanal-Rechte-Push
// CHANNEL_ACL_MAX_BODY_BYTES) geben ihr eigenes maxBytes mit.
// Gezählt wird in BYTES (wie nginx' client_max_body_size davor), nicht in
// String-Zeichen — und gesammelt als Buffer mit EINER End-Dekodierung, damit
// ein Multi-Byte-UTF-8-Zeichen an einer Chunk-Grenze nicht zerrissen wird.
//
// Bei Überschreitung wird SOFORT abgebrochen statt weiterzupuffern: Stream
// pausieren, reject, und die Verbindung im nächsten Macrotask kappen. Das
// destroy läuft bewusst per setImmediate NACH dem reject: der catch des
// Endpoint-Handlers (Microtask) kann so noch eine 413-Antwort auf den noch
// offenen Socket schreiben, erst danach fällt die Verbindung — ein 50-MB-Body
// wird also weder zu Ende gelesen noch komplett gepuffert (max. Limit + 1 Chunk).
//
// WICHTIG: Der Handler MUSS diese 413-Antwort mit `Connection: close` senden.
// Der Abbruch kappt den Socket, WÄHREND die Gegenseite den Rest des Bodies noch
// hochlädt — einen Socket mit ungelesenen Eingangsdaten schließt der Kernel per
// TCP-RST, nicht per sauberem FIN. Ohne `Connection: close` hält der HTTP-Client
// (undici/fetch) den Socket für keep-alive-wiederverwendbar und legt ihn in
// seinen Pool zurück; das RST schlägt dann sporadisch als ECONNRESET auf der
// NÄCHSTEN, völlig gesunden Anfrage desselben Aufrufers durch (undici meldet
// „fetch failed"). Genau das riss das Kanal-Rechte-Gate rot (Deploy-Fehler #55):
// die legitime 50-KB-Publish-Anfrage direkt nach einem 413 fiel ~1 von 6000 mit
// ECONNRESET aus. `Connection: close` zwingt den Client, den Socket nach der
// Antwort auszumustern — das folgende RST/FIN ist dann erwartet und harmlos.
function readBody(req, maxBytes = 8192) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let tooLarge = false;
    req.on('data', (c) => {
      if (tooLarge) return;
      total += c.length;
      if (total > maxBytes) {
        tooLarge = true;
        req.pause();
        const err = new Error('too large');
        err.code = 'body_too_large';
        err.receivedBytes = total;
        err.maxBytes = maxBytes;
        reject(err);
        setImmediate(() => req.destroy());
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => { if (!tooLarge) resolve(Buffer.concat(chunks).toString('utf8')); });
    req.on('error', (e) => { if (!tooLarge) reject(e); });
  });
}

// Body-Limit der Voll-Sync-Leitung POST /space-sync. Neben dem Kanal-Rechte-
// Push (CHANNEL_ACL_MAX_BODY_BYTES, unten) der einzige readBody-Endpoint mit
// legitim großen Bodies; alle anderen bleiben bei 8 KiB.
// Gemessene Alltagswerte (Aufgabe 814): Haus-Voll-Sync mit Icon/Emojis
// ~124 KB Klartext → ~200 KB nach E2E-Envelope; ein 256-KiB-Chunk des
// Haus-Wolke-Relays (space-cloud-relay.ts, base64 + Envelope) → ~470 KB.
// 1 MiB trägt beides mit gut 2× Puffer, ohne ein Scheunentor zu öffnen.
//
// Dies ist die MASSGEBLICHE Grenze. nginx davor steht BEWUSST etwas höher
// (client_max_body_size 2m auf location /space-sync, deploy/nginx/snippets/
// aregoland-api-locations.conf) — als grober äußerer Wall, NICHT deckungsgleich:
// läge nginx auf demselben 1 MiB, wiese es einen knapp zu großen Body VOR Node
// ab, und Nodes detaillierter Ablehnungs-Log (Grund + Größe, Schritt B von 815)
// + die JSON-413-Antwort feuerten in Produktion nie. Mit dem höheren Wall
// ERREICHT ein 1–2m-Body Node, wird hier geloggt + als `body_too_large`
// beantwortet, und der readBody-Abbruch kappt ihn bei 1 MiB + 1 Chunk (nichts
// geht an den Fan-Out — Node weist vor der Zustellung ab). >2m fängt nginx ab,
// bevor überhaupt gepuffert wird. Wer diese Grenze ändert, hält den nginx-Wall
// darüber.
const SPACE_SYNC_MAX_BODY_BYTES = 1_048_576;

// 857: Rate-Limit-Grenze für POST /space-sync — max Anfragen pro 60 s je
// bewiesener Aufrufer-Identität (spaceSyncRateLimit). Bewusst weit höher als die
// 10-30/min der Einzel-Endpoints, weil /space-sync ein Fan-Out ist: eine
// Gründer-Aktion = eine Anfrage PRO Empfänger (`broadcastToSpace` über alle
// Mitglieder in einem Rutsch). Gemessen an der Client-Mechanik ist die typische
// Burst-Größe = Haus-Größe × wenige gleichzeitige Aktionen (Rollen-Sync +
// Wolke-Index + Antworten auf eingehende `space_sync_request` beim Online-Gehen).
// 600/min deckt komfortabel: ein 25er-Haus mit 24 Voll-Runden/min, ein 100er mit
// 6 Runden/min, ein 300er mit 2 Runden/min. Ein noch größeres Haus, das die
// Grenze in einem Burst überschreitet, bekommt anmutig 429 (`sendSpaceSync`
// liefert `{ok:false, reason:'rejected'}`) — der Sync geht NICHT verloren, er
// wird über die Meta-WS-Versions-Probe beim nächsten Haus-Öffnen nachgeholt
// (Card 6.23). Für einen Fluter ist 600/min (10/s) die Decke statt unbegrenzt;
// die eigentliche RAM-Grenze ist die Fan-Out-Backpressure unten, nicht diese
// Zahl. Der Check läuft VOR dem Body-Lesen: eine geratelimitete Anfrage darf den
// 1-MiB-Body gar nicht erst puffern (dieselbe Haltung wie der Token-Check).
// Env-übersteuerbar (Test setzt eine kleine Zahl, um die Grenze deterministisch
// zu treffen — Muster wie MAX_SPACE_CALL_PARTICIPANTS_SFU).
const SPACE_SYNC_RATE_LIMIT_PER_MIN = Number(process.env.SPACE_SYNC_RATE_LIMIT_PER_MIN) || 600;

// 857: Fan-Out-Backpressure für POST /space-sync. Vor jedem `ws.send(msg)` an
// einen Ziel-Socket ODER einen Haus-weiten Knoten wird `bufferedAmount` geprüft:
// staut sich in der Sende-Warteschlange dieses Sockets schon mehr als diese
// Grenze (langsamer/hängender Empfänger), wird der Frame für ihn VERWORFEN statt
// weiter in den Server-RAM gepuffert — der Voll-Sync ist best-effort und heilt
// über die Versions-Probe selbst (der Empfänger fordert beim nächsten Treffer neu
// an). So bindet ein einzelner lahmer Empfänger nie mehr als ~diese Grenze an
// Server-Speicher, egal wie schnell der Sender feuert. 8 MiB = Platz für einige
// echte Sync-Frames (real ~200-470 KB, max 1 MiB) bei einem kurz beschäftigten,
// gesunden Socket, aber harte Decke gegen Weglaufen. Der Frame
// wird verworfen, NICHT der Socket gekappt: der Rest des Empfängers (Chat,
// Presence) bleibt lebendig, und die WS-eigene Ping-/Timeout-Logik räumt einen
// wirklich toten Socket ohnehin ab. Env-übersteuerbar für den Test (kleiner Wert,
// damit ein pausierter Ziel-Socket die Grenze deterministisch reißt).
const SPACE_SYNC_SOCKET_BUFFER_LIMIT = Number(process.env.SPACE_SYNC_SOCKET_BUFFER_LIMIT) || 8 * 1024 * 1024; // 8 MiB

// Body-Limit des Kanal-Rechte-Pushs POST /space-channel-acl. Der Gründer
// publiziert dort die KOMPLETTE Lese-Allowlist des Hauses in einem Stück:
// je beschränktem Kanal alle Leser-IDs, plus Call-Beitritts- und Call-
// Moderatoren-Liste (alle Mitglieder). Ein Leser-Eintrag ist eine Geräte-ID
// (`AC-…`, ~35 B im JSON) — Kanäle × Mitglieder wächst also schnell: ein Haus
// mit 60 Mitgliedern und 8 beschränkten Kanälen liegt bei ~11 KB und riss das
// pauschale 8-KiB-Limit; der Server selbst akzeptiert bis 5000 Leser PRO
// Kanal (weit über 8 KiB). 1 MiB trägt ~30 000 Leser-Einträge (z.B. 5000
// Mitglieder × 5 Listen) — dieselbe Größenklasse wie der Voll-Sync, und die
// nginx-Location hält denselben 2m-Wall darüber (Wall > Node-Limit, Begründung
// bei SPACE_SYNC_MAX_BODY_BYTES).
//
// Gilt NUR für Aufrufer mit gültigem `x-session-token` (per signiertem WS-Auth
// ausgestellt, wie /space-sync): die Gründer-Signatur, die den Push autorisiert,
// steckt IM Body — vor dem Lesen ist der Aufrufer also anonym, und ohne Token
// bleibt darum das 8-KiB-Standardlimit. Ehrliche Einordnung: das ist eine
// HÜRDE plus Zurechenbarkeit (der Token hängt an einer live bewiesenen
// Identität), kein harter DoS-Wall — eine selbst-zertifizierende Wegwerf-
// Identität bekommt per WS-Handshake auch einen Token (Gleichstand mit dem
// /space-sync-Pfad, dieselbe Haltung). Der Token ist bewusst optional
// (Alt-Clients senden keinen und behalten für kleine Listen exakt das alte
// Verhalten); die Autorisierung des Pushs selbst bleibt allein die Gründer-
// Signatur im Body.
const CHANNEL_ACL_MAX_BODY_BYTES = 1_048_576;

// 1224d: Binäre Upload-Bodies (Datei-Brei) brauchen einen größeren Buffer als
// readBody (8 KB Text-JSON). Cap auf 1 GiB — die Wolke ist kein Backup-Pfad.
function readBodyBuffer(req, maxBytes = 1_073_741_824) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (c) => {
      total += c.length;
      if (total > maxBytes) {
        reject(new Error('too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

// ── ICS-Builder (RFC 5545) ─────────────────────────────────────────────────
// Aufgabe 1161: minimaler iCalendar-Generator für den externen CalDAV-Feed.
// Kein Dritt-Lib — VCALENDAR/VEVENT als Strings, Text-Escaping nach
// 3.3.11 (Komma/Semikolon/Backslash/Newline) und Line-Folding nach 3.1 (75
// Oktett-Zeilen → Fortsetzung mit CRLF + Space, nie mitten in einer
// Mehr-Oktett-Sequenz). UID = post_id@aregoland, DTSTART/DTEND als
// Floating-Time OHNE Z-Suffix (RFC 5545 3.3.5 FORM #1) wenn Uhrzeit
// vorhanden, sonst Ganztag (VALUE=DATE). RRULE wird wörtlich übernommen,
// falls vorhanden (Zeilenumbrüche/Doppel-Präfix werden gesäubert) — der
// Client hat sie bereits in RFC-5545-Form aufgebaut (Aregoland-RRULE-Lib,
// siehe 5.5).
function escapeIcsText(value) {
  return String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n|\r|\n/g, '\\n');
}

function foldIcsLine(line) {
  // Erste Zeile: max 75 Oktette. Folgezeilen: max 74 Oktette + führendes Space.
  // Wir falten an Zeichen- (Code-Point-)Grenzen, nicht an Byte-Grenzen, damit
  // Mehr-Oktett-Zeichen (ä/ö/ü/ß=2, €=3, Emoji=4) nie mittendrin zerschnitten
  // werden (RFC 5545 3.1: nicht mitten in einer Mehr-Oktett-Sequenz falten).
  if (Buffer.byteLength(line, 'utf8') <= 75) return line;
  const out = [];
  let cur = '';
  let curBytes = 0;
  let max = 75; // erste Zeile 75, danach 74 (+ führendes Space = 75)
  for (const ch of line) {
    const chBytes = Buffer.byteLength(ch, 'utf8');
    if (curBytes + chBytes > max) {
      out.push(cur);
      cur = ch;
      curBytes = chBytes;
      max = 74;
    } else {
      cur += ch;
      curBytes += chBytes;
    }
  }
  if (cur) out.push(cur);
  return out.map((seg, i) => (i === 0 ? seg : ' ' + seg)).join('\r\n');
}

// Wandelt YYYY-MM-DD + optional HH:mm in iCalendar-Form: Floating-Time
// („FORM #1: DATE WITH LOCAL TIME" laut RFC 5545 3.3.5) — kein Z-Suffix,
// kein TZID. Empfänger interpretiert die Uhrzeit als Wand-Uhr in seiner
// lokalen Zone. Gleiche Konvention wie der bestehende client-seitige
// .ics-Export aus 5.42 (`dateTimeBasic`/`dateBasic`). Ganztägige Werte
// kommen als reines Datum zurück und werden mit `VALUE=DATE` markiert.
function toIcsDateTime(dateStr, timeStr) {
  const [y, m, d] = String(dateStr).split('-').map(n => Number(n));
  if (!y || !m || !d) return null;
  const pad = n => n.toString().padStart(2, '0');
  const dateValue = `${y.toString().padStart(4, '0')}${pad(m)}${pad(d)}`;
  if (!timeStr) {
    return { value: dateValue, allDay: true };
  }
  const [hh, mm] = String(timeStr).split(':').map(n => Number(n));
  const value = `${dateValue}T${pad(hh || 0)}${pad(mm || 0)}00`;
  return { value, allDay: false };
}

// Datum + N Tage als YYYYMMDD (UTC-Arithmetik, nur Tages-Granularität).
function addDaysBasic(dateStr, days) {
  const [y, m, d] = String(dateStr).split('-').map(n => Number(n));
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  const pad = n => n.toString().padStart(2, '0');
  return `${dt.getUTCFullYear()}${pad(dt.getUTCMonth() + 1)}${pad(dt.getUTCDate())}`;
}

// Endzeit aus Startzeit + N Minuten — gibt YYYYMMDDTHHMMSS zurück; Übergänge
// über die Tagesgrenze rollen das Datum mit.
function addMinutesBasic(dateStr, timeStr, minutes) {
  const [y, m, d] = String(dateStr).split('-').map(n => Number(n));
  const [hh, mm] = String(timeStr).split(':').map(n => Number(n));
  // UTC-Arithmetik reicht, weil wir Floating-Time emittieren und nur
  // die Wand-Uhr-Werte verschieben wollen.
  const start = new Date(Date.UTC(y, m - 1, d, hh || 0, mm || 0, 0));
  const end = new Date(start.getTime() + minutes * 60 * 1000);
  const pad = n => n.toString().padStart(2, '0');
  return `${end.getUTCFullYear()}${pad(end.getUTCMonth() + 1)}${pad(end.getUTCDate())}T${pad(end.getUTCHours())}${pad(end.getUTCMinutes())}${pad(end.getUTCSeconds())}`;
}

function buildIcs({ spaceId, spaceName, events }) {
  const lines = [];
  const push = (line) => lines.push(foldIcsLine(line));
  push('BEGIN:VCALENDAR');
  push('VERSION:2.0');
  push('PRODID:-//Aregoland//Space Calendar//DE');
  push('CALSCALE:GREGORIAN');
  push('METHOD:PUBLISH');
  push(`X-WR-CALNAME:${escapeIcsText(spaceName)}`);
  push(`X-WR-CALDESC:${escapeIcsText(`Aregoland-Raum ${spaceName}`)}`);
  const dtstamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  for (const ev of events) {
    const dt = toIcsDateTime(ev.event_date, ev.event_time);
    if (!dt) continue;
    push('BEGIN:VEVENT');
    push(`UID:${escapeIcsText(`${ev.post_id}@${spaceId}.aregoland`)}`);
    push(`DTSTAMP:${dtstamp}`);
    if (dt.allDay) {
      push(`DTSTART;VALUE=DATE:${dt.value}`);
      // Ganztags-DTEND: nächster Tag (RFC 5545 3.6.1: DTEND ist exklusiv).
      push(`DTEND;VALUE=DATE:${addDaysBasic(ev.event_date, 1)}`);
    } else {
      push(`DTSTART:${dt.value}`);
      let endValue = null;
      if (ev.event_end_time) {
        const endDt = toIcsDateTime(ev.event_date, ev.event_end_time);
        if (endDt && !endDt.allDay) {
          // Liegt die Endzeit (auf demselben Datum gebaut) vor der Startzeit,
          // ist das Ereignis über Mitternacht gelegt (z.B. 22:00–01:00) → das
          // Enddatum einen Tag vorrücken. Sonst läge DTEND zeitlich vor DTSTART
          // und verletzte RFC 5545 3.6.1 (DTEND muss >= DTSTART sein).
          if (endDt.value < dt.value) {
            const nextDay = addDaysBasic(ev.event_date, 1); // YYYYMMDD
            endValue = `${nextDay}${endDt.value.slice(endDt.value.indexOf('T'))}`;
          } else {
            endValue = endDt.value;
          }
        }
      }
      if (!endValue) {
        // Default-Dauer 1h, wenn kein Ende geliefert (gleiche Konvention wie
        // der client-seitige Space-Event-Export aus 5.42 / buildSpaceEventVevent).
        endValue = addMinutesBasic(ev.event_date, ev.event_time, 60);
      }
      push(`DTEND:${endValue}`);
    }
    push(`SUMMARY:${escapeIcsText(ev.title)}`);
    if (ev.description) push(`DESCRIPTION:${escapeIcsText(ev.description)}`);
    if (ev.event_location) push(`LOCATION:${escapeIcsText(ev.event_location)}`);
    if (ev.rrule) {
      // RRULE ist RECUR-Typ, nicht TEXT — kein escapeIcsText (Semikolon/Komma
      // sind hier legitime Trenner). Zeilenumbrüche raus (sonst Injektion
      // zusätzlicher ICS-Zeilen) und ein evtl. mehrfaches „RRULE:"-Präfix
      // vollständig strippen, bevor wir genau eines voranstellen.
      const rrule = String(ev.rrule).replace(/[\r\n]+/g, '').replace(/^(?:RRULE:)+/i, '');
      if (rrule) push(`RRULE:${rrule}`);
    }
    if (ev.updated_at) {
      const stamp = new Date(ev.updated_at).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
      push(`LAST-MODIFIED:${stamp}`);
    }
    push('END:VEVENT');
  }
  push('END:VCALENDAR');
  return lines.join('\r\n') + '\r\n';
}

/** Binären Body lesen (max 10 MB für Backup-Dateien). */
function readBinaryBody(req, maxBytes = 10 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalLen = 0;
    req.on('data', c => {
      totalLen += c.length;
      if (totalLen > maxBytes) { req.destroy(); reject(new Error('too large')); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

// Forgejo-Labels: Name → ID übersetzen (gecacht). Labels mit unbekanntem Namen
// werden stillschweigend ausgelassen.
const _forgejoLabelCache = new Map();
async function resolveLabelIds(names, headers, repoUrl) {
  if (!Array.isArray(names) || !names.length) return [];
  if (!_forgejoLabelCache.size) {
    try {
      const r = await fetch(`${repoUrl}/labels`, { headers });
      if (r.ok) {
        const list = await r.json();
        for (const l of list) _forgejoLabelCache.set(l.name, l.id);
      }
    } catch {}
  }
  return names.map(n => _forgejoLabelCache.get(n)).filter(Number.isInteger);
}

// Dateiname für Forgejo-Asset-Upload entschärfen (kein Pfad, keine Steuerzeichen).
function sanitizeFilename(name) {
  const base = String(name).split(/[\\/]/).pop() || 'screenshot.png';
  return base.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 80) || 'screenshot.png';
}

// 651c — Support-Token prüfen: das beim Anlegen erzeugte Antwort-Token (566b) gegen
// den gespeicherten sha256-Hash abgleichen (zeitkonstant). Gate für den Stream-
// Upload /support/attachment und den Abschluss /support/finalize, damit der anonyme
// Endpunkt nicht als fremder Datei-Ablage-Dienst missbraucht werden kann: nur wer
// das Token seines eigenen Tickets hat, darf Anhänge hochladen.
function supportTokenMatches(issueNumber, token) {
  if (!Number.isInteger(issueNumber) || issueNumber <= 0 || !token) return false;
  try {
    const rows = db.exec(`SELECT token_hash FROM support_reply_tokens WHERE issue_number = ?`, [issueNumber]);
    if (!rows.length || !rows[0].values.length) return false;
    const storedHash = String(rows[0].values[0][0]);
    const givenHash = nodeCreateHash('sha256').update(token).digest('hex');
    const a = Buffer.from(givenHash, 'hex');
    const b = Buffer.from(storedHash, 'hex');
    return a.length === b.length && timingSafeEqual(a, b);
  } catch { return false; }
}

// 651c — AL-ID aus dem anonymen Body streng prüfen (AL-… / AL-H-…, Crockford-Base32),
// damit nichts Fremdes als Markdown/HTML in die Issue gelangt. Passt es nicht, null
// (Anliegen geht ohne AL-ID raus, kein Hard-Fail).
//
// 1042a: Kleinbuchstaben gehören dazu. Seit dem AL-ID-Gutschein (2.1.17) trägt eine
// AL-ID die Anzeige-Schreibweise vom Gutschein — `AL-Arego`, nicht `AL-AREGO`. Mit
// der reinen Großbuchstaben-Prüfung fiel genau die durch, und das Anliegen ging
// STILL ohne den `al-id:`-Marker raus; die KZ konnte es dann keinem Profil mehr
// zuordnen und legte es bei Aras statt beim CEO ab. Der Schutzzweck bleibt
// unberührt: erlaubt sind weiterhin nur Buchstaben und Ziffern.
function sanitizeSupportAlId(alId) {
  return typeof alId === 'string' && /^AL-(H-)?[0-9A-Za-z]{1,32}$/.test(alId.trim()) ? alId.trim() : null;
}

// 651c — schlanker anonymer Footer der Support-Nachricht. SUPPORT_USER_MARKER
// kennzeichnet sie als Nutzer-Beitrag (566b), damit /support/replies sie von
// Team-Antworten trennt; die AL-ID ist ein maschinen-lesbarer Marker für die KZ-
// Zuweisung (625). Geteilt von /support und /support/finalize.
function buildSupportFooter({ version, platform, locale, alId }) {
  const parts = [];
  if (version) parts.push(`Version ${version}`);
  if (platform) parts.push(platform);
  if (locale) parts.push(locale);
  const alIdMarker = alId ? `\n<!-- al-id:${alId} -->` : '';
  return `\n\n— Aregoland Support${parts.length ? ' · ' + parts.join(' · ') : ''}\n${SUPPORT_USER_MARKER}${alIdMarker}`;
}

// 651c — EINE Support-Datei live zu Forgejo durchreichen (streamen), OHNE sie komplett
// in den Speicher zu laden. Der Client-Body (die rohe Datei) fließt Chunk für Chunk in
// einen multipart/form-data-Strom zum Forgejo-Asset-Endpunkt. Nur ein kleines Fenster
// pro Chunk liegt je im RAM — so bleibt der Server bei 1-GB-Videos × bis zu 20 Anhängen
// klein ('Server bleibt klein', eiserne Regel). Ersetzt den früheren Weg, bei dem alle
// base64-Anhänge in EINEM /support-Body gepuffert wurden. Backpressure: bei vollem
// Forgejo-Socket den Client-Strom pausieren, bei 'drain' fortsetzen. Größe wird beim
// Durchreichen hart gedeckelt (maxBytes), unabhängig vom deklarierten Content-Length.
function streamSupportAssetToForgejo({ issueNumber, filename, contentType, req, maxBytes }) {
  return new Promise((resolve) => {
    const boundary = '----aregoland' + nodeRandomBytes(16).toString('hex');
    const safeName = sanitizeFilename(filename);
    // Nur Bild/Video zulassen; alles andere sicher auf octet-stream (kein beliebiger
    // MIME aus dem anonymen Body in die Forgejo-Verarbeitung).
    const rawCt = typeof contentType === 'string' ? contentType : '';
    const ct = rawCt.startsWith('image/') || rawCt.startsWith('video/') ? rawCt : 'application/octet-stream';
    const preamble = Buffer.from(
      `--${boundary}\r\n` +
        `Content-Disposition: form-data; name="attachment"; filename="${safeName}"\r\n` +
        `Content-Type: ${ct}\r\n\r\n`,
      'utf8',
    );
    const epilogue = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8');

    const url = new URL(
      `${FORGEJO_BASE}/api/v1/repos/${FORGEJO_SUPPORT_REPO}/issues/${issueNumber}/assets?name=${encodeURIComponent(safeName)}`,
    );
    const headers = {
      Authorization: `token ${FORGEJO_SUPPORT_BOT_TOKEN}`,
      Accept: 'application/json',
      'Content-Type': `multipart/form-data; boundary=${boundary}`,
    };
    // Content-Length setzen, wenn der Client die Dateigröße mitschickt (Browser-File-
    // Upload tut das) — verlässlicher als chunked für Forgejos Multipart-Leser. Fehlt
    // sie, nutzt Node automatisch chunked.
    const declaredLen = Number(req.headers['content-length'] || 0);
    if (declaredLen > 0 && declaredLen <= maxBytes) {
      headers['Content-Length'] = String(preamble.length + declaredLen + epilogue.length);
    }

    let settled = false;
    const done = (v) => { if (!settled) { settled = true; resolve(v); } };

    const fReq = httpsRequest(
      { method: 'POST', hostname: url.hostname, port: url.port || 443, path: url.pathname + url.search, headers },
      (fRes) => {
        const chunks = [];
        let len = 0;
        fRes.on('data', (c) => { if (len < 8192) { chunks.push(c); len += c.length; } });
        fRes.on('end', () => {
          const body = Buffer.concat(chunks).toString('utf8');
          if (fRes.statusCode >= 200 && fRes.statusCode < 300) {
            try {
              const asset = JSON.parse(body);
              done({ ok: true, browser_download_url: asset.browser_download_url });
            } catch { done({ ok: false, status: 502, error: 'bad_asset_json' }); }
          } else {
            done({ ok: false, status: fRes.statusCode || 502, error: body.slice(0, 200) });
          }
        });
      },
    );
    fReq.on('error', (e) => done({ ok: false, status: 502, error: String(e?.message || e) }));
    // Inaktivitäts-Timeout gegen ein hängendes Forgejo (Socket akzeptiert, antwortet aber
    // nie): der Timer setzt sich bei aktivem Upload immer zurück, greift also nur bei
    // echtem Stillstand — sonst würde der Handler-`await` unbegrenzt hängen und Sockets
    // lecken. 120 s Stillstand reicht; ein langsamer Body wird vorher schon von nginx
    // (client_body_timeout) gedeckelt.
    fReq.setTimeout(120_000, () => {
      if (settled) return;
      try { fReq.destroy(); } catch {}
      done({ ok: false, status: 504, error: 'forgejo_timeout' });
    });

    fReq.write(preamble);

    let total = 0;
    let aborted = false;
    let requestEnded = false;
    req.on('data', (chunk) => {
      if (aborted) return;
      total += chunk.length;
      if (total > maxBytes) {
        aborted = true;
        try { req.destroy(); } catch {}
        try { fReq.destroy(new Error('too_large')); } catch {}
        done({ ok: false, status: 413, error: 'too_large' });
        return;
      }
      if (!fReq.write(chunk)) {
        req.pause();
        fReq.once('drain', () => { if (!aborted) req.resume(); });
      }
    });
    req.on('end', () => {
      if (aborted) return;
      requestEnded = true;
      fReq.end(epilogue);
    });
    req.on('error', (e) => {
      if (aborted) return;
      aborted = true;
      try { fReq.destroy(); } catch {}
      done({ ok: false, status: 400, error: String(e?.message || e) });
    });
    // Vorzeitiger Verbindungsabbruch (Client weg, bevor der Body fertig war): den Forgejo-
    // Request SOFORT schließen, statt auf dessen fernes Timeout zu warten (sonst leckt bei
    // wackligem Mobilfunk pro Abbruch ein offener Forgejo-Socket + eine pending Promise).
    // 'close' feuert auch normal nach 'end' — dann ist requestEnded/settled gesetzt und wir
    // fassen nichts an, damit eine gerade laufende Forgejo-Antwort nicht abgewürgt wird.
    req.on('close', () => {
      if (requestEnded || settled || aborted) return;
      aborted = true;
      try { fReq.destroy(new Error('client_aborted')); } catch {}
      done({ ok: false, status: 499, error: 'client_aborted' });
    });
  });
}

// Vergleicht zwei ECDSA-JWK-Public-Keys auf strikte Gleichheit der relevanten Felder.
// (Sub e Phase 1: Basis für Klon-Erkennung im WS-Auth.)
function jwkPublicKeyEquals(a, b) {
  if (!a || !b) return false;
  return a.kty === b.kty && a.crv === b.crv && a.x === b.x && a.y === b.y;
}

// ── Signaturverifikation (Software-ECDSA + WebAuthn, Sub e Phase 2 / 1074a) ──
// Akzeptiert beide Signatur-Formate transparent. Caller-Endpoints brauchen keine
// Verzweigung — sie übergeben weiter den Signatur-String aus dem Request-Body.
//
//  - Software-Pfad: rohe ECDSA-Signatur (Base64 von WebCrypto) über die UTF-8-
//    Bytes des dataToVerify-Strings. Bestehender 1.x-Verifier bleibt unverändert.
//  - WebAuthn-Pfad: signature beginnt mit 'WA1:' und enthält ein Base64URL-JSON
//    {s, a, c} mit Signatur, authenticatorData und clientDataJSON. Der Server
//    validiert: clientData.type === 'webauthn.get', clientData.challenge ===
//    Base64URL(SHA-256(dataToVerify)), und die ECDSA-Signatur über
//    authenticatorData || sha256(clientDataJSON) gegen den gespeicherten
//    public_key_jwk.
async function verifyEcdsaSignature(deviceId, signature, dataToVerify) {
  // 374: Schlüssel-Quelle ist der LIVE im WS-Login bewiesene, nur im
  // Arbeitsspeicher gehaltene Identitäts-Schlüssel des Geräts (onlineIdentityKeys)
  // — der Server speichert keinen Krypto-Schlüssel mehr dauerhaft (kein Anker,
  // kein Verzeichnis-Schlüssel). Ein Gerät, das eine signierte Anfrage stellt, ist
  // im Normalfall per WS online; dann liegt sein selbst-zertifizierender Schlüssel
  // hier vor. Pfade, die OHNE offene WS-Verbindung signieren (Knoten/Daemon bzw.
  // Bootstrap wie /child-link), liefern den Schlüssel explizit mit und werden über
  // verifyIdentityOwnership(..., publicKeyJwk) self-zertifizierend geprüft.
  const jwk = getOnlineIdentityKey(deviceId);
  if (!jwk) return false;
  try {
    return await verifyEcdsaSignatureWithJwk(jwk, signature, dataToVerify);
  } catch {
    return false;
  }
}

// Verifiziert eine Signatur gegen einen DIREKT übergebenen Public-Key-JWK statt
// gegen den im Verzeichnis hinterlegten. Nötig für Subjekte, die NIE im
// Verzeichnis stehen (Kinder, 1186d) — dort ersetzt der selbst-zertifizierende
// Aregoland-Hash den Verzeichnis-Anker (siehe deriveDeviceIdFromJwk).
// Behandelt WA1-WebAuthn-Signaturen identisch zu verifyEcdsaSignature.
async function verifyEcdsaSignatureWithJwk(jwk, signature, dataToVerify) {
  try {
    const key = await globalThis.crypto.subtle.importKey(
      'jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']
    );
    if (typeof signature === 'string' && signature.startsWith('WA1:')) {
      return await verifyWebAuthnAssertion(key, signature.slice(4), dataToVerify);
    }
    const sig = Buffer.from(signature, 'base64');
    const data = new TextEncoder().encode(dataToVerify);
    return await globalThis.crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' }, key, sig, data
    );
  } catch {
    return false;
  }
}

// Spiegelbild von deriveDeviceId/deriveDeviceIdFromJwk im Client
// (src/app/auth/crypto.ts): SHA-256 über den rohen (unkomprimierten) EC-Punkt,
// die ersten 12 Bytes (96 Bit, Aufgabe 329a) als AC-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX.
// Die Aregoland-ID ist damit ein Fingerabdruck des Public-Keys — wer einen Key
// vorlegt, dessen Fingerabdruck die ID ergibt, beweist Besitz genau dieser
// Identität, ohne Verzeichnis-Eintrag. Liefert immer die VOLLE 12-Byte-Form;
// der Vergleich mit der behaupteten ID läuft über deviceIdSelfCertifies, das
// auch bestehende 6-Byte-IDs (Präfix derselben Hash-Bytes) akzeptiert.
const DEVICE_ID_BYTES = 12;
async function deriveDeviceIdFromJwk(jwk) {
  const key = await globalThis.crypto.subtle.importKey(
    'jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, true, ['verify']
  );
  const raw = new Uint8Array(await globalThis.crypto.subtle.exportKey('raw', key));
  const hash = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', raw));
  const toHex = (bytes) => Array.from(bytes).map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join('');
  const groups = [];
  for (let i = 0; i < DEVICE_ID_BYTES; i += 2) groups.push(toHex(hash.slice(i, i + 2)));
  return `AC-${groups.join('-')}`;
}

// Aufgabe 329a: Normalisiert eine Aregoland-ID auf reine Hex-Zeichen — ohne
// `AC-`-Präfix und ohne Gruppen-Bindestriche — oder null bei ungültigem Format.
function deviceIdHex(id) {
  if (typeof id !== 'string') return null;
  const hex = id.replace(/^AC-/i, '').replace(/-/g, '').toUpperCase();
  return hex.length > 0 && /^[0-9A-F]+$/.test(hex) ? hex : null;
}

// Aufgabe 329a / 374: Prüft, ob die vom Client behauptete ID zum vollen 12-Byte-
// Fingerabdruck `derivedFullId` (aus deriveDeviceIdFromJwk) passt. Ab 374 wird
// NUR noch die volle 96-Bit-ID (24 Hex, exakte Gleichheit) akzeptiert. Der frühere
// Schlüssel-Anker (283) war der einzige Schutz dagegen, dass jemand mit ~2^48
// Schlüsselerzeugungen einen ANDEREN Schlüssel zum selben 48-Bit-Fingerabdruck
// findet und sich als das Opfer ausgibt. Mit dem Wegfall des Ankers (374, Server
// hält keine Schlüssel) müssen die kurzen 48-Bit-IDs weg, sonst klafft hier ein
// Loch: bei 96 Bit ist ein zweiter Schlüssel zur selben ID praktisch unmöglich,
// die Selbst-Zertifizierung allein trägt. Pre-Beta: ein etwaiges Alt-Konto mit
// 48-Bit-ID meldet sich einmal neu an.
function deviceIdSelfCertifies(derivedFullId, claimedId) {
  const derived = deviceIdHex(derivedFullId);
  const claimed = deviceIdHex(claimedId);
  if (!derived || !claimed) return false;
  if (claimed.length !== 24) return false;
  return derived === claimed;
}

// ── Selbst-zertifizierender, mitgelieferter Schlüssel (Aufgabe 374) ──────────
// Wird ein Public-Key in der Anfrage mitgeliefert (Bootstrap/Knoten/Daemon ohne
// offene WS-Verbindung), prüfen wir ihn explizit. Liefert den Fehler-Code
// (key_id_mismatch: Fingerabdruck ergibt nicht die ID) oder null, wenn der
// Schlüssel zur ID passt. Da die ID der 96-Bit-Fingerabdruck des Schlüssels IST,
// kann kein fremder Schlüssel untergeschoben werden — der frühere Anker-Abgleich
// (283/374-B1) ist damit redundant und entfällt.
async function suppliedKeyAnchorError(claimedId, jwk) {
  if (!jwk) return null;
  let derived = null;
  try { derived = await deriveDeviceIdFromJwk(jwk); } catch { derived = null; }
  if (!deviceIdSelfCertifies(derived, claimedId)) return 'key_id_mismatch';
  return null;
}
function suppliedKeyAnchorMessage(_code) {
  return 'Public-Key gehört nicht zu dieser Aregoland-ID';
}

// ── Eigentümer-Nachweis (Aufgabe 306 / 374) ──────────────────────────────────
// Beweist, dass der Anfragende wirklich `claimedId` ist. Zwei akzeptierte Pfade:
//   1) Live-Schlüssel: das Gerät ist per WS online, sein selbst-zertifizierender
//      Identitäts-Schlüssel liegt im Arbeitsspeicher (onlineIdentityKeys); die
//      Signatur wird via verifyEcdsaSignature dagegen geprüft. Kein publicKeyJwk
//      in der Anfrage nötig — der Normalfall für die App.
//   2) Mitgelieferter selbst-zertifizierender Schlüssel: für Pfade OHNE offene
//      WS-Verbindung (Knoten/Daemon, Bootstrap). Der publicKeyJwk muss zur
//      claimedId hashen (deriveDeviceIdFromJwk == ID, 96 Bit) — dann beweist die
//      Signatur den Besitz. Behandelt WA1-WebAuthn-Signaturen transparent.
// Der Server speichert in KEINEM Pfad einen Schlüssel (Aufgabe 374).
async function verifyIdentityOwnership(claimedId, signature, dataToVerify, publicKeyJwk) {
  if (!claimedId || !signature) return false;
  if (await verifyEcdsaSignature(claimedId, signature, dataToVerify)) return true;
  if (!publicKeyJwk) return false;
  try {
    const derived = await deriveDeviceIdFromJwk(publicKeyJwk);
    if (deviceIdSelfCertifies(derived, claimedId)
      && await verifyEcdsaSignatureWithJwk(publicKeyJwk, signature, dataToVerify)) {
      return true;
    }
  } catch {}
  return false;
}

// ── WebAuthn-Assertion-Verifikation (Sub e Phase 2 / 1074a) ──────────────────
// Wrapping-Format des Clients: 'WA1:' + Base64URL(JSON({s, a, c})) mit
//   s = ECDSA-Signatur (DER, vom Authenticator), Base64URL
//   a = authenticatorData,                       Base64URL
//   c = clientDataJSON,                          Base64URL
async function verifyWebAuthnAssertion(publicKey, payloadB64Url, dataToVerify) {
  try {
    const payloadBytes = base64UrlToBuffer(payloadB64Url);
    const payload = JSON.parse(Buffer.from(payloadBytes).toString('utf8'));
    if (!payload || typeof payload.s !== 'string' || typeof payload.a !== 'string' || typeof payload.c !== 'string') return false;
    const sigDer = base64UrlToBuffer(payload.s);
    const authData = base64UrlToBuffer(payload.a);
    const clientDataJSON = base64UrlToBuffer(payload.c);

    // 1) Replay-/Bind-Prüfung: clientData.challenge MUSS SHA-256(dataToVerify) sein.
    const clientData = JSON.parse(Buffer.from(clientDataJSON).toString('utf8'));
    if (clientData.type !== 'webauthn.get') return false;
    const expectedChallenge = new Uint8Array(
      await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(dataToVerify))
    );
    const challengeBytes = base64UrlToBuffer(clientData.challenge);
    if (!buffersEqual(challengeBytes, expectedChallenge)) return false;

    // 2) Signatur über authenticatorData || sha256(clientDataJSON) verifizieren.
    const cdHash = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', clientDataJSON));
    const signed = new Uint8Array(authData.length + cdHash.length);
    signed.set(authData, 0);
    signed.set(cdHash, authData.length);
    // WebAuthn-Signaturen sind DER-encoded; WebCrypto erwartet IEEE P1363 (raw r||s).
    const sigRaw = derToRawSignatureP256(sigDer);
    if (!sigRaw) return false;
    return await globalThis.crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' }, publicKey, sigRaw, signed
    );
  } catch {
    return false;
  }
}

// Whitelist-Normalisierer für hardware_security_level (Aufgabe 1074b).
// Akzeptiert nur die vom Native-Layer gemeldeten Werte; alles andere → null.
function normalizeHardwareSecurityLevel(v) {
  if (typeof v !== 'string') return null;
  const lower = v.toLowerCase();
  return (lower === 'strongbox' || lower === 'tee' || lower === 'software' || lower === 'unknown')
    ? lower : null;
}

// Format-only-Validator für attestation-Strings (Sub e Phase 2 / 1074a).
// Keine Trust-Chain, kein Signature-Verify — nur strukturelle Plausibilität.
function validateAttestationFormat(keyMaterial, attestationB64) {
  try {
    if (keyMaterial === 'hardware-webauthn') {
      // attestationObject = CBOR mit Top-Level-Map {fmt, attStmt, authData}.
      // Wir prüfen nur, dass es sich um plausibles CBOR mit Map-Header handelt
      // und dass die Größe in einem realistischen Rahmen liegt.
      const bytes = base64UrlToBuffer(attestationB64);
      if (bytes.length < 32 || bytes.length > 4096) return false;
      // CBOR Major Type 5 (Map) im ersten Byte: Top-3-Bits = 101.
      const majorType = (bytes[0] >> 5) & 0x07;
      return majorType === 5;
    }
    if (keyMaterial === 'hardware-android') {
      // Android-Key-Attestation = X.509-Cert-Chain. Prüfen auf base64-decodierbar.
      const bytes = base64UrlToBuffer(attestationB64);
      return bytes.length >= 64 && bytes.length <= 4096;
    }
    return false;
  } catch {
    return false;
  }
}

// Base64URL-Decoder (Buffer-frei, akzeptiert mit/ohne Padding).
function base64UrlToBuffer(b64url) {
  if (typeof b64url !== 'string' || !b64url.length) return new Uint8Array();
  const padded = b64url.replace(/-/g, '+').replace(/_/g, '/') +
    '='.repeat((4 - (b64url.length % 4)) % 4);
  return new Uint8Array(Buffer.from(padded, 'base64'));
}

// ─────────────────────────────────────────────────────────────────────────────
// Android-Key-Attestation: Voll-Chain-Verifikation (Aufgabe 589e)
// ─────────────────────────────────────────────────────────────────────────────
// Eigenbau-Prüfer (keine Fremd-Lib): nur Node-Standardbibliothek
// (node:crypto X509Certificate) + selbstgeschriebener ASN.1/DER-Auslesecode.
// Beweist, dass ein registrierter öffentlicher Schlüssel in echter,
// Google-zertifizierter Sicherheits-Hardware (StrongBox/TEE) liegt:
//   1) Zertifikatskette validiert lückenlos bis zu einem GEPINNTEN Google-Root.
//   2) Kein Zertifikat der Kette steht auf Googles Sperrliste.
//   3) Die Attestation-Erweiterung (OID 1.3.6.1.4.1.11129.2.1.17) trägt unsere
//      frisch ausgegebene, einmal verwendbare Challenge (Replay-Schutz).
//   4) Das Sicherheits-Level ist mindestens TEE — Software-/Emulator-Schlüssel
//      (Level 0, mit Googles Test-Schlüssel signiert) werden abgelehnt.
//   5) Der attestierte Schlüssel ist exakt der registrierte public_key_jwk.
// Inhaltsfrei (eiserne Regel): die Challenge ist eine reine Zufalls-Nonce im RAM,
// der rohe Attestation-Blob wird NICHT gespeichert — nur das Prüf-Ergebnis bleibt.

// Gepinnte Google-Hardware-Attestation-Roots als SPKI-SHA-256 (öffentliche Daten,
// von https://android.googleapis.com/attestation/root). Pinning per Public-Key-
// Fingerabdruck (nicht per Cert-Bytes) ist rotations-robust: reicht Google ein
// neues Root-Cert mit gleichem Schlüssel nach, bleibt der Pin gültig.
const GOOGLE_ATTESTATION_ROOT_SPKI_SHA256 = new Set([
  'feb2ea7551ee316ed4bb443c8293b884dbfdea40b603ee3e4f4a897e4580fbae', // RSA-4096 Root (Cert-Serial f92009e853b6b045)
  '3ee44512a1af2beb39c889490c60ea3f82e43f5d5a5532f5ab9419f676cd07ec', // EC P-384 "Key Attestation CA1"
]);
const ANDROID_ATTESTATION_EXT_OID = '1.3.6.1.4.1.11129.2.1.17';

// Minimaler DER-Parser (Eigenbau). Liest ein TLV (Tag/Länge/Inhalt) ab `offset`.
function derReadTLV(buf, offset) {
  if (offset >= buf.length) throw new Error('der_eof');
  let p = offset;
  const tag = buf[p++];
  let len = buf[p++];
  if (len === undefined) throw new Error('der_eof_len');
  if (len & 0x80) {
    const n = len & 0x7f;
    if (n === 0 || n > 4) throw new Error('der_bad_len');
    len = 0;
    for (let i = 0; i < n; i++) len = (len << 8) | buf[p++];
  }
  const contentStart = p;
  const contentEnd = p + len;
  if (contentEnd > buf.length) throw new Error('der_len_overflow');
  return { tag, contentStart, contentEnd, end: contentEnd };
}
// Kinder eines konstruierten TLV (SEQUENCE/SET/[n]) als TLV-Liste.
function derChildren(buf, tlv) {
  const out = [];
  let p = tlv.contentStart;
  while (p < tlv.contentEnd) { const c = derReadTLV(buf, p); out.push(c); p = c.end; }
  return out;
}
// OID-Inhalt → punktierte Dezimal-Notation.
function derDecodeOID(buf, tlv) {
  const b = buf.subarray(tlv.contentStart, tlv.contentEnd);
  if (!b.length) return '';
  const parts = [Math.floor(b[0] / 40), b[0] % 40];
  let val = 0;
  for (let i = 1; i < b.length; i++) {
    val = (val << 7) | (b[i] & 0x7f);
    if (!(b[i] & 0x80)) { parts.push(val); val = 0; }
  }
  return parts.join('.');
}
// Liest die Android-Attestation-Erweiterung aus dem Leaf-Cert (DER).
// Liefert { challenge, attestationSecurityLevel, keymasterSecurityLevel }.
// KeyDescription ::= SEQUENCE { attestationVersion INT, attestationSecurityLevel
//   ENUMERATED, keymasterVersion INT, keymasterSecurityLevel ENUMERATED,
//   attestationChallenge OCTET_STRING, … } — SecurityLevel: 0=Software,
//   1=TrustedEnvironment, 2=StrongBox.
function parseAndroidAttestationExtension(certDer) {
  const buf = Buffer.isBuffer(certDer) ? certDer : Buffer.from(certDer);
  const cert = derReadTLV(buf, 0);                  // Certificate SEQUENCE
  const tbs = derChildren(buf, cert)[0];            // tbsCertificate SEQUENCE
  // [3] EXPLICIT extensions — Kontext-Tag 0xA3 (konstruiert).
  const extsHolder = derChildren(buf, tbs).find((c) => c.tag === 0xa3);
  if (!extsHolder) throw new Error('no_extensions');
  const extSeq = derChildren(buf, extsHolder)[0];   // Extensions ::= SEQUENCE OF
  for (const ext of derChildren(buf, extSeq)) {
    const fields = derChildren(buf, ext);
    if (fields.length < 2) continue; // Extension ::= SEQUENCE { extnID, [critical], extnValue }
    if (derDecodeOID(buf, fields[0]) !== ANDROID_ATTESTATION_EXT_OID) continue;
    const extnValue = fields[fields.length - 1];     // OCTET STRING, Inhalt = KeyDescription-DER
    if (extnValue.tag !== 0x04) throw new Error('attestation_ext_not_octetstring');
    const kd = derReadTLV(buf, extnValue.contentStart);
    const kdc = derChildren(buf, kd);
    if (kdc.length < 5) throw new Error('attestation_ext_truncated');
    // Feld-Tags hart prüfen (Defense-in-Depth): attestationSecurityLevel/keymaster-
    // SecurityLevel = ENUMERATED (0x0A), attestationChallenge = OCTET STRING (0x04).
    if (kdc[1].tag !== 0x0a || kdc[3].tag !== 0x0a || kdc[4].tag !== 0x04) {
      throw new Error('attestation_ext_bad_fields');
    }
    if (kdc[1].contentEnd - kdc[1].contentStart !== 1 ||
        kdc[3].contentEnd - kdc[3].contentStart !== 1) {
      throw new Error('attestation_ext_bad_level');
    }
    const attLevel = buf[kdc[1].contentStart];
    const kmLevel = buf[kdc[3].contentStart];
    const challenge = Uint8Array.prototype.slice.call(
      buf.subarray(kdc[4].contentStart, kdc[4].contentEnd));
    return { challenge, attestationSecurityLevel: attLevel, keymasterSecurityLevel: kmLevel };
  }
  throw new Error('attestation_ext_not_found');
}

// Googles Sperrliste (öffentlich) — gecacht, Best-Effort. Ein Google-Ausfall
// blockiert keine echten Geräte (die Sperrprüfung wird dann übersprungen, die
// kryptografische Kettenprüfung bleibt).
let _attRevocationCache = { serials: null, fetchedAt: 0 };
const ATT_REVOCATION_TTL_MS = 12 * 60 * 60 * 1000;
async function getAttestationRevocations() {
  const now = Date.now();
  if (_attRevocationCache.serials && (now - _attRevocationCache.fetchedAt) < ATT_REVOCATION_TTL_MS) {
    return _attRevocationCache.serials;
  }
  try {
    const resp = await fetch('https://android.googleapis.com/attestation/status', {
      signal: AbortSignal.timeout(8000),
    });
    if (!resp.ok) throw new Error('status_' + resp.status);
    const data = await resp.json();
    const set = new Set();
    for (const [serial, info] of Object.entries(data.entries || {})) {
      const st = info && info.status;
      if (st === 'REVOKED' || st === 'SUSPENDED') {
        set.add(String(serial).replace(/^0+/, '').toLowerCase());
      }
    }
    _attRevocationCache = { serials: set, fetchedAt: now };
    return set;
  } catch (e) {
    console.warn('[attestation] Sperrliste nicht abrufbar:', e.message);
    return _attRevocationCache.serials; // Stale-Cache oder null
  }
}

// Voll-Chain-Verifikation einer Android-Key-Attestation. `chainB64Array` ist die
// Cert-Kette (Leaf → … → Root) als base64url-DER-Strings, `expectedJwk` der zu
// registrierende EC-P-256-Public-Key. Liefert { ok, securityLevel, challenge }.
async function verifyAndroidAttestationChain(chainB64Array, expectedJwk) {
  if (!Array.isArray(chainB64Array) || chainB64Array.length < 2) {
    return { ok: false, reason: 'chain_too_short' };
  }
  if (chainB64Array.length > 8) return { ok: false, reason: 'chain_too_long' };
  let certs;
  try {
    certs = chainB64Array.map((b64) => new X509Certificate(Buffer.from(base64UrlToBuffer(b64))));
  } catch {
    return { ok: false, reason: 'cert_parse_failed' };
  }
  const now = Date.now();
  // 1) Lückenlose Signatur-Kette + Gültigkeitszeitraum jedes Zertifikats.
  for (let i = 0; i < certs.length; i++) {
    const c = certs[i];
    const from = Date.parse(c.validFrom), to = Date.parse(c.validTo);
    if (Number.isFinite(from) && now < from) return { ok: false, reason: 'cert_not_yet_valid' };
    if (Number.isFinite(to) && now > to) return { ok: false, reason: 'cert_expired' };
    const issuer = certs[i + 1];
    if (issuer && !c.verify(issuer.publicKey)) return { ok: false, reason: 'chain_signature_invalid' };
  }
  // 2) Root gepinnt (self-signed + bekannter Google-Public-Key).
  const root = certs[certs.length - 1];
  if (!root.verify(root.publicKey)) return { ok: false, reason: 'root_not_self_signed' };
  const rootSpki = nodeCreateHash('sha256')
    .update(root.publicKey.export({ type: 'spki', format: 'der' })).digest('hex');
  if (!GOOGLE_ATTESTATION_ROOT_SPKI_SHA256.has(rootSpki)) return { ok: false, reason: 'untrusted_root' };
  // 3) Sperrliste (Best-Effort).
  const revoked = await getAttestationRevocations();
  if (revoked) {
    for (const c of certs) {
      const serial = String(c.serialNumber).replace(/^0+/, '').toLowerCase();
      if (revoked.has(serial)) return { ok: false, reason: 'cert_revoked' };
    }
  }
  // 4) Attestierter Schlüssel == registrierter Schlüssel.
  const leaf = certs[0];
  if (expectedJwk) {
    let leafJwk = null;
    try { leafJwk = leaf.publicKey.export({ format: 'jwk' }); } catch {}
    if (!leafJwk || leafJwk.kty !== 'EC' || leafJwk.crv !== expectedJwk.crv ||
        leafJwk.x !== expectedJwk.x || leafJwk.y !== expectedJwk.y) {
      return { ok: false, reason: 'key_mismatch' };
    }
  }
  // 5) Attestation-Erweiterung: Sicherheits-Level + Challenge.
  let ext;
  try { ext = parseAndroidAttestationExtension(leaf.raw); }
  catch { return { ok: false, reason: 'attestation_ext_parse_failed' }; }
  if (ext.attestationSecurityLevel < 1) return { ok: false, reason: 'software_attestation' };
  const securityLevel = ext.attestationSecurityLevel >= 2 ? 'strongbox' : 'tee';
  const challenge = Buffer.from(ext.challenge).toString('base64url');
  return { ok: true, securityLevel, challenge };
}

// Kurzlebige, einmal verwendbare Attestation-Challenges — nur RAM (eiserne Regel,
// inhaltsfrei). Single-use + kurze TTL = Replay-Schutz für den Erst-Echtheits-
// Nachweis bei der Geräte-Registrierung.
const attestationChallenges = new Map(); // nonceB64url → expiresMs
const ATTESTATION_CHALLENGE_TTL_MS = 10 * 60 * 1000;
function issueAttestationChallenge() {
  const nonce = nodeRandomBytes(32).toString('base64url');
  attestationChallenges.set(nonce, Date.now() + ATTESTATION_CHALLENGE_TTL_MS);
  return nonce;
}
function consumeAttestationChallenge(nonce) {
  if (typeof nonce !== 'string' || !nonce) return false;
  const exp = attestationChallenges.get(nonce);
  if (exp === undefined) return false;
  attestationChallenges.delete(nonce); // single-use
  return exp > Date.now();
}
// Abgelaufene Nonces periodisch wegräumen (Map klein halten).
setInterval(() => {
  const now = Date.now();
  for (const [n, exp] of attestationChallenges) if (exp <= now) attestationChallenges.delete(n);
}, 5 * 60 * 1000).unref();

// Verifiziert einen Android-Attestation-Beleg für die Registrierung und liefert
// { verified, securityLevel } — verbraucht dabei die Challenge (Replay-Schutz).
// `chain` ist das vom Client gelieferte `attestation_chain` (Array base64url-DER).
async function verifyAndroidAttestationForRegistration(chain, expectedJwk) {
  if (!Array.isArray(chain) || !chain.length) return { verified: 0, securityLevel: null };
  let result;
  try { result = await verifyAndroidAttestationChain(chain, expectedJwk); }
  catch (e) { console.warn('[attestation] Verifikation fehlgeschlagen:', e.message); return { verified: 0, securityLevel: null }; }
  if (!result.ok) {
    console.warn('[attestation] abgelehnt:', result.reason);
    return { verified: 0, securityLevel: null };
  }
  // Challenge muss eine von uns ausgegebene, noch gültige, ungenutzte Nonce sein.
  if (!consumeAttestationChallenge(result.challenge)) {
    console.warn('[attestation] abgelehnt: unbekannte/abgelaufene/wiederverwendete Challenge');
    return { verified: 0, securityLevel: null };
  }
  return { verified: 1, securityLevel: result.securityLevel };
}

function buffersEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

// DER → IEEE P1363 (raw 64 Bytes r||s) für ECDSA P-256.
function derToRawSignatureP256(der) {
  // SEQUENCE
  if (der[0] !== 0x30) return null;
  let offset = 2;
  if (der[1] & 0x80) offset = 2 + (der[1] & 0x7f);
  // INTEGER r
  if (der[offset] !== 0x02) return null;
  let rLen = der[offset + 1];
  let rStart = offset + 2;
  let r = der.slice(rStart, rStart + rLen);
  if (r[0] === 0x00 && r.length > 32) r = r.slice(r.length - 32);
  offset = rStart + rLen;
  // INTEGER s
  if (der[offset] !== 0x02) return null;
  let sLen = der[offset + 1];
  let sStart = offset + 2;
  let s = der.slice(sStart, sStart + sLen);
  if (s[0] === 0x00 && s.length > 32) s = s.slice(s.length - 32);
  if (r.length > 32 || s.length > 32) return null;
  const out = new Uint8Array(64);
  out.set(r, 32 - r.length);
  out.set(s, 64 - s.length);
  return out;
}

// ── EUDI Identity Link Helper (Aufgabe 1070, Sub a) ──────────────────────────
// Mapping eudi_hash → [device_id, …]. Server tritt nur als Routing-Anchor auf,
// kennt keine Inhalte und keine Geräte-Topologie zwischen den verknüpften IDs.
// EUDI-Bestätigung = Client legt eudi_hash bei (kennt = besitzt EUDI Wallet).

function listLinkedIdentities(eudiHash) {
  if (!db || !eudiHash) return [];
  const rows = db.exec(
    `SELECT eil.device_id, eil.is_separated, eil.device_name,
            eil.created_at, eil.last_seen_at, eil.attestation, eil.key_material,
            eil.attestation_verified, eil.hardware_security_level,
            eil.cloud_device_mode, eil.eudi_verified, eil.is_storage_device
     FROM eudi_identity_link eil
     WHERE eil.eudi_hash = ?
     ORDER BY eil.is_separated ASC, eil.created_at ASC`,
    [eudiHash]
  );
  if (!rows.length || !rows[0].values.length) return [];
  return rows[0].values.map(([id, separated, name, created, lastSeen, attestation, keyMaterial, attestationVerified, hardwareSecurityLevel, cloudDeviceMode, eudiVerified, isStorageDevice]) => {
    // Aufgabe 1226a / 717: NUR der explizit gesetzte Wert (sonst null). Der
    // Default (Nest/gewähltes Hauptgerät = 'storage', Rest = 'mirror') wird
    // client-seitig aufgelöst (resolveCloudDeviceMode) — nur der Client kennt
    // die automatische Hauptgerät-Wahl, und nur so bleibt eine AUSDRÜCKLICHE
    // Nutzer-Wahl vom Default unterscheidbar.
    const mode = cloudDeviceMode === 'storage' || cloudDeviceMode === 'mirror'
      ? cloudDeviceMode
      : null;
    return {
      device_id: id,
      is_separated: !!separated,
      device_name: name,
      created_at: created,
      last_seen_at: lastSeen,
      // Sub e Phase 1: Hardware-Attestation vorhanden? 589e: der rohe Blob wird nicht
      // mehr gespeichert — aus key_material ableiten (hardware-* = hardware-bound).
      has_attestation: typeof keyMaterial === 'string' && keyMaterial.startsWith('hardware'),
      // Sub e Phase 2 (1074a): vom Client gemeldetes Schlüssel-Backend.
      key_material: typeof keyMaterial === 'string' && keyMaterial.length > 0 ? keyMaterial : null,
      // Sub e Phase 2 (1074a): Format-only-Validierung der Attestation erfolgreich.
      attestation_verified: !!attestationVerified,
      // Aufgabe 1074b: bei hardware-android — StrongBox/TEE/Software (vom Native-Layer gemeldet).
      hardware_security_level: typeof hardwareSecurityLevel === 'string' && hardwareSecurityLevel.length > 0
        ? hardwareSecurityLevel : null,
      // 611d/717: Speicher-Gerät (Nest)? Der Client schließt es von der
      // Hauptgerät-Wahl aus und behandelt es immer als Daten-Halter.
      is_storage_device: isStorageDevice === 1,
      // Aufgabe 1226a: Wolke-Speicher-Modus pro Gerät (Card 10.12).
      cloud_device_mode: mode,
      // Aufgabe 593a: Geräte-Vertrauensmodell — EUDI-bestätigt? Steuert die
      // Freigabe kritischer Aktionen (UI-Gate + server-seitige Durchsetzung).
      eudi_verified: eudiVerified === 1,
    };
  });
}

function findEudiHashForDeviceId(deviceId) {
  if (!db || !deviceId) return null;
  const rows = db.exec(
    `SELECT eudi_hash FROM eudi_identity_link WHERE device_id = ? AND is_separated = 0 LIMIT 1`,
    [deviceId]
  );
  if (rows.length && rows[0].values.length) return rows[0].values[0][0];
  return null;
}

// 611d/607s: Ist dieses Gerät ein reines Speicher-Gerät (Nest)? Ein Nest meldet
// sich NIE als Person — es bekommt keine Personen-AL-ID, weder neu gezogen noch
// vom Konto-Anker geerbt. Der Storage-Marker wird an /identity/link gesetzt
// (role:'storage'); diese Prüfung sichert ALLE anderen Pfade zu assignAlIdIfAbsent
// (z.B. WS-Auth/whoami) gegen ein versehentliches Erben der Konto-AL-ID ab.
function isStorageDeviceId(deviceId) {
  if (!db || !deviceId) return false;
  const rows = db.exec(
    `SELECT 1 FROM eudi_identity_link WHERE device_id = ? AND is_storage_device = 1 LIMIT 1`,
    [deviceId]
  );
  return !!(rows.length && rows[0].values.length);
}

/**
 * Aufgabe 36: FSK ist kontoweit, nicht pro Gerät. Liefert die höchste
 * fsk_stufe über alle nicht-abgespaltenen Geräte desselben EUDI-Hashes.
 * Fällt auf die eigene user_auth-Zeile zurück, wenn keine Geräte-Verknüpfung
 * existiert (Single-Device / vor dem ersten /identity/link).
 */
function getAccountFsk(deviceId) {
  if (!db || !deviceId) return 0;
  let maxFsk = 0;
  const eudiHash = findEudiHashForDeviceId(deviceId);
  if (eudiHash) {
    const rows = db.exec(
      `SELECT MAX(ua.fsk_stufe) FROM eudi_identity_link eil
       JOIN user_auth ua ON ua.device_id = eil.device_id
       WHERE eil.eudi_hash = ? AND eil.is_separated = 0`,
      [eudiHash]
    );
    if (rows.length && rows[0].values.length && typeof rows[0].values[0][0] === 'number') {
      maxFsk = rows[0].values[0][0];
    }
  }
  const own = db.exec(`SELECT fsk_stufe FROM user_auth WHERE device_id = ?`, [deviceId]);
  if (own.length && own[0].values.length && typeof own[0].values[0][0] === 'number') {
    maxFsk = Math.max(maxFsk, own[0].values[0][0]);
  }
  return maxFsk;
}

/**
 * Aufgabe 36: Eine FSK-Hochstufung auf alle Geräte desselben Kontos verteilen.
 *  - jede nicht-abgespaltene verknüpfte user_auth-Zeile auf newFsk anheben (nur hoch),
 *  - allen gerade online verknüpften Geräten einen `account_fsk_synced`-Push schicken,
 *    damit sie ihren lokalen FSK-Wert sofort übernehmen (ohne Reconnect).
 * Das auslösende Gerät (originDeviceId) wird vom Push ausgenommen — es hat den
 * Wert bereits lokal gespeichert.
 */
function propagateFskToAccount(eudiHash, newFsk, originDeviceId) {
  if (!db || !eudiHash || ![6, 12, 16, 18].includes(newFsk)) return;
  const linked = db.exec(
    `SELECT device_id FROM eudi_identity_link WHERE eudi_hash = ? AND is_separated = 0`,
    [eudiHash]
  );
  if (!linked.length || !linked[0].values.length) return;
  const payload = JSON.stringify({ type: 'account_fsk_synced', fsk_stufe: newFsk });
  for (const row of linked[0].values) {
    const id = row[0];
    db.run(
      `UPDATE user_auth SET fsk_stufe = ? WHERE device_id = ? AND fsk_stufe < ?`,
      [newFsk, id, newFsk]
    );
    // 524k: kein Nachziehen einer Verzeichnis-FSK-Kopie mehr — die Band-Suche
    // liest die FSK live per JOIN aus user_auth, das hier gerade gehoben wurde.
    if (id === originDeviceId) continue;
    const sockets = onlineUsers.get(id);
    if (!sockets) continue;
    for (const ws of sockets) {
      if (ws.readyState === 1) { try { ws.send(payload); } catch {} }
    }
  }
}

/**
 * Liefert Online-Sockets von verknüpften, nicht-abgespaltenen Geräten zurück
 * — als Fallback wenn das eigentliche Ziel-Gerät offline ist.
 * Empfangs-Gerät übernimmt P2P-Distribution an alle anderen verknüpften Geräte.
 */
function getOnlineLinkedFallbackSockets(targetDeviceId) {
  if (!db || !targetDeviceId) return null;
  const eudiHash = findEudiHashForDeviceId(targetDeviceId);
  if (!eudiHash) return null;
  const linked = db.exec(
    `SELECT device_id FROM eudi_identity_link
     WHERE eudi_hash = ? AND is_separated = 0 AND device_id != ?`,
    [eudiHash, targetDeviceId]
  );
  if (!linked.length || !linked[0].values.length) return null;
  for (const row of linked[0].values) {
    const id = row[0];
    const sockets = onlineUsers.get(id);
    if (sockets && sockets.size > 0) {
      return { fallbackId: id, sockets };
    }
  }
  return null;
}

/**
 * Prüft ob device_id ein NICHT-abgespaltenes verknüpftes Gerät unter
 * eudi_hash ist — Caller-Gate für die cluster-steuernden /identity/* Endpoints
 * (unlink, cloud-device-mode, separate).
 *
 * Aufgabe 322b (Befund Audit 95, 2.7/B1): Ein abgespaltenes Profil (is_separated=1)
 * teilt zwar den EUDI-Hash, ist nach außen aber eine eigenständige Identität und
 * darf den Geräte-Verbund NICHT steuern (siehe 2.7.3/2.7.4). Die Ziel-Checks der
 * Endpoints lehnten separierte Ziele bereits ab; das Caller-Gate ließ einen
 * separierten Aufrufer aber durch, weil hier `is_separated` nicht geprüft wurde.
 * Deshalb gilt nur eine non-separated Zeile als Mitglied.
 */
function isLinkedUnderEudi(eudiHash, deviceId) {
  if (!db || !eudiHash || !deviceId) return false;
  const rows = db.exec(
    `SELECT 1 FROM eudi_identity_link
     WHERE eudi_hash = ? AND device_id = ? AND is_separated = 0 LIMIT 1`,
    [eudiHash, deviceId]
  );
  return rows.length > 0 && rows[0].values.length > 0;
}

/**
 * Aufgabe 593a: Geräte-Vertrauensmodell. Liefert true, wenn das Gerät kritische
 * Aktionen ausführen darf — also EUDI-bestätigt ist (eudi_verified=1) ODER gar
 * nicht in eudi_identity_link steht (Single-Device-Konto vor dem ersten
 * /identity/link — dort gibt es kein „neu hinzugefügtes" Gerät zu schützen).
 * Caller-Gate für die kritischen Endpunkte (Konto löschen, Gerät entfernen,
 * Profil abspalten, Verwalter-Beziehung ändern). Server-seitige Durchsetzung —
 * ein kompromittiertes, unbestätigtes Gerät darf die UI-Sperre nicht umgehen.
 */
function isDeviceEudiVerified(deviceId) {
  if (!db || !deviceId) return false;
  const rows = db.exec(
    `SELECT eudi_verified FROM eudi_identity_link WHERE device_id = ? LIMIT 1`,
    [deviceId]
  );
  if (rows.length && rows[0].values.length) return rows[0].values[0][0] === 1;
  // Kein Multi-Device-Eintrag → kein neu angehängtes Gerät → bestätigt.
  return true;
}

function touchIdentityLastSeen(eudiHash, deviceId) {
  if (!db || !eudiHash || !deviceId) return;
  db.run(
    `UPDATE eudi_identity_link SET last_seen_at = ? WHERE eudi_hash = ? AND device_id = ?`,
    [new Date().toISOString(), eudiHash, deviceId]
  );
}

/**
 * Aufgabe 79: Die Verwalter-Beziehung hängt am MENSCHEN (EUDI-Hash), nicht am
 * einzelnen Gerät. Liefert ein Set aller nicht-abgespaltenen Aregoland-IDs
 * desselben EUDI-Hashes wie `deviceId` — inklusive der ID selbst. Fällt auf
 * {deviceId} zurück, wenn keine Geräte-Verknüpfung existiert (Single-Device).
 */
function getLinkedDeviceIds(deviceId) {
  const set = new Set();
  if (!deviceId) return set;
  set.add(deviceId);
  if (!db) return set;
  const eudiHash = findEudiHashForDeviceId(deviceId);
  if (eudiHash) {
    // Support #64 (726n): Speicher-/Cloud-Geräte (Nest, is_storage_device=1) sind
    // KEINE interaktiven Geräte — sie nehmen keine Anrufe/Pushes an und dürfen kein
    // Anruf-Ziel/Familien-Verbund-Mitglied werden (sonst klingelt beim Verwalter-
    // Anruf ein Speicher-Knoten mit, der nie rangeht). Diese Funktion liefert die
    // INTERAKTIVEN Geräte der Person; Cloud/Nest-Pfade zählen Speicher-Geräte über
    // eigene `is_storage_device = 1`-Abfragen (die übrigen Enumerier-Pfade filtern
    // `is_storage_device = 0` ohnehin schon explizit).
    const rows = db.exec(
      `SELECT device_id FROM eudi_identity_link WHERE eudi_hash = ? AND is_separated = 0 AND is_storage_device = 0`,
      [eudiHash]
    );
    if (rows.length) for (const [id] of rows[0].values) set.add(id);
  }
  return set;
}

/**
 * Support #64 (726): Alle Geräte EINER Person — der eudi-Cluster PLUS die
 * Geräte mit derselben server-vergebenen AL-ID. Der eudi-Cluster
 * ({@link getLinkedDeviceIds}) verliert Geister-/Alt-Geräte, die aus
 * `eudi_identity_link` gefallen sind (Konto-Gerät entfernt/zurückgesetzt), deren
 * `al_id_registry`-Eintrag → AL-ID aber bleibt: Ein Verwalter mit einem solchen
 * Alt-Gerät erschien beim Kind DOPPELT, weil die Verbund-Gruppe das Alt-Gerät nie
 * enthielt und der Personen-Merge im Client es nicht falten konnte.
 *
 * Die AL-ID ist pro Konto-Anker (`al_id_account_anchor`, eudi_hash → al_id)
 * EINDEUTIG und server-vergeben (`assignAlIdIfAbsent`) — zwei `person`-Geräte mit
 * derselben AL-ID sind beweisbar dieselbe Person, unfälschbar (der Client kann
 * seine AL-ID nicht frei setzen). Nur für die berechtigte, server-autoritative
 * Familien-Auflösung genutzt (family_verbuende), nicht fürs Anruf-Fan-out.
 *
 * EISERNE REGEL: reine Ableitung aus schon vorhandenen Server-Tatsachen
 * (eudi-Anker + AL-ID-Register), NICHTS wird gespeichert.
 */
function getAccountLinkedDeviceIds(deviceId) {
  const set = getLinkedDeviceIds(deviceId);
  if (!db || !deviceId) return set;
  try {
    const alRows = db.exec(
      `SELECT al_id FROM al_id_registry WHERE device_id = ? AND kind = 'person' LIMIT 1`,
      [deviceId]
    );
    const alId = alRows.length && alRows[0].values.length ? alRows[0].values[0][0] : null;
    if (alId) {
      const sib = db.exec(
        `SELECT device_id FROM al_id_registry WHERE al_id = ? AND kind = 'person'`,
        [alId]
      );
      if (sib.length) for (const [id] of sib[0].values) set.add(id);
    }
  } catch { /* AL-ID-Register nicht verfügbar → nur eudi-Cluster */ }
  return set;
}

/**
 * Aufgabe 79: Ist das Gerät `requesterId` Verwalter des Kindes mit den
 * Verwalter-IDs `v1`/`v2`? Matcht gegen ALLE verknüpften Geräte desselben
 * EUDI-Hashes — so darf jedes Gerät desselben Menschen das Kind verwalten.
 * Striktes Matching: nur Geräte DESSELBEN Hashes zählen, keine fremden IDs.
 */
function isGuardianMatch(requesterId, v1, v2) {
  if (!requesterId) return false;
  if (v1 === requesterId || v2 === requesterId) return true;
  const linked = getLinkedDeviceIds(requesterId);
  return (v1 != null && linked.has(v1)) || (v2 != null && linked.has(v2));
}

/**
 * 987 (Aras-Grundsatz aus 921): Ab dieser Altersfreigabe ist das Kind
 * eigenständig — der Verwalter kann an seinem Konto nichts mehr einstellen.
 */
const SELF_DETERMINATION_FSK = 12;

/**
 * DIE eine Server-Regel für „ab 12 bestimmt das Kind selbst" (987).
 *
 * Ab FSK 12 hat das Kind sein (später EUDI-verbürgtes) eigenes Alter; ab da wird
 * JEDER Verwalter-Auftrag an seinem Konto abgewiesen — Einstellungen, Profil,
 * Kontakt-Freigabe, Kalender-Freigabe, Datenexport. NICHT betroffen ist das Lösen
 * der Verknüpfung: das darf jede Seite jederzeit (Aras 987k), dort steht
 * bewusst KEIN Riegel.
 *
 * Kontoweit gemessen (`getAccountFsk`, Aufgabe 36) und nicht nur an der eigenen
 * Zeile: hat ein Kind zwei Geräte und weist sich auf einem als 12+ aus, ist der
 * MENSCH eigenständig — sonst bliebe das zweite Gerät ein offenes Hintertürchen
 * für genau die Aufträge, die diese Regel verbietet.
 */
function isChildSelfDetermined(childId) {
  return getAccountFsk(childId) >= SELF_DETERMINATION_FSK;
}

/**
 * 987b: Effektive Kind-Schalter — DIE Lese-Stelle für `nickname_self_edit`,
 * `calls_enabled` und `max_call_participants`.
 *
 * Der Grund, warum es diesen Umweg gibt: die drei Werte stehen als Spalten in
 * `user_auth` und bleiben dort stehen, wenn ein Kind auf 12 hochstuft. Nimmt man
 * dem Verwalter ab 12 den Hebel, ohne hier die Voreinstellung zu drehen, friert
 * sein letzter Stand ein — ein Kind, dem mit 11 das Anrufen abgeschaltet wurde,
 * käme mit 12 nie wieder heran, weil niemand den Schalter mehr umlegen darf.
 * Ab FSK 12 gilt deshalb die Voreinstellung des eigenständigen Kontos: Spitzname
 * frei, Anrufe an, kein Teilnehmer-Deckel (der Wert der Mesh-Grenze wirkt im
 * Haus-Beitritt wie „keine Begrenzung", siehe dort).
 *
 * Die Spalten bleiben unangetastet — greift die Verwalter-Aufsicht je wieder
 * (Konto fällt unter 12), gilt der alte Wert erneut. Gleiches Muster wie
 * `loadChildWorldMode` auf dem Gerät.
 */
function effectiveChildSwitches(childId, nicknameSelfEdit, callsEnabled, maxCallParticipants) {
  if (isChildSelfDetermined(childId)) {
    return {
      nickname_self_edit: true,
      calls_enabled: true,
      max_call_participants: MAX_SPACE_CALL_PARTICIPANTS,
    };
  }
  return {
    nickname_self_edit: !!nicknameSelfEdit,
    calls_enabled: !!callsEnabled,
    max_call_participants: maxCallParticipants ?? 2,
  };
}

/**
 * 987: Einheitliche Abweisung eines Verwalter-Auftrags an einem eigenständigen
 * Kind-Konto. Gleicher Fehlercode wie der FSK-Riegel seit 694
 * (`child_self_verified`) — die Clients kennen ihn schon.
 */
function denyChildSelfDetermined(res, message) {
  res.writeHead(403, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({
    error: 'child_self_verified',
    message: message || 'Ab FSK 12 bestimmt das Kind selbst — kein Verwalter-Eingriff.',
  }));
}

/**
 * Aufgabe 986: Kanonische, MITSIGNIERTE Form der drei Kind-Schalter aus
 * POST /child-settings. Ein nicht mitgeschicktes Feld (`undefined`) zählt als
 * `-` (= dieser Aufruf rührt den Schalter nicht an) — genau wie im Handler, der
 * nur definierte Felder schreibt.
 *
 * Warum die Werte mit in die Signatur: sonst deckte sie nur „ein Verwalter hat
 * IRGENDWAS an diesem Kind gesetzt". Ein abgefangener Aufruf ließe sich dann
 * innerhalb des 5-Minuten-Fensters auf einen anderen Schalter ummünzen
 * (Anrufe an → aus). Mit den Werten im signierten String bricht jede
 * Veränderung die Signatur.
 *
 * Spiegelbild von `childSwitchesSignedValues` in
 * `src/app/lib/child-switches-send.ts` — beide Seiten müssen zeichengleich
 * bleiben, sonst scheitert jede Anfrage mit `invalid_signature`.
 */
function childSwitchesSignedValues(nicknameSelfEdit, callsEnabled, maxCallParticipants) {
  const flag = (v) => (v === undefined ? '-' : (v ? '1' : '0'));
  const num = (v) => (v === undefined ? '-' : String(v));
  return `nickname_self_edit=${flag(nicknameSelfEdit)}`
    + `|calls_enabled=${flag(callsEnabled)}`
    + `|max_call_participants=${num(maxCallParticipants)}`;
}

/**
 * Aufgabe 79 (Sub b): Eine Kind-Änderung (Verknüpfung, Profil) an ALLE
 * verknüpften Geräte desselben Verwalter-Menschen pushen, nicht nur an das
 * auslösende Gerät — so sieht das zweite Gerät neue/geänderte Kinder sofort.
 * Online → WebSocket, offline → inhaltsfreier Weck-Ruf (379a: kein Inbox-Puffer
 * mehr). `excludeId` lässt das auslösende Gerät aus.
 */
function pushToGuardianDevices(guardianDeviceId, payload, excludeId) {
  const data = typeof payload === 'string' ? payload : JSON.stringify(payload);
  for (const id of getLinkedDeviceIds(guardianDeviceId)) {
    if (excludeId && id === excludeId) continue;
    const sockets = onlineUsers.get(id);
    let delivered = false;
    if (sockets) {
      for (const ws of sockets) { if (ws.readyState === 1) { try { ws.send(data); delivered = true; } catch {} } }
    }
    // 379a: offline → kein 24-h-Puffer mehr, nur Weck-Ruf. Das auslösende Gerät
    // reicht die Änderung beim nächsten direkten Treffen über den Geräte-Sync nach.
    if (!delivered) wakeupTargetDevices(id);
  }
}

// 372/379a: pushToGuardianDevices ist seit dem Puffer-Teardown selbst live-only —
// die frühere Sonder-Variante pushToGuardianDevicesLive ist damit nur noch ein
// Alias (ohne excludeId) und bleibt für die Kind-Bridge-Aufrufstelle erhalten.
function pushToGuardianDevicesLive(guardianDeviceId, payload) {
  pushToGuardianDevices(guardianDeviceId, payload);
}

/**
 * Aufgabe 503: Die Verwalter-Beziehung (guardian_1/2) und die FSK-Stufe sind ein
 * Merkmal des MENSCHEN (EUDI-Hash), nicht des einzelnen Geräts. Sie liegen aber
 * pro `device_id` in `user_auth`. Linkt ein Kind ein ZWEITES Gerät (/identity/link),
 * bekam dessen frische user_auth-Zeile nur `eudi_hash` — KEINEN Verwalter und
 * fsk_stufe = 0 (Default). Folge: (1) der Verwalter sah das zweite Gerät nicht
 * (linked_children matcht nur Zeilen mit guardian_1/2), (2) das zweite Gerät wusste
 * nichts von seinem Verwalter und entging damit allen Kinderschutz-Sperren
 * (Kind-Lock, FSK-Filter, Kontakt-Freigabe-Bridge).
 *
 * Diese Funktion zieht Verwalter + FSK von einer guardian-tragenden, nicht-
 * abgespaltenen Geschwister-Zeile desselben EUDI-Hashes auf das neue Gerät. Sie
 * läuft auf JEDEM /identity/link, ist für Erwachsenen-Konten (keine Geschwister-
 * Zeile mit Verwalter) ein No-op und gibt dann `null` zurück. Bei einem Kind-Konto
 * gibt sie die Verwalter-IDs zurück, damit der Aufrufer deren Geräte benachrichtigen
 * kann (linked_children nachladen). Abgespaltene Geräte (is_separated = 1, eigener
 * Profil-Cluster) syncen bewusst nicht mit und werden hier weder gelesen noch
 * geschrieben.
 */
function propagateGuardianToNewDevice(eudiHash, newDeviceId) {
  if (!eudiHash || !newDeviceId || !db) return null;
  try {
    // Geschwister-Zeile mit gesetztem Verwalter. Eine alters-verifizierte Stufe
    // (fsk > 0) gewinnt vor einer 0, damit das neue Gerät nicht unverifiziert bleibt.
    const sib = db.exec(
      `SELECT ua.guardian_1, ua.guardian_2, ua.fsk_stufe
         FROM eudi_identity_link eil
         JOIN user_auth ua ON ua.device_id = eil.device_id
        WHERE eil.eudi_hash = ? AND eil.is_separated = 0
          AND eil.device_id != ?
          AND (ua.guardian_1 IS NOT NULL OR ua.guardian_2 IS NOT NULL)
        ORDER BY (ua.fsk_stufe > 0) DESC, ua.fsk_stufe ASC
        LIMIT 1`,
      [eudiHash, newDeviceId]
    );
    if (!sib.length || !sib[0].values.length) return null;
    const [g1, g2, fsk] = sib[0].values[0];
    if (!g1 && !g2) return null;
    const now = new Date().toISOString();
    const exists = db.exec(`SELECT 1 FROM user_auth WHERE device_id = ?`, [newDeviceId]);
    if (exists.length && exists[0].values.length) {
      db.run(
        `UPDATE user_auth SET guardian_1 = ?, guardian_2 = ?, fsk_stufe = ? WHERE device_id = ?`,
        [g1 ?? null, g2 ?? null, fsk ?? 0, newDeviceId]
      );
    } else {
      db.run(
        `INSERT INTO user_auth (device_id, eudi_hash, guardian_1, guardian_2, fsk_stufe, letzter_heartbeat)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [newDeviceId, eudiHash, g1 ?? null, g2 ?? null, fsk ?? 0, now]
      );
    }
    return [g1, g2].filter(Boolean);
  } catch {
    return null;
  }
}



/**
 * Aufgabe 1226a: Live-Broadcast an alle verknüpften Geräte unter eudiHash, dass
 * sich der Wolke-Speicher-Modus eines Geräts geändert hat. Empfänger spiegeln
 * lokal und entscheiden, ob sie ihren IndexedDB-Cache angreifen müssen
 * (Speicher → Abbild = Cache räumen + Replica-Drop ans Server).
 */
function pushCloudDeviceModeChanged(eudiHash, targetDeviceId, mode) {
  if (!eudiHash || !targetDeviceId) return;
  const linked = db.exec(
    `SELECT device_id FROM eudi_identity_link
     WHERE eudi_hash = ? AND is_separated = 0`,
    [eudiHash]
  );
  if (!linked.length || !linked[0].values.length) return;
  const payload = JSON.stringify({
    type: 'cloud_device_mode_changed',
    target_device_id: targetDeviceId,
    mode,
    timestamp: new Date().toISOString(),
  });
  for (const row of linked[0].values) {
    const id = row[0];
    const sockets = onlineUsers.get(id);
    if (!sockets) continue;
    for (const ws of sockets) {
      if (ws.readyState === 1) {
        try { ws.send(payload); } catch {}
      }
    }
  }
}

// 524a A6a: Replica-Bookkeeping und Datei-Tag-Helfer entfernt — beides liegt
// client-seitig im lokalen Wolke-Index (cloud-index-sync.ts).

// ── Push Wakeup Sender (ARE-345) ────────────────────────────────────────────

const FCM_SERVICE_ACCOUNT_PATH = process.env.FCM_SERVICE_ACCOUNT_PATH || '/home/node/app/data/fcm-service-account.json';

// FCM HTTP v1 — Service-Account beim Start einlesen, OAuth-Access-Token cachen
let fcmServiceAccount = null;
let fcmAccessToken = null; // { token, expiresAt }
try {
  if (existsSync(FCM_SERVICE_ACCOUNT_PATH)) {
    fcmServiceAccount = JSON.parse(readFileSync(FCM_SERVICE_ACCOUNT_PATH, 'utf8'));
    if (!fcmServiceAccount.client_email || !fcmServiceAccount.private_key || !fcmServiceAccount.project_id) {
      console.error('[fcm] Service-Account-JSON unvollständig (client_email/private_key/project_id fehlt)');
      fcmServiceAccount = null;
    } else {
      console.log(`[fcm] Service-Account geladen: project=${fcmServiceAccount.project_id}`);
    }
  } else {
    console.log(`[fcm] kein Service-Account unter ${FCM_SERVICE_ACCOUNT_PATH} — FCM-Wakeups deaktiviert`);
  }
} catch (e) {
  console.error('[fcm] Service-Account-Laden fehlgeschlagen:', e.message);
  fcmServiceAccount = null;
}

function base64Url(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function fetchFcmAccessToken() {
  if (!fcmServiceAccount) return null;
  const nowSec = Math.floor(Date.now() / 1000);
  if (fcmAccessToken && fcmAccessToken.expiresAt - 300 > nowSec) return fcmAccessToken.token;

  const header = base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = base64Url(JSON.stringify({
    iss: fcmServiceAccount.client_email,
    scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: 'https://oauth2.googleapis.com/token',
    iat: nowSec,
    exp: nowSec + 3600,
  }));
  const signingInput = `${header}.${claims}`;

  const pem = fcmServiceAccount.private_key
    .replace(/-----BEGIN PRIVATE KEY-----/, '')
    .replace(/-----END PRIVATE KEY-----/, '')
    .replace(/\s+/g, '');
  const pkcs8 = Uint8Array.from(Buffer.from(pem, 'base64'));
  const key = await globalThis.crypto.subtle.importKey(
    'pkcs8', pkcs8,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false, ['sign']
  );
  const sig = await globalThis.crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(signingInput)
  );
  const jwt = `${signingInput}.${base64Url(new Uint8Array(sig))}`;

  const resp = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: jwt,
    }),
  });
  if (!resp.ok) {
    const text = await resp.text().catch(() => '');
    console.error(`[fcm] OAuth-Token-Abruf fehlgeschlagen: ${resp.status} ${text}`);
    return null;
  }
  const json = await resp.json();
  fcmAccessToken = { token: json.access_token, expiresAt: nowSec + (json.expires_in || 3600) };
  return fcmAccessToken.token;
}

/**
 * Sendet einen leeren FCM-Wakeup-Push (kein Titel, kein Body, kein Inhalt).
 * Nutzt FCM HTTP v1 API — Daten-Message mit hoher Priorität, kein Notification-Block.
 *
 * @param kind Optionaler Typ-Hinweis OHNE Inhalt (446d). 'message' markiert ein
 *   Nachrichten-Wecksignal, damit die native Hülle bei gesperrtem/beendetem
 *   Gerät selbst eine inhaltsfreie „Du hast eine neue Nachricht"-Benachrichtigung
 *   zeigen kann (der WAKEUP-Broadcast erreicht die App dort nicht mehr). Trägt
 *   weiterhin KEINEN Absender und KEINEN Text — nur „dies war eine Nachricht".
 * @param test Markiert den Selbst-Test der Benachrichtigungen (nur an das eigene
 *   Gerät möglich, siehe /push/wakeup). Die Hülle zeigt daraufhin
 *   „Test-Benachrichtigung" statt der echten Typ-Meldung — sonst suchte der
 *   Nutzer nach einer Nachricht, die es nie gab. Ebenfalls inhaltsfrei.
 * @param blind Verschleierte Kennung des Paar-Raums Absender↔Empfänger
 *   (`{rn, rt}` aus {@link blindCallRoom}). Damit weiß das geweckte Gerät, WER
 *   es erreichen will, ohne dass der Push-Vermittler das mitliest — es kann den
 *   Absender daraufhin selbst zurückwecken („ich bin wach, schick jetzt"), was
 *   die eigentliche Zustellung erst möglich macht, wenn dessen App inzwischen
 *   eingefroren/beendet ist. Wie beim Anruf (905a) ist das Paar pro Push frisch
 *   gewürfelt und für Google bedeutungslos.
 */
async function sendFcmWakeup(token, kind = null, notify = null, test = false, blind = null) {
  if (!fcmServiceAccount) return { gone: false };
  const accessToken = await fetchFcmAccessToken();
  if (!accessToken) return { gone: false };
  const url = `https://fcm.googleapis.com/v1/projects/${fcmServiceAccount.project_id}/messages:send`;
  // Leerer Trigger — kein Nachrichteninhalt; optional nur der Typ-Hinweis.
  // FCM-Datenfelder sind Zeichenketten — der Test-Marker daher '1', nicht true.
  const data = kind ? { _t: 'wakeup', kind } : { _t: 'wakeup' };
  if (test) data.test = '1';
  if (blind && blind.rn && blind.rt) { data.rn = blind.rn; data.rt = blind.rt; }
  // 459f: ZUVERLÄSSIGE Anzeige. Ein reiner data-Push muss von der App selbst zur
  // Anzeige gebracht werden — dazu muss Android die App aus dem Tiefschlaf wecken,
  // was Doze/Akku-Manager unregelmäßig blockieren (Aras' „mal kommt's, mal nicht").
  // Mit einem notification-Display-Push zeigt das Android-SYSTEM die Meldung
  // direkt an, OHNE die App zu wecken → zuverlässig auch am gesperrten/beendeten
  // Gerät. `notify` (Titel/Text/Kanal) setzt der /push/wakeup-Pfad nach den
  // gespiegelten Empfänger-Einstellungen; fehlt es, bleibt es beim stillen
  // data-Wecksignal (z.B. reiner P2P-Reconnect-Trigger).
  const message = { token, data, android: { priority: 'HIGH' } };
  if (notify) {
    message.notification = { title: notify.title, body: notify.body };
    message.android.notification = {
      channel_id: notify.channel || 'aregoland_messages',
      notification_priority: 'PRIORITY_HIGH',
      // Eine Meldung pro Welle: gleicher Tag ersetzt die vorige (kein Stapel).
      tag: 'aregoland-message',
    };
  }
  const resp = await fetch(url, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ message }),
  });
  if (!resp.ok && resp.status === 401) {
    fcmAccessToken = null; // Token abgelaufen oder revoked — beim nächsten Versuch neu holen
  }
  // `ok` sagt, ob Google die Nachricht ANGENOMMEN hat. Ohne diese Angabe zählten
  // Aufrufer jeden Versuch als Erfolg — auch einen abgelehnten. Genau das ließ
  // den Test-Weckruf „gesendet" melden, während gar nichts rausging.
  // 876: FCM antwortet mit 404 (`UNREGISTERED`), wenn das Geräte-Token nicht mehr
  // existiert — App deinstalliert, Gerät zurückgesetzt, Token rotiert. Meldung an
  // den Aufrufer, damit er die tote Zeile abräumen kann (Gegenstück zum `gone` des
  // Web-Push-Wegs). Nur 404: ein 400 kann auch am Nachrichten-Aufbau liegen und
  // würde sonst gültige Token löschen.
  return { gone: resp.status === 404, ok: resp.ok };
}

/**
 * Verschleiert die Anruf-Raum-Kennung für den Google-Push (905a).
 *
 * Die Raum-ID IST die Beziehung: `deriveRoomId(a, b)` sind beide Arego-IDs,
 * sortiert und mit `:` verbunden. FCM-Datenfelder sind NICHT Ende-zu-Ende
 * verschlüsselt — stand `room` dort im Klartext, las Google bei JEDEM Anruf-
 * Weckruf mit, wer wen anruft, mit eigenem Zeitstempel. Genau diese Spur soll
 * nicht mehr abfallen.
 *
 * Statt des Raums gehen zwei kurzlebige Zufallswerte raus:
 *   • `rn` — frischer Zufalls-Wert (Nonce), pro Push neu gewürfelt.
 *   • `rt` — SHA-256(rn ‖ 0x00 ‖ room), auf 16 Byte gekürzt.
 * Für Google ist das bei jedem Push ein anderes, bedeutungsloses Paar — selbst
 * Klingeln und Rücknahme desselben Anrufs sehen unverwandt aus. Das
 * Empfangsgerät rechnet `rt` gegen die Räume nach, die es ohnehin kennt, und
 * findet so seinen Raum wieder (CallRoomToken.kt / call-room-token.ts).
 *
 * EISERNE REGEL: Hier wird NICHTS gespeichert — `rn` entsteht beim Senden und ist
 * danach vergessen. Der Server muss sich keine Zuordnung merken, weil das
 * Empfangsgerät die Kennung allein aus seinem eigenen Wissen auflöst.
 *
 * Der Web-Push-Weg bleibt beim Klartext-`room`: dort ist die Nutzlast nach
 * RFC 8291 für den Push-Dienst unlesbar verschlüsselt, es fällt also nichts ab.
 *
 * 956: Dasselbe Verfahren trägt jetzt auch den Paar-Raum des NACHRICHTEN-Weckrufs
 * (`/push/wakeup`) — das geweckte Gerät muss wissen, WER es erreichen will, um den
 * Absender zurückwecken zu können; der Push-Vermittler soll es weiterhin nicht
 * wissen. Der Name blieb (er verschleiert einen Raum, nicht nur einen Anruf).
 */
function blindCallRoom(room) {
  const rn = nodeRandomBytes(12).toString('base64url');
  const rt = nodeCreateHash('sha256')
    .update(`${rn}\u0000${String(room)}`, 'utf8')
    .digest()
    .subarray(0, 16)
    .toString('base64url');
  return { rn, rt };
}

/**
 * Sendet einen High-Priority-FCM-Anruf-Push (84a, Variante A — datensparsam).
 * Inhaltsfrei: NUR die verschleierte Raum-Kennung (905a: `rn`/`rt` statt `room`)
 * — KEIN Name, KEIN Foto, und kein Hinweis auf die Beteiligten. Die native Hülle
 * zeigt daraus eine generische „Eingehender Anruf"-Benachrichtigung (84b);
 * Name/Foto erscheinen erst, sobald die App per P2P verbunden ist.
 *
 * action='cancel' (424n): schickt statt dessen { _t:'callcancel' } — der
 * Anrufer hat aufgelegt, BEVOR der Angerufene angenommen hat. Die native Hülle
 * (bzw. der Service Worker) räumt die noch klingelnde Benachrichtigung weg, so
 * dass das Gerät des Angerufenen nicht endlos weiterklingelt.
 *
 * action='reject' (440an): Gegenstück in die andere Richtung — der Angerufene hat
 * ABGELEHNT. Schickt { _t:'callreject' } an die Geräte des ANRUFERS, damit
 * dessen Wähl-/Klingel-Bildschirm sofort verstummt und „Anruf abgelehnt" zeigt,
 * auch wenn die P2P-Verbindung zwischen beiden noch gar nicht stand (genau der
 * Fall, in dem das Ablehnen-Signal über den P2P-Kanal nicht ankam und der Anrufer
 * endlos weiterklingelte). Symmetrisch zur 440m-Klasse „aufgelegt → sofort weg".
 */
async function sendFcmCall(token, room, action = 'ring', callType = 'audio') {
  if (!fcmServiceAccount) return { ok: false, status: 0, reason: 'no_service_account' };
  const accessToken = await fetchFcmAccessToken();
  if (!accessToken) return { ok: false, status: 0, reason: 'no_access_token' };
  const url = `https://fcm.googleapis.com/v1/projects/${fcmServiceAccount.project_id}/messages:send`;
  // 905a: Die Raum-Kennung geht NICHT im Klartext über Google. Statt `room` reisen
  // zwei kurzlebige Zufallswerte mit, die nur das Empfangsgerät auflösen kann.
  const { rn, rt } = blindCallRoom(room);
  // 448ab: Beim Klingeln (action 'ring') die Anruf-Art mitschicken, damit die
  // native Hülle „Eingehender Videoanruf" statt nur „Eingehender Anruf" zeigt.
  const data = action === 'cancel'
    ? { _t: 'callcancel', rn, rt }
    : action === 'reject'
      ? { _t: 'callreject', rn, rt }
      : action === 'accept'
        ? { _t: 'callaccept', rn, rt }
        : { _t: 'call', rn, rt, callType: callType === 'video' ? 'video' : 'audio' };
  let resp;
  try {
    resp = await fetch(url, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        message: {
          token,
          data,
          android: { priority: 'HIGH' },
        },
      }),
    });
  } catch (err) {
    // 538g: Netzfehler beim FCM-Versand sichtbar machen (Diagnose).
    return { ok: false, status: 0, reason: String(err && err.message || err) };
  }
  if (!resp.ok && resp.status === 401) {
    fcmAccessToken = null;
  }
  // 538g: Status zurückgeben, damit /push/call protokollieren kann, ob FCM die
  // Nachricht angenommen hat (200) oder den Token abgelehnt hat (4xx).
  let reason;
  if (!resp.ok) {
    try { reason = (await resp.text()).slice(0, 200); } catch { reason = undefined; }
  }
  return { ok: resp.ok, status: resp.status, reason };
}

// 550a: verifyCallPermit ENTFERNT. Der Server gatet einen Anruf an ein Kind nicht
// mehr über einen vorgelegten Erlaubnis-Schein — er weiß nichts über „wer mit wem".
// Das Gate liegt jetzt allein auf dem Empfänger-Gerät (Kontaktliste: „kenne ich
// dich?", FSK-0/6 nur Verwalter-Kontakte, ab FSK 12 entscheidet das Kind). Aras 550a.

// ── Verwalter Rate Limiting ──────────────────────────────────────────────────
function checkGuardianRateLimit(guardianId, kategorie) {
  const now = Date.now();
  const hourAgo = now - 3_600_000;
  if (!guardianRateLimit.has(guardianId)) {
    guardianRateLimit.set(guardianId, { total: [], categories: {} });
  }
  const entry = guardianRateLimit.get(guardianId);
  entry.total = entry.total.filter(t => t > hourAgo);
  if (entry.total.length >= 20) return { allowed: false, reason: 'rate_limit_total' };
  if (!entry.categories[kategorie]) entry.categories[kategorie] = [];
  entry.categories[kategorie] = entry.categories[kategorie].filter(t => t > hourAgo);
  if (entry.categories[kategorie].length >= 5) return { allowed: false, reason: 'rate_limit_category' };
  entry.total.push(now);
  entry.categories[kategorie].push(now);
  return { allowed: true };
}

// ── Auth Middleware ───────────────────────────────────────────────────────────

// ── HTTP Server ──────────────────────────────────────────────────────────────
const server = createServer(async (req, res) => {
  cors(res);

  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

  // 1261d: Bundle-Integritaets-Pruefung (best-effort, blockt nie). Loggt
  // wenn ein Client einen unbekannten Bundle-Commit schickt — die UI zeigt
  // im Ueber-Screen einen weichen Hinweis. Vor allen anderen Routen, damit
  // jeder Request gepruegelt wird, auch /api/health und /version.
  inspectBundleCommitHeader(req);

  // GET /api/health
  if (req.method === 'GET' && req.url === '/api/health') {
    const body = JSON.stringify({ status: 'ok', timestamp: new Date().toISOString() });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(body);
    return;
  }

  // 1261a: GET /version — statisches Versions-Manifest pro Channel.
  // Liest zwei Dateien aus dem Daten-Volume, gemerged zu einer Antwort:
  //   * version-<INSTANCE_ID>.json   ← vom Frontend-Build geschrieben
  //   * native-version-<INSTANCE_ID>.json ← von desktop/android-release.sh geschrieben,
  //     erst NACH bestätigter Play-Veröffentlichung (nur nativeHardRequiredAfter von Hand)
  // Beide Dateien sind optional; fehlende Felder werden `null`.
  if (req.method === 'GET' && req.url === '/version') {
    const manifest = readJsonOrNull(VERSION_MANIFEST_PATH);
    const native = readJsonOrNull(NATIVE_VERSION_PATH);
    // 1261d: known-commits-Liste mitliefern, damit der Client lokal
    // entscheiden kann, ob sein Bundle als "signiert von Aregoland" gilt.
    const knownCommits = readKnownCommits().list;
    const body = JSON.stringify({
      channel: VERSION_CHANNEL,
      bundleHash: manifest?.hash ?? null,
      buildTime: manifest?.buildTimestamp ?? null,
      buildCommit: manifest?.buildCommit ?? null,
      bundleUrl: manifest?.bundleUrl ?? null,
      bundleSize: manifest?.bundleSize ?? null,
      // 799ae: signiertes Shell-Bundle für den eingebetteten OTA-Downloader
      // (799aa). Nur gesetzt, wenn der Build signieren konnte (Schlüssel da);
      // sonst null → die Hülle bleibt beim eingebetteten Bundle.
      shellBundleUrl: manifest?.shellBundleUrl ?? null,
      shellBundleSignature: manifest?.shellBundleSignature ?? null,
      nativeLatest: native?.nativeLatest ?? null,
      nativeHardRequiredAfter: native?.nativeHardRequiredAfter ?? null,
      knownCommits,
    });
    res.writeHead(200, {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    });
    res.end(body);
    return;
  }

  // 449c: GET /turn-credentials — kurzlebige TURN-Zugangsdaten.
  // Das HMAC-Geheimnis (TURN_SECRET) verlässt nie den Server. Antwort:
  // {username, credential, ttl, urls[]}. Ohne konfiguriertes Secret/Host →
  // 200 mit leerer urls-Liste, der Client nutzt dann nur STUN (kein Crash).
  if (req.method === 'GET' && req.url === '/turn-credentials') {
    // 550a: Eigener STUN (kein Google) wird immer mitgeliefert, sobald ein Host
    // konfiguriert ist — STUN braucht keine Zugangsdaten und greift auch ohne TURN.
    const stunUrls = STUN_HOST ? [`stun:${STUN_HOST}:3478`] : [];
    if (!TURN_SECRET || !TURN_HOST) {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ urls: [], stunUrls, ttl: 0 }));
      return;
    }
    const expiry = Math.floor(Date.now() / 1000) + TURN_TTL;
    // coturn erwartet "timestamp:beliebiger-string" — Nonce statt fester ID
    // (DSGVO: nicht rückverfolgbar).
    const nonce = nodeRandomBytes(8).toString('hex');
    const username = `${expiry}:${nonce}`;
    const credential = createHmac('sha1', TURN_SECRET).update(username).digest('base64');
    const urls = [
      `turn:${TURN_HOST}:3478`,
      `turn:${TURN_HOST}:3478?transport=tcp`,
      `turns:${TURN_HOST}:5349`,
    ];
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ username, credential, ttl: TURN_TTL, urls, stunUrls }));
    return;
  }

  // POST /code
  if (req.method === 'POST' && req.url === '/code') {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      try {
        const parsed = JSON.parse(body);
        const payload = parsed.payload;
        if (typeof payload !== 'string' || payload.length > 4096) {
          res.writeHead(400); res.end(); return;
        }
        // 366x: verschlüsselter Namens-Blob (`enc:sc1:`). Trägt NUR die
        // Namensfelder (Anzeige-Name + ggf. AL-ID) — der Server sieht nur
        // Ciphertext und reicht ihn beim Einlösen opak zurück. Der Public-Key
        // reist daneben im Klartext-Payload (er ist nicht geheim, 554; kein
        // MITM-Anker im Pairing).
        const sealed = typeof parsed.sealed === 'string' && parsed.sealed.length <= 8192
          ? parsed.sealed : null;
        // 366x: Der Client erzeugt den Code jetzt selbst (er muss ihn zum Sealen
        // des Namens kennen, bevor er registriert). Wir akzeptieren einen gültig
        // geformten Client-Code, sofern er nicht mit einem noch gültigen Code
        // kollidiert (409 → Client probiert einen neuen). Ohne Client-Code: alter
        // Weg (Server vergibt) für Rückwärts-Kompatibilität.
        const now = Date.now();
        let code = typeof parsed.code === 'string' && /^[A-Z2-9]{6}$/.test(parsed.code)
          ? parsed.code : null;
        if (code) {
          const inMem = codes.get(code);
          let taken = !!(inMem && inMem.expires > now);
          if (!taken) {
            try {
              const rows = db.exec(`SELECT expires FROM pairing_codes WHERE code = ?`, [code]);
              if (rows[0]?.values?.length && rows[0].values[0][0] > now) taken = true;
            } catch {}
          }
          if (taken) {
            res.writeHead(409, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'code_taken' }));
            return;
          }
        } else {
          code = generateCode();
        }
        // TTL 5 Min (Aras, 554). Kürzeres Fenster = weniger lingerndes Ciphertext
        // (Namens-Blob) und kleineres Zeitfenster für den Einmal-Code.
        const expires = now + 300_000;
        codes.set(code, { payload, expires, sealed });
        // 358n: auch dauerhaft ablegen, damit ein Deploy den Code nicht wischt.
        try { db.run(`INSERT OR REPLACE INTO pairing_codes (code, payload, expires, sealed) VALUES (?, ?, ?, ?)`, [code, payload, expires, sealed]); } catch {}
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ code }));
      } catch { res.writeHead(400); res.end(); }
    });
    return;
  }

  // GET /code/:code  (6-Zeichen-Kurzcode; QR trägt denselben Code)
  const codeMatch = req.method === 'GET' && req.url?.match(/^\/code\/([A-Z2-9]{6})$/i);
  if (codeMatch) {
    const code = codeMatch[1].toUpperCase();
    let entry = codes.get(code);
    // 358n: nach einem Neustart ist die Map leer — dann aus der DB nachladen.
    if (!entry) {
      try {
        const rows = db.exec(`SELECT payload, expires, sealed FROM pairing_codes WHERE code = ?`, [code]);
        if (rows[0]?.values?.length) entry = { payload: rows[0].values[0][0], expires: rows[0].values[0][1], sealed: rows[0].values[0][2] };
      } catch {}
    }
    if (!entry || entry.expires < Date.now()) { res.writeHead(404); res.end(); return; }
    codes.delete(code);
    try { db.run(`DELETE FROM pairing_codes WHERE code = ?`, [code]); } catch {}
    res.writeHead(200, { 'Content-Type': 'application/json' });
    // 366x: den verschlüsselten Namens-Blob mitgeben, falls vorhanden.
    res.end(JSON.stringify({ payload: entry.payload, ...(entry.sealed ? { sealed: entry.sealed } : {}) }));
    return;
  }

  // 1263a: POST /sym-pairing/:targetId
  // Sym-Pairing-Handshake-Lieferung über HTTP statt Temp-WS (vorher: fire-and-
  // forget, kein Erfolgssignal). Body: { payload: <ContactSharePayload-Base64>,
  // signature, timestamp }. Antwort: 202 mit { delivered, buffered, viaFallback }
  // — Sender sieht klar, ob live, gepuffert oder Multi-Device-Fallback. 400 bei
  // kaputtem Body.
  //
  // Aufgabe 306: Eigentümer-Nachweis. Ohne Auth konnte jeder, der eine fremde
  // Arego-ID kennt, sich per Sym-Pairing als gegenseitiger Kontakt beim Opfer
  // einschleusen (Impersonation/Phishing). Jetzt MUSS der Anfragende beweisen,
  // dass er wirklich die im Payload einschleusende ID ist: Signatur über
  // `sym-pairing|<senderId>|<targetId>|<timestamp>` (±5 min, gegen Replay),
  // geprüft gegen den Verzeichnis-Schlüssel ODER den selbst-zertifizierenden
  // Public-Key aus dem Payload (deriveDeviceIdFromJwk). Plus Rate-Limit
  // 10/min pro Sender. Der senderId/publicKeyJwk kommen aus dem dekodierten
  // ContactSharePayload — kein Doppel-Versand nötig.
  const symPairingMatch = req.method === 'POST' && req.url?.match(/^\/sym-pairing\/([^/]+)$/);
  if (symPairingMatch) {
    const targetId = sanitizeId(decodeURIComponent(symPairingMatch[1]));
    if (!targetId) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid_target' }));
      return;
    }
    try {
      const body = await readBody(req);
      const parsed = JSON.parse(body || '{}');
      const payload = typeof parsed.payload === 'string' ? parsed.payload : null;
      if (!payload || payload.length > 4096) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_payload' }));
        return;
      }
      // Sender-Identität aus dem ContactSharePayload (base64 JSON) ziehen — der
      // Server prüft so, dass der Anfragende der einschleusenden ID gleicht.
      let share;
      try { share = JSON.parse(Buffer.from(payload, 'base64').toString('utf8')); } catch { share = null; }
      const senderId = share && typeof share.deviceId === 'string' ? sanitizeId(share.deviceId) : null;
      const senderJwk = share && share.publicKeyJwk && typeof share.publicKeyJwk === 'object' ? share.publicKeyJwk : null;
      if (!senderId || !senderJwk) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_payload' }));
        return;
      }
      const signature = typeof parsed.signature === 'string' ? parsed.signature : null;
      const timestamp = typeof parsed.timestamp === 'number' ? parsed.timestamp : NaN;
      if (!signature || !Number.isFinite(timestamp)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'signature_required' }));
        return;
      }
      if (Math.abs(Date.now() - timestamp) > 5 * 60 * 1000) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_skew' }));
        return;
      }
      const canonical = `sym-pairing|${senderId}|${targetId}|${timestamp}`;
      if (!(await verifyIdentityOwnership(senderId, signature, canonical, senderJwk))) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      // Rate-Limit: max 10 Pairings/Minute pro nachgewiesenem Sender.
      const now = Date.now();
      const recent = (symPairingRateLimit.get(senderId) || []).filter(t => t > now - 60_000);
      if (recent.length >= 10) {
        res.writeHead(429, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'rate_limit' }));
        return;
      }
      recent.push(now);
      symPairingRateLimit.set(senderId, recent);

      // 366x: optionaler verschlüsselter Namens-Blob — der Server reicht ihn
      // opak weiter (sieht nur Ciphertext, der Payload trägt keinen Namen mehr).
      const sealed = typeof parsed.sealed === 'string' && parsed.sealed.length <= 4096
        ? parsed.sealed : null;
      const envelope = JSON.stringify({ type: 'sym_pairing', payload, ...(sealed ? { sealed } : {}) });
      const result = deliverLiveOnly(targetId, envelope);
      res.writeHead(202, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        delivered: result.delivered,
        buffered: result.buffered,
        viaFallback: result.viaFallback,
      }));
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid_body' }));
    }
    return;
  }

  // 343a: POST /contact-request/:targetId
  // Kontakt-Anfrage-Lieferung. Spiegelbild zu /sym-pairing, aber der Empfänger
  // wird NICHT automatisch verbunden — er bekommt eine Anfrage und entscheidet
  // Ja/Nein/Blockieren. Body: { payload: <ContactSharePayload-Base64>, signature,
  // timestamp }. Antwort 202 mit { delivered, buffered, viaFallback }, 400 bei
  // kaputtem Body.
  //
  // Eigentümer-Nachweis (Aufgabe 306, gleiche Mechanik wie /sym-pairing): der
  // Anfragende MUSS beweisen, dass er die im Payload steckende ID ist — Signatur
  // über `contact-request|<senderId>|<targetId>|<timestamp>` (±5 min), geprüft
  // gegen Verzeichnis- ODER selbst-zertifizierenden Public-Key. Plus Rate-Limit
  // 10/min pro Sender. So kann niemand mit fremder Arego-ID Anfragen-Spam unter
  // falschem Namen verschicken.
  const contactRequestMatch = req.method === 'POST' && req.url?.match(/^\/contact-request\/([^/]+)$/);
  if (contactRequestMatch) {
    const targetId = sanitizeId(decodeURIComponent(contactRequestMatch[1]));
    if (!targetId) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid_target' }));
      return;
    }
    try {
      const body = await readBody(req);
      const parsed = JSON.parse(body || '{}');
      const payload = typeof parsed.payload === 'string' ? parsed.payload : null;
      if (!payload || payload.length > 4096) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_payload' }));
        return;
      }
      let share;
      try { share = JSON.parse(Buffer.from(payload, 'base64').toString('utf8')); } catch { share = null; }
      const senderId = share && typeof share.deviceId === 'string' ? sanitizeId(share.deviceId) : null;
      const senderJwk = share && share.publicKeyJwk && typeof share.publicKeyJwk === 'object' ? share.publicKeyJwk : null;
      if (!senderId || !senderJwk) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_payload' }));
        return;
      }
      const signature = typeof parsed.signature === 'string' ? parsed.signature : null;
      const timestamp = typeof parsed.timestamp === 'number' ? parsed.timestamp : NaN;
      if (!signature || !Number.isFinite(timestamp)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'signature_required' }));
        return;
      }
      if (Math.abs(Date.now() - timestamp) > 5 * 60 * 1000) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_skew' }));
        return;
      }
      const canonical = `contact-request|${senderId}|${targetId}|${timestamp}`;
      if (!(await verifyIdentityOwnership(senderId, signature, canonical, senderJwk))) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      // Rate-Limit: max 10 Anfragen/Minute pro nachgewiesenem Sender.
      const now = Date.now();
      const recent = (contactRequestRateLimit.get(senderId) || []).filter(t => t > now - 60_000);
      if (recent.length >= 10) {
        res.writeHead(429, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'rate_limit' }));
        return;
      }
      recent.push(now);
      contactRequestRateLimit.set(senderId, recent);

      // 418b: Persönlicher Kontakt-Block auf EUDI-Hash-Ebene. Hat das Ziel den
      // Absender (oder ein anderes Profil derselben Person) dauerhaft blockiert,
      // kommt die Anfrage nicht durch — auch mit frischer Aregoland-ID nicht, weil
      // der Block über den EUDI-Hash spiegelt. Antwort bewusst identisch zum
      // 343c-Schutzschalter (`requests_disabled`): der Absender kann nicht
      // unterscheiden, ob er gezielt blockiert ist oder das Ziel generell keine
      // Anfragen Unbekannter annimmt — kein Block-Status-Leak an die geblockte
      // Person. Geht der Policy-Prüfung voraus, damit der Block unabhängig von der
      // accept_unknown_requests-Einstellung greift.
      if (isContactBanned(targetId, senderId)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'requests_disabled' }));
        return;
      }

      // 343c: Schutzschalter „Kontakt-Anfragen von Unbekannten". Steht er beim
      // Ziel auf aus (accept_unknown_requests = 0), wird NICHT zugestellt — der
      // Absender bekommt es offen angezeigt (403 requests_disabled), statt im
      // Dunkeln zu tappen. Fehlt ein user_auth-Eintrag, gilt der Default
      // „annehmen". Kind-Konten bleiben unberührt (Default 1): ihre Anfragen
      // laufen über die FSK-Treppe/Verwalter-Bridge (4.9 / 343d), nicht hier.
      const policyRows = db.exec(`SELECT accept_unknown_requests FROM user_auth WHERE device_id = ?`, [targetId]);
      if (policyRows.length && policyRows[0].values.length && policyRows[0].values[0][0] === 0) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'requests_disabled' }));
        return;
      }

      // 366x: optionaler verschlüsselter Namens-Blob — opak weitergereicht.
      const sealed = typeof parsed.sealed === 'string' && parsed.sealed.length <= 4096
        ? parsed.sealed : null;
      const envelope = JSON.stringify({ type: 'contact_request', payload, ...(sealed ? { sealed } : {}) });
      const result = deliverLiveOnly(targetId, envelope);
      res.writeHead(202, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        delivered: result.delivered,
        buffered: result.buffered,
        viaFallback: result.viaFallback,
      }));
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid_body' }));
    }
    return;
  }

  // 343c: Schutzschalter „Kontakt-Anfragen von Unbekannten" lesen/setzen.
  //   GET  /contact-request-policy/:id?sig=&ts=&pubkey=  → { accept: bool }
  //   POST /contact-request-policy  { deviceId, accept, signature, timestamp, publicKeyJwk? }
  // Eigentümer-Nachweis wie /join-requests / /whoami: Signatur über
  //   `contact-request-policy|<id>|<ts>`               (GET, nur lesen)
  //   `contact-request-policy|<id>|<accept?1:0>|<ts>`  (POST, schreiben)
  // ±5 min gegen Replay, geprüft via verifyIdentityOwnership (Verzeichnis-
  // Schlüssel ODER selbst-zertifizierender Public-Key — deckt auch IDs ohne
  // Verzeichnis-Eintrag ab). Server-seitig, weil /contact-request beim Senden
  // gegen dieses Flag prüft (der Ziel-Empfänger ist evtl. offline).
  const crPolicyGetMatch = req.method === 'GET' && req.url?.match(/^\/contact-request-policy\/([^/?]+)(?:\?(.*))?$/);
  if (crPolicyGetMatch) {
    try {
      const id = sanitizeId(decodeURIComponent(crPolicyGetMatch[1]));
      const qs = new URLSearchParams(crPolicyGetMatch[2] || '');
      const sig = qs.get('sig');
      const ts = qs.get('ts');
      const tsNum = ts != null ? Number(ts) : NaN;
      if (!id) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_id' }));
        return;
      }
      if (!sig || !Number.isFinite(tsNum)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'signature_required' }));
        return;
      }
      if (Math.abs(Date.now() - tsNum) > 5 * 60 * 1000) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_skew' }));
        return;
      }
      let pubkeyJwk = null;
      const pubkeyRaw = qs.get('pubkey');
      if (pubkeyRaw) { try { pubkeyJwk = JSON.parse(pubkeyRaw); } catch { pubkeyJwk = null; } }
      const canonical = `contact-request-policy|${id}|${ts}`;
      if (!(await verifyIdentityOwnership(id, sig, canonical, pubkeyJwk))) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const rows = db.exec(`SELECT accept_unknown_requests FROM user_auth WHERE device_id = ?`, [id]);
      const accept = !(rows.length && rows[0].values.length && rows[0].values[0][0] === 0);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ accept }));
    } catch {
      res.writeHead(500); res.end();
    }
    return;
  }
  if (req.method === 'POST' && req.url === '/contact-request-policy') {
    try {
      const body = await readBody(req);
      const parsed = JSON.parse(body || '{}');
      const id = typeof parsed.deviceId === 'string' ? sanitizeId(parsed.deviceId) : null;
      const accept = parsed.accept === true ? 1 : parsed.accept === false ? 0 : null;
      const signature = typeof parsed.signature === 'string' ? parsed.signature : null;
      const timestamp = typeof parsed.timestamp === 'number' ? parsed.timestamp : NaN;
      const publicKeyJwk = parsed.publicKeyJwk && typeof parsed.publicKeyJwk === 'object' ? parsed.publicKeyJwk : null;
      if (!id || accept === null) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_request' }));
        return;
      }
      if (!signature || !Number.isFinite(timestamp)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'signature_required' }));
        return;
      }
      if (Math.abs(Date.now() - timestamp) > 5 * 60 * 1000) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_skew' }));
        return;
      }
      const canonical = `contact-request-policy|${id}|${accept}|${timestamp}`;
      if (!(await verifyIdentityOwnership(id, signature, canonical, publicKeyJwk))) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const now = new Date().toISOString();
      // Upsert: ein Erwachsener ohne user_auth-Eintrag (noch nie per WS
      // authentifiziert) bekommt hier seinen Eintrag, damit das Flag haftet.
      db.run(`
        INSERT INTO user_auth (device_id, accept_unknown_requests, letzter_heartbeat)
        VALUES (?, ?, ?)
        ON CONFLICT(device_id) DO UPDATE SET accept_unknown_requests = excluded.accept_unknown_requests
      `, [id, accept, now]);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, accept: accept === 1 }));
    } catch {
      res.writeHead(400); res.end();
    }
    return;
  }

  // 343b: POST /contact-share/:targetId
  // Kontakt-Empfehlung („Teilen", Weg A). Ein Kontakt X empfiehlt dem Ziel die
  // Kontaktkarte eines DRITTEN (A). Body: { payload: <X's ContactSharePayload-
  // Base64, für Eigentümer-Nachweis + „von X"-Label>, recommended: { deviceId,
  // displayName }, signature, timestamp }. Der Empfänger wird NICHT verbunden —
  // er kann aus der Empfehlung selbst eine Anfrage an A starten. Antwort 202 mit
  // { delivered, buffered, viaFallback }.
  //
  // Eigentümer-Nachweis (Aufgabe 306, gleiche Mechanik wie /contact-request): X
  // beweist über die Signatur seine eigene ID — `contact-share|<senderId>|
  // <targetId>|<timestamp>` (±5 min), geprüft gegen Verzeichnis- ODER selbst-
  // zertifizierenden Public-Key. Plus Rate-Limit 10/min pro Sender. Die
  // empfohlene Karte ist reine Nutzdaten (kein Pubkey, keine Verbindung) — A
  // gibt seinen Schlüssel erst preis, wenn er eine echte Anfrage annimmt.
  const contactShareMatch = req.method === 'POST' && req.url?.match(/^\/contact-share\/([^/]+)$/);
  if (contactShareMatch) {
    const targetId = sanitizeId(decodeURIComponent(contactShareMatch[1]));
    if (!targetId) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid_target' }));
      return;
    }
    try {
      const body = await readBody(req);
      const parsed = JSON.parse(body || '{}');
      const payload = typeof parsed.payload === 'string' ? parsed.payload : null;
      if (!payload || payload.length > 4096) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_payload' }));
        return;
      }
      let share;
      try { share = JSON.parse(Buffer.from(payload, 'base64').toString('utf8')); } catch { share = null; }
      const senderId = share && typeof share.deviceId === 'string' ? sanitizeId(share.deviceId) : null;
      const senderJwk = share && share.publicKeyJwk && typeof share.publicKeyJwk === 'object' ? share.publicKeyJwk : null;
      if (!senderId || !senderJwk) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_payload' }));
        return;
      }
      // 366d/M: Neuer Weg — die empfohlene Karte (Name + Arego-ID der DRITTEN
      // Person) UND der „von X"-Name reisen im für das Ziel verschlüsselten
      // `sealed`-Blob; der Server sieht nur Ciphertext und reicht ihn opak
      // weiter. Alter Weg (Klartext `recommended`) bleibt für noch nicht
      // aktualisierte Clients gültig. Mindestens eines von beidem MUSS da sein.
      const sealed = typeof parsed.sealed === 'string' && parsed.sealed.length <= 4096
        ? parsed.sealed : null;
      const rec = parsed.recommended;
      const recId = rec && typeof rec.deviceId === 'string' ? sanitizeId(rec.deviceId) : null;
      const recName = rec && typeof rec.displayName === 'string' ? rec.displayName.slice(0, 100) : null;
      if (!sealed && (!recId || !recName)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_recommended' }));
        return;
      }
      const signature = typeof parsed.signature === 'string' ? parsed.signature : null;
      const timestamp = typeof parsed.timestamp === 'number' ? parsed.timestamp : NaN;
      if (!signature || !Number.isFinite(timestamp)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'signature_required' }));
        return;
      }
      if (Math.abs(Date.now() - timestamp) > 5 * 60 * 1000) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_skew' }));
        return;
      }
      const canonical = `contact-share|${senderId}|${targetId}|${timestamp}`;
      if (!(await verifyIdentityOwnership(senderId, signature, canonical, senderJwk))) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      // Rate-Limit: max 10 Empfehlungen/Minute pro nachgewiesenem Sender.
      const now = Date.now();
      const recent = (contactShareRateLimit.get(senderId) || []).filter(t => t > now - 60_000);
      if (recent.length >= 10) {
        res.writeHead(429, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'rate_limit' }));
        return;
      }
      recent.push(now);
      contactShareRateLimit.set(senderId, recent);

      const envelope = JSON.stringify({
        type: 'contact_share',
        payload,
        ...(sealed ? { sealed } : {}),
        ...(recId && recName ? { recommended: { deviceId: recId, displayName: recName } } : {}),
      });
      const result = deliverLiveOnly(targetId, envelope);
      res.writeHead(202, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        delivered: result.delivered,
        buffered: result.buffered,
        viaFallback: result.viaFallback,
      }));
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid_body' }));
    }
    return;
  }

  // 1332: POST /sym-removal/:targetId
  // Sym-Removal-Spiegelbild zu /sym-pairing — A entfernt B aus den Kontakten,
  // B's Liste verliert A symmetrisch. Body: { deviceId: <senderArego>,
  // publicKeyJwk, signature, timestamp, displayName?: <anzeige> }. Antwort 202
  // mit { delivered, buffered, viaFallback }, 400 bei kaputtem Body.
  //
  // Aufgabe 306: Eigentümer-Nachweis. Ohne Auth konnte jeder, der eine fremde
  // Arego-ID kennt, per Sym-Removal Kontakte des Opfers force-entfernen
  // (Sabotage). Jetzt darf NUR der Inhaber seine eigenen Kontakte entfernen:
  // Signatur über `sym-removal|<senderId>|<targetId>|<timestamp>` (±5 min),
  // geprüft gegen Verzeichnis-Schlüssel ODER selbst-zertifizierenden Public-Key.
  // Plus Rate-Limit 10/min pro Sender.
  const symRemovalMatch = req.method === 'POST' && req.url?.match(/^\/sym-removal\/([^/]+)$/);
  if (symRemovalMatch) {
    const targetId = sanitizeId(decodeURIComponent(symRemovalMatch[1]));
    if (!targetId) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid_target' }));
      return;
    }
    try {
      const body = await readBody(req);
      const parsed = JSON.parse(body || '{}');
      const senderId = sanitizeId(String(parsed.deviceId ?? ''));
      const displayName = typeof parsed.displayName === 'string'
        ? parsed.displayName.slice(0, 200)
        : null;
      if (!senderId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_sender' }));
        return;
      }
      const senderJwk = parsed.publicKeyJwk && typeof parsed.publicKeyJwk === 'object' ? parsed.publicKeyJwk : null;
      const signature = typeof parsed.signature === 'string' ? parsed.signature : null;
      const timestamp = typeof parsed.timestamp === 'number' ? parsed.timestamp : NaN;
      if (!signature || !Number.isFinite(timestamp)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'signature_required' }));
        return;
      }
      if (Math.abs(Date.now() - timestamp) > 5 * 60 * 1000) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_skew' }));
        return;
      }
      const canonical = `sym-removal|${senderId}|${targetId}|${timestamp}`;
      if (!(await verifyIdentityOwnership(senderId, signature, canonical, senderJwk))) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      // Rate-Limit: max 10 Removals/Minute pro nachgewiesenem Sender.
      const now = Date.now();
      const recent = (symRemovalRateLimit.get(senderId) || []).filter(t => t > now - 60_000);
      if (recent.length >= 10) {
        res.writeHead(429, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'rate_limit' }));
        return;
      }
      recent.push(now);
      symRemovalRateLimit.set(senderId, recent);

      const envelope = JSON.stringify({
        type: 'contact_removed',
        deviceId: senderId,
        ...(displayName ? { displayName } : {}),
      });
      const result = deliverLiveOnly(targetId, envelope);
      res.writeHead(202, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        delivered: result.delivered,
        buffered: result.buffered,
        viaFallback: result.viaFallback,
      }));
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid_body' }));
    }
    return;
  }

  // ── POST /spaces/:id/subscribe — Anonymer Calendar-Abo (Aufgabe 1082) ──────
  // Server vergibt opaken Token. Speichert nur (token, space_id) — nie token → deviceId.
  // Nur für öffentliche Räume.
  const subscribeMatch = req.method === 'POST' && req.url?.match(/^\/spaces\/([^/]+)\/subscribe$/);
  if (subscribeMatch) {
    try {
      const spaceId = decodeURIComponent(subscribeMatch[1]);
      // Aufgabe 155d: Pro-IP-Bremse gegen unbegrenztes Anwachsen der Token-Tabelle.
      const now0 = Date.now();
      const minuteAgo0 = now0 - 60_000;
      const clientIp =
        (req.headers['x-forwarded-for']?.toString().split(',')[0].trim()) ||
        req.socket?.remoteAddress ||
        'unknown';
      const subHits = (subscribeIpLimit.get(clientIp) || []).filter(t => t > minuteAgo0);
      if (subHits.length >= 20) {
        res.writeHead(429, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'rate_limit' }));
        return;
      }
      const exists = db.exec(`SELECT space_id FROM public_spaces WHERE space_id = ? AND oeffentlich = 1`, [spaceId]);
      if (!exists.length || !exists[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'public space not found' }));
        return;
      }
      subHits.push(now0);
      subscribeIpLimit.set(clientIp, subHits);
      const tokenBytes = new Uint8Array(32);
      globalThis.crypto.getRandomValues(tokenBytes);
      const subToken = Array.from(tokenBytes, b => b.toString(16).padStart(2, '0')).join('');
      const now = new Date().toISOString();
      db.run(`INSERT INTO calendar_subscriptions (sub_token, space_id, created_at) VALUES (?, ?, ?)`,
        [subToken, spaceId, now]);
      // Aufgabe 366f: NUR is_public = 1. Ein Abo-Token ist anonym und für jeden
      // frei zu haben — ohne diesen Filter bekäme jeder Abonnent auch die nicht-
      // öffentlichen (members-only) Termine des Raums im Klartext. ICS-Feed (6816)
      // und Public-Render (18054) filtern bereits so; der JSON-Pfad zog nach.
      const feedRows = db.exec(`SELECT post_id, title, event_date, event_time, event_location, updated_at, event_end_time, description, rrule FROM calendar_feed WHERE space_id = ? AND is_public = 1`, [spaceId]);
      const events = (feedRows.length ? feedRows[0].values : []).map(([post_id, title, event_date, event_time, event_location, updated_at, event_end_time, description, rrule]) => ({
        post_id, title, event_date, event_time, event_location, updated_at, event_end_time, description, rrule,
      }));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, sub_token: subToken, events }));
    } catch {
      res.writeHead(400); res.end();
    }
    return;
  }

  // ── DELETE /spaces/:id/subscribe/:token — Abmeldung (Aufgabe 1082) ─────────
  const unsubscribeMatch = req.method === 'DELETE' && req.url?.match(/^\/spaces\/([^/]+)\/subscribe\/([a-f0-9]+)$/);
  if (unsubscribeMatch) {
    try {
      const spaceId = decodeURIComponent(unsubscribeMatch[1]);
      const subToken = unsubscribeMatch[2];
      db.run(`DELETE FROM calendar_subscriptions WHERE sub_token = ? AND space_id = ?`, [subToken, spaceId]);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    } catch {
      res.writeHead(400); res.end();
    }
    return;
  }

  // ── POST /spaces/:id/calendar-broadcast — Snapshot der Events pushen ───────
  const broadcastMatch = req.method === 'POST' && req.url?.match(/^\/spaces\/([^/]+)\/calendar-broadcast$/);
  if (broadcastMatch) {
    try {
      const spaceId = decodeURIComponent(broadcastMatch[1]);
      const exists = db.exec(`SELECT space_id, gruender_id FROM public_spaces WHERE space_id = ? AND oeffentlich = 1`, [spaceId]);
      if (!exists.length || !exists[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'public space not found' }));
        return;
      }
      const gruenderId = exists[0].values[0][1];
      // 1168 Sub c: gesperrter Raum darf keine Kalender-Updates pushen.
      const calSub = loadSpaceSubscription(spaceId);
      if (calSub) {
        const effective = computePayStatusFromExpiry(calSub.pay_status, calSub.paid_until);
        if (effective === 'suspended' || effective === 'deleted_pending') {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'space_suspended' }));
          return;
        }
      }
      const body = await readBody(req);
      const data = JSON.parse(body);
      // Aufgabe 155b: Eigentümer-Nachweis. Vorher prüfte diese Adresse nur, ob
      // der Raum öffentlich und nicht gesperrt ist — jeder Fremde konnte mit
      // einem anonymen HTTP-Aufruf den kompletten Termin-Feed JEDES öffentlichen
      // Raums ersetzen (Feed leeren, gefälschte/öffentliche Termine einschleusen).
      // Jetzt MUSS der Gründer (gruender_id aus public_spaces) den Snapshot
      // signieren: Signatur über `calendar-broadcast|<spaceId>|<senderId>|
      // <timestamp>|<events_json>` (±5 min gegen Replay, events_json bindet den
      // exakten Snapshot an die Signatur), geprüft wie bei /sym-pairing über den
      // Verzeichnis-Schlüssel ODER den mitgesendeten public_key_jwk.
      const eventsJson = typeof data?.events_json === 'string' ? data.events_json : null;
      const senderId = typeof data?.sender_id === 'string' ? data.sender_id : null;
      const signature = typeof data?.signature === 'string' ? data.signature : null;
      const timestamp = typeof data?.timestamp === 'number' ? data.timestamp : NaN;
      const senderJwk = data?.public_key_jwk && typeof data.public_key_jwk === 'object' ? data.public_key_jwk : null;
      if (!eventsJson || !signature || !Number.isFinite(timestamp)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'signature_required' }));
        return;
      }
      if (senderId !== gruenderId) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'not_founder' }));
        return;
      }
      if (Math.abs(Date.now() - timestamp) > 5 * 60 * 1000) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_skew' }));
        return;
      }
      const canonical = `calendar-broadcast|${spaceId}|${senderId}|${timestamp}|${eventsJson}`;
      if (!(await verifyIdentityOwnership(senderId, signature, canonical, senderJwk))) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      let parsedEvents;
      try { parsedEvents = JSON.parse(eventsJson); } catch { parsedEvents = []; }
      const events = Array.isArray(parsedEvents) ? parsedEvents.slice(0, 500) : [];
      const now = new Date().toISOString();
      db.run(`DELETE FROM calendar_feed WHERE space_id = ?`, [spaceId]);
      for (const ev of events) {
        if (!ev || typeof ev !== 'object') continue;
        const postId = String(ev.post_id ?? '').slice(0, 80);
        const title = String(ev.title ?? '').slice(0, 200);
        const eventDate = String(ev.event_date ?? '').slice(0, 20);
        const eventTime = ev.event_time ? String(ev.event_time).slice(0, 8) : null;
        const eventEndTime = ev.event_end_time ? String(ev.event_end_time).slice(0, 8) : null;
        const eventLocation = ev.event_location ? String(ev.event_location).slice(0, 200) : null;
        const description = ev.description ? String(ev.description).slice(0, 2000) : null;
        const rrule = ev.rrule ? String(ev.rrule).slice(0, 500) : null;
        // Aufgabe 1178b: per-Event public-Flag (default 0). Client pusht
        // `public: true` für Posts, die Gründer/Admin als öffentlich markiert
        // hat (siehe 1171a — SpacePost.public). /public-space/<slug>-Render
        // filtert anschließend WHERE is_public = 1.
        const isPublic = ev.public === true || ev.is_public === 1 ? 1 : 0;
        if (!postId || !title || !eventDate) continue;
        db.run(`INSERT OR REPLACE INTO calendar_feed (space_id, post_id, title, event_date, event_time, event_location, updated_at, event_end_time, description, rrule, is_public) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [spaceId, postId, title, eventDate, eventTime, eventLocation, now, eventEndTime, description, rrule, isPublic]);
      }
      const subRows = db.exec(`SELECT sub_token FROM calendar_subscriptions WHERE space_id = ?`, [spaceId]);
      const subTokens = subRows.length ? subRows[0].values.map(r => r[0]) : [];
      const ping = JSON.stringify({ type: 'calendar_subscription_update', space_id: spaceId, updated_at: now });
      for (const tok of subTokens) {
        const room = rooms.get(`cal-sub:${tok}`);
        if (!room) continue;
        for (const peer of room) {
          if (peer.readyState === 1) { try { peer.send(ping); } catch {} }
        }
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, subscribers: subTokens.length }));
    } catch {
      res.writeHead(400); res.end();
    }
    return;
  }

  // ── GET /spaces/:id/calendar-feed?token=... — Subscriber pulled Events ─────
  const feedMatch = req.method === 'GET' && req.url?.match(/^\/spaces\/([^/]+)\/calendar-feed(\?.*)?$/);
  if (feedMatch) {
    try {
      const spaceId = decodeURIComponent(feedMatch[1]);
      const url = new URL(req.url, `http://localhost:${PORT}`);
      const subToken = url.searchParams.get('token') ?? '';
      if (!/^[a-f0-9]+$/.test(subToken)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'token erforderlich' }));
        return;
      }
      const validRows = db.exec(`SELECT 1 FROM calendar_subscriptions WHERE sub_token = ? AND space_id = ?`, [subToken, spaceId]);
      if (!validRows.length || !validRows[0].values.length) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid token' }));
        return;
      }
      // Aufgabe 366f: NUR is_public = 1 — analog zum Subscribe-Response oben und
      // zum ICS-Feed (6816). Vorher gab dieser Pull anonymen Abonnenten auch die
      // members-only-Termine (Titel/Beschreibung/Ort) im Klartext heraus.
      const feedRows = db.exec(`SELECT post_id, title, event_date, event_time, event_location, updated_at, event_end_time, description, rrule FROM calendar_feed WHERE space_id = ? AND is_public = 1`, [spaceId]);
      const events = (feedRows.length ? feedRows[0].values : []).map(([post_id, title, event_date, event_time, event_location, updated_at, event_end_time, description, rrule]) => ({
        post_id, title, event_date, event_time, event_location, updated_at, event_end_time, description, rrule,
      }));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ space_id: spaceId, events }));
    } catch {
      res.writeHead(400); res.end();
    }
    return;
  }

  // ── POST /spaces/:id/caldav-token — Externen CalDAV-Feed aktivieren ──────
  // Aufgabe 1161: nur der Gründer des öffentlichen Raums darf den Toggle setzen.
  // Body: { gruender_id, regenerate?: boolean }. Idempotent: wenn schon ein
  // Token gesetzt ist, wird er unverändert zurückgegeben — sonst neu erzeugt.
  // Mit regenerate=true wird IMMER ein frischer Token vergeben; die alte URL
  // läuft danach ins 401 (Token-Mismatch).
  //
  // Aufgabe 193b (Audit 6.15, Befund 3): Eigentümer-Nachweis. Die Antwort gibt
  // den geheimen Feed-Token im Klartext zurück; die einzige Prüfung war die
  // Gleichheit der öffentlich bekannten `gruender_id`. Damit hätte jeder, der
  // die ID aus dem Listing kennt, den Token anfordern (oder per regenerate den
  // bestehenden Feed kapern) können — das Listing-Leck zu schließen wäre ohne
  // diese Bindung folgenlos. Jetzt MUSS der Absender beweisen, dass er die
  // `gruender_id` ist: Signatur über `caldav-enable|<space_id>|<gruender_id>|<ts>`.
  const caldavSetMatch = req.method === 'POST' && req.url?.match(/^\/spaces\/([^/]+)\/caldav-token$/);
  if (caldavSetMatch) {
    try {
      const spaceId = decodeURIComponent(caldavSetMatch[1]);
      const body = await readBody(req);
      const { gruender_id, regenerate, signature, timestamp, gruender_public_key_jwk } = JSON.parse(body);
      if (!gruender_id) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'gruender_id erforderlich' }));
        return;
      }
      if (!signature || typeof timestamp !== 'number' || !Number.isFinite(timestamp)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'signature_required' }));
        return;
      }
      if (Math.abs(Date.now() - timestamp) > 5 * 60 * 1000) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_skew' }));
        return;
      }
      const caldavSetCanonical = `caldav-enable|${spaceId}|${gruender_id}|${timestamp}`;
      const caldavSetJwk = gruender_public_key_jwk && typeof gruender_public_key_jwk === 'object' ? gruender_public_key_jwk : null;
      if (!(await verifyIdentityOwnership(gruender_id, signature, caldavSetCanonical, caldavSetJwk))) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const existing = db.exec(`SELECT gruender_id, oeffentlich, caldav_token FROM public_spaces WHERE space_id = ?`, [spaceId]);
      if (!existing.length || !existing[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'space not found' }));
        return;
      }
      const [foundFounder, oeffentlich, storedToken] = existing[0].values[0];
      if (foundFounder !== gruender_id) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'nur der Gründer darf den CalDAV-Feed verwalten' }));
        return;
      }
      if (Number(oeffentlich) !== 1) {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'CalDAV-Feed nur für öffentliche Räume' }));
        return;
      }
      let caldavToken = storedToken;
      if (!caldavToken || regenerate === true) {
        const tokenBytes = new Uint8Array(32);
        globalThis.crypto.getRandomValues(tokenBytes);
        caldavToken = Array.from(tokenBytes, b => b.toString(16).padStart(2, '0')).join('');
        db.run(`UPDATE public_spaces SET caldav_token = ? WHERE space_id = ?`, [caldavToken, spaceId]);
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, caldav_token: caldavToken }));
    } catch {
      res.writeHead(400); res.end();
    }
    return;
  }

  // ── DELETE /spaces/:id/caldav-token — Externen CalDAV-Feed deaktivieren ─────
  // Aufgabe 1161: Body { gruender_id }. Setzt caldav_token auf NULL → bestehende
  // URL gibt danach 404.
  //
  // Aufgabe 193b (Audit 6.15, Befund 3): Eigentümer-Nachweis wie beim Aktivieren
  // — sonst könnte jeder mit der öffentlichen `gruender_id` einem Gründer den
  // Feed abschalten. Signatur über `caldav-disable|<space_id>|<gruender_id>|<ts>`.
  const caldavDelMatch = req.method === 'DELETE' && req.url?.match(/^\/spaces\/([^/]+)\/caldav-token$/);
  if (caldavDelMatch) {
    try {
      const spaceId = decodeURIComponent(caldavDelMatch[1]);
      const body = await readBody(req);
      const { gruender_id, signature, timestamp, gruender_public_key_jwk } = JSON.parse(body);
      if (!gruender_id) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'gruender_id erforderlich' }));
        return;
      }
      if (!signature || typeof timestamp !== 'number' || !Number.isFinite(timestamp)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'signature_required' }));
        return;
      }
      if (Math.abs(Date.now() - timestamp) > 5 * 60 * 1000) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_skew' }));
        return;
      }
      const caldavDelCanonical = `caldav-disable|${spaceId}|${gruender_id}|${timestamp}`;
      const caldavDelJwk = gruender_public_key_jwk && typeof gruender_public_key_jwk === 'object' ? gruender_public_key_jwk : null;
      if (!(await verifyIdentityOwnership(gruender_id, signature, caldavDelCanonical, caldavDelJwk))) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const existing = db.exec(`SELECT gruender_id FROM public_spaces WHERE space_id = ?`, [spaceId]);
      if (!existing.length || !existing[0].values.length) {
        res.writeHead(404); res.end(); return;
      }
      if (existing[0].values[0][0] !== gruender_id) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'nur der Gründer darf den CalDAV-Feed verwalten' }));
        return;
      }
      db.run(`UPDATE public_spaces SET caldav_token = NULL WHERE space_id = ?`, [spaceId]);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    } catch {
      res.writeHead(400); res.end();
    }
    return;
  }

  // ── GET /spaces/:id/calendar.ics?token=... — RFC 5545 iCalendar-Feed ────────
  // Aufgabe 1161: read-only Feed für Drittanbieter-Kalender-Apps (Apple, Google,
  // Thunderbird). Token-Lookup → Public-Flag-Check → ICS-Antwort. ETag aus
  // MAX(updated_at) — Drittanbieter darf mit If-None-Match 304 zurückbekommen.
  // Bei Token-Mismatch (alte URL nach Regen): 401. Bei Toggle aus / privatem
  // Raum: 404. Kein PROPFIND/REPORT — flacher GET, nichts weiter.
  const icsMatch = (req.method === 'GET' || req.method === 'HEAD') && req.url?.match(/^\/spaces\/([^/]+)\/calendar\.ics(\?.*)?$/);
  if (icsMatch) {
    try {
      const spaceId = decodeURIComponent(icsMatch[1]);
      const url = new URL(req.url, `http://localhost:${PORT}`);
      const token = url.searchParams.get('token') ?? '';
      if (!/^[a-f0-9]{16,128}$/.test(token)) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('not found');
        return;
      }
      const spaceRows = db.exec(`SELECT name, caldav_token, oeffentlich FROM public_spaces WHERE space_id = ?`, [spaceId]);
      if (!spaceRows.length || !spaceRows[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('not found');
        return;
      }
      const [spaceName, storedToken, oeffentlich] = spaceRows[0].values[0];
      if (Number(oeffentlich) !== 1 || !storedToken) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('not found');
        return;
      }
      if (storedToken !== token) {
        res.writeHead(401, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('invalid token');
        return;
      }
      const feedRows = db.exec(
        `SELECT post_id, title, event_date, event_time, event_location, updated_at, event_end_time, description, rrule FROM calendar_feed WHERE space_id = ? AND is_public = 1 ORDER BY event_date ASC, COALESCE(event_time,'') ASC`,
        [spaceId],
      );
      const rows = feedRows.length ? feedRows[0].values : [];
      const events = rows.map(([post_id, title, event_date, event_time, event_location, updated_at, event_end_time, description, rrule]) => ({
        post_id, title, event_date, event_time, event_location, updated_at, event_end_time, description, rrule,
      }));
      const latest = events.reduce((acc, e) => (e.updated_at && e.updated_at > acc ? e.updated_at : acc), '');
      const etag = '"' + (latest ? Buffer.from(latest).toString('base64').replace(/=+$/, '') : 'empty') + '"';
      if (req.headers['if-none-match'] === etag) {
        res.writeHead(304, { ETag: etag });
        res.end();
        return;
      }
      const ics = buildIcs({ spaceId, spaceName: String(spaceName || spaceId), events });
      const headers = {
        'Content-Type': 'text/calendar; charset=utf-8',
        'Content-Disposition': `inline; filename="aregoland-${encodeURIComponent(spaceId)}.ics"`,
        ETag: etag,
        'Cache-Control': 'public, max-age=300',
      };
      if (latest) headers['Last-Modified'] = new Date(latest).toUTCString();
      if (req.method === 'HEAD') {
        res.writeHead(200, headers);
        res.end();
      } else {
        res.writeHead(200, headers);
        res.end(ics);
      }
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('bad request');
    }
    return;
  }

  // ── POST /spaces — Space registrieren / Heartbeat ──────────────────────────
  //
  // Aufgabe 193b (Audit 6.15, Befund 1): Eigentümer-Nachweis. Vorher nahm der
  // Endpoint JEDEN Body ungeprüft an — `gruender_id` frei aus dem Body. Folgen:
  // anonymes Anlegen beliebig vieler öffentlicher Räume (Flutung des Discover-
  // Views einer Kinder-Plattform), Spoofing der Gründer-ID und — per UPSERT auf
  // die öffentlich bekannte `space_id` — Überschreiben fremder Einträge (Name,
  // Beschreibung, Tags …). Jetzt MUSS der Absender beweisen, dass er die
  // `gruender_id` ist: ECDSA-Signatur über `register-space|<space_id>|<gruender_id>|<ts>`
  // (±5 min gegen Replay), geprüft via verifyIdentityOwnership (Verzeichnis-
  // Schlüssel ODER selbst-zertifizierender Public-Key — deckt Kind-Gründer ohne
  // Verzeichnis-Eintrag ab). Zusätzlich: ein bestehender Eintrag lässt sich nur
  // vom EINGETRAGENEN Gründer aktualisieren (kein Owner-Wechsel per UPSERT).
  if (req.method === 'POST' && req.url === '/spaces') {
    try {
      const body = await readBody(req);
      const data = JSON.parse(body);
      const { space_id, name, beschreibung, sprache, tags, mitgliederzahl, gruender_id, fsk, join_identity, signature, timestamp, gruender_public_key_jwk } = data;

      if (!space_id || !name || !gruender_id) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'space_id, name, gruender_id erforderlich' }));
        return;
      }

      // Eigentümer-Nachweis (193b): der Absender muss die gruender_id sein.
      if (!signature || typeof timestamp !== 'number' || !Number.isFinite(timestamp)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'signature_required' }));
        return;
      }
      if (Math.abs(Date.now() - timestamp) > 5 * 60 * 1000) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_skew' }));
        return;
      }
      const registerCanonical = `register-space|${space_id}|${gruender_id}|${timestamp}`;
      const registerJwk = gruender_public_key_jwk && typeof gruender_public_key_jwk === 'object' ? gruender_public_key_jwk : null;
      if (!(await verifyIdentityOwnership(gruender_id, signature, registerCanonical, registerJwk))) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }

      // Bestehenden Eintrag darf nur der eingetragene Gründer aktualisieren —
      // sonst ließe sich ein fremder Raum trotz gültiger Eigen-Signatur kapern.
      const existingSpace = db.exec(`SELECT gruender_id FROM public_spaces WHERE space_id = ?`, [space_id]);
      if (existingSpace.length && existingSpace[0].values.length && existingSpace[0].values[0][0] !== gruender_id) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'nicht der Gründer dieses Raums' }));
        return;
      }

      const now = new Date().toISOString();
      const tagsJson = JSON.stringify(Array.isArray(tags) ? tags.slice(0, 10) : []);
      // Aufgabe 193d (Audit 6.15): FSK ist Pflicht. Nur die fünf gültigen Stufen,
      // sonst restriktiv auf 18 (kein heimliches Unterlaufen der Alters-Schranke
      // durch einen unbekannten/fehlenden Wert).
      const requestedFsk = [0, 6, 12, 16, 18].includes(Number(fsk)) ? Number(fsk) : 18;
      // 524c (Fälschungsschutz): Die ans Verzeichnis gemeldete FSK darf den per
      // Hand geprüften Schutz-Boden nicht unterschreiten. Ohne legitime Freigabe
      // ist der Boden 18 — ein im Body mitgeschicktes `fsk: 6` wird hart auf den
      // Boden angehoben, egal ob über die App oder per direktem API-Aufruf. So
      // lässt sich die FSK eines Hauses nicht durch Manipulation senken.
      const fskNum = Math.max(requestedFsk, effectiveApprovedFsk(space_id));
      // Aufgabe 415: Beitritts-Anforderung. Nur die drei gültigen Stufen, sonst
      // 'displayName' (heutiges Verhalten) — kein heimliches Unterlaufen durch
      // einen unbekannten Wert.
      const joinIdentity = ['none', 'displayName', 'fullName'].includes(join_identity) ? join_identity : 'displayName';

      // UPSERT: wenn Space existiert → aktualisieren (Heartbeat), sonst → neu anlegen
      db.run(`
        INSERT INTO public_spaces (space_id, name, beschreibung, sprache, tags, mitgliederzahl, gruender_id, erstellt_am, letzte_aktivitaet, oeffentlich, fsk, join_identity)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
        ON CONFLICT(space_id) DO UPDATE SET
          name = excluded.name,
          beschreibung = excluded.beschreibung,
          sprache = excluded.sprache,
          tags = excluded.tags,
          mitgliederzahl = excluded.mitgliederzahl,
          letzte_aktivitaet = excluded.letzte_aktivitaet,
          fsk = excluded.fsk,
          join_identity = excluded.join_identity
      `, [space_id, name.slice(0, 100), (beschreibung ?? '').slice(0, 500), sprache ?? 'de', tagsJson, mitgliederzahl ?? 1, gruender_id, now, now, fskNum, joinIdentity]);

      // Aufgabe 359 (Schritt P): Jedes öffentlich registrierte Haus bekommt
      // einmalig eine eigene AL-H-ID (eigener Zähler, getrennt von Personen,
      // first-wins/unveränderlich). Die optionale Wunsch-Adresse (space_url_*)
      // bleibt davon unberührt — die AL-H-ID ist die automatische Kennung DANEBEN.
      const alId = assignAlIdIfAbsent(space_id, 'space');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      // 524c: effektiv gespeicherte FSK zurückgeben (kann über die angefragte
      // angehoben sein, wenn der Schutz-Boden griff) — der Client übernimmt sie.
      res.end(JSON.stringify({ ok: true, al_id: alId, fsk: fskNum }));
    } catch {
      res.writeHead(400); res.end();
    }
    return;
  }

  // ── Aufgabe 1168 Sub c: Raum-Abo (Pay-as-you-go pro Raum) ─────────────────
  // POST /spaces/:id/subscription → idempotente Init/Heartbeat. Anlegt Trial
  //   wenn nicht vorhanden; gibt sonst den aktuellen Server-Stand zurück.
  // GET  /spaces/:id/subscription → reine Lese-Sicht (für Mitglieder, damit
  //   Sperr-Overlay live aktuell ist).
  // POST /spaces/:id/pay → Top-Up um 1 €/30 Tage (Gründer-Auth über Body).
  // POST /spaces/:id/auto-renew → Regler an/aus.

  const subInitMatch = req.method === 'POST' && req.url?.match(/^\/spaces\/([^/]+)\/subscription$/);
  if (subInitMatch) {
    const spaceId = decodeURIComponent(subInitMatch[1]);
    try {
      const body = await readBody(req);
      const { gruender_id, signature, timestamp, gruender_public_key_jwk } = JSON.parse(body || '{}');
      if (!gruender_id) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'gruender_id erforderlich' }));
        return;
      }
      // Aufgabe 338a: Gründer-Nachweis wie 193b — sonst kann jeder, der eine
      // space_id kennt, sich vor dem echten Gründer als Abo-Eigentümer eintragen
      // (Owner-Squatting auf der Pay-Zeile) oder einen fremden Status spoofen.
      if (!signature || typeof timestamp !== 'number' || !Number.isFinite(timestamp)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'signature_required' }));
        return;
      }
      if (Math.abs(Date.now() - timestamp) > 5 * 60 * 1000) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_skew' }));
        return;
      }
      const subInitCanonical = `space-sub-init|${spaceId}|${gruender_id}|${timestamp}`;
      const subInitJwk = gruender_public_key_jwk && typeof gruender_public_key_jwk === 'object' ? gruender_public_key_jwk : null;
      if (!(await verifyIdentityOwnership(gruender_id, signature, subInitCanonical, subInitJwk))) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const existing = loadSpaceSubscription(spaceId);
      if (existing && existing.gruender_id !== gruender_id) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'nicht der Gründer' }));
        return;
      }
      const state = upsertSpaceSubscription(spaceId, gruender_id);
      if (!state) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'init_failed' }));
        return;
      }
      // Server kann zwischen Trial-Ablauf und letztem Tick gegen den Client
      // laufen — wir transitionieren on-read, damit der Client nie eine
      // veraltete Trial-Anzeige bekommt.
      const target = computePayStatusFromExpiry(state.pay_status, state.paid_until);
      if (target !== state.pay_status) {
        const synced = upsertSpaceSubscription(spaceId, gruender_id, { pay_status: target });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(synced ?? state));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(state));
    } catch (err) {
      console.error('[Space-Pay-1168c] subscription init error:', err.message);
      res.writeHead(400); res.end();
    }
    return;
  }

  const subGetMatch = req.method === 'GET' && req.url?.match(/^\/spaces\/([^/]+)\/subscription$/);
  if (subGetMatch) {
    const spaceId = decodeURIComponent(subGetMatch[1]);
    const state = loadSpaceSubscription(spaceId);
    if (!state) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'not_found' }));
      return;
    }
    const target = computePayStatusFromExpiry(state.pay_status, state.paid_until);
    if (target !== state.pay_status) {
      const synced = upsertSpaceSubscription(spaceId, state.gruender_id, { pay_status: target });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(synced ?? state));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(state));
    return;
  }

  const subPayMatch = req.method === 'POST' && req.url?.match(/^\/spaces\/([^/]+)\/pay$/);
  if (subPayMatch) {
    const spaceId = decodeURIComponent(subPayMatch[1]);
    try {
      const body = await readBody(req);
      const { gruender_id, signature, timestamp, gruender_public_key_jwk } = JSON.parse(body || '{}');
      if (!gruender_id) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'gruender_id erforderlich' }));
        return;
      }
      // Aufgabe 338a: Gründer-Nachweis wie 193b — pay legte für einen unbekannten
      // Raum implizit eine Zeile mit frei wählbarer gruender_id an (Squatting).
      if (!signature || typeof timestamp !== 'number' || !Number.isFinite(timestamp)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'signature_required' }));
        return;
      }
      if (Math.abs(Date.now() - timestamp) > 5 * 60 * 1000) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_skew' }));
        return;
      }
      const payCanonical = `space-pay|${spaceId}|${gruender_id}|${timestamp}`;
      const payJwk = gruender_public_key_jwk && typeof gruender_public_key_jwk === 'object' ? gruender_public_key_jwk : null;
      if (!(await verifyIdentityOwnership(gruender_id, signature, payCanonical, payJwk))) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const existing = loadSpaceSubscription(spaceId);
      if (!existing) {
        // Wenn der Client für einen unbekannten Raum aufladen will, legen wir
        // implizit eine Subscription an (= Erstbezahlung direkt aus dem Trial).
        const seeded = upsertSpaceSubscription(spaceId, gruender_id);
        if (!seeded) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'init_failed' }));
          return;
        }
      } else if (existing.gruender_id !== gruender_id) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'nicht der Gründer' }));
        return;
      }
      const current = loadSpaceSubscription(spaceId);
      const nowMs = Date.now();
      const baseMs = current?.paid_until && new Date(current.paid_until).getTime() > nowMs
        ? new Date(current.paid_until).getTime()
        : nowMs;
      const nextPaidUntil = new Date(baseMs + SPACE_TOP_UP_DAYS * DAY_MS).toISOString();
      const updated = upsertSpaceSubscription(spaceId, gruender_id, {
        paid_until: nextPaidUntil,
        pay_status: 'active',
      });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(updated));
    } catch (err) {
      console.error('[Space-Pay-1168c] pay error:', err.message);
      res.writeHead(400); res.end();
    }
    return;
  }

  // ── Aufgabe 1209: Erben-Übergabe-Endpoints ───────────────────────────────
  // GET /spaces/founder-deletion-status?space_ids=A,B,C → liefert für jede
  //   übergebene space_id den aktuellen Übergabe-Stand (awaiting_heir). Wird
  //   vom Client beim Reconnect oder beim ersten Öffnen genutzt, um den WS-
  //   Push nachzuholen, der ggf. verpasst wurde.
  // POST /spaces/:id/heir-accept body { device_id } → Heir akzeptiert.
  //   Server schwenkt gruender_id in public_spaces + space_subscriptions auf
  //   den neuen Founder, markiert status='heir_accepted', broadcastet.
  // POST /spaces/:id/heir-decline body { device_id } → Heir lehnt ab.
  //   Server stuft current_heir_index hoch, frisches 14-Tage-Fenster
  //   (Restzeit-Cap bei grace_ends_at), broadcastet.
  if (req.method === 'GET' && req.url?.startsWith('/spaces/founder-deletion-status')) {
    try {
      const url = new URL(req.url, `http://localhost:${PORT}`);
      const ids = (url.searchParams.get('space_ids') ?? '')
        .split(',')
        .map(s => s.trim())
        .filter(Boolean);
      // Aufgabe 247b (Audit 6.72): Nur für explizit abgefragte space_ids
      // antworten. Ohne space_ids gab der Endpoint früher ALLE Räume in
      // Übergabe inkl. old_founder_id ungefiltert aus → Enumeration + Leck der
      // Gründer-IDs. Der Reconnect-Sync übergibt immer die eigene Space-Liste.
      const result = {};
      for (const id of ids) {
        const fd = loadFounderDeletion(id);
        if (fd && fd.status === 'awaiting_heir') {
          result[id] = fd;
        }
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ deletions: result }));
    } catch (err) {
      console.error('[Heir-1209] status-Endpoint Fehler:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'status_failed' }));
    }
    return;
  }

  const heirAcceptMatch = req.method === 'POST' && req.url?.match(/^\/spaces\/([^/]+)\/heir-accept$/);
  if (heirAcceptMatch) {
    const spaceId = decodeURIComponent(heirAcceptMatch[1]);
    try {
      const body = await readBody(req);
      const { device_id, signature, timestamp, public_key_jwk } = JSON.parse(body || '{}');
      if (!device_id) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'device_id erforderlich' }));
        return;
      }
      // Aufgabe 247b (Audit 6.72): Der Annehmende muss den Besitz der
      // device_id per Signatur nachweisen — sonst kann jeder, der die
      // space_id kennt, eine fremde ID server-seitig zum Gründer schwenken
      // (gruender_id in public_spaces/space_subscriptions = Abo-Kontrolle).
      // Die Erbfolge-Reihenfolge prüfen die Clients lokal (P2P, Server kennt
      // sie nicht) — siehe empfängerseitige Validierung in use-inbox-listener.
      if (!signature || typeof timestamp !== 'number' || !Number.isFinite(timestamp)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'signature_required' }));
        return;
      }
      if (Math.abs(Date.now() - timestamp) > 5 * 60 * 1000) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_skew' }));
        return;
      }
      const acceptCanonical = `space-heir-accept|${spaceId}|${device_id}|${timestamp}`;
      const acceptJwk = public_key_jwk && typeof public_key_jwk === 'object' ? public_key_jwk : null;
      if (!(await verifyIdentityOwnership(device_id, signature, acceptCanonical, acceptJwk))) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const result = acceptHeirOnServer(spaceId, device_id);
      if (!result.ok) {
        res.writeHead(result.error === 'not_found' ? 404 : 409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: result.error }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, space_id: spaceId, new_founder_id: device_id }));
    } catch (err) {
      console.error('[Heir-1209] accept error:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'bad_request' }));
    }
    return;
  }

  const heirDeclineMatch = req.method === 'POST' && req.url?.match(/^\/spaces\/([^/]+)\/heir-decline$/);
  if (heirDeclineMatch) {
    const spaceId = decodeURIComponent(heirDeclineMatch[1]);
    try {
      const body = await readBody(req);
      const { device_id, signature, timestamp, public_key_jwk } = JSON.parse(body || '{}');
      if (!device_id) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'device_id erforderlich' }));
        return;
      }
      // Aufgabe 247b (Audit 6.72): Ablehnen stuft den heir-Index hoch und
      // überspringt damit einen Erben. Ohne Signatur konnte ein Außenstehender
      // per decline-Spam die ganze Erbfolge leeren (Enterben/DoS). Der
      // Ablehnende weist daher den Besitz seiner device_id nach.
      if (!signature || typeof timestamp !== 'number' || !Number.isFinite(timestamp)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'signature_required' }));
        return;
      }
      if (Math.abs(Date.now() - timestamp) > 5 * 60 * 1000) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_skew' }));
        return;
      }
      const declineCanonical = `space-heir-decline|${spaceId}|${device_id}|${timestamp}`;
      const declineJwk = public_key_jwk && typeof public_key_jwk === 'object' ? public_key_jwk : null;
      if (!(await verifyIdentityOwnership(device_id, signature, declineCanonical, declineJwk))) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const result = declineHeirOnServer(spaceId, device_id);
      if (!result.ok) {
        res.writeHead(result.error === 'not_found' ? 404 : 409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: result.error }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: true,
        space_id: spaceId,
        current_heir_index: result.current_heir_index,
        current_heir_window_ends_at: result.current_heir_window_ends_at,
      }));
    } catch (err) {
      console.error('[Heir-1209] decline error:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'bad_request' }));
    }
    return;
  }

  // Server-Anker dem Gründer-Wechsel nachziehen. Zwei Formen, beide mit
  // Besitz-Nachweis der `device_id` (ECDSA-P-256, Skew ±5 min):
  //   * Abgabe   — Body mit `new_founder_id`; Absender MUSS der eingetragene
  //     Anker-Gründer sein. Kanonisch:
  //     `space-founder-anchor-give|<space_id>|<device_id>|<new_founder_id>|<ts>`
  //   * Anspruch — Body ohne `new_founder_id`; greift nur, wenn der Anker-
  //     Gründer die Stille-Schwelle gerissen hat. Kanonisch:
  //     `space-founder-anchor-claim|<space_id>|<device_id>|<ts>`
  // Die Erbfolge selbst prüft der Server NICHT (kennt Mitglieder/`heirOrder`
  // nicht) — genau wie bei `heir-accept` validieren die Clients lokal, wer
  // Gründer sein darf. Der Anker sagt nur, wen der SERVER für zuständig hält.
  const founderAnchorMatch = req.method === 'POST' && req.url?.match(/^\/spaces\/([^/]+)\/founder-anchor$/);
  if (founderAnchorMatch) {
    const spaceId = decodeURIComponent(founderAnchorMatch[1]);
    try {
      const body = await readBody(req);
      const { device_id, new_founder_id, signature, timestamp, public_key_jwk } = JSON.parse(body || '{}');
      if (!device_id) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'device_id erforderlich' }));
        return;
      }
      if (!signature || typeof timestamp !== 'number' || !Number.isFinite(timestamp)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'signature_required' }));
        return;
      }
      if (Math.abs(Date.now() - timestamp) > 5 * 60 * 1000) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_skew' }));
        return;
      }
      const mode = new_founder_id ? 'give' : 'claim';
      const anchorCanonical = mode === 'give'
        ? `space-founder-anchor-give|${spaceId}|${device_id}|${new_founder_id}|${timestamp}`
        : `space-founder-anchor-claim|${spaceId}|${device_id}|${timestamp}`;
      const anchorJwk = public_key_jwk && typeof public_key_jwk === 'object' ? public_key_jwk : null;
      if (!(await verifyIdentityOwnership(device_id, signature, anchorCanonical, anchorJwk))) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const result = moveFounderAnchor(spaceId, { mode, actorId: device_id, newFounderId: new_founder_id });
      if (!result.ok) {
        const status = result.error === 'unknown_space' ? 404
          : result.error === 'not_anchor' ? 403
          : result.error === 'bad_input' ? 400
          : 409;
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: result.error }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: true,
        space_id: spaceId,
        anchor: result.anchor,
        unchanged: result.unchanged === true,
      }));
    } catch (err) {
      console.error('[Founder-Anchor] Fehler:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'bad_request' }));
    }
    return;
  }

  // Server-Spiegel der Haus-Einstellung „was passiert, wenn der Gründer weg
  // ist" setzen. Nur der eingetragene Gründer, signiert (Muster `register-space`):
  // `space-founder-gone-action|<space_id>|<device_id>|<action>|<ts>`. Ohne diesen
  // Spiegel könnte der Server die Entscheidung nicht treffen — er kennt die
  // P2P-Haus-Daten nicht.
  const goneActionMatch = req.method === 'POST' && req.url?.match(/^\/spaces\/([^/]+)\/founder-gone-action$/);
  if (goneActionMatch) {
    const spaceId = decodeURIComponent(goneActionMatch[1]);
    try {
      const body = await readBody(req);
      const { device_id, action, signature, timestamp, public_key_jwk } = JSON.parse(body || '{}');
      if (!device_id || (action !== 'transfer' && action !== 'dissolve')) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'device_id und action (transfer|dissolve) erforderlich' }));
        return;
      }
      if (!signature || typeof timestamp !== 'number' || !Number.isFinite(timestamp)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'signature_required' }));
        return;
      }
      if (Math.abs(Date.now() - timestamp) > 5 * 60 * 1000) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_skew' }));
        return;
      }
      const goneCanonical = `space-founder-gone-action|${spaceId}|${device_id}|${action}|${timestamp}`;
      const goneJwk = public_key_jwk && typeof public_key_jwk === 'object' ? public_key_jwk : null;
      if (!(await verifyIdentityOwnership(device_id, signature, goneCanonical, goneJwk))) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      // Ohne Abo-Zeile gibt es nichts zu spiegeln: sie IST der Gründer-Anker.
      // Kein Anlegen — ein dem Server unbekanntes privates Haus soll durch diesen
      // Aufruf nicht erst entstehen; der Client legt sie beim Erstellen an.
      const sub = loadSpaceSubscription(spaceId);
      if (!sub) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'unknown_space' }));
        return;
      }
      if (sub.gruender_id !== device_id) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'nicht der Gründer' }));
        return;
      }
      try {
        db.run(`UPDATE space_subscriptions SET founder_gone_action = ?, updated_at = ? WHERE space_id = ?`,
          [action, new Date().toISOString(), spaceId]);
      } catch (err) {
        console.error('[Founder-Gone-Action] Update fehlgeschlagen für', spaceId, err.message);
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'update_failed' }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, space_id: spaceId, action }));
    } catch (err) {
      console.error('[Founder-Gone-Action] Fehler:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'bad_request' }));
    }
    return;
  }

  const subAutoRenewMatch = req.method === 'POST' && req.url?.match(/^\/spaces\/([^/]+)\/auto-renew$/);
  if (subAutoRenewMatch) {
    const spaceId = decodeURIComponent(subAutoRenewMatch[1]);
    try {
      const body = await readBody(req);
      const { gruender_id, auto_renew, signature, timestamp, gruender_public_key_jwk } = JSON.parse(body || '{}');
      if (!gruender_id) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'gruender_id erforderlich' }));
        return;
      }
      // Aufgabe 338a: Gründer-Nachweis wie 193b — sonst kann ein Mitglied, das die
      // gruender_id aus dem Space-Sync kennt, den Auto-Renew-Regler fremd schalten.
      if (!signature || typeof timestamp !== 'number' || !Number.isFinite(timestamp)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'signature_required' }));
        return;
      }
      if (Math.abs(Date.now() - timestamp) > 5 * 60 * 1000) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_skew' }));
        return;
      }
      const autoRenewCanonical = `space-autorenew|${spaceId}|${gruender_id}|${timestamp}`;
      const autoRenewJwk = gruender_public_key_jwk && typeof gruender_public_key_jwk === 'object' ? gruender_public_key_jwk : null;
      if (!(await verifyIdentityOwnership(gruender_id, signature, autoRenewCanonical, autoRenewJwk))) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const existing = loadSpaceSubscription(spaceId);
      if (!existing) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'not_found' }));
        return;
      }
      if (existing.gruender_id !== gruender_id) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'nicht der Gründer' }));
        return;
      }
      const updated = upsertSpaceSubscription(spaceId, gruender_id, { auto_renew: !!auto_renew });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(updated));
    } catch (err) {
      console.error('[Space-Pay-1168c] auto-renew error:', err.message);
      res.writeHead(400); res.end();
    }
    return;
  }

  // ── GET /api/public-stats — Transparenz-Stats (Aufgabe 1138) ───────────────
  // Liefert die jüngste Snapshot-Zeile aus stats_snapshot. Werte unter dem
  // Datenschutz-Threshold werden als "<N" maskiert (Identifizierung einzelner
  // Konten verhindern). EUR-Werte (Einnahmen-Schätzung, Server-Kosten) sind
  // Aggregat-Geld-Zahlen ohne Privacy-Bezug — nicht maskieren.
  if (req.method === 'GET' && req.url === '/api/public-stats') {
    try {
      const rows = db.exec(`SELECT counter_key, value, computed_at FROM stats_snapshot`);
      const counters = {};
      let latestComputedAt = null;
      if (rows.length) {
        for (const [key, value, computedAt] of rows[0].values) {
          counters[key] = maskStatCounter(key, value);
          if (!latestComputedAt || (computedAt && computedAt > latestComputedAt)) {
            latestComputedAt = computedAt;
          }
        }
      }
      // Erster Aufruf vor dem ersten MaintenanceTick → sofort einen Snapshot
      // berechnen, damit der Endpoint nicht leer antwortet.
      if (!latestComputedAt) {
        try { computeStatsSnapshot(); } catch {}
        const reread = db.exec(`SELECT counter_key, value, computed_at FROM stats_snapshot`);
        if (reread.length) {
          for (const [key, value, computedAt] of reread[0].values) {
            counters[key] = maskStatCounter(key, value);
            if (!latestComputedAt || (computedAt && computedAt > latestComputedAt)) {
              latestComputedAt = computedAt;
            }
          }
        }
      }
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Cache-Control': 'public, max-age=300',
      });
      res.end(JSON.stringify({
        counters,
        privacy_threshold: STATS_PRIVACY_THRESHOLD,
        computed_at: latestComputedAt,
      }));
    } catch (err) {
      console.error('[Public-Stats-1138] Fehler:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'stats_failed' }));
    }
    return;
  }

  // ── GET /api/downloads — Desktop-Installer + APK aus Forgejo-Releases ───────
  // Aufgabe 375: Proxy auf die Forgejo-Release-Assets (öffentlich ausgeliefert).
  // Liefert die jüngsten Android- + Desktop-Installer mit SHA-256-Prüfsumme,
  // gruppiert nach Betriebssystem. 10-Min-Cache; bei Forgejo-Ausfall die letzte
  // gute Antwort weiterreichen statt hart zu failen.
  if (req.method === 'GET' && req.url === '/api/downloads') {
    const now = Date.now();
    if (_downloadsCache.data && (now - _downloadsCache.at) < DOWNLOADS_CACHE_TTL_MS) {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=600' });
      res.end(JSON.stringify(_downloadsCache.data));
      return;
    }
    try {
      const payload = await buildDownloadsPayload();
      _downloadsCache = { at: now, data: payload };
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=600' });
      res.end(JSON.stringify(payload));
    } catch (err) {
      console.error('[Downloads-375] Fehler:', err.message);
      if (_downloadsCache.data) {
        // Stale-while-error: lieber die letzte gute Liste als ein Fehler-Tab.
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=60' });
        res.end(JSON.stringify(_downloadsCache.data));
      } else {
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'downloads_unavailable' }));
      }
    }
    return;
  }

  // ── GET /api/desktop-update — Tauri-Update-Manifest der Desktop-Hülle ────────
  // Aufgabe 493: Der signierte Tauri-Updater der Windows-/Desktop-Hülle fragt
  // diesen Endpoint (tauri.conf.json → plugins.updater.endpoints). Antwort ist
  // das jüngste `desktop-v*`-Release als Tauri-Manifest (version + signature +
  // url je Plattform). 204 = kein installierbares signiertes Release vorhanden
  // → Updater meldet "kein Update". 10-Min-Cache, Stale-while-error wie bei
  // /api/downloads. Public-Read, kein Nutzer-Bezug, nichts gespeichert.
  if (req.method === 'GET' && req.url === '/api/desktop-update') {
    const now = Date.now();
    const sendManifest = (data, maxAge) => {
      if (!data) { res.writeHead(204); res.end(); return; }
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${maxAge}` });
      res.end(JSON.stringify(data));
    };
    if (_desktopUpdateCache.fetched && (now - _desktopUpdateCache.at) < DOWNLOADS_CACHE_TTL_MS) {
      sendManifest(_desktopUpdateCache.data, 600);
      return;
    }
    try {
      const payload = await buildDesktopUpdatePayload();
      _desktopUpdateCache = { at: now, fetched: true, data: payload }; // payload kann null sein (kein Release)
      sendManifest(payload, 600);
    } catch (err) {
      console.error('[DesktopUpdate-493] Fehler:', err.message);
      if (_desktopUpdateCache.fetched) {
        sendManifest(_desktopUpdateCache.data, 60);
      } else {
        // Kein gültiger Stand bekannt — 204 statt 5xx, damit der Updater den
        // Versuch sauber als "kein Update" verbucht und nicht den Nutzer stört.
        res.writeHead(204); res.end();
      }
    }
    return;
  }

  // ── GET /spaces/tags — Alle einzigartigen Tags ──────────────────────────────
  if (req.method === 'GET' && req.url === '/spaces/tags') {
    try {
      const stmt = db.prepare('SELECT tags FROM public_spaces WHERE oeffentlich = 1');
      const allTags = new Set();
      while (stmt.step()) {
        const row = stmt.getAsObject();
        for (const tag of JSON.parse(row.tags || '[]')) allTags.add(tag);
      }
      stmt.free();
      const sorted = [...allTags].sort((a, b) => String(a).localeCompare(String(b)));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ tags: sorted }));
    } catch {
      res.writeHead(500); res.end();
    }
    return;
  }

  // ── GET /spaces — Öffentliche Spaces abrufen ───────────────────────────────
  //
  // Aufgabe 193b (Audit 6.15, Befund 3): NUR die fürs Listing nötigen Spalten
  // ausgeben. Vorher `SELECT *` + `{...row}` — das serialisierte auch das
  // geheime `caldav_token` (Spalte seit 1161) in das öffentliche, unauthen-
  // tifizierte, CORS-`*`-Listing. Dieses Token ist die EINZIGE Absicherung von
  // GET /spaces/:id/calendar.ics; sein Leck hätte den privaten Raum-Kalender
  // für jeden lesbar gemacht. `gruender_id` bleibt im Listing (der JoinRequest-
  // Flow braucht sie) — die damit möglich gewesenen Lösch-/Überschreib-Angriffe
  // sind über die Signatur-Bindung von POST/DELETE /spaces (Befund 1+2) zu.
  if (req.method === 'GET' && req.url?.startsWith('/spaces')) {
    try {
      const url = new URL(req.url, `http://localhost:${PORT}`);
      const sprache = url.searchParams.get('sprache');
      const sort = url.searchParams.get('sort') ?? 'name';
      const tag = url.searchParams.get('tag');
      const search = url.searchParams.get('q');
      const maxFsk = url.searchParams.get('max_fsk');

      // Aufgabe 359 (Schritt P): AL-H-ID je Haus per LEFT JOIN mitliefern (reiner
      // Leser; die ID-Vergabe macht POST /spaces). Spalten mit ps. qualifiziert,
      // da al_id_registry ebenfalls eine device_id-Spalte hat.
      // Aufgabe 193d (Audit 6.15): ps.fsk mitliefern, damit der Client die
      // Alters-Schranke anzeigen und gegen die Konto-FSK prüfen kann.
      // Aufgabe 415: ps.join_identity mitliefern, damit der Anfragende die
      // Beitritts-Anforderung schon in der Suche sieht (analog ps.fsk).
      let query = 'SELECT ps.space_id, ps.name, ps.beschreibung, ps.sprache, ps.tags, ps.mitgliederzahl, ps.gruender_id, ps.erstellt_am, ps.letzte_aktivitaet, ps.oeffentlich, ps.fsk, ps.join_identity, reg.al_id FROM public_spaces ps LEFT JOIN al_id_registry reg ON reg.device_id = ps.space_id WHERE ps.oeffentlich = 1';
      const params = [];

      // Aufgabe 193d: Alters-Obergrenze. Räume über der gewünschten FSK-Stufe
      // gar nicht erst ausliefern (Server-seitige Vorfilterung; der Client setzt
      // zusätzlich die Konto-FSK als harte Schranke, da das Listing offen ist).
      if (maxFsk !== null && [0, 6, 12, 16, 18].includes(Number(maxFsk))) {
        query += ' AND ps.fsk <= ?';
        params.push(Number(maxFsk));
      }

      if (sprache) {
        query += ' AND ps.sprache = ?';
        params.push(sprache);
      }
      if (tag) {
        query += ' AND ps.tags LIKE ?';
        params.push(`%${tag}%`);
      }
      if (search) {
        query += ' AND (ps.name LIKE ? OR ps.beschreibung LIKE ?)';
        params.push(`%${search}%`, `%${search}%`);
      }

      switch (sort) {
        case 'mitglieder': query += ' ORDER BY ps.mitgliederzahl DESC'; break;
        case 'neueste':    query += ' ORDER BY ps.erstellt_am DESC'; break;
        case 'aktivitaet': query += ' ORDER BY ps.letzte_aktivitaet DESC'; break;
        default:           query += ' ORDER BY ps.name COLLATE NOCASE ASC'; break;
      }

      query += ' LIMIT 200';

      const stmt = db.prepare(query);
      if (params.length) stmt.bind(params);

      // 524c (Fälschungsschutz): die SQL-Vorfilterung auf ps.fsk <= max_fsk ist
      // nur eine grobe Schranke — der gespeicherte Wert kann veraltet (Freigabe
      // abgelaufen/zurückgenommen) oder am UI vorbei zu niedrig gesetzt sein.
      // Beim Ausliefern wird jede FSK live auf den Schutz-Boden angehoben; Häuser,
      // die dadurch über die gewünschte Obergrenze rutschen, fallen aus dem
      // Ergebnis. So sieht ein Kind ein Haus nie unter seiner echten, hand-
      // geprüften Altersfreigabe. Anheben ist monoton (≥ gespeichert) — die
      // SQL-Vorfilterung bleibt korrekt, sie lässt höchstens zu viel durch.
      const maxFskNum = (maxFsk !== null && [0, 6, 12, 16, 18].includes(Number(maxFsk))) ? Number(maxFsk) : null;
      const spaces = [];
      while (stmt.step()) {
        const row = stmt.getAsObject();
        const clampedFsk = Math.max(Number(row.fsk) || 18, effectiveApprovedFsk(row.space_id));
        if (maxFskNum !== null && clampedFsk > maxFskNum) continue;
        spaces.push({
          ...row,
          fsk: clampedFsk,
          tags: JSON.parse(row.tags || '[]'),
          oeffentlich: !!row.oeffentlich,
        });
      }
      stmt.free();

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ spaces }));
    } catch {
      res.writeHead(500); res.end();
    }
    return;
  }

  // ── POST /join-request — Beitrittsanfrage stellen ──────────────────────────
  if (req.method === 'POST' && req.url === '/join-request') {
    try {
      const body = await readBody(req);
      const { user_id, space_id, gruender_id, sealed } = JSON.parse(body);
      // 366u: optionaler verschlüsselter Namens-Blob (`enc:pw1:`) — der Server
      // sieht nur Ciphertext und reicht ihn opak weiter (WS-Notify + Persistenz).
      const joinSealed = typeof sealed === 'string' && sealed.length <= 8192 ? sealed : null;
      if (!user_id || !space_id || !gruender_id) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'user_id, space_id, gruender_id erforderlich' }));
        return;
      }
      // 1168 Sub c: gesperrter Raum nimmt keine neuen Beitritte mehr an.
      const joinSub = loadSpaceSubscription(space_id);
      if (joinSub) {
        const effective = computePayStatusFromExpiry(joinSub.pay_status, joinSub.paid_until);
        if (effective === 'suspended' || effective === 'deleted_pending') {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'space_suspended' }));
          return;
        }
      }
      // Aufgabe 1208: Permanent-Bann verhindert Beitrittsanfragen für diesen
      // Raum. EUDI-Hash-Match deckt auch ein abgespaltenes Zweit-Profil ab.
      const joinBan = findActiveSpaceBan(space_id, user_id);
      if (joinBan) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'space_banned', space_id }));
        return;
      }
      const now = new Date().toISOString();
      // Klartext-Name serverseitig ERZWUNGEN leer (Regel „Server nur Ciphertext",
      // 366u): aktuelle Clients schicken user_name ohnehin leer und sealen den
      // Namen für den Gründer; ein Alt-/Fremd-Client kann den Klartext-Pfad
      // nicht mehr befüllen. Die Spalte bleibt nur fürs Schema (Alt-Deployments).
      db.run(`
        INSERT OR IGNORE INTO join_requests (user_id, user_name, space_id, gruender_id, status, erstellt_am, sealed)
        VALUES (?, '', ?, ?, 'pending', ?, ?)
      `, [user_id, space_id, gruender_id, now, joinSealed]);

      // Wenn Gründer online → sofort per WebSocket benachrichtigen
      const founderSockets = onlineUsers.get(gruender_id);
      if (founderSockets) {
        const notify = JSON.stringify({ type: 'join_request', user_id, user_name: '', space_id, ...(joinSealed ? { sealed: joinSealed } : {}) });
        for (const ws of founderSockets) {
          if (ws.readyState === 1) ws.send(notify);
        }
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    } catch {
      res.writeHead(400); res.end();
    }
    return;
  }

  // ── GET /join-requests/:gruender_id — Ausstehende Anfragen für Gründer ────
  //
  // Aufgabe 185e: Eigentümer-Nachweis. Vorher gab der Endpoint ungeprüft alle
  // offenen Beitrittsanfragen eines Gründers heraus — inkl. Nutzer-ID +
  // Anzeigename der Anfragenden. Wer eine Gründer-ID kannte/riet, las mit, wer
  // wo beitreten will (Metadaten-Leck, Datensparsamkeit). Jetzt MUSS der
  // Abrufende beweisen, dass er der Gründer ist: Signatur über
  // `join-requests|<gruenderId>|<ts>` (±5 min gegen Replay) als Query-Parameter
  // (sig, ts, pubkey) — gleiche Bauart wie /whoami (280). Geprüft via
  // verifyIdentityOwnership (Verzeichnis-Schlüssel ODER selbst-zertifizierender
  // Public-Key, deckt auch Gründer ohne Verzeichnis-Eintrag ab).
  const joinReqMatch = req.method === 'GET' && req.url?.match(/^\/join-requests\/([^/?]+)(?:\?(.*))?$/);
  if (joinReqMatch) {
    try {
      const gruenderId = decodeURIComponent(joinReqMatch[1]);
      const qs = new URLSearchParams(joinReqMatch[2] || '');
      const sig = qs.get('sig');
      const ts = qs.get('ts');
      const tsNum = ts != null ? Number(ts) : NaN;
      if (!sig || !ts || !Number.isFinite(tsNum)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'signature_required' }));
        return;
      }
      if (Math.abs(Date.now() - tsNum) > 5 * 60 * 1000) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_skew' }));
        return;
      }
      let pubkeyJwk = null;
      const pubkeyRaw = qs.get('pubkey');
      if (pubkeyRaw) { try { pubkeyJwk = JSON.parse(pubkeyRaw); } catch { pubkeyJwk = null; } }
      const canonical = `join-requests|${gruenderId}|${ts}`;
      if (!(await verifyIdentityOwnership(gruenderId, sig, canonical, pubkeyJwk))) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const stmt = db.prepare(`SELECT * FROM join_requests WHERE gruender_id = ? AND status = 'pending'`);
      stmt.bind([gruenderId]);
      const requests = [];
      while (stmt.step()) requests.push(stmt.getAsObject());
      stmt.free();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ requests }));
    } catch {
      res.writeHead(500); res.end();
    }
    return;
  }

  // ── POST /join-request/respond — Anfrage genehmigen oder ablehnen ─────────
  //
  // Aufgabe 185e: Eigentümer-Nachweis. Vorher prüfte der Endpoint NICHT, ob der
  // Absender wirklich der Gründer (`gruender_id`) des Raums ist. Wer eine
  // Nutzer-ID + Raum-ID kannte, konnte eine gefälschte ANNAHME schicken — der
  // Empfänger-Client legt daraufhin lokal einen Platzhalter-Raum mit frei
  // wählbarem Namen/Beschreibung an (Phishing/Vortäuschung, auch auf Kind-
  // Geräten); ebenso ließen sich echte Anfragen fälschlich ABLEHNEN. Jetzt MUSS
  // der Antwortende beweisen, dass er die `gruender_id` ist (an die die Anfrage
  // adressiert war): Signatur über
  // `join-respond|<gruender_id>|<user_id>|<space_id>|<action>|<ts>` (±5 min
  // gegen Replay), geprüft via verifyIdentityOwnership (Verzeichnis-Schlüssel
  // ODER selbst-zertifizierender Public-Key — deckt auch Gründer ohne
  // Verzeichnis-Eintrag ab). Ungültig → verwerfen.
  if (req.method === 'POST' && req.url === '/join-request/respond') {
    try {
      const body = await readBody(req);
      const { user_id, space_id, gruender_id, action, space_name, space_template, space_description, gruender_name, signature, timestamp, gruender_public_key_jwk, sealed } = JSON.parse(body);
      // 366u: optionaler verschlüsselter Namens-Blob (`enc:pw1:`) für den
      // Anfragenden — Haus-/Gründer-Name reisen verschlüsselt, der Server reicht
      // ihn opak weiter (WS-Notify oder 24h-Inbox-Puffer).
      const respondSealed = typeof sealed === 'string' && sealed.length <= 8192 ? sealed : null;
      if (!user_id || !space_id || !gruender_id || !['approve', 'reject'].includes(action)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'user_id, space_id, gruender_id, action (approve|reject) erforderlich' }));
        return;
      }

      // Eigentümer-Nachweis (185e): der Antwortende muss die gruender_id sein.
      if (!signature || typeof timestamp !== 'number' || !Number.isFinite(timestamp)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'signature_required' }));
        return;
      }
      if (Math.abs(Date.now() - timestamp) > 5 * 60 * 1000) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_skew' }));
        return;
      }
      const respondCanonical = `join-respond|${gruender_id}|${user_id}|${space_id}|${action}|${timestamp}`;
      const respondJwk = gruender_public_key_jwk && typeof gruender_public_key_jwk === 'object' ? gruender_public_key_jwk : null;
      if (!(await verifyIdentityOwnership(gruender_id, signature, respondCanonical, respondJwk))) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }

      // Anfrage löschen
      db.run(`DELETE FROM join_requests WHERE user_id = ? AND space_id = ?`, [user_id, space_id]);

      // Nutzer benachrichtigen — online per WebSocket, offline per Inbox-Pufferung
      const notify = JSON.stringify({
        type: 'join_response', space_id, action,
        space_name: space_name ?? '', space_template: space_template ?? 'community',
        space_description: space_description ?? '',
        gruender_id, gruender_name: gruender_name ?? '',
        ...(respondSealed ? { sealed: respondSealed } : {}),
      });
      const userSockets = onlineUsers.get(user_id);
      let delivered = false;
      if (userSockets) {
        for (const ws of userSockets) {
          if (ws.readyState === 1) { ws.send(notify); delivered = true; }
        }
      }
      // 379a: offline → kein Inbox-Puffer mehr, nur Weck-Ruf. Der Gründer
      // beantwortet bei Bedarf erneut, sobald der Antragsteller wieder online ist.
      if (!delivered) wakeupTargetDevices(user_id);

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    } catch {
      res.writeHead(400); res.end();
    }
    return;
  }

  // ── POST /space-sync — Space-Daten an einen User senden (WS oder Inbox) ────
  if (req.method === 'POST' && req.url === '/space-sync') {
    try {
      // Aufgabe 240e (Audit 6.65 Befund B4): Der Aufrufer weist sich über den
      // `x-session-token`-Header aus (ausgestellt beim signierten WS-Auth,
      // authOwner). VORHER hing die Bann-/Soft-Block-Durchsetzung am frei
      // fälschbaren `x-aregoland-id`-Header und wurde bei FEHLENDEM Header
      // komplett übersprungen (`if (callerId)`): ein gesperrter Sender umging die
      // Sperre für den Persistenz-/Offline-Pfad, indem er den Header wegließ
      // (die Live-WS-Zustellung blieb über die Session-ID sauber gesperrt). Jetzt
      // fail-closed (an erster Stelle, vor jeder weiteren Verarbeitung) — ohne
      // gültigen, bewiesenen Token kein Sync — und die Durchsetzung läuft
      // bedingungslos über die unfälschbare Token-Identität.
      //
      // Der Token-Check steht VOR dem Body-Lesen: dieser Endpoint erlaubt als
      // einziger 1-MiB-Bodies — die soll nur puffern lassen, wer sich schon
      // ausgewiesen hat (Header liegen ohnehin vor dem Body vor).
      const callerSession = resolveSessionToken(req.headers['x-session-token']);
      if (!callerSession || !callerSession.authOwner) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'session_token_required' }));
        return;
      }
      const callerId = callerSession.deviceId;

      // 857: Rate-Limit VOR dem Body-Lesen. /space-sync ist ein Fan-Out mit
      // 1-MiB-Bodies (siehe SPACE_SYNC_RATE_LIMIT_PER_MIN) — eine geratelimitete
      // Anfrage soll nicht erst einen MiB in einen JS-Puffer puffern, bevor sie
      // abgewiesen wird (dieselbe Haltung wie der Token-Check darüber). Schlüssel
      // ist die bewiesene Aufrufer-Identität, nicht ein rotierbarer Header.
      // Keep-Alive bleibt sauber: der HTTP-Server verwirft einen nicht gelesenen
      // Request-Body selbst und gibt die Verbindung frei (kein readBody-Accumulate,
      // kein Connection:close nötig — verifiziert). Kein Pro-IP-Zusatz, weil die
      // Identität aus dem signierten authOwner-Token stammt (nicht pro Anfrage
      // wechselbar) und ein Pro-IP-Deckel NAT-Schulen bräche.
      {
        const now = Date.now();
        const recent = (spaceSyncRateLimit.get(callerId) || []).filter(t => t > now - 60_000);
        if (recent.length >= SPACE_SYNC_RATE_LIMIT_PER_MIN) {
          res.writeHead(429, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'rate_limit' }));
          return;
        }
        recent.push(now);
        spaceSyncRateLimit.set(callerId, recent);
      }

      const body = await readBody(req, SPACE_SYNC_MAX_BODY_BYTES);
      const { target_user_id, payload, enc, space_id: bodySpaceId } = JSON.parse(body);
      // 366c: Zwei Pfade. Neu: `enc` = opaker E2E-Envelope (libsignal-Ciphertext)
      // + Klartext-`space_id` (Routing/Enforcement) — der Server sieht den
      // Hausstand nie. Legacy: `payload` = Klartext-JSON (Alt-Clients vor 366c).
      const spaceId = (typeof bodySpaceId === 'string' && bodySpaceId)
        || (payload && payload.space_id) || null;
      if (!target_user_id || (!payload && !enc)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'target_user_id und payload/enc erforderlich' }));
        return;
      }

      // Aufgabe 1168 Sub c: gesperrte Räume dürfen keine Sync-Pushes mehr
      // senden — der Empfänger soll den letzten Stand sehen, nicht laufende
      // Updates. Karenz bleibt durch (Banner-Phase = volle Funktion).
      // 366c: gegen `spaceId` (Klartext-Top-Level) statt `payload.space_id`,
      // da der verschlüsselte Pfad keinen Klartext-Payload mehr hat.
      if (spaceId) {
        const sub = loadSpaceSubscription(spaceId);
        if (sub) {
          const effective = computePayStatusFromExpiry(sub.pay_status, sub.paid_until);
          if (effective === 'suspended' || effective === 'deleted_pending') {
            res.writeHead(403, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'space_suspended' }));
            return;
          }
        }
      }

      // Aufgabe 1208: Permanent-Bann-Enforcement. Über die Aregoland-ID ODER
      // den EUDI-Hash (Zweit-Profil-Schutz). Geht dem Soft-Block-Check voraus —
      // wenn ein User dauerhaft gesperrt ist, ist Soft-Block irrelevant.
      if (spaceId) {
        const ban = findActiveSpaceBan(spaceId, callerId);
        if (ban) {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            error: 'space_banned',
            space_id: ban.space_id,
            set_at: ban.set_at,
          }));
          return;
        }
      }

      // Aufgabe 1176: Soft-Block-Enforcement. Wenn der Sender (Token-Identität)
      // für diesen Raum mit scope='space-post' gesperrt ist, wird der Sync
      // abgelehnt. Damit findet die gemeldete Nachricht nicht den Weg zu
      // anderen Mitgliedern. Andere Felder (Settings/Members-Listen) reisen
      // ebenfalls über diesen Endpoint — aber der Aufrufer hat dann ohnehin
      // keine Berechtigung, sie zu setzen; Soft-Block bleibt der Standard-
      // Filter für „darfst hier nichts mehr schreiben".
      if (spaceId) {
        const block = findActiveSoftBlock(callerId, 'space-post', spaceId);
        if (block) {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            error: 'soft_blocked',
            scope: block.scope,
            scope_target: block.scope_target,
            expires_at: block.expires_at,
            reason: block.reason,
          }));
          return;
        }
      }

      // 366c: Verschlüsselter Pfad — der Server reicht nur den opaken Envelope
      // durch (kein Payload-Parsing, kein is_child-Lookup; die Anreicherung macht
      // der Empfänger über /is-child/lookup). `space_id` bleibt Klartext fürs
      // Routing/Enforcement oben und für die Empfänger-Dedup.
      let msg;
      if (enc) {
        msg = JSON.stringify({ type: 'space_sync_enc', space_id: spaceId, enc });
      } else {
      // 4.11: is_child-Propagation (NUR Legacy-Klartext-Pfad). Für jedes Member im
      // Payload den FSK-Status nachschlagen — Kinder sind FSK 6/12 (haben mindestens
      // einen Verwalter eingetragen). Nicht-Kinder bekommen das Flag explizit
      // entfernt, damit ein stale Wert aus älteren Senderdaten nicht
      // durchrutscht. Bei Server-Fehlern bleibt das Flag bestehen — der
      // Read-Side-ODER aus 4.10 schützt weiter über die Eltern-Markierung.
      if (Array.isArray(payload.members) && payload.members.length > 0) {
        const memberIds = payload.members
          .map(m => m && typeof m.deviceId === 'string' ? m.deviceId : null)
          .filter(Boolean);
        if (memberIds.length > 0) {
          try {
            const placeholders = memberIds.map(() => '?').join(',');
            const rows = db.exec(
              `SELECT device_id, fsk_stufe, guardian_1, guardian_2
               FROM user_auth WHERE device_id IN (${placeholders})`,
              memberIds
            );
            const childSet = new Set();
            if (rows.length && rows[0].values.length) {
              for (const r of rows[0].values) {
                const [aid, fsk, g1, g2] = r;
                // Kind = eingetragener Verwalter ODER FSK genau 6/12.
                // fsk-0 (DB-Default unverifizierter Konten) darf NICHT per
                // FSK als Kind gelten — sonst werden unverifizierte
                // Erwachsene fälschlich als geschütztes Kind klassifiziert.
                if (!!(g1 || g2) || fsk === 6 || fsk === 12) {
                  childSet.add(aid);
                }
              }
            }
            payload.members = payload.members.map(m => {
              if (!m || typeof m.deviceId !== 'string') return m;
              if (childSet.has(m.deviceId)) {
                return { ...m, is_child: true };
              }
              const { is_child: _drop, ...rest } = m;
              return rest;
            });
          } catch {
            // Server-Lookup fehlgeschlagen — Payload unverändert weitergeben.
            // Read-Side-ODER greift trotzdem über Eltern-Markierung.
          }
        }
      }

        msg = JSON.stringify({ type: 'space_sync', ...payload });
      }

      // Online per WebSocket
      const userSockets = onlineUsers.get(target_user_id);
      let delivered = false;
      if (userSockets) {
        for (const ws of userSockets) {
          // 857: Fan-Out-Backpressure. Staut sich in der Sende-Warteschlange
          // dieses Sockets schon mehr als das Limit (langsamer/hängender
          // Empfänger), wird der Frame VERWORFEN statt weiter in den Server-RAM
          // gepuffert — der Voll-Sync heilt über die Versions-Probe selbst.
          // `delivered` bleibt für diesen Socket falsch: sind ALLE Geräte
          // verstopft, greift unten der Weck-Ruf (behandelt wie offline).
          if (ws.readyState === 1 && ws.bufferedAmount <= SPACE_SYNC_SOCKET_BUFFER_LIMIT) {
            ws.send(msg); delivered = true;
          }
        }
      }
      // 379a: offline → kein Inbox-Puffer mehr, nur Weck-Ruf. Den Voll-Sync holt
      // sich der Empfänger beim nächsten direkten Treffen über den P2P-Schnappschuss
      // (bzw. über einen haus-weiten Knoten, falls einer online ist, siehe unten).
      if (!delivered) wakeupTargetDevices(target_user_id);

      // Aufgabe 1217 Sub d (Card 6.73): Haus-weite Knoten halten den Voll-
      // Snapshot des Spaces für Replay an offline Mitglieder. Scoped Knoten
      // bekommen den Voll-Sync NICHT — sie würden sonst Mitglieder/Aufgaben
      // sehen, die ihren Räumen nicht zugewiesen sind (Disney-Privacy).
      if (spaceId) {
        const hausNodes = getHausWeitNodeSocketsForSpace(spaceId);
        for (const nodeWs of hausNodes) {
          // 857: dieselbe Backpressure wie beim Ziel-Fan-Out — ein Knoten, dessen
          // Sende-Warteschlange volläuft, bekommt den Frame nicht (verworfen statt
          // gepuffert); ein Knoten holt einen verpassten Snapshot ohnehin nach.
          if (nodeWs.bufferedAmount > SPACE_SYNC_SOCKET_BUFFER_LIMIT) continue;
          try { nodeWs.send(msg); } catch {}
        }
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, delivered }));
    } catch (err) {
      // Zu großer Body → 413 MIT Log statt stummem 400. Genau dieses Schweigen
      // hat den kaputten Haus-Sync sechs Wochen versteckt (Befund 814): jeder
      // Voll-Sync über der Grenze verschwand als anonymes 400 ohne Log, und der
      // Sender eines großen Hausstands war lautlos abgeschnitten. Der 413 ist
      // außerdem eindeutig vom 400 der Feld-/JSON-Prüfung unterscheidbar —
      // Tests und Clients können „zu groß" von „kaputter Body" trennen.
      // Die Antwort geht VOR dem readBody-destroy raus (setImmediate dort).
      // `Connection: close` ist Pflicht: der destroy kappt den Socket mitten im
      // Upload → TCP-RST, das ohne dieses Signal als ECONNRESET auf der nächsten
      // keep-alive-wiederverwendeten Anfrage durchschlägt (Details bei readBody).
      if (err && err.code === 'body_too_large') {
        console.warn(`[space-sync] Sync abgewiesen: Body ${err.receivedBytes} B > Limit ${err.maxBytes} B — Sender bekommt 413`);
        res.writeHead(413, { 'Content-Type': 'application/json', 'Connection': 'close' });
        res.end(JSON.stringify({ error: 'body_too_large', max_bytes: err.maxBytes }));
      } else {
        res.writeHead(400); res.end();
      }
    }
    return;
  }

  // ── POST /is-child/lookup — Bulk-Lookup is_child für Backfill (4.11) ──────
  //
  // Body: { deviceIds: string[], signature, timestamp }
  // Header: x-aregoland-id (Aufrufer)
  // Antwort: { [deviceId: string]: boolean }
  //
  // Wird vom Backfill-useEffect der App beim ersten Start nach Deployment
  // aufgerufen, um bestehende SpaceMember-Einträge ohne is_child-Flag
  // nachzuziehen. „Kind" = FSK genau 6/12 oder mindestens ein eingetragener
  // Verwalter (guardian_1/_2). fsk-0 (unverifiziert) ist KEIN Kind.
  // Unbekannte IDs antworten mit false.
  //
  // Auth (Aufgabe 298): Der Aufrufer muss sich ausweisen — x-aregoland-id-
  // Header + ECDSA-P-256-Signatur über `is-child-lookup|<callerId>|<timestamp>`,
  // Skew ±60 s, geprüft via verifyEcdsaSignature. Dazu Rate-Limit 30/min pro
  // Aufrufer. Damit ist das anonyme Massen-Abfragen des Kind-Status zu.
  //
  // Einen echten „gemeinsamer-Raum"-Check kann der Server NICHT leisten — die
  // Raum-Mitgliedschaften liegen nur auf den Geräten, es gibt keine Server-
  // Mitglieder-DB (Server-weiß-wenig-Prinzip). Die Privacy entsteht wie bei
  // /space-sync dadurch, dass der Aufrufer nur über die selbst mitgeschickten,
  // ihm ohnehin bekannten IDs etwas erfährt — nicht durch eine Server-Prüfung.
  if (req.method === 'POST' && req.url === '/is-child/lookup') {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId || typeof callerId !== 'string') {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'device_id_header_required' }));
        return;
      }
      const body = await readBody(req);
      const parsed = JSON.parse(body || '{}');
      const { deviceIds, signature, timestamp } = parsed;
      if (!signature || typeof timestamp !== 'number') {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'signature_required' }));
        return;
      }
      if (!Number.isFinite(timestamp) || Math.abs(Date.now() - timestamp) > 60_000) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_skew' }));
        return;
      }
      const canonical = `is-child-lookup|${callerId}|${timestamp}`;
      const sigOk = await verifyEcdsaSignature(String(callerId), String(signature), canonical);
      if (!sigOk) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      // Rate-Limit: max 30 Anfragen/Minute pro ausgewiesenem Aufrufer.
      const now = Date.now();
      const minuteAgo = now - 60_000;
      const recent = (isChildLookupRateLimit.get(String(callerId)) || []).filter(t => t > minuteAgo);
      if (recent.length >= 30) {
        res.writeHead(429, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'rate_limit' }));
        return;
      }
      recent.push(now);
      isChildLookupRateLimit.set(String(callerId), recent);
      if (!Array.isArray(deviceIds)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'deviceIds erforderlich' }));
        return;
      }
      const cleanIds = deviceIds
        .filter(id => typeof id === 'string' && id.length > 0)
        .slice(0, 1000); // Sicherheits-Cap gegen riesige Requests
      const result = {};
      for (const id of cleanIds) result[id] = false;
      if (cleanIds.length > 0) {
        const placeholders = cleanIds.map(() => '?').join(',');
        const rows = db.exec(
          `SELECT device_id, fsk_stufe, guardian_1, guardian_2
           FROM user_auth WHERE device_id IN (${placeholders})`,
          cleanIds
        );
        if (rows.length && rows[0].values.length) {
          for (const r of rows[0].values) {
            const [aid, fsk, g1, g2] = r;
            // Kind = eingetragener Verwalter ODER FSK genau 6/12. fsk-0
            // (DB-Default unverifizierter Konten) ist KEIN Kind-Kriterium.
            if (!!(g1 || g2) || fsk === 6 || fsk === 12) {
              result[aid] = true;
            }
          }
        }
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(result));
    } catch {
      res.writeHead(400); res.end();
    }
    return;
  }

  // ── Aufgabe 1176: Soft-Block-Endpoints (Niu Niu Niu) ──────────────────────
  //
  // Setzen, Listen und Widerruf von Soft-Blocks.
  //
  // Auth (Aufgabe 240b, Audit 6.65 Befund B1/B2): Der Aufrufer muss sich
  // kryptografisch ausweisen — x-aregoland-id-Header == set_by/revoked_by, plus
  // ECDSA-P-256-Signatur über eine kanonische Zeichenkette mit Zeitstempel
  // (Skew ±60 s), geprüft via verifyIdentityOwnership (Verzeichnis-Schlüssel
  // ODER selbst-zertifizierender Schlüssel — deckt auch Kind-Setzer ab). Vorher
  // war set_by ein frei wählbares Feld, sodass JEDER anonym fremde Nutzer
  // sperren/freigeben konnte (B1, live belegt). Eine echte Founder/Admin-Rollen-
  // Prüfung kann der Server NICHT leisten — er führt bewusst kein Mitglieder-
  // Roster (Server-weiß-wenig-Prinzip, vgl. /is-child/lookup 298, /space-sync).
  // Die Signatur bindet den Eintrag aber unfälschbar an eine echte Identität,
  // sodass der persistierte set_by-Audit-Trail belastbar ist und anonymer
  // Massen-Missbrauch ausgeschlossen ist; die Founder/Admin-Gate bleibt im
  // Client (canSetSoftBlock). Die plattformweite Rollen-Härtung ist die offene
  // systemische Frage aus Befund B4 (an CEO).

  // POST /soft-block — neuen Block setzen.
  if (req.method === 'POST' && req.url === '/soft-block') {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId || typeof callerId !== 'string') {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'device_id_header_required' }));
        return;
      }
      const body = await readBody(req);
      const parsed = JSON.parse(body || '{}');
      const { device_id, scope, scope_target, reason, duration_days, set_by, signature, timestamp, set_by_public_key_jwk } = parsed;
      if (!device_id || !scope || !scope_target || !set_by) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'device_id, scope, scope_target, set_by erforderlich' }));
        return;
      }
      if (String(set_by) !== String(callerId)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'set_by_mismatch' }));
        return;
      }
      if (!signature || typeof timestamp !== 'number') {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'signature_required' }));
        return;
      }
      if (!Number.isFinite(timestamp) || Math.abs(Date.now() - timestamp) > 60_000) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_skew' }));
        return;
      }
      const canonical = `soft-block-set|${callerId}|${device_id}|${scope}|${scope_target}|${timestamp}`;
      const sigOk = await verifyIdentityOwnership(String(callerId), String(signature), canonical, set_by_public_key_jwk);
      if (!sigOk) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      if (!VALID_SOFT_BLOCK_SCOPES.has(scope)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'unbekannter scope', allowed: [...VALID_SOFT_BLOCK_SCOPES] }));
        return;
      }
      const days = Number(duration_days);
      if (!Number.isFinite(days) || days <= 0 || days > 90) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'duration_days muss zwischen 0 und 90 liegen' }));
        return;
      }
      const id = `sb-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      const now = new Date();
      const expiresAt = new Date(now.getTime() + days * 24 * 60 * 60 * 1000);
      db.run(
        `INSERT INTO aregoland_soft_blocks (id, device_id, scope, scope_target, reason, set_by, set_at, expires_at, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active')`,
        [id, String(device_id), String(scope), String(scope_target), String(reason ?? ''), String(set_by), now.toISOString(), expiresAt.toISOString()]
      );
      // Online-Empfang: dem Betroffenen Bescheid geben, damit seine UI live
      // den neuen Block anzeigt (und ggf. laufende Aktionen zurückzieht).
      const userSockets = onlineUsers.get(String(device_id));
      if (userSockets) {
        const msg = JSON.stringify({ type: 'soft_block_set', id, scope, scope_target, expires_at: expiresAt.toISOString(), reason: reason ?? '' });
        for (const ws of userSockets) {
          if (ws.readyState === 1) ws.send(msg);
        }
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: true,
        block: {
          id, device_id, scope, scope_target,
          reason: String(reason ?? ''),
          set_by, set_at: now.toISOString(), expires_at: expiresAt.toISOString(),
          status: 'active',
        },
      }));
    } catch (err) {
      console.error('[Soft-Block-1176] POST /soft-block fehlgeschlagen:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // GET /soft-blocks?device_id=...&ts=...&sig=...[&caller_pubkey=...]
  // include_inactive=1 fügt expired/revoked hinzu (für Audit/History-Sicht).
  //
  // Auth (240b/B2): vorher offen — JEDER konnte zu jeder ID die Sperren samt
  // frei eingetipptem reason-Text abrufen (Moderations-/Datenleck, live belegt).
  // Jetzt muss sich der Aufrufer ausweisen (x-aregoland-id + Signatur über
  // `soft-blocks-list|<callerId>|<deviceId>|<ts>`, Skew ±60 s). Die vollen
  // Datensätze (inkl. reason) bekommt NUR der Betroffene selbst
  // (callerId == deviceId, „Aktive Sperren" in den Einstellungen). Andere
  // ausgewiesene Aufrufer (Founder/Admin im Meldungen-Tab) erhalten nur die
  // Stufen-`suggestion` (Zähler für den Eskalations-Vorschlag) — die UI nutzt
  // für fremde IDs ohnehin ausschließlich `suggestion`, nie die blocks-Liste.
  if (req.method === 'GET' && req.url.startsWith('/soft-blocks')) {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId || typeof callerId !== 'string') {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'device_id_header_required' }));
        return;
      }
      const url = new URL(req.url, 'http://x');
      const deviceId = url.searchParams.get('device_id');
      if (!deviceId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'device_id erforderlich' }));
        return;
      }
      const ts = Number(url.searchParams.get('ts'));
      const sig = url.searchParams.get('sig');
      if (!sig || !Number.isFinite(ts)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'signature_required' }));
        return;
      }
      if (Math.abs(Date.now() - ts) > 60_000) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_skew' }));
        return;
      }
      let callerPubkey = null;
      const rawPubkey = url.searchParams.get('caller_pubkey');
      if (rawPubkey) { try { callerPubkey = JSON.parse(rawPubkey); } catch {} }
      const canonical = `soft-blocks-list|${callerId}|${deviceId}|${ts}`;
      const sigOk = await verifyIdentityOwnership(String(callerId), String(sig), canonical, callerPubkey);
      if (!sigOk) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const includeInactive = url.searchParams.get('include_inactive') === '1';
      const suggestion = suggestSoftBlockDurationDays(deviceId);
      // Volle Datensätze nur an den Betroffenen selbst; sonst nur die Zähler.
      const blocks = String(callerId) === String(deviceId)
        ? listSoftBlocksForUser(deviceId, { includeInactive })
        : [];
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ blocks, suggestion }));
    } catch (err) {
      console.error('[Soft-Block-1176] GET /soft-blocks fehlgeschlagen:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'internal' }));
    }
    return;
  }

  // POST /soft-block/<id>/revoke — Block widerrufen (Admin-Aktion).
  // Auth wie POST /soft-block (240b/B1): x-aregoland-id == revoked_by + Signatur.
  if (req.method === 'POST' && /^\/soft-block\/[^/]+\/revoke$/.test(req.url)) {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId || typeof callerId !== 'string') {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'device_id_header_required' }));
        return;
      }
      const id = req.url.split('/')[2];
      const body = await readBody(req);
      const parsed = JSON.parse(body || '{}');
      const revokedBy = parsed.revoked_by;
      const { signature, timestamp, revoked_by_public_key_jwk } = parsed;
      if (!revokedBy) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'revoked_by erforderlich' }));
        return;
      }
      if (String(revokedBy) !== String(callerId)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'revoked_by_mismatch' }));
        return;
      }
      if (!signature || typeof timestamp !== 'number') {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'signature_required' }));
        return;
      }
      if (!Number.isFinite(timestamp) || Math.abs(Date.now() - timestamp) > 60_000) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_skew' }));
        return;
      }
      const canonical = `soft-block-revoke|${callerId}|${id}|${timestamp}`;
      const sigOk = await verifyIdentityOwnership(String(callerId), String(signature), canonical, revoked_by_public_key_jwk);
      if (!sigOk) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const rows = db.exec(
        `SELECT device_id, scope, scope_target, status FROM aregoland_soft_blocks WHERE id = ?`,
        [id]
      );
      if (!rows.length || !rows[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'not_found' }));
        return;
      }
      const [deviceId, scope, scopeTarget, status] = rows[0].values[0];
      if (status !== 'active') {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'not_active', status }));
        return;
      }
      const now = new Date().toISOString();
      db.run(
        `UPDATE aregoland_soft_blocks SET status = 'revoked', revoked_at = ?, revoked_by = ? WHERE id = ?`,
        [now, String(revokedBy), id]
      );
      // Push: den Betroffenen über den Widerruf informieren.
      const userSockets = onlineUsers.get(String(deviceId));
      if (userSockets) {
        const msg = JSON.stringify({ type: 'soft_block_revoked', id, scope, scope_target: scopeTarget });
        for (const ws of userSockets) {
          if (ws.readyState === 1) ws.send(msg);
        }
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, id, status: 'revoked', revoked_at: now }));
    } catch (err) {
      console.error('[Soft-Block-1176] POST /soft-block/.../revoke fehlgeschlagen:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // ── Aufgabe 1208: Permanent-Bann-Endpoints (Haus-Hausrecht auf EUDI-Ebene) ─
  //
  // Der Server ist die EUDI-Wand davor — das Haus/UI sieht den eudi_hash
  // niemals. Beim Setzen löst der Server den Hash über findEudiHashForCleanup
  // auf (NICHT findEudiHashForDeviceId — siehe Begründung am Aufruf weiter
  // unten) und persistiert ihn parallel zur Aregoland-ID. Beim Beitritts-Check
  // schlägt findActiveSpaceBan sowohl direkt als auch über den Hash an, sodass
  // ein abgespaltenes Zweit-Profil derselben Person ebenfalls aus dem Raum
  // ausgesperrt bleibt.
  //
  // Auth (Aufgabe 246b, Audit 6.71): identisch zum Soft-Block-Pfad (240b/B1/B2).
  // Der Aufrufer weist sich kryptografisch aus — x-aregoland-id-Header ==
  // set_by/revoked_by, plus ECDSA-P-256-Signatur über eine kanonische
  // Zeichenkette mit Zeitstempel (Skew ±60 s), geprüft via
  // verifyIdentityOwnership. Vorher war set_by ein frei wählbares Feld und die
  // Endpoints völlig offen, sodass JEDER anonym fremde Nutzer aus jedem Haus
  // dauerhaft sperren/freigeben oder die Bann-Listen abgreifen konnte. Eine
  // echte Founder/Admin-Rollen-Prüfung kann der Server NICHT leisten — er führt
  // bewusst kein Mitglieder-Roster (Server-weiß-wenig-Prinzip). Die Signatur
  // bindet den Eintrag aber unfälschbar an eine echte Identität (belastbarer
  // set_by-Audit-Trail, kein anonymer Massen-Missbrauch); die Founder/Admin-Gate
  // bleibt im Client (canSetSpaceBan). Die volle Bann-Liste samt reason bekommt
  // bei /space-bans-for-user nur der Betroffene selbst (callerId == device_id).

  if (req.method === 'POST' && req.url === '/space-ban') {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId || typeof callerId !== 'string') {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'device_id_header_required' }));
        return;
      }
      const body = await readBody(req);
      const parsed = JSON.parse(body || '{}');
      const { space_id, device_id, reason, set_by, signature, timestamp, set_by_public_key_jwk } = parsed;
      if (!space_id || !device_id || !set_by) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'space_id, device_id, set_by erforderlich' }));
        return;
      }
      if (String(set_by) !== String(callerId)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'set_by_mismatch' }));
        return;
      }
      if (!signature || typeof timestamp !== 'number') {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'signature_required' }));
        return;
      }
      if (!Number.isFinite(timestamp) || Math.abs(Date.now() - timestamp) > 60_000) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_skew' }));
        return;
      }
      const canonical = `space-ban-set|${callerId}|${space_id}|${device_id}|${timestamp}`;
      const sigOk = await verifyIdentityOwnership(String(callerId), String(signature), canonical, set_by_public_key_jwk);
      if (!sigOk) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      // Doppel-Bann verhindern — gibt es schon einen aktiven Bann für diese
      // ID in diesem Space, einfach den vorhandenen zurückgeben.
      const existing = findActiveSpaceBan(String(space_id), String(device_id));
      if (existing) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, ban: existing, already_active: true }));
        return;
      }
      // findEudiHashForCleanup statt findEudiHashForDeviceId, damit auch
      // abgespaltene Profile (is_separated=1) ihren Hash mitgeben — sonst
      // würde der Bann ein abgespaltenes Zweit-Profil nicht erfassen, was
      // genau der Zweck der Aufgabe verfehlen würde.
      const eudiHash = findEudiHashForCleanup(String(device_id));
      const id = `sban-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      const now = new Date().toISOString();
      db.run(
        `INSERT INTO aregoland_space_bans (id, space_id, device_id, eudi_hash, reason, set_by, set_at, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'active')`,
        [id, String(space_id), String(device_id), eudiHash ?? null, String(reason ?? ''), String(set_by), now]
      );
      // Push an den Betroffenen — UI kann die „Aktive Sperren"-Sektion
      // live aktualisieren und laufende Aktionen zurückziehen.
      const userSockets = onlineUsers.get(String(device_id));
      if (userSockets) {
        const msg = JSON.stringify({ type: 'space_ban_set', id, space_id: String(space_id), reason: String(reason ?? '') });
        for (const ws of userSockets) {
          if (ws.readyState === 1) ws.send(msg);
        }
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: true,
        ban: {
          id,
          space_id: String(space_id),
          device_id: String(device_id),
          reason: String(reason ?? ''),
          set_by: String(set_by),
          set_at: now,
          status: 'active',
          revoked_at: null,
          revoked_by: null,
        },
      }));
    } catch (err) {
      console.error('[Space-Ban-1208] POST /space-ban fehlgeschlagen:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // GET /space-bans?space_id=... — aktive Banns für ein Space (für den
  // Meldungen-Tab und die Settings-Audit-Sicht des Founders). Antwort enthält
  // keinen eudi_hash. include_revoked=1 schließt widerrufene Einträge mit ein.
  if (req.method === 'GET' && req.url.startsWith('/space-bans-for-user')) {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId || typeof callerId !== 'string') {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'device_id_header_required' }));
        return;
      }
      const url = new URL(req.url, 'http://x');
      const deviceId = url.searchParams.get('device_id');
      if (!deviceId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'device_id erforderlich' }));
        return;
      }
      const ts = Number(url.searchParams.get('ts'));
      const sig = url.searchParams.get('sig');
      if (!sig || !Number.isFinite(ts)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'signature_required' }));
        return;
      }
      if (Math.abs(Date.now() - ts) > 60_000) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_skew' }));
        return;
      }
      let callerPubkey = null;
      const rawPubkey = url.searchParams.get('caller_pubkey');
      if (rawPubkey) { try { callerPubkey = JSON.parse(rawPubkey); } catch {} }
      const canonical = `space-bans-for-user|${callerId}|${deviceId}|${ts}`;
      const sigOk = await verifyIdentityOwnership(String(callerId), String(sig), canonical, callerPubkey);
      if (!sigOk) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      // Volle Bann-Liste (inkl. reason) nur an den Betroffenen selbst — die
      // „Aktive Sperren"-Sektion in den Einstellungen. Sonst leere Liste.
      const bans = String(callerId) === String(deviceId) ? listSpaceBansForUser(deviceId) : [];
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ bans }));
    } catch (err) {
      console.error('[Space-Ban-1208] GET /space-bans-for-user fehlgeschlagen:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'internal' }));
    }
    return;
  }
  if (req.method === 'GET' && req.url.startsWith('/space-bans')) {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId || typeof callerId !== 'string') {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'device_id_header_required' }));
        return;
      }
      const url = new URL(req.url, 'http://x');
      const spaceId = url.searchParams.get('space_id');
      if (!spaceId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'space_id erforderlich' }));
        return;
      }
      const ts = Number(url.searchParams.get('ts'));
      const sig = url.searchParams.get('sig');
      if (!sig || !Number.isFinite(ts)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'signature_required' }));
        return;
      }
      if (Math.abs(Date.now() - ts) > 60_000) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_skew' }));
        return;
      }
      let callerPubkey = null;
      const rawPubkey = url.searchParams.get('caller_pubkey');
      if (rawPubkey) { try { callerPubkey = JSON.parse(rawPubkey); } catch {} }
      // Authentifizierter Aufrufer (verhindert anonymes Abgreifen der Bann-Liste
      // samt reason); die Founder/Admin-Rolle gated der Client (kein Roster
      // server-seitig, Server-weiß-wenig-Prinzip — vgl. Soft-Block 240b/B2).
      const canonical = `space-bans-list|${callerId}|${spaceId}|${ts}`;
      const sigOk = await verifyIdentityOwnership(String(callerId), String(sig), canonical, callerPubkey);
      if (!sigOk) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const includeRevoked = url.searchParams.get('include_revoked') === '1';
      const bans = listSpaceBansForSpace(spaceId, { includeRevoked });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ bans }));
    } catch (err) {
      console.error('[Space-Ban-1208] GET /space-bans fehlgeschlagen:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'internal' }));
    }
    return;
  }

  // POST /space-ban/<id>/revoke — Widerruf eines Permanent-Banns.
  // Auth wie POST /space-ban (246b): x-aregoland-id == revoked_by + Signatur.
  if (req.method === 'POST' && /^\/space-ban\/[^/]+\/revoke$/.test(req.url)) {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId || typeof callerId !== 'string') {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'device_id_header_required' }));
        return;
      }
      const id = req.url.split('/')[2];
      const body = await readBody(req);
      const parsed = JSON.parse(body || '{}');
      const revokedBy = parsed.revoked_by;
      const { signature, timestamp, revoked_by_public_key_jwk } = parsed;
      if (!revokedBy) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'revoked_by erforderlich' }));
        return;
      }
      if (String(revokedBy) !== String(callerId)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'revoked_by_mismatch' }));
        return;
      }
      if (!signature || typeof timestamp !== 'number') {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'signature_required' }));
        return;
      }
      if (!Number.isFinite(timestamp) || Math.abs(Date.now() - timestamp) > 60_000) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_skew' }));
        return;
      }
      const canonical = `space-ban-revoke|${callerId}|${id}|${timestamp}`;
      const sigOk = await verifyIdentityOwnership(String(callerId), String(signature), canonical, revoked_by_public_key_jwk);
      if (!sigOk) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const rows = db.exec(
        `SELECT space_id, device_id, status FROM aregoland_space_bans WHERE id = ?`,
        [id]
      );
      if (!rows.length || !rows[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'not_found' }));
        return;
      }
      const [spaceId, deviceId, status] = rows[0].values[0];
      if (status !== 'active') {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'not_active', status }));
        return;
      }
      const now = new Date().toISOString();
      db.run(
        `UPDATE aregoland_space_bans SET status = 'revoked', revoked_at = ?, revoked_by = ? WHERE id = ?`,
        [now, String(revokedBy), id]
      );
      const userSockets = onlineUsers.get(String(deviceId));
      if (userSockets) {
        const msg = JSON.stringify({ type: 'space_ban_revoked', id, space_id: String(spaceId) });
        for (const ws of userSockets) {
          if (ws.readyState === 1) ws.send(msg);
        }
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, id, status: 'revoked', revoked_at: now }));
    } catch (err) {
      console.error('[Space-Ban-1208] POST /space-ban/.../revoke fehlgeschlagen:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // ── Aufgabe 418b: Persönlicher Kontakt-Block auf EUDI-Hash ─────────────────
  //
  // POST /contact-ban — ein Nutzer (x-aregoland-id == blocker_id) blockiert eine
  // Person dauerhaft. Der Server löst den EUDI-Hash der Ziel-ID auf (via
  // findEudiHashForCleanup) und speichert ihn parallel — so greift der Block auch
  // gegen ein NEUES/abgespaltenes Profil derselben Person. Auth wie der Haus-Bann
  // (246b): Signatur über `contact-ban-set|<blocker>|<target>|<ts>`, geprüft via
  // verifyIdentityOwnership (Verzeichnis- ODER self-zertifizierender Schlüssel).
  // Der Block setzt sich client-seitig (localStorage) ohnehin; dieser Endpoint
  // hebt ihn nur auf EUDI-Ebene, damit das „neues Profil schreibt mich an"-Loch
  // zu ist. Antwort führt KEINEN eudi_hash (Privacy-Asymmetrie).
  if (req.method === 'POST' && req.url === '/contact-ban') {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId || typeof callerId !== 'string') {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'device_id_header_required' }));
        return;
      }
      const body = await readBody(req);
      const parsed = JSON.parse(body || '{}');
      const { target_id, signature, timestamp, blocker_public_key_jwk } = parsed;
      if (!target_id) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'target_id erforderlich' }));
        return;
      }
      if (String(target_id) === String(callerId)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'cannot_block_self' }));
        return;
      }
      if (!signature || typeof timestamp !== 'number') {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'signature_required' }));
        return;
      }
      if (!Number.isFinite(timestamp) || Math.abs(Date.now() - timestamp) > 60_000) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_skew' }));
        return;
      }
      const canonical = `contact-ban-set|${callerId}|${target_id}|${timestamp}`;
      const sigOk = await verifyIdentityOwnership(String(callerId), String(signature), canonical, blocker_public_key_jwk);
      if (!sigOk) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      // Doppel-Block verhindern — existiert schon ein aktiver Block für genau
      // diese Ziel-ID, einfach idempotent bestätigen (der EUDI-gespiegelte Treffer
      // bleibt unberührt, das hier ist die direkte device_id-Bindung).
      const existing = db.exec(
        `SELECT id FROM aregoland_contact_bans WHERE blocker_id = ? AND target_id = ? AND status = 'active' LIMIT 1`,
        [String(callerId), String(target_id)]
      );
      if (existing.length && existing[0].values.length) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, already_active: true }));
        return;
      }
      const targetEudi = findEudiHashForCleanup(String(target_id));
      const blockerEudi = findEudiHashForCleanup(String(callerId));
      const id = `cban-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      const now = new Date().toISOString();
      db.run(
        `INSERT INTO aregoland_contact_bans (id, blocker_id, blocker_eudi_hash, target_id, target_eudi_hash, set_at, status)
         VALUES (?, ?, ?, ?, ?, ?, 'active')`,
        [id, String(callerId), blockerEudi ?? null, String(target_id), targetEudi ?? null, now]
      );
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, id, set_at: now, status: 'active' }));
    } catch (err) {
      console.error('[Contact-Ban-418b] POST /contact-ban fehlgeschlagen:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // POST /contact-ban/revoke — Aufheben durch denselben Blockierenden. Aufgehoben
  // wird über die Ziel-ID (der Client kennt nur die device_id, nie den Hash):
  // alle aktiven Blocks (blocker_id, target_id) gehen auf 'revoked'. Auth analog
  // /contact-ban: Signatur über `contact-ban-revoke|<blocker>|<target>|<ts>`.
  if (req.method === 'POST' && req.url === '/contact-ban/revoke') {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId || typeof callerId !== 'string') {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'device_id_header_required' }));
        return;
      }
      const body = await readBody(req);
      const parsed = JSON.parse(body || '{}');
      const { target_id, signature, timestamp, blocker_public_key_jwk } = parsed;
      if (!target_id) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'target_id erforderlich' }));
        return;
      }
      if (!signature || typeof timestamp !== 'number') {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'signature_required' }));
        return;
      }
      if (!Number.isFinite(timestamp) || Math.abs(Date.now() - timestamp) > 60_000) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_skew' }));
        return;
      }
      const canonical = `contact-ban-revoke|${callerId}|${target_id}|${timestamp}`;
      const sigOk = await verifyIdentityOwnership(String(callerId), String(signature), canonical, blocker_public_key_jwk);
      if (!sigOk) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const now = new Date().toISOString();
      // Aufheben gilt person-weit: jedes meiner Geräte/Profile darf den Block
      // lösen (blocker direkt ODER über EUDI-Hash). Ziel-Seite über die device_id,
      // die der Client kennt — plus deren EUDI-Hash, falls der Block über ein
      // anderes Profil derselben Person gesetzt wurde.
      const blockerEudi = findEudiHashForCleanup(String(callerId));
      const targetEudi = findEudiHashForCleanup(String(target_id));
      db.run(
        `UPDATE aregoland_contact_bans SET status = 'revoked', revoked_at = ?
         WHERE status = 'active'
           AND (blocker_id = ? OR (blocker_eudi_hash IS NOT NULL AND blocker_eudi_hash = ?))
           AND (target_id = ? OR (target_eudi_hash IS NOT NULL AND target_eudi_hash = ?))`,
        [now, String(callerId), blockerEudi ?? null, String(target_id), targetEudi ?? null]
      );
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, status: 'revoked', revoked_at: now }));
    } catch (err) {
      console.error('[Contact-Ban-418b] POST /contact-ban/revoke fehlgeschlagen:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // ── Aufgabe 1217 Sub b: Knoten-Endpoints (Card 6.73, SSH-Style-Pairing) ────
  //
  // Der Daemon generiert beim Erststart Token + ECDSA-Keypair, ruft
  // /space-node/announce auf und zeigt den Token in der Konsole. Der Gründer
  // klebt den Token in die UI ein — die ruft /space-node/claim mit
  // space_id + scoped_rooms + label auf und bindet den pending-Claim an den
  // Space. Der Daemon erfährt seine `Node.id` per /space-node/announce-status
  // (Polling, weil er noch keine WS-Identität hat). Knoten sind reine
  // Infrastruktur-IDs ohne EUDI-Hash.
  //
  // Auth-Modell (Aufgabe 1220b, Audit 1218 Befund B):
  //   * /space-node/announce: Signatur vom Daemon über `announce|<token>|<ts>`
  //     gegen den im Body mitgelieferten public_key (Daemon ist noch nicht in
  //     der DB).
  //   * /space-node/claim: x-aregoland-id-Header + Signatur vom Setzer über
  //     `claim|<token>|<space_id>|<device_id>|<ts>`. `claimed_by` muss ==
  //     x-aregoland-id sein. Verhindert, dass jemand mit dem Pairing-Token den
  //     Daemon an einen fremden Space bindet.
  //   * DELETE /space-node/:id: x-aregoland-id-Header + Signatur über
  //     `revoke|<node_id>|<device_id>|<ts>`. `revoked_by` muss == Header.
  // Skew-Check für alle drei Pfade: ±60 s (analog node_auth-WS).

  // POST /space-node/announce — Daemon meldet sich mit Token + Public-Key
  // (JWK-JSON) und Label-Vorschlag an. Server legt einen pending-Claim an. Der
  // Token kommt vom Daemon (32 Byte Random → 43 Zeichen base64url), Server
  // prüft auf Eindeutigkeit. Authentifizierung: Daemon signiert
  // `announce|<token>|<ts>` mit seinem privaten Identity-Key — verhindert,
  // dass jemand fremde Tokens beim Server „blockieren" oder mit fremdem Pubkey
  // einreichen kann.
  if (req.method === 'POST' && req.url === '/space-node/announce') {
    try {
      const body = await readBody(req);
      const parsed = JSON.parse(body || '{}');
      const { token, public_key, label, signature, timestamp } = parsed;
      if (!token || !public_key) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'token und public_key erforderlich' }));
        return;
      }
      const tokenStr = String(token);
      if (!/^[A-Za-z0-9_-]{32,64}$/.test(tokenStr)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'token_format' }));
        return;
      }
      // JWK-Sanity — wir wollen nicht Beliebiges in die DB schreiben.
      let publicKeyJson;
      let publicKeyJwk;
      try {
        const jwk = typeof public_key === 'string' ? JSON.parse(public_key) : public_key;
        if (!jwk || jwk.kty !== 'EC' || jwk.crv !== 'P-256' || !jwk.x || !jwk.y) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'public_key_format' }));
          return;
        }
        publicKeyJwk = { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y };
        publicKeyJson = JSON.stringify(publicKeyJwk);
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'public_key_format' }));
        return;
      }
      // Auth: Signatur über `announce|<token>|<timestamp>` mit dem Daemon-
      // Identity-Key. Verifikation direkt gegen den eingereichten Pubkey
      // (Daemon ist noch nicht in der DB).
      if (!signature || typeof timestamp !== 'number') {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'signature_required' }));
        return;
      }
      if (!Number.isFinite(timestamp) || Math.abs(Date.now() - timestamp) > 60_000) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_skew' }));
        return;
      }
      const announceData = `announce|${tokenStr}|${timestamp}`;
      const announceValid = await verifySignatureWithJwk(publicKeyJwk, String(signature), announceData);
      if (!announceValid) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const now = new Date();
      const expiresAt = new Date(now.getTime() + NODE_PAIRING_TOKEN_TTL_MS);
      const labelStr = String(label ?? '').slice(0, 120);
      try {
        db.run(
          `INSERT INTO space_node_pending_claims (token, public_key, proposed_label, announced_at, expires_at)
           VALUES (?, ?, ?, ?, ?)`,
          [tokenStr, publicKeyJson, labelStr, now.toISOString(), expiresAt.toISOString()]
        );
      } catch (insErr) {
        // PK-Conflict — Token bereits vergeben (Kollision oder Replay).
        if (String(insErr.message || '').includes('UNIQUE')) {
          res.writeHead(409, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'token_in_use' }));
          return;
        }
        throw insErr;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: true,
        announced_at: now.toISOString(),
        expires_at: expiresAt.toISOString(),
        ttl_seconds: Math.round(NODE_PAIRING_TOKEN_TTL_MS / 1000),
      }));
    } catch (err) {
      console.error('[Node-1217b] POST /space-node/announce fehlgeschlagen:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // GET /space-node/announce-status?token=... — Daemon pollt nach Claim.
  // Antwort-Status: 'pending' (warten), 'claimed' (Daemon kennt jetzt seine
  // Node.id), 'expired' (Daemon neu starten), 'unknown' (Token nie announced).
  if (req.method === 'GET' && req.url.startsWith('/space-node/announce-status')) {
    try {
      const url = new URL(req.url, 'http://x');
      const tokenStr = String(url.searchParams.get('token') ?? '');
      if (!tokenStr) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'token erforderlich' }));
        return;
      }
      const rows = db.exec(
        `SELECT expires_at, claimed_at, claimed_node_id FROM space_node_pending_claims WHERE token = ?`,
        [tokenStr]
      );
      if (!rows.length || !rows[0].values.length) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'unknown' }));
        return;
      }
      const [expiresAt, claimedAt, claimedNodeId] = rows[0].values[0];
      if (claimedAt && claimedNodeId) {
        const node = findNodeById(claimedNodeId);
        if (!node) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ status: 'unknown' }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'claimed', node }));
        return;
      }
      const nowIso = new Date().toISOString();
      if (expiresAt <= nowIso) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'expired' }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'pending', expires_at: expiresAt }));
    } catch (err) {
      console.error('[Node-1217b] GET /space-node/announce-status fehlgeschlagen:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'internal' }));
    }
    return;
  }

  // POST /space-node/claim — UI bindet einen wartenden pending-Claim an den
  // Space. Atomar via BEGIN IMMEDIATE — zwei parallele Claims desselben Tokens
  // können nicht beide gewinnen. Body: { token, space_id, scoped_rooms?, label?,
  // claimed_by, signature, timestamp }. Antwort enthält das frisch angelegte
  // Node-Objekt; die UI refresht ihre Knoten-Liste sofort.
  //
  // Auth (1220b): Header `x-aregoland-id` muss == `claimed_by` sein, plus
  // ECDSA-Signatur über `claim|<token>|<space_id>|<device_id>|<timestamp>`
  // mit dem User-Identity-Key. Skew ±60 s. Verhindert, dass ein Hausmitglied
  // mit Sicht auf die `space_id` und den Pairing-Token den Daemon an einen
  // fremden Space oder unter fremder Identität bindet (Audit 1218 Befund B).
  if (req.method === 'POST' && req.url === '/space-node/claim') {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'device_id_header_required' }));
        return;
      }
      const body = await readBody(req);
      const parsed = JSON.parse(body || '{}');
      const { token, space_id, scoped_rooms, label, claimed_by, signature, timestamp } = parsed;
      if (!token || !space_id || !claimed_by) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'token, space_id und claimed_by erforderlich' }));
        return;
      }
      if (String(claimed_by) !== String(callerId)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'claimed_by_mismatch' }));
        return;
      }
      if (!signature || typeof timestamp !== 'number') {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'signature_required' }));
        return;
      }
      if (!Number.isFinite(timestamp) || Math.abs(Date.now() - timestamp) > 60_000) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_skew' }));
        return;
      }
      const claimData = `claim|${String(token)}|${String(space_id)}|${String(callerId)}|${timestamp}`;
      const claimValid = await verifyEcdsaSignature(String(callerId), String(signature), claimData);
      if (!claimValid) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const rooms = parseScopedRooms(scoped_rooms);
      const nowIso = new Date().toISOString();
      let nodeRecord = null;
      let conflict = null;
      db.run('BEGIN IMMEDIATE');
      try {
        const rows = db.exec(
          `SELECT public_key, proposed_label, expires_at, claimed_at FROM space_node_pending_claims WHERE token = ?`,
          [String(token)]
        );
        if (!rows.length || !rows[0].values.length) {
          conflict = { status: 404, error: 'token_not_found' };
        } else {
          const [publicKeyJson, proposedLabel, expiresAt, claimedAt] = rows[0].values[0];
          if (claimedAt) {
            conflict = { status: 409, error: 'token_already_claimed' };
          } else if (expiresAt <= nowIso) {
            conflict = { status: 410, error: 'token_expired' };
          } else {
            const nodeId = generateNodeId();
            const effectiveLabel = String(label ?? proposedLabel ?? '');
            db.run(
              `INSERT INTO space_nodes (id, space_id, public_key, label, scoped_rooms, status, registered_at, last_seen_at, claimed_by)
               VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?)`,
              [
                nodeId,
                String(space_id),
                String(publicKeyJson),
                effectiveLabel,
                JSON.stringify(rooms),
                nowIso,
                nowIso,
                String(claimed_by),
              ]
            );
            db.run(
              `UPDATE space_node_pending_claims
                 SET claimed_at = ?, claimed_by = ?, claimed_node_id = ?
               WHERE token = ?`,
              [nowIso, String(claimed_by), nodeId, String(token)]
            );
            nodeRecord = {
              id: nodeId,
              space_id: String(space_id),
              public_key: String(publicKeyJson),
              label: effectiveLabel,
              scoped_rooms: rooms,
              status: 'active',
              registered_at: nowIso,
              last_seen_at: nowIso,
              revoked_at: null,
              revoked_by: null,
            };
          }
        }
        db.run('COMMIT');
      } catch (txErr) {
        try { db.run('ROLLBACK'); } catch {}
        throw txErr;
      }
      if (conflict) {
        res.writeHead(conflict.status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: conflict.error }));
        return;
      }
      // Live-Update an alle Sockets des Setzers — andere Admins im Haus
      // refreshen beim nächsten Settings-Open (Pattern wie /soft-block).
      const userSockets = onlineUsers.get(String(claimed_by));
      if (userSockets) {
        const msg = JSON.stringify({
          type: 'space_node_registered',
          node: nodeRecord,
        });
        for (const ws of userSockets) {
          if (ws.readyState === 1) ws.send(msg);
        }
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, node: nodeRecord }));
    } catch (err) {
      console.error('[Node-1217b] POST /space-node/claim fehlgeschlagen:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // GET /space-nodes?space_id=... — Knoten-Liste pro Space.
  // include_revoked=1 fügt widerrufene Einträge für die Audit-Sicht hinzu.
  //
  // Sub d (Card 6.73): jedes Element bekommt `is_online` angereichert
  // aus `nodeSocketsByNodeId`. `last_seen_at` allein reicht nicht — der
  // Daemon sendet keinen periodischen Heartbeat (Sub b setzt das Feld nur
  // beim `node_auth`), eine zeitbasierte Heuristik wäre also wertlos.
  // Mitglieder eines Hauses rufen diesen Endpoint beim Raum-Beitritt auf,
  // um zu erkennen, ob für diesen Raum ein scoped (oder Haus-weiter) Knoten
  // online ist — Routing-Vorrang in der Reihenfolge Knoten/Helfer/Inbox.
  //
  // Auth (Audit 248b): Header `x-aregoland-id` + ECDSA-Signatur über
  // `list-nodes|<space_id>|<device_id>|<timestamp>`, Skew ±60 s, verifiziert
  // via verifyEcdsaSignature gegen user_directory. Vorher war der Endpoint
  // völlig offen — wer eine `space_id` kannte (steckt in Einladungs-Links),
  // bekam die komplette Knoten-Liste (IDs, Schlüssel, Label, scoped_rooms,
  // online-Status) ohne jeden Nachweis. Das Signatur-Gate schließt die anonyme
  // Abfrage. Eine Mitglieds-Prüfung ist ohne Roster nicht möglich (wie bei
  // claim/revoke/helper_sub) — ein beliebiger registrierter Nutzer kann die
  // Liste eines fremden Hauses also weiterhin abrufen; das ist aber nur ein
  // Topologie-Info-Leck (Vertraulichkeit der Inhalte nie betroffen, Knoten
  // sehen nur Ciphertext), und der Widerruf ist seit 248b an den Claimer
  // gebunden, die alte Angriffskette also gebrochen.
  if (req.method === 'GET' && req.url.startsWith('/space-nodes')) {
    try {
      const url = new URL(req.url, 'http://x');
      const spaceId = url.searchParams.get('space_id');
      if (!spaceId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'space_id erforderlich' }));
        return;
      }
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'device_id_header_required' }));
        return;
      }
      const sigParam = url.searchParams.get('signature');
      const tsParam = Number(url.searchParams.get('timestamp'));
      if (!sigParam || !Number.isFinite(tsParam)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'signature_required' }));
        return;
      }
      if (Math.abs(Date.now() - tsParam) > 60_000) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_skew' }));
        return;
      }
      const listData = `list-nodes|${String(spaceId)}|${String(callerId)}|${tsParam}`;
      const listValid = await verifyEcdsaSignature(String(callerId), String(sigParam), listData);
      if (!listValid) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const includeRevoked = url.searchParams.get('include_revoked') === '1';
      // 1217c: is_online aus dem WS-Session-Set anreichern. Online = aktiver
      // node_auth-Socket. last_seen_at allein reicht nicht — der Daemon
      // sendet keinen Heartbeat, last_seen_at wird nur beim Auth gesetzt.
      // 1217d nutzt dasselbe Feld als Routing-Hinweis im Client.
      const enriched = listNodesForSpace(spaceId, { includeRevoked }).map((n) => ({
        ...n,
        is_online: n.status === 'active' && nodeSocketsByNodeId.has(n.id),
      }));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ nodes: enriched }));
    } catch (err) {
      console.error('[Node-1217a] GET /space-nodes fehlgeschlagen:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'internal' }));
    }
    return;
  }

  // DELETE /space-node/:nodeId — Schlüssel-Widerruf. Body:
  // { revoked_by, signature, timestamp }.
  //
  // Auth (1220b): Header `x-aregoland-id` muss == `revoked_by` sein, plus
  // ECDSA-Signatur über `revoke|<node_id>|<device_id>|<timestamp>` mit dem
  // User-Identity-Key. Skew ±60 s. Die Signatur beweist nur die Identität des
  // Aufrufers — NICHT seine Berechtigung am Haus.
  //
  // Authz (Audit 248b): die Identität allein reicht nicht. Vorher konnte jeder
  // registrierte Nutzer mit bekannter `node_id` einen fremden Knoten widerrufen
  // (Verfügbarkeits-/Integritäts-Angriff). Der Server hält kein Mitglieder-
  // Roster, kann Gründer/Admin also nicht prüfen — wie beim Anhang-Eigentümer
  // (Audit 6.34c) ist die einzige belastbare Bindung der ursprüngliche Setzer:
  // nur `space_nodes.claimed_by` darf widerrufen (`403 not_node_claimer`).
  // Altbestände vor 248b (claimed_by = NULL) bleiben fail-open widerrufbar.
  if (req.method === 'DELETE' && /^\/space-node\/[^/]+$/.test(req.url)) {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'device_id_header_required' }));
        return;
      }
      const nodeId = req.url.split('/')[2];
      const body = await readBody(req);
      const parsed = body ? JSON.parse(body) : {};
      const { revoked_by: revokedBy, signature, timestamp } = parsed;
      if (!revokedBy) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'revoked_by erforderlich' }));
        return;
      }
      if (String(revokedBy) !== String(callerId)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'revoked_by_mismatch' }));
        return;
      }
      if (!signature || typeof timestamp !== 'number') {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'signature_required' }));
        return;
      }
      if (!Number.isFinite(timestamp) || Math.abs(Date.now() - timestamp) > 60_000) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_skew' }));
        return;
      }
      const revokeData = `revoke|${String(nodeId)}|${String(callerId)}|${timestamp}`;
      const revokeValid = await verifyEcdsaSignature(String(callerId), String(signature), revokeData);
      if (!revokeValid) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const node = findNodeById(nodeId);
      if (!node) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'not_found' }));
        return;
      }
      if (node.status !== 'active') {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'not_active', status: node.status }));
        return;
      }
      // Audit 248b: nur der ursprüngliche Claimer darf widerrufen. NULL =
      // Altbestand vor 248b → fail-open (wie 6.34c-Altbestände).
      const claimedBy = getNodeClaimedBy(nodeId);
      if (claimedBy != null && String(claimedBy) !== String(callerId)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'not_node_claimer' }));
        return;
      }
      const nowIso = new Date().toISOString();
      db.run(
        `UPDATE space_nodes SET status = 'revoked', revoked_at = ?, revoked_by = ? WHERE id = ?`,
        [nowIso, String(revokedBy), nodeId]
      );
      // Live-Update für den Setzer: UI in den Haus-Einstellungen zieht die
      // Liste sofort nach. Anderen Admins ihres Haus reicht der nächste Tab-
      // Open — Haus-weiter Broadcast kostet zu viel Last für so eine seltene
      // Aktion (Pattern wie bei /soft-block/revoke).
      const userSockets = onlineUsers.get(String(revokedBy));
      if (userSockets) {
        const msg = JSON.stringify({
          type: 'space_node_revoked',
          id: nodeId,
          space_id: node.space_id,
          revoked_at: nowIso,
        });
        for (const ws of userSockets) {
          if (ws.readyState === 1) ws.send(msg);
        }
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, id: nodeId, status: 'revoked', revoked_at: nowIso }));
    } catch (err) {
      console.error('[Node-1217a] DELETE /space-node/:id fehlgeschlagen:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // 536p: GET/PUT/DELETE /space-storage-provider (1217e) ENTFERNT — die
  // server-gehaltenen Speicher-Zugangsdaten (Tabelle space_storage_providers)
  // waren ein Verstoß gegen „Server speichert nichts". Anhang-Speicher legt
  // der Verwalter jetzt client-direkt fest (536k); der Server kennt nur noch
  // den presigned Hetzner-Plattform-Fallback (Env-Creds, Modell b).

  // Die Wolke auf dem eigenen PC braucht hier keine Route mehr (958c): Anfrage
  // und Bytes laufen über den Kanal der eigenen Geräte (WebRTC direkt, siehe
  // `src/app/lib/desktop-cloud-relay.ts`). Der frühere REST-Weg
  // (`/aregoland-desktop/bridge-request` + `relay/upload|download|delete`) ist
  // ausgebaut — sein Tor hing an einem Token, dessen Aussteller mit A6b
  // weggefallen war, und ein Server, der über den Zugang zum eigenen PC
  // entscheidet, passt ohnehin nicht zur eisernen Regel.

  // 542 (Aras-Go): Teilen-Link entfernt — die Share-Token-Endpoints (POST/GET
  // share-token[s], DELETE /share-token/:token) sind weg. Sie hielten am Server
  // einen Index über Nutzerdaten (eiserne Regel). Teilen läuft nur direkt mit
  // App-Kontakten, Datei-Bytes ohnehin P2P.

  // 418e/418v → ausgebaut: POST/GET /space-cloud-folder-key und
  // POST/GET /space-cloud-delegation (blinde Blob-Ablagen für gewrappte
  // Ordner-Schlüssel / Delegations-Nachweise) sind entfernt — Schlüssel-Vorrat
  // auf dem Server, eiserne Regel („auch nicht verschlüsselt“). Verteilung
  // rein P2P über die Haus-Sync; Offline-Catch-up per P2P-Anfrage an die
  // Verteiler (space-cloud-folder-key-sync.ts / space-cloud-delegation-sync.ts).

  // ── POST /space-sender-key-share — 1175c Sender-Key an einen Empfänger relayen ─
  //
  // Body: { target_user_id, payload }. Der Payload trägt den mit der 1:1-libsignal-
  // Session des Empfängers verschlüsselten Sender-Key (channelId + AES-GCM-256-Key)
  // sowie den Absender. Der Server ist Relay — er sieht nur Ciphertext. Online-
  // Empfänger bekommen den Share sofort per WS; Offline-Empfänger nur einen
  // Weck-Ruf (379a: kein Inbox-Puffer), der Sender teilt später erneut.
  if (req.method === 'POST' && req.url === '/space-sender-key-share') {
    try {
      const body = await readBody(req);
      const { target_user_id, payload } = JSON.parse(body);
      if (!target_user_id || !payload) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'target_user_id und payload erforderlich' }));
        return;
      }

      // Aufgabe 182k (Weg C, Teil 1): Sender-Key-Relay gegen die Kanal-Lese-
      // Allowlist gaten. Ein Key für einen beschränkten Kanal wird nur an lese-
      // berechtigte Empfänger weitergeleitet — Defense-in-Depth gegen einen
      // Client, der den 182i-Filter umgeht. Der Envelope trägt channel_id +
      // space_id im Klartext; Kanäle ohne Allowlist bleiben offen (fail-open).
      if (payload.space_id && payload.channel_id
          && !memberMayReadChannel(payload.space_id, payload.channel_id, target_user_id)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'channel_access_denied' }));
        return;
      }

      const msg = JSON.stringify({ type: 'space_sender_key_share', payload });

      const userSockets = onlineUsers.get(target_user_id);
      let delivered = false;
      if (userSockets) {
        for (const ws of userSockets) {
          if (ws.readyState === 1) { ws.send(msg); delivered = true; }
        }
      }
      // 379a: offline → kein Inbox-Puffer mehr, nur Weck-Ruf. Der Sender teilt den
      // Sender-Key beim nächsten gemeinsamen Online-Fenster erneut.
      if (!delivered) wakeupTargetDevices(target_user_id);

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, delivered }));
    } catch {
      res.writeHead(400); res.end();
    }
    return;
  }

  // ── POST /space-channel-acl — 182k Weg C Teil 1: Gründer veröffentlicht die
  // Lese-Allowlist je beschränktem Kanal. Der Server gated damit den WS-Join in
  // die Kanal-Leitung und das Sender-Key-Relay. Nur der eingetragene Gründer
  // (Signatur, ±5 min) darf publizieren; nur neuere Versionen werden akzeptiert.
  if (req.method === 'POST' && req.url === '/space-channel-acl') {
    try {
      // Zwei-Stufen-Body-Limit: die Allowlist wächst mit Kanäle × Mitglieder,
      // darum 1 MiB — aber nur für Aufrufer, die sich schon per signiertem
      // WS-Auth ausgewiesen haben (Header liegt vor dem Body vor); anonym
      // bleiben die 8 KiB. Begründung bei CHANNEL_ACL_MAX_BODY_BYTES.
      const callerSession = resolveSessionToken(req.headers['x-session-token']);
      const aclMaxBytes = (callerSession && callerSession.authOwner) ? CHANNEL_ACL_MAX_BODY_BYTES : 8192;
      const body = await readBody(req, aclMaxBytes);
      const { space_id, gruender_id, version, timestamp, acls, signature, gruender_public_key_jwk } = JSON.parse(body || '{}');
      if (!space_id || !gruender_id || !Array.isArray(acls)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'space_id, gruender_id, acls erforderlich' }));
        return;
      }
      if (!signature || typeof timestamp !== 'number' || !Number.isFinite(timestamp)
          || typeof version !== 'number' || !Number.isFinite(version)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'signature_required' }));
        return;
      }
      if (Math.abs(Date.now() - timestamp) > 5 * 60 * 1000) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_skew' }));
        return;
      }
      // Founder-Anker: das Raum-Abo (Trial bei Erstellung angelegt) hält den
      // autoritativen Gründer. Nur dieser darf die ACL setzen, sonst könnte ein
      // Mitglied mit Kenntnis der gruender_id eine fremde Allowlist schieben.
      const subForAcl = loadSpaceSubscription(space_id);
      if (!subForAcl || subForAcl.gruender_id !== gruender_id) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'nicht der Gründer' }));
        return;
      }
      const aclsHash = canonicalAclsHash(acls);
      const aclCanonical = `space-channel-acl|${space_id}|${gruender_id}|${version}|${aclsHash}|${timestamp}`;
      const aclJwk = gruender_public_key_jwk && typeof gruender_public_key_jwk === 'object' ? gruender_public_key_jwk : null;
      if (!(await verifyIdentityOwnership(gruender_id, signature, aclCanonical, aclJwk))) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      // Stale-Schutz: eine alte (verzögert eingetroffene) Publikation darf eine
      // neuere nicht überschreiben.
      if (version <= loadSpaceAclVersion(space_id)) {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'stale_version' }));
        return;
      }
      // Atomar ersetzen: alte Zeilen weg, neue rein. Ein Kanal, der nicht mehr
      // in `acls` steht, verliert seine Sperre (fail-open) — gewollt, z.B. wenn
      // er global/öffentlich wird oder gelöscht ist.
      const nowIso = new Date().toISOString();
      db.run(`DELETE FROM space_channel_acl WHERE space_id = ?`, [space_id]);
      let stored = 0;
      for (const entry of acls) {
        const channelId = String(entry?.channel_id ?? '').slice(0, 128);
        if (!channelId) continue;
        const readerIds = Array.isArray(entry?.reader_ids)
          ? entry.reader_ids.filter(x => typeof x === 'string').slice(0, 5000)
          : [];
        db.run(
          `INSERT INTO space_channel_acl (space_id, channel_id, reader_ids, version, updated_at) VALUES (?, ?, ?, ?, ?)`,
          [space_id, channelId, JSON.stringify(readerIds), version, nowIso]
        );
        stored++;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, channels: stored, version }));
    } catch (err) {
      // Zu großer Body → 413 MIT Größen-Log statt stummem 400 (Muster von
      // /space-sync, 815): der Kanal-Rechte-Push ist die zweite Schutzschicht
      // der Kanal-Trennung — scheitert er, muss das im Log stehen und der
      // Sender eine eindeutig unterscheidbare Antwort bekommen (Befund 816).
      // Die Antwort geht VOR dem readBody-destroy raus (setImmediate dort).
      // `Connection: close` ist Pflicht: der destroy kappt den Socket mitten im
      // Upload → TCP-RST, das ohne dieses Signal als ECONNRESET auf der nächsten
      // keep-alive-wiederverwendeten Anfrage durchschlägt (Details bei readBody).
      if (err && err.code === 'body_too_large') {
        console.warn(`[Channel-ACL-182k] Rechte-Push abgewiesen: Body ${err.receivedBytes} B > Limit ${err.maxBytes} B — Sender bekommt 413`);
        res.writeHead(413, { 'Content-Type': 'application/json', 'Connection': 'close' });
        res.end(JSON.stringify({ error: 'body_too_large', max_bytes: err.maxBytes }));
      } else {
        console.error('[Channel-ACL-182k] publish error:', err.message);
        res.writeHead(400); res.end();
      }
    }
    return;
  }

  // ── POST /space-sync-request — Sync-Anfrage an Founder weiterleiten ───────
  if (req.method === 'POST' && req.url === '/space-sync-request') {
    try {
      const body = await readBody(req);
      const { founder_id, requester_id, space_id } = JSON.parse(body);
      if (!founder_id || !requester_id || !space_id) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'founder_id, requester_id, space_id erforderlich' }));
        return;
      }

      // 1168 Sub c: gesperrter Raum darf keine Sync-Requests auslösen.
      const subForReq = loadSpaceSubscription(space_id);
      if (subForReq) {
        const effective = computePayStatusFromExpiry(subForReq.pay_status, subForReq.paid_until);
        if (effective === 'suspended' || effective === 'deleted_pending') {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'space_suspended' }));
          return;
        }
      }

      const msg = JSON.stringify({ type: 'space_sync_request', requester_id, space_id });

      const founderSockets = onlineUsers.get(founder_id);
      let delivered = false;
      if (founderSockets) {
        for (const ws of founderSockets) {
          if (ws.readyState === 1) { ws.send(msg); delivered = true; }
        }
      }
      // Nicht puffern — Sync-Requests nur wenn Founder online

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, delivered }));
    } catch {
      res.writeHead(400); res.end();
    }
    return;
  }

  // 379c: Der Buchungs-Relay (`POST /booking-relay`, Modul 6.12) ist entfernt.
  // Nach der harten Server-Teardown-Regel reicht der Server keine Nachrichten
  // mehr weiter — auch nicht verschlüsselt. Der Buchungs-Sync läuft jetzt rein
  // P2P (DataChannel) zwischen Moderator und Mitglied.

  // 379d: Der Abwesenheits-Relay (`POST /absence-relay`, Modul 6.11) ist
  // entfernt. Nach der harten Server-Teardown-Regel reicht der Server keine
  // Nachrichten mehr weiter — auch nicht verschlüsselt. Der Abwesenheits-Sync
  // läuft jetzt rein P2P (DataChannel) zwischen Gründer und Mitglied.

  // ── POST /directory — Nutzer im Verzeichnis registrieren / Heartbeat ────────
  if (req.method === 'POST' && req.url === '/directory') {
    try {
      const body = await readBody(req);
      const { deviceId, displayName, firstName, lastName, nickname, publicKeyJwk, signature, timestamp, showAlId } = JSON.parse(body);
      // 367e: Pro-Feld-Auffindbarkeit der kurzen AL-ID. Älterer Client ohne Feld
      // → default sichtbar (1), damit Bestands-Einträge unverändert bleiben.
      const showAlIdValue = showAlId === false ? 0 : 1;
      if (!deviceId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'deviceId erforderlich' }));
        return;
      }
      // 1137a: Auto-Reset-Signal für offline-Geräte beim nächsten Heartbeat.
      if (isDeviceIdTombstoned(deviceId)) {
        res.writeHead(410, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'account_deleted' }));
        return;
      }
      // 1186d: Kinder-Konten dürfen niemals im Verzeichnis erscheinen — server-seitiger Riegel.
      // 344a: zusätzlich jedes Konto unter FSK 16 — nicht nur verwaltete Kind-Konten,
      // auch unverifizierte/niedrig eingestufte Konten. Spiegelt die Client-Sperre
      // im PrivacyTab (Schalter „Öffentlich auffindbar" ist dort gesperrt).
      const guardianRows = db.exec(`SELECT guardian_1, guardian_2, fsk_stufe FROM user_auth WHERE device_id = ?`, [deviceId]);
      if (guardianRows.length && guardianRows[0].values.length) {
        const [g1, g2, fskStufe] = guardianRows[0].values[0];
        if (g1 || g2) {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'child_not_discoverable' }));
          return;
        }
        if ((typeof fskStufe === 'number' ? fskStufe : 0) < 16) {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'under16_not_discoverable' }));
          return;
        }
      }
      // Aufgabe 282: Eigentümer-Nachweis. Ohne ihn konnte JEDER für eine fremde
      // Aregoland-ID einen Public-Key eintragen/überschreiben → Identitäts-
      // Übernahme (Signieren als das Opfer) und Lockout (WS-Klon-Erkennung
      // 18332 schlägt danach beim echten Eigentümer an). Wie bei /child-link (281)
      // und /whoami (280): Signatur über `<id>directory<ts>`, geprüft gegen den
      // Verzeichnis-Schlüssel ODER — beim Erst-Eintrag, wenn noch keiner liegt —
      // gegen den mitgelieferten Public-Key, dessen Fingerabdruck die ID ergibt.
      if (!signature || !timestamp) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'auth_required', message: 'signature und timestamp erforderlich' }));
        return;
      }
      const dirTsAge = Math.abs(Date.now() - new Date(timestamp).getTime());
      if (!Number.isFinite(dirTsAge) || dirTsAge > 5 * 60 * 1000) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_expired' }));
        return;
      }
      // Ein mitgelieferter Public-Key MUSS zur ID hashen — so bleibt der
      // Verzeichnis-Schlüssel selbst-zertifizierend und kann nie auf einen
      // fremden Key umgebogen werden.
      if (publicKeyJwk) {
        let derivedDirId = null;
        try { derivedDirId = await deriveDeviceIdFromJwk(publicKeyJwk); } catch { derivedDirId = null; }
        if (!deviceIdSelfCertifies(derivedDirId, deviceId)) {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'key_id_mismatch', message: 'Public-Key gehört nicht zu dieser Aregoland-ID' }));
          return;
        }
      }
      const dirDataToVerify = deviceId + 'directory' + timestamp;
      // 374: kein Server-Schlüssel mehr. Der Verzeichnis-Eintrag wird über den
      // mitgelieferten selbst-zertifizierenden Public-Key (oben bereits zur ID
      // geprüft) ODER — bei offener WS-Verbindung — den live bewiesenen Schlüssel
      // autorisiert. Das Verzeichnis hält ohnehin nur noch Name + ID.
      const dirValid = await verifyIdentityOwnership(deviceId, signature, dirDataToVerify, publicKeyJwk);
      if (!dirValid) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature', message: 'Verzeichnis-Eintrag nicht vom Inhaber autorisiert' }));
        return;
      }
      // 524k (Single-Fact): Das Verzeichnis hält KEINE FSK-Kopie mehr — die FSK
      // lebt allein in user_auth, die Band-Suche liest sie per JOIN. Hier wird
      // daher nur noch Name + Sichtbarkeit geschrieben.
      db.run(
        `INSERT INTO user_directory (device_id, display_name, first_name, last_name, nickname, show_al_id, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(device_id) DO UPDATE SET
           display_name = excluded.display_name,
           first_name = excluded.first_name,
           last_name = excluded.last_name,
           nickname = excluded.nickname,
           show_al_id = excluded.show_al_id,
           updated_at = excluded.updated_at`,
        [deviceId, displayName ?? '', firstName ?? '', lastName ?? '', nickname ?? '', showAlIdValue, new Date().toISOString()]
      );
      // Aufgabe 359: Bei jedem Bekanntwerden eines Kontos einmalig eine
      // öffentliche AL-ID vergeben (first-wins, unveränderlich) und mitliefern.
      const alId = assignAlIdIfAbsent(deviceId, 'person');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, al_id: alId }));
    } catch {
      res.writeHead(400); res.end();
    }
    return;
  }

  // ── DELETE /directory — Nutzer aus dem Verzeichnis entfernen ────────────────
  // Aufgabe 366l (Sicherheits-Nebenbefund aus 366a): DELETE verlangt — wie das
  // Gegenstück POST /directory (282) — einen Eigentümer-Nachweis. Ohne ihn konnte
  // JEDER mit nur {deviceId} einen fremden Verzeichnis-Eintrag löschen und so
  // ein Opfer aus Suche/Kontaktaufnahme aussperren. Signatur über
  // `<id>directory-delete<ts>`, ±5 min gegen Replay, geprüft via
  // verifyIdentityOwnership (Verzeichnis-Schlüssel ODER selbst-zertifizierender
  // Public-Key — deckt auch ab, falls der Eintrag schon weg ist).
  if (req.method === 'DELETE' && req.url === '/directory') {
    try {
      const body = await readBody(req);
      const { deviceId, signature, timestamp, publicKeyJwk } = JSON.parse(body);
      if (!deviceId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'deviceId erforderlich' }));
        return;
      }
      if (!signature || !timestamp) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'auth_required', message: 'signature und timestamp erforderlich' }));
        return;
      }
      const delTsAge = Math.abs(Date.now() - new Date(timestamp).getTime());
      if (!Number.isFinite(delTsAge) || delTsAge > 5 * 60 * 1000) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_expired' }));
        return;
      }
      const delDataToVerify = deviceId + 'directory-delete' + timestamp;
      if (!(await verifyIdentityOwnership(deviceId, signature, delDataToVerify, publicKeyJwk ?? null))) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature', message: 'Verzeichnis-Löschung nicht vom Inhaber autorisiert' }));
        return;
      }
      db.run(`DELETE FROM user_directory WHERE device_id = ?`, [deviceId]);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    } catch {
      res.writeHead(400); res.end();
    }
    return;
  }

  // ── 374 (Punkt 2): GET /directory/public-key ist ENTFERNT ──────────────────
  // Das Verzeichnis hält keinen Krypto-Schlüssel mehr (nur Name + ID). Wer den
  // öffentlichen Schlüssel einer Gegenseite braucht, lernt ihn live P2P aus dem
  // Anwesenheits-/id-Handshake (self-zertifizierend, learned-identity-keys) —
  // kein Server-Vorrat. Für reine Namens-Anzeige dient /directory/name unten.

  // ── 374c: GET /directory/name?device_id=… — NUR den Anzeigenamen (kein
  // Schlüssel) zu einer exakten Aregoland-ID. Ersetzt die Namens-Nutzung des
  // ausgemusterten /directory/public-key (374: Verzeichnis hält Name + ID, keinen
  // Krypto-Vorrat mehr). Exakt-ID-Pfad ohne FSK-Band-Filter — der Name ist ein
  // freigegebenes öffentliches Feld (367); wer die volle ID kennt, darf den Namen
  // sehen (z.B. Signatur-Validator-Dialoge für Ex-Mitglieder). Muss VOR der
  // `/directory`-Such-Route stehen, sonst greift deren `startsWith`.
  if (req.method === 'GET' && req.url?.startsWith('/directory/name')) {
    try {
      const params = new URL(req.url, `http://${req.headers.host}`).searchParams;
      const id = (params.get('device_id') ?? '').trim();
      if (!id) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'device_id_required' }));
        return;
      }
      const rows = db.exec(
        `SELECT display_name FROM user_directory WHERE device_id = ?`,
        [id],
      );
      if (!rows.length || !rows[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'not_found' }));
        return;
      }
      const [displayName] = rows[0].values[0];
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: true,
        device_id: id,
        display_name: displayName ? String(displayName) : '',
      }));
    } catch (err) {
      console.error('[Directory-374c] /directory/name:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'failed' }));
    }
    return;
  }

  // ── GET /directory?q=…&id=…&sig=…&ts=…[&pubkey=…] — Öffentliche Profile suchen
  // Aufgabe 344d: FSK-Band-Trennung der Personen-Sichtbarkeit, zwei Härtungen
  // gegenüber der früheren ANONYMEN Suche:
  //
  //   1) Identitäts-Nachweis Pflicht — die Suche ist nicht mehr anonym. Ohne
  //      signierte Suchende-Identität gibt es keine Treffer (Schutz gegen
  //      anonyme Nutzer-Enumeration). Signatur über `<id>directory-search<ts>`,
  //      gleiche Bauart wie /whoami (280): geprüft gegen den Verzeichnis-
  //      Schlüssel ODER — für IDs ohne Verzeichnis-Eintrag (z.B. FSK 6/12, die
  //      nie ins Verzeichnis kommen, 344a) — gegen den selbst-zertifizierenden
  //      mitgelieferten Public-Key.
  //
  //   2) FSK-Band — Treffer nur, wenn Suchende:r UND Treffer auf DERSELBEN Seite
  //      der 18-Grenze liegen (Minderjährige 6/12/16 unter sich, Erwachsene 18
  //      unter sich). 18 ↔ (6/12/16) ist über die Suche nie auffindbar. Die FSK
  //      der Suchenden wird SERVER-SEITIG aus user_auth gelesen (getAccountFsk),
  //      nie aus dem Request — sonst könnte ein Erwachsener sich als Kind
  //      ausgeben, um Kinder zu finden. Die FSK der Treffer steht in
  //      user_directory (bei jedem Heartbeat aus user_auth fortgeschrieben).
  //
  // „Außer bereits Kontakt": bestehende Kontakte finden sich NICHT über diese
  // Entdeckungs-Suche, sondern über den Exakt-ID-Pfad /directory/name (374), der
  // unverändert ohne Band-Filter arbeitet — wer die volle ID schon kennt (=
  // bereits Kontakt), bleibt über den Namen erreichbar. Die Band-Trennung greift
  // damit genau dort, wo sie soll: beim Neu-Entdecken Fremder über Name/ID.
  if (req.method === 'GET' && req.url?.startsWith('/directory')) {
    try {
      const params = new URL(req.url, `http://${req.headers.host}`).searchParams;
      const q = (params.get('q') ?? '').trim();
      // 358e: Leere/zu-kurze Suche ist jetzt der BROWSE-Modus — alle öffentlich
      // auffindbaren Profile des eigenen FSK-Bands listen (der Client filtert und
      // sortiert dann lokal nach Name/Spitzname, ohne pro Tastendruck neu zu
      // signieren). Der Identitäts-Nachweis bleibt für JEDEN Modus Pflicht, damit
      // das Verzeichnis nicht anonym durchgeblättert werden kann.
      const hasQuery = q.length >= 2;
      // Härtung 1: Suchende-Identität ist Pflicht — keine anonyme Suche/Browse.
      const searcherId = (params.get('id') ?? '').trim();
      const sig = params.get('sig');
      const ts = params.get('ts');
      if (!searcherId || !sig || !ts) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'auth_required', message: 'id, sig und ts erforderlich', profiles: [] }));
        return;
      }
      // ts ist Epoch-Millisekunden (gleiche Bauart wie /whoami), nicht ISO.
      const tsNum = Number(ts);
      if (!Number.isFinite(tsNum) || Math.abs(Date.now() - tsNum) > 5 * 60 * 1000) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_expired', profiles: [] }));
        return;
      }
      const searchData = searcherId + 'directory-search' + ts;
      let searcherValid = await verifyEcdsaSignature(searcherId, sig, searchData);
      if (!searcherValid) {
        // IDs ohne Verzeichnis-Eintrag (Kinder/Jugendliche) — Signatur gegen den
        // selbst-zertifizierenden Public-Key, dessen Fingerabdruck die ID ergibt.
        const pubkeyRaw = params.get('pubkey');
        if (pubkeyRaw) {
          try {
            const jwk = JSON.parse(pubkeyRaw);
            const derived = await deriveDeviceIdFromJwk(jwk);
            if (deviceIdSelfCertifies(derived, searcherId)
              && await verifyEcdsaSignatureWithJwk(jwk, sig, searchData)) {
              searcherValid = true;
            }
          } catch {}
        }
      }
      if (!searcherValid) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature', message: 'Suche nicht vom Inhaber autorisiert', profiles: [] }));
        return;
      }
      // Härtung 2: FSK-Band. Suchende-FSK autoritativ server-seitig, nie aus Request.
      const searcherIsAdult = getAccountFsk(searcherId) >= 18;
      // Band-Bedingung direkt in SQL: Treffer-FSK auf derselben Seite der
      // 18-Grenze wie die suchende Person. Plus der bestehende Kind-Ausschluss
      // (285): verwaltete Konten erscheinen nie im Verzeichnis. Sich selbst
      // entdeckt man nicht. Im Browse-Modus (358e) entfällt nur der Name/ID-
      // LIKE-Filter; Browse liefert mehr Treffer (LIMIT 100) als die Tipp-Suche
      // (LIMIT 20), den finalen Feinschliff macht der Client lokal.
      const sqlParams = [];
      let nameFilter = '';
      if (hasQuery) {
        const like = `%${q}%`;
        nameFilter = '(ud.device_id LIKE ? OR ud.display_name LIKE ? OR ud.first_name LIKE ? OR ud.last_name LIKE ? OR ud.nickname LIKE ?) AND ';
        sqlParams.push(like, like, like, like, like);
      }
      sqlParams.push(searcherIsAdult ? 1 : 0, searcherId);
      const limit = hasQuery ? 20 : 100;
      // Aufgabe 359: AL-ID je Treffer per LEFT JOIN mitliefern (reiner Leser, die
      // Suche vergibt keine ID — das tun POST /directory und /whoami). Spalten
      // mit ud. qualifiziert, da al_id_registry ebenfalls eine device_id hat.
      const rows = db.exec(
        `SELECT ud.device_id, ud.display_name, ud.first_name, ud.last_name, ud.nickname, reg.al_id, ud.show_al_id
         FROM user_directory ud
         LEFT JOIN al_id_registry reg ON reg.device_id = ud.device_id
         LEFT JOIN user_auth ua ON ua.device_id = ud.device_id
         WHERE ${nameFilter}((COALESCE(ua.fsk_stufe, 0) >= 18) = ?)
           AND ud.device_id != ?
           AND ud.device_id NOT IN (
             SELECT device_id FROM user_auth
             WHERE (guardian_1 IS NOT NULL AND guardian_1 != '')
                OR (guardian_2 IS NOT NULL AND guardian_2 != '')
           )
         ORDER BY ud.display_name COLLATE NOCASE
         LIMIT ${limit}`,
        sqlParams
      );
      // 367e: show_al_id = 0 → kurze AL-ID nicht ausliefern (Variante A). Die lange
      // deviceId bleibt drin, damit „Anfrage" aus der Suche weiter funktioniert.
      const profiles = (rows[0]?.values ?? []).map(r => ({
        deviceId: r[0], displayName: r[1], firstName: r[2], lastName: r[3], nickname: r[4], al_id: r[6] ? (r[5] ?? null) : null,
      }));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ profiles }));
    } catch {
      res.writeHead(500); res.end();
    }
    return;
  }

  // ── POST /invite — Einladungscode in Registry registrieren ──────────────────
  if (req.method === 'POST' && req.url === '/invite') {
    try {
      const body = await readBody(req);
      const { spaceId, spaceName, role, founderId, founderName, expiresAt, singleUse, sealed, joinIdentity, code: clientCode } = JSON.parse(body);
      if (!spaceId || !founderId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'spaceId, founderId erforderlich' }));
        return;
      }
      // 366u: optionaler verschlüsselter Namens-Blob (`enc:sc1:`) — Haus-/Gründer-
      // Name aus dem Code abgeleitet verschlüsselt, der Server sieht nur Ciphertext.
      const inviteSealed = typeof sealed === 'string' && sealed.length <= 8192 ? sealed : null;
      // Aufgabe 415: Beitritts-Anforderung am Kurzcode mitführen (nur drei gültige
      // Stufen, sonst 'displayName'). Der Einlöser sieht sie VOR dem Beitritt.
      const inviteJoinIdentity = ['none', 'displayName', 'fullName'].includes(joinIdentity) ? joinIdentity : 'displayName';
      // 366u: Der Client erzeugt den Code jetzt selbst (er muss ihn zum Sealen
      // kennen, bevor er registriert). Gültig geformten Client-Code akzeptieren,
      // sofern er nicht mit einem noch gültigen Code kollidiert (409 → neuer Code).
      // Ohne Client-Code: alter Weg (Server vergibt) für Rückwärts-Kompatibilität.
      let code = typeof clientCode === 'string' && /^[A-Z2-9]{6}$/.test(clientCode) ? clientCode : null;
      if (code) {
        try {
          const dupe = db.exec(`SELECT 1 FROM invite_registry WHERE short_code = ?`, [code]);
          if (dupe[0]?.values?.length) {
            res.writeHead(409, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'code_taken' }));
            return;
          }
        } catch {}
      } else {
        code = generateCode();
      }
      const now = new Date().toISOString();
      db.run(
        `INSERT INTO invite_registry (short_code, space_id, space_name, role, founder_id, founder_name, created_at, last_heartbeat, expires_at, single_use, sealed, join_identity)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [code, spaceId, spaceName ?? '', role ?? 'member', founderId, founderName ?? '', now, now, expiresAt ?? null, singleUse ? 1 : 0, inviteSealed, inviteJoinIdentity]
      );
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, code }));
    } catch {
      res.writeHead(400); res.end();
    }
    return;
  }

  // ── GET /invite/:code — Einladungscode nachschlagen ────────────────────────
  if (req.method === 'GET' && req.url?.startsWith('/invite/')) {
    try {
      const code = req.url.slice('/invite/'.length).toUpperCase().trim();
      if (!code) { res.writeHead(400); res.end(); return; }
      const now = new Date().toISOString();
      const rows = db.exec(
        `SELECT space_id, space_name, role, founder_id, founder_name, expires_at, single_use, sealed, join_identity
         FROM invite_registry
         WHERE short_code = ? AND (expires_at IS NULL OR expires_at > ?) AND last_heartbeat > ?`,
        [code, now, new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString()]
      );
      if (!rows[0]?.values?.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'not_found' }));
        return;
      }
      const r = rows[0].values[0];
      // 366u: den verschlüsselten Namens-Blob mitgeben, falls vorhanden — der
      // Einlöser leitet den Schlüssel aus dem Code ab und entsiegelt Haus-/
      // Gründer-Name (Server-Klartext-Felder sind bei neuen Codes leer).
      // Aufgabe 415: join_identity (r[8]) mitgeben, damit der Einlöser die
      // Beitritts-Anforderung VOR dem Beitritt sieht. Fehlend → 'displayName'.
      const invite = { spaceId: r[0], spaceName: r[1], role: r[2], founderId: r[3], founderName: r[4], joinIdentity: r[8] || 'displayName', ...(r[7] ? { sealed: r[7] } : {}) };
      // Einmalige Codes sofort löschen
      if (r[6]) {
        db.run(`DELETE FROM invite_registry WHERE short_code = ?`, [code]);
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(invite));
    } catch {
      res.writeHead(500); res.end();
    }
    return;
  }

  // ── DELETE /invite/:code — Einladungscode widerrufen ───────────────────────
  if (req.method === 'DELETE' && req.url?.startsWith('/invite/')) {
    try {
      const code = req.url.slice('/invite/'.length).toUpperCase().trim();
      db.run(`DELETE FROM invite_registry WHERE short_code = ?`, [code]);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    } catch {
      res.writeHead(400); res.end();
    }
    return;
  }

  // ── POST /invite/heartbeat — Alle Codes eines Founders erneuern ────────────
  if (req.method === 'POST' && req.url === '/invite/heartbeat') {
    try {
      const body = await readBody(req);
      const { founderId } = JSON.parse(body);
      if (!founderId) { res.writeHead(400); res.end(); return; }
      const now = new Date().toISOString();
      db.run(`UPDATE invite_registry SET last_heartbeat = ? WHERE founder_id = ?`, [now, founderId]);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    } catch {
      res.writeHead(400); res.end();
    }
    return;
  }

  // ── POST /support — Support-Nachricht als Forgejo-Issue/Kommentar ───────────
  // Body (JSON):
  //   message         — Pflicht, Chat-Text
  //   device_id    — Pflicht (sekundärer Rate-Limit-Schlüssel, frei wählbar,
  //                     landet nicht im Issue; primäre Bremse ist die Client-IP)
  //   issue_number    — optional: wenn gesetzt, wird ein Kommentar am bestehenden
  //                     Issue angehängt (15-Min-Aggregation, Entscheidung Client-seitig)
  //   version, platform, locale — Footer-Metadaten
  //   labels          — optional, Default ['triage','support']
  //   screenshots     — optional, Array von { filename, contentType, dataBase64 }
  // Antwort: { ok, kind:'issue'|'comment', issue_number, html_url }
  if (req.method === 'POST' && req.url === '/support') {
    try {
      // Pro-IP-Bremse ZUERST — vor dem 20-MB-Body-Read, damit ein Flooder mit
      // rotierenden Aregoland-IDs nicht erst Megabytes hochlädt (Audit 188b).
      // max 20 Anfragen / 60 s pro IP — großzügig genug für eine Schule hinter
      // einer NAT-IP, deckelt aber die anonyme Issue-Flut.
      const nowIp = Date.now();
      const clientIp =
        (req.headers['x-forwarded-for']?.toString().split(',')[0].trim()) ||
        req.socket?.remoteAddress ||
        'unknown';
      const ipHits = (supportIpRateLimit.get(clientIp) || []).filter(t => t > nowIp - 60_000);
      if (ipHits.length >= 20) {
        res.writeHead(429, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'rate_limited' }));
        return;
      }
      ipHits.push(nowIp);
      supportIpRateLimit.set(clientIp, ipHits);

      // 651c: /support trägt nur noch die (kleine) Text-Nachricht + Metadaten. Große
      // Anhänge laufen NICHT mehr hier durch den Body, sondern einzeln gestreamt über
      // /support/attachment (jede Datei direkt zu Forgejo, nichts komplett im RAM —
      // 'Server bleibt klein'). Darum ist der gepufferte Body wieder klein gedeckelt
      // (32 MB). Das `screenshots`-base64-Feld bleibt als Rückfall für ältere, noch
      // nicht aktualisierte App-Bundles erhalten (kleine Inline-Fotos), zählt aber
      // gegen dieselben 32 MB. Neue Bundles senden Fotos/Videos über den Stream-Weg.
      const raw = await readBinaryBody(req, 32 * 1024 * 1024);
      let payload;
      try { payload = JSON.parse(raw.toString('utf8')); } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_json' }));
        return;
      }
      const { message, device_id, issue_number, version, platform, locale, labels, screenshots, al_id } = payload;
      // 625: AL-ID des eingeloggten Kontos. Die App hängt sie automatisch an (kein
      // Tippfeld); die KZ liest sie beim Reinkommen aus und weist ein Anliegen der
      // bekannten AL-ID automatisch dem CEO zu.
      const alId = sanitizeSupportAlId(al_id);
      if (!message || !device_id) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'message und device_id erforderlich' }));
        return;
      }

      // Rate-Limiting: max 5 Nachrichten pro 10 Sekunden pro Aregoland-ID
      const now = Date.now();
      const timestamps = (supportRateLimit.get(device_id) ?? []).filter(t => t > now - 10_000);
      if (timestamps.length >= 5) {
        res.writeHead(429, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'rate_limited' }));
        return;
      }
      timestamps.push(now);
      supportRateLimit.set(device_id, timestamps);

      if (!FORGEJO_SUPPORT_BOT_TOKEN) {
        res.writeHead(503, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'forgejo_token_missing' }));
        return;
      }

      const authHeaders = {
        'Authorization': `token ${FORGEJO_SUPPORT_BOT_TOKEN}`,
        'Accept': 'application/json',
      };
      const repoUrl = `${FORGEJO_BASE}/api/v1/repos/${FORGEJO_SUPPORT_REPO}`;

      const supportFooter = () => buildSupportFooter({ version, platform, locale, alId });

      // Schritt 1: Issue anlegen ODER bestehendes übernehmen
      let issueNumber = Number.isInteger(issue_number) && issue_number > 0 ? issue_number : null;
      let htmlUrl = null;
      let replyToken = null; // 566b — nur beim Anlegen eines neuen Tickets gesetzt
      const isComment = !!issueNumber;

      if (!isComment) {
        const firstLine = String(message).split('\n')[0].trim();
        const title = firstLine.slice(0, 80) + (firstLine.length > 80 ? '…' : '');
        const initialBody = `${message}${supportFooter()}`;
        const labelIds = await resolveLabelIds(Array.isArray(labels) ? labels : SUPPORT_LABEL_DEFAULTS, authHeaders, repoUrl);
        const createRes = await fetch(`${repoUrl}/issues`, {
          method: 'POST',
          headers: { ...authHeaders, 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: title || 'Support-Anfrage', body: initialBody, labels: labelIds }),
        });
        if (!createRes.ok) {
          const errText = await createRes.text();
          res.writeHead(502, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'forgejo_create_failed', detail: errText.slice(0, 200) }));
          return;
        }
        const issue = await createRes.json();
        issueNumber = issue.number;
        htmlUrl = issue.html_url;

        // 566b — Antwort-Token erzeugen: das Gerät bekommt es einmalig zurück und
        // merkt es lokal. Server speichert NUR den sha256-Hash (nicht zurückrechenbar)
        // neben der Ticket-Nummer. Damit kann später genau dieses Gerät die
        // Team-Antworten zu seinem Ticket abrufen, ohne fremde Nummern zu erraten.
        replyToken = nodeRandomBytes(24).toString('hex');
        try {
          const tokenHash = nodeCreateHash('sha256').update(replyToken).digest('hex');
          db.run(
            `INSERT OR REPLACE INTO support_reply_tokens (issue_number, token_hash, created_at) VALUES (?, ?, ?)`,
            [issueNumber, tokenHash, new Date().toISOString()],
          );
        } catch (e) {
          // Token-Speichern darf das Anlegen nicht scheitern lassen; ohne Token
          // kann das Gerät später nur keine Antworten abrufen.
          console.warn('[support] reply-token store failed:', String(e?.message || e));
          replyToken = null;
        }
      }

      // 990 — Bestehendes Anliegen: VOR jedem Schreiben prüfen, ob es endgültig
      // abgeschlossen ist (Abschluss-Kommentar + geschlossen). Muss vor Schritt 2
      // (Anhang-Upload) und Schritt 3 (Kommentar) stehen, sonst lägen Anhänge in
      // einem Anliegen, dessen Nachricht danach abgelehnt wird. Kann das Issue nicht
      // geladen werden, wird NICHT gesperrt — dann scheitert Schritt 3 wie bisher.
      // Das Issue wird gleich in Schritt 3 weiterverwendet (spart einen Abruf).
      let existingIssue = null;
      if (isComment) {
        const iRes = await fetch(`${repoUrl}/issues/${issueNumber}`, { headers: authHeaders });
        existingIssue = iRes.ok ? await iRes.json() : null;
        if (await supportTicketFinalClosed(repoUrl, authHeaders, issueNumber, existingIssue)) {
          res.writeHead(409, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'ticket_closed_final' }));
          return;
        }
      }

      // Schritt 2: Screenshots als Issue-Assets hochladen, Markdown sammeln.
      // 651c: RÜCKFALL-Pfad für ältere App-Bundles, die Fotos noch als base64 im Body
      // mitschicken. Neue Bundles nutzen den Stream-Weg (/support/attachment) und senden
      // hier KEIN `screenshots` mehr. Durch den kleinen 32-MB-Body (oben) sind diese
      // Inline-Fotos natürlich klein gedeckelt — der maxPerFile-Wert ist nur die
      // Obergrenze, die 32 MB greifen zuerst.
      const attachmentLines = [];
      if (Array.isArray(screenshots) && screenshots.length) {
        const maxPerFile = 32 * 1024 * 1024;
        for (const s of screenshots.slice(0, 20)) { // 524ci: 5 → 20 Anhaenge
          if (!s || typeof s.dataBase64 !== 'string') continue;
          const buf = Buffer.from(s.dataBase64, 'base64');
          if (buf.length === 0 || buf.length > maxPerFile) continue;
          const filename = sanitizeFilename(s.filename || 'screenshot.png');
          // 651a: Fotos UND Videos zulassen; alles andere faellt sicher auf image/png
          // zurueck (kein beliebiger MIME aus dem anonymen Body).
          const rawCt = typeof s.contentType === 'string' ? s.contentType : '';
          const isVideo = rawCt.startsWith('video/');
          const ct = rawCt.startsWith('image/') || isVideo ? rawCt : 'image/png';
          const form = new FormData();
          form.append('attachment', new Blob([buf], { type: ct }), filename);
          form.append('name', filename);
          const upRes = await fetch(`${repoUrl}/issues/${issueNumber}/assets`, {
            method: 'POST',
            headers: authHeaders,
            body: form,
          });
          if (upRes.ok) {
            const asset = await upRes.json();
            // 651a: Bild inline einbetten (![]), Video als anklickbaren Link — ein
            // Video-Asset rendert nicht als Bild.
            attachmentLines.push(
              isVideo
                ? `[🎬 ${filename}](${asset.browser_download_url})`
                : `![${filename}](${asset.browser_download_url})`,
            );
          }
        }
      }

      // Schritt 3: Bei Kommentar einen neuen Comment anhängen; bei neuem Issue
      // PATCH den Body, damit Screenshots inline erscheinen
      if (isComment) {
        const commentBody = `${message}${attachmentLines.length ? '\n\n' + attachmentLines.join('\n') : ''}${supportFooter()}`;
        const cRes = await fetch(`${repoUrl}/issues/${issueNumber}/comments`, {
          method: 'POST',
          headers: { ...authHeaders, 'Content-Type': 'application/json' },
          body: JSON.stringify({ body: commentBody }),
        });
        if (!cRes.ok) {
          const errText = await cRes.text();
          res.writeHead(502, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'forgejo_comment_failed', detail: errText.slice(0, 200) }));
          return;
        }
        // html_url aus dem oben (990) bereits geladenen Issue.
        if (existingIssue) {
          htmlUrl = existingIssue.html_url;
          // 618: Ein bestehendes Anliegen ist „dasselbe" — schreibt der Nutzer erneut,
          // wird ein bereits geschlossenes Issue wieder geöffnet (Reaktivierung), damit
          // das Team es erneut sieht. Bei offenem Issue passiert nichts. 990: Das gilt
          // nur noch für den Routine-Abschluss — endgültig abgeschlossene Anliegen sind
          // oben schon mit 409 abgewiesen und kommen hier gar nicht an.
          if (existingIssue.state === 'closed') {
            await fetch(`${repoUrl}/issues/${issueNumber}`, {
              method: 'PATCH',
              headers: { ...authHeaders, 'Content-Type': 'application/json' },
              body: JSON.stringify({ state: 'open' }),
            });
          }
        }
      } else if (attachmentLines.length) {
        const newBody = `${message}\n\n${attachmentLines.join('\n')}${supportFooter()}`;
        await fetch(`${repoUrl}/issues/${issueNumber}`, {
          method: 'PATCH',
          headers: { ...authHeaders, 'Content-Type': 'application/json' },
          body: JSON.stringify({ body: newBody }),
        });
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: true,
        kind: isComment ? 'comment' : 'issue',
        issue_number: issueNumber,
        html_url: htmlUrl,
        // 566b — nur bei neuem Ticket: das Gerät merkt das Token lokal und ruft
        // damit später die Team-Antworten ab. Bei Folge-Kommentaren null.
        reply_token: replyToken,
      }));
    } catch (e) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'internal', detail: String(e?.message || e).slice(0, 200) }));
    }
    return;
  }

  // ── POST /support/open — Anliegen für Stream-Anhänge vorbereiten (651c) ──────
  // Erster Schritt des Stream-Uploads, wenn die Sendung Dateien enthält. Stellt das
  // Forgejo-Issue sicher (neu anlegen ODER bestehendes wieder öffnen), damit die
  // Anhänge über /support/attachment daran gestreamt werden können. Postet bei einem
  // BESTEHENDEN Anliegen noch keinen Kommentar — das macht /support/finalize mit den
  // fertigen Anhang-Links. Bei einem NEUEN Anliegen ist die Nachricht direkt der Issue-
  // Body (Rückfall-sicher: schlägt das Anhängen später fehl, steht die Nachricht schon).
  // Body (JSON): message, device_id, issue_number?, version, platform, locale, labels, al_id
  // Antwort: { ok, issue_number, is_new, reply_token? , html_url? }
  if (req.method === 'POST' && req.url === '/support/open') {
    try {
      const nowIp = Date.now();
      const clientIp =
        (req.headers['x-forwarded-for']?.toString().split(',')[0].trim()) ||
        req.socket?.remoteAddress ||
        'unknown';
      const ipHits = (supportIpRateLimit.get(clientIp) || []).filter(t => t > nowIp - 60_000);
      if (ipHits.length >= 20) {
        res.writeHead(429, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'rate_limited' }));
        return;
      }
      ipHits.push(nowIp);
      supportIpRateLimit.set(clientIp, ipHits);

      const raw = await readBinaryBody(req, 256 * 1024); // nur Text + Metadaten
      let payload;
      try { payload = JSON.parse(raw.toString('utf8')); } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_json' }));
        return;
      }
      const { message, device_id, issue_number, version, platform, locale, labels, al_id } = payload;
      const alId = sanitizeSupportAlId(al_id);
      if (!message || !device_id) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'message und device_id erforderlich' }));
        return;
      }

      const now = Date.now();
      const timestamps = (supportRateLimit.get(device_id) ?? []).filter(t => t > now - 10_000);
      if (timestamps.length >= 5) {
        res.writeHead(429, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'rate_limited' }));
        return;
      }
      timestamps.push(now);
      supportRateLimit.set(device_id, timestamps);

      if (!FORGEJO_SUPPORT_BOT_TOKEN) {
        res.writeHead(503, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'forgejo_token_missing' }));
        return;
      }
      const authHeaders = { 'Authorization': `token ${FORGEJO_SUPPORT_BOT_TOKEN}`, 'Accept': 'application/json' };
      const repoUrl = `${FORGEJO_BASE}/api/v1/repos/${FORGEJO_SUPPORT_REPO}`;
      const footer = buildSupportFooter({ version, platform, locale, alId });

      const existing = Number.isInteger(issue_number) && issue_number > 0 ? issue_number : null;
      if (existing) {
        // Bestehendes Anliegen: prüfen, dass es existiert, und ggf. wieder öffnen. Der
        // Client hat das Antwort-Token bereits lokal (566b) und nutzt es für den
        // Anhang-Stream; hier wird kein neues Token vergeben.
        const iRes = await fetch(`${repoUrl}/issues/${existing}`, { headers: authHeaders });
        if (!iRes.ok) {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'issue_not_found' }));
          return;
        }
        const issue = await iRes.json();
        // 990 — Endgültig abgeschlossen? Dann hier abbrechen, BEVOR das Anliegen
        // wieder geöffnet wird und bevor auch nur eine Datei daran gestreamt wird.
        if (await supportTicketFinalClosed(repoUrl, authHeaders, existing, issue)) {
          res.writeHead(409, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'ticket_closed_final' }));
          return;
        }
        if (issue.state === 'closed') {
          await fetch(`${repoUrl}/issues/${existing}`, {
            method: 'PATCH',
            headers: { ...authHeaders, 'Content-Type': 'application/json' },
            body: JSON.stringify({ state: 'open' }),
          });
        }
        // Anhänge brauchen ein Antwort-Token (Gate für /support/attachment). Tickets
        // seit 566b haben eines; fehlt es (Alt-Ticket vor 566b), hier eines vergeben und
        // zurückgeben — der Client merkt es dann lokal. Existiert schon eines, NICHT
        // überschreiben (das lokal gemerkte des Clients bleibt gültig) → reply_token null.
        // 1018d: Genau hier landet auch, wessen Schlüssel nach 30 Tagen Ruhe
        // abgelaufen ist — der Fall ist vom Alt-Ticket-Fall (vor 566b) nicht zu
        // unterscheiden und wird deshalb schon richtig behandelt: fehlt die
        // Zeile, wird ein frischer Schlüssel vergeben und zurückgegeben, der
        // Client merkt ihn. Das Wiederöffnen zerbricht an der Frist also nicht.
        let mintedToken = null;
        try {
          const rows = db.exec(`SELECT 1 FROM support_reply_tokens WHERE issue_number = ?`, [existing]);
          const hasToken = rows.length && rows[0].values.length;
          const nowIso = new Date().toISOString();
          if (!hasToken) {
            mintedToken = nodeRandomBytes(24).toString('hex');
            const tokenHash = nodeCreateHash('sha256').update(mintedToken).digest('hex');
            db.run(
              `INSERT OR REPLACE INTO support_reply_tokens (issue_number, token_hash, created_at, last_used_at, closed_at) VALUES (?, ?, ?, ?, NULL)`,
              [existing, tokenHash, nowIso, nowIso],
            );
          } else {
            // 1018d: Der Nutzer schreibt gerade — das Anliegen läuft wieder.
            // `closed_at` muss weg, sonst räumt der Wartungs-Lauf den Schlüssel
            // eines aktiven Gesprächs weg, weil noch der alte Abschluss darin
            // steht (das Issue wird ein paar Zeilen weiter oben wieder geöffnet).
            db.run(
              `UPDATE support_reply_tokens SET last_used_at = ?, closed_at = NULL WHERE issue_number = ?`,
              [nowIso, existing],
            );
          }
        } catch (e) {
          console.warn('[support] reply-token check/mint failed:', String(e?.message || e));
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, issue_number: existing, is_new: false, reply_token: mintedToken, html_url: issue.html_url }));
        return;
      }

      // Neues Anliegen: Issue mit der Nachricht als Body anlegen + Antwort-Token vergeben.
      const firstLine = String(message).split('\n')[0].trim();
      const title = firstLine.slice(0, 80) + (firstLine.length > 80 ? '…' : '');
      const initialBody = `${message}${footer}`;
      const labelIds = await resolveLabelIds(Array.isArray(labels) ? labels : SUPPORT_LABEL_DEFAULTS, authHeaders, repoUrl);
      const createRes = await fetch(`${repoUrl}/issues`, {
        method: 'POST',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: title || 'Support-Anfrage', body: initialBody, labels: labelIds }),
      });
      if (!createRes.ok) {
        const errText = await createRes.text();
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'forgejo_create_failed', detail: errText.slice(0, 200) }));
        return;
      }
      const issue = await createRes.json();
      const issueNumber = issue.number;
      let replyToken = nodeRandomBytes(24).toString('hex');
      try {
        const tokenHash = nodeCreateHash('sha256').update(replyToken).digest('hex');
        db.run(
          `INSERT OR REPLACE INTO support_reply_tokens (issue_number, token_hash, created_at) VALUES (?, ?, ?)`,
          [issueNumber, tokenHash, new Date().toISOString()],
        );
      } catch (e) {
        console.warn('[support] reply-token store failed:', String(e?.message || e));
        replyToken = null;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, issue_number: issueNumber, is_new: true, reply_token: replyToken, html_url: issue.html_url }));
    } catch (e) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'internal', detail: String(e?.message || e).slice(0, 200) }));
    }
    return;
  }

  // ── POST /support/attachment?issue_number=<n>&token=<t> — EINE Datei streamen ─
  // Zweiter Schritt (651c): der rohe Datei-Body wird live zu Forgejo durchgereicht,
  // NICHTS komplett im Speicher gepuffert ('Server bleibt klein'). Token-gated: nur
  // wer das Antwort-Token seines Anliegens hat, darf Anhänge hochladen (sonst würde der
  // anonyme Endpunkt zur fremden Datei-Ablage). Datei-Metadaten aus Headern:
  //   x-filename    — URL-kodierter Dateiname
  //   content-type  — Bild/Video-MIME (sonst octet-stream)
  // Antwort: { ok, markdown } — die fertige Markdown-Zeile (Bild inline / Video als Link).
  if (req.method === 'POST' && req.url?.startsWith('/support/attachment')) {
    try {
      const nowIp = Date.now();
      const clientIp =
        (req.headers['x-forwarded-for']?.toString().split(',')[0].trim()) ||
        req.socket?.remoteAddress ||
        'unknown';
      const hits = (supportAttachIpRateLimit.get(clientIp) || []).filter(t => t > nowIp - 60_000);
      if (hits.length >= 120) {
        res.writeHead(429, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'rate_limited' }));
        return;
      }
      hits.push(nowIp);
      supportAttachIpRateLimit.set(clientIp, hits);

      const u = new URL(req.url, 'http://localhost');
      const issueNumber = parseInt(u.searchParams.get('issue_number') || '', 10);
      const token = (u.searchParams.get('token') || '').trim();
      if (!Number.isInteger(issueNumber) || issueNumber <= 0 || !token) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'bad_request' }));
        return;
      }
      if (!supportTokenMatches(issueNumber, token)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'forbidden' }));
        return;
      }
      if (!FORGEJO_SUPPORT_BOT_TOKEN) {
        res.writeHead(503, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'forgejo_token_missing' }));
        return;
      }
      // Früh-Abweisung, wenn der Client schon eine zu große Datei ankündigt.
      const declaredLen = Number(req.headers['content-length'] || 0);
      if (declaredLen > SUPPORT_MAX_ATTACHMENT_BYTES) {
        res.writeHead(413, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'too_large' }));
        return;
      }
      let filename = 'screenshot.png';
      try { filename = decodeURIComponent(String(req.headers['x-filename'] || '')) || filename; } catch { /* roher Header */ }
      const contentType = String(req.headers['content-type'] || '');
      const isVideo = contentType.startsWith('video/') || /\.(mp4|mov|m4v|webm|mkv|avi|3gp|3gpp|ogv|ogg|mpg|mpeg|ts)$/i.test(filename);

      const result = await streamSupportAssetToForgejo({
        issueNumber,
        filename,
        contentType,
        req,
        maxBytes: SUPPORT_MAX_ATTACHMENT_BYTES,
      });
      if (!result.ok) {
        const status = result.status && result.status >= 400 && result.status < 600 ? result.status : 502;
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'upload_failed', detail: String(result.error || '').slice(0, 200) }));
        return;
      }
      const safeName = sanitizeFilename(filename);
      const markdown = isVideo
        ? `[🎬 ${safeName}](${result.browser_download_url})`
        : `![${safeName}](${result.browser_download_url})`;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, markdown }));
    } catch (e) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'internal', detail: String(e?.message || e).slice(0, 200) }));
    }
    return;
  }

  // ── POST /support/finalize?issue_number=<n>&token=<t> — Sendung abschließen ───
  // Dritter Schritt (651c): nach dem Streamen der Anhänge die Text-Nachricht mit den
  // Anhang-Links posten. Bei einem NEUEN Anliegen (is_new) wird der Issue-Body um die
  // Links ergänzt (PATCH); bei einem bestehenden wird ein Kommentar angehängt (und ein
  // geschlossenes Issue wieder geöffnet). Token-gated wie /support/attachment.
  // Body (JSON): message, attachments:[markdown], is_new, version, platform, locale, al_id
  // Antwort: { ok, issue_number, html_url }
  if (req.method === 'POST' && req.url?.startsWith('/support/finalize')) {
    try {
      const nowIp = Date.now();
      const clientIp =
        (req.headers['x-forwarded-for']?.toString().split(',')[0].trim()) ||
        req.socket?.remoteAddress ||
        'unknown';
      const hits = (supportAttachIpRateLimit.get(clientIp) || []).filter(t => t > nowIp - 60_000);
      if (hits.length >= 120) {
        res.writeHead(429, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'rate_limited' }));
        return;
      }
      hits.push(nowIp);
      supportAttachIpRateLimit.set(clientIp, hits);

      const u = new URL(req.url, 'http://localhost');
      const issueNumber = parseInt(u.searchParams.get('issue_number') || '', 10);
      const token = (u.searchParams.get('token') || '').trim();
      if (!Number.isInteger(issueNumber) || issueNumber <= 0 || !token) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'bad_request' }));
        return;
      }
      if (!supportTokenMatches(issueNumber, token)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'forbidden' }));
        return;
      }
      const raw = await readBinaryBody(req, 256 * 1024); // nur Text + Anhang-Links
      let payload;
      try { payload = JSON.parse(raw.toString('utf8')); } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_json' }));
        return;
      }
      const { message, attachments, is_new, version, platform, locale, al_id } = payload;
      if (!message) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'message erforderlich' }));
        return;
      }
      // Anhang-Links entschärfen: nur Strings, max 20, je gedeckelt. Es ist das eigene
      // Anliegen des Nutzers (Token-gated) — dieselbe Markdown-Freiheit wie im Text.
      const lines = Array.isArray(attachments)
        ? attachments.filter(x => typeof x === 'string').slice(0, SUPPORT_MAX_ATTACHMENTS).map(x => x.slice(0, 500))
        : [];
      const alId = sanitizeSupportAlId(al_id);
      if (!FORGEJO_SUPPORT_BOT_TOKEN) {
        res.writeHead(503, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'forgejo_token_missing' }));
        return;
      }
      const authHeaders = { 'Authorization': `token ${FORGEJO_SUPPORT_BOT_TOKEN}`, 'Accept': 'application/json' };
      const repoUrl = `${FORGEJO_BASE}/api/v1/repos/${FORGEJO_SUPPORT_REPO}`;
      const footer = buildSupportFooter({ version, platform, locale, alId });
      const linkBlock = lines.length ? `\n\n${lines.join('\n')}` : '';

      let htmlUrl = null;
      if (is_new) {
        // Body um die Anhang-Links ergänzen (Nachricht steht seit /support/open bereits
        // als Body). Nur nötig, wenn es Links gibt.
        if (lines.length) {
          const newBody = `${message}${linkBlock}${footer}`;
          const pRes = await fetch(`${repoUrl}/issues/${issueNumber}`, {
            method: 'PATCH',
            headers: { ...authHeaders, 'Content-Type': 'application/json' },
            body: JSON.stringify({ body: newBody }),
          });
          if (!pRes.ok) {
            const errText = await pRes.text();
            res.writeHead(502, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'forgejo_patch_failed', detail: errText.slice(0, 200) }));
            return;
          }
          const issue = await pRes.json();
          htmlUrl = issue.html_url;
        } else {
          const iRes = await fetch(`${repoUrl}/issues/${issueNumber}`, { headers: authHeaders });
          if (iRes.ok) htmlUrl = (await iRes.json()).html_url;
        }
      } else {
        // Bestehendes Anliegen: Kommentar mit Nachricht + Links anhängen, geschlossenes
        // Issue wieder öffnen.
        // 990 — Zustand ZUERST holen und prüfen: ein endgültig abgeschlossenes Anliegen
        // wird abgewiesen, bevor der Kommentar entsteht. Ein alter Client, der /support/open
        // übersprungen hat oder dessen Sendung dort schon abgelehnt wurde, kommt hier nicht
        // vorbei. Kann das Issue nicht geladen werden, wird NICHT gesperrt (harmlose Richtung).
        const iRes = await fetch(`${repoUrl}/issues/${issueNumber}`, { headers: authHeaders });
        const issue = iRes.ok ? await iRes.json() : null;
        if (await supportTicketFinalClosed(repoUrl, authHeaders, issueNumber, issue)) {
          res.writeHead(409, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'ticket_closed_final' }));
          return;
        }
        const commentBody = `${message}${linkBlock}${footer}`;
        const cRes = await fetch(`${repoUrl}/issues/${issueNumber}/comments`, {
          method: 'POST',
          headers: { ...authHeaders, 'Content-Type': 'application/json' },
          body: JSON.stringify({ body: commentBody }),
        });
        if (!cRes.ok) {
          const errText = await cRes.text();
          res.writeHead(502, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'forgejo_comment_failed', detail: errText.slice(0, 200) }));
          return;
        }
        if (issue) {
          htmlUrl = issue.html_url;
          if (issue.state === 'closed') {
            await fetch(`${repoUrl}/issues/${issueNumber}`, {
              method: 'PATCH',
              headers: { ...authHeaders, 'Content-Type': 'application/json' },
              body: JSON.stringify({ state: 'open' }),
            });
          }
        }
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, issue_number: issueNumber, html_url: htmlUrl }));
    } catch (e) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'internal', detail: String(e?.message || e).slice(0, 200) }));
    }
    return;
  }

  // ── POST /support/close — Forgejo-Issue schließen (für KZ-Poller) ───────────
  if (req.method === 'POST' && req.url === '/support/close') {
    try {
      const body = await readBody(req);
      const { issue_number, reason } = JSON.parse(body);
      if (!issue_number || !FORGEJO_SUPPORT_BOT_TOKEN) {
        res.writeHead(400); res.end(); return;
      }
      const authHeaders = {
        'Authorization': `token ${FORGEJO_SUPPORT_BOT_TOKEN}`,
        'Accept': 'application/json',
      };
      const repoUrl = `${FORGEJO_BASE}/api/v1/repos/${FORGEJO_SUPPORT_REPO}`;

      const comment = reason === 'rejected' ? 'Abgelehnt — Issue geschlossen.' : 'Erledigt — Issue geschlossen.';
      await fetch(`${repoUrl}/issues/${issue_number}/comments`, {
        method: 'POST',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({ body: comment }),
      });
      await fetch(`${repoUrl}/issues/${issue_number}`, {
        method: 'PATCH',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({ state: 'closed' }),
      });

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    } catch {
      res.writeHead(400); res.end();
    }
    return;
  }

  // ── GET /support/replies?issue_number=<n>&token=<t> — schmaler Antwort-Abruf ──
  // 566b: Gibt NUR die Team-Antworten GENAU dieses einen Tickets zurück und prüft
  // das beim Anlegen erzeugte Token. Ohne passendes Token: 403 — so kann niemand
  // fremde Ticket-Nummern durchprobieren. Der Forgejo-Bot-Token bleibt server-
  // seitig; die App bekommt nie einen Schlüssel, der alle Tickets öffnet.
  // Antwort: { ok, state: 'open'|'closed', replies: [{ id, body, created_at }] }
  // Team-Antworten = Kommentare OHNE die SUPPORT_USER_MARKER (Nutzer-Kommentare
  // tragen sie, siehe supportFooter). Der Issue-Body (= erste Nutzer-Nachricht)
  // ist nie dabei, da nur Kommentare betrachtet werden.
  if (req.method === 'GET' && req.url?.startsWith('/support/replies')) {
    try {
      // Lese-Bremse pro IP (großzügig, da regelmäßiges Pollen) — vor allem
      // sonstigen Arbeiten, damit ein Flooder nichts erzwingt.
      const nowIp = Date.now();
      const clientIp =
        (req.headers['x-forwarded-for']?.toString().split(',')[0].trim()) ||
        req.socket?.remoteAddress ||
        'unknown';
      const hits = (supportPollIpRateLimit.get(clientIp) || []).filter(t => t > nowIp - 60_000);
      if (hits.length >= 240) {
        res.writeHead(429, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'rate_limited' }));
        return;
      }
      hits.push(nowIp);
      supportPollIpRateLimit.set(clientIp, hits);

      const u = new URL(req.url, 'http://localhost');
      const issueNumber = parseInt(u.searchParams.get('issue_number') || '', 10);
      const token = (u.searchParams.get('token') || '').trim();
      if (!Number.isInteger(issueNumber) || issueNumber <= 0 || !token) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'bad_request' }));
        return;
      }

      // Token gegen den gespeicherten Hash prüfen (zeitkonstanter Vergleich).
      const rows = db.exec(`SELECT token_hash FROM support_reply_tokens WHERE issue_number = ?`, [issueNumber]);
      if (!rows.length || !rows[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'not_found' }));
        return;
      }
      const storedHash = String(rows[0].values[0][0]);
      const givenHash = nodeCreateHash('sha256').update(token).digest('hex');
      let ok = false;
      try {
        const a = Buffer.from(givenHash, 'hex');
        const b = Buffer.from(storedHash, 'hex');
        ok = a.length === b.length && timingSafeEqual(a, b);
      } catch { ok = false; }
      if (!ok) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'forbidden' }));
        return;
      }

      if (!FORGEJO_SUPPORT_BOT_TOKEN) {
        res.writeHead(503, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'forgejo_token_missing' }));
        return;
      }
      const authHeaders = {
        'Authorization': `token ${FORGEJO_SUPPORT_BOT_TOKEN}`,
        'Accept': 'application/json',
      };
      const repoUrl = `${FORGEJO_BASE}/api/v1/repos/${FORGEJO_SUPPORT_REPO}`;

      const iRes = await fetch(`${repoUrl}/issues/${issueNumber}`, { headers: authHeaders });
      if (!iRes.ok) {
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'forgejo_failed' }));
        return;
      }
      const issue = await iRes.json();

      // Kommentare laden (Standard-Seite reicht: ein Support-Faden hat selten >50
      // Beiträge; limit großzügig gesetzt).
      const cRes = await fetch(`${repoUrl}/issues/${issueNumber}/comments?limit=50`, { headers: authHeaders });
      const comments = cRes.ok ? await cRes.json() : [];
      // 990: Der Endgültig-Marker wird hier herausgeschnitten — er ist ein Merkmal für
      // uns, nichts für den Nutzer. Die App zeigt Team-Antworten als REINEN TEXT, ein
      // HTML-Kommentar stünde dort also wörtlich in der Sprechblase. Beurteilt wird
      // weiter unten auf den ROHEN `comments` (dort steckt der Marker noch drin).
      const replies = (Array.isArray(comments) ? comments : [])
        .filter(c => !String(c.body || '').includes(SUPPORT_USER_MARKER))
        .map(c => ({ id: c.id, body: stripSupportFinalMarker(c.body), created_at: c.created_at }))
        .filter(c => c.body.length > 0);

      // 990 — `final` sagt der App, ob dieses Anliegen ENDGÜLTIG zu ist (Abschluss-
      // Kommentar + geschlossen) und deshalb nicht mehr beschrieben werden darf. Die
      // Kommentare sind hier schon geladen, es kostet also keinen weiteren Abruf.
      // Nur `state: 'closed'` reicht der App NICHT als Sperr-Grund — siehe
      // supportTicketFinalClosed.
      const final = await supportTicketFinalClosed(repoUrl, authHeaders, issueNumber, issue, comments);

      // 1018d (R6): Der Schlüssel geht mit dem geschlossenen Anliegen, spätestens
      // 30 Tage danach. Dieser Abruf ist die einzige Stelle, an der der Server
      // erfährt, ob das Anliegen offen oder zu ist — hier wird der Startpunkt der
      // Frist gesetzt. `closed_at` wird beim Wiederöffnen ausdrücklich wieder
      // geleert: sonst liefe die Frist eines längst wieder laufenden Gesprächs
      // aus dem alten Abschluss weiter. `last_used_at` ist der äußere Deckel für
      // Anliegen, die nie geschlossen werden.
      // COALESCE lässt ein bereits gesetztes `closed_at` stehen — sonst schöbe
      // jeder Abruf eines geschlossenen Anliegens die Frist um weitere 30 Tage
      // nach hinten und sie liefe nie ab.
      try {
        const closed = issue.state === 'closed';
        db.run(
          `UPDATE support_reply_tokens
              SET last_used_at = ?,
                  closed_at = CASE WHEN ? = 1 THEN COALESCE(closed_at, ?) ELSE NULL END
            WHERE issue_number = ?`,
          [new Date().toISOString(), closed ? 1 : 0, new Date().toISOString(), issueNumber]
        );
      } catch (e) {
        console.warn('[support] Aufbewahrungs-Stempel fehlgeschlagen:', String(e?.message || e));
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, state: issue.state === 'closed' ? 'closed' : 'open', final, replies }));
    } catch (e) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'internal', detail: String(e?.message || e).slice(0, 200) }));
    }
    return;
  }

  // ── GET /space-url-slug-available?slug=<x> — Vorab-Check für URL-Slug (1178a) ─
  // Antwort: { available: boolean, reason?: 'invalid_format' | 'reserved' | 'taken' }
  if (req.method === 'GET' && req.url?.startsWith('/space-url-slug-available')) {
    try {
      const u = new URL(req.url, 'http://localhost');
      const slug = (u.searchParams.get('slug') || '').toLowerCase().trim();
      if (!SLUG_FORMAT_RE.test(slug)) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ available: false, reason: 'invalid_format' }));
        return;
      }
      if (RESERVED_URL_SLUGS.has(slug)) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ available: false, reason: 'reserved' }));
        return;
      }
      const taken = db.exec(
        `SELECT 1 FROM space_url_requests WHERE slug_wish = ? AND status IN ('pending','approved') LIMIT 1`,
        [slug]
      );
      if (taken.length && taken[0].values.length) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ available: false, reason: 'taken' }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ available: true }));
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid_request' }));
    }
    return;
  }

  // ── GET /space-url-request?space_id=<x> — Aktuellen Antrag-Status laden (1178a) ─
  if (req.method === 'GET' && req.url?.startsWith('/space-url-request')) {
    try {
      const u = new URL(req.url, 'http://localhost');
      const spaceId = (u.searchParams.get('space_id') || '').trim();
      if (!spaceId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'space_id required' }));
        return;
      }
      // Aufgabe 1178b: nimmt jetzt auch 'rejected' zurück, damit der Client den
      // „Antrag abgelehnt"-Hinweis dauerhaft zeigen kann. Wenn parallel zu einem
      // rejected ein neuer pending/approved-Antrag existiert, gewinnt dieser
      // (ORDER BY status-Priorität, dann id DESC).
      const rows = db.exec(
        `SELECT id, slug_wish, forgejo_issue_number, status, created_at, updated_at, rejection_reason
         FROM space_url_requests
         WHERE space_id = ?
         ORDER BY CASE status WHEN 'approved' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END, id DESC
         LIMIT 1`,
        [spaceId]
      );
      if (!rows.length || !rows[0].values.length) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ request: null }));
        return;
      }
      const [id, slug_wish, issue_number, status, created_at, updated_at, rejection_reason] = rows[0].values[0];
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        request: {
          id, slug_wish, forgejo_issue_number: issue_number, status, created_at, updated_at,
          rejection_reason: rejection_reason || null,
          html_url: issue_number
            ? `${FORGEJO_BASE}/${FORGEJO_REPO}/issues/${issue_number}`
            : null,
        },
      }));
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid_request' }));
    }
    return;
  }

  // ── POST /space-url-request — URL-Antrag stellen (1178a) ────────────────────
  // Body (JSON):
  //   space_id            — Pflicht
  //   gruender_id         — Pflicht (Rate-Limit-Schlüssel UND landet im Issue)
  //   slug_wish           — Pflicht, alphanumerisch + _/- 3–40 Zeichen, eindeutig
  //   impressum_name      — Pflicht
  //   impressum_address   — Pflicht (Freitext: Straße, PLZ, Ort, Land)
  //   impressum_contact   — Pflicht (E-Mail ODER Telefon, Format-Check)
  //   anmerkung           — optional, Freitext an Aregoland
  //   version, platform   — Footer-Metadaten
  // Antwort: { ok, request_id, issue_number, html_url }
  if (req.method === 'POST' && req.url === '/space-url-request') {
    try {
      // Pro-IP-Bremse ZUERST — vor dem Body-Read (241b). gruender_id ist frei
      // wählbar; wer sie rotiert, umgeht das Tages-Limit komplett. Die IP deckelt
      // die anonyme Slug-Squatting-/Issue-Flut (max 20/60 s, analog /support —
      // Audit 188b). Jeder Versuch zählt hier, auch fehlgeschlagene.
      const nowIp = Date.now();
      const clientIp =
        (req.headers['x-forwarded-for']?.toString().split(',')[0].trim()) ||
        req.socket?.remoteAddress ||
        'unknown';
      const ipHits = (urlRequestIpRateLimit.get(clientIp) || []).filter(t => t > nowIp - 60_000);
      if (ipHits.length >= 20) {
        res.writeHead(429, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'rate_limited' }));
        return;
      }
      ipHits.push(nowIp);
      urlRequestIpRateLimit.set(clientIp, ipHits);

      const body = await readBody(req);
      let payload;
      try { payload = JSON.parse(body); } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_json' }));
        return;
      }
      const {
        space_id, gruender_id, slug_wish, impressum_name, impressum_address,
        impressum_contact, anmerkung, version, platform,
      } = payload;

      if (!space_id || !gruender_id || !slug_wish || !impressum_name || !impressum_address || !impressum_contact) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'missing_fields' }));
        return;
      }

      const slug = String(slug_wish).toLowerCase().trim();
      if (!SLUG_FORMAT_RE.test(slug)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_slug', reason: 'invalid_format' }));
        return;
      }
      if (RESERVED_URL_SLUGS.has(slug)) {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_slug', reason: 'reserved' }));
        return;
      }
      const slugTaken = db.exec(
        `SELECT 1 FROM space_url_requests WHERE slug_wish = ? AND status IN ('pending','approved') LIMIT 1`,
        [slug]
      );
      if (slugTaken.length && slugTaken[0].values.length) {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_slug', reason: 'taken' }));
        return;
      }

      // Kontakt-Format-Check (E-Mail ODER Telefon — mindestens ein gültiges Format)
      const contactStr = String(impressum_contact).trim();
      const emailLike = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(contactStr);
      const phoneLike = /^[+\d][\d\s\-/()]{4,}$/.test(contactStr);
      if (!emailLike && !phoneLike) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_contact' }));
        return;
      }

      // Rate-Limit: max 10 Anträge pro Gründer-ID pro Tag. Nur PRÜFEN — der Slot
      // wird erst nach erfolgreich angelegtem Forgejo-Issue verbraucht (241b),
      // damit ein Server-seitiger Fehler (503 Token, 502 Forgejo) dem Gründer
      // keinen seiner zehn Tagesversuche wegnimmt. Die Flut-Bremse ist die IP
      // (oben), die jeden Versuch zählt.
      const now = Date.now();
      const dayAgo = now - 24 * 60 * 60 * 1000;
      const stamps = (urlRequestRateLimit.get(gruender_id) ?? []).filter(t => t > dayAgo);
      if (stamps.length >= 10) {
        res.writeHead(429, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'rate_limited' }));
        return;
      }

      if (!FORGEJO_SUPPORT_BOT_TOKEN) {
        res.writeHead(503, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'forgejo_token_missing' }));
        return;
      }

      const nowIso = new Date(now).toISOString();
      const anmerkungClean = typeof anmerkung === 'string' ? anmerkung.trim() : '';

      // Persistierung (zuerst, damit Issue-Nummer später nachgetragen werden
      // kann). Bei Forgejo-Fehler wird die Zeile unten wieder entfernt (241b),
      // damit kein Waisen-Eintrag den Slug dauerhaft blockiert.
      try {
        db.run(
          `INSERT INTO space_url_requests
           (space_id, gruender_id, slug_wish, impressum_name, impressum_address,
            impressum_contact, anmerkung, disclaimer_accepted_at, status,
            created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
          [
            String(space_id), String(gruender_id), slug,
            String(impressum_name).trim(), String(impressum_address).trim(),
            contactStr, anmerkungClean, nowIso, nowIso, nowIso,
          ]
        );
      } catch {
        // Partieller UNIQUE-Index hat zugeschlagen — ein paralleler Antrag mit
        // demselben Slug war im Wettlauf schneller (241b). Belegt zurückmelden.
        res.writeHead(409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_slug', reason: 'taken' }));
        return;
      }
      const idRows = db.exec(`SELECT last_insert_rowid()`);
      const requestId = idRows[0].values[0][0];

      // Forgejo-Issue anlegen
      const authHeaders = {
        'Authorization': `token ${FORGEJO_SUPPORT_BOT_TOKEN}`,
        'Accept': 'application/json',
      };
      const repoUrl = `${FORGEJO_BASE}/api/v1/repos/${FORGEJO_REPO}`;

      const footerParts = [];
      if (version) footerParts.push(`Version ${version}`);
      if (platform) footerParts.push(platform);
      const footer = footerParts.length ? `\n\n— ${footerParts.join(' · ')}` : '';

      const issueTitle = `URL-Antrag: ${slug} für Raum ${space_id}`;
      const issueBody = [
        `## URL-Antrag`,
        ``,
        `| Feld | Wert |`,
        `|------|------|`,
        `| **Slug-Wunsch** | \`${slug}\` |`,
        `| **Ziel-URL** | https://aregoland.eu/${slug} |`,
        `| **Raum-ID** | \`${space_id}\` |`,
        `| **Gründer-Aregoland-ID** | \`${gruender_id}\` |`,
        `| **Antrag-ID** | \`${requestId}\` |`,
        ``,
        `### Impressum (Gründer-Angabe, ungeprüft)`,
        ``,
        `**Name / Verantwortlich:**`,
        impressum_name,
        ``,
        `**Anschrift:**`,
        impressum_address,
        ``,
        `**Kontakt:**`,
        contactStr,
        ``,
        anmerkungClean ? `### Anmerkung an Aregoland\n\n${anmerkungClean}\n` : '',
        `---`,
        `Disclaimer wurde am ${nowIso} bestätigt (§ 5 DDG — Verantwortung beim Gründer).${footer}`,
      ].filter(Boolean).join('\n');

      const labelIds = await resolveLabelIds(URL_REQUEST_LABEL_DEFAULTS, authHeaders, repoUrl);

      let issueNumber = null;
      let htmlUrl = null;
      try {
        const createRes = await fetch(`${repoUrl}/issues`, {
          method: 'POST',
          headers: { ...authHeaders, 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: issueTitle, body: issueBody, labels: labelIds }),
        });
        if (createRes.ok) {
          const issue = await createRes.json();
          issueNumber = issue.number;
          htmlUrl = issue.html_url;
          db.run(
            `UPDATE space_url_requests SET forgejo_issue_number = ?, updated_at = ? WHERE id = ?`,
            [issueNumber, new Date().toISOString(), requestId]
          );
        } else {
          const errText = await createRes.text();
          // 241b: Waisen-Eintrag vermeiden — eine pending-Zeile ohne Issue würde
          // den Slug dauerhaft als 'taken' sperren und im Settings-Tab als
          // „Antrag in Prüfung (Issue #–)" hängen bleiben, obwohl Aras nie ein
          // Issue sieht. Bei Forgejo-Fehler die Zeile wieder entfernen.
          db.run(`DELETE FROM space_url_requests WHERE id = ?`, [requestId]);
          res.writeHead(502, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'forgejo_create_failed', detail: errText.slice(0, 200) }));
          return;
        }
      } catch (e) {
        // 241b: dito — Waisen-Eintrag bei nicht erreichbarem Forgejo entfernen.
        db.run(`DELETE FROM space_url_requests WHERE id = ?`, [requestId]);
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'forgejo_unreachable', detail: String(e?.message || e).slice(0, 200) }));
        return;
      }

      // Issue steht — jetzt erst den Tages-Slot des Gründers verbrauchen (241b).
      stamps.push(now);
      urlRequestRateLimit.set(gruender_id, stamps);

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: true,
        request_id: requestId,
        issue_number: issueNumber,
        html_url: htmlUrl,
      }));
    } catch (e) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'internal', detail: String(e?.message || e).slice(0, 200) }));
    }
    return;
  }

  // ── Aufgabe 1178b: Slug-Aktivierung / Reject / Public-Render ─────────────────
  //
  // /admin/space-url-activate und /admin/space-url-reject sind Aras-only.
  // Auth: Bearer-Token `AREGOLAND_ADMIN_TOKEN` (env). Ohne gesetzten Token
  // antwortet der Server mit 503 — Aras setzt ihn manuell in der .env.
  //
  // /public-space/<slug> ist öffentlich (kein Auth). Slug-Lookup → Space-ID →
  // public_spaces-Metadaten + calendar_feed-Events (nur is_public = 1) +
  // Impressum aus public_space_urls. News-Posts & Channels kommen mit Sub c
  // über eine eigene Publikations-Pipeline.
  function checkAdminAuth(req) {
    if (!AREGOLAND_ADMIN_TOKEN) return { ok: false, status: 503, error: 'admin_token_missing' };
    const header = req.headers['authorization'] || '';
    const match = /^Bearer\s+(.+)$/.exec(header.trim());
    if (!match) return { ok: false, status: 401, error: 'unauthorized' };
    if (match[1] !== AREGOLAND_ADMIN_TOKEN) return { ok: false, status: 403, error: 'forbidden' };
    return { ok: true };
  }

  async function closeUrlRequestIssue(issueNumber, comment) {
    if (!issueNumber || !FORGEJO_SUPPORT_BOT_TOKEN) return;
    const authHeaders = {
      'Authorization': `token ${FORGEJO_SUPPORT_BOT_TOKEN}`,
      'Accept': 'application/json',
    };
    const repoUrl = `${FORGEJO_BASE}/api/v1/repos/${FORGEJO_REPO}`;
    try {
      await fetch(`${repoUrl}/issues/${issueNumber}/comments`, {
        method: 'POST',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({ body: comment }),
      });
      await fetch(`${repoUrl}/issues/${issueNumber}`, {
        method: 'PATCH',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({ state: 'closed' }),
      });
    } catch (e) {
      console.error('[1178b] Forgejo close failed:', e?.message);
    }
  }

  function notifyFounderSpaceUrlChanged(gruenderId, payload) {
    if (!gruenderId) return;
    const msg = JSON.stringify({ type: 'space_url_status', ...payload });
    const sockets = onlineUsers.get(gruenderId);
    let delivered = false;
    if (sockets) {
      for (const ws of sockets) {
        if (ws.readyState === 1) { try { ws.send(msg); delivered = true; } catch {} }
      }
    }
    if (!delivered) wakeupTargetDevices(gruenderId); // 379a: kein Puffer, nur Weck-Ruf
  }

  // ── POST /admin/space-url-activate ─────────────────────────────────────────
  if (req.method === 'POST' && req.url === '/admin/space-url-activate') {
    const auth = checkAdminAuth(req);
    if (!auth.ok) {
      res.writeHead(auth.status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: auth.error }));
      return;
    }
    try {
      const body = await readBody(req);
      let payload;
      try { payload = JSON.parse(body); } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_json' }));
        return;
      }
      const requestId = Number(payload.requestId);
      const finalSlugRaw = typeof payload.finalSlug === 'string' ? payload.finalSlug.toLowerCase().trim() : null;
      if (!Number.isInteger(requestId) || requestId <= 0) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_request_id' }));
        return;
      }

      const reqRows = db.exec(
        `SELECT space_id, gruender_id, slug_wish, impressum_name, impressum_address,
                impressum_contact, forgejo_issue_number, status
         FROM space_url_requests WHERE id = ?`,
        [requestId]
      );
      if (!reqRows.length || !reqRows[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'request_not_found' }));
        return;
      }
      const [spaceId, gruenderId, slugWish, impressumName, impressumAddress, impressumContact, issueNumber, currentStatus] = reqRows[0].values[0];
      if (currentStatus === 'rejected') {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'already_rejected' }));
        return;
      }
      // Bereits aktiv? Dann ist der Aufruf idempotent — Bestandsdaten zurückgeben.
      if (currentStatus === 'approved') {
        const existing = db.exec(`SELECT slug FROM public_space_urls WHERE space_id = ? LIMIT 1`, [spaceId]);
        const existingSlug = existing.length && existing[0].values.length ? existing[0].values[0][0] : slugWish;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, already_active: true, slug: existingSlug, url: `https://aregoland.eu/${existingSlug}` }));
        return;
      }

      const slug = finalSlugRaw || slugWish;
      if (!SLUG_FORMAT_RE.test(slug)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_slug', reason: 'invalid_format' }));
        return;
      }
      if (RESERVED_URL_SLUGS.has(slug)) {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_slug', reason: 'reserved' }));
        return;
      }
      // Wenn Aras den Slug ändert, prüfen ob der neue noch frei ist (eigener
      // Antrag zählt nicht als „belegt").
      if (finalSlugRaw && finalSlugRaw !== slugWish) {
        const conflict = db.exec(
          `SELECT id FROM space_url_requests WHERE slug_wish = ? AND status IN ('pending','approved') AND id != ? LIMIT 1`,
          [slug, requestId]
        );
        if (conflict.length && conflict[0].values.length) {
          res.writeHead(409, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'invalid_slug', reason: 'taken' }));
          return;
        }
      }
      // 242b: PK-Schutz gegen Doppel-Aktivierung. Unbedingt (auch ohne
      // finalSlug-Override) prüfen, ob der Slug schon in public_space_urls liegt —
      // sonst läuft das INSERT in einen PK-Konflikt und liefert 500 'internal'
      // statt der sauberen 409 'taken'.
      const slugTaken = db.exec(`SELECT slug FROM public_space_urls WHERE slug = ? LIMIT 1`, [slug]);
      if (slugTaken.length && slugTaken[0].values.length) {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_slug', reason: 'taken' }));
        return;
      }

      const nowIso = new Date().toISOString();
      db.run(
        `INSERT INTO public_space_urls
         (slug, space_id, request_id, granted_at, granted_by, impressum_name, impressum_address, impressum_contact)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [slug, spaceId, requestId, nowIso, 'admin', impressumName, impressumAddress, impressumContact]
      );
      db.run(
        `UPDATE space_url_requests SET status = 'approved', slug_wish = ?, updated_at = ? WHERE id = ?`,
        [slug, nowIso, requestId]
      );

      const publicUrl = `https://aregoland.eu/${slug}`;
      await closeUrlRequestIssue(issueNumber, `Aktiviert unter ${publicUrl}`);
      notifyFounderSpaceUrlChanged(gruenderId, {
        space_id: spaceId, status: 'approved', slug, html_url: publicUrl,
      });

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, slug, url: publicUrl }));
    } catch (e) {
      console.error('[1178b] activate error:', e?.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'internal' }));
    }
    return;
  }

  // ── POST /admin/space-url-reject ───────────────────────────────────────────
  if (req.method === 'POST' && req.url === '/admin/space-url-reject') {
    const auth = checkAdminAuth(req);
    if (!auth.ok) {
      res.writeHead(auth.status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: auth.error }));
      return;
    }
    try {
      const body = await readBody(req);
      let payload;
      try { payload = JSON.parse(body); } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_json' }));
        return;
      }
      const requestId = Number(payload.requestId);
      const reason = typeof payload.reason === 'string' ? payload.reason.trim().slice(0, 500) : '';
      if (!Number.isInteger(requestId) || requestId <= 0) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_request_id' }));
        return;
      }
      const reqRows = db.exec(
        `SELECT space_id, gruender_id, slug_wish, forgejo_issue_number, status
         FROM space_url_requests WHERE id = ?`,
        [requestId]
      );
      if (!reqRows.length || !reqRows[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'request_not_found' }));
        return;
      }
      const [spaceId, gruenderId, slugWish, issueNumber, currentStatus] = reqRows[0].values[0];
      if (currentStatus === 'approved') {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'already_approved' }));
        return;
      }
      const nowIso = new Date().toISOString();
      // Aufgabe 521d (Eiserne Regel): Ein abgelehnter Antrag wurde NICHT
      // freigeschaltet — es liegt keine Nutzer-Einwilligung vor, die
      // personenbezogenen Impressum-Daten (Name/Adresse/Kontakt) auf dem
      // Server zu behalten. Darum beim Ablehnen die Impressum-Felder und die
      // freie Anmerkung leeren; nur Status + Slug + Ablehngrund bleiben, damit
      // der Settings-Tab weiterhin „Antrag abgelehnt: <Grund>" anzeigen kann.
      // (Spalten sind NOT NULL → auf '' setzen, nicht NULL.)
      db.run(
        `UPDATE space_url_requests
            SET status = 'rejected', rejection_reason = ?, updated_at = ?,
                impressum_name = '', impressum_address = '', impressum_contact = '', anmerkung = ''
          WHERE id = ?`,
        [reason || null, nowIso, requestId]
      );
      // Slug wird durch das Filter (status IN pending,approved) automatisch frei.

      await closeUrlRequestIssue(issueNumber, `Abgelehnt${reason ? `: ${reason}` : ''} — Slug \`${slugWish}\` wieder freigegeben.`);
      notifyFounderSpaceUrlChanged(gruenderId, {
        space_id: spaceId, status: 'rejected', slug: slugWish, reason,
      });

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    } catch (e) {
      console.error('[1178b] reject error:', e?.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'internal' }));
    }
    return;
  }

  // ── GET /public-space/<slug> ───────────────────────────────────────────────
  // Öffentlicher Endpoint, kein Auth. Aggregiert public_space_urls (Impressum) +
  // public_spaces (Metadaten) + calendar_feed (nur is_public = 1). News-Posts
  // und Channels liefern in dieser Welle einen leeren Block — kommt mit Sub c.
  const publicSpaceMatch = req.method === 'GET' && req.url?.match(/^\/public-space\/([A-Za-z0-9_-]+)(?:\?.*)?$/);
  if (publicSpaceMatch) {
    try {
      const slug = decodeURIComponent(publicSpaceMatch[1]).toLowerCase();
      const urlRows = db.exec(
        `SELECT space_id, granted_at, impressum_name, impressum_address, impressum_contact
         FROM public_space_urls WHERE slug = ? LIMIT 1`,
        [slug]
      );
      if (!urlRows.length || !urlRows[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'not_found' }));
        return;
      }
      const [spaceId, grantedAt, impressumName, impressumAddress, impressumContact] = urlRows[0].values[0];

      const spaceRows = db.exec(
        `SELECT name, beschreibung, sprache, tags, mitgliederzahl, erstellt_am
         FROM public_spaces WHERE space_id = ? AND oeffentlich = 1 LIMIT 1`,
        [spaceId]
      );
      // 242b: Raum gelöscht (z.B. Inaktivitäts-Löschung in runMaintenanceTick),
      // aber public_space_urls-Zeile verwaist noch da → 404 statt 200 mit
      // space:null. Sonst leckt das vollständige Impressum (Klarname, Anschrift,
      // Kontakt) + öffentliche Termine über HTTP, obwohl der Raum weg ist.
      // Doku 6.67: „404 bei nicht-existentem Slug oder gelöschtem Raum."
      if (!spaceRows.length || !spaceRows[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'not_found' }));
        return;
      }
      const [name, beschreibung, sprache, tags, mitgliederzahl, erstelltAm] = spaceRows[0].values[0];
      let tagsList = [];
      try { tagsList = JSON.parse(tags || '[]'); } catch {}
      const space = {
        id: spaceId, name, description: beschreibung || '', language: sprache || 'de',
        tags: Array.isArray(tagsList) ? tagsList : [], member_count: mitgliederzahl ?? 0,
        created_at: erstelltAm,
      };

      const eventRows = db.exec(
        `SELECT post_id, title, event_date, event_time, event_location, event_end_time, description, rrule, updated_at
         FROM calendar_feed WHERE space_id = ? AND is_public = 1
         ORDER BY event_date ASC, event_time ASC`,
        [spaceId]
      );
      const events = eventRows.length ? eventRows[0].values.map(([post_id, title, event_date, event_time, event_location, event_end_time, description, rrule, updated_at]) => ({
        post_id, title, event_date, event_time, event_location, event_end_time, description, rrule, updated_at,
      })) : [];

      res.writeHead(200, {
        'Content-Type': 'application/json',
        // Render-Seite cached 60s — schlanker Hit, aber lebendig genug für Edits.
        'Cache-Control': 'public, max-age=60',
      });
      res.end(JSON.stringify({
        slug,
        space,
        impressum: { name: impressumName, address: impressumAddress, contact: impressumContact },
        granted_at: grantedAt,
        events,
        // Stub-Bereiche (Sub c liefert die Publikations-Pipeline).
        news: { available: false, items: [] },
        channels: { available: false, items: [] },
      }));
    } catch (e) {
      console.error('[1178b] public-space error:', e?.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'internal' }));
    }
    return;
  }

  // ── GET /space-url-active/:space_id — Statuscheck (für den Gründer-Client) ─
  // Wird vom Settings-Tab aufgerufen, um „Aktiv unter …" anzuzeigen UND um die
  // Einbahnstraße in der Sichtbarkeits-Sektion zu erkennen (Slug aktiv →
  // Privat-Schalter sperren).
  const spaceUrlActiveMatch = req.method === 'GET' && req.url?.match(/^\/space-url-active\/([^/?]+)(?:\?.*)?$/);
  if (spaceUrlActiveMatch) {
    try {
      const spaceId = decodeURIComponent(spaceUrlActiveMatch[1]);
      const rows = db.exec(
        `SELECT slug, granted_at FROM public_space_urls WHERE space_id = ? LIMIT 1`,
        [spaceId]
      );
      if (!rows.length || !rows[0].values.length) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ active: false }));
        return;
      }
      const [slug, grantedAt] = rows[0].values[0];
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ active: true, slug, granted_at: grantedAt, url: `https://aregoland.eu/${slug}` }));
    } catch {
      res.writeHead(500); res.end();
    }
    return;
  }

  // ── GET /whoami/:device_id — Server als einzige Wahrheitsquelle ──────────────
  // Aufgabe 280: Sensible Felder (guardian_1/2, is_child, linked_children inkl.
  // Kind-Klarnamen/Spitznamen) gibt der Endpoint NUR gegen einen Eigentümer-
  // Nachweis heraus. Ohne gültige Signatur liefert er ausschließlich unsensible
  // Konto-Felder (FSK, Anruf-Einstellungen). Der Nachweis ist eine ECDSA-Signatur
  // über `<device_id>whoami<ts>` (gleiche Bauart wie die anderen signierten
  // Endpoints): geprüft gegen den Verzeichnis-Schlüssel ODER — für IDs, die nicht
  // im Verzeichnis stehen (Kinder, 1186d) — gegen einen mitgelieferten Public-Key,
  // dessen Fingerabdruck die ID ergibt (deriveDeviceIdFromJwk, selbst-zertifizierend).
  const whoamiMatch = req.method === 'GET' && req.url?.match(/^\/whoami\/([^/?]+)(?:\?(.*))?$/);
  if (whoamiMatch) {
    try {
      const deviceId = decodeURIComponent(whoamiMatch[1]);
      // 1137a: getombstonete IDs sofort als 410 — Client triggert Auto-Reset.
      if (isDeviceIdTombstoned(deviceId)) {
        res.writeHead(410, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'account_deleted' }));
        return;
      }
      const rows = db.exec(`SELECT fsk_stufe, guardian_1, guardian_2, nickname_self_edit, calls_enabled, max_call_participants FROM user_auth WHERE device_id = ?`, [deviceId]);
      if (!rows.length || !rows[0].values.length) {
        // Konto nie existent (z.B. WS-Auth-Insert wurde verpasst) — 404 für normalen Fall.
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'not_found' }));
        return;
      }
      const [ownFsk, guardian_1, guardian_2, nickname_self_edit, calls_enabled, max_call_participants] = rows[0].values[0];
      // Aufgabe 36: FSK ist kontoweit — höchsten Wert über alle verknüpften Geräte melden.
      const fsk_stufe = Math.max(typeof ownFsk === 'number' ? ownFsk : 0, getAccountFsk(deviceId));
      const is_child = !!(guardian_1 || guardian_2);

      // Aufgabe 280: Eigentümer-Nachweis prüfen. ts MUSS frisch sein (±5 min, gegen
      // Replay) und über exakt den gesendeten ts-String mit-signiert.
      let isOwner = false;
      const qs = new URLSearchParams(whoamiMatch[2] || '');
      const sig = qs.get('sig');
      const ts = qs.get('ts');
      const tsNum = ts != null ? Number(ts) : NaN;
      if (sig && ts && Number.isFinite(tsNum) && Math.abs(Date.now() - tsNum) <= 5 * 60 * 1000) {
        const dataToVerify = deviceId + 'whoami' + ts;
        // 1) Verzeichnis-Schlüssel (volle Stärke, für Erwachsene/Geräte im Directory).
        if (await verifyEcdsaSignature(deviceId, sig, dataToVerify)) {
          isOwner = true;
        } else {
          // 2) Selbst-zertifizierender Public-Key (Kinder stehen NIE im Verzeichnis,
          //    1186d). Der mitgelieferte Key muss zur Aregoland-ID hashen, sonst
          //    zählt die Signatur nicht — analog zu /child-link.
          const pubkeyRaw = qs.get('pubkey');
          if (pubkeyRaw) {
            try {
              const jwk = JSON.parse(pubkeyRaw);
              const derived = await deriveDeviceIdFromJwk(jwk);
              // 374: selbst-zertifizierend — der Fingerabdruck (96 Bit) MUSS die ID
              // ergeben, dann beweist die Signatur den Besitz. Kein Server-Schlüssel
              // mehr, nichts wird gespeichert.
              if (deviceIdSelfCertifies(derived, deviceId)
                && await verifyEcdsaSignatureWithJwk(jwk, sig, dataToVerify)) {
                isOwner = true;
              }
            } catch {}
          }
        }
      }

      // Aufgabe 1137c: `/whoami` ist der Polling-Endpoint der App. Heartbeat
      // hier mit-aktualisieren, damit der Inaktivitäts-Cleanup-Cron eine ID nicht
      // als „inaktiv" wertet, wenn nur die WS-Verbindung gerade nicht offen ist.
      // Bewusst NICHT an den Eigentümer-Nachweis gekoppelt: ein fremder Aufruf
      // kann höchstens die Lebensdauer der ID verlängern — das ist kein Leck.
      try {
        db.run(
          `UPDATE user_auth SET letzter_heartbeat = ? WHERE device_id = ?`,
          [new Date().toISOString(), deviceId]
        );
      } catch {}

      // Aufgabe 359: Lazy-Vergabe der öffentlichen AL-ID — so bekommen auch
      // Konten ohne Verzeichnis-Eintrag (Kinder, 1186d) und Bestandskonten beim
      // nächsten Kontakt eine AL-ID, robust mit und ohne DB-Neustart. /whoami ist
      // der Polling-Endpoint, das Konto existiert hier nachweislich (user_auth).
      const al_id = assignAlIdIfAbsent(deviceId, 'person');

      // Unsensible Basis-Antwort — immer (FSK + Konto-Einstellungen, keine PII).
      const payload = {
        device_id: deviceId,
        al_id,
        fsk_stufe,
        // 987b: effektive Schalter — ab FSK 12 gilt die Voreinstellung des
        // eigenständigen Kontos. /whoami ist der Boot-Weg, über den das Kind-Gerät
        // `calls_enabled` in seinen lokalen Speicher zieht (child-lock); käme hier
        // der eingefrorene Verwalter-Stand, schriebe der Boot die aufgehobene Sperre
        // gleich wieder hin. `guardian_settings_allowed` entfällt (Schalter weg).
        ...effectiveChildSwitches(deviceId, nickname_self_edit, calls_enabled, max_call_participants),
        // Aufgabe 593a: Geräte-Vertrauensmodell — ist DIESES Gerät EUDI-bestätigt?
        // Unsensibel (nur der eigene Vertrauensstatus), daher in der Basis-Antwort.
        // Der Client spiegelt das lokal und gated kritische Aktionen entsprechend.
        eudi_verified: isDeviceEudiVerified(deviceId),
      };

      if (isOwner) {
        // Sensible Felder NUR an den nachgewiesenen Eigentümer (= zugleich der
        // Verwalter, der über seine eigene ID seine Kinderliste lädt).
        // Verknüpfte Kinder. Aufgabe 79: gegen ALLE verknüpften Geräte desselben
        // EUDI-Hashes matchen, damit jedes Gerät desselben Menschen seine Kinder
        // sieht. Aufgabe 368j (A3): KEIN Kind-Name mehr aus dem Server-Klartext —
        // nur noch Verknüpfung (child_id), FSK, Konto-Einstellungen und der
        // verankerte Public-Key. Den Namen bezieht der Verwalter aus Device-Sync
        // (368i) bzw. der PWCv1-Erst-Zustellung (368h).
        const guardianIds = [...getLinkedDeviceIds(deviceId)];
        const guardianPlaceholders = guardianIds.map(() => '?').join(',');
        // 374: Der Server liefert KEINEN Kind-Schlüssel mehr (kein Anker, kein
        // Schlüssel-Vorrat). Nur noch Verknüpfung (child_id), FSK und Konto-
        // Einstellungen. Den P-256-Schlüssel des Kindes lernt der Verwalter live,
        // sobald beide gleichzeitig online sind — der Verwalter beobachtet das Kind
        // (Familien-Kontakt), der Schlüssel reist self-zertifizierend im
        // Anwesenheits-Signal mit (learned-identity-keys, Client). War das Kind nie
        // gemeinsam online, wartet die Eltern→Kind-Verschlüsselung — konsistent mit
        // „irgendwann beide erreichbar".
        // 417: öffentliche AL-ID des Kindes mitliefern (LEFT JOIN al_id_registry,
        // kind='person'). So zeigt die Verwalter-Liste die Aregoland-ID statt der
        // internen Geräte-ID, solange (noch) kein Kind-Name vorliegt.
        const childRows = db.exec(
          `SELECT ua.device_id, ua.fsk_stufe, ua.nickname_self_edit,
                  ua.calls_enabled, ua.max_call_participants, reg.al_id
           FROM user_auth ua
           LEFT JOIN al_id_registry reg ON reg.device_id = ua.device_id AND reg.kind = 'person'
           WHERE ua.guardian_1 IN (${guardianPlaceholders}) OR ua.guardian_2 IN (${guardianPlaceholders})`,
          [...guardianIds, ...guardianIds]
        );
        const childDeviceIds = childRows.length ? childRows[0].values.map(r => r[0]) : [];
        // Aufgabe 503c: Mehrere Geräte DESSELBEN Kind-Menschen (gleicher Account-
        // Anker = eudi_hash) zu EINER Kind-Karte gruppieren — der Verwalter sah
        // bisher pro Gerät einen eigenen Eintrag mit gleichem Namen. Der Anker
        // verlässt den Server NICHT; als Gruppen-Schlüssel dient die child_id des
        // primären Geräts (bereits sichtbar). Geräte ohne Anker (Single-Device,
        // nie /identity/link) bleiben ihre eigene Gruppe — unverändertes Verhalten.
        const anchorByChild = new Map(); // child_id → eudi_hash | null
        for (const cid of childDeviceIds) anchorByChild.set(cid, findEudiHashForDeviceId(cid));
        const childSet = new Set(childDeviceIds);
        const repByHash = new Map(); // eudi_hash → Repräsentant-child_id
        for (const [, h] of anchorByChild) {
          if (!h || repByHash.has(h)) continue;
          // Geschwister-Geräte dieses Ankers, die zu DIESEM Verwalter gehören.
          const sibs = [...anchorByChild].filter(([, hh]) => hh === h).map(([id]) => id);
          // 717: Ältestes nicht-abgespaltenes Personen-Gerät bevorzugen (Liste ist
          // created_at-sortiert), sonst stabil die lexikografisch kleinste ID.
          const oldest = listLinkedIdentities(h).find(d => !d.is_separated && !d.is_storage_device && childSet.has(d.device_id));
          repByHash.set(h, oldest?.device_id ?? sibs.slice().sort()[0]);
        }
        const linked_children = childRows.length ? childRows[0].values.map(r => {
          const cid = r[0];
          const h = anchorByChild.get(cid);
          return {
            child_id: cid, fsk_stufe: r[1],
            // 987b: effektive Schalter — so zeigt die Verwalter-Liste bei einem
            // 12+-Kind nicht mehr den eingefrorenen alten Stand („Anrufe aus"),
            // sondern was wirklich gilt. Die Karte ist dort ohnehin nur noch Anzeige.
            ...effectiveChildSwitches(cid, r[2], r[3], r[4]),
            al_id: r[5] ?? null,
            // 503c: Gruppen-Schlüssel (child_id des primären Geräts). Gleicher Wert
            // = dasselbe Kind, mehrere Geräte. Ohne Anker = eigene Gruppe (= child_id).
            group_id: h ? (repByHash.get(h) ?? cid) : cid,
          };
        }) : [];

        payload.guardian_1 = guardian_1;
        payload.guardian_2 = guardian_2;
        payload.is_child = is_child;
        payload.linked_children = linked_children;
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(payload));
    } catch {
      res.writeHead(500); res.end();
    }
    return;
  }

  // ── POST /child-link — Kind mit Elternteil verknüpfen (in user_auth) ──────
  if (req.method === 'POST' && req.url === '/child-link') {
    try {
      const body = await readBody(req);
      const { child_id, parent_id, child_public_key_jwk, signature, timestamp } = JSON.parse(body);
      if (!child_id || !parent_id || !signature || !timestamp) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'child_id, parent_id, signature, timestamp erforderlich' }));
        return;
      }
      // 586k: Selbst-Verknüpfung ablehnen. Der Client (FamilyTab/OnboardingScreen,
      // parentId === childId) verhindert das schon, aber die Signatur über child_id
      // ist für child_id === parent_id selbst-signierbar — ein direkter API-Aufruf
      // könnte ein Gerät sonst zu seinem eigenen Verwalter machen (is_child:true,
      // self-parenting). Server spiegelt die Client-Invariante (defense in depth).
      if (child_id === parent_id) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'self_link', message: 'Ein Gerät kann nicht sein eigener Verwalter sein' }));
        return;
      }
      // Kryptografischer Nachweis, dass das KIND die Verknüpfung autorisiert hat
      // (es hat den QR des Verwalters gescannt und signiert mit seinem privaten
      // Schlüssel). Ohne diesen Nachweis könnte jeder, der eine fremde
      // Aregoland-ID kennt, sich blind als Verwalter eintragen und das Opfer
      // dabei auf FSK 0 herabstufen. Der Server glaubt den IDs NICHT mehr blind.
      const tsAge = Math.abs(Date.now() - new Date(timestamp).getTime());
      if (tsAge > 5 * 60 * 1000) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_expired' }));
        return;
      }
      const dataToVerify = child_id + 'child_link' + parent_id + timestamp;
      // 374: kein Server-Schlüssel mehr. Das Kind belegt die Verknüpfung über
      // seinen selbst-zertifizierenden Public-Key (Fingerabdruck == child_id, 96
      // Bit) oder — falls es gerade per WS online ist — über den live bewiesenen
      // Schlüssel. Ein mitgelieferter Key, der nicht zur child_id hasht, wird
      // gezielt mit key_id_mismatch abgewiesen. Beim QR-Scan-Flow (Kind scannt
      // Verwalter) liefert das Kind seinen Public-Key ohnehin mit.
      const childKeyErr = await suppliedKeyAnchorError(child_id, child_public_key_jwk);
      if (childKeyErr) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: childKeyErr, message: suppliedKeyAnchorMessage(childKeyErr) }));
        return;
      }
      const valid = await verifyIdentityOwnership(child_id, signature, dataToVerify, child_public_key_jwk);
      if (!valid) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature', message: 'Verknüpfung nicht vom Kind autorisiert' }));
        return;
      }
      // Aktuellen Verwalter-Status prüfen
      const existing = db.exec(`SELECT guardian_1, guardian_2 FROM user_auth WHERE device_id = ?`, [child_id]);
      if (!existing.length || !existing[0].values.length) {
        // Kind hat noch keinen user_auth Eintrag — anlegen
        const now = new Date().toISOString();
        db.run(`INSERT INTO user_auth (device_id, guardian_1, fsk_stufe, letzter_heartbeat) VALUES (?, ?, 0, ?)`, [child_id, parent_id, now]);
      } else {
        const [v1, v2] = existing[0].values[0];
        if (v1 === parent_id || v2 === parent_id) {
          // Bereits verknüpft
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, already_linked: true }));
          return;
        }
        if (v1 && v2) {
          res.writeHead(409, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'max_parents', message: 'Maximal 2 Elternteile pro Kind' }));
          return;
        }
        if (!v1) {
          db.run(`UPDATE user_auth SET guardian_1 = ?, fsk_stufe = 0 WHERE device_id = ?`, [parent_id, child_id]);
        } else {
          db.run(`UPDATE user_auth SET guardian_2 = ?, fsk_stufe = 0 WHERE device_id = ?`, [parent_id, child_id]);
        }
      }

      // Beide per WebSocket benachrichtigen
      const notifyParent = JSON.stringify({ type: 'child_linked', child_id, role: 'parent' });
      const notifyChild = JSON.stringify({ type: 'child_linked', parent_id, role: 'child' });

      // Aufgabe 79 (Sub b): an ALLE Geräte des Verwalter-Menschen pushen, nicht
      // nur an das verknüpfende — so erscheint das Kind auf dem zweiten Gerät sofort.
      pushToGuardianDevices(parent_id, notifyParent);

      const childSockets = onlineUsers.get(child_id);
      let childDelivered = false;
      if (childSockets) {
        for (const ws of childSockets) { if (ws.readyState === 1) { ws.send(notifyChild); childDelivered = true; } }
      }
      if (!childDelivered) wakeupTargetDevices(child_id); // 379a: kein Puffer, nur Weck-Ruf

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    } catch {
      res.writeHead(400); res.end();
    }
    return;
  }

  // ── POST /child-unlink — Verwalter löst die Verknüpfung zu einem Kind ───────
  // Aufgabe 417k: Gegenstück zu /child-link. Der Verwalter (und nur er) kann ein
  // verknüpftes Kind wieder aus seiner Familie entfernen. Nachweis wie bei
  // /child-settings/update: ECDSA-Signatur des Verwalters über
  // `<child_id>child_unlink<ts>`, geprüft gegen seinen Verzeichnis-Schlüssel.
  // Geleert wird ausschließlich der Slot, der zu DIESEM Verwalter(-Menschen)
  // gehört — der zweite Verwalter (falls vorhanden) bleibt unberührt.
  if (req.method === 'POST' && req.url === '/child-unlink') {
    try {
      const body = await readBody(req);
      const { child_id, guardian_id, signature, timestamp, guardian_public_key_jwk } = JSON.parse(body);
      if (!child_id || !guardian_id || !signature || !timestamp) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'child_id, guardian_id, signature, timestamp erforderlich' }));
        return;
      }
      const tsAge = Math.abs(Date.now() - new Date(timestamp).getTime());
      if (!Number.isFinite(tsAge) || tsAge > 5 * 60 * 1000) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_expired' }));
        return;
      }
      // 417r: Eigentümer-Nachweis wie bei /child-link — nicht nur über den live im
      // WS bewiesenen Schlüssel (verifyEcdsaSignature), sondern auch über den vom
      // Verwalter MITGELIEFERTEN selbst-zertifizierenden Public-Key. Sonst schlägt
      // das Lösen mit invalid_signature fehl, sobald der Verwalter-Schlüssel gerade
      // nicht in onlineIdentityKeys liegt (kein offener WS o.ä.) — genau der Fall,
      // den ein Konto-Neueinrichten NICHT behebt. Ein mitgelieferter Key muss zur
      // guardian_id hashen (96 Bit), sonst zählt er nicht.
      const valid = await verifyIdentityOwnership(
        guardian_id, signature, child_id + 'child_unlink' + timestamp, guardian_public_key_jwk
      );
      if (!valid) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      // Aufgabe 593a: Verwalter-Beziehung ändern ist eine kritische Aktion — das
      // ausführende Verwalter-Gerät muss EUDI-bestätigt sein.
      if (!isDeviceEudiVerified(guardian_id)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'device_not_verified', message: 'Gerät erst per EUDI bestätigen' }));
        return;
      }
      const rows = db.exec(`SELECT guardian_1, guardian_2 FROM user_auth WHERE device_id = ?`, [child_id]);
      if (!rows.length || !rows[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'child_not_found' }));
        return;
      }
      const [v1, v2] = rows[0].values[0];
      // Slot-genau matchen (geräteübergreifend über denselben EUDI-Menschen).
      const linked = getLinkedDeviceIds(guardian_id);
      const slot1Match = v1 != null && (v1 === guardian_id || linked.has(v1));
      const slot2Match = v2 != null && (v2 === guardian_id || linked.has(v2));
      if (!slot1Match && !slot2Match) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'not_guardian', message: 'Du bist kein Verwalter dieses Kindes' }));
        return;
      }
      if (slot1Match) db.run(`UPDATE user_auth SET guardian_1 = NULL WHERE device_id = ?`, [child_id]);
      if (slot2Match) db.run(`UPDATE user_auth SET guardian_2 = NULL WHERE device_id = ?`, [child_id]);

      // Rück-Sperre (441l): War das der LETZTE Verwalter, fällt das Kind-Konto
      // serverseitig auf FSK 0 zurück (stummer Zustand). Schließt das Schlupfloch
      // für den Fall, dass der child_unlinked-Push verpasst wurde — beim nächsten
      // /whoami liefert der Server die Stufe 0. AUSNAHME: eine eigenständige
      // EUDI-Bestätigung bleibt unberührt — sie hängt nicht am Verwalter (Tür A).
      //
      // 755: Kriterium ist die FSK-Stufe, NICHT mehr `eudi_hash IS NULL`. Seit ein
      // per Verwalter verknüpftes Kind fürs Gerät-Koppeln einen Konto-Anker
      // (eudi_hash) bekommt (ensureChildAccountAnchor), ist ein gesetzter Hash KEIN
      // Beleg mehr für eigenständige EUDI-Verbürgung. Der Verwalter setzt nur 0/6;
      // alles ab 12 kann nur aus echter EUDI-Hochstufung stammen → bleibt unberührt.
      // Verwalter-gesetztes 0/6 fällt beim letzten Verwalter auf 0 zurück.
      const remaining1 = slot1Match ? null : v1;
      const remaining2 = slot2Match ? null : v2;
      if (remaining1 == null && remaining2 == null) {
        db.run(`UPDATE user_auth SET fsk_stufe = 0 WHERE device_id = ? AND fsk_stufe < 12`, [child_id]);
      }

      // Beide Seiten benachrichtigen: alle Geräte des Verwalters (Liste auffrischen)
      // und das Kind selbst (es ist nicht länger an diesen Verwalter gebunden).
      pushToGuardianDevices(guardian_id, JSON.stringify({ type: 'child_unlinked', child_id }));
      const childNotify = JSON.stringify({ type: 'child_unlinked', parent_id: guardian_id });
      const childSockets = onlineUsers.get(child_id);
      let childDelivered = false;
      if (childSockets) {
        for (const ws of childSockets) { if (ws.readyState === 1) { ws.send(childNotify); childDelivered = true; } }
      }
      if (!childDelivered) wakeupTargetDevices(child_id);

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    } catch {
      res.writeHead(400); res.end();
    }
    return;
  }

  // ── POST /child-profile — Verwalter ändert Name des Kindes ──────────────────
  if (req.method === 'POST' && req.url === '/child-profile') {
    try {
      const body = await readBody(req);
      const { child_id, parent_id, firstName, lastName, nickname } = JSON.parse(body);
      if (!child_id || !parent_id) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'child_id und parent_id erforderlich' }));
        return;
      }
      // Prüfen ob parent_id tatsächlich Verwalter ist
      const rows = db.exec(`SELECT guardian_1, guardian_2 FROM user_auth WHERE device_id = ?`, [child_id]);
      if (!rows.length || !rows[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'child_not_found' }));
        return;
      }
      const [v1, v2] = rows[0].values[0];
      if (!isGuardianMatch(parent_id, v1, v2)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'not_guardian', message: 'Du bist kein Verwalter dieses Kindes' }));
        return;
      }
      // 987e (Aras 987d: „gilt für alles, insbesondere für 17-Jährige"): Ab FSK 12
      // ändert nur noch das Kind selbst sein Profil. Vorher hatte dieser Weg gar
      // kein Alters-Gate — ein Verwalter konnte den Namen eines 17-Jährigen
      // umschreiben. Wer eigenständig ist, heißt nicht, wie ein anderer es einträgt.
      // Der Haupt-Weg (E2E `child_profile_sync`) hat denselben Riegel auf dem
      // Kind-Gerät; dieser Endpunkt ist nur noch der Alt-Client-Rest (368j).
      if (isChildSelfDetermined(child_id)) {
        denyChildSelfDetermined(res, 'Ab FSK 12 ändert nur das Kind selbst sein Profil — kein Verwalter-Eingriff.');
        return;
      }
      // Aufgabe 368j (A3): Der Kind-Name wird NICHT mehr im Server-Klartext
      // (user_directory) abgelegt. Der dauerhafte Name läuft Ende-zu-Ende —
      // Device-Sync zwischen den eigenen Verwalter-Geräten (368i) und PWCv1 ans
      // Kind / den zweiten Verwalter (368h). Dieser Endpoint dient nur noch der
      // Live-Benachrichtigung des Kindes (transienter Relay, kein Speicher) und
      // bleibt für Alt-Clients erhalten; neue Clients rufen ihn nicht mehr auf.

      // Kind per WebSocket benachrichtigen
      const notify = JSON.stringify({ type: 'child_profile_updated', firstName, lastName, nickname });
      const childSockets = onlineUsers.get(child_id);
      let delivered = false;
      if (childSockets) {
        for (const ws of childSockets) { if (ws.readyState === 1) { ws.send(notify); delivered = true; } }
      }
      if (!delivered) wakeupTargetDevices(child_id); // 379a: kein Puffer, nur Weck-Ruf

      // Aufgabe 79 (Sub b): Profiländerung an die ANDEREN Geräte des Verwalters
      // spiegeln (child_id inklusive, das auslösende Gerät ausgenommen) — so
      // zeigt das zweite Gerät den neuen Namen ohne Reload.
      pushToGuardianDevices(
        parent_id,
        JSON.stringify({ type: 'child_profile_updated', child_id, firstName, lastName, nickname }),
        parent_id
      );

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    } catch {
      res.writeHead(400); res.end();
    }
    return;
  }

  // ── POST /child-settings/update — Verwalter ändert Kind-Einstellung (ECDSA) ─
  if (req.method === 'POST' && req.url === '/child-settings/update') {
    try {
      const body = await readBody(req);
      const { guardian_id, child_id, kategorie, aktion, payload_encrypted, fsk_level, signature, timestamp } = JSON.parse(body);
      if (!guardian_id || !child_id || !kategorie || !aktion || !signature || !timestamp) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'guardian_id, child_id, kategorie, aktion, signature, timestamp erforderlich' }));
        return;
      }
      // Timestamp-Validierung (max 5 Minuten alt)
      const tsAge = Math.abs(Date.now() - new Date(timestamp).getTime());
      if (tsAge > 5 * 60 * 1000) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_expired' }));
        return;
      }
      // ECDSA-Signaturverifikation
      const dataToVerify = child_id + kategorie + timestamp;
      const valid = await verifyEcdsaSignature(guardian_id, signature, dataToVerify);
      if (!valid) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      // Aufgabe 593a: Kind-Einstellungen ändern ist eine Verwalter-Aktion — das
      // ausführende Gerät muss EUDI-bestätigt sein.
      if (!isDeviceEudiVerified(guardian_id)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'device_not_verified', message: 'Gerät erst per EUDI bestätigen' }));
        return;
      }
      // Verwalter-Berechtigung prüfen
      const rows = db.exec(
        `SELECT guardian_1, guardian_2 FROM user_auth WHERE device_id = ?`,
        [child_id]
      );
      if (!rows.length || !rows[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'child_not_found' }));
        return;
      }
      const [v1, v2] = rows[0].values[0];
      if (!isGuardianMatch(guardian_id, v1, v2)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'not_guardian' }));
        return;
      }
      // 987 (Aras-Grundsatz aus 921): Ab FSK 12 hat KEINE Verwalter-Einstellung
      // mehr Wirkung — nicht mehr nur die Altersfreigabe (das war der Stand seit
      // 694), sondern jede der zehn Kategorien. Vorher wurden Welt und Links hier
      // angenommen und gespeichert, wirkten beim Kind aber nicht: ein Auftrag, der
      // ins Leere läuft, sieht für den Verwalter aus wie einer, der greift.
      // Deckungsgleich zum Kind-Client (applyGuardianSetting) und zum
      // ausgeblendeten Verwalter-UI (FamilyTab).
      //
      // 987b: Der frühere Riegel `guardian_settings_allowed` („Verwalter-
      // Einstellungen erlauben", ab FSK 16) ist damit ERSATZLOS weg — ab 12 wäre
      // er ohnehin immer aus, ein zweiter Schalter für dieselbe Aussage.
      if (isChildSelfDetermined(child_id)) {
        denyChildSelfDetermined(res, 'Ab FSK 12 bestimmt das Kind seine Einstellungen selbst — kein Verwalter-Eingriff.');
        return;
      }
      // FSK-Kategorie (Aufgabe 369): Der Verwalter darf FSK 0 oder 6 fürs Kind
      // setzen — OHNE EUDI. EUDI gibt es für Kinder noch nicht; 0 → 6 ist ein
      // kleiner, ungefährlicher Schritt. Höhere Stufen (12/16/18) bleiben
      // EUDI-pflichtig und laufen übers Kind selbst (/fsk/eudi-upgrade).
      //
      // Die Zielstufe kommt als Klartext-Feld `fsk_level`. Der eigentliche
      // FSK-Status wird beim Kind aus dem E2E-Payload übernommen
      // (applyGuardianSetting 'fsk'); der Server braucht die nackte Zahl nur,
      // um Verzeichnis-Band + Verwalter-Inbox-Routing aktuell zu halten.
      // Autorisiert ist der Aufruf durch die oben geprüfte Verwalter-Signatur.
      if (kategorie === 'fsk') {
        const targetFsk = Number(fsk_level);
        if (targetFsk !== 0 && targetFsk !== 6) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            error: 'fsk_level_invalid',
            message: 'Verwalter darf nur FSK 0 oder 6 setzen (12/16/18 über EUDI durchs Kind).',
          }));
          return;
        }
        // 694/987: Der Downgrade-Schutz „ab FSK 12 kein Verwalter-FSK-Auftrag"
        // steckt jetzt im allgemeinen `isChildSelfDetermined`-Riegel weiter oben —
        // er gilt für ALLE Kategorien, also erst recht für diese. Deckungsgleich
        // zur Kind-Client-Sperre (isGuardianFskLocked / isChildSelfDetermined) und
        // zum ausgeblendeten Verwalter-UI (FamilyTab).
        // Server-Wahrheit direkt setzen — hoch ODER runter, der Verwalter
        // entscheidet (nicht monoton wie die EUDI-Hochstufung). Kinder haben
        // keine EUDI-Geräte-Verknüpfung, daher ist die eigene user_auth-Zeile
        // die maßgebliche Stufe.
        db.run(`UPDATE user_auth SET fsk_stufe = ? WHERE device_id = ?`, [targetFsk, child_id]);
        // 524k: keine Verzeichnis-FSK-Kopie mehr (Single-Fact, user_auth ist die
        // Quelle). Kinder stehen ohnehin nicht im durchsuchbaren Verzeichnis.
        // Kein return — Audit + Zustellung (E2E-Payload ans Kind) laufen wie
        // bei jeder anderen Kategorie weiter.
      }
      // Rate Limiting
      const rateCheck = checkGuardianRateLimit(guardian_id, kategorie);
      if (!rateCheck.allowed) {
        res.writeHead(429, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: rateCheck.reason }));
        return;
      }
      // Audit-Log schreiben (nur Metadaten — CR-1)
      const now = new Date().toISOString();
      db.run(
        `INSERT INTO guardian_audit_log (guardian_id, child_id, aktion, kategorie, zeitstempel) VALUES (?, ?, ?, ?, ?)`,
        [guardian_id, child_id, aktion.slice(0, 100), kategorie.slice(0, 50), now]
      );
      const auditId = db.exec(`SELECT last_insert_rowid()`)[0].values[0][0];
      // Zustellung: WebSocket oder Sync-Queue
      let delivered = false;
      const notify = JSON.stringify({
        type: 'child_settings_update',
        guardian_id,
        child_id,
        kategorie,
        aktion,
        payload_encrypted: payload_encrypted ?? '',
      });
      const kindSockets = onlineUsers.get(child_id);
      if (kindSockets) {
        for (const ws of kindSockets) {
          if (ws.readyState === 1) { ws.send(notify); delivered = true; }
        }
      }
      // 483h: KEIN Server-Offline-Puffer mehr (guardian_settings_sync entfernt —
      // eiserne Regel „Server speichert nichts"). Ist das Kind offline, hält das
      // VERWALTER-Gerät die Einstellung lokal und stellt sie über den Inbox-Relay
      // (Hold-und-Pull, Weck-Ruf + Backoff + Kind-Pull) erneut zu, bis das Kind
      // quittiert. Der Server reicht den Online-Push nur durch (Relay) und hält
      // bei FSK zusätzlich den server-autoritativen Anker (oben, erlaubte Ausnahme).
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, audit_id: auditId, delivered }));
    } catch {
      res.writeHead(400); res.end();
    }
    return;
  }

  // ── POST /child-settings/account-anchor — Verwalter holt den Konto-Anker seines Kindes ──
  //
  // Ein Kind unter FSK 12 hat KEINE eigene EUDI-Identifikation — sein Konto-Anker
  // (`user_auth.eudi_hash`, Mock-Hash aus `ensureChildAccountAnchor`) lag bisher
  // ausschließlich auf dem Kind-Gerät. Setzt das Kind sein Handy zurück oder geht es
  // verloren, ist das Konto (AL-ID, FSK-Stufe, Verwalter-Verknüpfung) für IMMER
  // unerreichbar, obwohl die Server-Zeilen unverändert stehen. Genau das ist hier
  // gelöst: Der Verwalter — der bei einem Kind ohne EUDI die Vertrauens-Instanz IST
  // (er hat die Verknüpfung selbst hergestellt) — darf den Anker abrufen und damit
  // ein Ersatzgerät auf das BESTEHENDE Kind-Konto setzen.
  //
  // Grenzen (bewusst hart):
  //  * Nur ein echter Verwalter (`isGuardianMatch`, pro Mensch — 2.5.17), signiert
  //    über `<child_id>child_account_anchor<ts>` wie die übrigen /child-settings/*.
  //  * Nur bis FSK 11. Ab FSK 12 weist der Server ab (`child_self_verified`) — ab da
  //    bestimmt das Kind sein Alter selbst (694) und die Wiederherstellung läuft über
  //    seine EIGENE EUDI-Identifikation, nie über den Verwalter.
  //  * NUR die Identitäts-Hülle. Das Konto-Geheimnis (`account-secret.ts`) kennt der
  //    Server gar nicht und reist ausschließlich E2E bei der Geräte-Kopplung — der
  //    Verwalter kann mit dem Anker also KEINE Kind-Inhalte lesen (2.5.1: die App ist
  //    kein Kontroll-Werkzeug für Eltern). Ein damit angehängtes Gerät bleibt
  //    `eudi_verified=0` (2.7.10) und ist von Löschen/Trennen/Abspalten ausgeschlossen.
  //  * Kein Alters-Nachweis: der Mock-Anker eines Kindes ist nur Multi-Gerät-Treffpunkt
  //    (`method:'parent'`, FSK bleibt), daraus entsteht kein Kinderschutz-Loch.
  //
  // Kein `checkGuardianRateLimit`: der Aufrufer ist bereits per Geräte-Schlüssel als
  // Verwalter bewiesen (wer den hat, kann ohnehin Einstellungen setzen und die
  // Verknüpfung lösen) — ein geteiltes Stunden-Budget würde hier nur den Notfall
  // ausbremsen, für den der Endpunkt gebaut ist.
  if (req.method === 'POST' && req.url === '/child-settings/account-anchor') {
    try {
      const body = await readBody(req);
      const { guardian_id, child_id, signature, timestamp, guardian_public_key_jwk, proposed_anchor } = JSON.parse(body);
      if (!guardian_id || !child_id || !signature || !timestamp) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'guardian_id, child_id, signature, timestamp erforderlich' }));
        return;
      }
      const anchorTsAge = Math.abs(Date.now() - new Date(timestamp).getTime());
      if (!Number.isFinite(anchorTsAge) || anchorTsAge > 5 * 60 * 1000) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_expired' }));
        return;
      }
      // Eigentümer-Nachweis wie bei /child-unlink (417r): live bewiesener WS-Schlüssel
      // ODER mitgelieferter selbst-zertifizierender Public-Key. Ohne den zweiten Pfad
      // scheitert der Abruf, sobald der Verwalter gerade keinen offenen WS hat.
      const anchorValid = await verifyIdentityOwnership(
        guardian_id, signature, child_id + 'child_account_anchor' + timestamp, guardian_public_key_jwk
      );
      if (!anchorValid) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      // 593a: Ein Ersatzgerät fürs Kind aufzusetzen ist eine kritische Verwalter-
      // Aktion — das ausführende Verwalter-Gerät muss EUDI-bestätigt sein.
      if (!isDeviceEudiVerified(guardian_id)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'device_not_verified', message: 'Gerät erst per EUDI bestätigen' }));
        return;
      }
      const anchorRows = db.exec(
        `SELECT guardian_1, guardian_2, fsk_stufe, eudi_hash FROM user_auth WHERE device_id = ?`,
        [child_id]
      );
      if (!anchorRows.length || !anchorRows[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'child_not_found' }));
        return;
      }
      const [av1, av2, anchorFsk, storedAnchor] = anchorRows[0].values[0];
      if (!isGuardianMatch(guardian_id, av1, av2)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'not_guardian', message: 'Du bist kein Verwalter dieses Kindes' }));
        return;
      }
      if (Number(anchorFsk) >= 12) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          error: 'child_self_verified',
          message: 'Ab FSK 12 stellt das Kind sein Konto über die eigene EUDI-Identifikation wieder her — kein Verwalter-Zugriff.',
        }));
        return;
      }

      // Anker-Quelle: `eudi_identity_link` ist die moderne Wahrheit (dieselbe, aus der
      // /eudi/recover und die kontoweite AL-ID lesen), `user_auth.eudi_hash` der
      // Legacy-Spiegel. Beide prüfen — sonst würde ein über Tür C eingerichtetes
      // Kind-Konto fälschlich als „ankerlos" gelten und einen ZWEITEN Anker bekommen.
      let anchor = findEudiHashForDeviceId(child_id)
        ?? (typeof storedAnchor === 'string' && storedAnchor.trim() ? storedAnchor.trim() : null);
      let minted = false;
      if (!anchor) {
        // Alt-Bestand: Kinder, die vor `ensureChildAccountAnchor` (755) verknüpft
        // wurden — oder deren einmalige `/eudi/register`-Nachmeldung nie ankam —
        // tragen server-seitig gar keinen Anker. Ohne einen ist das Konto genauso
        // tot wie ohne diesen Endpunkt. Der Verwalter würfelt darum EINEN mit
        // (`proposed_anchor`, dieselbe Bauart wie `generateEudiHashCandidate`:
        // 32 Zufalls-Bytes als Hex); der Server setzt ihn STRIKT first-wins
        // (`WHERE eudi_hash IS NULL`) und nur, wenn er nirgends sonst vergeben ist.
        // Der Server erfindet nichts selbst — Anker-Material entsteht wie überall
        // auf dem Client.
        const proposed = typeof proposed_anchor === 'string' ? proposed_anchor.trim().toLowerCase() : '';
        if (!/^[0-9a-f]{64}$/.test(proposed)) {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'no_anchor', message: 'Für dieses Kind ist kein Konto-Anker hinterlegt.' }));
          return;
        }
        // Fremd-Vergabe ausschließen: Ein Anker, der schon zu einem anderen Konto
        // gehört, würde das Kind in dessen Geräte-Verbund ziehen (getLinkedDeviceIds
        // hängt am eudi_hash) — der Verwalter könnte sein EIGENES Konto unterschieben.
        const takenAuth = db.exec(
          `SELECT device_id FROM user_auth WHERE eudi_hash = ? AND device_id != ?`, [proposed, child_id]
        );
        const takenLink = db.exec(
          `SELECT device_id FROM eudi_identity_link WHERE eudi_hash = ? LIMIT 1`, [proposed]
        );
        if ((takenAuth.length && takenAuth[0].values.length) || (takenLink.length && takenLink[0].values.length)) {
          res.writeHead(409, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'anchor_conflict' }));
          return;
        }
        const nowAnchor = new Date().toISOString();
        db.run(`UPDATE user_auth SET eudi_hash = ? WHERE device_id = ? AND eudi_hash IS NULL`, [proposed, child_id]);
        // Re-Read entscheidet: parallel gesetzter Anker (das Kind-Gerät selbst,
        // zweiter Verwalter) gewinnt — nie überschreiben.
        const after = db.exec(`SELECT eudi_hash FROM user_auth WHERE device_id = ?`, [child_id]);
        anchor = after.length && after[0].values.length ? after[0].values[0][0] : null;
        if (!anchor) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'anchor_not_set' }));
          return;
        }
        minted = anchor === proposed;
        if (minted) {
          // Das ALTE Kind-Gerät unter den Anker spiegeln (wie /eudi/register es beim
          // Kind selbst täte). Zwei Gründe: /eudi/recover findet das Konto über
          // eudi_identity_link, und die kontoweite AL-ID (resolveAccountAlId) leitet
          // sich aus den verknüpften Geräten ab — ohne die Zeile zöge das Ersatzgerät
          // eine FRISCHE AL-ID und das Kind wäre für seine Kontakte ein Fremder.
          db.run(
            `INSERT INTO eudi_identity_link
               (eudi_hash, device_id, is_separated, device_name, created_at, last_seen_at, eudi_verified)
             VALUES (?, ?, 0, NULL, ?, ?, 0)`,
            [anchor, child_id, nowAnchor, nowAnchor]
          );
        }
      }

      // Audit (nur Metadaten): Der Abruf steht im Verwalter-Protokoll des Kindes
      // (GET /child-settings/audit/:child_id) — nichts passiert hier unsichtbar.
      db.run(
        `INSERT INTO guardian_audit_log (guardian_id, child_id, aktion, kategorie, zeitstempel) VALUES (?, ?, ?, ?, ?)`,
        [guardian_id, child_id, minted ? 'account_anchor_created' : 'account_anchor_read', 'konto', new Date().toISOString()]
      );

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: true,
        child_id,
        account_anchor: anchor,
        fsk_level: Number(anchorFsk) || 0,
        al_id: assignAlIdIfAbsent(child_id, 'person') ?? null,
        minted,
        // Die eingetragenen Verwalter-IDs. Das Ersatzgerät des Kindes übernimmt eine
        // server-gemeldete Verwalter-ID nur, wenn es sie OUT-OF-BAND bezeugt hat
        // (Anker-Satz, 834) — mangels Geschwister-Gerät kann es den Anker-Satz nicht
        // per Geräte-Abgleich lernen. Der Verwalter reicht ihn darum im E2E-Umschlag
        // mit; er sieht diese IDs ohnehin (er IST eine davon). `guardian_1` ist die
        // ID des Geräts, das damals verknüpft hat — nicht zwingend das Gerät, das
        // hier gerade fragt (Verwalter-Beziehung hängt am Menschen, 2.5.17).
        guardian_1: av1 ?? null,
        guardian_2: av2 ?? null,
      }));
    } catch {
      res.writeHead(400); res.end();
    }
    return;
  }

  // ── POST /child-settings/approve-contact — Verwalter genehmigt fremden Kontakt (1186e/4.9) ──
  // Verwalter-Inbox-Approve-Flow: Eltern sehen in FamilyTab eine fremde Anfrage an ihr
  // Kind, drücken „Annehmen" → signierter POST hierher → Server pusht den genehmigten
  // Kontakt live per WS ans Kind-Gerät (kein Puffer — ist das Kind offline, hält das
  // Verwalter-Gerät die Freigabe und stellt sie per Hold-und-Pull zu, 483h).
  // Kind speichert Kontakt + markiert
  // ihn als guardian-approved (`aregoland_guardian_approved`), wodurch der 4.9-Hardlock
  // ihn durchlässt. Ein "Reject" läuft rein lokal auf dem Eltern-Gerät (kein Endpoint
  // nötig — die Anfrage wird nur aus der Eltern-Inbox entfernt, das Kind hatte sie nie).
  if (req.method === 'POST' && req.url === '/child-settings/approve-contact') {
    try {
      const body = await readBody(req);
      const { parent_id, child_id, contact_device_id, display_name_encrypted, contact_public_key_jwk, parent_public_key_jwk, signature, timestamp } = JSON.parse(body);
      if (!parent_id || !child_id || !contact_device_id || !signature || !timestamp) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'parent_id, child_id, contact_device_id, signature, timestamp erforderlich' }));
        return;
      }
      // Timestamp-Validierung (max 5 Min alt)
      const tsAge = Math.abs(Date.now() - new Date(timestamp).getTime());
      if (tsAge > 5 * 60 * 1000) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_expired' }));
        return;
      }
      // ECDSA-Signaturverifikation des Verwalters. Der verschlüsselte Anzeigename
      // hängt mit im signierten String (gleiche Reihenfolge wie Client + Kind:
      // child + Art + contact + Zeit + Ciphertext) — er ist damit an genau diese
      // Freigabe gebunden und nicht mehr gegen einen Blob aus einer anderen
      // Freigabe austauschbar. Der leere Ciphertext ('') zählt mit.
      const dataToVerify = child_id + 'approve_contact' + contact_device_id + timestamp + (display_name_encrypted ?? '');
      const valid = await verifyEcdsaSignature(parent_id, signature, dataToVerify);
      if (!valid) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      // Aufgabe 593a: Kontakt-Freigabe ist eine Verwalter-Aktion — das ausführende
      // Gerät muss EUDI-bestätigt sein.
      if (!isDeviceEudiVerified(parent_id)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'device_not_verified', message: 'Gerät erst per EUDI bestätigen' }));
        return;
      }
      // Verwalter-Berechtigung prüfen — parent_id muss guardian_1 oder guardian_2 des Kindes sein
      const rows = db.exec(
        `SELECT guardian_1, guardian_2 FROM user_auth WHERE device_id = ?`,
        [child_id]
      );
      if (!rows.length || !rows[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'child_not_found' }));
        return;
      }
      const [v1, v2] = rows[0].values[0];
      if (!isGuardianMatch(parent_id, v1, v2)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'not_guardian' }));
        return;
      }
      // 987a (Aras' Regel, 4 Menschen 4.26): Ab FSK 12 entscheidet das Kind selbst
      // über seine Kontakte. Gebaut war davon bisher NUR eine Ansichts-Sperre (die
      // Verwalter-Oberfläche blendete „Kontakte freigeben" ab 12 aus) — hier und
      // auf dem Kind-Gerät wurde das Alter nie geprüft, eine trotzdem abgeschickte
      // Freigabe kam durch und wurde übernommen. Eine versteckte Regel ist keine
      // Regel (Lehre aus 863).
      if (isChildSelfDetermined(child_id)) {
        denyChildSelfDetermined(res, 'Ab FSK 12 entscheidet das Kind selbst über seine Kontakte — keine Verwalter-Freigabe.');
        return;
      }
      // Rate Limiting (gemeinsamer Topf mit anderen Verwalter-Aktionen)
      const rateCheck = checkGuardianRateLimit(parent_id, 'contact_approval');
      if (!rateCheck.allowed) {
        res.writeHead(429, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: rateCheck.reason }));
        return;
      }
      // Audit-Log — 368g (Weg A): nur ART + DATUM, KEIN welcher-Kontakt. Die
      // contact_device_id darf nicht in den Server-Verlauf, sonst hielte der
      // Server die Verknüpfung Kind<->konkreter-Kontakt. Der ausführliche
      // Verlauf ("Kontakt Lena freigegeben") lebt lokal beim Verwalter-Gerät.
      const now = new Date().toISOString();
      db.run(
        `INSERT INTO guardian_audit_log (guardian_id, child_id, aktion, kategorie, zeitstempel) VALUES (?, ?, ?, ?, ?)`,
        [parent_id, child_id, 'approve_contact', 'contact_approval', now]
      );
      const auditId = db.exec(`SELECT last_insert_rowid()`)[0].values[0][0];
      // Zustellung ans Kind: nur Live-WS (kein Server-Puffer, 483h).
      // 297: Die Verwalter-Signatur (parent_id + signature + timestamp) wird ans
      // Kind-Gerät durchgereicht. Das Kind prüft sie gegen den Public-Key seines
      // Verwalters, bevor es den Kontakt als genehmigt markiert — der offene
      // Inbox-WS-Relay authentifiziert den Absender nicht, also ist die
      // Signatur die einzige Echtheitsgarantie am Kind-Gerät. dataToVerify am
      // Kind = child_id + 'approve_contact' + contact_device_id + timestamp
      //        + display_name_encrypted.
      //
      // 368c: Der Anzeigename des Kontakts ist Klartext-Inhalt, der den Server
      // nichts angeht — er läuft nur als PWCv1-Ciphertext
      // (`display_name_encrypted`, vom Verwalter gegen den Identitäts-Key des
      // Kindes verschlüsselt). Der Server speichert/leitet nur den Ciphertext.
      // Ein Klartext-Feld `contact_display_name` gibt es NICHT mehr — weder
      // gesendet noch durchgereicht: es wäre von der Signatur nicht gedeckt, der
      // Server könnte den Namen also frei setzen. contact_device_id und der
      // Public-Key bleiben Klartext — reine Metadaten fürs Funktionieren
      // (Signatur deckt die contact_device_id ab, der Server kennt den Key
      // ohnehin aus dem Verzeichnis).
      // 467: Verwalter-Public-Key (self-zertifizierend gegen parent_id) ans Kind
      // durchreichen. Das Kind kennt den Verwalter oft nicht als Kontakt; ohne
      // diesen Schlüssel scheiterte die Signaturprüfung still und der Kontakt kam
      // nie an. Der Server reicht ihn nur durch (reine Metadaten, die Echtheit
      // rechnet das Kind selbst nach: Fingerabdruck des Keys == parent_id).
      const notify = JSON.stringify({
        type: 'child_contact_approved',
        parent_id,
        child_id,
        contact_device_id,
        display_name_encrypted: display_name_encrypted ?? '',
        contact_public_key_jwk: contact_public_key_jwk ?? null,
        parent_public_key_jwk: parent_public_key_jwk ?? null,
        signature,
        timestamp,
      });
      let delivered = false;
      const kindSockets = onlineUsers.get(child_id);
      if (kindSockets) {
        for (const ws of kindSockets) {
          if (ws.readyState === 1) { ws.send(notify); delivered = true; }
        }
      }
      // 483h: KEIN Server-Offline-Puffer mehr für die Kontakt-Freigabe. Ist das
      // Kind offline, hält das VERWALTER-Gerät die Freigabe lokal (guardian-delivery-
      // outbox) und stellt sie über den Inbox-Relay (Hold-und-Pull) erneut zu, bis
      // das Kind quittiert.
      // 550a: KEIN Anruf-Erlaubnis-Schein mehr ans Anrufer-Gerät. Das Anruf-Gate
      // liegt allein auf dem Empfänger (Kontaktliste). Der Server reicht nur noch
      // die Kontakt-Freigabe (child_contact_approved) ans Kind durch — kein Schein,
      // kein Zustellpuffer.
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, audit_id: auditId, delivered }));
    } catch {
      res.writeHead(400); res.end();
    }
    return;
  }

  // 454cx: POST /child-settings/revoke-contact entfernt (Aras 454cu). Der Server
  // hält/merkt/sperrt nichts über Widerrufe mehr. Der Kontakt-Entzug wirkt jetzt
  // rein client-gehalten: das Verwalter-Gerät hält den signierten Widerruf, solange
  // nötig, und stellt ihn dem Kind beim Online-Gehen zu (Hold-und-Pull, siehe
  // contact-grants.ts notifyContactRevoked / flushPendingContactRevokes). 550a:
  // Einen ablaufenden Schein als Backstop gibt es nicht mehr — das Anruf-Gate
  // liegt allein auf dem Empfänger-Gerät (Kontaktliste).

  // ── POST /child-settings/approve-calendar-subscription — Verwalter gibt Kalender-Abo frei (154q) ──
  // FSK-<12-Kind hat in FamilyTab einen Abo-Wunsch gestellt; Verwalter drückt
  // „Annehmen" → signierter POST hierher → Server pusht die Freigabe live per WS ans
  // Kind-Gerät (kein Puffer — offline trägt die Hold-und-Pull-Outbox des Verwalter-
  // Geräts, 483h). Das Kind verifiziert die Signatur und legt
  // dann das anonyme Abo an (`applyApprovedCalendarSubscription`). Spiegelt
  // /child-settings/approve-contact. „Ablehnen" läuft rein lokal auf dem
  // Verwalter-Gerät (kein Endpoint — die Anfrage wird nur aus der Inbox entfernt).
  if (req.method === 'POST' && req.url === '/child-settings/approve-calendar-subscription') {
    try {
      const body = await readBody(req);
      const { parent_id, child_id, space_id, space_name_encrypted, parent_public_key_jwk, signature, timestamp } = JSON.parse(body);
      if (!parent_id || !child_id || !space_id || !signature || !timestamp) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'parent_id, child_id, space_id, signature, timestamp erforderlich' }));
        return;
      }
      // Timestamp-Validierung (max 5 Min alt)
      const tsAge = Math.abs(Date.now() - new Date(timestamp).getTime());
      if (tsAge > 5 * 60 * 1000) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_expired' }));
        return;
      }
      // ECDSA-Signaturverifikation des Verwalters. Der verschlüsselte Raum-Name
      // hängt mit im signierten String (gleiche Reihenfolge wie Client + Kind:
      // child + Art + space + Zeit + Ciphertext) — nicht mehr austauschbar.
      // Der leere Ciphertext ('') zählt mit.
      const dataToVerify = child_id + 'approve_calendar_sub' + space_id + timestamp + (space_name_encrypted ?? '');
      const valid = await verifyEcdsaSignature(parent_id, signature, dataToVerify);
      if (!valid) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      // Verwalter-Berechtigung prüfen — parent_id muss guardian_1 oder guardian_2 des Kindes sein
      const rows = db.exec(
        `SELECT guardian_1, guardian_2 FROM user_auth WHERE device_id = ?`,
        [child_id]
      );
      if (!rows.length || !rows[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'child_not_found' }));
        return;
      }
      const [v1, v2] = rows[0].values[0];
      if (!isGuardianMatch(parent_id, v1, v2)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'not_guardian' }));
        return;
      }
      // 987g: Ab FSK 12 entscheidet das Kind selbst, wer seinen Kalender abonnieren
      // darf — der Verwalter gibt nichts mehr frei. Gleiche Stelle im Ablauf und
      // gleiche Bauform wie die Kontakt-Freigabe oben (dieselbe Regel, derselbe
      // Riegel). Der Abo-Wunsch-Weg über die Verwalter-Inbox ist ohnehin nur für
      // Kinder unter 12 gebaut (154q).
      if (isChildSelfDetermined(child_id)) {
        denyChildSelfDetermined(res, 'Ab FSK 12 entscheidet das Kind selbst über seine Kalender — keine Verwalter-Freigabe.');
        return;
      }
      // Rate Limiting (gemeinsamer Topf mit anderen Verwalter-Aktionen)
      const rateCheck = checkGuardianRateLimit(parent_id, 'calendar_sub_approval');
      if (!rateCheck.allowed) {
        res.writeHead(429, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: rateCheck.reason }));
        return;
      }
      // Audit-Log — 368g (Weg A): nur ART + DATUM, KEIN welcher-Raum. Die
      // space_id darf nicht in den Server-Verlauf, sonst hielte der Server die
      // Verknüpfung Kind<->konkreter-Raum. Der ausführliche Verlauf
      // ("Raum X abonniert") lebt lokal beim Verwalter-Gerät.
      const now = new Date().toISOString();
      db.run(
        `INSERT INTO guardian_audit_log (guardian_id, child_id, aktion, kategorie, zeitstempel) VALUES (?, ?, ?, ?, ?)`,
        [parent_id, child_id, 'approve_calendar_sub', 'calendar_sub_approval', now]
      );
      const auditId = db.exec(`SELECT last_insert_rowid()`)[0].values[0][0];
      // Zustellung ans Kind: nur Live-WS (kein Server-Puffer, 483h). Die Verwalter-Signatur
      // (parent_id + signature + timestamp) wird durchgereicht; das Kind prüft sie
      // gegen den Public-Key seines Verwalters, bevor es das Abo anlegt.
      // dataToVerify am Kind = child_id + 'approve_calendar_sub' + space_id
      //                        + timestamp + space_name_encrypted.
      // 368c: Der Raum-Name ist Klartext-Inhalt, der den Server nichts angeht —
      // er läuft nur als PWCv1-Ciphertext (`space_name_encrypted`, vom Verwalter
      // gegen den Identitäts-Key des Kindes verschlüsselt). Der Server
      // speichert/leitet nur den Ciphertext. Ein Klartext-Feld `space_name` gibt
      // es NICHT mehr — weder gesendet noch durchgereicht (von der Signatur nicht
      // gedeckt). space_id bleibt Klartext — reine Metadaten (Signatur deckt sie ab).
      // 467: Verwalter-Public-Key (self-zertifizierend gegen parent_id) ans Kind
      // durchreichen — wie bei approve-contact, damit die Signaturprüfung auch
      // dann gelingt, wenn das Kind den Verwalter nicht als Kontakt kennt.
      const notify = JSON.stringify({
        type: 'child_calendar_sub_approved',
        parent_id,
        child_id,
        space_id,
        space_name_encrypted: space_name_encrypted ?? '',
        parent_public_key_jwk: parent_public_key_jwk ?? null,
        signature,
        timestamp,
      });
      let delivered = false;
      const kindSockets = onlineUsers.get(child_id);
      if (kindSockets) {
        for (const ws of kindSockets) {
          if (ws.readyState === 1) { ws.send(notify); delivered = true; }
        }
      }
      // 483h: KEIN Server-Offline-Puffer mehr für die Kalender-Freigabe. Ist das
      // Kind offline, hält das VERWALTER-Gerät die Freigabe lokal (guardian-delivery-
      // outbox) und stellt sie über den Inbox-Relay (Hold-und-Pull) erneut zu, bis
      // das Kind quittiert.
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, audit_id: auditId, delivered }));
    } catch {
      res.writeHead(400); res.end();
    }
    return;
  }

  // ── GET /child-settings/audit/:child_id — Audit-Log abrufen ─────────────────
  const auditMatch = req.method === 'GET' && req.url?.match(/^\/child-settings\/audit\/([^?]+)/);
  if (auditMatch) {
    try {
      const kindId = decodeURIComponent(auditMatch[1]);
      const url = new URL(req.url, `http://localhost:${PORT}`);
      const requesterId = url.searchParams.get('requester_id');
      const sig = url.searchParams.get('signature');
      const ts = url.searchParams.get('timestamp');
      if (!requesterId || !sig || !ts) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'requester_id, signature, timestamp erforderlich' }));
        return;
      }
      // ECDSA-Signaturverifikation
      const valid = await verifyEcdsaSignature(requesterId, sig, kindId + 'audit' + ts);
      if (!valid) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      // Zugriffsprüfung: Verwalter des Kindes ODER Kind selbst (ab FSK 12)
      const rows = db.exec(
        `SELECT guardian_1, guardian_2, fsk_stufe FROM user_auth WHERE device_id = ?`,
        [kindId]
      );
      if (!rows.length || !rows[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'child_not_found' }));
        return;
      }
      const [v1, v2, fsk] = rows[0].values[0];
      const isVerwalter = isGuardianMatch(requesterId, v1, v2);
      const isSelf = requesterId === kindId && fsk >= 12;
      if (!isVerwalter && !isSelf) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'access_denied' }));
        return;
      }
      // Audit-Log abfragen
      const auditRows = db.exec(
        `SELECT id, guardian_id, aktion, kategorie, zeitstempel FROM guardian_audit_log WHERE child_id = ? ORDER BY zeitstempel DESC LIMIT 200`,
        [kindId]
      );
      const audits = auditRows.length ? auditRows[0].values.map(r => ({
        id: r[0], guardian_id: r[1], aktion: r[2], kategorie: r[3], zeitstempel: r[4],
      })) : [];
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ audits }));
    } catch {
      res.writeHead(500); res.end();
    }
    return;
  }

  // 987b: POST /child-settings/self-determination ENTFERNT (mit dem Schalter
  // „Verwalter-Einstellungen erlauben", ab FSK 16). Er war ein zweiter Schalter für
  // dieselbe Aussage: ab FSK 12 wirkt ohnehin keine Verwalter-Einstellung mehr
  // (isChildSelfDetermined), er wäre also immer aus gewesen. An seiner Stelle steht
  // jetzt der Weg, der wirklich fehlte — das Kind entfernt einen Verwalter selbst.

  // ── POST /child-settings/remove-guardian — Kind entfernt einen Verwalter (ab FSK 12) ──
  //
  // 987h (Aras 987k): „Wenn ein Kind kein Bock auf Elternteil hat, kann er ihn
  // entfernen." Eine Verwalter-Verknüpfung kann ab Altersfreigabe 12 JEDE Seite
  // beenden: der Verwalter über /child-unlink (in jedem Alter, dort steht bewusst
  // KEIN Alters-Riegel) und das Kind hier. Ohne Zustimmung der Gegenseite.
  //
  // Grenzen:
  //  * Nur ab FSK 12 (kontoweit). Darunter ist das Kind nicht eigenständig — dort
  //    bleibt das Lösen allein beim Verwalter.
  //  * Nur der Kontoinhaber selbst, nachgewiesen über seinen Identitäts-Schlüssel
  //    (live per WS bewiesen ODER selbst-zertifizierend mitgeliefert — Kinder stehen
  //    NIE im Verzeichnis, ohne diesen zweiten Pfad ginge es meist gar nicht).
  //  * Geleert wird nur der Slot des GENANNTEN Verwalters (slot-genau, geräte-
  //    übergreifend über denselben Menschen) — ein zweiter Verwalter bleibt.
  //
  // Auch der LETZTE Verwalter darf gehen (Aras 987l): das Kind-Konto bleibt bestehen
  // und läuft mit seinen Einstellungen weiter. Die Rück-Sperre auf FSK 0 aus
  // /child-unlink (441l) greift hier nicht — sie gilt nur unter FSK 12, und wer hier
  // ankommt, steht per Definition darüber. Das Konto ist von Grund auf sicher
  // eingestellt, nicht durch den Verwalter.
  if (req.method === 'POST' && req.url === '/child-settings/remove-guardian') {
    try {
      const body = await readBody(req);
      const { child_id, guardian_id, signature, timestamp, public_key_jwk } = JSON.parse(body);
      if (!child_id || !guardian_id || !signature || !timestamp) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'child_id, guardian_id, signature, timestamp erforderlich' }));
        return;
      }
      const rgTsAge = Math.abs(Date.now() - new Date(timestamp).getTime());
      if (!Number.isFinite(rgTsAge) || rgTsAge > 5 * 60 * 1000) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_expired' }));
        return;
      }
      // Der zu entfernende Verwalter hängt IM signierten String — sonst ließe sich
      // ein abgefangener Aufruf innerhalb des 5-Minuten-Fensters auf den ANDEREN
      // Verwalter ummünzen (gleiche Härtung wie childSwitchesSignedValues, 986).
      const rgData = child_id + 'remove_guardian' + guardian_id + timestamp;
      // Ein mitgelieferter Key muss zur Kind-ID hashen (96 Bit), sonst zählt er
      // nicht — gezielter Fehlercode wie bei /fsk/eudi-upgrade.
      const rgKeyErr = await suppliedKeyAnchorError(child_id, public_key_jwk);
      if (rgKeyErr) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: rgKeyErr, message: suppliedKeyAnchorMessage(rgKeyErr) }));
        return;
      }
      if (!await verifyIdentityOwnership(child_id, signature, rgData, public_key_jwk)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature', message: 'Nicht vom Kontoinhaber autorisiert' }));
        return;
      }
      const rgRows = db.exec(`SELECT guardian_1, guardian_2 FROM user_auth WHERE device_id = ?`, [child_id]);
      if (!rgRows.length || !rgRows[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'child_not_found' }));
        return;
      }
      if (!isChildSelfDetermined(child_id)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          error: 'fsk_zu_niedrig',
          message: 'Einen Verwalter selbst entfernen geht ab Altersfreigabe 12.',
        }));
        return;
      }
      const [rgV1, rgV2] = rgRows[0].values[0];
      // Slot-genau matchen wie in /child-unlink: derselbe Mensch kann mit mehreren
      // Geräten im Slot stehen, das Kind kennt aber nur eine ID davon.
      const rgLinked = getLinkedDeviceIds(guardian_id);
      const rgSlot1 = rgV1 != null && (rgV1 === guardian_id || rgLinked.has(rgV1));
      const rgSlot2 = rgV2 != null && (rgV2 === guardian_id || rgLinked.has(rgV2));
      if (!rgSlot1 && !rgSlot2) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'not_guardian', message: 'Dieser Mensch ist kein Verwalter dieses Kontos' }));
        return;
      }
      if (rgSlot1) db.run(`UPDATE user_auth SET guardian_1 = NULL WHERE device_id = ?`, [child_id]);
      if (rgSlot2) db.run(`UPDATE user_auth SET guardian_2 = NULL WHERE device_id = ?`, [child_id]);
      // Audit-Log: Art + Datum, kein Inhalt (368g). Handelnder ist das Kind selbst.
      db.run(
        `INSERT INTO guardian_audit_log (guardian_id, child_id, aktion, kategorie, zeitstempel) VALUES (?, ?, ?, ?, ?)`,
        [child_id, child_id, 'removed_by_child', 'guardian_link', new Date().toISOString()]
      );
      // Beide Seiten benachrichtigen — dieselben Nachrichten wie /child-unlink,
      // damit die vorhandenen Handler (handleChildUnlinked) ohne Sonderfall greifen:
      // alle Geräte des Ex-Verwalters verlieren das Kind aus ihrer Liste, die
      // anderen Geräte des Kindes entfernen den Verwalter lokal.
      pushToGuardianDevices(guardian_id, JSON.stringify({ type: 'child_unlinked', child_id }));
      const rgChildNotify = JSON.stringify({ type: 'child_unlinked', parent_id: guardian_id });
      const rgChildSockets = onlineUsers.get(child_id);
      let rgDelivered = false;
      if (rgChildSockets) {
        for (const ws of rgChildSockets) { if (ws.readyState === 1) { ws.send(rgChildNotify); rgDelivered = true; } }
      }
      if (!rgDelivered) wakeupTargetDevices(child_id);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    } catch {
      res.writeHead(400); res.end();
    }
    return;
  }

  // 483h: GET /child-settings/pending/:child_id ENTFERNT. Es war die Abhol-Seite
  // des Server-Offline-Puffers (guardian_settings_sync) und verstieß gegen die
  // eiserne Regel „Server speichert nichts". Verpasste Verwalter→Kind-Zustellungen
  // holt das Kind jetzt rein P2P nach (child_pull_guardian_settings → der Verwalter
  // stellt seine lokal gehaltene Outbox erneut zu, guardian-delivery-outbox.ts).

  // ── GET /child-settings/export/:child_id — DSGVO Art. 20 Export ─────────────
  const exportMatch = req.method === 'GET' && req.url?.match(/^\/child-settings\/export\/([^?]+)/);
  if (exportMatch) {
    try {
      const kindId = decodeURIComponent(exportMatch[1]);
      const url = new URL(req.url, `http://localhost:${PORT}`);
      const requesterId = url.searchParams.get('requester_id');
      const sig = url.searchParams.get('signature');
      const ts = url.searchParams.get('timestamp');
      if (!requesterId || !sig || !ts) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'requester_id, signature, timestamp erforderlich' }));
        return;
      }
      // ECDSA-Signaturverifikation
      const valid = await verifyEcdsaSignature(requesterId, sig, kindId + 'export' + ts);
      if (!valid) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      // Zugriffsprüfung: Verwalter des Kindes ODER Kind selbst (ab FSK 12)
      const rows = db.exec(
        `SELECT fsk_stufe, guardian_1, guardian_2 FROM user_auth WHERE device_id = ?`,
        [kindId]
      );
      if (!rows.length || !rows[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'child_not_found' }));
        return;
      }
      const [fsk, v1, v2] = rows[0].values[0];
      // 987f (Aras 987d): Ab FSK 12 lädt nur noch das Kind SELBST seine Daten
      // herunter. Vorher hatte der Export gar kein Alters-Gate — ein Verwalter
      // konnte die Daten eines 17-Jährigen ziehen. Das Auskunftsrecht wandert
      // damit nicht weg, es wechselt den Inhaber: der Eigen-Weg (`isSelf`, unten)
      // existiert schon und ist im Kind-Konto unter Wolke → „Deine Daten"
      // erreichbar (gdpr-export.ts holt diesen Verlauf mit).
      const selfDetermined = isChildSelfDetermined(kindId);
      const isVerwalter = !selfDetermined && isGuardianMatch(requesterId, v1, v2);
      const isSelf = requesterId === kindId && fsk >= SELF_DETERMINATION_FSK;
      if (!isVerwalter && !isSelf) {
        if (selfDetermined && isGuardianMatch(requesterId, v1, v2)) {
          denyChildSelfDetermined(res, 'Ab FSK 12 lädt nur das Kind selbst seine Daten herunter.');
          return;
        }
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'access_denied' }));
        return;
      }
      // Audit-Log für Export loggen
      const now = new Date().toISOString();
      db.run(
        `INSERT INTO guardian_audit_log (guardian_id, child_id, aktion, kategorie, zeitstempel) VALUES (?, ?, ?, ?, ?)`,
        [requesterId, kindId, 'art20_export', 'export', now]
      );
      // Export-Daten zusammenstellen
      const guardianRelations = [];
      if (v1) guardianRelations.push({ guardian_id: v1, rolle: 'guardian_1' });
      if (v2) guardianRelations.push({ guardian_id: v2, rolle: 'guardian_2' });
      // Audit-Log
      const auditRows = db.exec(
        `SELECT id, guardian_id, aktion, kategorie, zeitstempel FROM guardian_audit_log WHERE child_id = ? ORDER BY zeitstempel DESC`,
        [kindId]
      );
      const auditLog = auditRows.length ? auditRows[0].values.map(r => ({
        id: r[0], guardian_id: r[1], aktion: r[2], kategorie: r[3], zeitstempel: r[4],
      })) : [];
      // 483h: pending_sync entfällt aus dem Export — der Server hält keinen
      // Verwalter→Kind-Puffer mehr (guardian_settings_sync ausgebaut).
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        export: {
          child_id: kindId,
          export_zeitstempel: now,
          guardian_relations: guardianRelations,
          // 987b: `einstellungen_erlaubt` (guardian_settings_allowed) entfällt —
          // der Schalter „Verwalter-Einstellungen erlauben" gibt es nicht mehr,
          // ab FSK 12 ist ohnehin nichts mehr erlaubt.
          fsk_stufe: fsk,
          audit_log: auditLog,
        },
      }));
    } catch {
      res.writeHead(500); res.end();
    }
    return;
  }

  // ── GET /account/export/:device_id — DSGVO Art. 15 + 20 Eigen-Export ────────
  // Befund 535f: Der Server hält zu jedem Gerät personenbezogene Konto-/Geräte-
  // Metadaten (user_auth: FSK/Verwalter/Backup-Ort, eudi_identity_link: Geräte-
  // Anker/Name, push_tokens: Token, reminder_schedule: Fälligkeiten), die im rein
  // lokalen Client-Export (gdpr-export.ts) fehlten. Dieser Endpunkt gibt dem
  // Inhaber GENAU die server-seitig zu SEINEM Gerät gespeicherten Zeilen heraus —
  // authentifiziert über die eigene Signatur (requester == device). Inhalte
  // (Nachrichten/Profile/Termine) liegen nie am Server (eiserne Regel); die
  // exportiert der Client lokal. SELECT * je Tabelle, damit der Export vollständig
  // bleibt und Spalten-Änderungen (z.B. 535l: quiet_windows/tz_offset raus)
  // automatisch mitziehen, ohne dass diese Stelle nachgepflegt werden muss.
  const accountExportMatch = req.method === 'GET' && req.url?.match(/^\/account\/export\/([^?]+)/);
  if (accountExportMatch) {
    try {
      const deviceId = decodeURIComponent(accountExportMatch[1]);
      const url = new URL(req.url, `http://localhost:${PORT}`);
      const requesterId = url.searchParams.get('requester_id');
      const sig = url.searchParams.get('signature');
      const ts = url.searchParams.get('timestamp');
      if (!requesterId || !sig || !ts) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'requester_id, signature, timestamp erforderlich' }));
        return;
      }
      // Eigen-Export: nur das eigene Konto — requester muss das Ziel-Gerät sein.
      if (requesterId !== deviceId) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'access_denied' }));
        return;
      }
      // Signatur über <deviceId>account_export<ts>. Akzeptiert den live im WS
      // bewiesenen Schlüssel ODER einen mitgelieferten, selbst-zertifizierenden
      // Public-Key (pubkey) — analog Verzeichnis-Suche, damit der Export auch
      // ohne offene WS-Verbindung funktioniert.
      let pubkeyJwk = null;
      const pubkeyRaw = url.searchParams.get('pubkey');
      if (pubkeyRaw) { try { pubkeyJwk = JSON.parse(pubkeyRaw); } catch { pubkeyJwk = null; } }
      const valid = await verifyIdentityOwnership(requesterId, sig, deviceId + 'account_export' + ts, pubkeyJwk);
      if (!valid) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      // Generische Zeilen-Serialisierung: alle zum Gerät gehörenden Zeilen je
      // Tabelle als Objekt-Liste — robust gegen Spalten-Änderungen.
      const rowsToObjects = (sql) => {
        const r = db.exec(sql, [deviceId]);
        if (!r.length) return [];
        const cols = r[0].columns;
        return r[0].values.map((row) => {
          const o = {};
          for (let i = 0; i < cols.length; i++) o[cols[i]] = row[i];
          return o;
        });
      };
      const userAuth = rowsToObjects(`SELECT * FROM user_auth WHERE device_id = ?`);
      const eudiLinks = rowsToObjects(`SELECT * FROM eudi_identity_link WHERE device_id = ?`);
      const pushTokens = rowsToObjects(`SELECT * FROM push_tokens WHERE device_id = ?`);
      const reminders = rowsToObjects(`SELECT * FROM reminder_schedule WHERE device_id = ?`);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        export: {
          device_id: deviceId,
          export_zeitstempel: new Date().toISOString(),
          hinweis: 'Server-seitig zu deinem Gerät gespeicherte Konto- und Geräte-Daten. Inhalte (Nachrichten, Profile, Termine) liegen NICHT auf dem Server — die exportierst du über „Deine Daten" in der App.',
          user_auth: userAuth[0] || null,
          eudi_identity_link: eudiLinks,
          push_tokens: pushTokens,
          reminder_schedule: reminders,
        },
      }));
    } catch {
      res.writeHead(500); res.end();
    }
    return;
  }

  // ── DELETE /child-settings/data/:child_id — DSGVO Art. 17 Löschung ohne Vorbehalt ──
  const deleteDataMatch = req.method === 'DELETE' && req.url?.match(/^\/child-settings\/data\/([^?]+)/);
  if (deleteDataMatch) {
    try {
      const kindId = decodeURIComponent(deleteDataMatch[1]);
      const body = await readBody(req);
      const { requester_id, signature, timestamp } = JSON.parse(body);
      if (!requester_id || !signature || !timestamp) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'requester_id, signature, timestamp erforderlich' }));
        return;
      }
      // ECDSA-Signaturverifikation
      const valid = await verifyEcdsaSignature(requester_id, signature, kindId + 'delete' + timestamp);
      if (!valid) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      // Zugriffsprüfung: Verwalter des Kindes ODER Kind selbst (ab FSK 12)
      const rows = db.exec(
        `SELECT fsk_stufe, guardian_1, guardian_2 FROM user_auth WHERE device_id = ?`,
        [kindId]
      );
      if (!rows.length || !rows[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'child_not_found' }));
        return;
      }
      const [fsk, v1, v2] = rows[0].values[0];
      const isVerwalter = isGuardianMatch(requester_id, v1, v2);
      const isSelf = requester_id === kindId && fsk >= 12;
      if (!isVerwalter && !isSelf) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'access_denied' }));
        return;
      }
      // Art. 17: Ohne Vorbehalt löschen — keine Aufbewahrungspflicht.
      // 483h: guardian_settings_sync ist ausgebaut — es gibt keinen Server-Puffer
      // mehr zu löschen (die gehaltene Outbox liegt rein lokal beim Verwalter).
      db.run(`DELETE FROM guardian_audit_log WHERE child_id = ?`, [kindId]);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, deleted: { audit_log: true } }));
    } catch {
      res.writeHead(400); res.end();
    }
    return;
  }

  // ── GET /child-settings/:child_id — Kind-Einstellungen abrufen ─────────────
  // Aufgabe 285: Sensible Kind-Daten (Klarname, Verwalter-Beziehung, FSK-Stufe)
  // nur an authentifizierte Berechtigte herausgeben. Signatur über
  // `<targetId>child_settings<ts>`, geprüft gegen den Verzeichnis-Schlüssel des
  // Anfragenden (analog 79/280/281). Pfad strikt einsegmentig matchen (über
  // URL.pathname, ohne Query), damit die /audit-, /pending-, /export-Unterrouten
  // hier nicht greifen.
  const childSettingsGetUrl = req.method === 'GET'
    ? new URL(req.url, `http://${req.headers.host}`)
    : null;
  const childSettingsGet = childSettingsGetUrl?.pathname.match(/^\/child-settings\/([^/]+)$/);
  if (childSettingsGet) {
    try {
      const childId = decodeURIComponent(childSettingsGet[1]);
      const requesterId = childSettingsGetUrl.searchParams.get('requester_id');
      const sig = childSettingsGetUrl.searchParams.get('signature');
      const ts = childSettingsGetUrl.searchParams.get('timestamp');
      if (!requesterId || !sig || !ts) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'requester_id, signature, timestamp erforderlich' }));
        return;
      }
      // ECDSA-Signaturverifikation des Anfragenden
      const valid = await verifyEcdsaSignature(requesterId, sig, childId + 'child_settings' + ts);
      if (!valid) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const rows = db.exec(`SELECT fsk_stufe, nickname_self_edit, guardian_1, guardian_2, calls_enabled, max_call_participants FROM user_auth WHERE device_id = ?`, [childId]);
      if (!rows.length || !rows[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'not_found' }));
        return;
      }
      const [fsk_stufe, nickname_self_edit, v1, v2, calls_enabled, max_call_participants] = rows[0].values[0];
      // Zugriffsprüfung: Inhaber selbst, Verwalter des Ziels, ODER ein Kind,
      // dessen Verwalter das Ziel ist (FamilyTab zeigt dem Kind den
      // Verwalter-Namen — Ziel ist dann ein Verwalter des Anfragenden).
      const isSelf = requesterId === childId;
      const isVerwalter = isGuardianMatch(requesterId, v1, v2);
      let isTargetMyVerwalter = false;
      if (!isSelf && !isVerwalter) {
        const reqRows = db.exec(`SELECT guardian_1, guardian_2 FROM user_auth WHERE device_id = ?`, [requesterId]);
        if (reqRows.length && reqRows[0].values.length) {
          const [rg1, rg2] = reqRows[0].values[0];
          isTargetMyVerwalter = isGuardianMatch(childId, rg1, rg2);
        }
      }
      if (!isSelf && !isVerwalter && !isTargetMyVerwalter) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'access_denied' }));
        return;
      }
      // Aufgabe 368j (A3): Ist das ZIEL ein Kind (guardian_1/2 gesetzt), gibt der
      // Server keinen Namen mehr heraus — er hält ihn nicht mehr im Klartext. Der
      // Verwalter bezieht den Kind-Namen aus Device-Sync (368i) bzw. der PWCv1-
      // Zustellung (368h). Nur wenn das Ziel ein Erwachsener ist (Fall (c): ein
      // Kind fragt den Namen SEINES Verwalters ab, oder ein Erwachsener fragt sich
      // selbst), kommt der Name weiterhin aus dem user_directory.
      const targetIsChild = !!(v1 || v2);
      let dir = ['', '', '', ''];
      if (!targetIsChild) {
        const dirRows = db.exec(`SELECT first_name, last_name, nickname, display_name FROM user_directory WHERE device_id = ?`, [childId]);
        dir = dirRows.length && dirRows[0].values.length ? dirRows[0].values[0] : ['', '', '', ''];
      }
      // Datensparsamkeit (285): Fall (c) — der Anfragende ist ein Kind, das nur
      // den Namen seines Verwalters anzeigt. Dann ausschließlich die Namensfelder
      // herausgeben, keine FSK-/guardian-/Anruf-Felder. Inhaber und Verwalter
      // erhalten weiterhin den vollen Satz (für ein Kind-Ziel ohne Namensfelder).
      if (isTargetMyVerwalter) {
        // 417k: öffentliche AL-ID des Verwalters mitliefern. So zeigt die Kind-
        // Sicht „Meine Verwalter" die Aregoland-ID („AL-…") statt der internen
        // Geräte-ID, solange (noch) kein Verzeichnis-Name vorliegt.
        const guardianAlId = assignAlIdIfAbsent(childId, 'person');
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          firstName: dir[0] ?? '', lastName: dir[1] ?? '', displayName: dir[3] ?? '',
          al_id: guardianAlId ?? null,
        }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        fsk_stufe,
        // 987b: effektive Werte — ab FSK 12 die Voreinstellung des eigenständigen
        // Kontos, nicht der eingefrorene Verwalter-Stand. `guardian_settings_allowed`
        // entfällt (der Schalter „Verwalter-Einstellungen erlauben" ist weg).
        ...effectiveChildSwitches(childId, nickname_self_edit, calls_enabled, max_call_participants),
        guardian_1: v1, guardian_2: v2,
        // Namensfelder nur für ein Erwachsenen-Ziel; für ein Kind bleiben sie leer
        // (Server-blind, 368j). Der Client fällt dann auf Device-Sync/PWCv1 zurück.
        firstName: dir[0] ?? '', lastName: dir[1] ?? '', nickname: dir[2] ?? '', displayName: dir[3] ?? '',
      }));
    } catch {
      res.writeHead(500); res.end();
    }
    return;
  }

  // ── POST /child-settings — Verwalter setzt Kind-Einstellungen ──────────────
  //
  // 986: ECDSA-signiert wie jeder andere Verwalter-Endpunkt am Kind-Konto.
  // Vorher genügte hier der nackte ID-Vergleich (`isGuardianMatch` über die im
  // Body BEHAUPTETE `parent_id`) — kein Nachweis, dass der Absender dieser
  // Verwalter auch IST. Geräte-IDs sind keine Geheimnisse (sie reisen bei jeder
  // Kontakt-Anfrage mit), also konnte jeder, der eine Kind-ID und die ID eines
  // ihrer Verwalter kannte, dem Kind das Anrufen abschalten (`calls_enabled`
  // gated Weck-Ruf und Haus-Beitritt).
  //
  // Geprüft wird jetzt dasselbe wie bei /child-settings/update: frischer
  // Zeitstempel, Verwalter-Signatur gegen den live (WS-Login) bewiesenen
  // Identitäts-Schlüssel, EUDI-bestätigtes Verwalter-Gerät (593a) — und ERST
  // DANN die Verwalter-Relation. Die gesetzten Werte hängen im signierten
  // String (`childSwitchesSignedValues`), ein Aufruf lässt sich also nicht auf
  // einen anderen Schalter ummünzen. KEIN Übergangs-Modus: ein unsignierter
  // Aufruf wird hart abgewiesen (400), nicht „erst mal noch angenommen".
  if (req.method === 'POST' && req.url === '/child-settings') {
    try {
      const body = await readBody(req);
      const { child_id, parent_id, nickname_self_edit, calls_enabled, max_call_participants, signature, timestamp } = JSON.parse(body);
      if (!child_id || !parent_id || !signature || !timestamp) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'child_id, parent_id, signature, timestamp erforderlich' }));
        return;
      }
      // Timestamp-Validierung (max 5 Minuten alt) — Replay-Fenster.
      const switchTsAge = Math.abs(Date.now() - new Date(timestamp).getTime());
      if (!Number.isFinite(switchTsAge) || switchTsAge > 5 * 60 * 1000) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_expired' }));
        return;
      }
      // ECDSA-Signaturverifikation des Verwalters — über Kind-ID, Art des
      // Aufrufs, die gesetzten Werte und den Zeitstempel.
      const switchesToVerify = child_id + 'child_settings'
        + childSwitchesSignedValues(nickname_self_edit, calls_enabled, max_call_participants)
        + timestamp;
      if (!await verifyEcdsaSignature(parent_id, signature, switchesToVerify)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      // 593a: Kind-Schalter setzen ist eine Verwalter-Aktion — das ausführende
      // Gerät muss EUDI-bestätigt sein (gleiches Tor wie /child-settings/update).
      if (!isDeviceEudiVerified(parent_id)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'device_not_verified', message: 'Gerät erst per EUDI bestätigen' }));
        return;
      }
      // Verwalter-Check
      const rows = db.exec(`SELECT guardian_1, guardian_2 FROM user_auth WHERE device_id = ?`, [child_id]);
      if (!rows.length || !rows[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'child_not_found' }));
        return;
      }
      const [v1, v2] = rows[0].values[0];
      if (!isGuardianMatch(parent_id, v1, v2)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'not_guardian' }));
        return;
      }
      // 987: Ab FSK 12 sind auch diese drei Schalter Sache des Kindes — Anrufen,
      // Teilnehmer-Obergrenze und „Spitzname selbst ändern". Der frühere Riegel
      // stand erst bei 16 und nur für den Spitznamen; „Anrufen ganz abschalten"
      // (der Hebel, der am spürbarsten ins Leben eingreift) lief bis 15 durch.
      // Die Durchsetzungs-Stellen (Weck-Ruf, Haus-Beitritt) ignorieren ab 12
      // zusätzlich einen ALT gesetzten Wert, damit keine Sperre stehen bleibt.
      if (isChildSelfDetermined(child_id)) {
        denyChildSelfDetermined(res, 'Ab FSK 12 bestimmt das Kind diese Schalter selbst — kein Verwalter-Eingriff.');
        return;
      }
      if (nickname_self_edit !== undefined) {
        db.run(`UPDATE user_auth SET nickname_self_edit = ? WHERE device_id = ?`, [nickname_self_edit ? 1 : 0, child_id]);
      }
      if (calls_enabled !== undefined) {
        db.run(`UPDATE user_auth SET calls_enabled = ? WHERE device_id = ?`, [calls_enabled ? 1 : 0, child_id]);
      }
      if (max_call_participants !== undefined) {
        // Verwalter-Cap kann zwischen 2 und dem globalen Mesh-Cap (Aufgabe 25)
        // liegen — größer wäre wirkungslos, weil der Server beim Join ohnehin
        // mit dem globalen Cap gated.
        const val = Math.max(2, Math.min(MAX_SPACE_CALL_PARTICIPANTS, parseInt(max_call_participants) || 2));
        db.run(`UPDATE user_auth SET max_call_participants = ? WHERE device_id = ?`, [val, child_id]);
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    } catch {
      res.writeHead(400); res.end();
    }
    return;
  }

  // ── POST /fsk/eudi-upgrade — Kind verifiziert Alter via EUDI Wallet ────────
  if (req.method === 'POST' && req.url === '/fsk/eudi-upgrade') {
    try {
      const body = await readBody(req);
      const { device_id, verified_age, signature, timestamp, public_key_jwk } = JSON.parse(body);
      if (!device_id || !verified_age || typeof verified_age !== 'number') {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'device_id und verified_age (Zahl) erforderlich' }));
        return;
      }
      // Kryptografischer Nachweis, dass der KONTOINHABER selbst hochstuft.
      // Ohne diesen Nachweis konnte jeder, der eine fremde Aregoland-ID kennt,
      // die FSK-Stufe auf 18 setzen und damit (früher) die Eltern-Aufsicht
      // abwerfen. Der Server glaubt der ID nicht mehr blind — gleiche Mechanik
      // wie /child-link (Aufgabe 281): Signatur gegen den Verzeichnis-Schlüssel
      // ODER, falls keiner existiert (Kinder stehen nie im Verzeichnis), gegen
      // den mitgelieferten Public-Key, der zur Aregoland-ID hashen muss.
      if (!signature || !timestamp) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'signature und timestamp erforderlich' }));
        return;
      }
      const tsAge = Math.abs(Date.now() - new Date(timestamp).getTime());
      if (tsAge > 5 * 60 * 1000) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_expired' }));
        return;
      }
      const dataToVerify = device_id + 'eudi_upgrade' + verified_age + timestamp;
      // 374: Der Server hält keinen Schlüssel mehr auf Vorrat. Geprüft wird gegen
      // den live (WS-Login) bewiesenen Identitäts-Schlüssel ODER — ohne offene
      // Verbindung — gegen den mitgelieferten selbst-zertifizierenden Public-Key
      // (Fingerabdruck == ID, 96 Bit). Ein mitgelieferter Key, der nicht zur ID
      // hasht, wird gezielt mit key_id_mismatch abgewiesen.
      const upgradeKeyErr = await suppliedKeyAnchorError(device_id, public_key_jwk);
      if (upgradeKeyErr) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: upgradeKeyErr, message: suppliedKeyAnchorMessage(upgradeKeyErr) }));
        return;
      }
      const sigValid = await verifyIdentityOwnership(device_id, signature, dataToVerify, public_key_jwk);
      if (!sigValid) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature', message: 'Hochstufung nicht vom Kontoinhaber autorisiert' }));
        return;
      }
      // FSK-Stufe aus Alter berechnen
      let newFsk = 6;
      if (verified_age >= 18) newFsk = 18;
      else if (verified_age >= 16) newFsk = 16;
      else if (verified_age >= 12) newFsk = 12;

      // Nur hochstufen, nicht runterstufen
      const rows = db.exec(`SELECT fsk_stufe, guardian_1, guardian_2 FROM user_auth WHERE device_id = ?`, [device_id]);
      if (!rows.length || !rows[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'not_found' }));
        return;
      }
      const [currentFsk, v1, v2] = rows[0].values[0];
      if (newFsk <= currentFsk) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, changed: false, fsk_stufe: currentFsk, message: 'Bereits auf dieser oder höherer Stufe' }));
        return;
      }

      // FSK hochstufen
      db.run(`UPDATE user_auth SET fsk_stufe = ? WHERE device_id = ?`, [newFsk, device_id]);
      // 524k: keine Verzeichnis-FSK-Kopie mehr — die Band-Suche liest die FSK live
      // per JOIN aus user_auth, das hier gerade gehoben wird (Single-Fact).
      // Aufgabe 36: FSK ist kontoweit — Hochstufung auf alle verknüpften Geräte
      // verteilen (DB-Zeilen anheben + Live-Push an gerade online Geräte).
      const eudiHashForFskSync = findEudiHashForDeviceId(device_id);
      if (eudiHashForFskSync) propagateFskToAccount(eudiHashForFskSync, newFsk, device_id);
      // Ab FSK 16: nickname_self_edit wird irrelevant, aber setzen wir auf 1
      if (newFsk >= 16) {
        db.run(`UPDATE user_auth SET nickname_self_edit = 1 WHERE device_id = ?`, [device_id]);
      }

      const guardians = [v1, v2].filter(Boolean);

      // ── FSK 18: automatische, sofortige Loslösung vom Verwalter ─────────
      // Aras-Vorgabe (Aufgabe 555c): Mit FSK 18 ist man volljährig und tritt
      // AUTOMATISCH und SOFORT aus der Verwalter-Aufsicht aus — kein eigener
      // bewusster Flow, keine Eltern-Quittung. Sobald sich ein Konto als
      // FSK 18 bestätigt, kappt der Server die Verknüpfung (guardian_1/2 =
      // NULL); danach können Verwalter keine Einstellungen mehr ändern, keine
      // Audit-Logs einsehen, keine Kontakte verwalten. Sicherheits-Anker ist
      // das EUDI-verbürgte Alter (zum Live-Gang); in der Testphase ist FSK
      // freie Selbstauskunft — gewollt und, wie alles, frei testbar.
      const detaching = newFsk >= 18 && guardians.length > 0;
      if (detaching) {
        // Die Verknüpfung lebt pro Geräte-Zeile (jedes verknüpfte Konto-Gerät
        // trägt guardian_1/2). Auf ALLEN nicht-abgespaltenen Geräten des
        // Kontos lösen, damit kein Zweitgerät in der Aufsicht hängenbleibt.
        const detachIds = new Set([device_id]);
        if (eudiHashForFskSync) {
          const linkedRows = db.exec(
            `SELECT device_id FROM eudi_identity_link WHERE eudi_hash = ? AND is_separated = 0`,
            [eudiHashForFskSync]
          );
          if (linkedRows.length && linkedRows[0].values.length) {
            for (const r of linkedRows[0].values) detachIds.add(r[0]);
          }
        }
        for (const id of detachIds) {
          db.run(
            `UPDATE user_auth SET guardian_1 = NULL, guardian_2 = NULL, nickname_self_edit = 1 WHERE device_id = ?`,
            [id]
          );
        }

        // Eigene Geräte: child_detached → lokale Verwalter-Daten löschen, Konto
        // wird eigenständig (handleChildDetached, isMe-Zweig). Nur an die gerade
        // online verknüpften Geräte (kein Server-Puffer, eiserne Regel); das
        // anfragende Gerät ist online und übernimmt sofort.
        const selfNotify = JSON.stringify({ type: 'child_detached', child_id: device_id, new_fsk: newFsk });
        for (const id of detachIds) {
          const sockets = onlineUsers.get(id);
          if (sockets) {
            for (const ws of sockets) { if (ws.readyState === 1) { try { ws.send(selfNotify); } catch {} } }
          }
        }

        // Verwalter benachrichtigen: Kind ist eigenständig (entfernt das Profil).
        for (const parentId of guardians) {
          const notify = JSON.stringify({ type: 'child_detached', child_id: device_id, new_fsk: newFsk });
          const parentSockets = onlineUsers.get(parentId);
          let delivered = false;
          if (parentSockets) {
            for (const ws of parentSockets) { if (ws.readyState === 1) { ws.send(notify); delivered = true; } }
          }
          if (!delivered) wakeupTargetDevices(parentId); // 379a: kein Puffer, nur Weck-Ruf
        }
      } else {
        // Normale FSK-Hochstufung ohne Loslösung: Verwalter über die Stufe
        // informieren (bei FSK 18 ohne Verwalter gibt es nichts zu lösen).
        for (const parentId of guardians) {
          const notify = JSON.stringify({ type: 'child_fsk_upgraded', child_id: device_id, new_fsk: newFsk });
          const parentSockets = onlineUsers.get(parentId);
          let delivered = false;
          if (parentSockets) {
            for (const ws of parentSockets) { if (ws.readyState === 1) { ws.send(notify); delivered = true; } }
          }
          if (!delivered) wakeupTargetDevices(parentId); // 379a: kein Puffer, nur Weck-Ruf
        }
      }


      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, changed: true, fsk_stufe: newFsk, detached: detaching }));
    } catch {
      res.writeHead(400); res.end();
    }
    return;
  }

  // ── POST /attestation/challenge — kurzlebige Nonce für Android-Key-Attestation
  // (Aufgabe 589e). Inhaltsfrei: gibt nur eine Zufalls-Nonce aus (nur RAM, TTL
  // 10 Min, einmal verwendbar). Der Client backt sie bei der Schlüssel-Erzeugung
  // in die AndroidKeyStore-Attestation ein; /eudi/register bzw. /identity/link
  // verbrauchen sie bei der Voll-Chain-Verifikation (Replay-Schutz). Kein Auth
  // nötig — die Nonce ist wertlos ohne echte Hardware, die sie signiert einbettet.
  if (req.method === 'POST' && req.url === '/attestation/challenge') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ challenge: issueAttestationChallenge() }));
    return;
  }

  // ── POST /eudi/register — EUDI-Hash mit Arego-ID verknüpfen (ARE-305) ──────
  // Sub e Phase 2 (1074a): optional `attestation` + `key_material` für die
  // erste Geräte-Verknüpfung (sonst kennt der Server bei WebAuthn-Registrierungen
  // bis zum nächsten /identity/link kein Hardware-Material). 589e: Android schickt
  // `attestation_chain` (Voll-Chain) und wird kryptografisch verifiziert.
  if (req.method === 'POST' && req.url === '/eudi/register') {
    try {
      const body = await readBody(req);
      const { device_id, eudi_hash, attestation, attestation_chain, key_material, hardware_security_level, signature, timestamp, public_key_jwk } = JSON.parse(body);
      if (!device_id || !eudi_hash) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'device_id und eudi_hash erforderlich' }));
        return;
      }
      // 1137a: getombstonete IDs nicht resurrecten — Client soll Auto-Reset machen.
      if (isDeviceIdTombstoned(device_id)) {
        res.writeHead(410, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'account_deleted' }));
        return;
      }
      const normalized = eudi_hash.trim();
      // Aufgabe 289: Eigentümer-Nachweis. Ohne ihn konnte JEDER, der eine fremde
      // Aregoland-ID kennt, einen EUDI-Hash-Eintrag für diese ID setzen/überschreiben
      // → fremde ID an den eigenen EUDI-Hash binden. Gleiche Mechanik wie
      // /child-link (281), /fsk/eudi-upgrade (284) und /directory (282): Signatur
      // über `<id>eudi_register<hash><ts>`, geprüft gegen den Verzeichnis-Schlüssel
      // ODER — wenn keiner existiert — gegen den mitgelieferten Public-Key, dessen
      // Fingerabdruck die ID ergeben muss (selbst-zertifizierend). Der Hash ist in
      // den signierten Daten gebunden, damit eine Signatur nicht auf einen anderen
      // Hash umgehängt werden kann.
      if (!signature || !timestamp) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'auth_required', message: 'signature und timestamp erforderlich' }));
        return;
      }
      const regTsAge = Math.abs(Date.now() - new Date(timestamp).getTime());
      if (!Number.isFinite(regTsAge) || regTsAge > 5 * 60 * 1000) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_expired' }));
        return;
      }
      const regDataToVerify = device_id + 'eudi_register' + normalized + timestamp;
      // 374: kein Server-Schlüssel mehr — gegen den live bewiesenen ODER den
      // mitgelieferten selbst-zertifizierenden Public-Key prüfen.
      const regKeyErr = await suppliedKeyAnchorError(device_id, public_key_jwk);
      if (regKeyErr) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: regKeyErr, message: suppliedKeyAnchorMessage(regKeyErr) }));
        return;
      }
      const regValid = await verifyIdentityOwnership(device_id, signature, regDataToVerify, public_key_jwk);
      if (!regValid) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature', message: 'EUDI-Registrierung nicht vom Inhaber autorisiert' }));
        return;
      }

      // Prüfen ob dieser Hash bereits einem anderen Nutzer zugeordnet ist
      const existing = db.exec(
        `SELECT device_id FROM user_auth WHERE eudi_hash = ? AND device_id != ?`,
        [normalized, device_id]
      );
      if (existing.length && existing[0].values.length) {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'eudi_hash_conflict', existing_device_id: existing[0].values[0][0] }));
        return;
      }

      // Hash speichern (user_auth Eintrag muss existieren)
      const now = new Date().toISOString();
      const rows = db.exec(`SELECT device_id FROM user_auth WHERE device_id = ?`, [device_id]);
      if (!rows.length || !rows[0].values.length) {
        // Nutzer hat noch keinen user_auth Eintrag — anlegen
        db.run(
          `INSERT INTO user_auth (device_id, eudi_hash, letzter_heartbeat) VALUES (?, ?, ?)`,
          [device_id, normalized, now]
        );
      } else {
        db.run(`UPDATE user_auth SET eudi_hash = ? WHERE device_id = ?`, [normalized, device_id]);
      }
      // Spiegeln in eudi_identity_link — Erst-Registrierung ist primär, nicht abgespalten.
      // Eiserne Regel (589e): den rohen Attestation-Blob NICHT mehr speichern — nur
      // das Prüf-Ergebnis (attestation_verified + hardware_security_level) bleibt.
      const keyMaterialValue = ['software', 'hardware-webauthn', 'hardware-android'].includes(key_material)
        ? key_material : null;
      let attestationVerified = 0;
      let securityLevelValue = normalizeHardwareSecurityLevel(hardware_security_level);
      if (keyMaterialValue === 'hardware-android' && Array.isArray(attestation_chain) && attestation_chain.length) {
        // 589e: Voll-Chain-Verifikation gegen Google-Root + Challenge + Mindest-Level.
        // Gate: public_key_jwk muss device_id verankern (Fingerabdruck) — sonst könnte
        // eine fremde (echte) Attestation an eine fremde device_id gehängt werden.
        // Der Verifier prüft zusätzlich, dass der attestierte Schlüssel == public_key_jwk.
        const anchorErr = public_key_jwk ? await suppliedKeyAnchorError(device_id, public_key_jwk) : 'no_key';
        if (!anchorErr) {
          const v = await verifyAndroidAttestationForRegistration(attestation_chain, public_key_jwk);
          attestationVerified = v.verified;
          if (v.verified && v.securityLevel) securityLevelValue = v.securityLevel; // verifiziertes Level hat Vorrang
        }
      } else if (typeof attestation === 'string' && attestation.length > 0 && keyMaterialValue) {
        // WebAuthn: NICHT als „verifiziert" zählen (1011m). Der Format-Check sagt
        // nur „sieht aus wie CBOR mit Map-Header" — das erfüllt jeder Client, der
        // 32 beliebige Bytes schickt. Ein `attestation_verified = 1` daraus wäre
        // eine Behauptung im Gewand eines Beweises. Nur eine echte Ketten-
        // Verifikation (Android, oben) darf das Flag setzen.
        // Der Format-Check bleibt als Eingangs-Plausibilität stehen; sein
        // Ergebnis entscheidet nur, ob wir den Wert überhaupt annehmen.
        validateAttestationFormat(keyMaterialValue, attestation);
      }
      const hasAttestationInput = attestationVerified === 1 || keyMaterialValue || securityLevelValue;
      const linkExists = db.exec(
        `SELECT 1 FROM eudi_identity_link WHERE eudi_hash = ? AND device_id = ?`,
        [normalized, device_id]
      );
      if (!linkExists.length || !linkExists[0].values.length) {
        // 717: Kein Primär-Flag mehr — relevant ist nur noch „ist das das ERSTE
        // Personen-Gerät unter diesem Hash?" (Gründungsgerät).
        const existingPerson = db.exec(
          `SELECT 1 FROM eudi_identity_link
           WHERE eudi_hash = ? AND is_separated = 0 AND is_storage_device = 0 LIMIT 1`,
          [normalized]
        );
        const isFounder = !(existingPerson.length && existingPerson[0].values.length);
        // Aufgabe 1138: neuer EUDI-Hash → Lifetime-Counter +1 (nur beim ersten Auftauchen).
        if (isFounder) bumpLifetimeCounter('eudi_hashes_total_linked', 1);
        // Aufgabe 593a: das Gründungsgerät, das den EUDI-Hash hier selbst
        // (signiert) setzt, gilt als EUDI-bestätigt; ein per /eudi/register
        // nachgemeldetes Sekundärgerät startet unbestätigt.
        const eudiVerified = isFounder ? 1 : 0;
        db.run(
          `INSERT INTO eudi_identity_link
             (eudi_hash, device_id, is_separated, device_name, created_at, last_seen_at, attestation, key_material, attestation_verified, hardware_security_level, eudi_verified)
           VALUES (?, ?, 0, NULL, ?, ?, NULL, ?, ?, ?, ?)`,
          [normalized, device_id, now, now, keyMaterialValue, attestationVerified, securityLevelValue, eudiVerified]
        );
      } else if (hasAttestationInput) {
        // Existierende Zeile updaten falls jetzt erstmals Material/Prüf-Ergebnis/Level vorliegt.
        // attestation_verified nur auf 1 hochziehen (eine spätere unverifizierte Meldung
        // soll ein bereits verifiziertes Gerät nicht zurückstufen).
        db.run(
          `UPDATE eudi_identity_link SET
             key_material = COALESCE(?, key_material),
             attestation_verified = CASE WHEN ? = 1 THEN 1 ELSE attestation_verified END,
             hardware_security_level = COALESCE(?, hardware_security_level),
             last_seen_at = ?
           WHERE eudi_hash = ? AND device_id = ?`,
          [keyMaterialValue, attestationVerified, securityLevelValue, now, normalized, device_id]
        );
      } else {
        touchIdentityLastSeen(normalized, device_id);
      }

      // Aufgabe 1212: Hash-Spur löschen — User ist mit neuer ID zurück, der
      // „du hattest hier mal eine ID"-Hinweis hat seinen Zweck erfüllt.
      try { db.run(`DELETE FROM deleted_eudi_traces WHERE eudi_hash = ?`, [normalized]); } catch {}

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    } catch {
      res.writeHead(400); res.end();
    }
    return;
  }

  // ── POST /eudi/recover — Konto via EUDI-Hash wiederherstellen ─────────────
  // Antwort enthält bei mehreren verknüpften Geräten die volle Liste, damit der
  // Client „Dieses Gerät hinzufügen" vs. „Bestehendes Gerät ablösen" anbieten kann.
  // Der frühere Konflikt-Stub (1067) wurde mit dem Multi-Device-Modell ersetzt.
  //
  // 662 (Code-Notiz, Aras-Entscheidung): Dieser Endpoint ist heute OHNE Anmeldung
  // abfragbar — der Hash-Besitz ist der einzige Nachweis (Testphasen-Interim).
  // ZIEL: Hier kommt die EUDI-Wallet-Prüfung rein — die Wiederherstellung verlangt
  // dann eine echte EUDI-Identifikation über die Wallet statt des bloßen Hashes.
  // Entschärft ist der Endpoint seit 662 dennoch: der Hash ist reiner Konto-Anker,
  // KEIN Schlüsselmaterial mehr — wer ihn kennt, kann Konto-Metadaten sehen und ein
  // Gerät anhängen, aber die E2E-Daten (Geräte-Abgleich, Cloud-Sicherung) NICHT
  // lesen (das Konto-Geheimnis reist nur über die Geräte-Kopplung, client-seitig).
  if (req.method === 'POST' && req.url === '/eudi/recover') {
    try {
      const body = await readBody(req);
      const { eudi_hash } = JSON.parse(body);
      if (!eudi_hash) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'eudi_hash erforderlich' }));
        return;
      }
      const normalized = eudi_hash.trim();

      // Verknüpfte Identitäten aus eudi_identity_link laden
      const linked = listLinkedIdentities(normalized);

      // 717: Ältestes nicht-abgespaltenes PERSONEN-Gerät als Recovery-Ziel wählen
      // (Liste ist created_at-sortiert; ein Nest ist nie Recovery-Ziel — 611d).
      // Fallback: legacy user_auth.eudi_hash (für Pre-Migration-Konten).
      let primaryRow = linked.find(l => !l.is_separated && !l.is_storage_device);
      let deviceId = primaryRow?.device_id;

      if (!deviceId) {
        const legacy = db.exec(
          `SELECT device_id FROM user_auth WHERE eudi_hash = ?`,
          [normalized]
        );
        if (legacy.length && legacy[0].values.length) {
          deviceId = legacy[0].values[0][0];
        }
      }

      if (!deviceId) {
        // Aufgabe 1212: Hash-Spur prüfen — wenn unter diesem EUDI-Hash schon mal
        // ein Konto existierte (vom Auto-Cleanup gelöscht), bekommt der Client
        // `previously_existed:true` und kann „Wiederbeleben?"-Dialog zeigen.
        // Wiederbeleben = neue Aregoland-ID unter diesem EUDI-Hash; alte ID
        // bleibt gelöscht (Tombstone schützt für 30d gegen Resurrection).
        let previouslyExisted = false;
        try {
          const trace = db.exec(
            `SELECT 1 FROM deleted_eudi_traces WHERE eudi_hash = ? LIMIT 1`,
            [normalized]
          );
          previouslyExisted = !!(trace.length && trace[0].values.length);
        } catch {}
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ found: false, previously_existed: previouslyExisted }));
        return;
      }

      const rows = db.exec(
        `SELECT fsk_stufe, guardian_1, guardian_2,
                calls_enabled, max_call_participants
         FROM user_auth WHERE device_id = ?`,
        [deviceId]
      );
      const [fskStufe, v1, v2, callsEnabled, maxCallParticipants] =
        rows.length && rows[0].values.length ? rows[0].values[0] : [6, null, null, 1, 2];
      const recoverSwitches = effectiveChildSwitches(deviceId, undefined, callsEnabled, maxCallParticipants);

      // Profildaten aus user_directory laden (falls vorhanden). Aufgabe 368j (A3):
      // Für ein Kind-Konto (guardian_1/2 gesetzt) hält der Server keinen Klartext-
      // Namen mehr — die Namensfelder bleiben leer. Den Namen bezieht das Kind
      // beim Wieder-Einrichten aus der PWCv1-Zustellung (368h) bzw. der Verwalter
      // aus Device-Sync (368i); akzeptierter Reinstall-Trade-off (Variante 1).
      const recoverIsChild = !!(v1 || v2);
      // 374: Der Server hält keinen Krypto-Schlüssel mehr (kein Anker, kein
      // Verzeichnis-Schlüssel). Das Verzeichnis liefert nur noch die Profil-
      // Namensfelder; publicKeyJwk bleibt null (das wiederherstellende Gerät erzeugt
      // bzw. besitzt sein Schlüsselpaar lokal).
      const dirRows = db.exec(
        `SELECT ud.display_name, ud.first_name, ud.last_name, ud.nickname
         FROM user_directory ud
         WHERE ud.device_id = ?`,
        [deviceId]
      );
      const profile = dirRows.length && dirRows[0].values.length
        ? { displayName: recoverIsChild ? '' : dirRows[0].values[0][0],
            firstName: recoverIsChild ? '' : dirRows[0].values[0][1],
            lastName: recoverIsChild ? '' : dirRows[0].values[0][2],
            nickname: recoverIsChild ? '' : dirRows[0].values[0][3],
            publicKeyJwk: null }
        : null;

      // Online-Status pro verknüpfter ID — Client nutzt das für UI-Status
      const linkedWithOnline = linked.map(l => ({
        ...l,
        online: onlineUsers.has(l.device_id) && onlineUsers.get(l.device_id).size > 0,
      }));

      // Heartbeat aktualisieren
      db.run(`UPDATE user_auth SET letzter_heartbeat = ? WHERE device_id = ?`,
        [new Date().toISOString(), deviceId]);

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        found: true,
        device_id: deviceId,
        fsk_level: fskStufe,
        profile,
        is_child: !!(v1 || v2),
        guardian_1: v1,
        guardian_2: v2,
        // 987b: effektive Werte — ein wiederhergestelltes 12+-Konto startet mit
        // seinen eigenständigen Voreinstellungen, nicht mit dem alten Verwalter-Stand.
        calls_enabled: recoverSwitches.calls_enabled,
        max_call_participants: recoverSwitches.max_call_participants,
        linked_identities: linkedWithOnline,
      }));
    } catch {
      res.writeHead(400); res.end();
    }
    return;
  }

  // ── Aufgabe 316e: GET /identity/id-taken?device_id=… ──────────────────
  // Kollisionsprüfung bei der Konto-Erstellung. Die Aregoland-ID ist nur ein
  // 48-Bit-Fingerabdruck des Public-Keys (Audit 98/3.1, Geburtstagsparadoxon):
  // bei vielen Nutzern können zwei verschieden erzeugte Schlüsselpaare denselben
  // ID-Hash ergeben. Der Client würfelt eine frische ID lokal und fragt hier, ob
  // sie schon vergeben ist — bei `taken:true` erzeugt er ein neues Schlüsselpaar.
  // (Die größere Entropie-Erhöhung der ID selbst ist separat, verwandt mit 283.)
  // „Vergeben" = die ID steckt in einer der autoritativen Quellen: Konto
  // (user_auth), aktiver Verzeichnis-Eintrag (user_directory) oder gelöscht/
  // tombstoned. 374: Der frühere Schlüssel-Anker (identity_key_anchors) entfällt;
  // user_auth deckt jede je registrierte Identität ohnehin ab. Eine frisch erzeugte
  // ID trifft auf keine dieser Quellen, außer es ist eine echte Kollision.
  if (req.method === 'GET' && req.url?.startsWith('/identity/id-taken')) {
    try {
      const params = new URL(req.url, `http://${req.headers.host}`).searchParams;
      const id = (params.get('device_id') ?? '').trim();
      if (!id) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'device_id_required' }));
        return;
      }
      const hits = (sql) => {
        const rows = db.exec(sql, [id]);
        return !!(rows.length && rows[0].values.length);
      };
      const taken =
        hits(`SELECT 1 FROM user_auth WHERE device_id = ? LIMIT 1`) ||
        hits(`SELECT 1 FROM user_directory WHERE device_id = ? LIMIT 1`) ||
        isDeviceIdTombstoned(id);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ taken }));
    } catch (err) {
      console.error('[316e] /identity/id-taken:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'failed' }));
    }
    return;
  }

  // ── POST /identity/list — verknüpfte Geräte unter EUDI-Hash auflisten ────
  // Body: { eudi_hash }. Antwort enthält online-Flag pro Gerät — wird vom
  // DevicesTab/UI gepollt für die Geräte-Liste, leichter als /eudi/recover.
  if (req.method === 'POST' && req.url === '/identity/list') {
    try {
      const body = await readBody(req);
      const { eudi_hash } = JSON.parse(body);
      if (!eudi_hash) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'eudi_hash erforderlich' }));
        return;
      }
      const normalized = eudi_hash.trim();
      const linked = listLinkedIdentities(normalized).map(l => ({
        ...l,
        online: onlineUsers.has(l.device_id) && onlineUsers.get(l.device_id).size > 0,
      }));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ linked_identities: linked }));
    } catch {
      res.writeHead(400); res.end();
    }
    return;
  }

  // ── POST /mls/account-devices — Konto→Geräte-Auflösung für MLS-Fanout (340a) ──
  // Body: { device_ids: [...] }. Antwort: { accounts: { <input-id>: [<geräte-id>, …] } }.
  //
  // Warum: In Aregoland ist eine deviceId genau EIN Gerät; mehrere Geräte
  // einer Person sind getrennte deviceIds unter demselben eudi_hash
  // (eudi_identity_link). Ein Raum-Mitglied steht mit nur EINER deviceId in
  // der Mitglieder-Liste — der MLS-Bootstrap muss aber alle Geräte des Kontos
  // als Leaf aufnehmen und je ein Welcome dorthin fanout-en. Diese Auflösung
  // (deviceId → eudi_hash → Geschwister-deviceIds) kann nur der Server,
  // weil der eudi_hash ein Wallet-Geheimnis ist, das ein anderes Mitglied nie hat.
  //
  // Datenschutz: Der eudi_hash verlässt den Server NICHT — zurück gehen nur die
  // Geräte-deviceIds. Die Konto-Geräte-Verknüpfung muss der Bootstrapper aber
  // ohnehin erfahren (das KeyPackage-Credential trägt die Geräte-deviceId);
  // die Verknüpfung ist dem client-seitigen MLS-Leaf-Aufbau inhärent. Abgespaltene
  // (`is_separated`) Geräte sind eigene Konten und werden NICHT mit zurückgegeben.
  // Verzeichnis-Anker (bleibt nach 379e): liefert nur die Konto→Geräte-Auflösung,
  // hält aber keine Schlüssel — der Schlüssel-Vorrat (/prekeys, /mls/keypackages)
  // ist mit 379e entfallen.
  if (req.method === 'POST' && req.url === '/mls/account-devices') {
    try {
      const body = await readBody(req);
      const { device_ids } = JSON.parse(body);
      if (!Array.isArray(device_ids)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'device_ids erforderlich' }));
        return;
      }
      const accounts = {};
      const seenInput = new Set();
      for (const raw of device_ids.slice(0, 500)) {
        const id = sanitizeId(raw);
        if (!id || seenInput.has(id)) continue;
        seenInput.add(id);
        const eudiHash = findEudiHashForDeviceId(id);
        if (!eudiHash) {
          // Nicht verknüpft (Single-Device / vor erstem /identity/link) oder
          // abgespaltenes Konto: das Gerät steht für sich selbst.
          accounts[id] = [id];
          continue;
        }
        const devices = listLinkedIdentities(eudiHash)
          .filter(l => !l.is_separated)
          .map(l => l.device_id);
        accounts[id] = devices.length ? devices : [id];
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ accounts }));
    } catch {
      res.writeHead(400); res.end();
    }
    return;
  }

  // ── POST /identity/link — neues Gerät am EUDI-Hash registrieren ───────────
  // Body: { eudi_hash, device_id, device_name?, attestation?, key_material? }. Erstes Gerät wird primär.
  // attestation (Sub e Phase 1) ist ein optionaler String — Aregoland persistiert ihn wenn vorhanden.
  // Sub e Phase 2 (1074a): key_material zeigt das Schlüssel-Backend an, attestation_verified
  // wird format-only gegen das jeweilige Schema geprüft (Voll-Chain-Verifikation = Sub-c).
  if (req.method === 'POST' && req.url === '/identity/link') {
    try {
      const body = await readBody(req);
      const { eudi_hash, device_id, device_name, attestation, attestation_chain, key_material, hardware_security_level, signature, timestamp, public_key_jwk, role } = JSON.parse(body);
      // 611d: role:'storage' kennzeichnet ein reines Speicher-Gerät (Nest) schon
      // im /identity/link selbst — siehe Insert-Pfad unten. Jeder andere/fehlende
      // Wert = normales Personen-Gerät (unverändertes Verhalten).
      const isStorageRole = role === 'storage';
      if (!eudi_hash || !device_id) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'eudi_hash und device_id erforderlich' }));
        return;
      }
      const normalized = eudi_hash.trim();
      const id = sanitizeId(device_id);
      if (!id) {
        res.writeHead(400); res.end(JSON.stringify({ error: 'invalid_device_id' })); return;
      }
      // Eiserne Regel (589e): rohen Attestation-Blob NICHT speichern — nur das
      // Prüf-Ergebnis. Android = Voll-Chain-Verifikation, WebAuthn = Format-Plausibilität.
      const keyMaterialValue = ['software', 'hardware-webauthn', 'hardware-android'].includes(key_material)
        ? key_material : null;
      let attestationVerified = 0;
      let securityLevelValue = normalizeHardwareSecurityLevel(hardware_security_level);
      if (keyMaterialValue === 'hardware-android' && Array.isArray(attestation_chain) && attestation_chain.length) {
        // 589e: Voll-Chain-Verifikation. Gate: public_key_jwk muss device_id verankern
        // (sonst ließe sich eine fremde echte Attestation an eine fremde ID hängen).
        const anchorErr = public_key_jwk ? await suppliedKeyAnchorError(id, public_key_jwk) : 'no_key';
        if (!anchorErr) {
          const v = await verifyAndroidAttestationForRegistration(attestation_chain, public_key_jwk);
          attestationVerified = v.verified;
          if (v.verified && v.securityLevel) securityLevelValue = v.securityLevel; // verifiziertes Level hat Vorrang
        }
      } else if (typeof attestation === 'string' && attestation.length > 0 && keyMaterialValue) {
        // Wie bei /eudi/register (1011m): der Format-Check ist keine Verifikation
        // und darf `attestation_verified` nicht setzen.
        validateAttestationFormat(keyMaterialValue, attestation);
      }
      const hasHardwareInput = attestationVerified === 1 || keyMaterialValue || securityLevelValue;
      // Prüfen ob diese Aregoland-ID schon unter einem anderen EUDI verknüpft ist
      const conflict = db.exec(
        `SELECT eudi_hash FROM eudi_identity_link WHERE device_id = ? AND eudi_hash != ?`,
        [id, normalized]
      );
      if (conflict.length && conflict[0].values.length) {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'device_id_already_linked_to_other_eudi' }));
        return;
      }

      // Bereits unter dieses EUDI verknüpft? — dann nur device_name + last_seen + attestation aktualisieren
      const existing = db.exec(
        `SELECT 1 FROM eudi_identity_link WHERE eudi_hash = ? AND device_id = ?`,
        [normalized, id]
      );
      const now = new Date().toISOString();

      if (existing.length && existing[0].values.length) {
        if (hasHardwareInput || typeof device_name === 'string') {
          // attestation = NULL: räumt zugleich evtl. vor 589e gespeicherte Alt-Blobs weg.
          // attestation_verified nur auf 1 hochziehen, nie zurückstufen.
          db.run(
            `UPDATE eudi_identity_link SET device_name = COALESCE(?, device_name),
                                          attestation = NULL, last_seen_at = ?,
                                          key_material = COALESCE(?, key_material),
                                          attestation_verified = CASE WHEN ? = 1 THEN 1 ELSE attestation_verified END,
                                          hardware_security_level = COALESCE(?, hardware_security_level)
             WHERE eudi_hash = ? AND device_id = ?`,
            [typeof device_name === 'string' ? device_name.slice(0, 80) : null, now, keyMaterialValue, attestationVerified, securityLevelValue, normalized, id]
          );
        } else {
          touchIdentityLastSeen(normalized, id);
        }
      } else {
        // Aufgabe 289: Eine NEUE Geräte-Verknüpfung (Insert) verlangt einen
        // Eigentümer-Nachweis des verknüpften Geräts. Ohne ihn konnte jeder, der
        // einen EUDI-Hash kennt, eine FREMDE Aregoland-ID (das Gerät eines anderen)
        // unter diesen Hash hängen — oder umgekehrt sein Gerät unter einen fremden
        // Hash. Beides = Konto-Zugriff. Das Gerät, das verknüpft wird, muss die
        // Verknüpfung selbst signieren: `<id>identity_link<hash><ts>`. Geprüft gegen
        // den Verzeichnis-Schlüssel ODER — Geräte-IDs stehen frisch erzeugt nie im
        // Verzeichnis — gegen den mitgelieferten Public-Key, dessen Fingerabdruck
        // die ID ergeben muss (selbst-zertifizierend). Der Hash ist mitsigniert,
        // damit die Verknüpfung nicht auf einen anderen Hash umgehängt werden kann.
        //
        // Konto-Seite (EUDI-Hash): der Besitz des Hashes ist der Wallet-Anker —
        // dieselbe Vertrauensgrundlage wie /eudi/recover und /identity/list, die
        // den Hash schon als Bearer-Geheimnis behandeln. Der Idempotenz-/Umbenenn-
        // Pfad oben (Zeile bei `existing`) bleibt unsigniert, weil dort kein neues
        // Gerät angehängt wird (nur device_name/last_seen einer bereits verknüpften
        // Zeile) und der Aufrufer den fremden Geräte-Schlüssel nicht besitzt.
        if (!signature || !timestamp) {
          res.writeHead(401, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'auth_required', message: 'signature und timestamp erforderlich' }));
          return;
        }
        const linkTsAge = Math.abs(Date.now() - new Date(timestamp).getTime());
        if (!Number.isFinite(linkTsAge) || linkTsAge > 5 * 60 * 1000) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'timestamp_expired' }));
          return;
        }
        const linkDataToVerify = id + 'identity_link' + normalized + timestamp;
        // 374: kein Server-Schlüssel mehr — gegen den live bewiesenen ODER den
        // mitgelieferten selbst-zertifizierenden Public-Key prüfen.
        const linkKeyErr = await suppliedKeyAnchorError(id, public_key_jwk);
        if (linkKeyErr) {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: linkKeyErr, message: suppliedKeyAnchorMessage(linkKeyErr) }));
          return;
        }
        const linkValid = await verifyIdentityOwnership(id, signature, linkDataToVerify, public_key_jwk);
        if (!linkValid) {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'invalid_signature', message: 'Geräte-Verknüpfung nicht vom Geräte-Inhaber autorisiert' }));
          return;
        }
        // 717: Kein Primär-Flag mehr — relevant ist nur das GRÜNDUNGS-Gerät
        // (erstes nicht-abgespaltenes Personen-Gerät unter dem Hash).
        const existingPerson = db.exec(
          `SELECT 1 FROM eudi_identity_link
           WHERE eudi_hash = ? AND is_separated = 0 AND is_storage_device = 0 LIMIT 1`,
          [normalized]
        );
        const hasPersonDevice = !!(existingPerson.length && existingPerson[0].values.length);
        // 611d: Ein Speicher-Gerät (Nest) hängt als reines Speicher-Gerät UNTER dem
        // Konto eines Nutzers (Doku 10.13) — es meldet sich NIE als Person und darf
        // NIE ein Konto bootstrappen: es darf sich nur an einen Hash hängen, der
        // SCHON ein Personen-Gerät hat. Gibt es keins → ablehnen. (Genau hier lag
        // die Wurzel aus 611a/611c: das Nest war das erste Gerät unter einem noch
        // leeren Hash und wurde so zum Konto, an das später das Windows-Gerät koppelte.)
        if (isStorageRole && !hasPersonDevice) {
          res.writeHead(409, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'storage_requires_person_device', message: 'Ein Speicher-Gerät kann sich nur an ein Konto mit Personen-Gerät hängen' }));
          return;
        }
        const isFounder = !isStorageRole && !hasPersonDevice;
        // Aufgabe 1138: neuer EUDI-Hash (erstes Personen-Gerät) → Lifetime-Counter +1.
        if (isFounder) bumpLifetimeCounter('eudi_hashes_total_linked', 1);
        const name = typeof device_name === 'string' ? device_name.slice(0, 80) : null;
        // Aufgabe 593a: Das Gründungsgerät hat den Konto-Anker selbst gesetzt und
        // gilt als EUDI-bestätigt. Jedes WEITERE (neu angehängte) Gerät startet
        // unbestätigt und muss sich erst per EUDI ausweisen (/identity/confirm-device),
        // bevor es kritische Aktionen ausführen darf. Ein Nest weist sich nie als
        // Person aus → nie eudi_verified.
        const eudiVerified = isFounder ? 1 : 0;
        // 611d: Speicher-Modus gleich im selben Aufruf festschreiben — nicht erst in
        // einem zweiten /identity/cloud-device-mode-Call DANACH (Zeitfenster 611c).
        const cloudMode = isStorageRole ? 'storage' : null;
        db.run(
          `INSERT INTO eudi_identity_link
             (eudi_hash, device_id, is_separated, device_name, created_at, last_seen_at, attestation, key_material, attestation_verified, hardware_security_level, eudi_verified, cloud_device_mode, is_storage_device)
           VALUES (?, ?, 0, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?)`,
          [normalized, id, name, now, now, keyMaterialValue, attestationVerified, securityLevelValue, eudiVerified, cloudMode, isStorageRole ? 1 : 0]
        );
        // Spiegeln in user_auth.eudi_hash für Legacy-Pfade (Backup-Recovery etc.)
        const userExists = db.exec(`SELECT 1 FROM user_auth WHERE device_id = ?`, [id]);
        if (userExists.length && userExists[0].values.length) {
          db.run(`UPDATE user_auth SET eudi_hash = ? WHERE device_id = ?`, [normalized, id]);
        } else {
          db.run(
            `INSERT INTO user_auth (device_id, eudi_hash, letzter_heartbeat) VALUES (?, ?, ?)`,
            [id, normalized, now]
          );
        }
        // Aufgabe 503: Kind-Konto? Verwalter + FSK von einem Geschwister-Gerät auf
        // das neue Gerät ziehen, sonst entginge es allen Kinderschutz-Sperren und
        // bliebe für den Verwalter unsichtbar. Bei Erwachsenen-Konten ein No-op.
        const propagatedGuardians = propagateGuardianToNewDevice(normalized, id);
        if (propagatedGuardians && propagatedGuardians.length) {
          // Verwalter-Geräte benachrichtigen → ihre linked_children-Liste lädt das
          // neue Kind-Gerät nach (online → WS, offline → inhaltsfreier Weck-Ruf).
          const notifyParent = JSON.stringify({ type: 'child_linked', child_id: id, role: 'parent' });
          for (const gId of propagatedGuardians) pushToGuardianDevices(gId, notifyParent);
        }
      }

      // 607c: Sofort-Heilung der AL-ID beim Koppeln. Das neue Gerät hat im
      // WS-Handshake (user_auth) ggf. schon eine eigene AL-ID gezogen, BEVOR diese
      // Verknüpfung stand. Jetzt, da es nachweislich am EUDI-Profil hängt, die
      // AL-ID-Zeile anlegen bzw. auf die Konto-AL-ID des älteren Geschwister-Geräts
      // umbinden — ohne auf den nächsten /whoami zu warten. assignAlIdIfAbsent
      // erledigt Rebind und Anlage in einem (siehe dort, Rebind-Zweig).
      // 611d: Ein Speicher-Gerät (Nest) meldet sich NIE als Person — keine Personen-
      // AL-ID, kein Erben/Heilen der Konto-AL-ID. Nur Personen-Geräte laufen hier durch.
      const linkedAlId = isStorageRole ? null : assignAlIdIfAbsent(id, 'person');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, al_id: linkedAlId, linked_identities: listLinkedIdentities(normalized) }));
    } catch {
      res.writeHead(400); res.end();
    }
    return;
  }

  // ── POST /identity/unlink — Gerät vom EUDI-Hash entfernen ─────────────────
  // Body: { eudi_hash, device_id (Caller), target_device_id, signature, timestamp, public_key_jwk? }
  if (req.method === 'POST' && req.url === '/identity/unlink') {
    try {
      const body = await readBody(req);
      const { eudi_hash, device_id, target_device_id, signature, timestamp, public_key_jwk } = JSON.parse(body);
      if (!eudi_hash || !device_id || !target_device_id) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'eudi_hash, device_id und target_device_id erforderlich' }));
        return;
      }
      const normalized = eudi_hash.trim();
      if (!isLinkedUnderEudi(normalized, device_id)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'caller_not_linked_under_eudi' }));
        return;
      }
      // Aufgabe 583h: Entlinken ist destruktiv (Gerät verliert seinen Konto-
      // Zugang) und braucht denselben Eigentümer-Nachweis wie /identity/link
      // (anhängen) und /identity/revoke (widerrufen). Die reine isLinkedUnderEudi-
      // Prüfung genügt NICHT: /eudi/recover liefert ohne jede Auth alle device_ids
      // eines Hashes — wer den Hash kennt, könnte sonst eine fremde verknüpfte ID
      // als `device_id` einsetzen und ein beliebiges Gerät aus dem Konto werfen,
      // ohne den privaten Schlüssel zu besitzen. Der Caller signiert daher
      // `<device_id>identity_unlink<hash><target><ts>` (Ziel + Hash mitsigniert,
      // damit die Signatur nicht auf ein anderes Ziel/Konto umgebogen werden kann).
      // Geprüft gegen den live bewiesenen Schlüssel ODER den mitgelieferten
      // selbst-zertifizierenden Public-Key (Pfade ohne offene WS-Verbindung).
      if (!signature || !timestamp) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'auth_required', message: 'signature und timestamp erforderlich' }));
        return;
      }
      const unlinkTsAge = Math.abs(Date.now() - new Date(timestamp).getTime());
      if (!Number.isFinite(unlinkTsAge) || unlinkTsAge > 5 * 60 * 1000) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_expired' }));
        return;
      }
      const unlinkKeyErr = await suppliedKeyAnchorError(device_id, public_key_jwk);
      if (unlinkKeyErr) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: unlinkKeyErr, message: suppliedKeyAnchorMessage(unlinkKeyErr) }));
        return;
      }
      const unlinkDataToVerify = device_id + 'identity_unlink' + normalized + target_device_id + timestamp;
      const unlinkValid = await verifyIdentityOwnership(device_id, signature, unlinkDataToVerify, public_key_jwk);
      if (!unlinkValid) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature', message: 'Entlinken nicht vom Geräte-Inhaber autorisiert' }));
        return;
      }
      // Aufgabe 593a: kritische Aktion — andere Geräte aus dem Konto werfen darf
      // nur ein EUDI-bestätigtes Gerät (Caller). Sonst könnte ein neu angehängtes,
      // unbestätigtes Gerät die anderen (bestätigten) Geräte aussperren.
      if (!isDeviceEudiVerified(device_id)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'device_not_verified', message: 'Gerät erst per EUDI bestätigen' }));
        return;
      }
      const targetRow = db.exec(
        `SELECT 1 FROM eudi_identity_link
         WHERE eudi_hash = ? AND device_id = ?`,
        [normalized, target_device_id]
      );
      if (!targetRow.length || !targetRow[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'target_not_linked' }));
        return;
      }
      db.run(
        `DELETE FROM eudi_identity_link WHERE eudi_hash = ? AND device_id = ?`,
        [normalized, target_device_id]
      );
      // 717: Keine Rollen mehr — nichts zu befördern, kein Marker abzuräumen. Das
      // automatisch gewählte Hauptgerät rückt client-seitig von selbst nach
      // (nächstältestes Personen-Gerät aus der Geräte-Liste).
      // Legacy-Spalte aufräumen wenn die letzte Verknüpfung entfernt wurde
      const remaining = db.exec(
        `SELECT 1 FROM eudi_identity_link WHERE device_id = ? LIMIT 1`,
        [target_device_id]
      );
      if (!remaining.length || !remaining[0].values.length) {
        db.run(`UPDATE user_auth SET eudi_hash = NULL WHERE device_id = ?`, [target_device_id]);
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, linked_identities: listLinkedIdentities(normalized) }));
    } catch {
      res.writeHead(400); res.end();
    }
    return;
  }

  // ── POST /identity/revoke — signiertes Geräte-Widerruf-Flag hinterlegen ──────
  // Aufgabe 574g (Schalter 4). Body: { target_device_id, issuer_device_id,
  // action:'revoke', issued_at, signature, public_key_jwk }. Der Aussteller
  // signiert `<target>device-revoke<issuer><issued_at>` mit seinem Geräte-
  // Schlüssel. Der Server verifiziert die Signatur NUR als Spam-Schutz (das echte
  // Sicherheits-Tor ist die lokale Roster-Prüfung auf dem Ziel-Gerät) und verlangt,
  // dass Aussteller und Ziel unter DEMSELBEN EUDI-Hash verknüpft sind. Gespeichert
  // wird nur Flag + Signatur + Aussteller-ID, KEIN Inhalt.
  if (req.method === 'POST' && req.url === '/identity/revoke') {
    try {
      const body = await readBody(req);
      const { target_device_id, issuer_device_id, action, issued_at, signature, public_key_jwk } = JSON.parse(body);
      if (!target_device_id || !issuer_device_id || action !== 'revoke' || !issued_at || !signature || !public_key_jwk) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'missing_fields' }));
        return;
      }
      if (target_device_id === issuer_device_id) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'cannot_revoke_self' }));
        return;
      }
      // Signatur des Ausstellers über die kanonische Zeichenkette prüfen
      // (Eigentümer-Nachweis, Spam-Schutz). Online-Schlüssel oder mitgelieferter
      // selbst-zertifizierender Schlüssel — beide Pfade in verifyIdentityOwnership.
      const dataToVerify = String(target_device_id) + 'device-revoke' + String(issuer_device_id) + String(issued_at);
      const issuerOk = await verifyIdentityOwnership(issuer_device_id, signature, dataToVerify, public_key_jwk);
      if (!issuerOk) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      // Aussteller und Ziel müssen unter demselben EUDI-Hash verknüpft sein —
      // sonst könnte ein fremdes Konto ein Flag für ein beliebiges Gerät setzen.
      // (Sekundäres Anti-Spam-Tor; die eigentliche Sicherheit liegt im Ziel-Gerät.)
      const issuerEudi = findEudiHashForDeviceId(issuer_device_id);
      const targetEudi = findEudiHashForDeviceId(target_device_id);
      if (!issuerEudi || !targetEudi || issuerEudi !== targetEudi) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'not_same_account' }));
        return;
      }
      db.run(
        `INSERT INTO device_revocation (target_device_id, issuer_device_id, action, issued_at, signature, created_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(target_device_id) DO UPDATE SET
           issuer_device_id = excluded.issuer_device_id,
           action = excluded.action,
           issued_at = excluded.issued_at,
           signature = excluded.signature,
           created_at = excluded.created_at`,
        [target_device_id, issuer_device_id, 'revoke', String(issued_at), signature, new Date().toISOString()]
      );
      // 685: Ist das Ziel-Gerät gerade online, sofort anstoßen — reiner
      // inhaltsloser Weckruf („für dich liegt ein Widerruf-Flag"). Das Gerät
      // holt das Flag selbst und verifiziert die Signatur gegen sein LOKALES
      // Roster; dieser Push allein löst nie eine Löschung aus. Kein Zustell-
      // Puffer: ein offline-Ziel holt das Flag beim nächsten Start über die
      // normalen Kontakt-Momente (use-device-revocation-watch).
      try {
        const targetSockets = onlineUsers.get(target_device_id);
        if (targetSockets && targetSockets.size) {
          const nudge = JSON.stringify({
            type: 'device_revoked',
            device_id: target_device_id,
            timestamp: new Date().toISOString(),
          });
          for (const ws of Array.from(targetSockets)) {
            try { ws.send(nudge); } catch {}
          }
        }
      } catch {}
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    } catch {
      res.writeHead(400); res.end();
    }
    return;
  }

  // ── POST /identity/revocation-check — Widerruf-Flag für ein Gerät abfragen ───
  // Aufgabe 574g. Body: { device_id }. Liefert das hinterlegte Flag oder null.
  // Der Aussteller-Pubkey wird BEWUSST NICHT mitgegeben — das Ziel-Gerät
  // verifiziert die Signatur ausschließlich gegen sein lokales Konto-Geräte-
  // Roster. So kann auch ein kompromittierter Server kein Wipe erzwingen.
  if (req.method === 'POST' && req.url === '/identity/revocation-check') {
    try {
      const body = await readBody(req);
      const { device_id } = JSON.parse(body);
      if (!device_id) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'device_id erforderlich' }));
        return;
      }
      const rows = db.exec(
        `SELECT issuer_device_id, action, issued_at, signature
         FROM device_revocation WHERE target_device_id = ? LIMIT 1`,
        [device_id]
      );
      let revocation = null;
      if (rows.length && rows[0].values.length) {
        const [issuer_device_id, action, issued_at, signature] = rows[0].values[0];
        revocation = { target_device_id: device_id, issuer_device_id, action, issued_at, signature };
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ revocation }));
    } catch {
      res.writeHead(400); res.end();
    }
    return;
  }

  // ── POST /identity/cloud-device-mode — Wolke-Modus pro Gerät (Aufgabe 1226a) ──
  // Body: { eudi_hash, device_id (Caller), target_device_id, mode: 'storage'|'mirror' }
  // Auth wie /identity/main-device: EUDI-Mitgliedschaft des Callers reicht (nicht
  // destruktiv; jedes verknüpfte Gerät darf den Modus für jedes andere setzen,
  // weil unter einem EUDI-Hash sowieso alle dieselbe Trust-Domain sind).
  if (req.method === 'POST' && req.url === '/identity/cloud-device-mode') {
    try {
      const body = await readBody(req);
      const { eudi_hash, device_id, target_device_id, mode } = JSON.parse(body);
      if (!eudi_hash || !device_id || !target_device_id || !mode) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'eudi_hash, device_id, target_device_id und mode erforderlich' }));
        return;
      }
      if (mode !== 'storage' && mode !== 'mirror') {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'mode_must_be_storage_or_mirror' }));
        return;
      }
      const normalized = eudi_hash.trim();
      if (!isLinkedUnderEudi(normalized, device_id)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'caller_not_linked_under_eudi' }));
        return;
      }
      const targetRow = db.exec(
        `SELECT is_separated FROM eudi_identity_link WHERE eudi_hash = ? AND device_id = ?`,
        [normalized, target_device_id]
      );
      if (!targetRow.length || !targetRow[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'target_not_linked' }));
        return;
      }
      if (targetRow[0].values[0][0]) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'cannot_set_separated_device_cloud_mode' }));
        return;
      }
      db.run(
        `UPDATE eudi_identity_link SET cloud_device_mode = ?
         WHERE eudi_hash = ? AND device_id = ?`,
        [mode, normalized, target_device_id]
      );
      // Live-Broadcast an alle online verknüpften Geräte, damit lokales UI
      // sich sofort spiegelt.
      pushCloudDeviceModeChanged(normalized, target_device_id, mode);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, linked_identities: listLinkedIdentities(normalized) }));
    } catch {
      res.writeHead(400); res.end();
    }
    return;
  }

  // ── POST /identity/separate — abgespaltene ID markieren oder anlegen ─────
  // Body Variante 1 (mark):   { eudi_hash, device_id (Caller), target_device_id, action: 'mark' }
  // Body Variante 2 (create): { eudi_hash, device_id (Caller), action: 'create',
  //                             new_device_id, device_name? }
  if (req.method === 'POST' && req.url === '/identity/separate') {
    try {
      const body = await readBody(req);
      const { eudi_hash, device_id, action, target_device_id, new_device_id, device_name, signature, timestamp, public_key_jwk } =
        JSON.parse(body);
      if (!eudi_hash || !device_id || !action) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'eudi_hash, device_id und action erforderlich' }));
        return;
      }
      const normalized = eudi_hash.trim();
      if (!isLinkedUnderEudi(normalized, device_id)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'caller_not_linked_under_eudi' }));
        return;
      }
      // Aufgabe 593a (+ 2.7-Befund 585af Punkt 2): Abspalten/Markieren ist eine
      // kontrollierende Konto-Aktion und verlangt jetzt — wie /identity/link und
      // /identity/unlink — einen Eigentümer-Nachweis des Caller-Geräts. Bisher
      // genügte das reine isLinkedUnderEudi (der EUDI-Hash ist via /eudi/recover
      // ohne Auth abrufbar): wer den Hash kannte, konnte ohne den privaten Schlüssel
      // ein Profil abspalten. Der Caller signiert
      // `<device_id>identity_separate<hash><target><ts>` (target = neue bzw. zu
      // markierende ID, mitsigniert gegen Umbiegen). Geprüft gegen den live
      // bewiesenen ODER den mitgelieferten selbst-zertifizierenden Public-Key.
      if (!signature || !timestamp) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'auth_required', message: 'signature und timestamp erforderlich' }));
        return;
      }
      const sepTsAge = Math.abs(Date.now() - new Date(timestamp).getTime());
      if (!Number.isFinite(sepTsAge) || sepTsAge > 5 * 60 * 1000) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_expired' }));
        return;
      }
      const sepTarget = action === 'create' ? (new_device_id || '') : (target_device_id || '');
      const sepKeyErr = await suppliedKeyAnchorError(device_id, public_key_jwk);
      if (sepKeyErr) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: sepKeyErr, message: suppliedKeyAnchorMessage(sepKeyErr) }));
        return;
      }
      const sepDataToVerify = device_id + 'identity_separate' + normalized + sepTarget + timestamp;
      const sepValid = await verifyIdentityOwnership(device_id, signature, sepDataToVerify, public_key_jwk);
      if (!sepValid) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature', message: 'Abspalten nicht vom Geräte-Inhaber autorisiert' }));
        return;
      }
      // Aufgabe 593a: kritische Aktion — nur ein EUDI-bestätigtes Gerät darf ein
      // zweites Profil abspalten.
      if (!isDeviceEudiVerified(device_id)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'device_not_verified', message: 'Gerät erst per EUDI bestätigen' }));
        return;
      }
      const now = new Date().toISOString();

      if (action === 'mark') {
        if (!target_device_id) {
          res.writeHead(400); res.end(JSON.stringify({ error: 'target_device_id erforderlich' })); return;
        }
        const row = db.exec(
          `SELECT 1 FROM eudi_identity_link
           WHERE eudi_hash = ? AND device_id = ?`,
          [normalized, target_device_id]
        );
        if (!row.length || !row[0].values.length) {
          res.writeHead(404); res.end(JSON.stringify({ error: 'target_not_linked' })); return;
        }
        db.run(
          `UPDATE eudi_identity_link SET is_separated = 1, last_seen_at = ?
           WHERE eudi_hash = ? AND device_id = ?`,
          [now, normalized, target_device_id]
        );
        // 717: Keine Primär-Rolle mehr — nichts zu befördern.
        // Aufgabe 376a: Das eben abgespaltene Gerät trägt noch die (geteilte)
        // AL-ID des Hauptprofils — die muss weg, sonst wäre die Abspaltung nach
        // außen nicht anonym. Bisherige al_id löschen und frisch vergeben; da das
        // Gerät jetzt is_separated=1 ist, zieht assignAlIdIfAbsent eine eigene.
        try {
          db.run(`DELETE FROM al_id_registry WHERE device_id = ?`, [target_device_id]);
          const frisch = assignAlIdIfAbsent(target_device_id, 'person');
          // 1042f: Das Abspalten ist der vierte Weg zu einer neuen AL-ID — und
          // anders als Kopplung oder Anker-Heilung ist es eine ausdrückliche
          // Entscheidung des Menschen. Also meldet es wie Wechsel, Wunsch und
          // Gutschein (die Regel steht bei changeAlIdForAccount). Es läuft nur
          // nicht durch jene Funktion, weil hier keine Konto-AL-ID schwenkt,
          // sondern eine Zeile aus dem Verbund fällt und frisch zieht.
          //
          // Verwalter bleiben beim Abspalten in user_auth stehen: der Verwalter
          // sieht das Gerät weiter in `linked_children`, und ab sofort mit der
          // NEUEN AL-ID. Ohne Meldung hieße sein Kind dort still anders.
          if (frisch) notifyGuardiansOfAlIdChange(target_device_id, frisch);
        } catch {}
      } else if (action === 'create') {
        if (!new_device_id) {
          res.writeHead(400); res.end(JSON.stringify({ error: 'new_device_id erforderlich' })); return;
        }
        const newId = sanitizeId(new_device_id);
        if (!newId) {
          res.writeHead(400); res.end(JSON.stringify({ error: 'invalid_device_id' })); return;
        }
        const exists = db.exec(
          `SELECT 1 FROM eudi_identity_link WHERE device_id = ? LIMIT 1`,
          [newId]
        );
        if (exists.length && exists[0].values.length) {
          res.writeHead(409); res.end(JSON.stringify({ error: 'device_id_already_used' })); return;
        }
        const name = typeof device_name === 'string' ? device_name.slice(0, 80) : null;
        // Aufgabe 593a: Das abgespaltene Profil ist eine eigenständige Identität,
        // die ein bereits EUDI-bestätigtes Gerät auf derselben Hardware erzeugt —
        // es startet daher bestätigt (eudi_verified=1), sonst sperrte es sich
        // sofort aus der eigenen Verwaltung aus.
        db.run(
          `INSERT INTO eudi_identity_link
             (eudi_hash, device_id, is_separated, device_name, created_at, last_seen_at, eudi_verified)
           VALUES (?, ?, 1, ?, ?, ?, 1)`,
          [normalized, newId, name, now, now]
        );
      } else {
        res.writeHead(400); res.end(JSON.stringify({ error: 'invalid_action' })); return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, linked_identities: listLinkedIdentities(normalized) }));
    } catch {
      res.writeHead(400); res.end();
    }
    return;
  }

  // ── POST /identity/change-al-id — AL-ID gegen eine frische tauschen (997a) ───
  // Body: { device_id, signature, timestamp, public_key_jwk? }.
  //
  // Warum es das gibt: Die AL-ID kommt aus einem fortlaufenden Zähler in
  // Crockford-Base32. Eine Nummer kann in irgendeiner der 27 Sprachen übel
  // klingen, und eine vollständige Sperrliste über alle Sprachen ist nicht
  // baubar — also muss man seine ID wechseln können (wie beim Wunschkennzeichen).
  //
  // Nur der Kontoinhaber: Signatur über `<device_id>al_id_change<ts>`, geprüft
  // gegen den live im WS-Login bewiesenen ODER einen mitgelieferten selbst-
  // zertifizierenden Public-Key (verifyIdentityOwnership, gleiche Bauart wie
  // /identity/link und /identity/separate). Der ts ist mitsigniert und muss
  // frisch sein (±5 min) — sonst ließe sich ein abgefangener Aufruf beliebig oft
  // wiederholen und der Zähler hochtreiben.
  //
  // Sperrfrist (Aras 960m): ein Wechsel je 24 h, HIER durchgesetzt und nicht nur
  // in der Oberfläche versteckt. Zu früh → 429 mit next_change_at, damit die App
  // sagen kann, ab wann es wieder geht.
  if (req.method === 'POST' && req.url === '/identity/change-al-id') {
    try {
      const body = await readBody(req);
      const { device_id, signature, timestamp, public_key_jwk } = JSON.parse(body);
      if (!device_id || !signature || !timestamp) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'device_id, signature und timestamp erforderlich' }));
        return;
      }
      const alTsAge = Math.abs(Date.now() - new Date(timestamp).getTime());
      if (!Number.isFinite(alTsAge) || alTsAge > 5 * 60 * 1000) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_expired' }));
        return;
      }
      const alKeyErr = await suppliedKeyAnchorError(device_id, public_key_jwk);
      if (alKeyErr) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: alKeyErr, message: suppliedKeyAnchorMessage(alKeyErr) }));
        return;
      }
      const alDataToVerify = device_id + 'al_id_change' + timestamp;
      if (!(await verifyIdentityOwnership(device_id, signature, alDataToVerify, public_key_jwk))) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature', message: 'Wechsel nicht vom Konto-Inhaber autorisiert' }));
        return;
      }
      const changed = changeAlIdForAccount(device_id);
      if (changed.error === 'too_soon') {
        res.writeHead(429, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          error: 'change_too_soon',
          next_change_at: new Date(changed.nextAt).toISOString(),
          retry_after_ms: Math.max(0, changed.nextAt - Date.now()),
        }));
        return;
      }
      if (changed.error === 'storage_device') {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'storage_device_has_no_al_id' }));
        return;
      }
      if (changed.error || !changed.alId) {
        res.writeHead(changed.error === 'no_al_id' ? 404 : 500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: changed.error || 'change_failed' }));
        return;
      }
      // Gemeldet (eigene Geräte + Verwalter) hat schon changeAlIdForAccount — die
      // Meldungen hängen an der Änderung, nicht am Weg (1042f).
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, al_id: changed.alId, changed_at: changed.changedAt }));
    } catch {
      res.writeHead(400); res.end();
    }
    return;
  }

  // ── POST /identity/wish-al-id — AL-ID selbst aussuchen (1001b) ──────────────
  // Body: { device_id, al_id, signature, timestamp, public_key_jwk? }.
  //
  // Aras' Entscheidung: ein Erwachsener darf sich seine AL-ID aussuchen, statt die
  // nächste Nummer vom Zähler zu bekommen. Was dagegen hält, steht in
  // changeAlIdForAccount: ab FSK 18 (server-autoritativ), mindestens fünf Zeichen
  // (alles darunter ist Vorrat, den nur wir vergeben), und die beiden Sperrlisten.
  //
  // Eigener Endpunkt statt eines Zusatzfeldes an /identity/change-al-id, weil die
  // gewünschte ID MITSIGNIERT sein muss: Signatur über
  // `<device_id>al_id_wish<al_id><ts>`. Sonst ließe sich ein abgefangener Aufruf
  // auf eine andere ID umbiegen. Geprüft wie bei den übrigen verändernden
  // Identitäts-Aufrufen (verifyIdentityOwnership, vorab suppliedKeyAnchorError);
  // der Zeitstempel ist mitsigniert und muss frisch sein (±5 min).
  //
  // Signiert wird die ID so, wie sie ankommt — vereinheitlicht wird erst NACH der
  // Prüfung, sonst signierte der Client etwas anderes, als der Server verifiziert.
  //
  // Sperrfrist: dieselbe wie beim Wechsel (ein Mal je 24 h). Ein Wunsch IST ein
  // Wechsel — liefe er an der Frist vorbei, könnte man über Wunsch/Wechsel im
  // Wechselschritt beliebig oft eine neue AL-ID bekommen und Aras' Regel wäre hin.
  if (req.method === 'POST' && req.url === '/identity/wish-al-id') {
    try {
      const body = await readBody(req);
      const { device_id, al_id, signature, timestamp, public_key_jwk } = JSON.parse(body);
      if (!device_id || !al_id || !signature || !timestamp) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'device_id, al_id, signature und timestamp erforderlich' }));
        return;
      }
      const wishTsAge = Math.abs(Date.now() - new Date(timestamp).getTime());
      if (!Number.isFinite(wishTsAge) || wishTsAge > 5 * 60 * 1000) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_expired' }));
        return;
      }
      const wishKeyErr = await suppliedKeyAnchorError(device_id, public_key_jwk);
      if (wishKeyErr) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: wishKeyErr, message: suppliedKeyAnchorMessage(wishKeyErr) }));
        return;
      }
      const wishDataToVerify = device_id + 'al_id_wish' + al_id + timestamp;
      if (!(await verifyIdentityOwnership(device_id, signature, wishDataToVerify, public_key_jwk))) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature', message: 'Wunsch nicht vom Konto-Inhaber autorisiert' }));
        return;
      }
      const wished = changeAlIdForAccount(device_id, al_id);
      if (wished.error === 'too_soon') {
        res.writeHead(429, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          error: 'change_too_soon',
          next_change_at: new Date(wished.nextAt).toISOString(),
          retry_after_ms: Math.max(0, wished.nextAt - Date.now()),
        }));
        return;
      }
      // Jeder Ablehnungsgrund kommt einzeln zurück, damit die App einen passenden
      // Satz zeigen kann statt „ging nicht". Welche der beiden Sperrlisten
      // gegriffen hat, sagt sie nicht — nach außen ist beides `blocked`.
      const wishStatus = {
        taken: 409, blocked: 400, too_short: 400, too_long: 400, invalid: 400,
        not_adult: 403, storage_device: 403, no_al_id: 404,
      };
      if (wished.error || !wished.alId) {
        res.writeHead(wishStatus[wished.error] || 500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: wished.error || 'change_failed' }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, al_id: wished.alId, changed_at: wished.changedAt }));
    } catch {
      res.writeHead(400); res.end();
    }
    return;
  }

  // ── POST /identity/redeem-al-id-voucher — Gutschein einlösen (1042a) ────────
  // Body: { device_id, code, signature, timestamp, public_key_jwk? }.
  //
  // Warum es das gibt: Es gibt AL-IDs, die niemand selbst bekommen kann — der
  // Vorrat unter fünf Zeichen (1000) und die reservierte Liste (1001a). Der
  // Gutschein ist der einzige Weg, auf dem so eine ID zu einem Menschen kommt:
  // wir geben ihn aus, er löst ihn ein, die ID gehört ihm.
  //
  // Was er sticht: die Fünf-Zeichen-Grenze, die reservierte Liste, die
  // FSK-18-Grenze (der Nutzer sucht nichts aus — die ID ist von uns geprüft, ein
  // Kind darf ein Geschenk einlösen) und die 24-h-Sperrfrist. Was er NICHT
  // sticht: die Schimpfwort-Liste und die Einmaligkeit einer AL-ID.
  //
  // Der Code ist MITSIGNIERT (`<device_id>al_id_voucher<code><ts>`), wie beim
  // Wunsch die AL-ID: sonst ließe sich ein abgefangener Aufruf auf einen anderen
  // Gutschein umbiegen. Geprüft wie bei den übrigen verändernden
  // Identitäts-Aufrufen (vorab suppliedKeyAnchorError, dann
  // verifyIdentityOwnership); der Zeitstempel ist mitsigniert und muss frisch
  // sein (±5 min). Signiert wird der Code so, wie er ankommt — vereinheitlicht
  // wird erst nach der Prüfung.
  if (req.method === 'POST' && req.url === '/identity/redeem-al-id-voucher') {
    try {
      const body = await readBody(req);
      const { device_id, code, signature, timestamp, public_key_jwk } = JSON.parse(body);
      if (!device_id || !code || !signature || !timestamp) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'device_id, code, signature und timestamp erforderlich' }));
        return;
      }
      const voucherTsAge = Math.abs(Date.now() - new Date(timestamp).getTime());
      if (!Number.isFinite(voucherTsAge) || voucherTsAge > 5 * 60 * 1000) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_expired' }));
        return;
      }
      const voucherKeyErr = await suppliedKeyAnchorError(device_id, public_key_jwk);
      if (voucherKeyErr) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: voucherKeyErr, message: suppliedKeyAnchorMessage(voucherKeyErr) }));
        return;
      }
      const voucherDataToVerify = device_id + 'al_id_voucher' + code + timestamp;
      if (!(await verifyIdentityOwnership(device_id, signature, voucherDataToVerify, public_key_jwk))) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature', message: 'Einlösen nicht vom Konto-Inhaber autorisiert' }));
        return;
      }
      // Versuchs-Bremse, NACH dem Eigentümer-Nachweis: sonst könnte jeder mit einer
      // fremden device_id deren Einlösung blockieren (die Geräte-ID ist der
      // Fingerabdruck ihres eigenen Schlüssels, also kann niemand ein fremdes
      // Kontingent verbrennen).
      //
      // Was sie NICHT leistet: sie hält niemanden auf, der sich frische Identitäten
      // zieht — die sind gratis, und jede bringt ihre eigenen zehn Versuche mit.
      // Der Schutz gegen Durchprobieren ist allein die Code-Länge (60 Bit,
      // VOUCHER_CODE_LEN); die Bremse ist eine Höflichkeits-Schranke gegen ein
      // Konto, das aus Versehen oder Übermut dauerhaft Codes eintippt. Eine
      // IP-Bremse wie beim Support gibt es hier bewusst nicht: sie träfe eine
      // ganze Schule hinter einer NAT-Adresse und brächte gegen 60 Bit nichts.
      // 10 Versuche je Stunde sind für jedes Vertippen reichlich.
      const voucherNow = Date.now();
      const voucherTries = (voucherRedeemRateLimit.get(device_id) || []).filter((t) => t > voucherNow - 60 * 60 * 1000);
      if (voucherTries.length >= 10) {
        voucherRedeemRateLimit.set(device_id, voucherTries);
        res.writeHead(429, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'rate_limit' }));
        return;
      }

      const redeemed = changeAlIdForAccount(device_id, null, code);
      // Jeder Ablehnungsgrund einzeln, damit die App einen passenden Satz zeigen
      // kann statt „ging nicht". `blocked` steht hier nur als Notnagel: eine
      // Schimpfwort-AL-ID kommt schon beim Anlegen des Gutscheins nicht durch.
      const voucherStatus = {
        unknown_voucher: 404, voucher_used: 409, taken: 409, blocked: 400,
        storage_device: 403, no_al_id: 404,
      };
      if (redeemed.error || !redeemed.alId) {
        // Nur FEHLversuche zählen. Ein geglücktes Einlösen belastet das
        // Stunden-Kontingent nicht — es gibt danach ohnehin nichts mehr zu raten.
        voucherTries.push(voucherNow);
        voucherRedeemRateLimit.set(device_id, voucherTries);
        res.writeHead(voucherStatus[redeemed.error] || 500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: redeemed.error || 'change_failed' }));
        return;
      }
      // Geklappt: Schiefertafel wischen statt einen (meist leeren) Eintrag
      // stehen zu lassen. Der wäre sonst eine Spur „dieses Gerät hat sich mit
      // einem Gutschein beschäftigt", die bis zum nächsten Kehren liegen bliebe.
      // Ein Zurücksetzen per Erfolg ist unbedenklich — dafür braucht es einen
      // gültigen Code, und den errät niemand.
      voucherRedeemRateLimit.delete(device_id);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, al_id: redeemed.alId, changed_at: redeemed.changedAt }));
    } catch {
      res.writeHead(400); res.end();
    }
    return;
  }

  // ── POST /identity/al-id-available — ist dieser Wunsch zu haben? (1001b) ────
  // Body: { al_id }. Header `x-session-token`. Antwort { available, reason? }.
  //
  // Für die Sofort-Rückmeldung im Eingabefeld: der Mensch soll beim Tippen sehen,
  // ob seine Wunsch-ID zu haben ist, statt erst nach dem Abschicken.
  //
  // Warum KEINE Signatur, anders als beim Setzen: eine Signatur je Tastendruck
  // wäre bei einer WebAuthn-/Keystore-Identität ein Nutzer-Touch je Tastendruck.
  // Ausgewiesen wird sich deshalb mit dem Session-Token aus dem signierten
  // WS-Login (240e) — genau die Trag-Form, für die er gebaut ist. Kein neuer
  // Vertrauensanker, und offen im Netz steht der Endpunkt damit auch nicht: ohne
  // angemeldetes Konto ab FSK 18 kann niemand durchprobieren, welche AL-IDs es
  // gibt.
  //
  // Die Antwort ist eine Auskunft, keine Reservierung: zwischen „frei" und dem
  // Abschicken kann jemand schneller sein. Verbindlich entscheidet allein
  // /identity/wish-al-id in seiner Transaktion.
  if (req.method === 'POST' && req.url === '/identity/al-id-available') {
    try {
      const askerSession = resolveSessionToken(req.headers['x-session-token']);
      if (!askerSession || !askerSession.authOwner) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'session_token_required' }));
        return;
      }
      if (getAccountFsk(askerSession.deviceId) < 18) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'not_adult' }));
        return;
      }
      const { al_id } = JSON.parse(await readBody(req));
      const norm = normalizeWishAlId(al_id);
      if (norm.error) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ available: false, reason: norm.error }));
        return;
      }
      const candidate = 'AL-' + norm.core;
      const reason = alIdWordBlock(candidate) ? 'blocked' : (isAlIdTaken(candidate) ? 'taken' : null);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(reason ? { available: false, reason } : { available: true, al_id: candidate }));
    } catch {
      res.writeHead(400); res.end();
    }
    return;
  }

  // ── POST /identity/confirm-device — Gerät per EUDI bestätigen (Aufgabe 593a) ─
  // Hebt eudi_verified eines (neu hinzugefügten) Geräts auf 1 und gibt damit die
  // kritischen Aktionen frei. Body: { device_id, eudi_hash, signature, timestamp,
  // public_key_jwk? }.
  //
  // Bestätigungs-Nachweis: In der TESTPHASE genügt das Einkoppeln des eigenen
  // EUDI-Hash (Aras 585ai–585ao) — der Server prüft, dass das Gerät tatsächlich
  // unter genau diesem Hash verknüpft ist (isLinkedUnderEudi) UND den privaten
  // Geräte-Schlüssel besitzt (Signatur über `<id>device_confirm<hash><ts>`). Beim
  // Live-Gang ersetzt eine echte EUDI-Wallet-Challenge diesen Hash-Abgleich; die
  // Endpunkt-Form und das eudi_verified-Tor bleiben gleich.
  if (req.method === 'POST' && req.url === '/identity/confirm-device') {
    try {
      const body = await readBody(req);
      const { device_id, eudi_hash, signature, timestamp, public_key_jwk } = JSON.parse(body);
      if (!device_id || !eudi_hash || !signature || !timestamp) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'device_id, eudi_hash, signature, timestamp erforderlich' }));
        return;
      }
      const normalized = eudi_hash.trim();
      const tsAge = Math.abs(Date.now() - new Date(timestamp).getTime());
      if (!Number.isFinite(tsAge) || tsAge > 5 * 60 * 1000) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_expired' }));
        return;
      }
      // Der eingekoppelte Hash MUSS der echte Konto-Anker dieses Geräts sein —
      // sonst ist es kein gültiger EUDI-Nachweis (Testphase-Ersatz für die Wallet).
      if (!isLinkedUnderEudi(normalized, device_id)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'caller_not_linked_under_eudi', message: 'EUDI-Hash gehört nicht zu diesem Gerät' }));
        return;
      }
      // 717 (Welle C): Ein Speicher-Gerät (Nest) weist sich NIE als Person aus —
      // es besitzt zwar Hash + Schlüssel (gekoppeltes Konto-Gerät), aber
      // eudi_verified schaltet kritische Personen-Aktionen frei (Geräte entfernen,
      // Konto löschen). Ein kompromittiertes Nest dürfte sich sonst selbst
      // "bestätigen" und die Personen-Geräte aussperren.
      if (isStorageDeviceId(device_id)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'storage_cannot_confirm', message: 'Ein Speicher-Gerät weist sich nie als Person aus' }));
        return;
      }
      const keyErr = await suppliedKeyAnchorError(device_id, public_key_jwk);
      if (keyErr) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: keyErr, message: suppliedKeyAnchorMessage(keyErr) }));
        return;
      }
      const dataToVerify = device_id + 'device_confirm' + normalized + timestamp;
      const valid = await verifyIdentityOwnership(device_id, signature, dataToVerify, public_key_jwk);
      if (!valid) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature', message: 'Bestätigung nicht vom Geräte-Inhaber autorisiert' }));
        return;
      }
      db.run(
        `UPDATE eudi_identity_link SET eudi_verified = 1, last_seen_at = ?
         WHERE eudi_hash = ? AND device_id = ?`,
        [new Date().toISOString(), normalized, device_id]
      );
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, eudi_verified: true, linked_identities: listLinkedIdentities(normalized) }));
    } catch {
      res.writeHead(400); res.end();
    }
    return;
  }

  // ── POST /account/delete — Konto endgültig löschen (Aufgabe 1137a) ─────────
  // Signiert mit dem privaten Schlüssel der initiierenden Aregoland-ID.
  // Räumt alle Aregoland-IDs unter dem gemeinsamen EUDI-Hash; ohne EUDI nur die
  // initiierende ID. Identischer Code-Pfad wie Auto-Cleanup (1137c).
  if (req.method === 'POST' && req.url === '/account/delete') {
    try {
      const body = await readBody(req);
      const { device_id, signature, timestamp } = JSON.parse(body);
      if (!device_id || !signature || !timestamp) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'device_id, signature, timestamp erforderlich' }));
        return;
      }
      // Timestamp-Frische: 5 Minuten — Replay-Schutz
      const tsAge = Date.now() - new Date(timestamp).getTime();
      if (!Number.isFinite(tsAge) || tsAge < -5 * 60_000 || tsAge > 5 * 60_000) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'stale_timestamp' }));
        return;
      }
      const valid = await verifyEcdsaSignature(
        device_id, signature, device_id + 'delete-account' + timestamp
      );
      if (!valid) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      // Aufgabe 593a: kritische Aktion — nur ein EUDI-bestätigtes Gerät darf das
      // Konto löschen. Ein neu hinzugefügtes, unbestätigtes Gerät wird abgewiesen,
      // selbst wenn es die UI-Sperre umgeht.
      if (!isDeviceEudiVerified(device_id)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'device_not_verified', message: 'Gerät erst per EUDI bestätigen' }));
        return;
      }
      const result = await deleteAccountForUser(device_id, { reason: 'manual' });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, deleted_count: result.deleted_count }));
    } catch (err) {
      console.error('[Account-Delete] Fehler:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'delete_failed' }));
    }
    return;
  }

  // ── Room-Task-Attachments (1158e) — Presigned PUT/GET/DELETE für Nachweis-Blobs ──
  //
  // ABWURF-HINWEIS (Aras, 661): Dieser Hetzner-Plattform-Fallback ist eine
  // dauerhafte Server-Ablage und damit ein Verstoß gegen „Server speichert
  // nichts" (auch verschlüsselt). Aras hat ABWERFEN entschieden — aber erst
  // bei der Haus-Generalüberholung, jetzt nichts umbauen. Beim Haus-Umbau:
  // diesen ganzen Endpoint-Block, die Tabelle room_task_attachment_owners
  // und storage.js ersatzlos entfernen; Anhänge laufen dann nur noch über
  // Per-Haus-Speicher (client-direkt) bzw. Gerät-zu-Gerät. Nicht erweitern.
  //
  // Client verschlüsselt Foto/PDF lokal (AES-GCM-256), holt eine Presigned-URL
  // hier ab und PUT'tet den verschlüsselten Blob direkt zu Hetzner. Server
  // sieht weder Plaintext noch Schlüssel — die Schlüssel liegen im RoomTask-
  // Datenmodell und reisen über den Räume-Sync (selbst Ende-zu-Ende).
  //
  // Auth: x-aregoland-id-Header. Reicht aus, um Zufalls-Bots aus dem Bucket
  // zu halten — die eigentliche Privatsphäre der Inhalte garantiert die
  // clientseitige Verschlüsselung.
  //
  // Key-Format: room-task-attachments/<spaceId>/<attachmentId>
  // spaceId/attachmentId müssen Alphanumerisch+Bindestrich sein (Pfad-Safety).
  if (req.method === 'POST' && (
    req.url === '/room-task-attachments/upload-url' ||
    req.url === '/room-task-attachments/download-url' ||
    req.url === '/room-task-attachments/delete'
  )) {
    const action = req.url.split('/').pop(); // upload-url | download-url | delete
    try {
      const deviceId = req.headers['x-aregoland-id'];
      if (!deviceId || typeof deviceId !== 'string') {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'x-aregoland-id Header erforderlich' }));
        return;
      }
      const authRows = db.exec(
        `SELECT 1 FROM user_auth WHERE device_id = ?`,
        [deviceId]
      );
      if (!authRows.length || !authRows[0].values.length) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'device_id_not_found' }));
        return;
      }

      const body = await readBody(req);
      const parsed = JSON.parse(body || '{}');
      const safe = /^[A-Za-z0-9_-]+$/;

      if (action === 'upload-url') {
        const { spaceId, attachmentId, mimeType } = parsed;
        if (!spaceId || !attachmentId || !mimeType) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'spaceId, attachmentId, mimeType erforderlich' }));
          return;
        }
        if (!safe.test(spaceId) || !safe.test(attachmentId)) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'spaceId/attachmentId nur A-Z 0-9 _ -' }));
          return;
        }
        const s3Key = `room-task-attachments/${spaceId}/${attachmentId}`;
        // 208c: Hochlader pro s3Key festhalten — das Lösch-Recht wird unten
        // (delete-Zweig) darauf eingeschränkt. attachmentId ist zufällig, also
        // ist jeder s3Key genau einem Upload (und damit einem Hochlader) zugeordnet.
        // ON CONFLICT DO NOTHING (erster Mint gewinnt): sonst könnte ein Fremder,
        // der den s3Key über den whole_space-Sync kennt, eine zweite Upload-URL
        // für denselben Key holen und sich so zum „Hochlader" umschreiben — und
        // anschließend löschen. Re-Uploads des echten Hochladers nutzen eine neue
        // zufällige attachmentId (→ neuer s3Key), kollidieren also nie.
        db.run(
          `INSERT INTO room_task_attachment_owners (s3_key, uploader_id, created_at)
           VALUES (?, ?, ?)
           ON CONFLICT(s3_key) DO NOTHING`,
          [s3Key, deviceId, new Date().toISOString()]
        );
        // 536p: Nur noch der presigned Hetzner-Plattform-Fallback (Modell b).
        // Client lädt den encrypted-ciphertext direkt zum Eimer — KEIN Byte über
        // den Server. Eigene Haus-Speicher laufen client-direkt (536d/536k) und
        // erreichen diesen Endpoint gar nicht erst. Content-Type ist immer
        // octet-stream (verschlüsselter Brei). `provider` bleibt im Antwort-
        // Schema für ältere Clients, ist aber stets der Default.
        const url = await getUploadUrl(s3Key, 'application/octet-stream');
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, url, s3Key, provider: 'aregoland-hetzner' }));
        return;
      }

      if (action === 'download-url') {
        const { s3Key } = parsed;
        if (!s3Key || typeof s3Key !== 'string' || !s3Key.startsWith('room-task-attachments/')) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'gültiger s3Key (room-task-attachments/...) erforderlich' }));
          return;
        }
        // 536p: presigned Hetzner-Plattform-Fallback — Client GET'tet die
        // signierte Adresse direkt am Eimer, kein Byte über den Server.
        const url = await getFileUrl(s3Key);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, url, provider: 'aregoland-hetzner' }));
        return;
      }

      if (action === 'delete') {
        const { s3Key } = parsed;
        if (!s3Key || typeof s3Key !== 'string' || !s3Key.startsWith('room-task-attachments/')) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'gültiger s3Key (room-task-attachments/...) erforderlich' }));
          return;
        }
        // 208c: Nur der Hochlader darf löschen. Bei whole_space-Sichtbarkeit
        // kennt jedes Raum-Mitglied den s3Key — ohne diese Prüfung könnte ein
        // Fremder den Nachweis löschen. Der Lösch-Knopf in der Oberfläche zeigt
        // sich ohnehin nur dem Hochlader; hier wird es serverseitig erzwungen.
        // Vertraulichkeit ist davon unberührt (clientseitige Verschlüsselung,
        // siehe download-Zweig) — es geht allein um das Schreib-/Lösch-Recht.
        const ownerRows = db.exec(
          `SELECT uploader_id FROM room_task_attachment_owners WHERE s3_key = ?`,
          [s3Key]
        );
        const ownerId = ownerRows.length && ownerRows[0].values.length
          ? String(ownerRows[0].values[0][0])
          : null;
        // ownerId === null: vor 208c hochgeladen, kein Eigentums-Eintrag. Solche
        // Altbestände bleiben löschbar (kein Roster, um den Hochlader nachträglich
        // zu ermitteln); jeder neue Upload ist ab sofort gebunden.
        if (ownerId !== null && ownerId !== deviceId) {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'not_attachment_uploader' }));
          return;
        }
        // 536p: Default-Adapter (Hetzner) löscht den Plattform-Fallback-Blob.
        await deleteFile(s3Key);
        db.run(`DELETE FROM room_task_attachment_owners WHERE s3_key = ?`, [s3Key]);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, provider: 'aregoland-hetzner' }));
        return;
      }
    } catch (err) {
      console.error('[RoomTaskAttachments] Fehler:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'attachment_op_failed' }));
    }
    return;
  }

  // 536p: Server-Proxy /room-task-attachments/proxy/{upload,download} (208b)
  // ENTFERNT — das war der echte Byte-Durchlauf über den Server (Verstoß
  // gegen „Server speichert nichts"). Nicht-S3-Häuser übertragen ihre
  // Anhänge seit 536d client-direkt (space-attachment-transfer.ts); der
  // Server kennt nur noch den presigned Hetzner-Fallback (kein Byte-Pipe).

  // /fsk/generate + /fsk/redeem ENTFERNT (366ad). FSK-Senkung ist nicht mehr
  // selbst-freischaltbar — kein Code, kein Token, kein Einlösen. Freigaben
  // werden allein über die Hand-Liste MANUAL_FSK_APPROVALS gesetzt (siehe oben
  // bei der Konstante). Der Schutz-Antrag (Forgejo) bleibt im Client.

  // ── POST /fsk/heartbeat — Lebenszeichen des Hauses (Frist 30 Tage) ─────────
  //
  // Hält eine per Hand gesetzte FSK-Freigabe (MANUAL_FSK_APPROVALS) am Leben.
  // 366ad: Nur Häuser, die in der Freigabe-Liste stehen, haben überhaupt eine
  // Zeile (von reconcileFskApprovals angelegt) — alle anderen → 404 not_approved.
  // Eigentümer-Nachweis (199d): Der Absender MUSS der Gründer sein — ECDSA-
  // Signatur über `fsk-heartbeat|<space_id>|<gruender_id>|<ts>` (±5 min gegen
  // Replay, verifyIdentityOwnership). Die seedete Zeile hat gruender_id NULL →
  // der erste gültig signierte Heartbeat bindet den Gründer (Trust-on-first-use),
  // danach darf nur er das Lebenszeichen senden. So kann kein Fremder die
  // Freigabe eines toten Hauses künstlich am Leben halten.
  if (req.method === 'POST' && req.url === '/fsk/heartbeat') {
    try {
      const body = await readBody(req);
      const { space_id, gruender_id, signature, timestamp, gruender_public_key_jwk } = JSON.parse(body);
      if (!space_id || !gruender_id) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'space_id und gruender_id erforderlich' }));
        return;
      }
      // Eigentümer-Nachweis (199d): der Absender muss die gruender_id sein.
      if (!signature || typeof timestamp !== 'number' || !Number.isFinite(timestamp)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'signature_required' }));
        return;
      }
      if (Math.abs(Date.now() - timestamp) > 5 * 60 * 1000) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_skew' }));
        return;
      }
      const heartbeatCanonical = `fsk-heartbeat|${space_id}|${gruender_id}|${timestamp}`;
      const heartbeatJwk = gruender_public_key_jwk && typeof gruender_public_key_jwk === 'object' ? gruender_public_key_jwk : null;
      if (!(await verifyIdentityOwnership(gruender_id, signature, heartbeatCanonical, heartbeatJwk))) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      // Nur freigegebene Häuser (Hand-Liste) haben eine Zeile.
      if (!FSK_APPROVALS[space_id]) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'not_approved' }));
        return;
      }
      const rows = db.exec(`SELECT gruender_id FROM fsk_approved_spaces WHERE space_id = ?`, [space_id]);
      if (!rows.length || !rows[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'not_approved' }));
        return;
      }
      // Nur der eingetragene Gründer darf heartbeaten. Die seedete Zeile hat
      // gruender_id NULL → der erste gültige Heartbeat bindet sie.
      const storedGruenderId = rows[0].values[0][0];
      if (storedGruenderId && storedGruenderId !== gruender_id) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'nicht der Gründer dieses Raums' }));
        return;
      }
      const now = new Date().toISOString();
      db.run(`UPDATE fsk_approved_spaces SET letzter_heartbeat = ?, gruender_id = ? WHERE space_id = ?`, [now, gruender_id, space_id]);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    } catch {
      res.writeHead(400, cors); res.end();
    }
    return;
  }

  // ── GET /fsk/status/:id — FSK-Status eines Spaces prüfen ──────────────────
  //
  // 366ad: Freigegeben (FSK < 18) ist ein Haus nur, wenn es in der Hand-Liste
  // MANUAL_FSK_APPROVALS steht UND sein Lebenszeichen jünger als 30 Tage ist.
  // 30 Tage ohne Lebenszeichen → Haus inaktiv → Freigabe fällt live auf FSK 18
  // zurück (die Zeile wird dabei NICHT gelöscht, sonst würde ein Neustart sie
  // wiederbeleben — siehe reconcileFskApprovals).
  const fskStatusMatch = req.method === 'GET' && req.url?.match(/^\/fsk\/status\/(.+)$/);
  if (fskStatusMatch) {
    const spaceId = decodeURIComponent(fskStatusMatch[1]);
    // 524c: dieselbe Boden-Logik wie das Verzeichnis (effectiveApprovedFsk) —
    // eine Quelle der Wahrheit für „darf dieses Haus unter 18?".
    const effective = effectiveApprovedFsk(spaceId);
    const rows = db.exec(`SELECT letzter_heartbeat FROM fsk_approved_spaces WHERE space_id = ?`, [spaceId]);
    const letzter_heartbeat = rows.length && rows[0].values.length ? rows[0].values[0][0] : null;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ approved: effective < 18, fsk_stufe: effective, letzter_heartbeat }));
    return;
  }

  // ── DELETE /spaces/:id — Space aus öffentlicher Liste entfernen ─────────────
  //
  // Aufgabe 193b (Audit 6.15, Befund 2): Eigentümer-Nachweis. Vorher war die
  // einzige „Berechtigung" die Gleichheit der `gruender_id` im Body mit dem
  // gespeicherten Wert — und die gruender_id steht im öffentlichen Listing
  // (GET /spaces). Jeder konnte sie auslesen, zurückspielen und so JEDEN
  // öffentlichen Raum aus der Suche löschen. Jetzt MUSS der Absender beweisen,
  // dass er die `gruender_id` ist: ECDSA-Signatur über
  // `delete-space|<space_id>|<gruender_id>|<ts>` (±5 min gegen Replay), geprüft
  // via verifyIdentityOwnership. Die ID-Gleichheit bleibt zusätzlich bestehen.
  const deleteMatch = req.method === 'DELETE' && req.url?.match(/^\/spaces\/(.+)$/);
  if (deleteMatch) {
    try {
      const body = await readBody(req);
      const { gruender_id, signature, timestamp, gruender_public_key_jwk } = JSON.parse(body);
      const spaceId = decodeURIComponent(deleteMatch[1]);

      if (!gruender_id) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'gruender_id erforderlich' }));
        return;
      }
      // Eigentümer-Nachweis (193b): der Absender muss die gruender_id sein.
      if (!signature || typeof timestamp !== 'number' || !Number.isFinite(timestamp)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'signature_required' }));
        return;
      }
      if (Math.abs(Date.now() - timestamp) > 5 * 60 * 1000) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_skew' }));
        return;
      }
      const deleteCanonical = `delete-space|${spaceId}|${gruender_id}|${timestamp}`;
      const deleteJwk = gruender_public_key_jwk && typeof gruender_public_key_jwk === 'object' ? gruender_public_key_jwk : null;
      if (!(await verifyIdentityOwnership(gruender_id, signature, deleteCanonical, deleteJwk))) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }

      // Nur der Gründer darf seinen Space entfernen
      const existing = db.exec(`SELECT gruender_id FROM public_spaces WHERE space_id = ?`, [spaceId]);
      if (!existing.length || !existing[0].values.length) {
        res.writeHead(404); res.end(); return;
      }
      if (existing[0].values[0][0] !== gruender_id) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Nur der Gründer darf den Eintrag entfernen' }));
        return;
      }

      db.run(`DELETE FROM public_spaces WHERE space_id = ?`, [spaceId]);
      // Aufgabe 1207: Wenn der Gründer seinen öffentlichen Raum löscht, soll auch
      // die aktive Slug-URL (aregoland.eu/<slug>) verschwinden — sonst bleibt eine
      // tote URL stehen, die externe Besucher in den 404-Pfad rendert.
      try { db.run(`DELETE FROM public_space_urls WHERE space_id = ?`, [spaceId]); } catch {}

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    } catch {
      res.writeHead(400); res.end();
    }
    return;
  }

  // ── GET /push/vapid-public-key — öffentlicher VAPID-Schlüssel (350a) ──────────
  // Der Client holt sich damit den applicationServerKey für pushManager.subscribe.
  // Öffentlich und unsigniert: der Schlüssel ist per Definition öffentlich.
  if (req.method === 'GET' && req.url === '/push/vapid-public-key') {
    if (!vapidKeys) {
      res.writeHead(503, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'vapid_unavailable' }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ publicKey: vapidKeys.publicKey }));
    return;
  }

  // ── POST /push/register — Push-Token registrieren (ECDSA-signiert) (ARE-345) ──
  // Provider 'fcm' (native Hülle, token = FCM-Token) oder 'webpush' (Browser/PWA,
  // token = JSON.stringify der PushSubscription { endpoint, keys:{p256dh,auth} }) (350a).
  if (req.method === 'POST' && req.url === '/push/register') {
    try {
      const body = await readBody(req);
      const { device_id, token, provider, signature, timestamp, public_key_jwk, prefs } = JSON.parse(body);
      if (!device_id || !token || !provider || !signature || !timestamp) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'missing_fields' }));
        return;
      }
      if (provider !== 'fcm' && provider !== 'webpush') {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_provider' }));
        return;
      }
      // Web-Push: token muss ein gültiges Subscription-Objekt sein.
      if (provider === 'webpush') {
        let sub = null;
        try { sub = JSON.parse(token); } catch { /* invalid */ }
        if (!sub || !sub.endpoint || !sub.keys || !sub.keys.p256dh || !sub.keys.auth) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'invalid_subscription' }));
          return;
        }
      }
      const tsAge = Math.abs(Date.now() - new Date(timestamp).getTime());
      if (tsAge > 5 * 60 * 1000) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_expired' }));
        return;
      }
      const dataToVerify = device_id + token + timestamp;
      // 424l: verifyIdentityOwnership statt verifyEcdsaSignature — letzteres holt
      // den Schlüssel NUR aus onlineIdentityKeys (Gerät muss per WS online sein).
      // Die Registrierung feuert aber beim Vordergrund-Return, oft bevor der WS
      // steht → ~jeder zweite Versuch fiel als invalid_signature durch und das
      // Wake-Token landete nie in der DB. verifyIdentityOwnership prüft zuerst den
      // Online-Key und fällt dann auf den mitgelieferten, self-zertifizierenden
      // public_key_jwk zurück (Fingerabdruck == device_id), also WS-unabhängig.
      const valid = await verifyIdentityOwnership(device_id, signature, dataToVerify, public_key_jwk);
      if (!valid) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const now = Date.now();
      // 459f: Empfänger-Einstellungen mitspeichern, damit der Server den
      // zuverlässigen (system-angezeigten) Nachrichten-Push richtig formt:
      // Nachrichten an/aus, Töne, Anzeige-Stufe. Inhaltsfrei (nur Schalter/Stufe,
      // keine Kontakte). Fehlt `prefs`, gelten die datensparsamen Defaults
      // (Spalten-Defaults / 'none').
      // 535l: Ruhezeiten/Zeitzone werden NICHT mehr übernommen — der Server kennt
      // sie nicht und pusht bedingungslos; das Empfangsgerät unterdrückt lokal.
      const p = prefs && typeof prefs === 'object' ? prefs : {};
      const notifyMessages = p.messages === false ? 0 : 1;
      const notifySounds = p.sounds === false ? 0 : 1;
      const reveal = p.reveal === 'sender' || p.reveal === 'full' ? p.reveal : 'none';
      db.run(
        `INSERT OR REPLACE INTO push_tokens
           (device_id, token, provider, updated_at, notify_messages, notify_sounds, reveal)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [device_id, token, provider, now, notifyMessages, notifySounds, reveal]
      );
      // 876: Ein Push-Kanal gehört zu GENAU EINEM Konto — der neuesten Anmeldung.
      // Ein FCM-Token bzw. ein Web-Push-Abo hängt an EINER App-Installation, und
      // dort ist immer nur EIN Konto aktiv (Profile werden getauscht, nicht parallel
      // betrieben — `switchProfile`). Ohne diese Zeile bleibt der Anspruch einer
      // alten Geräte-ID auf denselben Kanal bis zum 90-Tage-Cleanup stehen: Wird ein
      // Handy zurückgesetzt und richtet sich neu ein, weckt der Server weiter die
      // TOTE Identität — das Handy zeigt „Es liegt etwas für dich an", während die
      // App gar kein Konto hat (Aras' Befund am Kind-Handy: „sieht neu aus, bekommt
      // aber Verwalter-Meldungen"). Die alte Zeile hätte niemand mehr abmelden
      // können: der Schlüssel, den DELETE /push/register verlangt, ging mit dem
      // Zurücksetzen verloren.
      db.run(`DELETE FROM push_tokens WHERE token = ? AND device_id != ?`, [token, device_id]);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    } catch {
      res.writeHead(500); res.end();
    }
    return;
  }

  // ── DELETE /push/register — Push-Token deregistrieren (ECDSA-signiert) (ARE-345) ──
  if (req.method === 'DELETE' && req.url === '/push/register') {
    try {
      const body = await readBody(req);
      const { device_id, token, signature, timestamp } = JSON.parse(body);
      if (!device_id || !token || !signature || !timestamp) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'missing_fields' }));
        return;
      }
      const tsAge = Math.abs(Date.now() - new Date(timestamp).getTime());
      if (tsAge > 5 * 60 * 1000) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_expired' }));
        return;
      }
      const dataToVerify = device_id + 'deregister' + timestamp;
      const valid = await verifyEcdsaSignature(device_id, signature, dataToVerify);
      if (!valid) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      db.run(`DELETE FROM push_tokens WHERE device_id = ? AND token = ?`, [device_id, token]);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    } catch {
      res.writeHead(500); res.end();
    }
    return;
  }

  // ── POST /push/wakeup — Leeren Wakeup-Push an Arego-ID senden (ARE-345) ──
  if (req.method === 'POST' && req.url === '/push/wakeup') {
    try {
      const body = await readBody(req);
      const { device_id, target_device_id, signature, timestamp, kind, public_key_jwk, test, delay_ms } = JSON.parse(body);
      if (!device_id || !target_device_id || !signature || !timestamp) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'missing_fields' }));
        return;
      }
      // ── Test-Benachrichtigung (Selbst-Test) ─────────────────────────────────
      // Ein Gerät schickt sich SELBST einen Weckruf, um zu prüfen, ob eine
      // Meldung ankommt (Einstellungen → Benachrichtigungen → Test). Genau
      // derselbe Weg wie ein echter Weckruf — nur zwei Zusätze:
      //   • `test` markiert ihn, damit das Empfangsgerät „Test-Benachrichtigung"
      //     statt „Neue Nachricht" zeigt (sonst suchte der Nutzer nach einer
      //     Nachricht, die es nie gab). Reines Routing-Tag wie `kind`, kein
      //     Inhalt, geht deshalb NICHT in die Signatur ein.
      //   • `delay_ms` schiebt den Versand ein paar Sekunden auf, damit der
      //     Nutzer die App zumachen/das Handy sperren kann — nur so testet er
      //     den Fall, um den es geht (Meldung am gesperrten Bildschirm). Die
      //     Wartezeit MUSS hier liegen: eine vom Handy weggeschaltete App wird
      //     eingefroren, ihr eigener Zeitgeber liefe nie ab.
      // NUR an das eigene Gerät: niemand kann einem fremden Gerät eine
      // „Test"-Meldung schicken oder ihm einen verzögerten Weckruf stellen.
      // EISERNE REGEL: nichts gespeichert — die Wartezeit ist ein reiner
      // Zeitgeber im Arbeitsspeicher (Server-Neustart in den Sekunden = Test
      // fällt aus, kein Nachholen), keine Zeile in der Datenbank.
      const isTest = test === true && device_id === target_device_id;
      const MAX_TEST_DELAY_MS = 30_000;
      const delayMs = isTest
        ? Math.min(Math.max(Math.floor(Number(delay_ms)) || 0, 0), MAX_TEST_DELAY_MS)
        : 0;
      // 746 (B2): Weck-Typ — inhaltsfreies Routing-Tag (wie callType), nur
      // durchgereicht, NICHTS gespeichert. Whitelist, damit nur bekannte Typen
      // ans Empfangsgerät gehen; alles andere fällt auf 'message' zurück. Geht
      // NICHT in die Signatur ein (kein schützenswertes Datum).
      // 'revoke' = STILLER Rückzugs-Weckruf (Aufgabe zurückgezogen/Termin abgesagt)
      // — das Empfangsgerät zeigt dafür bewusst keine Meldung, es holt nur nach.
      // 'deliver' = STILLER Rück-Weckruf „ich bin wach, schick jetzt" (956): Das
      // geweckte Gerät weckt damit den ABSENDER zurück, dessen App inzwischen
      // eingefroren/beendet ist und die wartende Nachricht sonst nicht losschicken
      // kann. Zeigt bewusst KEINE Meldung (wie 'sync'/'revoke') — er trägt keine
      // eigene Neuigkeit, er stößt nur die Zustellung an.
      const WAKEUP_KINDS = new Set(['message', 'file', 'contact', 'calendar', 'task', 'list', 'moment', 'space', 'family', 'guardian', 'revoke', 'deliver']);
      // 'reminder' setzt sonst NUR der Reminder-Ticker selbst (350b) — von außen
      // bliebe es draußen, damit niemand fremden Geräten eine „Erinnerung"
      // vortäuscht. Für den Selbst-Test ist es erlaubt: er geht ausschließlich
      // ans eigene Gerät und prüft damit auch den Erinnerungs-Kanal, der sonst
      // gar nicht testbar wäre (eigener Android-Kanal, eigene Lautstärke).
      const wakeKind = WAKEUP_KINDS.has(kind) || (isTest && kind === 'reminder') ? kind : 'message';
      const tsAge = Math.abs(Date.now() - new Date(timestamp).getTime());
      if (tsAge > 5 * 60 * 1000) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_expired' }));
        return;
      }
      // Rate Limiting: max 5 Wakeups/min — Test-Weckrufe zählen in ihren EIGENEN
      // Topf (max 3/min), damit ein paar Tests nicht das Weck-Budget für echte
      // Nachrichten aufbrauchen.
      const now = Date.now();
      const minuteAgo = now - 60_000;
      const rateMap = isTest ? pushTestWakeupRateLimit : pushWakeupRateLimit;
      const rateMax = isTest ? 3 : 5;
      if (!rateMap.has(device_id)) rateMap.set(device_id, []);
      const timestamps = rateMap.get(device_id).filter(t => t > minuteAgo);
      if (timestamps.length >= rateMax) {
        res.writeHead(429, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'rate_limit' }));
        return;
      }
      const dataToVerify = device_id + target_device_id + timestamp;
      // 876v: verifyIdentityOwnership statt verifyEcdsaSignature — letzteres holt
      // den Schlüssel NUR aus onlineIdentityKeys, das Gerät muss also per WS online
      // sein. Genau das ist beim Wecken oft nicht der Fall: Ein Weck-Ruf geht ja
      // gerade dann raus, wenn die Live-Zustellung NICHT griff — typisch direkt
      // nach dem Vordergrund-Return oder aus einem Hintergrund-Takt heraus, bevor
      // der eigene WS wieder steht. Folge im Feld (Aras' Diagnose, Deckblatt 923):
      // `wakeup typ=family ergebnis=403` im Dauer-Muster, dazwischen gingen andere
      // Weckrufe mit 200 durch — genau der Unterschied „WS stand gerade / stand
      // nicht". Der Client-Drossel (20 s je Ziel) verschluckt den Nachfolge-Versuch
      // dann als `gedrosselt`, also fiel der Weck-Ruf ganz aus.
      //
      // Das ist derselbe Fix, den /push/register, /push/call, /push/cancel und
      // /push/sync-wakeup mit 424l bekamen; /push/wakeup war als EINZIGER
      // Push-Endpunkt auf dem alten strengen Pfad stehen geblieben. Kein neues
      // Vertrauen: der mitgelieferte Schlüssel ist selbst-zertifizierend (sein
      // Fingerabdruck MUSS die device_id ergeben), das Rate-Limit bleibt.
      const valid = await verifyIdentityOwnership(device_id, signature, dataToVerify, public_key_jwk);
      if (!valid) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      // Push-Tokens des Ziels + dessen gespiegelte Benachrichtigungs-Einstellungen
      // laden (459f).
      const rows = db.exec(
        `SELECT token, provider, notify_messages, notify_sounds, reveal
           FROM push_tokens WHERE device_id = ?`,
        [target_device_id]
      );
      if (!rows.length || !rows[0].values.length) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        // `no_tokens` ist beim Test-Weckruf die wichtigste Antwort: dieses Gerät
        // ist gar nicht für Weckrufe angemeldet — dann kann NIE etwas ankommen,
        // und der Nutzer soll genau das lesen statt „Test kaputt".
        res.end(JSON.stringify({ ok: true, pushed: 0, reason: 'no_tokens' }));
        timestamps.push(now);
        rateMap.set(device_id, timestamps);
        return;
      }
      // 746 (finalisiert 497r): reines, INHALTSFREIES Daten-Wecksignal
      // {_t:'wakeup', kind:'message'} — KEIN Server-Benachrichtigungsblock mehr.
      // Die generische Meldung „Neue Nachricht" baut jetzt durchgängig das
      // EMPFANGSGERÄT selbst (native Hülle: WakeupNotifier; Web: Service Worker),
      // aus dem `kind` — dort greifen auch die lokalen Schalter (Nachrichten/Töne/
      // Ruhezeit). Vorher schickte der Server eine fertige „Neue Nachricht" an den
      // Kanal `aregoland_messages`, den es in der nativen Hülle nie gab → Android
      // verwarf sie lautlos (genau Aras' „kommt nichts"). Ein data-Push mit HIGH-
      // Priority weckt die App auch aus dem Tiefschlaf, sodass ihr FCM-Dienst die
      // Meldung posten kann.
      // 535l: Der Server prüft KEINE Ruhezeit/Schalter mehr (er kennt sie nicht).
      //   Er pusht bedingungslos und inhaltsfrei; das Empfangsgerät entscheidet.
      // maxReveal wird weiter zurückgegeben (Client-Vertrag für die spätere
      // Opt-in-Anreicherungs-Stufe); der Inhalt läuft NIE über den Server.
      const revealRank = { none: 0, sender: 1, full: 2 };
      let pushed = 0;
      let maxReveal = 'none';
      // 956: Der Paar-Raum Absender↔Empfänger — dieselbe Ableitung wie in der App
      // (`deriveRoomId`: beide Arego-IDs sortiert, mit ':' verbunden). Er reist NICHT
      // im Klartext mit: über Google geht nur die verschleierte Kennung (`rn`/`rt`,
      // pro Push frisch, siehe blindCallRoom), über Web-Push der Klartext (die
      // Nutzlast ist dort nach RFC 8291 für den Vermittler unlesbar) — genau die
      // Aufteilung, die der Anruf-Weckruf seit 905a nutzt.
      //
      // WOFÜR: Ohne ihn weiß das geweckte Gerät nur DASS jemand etwas für es hat,
      // nicht WER. Genau das brauchte es aber: Die Nachricht liegt beim Absender
      // und fließt nur P2P — schläft dessen App inzwischen, kann sie niemand mehr
      // anstoßen, und die Meldung stand ohne Nachricht da. Mit dem Raum weckt der
      // Empfänger den Absender zurück (kind 'deliver').
      //
      // Beim Selbst-Test (Absender == Ziel) gibt es keinen Gegenüber — dann bleibt
      // es beim reinen Wecksignal. EISERNE REGEL: nichts davon wird gespeichert,
      // der Raum entsteht hier aus den beiden ohnehin übergebenen Kennungen.
      const pairRoom = device_id === target_device_id
        ? null
        : [device_id, target_device_id].sort().join(':');
      const deliver = async () => {
        for (const [token, provider, , , reveal] of rows[0].values) {
          try {
            if (provider === 'fcm') {
              const level = reveal === 'sender' || reveal === 'full' ? reveal : 'none';
              if (revealRank[level] > revealRank[maxReveal]) maxReveal = level;
              const r = await sendFcmWakeup(token, wakeKind, null, isTest, pairRoom ? blindCallRoom(pairRoom) : null);
              // NUR zählen, was Google angenommen hat. Vorher zählte jeder
              // Versuch als Erfolg — der Test-Weckruf meldete „gesendet", auch
              // wenn gar nichts rausging, und der Nutzer suchte den Fehler auf
              // seinem Handy statt hier.
              if (r?.ok) pushed++;
              // Totes Token (404 UNREGISTERED — App weg / Gerät zurückgesetzt)
              // sofort abräumen, wie es der Web-Push-Zweig und /push/sync-wakeup
              // längst tun. Dieser Zweig warf das Ergebnis weg: die Leiche blieb
              // liegen und wurde bei jedem Weckruf erneut angeschrieben.
              else if (r?.gone) db.run(`DELETE FROM push_tokens WHERE device_id = ? AND token = ?`, [target_device_id, token]);
            } else if (provider === 'webpush' && vapidKeys) {
              const r = await sendWebPush(
                JSON.parse(token),
                isTest
                  ? { _t: 'wakeup', kind: wakeKind, test: true }
                  // 956: Der Paar-Raum im Klartext — die Web-Push-Nutzlast ist nach
                  // RFC 8291 für den Vermittler unlesbar verschlüsselt, hier fällt
                  // also nichts ab (gleiche Aufteilung wie beim Anruf, 905a).
                  : { _t: 'wakeup', kind: wakeKind, ...(pairRoom ? { room: pairRoom } : {}) },
                vapidKeys,
              );
              if (r.ok) pushed++;
              // Erloschenes Abo (404/410) sofort entfernen — hält die Tabelle sauber.
              else if (r.gone) db.run(`DELETE FROM push_tokens WHERE device_id = ? AND token = ?`, [target_device_id, token]);
            }
          } catch {
            // Token/Abo möglicherweise ungültig — nicht löschen, Cleanup erledigt das
          }
        }
      };
      timestamps.push(now);
      rateMap.set(device_id, timestamps);
      if (delayMs > 0) {
        // Verzögerter Test-Weckruf: sofort quittieren, damit die App dem Nutzer
        // den Countdown zeigen kann („jetzt Handy sperren"), und erst nach der
        // Wartezeit tatsächlich pushen. Der Zeitgeber lebt nur im
        // Arbeitsspeicher — nichts wird gespeichert (eiserne Regel).
        // Das Ergebnis des verzögerten Versands lief bisher ins Leere: die
        // Antwort ist längst raus, und `catch(() => {})` verschluckte auch einen
        // Totalausfall. Bei „Test gedrückt, nichts kam an" war damit nicht
        // unterscheidbar, ob der Push rausging oder still starb. Darum eine
        // ZÄHLER-Zeile — wie bei /push/call: nur Stückzahlen, ausdrücklich KEINE
        // Geräte-ID, kein Ziel, kein Inhalt (eiserne Regel).
        setTimeout(() => {
          deliver()
            .then(() => console.log(`[push/wakeup] Test-Weckruf verzögert zugestellt: tokens=${rows[0].values.length} pushed=${pushed}`))
            .catch(() => console.log('[push/wakeup] Test-Weckruf verzögert FEHLGESCHLAGEN'));
        }, delayMs).unref();
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, scheduled: true, delayMs, tokens: rows[0].values.length }));
        return;
      }
      await deliver();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      // `reveal` zurückgeben, damit der Absender beim NÄCHSTEN Wecksignal an dieses
      // Ziel weiß, ob er Absender/Inhalt überhaupt mitschicken soll (459f-Opt-in,
      // client-seitig gecacht — Erstkontakt bleibt so von selbst inhaltsfrei).
      res.end(JSON.stringify({ ok: true, pushed, reveal: maxReveal }));
    } catch {
      res.writeHead(500); res.end();
    }
    return;
  }

  // ── POST /push/sync-wakeup — STILLER Geräte-Abgleich-Weckruf an EIGENE Geräte (483g) ──
  // Weckt ein anderes verknüpftes Gerät DESSELBEN Nutzers, damit es online kommt
  // und sich im device-sync-Raum trifft (Profil/Kontakte/Kalender/… per P2P
  // nachziehen). STRIKT inhaltsfrei: nur ein stilles { _t:'wakeup', kind:'sync' }
  // — KEINE sichtbare Benachrichtigung (anders als /push/wakeup, das ein
  // „Neue Nachricht" zeigen kann). Der Server speichert NICHTS (Eiserne Regel):
  // er löst nur den Plattform-Push aus. Signatur-Vertrag identisch zu /push/wakeup
  // (device_id + target_device_id + timestamp), aber self-zertifizierend (424l,
  // optionaler public_key_jwk) — der Weckruf feuert beim App-Start, oft vor dem
  // WS-Beweis des Schlüssels. Der Server prüft nur die Unterschrift, nicht die
  // Verwandtschaft — ein stiller Weckruf ist weniger missbrauchbar als der
  // Nachrichten-Weckruf und folgt demselben Muster.
  if (req.method === 'POST' && req.url === '/push/sync-wakeup') {
    try {
      const body = await readBody(req);
      const { device_id, target_device_id, signature, timestamp, public_key_jwk } = JSON.parse(body);
      if (!device_id || !target_device_id || !signature || !timestamp) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'missing_fields' }));
        return;
      }
      const tsAge = Math.abs(Date.now() - new Date(timestamp).getTime());
      if (tsAge > 5 * 60 * 1000) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_expired' }));
        return;
      }
      // Eigenes Rate-Limit (getrennt vom Nachrichten-Weckruf): max 5/min pro Sender.
      const now = Date.now();
      const minuteAgo = now - 60_000;
      if (!pushSyncWakeupRateLimit.has(device_id)) pushSyncWakeupRateLimit.set(device_id, []);
      const timestamps = pushSyncWakeupRateLimit.get(device_id).filter(t => t > minuteAgo);
      if (timestamps.length >= 5) {
        res.writeHead(429, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'rate_limit' }));
        return;
      }
      // Self-zertifizierend (424l): der Weckruf feuert beim App-Start, oft BEVOR
      // ein WS den Schlüssel des Senders bewiesen hat. Mit mitgeliefertem Public-
      // Key prüft der Server gegen den Schlüssel, dessen Fingerabdruck die
      // device_id IST — unabhängig vom WS-Zustand.
      const dataToVerify = device_id + target_device_id + timestamp;
      const valid = await verifyIdentityOwnership(device_id, signature, dataToVerify, public_key_jwk);
      if (!valid) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const rows = db.exec(
        `SELECT token, provider FROM push_tokens WHERE device_id = ?`,
        [target_device_id]
      );
      timestamps.push(now);
      pushSyncWakeupRateLimit.set(device_id, timestamps);
      if (!rows.length || !rows[0].values.length) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, pushed: 0, reason: 'no_tokens' }));
        return;
      }
      let pushed = 0;
      for (const [token, provider] of rows[0].values) {
        try {
          if (provider === 'fcm') {
            // Stilles data-Wecksignal (kind:'sync') — KEIN notification-Block, also
            // keine sichtbare Meldung; die native Hülle weckt nur die WebView, die
            // den device-sync-Kanal neu verbindet.
            await sendFcmWakeup(token, 'sync');
            pushed++;
          } else if (provider === 'webpush' && vapidKeys) {
            const r = await sendWebPush(JSON.parse(token), { _t: 'wakeup', kind: 'sync' }, vapidKeys);
            if (r.ok) pushed++;
            else if (r.gone) db.run(`DELETE FROM push_tokens WHERE device_id = ? AND token = ?`, [target_device_id, token]);
          }
        } catch {
          // Token/Abo evtl. ungültig — Cleanup erledigt das, hier nicht löschen.
        }
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, pushed }));
    } catch {
      res.writeHead(500); res.end();
    }
    return;
  }

  // ── POST /push/call — High-Priority-Anruf-Push an Arego-ID (84a) ────────────
  // Weckt das geschlossene/gesperrte Gerät des Angerufenen für einen eingehenden
  // Anruf. Inhaltsfrei (Variante A): nur { _t:'call' } + Routing — KEIN Name/Foto.
  // 905a: Über Google geht die Raum-ID nur noch als kurzlebige Zufalls-Kennung
  // (`rn`/`rt`, siehe blindCallRoom); der Web-Push-Weg trägt sie weiter im
  // Klartext, dort ist die Nutzlast nach RFC 8291 ohnehin unlesbar.
  // KINDERSCHUTZ (550a): Wer wen anrufen DARF (Kontakt-/FSK-Treppe) entscheidet das
  // EMPFÄNGER-Gerät — der Server kennt keine Kontakte und gatet nicht nach Beziehung.
  // Ein Unbekannter, der die ID kennt, kann zwar wecken — das Kind-Gerät verwirft den
  // Anruf bei FSK 0/6 aber sofort (kein Klingeln).
  // Der Server respektiert hier nur den Verwalter-Hauptschalter `calls_enabled` — und
  // zwar für BEIDE Seiten (786): fürs angerufene Kind (wird nicht geweckt) wie fürs
  // anrufende (kann nicht wecken). Das ist je ein Bit über das Kind selbst, KEINE
  // Kontaktliste.
  if (req.method === 'POST' && req.url === '/push/call') {
    try {
      const body = await readBody(req);
      const { device_id, target_device_id, room, signature, timestamp, public_key_jwk, callType: rawCallType } = JSON.parse(body);
      // 448ab: Anruf-Art durchreichen (audio/video), damit die native
      // Benachrichtigung des Empfängers „Eingehender Videoanruf" zeigt. Nur
      // Routing-Metadatum, NICHT signiert — Fremdwert auf 'audio' normalisieren.
      const callType = rawCallType === 'video' ? 'video' : 'audio';
      if (!device_id || !target_device_id || !room || !signature || !timestamp) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'missing_fields' }));
        return;
      }
      const tsAge = Math.abs(Date.now() - new Date(timestamp).getTime());
      if (tsAge > 5 * 60 * 1000) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_expired' }));
        return;
      }
      // Rate Limiting: max 5 Anruf-Pushes/min pro Anrufer
      const now = Date.now();
      const minuteAgo = now - 60_000;
      if (!pushCallRateLimit.has(device_id)) pushCallRateLimit.set(device_id, []);
      const timestamps = pushCallRateLimit.get(device_id).filter(t => t > minuteAgo);
      if (timestamps.length >= 5) {
        res.writeHead(429, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'rate_limit' }));
        return;
      }
      // Anrufer-Signatur prüfen (424l: WS-unabhängig, siehe /push/register)
      const dataToVerify = device_id + target_device_id + room + timestamp;
      const valid = await verifyIdentityOwnership(device_id, signature, dataToVerify, public_key_jwk);
      if (!valid) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      // ── KINDERSCHUTZ — vor dem Push prüfen ──────────────────────────────────
      // 550a: Der Server gatet NICHT mehr nach Kontakt (er weiß nichts über „wer mit
      // wem"). Das Anruf-Gate liegt jetzt allein auf dem Empfänger-Gerät
      // (Kontaktliste: FSK 0/6 nur Verwalter-Kontakte, ab FSK 12 entscheidet das
      // Kind). Hier bleibt nur der grobe Verwalter-Hauptschalter `calls_enabled`:
      // hat der Verwalter Anrufe für dieses Kind ganz abgeschaltet, weckt der Server
      // es gar nicht erst. Das ist ein Bit über das Kind selbst, KEINE Kontaktliste.
      const authRows = db.exec(
        `SELECT guardian_1, guardian_2, calls_enabled FROM user_auth WHERE device_id = ?`,
        [target_device_id]
      );
      const arow = authRows.length && authRows[0].values.length ? authRows[0].values[0] : null;
      const v1 = arow ? arow[0] : null;
      const v2 = arow ? arow[1] : null;
      // 987b: Ab FSK 12 zählt der eingefrorene Verwalter-Wert nicht mehr — sonst
      // bliebe ein mit 11 abgeschaltetes Anrufen für immer aus, weil der Verwalter
      // den Schalter ab 12 nicht mehr umlegen darf. Effektiver Wert statt Spalte.
      const callsEnabled = arow
        ? (effectiveChildSwitches(target_device_id, undefined, arow[2], undefined).calls_enabled ? 1 : 0)
        : 1;
      const isChildTarget = !!(v1 || v2);
      if (isChildTarget && callsEnabled === 0) {
        // Anrufe für dieses Kind vom Verwalter ganz abgeschaltet → kein Push.
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'calls_disabled' }));
        return;
      }
      // 786: Auch den ANRUFER prüfen. „Anrufe aus" heißt ausnahmslos aus — das
      // Kind wird nicht angeklingelt UND kann selbst nicht rausrufen. Vorher galt
      // der Schalter nur für den Angerufenen, ein Kind konnte also trotz „aus"
      // selbst anrufen. `device_id` ist hier signatur-geprüft (verifyIdentityOwnership
      // oben), diese Sperre ist damit nicht vom Gerät aus umgehbar — anders als die
      // Geräte-Prüfung, die nur auf Vertrauen beruht.
      // Kein neues Server-Wissen: dasselbe Bit über dasselbe Kind, das der Server
      // für den Angerufenen ohnehin schon liest. Er lernt nichts über „wer mit wem".
      const callerRows = db.exec(
        `SELECT guardian_1, guardian_2, calls_enabled FROM user_auth WHERE device_id = ?`,
        [device_id]
      );
      const crow = callerRows.length && callerRows[0].values.length ? callerRows[0].values[0] : null;
      const isChildCaller = !!(crow && (crow[0] || crow[1]));
      // 987b: wie beim Angerufenen — ab FSK 12 gilt der effektive Wert.
      const callerCallsEnabled = crow
        ? (effectiveChildSwitches(device_id, undefined, crow[2], undefined).calls_enabled ? 1 : 0)
        : 1;
      if (isChildCaller && callerCallsEnabled === 0) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'calls_disabled' }));
        return;
      }
      // Push-Tokens ALLER Geräte des Angerufenen laden (Multi-Device via EUDI-Link).
      const targetIds = [...getLinkedDeviceIds(target_device_id)];
      const placeholders = targetIds.map(() => '?').join(',');
      const rows = db.exec(
        `SELECT token, provider FROM push_tokens WHERE device_id IN (${placeholders})`,
        targetIds
      );
      timestamps.push(now);
      pushCallRateLimit.set(device_id, timestamps);
      if (!rows.length || !rows[0].values.length) {
        // 424: Ziel hat KEINEN registrierten Wake-Token → geschlossene App kann
        // nicht geweckt werden. Häufigste Ursache, dass „Anruf bei zu" nicht geht.
        // 538g: datensparsam protokollieren (nur Zähler, keine IDs/Räume).
        console.log(`[push/call] devices=${targetIds.length} tokens=0 pushed=0 reason=no_tokens`);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, pushed: 0, reason: 'no_tokens' }));
        return;
      }
      let pushed = 0;
      const fails = [];
      for (const [token, provider] of rows[0].values) {
        try {
          if (provider === 'fcm') {
            // 538g: FCM-Ergebnis auswerten — nur bei echter Annahme (200) zählen.
            const r = await sendFcmCall(token, room, 'ring', callType);
            if (r && r.ok) pushed++;
            else fails.push(`fcm:${r ? r.status : '?'}`);
          } else if (provider === 'webpush' && vapidKeys) {
            const r = await sendWebPush(JSON.parse(token), { _t: 'call', room: String(room), callType }, vapidKeys);
            if (r.ok) pushed++;
            else fails.push(`webpush:${r.gone ? 'gone' : 'err'}`);
            // token ist global eindeutig (Endpoint+Keys) → Löschen nach Endpoint genügt.
            if (!r.ok && r.gone) db.run(`DELETE FROM push_tokens WHERE token = ?`, [token]);
          }
        } catch (err) {
          // Token/Abo evtl. ungültig — nicht löschen, Cleanup erledigt das
          fails.push('throw');
        }
      }
      // 538g: datensparsame Diagnose-Zeile — nur Zähler + FCM/WebPush-Statuscodes,
      // KEINE device_ids, KEIN room (Eiserne Regel: kein Server-Wissen über Inhalte).
      const tokenCount = rows[0].values.length;
      console.log(`[push/call] devices=${targetIds.length} tokens=${tokenCount} pushed=${pushed}${fails.length ? ' fails=' + fails.join(',') : ''}`);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, pushed }));
    } catch {
      res.writeHead(500); res.end();
    }
    return;
  }

  // ── POST /call/guardian-targets — lebende Verwalter-/Kind-Geräte auflösen (635 Schicht 1) ──
  // Bindet einen Anruf an einen VERWALTER (oder ein Kind) an dessen server-aufgelösten
  // LEBENDEN Geräte-Verbund statt an der beim Kontakt eingefrorenen Geräte-ID. Wandert
  // die lebende Identität auf ein anderes Gerät, war die Person bisher still
  // unerreichbar (Befund #25). Reine Presence/Signaling-Auflösung für eine BERECHTIGTE,
  // server-autoritative Beziehung (Kind↔Verwalter, Kinderschutz-Ausnahme).
  //
  // EISERNE REGEL: Der Endpunkt LÖST nur auf — er persistiert NICHTS (kein Kontakt,
  // keine Liste, kein Verzeichnis, auch nicht verschlüsselt). Die zurückgegebenen
  // Geräte-IDs stammen live aus dem schon bestehenden EUDI-Anker (eudi_identity_link),
  // der die einzige gewollte Server-Tatsache hier ist.
  if (req.method === 'POST' && req.url === '/call/guardian-targets') {
    try {
      const body = await readBody(req);
      const { device_id, target_device_id, signature, timestamp, public_key_jwk } = JSON.parse(body);
      if (!device_id || !target_device_id || !signature || !timestamp) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'missing_fields' }));
        return;
      }
      const tsAge = Math.abs(Date.now() - new Date(timestamp).getTime());
      if (tsAge > 5 * 60 * 1000) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_expired' }));
        return;
      }
      // Anrufer-Signatur prüfen (424l-Muster: WS-unabhängig, self-zertifizierender Key).
      const dataToVerify = device_id + target_device_id + timestamp;
      const valid = await verifyIdentityOwnership(device_id, signature, dataToVerify, public_key_jwk);
      if (!valid) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      // Rate Limiting: max 20 Auflösungen/min pro Aufrufer.
      const gtNow = Date.now();
      const gtMinuteAgo = gtNow - 60_000;
      const gtTimestamps = (guardianTargetsRateLimit.get(device_id) || []).filter(t => t > gtMinuteAgo);
      if (gtTimestamps.length >= 20) {
        res.writeHead(429, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'rate_limit' }));
        return;
      }
      gtTimestamps.push(gtNow);
      guardianTargetsRateLimit.set(device_id, gtTimestamps);
      // ── AUTORISIEREN: nur die berechtigte Kind↔Verwalter-Beziehung (beide Richtungen) ──
      // Richtung A: target ist Verwalter des requesters (Kind ruft Verwalter an).
      //   → in den guardian_1/2 des requesters steckt target (oder ein verknüpftes
      //     Gerät desselben Verwalter-Menschen).
      let authorized = false;
      const reqRows = db.exec(
        `SELECT guardian_1, guardian_2 FROM user_auth WHERE device_id = ?`,
        [device_id]
      );
      if (reqRows.length && reqRows[0].values.length) {
        const [rv1, rv2] = reqRows[0].values[0];
        if (isGuardianMatch(target_device_id, rv1, rv2)) authorized = true;
      }
      // Richtung B: requester ist Verwalter des targets (Verwalter ruft Kind an).
      if (!authorized) {
        const tgtRows = db.exec(
          `SELECT guardian_1, guardian_2 FROM user_auth WHERE device_id = ?`,
          [target_device_id]
        );
        if (tgtRows.length && tgtRows[0].values.length) {
          const [tv1, tv2] = tgtRows[0].values[0];
          if (isGuardianMatch(device_id, tv1, tv2)) authorized = true;
        }
      }
      if (!authorized) {
        // Keine berechtigte Verwalter-Beziehung → keine Auflösung. Normale Kontakte
        // laufen über den Konto-Schlüssel-Pfad (Schicht 2), nicht hierüber.
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'not_authorized' }));
        return;
      }
      // Alle Geräte des Verbunds — EUDI-Cluster PLUS AL-ID-Geschwister
      // (getAccountLinkedDeviceIds), live abgeleitet, NICHTS gespeichert.
      // Support #64 (726 AA): Der Client speist die Antwort beim Start proaktiv als
      // Familien-Verbund-Anker (App.tsx 739e → resolveGuardianTargets →
      // registerFamilyVerbund) — dieser Pfad läuft NACHWEISLICH bei jedem Login
      // (POST /call/guardian-targets 200 in der Nutzer-Diagnose), anders als der
      // auth_ok-family_verbuende-Pfad, der bei Mia offenbar nicht faltete. Nur mit
      // den AL-ID-Geschwistern enthält die Gruppe auch das aus dem EUDI-Cluster
      // gefallene Alt-/Geister-Gerät (nur al_id_registry) — sonst bleibt der
      // Verwalter beim Kind doppelt. Ein solches Alt-Gerät ist als Anruf-Ziel ein
      // stiller Toter Zweig (offline/kein Push-Token) — akzeptiert für die Faltung;
      // reine Speicher-/Nest-Geräte bleiben via is_storage_device=0 ausgeschlossen.
      const targets = [...getAccountLinkedDeviceIds(target_device_id)];
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, targets }));
    } catch {
      res.writeHead(500); res.end();
    }
    return;
  }

  // ── POST /push/cancel — Anruf zurücknehmen (424n) ───────────────────────────
  // Der Anrufer hat aufgelegt, BEVOR der Angerufene angenommen hat. Schickt einen
  // High-Priority { _t:'callcancel' } an alle Geräte des Angerufenen, damit
  // die noch klingelnde Benachrichtigung weggeräumt wird (sonst klingelt das
  // geschlossene/gesperrte Gerät endlos weiter). Inhaltsfrei wie /push/call.
  // KEIN Kinderschutz-Gate: zurücknehmen ist harmlos und soll IMMER durchgehen —
  // wer weckt, darf auch wieder verstummen lassen. Signatur-Vertrag identisch zu
  // /push/call (device_id + target_device_id + room + timestamp).
  if (req.method === 'POST' && req.url === '/push/cancel') {
    try {
      const body = await readBody(req);
      const { device_id, target_device_id, room, signature, timestamp, public_key_jwk } = JSON.parse(body);
      if (!device_id || !target_device_id || !room || !signature || !timestamp) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'missing_fields' }));
        return;
      }
      const tsAge = Math.abs(Date.now() - new Date(timestamp).getTime());
      if (tsAge > 5 * 60 * 1000) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_expired' }));
        return;
      }
      // Anrufer-Signatur prüfen (424l: WS-unabhängig, identisch zu /push/call).
      const dataToVerify = device_id + target_device_id + room + timestamp;
      const valid = await verifyIdentityOwnership(device_id, signature, dataToVerify, public_key_jwk);
      if (!valid) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const targetIds = [...getLinkedDeviceIds(target_device_id)];
      const placeholders = targetIds.map(() => '?').join(',');
      const rows = db.exec(
        `SELECT token, provider FROM push_tokens WHERE device_id IN (${placeholders})`,
        targetIds
      );
      let pushed = 0;
      if (rows.length && rows[0].values.length) {
        for (const [token, provider] of rows[0].values) {
          try {
            if (provider === 'fcm') {
              await sendFcmCall(token, room, 'cancel');
              pushed++;
            } else if (provider === 'webpush' && vapidKeys) {
              const r = await sendWebPush(JSON.parse(token), { _t: 'callcancel', room: String(room) }, vapidKeys);
              if (r.ok) pushed++;
              else if (r.gone) db.run(`DELETE FROM push_tokens WHERE token = ?`, [token]);
            }
          } catch {
            // Token/Abo evtl. ungültig — Cleanup erledigt das
          }
        }
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, pushed }));
    } catch {
      res.writeHead(500); res.end();
    }
    return;
  }

  // ── POST /push/reject — Anruf abgelehnt, Anrufer verstummen lassen (440an) ──
  // Gegenstück zu /push/cancel: Der ANGERUFENE hat abgelehnt. Schickt einen
  // High-Priority { _t:'callreject' } an alle Geräte des ANRUFERS, damit
  // dessen Wähl-/Klingel-Bildschirm sofort aufhört und „Anruf abgelehnt" zeigt —
  // zuverlässig auch dann, wenn die P2P-Verbindung zwischen beiden noch nicht
  // stand und das Ablehnen-Signal über den P2P-Kanal nicht durchkam (Aras 440al:
  // beim Anrufer klingelte es weiter + „versuch nochmal"-Toast). KEIN
  // Kinderschutz-Gate (harmlos, soll immer durchgehen). Signatur-Vertrag identisch
  // zu /push/call (device_id + target_device_id + room + timestamp); device_id ist
  // hier der Angerufene, target_device_id der Anrufer.
  if (req.method === 'POST' && req.url === '/push/reject') {
    try {
      const body = await readBody(req);
      const { device_id, target_device_id, room, signature, timestamp, public_key_jwk } = JSON.parse(body);
      if (!device_id || !target_device_id || !room || !signature || !timestamp) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'missing_fields' }));
        return;
      }
      const tsAge = Math.abs(Date.now() - new Date(timestamp).getTime());
      if (tsAge > 5 * 60 * 1000) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_expired' }));
        return;
      }
      // Angerufenen-Signatur prüfen (424l: WS-unabhängig, identisch zu /push/call).
      const dataToVerify = device_id + target_device_id + room + timestamp;
      const valid = await verifyIdentityOwnership(device_id, signature, dataToVerify, public_key_jwk);
      if (!valid) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const targetIds = [...getLinkedDeviceIds(target_device_id)];
      const placeholders = targetIds.map(() => '?').join(',');
      const rows = db.exec(
        `SELECT token, provider FROM push_tokens WHERE device_id IN (${placeholders})`,
        targetIds
      );
      let pushed = 0;
      if (rows.length && rows[0].values.length) {
        for (const [token, provider] of rows[0].values) {
          try {
            if (provider === 'fcm') {
              await sendFcmCall(token, room, 'reject');
              pushed++;
            } else if (provider === 'webpush' && vapidKeys) {
              const r = await sendWebPush(JSON.parse(token), { _t: 'callreject', room: String(room) }, vapidKeys);
              if (r.ok) pushed++;
              else if (r.gone) db.run(`DELETE FROM push_tokens WHERE token = ?`, [token]);
            }
          } catch {
            // Token/Abo evtl. ungültig — Cleanup erledigt das
          }
        }
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, pushed }));
    } catch {
      res.writeHead(500); res.end();
    }
    return;
  }

  // ── POST /push/accept — Angenommen, Anrufer-Klingelfenster verlängern (666) ─
  // Der ANGERUFENE hat ANGENOMMEN, seine P2P-Leitung steht aber noch nicht
  // (Annehmen am gesperrten Gerät: die WebView taut erst auf, Reconnect + Signal-
  // Konvergenz brauchen Sekunden). Schickt einen High-Priority
  // { _t:'callaccept' } an alle Geräte des ANRUFERS, damit dessen Klingel-
  // fenster (30 s) verlängert wird und die Offer-Wiederholung die Aufwach-Kette
  // des Angerufenen überlebt. Inhaltsfrei wie /push/call, KEIN Kinderschutz-Gate
  // (harmlos: nur „wird verbunden"-Metadatum). Signatur-Vertrag identisch zu
  // /push/call (device_id + target_device_id + room + timestamp); device_id ist
  // hier der Angerufene, target_device_id der Anrufer.
  if (req.method === 'POST' && req.url === '/push/accept') {
    try {
      const body = await readBody(req);
      const { device_id, target_device_id, room, signature, timestamp, public_key_jwk } = JSON.parse(body);
      if (!device_id || !target_device_id || !room || !signature || !timestamp) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'missing_fields' }));
        return;
      }
      const tsAge = Math.abs(Date.now() - new Date(timestamp).getTime());
      if (tsAge > 5 * 60 * 1000) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_expired' }));
        return;
      }
      // Angerufenen-Signatur prüfen (424l: WS-unabhängig, identisch zu /push/call).
      const dataToVerify = device_id + target_device_id + room + timestamp;
      const valid = await verifyIdentityOwnership(device_id, signature, dataToVerify, public_key_jwk);
      if (!valid) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const targetIds = [...getLinkedDeviceIds(target_device_id)];
      const placeholders = targetIds.map(() => '?').join(',');
      const rows = db.exec(
        `SELECT token, provider FROM push_tokens WHERE device_id IN (${placeholders})`,
        targetIds
      );
      let pushed = 0;
      if (rows.length && rows[0].values.length) {
        for (const [token, provider] of rows[0].values) {
          try {
            if (provider === 'fcm') {
              await sendFcmCall(token, room, 'accept');
              pushed++;
            } else if (provider === 'webpush' && vapidKeys) {
              const r = await sendWebPush(JSON.parse(token), { _t: 'callaccept', room: String(room) }, vapidKeys);
              if (r.ok) pushed++;
              else if (r.gone) db.run(`DELETE FROM push_tokens WHERE token = ?`, [token]);
            }
          } catch {
            // Token/Abo evtl. ungültig — Cleanup erledigt das
          }
        }
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, pushed }));
    } catch {
      res.writeHead(500); res.end();
    }
    return;
  }

  // ── POST /push/reminders — Reminder-Feuerzeiten synchronisieren (350b) ──────
  // Echter Push für Kalender-/SW-Erinnerungen: der Client meldet die
  // Feuer-Zeitpunkte seiner lokal geplanten Erinnerungen als signierten
  // Voll-Satz (idempotenter Ersatz). INHALTSFREI — `reminders` ist ein
  // JSON-Array [{ id, fireAt }], id = undurchsichtiger Hash der SW-eventId, kein
  // Termin-Inhalt. Der Reminder-Ticker schickt zur Fälligkeit ein Wecksignal.
  if (req.method === 'POST' && req.url === '/push/reminders') {
    try {
      const body = await readBody(req);
      const { device_id, reminders, signature, timestamp } = JSON.parse(body);
      if (!device_id || typeof reminders !== 'string' || !signature || !timestamp) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'missing_fields' }));
        return;
      }
      const tsAge = Math.abs(Date.now() - new Date(timestamp).getTime());
      if (tsAge > 5 * 60 * 1000) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_expired' }));
        return;
      }
      // Rate Limiting: max 30 Syncs/min (Client debounced ohnehin)
      const now = Date.now();
      const minuteAgo = now - 60_000;
      if (!pushReminderRateLimit.has(device_id)) pushReminderRateLimit.set(device_id, []);
      const stamps = pushReminderRateLimit.get(device_id).filter(t => t > minuteAgo);
      if (stamps.length >= 30) {
        res.writeHead(429, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'rate_limit' }));
        return;
      }
      // Signatur über die exakt empfangene reminders-Zeichenkette (wie /push/register über token).
      const valid = await verifyEcdsaSignature(device_id, signature, device_id + reminders + timestamp);
      if (!valid) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      let list = [];
      try { const parsed = JSON.parse(reminders); if (Array.isArray(parsed)) list = parsed; } catch { /* leer */ }
      // Sanitisieren + kappen: nur plausible Feuerzeiten, undurchsichtige IDs.
      const horizon = now + 90 * 24 * 60 * 60 * 1000;
      const floor = now - 24 * 60 * 60 * 1000;
      const clean = [];
      const seen = new Set();
      for (const item of list) {
        if (clean.length >= 500) break;
        if (!item || typeof item.id !== 'string' || !item.id) continue;
        const id = item.id.slice(0, 64);
        const fireAt = Math.floor(Number(item.fireAt));
        if (!Number.isFinite(fireAt) || fireAt > horizon || fireAt < floor) continue;
        if (seen.has(id)) continue;
        seen.add(id);
        clean.push({ id, fireAt });
      }
      // Voll-Ersatz der Reminder dieses Nutzers (idempotenter Sync).
      db.run(`DELETE FROM reminder_schedule WHERE device_id = ?`, [device_id]);
      for (const c of clean) {
        db.run(
          `INSERT OR REPLACE INTO reminder_schedule (device_id, reminder_id, fire_at) VALUES (?, ?, ?)`,
          [device_id, c.id, c.fireAt]
        );
      }
      stamps.push(now);
      pushReminderRateLimit.set(device_id, stamps);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, count: clean.length }));
    } catch {
      res.writeHead(500); res.end();
    }
    return;
  }

  // 379e: /prekeys* (Signal-Pre-Key-Vorrat) und /mls/keypackages* (MLS-KeyPackage-
  // Vorrat) entfernt — der Server hält keinen öffentlichen Schlüssel-Vorrat mehr.
  // Erstkontakt-Schlüssel tauschen die Geräte direkt P2P beim Verbinden aus
  // (kontosignierter id-Handshake, siehe src/app/lib/p2p-manager.ts + signal/).

  // 380a: POST /mls/welcome-relay entfernt — das MLS-Welcome ist Inhalt
  // (Group-Secrets), kein Adress-Handshake, und läuft darum (379-Regel) direkt
  // P2P über den DataChannel des Einladenden zum neuen Gerät, nicht über den
  // Server. Siehe src/app/lib/mls/welcome.ts + p2p-manager.sendMlsWelcome.

  // Aufgabe 24d: aktuelle Teilnehmer-Anzahl eines Space-Calls, damit der
  // Client vor dem WS-Join gegen child_settings.max_call_participants pruefen
  // kann. Server gated zusaetzlich beim eigentlichen Join.
  const callInfoMatch = req.method === 'GET' && req.url?.match(/^\/space-call\/([^/?]+)\/info(?:\?.*)?$/);
  if (callInfoMatch) {
    const spaceId = decodeURIComponent(callInfoMatch[1]);
    const call = spaceCalls.get(spaceId);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ participantCount: call ? call.participants.size : 0 }));
    return;
  }

  res.writeHead(404); res.end();
});

// ── WebSocket Signaling + Presence ──────────────────────────────────────────
const wss = new WebSocketServer({ server });

// ── Aufgabe 1263c: WS-Heartbeat (30 s Ping/Pong + Stale-Cleanup) ────────────
// Halb-offene TCP-Sockets (Mobile-Background, Netz-Abriss ohne RST, NAT-Timeout
// in Hotel-/Mobilfunk-Netzen) hinterlassen ein WebSocket-Objekt mit
// `readyState === 1`, das in `rooms` / `onlineUsers` / `wsSessions` weiterhin
// referenziert wird. Die Live-Zustellung (`deliverLiveOnly` und die WS-Fan-Out-
// Schleifen) feuert dann ins Leere — Punkt (3) der 1257-Diagnose und eine
// direkte Ursache für Aras' „Nachricht nie angekommen"-Symptom (379a: einen
// 24-h-Puffer als Auffangnetz gibt es nicht mehr, der Stale-Cleanup ist also
// umso wichtiger).
//
// Pattern aus der `ws`-Doc: pro Tick `ws.ping()`; vor dem nächsten Tick
// prüfen, ob ein Pong angekommen ist (`isAlive`-Flag). Wenn nicht,
// `terminate()` — das emittiert lokal sofort `close`, und der bestehende
// `ws.on('close', ...)`-Handler weiter unten räumt in genau der vom Task
// geforderten Reihenfolge auf: erst `rooms`-Einträge (sonst feuern die
// Multi-Cast-Loops weiter in tote Sockets), dann `onlineUsers`, dann
// `wsSessions`.
const WS_HEARTBEAT_INTERVAL_MS = 30_000;
const wsHeartbeatTimer = setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) {
      try { ws.terminate(); } catch { /* ignore */ }
      continue;
    }
    ws.isAlive = false;
    try { ws.ping(); } catch { /* ignore */ }
  }
}, WS_HEARTBEAT_INTERVAL_MS);
wsHeartbeatTimer.unref();
wss.on('close', () => clearInterval(wsHeartbeatTimer));

wss.on('connection', (ws, req) => {
  // ── Aufgabe 1263c: Heartbeat-State — gilt für alle WS-Pfade ────────────────
  // `isAlive` wird im 30-s-Tick (siehe oben bei `WebSocketServer`-Init) auf
  // `false` gesetzt und ein `ping()` versendet. Der Client antwortet
  // protokoll-intern mit `pong` (ohne dass App-Code etwas tun muss), wir
  // setzen das Flag hier zurück auf `true`. Bleibt es bis zum nächsten Tick
  // `false`, terminiert der Heartbeat-Loop die Verbindung.
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });

  let roomId = null;
  // 740 (Multiplex): Eine WS kann MEHRERE Rooms tragen (gemeinsame Leitung für
  // alle Chat-/Geräte-Pair-Rooms statt 6-7 Sockets). `ws._rooms` ist die Menge
  // aller Rooms, in denen diese WS Mitglied ist; `roomId` (Skalar) bleibt für
  // Legacy-Clients (ein Room pro WS, Relay-Frames ohne `room`-Feld) der
  // Fallback. `ws._evictedRooms` merkt PRO Room, ob die WS dort per selfId-
  // Zombie-Verdrängung rausflog — dann unterdrückt der close-Handler das
  // peer_left NUR für diesen Room (global `_evicted` würde bei einer Mux-Leitung
  // fälschlich das peer_left ALLER ihrer Rooms unterdrücken). Additiv: ein
  // Legacy-Client füllt `_rooms` mit genau einem Eintrag → identisches Verhalten.
  ws._rooms = new Set();
  ws._evictedRooms = new Set();
  let presenceId = null;      // eigene deviceId für Presence
  let watchIds = [];           // deviceIds die beobachtet werden

  ws.on('message', async (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }

    // ── Aufgabe 1227c: Aregoland-Desktop Relay-Antworten ────────────────────
    // ── Aufgabe 455: App-Level Liveness-Ping ───────────────────────────────────
    // Der Client (p2p-manager Heartbeat) schickt alle 15 s `{type:'ping'}` und
    // erwartet das `pong` binnen seiner PONG_TIMEOUT_MS-Frist, um einen Zombie-
    // Socket nach WLAN↔Mobilfunk-Wechsel selbst zu erkennen (das protokoll-interne
    // ws.ping() des Servers deckt nur die Server-Sicht ab, der Client sieht im
    // Browser kein WS-Pong). Wir echoen sofort ein `pong` und
    // markieren den Socket als lebend (entlastet den 30-s-Server-Heartbeat).
    if (msg.type === 'ping') {
      ws.isAlive = true;
      try { ws.send(JSON.stringify({ type: 'pong' })); } catch { /* Socket weg */ }
      return;
    }

    // ── Leave Room (740 Multiplex) ─────────────────────────────────────────────
    // Gegenstück zu `join` für die gemeinsame Leitung: EINEN Room verlassen, ohne
    // die WS (und damit die übrigen Rooms) zu schließen. Ein Legacy-Client (ein
    // Room pro WS) braucht das nicht — er schließt einfach die WS. Ein Mux-Client
    // (mehrere Rooms) meldet den einzelnen Abgang hiermit, damit die Gegenseite
    // sofort ein `peer_left` sieht (statt erst beim WS-Close). Gleiche Buchführung
    // wie der close-Room-Cleanup, nur für genau diesen einen Room.
    if (msg.type === 'leave') {
      const leaveRoom = String(msg.roomId ?? msg.room ?? '')
        .slice(0, 128)
        .replace(/[^a-zA-Z0-9\-:_]/g, '');
      if (leaveRoom && ws._rooms.has(leaveRoom)) {
        const room = rooms.get(leaveRoom);
        if (room) {
          const wasMember = room.delete(ws);
          if (wasMember && !ws._evictedRooms.has(leaveRoom)) {
            for (const peer of room) {
              if (peer.readyState === 1) peer.send(JSON.stringify({ type: 'peer_left', peers: room.size, room: leaveRoom }));
            }
          }
          if (room.size === 0) rooms.delete(leaveRoom);
        }
        ws._rooms.delete(leaveRoom);
        if (roomId === leaveRoom) roomId = null;
      }
      return;
    }

    // ── Join Room ────────────────────────────────────────────────────────────
    if (msg.type === 'join') {
      roomId = String(msg.roomId ?? msg.room ?? '')
        .slice(0, 128)
        .replace(/[^a-zA-Z0-9\-:_]/g, '');
      if (!roomId) return;

      if (!rooms.has(roomId)) rooms.set(roomId, new Set());
      const room = rooms.get(roomId);

      const isInbox = roomId.startsWith('inbox:');
      const isSpaceChat = roomId.startsWith('space-chat:');
      const isSpaceMeta = roomId.startsWith('space-meta:');
      const isSpaceCall = roomId.startsWith('space-call:');
      const isDeviceSync = roomId.startsWith('device-sync:');

      // ── Space-Call Join (eigene Logik) ─────────────────────────────────────
      if (isSpaceCall) {
        const session = wsSessions.get(ws);
        if (!session) { ws.close(4001, 'Not authenticated'); return; }

        const spaceId = roomId.replace('space-call:', '');
        if (!spaceId) return;

        // 609bb: Gruppen-Call — virtuelle Space-Id `group:<callId>` OHNE
        // Haus-Bindung. Statt der Gründer-publizierten Haus-Allowlist gilt eine
        // vom Ersteller mitgeschickte Geräte-Id-Allowlist, die NUR im RAM am
        // Call-Objekt lebt und mit dem Call stirbt (eiserne Regel: der Server
        // speichert nichts — reine Ids, keine Persistenz, keine Logs).
        const isGroupCall = spaceId.startsWith('group:');

        // Aufgabe 1208: Permanent-Bann — gebannte ID (oder EUDI-Hash-Match)
        // darf gar nicht erst in den Call-Raum. (Haus-gebunden — für
        // Gruppen-Calls gibt es kein Haus; dort gated die Allowlist.)
        const callBan = isGroupCall ? null : findActiveSpaceBan(spaceId, session.device_id);
        if (callBan) {
          ws.send(JSON.stringify({
            type: 'space_call_error',
            error: 'space_banned',
            space_id: spaceId,
            message: 'Du bist aus diesem Haus dauerhaft ausgesperrt.',
          }));
          return;
        }

        // Aufgabe 1176: Soft-Block — Mitglied darf in diesem Raum keine Anrufe
        // beitreten. Konto/App selbst bleiben nutzbar, nur diese spezifische
        // Aktion (space-call in genau diesem Raum) ist gesperrt.
        const callBlock = isGroupCall ? null : findActiveSoftBlock(session.device_id, 'space-call', spaceId);
        if (callBlock) {
          ws.send(JSON.stringify({
            type: 'space_call_error',
            error: 'soft_blocked',
            scope: callBlock.scope,
            scope_target: callBlock.scope_target,
            expires_at: callBlock.expires_at,
            reason: callBlock.reason,
            message: 'Diese Aktion ist gesperrt bis ' + new Date(callBlock.expires_at).toLocaleString('de-DE'),
          }));
          return;
        }

        // 202g: Mitgliedschafts-Gate. Aras-Entscheid (202g): „natürlich muss
        // geprüft werden, ob der Beitretende eine Rolle dafür hat — wenn nicht,
        // sollte er es nicht mal sehen können." Wer keine Rolle im Haus hat (=
        // nicht in der Mitglieder-Liste), darf dem Call nicht beitreten. Zwei
        // Riegel, beide nötig:
        //  (1) Eigentums-Nachweis der beitretenden ID (signierter WS-auth,
        //      `session.auth_owner`). Ohne ihn ließe sich das Gate umgehen, indem
        //      man einfach eine bekannte Mitglieds-ID behauptet.
        //  (2) Die ID (bzw. ihr Konto-Primärgerät, via EUDI-Hash aufgelöst) steht
        //      in der vom Gründer publizierten Call-Allowlist (`CALL_ACL_CHANNEL`,
        //      analog 182k Kanal-Gate).
        // Fail-open, solange (noch) keine Allowlist publiziert ist — analog zum
        // Kanal-Gate (182k) und damit laufende Calls beim Deploy nicht abbrechen.
        // Der Sender-Key-E2EE (6.24) schützt Bild/Ton in dem Fenster ohnehin.
        if (isGroupCall) {
          // Eigentums-Nachweis ist beim Gruppen-Call IMMER Pflicht — die
          // Allowlist besteht aus behauptbaren Geräte-Ids, ohne signierten
          // WS-auth wäre sie wertlos.
          if (!session.auth_owner) {
            ws.send(JSON.stringify({
              type: 'space_call_error',
              error: 'ownership_required',
              space_id: spaceId,
              message: 'Beitritt erfordert einen Eigentums-Nachweis.',
            }));
            return;
          }
          const existingGroupCall = spaceCalls.get(spaceId);
          if (existingGroupCall) {
            // Laufender Call: NUR die beim Erstellen fixierte Allowlist zählt —
            // eine mitgeschickte Liste späterer Joiner wird ignoriert (kein
            // nachträgliches Aufbohren des Teilnehmerkreises).
            if (!existingGroupCall.allowedDeviceIds || !existingGroupCall.allowedDeviceIds.has(session.device_id)) {
              ws.send(JSON.stringify({
                type: 'space_call_error',
                error: 'not_a_member',
                space_id: spaceId,
                message: 'Nur eingeladene Mitglieder können diesem Anruf beitreten.',
              }));
              return;
            }
          } else {
            // Erster Joiner erstellt den Call und MUSS die Allowlist mitliefern.
            const rawAllowed = Array.isArray(msg.allowedDeviceIds) ? msg.allowedDeviceIds : null;
            const allowed = rawAllowed
              ? rawAllowed.filter((x) => typeof x === 'string' && x.length > 0 && x.length <= 64).slice(0, 64)
              : [];
            if (allowed.length === 0) {
              ws.send(JSON.stringify({
                type: 'space_call_error',
                error: 'allowlist_required',
                space_id: spaceId,
                message: 'Gruppen-Anruf braucht eine Teilnehmer-Liste.',
              }));
              return;
            }
            if (!allowed.includes(session.device_id)) allowed.push(session.device_id);
            spaceCalls.set(spaceId, {
              participants: new Map(), // deviceId → WebSocket
              moderatorId: session.device_id,
              startTime: Date.now(),
              allowedDeviceIds: new Set(allowed), // nur RAM, stirbt mit dem Call
            });
          }
        }

        const callReaders = isGroupCall ? null : loadChannelReaderSet(spaceId, CALL_ACL_CHANNEL);
        if (callReaders !== null) {
          if (!session.auth_owner) {
            ws.send(JSON.stringify({
              type: 'space_call_error',
              error: 'ownership_required',
              space_id: spaceId,
              message: 'Beitritt erfordert einen Eigentums-Nachweis.',
            }));
            return;
          }
          if (!callJoinerIsMember(callReaders, session.device_id)) {
            ws.send(JSON.stringify({
              type: 'space_call_error',
              error: 'not_a_member',
              space_id: spaceId,
              message: 'Nur Mitglieder dieses Hauses können dem Anruf beitreten.',
            }));
            return;
          }
        }

        // Aufgabe 529: Steht ein SFU-Knoten dieses Hauses online, trägt er den
        // Medien-Verkehr und der Call darf über die 8er-Mesh-Grenze wachsen
        // (höherer Cap). Ohne SFU-Knoten bleibt es beim 8er-Mesh.
        const spaceSfu = isGroupCall ? null : getSpaceSfu(spaceId);

        // Kinderschutz: calls_enabled prüfen + per-User-Teilnehmer-Cap.
        // Beide Caps gelten zusammen: Server gated immer mit dem kleineren Wert
        // aus dem Basis-Limit (8er-Mesh / höher mit SFU-Knoten, Aufgabe 25/529)
        // und dem Kinderschutz-Setting (24d).
        let effectiveCap = spaceSfu ? MAX_SPACE_CALL_PARTICIPANTS_SFU : MAX_SPACE_CALL_PARTICIPANTS;
        const authRows = db.exec(
          `SELECT calls_enabled, max_call_participants FROM user_auth WHERE device_id = ?`,
          [session.device_id]
        );
        if (authRows.length && authRows[0].values.length) {
          // 987b: effektive Werte — ab FSK 12 hebt das eigenständige Konto den
          // Verwalter-Deckel auf (Anrufe an, kein Teilnehmer-Limit). Sonst bliebe
          // eine mit 11 gesetzte Sperre für immer stehen.
          const { calls_enabled: callsEnabled, max_call_participants: maxParticipants } =
            effectiveChildSwitches(session.device_id, undefined, authRows[0].values[0][0], authRows[0].values[0][1]);
          if (!callsEnabled) {
            ws.send(JSON.stringify({ type: 'space_call_error', error: 'calls_disabled', message: 'Anrufe sind deaktiviert' }));
            return;
          }
          // 529: Der per-User-Cap (max_call_participants) ist ein Kinderschutz-
          // Limit (24d) und steht standardmäßig auf 8 (= Mesh-Max, KEINE echte
          // Einschränkung). Würde der Default-8 hart per min() greifen, bliebe der
          // Call auch mit SFU-Knoten bei 8 und das ganze Groß-Gruppen-Feature wäre
          // tot. Darum gilt der per-User-Cap nur als Begrenzung, wenn ein
          // Verwalter ihn AUSDRÜCKLICH unter die Mesh-Grenze gesetzt hat
          // (< MAX_SPACE_CALL_PARTICIPANTS) — diese Restriktion bleibt scharf.
          // Der Default-8 lässt den SFU-erhöhten Cap dagegen unangetastet.
          if (Number.isFinite(maxParticipants) && maxParticipants > 0
              && maxParticipants < MAX_SPACE_CALL_PARTICIPANTS) {
            effectiveCap = Math.min(effectiveCap, maxParticipants);
          }
        }
        const existingCall = spaceCalls.get(spaceId);
        if (existingCall && existingCall.participants.size >= effectiveCap) {
          ws.send(JSON.stringify({
            type: 'space_call_error',
            error: 'call_full',
            cap: effectiveCap,
            message: 'Maximale Teilnehmerzahl erreicht',
          }));
          return;
        }

        // Call-State initialisieren oder beitreten
        if (!spaceCalls.has(spaceId)) {
          spaceCalls.set(spaceId, {
            participants: new Map(), // deviceId → WebSocket
            moderatorId: session.device_id,
            startTime: Date.now(),
          });
        }
        const call = spaceCalls.get(spaceId);

        // Re-Join nach Reconnect (Server-Neustart oder WS-Abbruch): ist die ID
        // schon mit einer ANDEREN WS im Call, übernimmt die neue WS den Platz.
        // Das Gerät registriert sich einfach neu — der Server hält kein
        // persistentes Roster vor, baut es aber aus den Re-Joins korrekt wieder
        // auf. Die alte (meist halb-offene) WS wird gekappt; ihr verspäteter
        // close darf den Teilnehmer NICHT entfernen (Guard im close-Handler).
        const prevWs = call.participants.get(session.device_id);
        if (prevWs === ws) {
          // Exakt dieselbe WS joint doppelt — echter Doppel-Join, abweisen.
          ws.send(JSON.stringify({ type: 'space_call_error', error: 'already_joined', message: 'Bereits im Call' }));
          return;
        }
        const isReregister = prevWs !== undefined;

        // Auch in normales Room-System eintragen (für Relay)
        room.add(ws);
        call.participants.set(session.device_id, ws);

        // Alte WS erst nach dem Platz-Wechsel kappen, damit deren close-Handler
        // den (jetzt der neuen WS gehörenden) Teilnehmer nicht mehr entfernt.
        if (isReregister) {
          try { prevWs.close(4002, 'Replaced by reconnect'); } catch {}
        }

        // Aktuelle Teilnehmer-Liste erstellen
        const participantList = Array.from(call.participants.keys());

        // Aufgabe 25/529: Der Call startet immer als Mesh (`mode: 'mesh'`). Ist
        // ein SFU-Knoten online, gibt der Server `sfuAvailable`/`sfuThreshold`
        // (+ URL) mit — ab der Schwelle wechselt der Client (Aufgabe 529c) auf
        // die SFU DIESES Knotens. Ohne SFU-Knoten bleibt es konstant Mesh.
        const joinedPayload = JSON.stringify({
          type: 'space_call_joined',
          spaceId,
          participants: participantList,
          moderatorId: call.moderatorId,
          // 202k: rollengebundene Moderatoren-Menge (Schnittmenge Teilnehmer ×
          // Mod-Allowlist); fällt fail-open auf [call.moderatorId] zurück.
          moderatorIds: callModeratorIds(spaceId, call),
          startTime: call.startTime,
          mode: 'mesh',
          sfuAvailable: !!spaceSfu,
          sfuThreshold: spaceSfu ? spaceSfu.threshold : null,
          sfuUrl: spaceSfu ? spaceSfu.url : null,
        });
        ws.send(joinedPayload);

        // Knoten/Helfer-Fan-Out (Card 6.73): Replay-Puffer für Spätzünder.
        fanOutSpaceCallToInfra(spaceId, joinedPayload, ws);

        // Bei einem reinen Re-Register (gleiche ID übernimmt neue WS) kennen die
        // anderen Teilnehmer den Peer bereits — kein participant_joined-Broadcast,
        // sonst stoßen wir unnötige Re-Verteilungen/Renegotiationen an.
        if (!isReregister) {
          // Allen bestehenden Teilnehmern den neuen Peer melden
          const joinMsg = JSON.stringify({
            type: 'space_call_participant_joined',
            spaceId,
            deviceId: session.device_id,
            participantCount: call.participants.size,
            moderatorIds: callModeratorIds(spaceId, call),
            mode: 'mesh',
          });
          for (const [id, peer] of call.participants) {
            if (id !== session.device_id && peer.readyState === 1) peer.send(joinMsg);
          }
          fanOutSpaceCallToInfra(spaceId, joinMsg, ws);
        }
        return;
      }

      // 654: Zombie-Socket derselben Client-Instanz sofort räumen (Forgejo #39).
      // Eine App-Instanz, deren alter Socket nach Netzwechsel als toter „Zombie"
      // (TCP tot ohne RST) noch im Room hängt, reconnectet mit einem frischen
      // Socket. Bis der 30-s-Server-Heartbeat den Zombie räumt, wäre der 1:1-Room
      // (limit 2) scheinbar voll → der frische Socket bekäme '1008 Room full' und
      // der Client eskaliert in einen Reconnect-Sturm. Trägt der Join eine selfId
      // (instanz-stabile Kennung, die jeder Reconnect DERSELBEN Instanz trägt),
      // verdrängt der neue Socket jeden im selben Raum liegenden Socket DERSELBEN
      // Kennung VOR der Voll-Prüfung. Bewusst instanz-genau statt geräte-genau:
      // ein zweiter Tab / eine zweite Instanz desselben Geräts hat eine andere
      // Kennung und wird nie verdrängt (kein Tab-gegen-Tab-Verdrängungskrieg).
      if (msg.selfId) {
        ws._joinSelfId = String(msg.selfId).slice(0, 64);
        for (const peer of room) {
          if (peer !== ws && peer._joinSelfId && peer._joinSelfId === ws._joinSelfId) {
            // Erst aus dem Room nehmen, dann kappen — und den close-Handler des
            // Zombies das peer_left-Broadcast für GENAU DIESEN Room überspringen
            // lassen (740: pro Room statt global, sonst unterdrückt eine Mux-
            // Leitung fälschlich das peer_left aller ihrer übrigen Rooms), damit
            // der echte Partner nicht fälschlich einen Abbruch sieht.
            (peer._evictedRooms ??= new Set()).add(roomId);
            room.delete(peer);
            peer._rooms?.delete(roomId);
            try { peer.close(4003, 'Replaced by reconnect'); } catch {}
          }
        }
      }

      const limit   = isInbox || isDeviceSync ? 50 : (isSpaceChat || isSpaceMeta) ? 500 : 2;
      if (room.size >= limit) {
        // 654: Zweite Linie für Alt-Clients ohne selfId — bereits geschlossene/
        // absterbende Sockets (readyState !== OPEN) aus dem Raum fegen, bevor wir
        // den Beitritt abweisen. Fängt den Reconnect-Sturm auch dann ab, wenn der
        // Vorgänger-Socket keine selfId getragen hat, aber schon im Schließen ist.
        for (const peer of room) {
          if (peer.readyState !== 1) room.delete(peer);
        }
        if (room.size >= limit) {
          // 740 (Multiplex): Auf einer gemeinsamen Leitung (mehrere Rooms pro WS)
          // darf ein einzelner voller Room NICHT die ganze WS schließen — das
          // risse alle übrigen Rooms mit ab. Der Mux-Client bekommt eine Room-
          // spezifische Ablehnung und lässt die Leitung stehen. Legacy (ein Room
          // pro WS) schließt weiter mit 1008 wie bisher.
          if (msg.mux) {
            try { ws.send(JSON.stringify({ type: 'join_rejected', room: roomId, reason: 'full' })); } catch {}
          } else {
            ws.close(1008, 'Room full');
          }
          return;
        }
      }

      // Aufgabe 1208: Permanent-Bann blockt den Beitritt zu space-chat:/
      // space-meta:-Räumen — gebannte ID/EUDI-Hash bekommen weder gepufferte
      // Nachrichten noch Live-Relay. space-call: ist oben im eigenen Pfad
      // bereits gesperrt.
      if ((isSpaceChat || isSpaceMeta) && wsSessions.get(ws)) {
        const joinSession = wsSessions.get(ws);
        const bannedSpaceId = isSpaceChat
          ? roomId.slice('space-chat:'.length).split(':')[0]
          : roomId.slice('space-meta:'.length).split(':')[0];
        if (bannedSpaceId) {
          const joinBan = findActiveSpaceBan(bannedSpaceId, joinSession.device_id);
          if (joinBan) {
            try {
              ws.send(JSON.stringify({ type: 'space_ban_blocked', space_id: joinBan.space_id, set_at: joinBan.set_at }));
            } catch {}
            return;
          }
        }
      }

      // Aufgabe 182k (Weg C, Teil 1): Kanal-Lese-Gate. Ein beschränkter Kanal
      // hat eine vom Gründer publizierte Leser-Allowlist; wer nicht drinsteht,
      // wird gar nicht erst in die Kanal-Leitung gelassen (keine Rolle → keine
      // Daten, weniger Verkehr). Nur space-chat-Räume tragen eine channelId;
      // space-meta sowie Kanäle ohne Allowlist (global/öffentlich) bleiben offen.
      if (isSpaceChat && wsSessions.get(ws)) {
        const gateSession = wsSessions.get(ws);
        const gateParts = roomId.slice('space-chat:'.length).split(':');
        const gateSpaceId = gateParts[0];
        const gateChannelId = gateParts[1] || '';
        if (gateSpaceId && gateChannelId
            && !memberMayReadChannel(gateSpaceId, gateChannelId, gateSession.device_id)) {
          try {
            ws.send(JSON.stringify({ type: 'channel_access_denied', space_id: gateSpaceId, channel_id: gateChannelId }));
          } catch {}
          return;
        }
      }

      room.add(ws);
      ws._rooms.add(roomId); // 740 (Multiplex): Room-Mitgliedschaft dieser WS
      // 740: Merkt sich, dass diese WS eine Mux-Leitung ist. Beim Relay bekommt
      // ein Mux-Empfänger das `room`-Feld injiziert, falls der Sender es weglässt
      // (Legacy-Client mit einem Room pro WS) — sonst wüsste die Mux-Leitung nicht,
      // welchem ihrer Rooms der Frame gehört (Mux↔Legacy-Übergangsphase).
      if (msg.mux) ws._isMux = true;
      // 740: Live-Room-Größe mitschicken — die Clients führen daraus einen
      // Anwesenheits-Stand (Renegotiate nur bei anwesender Gegenseite). Absolut
      // statt ±1 gerechnet ist er drift-frei, auch über den Eviction-Pfad (654),
      // der ein Mitglied OHNE peer_left entfernt. Kein neuer Server-Zustand,
      // nur die ohnehin bekannte Momentgröße. 740 (Multiplex): zusätzlich die
      // `room`-Kennung, damit ein Mux-Client (mehrere Rooms auf einer Leitung)
      // das Event dem richtigen Room zuordnen kann. Legacy-Clients ignorieren
      // das Zusatzfeld (sie haben nur einen Room pro Socket).
      ws.send(JSON.stringify({ type: 'joined', peers: room.size, room: roomId }));
      for (const peer of room) {
        if (peer !== ws && peer.readyState === 1)
          peer.send(JSON.stringify({ type: 'peer_joined', peers: room.size, room: roomId }));
      }

      // 379a: Kein RAM-Puffer-Replay mehr beim Inbox-/Space-Chat-/Space-Meta-Join
      // (inboxPending ist weg). Geliefert wird nur noch der live laufende Verkehr.
      // 483l: Der Kind-Profil-Replay (pending_child_sync) ist raus — das Profil wird
      // lokal vom Verwalter gehalten und per Hold-und-Pull zugestellt
      // (guardian-delivery-outbox.ts). 550a: Auch die Anruf-Erlaubnis-Schein-
      // Auslieferung beim Inbox-Join ist raus (pending_call_permits entfernt) — der
      // Server hält keine Scheine mehr.
      return;
    }

    // ── Auth Handshake — zentrale Authentifizierung beim Connect ────────────
    if (msg.type === 'auth') {
      const deviceId = String(msg.deviceId ?? '').slice(0, 64);
      if (!deviceId) {
        ws.send(JSON.stringify({ type: 'auth_error', error: 'missing_id', message: 'Aregoland-ID fehlt' }));
        ws.close(4001, 'Missing deviceId');
        return;
      }

      // 1137a: Tombstone-Check. Eine ID, die per Konto-Reset/Auto-Cleanup
      // entsorgt wurde, wird nicht resurrected — auch nicht durch ein offline-Gerät,
      // das den privaten Schlüssel noch hat. Der Client triggert daraufhin Auto-Reset.
      if (isDeviceIdTombstoned(deviceId)) {
        ws.send(JSON.stringify({
          type: 'auth_error',
          error: 'account_deleted',
          message: 'Konto wurde gelöscht.',
        }));
        ws.close(4010, 'Account deleted');
        return;
      }

      // Aufgabe 36: FSK ist kontoweit und steigt nur. Wir nehmen das Maximum aus
      // dem vom Client gemeldeten Wert und dem höchsten Wert aller verknüpften
      // Geräte — ein veraltetes Gerät kann die Stufe so nie herabsetzen.
      const reportedFsk = [0, 6, 12, 16, 18].includes(msg.fsk_stufe) ? msg.fsk_stufe : 0;
      const fskStufe = Math.max(reportedFsk, getAccountFsk(deviceId));
      const now = new Date().toISOString();

      db.run(`
        INSERT INTO user_auth (device_id, fsk_stufe, letzter_heartbeat)
        VALUES (?, ?, ?)
        ON CONFLICT(device_id) DO UPDATE SET
          fsk_stufe = MAX(user_auth.fsk_stufe, excluded.fsk_stufe),
          letzter_heartbeat = excluded.letzter_heartbeat
      `, [deviceId, fskStufe, now]);

      // Aufgabe 287/288: Eigentümer-Nachweis für den WS-auth-Handshake. Eine
      // ECDSA-Signatur über `<id>auth<ts>` (ts frisch, ±5 min gegen Replay),
      // geprüft gegen den Verzeichnis-Schlüssel ODER — für IDs, die nicht im
      // Verzeichnis stehen (Kinder, 1186d) bzw. beim Erst-Eintrag — gegen den
      // mitgelieferten, selbst-zertifizierenden Public-Key (deriveDeviceIdFromJwk).
      // Mechanik identisch zu 280/281/282. authOwner steuert ZWEI Seiten desselben
      // Handshakes: die SCHREIB-Seite (288, Anker-Schlüssel setzen, gleich unten)
      // und die LESE-Seite (287, sensible Felder im auth_ok, weiter unten).
      let authOwner = false;
      {
        const sig = typeof msg.signature === 'string' ? msg.signature : null;
        const ts = msg.timestamp != null ? String(msg.timestamp) : null;
        const tsNum = ts != null ? Number(ts) : NaN;
        if (sig && ts && Number.isFinite(tsNum) && Math.abs(Date.now() - tsNum) <= 5 * 60 * 1000) {
          const dataToVerify = deviceId + 'auth' + ts;
          // 374: Beim Connect liegt noch kein Live-Schlüssel vor — der Eigentümer-
          // Nachweis läuft selbst-zertifizierend über den mitgelieferten Public-Key
          // (Fingerabdruck == ID, 96 Bit) + gültige Signatur. Der Schlüssel wird
          // danach (authOwner) im Arbeitsspeicher an die Verbindung gebunden.
          if (msg.publicKeyJwk) {
            try {
              const derived = await deriveDeviceIdFromJwk(msg.publicKeyJwk);
              if (deviceIdSelfCertifies(derived, deviceId)
                && await verifyEcdsaSignatureWithJwk(msg.publicKeyJwk, sig, dataToVerify)) {
                authOwner = true;
              }
            } catch {}
          }
        }
      }

      // 374: Kein Server-Schlüssel-Vorrat mehr. Mit nur noch 96-Bit-IDs IST die ID
      // der Fingerabdruck des Schlüssels — ein fremder Schlüssel kann die ID nicht
      // beanspruchen (deviceIdSelfCertifies oben schlägt fehl → authOwner=false).
      // Die frühere Anker-Klon-Erkennung (vergleicht gegen einen gespeicherten
      // Schlüssel) ist damit redundant und entfällt zusammen mit dem Anker. Bei
      // authOwner wird der bewiesene Schlüssel NUR im Arbeitsspeicher an die offene
      // Verbindung gebunden (onlineIdentityKeys) — Quelle für Signaturprüfung und
      // Live-Auslieferung an beobachtende Kontakte, nichts dauerhaft gespeichert.
      if (authOwner && msg.publicKeyJwk) {
        setOnlineIdentityKey(deviceId, msg.publicKeyJwk);
        // Aufgabe 412: KEIN automatisches Schreiben des Anzeigenamens ins
        // user_directory beim Login mehr. Sichtbarkeit im öffentlichen Verzeichnis
        // ist Opt-in und reine Nutzersache — der Eintrag entsteht ausschließlich,
        // wenn der Nutzer den Schalter „Öffentlich auffindbar" (Einstellungen →
        // Menschen) anlegt (POST /directory) und verschwindet beim Ausschalten
        // (DELETE /directory) bzw. nach dem 3-Tage-Cutoff. Vorher schrieb jeder
        // Login den Namen automatisch ins Verzeichnis — das unterlief den Schalter
        // (ein Opt-out wurde beim nächsten Login wieder überschrieben) und ließ
        // /directory/name den Namen jedes je angemeldeten Kontos preisgeben.
        // setOnlineIdentityKey oben bleibt: der live bewiesene Schlüssel hängt nur
        // im Arbeitsspeicher an der offenen Verbindung, nichts wird persistiert.
      }

      // Session speichern. `auth_owner` (288: Eigentums-Nachweis erbracht) wird
      // mitgeführt, damit gated Pfade (z.B. 202g Call-Mitgliedschaft) eine
      // bewiesene ID von einer bloß behaupteten unterscheiden können.
      const session = { device_id: deviceId, fsk_stufe: fskStufe, auth_owner: authOwner };
      // 1227c: Aregoland-Desktop-Sessions zusätzlich in desktopSessions
      // registrieren, damit Cross-Device-Bridge-Anfragen die richtige WS
      // finden. Anfragen-Backlog wird im selben Schritt an die Anfrager-Inboxen
      // zurückgespielt.
      if (msg.client_type === 'aregoland-desktop') {
        session.client_type = 'aregoland-desktop';
        registerDesktopSession(deviceId, ws);
      }
      wsSessions.set(ws, session);
      sessionsByDeviceId.set(deviceId, session);
      // 240e: Session-Token ausstellen — Träger-Nachweis dieser (per authOwner
      // signiert belegten) Identität für HTTP-Endpoints wie /space-sync. Der
      // authOwner-Flag reist mit, sodass der Endpoint eine bewiesene von einer
      // bloß behaupteten ID unterscheiden kann.
      const sessionToken = issueSessionToken(deviceId, authOwner);
      session.token = sessionToken;
      presenceId = deviceId;

      // last_seen_at auf eudi_identity_link aktualisieren (Aufgabe 1070, Sub a)
      const eudiHashOfId = findEudiHashForDeviceId(deviceId);
      if (eudiHashOfId) touchIdentityLastSeen(eudiHashOfId, deviceId);

      // Hidden-Presence: wenn User seinen Status verbirgt
      const hideOnline = !!msg.hideOnlineStatus;
      if (hideOnline) {
        hiddenPresenceUsers.add(presenceId);
      } else {
        hiddenPresenceUsers.delete(presenceId);
      }

      // 1332: `onlineUsers` ist die Routing-Tabelle für Inbox-Delivery
      // (deliverLiveOnly, Familien-Pushes, etc.) — nicht die Sichtbarkeits-
      // Tabelle für andere Nutzer. Diese Trennung ist neu: vorher hat
      // hideOnline auch das Eintragen in onlineUsers verhindert, mit dem
      // Effekt dass die Inbox-Zustellung für jeden hidden-online-Empfänger ins
      // Leere fiel (379a: ohne Puffer als Auffangnetz wäre der Sym-Pairing-Push
      // dann ganz verloren — der Eintrag in onlineUsers ist also Pflicht).
      // Sichtbarkeit für andere wird ausschließlich über hiddenPresenceUsers
      // gegated; Watcher-Pushes und die Status-Antworten respektieren das.
      if (!onlineUsers.has(presenceId)) onlineUsers.set(presenceId, new Set());
      onlineUsers.get(presenceId).add(ws);

      // Kontakt-Präsenz abonnieren (nur wenn eigener Status sichtbar — Gegenseitigkeit)
      watchIds = [];
      if (!hideOnline) {
        watchIds = Array.isArray(msg.watchIds)
          ? msg.watchIds.map(id => String(id ?? '').slice(0, 64)).filter(Boolean).slice(0, 200)
          : [];
        for (const id of watchIds) {
          if (!presenceWatchers.has(id)) presenceWatchers.set(id, new Set());
          presenceWatchers.get(id).add(ws);
        }
      }

      // Initiale Statusmeldung: null = versteckt, true/false = sichtbar
      const requestedWatchIds = Array.isArray(msg.watchIds)
        ? msg.watchIds.map(id => String(id ?? '').slice(0, 64)).filter(Boolean).slice(0, 200)
        : [];
      const statuses = {};
      // 374 (Punkt 2): zu jedem SICHTBAR online beobachteten Ziel dessen selbst-
      // zertifizierenden Identitäts-Schlüssel (= Anker, 283) live mitschicken.
      // Damit kann ein Erstkontakt-Absender (A kennt B nur aus dem Verzeichnis)
      // den Namen für B verschlüsseln, ohne dass der Server einen Schlüssel-
      // Vorrat hält — der frühere `/directory/public-key` entfällt. A rechnet den
      // Fingerabdruck nach (deriveDeviceIdFromJwk == Ziel-ID) und lehnt bei Nicht-
      // Übereinstimmung ab; ein bösartiger Server kann keinen fremden Schlüssel
      // unterschieben. Der Schlüssel reist nur LIVE, solange B online ist (kein
      // Vorrat); versteckte/offline Ziele liefern keinen Schlüssel.
      const presenceKeys = {};
      for (const id of requestedWatchIds) {
        const sockets = onlineUsers.get(id);
        const online = !!(sockets && sockets.size > 0);
        // 469: Versteckte Ziele liefern KEINEN sichtbaren Online-Status (null).
        statuses[id] = hiddenPresenceUsers.has(id) ? null : online;
        // 374/467b: Den self-zertifizierenden Identitäts-Schlüssel eines ONLINE
        // Ziels IMMER mitliefern — auch wenn versteckt. Er ist zum Sealen von
        // Erstkontakt-/Familien-Namen nötig (es gibt keinen Server-Schlüssel-
        // Vorrat), der sichtbare Online-Status bleibt davon unberührt. Vor 469 war
        // Verstecken die Ausnahme; seit 469 ist es der Default für ALLE — ohne
        // diese Entkopplung käme nie ein Schlüssel an und Verzeichnis-Kontakt-
        // anfragen blieben für immer ungesealt hängen ("kommt nie an").
        if (online) {
          const k = getOnlineIdentityKey(id);
          if (k) presenceKeys[id] = k;
        }
      }

      // Kind-Status aus user_auth ermitteln (guardian_1/guardian_2 + nickname_self_edit)
      const authRows = db.exec(`SELECT guardian_1, guardian_2, nickname_self_edit FROM user_auth WHERE device_id = ?`, [deviceId]);
      const v1 = authRows.length ? authRows[0].values[0][0] : null;
      const v2 = authRows.length ? authRows[0].values[0][1] : null;
      const nickSelfEdit = authRows.length ? !!authRows[0].values[0][2] : false;
      const guardians = [v1, v2].filter(Boolean);
      const istKind = guardians.length > 0;

      // Verknüpfte Kinder dieses Nutzers (als Elternteil).
      // Aufgabe 79: gegen ALLE verknüpften Geräte desselben EUDI-Hashes matchen.
      // Aufgabe 368j (A3): KEIN Kind-Name mehr aus dem Server-Klartext — nur noch
      // Verknüpfung (child_id), FSK, Konto-Einstellungen und der verankerte
      // Public-Key. Den Namen bezieht der Verwalter aus Device-Sync (368i) bzw.
      // der PWCv1-Erst-Zustellung (368h).
      const guardianIds = [...getLinkedDeviceIds(deviceId)];
      const guardianPlaceholders = guardianIds.map(() => '?').join(',');
      // 374: KEIN Kind-Schlüssel mehr vom Server — analog /whoami. Nur Verknüpfung
      // + FSK; den P-256-Schlüssel des Kindes lernt der Verwalter live, wenn beide
      // online sind (Anwesenheits-Signal, learned-identity-keys im Client).
      // 417: öffentliche AL-ID des Kindes mitliefern (LEFT JOIN al_id_registry,
      // kind='person') — analog /whoami. Verwalter-Liste zeigt die Aregoland-ID
      // statt der internen Geräte-ID, solange kein Kind-Name vorliegt.
      const linkedRows = db.exec(
        `SELECT ua.device_id, ua.fsk_stufe, ua.nickname_self_edit, reg.al_id
         FROM user_auth ua
         LEFT JOIN al_id_registry reg ON reg.device_id = ua.device_id AND reg.kind = 'person'
         WHERE ua.guardian_1 IN (${guardianPlaceholders}) OR ua.guardian_2 IN (${guardianPlaceholders})`,
        [...guardianIds, ...guardianIds]
      );
      const linkedChildren = linkedRows.length ? linkedRows[0].values.map(r => {
        return {
          child_id: r[0], fsk_stufe: r[1], nickname_self_edit: !!r[2], al_id: r[3] ?? null,
        };
      }) : [];

      // Familien-Kontakte sammeln (Verwalter <-> Mit-Verwalter). Aufgabe 368j (A3):
      // Kinder stehen nie mit Name im user_directory und fallen hier ohnehin raus —
      // es kommen faktisch nur (Mit-)Verwalter durch. 374: Der Server liefert KEINEN
      // Public-Key mehr mit (kein Anker, kein Verzeichnis-Schlüssel). Der Client
      // legt den Familien-Kontakt schlüssellos an und lernt den Schlüssel live aus
      // dem Anwesenheits-Signal, sobald die Gegenseite online ist.
      const familyIds = [...guardians, ...linkedChildren.map(c => c.child_id)].filter(Boolean);
      let familyContacts = [];
      if (familyIds.length > 0) {
        const placeholders = familyIds.map(() => '?').join(',');
        // 417k: Familien-Kontakte sind die (Mit-)Verwalter (Erwachsene). Kinder
        // bleiben außen vor (guardian_1/2 IS NULL) — die kommen über
        // linked_children, nicht als Chat-Kontakt. Über user_auth statt nur
        // user_directory ziehen, damit auch ein Verwalter OHNE Verzeichnis-Eintrag
        // (nicht öffentlich auffindbar) als Familien-Kontakt durchkommt; der Name
        // bleibt dann leer und der Client fällt auf die öffentliche AL-ID zurück
        // (statt der internen Geräte-ID). al_id wird mitgeliefert.
        const famRows = db.exec(
          `SELECT ua.device_id, ud.first_name, ud.last_name, ud.display_name, reg.al_id
           FROM user_auth ua
           LEFT JOIN user_directory ud ON ud.device_id = ua.device_id
           LEFT JOIN al_id_registry reg ON reg.device_id = ua.device_id AND reg.kind = 'person'
           WHERE ua.device_id IN (${placeholders})
             AND ua.guardian_1 IS NULL AND ua.guardian_2 IS NULL`,
          familyIds
        );
        if (famRows.length && famRows[0].values.length) {
          familyContacts = famRows[0].values
            .map(r => ({
              deviceId: r[0],
              displayName: [r[1], r[2]].filter(Boolean).join(' ') || r[3] || '',
              al_id: r[4] ?? null,
            }));
        }
      }

      // 726: Familien-Verbünde mitliefern — Geräte-IDs, die laut EUDI-Anker EINE
      // Person sind (Verwalter, der sein Kind von zwei eigenen Geräten verknüpft
      // hat → guardian_1 + guardian_2 = zwei Geräte-IDs DERSELBEN Person; ebenso
      // ein Kind mit mehreren Geräten für den Verwalter). Der Client faltet damit
      // die sonst doppelten Familien-Kontakte zu EINER Menschen-Zeile
      // (registerFamilyVerbund → person-identity). Bisher blieb der Verwalter beim
      // Kind DOPPELT sichtbar, bis ein Anruf die Geräte transient über
      // /call/guardian-targets zusammenführte — dieser Anker faltet schon beim
      // Login, ohne dass ein Anruf nötig ist.
      // EISERNE REGEL: reine server-autoritative Auflösung aus dem schon
      // bestehenden EUDI-Anker (eudi_identity_link), wie /call/guardian-targets —
      // NICHTS Neues wird gespeichert; der Client hält die Gruppen flüchtig.
      // Nur an den nachgewiesenen Eigentümer (authOwner-Gate unten).
      const familyVerbuende = [];
      {
        const seenVerbund = new Set();
        const familyPersonIds = [...guardians, ...linkedChildren.map(c => c.child_id)].filter(Boolean);
        for (const pid of familyPersonIds) {
          // Support #64: eudi-Cluster PLUS AL-ID-Geschwister — sonst fehlt ein aus
          // dem eudi-Cluster gefallenes Alt-Gerät des Verwalters in der Gruppe und
          // das Kind sieht ihn doppelt (getAccountLinkedDeviceIds).
          const group = [...getAccountLinkedDeviceIds(pid)];
          if (group.length < 2) continue; // Einzelgerät → nichts zu falten
          const key = [...group].sort().join('|');
          if (seenVerbund.has(key)) continue;
          seenVerbund.add(key);
          familyVerbuende.push(group);
        }
      }

      // Session erweitern. is_child/guardians bleiben IMMER auf der Session —
      // das ist server-interner Routing-State (Kinderschutz-Pushes), nicht das,
      // was zum Client geht.
      session.is_child = istKind;
      session.guardians = guardians;

      // Aufgabe 287: Sensible Felder (is_child, guardians, linked_children inkl.
      // Kind-Klarnamen/Spitznamen, family_contacts) gibt der WS-auth-Handshake —
      // wie /whoami in 280 — NUR gegen einen Eigentümer-Nachweis heraus. Bisher
      // prüfte der Handshake nur Klon-Konsistenz des Public-Keys, und das auch nur,
      // wenn überhaupt ein Key mitkam — wer ohne publicKeyJwk verband, bekam die
      // Kind-Daten ungeprüft (umging damit den 280-Fix über den WS-Weg). Der
      // Eigentümer-Nachweis (authOwner) wird oben — vor der Schreib-Seite (288) —
      // einmal berechnet und steuert beide Seiten des Handshakes. Ohne gültige
      // Signatur keine sensiblen Felder; die unsensiblen Felder (FSK,
      // nickname_self_edit, statuses) bleiben offen, der Sync bleibt funktionsfähig.

      // Aufgabe 376q: öffentliche AL-ID schon im auth_ok mitliefern. Bei einem
      // FRISCH erzeugten Konto fehlt sie beim Boot-`/whoami` noch (das Gerät steht
      // erst seit dem user_auth-INSERT oben in der DB) — der Nutzer sähe sonst bis
      // zum nächsten Neustart seine Geräte-ID als „seine AL-ID". Hier ist das Konto
      // nachweislich registriert; die Lazy-Vergabe greift, der Client spiegelt sie
      // sofort (use-inbox-listener → saveAlId). Unsensibel (öffentliche Profil-ID).
      const al_id = assignAlIdIfAbsent(deviceId, 'person');

      // Auth bestätigen. Unsensible Konto-Felder immer; sensible Felder nur an den
      // nachgewiesenen Eigentümer.
      ws.send(JSON.stringify({
        type: 'auth_ok',
        device_id: deviceId,
        al_id,
        fsk_stufe: fskStufe,
        nickname_self_edit: nickSelfEdit,
        statuses,
        // 374: Identitäts-Schlüssel der sichtbar-online beobachteten Ziele (live,
        // selbst-zertifizierend) — nur senden, wenn welche vorliegen.
        ...(Object.keys(presenceKeys).length ? { keys: presenceKeys } : {}),
        // 240e: Session-Token an den Client — er schickt ihn als
        // `x-session-token` bei HTTP-Aufrufen mit, die seine Identität
        // unfälschbar brauchen (z.B. /space-sync für Soft-Block-/Bann-Durchsetzung).
        session_token: sessionToken,
        ...(authOwner ? {
          is_child: istKind,
          guardians,
          linked_children: linkedChildren,
          family_contacts: familyContacts,
          // 726: Familien-Verbünde (Geräte EINER Person) — Client faltet doppelte
          // Familien-Kontakte zu EINER Menschen-Zeile.
          family_verbuende: familyVerbuende,
        } : {}),
      }));

      // Allen die MICH beobachten mitteilen dass ich online bin (nur wenn nicht versteckt)
      if (!hideOnline) {
        const myWatchers = presenceWatchers.get(presenceId);
        if (myWatchers) {
          // 374: meinen selbst-zertifizierenden Identitäts-Schlüssel live mitschicken,
          // damit ein Erstkontakt-Absender, der mich gerade beobachtet, den Namen für
          // mich verschlüsseln kann (Anker = 283), sobald ich online gehe.
          const myKey = getOnlineIdentityKey(presenceId);
          const update = JSON.stringify({
            type: 'presence_update',
            statuses: { [presenceId]: true },
            ...(myKey ? { keys: { [presenceId]: myKey } } : {}),
          });
          for (const w of myWatchers) {
            if (w !== ws && w.readyState === 1) w.send(update);
          }
        }
      }
      return;
    }

    // ── Knoten-Auth (Aufgabe 1217 Sub b, Card 6.73) ──────────────────────────
    //
    // Daemon authentifiziert sich nach dem Pairing per ECDSA-P-256-Signatur.
    // Zu signierende Daten: `node-auth|${node_id}|${timestamp}`. Timestamp
    // muss innerhalb von ±60 s liegen (Replay-Schutz). Erfolgreiche Auth setzt
    // wsNodeSessions + nodeSocketsByNodeId und sendet `node_auth_ok` mit den
    // gespeicherten Stammdaten (space_id, scoped_rooms). Die Verbindung kann
    // danach via `join`-Messages Raum-Verkehr empfangen (Sub d wiring später).
    if (msg.type === 'node_auth') {
      const nodeId = String(msg.node_id ?? '').slice(0, 64);
      const tsRaw = msg.timestamp;
      const sig = msg.signature;
      if (!nodeId || !tsRaw || !sig) {
        ws.send(JSON.stringify({ type: 'node_auth_error', error: 'missing_fields' }));
        ws.close(4001, 'Node auth missing fields');
        return;
      }
      const ts = Number(tsRaw);
      if (!Number.isFinite(ts) || Math.abs(Date.now() - ts) > 60_000) {
        ws.send(JSON.stringify({ type: 'node_auth_error', error: 'timestamp_skew' }));
        ws.close(4002, 'Node auth timestamp skew');
        return;
      }
      const dataToVerify = `node-auth|${nodeId}|${ts}`;
      verifyNodeSignature(nodeId, sig, dataToVerify).then((valid) => {
        if (!valid) {
          ws.send(JSON.stringify({ type: 'node_auth_error', error: 'invalid_signature' }));
          ws.close(4003, 'Node auth signature invalid');
          return;
        }
        const node = findNodeById(nodeId);
        if (!node || node.status !== 'active') {
          ws.send(JSON.stringify({ type: 'node_auth_error', error: 'node_revoked' }));
          ws.close(4004, 'Node revoked');
          return;
        }
        // Session etablieren
        const session = {
          node_id: node.id,
          space_id: node.space_id,
          scoped_rooms: node.scoped_rooms,
          // Aufgabe 182l (Weg C, Teil 2): Owner-Identität des Knotens einmalig
          // beim Auth festhalten — das Kanal-Lese-Gate beim Fan-Out prüft sie
          // in-memory gegen die Allowlist (kein DB-Hit pro Nachricht).
          claimed_by: getNodeClaimedBy(node.id),
          // Aufgabe 529: SFU-Inserat ({url, threshold}) oder null. Additiv, von
          // der Knoten-Signatur nicht gedeckt — nur ein bereits authentifizierter
          // Knoten erreicht diese Stelle, daher vertrauenswürdig.
          sfu: parseNodeSfuInserat(msg.sfu),
        };
        wsNodeSessions.set(ws, session);
        if (!nodeSocketsByNodeId.has(node.id)) nodeSocketsByNodeId.set(node.id, new Set());
        nodeSocketsByNodeId.get(node.id).add(ws);
        // Aufgabe 1217 Sub d (Card 6.73): Routing-Index pro Space füllen.
        if (!nodeSocketsBySpaceId.has(node.space_id)) nodeSocketsBySpaceId.set(node.space_id, new Set());
        nodeSocketsBySpaceId.get(node.space_id).add(ws);
        // last_seen_at touchen — sichtbar in Sub-c-Knoten-Liste als Online-Marker
        try {
          db.run(
            `UPDATE space_nodes SET last_seen_at = ? WHERE id = ?`,
            [new Date().toISOString(), node.id]
          );
        } catch {}
        ws.send(JSON.stringify({
          type: 'node_auth_ok',
          node_id: node.id,
          space_id: node.space_id,
          scoped_rooms: node.scoped_rooms,
          label: node.label,
        }));
        // 379a: kein Puffer-Replay beim Knoten-Connect mehr — der Server hält
        // keine Raum-Pakete vor. Der Knoten bekommt ab jetzt nur den live
        // laufenden Verkehr; offline verpasste Pakete holt er über den
        // P2P-Schnappschuss beim nächsten direkten Treffen nach.
      }).catch((err) => {
        console.error('[Node-1217b] node_auth verify fehlgeschlagen:', err.message);
        try {
          ws.send(JSON.stringify({ type: 'node_auth_error', error: 'verify_failed' }));
          ws.close(4005, 'Node auth verify failed');
        } catch {}
      });
      return;
    }

    // ── Space-Call: SFU-Token-Antwort vom Knoten (Aufgabe 529) ───────────────
    //
    // Der Knoten-Daemon hat auf eine `space_call_sfu_token_request` ein LiveKit-
    // Zugangs-Token (oder eine Absage) ausgestellt und schickt es über seine
    // Knoten-WS zurück. Der Server routet es per `requestId` an genau den
    // anfragenden Client. Sicherheit: kommt NUR von einem authentifizierten
    // Knoten-Socket (sonst könnte ein Client sich selbst Token-Antworten
    // unterschieben), und der Knoten muss zum selben Space gehören wie die
    // Anfrage. `targetId` wird auf die SERVER-gestempelte identity der Anfrage
    // gezwungen — der Knoten kann keine andere Ziel-Identität setzen.
    if (msg.type === 'space_call_sfu_token') {
      const nodeSession = wsNodeSessions.get(ws);
      if (!nodeSession) return; // nur von echten Knoten-Sockets
      const requestId = msg.requestId != null ? String(msg.requestId) : '';
      const pending = requestId ? sfuTokenRequests.get(requestId) : null;
      if (!pending) return; // unbekannt / abgelaufen / schon zugestellt
      sfuTokenRequests.delete(requestId);
      if (nodeSession.space_id !== pending.spaceId) return; // fremder Space
      if (!pending.ws || pending.ws.readyState !== 1) return; // Client weg
      pending.ws.send(JSON.stringify({
        type: 'space_call_sfu_token',
        spaceId: pending.spaceId,
        requestId,
        targetId: pending.deviceId, // server-gestempelt, nie vom Knoten
        ...(msg.error
          ? { error: String(msg.error) }
          : { url: msg.url, room: msg.room, token: msg.token }),
      }));
      return;
    }

    // ── Netzwerk-Helfer Sub/Unsub (Aufgabe 50, Card 2.4.22) ──────────────────
    //
    // Ein bereits per `auth` authentifiziertes Mitglieder-Gerät meldet sich als
    // opportunistischer Helfer für ein Haus an. Anders als Knoten brauchen
    // Helfer keine eigene Identitäts-Schicht — die WS ist bereits eine
    // User-Session. Zur Absicherung gegen fremde IDs signiert das Gerät
    // `helper-sub|<space_id>|<device_id>|<timestamp>` mit dem User-Identity-
    // Key (Skew ±60 s, identisches Muster wie /space-node/claim). Die
    // Founder/Admin-Gate ist clientseitig (Toggle nur dort sichtbar) — analog
    // zum Knoten-Claim, der serverseitig ebenfalls nur die ID-Kontrolle prüft.
    if (msg.type === 'helper_sub') {
      const session = wsSessions.get(ws);
      if (!session) {
        ws.send(JSON.stringify({ type: 'helper_sub_error', error: 'not_authenticated' }));
        return;
      }
      const spaceId = String(msg.space_id ?? '').slice(0, 128);
      const tsRaw = msg.timestamp;
      const sig = msg.signature;
      if (!spaceId || !sig || tsRaw == null) {
        ws.send(JSON.stringify({ type: 'helper_sub_error', error: 'missing_fields', space_id: spaceId }));
        return;
      }
      const ts = Number(tsRaw);
      if (!Number.isFinite(ts) || Math.abs(Date.now() - ts) > 60_000) {
        ws.send(JSON.stringify({ type: 'helper_sub_error', error: 'timestamp_skew', space_id: spaceId }));
        return;
      }
      const dataToVerify = `helper-sub|${spaceId}|${session.device_id}|${ts}`;
      verifyEcdsaSignature(session.device_id, String(sig), dataToVerify).then((valid) => {
        if (!valid) {
          ws.send(JSON.stringify({ type: 'helper_sub_error', error: 'invalid_signature', space_id: spaceId }));
          return;
        }
        let helper = wsHelperSessions.get(ws);
        if (!helper) {
          helper = { device_id: session.device_id, space_ids: new Set() };
          wsHelperSessions.set(ws, helper);
        }
        helper.space_ids.add(spaceId);
        if (!helperSocketsBySpaceId.has(spaceId)) helperSocketsBySpaceId.set(spaceId, new Set());
        helperSocketsBySpaceId.get(spaceId).add(ws);
        ws.send(JSON.stringify({ type: 'helper_sub_ok', space_id: spaceId }));
        // 379a: kein Puffer-Replay beim Helfer-Sub mehr — der Helfer relayt nur
        // noch den live laufenden Haus-Verkehr (kein Server-Puffer).
      }).catch((err) => {
        console.error('[Helper-50] helper_sub verify fehlgeschlagen:', err.message);
        try { ws.send(JSON.stringify({ type: 'helper_sub_error', error: 'verify_failed', space_id: spaceId })); } catch {}
      });
      return;
    }

    if (msg.type === 'helper_unsub') {
      const spaceId = String(msg.space_id ?? '').slice(0, 128);
      const helper = wsHelperSessions.get(ws);
      if (helper && spaceId) {
        helper.space_ids.delete(spaceId);
        const set = helperSocketsBySpaceId.get(spaceId);
        if (set) {
          set.delete(ws);
          if (set.size === 0) helperSocketsBySpaceId.delete(spaceId);
        }
        if (helper.space_ids.size === 0) wsHelperSessions.delete(ws);
      }
      ws.send(JSON.stringify({ type: 'helper_unsub_ok', space_id: spaceId }));
      return;
    }

    // ── Live Presence Toggle — Status im laufenden Betrieb ändern ──────────
    if (msg.type === 'update_presence') {
      if (!presenceId) return;
      const hide = !!msg.hideOnlineStatus;

      if (hide) {
        // Verstecken: nur als hidden markieren + Watcher-Abos auflösen.
        // 1332: onlineUsers bleibt unverändert, damit die Inbox-Zustellung den
        // Nutzer weiter live erreicht. Die Sichtbarkeit nach außen läuft
        // gesondert über hiddenPresenceUsers (siehe Auth-Branch oben).
        hiddenPresenceUsers.add(presenceId);
        // Watchers benachrichtigen: null = versteckt
        const myWatchers = presenceWatchers.get(presenceId);
        if (myWatchers) {
          const update = JSON.stringify({ type: 'presence_update', statuses: { [presenceId]: null } });
          for (const w of myWatchers) {
            if (w.readyState === 1) w.send(update);
          }
        }
        // Watcher-Abos dieses WS entfernen (Gegenseitigkeit)
        for (const id of watchIds) {
          const watchers = presenceWatchers.get(id);
          if (watchers) {
            watchers.delete(ws);
            if (watchers.size === 0) presenceWatchers.delete(id);
          }
        }
        watchIds = [];
        // 374 (Punkt 2): Auch ein VERSTECKTER Nutzer darf zu seinen ausdrücklich
        // beobachteten Zielen (z.B. ein frisch eingereihter Erstkontakt-Outbox-
        // Auftrag, der diese update_presence ausgelöst hat) einen Schnappschuss
        // mit dem live Identitäts-Schlüssel (Anker) der ONLINE Ziele bekommen —
        // sonst könnte der per Default versteckte Absender den Namen nie sealen.
        // Reiner Schnappschuss: KEIN Abo, KEIN Live-Push, eigene Sichtbarkeit
        // bleibt verborgen. Deckt sich mit dem statuses-Verhalten im auth_ok, das
        // ebenfalls unabhängig vom Hide-State antwortet.
        const snapIds = Array.isArray(msg.watchIds)
          ? msg.watchIds.map(id => String(id ?? '').slice(0, 64)).filter(Boolean).slice(0, 200)
          : [];
        if (snapIds.length) {
          const snapStatuses = {};
          const snapKeys = {};
          for (const id of snapIds) {
            const s = onlineUsers.get(id);
            const online = !!(s && s.size > 0);
            snapStatuses[id] = hiddenPresenceUsers.has(id) ? null : online;
            // 374/467b: Schlüssel eines ONLINE Ziels auch versteckt mitliefern
            // (siehe auth_ok-Branch) — sonst bleibt die Anfrage ungesealt liegen.
            if (online) {
              const k = getOnlineIdentityKey(id);
              if (k) snapKeys[id] = k;
            }
          }
          ws.send(JSON.stringify({
            type: 'presence_update',
            statuses: snapStatuses,
            ...(Object.keys(snapKeys).length ? { keys: snapKeys } : {}),
          }));
        }
      } else {
        // Sichtbar machen: Hidden-Marker löschen + Watchers abonnieren.
        // 1332: onlineUsers war ohnehin gefüllt (Auth-Branch trägt unabhängig
        // vom Hide-State ein), deshalb hier kein add nötig.
        hiddenPresenceUsers.delete(presenceId);
        // watchIds aus msg wiederherstellen
        watchIds = Array.isArray(msg.watchIds)
          ? msg.watchIds.map(id => String(id ?? '').slice(0, 64)).filter(Boolean).slice(0, 200)
          : [];
        for (const id of watchIds) {
          if (!presenceWatchers.has(id)) presenceWatchers.set(id, new Set());
          presenceWatchers.get(id).add(ws);
        }
        // Watchers benachrichtigen: wieder online
        const myWatchers = presenceWatchers.get(presenceId);
        if (myWatchers) {
          // 374: eigenen Identitäts-Schlüssel live mitschicken (siehe Auth-Branch).
          const myKey = getOnlineIdentityKey(presenceId);
          const update = JSON.stringify({
            type: 'presence_update',
            statuses: { [presenceId]: true },
            ...(myKey ? { keys: { [presenceId]: myKey } } : {}),
          });
          for (const w of myWatchers) {
            if (w !== ws && w.readyState === 1) w.send(update);
          }
        }
        // Aktuelle Statuses (+ 374: Identitäts-Schlüssel sichtbar-online beobachteter
        // Ziele) an Client senden. Das ist der Pfad, über den ein Erstkontakt-
        // Absender, der ein neues Ziel zu beobachten beginnt (update_presence mit
        // erweiterter watchIds-Liste), dessen live Schlüssel bekommt, falls es
        // bereits online ist.
        const statuses = {};
        const presenceKeys = {};
        for (const id of watchIds) {
          const s = onlineUsers.get(id);
          const online = !!(s && s.size > 0);
          statuses[id] = hiddenPresenceUsers.has(id) ? null : online;
          // 374/467b: Schlüssel eines ONLINE Ziels auch versteckt mitliefern
          // (siehe auth_ok-Branch) — sonst bleibt die Anfrage ungesealt liegen.
          if (online) {
            const k = getOnlineIdentityKey(id);
            if (k) presenceKeys[id] = k;
          }
        }
        ws.send(JSON.stringify({
          type: 'presence_update',
          statuses,
          ...(Object.keys(presenceKeys).length ? { keys: presenceKeys } : {}),
        }));
      }
      return;
    }

    // ── Kind-Aktion: Kind will etwas tun → Server leitet an Verwalter ──────
    if (msg.type === 'child_action_request') {
      const session = wsSessions.get(ws);
      if (!session?.is_child || !session.guardians?.length) return;

      const requestId = `cr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const notify = JSON.stringify({
        type: 'child_action_request',
        request_id: requestId,
        child_id: session.device_id,
        action: String(msg.action ?? '').slice(0, 50),
        details: String(msg.details ?? '').slice(0, 200),
      });

      // 372: Reine P2P-Zustellung, KEIN Server-Puffer. An jeden gerade online
      // Verwalter live senden; ist ein Verwalter offline, kein 24-h-Puffer mehr
      // — stattdessen ein inhaltsfreier Weck-Ruf an seine Geräte. Seine App
      // reconnectet, das Kind-Gerät reicht die Anfrage beim nächsten Versuch
      // erneut durch (Bridge ist best-effort, siehe parent-inbox.ts).
      for (const parentId of session.guardians) {
        const parentSockets = onlineUsers.get(parentId);
        let delivered = false;
        if (parentSockets?.size) {
          for (const pw of parentSockets) {
            if (pw.readyState === 1) { try { pw.send(notify); delivered = true; } catch {} }
          }
        }
        if (!delivered) wakeupTargetDevices(parentId);
      }

      // Kind bekommt Bestätigung dass Anfrage gesendet wurde
      ws.send(JSON.stringify({ type: 'child_action_pending', request_id: requestId }));
      return;
    }

    // ── Kind→Verwalter-Bridge: verschlossener Umschlag (812) ─────────────────
    // Ein Kind-Gerät meldet seinen Verwaltern etwas: eine fremde Kontaktanfrage an
    // ein gelocktes Kind (302), seine eigene Entscheidung darüber (343d), ein
    // Kalender-Abo bzw. den Wunsch danach (154l/154q) oder eine angebundene eigene
    // Cloud (590b). Bis 812 waren das FÜNF Wire-Typen, und wir lasen ihren Inhalt im
    // Klartext mit — Name des Fremden, bis zu 80 Zeichen echter Nachrichten-Text,
    // Raum-Name. Wir haben ihn sogar selbst gekürzt.
    //
    // EISERNE REGEL: Wir dürfen vermitteln, nicht mitlesen. Das Kind verschließt die
    // Nutzdaten jetzt gegen den Schlüssel JEDES ihm bekannten Verwalter-Geräts
    // (`sealForGuardians`); wir sehen nur noch gleich große, undurchsichtige
    // Umschläge. Auch WELCHE der fünf Meldungen es ist, steht im Umschlag — darum
    // ein einziger Wire-Typ statt fünf. Nichts wird gespeichert: reines
    // Live-Durchreichen (372) + inhaltsfreier Weck-Ruf an offline Geräte.
    //
    // child_id stammt weiter aus der authentifizierten Sitzung (kein Vertrauen auf
    // Client-Felder, keine Signatur und damit kein Passkey-Touch pro Meldung). Das
    // Kind legt seine eigene ID zusätzlich IN den Umschlag; der Verwalter vergleicht
    // beide und verwirft bei Abweichung. Fail-closed bleibt: ohne den signierten
    // approve-contact-Pfad (4.9/297) kommt nie ein Kontakt beim Kind durch.
    if (msg.type === 'guardian_relay') {
      const session = wsSessions.get(ws);
      if (!session?.is_child || !session.guardians?.length) return;
      // Ein Umschlag pro Verwalter-Gerät. Deckel gegen Aufblähen: mehr Geräte als
      // hier kann eine Verwalter-Person real nicht haben.
      const sealed = Array.isArray(msg.sealed)
        ? msg.sealed.filter((s) => typeof s === 'string' && s.length <= 8192).slice(0, 16)
        : [];
      if (!sealed.length) return;
      const notify = JSON.stringify({
        type: 'child_guardian_relay',
        child_id: session.device_id,
        sealed,
      });
      for (const parentId of session.guardians) {
        pushToGuardianDevicesLive(parentId, notify);
      }
      return;
    }

    // ── Verwalter antwortet auf Kind-Aktion ──────────────────────────────────
    if (msg.type === 'child_action_response') {
      const childId = String(msg.child_id ?? '');
      const approved = msg.approved === true;
      if (!childId) return;

      const notify = JSON.stringify({
        type: 'child_action_response',
        request_id: msg.request_id ?? '',
        approved,
        action: msg.action ?? '',
      });

      // 372: Reine P2P-Zustellung, KEIN Server-Puffer. Ist das Kind-Gerät offline,
      // kein 24-h-Puffer mehr — stattdessen ein Weck-Ruf; der Verwalter wiederholt
      // die Antwort beim nächsten Online-Zeitpunkt des Kindes.
      const childSockets = onlineUsers.get(childId);
      let delivered = false;
      if (childSockets?.size) {
        for (const cw of childSockets) {
          if (cw.readyState === 1) { try { cw.send(notify); delivered = true; } catch {} }
        }
      }
      if (!delivered) wakeupTargetDevices(childId);
      return;
    }

    // ── Verwalter sendet Kind-Profil (P2P-Sync) ───────────────────────────────
    if (msg.type === 'child_profile_sync') {
      const session = wsSessions.get(ws);
      if (!session) return;
      const childId = String(msg.child_id ?? '');
      if (!childId) return;

      // Prüfen ob Sender tatsächlich Verwalter ist
      const rows = db.exec(`SELECT guardian_1, guardian_2 FROM user_auth WHERE device_id = ?`, [childId]);
      if (!rows.length || !rows[0].values.length) return;
      const [v1, v2] = rows[0].values[0];
      if (!isGuardianMatch(session.device_id, v1, v2)) return;

      // 368h: Das Kind-Profil läuft Ende-zu-Ende (PWCv1) — der Server sieht und
      // speichert keinen Klartext-Namen mehr. Der Sender (Verwalter) liefert pro
      // Empfänger einen empfänger-gebundenen Ciphertext:
      //   encrypted_profiles: { [empfaenger-aregoland-id]: PWCv1-Base64 }
      // Der Server leitet/puffert nur den jeweiligen Ciphertext + die
      // Routing-Metadaten (Empfänger-ID). Kein Klartext-Fallback — wer ohne
      // `encrypted_profiles` sendet (Alt-Client), wird verworfen.
      const encProfiles = (msg.encrypted_profiles && typeof msg.encrypted_profiles === 'object')
        ? msg.encrypted_profiles : null;
      if (!encProfiles) return;

      // Welcher Verwalter ist der ANDERE (nicht der Sender)? Empfänger sind das
      // Kind + der zweite Verwalter — jeweils die kanonische ID, an die der
      // Blob gebunden ist. Die weiteren eigenen Geräte eines Empfängers holen
      // das Profil über Device-Sync (368i), nicht über diesen Kanal.
      const senderLinked = getLinkedDeviceIds(session.device_id);
      const senderIsV1 = v1 && (v1 === session.device_id || senderLinked.has(v1));
      const otherGuardian = senderIsV1 ? v2 : v1;

      // 483l: KEIN Server-Puffer mehr (pending_child_sync ist ausgebaut). Der Server
      // VERMITTELT nur noch live an gerade online-Empfänger und weckt offline-Geräte
      // inhaltslos (wakeupTargetDevices) — er speichert nichts. Die DAUERHAFTE
      // Zustellung über lange Offline-Zeiten leistet die lokale Hold-und-Pull-Outbox
      // auf dem Verwalter-Gerät (guardian-delivery-outbox.ts, child_profile_sync via
      // Inbox-Relay + Backoff + Kind-Pull). Die Guardian-Prüfung oben bleibt der
      // Schutz des validierten Live-Relays.
      const recipients = [childId, otherGuardian].filter(Boolean);
      const seen = new Set();
      for (const recipientId of recipients) {
        if (recipientId === session.device_id || seen.has(recipientId)) continue;
        seen.add(recipientId);
        const cipher = encProfiles[recipientId];
        if (typeof cipher !== 'string' || !cipher) continue;
        const payload = JSON.stringify({
          type: 'child_profile_sync',
          child_id: childId,
          from: session.device_id,
          encrypted_profile: cipher,
        });
        let delivered = false;
        const sockets = onlineUsers.get(recipientId);
        if (sockets) {
          for (const s of sockets) {
            if (s.readyState === 1) { try { s.send(payload); delivered = true; } catch {} }
          }
        }
        if (!delivered) wakeupTargetDevices(recipientId);
      }
      return;
    }

    // 483l: `child_profile_sync_ack` (löschte den Server-Puffer) ist ENTFERNT — es
    // gibt keinen Server-Puffer mehr. Die Empfangs-Quittung läuft jetzt SIGNIERT
    // direkt ans Verwalter-Gerät (guardian_delivery_ack), das daraufhin die lokal
    // gehaltene Zustellung löscht.

    // ── Kind sendet erlaubte Profiländerungen (Self-Edit) ────────────────────
    if (msg.type === 'child_profile_self_edit') {
      const session = wsSessions.get(ws);
      if (!session?.is_child || !session.guardians?.length) return;

      // FSK prüfen für Berechtigungen
      const fskRows = db.exec(`SELECT fsk_stufe FROM user_auth WHERE device_id = ?`, [session.device_id]);
      const fskLevel = fskRows.length && fskRows[0].values.length ? fskRows[0].values[0][0] : 6;

      // Nur erlaubte Felder durchlassen
      const allowed = { nickname: msg.profile?.nickname };
      if (fskLevel >= 16) {
        allowed.socialLinks = msg.profile?.socialLinks;
        allowed.contactEntries = msg.profile?.contactEntries;
      }

      const payload = JSON.stringify({
        type: 'child_profile_self_edit',
        child_id: session.device_id,
        profile: allowed,
        fsk_stufe: fskLevel,
      });

      // An alle Verwalter senden — Aufgabe 79 (Sub b): inkl. ALLER verknüpften
      // Geräte jedes Verwalters, nicht nur der einen gespeicherten ID.
      for (const parentId of session.guardians) {
        pushToGuardianDevices(parentId, payload);
      }
      return;
    }

    // ── Space-Call: SDP-Relay (gezielt an einen Teilnehmer) ─────────────────
    if (msg.type === 'space_call_sdp') {
      const session = wsSessions.get(ws);
      if (!session) return;
      const spaceId = String(msg.spaceId ?? '');
      const targetId = String(msg.targetId ?? '');
      const call = spaceCalls.get(spaceId);
      if (!call || !call.participants.has(session.device_id)) return;
      const payload = JSON.stringify({
        type: 'space_call_sdp',
        spaceId,
        fromId: session.device_id,
        targetId,
        // 448bs: Der Server reicht den Aufbau-Zettel nur durch. `sealedSdp` ist
        // Ende-zu-Ende versiegelt (AES-GCM unter dem Call-Sender-Key des Absenders)
        // — der Server kann SDP/IP NICHT lesen. `sdp` (Klartext) bleibt für
        // Alt-Clients; nach dem Rollout senden alle nur noch `sealedSdp`.
        // undefined-Felder fallen bei JSON.stringify automatisch weg.
        sdp: msg.sdp,
        sealedSdp: msg.sealedSdp,
        sdpType: msg.sdpType, // 'offer' | 'answer'
      });
      const targetWs = call.participants.get(targetId);
      if (targetWs?.readyState === 1) targetWs.send(payload);
      // Aufgabe 25: Kopie an Knoten als Replay-Puffer.
      fanOutSpaceCallToInfra(spaceId, payload, ws);
      return;
    }

    // ── Space-Call: ICE Candidate Relay ───────────────────────────────────────
    if (msg.type === 'space_call_ice') {
      const session = wsSessions.get(ws);
      if (!session) return;
      const spaceId = String(msg.spaceId ?? '');
      const targetId = String(msg.targetId ?? '');
      const call = spaceCalls.get(spaceId);
      if (!call || !call.participants.has(session.device_id)) return;
      const payload = JSON.stringify({
        type: 'space_call_ice',
        spaceId,
        fromId: session.device_id,
        targetId,
        // 448bs: nur durchreichen. `sealedCandidate` ist versiegelt (IP/Port für
        // den Server unlesbar); `candidate` (Klartext) nur noch für Alt-Clients.
        candidate: msg.candidate,
        sealedCandidate: msg.sealedCandidate,
      });
      const targetWs = call.participants.get(targetId);
      if (targetWs?.readyState === 1) targetWs.send(payload);
      fanOutSpaceCallToInfra(spaceId, payload, ws);
      return;
    }

    // ── Space-Call: Leave ─────────────────────────────────────────────────────
    if (msg.type === 'space_call_leave') {
      const session = wsSessions.get(ws);
      if (!session) return;
      const spaceId = String(msg.spaceId ?? '');
      const call = spaceCalls.get(spaceId);
      if (!call || !call.participants.has(session.device_id)) return;

      const leavingId = session.device_id;
      call.participants.delete(leavingId);

      // Moderator-Übergabe wenn Moderator verlässt
      if (call.moderatorId === leavingId && call.participants.size > 0) {
        call.moderatorId = call.participants.keys().next().value;
      }

      const leaveMsg = JSON.stringify({
        type: 'space_call_participant_left',
        spaceId,
        deviceId: leavingId,
        participantCount: call.participants.size,
        moderatorId: call.moderatorId,
        moderatorIds: callModeratorIds(spaceId, call),
        mode: 'mesh',
      });
      if (call.participants.size === 0) {
        spaceCalls.delete(spaceId);
      } else {
        for (const [, peer] of call.participants) {
          if (peer.readyState === 1) peer.send(leaveMsg);
        }
      }
      // Aufgabe 25: Knoten-Fan-Out (auch bei letztem Leave — Knoten merkt
      // sich „Call beendet" für die Replay-Logik).
      fanOutSpaceCallToInfra(spaceId, leaveMsg, ws);

      // Auch aus Room-System entfernen. Die Skalar-`roomId` ist für einen
      // space-call-Client verlässlich (space-call nutzt eigene typed messages,
      // erreicht den generischen Relay nie, der `roomId` ohnehin nicht mehr
      // mutiert). 740: den Room auch aus `ws._rooms` lösen, falls er dort steht.
      if (roomId?.startsWith('space-call:')) {
        const room = rooms.get(roomId);
        if (room) {
          room.delete(ws);
          if (room.size === 0) rooms.delete(roomId);
        }
        ws._rooms.delete(roomId);
        roomId = null;
      }
      return;
    }

    // ── Space-Call: SFU-Token-Anfrage (Aufgabe 529) ─────────────────────────
    //
    // Ein Teilnehmer will ab dem Mesh→SFU-Übergang über die SFU des eigenen
    // Haus-Knotens joinen und braucht dafür ein LiveKit-Zugangs-Token. Der
    // Server relayt die Anfrage an die SFU-Knoten des Space; der Knoten-Daemon
    // stellt das Token lokal aus (kein Token/Media über fremde Infrastruktur)
    // und antwortet mit `space_call_sfu_token`, das der Server zurückroutet.
    //
    // SICHERHEIT (hart): Die `identity` wird hier SERVER-seitig aus der
    // authentifizierten Session gestempelt (= verifizierte deviceId); ein vom
    // Client mitgeschickter Identitäts-Wert wird VERWORFEN. Sonst könnte ein
    // Client ein SFU-Token auf eine fremde Identität ausstellen lassen
    // (Spoofing im SFU-Room). Nur ein aktueller Call-Teilnehmer darf anfragen.
    if (msg.type === 'space_call_sfu_token_request') {
      const session = wsSessions.get(ws);
      if (!session) return;
      const spaceId = String(msg.spaceId ?? '');
      if (!spaceId) return;
      const call = spaceCalls.get(spaceId);
      // Gleiches Gate wie Mute/Kick: ohne aktive Call-Session (diese WS hält den
      // Teilnehmer) kein SFU-Token.
      if (!call || call.participants.get(session.device_id) !== ws) return;

      const identity = session.device_id; // server-verifiziert, Client-Wert ignoriert
      const requestId = (typeof msg.requestId === 'string' || typeof msg.requestId === 'number')
        ? String(msg.requestId).slice(0, 128)
        : randomUUID();

      const spaceSfu = getSpaceSfu(spaceId);
      if (!spaceSfu) {
        ws.send(JSON.stringify({ type: 'space_call_sfu_token', spaceId, requestId, targetId: identity, error: 'sfu_unavailable' }));
        return;
      }

      // Anfrage merken (requestId → anfragender Client), damit die Knoten-Antwort
      // exakt zurückgeroutet wird (kurze TTL gegen Karteileichen).
      sfuTokenRequests.set(requestId, { ws, spaceId, deviceId: identity, expires: Date.now() + SFU_TOKEN_REQUEST_TTL_MS });

      // Server-gestempelte Anfrage gezielt an die SFU-Knoten des Space relayen
      // (nur Knoten mit SFU-Inserat — ein Nicht-SFU-Knoten würde nur absagen).
      const relayText = JSON.stringify({
        type: 'space_call_sfu_token_request',
        spaceId,
        identity, // server-verifiziert
        requestId,
      });
      const delivered = relayToSpaceSfuNodes(spaceId, relayText);
      if (delivered === 0) {
        // Race: SFU-Knoten ist zwischen getSpaceSfu und hier weggefallen.
        sfuTokenRequests.delete(requestId);
        ws.send(JSON.stringify({ type: 'space_call_sfu_token', spaceId, requestId, targetId: identity, error: 'sfu_unavailable' }));
      }
      return;
    }

    // ── Space-Call: Moderator mute-remote ────────────────────────────────────
    if (msg.type === 'space_call_mute_remote') {
      const session = wsSessions.get(ws);
      if (!session) return;
      const spaceId = String(msg.spaceId ?? '');
      const targetId = String(msg.targetId ?? '');
      const call = spaceCalls.get(spaceId);
      // 202k: rollengebundene Moderation — wer das Recht `moderateCalls` hat
      // (Founder/Admin oder Custom-Rolle), darf muten; sonst Alt-Pfad „erster
      // Joiner = Moderator" (fail-open, solange keine Mod-Allowlist publiziert).
      if (!call || !isCallModerator(spaceId, call, session.device_id)) return;
      const payload = JSON.stringify({
        type: 'space_call_muted_by_moderator',
        spaceId,
        targetId,
        moderatorId: session.device_id,
        track: msg.track ?? 'audio', // 'audio' | 'video'
      });
      const targetWs = call.participants.get(targetId);
      if (targetWs?.readyState === 1) targetWs.send(payload);
      fanOutSpaceCallToInfra(spaceId, payload, ws);

      // Aufgabe 529g: Im SFU-Modus den Track zusätzlich SERVER-seitig auf der
      // SFU stummschalten (RoomService.MutePublishedTrack im Daemon), damit ein
      // manipulierter Client den Mute nicht einfach ignorieren kann. Moderator-
      // Recht oben geprüft; No-Op, falls der Call gerade Mesh ist.
      if (getSpaceSfu(spaceId)) {
        relayToSpaceSfuNodes(spaceId, JSON.stringify({
          type: 'space_call_sfu_mute',
          spaceId,
          identity: targetId,
          track: msg.track === 'video' ? 'video' : 'audio',
        }));
      }
      return;
    }

    // ── Buchungs-Sync: NICHT mehr über WebSocket (366g) ──────────────────
    // Die WS-Pfade space_slot_booked / space_booking_request /
    // space_slot_reminder reichten Buchungs-Inhalt (Frei-Text-Anfrage bis 500
    // Zeichen, Termin-Titel) im KLARTEXT durch den Server und pufferten ihn bei
    // Offline-Empfänger offen lesbar in der Inbox. Der komplette Buchungs-Sync
    // lief seit 226 (Variante C) E2E-verschlüsselt über den HTTP-Relay; 379c hat
    // auch diesen Relay entfernt — der Sync läuft jetzt rein P2P (DataChannel),
    // der Server reicht gar keinen Buchungs-Inhalt mehr weiter. Es gibt im
    // gesamten Client/Desktop/Android keinen Sender mehr für diese drei
    // WS-Typen — sie sind entfernt, damit kein Klartext-Buchungs-Pfad mehr
    // existiert. (Audit 366a / Schublade 3.)

    if (msg.type === 'space_call_kick') {
      const session = wsSessions.get(ws);
      if (!session) return;
      const spaceId = String(msg.spaceId ?? '');
      const targetId = String(msg.targetId ?? '');
      const call = spaceCalls.get(spaceId);
      // 202k: rollengebundene Moderation (siehe mute_remote).
      if (!call || !isCallModerator(spaceId, call, session.device_id)) return;
      const targetWs = call.participants.get(targetId);

      // Gekickten Teilnehmer informieren und entfernen
      const kickedPayload = JSON.stringify({
        type: 'space_call_kicked',
        spaceId,
        targetId,
        moderatorId: session.device_id,
      });
      if (targetWs?.readyState === 1) targetWs.send(kickedPayload);
      call.participants.delete(targetId);

      // Allen verbleibenden Teilnehmern melden
      const kickMsg = JSON.stringify({
        type: 'space_call_participant_left',
        spaceId,
        deviceId: targetId,
        participantCount: call.participants.size,
        moderatorId: call.moderatorId,
        moderatorIds: callModeratorIds(spaceId, call),
        mode: 'mesh',
        reason: 'kicked',
      });
      for (const [, peer] of call.participants) {
        if (peer.readyState === 1) peer.send(kickMsg);
      }

      if (call.participants.size === 0) {
        spaceCalls.delete(spaceId);
      }

      // Aufgabe 25: Knoten-Fan-Out für den Kick — sowohl der „kicked"-Frame
      // für den Replay-Puffer als auch der participant_left-Broadcast.
      fanOutSpaceCallToInfra(spaceId, kickedPayload, ws);
      fanOutSpaceCallToInfra(spaceId, kickMsg, ws);

      // Aufgabe 529g: Im SFU-Modus reicht das kooperative Signaling nicht — ein
      // manipulierter Client könnte mit gültigem Token im LiveKit-Room
      // verbleiben und weiter publizieren. Hostet das Haus eine SFU, weisen wir
      // deren Knoten an, den Teilnehmer SERVER-seitig aus dem Room zu werfen
      // (RoomService.RemoveParticipant im Daemon). Das Moderator-Recht ist oben
      // bereits geprüft (`isCallModerator`); `identity` ist die Ziel-deviceId.
      // Harmloser No-Op, falls der Call gerade Mesh ist (Ziel nicht im Room).
      if (getSpaceSfu(spaceId)) {
        relayToSpaceSfuNodes(spaceId, JSON.stringify({
          type: 'space_call_sfu_kick',
          spaceId,
          identity: targetId,
        }));
      }

      // Gekickten aus Room-System entfernen
      const callRoomId = `space-call:${spaceId}`;
      const callRoom = rooms.get(callRoomId);
      if (callRoom && targetWs) {
        callRoom.delete(targetWs);
        if (callRoom.size === 0) rooms.delete(callRoomId);
      }
      return;
    }

    // ── Relay (blindes Weiterleiten) ─────────────────────────────────────────
    // 740 (Multiplex): Ziel-Room dieses Frames. Ein Mux-Client (mehrere Rooms auf
    // einer Leitung) adressiert per `msg.room`; ein Legacy-Client (ein Room pro
    // WS) sendet ohne `room`-Feld und nutzt die an die WS gebundene Skalar-roomId.
    // Sicherheit: Wer per `msg.room` adressiert, darf NUR in Rooms senden, denen
    // er beigetreten ist (`ws._rooms`) — sonst könnte ein Client blind in fremde
    // Rooms spammen (bei Legacy ist das implizit durch die eine Bindung gegeben).
    // Der restliche Relay-Block läuft über die LOKALE `relayRoom` — die Skalar-
    // `roomId` bleibt bewusst UNVERÄNDERT (die connection-Bindung), damit der
    // close-Handler / space-call-Cleanup sich weiter auf sie verlassen können.
    const relayRoom = (typeof msg.room === 'string' && msg.room) ? msg.room : roomId;
    if (!relayRoom) return;
    if (msg.room && !ws._rooms.has(relayRoom)) return;

    const senderSession = wsSessions.get(ws);

    // Aufgabe 1176/1208: Block-Wand für space-chat:/space-meta:/space-call:-
    // Räume. Permanent-Bann hat Vorrang vor Soft-Block; bei Treffer wird der
    // Relay-Pfad nicht ausgeführt, der Sender bekommt einen strukturierten
    // Fehler. Bei space-call ist der Permanent-Bann-Hook bereits oben beim
    // Join scharf — Doppel-Check schadet nicht, falls die WS-Verbindung
    // schon stand bevor der Bann gesetzt wurde.
    if (senderSession && relayRoom) {
      let blockScope = null;
      let blockSpaceId = null;
      if (relayRoom.startsWith('space-chat:')) {
        blockScope = 'space-post';
        // Räume: space-chat:<spaceId>:<channelId>
        blockSpaceId = relayRoom.slice('space-chat:'.length).split(':')[0];
      } else if (relayRoom.startsWith('space-meta:')) {
        blockScope = 'space-post';
        blockSpaceId = relayRoom.slice('space-meta:'.length).split(':')[0];
      } else if (relayRoom.startsWith('space-call:')) {
        blockScope = 'space-call';
        blockSpaceId = relayRoom.slice('space-call:'.length).split(':')[0];
      }
      if (blockSpaceId) {
        const ban = findActiveSpaceBan(blockSpaceId, senderSession.device_id);
        if (ban) {
          try {
            ws.send(JSON.stringify({
              type: 'space_ban_blocked',
              space_id: ban.space_id,
              set_at: ban.set_at,
            }));
          } catch {}
          return;
        }
      }
      if (blockScope && blockSpaceId) {
        const block = findActiveSoftBlock(senderSession.device_id, blockScope, blockSpaceId);
        if (block) {
          try {
            ws.send(JSON.stringify({
              type: 'soft_block_blocked',
              scope: block.scope,
              scope_target: block.scope_target,
              expires_at: block.expires_at,
              reason: block.reason,
            }));
          } catch {}
          return;
        }
      }
    }

    const text = raw.toString();

    // Aufgabe 1217 Sub d (Card 6.73): Knoten-Fan-Out. Knoten sind keine
    // Raum-Peers — sie werden serverseitig zusätzlich beliefert. Reihenfolge
    // im Spec: Knoten (Vorrang) → Helfer-Geräte → Inbox-Relay (24h-Puffer).
    // Wenn mindestens ein Knoten geliefert wurde, entfällt das 24h-Puffern
    // für space-chat:/space-meta: — der Knoten hält den Verkehr und kann
    // ihn an offline Mitglieder ausspielen (Card 6.24/6.27).
    let nodeDelivered = 0;
    if (relayRoom.startsWith('space-chat:') || relayRoom.startsWith('space-meta:')) {
      const nodeSockets = getScopedNodeSocketsForWsRoom(relayRoom);
      for (const peer of nodeSockets) {
        if (peer !== ws) {
          try { peer.send(text); nodeDelivered++; } catch {}
        }
      }
      // Aufgabe 50/54 (Card 2.4.22): Helfer-Geräte sind ein zusätzlicher
      // Live-Relay — sie springen nur ein, wenn kein Knoten den Verkehr
      // genommen hat (Reihenfolge Knoten → Helfer → Inbox) und beschleunigen
      // die Zustellung an online Mitglieder. Sie unterdrücken das
      // 24h-Inbox-Puffern NICHT (Aufgabe 54): ein Helfer ist ein flüchtiges
      // Mitglieds-Gerät (Puffer nur im RAM, kein Pull-Catch-up), also kein
      // Ersatz für die zuverlässige Server-Inbox. Nur ein persistenter Knoten
      // (Card 6.24/6.27) darf das Puffern ersetzen.
      if (nodeDelivered === 0) {
        const spaceId = parseSpaceIdFromWsRoom(relayRoom);
        const helperSockets = getHelperSocketsForSpace(spaceId, ws);
        // Aufgabe 182l (Weg C, Teil 2): Helfer gegen die Kanal-Lese-Allowlist
        // gaten — ein beschränkter Kanal wird nur an Helfer weitergeleitet,
        // deren Owner (helper.device_id) ihn lesen darf. `null` = offen.
        const readers = channelReaderSetForWsRoom(relayRoom);
        for (const peer of helperSockets) {
          if (readers !== null) {
            const hs = wsHelperSessions.get(peer);
            if (!hs || !forwardOwnerMayRead(readers, hs.device_id)) continue;
          }
          try { peer.send(text); } catch {}
        }
      }
    }

    const room = rooms.get(relayRoom);
    if (!room) {
      if (relayRoom.startsWith('inbox:')) {
        // Multi-Device-Fallback (Aufgabe 1070, Sub a): Ziel-ID offline →
        // an verknüpftes online-Gerät zustellen, das die P2P-Distribution übernimmt.
        const targetId = relayRoom.slice('inbox:'.length);
        const fallback = getOnlineLinkedFallbackSockets(targetId);
        if (fallback) {
          for (const peer of fallback.sockets) {
            if (peer.readyState === 1) peer.send(text);
          }
        } else {
          // 379a: kein 24-h-Puffer mehr — nur Weck-Ruf. Der Sender wiederholt,
          // sobald das Ziel wieder online ist.
          wakeupTargetDevices(targetId);
        }
        return;
      }
      // 379a: kein Raum existiert und (für space-chat:/space-meta:) kein Knoten/
      // Helfer hat live genommen → der Server puffert NICHTS mehr. Offline
      // verpasste Raum-Pakete holt das Mitglied über den P2P-Schnappschuss nach.
      return;
    }

    // 740 (Multiplex): Fehlt dem Frame das `room`-Feld (Legacy-Sender mit einem
    // Room pro WS), bekommt ein Mux-Empfänger es injiziert — sonst kann seine
    // gemeinsame Leitung den Frame keinem Room zuordnen. Roher Durchreich-Pfad
    // (`text`) bleibt für den Normalfall (Sender taggt schon ODER Empfänger ist
    // Legacy) ohne parse/stringify-Overhead; injiziert wird nur im Übergangsfall.
    const hasRoomTag = typeof msg.room === 'string' && msg.room;
    let taggedText = null; // lazy: erst beim ersten Mux-Empfänger ohne Tag bauen
    let delivered = 0;
    for (const peer of room) {
      if (peer !== ws && peer.readyState === 1) {
        if (!hasRoomTag && peer._isMux) {
          if (taggedText === null) taggedText = JSON.stringify({ ...msg, room: relayRoom });
          peer.send(taggedText);
        } else {
          peer.send(text);
        }
        delivered++;
      }
    }

    // 370/379a: device-sync UND der Server-Puffer sind hier bewusst weg. Findet
    // ein Inbox-/Raum-Paket gerade keinen online-Empfänger, wird es NICHT
    // gepuffert — der Server bleibt reines Relay. Für die Inbox versucht er noch
    // den Multi-Device-Fallback und weckt sonst das Ziel (inhaltsfrei); Raum-
    // Pakete holt das Mitglied über den P2P-Schnappschuss beim nächsten Treffen.
    if (delivered === 0 && nodeDelivered === 0 && relayRoom.startsWith('inbox:')) {
      const targetId = relayRoom.slice('inbox:'.length);
      const fallback = getOnlineLinkedFallbackSockets(targetId);
      if (fallback) {
        for (const peer of fallback.sockets) {
          if (peer.readyState === 1) peer.send(text);
        }
        return;
      }
      wakeupTargetDevices(targetId);
    }
  });

  ws.on('close', () => {
    // 1227c: Desktop-Session-Registry säubern + laufende Relays abreißen.
    // Wenn diese WS zur Tauri-PC-Wolke gehörte, sind alle gerade laufenden
    // HTTP-Pipes (Upload-Empfänger / Download-Sender) tot.
    const closingSession = wsSessions.get(ws);
    if (closingSession?.client_type === 'aregoland-desktop' && closingSession.device_id) {
      unregisterDesktopSession(closingSession.device_id, ws);
    }

    // ── Room Cleanup ─────────────────────────────────────────────────────────
    // 740 (Multiplex): Eine WS kann MEHRERE Rooms tragen — ALLE abräumen. Pro Room:
    //  - peer_left NUR bei echter Mitgliedschaft (`room.delete(ws)` wahr) — ein nie
    //    aufgenommener Joiner (Room voll / Bann / Kanal-Gate) meldet nichts, sonst
    //    rissen die echten Mitglieder ihre gesunde WebRTC-Schicht ab (740a).
    //  - UND nur, wenn die WS nicht per selfId-Verdrängung aus GENAU DIESEM Room
    //    rausflog (`_evictedRooms`, 654: der frische Socket erbt den Platz, der
    //    verdrängte Zombie darf den echten Partner nicht fälschlich abreißen) —
    //    pro Room, damit eine Mux-Leitung nicht das peer_left ihrer übrigen Rooms
    //    mit-unterdrückt.
    // Zusätzlich die Skalar-`roomId` in die Räum-Menge: ein abgewiesener Joiner ist
    // NIE in `_rooms` (der full-/gate-Return kam vor `room.add`), kann aber eine
    // leere Room-Zelle angelegt haben (`rooms.set` läuft vor der Aufnahme). Da
    // `roomId` beim Legacy-Client auf genau diesen (letzten, einzigen) Room zeigt
    // und der Relay sie nicht mehr mutiert, räumt `room.size === 0` sie mit. (Nur
    // ein Legacy-Client, der nach einem Ban/Gate-Reject auf DEMSELBEN Socket einen
    // ANDEREN Room joint, könnte die Zelle des ersten überstehen lassen — ein sehr
    // enger, nicht real auftretender Fall: Ban/Gate gibt es nur für space-*-Rooms,
    // und Mux läuft ausschließlich über gate-freie Pair-Rooms.)
    const roomsToClean = new Set(ws._rooms);
    if (roomId) roomsToClean.add(roomId);
    for (const r of roomsToClean) {
      const room = rooms.get(r);
      if (!room) continue;
      const wasMember = room.delete(ws);
      if (wasMember && !ws._evictedRooms.has(r)) {
        for (const peer of room) {
          if (peer.readyState === 1) peer.send(JSON.stringify({ type: 'peer_left', peers: room.size, room: r }));
        }
      }
      if (room.size === 0) rooms.delete(r);
    }

    // ── Space-Call Cleanup ──────────────────────────────────────────────────
    // Die Skalar-`roomId` ist hier verlässlich: space-call nutzt eigene typed
    // messages (nie den generischen Relay, der `roomId` ohnehin nicht mutiert),
    // und ein space-call-Client trägt keine weiteren Rooms.
    if (roomId?.startsWith('space-call:')) {
      const spaceId = roomId.slice('space-call:'.length);
      const call = spaceCalls.get(spaceId);
      if (call) {
        const session = wsSessions.get(ws);
        const leavingId = session?.device_id;
        // Nur entfernen, wenn DIESE WS aktuell den Teilnehmer hält. Eine alte,
        // durch Reconnect ersetzte WS (4002) schließt verspätet — ihr close darf
        // den inzwischen der neuen WS gehörenden Teilnehmer nicht entfernen.
        if (leavingId && call.participants.get(leavingId) === ws) {
          call.participants.delete(leavingId);
          if (call.moderatorId === leavingId && call.participants.size > 0) {
            call.moderatorId = call.participants.keys().next().value;
          }
          const leaveMsg = JSON.stringify({
            type: 'space_call_participant_left',
            spaceId,
            deviceId: leavingId,
            participantCount: call.participants.size,
            moderatorId: call.moderatorId,
            moderatorIds: callModeratorIds(spaceId, call),
            mode: 'mesh',
            reason: 'disconnected',
          });
          if (call.participants.size === 0) {
            spaceCalls.delete(spaceId);
          } else {
            for (const [, peer] of call.participants) {
              if (peer.readyState === 1) peer.send(leaveMsg);
            }
          }
          fanOutSpaceCallToInfra(spaceId, leaveMsg, ws);
        }
      }
    }

    // ── Presence Cleanup ─────────────────────────────────────────────────────
    if (presenceId) {
      const wasHidden = hiddenPresenceUsers.has(presenceId);
      const sockets = onlineUsers.get(presenceId);
      if (sockets) {
        sockets.delete(ws);
        // Nur offline melden wenn KEIN anderer Tab/Gerät mehr verbunden ist
        if (sockets.size === 0) {
          onlineUsers.delete(presenceId);
          if (!wasHidden) {
            const myWatchers = presenceWatchers.get(presenceId);
            if (myWatchers) {
              const update = JSON.stringify({ type: 'presence_update', statuses: { [presenceId]: false } });
              for (const w of myWatchers) {
                if (w.readyState === 1) w.send(update);
              }
            }
          }
        }
      }
      // Hidden-Set aufräumen wenn kein Socket mehr verbunden
      if (wasHidden && (!sockets || sockets.size === 0)) {
        hiddenPresenceUsers.delete(presenceId);
      }
    }

    // Watcher-Abos dieses WS aus allen Sets entfernen
    for (const id of watchIds) {
      const watchers = presenceWatchers.get(id);
      if (watchers) {
        watchers.delete(ws);
        if (watchers.size === 0) presenceWatchers.delete(id);
      }
    }

    // Session aufräumen
    const session = wsSessions.get(ws);
    if (session) {
      // Nur aus sessionsByDeviceId entfernen wenn kein anderer Socket mehr existiert
      const otherSockets = onlineUsers.get(session.device_id);
      if (!otherSockets || otherSockets.size === 0) {
        sessionsByDeviceId.delete(session.device_id);
        // 374: Der live gehaltene Identitäts-Schlüssel ist an die offene Verbindung
        // gebunden — mit dem letzten Socket des Geräts fällt er weg (kein Vorrat).
        onlineIdentityKeys.delete(session.device_id);
      }
      wsSessions.delete(ws);
    }

    // Knoten-Session aufräumen (Aufgabe 1217 Sub b/d)
    const nodeSession = wsNodeSessions.get(ws);
    if (nodeSession) {
      const set = nodeSocketsByNodeId.get(nodeSession.node_id);
      if (set) {
        set.delete(ws);
        if (set.size === 0) nodeSocketsByNodeId.delete(nodeSession.node_id);
      }
      // Sub d: auch den Space-Routing-Index säubern.
      const spSet = nodeSocketsBySpaceId.get(nodeSession.space_id);
      if (spSet) {
        spSet.delete(ws);
        if (spSet.size === 0) nodeSocketsBySpaceId.delete(nodeSession.space_id);
      }
      wsNodeSessions.delete(ws);
    }

    // Helfer-Session aufräumen (Aufgabe 50, Card 2.4.22)
    const helperSession = wsHelperSessions.get(ws);
    if (helperSession) {
      for (const spaceId of helperSession.space_ids) {
        const hSet = helperSocketsBySpaceId.get(spaceId);
        if (hSet) {
          hSet.delete(ws);
          if (hSet.size === 0) helperSocketsBySpaceId.delete(spaceId);
        }
      }
      wsHelperSessions.delete(ws);
    }
  });

  ws.on('error', () => ws.terminate());
});

// ── Server starten ───────────────────────────────────────────────────────────
await initDb();
reconcileFskApprovals(); // 366ad: FSK-Freigaben aus der Hand-Liste angleichen
await testStorage();
// 651c: Große Uploads (Support-Anhänge bis 1 GB via /support/attachment, Desktop-
// Cloud-Relay) können über langsame Mobilfunk-Verbindungen deutlich länger als die
// Node-Standardgrenze (requestTimeout = 5 min) dauern und würden sonst mitten
// abgeschnitten. Auf 30 min hoch. Slow-Loris bleibt gedeckelt: headersTimeout deckt
// hängende Header, nginx (client_body_timeout, idle) deckt einen stehenden Body, und
// jeder Upload-Endpunkt hat einen eigenen Größen-Deckel.
server.requestTimeout = 30 * 60 * 1000;

server.listen(PORT, () => {
  console.log(`[Arego Signaling v5] Port ${PORT} — Presence + Public Spaces Directory`);
});
